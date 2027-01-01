'use strict';

// Who plays what, when, and from which country: /manage's Analytics and the
// Develop page's numbers for each game. One file per UTC day,
// data/analytics/YYYY-MM-DD.json:
//   { hours: [24 x { ccu, sessions, minutes, robux, users: [ids] }],
//     users: { "<userId>": { c: "US", p: "Windows,Android", m: minutes, s: sessions } },
//     games: { "<placeId>": { hours: [24 x { ccu, visits, minutes, robux }], players: { "<userId>": [minutes, visits, last seen in s] }, robux } } }
// and data/analytics/first.json: { "<placeId>": { "<userId>": "YYYY-MM-DD" } },
// the day each player first played a game (new players, retention).
//
// Fed by lib/launcherapi.js: seen() when a signed-in launcher or browser
// asks for something, minute() once a minute with who is in which game;
// and by lib/marketplace.js: spent(). Only the country of an address is
// kept (lib/geoip.js), never the address. Guests count towards players in
// games but have no lasting ID, so not towards users.
// A game's subplaces count for its start place.
// Before 2026-12 there is nothing here: older days have only new accounts
// (from their creation dates) and /manage's own player history.

const fs = require('fs');
const path = require('path');
const core = require('./core');
const accounts = require('./accounts');
const geoip = require('./geoip');
const places = require('./places');

const DIR = path.join(core.rootPath('Webserver', 'node', 'data'), 'analytics');
const VISITS = path.join(DIR, 'visits.json');
const FIRST = path.join(DIR, 'first.json');
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const GONE_MS = 150 * 1000; // away this long: the next minute is a new visit
const KEEP_DAYS = 400;
const RANGES = { '1d': 1, '7d': 7, '30d': 30, '90d': 90 };

const dayOf = (time) => new Date(time).toISOString().slice(0, 10);
const startOf = (day) => Date.parse(`${day}T00:00:00Z`);

const emptyDay = () => ({ hours: Array.from({ length: 24 }, () => ({ ccu: 0, sessions: 0, minutes: 0, robux: 0, users: [] })), users: {}, games: {} });
const emptyGame = () => ({ hours: Array.from({ length: 24 }, () => ({ ccu: 0, visits: 0, minutes: 0, robux: 0, users: [] })), players: {}, robux: 0 });

// --- today, in memory ---------------------------------------------------------------------

let today = null; // { day, data, dirty }
let first = null;
let firstDirty = false;
const playing = new Map(); // "userId placeId" -> last minute seen
const older = new Map(); // day -> data, for days that no longer change

function readDay(day) {
  const data = core.readJsonFile(path.join(DIR, `${day}.json`));
  const blank = emptyDay();
  if (!data || !Array.isArray(data.hours)) return data ? blank : null;
  return Object.assign(blank, data);
}

function firstPlayed() {
  if (!first) first = core.readJsonFile(FIRST) || {};
  return first;
}

function current() {
  const day = dayOf(Date.now());
  if (today && today.day !== day) {
    flush();
    prune();
    today = null;
  }
  if (!today) today = { day, data: readDay(day) || emptyDay(), dirty: false };
  return today;
}

function flush() {
  if (today && today.dirty) {
    fs.mkdirSync(DIR, { recursive: true });
    if (core.writeFileAtomic(path.join(DIR, `${today.day}.json`), JSON.stringify(today.data))) today.dirty = false;
  }
  if (firstDirty) {
    fs.mkdirSync(DIR, { recursive: true });
    if (core.writeFileAtomic(FIRST, JSON.stringify(first))) firstDirty = false;
  }
}

function prune() {
  const oldest = dayOf(Date.now() - KEEP_DAYS * DAY);
  let names = [];
  try { names = fs.readdirSync(DIR); } catch (error) { return; }
  for (const name of names) if (/^\d{4}-\d\d-\d\d\.json$/.test(name) && name.slice(0, 10) < oldest) fs.rmSync(path.join(DIR, name), { force: true });
}

