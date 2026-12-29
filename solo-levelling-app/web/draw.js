/* Draws what the data decides. The words around it live in index.html. */

const $$ = (sel) => document.querySelectorAll(sel);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const date = (iso, year = true) => {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return d + ' ' + MONTHS[m - 1] + (year ? ' ' + y : '');
};
const utc = (iso) => new Date(iso + 'T00:00:00Z');
const FMT = {
  int: d3.format(',d'), km1: d3.format(',.1f'), km2: d3.format(',.2f'), date
};
const FAILED = 'Nothing from Strava yet. The line at the top says why.';

const make = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};

// "ranks[key=5k].best" names one cell: table, row and column. No row means the first one.
// A colon adds how to write it, "status.level:int", and a slash the column it is a share of, "quest.done_km/quest_km".
const CELL = /^(\w+)(?:\[(\w+)=([^\]]*)\])?\.(\w+)(?:\/(\w+))?(?::(\w+))?$/;
const cell = (text) => {
  const [, table, key, value, field, of, fmt] = CELL.exec(text), got = dash.data(table);
  const row = got.status !== 'ok' ? null : (key ? got.data.find((r) => String(r[key]) === value) : got.data[0]) ?? null;
  return {status: got.status, row, value: row?.[field], of: of && row?.[of], write: FMT[fmt] || String};
};

/* ---------- Numbers and words in sentences ---------- */

for (const kind of ['v', 'delta', 'meter']) $$(`[data-${kind}]`).forEach((el) => { el.dataset.draw = kind; });

dash.draw('v', (el) => {
  const {status, value, write} = cell(el.dataset.v);
  el.textContent = value == null ? '—' : write(value);
  el.classList.toggle('is-loading', status === 'loading');
});

dash.draw('delta', (el) => {
  const {status, value, write} = cell(el.dataset.delta);
  el.textContent = value == null ? '—' : value === 0 ? 'no change' : (value > 0 ? '▲ ' : '▼ ') + write(Math.abs(value)) + (el.dataset.unit || '');
  el.classList.toggle('is-good', value > 0);
  el.classList.toggle('is-bad', value < 0);
  el.classList.toggle('is-loading', status === 'loading');
});

/* ---------- Which sentence fits ---------- */

const pick = (name, value) => $$(`[data-${name}]`).forEach((el) => { el.hidden = el.dataset[name] !== value; });
const tick = (name, done) => $$(`[data-tick="${name}"]`).forEach((el) => el.classList.toggle('is-done', done));
const first = (id) => { const got = dash.data(id); return got.status === 'ok' ? got.data?.[0] ?? null : null; };
// A window keeps its sentence while it loads, and says something simpler when there is nothing to put in it.
const filled = (id) => { const got = dash.data(id); return got.status === 'loading' || (got.status === 'ok' && got.data?.length > 0); };
const choose = (name, id, value, none = 'off') => {
  const {status} = dash.data(id), row = first(id);
  if (status !== 'loading') pick(name, row ? value(row) : status === 'ok' ? none : 'off');
};

dash.onData(() => {
  $$('[data-show]').forEach((el) => { el.hidden = !filled(el.dataset.show); });
  $$('[data-lack]').forEach((el) => { el.hidden = filled(el.dataset.lack); });
  const {status} = dash.data('status'), all = dash.data('activities');
  if (status !== 'loading') pick('note', status === 'ok' ? (first('status') ? 'ok' : 'empty') : 'error');
  $$('[data-cut]').forEach((el) => { el.hidden = !all.cut; });
  choose('ups', 'status', (r) => (r.up_name ? 'some' : 'none'));
  choose('quest', 'quest', (r) => (r.cleared ? 'cleared' : 'open'));
  choose('streak', 'streak', (r) => (r.done ? 'safe' : r.weeks > 0 ? 'risk' : 'none'));
  tick('distance', !!first('quest')?.cleared);
  tick('streak', !!first('streak')?.done);
  choose('saga', 'saga_now', () => 'some', 'none');
  choose('since', 'saga_now', (r) => (r.days_since > 1 ? 'many' : r.days_since === 1 ? 'one' : 'today'));
  choose('bare', 'untagged', (r) => (r.runs > 1 ? 'many' : r.runs === 1 ? 'one' : 'none'));
  const ranks = dash.data('ranks'), rows = ranks.status === 'ok' ? ranks.data : [], checking = !!dash.data('efforts').checking;
  if (ranks.status !== 'loading') {
    pick('promotion', rows.some((r) => r.nearest) ? 'some' : 'off');
    for (const kind of ['gap', 'top', 'untried', 'checking']) {
      $$(`[data-${kind}]`).forEach((el) => {
        const r = rows.find((k) => k.key === el.dataset[kind]);
        el.hidden = !r || kind !== (r.rank == null ? (checking ? 'checking' : 'untried') : r.next_rank ? 'gap' : 'top');
      });
    }
  }
});

