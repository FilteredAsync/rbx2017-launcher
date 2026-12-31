'use strict';

// The launcher's interface, handed out by the server: launchers show the
// newest one that fits them (Launcher/uibundle.js), so its pages change
// without a new launcher.
//   GET /api/launcher/ui          -> { build, bridge, size, sha256 }; 404: none here
//   GET /api/launcher/ui/<build>  the bundle itself
//
// A server update carries it as Webserver/node/launcherui/ui.bundle, signed on
// the developer's PC like the update itself (tools/build-server-update.js). The
// interface can start programs on a player's PC, so launchers take only a signed
// one. A server run from the project's own folder packs Launcher/renderer as it
// is on disk, unsigned: only a launcher on the same PC takes that.
//
// A bundle is brotli of: "RADONUI1\n", a 4-byte header length, the header
// (JSON: kind, build, bridge, files with path, size and SHA-256), a 64-byte
// Ed25519 signature of the header (zeros when unsigned), then the files.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const MAGIC = Buffer.from('RADONUI1\n');
const FILE = path.join(__dirname, '..', 'launcherui', 'ui.bundle');
const SOURCE = path.join(__dirname, '..', '..', '..', 'Launcher', 'renderer');
// What an interface is made of; anything else in the folder stays out.
const NAME = /^(?:[a-z0-9][a-z0-9._-]*\/)*[a-z0-9][a-z0-9._-]*\.(?:html|js|css|json|png|jpg|gif|webp|svg|woff2|txt)$/i;
// Roblox's logo is only ever a private copy (config of this server or PC).
const LEFT_OUT = /(?:^|\/)roblox-logo[^/]*$/i;

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const fits = (name) => NAME.test(name) && !name.includes('..') && !LEFT_OUT.test(name);

// files: [{ path, data }], one of them ui.json: { bridge }, the oldest bridge
// (Launcher/preload.js) this interface works with. privateKey: null = unsigned.
function pack({ build, files, privateKey = null }) {
  const list = files.filter((file) => fits(file.path)).sort((a, b) => (a.path < b.path ? -1 : 1));
  const about = list.find((file) => file.path === 'ui.json');
  if (!about || !list.some((file) => file.path === 'index.html')) throw new Error('an interface needs index.html and ui.json');
  const bridge = Number(JSON.parse(about.data.toString('utf8')).bridge);
  if (!Number.isInteger(bridge) || bridge < 1) throw new Error('ui.json does not say which bridge the interface needs');
  if (!/^\d{14}$/.test(String(build))) throw new Error('an interface needs a build number (YYYYMMDDhhmmss)');
  const header = Buffer.from(JSON.stringify({
    kind: 'launcher-ui', format: 1, build: Number(build), bridge,
    files: list.map((file) => ({ path: file.path, size: file.data.length, sha256: sha256(file.data) })),
  }), 'utf8');
  const signature = privateKey ? crypto.sign(null, header, privateKey) : Buffer.alloc(64);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(header.length);
  const raw = Buffer.concat([MAGIC, length, header, signature, ...list.map((file) => file.data)]);
  return zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: privateKey ? 11 : 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } });
}

// The build and bridge a bundle says it has (the launcher checks the rest).
function readHeader(bytes) {
  const raw = zlib.brotliDecompressSync(bytes, { maxOutputLength: 64 * 1048576 });
  if (!raw.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('not an interface bundle');
  const length = raw.readUInt32BE(MAGIC.length);
  const start = MAGIC.length + 4;
  return JSON.parse(raw.subarray(start, start + length).toString('utf8'));
}

// The files with these names -> Map(name -> its bytes), for this server's own use.
function read(bytes, names) {
  const raw = zlib.brotliDecompressSync(bytes, { maxOutputLength: 64 * 1048576 });
  const start = MAGIC.length + 4;
  const length = raw.readUInt32BE(MAGIC.length);
  let at = start + length + 64;
  const found = new Map();
  for (const file of JSON.parse(raw.subarray(start, start + length).toString('utf8')).files) {
    if (names.includes(file.path)) found.set(file.path, Buffer.from(raw.subarray(at, at + file.size)));
    at += file.size;
  }
  return found;
}

// Every file of a folder: [{ path, file }]
function walk(dir, prefix = '') {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) found.push(...walk(path.join(dir, entry.name), `${prefix}${entry.name}/`));
    else if (entry.isFile() && fits(prefix + entry.name)) found.push({ path: prefix + entry.name, file: path.join(dir, entry.name) });
  }
  return found;
}

function stampOf(ms) {
  return Number(new Date(ms).toISOString().replace(/\D/g, '').slice(0, 14));
}

// { build, bridge, size, sha256, bytes } or null. Read again when a file changed.
let held = { key: null, ui: null };
function current({ file = FILE, source = SOURCE } = {}) {
  let key;
  let make;
  try {
    const stat = fs.statSync(file);
    key = `${file} ${stat.size} ${stat.mtimeMs}`;
    make = () => fs.readFileSync(file);
  } catch (error) {
    let files;
    try { files = walk(source).map((entry) => ({ ...entry, stat: fs.statSync(entry.file) })); } catch (gone) { return null; }
    if (!files.length) return null;
    key = files.map((entry) => `${entry.path} ${entry.stat.size} ${entry.stat.mtimeMs}`).join('\n');
    const build = stampOf(Math.max(...files.map((entry) => entry.stat.mtimeMs)));
    make = () => pack({ build, files: files.map((entry) => ({ path: entry.path, data: fs.readFileSync(entry.file) })) });
  }
  if (held.key !== key) {
    held = { key, ui: null };
    try {
      const bytes = make();
      const { build, bridge } = readHeader(bytes);
      held.ui = { build, bridge, size: bytes.length, sha256: sha256(bytes), bytes };
    } catch (error) {
      console.error(`The launcher's interface could not be read: ${error.message}`);
    }
  }
  return held.ui;
}

const routes = ({ send, sendJson }, where) => [
  [/^api\/launcher\/ui(?:\/(\d{14}))?\/?$/i, (ctx, match) => {
    if (ctx.method !== 'GET' && ctx.method !== 'HEAD') return sendJson(ctx, 405, { error: 'use GET' });
    const ui = current(where);
    if (!ui || (match[1] && Number(match[1]) !== ui.build)) return sendJson(ctx, 404, { error: 'This server has no launcher pages.' });
    if (!match[1]) return sendJson(ctx, 200, { build: ui.build, bridge: ui.bridge, size: ui.size, sha256: ui.sha256 });
    return send(ctx, 200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: `"${ui.sha256.slice(0, 32)}"` }, ui.bytes);
  }],
];

module.exports = { MAGIC, FILE, pack, readHeader, read, current, routes, fits };
