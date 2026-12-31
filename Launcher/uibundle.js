'use strict';

// Which interface the window shows: the pages packed into this launcher
// (renderer/), or newer ones from the server (Webserver/node/lib/launcherui.js),
// fetched in the background and kept in the launcher's app data (ui\).
//
// The interface can start programs through the bridge (preload.js), so one from
// the server is taken only when
//   - it comes from the server the launcher is set to, over https (or this PC),
//   - it is signed with the project's key (without a signature: this PC only),
//   - every file in it is the one the signed list names,
//   - it is newer than the pages in this launcher, and works with its bridge.
// All of it is checked again each time it is read from the disk. One that does
// not get ready (broken()) is never shown again: the one before it takes over,
// then the launcher's own.
//
// No Electron here, so it can be tested with plain Node.
//
//   const ui = require('./uibundle')({ dir, ownDir, ownBuild, bridge, log })
//   ui.choose(server)        the newest usable one -> { build, source: 'server' | 'own' }
//   ui.file('/index.html')   a file of the chosen one -> { type, data } or null
//   await ui.check(server)   asks the server -> 'none' | 'same' | 'new' | 'bridge'
//   ui.works() / ui.broken() the chosen one got ready / did not

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAMkcUrw3x7o0UwJlMv2+lFkUPP6pUBgwzCPUVoq4G4Jc=
-----END PUBLIC KEY-----
`;
const MAGIC = Buffer.from('RADONUI1\n');
const MAX_BYTES = 12 * 1048576; // as sent
const MAX_UNPACKED = 48 * 1048576;
const NAME = /^(?:[a-z0-9][a-z0-9._-]*\/)*[a-z0-9][a-z0-9._-]*$/i;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
};

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const isBuild = (value) => /^\d{14}$/.test(String(value));

// Where an interface may come from: 'https', 'local' (this PC) or null.
function sourceKind(address) {
  let url;
  try { url = new URL(address); } catch (error) { return null; }
  if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && /^https?:$/.test(url.protocol)) return 'local';
  return url.protocol === 'https:' ? 'https' : null;
}

// A bundle -> { build, bridge, signed, files: Map(name -> { type, data }) }, or
// throws why it is refused.
function open(bytes, publicKey = PUBLIC_KEY) {
  const raw = zlib.brotliDecompressSync(bytes, { maxOutputLength: MAX_UNPACKED });
  if (raw.length < MAGIC.length + 4 || !raw.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('it is not an interface');
  const length = raw.readUInt32BE(MAGIC.length);
  let at = MAGIC.length + 4;
  const headerBytes = raw.subarray(at, at + length);
  const signature = raw.subarray(at + length, at + length + 64);
  at += length + 64;
  if (headerBytes.length !== length || signature.length !== 64) throw new Error('it is damaged');
  const signed = crypto.verify(null, headerBytes, publicKey, signature);
  if (!signed && signature.some((byte) => byte !== 0)) throw new Error('its signature is wrong');
  const header = JSON.parse(headerBytes.toString('utf8'));
  if (header.kind !== 'launcher-ui' || header.format !== 1 || !isBuild(header.build) || !Number.isInteger(header.bridge) || !Array.isArray(header.files)) throw new Error('it is of an unknown kind');
  const files = new Map();
  for (const entry of header.files) {
    const type = NAME.test(String(entry.path)) && !entry.path.includes('..') ? TYPES[path.posix.extname(entry.path).toLowerCase()] : null;
    if (!type || !Number.isInteger(entry.size) || entry.size < 0) throw new Error('it has a file that does not belong there');
    const data = raw.subarray(at, at + entry.size);
    at += entry.size;
    if (data.length !== entry.size || sha256(data) !== entry.sha256) throw new Error(`it is damaged (${entry.path})`);
    files.set(entry.path, { type, data });
  }
  if (at !== raw.length || !files.has('index.html')) throw new Error('it is damaged');
  return { build: Number(header.build), bridge: header.bridge, signed, files };
}

module.exports = function uiBundles({ dir, ownDir, ownBuild = null, bridge, log = () => {}, publicKey = PUBLIC_KEY, fetchFrom = (...args) => fetch(...args) }) {
  // Without a build number of its own (run from source) only its own pages show.
  const takesOthers = isBuild(ownBuild);
  const stateFile = path.join(dir, 'state.json');
  // broken: builds that did not get ready; from: where the unsigned ones came
  // from; worked: the last one that did; missed: one that did before, and not
  // the last time.
  let state = {};
  try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')) || {}; } catch (error) { /* first start */ }
  state = {
    broken: (Array.isArray(state.broken) ? state.broken : []).filter(isBuild).map(Number),
    from: state.from && typeof state.from === 'object' ? state.from : {},
    worked: Number(state.worked) || null,
    missed: Number(state.missed) || null,
  };
  const skipped = new Set(); // until the launcher starts again
  let chosen = { build: ownBuild ? Number(ownBuild) : null, source: 'own', files: null };
  let tooOld = false; // the server's interface needs a newer launcher
  let checking = null;

  const fileOf = (build) => path.join(dir, `${build}.bundle`);
  function save() {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${stateFile}.new`, `${JSON.stringify(state, null, 2)}\n`);
    fs.renameSync(`${stateFile}.new`, stateFile);
  }

  function builds() {
    let names = [];
    try { names = fs.readdirSync(dir); } catch (error) { return []; }
    return names.map((name) => /^(\d{14})\.bundle$/.exec(name)).filter(Boolean).map((match) => Number(match[1])).sort((a, b) => b - a);
  }

  // May this one show, for a launcher set to this server?
  function refused(ui, server, from) {
    if (ui.build <= Number(ownBuild)) return 'it is not newer than the launcher\'s own';
    if (state.broken.includes(ui.build) || skipped.has(ui.build)) return 'it did not start before';
    if (ui.bridge > bridge) return 'it needs a newer launcher';
    if (!ui.signed && !(sourceKind(server) === 'local' && from === server)) return 'it is not signed';
    return null;
  }

  function choose(server) {
    chosen = { build: ownBuild ? Number(ownBuild) : null, source: 'own', files: null };
    if (!takesOthers) return chosen;
    for (const build of builds()) {
      if (build <= Number(ownBuild)) { fs.rmSync(fileOf(build), { force: true }); continue; }
      try {
        const ui = open(fs.readFileSync(fileOf(build)), publicKey);
        if (ui.build !== build) throw new Error('it is another build');
        if (refused(ui, server, state.from[build])) continue;
        chosen = { build, source: 'server', files: ui.files };
        return chosen;
      } catch (error) {
        log(`The interface ${build} was removed: ${error.message}.`);
        fs.rmSync(fileOf(build), { force: true });
      }
    }
    return chosen;
  }

  function file(address) {
    let name;
    try { name = decodeURIComponent(String(address || '')).replace(/^\/+/, '') || 'index.html'; } catch (error) { return null; }
    if (!NAME.test(name) || name.includes('..')) return null;
    if (chosen.files) return chosen.files.get(name) || null;
    const type = TYPES[path.posix.extname(name).toLowerCase()];
    if (!type) return null;
    try { return { type, data: fs.readFileSync(path.join(ownDir, ...name.split('/'))) }; } catch (error) { return null; }
  }

  async function ask(server) {
    if (!takesOthers) return 'none';
    if (!sourceKind(server)) return 'none'; // plain http from another PC
    const get = async (route, timeout) => {
      const response = await fetchFrom(`${server}/api/launcher/ui${route}`, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeout) });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`the server answered HTTP ${response.status}`);
      return response;
    };
    const answer = await get('', 10000);
    if (!answer) { tooOld = false; return 'none'; }
    const offer = await answer.json();
    if (!isBuild(offer.build) || !Number.isInteger(offer.bridge) || !/^[0-9a-f]{64}$/.test(String(offer.sha256)) || !(offer.size > 0 && offer.size <= MAX_BYTES)) throw new Error('the server\'s answer makes no sense');
    const build = Number(offer.build);
    tooOld = build > Number(ownBuild) && offer.bridge > bridge;
    if (tooOld) return 'bridge';
    if (build <= Number(ownBuild) || state.broken.includes(build) || skipped.has(build)) return 'none';
    if (chosen.source === 'server' && build <= chosen.build) return 'same';
    if (builds().includes(build)) return 'new'; // fetched before, shown from the next quiet moment on
    const response = await get(`/${build}`, 5 * 60000);
    if (!response) return 'none'; // changed meanwhile: next time
    if (Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('it is too big');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length !== offer.size || sha256(bytes) !== offer.sha256) throw new Error('it arrived damaged');
    const ui = open(bytes, publicKey);
    const no = ui.build !== build ? 'it is another build than the server said' : refused(ui, server, server);
    if (no) throw new Error(no);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${fileOf(build)}.new`, bytes);
    fs.renameSync(`${fileOf(build)}.new`, fileOf(build));
    if (!ui.signed) state.from[build] = server;
    save();
    log(`A new interface is here (${build}, ${Math.round(bytes.length / 1024)} KB).`);
    return 'new';
  }

  // Never throws: a server without one, or none reached, leaves all as it is.
  function check(server) {
    if (!checking) {
      checking = ask(server).catch((error) => {
        log(`The server's interface was not taken: ${error.message}.`);
        return 'none';
      }).finally(() => { checking = null; });
    }
    return checking;
  }

  function works() {
    if (chosen.source !== 'server') return;
    if (state.missed === chosen.build) { state.missed = null; save(); }
    if (state.worked === chosen.build) return;
    // This one, and the one that worked before it.
    const keep = new Set([chosen.build, state.worked]);
    for (const build of builds()) {
      if (build < chosen.build && !keep.has(build)) { fs.rmSync(fileOf(build), { force: true }); delete state.from[build]; }
    }
    state.worked = chosen.build;
    state.broken = state.broken.filter((build) => build > chosen.build).slice(-10);
    save();
  }

  function broken() {
    if (chosen.source !== 'server') return false;
    log(`The interface ${chosen.build} did not start. Going back to the one before it.`);
    skipped.add(chosen.build);
    // One that worked before gets a second chance (a very slow start).
    if (state.worked === chosen.build && state.missed !== chosen.build) {
      state.missed = chosen.build;
      save();
      return true;
    }
    state.broken = [...new Set([...state.broken, chosen.build])].slice(-10);
    if (state.worked === chosen.build) state.worked = null;
    save();
    fs.rmSync(fileOf(chosen.build), { force: true });
    return true;
  }

  return { choose, file, check, works, broken, current: () => ({ build: chosen.build, source: chosen.source }), tooOld: () => tooOld };
};

Object.assign(module.exports, { open, sourceKind, PUBLIC_KEY, MAX_BYTES });