/* ---------- Bars that fill ---------- */

dash.draw('exp', (el) => {
  const {status, row} = cell('status.into_level_km');
  el.classList.toggle('is-loading', status === 'loading');
  const size = row?.level_km ?? 10, done = row?.into_level_km ?? 0;
  while (el.children.length < size) { const box = make('i'); box.append(make('b')); el.append(box); }
  while (el.children.length > size) el.lastChild.remove();
  [...el.children].forEach((box, i) => {
    const width = Math.max(0, Math.min(1, done - i)) * 100 + '%';
    if (!box.firstChild.style.width) box.firstChild.style.width = '0%';
    requestAnimationFrame(() => { box.firstChild.style.width = width; });
  });
});

dash.draw('meter', (el) => {
  const {status, value, of} = cell(el.dataset.meter), share = (value || 0) / (of ?? 1);
  el.classList.toggle('is-loading', status === 'loading');
  if (!el.firstElementChild) { el.append(make('i')); el.firstElementChild.style.width = '0%'; }
  requestAnimationFrame(() => { el.firstElementChild.style.width = Math.max(0, Math.min(1, share || 0)) * 100 + '%'; });
});

dash.draw('past', (el) => {
  const got = dash.data('weeks'), rows = got.status === 'ok' ? got.data.slice(-9, -1) : [];
  el.classList.toggle('is-loading', got.status === 'loading');
  el.replaceChildren(...rows.map((r, i) => {
    const box = make('div'), km = make('i', r.cleared ? 'is-cleared' : '', FMT.int(Math.floor(r.km)));
    km.setAttribute('aria-label', FMT.km2(r.km) + ' km in the week of ' + date(r.week) + (r.cleared ? ', quest cleared' : ''));
    box.append(km);
    if (i % 4 === 0) box.append(make('small', '', date(r.week, false)));
    return box;
  }));
});

/* ---------- Time left in the week ---------- */

let today = new Date().toDateString();
dash.draw('timeleft', (el) => {
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7 - (now.getDay() + 6) % 7);
  const min = Math.max(0, Math.floor((end - now) / 6e4)), d = Math.floor(min / 1440), h = Math.floor(min / 60) % 24;
  el.textContent = d ? d + (d === 1 ? ' day ' : ' days ') + h + ' h' : h + ' h ' + min % 60 + ' min';
});
// An app left open past midnight starts the new day by itself, so "this week" and "last 7 days" stay right.
const newDay = () => { const now = new Date().toDateString(), changed = now !== today; today = now; return changed; };
setInterval(() => { if (newDay()) dash.again(); else dash.draw('timeleft'); }, 20000);

/* ---------- Charts: one frame for all, with a tooltip inside it ---------- */

const tipLines = (tip, lines) => tip.replaceChildren(...lines.filter(Boolean).map(([cls, text]) => make(cls === 'b' ? 'b' : 'span', cls === 'b' ? '' : cls, text)));
const tipAt = (el, tip, x, y, lines) => {
  tipLines(tip, lines);
  tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight, W = el.clientWidth;
  let left = x + 16;
  if (left + w > W) left = x - 16 - w;
  if (left < 0) left = Math.max(0, Math.min(W - w, x - w / 2));
  let top = y - h - 14;
  if (top < -48) top = y + 18;
  tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
};

const say = (el, status, empty) => (status === 'error' ? (el.clientHeight < 90 ? 'Nothing from Strava yet' : FAILED) : status === 'ok' ? empty : '—');

