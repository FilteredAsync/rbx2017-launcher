'use strict';

// The /manage page's files and the API only it uses (the rest is in
// lib/routes.js, lib/studio.js and lib/admin.js). Everything but the page
// itself needs the host key (lib/admin.js).
//
//   GET  /manage, /manage/<file>.js|css        the page (Webserver/node/manage/)
//   GET  /api/manage/overview                   the dashboard: players now and over the last
//                                               days, problems, recent errors,
//                                               converter report counts, the asset search
//   GET  /api/manage/games/<id>/log?lines=      the always-on server's lines about one game
//   GET  /api/manage/games/<id>/report          the converter's report, or { report: null }
//   GET  /api/manage/asset-search               every searched asset and what was found
//   POST /api/manage/asset-search               { paused }
//   POST /api/manage/asset-search/<id>/search   search it (again) now
//   GET  /api/manage/asset-search/<id>/<n>      a found file, for its preview
//   POST /api/manage/asset-search/<id>/<n>/approve | reject
//   GET  /api/manage/stats?since=<t>            the Performance view: CPU, RAM, GPU, temperatures,
//                                               players, games, RCC, network (lib/hoststats.js)
//   GET  /api/manage/converter                  the converter's steps and the server's defaults
//   POST /api/manage/converter                  { defaults: { step: bool } } (lib/convertsettings.js;
//                                               a game's own steps: POST /api/places/<id> { converter })
//   POST /api/manage/converter/rules            { rule: { id, name, on, games, code } }: a new rule of the
//                                               host's own, or a changed one
//   POST /api/manage/converter/rules/<id>/move  { by: -1 | 1 }   DELETE /api/manage/converter/rules/<id>
//   POST /api/manage/converter/try              { rule, placeId }: what it would change in that game
//                                               (all in lib/converterrules.js)
//   GET  /api/manage/analytics?range=1d|7d|30d|90d, or from=&to=   players, new accounts,
//                                               countries, games (lib/analytics.js)
//   GET  /api/manage/robux?days=30              Robux made, spent and held, and what each way to earn gives
//   POST /api/manage/robux                      { rules: { key: number | null } } (lib/robux.js)
//   GET  /api/manage/moderation                 flags, appeals, warnings and bans, settings (lib/moderation.js)
//   POST /api/manage/moderation/settings | test {text}
//   POST /api/manage/moderation/flags/<id> {action: "uphold"|"dismiss"}
//   POST /api/manage/moderation/appeals/<id> {action: "accept"|"deny", answer}
//   GET|POST /api/manage/moderation/users/<userId>   {action: "warn"|"ban"|"unban"|"clear-strikes", days, reason, note}
//   DELETE /api/manage/samples/<id>             something the protection found (lib/samples.js; listed with moderation)
//   POST /api/manage/inbox/decide | many | undo | message   decisions about players (lib/inbox.js)
//   GET|POST /api/manage/ads, POST|DELETE /api/manage/ads/<id>   ad banners (lib/ads.js)
//   GET|POST /api/manage/signin                 Discord and Roblox application IDs (lib/links.js)
//   GET  /api/manage/pictures                   { on, possible, why, waiting, drawn, lastError }: avatar
//                                               pictures (lib/painter.js)
//   POST /api/manage/pictures                   { on } or { redraw: true } -> the same
//
//   const manage = require('./manageapi')({ send, sendJson, sendFile, jsonBody, placeconvert });
//   manage.routes: [pattern, handler] pairs for the route table

const fs = require('fs');
const path = require('path');
const core = require('./core');
const admin = require('./admin');
const places = require('./places');
const assetsearch = require('./assetsearch');
const hoststats = require('./hoststats');
const robux = require('./robux');
const convertsettings = require('./convertsettings');
const converterrules = require('./converterrules');
const ads = require('./ads');
const analytics = require('./analytics');
const links = require('./links');
const moderation = require('./moderation');
const inbox = require('./inbox');
const samples = require('./samples');

