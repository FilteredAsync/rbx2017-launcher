'use strict';

// The Flowers Ban: closes a player's account for good, but first something
// happens to them in a game (flowers.lua: it gets dark, a whistle, and whatever
// whistles). For players who know the web series "The Whistle Occurrence".
//
// It is a ban in lib/moderation.js with "flowers": { until, now, played, startedAt, marks, evading }:
//   waiting   the player notices nothing, until they have been in games for
//             PLAY_SECONDS (at once when they are in one as it is given), or
//             until "until", when the account closes without it
//   showing   it runs in their game (SHOW_MS); they can't join another one
//   over      an ordinary ban for good, which can be appealed and lifted
// Nothing in it flashes, and it only ever reaches the player it is for.
//
// Who comes back with another account is known by what lib/marks.js keeps:
//   the same Discord or Roblox account, or a new account on the same PC
//             -> that account gets a Flowers Ban as well, by itself
//   an older account on the same PC, or a new one at the same internet address
//             -> a flag for the admins: that may be somebody else in the house
//   a guest on the same PC or at the same address -> has to sign in
// Lifting the ban lifts the ones that came from it.

const fs = require('fs');
const path = require('path');
const accounts = require('./accounts');
const marks = require('./marks');
const moderation = require('./moderation');

const TEMPLATE = path.join(__dirname, 'flowers.lua');
const PLAY_SECONDS = 5 * 60;
const GAP_MS = 40 * 1000;      // game servers say who is there every 15 seconds
const SECONDS = 66;            // how long flowers.lua takes, then they are out
const FREEZE_AT = 36;          // from here on they can't move
const ADDRESS_DAYS = 30;       // an internet address is somebody else's after that
const DAY = 24 * 3600 * 1000;
const WHISTLE = '/asset/?whistle=1'; // the client takes sounds from no other page

const lastHere = new Map(); // userId -> when a game server last said they are there
const lastWords = new Map(); // userId -> what they said last, for players this waits for

const arrivals = new Map(); // userId -> when a game server last let them in

const inGame = (userId) => Date.now() - Math.max(lastHere.get(Number(userId)) || 0, arrivals.get(Number(userId)) || 0) < GAP_MS;

// A game server lets a player in: it can take 15 seconds until it says they are there.
function arrived(userId) {
  const at = Date.now();
  if (Number(userId) > 0) arrivals.set(Number(userId), at);
  if (arrivals.size > 2000) for (const [id, seen] of arrivals) if (at - seen > GAP_MS) arrivals.delete(id);
}

// --- in the game -----------------------------------------------------------------------------

// What a player just wrote in a game: it will say that to them.
function said(userId, text) {
  const id = Number(userId);
  if (moderation.flowersOf(id, 'waiting')) lastWords.set(id, moderation.clean(String(text || '').slice(0, 200)).replace(/\s+/g, ' ').trim().slice(0, 60));
}

function source(config) {
  const text = fs.readFileSync(TEMPLATE, 'utf8');
  const line = 'local C = CONFIG\n';
  if (!text.includes(line)) throw new Error('flowers.lua has no CONFIG line');
  const quoted = (value) => `"${String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[\\"]/g, '\\$&')}"`;
  return text.replace(line, () => `local C = {name = ${quoted(config.name)}, words = ${quoted(config.words)}, whistle = ${quoted(WHISTLE)}, seconds = ${SECONDS}, freeze = ${FREEZE_AT}}\n`);
}

// The players in a game server, as it says every 15 seconds -> those it
// starts for now: [{ userId, source, seconds, freeze, reason }] for anticheat.lua.
function poll(userIds) {
  const at = Date.now();
  const out = [];
  for (const id of userIds) {
    if (!(id > 0)) continue;
    const gap = at - (lastHere.get(id) || 0);
    lastHere.set(id, at);
    const ban = moderation.flowersOf(id, 'waiting');
    if (!ban) continue;
    if (gap < GAP_MS) ban.flowers.played += gap / 1000;
    if (!ban.flowers.now && ban.flowers.played < PLAY_SECONDS) { moderation.keep(); continue; }
    moderation.startFlowers(ban, marks.of(id));
    const account = accounts.byUserId(id);
    out.push({
      userId: id, seconds: SECONDS, freeze: FREEZE_AT, reason: moderation.banText(ban),
      source: source({ name: account ? account.name : '', words: lastWords.get(id) || '' }),
    });
    lastWords.delete(id);
    // Other accounts that were here before, on the same PC.
    for (const other of marks.sharing(ban.flowers.marks)) if (other !== id) try { check(other); } catch (error) { /* the next time they join */ }
  }
  if (lastHere.size > 2000) for (const [id, seen] of lastHere) if (at - seen > GAP_MS) lastHere.delete(id);
  return out;
}

// --- the same player again ---------------------------------------------------------------------

const WORDS = { discord: 'Same Discord account', roblox: 'Same Roblox account', pc: 'Same PC', windows: 'Same Windows', address: 'Same internet address' };
const SURE = ['discord', 'roblox'];

// What the player of a closed account is known by: written into the ban, and since.
const theirsOf = (userId, ban) => new Set([...(ban.flowers.marks || []), ...marks.of(userId)]);

