'use strict';

// Live list of hosted games for multiplayer. Each RCC host (hostGame.bat)
// registers its game with the shared host key, then checks in every few
// seconds; a game that stops checking in drops off the list. The list lives
// in memory only: hosts simply register again after a web server restart.
// Each entry is one game server. The always-on server (dedicated.js) gives
// each of its servers a job ID, kept when it registers again, and says which
// are private servers (lib/privateservers.js, or reserved by a game,
// lib/reservedservers.js): those are not listed publicly.

const crypto = require('crypto');
const dns = require('dns').promises;
const fs = require('fs');
const net = require('net');
const path = require('path');
const core = require('./core');

const HEARTBEAT_SECONDS = 15;
const EXPIRE_MS = HEARTBEAT_SECONDS * 3 * 1000;
const games = new Map();
// The addresses games were registered from, with when each last checked in.
// A host's RCC still saves its players after its game leaves the list
// (hosting.js stop() unregisters first), so a host counts for a while after.
const HOST_GRACE_MS = 10 * 60 * 1000;
const hosts = new Map();
const bareAddress = (remote) => String(remote || '').replace(/^::ffff:/i, '').toLowerCase();
const seenHost = (remote) => { if (remote) hosts.set(bareAddress(remote), Date.now()); };

function hostKeyPath() {
  return core.rootPath('config', 'host-key.txt');
}

function readHostKey() {
  const text = core.readText(hostKeyPath());
  if (text === null) return null;
  for (const line of text.split(/\r\n|\r|\n/)) {
    const value = line.trim();
    if (value !== '' && value[0] !== '#') return value;
  }
  return null;
}

// Creates config/host-key.txt on first start; returns the key.
function ensureHostKey() {
  const existing = readHostKey();
  if (existing !== null) return existing;
  const key = crypto.randomBytes(18).toString('base64').replace(/[+/=]/g, (c) => ({ '+': 'A', '/': 'B', '=': '' }[c]));
  fs.writeFileSync(hostKeyPath(), '# Shared secret that lets a PC host games on this web server (hostGame.bat).\n'
    + '# Give it only to people who may host. Delete this file and restart the web server to make a new one.\n'
    + `${key}\n`);
  return key;
}

