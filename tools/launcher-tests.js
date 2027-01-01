'use strict';

// Tests for the launcher's parts that need no Electron: the game file updater
// (Launcher/gamefiles.js) against a small server on this PC, the bootstrapper's
// steps (bootstrapper.js), website links (playlink.js), what an interrupted
// update leaves (cleanup.js), closing the game (Webserver/node/lib/joining.js,
// with a small Node program in place of the game), the game graphics
// (shaders.js, guard.js) and offline play's game port (offline.js). More are in
// launcher-more-tests.js, the logs in launcher-log-tests.js, an install without
// the launcher's window in launcher-standalone-tests.js.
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
const addresses = require(path.join(__dirname, '..', 'Webserver', 'node', 'lib', 'addresses.js'));
const { closeClient } = require(path.join(__dirname, '..', 'Webserver', 'node', 'lib', 'joining.js'));
const gameShaders = require(path.join(LAUNCHER, 'shaders.js'));
const shaderpack = require(path.join(LAUNCHER, 'shaderpack.js'));
const packTool = require('./shaders/pack.js');
const { gitId } = require(path.join(LAUNCHER, 'dlss.js'));
const gameMenu = require(path.join(__dirname, '..', 'Webserver', 'node', 'lib', 'gamemenu.js'));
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

const GAME = (text) => ({ 'Client/RobloxPlayerBeta.exe': `game ${text}`, 'Client/fmod.dll': `sound ${text}`, 'Client/ClientDirect.txt': 'https://m.example.test/', 'Client/content/a.txt': text });

// slow: a pause between chunks; fail: answers by path; served counts requests.
async function server(version, files, { from = null, slow = 0, fail = {} } = {}) {
  const full = pack(files);
  const entry = (file, bytes) => ({ file, size: bytes.length, sha256: sha256(bytes) });
  const packages = { 'game-files.tar.zst': full };
  const manifest = { version, size: 1, sha256: sha256(Buffer.from('zip')), package: entry('game-files.tar.zst', full), deltas: {} };
  if (from) {
    const contents = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha256(Buffer.from(text))]));
    const delta = pack(Object.assign({}, from.changed, { '.delta.json': JSON.stringify({ from: from.version, to: version, removed: from.removed || [], contents }) }));
    const name = `game-files-from-${from.version}.tar.zst`;
    packages[name] = delta;
    manifest.deltas[from.version] = entry(name, delta);
  }
  const served = [];
  const web = http.createServer(async (request, response) => {
    const name = path.basename(request.url);
    served.push(name + (request.headers.range ? ` ${request.headers.range}` : ''));
    const broken = fail[name];
    if (broken) { response.writeHead(broken); response.end('{}'); return; }
    if (name === 'game-files.json') { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(manifest)); return; }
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
  assert.deepStrictEqual(two.served.filter((name) => name.endsWith('.zst')), ['game-files-from-aaaaaaaaaaaa.tar.zst']);
  assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: two.url, ui: fakeUi() }), 'current');
  one.close(); two.close();
});

test('a game with two clients gets the one, as an update, and does not start without it', async () => {
  const root = folder(GAME('one'));
  const two = { 'Client/RobloxPlayerBeta.exe': 'needs a proxy', 'Client/RobloxPlayerBetaDirect.exe': 'direct' };
  const old = await server('aaaaaaaaaaaa', Object.assign(GAME('one'), two));
  const files = install(root);
  await files.download(old.url);
  assert.strictEqual(files.intact(), false);
  const removed = ['Client/RobloxPlayerBetaDirect.exe'];
  const web = await server('bbbbbbbbbbbb', GAME('two'), { from: { version: 'aaaaaaaaaaaa', changed: GAME('two'), removed }, fail: { 'game-files.json': 500 } });
  const ui = fakeUi(['cancel']);
  await assert.rejects(bootstrapper.bringUpToDate({ files, url: web.url, ui }), /Cancelled/);
  assert.strictEqual(ui.seen[1], 'Could not check for updates? again'); // no "Play anyway"
  delete web.fail['game-files.json'];
  assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: web.url, ui: fakeUi() }), 'updated');
  assert.deepStrictEqual(web.served.filter((name) => name.endsWith('.zst')), ['game-files-from-aaaaaaaaaaaa.tar.zst']);
  assert.strictEqual(files.intact(), true);
  assert.strictEqual(fs.existsSync(path.join(root, 'Client', 'RobloxPlayerBetaDirect.exe')), false);
  old.close(); web.close();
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
    spoil(path.join(root, 'Client', 'fmod.dll'));
    assert.strictEqual((await files.check(web.url)).state, 'damaged');
    assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: web.url, ui: fakeUi() }), 'updated');
    assert.strictEqual(read(root, 'Client/fmod.dll'), 'sound one');
  }
  // Files from a launcher that kept no sizes.
  const state = JSON.parse(read(root, 'config/client-files.json'));
  delete state.key;
  fs.writeFileSync(path.join(root, 'config', 'client-files.json'), JSON.stringify(state));
  assert.strictEqual((await files.check(web.url)).state, 'current');
  fs.rmSync(path.join(root, 'Client', 'RobloxPlayerBeta.exe'));
  assert.strictEqual((await files.check(web.url)).state, 'damaged');
  web.close();
});

