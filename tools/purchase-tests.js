'use strict';

// Checks buying game passes and developer products in a game: the same
// requests the 2017 client's purchase prompt and the game server make, on a
// real server on a port and in a folder of its own.
//   node tools/purchase-tests.js

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const NODE = process.env.TEST_NODE || path.join(__dirname, '..', 'Webserver', 'node');
const PORT = Number(process.env.TEST_PORT) || 18422;
const BASE = `http://127.0.0.1:${PORT}`;
const KEY = 'purchase-tests-key';
const JOB = 'b1'.repeat(16);
const PASS = 2100000000;
const PRODUCT = 2100000001;
const DEAR = 2100000002;

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-purchase-'));
  const data = path.join(root, 'Webserver', 'node', 'data');
  for (const dir of ['config', 'Webserver/node/data', 'Webserver/www/game', 'Server/content/places']) fs.mkdirSync(path.join(root, dir), { recursive: true });
  const at = '2026-12-01T00:00:00.000Z';
  const item = (kind, name, price) => ({ kind, placeId: '2001', name, description: '', price, forSale: true, icon: null, by: 1, createdAt: at, updatedAt: at, sales: 0, revenue: 0 });
  fs.writeFileSync(path.join(root, 'config', 'host-key.txt'), KEY);
  fs.writeFileSync(path.join(root, 'Server', 'content', 'places', '2001.rbxlx'), '<roblox version="4"></roblox>');
  fs.writeFileSync(path.join(data, 'places.json'), JSON.stringify({ nextPlaceId: 3000, places: { 2001: { name: 'Shop Game', file: 'places/2001.rbxlx', enabled: true, version: 1, createdAt: at, updatedAt: at } } }));
  fs.writeFileSync(path.join(data, 'creator-items.json'), JSON.stringify({ nextId: DEAR + 1, items: { [PASS]: item('pass', 'Fast Car', 40), [PRODUCT]: item('product', '500 Coins', 15), [DEAR]: item('pass', 'Castle', 5000) } }));
  // Items of Roblox, already looked up: [name, type, R$ (null: none), for sale, public domain].
  const known = { 3101: ['Hat', 8, 12, true, false], 3102: ['Free Song', 3, null, false, true], 3103: ['Old Hat', 8, null, false, false], 3104: ["Somebody's Place", 9, 25, true, false] };
  fs.writeFileSync(path.join(data, 'product-info.json'), JSON.stringify(Object.fromEntries(Object.entries(known).map(([id, [name, type, price, forSale, free]]) => [`asset:${id}`, { at: Date.now(), info: {
    TargetId: Number(id), ProductType: 'User Product', AssetId: Number(id), ProductId: Number(id) + 6000, Name: name, Description: '', AssetTypeId: type, IconImageAssetId: 0, Created: at, Updated: at,
    PriceInRobux: price, IsForSale: forSale, IsPublicDomain: free, Creator: { Id: 1, Name: 'ROBLOX', CreatorType: 'User', CreatorTargetId: 1 } } }]))));
  fs.writeFileSync(path.join(data, 'runner-status.json'), JSON.stringify({ updatedAt: new Date().toISOString(), servers: { [JOB]: { placeId: '2001', state: 'running', players: [] } } }));
  return root;
}

