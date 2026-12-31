'use strict';

// Logs that launchers send after a game or a failure (Launcher/logsender.js),
// for the host to look at on /manage > Server > Player logs.
//
//   POST /api/launcher/logs                  gzip of { version, system, kind, end, problem, code, seconds,
//                                            game: { placeId, name }, launcherLog, gameLog } -> { ok }
//   GET  /api/manage/client-logs             { keepMinutes, logs: [{ id, at, name, userId, version, ... size }] }
//   GET  /api/manage/client-logs/<id>        one, with its texts
//   GET  /api/manage/client-logs/<id>/file   the same as a text file
//
// Each is deleted 2 hours after it came, also when the server was off
// meanwhile. Who sends too many, and too much in all, pushes out older ones:
//
//   data/client-logs/<time>-<id>.gz     as it came
//   data/client-logs/<time>-<id>.json   the line in the list

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const core = require('./core');

const DIR = core.rootPath('Webserver', 'node', 'data', 'client-logs');
const KEEP_MS = 2 * 3600 * 1000;
const PACKED_MAX = 512 * 1024;
const TEXT_MAX = 8 * 1024 * 1024;     // unpacked
const EACH = 12;                      // of one player or address, within the 2 hours
const MOST = 300;
const MOST_BYTES = 60 * 1024 * 1024;
const LIST_BYTES = 500;               // what a line in the list may take of that
const NAME = /^(\d{13})-([0-9a-f]{16})\.(gz|json)$/;
const KINDS = ['game', 'join', 'launcher', 'page'];
const ENDS = ['closed', 'crashed', 'failed'];

const oneLine = (text, max) => String(text === undefined || text === null ? '' : text).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const number = (value, max) => (Number.isFinite(value) ? Math.max(-max, Math.min(max, Math.round(value))) : null);
const unpack = (bytes) => new Promise((resolve, reject) => {
  zlib.gunzip(bytes, { maxOutputLength: TEXT_MAX }, (error, text) => (error ? reject(error) : resolve(text)));
});

module.exports = function clientLogs({ dir = DIR, now = Date.now, keepMs = KEEP_MS, each = EACH, most = MOST, mostBytes = MOST_BYTES } = {}) {
  let list = null; // [{ id, time, size, from, ...the line }], oldest first
  let timer = null;

  const fileOf = (entry, kind) => path.join(dir, `${entry.time}-${entry.id}.${kind}`);

  function drop(entry) {
    for (const kind of ['gz', 'json']) try { fs.rmSync(fileOf(entry, kind), { force: true }); } catch (error) { /* in use: the next round */ }
  }

  function load() {
    if (list) return list;
    list = [];
    let names = [];
    try { names = fs.readdirSync(dir); } catch (error) { return list; }
    for (const name of names) {
      const found = NAME.exec(name);
      if (!found) continue;
      const entry = { time: Number(found[1]), id: found[2] };
      if (found[3] === 'gz') { if (!fs.existsSync(fileOf(entry, 'json'))) drop(entry); continue; }
      const line = core.readJsonFile(path.join(dir, name));
      let size = 0;
      try { size = fs.statSync(fileOf(entry, 'gz')).size; } catch (error) { /* gone */ }
      if (!line || !size) { drop(entry); continue; }
      list.push(Object.assign({}, line, entry, { size, from: line.userId ? `u${line.userId}` : '' }));
    }
    list.sort((a, b) => a.time - b.time);
    return list;
  }

  // A clock that was set back must not keep them for longer.
  function tidy() {
    const time = now();
    list = load().filter((entry) => {
      if (time - entry.time < keepMs && entry.time <= time + 60000) return true;
      drop(entry);
      return false;
    });
    if (list.length && !timer) {
      timer = setInterval(tidy, 60 * 1000);
      if (timer.unref) timer.unref();
    } else if (!list.length && timer) {
      clearInterval(timer);
      timer = null;
    }
    return list;
  }

  function take(entry) {
    list.splice(list.indexOf(entry), 1);
    drop(entry);
  }

  async function add(bytes, { from, player = null }) {
    let sent = null;
    try { sent = JSON.parse((await unpack(bytes)).toString('utf8')); } catch (error) { /* below */ }
    if (!sent || typeof sent !== 'object' || (typeof sent.launcherLog !== 'string' && typeof sent.gameLog !== 'string')) return { status: 400, error: 'That is not a log.' };
    tidy();
    const line = {
      userId: player ? player.userId : null, name: player ? player.name : 'Guest',
      version: oneLine(sent.version, 20), system: oneLine(sent.system, 60),
      kind: KINDS.includes(sent.kind) ? sent.kind : 'launcher', end: ENDS.includes(sent.end) ? sent.end : 'failed',
      problem: oneLine(sent.problem, 300), code: number(sent.code, 2 ** 32), seconds: number(sent.seconds, 1e7),
      game: sent.game && typeof sent.game === 'object' ? { placeId: /^\d{1,15}$/.test(String(sent.game.placeId)) ? String(sent.game.placeId) : null, name: oneLine(sent.game.name, 100) } : null,
    };
    const sender = player ? `u${player.userId}` : `a${from}`;
    const mine = list.filter((entry) => entry.from === sender);
    if (mine.length >= each) take(mine[0]);
    // Full: the one who sent the most loses his oldest.
    const total = () => list.reduce((sum, entry) => sum + entry.size + LIST_BYTES, bytes.length + LIST_BYTES);
    while (list.length && (list.length >= most || total() > mostBytes)) {
      const by = new Map();
      for (const entry of list) by.set(entry.from, (by.get(entry.from) || 0) + entry.size + mostBytes / most);
      const top = [...by].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
      take(list.find((entry) => entry.from === top));
    }
    const entry = { time: now(), id: crypto.randomBytes(8).toString('hex') };
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(fileOf(entry, 'gz'), bytes);
    fs.writeFileSync(fileOf(entry, 'json'), JSON.stringify(line));
    list.push(Object.assign({}, line, entry, { size: bytes.length, from: sender }));
    tidy();
    return { ok: true };
  }

  const shown = ({ time, from, ...entry }) => Object.assign({ at: new Date(time).toISOString() }, entry);

  async function read(id) {
    const entry = tidy().find((one) => one.id === id);
    if (!entry) return null;
    const sent = JSON.parse((await unpack(await fs.promises.readFile(fileOf(entry, 'gz')))).toString('utf8'));
    return Object.assign(shown(entry), { launcherLog: String(sent.launcherLog || ''), gameLog: String(sent.gameLog || '') });
  }

  return { add, read, tidy, all: () => tidy().slice().reverse().map(shown) };
};

