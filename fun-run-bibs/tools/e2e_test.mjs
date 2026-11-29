// End-to-end check of the page in headless Chromium.
//   NODE_PATH=<node_modules with pdf-lib, pdfjs-dist, xlsx> node tools/e2e_test.mjs <design.pdf> <export.xlsx> <outDir>
// CDN scripts are served from NODE_PATH so the test runs offline. Saves screenshots, the built PDF
// and the cleaned list into outDir and prints what the page reported.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const [design, exportFile, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const modules = (process.env.NODE_PATH || '').split(path.delimiter)[0];
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port + '/';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('uncaught: ' + e.message));
await ctx.route('https://cdn.jsdelivr.net/npm/**', (route) => {
  const m = new URL(route.request().url()).pathname.match(/^\/npm\/((?:@[^/]+\/)?[^@/]+)@[^/]+\/(.+)$/);
  const file = m && path.join(modules, m[1], m[2]);
  if (file && fs.existsSync(file)) route.fulfill({ path: file, contentType: 'text/javascript' }); else route.abort();
});
await ctx.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ body: '', contentType: 'text/css' }));

const text = (sel) => page.locator(sel).innerText();
const save = async (click, name) => {
  const [d] = await Promise.all([page.waitForEvent('download'), page.click(click)]);
  const to = path.join(outDir, name);
  await d.saveAs(to);
  return { suggested: d.suggestedFilename(), to };
};
const report = {};

await page.goto(base);
await page.waitForFunction(() => document.querySelector('#rows td.status')?.textContent.includes('Maldives'));
report.example = { callout: await text('.circle'), rows: await page.locator('#rows tr').count(), buildDisabled: await page.isDisabled('#buildAll') };
await page.screenshot({ path: path.join(outDir, '1-start.png'), fullPage: true });

await page.setInputFiles('#fileDesign', design);
await page.waitForSelector('#designMessages .band');
report.design = await text('#designMessages');
await page.waitForFunction(() => !document.getElementById('proofCanvas').hidden, null, { timeout: 20000 });
await page.fill('#startNumber', '6118');
await page.waitForTimeout(600);
report.proofCaption = await text('#proofCaption');
await page.screenshot({ path: path.join(outDir, '2-design-loaded.png'), fullPage: true });

await page.setInputFiles('#fileList', exportFile);
await page.waitForFunction(() => !document.querySelector('#listLine .tag'));
report.list = { line: await text('#listLine'), messages: await text('#listMessages'), rows: await page.locator('#rows tr').count(),
  statuses: await page.locator('#rows td.status').allInnerTexts(), blockers: await text('#blockers'), callout: await text('.circle') };
await page.screenshot({ path: path.join(outDir, '3-export-loaded.png'), fullPage: true });

// fix what the page flags: every row whose status names a problem gets a real country
const fixes = await page.evaluate(() => Array.from(document.querySelectorAll('#rows tr')).map((tr, i) => tr.querySelector('.dot.problem') ? i : -1).filter((i) => i >= 0));
for (const i of fixes) await page.fill('#country-' + i, 'Maldives');
await page.waitForTimeout(400);
report.afterFix = { fixedRows: fixes, blockers: await text('#blockers'), buildDisabled: await page.isDisabled('#buildAll') };

const t0 = Date.now();
await page.click('#buildAll');
await page.waitForSelector('#result:not([hidden])', { timeout: 180000 });
report.build = { seconds: (Date.now() - t0) / 1000, title: await text('#resultTitle'), checks: await page.locator('#checks li').allInnerTexts(),
  tiles: await page.locator('#tiles .tile').count(), flaggedTiles: await page.locator('#tiles .tile.flagged').count() };
await page.screenshot({ path: path.join(outDir, '4-built.png'), fullPage: true });
report.pdf = await save('#savePdf', 'browser-bibs.pdf');
report.cleanList = await save('#saveList', 'browser-clean-list.xlsx');
report.saveNote = await text('#saveNote');

await page.click('#logBatch');
await page.waitForTimeout(300);
report.log = { note: await text('#logNote'), box: await text('#logBox') };
await page.fill('#startNumber', '6120');
await page.waitForTimeout(300);
report.overlap = await text('#numberMessages');

await page.setViewportSize({ width: 400, height: 800 });
await page.waitForTimeout(600);
report.phone = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
await page.screenshot({ path: path.join(outDir, '5-phone.png'), fullPage: true });

report.errors = errors;
console.log(JSON.stringify(report, null, 1));
await browser.close();
server.close();
