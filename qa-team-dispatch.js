// AHBA QA — QA loads given to SLI teams (owner 2026-12-22). Pure logic only: no DOM, no fetch.
// The SAME file ships in the console repo and in the mobile repo (like qa-core.js) — keep the two copies byte-identical.
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./qa-core.js'));
  else root.QaTeamDispatch = factory(root.QaCore);
})(typeof self !== 'undefined' ? self : this, function (Core) {
  'use strict';
  var up = function (v) { return String(v == null ? '' : v).trim().toUpperCase(); };

  // Owner 2026-12-22: the ONLY pictures a QA load asks for — never the 26 install photos. Mirror of qa.team_photo_labels() in qa-08.
  var PHOTOS = ['JHOOK', 'SCLAMP OF EVERY POLE', 'MIDSPAN', 'HOUSE BRACKET', 'LAYOUT', 'NIU LOCATION', 'NIU LOOPING', 'ACTUAL LOCATION OF MODEM', 'QA INSPECTION FORM'];
  var PROOF = 'PROOF OF VISIT';
  // Owner 2026-12-22: "resulta at remarks na lang". key = qa.audits.team_result; label = the QA monthly report category.
  var RESULTS = [
    { key: 'STANDARD', label: 'Standard Installation', inspected: true },
    { key: 'SUBSTANDARD', label: 'Substandard Installation', inspected: true, remarks: true },
    { key: 'NPA_INSPECTED', label: 'Visited (Inspected) No People Around', inspected: true },
    { key: 'NPA_NOT_INSPECTED', label: 'Visited (Not Inspected) No People Around', inspected: false },
    { key: 'UNLOCATED', label: 'Unlocated', inspected: false },
    { key: 'NON_EXISTENT', label: 'Non Existent', inspected: false }
  ];
  function resultOf(key) { key = up(key); return RESULTS.filter(function (r) { return r.key === key; })[0] || null; }
  function resultLabel(key) { var r = resultOf(key); return r ? r.label : ''; }
  function photoLabelsFor(key) { var r = resultOf(key); return !r ? [] : r.inspected ? PHOTOS.slice() : [PROOF]; }
  function photosByLabel(photos) { var m = {}; (photos || []).forEach(function (p) { var l = up(p.label); (m[l] = m[l] || []).push(p); }); return m; }
  function missingPhotos(key, photos) {
    var r = resultOf(key); if (!r) return [];
    if (!r.inspected) return (photos || []).length ? [] : [PROOF];      // any one photo proves the visit
    var by = photosByLabel(photos); return PHOTOS.filter(function (l) { return !by[l]; });
  }
  function submitErrors(d) {
    d = d || {}; var r = resultOf(d.result), errs = [];
    if (!r) return ['Piliin ang resulta ng inspection.'];
    var miss = missingPhotos(r.key, d.photos);
    if (miss.length) errs.push(r.inspected ? 'Kulang ang QA photos (' + (PHOTOS.length - miss.length) + '/' + PHOTOS.length + '): ' + miss.join(', ') + '.' : 'Kailangan ng 1 photo bilang patunay ng pagbisita.');
    if (r.remarks && !String(d.remarks || '').trim()) errs.push('Substandard: isulat sa remarks kung saan nagkamali ang installer.');
    return errs;
  }

  // ---- mobile: where a team's QA load stands. qa.audits only knows assigned / in_progress / done; travel and arrival are timestamps. ----
  function stage(a) {
    if (!a) return 'assigned';
    if (a.status === 'done') return 'done';
    if (a.status === 'in_progress') return 'in-progress';
    if (a.team_arrived_at) return 'on-site';
    if (a.team_travel_at) return 'en-route';
    return 'assigned';
  }
  function isActive(a) { var s = stage(a); return s === 'en-route' || s === 'on-site' || s === 'in-progress'; }

  // ---- console: the For Dispatch queue ----
  var KEYS = ['district', 'barangay', 'contractor', 'aging', 'kind'];
  function ageDays(a, today) {
    if (!a || !a.jo_date_closed) return null;
    var d = Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(String(a.jo_date_closed).slice(0, 10) + 'T00:00:00Z')) / 86400000);
    return isNaN(d) ? null : Math.max(0, d);
  }
  function valueOf(a, key, today) {
    if (key === 'district') return Core.districtOf(a.barangay) || '';
    if (key === 'barangay') return up(a.barangay);
    if (key === 'contractor') return up(a.contractor_name);
    if (key === 'aging') { var d = ageDays(a, today); return d == null ? '' : Core.agingBucket(d); }
    return String(a.kind || '');
  }
  function pass(a, f, today, skip) {
    f = f || {};
    for (var i = 0; i < KEYS.length; i++) {
      var k = KEYS[i], want = f[k]; if (k === skip || want == null || want === '') continue;
      var have = valueOf(a, k, today);
      if (want === '__none') { if (have !== '') return false; }
      else if (have !== (k === 'barangay' || k === 'contractor' ? up(want) : String(want))) return false;
    }
    if (f.q && up([a.id, a.subscriber, a.address, a.barangay, a.jo_no, a.acct_no, a.contractor_name].join(' ')).indexOf(up(f.q)) < 0) return false;
    return true;
  }
  function filter(rows, f, today) { return (rows || []).filter(function (a) { return pass(a, f, today); }); }
  function facets(rows, f, today) {
    var out = {};
    KEYS.forEach(function (k) { var m = {}; (rows || []).forEach(function (a) { if (!pass(a, f, today, k)) return; var v = valueOf(a, k, today) || '__none'; m[v] = (m[v] || 0) + 1; }); out[k] = m; });
    return out;
  }
  function sortRows(rows, sort, today) {
    var by = sort === 'barangay' ? function (a) { return up(a.barangay) || '~'; } : sort === 'contractor' ? function (a) { return up(a.contractor_name) || '~'; }
      : function (a) { return a.jo_date_closed ? String(a.jo_date_closed).slice(0, 10) : '9999'; };
    return (rows || []).slice().sort(function (x, y) { return by(x).localeCompare(by(y)) || String(x.id).localeCompare(String(y.id)); });
  }

  // ---- console: QA blocks on one Dashboard team row. axis = { start: 8, hours: 13 }; every QA load is drawn one hour wide. ----
  function timeToHour(t) { var m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return m ? +m[1] + (+m[2]) / 60 : null; }
  function hourToTime(h) { var H = Math.floor(h), M = Math.round((h - H) * 60); if (M === 60) { H++; M = 0; } return String(H).padStart(2, '0') + ':' + String(M).padStart(2, '0') + ':00'; }
  function blocks(list, axis) {
    axis = axis || { start: 8, hours: 13 }; var ends = [];
    return (list || []).slice().sort(function (x, y) { return String(x.scheduled_time || '99').localeCompare(String(y.scheduled_time || '99')) || String(x.id).localeCompare(String(y.id)); }).map(function (a) {
      var h = timeToHour(a.scheduled_time); if (h == null) return { a: a, left: null, width: null, row: 0 };
      var s = Math.min(Math.max(h, axis.start), axis.start + axis.hours - 1), row = 0;
      while (ends[row] != null && ends[row] > s) row++;
      ends[row] = s + 1;
      return { a: a, left: (s - axis.start) / axis.hours * 100, width: 100 / axis.hours, row: row };
    });
  }

  // ---- hover pop-up (owner 2026-12-22: "ipakita mo ang full details… parang pop-up tab"): [label, value] rows, blanks skipped ----
  function tipRows(a, today) {
    var rows = [], d = ageDays(a, today), dist = Core.districtOf(a.barangay);
    function r(k, v) { if (v != null && String(v).trim() !== '') rows.push([k, String(v)]); }
    r('Subscriber', a.subscriber); r('Address', a.address); r('Barangay', a.barangay); r('District', dist ? 'District ' + dist : '');
    r('Contact', a.mobile_no); r('JO no.', a.jo_no); r('Account no.', a.acct_no);
    r('Installed by', (a.contractor_name || '') + (a.kind ? ' (' + (a.kind === 'inhouse' ? 'in-house' : 'subcon') + ')' : ''));
    r('Installer/s', a.installers_text); r('Transaction', a.tran_type);
    r('Closed', a.jo_date_closed ? String(a.jo_date_closed).slice(0, 10) + (d == null ? '' : ' · ' + d + ' d ago') : '');
    r('NAP / Port', a.nap_code || a.port_no ? (a.nap_code || '—') + ' / ' + (a.port_no || '—') : ''); r('Modem S/N', a.serial_no);
    if (a.assigned_to) { r('Given to', a.assigned_to + (a.assigned_by ? ' · by ' + a.assigned_by : '')); r('Schedule', (a.scheduled_date || '') + (a.scheduled_time ? ' ' + String(a.scheduled_time).slice(0, 5) : '')); }
    if (a.status === 'done') { r('Result', resultLabel(a.team_result) || a.visit_status); r('Remarks', a.remarks); }
    return rows;
  }

  return { PHOTOS: PHOTOS, PROOF: PROOF, RESULTS: RESULTS, resultOf: resultOf, resultLabel: resultLabel, photoLabelsFor: photoLabelsFor, photosByLabel: photosByLabel,
    missingPhotos: missingPhotos, submitErrors: submitErrors, stage: stage, isActive: isActive, ageDays: ageDays, filter: filter, facets: facets, sortRows: sortRows,
    blocks: blocks, hourToTime: hourToTime, tipRows: tipRows };
});
