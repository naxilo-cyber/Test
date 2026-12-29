/* The rules that turn Strava rows into levels, gates and ranks.
   Every calculation holds its own rule numbers, so they can be read and changed in one place.
   Tables that come from Strava: activities, efforts, gear, profile (see strava.js). */

dash.calc('gates', {
  inputs: ['activities'],
  title: 'Gate ranks by distance',
  description: 'How far a run or walk has to be for each gate rank, and how many you have cleared.',
  fn: (activities) => {
    const floors = [['S', 21], ['A', 15], ['B', 10], ['C', 5], ['D', 3], ['E', 0]];
    const onFoot = ['Run', 'TrailRun', 'VirtualRun', 'Walk', 'Hike'];
    const km = activities.filter((a) => onFoot.includes(a.sport)).map((a) => a.distance_m / 1000);
    return floors.map(([rank, from_km], i) => ({
      rank, from_km,
      cleared: km.filter((d) => d >= from_km && (i === 0 || d < floors[i - 1][1])).length
    }));
  }
});

dash.calc('runs', {
  inputs: ['activities', 'gates'],
  title: 'Runs and walks, oldest first',
  description: 'Each run or walk with its gate rank and the level it took you to. Every 10 km on foot is one level.',
  fn: (activities, gates) => {
    const metresPerLevel = 10000;
    const onFoot = ['Run', 'TrailRun', 'VirtualRun', 'Walk', 'Hike'];
    const two = (n) => String(n).padStart(2, '0');
    const clock = (s) => {
      const r = Math.round(s), h = Math.floor(r / 3600), m = Math.floor(r / 60) % 60;
      return (h ? h + ':' + two(m) : m) + ':' + two(r % 60);
    };
    const monday = (day) => {
      const d = new Date(day + 'T00:00:00Z');
      d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
      return d.toISOString().slice(0, 10);
    };
    let metres = 0, level = 1;
    return activities
      .filter((a) => onFoot.includes(a.sport))
      .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
      .map((a) => {
        const before = level, race = !!a.race;
        metres += a.distance_m;
        level = 1 + Math.floor(metres / metresPerLevel);
        const pace_s = a.speed_ms > 0 ? 1000 / a.speed_ms : null;
        const time_s = race ? a.elapsed_s : a.moving_s;
        return {
          id: a.id, name: a.name, sport: a.sport, day: a.start.slice(0, 10), hour: Number(a.start.slice(11, 13)),
          week: monday(a.start.slice(0, 10)),
          km: Math.floor(a.distance_m / 10) / 100, metres: a.distance_m,
          gate: gates.find((g) => a.distance_m / 1000 >= g.from_km)?.rank ?? 'E',
          pace_s, pace: pace_s ? clock(pace_s) : null, time_s, time: time_s ? clock(time_s) : null,
          effort: a.effort, records: a.records, cadence: a.cadence, moving_s: a.moving_s, race: race ? 'Race' : null,
          level, level_up: level > before ? 'Level ' + level : null, levels_gained: level - before,
          total_km: Math.round(metres / 10) / 100,
          into_level_km: Math.round((metres % metresPerLevel) / 10) / 100,
          to_next_km: Math.round((metresPerLevel - metres % metresPerLevel) / 10) / 100, shoe_id: a.shoe_id
        };
      });
  }
});

