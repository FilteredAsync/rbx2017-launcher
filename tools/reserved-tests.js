'use strict';

// Checks reserved servers (TeleportService:ReserveServer and
// TeleportToPrivateServer; lib/reservedservers.js): the codes and limits, then
// every way in on a real server on a port of its own, with made-up reports of
// the always-on server; both in folders of their own. What dedicated.js does
// with such a server (start, stop when empty, no restart) needs a real RCC.
//   node tools/reserved-tests.js

const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const NODE = path.join(__dirname, '..', 'Webserver', 'node');
const PORT = Number(process.env.TEST_PORT) || 18428;
const BASE = `http://127.0.0.1:${PORT}`;
const KEY = 'reserved-tests-key';

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-reserved-'));
  for (const dir of ['config', 'Webserver/node/data', 'Webserver/node/logs', 'Webserver/www/game', 'Server/content/places']) fs.mkdirSync(path.join(root, dir), { recursive: true });
  const at = '2026-12-01T00:00:00.000Z';
  const place = (id, fields) => Object.assign({ name: `Game ${id}`, file: `places/${id}.rbxlx`, enabled: true, version: 1, createdAt: at, updatedAt: at }, fields);
  fs.writeFileSync(path.join(root, 'config', 'host-key.txt'), KEY);
  fs.writeFileSync(path.join(root, 'Webserver', 'node', 'data', 'places.json'), JSON.stringify({ nextPlaceId: 3000, places: {
    2001: place(2001), 2002: place(2002, { parentId: '2001' }), 2003: place(2003), 2004: place(2004, { price: 25 }), 2005: place(2005, { enabled: false }),
  } }));
  return root;
}

// --- codes and limits -----------------------------------------------------------------------

function units() {
  const reserved = require(path.join(NODE, 'lib', 'reservedservers.js'));
  const privates = require(path.join(NODE, 'lib', 'privateservers.js'));
  const code = reserved.newCode('2001');
  const server = reserved.read(code);
  check('a code', [server.placeId, reserved.isId(server.id), reserved.newCode('2001') !== code], ['2001', true, true]);
  const [placeId, id, mac] = [server.placeId, server.id, code.slice(-32)];
  const wrong = [id, `${placeId}-${id}`, `2003-${id}-${mac}`, `${placeId}-r${'0'.repeat(12)}-${mac}`, `${placeId}-${id}-${'A'.repeat(32)}`, `${code}x`, `x${code}`, '', null, undefined, {}];
  check('no other code', wrong.map((text) => reserved.read(text)), wrong.map(() => null));
  check('its id is not a private server\'s', [reserved.isId('0123456789ab'), privates.get(id)], [false, null]);

  check('not sent', reserved.admit(code, 5), null);
  reserved.grant(id, [5, -1234]);
  check('sent', [reserved.admit(code, 5), Boolean(reserved.admit(code, -1234))], [{ placeId, id, userId: 5 }, true]);
  check('others are not', [6, undefined, null, 'undefined'].map((userId) => reserved.admit(code, userId)), [null, null, null, null]);
  check('not to another server', reserved.admit(reserved.newCode('2001'), 5), null);
  reserved.arrived(id, 5);
  check('once in, sent again or not at all', [reserved.admit(code, 5), Boolean(reserved.admit(code, -1234))], [null, true]);
  const now = Date.now;
  Date.now = () => now() + 11 * 60 * 1000;
  check('not for ever', reserved.admit(code, -1234), null);
  Date.now = now;

  const running = (count, openedBy = null) => Array.from({ length: count }, () => ({ privateId: id, openedBy }));
  const normal = (count) => Array.from({ length: count }, () => ({ privateId: null }));
  const may = (...args) => reserved.refusal(...args) === null;
  check('half of them', [may(running(1), 4), may(running(2), 4), may(running(7), 16), may(running(8), 16)], [true, false, true, false]);
  check('at least one', [may([], 1), may(normal(1), 1)], [true, false]);
  check('no more than all', [may(normal(3), 4), may(normal(4), 4)], [true, false]);
  check('three for one player', [may(running(2, 5), 16, 5), may(running(3, 5), 16, 5), may(running(3, 5), 16, 6)], [true, false, true]);
  const left = (count) => running(count, 5).map((server) => Object.assign(server, { idleSince: new Date(Date.now() - 30 * 1000).toISOString() }));
  check('empty ones do not count for the player', [may(left(3), 16, 5), may([...left(1), ...running(3, 5)], 16, 5)], [true, false]);
}

// --- HTTP -------------------------------------------------------------------------------------

