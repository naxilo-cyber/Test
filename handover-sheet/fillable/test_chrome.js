// Fills the fillable PDF in Chromium's own PDF viewer (PDFium, which runs form scripts) and takes screenshots:
// typing, linked dates, adding rows, removing a row, the 10-row limit. Usage: node fillable/test_chrome.js <out dir>
// Needs Playwright with the full Chromium build (headless shell has no PDF viewer).
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const PDF = path.resolve(process.argv[3] || path.join(__dirname, '..', 'handover-sheet-fillable.pdf'));
const OUT = path.resolve(process.argv[2] || 'test-output');
fs.mkdirSync(OUT, { recursive: true });

// Where the viewer draws the page at this window size (87%): page left/top in px, px per mm.
const LEFT = 306, TOP = 58, K = 689 / 210;
const at = (xmm, ymm) => [LEFT + xmm * K, TOP + ymm * K];
const ROW = 8.593, ROWS_TOP = 67.6;
const addButton = (n) => at(24 + 13.5, ROWS_TOP + n * ROW + 2.2 + 3.2);
const removeButton = (i) => at(186 + 2 + 2.5, ROWS_TOP + (i - 0.5) * ROW);
const cell = (i, c) => at([40, 115, 160][c], ROWS_TOP + (i - 0.5) * ROW);

(async () => {
  const browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage({ viewport: { width: 1000, height: 1300 } });
  const dialogs = [];
  page.on('dialog', async (d) => { dialogs.push(d.message()); await d.accept(); });
  await page.goto('file://' + PDF);
  await page.waitForTimeout(3500);
  const click = async (xy, wait = 500) => {   // hover first, as a person would: the viewer arms a button on hover
    await page.mouse.move(xy[0], xy[1], { steps: 4 });
    await page.waitForTimeout(150);
    await page.mouse.click(xy[0], xy[1]);
    await page.waitForTimeout(wait);
  };
  const shot = (name) => page.screenshot({ path: path.join(OUT, name), clip: { x: 300, y: 56, width: 700, height: 1000 } });

  await click(at(60, 42));                   // Date
  await page.keyboard.type('15 December 2026');
  await page.keyboard.press('Tab');
  await page.keyboard.type('ATV Winner Week 5');
  await page.keyboard.press('Tab');
  await page.keyboard.type('ATV-070C (Blue)');
  await click(at(120, 285));                 // an empty spot: commits the field
  const items = ['Helmet', 'Gloves', 'Raincoat'];
  for (let n = 1; n <= items.length; n++) {
    await click(addButton(n), 800);
    await page.keyboard.type(items[n - 1]);  // the new row's Item field has the focus
    await click(at(120, 285));
  }
  await shot('chrome-4-items.png');

  await click(removeButton(2), 1200);        // asks first, because the row has an item
  await shot('chrome-removed-2.png');

  for (let n = 3; n < 10; n++) await click(addButton(n), 700);
  await click(addButton(10), 1200);          // the 11th: says the sheet is full
  await shot('chrome-10-items.png');
  await browser.close();
  const want = ['Remove "Helmet" from the sheet?', 'This sheet has room for 10 items. Please use a second sheet for the rest.'];
  if (JSON.stringify(dialogs) !== JSON.stringify(want)) throw new Error('unexpected dialogs: ' + JSON.stringify(dialogs));
  console.log('ok  typed, added 3 items, removed one (with its question), stopped at 10 items');
  console.log('    screenshots in ' + OUT + ': chrome-4-items.png, chrome-removed-2.png, chrome-10-items.png');
})().catch((e) => { console.error(e); process.exit(1); });
