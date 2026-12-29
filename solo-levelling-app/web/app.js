/* Runs the app: which screen shows, when to sync, and what to say about it. */

(() => {
  const $ = (id) => document.getElementById(id);
  const {Problem} = strava;
  const FRESH = 5 * 60e3;   // coming back to the app syncs again when the last sync is older than this
  const KEY_PAGE = strava.SITE + '/settings/api';

  const clock = (ms) => new Date(ms).toTimeString().slice(0, 5);
  const ago = (ms) => {
    const min = Math.floor((Date.now() - ms) / 6e4), then = new Date(ms), now = new Date();
    if (min < 1) return 'just now';
    if (min < 60) return min + ' min ago';
    const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(then.getFullYear(), then.getMonth(), then.getDate())) / 864e5);
    return days < 1 ? 'at ' + clock(ms) : days < 2 ? 'yesterday at ' + clock(ms) : 'on ' + then.getDate() + ' ' + MONTHS[then.getMonth()];
  };

  /* ---------- Screens and tabs ---------- */

  let view = null, tab = 'status';
  const backStays = () => phone.wantsBack(view === 'settings' || view === 'wait' || (view === 'home' && tab !== 'status'));
  const show = (name) => {
    view = name;
    document.querySelectorAll('.view').forEach((v) => { v.hidden = v.id !== name; });
    backStays();
    dash.paint($(name));
  };
  const openTab = (name) => {
    const again = tab === name;
    tab = name;
    document.querySelectorAll('.tab').forEach((t) => { t.hidden = t.id !== 'tab-' + name; });
    document.querySelectorAll('[data-tab]').forEach((b) => { if (b.dataset.tab === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    backStays();
    if (again) $('tab-' + name).scrollTo({top: 0, behavior: 'smooth'}); else dash.paint($('tab-' + name));
  };
  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => openTab(b.dataset.tab)));
  phone.on.back = () => {
    if (view === 'settings') show('home');
    else if (view === 'wait') openSetup();
    else openTab('status');
  };

  // Every outside link leaves through the phone, so a run opens in the Strava app when it is installed.
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href]');
    if (a) { e.preventDefault(); phone.open(a.href); }
  });

  /* ---------- Syncing ---------- */

  let saved = strava.saved(), run = 0, syncing = false, progress = null, problem = null, timer = null;

  const effortTable = (rows, times, checking) => {
    const data = strava.effortRows(rows, times);
    return {status: checking && !data.length ? 'loading' : 'ok', data, checking};
  };
  const tables = (d, times, checking) => ({
    activities: {status: 'ok', data: d.rows, cut: d.cut},
    efforts: effortTable(d.rows, times, checking),
    gear: {status: 'ok', data: (d.gear || []).map((g) => ({...g, type: 'Shoe'})), shared: !!d.gear},
    profile: {status: 'ok', data: [{first_name: d.first_name}]}
  });
  const every = (status) => Object.fromEntries(['activities', 'efforts', 'gear', 'profile'].map((id) => [id, {status, data: null}]));

  const withSaved = () => (saved ? ' This is what was saved ' + ago(saved.at) + '.' : '');
  const WORDS = {
    offline: () => ['No connection to Strava.' + withSaved(), 'Try again', () => sync()],
    strava: () => ['Strava is having trouble.' + withSaved(), 'Try again', () => sync()],
    limit: (p) => ['Strava takes no more requests from this app until ' + clock(p.until) + '. The app then tries again by itself.' + withSaved()],
    signin: () => ['Strava has signed this app out.' + withSaved(), 'Connect again', () => ask()],
    scope: () => ['Strava does not share your activities with this app. Connect again and leave every box ticked.', 'Connect again', () => ask()],
    key: () => ['Strava no longer accepts your key.' + withSaved(), 'Change the key', () => openSetup()],
    refused: () => ['Strava refused this app’s key. Check that your Strava subscription is active.', 'Open Strava’s API page', () => phone.open(KEY_PAGE, true)],
    moved: () => ['Strava’s data is no longer at the address this app knows.', 'Open Settings', () => openSettings()]
  };

  const head = () => {
    $('state').textContent = progress?.step === 'times' ? 'Checking best times' + (progress.done < progress.total ? `, ${progress.done} of ${progress.total}` : '')
      : syncing ? 'Reading your activities' : saved ? 'Synced ' + ago(saved.at) : 'Not synced yet';
    $('refresh').classList.toggle('is-busy', syncing);
    $('refresh').setAttribute('aria-disabled', syncing);
    const words = !syncing && problem && WORDS[problem.kind]?.(problem);
    $('notice').hidden = !words;
    if (!words) return;
    const [text, label, act] = words;
    if ($('notice-text').textContent !== text) $('notice-text').textContent = text;
    $('notice-button').hidden = !label;
    $('notice-button').textContent = label || '';
    $('notice-button').onclick = act || null;
  };
  setInterval(head, 30000);

  const timesNote = (done, total, stop) => {
    const el = $('times-note');
    el.hidden = done >= total;
    el.textContent = done >= total ? '' : `${done} of ${total} runs checked for best times.`
      + (stop?.kind === 'limit' ? ` Strava allows the rest after ${clock(stop.until)}.` : '');
  };

  // The three fastest times at each distance, as one string to compare.
  const podium = (rows) => ['mile', '5k', '10k', 'half'].map((type) => rows.filter((r) => r.type === type).map((r) => r.seconds).sort((a, b) => a - b).slice(0, 3)).join('|');
  const later = (until) => { clearTimeout(timer); timer = setTimeout(() => sync(), Math.max(5e3, until - Date.now() + 5e3)); };

  const sync = async () => {
    if (syncing || !strava.connected()) return;
    const mine = ++run, still = () => mine === run;
    clearTimeout(timer);
    syncing = true;
    problem = progress = null;
    if (!saved) dash.set(every('loading'));
    head();
    try {
      const data = await strava.sync((p) => { if (still()) { progress = p; head(); } });
      if (!still()) return;
      saved = data;
      const left = strava.timesLeft(data.rows);
      dash.set(tables(data, strava.times(), left > 0));
      let shown = podium(strava.effortRows(data.rows, strava.times()));
      const got = await strava.bestTimes(data.rows, (p) => {
        progress = p;
        head();
        timesNote(p.done, p.total);
        // Draw again only when a best time has changed, so that nothing jumps under a finger.
        const efforts = effortTable(data.rows, p.times, true), next = podium(efforts.data);
        if (next !== shown && p.done % 4 === 0) { shown = next; dash.set({efforts}); }
      }, still);
      if (!got) return;
      dash.set({efforts: effortTable(data.rows, got.times, false)});
      timesNote(got.done, got.total, got.stop);
      if (got.stop?.kind === 'limit') later(got.stop.until); else if (got.stop) problem = got.stop;
    } catch (e) {
      if (!still()) return;
      if (!(e instanceof Problem)) console.error(e);
      problem = e instanceof Problem ? e : new Problem('strava');
      if (!saved) dash.set(every('error'));
      if (problem.kind === 'limit') later(problem.until);
    } finally {
      if (still()) { syncing = false; progress = null; head(); }
    }
  };
  $('refresh').addEventListener('click', () => sync());

  const fresh = () => saved && Date.now() - saved.at < FRESH;
  phone.on.resume = () => {
    // Away for more than a week: what was saved is gone, so no screen may go on showing it.
    if (saved && !(saved = strava.saved())) {
      dash.set(every('loading'));
      if (view === 'settings') show('home');
    }
    if (view !== 'home') return;
    if (newDay()) dash.again();
    head();
    if (!fresh()) sync();
  };

  phone.on.text = () => dash.paint();

  /* ---------- Pull down to sync ---------- */

  const pull = $('pull'), FAR = 70;
  document.querySelectorAll('.tab').forEach((t) => {
    let from = null, far = 0;
    // At the very top a finger moving down has nothing to scroll, so the page may follow it.
    const edge = () => t.classList.toggle('is-top', t.scrollTop <= 0);
    t.addEventListener('scroll', edge, {passive: true});
    edge();
    const let_go = () => {
      if (from == null) return;
      from = null;
      pull.classList.remove('is-held', 'is-far');
      pull.style.removeProperty('--far');
      if (far >= FAR) sync();
      far = 0;
    };
    t.addEventListener('touchstart', (e) => { from = t.scrollTop <= 0 && e.touches.length === 1 && !syncing ? e.touches[0].clientY : null; far = 0; }, {passive: true});
    t.addEventListener('touchmove', (e) => {
      if (from == null) return;
      if (t.scrollTop > 0) { far = 0; let_go(); return; }
      const was = far;
      far = Math.max(0, Math.min(110, (e.touches[0].clientY - from - 12) * .5));
      pull.classList.toggle('is-held', far > 0);
      pull.classList.toggle('is-far', far >= FAR);
      pull.style.setProperty('--far', far);
      if (far >= FAR && was < FAR) phone.buzz();
    }, {passive: true});
    t.addEventListener('touchend', let_go);
    t.addEventListener('touchcancel', () => { far = 0; let_go(); });
  });

  /* ---------- Set-up ---------- */

  const tell = (box, text, label, act) => {
    const el = $(box);
    el.hidden = !text;
    el.replaceChildren(make('p', '', text || ''));
    if (label) { const b = make('button', 'sl-mini-btn', label); b.type = 'button'; b.onclick = act; el.append(b); }
    if (text) el.scrollIntoView({block: 'center', behavior: 'smooth'});
  };
  const wrong = (id, text) => { $(id + '-wrong').textContent = text || ''; $(id + '-wrong').hidden = !text; $(id).setAttribute('aria-invalid', !!text); return !!text; };
  const typed = (id) => $(id).value.replace(/\s+/g, '');
  // The keyboard takes half of the screen. However late it comes, the field being filled in stays in sight.
  addEventListener('resize', () => { if (document.activeElement.matches('input')) document.activeElement.scrollIntoView({block: 'center'}); });

  const openSetup = (text, good) => {
    const known = store.get('draft') || store.get('key');
    $('client-id').value = known?.id || '';
    $('client-secret').value = known?.secret || '';
    wrong('client-id');
    wrong('client-secret');
    tell('setup-notice', text);
    $('setup-notice').classList.toggle('is-good', !!good);
    show('setup');
  };
  // The key is typed while switching to the browser and back, so every change is kept.
  for (const id of ['client-id', 'client-secret']) $(id).addEventListener('input', () => { wrong(id); store.set('draft', {id: typed('client-id'), secret: typed('client-secret')}); });
  $('open-key-page').addEventListener('click', () => { if (!phone.open(KEY_PAGE, true)) openSetup('This phone has no browser to open. Go to strava.com/settings/api on another device.'); });
  document.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => {
    phone.copy(b.dataset.copy);
    b.textContent = 'Copied';
    setTimeout(() => { b.textContent = 'Copy'; }, 1600);
  }));
  document.querySelectorAll('[data-paste]').forEach((b) => b.addEventListener('click', () => {
    const input = $(b.dataset.paste);
    input.value = phone.paste().trim();
    input.dispatchEvent(new Event('input'));
  }));

  $('key-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = typed('client-id'), secret = typed('client-secret');
    const noId = wrong('client-id', !id ? 'Enter the Client ID.' : !/^\d+$/.test(id) ? 'The Client ID is a number.' : '');
    const noSecret = wrong('client-secret', !secret ? 'Enter the Client Secret.'
      : !/^[0-9a-f]+$/i.test(secret) ? 'The Client Secret has only digits and the letters a to f.'
      : secret.length !== 40 ? 'The Client Secret has 40 characters. This one has ' + secret.length + '.' : '');
    if (noId || noSecret) { $(noId ? 'client-id' : 'client-secret').focus(); return; }
    document.activeElement?.blur();
    store.set('key', {id, secret});
    store.remove('session');
    ask();
  });

  const waiting = (title, text, buttons) => {
    $('wait-title').textContent = title;
    $('wait-text').textContent = text;
    for (const id of ['ask-again', 'change-key', 'by-hand']) $(id).hidden = !buttons;
  };
  const wait = () => {
    waiting('Waiting for Strava', 'Tap “Authorize” on Strava’s screen and leave every box ticked. Strava then brings you back here.', true);
    show('wait');
  };
  const ask = (inBrowser = false) => {
    if (!store.get('key')) { openSetup(); return; }
    const opened = phone.open(strava.askUrl(inBrowser), inBrowser);
    wait();
    tell('wait-notice', opened ? '' : 'This phone could not open Strava. Install a browser or the Strava app, then try again.');
  };
  $('ask-again').addEventListener('click', () => ask());
  $('ask-browser').addEventListener('click', () => ask(true));
  $('change-key').addEventListener('click', () => openSetup());

  const REFUSALS = {
    cancelled: 'Strava says you cancelled. Open it again when you are ready.',
    scope: 'Strava did not share your activities. Open it again and leave every box ticked.',
    code: 'That approval has run out. Open Strava again.',
    stale: 'That approval belongs to an earlier try. Open Strava again.',
    paste: 'That address holds no approval. Copy the whole address of the page, starting with http://localhost.',
    limit: 'Strava takes no more requests right now. Try again in 15 minutes.'
  };
  const finish = async (link) => {
    if (!link) return;
    // The same answer can arrive twice. The second one changes nothing.
    if (strava.connected() && !store.get('pending')) { if (view !== 'home') show('home'); return; }
    waiting('Connecting', 'Strava has answered. The app is signing in.', false);
    show('wait');
    tell('wait-notice');
    try {
      await strava.finish(link);
      store.remove('draft');
      saved = strava.saved();
      problem = null;
      dash.set(saved ? tables(saved, strava.times(), false) : every('loading'));
      show('home');
      sync();
    } catch (e) {
      if (!(e instanceof Problem)) console.error(e);
      if (e.kind === 'key') { openSetup('Strava did not accept this key. Copy the Client ID and the Client Secret again, not one of the tokens below them.'); return; }
      wait();
      const again = e.kind === 'offline' || e.kind === 'strava' || !e.kind;
      if (again) tell('wait-notice', e.kind === 'offline' ? 'There is no connection to Strava.' : 'Strava did not answer properly.', 'Try again', () => finish(link));
      else tell('wait-notice', REFUSALS[e.kind] || REFUSALS.code);
    }
  };
  phone.on.link = () => finish(phone.link());
  $('hand-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const address = $('return-address').value.trim();
    if (wrong('return-address', address ? '' : 'Paste the address first.')) return;
    $('return-address').value = '';
    finish(address);
  });
  $('return-address').addEventListener('input', () => wrong('return-address'));

  /* ---------- Settings ---------- */

  const openSettings = () => {
    $('version').textContent = phone.version;
    $('held').textContent = saved ? `${FMT.int(saved.rows.length)} ${saved.rows.length === 1 ? 'activity is' : 'activities are'} saved on this phone. Synced ${ago(saved.at)}.` : 'Nothing is saved on this phone yet.';
    $('home-address').value = strava.home();
    $('leave-sure').hidden = true;
    $('leave').hidden = false;
    wrong('home-address');
    show('settings');
  };
  $('open-settings').addEventListener('click', openSettings);
  $('close-settings').addEventListener('click', () => show('home'));
  $('reread').addEventListener('click', () => {
    run++;
    syncing = false;
    store.remove('times');
    store.remove('shoes');
    show('home');
    sync();
  });
  const sure = (yes) => { $('leave-sure').hidden = !yes; $('leave').hidden = yes; if (yes) $('leave-sure').scrollIntoView({block: 'nearest', behavior: 'smooth'}); };
  $('leave').addEventListener('click', () => sure(true));
  $('leave-no').addEventListener('click', () => sure(false));
  $('leave-yes').addEventListener('click', async () => {
    const b = $('leave-yes');
    b.disabled = true;
    b.textContent = 'Disconnecting';
    run++;
    clearTimeout(timer);
    const ended = await strava.leave();
    store.remove('draft');
    saved = problem = progress = null;
    syncing = false;
    b.disabled = false;
    b.textContent = 'Delete and disconnect';
    $('times-note').hidden = true;
    openTab('status');
    openSetup('Disconnected. Nothing of yours is left on this phone.'
      + (ended ? '' : ' Strava did not confirm it, so also remove Solo Levelling under My Apps in Strava’s own settings.'), ended);
  });
  $('home-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const url = typed('home-address').replace(/\/+$/, '');
    // The key only ever goes to Strava, whatever is typed here.
    if (wrong('home-address', !url || /^https:\/\/([a-z0-9-]+\.)*strava\.com(\/[\w./-]*)?$/i.test(url) ? '' : 'The address starts with https:// and ends in strava.com.')) return;
    strava.setHome(url);
    document.activeElement?.blur();
    show('home');
    sync();
  });

  /* ---------- Start ---------- */

  const link = phone.link();
  if (link) finish(link);
  else if (strava.connected()) {
    dash.set(saved ? tables(saved, strava.times(), false) : every('loading'));
    show('home');
    head();
    if (!fresh()) sync();
  } else if (store.get('pending') && store.get('key')) wait();
  else openSetup();
  requestAnimationFrame(() => requestAnimationFrame(() => phone.ready()));
})();