const day = (name) => {
  if (name === current().day) return today.data;
  if (!older.has(name)) {
    older.set(name, readDay(name));
    if (older.size > 200) older.delete(older.keys().next().value);
  }
  return older.get(name);
};

// --- what happens ----------------------------------------------------------------------------

const hourNow = () => new Date().getUTCHours();

function userEntry(userId) {
  const { data } = current();
  const key = String(userId);
  if (!data.users[key]) data.users[key] = { c: null, p: null, m: 0, s: 0 };
  const hour = data.hours[hourNow()];
  if (!hour.users.includes(Number(userId))) hour.users.push(Number(userId));
  today.dirty = true;
  return data.users[key];
}

function gameEntry(placeId) {
  const { data } = current();
  const id = String(places.universeOf(placeId) || placeId);
  if (!data.games[id]) data.games[id] = emptyGame();
  today.dirty = true;
  return data.games[id];
}

// Our own programs say what they run on; the website passes its visitor's
// browser on (site/lib/account.js). Launchers up to 3.1.0 say nothing: theirs
// is known once they play (playedOn).
function platformOf(ctx) {
  const own = /^(windows|linux|web)\//i.exec(String(ctx.req.headers['x-radon-client'] || ''));
  if (own) return { windows: 'Windows', linux: 'Linux', web: 'Web' }[own[1].toLowerCase()];
  const agent = String(ctx.req.headers['x-visitor-agent'] || ctx.req.headers['user-agent'] || '');
  if (/xbox/i.test(agent)) return 'Xbox';
  if (/android/i.test(agent)) return 'Android';
  if (/iphone|ipad/i.test(agent)) return 'iOS';
  if (/linux/i.test(agent)) return 'Linux';
  if (/mac os/i.test(agent)) return 'Mac';
  return /windows/i.test(agent) ? 'Windows' : null;
}

// A signed-in player's request. The website's own requests come with the
// visitor's address (lib/sitekey.js), so ctx.remote is the player's.
function seen(userId, ctx) {
  if (!(Number(userId) > 0)) return;
  const platform = platformOf(ctx);
  const known = current().data.users[String(userId)];
  if (known && known.c && (!platform || usesPlatform(known, platform)) && today.data.hours[hourNow()].users.includes(Number(userId))) return;
  const entry = userEntry(userId);
  if (!entry.c) entry.c = geoip.lookup(ctx.remote);
  addPlatform(entry, platform);
}

// A game started on this platform ("Windows", "Linux").
function playedOn(userId, platform) {
  if (Number(userId) > 0) addPlatform(userEntry(userId), platform);
}

// Somebody can use more than one: "Windows,Android".
const platformsIn = (entry) => String(entry.p || '').split(',').filter(Boolean);
const usesPlatform = (entry, platform) => platformsIn(entry).includes(platform);
function addPlatform(entry, platform) {
  if (!platform || usesPlatform(entry, platform)) return;
  entry.p = [...platformsIn(entry), platform].join(',');
  today.dirty = true;
}

