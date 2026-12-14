/* Handover Sheet - the app: form, saved sheets, signature pad, PDF / print / share. */
(function () {
  'use strict';
  const L = window.HSLayout;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // ---------- storage (this browser only; falls back to memory where storage is blocked)
  const store = (() => {
    let ok = true; const mem = {};
    try { localStorage.setItem('hs.test', '1'); localStorage.removeItem('hs.test'); } catch (e) { ok = false; }
    return {
      persistent: ok,
      get(k, d) { try { const v = ok ? localStorage.getItem(k) : mem[k]; return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
      set(k, v) { const s = JSON.stringify(v); if (ok) localStorage.setItem(k, s); else mem[k] = s; }
    };
  })();

  const pad2 = (n) => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const clone = (o) => JSON.parse(JSON.stringify(o));

  let prefs = Object.assign({ paper: 'a4', deliveredBy: 'Ooredoo Maldives', me: null }, store.get('hs.prefs', {}));
  let sheets = store.get('hs.sheets', []).filter((s) => s && s.id);
  const savePrefs = () => { try { store.set('hs.prefs', prefs); } catch (e) { /* storage full: prefs are small, ignore */ } };

  function emptyRecv(t) { return { name: '', id: '', behalf: false, bName: '', bId: '', sig: null, date: t }; }
  function newSheet() {
    const t = today();
    return {
      id: uid(), created: Date.now(), updated: Date.now(), exported: null, paper: prefs.paper,
      date: t, remarks: '', items: [{ item: '', by: prefs.deliveredBy, date: t }],
      recv: emptyRecv(t),
      hand: { name: prefs.me ? prefs.me.name : '', desig: prefs.me ? prefs.me.desig : '', sig: null, date: t }
    };
  }
  function normalise(s) {   // fill gaps in sheets restored from older backups
    const t = s.date || '';
    s.items = (s.items && s.items.length ? s.items : [{ item: '', by: '', date: t }]).map((i) => Object.assign({ item: '', by: '', date: '' }, i));
    s.recv = Object.assign(emptyRecv(''), s.recv);
    s.hand = Object.assign({ name: '', desig: '', sig: null, date: '' }, s.hand);
    s.remarks = s.remarks || ''; s.paper = s.paper || 'a4';
    return s;
  }
  const isBlank = (s) => !s.remarks.trim() && !s.items.some((i) => i.item.trim()) && !s.recv.name.trim() && !s.recv.id.trim() &&
    !s.recv.bName.trim() && !s.recv.sig && !s.hand.sig;
  const title = (s) => s.items.map((i) => i.item.trim()).filter(Boolean).join(', ') || 'Untitled sheet';

  let cur = store.get('hs.current', null);
  cur = cur && cur.id ? normalise(cur) : newSheet();
  sheets = sheets.map(normalise);

  // ---------- saving
  let saveTimer = 0;
  function persist() {
    clearTimeout(saveTimer); saveTimer = 0;
    const i = sheets.findIndex((s) => s.id === cur.id);
    if (isBlank(cur)) { if (i >= 0) sheets.splice(i, 1); } else if (i < 0) sheets.unshift(cur); else sheets[i] = cur;
    try { store.set('hs.sheets', sheets); store.set('hs.current', cur); }
    catch (e) { toast('This browser’s storage is full. Delete some saved sheets.'); }
    $('#saved-count').textContent = sheets.length;
    fillLists();
  }
  function changed() {
    cur.updated = Date.now();
    clearTimeout(saveTimer); saveTimer = setTimeout(persist, 350);
    scheduleRender();
    updateStatus();
  }
  window.addEventListener('pagehide', () => { if (saveTimer) persist(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && saveTimer) persist(); });

  // ---------- fonts and measuring (the PDF library measures, so preview and PDF break lines alike)
  const FONT_FILES = [  // [file key, CSS family, CSS weight, PDF family, PDF style]
    ['Rubik-Regular', 'HS Rubik', '400', 'Rubik', 'normal'],
    ['Rubik-Bold', 'HS Rubik', '700', 'Rubik', 'bold'],
    ['Outfit-ExtraBold', 'HS Outfit', '800', 'Outfit', 'normal']
  ];
  function bytes(b64) { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  function loadFonts() {
    return Promise.all(FONT_FILES.map(([key, fam, weight]) => {
      const f = new FontFace(fam, bytes(window.HS_FONTS[key]).buffer, { weight: weight, style: 'normal' });
      document.fonts.add(f);
      return f.load();
    }));
  }
  function makeDoc(paper) {
    const doc = new window.jspdf.jsPDF({ unit: 'mm', format: paper === 'letter' ? 'letter' : 'a4', orientation: 'portrait', compress: true, putOnlyUsedFonts: true });
    FONT_FILES.forEach(([key, , , fam, style]) => { doc.addFileToVFS(key + '.ttf', window.HS_FONTS[key]); doc.addFont(key + '.ttf', fam, style); });
    return doc;
  }
  let mdoc = null;
  const widths = new Map();
  function measure(text, font, size) {
    const k = font + '|' + size + '|' + text;
    let w = widths.get(k);
    if (w === undefined) {
      const f = L.PDF_FONT[font];
      mdoc.setFont(f[0], f[1]); mdoc.setFontSize(size);
      w = mdoc.getTextWidth(text);
      widths.set(k, w);
    }
    return w;
  }

  // ---------- preview
  let frame = 0;
  function scheduleRender() { if (!frame) frame = requestAnimationFrame(() => { frame = 0; renderPreview(); }); }
  function renderPreview() {
    const res = L.layout(cur, measure);
    $('#pages').innerHTML = res.pages.map((p) => '<div class="page">' + L.toSVG(p, res.W, res.H) + '</div>').join('');
    $('#page-info').textContent = res.pages.length > 1 ? 'Preview · ' + res.pages.length + ' pages' : 'Preview';
  }

  // ---------- form
  function getPath(o, k) { return k.split('.').reduce((a, p) => (a == null ? a : a[p]), o); }
  function setPath(o, k, v) { const ps = k.split('.'); const last = ps.pop(); ps.reduce((a, p) => a[p], o)[last] = v; }

  function fillForm() {
    renderItems();
    $$('#form [data-k]').forEach((el) => {
      const v = getPath(cur, el.dataset.k);
      if (el.type === 'checkbox') el.checked = !!v; else el.value = v || '';
    });
    $('#remember-me').checked = !!prefs.me;
    renderSigs(); updateBehalf(); updateStatus(); paperButtons();
  }
  function renderItems() {
    const many = cur.items.length > 1;
    $('#items').innerHTML = cur.items.map((it, i) => `
      <div class="item">
        ${many ? `<div class="item-head"><span>Item ${i + 1}</span><button type="button" class="btn ghost small" data-remove="${i}" aria-label="Remove item ${i + 1}">Remove</button></div>` : ''}
        <div class="item-fields">
          <label class="field"><span>Item</span><input type="text" data-k="items.${i}.item" list="dl-items" placeholder="e.g. ATV-058E (White)"></label>
          <label class="field"><span>Delivered by</span><input type="text" data-k="items.${i}.by" list="dl-by"></label>
          <label class="field"><span>Received date</span><input type="date" data-k="items.${i}.date"></label>
        </div>
      </div>`).join('');
    $$('#items [data-k]').forEach((el) => { el.value = getPath(cur, el.dataset.k) || ''; });
    $('#items-count').textContent = many ? cur.items.length + ' items' : '';
  }
  function renderSigs() {
    ['recv', 'hand'].forEach((who) => {
      const s = cur[who].sig;
      $(`[data-sig="${who}"]`).innerHTML =
        `<button type="button" class="sig" data-sign="${who}" aria-label="${s ? 'Change the signature' : 'Add a signature'}">` +
        (s ? `<img alt="Signature" src="${s.src}">` : '<span class="sig-empty">Tap here to sign</span>') + '</button>' +
        `<div class="sig-row"><span>${s ? 'Tap the signature to sign again.' : 'Or leave it blank and sign the printed sheet.'}</span>` +
        (s ? `<button type="button" class="btn ghost small" data-unsign="${who}">Remove</button>` : '') + '</div>';
    });
  }
  function updateBehalf() { $('#behalf-fields').hidden = !cur.recv.behalf; }
  function updateStatus() {
    let t = store.persistent ? 'Saved on this device' : 'This browser is not keeping data: download the PDF before you close it';
    if (cur.exported) {
      const d = new Date(cur.exported);
      t += ' · PDF made ' + d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ', ' +
        d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    }
    $('#status').textContent = t;
  }
  function paperButtons() {
    $$('[data-paper]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.paper === cur.paper)));
    $('#print-size').textContent = '@page { size: ' + (cur.paper === 'letter' ? 'letter' : 'A4') + '; margin: 0; }';
  }
  function fillLists() {
    const uniq = (arr) => Array.from(new Set(arr.map((v) => (v || '').trim()).filter(Boolean))).slice(0, 40);
    const opts = (arr) => arr.map((v) => `<option value="${esc(v)}"></option>`).join('');
    $('#dl-remarks').innerHTML = opts(uniq(sheets.map((s) => s.remarks)));
    $('#dl-items').innerHTML = opts(uniq([].concat(...sheets.map((s) => s.items.map((i) => i.item)))));
    $('#dl-by').innerHTML = opts(uniq([prefs.deliveredBy].concat(...sheets.map((s) => s.items.map((i) => i.by)))));
  }

  const form = $('#form');
  form.addEventListener('submit', (e) => e.preventDefault());
  form.addEventListener('input', (e) => {
    const el = e.target, k = el.dataset.k;
    if (!k) return;
    const v = el.type === 'checkbox' ? el.checked : el.value;
    if (k === 'date') relinkDates(cur.date, v);
    setPath(cur, k, v);
    if (k === 'recv.behalf') updateBehalf();
    if (prefs.me && (k === 'hand.name' || k === 'hand.desig')) { prefs.me = { name: cur.hand.name, desig: cur.hand.desig }; savePrefs(); }
    changed();
  });
  form.addEventListener('change', (e) => {   // ID numbers are kept in capitals
    const el = e.target;
    if (el.classList.contains('upper') && el.value !== el.value.toUpperCase()) {
      el.value = el.value.toUpperCase(); setPath(cur, el.dataset.k, el.value); changed();
    }
  });
  // Dates that matched the sheet date follow it when it changes.
  function relinkDates(old, nw) {
    cur.items.forEach((it) => { if (it.date === old) it.date = nw; });
    ['recv', 'hand'].forEach((w) => { if (cur[w].date === old) cur[w].date = nw; });
    $$('#form input[type="date"]').forEach((el) => { if (el.dataset.k !== 'date') el.value = getPath(cur, el.dataset.k) || ''; });
  }
  form.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.remove != null) {
      cur.items.splice(+t.dataset.remove, 1); renderItems(); changed();
    } else if (t.dataset.sign) {
      openPad(t.dataset.sign);
    } else if (t.dataset.unsign) {
      cur[t.dataset.unsign].sig = null; renderSigs(); changed();
    }
  });
  $('#btn-add-item').addEventListener('click', () => {
    cur.items.push({ item: '', by: prefs.deliveredBy, date: cur.date });
    renderItems(); changed();
    const inputs = $$('#items input[type="text"]');
    inputs[inputs.length - 2].focus();
  });
  $('#remember-me').addEventListener('change', (e) => {
    prefs.me = e.target.checked ? { name: cur.hand.name, desig: cur.hand.desig } : null; savePrefs();
    toast(e.target.checked ? 'New sheets will start with your name and designation.' : 'New sheets will start blank.');
  });
  $$('[data-paper]').forEach((b) => b.addEventListener('click', () => {
    cur.paper = prefs.paper = b.dataset.paper; savePrefs(); paperButtons(); changed();
  }));
  $('#btn-toggle').addEventListener('click', () => {
    const m = $('#main'), v = m.dataset.view === 'edit' ? 'preview' : 'edit';
    m.dataset.view = v; $('#btn-toggle').textContent = v === 'edit' ? 'Preview' : 'Edit';
    window.scrollTo(0, 0);
  });

  // ---------- switching sheets
  function show(sheet, message) {
    if (saveTimer) persist();
    cur = sheet; persist(); fillForm(); renderPreview();
    window.scrollTo(0, 0);
    if (message) toast(message);
  }
  function duplicate(s) {
    const t = today(), c = clone(s);
    Object.assign(c, { id: uid(), created: Date.now(), updated: Date.now(), exported: null, date: t, recv: emptyRecv(t) });
    c.items.forEach((i) => { i.date = t; });
    c.hand.sig = null; c.hand.date = t;
    return c;
  }
  $('#btn-new').addEventListener('click', () => show(newSheet(), 'New sheet started.'));

  // ---------- saved sheets
  const dlgSaved = $('#dlg-saved');
  function renderSaved() {
    const q = $('#saved-search').value.trim().toLowerCase();
    const list = sheets.slice().sort((a, b) => b.updated - a.updated).filter((s) => !q ||
      [title(s), s.remarks, s.recv.name, s.recv.bName, s.hand.name].join(' ').toLowerCase().includes(q));
    $('#saved-list').innerHTML = list.length ? list.map((s) => `
      <li class="${s.id === cur.id ? 'current' : ''}">
        <button type="button" class="saved-open" data-open="${s.id}">
          <span class="saved-title"><b>${esc(title(s))}</b>${s.exported ? '<span class="tag">PDF</span>' : ''}</span>
          <span class="saved-sub">${esc([s.remarks, L.formatDate(s.date), s.recv.name].filter(Boolean).join(' · ') || 'No details yet')}</span>
        </button>
        <button type="button" class="btn ghost small" data-dup="${s.id}" aria-label="Duplicate ${esc(title(s))}">Duplicate</button>
        <button type="button" class="icon-btn" data-del="${s.id}" aria-label="Delete ${esc(title(s))}">&times;</button>
      </li>`).join('') : `<li class="empty-list">${q ? 'No sheets match your search.' : 'Sheets you fill in are saved here automatically.'}</li>`;
  }
  $('#btn-saved').addEventListener('click', () => { if (saveTimer) persist(); $('#saved-search').value = ''; renderSaved(); dlgSaved.showModal(); });
  $('#saved-search').addEventListener('input', renderSaved);
  $('#saved-new').addEventListener('click', () => { dlgSaved.close(); show(newSheet(), 'New sheet started.'); });
  $('#saved-list').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const find = (id) => sheets.find((s) => s.id === id);
    if (b.dataset.open) { dlgSaved.close(); show(find(b.dataset.open)); }
    else if (b.dataset.dup) { dlgSaved.close(); show(duplicate(find(b.dataset.dup)), 'Copied. The receiver’s details and both signatures are cleared.'); }
    else if (b.dataset.del) {
      const s = find(b.dataset.del);
      if (!(await ask('Delete this sheet?', `<p><b>${esc(title(s))}</b> will be removed from this device.</p>`, 'Delete', 'Cancel'))) return;
      sheets = sheets.filter((x) => x.id !== s.id);
      if (s.id === cur.id) { cur = sheets.slice().sort((a, b2) => b2.updated - a.updated)[0] || newSheet(); fillForm(); renderPreview(); }
      persist(); renderSaved();
      if (!dlgSaved.open) dlgSaved.showModal();
      toast('Sheet deleted.');
    }
  });

  // ---------- menu
  const dlgMenu = $('#dlg-menu');
  $('#btn-menu').addEventListener('click', () => { $('#m-by').value = prefs.deliveredBy; dlgMenu.showModal(); });
  $('#m-by').addEventListener('input', (e) => { prefs.deliveredBy = e.target.value; savePrefs(); });
  $('#m-dup').addEventListener('click', () => { dlgMenu.close(); show(duplicate(cur), 'Copied. The receiver’s details and both signatures are cleared.'); });
  $('#m-blank').addEventListener('click', () => {
    dlgMenu.close();
    const blank = normalise({ paper: cur.paper, date: '', remarks: '', items: [], recv: {}, hand: {} });
    blank.items = [];
    saveBlob(buildPDF(blank), 'Handover Sheet - blank form.pdf');
    toast('Blank form downloaded.');
  });
  $('#m-export').addEventListener('click', () => {
    if (saveTimer) persist();
    const blob = new Blob([JSON.stringify({ app: 'handover-sheet', version: 1, saved: new Date().toISOString(), sheets: sheets }, null, 1)], { type: 'application/json' });
    saveBlob(blob, 'Handover sheets backup ' + today() + '.json');
    toast(sheets.length + (sheets.length === 1 ? ' sheet' : ' sheets') + ' backed up.');
  });
  $('#m-import').addEventListener('click', () => $('#m-import-file').click());
  $('#m-import-file').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const incoming = (Array.isArray(data) ? data : data.sheets || []).filter((s) => s && s.id).map(normalise);
      let n = 0;
      incoming.forEach((s) => {
        const i = sheets.findIndex((x) => x.id === s.id);
        if (i < 0) { sheets.push(s); n++; } else if ((s.updated || 0) > (sheets[i].updated || 0)) { sheets[i] = s; n++; }
      });
      persist(); dlgMenu.close();
      toast(n ? n + (n === 1 ? ' sheet' : ' sheets') + ' restored.' : 'Nothing new in that backup.');
    } catch (err) { toast('That file is not a Handover Sheet backup.'); }
  });

  // ---------- dialogs: close buttons, backdrop clicks, a yes/no helper
  $$('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
  [dlgSaved, dlgMenu].forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));
  function ask(heading, html, yes, no) {
    const d = $('#dlg-confirm');
    $('#confirm-title').textContent = heading; $('#confirm-body').innerHTML = html;
    $('#confirm-yes').textContent = yes; $('#confirm-no').textContent = no;
    return new Promise((resolve) => {
      const done = (v) => { d.onclose = null; if (d.open) d.close(); resolve(v); };
      $('#confirm-yes').onclick = () => done(true);
      $('#confirm-no').onclick = () => done(false);
      d.onclose = () => resolve(false);
      d.showModal();
      $('#confirm-yes').focus();
    });
  }

  // ---------- signature pad
  const dlgSign = $('#dlg-sign'), cv = $('#sign-canvas'), ctx = cv.getContext('2d');
  const pad = { who: null, strokes: [], live: null, frame: 0 };
  const SIG_W = 1 / 240;   // pen width as a share of the pad width
  function openPad(who) {
    pad.who = who; pad.strokes = []; pad.live = null;
    $('#sign-title').textContent = who === 'recv' ? 'Signature of the person receiving' : 'Signature of the person handing over';
    dlgSign.showModal();
    requestAnimationFrame(sizePad);
  }
  function sizePad() {
    const r = cv.getBoundingClientRect(), dpr = Math.max(1, window.devicePixelRatio || 1);
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    drawPad();
  }
  window.addEventListener('resize', () => { if (dlgSign.open) sizePad(); });
  function strokePath(c, s, scale) {
    const lw = Math.max(1.5, scale * SIG_W);
    c.strokeStyle = '#000'; c.fillStyle = '#000'; c.lineWidth = lw; c.lineCap = 'round'; c.lineJoin = 'round';
    if (s.length === 1) { c.beginPath(); c.arc(s[0][0] * scale, s[0][1] * scale, lw / 2, 0, Math.PI * 2); c.fill(); return; }
    c.beginPath(); c.moveTo(s[0][0] * scale, s[0][1] * scale);
    for (let i = 1; i < s.length - 1; i++) {
      c.quadraticCurveTo(s[i][0] * scale, s[i][1] * scale, (s[i][0] + s[i + 1][0]) / 2 * scale, (s[i][1] + s[i + 1][1]) / 2 * scale);
    }
    const e = s[s.length - 1]; c.lineTo(e[0] * scale, e[1] * scale); c.stroke();
  }
  function drawPad() { ctx.clearRect(0, 0, cv.width, cv.height); pad.strokes.forEach((s) => strokePath(ctx, s, cv.width)); }
  function queuePad() { if (!pad.frame) pad.frame = requestAnimationFrame(() => { pad.frame = 0; drawPad(); }); }
  function padPoint(e) { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.width]; }
  cv.addEventListener('pointerdown', (e) => {
    e.preventDefault(); cv.setPointerCapture(e.pointerId);
    pad.live = [padPoint(e)]; pad.strokes.push(pad.live); queuePad();
  });
  cv.addEventListener('pointermove', (e) => {
    if (!pad.live) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    (evs.length ? evs : [e]).forEach((ev) => pad.live.push(padPoint(ev)));
    queuePad();
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((t) => cv.addEventListener(t, () => { pad.live = null; }));
  $('#sign-clear').addEventListener('click', () => { pad.strokes = []; drawPad(); });
  $('#sign-cancel').addEventListener('click', () => dlgSign.close());
  $('#sign-done').addEventListener('click', () => {
    cur[pad.who].sig = exportSignature();
    dlgSign.close(); renderSigs(); changed();
    if (cur[pad.who].sig) toast('Signature added.');
  });
  function exportSignature() {   // the ink only, trimmed, as a transparent PNG
    if (!pad.strokes.length) return null;
    const S = 1000, lw = Math.max(1.5, S * SIG_W), m = lw * 2;
    const pts = [].concat(...pad.strokes);
    const xs = pts.map((p) => p[0] * S), ys = pts.map((p) => p[1] * S);
    const x0 = Math.min(...xs) - m, y0 = Math.min(...ys) - m;
    const w = Math.ceil(Math.max(...xs) + m - x0), h = Math.ceil(Math.max(...ys) + m - y0);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.translate(-x0, -y0);
    pad.strokes.forEach((s) => strokePath(g, s, S));
    return { src: c.toDataURL('image/png'), w: w, h: h };
  }

  // ---------- PDF, print, share
  function buildPDF(sheet) {
    const doc = makeDoc(sheet.paper);
    L.toPDF(doc, L.layout(sheet, measure));
    doc.setProperties({ title: 'Handover Sheet' + (sheet.remarks ? ' - ' + sheet.remarks : ''), subject: title(sheet), creator: 'Handover Sheet app' });
    return doc.output('blob');
  }
  function fileName(s) {
    const first = (s.items.find((i) => i.item.trim()) || {}).item || 'Blank';
    return ('Handover Sheet - ' + first.trim() + (s.date ? ' - ' + s.date : '') + '.pdf').replace(/[\\/:*?"<>|]+/g, '-');
  }
  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  function missing(s) {
    const m = [];
    if (!s.date) m.push('Sheet date');
    if (!s.items.some((i) => i.item.trim())) m.push('Item');
    if (!s.recv.name.trim()) m.push('Name of the person receiving');
    if (!s.recv.id.trim()) m.push('Their ID No.');
    if (s.recv.behalf && !s.recv.bName.trim()) m.push('Who they are collecting for');
    if (!s.hand.name.trim()) m.push('Name of the person handing over');
    if (!s.hand.desig.trim()) m.push('Their designation');
    return m;
  }
  async function ready() {
    const m = missing(cur);
    if (!m.length) return true;
    return ask('Some details are empty', '<p>They will print as blank lines that can be filled in by hand:</p><ul>' +
      m.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>', 'Continue', 'Go back');
  }
  function markExported() { cur.exported = Date.now(); persist(); updateStatus(); }
  $('#btn-pdf').addEventListener('click', async () => {
    if (!(await ready())) return;
    saveBlob(buildPDF(cur), fileName(cur)); markExported(); toast('PDF downloaded.');
  });
  $('#btn-print').addEventListener('click', async () => {
    if (!(await ready())) return;
    const url = URL.createObjectURL(buildPDF(cur));
    markExported();
    if (matchMedia('(pointer: coarse)').matches) { window.open(url, '_blank'); return; }
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0';
    f.onload = () => {
      setTimeout(() => {
        try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { window.open(url, '_blank'); }
      }, 300);
      setTimeout(() => { f.remove(); URL.revokeObjectURL(url); }, 120000);
    };
    f.src = url; document.body.appendChild(f);
  });
  const probe = typeof File === 'function' ? new File(['%PDF'], 'x.pdf', { type: 'application/pdf' }) : null;
  if (probe && navigator.canShare && navigator.canShare({ files: [probe] })) $('#btn-share').hidden = false;
  $('#btn-share').addEventListener('click', async () => {
    if (!(await ready())) return;
    const file = new File([buildPDF(cur)], fileName(cur), { type: 'application/pdf' });
    try { await navigator.share({ files: [file], title: file.name }); markExported(); }
    catch (e) { if (e.name !== 'AbortError') { saveBlob(file, file.name); markExported(); toast('Sharing is not available here, so the PDF was downloaded.'); } }
  });

  // ---------- toast
  let toastTimer = 0;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
  }

  // ---------- start
  $('#top-logo').innerHTML = '<svg viewBox="0 0 ' + window.HS_LOGO.w + ' ' + window.HS_LOGO.h + '" aria-hidden="true">' +
    L.logoSVG(0, 0, window.HS_LOGO.w, '#ED1C24') + '</svg>';
  const printSize = document.createElement('style'); printSize.id = 'print-size'; document.head.appendChild(printSize);
  loadFonts().catch(() => null).then(() => {
    mdoc = makeDoc('a4');
    persist(); fillForm(); renderPreview();
    document.body.dataset.ready = '1';
  });
})();
