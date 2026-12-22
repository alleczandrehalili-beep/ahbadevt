// mobile-qa-load.test.mjs — QA loads on a technician team's list (qa-08). Fake rows only ("ZZ"); no DOM, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const M = require('./mobile-qa-load.js');
const T = require('./qa-team-dispatch.js');

const load = (id, o) => Object.assign({ id, status: 'assigned', subscriber: 'ZZ ' + id, address: '1 ZZ St.', barangay: 'ZZ', jo_no: 'JO-' + id, acct_no: '999', contractor_name: 'ZZ SUB', photos: [] }, o || {});
function setup(rows, extra) {
  const calls = [], toasts = [];
  const api = {
    teamLoads: async () => { calls.push(['teamLoads']); return JSON.parse(JSON.stringify(rows.list)); },
    teamProgress: async (id, step) => { calls.push(['teamProgress', id, step]); const a = rows.list.find(x => x.id === id);
      if (step === 'travel') a.team_travel_at = 't'; if (step === 'arrived') a.team_arrived_at = 't'; if (step === 'start') a.status = 'in_progress'; return { id, status: a.status, team_travel_at: a.team_travel_at, team_arrived_at: a.team_arrived_at }; },
    submitTeamAudit: async (id, p) => { calls.push(['submitTeamAudit', id, p]); const a = rows.list.find(x => x.id === id); a.status = 'done'; a.team_result = p.result; a.remarks = p.remarks; return { ok: true }; },
    uploadPhoto: async (id, blob, meta) => { calls.push(['uploadPhoto', id, meta.label]); return { path: 'qa/' + id + '/' + meta.label + '.jpg' }; },
    teamAddPhoto: async (id, label, path) => { calls.push(['teamAddPhoto', id, label, path]); rows.list.find(x => x.id === id).photos.push({ label, path }); return { ok: true }; },
    teamRemovePhoto: async () => ({ ok: true }), photoUrl: async p => 'signed:' + p
  };
  M.init(Object.assign({ api, team: 'ZZ_TEAM' + Math.random(), toast: m => toasts.push(m), svg: () => '', compressImage: async f => f, buildStamp: async () => null, getPos: async () => ({ lat: 1, lng: 2 }),
    rerender: () => {}, today: () => '2026-12-22', jobBusy: () => null }, extra || {}));
  return { calls, toasts };
}
const settle = () => new Promise(r => setTimeout(r, 20));

test('buckets, counts and the active load follow the stage of each QA load', async () => {
  const rows = { list: [load('QA-ZZ-1'), load('QA-ZZ-2', { team_travel_at: 't' }), load('QA-ZZ-3', { status: 'done', team_result: 'STANDARD' })] };
  setup(rows); await M.refresh(true);
  assert.deepEqual(M.counts(), { todo: 1, inprogress: 1, done: 1 });
  assert.equal(M.activeId(), 'QA-ZZ-2');
  assert.deepEqual(M.list('todo').map(a => a.id), ['QA-ZZ-1']);
});

test('the list is read at most once a minute unless forced, and reports loads that are new', async () => {
  const rows = { list: [load('QA-ZZ-1')] }, s = setup(rows);
  assert.deepEqual((await M.refresh()).fresh, []);                      // first read: nothing is "new"
  await M.refresh(); await M.refresh();
  assert.equal(s.calls.filter(c => c[0] === 'teamLoads').length, 1);
  rows.list.push(load('QA-ZZ-2'));
  assert.deepEqual((await M.refresh(true)).fresh.map(a => a.id), ['QA-ZZ-2']);
});

test('a failed read never throws and keeps the last list', async () => {
  const rows = { list: [load('QA-ZZ-1')] }; setup(rows); await M.refresh(true);
  M._state.o.api.teamLoads = async () => { throw new Error('ZZ offline'); };
  assert.deepEqual(await M.refresh(true), { fresh: [] });
  assert.equal(M.counts().todo, 1);
});