// online: [{ userId, name, guest, placeId }] in game servers now.
function minute(online) {
  const { data } = current();
  const time = Date.now();
  const hour = data.hours[hourNow()];
  const perGame = new Map();
  const counted = new Set(); // who is in two games at once still plays one minute
  for (const [key, at] of playing) if (time - at > GONE_MS) playing.delete(key);
  for (const player of online) {
    const root = String(places.universeOf(player.placeId) || player.placeId);
    const game = gameEntry(root);
    const gameHour = game.hours[hourNow()];
    const key = `${player.guest ? player.name : player.userId} ${root}`;
    const fresh = !playing.has(key);
    playing.set(key, time);
    perGame.set(root, (perGame.get(root) || 0) + 1);
    hour.minutes++;
    gameHour.minutes++;
    if (fresh) {
      hour.sessions++;
      gameHour.visits++;
    }
    if (player.guest || !(player.userId > 0)) continue;
    const entry = userEntry(player.userId);
    if (!counted.has(player.userId)) entry.m++;
    counted.add(player.userId);
    if (fresh) entry.s++;
    if (!gameHour.users) gameHour.users = [];
    if (!gameHour.users.includes(player.userId)) gameHour.users.push(player.userId);
    const mine = game.players[player.userId] || (game.players[player.userId] = [0, 0]);
    mine[0]++;
    if (fresh) mine[1]++;
    mine[2] = Math.floor(time / 1000);
    const firsts = firstPlayed();
    if (!firsts[root]) firsts[root] = {};
    if (!firsts[root][player.userId]) {
      firsts[root][player.userId] = today.day;
      firstDirty = true;
    }
  }
  if (online.length) {
    hour.ccu = Math.max(hour.ccu, online.length);
    today.dirty = true;
  }
  for (const [root, count] of perGame) {
    const gameHour = data.games[root].hours[hourNow()];
    gameHour.ccu = Math.max(gameHour.ccu, count);
  }
  flush();
}

// Who was last in which game on a day: into last, Map(userId -> [s, placeId]).
function lastOn(name, data, last) {
  for (const [placeId, game] of Object.entries(data.games || {})) {
    for (const [id, mine] of Object.entries(game.players || {})) {
      // Days from before the third number: in the middle of that day.
      const at = mine[2] || (startOf(name) + DAY / 2) / 1000;
      const known = last.get(id);
      if (!known || known[0] < at) last.set(id, [at, placeId]);
    }
  }
}

// The days before today, added up once a day:
// { on: day, first: day, users: Map(userId -> [minutes, days]), last: Map(userId -> [s, placeId]) }
let before = null;
function daysBefore() {
  const name = current().day;
  if (before && before.on === name) return before;
  const users = new Map();
  const last = new Map();
  let names = [];
  try { names = fs.readdirSync(DIR).filter((file) => /^\d{4}-\d\d-\d\d\.json$/.test(file) && file.slice(0, 10) < name).sort(); } catch (error) { /* none yet */ }
  for (const file of names) {
    const past = readDay(file.slice(0, 10));
    if (!past) continue;
    lastOn(file.slice(0, 10), past, last);
    for (const [id, user] of Object.entries(past.users)) {
      if (!(user && user.m > 0)) continue;
      const sum = users.get(id) || [0, 0];
      users.set(id, [sum[0] + user.m, sum[1] + 1]);
    }
  }
  before = { on: name, first: names.length ? names[0].slice(0, 10) : name, users, last };
  return before;
}

// How much an account has played here: { minutes, days } (days with a minute
// in a game), as far back as the files go. Today counts too.
function played(userId) {
  const [minutes, days] = daysBefore().users.get(String(userId)) || [0, 0];
  const now = (current().data.users[String(userId)] || {}).m || 0;
  return { minutes: minutes + now, days: days + (now > 0 ? 1 : 0) };
}

// When everybody last played, for /manage: { since: the first day written
// down, players: Map(userId -> [s, placeId]) }.
function lastPlayed() {
  const { first: since, last } = daysBefore();
  const players = new Map(last);
  lastOn(current().day, current().data, players);
  return { since, players };
}

// Robux spent in a game.
function spent(placeId, amount) {
  if (!(amount > 0)) return;
  current().data.hours[hourNow()].robux += amount;
  if (placeId) {
    const game = gameEntry(placeId);
    game.robux += amount;
    game.hours[hourNow()].robux += amount;
  }
  today.dirty = true;
}

// --- ranges --------------------------------------------------------------------------------------

