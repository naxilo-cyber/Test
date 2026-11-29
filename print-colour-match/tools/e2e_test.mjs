// End-to-end check of the page in headless Chromium.
//   NODE_PATH=<node_modules with pdf-lib, pdfjs-dist, fflate, playwright> node tools/e2e_test.mjs [outDir]
// CDN scripts are served from NODE_PATH so the test runs offline. PCM_FONTS=<folder with Outfit-ExtraBold.ttf,
// Rubik-Regular.ttf ...> makes the screenshots use the brand typefaces. Screenshots and downloads go to outDir.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PDFLib = require('pdf-lib');
const core = require('../core.js');
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const outDir = process.argv[2] || path.join(here, 'out', 'e2e');
fs.mkdirSync(outDir, { recursive: true });
const modules = (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean);
const fonts = process.env.PCM_FONTS;
const fix = (n) => path.join(here, 'fixtures', n);

// the document skeleton the Artifact viewer wraps a published page in
const SKELETON = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
  + '<style>:root{color-scheme:light;padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui,sans-serif}'
  + 'img{max-width:100%}[hidden]{display:none!important}</style></head><body>';
const types = { '.js': 'text/javascript; charset=utf-8', '.ttf': 'font/ttf' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(SKELETON + fs.readFileSync(path.join(root, 'page.html'), 'utf8') + '</body></html>'); return; }
  const file = url.startsWith('/__fonts/') && fonts ? path.join(fonts, path.basename(url)) : path.join(root, url);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port + '/';
const fontCss = !fonts ? '' : [['Outfit', 800, 'Outfit-ExtraBold'], ['Rubik', 400, 'Rubik-Regular'], ['Rubik', 500, 'Rubik-Regular'], ['Rubik', 600, 'Rubik-SemiBold'], ['Rubik', 700, 'Rubik-Bold']]
  .map(([f, w, file]) => `@font-face{font-family:"${f}";font-weight:${w};src:url(${base}__fonts/${file}.ttf)}`).join('\n');

const browser = await chromium.launch();
const errors = [];
async function open(viewport, viewer) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true, deviceScaleFactor: 1 });
  await ctx.route('https://cdn.jsdelivr.net/npm/**', (route) => {
    const m = new URL(route.request().url()).pathname.match(/^\/npm\/((?:@[^/]+\/)?[^@/]+)@[^/]+\/(.+)$/);
    const file = m && modules.map((d) => path.join(d, m[1], m[2])).find((f) => fs.existsSync(f));
    if (file) route.fulfill({ path: file, contentType: 'text/javascript' }); else route.abort();
  });
  await ctx.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ body: fontCss, contentType: 'text/css' }));
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('uncaught: ' + e.message));
  if (viewer) await page.addInitScript(viewer.script, viewer.arg);
  await page.goto(base);
  return page;
}
const text = (page, sel) => page.locator(sel).innerText();
const rowOf = (page, label) => page.locator('#review tr', { hasText: label });
const eng = core.createEngine({ PDFLib });
let passed = 0;
const step = (name) => { passed++; console.log('ok   ' + name); };