test('an in-progress card asks for the 9 QA photos, a result and remarks — and nothing from a job order', async () => {
  const rows = { list: [load('QA-ZZ-1', { status: 'in_progress', subscriber: 'ZZ <b>X</b>' })] }; setup(rows); await M.refresh(true);
  const html = M.cards('inprogress', false);
  T.PHOTOS.forEach((l, i) => assert.ok(html.includes((i + 1) + '. ' + l), l));
  assert.ok(html.includes('QA photos (9 required)')); assert.ok(html.includes('0/9'));
  assert.equal((html.match(/<option value="/g) || []).length, 7);      // the placeholder + 6 results
  assert.ok(html.includes('data-qlrem="QA-ZZ-1"')); assert.ok(html.includes('Ipasa ang QA inspection (0/9)'));
  assert.ok(html.includes('QA INSPECTION')); assert.ok(html.includes('Hindi ito bagong kabit'));
  ['data-neg', 'data-cancel', 'data-exp', 'data-next', 'data-up=', 'Mark as Negative', 'Cancel job', 'SPEED TEST'].forEach(x => assert.equal(html.includes(x), false, x));
  assert.equal(html.includes('<b>X</b>'), false);                        // values are escaped
});

test('a not-inspected result asks for one proof photo instead of the nine', async () => {
  const rows = { list: [load('QA-ZZ-1', { status: 'in_progress' })] }; setup(rows); await M.refresh(true);
  M._state.form['QA-ZZ-1'] = { result: 'UNLOCATED', remarks: '', key: '' };
  const html = M.cards('inprogress', false);
  assert.ok(html.includes('Photo (patunay ng pagbisita)')); assert.ok(html.includes('1. PROOF OF VISIT')); assert.ok(html.includes('0/1'));
  assert.equal(html.includes('2. SCLAMP'), false);
});

test('lock: a running job order locks every QA load; a running QA load locks the other QA loads', async () => {
  const rows = { list: [load('QA-ZZ-1'), load('QA-ZZ-2')] }; setup(rows); await M.refresh(true);
  assert.equal((M.cards('todo', true).match(/🔒 Locked/g) || []).length, 2);
  assert.equal(M.cards('todo', false).includes('🔒 Locked'), false);
  rows.list[0].team_travel_at = 't'; await M.refresh(true);
  assert.ok(M.cards('todo', false).includes('🔒 Locked'));                // QA-ZZ-2 waits for QA-ZZ-1
  assert.equal(M.cards('inprogress', false).includes('🔒 Locked'), false);
});

test('a QA load cannot be started while a job order is running, or while another QA load is', async () => {
  const rows = { list: [load('QA-ZZ-1'), load('QA-ZZ-2', { team_travel_at: 't' })] };
  let s = setup(rows, { jobBusy: () => ({ id: 'JOB-ZZ-9', subscriber: 'ZZ' }) }); await M.refresh(true);
  M._step('QA-ZZ-1', 'travel'); await settle();
  assert.equal(s.calls.some(c => c[0] === 'teamProgress'), false); assert.match(s.toasts[0], /JOB-ZZ-9/);
  s = setup(rows); await M.refresh(true);
  M._step('QA-ZZ-1', 'travel'); await settle();
  assert.equal(s.calls.some(c => c[0] === 'teamProgress'), false); assert.match(s.toasts[0], /QA-ZZ-2/);
  M._step('QA-ZZ-2', 'arrived'); await settle();
  assert.deepEqual(s.calls.find(c => c[0] === 'teamProgress'), ['teamProgress', 'QA-ZZ-2', 'arrived']);
});

test('submit: refused with the reason until complete, then sent once with a stable key', async () => {
  const rows = { list: [load('QA-ZZ-1', { status: 'in_progress' })] }, s = setup(rows); await M.refresh(true);
  M._submit('QA-ZZ-1'); await settle();
  assert.match(s.toasts.pop(), /Piliin ang resulta/);
  M._state.form['QA-ZZ-1'].result = 'SUBSTANDARD';
  M._submit('QA-ZZ-1'); await settle();
  assert.match(s.toasts.pop(), /Kulang ang QA photos \(0\/9\)/);
  for (const l of T.PHOTOS) M._upload('QA-ZZ-1', [{}], l);
  await settle();
  assert.equal(s.calls.filter(c => c[0] === 'teamAddPhoto').length, 9);
  M._submit('QA-ZZ-1'); await settle();
  assert.match(s.toasts.pop(), /Substandard/);
  assert.equal(s.calls.some(c => c[0] === 'submitTeamAudit'), false);
  M._state.form['QA-ZZ-1'].remarks = 'ZZ loose clamp';
  M._submit('QA-ZZ-1'); await settle();
  const sent = s.calls.filter(c => c[0] === 'submitTeamAudit');
  assert.equal(sent.length, 1);
  assert.equal(sent[0][2].result, 'SUBSTANDARD'); assert.equal(sent[0][2].remarks, 'ZZ loose clamp'); assert.equal(sent[0][2].lat, 1); assert.match(sent[0][2].submit_key, /^tq-QA-ZZ-1-/);
  assert.deepEqual(M.counts(), { todo: 0, inprogress: 0, done: 1 });
  assert.ok(M.cards('done', false).includes('Substandard Installation'));
});
