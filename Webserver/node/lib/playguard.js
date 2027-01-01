'use strict';

// Which players' games are protected against script executors. The launcher
// does the protecting (Launcher/guard.js); this is where it says so:
//
//   POST /api/launcher/guard { ticket, state: "start", platform, files }
//        before the game starts -> { required, pass, everySeconds }, or
//        { error, repair: true } when its game files are not ours. Radon Player
//        also sends program: { version, files }, its own files, which have to
//        be the released ones (programs.json)
//   POST /api/launcher/guard { pass, state: "on"|"found"|"lost"|"off"|"tampered"|"end", finding, detail }
//        every 20 seconds while the game runs, and when something happens
//        -> { ok, settings: the revision of the game settings (lib/gamesettings.js) }
//   GET  /api/launcher/guard/sample?pass=&sha256=   -> { wanted }
//   POST /api/launcher/guard/sample?pass=&kind=&name=&sha256=   what it found (lib/samples.js)
//
// "tampered" (the protection itself was changed or blocked) locks the account
// (lib/moderation.js lockDown) until an admin lifts it; a game that goes on without
// its protection three times in a day locks it for a day. A locked account's calls get 423 { locked: true, error }.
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
const SAMPLE_MS = 10 * 60 * 1000; // after a finding
const DAY = 24 * 60 * 60 * 1000;
const KEEP_MS = 24 * 60 * 60 * 1000;
const PLATFORMS = ['win32', 'linux', 'darwin'];
const PHONES = ['android', 'iphone', 'ipad'];
const LOG = path.join(__dirname, '..', 'logs', 'server.log');

const TEXT = {
  none: 'Restart the launcher to update it, then play again.',
  silent: "The game's protection stopped. Restart the launcher and play again.",
  found: 'Another program was changing your game.',
  tampered: "The game's protection was changed.",
  program: 'Radon Player was changed on this PC. Install it again from www.rbx2017.com.',
};

const upSince = Date.now();
const watches = new Map(); // userId -> { platform, started, lastBeat, state, ours: Radon Player, foundAt, name }
const gaps = new Map(); // userId -> times their game went on without its protection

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

// The player programs this server knows: { "<version>": { "windows"|"linux": { "<file>": sha256 } } }.
// Written by tools/publish-release.js with every release. An unknown version (one
// still being tested) is not judged.
let programs = null;
function changedProgram(platform, program) {
  if (programs === null) programs = core.readJsonFile(process.env.RADON_PROGRAMS || path.join(__dirname, 'programs.json')) || {};
  const released = programs[String(program.version)];
  const ours = released && released[platform === 'linux' ? 'linux' : 'windows'];
  if (!ours) return null;
  const given = program.files && typeof program.files === 'object' ? program.files : {};
  return Object.keys(ours).find((name) => ours[name] !== String(given[name] || '')) || null;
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
  const ours = Boolean(body.program && typeof body.program === 'object');
  const strange = ours ? changedProgram(platform, body.program) : null;
  if (strange) {
    log(`${identity.name} (${identity.userId}): ${strange} of Radon Player ${line(body.program.version, 20)} is not the released one`);
    flag(identity.userId, 'program', `${strange} of Radon Player is not the released one`);
    return { error: TEXT.program };
  }
  if (platform === 'win32') {
    const changed = await changedFile(body.files);
    if (changed) {
      log(`${identity.name} (${identity.userId}): ${changed} is not the one from this server`);
      if ((required() || ours) && changed.toLowerCase() === 'd3d11.dll') return { error: 'The game graphics have changed. Press Play again.' };
      if (required() || ours) return { error: 'The game files on this PC were changed. Download them again (Settings > Storage).', repair: true };
    }
  }
  const started = Date.now();
  watches.set(identity.userId, { platform, started, lastBeat: started, state: 'on', name: identity.name, ours });
  return { required: required(), everySeconds: EVERY_SECONDS, pass: `${identity.userId}.${platform}.${started}.${accounts.mac(passText(identity.userId, platform, started))}`, settings: revision(identity.userId) };
}

const revision = (userId) => (userId > 0 ? require('./gamesettings').of(userId).revision : 0);

// For the admins. Guests have no account to act on.
function flag(userId, kind, detail, action = 'report') {
  if (userId > 0) require('./moderation').cheating({ userId, check: 'client', action, kind, detail }, null);
}

