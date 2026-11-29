/* Fun Run Bibs: the page. All bib logic lives in core.js; this file is the interface around it. */
(function () {
  'use strict';

  var core = window.FunRunBibs;
  var $ = function (id) { return document.getElementById(id); };

  function el(tag, props, kids) {
    var e = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      var v = props[k];
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, '');
      else if (v !== false && v !== null && v !== undefined) e.setAttribute(k, v);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) e.append(c); });
    return e;
  }
  function band(level, kids) { return el('div', { class: 'band ' + level }, [el('div', {}, kids)]); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function listText(items, max) {
    var shown = items.slice(0, max || 6).join(', ');
    return items.length > (max || 6) ? shown + ' and ' + (items.length - (max || 6)) + ' more' : shown;
  }
  var tick = function () { return new Promise(function (r) { setTimeout(r, 0); }); };

  // Invented runners, shown until a real list is loaded.
  var EXAMPLE = [
    { order: 'ORD0000101', name: 'MAYA', country: 'MALDIVES' },
    { order: 'ORD0000101', name: 'LEO', country: 'MALDIVES' },
    { order: 'ORD0000102', name: 'ZARA-7', country: 'PALESTINE' },
    { order: 'ORD0000103', name: "KAI'LANI", country: 'SRILANKA' },
    { order: 'ORD0000104', name: 'WAVERLY TAYLOR-JONES', country: 'UK' },
    { order: 'ORD0000105', name: 'FINN', country: 'GERMANY' },
  ];
  var BLOCKING = ['no_name', 'name_chars', 'no_country', 'no_flag', 'order_chars'];

  var state = {
    entries: EXAMPLE.map(function (e) { return Object.assign({}, e); }),
    example: true, source: null, sheetStats: null,
    template: null, templateError: null, templateKept: false,
    start: null, red: 'fabric', selected: 0,
    prep: { rows: [], notes: [], unknown: {} },
    earlier: [], dups: [],
    build: null, busy: false,
    batches: { ready: false, list: [], shared: false, canWrite: true, slow: false, error: false, col: null, removing: null },
  };
  var engine = null, rowRefs = [];

  // ------------------------------------------------------- viewer capabilities
  var inViewer = !!(window.claude && typeof window.claude.use === 'function');
  function capability(name) {
    if (!inViewer) return Promise.resolve(null);
    try { return window.claude.use(name).catch(function () { return null; }); } catch (e) { return Promise.resolve(null); }
  }
  var caps = { downloads: capability('downloads'), db: capability('db'), user: capability('user') };

  async function saveFile(filename, bytes, noteEl) {
    var blob = bytes instanceof Blob ? bytes : new Blob([bytes]);
    var say = function (t) { if (noteEl) noteEl.textContent = t; };
    var downloads = await caps.downloads;
    if (downloads) {
      try {
        await downloads.save({ filename: filename, data: blob });
        say('Saved ' + filename + '.');
      } catch (e) {
        var code = e && e.code;
        if (code === 'declined') say('Not saved: the download was cancelled.');
        else if (code === 'rate_limited') say('A download prompt is already open. Answer it, then try again.');
        else if (code === 'host_unavailable') say('This app cannot save files. Open the page in a browser or on a computer.');
        else say('The file could not be saved here' + (code ? ' (' + code + ')' : '') + '. Open the page in a browser and try again.');
      }
      return;
    }
    try {
      var url = URL.createObjectURL(blob);
      var a = el('a', { href: url, download: filename });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
      say(inViewer ? 'Download started. If nothing arrives, this view blocks downloads: open the page in the Claude app or a browser.'
        : 'Download started: ' + filename + '.');
    } catch (e) {
      say('The file could not be saved in this browser.');
    }
  }

  // ------------------------------------------------------ small local storage
  function idb() {
    return new Promise(function (resolve, reject) {
      try {
        var r = indexedDB.open('fun-run-bibs', 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
        r.onsuccess = function () { resolve(r.result); };
        r.onerror = function () { reject(r.error); };
      } catch (e) { reject(e); }
    });
  }
  async function kv(mode, key, value) {
    var db = await idb();
    return new Promise(function (resolve, reject) {
      var tx = db.transaction('kv', mode === 'get' ? 'readonly' : 'readwrite'), store = tx.objectStore('kv');
      var req = mode === 'get' ? store.get(key) : mode === 'set' ? store.put(value, key) : store.delete(key);
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }
  function localBatches(write) {
    try {
      if (write) { localStorage.setItem('frb.batches', JSON.stringify(write)); return write; }
      var v = JSON.parse(localStorage.getItem('frb.batches') || '[]');
      return Array.isArray(v) ? v : [];
    } catch (e) { return write || []; }
  }

  // ------------------------------------------------------------ reading files
  function readSheets(name, buf) {
    if (/\.csv$/i.test(name)) return [{ name: '', aoa: core.parseCsv(new TextDecoder('utf-8').decode(buf)) }];
    if (!window.XLSX) throw new core.BibError('Excel files cannot be read because a part of this page did not load. Reload, or save the sheet as CSV.');
    var wb;
    try { wb = window.XLSX.read(buf, { type: 'array' }); } catch (e) {
      throw new core.BibError('This file could not be read as an Excel workbook or CSV.');
    }
    var names = wb.SheetNames.slice();
    var active = wb.Workbook && wb.Workbook.Views && wb.Workbook.Views[0] && wb.Workbook.Views[0].activeTab;
    if (typeof active === 'number' && names[active]) names.unshift(names.splice(active, 1)[0]);
    return names.map(function (n) {
      return { name: n, aoa: window.XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }) };
    });
  }
  function parseWorkbook(name, buf) {
    var sheets = readSheets(name, buf), firstError = null;
    for (var i = 0; i < sheets.length; i++) {
      try {
        var p = core.parseSheet(sheets[i].aoa);
        p.sheetName = sheets[i].name;
        return p;
      } catch (e) { firstError = firstError || e; }
    }
    throw firstError || new core.BibError('This file has no sheets.');
  }

  function routeFiles(files) {
    var list = null, design = null;
    Array.prototype.forEach.call(files, function (f) {
      if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') design = design || f;
      else list = list || f;
    });
    if (design) loadDesign(design);
    if (list) loadList(list);
  }
  async function loadDesign(file) {
    if (!engine) return;
    await setTemplate(file.name, new Uint8Array(await file.arrayBuffer()), true);
  }

  async function loadList(file) {
    var box = $('listMessages');
    try {
      var parsed = parseWorkbook(file.name, await file.arrayBuffer());
      if (!parsed.entries.length) throw new core.BibError('No bibs were found in ' + file.name + '.');
      state.entries = parsed.entries;
      state.example = false;
      state.source = { file: file.name, sheet: parsed.sheetName, kind: parsed.kind };
      state.sheetStats = parsed;
      state.selected = 0;
      state.listError = null;
    } catch (e) {
      state.listError = e instanceof core.BibError ? e.message : 'This file could not be read.';
      box.replaceChildren(band('problem', [state.listError]));
      return;
    }
    invalidateBuild();
    recompute();
    renderRows();
    renderAll();
  }

  async function loadEarlier(files) {
    var added = [], failed = [];
    for (var i = 0; i < files.length; i++) {
      try {
        var parsed = parseWorkbook(files[i].name, await files[i].arrayBuffer());
        var map = new Map();
        parsed.entries.forEach(function (e) {
          var k = core.cleanName(e.name);
          if (!k) return;
          if (!map.has(k)) map.set(k, new Set());
          map.get(k).add(core.stripAllWs(e.order));
        });
        added.push({ file: files[i].name, map: map, count: parsed.entries.length });
      } catch (e) { failed.push(files[i].name); }
    }
    state.earlier = state.earlier.concat(added);
    state.earlierFailed = failed;
    recompute();
    refreshRows();
    renderList();
  }

  async function setTemplate(name, bytes, persist) {
    state.templateError = null;
    try {
      var info = await engine.inspectTemplate(bytes);
      state.template = { name: name, bytes: bytes, info: info };
      state.templateKept = false;
      if (persist) {
        try { await kv('set', 'design', { name: name, bytes: bytes }); state.templateKept = true; } catch (e) { /* storage is optional */ }
      } else state.templateKept = true;
    } catch (e) {
      state.template = null;
      state.templateError = e instanceof core.BibError ? e.message : 'This file could not be read as the bib design.';
    }
    invalidateBuild();
    renderAll();
  }
  async function restoreTemplate() {
    try {
      var saved = await kv('get', 'design');
      if (saved && saved.bytes && !state.template) await setTemplate(saved.name, new Uint8Array(saved.bytes), false);
    } catch (e) { /* nothing kept, or storage is off */ }
  }
  async function forgetTemplate() {
    state.template = null;
    state.templateError = null;
    try { await kv('del', 'design'); } catch (e) { /* ignore */ }
    invalidateBuild();
    renderAll();
  }

  // ------------------------------------------------------------------ derive
  function redBuild() { return state.red === 'paper' ? ['0', '1', '1', '0'] : undefined; }
  function isBlocked(r) { return r.issues.some(function (x) { return BLOCKING.indexOf(x) >= 0; }); }

  function recompute() {
    if (!engine) return;
    state.prep = engine.prepareRows(state.entries, state.start);
    state.dups = state.entries.map(function (e) {
      var key = core.cleanName(e.name), own = core.stripAllWs(e.order), others = [];
      state.earlier.forEach(function (b) {
        var set = b.map.get(key);
        if (set) set.forEach(function (o) { if (o !== own && others.indexOf(o) < 0) others.push(o); });
      });
      return others.length ? others : null;
    });
    if (state.selected >= state.entries.length) state.selected = Math.max(0, state.entries.length - 1);
  }

  function rowStatus(i) {
    var r = state.prep.rows[i], e = state.entries[i];
    if (!r) return { level: '', text: '' };
    var p = [];
    if (r.issues.indexOf('no_name') >= 0) p.push('No name');
    if (r.issues.indexOf('name_chars') >= 0) p.push('The bib typeface cannot draw ' + r.badName.join(' '));
    if (r.issues.indexOf('no_country') >= 0) p.push(e.noHyphen ? 'No country: the bib line has no hyphen' : 'No country');
    if (r.issues.indexOf('no_flag') >= 0) p.push('No heart flag for ' + core.squash(e.country) + ' yet');
    if (r.issues.indexOf('order_chars') >= 0) p.push('The number typeface cannot draw ' + r.badOrder.join(' '));
    if (p.length) return { level: 'problem', text: p.join('. ') };
    var prints = (r.name !== core.squash(e.name) ? r.name + ' \u00b7 ' : '') + r.country;
    var looks = [];
    if (r.issues.indexOf('no_order') >= 0) looks.push('No order number');
    if (state.dups[i]) looks.push('Printed before under ' + state.dups[i].join(', '));
    if (looks.length) return { level: 'look', text: looks.join('. ') + ' \u00b7 ' + prints };
    return { level: 'ok', text: prints };
  }

  function nextFree() {
    var list = state.batches.list;
    return list.length ? Math.max.apply(null, list.map(function (b) { return b.last; })) + 1 : null;
  }
  function overlaps() {
    if (state.start === null) return [];
    var first = state.start, last = state.start + state.entries.length - 1;
    var mine = state.build && state.build.logged;          // the batch just recorded is not a clash with itself
    return state.batches.list.filter(function (b) {
      return !(last < b.first || first > b.last) && !(mine && b.first === first && b.last === last);
    });
  }
  function blockers() {
    var out = [];
    if (!engine) return ['The builder has not started.'];
    if (!state.entries.length) out.push('The list is empty.');
    if (!state.template) out.push('Add the bib design in step 2.');
    else if (state.template.info.fontProblems.length) out.push('The design\u2019s typefaces do not match this page (see step 2).');
    if (state.start === null) out.push('Enter the first bib number in step 3.');
    return out;
  }

  // ------------------------------------------------------------------ render
  function showPageError(text) {
    $('pageErrorText').textContent = text;
    $('pageError').hidden = false;
  }

  function renderRows() {
    var frag = document.createDocumentFragment();
    rowRefs = [];
    state.entries.forEach(function (e, i) {
      var name = el('input', { type: 'text', id: 'name-' + i, value: e.name, 'aria-label': 'Bib name, row ' + (i + 1), autocomplete: 'off', spellcheck: 'false' });
      var country = el('input', { type: 'text', id: 'country-' + i, value: e.country, 'aria-label': 'Country, row ' + (i + 1), autocomplete: 'off', spellcheck: 'false' });
      name.addEventListener('input', function () { e.name = name.value; onEdit(); });
      country.addEventListener('input', function () { e.country = country.value; e.noHyphen = false; onEdit(); });
      name.addEventListener('focus', function () { select(i, false); });
      country.addEventListener('focus', function () { select(i, false); });
      var bib = el('td', { class: 'num' }), status = el('td', { class: 'status' });
      var tr = el('tr', {}, [bib, el('td', { class: 'num', text: core.squash(e.order) }), el('td', { class: 'name-cell' }, [name]), el('td', {}, [country]), status]);
      tr.addEventListener('click', function () { select(i, false); });
      rowRefs.push({ tr: tr, bib: bib, status: status });
      frag.append(tr);
    });
    $('rows').replaceChildren(frag);
    refreshRows();
  }

  function refreshRows() {
    rowRefs.forEach(function (ref, i) {
      var r = state.prep.rows[i], s = rowStatus(i);
      ref.bib.textContent = r && r.bib ? r.bib : '\u2014';
      ref.status.replaceChildren(s.level ? el('span', { class: 'dot ' + (s.level === 'ok' ? '' : s.level), 'aria-hidden': 'true' }) : '', s.text);
      ref.tr.classList.toggle('sel', i === state.selected);
    });
  }

  function countrySummary() {
    var counts = {};
    state.prep.rows.forEach(function (r) { if (r.country) counts[r.country] = (counts[r.country] || 0) + 1; });
    return Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).map(function (c) { return c + ' ' + counts[c]; });
  }

  function renderList() {
    var n = state.entries.length, line = $('listLine'), msgs = [];
    if (state.example) {
      line.replaceChildren(el('span', { class: 'tag', text: 'Example' }), el('span', { text: 'Six invented runners, so you can see how it works. Your file replaces them.' }));
    } else {
      var s = state.source, st = state.sheetStats.stats;
      var parts = [el('strong', { text: s.file })];
      if (s.sheet) parts.push(el('span', { text: 'sheet ' + s.sheet }));
      parts.push(el('span', { text: s.kind === 'export'
        ? 'kit order export: ' + plural(st.orders, 'order', 'orders') + ', ' + plural(n, 'bib', 'bibs')
        : 'cleaned list: ' + plural(n, 'bib', 'bibs') + ' from ' + plural(st.orders, 'order', 'orders') }));
      line.replaceChildren.apply(line, parts);
    }
    if (state.listError) msgs.push(band('problem', [state.listError]));
    var rows = state.prep.rows;
    var summary = countrySummary();
    if (summary.length) msgs.push(el('p', { class: 'small soft', text: 'Hearts: ' + summary.join(', ') + '.' }));

    var unknown = Object.keys(state.prep.unknown).filter(Boolean);
    if (unknown.length) {
      msgs.push(band('problem', [
        el('strong', { text: 'No heart flag yet for ' + listText(unknown.map(function (c) { return c + ' (' + plural(state.prep.unknown[c].length, 'bib', 'bibs') + ')'; })) + '.' }),
        el('span', { text: 'If it is a spelling slip, correct the country in the table. A new country needs its flag drawn and approved first: ask Claude to add it with the fun-run-bib skill.' }),
      ]));
    }
    var blank = (state.prep.unknown[''] || []).length;
    if (blank) msgs.push(band('problem', [plural(blank, 'bib has', 'bibs have') + ' no country. Type it in the table.']));
    var bad = rows.filter(function (r) { return r.issues.indexOf('no_name') >= 0 || r.issues.indexOf('name_chars') >= 0 || r.issues.indexOf('order_chars') >= 0; }).length;
    if (bad) msgs.push(band('problem', [plural(bad, 'bib has', 'bibs have') + ' a name or order number that cannot be printed. They are marked red in the table.']));

    if (!state.example && state.sheetStats && state.sheetStats.kind === 'export') {
      var st2 = state.sheetStats.stats;
      if (st2.qtyMismatches.length) {
        msgs.push(band('look', [
          el('strong', { text: 'Qty and the bib lines disagree on ' + plural(st2.qtyMismatches.length, 'order', 'orders') + '.' }),
          el('span', { text: listText(st2.qtyMismatches.map(function (m) { return m.order + ' has Qty ' + m.qty + ' and ' + plural(m.bibs, 'bib line', 'bib lines'); }), 5) + '.' }),
        ]));
      } else if (st2.qtyTotal !== null) {
        msgs.push(el('p', { class: 'small soft', text: 'Qty adds up to ' + st2.qtyTotal + ', the same as the number of bibs.' }));
      }
      var empty = state.sheetStats.notes.filter(function (x) { return x.kind === 'no_bib'; });
      if (empty.length) msgs.push(band('look', [plural(empty.length, 'order has', 'orders have') + ' no bib details: ' + listText(empty.map(function (x) { return x.order; })) + '.']));
    }
    var dupCount = state.dups.filter(Boolean).length;
    if (dupCount) msgs.push(band('look', [plural(dupCount, 'name was', 'names were') + ' already printed in an earlier batch under a different order number. Check before printing them again.']));

    if (state.prep.notes.length) {
      var items = state.prep.notes.map(function (x) {
        var e = state.entries[x.line - 2], who = e ? core.squash(e.order) + ': ' : '';
        return el('li', { text: who + (x.kind === 'name' ? 'name ' : 'country ') + JSON.stringify(x.from) + ' prints as ' + x.to });
      });
      msgs.push(el('details', {}, [el('summary', { text: plural(state.prep.notes.length, 'value is', 'values are') + ' tidied on the bib' }), el('ul', { class: 'list-plain small' }, items)]));
    }
    $('listMessages').replaceChildren.apply($('listMessages'), msgs);
    $('saveList').disabled = state.example || !n;

    var eline = $('earlierLine');
    if (state.earlier.length || (state.earlierFailed && state.earlierFailed.length)) {
      eline.hidden = false;
      eline.textContent = (state.earlier.length ? 'Comparing with ' + listText(state.earlier.map(function (b) { return b.file + ' (' + b.count + ')'; }), 4) + '.' : '')
        + (state.earlierFailed && state.earlierFailed.length ? ' Could not read ' + listText(state.earlierFailed, 4) + '.' : '');
    } else eline.hidden = true;

    $('calloutMain').textContent = plural(n, 'bib', 'bibs');
    $('calloutSub').textContent = state.example ? 'Example list'
      : state.start !== null && n ? state.start + ' to ' + (state.start + n - 1) : 'Number not set';
  }

  function renderDesign() {
    var msgs = [];
    if (state.templateError) msgs.push(band('problem', [state.templateError]));
    if (state.template) {
      var t = state.template, size = t.info.width.toFixed(3) + ' \u00d7 ' + t.info.height.toFixed(3) + ' pt';
      msgs.push(band('fine', [
        el('span', {}, [el('strong', { text: t.name }), ' \u00b7 ' + size + ' \u00b7 recognised as the bib design.']),
        el('span', { class: 'small', text: state.templateKept ? 'Kept in this browser, so you only add it once.' : 'Not kept: this browser does not allow storage here.' }),
        el('span', {}, [el('button', { class: 'btn quiet small', type: 'button', id: 'forgetDesign', onclick: forgetTemplate, text: 'Remove this design' })]),
      ]));
      if (t.info.fontProblems.length) {
        msgs.push(band('problem', [
          el('strong', { text: 'Stop: the typefaces do not match the design.' }),
          el('span', { text: 'The name and numbers would not look like the approved bib. ' + listText(t.info.fontProblems, 4) + '. Tell whoever looks after this page before building anything.' }),
        ]));
      }
      if (!t.info.sizeOk) msgs.push(band('look', ['The approved design is 552.756 \u00d7 297.638 pt and this page is ' + size + '. Check that this is the final file.']));
    }
    $('designMessages').replaceChildren.apply($('designMessages'), msgs);
  }

  function renderNumbers() {
    var n = state.entries.length, b = state.batches, msgs = [];
    $('rangeLine').textContent = state.start === null ? 'The number printed on the first bib of this batch.'
      : plural(n, 'bib', 'bibs') + ': ' + state.start + ' to ' + (state.start + n - 1);
    var free = nextFree(), over = overlaps();
    if (over.length) {
      msgs.push(band('problem', [
        el('strong', { text: state.start + ' to ' + (state.start + n - 1) + ' overlaps ' + listText(over.map(function (x) { return x.label + ' (' + x.first + ' to ' + x.last + ')'; })) + '.' }),
        el('span', { text: 'Bib numbers must never repeat across batches. Go ahead only if this is a reprint of the same bibs.' }),
      ]));
    }
    if (free !== null && state.start !== free && !(state.build && state.build.logged)) {
      var last = b.list.reduce(function (m, x) { return x.last > m.last ? x : m; }, b.list[0]);
      msgs.push(band('fine', [
        el('span', { text: last.label + ' ended at ' + last.last + ', so the next free number is ' + free + '.' }),
        el('span', {}, [el('button', { class: 'btn', type: 'button', id: 'useNext', text: 'Use ' + free, onclick: function () { setStart(free); $('startNumber').value = free; } })]),
      ]));
    }
    $('numberMessages').replaceChildren.apply($('numberMessages'), msgs);

    var kids = [];
    if (!b.ready) kids.push(el('p', { class: 'small soft', text: b.slow ? 'The shared record cannot be reached yet.' : 'Loading the record\u2026' }));
    else {
      if (b.slow) kids.push(el('p', { class: 'small soft', text: 'The shared record cannot be reached right now, so this may be out of date.' }));
      if (b.error) kids.push(band('look', ['The shared record stopped answering. Reload the page to see it again.']));
      if (!b.list.length) {
        kids.push(el('p', { class: 'small soft', text: 'Nothing recorded yet. After you build a batch in step 4, record its numbers and the next batch will start in the right place.' }));
      } else {
        var body = b.list.map(function (x) {
          var cells = [
            el('td', { text: x.label }), el('td', { class: 'num', text: x.first + ' to ' + x.last }),
            el('td', { class: 'num', text: plural(x.last - x.first + 1, 'bib', 'bibs') }), el('td', { class: 'soft', text: x.when || '' }),
          ];
          if (b.canWrite) {
            cells.push(el('td', {}, b.removing === x.id
              ? [el('button', { class: 'btn quiet small', type: 'button', text: 'Yes, remove ' + x.label, onclick: function () { removeBatch(x.id); } }),
                el('button', { class: 'btn quiet small', type: 'button', text: 'Keep', onclick: function () { b.removing = null; renderNumbers(); } })]
              : [el('button', { class: 'btn quiet small', type: 'button', text: 'Remove', 'aria-label': 'Remove ' + x.label, onclick: function () { b.removing = x.id; renderNumbers(); } })]));
          }
          return el('tr', {}, cells);
        });
        kids.push(el('div', { style: 'overflow-x:auto' }, [el('table', { class: 'log' }, [el('tbody', {}, body)])]));
      }
      kids.push(el('p', { class: 'small soft', text: b.shared ? 'Shared with everyone who can open this page.' : 'Kept in this browser only.' }));
    }
    $('logBox').replaceChildren.apply($('logBox'), kids);
  }

  function renderBuild() {
    var n = state.entries.length, bl = blockers(), msgs = [];
    var broken = state.prep.rows.filter(isBlocked).length;
    var all = bl.slice();
    if (broken) all.push(plural(broken, 'bib needs', 'bibs need') + ' fixing in the list (marked red).');
    if (all.length) msgs.push(band('todo', [el('strong', { text: 'Before you can build:' }), el('ul', { class: 'list-plain' }, all.map(function (t) { return el('li', { text: t }); }))]));
    else if (overlaps().length) msgs.push(band('look', ['These bib numbers overlap a batch already recorded. Build only if this is a reprint.']));
    if (state.example && !all.length) msgs.push(el('p', { class: 'small soft', text: 'This builds the example runners. Load your own list in step 1 for the real batch.' }));
    $('blockers').replaceChildren.apply($('blockers'), msgs);
    $('buildAll').textContent = n ? 'Build all ' + plural(n, 'bib', 'bibs') : 'Build all bibs';
    $('buildAll').disabled = state.busy || all.length > 0;
    var sel = state.prep.rows[state.selected];
    $('buildOne').disabled = state.busy || bl.length > 0 || !sel || isBlocked(sel);

    var res = state.build, box = $('result');
    box.hidden = !res;
    $('every').hidden = !res || !res.tiles.length;
    if (!res) return;
    $('resultTitle').textContent = res.kind === 'all'
      ? plural(res.rows.length, 'bib', 'bibs') + ' built: ' + res.rows[0].bib + ' to ' + res.rows[res.rows.length - 1].bib
      : 'Proof bib built: ' + res.rows[0].bib + ' ' + res.rows[0].name;
    $('checks').replaceChildren.apply($('checks'), res.checks.map(function (c) { return el('li', { class: c.level }, [el('span', { text: c.text })]); }));
    $('savePdf').textContent = 'Download ' + res.filename;
    $('tiles').replaceChildren.apply($('tiles'), res.tiles.map(function (t) {
      return el('figure', { class: 'tile' + (t.flagged ? ' flagged' : '') }, [el('img', { src: t.url, alt: 'Bib ' + t.label, loading: 'lazy' }), el('figcaption', { class: 'num', text: t.label })]);
    }));
    var canLog = res.kind === 'all' && !res.example && state.batches.ready && state.batches.canWrite;
    $('logThis').hidden = !canLog;
    if (canLog && !res.logged && !$('batchLabel').value) $('batchLabel').value = 'Batch ' + (state.batches.list.length + 1);
    $('logBatch').disabled = !!res.logged;
  }

  // ----------------------------------------------------------------- proof
  var proofTimer = null, proofSeq = 0;
  function scheduleProof() { clearTimeout(proofTimer); proofTimer = setTimeout(renderProof, 180); }

  function fitSketchName() {
    var t = $('skName');
    t.setAttribute('font-size', '104.4');
    try {
      var w = t.getComputedTextLength();
      if (w > 270) t.setAttribute('font-size', String(104.4 * 270 / w));
    } catch (e) { /* not laid out yet */ }
  }

  async function renderProof() {
    var seq = ++proofSeq;
    var r = state.prep.rows[state.selected], e = state.entries[state.selected];
    var canvas = $('proofCanvas'), sketch = $('sketch'), note = $('proofNote');
    $('prevBib').disabled = state.selected <= 0;
    $('nextBib').disabled = state.selected >= state.entries.length - 1;
    if (!r) { $('proofCaption').textContent = ''; return; }
    $('proofCaption').textContent = [r.bib || 'No number yet', r.order, r.name, r.country || core.squash(e.country) || 'no country'].filter(Boolean).join(' \u00b7 ');
    var showSketch = function (why) {
      $('skName').textContent = r.name || ' ';
      $('skOrder').textContent = r.order;
      $('skBib').textContent = r.bib || 'Bib no.';
      canvas.hidden = true;
      sketch.style.display = '';
      fitSketchName();
      note.textContent = why;
    };
    if (!state.template) return showSketch('A sketch of the layout. Add the bib design in step 2 to see the real bib.');
    if (isBlocked(r)) return showSketch('This bib cannot be drawn yet: ' + rowStatus(state.selected).text + '.');
    if (!window.pdfjsLib || !window.pdfjsWorker) return showSketch('A sketch of the layout. The preview part of this page did not load, so the real bib cannot be drawn here.');
    try {
      var bytes = await engine.build(state.template.bytes, [r], { red: redBuild() });
      if (seq !== proofSeq) return;
      var doc = await window.pdfjsLib.getDocument({ data: bytes, isEvalSupported: false }).promise;
      var page = await doc.getPage(1);
      var cssWidth = canvas.parentElement.clientWidth || 480;
      var scale = Math.min(4, cssWidth * (window.devicePixelRatio || 1) / (page.view[2] - page.view[0]));
      var vp = page.getViewport({ scale: scale });
      var off = document.createElement('canvas');
      off.width = Math.ceil(vp.width);
      off.height = Math.ceil(vp.height);
      await page.render({ canvasContext: off.getContext('2d'), viewport: vp }).promise;
      doc.destroy();
      if (seq !== proofSeq) return;
      canvas.width = off.width;
      canvas.height = off.height;
      canvas.getContext('2d').drawImage(off, 0, 0);
      canvas.hidden = false;
      sketch.style.display = 'none';
      note.textContent = 'Drawn from the file this bib will print from. Screen colours are approximate: the file carries the '
        + (state.red === 'paper' ? 'paper red, C0 M100 Y100 K0.' : 'fabric red, C4 M100 Y100 K11.');
    } catch (err) {
      if (seq !== proofSeq) return;
      showSketch(err instanceof core.BibError ? err.message : 'This bib could not be drawn here.');
    }
  }

  function select(i, scroll) {
    if (i < 0 || i >= state.entries.length || i === state.selected) return;
    state.selected = i;
    refreshRows();
    if (scroll && rowRefs[i]) rowRefs[i].tr.scrollIntoView({ block: 'nearest' });
    renderBuild();
    scheduleProof();
  }

  // ------------------------------------------------------------------- edits
  function invalidateBuild() {
    if (state.build) state.build.tiles.forEach(function (t) { URL.revokeObjectURL(t.url); });
    state.build = null;
    $('saveNote').textContent = '';
    $('logNote').textContent = '';
  }
  function renderAll() { renderList(); renderDesign(); renderNumbers(); renderBuild(); scheduleProof(); }
  function onEdit() {
    invalidateBuild();
    recompute();
    refreshRows();
    renderList();
    renderNumbers();
    renderBuild();
    scheduleProof();
  }
  function setStart(v) {
    state.start = v;
    invalidateBuild();
    recompute();
    refreshRows();
    renderList();
    renderNumbers();
    renderBuild();
    scheduleProof();
  }

  // ------------------------------------------------------------------- build
  function progress(text, value) {
    $('progressBox').hidden = text === null;
    if (text === null) return;
    $('progressText').textContent = text;
    $('progressBar').value = value;
  }

  async function drawChecks(outBytes, refBytes, rows) {
    var pdfjs = window.pdfjsLib, k = 150 / 72, k3 = 300 / 72;
    var outDoc = await pdfjs.getDocument({ data: outBytes.slice(), isEvalSupported: false }).promise;
    var refDoc = await pdfjs.getDocument({ data: refBytes.slice(), isEvalSupported: false }).promise;
    var refPage = await refDoc.getPage(1);
    var vp = refPage.getViewport({ scale: k });
    var W = Math.ceil(vp.width), H = Math.ceil(vp.height), pageH = refPage.view[3] - refPage.view[1];
    var canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    await refPage.render({ canvasContext: ctx, viewport: vp }).promise;
    var refPx = new Uint8ClampedArray(ctx.getImageData(0, 0, W, H).data);
    var zones = core.zoneMask(W, H, pageH, k);
    var hm = core.heartMask(state.template.info.heart, k3);
    var hc = document.createElement('canvas');
    hc.width = hm.w;
    hc.height = hm.h;
    var hctx = hc.getContext('2d', { willReadFrequently: true });
    var thumb = document.createElement('canvas');
    thumb.width = 560;
    thumb.height = Math.round(560 * H / W);
    var tctx = thumb.getContext('2d');
    var result = { pages: outDoc.numPages, outside: [], hearts: [], tiles: [] };
    for (var i = 0; i < Math.min(rows.length, outDoc.numPages); i++) {
      var page = await outDoc.getPage(i + 1);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      var diff = core.diffOutside(ctx.getImageData(0, 0, W, H).data, refPx, zones);
      if (diff) result.outside.push({ page: i + 1, pixels: diff, accented: /[^\x20-\x7e\u2019]/.test(rows[i].name) });
      tctx.drawImage(canvas, 0, 0, thumb.width, thumb.height);
      var hvp = page.getViewport({ scale: k3, offsetX: -core.HEART_CLIP.x * k3, offsetY: -(pageH - core.HEART_CLIP.top) * k3 });
      hctx.fillStyle = '#fff';
      hctx.fillRect(0, 0, hm.w, hm.h);
      await page.render({ canvasContext: hctx, viewport: hvp }).promise;
      var seen = core.heartCountry(hctx.getImageData(0, 0, hm.w, hm.h).data, hm, engine.palettes);
      if (seen.country !== rows[i].country) result.hearts.push({ page: i + 1, seen: seen.country, want: rows[i].country });
      var blob = await new Promise(function (res) { thumb.toBlob(res, 'image/jpeg', 0.85); });
      var r = rows[i];
      result.tiles.push({
        url: URL.createObjectURL(blob), flagged: !!diff || seen.country !== r.country,
        label: 'p' + (i + 1) + ' \u00b7 ' + [r.bib, r.order, r.name, r.country].filter(Boolean).join(' \u00b7 '),
      });
      page.cleanup();
      progress('Checking bib ' + (i + 1) + ' of ' + rows.length + '\u2026', 0.3 + 0.7 * (i + 1) / rows.length);
      await tick();
    }
    outDoc.destroy();
    refDoc.destroy();
    return result;
  }

  async function runBuild(kind) {
    if (state.busy) return;
    var rows = kind === 'all' ? state.prep.rows.slice() : [state.prep.rows[state.selected]];
    if (!rows.length || !rows[0] || !state.template || state.start === null) return;
    state.busy = true;
    invalidateBuild();
    renderBuild();
    progress('Building ' + plural(rows.length, 'bib', 'bibs') + '\u2026', 0.02);
    await tick();
    var red = redBuild(), checks = [], tiles = [];
    try {
      var bytes = await engine.build(state.template.bytes, rows, {
        red: red,
        onProgress: async function (done, total) { progress('Building bib ' + done + ' of ' + total + '\u2026', 0.3 * done / total); await tick(); },
      });
      var info = await engine.inspectOutput(bytes);
      checks.push(info.pages === rows.length
        ? { level: 'ok', text: plural(info.pages, 'page', 'pages') + ', one for each bib in the list.' }
        : { level: 'problem', text: info.pages + ' pages were written for ' + plural(rows.length, 'bib', 'bibs') + '.' });
      checks.push(info.liveFonts || info.transparency
        ? { level: 'problem', text: (info.liveFonts ? 'Live fonts are present. ' : '') + (info.transparency ? 'A transparency group is present.' : '') }
        : { level: 'ok', text: 'All text is outlines, so the printer needs no fonts. No transparency.' });
      if (window.pdfjsLib && window.pdfjsWorker) {
        var drawn = await drawChecks(bytes, await engine.referencePdf(state.template.bytes, red), rows);
        tiles = drawn.tiles;
        var plain = drawn.outside.filter(function (x) { return !x.accented; }), accented = drawn.outside.filter(function (x) { return x.accented; });
        var pages = function (list) { return listText(list.map(function (x) { return 'p' + x.page; }), 12); };
        if (!drawn.outside.length) checks.push({ level: 'ok', text: 'Outside the name, the heart and the corner numbers, every page is identical to the design.' });
        if (plain.length) checks.push({ level: 'problem', text: pages(plain) + ' differ from the design outside the name, heart and corner areas. Do not print before looking at them.' });
        if (accented.length) checks.push({ level: 'look', text: pages(accented) + ': an accent rises above the name area. Look at ' + (accented.length === 1 ? 'this bib' : 'these bibs') + ' before printing.' });
        if (!drawn.hearts.length) checks.push({ level: 'ok', text: rows.length === 1 ? 'The heart shows the colours of ' + rows[0].country + '.' : 'Every heart shows its country\u2019s colours (' + rows.length + ' of ' + rows.length + ').' });
        else checks.push({ level: 'problem', text: listText(drawn.hearts.map(function (x) { return 'p' + x.page + ' looks like ' + x.seen + ' but the list says ' + x.want; }), 8) + '.' });
      } else {
        checks.push({ level: 'look', text: 'The pages could not be drawn here, so the picture checks were skipped. Open the PDF and check every bib by eye.' });
      }
      var first = rows[0].bib, last = rows[rows.length - 1].bib, paper = state.red === 'paper' ? ' (paper red)' : '';
      state.build = {
        kind: kind, rows: rows, bytes: bytes, checks: checks, tiles: tiles, example: state.example, logged: false,
        filename: kind === 'all' ? 'FUN RUN 2026 BIBS ' + first + '-' + last + paper + '.pdf' : 'FUN RUN 2026 BIBS sample ' + first + paper + '.pdf',
      };
    } catch (e) {
      tiles.forEach(function (t) { URL.revokeObjectURL(t.url); });
      $('blockers').replaceChildren(band('problem', [e instanceof core.BibError ? e.message : 'The build stopped: ' + (e && e.message ? e.message : 'unknown error') + '.']));
      state.busy = false;
      progress(null);
      $('buildAll').disabled = false;
      return;
    }
    state.busy = false;
    progress(null);
    renderBuild();
    $('resultTitle').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // --------------------------------------------------------------- batch log
  function validBatch(x) {
    return x && Number.isFinite(x.first) && Number.isFinite(x.last) && x.last >= x.first && typeof x.label === 'string';
  }
  function sortBatches(list) { return list.filter(validBatch).sort(function (a, b) { return a.first - b.first; }); }

  async function initBatches() {
    var b = state.batches, db = await caps.db;
    if (!db) {
      b.shared = false;
      b.list = sortBatches(localBatches());
      b.ready = true;
      renderNumbers();
      renderBuild();
      return;
    }
    b.shared = true;
    var user = await caps.user, can = null;
    try { can = user ? await user.can('data.write') : null; } catch (e) { can = null; }
    b.canWrite = can !== false;
    var timer = setTimeout(function () { b.slow = true; renderNumbers(); }, 10000);
    try {
      b.col = db.collection('batches');
      b.col.onSnapshot(function (snap) {
        if (!snap.metadata || !snap.metadata.fromCache) { clearTimeout(timer); b.slow = false; }
        b.ready = true;
        b.list = sortBatches(snap.docs.map(function (d) { return Object.assign({}, d.data(), { id: d.id }); }));
        renderNumbers();
        renderBuild();
      }, function () {
        clearTimeout(timer);
        b.ready = true;
        b.error = true;
        renderNumbers();
      });
    } catch (e) {
      clearTimeout(timer);
      b.ready = true;
      b.error = true;
      renderNumbers();
    }
  }

  async function addBatch(entry) {
    var b = state.batches;
    if (b.shared) { await b.col.add(entry); return; }
    entry.id = 'b' + Date.now();
    b.list = sortBatches(localBatches(localBatches().concat([entry])));
    renderNumbers();
  }
  async function removeBatch(id) {
    var b = state.batches;
    b.removing = null;
    try {
      if (b.shared) await b.col.doc(id).delete();
      else b.list = sortBatches(localBatches(localBatches().filter(function (x) { return x.id !== id; })));
    } catch (e) {
      if (e && e.code === 'invalid_argument') b.canWrite = false;
    }
    renderNumbers();
    renderBuild();
  }

  async function logBuild() {
    var res = state.build;
    if (!res || res.kind !== 'all' || res.logged) return;
    var label = core.squash($('batchLabel').value) || 'Batch ' + (state.batches.list.length + 1);
    var first = Number(res.rows[0].bib), last = Number(res.rows[res.rows.length - 1].bib);
    $('logBatch').disabled = true;
    try {
      await addBatch({ label: label, first: first, last: last, count: res.rows.length, when: new Date().toISOString().slice(0, 10) });
      res.logged = true;
      renderNumbers();
      renderBuild();
      $('logNote').textContent = 'Recorded ' + label + ': ' + first + ' to ' + last + '. The next batch starts at ' + (last + 1) + '.';
    } catch (e) {
      $('logBatch').disabled = false;
      if (e && e.code === 'invalid_argument') { state.batches.canWrite = false; renderBuild(); }
      $('logNote').textContent = e && e.code === 'invalid_argument' ? 'You can see this record but not add to it. Ask the owner of the page for access.'
        : 'The numbers could not be recorded. Try again in a moment.';
    }
  }

  // -------------------------------------------------------------------- wire
  function wireDrop(zone, input, pickButton, handler) {
    pickButton.addEventListener('click', function () { input.click(); });
    input.addEventListener('change', function () { if (input.files.length) handler(input.files); input.value = ''; });
    ['dragenter', 'dragover'].forEach(function (t) { zone.addEventListener(t, function (e) { e.preventDefault(); zone.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (t) { zone.addEventListener(t, function (e) { e.preventDefault(); zone.classList.remove('over'); }); });
    zone.addEventListener('drop', function (e) { e.stopPropagation(); if (e.dataTransfer && e.dataTransfer.files.length) handler(e.dataTransfer.files); });
  }

  function wire() {
    wireDrop($('dropList'), $('fileList'), $('pickList'), routeFiles);
    wireDrop($('dropDesign'), $('fileDesign'), $('pickDesign'), routeFiles);
    $('pickEarlier').addEventListener('click', function () { $('fileEarlier').click(); });
    $('fileEarlier').addEventListener('change', function () {
      if ($('fileEarlier').files.length) loadEarlier(Array.prototype.slice.call($('fileEarlier').files));
      $('fileEarlier').value = '';
    });
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) {       // a file dropped anywhere else on the page still goes to the right step
      e.preventDefault();
      if (e.dataTransfer && e.dataTransfer.files.length) routeFiles(e.dataTransfer.files);
    });

    $('startNumber').addEventListener('input', function () {
      var raw = $('startNumber').value.trim(), v = Number(raw);
      setStart(raw !== '' && Number.isInteger(v) && v >= 1 && v < 1e9 ? v : null);
    });
    ['redFabric', 'redPaper'].forEach(function (id) {
      $(id).addEventListener('change', function () {
        if (!$(id).checked) return;
        state.red = $(id).value;
        invalidateBuild();
        renderBuild();
        scheduleProof();
      });
    });
    $('prevBib').addEventListener('click', function () { select(state.selected - 1, true); });
    $('nextBib').addEventListener('click', function () { select(state.selected + 1, true); });
    $('buildAll').addEventListener('click', function () { runBuild('all'); });
    $('buildOne').addEventListener('click', function () { runBuild('one'); });
    $('savePdf').addEventListener('click', function () {
      if (state.build) saveFile(state.build.filename, new Blob([state.build.bytes], { type: 'application/pdf' }), $('saveNote'));
    });
    $('logBatch').addEventListener('click', logBuild);
    $('saveList').addEventListener('click', function () {
      if (!window.XLSX || state.example) return;
      var rows = [['Order Number', 'Bib Name', 'Country']].concat(state.entries.map(function (e) {
        return [core.squash(e.order), String(e.name || '').trim(), String(e.country || '').trim()];
      }));
      var ws = window.XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = [0, 1, 2].map(function (c) {
        return { wch: Math.min(48, Math.max.apply(null, rows.map(function (r) { return String(r[c]).length; })) + 2) };
      });
      var wb = window.XLSX.utils.book_new();
      window.XLSX.utils.book_append_sheet(wb, ws, 'Bib list');
      var base = (state.source ? state.source.file : 'Fun Run').replace(/\.[^.]+$/, '');
      saveFile(base + ' - bib list.xlsx', new Blob([window.XLSX.write(wb, { bookType: 'xlsx', type: 'array' })]), $('listSaveNote'));
    });
    var resizeTimer = null;
    window.addEventListener('resize', function () { clearTimeout(resizeTimer); resizeTimer = setTimeout(scheduleProof, 250); });
  }

  async function boot() {
    wire();
    renderRows();
    var missing = [];
    if (!window.PDFLib) missing.push('the PDF writer');
    if (!window.pdfjsLib || !window.pdfjsWorker) missing.push('the preview');
    if (!window.XLSX) missing.push('the Excel reader');
    if (!core || !window.hbjs || !window.FRB_ASSETS) missing.push('the bib builder');
    if (missing.length) showPageError('Part of this page did not load: ' + missing.join(', ') + '. Check the connection and reload.');
    if (core && window.hbjs && window.FRB_ASSETS && window.PDFLib) {
      try {
        engine = await core.createEngine({ assets: window.FRB_ASSETS, PDFLib: window.PDFLib, hbjs: window.hbjs });
      } catch (e) {
        showPageError('The bib builder could not start in this browser. Try a current version of Chrome, Edge, Safari or Firefox.');
      }
    }
    recompute();
    refreshRows();
    renderAll();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { if (!state.template) scheduleProof(); });
    if (engine) restoreTemplate();
    initBatches();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