// http.request: fetch may not name another Host, and some tests need one.
function call(method, route, { headers = {}, json, body, host } = {}) {
  const bytes = json ? Buffer.from(JSON.stringify(json)) : Buffer.from(body || '');
  const all = Object.assign({ 'Content-Length': bytes.length }, json ? { 'Content-Type': 'application/json' } : {}, host ? { Host: host } : {}, headers);
  return new Promise((resolve, reject) => {
    const request = http.request(BASE + route, { method, headers: all }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let data = null;
        try { data = JSON.parse(text); } catch (error) { /* not JSON */ }
        const setCookie = String(response.headers['set-cookie'] || '');
        resolve({ status: response.statusCode, text, data, setCookie, cookie: setCookie.split(';')[0] });
      });
    });
    request.on('error', reject);
    request.end(bytes);
  });
}

async function withServer(root, run) {
  const running = spawn(process.execPath, [path.join(NODE, 'server.js')], {
    env: Object.assign({}, process.env, { RBX2017_ROOT: root, LEGACY_WEB_PORT: String(PORT), LEGACY_WEB_HTTPS_PORT: '0', LEGACY_WEB_HOSTS: '127.0.0.1' }), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [running.stdout, running.stderr]) stream.on('data', (chunk) => { output += chunk; });
  try {
    for (let i = 0; ; i++) {
      try { await call('GET', '/api/launcher/games'); break; } catch (error) { if (i > 80) throw new Error(`the server did not start:\n${output}`); await wait(100); }
    }
    return await run();
  } finally {
    running.kill();
    await new Promise((resolve) => running.once('exit', resolve));
  }
}

const LOBBY = 'a1'.repeat(8); // place 2001
const OTHER = 'a3'.repeat(8); // place 2003
const ISLAND = 'b1'.repeat(8); // a reserved server

// What the always-on server would report.
function report(root, servers, maxGames = 8) {
  fs.writeFileSync(path.join(root, 'Webserver', 'node', 'data', 'runner-status.json'), JSON.stringify({ updatedAt: new Date().toISOString(), maxGames,
    servers: Object.fromEntries(Object.entries(servers).map(([id, fields]) => [id, Object.assign({ jobId: id, state: 'running', players: [], privateId: null }, fields)])) }));
}
const NORMAL = { [LOBBY]: { placeId: '2001' }, [OTHER]: { placeId: '2003' } };

function requests(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'Webserver', 'node', 'data', 'control.json'), 'utf8')).requests; } catch (error) { return []; }
}

const rcc = (jobId) => ({ 'Roblox-Game-Id': jobId, Requester: 'Server' });
const create = (placeId, jobId = LOBBY, extra = {}) => call('POST', `/reservedservers/create?placeId=${placeId}`, Object.assign({ headers: rcc(jobId) }, extra));
const codeOf = async (placeId, jobId) => (await create(placeId, jobId)).data.ReservedServerAccessCode;
const send = (code, userIds, jobId = LOBBY, body = null) => call('POST', `/reservedservers/grantaccess?reservedServerAccessCode=${encodeURIComponent(code)}`,
  { headers: rcc(jobId), body: body || userIds.map((id) => `playerIds=${id}`).join('&') });
// As the game client asks: its play cookie, no isTeleport.
const enter = async (code, cookie, { host, placeId = 2001 } = {}) => call('POST', `/Game/PlaceLauncher.ashx?request=RequestPrivateGame&placeId=${placeId}&accessCode=${encodeURIComponent(code)}&linkCode=&privateGameMode=ReservedServer`,
  { headers: cookie ? { Cookie: cookie } : {}, host });

let savedCode = null;
let savedId = null;

