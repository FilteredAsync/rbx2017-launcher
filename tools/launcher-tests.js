'use strict';

// Tests for the launcher's parts that need no Electron: the game file updater
// (Launcher/gamefiles.js) against a small server on this PC, the bootstrapper's
// steps (bootstrapper.js), website links (playlink.js), what an interrupted
// update leaves (cleanup.js), closing the game (Webserver/node/lib/joining.js,
// with a small Node program in place of the game), the game graphics
// (shaders.js, guard.js) and offline play's game port (offline.js).
//
//   node tools/launcher-tests.js
//
// Needs Node 22.15 or newer (zstd) and a tar on PATH. Writes only to a temporary folder.

const assert = require('assert');
const { spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const LAUNCHER = path.join(__dirname, '..', 'Launcher');
const gameFiles = require(path.join(LAUNCHER, 'gamefiles.js'));
const bootstrapper = require(path.join(LAUNCHER, 'bootstrapper.js'));
const { parseLink, linkIn, linkPlay } = require(path.join(LAUNCHER, 'playlink.js'));
const { restoreKept } = require(path.join(LAUNCHER, 'cleanup.js'));
const { closeClient } = require(path.join(__dirname, '..', 'Webserver', 'node', 'lib', 'joining.js'));
const gameShaders = require(path.join(LAUNCHER, 'shaders.js'));
const guard = require(path.join(LAUNCHER, 'guard.js'));
const { freeGamePorts } = require(path.join(LAUNCHER, 'offline.js'));
const platform = require(path.join(__dirname, '..', 'Webserver', 'node', 'lib', 'platform.js'));

const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher-tests-'));
const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tests = [];
const test = (name, run) => tests.push([name, run]);

let folders = 0;
function folder(files = {}) {
  const dir = path.join(TEMP, String(++folders));
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

// --- a server with one version of the game files -----------------------------------

function pack(files) {
  const dir = folder(files);
  const tar = path.join(TEMP, `${folders}.tar`);
  assert.strictEqual(spawnSync(TAR, ['-cf', tar, '-C', dir, ...fs.readdirSync(dir)]).status, 0);
  return zlib.zstdCompressSync(fs.readFileSync(tar));
}

const GAME = (text) => ({ 'Client/RobloxPlayerBeta.exe': `game ${text}`, 'Client/RobloxPlayerBetaDirect.exe': `direct ${text}`, 'Client/ClientDirect.txt': 'https://m.example.test/', 'Client/content/a.txt': text });

// slow: a pause between chunks; fail: answers by path; served counts requests.
async function server(version, files, { from = null, slow = 0, fail = {} } = {}) {
  const full = pack(files);
  const entry = (file, bytes) => ({ file, size: bytes.length, sha256: sha256(bytes) });
  const packages = { 'client-files.tar.zst': full };
  const manifest = { version, size: 1, sha256: sha256(Buffer.from('zip')), package: entry('client-files.tar.zst', full), deltas: {} };
  if (from) {
    const contents = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha256(Buffer.from(text))]));
    const delta = pack(Object.assign({}, from.changed, { '.delta.json': JSON.stringify({ from: from.version, to: version, removed: from.removed || [], contents }) }));
    const name = `client-files-from-${from.version}.tar.zst`;
    packages[name] = delta;
    manifest.deltas[from.version] = entry(name, delta);
  }
  const served = [];
  const web = http.createServer(async (request, response) => {
    const name = path.basename(request.url);
    served.push(name + (request.headers.range ? ` ${request.headers.range}` : ''));
    const broken = fail[name];
    if (broken) { response.writeHead(broken); response.end('{}'); return; }
    if (name === 'client-files.json') { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(manifest)); return; }
    const bytes = packages[name];
    if (!bytes) { response.writeHead(404); response.end(); return; }
    const start = request.headers.range ? Number(/bytes=(\d+)-/.exec(request.headers.range)[1]) : 0;
    response.writeHead(start ? 206 : 200, { ETag: '"1"', 'Content-Length': bytes.length - start });
    for (let at = start; at < bytes.length && !response.destroyed; at += 64) {
      response.write(bytes.subarray(at, at + 64));
      if (slow) await sleep(slow);
    }
    response.end();
  });
  await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${web.address().port}`, served, fail, close: () => { web.closeAllConnections(); web.close(); } };
}

function install(root, options = {}) {
  return gameFiles(Object.assign({
    root, normalizeUrl: (url) => url || null, canPlay: () => fs.existsSync(path.join(root, 'Client', 'RobloxPlayerBeta.exe')),
  }, options));
}

// The bootstrapper's window, answering its questions from a list.
function fakeUi(answers = []) {
  const seen = [];
  const hooks = new Set();
  let stop;
  const cancelled = new Promise((resolve, reject) => { stop = reject; });
  cancelled.catch(() => {});
  return {
    seen,
    show: (view) => { if (view.text !== seen[seen.length - 1]) seen.push(view.text); },
    ask: async (question) => { seen.push(`${question.text}? ${question.buttons.map((button) => button.id).join('/')}`); return answers.shift() || 'cancel'; },
    guard: (promise) => Promise.race([promise, cancelled]),
    onCancel: (hook) => { hooks.add(hook); return () => hooks.delete(hook); },
    cancel() { for (const hook of hooks) hook(); stop(bootstrapper.cancelledError()); },
  };
}

const read = (root, name) => fs.readFileSync(path.join(root, ...name.split('/')), 'utf8');
const T = bootstrapper.TEXT;

// --- game files -------------------------------------------------------------------

test('an old game is updated with the changed files only, then counts as current', async () => {
  const root = folder(GAME('one'));
  const one = await server('aaaaaaaaaaaa', GAME('one'));
  const two = await server('bbbbbbbbbbbb', GAME('two'), { from: { version: 'aaaaaaaaaaaa', changed: GAME('two') } });
  const files = install(root);
  await files.download(one.url);
  const ui = fakeUi();
  assert.strictEqual((await files.check(two.url)).state, 'outdated');
  assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: two.url, ui }), 'updated');
  assert.deepStrictEqual(ui.seen, [T.connect, T.update]);
  assert.strictEqual(read(root, 'Client/content/a.txt'), 'two');
  assert.deepStrictEqual(two.served.filter((name) => name.endsWith('.zst')), ['client-files-from-aaaaaaaaaaaa.tar.zst']);
  assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: two.url, ui: fakeUi() }), 'current');
  one.close(); two.close();
});

test('a game nothing is known about is replaced', async () => {
  const root = folder(GAME('unknown'));
  const web = await server('aaaaaaaaaaaa', GAME('one'));
  const files = install(root);
  const found = await files.check(web.url);
  assert.deepStrictEqual([found.state, found.installed, found.intact], ['outdated', null, true]);
  assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: web.url, ui: fakeUi() }), 'updated');
  assert.strictEqual(read(root, 'Client/content/a.txt'), 'one');
  web.close();
});

test('the first Play gets the whole game when nothing is here yet', async () => {
  const root = folder();
  const web = await server('aaaaaaaaaaaa', GAME('one'));
  const files = install(root);
  const said = [];
  const ui = fakeUi();
  assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: web.url, ui, log: (line) => said.push(line) }), 'updated');
  assert.deepStrictEqual(ui.seen, [T.connect, T.update]);
  assert.match(said[0], /^Getting the game files, version aaaaaaaaaaaa /);
  assert.strictEqual(read(root, 'Client/content/a.txt'), 'one');
  assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: web.url, ui: fakeUi() }), 'current');
  web.close();
});

test('a missing or cut-off program is noticed and downloaded again', async () => {
  const root = folder();
  const web = await server('aaaaaaaaaaaa', GAME('one'));
  const files = install(root);
  await files.download(web.url);
  assert.strictEqual((await files.check(web.url)).state, 'current');
  for (const spoil of [(file) => fs.rmSync(file), (file) => fs.writeFileSync(file, 'x')]) {
    spoil(path.join(root, 'Client', 'RobloxPlayerBetaDirect.exe'));
    assert.strictEqual((await files.check(web.url)).state, 'damaged');
    assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: web.url, ui: fakeUi() }), 'updated');
    assert.strictEqual(read(root, 'Client/RobloxPlayerBetaDirect.exe'), 'direct one');
  }
  // Files from a launcher that kept no sizes.
  const state = JSON.parse(read(root, 'config/client-files.json'));
  delete state.key;
  fs.writeFileSync(path.join(root, 'config', 'client-files.json'), JSON.stringify(state));
  assert.strictEqual((await files.check(web.url)).state, 'current');
  fs.rmSync(path.join(root, 'Client', 'RobloxPlayerBetaDirect.exe'));
  assert.strictEqual((await files.check(web.url)).state, 'damaged');
  web.close();
});

test('a check that fails asks, and "Play anyway" is only for whole files', async () => {
  const root = folder();
  const web = await server('aaaaaaaaaaaa', GAME('one'));
  const files = install(root);
  await files.download(web.url);
  web.fail['client-files.json'] = 500;
  let ui = fakeUi(['anyway']);
  assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: web.url, ui }), 'anyway');
  assert.deepStrictEqual(ui.seen, [T.connect, 'Could not check for updates? again/anyway']);
  await assert.rejects(bootstrapper.bringUpToDate({ files, url: web.url, ui: fakeUi(['cancel']) }), /^Error: Cancelled\.$/);
  fs.rmSync(path.join(root, 'Client', 'RobloxPlayerBetaDirect.exe'));
  ui = fakeUi(['cancel']);
  await assert.rejects(bootstrapper.bringUpToDate({ files, url: web.url, ui }), /Cancelled/);
  assert.strictEqual(ui.seen[1], 'Could not check for updates? again');
  // "Try again" once the server is back.
  ui = fakeUi(['again']);
  ui.ask = async () => { delete web.fail['client-files.json']; return 'again'; };
  assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: web.url, ui }), 'updated');
  web.close();
});

test('a server without game files does not hold a game up', async () => {
  const root = folder();
  const web = await server('aaaaaaaaaaaa', GAME('one'));
  const files = install(root);
  await files.download(web.url);
  web.fail['client-files.json'] = 404;
  assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: web.url, ui: fakeUi() }), 'current');
  web.close();
});

test('an update the server refuses asks, and the old files still play', async () => {
  const root = folder();
  const one = await server('aaaaaaaaaaaa', GAME('one'));
  const files = install(root);
  await files.download(one.url);
  const two = await server('bbbbbbbbbbbb', GAME('two'), { fail: { 'client-files.tar.zst': 403 } });
  const ui = fakeUi(['anyway']);
  assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: two.url, ui }), 'anyway');
  assert.strictEqual(ui.seen[2], 'The update did not work? again/anyway');
  assert.strictEqual(read(root, 'Client/content/a.txt'), 'one');
  // It is still an old version, so the next Play tries again.
  assert.strictEqual((await files.check(two.url)).state, 'outdated');
  one.close(); two.close();
});

test('Cancel stops the download and the next try goes on from there', async () => {
  const big = Object.assign(GAME('one'), { 'Client/big.bin': crypto.randomBytes(20000).toString('latin1') });
  const root = folder();
  const web = await server('aaaaaaaaaaaa', big, { slow: 5 });
  const files = install(root);
  fs.mkdirSync(path.join(root, 'Client'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Client', 'RobloxPlayerBeta.exe'), 'older');
  const ui = fakeUi();
  setTimeout(() => ui.cancel(), 400);
  await assert.rejects(bootstrapper.bringUpToDate({ files, url: web.url, ui }), (error) => error.cancelled === true);
  await files.finished();
  assert.strictEqual(files.isBusy(), false);
  assert.strictEqual(read(root, 'Client/RobloxPlayerBeta.exe'), 'older');
  assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: web.url, ui: fakeUi() }), 'updated');
  assert.ok(web.served.some((name) => /^client-files\.tar\.zst bytes=\d+-$/.test(name)), web.served.join(', '));
  web.close();
});

test('Play waits for a download that is already running', async () => {
  const root = folder(GAME('zero'));
  const web = await server('aaaaaaaaaaaa', GAME('one'), { slow: 20 });
  const files = install(root);
  const first = files.download(web.url);
  assert.strictEqual(files.isBusy(), true);
  await assert.rejects(files.download(web.url), /already downloading/);
  const ui = fakeUi();
  assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: web.url, ui }), 'current');
  assert.strictEqual(ui.seen[0], T.update);
  await first;
  web.close();
});

if (process.platform === 'win32') {
  test('files in use: says so, and counts as damaged until it is done', async () => {
    const root = folder();
    const one = await server('aaaaaaaaaaaa', GAME('one'));
    const files = install(root);
    await files.download(one.url);
    const two = await server('bbbbbbbbbbbb', GAME('two'));
    // A program with a file of the game open, sharing nothing.
    const holder = spawn('powershell.exe', ['-NoProfile', '-Command', `$f = [IO.File]::Open('${path.join(root, 'Client', 'RobloxPlayerBeta.exe')}', 'Open', 'Read', 'None'); 'open'; Start-Sleep 60`], { stdio: ['ignore', 'pipe', 'ignore'] });
    await new Promise((resolve) => holder.stdout.once('data', resolve));
    const ui = fakeUi(['cancel']);
    await assert.rejects(bootstrapper.bringUpToDate({ files, url: two.url, ui }), /Cancelled/);
    assert.strictEqual(ui.seen[ui.seen.length - 1], 'The update did not work? again');
    assert.strictEqual((await files.check(two.url)).state, 'damaged');
    holder.kill();
    await new Promise((resolve) => holder.once('exit', resolve));
    assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: two.url, ui: fakeUi() }), 'updated');
    assert.strictEqual(read(root, 'Client/content/a.txt'), 'two');
    one.close(); two.close();
  });
}

// --- the bootstrapper's other steps ---------------------------------------------------

test('a downloaded launcher update is offered once', async () => {
  const ready = { state: 'ready', version: '9.9.9' };
  assert.strictEqual(await bootstrapper.offerLauncher({ update: { state: 'downloading', version: '9.9.9' }, ui: fakeUi() }), null);
  assert.strictEqual(await bootstrapper.offerLauncher({ update: ready, skip: '9.9.9', ui: fakeUi() }), null);
  assert.strictEqual(await bootstrapper.offerLauncher({ update: ready, skip: '9.9.8', ui: fakeUi(['later']) }), 'later');
  assert.strictEqual(await bootstrapper.offerLauncher({ update: ready, ui: fakeUi(['update']) }), 'update');
  await assert.rejects(bootstrapper.offerLauncher({ update: ready, ui: fakeUi(['cancel']) }), (error) => error.cancelled === true);
});

test('a Play goes on after the update: once, for ten minutes, its ticket for four', () => {
  const file = path.join(folder(), 'config', 'resume-play.json');
  const options = { request: { placeId: '5' }, preset: { ticket: 'x' }, link: true };
  assert.strictEqual(bootstrapper.takeResume(file), null);
  bootstrapper.saveResume(file, { version: '9.9.9', options }, 1000);
  assert.deepStrictEqual(bootstrapper.takeResume(file, 61000).options, options);
  assert.strictEqual(bootstrapper.takeResume(file, 61000), null);
  bootstrapper.saveResume(file, { version: '9.9.9', options }, 1000);
  assert.strictEqual(bootstrapper.takeResume(file, 1000 + 5 * 60000).options.preset, null);
  bootstrapper.saveResume(file, { version: '9.9.9', options }, 1000);
  assert.strictEqual(bootstrapper.takeResume(file, 1000 + 11 * 60000), null);
  fs.writeFileSync(file, 'not json');
  assert.strictEqual(bootstrapper.takeResume(file), null);
});

test('progress texts', () => {
  assert.deepStrictEqual(bootstrapper.progressView({ phase: 'download', received: 5, total: 10 }), { text: T.update, value: 0.5 });
  assert.deepStrictEqual(bootstrapper.progressView({ phase: 'unpack' }), { text: T.configure, value: null });
  assert.strictEqual(bootstrapper.progressView({ phase: 'else' }), null);
});

// --- links --------------------------------------------------------------------------

const TICKET = 'a'.repeat(32);
const play = (extra) => parseLink(`rbx2017://play/2001?host=rbx.example.test&launch=client${extra}`);
const here = { canPlay: true, serverUrl: 'https://rbx.example.test', signedIn: true };

