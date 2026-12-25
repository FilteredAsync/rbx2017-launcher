'use strict';

// Who may manage this server (/manage and the API calls it makes): whoever
// sends the host key (config/host-key.txt, header X-Host-Key), and nobody
// else. An admin account (accounts.js "admin") has its rights in games and in
// Studio, but its sign-in does not open /manage: a stolen launcher login must
// not be worth the whole server.
//
//   GET  /api/manage/whoami   -> { via: 'key', name: null } or 403
//   POST /api/manage/token    403: launchers before 2.1.0 ask here for a way in

const games = require('./games');

// -> { via: 'key', name: null } | null
function who(ctx) {
  const key = ctx.req.headers['x-host-key'];
  return key !== undefined && games.checkHostKey(String(key)) ? { via: 'key', name: null } : null;
}

function allowed(ctx) {
  return who(ctx) !== null;
}

const DENIED = { error: 'This needs the host key.' };

// /api/manage/(token|whoami)
function route(ctx, match, sendJson) {
  if (match[1].toLowerCase() === 'token') return sendJson(ctx, 403, { error: 'The manage page is no longer opened from the launcher. Open /manage on the server in a browser, with the host key.' });
  if (ctx.method !== 'GET') return sendJson(ctx, 405, { error: 'use GET' });
  const found = who(ctx);
  return found ? sendJson(ctx, 200, found) : sendJson(ctx, 403, DENIED);
}

module.exports = { who, allowed, route, DENIED };