// { range: "7d" } or { from, to } -> { from, to (ms, whole buckets), bucket, buckets: [ms], previous: [from, to] }
function rangeOf(query) {
  let from;
  let to;
  let bucket = 'day';
  const isDay = (text) => /^\d{4}-\d\d-\d\d$/.test(String(text || '')) && Number.isFinite(startOf(text));
  if (isDay(query.from) && isDay(query.to) && query.from <= query.to) {
    from = startOf(query.from);
    to = Math.min(startOf(query.to), startOf(dayOf(Date.now()))) + DAY;
    from = Math.max(Math.min(from, to - DAY), to - KEEP_DAYS * DAY);
    if (to - from <= 2 * DAY) bucket = 'hour';
  } else {
    const days = Object.hasOwn(RANGES, String(query.range)) ? RANGES[query.range] : 7;
    if (days === 1) {
      to = Math.floor(Date.now() / HOUR) * HOUR + HOUR;
      from = to - DAY;
      bucket = 'hour';
    } else {
      to = startOf(dayOf(Date.now())) + DAY;
      from = to - days * DAY;
    }
  }
  const step = bucket === 'hour' ? HOUR : DAY;
  const buckets = [];
  for (let at = from; at < to; at += step) buckets.push(at);
  return { from, to, bucket, step, buckets, previous: [from - (to - from), from] };
}

// When counting began: numbers from before that day are not known, not 0.
let began = null; // { day, on }: the first day, as found on the day "on"
function countingSince() {
  const { day: name } = current();
  if (!began || began.on !== name) {
    let days = [];
    try { days = fs.readdirSync(DIR).map((file) => (/^(\d{4}-\d\d-\d\d)\.json$/.exec(file) || [])[1]).filter(Boolean).sort(); } catch (error) { /* none yet */ }
    began = { day: days[0] && days[0] < name ? days[0] : name, on: name };
  }
  return startOf(began.day);
}

// compare: whether the time before the range was counted as well, so the
// "...Prev" numbers say something. (New accounts are known from the start.)
const viewRange = (range) => ({ from: new Date(range.from).toISOString(), to: new Date(range.to).toISOString(), bucket: range.bucket, compare: countingSince() <= range.previous[0] });

// The hours from..to that have data: fn(hourData, time, dayData).
function eachHour(from, to, pick, fn) {
  for (let at = startOf(dayOf(from)); at < to; at += DAY) {
    const data = day(dayOf(at));
    const part = data && pick(data);
    if (!part) continue;
    for (let hour = 0; hour < 24; hour++) {
      const time = at + hour * HOUR;
      if (time >= from && time < to) fn(part.hours[hour], time, data);
    }
  }
}

// /manage's 10-minute history (lib/manageapi.js), which goes back further: [{ t, players }].
function oldHistory() {
  const data = core.readJsonFile(path.join(DIR, '..', 'player-history.json'));
  return (data && Array.isArray(data.buckets) ? data.buckets : [])
    .map((bucket) => ({ t: Number(bucket.t), players: Number(bucket.players) || 0 })).filter((bucket) => Number.isFinite(bucket.t));
}

// --- the whole server (/manage) ---------------------------------------------------------------------

function totalsIn(from, to, created) {
  const totals = { newUsers: created.filter((at) => at >= from && at < to).length, activeUsers: 0, sessions: 0, playMinutes: 0, peakCcu: 0, robuxSpent: 0 };
  const active = new Set();
  eachHour(from, to, (data) => data, (hour) => {
    totals.sessions += hour.sessions;
    totals.playMinutes += hour.minutes;
    totals.robuxSpent += hour.robux;
    totals.peakCcu = Math.max(totals.peakCcu, hour.ccu);
    for (const id of hour.users) active.add(id);
  });
  for (const point of oldHistory()) if (point.t >= from && point.t < to) totals.peakCcu = Math.max(totals.peakCcu, point.players);
  totals.activeUsers = active.size;
  return { totals, active };
}

// Of the accounts made in the days that are old enough, the share back on day n.
function accountRetention(list, from, to, n) {
  let size = 0;
  let back = 0;
  for (const account of list) {
    const made = Date.parse(account.createdAt);
    if (!(made >= from && made < to)) continue;
    const then = dayOf(startOf(dayOf(made)) + n * DAY);
    if (then >= current().day) continue; // that day isn't over
    const data = day(then);
    if (!data) continue;
    size++;
    if (data.users[String(account.userId)]) back++;
  }
  return size ? back / size : null;
}

