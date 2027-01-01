'use strict';

// Draws avatars the way Roblox did in 2017: the game server program itself
// makes the pictures (its ThumbnailGenerator, lib/painter.lua). It is a second
// RCCService for this alone, started when there is something to draw and
// stopped again soon after. It hosts no place, runs no scripts of what is worn
// and has no key of this server, so it can draw and nothing else.
//
//   start({ port, typeOf })   by the web server; without it nothing happens here
//   on()                      switched on, and this server can do it
//   avatar(userId)            draws them soon: the whole avatar and the head
//                             replace what the launcher or website drew
//                             (lib/avatarstore.js, which calls this on a save)
//   soon(userId)              theirs is among the next ones
//   await figure({ shirt, pants, tshirt, ids })
//                             PNG bytes, 420 px: a grey figure wearing these
//                             assets; null when it can't
//   state(), set({ on, redraw })   for /manage
//
// One picture at a time and at low priority, not while the machine is short of
// memory or its games are full. Avatars from before are drawn again only while
// nobody plays. Needs the Linux server with its games on port 80 as usual, and
// the players' game files: the shaders in Server/shaders are of another build
// and leave parts white, those in downloads/game-files.zip are right.
//
//   data/painter.json      { on, drawn }
//   cache/painter/         the shaders, and which process was started

const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const core = require('./core');
const avatar = require('./avatar');
const avatarStore = require('./avatarstore');
const painterprocess = require('./painterprocess');
const picturework = require('./picturework');
const platform = require('./platform');

// Raise it when pictures come out better than before: all are drawn again.
const VERSION = 4;

const FILE = core.rootPath('Webserver', 'node', 'data', 'painter.json');
const EXE = () => core.rootPath('Server', 'RCCService.exe');
const PATCH = 'patch-rcc-http-urls.ps1';
const SETTLE_MS = 5000;        // after a save: players change several things in a row
const IDLE_MS = 120000;        // RCC waits this long for more
const BUSY_MS = 15000;         // looks again whether the machine has time
const QUIET_MS = 60000;        // nobody plays for this long: old pictures' turn
const JOB_SECONDS = 60;
const START_MS = 40000;
const FIGURE_WAIT_MS = 120000;
const MIN_FREE_MB = 1200;      // RCC takes 300 to 550 MB
const MAX_RCC_MB = 900;
const MAX_JOBS = 300;          // then a new RCC
const MAX_QUEUE = 2000;
const PAUSE_MS = 10 * 60000;   // after several failed starts, and before missing items are tried again
const MAX_TRIES = 3;

// How the whole avatar is seen: drawn large and made smaller, since the engine
// drew without smoothing here. When something reaches the edge (wings, a
// sword), once more with a wider view, and then from further away.
const FULL = { kind: 'full', size: 2100, fov: 36, far: 14 };
const VIEWS = [FULL, { kind: 'full', size: 3360, fov: 58, far: 24 }, { kind: 'full', size: 3360, fov: 42, far: 40 }];
const KEEP = 0.82;             // of FULL's edge is shown when everything fits in it, as in 2017
const MOST = 3;                // times as much for wings; what is wider still is cut off
const across = (view) => view.far * Math.tan((view.fov * Math.PI) / 360);
const HEAD = { kind: 'head', size: 1680 };
const GREY = 194; // Medium stone grey
const SHIRT = 11;
const PANTS = 12;
const TSHIRT = 2;
const GEAR = 19;
const CLOTHES = new Set([TSHIRT, SHIRT, PANTS]);
const HATS = new Set([8, 41, 42, 43, 44, 45, 46, 47]);

let settings = null; // { port, typeOf } once started
let saved = null;
let lastError = null;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref());
const log = (text) => console.log(`[painter] ${text}`);

function load() {
  if (!saved) {
    const data = core.readJsonFile(FILE);
    saved = Object.assign({ on: true, drawn: 0 }, data && typeof data === 'object' && !Array.isArray(data) ? data : {});
  }
  return saved;
}
function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  core.writeFileAtomic(FILE, `${JSON.stringify(load())}\n`);
}

