// Checks the app as it runs from its claude.ai link, with a stand-in for the platform's db, user and downloads
// capabilities. The stand-in database lives in this test process, as the real one lives on a server, so it
// survives a reload.
// Usage: node test/claude-mode.js <output folder>      (needs Playwright with Chromium)
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const OUT = path.resolve(process.argv[2] || 'test-output');
const APP = 'file://' + path.resolve(__dirname, '..', 'document-maker.html');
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
  const fill = (k, v) => page.fill(`[data-k="${k}"]`, v);
  const val = (k) => page.inputValue(`[data-k="${k}"]`);
  const connected = () => page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('Saved to your Claude account'));
  await page.goto(APP);
  await page.waitForSelector('body[data-ready="1"]');
  await connected();
  check(true, 'connects to private storage');
  check(await page.locator('#btn-print').isHidden(), 'Print is hidden inside claude.ai');
  check(await page.locator('#btn-share').isHidden(), 'Share is hidden inside claude.ai');

  // dispatch request with a signature
  await fill('to.name', 'Aishath Shifza');
  await fill('to.addr', 'Hithadhoo, Addu City');
  await fill('items.0.desc', 'Ooredoo caps'); await fill('items.0.qty', '30');
  await fill('req.name', 'Ahmed Naseem');
  await page.click('[data-sign="req.sig"]');
  const box = await page.locator('#sign-canvas').boundingBox();
  await page.mouse.move(box.x + 100, box.y + box.height * 0.6); await page.mouse.down();
  for (let i = 0; i < 30; i++) await page.mouse.move(box.x + 100 + i * 12, box.y + box.height * (0.6 - 0.2 * Math.sin(i / 4)));
  await page.mouse.up();
  await page.click('#sign-done');
  // a memo too
  await page.click('[data-type="memo"]');
  await fill('to', 'Director, Marketing'); await fill('subject', 'Budget approval'); await fill('body', 'Please approve.');
  await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('Saved to your Claude account'));
  await page.waitForTimeout(800);

  const keys = Object.keys(STORE);
  const docKeys = keys.filter((k) => k.startsWith('data/users/viewer1/profile/docs/'));
  check(docKeys.length === 2, 'two documents stored in the viewer’s private area');
  const stored = docKeys.map((k) => JSON.parse(STORE[k]));
  const disp = stored.find((d) => d.type === 'dispatch');
  check(disp && disp.req.sig && disp.req.sig.src.startsWith('data:image/png'), 'the signature is stored with the request');
  const profile = JSON.parse(STORE['data/users/viewer1/profile']);
  check(profile.active === 'memo' && profile.open.dispatch === disp.id, 'the profile remembers the open tab and documents');
  check(!keys.some((k) => !k.startsWith('data/users/viewer1/')), 'nothing is written outside the viewer’s own area');

  // downloads go through claude.ai's save prompt
  await page.click('#btn-pdf');
  await page.waitForSelector('#dlg-confirm[open]');   // the memo has no sender yet: the app lists it first
  check((await page.textContent('#confirm-body')).includes('Who it is from'), 'empty details are listed before export');
  await page.click('#confirm-yes');
  await page.waitForFunction(() => window.__saved.length === 1);
  const saved = await page.evaluate(() => window.__saved[0]);
  check(saved.filename === 'Memo - Budget approval - ' + (await val('date')) + '.pdf' && saved.size > 10000, 'Download PDF saves through claude.ai downloads');

  // reload: the documents come back from storage
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  await connected();
  await page.waitForFunction(() => document.querySelector('#saved-count').textContent === '2');
  check((await page.textContent('#headline')) === 'MEMO' && (await val('subject')) === 'Budget approval', 'reload reopens the memo from storage');
  await page.click('[data-type="dispatch"]');
  check((await val('to.name')) === 'Aishath Shifza' && await page.locator('[data-sig="req.sig"] img').isVisible(), 'the request and its signature come back');
  await page.click('#btn-new'); await page.click('[data-new="dispatch"]');
  check((await val('ref')).endsWith('-002'), 'numbering continues from stored requests');

  // delete removes it from storage
  await page.click('#btn-saved');
  await page.click(`[data-del="${disp.id}"]`);
  await page.click('#confirm-yes');
  await page.waitForTimeout(600);
  check(!(('data/users/viewer1/profile/docs/' + disp.id) in STORE), 'deleting removes the stored document');

  check(!errors.length, 'no script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log('All checks passed.');
})().catch((e) => { console.error(e); process.exit(1); });