function overview(query) {
  const range = rangeOf(query);
  const list = accounts.list();
  const created = list.map((account) => Date.parse(account.createdAt)).filter(Number.isFinite);
  const now = totalsIn(range.from, range.to, created);
  const before = totalsIn(range.previous[0], range.previous[1], created).totals;
  const totals = { accounts: list.length };
  for (const [key, value] of Object.entries(now.totals)) {
    totals[key] = value;
    totals[`${key}Prev`] = before[key];
  }

  const points = range.buckets.map((at) => ({ t: new Date(at).toISOString(), newUsers: 0, activeUsers: 0, sessions: 0, playMinutes: 0, ccu: 0, robux: 0 }));
  const active = points.map(() => new Set());
  const indexOf = (time) => Math.floor((time - range.from) / range.step);
  for (const at of created) if (at >= range.from && at < range.to) points[indexOf(at)].newUsers++;
  eachHour(range.from, range.to, (data) => data, (hour, time) => {
    const index = indexOf(time);
    points[index].sessions += hour.sessions;
    points[index].playMinutes += hour.minutes;
    points[index].robux += hour.robux;
    points[index].ccu = Math.max(points[index].ccu, hour.ccu);
    for (const id of hour.users) active[index].add(id);
  });
  for (const point of oldHistory()) if (point.t >= range.from && point.t < range.to) points[indexOf(point.t)].ccu = Math.max(points[indexOf(point.t)].ccu, point.players);
  active.forEach((set, index) => { points[index].activeUsers = set.size; });

  const { countries, unknown, platforms } = whereFrom(range, now.active);
  return {
    range: viewRange(range), totals, series: points, countries, unknownCountry: unknown, platforms, topGames: topGames(range),
    retention: { d1: accountRetention(list, range.from, range.to, 1), d7: accountRetention(list, range.from, range.to, 7), d30: accountRetention(list, range.from, range.to, 30) },
  };
}

const countryName = (code) => {
  try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || code; } catch (error) { return code; }
};

// The last country and all platforms known of each of these users in the range.
function whereFrom(range, users) {
  const country = new Map();
  const platform = new Map();
  for (let at = startOf(dayOf(range.from)); at < range.to; at += DAY) {
    const data = day(dayOf(at));
    if (!data) continue;
    for (const [id, entry] of Object.entries(data.users)) {
      if (!users.has(Number(id))) continue;
      if (entry.c) country.set(id, entry.c);
      for (const name of platformsIn(entry)) platform.set(`${id} ${name}`, name);
    }
  }
  const count = (map) => {
    const sums = new Map();
    for (const value of map.values()) sums.set(value, (sums.get(value) || 0) + 1);
    return [...sums].sort((a, b) => b[1] - a[1]);
  };
  return {
    countries: count(country).map(([code, number]) => ({ code, name: countryName(code), users: number, share: number / country.size })),
    unknown: users.size - country.size,
    platforms: count(platform).map(([name, number]) => ({ name, users: number })),
  };
}

const nameOf = (placeId, library) => (library[placeId] ? library[placeId].name : `Place ${placeId}`);

function topGames(range) {
  const sums = new Map();
  for (let at = startOf(dayOf(range.from)); at < range.to; at += DAY) {
    const data = day(dayOf(at));
    for (const [placeId, game] of Object.entries(data ? data.games : {})) {
      const sum = sums.get(placeId) || { sessions: 0, playMinutes: 0, robux: 0, players: new Set() };
      if (!sums.has(placeId)) sums.set(placeId, sum);
      game.hours.forEach((hour, index) => {
        const time = at + index * HOUR;
        if (time < range.from || time >= range.to) return;
        sum.sessions += hour.visits;
        sum.playMinutes += hour.minutes;
        sum.robux += hour.robux;
        for (const id of hour.users || []) sum.players.add(id);
      });
    }
  }
  const library = places.exists() ? places.load().places : {};
  return [...sums].filter(([, sum]) => sum.sessions || sum.playMinutes || sum.robux)
    .map(([placeId, sum]) => ({ placeId, name: nameOf(placeId, library), sessions: sum.sessions, players: sum.players.size, playMinutes: sum.playMinutes, robux: sum.robux }))
    .sort((a, b) => b.playMinutes - a.playMinutes || b.sessions - a.sessions)
    .slice(0, 25);
}