test('links', () => {
  assert.strictEqual(parseLink('rbx2017://other/1'), null);
  assert.strictEqual(parseLink('roblox-player://play/1'), null);
  assert.strictEqual(parseLink('rbx2017://play/12x'), null);
  assert.strictEqual(linkIn(['launcher.exe', '--flag', 'RBX2017://play/7'])?.placeId, '7');
  assert.strictEqual(play('&ticket=nope').ticket, '');
  assert.strictEqual(parseLink('rbx2017://play/7?host=a.b/../c').host, '');
});

test('the website\'s Play', () => {
  const withTicket = linkPlay(play(`&ticket=${TICKET}&game=0123456789&connect=direct`), Object.assign({}, here, { signedIn: false })).options;
  assert.deepStrictEqual([withTicket.preset.ticket, withTicket.preset.game.address, withTicket.guest, withTicket.embed], [TICKET, 'rbx.example.test', false, false]);
  assert.deepStrictEqual([linkPlay(play(''), here).options.guest, linkPlay(play(''), Object.assign({}, here, { signedIn: false })).options.guest], [false, true]);
  assert.deepStrictEqual(linkPlay(play('&server=0123456789'), here).options.request, { gameId: '0123456789' });
  // The window is needed: a folder that only hosts, or another server's link.
  assert.strictEqual(linkPlay(play(''), Object.assign({}, here, { canPlay: false })).window.launch, '');
  assert.strictEqual(linkPlay(play(''), Object.assign({}, here, { serverUrl: 'https://moved.example.test' })).window.placeId, '2001');
});

