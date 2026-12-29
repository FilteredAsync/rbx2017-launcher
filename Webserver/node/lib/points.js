'use strict';

// PointsService (2017's player points) for the game servers: one balance per
// player and game, in data/points.json: { "<game's start place>": { "<userId>": balance } }.
// A game's subplaces share it (lib/places.js universeOf), like DataStores.
//
// RCC's calls (lib/routes.js pointsRoute):
//   POST points/award-points?placeId=&userId=&amount=
//        reply: {"success":true,"userGameBalance":n,"userBalance":n,"pointsAwarded":n}
//        amount may be negative: Miner's Haven spends points that way
//   GET  points/get-point-balance?userId=&placeId=
//        reply: {"pointBalance":n}   (without placeId: of all games together)
//
// Without an answer AwardPoints fails, and many games call it in the middle of
// something else (Flee The Facility never raised a level).

const fs = require('fs');
const path = require('path');
const core = require('./core');
const places = require('./places');

const FILE = core.rootPath('Webserver', 'node', 'data', 'points.json');
const SAVE_DELAY_MS = 1000;
const RETRY_MS = 10 * 1000; // after a write that failed
const LIMIT = 2147483647; // the engine reads 32-bit numbers

let games = null;
let timer = null;

function load() {
  if (games) return games;
  try {
    games = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') {
      // Keep a damaged file for inspection instead of overwriting it.
      try { fs.renameSync(FILE, `${FILE}.damaged-${Date.now()}`); } catch (ignored) { /* leave it */ }
    }
  }
  if (!games || typeof games !== 'object' || Array.isArray(games)) games = {};
  return games;
}

function saveIn(delay) {
  if (!timer) timer = setTimeout(writeNow, delay);
}

// Runs in a timer, where an error would stop the web server.
function writeNow() {
  clearTimeout(timer);
  timer = null;
  let problem = 'the file could not be replaced';
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    if (core.writeFileAtomic(FILE, JSON.stringify(games))) return;
  } catch (error) {
    problem = error.message;
  }
  core.appendLog(core.rootPath('local-api-requests.log'), `${core.isoDate()} points: could not write ${FILE}: ${problem}`);
  saveIn(RETRY_MS);
}

// Before the server stops.
function flushAll() {
  if (timer) writeNow();
}

const gameOf = (placeId) => String(places.universeOf(placeId) || placeId);
const within = (value) => Math.max(0, Math.min(LIMIT, value));

// A player's points in the game of a place, or in all games (no placeId).
function balance(userId, placeId) {
  const all = load();
  if (placeId) return within((all[gameOf(placeId)] || {})[userId] || 0);
  return within(Object.values(all).reduce((sum, game) => sum + (game[userId] || 0), 0));
}

// pointsAwarded is what the balance really changed by: it stops at 0.
function award(userId, placeId, amount) {
  const before = balance(userId, placeId);
  const after = within(before + amount);
  if (after !== before) {
    const all = load();
    const id = gameOf(placeId);
    if (!all[id]) all[id] = {};
    all[id][userId] = after;
    saveIn(SAVE_DELAY_MS);
  }
  return { success: true, userGameBalance: after, userBalance: balance(userId), pointsAwarded: after - before };
}

// The players with the most points in a game -> [{ userId, points }].
function top(placeId, max = 25) {
  return Object.entries(load()[gameOf(placeId)] || {})
    .filter(([userId, points]) => Number(userId) > 0 && points > 0)
    .sort((a, b) => b[1] - a[1]).slice(0, max)
    .map(([userId, points]) => ({ userId: Number(userId), points }));
}

module.exports = { award, balance, top, flushAll };