const chart = (name, source, label, empty, paint) => dash.draw(name, {
  mount(el) {
    const svg = d3.select(el).append('svg').attr('role', 'img').attr('aria-label', label).node();
    const msg = el.appendChild(make('p', 'sl-msg')), tip = el.appendChild(make('div', 'sl-tip'));
    msg.hidden = tip.hidden = true;
    const made = {svg, msg, tip, size: el.clientWidth + 'x' + el.clientHeight};
    const at = (e) => { const b = el.getBoundingClientRect(); made.at?.(e.clientX - b.left, e.clientY - b.top); };
    el.onpointermove = at;
    el.onpointerdown = at;
    el.onpointerleave = (e) => { if (e.pointerType === 'mouse') made.off?.(); };
    document.addEventListener('pointerdown', (e) => { if (!el.contains(e.target)) made.off?.(); });
    new ResizeObserver(() => {
      const size = el.clientWidth + 'x' + el.clientHeight;
      if (!el.clientWidth || size === made.size) return;
      made.size = size;
      requestAnimationFrame(() => dash.draw(name));
    }).observe(el);
    return made;
  },
  update(el, made) {
    const got = dash.data(source);
    const rows = got.status === 'ok' ? got.data : [];
    el.classList.toggle('is-loading', got.status === 'loading');
    made.svg.replaceChildren();
    made.tip.hidden = true;
    made.at = made.off = null;
    made.msg.hidden = got.status === 'loading' || rows.length > 0;
    made.msg.textContent = say(el, got.status, empty);
    if (rows.length) paint(el, made, rows);
  }
});

// Room for words, at the phone's text size.
const em = (px) => px * phone.text;
const months = (from, to, width) => {
  // Month ticks that never crowd: whole years, then quarters, then months, as the width allows.
  const n = d3.utcMonth.count(from, to), room = width / em(46);
  const step = [1, 2, 3, 6, 12, 24, 36].find((s) => n / s <= room) ?? 60;
  return d3.utcMonth.range(d3.utcMonth.ceil(from), to).filter((d) => (d.getUTCFullYear() * 12 + d.getUTCMonth()) % step === 0);
};
const monthLabel = (d) => (d.getUTCMonth() === 0 ? String(d.getUTCFullYear()) : MONTHS[d.getUTCMonth()]);

chart('weeks', 'weeks', 'Distance covered in each of the last 52 weeks, against the 10 km quest', 'Nothing recorded yet.', (el, made, rows) => {
  const W = el.clientWidth, H = el.clientHeight, m = {t: 16, r: 2, b: em(24), l: em(28)};
  const quest = rows[0].quest_km, svg = d3.select(made.svg);
  const y = d3.scaleLinear([0, Math.max(quest * 1.6, d3.max(rows, (r) => r.km) * 1.06)], [H - m.b, m.t]);
  const step = (W - m.l - m.r) / rows.length, bar = Math.min(24, Math.max(2, step - 2));
  const x = (i) => m.l + step * i + (step - bar) / 2;
  const ticks = y.ticks(4).filter((t) => t > 0 && Number.isInteger(t) && t !== quest);
  svg.selectAll('.grid').data(ticks).join('line').attr('class', 'grid').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y).attr('y2', y);
  svg.selectAll('.ty').data([0, ...ticks]).join('text').attr('x', m.l - 8).attr('y', (d) => y(d) + 4).attr('text-anchor', 'end').text((d) => d);
  let lastX = -99;
  rows.forEach((r, i) => {
    const d = utc(r.week), at = i ? x(i) + bar / 2 : m.l;
    if (d.getUTCDate() > 7 || at - lastX < em(i > 5 ? 44 : 50) || at > W - em(14)) return;
    lastX = at;
    svg.append('text').attr('x', at).attr('y', H - 6).attr('text-anchor', i ? 'middle' : 'start').text(monthLabel(d));
  });
  const bars = svg.selectAll('.bar').data(rows).join('path').attr('class', (r) => 'bar' + (r.cleared ? ' is-cleared' : ''))
    .attr('d', (r, i) => {
      const h = y(0) - y(r.km);
      if (h <= 0) return null;
      const c = Math.min(4, bar / 2, h);
      return `M${x(i)},${y(0)}v${-(h - c)}q0,${-c} ${c},${-c}h${bar - 2 * c}q${c},0 ${c},${c}v${h - c}z`;
    });
  svg.append('line').attr('class', 'base').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(0)).attr('y2', y(0));
  svg.append('line').attr('class', 'ref').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(quest)).attr('y2', y(quest));
  svg.append('text').attr('class', 'lab').attr('x', m.l + 2).attr('y', y(quest) - 8).text('Quest, ' + quest + ' km');
  made.off = () => { bars.classed('is-on', false); made.tip.hidden = true; };
  made.at = (px, py) => {
    const i = Math.max(0, Math.min(rows.length - 1, Math.floor((px - m.l) / step))), r = rows[i];
    bars.classed('is-on', (d) => d === r);
    const end = new Date(+utc(r.week) + 6 * 864e5).toISOString().slice(0, 10);
    const names = r.names ? r.names.split('\n') : [];
    tipAt(el, made.tip, x(i) + bar / 2, Math.min(py, y(r.km)), [
      ['b', FMT.km2(r.km) + ' km'], ['', date(r.week, false) + ' to ' + date(end)],
      ['t', r.cleared ? 'Quest cleared' : i === rows.length - 1 ? 'Quest still open' : r.km ? 'Quest not cleared' : 'Nothing recorded on foot'],
      ...names.slice(0, 4).map((n) => ['', n]), names.length > 4 && ['', 'and ' + (names.length - 4) + ' more']]);
  };
});

