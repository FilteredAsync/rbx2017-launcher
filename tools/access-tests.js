'use strict';

// Checks who can see and play a game (lib/gameaccess.js): public and private,
// turned off on /manage, paid games, and the object names of missing assets
// (lib/assetobjects.js). First the modules, then a real server on a port of
// its own; both in folders of their own.
//   node tools/access-tests.js

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const NODE = path.join(__dirname, '..', 'Webserver', 'node');
const PORT = Number(process.env.TEST_PORT) || 18421;
const BASE = `http://127.0.0.1:${PORT}`;
const KEY = 'access-tests-key';

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}

const PLACE = `<roblox version="4"><Item class="Workspace"><Properties><string name="Name">Workspace</string></Properties>
<Item class="Model"><Properties><string name="Name">Lobby</string></Properties>
<Item class="Sound"><Properties><string name="Name">Radio</string><Content name="SoundId"><url>rbxassetid://142376088</url></Content></Properties></Item></Item>
<Item class="Script"><Properties><string name="Name">Music</string><ProtectedString name="Source"><![CDATA[local a = 1
play("rbxassetid://142376099")
play("rbxassetid://142376088")]]></ProtectedString></Properties></Item>
<Item class="IntValue"><Properties><string name="Name">Song</string><int name="Value">142376111</int></Properties></Item></Item></roblox>`;