// How this account and a closed one are the same -> { how, sure } or null.
function match(mine, createdAt, ban, theirs) {
  const shared = (kind) => mine.some((mark) => mark.startsWith(`${kind}:`) && theirs.has(mark));
  const how = SURE.find(shared);
  if (how) return { how, sure: true };
  const since = Date.parse(createdAt) >= Date.parse(ban.at);
  if (shared('pc')) return { how: 'pc', sure: since };
  if (since && shared('windows')) return { how: 'windows', sure: false };
  if (since && shared('address') && Date.now() - Date.parse(ban.at) < ADDRESS_DAYS * DAY) return { how: 'address', sure: false };
  return null;
}

// Something new is known about a player: are they somebody whose account was closed?
function check(userId) {
  const id = Number(userId);
  const closed = moderation.allFlowers().filter((entry) => entry.userId !== id);
  if (!closed.length || moderation.flowersOf(id)) return null;
  const account = accounts.byUserId(id);
  if (!account || account.admin) return null;
  const mine = marks.of(id);
  const { joinedAt } = accounts.profile(id) || {};
  const found = closed.map(({ userId: other, ban }) => Object.assign({ other, ban }, match(mine, joinedAt, ban, theirsOf(other, ban)))).filter((entry) => entry.how).sort((a, b) => b.sure - a.sure)[0];
  if (!found) return null;
  const name = (accounts.byUserId(found.other) || { name: `user ${found.other}` }).name;
  const text = `${WORDS[found.how]} as ${name}, whose account was closed.`;
  if (found.sure) return moderation.evading(id, { userId: found.other, sanctionId: found.ban.id, how: found.how }, text, marks.of(id), inGame(id));
  moderation.suspect(id, found.other, text);
  return null;
}

// Called wherever a player signs in, joins or starts a game.
// what: { address, pc: { board, windows } from Radon Player, discord, roblox }
function seen(userId, what) {
  try {
    if (Number(userId) > 0 && marks.seen(userId, what)) check(userId);
  } catch (error) { /* never in the way of playing */ }
}

// Discord or Roblox said who somebody is there, also when that account is
// another player's here already (accounts.setLink then refuses it).
const linked = (userId, provider, id) => seen(userId, { [provider]: id });

// Why a guest can't play, or null.
function guestProblem(what) {
  const given = marks.from(what).filter((mark) => /^(?:pc|address):/.test(mark));
  if (!given.length) return null;
  const same = moderation.allFlowers().some(({ userId, ban }) => given.some((mark) => theirsOf(userId, ban).has(mark)
    && (mark.startsWith('pc:') || Date.now() - Date.parse(ban.at) < ADDRESS_DAYS * DAY)));
  return same ? 'Guests can\'t play from here. Sign in to play.' : null;
}

// --- the whistle -------------------------------------------------------------------------------

// Four slow notes of somebody whistling far away, made here: a sine with a
// little breath and vibrato, and its echo. 16 kHz, one channel, 16 bits.
const NOTES = [[1318, 0.0, 0.75], [1175, 0.75, 0.55], [1397, 1.3, 0.5], [988, 1.85, 1.7]]; // hertz, from, seconds
let made = null;
function whistle() {
  if (made) return made;
  const rate = 16000;
  const dry = new Float64Array(Math.round(rate * 5));
  let phase = 0;
  let noise = 1;
  let breath = 0;
  let hertz = NOTES[0][0];
  for (let i = 0; i < dry.length; i++) {
    const t = i / rate;
    const note = NOTES.find(([, from, length]) => t >= from && t < from + length);
    if (!note) continue;
    const [want, from, length] = note;
    hertz += (want - hertz) * 0.0012; // slides from note to note
    const into = t - from;
    const loud = Math.min(1, into / 0.09) * Math.min(1, (length - into) / (length > 1 ? 1.1 : 0.12));
    phase += (2 * Math.PI * (hertz * (1 + 0.006 * Math.sin(2 * Math.PI * 5.2 * t)))) / rate;
    noise = (noise * 16807) % 2147483647;
    breath += ((noise / 1073741823.5 - 1) - breath) * 0.35;
    dry[i] = loud * (0.8 * Math.sin(phase) + 0.05 * Math.sin(2 * phase) + 0.05 * breath);
  }
  const wet = Float64Array.from(dry);
  for (const [delay, part] of [[0.19, 0.45], [0.37, 0.32], [0.61, 0.22], [0.97, 0.14]]) {
    const back = Math.round(delay * rate);
    for (let i = back; i < wet.length; i++) wet[i] += dry[i - back] * part;
  }
  const out = Buffer.alloc(44 + wet.length * 2);
  out.write('RIFF', 0, 'latin1'); out.writeUInt32LE(36 + wet.length * 2, 4); out.write('WAVEfmt ', 8, 'latin1');
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write('data', 36, 'latin1'); out.writeUInt32LE(wet.length * 2, 40);
  let top = 0;
  for (const value of wet) top = Math.max(top, Math.abs(value));
  for (let i = 0; i < wet.length; i++) out.writeInt16LE(Math.round((wet[i] / top) * 22000), 44 + i * 2);
  made = out;
  return made;
}

module.exports = { poll, arrived, said, seen, linked, check, guestProblem, inGame, whistle, source, PLAY_SECONDS, SECONDS, FREEZE_AT, GAP_MS };