chart('pace', 'pace', 'Pace of each run of 3 km or more over the last 24 months, with the median of ten runs', 'No run of 3 km or more in the last 24 months.', (el, made, rows) => {
  const W = el.clientWidth, H = el.clientHeight, svg = d3.select(made.svg), m = {t: 14, r: em(44), b: em(24), l: em(40)};
  const clock = (s) => Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0');
  const [fast, slow] = d3.extent(rows, (r) => r.pace_s);
  const y = d3.scaleLinear([slow + 10, fast - 12], [H - m.b, m.t]);
  const from = utc(rows[0].day), to = new Date();
  const x = d3.scaleUtc([from, to], [m.l + 6, W - m.r]);
  const step = (slow - fast) / 30 > 7 ? 60 : 30;
  const ticks = d3.range(Math.ceil((fast - 12) / step) * step, slow + 10, step);
  svg.selectAll('.grid').data(ticks).join('line').attr('class', 'grid').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y).attr('y2', y);
  svg.selectAll('.ty').data(ticks).join('text').attr('x', m.l - 8).attr('y', (d) => y(d) + 4).attr('text-anchor', 'end').text(clock);
  svg.selectAll('.tx').data(months(from, to, W - m.l - m.r)).join('text').attr('x', x).attr('y', H - 6).attr('text-anchor', 'middle').text(monthLabel);
  const dots = svg.selectAll('.dot').data(rows).join('circle').attr('class', 'dot').attr('r', 5).attr('cx', (r) => x(utc(r.day))).attr('cy', (r) => y(r.pace_s));
  const line = rows.filter((r) => r.median_s);
  svg.append('path').attr('class', 'line').attr('d', d3.line((r) => x(utc(r.day)), (r) => y(r.median_s))(line));
  const last = line[line.length - 1];
  if (last) svg.append('text').attr('class', 'big').attr('x', W - m.r + 6).attr('y', y(last.median_s) + 5).text(last.median);
  made.off = () => { dots.classed('is-on', false); made.tip.hidden = true; };
  made.at = (px, py) => {
    const r = d3.least(rows, (k) => Math.hypot(x(utc(k.day)) - px, (y(k.pace_s) - py) * .5));
    dots.classed('is-on', (d) => d === r);
    tipAt(el, made.tip, x(utc(r.day)), y(r.pace_s), [['b', r.pace + ' /km'], ['t', r.name], ['', FMT.km2(r.km) + ' km, ' + date(r.day)],
      r.median && ['', 'Median of 10 runs: ' + r.median]]);
  };
});

