'use strict';

// Offline play: a place file (.rbxl or .rbxlx) played with a game server on
// this PC. It is Radon's server software (Webserver/node/dedicated.js,
// its web server and RCC) with a Node of its own, run in folders of its own so
// it never mixes with the server the launcher plays on:
//   <root>/Offline        the server files ("offline-files", downloaded from
//                         Radon's server like the game files and swapped
//                         whole when they update), Node included
//   <root>/offline-data   its settings, games, saves, caches and logs
// The game client and RCC only run scripts signed with a key they trust. The
// real key never leaves Radon's server, so this PC makes its own once
// (offline-data/config/offline-key.pem) and patches its copies of RCC
// (Offline/Server/RCCService.exe) and of the game client
// (Client/RobloxPlayerBetaOffline.exe) to trust it, as tools/patch-studio-key.py
// does for Studio. That client copy also talks to this PC (localhost.) instead of
// Radon's server, with a settings file of its own that says so. Assets the place needs come from Radon's server
// (RBX2017_ASSET_SERVER) and stay in offline-data/cache.
// With "others can join", phones and the Xbox app on the same network can join
// at this PC's address; they need an app made for that address.
//
//   node offline.js <root>
// The program (src/game/offline.cpp) talks to this with lines of JSON:
//   to it    { "file", "assetServer", "lan" }   play this place file
//            { "stop": true }                   also when its input ends
//   from it  { "log" }  { "status" }  { "ready": { "exe", "placeId" } }  { "error" }

const crypto = require('crypto');
const dgram = require('dgram');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');

// The key blob in the 2017 exes: 1024-bit RSA, base64 (tools/patch-studio-key.py).
const BLOB_RE = /BgIAAA[A-Za-z0-9+/]{192}[A-Za-z0-9+/=]{2}/g;
const OFFLINE_CLIENT = 'RobloxPlayerBetaOffline.exe';
// The settings file the client reads, beside it, and the copy's own. The name
// keeps its length: a longer one overruns the client's buffer.
const SETTINGS = 'AppSettings.xml';
const OFFLINE_SETTINGS = 'AppSettingO.xml';
const MAX_PLACE_BYTES = 200 * 1024 * 1024;

// PUBLICKEYBLOB: BLOBHEADER (PUBLICKEYBLOB, version 2, CALG_RSA_SIGN), RSAPUBKEY
// ("RSA1", bits, exponent) and the modulus, little-endian.
function keyBlob(publicKey) {
  const jwk = publicKey.export({ format: 'jwk' });
  const modulus = Buffer.from(jwk.n, 'base64url');
  const exponent = Buffer.from(jwk.e, 'base64url');
  if (modulus.length !== 128) throw new Error('the key is not 1024-bit');
  const header = Buffer.alloc(20);
  header.writeUInt8(0x06, 0);
  header.writeUInt8(0x02, 1);
  header.writeUInt32LE(0x00002400, 4);
  header.write('RSA1', 8, 'latin1');
  header.writeUInt32LE(1024, 12);
  header.writeUInt32LE(exponent.readUIntBE(0, exponent.length), 16);
  return Buffer.concat([header, Buffer.from(modulus).reverse()]).toString('base64');
}

// Writes a file only when it differs.
function writeNew(target, data) {
  try { if (fs.readFileSync(target).equals(data)) return; } catch (error) { /* not there yet */ }
  fs.writeFileSync(`${target}.new`, data);
  fs.renameSync(`${target}.new`, target);
}

// A copy of an exe that trusts blob; change(data) for more.
function patchedCopy(source, target, blob, change = () => {}) {
  const data = fs.readFileSync(source);
  change(data);
  const text = data.toString('latin1');
  if (!text.includes(blob)) {
    const found = text.match(BLOB_RE) || [];
    if (found.length !== 1) throw new Error(`${path.basename(source)} has ${found.length} script keys, not one; it cannot be set up for offline play`);
    data.write(blob, text.indexOf(found[0]), 'latin1');
  }
  writeNew(target, data);
}

// The game client's copy: for a server on this PC, with its own settings file.
function localClient(addresses, source, target, blob) {
  patchedCopy(source, target, blob, (data) => {
    addresses.point(data, null);
    const name = data.indexOf(`\0\\${SETTINGS}\0`, 0, 'latin1');
    if (name < 0) throw new Error(`${path.basename(source)} does not name ${SETTINGS}; it cannot be set up for offline play`);
    data.write(`\\${OFFLINE_SETTINGS}`, name + 1, 'latin1');
  });
  const settings = fs.readFileSync(path.join(path.dirname(source), SETTINGS), 'latin1');
  writeNew(path.join(path.dirname(target), OFFLINE_SETTINGS), Buffer.from(addresses.pointSettings(settings, null), 'latin1'));
}

function portFree(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    socket.setTimeout(1000);
    socket.once('connect', () => { socket.destroy(); resolve(false); });
    socket.once('timeout', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(true));
  });
}

