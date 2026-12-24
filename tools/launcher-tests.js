'use strict';

// Tests for the launcher's parts that need no Electron: the game file updater
// (Launcher/gamefiles.js) against a small server on this PC, the bootstrapper's
// steps (bootstrapper.js), website links (playlink.js), what an interrupted
// update leaves (cleanup.js) and closing the game (Webserver/node/lib/joining.js,
// with a small Node program in place of the game).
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
  // The window is needed: no game files, or another server's link.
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