chart('climb', 'runs', 'Your level after every run or walk, from the first to today', 'Your first run or walk starts this line.', (el, made, rows) => {
  const W = el.clientWidth, H = el.clientHeight, svg = d3.select(made.svg), m = {t: em(26), r: 14, b: em(24), l: em(28)};
  const now = new Date(), from = utc(rows[0].day), last = rows[rows.length - 1];
  const x = d3.scaleUtc([from, now], [m.l, W - m.r]), y = d3.scaleLinear([1, Math.max(5, last.level * 1.04)], [H - m.b, m.t]);
  const ticks = y.ticks(5).filter((t) => t > 1 && Number.isInteger(t));
  svg.selectAll('.grid').data(ticks).join('line').attr('class', 'grid').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y).attr('y2', y);
  svg.selectAll('.ty').data([1, ...ticks]).join('text').attr('x', m.l - 8).attr('y', (d) => y(d) + 4).attr('text-anchor', 'end').text((d) => d);
  svg.selectAll('.tx').data(months(from, now, W - m.l - m.r)).join('text').attr('x', x).attr('y', H - 6).attr('text-anchor', 'middle').text(monthLabel);
  const steps = [{day: from, level: 1}, ...rows.map((r) => ({day: utc(r.day), level: r.level})), {day: now, level: last.level}];
  svg.append('path').attr('class', 'area').attr('d', d3.area((d) => x(d.day), y(1), (d) => y(d.level)).curve(d3.curveStepAfter)(steps));
  svg.append('line').attr('class', 'base').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(1)).attr('y2', y(1));
  svg.append('path').attr('class', 'line').attr('d', d3.line((d) => x(d.day), (d) => y(d.level)).curve(d3.curveStepAfter)(steps));
  svg.append('text').attr('class', 'big').attr('x', W - m.r).attr('y', y(last.level) - 10).attr('text-anchor', 'end').text('Level ' + last.level);
  const gap = dash.data('climb').data?.[0];
  if (gap?.longest_break_days >= 180) {
    const a = x(utc(gap.break_from)), b = x(utc(gap.break_to)), top = y(1) - (y(1) - m.t) * .3;
    const text = svg.append('text').attr('class', 'lab').attr('x', (a + b) / 2).attr('y', top - 8).attr('text-anchor', 'middle')
      .text(FMT.int(gap.longest_break_days) + ' days without a run');
    if (text.node().getComputedTextLength() > b - a) text.text(FMT.int(gap.longest_break_days) + ' days off');
    svg.append('path').attr('class', 'cross').attr('fill', 'none').attr('d', `M${a},${top + 6}V${top}H${b}V${top + 6}`);
  }
  const cross = svg.append('line').attr('class', 'cross').attr('y1', m.t).attr('y2', y(1)).attr('visibility', 'hidden');
  const pin = svg.append('circle').attr('class', 'pin').attr('r', 5).attr('visibility', 'hidden');
  made.off = () => { cross.attr('visibility', 'hidden'); pin.attr('visibility', 'hidden'); made.tip.hidden = true; };
  made.at = (px) => {
    const r = d3.least(rows, (k) => Math.abs(x(utc(k.day)) - px)), cx = x(utc(r.day)), cy = y(r.level);
    cross.attr('x1', cx).attr('x2', cx).attr('visibility', null);
    pin.attr('cx', cx).attr('cy', cy).attr('visibility', null);
    tipAt(el, made.tip, cx, cy, [['b', 'Level ' + r.level], ['t', r.name], ['', FMT.km2(r.km) + ' km, ' + date(r.day)], ['', FMT.km2(r.total_km) + ' km in total']]);
  };
});

/* ---------- Rank ladder ---------- */

chart('track', 'ranks', 'Where your best times sit on the ladder from E to S', '—', (el, made, rows) => {
  const row = rows.find((r) => r.key === el.dataset.key);
  if (!row) return;
  const W = el.clientWidth, svg = d3.select(made.svg), letters = ['E', 'D', 'C', 'B', 'A', 'S'];
  const gap = 3, cell = (W - gap * 5) / 6, top = 12, high = 10;
  const at = (p) => { const i = Math.min(5, Math.floor(p)); return i * (cell + gap) + (p - i) * cell; };
  letters.forEach((letter, i) => {
    const x0 = i * (cell + gap), full = row.place == null ? 0 : Math.max(0, Math.min(1, row.place - i));
    svg.append('rect').attr('class', 'slot').attr('x', x0).attr('y', top).attr('width', cell).attr('height', high);
    if (full > 0) svg.append('rect').attr('class', 'fill').attr('x', x0).attr('y', top).attr('width', cell * full).attr('height', high);
    svg.append('text').attr('class', letter === row.rank ? 'held' : '').attr('x', x0 + cell / 2).attr('y', 22 + em(21)).attr('text-anchor', 'middle').text(letter);
  });
  const marks = [
    row.third_place != null && {kind: 'old', p: row.third_place, time: row.third, what: 'Third best'},
    row.second_place != null && {kind: 'old', p: row.second_place, time: row.second, what: 'Second best'},
    row.place != null && {kind: 'best', p: row.place, time: row.best, what: 'Best, ' + date(row.day)}
  ].filter(Boolean);
  const y = top + high / 2, gem = (s) => `M0,${-s}L${s},0L0,${s}L${-s},0Z`;
  svg.selectAll('.gem').data(marks).join('path').attr('class', (d) => 'gem is-' + d.kind)
    .attr('transform', (d) => `translate(${at(d.p)},${y})`).attr('d', (d) => gem(d.kind === 'best' ? 9 : 6.5));
  made.off = () => { made.tip.hidden = true; };
  made.at = (px) => {
    const d = d3.least(marks, (k) => Math.abs(at(k.p) - px) - (k.kind === 'best' ? 2 : 0));
    if (!d) return;
    tipAt(el, made.tip, at(d.p), y - 4, [['b', d.time], ['', d.what], row.next_time && ['', row.next_rank + '-rank starts under ' + row.next_time]]);
  };
});