function checkHostKey(given) {
  const key = readHostKey();
  if (key === null || typeof given !== 'string' || given === '') return false;
  const expected = Buffer.from(key, 'utf8');
  const actual = Buffer.from(given, 'utf8');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

// "host:port" or "[ipv6]:port"
function parseAddress(text) {
  if (typeof text !== 'string') return null;
  const match = /^\[([0-9A-Fa-f:.]+)\]:(\d{1,5})$/.exec(text.trim()) || /^([A-Za-z0-9.-]+):(\d{1,5})$/.exec(text.trim());
  if (!match) return null;
  const port = Number(match[2]);
  if (port < 1 || port > 65535) return null;
  return { host: match[1], port };
}

function cleanName(text) {
  const name = String(text || '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 60);
  return name === '' ? 'Unnamed game' : name;
}

function prune() {
  const now = Date.now();
  for (const [id, game] of games) {
    if (now - game.lastSeen > EXPIRE_MS) games.delete(id);
  }
}

// Where this web server reaches the game's RCC (hosting.js): only one on this PC.
function rccOf(given, remote) {
  if (!/^(?:127\.|::1$)/.test(bareAddress(remote)) || !given || typeof given !== 'object') return null;
  const port = Number(given.port);
  return Number.isInteger(port) && port > 0 && port < 65536 && /^[0-9a-f]{16,32}$/.test(String(given.jobId || '')) ? { port, jobId: String(given.jobId) } : null;
}

function register(fields, remote) {
  const address = parseAddress(fields.address);
  if (address === null) return { error: 'address must look like host:port (the playit UDP address of the game)' };
  const placeId = core.decimal(fields.placeId === undefined ? '1818' : String(fields.placeId));
  if (placeId === null || placeId.length > 15) return { error: 'placeId must be a number' };
  const jobId = /^[0-9a-f]{16,32}$/.test(String(fields.jobId || '')) ? String(fields.jobId) : null;
  const id = jobId || crypto.randomBytes(8).toString('hex');
  const privateId = /^r?[0-9a-f]{12}$/.test(String(fields.privateId || '')) ? String(fields.privateId) : null;
  const maxPlayers = Math.round(Number(fields.maxPlayers));
  const now = Date.now();
  const before = games.get(id);
  const game = {
    id,
    name: cleanName(fields.name),
    placeId,
    privateId,
    maxPlayers: maxPlayers >= 1 && maxPlayers <= 100 ? maxPlayers : null,
    // The game server's own key for /game/join-check (hosting.js); never listed.
    joinKey: /^[0-9a-f]{32}$/.test(String(fields.joinKey || '')) ? String(fields.joinKey) : null,
    rcc: rccOf(fields.rcc, remote), // never listed either
    address,
    registeredFrom: remote,
    startedAt: before ? before.startedAt : now,
    lastSeen: now,
  };
  games.set(id, game);
  seenHost(remote);
  return { game };
}

function heartbeat(id) {
  prune();
  const game = games.get(id);
  if (!game) return false;
  game.lastSeen = Date.now();
  seenHost(game.registeredFrom);
  return true;
}

function close(id) {
  const game = games.get(id);
  if (game) seenHost(game.registeredFrom);
  return games.delete(id);
}

// True when a listed game was registered from this address, or one was in
// the last HOST_GRACE_MS: that PC runs RCC game servers.
function hostedFrom(remote) {
  const address = bareAddress(remote);
  if (address === '') return false;
  prune();
  for (const game of games.values()) {
    if (bareAddress(game.registeredFrom) === address) return true;
  }
  const now = Date.now();
  for (const [host, seen] of hosts) {
    if (now - seen > HOST_GRACE_MS) hosts.delete(host);
  }
  return hosts.has(address);
}

function get(id) {
  prune();
  return games.get(id) || null;
}

function addressText(address) {
  return `${address.host.includes(':') ? `[${address.host}]` : address.host}:${address.port}`;
}

// Every server, private ones too (privateId set).
function listAll() {
  prune();
  return [...games.values()]
    .sort((a, b) => a.startedAt - b.startedAt)
    .map((game) => ({
      id: game.id,
      name: game.name,
      placeId: game.placeId,
      privateId: game.privateId,
      maxPlayers: game.maxPlayers,
      address: addressText(game.address),
      upSeconds: Math.round((Date.now() - game.startedAt) / 1000),
    }));
}

// The public list (/api/games): no private servers.
function list() {
  return listAll().filter((game) => !game.privateId).map((game) => {
    delete game.privateId;
    return game;
  });
}

// The join script needs an IP address: resolve a playit hostname here.
async function resolve(game) {
  const { host, port } = game.address;
  if (net.isIP(host) !== 0) return { ip: host, port };
  try {
    const result = await dns.lookup(host, { family: 4 });
    return { ip: result.address, port };
  } catch (error) {
    return null;
  }
}

// --- join passes ----------------------------------------------------------------
// RCC lets in whoever connects: it never checks the join script's
// ClientTicket, and a player's user ID is the client's word. So a game server
// keeps a player only when this web server handed that player a join script
// for it in the last few minutes: each join answer (routes.js placeLauncher,
// launcherapi.js clientJoin) leaves a pass, and the game server asks
// /game/join-check with its own key when someone joins (hosting.js). A
// patched client could otherwise join as any user.
const PASS_MS = 10 * 60 * 1000;
// A used pass still answers for a moment, in case the game server asks again.
const PASS_REUSE_MS = 60 * 1000;
const passes = new Map(); // "<game id> <user id>" -> { expires, usedAt }

function prunePasses() {
  const now = Date.now();
  for (const [key, pass] of passes) {
    if (pass.expires < now || (pass.usedAt !== null && now - pass.usedAt > PASS_REUSE_MS)) passes.delete(key);
  }
}

function allowJoin(gameId, userId) {
  if (!gameId || userId === undefined || userId === null) return;
  prunePasses();
  passes.set(`${gameId} ${userId}`, { expires: Date.now() + PASS_MS, usedAt: null });
  expect(gameId, userId);
}

// Players on their way to a server: their launcher got its ticket, or their
// client was let in, in the last minutes. On a slow PC minutes pass before,
// between and after the two, so until they arrive (checkJoin) that server must
// not stop for being empty (dedicated.js). A player who changes their mind is
// on their way to the other one.
const EXPECTED_MS = 5 * 60 * 1000;
const coming = new Map(); // userId -> { gameId, at }
function expect(gameId, userId) {
  coming.set(String(userId), { gameId: String(gameId), at: Date.now() });
}

function expected(gameId) {
  for (const [userId, entry] of coming) if (Date.now() - entry.at > EXPECTED_MS) coming.delete(userId);
  return [...coming.values()].filter((entry) => entry.gameId === gameId).length;
}

// Takes a server that is about to stop off the list, unless somebody is on
// their way there -> how many are. In one step, so nobody is sent there in between.
function closeUnlessExpected(gameId) {
  const count = expected(gameId);
  if (count === 0) close(gameId);
  return count;
}

function sameKey(a, b) {
  const left = Buffer.from(String(a), 'utf8');
  const right = Buffer.from(String(b), 'utf8');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

// The listed game whose server has that key, or null.
function byJoinKey(joinKey) {
  if (!/^[0-9a-f]{32}$/.test(String(joinKey || ''))) return null;
  prune();
  return [...games.values()].find((entry) => entry.joinKey && sameKey(entry.joinKey, joinKey)) || null;
}

// For the game server with that key: { answer: 'ok' | 'no', game }, or
// { answer: 'unknown' } when no listed server has it.
function checkJoin(joinKey, userId) {
  const game = byJoinKey(joinKey);
  if (!game) return { answer: 'unknown', game: null };
  prunePasses();
  const pass = passes.get(`${game.id} ${userId}`);
  if (!pass) return { answer: 'no', game };
  if (pass.usedAt === null) pass.usedAt = Date.now();
  if ((coming.get(String(userId)) || {}).gameId === game.id) coming.delete(String(userId));
  for (const [key, entry] of joined) if (Date.now() - entry.at > JOINED_MS) joined.delete(key);
  joined.set(String(userId), { placeId: game.placeId, gameId: game.id, at: Date.now() });
  return { answer: 'ok', game };
}

// The place a player's own game server last said they joined (in the last
// day), or null; joinedGame: that server.
const JOINED_MS = 24 * 60 * 60 * 1000;
const joined = new Map(); // userId -> { placeId, gameId, at }
function lastJoined(userId) {
  const entry = joined.get(String(userId));
  return entry && Date.now() - entry.at < JOINED_MS ? entry : null;
}
const joinedPlace = (userId) => (lastJoined(userId) || { placeId: null }).placeId;
const joinedGame = (userId) => (lastJoined(userId) || { gameId: null }).gameId;

// --- a player's old connection ----------------------------------------------------
// A player whose window died stays in the game server for about 10 seconds. A
// new window that connects in that time loses its own player and may show only
// the sky for good: the engine takes the old one out too late. So the join
// answer (routes.js placeLauncher, launcherapi.js clientJoin) waits until they
// are gone, TAKE_OUT_MS at most. Only for a player known for sure (a ticket, a
// sign-in, a play cookie), or anybody could throw others out. Never rejects.
// Game servers on other PCs cannot be asked: there it stays as it was.
const TAKE_OUT_MS = 3000;
async function takeOut(gameId, userId) {
  const game = get(gameId);
  if (!game || !game.rcc) return;
  const ms = await require('./hosting').takeOutPlayer(game.rcc.port, game.rcc.jobId, userId, TAKE_OUT_MS);
  if (ms === null) return;
  core.appendLog(path.join(__dirname, '..', 'logs', 'server.log'),
    `${core.gmdate()}  join: user ${userId} was still in server ${game.id} (place ${game.placeId}); taken out in ${ms} ms`, 5 * 1024 * 1024);
}

module.exports = {
  HEARTBEAT_SECONDS, ensureHostKey, checkHostKey, parseAddress,
  register, heartbeat, close, get, list, listAll, resolve, addressText, hostedFrom,
  allowJoin, expect, expected, closeUnlessExpected, checkJoin, byJoinKey, joinedPlace, joinedGame, takeOut,
};