// --- after an interrupted launcher update ----------------------------------------------

test('what an interrupted update kept is put back', () => {
  const root = folder({ 'config/client.json': '{}' });
  assert.deepStrictEqual(restoreKept(root), []);
  const cut = folder({ 'config/update-keep/profile/a.xml': 'mine', 'config/update-keep/offline-data/k': 'old', 'offline-data/k': 'newer' });
  assert.deepStrictEqual(restoreKept(cut), ['profile']);
  assert.deepStrictEqual([read(cut, 'profile/a.xml'), read(cut, 'offline-data/k'), fs.existsSync(path.join(cut, 'config', 'update-keep'))], ['mine', 'newer', false]);
});

// --- closing the game --------------------------------------------------------------------

async function closing({ asked, polite, graceMs }) {
  const child = spawn(process.execPath, ['-e', 'process.stdin.on("data", () => process.exit(7)); process.stdin.resume()'], { stdio: ['pipe', 'ignore', 'ignore'] });
  await sleep(300);
  const gone = new Promise((resolve) => child.once('exit', (code) => resolve(code)));
  const started = Date.now();
  closeClient(child, { exe: 'game.exe', graceMs, closeWindow: async () => { if (polite) child.stdin.write('close'); return asked; } });
  assert.ok(Date.now() - started < 50, 'closeClient must return at once');
  const code = await gone;
  return { code, ms: Date.now() - started };
}

