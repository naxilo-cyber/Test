/* Three years of made-up runs in the shape of Strava's API v3, always ending near today. */

const seeded = (n) => () => { n = (n * 1664525 + 1013904223) % 4294967296; return n / 4294967296; };
const LENGTHS = [['400m', 400], ['1K', 1000], ['1 mile', 1609], ['5K', 5000], ['10K', 10000], ['Half-Marathon', 21097]];

module.exports = (count = 110, now = new Date()) => {
  const rand = seeded(7), between = (a, b) => a + (b - a) * rand();
  const activities = [], efforts = {};
  let day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const bests = {};
  for (let i = 0; i < count; i++) {
    day -= Math.round(i % 9 === 8 ? between(20, 45) : between(1, 9)) * 864e5;
    const walk = i % 23 === 11, long = i % 8 === 5, race = i % 31 === 6;
    const metres = Math.round((race ? (i % 2 ? 21240 : 10080) : walk ? between(2000, 6000) : long ? between(10000, 16000) : between(1900, 8200)) * 10) / 10;
    const pace = walk ? between(700, 820) : (race ? 335 : between(355, 460)) + i * .25, moving = Math.round(metres / 1000 * pace);
    const hour = rand() < .65 ? 19 + Math.floor(rand() * 4) : 5 + Math.floor(rand() * 3);
    const local = new Date(day + hour * 36e5 + Math.floor(rand() * 60) * 6e4);
    const id = 17000000000 - i * 91000123, shoe = i < 45 ? 'g20000001' : i < 80 ? 'g20000002' : null;
    const name = race ? (metres > 20000 ? 'Harbour Half' : 'City 10K') : walk ? 'Evening Walk' : i % 7 === 0 && i < 60 ? 'Solo Levelling Day ' + (8 - i / 7) : hour < 12 ? 'Morning Run' : 'Night Run';
    activities.push({
      resource_state: 2, athlete: {id: 1, resource_state: 1}, name, distance: metres, moving_time: moving, elapsed_time: moving + Math.round(between(0, 90)),
      total_elevation_gain: Math.round(between(2, 30)), type: walk ? 'Walk' : 'Run', sport_type: walk ? 'Walk' : 'Run', workout_type: race ? 1 : long ? 2 : 0, id,
      start_date: new Date(+local - 18e6).toISOString().slice(0, 19) + 'Z', start_date_local: local.toISOString().slice(0, 19) + 'Z', timezone: '(GMT+05:00) Etc/GMT-5', utc_offset: 18000,
      achievement_count: 0, kudos_count: 3, comment_count: 0, athlete_count: 1, photo_count: 0, map: {id: 'a' + id, summary_polyline: '', resource_state: 2},
      id_str: String(id), device_name: walk ? 'Strava App' : 'Garmin Forerunner 265', trainer: false, commute: false, manual: false, private: false, flagged: false, gear_id: shoe, average_speed: Math.round(metres / moving * 1000) / 1000, max_speed: 5.1,
      average_cadence: walk ? 55 : Math.round(between(74, 86) * 10) / 10, has_heartrate: i % 5 !== 4, pr_count: 0, total_photo_count: 0, has_kudoed: false,
      ...(i % 5 !== 4 ? {average_heartrate: 152, max_heartrate: 178, suffer_score: Math.round(moving / 60 * between(.8, 2.2))} : {})
    });
  }
  // Oldest first, so that a time becomes a record only when it beats what came before.
  for (const a of [...activities].reverse()) {
    if (a.sport_type !== 'Run') continue;
    efforts[a.id] = LENGTHS.filter(([, m]) => m <= a.distance).map(([name, m], k) => {
      const t = Math.round(m / a.average_speed * between(.93, .99)), pr = !bests[name] || t < bests[name];
      if (pr) { bests[name] = t; a.pr_count++; a.achievement_count++; }
      return {id: a.id + k, resource_state: 2, name, activity: {id: a.id, resource_state: 1}, elapsed_time: t, moving_time: t, start_date: a.start_date, start_date_local: a.start_date_local, distance: m, pr_rank: pr ? 1 : null, achievements: []};
    });
  }
  const pair = (id, brand, model, km, nickname) => [id, {id, primary: false, name: brand + ' ' + model, nickname, resource_state: 3, retired: false, distance: km * 1000, converted_distance: km, brand_name: brand, model_name: model, description: ''}];
  const gear = Object.fromEntries([pair('g20000001', 'Brisk', 'Glide 4', 251.3, 'Blue pair'), pair('g20000002', 'Brisk', 'Tempo 2', 402.8, null)]);
  const athlete = {id: 1, username: null, resource_state: 3, firstname: 'Robin', lastname: 'Tester', city: null, country: null, sex: null, premium: true, summit: true,
    shoes: Object.values(gear).map(({brand_name, model_name, description, ...s}) => ({...s, resource_state: 2})), bikes: []};
  return {athlete, gear, activities, efforts};
};
