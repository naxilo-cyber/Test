/* A stand-in for Strava: signs in, answers like API v3, counts requests, and breaks on demand.
   Its shapes follow the examples in Strava's API reference. The runs in made-up.js belong to nobody. */

const json = (status, value, headers = {}) => ({status, headers: {'content-type': 'application/json; charset=utf-8', ...headers}, body: JSON.stringify(value)});
const fault = (status, message, resource, field, code) => json(status, {message, errors: [{resource, field, code}]});

class FakeStrava {
  constructor(data, key = {id: '123456', secret: '0123456789abcdef0123456789abcdef01234567'}) {
    Object.assign(this, {data, key});
    this.home = 'https://www.strava.com/api/v3';
    this.broken = null;            // offline, down, revoked, refused, moved
    this.limit = [100, 1000];
    this.used = [0, 0];
    this.scope = 'read,activity:read_all,profile:read_all';
    this.codes = new Map();
    this.access = this.refresh = null;
    this.log = [];
    this.delay = 0;
    this.serial = 0;
    this.ahead = 0;                // how far the page's clock runs ahead of this computer's
  }

  // What the runner does on Strava's own page. Returns the address Strava sends the browser to.
  approve(askUrl, {cancel = false, scope = this.scope} = {}) {
    const q = new URL(askUrl).searchParams;
    if (q.get('client_id') !== this.key.id) throw new Error('unknown client ' + q.get('client_id'));
    if (!['localhost', '127.0.0.1'].includes(new URL(q.get('redirect_uri')).hostname)) throw new Error('redirect_uri invalid');
    const back = new URL(q.get('redirect_uri'));
    back.searchParams.set('state', q.get('state'));
    if (cancel) back.searchParams.set('error', 'access_denied');
    else {
      const code = 'code' + ++this.serial;
      this.codes.set(code, scope);
      back.searchParams.set('code', code);
      back.searchParams.set('scope', scope);
    }
    return back.href;
  }

  tokens(first) {
    const n = ++this.serial;
    Object.assign(this, {access: 'access' + n, refresh: 'refresh' + n});
    return json(200, {token_type: 'Bearer', expires_at: Math.floor((Date.now() + this.ahead) / 1000) + 21600, expires_in: 21600, refresh_token: this.refresh, access_token: this.access,
      ...(first ? {athlete: {id: this.data.athlete.id, id_str: String(this.data.athlete.id), firstname: this.data.athlete.firstname}} : {})});
  }

  async answer(method, url, headers = {}, body = '') {
    const u = new URL(url), at = u.origin + u.pathname;
    this.log.push(method + ' ' + u.pathname + u.search);
    if (this.delay) await new Promise((r) => setTimeout(r, this.delay));
    if (this.broken === 'offline') return {status: 0, error: 'host'};
    if (this.broken === 'down') return {status: 502, headers: {'content-type': 'text/html'}, body: '<html>Bad gateway</html>'};

    if (at === 'https://www.strava.com/oauth/token' && method === 'POST') {
      const f = Object.fromEntries(new URLSearchParams(body));
      if (f.client_id !== this.key.id) return fault(400, 'Bad Request', 'Application', 'client_id', 'invalid');
      if (f.client_secret !== this.key.secret) return fault(401, 'Authorization Error', 'Application', '', 'invalid');
      if (f.grant_type === 'authorization_code') {
        if (!this.codes.has(f.code)) return fault(400, 'Bad Request', 'AuthorizationCode', 'code', 'invalid');
        this.granted = this.codes.get(f.code);
        this.codes.delete(f.code);
        return this.tokens(true);
      }
      if (this.broken === 'revoked' || f.refresh_token !== this.refresh) return fault(400, 'Bad Request', 'RefreshToken', 'refresh_token', 'invalid');
      return this.tokens(false);
    }
    if (at === 'https://www.strava.com/oauth/revoke' && method === 'POST') {
      if (headers.Authorization !== 'Basic ' + btoa(this.key.id + ':' + this.key.secret)) return json(401, {message: 'Authorization Error', errors: []});
      const token = new URLSearchParams(body).get('token');
      if (!token) return json(400, {message: 'Bad Request', errors: []});
      if ([this.access, this.refresh].includes(token)) this.access = this.refresh = null;
      return {status: 200, headers: {}, body: ''};
    }

    if (!url.startsWith(this.home + '/')) {
      if (u.hostname !== 'www.strava.com') return {status: 0, error: 'host'};
      return {status: 404, headers: {'content-type': 'text/html'}, body: '<html>Not found</html>'};
    }
    const bearer = headers.Authorization || headers.authorization;
    if (!this.access || bearer !== 'Bearer ' + this.access || this.broken === 'revoked') return fault(401, 'Authorization Error', 'Athlete', 'access_token', 'invalid');
    if (this.broken === 'refused') return fault(403, 'Forbidden', 'Application', 'Status', 'Inactive');

    this.used[0]++; this.used[1]++;
    const counts = {'x-ratelimit-limit': '200,2000', 'x-ratelimit-usage': this.used.join(','), 'x-readratelimit-limit': this.limit.join(','), 'x-readratelimit-usage': this.used.join(',')};
    if (this.used[0] > this.limit[0] || this.used[1] > this.limit[1]) return json(429, {message: 'Rate Limit Exceeded', errors: [{resource: 'Application', field: 'read rate limit', code: 'exceeded'}]}, counts);
    const path = url.slice(this.home.length).split('?')[0];
    const send = (value) => json(200, value, counts);
    if (path === '/athlete') {
      const {shoes, ...rest} = this.data.athlete;
      return send(/profile:read_all/.test(this.granted) ? {...rest, shoes} : rest);
    }
    if (!/activity:read/.test(this.granted)) return json(401, {message: 'Authorization Error', errors: [{resource: 'AccessToken', field: 'activity:read_permission', code: 'missing'}]}, counts);
    if (path === '/athlete/activities') {
      const page = +(u.searchParams.get('page') || 1), per = +(u.searchParams.get('per_page') || 30);
      return send(this.data.activities.slice((page - 1) * per, page * per));
    }
    let m;
    if ((m = /^\/activities\/(\d+)$/.exec(path))) {
      const a = this.data.activities.find((k) => (k.id_str || String(k.id)) === m[1]);
      return a ? send({...a, resource_state: 3, calories: 300, best_efforts: this.data.efforts[m[1]] || []}) : json(404, {message: 'Record Not Found'}, counts);
    }
    if ((m = /^\/gear\/(\w+)$/.exec(path)) && this.data.gear[m[1]]) return send(this.data.gear[m[1]]);
    return json(404, {message: 'Resource Not Found'}, counts);
  }
}
module.exports = {FakeStrava};
