'use strict';

// Sends the launcher's log and the game's log to the server after a game, and
// when the game or the launcher failed (Settings > General, Send logs). The
// server keeps them for 2 hours (Webserver/node/lib/clientlogs.js). Personal
// things are taken out first (scrub.js).
//
//   const logs = require('./logsender')({ dir, launcherLog, gameLogDirs, version, system, on, post, scrub, log });
//   logs.started()                                    once, at the start: what the last run left
//   logs.game({ startedAt, seconds, code, stopped, problem, game })
//   logs.failed('launcher', 'what happened')          'launcher' | 'join' | 'page'
//   logs.closing()                                    the launcher ends as it should
//
// Nothing here waits for anything or fails out loud. What could not be sent
// stays in the folder and goes with the next start or game, for 2 hours.

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');

const KEEP_MS = 2 * 3600 * 1000;
const PIECE = 768 * 1024;            // of one log: its first eighth and its end
const PACKED_MAX = 512 * 1024;       // what the server takes (clientlogs.js)
const MOST_WAITING = 5;
const FAILURE_GAP_MS = 60 * 1000;    // the same failure over and over is one
const GAME_LOG = /^log_([0-9A-F]{4,8})_\d+\.txt$/i;

const gzip = promisify(zlib.gzip);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A log, or its beginning and end when it is long.
async function readPiece(file, most = PIECE) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const { size } = await handle.stat();
    const read = async (from, length) => {
      const bytes = Buffer.alloc(length);
      const { bytesRead } = await handle.read(bytes, 0, length, from);
      return bytes.subarray(0, bytesRead).toString('utf8');
    };
    if (size <= most) return await read(0, size);
    const first = Math.floor(most / 8);
    return `${await read(0, first)}\n... ${size - most} bytes left out ...\n${await read(size - most + first, most - first)}`;
  } finally {
    await handle.close();
  }
}

// The launcher's log since it last started.
const thisRun = (text) => {
  const at = text.lastIndexOf(' launcher Launcher ');
  return at < 0 ? text : text.slice(text.lastIndexOf('\n', at) + 1);
};