dash.calc('status', {
  inputs: ['runs'],
  title: 'Status window',
  description: 'Your level and the numbers behind each stat, as of today. The job is Assassin, from level 40 Necromancer and from level 100 Shadow Monarch. The title comes from your longest run: Wolf Slayer from 10 km, One Who Overcame Adversity from a half marathon, Demon Hunter from a marathon.',
  fn: (runs) => {
    if (!runs.length) return [];
    const now = new Date(), today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 864e5;
    const age = (r) => today - Date.parse(r.day + 'T00:00:00Z') / 864e5;
    const between = (from, to) => runs.filter((r) => age(r) >= from && age(r) < to);
    const sum = (list, key) => list.reduce((t, r) => t + (r[key] || 0), 0);
    const median = (list) => {
      const v = list.filter((n) => n > 0).sort((a, b) => a - b), m = v.length >> 1;
      return v.length ? (v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2) : null;
    };
    const one = (n) => Math.round(n * 10) / 10;
    const last = runs[runs.length - 1];
    const up = runs.filter((r) => r.level_up).pop();
    const longest = runs.reduce((a, b) => (b.km > a.km ? b : a));
    const cadence = median(between(0, 90).filter((r) => /Run/.test(r.sport)).map((r) => r.cadence));
    const cadenceBefore = median(between(90, 180).filter((r) => /Run/.test(r.sport)).map((r) => r.cadence));
    const thisMonday = today - (new Date(today * 864e5).getUTCDay() + 6) % 7;
    const weekNo = (r) => (thisMonday - Date.parse(r.week + 'T00:00:00Z') / 864e5) / 7;
    return [{
      level: last.level, next_level: last.level + 1,
      into_level_km: last.into_level_km, to_next_km: last.to_next_km, level_km: Math.round(last.into_level_km + last.to_next_km),
      total_km: last.total_km, runs: runs.length, since: runs[0].day,
      up_name: up?.name ?? null, up_day: up?.day ?? null, up_km: up?.km ?? null,
      // As in the series: the job change quest comes at level 40.
      job: last.level >= 100 ? 'Shadow Monarch' : last.level >= 40 ? 'Necromancer' : 'Assassin',
      // The three titles the System gives in the series, in the order they are won there. Before the first one there is none.
      title: longest.km >= 42.19 ? 'Demon Hunter' : longest.km >= 21 ? 'One Who Overcame Adversity' : longest.km >= 10 ? 'Wolf Slayer' : 'None',
      longest_km: longest.km, longest_day: longest.day,
      km_28: one(sum(between(0, 28), 'metres') / 1000),
      km_28_change: one(one(sum(between(0, 28), 'metres') / 1000) - one(sum(between(28, 56), 'metres') / 1000)),
      cadence_90: cadence && Math.round(cadence),
      cadence_90_change: cadence && cadenceBefore ? Math.round(cadence) - Math.round(cadenceBefore) : null,
      active_weeks: new Set(runs.filter((r) => weekNo(r) >= 1 && weekNo(r) <= 12).map((r) => r.week)).size, weeks_counted: 12,
      effort_7: sum(between(0, 7), 'effort'),
      effort_usual: Math.round(sum(between(7, 35), 'effort') / 4),
      records: sum(runs, 'records')
    }];
  }
});

dash.calc('weeks', {
  inputs: ['runs'],
  title: 'Distance by week, last 52 weeks',
  description: 'Weeks run Monday to Sunday. A week with 10 km or more clears the weekly quest.',
  fn: (runs) => {
    const quest_km = 10, weeksShown = 52;
    const now = new Date(), today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const monday = today - (new Date(today).getUTCDay() + 6) % 7 * 864e5;
    return Array.from({length: weeksShown}, (_, i) => {
      const week = new Date(monday - (weeksShown - 1 - i) * 7 * 864e5).toISOString().slice(0, 10);
      const mine = runs.filter((r) => r.week === week);
      const metres = mine.reduce((t, r) => t + r.metres, 0);
      return {
        week, km: Math.floor(metres / 10) / 100, runs: mine.length, quest_km, cleared: metres >= quest_km * 1000,
        names: mine.map((r) => r.name + ', ' + r.km.toFixed(2) + ' km').join('\n')
      };
    });
  }
});

dash.calc('quest', {
  inputs: ['weeks', 'status'],
  title: 'Weekly quest',
  description: 'This week so far against the 10 km quest, and how many of the last 52 weeks cleared it.',
  fn: (weeks, status) => {
    const now = weeks[weeks.length - 1];
    return [{
      levels_won: Math.floor(now.quest_km / (status[0]?.level_km || now.quest_km)),
      done_km: now.km, quest_km: now.quest_km, left_km: Math.max(0, Math.round((now.quest_km - now.km) * 100) / 100),
      cleared: now.cleared, weeks_cleared: weeks.filter((w) => w.cleared).length, weeks: weeks.length
    }];
  }
});

dash.calc('devices', {
  inputs: ['activities'],
  title: 'What recorded your activities',
  description: 'Every watch, phone or app that Strava names, the most used first.',
  fn: (activities) => {
    const uses = new Map();
    activities.forEach((a) => a.device && uses.set(a.device, (uses.get(a.device) || 0) + 1));
    const names = [...uses].sort((a, b) => b[1] - a[1]).map(([name]) => name), last = names.pop();
    return last ? [{names: names.length ? names.join(', ') + ' and ' + last : last}] : [];
  }
});

