// Browser test of document-maker.html opened as a file: fills all three document types, signs, exports PDFs and
// reads their text back, reloads, numbers, duplicates, filters, blank forms, backup and restore, phone layout.
// Usage: node test/e2e.js <output folder>      (needs Playwright with Chromium, and pdftotext / pdfinfo / pdftoppm)
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const OUT = path.resolve(process.argv[2] || 'test-output');
const APP = 'file://' + path.resolve(__dirname, '..', 'document-maker.html');
fs.mkdirSync(OUT, { recursive: true });
const YEAR = new Date().getFullYear();
function check(cond, msg) { if (!cond) throw new Error('FAILED: ' + msg); console.log('ok  ' + msg); }
const pdfText = (f) => execFileSync('pdftotext', ['-layout', f, '-']).toString();
const pdfPages = (f) => +/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [f]).toString())[1];
const pdfPng = (f, stem) => execFileSync('pdftoppm', ['-r', '70', '-png', f, path.join(OUT, stem)]);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const fill = (k, v) => page.fill(`[data-k="${k}"]`, v);
  const val = (k) => page.inputValue(`[data-k="${k}"]`);
  async function sign(k) {
    await page.click(`[data-sign="${k}"]`);
    const box = await page.locator('#sign-canvas').boundingBox();
    await page.mouse.move(box.x + 80, box.y + box.height * 0.6); await page.mouse.down();
    for (let i = 0; i < 30; i++) await page.mouse.move(box.x + 80 + i * 12, box.y + box.height * (0.6 - 0.2 * Math.sin(i / 4)));
    await page.mouse.up();
    await page.click('#sign-done');
  }
  async function download(trigger, name, expectAsk) {
    const wait = page.waitForEvent('download');
    await page.click(trigger);
    if (expectAsk !== undefined) {
      const asked = await page.waitForSelector('#dlg-confirm[open]', { timeout: 800 }).then(() => true, () => false);
      check(asked === expectAsk, expectAsk ? 'empty details are listed before export' : 'no empty-details warning when complete');
      if (asked) await page.click('#confirm-yes');
    }
    const dl = await wait;
    const file = path.join(OUT, name);
    await dl.saveAs(file);
    return { file, suggested: dl.suggestedFilename() };
  }
  async function settle() { await page.waitForTimeout(450); }

  await page.goto(APP);
  await page.waitForSelector('body[data-ready="1"]');
  check((await page.textContent('#headline')) === 'DISPATCH REQUEST', 'opens on the dispatch request');
  check((await val('ref')) === `DR-${YEAR}-001`, 'first request number is DR-' + YEAR + '-001');

  // ---- my details fill the empty name fields of the new document
  await page.click('#btn-menu');
  await page.fill('[data-pref="me.name"]', 'Ahmed Naseem');
  await page.fill('[data-pref="me.desig"]', 'Assistant Manager Marcomms');
  await page.fill('[data-pref="me.dept"]', 'Marketing');
  await page.fill('[data-pref="me.phone"]', '9601234');
  await page.click('#dlg-menu [data-close]');
  await settle();
  check((await val('req.name')) === 'Ahmed Naseem' && (await val('req.dept')) === 'Marketing', 'my details fill in the requester');

  // ---- dispatch request
  await fill('to.name', 'Aishath Shifza'); await fill('to.phone', '7771234'); await fill('to.org', 'Ooredoo Experience Centre');
  await fill('to.addr', 'Hithadhoo, Addu City'); await fill('mode', 'Domestic flight'); await fill('cost', 'MKT-ATL-26');
  await fill('purpose', 'Prizes for the Atoll League 2026 winners in Addu');
  await fill('needBy', `${YEAR + 1}-01-03`);
  await page.check('[data-k="urgent"]');
  await page.fill('#paste-list', '• 20 x Ooredoo T-shirts (L)\nCaps x 30\nBanner 3m - 2 pcs\n2. 1 box Gift vouchers');
  await page.click('#btn-paste');
  check((await val('items.0.desc')) === 'Ooredoo T-shirts (L)' && (await val('items.0.qty')) === '20', 'pasted "20 x ..." fills description and quantity');
  check((await val('items.2.desc')) === 'Banner 3m' && (await val('items.2.qty')) === '2', 'pasted "... - 2 pcs" fills the quantity');
  check((await val('items.3.desc')) === 'Gift vouchers' && (await val('items.3.unit')) === 'box', 'pasted "1 box ..." fills the unit');
  check((await page.locator('[data-list="items"] .list-row').count()) === 4, 'four rows from four lines');
  await fill('notes', 'Fragile. Keep dry. Call the recipient on arrival.');
  await fill('appr.name', 'Fathimath Riza'); await fill('appr.desig', 'Manager Brand');
  await sign('req.sig');
  await settle();
  check(await page.locator('[data-sig="req.sig"] img').isVisible(), 'requester signature shows in the form');
  let r = await download('#btn-pdf', 'dispatch.pdf', false);
  check(r.suggested === `Dispatch Request - DR-${YEAR}-001 - Aishath Shifza.pdf`, 'dispatch PDF is named after its number and recipient');
  let t = pdfText(r.file);
  check(/DISPATCH REQUEST/.test(t) && /Urgent/.test(t) && t.includes(`DR-${YEAR}-001`), 'dispatch PDF has title, Urgent call-out and number');
  check(/Total quantity: 53/.test(t), 'dispatch PDF totals the quantities (53)');
  check(/Hithadhoo, Addu City/.test(t) && /Fathimath Riza/.test(t) && /Fragile/.test(t), 'dispatch PDF carries address, approver and instructions');
  check(pdfPages(r.file) === 1, 'dispatch request fits on one page');
  pdfPng(r.file, 'dispatch');

  // ---- handover sheet
  await page.click('[data-type="handover"]');
  check((await page.textContent('#headline')) === 'HANDOVER SHEET', 'switches to the handover sheet');
  check((await val('hand.name')) === 'Ahmed Naseem', 'my details fill in "handed over by"');
  await fill('remarks', 'ATV Winner Week 3');
  await fill('items.0.item', 'ATV-058E (White)');
  await page.click('[data-add="items"]');
  await fill('items.1.item', 'Helmet');
  await fill('recv.name', 'Mohamed Ali');
  await page.fill('[data-k="recv.id"]', 'a123456'); await page.press('[data-k="recv.id"]', 'Tab');
  check((await val('recv.id')) === 'A123456', 'ID numbers are kept in capitals');
  await page.check('[data-k="recv.behalf"]');
  check(await page.locator('[data-show-if="recv.behalf"]').isVisible(), '"on behalf of" fields appear');
  await fill('recv.bName', 'Hassan Zahir'); await fill('recv.bId', 'A654321');
  await sign('recv.sig');
  await settle();
  r = await download('#btn-pdf', 'handover.pdf', false);
  t = pdfText(r.file);
  check(/HANDOVER SHEET/.test(t) && /Mohamed Ali, on behalf of Hassan Zahir/.test(t) && /ATV-058E/.test(t), 'handover PDF has the receiver, on behalf of, and items');
  pdfPng(r.file, 'handover');

  // ---- memo, long enough for two pages
  await page.click('[data-type="memo"]');
  check((await val('ref')) === `MEMO-${YEAR}-001`, 'first memo reference is MEMO-' + YEAR + '-001');
  check((await val('from.name')) === 'Ahmed Naseem', 'my details fill in "from"');
  await fill('to', 'Director, Marketing'); await fill('cc', 'Head of Finance');
  await fill('subject', 'Request to approve the Atoll League prize budget');
  const para = 'The Atoll League runs in twelve atolls this season, and each week a winner receives an ATV, with T-shirts and caps for the runners-up. Freight to the atolls is booked in advance, so the budget has to be approved before the orders can be placed.';
  await fill('body', ['This memo asks for approval of the prize budget for Atoll League 2026.', '', 'The budget covers:', '- 12 ATVs for the weekly winners', '- 300 T-shirts and caps', '- Freight to the atolls', '',
    '1. Prizes: MVR 480,000', '2. Freight: MVR 35,000', ''].concat(new Array(9).fill(para + '\n')).concat(['Please approve by 5 January.']).join('\n'));
  await page.click('[data-add="approvers"]');
  await fill('approvers.0.name', 'Fathimath Riza');
  await page.click('[data-add="approvers"]');
  await fill('approvers.1.role', 'Noted by');
  await sign('from.sig');
  await settle();
  check((await page.locator('#pages .page').count()) === 2, 'long memo previews on two pages');
  r = await download('#btn-pdf', 'memo.pdf', false);
  t = pdfText(r.file);
  check(pdfPages(r.file) === 2 && /Page 1 of 2/.test(t) && /Page 2 of 2/.test(t), 'memo PDF has two numbered pages');
  check(/Subject:\s+Request to approve/.test(t) && /CC:\s+Head of Finance/.test(t), 'memo PDF has subject and CC');
  check(/Approved by/.test(t) && /Noted by/.test(t) && /•\s+12 ATVs/.test(t), 'memo PDF has both sign-offs and bullet points');
  check(/Memo\s+·\s+Request to approve/.test(t), 'page 2 repeats the memo subject at the top');
  pdfPng(r.file, 'memo');

  // ---- reload: everything is still there, the memo tab is open again
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  check((await page.textContent('#saved-count')) === '3', 'three documents saved after reload');
  check((await page.textContent('#headline')) === 'MEMO' && (await val('subject')).startsWith('Request to approve'), 'reload reopens the memo');
  await page.click('[data-type="dispatch"]');
  check((await val('to.name')) === 'Aishath Shifza' && (await page.isChecked('[data-k="urgent"]')), 'dispatch request kept after reload');

  // ---- numbering and duplicates
  await page.click('#btn-new');
  await page.click('[data-new="dispatch"]');
  check((await val('ref')) === `DR-${YEAR}-002` && (await val('to.name')) === '', 'a new request gets the next number, DR-' + YEAR + '-002');
  r = await download('#btn-pdf', 'dispatch-empty.pdf', true);
  await page.click('[data-type="memo"]');
  await page.click('#btn-menu');
  await page.click('#m-dup');
  await settle();
  check((await val('ref')) === `MEMO-${YEAR}-002`, 'a duplicated memo gets a new reference');
  check(!(await page.locator('[data-sig="from.sig"] img').count()), 'duplicating clears the signature');
  await fill('subject', 'Second memo');
  await settle();

  // ---- saved list and filters
  await page.click('#btn-saved');
  check((await page.locator('#saved-list li').count()) === 4, 'saved list shows all four documents');
  await page.click('[data-filter="memo"]');
  check((await page.locator('#saved-list li').count()) === 2, 'the Memos filter shows two');
  await page.click('[data-filter="all"]');
  await page.fill('#saved-search', 'shifza');
  check((await page.locator('#saved-list li').count()) === 1, 'search finds the request by recipient');
  await page.fill('#saved-search', '');
  await page.click('#dlg-saved [data-close]');

  // ---- blank forms
  for (const type of ['dispatch', 'handover', 'memo']) {
    await page.click(`[data-type="${type}"]`);
    await page.click('#btn-menu');
    r = await download('#m-blank', `blank-${type}.pdf`);
    t = pdfText(r.file);
    check(!/Shifza|Mohamed Ali|Atoll League prize/.test(t) && pdfPages(r.file) === 1, `blank ${type} form is empty and one page`);
    pdfPng(r.file, 'blank-' + type);
  }

  // ---- backup, and restoring an old Handover Sheet app backup
  await page.click('#btn-menu');
  r = await download('#m-export', 'backup.json');
  const backup = JSON.parse(fs.readFileSync(r.file, 'utf8'));
  check(backup.app === 'document-maker' && backup.docs.length === 4, 'backup holds the four documents');
  const old = { app: 'handover-sheet', version: 1, sheets: [{ id: 'oldsheet1', created: 1, updated: 2, paper: 'a4', date: '2026-11-24', remarks: 'From the old app',
    items: [{ item: 'ATV-001 (Red)', by: 'Ooredoo Maldives', date: '2026-11-24' }], recv: { name: 'Old Receiver', id: 'A1' }, hand: { name: 'Old Sender', desig: 'Officer' } }] };
  const oldFile = path.join(OUT, 'old-handover-backup.json');
  fs.writeFileSync(oldFile, JSON.stringify(old));
  await page.setInputFiles('#m-import-file', oldFile);
  await settle();
  check((await page.textContent('#saved-count')) === '5', 'an old Handover Sheet backup restores as a handover sheet');
  await page.click('#btn-saved');
  await page.click('[data-filter="handover"]');
  check((await page.locator('#saved-list li').count()) === 2, 'it is listed with the handover sheets');
  // delete it again
  await page.click('[data-del="oldsheet1"]');
  await page.click('#confirm-yes');
  await settle();
  check((await page.textContent('#saved-count')) === '4', 'deleting removes it');
  await page.keyboard.press('Escape');

  // ---- phone layout
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('[data-type="dispatch"]');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(OUT, 'phone-form.png') });
  await page.click('#btn-toggle');
  await page.screenshot({ path: path.join(OUT, 'phone-preview.png') });
  check(await page.locator('#preview').isVisible(), 'phone: Preview shows the page');

  check(!errors.length, 'no script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log('All checks passed. Files in ' + OUT);
})().catch((e) => { console.error(e); process.exit(1); });