module.exports = function logSender({ dir, launcherLog, gameLogDirs = () => [], version, system = '', on, post, scrub, log = () => {}, settleMs = 1500 }) {
  const marker = path.join(dir, 'running');
  let working = Promise.resolve();
  let lastFailure = { text: '', at: 0 };
  let jobs = 0;

  // The game's own logs written since then: one game writes log_<hex>_1.txt,
  // _2.txt and so on, Studio beside it others.
  async function gameLog(startedAt) {
    let newest = null;
    for (const folder of gameLogDirs()) {
      let names = [];
      try { names = await fs.promises.readdir(folder); } catch (error) { continue; }
      for (const name of names) {
        const found = GAME_LOG.exec(name);
        if (!found) continue;
        const stat = await fs.promises.stat(path.join(folder, name)).catch(() => null);
        if (!stat || stat.mtimeMs < startedAt - 2000 || Math.max(stat.birthtimeMs, 0) < startedAt - 2000) continue;
        if (!newest || stat.birthtimeMs < newest.born) newest = { folder, run: found[1].toUpperCase(), born: stat.birthtimeMs };
      }
      if (newest) break; // the shared folder may hold another program's
    }
    if (!newest) return '';
    const names = (await fs.promises.readdir(newest.folder)).filter((name) => { const found = GAME_LOG.exec(name); return found && found[1].toUpperCase() === newest.run; });
    const parts = [];
    for (const name of names.sort()) parts.push(`--- ${name}\n${await readPiece(path.join(newest.folder, name), Math.floor(PIECE / names.length))}`);
    return parts.join('\n');
  }

  async function pack(about, startedAt) {
    const launcher = await readPiece(launcherLog()).catch(() => '');
    const entry = Object.assign({ version, system, at: new Date().toISOString() }, about, {
      problem: about.problem ? scrub(about.problem).slice(0, 500) : undefined,
      launcherLog: scrub(thisRun(launcher)),
      gameLog: startedAt ? scrub(await gameLog(startedAt).catch(() => '')) : '',
    });
    let packed = await gzip(Buffer.from(JSON.stringify(entry), 'utf8'), { level: 9 });
    // Unusually hard to pack: half of it at a time.
    for (let most = 262144; packed.length > PACKED_MAX && most > 1024; most = Math.floor(most / 2)) {
      for (const key of ['launcherLog', 'gameLog']) if (entry[key].length > most) entry[key] = `... shortened ...\n${entry[key].slice(-most)}`;
      packed = await gzip(Buffer.from(JSON.stringify(entry), 'utf8'), { level: 9 });
    }
    return packed;
  }

  async function waiting() {
    const names = (await fs.promises.readdir(dir).catch(() => [])).filter((name) => /^\d{13}\.gz$/.test(name)).sort();
    const fresh = [];
    for (const name of names) {
      if (Date.now() - Number(name.slice(0, 13)) > KEEP_MS || !on()) await fs.promises.rm(path.join(dir, name), { force: true });
      else fresh.push(name);
    }
    for (const name of fresh.splice(0, Math.max(0, fresh.length - MOST_WAITING))) await fs.promises.rm(path.join(dir, name), { force: true });
    return fresh;
  }

  async function flush() {
    for (const name of await waiting()) {
      const file = path.join(dir, name);
      try {
        await post(await fs.promises.readFile(file));
      } catch (error) {
        // No connection, or a server that is busy: later. Anything else (an
        // older server, too many): never.
        if (error.offline || error.status >= 500 || !error.status) return;
      }
      await fs.promises.rm(file, { force: true });
    }
  }

  // One thing after the other, on nobody's time.
  function soon(job) {
    jobs += 1;
    working = working.then(job).catch((error) => log(`Logs were not sent: ${error.message}`)).then(() => { jobs -= 1; });
    return working;
  }

  function keep(about, startedAt = 0) {
    if (!on()) return Promise.resolve();
    return soon(async () => {
      if (startedAt) await pause(settleMs); // the game's last lines
      const packed = await pack(about, startedAt);
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(path.join(dir, `${Date.now()}.gz`), packed);
      await flush();
    });
  }

  function failed(kind, text) {
    const said = String(text || '');
    if (said === lastFailure.text && Date.now() - lastFailure.at < FAILURE_GAP_MS) return Promise.resolve();
    lastFailure = { text: said, at: Date.now() };
    return keep({ kind, end: 'failed', problem: said });
  }

  return {
    started() {
      let crashed = false;
      try {
        // Left from before the PC started: it was shut down, nothing crashed.
        const left = fs.statSync(marker, { throwIfNoEntry: false });
        crashed = Boolean(left) && left.mtimeMs > Date.now() - os.uptime() * 1000;
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(marker, '');
      } catch (error) { /* a full disk: nothing to say about the last run */ }
      return crashed ? keep({ kind: 'launcher', end: 'crashed', problem: 'The launcher did not close as it should.' }) : soon(flush);
    },
    game({ startedAt, seconds, code, stopped, problem, game }) {
      const end = problem ? 'failed' : stopped || code === 0 ? 'closed' : 'crashed';
      return keep({
        kind: 'game', end, problem: problem || undefined, code: code === undefined ? null : code, seconds: Math.round(seconds || 0),
        game: game ? { placeId: game.placeId ? String(game.placeId) : null, name: String(game.name || '').slice(0, 100) } : null,
      }, startedAt);
    },
    failed,
    closing() { try { fs.rmSync(marker, { force: true }); } catch (error) { /* then the next start says so */ } },
    sending: () => jobs > 0,
  };
};
module.exports.PACKED_MAX = PACKED_MAX;
