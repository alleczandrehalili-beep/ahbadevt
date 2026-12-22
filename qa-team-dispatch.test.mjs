// Tests for QA loads given to SLI teams. Every row is fake ("ZZ") — no subscriber data lives in this repo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const T = require('./qa-team-dispatch.js');

const TODAY = '2026-12-22';
const aud = (n, o) => Object.assign({ id: 'QA-2026-ZZ' + n, status: 'queued', subscriber: 'ZZ SAMPLE ' + n, address: n + ' ZZ St.', barangay: 'COMMONWEALTH',
  contractor_name: 'ZZ SUBCON', kind: 'subcon', jo_no: 'JO-ZZ-' + n, acct_no: '9990' + n, jo_date_closed: '2026-12-01' }, o);
const nine = () => T.PHOTOS.map((l, i) => ({ label: l, path: 'qa/QA-2026-ZZ1/p' + i + '.jpg' }));

test('the owner\'s 9 QA photos, in his order', () => {
  assert.deepEqual(T.PHOTOS, ['JHOOK', 'SCLAMP OF EVERY POLE', 'MIDSPAN', 'HOUSE BRACKET', 'LAYOUT', 'NIU LOCATION', 'NIU LOOPING', 'ACTUAL LOCATION OF MODEM', 'QA INSPECTION FORM']);
});

test('six results; only the first three count as inspected', () => {
  assert.deepEqual(T.RESULTS.map(r => r.label), ['Standard Installation', 'Substandard Installation', 'Visited (Inspected) No People Around',
    'Visited (Not Inspected) No People Around', 'Unlocated', 'Non Existent']);
  assert.deepEqual(T.RESULTS.filter(r => r.inspected).map(r => r.key), ['STANDARD', 'SUBSTANDARD', 'NPA_INSPECTED']);
  assert.equal(T.resultLabel('unlocated'), 'Unlocated');
  assert.equal(T.resultOf('NOPE'), null);
});

test('an inspected result needs all 9 photos; a not-inspected one needs a single proof photo', () => {
  assert.deepEqual(T.photoLabelsFor('STANDARD'), T.PHOTOS);
  assert.deepEqual(T.photoLabelsFor('UNLOCATED'), ['PROOF OF VISIT']);
  assert.deepEqual(T.missingPhotos('STANDARD', nine().slice(0, 7)), ['ACTUAL LOCATION OF MODEM', 'QA INSPECTION FORM']);
  assert.deepEqual(T.missingPhotos('STANDARD', nine().concat({ label: 'jhook', path: 'x' })), []);
  assert.deepEqual(T.missingPhotos('NON_EXISTENT', []), ['PROOF OF VISIT']);
  assert.deepEqual(T.missingPhotos('NON_EXISTENT', [{ label: 'PROOF OF VISIT', path: 'x' }]), []);
});

test('submitErrors: result first, then photos, then remarks for Substandard only', () => {
  assert.equal(T.submitErrors({}).length, 1);
  assert.match(T.submitErrors({})[0], /resulta/);
  assert.equal(T.submitErrors({ result: 'STANDARD', photos: nine() }).length, 0);
  assert.match(T.submitErrors({ result: 'STANDARD', photos: nine().slice(0, 8) })[0], /8\/9.*QA INSPECTION FORM/);
  assert.match(T.submitErrors({ result: 'SUBSTANDARD', photos: nine(), remarks: '  ' })[0], /Substandard/);
  assert.equal(T.submitErrors({ result: 'SUBSTANDARD', photos: nine(), remarks: 'ZZ loose clamp' }).length, 0);
  assert.equal(T.submitErrors({ result: 'UNLOCATED', photos: [] }).length, 1);
});

test('stage: travel and arrival are timestamps on an assigned audit', () => {
  assert.equal(T.stage(aud(1, { status: 'assigned' })), 'assigned');
  assert.equal(T.stage(aud(1, { status: 'assigned', team_travel_at: '2026-12-22T01:00:00Z' })), 'en-route');
  assert.equal(T.stage(aud(1, { status: 'assigned', team_travel_at: 'x', team_arrived_at: 'y' })), 'on-site');
  assert.equal(T.stage(aud(1, { status: 'in_progress' })), 'in-progress');
  assert.equal(T.stage(aud(1, { status: 'done' })), 'done');
  assert.equal(T.isActive(aud(1, { status: 'assigned' })), false);
  assert.equal(T.isActive(aud(1, { status: 'assigned', team_travel_at: 'x' })), true);
  assert.equal(T.isActive(aud(1, { status: 'done' })), false);
});

