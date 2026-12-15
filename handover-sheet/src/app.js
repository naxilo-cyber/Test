/* Handover Sheet - the app: form, saved sheets, signature pad, PDF / print / share. */
(function () {
  'use strict';
  const L = window.HSLayout;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /* ---------- where sheets are kept
     Opened as a file: this browser's localStorage (memory only where the browser blocks it).
     Opened from its claude.ai link: the viewer's own private area of the artifact's database
     (data/users/<id>/profile, and one document per sheet under .../profile/sheets), which nobody else can read. */
  const IN_CLAUDE = !!(window.claude && typeof window.claude.use === 'function');
  const local = (() => {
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
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const DEFAULT_PREFS = { paper: 'a4', deliveredBy: 'Ooredoo Maldives', me: null };
  function cleanPrefs(p) {
    p = p || {};
    const me = p.me && typeof p.me === 'object' ? { name: String(p.me.name || ''), desig: String(p.me.desig || '') } : null;
    return { paper: p.paper === 'letter' ? 'letter' : 'a4', deliveredBy: typeof p.deliveredBy === 'string' ? p.deliveredBy : DEFAULT_PREFS.deliveredBy, me: me };
  }
  let prefs = cleanPrefs(null);
  let sheets = [];
  let mode = IN_CLAUDE ? 'connecting' : 'local';     // 'connecting' -> 'db', or 'local'
  let touched = false;                               // the viewer has changed something this visit
  let prefsTouched = false;                          // ... or their settings
  const remote = { profile: null, col: null, loaded: false, pending: 0, error: '' };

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
  const SIG_DATA = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
  const SAFE_ID = /^[A-Za-z0-9_~:@+-][A-Za-z0-9_.~:@+-]{0,99}$/;
  function cleanSig(g) { return g && typeof g.src === 'string' && SIG_DATA.test(g.src) && +g.w > 0 && +g.h > 0 ? { src: g.src, w: +g.w, h: +g.h } : null; }
  function normalise(s) {   // a sheet from storage or a backup file: keep only the fields and types the app knows
    const str = (v) => (typeof v === 'string' ? v : '');
    const r = s.recv || {}, h = s.hand || {};
    return {
      id: SAFE_ID.test(String(s.id)) ? String(s.id) : uid(), created: +s.created || Date.now(), updated: +s.updated || Date.now(),
      exported: +s.exported || null, paper: s.paper === 'letter' ? 'letter' : 'a4', date: str(s.date), remarks: str(s.remarks),
      items: (Array.isArray(s.items) && s.items.length ? s.items : [{}]).map((i) => ({ item: str(i && i.item), by: str(i && i.by), date: str(i && i.date) })),
      recv: { name: str(r.name), id: str(r.id), behalf: !!r.behalf, bName: str(r.bName), bId: str(r.bId), sig: cleanSig(r.sig), date: str(r.date) },
      hand: { name: str(h.name), desig: str(h.desig), sig: cleanSig(h.sig), date: str(h.date) }
    };
  }
  const isBlank = (s) => !s.remarks.trim() && !s.items.some((i) => i.item.trim()) && !s.recv.name.trim() && !s.recv.id.trim() &&
    !s.recv.bName.trim() && !s.recv.sig && !s.hand.sig;
  const title = (s) => s.items.map((i) => i.item.trim()).filter(Boolean).join(', ') || 'Untitled sheet';

  function loadLocal() {   // -> the sheet that was open last time, if any
    prefs = cleanPrefs(local.get('hs.prefs', null));
    sheets = (local.get('hs.sheets', []) || []).filter((s) => s && s.id).map(normalise);
    const c = local.get('hs.current', null);
    return c && c.id ? normalise(c) : null;
  }
  let cur = (mode === 'local' && loadLocal()) || newSheet();

  // ---------- saving
  let saveTimer = 0;
  function persist() {
    clearTimeout(saveTimer); saveTimer = 0;
    const i = sheets.findIndex((s) => s.id === cur.id), blank = isBlank(cur);
    if (blank) { if (i >= 0) { sheets.splice(i, 1); dropSheet(cur.id); } } else if (i < 0) sheets.unshift(cur); else sheets[i] = cur;
    if (mode === 'local') {
      try { local.set('hs.sheets', sheets); local.set('hs.current', cur); local.set('hs.prefs', prefs); }
      catch (e) { toast('This browser’s storage is full. Delete some saved sheets.'); }
    } else if (mode === 'db') {
      const id = cur.id;
      if (!blank) dbWrite('s:' + id, () => remote.col.doc(id), cur);
      if (remote.loaded) dbWrite('profile', () => remote.profile, { prefs: prefs, currentId: id });   // never before it was read
    }
    $('#saved-count').textContent = sheets.length;
    fillLists(); updateStatus();
  }
  function dropSheet(id) { if (mode === 'db') dbWrite('s:' + id, () => remote.col.doc(id), null); }
  function savePrefs() { prefsTouched = true; clearTimeout(saveTimer); saveTimer = setTimeout(persist, 350); }
  function changed() {
    touched = true;
    cur.updated = Date.now();
    clearTimeout(saveTimer); saveTimer = setTimeout(persist, 350);
    scheduleRender();
    updateStatus();
  }
  window.addEventListener('pagehide', () => { if (saveTimer) persist(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && saveTimer) persist(); });

  // One write at a time per document, only when its content changed; the latest content wins.
  const written = new Map(), queues = new Map();
  function dbWrite(key, ref, body) {
    const json = body == null ? null : JSON.stringify(body);
    if (written.get(key) === json) return;
    let q = queues.get(key);
    if (!q) queues.set(key, (q = { busy: false, next: undefined }));
    q.next = json;
    if (!q.busy) pump(key, ref, q);
  }
  async function pump(key, ref, q) {
    q.busy = true; remote.pending++; updateStatus();
    while (q.next !== undefined) {
      const json = q.next; q.next = undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          if (json === null) await ref().delete(); else await ref().set(JSON.parse(json));
          written.set(key, json); remote.error = '';
          break;
        } catch (e) {
          const code = e && e.code;
          if (code === 'unavailable' && attempt === 0) { await sleep(600 + Math.random() * 900); continue; }
          remote.error = code === 'quota_exceeded' ? 'Not saved: your saved sheets are full. Delete some old ones.'
            : code === 'invalid_argument' ? 'Not saved: this link does not let you save sheets. Download the PDF to keep it.'
              : 'Not saved: saving is not working right now. Download the PDF to keep a copy.';
          break;
        }
      }
    }
    q.busy = false; remote.pending--; updateStatus();
  }

  // On claude.ai: open the viewer's private storage and bring in their saved sheets.
  async function connect() {
    const use = (name) => Promise.resolve(window.claude.use(name)).catch(() => null);
    const [db, user] = await Promise.all([use('db'), use('user')]);
    const id = user ? await Promise.resolve(user.id()).catch(() => null) : null;
    if (!db || !id) {   // signed out, or no private storage in this view: fall back to the browser's own storage
      mode = 'local';
      const mine = prefs, last = loadLocal();
      if (prefsTouched) prefs = mine;
      if (!touched) { cur = last || newSheet(); fillForm(); renderPreview(); }
      persist();
      return;
    }
    remote.profile = db.doc('data/users/' + id + '/profile');
    remote.col = remote.profile.collection('sheets');
    mode = 'db';
    persist();   // keeps anything typed while connecting
    for (let attempt = 1; attempt <= 3 && !remote.loaded; attempt++) {
      try {
        const timeout = new Promise((_, no) => setTimeout(() => no({ code: 'timeout' }), 10000));
        const [p, list] = await Promise.race([Promise.all([remote.profile.get(), remote.col.get()]), timeout]);
        const meta = p.exists ? clone(p.data()) : {};
        const storedPrefs = cleanPrefs(meta.prefs);
        written.set('profile', JSON.stringify({ prefs: storedPrefs, currentId: meta.currentId }));
        if (!prefsTouched) prefs = storedPrefs;   // a setting changed while connecting wins
        const stored = list.docs.map((d) => normalise(clone(d.data())));
        stored.forEach((s) => written.set('s:' + s.id, JSON.stringify(s)));
        sheets = stored.concat(sheets.filter((s) => !stored.some((x) => x.id === s.id)));
        remote.loaded = true; remote.error = '';
        if (!touched) { cur = sheets.find((s) => s.id === meta.currentId) || newSheet(); fillForm(); renderPreview(); }
        else { const i = sheets.findIndex((s) => s.id === cur.id); if (i >= 0) sheets[i] = cur; }
      } catch (e) {
        remote.error = 'Your saved sheets cannot be reached yet. New changes are still being saved.';
        updateStatus();
        if (attempt < 3) await sleep(5000 * attempt);
      }
    }
    persist();
  }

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
        (s ? `<img alt="Signature" src="${esc(s.src)}">` : '<span class="sig-empty">Tap here to sign</span>') + '</button>' +
        `<div class="sig-row"><span>${s ? 'Tap the signature to sign again.' : 'Or leave it blank and sign the printed sheet.'}</span>` +
        (s ? `<button type="button" class="btn ghost small" data-unsign="${who}">Remove</button>` : '') + '</div>';
    });
  }
  function updateBehalf() { $('#behalf-fields').hidden = !cur.recv.behalf; }
  function updateStatus() {
    let t;
    if (mode === 'connecting') t = 'Opening your saved sheets…';
    else if (mode === 'db') t = remote.error || (remote.pending ? 'Saving…' : !remote.loaded ? 'Opening your saved sheets…' : 'Saved to your Claude account, visible only to you');
    else t = local.persistent ? 'Saved on this device' : 'This browser is not keeping data: download the PDF before you close it';
    if (cur.exported && !remote.error) {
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
  // a pasted or typed list: one item per line, each line becomes its own row
  const LIST_MAX = 100;
  function listLines(text) {
    return text.split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim()
        .replace(/^(?:[-*\u2022\u2023\u25AA\u25CF\u2013\u2014]|\d{1,3}[.)])\s+/, '').trim())   // drop list bullets and "1." numbering
      .filter(Boolean);
  }
  function addList() {
    const box = $('#paste-list'), lines = listLines(box.value);
    if (!lines.length) { toast('Type or paste a list first: one item per line.'); box.focus(); return; }
    const use = lines.slice(0, LIST_MAX);
    let n = 0;
    cur.items.forEach((it) => { if (n < use.length && !it.item.trim()) it.item = use[n++]; });   // fill the empty rows first
    while (n < use.length) cur.items.push({ item: use[n++], by: prefs.deliveredBy, date: cur.date });
    box.value = '';
    renderItems(); changed();
    toast(lines.length > LIST_MAX ? `Added the first ${LIST_MAX} lines. Add the rest in a second go.`
      : use.length === 1 ? '1 item added.' : use.length + ' items added.');
  }
  $('#btn-paste').addEventListener('click', addList);
  $('#paste-list').addEventListener('keydown', (e) => {   // Ctrl+Enter or Cmd+Enter adds the list
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addList(); }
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
    touched = true;
    if (saveTimer) persist();
    cur = sheet; persist(); fillForm(); renderPreview();
    $('#paste-list').value = '';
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
      if (!(await ask('Delete this sheet?', `<p><b>${esc(title(s))}</b> will be deleted from your saved sheets.</p>`, 'Delete', 'Cancel'))) return;
      sheets = sheets.filter((x) => x.id !== s.id);
      dropSheet(s.id); touched = true;
      if (s.id === cur.id) { cur = sheets.slice().sort((a, b2) => b2.updated - a.updated)[0] || newSheet(); fillForm(); renderPreview(); }
      persist(); renderSaved();
      if (!dlgSaved.open) dlgSaved.showModal();
      toast('Sheet deleted.');
    }
  });

  // ---------- menu
  const dlgMenu = $('#dlg-menu');
  $('#btn-menu').addEventListener('click', () => {
    $('#m-by').value = prefs.deliveredBy;
    $('#m-note').textContent = mode === 'db'
      ? 'Your sheets are saved to your Claude account, visible only to you, and open wherever you open this page signed in.'
      : 'Sheets are saved in this browser only. Back them up to move them to another device.';
    dlgMenu.showModal();
  });
  $('#m-by').addEventListener('input', (e) => { prefs.deliveredBy = e.target.value; savePrefs(); });
  $('#m-dup').addEventListener('click', () => { dlgMenu.close(); show(duplicate(cur), 'Copied. The receiver’s details and both signatures are cleared.'); });
  $('#m-blank').addEventListener('click', async () => {
    dlgMenu.close();
    const blank = normalise({ paper: cur.paper });
    blank.items = [];
    if (await saveFile(buildPDF(blank), 'Handover Sheet - blank form.pdf')) toast('Blank form saved.');
  });
  $('#m-fillable').addEventListener('click', async () => {   // the A4 form from fillable/build_form.py
    dlgMenu.close();
    const pdf = new Blob([bytes(window.HS_FILLABLE)], { type: 'application/pdf' });
    if (await saveFile(pdf, 'Handover Sheet - fillable form.pdf')) {
      toast('Fillable form saved. To add rows, open it in Adobe Acrobat Reader or Chrome.', 5000);
    }
  });
  $('#m-export').addEventListener('click', async () => {
    if (saveTimer) persist();
    dlgMenu.close();
    const blob = new Blob([JSON.stringify({ app: 'handover-sheet', version: 1, saved: new Date().toISOString(), sheets: sheets }, null, 1)], { type: 'application/json' });
    if (await saveFile(blob, 'Handover sheets backup ' + today() + '.json')) toast(sheets.length + (sheets.length === 1 ? ' sheet' : ' sheets') + ' backed up.');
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
        if (i >= 0 && s.updated <= sheets[i].updated) return;
        if (i < 0) sheets.push(s); else sheets[i] = s;
        if (s.id === cur.id) { cur = s; fillForm(); renderPreview(); }
        if (mode === 'db' && !isBlank(s)) dbWrite('s:' + s.id, () => remote.col.doc(s.id), s);
        n++;
      });
      touched = true; persist(); dlgMenu.close();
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
  // Save a file: straight to the browser when opened as a file; on claude.ai through its download prompt.
  async function saveFile(blob, name) {
    if (!IN_CLAUDE) { saveBlob(blob, name); return true; }
    const dl = await Promise.resolve(window.claude.use('downloads')).catch(() => null);
    if (!dl) { toast('Files cannot be saved in this view. Open the page signed in to claude.ai.'); return false; }
    try { await dl.save({ filename: name, data: blob }); return true; }
    catch (e) {
      const c = e && e.code;
      toast(c === 'declined' ? 'Not saved.'
        : c === 'rate_limited' ? 'A save is already waiting for you to confirm it.'
          : c === 'host_unavailable' ? 'This app cannot save files. Open the page in a browser to save the PDF.'
            : 'The file could not be saved here.');
      return false;
    }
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
    if (await saveFile(buildPDF(cur), fileName(cur))) { markExported(); toast('PDF saved.'); }
  });
  if (IN_CLAUDE) $('#btn-print').hidden = true;   // claude.ai's frame refuses printing and Web Share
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
  if (!IN_CLAUDE && probe && navigator.canShare && navigator.canShare({ files: [probe] })) $('#btn-share').hidden = false;
  $('#btn-share').addEventListener('click', async () => {
    if (!(await ready())) return;
    const file = new File([buildPDF(cur)], fileName(cur), { type: 'application/pdf' });
    try { await navigator.share({ files: [file], title: file.name }); markExported(); }
    catch (e) { if (e.name !== 'AbortError') { saveBlob(file, file.name); markExported(); toast('Sharing is not available here, so the PDF was downloaded.'); } }
  });

  // ---------- toast
  let toastTimer = 0;
  function toast(msg, ms) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms || 2800);
  }

  // ---------- start
  $('#top-logo').innerHTML = '<svg viewBox="0 0 ' + window.HS_LOGO.w + ' ' + window.HS_LOGO.h + '" aria-hidden="true">' +
    L.logoSVG(0, 0, window.HS_LOGO.w, '#ED1C24') + '</svg>';
  const printSize = document.createElement('style'); printSize.id = 'print-size'; document.head.appendChild(printSize);
  loadFonts().catch(() => null).then(() => {
    mdoc = makeDoc('a4');
    persist(); fillForm(); renderPreview();
    document.body.dataset.ready = '1';
    if (IN_CLAUDE) connect().catch(() => { mode = 'local'; persist(); });
  });
})();
