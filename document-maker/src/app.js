/* Document Maker - the app: three document types (dispatch request, handover sheet, memo), saved documents,
   signature pad, PDF / print / share. Layouts live in layout.js. */
(function () {
  'use strict';
  const L = window.DMLayout;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /* ---------- where documents are kept
     Opened as a file: this browser's localStorage (memory only where the browser blocks it).
     Opened from its claude.ai link: the viewer's own private area of the artifact's database
     (data/users/<id>/profile, and one document per saved document under .../profile/docs), which nobody else can read. */
  const IN_CLAUDE = !!(window.claude && typeof window.claude.use === 'function');
  const local = (() => {
    let ok = true; const mem = {};
    try { localStorage.setItem('dm.test', '1'); localStorage.removeItem('dm.test'); } catch (e) { ok = false; }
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
  const str = (v) => (typeof v === 'string' ? v : '');
  const has = (v) => !!str(v).trim();
  const getPath = (o, k) => k.split('.').reduce((a, p) => (a == null ? a : a[p]), o);
  const setPath = (o, k, v) => { const ps = k.split('.'); const last = ps.pop(); ps.reduce((a, p) => a[p], o)[last] = v; };

  // ---------- settings
  const DEFAULT_PREFS = {
    paper: 'a4', deliveredBy: 'Ooredoo Maldives', dispatchFrom: 'Ooredoo Maldives',
    me: { name: '', desig: '', dept: '', phone: '' }, prefix: { dispatch: 'DR-', memo: 'MEMO-' }
  };
  function cleanPrefs(p) {
    p = p || {};
    const me = p.me || {}, px = p.prefix || {};
    const pick = (v, d) => (typeof v === 'string' ? v : d);
    return {
      paper: p.paper === 'letter' ? 'letter' : 'a4',
      deliveredBy: pick(p.deliveredBy, DEFAULT_PREFS.deliveredBy), dispatchFrom: pick(p.dispatchFrom, DEFAULT_PREFS.dispatchFrom),
      me: { name: str(me.name), desig: str(me.desig), dept: str(me.dept), phone: str(me.phone) },
      prefix: { dispatch: pick(px.dispatch, 'DR-'), memo: pick(px.memo, 'MEMO-') }
    };
  }
  let prefs = cleanPrefs(null);

  // ---------- signatures
  const SIG_DATA = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
  const SAFE_ID = /^[A-Za-z0-9_~:@+-][A-Za-z0-9_.~:@+-]{0,99}$/;
  function cleanSig(g) { return g && typeof g.src === 'string' && SIG_DATA.test(g.src) && +g.w > 0 && +g.h > 0 ? { src: g.src, w: +g.w, h: +g.h } : null; }

  // Next free number such as DR-2026-004: one more than the highest already used with this start and year.
  function nextRef(type) {
    const start = (prefs.prefix[type] || '') + new Date().getFullYear() + '-';
    const re = new RegExp('^' + start.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d+)$');
    let top = 0;
    docs.forEach((d) => {   // saved documents only: a number left on an unused blank form is given out again
      const m = d.type === type ? re.exec((d.ref || '').trim()) : null;
      if (m) top = Math.max(top, +m[1]);
    });
    return start + String(top + 1).padStart(3, '0');
  }

  /* ---------- field markup helpers. Every input carries data-k, its path in the document. */
  const F = {
    text: (k, label, o = {}) => `<label class="field${o.full ? ' full' : ''}${o.wide ? ' wide' : ''}"><span>${label}${o.opt ? ' <i>(optional)</i>' : ''}</span>` +
      `<input type="${o.type || 'text'}" data-k="${k}"${o.list ? ` list="${o.list}"` : ''}${o.ph ? ` placeholder="${esc(o.ph)}"` : ''}` +
      `${o.cap ? ` autocapitalize="${o.cap}"` : ''}${o.upper ? ' class="upper"' : ''}${o.mode ? ` inputmode="${o.mode}"` : ''}></label>`,
    date: (k, label, o = {}) => `<label class="field${o.wide ? ' wide' : ''}"><span>${label}${o.opt ? ' <i>(optional)</i>' : ''}</span><input type="date" data-k="${k}"></label>`,
    area: (k, label, o = {}) => `<label class="field"><span>${label}${o.opt ? ' <i>(optional)</i>' : ''}</span>` +
      `<textarea data-k="${k}" rows="${o.rows || 8}" style="min-height:${o.min || 220}px"${o.ph ? ` placeholder="${esc(o.ph)}"` : ''}></textarea>` +
      (o.hint ? `<span class="hint">${o.hint}</span>` : '') + '</label>',
    sw: (k, label) => `<label class="switch"><input type="checkbox" data-k="${k}"> ${label}</label>`,
    sig: (k, title, o = {}) => `<div class="field${o.wide ? ' wide' : ''}"><span>Signature</span><div data-sig="${k}" data-sig-title="${esc(title)}"></div></div>`,
    grid: (inner, cls) => `<div class="grid ${cls == null ? 'two' : cls}">${inner}</div>`,
    card: (title, inner, o = {}) => `<section class="card"${o.id ? ` id="${o.id}"` : ''}><h2 class="card-bar">${title}${o.small != null ? ` <small${o.smallId ? ` id="${o.smallId}"` : ''}>${o.small}</small>` : ''}</h2><div class="grid">${inner}</div></section>`,
    list: (key, addLabel) => `<div data-list="${key}"></div><button type="button" class="btn add" data-add="${key}">${addLabel}</button>`,
    paste: (hint) => `<div class="paste"><label class="field"><span>Add a list of items <i>(one item per line)</i></span>` +
      `<textarea id="paste-list" rows="4" spellcheck="false" placeholder="Type or paste a list here.&#10;Each line becomes its own row."></textarea>` +
      (hint ? `<span class="hint">${hint}</span>` : '') + `</label><button type="button" class="btn" id="btn-paste">Add these items</button></div>`
  };
  function fieldHTML(f, path) {
    if (f.type === 'sig') return F.sig(path, f.title || 'Signature', { wide: true });
    if (f.type === 'date') return F.date(path, f.label, { opt: f.opt });
    return F.text(path, f.label, { list: f.list, ph: f.ph, mode: f.mode, cap: f.cap, wide: f.wide, opt: f.opt });
  }

  /* ================= the three document types ================= */
  const TYPES = {
    dispatch: {
      label: 'Dispatch request', plural: 'Dispatch requests', tag: 'Dispatch', head: 'DISPATCH REQUEST',
      create(t) {
        const me = prefs.me;
        return {
          ref: nextRef('dispatch'), date: t, needBy: '', urgent: false,
          req: { name: me.name, desig: me.desig, dept: me.dept, phone: me.phone, sig: null, date: t },
          from: prefs.dispatchFrom, to: { name: '', org: '', addr: '', phone: '' }, mode: '', purpose: '', cost: '',
          items: [{ desc: '', qty: '', unit: 'pcs', notes: '' }], notes: '',
          appr: { name: '', desig: '', sig: null, date: '' }, disp: { name: '', sig: null, date: '' }
        };
      },
      normalise(s) {
        const r = s.req || {}, to = s.to || {}, a = s.appr || {}, p = s.disp || {};
        return {
          ref: str(s.ref), date: str(s.date), needBy: str(s.needBy), urgent: !!s.urgent,
          req: { name: str(r.name), desig: str(r.desig), dept: str(r.dept), phone: str(r.phone), sig: cleanSig(r.sig), date: str(r.date) },
          from: str(s.from), to: { name: str(to.name), org: str(to.org), addr: str(to.addr), phone: str(to.phone) },
          mode: str(s.mode), purpose: str(s.purpose), cost: str(s.cost),
          items: (Array.isArray(s.items) && s.items.length ? s.items : [{}]).map((i) => ({ desc: str(i && i.desc), qty: str(i && i.qty), unit: str(i && i.unit), notes: str(i && i.notes) })),
          notes: str(s.notes),
          appr: { name: str(a.name), desig: str(a.desig), sig: cleanSig(a.sig), date: str(a.date) },
          disp: { name: str(p.name), sig: cleanSig(p.sig), date: str(p.date) }
        };
      },
      isBlank: (s) => !has(s.to.name) && !has(s.to.org) && !has(s.to.addr) && !has(s.to.phone) && !has(s.purpose) && !has(s.notes) &&
        !has(s.mode) && !has(s.cost) && !s.needBy && !s.items.some((i) => has(i.desc) || has(i.qty) || has(i.notes)) &&
        !s.req.sig && !has(s.appr.name) && !s.appr.sig && !has(s.disp.name) && !s.disp.sig,
      title: (s) => [s.ref.trim(), s.to.name.trim() || s.to.org.trim() || (s.items.find((i) => has(i.desc)) || {}).desc].filter(Boolean).join(' · ') || 'Dispatch request',
      sub: (s) => [L.formatDate(s.date), s.to.addr, s.purpose].map((v) => str(v).trim()).filter(Boolean).join(' · '),
      search: (s) => [s.ref, s.to.name, s.to.org, s.to.addr, s.purpose, s.req.name, s.items.map((i) => i.desc).join(' ')].join(' '),
      file: (s) => 'Dispatch Request - ' + (s.ref.trim() || 'no number') + (has(s.to.name) || has(s.to.org) ? ' - ' + (s.to.name.trim() || s.to.org.trim()) : '') + '.pdf',
      pdfTitle: (s) => 'Dispatch Request' + (s.ref ? ' ' + s.ref : ''),
      missing(s) {
        const m = [];
        if (!s.date) m.push('Date');
        if (!has(s.req.name)) m.push('Your name (requested by)');
        if (!has(s.to.name) && !has(s.to.org)) m.push('Who it is going to');
        if (!has(s.to.addr)) m.push('Address or island');
        if (!s.items.some((i) => has(i.desc))) m.push('Items');
        return m;
      },
      follow: (s) => ['req.date'],
      duplicate(c, t) {
        Object.assign(c, { ref: nextRef('dispatch'), date: t, needBy: '' });
        Object.assign(c.req, { sig: null, date: t });
        Object.assign(c.appr, { sig: null, date: '' });
        c.disp = { name: '', sig: null, date: '' };
        return 'Copied with a new number. The signatures and the dispatch details at the end are cleared.';
      },
      blankForm: (b) => { b.blankForm = true; b.signBlock = true; },
      lists: {
        items: {
          label: 'Item', cols: 'cols-4', min: 1,
          blank: () => ({ desc: '', qty: '', unit: 'pcs', notes: '' }),
          fields: [
            { k: 'desc', label: 'Description', list: 'dl-desc', ph: 'e.g. Ooredoo T-shirt (L)', wide: true },
            { k: 'qty', label: 'Qty', ph: 'e.g. 20', mode: 'decimal' },
            { k: 'unit', label: 'Unit', list: 'dl-unit' },
            { k: 'notes', label: 'Remarks', ph: 'Optional' }
          ]
        }
      },
      form: () =>
        F.card('Request details', F.grid(
          F.text('ref', 'Request No.', { ph: 'e.g. DR-2026-001' }) + F.date('date', 'Date') +
          F.date('needBy', 'Required by', { opt: true }) + '<div class="field" style="align-self:end;padding-bottom:10px">' + F.sw('urgent', 'Urgent') + '</div>')) +
        F.card('Requested by', F.grid(
          F.text('req.name', 'Name', { cap: 'words', ph: 'Full name' }) + F.text('req.desig', 'Designation', { cap: 'words', ph: 'e.g. Assistant Manager Marcomms' }) +
          F.text('req.dept', 'Department', { cap: 'words', list: 'dl-dept', ph: 'e.g. Marketing' }) + F.text('req.phone', 'Contact No.', { type: 'tel', ph: 'e.g. 9xx xxxx' })) +
          F.sig('req.sig', 'Signature of the person requesting') + F.grid(F.date('req.date', 'Date'))) +
        F.card('Dispatch details', F.grid(
          F.text('from', 'Dispatch from', { full: true, list: 'dl-from' }) +
          F.text('to.name', 'Deliver to', { cap: 'words', list: 'dl-to', ph: 'Recipient’s name' }) + F.text('to.phone', 'Recipient’s contact No.', { type: 'tel' }) +
          F.text('to.org', 'Organisation / shop', { opt: true, list: 'dl-org', full: true }) +
          F.text('to.addr', 'Address / island', { full: true, list: 'dl-addr', ph: 'e.g. Ooredoo Experience Centre, Hithadhoo, Addu City' }) +
          F.text('mode', 'Mode of transport', { list: 'dl-mode', ph: 'e.g. Speedboat' }) + F.text('cost', 'Cost centre', { opt: true }) +
          F.text('purpose', 'Purpose', { full: true, list: 'dl-purpose', ph: 'e.g. Prizes for the Atoll League 2026 winners' }))) +
        F.card('Items', F.list('items', '+ Add another item') +
          F.paste('Write “20 x Caps” to fill in the quantity too.'), { small: '', smallId: 'count-items' }) +
        F.card('Special instructions', F.area('notes', 'Instructions for the store or the courier', { opt: true, rows: 3, min: 96, ph: 'e.g. Fragile. Keep dry. Call the recipient on arrival.' })) +
        F.card('Approved by', F.grid(F.text('appr.name', 'Name', { cap: 'words' }) + F.text('appr.desig', 'Designation', { cap: 'words' })) +
          F.sig('appr.sig', 'Signature of the person approving') + F.grid(F.date('appr.date', 'Date')) +
          '<span class="hint" style="font-size:13px">Leave blank to have it approved and signed on the printout.</span>') +
        F.card('Dispatched by', F.grid(F.text('disp.name', 'Name', { cap: 'words' }) + F.date('disp.date', 'Date')) +
          F.sig('disp.sig', 'Signature of the person dispatching') +
          '<span class="hint" style="font-size:13px">Usually left blank for the store or logistics team to fill in.</span>', { small: '(store / logistics)' })
    },

    handover: {
      label: 'Handover sheet', plural: 'Handover sheets', tag: 'Handover', head: 'HANDOVER SHEET',
      create(t) {
        return {
          date: t, remarks: '', items: [{ item: '', by: prefs.deliveredBy, date: t }],
          recv: { name: '', id: '', behalf: false, bName: '', bId: '', sig: null, date: t },
          hand: { name: prefs.me.name, desig: prefs.me.desig, sig: null, date: t }
        };
      },
      normalise(s) {
        const r = s.recv || {}, h = s.hand || {};
        return {
          date: str(s.date), remarks: str(s.remarks),
          items: (Array.isArray(s.items) && s.items.length ? s.items : [{}]).map((i) => ({ item: str(i && i.item), by: str(i && i.by), date: str(i && i.date) })),
          recv: { name: str(r.name), id: str(r.id), behalf: !!r.behalf, bName: str(r.bName), bId: str(r.bId), sig: cleanSig(r.sig), date: str(r.date) },
          hand: { name: str(h.name), desig: str(h.desig), sig: cleanSig(h.sig), date: str(h.date) }
        };
      },
      isBlank: (s) => !has(s.remarks) && !s.items.some((i) => has(i.item)) && !has(s.recv.name) && !has(s.recv.id) &&
        !has(s.recv.bName) && !s.recv.sig && !s.hand.sig,
      title: (s) => s.items.map((i) => i.item.trim()).filter(Boolean).join(', ') || 'Untitled sheet',
      sub: (s) => [s.remarks, L.formatDate(s.date), s.recv.name].map((v) => str(v).trim()).filter(Boolean).join(' · '),
      search: (s) => [s.items.map((i) => i.item).join(' '), s.remarks, s.recv.name, s.recv.bName, s.hand.name].join(' '),
      file: (s) => 'Handover Sheet - ' + ((s.items.find((i) => has(i.item)) || {}).item || 'Blank').trim() + (s.date ? ' - ' + s.date : '') + '.pdf',
      pdfTitle: (s) => 'Handover Sheet' + (s.remarks ? ' - ' + s.remarks : ''),
      missing(s) {
        const m = [];
        if (!s.date) m.push('Sheet date');
        if (!s.items.some((i) => has(i.item))) m.push('Item');
        if (!has(s.recv.name)) m.push('Name of the person receiving');
        if (!has(s.recv.id)) m.push('Their ID No.');
        if (s.recv.behalf && !has(s.recv.bName)) m.push('Who they are collecting for');
        if (!has(s.hand.name)) m.push('Name of the person handing over');
        if (!has(s.hand.desig)) m.push('Their designation');
        return m;
      },
      follow: (s) => s.items.map((_, i) => 'items.' + i + '.date').concat(['recv.date', 'hand.date']),
      duplicate(c, t) {
        c.date = t;
        c.recv = { name: '', id: '', behalf: false, bName: '', bId: '', sig: null, date: t };
        c.items.forEach((i) => { i.date = t; });
        c.hand.sig = null; c.hand.date = t;
        return 'Copied. The receiver’s details and both signatures are cleared.';
      },
      blankForm: (b) => { b.items = []; },
      lists: {
        items: {
          label: 'Item', cols: 'cols-3', min: 1,
          blank: () => ({ item: '', by: prefs.deliveredBy, date: cur.date }),
          fields: [
            { k: 'item', label: 'Item', list: 'dl-items', ph: 'e.g. ATV-058E (White)', wide: true },
            { k: 'by', label: 'Delivered by', list: 'dl-by' },
            { k: 'date', label: 'Received date', type: 'date' }
          ]
        }
      },
      form: () =>
        F.card('Sheet details', F.grid(F.date('date', 'Date') + F.text('remarks', 'Remarks', { list: 'dl-remarks', ph: 'e.g. ATV Winner Week 3' }))) +
        F.card('Items', F.list('items', '+ Add another item') + F.paste(''), { small: '', smallId: 'count-items' }) +
        F.card('Items received by', F.grid(
          F.text('recv.name', 'Name', { cap: 'words', ph: 'Full name' }) + F.text('recv.id', 'ID No.', { upper: true, cap: 'characters', ph: 'e.g. A123456' })) +
          F.sw('recv.behalf', 'Collecting on behalf of someone else') +
          '<div class="behalf-fields" data-show-if="recv.behalf">' + F.grid(
            F.text('recv.bName', 'On behalf of <i>(name)</i>', { cap: 'words', ph: 'Winner / owner’s name' }) +
            F.text('recv.bId', 'Their ID No.', { upper: true, cap: 'characters', ph: 'e.g. A123456' })) + '</div>' +
          F.sig('recv.sig', 'Signature of the person receiving') + F.grid(F.date('recv.date', 'Date'))) +
        F.card('Items handed over by', F.grid(
          F.text('hand.name', 'Name', { cap: 'words', ph: 'Full name' }) + F.text('hand.desig', 'Designation', { cap: 'words', ph: 'e.g. Assistant Manager Marcomms' })) +
          F.sig('hand.sig', 'Signature of the person handing over') + F.grid(F.date('hand.date', 'Date')))
    },

    memo: {
      label: 'Memo', plural: 'Memos', tag: 'Memo', head: 'MEMO',
      create(t) {
        return {
          ref: nextRef('memo'), date: t, to: '', cc: '', subject: '', body: '', signBlock: true,
          from: { name: prefs.me.name, desig: prefs.me.desig, sig: null }, approvers: []
        };
      },
      normalise(s) {
        const f = s.from || {};
        return {
          ref: str(s.ref), date: str(s.date), to: str(s.to), cc: str(s.cc), subject: str(s.subject), body: str(s.body),
          signBlock: s.signBlock !== false, from: { name: str(f.name), desig: str(f.desig), sig: cleanSig(f.sig) },
          approvers: (Array.isArray(s.approvers) ? s.approvers : []).slice(0, 3).map((a) => ({
            role: str(a && a.role), name: str(a && a.name), desig: str(a && a.desig), sig: cleanSig(a && a.sig), date: str(a && a.date)
          }))
        };
      },
      isBlank: (s) => !has(s.to) && !has(s.cc) && !has(s.subject) && !has(s.body) && !s.from.sig && !s.approvers.length,
      title: (s) => s.subject.trim() || 'Untitled memo',
      sub: (s) => [s.ref, L.formatDate(s.date), has(s.to) ? 'To: ' + s.to.trim() : ''].map((v) => str(v).trim()).filter(Boolean).join(' · '),
      search: (s) => [s.ref, s.subject, s.to, s.cc, s.from.name, s.body].join(' '),
      file: (s) => 'Memo - ' + (s.subject.trim() || 'untitled').slice(0, 80) + (s.date ? ' - ' + s.date : '') + '.pdf',
      pdfTitle: (s) => 'Memo' + (s.subject ? ' - ' + s.subject : ''),
      missing(s) {
        const m = [];
        if (!has(s.to)) m.push('Who it is to');
        if (!has(s.from.name)) m.push('Who it is from');
        if (!s.date) m.push('Date');
        if (!has(s.subject)) m.push('Subject');
        if (!has(s.body)) m.push('The memo text');
        return m;
      },
      follow: () => [],
      duplicate(c, t) {
        Object.assign(c, { ref: nextRef('memo'), date: t });
        c.from.sig = null;
        c.approvers.forEach((a) => { a.sig = null; a.date = ''; });
        return 'Copied with a new reference number. All signatures are cleared.';
      },
      blankForm: (b) => { b.signBlock = true; },
      lists: {
        approvers: {
          label: 'Sign-off', cols: 'cols-sign', min: 0, max: 3,
          blank: () => ({ role: 'Approved by', name: '', desig: '', sig: null, date: '' }),
          fields: [
            { k: 'role', label: 'Heading', list: 'dl-role', wide: true },
            { k: 'name', label: 'Name', cap: 'words' },
            { k: 'desig', label: 'Designation', cap: 'words' },
            { k: 'sig', type: 'sig', title: 'Signature for this sign-off' },
            { k: 'date', label: 'Date', type: 'date' }
          ]
        }
      },
      form: () =>
        F.card('Memo details', F.grid(
          F.text('to', 'To', { full: true, list: 'dl-memo-to', ph: 'e.g. Director, Marketing' }) +
          F.text('cc', 'CC', { full: true, opt: true, list: 'dl-memo-to' }) +
          F.date('date', 'Date') + F.text('ref', 'Reference No.', { opt: true, ph: 'e.g. MEMO-2026-001' }) +
          F.text('subject', 'Subject', { full: true, ph: 'e.g. Request to approve the Atoll League prize budget' }))) +
        F.card('From', F.grid(F.text('from.name', 'Name', { cap: 'words', ph: 'Full name' }) + F.text('from.desig', 'Designation', { cap: 'words', ph: 'e.g. Assistant Manager Marcomms' })) +
          F.sw('signBlock', 'End the memo with my name and signature') +
          '<div data-show-if="signBlock">' + F.sig('from.sig', 'Your signature') + '</div>') +
        F.card('Memo', F.area('body', 'Text of the memo', {
          rows: 12, min: 260, ph: 'Write the memo here.',
          hint: 'Leave an empty line between paragraphs. Start a line with “-” for a bullet point or “1.” for a numbered point.'
        })) +
        F.card('Sign-offs', '<span class="hint" style="font-size:13px">Add a block for each person who must approve or note the memo, up to three. Leave the details blank to sign on paper.</span>' +
          F.list('approvers', '+ Add a sign-off'), { small: '(optional)' })
    }
  };
  const TYPE_KEYS = Object.keys(TYPES);
  const validType = (t) => (TYPES[t] ? t : 'dispatch');

  function normalise(s) {   // a document from storage or a backup file: keep only the fields and types the app knows
    s = s || {};
    const type = TYPES[s.type] ? s.type : 'handover';   // Handover Sheet app backups carry no type
    return Object.assign({
      id: SAFE_ID.test(String(s.id)) ? String(s.id) : uid(), type: type, created: +s.created || Date.now(),
      updated: +s.updated || Date.now(), exported: +s.exported || null, paper: s.paper === 'letter' ? 'letter' : 'a4'
    }, TYPES[type].normalise(s));
  }
  function newDoc(type) {
    const now = Date.now();
    return Object.assign({ id: uid(), type: type, created: now, updated: now, exported: null, paper: prefs.paper }, TYPES[type].create(today()));
  }
  const T = (d) => TYPES[(d || cur).type];
  const isBlank = (d) => T(d).isBlank(d);

  // ---------- state
  let docs = [];                                      // saved documents of every type
  let open = { dispatch: null, handover: null, memo: null };   // the document open under each tab
  let active = 'dispatch';
  let cur = null;
  let mode = IN_CLAUDE ? 'connecting' : 'local';     // 'connecting' -> 'db', or 'local'
  let touched = false;                               // the viewer has changed something this visit
  let prefsTouched = false;                          // ... or their settings
  const remote = { profile: null, col: null, loaded: false, pending: 0, error: '' };

  function loadLocal() {
    prefs = cleanPrefs(local.get('dm.prefs', null));
    docs = (local.get('dm.docs', []) || []).filter((s) => s && s.id).map(normalise);
    const o = local.get('dm.open', null) || {};
    active = validType(o.active);
    open = { dispatch: null, handover: null, memo: null };
    TYPE_KEYS.forEach((t) => {
      const d = o.docs && o.docs[t];
      if (d && d.id && d.type === t) open[t] = docs.find((x) => x.id === d.id && x.updated >= (+d.updated || 0)) || normalise(d);
    });
  }
  if (mode === 'local') loadLocal();
  cur = open[active] || (open[active] = newDoc(active));

  // ---------- saving
  let saveTimer = 0;
  function persist() {
    clearTimeout(saveTimer); saveTimer = 0;
    const i = docs.findIndex((s) => s.id === cur.id), blank = isBlank(cur);
    if (blank) { if (i >= 0) { docs.splice(i, 1); dropDoc(cur.id); } } else if (i < 0) docs.unshift(cur); else docs[i] = cur;
    if (mode === 'local') {
      try { local.set('dm.docs', docs); local.set('dm.open', { active: active, docs: open }); local.set('dm.prefs', prefs); }
      catch (e) { toast('This browser’s storage is full. Delete some saved documents.'); }
    } else if (mode === 'db') {
      const id = cur.id;
      if (!blank) dbWrite('d:' + id, () => remote.col.doc(id), cur);
      if (remote.loaded) {   // never before it was read
        const ids = {};
        TYPE_KEYS.forEach((t) => { ids[t] = open[t] && !isBlank(open[t]) ? open[t].id : null; });
        dbWrite('profile', () => remote.profile, { prefs: prefs, active: active, open: ids });
      }
    }
    $('#saved-count').textContent = docs.length;
    fillLists(); updateStatus();
  }
  function dropDoc(id) { if (mode === 'db') dbWrite('d:' + id, () => remote.col.doc(id), null); }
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

  // One write at a time per stored document, only when its content changed; the latest content wins.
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
          remote.error = code === 'quota_exceeded' ? 'Not saved: your saved documents are full. Delete some old ones.'
            : code === 'invalid_argument' ? 'Not saved: this link does not let you save documents. Download the PDF to keep it.'
              : 'Not saved: saving is not working right now. Download the PDF to keep a copy.';
          break;
        }
      }
    }
    q.busy = false; remote.pending--; updateStatus();
  }

  // On claude.ai: open the viewer's private storage and bring in their saved documents.
  async function connect() {
    const use = (name) => Promise.resolve(window.claude.use(name)).catch(() => null);
    const [db, user] = await Promise.all([use('db'), use('user')]);
    const id = user ? await Promise.resolve(user.id()).catch(() => null) : null;
    if (!db || !id) {   // signed out, or no private storage in this view: fall back to the browser's own storage
      mode = 'local';
      const mine = prefs, typed = cur;
      loadLocal();
      if (prefsTouched) prefs = mine;
      if (touched) { active = typed.type; open[active] = typed; cur = typed; } else { cur = open[active] || (open[active] = newDoc(active)); fillForm(); renderPreview(); }
      persist();
      return;
    }
    remote.profile = db.doc('data/users/' + id + '/profile');
    remote.col = remote.profile.collection('docs');
    mode = 'db';
    persist();   // keeps anything typed while connecting
    for (let attempt = 1; attempt <= 3 && !remote.loaded; attempt++) {
      try {
        const timeout = new Promise((_, no) => setTimeout(() => no({ code: 'timeout' }), 10000));
        const [p, list] = await Promise.race([Promise.all([remote.profile.get(), remote.col.get()]), timeout]);
        const meta = p.exists ? clone(p.data()) : {};
        const storedPrefs = cleanPrefs(meta.prefs);
        written.set('profile', JSON.stringify({ prefs: storedPrefs, active: meta.active, open: meta.open }));
        if (!prefsTouched) prefs = storedPrefs;   // a setting changed while connecting wins
        const stored = list.docs.map((d) => normalise(clone(d.data())));
        stored.forEach((s) => written.set('d:' + s.id, JSON.stringify(s)));
        docs = stored.concat(docs.filter((s) => !stored.some((x) => x.id === s.id)));
        remote.loaded = true; remote.error = '';
        const ids = meta.open || {};
        TYPE_KEYS.forEach((t) => {
          if (touched && t === cur.type) return;
          open[t] = docs.find((s) => s.id === ids[t] && s.type === t) || null;
        });
        if (!touched) { active = validType(meta.active); cur = open[active] || (open[active] = newDoc(active)); fillForm(); renderPreview(); }
        else {
          const i = docs.findIndex((s) => s.id === cur.id); if (i >= 0) docs[i] = cur;
          if (cur.ref && docs.some((s) => s !== cur && s.type === cur.type && s.ref === cur.ref)) { cur.ref = nextRef(cur.type); fillForm(); renderPreview(); }
        }
      } catch (e) {
        remote.error = 'Your saved documents cannot be reached yet. New changes are still being saved.';
        updateStatus();
        if (attempt < 3) await sleep(5000 * attempt);
      }
    }
    persist();
  }

  // ---------- fonts and measuring (the PDF library measures, so preview and PDF break lines alike)
  const FONT_FILES = [  // [file key, CSS family, CSS weight, PDF family, PDF style]
    ['Rubik-Regular', 'DM Rubik', '400', 'Rubik', 'normal'],
    ['Rubik-Bold', 'DM Rubik', '700', 'Rubik', 'bold'],
    ['Outfit-ExtraBold', 'DM Outfit', '800', 'Outfit', 'normal']
  ];
  function bytes(b64) { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  function loadFonts() {
    return Promise.all(FONT_FILES.map(([key, fam, weight]) => {
      const f = new FontFace(fam, bytes(window.DM_FONTS[key]).buffer, { weight: weight, style: 'normal' });
      document.fonts.add(f);
      return f.load();
    }));
  }
  function makeDoc(paper) {
    const doc = new window.jspdf.jsPDF({ unit: 'mm', format: paper === 'letter' ? 'letter' : 'a4', orientation: 'portrait', compress: true, putOnlyUsedFonts: true });
    FONT_FILES.forEach(([key, , , fam, style]) => { doc.addFileToVFS(key + '.ttf', window.DM_FONTS[key]); doc.addFont(key + '.ttf', fam, style); });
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
      if (widths.size > 20000) widths.clear();
      widths.set(k, w);
    }
    return w;
  }

  // ---------- preview
  let frame = 0;
  function scheduleRender() { if (!frame) frame = requestAnimationFrame(() => { frame = 0; renderPreview(); }); }
  function renderPreview() {
    const res = L.layout(cur, measure), label = T().label;
    $('#pages').innerHTML = res.pages.map((p, i) => '<div class="page">' + L.toSVG(p, res.W, res.H, label + ', page ' + (i + 1)) + '</div>').join('');
    $('#page-info').textContent = res.pages.length > 1 ? 'Preview · ' + res.pages.length + ' pages' : 'Preview';
  }

  // ---------- form
  function fillForm() {
    const def = T();
    $$('[data-type]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.type === cur.type)));
    $('#headline').textContent = def.head;
    document.title = def.label + ' · Document Maker';
    $('#form-body').innerHTML = def.form();
    Object.keys(def.lists).forEach(renderList);
    $$('#form-body [data-k]').forEach((el) => {
      const v = getPath(cur, el.dataset.k);
      if (el.type === 'checkbox') el.checked = !!v; else el.value = v == null ? '' : v;
    });
    renderSigs(); updateDeps(); updateStatus(); paperButtons();
  }
  function renderList(key) {
    const def = T().lists[key], arr = cur[key], min = def.min == null ? 1 : def.min;
    const heads = arr.length > 1 || min === 0;
    $(`[data-list="${key}"]`).innerHTML = arr.map((row, i) => `
      <div class="list-row">
        ${heads ? `<div class="item-head"><span>${def.label} ${i + 1}</span>${arr.length > min ? `<button type="button" class="btn ghost small" data-remove="${key}.${i}" aria-label="Remove ${def.label.toLowerCase()} ${i + 1}">Remove</button>` : ''}</div>` : ''}
        <div class="row-fields ${def.cols}">${def.fields.map((f) => fieldHTML(f, key + '.' + i + '.' + f.k)).join('')}</div>
      </div>`).join('');
    $$(`[data-list="${key}"] [data-k]`).forEach((el) => { el.value = getPath(cur, el.dataset.k) || ''; });
    const add = $(`[data-add="${key}"]`);
    if (add) add.hidden = !!def.max && arr.length >= def.max;
    const count = $('#count-' + key);
    if (count) count.textContent = arr.length > 1 ? arr.length + ' ' + def.label.toLowerCase() + 's' : '';
    renderSigs();
  }
  function renderSigs() {
    $$('#form-body [data-sig]').forEach((box) => {
      const k = box.dataset.sig, s = getPath(cur, k);
      box.innerHTML =
        `<button type="button" class="sig" data-sign="${k}" aria-label="${s ? 'Change the signature' : 'Add a signature'}">` +
        (s ? `<img alt="Signature" src="${esc(s.src)}">` : '<span class="sig-empty">Tap here to sign</span>') + '</button>' +
        `<div class="sig-row"><span>${s ? 'Tap the signature to sign again.' : 'Or leave it blank and sign the printout.'}</span>` +
        (s ? `<button type="button" class="btn ghost small" data-unsign="${k}">Remove</button>` : '') + '</div>';
    });
  }
  function updateDeps() { $$('#form-body [data-show-if]').forEach((el) => { el.hidden = !getPath(cur, el.dataset.showIf); }); }
  function updateStatus() {
    let t;
    if (mode === 'connecting') t = 'Opening your saved documents…';
    else if (mode === 'db') t = remote.error || (remote.pending ? 'Saving…' : !remote.loaded ? 'Opening your saved documents…' : 'Saved to your Claude account, visible only to you');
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

  // Suggestions for the text boxes, from what was typed in earlier documents.
  const STATIC_LISTS = {
    'dl-unit': ['pcs', 'boxes', 'packs', 'sets', 'cartons', 'bundles', 'rolls', 'kg'],
    'dl-mode': ['Speedboat', 'Ferry', 'Cargo boat', 'Domestic flight', 'Seaplane', 'Courier', 'Hand delivery', 'Collection by recipient'],
    'dl-role': ['Approved by', 'Recommended by', 'Reviewed by', 'Noted by']
  };
  function fillLists() {
    const uniq = (arr) => Array.from(new Set(arr.map((v) => str(v).trim()).filter(Boolean))).slice(0, 40);
    const of = (type) => docs.filter((d) => d.type === type);
    const D = of('dispatch'), H = of('handover'), M = of('memo');
    const flat = (arr) => [].concat(...arr);
    const lists = {
      'dl-remarks': H.map((s) => s.remarks), 'dl-items': flat(H.map((s) => s.items.map((i) => i.item))),
      'dl-by': [prefs.deliveredBy].concat(flat(H.map((s) => s.items.map((i) => i.by)))),
      'dl-desc': flat(D.map((s) => s.items.map((i) => i.desc))), 'dl-to': D.map((s) => s.to.name), 'dl-org': D.map((s) => s.to.org),
      'dl-addr': D.map((s) => s.to.addr), 'dl-purpose': D.map((s) => s.purpose), 'dl-from': [prefs.dispatchFrom].concat(D.map((s) => s.from)),
      'dl-dept': [prefs.me.dept].concat(D.map((s) => s.req.dept)), 'dl-memo-to': flat(M.map((s) => [s.to, s.cc])),
      'dl-unit': STATIC_LISTS['dl-unit'].concat(flat(D.map((s) => s.items.map((i) => i.unit)))),
      'dl-mode': STATIC_LISTS['dl-mode'].concat(D.map((s) => s.mode)),
      'dl-role': STATIC_LISTS['dl-role'].concat(flat(M.map((s) => s.approvers.map((a) => a.role))))
    };
    $('#datalists').innerHTML = Object.keys(lists).map((id) =>
      `<datalist id="${id}">${uniq(lists[id]).map((v) => `<option value="${esc(v)}"></option>`).join('')}</datalist>`).join('');
  }

  const form = $('#form');
  form.addEventListener('submit', (e) => e.preventDefault());
  form.addEventListener('input', (e) => {
    const el = e.target, k = el.dataset.k;
    if (!k) return;
    const v = el.type === 'checkbox' ? el.checked : el.value;
    if (k === 'date') relinkDates(cur.date, v);
    setPath(cur, k, v);
    if (el.type === 'checkbox') updateDeps();
    changed();
  });
  form.addEventListener('change', (e) => {   // ID numbers are kept in capitals
    const el = e.target;
    if (el.classList.contains('upper') && el.value !== el.value.toUpperCase()) {
      el.value = el.value.toUpperCase(); setPath(cur, el.dataset.k, el.value); changed();
    }
  });
  // Dates that matched the document date follow it when it changes.
  function relinkDates(old, nw) {
    T().follow(cur).forEach((k) => { if (getPath(cur, k) === old) setPath(cur, k, nw); });
    $$('#form-body input[type="date"]').forEach((el) => { if (el.dataset.k !== 'date') el.value = getPath(cur, el.dataset.k) || ''; });
  }
  form.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.type) switchType(t.dataset.type);
    else if (t.dataset.remove) {
      const [key, i] = t.dataset.remove.split('.');
      cur[key].splice(+i, 1); renderList(key); changed();
    } else if (t.dataset.add) {
      const key = t.dataset.add, def = T().lists[key];
      if (def.max && cur[key].length >= def.max) return;
      cur[key].push(def.blank()); renderList(key); changed();
      const rows = $$(`[data-list="${key}"] .list-row`), first = rows.length && rows[rows.length - 1].querySelector('input');
      if (first) first.focus();
    } else if (t.id === 'btn-paste') addList();
    else if (t.dataset.sign) openPad(t.dataset.sign, t.closest('[data-sig]').dataset.sigTitle);
    else if (t.dataset.unsign) { setPath(cur, t.dataset.unsign, null); renderSigs(); changed(); }
  });

  // A pasted or typed list: one item per line, each line becomes its own row.
  const LIST_MAX = 100;
  const UNITS = 'pcs|pc|pieces|boxes|box|packs|pack|sets|set|cartons|carton|bundles|bundle|rolls|roll|kg';
  function listLines(text) {
    return text.split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim()
        .replace(/^(?:[-*\u2022\u2023\u25AA\u25CF\u2013\u2014]|\d{1,3}[.)])\s+/, '').trim())   // drop list bullets and "1." numbering
      .filter(Boolean);
  }
  function parseQty(line) {   // "20 x Caps", "Caps x 20", "Caps - 20 pcs", "20 pcs Caps"
    let m = /^(\d+(?:\.\d+)?)\s*[x\u00D7*]\s*(.+)$/i.exec(line);
    if (m) return { qty: m[1], desc: m[2] };
    m = /^(.+?)\s*[x\u00D7*]\s*(\d+(?:\.\d+)?)$/i.exec(line);
    if (m && !/\d$/.test(m[1])) return { qty: m[2], desc: m[1] };
    m = new RegExp('^(.+?)\\s*[-\u2013:]\\s*(\\d+(?:\\.\\d+)?)\\s*(' + UNITS + ')$', 'i').exec(line);
    if (m) return { qty: m[2], desc: m[1], unit: m[3].toLowerCase() };
    m = new RegExp('^(\\d+(?:\\.\\d+)?)\\s*(' + UNITS + ')\\s+(.+)$', 'i').exec(line);
    if (m) return { qty: m[1], desc: m[3], unit: m[2].toLowerCase() };
    return { desc: line };
  }
  function addList() {
    const box = $('#paste-list'), lines = listLines(box.value);
    if (!lines.length) { toast('Type or paste a list first: one item per line.'); box.focus(); return; }
    const use = lines.slice(0, LIST_MAX), def = T().lists.items;
    const main = cur.type === 'dispatch' ? 'desc' : 'item';
    let n = 0;
    const fill = (row, line) => {
      if (cur.type === 'dispatch') { const p = parseQty(line); row.desc = p.desc; if (p.qty) row.qty = p.qty; if (p.unit) row.unit = p.unit; }
      else row.item = line;
    };
    cur.items.forEach((it) => { if (n < use.length && !has(it[main])) fill(it, use[n++]); });   // fill the empty rows first
    while (n < use.length) { const row = def.blank(); fill(row, use[n++]); cur.items.push(row); }
    box.value = '';
    renderList('items'); changed();
    toast(lines.length > LIST_MAX ? `Added the first ${LIST_MAX} lines. Add the rest in a second go.`
      : use.length === 1 ? '1 item added.' : use.length + ' items added.');
  }
  form.addEventListener('keydown', (e) => {   // Ctrl+Enter or Cmd+Enter adds the list
    if (e.target.id === 'paste-list' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addList(); }
  });
  $$('[data-paper]').forEach((b) => b.addEventListener('click', () => {
    cur.paper = prefs.paper = b.dataset.paper; savePrefs(); paperButtons(); changed();
  }));
  $('#btn-toggle').addEventListener('click', () => {
    const m = $('#main'), v = m.dataset.view === 'edit' ? 'preview' : 'edit';
    m.dataset.view = v; $('#btn-toggle').textContent = v === 'edit' ? 'Preview' : 'Edit';
    window.scrollTo(0, 0);
  });

  // ---------- switching documents
  function show(doc, message) {
    touched = true;
    if (saveTimer) persist();
    active = doc.type; open[active] = doc; cur = doc;
    persist(); fillForm(); renderPreview();
    window.scrollTo(0, 0);
    if (message) toast(message);
  }
  function switchType(t) {
    if (!TYPES[t] || t === cur.type) return;
    show(open[t] || newDoc(t));
  }
  function duplicate(s) {
    const c = clone(s);
    Object.assign(c, { id: uid(), created: Date.now(), updated: Date.now(), exported: null });
    return { doc: c, msg: TYPES[c.type].duplicate(c, today()) };
  }
  const dlgNew = $('#dlg-new');
  $('#btn-new').addEventListener('click', () => { dlgNew.showModal(); const b = $(`[data-new="${cur.type}"]`); if (b) b.focus(); });
  dlgNew.addEventListener('click', (e) => {
    const b = e.target.closest('[data-new]');
    if (b) { dlgNew.close(); show(newDoc(b.dataset.new), TYPES[b.dataset.new].label + ' started.'); }
  });

  // ---------- saved documents
  const dlgSaved = $('#dlg-saved');
  let filter = 'all';
  function renderSaved() {
    const q = $('#saved-search').value.trim().toLowerCase();
    $$('[data-filter]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === filter)));
    const list = docs.slice().sort((a, b) => b.updated - a.updated)
      .filter((s) => (filter === 'all' || s.type === filter) && (!q || (T(s).title(s) + ' ' + T(s).search(s)).toLowerCase().includes(q)));
    const none = q ? 'Nothing matches your search.' : filter === 'all' ? 'Documents you fill in are saved here automatically.' : 'No ' + TYPES[filter].plural.toLowerCase() + ' saved yet.';
    $('#saved-list').innerHTML = list.length ? list.map((s) => `
      <li class="${s.id === cur.id ? 'current' : ''}">
        <button type="button" class="saved-open" data-open="${s.id}">
          <span class="saved-title"><span class="tag type">${T(s).tag}</span><b>${esc(T(s).title(s))}</b>${s.exported ? '<span class="tag">PDF</span>' : ''}</span>
          <span class="saved-sub">${esc(T(s).sub(s) || 'No details yet')}</span>
        </button>
        <button type="button" class="btn ghost small" data-dup="${s.id}" aria-label="Duplicate ${esc(T(s).title(s))}">Duplicate</button>
        <button type="button" class="icon-btn" data-del="${s.id}" aria-label="Delete ${esc(T(s).title(s))}">&times;</button>
      </li>`).join('') : `<li class="empty-list">${none}</li>`;
  }
  $('#btn-saved').addEventListener('click', () => { if (saveTimer) persist(); $('#saved-search').value = ''; renderSaved(); dlgSaved.showModal(); });
  $('#saved-search').addEventListener('input', renderSaved);
  $$('[data-filter]').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.filter; renderSaved(); }));
  $('#saved-new').addEventListener('click', () => { dlgSaved.close(); dlgNew.showModal(); });
  $('#saved-list').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const find = (id) => docs.find((s) => s.id === id);
    if (b.dataset.open) { dlgSaved.close(); show(find(b.dataset.open)); }
    else if (b.dataset.dup) { dlgSaved.close(); const r = duplicate(find(b.dataset.dup)); show(r.doc, r.msg); }
    else if (b.dataset.del) {
      const s = find(b.dataset.del);
      if (!(await ask('Delete this document?', `<p><b>${esc(T(s).title(s))}</b> will be deleted from your saved documents.</p>`, 'Delete', 'Cancel'))) return;
      docs = docs.filter((x) => x.id !== s.id);
      dropDoc(s.id); touched = true;
      if (open[s.type] && open[s.type].id === s.id) {
        open[s.type] = docs.filter((x) => x.type === s.type).sort((a, b2) => b2.updated - a.updated)[0] || null;
        if (s.id === cur.id) { cur = open[s.type] || (open[s.type] = newDoc(s.type)); fillForm(); renderPreview(); }
      }
      persist(); renderSaved();
      if (!dlgSaved.open) dlgSaved.showModal();
      toast('Deleted.');
    }
  });

  // ---------- menu: duplicate, blank form, my details, starting values, backup
  const dlgMenu = $('#dlg-menu');
  $('#btn-menu').addEventListener('click', () => {
    $$('[data-pref]').forEach((el) => { el.value = getPath(prefs, el.dataset.pref) || ''; });
    $('#m-blank').textContent = 'Download a blank ' + T().label.toLowerCase() + ' (PDF)';
    $('#m-dup').textContent = 'Duplicate this ' + T().label.toLowerCase();
    $('#m-note').textContent = mode === 'db'
      ? 'Your documents are saved to your Claude account, visible only to you, and open wherever you open this page signed in.'
      : 'Documents are saved in this browser only. Back them up to move them to another device.';
    dlgMenu.showModal();
  });
  $$('[data-pref]').forEach((el) => el.addEventListener('input', () => { setPath(prefs, el.dataset.pref, el.value); savePrefs(); }));
  // My details also fill the empty name fields of a document that has not been started yet.
  dlgMenu.addEventListener('close', () => {
    if (!isBlank(cur)) return;
    const me = prefs.me, fillIn = (o, k, v) => { if (o && !has(o[k]) && has(v)) { o[k] = v; return true; } return false; };
    let n = false;
    if (cur.type === 'dispatch') { n = [fillIn(cur.req, 'name', me.name), fillIn(cur.req, 'desig', me.desig), fillIn(cur.req, 'dept', me.dept), fillIn(cur.req, 'phone', me.phone), fillIn(cur, 'from', prefs.dispatchFrom)].some(Boolean); }
    else if (cur.type === 'handover') n = [fillIn(cur.hand, 'name', me.name), fillIn(cur.hand, 'desig', me.desig)].some(Boolean);
    else n = [fillIn(cur.from, 'name', me.name), fillIn(cur.from, 'desig', me.desig)].some(Boolean);
    if (n) { fillForm(); renderPreview(); }
  });
  $('#m-dup').addEventListener('click', () => { dlgMenu.close(); const r = duplicate(cur); show(r.doc, r.msg); });
  $('#m-blank').addEventListener('click', async () => {
    dlgMenu.close();
    const blank = normalise({ type: cur.type, paper: cur.paper });
    T().blankForm(blank);
    if (await saveFile(buildPDF(blank), T().label + ' - blank form.pdf')) toast('Blank form saved.');
  });
  $('#m-export').addEventListener('click', async () => {
    if (saveTimer) persist();
    dlgMenu.close();
    const blob = new Blob([JSON.stringify({ app: 'document-maker', version: 1, saved: new Date().toISOString(), docs: docs }, null, 1)], { type: 'application/json' });
    if (await saveFile(blob, 'Document Maker backup ' + today() + '.json')) toast(docs.length + (docs.length === 1 ? ' document' : ' documents') + ' backed up.');
  });
  $('#m-import').addEventListener('click', () => $('#m-import-file').click());
  $('#m-import-file').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const raw = Array.isArray(data) ? data : data.docs || data.sheets || [];   // .sheets: a Handover Sheet app backup
      const incoming = raw.filter((s) => s && s.id).map(normalise);
      let n = 0;
      incoming.forEach((s) => {
        const i = docs.findIndex((x) => x.id === s.id);
        if (i >= 0 && s.updated <= docs[i].updated) return;
        if (i < 0) docs.push(s); else docs[i] = s;
        if (s.id === cur.id) { cur = open[cur.type] = s; fillForm(); renderPreview(); }
        if (mode === 'db' && !isBlank(s)) dbWrite('d:' + s.id, () => remote.col.doc(s.id), s);
        n++;
      });
      touched = true; persist(); dlgMenu.close();
      toast(n ? n + (n === 1 ? ' document' : ' documents') + ' restored.' : 'Nothing new in that backup.');
    } catch (err) { toast('That file is not a Document Maker or Handover Sheet backup.'); }
  });

  // ---------- dialogs: close buttons, backdrop clicks, a yes/no helper
  $$('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
  [dlgSaved, dlgMenu, dlgNew].forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));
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
  const pad = { path: null, doc: null, strokes: [], live: null, frame: 0 };
  const SIG_W = 1 / 240;   // pen width as a share of the pad width
  function openPad(path, title) {
    pad.path = path; pad.doc = cur; pad.strokes = []; pad.live = null;
    $('#sign-title').textContent = title || 'Signature';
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
    dlgSign.close();
    if (pad.doc !== cur) return;   // the document changed underneath the pad
    const sig = exportSignature();
    setPath(cur, pad.path, sig);
    renderSigs(); changed();
    if (sig) toast('Signature added.');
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
  function buildPDF(d) {
    const doc = makeDoc(d.paper);
    L.toPDF(doc, L.layout(d, measure));
    doc.setProperties({ title: T(d).pdfTitle(d), subject: T(d).title(d), creator: 'Document Maker' });
    return doc.output('blob');
  }
  const fileName = (d) => T(d).file(d).replace(/[\\/:*?"<>|]+/g, '-');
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
  async function ready() {
    const m = T().missing(cur);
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