async function overHttp(root) {
  report(root, NORMAL);
  const register = (jobId, placeId, fields = {}) => call('POST', '/api/games/register', { headers: { 'X-Host-Key': KEY }, json: Object.assign({ address: '127.0.0.1:53640', placeId, jobId, name: 'x', maxPlayers: 2 }, fields) });
  await register(LOBBY, 2001, { maxPlayers: 12 });
  await register(OTHER, 2003);
  const signUp = async (name) => { const got = await call('POST', '/api/launcher/login', { json: { name, password: 'test-password', mode: 'signup' } }); return { token: got.data.token, userId: got.data.account.userId, name }; };
  const [ann, ben, cat] = [await signUp('AnnReserved'), await signUp('BenReserved'), await signUp('CatReserved')];
  // Joins the lobby from the launcher -> the play cookie the client then has.
  const play = async (player) => {
    const join = await call('POST', '/api/launcher/join', { headers: player ? { Authorization: `Bearer ${player.token}` } : {}, json: Object.assign({ gameId: LOBBY }, player ? {} : { guest: true }) });
    const got = await call('GET', `/Game/PlaceLauncher.ashx?gameId=${LOBBY}&ticket=${join.data.ticket}`);
    return { cookie: got.cookie, userId: join.data.userId };
  };

  // The play cookie is for the names the client knows: behind the launcher's
  // proxy (lib/proxy.js) only localhost. ones, whatever the proxy asks for.
  const domain = async (host, asked) => {
    const join = await call('POST', '/api/launcher/join', { headers: { Authorization: `Bearer ${ann.token}` }, json: { gameId: LOBBY } });
    const got = await call('GET', `/Game/PlaceLauncher.ashx?gameId=${LOBBY}&ticket=${join.data.ticket}`, { host, headers: asked ? { 'X-Forwarded-Host': asked } : {} });
    return [got.data.status, /^rbxplay=/.test(got.cookie), (/Domain=([^;]*)/i.exec(got.setCookie) || [])[1] || null];
  };
  check('cookie for the public names', [await domain('example.com'), await domain('example.com', 'other.example.org')], [[2, true, '.example.com'], [2, true, '.example.com']]);
  check('cookie behind the proxy', [await domain('example.com', 'localhost.'), await domain('example.com', 'www.localhost.:80'), await domain('example.com', 'notlocalhost.')], [[2, true, null], [2, true, null], [2, true, '.example.com']]);

  // Making a code.
  const made = await create(2001);
  check('a code', [made.status, typeof made.data.ReservedServerAccessCode, made.data.ReservedServerAccessCode.length > 40], [200, 'string', true]);
  check('for its other place', [(await create(2002)).status, (await create(2001, LOBBY)).status], [200, 200]);
  check('not for another game', [(await create(2001, OTHER)).status, (await create(2003, LOBBY)).status], [403, 403]);
  check('no such place, or off', [(await create(2999)).status, (await create('x')).status, (await create(2005)).status], [404, 404, 404]);
  check('POST only', (await call('GET', '/reservedservers/create?placeId=2001', { headers: rcc(LOBBY) })).status, 405);
  check('game servers only', [(await create(2001, 'c9'.repeat(8))).status, (await create(2001, '')).status, (await create(2001, '__proto__')).status,
    (await create(2001, LOBBY, { headers: Object.assign({ 'X-Launcher-Proxy': '1' }, rcc(LOBBY)) })).status], [403, 403, 403, 403]);
  report(root, NORMAL, 2);
  check('no room', (await create(2001)).status, 409);
  report(root, Object.assign({}, NORMAL, { [ISLAND]: { placeId: '2001', privateId: `r${'0'.repeat(12)}` } }), 3);
  check('its share is used up', (await create(2001)).status, 409);
  report(root, NORMAL);
  // No answer but a code may have status 200: RCC reads on without looking.
  check('a refusal names no code', (await create(2003, LOBBY)).data.ReservedServerAccessCode, undefined);

  // Sending players.
  const code = await codeOf(2001);
  const id = code.split('-')[1];
  const [annIn, benIn, guest] = [await play(ann), await play(ben), await play(null)];
  check('a guest has a number of its own', guest.userId < 0, true);
  check('not sent yet', [(await enter(code, annIn.cookie)).data.status, requests(root).length], [4, 0]);
  check('sending: refused', [(await send(`${code}x`, [ann.userId])).status, (await send(code, [ann.userId], OTHER)).status, (await send(code, [], LOBBY)).status,
    (await call('GET', `/reservedservers/grantaccess?reservedServerAccessCode=${code}&playerIds=${ann.userId}`, { headers: rcc(LOBBY) })).status,
    (await send(code, [ann.userId], 'c9'.repeat(8))).status], [404, 404, 400, 405, 403]);
  check('still not', (await enter(code, annIn.cookie)).data.status, 4);
  // RCC packs a longer list.
  const many = [ann.userId, guest.userId, ...Array.from({ length: 20 }, (_, i) => 700000 + i)].map((userId) => `playerIds=${userId}`).join('&');
  check('sent, packed', (await send(code, [], LOBBY, zlib.gzipSync(many))).status, 200);

  // The server starts for the first of them.
  check('starting', (await enter(code, annIn.cookie)).data.status, 0);
  check('asked for once', [(await enter(code, guest.cookie)).data.status, requests(root).map((request) => [request.action, request.placeId, request.privateId, request.openedBy])], [0, [['start', '2001', id, ann.userId]]]);
  check('not for others', [(await enter(code, benIn.cookie)).data.status, (await enter(`${code.slice(0, -1)}!`, annIn.cookie)).data.status, (await enter('', annIn.cookie)).data.status, (await enter(id, annIn.cookie)).data.status], [4, 4, 4, 4]);

  const joinKey = 'd1'.repeat(16);
  const up = (players = []) => report(root, Object.assign({}, NORMAL, { [ISLAND]: { placeId: '2001', privateId: id, openedBy: ann.userId, players, address: '127.0.0.1:53641' } }));
  up();
  await register(ISLAND, 2001, { privateId: id, joinKey, address: '127.0.0.1:53641' });
  const entered = (await enter(code, annIn.cookie)).data;
  check('in', [entered.status, entered.jobId, /[?&]port=53641&/.test(entered.joinScriptUrl), entered.joinScriptUrl.includes(`id=${ann.userId}&user=AnnReserved`)], [2, ISLAND, true, true]);
  check('an empty one is asked to stay', requests(root).length, 2);

  // The public name: Linux, phones and the PC client that uses it (lib/mobile.js).
  const publicName = 'assetgame.example.com';
  check('by the public name', [(await enter(code, guest.cookie, { host: publicName })).data.status, (await enter(code, benIn.cookie, { host: publicName })).data.status], [2, 4]);
  check('full', [(await send(code, [ben.userId])).status, (await enter(code, benIn.cookie)).data.status, (await enter(code, benIn.cookie, { host: publicName })).data.status], [200, 6, 6]);

  // Nobody else, whatever they know.
  const join = async (player, json) => { const got = await call('POST', '/api/launcher/join', { headers: { Authorization: `Bearer ${player.token}` }, json }); return [got.status, got.data.ticket || null]; };
  const none = [403, null];
  check('from the launcher', [await join(cat, { gameId: ISLAND }), await join(cat, { privateId: id }), await join(ann, { gameId: ISLAND }), await join(ben, { privateId: id, accessCode: code })], [none, none, none, none]);
  const lobby = await call('POST', '/api/launcher/join', { headers: { Authorization: `Bearer ${cat.token}` }, json: { placeId: 2001, accessCode: code, userId: ann.userId, reserved: { id, placeId: '2001', userId: ann.userId } } });
  check('a normal join is a normal join', [lobby.status, lobby.data.game && lobby.data.game.id], [200, LOBBY]);
  const catIn = await play(cat);
  check('by its job ID', [(await call('GET', `/Game/PlaceLauncher.ashx?gameId=${ISLAND}`)).data.status, (await call('GET', `/Game/PlaceLauncher.ashx?gameId=${ISLAND}&ticket=${lobby.data.ticket}`)).data.status,
    (await call('GET', `/Game/PlaceLauncher.ashx?request=RequestGameJob&placeId=2001&gameId=${ISLAND}&isTeleport=true`, { headers: { Cookie: catIn.cookie } })).data.status], [12, 12, 4]);
  check('an invite code of it', (await call('POST', '/api/launcher/private-servers/redeem', { headers: { Authorization: `Bearer ${cat.token}` }, json: { code: id } })).status, 404);

  // The lists.
  up(['AnnReserved']);
  const lists = [await call('GET', '/api/games'), await call('GET', '/api/launcher/games'), await call('GET', '/api/places'),
    await call('GET', '/api/launcher/private-servers', { headers: { Authorization: `Bearer ${ann.token}` } })];
  check('on no list', lists.map((got) => [got.status, got.text.includes(id), got.text.includes(ISLAND)]), lists.map(() => [200, false, false]));
  const forAdmin = (await call('GET', '/api/places', { headers: { 'X-Host-Key': KEY } })).data.places.find((place) => place.placeId === '2001').servers.find((server) => server.jobId === ISLAND);
  check('on /manage', [forAdmin.privateName, forAdmin.players], ['Private server', ['AnnReserved']]);
  await call('POST', `/api/places/2001/servers/${ISLAND}/stop`, { headers: { 'X-Host-Key': KEY }, json: {} });
  const last = requests(root).pop();
  check('stopped there', [last.action, last.jobId], ['stop-server', ISLAND]);

  // GetPlayerPlaceInstanceAsync.
  const where = async (userId, jobId) => { const got = await call('GET', `/universes/get-player-place-instance?currentPlaceId=2001&userId=${userId}`, { headers: rcc(jobId) }); return got.status === 200 ? got.data : got.status; };
  report(root, Object.assign({}, NORMAL, { [LOBBY]: { placeId: '2001', players: ['BenReserved'] }, [ISLAND]: { placeId: '2001', privateId: id, players: ['AnnReserved'] } }));
  check('where a player is', [await where(ben.userId, LOBBY), await where(ben.userId, OTHER), await where(cat.userId, LOBBY), await where(ben.userId, 'c9'.repeat(8))], [{ PlaceId: 2001, GameId: LOBBY }, 404, 404, 403]);
  check('in a private server', [await where(ann.userId, LOBBY), await where(ann.userId, ISLAND)], [404, { PlaceId: 2001, GameId: ISLAND }]);

  // Arriving: the game server asks about each player.
  const joinCheck = async (userId) => (await call('GET', `/game/join-check?key=${joinKey}&userId=${userId}`)).text;
  check('no join pass', await joinCheck(cat.userId), 'no');
  check('a join pass', (await joinCheck(ann.userId)) !== 'no', true);
  check('once in, sent again or not at all', (await enter(code, annIn.cookie)).data.status, 4);
  await register(ISLAND, 2001, { privateId: id, joinKey, address: '127.0.0.1:53641', maxPlayers: 12 });
  await send(code, [ann.userId]);
  check('sent again', (await enter(code, annIn.cookie)).data.status, 2);

  // Bans and paid games.
  await send(code, [cat.userId]);
  up();
  check('sent', (await enter(code, catIn.cookie)).data.status, 2);
  const ban = await call('POST', `/api/manage/moderation/users/${cat.userId}`, { headers: { 'X-Host-Key': KEY }, json: { action: 'ban', reason: 'x', days: 1 } });
  check('banned', [ban.status, (await enter(code, catIn.cookie)).data.status, (await enter(code, catIn.cookie, { host: publicName })).data.status], [200, 4, 4]);
  const paidLobby = 'a4'.repeat(8);
  await register(paidLobby, 2004);
  report(root, Object.assign({}, NORMAL, { [paidLobby]: { placeId: '2004' } }));
  const paid = await codeOf(2004, paidLobby);
  await send(paid, [ben.userId, guest.userId], paidLobby);
  check('a paid game, not bought', [(await enter(paid, benIn.cookie, { placeId: 2004 })).data.status, (await enter(paid, guest.cookie, { placeId: 2004 })).data.status, requests(root).some((request) => request.placeId === '2004')], [4, 4, false]);

  // A start that fails reaches the players.
  report(root, NORMAL);
  const other = await codeOf(2001);
  await send(other, [ann.userId]);
  check('another one', (await enter(other, annIn.cookie)).data.status, 0);
  report(root, Object.assign({}, NORMAL, { [ISLAND]: { placeId: '2001', privateId: other.split('-')[1], state: 'error', lastError: 'x' } }));
  check('that does not start', [(await enter(other, annIn.cookie)).data.status, (await enter(other, annIn.cookie)).data.status], [4, 4]);

  const logs = ['Webserver/node/logs/access.log', 'local-api-requests.log'].map((name) => { try { return fs.readFileSync(path.join(root, name), 'utf8'); } catch (error) { return ''; } });
  check('no code in the logs', logs.map((text) => text.includes(code.slice(-32))), [false, false]);
  savedCode = code;
  savedId = id;
}

