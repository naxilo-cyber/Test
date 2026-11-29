/* Run with: node pocket-ledger/test/core.test.js */
const assert = require('assert');
const C = require('../core.js');

// amounts as typed on a phone keypad
assert.strictEqual(C.parseAmount('12.50'), 12.5);
assert.strictEqual(C.parseAmount('12,50'), 12.5);
assert.strictEqual(C.parseAmount('1,234.50'), 1234.5);
assert.strictEqual(C.parseAmount('1.234,50'), 1234.5);
assert.strictEqual(C.parseAmount('1,234,567'), 1234567);
assert.strictEqual(C.parseAmount('12,500'), 12500);            // a dot-decimal reader means twelve and a half thousand
assert.strictEqual(C.parseAmount('12,500', false, ','), 12.5);  // a comma-decimal reader means twelve and a half
assert.strictEqual(C.parseAmount('12.500', false, ','), 12500);
assert.strictEqual(C.parseAmount('12.500'), 12.5);
assert.strictEqual(C.parseAmount('12,5', false, ','), 12.5);
assert.strictEqual(C.parseAmount('12.5', false, ','), 12.5);
assert.strictEqual(C.parseAmount('1.234.567,89', false, ','), 1234567.89);
assert.strictEqual(C.parseAmount('.5'), 0.5);
assert.strictEqual(C.parseAmount('5.'), 5);
assert.strictEqual(C.parseAmount(' QAR 45 '), 45);
assert.strictEqual(C.parseAmount('١٢٫٥'), 12.5);
assert.strictEqual(C.parseAmount('-20'), 20);
assert.strictEqual(C.parseAmount('-20', true), -20);
assert.ok(isNaN(C.parseAmount('')));
assert.ok(isNaN(C.parseAmount('abc')));

// dates
assert.strictEqual(C.addMonths('2026-11', 2), '2027-01');
assert.strictEqual(C.addMonths('2026-01', -1), '2025-12');
assert.strictEqual(C.daysInMonth('2028-02'), 29);
assert.strictEqual(C.addDays('2026-12-31', 1), '2027-01-01');
assert.strictEqual(C.dayIn('2027-02', 31), '2027-02-28');
assert.ok(C.isDate('2026-11-29'));
assert.ok(!C.isDate('2026-02-30'));
assert.ok(!C.isDate('nope'));

// repeating entries keep their anchor day through short months
assert.strictEqual(C.nextDate({ freq: 'monthly', day: 31 }, '2027-01-31'), '2027-02-28');
assert.strictEqual(C.nextDate({ freq: 'monthly', day: 31 }, '2027-02-28'), '2027-03-31');
assert.strictEqual(C.nextDate({ freq: 'weekly' }, '2026-12-28'), '2027-01-04');
assert.strictEqual(C.nextDate({ freq: 'biweekly' }, '2026-11-20'), '2026-12-04');
assert.strictEqual(C.nextDate({ freq: 'yearly', day: 29 }, '2028-02-29'), '2029-02-28');
const due = C.dueDates({ freq: 'monthly', day: 1, next: '2026-09-01' }, '2026-11-29');
assert.deepStrictEqual(due.dates, ['2026-09-01', '2026-10-01', '2026-11-01']);
assert.strictEqual(due.next, '2026-12-01');
assert.deepStrictEqual(C.dueDates({ freq: 'monthly', day: 5, next: '2026-12-05' }, '2026-11-29').dates, []);

// balances and month totals, with a deleted entry (null) and a transfer
const book = { accounts: { a: { open: 100 }, b: { open: 0.1 } } };
const months = {
  '2026-11': { tx: {
    t1: { d: '2026-11-02', t: 'e', a: 0.1, c: 'food', acc: 'a' },
    t2: { d: '2026-11-03', t: 'e', a: 0.2, c: 'food', acc: 'a' },
    t3: { d: '2026-11-04', t: 'i', a: 50, c: 'pay', acc: 'a' },
    t4: { d: '2026-11-05', t: 'x', a: 25, acc: 'a', to: 'b' },
    t5: null
  } },
  '2026-10': { tx: { t6: { d: '2026-10-30', t: 'e', a: 10, c: 'rent', acc: 'b' } } }
};
const bal = C.balances(book, months);
assert.strictEqual(C.fromMilli(bal.a), 124.7);
assert.strictEqual(C.fromMilli(bal.b), 15.1);
const sum = C.monthSummary(months, '2026-11');
assert.strictEqual(C.fromMilli(sum.expense), 0.3);
assert.strictEqual(C.fromMilli(sum.income), 50);
assert.strictEqual(C.fromMilli(sum.byCat.food), 0.3);
assert.strictEqual(sum.count, 4);
assert.deepStrictEqual(C.listTx(months).map(t => t.id), ['t4', 't3', 't2', 't1', 't6']);
assert.strictEqual(C.countTx(months), 5);

// budgets
assert.strictEqual(C.budgetState(50, 100), 'ok');
assert.strictEqual(C.budgetState(90, 100), 'near');
assert.strictEqual(C.budgetState(101, 100), 'over');
assert.strictEqual(C.budgetState(10, 0), 'none');
assert.strictEqual(C.paceFraction('2026-11', '2026-11-15'), 0.5);
assert.strictEqual(C.paceFraction('2026-10', '2026-11-15'), 1);
assert.strictEqual(C.paceFraction('2026-12', '2026-11-15'), 0);

// CSV: quoting, and no cell a spreadsheet would run as a formula
const csv = C.toCSV(
  { categories: { food: { name: 'Food, drink' } }, accounts: { a: { name: 'Main' } } },
  { '2026-11': { tx: { t1: { d: '2026-11-02', t: 'e', a: 12.5, c: 'food', acc: 'a', n: '=SUM(A1) "x"' } } } });
assert.strictEqual(csv, 'Date,Type,Amount,Category,Account,To account,Note\r\n2026-11-02,Spent,12.5,"Food, drink",Main,,"\'=SUM(A1) ""x"""\r\n');

// sample ledger: nothing in the future, everything flagged, repeating entries start after today
const s = C.sampleLedger('2026-11-29', 'USD', 2);
let n = 0;
C.eachTx(s.months, t => { n++; assert.ok(t.d <= '2026-11-29'); assert.strictEqual(t.s, 1); assert.ok(t.a > 0); });
assert.ok(n > 80);
assert.deepStrictEqual(Object.keys(s.months).sort(), ['2026-08', '2026-09', '2026-10', '2026-11']);
for (const id in s.book.recurring) assert.ok(s.book.recurring[id].next > '2026-11-29');
const jpy = C.sampleLedger('2026-11-29', 'JPY', 0);
C.eachTx(jpy.months, t => assert.strictEqual(t.a, Math.round(t.a)));

console.log('core: all checks passed');
