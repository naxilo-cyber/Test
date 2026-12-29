/* Talks to Strava with the runner's own key, and turns its answers into the rows the rules read.
   It knows nothing about the screen. */

const strava = (() => {
  const SITE = 'https://www.strava.com';
  const SCOPE = 'read,activity:read_all,profile:read_all';
  // Where Strava sends the runner back to: this app, or a page the browser cannot open but whose address can be copied.
  const BACK_TO_APP = 'sololevelling://localhost/strava', BACK_TO_BROWSER = 'http://localhost/strava';
  // Strava is moving its API to a new address during 2027. The first one here that answers is used and remembered.
  const HOMES = ['https://www.strava.com/api/v3', 'https://v3.api.strava.com', 'https://api-v3.strava.com',
    'https://v3.api.strava.com/api/v3', 'https://api-v3.strava.com/api/v3'];
  const PER_PAGE = 200, MOST_PAGES = 50;
  // Requests left untouched while best times are checked, so that a refresh always still works.
  const RESERVE = 5, AT_ONCE = 4;

  // kind: offline, signin, key, code, stale, cancelled, scope, paste, limit, refused, moved, strava
  class Problem extends Error {
    constructor(kind, more) { super(kind); this.kind = kind; Object.assign(this, more); }
  }

  const form = (fields) => new URLSearchParams(fields).toString();
  const request = async (options) => {
    const res = await phone.http(options);
    if (!res.status) throw new Problem('offline', {error: res.error, url: options.url});
    let json = null;
    try { json = JSON.parse(res.body); } catch { /* an error page, not data */ }
    return {status: res.status, headers: res.headers || {}, json};
  };

  // Ids may outgrow JavaScript's numbers, so Strava also sends them as text.
  const idOf = (thing) => thing.id_str || String(thing.id);

  /* ---------- Signing in ---------- */

  const askUrl = (inBrowser) => {
    // One request can be opened more than once, so it keeps its secret word until Strava answers.
    const pending = store.get('pending') || {};
    pending.state ||= [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    store.set('pending', pending);
    return SITE + (inBrowser ? '/oauth/authorize?' : '/oauth/mobile/authorize?') + form({
      client_id: store.get('key').id, redirect_uri: inBrowser ? BACK_TO_BROWSER : BACK_TO_APP,
      response_type: 'code', approval_prompt: pending.showBoxes ? 'force' : 'auto', scope: SCOPE, state: pending.state
    });
  };

  const exchange = async (fields, scope) => {
    const key = store.get('key');
    if (!key) throw new Problem('key');
    const res = await request({
      method: 'POST', url: SITE + '/oauth/token', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: form({client_id: key.id, client_secret: key.secret, ...fields})
    });
    const got = res.json;
    if (res.status === 200 && got?.access_token) {
      const session = {access: got.access_token, refresh: got.refresh_token || fields.refresh_token, expires: got.expires_at, scope};
      store.set('session', session);
      return {session, athlete: got.athlete};
    }
    if (res.status === 429) throw new Problem('limit', {until: opensAt()});
    if (res.status >= 500 || !got) throw new Problem('strava', {status: res.status});
    const what = (got.errors || []).map((e) => e.resource + ' ' + e.field).join(', ');
    throw new Problem(/Application|client/i.test(what) ? 'key' : fields.code ? 'code' : 'signin', {status: res.status, what});
  };

  const finish = async (link) => {
    let q;
    try { q = new URL(link.trim()).searchParams; } catch { throw new Problem('paste'); }
    const pending = store.get('pending');
    if (q.get('error')) throw new Problem('cancelled');
    if (!q.get('code')) throw new Problem('paste');
    if (!pending || q.get('state') !== pending.state) throw new Problem('stale');
    const scope = q.get('scope') || '';
    if (!/\bactivity:read(_all)?\b/.test(scope)) {
      // Strava would remember the unticked box and skip its own screen, so the next try asks for that screen.
      store.set('pending', {...pending, showBoxes: true});
      throw new Problem('scope');
    }
    const {athlete} = await exchange({grant_type: 'authorization_code', code: q.get('code')}, scope);
    store.remove('pending');
    // Another runner's account must not inherit the first one's history.
    if (athlete && saved()?.athlete !== idOf(athlete)) CACHE.forEach(store.remove);
  };

  let refreshing = null;
  const token = async (anew = false) => {
    const session = store.get('session');
    if (!session) throw new Problem('signin');
    if (!anew && session.expires * 1000 - Date.now() > 10 * 60e3) return session.access;
    refreshing ??= exchange({grant_type: 'refresh_token', refresh_token: session.refresh}, session.scope).finally(() => { refreshing = null; });
    return (await refreshing).session.access;
  };

  // Resolves to whether Strava has ended the sign-in on its side too. The phone forgets everything either way.
  const leave = async () => {
    const key = store.get('key'), session = store.get('session');
    let ended = !session;
    try {
      const res = key && session && await request({
        method: 'POST', url: SITE + '/oauth/revoke', body: form({token: session.refresh}),
        headers: {Authorization: 'Basic ' + btoa(key.id + ':' + key.secret), 'Content-Type': 'application/x-www-form-urlencoded'}
      });
      ended ||= res.status === 200;
    } catch { /* no connection */ }
    [...CACHE, 'session', 'pending', 'key', 'home'].forEach(store.remove);
    home = HOMES[0];
    return ended;
  };

  /* ---------- What the phone may keep ---------- */

  // Strava lets an app keep what it has read for seven days. Older data is deleted, even when no newer can be read.
  const DAY = 864e5, WEEK = 7 * DAY, CACHE = ['data', 'times', 'shoes'];
  const old = (thing) => !(Date.now() - thing.at < WEEK);
  const saved = () => {
    const data = store.get('data');
    if (data && !old(data)) return data;
    CACHE.forEach(store.remove);
    return null;
  };
  const kept = (name) => Object.fromEntries(Object.entries(store.get(name) || {}).filter(([, thing]) => !old(thing)));
  // What takes a request of its own is read again two to six days later. Chance spreads that out over the syncs.
  const stamp = () => ({at: Date.now(), again: Date.now() + (2 + 4 * Math.random()) * DAY});
  const due = (thing) => Date.now() >= thing.again;

  /* ---------- Asking for data ---------- */

  // Strava counts requests in quarters of an hour from the full hour, and in days that start at midnight UTC.
  const QUARTER = 9e5;
  let left = 100, quarter = 0, spentDay = null;
  const now = (span) => Math.floor(Date.now() / span);
  const room = () => {
    if (now(QUARTER) !== quarter) { quarter = now(QUARTER); left = 100; }
    return spentDay === now(DAY) ? 0 : left;
  };
  const opensAt = () => { const span = spentDay === now(DAY) ? DAY : QUARTER; return (now(span) + 1) * span; };
  const readLimits = (headers) => {
    const pair = (name) => (headers[name] || '').split(',').map(Number);
    const counts = ['x-ratelimit', 'x-readratelimit'].map((k) => [pair(k + '-limit'), pair(k + '-usage')]).filter(([l, u]) => l[1] > 0 && u.length === 2);
    if (!counts.length) return;
    quarter = now(QUARTER);
    left = Math.min(...counts.map(([l, u]) => l[0] - u[0]));
    spentDay = counts.some(([l, u]) => l[1] - u[1] <= RESERVE) ? now(DAY) : null;
  };

  let home = store.get('home') || HOMES[0];
  const get = async (path, retry = true) => {
    const access = await token();
    const res = await request({url: home + path, headers: {Authorization: 'Bearer ' + access, Accept: 'application/json'}});
    readLimits(res.headers);
    if (res.status === 200 && res.json) return res.json;
    if (res.status === 401) {
      if ((res.json?.errors || []).some((e) => e.code === 'missing')) throw new Problem('scope');
      if (!retry) throw new Problem('signin');
      await token(true);
      return get(path, false);
    }
    if (res.status === 429) { quarter = now(QUARTER); left = 0; throw new Problem('limit', {until: opensAt()}); }
    if (res.status === 402 || res.status === 403) throw new Problem('refused', {status: res.status});
    throw new Problem(res.status < 400 || res.status === 404 || res.status === 410 ? 'moved' : 'strava', {status: res.status});
  };

  // The runner, and with it the address that answers.
  const whoami = async () => {
    let last;
    for (const h of new Set([home, ...HOMES])) {
      home = h;
      try {
        const me = await get('/athlete');
        if (me.id) { store.set('home', h); return me; }
        last = new Problem('moved');
      } catch (e) {
        const gone = e.kind === 'offline' && e.error === 'host' && !h.startsWith(SITE);
        if (e.kind !== 'moved' && !gone) throw e;
        last = e;
      }
    }
    home = store.get('home') || HOMES[0];
    throw last.kind === 'moved' ? last : new Problem('moved');
  };

  const row = (a) => {
    const onFoot = /Run|Walk|Hike/.test(a.sport_type || a.type || '');
    return {
      id: idOf(a), name: a.name || 'Untitled', sport: a.sport_type || a.type, start: String(a.start_date_local).slice(0, 19),
      distance_m: a.distance ?? 0, moving_s: a.moving_time ?? null, elapsed_s: a.elapsed_time ?? null, speed_ms: a.average_speed ?? null,
      // Strava counts one foot, a runner counts both.
      cadence: a.average_cadence ? a.average_cadence * (onFoot ? 2 : 1) : null,
      effort: a.suffer_score ?? null, records: a.pr_count ?? 0, race: a.workout_type === 1 || a.workout_type === 11, shoe_id: a.gear_id ?? null, device: a.device_name || null
    };
  };

  const activities = async (tell) => {
    const rows = new Map(), page = (n) => get(`/athlete/activities?per_page=${PER_PAGE}&page=${n}`);
    // Strava may send a short page before the last one, so only an empty page is the end.
    for (let n = 1; n <= MOST_PAGES; n += 2) {
      const pages = await Promise.all([page(n), page(n + 1)]);
      if (!pages.every(Array.isArray)) throw new Problem('strava');
      pages.flat().forEach((a) => rows.set(idOf(a), row(a)));
      tell({step: 'activities', count: rows.size});
      if (pages.some((p) => !p.length)) return {rows: [...rows.values()], cut: false};
    }
    return {rows: [...rows.values()], cut: true};
  };

  const shoes = async (me) => {
    if (!Array.isArray(me.shoes)) return null;
    // Brand and model sit behind one more request for each pair, so they are not asked for every time.
    const known = kept('shoes');
    for (const s of me.shoes) {
      if (known[s.id] && !due(known[s.id])) continue;
      try {
        const full = await get('/gear/' + s.id);
        known[s.id] = {...stamp(), brand: full.brand_name ?? null, model: full.model_name ?? null, nickname: full.nickname ?? null};
      } catch (e) { if (e.kind === 'limit') break; }
    }
    store.set('shoes', known);
    return me.shoes.map((s) => ({
      id: String(s.id), brand: known[s.id]?.brand ?? null, model: known[s.id]?.model ?? null,
      name: s.name || null, nickname: known[s.id]?.nickname || s.nickname || null, distance_m: s.distance ?? 0, retired: !!s.retired
    }));
  };

  // Everything but the best times, saved in one piece.
  const sync = async (tell) => {
    tell({step: 'activities', count: 0});
    const me = await whoami(), {rows, cut} = await activities(tell);
    const data = {at: Date.now(), athlete: idOf(me), first_name: me.firstname || 'Player', rows, cut, gear: await shoes(me)};
    store.set('data', data);
    return data;
  };

  /* ---------- Best times ---------- */

  const LENGTHS = [['mile', 1609.34], ['5k', 5000], ['10k', 10000], ['half', 21097.5]];
  const mark = (r) => [r.distance_m, r.elapsed_s, r.sport].join('|');
  const canHold = (r) => /Run/.test(r.sport) && r.distance_m >= 1600;
  const unread = (rows, times) => rows.filter((r) => canHold(r) && (times[r.id]?.mark !== mark(r) || old(times[r.id])));

  // Strava lists best times only inside each run, so every run is opened and what it holds is remembered for a while.
  // The likeliest runs go first: the fastest average at each distance.
  const inOrder = (rows) => {
    const lists = LENGTHS.map(([, m]) => rows.filter((r) => r.distance_m >= m * .995).sort((a, b) => b.speed_ms - a.speed_ms));
    const order = new Set();
    for (let i = 0; i < rows.length; i++) lists.forEach((l) => l[i] && order.add(l[i]));
    rows.forEach((r) => order.add(r));
    return [...order];
  };

  const bestTimes = async (rows, tell, still) => {
    const times = kept('times'), ids = new Set(rows.map((r) => r.id));
    for (const id of Object.keys(times)) if (!ids.has(id)) delete times[id];
    const total = rows.filter(canHold).length, first = unread(rows, times);
    const again = rows.filter((r) => canHold(r) && !first.includes(r) && due(times[r.id]));
    const todo = [...inOrder(first), ...again];
    let stop = null, read = 0;
    const work = async () => {
      while (todo.length && !stop && still()) {
        if (room() <= RESERVE) { stop = new Problem('limit', {until: opensAt()}); break; }
        left--;
        const r = todo.shift();
        try {
          const full = await get('/activities/' + r.id);
          const found = {};
          for (const b of full.best_efforts || []) {
            const hit = LENGTHS.find(([, m]) => Math.abs(b.distance - m) < m * .002);
            if (hit && b.elapsed_time > 0) found[hit[0]] = b.elapsed_time;
          }
          times[r.id] = {...stamp(), mark: mark(r), found};
          if (++read % 8 === 0) store.set('times', times);
          if (still()) tell({step: 'times', times, done: total - unread(rows, times).length, total});
        } catch (e) {
          // One run that Strava cannot open is no reason to stop, a lost connection is.
          if (e.kind === 'strava' && again.includes(r)) continue;
          if (e.kind === 'moved' || e.kind === 'strava') times[r.id] = {at: Date.now(), mark: mark(r), found: {}, failed: true};
          else stop ??= e;
        }
      }
    };
    if (todo.length) tell({step: 'times', times, done: total - first.length, total});
    await Promise.all(Array.from({length: AT_ONCE}, work));
    if (!still()) return null;
    // Runs that failed are tried again next time.
    const good = Object.fromEntries(Object.entries(times).filter(([, t]) => !t.failed));
    store.set('times', good);
    return {times: good, done: total - unread(rows, good).length, total, stop};
  };

  const effortRows = (rows, times) => rows.flatMap((r) => Object.entries(times[r.id]?.found || {})
    .map(([type, seconds]) => ({type, seconds, day: r.start.slice(0, 10), activity_id: r.id})));

  return {
    SITE, Problem, askUrl, finish, leave, sync, bestTimes, effortRows, saved,
    times: () => kept('times'),
    timesLeft: (rows) => unread(rows, kept('times')).length,
    connected: () => !!store.get('session'),
    home: () => home,
    setHome(url) { home = url || HOMES[0]; if (url) store.set('home', url); else store.remove('home'); }
  };
})();