/* ---------- Main quest ---------- */

dash.draw('saga', (list) => {
  const got = dash.data('saga');
  list.classList.toggle('is-loading', got.status === 'loading');
  if (got.status === 'error') { list.replaceChildren(make('li', 'sl-none', FAILED)); return; }
  if (got.status !== 'ok') { list.replaceChildren(); return; }
  list.replaceChildren(...got.data.slice(0, 7).map((d) => {
    const li = make('li', 'is-' + d.state);
    li.append(make('span', 'gem'), make('span', 'dayno', 'Day ' + d.day_no));
    if (d.state === 'done') li.append(make('span', 'far', FMT.km2(d.km) + ' km'), make('span', 'when', date(d.day)));
    else li.append(make('span', 'far', d.state === 'next' ? 'Not started' : 'No run with this name'));
    return li;
  }));
});

/* ---------- Shadow army ---------- */

// The pictures in shadows/ share one size, counted in these units. The feet stand in the middle, at "foot" (see art/make.py).
const PICTURE = {w: 460, h: 858, foot: 852, tall: 826};
const LEADS = ['normal', 'elite', 'knight', 'elite_knight', 'marshal', 'general', 'grand_marshal', 'igris']; // who stands in front of whom in the same row
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const rise = (el) => {
  el.classList.remove('is-waiting', 'is-rising');
  void el.offsetWidth;
  el.classList.add('is-rising');
};

