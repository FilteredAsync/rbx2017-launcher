'use strict';

// Which players' games are protected against script executors. The launcher
// does the protecting (Launcher/guard.js); this is where it says so:
//
//   POST /api/launcher/guard { ticket, state: "start", platform, files }
//        before the game starts -> { required, pass, everySeconds }, or
//        { error, repair: true } when its game files are not ours
//   POST /api/launcher/guard { pass, state: "on"|"found"|"lost"|"off"|"end", finding, detail }
//        every 20 seconds while the game runs, and when something happens
//
// Game servers ask about a player when they join (/game/join-check) and every
// few seconds after that (/game/anticheat): problem() is why they have to go.
// The launcher's word is all there is: one that lies gets past this, and then
// the game servers' own checks (lib/anticheat.js) are what is left.
//
// Windows only: the 2017 client on Linux runs in Wine, and phones and the
// Xbox app have their own (exempt()).

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const core = require('./core');
const accounts = require('./accounts');

const EVERY_SECONDS = 20;
const SILENT_MS = 100 * 1000;
const KEEP_MS = 24 * 60 * 60 * 1000;
const PLATFORMS = ['win32', 'linux', 'darwin'];
const LOG = path.join(__dirname, '..', 'logs', 'server.log');

const TEXT = {
  none: 'Restart the launcher to update it, then play again.',
  silent: "The game's protection stopped. Restart the launcher and play again.",
  found: 'Another program was changing your game.',
};

const upSince = Date.now();
const watches = new Map(); // userId -> { platform, started, lastBeat, state }

const line = (value, length) => String(value === undefined || value === null ? '' : value).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, length);
const log = (text) => core.appendLog(LOG, `${core.gmdate()}  protection: ${text}`, 5 * 1024 * 1024);

function required() {
  if (core.OFFLINE || core.assetConfig().allowNamedJoins === true) return false;
  return require('./moderation').settings().protection;
}

function prune() {
  for (const [userId, watch] of watches) if (Date.now() - watch.lastBeat > KEEP_MS) watches.delete(userId);
}

// --- the game files ------------------------------------------------------------------------

// { name in lower case -> bytes } of the files in a zip whose path matches:
// the pattern's first group is the name.
async function filesInZip(file, pattern) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const read = async (at, length) => {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, at);
      return buffer.subarray(0, bytesRead);
    };
    const { size } = await handle.stat();
    const tail = await read(Math.max(0, size - 66000), Math.min(size, 66000));
    const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
    if (end < 0) throw new Error('not a zip file');
    const list = await read(tail.readUInt32LE(end + 16), tail.readUInt32LE(end + 12));
    const out = {};
    for (let at = 0; at + 46 <= list.length && list.readUInt32LE(at) === 0x02014b50;) {
      const nameLength = list.readUInt16LE(at + 28);
      const name = list.toString('utf8', at + 46, at + 46 + nameLength);
      const match = pattern.exec(name);
      if (match) {
        const start = list.readUInt32LE(at + 42);
        const head = await read(start, 30);
        const data = await read(start + 30 + head.readUInt16LE(26) + head.readUInt16LE(28), list.readUInt32LE(at + 20));
        out[match[1].toLowerCase()] = list.readUInt16LE(at + 10) === 0 ? data
          : await new Promise((resolve, reject) => zlib.inflateRaw(data, (error, bytes) => (error ? reject(error) : resolve(bytes))));
      }
      at += 46 + nameLength + list.readUInt16LE(at + 30) + list.readUInt16LE(at + 32);
    }
    return out;
  } finally {
    await handle.close();
  }
}

// The games this server hands out, as { name in lower case: sha256 }: the one of
// today, and the one with two clients for launchers from before 3.1.0 (see
// Launcher/gamefiles.js). [] when it has none.
const PACKAGES = ['game-files.zip', 'client-files.zip'];
const known = new Map(); // file -> { key, hashes }
async function programsIn(file) {
  try {
    const programs = Object.entries(await filesInZip(file, /^Client\/([^/]+\.(?:exe|dll))$/i));
    return programs.length ? Object.fromEntries(programs.map(([name, bytes]) => [name, crypto.createHash('sha256').update(bytes).digest('hex')])) : null;
  } catch (error) {
    log(`could not read the game files in ${file}: ${error.message}`);
    return null;
  }
}
async function knownGames() {
  const games = await Promise.all(PACKAGES.map((name) => {
    const file = core.rootPath('downloads', name);
    let stat;
    try { stat = fs.statSync(file); } catch (error) { return null; }
    const key = `${stat.size} ${stat.mtimeMs}`;
    if (!known.has(file) || known.get(file).key !== key) known.set(file, { key, hashes: programsIn(file) });
    return known.get(file).hashes;
  }));
  return games.filter(Boolean);
}