const PAGE_DIR = path.join(__dirname, '..', 'manage');
const PAGE_TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };
const DATA = core.rootPath('Webserver', 'node', 'data');
const HISTORY = path.join(DATA, 'player-history.json');
const REPORTS = path.join(DATA, 'convert-reports');
const DEDICATED_LOG = core.rootPath('Webserver', 'node', 'logs', 'dedicated.log');

const BUCKET_MS = 10 * 60 * 1000;     // one point per 10 minutes
const HISTORY_DAYS = 7;
const SAMPLE_MS = 60 * 1000;
const PREVIEW_TYPES = { ogg: 'audio/ogg', mp3: 'audio/mpeg', wav: 'audio/wav', png: 'image/png', jpg: 'image/jpeg', rbxm: 'application/octet-stream', rbxmx: 'text/xml; charset=utf-8' };

// Lines worth a look in the always-on server's log. "script timeout 10 s"
// is part of every start line, so it doesn't count.
const ERROR_LINE = /\b(error|errors|failed|failure|fails|crash(?:ed)?|could not|couldn't|can't|not responding|timed out|refused|rejected|stopped by itself|exit code)\b/i;
const NOT_ERROR = /game job submitted|script timeout \d+ s/i;

// --- reading logs -------------------------------------------------------------------------

// The last `bytes` of a text file as lines (the first, partial one dropped).
function tailLines(file, bytes) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch (error) { return []; }
  try {
    const size = fs.fstatSync(fd).size;
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, size - length);
    const lines = buffer.toString('utf8').split(/\r?\n/);
    if (length < size) lines.shift();
    return lines.filter((line) => line !== '');
  } finally {
    fs.closeSync(fd);
  }
}

// "2026-11-13 11:59:24  [Lumber Tycoon 2 (1818) #a1b2] text" -> { at, scope, placeId, text }
// Game names may hold brackets ("Phantom Forces [2017]"), so the scope ends
// where its brackets balance.
function parseLine(line) {
  const head = /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\s+\[/.exec(line);
  if (!head) return { at: null, scope: '', placeId: null, text: line };
  let depth = 1;
  let end = head[0].length;
  for (; end < line.length && depth > 0; end++) {
    if (line[end] === '[') depth++;
    else if (line[end] === ']') depth--;
  }
  if (depth > 0) return { at: head[1], scope: '', placeId: null, text: line.slice(head[0].length) };
  const scope = line.slice(head[0].length, end - 1);
  const place = /\((\d{1,15})\)(?:\s|$)/.exec(scope) || /^(?:place|Team Create) (\d{1,15})\b/.exec(scope);
  return { at: head[1], scope, placeId: place ? place[1] : null, text: line.slice(end).replace(/^\s/, '') };
}

// The dedicated.log lines (newest last), from the current file and the one before.
function logLines(bytes) {
  const current = tailLines(DEDICATED_LOG, bytes);
  if (current.length >= 2000) return current;
  return tailLines(`${DEDICATED_LOG}.old`, bytes).concat(current);
}

function recentErrors(limit) {
  const out = [];
  const lines = logLines(1024 * 1024);
  for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
    const line = parseLine(lines[i]);
    if (ERROR_LINE.test(line.text) && !NOT_ERROR.test(line.text)) out.push(line);
  }
  return out;
}

function gameLog(placeId, limit) {
  const mentions = new RegExp(`\\(${placeId}\\)|^(?:place|Team Create) ${placeId}\\b`);
  const out = [];
  for (const raw of logLines(2 * 1024 * 1024)) {
    const line = parseLine(raw);
    if (line.placeId === placeId || mentions.test(line.scope) || (line.scope === 'status' && line.text.includes(`(${placeId})`))) out.push(raw);
  }
  return out.slice(-limit);
}

// --- converter reports (the converter writes them; see the contract below) ------------------
// data/convert-reports/<placeId>.json = { placeId, convertedAt, converterVersion,
//   checks: { loads, scripts, scriptsFailed, runErrors },
//   issues: [{ severity: 'error'|'warning'|'info', kind, path, message }] }

