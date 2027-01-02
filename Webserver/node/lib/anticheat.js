'use strict';

// The anti-cheat of the game servers: its settings, the script each server
// runs (anticheat.lua, added by lib/hosting.js) and what those servers report.
//
// A game's own settings are its "anticheat" in data/places.json:
//   { mode: "off"|"watch"|"on", sensitivity: "low"|"normal"|"high",
//     speed, teleport, body, remotes, fly, noclip: true|"watch"|false }
// mode: off = no checks, watch = checks only report, on = they act too.
// A check: true = acts, "watch" = only reports, false = off.
//
// Game servers POST to /game/anticheat?key=<joinKey> about every 15 seconds
// (every 4 at most) with { events: [...], players: [user IDs in the game] },
// also when there is nothing to report and when the mode is off; the answer
// (reply()) names players to kick, which is how a ban on the web reaches a
// running game.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const TEMPLATE = path.join(__dirname, 'anticheat.lua');
const MODES = ['off', 'watch', 'on'];
// How much room the limits leave (anticheat.lua C.slack).
const SENSITIVITY = { low: 1.5, normal: 1, high: 0.75 };
// In the order /manage shows them. Flying and walls start as reports only:
// games here fly people and open doors from LocalScripts, which looks the same.
const CHECKS = [
  { key: 'speed', label: 'Speed', value: true },
  { key: 'teleport', label: 'Teleporting', value: true },
  { key: 'body', label: 'Broken characters and flinging', value: true },
  { key: 'remotes', label: 'Remote floods', value: true },
  { key: 'fly', label: 'Flying', value: 'watch' },
  { key: 'noclip', label: 'Walking through walls', value: 'watch' },
];
const DEFAULTS = Object.assign({ mode: 'on', sensitivity: 'normal' }, Object.fromEntries(CHECKS.map((check) => [check.key, check.value])));
// What a report can be about -> the check it belongs to.
const KINDS = { speed: 'speed', teleport: 'teleport', body: 'body', physics: 'body', fling: 'body', remotes: 'remotes', fly: 'fly', noclip: 'noclip' };
// report: only told. setback: put back. restore: a deleted Humanoid is back.
// reset: the character was killed. paused: many players tripped a check, so
// that server only reports it for half an hour.
const ACTIONS = ['report', 'setback', 'restore', 'reset', 'kick', 'paused'];
const BODY_LIMIT = 64 * 1024;

// Only known settings with valid values; null when nothing is left.
function clean(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  if (MODES.includes(value.mode)) out.mode = value.mode;
  if (Object.keys(SENSITIVITY).includes(value.sensitivity)) out.sensitivity = value.sensitivity;
  for (const { key } of CHECKS) if (typeof value[key] === 'boolean' || value[key] === 'watch') out[key] = value[key];
  return Object.keys(out).length > 0 ? out : null;
}

// Every setting of a place (its library entry, or null): its own over the defaults.
function settingsFor(place) {
  return Object.assign({}, DEFAULTS, (place && clean(place.anticheat)) || {});
}

function levels(settings) {
  const out = {};
  for (const [kind, key] of Object.entries(KINDS)) {
    const value = settings.mode === 'off' ? false : settings[key];
    out[kind] = value === false ? 0 : value === 'watch' || settings.mode === 'watch' ? 1 : 2;
  }
  return out;
}

const luaTable = (entries) => `{${entries.map(([key, value]) => `[${JSON.stringify(key)}] = ${JSON.stringify(value)}`).join(', ')}}`;

// The Lua for a game server. Admins and the game's owner and editors are not
// checked: they fly and teleport while they work on it.
// options: { settings, exempt } instead of the library's (tests).
function script(placeId, domain, joinKey, options = {}) {
  if (domain === null || domain === undefined || !/^[0-9a-f]{32}$/.test(String(joinKey || ''))) return '';
  let settings = options.settings ? settingsFor({ anticheat: options.settings }) : null;
  if (!settings) {
    let place = null;
    try {
      const places = require('./places');
      if (places.exists()) place = places.load().places[String(placeId)] || null;
    } catch (error) { /* no place library on this PC */ }
    settings = settingsFor(place);
  }
  const exempt = options.exempt || require('./adminconsole').allowedUserIds(placeId);
  const level = levels(settings);
  const config = [
    `url = ${JSON.stringify(`http://${domain}/game/anticheat?key=${joinKey}`)}`,
    `off = ${Object.values(level).every((n) => n === 0)}`,
    `level = ${luaTable(Object.entries(level))}`,
    `slack = ${SENSITIVITY[settings.sensitivity]}`,
    `exempt = {${exempt.map((id) => `[${Number(id)}] = true`).join(', ')}}`,
  ].join(', ');
  const source = fs.readFileSync(TEMPLATE, 'utf8');
  const line = 'local C = CONFIG\n';
  if (!source.includes(line)) throw new Error('anticheat.lua has no CONFIG line');
  return source.replace(line, () => `local C = {${config}}\n`);
}