test('a game that closes when asked is not killed', async () => {
  const { code, ms } = await closing({ asked: true, polite: true, graceMs: 5000 });
  assert.strictEqual(code, 7);
  assert.ok(ms < 3000);
});

test('a game that ignores it is killed after the grace time', async () => {
  const { code, ms } = await closing({ asked: true, polite: false, graceMs: 1000 });
  assert.notStrictEqual(code, 7);
  assert.ok(ms >= 950 && ms < 4000, `${ms} ms`);
});

test('a game with no window to ask is killed without waiting', async () => {
  const { code, ms } = await closing({ asked: false, polite: false, graceMs: 20000 });
  assert.notStrictEqual(code, 7);
  assert.ok(ms < 10000, `${ms} ms`);
});

// --- game graphics ----------------------------------------------------------------

// A launcher with its app data, a game folder and a server that has a DLL.
// has: the server's DLL (null: an older server); asked counts its requests.
function graphics({ has = 'dll one', check = async () => null } = {}) {
  const root = folder({ 'Client/RobloxPlayerBeta.exe': 'game' });
  const world = { has, asked: [], dir: path.join(root, 'data'), exe: path.join(root, 'Client', 'RobloxPlayerBeta.exe'), dll: path.join(root, 'Client', 'd3d11.dll'), url: 'http://server.test' };
  const answer = (status, bytes) => ({ ok: status === 200, status, json: async () => JSON.parse(bytes), arrayBuffer: async () => Buffer.from(bytes) });
  const fetchFile = async (url) => {
    world.asked.push(url.replace(world.url, ''));
    if (world.has === null) return answer(404, '{"error":"unknown launcher request"}');
    if (url.endsWith('/api/launcher/shaders')) return answer(200, JSON.stringify({ sha256: sha256(Buffer.from(world.has)), size: world.has.length, url: '/download/radonfx.dll?v=1' }));
    return answer(200, world.sends || world.has);
  };
  world.open = () => { world.it = gameShaders({ dir: world.dir, check, fetchFile }); return world.it; };
  world.open();
  world.there = () => (fs.existsSync(world.dll) ? fs.readFileSync(world.dll, 'utf8') : null);
  world.game = () => fs.readFileSync(path.join(world.dir, 'game.txt'), 'utf8').trim().split('\n');
  world.prepare = (url = world.url) => world.it.prepare({ url, exe: world.exe });
  return world;
}
const LATE = { code: 0, seconds: 900, stopped: false };
const CRASH = { code: 3221225477, seconds: 12, stopped: false };
const EFFECT = '// name: Warm\n// author: Somebody\n// slider: Heat | 0 | 2 | 0.5\nfloat3 effect(float2 uv) { return Color(uv); }\n';