// --- one game (the Develop page) --------------------------------------------------------------------

function gameTotals(placeId, from, to) {
  const totals = { peakCcu: 0, visits: 0, players: 0, newPlayers: 0, avgSessionMinutes: 0, robux: 0 };
  const players = new Set();
  let minutes = 0;
  eachHour(from, to, (data) => data.games[placeId], (hour) => {
    totals.peakCcu = Math.max(totals.peakCcu, hour.ccu);
    totals.visits += hour.visits;
    totals.robux += hour.robux;
    minutes += hour.minutes;
    for (const id of hour.users || []) players.add(Number(id));
  });
  totals.players = players.size;
  const firsts = firstPlayed()[placeId] || {};
  totals.newPlayers = [...players].filter((id) => firsts[id] && startOf(firsts[id]) >= startOf(dayOf(from))).length;
  totals.avgSessionMinutes = totals.visits ? Math.round((minutes / totals.visits) * 10) / 10 : 0;
  return { totals, players };
}

// Players by the day they first played, and how many came back 1 and 7 days on.
function cohorts(placeId, from, to) {
  const byDay = new Map();
  for (const [id, name] of Object.entries(firstPlayed()[placeId] || {})) {
    const at = startOf(name);
    if (at < startOf(dayOf(from)) || at >= to) continue;
    if (!byDay.has(name)) byDay.set(name, []);
    byDay.get(name).push(id);
  }
  const back = (ids, name, n) => {
    const then = dayOf(startOf(name) + n * DAY);
    if (then >= current().day) return null;
    const data = day(then);
    const game = data && data.games[placeId];
    return ids.filter((id) => game && game.players[id]).length / ids.length;
  };
  return [...byDay].sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, ids]) => ({ day: name, size: ids.length, d1: back(ids, name, 1), d7: back(ids, name, 7) }));
}

function game(placeId, query) {
  const id = String(placeId);
  const range = rangeOf(query);
  const now = gameTotals(id, range.from, range.to);
  const before = gameTotals(id, range.previous[0], range.previous[1]).totals;
  const points = range.buckets.map((at) => ({ t: new Date(at).toISOString(), ccu: 0, visits: 0, players: 0, robux: 0, avgSession: 0 }));
  const minutes = points.map(() => 0);
  const who = points.map(() => new Set());
  eachHour(range.from, range.to, (data) => data.games[id], (hour, time) => {
    const index = Math.floor((time - range.from) / range.step);
    points[index].ccu = Math.max(points[index].ccu, hour.ccu);
    points[index].visits += hour.visits;
    points[index].robux += hour.robux;
    minutes[index] += hour.minutes;
    for (const user of hour.users || []) who[index].add(user);
  });
  points.forEach((point, index) => {
    point.avgSession = point.visits ? Math.round((minutes[index] / point.visits) * 10) / 10 : 0;
    point.players = who[index].size;
  });
  const list = cohorts(id, range.from, range.to);
  const mean = (key) => {
    const known = list.filter((entry) => entry[key] !== null);
    const size = known.reduce((sum, entry) => sum + entry.size, 0);
    return size ? known.reduce((sum, entry) => sum + entry[key] * entry.size, 0) / size : null;
  };
  const { countries } = whereFrom(range, now.players);
  return {
    range: viewRange(range),
    totals: Object.assign({}, now.totals, {
      visitsPrev: before.visits, playersPrev: before.players, avgSessionPrev: before.avgSessionMinutes, robuxPrev: before.robux, peakCcuPrev: before.peakCcu,
    }),
    series: points,
    retention: { d1: mean('d1'), d7: mean('d7'), cohorts: list },
    // Only shares, and only of enough players: a creator learns nothing about one player.
    countries: now.players.size >= 5 ? countries.map(({ code, name, share }) => ({ code, name, share })) : [],
  };
}

