// AHBA FieldOps — NAP monitoring core (pure logic, no I/O). Same rules as supabase/migrations/nap-0N-*.sql: change both together.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NapCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var DAY = 86400000;
  var STATUS = {
    AWT: 'Active (w/ tagging)', AWO: 'Active (w/o tagging)', VACANT: 'Vacant',
    RELEASED: 'Released', HILOSS: 'Hi Loss', DEFECTIVE: 'Defective', UNVERIFIED: 'Unverified'
  };
  var PORT_STATUSES = [STATUS.AWT, STATUS.AWO, STATUS.VACANT, STATUS.RELEASED, STATUS.HILOSS, STATUS.DEFECTIVE];
  var DEFAULTS = { freshnessDays: 14, fullMultiplier: 2, gpsFlagM: 50 };

  // ======================================================================================================================
  // ---------- phase 19: the ACCOUNT LABEL of an 'Active (w/ tagging)' port (nap-27). Self-contained; exported as NapCore.acct ----------
  // Same rule as the server (nap.desk_update_ports / set_port_pds / list_ports / _desk_result; change them together), the dashboard and the phone:
  //   INPUT: spaces, tabs and dashes ('-' and the Unicode dashes U+2010..U+2015, U+2212) are removed; what is left must be EXACTLY 13 of
  //   A-Z / a-z / 0-9 (ASCII only: a Cyrillic or full-width look-alike is refused; checked BEFORE upper-casing, so no locale can turn a
  //   look-alike into A-Z); it is saved UPPER-CASE. 13 digits stay valid exactly as before.
  //   KEY (comparing a STORED label, also older spellings): letters and digits only, upper-case = upper(regexp_replace(x, '[^A-Za-z0-9]', '', 'g')).
  var ACCT = (function () {
    var LEN = 13, D = String.fromCharCode;
    var SEP = new RegExp('[\\s' + D(0x2010) + '-' + D(0x2015) + D(0x2212) + '-]+', 'g');
    function str(v) { return String(v == null ? '' : v); }
    // ' abc-1234 567890 ' -> 'ABC1234567890'. Only ASCII a-z is upper-cased; anything else is kept as typed so that it fails the check.
    function norm(s) { return str(s).replace(SEP, '').replace(/[a-z]+/g, function (m) { return m.toUpperCase(); }); }
    function count(s) { return Array.from(s).length; }
    // '' when the label is valid, else the message for the person typing it
    function error(s) {
      var a = norm(s);
      if (!a) return 'Enter the 13-character account label (letters and numbers).';
      if (!/^[A-Z0-9]+$/.test(a)) return 'Letters and numbers only.';
      if (a.length !== LEN) return 'Exactly 13 characters (' + count(a) + ' entered).';
      return '';
    }
    function valid(s) { return error(s) === ''; }
    // the comparison KEY of a stored label (the server's index expression nap_ports_acct_key)
    function key(s) { return str(s).replace(/[^A-Za-z0-9]+/g, '').toUpperCase(); }
    function keyOk(s) { return /^[A-Z0-9]{13}$/.test(key(s)); }
    // the Ports-tab search text: 13 digits (spaces / dashes allowed, as before) or 13 letters / numbers typed WITHOUT spaces = an account label
    // (the value to send); anything else = part of a stencil (null). A stencil always has spaces, so 'QCY03 LP114 NP1' stays a stencil search.
    function query(q) {
      var t = str(q).trim(), n = t.replace(SEP, '');
      if (/^[0-9]{13}$/.test(n)) return n;
      if (!/\s/.test(t) && /^[A-Za-z0-9]{13}$/.test(n)) return n.toUpperCase();
      return null;
    }
    function hasLetter(s) { return /[A-Za-z]/.test(norm(s)); }
    // a save refused by a database WITHOUT phase 19 (it still answers NAP_TAG_FORMAT / NAP_PDS_NEEDS_ACCT for a label with letters): the readable
    // message, or '' when the error is something else. labels = the label(s) of that save.
    function olderServer(err, labels) {
      var m = str(err && (err.message || err.code) || err);
      if (!/NAP_TAG_FORMAT|NAP_PDS_NEEDS_ACCT/.test(m)) return '';
      if (!(labels || []).some(function (l) { return hasLetter(l) && keyOk(l); })) return '';
      return 'The database is not updated yet for account labels with letters: for now it accepts 13 digits only. Ask the system owner to apply the phase 19 update.';
    }
    return { LEN: LEN, norm: norm, error: error, valid: valid, key: key, keyOk: keyOk, query: query, hasLetter: hasLetter, olderServer: olderServer,
             PLACEHOLDER: '13 letters / numbers', HINT: 'Exactly 13 letters or numbers (A-Z, 0-9). Spaces and dashes are removed; letters become capitals.' };
  })();

  function opt(o) { var r = {}; for (var k in DEFAULTS) r[k] = (o && o[k] != null) ? o[k] : DEFAULTS[k]; return r; }
  function toMs(v) { return typeof v === 'number' ? v : v instanceof Date ? v.getTime() : Date.parse(v); }
  function isUsable(s) { return s === STATUS.VACANT || s === STATUS.RELEASED; }
  function isOccupied(s) { return s === STATUS.AWT || s === STATUS.AWO; }

  // 'QCY003 LP114 NP6-7-8' -> { prefix:'QCY003 LP114', nps:[6,7,8] }
  function parseStencil(str) {
    var m = /^\s*([A-Z]{3}\d{3} LP\d+) NP(\d+(?:-\d+)*)\s*$/i.exec(String(str || ''));
    if (!m) return null;
    return { prefix: m[1].toUpperCase(), nps: m[2].split('-').map(Number) };
  }

  // ports: the box's port rows [{status, verified_at}]. Same rule as the nap.box_status view. A port is checked when its status is not
  // Unverified and verified_at is a valid date. total = o.total when given (phase 2B: 8 x the box's NAP numbers, because port rows exist
  // only after an audit), else ports.length (boxes with pre-created Unverified rows, like the Bahay Toro pilot).
  //   free        = checked Vacant/Released ports verified within freshnessDays (an old free port does not count)
  //   installable = free > 0
  //   full        = every port checked, all occupied, newest check within freshnessDays x fullMultiplier
  //   issue       = newest check within freshnessDays and a Hi Loss / Defective port
  //   stale       = anything else that was checked; unverified = nothing checked
  function boxStatus(ports, now, o) {
    var c = opt(o), t = toMs(now), all = ports || [], total = o && o.total != null ? o.total : all.length;
    var seen = all.filter(function (p) { return p.status !== STATUS.UNVERIFIED && p.verified_at != null && isFinite(toMs(p.verified_at)); });
    if (!seen.length) return { kind: 'unverified', free: 0, checked: 0, bad: 0, total: total, ageDays: null };
    var age = function (p) { return (t - toMs(p.verified_at)) / DAY; };
    var newest = Math.max.apply(null, seen.map(function (p) { return toMs(p.verified_at); }));
    var ageFrac = (t - newest) / DAY;
    var free = seen.filter(function (p) { return isUsable(p.status) && !p.pds && age(p) <= c.freshnessDays; }).length;   // phase 14: a PDS port is never free
    var bad = seen.filter(function (p) { return p.status === STATUS.HILOSS || p.status === STATUS.DEFECTIVE; }).length;
    var full = seen.length === total && seen.every(function (p) { return isOccupied(p.status); });
    var blk = !!(o && (o.stage === 'NOT_RFS' || o.stage === 'FOR_REHAB_REPAIR'));   // phase 14: nap.stage_blocks_install (NapCore.p14.blocksInstall)
    var kind = free > 0 && !blk ? 'installable'
      : full && ageFrac <= c.freshnessDays * c.fullMultiplier ? 'full'
      : ageFrac <= c.freshnessDays && (bad > 0 || blk) ? 'issue'
      : 'stale';
    return { kind: kind, free: blk ? 0 : free, checked: seen.length, bad: bad, total: total, ageDays: Math.max(0, Math.floor(ageFrac)) };
  }
  // 8 ports per NAP number (nap.box_status.total since phase 2B)
  function boxTotal(npNumbers) { return 8 * (Array.isArray(npNumbers) ? npNumbers.length : 0); }

  // A JO's NAPCODE ('QCY003 LP114 NP6', 'qcy003 lp114 np6 p3' or the full 'QCY003 LP114 NP6-7-8') -> the search_boxes text for its
  // FIRST NAP number and what a matching box must satisfy. null when the code is not a stencil.
  function jobNapQuery(napcode) {
    var p = parseStencil(normStencil(napcode).replace(/ P\d+.*$/, ''));
    if (!p) return null;
    return { q: p.prefix + ' NP' + p.nps[0], prefix: p.prefix, np: p.nps[0] };
  }
  // The box of that NAP number among search results: same LP (prefix + ' NP', so LP11 never matches LP114) and the NAP number listed.
  function matchJobBox(rows, jq) {
    if (!jq) return null;
    return (rows || []).find(function (b) {
      return b && String(b.stencil || '').indexOf(jq.prefix + ' NP') === 0 && Array.isArray(b.np_numbers) && b.np_numbers.indexOf(jq.np) >= 0;
    }) || null;
  }

  // Full NAP flow (phase 7, nap-16): does the saved audit back the FULL NAP close-out? The NAP Details form (declared Full) and the
  // "this job's NAP is deactivated" record do (the server gate accepts both); a "not found" visit does not (open owner decision, DEPLOY-8.md).
  function fullNapOutcome(res, notFound) {
    if (res && res.jo_nap_inactive === true) return true;
    return !!res && !notFound;
  }
  // The deactivated-NAP record needs a JO, the picked (deactivated) NAP, at least one photo and a GPS fix. The server checks the same.
  function validateDeactRecord(o) {
    o = o || {};
    var errors = [];
    if (!o.jobId) errors.push({ code: 'NAP_JOB_REQUIRED', msg: 'A JO is required.' });
    if (!o.boxId) errors.push({ code: 'NAP_BAD_BOX', msg: 'Pick the deactivated NAP.' });
    if (!(o.photos >= 1)) errors.push({ code: 'NAP_PHOTO_REQUIRED', msg: 'Add at least one photo of the spot.' });
    if (!o.gps) errors.push({ code: 'NAP_GPS_REQUIRED', msg: 'GPS is required: turn on location and wait for the fix.' });
    return { ok: errors.length === 0, errors: errors };
  }

  function haversineM(lat1, lng1, lat2, lng2) {
    var R = 6371000, r = Math.PI / 180, dp = (lat2 - lat1) * r, dl = (lng2 - lng1) * r;
    var h = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  // mode 'install' -> installable boxes; 'audit' -> stale + unverified boxes. Nearest first.
  function nearest(boxes, from, mode, limit) {
    if (!from || from.lat == null || from.lng == null) return [];
    var want = mode === 'audit' ? ['stale', 'unverified'] : ['installable'];
    return (boxes || [])
      .filter(function (b) { return want.indexOf(b.kind) >= 0 && b.lat != null && b.lng != null; })
      .map(function (b) { var x = {}; for (var k in b) x[k] = b[k]; x.distance_m = haversineM(from.lat, from.lng, b.lat, b.lng); return x; })
      .sort(function (a, b) { return a.distance_m - b.distance_m; })
      .slice(0, limit == null ? 5 : limit);
  }

  // a: { ports:[{port,status,tag_acct}], photos:number, declaredFull:boolean, jobId?:string }. Server repeats these checks.
  // Errors accumulate in a fixed order: ports, tags, photo, full-has-free, job.
  function validateAudit(a) {
    var errors = [], ports = a.ports || [];
    var nums = {};
    ports.forEach(function (p) { if (Number.isInteger(p.port) && p.port >= 1 && p.port <= 8) nums[p.port] = true; });
    var statusOk = ports.every(function (p) { return PORT_STATUSES.indexOf(p.status) >= 0; });
    var intOk = ports.every(function (p) { return Number.isInteger(p.port); });
    if (ports.length !== 8 || Object.keys(nums).length !== 8 || !statusOk || !intOk)
      errors.push({ code: 'NAP_PORTS_INCOMPLETE', msg: 'Every port from P1 to P8 needs a status.' });
    var noTag = ports.filter(function (p) { return p.status === STATUS.AWT && !String(p.tag_acct || '').trim(); }).map(function (p) { return 'P' + p.port; });
    if (noTag.length) errors.push({ code: 'NAP_TAG_REQUIRED', msg: 'Enter the acct no. on the label of ' + noTag.join(', ') + '.' });
    // phase 19: a typed label must be 13 letters / numbers (NapCore.acct); the phone sends ACCT.norm of it
    var badTag = ports.filter(function (p) { return p.status === STATUS.AWT && String(p.tag_acct || '').trim() && !ACCT.valid(p.tag_acct); })
      .map(function (p) { return 'P' + p.port + ': ' + ACCT.error(p.tag_acct); });
    if (badTag.length) errors.push({ code: 'NAP_TAG_FORMAT', msg: 'Account label ' + badTag.join(' ') });
    if (!(a.photos >= 1)) errors.push({ code: 'NAP_PHOTO_REQUIRED', msg: 'At least one photo of the NAP reading is required.' });
    if (a.declaredFull) {
      var free = ports.filter(function (p) { return isUsable(p.status); }).map(function (p) { return 'P' + p.port; });
      if (free.length) errors.push({ code: 'NAP_FULL_HAS_FREE', msg: 'Not a Full NAP: ' + free.join(', ') + ' is free. Install there or change the audit.' });
      if (!String(a.jobId == null ? '' : a.jobId).trim()) errors.push({ code: 'NAP_JOB_REQUIRED', msg: 'A JO is required for a Full NAP.' });
    }
    return { ok: errors.length === 0, errors: errors };
  }

  function gpsFlag(distanceM, o) { return distanceM != null && distanceM > opt(o).gpsFlagM; }

  // ---------- dispatch helpers ----------
  function normStencil(s) { return String(s == null ? '' : s).trim().replace(/\s+/g, ' ').toUpperCase(); }

  var MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  function iso(y, m, d) {
    if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return '';
    var t = new Date(Date.UTC(y, m - 1, d));
    if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return '';
    return t.toISOString().slice(0, 10);
  }
  // Today's date in the Philippines (Asia/Manila, UTC+8, no daylight saving) as YYYY-MM-DD, whatever the computer's time zone.
  // The server's "overdue" uses the same day (nap.team_load: due_date < Manila today).
  function manilaToday(now) {
    var t = now == null ? Date.now() : now instanceof Date ? now.getTime() : Number(now);
    if (!isFinite(t)) return '';
    return new Date(t + 8 * 3600000).toISOString().slice(0, 10);
  }
  // true when dateStr (YYYY-MM-DD, as <input type=date> and parseDueDate give it) is before today in Manila: such a dispatch is
  // accepted but is overdue immediately. Blank or invalid dates are never past due.
  function isPastDue(dateStr, now) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr == null ? '' : dateStr).trim());
    if (!m || iso(+m[1], +m[2], +m[3]) !== m[0]) return false;
    var today = manilaToday(now);
    return !!today && m[0] < today;
  }
  function parseDueDate(v) {
    if (v == null || v === '') return '';
    if (v instanceof Date) {
      if (isNaN(v)) return '';
      // SheetJS (cellDates) returns LOCAL-midnight Dates, sometimes up to <60s early (tz quirks). Add 59s (NOT 12h: that
      // would roll 23:59 over into the next day), then read LOCAL fields. 12h was requested but contradicts the 23:59 case.
      var d = new Date(v.getTime() + 59 * 1000);
      return iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
    }
    if (typeof v === 'number') {
      if (!(v > 20000 && v < 80000)) return '';
      return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10);
    }
    var s = String(v).trim(), m;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) return iso(+m[1], +m[2], +m[3]);
    if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) return iso(+m[3], +m[1], +m[2]);
    if ((m = /^(\d{1,2})-([A-Za-z]{3})[A-Za-z]*-(\d{2}|\d{4})$/.exec(s))) {
      var mo = MONTHS[m[2].toLowerCase()], y = +m[3]; if (y < 100) y += 2000;
      return mo ? iso(y, mo, +m[1]) : '';
    }
    return '';
  }

  // grid: array of arrays. Header row optional (a cell named stencil / nap...). Returns rows ready for nap.dispatch_match.
  function parseDispatchRows(grid) {
    var rows = [], skipped = 0, warnings = [];
    var data = (grid || []).filter(function (r) { return r && r.some(function (c) { return String(c == null ? '' : c).trim() !== ''; }); });
    var si = 0, ti = 1, di = 2, start = 0;
    var STENCIL_H = /^(nap[ _]?stencil|stencil|nap([ _]?name)?)$/i;
    if (data.length && data[0].some(function (c) { return STENCIL_H.test(String(c == null ? '' : c).trim()); })) {
      var h = data[0].map(function (c) { return String(c == null ? '' : c).trim(); });
      si = h.findIndex(function (c) { return STENCIL_H.test(c); });
      ti = h.findIndex(function (c) { return /^team$/i.test(c); });
      di = h.findIndex(function (c) { return /^(due|due[ _]?date|date|date[ _]?activity|petsa)$/i.test(c); });
      start = 1;
      if (ti < 0 && di < 0) warnings.push('The list has a header but no team or due column was recognized (use TEAM and DUE DATE / DATE ACTIVITY). Rows have no team.');
      else if (ti < 0) warnings.push('No TEAM column recognized in the header. Rows have no team.');
    }
    for (var i = start; i < data.length; i++) {
      var r = data[i], st = normStencil(si >= 0 ? r[si] : '');
      if (!st) { skipped++; continue; }
      var raw = di >= 0 ? r[di] : '', due = parseDueDate(raw);
      if (String(raw == null ? '' : raw).trim() !== '' && !due) warnings.push('Cannot read the date "' + raw + '" in ' + st);
      rows.push({ stencil: st, team: ti >= 0 && r[ti] != null ? String(r[ti]).trim().toUpperCase() : '', due: due });
    }
    return { rows: rows, skipped: skipped, warnings: warnings };
  }

  function splitDelimited(text, delim) {
    var rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"') q = true;
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\r' || ch === '\n') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    row.push(cell); rows.push(row);
    return rows;
  }
  // tab if the first non-blank line has one, else comma / semicolon (whichever appears more; comma on a tie), ignoring quoted text
  function detectDelimiter(t) {
    var first = String(t || '').split(/\r\n|\n|\r/).find(function (l) { return l.trim() !== ''; }) || '';
    var unq = first.replace(/"[^"]*("|$)/g, '');  // ignore delimiters inside double quotes
    var count = function (c) { return unq.split(c).length - 1; };
    return count('\t') > 0 ? '\t' : count(',') >= count(';') && count(',') > 0 ? ',' : count(';') > 0 ? ';' : ',';
  }
  function parseDispatchText(text) {
    var t = String(text == null ? '' : text).replace(/^\uFEFF/, '');
    if (!t.trim()) return { rows: [], skipped: 0, warnings: [] };
    return parseDispatchRows(splitDelimited(t, detectDelimiter(t)));
  }

  // Mirrors the SQL rule in nap.submit_audit (geo block). accuracyM / distanceM in meters.
  function geoDecision(o) {
    o = o || {};
    var c = { accMaxM: 30, moveMaxM: 300, refineM: 50, minMoveM: 3 };
    for (var k in c) if (o[k] != null) c[k] = o[k];
    if (o.accuracyM == null || !(o.accuracyM >= 0)) return { action: 'none', reason: 'no_accuracy' };
    if (o.accuracyM > c.accMaxM) return { action: 'none', reason: 'low_accuracy' };
    if (!o.hasCoords) return { action: 'applied', reason: 'no_coords' };
    if (typeof o.distanceM !== 'number' || !isFinite(o.distanceM)) return { action: 'none', reason: 'no_distance' };
    if (o.distanceM < c.minMoveM) return { action: 'none', reason: 'no_change' };
    if (o.distanceM <= c.refineM) return { action: 'applied', reason: 'refine' };
    if (o.distanceM <= c.moveMaxM) return { action: 'moved', reason: 'moved' };
    return { action: 'proposed', reason: 'too_far' };
  }

  function within(boxes, from, radiusM) {
    return (boxes || [])
      .filter(function (b) { return b && b.lat != null && b.lng != null; })
      .map(function (b) { var x = {}; for (var k in b) x[k] = b[k]; x.distance_m = haversineM(from.lat, from.lng, b.lat, b.lng); return x; })
      .filter(function (b) { return b.distance_m <= radiusM; })
      .sort(function (a, b) { return a.distance_m - b.distance_m; });
  }
  // ---- Range expansion (radius presets, clamp, labels, phone steps). Pure; the server (nap.boxes_near) allows 1..5000 m, <= 500 rows.
  var RANGE_PRESETS = [150, 300, 500, 1000, 2000], RANGE_MIN = 50, RANGE_MAX = 2000, RANGE_DEFAULT = 150, RANGE_PAGE = 300;
  var PHONE_RANGES = [{ m: 1500, n: 60 }, { m: 3000, n: 100 }, { m: 5000, n: 100 }];
  function clampRange(v) { var n = Math.round(Number(v)); return v === '' || v == null || !isFinite(n) ? null : Math.min(RANGE_MAX, Math.max(RANGE_MIN, n)); }
  function fmtRange(m) {
    var n = Math.round(Number(m));
    if (!isFinite(n)) return '';
    return n < 1000 ? n + ' m' : String(Math.round(n / 100) / 10).replace(/\.0$/, '') + ' km';
  }
  function rangeCapped(count, limit) { return limit > 0 && count >= limit; }
  function rangeCapMsg(count, limit) { return rangeCapped(count, limit) ? 'Showing the nearest ' + limit + ': reduce the range to see all.' : ''; }
  function phoneRange(i) { var k = Math.min(PHONE_RANGES.length - 1, Math.max(0, Math.floor(Number(i)) || 0)); return { step: k, m: PHONE_RANGES[k].m, n: PHONE_RANGES[k].n, label: 'Within ' + fmtRange(PHONE_RANGES[k].m), last: k === PHONE_RANGES.length - 1 }; }
  function nextPhoneRange(i) { return phoneRange((Math.floor(Number(i)) || 0) + 1); }
  function parseLatLng(text) {
    var m = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(String(text == null ? '' : text));
    if (!m) return null;
    var lat = parseFloat(m[1]), lng = parseFloat(m[2]);
    if (!(lat >= 4 && lat <= 22 && lng >= 116 && lng <= 128)) return null;
    return { lat: lat, lng: lng };
  }

  // ---------- NAP Master (import / export) helpers. The server (nap._master_run, nap-12) validates every row: these only read files. ----------
  var MASTER_IMPORT_COLS = ['stencil', 'barangay', 'district', 'dwelling', 'street', 'olt', 'lat', 'lng', 'converge_available', 'active', 'note'];
  var MASTER_EXPORT_COLS = ['stencil', 'barangay', 'district', 'dwelling', 'street', 'olt', 'lat', 'lng', 'geo_source', 'geo_updated_at', 'np_numbers',
    'total_ports', 'status', 'checked_ports', 'free_ports', 'bad_ports', 'age_days', 'last_audit_at', 'last_audit_team', 'converge_available', 'active',
    'port_remarks'];
  // phase 13 (nap-22): port_remarks is the LAST column, read-only. A database without nap-22 does not return it: the export then has exactly
  // the 21 columns it had before (masterExportCols decides from the rows the server sent).
  var MASTER_EXPORT_COLS_V1 = MASTER_EXPORT_COLS.filter(function (c) { return c !== 'port_remarks'; });
  // grey (computed) export columns: recognized and ignored on import, so an exported file can be imported back as is
  var MASTER_COMPUTED = MASTER_EXPORT_COLS.filter(function (c) { return MASTER_IMPORT_COLS.indexOf(c) < 0; });
  var MASTER_NUMERIC = { lat: 1, lng: 1, total_ports: 1, checked_ports: 1, free_ports: 1, bad_ports: 1, age_days: 1, converge_available: 1, pds_ports: 1 };
  // phase 14 (nap-23): two more read-only columns AFTER port_remarks, only when the database sends them (nap.export_stage_pds): the stage
  // label and the number of PDS ports. Grey / computed like the others: ignored on import.
  var MASTER_EXPORT_P14 = ['stage', 'pds_ports'];
  var MASTER_MAX_ROWS = 5000, MASTER_BATCH = 1000;
  // header spellings (after headerKey: lower case, non-alphanumerics -> '_')
  var MASTER_ALIAS = {
    stencil: /^(nap_?stencil|stencil|nap|nap_?name)$/, barangay: /^(barangay|brgy|barangay_?name)$/, district: /^(district|dist|district_?no)$/,
    dwelling: /^(dwelling|dwelling_?type)$/, street: /^(street|street_?name|street_?area)$/, olt: /^(olt|olt_?name)$/,
    lat: /^(lat|latitude)$/, lng: /^(lng|lon|long|longitude)$/, converge_available: /^(converge_?available|converge|available|avail)$/,
    active: /^(active|is_?active)$/, note: /^(note|notes|remark|remarks)$/
  };
  // READ ME sheet of the dashboard's .xlsx export. JSON-style strings on purpose: scripts/nap-build-templates.py reads this same list
  // for docs/nap-monitoring/templates/NAP-Export-Template.xlsx, so the template and the real export never disagree.
  var MASTER_EXPORT_README = [
    "NAP MASTER EXPORT (NAP Dashboard, tab NAP Master)",
    "",
    "One row = one NAP box (the physical box, as in the Converge POI list). The red column (stencil) is the key: never change it.",
    "Master columns (blue, editable, imported back): stencil, barangay, district, dwelling, street, olt, lat, lng, converge_available, active.",
    "Computed columns (grey, read-only, IGNORED when this file is imported back): geo_source (seed | audit | manual), geo_updated_at, np_numbers,",
    "  total_ports (8 per NAP number), status (installable | full | issue | stale | unverified | inactive), checked_ports, free_ports (fresh Vacant only: a stored Released port counts as Vacant; never a PDS port),",
    "  bad_ports (Hi-Loss Port / Defective Port), age_days (days since the newest check), last_audit_at and last_audit_team (the newest real audit: not-found visits",
    "  are skipped, so both are empty for a box that was only ever reported not found),",
    "  port_remarks (the port remarks of the box, read-only: 'NP6 P1: text; NP7 P5: text', every NAP number, by NAP number then port; empty when",
    "  the box has none; cut at 2,000 characters, ending with an ellipsis. Remarks are written in the NAP detail, never by an import),",
    "  stage (the NAP stage, read-only: FOR NAP AUDIT - No Tagging | FULL NAP - all ports with thermal tagging | NOT RFS - Not ready for selling |",
    "  FOR REHAB/FOR REPAIR - with defective pigtail - hi loss; empty = no stage. NOT RFS and FOR REHAB/FOR REPAIR are never installable),",
    "  pds_ports (ports with a PDS status: PDS - For Tracing or PDS - Deleted in ACL, IBAS pending / permanent disconnection; never counted free until an admin sets the port Vacant).",
    "",
    "TO UPDATE BOXES: edit the blue columns, save as .xlsx or .csv, then NAP Master > Import > preview > Apply. Up to 5,000 rows per import file,",
    "  so import one barangay (or a 5,000-row part of the whole-QC file) at a time.",
    "- A blank cell never erases existing data.",
    "- TEAM GPS WINS: a box whose geo_source is audit (its location came from a team's GPS) keeps its coordinates; imported lat/lng are ignored for it.",
    "- active: YES or NO. NO deactivates the NAP: hidden from every list, map, search and dispatch, open dispatches cancelled, no new audits;",
    "  its history is kept. YES brings it back with its history. Deactivated boxes appear only in this export (status inactive).",
    "- Port statuses, audits, photos and dispatch history are never changed by an import.",
    "Dates and times are in the time zone of the computer that made the export (Philippine time on AHBA computers)."
  ];
  // same rule as nap._master_run: PREFIX LP## NP#(-#)*, NAP numbers of 1 to 4 digits
  var MASTER_STENCIL = /^[A-Z0-9]+ LP[0-9]+ NP[0-9]{1,4}(-[0-9]{1,4})*$/;

  function headerKey(c) { return String(c == null ? '' : c).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''); }
  // canonical import column for a header cell, '#computed' for a known export-only column, or null
  function masterColumn(h) {
    var k = headerKey(h);
    if (!k) return null;
    for (var c in MASTER_ALIAS) if (MASTER_ALIAS[c].test(k)) return c;
    return MASTER_COMPUTED.indexOf(k) >= 0 || MASTER_EXPORT_P14.indexOf(k) >= 0 ? '#computed' : null;
  }
  function isMasterStencil(s) { return MASTER_STENCIL.test(normStencil(s)); }
  // 'QCY003 LP114 NP6-8-7-7' -> [6,7,8] (sorted, unique), as the server stores np_numbers; null when not a valid stencil
  function stencilNps(s) {
    var t = normStencil(s);
    if (!MASTER_STENCIL.test(t)) return null;
    var seen = {};
    return t.split(' NP')[1].split('-').map(Number).filter(function (n) { if (seen[n]) return false; seen[n] = true; return true; }).sort(function (a, b) { return a - b; });
  }
  // One cell as text for the server: booleans TRUE/FALSE, finite numbers as written by JS, whitespace collapsed, trimmed. A leading
  // apostrophe that our CSV export put in front of = + - @ (formula guard) is removed again.
  function masterCell(v) {
    if (v == null) return '';
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (typeof v === 'number') return isFinite(v) ? String(v) : '';
    if (v instanceof Date) return isNaN(v) ? '' : v.toISOString();
    var s = String(v).replace(/[\s\u00a0\ufeff]+/g, ' ').trim();
    return /^'[=+\-@]/.test(s) ? s.slice(1) : s;
  }
  function isBlankRow(r) { return !r || !r.some(function (c) { return masterCell(c) !== ''; }); }
  // index of the header row (the first row, among the first 20 non-blank ones, that has a stencil column), or -1
  function findMasterHeader(grid) {
    var seen = 0;
    for (var i = 0; i < (grid || []).length && seen < 20; i++) {
      var r = grid[i]; if (isBlankRow(r)) continue; seen++;
      if (r.some(function (c) { return masterColumn(c) === 'stencil'; })) return i;
    }
    return -1;
  }
  // grid: array of arrays (one sheet / CSV). firstRow = spreadsheet row number of grid[0] (default 1).
  // Returns { rows:[{row, stencil, ...only the columns the file has}], blank, columns:[canonical], ignored:[computed headers], unknown:[headers],
  //           warnings:[], error } . Rows are never dropped except fully blank ones (counted in `blank`): a row without a stencil is still
  // sent, so the preview reports it (bad_stencil).
  function parseMasterGrid(grid, firstRow) {
    var out = { rows: [], blank: 0, columns: [], ignored: [], unknown: [], warnings: [], error: null };
    var base = firstRow == null ? 1 : firstRow, hi = findMasterHeader(grid);
    if (hi < 0) { out.error = 'No header row with a "stencil" column was found. Use the NAP Master import template (or an exported file).'; return out; }
    var map = {}, head = grid[hi];
    head.forEach(function (c, j) {
      var col = masterColumn(c), label = masterCell(c);
      if (!label) return;
      if (col === '#computed') { out.ignored.push(label); return; }
      if (!col) { out.unknown.push(label); return; }
      if (map[col] != null) { out.warnings.push('Column "' + label + '" appears twice; the first one is used.'); return; }
      map[col] = j; out.columns.push(col);
    });
    for (var i = hi + 1; i < grid.length; i++) {
      var r = grid[i] || [];
      if (isBlankRow(r)) { out.blank++; continue; }
      var o = { row: base + i };
      for (var col in map) o[col] = col === 'stencil' ? normStencil(masterCell(r[map[col]])) : masterCell(r[map[col]]);
      out.rows.push(o);
    }
    if (out.rows.length > MASTER_MAX_ROWS) out.error = 'Up to ' + MASTER_MAX_ROWS.toLocaleString('en-US') + ' rows per file (this file has ' + out.rows.length.toLocaleString('en-US') + '). Split it into smaller files.';
    else if (!out.rows.length) out.error = 'The file has a header but no rows.';
    return out;
  }
  // a .csv / .tsv file of the NAP Master: same splitter and delimiter rule as Dispatch; blank lines are kept so row numbers match the file
  function parseMasterText(text) { var t = String(text == null ? '' : text).replace(/^\uFEFF/, ''); return parseMasterGrid(splitDelimited(t, detectDelimiter(t)), 1); }
  function splitBatches(arr, n) { var out = [], size = Math.max(1, n || MASTER_BATCH); for (var i = 0; i < (arr || []).length; i += size) out.push(arr.slice(i, i + size)); return out; }

  // CSV: every cell quoted; text that a spreadsheet would run as a formula (= + - @ tab CR) gets a leading apostrophe (numbers never do)
  function csvCell(v, numeric) {
    var t = v == null ? '' : String(v);
    if (!numeric && /^[=+\-@\t\r]/.test(t)) t = "'" + t;
    return '"' + t.replace(/"/g, '""') + '"';
  }
  function toCsv(head, rows, numericCols) {
    var num = numericCols || {};
    return [head.map(function (h) { return csvCell(h); }).join(',')].concat((rows || []).map(function (r) {
      return r.map(function (v, j) { return csvCell(v, !!num[head[j]] && typeof v === 'number'); }).join(',');
    })).join('\r\n');
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  // ISO timestamp -> 'YYYY-MM-DD HH:MM' in the browser's time zone ('' when empty / unreadable)
  function fmtStamp(v) {
    if (v == null || v === '') return '';
    var d = new Date(v); if (isNaN(d)) return '';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  // the export's columns for the rows the server returned: with port_remarks when the server sends that field (nap-22), else the 21 before it
  function masterExportCols(rows) {
    var has = (rows || []).some(function (r) { return r && typeof r === 'object' && Object.prototype.hasOwnProperty.call(r, 'port_remarks'); });
    var p14 = (rows || []).some(function (r) { return r && typeof r === 'object' && Object.prototype.hasOwnProperty.call(r, 'stage') && Object.prototype.hasOwnProperty.call(r, 'pds_ports'); });
    return (has ? MASTER_EXPORT_COLS : MASTER_EXPORT_COLS_V1).concat(has && p14 ? MASTER_EXPORT_P14 : []);
  }
  // one export_boxes row -> the export sheet's cells, in cols order (default MASTER_EXPORT_COLS; numbers stay numbers, timestamps become
  // local text). Safe as an Array.map callback (a non-array second argument is ignored).
  function masterExportCells(b, cols) {
    return (Array.isArray(cols) ? cols : MASTER_EXPORT_COLS).map(function (c) {
      var v = b ? b[c] : null;
      if (c === 'geo_updated_at' || c === 'last_audit_at') return fmtStamp(v);
      if (c === 'stage') return v == null || v === '' ? '' : (P14.label(v) || String(v));   // phase 14: the label, not the code
      if (MASTER_NUMERIC[c]) return v == null || v === '' || !isFinite(Number(v)) ? '' : Number(v);
      return v == null ? '' : String(v);
    });
  }
  function masterFileName(scope, ext, now) {
    var d = now instanceof Date ? now : new Date();
    var slug = String(scope || 'whole-qc').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'whole-qc';
    return 'nap-master-' + slug + '-' + d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + '.' + ext;
  }
  // error rows of a preview / apply -> CSV text (row, stencil, reason codes, reason text)
  function masterErrorsCsv(results) {
    var rows = (results || []).filter(function (r) { return r && r.status === 'error'; }).map(function (r) {
      var rs = r.reasons || [];
      return [r.row, r.stencil, rs.map(function (x) { return x.code; }).join('; '), rs.map(function (x) { return x.text; }).join('; ')];
    });
    return toCsv(['row', 'stencil', 'reason', 'details'], rows, {});
  }

  // ---------- dispatch basket + plan (phase 4; server: nap.dispatch_plan, same caps) ----------
  // The basket is an ordered list of box ids (strings). Box details live outside it (info: id -> box row) so the basket itself can be
  // stored as ids only. A plan is an ordered list of {team, due, box_ids}; the dashboard sends it to nap.dispatch_plan as is.
  var BASKET_MAX = 2000, PLAN_MAX_TEAMS = 20;
  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function isUuid(s) { return typeof s === 'string' && UUID_RE.test(s); }
  function uniq(list) { var seen = {}, out = []; (list || []).forEach(function (x) { if (x != null && x !== '' && !seen[x]) { seen[x] = true; out.push(x); } }); return out; }
  // Adds ids in order, skipping ones already there and stopping at cap. {ids (new array), added, dup, over}
  function basketAdd(ids, add, cap) {
    var max = cap == null ? BASKET_MAX : cap, cur = (ids || []).slice(), have = {}, added = 0, dup = 0, over = 0;
    cur.forEach(function (x) { have[x] = true; });
    (add || []).forEach(function (x) {
      if (x == null || x === '') return;
      if (have[x]) { dup++; return; }
      if (cur.length >= max) { over++; return; }
      have[x] = true; cur.push(x); added++;
    });
    return { ids: cur, added: added, dup: dup, over: over };
  }
  function basketRemove(ids, rm) { var gone = {}; (rm || []).forEach(function (x) { gone[x] = true; }); return (ids || []).filter(function (x) { return !gone[x]; }); }
  function brgyName(b) { return b ? (String(b.barangay == null ? '' : b.barangay).trim() || 'UNASSIGNED') : 'UNKNOWN'; }
  // [{barangay, n}] most NAPs first, then by name. An id without info counts as UNKNOWN (still loading, or not in the master).
  function basketGroups(ids, info) {
    var m = {};
    (ids || []).forEach(function (id) { var k = brgyName(info && info[id]); m[k] = (m[k] || 0) + 1; });
    return Object.keys(m).map(function (k) { return { barangay: k, n: m[k] }; }).sort(function (a, b) { return b.n - a.n || (a.barangay < b.barangay ? -1 : a.barangay > b.barangay ? 1 : 0); });
  }
  // sessionStorage text -> ids (uuids only, de-duplicated, capped); anything unreadable -> []
  function basketParse(text, cap) {
    var arr; try { arr = JSON.parse(text); } catch (e) { return []; }
    if (!Array.isArray(arr)) return [];
    return uniq(arr.filter(isUuid)).slice(0, cap == null ? BASKET_MAX : cap);
  }
  // Position of a point on a Hilbert curve (65,536 x 65,536 cells) laid over a square frame: points close on the curve are close on the
  // ground, so cutting the curve into contiguous pieces gives compact areas. The frame defaults to Quezon City; walkOrder fits it to the
  // boxes being split (a tighter frame = a finer curve over them). Outside the frame a point is clamped to the edge.
  var QC_FRAME = { lat0: 14.55, lng0: 120.95, size: 0.25 }, HN = 65536;
  function hilbertIndex(lat, lng, frame) {
    var f = frame || QC_FRAME, n = HN;
    function cell(v, a) { var c = Math.floor((v - a) / f.size * n); return c < 0 ? 0 : c >= n ? n - 1 : c; }
    var x = cell(lng, f.lng0), y = cell(lat, f.lat0), d = 0, s, rx, ry, t;
    for (s = n / 2; s >= 1; s = s / 2) {
      rx = (x & s) > 0 ? 1 : 0; ry = (y & s) > 0 ? 1 : 0;
      d += s * s * ((3 * rx) ^ ry);
      if (ry === 0) { if (rx === 1) { x = n - 1 - x; y = n - 1 - y; } t = x; x = y; y = t; }
    }
    return d;
  }
  // the smallest square frame around the points (a little margin), or the QC frame when there is nothing to fit
  function fitFrame(pts) {
    if (!pts.length) return QC_FRAME;
    var la0 = Infinity, la1 = -Infinity, ln0 = Infinity, ln1 = -Infinity;
    pts.forEach(function (p) { la0 = Math.min(la0, p[0]); la1 = Math.max(la1, p[0]); ln0 = Math.min(ln0, p[1]); ln1 = Math.max(ln1, p[1]); });
    var size = Math.max(la1 - la0, ln1 - ln0, 1e-6) * 1.001;
    return { lat0: la0, lng0: ln0, size: size };
  }
  function hasXY(b) { return b && b.lat != null && b.lng != null && b.lat !== '' && b.lng !== '' && isFinite(Number(b.lat)) && isFinite(Number(b.lng)); }
  function cmpStr(a, b) { a = String(a == null ? '' : a); b = String(b == null ? '' : b); return a < b ? -1 : a > b ? 1 : 0; }
  // Boxes in "walking order": barangay by barangay (barangays ordered by where their boxes are, along the same curve; barangays with no
  // coordinates at all last, by name), inside a barangay the boxes with coordinates along the curve, then the ones without coordinates
  // by street then stencil. Ties by stencil then id: the order never depends on the input order.
  function walkOrder(boxes) {
    var groups = {}, list = [], all = uniqBy(boxes);
    var frame = fitFrame(all.filter(hasXY).map(function (b) { return [Number(b.lat), Number(b.lng)]; }));
    all.forEach(function (b) { var k = brgyName(b); (groups[k] = groups[k] || []).push(b); });
    Object.keys(groups).forEach(function (k) {
      var g = groups[k], xy = [], no = [], sx = 0, sy = 0;
      g.forEach(function (b) { if (hasXY(b)) { xy.push({ b: b, h: hilbertIndex(Number(b.lat), Number(b.lng), frame) }); sx += Number(b.lat); sy += Number(b.lng); } else no.push(b); });
      xy.sort(function (p, q) { return p.h - q.h || cmpStr(p.b.stencil, q.b.stencil) || cmpStr(p.b.box_id, q.b.box_id); });
      no.sort(function (p, q) { return cmpStr(p.street, q.street) || cmpStr(p.stencil, q.stencil) || cmpStr(p.box_id, q.box_id); });
      list.push({ name: k, key: xy.length ? hilbertIndex(sx / xy.length, sy / xy.length, frame) : null, boxes: xy.map(function (p) { return p.b; }).concat(no) });
    });
    list.sort(function (a, b) {
      if ((a.key == null) !== (b.key == null)) return a.key == null ? 1 : -1;
      return (a.key == null ? 0 : a.key - b.key) || cmpStr(a.name, b.name);
    });
    return [].concat.apply([], list.map(function (g) { return g.boxes; }));
  }
  function uniqBy(boxes) { var seen = {}; return (boxes || []).filter(function (b) { if (!b || b.box_id == null || seen[b.box_id]) return false; seen[b.box_id] = true; return true; }); }
  // Splits the boxes over the teams (in the order given): walking order, cut into contiguous pieces whose sizes differ by at most 1
  // (the first n % k teams get one more). Deterministic. -> [{team, box_ids}] (one entry per team, possibly empty).
  function splitEvenly(boxes, teams) {
    var tl = uniq((teams || []).map(function (t) { return t == null ? '' : String(t); }));
    if (!tl.length) return [];
    var order = walkOrder(boxes), n = order.length, k = tl.length, base = Math.floor(n / k), extra = n % k, at = 0;
    return tl.map(function (t, i) {
      var size = base + (i < extra ? 1 : 0), part = order.slice(at, at + size); at += size;
      return { team: t, box_ids: part.map(function (b) { return b.box_id; }) };
    });
  }
  // Moves ids to toTeam (appended in the given order; the team entry is added when missing). toTeam '' / null = unassign (remove only).
  function moveBoxes(plan, ids, toTeam) {
    var mv = uniq(ids), gone = {}; mv.forEach(function (x) { gone[x] = true; });
    var out = (plan || []).map(function (e) { var c = {}; for (var k in e) c[k] = e[k]; c.box_ids = (e.box_ids || []).filter(function (x) { return !gone[x]; }); return c; });
    if (toTeam) {
      var t = out.find(function (e) { return e.team === toTeam; });
      if (!t) { t = { team: toTeam, box_ids: [] }; out.push(t); }
      t.box_ids = t.box_ids.concat(mv);
    }
    return out;
  }
  // Per team: NAP count (excluded ones apart), barangays covered (most first). excluded: id -> reason (open item, inactive, unknown).
  // A box listed under two teams counts for the first only (the server rule: first assignment wins).
  function planSummary(plan, info, excluded) {
    var seen = {}, total = 0, out = (plan || []).map(function (e) {
      var ids = [], ex = 0, dup = 0;
      (e.box_ids || []).forEach(function (id) { if (seen[id]) { dup++; return; } seen[id] = true; if (excluded && excluded[id]) ex++; else ids.push(id); });
      total += ids.length;
      return { team: e.team, due: e.due || '', count: ids.length, excluded: ex, duplicate: dup, barangays: basketGroups(ids, info) };
    });
    return { teams: out, total: total };
  }
  // The nap.dispatch_plan payload: excluded and repeated ids dropped, teams without NAPs dropped, blank due = null.
  function planPayload(plan, excluded, o) {
    o = o || {};
    var seen = {}, as = [];
    (plan || []).forEach(function (e) {
      var ids = (e.box_ids || []).filter(function (id) { if (seen[id] || (excluded && excluded[id])) return false; seen[id] = true; return true; });
      if (ids.length && e.team) as.push({ team: e.team, due: e.due ? String(e.due) : null, box_ids: ids });
    });
    var p = { source: 'plan', assignments: as };
    if (o.note) p.note = String(o.note);
    return p;
  }

  // ---------- dashboard access (phase 5; phase 8 adds FieldOps accounts) ----------
  // What the NAP Dashboard shows for a nap.my_role() value. The server is the real guard; this only decides the screens.
  //   superadmin / admin: every tab (Pilot included); dispatcher: every tab but Pilot;
  //   viewer (granted GC console user) and field (an ACTIVE pilot field team: nap.pilot_access role 'field', phase 8): the Board only,
  //   read-only (no basket / checkboxes, no CSV export, no audit history / photos / account numbers in the NAP detail);
  //   anything else: no access ({ok: false, message}). viewerFlag (nap.is_viewer()) is no longer needed for 'field' (kept for callers).
  //   o.email: the signed-in email; a FieldOps account (@ahbafield.app) without access gets FIELD_NO_ACCESS_MSG (the pilot is the gate).
  var DASH_TABS = ['board', 'audits', 'dispatch', 'master', 'pilot'];
  // Shown to a signed-in account that may not open the dashboard (phase 5: view-only access is the Access Control entry 'napboard',
  // granted by the superadmin to GC console users; phase 8: FieldOps accounts need an active NAP pilot row).
  var NO_ACCESS_MSG = 'You do not have access to NAP Board. Ask the superadmin to grant it in Access Control.';
  var FIELD_NO_ACCESS_MSG = 'You do not have access to NAP Monitoring. Ask the dispatcher/superadmin to add your account to the NAP pilot.';
  function dashAccess(role, viewerFlag, o) {
    var r = typeof role === 'string' ? role : 'none';
    // o.handoff: a session handed over from the FieldOps phone app is ALWAYS the view-only Board, whatever stronger role the account has
    if (o && o.handoff === true && (r === 'superadmin' || r === 'admin' || r === 'dispatcher' || r === 'viewer')) r = 'field';
    var full = { ok: true, viewOnly: false, canExport: true, canBasket: true, canHistory: true, canTagAcct: true };
    if (r === 'superadmin' || r === 'admin') return Object.assign({ role: r, tabs: DASH_TABS.slice() }, full);
    if (r === 'dispatcher') return Object.assign({ role: r, tabs: DASH_TABS.filter(function (t) { return t !== 'pilot'; }) }, full);
    var ro = { viewOnly: true, canExport: false, canBasket: false, canHistory: false, canTagAcct: false };
    if (r === 'viewer') return Object.assign({ ok: true, role: 'viewer', tabs: ['board'] }, ro);
    if (r === 'field') return Object.assign({ ok: true, role: 'field', tabs: ['board'] }, ro);
    var msg = isFieldEmail(o && o.email) ? FIELD_NO_ACCESS_MSG : NO_ACCESS_MSG;
    return Object.assign({ ok: false, role: r, tabs: [], message: msg }, ro);
  }

  // ---------- sign-in (phase 8): console and FieldOps accounts on one form ----------
  // Console accounts are username@ahbadash.app (app.js dashEmailFor), FieldOps accounts team@ahbafield.app (mobile-a.js emailFor): both
  // trim + lower-case the username. A bare username tries the console account first, then the FieldOps account; an email is used as typed
  // (trimmed, lower-cased like before). The form shows ONE generic error whichever failed, so it never tells which account exists.
  var DASH_DOMAIN = 'ahbadash.app', FIELD_DOMAIN = 'ahbafield.app';
  var SIGNIN_ERR_MSG = 'Wrong username or password';
  function signInEmails(input) {
    var s = String(input == null ? '' : input).trim().toLowerCase();
    if (!s || s.length > 254) return [];
    if (s.indexOf('@') >= 0) return [s];
    if (/\s/.test(s)) return [];
    return [s + '@' + DASH_DOMAIN, s + '@' + FIELD_DOMAIN];
  }
  function isFieldEmail(email) {
    var e = String(email == null ? '' : email).trim().toLowerCase(), i = e.lastIndexOf('@');
    return i > 0 && e.slice(i + 1) === FIELD_DOMAIN;
  }
  // the team code a FieldOps account works as (public.my_team(): upper-case email local part); '' for any other account
  function teamOfEmail(email) {
    return isFieldEmail(email) ? String(email).trim().split('@')[0].toUpperCase() : '';
  }

  // ---------- FieldOps -> NAP site handoff (phase 8) ----------
  // The phone opens https://nap.ahbadevt.com/#h=<access token>. The fragment never reaches a server. The dashboard reads it ONCE, removes
  // it from the address bar before anything else, and keeps the token in memory only. Only a FieldOps account's token is accepted.
  var HANDOFF_MAX = 8192, HANDOFF_MIN_LEFT_S = 60;
  // the h= value of a location.hash ('#h=...' or '#a=1&h=...'), or '' when there is none. Never throws.
  function handoffToken(hash) {
    var h = String(hash == null ? '' : hash);
    if (h.length > HANDOFF_MAX * 2) return '';
    var parts = h.replace(/^#/, '').split('&');
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].slice(0, 2) === 'h=') { try { return decodeURIComponent(parts[i].slice(2)); } catch (e) { return ''; } }
    }
    return '';
  }
  function b64urlJson(part) {
    var b = part.replace(/-/g, '+').replace(/_/g, '/');
    while (b.length % 4) b += '=';
    var bin = typeof atob === 'function' ? atob(b) : Buffer.from(b, 'base64').toString('binary');
    var txt;
    try { txt = decodeURIComponent(bin.split('').map(function (c) { return '%' + ('0' + c.charCodeAt(0).toString(16)).slice(-2); }).join('')); } catch (e) { txt = bin; }
    return JSON.parse(txt);
  }
  // {ok: true, token, email, team, exp} or {ok: false, reason}. now = ms (default Date.now()). Checks the SHAPE and the claims only: the
  // signature is checked by Supabase on every request (a forged token gets 401 there). reason never contains the token.
  function checkHandoff(token, now) {
    var t = String(token == null ? '' : token);
    if (!t) return { ok: false, reason: 'missing' };
    if (t.length < 40 || t.length > HANDOFF_MAX) return { ok: false, reason: 'length' };
    var p = t.split('.');
    if (p.length !== 3 || !p.every(function (x) { return /^[A-Za-z0-9_-]+$/.test(x); })) return { ok: false, reason: 'shape' };
    var c;
    try { c = b64urlJson(p[1]); } catch (e) { return { ok: false, reason: 'payload' }; }
    if (!c || typeof c !== 'object' || Array.isArray(c)) return { ok: false, reason: 'payload' };
    var aud = Array.isArray(c.aud) ? c.aud : [c.aud];
    if (aud.indexOf('authenticated') < 0 || c.role !== 'authenticated') return { ok: false, reason: 'role' };
    if (typeof c.email !== 'string' || !isFieldEmail(c.email)) return { ok: false, reason: 'not-fieldops' };
    var nowS = (now == null ? Date.now() : Number(now)) / 1000;
    if (typeof c.exp !== 'number' || !isFinite(c.exp) || !isFinite(nowS)) return { ok: false, reason: 'exp' };
    if (c.exp - nowS < HANDOFF_MIN_LEFT_S) return { ok: false, reason: 'expired' };
    var em = c.email.trim().toLowerCase();
    return { ok: true, token: t, email: em, team: teamOfEmail(em), exp: c.exp };
  }
  // ms left before the handed-over token expires (negative = expired)
  function handoffMsLeft(exp, now) { return Number(exp) * 1000 - (now == null ? Date.now() : Number(now)); }

  // ---------- Audits tab filters + filtered export (phase 10; server: nap.list_audits, nap-19, same caps and messages) ----------
  // chips: '' All, flagged GPS flag, not_found Not found, awo Occupied - w/o Tagging (phase 21 label; stored Active (w/o tagging)), deact NAP deactivated, desk Desk update (phase 11:
  // audits.source = 'desk'; none before nap-20) (the server also accepts 'reviewed')
  var AUDIT_KINDS = ['', 'flagged', 'not_found', 'reviewed', 'awo', 'deact', 'desk'];
  var AUDIT_KIND_LABEL = { flagged: 'GPS flag', not_found: 'Not found', reviewed: 'Reviewed', awo: 'Occupied - w/o Tagging', deact: 'NAP deactivated', desk: 'Desk update' };
  var AUDIT_PAGE = 200, AUDIT_EXPORT_PAGE = 1000, AUDIT_EXPORT_MAX = 50000, AUDIT_STREET_MIN = 3, AUDIT_Q_MIN = 2;
  var AUDIT_MAXLEN = { district: 40, barangay: 100, street: 100, q: 80 };
  function auditFilterDefaults() { return { kind: '', district: '', barangay: '', street: '', from: '', to: '', q: '' }; }
  function oneLine(v) { return String(v == null ? '' : v).replace(/[\s ]+/g, ' ').trim(); }
  function validYmd(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); return !!m && iso(+m[1], +m[2], +m[3]) === s; }
  function nextYmd(s) { var t = new Date(Date.parse(s + 'T00:00:00Z') + DAY); return t.toISOString().slice(0, 10); }
  // the filter state of the Audits tab -> { ok, error, params } (params = the nap.list_audits arguments without paging). Dates are Philippine
  // days: From = 00:00 of that day (+08:00), To = 00:00 of the NEXT day (the server's p_to is exclusive), whatever the computer's time zone.
  // A barangay implies its district, so the district is sent only without a barangay.
  function auditFilterParams(f) {
    f = f || {};
    var kind = oneLine(f.kind).toLowerCase(), d = oneLine(f.district), b = oneLine(f.barangay), s = oneLine(f.street), q = normStencil(f.q);
    var from = oneLine(f.from), to = oneLine(f.to);
    function bad(msg) { return { ok: false, error: msg, params: null }; }
    if (AUDIT_KINDS.indexOf(kind) < 0) return bad('Unknown audit filter.');
    if (d.length > AUDIT_MAXLEN.district || b.length > AUDIT_MAXLEN.barangay || s.length > AUDIT_MAXLEN.street || q.length > AUDIT_MAXLEN.q) return bad('A filter is too long.');
    if (s && !b && s.length < AUDIT_STREET_MIN) return bad('Street: type at least ' + AUDIT_STREET_MIN + ' characters, or choose a barangay first.');
    if (q && q.length < AUDIT_Q_MIN) return bad('NAP stencil: type at least ' + AUDIT_Q_MIN + ' characters.');
    if ((from && !validYmd(from)) || (to && !validYmd(to))) return bad('Dates must be valid (YYYY-MM-DD).');
    if (from && to && from > to) return bad('The date range is reversed: From is after To.');
    return { ok: true, error: null, params: { p_district: b ? null : (d || null), p_barangay: b || null, p_street: s || null, p_kind: kind || null,
      p_from: from ? from + 'T00:00:00+08:00' : null, p_to: to ? nextYmd(to) + 'T00:00:00+08:00' : null, p_q: q || null } };
  }
  // true when a filter beyond the chips is set (the old list before nap-19 cannot apply those)
  function auditNewFilters(f) { f = f || {}; return !!(oneLine(f.district) || oneLine(f.barangay) || oneLine(f.street) || oneLine(f.from) || oneLine(f.to) || oneLine(f.q)); }
  // the active filters in words, for the line above the list (plain text: the dashboard escapes it)
  function auditFilterSummary(f) {
    f = f || {};
    var out = [], b = oneLine(f.barangay), d = oneLine(f.district), s = oneLine(f.street), q = normStencil(f.q), from = oneLine(f.from), to = oneLine(f.to);
    if (AUDIT_KIND_LABEL[oneLine(f.kind).toLowerCase()]) out.push(AUDIT_KIND_LABEL[oneLine(f.kind).toLowerCase()]);
    if (d) out.push('District ' + d);
    if (b) out.push('Barangay ' + b);
    if (s) out.push('Street contains "' + s + '"');
    if (from && to) out.push(from === to ? 'On ' + from : from + ' to ' + to); else if (from) out.push('From ' + from); else if (to) out.push('Up to ' + to);
    if (q) out.push('Stencil contains "' + q + '"');
    return out;
  }
  // keyset cursor of the next page = the last row received (rows are newest first: created_at desc, id desc)
  function auditCursor(rows) {
    var r = rows && rows.length ? rows[rows.length - 1] : null;
    return r && r.created_at && r.id ? { p_before_at: r.created_at, p_before_id: r.id } : null;
  }
  function slugPart(v, dflt) { var t = String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40); return t || dflt; }
  // nap-audits-<district|all>-<barangay|all>-<from|all>-<to|all>-<today, Philippine date>.<ext>
  function auditExportName(f, ext, now) {
    f = f || {};
    var d = oneLine(f.district);
    return 'nap-audits-' + (d ? 'district-' + slugPart(d, 'x') : 'all') + '-' + slugPart(f.barangay, 'all') + '-' + (validYmd(oneLine(f.from)) ? oneLine(f.from) : 'all') + '-' +
      (validYmd(oneLine(f.to)) ? oneLine(f.to) : 'all') + '-' + manilaToday(now == null ? Date.now() : now) + '.' + (ext === 'xlsx' ? 'xlsx' : 'csv');
  }
  // 'YYYY-MM-DD HH:MM' in Philippine time (UTC+8, no daylight saving), whatever the computer's time zone; '' when empty / unreadable
  function fmtManila(v) {
    if (v == null || v === '') return '';
    var t = toMs(v); if (!isFinite(t)) return '';
    var s = new Date(t + 8 * 3600000).toISOString();
    return s.slice(0, 10) + ' ' + s.slice(11, 16);
  }
  // export columns: no account numbers (tag_acct) and no photo paths, by design. source = 'field' (a team's visit) or 'desk' (phase 11 desk update)
  var AUDIT_EXPORT_COLS = ['audit_at_ph', 'stencil', 'np', 'district', 'barangay', 'street', 'team', 'technicians', 'review_status', 'free_ports', 'checked_ports',
    'gps_distance_m', 'gps_flag', 'declared_full', 'nap_deactivated', 'job_id', 'geo_result', 'photo_count', 'reviewed', 'source'];
  var AUDIT_EXPORT_NUMERIC = { np: 1, free_ports: 1, checked_ports: 1, gps_distance_m: 1, photo_count: 1 };
  var AUDIT_EXPORT_WIDTHS = { audit_at_ph: 17, stencil: 24, np: 5, district: 9, barangay: 22, street: 24, team: 10, technicians: 28, review_status: 13, free_ports: 10,
    checked_ports: 13, gps_distance_m: 14, gps_flag: 9, declared_full: 13, nap_deactivated: 15, job_id: 14, geo_result: 11, photo_count: 11, reviewed: 9, source: 8 };
  function yn(v) { return v === true ? 'YES' : 'NO'; }
  function numOr(v) { return v == null || v === '' || !isFinite(Number(v)) ? '' : Number(v); }
  // one nap.list_audits row -> the export cells, in AUDIT_EXPORT_COLS order (numbers stay numbers; a not-found visit or a deactivated-NAP
  // record has no port reading, and a desk update holds only the ports it changed, so their free_ports is blank, as the list shows "-";
  // checked_ports of a desk update = the number of ports it changed)
  function auditExportCells(r) {
    r = r || {};
    var desk = r.source === 'desk', noPorts = r.review_status === 'not_found' || r.jo_nap_inactive === true || desk;
    return [fmtManila(r.created_at), r.stencil == null ? '' : String(r.stencil), numOr(r.np), r.district == null ? '' : String(r.district),
      r.barangay == null ? '' : String(r.barangay), r.street == null ? '' : String(r.street), r.team == null ? '' : String(r.team),
      r.technicians == null ? '' : String(r.technicians), r.review_status == null ? '' : String(r.review_status), noPorts ? '' : numOr(r.free_ports),
      numOr(r.checked_ports), r.distance_m == null || r.distance_m === '' ? '' : Math.round(Number(r.distance_m) * 10) / 10, yn(r.gps_flag), yn(r.declared_full),
      yn(r.jo_nap_inactive), r.job_id == null ? '' : String(r.job_id), r.geo_result == null ? '' : String(r.geo_result), numOr(r.photo_count), yn(r.review_status === 'reviewed'), desk ? 'desk' : 'field'];
  }
  function auditExportCsv(rows) { return '﻿' + toCsv(AUDIT_EXPORT_COLS, (rows || []).map(auditExportCells), AUDIT_EXPORT_NUMERIC); }
  // an audit as the old PostgREST list returned it (embedded boxes / audit_ports / audit_photos) -> the nap.list_audits row shape, for the
  // fallback while nap-19 is not on the database yet (district / barangay unknown there)
  function auditRowFromLegacy(a) {
    a = a || {};
    var ports = a.audit_ports || [], bx = a.boxes || {};
    return { id: a.id, created_at: a.created_at, box_id: a.box_id, stencil: bx.stencil == null ? null : bx.stencil, district: null, barangay: null,
      street: bx.street == null ? null : bx.street, np: a.np, team: a.team, technicians: a.technicians == null ? null : a.technicians, review_status: a.review_status,
      gps_flag: a.gps_flag === true, distance_m: a.distance_m == null ? null : a.distance_m, has_gps: a.gps_lat != null && a.gps_lng != null,
      declared_full: a.declared_full === true, job_id: a.job_id == null ? null : a.job_id, geo_result: a.geo_result == null ? null : a.geo_result,
      jo_nap_inactive: a.jo_nap_inactive === true, free_ports: ports.filter(function (p) { return isUsable(p.status); }).length, checked_ports: ports.length,
      photo_count: (a.audit_photos || []).length, total_count: null, source: a.source === 'desk' ? 'desk' : 'field' };
  }

  // ======================================================================================================================
  // ---------- phase 11: DESK UPDATE of ports (nap-20, nap.desk_update_ports). Self-contained block; exported as NapCore.desk ----------
  // Same rules as the server (change both together): the six statuses (never 'Unverified'); 'Active (w/ tagging)' needs the account label:
  // EXACTLY 13 letters / numbers (phase 19, NapCore.acct: spaces and dashes stripped, upper-cased); every other status sends no label;
  // reason 3..200 characters (trimmed); 1..8 distinct ports; ports whose status and label are unchanged are not sent.
  var DESK = (function () {
    var REASON_MIN = 3, REASON_MAX = 200, ACCT_LEN = ACCT.LEN;
    // ' abc-1234 567890 ' -> 'ABC1234567890' (paste-friendly: spaces, tabs, dashes removed, a-z upper-cased; anything else is kept so it fails)
    function normAcct(s) { return ACCT.norm(s); }
    function isAcct(s) { return ACCT.valid(s); }
    // '' when fine, else the message for one port {status, tag_acct}
    function portError(p) {
      if (!p || PORT_STATUSES.indexOf(p.status) < 0) return 'Choose a status.';
      if (p.status === STATUS.AWT) return ACCT.error(p.tag_acct);
      return '';
    }
    function reasonError(r) {
      var t = String(r == null ? '' : r).trim();
      if (t.length < REASON_MIN) return 'Enter the reason (at least ' + REASON_MIN + ' characters).';
      if (t.length > REASON_MAX) return 'The reason is too long (at most ' + REASON_MAX + ' characters).';
      return '';
    }
    // the value a port is saved with: the account only for 'Active (w/ tagging)'
    function clean(p) { return { port: Number(p.port), status: p.status, tag_acct: p.status === STATUS.AWT ? normAcct(p.tag_acct) : null }; }
    // current: [{port, status, tag_acct}] of ONE NAP number; edits: {port: {status, tag_acct}}. Returns the ports that change, P1..P8 order.
    function diff(current, edits) {
      var cur = {};
      (current || []).forEach(function (p) { cur[Number(p.port)] = p; });
      var out = [];
      Object.keys(edits || {}).map(Number).filter(function (n) { return Number.isInteger(n) && n >= 1 && n <= 8; }).sort(function (a, b) { return a - b; }).forEach(function (n) {
        var e = edits[n]; if (!e || !e.status) return;
        var next = clean({ port: n, status: e.status, tag_acct: e.tag_acct }), was = cur[n];
        if (was && was.status === next.status && String(was.tag_acct || '') === String(next.tag_acct || '')) return;
        out.push(next);
      });
      return out;
    }
    // {ok, errors: {port: message}, reason: message, changed: [...]} for the editor (the Save button is enabled only when ok)
    function validate(current, edits, reason) {
      var changed = diff(current, edits), errors = {}, any = false;
      changed.forEach(function (p) { var m = portError({ status: p.status, tag_acct: edits[p.port].tag_acct }); if (m) { errors[p.port] = m; any = true; } });
      var rm = reasonError(reason);
      return { ok: changed.length > 0 && !any && !rm, errors: errors, reason: rm, changed: changed, nothing: changed.length === 0 };
    }
    function payload(o) {
      return { client_id: o.clientId, box_id: o.boxId, np: Number(o.np), reason: String(o.reason == null ? '' : o.reason).trim(),
               ports: (o.changed || []).map(function (p) { return { port: p.port, status: p.status, tag_acct: p.tag_acct }; }) };
    }
    // a fresh idempotency key (crypto.randomUUID when there is one); one per Save attempt series of the same edit
    function newClientId() {
      try { if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID(); } catch (e) { /* fall through */ }
      return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
    }
    // the warning text for the server's duplicate_acct list (never blocks)
    function duplicateText(list) {
      if (!list || !list.length) return '';
      return 'The same account number is also on: ' + list.slice(0, 5).map(function (d) { return d.stencil + ' (NP' + d.np + ' P' + d.port + ')'; }).join(', ') +
        (list.length > 5 ? ' and ' + (list.length - 5) + ' more' : '') + '. Check that it is not a typo.';
    }
    return { REASON_MIN: REASON_MIN, REASON_MAX: REASON_MAX, ACCT_LEN: ACCT_LEN, normAcct: normAcct, isAcct: isAcct, portError: portError,
             reasonError: reasonError, diff: diff, validate: validate, payload: payload, newClientId: newClientId, duplicateText: duplicateText, SOURCE_DESK: 'desk', LABEL: 'Desk update' };
  })();
  // ======================================================================================================================
  // ======================================================================================================================
  // ---------- phase 12: REMARKS per port, LOCATION edit, STENCIL rename + merge (nap-21). Self-contained block; NapCore.p12 ----------
  // Same rules as the server (change both together): remark = whitespace collapsed, trimmed, at most 200 characters, '' = clear;
  // coordinates inside Quezon City (lat 14.60..14.80, lng 120.90..121.20); GPS accuracy <= geo_acc_max_m (30); map / typed need a reason
  // (3..200); the bands of nap.set_box_location; the master import's stencil pattern.
  var P12 = (function () {
    var REMARK_MAX = 200, REASON_MIN = 3, REASON_MAX = 200;
    var QC = { latMin: 14.60, latMax: 14.80, lngMin: 120.90, lngMax: 121.20 };
    var BANDS = { minMoveM: 3, refineM: 50, moveMaxM: 300, accMaxM: 30 };
    function str(v) { return String(v == null ? '' : v); }

    // ----- remarks -----
    function remarkNorm(t) { return str(t).replace(/\s+/g, ' ').trim(); }
    function remarkError(t) { var n = remarkNorm(t).length; return n > REMARK_MAX ? 'At most ' + REMARK_MAX + ' characters (' + n + ' entered).' : ''; }
    // rows [{np, port, remark}] -> {'np:port': remark}
    function remarkMap(rows) { var m = {}; (rows || []).forEach(function (r) { if (r && r.remark != null && r.remark !== '') m[Number(r.np) + ':' + Number(r.port)] = String(r.remark); }); return m; }
    // current = remarkMap of the box; edits = {'np:port': text}. Returns the ports whose (normalized) remark changes, in NP / port order.
    function remarkDiff(current, edits) {
      var cur = current || {}, out = [];
      Object.keys(edits || {}).forEach(function (k) {
        var mt = /^(\d{1,4}):([1-8])$/.exec(k); if (!mt) return;
        var next = remarkNorm(edits[k]), was = cur[k] == null ? '' : remarkNorm(cur[k]);
        if (next !== was) out.push({ np: Number(mt[1]), port: Number(mt[2]), remark: next });
      });
      return out.sort(function (a, b) { return a.np - b.np || a.port - b.port; });
    }
    function remarkPayload(o) {
      return { client_id: o.clientId, box_id: o.boxId, items: (o.items || []).slice(0, 8).map(function (x) { return { np: Number(x.np), port: Number(x.port), remark: remarkNorm(x.remark) }; }) };
    }
    // 'P1: text; P5: text' for one NAP number (or every port when np is null: 'NP1 P1: text; ...')
    function remarkText(rows, np) {
      return (rows || []).filter(function (r) { return r && r.remark && (np == null || Number(r.np) === Number(np)); })
        .sort(function (a, b) { return a.np - b.np || a.port - b.port; })
        .map(function (r) { return (np == null ? 'NP' + r.np + ' ' : '') + 'P' + r.port + ': ' + remarkNorm(r.remark); }).join('; ');
    }

    // ----- location -----
    function num(v) { if (v === '' || v == null || typeof v === 'boolean') return NaN; var n = typeof v === 'number' ? v : Number(String(v).trim()); return isFinite(n) ? n : NaN; }
    function inQC(lat, lng) { lat = num(lat); lng = num(lng); return lat >= QC.latMin && lat <= QC.latMax && lng >= QC.lngMin && lng <= QC.lngMax; }
    // 'lat, lng' as typed or pasted ('14.65, 121.03', '14.65 121.03', '(14.65,121.03)', a Google Maps '@14.65,121.03,17z' link);
    // a pair given lng-first is swapped when only that reading falls in QC. Returns {lat, lng} or null.
    function parseCoords(text) {
      var t = str(text).trim(), mt = /@(-?\d{1,3}\.\d+),\s*(-?\d{1,3}\.\d+)/.exec(t);
      if (!mt) mt = /^\(?\s*(-?\d{1,3}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*\)?$/.exec(t);
      if (!mt) return null;
      var a = parseFloat(mt[1]), b = parseFloat(mt[2]);
      if (inQC(a, b)) return { lat: a, lng: b };
      if (inQC(b, a)) return { lat: b, lng: a, swapped: true };
      return { lat: a, lng: b, outside: true };
    }
    function coordsError(lat, lng) {
      var a = num(lat), b = num(lng);
      if (!isFinite(a) || !isFinite(b)) return 'Enter both latitude and longitude as decimal numbers.';
      if (!inQC(a, b)) return 'That point is outside Quezon City (lat ' + QC.latMin.toFixed(2) + ' to ' + QC.latMax.toFixed(2) + ', lng ' + QC.lngMin.toFixed(2) + ' to ' + QC.lngMax.toFixed(2) + ').';
      return '';
    }
    function accuracyError(acc, max) {
      var m = max == null ? BANDS.accMaxM : Number(max), a = num(acc);
      if (!isFinite(a) || a < 0) return 'The GPS accuracy is unknown. Wait for a GPS fix.';
      if (a > m) return 'GPS accuracy is ' + Math.round(a) + ' m; it must be ' + m + ' m or better. Go under open sky, wait a moment, then try again.';
      return '';
    }
    function locReasonError(method, reason) {
      var t = str(reason).replace(/\s+/g, ' ').trim();
      if (t.length > REASON_MAX) return 'The reason is too long (at most ' + REASON_MAX + ' characters).';
      if (method !== 'gps' && t.length < REASON_MIN) return 'Enter the reason for the new location (at least ' + REASON_MIN + ' characters).';
      return '';
    }
    // {ok, errors: {coords, accuracy, reason, method}} for the editor; o = {lat, lng, method, accuracyM, reason, accMaxM}
    function locValidate(o) {
      o = o || {};
      var e = { method: ['map', 'gps', 'typed'].indexOf(o.method) >= 0 ? '' : 'Choose how the location was found.',
                coords: coordsError(o.lat, o.lng), accuracy: o.method === 'gps' ? accuracyError(o.accuracyM, o.accMaxM) : '', reason: locReasonError(o.method, o.reason) };
      return { ok: !e.method && !e.coords && !e.accuracy && !e.reason, errors: e };
    }
    function round7(v) { return Math.round(num(v) * 1e7) / 1e7; }
    function locPayload(o) {
      var p = { client_id: o.clientId, box_id: o.boxId, lat: round7(o.lat), lng: round7(o.lng), method: o.method };
      if (o.method === 'gps') p.accuracy_m = Math.round(num(o.accuracyM) * 10) / 10;
      var r = str(o.reason).replace(/\s+/g, ' ').trim(); if (r) p.reason = r;
      return p;
    }
    // what the server will decide (mirrors nap.set_box_location): applied | unchanged | moved | proposed
    function locBand(o) {
      o = o || {};
      var c = {}; for (var k in BANDS) c[k] = o[k] != null ? o[k] : BANDS[k];
      if (!o.hasCoords) return 'applied';
      var d = num(o.distanceM); if (!isFinite(d)) return 'applied';
      if (d < c.minMoveM) return 'unchanged';
      if (d <= c.refineM) return 'applied';
      if (o.isAdmin || d <= c.moveMaxM) return 'moved';
      return 'proposed';
    }
    function fmtDistance(m) { var d = num(m); if (!isFinite(d)) return ''; return d < 1000 ? Math.round(d) + ' m' : (Math.round(d / 100) / 10) + ' km'; }
    // the user-facing sentence for a server answer {result, distance_m, stencil}
    function locResultText(r) {
      r = r || {};
      var d = r.distance_m == null ? '' : ' (' + fmtDistance(r.distance_m) + ')', s = r.stencil ? r.stencil + ': ' : '';
      if (r.result === 'applied') return s + 'location saved' + d + '.';
      if (r.result === 'moved') return s + 'location saved' + d + '. It moved more than 50 m, so it is listed for the admin\'s review (the admin can revert it).';
      if (r.result === 'proposed') return s + 'the new location is ' + (d ? d.slice(2, -1) + ' away' : 'far') + ': sent to the admin for review. The NAP stays at its old location until an admin accepts it.';
      if (r.result === 'unchanged') return s + 'less than 3 m from the saved location: nothing changed.';
      return s + 'saved.';
    }

    // ----- stencil -----
    var STENCIL_RE = MASTER_STENCIL;
    function stencilError(s) {
      var t = normStencil(s);
      if (!t) return 'Enter the stencil.';
      if (t.length > 120) return 'The stencil is too long.';
      if (!STENCIL_RE.test(t)) return 'The stencil must look like QCY003 LP114 NP6-7-8.';
      return '';
    }
    // box = {stencil, np_numbers}; text = the new stencil as typed. {ok, stencil, same, message, added, removed}
    function renameCheck(box, text) {
      var t = normStencil(text), m = stencilError(t), cur = (box && box.np_numbers || []).map(Number);
      if (m) return { ok: false, stencil: t, same: false, message: m, added: [], removed: [] };
      if (box && t === box.stencil) return { ok: false, stencil: t, same: true, message: 'This is already the stencil.', added: [], removed: [] };
      var next = stencilNps(t) || [];
      var added = next.filter(function (n) { return cur.indexOf(n) < 0; }), removed = cur.filter(function (n) { return next.indexOf(n) < 0; });
      var note = (added.length ? 'Adds NP' + added.join(', NP') + '. ' : '') + (removed.length ? 'Removes NP' + removed.join(', NP') + ' (only possible when it has no readings, remarks or audits). ' : '');
      return { ok: true, stencil: t, same: false, message: note.trim(), added: added, removed: removed };
    }
    function confirmOk(typed, target) { return !!target && normStencil(typed) === normStencil(target); }
    function n0(v) { return Number(v || 0); }
    // lines of plain text for the merge preview (the dashboard escapes them)
    function mergeLines(pv) {
      if (!pv || !pv.from || !pv.to) return [];
      var c = pv.counts || {}, out = [];
      out.push('Moves from ' + pv.from.stencil + ' into ' + pv.to.stencil + ': ' + n0(c.audits) + ' audit' + (n0(c.audits) === 1 ? '' : 's') + ' (' + n0(c.photos) + ' photo' + (n0(c.photos) === 1 ? '' : 's') + '), ' +
        n0(c.ports_checked) + ' port reading' + (n0(c.ports_checked) === 1 ? '' : 's') + ', ' + n0(c.remarks) + ' remark' + (n0(c.remarks) === 1 ? '' : 's') + ', ' +
        (n0(c.dispatch_open) + n0(c.dispatch_other)) + ' dispatch item' + (n0(c.dispatch_open) + n0(c.dispatch_other) === 1 ? '' : 's') + ', ' + n0(c.geo_history) + ' location change' + (n0(c.geo_history) === 1 ? '' : 's') + '.');
      if (n0(c.dispatch_open) && n0(c.target_dispatch_open)) out.push('Both NAPs have an open dispatch item: the target\'s is kept, the other one is cancelled.');
      if (pv.needs_np_union) out.push('NAP numbers: ' + pv.to.stencil + ' will have NP' + (pv.np_union || []).join(', NP') + ' (' + n0(pv.total_ports_after) + ' ports).' +
        (pv.suggested_stencil ? ' You can rename it to ' + pv.suggested_stencil + ' afterwards.' : ''));
      var cf = pv.conflicts || [];
      if (cf.length) out.push(cf.length + ' port' + (cf.length === 1 ? ' is' : 's are') + ' on both NAPs: the newer reading wins (' +
        cf.slice(0, 6).map(function (x) { return 'NP' + x.np + ' P' + x.port + ' from ' + (x.winner === 'from' ? pv.from.stencil : pv.to.stencil); }).join(', ') + (cf.length > 6 ? ', …' : '') + ').');
      var ca = pv.coords_after || {};
      out.push('Location after the merge: ' + (ca.lat == null ? 'none' : Number(ca.lat).toFixed(6) + ', ' + Number(ca.lng).toFixed(6)) + ' (from ' + (pv.coords_from === 'from' ? pv.from.stencil : pv.to.stencil) + ').');
      out.push(pv.from.stencil + ' is then deactivated ("Merged into ' + pv.to.stencil + '") and keeps its stencil for the history.');
      return out;
    }
    var BLOCKED = { same_box: 'Pick two different NAPs.', target_inactive: 'The target NAP is deactivated: merge into an active NAP.', source_already_merged: 'This NAP was already merged into another NAP.',
                    source_inactive: 'This NAP is deactivated: only an admin can merge it.' };
    function mergeBlocked(pv) { return ((pv && pv.blocked) || []).map(function (k) { return BLOCKED[k] || k; }); }
    // errors the server sends, in one sentence for the screens (NAP_ codes stripped elsewhere)
    return { REMARK_MAX: REMARK_MAX, REASON_MIN: REASON_MIN, REASON_MAX: REASON_MAX, QC: QC, BANDS: BANDS,
             remarkNorm: remarkNorm, remarkError: remarkError, remarkMap: remarkMap, remarkDiff: remarkDiff, remarkPayload: remarkPayload, remarkText: remarkText,
             inQC: inQC, parseCoords: parseCoords, coordsError: coordsError, accuracyError: accuracyError, locReasonError: locReasonError, locValidate: locValidate,
             locPayload: locPayload, locBand: locBand, fmtDistance: fmtDistance, locResultText: locResultText,
             stencilError: stencilError, renameCheck: renameCheck, confirmOk: confirmOk, mergeLines: mergeLines, mergeBlocked: mergeBlocked,
             newClientId: function () { return DESK.newClientId(); } };
  })();
  // ======================================================================================================================

  // ---------- .xlsx exports off the page (2026-10-20.4): a Web Worker builds the workbook, page by page ----------
  // The NAP Master and Audits .xlsx exports used to build the whole workbook on the page (2-12 s frozen tab, 0.5-0.7 GB at the peak). Now
  // the page sends each fetched page of cells (an array of arrays, 1,000 rows) to a worker as it arrives; the worker appends it to the one
  // data sheet, adds READ ME, writes the file and TRANSFERS the bytes back. The worker is a Blob made of the SheetJS source (fetched by the
  // page WITH its subresource integrity hash) + xlsxWorkerSource's glue. If no worker can run, the same builder runs on the page (fallback).
  // xlsxBuilder(X): X = the SheetJS object. spec = { sheet, head: [column names], cols: [{ wch }], readmeCols? }. add(aoa) appends rows under
  // the header at an explicit origin (no concat of one giant array); finish(readme) returns the file (ArrayBuffer, compression on) and drops
  // every reference. Both paths (worker and page) use this builder, so they write the same cells. Self-contained: it is also stringified
  // into the worker, so it must not use anything outside its own body.
  function xlsxBuilder(X) {
    var wb = null, ws = null, spec = null, n = 0;
    return {
      start: function (s) { spec = s; wb = X.utils.book_new(); ws = X.utils.aoa_to_sheet([s.head]); n = 0; return n; },
      add: function (aoa) {
        if (!ws) throw new Error('the Excel builder was not started');
        if (!Array.isArray(aoa)) throw new Error('a page of rows must be an array');
        if (aoa.length) { X.utils.sheet_add_aoa(ws, aoa, { origin: { r: n + 1, c: 0 } }); n += aoa.length; }
        return n;
      },
      rows: function () { return n; },
      finish: function (readme) {
        if (!ws) throw new Error('the Excel builder was not started');
        ws['!cols'] = spec.cols;
        X.utils.book_append_sheet(wb, ws, spec.sheet);
        var rm = X.utils.aoa_to_sheet(readme || []);
        rm['!cols'] = spec.readmeCols || [{ wch: 150 }];
        X.utils.book_append_sheet(wb, rm, 'READ ME');
        var out = X.write(wb, { bookType: 'xlsx', type: 'array', compression: true });
        wb = ws = spec = null;
        return out;
      }
    };
  }
  // the worker's message loop (stringified by xlsxWorkerSource; runs in the worker, where xlsxBuilder and XLSX are globals).
  // in:  { t: 'start', spec } | { t: 'rows', rows: [[...], ...] } | { t: 'finish', readme: [[...], ...] }
  // out: { t: 'ready', ok } | { t: 'progress', rows } | { t: 'writing', rows } | { t: 'done', rows, buf (transferred) } | { t: 'error', message }
  function xlsxWorkerGlue() {
    var X = typeof XLSX !== 'undefined' ? XLSX : null, B = null;
    self.onmessage = function (e) {
      var m = e.data || {};
      try {
        if (m.t === 'start') { B = xlsxBuilder(X); B.start(m.spec); }
        else if (m.t === 'rows') { var k = B.add(m.rows); m = e = null; self.postMessage({ t: 'progress', rows: k }); }
        else if (m.t === 'finish') {
          var n = B.rows();
          self.postMessage({ t: 'writing', rows: n });
          var out = B.finish(m.readme), buf = out instanceof ArrayBuffer ? out : out.buffer;
          B = null;
          self.postMessage({ t: 'done', rows: n, buf: buf }, [buf]);
        }
      } catch (err) { B = null; self.postMessage({ t: 'error', message: String((err && err.message) || err) }); }
    };
    self.postMessage({ t: 'ready', ok: !!(X && X.utils && X.write) });
  }
  // the worker script: the SheetJS source (lib, as fetched with integrity) + the builder + the glue
  function xlsxWorkerSource(lib) {
    return String(lib || '') + '\n;\nvar xlsxBuilder = ' + xlsxBuilder.toString() + ';\n(' + xlsxWorkerGlue.toString() + ')();\n';
  }
  // One .xlsx export. o.createWorker() -> a Worker (or throws / returns null: no worker); o.loadMain() -> Promise of the page's SheetJS (the
  // fallback); o.onProgress({ phase: 'rows' | 'writing', rows }); o.onFallback(reason) when the page builds it; o.readyMs (default 15 s).
  // open(spec) -> Promise of 'worker' | 'main'. add(aoa) -> Promise (rejects NAP_XLSX_WORKER once the worker failed, NAP_CANCELLED after
  // cancel). finish(readme) -> Promise of the file (ArrayBuffer). cancel() terminates the worker at once (also mid-build); close() releases it.
  // A worker that fails AFTER open (rows already sent) rejects with NAP_XLSX_WORKER: the caller exports again on the page (never lost).
  function xlsxExportJob(o) {
    o = o || {};
    var w = null, B = null, mode = null, failed = null, cancelled = false, pending = null, opening = null, sent = 0;
    function err(code, msg) { var e = new Error(code + ': ' + msg); e.code = code; return e; }
    function progress(p) { if (o.onProgress) { try { o.onProgress(p); } catch (e) { /* progress only */ } } }
    function kill() { if (w) { try { w.onmessage = w.onerror = w.onmessageerror = null; w.terminate(); } catch (e) { /* gone */ } w = null; } }
    function fail(e) {
      if (failed) return;
      failed = e; kill();
      if (pending) { var p = pending; pending = null; p.reject(e); }
    }
    function openWorker(spec) {
      return new Promise(function (resolve, reject) {
        var t = null, ready = false;
        opening = function (e) { if (!ready) { clearTimeout(t); ready = true; reject(e); } };
        try { w = o.createWorker ? o.createWorker() : null; } catch (e) { w = null; return reject(e); }
        if (!w) return reject(new Error('no worker'));
        w.onmessage = function (ev) {
          var m = ev.data || {};
          if (!ready) {
            clearTimeout(t); ready = true;
            if (m.t === 'ready' && m.ok) { w.postMessage({ t: 'start', spec: spec }); resolve(); }
            else reject(new Error(m.message || 'the Excel writer did not load in the worker'));
            return;
          }
          if (m.t === 'progress' || m.t === 'writing') progress({ phase: m.t === 'progress' ? 'rows' : 'writing', rows: m.rows });
          else if (m.t === 'done') {
            if (m.rows !== sent) return fail(err('NAP_XLSX_WORKER', 'the background Excel builder wrote ' + m.rows + ' of ' + sent + ' rows'));   // never a short file
            if (pending) { var p = pending; pending = null; p.resolve(m.buf); }
            kill();
          }
          else if (m.t === 'error') fail(err('NAP_XLSX_WORKER', m.message || 'the background Excel builder failed'));
        };
        w.onerror = function (ev) {
          if (ev && ev.preventDefault) ev.preventDefault();
          var e = new Error((ev && ev.message) || 'the background Excel builder failed');
          if (!ready) { clearTimeout(t); ready = true; reject(e); } else fail(err('NAP_XLSX_WORKER', e.message));
        };
        w.onmessageerror = w.onerror;
        t = setTimeout(function () { if (!ready) { ready = true; reject(new Error('the background Excel builder did not start')); } }, o.readyMs || 15000);
      });
    }
    return {
      mode: function () { return mode; },
      open: function (spec) {
        function main(reason) {
          kill();
          if (o.onFallback) { try { o.onFallback(reason); } catch (e) { /* notice only */ } }
          return Promise.resolve(o.loadMain()).then(function (X) {
            if (cancelled) throw err('NAP_CANCELLED', 'export cancelled');
            B = xlsxBuilder(X); B.start(spec); mode = 'main'; return mode;
          });
        }
        if (!o.createWorker) return main('no worker');
        return openWorker(spec).then(function () {
          opening = null;
          if (cancelled) { kill(); throw err('NAP_CANCELLED', 'export cancelled'); }
          mode = 'worker'; return mode;
        }, function (e) { opening = null; if (cancelled) throw err('NAP_CANCELLED', 'export cancelled'); return main(String((e && e.message) || e)); });
      },
      add: function (aoa) {
        if (cancelled) return Promise.reject(err('NAP_CANCELLED', 'export cancelled'));
        if (failed) return Promise.reject(failed);
        if (mode === 'worker') { sent += aoa.length; w.postMessage({ t: 'rows', rows: aoa }); return Promise.resolve(); }
        var n = B.add(aoa); progress({ phase: 'rows', rows: n });
        return Promise.resolve();
      },
      finish: function (readme) {
        if (cancelled) return Promise.reject(err('NAP_CANCELLED', 'export cancelled'));
        if (failed) return Promise.reject(failed);
        if (mode === 'worker') {
          return new Promise(function (resolve, reject) { pending = { resolve: resolve, reject: reject }; w.postMessage({ t: 'finish', readme: readme }); });
        }
        progress({ phase: 'writing', rows: B.rows() });
        var out = B.finish(readme); B = null;
        return Promise.resolve(out);
      },
      cancel: function () {
        if (cancelled) return;
        cancelled = true; B = null; kill();
        if (opening) { var op = opening; opening = null; op(err('NAP_CANCELLED', 'export cancelled')); }
        if (pending) { var p = pending; pending = null; p.reject(err('NAP_CANCELLED', 'export cancelled')); }
      },
      close: function () { kill(); B = null; pending = null; }
    };
  }

  // Board map navigation (dashboard 2026-10-24.1): Expand map memory, Locate me view and messages. The position never leaves the browser.
  var MAPNAV = {
    KEY: 'ahba-nap-mapx',   // sessionStorage: '1' = the Board map was expanded
    LOCATE_FIT_M: 300,      // accuracy above this: fit the accuracy circle instead of zooming in on a guess
    LOCATE_ZOOM: 17,
    restore: function (v) { return v === '1'; },
    locateView: function (acc, zoom) {
      var a = Number(acc);
      if (isFinite(a) && a > MAPNAV.LOCATE_FIT_M) return { fit: true, radius: Math.min(a, 20000) };
      return { fit: false, zoom: Math.max(Number(zoom) || 0, MAPNAV.LOCATE_ZOOM) };
    },
    locateMsg: function (acc) {
      var a = Number(acc);
      return 'Showing your location' + (isFinite(a) && a > 0 ? ' (accuracy about ' + (a < 1000 ? Math.round(a) + ' m' : (Math.round(a / 100) / 10) + ' km') + ')' : '') + '. It is not sent anywhere.';
    },
    geoError: function (err) {
      var c = err && err.code;
      return c === 1 ? 'Location permission denied: allow location for this site to use Locate me.' : c === 3 ? 'Locating timed out. Try again.' : 'Cannot get your location. Try again.';
    }
  };

  // ======================================================================================================================
  // ---------- phase 14: NAP STAGES, PDS ports, the PORT tab, technician remarks (nap-23). Self-contained block; NapCore.p14 ----------
  // THE single source of the stage labels, colours and letters for the dashboard and the phone. Same rules as the server (change both
  // together): nap.stage_blocks_install = NOT_RFS / FOR_REHAB_REPAIR never installable (free 0); nap.stage_needs_audit = FOR_NAP_AUDIT first
  // in Aging; setting a FIRST stage = board + NAP technicians (stage_set_roles); changing / clearing one = admin / super with a reason
  // (3..200); PDS mark = board + technicians (pds_mark_roles) on a port with a 13-character account label (phase 19); PDS clear = admin / super with a reason.
  // Display: a NAP with a stage shows the STAGE as its primary status; the computed kind stays as the secondary field and in the filters.
  var P14 = (function () {
    var REASON_MIN = 3, REASON_MAX = 200, PORTS_PAGE = 100, PORTS_MAX = 500, BOX_STAGES_CHUNK = 1000;
    // colours: distinct from the kind colours (green / red / orange / greys) and the subscriber pin (purple); each also has a LETTER
    // (drawn on the map marker and on the chips), so colour is never the only cue. White text on all four passes 4.5:1.
    var STAGES = [
      { code: 'FOR_NAP_AUDIT_NO_TAGGING', label: 'FOR NAP AUDIT - No Tagging', short: 'For NAP audit', letter: 'A', color: '#1f63c4', blocks: false, auditFirst: true },
      { code: 'FULL_NAP_THERMAL', label: 'FULL NAP - all ports with thermal tagging', short: 'Full NAP (thermal)', letter: 'T', color: '#0b7a7a', blocks: false, auditFirst: false },
      { code: 'NOT_RFS', label: 'NOT RFS - Not ready for selling', short: 'Not RFS', letter: 'N', color: '#a3166f', blocks: true, auditFirst: false },
      { code: 'FOR_REHAB_REPAIR', label: 'FOR REHAB/FOR REPAIR - with defective pigtail - hi loss', short: 'For rehab / repair', letter: 'R', color: '#6b4a12', blocks: true, auditFirst: false }];
    var BY = {}; STAGES.forEach(function (s) { BY[s.code] = s; });
    function str(v) { return String(v == null ? '' : v); }
    function stage(code) { return Object.prototype.hasOwnProperty.call(BY, code) ? BY[code] : null; }
    function isCode(code) { return !!stage(code); }
    function label(code) { var s = stage(code); return s ? s.label : ''; }
    function color(code) { var s = stage(code); return s ? s.color : null; }
    function letter(code) { var s = stage(code); return s ? s.letter : ''; }
    function blocksInstall(code) { var s = stage(code); return !!(s && s.blocks); }
    function needsAudit(code) { var s = stage(code); return !!(s && s.auditFirst); }
    // what each stage does to the lists and counts (the help text and the runbook say the same)
    function effect(code) {
      if (code === 'NOT_RFS' || code === 'FOR_REHAB_REPAIR') return 'Never suggested as installable: not in "Installable now", the subscriber pin, the installable counts, the free ports or the Sales feed.';
      if (code === 'FOR_NAP_AUDIT_NO_TAGGING') return 'Listed first in Aging (needs audit). Availability is unchanged.';
      if (code === 'FULL_NAP_THERMAL') return 'Informational. Availability is unchanged (a full NAP has no free port).';
      return '';
    }
    // the status shown first: the stage when set, else the computed kind
    function primary(box, kindLabels) {
      var b = box || {}, s = stage(b.stage);
      if (s) return { type: 'stage', code: s.code, label: s.label, short: s.short, letter: s.letter, color: s.color };
      var k = str(b.kind);
      return { type: 'kind', code: k, label: (kindLabels && kindLabels[k]) || k, short: (kindLabels && kindLabels[k]) || k, letter: '', color: null };
    }
    // stage filter: '' = all, 'any' = with a stage, 'none' = without, or a code
    var FILTERS = ['', 'any', 'none'].concat(STAGES.map(function (s) { return s.code; }));
    function filterOk(f) { return FILTERS.indexOf(str(f)) >= 0; }
    function stageMatch(box, f) {
      var c = box && box.stage ? String(box.stage) : '';
      f = str(f);
      if (!f) return true;
      if (f === 'any') return !!c;
      if (f === 'none') return !c;
      return c === f;
    }
    function stageCounts(boxes) {
      var out = { any: 0, none: 0 }; STAGES.forEach(function (s) { out[s.code] = 0; });
      (boxes || []).forEach(function (b) { var c = b && b.stage; if (c && Object.prototype.hasOwnProperty.call(BY, c)) { out[c]++; out.any++; } else out.none++; });
      return out;
    }
    // what the session may do (nap.my_stage_access; null / missing = a database without nap-23: nothing)
    function rights(acc) {
      var a = acc && typeof acc === 'object' ? acc : {};
      return { stageSet: a.stage_set === true, stageMove: a.stage_move === true, pdsMark: a.pds_mark === true, pdsClear: a.pds_clear === true,
               remark: a.remark === true, admin: a.admin === true, board: a.board === true, any: a.stage_set === true || a.pds_mark === true || a.remark === true };
    }
    // the stage control for a box: 'set' (no stage yet, may set), 'move' (has one, admin), or '' (read-only)
    function stageControl(r, box) {
      var rr = r || {}, has = !!(box && box.stage);
      if (!box || box.active === false) return '';
      if (!has) return rr.stageSet ? 'set' : '';
      return rr.stageMove ? 'move' : '';
    }
    function reasonNorm(t) { return str(t).replace(/\s+/g, ' ').trim(); }
    // '' when ok, else the message (the server's rules: a move / clear needs 3..200 characters; any reason at most 200)
    function stageError(current, next, reason) {
      var cur = current ? String(current) : '', nx = next ? String(next) : '', n = reasonNorm(reason).length;
      if (nx && !isCode(nx)) return 'Choose a stage.';
      if (cur === nx) return cur ? 'This NAP already has that stage.' : 'Choose a stage.';
      if (n > REASON_MAX) return 'The reason has at most ' + REASON_MAX + ' characters (' + n + ' entered).';
      if (cur && n < REASON_MIN) return 'Enter the reason for moving the stage (what was checked in IBAS / Blacklisting).';
      return '';
    }
    function stagePayload(o) {
      var x = o || {};
      return { client_id: x.clientId, box_id: x.boxId, stage: x.stage ? String(x.stage) : null, reason: reasonNorm(x.reason) || null };
    }
    // phase 19: the comparison KEY of a stored label (letters and digits, upper-case; NapCore.acct.key). The name acctDigits is kept for the
    // callers; for a label of digits and separators it is the same value as before.
    function acctDigits(s) { return ACCT.key(s); }
    function acctOk(s) { return ACCT.keyOk(s); }
    // PDS on one port: '' when ok, else why not (mark: needs the 13-character account label; clear: admin + reason)
    function pdsError(port, on, note, r) {
      var p = port || {}, rr = r || {}, n = reasonNorm(note).length;
      if (n > REASON_MAX) return 'The note has at most ' + REASON_MAX + ' characters (' + n + ' entered).';
      if (on) {
        if (!rr.pdsMark) return 'You cannot mark PDS ports.';
        if (!acctOk(p.tag_acct)) return 'Save the 13-character account label (letters and numbers) of this port first.';
        return '';
      }
      if (!rr.pdsClear) return 'Only an admin can clear a PDS mark.';
      if (n < REASON_MIN) return 'Enter the reason (what was validated in IBAS / Blacklisting).';
      return '';
    }
    function pdsPayload(o) {
      var x = o || {};
      return { client_id: x.clientId, box_id: x.boxId, np: Number(x.np), port: Number(x.port), pds: x.pds === true, note: reasonNorm(x.note) || null };
    }
    // the PORT tab: filters -> nap.list_ports arguments; '' = no filter. Text: an account label (NapCore.acct.query: 13 digits with or
    // without spaces / dashes, or 13 letters / numbers without spaces) = account, else stencil.
    var PORT_STATUS_FILTERS = [STATUS.AWT, STATUS.AWO, STATUS.VACANT, STATUS.RELEASED, STATUS.HILOSS, STATUS.DEFECTIVE, STATUS.UNVERIFIED];
    function portsDefaults() { return { barangay: '', district: '', stage: '', pdsOnly: false, status: '', q: '' }; }
    function portsError(f) {
      var x = f || {}, q = str(x.q).trim();
      if (x.stage && !filterOk(x.stage)) return 'Unknown stage filter.';
      if (x.status && PORT_STATUS_FILTERS.indexOf(x.status) < 0 && !P21.FILTERS.some(function (f) { return f.code === x.status; })) return 'Unknown port status.';
      if (q.length > 80) return 'The search text has at most 80 characters.';
      if (q && ACCT.query(q) == null && q.replace(/\s+/g, '').length < 2) return 'Type at least 2 characters of the stencil, or a 13-character account label.';
      return '';
    }
    function portsArgs(f, cursor, limit) {
      var x = f || {}, c = cursor || null, q = str(x.q).trim(), aq = ACCT.query(q);
      return { p_barangay: x.barangay || null, p_district: x.district || null, p_stage: x.stage || null, p_pds_only: x.pdsOnly === true, p_status: x.status || null,
               p_q: q ? (aq != null ? aq : q) : null, p_limit: Math.max(1, Math.min(PORTS_MAX, Math.floor(Number(limit) || PORTS_PAGE))),
               p_after_stencil: c ? c.stencil : null, p_after_np: c ? Number(c.np) : null, p_after_port: c ? Number(c.port) : null };
    }
    // the keyset cursor after a page (null = that was the last page)
    function portsCursor(rows, limit) {
      var r = rows || [], lim = Math.max(1, Math.floor(Number(limit) || PORTS_PAGE));
      if (r.length < lim || !r.length) return null;
      var last = r[r.length - 1];
      return { stencil: last.stencil, np: Number(last.np), port: Number(last.port) };
    }
    function portsSummary(f) {
      var x = f || {}, out = [];
      if (x.pdsOnly) out.push('PDS only');
      if (x.district) out.push('District ' + x.district);
      if (x.barangay) out.push(x.barangay);
      if (x.stage) out.push(x.stage === 'any' ? 'with a stage' : x.stage === 'none' ? 'without a stage' : 'Stage: ' + label(x.stage));
      // phase 21: a status code / a stored value is shown with the label the screens use
      if (x.status) { var fl = P21.FILTERS.filter(function (f) { return f.code === x.status; })[0]; out.push(fl ? fl.label : P21.label(x.status)); }
      if (str(x.q).trim()) out.push((ACCT.query(x.q) != null ? 'account ' : 'stencil contains ') + '"' + str(x.q).trim() + '"');
      return out.length ? out.join(' · ') : 'All ports';
    }
    // the phone audit form: the extra calls after a saved audit (never part of submit_audit), each with its own fresh client_id
    function afterAuditCalls(o) {
      var x = o || {}, calls = [], rr = x.rights || {}, np = Number(x.np), id = typeof x.newId === 'function' ? x.newId : function () { return DESK.newClientId(); };
      if (x.stage && isCode(x.stage) && !x.currentStage && rr.stageSet) calls.push({ rpc: 'set_box_stage', payload: stagePayload({ clientId: id(), boxId: x.boxId, stage: x.stage, reason: x.stageReason }) });
      var items = [];
      (x.remarks || []).forEach(function (m) { if (m && m.port >= 1 && m.port <= 8 && m.changed) items.push({ np: np, port: Number(m.port), remark: reasonNorm(m.remark) }); });
      if (items.length && rr.remark) calls.push({ rpc: 'set_port_remark', payload: { client_id: id(), box_id: x.boxId, np: np, items: items } });
      (x.pds || []).forEach(function (p) {
        if (p && p.on && rr.pdsMark && acctOk(p.tag_acct)) calls.push({ rpc: 'set_port_pds', payload: pdsPayload({ clientId: id(), boxId: x.boxId, np: np, port: p.port, pds: true, note: p.note }) });
      });
      return calls;
    }
    function chunks(list, n) { var out = [], s = Math.max(1, n || BOX_STAGES_CHUNK); for (var i = 0; i < (list || []).length; i += s) out.push(list.slice(i, i + s)); return out; }
    return { STAGES: STAGES, REASON_MIN: REASON_MIN, REASON_MAX: REASON_MAX, PORTS_PAGE: PORTS_PAGE, PORTS_MAX: PORTS_MAX, BOX_STAGES_CHUNK: BOX_STAGES_CHUNK,
             PORT_STATUS_FILTERS: PORT_STATUS_FILTERS, FILTERS: FILTERS,
             stage: stage, isCode: isCode, label: label, color: color, letter: letter, blocksInstall: blocksInstall, needsAudit: needsAudit, effect: effect, primary: primary,
             filterOk: filterOk, stageMatch: stageMatch, stageCounts: stageCounts, rights: rights, stageControl: stageControl, reasonNorm: reasonNorm, stageError: stageError,
             stagePayload: stagePayload, acctDigits: acctDigits, acctOk: acctOk, pdsError: pdsError, pdsPayload: pdsPayload, portsDefaults: portsDefaults, portsError: portsError,
             portsArgs: portsArgs, portsCursor: portsCursor, portsSummary: portsSummary, afterAuditCalls: afterAuditCalls, chunks: chunks,
             newClientId: function () { return DESK.newClientId(); } };
  })();
  // ======================================================================================================================
  // ---------- phase 15: DELETE / RESTORE a NAP, duplicate NP overlaps (nap-24). Pure helpers for the dashboard (tested in nap-phase15.test.mjs) ----------
  // A deleted NAP = an inactive box whose deactivated_reason starts with 'Deleted by ' (the server rule nap._deleted). Delete = board roles
  // (dispatcher / admin / super); restore and merge = admin / super. A NAP with data needs its stencil typed to confirm.
  var P15 = (function () {
    var REASON_MIN = 3, REASON_MAX = 200, LIST_PAGE = 50, LIST_MAX = 200, DELETED_PREFIX = 'Deleted by ';
    var BOARD = ['dispatcher', 'admin', 'superadmin'], ADMIN = ['admin', 'superadmin'];
    function str(v) { return String(v == null ? '' : v); }
    function n0(v) { var n = Number(v); return isFinite(n) && n > 0 ? n : 0; }
    function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
    // who sees what (the server is the real guard): never a viewer, a field team or a session handed over from the phone
    function rights(role, handoff) {
      var r = str(role), ok = !handoff;
      return { del: ok && BOARD.indexOf(r) >= 0, restore: ok && ADMIN.indexOf(r) >= 0, merge: ok && ADMIN.indexOf(r) >= 0, lists: ok && BOARD.indexOf(r) >= 0 };
    }
    function isDeletedReason(reason) { return str(reason).indexOf(DELETED_PREFIX) === 0; }
    function reasonNorm(t) { return str(t).replace(/\s+/g, ' ').trim(); }
    function reasonError(t) {
      var n = reasonNorm(t).length;
      if (n < REASON_MIN) return 'Enter the reason (' + REASON_MIN + ' to ' + REASON_MAX + ' characters).';
      if (n > REASON_MAX) return 'At most ' + REASON_MAX + ' characters (' + n + ' entered).';
      return '';
    }
    // counts = delete_box_preview().counts. Empty = nothing a person ever recorded (the server rule nap._counts_empty).
    function isEmpty(c) {
      var x = c || {};
      return n0(x.audits) === 0 && n0(x.ports_checked) === 0 && n0(x.remarks) === 0 && n0(x.pds_ports) === 0 && n0(x.dispatch_open) === 0 && n0(x.dispatch_other) === 0;
    }
    // the lines the delete dialog shows (plain text; the dashboard escapes them)
    function countLines(c) {
      var x = c || {}, out = [];
      if (isEmpty(x)) out.push('Nothing was recorded on this NAP (no audits, port readings, remarks, PDS marks or dispatch items).');
      else {
        var parts = [plural(n0(x.audits), 'audit'), plural(n0(x.photos), 'photo'), plural(n0(x.ports_checked), 'checked port'), plural(n0(x.remarks), 'remark'), plural(n0(x.pds_ports), 'PDS mark'),
                     plural(n0(x.dispatch_open) + n0(x.dispatch_other), 'dispatch item')];
        out.push('This NAP has ' + parts.join(', ') + '. They are KEPT (the audits stay in the Audits tab).');
      }
      if (n0(x.dispatch_open)) out.push(plural(n0(x.dispatch_open), 'open dispatch item') + ' will be cancelled.');
      return out;
    }
    // the dialog state -> {ok, needsTyped, reasonError, typedError}
    function deleteCheck(o) {
      var x = o || {}, pv = x.preview || {}, needs = pv.needs_typed_confirm === true || (pv.needs_typed_confirm == null && !isEmpty(pv.counts));
      var re = reasonError(x.reason), te = '';
      if (needs && normStencil(x.typed) !== normStencil(pv.stencil)) te = 'Type the stencil ' + str(pv.stencil) + ' to confirm.';
      var blocked = pv.can_delete === false ? (pv.deleted ? 'This NAP is already deleted.' : 'This NAP is deactivated: it is already hidden from every list.') : '';
      return { ok: !re && !te && !blocked && !!pv.box_id, needsTyped: needs, reasonError: re, typedError: te, blocked: blocked };
    }
    function deletePayload(o) {
      var x = o || {};
      return { client_id: x.clientId, box_id: x.boxId, reason: reasonNorm(x.reason), confirm: true, confirm_stencil: x.needsTyped ? normStencil(x.typed) : null };
    }
    function restorePayload(o) { var x = o || {}; return { client_id: x.clientId, box_id: x.boxId, reason: reasonNorm(x.reason) }; }
    function npList(a) { return (a || []).map(Number).filter(function (n) { return isFinite(n); }).sort(function (p, q) { return p - q; }); }
    // one np_overlaps row -> 'NP3 also exists in QCY001 LP10 NP3 (1 audit, 2 checked ports)'
    function overlapText(r) {
      var x = r || {}, c = npList(x.common_nps), bits = [plural(n0(x.audits), 'audit'), plural(n0(x.ports_checked), 'checked port')];
      if (n0(x.dispatch_open)) bits.push(plural(n0(x.dispatch_open), 'open dispatch item'));
      return 'NP' + (c.length ? c.join(', NP') : '?') + ' also ' + (c.length > 1 ? 'exist' : 'exists') + ' in ' + str(x.stencil) + ' (' + bits.join(', ') + ')';
    }
    // a list_np_overlaps row -> its 'shared' text
    function pairText(p) { var c = npList(p && p.common_nps); return 'Both have NP' + c.join(', NP'); }
    // the args of nap.list_np_overlaps / nap.deleted_boxes (bounded like the server)
    function listArgs(o) {
      var x = o || {}, lim = Math.max(1, Math.min(LIST_MAX, Math.floor(Number(x.limit)) || LIST_PAGE)), off = Math.max(0, Math.floor(Number(x.offset)) || 0);
      var a = { p_barangay: str(x.barangay).trim() || null, p_limit: lim, p_offset: off };
      if (x.deleted) a.p_q = normStencil(x.q).length >= 2 ? normStencil(x.q).slice(0, 80) : null;
      return a;
    }
    // the server's refusals, in one sentence (the NAP_ code stripped)
    var CODES = { NAP_CONFIRM_REQUIRED: 'Type the stencil exactly to confirm (this NAP has data).', NAP_ALREADY_DELETED: 'This NAP is already deleted.',
                  NAP_INACTIVE: 'This NAP is deactivated (NAP Master import or merge): it is already hidden.', NAP_NOT_DELETED: 'This NAP is not a deleted NAP.',
                  NAP_FORBIDDEN: 'You do not have the right to do this.', NAP_REASON_REQUIRED: 'Enter the reason (3 to 200 characters).', NAP_BAD_BOX: 'This NAP was not found.' };
    function errorText(e) {
      var code = str(e && e.code), msg = str(e && typeof e === 'object' ? e.message : e).replace(/^NAP_[A-Z_]+:\s*/, '');
      return msg || CODES[code] || 'Unknown error';
    }
    return { REASON_MIN: REASON_MIN, REASON_MAX: REASON_MAX, LIST_PAGE: LIST_PAGE, LIST_MAX: LIST_MAX, DELETED_PREFIX: DELETED_PREFIX, CODES: CODES,
             rights: rights, isDeletedReason: isDeletedReason, reasonNorm: reasonNorm, reasonError: reasonError, isEmpty: isEmpty, countLines: countLines,
             deleteCheck: deleteCheck, deletePayload: deletePayload, restorePayload: restorePayload, overlapText: overlapText, pairText: pairText, listArgs: listArgs,
             errorText: errorText, newClientId: function () { return DESK.newClientId(); } };
  })();
  // ======================================================================================================================
  // ---------- phase 16: the NAP CARD on the Board map (nap-25 nap.box_card). Pure helpers for the dashboard (tested in nap-phase16.test.mjs) ----------
  // The card shows the marker's box_status row at once (no request) and, after the hover intent delay (or a tap / click), ONE nap.box_card read
  // (cached per box for 60 s, at most one request in flight, the newest wanted box wins, answers for an older wish are dropped). A database
  // without nap-25: one probe, then the instant part only. Board roles see the last check's team and the open dispatch item; everyone else not.
  // No account numbers, photos or remark text ever reach the card (the server does not send them).
  var P16 = (function () {
    var DELAY = 250, TTL = 60000, CACHE_MAX = 200, HIDE_GRACE = 220, BOARD = ['dispatcher', 'admin', 'superadmin'];
    var CODES = { T: STATUS.AWT, A: STATUS.AWO, V: STATUS.VACANT, R: STATUS.RELEASED, H: STATUS.HILOSS, D: STATUS.DEFECTIVE, U: STATUS.UNVERIFIED };
    // the port breakdown, in the order the card lists it (key = nap.box_card counts key)
    // (phase 21: the labels the screens show; the stored counts keep their keys, Released is counted with Vacant by NapCore.p21.breakdown)
    var BREAK = [{ key: 'awt', code: 'T', label: 'Occupied - w/ Tagging', short: 'Occ+T' }, { key: 'awo', code: 'A', label: 'Occupied - w/o Tagging', short: 'Occ' },
                 { key: 'vacant', code: 'V', label: 'Vacant', short: 'Vac' }, { key: 'released', code: 'R', label: 'Vacant (stored Released)', short: 'Vac' },
                 { key: 'hiloss', code: 'H', label: 'Hi-Loss Port', short: 'HiL' }, { key: 'defective', code: 'D', label: 'Defective Port', short: 'Def' },
                 { key: 'unverified', code: 'U', label: 'Unverified', short: '?' }];
    var KIND = { installable: 'Installable', full: 'Full', issue: 'Issue', stale: 'Stale', unverified: 'Unverified' };
    var REASONS = ['stage_blocks', 'unverified', 'installable', 'full', 'pds_only', 'stale', 'issue', 'no_free'];
    var GEO = { audit: 'GPS from a team audit', manual: 'Set manually (dashboard / import)', seed: 'From the master list (seed)' };
    function str(v) { return String(v == null ? '' : v); }
    function n0(v) { var n = Number(v); return isFinite(n) && n > 0 ? Math.floor(n) : 0; }
    function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
    // who sees the board-only lines (the server decides too: it sends null to everyone else)
    function rights(role, handoff) { return { board: !handoff && BOARD.indexOf(str(role)) >= 0 }; }
    // 'NOT RFS - Not ready for selling' -> 'NOT RFS'
    function stageShort(code) { var s = P14.stage(code); return s ? s.label.split(' - ')[0] : ''; }
    // the reason code of a box without the card yet (from the map row; the server's code replaces it)
    function instantReason(box, freshDays) {
      var b = box || {}, fd = n0(freshDays) || DEFAULTS.freshnessDays;
      if (P14.blocksInstall(b.stage)) return 'stage_blocks';
      if (b.kind === 'unverified' || !n0(b.checked)) return 'unverified';
      if (b.kind === 'installable') return 'installable';
      if (b.kind === 'full') return 'full';
      if (b.age_days != null && Number(b.age_days) > fd) return 'stale';
      if (b.kind === 'issue') return 'issue';
      return 'no_free';
    }
    // one line: why it is or is not installable (x = the card or the box: free, total, checked, bad, age_days, stage, counts)
    function reasonText(code, x) {
      var b = x || {}, total = n0(b.total), c = b.counts || {};
      switch (code) {
        case 'installable': return 'Installable: ' + plural(n0(b.free), 'fresh free port');
        case 'stage_blocks': return 'Not installable: stage ' + (stageShort(b.stage) || 'blocks installs');
        case 'full': return 'Full: all ' + total + ' ports active';
        case 'unverified': return 'Not installable: never checked (' + plural(total, 'port') + ' unverified)';
        case 'pds_only': return 'Not installable: the free port' + (n0(c.pds) === 1 ? ' is' : 's are') + ' PDS (PDS - For Tracing / Deleted in ACL)';
        case 'stale': return 'Stale: last check ' + (b.age_days == null ? 'too long ago' : plural(n0(b.age_days), 'day') + ' ago');
        case 'issue': return 'Not installable: ' + plural(n0(b.bad), 'Hi-Loss / Defective port') + ', no fresh free port';
        case 'no_free': return 'Not installable: no fresh free port (' + n0(b.checked) + ' of ' + total + ' ports checked)';
        default: return '';
      }
    }
    function reasonOk(code) { return code === 'installable'; }
    // per NAP number: 8 dots {port, code, status, pds, type, label, title}; nps = nap.box_card nps [{np, s, pds}]; types = NapCore.p21.cardTypes
    // (phase 21: the shown status; a PDS port shows its PDS status, Released shows as Vacant)
    function grid(nps, types) {
      var ty = types || {};
      return (Array.isArray(nps) ? nps : []).slice(0, 32).map(function (r) {
        var s = str(r && r.s), p = str(r && r.pds), np = n0(r && r.np), t = str(ty[np]), dots = [];
        for (var i = 0; i < 8; i++) {
          var code = Object.prototype.hasOwnProperty.call(CODES, s.charAt(i)) ? s.charAt(i) : 'U', pds = p.charAt(i) === '1';
          var type = pds ? (P21.typeDigit(t.charAt(i)) || 'FOR_TRACING') : null, lbl = P21.label(CODES[code], type);
          dots.push({ port: i + 1, code: code, status: CODES[code], pds: pds, type: type, label: lbl, title: 'NP' + np + ' P' + (i + 1) + ': ' + lbl });
        }
        return { np: np, dots: dots };
      });
    }
    function breakdown(counts) { var c = counts || {}; return BREAK.map(function (k) { return { key: k.key, code: k.code, label: k.label, short: k.short, n: n0(c[k.key]) }; }); }
    function geoText(src, hasCoords) { return (GEO[str(src)] || 'Unknown source') + (hasCoords === false ? ' · no coordinates yet' : ''); }
    function isoDay(v) { var t = toMs(v); return isFinite(t) ? fmtManila(t).slice(0, 10) : ''; }
    function lastText(last, box) {
      if (last && last.at) {
        var d = n0(last.days);
        return 'Last check: ' + (d === 0 ? 'today' : plural(d, 'day') + ' ago') + ' (' + isoDay(last.at) + ')' + (last.team ? ' by ' + str(last.team) : '') + (last.desk ? ' (desk update)' : '');
      }
      if (last === null) return 'Last check: none (no audit yet)';
      var b = box || {};   // instant: the newest port reading of the map row
      return b.age_days == null ? 'Last check: not yet visited' : 'Last check: ' + (Number(b.age_days) === 0 ? 'today' : plural(n0(b.age_days), 'day') + ' ago');
    }
    function dispatchText(d) {
      if (!d || !d.status) return 'Dispatch: none open';
      return 'Dispatch: ' + str(d.status) + (d.team ? ' to ' + str(d.team) : '') + (d.due_date ? ' · due ' + str(d.due_date) : '');
    }
    // everything the card shows, as plain text / numbers (the dashboard escapes): box = the marker's row, card = nap.box_card or null
    function model(box, card, o) {
      var b = box || {}, c = card && typeof card === 'object' && !card.missing ? card : null, x = c || b, opt = o || {}, r = rights(opt.role, opt.handoff);
      var stage = P14.stage(x.stage), kind = str(x.kind);
      var reason = c && REASONS.indexOf(c.reason) >= 0 ? c.reason : instantReason(b, opt.freshDays);
      var nps = Array.isArray(x.np_numbers) ? x.np_numbers.map(Number).filter(function (n) { return isFinite(n); }) : [];
      var m = {
        box_id: str(b.box_id || x.box_id), stencil: str(x.stencil), barangay: str(x.barangay), street: str(x.street), nps: nps, npText: nps.length ? 'NP' + nps.join(', NP') : '',
        total: n0(x.total), primary: stage ? { type: 'stage', label: stage.label, letter: stage.letter, color: stage.color } : { type: 'kind', kind: kind, label: KIND[kind] || kind },
        second: stage ? (KIND[kind] || kind) : '', kind: kind,
        reason: reason, reasonText: reasonText(reason, x), installable: reasonOk(reason),
        stats: [{ key: 'free', label: 'Free', n: n0(x.free), hint: 'fresh free ports' }, { key: 'checked', label: 'Checked', n: n0(x.checked), of: n0(x.total) },
                { key: 'bad', label: 'Hi-Loss / Def', n: n0(x.bad) }],
        loaded: !!c, full: null, grid: [], last: lastText(c ? c.last : undefined, b), dispatch: null, geo: null
      };
      if (c) {
        var k = c.counts || {};
        m.stats.push({ key: 'pds', label: 'PDS', n: n0(k.pds) }, { key: 'remarks', label: 'Remarks', n: n0(k.remarks) }, { key: 'unverified', label: 'Unverified', n: n0(k.unverified) });
        m.full = breakdown(k);
        m.ports = P21.breakdown(c);   // phase 21: the seven shown statuses (+ Unverified)
        m.grid = grid(c.nps, P21.cardTypes(c));
        m.geo = geoText(c.geo_source, c.has_coords);
        if (r.board && c.dispatch_visible === true) m.dispatch = dispatchText(c.dispatch);
      }
      return m;
    }
    // a small TTL cache (per box id); now() injected for tests
    function cache(ttl, max, now) {
      var map = {}, keys = [], t = ttl || TTL, lim = max || CACHE_MAX, clock = now || function () { return Date.now(); };
      function del(k) { delete map[k]; var i = keys.indexOf(k); if (i >= 0) keys.splice(i, 1); }
      return {
        get: function (k) { var e = map[k]; if (!e) return null; if (clock() - e.at > t) { del(k); return null; } return e.v; },
        set: function (k, v) { del(k); map[k] = { v: v, at: clock() }; keys.push(k); while (keys.length > lim) del(keys[0]); },
        forget: function (k) { del(k); }, clear: function () { map = {}; keys = []; }, size: function () { return keys.length; }
      };
    }
    // the request side: at most ONE request in flight; while it runs only the newest wish is kept; an answer goes to its caller only if that is
    // still the newest wish (sequence token); a 'missing' answer (no nap-25) turns the loader off for good (one probe). o.fetch(id) -> Promise.
    function loader(o) {
      var c = cache(o.ttl, o.max, o.now), busy = null, want = null, seq = 0, off = false, sent = 0;
      function deliver(w, res) { if (w && w.seq === seq && typeof w.cb === 'function') { try { w.cb(res); } catch (e) { /* the caller's own error */ } } }
      function start() {
        var w = want; want = null; if (!w) return;
        var hit = c.get(w.id); if (hit) { deliver(w, { card: hit, cached: true }); return; }
        busy = w; sent++;
        var p; try { p = Promise.resolve(o.fetch(w.id)); } catch (e) { p = Promise.reject(e); }
        p.then(function (card) {
          if (card && card.missing) { off = true; return { off: true }; }
          c.set(w.id, card); return { card: card };
        }, function (e) { return { error: e }; }).then(function (res) {
          busy = null;
          if (res.off) { deliver(w, res); if (want) { var x = want; want = null; deliver(x, res); } return; }
          deliver(w, res);
          if (want) start();
        });
      }
      return {
        request: function (id, cb) {
          var w = { id: id, cb: cb, seq: ++seq };
          if (off) { deliver(w, { off: true }); return; }
          var hit = c.get(id); if (hit) { deliver(w, { card: hit, cached: true }); return; }
          if (busy && busy.id === id) { busy.cb = cb; busy.seq = w.seq; want = null; return; }   // the same box is already on its way
          want = w; if (!busy) start();
        },
        cancel: function () { seq++; want = null; },   // the card closed: nothing queued is sent, an answer on its way is cached, not shown
        forget: function (id) { if (id) c.forget(id); else c.clear(); },
        cached: function (id) { return c.get(id); },
        isOff: function () { return off; }, inFlight: function () { return busy ? 1 : 0; }, sent: function () { return sent; }
      };
    }
    // hover intent: fn runs only when the pointer stays on the same key for `delay` ms (a sweep over many markers runs nothing)
    function intent(o) {
      var t = null, key = null, d = o && o.delay != null ? o.delay : DELAY, set = (o && o.setTimeout) || setTimeout, clr = (o && o.clearTimeout) || clearTimeout;
      return {
        over: function (k, fn) { if (t && key === k) return; if (t) clr(t); key = k; t = set(function () { t = null; key = null; fn(); }, d); },
        out: function () { if (t) clr(t); t = null; key = null; },
        pending: function () { return t ? key : null; }
      };
    }
    // where the card goes inside the map box (container pixels): next to the marker (right, else left), clamped below the top tool row
    // (o.top = Locate me / Expand map), right of the zoom buttons (o.left) and above the scale / attribution (o.bottom); a narrow map (< 560 px,
    // phones) or a marker outside the view: docked along the bottom edge (CSS), never over the top controls.
    function place(anchor, card, box, o) {
      var a = anchor || {}, c = card || {}, b = box || {}, r = o || {}, gap = 14, m = 8;
      var top = n0(r.top) || 52, left = n0(r.left) || 54, bottom = n0(r.bottom) || 24, bw = Number(b.w) || 0, bh = Number(b.h) || 0, cw = Number(c.w) || 0, ch = Number(c.h) || 0;
      var x = Number(a.x), y = Number(a.y);
      if (bw < 560 || !isFinite(x) || !isFinite(y) || x < 0 || y < 0 || x > bw || y > bh) return { mode: 'dock', maxH: Math.max(120, bh - Math.max(top, 84) - 30) };
      var maxH = Math.max(120, bh - top - bottom), h = Math.min(ch, maxH);
      var lx = x + gap; if (lx + cw > bw - m) lx = x - gap - cw;
      lx = Math.max(left, Math.min(lx, bw - m - cw));
      var ty = Math.max(top, Math.min(y - h / 2, bh - bottom - h));
      return { mode: 'anchor', left: Math.round(lx), top: Math.round(ty), maxH: Math.round(maxH) };
    }
    return { DELAY: DELAY, TTL: TTL, CACHE_MAX: CACHE_MAX, HIDE_GRACE: HIDE_GRACE, CODES: CODES, BREAK: BREAK, REASONS: REASONS, place: place,
             rights: rights, stageShort: stageShort, instantReason: instantReason, reasonText: reasonText, grid: grid, breakdown: breakdown, geoText: geoText,
             lastText: lastText, dispatchText: dispatchText, model: model, cache: cache, loader: loader, intent: intent };
  })();
  // ======================================================================================================================

  // ---------- phase 17: the technician MAP VIEW of the Board (dashboard only). Pure helpers (tested in nap-phase17.test.mjs) ----------
  // A NAP technician (role 'field') who opens NAP VIEW on the phone sees only the KPI tiles, the subscriber search / radius row and the map;
  // the NAP card (phase 16), the NAP detail, the NAP list and the legend open on demand as sheets.
  var P17 = (function () {
    var NARROW = 700, PREF_KEY = 'ahba-nap-techmap', MAP_MIN = 380, SHEETS = ['detail', 'list', 'legend'];
    var LABEL = { full: 'Show full dashboard', map: 'Map view' };
    var SHEET_TITLE = { detail: 'NAP details', list: 'NAP list', legend: 'Legend' };
    function pref(v) { return v === 'map' || v === 'full' ? v : ''; }
    // THE RULE (the only place it is written down): the technician map view is for NAP technician sessions only (role 'field': a session
    // handed over from the FieldOps NAP VIEW tile, or a FieldOps account signed in on the dashboard). It is on when the session is a handoff
    // OR the viewport is narrow (<= 700 CSS px). The technician's own choice in this browser session (pref 'map' / 'full', the toggle) wins.
    // Dispatchers, admins, superadmins and console viewers: never (the full dashboard on every screen).
    function techMapView(session, width) {
      var s = session || {};
      if (s.role !== 'field') return false;
      var p = pref(s.pref);
      if (p) return p === 'map';
      if (s.handoff === true) return true;
      var w = Number(width);
      return isFinite(w) && w > 0 && w <= NARROW;
    }
    // the toggle is offered to technicians only; pressing it stores the opposite of what is shown now
    function canToggle(session) { return !!session && session.role === 'field'; }
    function nextPref(on) { return on ? 'full' : 'map'; }
    // the sheet state: one sheet at a time (null = the map). open switches to a known sheet; close / esc / back always return to the map.
    function sheetNext(cur, act) {
      var c = SHEETS.indexOf(cur) >= 0 ? cur : null, a = act || {};
      if (a.type === 'open') return SHEETS.indexOf(a.kind) >= 0 ? a.kind : c;
      if (a.type === 'close' || a.type === 'esc' || a.type === 'back') return null;
      return c;
    }
    // a NAP picked in the List sheet: back to the map with its card when it has a marker, else its detail sheet (no coordinates)
    function afterPick(hasMarker) { return hasMarker ? 'card' : 'detail'; }
    return { NARROW: NARROW, PREF_KEY: PREF_KEY, MAP_MIN: MAP_MIN, SHEETS: SHEETS.slice(), LABEL: LABEL, SHEET_TITLE: SHEET_TITLE,
             pref: pref, techMapView: techMapView, canToggle: canToggle, nextPref: nextPref, sheetNext: sheetNext, afterPick: afterPick };
  })();
  // ======================================================================================================================

  // ---------- phase 18: the NAP HISTORY in the NAP detail (nap-26 nap.box_history). Pure helpers (tested in nap-phase18.test.mjs) ----------
  // Every Board role (board, viewer, NAP technician) sees at the top of the NAP detail "Last updated by <who> · <date / time>" and a compact
  // History list (the last LIMIT events, newest first: kind, short change, who, when). ONE nap.box_history read when the detail opens (cached
  // 60 s per NAP with NapCore.p16's loader: one request in flight, newest wish wins; a database without nap-26: one probe, then the section
  // stays hidden). The server sends no account numbers, photos, remark / reason / note text or GPS; the client builds every sentence.
  var P18 = (function () {
    var LIMIT = 10, MAX = 20, TTL = 60000, NAMES_MAX = 80, CHANGES_SHOWN = 4;
    var KINDS = ['audit', 'not_found', 'desk', 'stage_set', 'stage_changed', 'stage_cleared', 'pds_mark', 'pds_release', 'pds_clear'];
    var LABEL = { audit: 'Field audit', not_found: 'Not found (visit)', desk: 'Desk update', stage_set: 'Stage set', stage_changed: 'Stage changed',
                  stage_cleared: 'Stage cleared', pds_mark: 'PDS marked', pds_release: 'PDS validated', pds_clear: 'PDS cleared' };
    // (phase 21: the labels the screens show; Released = Vacant)
    var SHORT = {}; SHORT[STATUS.AWT] = 'Occupied - w/ Tagging'; SHORT[STATUS.AWO] = 'Occupied - w/o Tagging'; SHORT[STATUS.VACANT] = 'Vacant';
    SHORT[STATUS.RELEASED] = 'Vacant'; SHORT[STATUS.HILOSS] = 'Hi-Loss Port'; SHORT[STATUS.DEFECTIVE] = 'Defective Port'; SHORT[STATUS.UNVERIFIED] = 'Unverified';
    var PDSL = { FOR_TRACING: 'PDS - For Tracing', DELETED_ACL: 'PDS - Deleted in ACL' };
    function str(v) { return String(v == null ? '' : v); }
    function n0(v) { var n = Number(v); return isFinite(n) && n > 0 ? Math.floor(n) : 0; }
    function label(kind) { return LABEL[str(kind)] || 'Update'; }
    function status(s) { return SHORT[str(s)] || 'Unverified'; }
    // 'NOT RFS - Not ready for selling' -> 'NOT RFS'; an unknown code is shown as the code itself (never empty)
    function stage(code) { var s = P14.stage(code); return s ? s.label.split(' - ')[0] : str(code); }
    function npPort(e) { return (e.np != null ? 'NP' + n0(e.np) : '') + (e.port != null ? (e.np != null ? ' ' : '') + 'P' + n0(e.port) : ''); }
    // who: the actor as recorded (team code / dashboard username), plus the technicians a field team typed (bounded)
    function who(e) {
      var x = e || {}, by = str(x.by).trim() || 'unknown', nm = str(x.names).replace(/\s+/g, ' ').trim().slice(0, NAMES_MAX);
      return by + (nm ? ' (' + nm + ')' : '');
    }
    // Manila date / time 'YYYY-MM-DD HH:MM' ('' for a bad value)
    function when(at) { return fmtManila(at); }
    // the short change of one event (the server only sends what is already stored: counts, old -> new status, stage codes, NP / port)
    function change(e) {
      var x = e || {}, k = str(x.kind);
      if (k === 'audit') {
        var c = x.counts || {}, parts = [];
        if (n0(c.free)) parts.push(n0(c.free) + ' Vacant');
        if (n0(c.active)) parts.push(n0(c.active) + ' Occupied');
        if (n0(c.pds)) parts.push(n0(c.pds) + ' PDS');
        if (n0(c.bad)) parts.push(n0(c.bad) + ' Hi-Loss / Defective');
        return npPort(x) + (x.counts ? ' · ' + n0(c.ports) + ' ports read' + (parts.length ? ': ' + parts.join(', ') : '') : '');
      }
      if (k === 'not_found') return npPort(x) + ' · could not reach the NAP';
      if (k === 'desk') {
        var ch = Array.isArray(x.changes) ? x.changes : [], shown = ch.slice(0, CHANGES_SHOWN).map(function (p) {
          // phase 21: pds / old_pds = the PDS status this update set / replaced (only when the PDS state changed)
          var to = p && PDSL[p.pds] ? PDSL[p.pds] : status(p && p.to), from = p && PDSL[p.old_pds] ? PDSL[p.old_pds] : p && p.from != null ? status(p.from) : 'Unverified';
          // phase 21: Vacant and Released both show as Vacant: a change between them says so instead of "account label updated"
          var raw = p && p.from != null && p.to != null && str(p.from) !== str(p.to) && !p.pds && !p.old_pds;
          return 'P' + n0(p && p.port) + ' ' + (from === to ? (raw ? to + ' (stored ' + str(p.from) + ' → ' + str(p.to) + ')' : 'account label updated') : from + ' → ' + to);
        });
        return npPort(x) + (shown.length ? ': ' + shown.join('; ') + (ch.length > CHANGES_SHOWN ? '; +' + (ch.length - CHANGES_SHOWN) + ' more' : '') : '');
      }
      if (k === 'stage_set') return '→ ' + stage(x.to);
      if (k === 'stage_changed') return stage(x.from) + ' → ' + stage(x.to);
      if (k === 'stage_cleared') return stage(x.from) + ' → no stage';
      // phase 21: from / to = the PDS type (a mark made before phase 21 has none: "marked PDS")
      if (k === 'pds_mark') return npPort(x) + (PDSL[x.from] && PDSL[x.to] ? ' ' + PDSL[x.from] + ' → ' + PDSL[x.to] : PDSL[x.to] ? ' set to ' + PDSL[x.to] : ' marked PDS');
      if (k === 'pds_release') return npPort(x) + ' set Vacant (' + (PDSL[x.from] || 'PDS') + ' cleared)';
      if (k === 'pds_clear') return npPort(x) + ' not PDS (' + (PDSL[x.from] || 'mark') + ' cleared)';
      return '';
    }
    function item(e) { var x = e || {}; return { kind: str(x.kind), label: label(x.kind), change: change(x), who: who(x), when: when(x.at) }; }
    // everything the section shows, as plain text (the dashboard escapes). h = the nap.box_history answer
    function model(h) {
      var x = h && typeof h === 'object' && !h.missing ? h : {}, l = x.last_update && typeof x.last_update === 'object' ? x.last_update : null;
      var items = (Array.isArray(x.events) ? x.events : []).slice(0, MAX).map(item);
      var m = { has: !!l, lastWho: l ? who(l) : '', lastWhen: l ? when(l.at) : '', lastLabel: l ? label(l.kind) : '', items: items };
      m.lastText = l ? 'Last updated by ' + m.lastWho + ' · ' + m.lastWhen + ' · ' + m.lastLabel : 'No update recorded yet';
      return m;
    }
    // the request side = NapCore.p16's loader (TTL 60 s, one in flight, newest wins, a missing function = one probe); fetch(id) -> Promise
    function loader(fetch, o) { var x = o || {}; return P16.loader({ fetch: fetch, ttl: x.ttl || TTL, max: x.max, now: x.now }); }
    // the RPC arguments (limit clamped like the server: 1 .. 20, default 10)
    function args(boxId, limit) { var n = Math.floor(Number(limit)); return { p_box_id: boxId, p_limit: isFinite(n) ? Math.max(1, Math.min(MAX, n)) : LIMIT }; }
    return { LIMIT: LIMIT, MAX: MAX, TTL: TTL, KINDS: KINDS.slice(), LABEL: LABEL, label: label, status: status, stage: stage, who: who, when: when,
             change: change, item: item, model: model, loader: loader, args: args };
  })();
  // ======================================================================================================================
  // ---------- phase 20: who may MERGE / DELETE / RESTORE a NAP (nap-28: nap.my_merge_access + the setting merge_roles) ----------
  // The server is the real guard; this only decides which controls the dashboard shows. Merge = what the database answers (my_merge_access:
  // admin / super always; the dispatcher and the GC technicians while merge_roles allows it), never a viewer or a session handed over from the
  // phone. A database without nap-28 (acc.missing) or no answer yet (acc null): the phase 12 rule, merge = admin / super only. Delete = the
  // dispatcher / admin / super (never a technician); Restore = admin / super (unchanged phase 15 rules; a server answer can only narrow them).
  var P20 = (function () {
    var BOARD = ['dispatcher', 'admin', 'superadmin'], ADMIN = ['admin', 'superadmin'], MERGERS = ['dispatcher', 'admin', 'superadmin', 'field'];
    var OLDER_MSG = 'Merge: the database is not updated yet for merges by technicians and the dispatcher (phase 20). Ask the owner; an admin can still merge.';
    function str(v) { return String(v == null ? '' : v); }
    function answer(acc) { return acc && typeof acc === 'object' && !Array.isArray(acc) && !acc.missing ? acc : null; }
    // role = the dashboard role (NapCore.dashAccess), handoff = a session handed over from the phone, acc = the my_merge_access answer
    function rights(role, handoff, acc) {
      var r = str(role), ok = !handoff, a = answer(acc);
      var merge = ok && (a ? a.merge === true && MERGERS.indexOf(r) >= 0 : ADMIN.indexOf(r) >= 0);
      var del = ok && BOARD.indexOf(r) >= 0 && !(a && a.delete === false);
      var restore = ok && ADMIN.indexOf(r) >= 0 && !(a && a.restore === false);
      var older = ok && !!(acc && typeof acc === 'object' && acc.missing) && (r === 'dispatcher' || r === 'field');
      return { merge: merge, del: del, restore: restore, older: older };
    }
    // the line under the merge confirmation: who will be recorded
    function whoLine(name) { var n = str(name).trim(); return 'The merge is recorded with your account' + (n ? ' (' + n + ')' : '') + ', the date and time and the reason.'; }
    // the server's merge refusals, readable (the NAP_ code stripped by the caller's msgOf)
    function errorText(e) {
      var m = str(e && typeof e === 'object' ? e.message : e).replace(/^NAP_[A-Z_]+:\s*/, '');
      if (/^only an admin can merge NAPs/.test(m)) return 'Only an admin can merge NAPs now (setting merge_roles).';
      if (/^only the dispatcher or an admin can merge NAPs/.test(m)) return 'Only the dispatcher or an admin can merge NAPs now (setting merge_roles).';
      if (/^both NAPs must be active/.test(m)) return 'Both NAPs must be active: one of them was deleted, merged or deactivated meanwhile.';
      return m || 'Unknown error';
    }
    return { OLDER_MSG: OLDER_MSG, rights: rights, whoLine: whoLine, errorText: errorText };
  })();
  // ======================================================================================================================
  // ---------- phase 21: the SEVEN PORT STATUSES the screens show (nap-29). Self-contained; exported as NapCore.p21 ----------
  // Owner request 2026-12-15: the port status choices are exactly, in this order: Occupied - w/ Tagging, Occupied - w/o Tagging, PDS - For
  // Tracing, PDS - Deleted in ACL, Vacant, Hi-Loss Port, Defective Port. The database keeps its stored values (Active (w/ tagging), Active
  // (w/o tagging), Vacant, Released, Hi Loss, Defective); a stored Released port is SHOWN as Vacant and stays free (no data rewritten).
  // A PDS status = the phase 14 PDS mark (ports.pds) + its TYPE (ports.pds_type: FOR_TRACING | DELETED_ACL; a mark without a type = For
  // Tracing); a PDS mark wins over the stored status everywhere it is shown, and a PDS port is never free. The account label: required for
  // Occupied - w/ Tagging, optional for both PDS statuses (kept when known), none otherwise. Choosing a PDS status (desk update, NAP Audit)
  // is enough: the server marks the port. Leaving PDS stays admin only (desk update: leave_pds); without it a PDS port keeps its mark.
  var P21 = (function () {
    var L = { OCC_T: 'Occupied - w/ Tagging', OCC_N: 'Occupied - w/o Tagging', PDS_T: 'PDS - For Tracing', PDS_A: 'PDS - Deleted in ACL',
              VACANT: 'Vacant', HILOSS: 'Hi-Loss Port', DEFECTIVE: 'Defective Port', UNVERIFIED: 'Unverified' };
    var CHOICES = [L.OCC_T, L.OCC_N, L.PDS_T, L.PDS_A, L.VACANT, L.HILOSS, L.DEFECTIVE];
    var TYPES = { FOR_TRACING: L.PDS_T, DELETED_ACL: L.PDS_A };
    var TYPE_OF = {}; TYPE_OF[L.PDS_T] = 'FOR_TRACING'; TYPE_OF[L.PDS_A] = 'DELETED_ACL';
    var STORED = {}; STORED[L.OCC_T] = STATUS.AWT; STORED[L.OCC_N] = STATUS.AWO; STORED[L.VACANT] = STATUS.VACANT; STORED[L.HILOSS] = STATUS.HILOSS; STORED[L.DEFECTIVE] = STATUS.DEFECTIVE;
    var FROM = {}; FROM[STATUS.AWT] = L.OCC_T; FROM[STATUS.AWO] = L.OCC_N; FROM[STATUS.VACANT] = L.VACANT; FROM[STATUS.RELEASED] = L.VACANT;
    FROM[STATUS.HILOSS] = L.HILOSS; FROM[STATUS.DEFECTIVE] = L.DEFECTIVE; FROM[STATUS.UNVERIFIED] = L.UNVERIFIED;
    // short text in the port grids, CSS class suffix (dashboard .s-*), the phone's two-line radio header, the Ports-tab filter code (nap.list_ports)
    var SHORT = {}, CLS = {}, PHONE = {}, CODE = {};
    [[L.OCC_T, 'Occ+T', 'ActT', 'Occ.\nw/ tag', 'OCC_TAG'], [L.OCC_N, 'Occ', 'ActN', 'Occ.\nw/o tag', 'OCC_NOTAG'], [L.PDS_T, 'PDS-T', 'PdsT', 'PDS\ntracing', 'PDS_TRACING'],
     [L.PDS_A, 'PDS-A', 'PdsA', 'PDS\nACL', 'PDS_ACL'], [L.VACANT, 'Vac', 'Vacant', 'Vacant', 'VACANT_ANY'], [L.HILOSS, 'HiL', 'Hi', 'Hi-Loss', 'HILOSS'],
     [L.DEFECTIVE, 'Def', 'Defective', 'Defec-\ntive', 'DEFECTIVE'], [L.UNVERIFIED, '?', 'Unverified', '?', 'Unverified']].forEach(function (r) {
      SHORT[r[0]] = r[1]; CLS[r[0]] = r[2]; PHONE[r[0]] = r[3]; CODE[r[0]] = r[4];
    });
    var FILTERS = CHOICES.concat([L.UNVERIFIED]).map(function (l) { return { code: CODE[l], label: l }; });
    var OLDER_MSG = 'The PDS statuses need the database update (phase 21). Ask the system owner; the other statuses work.';
    function str(v) { return String(v == null ? '' : v); }
    // the PDS type of a port row {pds, pds_type} (null = not PDS; a mark without a type = FOR_TRACING)
    function typeOf(row) { var r = row || {}; return r.pds === true ? (r.pds_type === 'DELETED_ACL' ? 'DELETED_ACL' : 'FOR_TRACING') : null; }
    // the shown status of a stored status (+ PDS type): Released = Vacant; a PDS type wins; anything unknown is shown as it is
    function label(status, type) {
      if (type) return TYPES[type] || L.PDS_T;
      return Object.prototype.hasOwnProperty.call(FROM, str(status)) ? FROM[str(status)] : (str(status) || L.UNVERIFIED);
    }
    function ofRow(row) { var r = row || {}; return label(r.status, typeOf(r)); }
    function isChoice(l) { return CHOICES.indexOf(str(l)) >= 0; }
    function isPds(l) { return l === L.PDS_T || l === L.PDS_A; }
    function pdsType(l) { return TYPE_OF[str(l)] || null; }
    function isFree(l) { return l === L.VACANT; }
    function short(l) { return SHORT[str(l)] || '?'; }
    function cls(l) { return CLS[str(l)] || 'Unverified'; }
    function phone(l) { return PHONE[str(l)] || str(l); }
    function code(l) { return CODE[str(l)] || ''; }
    // the account label: 'required' | 'optional' | 'none'
    function acctRule(l) { return l === L.OCC_T ? 'required' : isPds(l) ? 'optional' : 'none'; }
    // '' when the choice + label are fine, else the message
    function portError(l, tag) {
      if (!isChoice(l)) return 'Choose a status.';
      var rule = acctRule(l);
      if (rule === 'required') return ACCT.error(tag);
      if (rule === 'optional') return ACCT.norm(tag) ? ACCT.error(tag) : '';
      return '';
    }
    // one port item as the server takes it: a PDS status is sent as itself (the server maps it; an older server refuses it), every other
    // status as its stored value; the label normalised when the status takes one
    function send(port, l, tag) {
      var rule = acctRule(l), t = rule === 'none' ? '' : ACCT.norm(tag);
      return { port: Number(port), status: isPds(l) ? l : (STORED[l] || l), tag_acct: t ? t : null };
    }
    // what this session may do with PDS (nap.my_stage_access; pds_types = the database has phase 21)
    function rights(acc) {
      var a = acc && typeof acc === 'object' ? acc : {};
      return { types: a.pds_types === true, mark: a.pds_mark === true, clear: a.pds_clear === true };
    }
    // one choice of the status list: {disabled, note}. cur = the port's shown status now (null = new reading)
    function choice(l, cur, r) {
      var rr = r || {};
      if (isPds(l) && !rr.types) return { disabled: true, note: 'database update pending' };
      if (isPds(l) && !rr.mark) return { disabled: true, note: 'no PDS right' };
      if (!isPds(l) && isPds(cur) && !rr.clear) return { disabled: true, note: 'admin only: port is PDS' };
      return { disabled: false, note: '' };
    }
    // ---------- desk update (dashboard) ----------
    // current: the port rows of ONE NAP number [{port, status, tag_acct, pds, pds_type}]; edits: {port: {label, tag_acct}}.
    // The ports that change, P1..P8 order: [{port, label, status, tag_acct, leave_pds}] (status / tag_acct = what is sent). A shown status
    // that is the same as now (Released shown as Vacant included) with the same label is NOT sent: nothing is rewritten.
    function deskDiff(current, edits) {
      var cur = {}; (current || []).forEach(function (p) { cur[Number(p.port)] = p; });
      var out = [];
      Object.keys(edits || {}).map(Number).filter(function (n) { return Number.isInteger(n) && n >= 1 && n <= 8; }).sort(function (a, b) { return a - b; }).forEach(function (n) {
        var e = edits[n]; if (!e || !e.label) return;
        var was = cur[n], wl = was ? ofRow(was) : null, s = send(n, e.label, e.tag_acct);
        var wtag = was && was.tag_acct ? ACCT.key(was.tag_acct) : '', ntag = s.tag_acct ? ACCT.key(s.tag_acct) : '';
        if (was && wl === e.label && (acctRule(e.label) === 'none' || wtag === ntag)) return;
        out.push({ port: n, label: e.label, status: s.status, tag_acct: s.tag_acct, leave_pds: isPds(wl) && !isPds(e.label) });
      });
      return out;
    }
    // {ok, errors: {port: message}, reason, changed, nothing}; r = rights(...)
    function deskValidate(current, edits, reason, r) {
      var changed = deskDiff(current, edits), errors = {}, any = false, rr = r || {};
      changed.forEach(function (p) {
        var m = portError(p.label, (edits[p.port] || {}).tag_acct);
        if (!m && isPds(p.label) && !rr.types) m = OLDER_MSG;
        if (!m && isPds(p.label) && !rr.mark) m = 'You cannot set PDS statuses.';
        if (!m && p.leave_pds && !rr.clear) m = 'This port is PDS: only an admin takes it out of PDS (after checking IBAS / Blacklisting).';
        if (m) { errors[p.port] = m; any = true; }
      });
      var rm = DESK.reasonError(reason);
      return { ok: changed.length > 0 && !any && !rm, errors: errors, reason: rm, changed: changed, nothing: changed.length === 0 };
    }
    // the desk_update_ports payload; leave_pds is sent only to a phase 21 database (an older one keeps the mark: the dashboard then clears it
    // with set_port_pds after the save, the phase 14 way)
    function deskPayload(o) {
      var x = o || {}, types = !!(x.rights && x.rights.types);
      return { client_id: x.clientId, box_id: x.boxId, np: Number(x.np), reason: String(x.reason == null ? '' : x.reason).trim(),
               ports: (x.changed || []).map(function (p) { var q = { port: p.port, status: p.status, tag_acct: p.tag_acct }; if (p.leave_pds && types) q.leave_pds = true; return q; }) };
    }
    // ---------- NAP Audit (phone) ----------
    // a: {ports: [{port, label, tag_acct}], photos, declaredFull, jobId, rights}. Same order as NapCore.validateAudit.
    function validateAudit(a) {
      var x = a || {}, errors = [], ports = x.ports || [], rr = x.rights || {}, nums = {};
      ports.forEach(function (p) { if (Number.isInteger(p.port) && p.port >= 1 && p.port <= 8) nums[p.port] = true; });
      if (ports.length !== 8 || Object.keys(nums).length !== 8 || !ports.every(function (p) { return isChoice(p.label) && Number.isInteger(p.port); }))
        errors.push({ code: 'NAP_PORTS_INCOMPLETE', msg: 'Every port from P1 to P8 needs a status.' });
      var noTag = ports.filter(function (p) { return p.label === L.OCC_T && !ACCT.norm(p.tag_acct); }).map(function (p) { return 'P' + p.port; });
      if (noTag.length) errors.push({ code: 'NAP_TAG_REQUIRED', msg: 'Enter the acct no. on the label of ' + noTag.join(', ') + '.' });
      var bad = ports.filter(function (p) { return acctRule(p.label) !== 'none' && ACCT.norm(p.tag_acct) && !ACCT.valid(p.tag_acct); })
        .map(function (p) { return 'P' + p.port + ': ' + ACCT.error(p.tag_acct); });
      if (bad.length) errors.push({ code: 'NAP_TAG_FORMAT', msg: 'Account label ' + bad.join(' ') });
      var pds = ports.filter(function (p) { return isPds(p.label); }).map(function (p) { return 'P' + p.port; });
      if (pds.length && !rr.types) errors.push({ code: 'NAP_PDS_OLDER', msg: OLDER_MSG + ' (' + pds.join(', ') + ')' });
      else if (pds.length && !rr.mark) errors.push({ code: 'NAP_FORBIDDEN', msg: 'You cannot set PDS statuses (' + pds.join(', ') + ').' });
      if (!(x.photos >= 1)) errors.push({ code: 'NAP_PHOTO_REQUIRED', msg: 'At least one photo of the NAP reading is required.' });
      if (x.declaredFull) {
        var free = ports.filter(function (p) { return isFree(p.label); }).map(function (p) { return 'P' + p.port; });
        if (free.length) errors.push({ code: 'NAP_FULL_HAS_FREE', msg: 'Not a Full NAP: ' + free.join(', ') + ' is free. Install there or change the audit.' });
        if (!String(x.jobId == null ? '' : x.jobId).trim()) errors.push({ code: 'NAP_JOB_REQUIRED', msg: 'A JO is required for a Full NAP.' });
      }
      return { ok: errors.length === 0, errors: errors };
    }
    function auditPorts(rows) { return (rows || []).map(function (p) { return send(p.port, p.label, p.tag_acct); }); }
    // a save refused by a database WITHOUT phase 21 (it answers NAP_BAD_STATUS / NAP_PORTS_INCOMPLETE for a PDS status): the readable message
    function olderServer(err, sentPds) {
      var m = str(err && (err.message || err.code) || err);
      return sentPds && /NAP_BAD_STATUS|NAP_PORTS_INCOMPLETE/.test(m) ? OLDER_MSG : '';
    }
    // ---------- the NAP card (nap.box_card) ----------
    // the port breakdown in the order of the choices: a phase 21 card has 'ui' (exact); an older card is mapped (Released counted as Vacant;
    // its PDS ports are still inside the Occupied counts, so the PDS line is "of them")
    function breakdown(card) {
      var c = card || {}, u = c.ui && typeof c.ui === 'object' ? c.ui : null, k = c.counts || {}, n = function (v) { var x = Number(v); return isFinite(x) && x > 0 ? Math.floor(x) : 0; };
      var rows = u ? [[L.OCC_T, u.occ_t], [L.OCC_N, u.occ_n], [L.PDS_T, u.pds_t], [L.PDS_A, u.pds_a], [L.VACANT, u.vacant], [L.HILOSS, u.hiloss], [L.DEFECTIVE, u.defective], [L.UNVERIFIED, u.unverified]]
        : [[L.OCC_T, k.awt], [L.OCC_N, k.awo], [L.VACANT, n(k.vacant) + n(k.released)], [L.HILOSS, k.hiloss], [L.DEFECTIVE, k.defective], [L.UNVERIFIED, k.unverified]];
      return rows.map(function (r) { return { label: r[0], short: short(r[0]), cls: cls(r[0]), n: n(r[1]) }; });
    }
    // per NAP number of the card: the PDS type digits ('0' none, '1' For Tracing, '2' Deleted in ACL); {} for an older card
    function cardTypes(card) {
      var out = {}; ((card && card.pds_types) || []).forEach(function (r) { if (r && r.np != null) out[Number(r.np)] = str(r.t); });
      return out;
    }
    function typeDigit(d) { return d === '2' ? 'DELETED_ACL' : d === '1' ? 'FOR_TRACING' : null; }
    return { L: L, CHOICES: Object.freeze(CHOICES.slice()), TYPES: TYPES, FILTERS: FILTERS, OLDER_MSG: OLDER_MSG, typeOf: typeOf, label: label, ofRow: ofRow, isChoice: isChoice,
             isPds: isPds, pdsType: pdsType, isFree: isFree, short: short, cls: cls, phone: phone, code: code, acctRule: acctRule, portError: portError, send: send,
             rights: rights, choice: choice, deskDiff: deskDiff, deskValidate: deskValidate, deskPayload: deskPayload, validateAudit: validateAudit, auditPorts: auditPorts,
             olderServer: olderServer, breakdown: breakdown, cardTypes: cardTypes, typeDigit: typeDigit };
  })();
  // ======================================================================================================================

  return {
    p21: P21,
    p20: P20,
    p18: P18,
    // phase 19: the account label rule (nap-27)
    acct: ACCT,
    p17: P17,
    p16: P16,
    p15: P15,
    p14: P14,
    p12: P12, mapNav: MAPNAV,
    desk: DESK, AUDIT_KINDS: AUDIT_KINDS, AUDIT_KIND_LABEL: AUDIT_KIND_LABEL, AUDIT_PAGE: AUDIT_PAGE, AUDIT_EXPORT_PAGE: AUDIT_EXPORT_PAGE, AUDIT_EXPORT_MAX: AUDIT_EXPORT_MAX,
    AUDIT_STREET_MIN: AUDIT_STREET_MIN, AUDIT_MAXLEN: AUDIT_MAXLEN, auditFilterDefaults: auditFilterDefaults, auditFilterParams: auditFilterParams, auditNewFilters: auditNewFilters,
    auditFilterSummary: auditFilterSummary, auditCursor: auditCursor, auditExportName: auditExportName, fmtManila: fmtManila, AUDIT_EXPORT_COLS: AUDIT_EXPORT_COLS,
    AUDIT_EXPORT_NUMERIC: AUDIT_EXPORT_NUMERIC, AUDIT_EXPORT_WIDTHS: AUDIT_EXPORT_WIDTHS, auditExportCells: auditExportCells, auditExportCsv: auditExportCsv, auditRowFromLegacy: auditRowFromLegacy, STATUS: STATUS, PORT_STATUSES: PORT_STATUSES, DEFAULTS: DEFAULTS, isUsable: isUsable, isOccupied: isOccupied,
    BASKET_MAX: BASKET_MAX, PLAN_MAX_TEAMS: PLAN_MAX_TEAMS, isUuid: isUuid, basketAdd: basketAdd, basketRemove: basketRemove, basketGroups: basketGroups,
    basketParse: basketParse, hilbertIndex: hilbertIndex, walkOrder: walkOrder, splitEvenly: splitEvenly, moveBoxes: moveBoxes, planSummary: planSummary, planPayload: planPayload,
    MASTER_IMPORT_COLS: MASTER_IMPORT_COLS, MASTER_EXPORT_COLS: MASTER_EXPORT_COLS, MASTER_EXPORT_COLS_V1: MASTER_EXPORT_COLS_V1, MASTER_EXPORT_P14: MASTER_EXPORT_P14, masterExportCols: masterExportCols, MASTER_COMPUTED: MASTER_COMPUTED, MASTER_NUMERIC: MASTER_NUMERIC,
    MASTER_MAX_ROWS: MASTER_MAX_ROWS, MASTER_BATCH: MASTER_BATCH, MASTER_EXPORT_README: MASTER_EXPORT_README, headerKey: headerKey, masterColumn: masterColumn, isMasterStencil: isMasterStencil,
    stencilNps: stencilNps, masterCell: masterCell, findMasterHeader: findMasterHeader, parseMasterGrid: parseMasterGrid, parseMasterText: parseMasterText, splitBatches: splitBatches,
    csvCell: csvCell, toCsv: toCsv, fmtStamp: fmtStamp, masterExportCells: masterExportCells, masterFileName: masterFileName, masterErrorsCsv: masterErrorsCsv,
    parseStencil: parseStencil, boxStatus: boxStatus, haversineM: haversineM, nearest: nearest, validateAudit: validateAudit, gpsFlag: gpsFlag,
    normStencil: normStencil, parseDueDate: parseDueDate, manilaToday: manilaToday, isPastDue: isPastDue, parseDispatchRows: parseDispatchRows, parseDispatchText: parseDispatchText, geoDecision: geoDecision, within: within, parseLatLng: parseLatLng,
    RANGE_PRESETS: RANGE_PRESETS, RANGE_MIN: RANGE_MIN, RANGE_MAX: RANGE_MAX, RANGE_DEFAULT: RANGE_DEFAULT, RANGE_PAGE: RANGE_PAGE, PHONE_RANGES: PHONE_RANGES, clampRange: clampRange, fmtRange: fmtRange, rangeCapped: rangeCapped, rangeCapMsg: rangeCapMsg, phoneRange: phoneRange, nextPhoneRange: nextPhoneRange,
    boxTotal: boxTotal, jobNapQuery: jobNapQuery, matchJobBox: matchJobBox, fullNapOutcome: fullNapOutcome, validateDeactRecord: validateDeactRecord, DASH_TABS: DASH_TABS, NO_ACCESS_MSG: NO_ACCESS_MSG, dashAccess: dashAccess,
    FIELD_NO_ACCESS_MSG: FIELD_NO_ACCESS_MSG, SIGNIN_ERR_MSG: SIGNIN_ERR_MSG, signInEmails: signInEmails, isFieldEmail: isFieldEmail, teamOfEmail: teamOfEmail,
    handoffToken: handoffToken, checkHandoff: checkHandoff, handoffMsLeft: handoffMsLeft,
    xlsxBuilder: xlsxBuilder, xlsxWorkerSource: xlsxWorkerSource, xlsxExportJob: xlsxExportJob };
});