test('game graphics: off by default, and then nothing is asked or placed', async () => {
  const world = graphics();
  assert.strictEqual(world.it.info().level, 'off');
  assert.deepStrictEqual(await world.prepare(), { sha256: null, env: {}, note: null });
  assert.deepStrictEqual(world.asked, []);
  assert.strictEqual(world.there(), null);
});

test('game graphics: the DLL is fetched once, there while a game runs, gone after', async () => {
  const world = graphics();
  await world.it.set({ level: 'high', strength: 0.5 }, world.url);
  assert.deepStrictEqual(world.asked, ['/api/launcher/shaders', '/download/radonfx.dll?v=1']);
  assert.strictEqual(world.there(), null);
  const ready = await world.prepare();
  assert.strictEqual(ready.sha256, sha256(Buffer.from('dll one')));
  assert.ok(ready.env.RADON_SHADERS_FILE.endsWith('game.txt'));
  assert.strictEqual(ready.note, null);
  assert.strictEqual(world.there(), 'dll one');
  assert.deepStrictEqual(world.game(), ['level=high', 'strength=0.50']);
  assert.strictEqual(world.asked.length, 3); // only asked whether it is still the same
  // A change while it runs goes to the game, and "Off" too.
  await world.it.set({ level: 'off' }, world.url);
  assert.strictEqual(world.game()[0], 'level=off');
  assert.strictEqual(world.it.ended(LATE), null);
  assert.strictEqual(world.there(), null);
  // The setting is kept.
  await world.it.set({ level: 'low' }, world.url);
  assert.strictEqual(world.open().info().level, 'low');
});