// ---------------------------------------------------------------- outside the viewer: built-in materials
{
  const page = await open({ width: 1280, height: 900 }, null);
  await page.waitForSelector('#review table');
  assert.equal(await text(page, '#heroTop'), 'Red on Paper');
  assert.equal(await text(page, '#heroCode'), 'C0 M100 Y100 K0');
  assert.equal(await page.locator('#chart .tile').count(), 13);
  assert.equal(await text(page, '#code-coral'), 'C0 M70 Y58 K0');
  assert.match(await text(page, '#files'), /Sample poster\.pdf\s*Sample file/);
  assert.equal(await page.locator('#editToggle').isVisible(), false);
  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  assert.ok(await noOverflow(), 'the page must not scroll sideways');
  await page.screenshot({ path: path.join(outDir, '1-start-desktop.png'), fullPage: true });
  step('opens with the codes for Paper and the sample poster scanned');

  await page.click('#mat-fabric');
  assert.equal(await text(page, '#heroCode'), 'C4 M100 Y100 K11');
  assert.equal(await text(page, '#code-red'), 'C4 M100 Y100 K11');
  assert.match(await text(page, '#chart .tile:nth-child(1)'), /Fabric build/);
  assert.match(await text(page, '#chart .tile:nth-child(4)'), /Guideline build/);
  step('switching material changes the codes');

  await page.setInputFiles('#file', [fix('device.pdf'), fix('spots.pdf'), fix('canva_like.pdf'), fix('encrypted.pdf'), path.join(root, 'core.js')]);
  await page.waitForFunction(() => document.querySelectorAll('#files .file').length === 4 && !document.querySelector('#files').innerText.includes('Reading'));
  assert.match(await text(page, '#pageError'), /Only PDF files can be converted\. 1 file was skipped/);
  assert.doesNotMatch(await text(page, '#files'), /Sample file/);
  assert.match(await text(page, '#files'), /password-protected/);
  assert.match(await text(page, '#convert'), /Convert 3 files for Fabric/);
  // suggestions: paper red is wrong on fabric and ticked, the ambiguous red is not, cut lines are locked
  assert.equal(await rowOf(page, 'C0 M100 Y100 K0').locator('input[type=checkbox]').isChecked(), true);
  const maybe = rowOf(page, 'C0 M95 Y90 K0');
  assert.equal(await maybe.locator('input[type=checkbox]').isChecked(), false);
  await page.locator('#others summary').click();
  assert.equal(await rowOf(page, 'Spot ink CutContour').locator('input, select').count(), 0);
  await maybe.locator('input[type=checkbox]').check();                       // "yes, that one is meant to be red"
  await rowOf(page, 'RGB 255 / 209 / 0').locator('input[type=checkbox]').uncheck();
  await rowOf(page, 'C20 M30 Y40 K10').locator('select').selectOption('navy');   // pick a brand colour by hand
  assert.equal(await rowOf(page, 'C20 M30 Y40 K10').locator('input[type=checkbox]').isChecked(), true);
  await page.screenshot({ path: path.join(outDir, '2-review-desktop.png'), fullPage: true });
  step('files are scanned, a non-PDF and a protected PDF are turned away, the review list takes choices');

  await page.click('#convert');
  await page.waitForFunction(() => document.querySelectorAll('#results .result').length === 3 && !document.querySelector('#convert').disabled, null, { timeout: 60000 });
  assert.equal(await page.locator('#results .band.fine').count(), 3);
  await page.waitForFunction(() => /full colour/.test(document.querySelector('#results figcaption')?.textContent || ''), null, { timeout: 30000 });
  await page.screenshot({ path: path.join(outDir, '3-converted-desktop.png'), fullPage: true });
  const grab = async (button, name) => {
    const [d] = await Promise.all([page.waitForEvent('download'), button.click()]);
    const to = path.join(outDir, name);
    await d.saveAs(to);
    return { name: d.suggestedFilename(), bytes: new Uint8Array(fs.readFileSync(to)) };
  };
  const one = await grab(page.locator('#results .result', { hasText: 'device_Fabric.pdf' }).getByRole('button', { name: /^Download/ }), 'device_Fabric.pdf');
  assert.equal(one.name, 'device_Fabric.pdf');
  const got = Object.fromEntries((await eng.scan(one.bytes)).colours.map((c) => [c.key, c.paints]));
  assert.deepEqual(got['cmyk|40,1000,1000,110'], { fill: 7, stroke: 2 });         // 3 guideline + paper + RGB + near + the one ticked by hand
  assert.equal(got['cmyk|0,970,1000,0'], undefined);
  assert.equal(got['cmyk|0,950,900,0'], undefined);
  assert.deepEqual(got['cmyk|1000,1000,60,600'], { fill: 2, stroke: 0 });         // the colour mapped to Pantone 2766 by hand
  const zip = await grab(page.locator('#zip'), 'all.zip');
  assert.equal(zip.name, 'print-colour-match_Fabric.zip');
  const names = Object.keys(require('fflate').unzipSync(zip.bytes)).sort();
  assert.deepEqual(names, ['canva_like_Fabric.pdf', 'device_Fabric.pdf', 'spots_Fabric.pdf']);
  const yellow = Object.fromEntries((await eng.scan(require('fflate').unzipSync(zip.bytes)['canva_like_Fabric.pdf'])).colours.map((c) => [c.key, c.paints]));
  assert.deepEqual(yellow['rgb|255,209,0'], { fill: 1, stroke: 0 });              // unticked: untouched
  step('converts three files, shows what changes, downloads one PDF and the zip with the choices applied');

  await page.click('#mat-paper');
  assert.equal(await page.locator('#results .result').count(), 0);
  step('changing the material clears the converted files');
  await page.context().close();
}

