/* Print Colour Match: the page. The engine (reading and rewriting PDFs, matching colours) is core.js. */
(function () {
  'use strict';
  var core = window.PrintColourMatch;
  var $ = function (id) { return document.getElementById(id); };

  function el(tag, props, kids) {
    var e = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      var v = props[k];
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'bg') e.style.background = v;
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
    max = max || 4;
    var shown = items.slice(0, max).join(', ');
    return items.length > max ? shown + ' and ' + (items.length - max) + ' more' : shown;
  }
  function sizeText(b) { return b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; }
  var tick = function () { return new Promise(function (r) { setTimeout(r, 0); }); };
  var rgbCss = function (c) { return 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')'; };
  var BIG = 150 * 1048576;                       // above this the preview is skipped and the page warns about memory
  var MARKER = [100, 0, 100, 0];                 // loud stand-in colour used only to locate what changes

  var state = {
    mats: { list: [], shared: false, ready: false, canEdit: false, col: null, note: '', editing: false, busy: false, confirm: null, say: '' },
    materialId: null,
    files: [],                                   // { id, name, size, bytes, sample, status, scan, message, result }
    choice: {},                                  // colour key -> { brand, ticked } where the user changed the suggestion
    converting: false,
  };
  var engine = null, nextId = 1;

  // ------------------------------------------------------- viewer capabilities
  var inViewer = !!(window.claude && typeof window.claude.use === 'function');
  function capability(name) {
    if (!inViewer) return Promise.resolve(null);
    try { return window.claude.use(name).catch(function () { return null; }); } catch (e) { return Promise.resolve(null); }
  }
  var caps = { downloads: capability('downloads'), db: capability('db'), user: capability('user') };

  async function saveFile(filename, blob, noteEl) {
    var say = function (t) { if (noteEl) noteEl.textContent = t; };
    var downloads = await caps.downloads;
    if (downloads) {
      try {
        await downloads.save({ filename: filename, data: blob });
        say('Saved ' + filename + '.');
      } catch (e) {
        var code = e && e.code;
        if (code === 'declined') say('Not saved: the download was cancelled.');
        else if (code === 'rate_limited') say('Another download prompt is open or was just used. Answer it, wait a moment, then try again.');
        else if (code === 'host_unavailable') say('This app cannot save files. Open the page in a browser or on a computer.');
        else if (code === 'too_large') say('This file is too large to save from this app. Open the page in a browser on a computer.');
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

  // ------------------------------------------------------- materials
  function cleanMaterial(id, d) {
    if (!d || typeof d.name !== 'string' || !d.name.trim()) return null;
    var overrides = {};
    Object.keys(d.overrides && typeof d.overrides === 'object' ? d.overrides : {}).forEach(function (k) {
      if (core.BRAND[k] && core.validCmyk(d.overrides[k])) overrides[k] = d.overrides[k].slice();
    });
    return { id: id, name: d.name.trim().slice(0, 40), order: typeof d.order === 'number' && isFinite(d.order) ? d.order : 999, overrides: overrides };
  }
  function sortMaterials(list) {
    return list.slice().sort(function (a, b) { return a.order - b.order || a.name.localeCompare(b.name); });
  }
  function material() {
    var m = state.mats.list;
    return m.filter(function (x) { return x.id === state.materialId; })[0] || m[0] || null;
  }
  function remember(id) { try { localStorage.setItem('pcm.material', id); } catch (e) { /* private window: not kept */ } }
  function recalled() { try { return localStorage.getItem('pcm.material'); } catch (e) { return null; } }

  function useBuiltIn(note) {
    var m = state.mats;
    m.list = sortMaterials(core.DEFAULT_MATERIALS.map(function (x) { return cleanMaterial(x.id, x); }));
    m.note = note;
    m.ready = true;
  }
  function materialsChanged() {
    var ids = state.mats.list.map(function (x) { return x.id; });
    if (ids.indexOf(state.materialId) < 0) state.materialId = ids.indexOf(recalled()) >= 0 ? recalled() : ids[0] || null;
    dropResults();
    renderAll();
  }

  async function initMaterials() {
    var m = state.mats, db = await caps.db;
    if (!db) {
      useBuiltIn(inViewer ? 'The shared material list is not available in this view, so the built-in Paper and Fabric are shown.' : '');
      materialsChanged();
      return;
    }
    m.shared = true;
    var user = await caps.user;
    try { m.canEdit = user ? !!(await user.canEdit()) : false; } catch (e) { m.canEdit = false; }
    var timer = setTimeout(function () {
      if (m.ready) return;
      useBuiltIn('The shared material list cannot be reached yet, so the built-in Paper and Fabric are shown. It will update by itself.');
      materialsChanged();
    }, 10000);
    var fail = function () {
      clearTimeout(timer);
      m.canEdit = false;
      useBuiltIn('The shared material list could not be loaded, so the built-in Paper and Fabric are shown.');
      materialsChanged();
    };
    try {
      m.col = db.collection('materials');
      m.col.onSnapshot(function (snap) {
        if (!snap.metadata || !snap.metadata.fromCache) clearTimeout(timer);
        var list = snap.docs.map(function (d) { return cleanMaterial(d.id, d.data()); }).filter(Boolean);
        if (list.length) { m.list = sortMaterials(list); m.note = ''; m.empty = false; m.ready = true; }
        else {
          useBuiltIn(m.canEdit ? 'The shared list is empty, so the built-in Paper and Fabric are shown. Add a material to start the shared list.'
            : 'The shared list is empty, so the built-in Paper and Fabric are shown.');
          m.empty = true;
        }
        materialsChanged();
      }, fail);
    } catch (e) { fail(); }
  }

  /** Write one material (whole document) and report what happened in the edit bar. */
  async function writeMaterial(work, done) {
    var m = state.mats;
    if (m.busy) return;
    m.busy = true; m.say = 'Saving.';
    renderMaterials(); renderChart();
    try {
      await work();
      m.say = done;
    } catch (e) {
      if (e && e.code === 'invalid_argument') { m.canEdit = false; m.editing = false; m.say = ''; m.note = 'You can see this list but not change it. Ask the owner of the page for edit access.'; }
      else if (e && e.code === 'quota_exceeded') m.say = 'Not saved: the list is full. Delete a material first.';
      else m.say = 'Not saved. Try again in a moment.';
    }
    m.busy = false;
    renderMaterials(); renderChart();
  }
  var body = function (x) { return { name: x.name, order: x.order, overrides: x.overrides }; };

  function renderHero() {
    var m = material();
    $('hero').hidden = !m;
    if (!m) return;
    $('heroTop').textContent = 'Red on ' + m.name;
    $('heroCode').textContent = core.cmykLabel(core.codeFor(m, 'red').cmyk);
  }

  function renderMaterials() {
    var m = state.mats, box = $('materials'), cur = material();
    renderHero();
    if (!m.ready) return;
    box.replaceChildren.apply(box, m.list.map(function (x) {
      return el('button', { class: 'btn' + (cur && x.id === cur.id ? ' on' : ''), type: 'button', id: 'mat-' + x.id, 'aria-pressed': cur && x.id === cur.id ? 'true' : 'false',
        text: x.name, onclick: function () { if (state.converting) return; state.materialId = x.id; remember(x.id); m.confirm = null; m.say = ''; dropResults(); renderAll(); } });
    }));
    $('matNote').hidden = !m.note;
    $('matNote').textContent = m.note;
    var canEdit = m.shared && m.canEdit;
    $('editToggle').hidden = !canEdit;
    $('editToggle').textContent = m.editing ? 'Done editing' : 'Edit materials and codes';
    var bar = $('matEdit');
    bar.hidden = !(canEdit && m.editing);
    if (bar.hidden) return;

    var kids = [];
    if (cur && !m.empty) {
      var nameIn = el('input', { type: 'text', id: 'matName', value: cur.name, maxlength: 40, 'aria-label': 'Material name' });
      kids.push(el('div', { class: 'row' }, [
        el('label', { for: 'matName', text: 'Selected material' }), nameIn,
        el('button', { class: 'btn slim', type: 'button', disabled: m.busy, text: 'Rename', onclick: function () {
          var name = nameIn.value.trim().slice(0, 40);
          if (!name || name === cur.name) return;
          writeMaterial(function () { return m.col.doc(cur.id).set(body(Object.assign({}, cur, { name: name }))); }, 'Renamed to ' + name + '.');
        } }),
        m.confirm === cur.id
          ? el('span', { class: 'row' }, [
            el('strong', { text: 'Delete ' + cur.name + ' for everyone?' }),
            el('button', { class: 'btn slim', type: 'button', disabled: m.busy, text: 'Yes, delete', onclick: function () {
              m.confirm = null;
              writeMaterial(function () { return m.col.doc(cur.id).delete(); }, 'Deleted ' + cur.name + '.');
            } }),
            el('button', { class: 'btn slim', type: 'button', text: 'Keep it', onclick: function () { m.confirm = null; renderMaterials(); } })])
          : el('button', { class: 'btn slim', type: 'button', disabled: m.busy || m.list.length < 2, text: 'Delete material', onclick: function () { m.confirm = cur.id; renderMaterials(); } }),
      ]));
    }
    var addIn = el('input', { type: 'text', id: 'matAdd', maxlength: 40, placeholder: 'Vinyl sticker', 'aria-label': 'New material name' });
    kids.push(el('div', { class: 'row' }, [
      el('label', { for: 'matAdd', text: 'New material' }), addIn,
      el('button', { class: 'btn slim', type: 'button', disabled: m.busy, text: 'Add material', onclick: function () {
        var name = addIn.value.trim().slice(0, 40);
        if (!name) return;
        var order = m.empty ? 1 : m.list.reduce(function (a, x) { return Math.max(a, x.order); }, 0) + 1;
        writeMaterial(function () { return m.col.add({ name: name, order: order, overrides: {} }); }, 'Added ' + name + '. It starts with the guideline builds.');
      } }),
    ]));
    kids.push(el('p', { class: 'small', role: 'status', text: m.say || 'Changes are saved for everyone who opens this page. Set a colour’s code on its swatch below.' }));
    bar.replaceChildren.apply(bar, kids);
  }

  // ------------------------------------------------------- the swatch chart
  function copyCode(text, btn) {
    var done = function (ok) { btn.textContent = ok ? 'Copied' : 'Select and copy: ' + text; setTimeout(function () { btn.textContent = 'Copy'; }, ok ? 1400 : 6000); };
    try { navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); }); } catch (e) { done(false); }
  }

  function renderChart() {
    var box = $('chart'), m = state.mats, cur = material();
    if (!cur) { box.replaceChildren(el('p', { class: 'soft', text: 'The codes appear here once the material list has loaded.' })); return; }
    var editing = m.shared && m.canEdit && m.editing && !m.empty;
    box.replaceChildren.apply(box, core.PALETTE.map(function (c) {
      var code = core.codeFor(cur, c.id), label = core.cmykLabel(code.cmyk);
      var kids = [
        el('div', { class: 'chip' + (c.id === 'white' ? ' edge' : ''), bg: c.hex }),
        el('div', { class: 'tile-name' }, [el('h3', { text: c.name }), c.pantone && c.name.indexOf(c.pantone) < 0 ? el('span', { class: 'small soft', text: (/^\d/.test(c.pantone) ? 'Pantone ' : '') + c.pantone }) : null]),
        el('div', { class: 'code', id: 'code-' + c.id, text: label }),
      ];
      var copy = el('button', { class: 'btn quiet small', type: 'button', text: 'Copy', 'aria-label': 'Copy the code of ' + c.name, onclick: function () { copyCode(label, copy); } });
      kids.push(el('div', { class: 'row' }, [
        el('span', { class: 'tag' + (code.source === 'material' ? '' : ' plain'), text: code.source === 'material' ? cur.name + ' build' : 'Guideline build' }), copy]));
      kids.push(el('div', { class: 'small soft', text: 'Screen ' + c.hex }));
      if (editing) {
        var inputs = ['C', 'M', 'Y', 'K'].map(function (ch, k) {
          return el('input', { type: 'number', min: 0, max: 100, step: 'any', inputmode: 'decimal', id: 'in-' + c.id + '-' + ch, value: code.cmyk[k] });
        });
        kids.push(el('div', { class: 'cmyk-edit' }, inputs.map(function (inp, k) { return el('label', {}, ['CMYK'[k], inp]); })));
        kids.push(el('div', { class: 'row' }, [
          el('button', { class: 'btn slim', type: 'button', disabled: m.busy, text: 'Save code', onclick: function () {
            var v = inputs.map(function (i) { return Math.round(parseFloat(i.value) * 10) / 10; });
            if (!core.validCmyk(v)) { m.say = 'Each value of ' + c.name + ' must be a number from 0 to 100.'; renderMaterials(); return; }
            var o = Object.assign({}, cur.overrides); o[c.id] = v;
            writeMaterial(function () { return m.col.doc(cur.id).set(body(Object.assign({}, cur, { overrides: o }))); },
              c.name + ' on ' + cur.name + ' is now ' + core.cmykLabel(v) + '.');
          } }),
          code.source === 'material' ? el('button', { class: 'btn quiet small', type: 'button', disabled: m.busy, text: 'Use guideline', onclick: function () {
            var o = Object.assign({}, cur.overrides); delete o[c.id];
            writeMaterial(function () { return m.col.doc(cur.id).set(body(Object.assign({}, cur, { overrides: o }))); },
              c.name + ' on ' + cur.name + ' is back to the guideline build.');
          } }) : null,
        ]));
      }
      return el('div', { class: 'tile' }, kids);
    }));
  }

  // ------------------------------------------------------- files
  var NOTES = {
    images: function (n) { return plural(n, 'image', 'images') + ': pixels are not changed, so check photos and placed artwork separately.'; },
    gradients: function (n) { return plural(n, 'gradient', 'gradients') + ' left as ' + (n === 1 ? 'it is.' : 'they are.'); },
    pattern_fills: function (n) { return plural(n, 'pattern fill', 'pattern fills') + ' left as ' + (n === 1 ? 'it is.' : 'they are.'); },
    type3: function () { return 'Text set in a drawn (Type 3) font is not checked.'; },
    annotations: function (n) { return plural(n, 'comment or form field', 'comments or form fields') + ' not checked.'; },
    rgb_group: function () { return 'Transparency in this file is blended in RGB, so the final CMYK numbers can shift where objects are transparent.'; },
    default_space: function () { return 'This file routes plain CMYK through a colour profile (DefaultCMYK), so a printer’s system may still alter the numbers.'; },
    hidden_layers: function () { return 'There are hidden layers. Colours on them are converted too.'; },
    illustrator: function () { return 'Saved from Illustrator with its editing data. The converted file opens as a plain PDF, not as a layered Illustrator document.'; },
    initial_colour: function (n) { return plural(n, 'object is', 'objects are') + ' painted right after an ink is selected, with no colour value. Print systems paint these at 100%; some screen viewers show them differently.'; },
  };

  function fileNotes(f) {
    var out = [], s = f.scan;
    Object.keys(NOTES).forEach(function (k) { if (s.notes[k]) out.push(NOTES[k](s.notes[k])); });
    if (s.spotImages.length) out.push('An image is coloured with the spot ink ' + listText(s.spotImages) + '. It is not converted.');
    var mixes = s.colours.filter(function (c) { return !c.convertible; });
    if (mixes.length) out.push(plural(mixes.length, 'colour is', 'colours are') + ' built in a way this tool does not convert (' + listText(mixes.map(function (c) { return c.label; }), 2) + ').');
    if (f.size > BIG) out.push('This is a very large file. The browser may run short of memory; the preview is skipped.');
    return out;
  }

  function showPageError(text) {
    $('pageError').hidden = !text;
    $('pageError').firstElementChild.textContent = text || '';
  }

  async function pageCountByViewer(bytes) {
    if (!window.pdfjsLib || !window.pdfjsWorker) return null;
    try {
      var doc = await window.pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
      var n = doc.numPages;
      doc.destroy();
      return n;
    } catch (e) { return null; }
  }

  async function addFiles(fileList) {
    if (state.converting) return;
    var picked = Array.prototype.slice.call(fileList);
    var pdfs = picked.filter(function (f) { return /\.pdf$/i.test(f.name) || f.type === 'application/pdf'; });
    showPageError(pdfs.length < picked.length ? 'Only PDF files can be converted. ' + plural(picked.length - pdfs.length, 'file was', 'files were') + ' skipped.' : '');
    if (!pdfs.length) return;
    state.files = state.files.filter(function (f) { return !f.sample; });
    dropResults();
    for (var i = 0; i < pdfs.length; i++) {
      var entry = { id: nextId++, name: pdfs[i].name, size: pdfs[i].size, status: 'reading' };
      state.files.push(entry);
      renderConvert();
      try { entry.bytes = new Uint8Array(await pdfs[i].arrayBuffer()); } catch (e) { entry.status = 'error'; entry.message = 'This file could not be read from your computer.'; continue; }
      await scanFile(entry);
    }
    renderConvert();
  }

  async function scanFile(entry) {
    await tick();
    try {
      entry.scan = await engine.scan(entry.bytes);
      if (entry.scan.refusal) { entry.status = 'refused'; entry.message = 'Left alone: ' + entry.scan.refusal.message + '.'; }
      else {
        var seen = entry.size > BIG ? null : await pageCountByViewer(entry.bytes);
        if (seen !== null && seen !== entry.scan.pageCount) { entry.status = 'refused'; entry.message = 'Left alone: this file reads as ' + entry.scan.pageCount + ' pages one way and ' + seen + ' another, so it may be damaged.'; }
        else entry.status = 'ready';
      }
    } catch (e) {
      entry.status = 'error';
      entry.message = e instanceof core.PcmError ? e.message : 'This file could not be read.';
    }
    renderConvert();
  }

  function removeFile(id) {
    if (state.converting) return;
    state.files = state.files.filter(function (f) { return f.id !== id; });
    dropResults();
    renderConvert();
  }

  function renderFiles() {
    var box = $('files');
    box.replaceChildren.apply(box, state.files.map(function (f) {
      var line = [el('strong', { text: f.name }), f.sample ? el('span', { class: 'tag', text: 'Sample file' }) : null];
      if (f.status === 'reading') line.push(el('span', { class: 'soft', text: 'Reading.' }));
      else if (f.scan) line.push(el('span', { class: 'soft num', text: plural(f.scan.pageCount, 'page', 'pages') + ', ' + sizeText(f.size) }));
      line.push(el('button', { class: 'btn quiet small', type: 'button', text: 'Remove', 'aria-label': 'Remove ' + f.name, onclick: function () { removeFile(f.id); } }));
      var kids = [el('div', { class: 'file-line' }, line)];
      if (f.message) kids.push(band('problem', [f.message]));
      if (f.status === 'ready') {
        var notes = fileNotes(f);
        if (notes.length) kids.push(el('details', {}, [el('summary', { class: 'small', text: 'What will not change in this file (' + notes.length + ')' }),
          el('ul', { class: 'list-plain small' }, notes.map(function (t) { return el('li', { text: t }); }))]));
      }
      return el('div', { class: 'file' }, kids);
    }));
  }

  // ------------------------------------------------------- review
  var readyFiles = function () { return state.files.filter(function (f) { return f.status === 'ready'; }); };

  /** Every colour of the files that can be converted, merged by colour, with the suggestion and the user's choice. */
  function rows() {
    var cur = material(), merged = {}, order = [];
    if (!cur) return [];
    readyFiles().forEach(function (f) {
      f.scan.colours.forEach(function (c) {
        var r = merged[c.key];
        if (!r) { r = merged[c.key] = { colour: c, fills: 0, strokes: 0, files: [], overprint: false }; order.push(c.key); }
        r.fills += c.paints.fill; r.strokes += c.paints.stroke; r.overprint = r.overprint || c.overprint;
        if (r.files.indexOf(f.name) < 0) r.files.push(f.name);
      });
    });
    var list = order.map(function (k) { return merged[k]; });
    var cls = core.classify(list.map(function (r) { return r.colour; }), state.mats.list, cur.id);
    list.forEach(function (r, i) {
      var c = cls[i], ch = state.choice[r.colour.key];
      r.status = c.status; r.locked = c.locked; r.suggested = c.brand;
      r.brand = ch && !c.locked ? ch.brand : c.brand;
      r.ticked = !c.locked && c.status !== 'ok' && !!r.brand && (ch ? ch.ticked : c.ticked);
      r.target = r.brand ? core.codeFor(cur, r.brand) : null;
      // already exactly the target as plain CMYK: nothing to write
      var v = r.colour.values;
      r.same = !!(r.target && r.colour.kind === 'cmyk' && !r.colour.managed && v.every(function (x, k) { return Math.abs(x * 100 - r.target.cmyk[k]) < 0.05; }));
      if (r.same) r.ticked = false;
    });
    return list;
  }

  function decisionsFor(f, list) {
    var by = {}, out = {};
    list.forEach(function (r) { by[r.colour.key] = r; });
    f.scan.colours.forEach(function (c) { var r = by[c.key]; if (r && r.ticked && r.target) out[c.key] = r.target.cmyk; });
    return out;
  }

  function why(r) {
    var c = r.colour;
    if (r.locked) return r.status === 'locked' ? 'A technical ink (cut line, white, varnish and the like). It is never changed.' : 'Built in a way this tool does not convert.';
    if (r.status === 'ok' || r.same) return 'Already the code for this material.';
    if (r.status === 'retag') return 'The numbers are right, but the colour is colour-managed. It is rewritten as plain CMYK so the printer reads exactly these numbers.';
    if (c.kind === 'spot' && r.status === 'change') return 'A spot ink of the brand. It becomes CMYK; tints keep their strength.';
    if (c.kind === 'rgb' && r.suggested === 'black') return 'RGB black. Tick it only if this black should be the brand’s four-colour black.';
    if (c.kind === 'rgb' && r.status === 'change') return 'The screen (RGB) value of this brand colour.';
    if (r.status === 'change') return r.suggested === 'black' ? 'A black build of the brand. Black is only changed if you tick it.' : 'A known build of this brand colour, for another material.';
    if (r.status === 'near') return 'Very close to this brand colour and to no other.';
    if (r.status === 'maybe') return 'Close to this brand colour, but not close enough to be sure. Your call.';
    return '';
  }

  function reviewTable(list, heading, note, open) {
    if (!list.length) return null;
    var cur = material();
    var trs = list.map(function (r) {
      var c = r.colour, n = state.rowIds[c.key];
      var used = [r.fills ? plural(r.fills, 'fill', 'fills') : null, r.strokes ? plural(r.strokes, 'outline', 'outlines') : null].filter(Boolean).join(', ')
        + (readyFiles().length > 1 ? ' in ' + plural(r.files.length, 'file', 'files') : '');
      var fixed = r.locked || r.status === 'ok';
      var tickBox = fixed ? null : el('input', { type: 'checkbox', id: 'tick-' + n, checked: r.ticked, disabled: !r.brand || r.same || state.converting,
        'aria-label': 'Change ' + c.label, onchange: function (e) { choose(c.key, r.brand, e.target.checked, 'tick-' + n); } });
      var select = fixed ? null : el('select', { id: 'brand-' + n, 'aria-label': 'Brand colour for ' + c.label, disabled: state.converting,
        onchange: function (e) { choose(c.key, e.target.value || null, !!e.target.value, 'brand-' + n); } },
      [el('option', { value: '', text: 'Leave as it is', selected: !r.brand })].concat(core.PALETTE.map(function (p) {
        return el('option', { value: p.id, text: p.name + (p.pantone && p.name.indexOf(p.pantone) < 0 && /^\d/.test(p.pantone) ? ' (Pantone ' + p.pantone + ')' : ''), selected: r.brand === p.id });
      })));
      var to;
      if (r.locked) to = el('span', { class: 'soft', text: 'Not changed' });
      else if (!r.target) to = el('span', { class: 'soft', text: 'Not changed' });
      else to = el('div', { class: 'pair' }, [el('span', { class: 'dab', bg: core.BRAND[r.brand].hex }),
        el('div', {}, [el('strong', { class: 'num', text: core.cmykLabel(r.target.cmyk) }),
          el('span', { class: 'small soft', text: r.status === 'ok' || r.same ? 'No change needed' : r.ticked ? (r.target.source === 'material' ? cur.name + ' build' : 'Guideline build') : 'Not ticked: stays as it is' })])]);
      var flags = [];
      if (r.overprint && r.ticked && (c.kind !== 'cmyk' || c.managed)) flags.push(el('span', { class: 'small', text: 'Overprint is switched on where this is painted. As CMYK it can overprint differently: check in Acrobat’s Output Preview.' }));
      return el('tr', {}, [
        el('td', { class: 'tick' }, [tickBox]),
        el('td', { class: 'found' }, [el('div', { class: 'pair' }, [el('span', { class: 'dab', bg: rgbCss(c.display) }),
          el('div', {}, [el('strong', { class: 'num', text: c.label }), el('span', { class: 'small soft num', text: used })])])]),
        el('td', { class: 'pick' }, [select, el('div', { class: 'small soft' }, [why(r)].concat(flags.length ? [el('br'), flags[0]] : []))]),
        el('td', { class: 'to' }, [to]),
      ]);
    });
    var table = el('div', { class: 'table-wrap' }, [el('table', {}, [
      el('thead', {}, [el('tr', {}, [el('th', { scope: 'col' }, [el('span', { class: 'small', text: 'Change' })]), el('th', { scope: 'col', text: 'Found in the files' }),
        el('th', { scope: 'col', text: 'Brand colour' }), el('th', { scope: 'col', text: 'Code on ' + cur.name })])]),
      el('tbody', {}, trs)])]);
    var head = [el('h3', { text: heading + ' (' + list.length + ')' }), note ? el('p', { class: 'small soft', text: note }) : null];
    if (open === undefined) return el('div', { class: 'stack' }, head.concat([table]));
    return el('details', { open: open, id: 'others', ontoggle: function (e) { state.othersOpen = e.target.open; } },
      [el('summary', { text: heading + ' (' + list.length + ')' }), el('div', { class: 'stack' }, [note ? el('p', { class: 'small soft', text: note }) : null, table])]);
  }

  function choose(key, brand, ticked, focusId) {
    state.choice[key] = { brand: brand, ticked: !!brand && ticked };
    dropResults();
    renderConvert();
    var f = focusId && $(focusId);
    if (f) f.focus();
  }

  function renderReview() {
    var box = $('review'), list = rows();
    state.rowIds = state.rowIds || {};
    list.forEach(function (r) { if (!state.rowIds[r.colour.key]) state.rowIds[r.colour.key] = Object.keys(state.rowIds).length + 1; });
    state.rows = list;
    if (!readyFiles().length || !material()) { box.replaceChildren(); return; }
    var pick = function (fn) { return list.filter(fn); };
    var change = pick(function (r) { return !r.same && (r.status === 'change' || r.status === 'retag' || r.status === 'near') && r.suggested !== 'black'; });
    var maybe = pick(function (r) { return !r.same && (r.status === 'maybe' || ((r.status === 'change') && r.suggested === 'black')); });
    var fine = pick(function (r) { return r.status === 'ok' || r.same; });
    var other = pick(function (r) { return !r.same && (r.status === 'other' || r.locked); });
    var kids = [
      reviewTable(change, 'Brand colours to change', 'Ticked colours get the code of the chosen material. Untick anything that is not meant to be the brand colour.'),
      reviewTable(maybe, 'Close to a brand colour', 'Not ticked. Tick one only if it is meant to be that brand colour.'),
      reviewTable(fine, 'Already right', ''),
      reviewTable(other, 'Other colours', 'Left as they are. Pick a brand colour for one if it should be changed.', !!state.othersOpen),
    ];
    if (!change.length && !maybe.length && !fine.length) kids.unshift(band('todo', ['No Ooredoo brand colour was recognised in ' + (readyFiles().length > 1 ? 'these files' : 'this file') + '. Open Other colours to pick one by hand.']));
    box.replaceChildren.apply(box, kids.filter(Boolean));
  }

  // ------------------------------------------------------- convert
  function dropResults() {
    state.files.forEach(function (f) { f.result = null; });
  }
  function safeName(s) { return s.replace(/[^A-Za-z0-9 _.-]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/ /g, '-') || 'material'; }
  function outName(f) { return f.name.replace(/\.pdf$/i, '') + '_' + safeName(material().name) + '.pdf'; }

  function renderGo() {
    var ready = readyFiles(), list = state.rows || [];
    $('go').hidden = !ready.length || !material();
    if ($('go').hidden) return;
    var ticked = list.filter(function (r) { return r.ticked; }).length;
    var btn = $('convert');
    btn.disabled = state.converting || !ticked;
    btn.textContent = state.converting ? 'Converting' : 'Convert ' + plural(ready.length, 'file', 'files') + ' for ' + material().name;
    if (!state.converting) $('goNote').textContent = ticked ? plural(ticked, 'colour', 'colours') + ' ticked.' : 'Nothing is ticked, so there is nothing to change.';
  }

  async function convertAll() {
    if (state.converting) return;
    var ready = readyFiles(), list = state.rows || [], cur = material();
    if (!ready.length || !cur) return;
    state.converting = true;
    dropResults();
    renderConvert();
    $('bar').hidden = false;
    for (var i = 0; i < ready.length; i++) {
      var f = ready[i];
      $('bar').value = i / ready.length;
      $('goNote').textContent = 'Converting ' + f.name + ' (' + (i + 1) + ' of ' + ready.length + ').';
      await tick();
      var dec = decisionsFor(f, list), res = { decisions: dec, material: cur.name };
      try {
        if (!Object.keys(dec).length) res.nothing = true;
        else {
          var r = await engine.convert(f.bytes, dec, { before: f.scan });
          if (!r.bytes) res.nothing = true;
          else {
            await tick();
            var v = await engine.verify(r);
            if (!v.ok) res.error = 'The converted file did not pass its own check, so it was thrown away (' + v.problems[0] + ').';
            else { res.blob = new Blob([r.bytes], { type: 'application/pdf' }); res.bytes = r.bytes; res.report = r.report; res.changed = r.changed; }
          }
        }
      } catch (e) {
        res.error = e instanceof core.PcmError ? e.message : 'This file could not be converted.';
      }
      f.result = res;
      renderResults();
    }
    $('bar').hidden = true;
    state.converting = false;
    $('goNote').textContent = '';
    renderConvert();
    var first = ready.filter(function (x) { return x.result && x.result.blob; })[0];
    if (first) openMap(first);
  }

  async function downloadZip(note) {
    var done = readyFiles().filter(function (f) { return f.result && f.result.bytes; });
    if (!done.length || !window.fflate) return;
    var entries = {}, used = {};
    done.forEach(function (f) {
      var name = outName(f);
      while (used[name.toLowerCase()]) name = name.replace(/\.pdf$/i, '') + '-2.pdf';
      used[name.toLowerCase()] = true;
      entries[name] = [f.result.bytes, { level: 0 }];
    });
    note.textContent = 'Packing.';
    await tick();
    var zip = window.fflate.zipSync(entries);
    await saveFile('print-colour-match_' + safeName(material().name) + '.zip', new Blob([zip], { type: 'application/zip' }), note);
  }

  function renderResults() {
    var box = $('results'), cur = material();
    var withResult = state.files.filter(function (f) { return f.result; });
    if (!withResult.length) { box.replaceChildren(); return; }
    var done = withResult.filter(function (f) { return f.result.blob; });
    var kids = [el('h3', { text: 'Converted files' })];
    if (done.length > 1 && window.fflate) {
      var zn = el('span', { class: 'small', role: 'status' });
      kids.push(el('div', { class: 'row' }, [el('button', { class: 'btn', type: 'button', id: 'zip', text: 'Download all ' + done.length + ' as one .zip', onclick: function () { downloadZip(zn); } }), zn]));
    }
    withResult.forEach(function (f) {
      var r = f.result, parts = [el('div', { class: 'file-line' }, [el('strong', { text: r.blob ? outName(f) : f.name })])];
      if (r.error) parts.push(band('problem', [r.error]));
      else if (r.nothing) parts.push(band('todo', ['Nothing to change: none of the ticked colours is in this file.']));
      else {
        var lines = [el('strong', { text: plural(r.changed, 'colour setting', 'colour settings') + ' changed to the ' + r.material + ' codes.' }),
          el('span', { text: 'Checked by reading the new file back: every other colour is painted exactly as often as before.' })];
        var extra = [];
        if (r.report.spotsRemoved.length) extra.push('Spot ' + (r.report.spotsRemoved.length === 1 ? 'ink' : 'inks') + ' no longer in the file: ' + listText(r.report.spotsRemoved) + '.');
        if (r.report.illustratorRemoved) extra.push('Illustrator’s private copy of the artwork was removed, so the new colours are what opens. The file is now a plain PDF.');
        extra.push('Saved as PDF ' + r.report.version + ', like the original. If your printer needs certified PDF/X, run preflight again.');
        parts.push(band('fine', lines.concat([el('ul', { class: 'list-plain small' }, extra.map(function (t) { return el('li', { text: t }); }))])));
        var note = el('span', { class: 'small', role: 'status' });
        parts.push(el('div', { class: 'row' }, [
          el('button', { class: 'btn', type: 'button', id: 'dl-' + f.id, text: 'Download', 'aria-label': 'Download ' + outName(f), onclick: function () { saveFile(outName(f), r.blob, note); } }),
          f.size > BIG ? null : el('button', { class: 'btn quiet', type: 'button', id: 'map-' + f.id, text: r.mapOpen ? 'Hide what changes' : 'Show what changes',
            onclick: function () { if (r.mapOpen) { r.mapOpen = false; renderResults(); } else openMap(f); } }),
          note]));
        if (r.mapOpen) parts.push(mapBox(f));
      }
      kids.push(el('div', { class: 'result', id: 'result-' + f.id }, parts));
    });
    box.replaceChildren.apply(box, kids);
  }

  // ------------------------------------------------------- "what changes" map
  async function renderPage(bytes, pageNo) {
    var doc = await window.pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
    try {
      var page = await doc.getPage(pageNo), base = page.getViewport({ scale: 1 });
      var scale = Math.min(3, Math.sqrt(1.4e6 / (base.width * base.height)));
      var vp = page.getViewport({ scale: scale });
      var cv = el('canvas', { width: Math.max(1, Math.round(vp.width)), height: Math.max(1, Math.round(vp.height)) });
      var cx = cv.getContext('2d', { willReadFrequently: true });
      cx.fillStyle = '#fff';
      cx.fillRect(0, 0, cv.width, cv.height);
      await page.render({ canvasContext: cx, viewport: vp }).promise;
      return cx.getImageData(0, 0, cv.width, cv.height);
    } finally { doc.destroy(); }
  }

  function mapBox(f) {
    var r = f.result, m = r.map || {};
    var cv = el('canvas', { id: 'canvas-' + f.id, width: 4, height: 4, role: 'img', 'aria-label': 'Page ' + (r.mapPage || 1) + ' of ' + f.name + ' with the changing areas in full colour' });
    if (m.image) { cv.width = m.image.width; cv.height = m.image.height; cv.getContext('2d').putImageData(m.image, 0, 0); }
    var pages = f.scan.pageCount, p = r.mapPage || 1;
    var nav = pages > 1 ? el('div', { class: 'row small' }, [
      el('button', { class: 'btn slim', type: 'button', disabled: p <= 1 || m.busy, text: 'Previous page', onclick: function () { openMap(f, p - 1); } }),
      el('span', { class: 'num', text: 'Page ' + p + ' of ' + pages }),
      el('button', { class: 'btn slim', type: 'button', disabled: p >= pages || m.busy, text: 'Next page', onclick: function () { openMap(f, p + 1); } })]) : null;
    return el('figure', { class: 'map' }, [cv, nav, el('figcaption', { class: 'small', id: 'mapNote-' + f.id, text: m.text || 'Drawing the page.' })]);
  }

  async function openMap(f, pageNo) {
    var r = f.result;
    if (!r || !r.blob) return;
    r.mapOpen = true;
    r.mapPage = pageNo || r.mapPage || 1;
    var mine = r.mapSeq = (r.mapSeq || 0) + 1;
    r.map = { busy: true, text: 'Drawing the page.' };
    renderResults();
    var fail = function (t) { if (r.mapSeq === mine) { r.map = { text: t }; renderResults(); } };
    if (!window.pdfjsLib || !window.pdfjsWorker) return fail('The preview part of this page did not load, so the changes cannot be drawn here. The file itself is fine.');
    try {
      if (!r.marker) {
        var dec = {};
        Object.keys(r.decisions).forEach(function (k) { dec[k] = MARKER; });
        r.marker = (await engine.convert(f.bytes, dec, { before: f.scan, hygiene: false })).bytes;
      }
      var a = await renderPage(f.bytes, r.mapPage), b = await renderPage(r.marker, r.mapPage);
      if (r.mapSeq !== mine) return;
      if (a.width !== b.width || a.height !== b.height) return fail('The preview could not be compared for this page.');
      var d = a.data, e = b.data, hit = 0;
      for (var i = 0; i < d.length; i += 4) {
        var diff = Math.max(Math.abs(d[i] - e[i]), Math.abs(d[i + 1] - e[i + 1]), Math.abs(d[i + 2] - e[i + 2]));
        if (diff > 28) hit++;
        else { d[i] = 255 - (255 - d[i]) * 0.16; d[i + 1] = 255 - (255 - d[i + 1]) * 0.16; d[i + 2] = 255 - (255 - d[i + 2]) * 0.16; }   // fade what stays
      }
      var share = hit / (d.length / 4);
      r.map = { image: a, text: hit ? 'Areas in full colour get new codes (' + (share < 0.001 ? 'under 0.1' : (share * 100).toFixed(1)) + '% of this page). Everything faded stays exactly as it is. The colour shift itself is usually too small to see on a screen.'
        : 'Nothing visible changes on this page. The changed objects may be on another page, hidden, or too small to draw here.' };
      renderResults();
    } catch (err) { fail('This page could not be drawn here. The converted file itself passed its check.'); }
  }

  // ------------------------------------------------------- wiring
  function renderConvert() { renderFiles(); renderReview(); renderGo(); renderResults(); }
  function renderAll() { renderMaterials(); renderChart(); renderConvert(); }

  function wireDrop(zone, input, pickButton, handler) {
    pickButton.addEventListener('click', function () { input.click(); });
    input.addEventListener('change', function () { if (input.files.length) handler(input.files); input.value = ''; });
    ['dragenter', 'dragover'].forEach(function (t) { zone.addEventListener(t, function (e) { e.preventDefault(); zone.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (t) { zone.addEventListener(t, function (e) { e.preventDefault(); zone.classList.remove('over'); }); });
    zone.addEventListener('drop', function (e) { e.stopPropagation(); if (e.dataTransfer && e.dataTransfer.files.length) handler(e.dataTransfer.files); });
  }

  function b64ToBytes(s) {
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function boot() {
    if (!core || !window.PDFLib) {
      showPageError('Part of this page did not load, so PDFs cannot be converted right now. Reload the page; the print codes above still work.');
      $('drop').hidden = true;
    } else engine = core.createEngine({ PDFLib: window.PDFLib });
    wireDrop($('drop'), $('file'), $('pick'), addFiles);
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); if (engine && e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });
    $('convert').addEventListener('click', convertAll);
    $('editToggle').addEventListener('click', function () { var m = state.mats; m.editing = !m.editing; m.confirm = null; m.say = ''; renderMaterials(); renderChart(); });
    if (!core) return;
    initMaterials();
    if (engine && window.PCM_SAMPLE) {
      var bytes = b64ToBytes(window.PCM_SAMPLE.b64);
      var entry = { id: nextId++, name: window.PCM_SAMPLE.name, size: bytes.length, bytes: bytes, sample: true, status: 'reading' };
      state.files.push(entry);
      scanFile(entry);
    }
  }

  boot();
})();