const text = (value, length) => String(value === undefined || value === null ? '' : value).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, length);

// RCC packs bigger bodies with gzip.
function parse(body) {
  let data = body;
  if (typeof body === 'string' || Buffer.isBuffer(body)) {
    try {
      const packed = Buffer.isBuffer(body) && body[0] === 0x1f && body[1] === 0x8b;
      data = JSON.parse((packed ? zlib.gunzipSync(body, { maxOutputLength: 4 * BODY_LIMIT }) : body).toString('utf8'));
    } catch (error) { return {}; }
  }
  return data && typeof data === 'object' ? data : {};
}

// The user IDs of the players in the game server that sent this body (guests
// have negative ones).
function players(body) {
  const list = parse(body).players;
  return Array.isArray(list) ? [...new Set(list.map(Number).filter((id) => Number.isSafeInteger(id) && id !== 0))].slice(0, 200) : [];
}

// What each of them runs on, as their engine says: Map(user ID -> "Win32", "Android"...).
function systems(body) {
  const given = parse(body).systems;
  return new Map(Object.entries(given && typeof given === 'object' ? given : {}).slice(0, 200).map(([id, name]) => [Number(id), text(name, 20)]));
}

// A game server's report -> clean events. job: the server it came from
// (lib/games.js: the entry with that joinKey; id and placeId are used).
// body: the request's body as it came (a Buffer; also text or the parsed object).
// Each event: { at, placeId, gameId, userId, name, kind, check, detail, score, action, sure };
// sure: with this much it would kick, were the check not only reporting;
// userId 0 is about the whole server (action "paused").
function receive(job, body) {
  const data = parse(body);
  if (!Array.isArray(data.events)) return [];
  const at = new Date().toISOString();
  const events = [];
  for (const event of data.events.slice(0, 50)) {
    if (!event || typeof event !== 'object') continue;
    const userId = Number(event.userId);
    if (!Number.isSafeInteger(userId) || !Object.hasOwn(KINDS, event.kind)) continue;
    const score = Number(event.score);
    events.push({
      at,
      placeId: job && job.placeId !== undefined ? job.placeId : null,
      gameId: job && job.id !== undefined ? job.id : null,
      userId,
      name: text(event.name, 40),
      kind: event.kind,
      check: KINDS[event.kind],
      detail: text(event.detail, 200),
      score: Number.isFinite(score) ? Math.max(0, Math.min(1000, Math.round(score * 10) / 10)) : 0,
      action: ACTIONS.includes(event.action) ? event.action : 'report',
      sure: event.sure === true,
    });
  }
  return events;
}

// Worth an admin's look on /manage: the game server did something about it, or
// would have kicked. The rest (one local teleport, a LocalScript's sprint) is
// only in the game's own log.
const flagged = (event) => event.userId > 0 && (event.sure || !['report', 'paused'].includes(event.action));

// The answer to a game server. kicks: [{ userId, reason }]; show: lib/flowers.js poll().
function reply(kicks, show = []) {
  const kick = [];
  for (const entry of kicks || []) {
    const userId = Number(entry && entry.userId);
    if (Number.isSafeInteger(userId) && userId !== 0) kick.push({ userId, reason: text(entry.reason, 200) || "You can't play here right now." });
  }
  return JSON.stringify(show.length ? { kick, show } : { kick });
}

module.exports = { CHECKS, MODES, SENSITIVITY: Object.keys(SENSITIVITY), DEFAULTS, KINDS, ACTIONS, BODY_LIMIT, clean, settingsFor, script, receive, flagged, players, systems, reply };
