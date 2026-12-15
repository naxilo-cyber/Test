// Checks the app as it runs from its claude.ai link, with a stand-in for the platform's db, user and downloads
// capabilities. The stand-in database lives in this test process, as the real one lives on a server, so it
// survives a reload.
// Usage: node test/claude-mode.js <output folder>      (needs Playwright with Chromium)
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const OUT = path.resolve(process.argv[2] || 'test-output');
const APP = 'file://' + path.resolve(__dirname, '..', 'handover-sheet.html');
fs.mkdirSync(OUT, { recursive: true });
function check(cond, msg) { if (!cond) throw new Error('FAILED: ' + msg); console.log('ok  ' + msg); }

const STORE = {};   // path -> JSON text
function fakeDb(op, path, json) {
  if (op === 'set') STORE[path] = json;
  else if (op === 'delete') delete STORE[path];
  else if (op === 'list') return Object.keys(STORE).filter((k) => k.startsWith(path + '/') && !k.slice(path.length + 1).includes('/')).map((k) => [k, STORE[k]]);
  return op === 'get' ? (path in STORE ? STORE[path] : null) : null;
}

function fakeClaude() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const snap = (path, json) => ({ id: path.split('/').pop(), exists: json != null, data: () => (json != null ? JSON.parse(json) : undefined), metadata: { fromCache: false, hasPendingWrites: false } });
  const doc = (path) => {
    if (path.split('/').length % 2) throw new TypeError('document paths have an even number of segments: ' + path);
    return {
      path, id: path.split('/').pop(),
      get: async () => { await wait(80); return snap(path, await window.fakeDb('get', path)); },
      set: async (d) => { await wait(60); if (JSON.stringify(d).length > 256 * 1024) throw { code: 'invalid_argument' }; await window.fakeDb('set', path, JSON.stringify(d)); },
      delete: async () => { await wait(40); await window.fakeDb('delete', path); },
      collection: (sub) => collection(path + '/' + sub)
    };
  };
  const collection = (path) => {
    if (!(path.split('/').length % 2)) throw new TypeError('collection paths have an odd number of segments: ' + path);
    return {
      path, doc: (id) => doc(path + '/' + id),
      get: async () => {
        await wait(80);
        const docs = (await window.fakeDb('list', path)).map(([k, json]) => snap(k, json));
        return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false, hasPendingWrites: false } };
      }
    };
  };
  window.__saved = [];
  const caps = {
    db: { doc, collection },
    user: { id: async () => 'viewer1', isOwner: async () => true },
    downloads: { save: async ({ filename, data }) => { window.__saved.push({ filename, size: data.size }); return { status: 'saved' }; } }
  };
  window.claude = { use: (name) => wait(400).then(() => caps[name] || null) };
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.exposeFunction('fakeDb', fakeDb);
  await ctx.addInitScript(fakeClaude);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(APP);
  await page.waitForSelector('body[data-ready="1"]');
  await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('Saved to your Claude account'));
  check(true, 'connects to private storage');
  check(await page.locator('#btn-print').isHidden(), 'Print is hidden inside claude.ai');
  check(await page.locator('#btn-share').isHidden(), 'Share is hidden inside claude.ai');

  await page.fill('[data-k="remarks"]', 'ATV Winner Week 5');
  await page.fill('[data-k="items.0.item"]', 'ATV-070C (Blue)');
  await page.fill('[data-k="recv.name"]', 'Mohamed Ali');
  await page.fill('[data-k="recv.id"]', 'A000001');
  await page.fill('[data-k="hand.name"]', 'Ibrahim Rasheed');
  await page.fill('[data-k="hand.desig"]', 'Assistant Manager Marcomms');
  await page.click('#remember-me');
  await page.click('[data-sign="recv"]');
  const box = await page.locator('#sign-canvas').boundingBox();
  await page.mouse.move(box.x + 100, box.y + box.height * 0.6); await page.mouse.down();
  for (let i = 0; i < 30; i++) await page.mouse.move(box.x + 100 + i * 12, box.y + box.height * (0.6 - 0.2 * Math.sin(i / 4)));
  await page.mouse.up(); await page.click('#sign-done');
  await page.waitForTimeout(1200);

  const db = { ...STORE };
  const keys = Object.keys(db);
  const sheetKeys = keys.filter((k) => k.startsWith('data/users/viewer1/profile/sheets/'));
  check(sheetKeys.length === 1, 'one sheet document in the viewer’s private area');
  const sheetDoc = JSON.parse(db[sheetKeys[0]]);
  check(sheetDoc.recv.name === 'Mohamed Ali' && sheetDoc.recv.sig && sheetDoc.recv.sig.src.startsWith('data:image/png'), 'sheet document holds the details and the signature');
  console.log('    sheet document size: ' + db[sheetKeys[0]].length + ' bytes');
  const profile = JSON.parse(db['data/users/viewer1/profile']);
  check(profile.currentId === sheetDoc.id && profile.prefs.me.name === 'Ibrahim Rasheed', 'profile keeps the open sheet and “my details”');
  check(keys.every((k) => k.startsWith('data/users/viewer1/')), 'nothing written outside the private area');

  await page.click('#btn-pdf');
  await page.waitForFunction(() => window.__saved.length === 1);
  const saved = await page.evaluate(() => window.__saved[0]);
  check(saved.filename === 'Handover Sheet - ATV-070C (Blue) - ' + sheetDoc.date + '.pdf' && saved.size > 20000, 'PDF goes through the download capability: ' + saved.filename);
  await page.waitForTimeout(600);
  const exported = JSON.parse(STORE[sheetKeys[0]]).exported;
  check(exported > 0, 'PDF made is recorded on the sheet');
  await page.click('#btn-menu');
  await page.click('#m-fillable');
  await page.waitForFunction(() => window.__saved.length === 2);
  const form = await page.evaluate(() => window.__saved[1]);
  const formSize = require('fs').statSync(path.join(__dirname, '..', 'handover-sheet-fillable.pdf')).size;
  check(form.filename === 'Handover Sheet - fillable form.pdf' && form.size === formSize, 'fillable PDF form goes through the download capability');

  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  await page.waitForFunction(() => document.querySelector('[data-k="recv.name"]').value === 'Mohamed Ali', null, { timeout: 8000 });
  check(true, 'the open sheet comes back after a reload');
  check(await page.locator('[data-sig="recv"] img').count() === 1, 'signature comes back after a reload');
  check(await page.textContent('#saved-count') === '1', 'saved count is 1');

  await page.click('#btn-new');
  check(await page.inputValue('[data-k="hand.name"]') === 'Ibrahim Rasheed', 'new sheet starts with “my details”');
  await page.fill('[data-k="items.0.item"]', 'ATV-071D (Black)');
  await page.waitForTimeout(1000);
  await page.click('#btn-saved');
  check(await page.locator('#saved-list li').count() === 2, 'two saved sheets listed');
  await page.click('#saved-list [data-del] >> nth=0');
  await page.click('#confirm-yes');
  await page.waitForTimeout(800);
  const after = Object.keys(STORE).filter((k) => k.includes('/sheets/')).length;
  check(after === 1, 'deleting removes the document');
  await page.keyboard.press('Escape');
  await page.screenshot({ path: path.join(OUT, 'claude-mode.png') });

  // a viewer with no private storage (signed out): falls back to the browser and says so
  const ctx2 = await browser.newContext({ viewport: { width: 400, height: 800 } });
  await ctx2.addInitScript(() => { window.claude = { use: () => new Promise((r) => setTimeout(() => r(null), 300)) }; });
  const p2 = await ctx2.newPage();
  p2.on('pageerror', (e) => errors.push(e.message));
  await p2.goto(APP);
  await p2.waitForSelector('body[data-ready="1"]');
  await p2.waitForFunction(() => !document.querySelector('#status').textContent.startsWith('Opening'));
  check((await p2.textContent('#status')).startsWith('Saved on this device'), 'without private storage it falls back to the browser');
  await p2.fill('[data-k="items.0.item"]', 'X'); await p2.fill('[data-k="recv.name"]', 'Y'); await p2.fill('[data-k="recv.id"]', 'Z');
  await p2.fill('[data-k="hand.name"]', 'Q'); await p2.fill('[data-k="hand.desig"]', 'R');
  await p2.click('#btn-pdf');
  await p2.waitForTimeout(400);
  check((await p2.textContent('#toast')).includes('cannot be saved in this view'), 'with no download capability it says so');
  await p2.screenshot({ path: path.join(OUT, 'claude-mode-phone.png') });

  check(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