// A game kept the code; the web server and the reserved server have stopped since.
async function weeksLater(root) {
  report(root, NORMAL);
  await call('POST', '/api/games/register', { headers: { 'X-Host-Key': KEY }, json: { address: '127.0.0.1:53640', placeId: 2001, jobId: LOBBY, name: 'x' } });
  const login = (await call('POST', '/api/launcher/login', { json: { name: 'AnnReserved', password: 'test-password', mode: 'signin' } })).data;
  const join = await call('POST', '/api/launcher/join', { headers: { Authorization: `Bearer ${login.token}` }, json: { gameId: LOBBY } });
  const { cookie } = await call('GET', `/Game/PlaceLauncher.ashx?gameId=${LOBBY}&ticket=${join.data.ticket}`);
  check('nobody is still sent', (await enter(savedCode, cookie)).data.status, 4);
  check('a saved code works', [(await send(savedCode, [login.account.userId])).status, (await enter(savedCode, cookie)).data.status, requests(root).pop().privateId], [200, 0, savedId]);
}

(async () => {
  const roots = [makeRoot(), makeRoot()];
  process.env.RBX2017_ROOT = roots[0];
  try {
    units();
    await withServer(roots[1], () => overHttp(roots[1]));
    await withServer(roots[1], () => weeksLater(roots[1]));
  } finally {
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  }
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
