'use strict';

// Game graphics (tools/shaders): the one DLL a launcher may put next to the
// game, Webserver/node/shaders/radonfx.dll. It is ours, not Roblox's, and comes
// with the server files, so a server update brings a new one to every player.
//   GET /api/launcher/shaders     -> { sha256, size, url }; 404: none here
//   GET /download/radonfx.dll
// The launcher asks before every game with it on (Launcher/shaders.js), and
// lib/playguard.js only accepts a game with exactly this one.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'shaders', 'radonfx.dll');

// { sha256, size }, or null when this server has none. Hashed again when the
// file changes.
let seen = { key: null, info: null };
function info(file = FILE) {
  try {
    const stat = fs.statSync(file);
    const key = `${file} ${stat.size} ${stat.mtimeMs}`;
    if (seen.key !== key) seen = { key, info: { sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), size: stat.size } };
    return seen.info;
  } catch (error) {
    return null;
  }
}

const routes = ({ sendJson, sendFile }) => [
  [/^api\/launcher\/shaders\/?$/i, (ctx) => {
    if (ctx.method !== 'GET' && ctx.method !== 'HEAD') return sendJson(ctx, 405, { error: 'use GET' });
    const ours = info();
    if (!ours) return sendJson(ctx, 404, { error: 'This server has no game graphics.' });
    return sendJson(ctx, 200, { sha256: ours.sha256, size: ours.size, url: `/download/radonfx.dll?v=${ours.sha256.slice(0, 16)}` });
  }],
  [/^download\/radonfx\.dll$/i, (ctx) => {
    if (!info()) return sendJson(ctx, 404, { error: 'This server has no game graphics.' });
    return sendFile(ctx, FILE, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-cache' });
  }],
];

module.exports = { FILE, info, routes };