function readReport(placeId) {
  const report = core.readJsonFile(path.join(REPORTS, `${placeId}.json`));
  if (!report || typeof report !== 'object' || Array.isArray(report)) return null;
  if (!Array.isArray(report.issues)) report.issues = [];
  report.issues = report.issues.filter((issue) => issue && typeof issue === 'object').slice(0, 5000);
  return report;
}

function reportCounts() {
  const out = {};
  let names;
  try { names = fs.readdirSync(REPORTS); } catch (error) { return out; }
  for (const name of names) {
    const match = /^(\d{1,15})\.json$/.exec(name);
    if (!match) continue;
    const report = readReport(match[1]);
    if (!report) continue;
    const count = (severity) => report.issues.filter((issue) => issue.severity === severity).length;
    const checks = report.checks || {};
    out[match[1]] = {
      errors: count('error'), warnings: count('warning'), info: count('info'),
      loads: checks.loads === undefined ? null : Boolean(checks.loads),
      scriptsFailed: Number(checks.scriptsFailed) || 0, runErrors: Number(checks.runErrors) || 0,
      convertedAt: report.convertedAt || null,
    };
  }
  return out;
}

// --- players over time ----------------------------------------------------------------------
// { buckets: [{ t, players, servers }] }, one per 10 minutes, the busiest
// minute of each.

let history = null;
let historyDirty = false;

function readHistory() {
  if (history === null) {
    const data = core.readJsonFile(HISTORY);
    history = data && Array.isArray(data.buckets) ? data : { buckets: [] };
  }
  return history;
}

function saveHistory() {
  if (!historyDirty) return;
  historyDirty = false;
  fs.mkdirSync(DATA, { recursive: true });
  core.writeFileAtomic(HISTORY, JSON.stringify(readHistory()));
}
process.on('exit', saveHistory);

// Players and servers now.
function current() {
  const runner = places.runnerStatus();
  const up = Boolean(runner && !runner.stale);
  const servers = up && runner.servers ? Object.values(runner.servers) : [];
  const gamesUp = new Set(servers.filter((server) => ['running', 'starting', 'restarting'].includes(server.state)).map((server) => String(server.placeId)));
  return {
    up,
    players: servers.reduce((sum, server) => sum + (Array.isArray(server.players) ? server.players.length : 0), 0),
    servers: servers.filter((server) => server.state === 'running').length,
    games: gamesUp.size,       // games with a server running or starting
  };
}

function sample() {
  const now = current();
  if (!now.up) return;
  const data = readHistory();
  const t = Math.floor(Date.now() / BUCKET_MS) * BUCKET_MS;
  let bucket = data.buckets[data.buckets.length - 1];
  if (!bucket || bucket.t !== t) {
    bucket = { t, players: 0, servers: 0 };
    data.buckets.push(bucket);
    const oldest = Date.now() - HISTORY_DAYS * 86400 * 1000;
    while (data.buckets.length && data.buckets[0].t < oldest) data.buckets.shift();
  }
  bucket.players = Math.max(bucket.players, now.players);
  bucket.servers = Math.max(bucket.servers, now.servers);
  historyDirty = true;
}

let sampling = false;
function startSampling() {
  if (sampling) return;
  sampling = true;
  const first = setTimeout(sample, 5000);
  if (first.unref) first.unref();
  const timer = setInterval(sample, SAMPLE_MS);
  if (timer.unref) timer.unref();
  const saver = setInterval(saveHistory, 5 * 60 * 1000);
  if (saver.unref) saver.unref();
}