function failed(text) {
  lastError = `${core.isoDate()} ${text}`;
  log(text);
}

// --- can it work here? ------------------------------------------------------------

const zipFile = () => core.rootPath('downloads', 'game-files.zip');
const home = () => core.cacheDir('painter');
const packFile = () => path.join(home(), 'shaders', 'shaders_glsl.pack');

// The shaders from the players' game files -> null, or what is wrong.
let packKey = null;
let packProblem = null;
async function fetchShaders() {
  let stat;
  try { stat = fs.statSync(zipFile()); } catch (error) { return 'The players\' game files (downloads/game-files.zip) are missing.'; }
  const key = `${stat.size} ${Math.floor(stat.mtimeMs)}`;
  const note = path.join(home(), 'shaders', 'from.txt');
  if (core.isFile(packFile()) && core.readText(note) === key) return null;
  try {
    const found = await require('./playguard').filesInZip(zipFile(), /^Client\/shaders\/(shaders_glsl\.pack)$/i);
    const pack = found['shaders_glsl.pack'];
    if (!pack || pack.toString('latin1', 0, 4) !== 'RBXS') return 'The players\' game files hold no shaders this can use.';
    fs.mkdirSync(path.dirname(packFile()), { recursive: true });
    if (!core.writeFileAtomic(packFile(), pack) || !core.writeFileAtomic(note, key)) return 'Could not write to the cache folder.';
    return null;
  } catch (error) {
    return `The players' game files could not be read (${error.message}).`;
  }
}

// RCC takes its content from a folder of ours and the shaders from the one
// beside it, so Server/ stays as it is.
function prepare() {
  for (const name of ['content', 'platformcontent']) {
    const link = path.join(home(), name);
    const target = core.rootPath('Server', name);
    let now = null;
    try { now = fs.readlinkSync(link); } catch (error) { now = null; }
    if (now === target) continue;
    if (now !== null) fs.unlinkSync(link);
    fs.symlinkSync(target, link);
  }
}

function problem() {
  if (platform.WINDOWS) return 'Only the Linux server can draw them.';
  if (!settings || core.OFFLINE) return 'The web server does not run it.';
  if (settings.port !== 80) return 'The web server is not on port 80.';
  if (!core.isFile(EXE())) return 'Server/RCCService.exe is missing.';
  return platform.wineProblem() || packProblem;
}

const on = () => load().on === true && problem() === null;

// The zip changes with an update of the game files.
async function lookAtShaders() {
  if (platform.WINDOWS || !settings) return;
  let key = '';
  try { key = String(fs.statSync(zipFile()).mtimeMs); } catch (error) { key = ''; }
  if (key === packKey && key !== '') return;
  packProblem = await fetchShaders();
  packKey = key;
}

// --- RCC -------------------------------------------------------------------------

let rcc = null; // { child, port, jobs, gone }
let failedStarts = 0;
let pausedUntil = 0;