// The first of a player's files that is not ours, or null. d3d11.dll is there
// with the game graphics on, and has to be this server's (lib/shaders.js).
async function changedFile(files) {
  const games = await knownGames();
  if (!games.length) return null;
  const shaders = require('./shaders').info();
  const given = Object.entries(files && typeof files === 'object' ? files : {}).slice(0, 10);
  if (!given.some(([name]) => /\.exe$/i.test(name))) return 'the game';
  const others = games.map((game) => {
    const ours = Object.assign({}, game, { 'd3d11.dll': shaders ? shaders.sha256 : null });
    return given.find(([name, hash]) => ours[name.toLowerCase()] !== String(hash));
  });
  return others.every(Boolean) ? line(others[0][0], 60) : null;
}

// --- what launchers say ----------------------------------------------------------------------

const passText = (userId, platform, started) => `guard.${userId}.${platform}.${started}`;
function readPass(pass) {
  const match = /^(-?\d{1,15})\.([a-z0-9]{1,10})\.(\d{13})\.([A-Za-z0-9_-]{32})$/.exec(String(pass || ''));
  if (!match || !accounts.checkMac(passText(match[1], match[2], match[3]), match[4])) return null;
  return { userId: Number(match[1]), platform: match[2], started: Number(match[3]) };
}

// identity: { userId, name } the join ticket is for.
async function start(identity, body) {
  prune();
  const platform = PLATFORMS.includes(body.platform) ? body.platform : 'win32';
  if (platform === 'win32') {
    const changed = await changedFile(body.files);
    if (changed) {
      log(`${identity.name} (${identity.userId}): ${changed} is not the one from this server`);
      if (required() && changed.toLowerCase() === 'd3d11.dll') return { error: 'The game graphics have changed. Press Play again.' };
      if (required()) return { error: 'The game files on this PC were changed. Download them again (Settings > Storage).', repair: true };
    }
  }
  const started = Date.now();
  watches.set(identity.userId, { platform, started, lastBeat: started, state: 'on', name: identity.name });
  return { required: required(), everySeconds: EVERY_SECONDS, pass: `${identity.userId}.${platform}.${started}.${accounts.mac(passText(identity.userId, platform, started))}` };
}

// A running game's word. -> { ok } or null for a pass that is not ours.
function beat(body) {
  const pass = readPass(body.pass);
  if (!pass) return null;
  let watch = watches.get(pass.userId);
  if (watch && watch.started > pass.started) return { ok: false }; // the player started another game since
  if (body.state === 'end') {
    watches.delete(pass.userId);
    return { ok: true };
  }
  // Not known after a restart of this server.
  if (!watch) {
    watch = { platform: pass.platform, started: pass.started, state: 'on' };
    watches.set(pass.userId, watch);
  }
  watch.lastBeat = Date.now();
  if (['found', 'lost', 'off'].includes(body.state)) watch.state = body.state;
  const finding = body.finding && typeof body.finding === 'object' ? { kind: line(body.finding.kind, 20), detail: line(body.finding.detail, 200) } : null;
  if (finding || body.state === 'lost' || body.state === 'off') {
    log(`${watch.name || 'player'} (${pass.userId}): ${body.state}${finding ? `, ${finding.kind}: ${finding.detail}` : ''}${body.detail ? `, ${line(body.detail, 200)}` : ''}`);
  }
  // Guests have no account to act on; their game is closed all the same.
  if (pass.userId > 0 && (body.state === 'found' || body.state === 'lost')) {
    require('./moderation').cheating({
      userId: pass.userId, check: 'client', action: body.state === 'found' ? 'kick' : 'report',
      kind: finding ? finding.kind : 'stopped', detail: finding ? finding.detail : 'the protection was stopped while playing',
    }, null);
  }
  return { ok: true };
}

// A player on something the launcher does not protect: "Android", "Xbox"...
function exempt(userId, platform) {
  prune();
  watches.set(Number(userId), { platform, started: Date.now(), lastBeat: Date.now(), state: 'on' });
}

// Why a player may not be in a game now, or null.
function problem(userId) {
  const watch = watches.get(Number(userId));
  if (watch && watch.state === 'found') return TEXT.found;
  if (!required()) return null;
  // After a restart, launchers get a moment to be heard again.
  if (!watch) return Date.now() - upSince < SILENT_MS ? null : TEXT.none;
  if (watch.platform !== 'win32') return null;
  return watch.state !== 'on' || Date.now() - watch.lastBeat > SILENT_MS ? TEXT.silent : null;
}

const kicks = (userIds) => userIds.map((userId) => ({ userId, reason: problem(userId) })).filter((entry) => entry.reason);

module.exports = { start, beat, exempt, problem, kicks, required, knownGames, filesInZip, EVERY_SECONDS };