dash.draw('army', {
  mount(el) {
    const svg = d3.select(el).append('svg').attr('role', 'img').attr('aria-label', 'One shadow in armour for every personal record, grouped by year').node();
    const msg = el.appendChild(make('p', 'sl-msg')), tip = el.appendChild(make('div', 'sl-tip'));
    msg.hidden = tip.hidden = true;
    const made = {svg, msg, tip};
    const at = (e, tap) => { const b = el.getBoundingClientRect(); made.at?.(e.clientX - b.left, e.clientY - b.top, tap); };
    // A mouse shows a run as it passes. A finger has to tap, because most of the time it only scrolls by.
    el.onpointermove = (e) => { if (e.pointerType === 'mouse') at(e); };
    el.onclick = (e) => { if (e.pointerType !== 'mouse') at(e, true); };
    el.onpointerleave = (e) => { if (e.pointerType === 'mouse') made.off?.(); };
    document.addEventListener('pointerdown', (e) => { if (!el.contains(e.target)) made.off?.(); });
    // They rise once, the first time the window scrolls into view. An army can be taller than the screen, so
    // what counts is how far it has come up, not how much of it shows.
    let seen = null;
    if (!calm.matches && 'IntersectionObserver' in window) {
      el.classList.add('is-waiting');
      seen = new IntersectionObserver((got) => {
        if (!got.some((g) => g.isIntersecting) || !svg.firstChild) return;
        seen.disconnect();
        rise(el);
      }, {rootMargin: '0px 0px -15% 0px'});
      made.watch = () => { if (el.classList.contains('is-waiting')) { seen.unobserve(el); seen.observe(el); } };
    }
    return made;
  },
  update(el, made) {
    const got = dash.data('shadows'), all = got.status === 'ok' ? got.data : [];
    el.classList.toggle('is-loading', got.status === 'loading');
    made.off?.();
    made.at = made.off = null;
    made.svg.replaceChildren();
    made.msg.hidden = got.status === 'loading' || all.length > 0;
    made.msg.textContent = say(el, got.status, 'No personal records yet.');
    if (!all.length) return;

    const W = el.clientWidth, head = em(28), between = 28, label = em(66), newest = all[all.length - 1].run_id;
    const groups = d3.groups(all, (s) => s.year).map(([year, men]) => ({year, men}));
    // Years stand side by side when there is room for shadows at least 24 px wide, no more than four deep. Else one under another.
    const abreast = (g, deep, size) => Math.max(Math.ceil(g.men.length / deep), Math.min(g.men.length, Math.floor(label / size)));
    const across = (deep, size) => d3.sum(groups, (g) => Math.max(label, abreast(g, deep, size) * size)) + between * (groups.length - 1);
    let deep = 1, cw = 0;
    for (; deep <= 4; deep++) {
      cw = 34;
      while (cw >= 24 && across(deep, cw) > W) cw -= .25;
      if (cw >= 24) break;
    }
    const inRow = deep <= 4, perLine = Math.max(1, Math.floor(W / 25));
    if (!inRow) cw = W / perLine;
    const k = cw / 300, tall = PICTURE.tall * k, step = cw * 1.5;
    for (const g of groups) {
      g.cols = inRow ? abreast(g, deep, cw) : perLine;
      g.rows = Math.ceil(g.men.length / g.cols);
    }
    const most = d3.max(groups, (g) => g.rows), men = [];
    let x = 0, y = 0;
    for (const g of groups) {
      g.x = x; g.w = inRow ? Math.max(g.cols * cw, label) : W;
      g.ground = inRow ? tall + (most - 1) * step : y + head + tall + (g.rows - 1) * step;
      g.label = inRow ? g.ground + em(23) : y + em(14);
      // The front row is always full. Places left over are in the row at the back.
      const free = g.cols * g.rows - g.men.length;
      g.men.forEach((man, i) => {
        const place = i < g.cols - free ? i : i + free, back = g.rows - 1 - Math.floor(place / g.cols);
        men.push({...man, x: x + (place % g.cols + .5) * cw, foot: g.ground - back * step, back, i: men.length});
      });
      if (inRow) x += g.w + between; else y = g.ground + 18;
    }

    const svg = d3.select(made.svg).attr('height', d3.max(groups, (g) => Math.max(g.ground, g.label)) + 6);
    const heads = svg.selectAll('.year').data(groups).join('text').attr('x', (g) => g.x).attr('y', (g) => g.label);
    heads.append('tspan').text((g) => g.year);
    heads.append('tspan').attr('class', 'n').attr('dx', 6).text((g) => FMT.int(g.men.length));
    svg.selectAll('.ground').data(groups).join('line').attr('class', 'ground').attr('x1', (g) => g.x).attr('x2', (g) => g.x + g.w).attr('y1', (g) => g.ground + 1).attr('y2', (g) => g.ground + 1);
    // From the back row to the front, each on its own dark outline, so that nobody shines through the one in front.
    const spread = Math.min(12, 1600 / men.length);
    const one = svg.selectAll('.at').data(d3.sort(men, (m) => -m.back, (m) => LEADS.indexOf(m.kind))).join('g').attr('class', 'at').attr('transform', (m) => `translate(${m.x},${m.foot})`)
      .append('g').attr('class', (m) => 'shadow' + (m.run_id === newest ? ' is-new' : '')).style('--i', (m) => Math.round(m.i * spread));
    const picture = (cls, end) => one.append('image').attr('class', cls).attr('href', (m) => `shadows/${m.kind}${end}.webp`)
      .attr('x', -PICTURE.w / 2 * k).attr('y', -PICTURE.foot * k).attr('width', PICTURE.w * k).attr('height', PICTURE.h * k);
    picture('dark', '-back');
    picture('man', '').attr('opacity', (m) => (m.run_id === newest ? 1 : 1 / (1 + .16 * m.back)));

    let lit = null;
    const light = (id) => { lit = id; svg.classed('has-on', id != null); one.classed('is-on', (m) => m.run_id === id); };
    made.off = () => { light(null); made.tip.hidden = true; };
    made.at = (px, py, tap) => {
      // What shows of a shadow: all of it in the front row, head and shoulders in the rows behind.
      const far = (m) => { const top = m.foot - tall * .92; return Math.hypot(m.x - px, Math.max(top - py, py - (m.back ? top + step : m.foot), 0)); };
      const m = d3.least(men, far);
      if (far(m) > 30 || (tap && m.run_id === lit)) { made.off(); return; }
      if (m.run_id !== lit) light(m.run_id);
      tipAt(el, made.tip, m.x, m.foot - tall * .85, [['b', FMT.int(m.records) + (m.records === 1 ? ' shadow' : ' shadows')], ['t', m.name], ['', FMT.km2(m.km) + ' km, ' + date(m.day)],
        ...(men.some((o) => o.run_id === m.run_id && o.kind === 'igris') ? [['', 'Igris rose from this run']] : [])]);
    };
    made.watch?.();
  }
});
$$('[data-arise]').forEach((b) => b.addEventListener('click', () => { phone.buzz(); $$('.sl-army').forEach(rise); }));

/* ---------- Dungeon log ---------- */

const log = {gate: '', sort: 'day', all: false}, FIRST = 10;