// What needs a look: servers that broke, games that couldn't start, runner problems.
function problems() {
  const runner = places.runnerStatus();
  const out = [];
  if (!runner || runner.stale) out.push({ kind: 'runner', text: "The always-on server isn't running." });
  if (!runner) return out;
  const library = places.exists() ? places.load().places : {};
  const nameOf = (placeId) => (library[placeId] && library[placeId].name) || `Place ${placeId}`;
  for (const problem of runner.problems || []) out.push({ kind: 'runner', text: String(problem) });
  if (!runner.stale) {
    for (const server of Object.values(runner.servers || {})) {
      if (server.state === 'error') out.push({ kind: 'server', placeId: String(server.placeId), name: nameOf(String(server.placeId)), jobId: server.jobId, text: server.lastError || "didn't start" });
    }
  }
  const dayAgo = Date.now() - 86400 * 1000;
  for (const failure of runner.startFailures || []) {
    if (Date.parse(failure.at) < dayAgo) continue;
    const placeId = /^\d{1,15}$/.test(String(failure.id)) ? String(failure.id) : null;
    out.push({ kind: 'start', placeId, name: placeId ? nameOf(placeId) : null, text: String(failure.error || ''), at: failure.at });
  }
  return out;
}

// --- HTTP ----------------------------------------------------------------------------------

