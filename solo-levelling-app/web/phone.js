/* The phone underneath the page: private storage, the network, links and the clipboard.
   `App` is the Java object in Bridge.java. The tests put a stand-in in its place. */

const phone = (() => {
  const waiting = new Map(), on = {link() {}, back() {}, resume() {}, text() {}};
  let next = 1;

  const insets = ([top, right, bottom, left]) => {
    const s = document.documentElement.style;
    s.setProperty('--top', top + 'px');
    s.setProperty('--right', right + 'px');
    s.setProperty('--bottom', bottom + 'px');
    s.setProperty('--left', left + 'px');
  };

  // Java calls these.
  window.native = {
    http(id) {
      const done = waiting.get(id);
      waiting.delete(id);
      done?.(JSON.parse(App.take(id)));
    },
    insets: (...sides) => insets(sides),
    text(scale) { resize(scale); on.text(); },
    link: () => on.link(),
    back: () => on.back(),
    resume: () => on.resume()
  };
  insets(JSON.parse(App.insets()));

  // All type is measured in rem, so the phone's own text size reaches every letter and every breakpoint.
  let text = 1;
  const resize = (scale) => { text = scale; document.documentElement.style.fontSize = 10 * scale + 'px'; };
  resize(+App.text() || 1);

  return {
    on,
    version: App.version(),
    get text() { return text; },
    // Resolves to {status, headers, body}. Status 0 means there was no answer, and `error` says why.
    http: ({method = 'GET', url, headers = {}, body = null}) => new Promise((done) => {
      const id = next++;
      waiting.set(id, done);
      App.http(id, method, url, JSON.stringify(headers), body);
    }),
    open: (url, inBrowser = false) => App.open(url, inBrowser),
    link: () => App.link(),
    wantsBack: (yes) => App.wantsBack(yes),
    copy: (text) => App.copy(text),
    paste: () => App.paste() || '',
    buzz: () => App.buzz(),
    ready: () => App.ready()
  };
})();

const store = {
  get(name) {
    try { return JSON.parse(App.read(name)); } catch { return null; }
  },
  set(name, value) {
    if (!App.write(name, JSON.stringify(value))) console.error('could not save ' + name);
  },
  remove: (name) => App.remove(name)
};