test('game graphics: a server with another DLL gets its own', async () => {
  const world = graphics();
  await world.it.set({ level: 'low' }, world.url);
  await world.prepare();
  world.has = 'dll two'; // the launcher ended with the first still there
  world.open();
  assert.strictEqual((await world.prepare()).sha256, sha256(Buffer.from('dll two')));
  assert.strictEqual(world.there(), 'dll two');
});

test('game graphics: an older server, a bad download: the game runs without', async () => {
  const world = graphics({ has: null });
  await world.it.set({ level: 'rays' }, world.url);
  assert.match(world.it.info().problem, /does not have/);
  const ready = await world.prepare();
  assert.strictEqual(ready.sha256, null);
  assert.deepStrictEqual(ready.env, {});
  assert.match(ready.note, /without the game graphics/);
  world.has = 'dll one';
  world.sends = 'something else';
  assert.match((await world.prepare()).note, /did not download right/);
  assert.strictEqual(world.there(), null);
  world.sends = null;
  assert.strictEqual((await world.prepare()).note, null);
});

test('game graphics: offline play uses the one that is here', async () => {
  const world = graphics();
  await world.it.set({ level: 'low' }, world.url);
  world.has = null;
  assert.strictEqual((await world.prepare(null)).sha256, sha256(Buffer.from('dll one')));
  const fresh = graphics();
  await fresh.it.set({ level: 'low' }, 'http://nowhere.test');
  fs.rmSync(path.join(fresh.dir, 'radonfx.dll'), { force: true });
  assert.match((await fresh.prepare(null)).note, /Go online once/);
});

test('game graphics: somebody else\'s d3d11.dll is left alone', async () => {
  const world = graphics();
  await world.it.set({ level: 'low' }, world.url);
  fs.writeFileSync(world.dll, 'another program');
  const ready = await world.prepare();
  assert.strictEqual(ready.sha256, null); // so guard.js ends the game for it
  assert.match(ready.note, /Another program/);
  assert.strictEqual(world.there(), 'another program');
  world.it.ended(LATE);
  assert.strictEqual(world.there(), 'another program');
});

test('game graphics: a leftover of ours is known without the list of placed ones', async () => {
  const world = graphics({ has: `${Buffer.from('RADON_SHADERS_FILE', 'utf16le')}dll one` });
  await world.it.set({ level: 'low' }, world.url);
  const lose = async () => { // the launcher was killed while a game ran, and its settings are gone
    await world.prepare();
    fs.rmSync(world.dir, { recursive: true, force: true });
    return world.open();
  };
  await lose();
  assert.strictEqual((await world.prepare()).sha256, null); // off again
  assert.strictEqual(world.there(), null);
  await world.it.set({ level: 'low' }, world.url);
  await lose();
  world.has = world.has.replace('one', 'two');
  await world.it.set({ level: 'low' }, world.url);
  assert.strictEqual((await world.prepare()).note, null);
  assert.strictEqual(world.there(), world.has);
});

test('game graphics: the DLL is gone again before the game starts', async () => {
  const world = graphics();
  await world.it.set({ level: 'low' }, world.url);
  let ready = await world.prepare();
  const said = [];
  const announce = () => guard().announce({ ticket: 't', exe: world.exe, shaders: ready.sha256, lost: () => { ready = world.it.lost(world.exe); }, post: async ({ files }) => { said.push('d3d11.dll' in files); return { required: true, pass: 'p' }; } });
  await announce();
  assert.strictEqual(ready.note, null);
  fs.rmSync(world.dll); // a virus scanner
  assert.strictEqual((await announce()).pass, 'p');
  assert.deepStrictEqual(said, [process.platform === 'win32', false]);
  assert.deepStrictEqual([ready.sha256, ready.env, world.it.active()], [null, {}, false]);
  assert.match(ready.note, /without the game graphics.*antivirus/);
  assert.match(world.it.info().problem, /antivirus/);
});