// All visits a game has had since counting began. visits.json holds the sums
// of the days up to "upTo", so days pruned since still count.
let sums = null; // { upTo, games: { "<placeId>": visits } }
let sumsDay = null;
const countVisits = (game) => game.hours.reduce((total, hour) => total + hour.visits, 0);
function pastVisits() {
  const { day: name } = current();
  if (sums && sumsDay === name) return sums.games;
  if (!sums) {
    const saved = core.readJsonFile(VISITS);
    sums = saved && saved.games && typeof saved.games === 'object' ? { upTo: String(saved.upTo || ''), games: saved.games } : { upTo: '', games: {} };
  }
  let files = [];
  try { files = fs.readdirSync(DIR); } catch (error) { /* none yet */ }
  const days = files.map((file) => (/^(\d{4}-\d\d-\d\d)\.json$/.exec(file) || [])[1]).filter((past) => past && past > sums.upTo && past < name).sort();
  for (const past of days) {
    const data = readDay(past);
    for (const [id, game] of Object.entries(data ? data.games : {})) sums.games[id] = (sums.games[id] || 0) + countVisits(game);
    sums.upTo = past;
  }
  sumsDay = name;
  if (days.length) core.writeFileAtomic(VISITS, JSON.stringify(sums));
  return sums.games;
}

function visits(placeId) {
  const id = String(placeId);
  const { data } = current();
  return (pastVisits()[id] || 0) + (data.games[id] ? countVisits(data.games[id]) : 0);
}

// The visits of the last days, today included: { "<placeId>": visits }.
function visitsIn(days) {
  const total = {};
  for (let back = 0; back < days; back++) {
    const data = day(dayOf(Date.now() - back * DAY));
    for (const [id, game] of Object.entries(data ? data.games : {})) total[id] = (total[id] || 0) + countVisits(game);
  }
  return total;
}

// The games players spent the most in over the last 30 days, best first:
// { "<placeId>": 1, ... }. Only the order leaves the server, and it is
// counted again once an hour.
let earning = { at: 0, ranks: {} };
function earningRanks() {
  if (Date.now() - earning.at < 60 * 60 * 1000) return earning.ranks;
  const total = {};
  for (let back = 0; back < 30; back++) {
    const data = day(dayOf(Date.now() - back * DAY));
    for (const [id, game] of Object.entries(data ? data.games : {})) if (game.robux > 0) total[id] = (total[id] || 0) + game.robux;
  }
  const ranks = {};
  Object.keys(total).sort((a, b) => total[b] - total[a]).forEach((id, index) => { ranks[id] = index + 1; });
  earning = { at: Date.now(), ranks };
  return ranks;
}

// The games a player was in last, newest first (Recently Played), from the last 60 days.
function recentGames(userId, max = 12) {
  const at = new Map();
  for (let back = 0; back < 60 && at.size < max; back++) {
    const name = dayOf(Date.now() - back * DAY);
    const data = day(name);
    if (!data) continue;
    for (const [placeId, entry] of Object.entries(data.games)) {
      const mine = entry.players && entry.players[userId];
      // Days from before the third number: in the middle of that day.
      if (mine && !at.has(placeId)) at.set(placeId, mine[2] || (startOf(name) + DAY / 2) / 1000);
    }
  }
  return [...at].sort((a, b) => b[1] - a[1]).slice(0, max).map(([placeId]) => placeId);
}

module.exports = { seen, playedOn, minute, played, lastPlayed, spent, overview, game, visits, visitsIn, earningRanks, recentGames, rangeOf, viewRange, flush };