test('a check that fails asks, and "Play anyway" is only for whole files', async () => {
  const root = folder();
  const web = await server('aaaaaaaaaaaa', GAME('one'));
  const files = install(root);
  await files.download(web.url);
  web.fail['game-files.json'] = 500;
  let ui = fakeUi(['anyway']);
  assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: web.url, ui }), 'anyway');
  assert.deepStrictEqual(ui.seen, [T.connect, 'Could not check for updates? again/anyway']);
  await assert.rejects(bootstrapper.bringUpToDate({ files, url: web.url, ui: fakeUi(['cancel']) }), /^Error: Cancelled\.$/);
  fs.rmSync(path.join(root, 'Client', 'fmod.dll'));
  ui = fakeUi(['cancel']);
  await assert.rejects(bootstrapper.bringUpToDate({ files, url: web.url, ui }), /Cancelled/);
  assert.strictEqual(ui.seen[1], 'Could not check for updates? again');
  // "Try again" once the server is back.
  ui = fakeUi(['again']);
  ui.ask = async () => { delete web.fail['game-files.json']; return 'again'; };
  assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: web.url, ui }), 'updated');
  web.close();
});

test('a server without game files does not hold a game up', async () => {
  const root = folder();
  const web = await server('aaaaaaaaaaaa', GAME('one'));
  const files = install(root);
  await files.download(web.url);
  web.fail['game-files.json'] = 404;
  assert.strictEqual(await bootstrapper.bringUpToDate({ files, url: web.url, ui: fakeUi() }), 'current');
  web.close();
});

test('an update the server refuses asks, and the old files still play', async () => {
  const root = folder();
  const one = await server('aaaaaaaaaaaa', GAME('one'));
  const files = install(root);
  await files.download(one.url);
  const two = await server('bbbbbbbbbbbb', GAME('two'), { fail: { 'game-files.tar.zst': 403 } });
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
  assert.ok(web.served.some((name) => /^game-files\.tar\.zst bytes=\d+-$/.test(name)), web.served.join(', '));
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

// The key of this run's shader packs, and one of them; more: other rows for its head.
const PACK_PEM = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
const PACK_KEY = shaderpack.keyFrom(packTool.publicHalf(PACK_PEM));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1, 2, 3]);
function packOf({ id = 'dusk', base = 'high', more = [], picture = PNG, pem = PACK_PEM } = {}) {
  const rows = ['api=1', `id=${id}`, `name=Pack ${id}`, 'author=Radon', 'version=1.2', 'about=Warm evenings.', `base=${base}`, 'slider=Rays|0|2|1', 'slider=Film|0|1|0.25', 'pass=instead|light||0|Picture,Depth|', ...more];
  return packTool.seal(rows, [Buffer.concat([Buffer.from('DXBC'), Buffer.alloc(60)])], picture, pem);
}
const packFileOf = (options) => path.join(folder({ 'a pack.radonfx': packOf(options) }), 'a pack.radonfx');

// A launcher with its app data, a game folder and a server that has a DLL.
// has: the server's DLL (null: an older server); asked counts its requests.
// idle: the server wants it next to every game; rows: this client's menu has ours.
// helper: the program for DLSS there, null: none; card: this PC can do it.
function graphics({ has = 'dll one', check = async () => null, idle = undefined, rows = false, helper = null, card = false, able = '', packKey = PACK_KEY } = {}) {
  const root = folder({ 'Client/RobloxPlayerBeta.exe': 'game' });
  const world = { has, asked: [], dir: path.join(root, 'data'), exe: path.join(root, 'Client', 'RobloxPlayerBeta.exe'), dll: path.join(root, 'Client', 'd3d11.dll'), url: 'http://server.test' };
  const answer = (status, bytes) => ({ ok: status === 200, status, json: async () => JSON.parse(bytes), arrayBuffer: async () => Buffer.from(bytes) });
  const fetchFile = async (url) => {
    world.asked.push(url.replace(world.url, ''));
    if (world.has === null) return answer(404, '{"error":"unknown launcher request"}');
    if (url.endsWith('/api/launcher/shaders')) return answer(200, JSON.stringify({ sha256: sha256(Buffer.from(world.has)), size: world.has.length, url: '/download/radonfx.dll?v=1', idle, dlss: helper && { sha256: sha256(Buffer.from(helper)), size: helper.length, url: '/download/radondlss.exe?v=1' } }));
    if (url.includes('radondlss.exe')) return answer(200, helper);
    assert.notStrictEqual(url, NVIDIA.url, 'main.js has another way for NVIDIA\'s file');
    return answer(200, world.sends || world.has);
  };
  world.nvidia = ['their ', 'file'];
  const NVIDIA = { url: 'https://nvidia.test/nvngx_dlss.dll', size: 10, id: gitId(Buffer.from('their file')) };
  const fetchNvidia = async (url) => {
    world.asked.push(url);
    return Object.assign(answer(200, ''), { body: (async function* parts() { for (const part of world.nvidia) yield Buffer.from(part); }()) });
  };
  const dlss = { card: async () => card, check: async () => able, nvidia: NVIDIA, fetchNvidia };
  world.picks = 0;
  world.open = () => { world.it = gameShaders({ dir: world.dir, check, packKey, fetchFile, exe: () => world.exe, hasRows: () => rows, onPick: () => { world.picks += 1; }, dlss }); return world.it; };
  world.open();
  world.there = () => (fs.existsSync(world.dll) ? fs.readFileSync(world.dll, 'utf8') : null);
  world.game = () => fs.readFileSync(path.join(world.dir, 'game.txt'), 'utf8').trim().split('\n');
  world.prepare = (url = world.url) => world.it.prepare({ url, exe: world.exe });
  world.say = (text) => fs.writeFileSync(path.join(world.dir, 'game.txt.status'), text);
  return world;
}
const LATE = { code: 0, seconds: 900, stopped: false };
const CRASH = { code: 3221225477, seconds: 12, stopped: false };
const EFFECT = '// name: Warm\n// author: Somebody\n// slider: Heat | 0 | 2 | 0.5\nfloat3 effect(float2 uv) { return Color(uv); }\n';