// The first of a row of UDP ports a game server can have. Windows keeps some
// to itself (Hyper-V and WSL; others after every restart), often around the
// usual one; the rest are below the range it picks those from.
const GAME_PORTS = [53640, 28640, 41640, 17640, 36640];
function canUse(port) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    socket.once('error', () => { socket.close(); resolve(false); });
    socket.bind({ port, exclusive: true }, () => socket.close(() => resolve(true)));
  });
}
async function freeGamePorts(count, firsts = GAME_PORTS) {
  for (const first of firsts) {
    let free = true;
    for (let port = first; free && port < first + count; port++) free = await canUse(port);
    if (free) return first;
  }
  throw new Error('This PC has no free port for a game server. Restart it, then try again.');
}

function offlinePlay({ root, log = () => {} }) {
  const files = path.join(root, 'Offline');
  const data = path.join(root, 'offline-data');
  const config = path.join(data, 'config');
  const statePath = path.join(config, 'offline.json');
  let server = null; // the running dedicated.js

  function state() {
    try { return JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch (error) { return { places: {} }; }
  }
  function saveState(value) {
    fs.mkdirSync(config, { recursive: true });
    fs.writeFileSync(statePath, `${JSON.stringify(value, null, 2)}\n`);
  }

  function ensureKey() {
    const file = path.join(config, 'offline-key.pem');
    let privateKey;
    try {
      privateKey = crypto.createPrivateKey(fs.readFileSync(file));
    } catch (error) {
      fs.mkdirSync(config, { recursive: true });
      privateKey = crypto.generateKeyPairSync('rsa', { modulusLength: 1024, publicExponent: 0x10001 }).privateKey;
      fs.writeFileSync(file, privateKey.export({ type: 'pkcs1', format: 'pem' }), { mode: 0o600 });
      log('Made this PC\'s key for offline games.');
    }
    return { file, blob: keyBlob(crypto.createPublicKey(privateKey)) };
  }

  function installed() {
    return fs.existsSync(path.join(files, 'Server', 'RCCService.exe')) && fs.existsSync(path.join(files, 'Webserver', 'www'));
  }

  // The key, RCC and a client copy that trust it. Done before each start:
  // the server files or the game files may have been updated since.
  function prepare() {
    if (!installed()) throw new Error('The offline server files are not downloaded yet.');
    const client = path.join(root, 'Client', 'RobloxPlayerBeta.exe');
    if (!fs.existsSync(client)) throw new Error('The game files are missing. Download them first (Settings > Storage).');
    const key = ensureKey();
    fs.copyFileSync(key.file, path.join(files, 'Server', 'rbxsig_private.pem'));
    const rcc = path.join(files, 'Server', 'RCCService.exe');
    patchedCopy(rcc, rcc, key.blob);
    const clientExe = path.join(root, 'Client', OFFLINE_CLIENT);
    localClient(require(path.join(files, 'Webserver', 'node', 'lib', 'addresses.js')), client, clientExe, key.blob);
    return { clientExe };
  }

  function env(assetServer, lan) {
    return Object.assign({}, process.env, {
      RBX2017_ROOT: data,
      RBX2017_FILES: files,
      RBX2017_ASSET_SERVER: assetServer || '',
      LEGACY_WEB_HTTPS_PORT: '0',
      LEGACY_WEB_HOSTS: lan ? '0.0.0.0,::' : '127.0.0.1,::1',
    }, process.platform === 'linux' ? { WINEPREFIX: path.join(root, 'wine') } : {});
  }

  async function waitForServer(child, seconds) {
    for (let i = 0; i < seconds * 2; i++) {
      if (child.exitCode !== null) return false;
      try {
        // Up once its game runner has reported in (joins need that).
        const response = await fetch('http://127.0.0.1/api/places', { signal: AbortSignal.timeout(2000) });
        const list = response.ok ? await response.json() : null;
        if (list && list.runner && list.runner.running) return true;
      } catch (error) { /* not up yet */ }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return false;
  }

  async function start({ assetServer, lan = false } = {}) {
    if (server && server.exitCode === null) return;
    if (!(await portFree(80))) throw new Error('Port 80 on this PC is in use (another web server?). Close it, then try again.');
    const gamePortFirst = await freeGamePorts(2);
    fs.mkdirSync(path.join(data, 'config'), { recursive: true });
    // One game at a time, no server updates, stopped soon after the player leaves.
    fs.writeFileSync(path.join(config, 'dedicated.json'), `${JSON.stringify({
      autoUpdate: false, updateCheckHours: 0, maxGames: 1, idleStopMinutes: 5, gamePortFirst, gamePortCount: 2, restartDaily: '',
    }, null, 2)}\n`);
    log('Starting the offline game server...');
    const child = spawn(process.execPath, [path.join(files, 'Webserver', 'node', 'dedicated.js')], { cwd: root, env: env(assetServer, lan), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    server = child;
    const forward = (chunk) => String(chunk).split(/\r?\n/).filter(Boolean).forEach((line) => log(`server: ${line.replace(/^\S+ \S+\s+/, '')}`));
    child.stdout.on('data', forward);
    child.stderr.on('data', forward);
    child.on('exit', (code) => { log(`The offline game server stopped (exit code ${code}).`); if (server === child) server = null; });
    if (!(await waitForServer(child, 60))) {
      stop();
      throw new Error('The offline game server did not start. The game log in Settings > About says why.');
    }
  }

  // The local server's host key (its first line that is not a # comment).
  function hostKey() {
    let text = '';
    try { text = fs.readFileSync(path.join(config, 'host-key.txt'), 'utf8'); } catch (error) { return ''; }
    return text.split(/\r?\n/).map((line) => line.trim()).find((line) => line && !line.startsWith('#')) || '';
  }

  // The place on the local server (converted for 2017 there), once per file
  // content: playing the same file again starts at once.
  async function addPlace(file) {
    const stat = fs.statSync(file);
    if (stat.size > MAX_PLACE_BYTES) throw new Error('That place file is too big (over 200 MB).');
    const bytes = fs.readFileSync(file);
    const sha = crypto.createHash('sha256').update(bytes).digest('hex');
    const saved = state();
    const known = saved.places[sha];
    if (known) {
      const list = await fetch('http://127.0.0.1/api/places', { signal: AbortSignal.timeout(10000) }).then((response) => response.json()).catch(() => null);
      if (list && Array.isArray(list.places) && list.places.some((place) => String(place.placeId) === String(known))) {
        const placesDir = path.join(files, 'Server', 'content', 'places');
        if (['rbxl', 'rbxlx'].some((ext) => fs.existsSync(path.join(placesDir, `${known}.${ext}`)))) return String(known);
        // The file went with the Offline folder: the same ID again, so its saves stay.
        log(`Adding ${path.basename(file)} again (converting it for 2017 can take a minute)...`);
        const response = await fetch(`http://127.0.0.1/api/places/${encodeURIComponent(known)}/file`, {
          method: 'POST', body: bytes, headers: { 'X-Host-Key': hostKey(), 'Content-Type': 'application/octet-stream' },
          signal: AbortSignal.timeout(10 * 60 * 1000),
        });
        if (response.ok) return String(known);
        let result = {};
        try { result = await response.json(); } catch (error) { result = {}; }
        throw new Error(result.error || `The place could not be added (HTTP ${response.status}).`);
      }
    }
    const name = path.basename(file).replace(/\.rbxlx?$/i, '').slice(0, 50) || 'Offline game';
    log(`Adding ${path.basename(file)} (converting it for 2017 can take a minute)...`);
    const response = await fetch(`http://127.0.0.1/api/places?name=${encodeURIComponent(name)}&enabled=1`, {
      method: 'POST', body: bytes, headers: { 'X-Host-Key': hostKey(), 'Content-Type': 'application/octet-stream' },
      signal: AbortSignal.timeout(10 * 60 * 1000),
    });
    let result = {};
    try { result = await response.json(); } catch (error) { result = {}; }
    const placeId = result.place && result.place.placeId;
    if (!response.ok || !placeId) throw new Error(result.error || `The place could not be added (HTTP ${response.status}).`);
    for (const note of (result.notes || []).slice(0, 5)) log(`converter: ${typeof note === 'string' ? note : JSON.stringify(note)}`);
    saved.places[sha] = String(placeId);
    saveState(saved);
    return String(placeId);
  }

  function stop() {
    if (!server || server.exitCode !== null) return;
    // dedicated.js saves the players and stops its games on "stop".
    try { server.stdin.write('stop\n'); } catch (error) { /* already closing */ }
    const child = server;
    setTimeout(() => { if (child.exitCode === null) child.kill(); }, 20000);
  }

  return { installed, prepare, start, addPlace, stop, running: () => Boolean(server && server.exitCode === null) };
}

const say = (word) => process.stdout.write(`${JSON.stringify(word)}\n`);
const log = (line) => say({ log: line });
const offline = offlinePlay({ root: path.resolve(process.argv[2]), log });
let busy = false;

async function play({ file, assetServer, lan }) {
  const { clientExe } = offline.prepare();
  say({ status: 'Starting the game server…' });
  await offline.start({ assetServer, lan: Boolean(lan) });
  say({ status: 'Adding the place…' });
  say({ ready: { exe: clientExe, placeId: await offline.addPlace(file) } });
}
function leave() {
  offline.stop();
  setInterval(() => { if (!offline.running()) process.exit(0); }, 100);
}

let text = '';
process.stdin.on('data', (chunk) => {
  text += chunk;
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n')) {
    const line = text.slice(0, at);
    text = text.slice(at + 1);
    let word = null;
    try { word = JSON.parse(line); } catch (error) { continue; }
    if (word.stop) { leave(); continue; }
    if (!word.file || busy) continue;
    busy = true;
    play(word).catch((error) => say({ error: error.message })).finally(() => { busy = false; });
  }
});
process.stdin.on('end', leave);
