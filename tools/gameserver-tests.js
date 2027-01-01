'use strict';

// Checks what games and their servers ask the website for: player points
// (lib/points.js), the DataStore size limit, pictures of players, and the
// place's chat style in the join script; and which files a player's game may
// have (lib/playguard.js, lib/shaders.js). First the libraries on their own,
// then a real server on a port of its own; both in folders of their own.
// Nothing is asked from Roblox.
//   node tools/gameserver-tests.js

const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const NODE = path.join(__dirname, '..', 'Webserver', 'node');
const PORT = Number(process.env.TEST_PORT) || 18424;
const BASE = `http://127.0.0.1:${PORT}`;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('picture')]);
const FIGURE = fs.readFileSync(path.join(NODE, 'lib', 'default-figure.png'));

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-gameserver-'));
  for (const dir of ['config', 'cache/thumbs', 'Webserver/node/data', 'Webserver/www/game', 'Server/content/places']) fs.mkdirSync(path.join(root, dir), { recursive: true });
  const at = '2026-12-01T00:00:00.000Z';
  const place = (id, fields) => Object.assign({ name: `Game ${id}`, file: `places/${id}.rbxlx`, enabled: true, version: 1, createdAt: at, updatedAt: at }, fields);
  fs.writeFileSync(path.join(root, 'Webserver', 'node', 'data', 'places.json'), JSON.stringify({ nextPlaceId: 3000, places: {
    2001: place(2001), 2002: place(2002, { parentId: '2001' }), 2003: place(2003, { chatStyle: 'Classic' }), 2004: place(2004, { chatStyle: 'Loud"' }),
  } }));
  fs.writeFileSync(path.join(root, 'config', 'host-key.txt'), 'gameserver-tests-key');
  // A key and join script of its own.
  fs.writeFileSync(path.join(root, 'Server', 'rbxsig_private.pem'), crypto.generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ type: 'pkcs1', format: 'pem' }));
  fs.writeFileSync(path.join(root, 'Webserver', 'www', 'game', 'joinguest.ashx'), '\r\n{"UserName":%user%,"UserId":%id%,"PlaceId":%placeid%,"ChatStyle":"ClassicAndBubble","MembershipType":"None"}');
  // Roblox has no picture of this player (marked, so it is not asked).
  for (const kind of ['avatar', 'headshot']) fs.writeFileSync(path.join(root, 'cache', 'thumbs', `${kind}-156-420x420.png.missing`), JSON.stringify({ status: 404, reason: 'test' }));
  return root;
}

// --- lib/points.js ----------------------------------------------------------------------------

async function points(root) {
  process.env.RBX2017_ROOT = root;
  const core = require(path.join(NODE, 'lib', 'core.js'));
  const store = require(path.join(NODE, 'lib', 'points.js'));
  const file = path.join(root, 'Webserver', 'node', 'data', 'points.json');
  const saved = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { return null; } };

  check('nothing yet', [store.balance(5, 2001), store.balance(5)], [0, 0]);
  check('an award', store.award(5, 2001, 50), { success: true, userGameBalance: 50, userBalance: 50, pointsAwarded: 50 });
  check('from its other place', store.award(5, 2002, 25), { success: true, userGameBalance: 75, userBalance: 75, pointsAwarded: 25 });
  check('another game', store.award(5, 2003, 10), { success: true, userGameBalance: 10, userBalance: 85, pointsAwarded: 10 });
  check('spent', store.award(5, 2001, -30), { success: true, userGameBalance: 45, userBalance: 55, pointsAwarded: -30 });
  check('never below 0', store.award(5, 2001, -1000), { success: true, userGameBalance: 0, userBalance: 10, pointsAwarded: -45 });
  check('nor above what the engine reads', [store.award(6, 2001, 2147483647), store.award(6, 2001, 5), store.award(6, 2003, 5).userBalance].map((r) => r.userGameBalance || r), [2147483647, 2147483647, 2147483647]);
  check('nothing changes', store.award(7, 2001, 0), { success: true, userGameBalance: 0, userBalance: 0, pointsAwarded: 0 });

  // The disk is full, or the file is locked: nothing stops, and it is saved later.
  const { writeFileAtomic } = core;
  core.writeFileAtomic = () => false;
  store.flushAll();
  core.writeFileAtomic = () => { throw new Error('locked'); };
  store.flushAll();
  check('not saved', [saved(), store.balance(5, 2003)], [null, 10]);
  core.writeFileAtomic = writeFileAtomic;
  store.flushAll();
  check('saved at the next try', saved(), { 2001: { 5: 0, 6: 2147483647 }, 2003: { 5: 10, 6: 5 } });
  store.award(8, 2003, 3);
  await wait(1300);
  check('saved by itself', saved()[2003][8], 3);

  // A damaged file is kept, not written over.
  fs.writeFileSync(file, '{"2001":');
  delete require.cache[require.resolve(path.join(NODE, 'lib', 'points.js'))];
  const fresh = require(path.join(NODE, 'lib', 'points.js'));
  check('damaged', [fresh.balance(5, 2003), fs.readdirSync(path.dirname(file)).filter((name) => name.startsWith('points.json.damaged-')).length], [0, 1]);
}