test('game graphics: off by default, and then nothing is asked or placed', async () => {
  const world = graphics();
  assert.strictEqual(world.it.info().level, 'off');
  assert.deepStrictEqual(await world.prepare(), { sha256: null, env: {}, note: null, menu: { level: 'off', rate: 60 } });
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
  assert.deepStrictEqual(world.game(), ['level=high', 'rate=60', 'strength=0.50']);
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

// --- DLSS -------------------------------------------------------------------------

const RTX = { helper: 'our helper', card: true };
const dlssRows = (world) => world.game().filter((row) => /^(dlss|model)=/.test(row));

test('DLSS: only offered with a card for it', async () => {
  const world = graphics({ helper: 'our helper' });
  await world.it.set({ dlss: '4' }, world.url);
  assert.strictEqual(world.it.info().dlss, null);
  assert.deepStrictEqual(await world.prepare(), { sha256: null, env: {}, note: null, menu: { level: 'off', rate: 60 } });
  assert.deepStrictEqual(world.asked, []);
  await assert.rejects(world.it.set({ dlss: '5' }), /Unknown/);
});

test('DLSS: the file from NVIDIA only comes when the player says so, then it is on without a level', async () => {
  const world = graphics(RTX);
  await world.it.set({ dlss: '4.5' }, world.url);
  assert.deepStrictEqual(world.it.info().dlss, { model: '4.5', file: false, loading: null, problem: '' });
  assert.deepStrictEqual(world.asked, ['/api/launcher/shaders', '/download/radonfx.dll?v=1', '/download/radondlss.exe?v=1']);
  assert.strictEqual((await world.prepare()).sha256, null); // nothing to do yet
  const info = await world.it.getDlssFile();
  assert.deepStrictEqual(info.dlss, { model: '4.5', file: true, loading: null, problem: '' });
  assert.strictEqual(fs.readFileSync(path.join(world.dir, 'dlss', 'nvngx_dlss.dll'), 'utf8'), 'their file');
  assert.strictEqual(fs.readFileSync(path.join(world.dir, 'dlss', 'radondlss.exe'), 'utf8'), 'our helper');
  const ready = await world.prepare();
  assert.strictEqual(ready.sha256, sha256(Buffer.from('dll one')));
  assert.strictEqual(world.game()[0], 'level=off');
  assert.strictEqual(dlssRows(world).length, 2);
  assert.ok(dlssRows(world)[0].endsWith('radondlss.exe'));
  assert.strictEqual(dlssRows(world)[1], 'model=4.5');
  assert.strictEqual(world.it.active(), false); // F8 is for the levels
  world.say('card=Some Card\nlevel=off\ndlss=memory\n');
  assert.strictEqual(world.it.info().playing.dlss, 'memory');
  await world.it.set({ dlss: 'off' }, world.url);
  assert.deepStrictEqual(dlssRows(world), []);
  world.it.ended(LATE);
  assert.strictEqual(world.there(), null);
  await world.it.set({ dlss: '4' }, world.url); // both are here: no second download
  assert.deepStrictEqual(dlssRows(world)[1], 'model=4');
  assert.strictEqual(world.asked.filter((url) => url.includes('nvidia')).length, 1);
  assert.strictEqual(world.open().info().dlss, null); // not looked for a card yet
  assert.ok((await world.prepare(null)).sha256); // offline play
});

test('DLSS: a wrong file or none, a server without it, a card that cannot', async () => {
  const bad = graphics(RTX);
  await bad.it.set({ dlss: '4' }, bad.url);
  bad.nvidia = ['other file'];
  assert.match((await bad.it.getDlssFile()).dlss.problem, /did not download right/);
  bad.nvidia = ['much longer', ' than it should be'];
  assert.match((await bad.it.getDlssFile()).dlss.problem, /did not download right/);
  assert.strictEqual(bad.it.info().dlss.file, false);
  assert.strictEqual((await bad.prepare()).sha256, null);
  const old = graphics({ card: true });
  await old.it.set({ dlss: '4' }, old.url);
  assert.match(old.it.info().dlss.problem, /server does not have DLSS/);
  const weak = graphics({ ...RTX, able: 'Your card cannot do DLSS.' });
  await weak.it.set({ dlss: '4' }, weak.url);
  assert.match((await weak.it.getDlssFile()).dlss.problem, /cannot do/);
  assert.strictEqual((await weak.prepare()).sha256, null);
  assert.deepStrictEqual(dlssRows(weak), []);
});

test('DLSS: two games that close right away turn it off too', async () => {
  const world = graphics(RTX);
  await world.it.set({ dlss: '4' }, world.url);
  await world.it.getDlssFile();
  await world.prepare();
  assert.match(world.it.ended(CRASH), /next game runs without/);
  assert.match((await world.prepare()).note, /closed right away/);
  world.it.ended(LATE);
  await world.prepare();
  assert.match(world.it.ended(CRASH), /off now/);
  assert.strictEqual(world.it.info().dlss.model, 'off');
});

// --- shader packs ---------------------------------------------------------------------

test('shader pack: imported, picked like a level, its sliders, removed', async () => {
  const world = graphics({ has: 'dll RADON PACK 1' });
  const { id, sliders, picture } = world.it.importPack(packFileOf());
  assert.deepStrictEqual([id, sliders.length, picture], ['dusk', 2, `data:image/png;base64,${PNG.toString('base64')}`]);
  const shown = () => world.it.info().packs[0];
  assert.deepStrictEqual([shown().name, shown().author, shown().version, shown().about, shown().on], ['Pack dusk', 'Radon', '1.2', 'Warm evenings.', false]);
  assert.strictEqual(world.it.packPicture('dusk'), picture);
  assert.strictEqual(world.it.packPicture('constructor'), null);
  world.it.setPack('dusk', { on: true, values: [5, 'x'] });
  assert.strictEqual(world.it.info().level, 'high');
  assert.ok((await world.prepare()).sha256);
  const kept = path.join(world.dir, 'packs', 'dusk.radonfx');
  assert.deepStrictEqual(world.game().slice(0, 6), ['level=high', 'rate=60', 'strength=1.00', `pack=${kept}`, 'slider=2', 'slider=0.25']);
  world.it.setPack('dusk', { values: [0.5, 1] }); // while it runs
  assert.deepStrictEqual(world.game().slice(4), ['slider=0.5', 'slider=1']);
  assert.strictEqual(world.open().info().packs[0].on, true); // kept
  assert.strictEqual(world.it.info().packsWait, false);
  await world.it.set({ level: 'high' }, world.url); // the plain level again
  assert.strictEqual(shown().on, false);
  assert.deepStrictEqual(world.game(), ['level=high', 'rate=60', 'strength=1.00']);
  world.it.setPack('dusk', { on: true });
  world.it.removePack('dusk');
  assert.deepStrictEqual([world.it.info().packs, fs.existsSync(kept), world.game().length], [[], false, 3]);
  assert.throws(() => world.it.setPack('dusk', { on: true }), /gone/);
});

test('shader pack: only ours, whole and not too new', () => {
  const world = graphics();
  const other = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  const refused = (bytes, why) => assert.throws(() => world.it.importPack(path.join(folder({ 'x.radonfx': bytes }), 'x.radonfx')), why);
  const good = packOf();
  refused(packOf({ pem: other }), /not one of ours/);
  for (const at of [8, 80, good.length - 1]) { // in the signature, the head and the picture
    const changed = Buffer.from(good);
    changed[at] ^= 1;
    refused(changed, /not one of ours/);
  }
  refused(Buffer.concat([good, Buffer.from('more')]), /not one of ours/);
  refused(good.subarray(0, good.length - 1), /not one of ours/);
  refused(Buffer.from('float3 effect(float2 uv)'), /not a shader pack/);
  refused(Buffer.alloc(5 * 1024 * 1024), /too big/);
  refused(packOf({ more: ['api=2'] }), /newer launcher/);
  refused(packOf({ id: '../up' }), /broken/);
  refused(packOf({ base: 'ultra' }), /broken/);
  assert.deepStrictEqual(world.it.info().packs, []);
  const none = graphics({ packKey: null }); // before there is a key
  assert.strictEqual(none.it.info().packs, null);
  assert.throws(() => none.it.importPack(packFileOf()), /no shader packs yet/);
});

test('shader pack: a file changed on disk does not get to the game', async () => {
  const world = graphics();
  world.it.importPack(packFileOf());
  world.it.setPack('dusk', { on: true });
  const kept = path.join(world.dir, 'packs', 'dusk.radonfx');
  fs.writeFileSync(kept, `${fs.readFileSync(kept, 'latin1')}x`);
  assert.match(world.it.info().packs[0].problem, /not one of ours/);
  await world.prepare();
  assert.deepStrictEqual(world.game(), ['level=high', 'rate=60', 'strength=1.00']);
  fs.rmSync(kept);
  assert.match(world.it.info().packs[0].problem, /Import it again/);
  world.it.importPack(packFileOf());
  assert.deepStrictEqual([world.it.info().packs[0].problem, world.it.info().packs[0].on], ['', true]);
});

test('shader pack: what the game says about it, a pick in its menu, an older server', async () => {
  const world = graphics(); // its DLL does not know them
  world.it.importPack(packFileOf());
  world.it.setPack('dusk', { on: true });
  await world.prepare();
  assert.strictEqual(world.it.info().packsWait, true);
  world.say('asked=high\npicks=0\npack=dusk.radonfx It is too slow on this graphics card.\n');
  assert.strictEqual(world.it.info().packs[0].problem, 'It is too slow on this graphics card.');
  world.say('asked=high\npicks=0\npack=dusk.radonfx ok\n');
  assert.strictEqual(world.it.info().packs[0].problem, '');
  world.say('asked=low\npicks=1\npack=dusk.radonfx off\n');
  assert.deepStrictEqual([world.it.info().level, world.it.info().packs[0].on], ['low', false]);
  assert.strictEqual(world.game().some((row) => row.startsWith('pack=')), false);
});

test('shader pack: the key in the game goes through the levels and then the packs', async () => {
  const world = graphics();
  world.it.importPack(packFileOf());
  world.it.importPack(packFileOf({ id: 'noon', base: 'medium' }));
  const names = [];
  for (let i = 0; i < 7; i++) names.push(await world.it.next());
  assert.deepStrictEqual(names.slice(3), ['Ray tracing', 'Pack dusk', 'Pack noon', 'Off']);
  assert.strictEqual(world.it.info().level, 'off');
});

test('shader pack: two games that close right away turn it off too', async () => {
  const world = graphics();
  world.it.importPack(packFileOf());
  world.it.setPack('dusk', { on: true });
  await world.prepare();
  world.it.ended(CRASH);
  await world.prepare();
  world.it.ended(LATE);
  await world.prepare();
  world.it.ended(CRASH);
  assert.deepStrictEqual([world.it.info().level, world.it.info().packs[0].on], ['off', false]);
});

test('shader pack: the tool says what is wrong with a pack.json', () => {
  const plan = (change) => {
    const info = { id: 'x', name: 'X', author: 'A', version: '1.0', base: 'medium', targets: { Fog: { size: '1/2', format: 'r8' } }, passes: [{ file: 'a.hlsl', after: 'final', in: ['Now', 'Fog'], out: ['Now'] }] };
    change(info);
    return packTool.plan(folder({ 'pack.json': JSON.stringify(info) }));
  };
  assert.match(plan(() => {}).shaders[0].head, /Texture2D<float> Fog : register\(t1\);\nRWTexture2D<float4> Out : register\(u0\);/);
  const wrong = (change, why) => assert.throws(() => plan(change), why);
  wrong((info) => { info.id = 'A b'; }, /id has to be/);
  wrong((info) => { info.passes[0].in.push('Fog.last'); }, /"keep": true/);
  wrong((info) => { info.passes[0].in.push('Nothing'); }, /no picture Nothing/);
  wrong((info) => { info.passes[0].out = ['Lit']; }, /own targets/);
  wrong((info) => { info.passes[0].after = 'bounce'; }, /medium has no bounce/);
  wrong((info) => { info.passes[0] = { file: 'a.hlsl', instead: 'glow' }; }, /after it/);
});

test('shader pack: the example in the repository can be built and imported', async () => {
  try { packTool.findFxc(); } catch (error) { return; } // needs a Windows SDK
  const root = folder({ 'key.pem': PACK_PEM });
  const { file } = await packTool.build(path.join(__dirname, 'shaders', 'packs', 'example'), { key: path.join(root, 'key.pem'), out: path.join(root, 'example.radonfx') });
  const world = graphics();
  world.it.setPack(world.it.importPack(file).id, { on: true });
  assert.deepStrictEqual([world.it.info().level, world.it.info().packs[0].sliders.length], ['low', 2]);
});

test('shader pack: the DLL and the tool know the same names', () => {
  const source = fs.readFileSync(path.join(__dirname, 'shaders', 'src', 'passes.cpp'), 'utf8');
  const steps = /kSteps\[\] = \{([^}]*)\}/.exec(source)[1].match(/\w+/g);
  assert.deepStrictEqual(steps, Object.keys(packTool.STEPS));
  const pictures = [.../kPictures\[\] = \{([^]*?)\n\};/.exec(source)[1].matchAll(/\{ "(\w+)"/g)].map(([, name]) => name);
  assert.deepStrictEqual(pictures.sort(), Object.keys(packTool.PICTURES).sort());
  const number = (file, what) => Number(what.exec(fs.readFileSync(file, 'utf8'))[1]);
  assert.strictEqual(number(path.join(__dirname, 'shaders', 'src', 'pack.cpp'), /int API = (\d+)/), shaderpack.API);
});

// --- the resolution -----------------------------------------------------------------

test('resolution: 100% changes nothing, less brings the DLL without a level', async () => {
  const world = graphics({ has: 'dll RADON SCALE 1' });
  assert.deepStrictEqual([world.it.info().scale, world.it.info().scaleProblem], [100, '']);
  await world.it.set({ scale: 100 }, world.url);
  assert.strictEqual((await world.prepare()).sha256, null);
  assert.deepStrictEqual(world.asked, []);
  await world.it.set({ scale: 50 }, world.url);
  assert.notStrictEqual((await world.prepare()).sha256, null);
  assert.deepStrictEqual(world.game(), ['level=off', 'rate=60', 'strength=1.00', 'scale=50']);
  assert.strictEqual(world.it.active(), false); // F8 stays the player's
  await world.it.set({ scale: 75 }, world.url);
  assert.strictEqual(world.game()[3], 'scale=75');
  await world.it.set({ scale: 100 }, world.url);
  assert.strictEqual(world.game().length, 3);
  world.it.ended(LATE);
  await assert.rejects(world.it.set({ scale: 10 }), /Unknown/);
  await world.it.set({ scale: 75 }, world.url);
  assert.strictEqual(world.open().info().scale, 75);
});

test('resolution: what is in its way', async () => {
  const world = graphics({ has: 'dll RADON SCALE 1' });
  await world.it.set({ scale: 50 }, world.url);
  await world.prepare();
  for (const [said, problem] of [['ok', ''], ['memory', 'memory'], ['other', 'other']]) {
    world.say(`card=Some Card\nlevel=off\nscale=50 ${said}\n`);
    assert.strictEqual(world.it.info().scaleProblem, problem);
  }
  world.it.ended(LATE);
  const older = graphics(); // the server's DLL knows nothing of it
  await older.it.set({ scale: 50 }, older.url);
  assert.strictEqual(older.it.info().scaleProblem, 'old');
  await older.it.set({ scale: 100 }, older.url);
  assert.strictEqual(older.it.info().scaleProblem, '');
});

test('resolution: two early crashes turn it off too', async () => {
  const world = graphics({ has: 'dll RADON SCALE 1' });
  await world.it.set({ scale: 50 }, world.url);
  await world.prepare();
  assert.match(world.it.ended(CRASH), /runs without/);
  await world.prepare(); // that one
  world.it.ended(LATE);
  await world.prepare();
  assert.match(world.it.ended(CRASH), /are off now/);
  assert.strictEqual(world.it.info().scale, 100);
});

// --- the rows in the game's own menu ------------------------------------------------

const IDLE = { has: 'dll RADON MENU 1', idle: true, rows: true };
const idles = process.platform === 'win32'; // only there

test('the game\'s menu: the DLL is there with the shaders off too, and says nothing about it', async () => {
  const world = graphics(IDLE);
  const ready = await world.prepare();
  assert.strictEqual(ready.note, null);
  assert.deepStrictEqual(ready.menu, { level: 'off', rate: 60 });
  assert.strictEqual(world.there(), idles ? IDLE.has : null);
  assert.strictEqual(ready.sha256, idles ? sha256(Buffer.from(IDLE.has)) : null);
  assert.strictEqual(world.it.active(), false); // F8 stays the player's
  world.it.ended(LATE);
  assert.strictEqual(world.there(), null);
});

test('the game\'s menu: nothing extra with an older server, game or DLL, or none', async () => {
  for (const other of [{ idle: undefined }, { idle: false }, { rows: false }, { has: 'dll one' }, { has: null }]) {
    const world = graphics({ ...IDLE, ...other });
    assert.deepStrictEqual(await world.prepare(), { sha256: null, env: {}, note: null, menu: { level: 'off', rate: 60 } });
    assert.strictEqual(world.there(), null);
    assert.strictEqual(world.it.info().problem, '');
  }
  const world = graphics(IDLE); // somebody else's: guard.js ends the game, but nobody hears of our shaders
  fs.writeFileSync(world.dll, 'another program');
  assert.deepStrictEqual([(await world.prepare()).note, world.there()], [null, 'another program']);
});

test('the game\'s menu: one early crash with the shaders off, and that DLL stays away until it is wanted', async () => {
  if (!idles) return;
  const world = graphics(IDLE);
  await world.prepare();
  assert.strictEqual(world.it.ended(CRASH), null);
  assert.strictEqual(world.it.info().note, '');
  world.open();
  assert.strictEqual((await world.prepare()).sha256, null);
  world.it.ended(LATE);
  world.has += ' two'; // another one gets its chance
  assert.notStrictEqual((await world.prepare()).sha256, null);
  world.it.ended(CRASH);
  await world.it.set({ level: 'low' }, world.url);
  assert.notStrictEqual((await world.prepare()).sha256, null);
});

test('the game\'s menu: a pick there is the launcher\'s setting at once', async () => {
  if (!idles) return;
  const world = graphics(IDLE);
  await world.prepare();
  world.say('card=Some Card\nlevel=off\nasked=off\nrate=60\npicks=0\n');
  assert.deepStrictEqual([world.it.info().level, world.it.info().rate, world.picks], ['off', 60, 0]);
  world.say('card=Some Card\nlevel=medium\nproblem=memory\nasked=high\nrate=144\npicks=2\n');
  const info = world.it.info();
  assert.deepStrictEqual([info.level, info.rate, info.playing.level, world.picks], ['high', 144, 'medium', 1]);
  assert.deepStrictEqual(world.game(), ['level=high', 'rate=144', 'strength=1.00']);
  assert.strictEqual(world.it.active(), true);
  // The same status again is not a pick, so what is changed here stays.
  await world.it.set({ level: 'low', rate: 240 }, world.url);
  assert.deepStrictEqual([world.it.info().level, world.it.info().rate], ['low', 240]);
  assert.deepStrictEqual(world.game().slice(0, 2), ['level=low', 'rate=240']);
  // One right before a change here is not lost.
  world.say('card=Some Card\nlevel=low\nasked=low\nrate=0\npicks=3\n');
  await world.it.set({ strength: 0.5 }, world.url);
  assert.deepStrictEqual(world.game(), ['level=low', 'rate=0', 'strength=0.50']);
  // Nonsense is no setting.
  world.say('asked=ultra\nrate=1000\npicks=4\n');
  assert.deepStrictEqual([world.it.info().level, world.it.info().rate], ['low', 0]);
  assert.strictEqual(world.it.ended({ ...LATE, menu: { level: 'low', rate: 0 } }), null);
  assert.strictEqual(world.open().info().rate, 0);
  await assert.rejects(world.it.set({ rate: 75 }), /Unknown/);
});

test('the game\'s menu: without the DLL its picks come when the game closed', async () => {
  const world = graphics({ rows: true });
  await world.it.set({ rate: 120 }, world.url);
  assert.deepStrictEqual((await world.prepare()).menu, { level: 'off', rate: 120 });
  world.it.ended({ ...LATE, menu: { level: 'rays', rate: 120 } });
  assert.deepStrictEqual([world.it.info().level, world.it.info().rate], ['rays', 120]);
  // Changed here while it ran: that is newer than what the game started with.
  await world.prepare();
  await world.it.set({ rate: 240 }, world.url);
  world.it.ended({ ...LATE, menu: { level: 'low', rate: 144 } });
  assert.deepStrictEqual([world.it.info().level, world.it.info().rate], ['low', 240]);
  // Game files without the rows have no limit to set.
  assert.strictEqual(graphics().it.info().rate, null);
});

test('the game\'s menu: what the client keeps', () => {
  const root = folder();
  const [file, copy] = ['a/settings.xml', 'a/copy.xml'].map((name) => path.join(root, name));
  gameMenu.put([file, copy], { level: 'off', rate: 60 });
  assert.strictEqual(fs.existsSync(file), false); // as the client starts anyway
  gameMenu.put([file, copy], { level: 'rays', rate: 0 });
  assert.deepStrictEqual(gameMenu.read(file), { level: 'rays', rate: 0 });
  assert.strictEqual(fs.existsSync(copy), false);
  const own = '<roblox>\n\t<Item class="UserGameSettings" referent="RBX0">\n\t\t<Properties>\n\t\t\t<string name="CompletedTutorials">Jumping,RadonRate60,</string>\n\t\t\t<float name="MasterVolume">0.3</float>\n\t\t</Properties>\n\t</Item>\n</roblox>';
  fs.writeFileSync(file, own);
  fs.writeFileSync(copy, own.replace(/\t\t\t<string.*\n/, ''));
  gameMenu.put([file, copy], { level: 'high', rate: 144 });
  assert.strictEqual(fs.readFileSync(file, 'utf8'), own.replace('Jumping,RadonRate60,', 'Jumping,RadonRate144,RadonShadersHigh,'));
  assert.deepStrictEqual(gameMenu.read(copy), { level: 'high', rate: 144 });
  assert.match(fs.readFileSync(copy, 'utf8'), /MasterVolume/);
  // Half a file is not ours to mend.
  fs.writeFileSync(file, own.slice(0, 150));
  gameMenu.put([file], { level: 'low', rate: 60 });
  assert.strictEqual(fs.readFileSync(file, 'utf8'), own.slice(0, 150));
  assert.strictEqual(gameMenu.read(file), null);
  assert.strictEqual(gameMenu.read(path.join(root, 'none.xml')), null);
  assert.strictEqual(gameMenu.hasRows(file), false);
  assert.strictEqual(gameMenu.hasRows(path.join(root, 'none.exe')), false);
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
  assert.deepStrictEqual(world.game().slice(3), [`effect=${path.join(world.dir, 'effects', `${id}.hlsl`)}`, 'slider=2'].map((row) => (process.platform === 'linux' ? row.replace(/^effect=(.*)/, (all, file) => `effect=Z:${file.replace(/\//g, '\\')}`) : row)));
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
  assert.deepStrictEqual(info.playing, { card: 'Some Card', level: 'high', problem: 'memory', dlss: '' });
  assert.strictEqual(info.effects[0].problem, 'Line 3: undeclared identifier \'x\'');
  world.it.ended(LATE);
  assert.strictEqual(world.it.info().playing, null);
  assert.match(world.it.info().effects[0].problem, /Line 3/);
  world.it.setEffect('comic', { on: true }); // tried again
  info = world.it.info();
  assert.strictEqual(info.effects[0].problem, '');
});

// A stand-in for the game client or RCC: its size, and the names in their places.
function program(name) {
  const { size, strings } = addresses.PROGRAMS[name];
  const data = Buffer.alloc(size, 0);
  for (const [at, local, , length] of strings) {
    data.write(local, at, 'latin1');
    if (length) data.set([0x6a, local.length], length - 1);
  }
  return data;
}
const textAt = (data, at) => data.toString('latin1', at, data.indexOf(0, at));

test('the programs are pointed at a domain and back, byte for byte', () => {
  for (const name of ['client', 'server']) {
    const local = program(name);
    const data = Buffer.from(local);
    assert.strictEqual(addresses.programOf(data), name);
    assert.strictEqual(addresses.point(data, null).length, 0);
    addresses.point(data, 'rbx2017.com');
    assert.strictEqual(addresses.point(data, 'rbx2017.com').length, 0);
    const names = () => addresses.PROGRAMS[name].strings.map(([at]) => textAt(data, at));
    const now = names();
    for (const text of ['rbx2017.com', 'm.', 'http://m.', 'https://m.', 'assetgame.rbx2017.com', 'http://m.rbx2017.com', '%s://%sapi.rbx2017.com/%s?apiKey=%s']) assert.ok(now.includes(text), `${name}: ${text}`);
    for (const [at, , , length] of addresses.PROGRAMS[name].strings) if (length) assert.strictEqual(data[length], textAt(data, at).length);
    // The game server goes on trusting localhost.; the client cannot.
    assert.strictEqual(now.some((text) => text.includes('localhost.')), name === 'server');
    // A longer name: nothing is half done.
    const before = Buffer.from(data);
    assert.throws(() => addresses.point(data, 'a-name-with-many-letters.example.com'), /too long/);
    assert.ok(data.equals(before));
    addresses.point(data, 'ab.net'); // and a shorter one leaves nothing of the longer
    for (const text of ['.ab.net', 'ab.net/', 'm', 'http://m', 'https://m']) assert.ok(names().includes(text), `${name}: ${text}`);
    addresses.point(data, null);
    assert.ok(data.equals(local));
  }
  assert.throws(() => addresses.point(Buffer.alloc(100), null), /not one of/);
  const settings = '<Settings>\r\n\t<BaseUrl>http://localhost./</BaseUrl>\r\n</Settings>';
  assert.strictEqual(addresses.pointSettings(settings, 'rbx2017.com'), settings.replace('localhost.', 'm.rbx2017.com'));
  assert.strictEqual(addresses.pointSettings(addresses.pointSettings(settings, 'rbx2017.com'), null), settings);
});

test('offline play makes its own client from the one for the domain', () => {
  const key = (letter) => `BgIAAA${letter.repeat(192)}==`;
  const client = program('client');
  addresses.point(client, 'rbx2017.com');
  client.write('\\AppSettings.xml', 0xBAA220, 'latin1');
  client.write(key('A'), 0x400000, 'latin1');
  const settings = '<Settings>\r\n<BaseUrl>http://m.rbx2017.com/</BaseUrl></Settings>';
  const root = folder({ 'Client/RobloxPlayerBeta.exe': client, 'Client/AppSettings.xml': settings, 'Client/ClientDirect.txt': 'https://m.rbx2017.com/',
    'Offline/Server/RCCService.exe': `x${key('B')}x`, 'Offline/Webserver/www/a.txt': '',
    'Webserver/node/lib/addresses.js': fs.readFileSync(path.join(__dirname, '..', 'Webserver', 'node', 'lib', 'addresses.js')) });
  const { clientExe } = require('../Launcher/offline')({ root }).prepare();
  assert.strictEqual(clientExe, path.join(root, 'Client', 'RobloxPlayerBetaOffline.exe'));
  const made = fs.readFileSync(clientExe);
  assert.strictEqual(textAt(made, 0xBAA220), '\\AppSettingO.xml');
  assert.strictEqual(textAt(made, 0xBC9C7C), 'localhost.');
  assert.ok(!made.includes('rbx2017'));
  const own = /BgIAAA[A-Za-z0-9+/]+=*/.exec(read(root, 'Offline/Server/RCCService.exe'))[0];
  assert.notStrictEqual(own, key('B'));
  assert.strictEqual(textAt(made, 0x400000), own);
  assert.strictEqual(read(root, 'Client/AppSettingO.xml'), settings.replace('m.rbx2017.com', 'localhost.'));
  // The players' client stays as it was.
  assert.ok(fs.readFileSync(path.join(root, 'Client', 'RobloxPlayerBeta.exe')).equals(client));
  assert.strictEqual(read(root, 'Client/AppSettings.xml'), settings);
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

require('./launcher-more-tests.js')({ test, folder, server, install, fakeUi, sleep });
require('./launcher-log-tests.js')({ test, folder });
require('./launcher-standalone-tests.js')({ test, folder });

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