test('filter by district, barangay, contractor, aging, kind and search', () => {
  const rows = [aud(1), aud(2, { barangay: 'PAYATAS', contractor_name: 'ZZ OTHER', jo_date_closed: '2026-12-20' }), aud(3, { barangay: 'ZZ NOWHERE', kind: 'inhouse', contractor_name: 'AHBA' }), aud(4, { barangay: null })];
  assert.equal(T.ageDays(rows[0], TODAY), 21);
  assert.deepEqual(T.filter(rows, { district: '2' }, TODAY).map(a => a.id), ['QA-2026-ZZ1', 'QA-2026-ZZ2']);
  assert.deepEqual(T.filter(rows, { district: '__none' }, TODAY).map(a => a.id), ['QA-2026-ZZ3', 'QA-2026-ZZ4']);
  assert.deepEqual(T.filter(rows, { barangay: 'payatas' }, TODAY).map(a => a.id), ['QA-2026-ZZ2']);
  assert.deepEqual(T.filter(rows, { contractor: 'AHBA' }, TODAY).map(a => a.id), ['QA-2026-ZZ3']);
  assert.deepEqual(T.filter(rows, { aging: '0-7' }, TODAY).map(a => a.id), ['QA-2026-ZZ2']);
  assert.deepEqual(T.filter(rows, { kind: 'inhouse' }, TODAY).map(a => a.id), ['QA-2026-ZZ3']);
  assert.deepEqual(T.filter(rows, { q: 'jo-zz-2' }, TODAY).map(a => a.id), ['QA-2026-ZZ2']);
});

test('facets count each select with every OTHER filter applied', () => {
  const rows = [aud(1), aud(2, { barangay: 'PAYATAS', contractor_name: 'ZZ OTHER' }), aud(3, { barangay: 'ZZ NOWHERE' })];
  const f = T.facets(rows, { district: '2', contractor: 'ZZ SUBCON' }, TODAY);
  assert.deepEqual(f.district, { '2': 1, __none: 1 });            // contractor applied, district not
  assert.deepEqual(f.contractor, { 'ZZ SUBCON': 1, 'ZZ OTHER': 1 }); // district applied, contractor not
  assert.deepEqual(f.barangay, { COMMONWEALTH: 1 });
});

test('sortRows: oldest close date first by default; by barangay or contractor on request', () => {
  const rows = [aud(1, { jo_date_closed: '2026-12-10' }), aud(2, { jo_date_closed: '2026-11-01', barangay: 'PAYATAS' }), aud(3, { jo_date_closed: null, barangay: 'BAESA' })];
  assert.deepEqual(T.sortRows(rows, 'oldest', TODAY).map(a => a.id), ['QA-2026-ZZ2', 'QA-2026-ZZ1', 'QA-2026-ZZ3']);
  assert.deepEqual(T.sortRows(rows, 'barangay', TODAY).map(a => a.barangay), ['BAESA', 'COMMONWEALTH', 'PAYATAS']);
});

test('blocks: one hour each on the 8 AM–9 PM axis, overlapping loads drop to the next row, untimed ones have no position', () => {
  const b = T.blocks([aud(1, { scheduled_time: '10:00:00' }), aud(2, { scheduled_time: '10:30:00' }), aud(3, { scheduled_time: '13:00:00' }), aud(4, { scheduled_time: null })], { start: 8, hours: 13 });
  assert.equal(b.length, 4);
  assert.equal(Math.round(b[0].left * 100) / 100, Math.round(2 / 13 * 10000) / 100);
  assert.equal(Math.round(b[0].width * 100) / 100, Math.round(1 / 13 * 10000) / 100);
  assert.deepEqual(b.map(x => x.row), [0, 1, 0, 0]);
  assert.equal(b[3].left, null);
  assert.equal(T.hourToTime(13.5), '13:30:00');
});

test('tipRows carries the full details of a load and skips blanks', () => {
  const rows = T.tipRows(aud(1, { nap_code: 'ZZ-NAP-1', port_no: '3', serial_no: null, installers_text: 'ZZ TECH A' }), TODAY);
  const m = Object.fromEntries(rows);
  assert.equal(m['Subscriber'], 'ZZ SAMPLE 1');
  assert.equal(m['District'], 'District 2');
  assert.equal(m['Closed'], '2026-12-01 · 21 d ago');
  assert.equal(m['NAP / Port'], 'ZZ-NAP-1 / 3');
  assert.equal(m['Installer/s'], 'ZZ TECH A');
  assert.equal('Modem S/N' in m, false);
});
