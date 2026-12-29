/* What can happen between the runner, the app and Strava, played through on a stand-in Strava.
   Run with: node test/scenarios.js [part of a name] */

process.env.TZ = 'Etc/GMT-5'; // five hours ahead of UTC
const assert = require('assert/strict');
const fs = require('fs'), path = require('path');
const {open, finish} = require('./stage.js');
const madeUp = require('./made-up.js');

const NOW = new Date('2026-12-30T09:07:00+05:00').getTime(), MIN = 6e4, HOUR = 36e5, DAY = 864e5;
const stage = (options = {}) => open({data: madeUp(options.count ?? 40, new Date(NOW)), now: NOW, ...options});
const run = (id, more = {}) => ({resource_state: 2, id, name: 'Lunch Run', distance: 5210, moving_time: 1800, elapsed_time: 1810, type: 'Run', sport_type: 'Run', workout_type: 0,
  start_date_local: '2026-12-30T07:30:00Z', average_speed: 2.894, average_cadence: 80, pr_count: 3, gear_id: 'g20000001', ...more});
const opens = (s) => s.calls().then((c) => c.opened.at(-1));
const notice = (s) => s.says('#notice');
const details = (s) => s.strava.log.filter((l) => /^GET .*\/activities\/\d+$/.test(l)).length;
// Blocks on screen that still wait for a value.
const loading = (s) => s.page.evaluate(() => [...document.querySelectorAll('.is-loading')].filter((el) => !el.closest('[hidden]')).length);
const clean = (s, allowed = []) => assert.deepEqual(s.errors.filter((e) => !allowed.some((a) => e.includes(a))), []);

