/* Stands in for the Java side when the page runs in a desktop browser. Loaded into the page before anything else.
   Android hands a missing text (null in Java) to the page as undefined, so this does the same. */
window.App = (() => {
  const answers = new Map(), calls = (window.__calls = {opened: [], copied: [], back: false, buzzed: 0, ready: false});
  let link;
  window.__arrive = (url) => { link = url; window.native.link(); };
  window.__leaveLink = (url) => { link = url; };
  return {
    version: () => '1.0 test',
    insets: () => window.__insets || '[34,0,20,0]',
    text: () => String(window.__text || 1),
    read: (name) => localStorage.getItem('store.' + name) ?? undefined,
    write: (name, text) => { localStorage.setItem('store.' + name, text); return true; },
    remove: (name) => localStorage.removeItem('store.' + name),
    http: (id, method, url, headers, body) => { window.__net(method, url, headers, body).then((r) => { answers.set(id, r); window.native.http(id); }); },
    take: (id) => { const a = answers.get(id); answers.delete(id); return a; },
    open: (url, inBrowser) => { calls.opened.push({url, inBrowser}); return !window.__noBrowser; },
    link: () => { const l = link; link = undefined; return l; },
    wantsBack: (yes) => { calls.back = yes; },
    copy: (text) => { calls.copied.push(text); },
    paste: () => window.__clip || '',
    buzz: () => { calls.buzzed++; },
    ready: () => { calls.ready = true; }
  };
})();
