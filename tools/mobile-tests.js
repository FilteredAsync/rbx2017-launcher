'use strict';

// Checks what the phone app gets (lib/mobile*.js): the avatar editor with
// items whose IDs are too big for the app's engine (lib/mobileids.js), and
// the R$ page. A real server on a port of its own, in a folder of its own,
// with the items' info already looked up, so nothing is asked from Roblox.
//   node tools/mobile-tests.js

const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const NODE = path.join(__dirname, '..', 'Webserver', 'node');
const PORT = Number(process.env.TEST_PORT) || 18423;
const LIMIT = 2147483647;

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}

// asset ID: [type, name]
const ITEMS = {
  151784320: [8, 'Hat'], 144075659: [18, 'Face'], 6340141: [17, 'Head'], 139607770: [27, 'Torso'],
  11532668468: [11, 'Big Shirt'], 6902643366: [12, 'Big Pants'], 4820906183: [47, 'Big Tail'],
};
const WORN = ['151784320', '144075659', '4820906183', '6902643366', '11532668468', '6340141'];
const COLORS = { HeadColor: 334, TorsoColor: 1, LeftArmColor: 1, RightArmColor: 1, LeftLegColor: 102, RightLegColor: 102 };
const MODEL = '<roblox version="4"><Item class="CharacterMesh"><Properties><string name="Name">Torso</string></Properties></Item></roblox>';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-mobile-'));
const data = (name) => path.join(root, 'Webserver', 'node', 'data', name);
for (const dir of ['config', 'cache/assets', 'cache/catalog', 'Webserver/node/data', 'Webserver/www/game', 'Server/content/places']) fs.mkdirSync(path.join(root, dir), { recursive: true });
fs.writeFileSync(data('places.json'), JSON.stringify({ nextPlaceId: 3000, places: {} }));
fs.writeFileSync(path.join(root, 'cache', 'asset-details.json'), JSON.stringify(Object.fromEntries(Object.entries(ITEMS).map(([id, [typeId, name]]) => [id, { typeId, name }]))));
fs.writeFileSync(data('product-info.json'), JSON.stringify(Object.fromEntries(Object.entries(ITEMS).map(([id, [typeId, name]]) => [`asset:${id}`, { at: Date.now(), info: {
  TargetId: Number(id), ProductType: 'User Product', AssetId: Number(id), ProductId: 0, Name: name, Description: '', AssetTypeId: typeId, IconImageAssetId: 0,
  Created: '2015-01-01T00:00:00Z', Updated: '2017-01-01T00:00:00Z', PriceInRobux: 5, Creator: { Id: 1, Name: 'ROBLOX', CreatorType: 'User', CreatorTargetId: 1 } } }]))));
fs.writeFileSync(path.join(root, 'cache', 'catalog', 'items.json'), JSON.stringify(Object.fromEntries(Object.entries(ITEMS).map(([id, [typeId, name]]) => [id, { at: Date.now(), info: {
  id, name, description: '', typeId, price: 5, robloxPrice: 5, limited: false, originalPrice: 5, creator: 'Roblox', created: null, updated: null } }]))));
for (const id of Object.keys(ITEMS)) fs.writeFileSync(path.join(root, 'cache', 'assets', `id-${id}.bin`), MODEL.replace('Torso', ITEMS[id][1]));

let cookie = '';
function call(method, host, route, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const text = body === undefined ? null : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: PORT, method, path: route, headers: Object.assign({ Host: host }, cookie ? { Cookie: cookie } : {},
      text === null ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) }, headers) }, (res) => {
      const parts = [];
      res.on('data', (part) => parts.push(part));
      res.on('end', () => {
        const got = Buffer.concat(parts).toString('utf8');
        let json = null;
        try { json = JSON.parse(got); } catch (error) { /* a page or a file */ }
        resolve({ status: res.statusCode, headers: res.headers, text: got, json });
      });
    });
    req.on('error', reject);
    req.end(text === null ? undefined : text);
  });
}
const M = 'm.example.com';
const read = (name) => JSON.parse(fs.readFileSync(data(name), 'utf8'));