dash.draw('log', (body) => {
  const got = dash.data('runs');
  const line = (cls, text) => { const tr = make('tr'), td = make('td', cls, text); td.colSpan = 8; tr.append(td); return tr; };
  if (got.status !== 'ok') {
    $$('[data-more], [data-log-none]').forEach((el) => { el.hidden = true; });
    body.replaceChildren(...(got.status === 'loading' ? Array.from({length: 6}, () => line('is-loading', '—')) : [line('sl-none', got.status === 'error' ? FAILED : '—')]));
    return;
  }
  const rows = got.data.filter((r) => !log.gate || r.gate === log.gate);
  const by = log.sort, up = by === 'pace_s';
  if (by === 'day') rows.reverse();
  else rows.sort((a, b) => (a[by] == null) - (b[by] == null) || (up ? a[by] - b[by] : b[by] - a[by]));
  const shown = log.all ? rows : rows.slice(0, FIRST);
  $$('[data-log-none]').forEach((el) => { el.hidden = rows.length > 0; });
  $$('[data-more]').forEach((el) => { el.hidden = rows.length <= FIRST; });
  $$('[data-more-label]').forEach((el) => { el.hidden = (el.dataset.moreLabel === 'few') !== log.all; });
  body.replaceChildren(...shown.map((r) => {
    const tr = make('tr');
    const td = (cls, text, unit, before) => {
      const box = make('td', cls);
      if (before && text != null) box.append(make('small', '', before + ' '));
      box.append(text == null ? '—' : text);
      if (unit && text != null) box.append(make('small', '', ' ' + unit));
      return box;
    };
    const gate = make('td', 'gate'), name = make('td', 'name');
    gate.append(make('span', 'sl-badge g-' + r.gate, r.gate));
    if (/^\d+$/.test(r.id)) {
      const a = make('a', 'run', r.name);
      a.href = 'https://www.strava.com/activities/' + r.id;
      name.append(a);
    } else name.append(make('span', 'run', r.name));
    if (r.race) name.append(make('span', 'sl-tag boss', 'Boss'));
    if (r.level_up) name.append(make('span', 'sl-tag up', r.level_up));
    tr.append(gate, name, td('when', date(r.day)), td('n km', FMT.km2(r.km), 'km'), td('n pace', r.pace, '/km'), td('n time', r.time),
      td('n effort', r.effort == null ? null : FMT.int(r.effort), null, 'Effort'), td('n records' + (r.records ? '' : ' is-zero'), FMT.int(r.records), r.records === 1 ? 'record' : 'records'));
    return tr;
  }));
});
$$('[data-gate]').forEach((b) => b.addEventListener('click', () => {
  log.gate = b.dataset.gate;
  log.all = false;
  $$('[data-gate]').forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
  dash.draw('log');
}));
$$('[data-sort]').forEach((s) => s.addEventListener('change', () => {
  log.sort = s.value;
  $$('.sl-log').forEach((t) => t.classList.toggle('by-effort', s.value === 'effort'));
  dash.draw('log');
}));
$$('[data-more]').forEach((b) => b.addEventListener('click', () => { log.all = !log.all; dash.draw('log'); }));

/* ---------- Inventory and rules ---------- */

dash.draw('shoes', (list) => {
  const got = dash.data('shoes');
  list.classList.toggle('is-loading', got.status === 'loading');
  if (got.status !== 'ok' || !got.data.length) {
    list.replaceChildren(...(got.status === 'error' ? [make('li', 'sl-none', FAILED)] : got.status === 'ok' ? [make('li', 'sl-none', dash.data('gear').shared === false ? 'Strava did not share your shoes. Connect again in Settings and leave every box ticked.' : 'No shoes on Strava yet.')] : []));
    return;
  }
  list.replaceChildren(...got.data.map((s) => {
    const li = make('li'), about = make('div'), km = make('p', 'km', FMT.km1(s.km));
    about.append(make('p', 'nm', s.name));
    if (s.nickname) about.append(make('p', 'nick', s.nickname));
    if (s.equipped) about.append(make('p', 'eq', 'Equipped'));
    km.append(make('small', '', ' km'));
    li.append(about, km);
    return li;
  }));
});

const rules = (name, id, cells) => dash.draw(name, (body) => {
  const got = dash.data(id);
  body.replaceChildren(...(got.status === 'ok' ? got.data : []).map((r) => {
    const tr = make('tr');
    tr.append(...cells.map((c) => make('td', '', r[c])));
    return tr;
  }));
});
rules('gate-rules', 'gates', ['rank', 'from_km', 'cleared']);
dash.draw('rank-rules', (body) => {
  const got = dash.data('ranks');
  body.replaceChildren(...(got.status === 'ok' ? ['D', 'C', 'B', 'A', 'S'] : []).map((rank) => {
    const tr = make('tr');
    tr.append(make('td', '', rank), ...got.data.map((r) => make('td', '', r[rank.toLowerCase()])));
    return tr;
  }));
});
