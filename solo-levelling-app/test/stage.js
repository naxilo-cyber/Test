/* Opens the app's page in a phone-sized browser, with the stand-in phone and the stand-in Strava behind it. */
const fs = require('fs'), path = require('path');
const {chromium} = require('playwright');
const {FakeStrava} = require('./fake-strava.js');

const WEB = path.join(__dirname, '../web'), ORIGIN = 'https://app.sololevelling.invalid/';
const TYPES = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2'};
// The Honor Magic 6 Pro is 1280 pixels wide. At its usual display size that is 427 wide on a page.
const PHONE = {width: 427, height: 933};

let browser = null;
const open = async ({data, size = PHONE, scale = 1, text = 1, now, zone = 'Etc/GMT-5', insets, before} = {}) => {
  browser ??= chromium.launch();
  const context = await (await browser).newContext({viewport: size, deviceScaleFactor: scale, timezoneId: zone, hasTouch: true, isMobile: true, locale: 'en-GB'});
  const page = await context.newPage(), strava = new FakeStrava(data), errors = [];
  if (now) { await page.clock.install({time: now}); strava.ahead = now - Date.now(); }
  page.on('pageerror', (e) => errors.push('page: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url()), file = path.join(WEB, url.pathname);
    if (!url.href.startsWith(ORIGIN) || !fs.existsSync(file)) { errors.push('unexpected request: ' + url.href); return route.abort(); }
    return route.fulfill({body: fs.readFileSync(file), contentType: TYPES[path.extname(file)] || 'text/plain'});
  });
  await page.exposeFunction('__net', async (method, url, headers, body) => JSON.stringify(await strava.answer(method, url, JSON.parse(headers), body)));
  await page.addInitScript({path: path.join(__dirname, 'phone-double.js')});
  if (text !== 1) await page.addInitScript(`window.__text = ${text}`);
  if (insets) await page.addInitScript(`window.__insets = '${JSON.stringify(insets)}'`);
  if (before) await page.addInitScript(before);
  const start = () => page.goto(ORIGIN + 'index.html');
  await start();

  const calls = () => page.evaluate(() => window.__calls);
  const view = () => page.evaluate(() => [...document.querySelectorAll('.view')].filter((v) => !v.hidden).map((v) => v.id).join());
  const settled = () => page.waitForFunction(() => !document.getElementById('refresh').classList.contains('is-busy'), null, {timeout: 20000});
  // From the first screen to a finished first sync.
  const connect = async (answer = {}) => {
    await page.fill('#client-id', strava.key.id);
    await page.fill('#client-secret', strava.key.secret);
    await page.click('#key-form button[type=submit]');
    const asked = (await calls()).opened.at(-1).url;
    await page.evaluate((link) => window.__arrive(link), strava.approve(asked, answer));
  };
  // Anything on screen that sticks out past the edge, or text that does not fit its own box.
  const spills = () => page.evaluate(() => {
    const out = [], W = innerWidth;
    document.querySelectorAll('.view:not([hidden]) *').forEach((el) => {
      if (el.closest('[hidden], .sl-gate, svg, .pull') || !el.getClientRects().length) return;
      const r = el.getBoundingClientRect(), label = (el.className || el.tagName) + ' "' + el.textContent.trim().slice(0, 40) + '"';
      if (r.right > W + 1 || r.left < -1) out.push('past the edge: ' + label + ' ' + Math.round(r.left) + ' to ' + Math.round(r.right));
      // The title tabs carry a small line on each side, and the week labels may run past their own square.
      if (!el.children.length && !el.matches('.sl-tab, .sl-past small') && el.clientWidth && el.scrollWidth > el.clientWidth + 1 && !/^(INPUT|SELECT|OPTION)$/.test(el.tagName) && getComputedStyle(el).textOverflow !== 'ellipsis') out.push('does not fit: ' + label);
    });
    // Neighbours that run into each other.
    document.querySelectorAll('.view:not([hidden]) :is(.sl-log tr, .sl-stats, .sl-exp-text, .sl-terms p, .sl-goals li, .sl-ladder li, .sl-skills li, .sl-items li, .sl-saga li, .sl-chips, .dock, .sl-form div, .sl-who)').forEach((box) => {
      const kids = [...box.children].filter((k) => k.getClientRects().length && getComputedStyle(k).visibility !== 'hidden').map((k) => {
        const range = document.createRange(); range.selectNodeContents(k); const r = range.getBoundingClientRect(); return [k, r.width ? r : k.getBoundingClientRect()]; });
      for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
        const [a, p] = kids[i], [b, q] = kids[j];
        if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1.5 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 4) out.push('overlap: ' + a.textContent.trim().slice(0, 30) + ' / ' + b.textContent.trim().slice(0, 30));
      }
    });
    return out;
  });
  // Lets time pass on the page and at Strava together. Needs `now`.
  const skip = async (ms) => { strava.ahead += ms; await page.clock.fastForward(ms); };
  // What the page says in one place, and what the phone holds under one name.
  const says = (selector) => page.evaluate((q) => { const el = document.querySelector(q); return !el || el.closest('[hidden]') ? null : el.innerText.replace(/\s+/g, ' ').trim(); }, selector);
  const held = (name) => page.evaluate((n) => JSON.parse(localStorage.getItem('store.' + n)), name);
  const until = (fn, arg) => page.waitForFunction(fn, arg, {timeout: 20000});
  return {page, strava, errors, spills, skip, says, held, until, start, calls, view, settled, connect, close: () => context.close()};
};

module.exports = {open, PHONE, ORIGIN, finish: async () => (await browser)?.close()};
