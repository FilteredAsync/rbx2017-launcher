'use strict';

// Game graphics (tools/shaders): the one DLL a launcher may put next to the
// game, Webserver/node/shaders/radonfx.dll. It is ours, not Roblox's, and comes
// with the server files, so a server update brings a new one to every player.
//   GET /api/launcher/shaders     -> { sha256, size, url, idle, dlss }; 404: none here
//     idle: also next to games with the shaders off, where it does nothing
//     until the player turns them on in the game's own menu
//     dlss: { sha256, size, url } of the program it starts for DLSS, null: none here
//   GET /download/radonfx.dll, /download/radondlss.exe
// The launcher asks before every game with it on (Launcher/shaders.js), and
// lib/playguard.js only accepts a game with exactly this one. The DLL carries the
// checksum of the program and starts no other, so that one needs no check here.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'shaders', 'radonfx.dll');
const HELPER = path.join(path.dirname(FILE), 'radondlss.exe');
const IDLE = true;
const DLSS = true; // false: launchers do not offer it

// { sha256, size }, or null when this server has none. Hashed again when the
// file changes.
const seen = new Map(); // file -> { key, info }
function info(file = FILE) {
  try {
    const stat = fs.statSync(file);
    const key = `${stat.size} ${stat.mtimeMs}`;
    if (!seen.has(file) || seen.get(file).key !== key) seen.set(file, { key, info: { sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), size: stat.size } });
    return seen.get(file).info;
  } catch (error) {
    return null;
  }
}

const download = (name, { sha256, size }) => ({ sha256, size, url: `/download/${name}?v=${sha256.slice(0, 16)}` });

const routes = ({ sendJson, sendFile }) => [
  [/^api\/launcher\/shaders\/?$/i, (ctx) => {
    if (ctx.method !== 'GET' && ctx.method !== 'HEAD') return sendJson(ctx, 405, { error: 'use GET' });
    const ours = info();
    if (!ours) return sendJson(ctx, 404, { error: 'This server has no game graphics.' });
    const helper = DLSS ? info(HELPER) : null;
    return sendJson(ctx, 200, Object.assign(download('radonfx.dll', ours), { idle: IDLE, dlss: helper && download('radondlss.exe', helper) }));
  }],
  [/^download\/(?:radonfx\.dll|radondlss\.exe)$/i, (ctx) => {
    const file = /exe$/i.test(ctx.path) ? HELPER : FILE;
    if (!info(file)) return sendJson(ctx, 404, { error: 'This server has no game graphics.' });
    return sendFile(ctx, file, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-cache' });
  }],
];

module.exports = { FILE, HELPER, info, routes };
