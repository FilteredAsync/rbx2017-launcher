'use strict';

// Tests of what the website's Develop page asks for beyond the store
// (tools/userassets-tests.js has that): your games with their places and this
// week's visits, the passes and badges of all your games, what is paid for a
// sale, who last played when (for /manage), and the pages' files. A real
// server on a port of its own and the website's functions against it, in a
// folder of their own; nothing is asked from Roblox.
//   node tools/develop-tests.js

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const REPO = path.join(__dirname, '..');
const NODE = path.join(REPO, 'Webserver', 'node');
const SITE = path.join(REPO, 'site');
const PORT = Number(process.env.TEST_PORT) || 18441;
const DAY = 24 * 3600 * 1000;

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-develop-'));
for (const dir of ['config', 'cache/assets', 'Webserver/node/data/analytics', 'Webserver/www/game', 'Server/content/places']) fs.mkdirSync(path.join(root, dir), { recursive: true });
fs.writeFileSync(path.join(root, 'config', 'host-key.txt'), 'a-key-for-tests');
const write = (name, value) => fs.writeFileSync(path.join(root, 'Webserver', 'node', 'data', name), JSON.stringify(value));
const pictures = require(path.join(NODE, 'lib', 'pictures.js'));

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}

const tokens = {}; // name -> { id, token }
async function api(who, method, route, body) {
  const response = await fetch(`http://127.0.0.1:${PORT}/api/launcher/${route}`, {
    method, headers: Object.assign({ 'Content-Type': 'application/json' }, who ? { Authorization: `Bearer ${tokens[who].token}` } : {}), body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, json: await response.json().catch(() => null) };
}

// Ann has a game with a second place, and a private one; Bengt has one.
function seed() {
  const at = new Date(Date.now() - 30 * DAY).toISOString();
  const place = (name, owner, more) => Object.assign({ name, description: '', file: 'places/x.rbxl', enabled: true, maxPlayers: 10, universeId: '', version: 1, createdAt: at, updatedAt: at, owner: { userId: tokens[owner].id, name: owner } }, more);
  write('places.json', { nextPlaceId: 3010, places: {
    3000: place('Hills', 'Ann', { universeId: '777' }), 3001: place('Hills: Cave', 'Ann', { parentId: '3000' }), 3002: place('Draft', 'Ann', { enabled: false }), 3003: place('Cafe', 'Bengt'),
  } });
  const badge = (id, name, enabled) => ({ id, name, description: 'Won in a test.', icon: 5, enabled });
  write('product-info.json', { 'badges:777': { at: Date.now(), info: [badge(41, 'First', true), badge(42, 'Old', false)] } });
  // Ann played three days ago (that file only knows the day) and Bengt a minute ago, in the same game.
  const played = (back) => (back === 3 ? { [tokens.Ann.id]: [5, 1] } : back === 0 ? { [tokens.Bengt.id]: [1, 1, Math.floor(Date.now() / 1000) - 60] } : {});
  // Two visits a day for ten days: the week has fourteen.
  for (let back = 0; back < 10; back++) {
    const hours = Array.from({ length: 24 }, (_, hour) => ({ ccu: 0, visits: hour === 0 ? 2 : 0, minutes: 0, robux: 0 }));
    write(`analytics/${new Date(Date.now() - back * DAY).toISOString().slice(0, 10)}.json`, { hours: Array.from({ length: 24 }, () => ({ ccu: 0, sessions: 0, minutes: 0, robux: 0, users: [] })), users: {}, games: { 3000: { hours, players: played(back), robux: 0 } } });
  }
}

let child = null;
async function start() {
  child = spawn(process.execPath, [path.join(NODE, 'server.js')], {
    env: Object.assign({}, process.env, { RBX2017_ROOT: root, RBX_CATALOG_CRAWL: '0', LEGACY_WEB_PORT: String(PORT), LEGACY_WEB_HTTPS_PORT: '0', LEGACY_WEB_HOSTS: '127.0.0.1' }), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  for (let i = 0; ; i++) {
    try { await api(null, 'GET', 'games'); return; } catch (error) { if (i > 80) throw new Error(`the server did not start:\n${output}`); await new Promise((r) => setTimeout(r, 100)); }
  }
}
async function stop() {
  const gone = new Promise((resolve) => child.once('exit', resolve));
  child.kill();
  await gone;
}

async function server() {
  const { json } = await api('Ann', 'GET', 'creator/games');
  const mine = json.games.map((game) => [game.name, game.visits7, game.places.map((one) => [one.name, one.start])]).sort();
  check('your games with their places', mine, [['Draft', 0, [['Draft', true]]], ['Hills', 14, [['Hills', true], ['Hills: Cave', false]]]]);
  check('somebody else has their own', (await api('Bengt', 'GET', 'creator/games')).json.games.map((game) => game.name), ['Cafe']);
  check('signed out', [(await api(null, 'GET', 'creator/passes')).status, (await api(null, 'GET', 'creator/badges')).status], [401, 401]);

  const pass = async (who, place, name, price) => api(who, 'POST', `creator/games/${place}/products`, { kind: 'pass', name, price });
  await pass('Ann', 3000, 'Fast boots', 40);
  await pass('Ann', 3002, 'Early look', 5);
  await api('Ann', 'POST', 'creator/games/3000/products', { kind: 'product', name: '100 coins', price: 9 });
  await pass('Bengt', 3003, 'Free coffee', 12);
  const passes = (await api('Ann', 'GET', 'creator/passes')).json.passes;
  check('the passes of all your games, not products', passes.map((one) => [one.name, one.price, one.gameName, String(one.placeId), one.sales7]), [['Early look', 5, 'Draft', '3002', 0], ['Fast boots', 40, 'Hills', '3000', 0]]);
  check('the badges of all your games', (await api('Ann', 'GET', 'creator/badges')).json.badges.map((one) => [one.id, one.name, one.enabled, one.gameName]), [[41, 'First', true, 'Hills'], [42, 'Old', false, 'Hills']]);
  check('none', (await api('Bengt', 'GET', 'creator/badges')).json, { badges: [] });

  const file = pictures.encode({ width: 585, height: 559, data: Buffer.alloc(585 * 559 * 4, 90) }).toString('base64');
  const { item } = (await api('Ann', 'POST', 'user-assets', { type: 11, name: 'Shirt', file })).json;
  const { pay } = (await api('Ann', 'GET', `user-assets/${item.id}`)).json;
  check('what a sale pays', [pay.share > 0 && pay.share <= 1, Number.isInteger(pay.pendingDays)], [true, true]);
}

// /manage's accounts list says who last played when, and what.
async function manage() {
  const response = await fetch(`http://127.0.0.1:${PORT}/api/studio/accounts`, { headers: { 'X-Host-Key': 'a-key-for-tests' } });
  const { playedSince, accounts } = await response.json();
  const of = (name) => accounts.find((account) => account.name === name);
  const day = (back) => new Date(Date.now() - back * DAY).toISOString().slice(0, 10);
  check('the first day written down', playedSince, day(9));
  check('a day without a time counts as its middle', [of('Ann').lastPlayedAt, of('Ann').lastPlayed], [`${day(3)}T12:00:00.000Z`, { placeId: '3000', name: 'Hills' }]);
  check('today counts too', Math.round((Date.now() - Date.parse(of('Bengt').lastPlayedAt)) / 60000), 1);
  check('never played', [of('Cleo').lastPlayedAt, of('Cleo').lastPlayed], [null, null]);
}

async function website() {
  const { onRequest } = await import(pathToFileURL(path.join(SITE, 'functions', 'api', '[[path]].js')).href);
  globalThis.caches = { default: { match: async () => undefined, put: async () => {}, delete: async () => false } };
  const site = async (who, route) => {
    const response = await onRequest({
      request: new Request(`https://site.example/api/${route}`, { headers: who ? { Cookie: `__Host-rbx2017=${tokens[who].token}` } : {} }),
      params: { path: route.split('/') }, env: { GAME_SERVER: `http://127.0.0.1:${PORT}` }, waitUntil: () => {},
    });
    return { status: response.status, json: await response.json().catch(() => null) };
  };
  check('the site passes them on', [(await site('Ann', 'creator/passes')).json.passes.length, (await site('Ann', 'creator/badges')).json.badges.length, (await site('Ann', 'creator/games')).json.games.length], [2, 2, 2]);
  check('with a session only', [(await site(null, 'creator/passes')).status, (await site(null, 'creator/badges')).status], [401, 401]);

  const page = await import(pathToFileURL(path.join(SITE, 'functions', 'library', '[[path]].js')).href);
  const visit = async (address) => {
    let asked = null;
    const response = await page.onRequest({
      request: new Request(`https://site.example${address}`), params: { path: address.split('/').slice(2) },
      env: { ASSETS: { fetch: async (url) => { asked = url.pathname; return new Response('page'); } } }, next: async () => new Response('next', { status: 404 }),
    });
    return [response.status, asked || response.headers.get('location')];
  };
  check('a Library item has a page', [await visit('/library/2130000001'), await visit('/library/2130000001/Low-Tree')], [[200, '/library-item'], [200, '/library-item']]);
  check('and nothing else there', [await visit('/library/abc'), await visit('/library/1/2/3'), await visit('/library/')], [[404, null], [404, null], [301, '/develop/library']]);
}

function files() {
  const read = (name) => fs.readFileSync(path.join(SITE, name), 'utf8');
  const include = JSON.parse(read('public/_routes.json')).include;
  check('Cloudflare runs the Library function', include.includes('/library/*'), true);
  for (const name of ['shirt', 'pants']) {
    const png = pictures.decode(fs.readFileSync(path.join(SITE, 'public', 'img', `${name}-template.png`)));
    check(`the ${name} template`, [png.width, png.height], [585, 559]);
  }
  for (const name of ['develop.html', 'develop/library.html', 'develop/configure.html', 'library-item.html']) {
    const scripts = /data-js="([^"]+)"/.exec(read(`public/${name}`))[1].split(' ');
    check(`the scripts of ${name}`, scripts.filter((one) => !fs.existsSync(path.join(SITE, 'public', 'js', `${one}.js`))), []);
  }
  check('the pages never write HTML from data', ['store', 'worn', 'creations', 'library', 'configure'].filter((name) => /innerHTML|insertAdjacentHTML|document\.write/.test(read(`public/js/develop-${name}.js`))), []);
  check('the forms lead to help that is there', read('public/help.html').includes('id="clothes"'), true);
}

(async () => {
  try {
    await start();
    for (const name of ['Boss', 'Ann', 'Bengt', 'Cleo']) { // the first account is an admin's
      const got = (await api(null, 'POST', 'login', { name, password: `${name}-test-password`, mode: 'signup' })).json;
      tokens[name] = { id: got.account.userId, token: got.token };
    }
    await new Promise((r) => setTimeout(r, 600)); // the accounts are saved
    await stop();
    seed();
    await start();
    await server();
    await manage();
    await website();
    files();
  } finally {
    if (child && child.exitCode === null) child.kill();
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log(`${passed} passed${failed ? `, ${failed} failed` : ''}`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
