'use strict';

// Tests of what Studio asks this server for besides opening and publishing
// places (Webserver/node/lib/studioassets.js, toolbox.js, studio.js): its
// uploads, the save page, the Game Explorer's names and products, the
// Toolbox's own things and "Insert a File...". A real server on a port of its
// own and in a folder of its own; nothing is asked from Roblox.
//   node tools/studio-tests.js [--api-dumps <dir with api2017.txt>] [--checker <program>]
// --checker also tests what the "Radon Only" settings say about scripts; it is
// built with: python tools/studio-addon/build.py --checker <program>

const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const NODE = path.join(__dirname, '..', 'Webserver', 'node');
const PORT = Number(process.env.TEST_PORT) || 18438;

// As much of the engine's API as the models below use; the real one with --api-dumps.
const API = ['Class Instance', '\tProperty string Instance.Name', '\tProperty bool Instance.Archivable', 'Class Part : Instance', 'Class LuaSourceContainer : Instance',
  'Class Script : LuaSourceContainer', '\tProperty ProtectedString Script.Source', ''].join('\n');
const dumps = process.argv.indexOf('--api-dumps');
if (dumps > 0) process.env.RBX_API_DUMPS = path.resolve(process.argv[dumps + 1]);

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-studio-'));
for (const dir of ['config', 'cache', 'cache/assets', 'Webserver/node/data', 'Webserver/www/game', 'Server/content/places']) fs.mkdirSync(path.join(root, dir), { recursive: true });
fs.writeFileSync(path.join(root, 'Server', 'apidump.txt'), API);
// Studio only runs scripts the server signed.
fs.writeFileSync(path.join(root, 'Server', 'rbxsig_private.pem'), crypto.generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ type: 'pkcs1', format: 'pem' }));
process.env.RBX2017_ROOT = root;
process.env.RBX_CATALOG_CRAWL = '0';
const KEY = 'c'.repeat(64);
fs.writeFileSync(path.join(root, 'config', 'host-key.txt'), KEY);
const lib = (name) => require(path.join(NODE, 'lib', `${name}.js`));
const pictures = lib('pictures');
const rbxbinary = lib('rbxbinary');

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}
const matches = (name, got, rule) => { if (rule.test(String(got))) passed += 1; else { failed += 1; console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${rule}`); } };

// --- files ------------------------------------------------------------------------------------

function picture(width, height, seed = 1) {
  const bytes = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) bytes.writeUInt32LE((0xff000000 | (Math.floor(i / 40) * 2654435 * seed + seed) % 0xffffff) >>> 0, i * 4);
  return pictures.encode({ width, height, data: bytes });
}
const model = (inside) => Buffer.from(`<roblox xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" version="4">${inside}</roblox>`);
const part = (name, inside = '') => `<Item class="Part" referent="R${name}"><Properties><string name="Name">${name}</string></Properties>${inside}</Item>`;
const script = (source) => `<Item class="Script" referent="RS"><Properties><string name="Name">Main</string><ProtectedString name="Source"><![CDATA[${source}]]></ProtectedString></Properties></Item>`;
const solid = '<Item class="PartOperationAsset" referent="RU"><Properties><string name="Name">U</string></Properties></Item>';
const moves = '<Item class="KeyframeSequence" referent="RK"><Properties><string name="Name">Wave</string></Properties><Item class="Keyframe" referent="RF"><Properties><float name="Time">0</float></Properties></Item></Item>';
const mesh = Buffer.from('version 1.00\n1\n' + '[0,0,0][0,1,0][0,0,0][1,0,0][0,1,0][1,0,0][0,1,1][0,1,0][0,1,0]\n');
// What Studio sends when nothing is selected: a header, no classes, no instances.
const nothing = Buffer.concat([Buffer.from('<roblox!\x89\xff\x0d\x0a\x1a\x0a', 'latin1'), Buffer.alloc(18)]);

// --- the server --------------------------------------------------------------------------------

const tokens = {};
// Asked as Studio asks: by its cookie, through the launcher's proxy.
function call(who, method, route, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const bytes = body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    const req = http.request({
      host: '127.0.0.1', port: PORT, method, path: route,
      headers: Object.assign({ Host: 'localhost.', 'X-Forwarded-Host': 'localhost.' }, who ? { Cookie: `.ROBLOSECURITY=${tokens[who].token}` } : {},
        bytes ? { 'Content-Length': bytes.length, 'Content-Type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json' } : {}, headers),
    }, (res) => {
      const parts = [];
      res.on('data', (chunk) => parts.push(chunk));
      res.on('end', () => {
        const got = { status: res.statusCode, headers: res.headers, bytes: Buffer.concat(parts) };
        got.text = got.bytes.toString('utf8');
        try { got.json = JSON.parse(got.text); } catch (error) { got.json = null; }
        resolve(got);
      });
    });
    req.on('error', reject);
    req.end(bytes || undefined);
  });
}
const get = (who, route, headers) => call(who, 'GET', route, undefined, headers);
const post = (who, route, body, headers) => call(who, 'POST', route, body === undefined ? Buffer.alloc(0) : body, headers);
const manage = (route, body) => post(null, route, body, { 'X-Host-Key': KEY });
const save = (who, query, bytes) => post(who, `/studio/upload?${query}`, bytes);