async function call(method, route, { cookie, bearer, key, json, form } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  if (key) headers['X-Host-Key'] = KEY;
  if (json) headers['Content-Type'] = 'application/json';
  if (form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  const response = await fetch(BASE + route, { method, headers, body: json ? JSON.stringify(json) : form ? new URLSearchParams(form).toString() : undefined, redirect: 'manual' });
  const text = await response.text();
  let data = text;
  try { data = JSON.parse(text); } catch (error) { /* not JSON */ }
  return { status: response.status, data, cookie: String(response.headers.get('set-cookie') || '').split(';')[0] };
}

async function run() {
  const root = makeRoot();
  const server = spawn(process.execPath, [path.join(NODE, 'server.js')], {
    env: Object.assign({}, process.env, { RBX2017_ROOT: root, LEGACY_WEB_PORT: String(PORT), LEGACY_WEB_HTTPS_PORT: '0', LEGACY_WEB_HOSTS: '127.0.0.1' }), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [server.stdout, server.stderr]) stream.on('data', (chunk) => { output += chunk; });
  try {
    for (let i = 0; ; i++) {
      try { await fetch(`${BASE}/api/launcher/games`); break; } catch (error) { if (i > 80) throw new Error(`the server did not start:\n${output}`); await new Promise((r) => setTimeout(r, 100)); }
    }
    await call('POST', '/api/games/register', { key: true, json: { address: '127.0.0.1:53640', placeId: '2001', jobId: JOB, name: 'x', maxPlayers: 12 } });
    const signUp = async (name) => { const { data } = await call('POST', '/api/launcher/login', { json: { name, password: 'test-password', mode: 'signup' } }); return { userId: data.account.userId, bearer: data.token }; };
    // Joins like the launcher and its client -> the client's cookie.
    const enter = async (person) => {
      const { data } = await call('POST', '/api/launcher/join', { bearer: person && person.bearer, json: { placeId: '2001', guest: !person } });
      return (await call('POST', `/game/placelauncher.ashx/?gameId=${JOB}&ticket=${data.ticket}&connect=direct`)).cookie;
    };
    const balance = async (cookie) => { const got = await call('GET', '/currency/balance', { cookie }); return got.status === 200 ? got.data.robux : got.status; };
    const real = async (person) => (await call('GET', '/api/launcher/robux', { bearer: person.bearer })).data.balance;
    const owns = async (person, id) => (await call('GET', `/ownership/hasasset?userId=${person.userId}&assetId=${id}`)).data;
    const buyPass = async (cookie, id, price) => { const { data } = await call('POST', '/marketplace/purchase', { cookie, form: { productId: id, currencyTypeId: 1, purchasePrice: price, locationType: 'Game', locationId: 2001 } }); return [data.success, data.status]; };
    const buyProduct = async (cookie, requestId) => (await call('POST', '/marketplace/submitpurchase', { cookie, form: { productId: PRODUCT, currencyTypeId: 1, expectedUnitPrice: 15, placeId: 2001, requestId } })).data;
    const pending = async (person) => (await call('GET', `/gametransactions/getpendingtransactions/?PlaceId=2001&PlayerId=${person.userId}`)).data.map((entry) => entry.receipt);

    const [ann, ben] = [await signUp('AnnBuys'), await signUp('BenWatches')];
    check('nobody in a game yet', await balance(), 403);

    // One player: what the prompt shows and does.
    const annsClient = await enter(ann);
    const start = await real(ann);
    check('there are Robux to show', start > 40, true);
    check('the prompt shows them', await balance(annsClient), start);
    check('also without the cookie', await balance(), start);
    check('the price', (await call('GET', `/marketplace/productinfo?assetId=${PASS}`)).data.PriceInRobux, 40);
    check('not owned', await owns(ann, PASS), false);
    check('a pass', await buyPass(annsClient, PASS, 40), [true, 'Bought']);
    check('owned', await owns(ann, PASS), true);
    check('paid', [await real(ann), await balance(annsClient)], [start - 40, start - 40]);
    check('again', [await buyPass(annsClient, PASS, 40), await real(ann)], [[true, 'AlreadyOwned'], start - 40]);
    check('too dear', [await buyPass(annsClient, DEAR, 5000), await owns(ann, DEAR)], [[false, 'InsufficientFunds'], false]);

    // Roblox's items: at their price or free; not without a price, and never a place.
    const said = async (id) => { const { data } = await call('GET', `/marketplace/productinfo?assetId=${id}`); return [data.PriceInRobux, data.IsForSale, data.IsPublicDomain]; };
    check('what the prompt is told', [await said(3101), await said(3102), await said(3103), await said(3104)], [[12, true, false], [0, true, true], [0, false, false], [25, false, false]]);
    const before = await real(ann);
    check('what it can buy', [await buyPass(annsClient, 9102, 0), await buyPass(annsClient, 9103, 0), await buyPass(annsClient, 9104, 25)], [[true, 'Bought'], [false, 'NotForSale'], [false, 'NotForSale']]);
    check('and owns', [await owns(ann, 3102), await owns(ann, 3103), await owns(ann, 3104), await real(ann)], [true, false, false, before]);

    // Someone else in the house joins after her, from the same address.
    const bensClient = await enter(ben);
    const bens = await real(ben);
    check('each sees their own', [await balance(annsClient), await balance(bensClient)], [start - 40, bens]);
    const product = await buyProduct(annsClient, 'request-1');
    check('a product', [product.success, product.status], [true, 'Bought']);
    check('who paid', [await real(ann), await real(ben)], [start - 55, bens]);
    check('asked again, paid once', [(await buyProduct(annsClient, 'request-1')).receipt === product.receipt, await real(ann)], [true, start - 55]);
    check('whose receipt', [await pending(ann), await pending(ben)], [[product.receipt], []]);
    check('it is real', (await call('GET', `/marketplace/validatepurchase?receipt=${product.receipt}`)).data, { playerId: ann.userId, placeId: 2001, isValid: true, productId: PRODUCT });
    check('granted', [(await call('POST', '/gametransactions/settransactionstatuscomplete', { form: { receipt: product.receipt } })).data.success, await pending(ann)], [true, []]);

    // A guest there spends nobody's Robux.
    const guestsClient = await enter(null);
    check('a guest', [await balance(guestsClient), await buyPass(guestsClient, PASS, 40)], [403, [false, 'NotAuthorized']]);
    check('nobody paid', [await real(ann), await real(ben)], [start - 55, bens]);
    check('a friend request is from its sender', [(await call('POST', '/user/request-friendship', { cookie: annsClient, form: { recipientUserId: ben.userId } })).data.success,
      (await call('GET', '/api/launcher/friends', { bearer: ben.bearer })).data.incoming.map((entry) => entry.userId)], [true, [ann.userId]]);

    // The Xbox app's store, by its sign-in.
    const xbox = `.ROBLOSECURITY=${ben.bearer}`;
    check('the Xbox store', [await balance(xbox), (await call('GET', '/my/platform-currency-budget', { cookie: xbox })).data.Robux], [bens, bens]);
  } finally {
    server.kill();
    await new Promise((resolve) => server.once('exit', resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
}

run().then(() => {
  console.log(`${passed} passed${failed ? `, ${failed} failed` : ''}`);
  process.exit(failed ? 1 : 0);
}).catch((error) => { console.error(error); process.exit(1); });