const ended = (entry) => `${{ game: 'Game', join: 'Joining', launcher: 'Launcher', page: 'Launcher window' }[entry.kind]} ${entry.end}`
  + `${entry.code === null || entry.code === undefined ? '' : `, exit code ${entry.code}`}${entry.problem ? `: ${entry.problem}` : ''}`;

function asText(entry) {
  return [
    `Player:   ${entry.name}${entry.userId ? ` (${entry.userId})` : ''}`, `Time:     ${entry.at}`, `Launcher: ${entry.version}, ${entry.system}`,
    entry.game ? `Game:     ${entry.game.name}${entry.game.placeId ? ` (${entry.game.placeId})` : ''}, ${entry.seconds || 0} s` : null, `End:      ${ended(entry)}`,
    '', '===== Launcher log =====', entry.launcherLog, '', '===== Game log =====', entry.gameLog || 'None.', '',
  ].filter((line) => line !== null).join('\n').replace(/\r?\n/g, '\r\n');
}

module.exports.routes = function routes({ send, sendJson }, { playerFor, logs = module.exports() }) {
  const admin = require('./admin');
  try { logs.tidy(); } catch (error) { /* the next one that comes */ }
  const forHost = (handler) => async (ctx, match) => {
    if (!admin.allowed(ctx)) return sendJson(ctx, 403, admin.DENIED);
    if (ctx.method !== 'GET' && ctx.method !== 'HEAD') return sendJson(ctx, 405, { error: 'use GET' });
    return handler(ctx, match);
  };
  const missing = (ctx) => sendJson(ctx, 404, { error: 'That log is gone. Each is deleted after 2 hours.' });
  return [
    [/^api\/launcher\/logs\/?$/i, async (ctx) => {
      if (ctx.method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
      const result = await logs.add(await ctx.body(PACKED_MAX), { from: ctx.remote, player: playerFor(ctx) });
      return sendJson(ctx, result.status || 200, result.error ? { error: result.error } : { ok: true });
    }],
    [/^api\/manage\/client-logs\/?$/i, forHost((ctx) => sendJson(ctx, 200, { keepMinutes: KEEP_MS / 60000, logs: logs.all() }))],
    [/^api\/manage\/client-logs\/([0-9a-f]{16})(\/file)?\/?$/i, forHost(async (ctx, match) => {
      const entry = await logs.read(match[1].toLowerCase());
      if (!entry) return missing(ctx);
      if (!match[2]) return sendJson(ctx, 200, entry);
      const name = `log-${entry.at.slice(0, 16).replace(/[-:]/g, '').replace('T', '-')}-${entry.name.replace(/[^A-Za-z0-9_]/g, '')}.txt`;
      return send(ctx, 200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, Buffer.from(asText(entry), 'utf8'));
    })],
  ];
};
Object.assign(module.exports, { KEEP_MS, PACKED_MAX, asText });
