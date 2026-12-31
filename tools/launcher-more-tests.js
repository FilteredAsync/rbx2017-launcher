'use strict';

// More of tools/launcher-tests.js, which runs these: the launcher's pages from
// the server (Launcher/uibundle.js, Webserver/node/lib/launcherui.js).

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const zlib = require('zlib');
const { EventEmitter } = require('events');

const ROOT = path.join(__dirname, '..');
const LAUNCHER = path.join(ROOT, 'Launcher');
const LIB = path.join(ROOT, 'Webserver', 'node', 'lib');
const uiBundles = require(path.join(LAUNCHER, 'uibundle.js'));
const bootstrapper = require(path.join(LAUNCHER, 'bootstrapper.js'));
const launcherUi = require(path.join(LIB, 'launcherui.js'));

// What the pages ask for (preload.js) has exactly one answer in the launcher:
// Electron does not start the launcher with two for the same name.
function bridgeCalls() {
  const files = fs.readdirSync(LAUNCHER).filter((name) => name.endsWith('.js') && name !== 'preload.js');
  const handled = [];
  for (const name of files) for (const match of fs.readFileSync(path.join(LAUNCHER, name), 'utf8').matchAll(/(?<!protocol\.)\bhandle\('([a-z0-9:-]+)'/g)) handled.push(match[1]);
  const preload = fs.readFileSync(path.join(LAUNCHER, 'preload.js'), 'utf8');
  return { handled, asked: [...preload.matchAll(/ipcRenderer\.invoke\('([^']+)'/g)].map((match) => match[1]), names: [...preload.matchAll(/^  (\w+): /gm)].map((match) => match[1]) };
}

module.exports = ({ test, folder }) => {
  test('the bridge: everything the pages can ask has one answer in the launcher', () => {
    const { handled, asked, names } = bridgeCalls();
    const twice = (list) => list.filter((name, n) => list.indexOf(name) !== n);
    assert.ok(handled.length > 100 && asked.length > 100, `${handled.length} ${asked.length}`);
    assert.deepStrictEqual(twice(handled), [], 'handled twice');
    assert.deepStrictEqual(twice(names), [], 'the same name twice in preload.js');
    assert.deepStrictEqual([...new Set(asked)].filter((name) => !handled.includes(name)), [], 'nobody answers');
  });

  // --- the launcher's own settings, and the loading page -----------------------------

  test('the launcher\'s settings: a fixed set of values, nothing else of the file is touched', () => {
    let config = { centralUrl: 'https://x.test', launcher: { extras: true, cacheGB: 3, somethingNewer: 1 } };
    const options = require(path.join(LAUNCHER, 'options.js'))({ load: () => config, save: (next) => { config = next; } });
    assert.deepStrictEqual(options.get(), { extras: true, messageNotices: true, loadingWindow: 'launcher', cacheGB: 'auto', sendLogs: true, language: '' });
    assert.strictEqual(options.set({ cacheGB: 5, loadingWindow: 'window' }).cacheGB, 5);
    assert.deepStrictEqual(config, { centralUrl: 'https://x.test', launcher: { extras: true, cacheGB: 5, somethingNewer: 1, loadingWindow: 'window' } });
    for (const bad of [{ cacheGB: 4 }, { extras: 'yes' }, { centralUrl: 'https://evil.test' }, { __proto__x: 1 }, { toString: true }]) assert.throws(() => options.set(bad), /does not know/);
    config = null;
    assert.strictEqual(options.get().sendLogs, true);
  });

  test('the bootstrapper on the launcher\'s loading page: steps, questions, Cancel, and only that page answers', async () => {
    const ipcMain = new EventEmitter();
    const seen = [];
    const pages = { isDestroyed: () => false, send: (channel, view) => { assert.strictEqual(channel, 'play-view'); seen.push(JSON.parse(JSON.stringify(view))); } };
    let stopped = 0;
    const ui = bootstrapper.inside({ ipcMain, pages, onCancel: () => { stopped += 1; } });
    ui.show({ text: 'Getting the latest Radon...', value: 0.5 });
    assert.deepStrictEqual(seen.pop(), { text: 'Getting the latest Radon...', detail: '', value: 0.5, buttons: [], cancel: true });
    const answer = ui.ask({ text: 'The update did not work', detail: 'why', buttons: [{ id: 'again', label: 'Try again' }] });
    assert.deepStrictEqual(seen.pop().buttons, [{ id: 'again', label: 'Try again' }]);
    ipcMain.emit('play:pick', { sender: {} }, 'again'); // another page
    ipcMain.emit('play:pick', { sender: pages }, 'anyway'); // not one of the buttons
    ipcMain.emit('play:pick', { sender: pages }, 'again');
    assert.strictEqual(await answer, 'again');
    const second = ui.ask({ text: '?', buttons: [{ id: 'x', label: 'X' }] });
    ipcMain.emit('play:pick', { sender: pages }, 'cancel');
    assert.strictEqual(await second, 'cancel');
    await assert.rejects(ui.guard(new Promise(() => {})), /Cancelled/);
    assert.deepStrictEqual([stopped, ui.cancelled()], [1, true]);
    seen.length = 0;
    ui.close();
    ui.show({ text: 'late', value: null });
    assert.deepStrictEqual([seen.length, ipcMain.listenerCount('play:pick')], [0, 0]);
  });

  test('game downloads: over the size picked the longest unused go, both kinds, nothing else', async () => {
    const hash = (n) => String(n).padStart(32, '0');
    const long = (n) => String(n).padStart(40, '0');
    const root = folder();
    const [client, assets] = [path.join(root, 'http'), path.join(root, 'assets')];
    const put = (file, bytes, hoursAgo) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.alloc(bytes));
      const when = new Date(Date.now() - hoursAgo * 3600000);
      fs.utimesSync(file, when, when);
    };
    for (let n = 0; n < 10; n += 1) put(path.join(client, hash(n)), 1000, 100 - n);
    put(path.join(client, 'notes.txt'), 5000, 500);
    put(path.join(assets, 'server', `${long(1)}.bin`), 1000, 300);
    put(path.join(assets, 'server', `${long(1)}.json`), 10, 1); // used an hour ago
    put(path.join(assets, 'server', `${long(2)}.bin`), 1000, 300);
    put(path.join(assets, 'server', `${long(2)}.json`), 10, 300);
    const cache = require(path.join(LAUNCHER, 'gamecache.js'))({ client, assets });
    assert.deepStrictEqual(await cache.usage(), { bytes: 12000, files: 12 });
    assert.deepStrictEqual(await cache.trim(12000), { bytes: 0, files: 0 });
    assert.deepStrictEqual(await cache.trim(10000), { bytes: 3000, files: 3 }); // down to nine tenths
    assert.deepStrictEqual(fs.readdirSync(path.join(assets, 'server')).sort(), [`${long(1)}.bin`, `${long(1)}.json`]);
    assert.deepStrictEqual(fs.readdirSync(client).sort(), [...Array(8).keys()].map((n) => hash(n + 2)).concat('notes.txt'));
    await cache.clear();
    assert.deepStrictEqual([await cache.usage(), fs.readdirSync(client)], [{ bytes: 0, files: 0 }, ['notes.txt']]);
    const { limitOf } = require(path.join(LAUNCHER, 'gamecache.js'));
    assert.deepStrictEqual(['auto', 'none', 2].map(limitOf), [null, null, 2147483648]);
  });

  test('notifications: off on this PC or for the account is off; an older server changes nothing', async () => {
    const thisPc = { messageNotices: true };
    let url = 'https://one.test';
    let answer = { privacy: {}, notices: { messages: true, friends: false }, language: '' };
    const sent = [];
    const account = { settings: async (address, change) => { if (change) sent.push(change); if (answer instanceof Error) throw answer; return answer; } };
    const settings = require(path.join(LAUNCHER, 'accountsettings.js'))({ account, server: () => url, onThisPc: () => thisPc });
    assert.deepStrictEqual(['messages', 'friends'].map(settings.wants), [true, true]); // not asked yet
    await settings.look();
    assert.deepStrictEqual(['messages', 'friends'].map(settings.wants), [true, false]);
    thisPc.messageNotices = false;
    assert.strictEqual(settings.wants('messages'), false);
    thisPc.messageNotices = true;
    answer = { notices: { messages: false } };
    await settings.set({ notices: { messages: false }, privacy: { trade: 'nobody' }, language: 'pt-br', admin: true });
    assert.deepStrictEqual(sent, [{ notices: { messages: false }, privacy: { trade: 'nobody' }, language: 'pt-br' }]);
    assert.strictEqual(settings.wants('messages'), false);
    settings.forget();
    answer = Object.assign(new Error('no'), { status: 404 });
    assert.strictEqual(await settings.get(), null);
    assert.strictEqual(settings.wants('messages'), true);
    answer = Object.assign(new Error('away'), { offline: true });
    await assert.rejects(settings.get(), /away/);
    await settings.look();
    for (const bad of [{ privacy: { trade: 'all' } }, { privacy: { x: 'nobody' } }, { notices: { messages: 'no' } }, { language: '../x' }]) await assert.rejects(settings.set(bad), /Unknown/);
    url = 'https://two.test';
  });

  // --- the pages from the server -------------------------------------------------------

  const keys = crypto.generateKeyPairSync('ed25519');
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const OWN = 20260101000000;
  const pages = (text, bridge = 1) => [
    { path: 'index.html', data: Buffer.from(`<p>${text}</p>`) },
    { path: 'app.js', data: Buffer.from(`// ${text}`) },
    { path: 'ui.json', data: Buffer.from(JSON.stringify({ bridge })) },
  ];
  const signed = (build, text, bridge) => launcherUi.pack({ build, files: pages(text, bridge), privateKey: keys.privateKey });

  // A web server with one interface, as lib/launcherui.js answers.
  async function uiServer(bytes) {
    const asked = [];
    const site = { bytes, change: (offer) => offer };
    const web = http.createServer((request, response) => {
      asked.push(request.url);
      let build = 20270101000000;
      let bridge = 1;
      try { if (site.bytes) ({ build, bridge } = launcherUi.readHeader(site.bytes)); } catch (error) { /* not a bundle: offered all the same */ }
      if (!site.bytes) { response.writeHead(404); response.end('{}'); return; }
      if (request.url === '/api/launcher/ui') {
        response.end(JSON.stringify(site.change({ build, bridge, size: site.bytes.length, sha256: crypto.createHash('sha256').update(site.bytes).digest('hex') })));
      } else response.end(site.bytes);
    });
    await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
    return Object.assign(site, { asked, url: `http://127.0.0.1:${web.address().port}`, close: () => { web.closeAllConnections(); web.close(); } });
  }
  const launcher = (dir, options = {}) => {
    const lines = [];
    const ui = uiBundles(Object.assign({ dir, ownDir: folder({ 'index.html': 'own', 'app.js': '// own' }), ownBuild: OWN, bridge: 1, publicKey, log: (line) => lines.push(line) }, options));
    return Object.assign(ui, { lines, shown: () => ui.file('/index.html').data.toString() });
  };

  test('the launcher trusts the key that signs server updates', () => {
    assert.strictEqual(uiBundles.PUBLIC_KEY, require(path.join(LIB, 'updates.js')).PUBLIC_KEY);
  });

  test('pages from the server: fetched in the background, kept, and shown at the next start without a connection', async () => {
    const dir = path.join(folder(), 'ui');
    const site = await uiServer(signed(20270101000000, 'new'));
    const first = launcher(dir);
    assert.strictEqual(first.choose(site.url).source, 'own');
    assert.strictEqual(await first.check(site.url), 'new');
    assert.strictEqual(first.shown(), 'own', 'the running pages stay as they are');
    assert.strictEqual(await first.check(site.url), 'new');
    assert.strictEqual(site.asked.filter((url) => /\d{14}$/.test(url)).length, 1, 'downloaded once');
    site.close();
    const second = launcher(dir);
    assert.deepStrictEqual([second.choose(site.url).source, second.choose(site.url).build], ['server', 20270101000000]);
    assert.strictEqual(second.shown(), '<p>new</p>');
    assert.strictEqual(second.file('/app.js').type, 'text/javascript; charset=utf-8');
    for (const bad of ['/../state.json', '/%2e%2e/state.json', '/nothing.js', '/a\\b.js', '/%']) assert.strictEqual(second.file(bad), null, bad);
    assert.strictEqual(await second.check(site.url), 'none', 'no server, no trouble');
    assert.strictEqual(second.shown(), '<p>new</p>');
  });

  test('pages that did not get ready give way to the ones before, then to the launcher\'s own', async () => {
    const dir = path.join(folder(), 'ui');
    const site = await uiServer(signed(20270101000000, 'one'));
    const start = () => { const ui = launcher(dir); ui.choose(site.url); return ui; };
    let ui = start();
    await ui.check(site.url);
    ui = start();
    ui.works();
    site.bytes = signed(20270102000000, 'two');
    assert.strictEqual(await ui.check(site.url), 'new');
    ui.choose(site.url);
    assert.strictEqual(ui.shown(), '<p>two</p>');
    assert.strictEqual(ui.broken(), true);
    ui.choose(site.url);
    assert.strictEqual(ui.shown(), '<p>one</p>');
    ui.works();
    assert.strictEqual(await ui.check(site.url), 'none', 'the broken ones are not fetched again');
    ui = start();
    assert.strictEqual(ui.shown(), '<p>one</p>');
    // It worked before: one slow start does not cost it its place.
    ui.broken();
    ui.choose(site.url);
    assert.strictEqual(ui.shown(), 'own');
    assert.strictEqual(ui.broken(), false, 'nothing is left to go back to');
    ui = start();
    assert.strictEqual(ui.shown(), '<p>one</p>');
    ui.broken();
    ui = start();
    assert.strictEqual(ui.shown(), 'own');
    site.close();
  });

  test('pages for a newer launcher are not taken, and it says so', async () => {
    const site = await uiServer(signed(20270101000000, 'fits'));
    const dir = path.join(folder(), 'ui');
    const ui = launcher(dir);
    await ui.check(site.url);
    ui.choose(site.url);
    site.bytes = signed(20270102000000, 'too new', 2);
    assert.strictEqual(await ui.check(site.url), 'bridge');
    assert.strictEqual(ui.tooOld(), true);
    ui.choose(site.url);
    assert.strictEqual(ui.shown(), '<p>fits</p>', 'the last fitting ones stay');
    const newer = launcher(dir, { bridge: 2 });
    assert.strictEqual(await newer.check(site.url), 'new');
    assert.strictEqual(newer.tooOld(), false);
    site.close();
  });

  test('pages are refused without the right signature, over plain http, damaged or older', async () => {
    const other = crypto.generateKeyPairSync('ed25519').privateKey;
    const unsigned = launcherUi.pack({ build: 20270101000000, files: pages('unsigned') });
    const site = await uiServer(unsigned);
    // This PC's own server may, for a launcher that is set to it.
    let dir = path.join(folder(), 'ui');
    let ui = launcher(dir);
    assert.strictEqual(await ui.check(site.url), 'new');
    assert.strictEqual(ui.choose(site.url).source, 'server');
    assert.strictEqual(ui.choose('https://play.example.test').source, 'own', 'not once it is set to another server');
    assert.strictEqual(ui.choose('http://localhost:1').source, 'own');
    // The same from a server elsewhere: fetchFrom stands in for it.
    const elsewhere = (address, bytes) => launcher(path.join(folder(), 'ui'), { fetchFrom: (url, options) => { site.bytes = bytes; return fetch(url.replace(address, site.url), options); } });
    assert.strictEqual(await elsewhere('https://play.example.test', unsigned).check('https://play.example.test'), 'none');
    assert.strictEqual(await elsewhere('https://play.example.test', signed(20270101000000, 'x')).check('https://play.example.test'), 'new');
    assert.strictEqual(await elsewhere('http://play.example.test', signed(20270101000000, 'x')).check('http://play.example.test'), 'none');
    site.asked.length = 0;
    await elsewhere('http://play.example.test', signed(20270101000000, 'x')).check('http://play.example.test');
    assert.deepStrictEqual(site.asked, [], 'not even asked');
    for (const [bytes, why] of [
      [launcherUi.pack({ build: 20270101000000, files: pages('forged'), privateKey: other }), /signature/],
      [signed(20250101000000, 'old'), null],
      [zlib.brotliCompressSync(Buffer.from('nonsense')), null],
    ]) {
      ui = launcher(path.join(folder(), 'ui'));
      site.bytes = bytes;
      const refused = await ui.check(site.url).catch(() => 'none');
      assert.strictEqual(refused, 'none');
      if (why) assert.match(ui.lines.join('\n'), why);
      assert.strictEqual(ui.choose(site.url).source, 'own');
    }
    // One changed byte in a file, with the hash of the whole made to match.
    const raw = zlib.brotliDecompressSync(signed(20270101000000, 'good'));
    raw[raw.length - 20] ^= 1;
    site.bytes = zlib.brotliCompressSync(raw);
    ui = launcher(path.join(folder(), 'ui'));
    assert.strictEqual(await ui.check(site.url), 'none');
    assert.match(ui.lines.join('\n'), /damaged/);
    // Changed on the disk afterwards.
    dir = path.join(folder(), 'ui');
    ui = launcher(dir);
    site.bytes = signed(20270101000000, 'good');
    assert.strictEqual(await ui.check(site.url), 'new');
    fs.writeFileSync(path.join(dir, '20270101000000.bundle'), launcherUi.pack({ build: 20270101000000, files: pages('forged'), privateKey: other }));
    assert.strictEqual(launcher(dir).choose(site.url).source, 'own');
    assert.strictEqual(fs.existsSync(path.join(dir, '20270101000000.bundle')), false);
    // Run from source: never.
    assert.strictEqual(await launcher(path.join(folder(), 'ui'), { ownBuild: null }).check(site.url), 'none');
    site.close();
  });

  test('a server hands out the signed pages of its update, or its own folder\'s', () => {
    const answers = [];
    const kit = {
      sendJson: (ctx, status, body) => { answers.push([status, body]); },
      send: (ctx, status, headers, bytes) => { answers.push([status, bytes]); },
    };
    const root = folder({ 'pages/index.html': 'x', 'pages/ui.json': '{"bridge":3}', 'pages/roblox-logo.png': 'private', 'pages/note.exe': 'no' });
    const where = { file: path.join(root, 'ui.bundle'), source: path.join(root, 'pages') };
    const [[pattern, handler]] = launcherUi.routes(kit, where);
    const get = (url) => { const match = pattern.exec(url); assert(match, url); handler({ method: 'GET' }, match); return answers.pop(); };
    const own = get('api/launcher/ui');
    assert.deepStrictEqual([own[0], own[1].bridge], [200, 3]);
    const [, bytes] = get(`api/launcher/ui/${own[1].build}`);
    const opened = uiBundles.open(bytes, publicKey);
    assert.deepStrictEqual([[...opened.files.keys()], opened.signed], [['index.html', 'ui.json'], false]);
    fs.writeFileSync(where.file, signed(20270101000000, 'update'));
    const [status, offer] = get('api/launcher/ui');
    assert.deepStrictEqual([status, offer.build, offer.bridge], [200, 20270101000000, 1]);
    assert.strictEqual(get('api/launcher/ui/20260101000000')[0], 404);
    assert.strictEqual(uiBundles.open(get('api/launcher/ui/20270101000000')[1], publicKey).signed, true);
    const nothing = launcherUi.routes(kit, { file: path.join(root, 'none'), source: path.join(root, 'none') })[0][1];
    nothing({ method: 'GET' }, pattern.exec('api/launcher/ui'));
    assert.strictEqual(answers.pop()[0], 404);
  });

  test('the pages in the repository make a bundle the launcher can open', () => {
    const { uiBundle } = require(path.join(ROOT, 'tools', 'build-launcher-ui.js'));
    const made = uiBundle();
    const opened = uiBundles.open(made.data);
    assert.strictEqual(opened.build, made.build);
    const html = opened.files.get('index.html').data.toString();
    for (const [, name] of html.matchAll(/<(?:script src|link rel="stylesheet" href)="([^"]+)"/g)) assert(opened.files.has(name), `index.html wants ${name}`);
    const { BRIDGE } = require(path.join(LAUNCHER, 'interface.js'));
    assert(opened.bridge <= BRIDGE, 'the pages need a bridge this launcher does not have');
    assert.match(fs.readFileSync(path.join(LAUNCHER, 'preload.js'), 'utf8'), new RegExp(`\\bbridge: ${BRIDGE},`));
  });

  // The launcher only passes these addresses on (SERVER_PATHS in account.js); a
  // page opened in a browser does not notice when one is missing there.
  test('the launcher lets through every picture its pages ask for', async () => {
    const SAMPLES = ['asset/?id=1', 'asset-thumbnail/image?assetId=1', 'bundle-thumbnail/image?bundleId=1', 'group-thumbnail/image?groupId=1',
      'avatar-thumbnail/image?userId=1', 'api/thumbnails/2001?v=1', 'api/launcher/item/1', 'api/launcher/ads/ab12/image', 'api/launcher/creator/product-icon/1',
      'api/launcher/outfit-image/1/0123456789ab', 'api/launcher/art/robux.svg', 'api/launcher/art/robux-white.svg', 'api/launcher/art/badges/bloxxer.svg'];
    const asked = [];
    const server = http.createServer((req, res) => { asked.push(req.url.slice(1)); res.writeHead(200, { 'Content-Type': 'image/png' }); res.end('x'); });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const url = `http://127.0.0.1:${server.address().port}`;
      const lib = (name) => ({ joining: { loadConfig: () => ({ centralUrl: url }) }, proxy: { normalizeCentralUrl: (text) => text } }[name]);
      const account = require(path.join(LAUNCHER, 'account.js'))({ ROOT: path.join(__dirname, 'nowhere'), lib });
      const status = async (relative) => (await account.handleNet(new Request(`http://server/${relative}`))).status;
      for (const sample of SAMPLES) assert.strictEqual(await status(sample), 200, sample);
      assert.deepStrictEqual(asked, SAMPLES);
      for (const wrong of ['api/launcher/account/settings', 'api/launcher/art/../session', 'api/launcher/art/a/b/c.svg', 'api/launcher/art/robux.js', 'manage']) {
        assert.strictEqual(await status(wrong), 404, wrong);
      }
      assert.strictEqual(asked.length, SAMPLES.length);

      const pages = path.join(LAUNCHER, 'renderer');
      const starts = new Set();
      for (const name of fs.readdirSync(pages).filter((file) => /\.(js|css|html)$/.test(file))) {
        const text = fs.readFileSync(path.join(pages, name), 'utf8');
        for (const [, start] of text.matchAll(/(?:\$\{(?:UI\.)?NET\}|launcher-net:\/\/server\/)([a-z][a-z0-9./-]*)/g)) starts.add(start);
      }
      assert(starts.size >= 8, [...starts].join(' '));
      for (const start of starts) assert(SAMPLES.some((sample) => sample.startsWith(start)), `${start}: add it here and see that account.js lets it through`);
    } finally {
      server.close();
    }
  });
};