module.exports = function manageApi({ send, sendJson, sendFile, jsonBody, placeconvert }) {
  startSampling();
  hoststats.start(current);
  assetsearch.start();

  function page(ctx, match) {
    const name = (match[1] || 'index.html').toLowerCase();
    const ext = name.split('.').pop();
    const file = path.join(PAGE_DIR, name);
    if (!PAGE_TYPES[ext] || path.dirname(file) !== PAGE_DIR || !core.isFile(file)) return send(ctx, 404, { 'Content-Type': 'text/plain' }, 'Not found');
    return sendFile(ctx, file, { 'Content-Type': PAGE_TYPES[ext], 'Cache-Control': 'no-cache' });
  }

  const reads = (ctx) => ctx.method === 'GET' || ctx.method === 'HEAD';
  const answer = (ctx, result) => (result.error ? sendJson(ctx, result.status || 400, { error: result.error }) : sendJson(ctx, 200, result));

  async function moderationApi(ctx, id, item) {
    const by = admin.who(ctx).name || 'Host';
    const reading = reads(ctx);
    if (!reading && ctx.method !== 'POST') return sendJson(ctx, 405, { error: 'use GET or POST' });
    if (!id) return reading ? sendJson(ctx, 200, Object.assign(moderation.overview(), { samples: samples.all() })) : sendJson(ctx, 405, { error: 'use GET' });
    if (id === 'users' && /^\d{1,15}$/.test(item || '')) {
      return answer(ctx, reading ? moderation.user(item) : moderation.act(item, await jsonBody(ctx), by));
    }
    if (reading) return sendJson(ctx, 405, { error: 'use POST' });
    const body = await jsonBody(ctx);
    if (id === 'settings') return sendJson(ctx, 200, { settings: moderation.setSettings(body) });
    if (id === 'test') return sendJson(ctx, 200, moderation.test(body.text));
    if (id === 'flags' && item) return answer(ctx, moderation.decideFlag(item, body.action, by));
    if (id === 'appeals' && item) return answer(ctx, moderation.decideAppeal(item, body.action, body.answer, by));
    return sendJson(ctx, 404, { error: 'unknown moderation call' });
  }

  // User Ads (lib/ads.js): list them, approve or reject one, or remove one.
  async function adsApi(ctx, id) {
    if (reads(ctx) && !id) return sendJson(ctx, 200, { ads: ads.list(), sizes: ads.SIZES });
    if (ctx.method === 'DELETE' && id) return ads.remove(id) ? sendJson(ctx, 200, { ok: true }) : sendJson(ctx, 404, { error: 'That ad is gone.' });
    if (ctx.method !== 'POST' || !id) return sendJson(ctx, 405, { error: 'use GET, POST or DELETE' });
    const body = await jsonBody(ctx);
    const who = admin.who(ctx);
    return answer(ctx, ads.review(id, body.approve === true, body.reason, who && who.userId, body.was));
  }

  // The host's own converter rules.
  async function rulesApi(ctx, ruleId, action) {
    let result;
    if (ctx.method === 'POST' && !ruleId) result = converterrules.put((await jsonBody(ctx)).rule);
    else if (ctx.method === 'POST' && action === 'move') result = converterrules.move(ruleId, (await jsonBody(ctx)).by);
    else if (ctx.method === 'DELETE' && ruleId) result = converterrules.remove(ruleId);
    else return sendJson(ctx, 405, { error: 'use POST or DELETE' });
    return answer(ctx, result.error ? result : Object.assign(result, { rules: converterrules.listed() }));
  }

  async function api(ctx, match) {
    if (!admin.allowed(ctx)) return sendJson(ctx, 403, admin.DENIED);
    const parts = match[1].split('/').filter(Boolean).map((part) => part.toLowerCase());
    const [area, id, action, extra] = parts;

    if (area === 'overview' && parts.length === 1) {
      if (!reads(ctx)) return sendJson(ctx, 405, { error: 'use GET' });
      return sendJson(ctx, 200, {
        now: current(),
        history: readHistory().buckets,
        bucketMinutes: BUCKET_MS / 60000,
        problems: problems(),
        errors: recentErrors(60),
        convertReports: reportCounts(),
        assetSearch: assetsearch.summary(),
      });
    }

    if (area === 'inbox') {
      if (ctx.method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
      return answer(ctx, inbox.call(id, await jsonBody(ctx), admin.who(ctx).name || 'Host') || { error: 'unknown inbox call', status: 404 });
    }
    if (area === 'moderation') return moderationApi(ctx, id, action);
    if (area === 'samples') {
      if (ctx.method !== 'DELETE') return sendJson(ctx, 405, { error: 'use DELETE' });
      return samples.remove(id) ? sendJson(ctx, 200, { ok: true }) : sendJson(ctx, 404, { error: 'That sample is gone.' });
    }
    // Ad blockers stop addresses with "ads" or "analytics" in them, so the page uses the other names.
    if (area === 'ads' || area === 'posters') return adsApi(ctx, id);
    if (area === 'analytics' || area === 'trends') return reads(ctx) ? sendJson(ctx, 200, analytics.overview(ctx.queryLower)) : sendJson(ctx, 405, { error: 'use GET' });
    if (area === 'robux' && parts.length === 1) {
      if (ctx.method === 'POST') {
        try { return sendJson(ctx, 200, { rules: robux.setRules((await jsonBody(ctx)).rules) }); } catch (error) { return sendJson(ctx, 400, { error: error.message }); }
      }
      const days = Math.max(1, Math.min(90, Math.floor(Number(ctx.queryLower.days)) || 30));
      return sendJson(ctx, 200, Object.assign(robux.books(days), { rules: robux.rules(), defaults: robux.DEFAULTS }));
    }
    if (area === 'signin') return ctx.method === 'POST' ? answer(ctx, links.setSettings(await jsonBody(ctx))) : sendJson(ctx, 200, { settings: links.settings() });

    if (area === 'stats' && parts.length === 1) {
      if (!reads(ctx)) return sendJson(ctx, 405, { error: 'use GET' });
      return sendJson(ctx, 200, hoststats.read(ctx.queryLower.since));
    }

    if (area === 'converter' && parts.length === 1) {
      if (ctx.method === 'POST') {
        const body = await jsonBody(ctx);
        if (!body.defaults || typeof body.defaults !== 'object') return sendJson(ctx, 400, { error: 'send { defaults }' });
        // Steps the request leaves out keep their setting.
        convertsettings.saveDefaults(Object.assign(convertsettings.defaults(), convertsettings.clean(body.defaults) || {}));
      } else if (!reads(ctx)) {
        return sendJson(ctx, 405, { error: 'use GET or POST' });
      }
      return sendJson(ctx, 200, { steps: convertsettings.STEPS, defaults: convertsettings.defaults(), rules: converterrules.listed() });
    }
    if (area === 'converter' && id === 'rules') return rulesApi(ctx, action, extra);
    if (area === 'converter' && id === 'try' && parts.length === 2) {
      if (ctx.method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
      const body = await jsonBody(ctx);
      const place = places.get(body.placeId);
      if (!place) return sendJson(ctx, 404, { error: 'Pick a game to try it on.' });
      const checked = converterrules.clean(body.rule);
      if (checked.error) return sendJson(ctx, 400, { error: checked.error });
      let result;
      try {
        result = await placeconvert.tryRule(places.originalFile(place, place.placeId) || places.filePath(place), checked.rule,
          { steps: convertsettings.stepsFor(place), placeId: place.placeId, universeId: place.universeId || null });
      } catch (error) {
        return sendJson(ctx, 400, { error: `Could not read ${place.name}: ${error.message}` });
      }
      return sendJson(ctx, 200, result);
    }

    if (area === 'games' && /^\d{1,15}$/.test(id || '') && parts.length === 3) {
      if (!places.get(id)) return sendJson(ctx, 404, { error: 'no such place' });
      if (action === 'log') {
        if (!reads(ctx)) return sendJson(ctx, 405, { error: 'use GET' });
        const lines = Math.min(2000, Math.max(20, Number(ctx.queryLower.lines) || 400));
        return sendJson(ctx, 200, { lines: gameLog(id, lines) });
      }
      if (action === 'report') {
        if (!reads(ctx)) return sendJson(ctx, 405, { error: 'use GET' });
        return sendJson(ctx, 200, { report: readReport(id) });
      }
    }

    if (area === 'asset-search') {
      if (parts.length === 1) {
        if (reads(ctx)) return sendJson(ctx, 200, assetsearch.status());
        if (ctx.method !== 'POST') return sendJson(ctx, 405, { error: 'use GET or POST' });
        const body = await jsonBody(ctx);
        if (typeof body.paused === 'boolean') assetsearch.setPaused(body.paused);
        return sendJson(ctx, 200, assetsearch.summary());
      }
      if (!/^\d{1,15}$/.test(id || '')) return sendJson(ctx, 404, { error: 'unknown asset search call' });
      if (action === 'search' && parts.length === 3) {
        if (ctx.method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
        assetsearch.searchNow(id);
        return sendJson(ctx, 200, { ok: true });
      }
      if (/^\d{1,3}$/.test(action || '') && parts.length === 3) {
        if (!reads(ctx)) return sendJson(ctx, 405, { error: 'use GET' });
        const file = assetsearch.filePath(id, action);
        if (!file) return sendJson(ctx, 404, { error: 'That copy is no longer waiting.' });
        return sendFile(ctx, file, { 'Content-Type': PREVIEW_TYPES[file.split('.').pop()] || 'application/octet-stream', 'Cache-Control': 'private, max-age=3600' });
      }
      if (/^\d{1,3}$/.test(action || '') && (extra === 'approve' || extra === 'reject') && parts.length === 4) {
        if (ctx.method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
        if (extra === 'reject') return assetsearch.reject(id, action) ? sendJson(ctx, 200, { ok: true }) : sendJson(ctx, 404, { error: 'That copy is no longer waiting.' });
        const result = assetsearch.approve(id, action);
        return result.error ? sendJson(ctx, 400, result) : sendJson(ctx, 200, result);
      }
    }
    return sendJson(ctx, 404, { error: 'unknown manage API call' });
  }

  // Avatar pictures drawn by the engine: the switch, and how far they are.
  async function picturesApi(ctx) {
    if (!admin.allowed(ctx)) return sendJson(ctx, 403, admin.DENIED);
    const painter = require('./painter');
    if (reads(ctx)) return sendJson(ctx, 200, painter.state());
    if (ctx.method !== 'POST') return sendJson(ctx, 405, { error: 'use GET or POST' });
    return sendJson(ctx, 200, painter.set(await jsonBody(ctx)));
  }

  const uploads = require('./uploadsapi')({ sendJson, sendFile, jsonBody });

  return {
    routes: [
      [/^api\/manage\/uploads((?:\/[a-z0-9]+){0,2})\/?$/i, uploads],
      [/^api\/manage\/pictures\/?$/i, picturesApi],
      [/^manage(?:\/([a-z0-9-]+\.(?:js|css|html)))?\/?$/i, page],
      [/^api\/manage\/((?:overview|inbox|games|asset-search|stats|converter|analytics|trends|moderation|samples|ads|posters|robux|signin)(?:\/[a-z0-9-]+){0,3})\/?$/i, api],
    ],
  };
};
