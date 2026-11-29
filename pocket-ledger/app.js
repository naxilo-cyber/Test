/* Pocket Ledger: screens, forms and storage. Money and date logic lives in core.js. */
(() => {
  'use strict';
  const C = window.LedgerCore;
  const $ = (sel, el) => (el || document).querySelector(sel);
  const clone = v => JSON.parse(JSON.stringify(v));
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* ---------- state ---------- */

  const S = {
    ready: false,        // the store has answered
    confirmed: false,    // the latest data is confirmed by the store, not a cached copy
    slow: false,
    storeError: null,
    noStorage: false,
    book: null,
    months: {},
    view: 'home',
    ym: C.ymOf(C.todayStr()),
    filter: { type: 'all', cat: '', acc: '', q: '' },
    actLimit: 200,
    confirmErase: false
  };
  const Caps = { downloads: null };
  const VIEWS = ['home', 'activity', 'budgets', 'accounts', 'more'];
  const TITLES = { home: 'Overview', activity: 'Activity', budgets: 'Budgets', accounts: 'Accounts', more: 'Settings' };

  /* ---------- DOM helpers ---------- */

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) {
      for (const k in props) {
        const v = props[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
        else if (k in el && k !== 'list' && k !== 'form') { try { el[k] = v; } catch (e) { el.setAttribute(k, v); } }
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  const ICONS = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    swap: '<path d="M7 8h13l-3-3"/><path d="M17 16H4l3 3"/>',
    repeat: '<path d="M17 3l3 3-3 3"/><path d="M4 11V9a3 3 0 0 1 3-3h13"/><path d="M7 21l-3-3 3-3"/><path d="M20 13v2a3 3 0 0 1-3 3H4"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    alert: '<path d="M12 4 3 19h18L12 4z"/><path d="M12 10v4M12 16.5v.01"/>',
    clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
    search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
    chevron: '<path d="M9 6l6 6-6 6"/>'
  };
  function icon(name, cls) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('class', 'ic' + (cls ? ' ' + cls : ''));
    s.innerHTML = ICONS[name] || '';
    return s;
  }

  /* ---------- formatting ---------- */

  const fmt = {
    cache: {},
    get code() { return (S.book && S.book.currency) || 'USD'; },
    nf(key, opts) {
      const k = this.code + '|' + key;
      if (!this.cache[k]) {
        try {
          this.cache[k] = new Intl.NumberFormat(undefined, Object.assign({ style: 'currency', currency: this.code, currencyDisplay: 'narrowSymbol' }, opts));
        } catch (e) {
          this.cache[k] = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        }
      }
      return this.cache[k];
    },
    money(n) { return this.nf('m', {}).format(n); },
    signed(n) { return this.nf('s', { signDisplay: 'exceptZero' }).format(n); },
    short(n) { return this.nf('c', { notation: 'compact', maximumFractionDigits: 1 }).format(n); },
    get decimals() { return this.nf('m', {}).resolvedOptions().maximumFractionDigits; },
    plain(n) { return String(+Number(n).toFixed(this.decimals)); }
  };
  const mm = milli => fmt.money(C.fromMilli(milli));

  /* The decimal mark this reader's keypad types, so "12,500" is read the way they mean it. */
  let DECIMAL_MARK = '.';
  try { DECIMAL_MARK = (new Intl.NumberFormat().formatToParts(1.5).find(p => p.type === 'decimal') || {}).value === ',' ? ',' : '.'; } catch (e) { DECIMAL_MARK = '.'; }
  const readAmount = (text, allowNegative) => C.parseAmount(text, allowNegative, DECIMAL_MARK);

  function decimalsFor(currency) {
    try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency }).resolvedOptions().maximumFractionDigits; }
    catch (e) { return 2; }
  }

  const dUTC = s => { const a = s.split('-').map(Number); return new Date(Date.UTC(a[0], a[1] - 1, a[2])); };
  const df = opts => new Intl.DateTimeFormat(undefined, Object.assign({ timeZone: 'UTC' }, opts));
  const dfDay = df({ weekday: 'short', day: 'numeric', month: 'short' });
  const dfDayYear = df({ day: 'numeric', month: 'short', year: 'numeric' });
  const dfMonth = df({ month: 'long', year: 'numeric' });
  const dfMonthOnly = df({ month: 'long' });
  const dfMonShort = df({ month: 'short' });
  const dfMonShortYear = df({ month: 'short', year: 'numeric' });
  const monthLabel = ym => dfMonth.format(dUTC(ym + '-01'));
  const monthName = ym => dfMonthOnly.format(dUTC(ym + '-01'));
  function dayLabel(s) {
    const t = C.todayStr();
    if (s === t) return 'Today';
    if (s === C.addDays(t, -1)) return 'Yesterday';
    return s.slice(0, 4) === t.slice(0, 4) ? dfDay.format(dUTC(s)) : dfDayYear.format(dUTC(s));
  }
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

  /* ---------- lookups ---------- */

  const UNKNOWN_CAT = { name: 'Uncategorised', icon: '•', kind: 'e' };
  const catOf = id => (S.book.categories && S.book.categories[id]) || UNKNOWN_CAT;
  const accOf = id => (S.book.accounts && S.book.accounts[id]) || { name: 'Removed account', kind: 'other' };
  function sorted(map) {
    return Object.keys(map || {}).filter(id => map[id]).map(id => Object.assign({ id: id }, map[id]))
      .sort((a, b) => (a.order || 0) - (b.order || 0) || String(a.name).localeCompare(String(b.name)));
  }
  const cats = kind => sorted(S.book.categories).filter(c => c.kind === kind);
  const accounts = withArchived => sorted(S.book.accounts).filter(a => withArchived || !a.archived);
  const ACCOUNT_KINDS = { bank: ['Bank account', '🏦'], cash: ['Cash', '💵'], card: ['Credit card', '💳'], savings: ['Savings', '🪙'], other: ['Other', '📁'] };
  const kindOf = k => ACCOUNT_KINDS[k] || ACCOUNT_KINDS.other;
  const FREQ = { weekly: 'Every week', biweekly: 'Every 2 weeks', monthly: 'Every month', yearly: 'Every year' };

  const prefs = {
    read() { try { return JSON.parse(localStorage.getItem('pocket-ledger.prefs') || '{}') || {}; } catch (e) { return {}; } },
    set(patch) { try { localStorage.setItem('pocket-ledger.prefs', JSON.stringify(Object.assign(this.read(), patch))); } catch (e) { /* convenience only */ } }
  };

  /* ---------- storage ---------- */

  const LS_KEY = 'pocket-ledger.v1';

  async function withRetry(fn) {
    try { return await fn(); }
    catch (e) {
      if (e && e.code === 'unavailable') { await sleep(400 + Math.random() * 800); return fn(); }
      throw e;
    }
  }

  const Store = {
    mode: 'loading',   // 'cloud' saves to the viewer's private area of this page's database; 'local' to this browser
    inViewer: false,
    col: null,
    snap: null,
    pending: [],
    queues: {},
    existing: new Set(),
    created: new Set(),

    async init() {
      let db = null, user = null, uid = null;
      try {
        if (window.claude && typeof window.claude.use === 'function') {
          this.inViewer = true;
          const got = await Promise.all([window.claude.use('db'), window.claude.use('user'), window.claude.use('downloads')]);
          db = got[0]; user = got[1]; Caps.downloads = got[2];
          uid = user ? await user.id() : null;
        }
      } catch (e) { db = null; }
      if (db && uid) {
        try { this.col = db.collection('data/users/' + uid); } catch (e) { this.col = null; }
      }
      if (this.col) { this.mode = 'cloud'; this.listen(); }
      else { this.mode = 'local'; this.loadLocal(); }
    },

    listen() {
      const slow = setTimeout(() => { S.slow = true; render(); }, 10000);
      this.col.onSnapshot(snap => {
        this.snap = snap;
        if (!snap.metadata || !snap.metadata.fromCache) { clearTimeout(slow); S.slow = false; S.confirmed = true; }
        this.rebuild();
      }, err => {
        clearTimeout(slow);
        S.storeError = (err && err.code) || 'unavailable';
        render();
      });
    },

    /* Turn the latest snapshot into state, then re-apply changes still on their way to the store. */
    rebuild() {
      const st = { book: null, months: {} };
      const seen = new Set();
      const docs = (this.snap && this.snap.docs) || [];
      for (const d of docs) {
        const data = d.data();
        if (!data) continue;
        seen.add(d.id);
        if (d.id === 'book') st.book = clone(data);
        else if (d.id.slice(0, 2) === 'm-') st.months[d.id.slice(2)] = { tx: clone(data.tx || {}) };
      }
      this.existing = seen;
      for (const op of this.pending) op.apply(st);
      S.book = st.book;
      S.months = st.months;
      // A cached copy with a ledger in it is safe to show; an empty cached copy is not proof the ledger is empty.
      if (S.confirmed || st.book) S.ready = true;
      afterLoad();
      render();
    },

    run(op) {
      op.apply(S);
      render();
      if (this.mode === 'local') { this.saveLocal(); return Promise.resolve(); }
      this.pending.push(op);
      const done = () => { const i = this.pending.indexOf(op); if (i >= 0) this.pending.splice(i, 1); };
      return op.commit().then(done, err => { done(); recurPauseUntil = Date.now() + 60000; this.rebuild(); saveFailed(err); });
    },

    /* One write at a time per document. */
    enqueue(docId, fn) {
      const prev = this.queues[docId] || Promise.resolve();
      const next = prev.then(() => withRetry(fn));
      this.queues[docId] = next.catch(() => {});
      return next;
    },

    writeBook() {
      return this.enqueue('book', () => (S.book ? this.col.doc('book').set(clone(S.book)) : Promise.resolve()));
    },
    putBook(book) {
      return this.run({ apply: st => { st.book = clone(book); }, commit: () => this.writeBook() });
    },
    /* `mut` must give the same result when applied twice: create ids outside it. */
    saveBook(mut) {
      return this.run({ apply: st => { if (st.book) mut(st.book); }, commit: () => this.writeBook() });
    },

    /* Add, change or remove (null) entries of one month. */
    patchTx(ym, patch) {
      const docId = 'm-' + ym;
      return this.run({
        apply: st => {
          const m = st.months[ym] || (st.months[ym] = { tx: {} });
          for (const id in patch) m.tx[id] = patch[id] ? clone(patch[id]) : null;
        },
        commit: () => this.enqueue(docId, async () => {
          const ref = this.col.doc(docId);
          if (this.existing.has(docId) || this.created.has(docId)) {
            try { await ref.update({ tx: clone(patch) }); return; }
            catch (e) { if (!e || e.code !== 'invalid_argument') throw e; }
          }
          await ref.set({ tx: clone((S.months[ym] && S.months[ym].tx) || patch) });
          this.created.add(docId);
        })
      });
    },

    setMonth(ym, tx) {
      const docId = 'm-' + ym;
      return this.run({
        apply: st => { st.months[ym] = { tx: clone(tx) }; },
        commit: () => this.enqueue(docId, async () => {
          await this.col.doc(docId).set({ tx: clone(tx) });
          this.created.add(docId);
        })
      });
    },

    eraseAll() {
      if (this.mode === 'local') {
        S.book = null; S.months = {};
        try { localStorage.removeItem(LS_KEY); } catch (e) { /* nothing stored */ }
        render();
        return Promise.resolve();
      }
      const ids = Array.from(new Set([...this.existing, ...this.created]));
      this.created = new Set();
      return this.run({
        apply: st => { st.book = null; st.months = {}; },
        commit: () => Promise.all(ids.map(id => this.enqueue(id, () => this.col.doc(id).delete())))
      });
    },

    loadLocal() {
      let st = null;
      try { st = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch (e) { S.noStorage = true; }
      S.book = (st && st.book) || null;
      S.months = (st && st.months) || {};
      S.ready = true;
      S.confirmed = true;
      afterLoad();
      render();
    },
    saveLocal() {
      try { localStorage.setItem(LS_KEY, JSON.stringify({ book: S.book, months: S.months })); }
      catch (e) {
        if (!S.noStorage) { S.noStorage = true; toast('This browser is not keeping your entries. Download a backup from Settings.'); }
      }
    }
  };

  function saveFailed(err) {
    const code = err && err.code;
    if (code === 'quota_exceeded') toast('Storage for this page is full. Export a backup, then erase older data.');
    else if (code === 'revoked' || code === 'not_granted') toast('This view can no longer save. Reload the page.');
    else toast('That was not saved. Check your connection and try again.');
  }

  function afterLoad() {
    if (S.book && S.confirmed) runRecurring();
  }

  /* ---------- repeating entries ---------- */

  let recurPauseUntil = 0;   // after a failed save, wait before trying to post due entries again
  function runRecurring() {
    if (Date.now() < recurPauseUntil) return;
    const recs = (S.book && S.book.recurring) || {};
    const today = C.todayStr();
    const patches = {}, nexts = {};
    let posted = 0;
    for (const id in recs) {
      const rec = recs[id];
      if (!rec || !rec.active || !C.isDate(rec.next) || rec.next > today) continue;
      const due = C.dueDates(rec, today, 60);
      for (const d of due.dates) {
        const ym = C.ymOf(d), txid = 'r_' + id + '_' + d.split('-').join('');
        const tx = S.months[ym] && S.months[ym].tx;
        if (tx && txid in tx) continue;   // already posted, or posted and then deleted
        (patches[ym] || (patches[ym] = {}))[txid] = {
          d: d, t: rec.t, a: rec.a, c: rec.c || null, acc: rec.acc, to: rec.to || null,
          n: rec.name || '', ts: Date.now(), s: rec.s || null, r: id
        };
        posted++;
      }
      nexts[id] = due.next;
    }
    for (const ym in patches) Store.patchTx(ym, patches[ym]);
    if (Object.keys(nexts).length) {
      Store.saveBook(b => {
        for (const id in nexts) {
          const r = b.recurring && b.recurring[id];
          if (r && r.next < nexts[id]) r.next = nexts[id];
        }
      });
    }
    if (posted) toast('Added ' + plural(posted, 'repeating entry', 'repeating entries') + ' that came due');
  }

  /* ---------- toast ---------- */

  let toastTimer = 0;
  function toast(msg, action) {
    const el = h('div', { class: 'toast' }, h('span', { text: msg }),
      action ? h('button', { type: 'button', class: 'toast-act', text: action.label, onclick: () => { el.remove(); action.fn(); } }) : null);
    $('#toasts').replaceChildren(el);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.remove(), action ? 7000 : 3400);
  }

  /* ---------- sheet ---------- */

  let sheetEl = null;
  function closeSheet() {
    if (!sheetEl) return;
    sheetEl.remove();
    sheetEl = null;
    document.documentElement.classList.remove('sheet-open');
  }
  function openSheet(o) {
    closeSheet();
    const panel = h('form', {
      class: 'sheet' + (o.compact ? ' compact' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': o.title, novalidate: true,
      onsubmit: e => { e.preventDefault(); if (o.onAction) o.onAction(); }
    },
      h('div', { class: 'sheet-head' },
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', onclick: closeSheet }, icon('x')),
        h('h2', { class: 'sheet-title', text: o.title }),
        o.action ? h('button', { type: 'submit', class: 'btn primary small', text: o.action }) : h('span', { class: 'sheet-spacer' })),
      h('div', { class: 'sheet-body' }, o.body));
    sheetEl = h('div', { class: 'scrim', onclick: e => { if (e.target === sheetEl) closeSheet(); } }, panel);
    document.body.append(sheetEl);
    document.documentElement.classList.add('sheet-open');
    return panel;
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

  /* ---------- form pieces ---------- */

  function field(label, control, opts) {
    const o = opts || {};
    const id = control && control.id;
    return h('div', { class: 'field' + (o.cls ? ' ' + o.cls : '') },
      id && !o.group ? h('label', { for: id, text: label }) : h('span', { class: 'field-label', text: label }),
      control,
      o.hint ? h('p', { class: 'hint', text: o.hint }) : null);
  }
  function setError(fieldEl, msg) {
    clearError(fieldEl);
    fieldEl.classList.add('has-error');
    fieldEl.append(h('p', { class: 'err', role: 'alert', text: msg }));
  }
  function clearError(fieldEl) {
    fieldEl.classList.remove('has-error');
    const old = $('.err', fieldEl);
    if (old) old.remove();
  }
  function segmented(id, options, value, onChange) {
    const el = h('div', { class: 'seg', id: id, role: 'group' });
    const draw = v => {
      el.replaceChildren(...options.map(o => h('button', {
        type: 'button', text: o[1], 'aria-pressed': String(o[0] === v),
        onclick: () => { draw(o[0]); onChange(o[0]); }
      })));
    };
    draw(value);
    el.setValue = draw;
    return el;
  }
  function pickChip(iconText, label, on, onClick) {
    return h('button', { type: 'button', class: 'pick', 'aria-pressed': String(on), onclick: onClick },
      iconText ? h('span', { class: 'pick-ic', 'aria-hidden': 'true', text: iconText }) : null, label);
  }
  const option = (value, label, selected) => h('option', { value: value, text: label, selected: !!selected });

  /* The shared body of the entry form and the repeating-entry form. */
  function entryForm(init, mode) {
    const st = { t: init.t || 'e', c: init.c || null, acc: init.acc || null, to: init.to || null };
    const last = prefs.read();
    const amount = h('input', {
      id: 'f-amount', class: 'amount-input', type: 'text', inputMode: 'decimal', autocomplete: 'off',
      placeholder: '0', value: init.a ? fmt.plain(init.a) : '', enterKeyHint: 'done', 'aria-label': 'Amount'
    });
    const note = h('input', {
      id: 'f-note', type: 'text', maxLength: 80, autocomplete: 'off', value: init.n || init.name || '',
      placeholder: mode === 'rec' ? 'For example, Rent' : 'What was it? (optional)'
    });
    const date = h('input', { id: 'f-date', type: 'date', value: init.d || init.next || C.todayStr() });
    const catBox = h('div', { class: 'picks' }), accBox = h('div', { class: 'picks' }), toBox = h('div', { class: 'picks' });

    const F = {
      amount: h('div', { class: 'field' },
        h('div', { class: 'amount' }, h('span', { class: 'amount-cur', text: fmt.code }), amount)),
      cat: field('Category', catBox, { group: true }),
      acc: field('Account', accBox, { group: true }),
      to: field('To', toBox, { group: true }),
      date: field(mode === 'rec' ? 'Next date' : 'Date', date),
      note: field(mode === 'rec' ? 'Name' : 'Note', note)
    };
    amount.addEventListener('input', () => clearError(F.amount));

    function draw() {
      const isX = st.t === 'x';
      const kind = st.t === 'i' ? 'i' : 'e';
      const catList = cats(kind).filter(c => !c.archived || c.id === st.c);
      if (!isX && !(st.c && catOf(st.c).kind === kind && S.book.categories[st.c])) {
        const remembered = last['cat_' + kind];
        st.c = (catList.find(c => c.id === remembered) || catList[0] || {}).id || null;
      }
      F.cat.hidden = isX;
      catBox.replaceChildren(...catList.map(c => pickChip(c.icon, c.name, c.id === st.c, () => { st.c = c.id; clearError(F.cat); draw(); })));

      const accList = accounts(false).concat(accounts(true).filter(a => a.archived && (a.id === st.acc || a.id === st.to)));
      if (!st.acc || !S.book.accounts[st.acc]) st.acc = (accList.find(a => a.id === last.acc) || accList[0] || {}).id || null;
      $('.field-label', F.acc).textContent = isX ? 'From' : 'Account';
      accBox.replaceChildren(...accList.map(a => pickChip(kindOf(a.kind)[1], a.name, a.id === st.acc, () => {
        st.acc = a.id; if (st.to === a.id) st.to = null; clearError(F.acc); draw();
      })));
      F.to.hidden = !isX;
      if (isX) {
        const others = accList.filter(a => a.id !== st.acc);
        if (!st.to || st.to === st.acc || !S.book.accounts[st.to]) st.to = others.length === 1 ? others[0].id : null;
        if (others.length) toBox.replaceChildren(...others.map(a => pickChip(kindOf(a.kind)[1], a.name, a.id === st.to, () => { st.to = a.id; clearError(F.to); draw(); })));
        else toBox.replaceChildren(h('p', { class: 'hint', text: 'Add a second account to move money between them.' }));
      }
    }
    const type = segmented('f-type', [['e', 'Spent'], ['i', 'Income'], ['x', 'Transfer']], st.t, v => { st.t = v; draw(); });
    type.setAttribute('aria-label', 'Kind of entry');
    draw();

    return {
      nodes: [type, F.amount, F.cat, F.acc, F.to, F.date, F.note],
      focus() { amount.focus(); },
      read() {
        Object.keys(F).forEach(k => clearError(F[k]));
        const a = readAmount(amount.value);
        let ok = true;
        const bad = (f, msg) => { setError(f, msg); if (ok) f.scrollIntoView({ block: 'center' }); ok = false; };
        if (!(a > 0)) bad(F.amount, 'Enter an amount above zero.');
        if (st.t !== 'x' && !st.c) bad(F.cat, 'Pick a category.');
        if (!st.acc) bad(F.acc, 'Pick an account.');
        if (st.t === 'x' && (!st.to || st.to === st.acc)) bad(F.to, 'Pick the account the money goes to.');
        if (!C.isDate(date.value)) bad(F.date, 'Pick a date.');
        if (!ok) return null;
        return {
          t: st.t, a: C.roundTo(a, fmt.decimals), c: st.t === 'x' ? null : st.c, acc: st.acc,
          to: st.t === 'x' ? st.to : null, n: note.value.trim(), d: date.value
        };
      }
    };
  }

  /* ---------- entries ---------- */

  const stripTx = t => ({ d: t.d, t: t.t, a: t.a, c: t.c || null, acc: t.acc, to: t.to || null, n: t.n || '', ts: t.ts || Date.now(), s: t.s || null, r: t.r || null });

  function defaultDate() {
    const today = C.todayStr(), cur = C.ymOf(today);
    if (S.ym === cur) return today;
    return S.ym < cur ? C.dayIn(S.ym, 31) : S.ym + '-01';
  }

  function openTxSheet(init) {
    init = init || {};
    const editing = !!init.id;
    if (!accounts(false).length) { toast('Add an account first.'); go('accounts'); return; }
    const form = entryForm(Object.assign({ d: defaultDate() }, init), 'tx');
    const repeat = editing ? null : h('select', { id: 'f-repeat' },
      option('none', 'Does not repeat'), ...Object.keys(FREQ).map(k => option(k, FREQ[k])));
    openSheet({
      title: editing ? 'Edit entry' : 'New entry',
      action: 'Save',
      body: [
        form.nodes,
        repeat ? field('Repeat', repeat) : null,
        editing ? h('button', { type: 'button', class: 'btn danger block', text: 'Delete entry', onclick: () => { closeSheet(); deleteTx(init); } }) : null
      ],
      onAction() {
        const v = form.read();
        if (!v) return;
        const id = init.id || C.newId('t');
        const ym = C.ymOf(v.d);
        const tx = stripTx(Object.assign({}, v, { ts: init.ts, s: init.s, r: init.r }));
        if (editing && init.ym !== ym) Store.patchTx(init.ym, { [id]: null });
        Store.patchTx(ym, { [id]: tx });
        prefs.set(v.t === 'x' ? { acc: v.acc } : { acc: v.acc, ['cat_' + v.t]: v.c });
        if (repeat && repeat.value !== 'none') {
          const rid = C.newId('r'), day = Number(v.d.slice(8));
          const rec = {
            name: v.n || (v.t === 'x' ? 'Transfer' : catOf(v.c).name), t: v.t, a: v.a, c: v.c, acc: v.acc, to: v.to,
            freq: repeat.value, day: day, next: C.nextDate({ freq: repeat.value, day: day }, v.d), active: true, s: null
          };
          Store.saveBook(b => { (b.recurring || (b.recurring = {}))[rid] = clone(rec); });
          runRecurring();
        }
        closeSheet();
        if (ym !== S.ym) toast('Saved to ' + monthLabel(ym), { label: 'View', fn: () => { S.ym = ym; render(); } });
        else toast(editing ? 'Saved' : 'Added');
      }
    });
    if (!editing) setTimeout(() => form.focus(), 80);
  }

  function deleteTx(t) {
    Store.patchTx(t.ym, { [t.id]: null });
    toast('Entry deleted', { label: 'Undo', fn: () => Store.patchTx(t.ym, { [t.id]: stripTx(t) }) });
  }

  function txRow(t) {
    const isX = t.t === 'x';
    const cat = isX ? null : catOf(t.c);
    const title = t.n || (isX ? 'Transfer' : cat.name);
    const sub = isX ? accOf(t.acc).name + ' → ' + accOf(t.to).name : (t.n ? cat.name + ' · ' : '') + accOf(t.acc).name;
    const amt = isX ? fmt.money(t.a) : fmt.signed(t.t === 'i' ? t.a : -t.a);
    return h('button', { type: 'button', class: 'row', onclick: () => openTxSheet(t) },
      h('span', { class: 'row-ic', 'aria-hidden': 'true' }, isX ? icon('swap') : cat.icon),
      h('span', { class: 'row-main' },
        h('span', { class: 'row-t', text: title }),
        h('span', { class: 'row-s' }, sub, t.r ? [' ', icon('repeat', 'ic-inline')] : null)),
      h('span', { class: 'row-amt ' + (isX ? 'is-x' : t.t === 'i' ? 'is-in' : 'is-out'), text: amt }));
  }

  /* ---------- shared view pieces ---------- */

  function section(title, action, ...body) {
    return h('section', { class: 'sec' },
      h('div', { class: 'sec-head' }, h('h2', { class: 'sec-title', text: title }), action || null),
      body);
  }
  const linkBtn = (label, fn) => h('button', { type: 'button', class: 'link', text: label, onclick: fn });
  const empty = (title, text) => h('div', { class: 'empty' }, h('strong', { text: title }), text ? h('span', { text: text }) : null);

  function chip(state, label) {
    const ic = state === 'ok' ? 'check' : state === 'pace' ? 'clock' : 'alert';
    return h('span', { class: 'chip', dataset: { state: state === 'pace' ? 'near' : state } }, icon(ic), label);
  }

  function meter(spent, limit, pace) {
    const state = C.budgetState(spent, limit);
    const pct = limit > 0 ? Math.max(0, Math.min(100, (spent / limit) * 100)) : 0;
    return h('div', {
      class: 'meter', dataset: { state: state }, role: 'img',
      'aria-label': Math.round(limit > 0 ? (spent / limit) * 100 : 0) + '% of budget used'
    },
      h('span', { class: 'meter-fill', style: 'width:' + pct.toFixed(1) + '%' }),
      pace != null && pace > 0 && pace < 1 ? h('span', { class: 'meter-tick', style: 'left:' + (pace * 100).toFixed(1) + '%', title: 'Where an even pace would be today' }) : null);
  }

  /* What to say about a budget line: over, close, running ahead of the calendar, or fine. */
  function budgetVerdict(spent, limit, ym) {
    const state = C.budgetState(spent, limit);
    const today = C.todayStr(), isCur = ym === C.ymOf(today);
    const pace = C.paceFraction(ym, today);
    if (state === 'over') return chip('over', 'Over by ' + fmt.money(spent - limit));
    if (state === 'near') return chip('near', fmt.money(limit - spent) + ' left');
    if (isCur && spent / limit > pace + 0.1) return chip('pace', 'Ahead of pace');
    return chip('ok', isCur ? 'On track' : 'Within budget');
  }

  function budgetTotals(ym) {
    const sum = C.monthSummary(S.months, ym);
    const budgets = S.book.budgets || {};
    const lines = cats('e').filter(c => budgets[c.id] > 0).map(c => ({ cat: c, limit: budgets[c.id], spent: C.fromMilli(sum.byCat[c.id] || 0) }));
    let limit = 0, spent = 0;
    for (const l of lines) { limit += C.toMilli(l.limit); spent += C.toMilli(l.spent); }
    return { sum: sum, lines: lines, limit: C.fromMilli(limit), spent: C.fromMilli(spent) };
  }

  /* ---------- overview ---------- */

  function viewHome() {
    const today = C.todayStr(), cur = C.ymOf(today);
    const bt = budgetTotals(S.ym), sum = bt.sum;
    const bal = C.balances(S.book, S.months);
    let total = 0;
    for (const id in bal) total += bal[id];
    const totalStr = mm(total);
    const len = totalStr.length <= 10 ? 's' : totalStr.length <= 13 ? 'm' : totalStr.length <= 16 ? 'l' : 'xl';
    const stats = [['Income', mm(sum.income)], ['Spent', mm(sum.expense)], ['Net', fmt.signed(C.fromMilli(sum.net))]];
    const stack = stats.some(s => s[1].length > 10);
    const out = [];

    out.push(h('section', { class: 'cover', 'aria-label': 'Balance' },
      h('p', { class: 'cover-label', text: 'Total balance' }),
      h('p', { class: 'cover-hero', dataset: { len: len }, text: totalStr }),
      h('p', { class: 'cover-month', text: monthLabel(S.ym) }),
      h('dl', { class: 'cover-stats' + (stack ? ' is-stacked' : '') },
        stats.map(s => h('div', { class: 'stat' }, h('dt', { text: s[0] }), h('dd', { text: s[1] }))))));

    if (S.book.sample) {
      out.push(h('div', { class: 'banner' },
        h('span', { text: 'These are sample figures so you can look around.' }),
        h('button', { type: 'button', class: 'btn small', text: 'Clear them and start mine', onclick: clearSample })));
    }
    if (Store.mode === 'local' && Store.inViewer && !prefs.read().localSeen) {
      out.push(h('div', { class: 'banner' },
        h('span', { text: 'Account storage is not available in this view, so entries are kept in this browser only.' }),
        h('button', { type: 'button', class: 'btn small', text: 'Got it', onclick: () => { prefs.set({ localSeen: 1 }); render(); } })));
    }

    // Budgets at a glance
    if (bt.lines.length) {
      const pace = S.ym === cur ? C.paceFraction(S.ym, today) : null;
      const left = C.daysInMonth(S.ym) - Number(today.slice(8));
      out.push(section('Budgets', linkBtn('Details', () => go('budgets')),
        h('div', { class: 'panel pad bsum' },
          h('div', { class: 'bsum-top' },
            h('p', { class: 'bsum-fig' }, h('b', { text: fmt.money(bt.spent) }), ' of ' + fmt.money(bt.limit)),
            budgetVerdict(bt.spent, bt.limit, S.ym)),
          meter(bt.spent, bt.limit, pace),
          h('p', { class: 'hint', text: S.ym === cur ? (left === 0 ? 'Last day of the month.' : plural(left, 'day', 'days') + ' left. The mark shows an even pace.') : 'Budgeted categories in ' + monthLabel(S.ym) + '.' }))));
    } else {
      out.push(section('Budgets', null,
        h('div', { class: 'panel pad prompt' },
          h('p', { text: 'Set a monthly limit for groceries, eating out or anything else, and see how each month is pacing.' }),
          h('button', { type: 'button', class: 'btn', text: 'Set budgets', onclick: () => openBudgetSheet() }))));
    }

    // Where it went: ranked bars, one hue, largest first
    const ranked = Object.keys(sum.byCat).map(id => ({ id: id, v: sum.byCat[id] })).filter(r => r.v > 0).sort((a, b) => b.v - a.v);
    let rankBody;
    if (!ranked.length) {
      rankBody = empty('No spending recorded in ' + monthName(S.ym), 'Tap + to add what you spent.');
    } else {
      const top = ranked.slice(0, 6), rest = ranked.slice(6);
      const max = top[0].v;
      const rows = top.map(r => {
        const c = catOf(r.id);
        return h('button', { type: 'button', class: 'rank-row', onclick: () => { S.filter = { type: 'e', cat: r.id, acc: '', q: '' }; go('activity'); } },
          h('span', { class: 'rank-ic', 'aria-hidden': 'true', text: c.icon }),
          h('span', { class: 'rank-name' }, c.name, h('span', { class: 'rank-share', text: ' ' + Math.round((r.v / sum.expense) * 100) + '%' })),
          h('span', { class: 'rank-amt', text: mm(r.v) }),
          h('span', { class: 'rank-bar' }, h('i', { style: 'width:' + ((r.v / max) * 100).toFixed(1) + '%' })));
      });
      if (rest.length) {
        const v = rest.reduce((a, r) => a + r.v, 0);
        rows.push(h('div', { class: 'rank-row is-rest' },
          h('span', { class: 'rank-ic', 'aria-hidden': 'true', text: '…' }),
          h('span', { class: 'rank-name' }, plural(rest.length, 'other category', 'other categories'), h('span', { class: 'rank-share', text: ' ' + Math.round((v / sum.expense) * 100) + '%' })),
          h('span', { class: 'rank-amt', text: mm(v) }),
          h('span', { class: 'rank-bar' }, h('i', { style: 'width:' + Math.min(100, (v / max) * 100).toFixed(1) + '%' }))));
      }
      rankBody = h('div', { class: 'rank' }, rows);
    }
    out.push(section('Where it went', null, h('div', { class: 'panel' }, rankBody)));

    // Spending by month: the month on screen stands out, the rest stay quiet
    const end = (S.ym <= cur && S.ym >= C.addMonths(cur, -5)) ? cur : S.ym;
    const series = [];
    for (let i = 5; i >= 0; i--) {
      const ym = C.addMonths(end, -i);
      series.push({ ym: ym, v: C.monthSummary(S.months, ym).expense });
    }
    const peak = Math.max.apply(null, series.map(p => p.v));
    out.push(section('Spending by month', null,
      h('div', { class: 'panel' },
        h('div', { class: 'cols', role: 'group', 'aria-label': 'Spending in each of six months' },
          series.map(p => h('button', {
            type: 'button', class: 'col', 'aria-pressed': String(p.ym === S.ym),
            'aria-label': monthLabel(p.ym) + ': spent ' + mm(p.v),
            onclick: () => { S.ym = p.ym; render(); }
          },
            h('span', { class: 'col-val', text: p.ym === S.ym ? fmt.short(C.fromMilli(p.v)) : '' }),
            h('span', { class: 'col-plot' }, h('i', { style: 'height:' + (peak > 0 && p.v > 0 ? Math.max(3, (p.v / peak) * 100) : 0).toFixed(1) + '%' })),
            h('span', { class: 'col-lab', text: dfMonShort.format(dUTC(p.ym + '-01')) })))))));

    // Latest entries
    const latest = C.listTx(S.months, S.ym).slice(0, 5);
    out.push(section('Latest', latest.length ? linkBtn('See all', () => { S.filter = { type: 'all', cat: '', acc: '', q: '' }; go('activity'); }) : null,
      h('div', { class: 'panel' }, latest.length ? h('div', { class: 'rows' }, latest.map(txRow)) : empty('Nothing in ' + monthName(S.ym) + ' yet', 'Entries you add will show up here.'))));
    return out;
  }

  /* ---------- activity ---------- */

  function activityList() {
    const f = S.filter, q = f.q.trim().toLowerCase();
    let list = C.listTx(S.months, q ? null : S.ym);
    if (f.type !== 'all') list = list.filter(t => t.t === f.type);
    if (f.cat) list = list.filter(t => t.c === f.cat);
    if (f.acc) list = list.filter(t => t.acc === f.acc || t.to === f.acc);
    if (q) {
      list = list.filter(t => [t.n, t.t === 'x' ? 'transfer' : catOf(t.c).name, accOf(t.acc).name, t.to ? accOf(t.to).name : '', fmt.plain(t.a), t.d]
        .join(' ').toLowerCase().indexOf(q) >= 0);
    }
    return list;
  }

  function mountActivity(root) {
    const types = segmented('f-kind', [['all', 'All'], ['e', 'Spent'], ['i', 'Income'], ['x', 'Transfers']], S.filter.type,
      v => { S.filter.type = v; S.actLimit = 200; updateActivity(); });
    types.setAttribute('aria-label', 'Kind of entry');
    root.replaceChildren(
      h('div', { class: 'toolbar' },
        h('label', { class: 'search' }, icon('search'),
          h('input', {
            id: 'q', type: 'search', placeholder: 'Search every month', autocomplete: 'off', 'aria-label': 'Search entries', value: S.filter.q,
            oninput: e => { S.filter.q = e.target.value; S.actLimit = 200; updateActivity(); }
          })),
        types,
        h('div', { class: 'filters' },
          h('select', { id: 'f-cat', 'aria-label': 'Category', onchange: e => { S.filter.cat = e.target.value; updateActivity(); } }),
          h('select', { id: 'f-acc', 'aria-label': 'Account', onchange: e => { S.filter.acc = e.target.value; updateActivity(); } }))),
      h('div', { id: 'act-list', class: 'act-list' }));
    updateActivity();
  }

  function updateActivity() {
    const f = S.filter;
    $('#f-kind').setValue(f.type);
    const q = $('#q');
    if (document.activeElement !== q && q.value !== f.q) q.value = f.q;
    $('#f-cat').replaceChildren(option('', 'All categories', !f.cat),
      h('optgroup', { label: 'Spending' }, cats('e').map(c => option(c.id, c.icon + ' ' + c.name, c.id === f.cat))),
      h('optgroup', { label: 'Income' }, cats('i').map(c => option(c.id, c.icon + ' ' + c.name, c.id === f.cat))));
    $('#f-acc').replaceChildren(option('', 'All accounts', !f.acc), ...accounts(true).map(a => option(a.id, a.name, a.id === f.acc)));

    const list = activityList();
    const searching = !!f.q.trim();
    const filtered = searching || f.type !== 'all' || f.cat || f.acc;
    const clear = () => { S.filter = { type: 'all', cat: '', acc: '', q: '' }; updateActivity(); };
    const kids = [];
    if (!list.length) {
      kids.push(h('div', { class: 'panel' }, filtered
        ? empty('Nothing matches', 'Try another search, or clear the filters.')
        : empty('No entries in ' + monthLabel(S.ym), 'Tap + to record what you spent or received.')));
      if (filtered) kids.push(h('button', { type: 'button', class: 'btn', text: 'Clear filters', onclick: clear }));
    } else {
      let inc = 0, exp = 0;
      for (const t of list) { if (t.t === 'i') inc += C.toMilli(t.a); else if (t.t === 'e') exp += C.toMilli(t.a); }
      kids.push(h('p', { class: 'tally' },
        plural(list.length, 'entry', 'entries') + (searching ? ' across every month' : '') + ' · Spent ' + mm(exp) + ' · Income ' + mm(inc),
        filtered ? [' · ', linkBtn('Clear filters', clear)] : null));
      const shown = list.slice(0, S.actLimit);
      let day = null, rows = null, net = 0, head = null;
      const flush = () => { if (head) head.lastChild.textContent = net ? fmt.signed(C.fromMilli(net)) : ''; };
      for (const t of shown) {
        if (t.d !== day) {
          flush();
          day = t.d; net = 0;
          head = h('div', { class: 'day-h' }, h('span', { text: dayLabel(t.d) }), h('span', { class: 'day-net' }));
          rows = h('div', { class: 'rows' });
          kids.push(h('section', { class: 'day' }, head, h('div', { class: 'panel' }, rows)));
        }
        if (t.t === 'i') net += C.toMilli(t.a); else if (t.t === 'e') net -= C.toMilli(t.a);
        rows.append(txRow(t));
      }
      flush();
      if (list.length > shown.length) {
        kids.push(h('button', { type: 'button', class: 'btn', text: 'Show ' + Math.min(200, list.length - shown.length) + ' more', onclick: () => { S.actLimit += 200; updateActivity(); } }));
      }
    }
    $('#act-list').replaceChildren(...kids);
  }

  /* ---------- budgets ---------- */

  function viewBudgets() {
    const today = C.todayStr(), cur = C.ymOf(today);
    const bt = budgetTotals(S.ym);
    if (!bt.lines.length) {
      return [h('div', { class: 'panel pad prompt' },
        h('p', { class: 'prompt-title', text: 'No budgets yet' }),
        h('p', { text: 'A budget is a monthly limit for one category. Each month starts again from zero, and the meter shows how much of the limit is used.' }),
        h('button', { type: 'button', class: 'btn primary', text: 'Set budgets', onclick: () => openBudgetSheet() }))];
    }
    const pace = S.ym === cur ? C.paceFraction(S.ym, today) : null;
    const out = [];
    out.push(h('div', { class: 'panel pad bsum' },
      h('div', { class: 'bsum-top' },
        h('p', { class: 'bsum-fig' }, h('b', { text: fmt.money(bt.spent) }), ' of ' + fmt.money(bt.limit)),
        budgetVerdict(bt.spent, bt.limit, S.ym)),
      meter(bt.spent, bt.limit, pace),
      h('p', { class: 'hint', text: bt.spent <= bt.limit ? fmt.money(bt.limit - bt.spent) + ' left across budgeted categories in ' + monthName(S.ym) + '.' : 'Budgeted categories are ' + fmt.money(bt.spent - bt.limit) + ' over in ' + monthName(S.ym) + '.' })));

    const lines = bt.lines.slice().sort((a, b) => b.spent / b.limit - a.spent / a.limit);
    out.push(section('By category', linkBtn('Edit budgets', () => openBudgetSheet()),
      h('div', { class: 'panel' }, lines.map(l => h('div', { class: 'brow' },
        h('span', { class: 'rank-ic', 'aria-hidden': 'true', text: l.cat.icon }),
        h('span', { class: 'rank-name', text: l.cat.name }),
        h('span', { class: 'rank-amt' }, fmt.money(l.spent), h('span', { class: 'rank-share', text: ' / ' + fmt.money(l.limit) })),
        meter(l.spent, l.limit, pace),
        h('span', { class: 'brow-foot' }, budgetVerdict(l.spent, l.limit, S.ym),
          linkBtn('See entries', () => { S.filter = { type: 'e', cat: l.cat.id, acc: '', q: '' }; go('activity'); })))))));

    const budgets = S.book.budgets || {};
    const loose = Object.keys(bt.sum.byCat).filter(id => !(budgets[id] > 0) && bt.sum.byCat[id] > 0)
      .map(id => ({ id: id, v: bt.sum.byCat[id] })).sort((a, b) => b.v - a.v);
    if (loose.length) {
      out.push(section('Spending without a budget', null,
        h('div', { class: 'panel' }, h('div', { class: 'rows' }, loose.map(r => {
          const c = catOf(r.id);
          return h('button', { type: 'button', class: 'row', onclick: () => openBudgetSheet(r.id) },
            h('span', { class: 'row-ic', 'aria-hidden': 'true', text: c.icon }),
            h('span', { class: 'row-main' }, h('span', { class: 'row-t', text: c.name }), h('span', { class: 'row-s', text: 'Tap to set a limit' })),
            h('span', { class: 'row-amt', text: mm(r.v) }));
        })))));
    }
    return out;
  }

  function openBudgetSheet(focusId) {
    const budgets = S.book.budgets || {};
    const inputs = {};
    const rows = cats('e').filter(c => !c.archived || budgets[c.id] > 0).map(c => {
      const input = h('input', {
        id: 'b-' + c.id, type: 'text', inputMode: 'decimal', autocomplete: 'off', placeholder: 'No limit',
        value: budgets[c.id] > 0 ? fmt.plain(budgets[c.id]) : '', 'aria-label': c.name + ' monthly limit'
      });
      inputs[c.id] = input;
      return h('div', { class: 'brow-edit' },
        h('label', { for: 'b-' + c.id }, h('span', { class: 'rank-ic', 'aria-hidden': 'true', text: c.icon }), c.name),
        input);
    });
    openSheet({
      title: 'Monthly budgets',
      action: 'Save',
      body: [h('p', { class: 'hint', text: 'Limits are in ' + fmt.code + ' per month. Leave a category empty for no limit.' }), h('div', { class: 'bedit' }, rows)],
      onAction() {
        const next = {};
        for (const id in inputs) {
          const raw = inputs[id].value.trim();
          if (!raw) continue;
          const v = readAmount(raw);
          if (!(v >= 0)) { inputs[id].focus(); toast('That limit is not a number.'); return; }
          if (v > 0) next[id] = C.roundTo(v, fmt.decimals);
        }
        Store.saveBook(b => { b.budgets = clone(next); b.sampleBudgets = false; });
        closeSheet();
        toast('Budgets saved');
      }
    });
    if (focusId && inputs[focusId]) setTimeout(() => { inputs[focusId].focus(); inputs[focusId].scrollIntoView({ block: 'center' }); }, 80);
  }

  /* ---------- accounts ---------- */

  function accountUse(id) {
    let n = 0;
    C.eachTx(S.months, t => { if (t.acc === id || t.to === id) n++; });
    const recs = (S.book && S.book.recurring) || {};
    for (const r in recs) if (recs[r] && (recs[r].acc === id || recs[r].to === id)) n++;
    return n;
  }

  function viewAccounts() {
    const bal = C.balances(S.book, S.months);
    const all = accounts(true), live = all.filter(a => !a.archived), old = all.filter(a => a.archived);
    let total = 0;
    for (const id in bal) total += bal[id];
    const row = a => h('button', { type: 'button', class: 'row', onclick: () => openAccountSheet(a) },
      h('span', { class: 'row-ic', 'aria-hidden': 'true', text: kindOf(a.kind)[1] }),
      h('span', { class: 'row-main' }, h('span', { class: 'row-t', text: a.name }), h('span', { class: 'row-s', text: kindOf(a.kind)[0] })),
      h('span', { class: 'row-amt' + ((bal[a.id] || 0) < 0 ? ' is-neg' : ''), text: mm(bal[a.id] || 0) }));
    const out = [];
    out.push(h('div', { class: 'net' }, h('span', { class: 'net-k', text: 'All accounts' }), h('span', { class: 'net-v', text: mm(total) })));
    out.push(h('div', { class: 'panel' }, live.length ? h('div', { class: 'rows' }, live.map(row)) : empty('No accounts yet', 'Add the places your money sits: a bank account, cash, a card.')));
    out.push(h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'btn primary', text: 'Add account', onclick: () => openAccountSheet(null) }),
      live.length > 1 ? h('button', { type: 'button', class: 'btn', onclick: () => openTxSheet({ t: 'x' }) }, icon('swap'), 'Move money') : null));
    if (old.length) out.push(section('Archived', null, h('div', { class: 'panel' }, h('div', { class: 'rows' }, old.map(row)))));
    return out;
  }

  function openAccountSheet(acc) {
    const editing = !!acc;
    let kind = (acc && acc.kind) || 'bank';
    const name = h('input', { id: 'a-name', type: 'text', maxLength: 40, autocomplete: 'off', value: (acc && acc.name) || '', placeholder: 'For example, Everyday account' });
    const open = h('input', { id: 'a-open', type: 'text', inputMode: 'decimal', autocomplete: 'off', value: acc && acc.open ? fmt.plain(acc.open) : '', placeholder: '0' });
    const kindBox = h('div', { class: 'picks' });
    const drawKinds = () => kindBox.replaceChildren(...Object.keys(ACCOUNT_KINDS).map(k => pickChip(ACCOUNT_KINDS[k][1], ACCOUNT_KINDS[k][0], k === kind, () => { kind = k; drawKinds(); })));
    drawKinds();
    const fName = field('Name', name);
    const fOpen = field('Opening balance (' + fmt.code + ')', open, { hint: 'What was in it before your first entry here. Use a minus sign for money owed, such as a card balance.' });
    const used = editing ? accountUse(acc.id) : 0;
    const extra = [];
    if (editing) {
      extra.push(h('button', { type: 'button', class: 'btn block', text: 'See entries for this account', onclick: () => { closeSheet(); S.filter = { type: 'all', cat: '', acc: acc.id, q: '' }; go('activity'); } }));
      extra.push(h('button', {
        type: 'button', class: 'btn block', text: acc.archived ? 'Bring back from archive' : 'Archive account',
        onclick: () => { Store.saveBook(b => { if (b.accounts[acc.id]) b.accounts[acc.id].archived = !acc.archived; }); closeSheet(); toast(acc.archived ? 'Account restored' : 'Account archived'); }
      }));
      if (!used) {
        extra.push(h('button', { type: 'button', class: 'btn danger block', text: 'Delete account', onclick: () => { Store.saveBook(b => { delete b.accounts[acc.id]; }); closeSheet(); toast('Account deleted'); } }));
      } else {
        extra.push(h('p', { class: 'hint', text: plural(used, 'entry uses', 'entries use') + ' this account, so it can be archived but not deleted.' }));
      }
    }
    openSheet({
      title: editing ? 'Edit account' : 'New account',
      action: 'Save',
      body: [fName, field('Kind', kindBox, { group: true }), fOpen, extra],
      onAction() {
        clearError(fName); clearError(fOpen);
        const n = name.value.trim();
        const o = open.value.trim() ? readAmount(open.value, true) : 0;
        if (!n) { setError(fName, 'Give the account a name.'); return; }
        if (!isFinite(o)) { setError(fOpen, 'Enter a number, or leave it empty for zero.'); return; }
        const id = editing ? acc.id : C.newId('a');
        const order = editing ? acc.order || 0 : accounts(true).length;
        const rec = { name: n, kind: kind, open: C.roundTo(o, fmt.decimals), order: order, archived: editing ? !!acc.archived : false, s: (acc && acc.s) || null };
        Store.saveBook(b => { b.accounts[id] = clone(rec); });
        closeSheet();
        toast(editing ? 'Account saved' : 'Account added');
      }
    });
    if (!editing) setTimeout(() => name.focus(), 80);
  }

  /* ---------- settings ---------- */

  const CURRENCIES = ['USD', 'EUR', 'GBP', 'QAR', 'AED', 'SAR', 'KWD', 'OMR', 'BHD', 'JOD', 'EGP', 'TND', 'DZD', 'MAD', 'IQD', 'LBP', 'TRY', 'ILS',
    'INR', 'PKR', 'BDT', 'LKR', 'NPR', 'MVR', 'PHP', 'IDR', 'MYR', 'SGD', 'THB', 'VND', 'CNY', 'JPY', 'KRW', 'HKD', 'AUD', 'NZD', 'CAD', 'CHF',
    'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'RON', 'UAH', 'RUB', 'ZAR', 'NGN', 'KES', 'GHS', 'BRL', 'MXN', 'ARS', 'CLP', 'COP'];
  function currencyOptions(selected) {
    let names = null;
    try { names = new Intl.DisplayNames(undefined, { type: 'currency' }); } catch (e) { names = null; }
    const list = CURRENCIES.slice();
    if (selected && list.indexOf(selected) < 0) list.unshift(selected);
    return list.map(code => {
      let label = code;
      try { if (names) label = code + ' · ' + names.of(code); } catch (e) { label = code; }
      return option(code, label, code === selected);
    });
  }
  const ZONE_CURRENCY = {
    'Asia/Qatar': 'QAR', 'Asia/Dubai': 'AED', 'Asia/Riyadh': 'SAR', 'Asia/Kuwait': 'KWD', 'Asia/Muscat': 'OMR', 'Asia/Bahrain': 'BHD',
    'Asia/Amman': 'JOD', 'Africa/Cairo': 'EGP', 'Africa/Tunis': 'TND', 'Africa/Algiers': 'DZD', 'Africa/Casablanca': 'MAD', 'Asia/Baghdad': 'IQD',
    'Asia/Beirut': 'LBP', 'Europe/Istanbul': 'TRY', 'Asia/Jerusalem': 'ILS', 'Asia/Kolkata': 'INR', 'Asia/Calcutta': 'INR', 'Asia/Karachi': 'PKR',
    'Asia/Dhaka': 'BDT', 'Asia/Colombo': 'LKR', 'Asia/Kathmandu': 'NPR', 'Indian/Maldives': 'MVR', 'Asia/Manila': 'PHP', 'Asia/Jakarta': 'IDR',
    'Asia/Kuala_Lumpur': 'MYR', 'Asia/Singapore': 'SGD', 'Asia/Bangkok': 'THB', 'Asia/Ho_Chi_Minh': 'VND', 'Asia/Shanghai': 'CNY', 'Asia/Tokyo': 'JPY',
    'Asia/Seoul': 'KRW', 'Asia/Hong_Kong': 'HKD', 'Pacific/Auckland': 'NZD', 'Europe/London': 'GBP', 'Europe/Zurich': 'CHF', 'Europe/Stockholm': 'SEK',
    'Europe/Oslo': 'NOK', 'Europe/Copenhagen': 'DKK', 'Europe/Warsaw': 'PLN', 'Europe/Prague': 'CZK', 'Europe/Budapest': 'HUF', 'Europe/Bucharest': 'RON',
    'Europe/Kyiv': 'UAH', 'Europe/Kiev': 'UAH', 'Europe/Moscow': 'RUB', 'Africa/Johannesburg': 'ZAR', 'Africa/Lagos': 'NGN', 'Africa/Nairobi': 'KES',
    'Africa/Accra': 'GHS', 'America/Sao_Paulo': 'BRL', 'America/Mexico_City': 'MXN', 'America/Argentina/Buenos_Aires': 'ARS', 'America/Santiago': 'CLP',
    'America/Bogota': 'COP', 'America/Toronto': 'CAD', 'America/Vancouver': 'CAD'
  };
  function guessCurrency() {
    let zone = '';
    try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { zone = ''; }
    if (ZONE_CURRENCY[zone]) return ZONE_CURRENCY[zone];
    if (zone.indexOf('Australia/') === 0) return 'AUD';
    if (zone.indexOf('Europe/') === 0) return 'EUR';
    return 'USD';
  }

  function categoryUse(id) {
    let n = 0;
    C.eachTx(S.months, t => { if (t.c === id) n++; });
    const recs = (S.book && S.book.recurring) || {};
    for (const r in recs) if (recs[r] && recs[r].c === id) n++;
    return n;
  }

  function viewMore() {
    const out = [];

    const recs = sorted(S.book.recurring);
    out.push(section('Repeating entries', linkBtn('Add', () => openRecSheet(null)),
      h('div', { class: 'panel' }, recs.length ? h('div', { class: 'rows' }, recs.map(r => {
        const isX = r.t === 'x';
        return h('button', { type: 'button', class: 'row', onclick: () => openRecSheet(r) },
          h('span', { class: 'row-ic', 'aria-hidden': 'true' }, isX ? icon('swap') : catOf(r.c).icon),
          h('span', { class: 'row-main' },
            h('span', { class: 'row-t', text: r.name || (isX ? 'Transfer' : catOf(r.c).name) }),
            h('span', { class: 'row-s', text: r.active ? (FREQ[r.freq] || FREQ.monthly) + ' · next ' + dayLabel(r.next) : 'Paused' })),
          h('span', { class: 'row-amt ' + (isX ? 'is-x' : r.t === 'i' ? 'is-in' : 'is-out'), text: isX ? fmt.money(r.a) : fmt.signed(r.t === 'i' ? r.a : -r.a) }));
      })) : empty('Nothing repeats yet', 'Rent, salary and subscriptions can add themselves on the day they are due.'))));

    const catRows = kind => cats(kind).map(c => h('button', { type: 'button', class: 'row is-slim', onclick: () => openCatSheet(c) },
      h('span', { class: 'row-ic', 'aria-hidden': 'true', text: c.icon }),
      h('span', { class: 'row-main' }, h('span', { class: 'row-t', text: c.name }), c.archived ? h('span', { class: 'row-s', text: 'Archived' }) : null),
      icon('chevron', 'row-go')));
    out.push(section('Spending categories', linkBtn('Add', () => openCatSheet(null, 'e')), h('div', { class: 'panel' }, h('div', { class: 'rows' }, catRows('e')))));
    out.push(section('Income categories', linkBtn('Add', () => openCatSheet(null, 'i')), h('div', { class: 'panel' }, h('div', { class: 'rows' }, catRows('i')))));

    out.push(section('Currency', null,
      h('div', { class: 'panel pad stack' },
        h('select', { id: 's-currency', 'aria-label': 'Currency', onchange: e => { const v = e.target.value; Store.saveBook(b => { b.currency = v; }); toast('Currency set to ' + v); } }, currencyOptions(S.book.currency)),
        h('p', { class: 'hint', text: 'Changing currency relabels your amounts. It does not convert them.' }))));

    const n = C.countTx(S.months);
    const where = Store.mode === 'cloud'
      ? 'Saved with this page in your Claude account, so it follows you between your phone and computer. Only you can see your entries; anyone you share the page with starts their own empty ledger.'
      : (S.noStorage ? 'This browser is blocking storage, so entries last only until the page closes. Download a backup to keep them.' : 'Saved in this browser only. Download a backup to keep a copy somewhere else.');
    const file = h('input', { id: 's-restore', type: 'file', accept: '.json,application/json', class: 'visually-hidden', onchange: e => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) readBackup(f); } });
    const data = [
      h('p', { class: 'hint', text: plural(n, 'entry', 'entries') + '. ' + where }),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn', text: 'Export CSV', onclick: () => saveFile('pocket-ledger-' + C.todayStr() + '.csv', C.toCSV(S.book, S.months)) }),
        h('button', { type: 'button', class: 'btn', text: 'Download backup', onclick: () => saveFile('pocket-ledger-backup-' + C.todayStr() + '.json', JSON.stringify(backupData())) }),
        h('label', { class: 'btn', for: 's-restore' }, 'Restore from backup', file))
    ];
    if (S.book.sample) data.push(h('button', { type: 'button', class: 'btn block', text: 'Clear sample data', onclick: clearSample }));
    if (S.confirmErase) {
      data.push(h('div', { class: 'banner is-danger' },
        h('span', { text: 'This permanently deletes every account, entry, budget and category. It cannot be undone.' }),
        h('div', { class: 'btn-row' },
          h('button', { type: 'button', class: 'btn danger', text: 'Erase everything', onclick: () => { S.confirmErase = false; Store.eraseAll(); go('home'); } }),
          h('button', { type: 'button', class: 'btn', text: 'Keep my data', onclick: () => { S.confirmErase = false; render(); } }))));
    } else {
      data.push(h('button', { type: 'button', class: 'btn danger block', text: 'Erase everything…', onclick: () => { S.confirmErase = true; render(); } }));
    }
    out.push(section('Your data', null, h('div', { class: 'panel pad stack' }, data)));
    return out;
  }

  function openCatSheet(cat, kindForNew) {
    const editing = !!cat;
    const kind = editing ? cat.kind : kindForNew;
    const name = h('input', { id: 'c-name', type: 'text', maxLength: 30, autocomplete: 'off', value: (cat && cat.name) || '', placeholder: kind === 'i' ? 'For example, Freelance' : 'For example, Pets' });
    const ic = h('input', { id: 'c-icon', class: 'emoji-input', type: 'text', maxLength: 8, autocomplete: 'off', value: (cat && cat.icon) || (kind === 'i' ? '💰' : '🏷️') });
    const fName = field('Name', name);
    const used = editing ? categoryUse(cat.id) : 0;
    const extra = [];
    if (editing) {
      extra.push(h('button', {
        type: 'button', class: 'btn block', text: cat.archived ? 'Bring back from archive' : 'Archive category',
        onclick: () => { Store.saveBook(b => { if (b.categories[cat.id]) b.categories[cat.id].archived = !cat.archived; }); closeSheet(); toast(cat.archived ? 'Category restored' : 'Category archived'); }
      }));
      if (!used) {
        extra.push(h('button', { type: 'button', class: 'btn danger block', text: 'Delete category', onclick: () => { Store.saveBook(b => { delete b.categories[cat.id]; if (b.budgets) delete b.budgets[cat.id]; }); closeSheet(); toast('Category deleted'); } }));
      } else {
        extra.push(h('p', { class: 'hint', text: plural(used, 'entry uses', 'entries use') + ' this category, so it can be archived but not deleted. Archived categories stay on old entries and leave the pickers.' }));
      }
    }
    openSheet({
      title: editing ? 'Edit category' : (kind === 'i' ? 'New income category' : 'New spending category'),
      action: 'Save',
      body: [fName, field('Symbol', ic, { hint: 'One emoji from your keyboard.' }), extra],
      onAction() {
        clearError(fName);
        const n = name.value.trim();
        if (!n) { setError(fName, 'Give the category a name.'); return; }
        const id = editing ? cat.id : C.newId('c');
        const rec = { name: n, icon: ic.value.trim() || '🏷️', kind: kind, order: editing ? cat.order || 0 : sorted(S.book.categories).length, archived: editing ? !!cat.archived : false };
        Store.saveBook(b => { b.categories[id] = clone(rec); });
        closeSheet();
        toast(editing ? 'Category saved' : 'Category added');
      }
    });
    if (!editing) setTimeout(() => name.focus(), 80);
  }

  function openRecSheet(rec) {
    const editing = !!rec;
    if (!accounts(false).length) { toast('Add an account first.'); go('accounts'); return; }
    const start = editing ? rec : { next: C.todayStr() };
    const form = entryForm(start, 'rec');
    const freq = h('select', { id: 'r-freq' }, Object.keys(FREQ).map(k => option(k, FREQ[k], k === ((rec && rec.freq) || 'monthly'))));
    const active = h('input', { id: 'r-active', type: 'checkbox', checked: editing ? !!rec.active : true });
    openSheet({
      title: editing ? 'Edit repeating entry' : 'New repeating entry',
      action: 'Save',
      body: [
        form.nodes,
        field('How often', freq, { hint: 'Each time the date arrives, the entry is added for you and the date moves on.' }),
        h('label', { class: 'check', for: 'r-active' }, active, 'Keep adding this entry'),
        editing ? h('button', { type: 'button', class: 'btn danger block', text: 'Delete repeating entry', onclick: () => { Store.saveBook(b => { if (b.recurring) delete b.recurring[rec.id]; }); closeSheet(); toast('Repeating entry deleted. Entries already added stay.'); } }) : null
      ],
      onAction() {
        const v = form.read();
        if (!v) return;
        const id = editing ? rec.id : C.newId('r');
        const next = {
          name: v.n || (v.t === 'x' ? 'Transfer' : catOf(v.c).name), t: v.t, a: v.a, c: v.c, acc: v.acc, to: v.to,
          freq: freq.value, day: Number(v.d.slice(8)), next: v.d, active: active.checked, s: (rec && rec.s) || null
        };
        Store.saveBook(b => { (b.recurring || (b.recurring = {}))[id] = clone(next); });
        closeSheet();
        toast('Repeating entry saved');
        runRecurring();
      }
    });
  }

  /* ---------- export, backup, sample data ---------- */

  function backupData() {
    return { app: 'pocket-ledger', v: 1, exported: new Date().toISOString(), book: S.book, months: S.months };
  }

  function showCopySheet(filename, text) {
    const area = h('textarea', { id: 'x-copy', class: 'copy-area', readOnly: true, rows: 10, value: text, 'aria-label': filename });
    openSheet({
      title: 'Copy ' + filename,
      body: [
        h('p', { class: 'hint', text: 'This view cannot save files. Copy the text and paste it into a file or a note, or open the page in a browser to download it.' }),
        area,
        h('button', {
          type: 'button', class: 'btn primary block', text: 'Copy',
          onclick: () => {
            const fallback = () => { area.focus(); area.select(); toast('Text selected. Copy it from the menu.'); };
            try { navigator.clipboard.writeText(text).then(() => toast('Copied'), fallback); } catch (e) { fallback(); }
          }
        })
      ]
    });
  }

  function saveFile(filename, text) {
    const dl = Caps.downloads;
    if (!dl) { showCopySheet(filename, text); return; }
    dl.save({ filename: filename, data: text }).then(
      () => toast('Saved ' + filename),
      err => {
        const code = err && err.code;
        if (code === 'declined') return;
        if (code === 'rate_limited') toast('One moment, then try again.');
        else showCopySheet(filename, text);
      });
  }

  function readBackup(file) {
    const reader = new FileReader();
    reader.onerror = () => toast('That file could not be read.');
    reader.onload = () => {
      let data = null;
      try { data = JSON.parse(String(reader.result)); } catch (e) { data = null; }
      const ok = data && data.app === 'pocket-ledger' && data.book && typeof data.book === 'object' && data.book.accounts && data.book.categories && data.months && typeof data.months === 'object';
      if (!ok) { toast('That is not a Pocket Ledger backup file.'); return; }
      const months = {};
      for (const ym in data.months) {
        if (!/^\d{4}-\d{2}$/.test(ym)) continue;
        const tx = {};
        const src = (data.months[ym] && data.months[ym].tx) || {};
        for (const id in src) {
          const t = src[id];
          if (t && C.isDate(t.d) && isFinite(Number(t.a)) && C.ymOf(t.d) === ym) tx[id] = stripTx(Object.assign({}, t, { a: Number(t.a) }));
        }
        months[ym] = tx;
      }
      const count = Object.keys(months).reduce((a, ym) => a + Object.keys(months[ym]).length, 0);
      openSheet({
        title: 'Restore backup',
        compact: true,
        body: [
          h('p', { text: 'The backup holds ' + plural(count, 'entry', 'entries') + ' and ' + plural(Object.keys(data.book.accounts).length, 'account', 'accounts') + (data.exported ? ', saved ' + dfDayYear.format(new Date(data.exported)) : '') + '.' }),
          h('p', { class: 'hint', text: 'Restoring replaces everything in the ledger now with the contents of the backup.' }),
          h('div', { class: 'btn-row' },
            h('button', {
              type: 'button', class: 'btn primary', text: 'Replace with backup',
              onclick: () => {
                const all = new Set(Object.keys(S.months).concat(Object.keys(months)));
                Store.putBook(Object.assign(C.newBook(data.book.currency), data.book));
                all.forEach(ym => Store.setMonth(ym, months[ym] || {}));
                closeSheet();
                toast('Backup restored');
              }
            }),
            h('button', { type: 'button', class: 'btn', text: 'Cancel', onclick: closeSheet }))
        ]
      });
    };
    reader.readAsText(file);
  }

  function clearSample() {
    const keepAccounts = new Set();
    const plan = {};
    for (const ym in S.months) {
      const tx = S.months[ym].tx || {};
      const keep = {};
      let changed = false;
      for (const id in tx) {
        const t = tx[id];
        if (t && !t.s) { keep[id] = t; keepAccounts.add(t.acc); if (t.to) keepAccounts.add(t.to); }
        else changed = true;
      }
      if (changed) plan[ym] = keep;
    }
    for (const ym in plan) Store.setMonth(ym, plan[ym]);
    Store.saveBook(b => {
      for (const id in b.accounts) {
        const a = b.accounts[id];
        if (!a || !a.s) continue;
        if (keepAccounts.has(id)) { a.s = null; a.open = 0; } else delete b.accounts[id];   // kept for your entries, without the made-up balance
      }
      for (const id in (b.recurring || {})) if (b.recurring[id] && b.recurring[id].s) delete b.recurring[id];
      if (b.sampleBudgets) { b.budgets = {}; b.sampleBudgets = false; }
      b.sample = false;
      if (!Object.keys(b.accounts).length) b.accounts.a_first = { name: 'Cash', kind: 'cash', open: 0, order: 0, archived: false, s: null };
    });
    toast('Sample data cleared. The ledger is yours.');
  }

  /* ---------- welcome ---------- */

  function mountWelcome(root) {
    const cur = h('select', { id: 'w-currency' }, currencyOptions(guessCurrency()));
    const name = h('input', { id: 'w-account', type: 'text', maxLength: 40, autocomplete: 'off', value: 'Everyday account' });
    const open = h('input', { id: 'w-open', type: 'text', inputMode: 'decimal', autocomplete: 'off', placeholder: '0' });
    const fName = field('Your first account', name, { hint: 'Where most of your money moves. You can add cash, cards and savings afterwards.' });
    const fOpen = field('What is in it today', open, { hint: 'Leave empty to start from zero.' });
    root.replaceChildren(h('form', {
      class: 'welcome', novalidate: true,
      onsubmit: e => {
        e.preventDefault();
        clearError(fName); clearError(fOpen);
        const n = name.value.trim();
        const o = open.value.trim() ? readAmount(open.value, true) : 0;
        if (!n) { setError(fName, 'Give the account a name.'); return; }
        if (!isFinite(o)) { setError(fOpen, 'Enter a number, or leave it empty.'); return; }
        const book = C.newBook(cur.value);
        book.accounts[C.newId('a')] = { name: n, kind: 'bank', open: C.roundTo(o, decimalsFor(cur.value)), order: 0, archived: false, s: null };
        Store.putBook(book);
      }
    },
      h('h2', { text: 'Start your ledger' }),
      h('p', { class: 'lede', text: 'Record what comes in and what goes out, set monthly limits, and see where each month went.' }),
      Store.mode === 'local' && Store.inViewer ? h('div', { class: 'banner' }, h('span', { text: 'Account storage is not available in this view, so entries will be kept in this browser only.' })) : null,
      field('Currency', cur),
      fName, fOpen,
      h('button', { type: 'submit', class: 'btn primary block', text: 'Start my ledger' }),
      h('button', {
        type: 'button', class: 'btn block', text: 'Look around with sample data first',
        onclick: () => {
          const made = C.sampleLedger(C.todayStr(), cur.value, decimalsFor(cur.value));
          Store.putBook(made.book);
          for (const ym in made.months) Store.setMonth(ym, made.months[ym].tx);
        }
      })));
  }

  /* ---------- painting ---------- */

  function go(view) {
    if (S.view !== view) { S.view = view; S.confirmErase = false; window.scrollTo(0, 0); }
    render();
    try { if (location.hash.slice(1) !== view) location.hash = view; } catch (e) { /* the view still changed */ }
  }

  let raf = 0;
  function render() {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; paint(); });
  }

  const VIEW_FN = { home: viewHome, budgets: viewBudgets, accounts: viewAccounts, more: viewMore };

  function paint() {
    const root = $('#view');
    const state = !S.ready ? 'loading' : !S.book ? 'welcome' : 'app';
    const monthViews = state === 'app' && (S.view === 'home' || S.view === 'activity' || S.view === 'budgets');
    $('#tabs').hidden = state !== 'app';
    $('#gear').hidden = state !== 'app';
    $('#gear').setAttribute('aria-pressed', String(S.view === 'more'));
    $('#monthsw').hidden = !monthViews;
    $('#title').textContent = state === 'app' ? TITLES[S.view] : 'Pocket Ledger';
    $('#m-label').textContent = dfMonShortYear.format(dUTC(S.ym + '-01'));
    $('#m-label').setAttribute('aria-label', monthLabel(S.ym) + '. Go to this month.');
    document.querySelectorAll('#tabs [data-tab]').forEach(b => {
      if (b.dataset.tab === S.view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });

    if (state === 'loading') {
      const msg = $('#load-msg');
      if (msg) {
        if (S.storeError) msg.textContent = 'Your saved data could not be opened. Reload the page to try again.';
        else if (S.slow) msg.textContent = 'Still trying to reach your saved data. Check your connection.';
      }
      return;
    }
    if (state === 'welcome') {
      if (root.dataset.view !== 'welcome') { root.dataset.view = 'welcome'; mountWelcome(root); }
      return;
    }
    if (S.view === 'activity') {
      if (root.dataset.view !== 'activity') { root.dataset.view = 'activity'; mountActivity(root); }
      else updateActivity();
      return;
    }
    root.dataset.view = S.view;
    root.replaceChildren(...VIEW_FN[S.view]());
  }

  /* ---------- start ---------- */

  function start(saved) {
    const kept = saved || {};
    if (kept.ym && /^\d{4}-\d{2}$/.test(kept.ym)) S.ym = kept.ym;
    const fromHash = () => { const v = location.hash.slice(1); return VIEWS.indexOf(v) >= 0 ? v : 'home'; };
    S.view = fromHash();
    window.addEventListener('hashchange', () => {
      const v = fromHash();
      if (v !== S.view) { S.view = v; S.confirmErase = false; window.scrollTo(0, 0); }
      render();
    });
    document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => go(b.dataset.tab)));
    $('#add').addEventListener('click', () => openTxSheet(null));
    $('#m-prev').addEventListener('click', () => { S.ym = C.addMonths(S.ym, -1); S.actLimit = 200; render(); });
    $('#m-next').addEventListener('click', () => { S.ym = C.addMonths(S.ym, 1); S.actLimit = 200; render(); });
    $('#m-label').addEventListener('click', () => { S.ym = C.ymOf(C.todayStr()); render(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && S.ready) { afterLoad(); render(); } });
    render();
    Store.init();
  }

  const hot = window.claude && window.claude.hot;
  try { if (hot && hot.snapshot) hot.snapshot(() => ({ ym: S.ym })); } catch (e) { /* optional */ }
  if (hot && hot.ready) hot.ready(start); else start((hot && hot.data) || {});
})();
