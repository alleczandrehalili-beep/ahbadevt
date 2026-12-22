// AHBA mobile — QA loads on an AHBA technician team's job list (qa-08, owner 2026-12-22).
// A QA load is a row of qa.audits, NOT a job order: the team inspects the work of another installer.
// It asks ONLY for the 9 QA photos, a result and remarks — no 26 install photos, no "Mark as Negative", no "Cancel job", no expense.
// mobile-b.js owns the list: it calls refresh() inside its own refresh, counts() / cards() / bind() inside render(),
// and activeId() for the one-load-at-a-time lock that is shared by JOs and QA loads. Every rule lives in qa-team-dispatch.js.
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./qa-team-dispatch.js'), root);
  else root.MobileQaLoads = factory(root.QaTeamDispatch, root);
})(typeof self !== 'undefined' ? self : this, function (T, root) {
  'use strict';
  var S = { o: null, team: '', loads: [], at: 0, known: null, form: {}, urls: {}, busy: {}, pending: null };
  var THROTTLE_MS = 60000;   // the job list refreshes every 30 s and on every realtime event; the QA list at most once a minute
  var BADGE = { assigned: ['b-assigned', 'Assigned'], 'en-route': ['b-en-route', 'On the way'], 'on-site': ['b-on-site', 'On site'], 'in-progress': ['b-in-progress', 'Inspecting'], done: ['b-completed', 'Done'] };
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function svg(name) { return S.o && S.o.svg ? S.o.svg(name) : ''; }
  function warn(what, e) { try { root.console.warn('[QA loads] ' + what, e && e.message); } catch (x) {} }
  function store() { try { return root.localStorage || null; } catch (e) { return null; } }

  function init(o) {
    if (S.team !== o.team) { S.loads = []; S.at = 0; S.known = null; S.form = {}; S.urls = {}; S.busy = {}; S.pending = null; }
    S.o = o; S.team = o.team;
  }
  function on() { return !!(S.o && S.o.api && T); }
  function byId(id) { return S.loads.filter(function (a) { return a.id === id; })[0] || null; }

  // Never rejects: a failed read keeps the last list and waits for the next turn. Resolves { fresh: [loads that are new since the last read] }.
  function refresh(force) {
    if (!on()) return Promise.resolve({ fresh: [] });
    if (S.pending) return S.pending;
    if (!force && S.at && Date.now() - S.at < THROTTLE_MS) return Promise.resolve({ fresh: [] });
    var team = S.team;
    S.pending = S.o.api.teamLoads().then(function (rows) {
      if (team !== S.team) return { fresh: [] };
      rows = rows || [];
      var fresh = S.known ? rows.filter(function (a) { return !S.known[a.id] && a.status !== 'done'; }) : [];
      S.known = {}; rows.forEach(function (a) { S.known[a.id] = 1; });
      S.loads = rows; S.at = Date.now();
      return { fresh: fresh };
    }, function (e) { S.at = Date.now(); warn('read', e); return { fresh: [] }; }).then(function (r) { S.pending = null; return r; });
    return S.pending;
  }

  // view = the job list's tab: 'todo' | 'inprogress' | 'done'
  function list(view) {
    return S.loads.filter(function (a) { var s = T.stage(a); return view === 'todo' ? s === 'assigned' : view === 'inprogress' ? T.isActive(a) : view === 'done' ? s === 'done' : false; });
  }
  function counts() { return { todo: list('todo').length, inprogress: list('inprogress').length, done: list('done').length }; }
  function active() { return S.loads.filter(function (a) { return T.isActive(a); })[0] || null; }
  function activeId() { var a = active(); return a ? a.id : ''; }

  // What the technician has chosen / typed so far survives a redraw, a refresh and an app restart.
  function form(id) {
    if (!S.form[id]) { var saved = null, ls = store(); try { saved = ls ? JSON.parse(ls.getItem('qaLoadForm:' + id) || 'null') : null; } catch (e) {} S.form[id] = saved || { result: '', remarks: '', key: '' }; }
    return S.form[id];
  }
  function saveForm(id) { var ls = store(); try { if (ls) ls.setItem('qaLoadForm:' + id, JSON.stringify(S.form[id])); } catch (e) {} }
  function dropForm(id) { delete S.form[id]; var ls = store(); try { if (ls) ls.removeItem('qaLoadForm:' + id); } catch (e) {} }
  // True while the remarks box or the result picker has the focus: mobile-b.js skips its redraw then (a redraw would close the keyboard).
  function typing() {
    try { var el = root.document && root.document.activeElement; return !!(el && el.hasAttribute && (el.hasAttribute('data-qlrem') || el.hasAttribute('data-qlres'))); } catch (e) { return false; }
  }

  // ---------- card ----------
  function row(icon, html) { return html ? '<div class="row">' + svg(icon) + '<span>' + html + '</span></div>' : ''; }
  function band() {
    return '<div style="background:#e3f1fb;border:1.5px solid #8cc4ea;color:#0b4a75;border-radius:10px;padding:9px 11px;margin:2px 0 8px;font-size:12px;line-height:1.4"><div style="font-weight:800">🔎 QA INSPECTION</div>I-inspect ang gawa ng installer. Hindi ito bagong kabit.</div>';
  }
  function when(a) { return (a.scheduled_date ? String(a.scheduled_date).slice(0, 10) : '') + (a.scheduled_time ? ' · ' + String(a.scheduled_time).slice(0, 5) : ''); }
  function slots(a, f) {
    var labels = f.result ? T.photoLabelsFor(f.result) : T.PHOTOS, inspected = labels.length > 1, by = T.photosByLabel(a.photos), all = a.photos || [];
    var done = inspected ? labels.filter(function (l) { return by[l]; }).length : (all.length ? 1 : 0);
    var rows = labels.map(function (l, i) {
      var arr = inspected ? (by[l] || []) : all, has = arr.length > 0;
      var thumbs = has ? '<div class="thumbs" style="margin:6px 0 0">' + arr.map(function (p) {
        return '<span style="position:relative;display:inline-block"><img data-qlimg="' + esc(p.path) + '" alt=""><button type="button" data-qldel="' + esc(p.path) + '" data-qlid="' + esc(a.id) + '" title="Delete" style="position:absolute;top:-6px;right:-6px;background:#c2503a;color:#fff;border:0;border-radius:50%;width:19px;height:19px;font-size:11px;line-height:1;padding:0">✕</button></span>';
      }).join('') + '</div>' : '';
      return '<div class="pslot ' + (has ? 'done' : '') + '"><div class="pslot-head"><span>' + (i + 1) + '. ' + esc(l) + '</span><span class="pchk ' + (has ? 'ok' : 'need') + '">' + (has ? '✓' : '•') + '</span></div>' + thumbs +
        '<div style="display:flex;gap:6px;margin-top:6px"><label class="addphoto pmini">' + svg('camera') + ' Camera<input type="file" accept="image/*" capture="environment" hidden data-qlup="' + esc(a.id) + '" data-label="' + esc(l) + '"></label>' +
        '<label class="addphoto pmini">' + svg('note') + ' Album<input type="file" accept="image/*" hidden data-qlup="' + esc(a.id) + '" data-label="' + esc(l) + '"></label></div></div>';
    }).join('');
    return { done: done, need: labels.length, html: '<div class="photos"><div class="photos-head"><span>' + (inspected ? 'QA photos (' + labels.length + ' required)' : 'Photo (patunay ng pagbisita)') + '</span><span class="count ' + (done >= labels.length ? 'ok' : 'need') + '">' + done + '/' + labels.length + '</span></div>' +
      '<div style="font-size:10px;color:#8a9894;margin:2px 0 6px">' + (inspected ? 'Isang picture bawat slot — siguraduhing tugma ang picture sa label.' : 'Isang picture bilang patunay na pinuntahan ang address.') + '</div><div class="pslots">' + rows + '</div></div>' };
  }
  function formHtml(a, f) {
    var lab = 'display:block;font:800 11px Manrope,sans-serif;color:#26352f;margin:12px 0 4px', box = 'width:100%;box-sizing:border-box;border:1px solid #cfd8d3;border-radius:10px;background:#fff;font-size:16px;color:#17211f';
    return '<label style="' + lab + '">Resulta ng inspection *</label><select data-qlres="' + esc(a.id) + '" style="' + box + ';height:46px;padding:0 10px"><option value="">— Piliin ang resulta —</option>' +
      T.RESULTS.map(function (r) { return '<option value="' + r.key + '"' + (f.result === r.key ? ' selected' : '') + '>' + esc(r.label) + '</option>'; }).join('') + '</select>' +
      '<label style="' + lab + '">Remarks' + (f.result === 'SUBSTANDARD' ? ' *' : '') + ' <span style="font-weight:600;color:#8a9894">(kailangan kapag Substandard)</span></label>' +
      '<textarea data-qlrem="' + esc(a.id) + '" rows="3" placeholder="Isulat ang nakita sa inspection — kung Substandard, saan nagkamali ang installer" style="' + box + ';padding:10px;font-family:inherit">' + esc(f.remarks) + '</textarea>';
  }
  function cardHtml(a, locked) {
    var st = T.stage(a), b = BADGE[st], id = esc(a.id), today = S.o && S.o.today ? S.o.today() : '';
    var badge = '<span class="badge ' + b[0] + '">' + b[1] + '</span>';
    if (locked && st !== 'done') {
      return '<div class="job" data-qlcard="' + id + '"><div class="job-head"><div><span class="job-id">' + id + '</span><h3>🔒 Locked · QA load</h3></div>' + badge + '</div>' +
        '<div class="job-meta"><div class="row" style="color:#a4690f;font-weight:700">' + svg('note') + '<span>Tapusin muna ang kasalukuyang load bago makita at masimulan ang QA load na ito.</span></div></div></div>';
    }
    var addr = [a.address, a.barangay].filter(Boolean).join(', ');
    var map = '<a class="act ghost" href="https://maps.google.com/?q=' + encodeURIComponent(addr) + '" target="_blank" rel="noopener" aria-label="Map">' + svg('pin') + '</a>';
    var meta = row('pin', esc(addr || '—')) + row('clock', esc(when(a) || 'Today')) +
      (a.mobile_no ? '<div class="row">' + svg('phone') + '<a href="tel:' + esc(a.mobile_no) + '" style="color:inherit;text-decoration:none">' + esc(a.mobile_no) + '</a></div>' : '') +
      row('note', a.jo_no || a.acct_no ? 'JO ' + esc(a.jo_no || '—') + ' · Acct ' + esc(a.acct_no || '—') : '') +
      row('note', a.contractor_name || a.installers_text ? 'Ikinabit ng: ' + esc([a.contractor_name, a.installers_text].filter(Boolean).join(' · ')) + (a.jo_date_closed ? ' · ' + esc(String(a.jo_date_closed).slice(0, 10)) : '') : '') +
      row('note', a.nap_code || a.port_no ? 'NAP ' + esc(a.nap_code || '—') + ' · Port ' + esc(a.port_no || '—') : '') + row('note', a.serial_no ? 'Modem S/N ' + esc(a.serial_no) : '');
    var extra = '', actions = '', busy = S.busy[a.id];
    var future = st === 'assigned' && a.scheduled_date && today && String(a.scheduled_date).slice(0, 10) > today;
    if (future) {
      extra = '<div style="background:#fff6e0;border:1px solid #eedca8;color:#8a6400;border-radius:10px;padding:9px 11px;font-weight:700;font-size:11.5px;margin:4px 0">📅 FOR ' + esc(String(a.scheduled_date).slice(0, 10)) + ' — locked until this day</div>';
      actions = '<div class="job-actions">' + map + '<span class="act ghost" style="flex:1;justify-content:center">🔒 Starts on ' + esc(String(a.scheduled_date).slice(0, 10)) + '</span></div>';
    } else if (st === 'assigned' || st === 'en-route' || st === 'on-site') {
      var nx = st === 'assigned' ? ['travel', 'truck', 'Start travel'] : st === 'en-route' ? ['arrived', 'pin', 'Arrived'] : ['start', 'play', 'Simulan ang QA inspection'];
      actions = '<div class="job-actions">' + map + '<button class="act go" data-qlstep="' + nx[0] + '" data-qlid="' + id + '"' + (busy ? ' disabled' : '') + '>' + svg(nx[1]) + nx[2] + '</button></div>';
    } else if (st === 'in-progress') {
      var f = form(a.id), sl = slots(a, f), errs = T.submitErrors({ result: f.result, remarks: f.remarks, photos: a.photos });
      extra = sl.html + formHtml(a, f);
      actions = '<div class="job-actions" style="margin-top:12px">' + map + '<button class="act done" data-qlsubmit="' + id + '"' + (busy ? ' disabled' : '') + (errs.length ? ' style="opacity:.55"' : '') + '>' + svg('check') +
        (busy ? 'Ipinapasa…' : 'Ipasa ang QA inspection (' + sl.done + '/' + sl.need + ')') + '</button></div>';
    } else {
      extra = '<div class="job-meta" style="margin-top:8px"><div class="row" style="color:#0b5e44;font-weight:700">' + svg('check') + '<span>Resulta: ' + esc(T.resultLabel(a.team_result) || a.team_result || '—') + '</span></div>' + row('note', a.remarks ? 'Remarks: ' + esc(a.remarks) : '') + '</div>';
      actions = '<div class="job-actions">' + map + '<span class="act ghost" style="flex:1;justify-content:center">Naipasa na sa QA</span></div>';
    }
    return '<div class="job" data-qlcard="' + id + '" style="border-color:#8cc4ea">' + band() + '<div class="job-head"><div><span class="job-id">' + id + '</span><h3>' + esc(a.subscriber || '—') + '</h3><p class="plan">QA inspection' + (a.tran_type ? ' · ' + esc(a.tran_type) : '') + '</p></div>' + badge + '</div>' +
      '<div class="job-meta">' + meta + '</div>' + extra + actions + '</div>';
  }
  // jobBusy = a job order of this team is running → every unfinished QA load is locked. A running QA load locks the other QA loads.
  function cards(view, jobBusy) {
    if (!on()) return '';
    var act = activeId();
    return list(view).map(function (a) { return cardHtml(a, !!jobBusy || (!!act && a.id !== act)); }).join('');
  }

  // ---------- actions ----------
  function plain(e) {
    var m = (e && e.message) || String(e);
    if (/BUSY/.test(m)) return 'Tapusin muna ang kasalukuyang QA load.';
    if (/not assigned|not open/.test(m)) return 'Wala na sa inyo ang QA load na ito — i-refresh ang listahan.';
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Walang signal';
    return m;
  }
  function redraw() { try { S.o.rerender(); } catch (e) { warn('redraw', e); } }
  function step(id, st) {
    var o = S.o, a = byId(id); if (!a || S.busy[id]) return;
    var job = o.jobBusy ? o.jobBusy() : null;
    if (job) { o.toast('⚠ Tapusin muna ang kasalukuyang load: ' + job.id + (job.subscriber ? ' (' + job.subscriber + ')' : '') + ' — Complete, Cancel, o Incomplete bago magsimula ng QA load.'); return; }
    var other = active(); if (other && other.id !== id) { o.toast('⚠ Tapusin muna ang kasalukuyang QA inspection: ' + other.id); return; }
    S.busy[id] = 1; redraw();
    o.api.teamProgress(id, st).then(function (r) {
      if (r) { a.status = r.status; a.team_travel_at = r.team_travel_at; a.team_arrived_at = r.team_arrived_at; a.started_at = r.started_at; }
      o.toast(id + ' → ' + (st === 'travel' ? 'On the way' : st === 'arrived' ? 'On site' : 'QA inspection started'));
    }, function (e) { o.toast('Hindi na-save: ' + plain(e)); })
      .then(function () { delete S.busy[id]; return refresh(true); }).then(redraw);
  }
  function upload(id, files, label) {
    var o = S.o, a = byId(id), picked = Array.prototype.slice.call(files || []); if (!a || !picked.length) return;
    o.toast('Uploading ' + label + '…');
    var ok = 0;
    Promise.all(picked.map(function (file) {
      return Promise.resolve().then(function () { return o.buildStamp ? o.buildStamp() : null; }).catch(function () { return null; })
        .then(function (stamp) { return o.compressImage(file, 1000, 90, stamp); })
        .then(function (blob) { return o.api.uploadPhoto(id, blob, { label: label }); })
        .then(function (r) { return o.api.teamAddPhoto(id, label, r.path).then(function () { (a.photos = a.photos || []).push({ label: label, path: r.path }); ok++; }); })
        .catch(function (e) { warn('upload', e); });
    })).then(function () {
      o.toast(ok === picked.length ? ok + ' photo' + (ok > 1 ? 's' : '') + ' added' : ok + '/' + picked.length + ' ang na-upload — kailangan ng signal, subukan ulit');
      redraw();
    });
  }
  function removePhoto(id, path) {
    var o = S.o, a = byId(id); if (!a) return;
    o.api.teamRemovePhoto(id, path).then(function () { a.photos = (a.photos || []).filter(function (p) { return p.path !== path; }); redraw(); }, function (e) { o.toast('Hindi nabura: ' + plain(e)); });
  }
  function submit(id) {
    var o = S.o, a = byId(id); if (!a || S.busy[id]) return;
    var f = form(id), errs = T.submitErrors({ result: f.result, remarks: f.remarks, photos: a.photos });
    if (errs.length) { o.toast('⚠ ' + errs[0]); return; }
    if (!f.key) { f.key = 'tq-' + id + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); saveForm(id); }   // the same key on every retry: a double tap or a retry can never submit twice
    S.busy[id] = 1; redraw();
    Promise.resolve().then(function () { return o.getPos ? o.getPos() : null; }).catch(function () { return null; }).then(function (pos) {
      return o.api.submitTeamAudit(id, { submit_key: f.key, result: f.result, remarks: f.remarks, lat: pos ? pos.lat : null, lng: pos ? pos.lng : null });
    }).then(function () { o.toast('✓ Naipasa ang QA inspection — ' + T.resultLabel(f.result)); dropForm(id); }, function (e) { o.toast('Hindi naipasa: ' + plain(e) + ' — subukan ulit.'); })
      .then(function () { delete S.busy[id]; return refresh(true); }).then(redraw);
  }
  function photoUrl(path) {
    if (!S.urls[path]) S.urls[path] = S.o.api.photoUrl(path).catch(function (e) { delete S.urls[path]; warn('photo', e); return ''; });
    return S.urls[path];
  }

  // Called by mobile-b.js right after it wrote the list (the QA cards are inside el).
  function bind(el) {
    if (!on() || !el) return;
    var each = function (sel, fn) { Array.prototype.forEach.call(el.querySelectorAll(sel), fn); };
    each('[data-qlstep]', function (b) { b.onclick = function () { step(b.getAttribute('data-qlid'), b.getAttribute('data-qlstep')); }; });
    each('[data-qlup]', function (inp) { inp.onchange = function () { var files = inp.files; upload(inp.getAttribute('data-qlup'), files, inp.getAttribute('data-label')); inp.value = ''; }; });
    each('[data-qldel]', function (b) { b.onclick = function () { removePhoto(b.getAttribute('data-qlid'), b.getAttribute('data-qldel')); }; });
    each('[data-qlsubmit]', function (b) { b.onclick = function () { submit(b.getAttribute('data-qlsubmit')); }; });
    each('[data-qlres]', function (s) { s.onchange = function () { var id = s.getAttribute('data-qlres'); form(id).result = s.value; saveForm(id); try { s.blur(); } catch (e) {} redraw(); }; });
    each('[data-qlrem]', function (t) {
      var id = t.getAttribute('data-qlrem');
      t.oninput = function () { form(id).remarks = t.value; saveForm(id); };
      t.onblur = function () { setTimeout(redraw, 250); };   // after the tap that took the focus away has been handled
    });
    each('[data-qlimg]', function (img) { photoUrl(img.getAttribute('data-qlimg')).then(function (u) { if (u) img.src = u; }); });
  }

  return { init: init, refresh: refresh, counts: counts, list: list, activeId: activeId, cards: cards, cardHtml: cardHtml, bind: bind, typing: typing,
    _state: S, _step: step, _submit: submit, _upload: upload };
});