// The ban or lock on the account a pass or a join ticket is for, or null.
const banOn = (userId) => require('./moderation').activeBan(userId);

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
  if (watch.state !== 'tampered' && ['found', 'lost', 'off', 'tampered'].includes(body.state)) watch.state = body.state;
  const finding = body.finding && typeof body.finding === 'object' ? { kind: line(body.finding.kind, 20), detail: line(body.finding.detail, 200) } : null;
  if (finding || body.state === 'tampered') watch.foundAt = Date.now();
  if (finding || ['lost', 'off', 'tampered'].includes(body.state)) {
    log(`${watch.name || 'player'} (${pass.userId}): ${body.state}${finding ? `, ${finding.kind}: ${finding.detail}` : ''}${body.detail ? `, ${line(body.detail, 200)}` : ''}`);
  }
  // A guest's game is closed all the same.
  if (body.state === 'found') flag(pass.userId, finding ? finding.kind : 'stopped', finding ? finding.detail : 'the protection was stopped while playing', 'kick');
  else if (body.state === 'lost') flag(pass.userId, finding ? finding.kind : 'stopped', finding ? finding.detail : 'the protection was stopped while playing');
  else if (body.state === 'tampered' && pass.userId > 0) require('./moderation').lockDown(pass.userId, `the protection was changed: ${finding ? finding.detail : line(body.detail, 200) || 'no details'}`);
  return { ok: true, settings: revision(pass.userId) };
}

// What the protection found, on its way here: only for a player whose game it
// has just found something in. -> { userId, name, platform } or null.
function sampleFrom(text) {
  const pass = readPass(text);
  const watch = pass && watches.get(pass.userId);
  if (!watch || watch.started !== pass.started || !watch.foundAt || Date.now() - watch.foundAt > SAMPLE_MS) return null;
  return { userId: pass.userId, name: watch.name || '', platform: pass.platform };
}

// A player on something the launcher does not protect: "android", "xbox"...
// (kicks() compares a phone with what the player's engine says.)
function exempt(userId, platform) {
  prune();
  watches.set(Number(userId), { platform, started: Date.now(), lastBeat: Date.now(), state: 'on' });
}

// Why a player may not be in a game now, or null.
function problem(userId) {
  const watch = watches.get(Number(userId));
  if (watch && watch.state === 'found') return TEXT.found;
  if (watch && watch.state === 'tampered') return TEXT.tampered;
  if (!required() && !(watch && watch.ours)) return null;
  // After a restart, launchers get a moment to be heard again.
  if (!watch) return Date.now() - upSince < SILENT_MS ? null : TEXT.none;
  if (watch.state === 'posing') return TEXT.none;
  if (watch.platform !== 'win32') return null;
  return watch.state !== 'on' || Date.now() - watch.lastBeat > SILENT_MS ? TEXT.silent : null;
}

// For players in a game server. One whose Radon Player went quiet while the
// game goes on is flagged; the third time in a day locks the account for a day.
// systems: what their engines say they run on (lib/anticheat.js). The Windows
// game with a phone's word is one that wants to go without the protection.
function kicks(userIds, systems = new Map()) {
  for (const userId of userIds) {
    const watch = watches.get(Number(userId));
    if (!watch || watch.state === 'posing' || !PHONES.includes(watch.platform) || systems.get(Number(userId)) !== 'Win32') continue;
    watch.state = 'posing';
    log(`${watch.name || 'player'} (${userId}): says ${watch.platform}, but runs the Windows game`);
    flag(Number(userId), 'posing', `joined as ${watch.platform}, but runs the Windows game`);
  }
  const out = userIds.map((userId) => ({ userId, reason: problem(userId) })).filter((entry) => entry.reason);
  for (const { userId, reason } of out) {
    const watch = watches.get(Number(userId));
    if (reason !== TEXT.silent || !watch.ours || watch.told) continue;
    watch.told = true;
    const times = [...(gaps.get(Number(userId)) || []).filter((at) => Date.now() - at < DAY), Date.now()];
    gaps.set(Number(userId), times);
    log(`${watch.name || 'player'} (${userId}): the game went on without its protection`);
    if (times.length >= 3 && Number(userId) > 0) require('./moderation').lockDown(userId, 'the game went on without its protection three times in a day', 1);
    else flag(Number(userId), 'silent', 'the game went on without its protection');
  }
  return out;
}

module.exports = { readPass, banOn, sampleFrom, start, beat, exempt, problem, kicks, required, knownGames, filesInZip, EVERY_SECONDS };
