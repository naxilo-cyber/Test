/* Pocket Ledger core: money and date logic with no DOM, shared by the page and its tests. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LedgerCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- dates: plain 'YYYY-MM-DD' strings, arithmetic in UTC ---------- */

  const pad = n => String(n).padStart(2, '0');

  function todayStr(now) {
    const d = now || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function mk(y, m, d) {
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() + '-' + pad(dt.getUTCMonth() + 1) + '-' + pad(dt.getUTCDate());
  }
  function parts(s) {
    const a = s.split('-').map(Number);
    return { y: a[0], m: a[1], d: a[2] };
  }
  function isDate(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const p = parts(s);
    return mk(p.y, p.m, p.d) === s;
  }
  const ymOf = s => s.slice(0, 7);
  function addDays(s, n) {
    const p = parts(s);
    return mk(p.y, p.m, p.d + n);
  }
  function addMonths(ym, n) {
    const a = ym.split('-').map(Number);
    const dt = new Date(Date.UTC(a[0], a[1] - 1 + n, 1));
    return dt.getUTCFullYear() + '-' + pad(dt.getUTCMonth() + 1);
  }
  function daysInMonth(ym) {
    const a = ym.split('-').map(Number);
    return new Date(Date.UTC(a[0], a[1], 0)).getUTCDate();
  }
  /** Day `day` of month `ym`, pulled back to the month's last day when it is shorter. */
  const dayIn = (ym, day) => ym + '-' + pad(Math.min(Math.max(1, day), daysInMonth(ym)));

  /* ---------- money: stored as plain numbers, summed in thousandths ---------- */

  const toMilli = n => Math.round(Number(n) * 1000) || 0;
  const fromMilli = m => m / 1000;
  function roundTo(n, decimals) {
    const f = Math.pow(10, decimals);
    return Math.round(n * f) / f;
  }

  /**
   * Read an amount as typed on a phone keypad: "12.50", "12,50", "1,234.50", "1.234,50", Arabic digits.
   * `decimalSep` is the decimal mark of the reader's locale; it settles "12,500" (12500 where the mark
   * is a dot, 12.5 where it is a comma).
   */
  function parseAmount(input, allowNegative, decimalSep) {
    if (typeof input === 'number') return input;
    let s = String(input == null ? '' : input).trim();
    if (!s) return NaN;
    s = s.replace(/[\u0660-\u0669]/g, c => String(c.charCodeAt(0) - 0x0660))
         .replace(/[\u06F0-\u06F9]/g, c => String(c.charCodeAt(0) - 0x06F0))
         .replace(/\u066B/g, '.').replace(/\u066C/g, ',').replace(/\u2212/g, '-');
    const negative = /^\s*-/.test(s) || /^\(.*\)$/.test(s);
    s = s.replace(/[^0-9.,]/g, '');
    if (!s) return NaN;
    const dec = decimalSep === ',' ? ',' : '.';
    const hasDot = s.indexOf('.') >= 0, hasComma = s.indexOf(',') >= 0;
    let mark = null;                      // which character is the decimal mark in this string, if any
    if (hasDot && hasComma) mark = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',';
    else if (hasDot || hasComma) {
      const c = hasDot ? '.' : ',';
      const once = s.indexOf(c) === s.lastIndexOf(c);
      const grouped = /^\d+[.,]\d{3}$/.test(s);
      if (once && (c === dec || !grouped)) mark = c;
    }
    const other = mark === '.' ? ',' : '.';
    s = s.split(mark ? other : /[.,]/).join('');
    if (mark === ',') s = s.replace(',', '.');
    const n = Number(s);
    if (!isFinite(n)) return NaN;
    return negative && allowNegative ? -n : n;
  }

  /* ---------- entries ---------- */

  function eachTx(months, fn) {
    for (const ym in months) {
      const tx = months[ym] && months[ym].tx;
      if (!tx) continue;
      for (const id in tx) {
        const t = tx[id];
        if (t && typeof t === 'object' && t.d) fn(t, id, ym);
      }
    }
  }

  /** Entries newest first. Pass a month to list only that month. */
  function listTx(months, ym) {
    const out = [];
    const scope = ym ? (months[ym] ? { [ym]: months[ym] } : {}) : months;
    eachTx(scope, (t, id, m) => out.push(Object.assign({}, t, { id: id, ym: m })));
    out.sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : (b.ts || 0) - (a.ts || 0)));
    return out;
  }

  function countTx(months) {
    let n = 0;
    eachTx(months, () => { n++; });
    return n;
  }

  /** Balance of every account, in thousandths: opening balance plus everything recorded. */
  function balances(book, months) {
    const bal = {};
    const accounts = (book && book.accounts) || {};
    for (const id in accounts) if (accounts[id]) bal[id] = toMilli(accounts[id].open);
    eachTx(months, t => {
      const a = toMilli(t.a);
      if (t.t === 'i') { if (t.acc in bal) bal[t.acc] += a; }
      else if (t.t === 'e') { if (t.acc in bal) bal[t.acc] -= a; }
      else if (t.t === 'x') {
        if (t.acc in bal) bal[t.acc] -= a;
        if (t.to in bal) bal[t.to] += a;
      }
    });
    return bal;
  }

  /** Income, spending and spending per category for one month, in thousandths. Transfers are neither. */
  function monthSummary(months, ym) {
    const s = { income: 0, expense: 0, byCat: {}, count: 0 };
    const tx = (months[ym] && months[ym].tx) || {};
    for (const id in tx) {
      const t = tx[id];
      if (!t || !t.d) continue;
      s.count++;
      const a = toMilli(t.a);
      if (t.t === 'i') s.income += a;
      else if (t.t === 'e') { s.expense += a; s.byCat[t.c] = (s.byCat[t.c] || 0) + a; }
    }
    s.net = s.income - s.expense;
    return s;
  }

  /* ---------- budgets ---------- */

  function budgetState(spent, limit) {
    if (!(limit > 0)) return 'none';
    const r = spent / limit;
    return r > 1 ? 'over' : r >= 0.85 ? 'near' : 'ok';
  }

  /** How far through month `ym` we are today: 1 for past months, 0 for future ones. */
  function paceFraction(ym, today) {
    const cur = ymOf(today);
    if (ym < cur) return 1;
    if (ym > cur) return 0;
    return parts(today).d / daysInMonth(ym);
  }

  /* ---------- repeating entries ---------- */

  /** The occurrence that follows `from`. Monthly and yearly keep their anchor day through short months. */
  function nextDate(rec, from) {
    const p = parts(from);
    if (rec.freq === 'weekly') return addDays(from, 7);
    if (rec.freq === 'biweekly') return addDays(from, 14);
    const day = rec.day || p.d;
    if (rec.freq === 'yearly') return dayIn((p.y + 1) + '-' + pad(p.m), day);
    return dayIn(addMonths(ymOf(from), 1), day);
  }

  /** Occurrences due on or before `today`, and the first one still to come. */
  function dueDates(rec, today, cap) {
    const dates = [];
    let d = rec.next;
    const max = cap || 60;
    while (isDate(d) && d <= today && dates.length < max) {
      dates.push(d);
      d = nextDate(rec, d);
    }
    return { dates: dates, next: d };
  }

  /* ---------- export ---------- */

  function csvCell(v) {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s) && isNaN(Number(s))) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCSV(book, months) {
    const cats = (book && book.categories) || {}, accs = (book && book.accounts) || {};
    const name = (map, id) => (id && map[id] && map[id].name) || '';
    const kinds = { e: 'Spent', i: 'Income', x: 'Transfer' };
    const rows = [['Date', 'Type', 'Amount', 'Category', 'Account', 'To account', 'Note']];
    const list = listTx(months).reverse();
    for (const t of list) {
      rows.push([t.d, kinds[t.t] || t.t, t.a, name(cats, t.c), name(accs, t.acc), name(accs, t.to), t.n || '']);
    }
    return rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  /* ---------- a new ledger ---------- */

  function newId(prefix) {
    return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  const DEFAULT_CATEGORIES = [
    ['c_groceries', 'Groceries', '🛒', 'e'], ['c_eatout', 'Eating out', '🍽️', 'e'],
    ['c_transport', 'Transport', '🚕', 'e'], ['c_housing', 'Housing', '🏠', 'e'],
    ['c_utilities', 'Utilities', '💡', 'e'], ['c_phone', 'Phone and internet', '📶', 'e'],
    ['c_health', 'Health', '💊', 'e'], ['c_shopping', 'Shopping', '🛍️', 'e'],
    ['c_fun', 'Entertainment', '🎬', 'e'], ['c_travel', 'Travel', '✈️', 'e'],
    ['c_education', 'Education', '📚', 'e'], ['c_family', 'Family and gifts', '🎁', 'e'],
    ['c_other', 'Other', '📦', 'e'],
    ['c_salary', 'Salary', '💼', 'i'], ['c_business', 'Business', '🧾', 'i'],
    ['c_giftin', 'Gifts received', '💝', 'i'], ['c_otherin', 'Other income', '➕', 'i']
  ];

  function newBook(currency) {
    const categories = {};
    DEFAULT_CATEGORIES.forEach((c, i) => {
      categories[c[0]] = { name: c[1], icon: c[2], kind: c[3], order: i, archived: false };
    });
    return {
      v: 1, currency: currency || 'USD', created: Date.now(),
      accounts: {}, categories: categories, budgets: {}, recurring: {},
      sample: false, sampleBudgets: false
    };
  }

  /* Rough size of one US dollar in other currencies, so sample amounts look plausible. Not exchange rates. */
  const SAMPLE_SCALE = {
    EUR: 0.9, GBP: 0.8, CHF: 0.9, QAR: 3.6, AED: 3.7, SAR: 3.75, KWD: 0.3, OMR: 0.38, BHD: 0.38,
    JOD: 0.7, EGP: 50, TND: 3.1, DZD: 135, MAD: 10, TRY: 34, INR: 84, PKR: 280, BDT: 120, LKR: 300,
    NPR: 134, PHP: 57, IDR: 15500, MYR: 4.5, SGD: 1.35, THB: 35, VND: 25000, CNY: 7.2, JPY: 150,
    KRW: 1350, HKD: 7.8, AUD: 1.5, NZD: 1.65, CAD: 1.37, SEK: 10.5, NOK: 10.8, DKK: 6.9, PLN: 4,
    CZK: 23, HUF: 360, RON: 4.6, ZAR: 18, NGN: 1550, KES: 130, GHS: 15, BRL: 5.5, MXN: 18.5,
    ARS: 950, CLP: 930, COP: 4100, ILS: 3.7, MVR: 15.4, IQD: 1310, LBP: 89500, UAH: 41, RUB: 92
  };

  /** A made-up ledger covering the last four months, every piece flagged `s` so it can be cleared. */
  function sampleLedger(today, currency, decimals) {
    const k = SAMPLE_SCALE[currency] || 1;
    const dec = decimals == null ? 2 : decimals;
    const amt = x => {
      let v = x * k;
      if (k !== 1) {
        const mag = Math.pow(10, Math.floor(Math.log10(v)) - 2);
        v = Math.round(v / mag) * mag;
      }
      return roundTo(v, dec);
    };
    let seed = 7;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const pick = list => list[Math.floor(rnd() * list.length)];
    const months = {};
    let n = 0;
    const put = (d, t, a, c, acc, note, to) => {
      if (d > today) return;
      const ym = ymOf(d);
      const m = months[ym] || (months[ym] = { tx: {} });
      n++;
      m.tx['s_' + pad(n) + n.toString(36)] = {
        d: d, t: t, a: amt(a), c: c || null, acc: acc, to: to || null, n: note, ts: n, s: 1, r: null
      };
    };
    const first = addMonths(ymOf(today), -3);
    for (let i = 0; i < 4; i++) {
      const ym = addMonths(first, i), dim = daysInMonth(ym);
      const D = day => dayIn(ym, day);
      put(D(1), 'e', 1150, 'c_housing', 'a_main', 'Rent');
      put(D(25), 'i', 3900, 'c_salary', 'a_main', 'Salary');
      put(D(26), 'x', 400, null, 'a_main', 'Monthly saving', 'a_save');
      put(D(12), 'e', 38, 'c_phone', 'a_main', 'Phone plan');
      put(D(18), 'e', 14.99, 'c_fun', 'a_main', 'Streaming');
      put(D(7), 'e', 96 + rnd() * 40, 'c_utilities', 'a_main', 'Electricity and water');
      put(D(15), 'x', 100, null, 'a_main', 'Cash withdrawal', 'a_cash');
      for (let d = 2; d <= dim; d += 3 + Math.floor(rnd() * 2)) {
        put(D(d), 'e', 28 + rnd() * 70, 'c_groceries', 'a_main', pick(['Supermarket', 'Weekly shop', 'Fruit and veg', 'Bakery']));
      }
      for (let d = 3; d <= dim; d += 4 + Math.floor(rnd() * 3)) {
        put(D(d), 'e', 9 + rnd() * 38, 'c_eatout', rnd() < 0.5 ? 'a_cash' : 'a_main', pick(['Lunch', 'Coffee', 'Dinner out', 'Takeaway']));
      }
      for (let d = 1; d <= dim; d += 5 + Math.floor(rnd() * 3)) {
        put(D(d), 'e', 6 + rnd() * 30, 'c_transport', 'a_main', pick(['Fuel', 'Taxi', 'Metro card', 'Parking']));
      }
      put(D(9 + Math.floor(rnd() * 8)), 'e', 40 + rnd() * 120, 'c_shopping', 'a_main', pick(['Clothes', 'Headphones', 'Homeware']));
      if (i % 2 === 1) put(D(20), 'e', 45 + rnd() * 30, 'c_health', 'a_main', 'Pharmacy');
      if (i === 2) put(D(11), 'i', 250, 'c_otherin', 'a_main', 'Sold old bike');
    }

    const book = newBook(currency);
    book.sample = true;
    book.sampleBudgets = true;
    book.accounts = {
      a_main: { name: 'Everyday account', kind: 'bank', open: amt(1850), order: 0, archived: false, s: 1 },
      a_cash: { name: 'Cash', kind: 'cash', open: amt(120), order: 1, archived: false, s: 1 },
      a_save: { name: 'Savings', kind: 'savings', open: amt(6400), order: 2, archived: false, s: 1 }
    };
    book.budgets = {
      c_groceries: amt(520), c_eatout: amt(180), c_transport: amt(120),
      c_shopping: amt(150), c_utilities: amt(140), c_fun: amt(60)
    };
    const upcoming = day => {
      let d = dayIn(ymOf(today), day);
      if (d <= today) d = dayIn(addMonths(ymOf(today), 1), day);
      return d;
    };
    const rec = (name, t, a, c, day, to) => ({
      name: name, t: t, a: amt(a), c: c, acc: 'a_main', to: to || null,
      freq: 'monthly', day: day, next: upcoming(day), active: true, s: 1
    });
    book.recurring = {
      r_rent: rec('Rent', 'e', 1150, 'c_housing', 1),
      r_salary: rec('Salary', 'i', 3900, 'c_salary', 25),
      r_phone: rec('Phone plan', 'e', 38, 'c_phone', 12),
      r_stream: rec('Streaming', 'e', 14.99, 'c_fun', 18)
    };
    return { book: book, months: months };
  }

  return {
    todayStr, isDate, ymOf, addDays, addMonths, daysInMonth, dayIn,
    toMilli, fromMilli, roundTo, parseAmount,
    eachTx, listTx, countTx, balances, monthSummary,
    budgetState, paceFraction, nextDate, dueDates,
    toCSV, newId, newBook, sampleLedger, DEFAULT_CATEGORIES
  };
});
