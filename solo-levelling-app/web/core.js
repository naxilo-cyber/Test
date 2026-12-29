/* A small engine: tables go in, calculations sit on top of them, drawings put them on the screen.
   Only what is on screen gets drawn, so a hidden tab costs nothing until it is opened. */

const dash = (() => {
  const tables = {}, calcs = {}, draws = {}, listeners = [], mounts = new WeakMap();
  let memo = {};

  // A calculation is only as ready as the least ready table under it.
  const data = (id) => {
    if (tables[id]) return tables[id];
    const calc = calcs[id];
    if (!calc) return {status: 'loading', data: []};
    if (memo[id]) return memo[id];
    const inputs = calc.inputs.map(data);
    const status = ['error', 'loading'].find((s) => inputs.some((i) => i.status === s));
    if (status) return (memo[id] = {status, data: null});
    try {
      return (memo[id] = {status: 'ok', data: calc.fn(...inputs.map((i) => i.data))});
    } catch (e) {
      console.error('calculation ' + id, e);
      return (memo[id] = {status: 'error', data: null});
    }
  };

  const drawOne = (el) => {
    const d = draws[el.dataset.draw];
    if (!d || el.closest('[hidden]')) return;
    try {
      if (d.mount && !mounts.has(el)) { el.replaceChildren(); mounts.set(el, d.mount(el)); }
      d.update(el, mounts.get(el));
    } catch (e) { console.error('drawing ' + el.dataset.draw, e); }
  };

  const paint = (root = document) => {
    listeners.forEach((f) => f());
    root.querySelectorAll('[data-draw]').forEach(drawOne);
  };

  return {
    data,
    calc: (id, calc) => { calcs[id] = calc; },
    onData: (f) => { listeners.push(f); },
    draw(name, fn) {
      if (fn) draws[name] = typeof fn === 'function' ? {update: fn} : fn;
      else document.querySelectorAll(`[data-draw="${name}"]`).forEach(drawOne);
    },
    // New tables replace the old ones together, so the screen never mixes two syncs.
    set(changed) { Object.assign(tables, changed); memo = {}; paint(); },
    // For a new day: the same tables, worked out again against today's date.
    again() { memo = {}; paint(); },
    paint
  };
})();