// --- the files of a player's game ----------------------------------------------------------------

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const SHADERS = fs.readFileSync(path.join(NODE, 'shaders', 'radonfx.dll'));
const DLSS = fs.readFileSync(path.join(NODE, 'shaders', 'radondlss.exe'));

// A zip without compression.
function zip(files) {
  const bodies = [];
  const list = [];
  let at = 0;
  for (const [name, bytes] of Object.entries(files)) {
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt32LE(bytes.length, 20);
    entry.writeUInt32LE(bytes.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(at, 42);
    bodies.push(head, Buffer.from(name), bytes);
    list.push(entry, Buffer.from(name));
    at += 30 + name.length + bytes.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt32LE(Buffer.concat(list).length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...bodies, ...list, end]);
}

async function gameFiles(root) {
  const guard = require(path.join(NODE, 'lib', 'playguard.js'));
  const shaders = require(path.join(NODE, 'lib', 'shaders.js'));
  require(path.join(NODE, 'lib', 'moderation.js')).settings = () => ({ protection: true });
  const [exe, dll] = [Buffer.from('MZ game'), Buffer.from('MZ sound')];
  fs.mkdirSync(path.join(root, 'downloads'), { recursive: true });
  fs.writeFileSync(path.join(root, 'downloads', 'game-files.zip'), zip({ 'Client/RobloxPlayerBeta.exe': exe, 'Client/fmod.dll': dll, 'Client/content/a.txt': Buffer.from('x') }));
  check('the DLL of the game graphics', shaders.info(), { sha256: sha256(SHADERS), size: SHADERS.length });
  check('none', shaders.info(path.join(root, 'nothing.dll')), null);
  check('the DLL starts exactly our program for DLSS', SHADERS.includes(Buffer.from(sha256(DLSS), 'hex')) || SHADERS.includes(sha256(DLSS)), true);

  const game = { 'RobloxPlayerBeta.exe': sha256(exe), 'fmod.dll': sha256(dll) };
  const start = async (files) => { const answer = await guard.start({ userId: 77, name: 'Someone' }, { platform: 'win32', files }); return answer.pass ? 'ok' : [answer.error, Boolean(answer.repair)]; };
  const changed = 'The game files on this PC were changed. Download them again (Settings > Storage).';
  check('the game files, as older launchers say', await start(game), 'ok');
  check('with our d3d11.dll', await start(Object.assign({ 'd3d11.dll': sha256(SHADERS) }, game)), 'ok');
  check('with another d3d11.dll', await start(Object.assign({ 'D3D11.dll': sha256(Buffer.from('other')) }, game)), ['The game graphics have changed. Press Play again.', false]);
  check('changed game files', [await start(Object.assign({}, game, { 'fmod.dll': 'x' })), await start({ 'd3d11.dll': sha256(SHADERS) }), await start(Object.assign({ 'dxgi.dll': sha256(SHADERS) }, game))], [[changed, true], [changed, true], [changed, true]]);
  // Launchers from before 3.1.0 play with the older package, which has two clients.
  const [proxied, direct, sound] = ['MZ proxied', 'MZ direct', 'MZ older sound'].map((text) => Buffer.from(text));
  const older = { 'RobloxPlayerBetaDirect.exe': sha256(direct), 'fmod.dll': sha256(sound) };
  check('the older game, not handed out here', await start(older), [changed, true]);
  fs.writeFileSync(path.join(root, 'downloads', 'client-files.zip'), zip({ 'Client/RobloxPlayerBeta.exe': proxied, 'Client/RobloxPlayerBetaDirect.exe': direct, 'Client/fmod.dll': sound }));
  check('the older game, the new one, and a mix', [await start(older), await start(game), await start({ 'RobloxPlayerBetaDirect.exe': sha256(direct), 'fmod.dll': sha256(dll) })], ['ok', 'ok', [changed, true]]);
}

// --- the server -------------------------------------------------------------------------------

async function call(method, route, { headers = {}, json } = {}) {
  const response = await fetch(BASE + route, { method, headers: Object.assign(json ? { 'Content-Type': 'application/json' } : {}, headers), body: json ? JSON.stringify(json) : undefined, redirect: 'manual' });
  const bytes = Buffer.from(await response.arrayBuffer());
  let data = null;
  try { data = JSON.parse(bytes.toString('utf8')); } catch (error) { /* not JSON */ }
  return { status: response.status, type: response.headers.get('content-type'), cache: response.headers.get('cache-control'), bytes, data };
}

async function server(root) {
  const running = spawn(process.execPath, [path.join(NODE, 'server.js')], {
    env: Object.assign({}, process.env, { RBX2017_ROOT: root, LEGACY_WEB_PORT: String(PORT), LEGACY_WEB_HTTPS_PORT: '0', LEGACY_WEB_HOSTS: '127.0.0.1' }), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [running.stdout, running.stderr]) stream.on('data', (chunk) => { output += chunk; });
  try {
    for (let i = 0; ; i++) {
      try { await fetch(`${BASE}/api/launcher/games`); break; } catch (error) { if (i > 80) throw new Error(`the server did not start:\n${output}`); await wait(100); }
    }

    // Points, as RCC asks (its body is one space).
    const award = (query, options) => call('POST', `/points/award-points?${query}`, options);
    const balance = async (query) => (await call('GET', `/points/get-point-balance?${query}`)).data;
    const first = await award('placeId=2001&userId=9&amount=20');
    check('award', [first.status, first.data], [200, { success: true, userGameBalance: 20, userBalance: 20, pointsAwarded: 20 }]);
    check('spend', (await award('placeId=2002&userId=9&amount=-5')).data, { success: true, userGameBalance: 15, userBalance: 15, pointsAwarded: -5 });
    check('balances', [await balance('userId=9&placeId=2001'), await balance('userId=9&placeId=2003'), await balance('userId=9')], [{ pointBalance: 15 }, { pointBalance: 0 }, { pointBalance: 15 }]);
    check('refused', [(await award('placeId=2001&userId=-9&amount=5')).status, (await award('placeId=2001&userId=9&amount=x')).status, (await award('userId=9&amount=5')).status,
      (await call('GET', '/points/award-points?placeId=2001&userId=9&amount=5')).status], [400, 400, 400, 400]);
    check('not from a player', (await award('placeId=2001&userId=9&amount=500', { headers: { 'X-Launcher-Proxy': '1' } })).status, 403);
    check('still', await balance('userId=9&placeId=2001'), { pointBalance: 15 });

    const settings = (await call('GET', '/Setting/QuietGet/RCCServiceRCCService/')).data;
    check('DataStore values', settings.DFIntDataStoreMaxValueSize, 262144);
    // On, the 64-bit Android app stops a game server without FilteringEnabled.
    check('no GUI sized by its contents', [settings.FFlagSizeFromContentsEnabled, settings.DFFlagSizeFromContentsEnabled, settings.FFlagTableLayoutEnabled], [false, false, true]);

    // The game graphics' DLL (lib/shaders.js), before the launcher's own requests.
    const about = await call('GET', '/api/launcher/shaders');
    check('game graphics', [about.status, about.data.sha256, about.data.size, about.data.idle], [200, sha256(SHADERS), SHADERS.length, true]);
    check('its DLL', (await call('GET', about.data.url)).bytes.equals(SHADERS), true);
    check('the program for DLSS', [about.data.dlss.sha256, about.data.dlss.size], [sha256(DLSS), DLSS.length]);
    check('and its file', (await call('GET', about.data.dlss.url)).bytes.equals(DLSS), true);
    check('only to look at', (await call('POST', '/api/launcher/shaders', { json: {} })).status, 405);

    // Pictures: one player with a saved one, one without.
    const signUp = async (name) => (await call('POST', '/api/launcher/login', { json: { name, password: 'test-password', mode: 'signup' } })).data.account.userId;
    const [ann, ben] = [await signUp('AnnPicture'), await signUp('BenPlain')];
    const images = path.join(root, 'Webserver', 'node', 'data', 'avatar-images');
    fs.mkdirSync(images, { recursive: true });
    fs.writeFileSync(path.join(images, `${ann}.png`), PNG);
    const shows = async (route) => { const got = await call('GET', route); return got.status !== 200 ? got.status : got.type !== 'image/png' ? got.type : got.bytes.equals(PNG) ? 'theirs' : got.bytes.equals(FIGURE) ? 'figure' : 'something else'; };
    const GAMES = ['/Thumbs/Avatar.ashx?x=420&y=420&', '/Thumbs/HeadShot.ashx?x=420&y=420&', '//headshot-thumbnail/image?width=420&height=420&format=png&', '//bust-thumbnail/image?width=420&height=420&format=png&'];
    for (const route of GAMES) {
      check(route, await Promise.all([`userId=${ann}`, `username=annpicture`, `userId=${ben}`, 'username=BenPlain', 'username=NobodyHere', 'userId=-1234', 'userId=156', 'userId=0'].map((who) => shows(route + who))),
        ['theirs', 'theirs', 'figure', 'figure', 'figure', 'figure', 'figure', 400]);
    }
    // The launcher shows the first letter of the name when this one says 404.
    check('the launcher\'s', await Promise.all([`userId=${ann}`, `userId=${ben}`, 'userId=-1234', 'userId=156', 'username=NobodyHere'].map((who) => shows(`/avatar-thumbnail/image?width=420&height=420&${who}`))),
      ['theirs', 404, 404, 404, 404]);
    check('the figure is not kept', (await call('GET', `/Thumbs/Avatar.ashx?userId=${ben}`)).cache, 'no-cache');
    // Players:GetUserThumbnailAsync.
    for (const kind of ['headshot', 'bust']) {
      const got = await call('GET', `//${kind}-thumbnail/json?userId=${ben}&width=180&height=180&format=png`);
      check(`${kind} json`, [got.status, got.data.Final, got.data.Url.endsWith(`/${kind}-thumbnail/image?userId=${ben}&width=180&height=180&format=png`)], [200, true, true]);
    }

    const chatStyle = async (placeId) => { const got = await call('GET', `/game/join.php?placeid=${placeId}&ip=127.0.0.1&port=53640&id=1&user=x`); return (/"ChatStyle":("[^,]*),/.exec(got.bytes.toString('latin1')) || [])[1]; };
    check('chat styles', [await chatStyle(2001), await chatStyle(2003), await chatStyle(2004)], ['"ClassicAndBubble"', '"Classic"', '"ClassicAndBubble"']);
  } finally {
    running.kill();
    await new Promise((resolve) => running.once('exit', resolve));
  }
}

(async () => {
  const roots = [makeRoot(), makeRoot()];
  try {
    await points(roots[0]);
    await gameFiles(roots[0]);
    await server(roots[1]);
  } finally {
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  }
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