function stopRcc() {
  clearTimeout(idleTimer);
  idleTimer = null;
  if (!rcc) return;
  const { child } = rcc;
  rcc = null;
  if (child.exitCode === null && child.signalCode === null) platform.killTree(child.pid);
  painterprocess.stop();
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const answers = (port) => new Promise((resolve) => {
  const socket = net.connect(port, '127.0.0.1');
  socket.on('connect', () => { socket.destroy(); resolve(true); });
  socket.on('error', () => resolve(false));
});

async function startRcc() {
  prepare();
  const port = await freePort();
  const exe = fs.realpathSync(EXE());
  const env = platform.wineEnv(Object.assign({}, process.env, { DISPLAY: '', WAYLAND_DISPLAY: '', LP_NUM_THREADS: '2' }));
  env.WINEDLLOVERRIDES = `${env.WINEDLLOVERRIDES};opengl32=n,b`; // Server/OPENGL32.dll draws without a graphics card
  // Wine's name for the folder; RCC wants the \ at its end.
  const content = `Z:${path.join(fs.realpathSync(home()), 'content').replace(/\//g, '\\')}\\`;
  const child = platform.spawnExe(exe, [String(port), '-Console', '-Start', '-PlaceId:0', `-Content:${content}`], {
    cwd: path.dirname(exe), env, stdio: 'ignore',
  });
  const mine = { child, port, jobs: 0, gone: false };
  child.on('error', () => { mine.gone = true; });
  child.on('exit', () => { mine.gone = true; if (rcc === mine) stopRcc(); });
  rcc = mine;
  if (!child.pid) throw new Error('the game server program did not start');
  try { os.setPriority(child.pid, 15); } catch (error) { /* it still draws */ }
  painterprocess.note(child.pid, port);
  const until = Date.now() + START_MS;
  while (!mine.gone && !(await answers(port))) {
    if (Date.now() > until) throw new Error('the game server program did not answer');
    await sleep(250);
  }
  if (mine.gone) throw new Error('the game server program ended by itself');
  // Without it RCC does not ask this server for an avatar.
  require('./rccpatch').apply(child.pid, exe, PATCH);
}

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unescape = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

// Runs Lua in a job of its own, which ends with it -> what it returned, as strings.
function runLua(source) {
  const id = `picture-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const envelope = '<?xml version="1.0" encoding="UTF-8"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns1="http://localhost./"><SOAP-ENV:Body><ns1:BatchJobEx>'
    + `<ns1:job><ns1:id>${id}</ns1:id><ns1:expirationInSeconds>${JOB_SECONDS}</ns1:expirationInSeconds><ns1:category>1</ns1:category><ns1:cores>1</ns1:cores></ns1:job>`
    + `<ns1:script><ns1:name>${id}</ns1:name><ns1:script>${escape(source)}</ns1:script><ns1:arguments /></ns1:script></ns1:BatchJobEx></SOAP-ENV:Body></SOAP-ENV:Envelope>`;
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: '127.0.0.1', port: rcc.port, method: 'POST', path: '/',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: '"http://localhost./RCCServiceSoap/BatchJobEx"', 'Content-Length': Buffer.byteLength(envelope) },
    }, (response) => {
      const parts = [];
      response.on('data', (part) => parts.push(part));
      response.on('error', reject);
      response.on('end', () => {
        const text = Buffer.concat(parts).toString('latin1');
        const fault = /<faultstring>([\s\S]*?)<\/faultstring>/.exec(text);
        if (fault) reject(Object.assign(new Error(unescape(fault[1]).slice(0, 300)), { script: true }));
        else resolve([...text.matchAll(/<ns1:value>([\s\S]*?)<\/ns1:value>/g)].map((match) => unescape(match[1])));
      });
    });
    // Its own limit, not the connection's: RCC sends nothing while it draws.
    const limit = setTimeout(() => request.destroy(new Error('drawing took too long')), (JOB_SECONDS + 10) * 1000);
    request.on('close', () => clearTimeout(limit));
    request.on('error', reject);
    request.end(envelope);
  });
}

const lua = (value) => (value === null || value === undefined ? 'nil'
  : Array.isArray(value) ? `{${value.map(lua).join(',')}}`
    : typeof value === 'object' ? `{${Object.entries(value).map(([key, one]) => `${key}=${lua(one)}`).join(',')}}`
      : typeof value === 'number' ? String(value) : `"${String(value).replace(/[^A-Za-z0-9 ./:?&=_-]/g, '')}"`);

let script = null;
async function draw(look, views, gear = null) {
  if (rcc && (rcc.gone || rcc.jobs >= MAX_JOBS || (platform.processMemoryMB(rcc.child.pid) || 0) > MAX_RCC_MB)) stopRcc();
  if (!rcc) {
    try {
      await startRcc();
      failedStarts = 0;
    } catch (error) {
      stopRcc();
      failedStarts++;
      if (failedStarts >= 3) pausedUntil = Date.now() + PAUSE_MS;
      throw error;
    }
  }
  if (!script) script = fs.readFileSync(path.join(__dirname, 'painter.lua'), 'utf8');
  // The engine asks this server for the look by a user ID above any account's,
  // which end at 2^31. (With a guest's number it asks for guest -1.)
  const id = 3000000000 + Math.floor(Math.random() * 100000000);
  avatar.pose(id, look);
  try {
    rcc.jobs++;
    const [counts, ...pictures] = await runLua(`${script}\nreturn picture(${lua({ look: `http://localhost./v1.1/avatar-fetch/?placeId=0&userId=${id}`, gear, views })})`);
    if (pictures.length !== views.length) throw new Error('no picture came back');
    const put = Object.fromEntries((String(counts).match(/\w+=\d+/g) || []).map((one) => { const [key, n] = one.split('='); return [key, Number(n)]; }));
    return { put, pictures: pictures.map((text) => Buffer.from(text, 'base64')) };
  } catch (error) {
    // A job that hangs or a crash: the next one gets a new RCC.
    if (!error.script) stopRcc();
    throw error;
  } finally {
    avatar.unpose(id);
  }
}

// Fewer things on the character than it wears: Roblox did not send them.
function incomplete(look, put) {
  const wants = (types) => look.assets.filter((asset) => types.has(asset.typeId)).length;
  return put.hats < wants(HATS) || put.clothes < wants(CLOTHES);
}

// The whole character out of its picture in FULL, or in the first of the
// other views that nothing on it reaches over. fit: options for picturework.
async function whole(look, gear, picture, fit = null) {
  for (const view of VIEWS) {
    const last = view === VIEWS[VIEWS.length - 1];
    const bytes = view === FULL ? picture : (await draw(look, [view], gear)).pictures[0];
    const keep = (KEEP * across(FULL)) / across(view);
    const done = await picturework.finish(bytes, [420], Object.assign({ whole: !last }, fit || { keep, most: MOST }));
    if (!done || done.pictures) return done && done.pictures[0];
  }
  return null;
}

async function drawAvatar(look) {
  const tool = look.assets.find((asset) => asset.typeId === GEAR);
  const gear = tool ? tool.id : null;
  const first = await draw(look, [FULL, HEAD], gear);
  const full = await whole(look, gear, first.pictures[0]);
  const head = await picturework.finish(first.pictures[1], [420, 150], { fixed: true });
  if (!full || !head) throw new Error('the picture was empty');
  return { full, head: head.pictures[0], headSmall: head.pictures[1], incomplete: incomplete(look, first.put) };
}

async function drawFigure(look) {
  const parts = look.assets.filter((asset) => avatar.BODY_PARTS.has(asset.typeId)).length;
  let worn = look;
  let made = await draw(worn, [FULL]);
  // Some of it was made for the R15 body alone.
  if (made.put.parts < parts) {
    worn = Object.assign({}, look, { avatarType: 'R15' });
    made = await draw(worn, [FULL]);
  }
  if (incomplete(look, made.put)) return null;
  return whole(worn, null, made.pictures[0], { fit: true, margin: 0.1 });
}

// --- what to draw, and when -------------------------------------------------------

const queue = [];       // { userId, after, tries } and { look, done, until }
let old = null;         // user IDs whose pictures are from before, or null: not looked up yet
let working = false;
let drawing = '';       // whose avatar is being drawn
let timer = null;
let timerAt = 0;
let idleTimer = null;
let quietSince = 0;

const lookKey = (userId) => (userId === 'guest' ? JSON.stringify([avatarStore.guest().bodyColors, avatarStore.guest().assets.map((asset) => asset.id)])
  : (avatarStore.get(userId) || {}).updatedAt);

// Whether their picture is one of ours and shows what they wear.
function current(userId) {
  const note = avatarStore.drawn(userId);
  return Boolean(note && note.version === VERSION && note.look === lookKey(userId) && avatarStore.imageFor(userId === 'guest' ? '-1' : userId));
}

function lookForOld() {
  old = ['guest', ...avatarStore.all().map((entry) => entry.userId)].filter((userId) => !current(userId));
}

function servers() {
  const runner = require('./places').runnerStatus();
  return runner && !runner.stale && runner.servers ? Object.values(runner.servers) : [];
}
const playersOn = (server) => (Array.isArray(server.players) ? server.players.length : 0);

function busy() {
  if (Date.now() < pausedUntil) return true;
  if (os.freemem() / 1048576 < MIN_FREE_MB && !rcc) return true;
  if (os.freemem() / 1048576 < MIN_FREE_MB / 2) return true;
  const load1 = os.loadavg()[0] / os.cpus().length;
  const full = servers().some((server) => playersOn(server) >= 10 && playersOn(server) >= 0.8 * (Number(server.maxPlayers) || 100));
  return load1 > (full ? 0.4 : 0.75);
}

function nobodyPlays() {
  if (servers().some((server) => playersOn(server) > 0)) quietSince = 0;
  else if (!quietSince) quietSince = Date.now();
  return quietSince > 0 && Date.now() - quietSince >= QUIET_MS;
}

function next() {
  const now = Date.now();
  // Clothes and packages first: something waits for them.
  const at = queue.findIndex((job) => job.look);
  if (at >= 0) return queue.splice(at, 1)[0];
  const ready = queue.findIndex((job) => job.after <= now);
  if (ready >= 0) return queue.splice(ready, 1)[0];
  if (old === null) lookForOld();
  while (old.length > 0 && nobodyPlays()) {
    const userId = old.shift();
    if (!current(userId)) return { userId, after: 0, tries: 0 };
  }
  return null;
}

function count() {
  load().drawn++;
  save();
}

// The picture is for everybody: clothes made here that wait for an admin are
// left out, as other players see them in a game. (Approved, they are drawn
// again: lib/userassets.js.)
function withoutWaiting(look) {
  const userassets = require('./userassets');
  return look && Object.assign({}, look, { assets: look.assets.filter((asset) => !userassets.known(asset.id) || userassets.file(asset.id)) });
}

async function doAvatar(job) {
  const { userId } = job;
  drawing = userId;
  const look = userId === 'guest' ? avatarStore.guest() : withoutWaiting(avatarStore.get(userId));
  if (!look || current(userId)) return;
  const key = lookKey(userId);
  const again = (after) => { if (!queue.some((one) => one.userId === userId)) queue.push({ userId, after: Date.now() + after, tries: job.tries + 1 }); };
  let made;
  try {
    made = await drawAvatar(look);
  } catch (error) {
    failed(`Avatar ${userId}: ${error.message}`);
    if (job.tries + 1 < MAX_TRIES) again(job.tries === 0 ? 1000 : PAUSE_MS);
    return;
  }
  if (key !== lookKey(userId)) { again(SETTLE_MS); return; } // changed meanwhile
  // What Roblox did not send may come later, and the launcher's picture is
  // good until then. After the last try it stays as it is.
  const last = !made.incomplete || job.tries + 1 >= MAX_TRIES;
  if (!last) again(PAUSE_MS);
  if (!last && avatarStore.imageIsCurrent(userId)) return;
  const result = avatarStore.saveImage(userId, made.full);
  if (result.error) { failed(`Avatar ${userId}: ${result.error}`); return; }
  await avatarStore.saveHead(userId, made.head, made.headSmall);
  count();
  if (last) avatarStore.setDrawn(userId, { version: VERSION, look: key });
}

async function doFigure(job) {
  if (Date.now() > job.until) { job.done(null); return; }
  try {
    const bytes = await drawFigure(job.look);
    if (bytes) count();
    job.done(bytes);
  } catch (error) {
    failed(`Clothes or package: ${error.message}`);
    job.done(null);
  }
}

function wake(after = 0) {
  if (!settings || working) return;
  const at = Date.now() + after;
  if (timer && timerAt <= at) return;
  clearTimeout(timer);
  timerAt = at;
  timer = setTimeout(() => { timer = null; work(); }, after);
  timer.unref();
}

async function work() {
  if (working) return;
  working = true;
  let after = 60000; // looks for old pictures' turn now and then
  try {
    await lookAtShaders();
    while (on()) {
      if (busy()) {
        for (const job of queue.filter((one) => one.look && Date.now() > one.until)) { queue.splice(queue.indexOf(job), 1); job.done(null); }
        if (queue.length > 0) after = BUSY_MS;
        break;
      }
      const job = next();
      if (!job) {
        if (queue.length > 0) after = Math.max(200, Math.min(...queue.map((one) => one.after)) - Date.now());
        else if (old.length > 0) after = 10000;
        break;
      }
      clearTimeout(idleTimer);
      idleTimer = null;
      try { await (job.look ? doFigure(job) : doAvatar(job)); } finally { drawing = ''; }
    }
    if (!on()) for (const job of queue.splice(0)) if (job.look) job.done(null);
  } catch (error) {
    failed(error.message);
  } finally {
    working = false;
    if (rcc && !idleTimer) {
      idleTimer = setTimeout(stopRcc, IDLE_MS);
      idleTimer.unref();
    }
    wake(Math.min(after, 60000));
  }
}

function stopWaiting() {
  for (const job of queue.splice(0)) if (job.look) job.done(null);
}

// --- for the others -----------------------------------------------------------------

function avatarSoon(userId) {
  if (!settings || !load().on || problem() !== null || queue.length >= MAX_QUEUE) return;
  const id = String(userId);
  const waiting = queue.find((job) => job.userId === id);
  if (waiting) Object.assign(waiting, { after: Date.now() + SETTLE_MS, tries: 0 });
  else queue.push({ userId: id, after: Date.now() + SETTLE_MS, tries: 0 });
  wake(SETTLE_MS);
}

const soon = (userId) => drawing === String(userId) || queue.some((job) => job.userId === String(userId) && job.tries === 0);

function figure({ shirt, pants, tshirt, ids } = {}) {
  if (!on() || queue.length >= MAX_QUEUE) return Promise.resolve(null);
  const assets = [];
  const add = (id, typeId) => { if (/^\d{1,15}$/.test(String(id)) && typeId > 0) assets.push({ id: String(id), typeId, name: '' }); };
  if (shirt) add(shirt, SHIRT);
  if (pants) add(pants, PANTS);
  if (tshirt) add(tshirt, TSHIRT);
  // Numbers, or { id, typeId } where the type is known.
  for (const one of Array.isArray(ids) ? ids.slice(0, 20) : []) {
    if (one && typeof one === 'object') add(one.id, Number(one.typeId) || settings.typeOf(String(one.id)));
    else add(one, settings.typeOf(String(one)));
  }
  if (assets.length === 0) return Promise.resolve(null);
  const bodyColors = Object.fromEntries(avatarStore.COLOR_KEYS.map((key) => [key, GREY]));
  return new Promise((resolve) => {
    queue.push({ look: { avatarType: 'R6', bodyColors, assets }, done: resolve, until: Date.now() + FIGURE_WAIT_MS });
    wake();
  });
}

function state() {
  const why = problem();
  const outdated = why === null && load().on ? (old || []).length : 0;
  return { on: load().on, possible: why === null, why, waiting: queue.length + outdated, drawn: load().drawn, lastError };
}

function set({ on: wanted, redraw } = {}) {
  if (typeof wanted === 'boolean' && wanted !== load().on) {
    load().on = wanted;
    save();
    if (wanted) { pausedUntil = 0; failedStarts = 0; old = null; } else { stopWaiting(); stopRcc(); }
  }
  if (redraw === true) {
    for (const userId of ['guest', ...avatarStore.all().map((entry) => entry.userId)]) if (avatarStore.drawn(userId)) avatarStore.setDrawn(userId, { version: 0 });
    lookForOld();
  }
  wake();
  return state();
}

function start({ port, typeOf }) {
  settings = { port: Number(port), typeOf: typeOf || (() => 0) };
  if (platform.WINDOWS || core.OFFLINE) return;
  painterprocess.stop();
  process.on('exit', stopRcc);
  avatarStore.onSave(avatarSoon);
  wake(SETTLE_MS);
}

module.exports = { start, stop: stopRcc, on, avatar: avatarSoon, soon, figure, current, state, set, problem };