test('game graphics: after a crash the next game runs without, after two it is off', async () => {
  const world = graphics();
  await world.it.set({ level: 'high' }, world.url);
  await world.prepare();
  assert.match(world.it.ended(CRASH), /next game runs without/);
  world.open(); // also after the launcher was closed
  let ready = await world.prepare();
  assert.strictEqual(ready.sha256, null);
  assert.match(ready.note, /closed right away/);
  assert.strictEqual(world.it.ended(CRASH), null); // it was not the graphics
  assert.notStrictEqual((await world.prepare()).sha256, null);
  assert.match(world.it.ended(CRASH), /off now/);
  assert.strictEqual(world.it.info().level, 'off');
  assert.match(world.it.info().note, /two games/);
  // Chosen again: tried again. Closed by the player or the launcher: no crash.
  await world.it.set({ level: 'low' }, world.url);
  assert.strictEqual(world.it.info().note, '');
  for (const outcome of [{ code: 0, seconds: 5, stopped: false }, { code: 1, seconds: 5, stopped: true }, { code: 1, seconds: 61, stopped: false }, null]) {
    ready = await world.prepare();
    assert.notStrictEqual(ready.sha256, null);
    assert.strictEqual(world.it.ended(outcome), null);
  }
});

test('game graphics: the key goes one level up and round again', async () => {
  const world = graphics();
  await world.it.set({ level: 'high' }, world.url);
  await world.prepare();
  assert.strictEqual(world.it.active(), true);
  assert.deepStrictEqual([await world.it.next(), await world.it.next(), await world.it.next()], ['Ray tracing', 'Off', 'Low']);
  assert.strictEqual(world.game()[0], 'level=low');
  world.it.ended(LATE);
  assert.strictEqual(world.it.active(), false);
});