dash.calc('streak', {
  inputs: ['activities'],
  title: 'Weekly streak',
  description: 'Weeks in a row, Monday to Sunday, with any activity on Strava. This week counts once something is recorded in it.',
  fn: (activities) => {
    const day = 864e5, monday = (ms) => ms - (new Date(ms).getUTCDay() + 6) % 7 * day;
    const active = new Set(activities.map((a) => monday(Date.parse(a.start.slice(0, 10) + 'T00:00:00Z'))));
    const now = new Date(), week = monday(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
    const done = active.has(week);
    let weeks = 0;
    for (let w = done ? week : week - 7 * day; active.has(w); w -= 7 * day) weeks++;
    return [{done: done ? 1 : 0, weeks}];
  }
});

dash.calc('best_efforts', {
  inputs: ['efforts'],
  title: 'Best times',
  description: 'The three fastest times at each distance, one for each run.',
  fn: (efforts) => ['mile', '5k', '10k', 'half'].flatMap((type) =>
    efforts.filter((e) => e.type === type).sort((a, b) => a.seconds - b.seconds || (a.day < b.day ? -1 : 1)).slice(0, 3))
});

dash.calc('ranks', {
  inputs: ['best_efforts'],
  title: 'Rank assessment',
  description: 'Your best time at each distance against the times each rank asks for. The times are round numbers chosen for this app, not a Strava or race standard.',
  fn: (best_efforts) => {
    const min = 60, tests = [
      ['mile', [10 * min, 9 * min, 8 * min, 7 * min, 6 * min]],
      ['5k', [35 * min, 30 * min, 25 * min, 22.5 * min, 20 * min]],
      ['10k', [70 * min, 60 * min, 50 * min, 45 * min, 40 * min]],
      ['half', [150 * min, 135 * min, 120 * min, 105 * min, 90 * min]]
    ];
    const letters = ['E', 'D', 'C', 'B', 'A', 'S'];
    const two = (n) => String(n).padStart(2, '0');
    const clock = (s) => {
      const r = Math.round(s), h = Math.floor(r / 3600), m = Math.floor(r / 60) % 60;
      return (h ? h + ':' + two(m) : m) + ':' + two(r % 60);
    };
    // Where a time sits on the ladder: 0 is the bottom of E, 6 is the top of S.
    const place = (s, lines) => {
      if (s == null) return null;
      const edges = [2 * lines[0] - lines[1], ...lines, 2 * lines[4] - lines[3]];
      for (let i = 0; i < 6; i++) if (s > edges[i + 1]) return Math.max(0, i + (edges[i] - s) / (edges[i] - edges[i + 1]));
      return 6;
    };
    const rows = tests.map(([key, lines]) => {
      const tries = best_efforts.filter((e) => e.type === key);
      const best = tries[0]?.seconds ?? null, held = best == null ? null : lines.filter((l) => best <= l).length;
      const next = held == null || held === 5 ? null : lines[held];
      return {
        key, label: {mile: 'mile', '5k': '5K', '10k': '10K', half: 'half marathon'}[key], best_s: best, best: best && clock(best), day: tries[0]?.day ?? null,
        rank: held == null ? null : letters[held], place: place(best, lines),
        next_rank: next && letters[held + 1], next_time: next && clock(next),
        gap_s: next && Math.max(1, Math.ceil(best - next)), gap: next && clock(Math.max(1, Math.ceil(best - next))),
        gap_share: next && (best - next) / next,
        second: tries[1] ? clock(tries[1].seconds) : null, second_place: place(tries[1]?.seconds, lines),
        third: tries[2] ? clock(tries[2].seconds) : null, third_place: place(tries[2]?.seconds, lines),
        d: clock(lines[0]), c: clock(lines[1]), b: clock(lines[2]), a: clock(lines[3]), s: clock(lines[4])
      };
    });
    const top = rows.reduce((t, r) => (r.rank && letters.indexOf(r.rank) > letters.indexOf(t) ? r.rank : t), 'E');
    const near = rows.filter((r) => r.gap_share != null).sort((a, b) => a.gap_share - b.gap_share)[0];
    return rows.map((r) => ({...r, hunter_rank: top, nearest: r === near}));
  }
});

dash.calc('saga', {
  inputs: ['runs'],
  title: 'Solo Levelling runs, day by day',
  description: 'Runs with “Solo Levelling Day” and a number in the name. Skipped numbers and the next day are listed too.',
  fn: (runs) => {
    const days = new Map();
    for (const r of runs) {
      const m = /solo\s*level+ing\D*?day\s*(\d+)/i.exec(r.name || '');
      if (m) days.set(Number(m[1]), r);
    }
    if (!days.size) return [];
    const first = Math.min(...days.keys()), last = Math.max(...days.keys());
    const rows = [{day_no: last + 1, state: 'next', km: null, day: null, pace: null}];
    for (let n = last; n >= first; n--) {
      const r = days.get(n);
      rows.push({day_no: n, state: r ? 'done' : 'skipped', km: r?.km ?? null, day: r?.day ?? null, pace: r?.pace ?? null});
    }
    return rows;
  }
});

dash.calc('saga_now', {
  inputs: ['saga'],
  title: 'Where the main quest stands',
  description: 'The next Solo Levelling day and how long ago the last one was.',
  fn: (saga) => {
    const done = saga.filter((d) => d.state === 'done');
    if (!done.length) return [];
    const now = new Date(), today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    return [{
      next_day: saga[0].day_no, last_day: done[0].day_no,
      days_since: Math.round((today - Date.parse(done[0].day + 'T00:00:00Z')) / 864e5),
      done: done.length, km: Math.round(done.reduce((t, d) => t + d.km, 0) * 100) / 100
    }];
  }
});

dash.calc('pace', {
  inputs: ['runs'],
  title: 'Pace of each run, last 24 months',
  description: 'Runs of 3 km or more, faster than 8:45 a kilometre so that walks stay out. The line is the median of each run and the 9 before it.',
  fn: (runs) => {
    const shortest_km = 3, slowest_s = 525, span = 10;
    const now = new Date(), from = new Date(Date.UTC(now.getFullYear() - 2, now.getMonth(), now.getDate())).toISOString().slice(0, 10);
    const two = (n) => String(n).padStart(2, '0');
    const clock = (s) => Math.floor(Math.round(s) / 60) + ':' + two(Math.round(s) % 60);
    const median = (list) => {
      const v = [...list].sort((a, b) => a - b), m = v.length >> 1;
      return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
    };
    const kept = runs.filter((r) => /Run/.test(r.sport) && r.km >= shortest_km && r.pace_s && r.pace_s < slowest_s && r.day >= from);
    return kept.map((r, i) => {
      const mid = i >= span - 1 ? median(kept.slice(i - span + 1, i + 1).map((k) => k.pace_s)) : null;
      return {id: r.id, name: r.name, day: r.day, km: r.km, pace_s: r.pace_s, pace: r.pace, median_s: mid, median: mid && clock(mid)};
    });
  }
});

dash.calc('pace_shift', {
  inputs: ['pace'],
  title: 'Typical pace, then and now',
  description: 'The median pace of the first 10 and the latest 10 runs in the last 24 months.',
  fn: (pace) => {
    const line = pace.filter((p) => p.median_s);
    if (!line.length) return [];
    const a = line[0], b = line[line.length - 1];
    const s = Math.abs(Math.round(a.median_s) - Math.round(b.median_s));
    return [{from: a.median, to: b.median, runs: pace.length, faster: b.median_s < a.median_s,
      change: Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')}];
  }
});

dash.calc('climb', {
  inputs: ['runs'],
  title: 'Level-ups over time',
  description: 'How many levels you gained in the last 24 months, and your longest break between two runs.',
  fn: (runs) => {
    if (!runs.length) return [];
    const now = new Date(), from = new Date(Date.UTC(now.getFullYear() - 2, now.getMonth(), now.getDate())).toISOString().slice(0, 10);
    let gap = {days: 0, from: null, to: null};
    for (let i = 1; i < runs.length; i++) {
      const days = Math.round((Date.parse(runs[i].day) - Date.parse(runs[i - 1].day)) / 864e5);
      if (days > gap.days) gap = {days, from: runs[i - 1].day, to: runs[i].day};
    }
    return [{
      level_ups: runs.reduce((t, r) => t + r.levels_gained, 0),
      level_ups_24_months: runs.reduce((t, r) => t + (r.day >= from ? r.levels_gained : 0), 0),
      longest_break_days: gap.days, break_from: gap.from, break_to: gap.to
    }];
  }
});

dash.calc('skills', {
  inputs: ['runs'],
  title: 'Passive skills',
  description: 'A skill gains a level each time a run or walk uses it.',
  fn: (runs) => {
    const night_from = 19, night_to = 4, dawn_to = 8, long_km = 10, haste_s = 360, haste_km = 1;
    const days = new Set(runs.map((r) => r.day));
    const dayBefore = (day) => new Date(Date.parse(day + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10);
    const count = (test) => runs.filter(test).length;
    const rows = [
      {skill: 'night', limit: night_from, level: count((r) => r.hour >= night_from || r.hour < night_to)},
      {skill: 'dawn', limit: dawn_to, level: count((r) => r.hour >= night_to && r.hour < dawn_to)},
      {skill: 'long', limit: long_km, level: count((r) => r.km >= long_km)},
      {skill: 'haste', limit: haste_s / 60, level: count((r) => r.km >= haste_km && r.pace_s && r.pace_s < haste_s)},
      {skill: 'wind', limit: null, level: count((r) => days.has(dayBefore(r.day)))}
    ];
    const most = Math.max(1, ...rows.map((r) => r.level));
    return rows.map((r) => ({...r, share: r.level / most}));
  }
});

dash.calc('shadow_ranks', {
  inputs: [],
  title: 'Grades of shadows',
  description: 'How many personal records a run needs before its shadows reach a grade.',
  fn: () => [{elite_from: 2, knight_from: 3, elite_knight_from: 5}]
});

dash.calc('shadows', {
  inputs: ['runs', 'shadow_ranks'],
  title: 'Shadows, oldest first',
  description: 'One shadow for each personal record that Strava counted, in the seven grades of the series. Every record won in a race is a Marshal. On other runs the grade depends on how many records the run brought, and a General leads the largest groups. The one Grand Marshal leads the run with the most records of all. Igris is the first knight of the army.',
  fn: (runs, [{elite_from, knight_from, elite_knight_from}]) => {
    const won = runs.filter((r) => r.records > 0);
    const best = won.reduce((a, r) => (r.records >= elite_knight_from && r.records > (a?.records ?? 0) ? r : a), null);
    const first = won.find((r) => !r.race && r.records >= knight_from);
    const kind = (r, i) => (i === 0 && r === best ? 'grand_marshal' : r === first && i === (r === best ? 1 : 0) ? 'igris' : r.race ? 'marshal'
      : r.records >= elite_knight_from ? (i === 0 ? 'general' : 'elite_knight')
        : r.records >= knight_from ? 'knight' : r.records >= elite_from ? 'elite' : 'normal');
    return won.flatMap((r) => Array.from({length: r.records}, (_, i) => ({
      kind: kind(r, i), year: r.day.slice(0, 4), run_id: r.id, name: r.name, day: r.day, km: r.km, records: r.records
    })));
  }
});

dash.calc('shadow_kinds', {
  inputs: ['shadows'],
  title: 'Shadows of each grade',
  description: 'How many shadows of each grade stand in your army. Igris is counted on his own.',
  fn: (shadows) => ['normal', 'elite', 'knight', 'elite_knight', 'general', 'marshal', 'grand_marshal', 'igris'].map((kind) => ({kind, shadows: shadows.filter((s) => s.kind === kind).length}))
});

dash.calc('igris', {
  inputs: ['shadows'],
  title: 'Igris',
  description: 'The first knight of your army, and the run he rose from.',
  fn: (shadows) => shadows.filter((s) => s.kind === 'igris').map((s) => ({run_id: s.run_id, name: s.name, day: s.day}))
});

dash.calc('newest_shadows', {
  inputs: ['runs'],
  title: 'Newest shadows',
  description: 'The latest run that earned a personal record.',
  fn: (runs) => {
    const r = runs.filter((x) => x.records > 0).pop();
    return r ? [{id: r.id, name: r.name, day: r.day, records: r.records}] : [];
  }
});

dash.calc('shoes', {
  inputs: ['gear', 'runs'],
  title: 'Inventory',
  description: 'Distance on each pair of shoes, as Strava counts it. The equipped pair is the one on your latest run.',
  fn: (gear, runs) => {
    const on = runs.length ? runs[runs.length - 1].shoe_id : null;
    return gear.filter((g) => g.type === 'Shoe' && !g.retired)
      .map((g) => {
        const made = [g.brand, /[a-z0-9]/i.test(g.model || '') ? g.model : null].filter(Boolean).join(' ');
        const name = made || g.name || g.nickname || 'Shoes';
        return {id: g.id, name, nickname: g.nickname && g.nickname !== name ? g.nickname : null, km: Math.round(g.distance_m / 100) / 10, equipped: g.id === on};
      })
      .sort((a, b) => b.equipped - a.equipped || b.km - a.km);
  }
});

dash.calc('untagged', {
  inputs: ['runs'],
  title: 'Runs with no shoes',
  description: 'Runs and walks with no pair of shoes set on Strava.',
  fn: (runs) => [{runs: runs.filter((r) => !r.shoe_id).length}]
});
