// End-to-end check of the built app in Chromium: fill a sheet, sign it, download the PDF, reload, duplicate.
// Usage: node test/e2e.js <output folder>      (needs Playwright with Chromium)
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const OUT = path.resolve(process.argv[2] || 'test-output');
const APP = 'file://' + path.resolve(__dirname, '..', 'handover-sheet.html');
fs.mkdirSync(OUT, { recursive: true });

function check(cond, msg) { if (!cond) throw new Error('FAILED: ' + msg); console.log('ok  ' + msg); }

async function sign(page, who, wobble) {
  await page.click(`[data-sign="${who}"]`);
  const box = await page.locator('#sign-canvas').boundingBox();
  await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.65);
  await page.mouse.down();
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    await page.mouse.move(box.x + box.width * (0.15 + 0.6 * t), box.y + box.height * (0.6 - 0.25 * Math.sin(t * Math.PI * wobble)), { steps: 2 });
  }
  await page.mouse.up();
  await page.click('#sign-done');
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(APP);
  await page.waitForSelector('body[data-ready="1"]');
  check(await page.locator('#pages svg').count() === 1, 'preview renders one page');

  await page.fill('[data-k="date"]', '2026-11-24');
  await page.fill('[data-k="remarks"]', 'ATV Winner Week 3');
  await page.fill('[data-k="items.0.item"]', 'ATV-058E (White)');
  check(await page.inputValue('[data-k="items.0.by"]') === 'Ooredoo Maldives', 'delivered by defaults to Ooredoo Maldives');
  check(await page.inputValue('[data-k="items.0.date"]') === '2026-11-24', 'item date follows the sheet date');
  await page.click('#btn-add-item');
  await page.fill('[data-k="items.1.item"]', 'Helmet and safety kit, size L, with the matching gloves and the owner\'s manual');
  await page.fill('[data-k="recv.name"]', 'Mohamed Ali');
  await page.fill('[data-k="recv.id"]', 'a000001');
  await page.locator('[data-k="recv.id"]').blur();
  check(await page.inputValue('[data-k="recv.id"]') === 'A000001', 'ID number is set in capitals');
  await page.check('[data-k="recv.behalf"]');
  await page.fill('[data-k="recv.bName"]', 'Aishath Hassan');
  await page.fill('[data-k="recv.bId"]', 'A000002');
  await page.fill('[data-k="hand.name"]', 'Ibrahim Rasheed');
  await page.fill('[data-k="hand.desig"]', 'Assistant Manager Marcomms');
  await sign(page, 'recv', 3);
  await sign(page, 'hand', 5);
  check(await page.locator('[data-sig="recv"] img').count() === 1, 'receiver signature captured');
  await page.waitForTimeout(400);
  const text = await page.locator('#pages').textContent();
  check(text.includes('on behalf of Aishath Hassan') && text.includes('A000001 on behalf of A000002'), 'on-behalf wording in the preview');
  check(text.includes('November 2026'), 'date written out in the preview');
  await page.screenshot({ path: path.join(OUT, 'desktop.png') });
  await page.locator('#pages .page').first().screenshot({ path: path.join(OUT, 'preview-page.png') });

  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-pdf')]);
  await dl.saveAs(path.join(OUT, dl.suggestedFilename()));
  check(dl.suggestedFilename() === 'Handover Sheet - ATV-058E (White) - 2026-11-24.pdf', 'PDF file name: ' + dl.suggestedFilename());
  await page.waitForTimeout(400);
  check((await page.textContent('#status')).includes('PDF made'), 'status shows the PDF was made');

  // reload: the sheet is still there and listed
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  check(await page.inputValue('[data-k="recv.name"]') === 'Mohamed Ali', 'sheet survives a reload');
  check(await page.textContent('#saved-count') === '1', 'one saved sheet');

  // duplicate for next week: receiver and signatures cleared
  await page.click('#btn-menu');
  await page.click('#m-dup');
  check(await page.inputValue('[data-k="recv.name"]') === '', 'duplicate clears the receiver');
  check(await page.inputValue('[data-k="items.0.item"]') === 'ATV-058E (White)', 'duplicate keeps the items');
  check(await page.locator('[data-sig="hand"] img').count() === 0, 'duplicate clears signatures');
  await page.waitForTimeout(500);
  check(await page.textContent('#saved-count') === '2', 'two saved sheets');

  // a long list runs onto a second page, with the table header repeated and page numbers
  for (let i = 1; i <= 24; i++) {
    await page.click('#btn-add-item');
    await page.fill(`[data-k="items.${i}.item"]`, `Promo T-shirt, size M (box ${i})`);
  }
  await page.waitForTimeout(300);
  check(await page.locator('#pages .page').count() === 2, 'long list runs onto a second page');
  check((await page.locator('#pages').textContent()).includes('Page 2 of 2'), 'pages are numbered');
  await page.locator('#pages .page').nth(1).screenshot({ path: path.join(OUT, 'preview-page2.png') });
  await page.click('#btn-pdf');
  const [longPdf] = await Promise.all([page.waitForEvent('download'), page.click('#confirm-yes')]);
  await longPdf.saveAs(path.join(OUT, 'long.pdf'));
  for (let i = 24; i >= 1; i--) await page.click(`[data-remove="${i}"]`);
  check(await page.locator('#pages .page').count() === 1, 'removing items brings it back to one page');

  // a list typed or pasted into the list box: one row per line, bullets and numbering dropped, blank lines skipped.
  // The sheet now has its first item and one empty row, which the list fills first.
  check(await page.locator('#items .item').count() === 2 && await page.inputValue('[data-k="items.1.item"]') === '', 'one empty row left');
  await page.click('#btn-paste');
  check((await page.textContent('#toast')).startsWith('Type or paste a list first'), 'an empty list box asks for a list');
  await page.fill('#paste-list', '- Cap\n\n2. Water bottle\n\t Tote bag  \n');
  await page.click('#btn-paste');
  const got = [];
  for (let i = 0; i < 4; i++) got.push(await page.inputValue(`[data-k="items.${i}.item"]`).catch(() => null));
  check(JSON.stringify(got) === '["ATV-058E (White)","Cap","Water bottle","Tote bag"]' && await page.locator('#items .item').count() === 4,
    'list box fills the empty row, then adds one row per line');
  check(await page.inputValue('#paste-list') === '' && (await page.textContent('#toast')) === '3 items added.', 'list box clears and says how many');
  check(await page.inputValue('[data-k="items.3.by"]') === 'Ooredoo Maldives' && await page.inputValue('[data-k="items.3.date"]') === await page.inputValue('[data-k="date"]'),
    'listed rows get the default delivered by and the sheet date');
  await page.fill('#paste-list', 'Lanyard');
  await page.press('#paste-list', 'Control+Enter');
  check(await page.inputValue('[data-k="items.4.item"]') === 'Lanyard', 'Ctrl+Enter adds the list');
  await page.waitForTimeout(300);
  check((await page.locator('#pages').textContent()).includes('Water bottle'), 'listed rows show in the preview');
  for (let i = 4; i >= 1; i--) await page.click(`[data-remove="${i}"]`);

  // missing details prompt, then the blank form
  await page.click('#btn-pdf');
  check(await page.locator('#dlg-confirm[open]').count() === 1, 'missing details are flagged before the PDF');
  await page.click('#confirm-no');
  await page.click('#btn-menu');
  const [blank] = await Promise.all([page.waitForEvent('download'), page.click('#m-blank')]);
  await blank.saveAs(path.join(OUT, 'blank.pdf'));
  check(blank.suggestedFilename() === 'Handover Sheet - blank form.pdf', 'blank form downloads');
  await page.click('#btn-menu');
  const [fillable] = await Promise.all([page.waitForEvent('download'), page.click('#m-fillable')]);
  await fillable.saveAs(path.join(OUT, 'fillable.pdf'));
  const want = fs.readFileSync(path.join(__dirname, '..', 'handover-sheet-fillable.pdf'));
  check(fillable.suggestedFilename() === 'Handover Sheet - fillable form.pdf' && fs.readFileSync(path.join(OUT, 'fillable.pdf')).equals(want),
    'fillable PDF form downloads, byte for byte the built form');

  // saved list and delete
  await page.click('#btn-saved');
  check(await page.locator('#saved-list li').count() === 2, 'saved list shows both sheets');
  await page.screenshot({ path: path.join(OUT, 'saved.png') });
  await page.keyboard.press('Escape');

  // phone
  const phone = await browser.newContext({ ...require('playwright').devices['Pixel 7'], acceptDownloads: true });
  const p2 = await phone.newPage();
  p2.on('pageerror', (e) => errors.push(e.message));
  await p2.goto(APP);
  await p2.waitForSelector('body[data-ready="1"]');
  await p2.fill('[data-k="remarks"]', 'ATV Winner Week 4');
  await p2.fill('#paste-list', 'ATV-061B (Red)\nHelmet, size M');
  await p2.locator('#paste-list').scrollIntoViewIfNeeded();
  await p2.screenshot({ path: path.join(OUT, 'phone-list.png') });
  await p2.click('#btn-paste');
  check(await p2.inputValue('[data-k="items.0.item"]') === 'ATV-061B (Red)' && await p2.inputValue('[data-k="items.1.item"]') === 'Helmet, size M' &&
    await p2.locator('#items .item').count() === 2, 'list box fills the empty first row, then adds rows');
  await p2.evaluate(() => window.scrollTo(0, 0));
  await p2.screenshot({ path: path.join(OUT, 'phone-form.png') });
  await p2.click('[data-sign="recv"]');
  await p2.waitForTimeout(200);
  await p2.screenshot({ path: path.join(OUT, 'phone-sign.png') });
  await p2.click('#sign-cancel');
  await p2.click('#btn-toggle');
  await p2.waitForTimeout(200);
  await p2.screenshot({ path: path.join(OUT, 'phone-preview.png') });

  check(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