async function saving() {
  check('signed out', [(await save(null, 'type=model&name=X', model(part('A')))).text, (await get(null, '/studio/api/assets?type=model')).status], ['Log in to Studio first.', 401]);
  const made = await save('Ann', 'type=model&assetid=&name=Oak%20Tree&description=A%20tree&share=0', zlib.gzipSync(model(part('Trunk'))));
  check('a model, packed as Studio does', [made.status, made.text], [200, '2130000000']);
  const list = async (who, type = 'model') => (await get(who, `/studio/api/assets?type=${type}`)).json;
  const own = await list('Ann');
  check('listed for its maker', [own.items.map((item) => [item.id, item.name, item.description, item.version]), own.shares, own.waits], [[['2130000000', 'Oak Tree', 'A tree', 1]], true, true]);
  check('and nobody else', (await list('Bengt')).items, []);
  check('over it', [(await save('Ann', 'type=model&assetid=2130000000', model(part('Leaves')))).text, (await list('Ann')).items[0].version], ['2130000000', 2]);
  matches('the new one is served', (await get('Ann', '/asset/?id=2130000000')).text, /Leaves/);
  check('not over somebody else\u2019s', (await save('Bengt', 'type=model&assetid=2130000000', model(part('Mine')))).text === '2130000000', false);
  check('not over another type', (await save('Ann', 'type=lua&assetid=2130000000', model(script('x = 1')))).text, 'That is not one of yours.');
  check('a private model is its maker\u2019s', [(await get('Bengt', '/asset/?id=2130000000')).status, (await get(null, '/asset/?id=2130000000')).status], [404, 404]);
  check('nothing selected', (await save('Ann', 'type=model&name=Nothing', nothing)).text, 'Select something in Studio first.');
  check('no such kind', [(await save('Ann', 'type=place&name=X', model(part('A')))).text, (await save('Ann', 'type=constructor&name=X', model(part('A')))).text], ['This can\u2019t be saved here.', 'This can\u2019t be saved here.']);
  matches('not a model at all', (await save('Ann', 'type=model&name=X', Buffer.from('hello'))).text, /^[A-Z].*\.$/);
  check('too big says so', (await save('Ann', 'type=lua&name=X', Buffer.alloc(3 * 1024 * 1024, 32))).text.startsWith('This can be up to '), true);
  matches('a packed bomb too', (await save('Ann', 'type=model&name=X', zlib.gzipSync(Buffer.alloc(60 * 1024 * 1024)))).text, /^This can be up to \d+ MB\.$/);

  const plugin = (await save('Ann', 'type=plugin&name=Tools', model(script('print(1)')))).text;
  check('a plugin', [/^\d+$/.test(plugin), (await list('Ann', 'plugin')).shares, (await get('Ann', `/asset/?id=${plugin}`)).status, (await get('Bengt', `/asset/?id=${plugin}`)).status], [true, false, 200, 404]);
  const wave = (await post('Ann', '/ide/publish/uploadnewanimation?assetTypeName=Animation&name=Wave&description=&isGamesAsset=True', model(moves))).text;
  check('an animation, for all games at once', [/^\d+$/.test(wave), (await get(null, `/asset/?id=${wave}`)).status, (await list('Ann', 'animation')).items.map((item) => item.name)], [true, 200, ['Wave']]);

  // Studio's own uploads: here a refusal is a status, with the reason in the text.
  const union = await post('Ann', '/ide/publish/uploadnewasset?assetTypeName=SolidModel&name=SolidModel&description=SolidModel&isPublic=True&genreTypeId=1&allowComments=False', model(solid));
  check('a union of a place being published', [union.status, (await get(null, `/asset/?id=${union.text}`)).status], [200, 200]);
  const shape = await post('Ann', '/ide/publish/UploadNewMesh?name=RenderMesh&description=RenderMesh', mesh);
  check('a mesh', [shape.status, (await get(null, `/asset/?id=${shape.text}`)).text], [200, mesh.toString()]);
  check('refused', [(await post(null, '/ide/publish/UploadNewMesh?name=RenderMesh', mesh)).status, (await post('Ann', '/ide/publish/uploadnewasset?assetTypeName=Shirt&name=X', picture(585, 559))).status, (await get('Ann', '/ide/publish/uploadnewmesh')).status], [401, 400, 405]);
  const linked = (await post('Ann', '/Data/Upload.ashx?type=Lua&name=Scripts/Greeter&description=&json=1', Buffer.from('print("hi")'))).json;
  check('a linked script', linked && [linked.Success, (await get('Ann', `/asset/?id=${linked.AssetId}`)).text], [true, 'print("hi")']);

  const pages = ['/UI/Save.aspx?type=Model', '/studio/plugins/publish', '/studio/animations/publish', '/studio/plugins/manage', '/studio/animations/import', '/universes/configure?id=1', '/build/upload?AssetTypeId=21&TargetPlaceId=1'];
  check('the pages', await Promise.all(pages.map(async (route) => { const got = await get(null, route); return [got.status, /<!doctype html>/i.test(got.text), /=>|`|\b(?:let|const) /.test(got.text.replace(/^\s*\/\/.*$/gm, ''))]; })), pages.map(() => [200, true, false])); // ES5 for its old web view
  return { wave };
}

async function gameExplorer() {
  const place = (await post('Ann', '/studio/api/publish', { placeId: 0, name: 'Castle', access: 'private' })).json;
  const id = place.placeId;
  const opened = (await post('Ann', '/studio/api/open', { placeId: Number(id) })).json;
  const edit = (await get('Ann', opened.script.replace(/^https?:\/\/[^/]+/, ''))).text;
  const at = (text) => edit.indexOf(text);
  check('the place has its numbers before it loads', [at('SetPlaceId(') > 0, at('SetPlaceId(') < at('game:Load('), at('SetUniverseId(') < at('game:Load(')], [true, true, true]);

  const added = (await post('Ann', '/data/upload/json?assetTypeId=13&name=Images%2FBanner&description=madeinstudio', picture(64, 64, 3))).json;
  check('a picture', [added.Success, added.AssetId > 0, added.BackingAssetId > 0, added.BackingAssetId !== added.AssetId], [true, true, true, true]);
  matches('refused with a reason', (await post('Ann', '/data/upload/json?assetTypeId=13&name=Images%2FX', Buffer.from('no'))).json.Message, /^[A-Z].*\.$/);
  const names = async (who, universe = id) => (await get(who, `/universes/get-aliases?universeId=${universe}&page=1`)).json.Aliases.map((entry) => [entry.Name, entry.TargetId, entry.Asset.TypeId]);
  const name = (who, what, query, body) => post(who, `/universes/${what}-alias-v2?universeId=${id}${query}`, body).then((got) => got.status);
  const target = added.BackingAssetId;
  check('named', [await name('Ann', 'create', '', { Name: 'Images/Banner', Type: 1, TargetId: target }), await names('Ann')], [200, [['Images/Banner', target, 1]]]);
  check('a name once', await name('Ann', 'create', '', { Name: 'images/banner', Type: 1, TargetId: target }), 400);
  check('bad names and numbers', [await name('Ann', 'create', '', { Name: 'a"b', TargetId: target }), await name('Ann', 'create', '', { Name: '', TargetId: target }), await name('Ann', 'create', '', { Name: 'Images/Y', TargetId: 'x' })], [400, 400, 400]);
  check('not by others', [await name('Bengt', 'create', '', { Name: 'Images/Z', TargetId: target }), await name(null, 'create', '', { Name: 'Images/Z', TargetId: target }), await names('Bengt')], [403, 403, []]);
  check('renamed', [await name('Ann', 'update', '&oldName=Images%2FBanner', { Name: 'Images/Flag', Type: 1, TargetId: target }), await names('Ann')], [200, [['Images/Flag', target, 1]]]);
  const named = await get(null, `/asset/?universeId=${id}&assetName=Images%2FFlag&skipSigningScripts=1`);
  check('by its name', [named.status, named.headers.location, named.headers['cache-control']], [302, `/asset/?id=${target}`, 'no-store']);
  check('the picture waits for an admin, but not for its maker', [(await get('Ann', named.headers.location)).status, (await get('Bengt', named.headers.location)).status], [200, 404]);

  // A second place of the game shares its names; the Game Explorer lists both.
  const second = (await post('Ann', '/studio/api/publish', { placeId: 0, name: 'Cellar', access: 'private' })).json.placeId;
  check('a subplace', (await manage(`/api/places/${second}`, { parentId: String(id) })).status, 200);
  await new Promise((r) => setTimeout(r, 1100)); // places.universeOf reads the library at most once a second
  const listed = (await get('Ann', `/universes/get-universe-places?universeId=${second}&page=1`)).json;
  check('all places of the game', [listed.RootPlace, listed.Places.map((one) => one.Name)], [Number(id), ['Castle', 'Cellar']]);
  check('others see the one they asked for', (await get('Bengt', `/universes/get-universe-places?universeId=${second}&page=1`)).json.Places.map((one) => one.Name), ['Cellar']);
  check('the same names', await names('Ann', second), [['Images/Flag', target, 1]]);
  check('gone', [await name('Ann', 'delete', '&name=Images%2FFlag', undefined), await names('Ann'), await name('Ann', 'delete', '&name=Images%2FFlag', undefined)], [200, [], 400]);

  // Developer products
  const product = (who, what, body) => post(who, `/developerproducts/${what}?universeId=${id}`, body);
  const products = async (who) => (await get(who, `/developerproducts/list?universeId=${id}&page=1`)).json.DeveloperProducts.map((item) => [item.Name, item.PriceInRobux]);
  const coins = (await product('Ann', 'add', { Name: '100 Coins', PriceInRobux: '25', Description: 'Shiny' })).json;
  check('a product', [coins.Name, coins.PriceInRobux, await products('Ann')], ['100 Coins', 25, [['100 Coins', 25]]]);
  check('changed', [(await product('Ann', 'update', { ProductId: String(coins.ProductId), Name: '200 Coins', PriceInRobux: '40', Description: '' })).status, await products('Ann')], [200, [['200 Coins', 40]]]);
  check('not by others', [(await product('Bengt', 'add', { Name: 'Free', PriceInRobux: '1' })).status, (await product('Bengt', 'update', { ProductId: String(coins.ProductId), Name: 'Mine', PriceInRobux: '1' })).status, await products('Bengt')], [403, 403, []]);
  check('no price', (await product('Ann', 'add', { Name: 'X', PriceInRobux: 'lots' })).status, 400);
  check('no such product', (await product('Ann', 'update', { ProductId: '1', Name: 'X', PriceInRobux: '5' })).status, 404);

  check('Studio leaves out the flag Team Create fails on', (await get(null, '/Setting/QuietGet/StudioAppSettings/')).json, { FFlagDebugLocalRccServerConnection: false });
}

async function theToolbox({ wave }) {
  const page = async (who, category) => (await get(who, `/ide/clienttoolbox.aspx?category=${category}`)).text;
  const mine = await page('Ann', 'my-models');
  matches('own models', mine, /draggable="true" title="Oak Tree" data-id="2130000000" data-kind="model"/);
  matches('and a file from the PC', mine, /Insert a File\.\.\./);
  check('not somebody else\u2019s', /Oak Tree/.test(await page('Bengt', 'my-models')), false);
  matches('our logo in the corner', mine, /data-id="2130000000"[^>]*><img[^>]*><i class="mark"/);
  const radon = await page('Bengt', 'radon-models');
  matches('a list for what is made on Radon', radon, /<option value="radon-models" selected>Radon Models<\/option>/);
  check('only what is shared is in it', [/Oak Tree/.test(radon), /Nobody has shared any yet\./.test(radon)], [false, true]);
  matches('a decal needs a part', await page('Ann', 'my-decals'), /title="Banner" data-id="\d+" data-kind="model" data-decal="1"/);
  matches('scripts', await page('Ann', 'my-scripts'), /title="Greeter" data-id="(\d+)" data-kind="script"/);
  const greeter = (/title="Greeter" data-id="(\d+)"/.exec(await page('Ann', 'my-scripts')) || [])[1];
  matches('come as a Script', (await get('Ann', `/asset/?id=${greeter}&toolbox=script`)).text, /class="Script"[\s\S]*print\("hi"\)/);
  matches('animations come as an Animation', (await get('Ann', `/asset/?id=${wave}&toolbox=animation`)).text, new RegExp(`class="Animation"[\\s\\S]*${wave}`));
  const tree = await get('Ann', '/asset/?id=2130000000&toolbox=model');
  check('a model comes as it was saved', [tree.status, tree.text === model(part('Leaves')).toString(), (await get('Bengt', '/asset/?id=2130000000&toolbox=model')).status], [200, true, 404]);

  // Insert a File...
  const send = (who, bytes) => post(who, '/ide/toolbox/file', bytes);
  const sent = await send('Ann', model(part('Lamp', script('local n = 0 n += 1 print(n)'))));
  matches('sent', sent.json.key, /^[0-9a-f]{32}$/);
  const back = (who, key) => get(who, `/asset/?id=1&toolbox=file&key=${key}`);
  const lamp = await back('Ann', sent.json.key);
  check('comes back for 2017', [lamp.status, rbxbinary.isBinary(lamp.bytes)], [200, true]);
  const xml = String(rbxbinary.placeXml(lamp.bytes).xml);
  check('its script too', [/Lamp/.test(xml), /n \+= 1/.test(xml)], [true, false]);
  check('for that account only', [(await back('Bengt', sent.json.key)).status, (await back(null, sent.json.key)).status, (await back('Ann', 'f'.repeat(32))).status], [404, 404, 404]);
  check('signed out', (await send(null, model(part('A')))).status, 401);
  const bad = await send('Ann', Buffer.from('not a model'));
  check('not a model', [bad.status, /^[A-Z].*\.$/.test(bad.json.error)], [422, true]);

  // Tiles without a picture of their own get a drawing.
  const shown = async (who, id) => { const got = await get(who, `/asset-thumbnail/image?assetId=${id}&width=110&height=110`); return [got.status, got.headers['content-type']]; };
  check('a drawn tile', [await shown('Ann', '2130000000'), await shown(null, wave), (await shown('Bengt', '2130000000'))[0]], [[200, 'image/png'], [200, 'image/png'], 404]);
}

// Studio on the server's public name: no launcher proxy in between, the VPS
// passes the request on (here: a header that says so).
const PUBLIC = path.join(root, 'public.js');
fs.writeFileSync(PUBLIC, `const publicnet = require(${JSON.stringify(path.join(NODE, 'lib', 'publicnet.js'))});
const { requestInfo } = publicnet;
publicnet.requestInfo = (req) => (req.headers['x-test-public'] ? { remote: '203.0.113.9', publicHost: req.headers['x-test-public'] } : requestInfo(req));
publicnet.ipv4Of = async (name) => (name === 'm.example.com' ? '198.51.100.7' : null);\n`);

async function publicName() {
  const direct = (route) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path: route, headers: { Host: 'm.example.com', 'X-Test-Public': 'm.example.com', 'X-Forwarded-Proto': 'https', Cookie: `.ROBLOSECURITY=${tokens.Ann.token}` } }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch (error) { /* not JSON */ } resolve({ status: res.statusCode, text, json }); });
    }).on('error', reject);
  });
  check('a head through the proxy', (await get('Ann', '/thumbnail/avatar-headshot?userid=5')).json,
    { Url: 'http://localhost./headshot-thumbnail/image?userId=5&width=150&height=150&format=png', Final: true, RetryUrl: '' });
  check('a head on the public name', (await direct('//thumbnail/avatar-headshot?userid=5')).json.Url, 'https://m.example.com/headshot-thumbnail/image?userId=5&width=150&height=150&format=png');
  check('a head of nobody', (await get('Ann', '/thumbnail/avatar-headshot')).status, 400);
  matches('signing in on the public name', (await direct('//login/RequestAuth.ashx')).text, /^https:\/\/m\.example\.com\/Login\/Negotiate\.ashx\?suggest=/i);
  check('the start page on both', [(await get(null, '/ide/welcome')).status, (await direct('//ide/welcome')).status], [200, 200]);

  // Team Create: the game's engine wants an address, not a name.
  const id = (await get('Ann', '/studio/api/games?scope=all')).json.games[0].placeId;
  check('Team Create on', (await post('Ann', `/universes/${id}/enablecloudedit`)).status, 200);
  fs.writeFileSync(path.join(root, 'Webserver', 'node', 'data', 'runner-status.json'), JSON.stringify({
    updatedAt: new Date().toISOString(), pid: process.pid, games: {}, cloudEdit: { [id]: { state: 'running', gamePort: 53659, address: '10.0.0.1:53659', startedAt: new Date().toISOString() } },
  }));
  const asked = await direct(`/Game/PlaceLauncher.ashx?request=CloudEdit&placeId=${id}`);
  check('Team Create from elsewhere', asked.json && asked.json.settings && [asked.json.status, asked.json.settings.MachineAddress, asked.json.settings.ServerPort, asked.json.settings.BaseUrl], [2, '198.51.100.7', 53659, 'https://m.example.com/']);
  const local = (await get('Ann', `/Game/PlaceLauncher.ashx?request=CloudEdit&placeId=${id}`)).json;
  check('Team Create on this PC', local && local.settings && local.settings.MachineAddress, '127.0.0.1');
}

// --- the "Radon Only" settings (tools/studio-addon) ---------------------------------------------

const ADDON_API = `Class Instance
	Property string Instance.Name
	Property Object Instance.Parent
	Function Instance Instance:Clone()
	Function Instance Instance:FindFirstChild(string name, bool recursive = false)
	Function Objects Instance:GetChildren()
	Function Objects Instance:children() [deprecated]
	YieldFunction Instance Instance:WaitForChild(string childName, double timeOut)
	Event Instance.Changed(Property property)
Class ServiceProvider : Instance
	Function Object ServiceProvider:GetService(string className)
Class DataModel : ServiceProvider [notCreatable]
	Property Object DataModel.Workspace [readonly]
Class Folder : Instance
Class Model : Instance
Class Workspace : Model [notCreatable]
Class BasePart : Instance [notCreatable]
	Property bool BasePart.Anchored
	Property Enum.Material BasePart.Material
	Property float BasePart.Transparency
	Event BasePart.Touched(Instance otherPart)
Class Part : BasePart
Class ClickDetector : Instance
Class Lighting : Instance [notCreatable]
	Property string Lighting.TimeOfDay
Class Players : Instance [notCreatable]
	Event Players.PlayerAdded(Instance player)
Class Player : Instance [notCreatable]
	Property Object Player.Character
Class ReplicatedStorage : Instance [notCreatable]
Class ServerScriptService : Instance [notCreatable]
Class LuaSourceContainer : Instance [notCreatable]
Class Script : LuaSourceContainer
Class ModuleScript : LuaSourceContainer
Enum Material
	EnumItem Material.Plastic : 256
	EnumItem Material.Wood : 512
`;
const ADDON_PLACE = ['0 DataModel game', '1 Workspace Workspace', '2 Part Baseplate', '2 Model House', '3 Part Door', '4 ClickDetector ClickDetector', '3 Part Old Wall', '1 Lighting Lighting', '1 Players Players',
  '1 ReplicatedStorage ReplicatedStorage', '2 ModuleScript Config', '1 ServerScriptService ServerScriptService', '2 Script Main'].join('\n');

async function scripts(program) {
  fs.writeFileSync(path.join(root, 'addon-api.txt'), ADDON_API);
  const child = spawn(program, [path.join(root, 'addon-api.txt')], { windowsHide: true });
  const waiting = [];
  let text = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    text += chunk;
    for (let end; (end = text.startsWith('.\n') ? 0 : text.indexOf('\n.\n') + 1) > 0 || text.startsWith('.\n');) {
      const got = text.slice(0, end);
      text = text.slice(end + 2);
      waiting.shift().resolve(got.split('\n').filter(Boolean));
    }
  });
  const gone = (error) => { for (const one of waiting.splice(0)) one.reject(error); };
  child.on('error', gone);
  child.on('exit', (code) => gone(new Error(`the checker ended with ${code}`)));
  const tell = (command, body, rest = '') => { const bytes = Buffer.from(body); child.stdin.write(`${command} ${bytes.length}${rest && ` ${rest}`}\n`); child.stdin.write(bytes); };
  const ask = (command, body) => new Promise((resolve, reject) => { waiting.push({ resolve, reject }); tell(command, body); });
  tell('place', ADDON_PLACE);
  tell('source', 'local Config = {}\nConfig.Speed = 16\nfunction Config.Double(x)\n\treturn x * 2\nend\nreturn Config\n', 'ReplicatedStorage/Config');
  child.stdin.write('self ServerScriptService/Main\n');

  // Completion: the names, in order; | is the cursor.
  const offered = async (source, command = 'complete') => (await ask(command, source.replace('|', '\u00a6'))).map((line) => line.split('\t')[0].replace(/^\w+ /, ''));
  const starts = async (name, source, want) => check(name, (await offered(source)).slice(0, want.length), want);
  await starts('children first', 'workspace.House.|', ['Door', 'Old Wall', 'Name', 'Parent']);
  check('a name with a gap in it', (await ask('complete', 'workspace.House.\u00a6'))[1].split('\t')[1], '["Old Wall"]');
  const part = await offered('local door = workspace.House.Door\ndoor.|');
  check('what a part has', [part[0], part.includes('Transparency'), part.includes('Touched'), part.includes('WaitForChild')], ['ClickDetector', true, true, false]);
  check('and can do', (await offered('local door = workspace.House.Door\ndoor:|')).slice(0, 2), ['FindFirstChild', 'WaitForChild']);
  await starts('part of a name', 'local p = Instance.new("Part")\np.Tr|', ['Transparency']);
  await starts('services', 'local L = game:GetService("Li|', ['Lighting']);
  await starts('after WaitForChild', 'workspace:WaitForChild("|', ['Baseplate', 'House']);
  await starts('enum values', 'local p = Instance.new("Part")\np.Material = |', ['Enum.Material.Plastic', 'Enum.Material.Wood']);
  check('a ModuleScript', (await offered('local C = require(game.ReplicatedStorage.Config)\nC.|')).sort(), ['Double', 'Speed']);
  await starts('own variables and functions', 'local coins = 0\nlocal function count() end\nco|', ['coins', 'count']);
  await starts('the player of an event', 'game:GetService("Players").PlayerAdded:Connect(function(player)\n player.Ch|\nend)', ['Character']);
  await starts('newer things', 'task.w|', ['wait']);
  check('not in a comment, a text or a new name', [await offered('-- wor|'), await offered('print("wor|'), await offered('local wor|')], [[], [], []]);
  await starts('in the command bar', 'workspace.House.D|', ['Door']);
  check('what a function takes', await ask('hint', 'workspace.House:WaitForChild("Door", \u00a6)'), ['WaitForChild(name, timeout)', 'timeout']);

  // The checks: "LINE kind text".
  const said = async (source) => (await ask('lint', source)).map((line) => line.replace(/^(\d+) \d+-\d+ /, '$1 '));
  check('nothing about good Lua', await said('local function open(door)\n\tdoor.Transparency = 0.5\nend\nopen(workspace.House.Door)\n'), []);
  check('nothing about good Luau', await said('--!luau\ntype Coin = { part: Part, value: number }\nlocal coins: { Coin } = {}\nlocal total = 0\nfor _, coin in coins do\n\tif coin.value == 0 then continue end\n\ttotal += coin.value\nend\nprint(`{#coins} coins, {total} in all`)\n'), []);
  matches('Luau in a Lua 5.1 script', await said('--!lua51\nlocal n = 0\nn += 1\nprint(n)\n'), /^3 error /);
  matches('an error has its line, in Luau too', await said('--!luau\nlocal n: number = 1\nif n > 0 then\n\tprint(n\nend\n'), /^5 error .*'\('/);
  matches('something after return', await said('local function f()\n\treturn 1\n\tprint(2)\nend\nf()\n'), /^3 error /);
  matches('a name that is nowhere', await said('prnt("a")\n'), /^1 unknown .*'prnt'.*'print'/);
  matches('never used', await said('local unused = 1\n'), /^1 unused .*'unused'/);
  matches('hides another', await said('local a = 1\nlocal function f(a)\n\tlocal a = a + 1\n\treturn a\nend\nf(a)\n'), /^3 hidden .*'a'/);
  matches('a misspelt property', await said('workspace.House.Door.Tranparency = 1\n'), /^1 member .*'Tranparency'.*'Transparency'/);
  matches('a misspelt function', await said('workspace:FindFirstChlid("House")\n'), /^1 member .*'FindFirstChild'/);
  matches('an outdated one', await said('print(workspace:children())\n'), /^1 old .*'GetChildren'/);
  check('a child may have any name', await said('print(workspace.House.Whatever)\n'), []);
  check('colors', await ask('color', 'local a = "x" -- hi'), ['0-5k 8-9o 10-13s 14-19c ']);
  // Whatever is written, half or whole, it ends and says something sensible.
  const whole = 'local t = { [1] = "a", b = function(...) return ... end }\nfor i = 1, #t do if t[i] then print(t[i] .. `x{i}`) else break end end\nrepeat local x = t.b() until x == nil';
  for (let i = 0; i <= whole.length; i += 1) { await ask('lint', whole.slice(0, i)); await ask('complete', `${whole.slice(0, i)}\u00a6`); }
  check('every half of a script', await said(whole), []);
  child.stdin.end();
}

(async () => {
  const names = require('./studio-addon/names');
  check('names-newer.txt is up to date', fs.readFileSync(names.FILE, 'utf8') === names.text(), true);
  const addon = fs.readFileSync(path.join(__dirname, 'studio-addon', 'radonstudio.dll'));
  check('the add-on is not the one for tests', addon.includes('RADON_TEST_DIR'), false);
  const program = process.argv.indexOf('--checker');
  if (program > 0) await scripts(path.resolve(process.argv[program + 1]));

  const child = spawn(process.execPath, ['-r', PUBLIC, path.join(NODE, 'server.js')], {
    env: Object.assign({}, process.env, { LEGACY_WEB_PORT: String(PORT), LEGACY_WEB_HTTPS_PORT: '0', LEGACY_WEB_HOSTS: '127.0.0.1' }), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  try {
    for (let i = 0; ; i++) {
      try { await get(null, '/api/launcher/games'); break; } catch (error) { if (i > 80) throw new Error(`the server did not start:\n${output}`); await new Promise((r) => setTimeout(r, 100)); }
    }
    for (const name of ['Boss', 'Ann', 'Bengt']) { // the first account is an admin's
      tokens[name] = { token: (await post(null, '/api/launcher/login', { name, password: `${name}-test-password`, mode: 'signup' })).json.token };
    }
    const made = await saving();
    await gameExplorer();
    await theToolbox(made);
    await publicName();
  } finally {
    child.kill();
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log(`${passed} passed${failed ? `, ${failed} failed` : ''}`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