// ---------------------------------------------------------------- phone width
{
  const page = await open({ width: 390, height: 844 }, null);
  await page.waitForSelector('#review table');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'no sideways scroll at phone width');
  await page.screenshot({ path: path.join(outDir, '4-start-phone.png'), fullPage: true });
  step('fits a phone without sideways scrolling');
  await page.context().close();
}

// ---------------------------------------------------------------- inside the viewer: shared list, editing, saving
function viewerStub(arg) {
  const docs = new Map(arg.docs), subs = [];
  const snap = () => ({ metadata: { fromCache: false }, docs: Array.from(docs, ([id, d]) => ({ id, exists: true, data: () => JSON.parse(JSON.stringify(d)) })) });
  const fire = () => subs.forEach((f) => setTimeout(() => f(snap()), 0));
  const deny = () => Promise.reject({ code: 'invalid_argument', message: 'no' });
  const col = {
    onSnapshot(next) { subs.push(next); setTimeout(() => next(snap()), 30); return () => {}; },
    add(d) { if (!arg.write) return deny(); const id = 'm' + (docs.size + 1); docs.set(id, d); fire(); return Promise.resolve({ id }); },
    doc: (id) => ({
      set(d) { if (!arg.write) return deny(); docs.set(id, d); fire(); return Promise.resolve(); },
      delete() { if (!arg.write) return deny(); docs.delete(id); fire(); return Promise.resolve(); },
    }),
  };
  window.__saved = [];
  window.__docs = docs;
  const caps = {
    db: { collection: () => col },
    user: { canEdit: () => Promise.resolve(arg.canEdit), can: () => Promise.resolve(arg.canEdit), isOwner: () => Promise.resolve(arg.canEdit) },
    downloads: { save: (r) => { window.__saved.push({ filename: r.filename, size: r.data.size }); return arg.decline ? Promise.reject({ code: 'declined', message: 'no' }) : Promise.resolve({ status: 'saved' }); } },
  };
  window.claude = { use: (n) => Promise.resolve(caps[n] || null) };
}
const seeded = [['paper', { name: 'Paper', order: 1, overrides: { red: [0, 100, 100, 0] } }], ['fabric', { name: 'Fabric', order: 2, overrides: { red: [4, 100, 100, 11] } }],
  ['bad', { name: '', order: 3 }], ['odd', { name: 'Mesh <b>banner</b>', order: 4, overrides: { red: [0, 500, 0, 0], teal: [70, 0, 40, 0], nope: [1, 2, 3, 4] } }]];
{
  const page = await open({ width: 1280, height: 900 }, { script: viewerStub, arg: { docs: seeded, canEdit: true, write: true } });
  await page.waitForSelector('#mat-fabric');
  assert.deepEqual(await page.locator('#materials button').allInnerTexts(), ['Paper', 'Fabric', 'Mesh <b>banner</b>']);   // shown as text; the nameless one is dropped
  await page.click('#mat-odd');
  assert.equal(await text(page, '#code-red'), 'C0 M97 Y100 K0');            // an impossible code is ignored
  assert.equal(await text(page, '#code-teal'), 'C70 M0 Y40 K0');
  await page.click('#mat-fabric');
  await page.click('#editToggle');
  await page.fill('#in-coral-M', '74');
  await page.fill('#in-coral-K', '3.5');
  await page.locator('#chart .tile', { hasText: 'Pantone 178' }).getByRole('button', { name: 'Save code' }).click();
  await page.waitForFunction(() => document.getElementById('code-coral').textContent === 'C0 M74 Y58 K3.5');
  assert.deepEqual(await page.evaluate(() => window.__docs.get('fabric')), { name: 'Fabric', order: 2, overrides: { red: [4, 100, 100, 11], coral: [0, 74, 58, 3.5] } });
  await page.fill('#in-teal-C', '140');
  await page.locator('#chart .tile', { hasText: 'Pantone 333' }).getByRole('button', { name: 'Save code' }).click();
  assert.match(await text(page, '#matEdit'), /must be a number from 0 to 100/);
  await page.locator('#chart .tile', { hasText: 'Pantone 178' }).getByRole('button', { name: 'Use guideline' }).click();
  await page.waitForFunction(() => document.getElementById('code-coral').textContent === 'C0 M70 Y58 K0');
  await page.fill('#matAdd', 'Vinyl sticker');
  await page.getByRole('button', { name: 'Add material' }).click();
  await page.waitForSelector('#materials button:has-text("Vinyl sticker")');
  await page.locator('#materials button', { hasText: 'Vinyl sticker' }).click();
  await page.fill('#matName', 'Vinyl');
  await page.getByRole('button', { name: 'Rename' }).click();
  await page.waitForSelector('#materials button:text-is("Vinyl")');
  await page.screenshot({ path: path.join(outDir, '5-editing-desktop.png'), fullPage: true });
  await page.getByRole('button', { name: 'Delete material' }).click();
  await page.getByRole('button', { name: 'Yes, delete' }).click();
  await page.waitForFunction(() => !Array.from(document.querySelectorAll('#materials button')).some((b) => b.textContent === 'Vinyl'));
  step('editor: codes, a rejected code, back to guideline, add, rename and delete a material');

  await page.click('#mat-paper');
  await page.waitForSelector('#review table');
  await page.click('#convert');
  await page.waitForSelector('#results .band.fine');
  await page.locator('#results .result').getByRole('button', { name: /^Download/ }).first().click();
  await page.waitForFunction(() => /Saved Sample poster_Paper\.pdf/.test(document.querySelector('#results').innerText));
  const saved = await page.evaluate(() => window.__saved);
  assert.equal(saved[0].filename, 'Sample poster_Paper.pdf');
  assert.ok(saved[0].size > 20000);
  step('in the viewer the file is handed to the downloads capability');
  await page.context().close();
}
{
  const page = await open({ width: 1280, height: 900 }, { script: viewerStub, arg: { docs: seeded.slice(0, 2), canEdit: false, write: false, decline: true } });
  await page.waitForSelector('#mat-fabric');
  assert.equal(await page.locator('#editToggle').isVisible(), false);
  await page.waitForSelector('#review table');
  await page.click('#convert');
  await page.waitForSelector('#results .band.fine');
  await page.locator('#results .result').getByRole('button', { name: /^Download/ }).first().click();
  await page.waitForFunction(() => /Not saved: the download was cancelled/.test(document.querySelector('#results').innerText));
  step('a viewer without edit rights gets no editor; a declined download is reported');
  await page.context().close();
}
{
  const page = await open({ width: 1280, height: 900 }, { script: viewerStub, arg: { docs: [], canEdit: true, write: true } });
  await page.waitForSelector('#mat-paper');
  assert.match(await text(page, '#matNote'), /shared list is empty/);
  await page.click('#editToggle');
  assert.equal(await page.locator('#chart .cmyk-edit').count(), 0);          // nothing to edit until a material exists in the shared list
  await page.fill('#matAdd', 'Paper');
  await page.getByRole('button', { name: 'Add material' }).click();
  await page.waitForFunction(() => document.getElementById('matNote').hidden);
  assert.deepEqual(await page.locator('#materials button').allInnerTexts(), ['Paper']);
  step('an empty shared list falls back to the built-in pair until a material is added');
  await page.context().close();
}

await browser.close();
server.close();
if (errors.length) { console.log('console errors:\n  ' + errors.join('\n  ')); process.exit(1); }
console.log(passed + ' steps passed; screenshots in ' + outDir);
