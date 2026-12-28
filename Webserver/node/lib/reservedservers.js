'use strict';

// Reserved servers: TeleportService:ReserveServer and TeleportToPrivateServer.
// A game makes a code for one of its places, and later sends players there
// with it. The server starts when the first of them arrives (launcherapi.js
// clientJoin, dedicated.js) and stops soon after the last one left.
//
// RCC's calls (routes.js reservedRoute):
//   POST reservedservers/create?placeId=
//        reply: {"ReservedServerAccessCode":"<code>"}
//   POST reservedservers/grantaccess?reservedServerAccessCode=   playerIds=1&playerIds=2
// The players' clients then ask for that server themselves
// (PlaceLauncher.ashx?request=RequestPrivateGame&accessCode=).
//
// A code is "<place>-<server id>-<signature>", signed with this server's
// secret (accounts.js mac) and kept nowhere: games save codes in DataStores
// and use them weeks later (the islands in Miner's Haven), so there is no list
// here to clean up or to lose. The server id alone (game.VIPServerId, /manage)
// is not enough, and neither is the code: a player also has to be sent by the
// game (grant), and once there needs to be sent again.

const crypto = require('crypto');
const accounts = require('./accounts');
const places = require('./places');

// The "r" tells them from players' own private servers (lib/privateservers.js),
// whose ids are 12 hex digits.
const isId = (id) => /^r[0-9a-f]{12}$/.test(String(id || ''));

const EMPTY_STOP_MS = 2 * 60 * 1000; // an empty one stops after this
const PER_PLAYER = 3; // running at once, opened by one player
// One everybody left does not count against its player, and goes at once when
// that player opens the next (dedicated.js).
const LEFT_MS = 20 * 1000;
const leftBehind = (server) => Boolean(server.idleSince) && Date.now() - Date.parse(server.idleSince) > LEFT_MS;
// Of the game servers that may run at once, reserved ones get half.
const maxReserved = (maxGames) => Math.max(1, Math.floor(maxGames / 2));

// Why no other reserved server can start now, or null. running: the game
// servers there are ({ privateId, openedBy, idleSince }); userId: who opens it.
function refusal(running, maxGames, userId = null) {
  const reserved = running.filter((server) => isId(server.privateId));
  if (running.length >= maxGames || reserved.length >= maxReserved(maxGames)) {
    return 'The server already runs as many private servers as it may. Try again in a few minutes.';
  }
  if (userId !== null && reserved.filter((server) => server.openedBy === userId && !leftBehind(server)).length >= PER_PLAYER) {
    return 'You opened several private servers just now. Try again in a few minutes.';
  }
  return null;
}

// --- codes -------------------------------------------------------------------------

const signed = (placeId, id) => `reserved.${placeId}.${id}`;

function newCode(placeId) {
  const id = `r${crypto.randomBytes(6).toString('hex')}`;
  return `${placeId}-${id}-${accounts.mac(signed(placeId, id))}`;
}

// -> { id, placeId }, or null when this server did not make that code.
function read(code) {
  const match = /^(\d{1,15})-(r[0-9a-f]{12})-([\w-]{32})$/.exec(String(code || ''));
  return match && accounts.checkMac(signed(match[1], match[2]), match[3]) ? { placeId: match[1], id: match[2] } : null;
}

// --- who was sent ------------------------------------------------------------------

const GRANT_MS = 10 * 60 * 1000; // a server may have to start first
const grants = new Map(); // "<server id> <user id>" -> until when

function grant(id, userIds) {
  const now = Date.now();
  for (const [key, until] of grants) if (until < now) grants.delete(key);
  for (const userId of userIds) grants.set(`${id} ${userId}`, now + GRANT_MS);
}

const granted = (id, userId) => (grants.get(`${id} ${userId}`) || 0) > Date.now();

// They are in (routes.js joinCheck). Someone kicked there has to be sent again.
function arrived(id, userId) {
  grants.delete(`${id} ${userId}`);
}

// The reserved server behind a code, for a player the game sent there
// -> { id, placeId, userId } or null.
function admit(code, userId) {
  const server = read(code);
  return server && granted(server.id, userId) ? Object.assign(server, { userId }) : null;
}

// Places of one game: the same, its parent or its subplaces.
const sameGame = (a, b) => places.universeOf(a) === places.universeOf(b);

module.exports = { isId, EMPTY_STOP_MS, PER_PLAYER, leftBehind, refusal, newCode, read, grant, arrived, admit, sameGame };