function makeRoot(library) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-access-'));
  for (const dir of ['config', 'Webserver/node/data', 'Webserver/www/game', 'Server/content/places']) fs.mkdirSync(path.join(root, dir), { recursive: true });
  fs.writeFileSync(path.join(root, 'config', 'host-key.txt'), KEY);
  const places = {};
  for (const [id, fields] of Object.entries(library)) {
    places[id] = Object.assign({ file: `places/${id}.rbxlx`, enabled: true, version: 1, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' }, fields);
    fs.writeFileSync(path.join(root, 'Server', 'content', 'places', `${id}.rbxlx`), PLACE);
  }
  fs.writeFileSync(path.join(root, 'Webserver', 'node', 'data', 'places.json'), JSON.stringify({ nextPlaceId: 3000, places }));
  return root;
}

// --- the modules --------------------------------------------------------------------------

const unitRoot = makeRoot({});
process.env.RBX2017_ROOT = unitRoot;
const lib = (name) => require(path.join(NODE, 'lib', `${name}.js`));
const core = lib('core');
const who = (name) => ({ userId: Number(core.localUserId(name)), name });
const [olga, eddy, bert, carl] = ['OwnerOlga', 'EditorEddy', 'BuyerBert', 'CarlOther'].map(who);

const LIBRARY = {
  2001: { name: 'Open Game' },
  2002: { name: 'Paid Game', price: 25, owner: olga },
  2003: { name: 'Old Offline', enabled: false, owner: olga },
  2004: { name: 'Admin Off', enabled: false, offByAdmin: true, owner: olga },
  2005: { name: 'Ownerless Off', enabled: false },
  2006: { name: 'Secret Lab', private: true, owner: olga, editors: [eddy] },
  2007: { name: 'Paid Second Place', parentId: '2002' },
  2008: { name: 'Dear Game', price: 900 },
};

function units() {
  fs.writeFileSync(path.join(unitRoot, 'Webserver', 'node', 'data', 'places.json'), JSON.stringify({ nextPlaceId: 3000,
    places: Object.fromEntries(Object.entries(LIBRARY).map(([id, fields]) => [id, Object.assign({ file: `places/${id}.rbxlx`, enabled: true }, fields)])) }));
  const access = lib('gameaccess');
  const robux = lib('robux');
  const store = lib('creatorstore');
  const accounts = lib('accounts');
  const places = lib('places');
  for (const person of [olga, bert, carl]) accounts.login(person.name, 'test-password', '127.0.0.1', 'signup');
  const reason = (id, person) => (access.check(id, person) || {}).reason || null;

  check('turned off by its owner is private now', [places.get('2003').enabled, places.get('2003').access], [true, 'private']);
  check('turned off by an admin stays off', [places.get('2004').enabled, places.get('2004').access], [false, 'public']);
  check('off without an owner stays off', places.get('2005').enabled, false);
  check('public', [reason('2001', null), reason('2001', bert)], [null, null]);
  check('private', [null, bert, olga, eddy, Object.assign({ admin: true }, carl)].map((p) => reason('2006', p)), ['private', 'private', null, null, null]);
  check('off is off for its owner too', reason('2004', olga), 'off');
  check('paid', [null, bert, olga].map((p) => reason('2002', p)), ['buy', 'buy', null]);
  check('a paid game\'s other place', reason('2007', bert), 'buy');
  check('hosted elsewhere', reason('999999', null), null);

  const before = robux.balance(bert.userId);
  check('another price', access.buy(bert, '2002', 30).status, 409);
  check('a guest', access.buy(null, '2002', 25).status, 401);
  check('too dear', access.buy(bert, '2008', 900).status, 402);
  check('a private game is not for sale', access.buy(bert, '2006', 0).status, 403);
  check('nothing was charged', robux.balance(bert.userId), before);
  check('bought through its other place', access.buy(bert, '2007', 25).ok, true);
  check('charged once', robux.balance(bert.userId), before - 25);
  check('again', [access.buy(bert, '2002', 25).already, robux.balance(bert.userId)], [true, before - 25]);
  check('may play', [reason('2002', bert), reason('2007', bert), reason('2002', carl)], [null, null, 'buy']);
  places.update('2002', { price: 100 });
  check('a new price is for new buyers', [reason('2002', bert), access.check('2002', carl).price], [null, 100]);
  places.update('2002', { access: 'private' });
  check('private shuts buyers out', reason('2002', bert), 'private');
  places.update('2002', { access: 'public', price: 0 });
  check('free again', reason('2002', carl), null);
  places.update('2002', { price: 7 });
  check('no price under 25', places.get('2002').price, 0);

  // Subplaces follow their game, and stay shut when they leave it.
  places.setParent('2001', '2006');
  places.update('2001', { access: 'public', price: 50 });
  check('a subplace has its game\'s setting', [places.get('2001').access, places.get('2001').price, reason('2001', bert)], ['private', 0, 'private']);
  places.setParent('2001', null);
  check('split off, still private', [places.get('2001').access, reason('2001', bert)], ['private', 'private']);
  places.update('2001', { access: 'public' });

  // The owner is paid once the buyer has played.
  check('no sale yet', store.pendingOf(olga.userId).length, 0);
  access.played([Object.assign({ placeId: '2001' }, bert)], store.soldAccess);
  check('playing another game is no sale', store.pendingOf(olga.userId).length, 0);
  for (let minute = 0; minute < 3; minute++) access.played([Object.assign({ placeId: '2007' }, bert), Object.assign({ placeId: '2002' }, carl)], store.soldAccess);
  check('one sale, 70%', store.pendingOf(olga.userId).map((sale) => [sale.kind, sale.price, sale.net, sale.buyer]), [['access', 25, 17, bert.userId]]);
}

async function objects() {
  const finder = lib('assetobjects');
  const file = path.join(unitRoot, 'find.rbxlx');
  fs.writeFileSync(file, PLACE);
  const wanted = ['142376088', '142376099', '142376111', '142376999'];
  await finder.lookUp(new Map([['7', wanted]]), () => file);
  const said = (id) => { const found = finder.of('7', id); return found && [found.count, ...found.objects.map((o) => `${o.path} ${o.line || o.property}`)]; };
  check('a sound, then the script', said('142376088'), [2, 'Workspace.Lobby.Radio SoundId', 'Workspace.Music 3']);
  check('a script line', said('142376099'), [1, 'Workspace.Music 2']);
  check('an IntValue', said('142376111'), [1, 'Workspace.Song Value']);
  check('not in the file', said('142376999'), [0]);
  check('not searched', finder.of('8', '142376088'), null);
}

// --- a real server --------------------------------------------------------------------------

async function call(method, route, { as, body, key, form } = {}) {
  const headers = {};
  if (as) headers.Authorization = `Bearer ${as}`;
  if (key) headers['X-Host-Key'] = KEY;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(BASE + route, { method, headers, body: body ? JSON.stringify(body) : form, redirect: 'manual' });
  const text = await response.text();
  let data = text;
  try { data = JSON.parse(text); } catch (error) { /* a page */ }
  return { status: response.status, data };
}
const api = (method, route, options) => call(method, `/api/launcher/${route}`, options);

async function overHttp() {
  const root = makeRoot(LIBRARY);
  const data = path.join(root, 'Webserver', 'node', 'data');
  const JOBS = { 2001: 'a1'.repeat(16), 2002: 'a2'.repeat(16), 2006: 'a6'.repeat(16) };
  const runner = (players = {}) => fs.writeFileSync(path.join(data, 'runner-status.json'), JSON.stringify({ updatedAt: new Date().toISOString(),
    servers: Object.fromEntries(Object.entries(JOBS).map(([placeId, id]) => [id, { placeId, state: 'running', players: players[placeId] || [] }])) }));
  runner();
  const server = spawn(process.execPath, [path.join(NODE, 'server.js')], {
    env: Object.assign({}, process.env, { RBX2017_ROOT: root, LEGACY_WEB_PORT: String(PORT), LEGACY_WEB_HTTPS_PORT: '0', LEGACY_WEB_HOSTS: '127.0.0.1' }), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  server.stdout.on('data', (chunk) => { output += chunk; });
  server.stderr.on('data', (chunk) => { output += chunk; });
  try {
    for (let i = 0; ; i++) {
      try { await fetch(`${BASE}/api/launcher/games`); break; } catch (error) { if (i > 80) throw new Error(`the server did not start:\n${output}`); await new Promise((r) => setTimeout(r, 100)); }
    }
    const token = {};
    for (const person of [olga, eddy, bert, carl]) token[person.name] = (await api('POST', 'login', { body: { name: person.name, password: 'test-password', mode: 'signup' } })).data.token;
    const [asOlga, asEddy, asBert, asCarl] = [olga, eddy, bert, carl].map((person) => token[person.name]);
    for (const [placeId, jobId] of Object.entries(JOBS)) await call('POST', '/api/games/register', { key: true, body: { address: '127.0.0.1:53640', placeId, jobId, name: 'x', maxPlayers: 12 } });

    // The list.
    const listed = async (as) => (await api('GET', 'games', { as })).data.games.map((game) => `${game.placeId}${game.private ? ' private' : ''}${game.price ? ` ${game.price}${game.owned ? ' owned' : ''}` : ''}`).sort();
    check('a guest\'s list', await listed(), ['2001', '2002 25', '2008 900']);
    check('its owner\'s list', await listed(asOlga), ['2001', '2002 25 owned', '2003 private', '2006 private', '2008 900']);
    check('an editor\'s list', await listed(asEddy), ['2001', '2002 25', '2006 private', '2008 900']);
    check('running servers, older list', (await call('GET', '/api/games')).data.games.map((game) => String(game.placeId)).sort(), ['2001', '2002']);

    // Joining.
    const join = async (as, body) => { const got = await api('POST', 'join', { as, body: Object.assign(as ? {} : { guest: true }, body) }); return [got.status, got.data.reason || null]; };
    check('a guest in a public game', await join(null, { placeId: '2001' }), [200, null]);
    check('a guest in a paid game', await join(null, { placeId: '2002' }), [401, 'buy']);
    check('a paid game, not bought', await join(asBert, { placeId: '2002' }), [402, 'buy']);
    check('its server, not bought', await join(asBert, { gameId: JOBS[2002] }), [402, 'buy']);
    check('its other place, not bought', await join(asBert, { placeId: '2007' }), [402, 'buy']);
    check('a private game', await join(asBert, { placeId: '2006' }), [403, 'private']);
    check('a private game\'s server', await join(asBert, { gameId: JOBS[2006] }), [403, 'private']);
    check('its editor', await join(asEddy, { placeId: '2006' }), [200, null]);
    check('turned off', await join(asOlga, { placeId: '2004' }), [404, 'off']);
    check('a private server of a paid game', (await api('POST', 'private-servers', { as: asBert, body: { placeId: '2002', name: 'Mine' } })).status, 402);

    // The game client's own way in: only with the ticket for that server.
    const enter = async (query) => (await call('GET', `/Game/PlaceLauncher.ashx?${query}`)).data.status;
    const ticketOf = async (as, body) => (await api('POST', 'join', { as, body: Object.assign(as ? {} : { guest: true }, body) })).data.ticket;
    check('no ticket, public', await enter(`gameId=${JOBS[2001]}`), 2);
    check('no ticket, paid', await enter(`gameId=${JOBS[2002]}`), 12);
    check('no ticket, private', await enter(`gameId=${JOBS[2006]}`), 12);
    check('another game\'s ticket', await enter(`gameId=${JOBS[2002]}&ticket=${await ticketOf(null, { placeId: '2001' })}`), 12);
    check('a teleport into a paid game', await enter('request=RequestGame&placeId=2002&isTeleport=true'), 4);
    check('a teleport into a public game', await enter('request=RequestGame&placeId=2001&isTeleport=true'), 2);
    check('the right ticket', await enter(`gameId=${JOBS[2006]}&ticket=${await ticketOf(asOlga, { placeId: '2006' })}`), 2);
    // From here on that address is the owner's, who plays for free.
    check('the owner\'s teleport', await enter('request=RequestGame&placeId=2002&isTeleport=true'), 2);

    // A game's page and votes.
    const page = async (as, id) => { const got = await api('GET', `game/${id}`, { as }); return [got.status, got.data.price, got.data.owned, got.data.canVote, got.data.game ? got.data.game.name : null]; };
    check('a private game\'s page', (await api('GET', 'game/2006', { as: asBert })).data, { error: 'This game is private.', reason: 'private' });
    check('for its editor', await page(asEddy, 2006), [200, 0, false, true, 'Secret Lab']);
    check('a paid game\'s page', await page(asBert, 2002), [200, 25, false, false, null]);
    check('voting before buying', (await api('POST', 'game/2002/vote', { as: asBert, body: { vote: 1 } })).status, 403);

    // Buying.
    const has = async (person) => (await call('GET', `/ownership/hasasset?userId=${person.userId}&assetId=2002`)).data;
    check('PlayerOwnsAsset before', await has(bert), false);
    check('a guest buying', (await api('POST', 'game/2002/buy', { body: { price: 25 } })).status, 401);
    check('at an old price', (await api('POST', 'game/2002/buy', { as: asBert, body: { price: 10 } })).data, { error: 'The price is now R$ 25.', status: 409, price: 25 });
    check('buying', (await api('POST', 'game/2002/buy', { as: asBert, body: { price: 25 } })).data.ok, true);
    check('too dear', (await api('POST', 'game/2008/buy', { as: asBert, body: { price: 900 } })).status, 402);
    check('PlayerOwnsAsset after', await has(bert), true);
    check('a buyer\'s list', await listed(asBert), ['2001', '2002 25 owned', '2008 900']);
    check('a buyer joins', await join(asBert, { placeId: '2002' }), [200, null]);
    check('a buyer\'s page', await page(asBert, 2002), [200, 25, true, true, null]);

    // The owner's settings.
    const set = async (id, body, as = asOlga) => { const got = await api('POST', `creator/games/${id}`, { as, body }); return [got.status, got.data.game ? got.data.game.access : null, got.data.game ? got.data.game.price : null]; };
    check('buyers counted', (await api('GET', 'creator/games', { as: asOlga })).data.games.find((game) => game.placeId === '2002').buyers, 1);
    check('a price', await set(2002, { price: 50 }), [200, 'public', 50]);
    check('no such price', (await set(2002, { price: 10 }))[0], 400);
    check('no price at all', (await set(2002, { price: null }))[0], 400);
    check('neither public nor private', (await set(2002, { access: 'friends' }))[0], 400);
    check('to private', await set(2002, { access: 'private' }), [200, 'private', 50]);
    check('gone from the list', await listed(asBert), ['2001', '2008 900']);
    check('an older page turning it on', await set(2002, { enabled: true }), [200, 'public', 50]);
    check('not someone else\'s', (await set(2002, { price: 0 }, asCarl))[0], 404);
    await set(2004, { access: 'public' });
    check('an admin\'s off stays', await join(asOlga, { placeId: '2004' }), [404, 'off']);

    // Publishing from Studio.
    const studio = async (body) => {
      const response = await fetch(`${BASE}/studio/api/publish`, { method: 'POST', headers: { Cookie: `.ROBLOSECURITY=${asCarl}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return response.json();
    };
    const upload = async (made) => (await fetch(made.uploadUrl, { method: 'POST', body: PLACE })).status;
    const accessOf = async (id) => (await call('GET', '/api/places', { key: true })).data.places.find((place) => place.placeId === String(id)).access;
    const fresh = await studio({ placeId: 0, name: 'Carl Land', description: '', access: 'public' });
    check('a new game before its file', await accessOf(fresh.placeId), 'private');
    check('and after', [await upload(fresh), await accessOf(fresh.placeId)], [200, 'public']);
    const closed = await studio({ placeId: fresh.placeId, access: 'private' });
    check('published as private', [await upload(closed), await accessOf(fresh.placeId)], [200, 'private']);
    const again = await studio({ placeId: fresh.placeId });
    check('without a choice it stays private', [await upload(again), await accessOf(fresh.placeId)], [200, 'private']);

    // /manage.
    const manage = async (id, body) => { const got = await call('POST', `/api/places/${id}`, { key: true, body }); return [got.status, got.data.place ? [got.data.place.enabled, got.data.place.access, got.data.place.price] : null]; };
    check('manage: a price', await manage(2001, { price: 30 }), [200, [true, 'public', 30]]);
    check('manage: free', await manage(2001, { price: 0 }), [200, [true, 'public', 0]]);
    check('manage: a wrong price', (await manage(2001, { price: 5 }))[0], 400);
    check('manage: off', await manage(2002, { enabled: false }), [200, [false, 'public', 50]]);
    check('manage: on', await manage(2002, { enabled: true }), [200, [true, 'public', 50]]);

    // What others can tell about a private game.
    runner({ 2006: [olga.name], 2001: [carl.name] });
    const seen = async (as, name) => { const found = (await api('GET', 'people', { as })).data.people.find((person) => person.name === name); return [found.presence, found.online ? found.online.gameName : null]; };
    check('playing in a private game, to others', await seen(asBert, olga.name), ['game', null]);
    check('to its editor', await seen(asEddy, olga.name), ['game', 'Secret Lab']);
    check('a public game', await seen(asBert, carl.name), ['game', 'Open Game']);
    const share = (await call('GET', '/play/2006')).data;
    check('its share page', [share.includes('Private game'), share.includes('Secret Lab')], [true, false]);
    check('an ad for it', (await api('POST', 'promos', { as: asBert, body: { title: 'x', size: 'rectangle', target: { kind: 'game', id: '2006' }, image: 'x' } })).data.error, 'That game is private.');
  } finally {
    server.kill();
    await new Promise((resolve) => server.once('exit', resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
}

(async () => {
  units();
  await objects();
  await overHttp();
  fs.rmSync(unitRoot, { recursive: true, force: true });
  console.log(`${passed} passed${failed ? `, ${failed} failed` : ''}`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