async function run() {
  const signup = await call('POST', 'api.example.com', '/signup/v1', { username: 'PhonePat', password: 'test-password' });
  const id = String(signup.json && signup.json.userId);
  cookie = (signup.headers['set-cookie'] || []).map((line) => line.split(';')[0]).join('; ');
  check('signed up in the app', [signup.status, /^\.ROBLOSECURITY=/.test(cookie)], [200, true]);
  const auth = { Authorization: `Bearer ${cookie.split('=')[1]}` };

  // The pages speak the phone's language, or the one picked in Settings; what players wrote stays.
  const pageIn = async (route, language) => (await call('GET', M, route, undefined, { Accept: 'text/html', 'Accept-Language': language })).text;
  const german = await pageIn('/home', 'de-DE,de;q=0.9,en;q=0.8');
  check('a page in German', [/<html lang="de">/.test(german), /Hallo, PhonePat!/.test(german), /[\uE000-\uE004]/.test(german)], [true, true, false]);
  check('English for a language it does not have', /Hello, PhonePat!/.test(await pageIn('/home', 'ja')), true);
  await call('POST', M, '/api/launcher/account/settings', { language: 'fr' }, { Authorization: `Bearer ${cookie.split('=')[1]}` });
  check('the account\'s own choice comes first', /<html lang="fr">/.test(await pageIn('/home', 'de')), true);
  await call('POST', M, '/api/launcher/account/settings', { language: '' }, { Authorization: `Bearer ${cookie.split('=')[1]}` });
  const languages = require('../Webserver/node/lib/languages');
  const by = languages.html(`<p>By ${languages.gap(`<a href="/users/5/profile">${languages.mark('Friends')}</a>`)}</p><b>${languages.mark('Games')}</b><i>1 member · 1,250 members</i>`, 'de');
  check('names stay as they are', by, '<p>Von <a href="/users/5/profile">Friends</a></p><b>Games</b><i>1 Mitglied · 1.250 Mitglieder</i>');

  check('one of something without plural forms', languages.html('<i>1 post</i>', 'tr'), `<i>${require('vm').runInNewContext(`let w = {}; const Lang = { words: (m) => Object.assign(w, m) }; ${fs.readFileSync(path.join(__dirname, '../Launcher/renderer/lang/tr.js'), 'utf8')}; w['{0} posts']`).replace('{0}', '1')}</i>`);

  // The daily R$ comes with opening the app, once.
  const balance = async () => (await call('GET', 'api.example.com', '/my/balance')).json.robux;
  check('the daily R$, once', [await balance(), await balance()], [225, 225]); // 200 to start with

  // The R$ page.
  const page = await call('GET', M, '/upgrades/robux');
  check('the R$ page', [page.status, /Earn ROBUX/.test(page.text), page.text.includes('https://www.example.com/signup?by=PhonePat'), /on the phone yet/.test(page.text)], [200, true, true, false]);
  const saved = cookie;
  cookie = '';
  const phone = { 'User-Agent': 'Mozilla/5.0 (Linux; Android 8.0) ROBLOX Android App' };
  check('the R$ page for a guest', /Sign up to earn ROBUX/.test((await call('GET', M, '/upgrades/robux', undefined, phone)).text), true);
  // The PC client's purchase prompt opens these in an Internet Explorer window, without cookies.
  const window = async (route) => { const got = await call('GET', M, route, undefined, { 'User-Agent': 'Mozilla/4.0 (compatible; MSIE 7.0; Windows NT 10.0)' }); return [got.status, (got.text.match(/<h1>([^<]*)/) || [])[1]]; };
  check('the PC client\'s Robux page', await window('/Upgrades/Robux.aspx'), [200, 'Buying Robux isn&#39;t allowed']);
  check('and its Builders Club page', await window('/Upgrades/BuildersClubMemberships.aspx'), [200, 'Builders Club isn&#39;t for sale here']);
  cookie = saved;

  // The editor waits for everything before it saves.
  check('the editor waits', (await call('GET', 'clientsettings.api.example.com', '/Setting/QuietGet/AndroidAppSettings/?apiKey=x')).json.FFlagAvatarEditorWaitsForInitialLoad, true);

  // What it wears, in numbers its engine can hold.
  const own = Object.fromEntries(Object.keys(ITEMS).map((asset) => [asset, '2026-12-01T00:00:00Z']));
  fs.writeFileSync(data('ownership.json'), JSON.stringify({ [id]: Object.assign({ _starter: '2026-12-01T00:00:00Z' }, own) }));
  const saveColors = await call('POST', 'www.example.com', '/api/launcher/avatar', { avatarType: 'R6', bodyColors: COLORS, assets: WORN.map((asset) => ({ id: asset })) }, auth);
  check('an avatar with big IDs', saveColors.status, 200);
  const worn = (await call('GET', 'avatar.m.example.com', '/v1/avatar')).json.assets;
  check('worn items fit', worn.every((asset) => Number.isInteger(asset.id) && asset.id > 0 && asset.id < LIMIT), true);
  check('no two alike', new Set(worn.map((asset) => asset.id)).size, WORN.length);
  check('small IDs stay', worn.filter((asset) => WORN.includes(String(asset.id))).length, 3);
  const shortOf = Object.fromEntries(worn.map((asset) => [asset.name, asset.id]));
  const again = (await call('GET', 'avatar.m.example.com', '/v1/avatar')).json.assets;
  check('the same numbers every time', again, worn);
  check('the same in the inventory', (await call('GET', 'inventory.m.example.com', `/v1/users/${id}/inventory/Shirt?pageNumber=1&itemsPerPage=24`)).json.data, [shortOf['Big Shirt']]);

  // What the app asks about them.
  const info = (await call('GET', 'api.example.com', `/marketplace/productinfo?assetId=${shortOf['Big Shirt']}`)).json;
  check('a stand-in\'s info', [info.AssetId, info.Name, info.AssetTypeId], [shortOf['Big Shirt'], 'Big Shirt', 11]);
  const load = async (asset) => {
    let got = await call('GET', M, `/Asset/?id=${asset}&serverplaceid=0&clientinsert=0`);
    if (got.status === 302) got = await call('GET', M, got.headers.location);
    return [got.status, (/<string name="Name">([^<]*)/.exec(got.text) || [])[1]];
  };
  check('a stand-in\'s file', await load(shortOf['Big Pants']), [200, 'Big Pants']);
  check('an old item\'s file', await load(151784320), [200, 'Hat']);
  check('a body part in readable form', /^BODYPART/.test((await call('GET', M, '/Asset/?id=139607770&serverplaceid=0&clientinsert=0')).headers['x-legacy-asset-cache']), true);
  check('a stand-in\'s item page', /Big Tail/.test((await call('GET', 'www.m.example.com', `/catalog/${shortOf['Big Tail']}`)).text), true);

  // Saving turns them back.
  const kept = worn.filter((asset) => asset.name !== 'Hat').map((asset) => asset.id);
  check('a save', (await call('POST', 'avatar.m.example.com', '/v1/avatar/set-wearing-assets', { assetIds: kept })).status, 200);
  check('saved with the real IDs', read('avatars.json')[id].assets.map((asset) => asset.id).sort(), WORN.filter((asset) => asset !== '151784320').sort());

  // An outfit.
  await call('POST', 'www.example.com', '/api/launcher/outfits', { name: 'Suit' }, auth);
  const outfit = (await call('GET', 'avatar.m.example.com', `/v1/users/${id}/outfits?page=1&itemsPerPage=24`)).json.data[0];
  const parts = (await call('GET', 'avatar.m.example.com', `/v1/outfits/${outfit.id}/details`)).json.assets.map((asset) => asset.id);
  check('an outfit\'s items', parts.slice().sort(), kept.slice().sort());

  check('kept in a file', Object.keys(read('mobile-ids.json')).sort(), ['11532668468', '4820906183', '6902643366']);
}

(async () => {
  const server = spawn(process.execPath, [path.join(NODE, 'server.js')], {
    env: Object.assign({}, process.env, { RBX2017_ROOT: root, LEGACY_WEB_PORT: String(PORT), LEGACY_WEB_HTTPS_PORT: '0', LEGACY_WEB_HOSTS: '127.0.0.1' }), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  server.stdout.on('data', (chunk) => { output += chunk; });
  server.stderr.on('data', (chunk) => { output += chunk; });
  try {
    for (let i = 0; ; i++) {
      try { await call('GET', 'www.example.com', '/api/launcher/games'); break; } catch (error) { if (i > 80) throw new Error(`the server did not start:\n${output}`); await new Promise((r) => setTimeout(r, 100)); }
    }
    await run();
  } finally {
    server.kill();
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log(`${passed} passed${failed ? `, ${failed} failed` : ''}`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