const SCENARIOS = {
  async 'the page, its stand-in and the Java code agree on every call'(s) {
    const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), J = 'android/java/app/sololevelling/runner/';
    const count = (list) => (list.trim() ? list.split(/,(?![^(]*\))/).length : 0);
    const java = {};
    for (const [, name, takes] of read(J + 'Bridge.java').matchAll(/@JavascriptInterface\s+public (?:synchronized )?\w+ (\w+)\(([^)]*)\)/g)) java[name] = count(takes);
    assert.deepEqual(await s.page.evaluate(() => Object.fromEntries(Object.entries(window.App).map(([name, f]) => [name, f.length]))), java);
    const used = [...read('web/phone.js').matchAll(/App\.(\w+)\(((?:[^()]|\([^()]*\))*)\)/g)];
    assert.deepEqual([...new Set(used.map((u) => u[1]))].sort(), Object.keys(java).sort());
    for (const [, name, gives] of used) assert.equal(count(gives), java[name], name);
    const back = [...(read(J + 'Bridge.java') + read(J + 'MainActivity.java')).matchAll(/tell\("(\w+)\(/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(back)].sort(), await s.page.evaluate(() => Object.keys(window.native).sort()));
  },

  async 'first start asks for a key and contacts nobody'(s) {
    assert.equal(await s.view(), 'setup');
    assert.equal(s.strava.log.length, 0);
    assert.equal((await s.calls()).ready, true);
    await s.page.click('#open-key-page');
    assert.deepEqual(await opens(s), {url: 'https://www.strava.com/settings/api', inBrowser: true});
    await s.page.click('[data-copy=localhost]');
    assert.deepEqual((await s.calls()).copied, ['localhost']);
  },

  async 'a mistyped key is caught before anything is sent'(s) {
    const go = () => s.page.click('#key-form button[type=submit]');
    await go();
    assert.match(await s.says('#client-id-wrong'), /Enter the Client ID/);
    assert.match(await s.says('#client-secret-wrong'), /Enter the Client Secret/);
    await s.page.fill('#client-id', '12a');
    await s.page.fill('#client-secret', 'abc123');
    await go();
    assert.match(await s.says('#client-id-wrong'), /is a number/);
    assert.match(await s.says('#client-secret-wrong'), /40 characters. This one has 6/);
    await s.page.fill('#client-secret', 'z'.repeat(40));
    await go();
    assert.match(await s.says('#client-secret-wrong'), /only digits and the letters a to f/);
    assert.equal((await s.calls()).opened.length, 0);
    // What was typed survives the app being closed in the middle.
    await s.page.fill('#client-id', '777');
    await s.start();
    assert.equal(await s.page.inputValue('#client-id'), '777');
    await s.page.evaluate(() => { window.__clip = ' 123 456\n'; });
    await s.page.click('[data-paste=client-id]');
    assert.equal((await s.held('draft')).id, '123456');
  },

  async 'the keyboard does not cover the field being filled in'(s) {
    await s.page.focus('#client-secret');
    await s.page.evaluate(() => document.querySelector('#setup .scroll').scrollTo(0, 1e5));
    await s.page.setViewportSize({width: 427, height: 560});
    await s.until(() => { const r = document.getElementById('client-secret').getBoundingClientRect(); return r.top > 60 && r.bottom < innerHeight; });
  },

  async 'no field makes the web view ask Google what it is for'(s) {
    // It leaves forms alone that look like a search, and asks about all others.
    assert.deepEqual(await s.page.evaluate(() => [...document.querySelectorAll('input, textarea')].filter((el) => new URL(el.form?.action || location).pathname !== '/search').map((el) => el.id)), []);
  },

  async 'connecting asks for the right things, then fills every tab'(s) {
    s.strava.delay = 15;
    await s.page.fill('#client-id', s.strava.key.id);
    await s.page.fill('#client-secret', s.strava.key.secret);
    await s.page.click('#key-form button[type=submit]');
    const asked = await opens(s), q = new URL(asked.url).searchParams;
    assert.equal(asked.url.split('?')[0], 'https://www.strava.com/oauth/mobile/authorize');
    assert.equal(asked.inBrowser, false);
    assert.equal(q.get('redirect_uri'), 'sololevelling://localhost/strava');
    assert.equal(q.get('scope'), 'read,activity:read_all,profile:read_all');
    assert.equal(q.get('approval_prompt'), 'auto');
    assert.match(q.get('state'), /^[0-9a-f]{32}$/);
    assert.equal(q.has('client_secret'), false);
    assert.equal(await s.view(), 'wait');
    await s.page.evaluate((link) => window.__arrive(link), s.strava.approve(asked.url));
    await s.until(() => /Checking best times, \d+ of \d+/.test(document.getElementById('state').textContent));
    await s.settled();
    assert.equal(await s.says('#state'), 'Synced just now');
    assert.equal(await notice(s), null);
    assert.equal(await s.says('#times-note'), null);
    const km = s.strava.data.activities.reduce((t, a) => t + a.distance, 0) / 1000;
    assert.equal(await s.says('.sl-level > span'), String(1 + Math.floor(km / 10)));
    for (const tab of ['training', 'army', 'gates', 'status']) {
      await s.page.click(`[data-tab=${tab}]`);
      await s.page.waitForTimeout(60);
      assert.equal(await loading(s), 0, tab);
    }
    assert.equal(await s.held('pending'), null);
    assert.equal(await s.held('draft'), null);
  },

  async 'the answer still counts when Android closed the app meanwhile'(s) {
    await s.page.fill('#client-id', s.strava.key.id);
    await s.page.fill('#client-secret', s.strava.key.secret);
    await s.page.click('#key-form button[type=submit]');
    const link = s.strava.approve((await opens(s)).url);
    await s.page.addInitScript((l) => { if (!sessionStorage.linked) { sessionStorage.linked = 1; window.__leaveLink(l); } }, link);
    await s.start();
    await s.until(() => !document.getElementById('home').hidden);
    await s.settled();
    // Opened once more without an answer: the saved data is there at once.
    await s.start();
    assert.equal(await s.view(), 'home');
    assert.equal(await s.says('#state'), 'Synced just now');
  },

  async 'closing the app while waiting comes back to the waiting screen'(s) {
    await s.page.fill('#client-id', s.strava.key.id);
    await s.page.fill('#client-secret', s.strava.key.secret);
    await s.page.click('#key-form button[type=submit]');
    const first = (await opens(s)).url;
    await s.start();
    assert.equal(await s.view(), 'wait');
    // The same request can be opened again, and an answer to either is good.
    await s.page.click('#ask-again');
    assert.equal(new URL((await opens(s)).url).searchParams.get('state'), new URL(first).searchParams.get('state'));
    await s.page.evaluate((link) => window.__arrive(link), s.strava.approve(first));
    await s.settled();
    assert.equal(await s.view(), 'home');
    // The answer arriving twice changes nothing.
    const before = s.strava.log.length;
    await s.page.evaluate((link) => window.__arrive(link), 'sololevelling://localhost/strava?state=x&code=y&scope=read');
    assert.equal(await s.view(), 'home');
    assert.equal(s.strava.log.length, before);
  },

  async 'finishing by hand from the browser'(s) {
    await s.page.fill('#client-id', s.strava.key.id);
    await s.page.fill('#client-secret', s.strava.key.secret);
    await s.page.click('#key-form button[type=submit]');
    await s.page.click('#by-hand summary');
    await s.page.click('#ask-browser');
    const asked = await opens(s);
    assert.equal(asked.inBrowser, true);
    assert.equal(asked.url.split('?')[0], 'https://www.strava.com/oauth/authorize');
    assert.equal(new URL(asked.url).searchParams.get('redirect_uri'), 'http://localhost/strava');
    await s.page.click('#finish-by-hand');
    assert.match(await s.says('#return-address-wrong'), /Paste the address first/);
    await s.page.fill('#return-address', 'hello');
    await s.page.click('#finish-by-hand');
    await s.until(() => !document.getElementById('wait-notice').hidden);
    assert.match(await s.says('#wait-notice'), /holds no approval/);
    await s.page.fill('#return-address', '  ' + s.strava.approve(asked.url) + ' ');
    await s.page.press('#return-address', 'Enter');
    await s.until(() => !document.getElementById('home').hidden);
    await s.settled();
    assert.equal(await s.says('#state'), 'Synced just now');
  },

  async 'cancelling, an unticked box, an old answer and a spent code'(s) {
    await s.connect({cancel: true});
    await s.until(() => !document.getElementById('wait-notice').hidden);
    assert.match(await s.says('#wait-notice'), /cancelled/);
    const again = async (answer) => {
      await s.page.click('#ask-again');
      const url = (await opens(s)).url;
      await s.page.evaluate((link) => window.__arrive(link), typeof answer === 'function' ? answer(url) : s.strava.approve(url, answer));
      await s.until(() => !document.getElementById('wait-notice').hidden || !document.getElementById('home').hidden);
      return url;
    };
    await again({scope: 'read'});
    assert.match(await s.says('#wait-notice'), /leave every box ticked/);
    await again(() => 'sololevelling://localhost/strava?state=0000&code=abc&scope=read,activity:read_all');
    assert.match(await s.says('#wait-notice'), /earlier try/);
    // Strava remembers the unticked box, so the app asks to see the boxes again.
    const url = await again((u) => s.strava.approve(u).replace(/code=code\d+/, 'code=spent'));
    assert.equal(new URL(url).searchParams.get('approval_prompt'), 'force');
    assert.match(await s.says('#wait-notice'), /run out/);
    await again({});
    await s.settled();
    assert.equal(await s.view(), 'home');
  },

  async 'a wrong key goes back to the form with the key still in it'(s) {
    s.strava.key.secret = 'f'.repeat(40);
    await s.page.fill('#client-id', s.strava.key.id);
    await s.page.fill('#client-secret', 'a'.repeat(40));
    await s.page.click('#key-form button[type=submit]');
    await s.page.evaluate((link) => window.__arrive(link), s.strava.approve((await opens(s)).url));
    await s.until(() => !document.getElementById('setup').hidden);
    assert.match(await s.says('#setup-notice'), /did not accept this key/);
    assert.equal(await s.page.inputValue('#client-secret'), 'a'.repeat(40));
    await s.connect();
    await s.settled();
    assert.equal(await s.view(), 'home');
  },

  async 'losing the connection while signing in'(s) {
    await s.page.fill('#client-id', s.strava.key.id);
    await s.page.fill('#client-secret', s.strava.key.secret);
    await s.page.click('#key-form button[type=submit]');
    s.strava.broken = 'offline';
    await s.page.evaluate((link) => window.__arrive(link), s.strava.approve((await opens(s)).url));
    await s.until(() => !document.getElementById('wait-notice').hidden);
    assert.match(await s.says('#wait-notice'), /no connection to Strava/);
    s.strava.broken = null;
    await s.page.click('#wait-notice button');
    await s.until(() => !document.getElementById('home').hidden);
    await s.settled();
  },

  async 'a phone that cannot open Strava says so'(s) {
    await s.page.evaluate(() => { window.__noBrowser = true; });
    await s.page.click('#open-key-page');
    assert.match(await s.says('#setup-notice'), /no browser/);
    await s.page.fill('#client-id', s.strava.key.id);
    await s.page.fill('#client-secret', s.strava.key.secret);
    await s.page.click('#key-form button[type=submit]');
    assert.match(await s.says('#wait-notice'), /could not open Strava/);
  },

  async 'coming back syncs only when the last sync is old, and reads only new runs'(s) {
    await s.connect();
    await s.settled();
    const total = details(s), requests = s.strava.log.length, level = +(await s.says('.sl-level > span'));
    await s.page.evaluate(() => window.native.resume());
    await s.page.waitForTimeout(80);
    assert.equal(s.strava.log.length, requests, 'a fresh sync is not repeated');
    s.strava.data.activities.unshift(run(18000000001, {distance: 12400, workout_type: 1, name: 'City Race'}));
    s.strava.data.efforts['18000000001'] = [{name: '5K', distance: 5000, elapsed_time: 1207}, {name: '10K', distance: 10000, elapsed_time: 2520}];
    await s.skip(6 * MIN);
    assert.equal(await s.says('#state'), 'Synced 6 min ago');
    await s.page.evaluate(() => window.native.resume());
    await s.settled();
    assert.equal(details(s), total + 1);
    assert.ok([level + 1, level + 2].includes(+(await s.says('.sl-level > span'))));
    assert.match(await s.says('.sl-sub[data-note=ok]'), /City Race on 30 Dec 2026/);
    await s.page.click('[data-tab=training]');
    assert.match(await s.says('#tab-training [data-gap="5k"]'), /0:07 to S-rank/);
    await s.page.click('[data-tab=gates]');
    assert.match(await s.says('.sl-log tbody tr'), /B City Race Boss/);
    // Opened the next day: the saved data shows at once and a sync follows.
    await s.skip(DAY);
    await s.start();
    await s.settled();
    assert.equal(await s.says('#state'), 'Synced just now');
    assert.equal(details(s), total + 1);
  },

  async 'a run edited on Strava is read again, a deleted one goes'(s) {
    await s.connect();
    await s.settled();
    const total = details(s), a = s.strava.data.activities.find((x) => x.sport_type === 'Run' && x.distance > 3000), rows = (await s.held('data')).rows.length;
    a.distance += 500;
    const gone = s.strava.data.activities.pop();
    await s.page.click('#refresh');
    await s.settled();
    assert.equal(details(s), total + 1);
    assert.equal((await s.held('data')).rows.length, rows - 1);
    assert.equal((await s.held('times'))[gone.id], undefined);
  },

  async 'offline keeps the last data on screen and says how old it is'(s) {
    await s.connect();
    await s.settled();
    s.strava.broken = 'offline';
    await s.skip(3 * HOUR);
    await s.page.click('#refresh');
    await s.settled();
    assert.match(await notice(s), /No connection to Strava. This is what was saved at 09:0\d. Try again/);
    assert.match(await s.says('.sl-h1'), /You reached Level \d+/);
    s.strava.broken = null;
    await s.page.click('#notice-button');
    await s.settled();
    assert.equal(await notice(s), null);
  },

  async 'offline before the first sync explains every empty window'(s) {
    await s.page.fill('#client-id', s.strava.key.id);
    await s.page.fill('#client-secret', s.strava.key.secret);
    await s.page.click('#key-form button[type=submit]');
    const answer = s.strava.answer.bind(s.strava);
    s.strava.answer = (m, url, ...rest) => (/oauth/.test(url) ? answer(m, url, ...rest) : Promise.resolve({status: 0, error: 'timeout'}));
    await s.page.evaluate((link) => window.__arrive(link), s.strava.approve((await opens(s)).url));
    await s.until(() => !document.getElementById('home').hidden);
    await s.settled();
    assert.equal(await notice(s), 'No connection to Strava. Try again');
    assert.equal(await s.says('#state'), 'Not synced yet');
    for (const tab of ['status', 'training', 'army', 'gates']) {
      await s.page.click(`[data-tab=${tab}]`);
      await s.page.waitForTimeout(40);
      assert.equal(await loading(s), 0, tab);
      assert.match(await s.says('#tab-' + tab), /Your runs are not here yet|Nothing from Strava yet/, tab);
    }
    s.strava.answer = answer;
    await s.page.click('#notice-button');
    await s.settled();
    assert.equal(await s.says('#state'), 'Synced just now');
  },

  async 'Strava down, then refusing the key'(s) {
    await s.connect();
    await s.settled();
    s.strava.broken = 'down';
    await s.page.click('#refresh');
    await s.settled();
    assert.match(await notice(s), /Strava is having trouble/);
    s.strava.broken = 'refused';
    await s.page.click('#refresh');
    await s.settled();
    assert.match(await notice(s), /subscription is active/);
    await s.page.click('#notice-button');
    assert.equal((await opens(s)).url, 'https://www.strava.com/settings/api');
  },

  async 'the request limit pauses best times and picks them up later'(s) {
    s.strava.limit = [25, 1000];
    await s.connect();
    await s.settled();
    assert.ok(s.strava.used[0] <= 25, 'never goes over the limit');
    assert.equal(await notice(s), null);
    await s.page.click('[data-tab=training]');
    assert.match(await s.says('#times-note'), /^\d+ of \d+ runs checked for best times. Strava allows the rest after 09:15.$/);
    const before = details(s);
    s.strava.used[0] = 0;
    s.strava.limit = [100, 1000];
    await s.skip(9 * MIN);
    await s.until(() => document.getElementById('times-note').hidden);
    await s.settled();
    assert.ok(details(s) > before);
    assert.equal(details(s), new Set(s.strava.log.filter((l) => /activities\/\d+$/.test(l))).size, 'no run is read twice');
  },

  async 'a limit already used up elsewhere'(s) {
    await s.connect();
    await s.settled();
    s.strava.used[0] = 100;
    await s.page.click('#refresh');
    await s.settled();
    assert.match(await notice(s), /takes no more requests from this app until 09:15/);
    s.strava.used[0] = 0;
    await s.skip(9 * MIN);
    await s.until(() => document.getElementById('notice').hidden);
    await s.settled();
    assert.equal(await s.says('#state'), 'Synced just now');
  },

  async 'the sign-in renews itself, and asks again once Strava ends it'(s) {
    await s.connect();
    await s.settled();
    const first = await s.held('session');
    await s.skip(7 * HOUR);
    await s.page.click('#refresh');
    await s.settled();
    const second = await s.held('session');
    assert.notEqual(second.refresh, first.refresh);
    assert.equal(s.strava.log.filter((l) => /oauth\/token/.test(l)).length, 2);
    // Ended from Strava's side while the access token still looks good.
    s.strava.broken = 'revoked';
    await s.page.click('#refresh');
    await s.settled();
    assert.match(await notice(s), /signed this app out/);
    s.strava.broken = null;
    await s.page.click('#notice-button');
    assert.equal(await s.view(), 'wait');
    await s.page.evaluate((link) => window.__arrive(link), s.strava.approve((await opens(s)).url));
    await s.until(() => !document.getElementById('home').hidden);
    await s.settled();
    assert.equal(await notice(s), null);
  },

  async 'a new address is found and remembered'(s) {
    await s.connect();
    await s.settled();
    s.strava.home = 'https://v3.api.strava.com';
    await s.page.click('#refresh');
    await s.settled();
    assert.equal(await notice(s), null);
    assert.equal(await s.held('home'), 'https://v3.api.strava.com');
    const before = s.strava.log.length;
    await s.page.click('#refresh');
    await s.settled();
    assert.equal(s.strava.log.length - before, 3, 'goes straight to the new address');
    // Nowhere the app knows: Settings takes an address that Strava names.
    s.strava.home = 'https://data.strava.com/v4';
    await s.page.click('#refresh');
    await s.settled();
    assert.match(await notice(s), /no longer at the address this app knows/);
    await s.page.click('#notice-button');
    assert.equal(await s.view(), 'settings');
    await s.page.evaluate(() => { document.querySelector('#settings details').open = true; });
    await s.page.fill('#home-address', 'https://data.strava.com.evil.example/v4');
    await s.page.click('#home-form button');
    assert.match(await s.says('#home-address-wrong'), /ends in strava.com/);
    await s.page.fill('#home-address', 'https://data.strava.com/v4/');
    await s.page.click('#home-form button');
    await s.settled();
    assert.equal(await s.says('#state'), 'Synced just now');
  },

  async 'no activities yet'(s) {
    s.strava.data.activities = [];
    await s.connect();
    await s.settled();
    assert.equal(await notice(s), null);
    for (const tab of ['status', 'training', 'army', 'gates']) {
      await s.page.click(`[data-tab=${tab}]`);
      await s.page.waitForTimeout(40);
      assert.equal(await loading(s), 0, tab);
      assert.deepEqual(await s.spills(), [], tab);
    }
  },

  async 'another runner signs in on the same phone'(s) {
    await s.connect();
    await s.settled();
    s.strava.data = madeUp(12, new Date(NOW));
    s.strava.data.athlete.id = 2;
    s.strava.data.athlete.firstname = 'Jin';
    s.strava.broken = 'revoked';
    await s.page.click('#refresh');
    await s.settled();
    s.strava.broken = null;
    await s.page.click('#notice-button');
    await s.page.evaluate((link) => window.__arrive(link), s.strava.approve((await opens(s)).url));
    await s.until(() => !document.getElementById('home').hidden);
    await s.settled();
    const data = await s.held('data');
    assert.deepEqual([data.athlete, data.first_name, data.rows.length], ['2', 'Jin', 12]);
    assert.ok(Object.keys(await s.held('times')).length <= 12);
  },

  async 'disconnecting leaves nothing behind'(s) {
    await s.connect();
    await s.settled();
    await s.page.click('#open-settings');
    assert.match(await s.says('#held'), /^40 activities are saved on this phone. Synced just now.$/);
    await s.page.click('#leave');
    await s.page.click('#leave-no');
    await s.page.click('#leave');
    await s.page.click('#leave-yes');
    await s.until(() => !document.getElementById('setup').hidden);
    assert.match(await s.says('#setup-notice'), /Nothing of yours is left/);
    assert.equal(await s.page.locator('#setup-notice.is-good').count(), 1);
    assert.equal(await s.page.evaluate(() => Object.keys(localStorage).length), 0);
    assert.equal(await s.page.inputValue('#client-secret'), '');
    assert.ok(s.strava.log.includes('POST /oauth/revoke'));
    assert.equal(s.strava.refresh, null);
    // And back again, without any of the first sign-in showing through.
    await s.connect();
    await s.settled();
    assert.equal(await s.says('#state'), 'Synced just now');
  },

  async 'disconnecting without a connection says what is left to do'(s) {
    await s.connect();
    await s.settled();
    s.strava.broken = 'offline';
    await s.page.click('#open-settings');
    await s.page.click('#leave');
    await s.page.click('#leave-yes');
    await s.until(() => !document.getElementById('setup').hidden);
    assert.match(await s.says('#setup-notice'), /^Disconnected. Nothing of yours is left on this phone. Strava did not confirm it, so also remove Solo Levelling under My Apps/);
    assert.equal(await s.page.locator('#setup-notice.is-good').count(), 0);
    assert.equal(await s.page.evaluate(() => Object.keys(localStorage).length), 0);
  },

  async 'nothing from Strava is kept longer than a week'(s) {
    const back = async (days) => { s.strava.used = [0, 0]; await s.skip(days * DAY); await s.page.evaluate(() => window.native.resume()); await s.settled(); };
    await s.connect();
    await s.settled();
    const runs = Object.keys(await s.held('times')).length, first = details(s);
    // Opened every day: each run is read again before its week is over, and never all of them at once.
    for (let day = 1; day <= 12; day++) {
      const before = details(s);
      await back(1);
      const now = await s.page.evaluate(() => Date.now()), kept = [...Object.values(await s.held('times')), ...Object.values(await s.held('shoes'))];
      assert.equal(kept.length, runs + 2);
      assert.ok(Math.max(...kept.map((k) => now - k.at)) < 6.5 * DAY, 'day ' + day);
      assert.ok(details(s) - before < runs * .75, 'day ' + day);
      assert.equal(await s.says('#state'), 'Synced just now');
    }
    assert.ok(details(s) >= first * 3);
    // Left alone for eight days in Settings and then opened without a connection.
    s.strava.broken = 'offline';
    await s.page.click('#open-settings');
    await back(8);
    assert.equal(await s.view(), 'home');
    assert.equal(await notice(s), 'No connection to Strava. Try again');
    assert.equal(await s.says('.sl-level > span'), '—');
    for (const name of ['data', 'times', 'shoes']) assert.equal(await s.held(name), null, name);
    s.strava.broken = null;
    await s.page.click('#notice-button');
    await s.settled();
    assert.equal(await s.says('#state'), 'Synced just now');
    assert.equal(Object.keys(await s.held('times')).length, runs);
    // The same when Android has closed the app in the meantime.
    s.strava.broken = 'offline';
    await s.skip(8 * DAY);
    await s.start();
    await s.settled();
    for (const name of ['data', 'times', 'shoes']) assert.equal(await s.held(name), null, name);
    assert.equal(await s.view(), 'home');
  },

  async 'a run that fails while it is read again keeps its best times'(s) {
    await s.connect();
    await s.settled();
    const answer = s.strava.answer.bind(s.strava), before = await s.held('times');
    s.strava.answer = (method, url, ...rest) => (/activities\/\d+$/.test(url) ? {status: 500, headers: {}, body: ''} : answer(method, url, ...rest));
    await s.skip(3 * DAY);
    await s.page.evaluate(() => window.native.resume());
    await s.settled();
    assert.deepEqual(await s.held('times'), before);
  },

  async 'ids too long for a number stay exact'(s) {
    const long = '9223372036854775807', a = s.strava.data.activities[0];
    s.strava.data.efforts[long] = s.strava.data.efforts[a.id];
    Object.assign(a, {id: Number(long), id_str: long});
    await s.connect();
    await s.settled();
    assert.ok(s.strava.log.includes('GET /api/v3/activities/' + long));
    await s.page.click('[data-tab=gates]');
    await s.page.click('.sl-log tbody a');
    assert.equal((await opens(s)).url, 'https://www.strava.com/activities/' + long);
  },

  async 'reading everything again'(s) {
    await s.connect();
    await s.settled();
    const total = details(s);
    s.strava.used = [0, 0];
    await s.page.click('#open-settings');
    await s.page.click('#reread');
    await s.settled();
    assert.equal(details(s), total * 2);
    assert.equal(await s.view(), 'home');
  },

  async 'the back gesture steps back before it leaves'(s) {
    const back = () => s.page.evaluate(() => window.native.back()), stays = async () => (await s.calls()).back;
    assert.equal(await stays(), false);
    await s.connect();
    assert.equal(await s.view(), 'home');
    await s.settled();
    assert.equal(await stays(), false);
    await s.page.click('[data-tab=gates]');
    assert.equal(await stays(), true);
    await s.page.click('#open-settings');
    await back();
    assert.equal(await s.view(), 'home');
    assert.notEqual(await s.says('#tab-gates'), null);
    await back();
    assert.notEqual(await s.says('#tab-status'), null);
    assert.equal(await stays(), false);
  },

  async 'pulling down syncs, scrolling does not'(s) {
    await s.connect();
    await s.settled();
    const cdp = await s.page.context().newCDPSession(s.page), x = 200;
    const drag = async (from, to) => {
      await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x, y: from}]});
      for (let i = 1; i <= 12; i++) await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x, y: from + (to - from) * i / 12}]});
      const seen = await s.page.evaluate(() => document.getElementById('pull').className);
      await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
      return seen;
    };
    const syncs = () => s.strava.log.filter((l) => /\/athlete$/.test(l)).length, before = syncs();
    assert.equal(await drag(300, 340), 'pull is-held');
    await s.page.waitForTimeout(60);
    assert.equal(syncs(), before, 'a short pull lets go');
    assert.equal(await drag(300, 520), 'pull is-held is-far');
    await s.page.waitForTimeout(100);
    await s.settled();
    assert.equal(syncs(), before + 1);
    assert.equal((await s.calls()).buzzed, 1);
    assert.equal(await s.page.evaluate(() => document.getElementById('pull').className), 'pull');
    // From further down the page the same movement only scrolls.
    await drag(700, 300);
    await s.page.waitForTimeout(500);
    const top = () => s.page.evaluate(() => document.getElementById('tab-status').scrollTop), was = await top();
    assert.ok(was > 100, 'scrolled ' + was);
    await drag(300, 420);
    await s.page.waitForTimeout(400);
    assert.ok(await top() < was);
    assert.equal(syncs(), before + 1);
  },

  async 'Igris is the first knight, and stands second when his run is also the best'(s) {
    const kinds = () => s.page.evaluate(() => dash.data('shadows').data.map((m) => m.kind));
    s.strava.data.activities = [run(18000000009, {pr_count: 2})];
    await s.connect();
    await s.settled();
    await s.page.click('[data-tab=army]');
    assert.match(await s.says('.sl-kinds li:last-child'), /^Igris\s+Rises with your first run of 3 records$/);
    s.strava.data.activities = [run(18000000009, {pr_count: 6})];
    await s.page.click('#open-settings');
    await s.page.click('#reread');
    await s.page.waitForTimeout(120);
    await s.settled();
    await s.until(() => dash.data('shadows').data?.length === 6);
    assert.deepEqual(await kinds(), ['grand_marshal', 'igris', ...Array(4).fill('elite_knight')]);
    await s.page.click('[data-tab=army]');
    await s.page.waitForTimeout(2000);
    await s.page.evaluate(() => document.querySelector('.sl-army').scrollIntoView({block: 'center'}));
    const [x, y] = await s.page.evaluate(() => { const r = document.querySelector('.sl-army .man[href*=igris]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    await s.page.touchscreen.tap(x, y);
    assert.match(await s.says('.sl-army .sl-tip'), /^6 shadows Lunch Run .* Igris rose from this run$/);
  },

  async 'the job changes at level 40 and at level 100'(s) {
    let first = true;
    for (const [km, job] of [[380, 'Assassin'], [400, 'Necromancer'], [980, 'Necromancer'], [1000, 'Shadow Monarch']]) {
      // Runs of 10 km. A level takes 10 km.
      s.strava.data.activities = Array.from({length: km / 10}, (_, i) => run(18000000900 - i, {distance: 10000, start_date_local: new Date(NOW - i * 2 * DAY).toISOString().slice(0, 19) + 'Z'}));
      if (first) { await s.connect(); first = false; } else { await s.page.click('#open-settings'); await s.page.click('#reread'); }
      await s.page.waitForTimeout(120);
      await s.settled();
      await s.until((n) => dash.data('status').data?.[0]?.runs === n, km / 10);
      await s.page.click('[data-tab=status]');
      const level = await s.page.evaluate(() => dash.data('status').data[0].level);
      assert.equal(await s.says('[data-v="status.job"]'), job, km + ' km is level ' + level);
    }
  },

  async 'the title follows the longest run'(s) {
    let first = true;
    for (const [metres, title] of [[9990, 'None'], [10010, 'Wolf Slayer'], [21100, 'One Who Overcame Adversity'], [42195, 'Demon Hunter']]) {
      s.strava.data.activities = [run(18000000001), run(18000000002, {distance: metres, start_date_local: '2026-12-20T07:30:00Z'})];
      if (first) { await s.connect(); first = false; } else { await s.page.click('#open-settings'); await s.page.click('#reread'); }
      await s.page.waitForTimeout(120);
      await s.settled();
      await s.until((t) => dash.data('status').data?.[0]?.title === t, title);
      await s.page.click('[data-tab=status]');
      assert.equal(await s.says('[data-v="status.title"]'), title);
    }
  },

  async 'every record raises a shadow of the right rank'(s) {
    s.strava.data.activities = [
      run(18000000009, {pr_count: 2}),
      run(18000000008, {pr_count: 0, start_date_local: '2026-12-27T07:30:00Z'}),
      run(18000000007, {pr_count: 6, start_date_local: '2026-12-20T07:30:00Z', name: 'Long Run', distance: 12400}),
      run(18000000006, {pr_count: 7, start_date_local: '2026-11-01T07:30:00Z', name: 'City Race', workout_type: 1}),
      run(18000000005, {pr_count: 4, start_date_local: '2025-06-01T07:30:00Z'}),
      run(18000000004, {pr_count: 1, start_date_local: '2025-05-01T07:30:00Z', type: 'Walk', sport_type: 'Walk'})];
    await s.connect();
    await s.settled();
    await s.page.click('[data-tab=army]');
    await s.until(() => document.querySelector('.sl-army.is-rising'));
    assert.match(await s.says('#shadow-army'), /^SHADOW ARMY An army of 20, one shadow for every personal record Strava counted\. Newest: 2 from Lunch Run on 30 Dec 2026/i);
    assert.deepEqual(await s.page.evaluate(() => [...document.querySelectorAll('.sl-kinds li')].map((li) => li.innerText.replace(/\s+/g, ' ').trim())),
      ['Normal 1 Runs with 1 record', 'Elite 2 Runs with 2 records', 'Knight 3 Runs with 3 or 4 records', 'Elite Knight 5 Runs with 5 records or more', 'General 1 One leads each group of Elite Knights',
        'Marshal 6 Every record won in a race', 'Grand Marshal 1 Leads the run with the most records', 'Igris Your first knight, risen on 1 Jun 2025']);
    const drawn = (cls) => s.page.evaluate((q) => {
      const kinds = {};
      document.querySelectorAll('.sl-army ' + q).forEach((el) => { const k = /shadows\/(.*)\.webp/.exec(el.getAttribute('href'))[1]; kinds[k] = (kinds[k] || 0) + 1; });
      return kinds;
    }, cls);
    assert.deepEqual(await drawn('.man'), {normal: 1, elite: 2, knight: 3, elite_knight: 5, general: 1, marshal: 6, grand_marshal: 1, igris: 1});
    assert.deepEqual(await drawn('.dark'), {'normal-back': 1, 'elite-back': 2, 'knight-back': 3, 'elite_knight-back': 5, 'general-back': 1, 'marshal-back': 6, 'grand_marshal-back': 1, 'igris-back': 1});
    assert.deepEqual(await drawn('.is-new .man'), {elite: 2});
    assert.deepEqual(await s.page.evaluate(() => [...document.querySelectorAll('.sl-army text')].map((t) => t.textContent)), ['20255', '202615']);
    // Every picture they are made of can be read.
    const files = await s.page.evaluate(() => [...new Set([...document.querySelectorAll('.sl-army image, .sl-kinds img')].map((el) => el.getAttribute('href') || el.getAttribute('src')))]);
    assert.equal(files.length, 16);
    for (const file of files) assert.deepEqual(await s.page.evaluate(async (src) => { const i = new Image(); i.src = src; await i.decode(); return [i.naturalWidth, i.naturalHeight]; }, file), [153, 286], file);
  },

  async 'a tap lights the shadows of one run, a scroll does not'(s) {
    s.strava.data.activities = Array.from({length: 40}, (_, i) => run(18000000900 - i, {pr_count: 1 + i * 5 % 7, name: 'Run ' + i, start_date_local: new Date(NOW - i * 20 * DAY).toISOString().slice(0, 19) + 'Z'}));
    await s.connect();
    await s.settled();
    await s.page.click('[data-tab=army]');
    await s.until(() => document.querySelector('.sl-army.is-rising'));
    await s.page.waitForTimeout(2500);
    const lit = () => s.page.evaluate(() => ({on: [...document.querySelectorAll('.sl-army .is-on .man')].map((el) => /shadows\/(\w+)/.exec(el.getAttribute('href'))[1]).sort(), dim: !!document.querySelector('.sl-army .has-on')}));
    const tip = () => s.says('.sl-army .sl-tip');
    await s.page.evaluate(() => { document.getElementById('tab-army').scrollTop = 260; });
    await s.page.waitForTimeout(200);
    // The first general in a back row that is on the screen: only head and shoulders show.
    const head = await s.page.evaluate(() => {
      const at = (el) => el.getBoundingClientRect();
      const all = [...document.querySelectorAll('.sl-army .man')].filter((el) => at(el).top > 130 && at(el).bottom < innerHeight - 110 && +el.getAttribute('opacity') < 1);
      const r = at(all.find((el) => /\/general/.test(el.getAttribute('href'))));
      return [r.left + r.width / 2, r.top + r.height * .3];
    });
    await s.page.touchscreen.tap(...head);
    const [, many, name] = /^(\d) shadows (Run \d+) 5\.21 km, \d+ \w+ 202\d$/.exec(await tip());
    assert.equal(s.strava.data.activities.find((a) => a.name === name).pr_count, +many);
    assert.deepEqual(await lit(), {on: [...Array(many - 1).fill('elite_knight'), 'general'], dim: true});
    // The same tap again puts the light out, and so does one outside the army.
    await s.page.touchscreen.tap(...head);
    assert.deepEqual([await tip(), await lit()], [null, {on: [], dim: false}]);
    await s.page.touchscreen.tap(...head);
    assert.equal((await lit()).dim, true);
    await s.page.touchscreen.tap(200, 40);
    assert.deepEqual([await tip(), await lit()], [null, {on: [], dim: false}]);
    const cdp = await s.page.context().newCDPSession(s.page), top = () => s.page.evaluate(() => document.getElementById('tab-army').scrollTop), was = await top();
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: head[0], y: 700}]});
    for (let i = 1; i <= 12; i++) await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: head[0], y: 700 - 25 * i}]});
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    await s.page.waitForTimeout(400);
    assert.ok(await top() > was + 100, 'scrolled');
    assert.deepEqual([await tip(), await lit()], [null, {on: [], dim: false}]);
  },

  async 'the front row of the army is always full, however large it is'(s) {
    const rows = () => s.page.evaluate(() => {
      const years = new Map(), [W, box] = [document.querySelector('.sl-army').clientWidth, document.querySelector('.sl-army').getBoundingClientRect()];
      const lines = [...document.querySelectorAll('.sl-army .ground')].map((l) => l.getBoundingClientRect());
      for (const el of document.querySelectorAll('.sl-army .at')) {
        const [x, y] = /translate\(([\d.]+),([\d.]+)\)/.exec(el.getAttribute('transform')).slice(1).map(Number);
        // The year whose ground line is under this shadow.
        const g = lines.findIndex((l) => x + box.left >= l.left - 1 && x + box.left <= l.right + 1 && y + box.top <= l.top + 1);
        if (!years.has(g)) years.set(g, new Map());
        years.get(g).set(y, (years.get(g).get(y) || 0) + 1);
        if (x < 0 || x > W) throw new Error('outside: ' + x);
      }
      return [...years].map(([g, r]) => { const sorted = [...r].sort((a, b) => b[0] - a[0]); return {gap: Math.round(lines[g].top - box.top - sorted[0][0]), deep: sorted.map((q) => q[1])}; });
    });
    const day = (i, days) => new Date(NOW - i * days * DAY).toISOString().slice(0, 19) + 'Z';
    const shapes = {few: Array.from({length: 3}, (_, i) => run(18000000900 - i, {pr_count: 2, start_date_local: day(i, 9)})),
      years: Array.from({length: 60}, (_, i) => run(18000000900 - i, {pr_count: i % 6, start_date_local: day(i, 21)})),
      huge: Array.from({length: 150}, (_, i) => run(18000000900 - i, {pr_count: 10, start_date_local: day(i, 2)}))};
    let first = true;
    for (const [shape, list] of Object.entries(shapes)) {
      s.strava.data.activities = list;
      if (first) { await s.connect(); first = false; } else { await s.page.click('#open-settings'); await s.page.click('#reread'); }
      await s.page.waitForTimeout(120);
      await s.settled();
      await s.until((n) => dash.data('shadows').data?.length === n, list.reduce((t, a) => t + a.pr_count, 0));
      for (const size of [{width: 427, height: 933}, {width: 933, height: 427}, {width: 320, height: 700}]) {
        await s.page.setViewportSize(size);
        await s.page.click('[data-tab=army]');
        await s.page.waitForTimeout(150);
        const drawn = await rows(), where = shape + ' at ' + size.width;
        assert.equal(drawn.flatMap((y) => y.deep).reduce((a, b) => a + b), list.reduce((t, a) => t + a.pr_count, 0), where);
        const spare = await s.page.evaluate(() => { const a = document.querySelector('.sl-army'); return a.offsetHeight - a.querySelector('svg').getBoundingClientRect().height; });
        assert.ok(Math.abs(spare) <= 1, where + ': no empty space below, ' + spare);
        for (const {gap, deep} of drawn) {
          assert.ok(Math.abs(gap) <= 2, where + ': stands on the ground, ' + gap);
          assert.ok(deep.every((n, i) => (i < deep.length - 1 ? n === deep[0] : n <= deep[0])), where + ': ' + deep);
        }
        assert.deepEqual(await s.spills(), [], where);
      }
    }
  },

  async 'an army taller than the screen still rises'(s) {
    s.strava.data.activities = Array.from({length: 150}, (_, i) => run(18000000900 - i, {pr_count: 14, start_date_local: new Date(NOW - i * 2 * DAY).toISOString().slice(0, 19) + 'Z'}));
    await s.connect();
    await s.settled();
    await s.page.click('[data-tab=army]');
    await s.page.evaluate(() => document.querySelector('.sl-army').scrollIntoView({block: 'start'}));
    await s.until(() => { const el = document.querySelector('.sl-army'); return el.clientHeight > 5 * innerHeight && el.classList.contains('is-rising') && !el.classList.contains('is-waiting'); });
    // The last ones have not long to wait.
    assert.ok(await s.page.evaluate(() => Math.max(...[...document.querySelectorAll('.sl-army .shadow')].map((el) => +el.style.getPropertyValue('--i')))) <= 1700);
  },

  async 'runs open in Strava, sorting and filtering work'(s) {
    await s.connect();
    await s.settled();
    await s.page.click('[data-tab=gates]');
    await s.page.click('.sl-log a.run');
    const newest = s.strava.data.activities[0].id;
    assert.deepEqual(await opens(s), {url: 'https://www.strava.com/activities/' + newest, inBrowser: false});
    assert.equal(await s.says('[data-show=devices]'), 'Recorded with Garmin Forerunner 265 and Strava App.');
    assert.equal(await s.view(), 'home');
    await s.page.selectOption('[data-sort]', 'km');
    const longest = Math.max(...s.strava.data.activities.map((a) => a.distance));
    assert.ok((await s.says('.sl-log tbody tr')).includes((Math.floor(longest / 10) / 100).toFixed(2) + ' km'));
    await s.page.click('[data-gate=E]');
    const short = s.strava.data.activities.filter((a) => a.distance < 3000).length;
    assert.equal(await s.page.evaluate(() => document.querySelectorAll('.sl-log tbody .g-E').length), Math.min(10, short));
  },

  async 'a new day starts by itself'(s) {
    await s.connect();
    await s.settled();
    s.strava.broken = 'offline';
    const left = await s.says('[data-draw=timeleft]');
    await s.skip(16 * HOUR);
    await s.page.waitForTimeout(80);
    assert.notEqual(await s.says('[data-draw=timeleft]'), left);
    assert.equal(await s.says('[data-draw=timeleft]'), '3 days 22 h');
    assert.match(await s.says('#state'), /Synced yesterday at 09:0\d/);
  },

  async 'text size and rotation change while the app is open'(s) {
    await s.connect();
    await s.settled();
    for (const [scale, width, height] of [[1.3, 427, 933], [1.3, 366, 800], [1, 933, 427], [1, 427, 933]]) {
      await s.page.setViewportSize({width, height});
      await s.page.evaluate((k) => window.native.text(k), scale);
      for (const tab of ['training', 'army', 'gates', 'status']) {
        await s.page.click(`[data-tab=${tab}]`);
        await s.page.waitForTimeout(60);
        assert.deepEqual(await s.spills(), [], [tab, scale, width].join(' '));
      }
    }
  },

  async 'a very long history is read to its end'(s) {
    s.strava.limit = [30, 1000];
    await s.connect();
    await s.settled();
    assert.equal((await s.held('data')).rows.length, 620);
    assert.equal(s.strava.log.filter((l) => /page=/.test(l)).length, 6);
    await s.page.click('[data-tab=gates]');
    await s.page.click('[data-more]');
    assert.equal(await s.page.evaluate(() => document.querySelectorAll('.sl-log tbody tr').length), 620);
  }
};
const OPTIONS = {'a very long history is read to its end': {count: 620}};

(async () => {
  const wanted = Object.entries(SCENARIOS).filter(([name]) => name.includes(process.argv[2] || '')), queue = [...wanted];
  let failed = 0;
  await Promise.all(Array.from({length: 4}, async () => {
    while (queue.length) {
      const [name, play] = queue.shift(), s = await stage(OPTIONS[name]);
      try {
        await play(s);
        clean(s);
        console.log('ok    ' + name);
      } catch (e) {
        failed++;
        console.log('FAIL  ' + name + '\n      ' + String(e.message).split('\n').slice(0, 14).join('\n      ') + '\n      ' + (/scenarios\.js:\d+/.exec(e.stack) || [''])[0] + (s.errors.length ? '\n      page said: ' + s.errors.slice(0, 3).join(' | ') : ''));
      }
      await s.close();
    }
  }));
  await finish();
  console.log(`${wanted.length - failed} of ${wanted.length} passed`);
  process.exitCode = failed ? 1 : 0;
})();