test('effects: what their head says', () => {
  assert.deepStrictEqual(gameShaders.readEffect(EFFECT), { name: 'Warm', author: 'Somebody', sliders: [{ name: 'Heat', min: 0, max: 2, value: 0.5 }] });
  assert.strictEqual(gameShaders.readEffect('float3 effect(float2 uv) { return 0; }', 'my file').name, 'my file');
  const bad = (text, why) => assert.throws(() => gameShaders.readEffect(text), why);
  bad('hello', /not an effect/);
  bad(`#include "a.hlsl"\n${EFFECT}`, /#include/);
  bad(`${EFFECT}\n\n \t# include "a.hlsl"`, /#include/);
  bad(`${EFFECT}// ${'x'.repeat(65536)}`, /too big/);
  bad(EFFECT.replace('0 | 2 | 0.5', '2 | 0 | 0.5'), /slider/);
  bad(EFFECT.replace('0 | 2 | 0.5', '0 | 1e99 | nan'), /slider/);
  bad(`${'// slider: A | 0 | 1 | 0\n'.repeat(9)}${EFFECT}`, /8 sliders/);
  const from = Date.now(); // looked at again for each change of the settings
  gameShaders.readEffect(EFFECT + '\n'.repeat(60000));
  assert.ok(Date.now() - from < 500);
  const long = gameShaders.readEffect(EFFECT.replace('Warm', 'W'.repeat(200)));
  assert.strictEqual(long.name.length, 40);
  const example = gameShaders.readEffect(fs.readFileSync(path.join(LAUNCHER, 'effects', 'comic.hlsl'), 'utf8'));
  assert.deepStrictEqual([example.name, example.author, example.sliders.length], ['Comic', 'Radon', 2]);
});

test('effects: import, sliders, a broken one, import again, remove', async () => {
  let wrong = '';
  const world = graphics({ check: async () => wrong });
  await world.it.set({ level: 'low' }, world.url);
  const files = folder({ 'a.hlsl': EFFECT, 'b.hlsl': EFFECT.replace('Warm', 'Cold'), 'c.hlsl': 'float3 effect(float2 uv) { return 1; }' });
  const own = () => world.it.info().effects.filter((effect) => !effect.example);
  assert.deepStrictEqual(await world.it.importEffect(path.join(files, 'a.hlsl')), { name: 'Warm', problem: '' });
  const [{ id }] = own();
  world.it.setEffect(id, { values: [99] });
  assert.strictEqual(own()[0].sliders[0].value, 2); // within its ends
  assert.deepStrictEqual(world.game().slice(2), [`effect=${path.join(world.dir, 'effects', `${id}.hlsl`)}`, 'slider=2'].map((row) => (process.platform === 'linux' ? row.replace(/^effect=(.*)/, (all, file) => `effect=Z:${file.replace(/\//g, '\\')}`) : row)));
  // Brought in again: the same one, with its sliders where they were.
  await world.it.importEffect(path.join(files, 'a.hlsl'));
  assert.deepStrictEqual(own().map((effect) => [effect.id, effect.on, effect.sliders[0].value]), [[id, true, 2]]);
  wrong = 'Line 4: no such thing';
  await world.it.importEffect(path.join(files, 'b.hlsl'));
  assert.deepStrictEqual(own().map((effect) => [effect.name, effect.on, effect.problem]), [['Warm', true, ''], ['Cold', false, wrong]]);
  assert.strictEqual(world.game().filter((row) => row.startsWith('effect=')).length, 1);
  wrong = '';
  await world.it.importEffect(path.join(files, 'c.hlsl'));
  world.open();
  assert.strictEqual(own()[2].name, 'c'); // the file's name, and kept
  world.it.removeEffect(id);
  world.it.removeEffect('../../settings');
  assert.deepStrictEqual(own().map((effect) => effect.name), ['Cold', 'c']);
  assert.throws(() => world.it.setEffect(id, { on: true }), /gone/);
});

test('effects: what the game says about them', async () => {
  const world = graphics();
  await world.it.set({ level: 'rays' }, world.url);
  world.it.setEffect('comic', { on: true });
  await world.prepare();
  const say = (text) => fs.writeFileSync(path.join(world.dir, 'game.txt.status'), text);
  say('card=Some Card\nlevel=high\nproblem=memory\neffect=comic.hlsl (3,5-9): error X3004: undeclared identifier \'x\'\neffect=../x.hlsl ok\n');
  let info = world.it.info();
  assert.deepStrictEqual(info.playing, { card: 'Some Card', level: 'high', problem: 'memory' });
  assert.strictEqual(info.effects[0].problem, 'Line 3: undeclared identifier \'x\'');
  world.it.ended(LATE);
  assert.strictEqual(world.it.info().playing, null);
  assert.match(world.it.info().effects[0].problem, /Line 3/);
  world.it.setEffect('comic', { on: true }); // tried again
  info = world.it.info();
  assert.strictEqual(info.effects[0].problem, '');
});

test('the guard lets exactly our d3d11.dll through', async () => {
  const exe = 'C:\\Games\\Radon\\Client\\RobloxPlayerBeta.exe';
  const image = (file) => `image\t${file}`;
  const dll = 'c:\\games\\radon\\client\\D3D11.dll';
  const state = (shaders) => ({ exe, blocks: new Map(), base: null, shaders });
  assert.deepStrictEqual(guard.judge(image(dll), state('ab')), { own: dll }); // its bytes are compared then
  assert.deepStrictEqual(guard.judge(image(dll), state(null)), { sign: dll }); // not with the graphics off
  assert.deepStrictEqual(guard.judge(image('C:\\Games\\d3d11.dll'), state('ab')), { sign: 'C:\\Games\\d3d11.dll' });
  assert.strictEqual(guard.judgeSigned(dll, 'NotSigned').act, true);
  const root = folder({ 'RobloxPlayerBeta.exe': 'game', 'fmod.dll': 'sound', 'd3d11.dll': 'ours' });
  const own = guard();
  const names = async (...more) => Object.keys(await own.files(path.join(root, 'RobloxPlayerBeta.exe'), ...more));
  assert.deepStrictEqual(await names(), ['RobloxPlayerBeta.exe', 'fmod.dll']);
  assert.deepStrictEqual(await names('ab'), ['RobloxPlayerBeta.exe', 'fmod.dll', 'd3d11.dll']);
});

test('Wine takes our d3d11.dll only with the graphics on', () => {
  assert.doesNotMatch(platform.wineEnv({}).WINEDLLOVERRIDES, /d3d11/);
  const env = platform.wineEnv(platform.wineEnv({ RADON_SHADERS_FILE: 'Z:\\x\\game.txt' }));
  assert.strictEqual(env.WINEDLLOVERRIDES, 'mscoree,mshtml=;winemenubuilder.exe=d;d3d11=n,b');
});

test('offline play takes another game port when the usual one is taken', async () => {
  const held = require('dgram').createSocket('udp4');
  await new Promise((resolve) => held.bind({ port: 28977, exclusive: true }, resolve));
  try {
    assert.strictEqual(await freeGamePorts(2, [28976, 28980]), 28980);
    await assert.rejects(freeGamePorts(2, [28976]), /no free port/);
  } finally { held.close(); }
});

(async () => {
  let failed = 0;
  for (const [name, run] of tests) {
    try {
      await run();
      console.log(`ok    ${name}`);
    } catch (error) {
      failed += 1;
      console.log(`FAIL  ${name}\n${String(error.stack || error).split('\n').slice(0, 12).map((line) => `      ${line}`).join('\n')}`);
    }
  }
  await sleep(500); // folders being deleted in the background
  fs.rmSync(TEMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  console.log(failed ? `${failed} of ${tests.length} failed` : `All ${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
