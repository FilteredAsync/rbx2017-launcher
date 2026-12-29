'use strict';

// Tests of what players make (Webserver/node/lib/userassets.js) and what is
// around it: the Library, the catalog, buying and being paid, avatars, the
// files games get, and /manage's calls. First the modules by themselves with a
// clock that can be moved, then a real server on a port of its own, and the
// website's functions against it. In folders of their own; nothing is asked
// from Roblox.
//   node tools/userassets-tests.js [--api-dumps <dir with api2017.txt>]

const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const NODE = path.join(__dirname, '..', 'Webserver', 'node');
const PORT = Number(process.env.TEST_PORT) || 18437;
const DAY = 24 * 3600 * 1000;

// As much of the engine's API as the models below use; the real one with --api-dumps.
const API = ['Class Instance', '\tProperty string Instance.Name', '\tProperty bool Instance.Archivable', 'Class Part : Instance', 'Class LuaSourceContainer : Instance',
  'Class Script : LuaSourceContainer', '\tProperty ProtectedString Script.Source', ''].join('\n');
const dumps = process.argv.indexOf('--api-dumps');
if (dumps > 0) process.env.RBX_API_DUMPS = path.resolve(process.argv[dumps + 1]);

function folder(name) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `rbx-${name}-`));
  for (const dir of ['config', 'cache', 'cache/assets', 'Webserver/node/data', 'Webserver/www/game', 'Server/content/places']) fs.mkdirSync(path.join(root, dir), { recursive: true });
  fs.writeFileSync(path.join(root, 'Server', 'apidump.txt'), API);
  return root;
}
const root = folder('userassets');
process.env.RBX2017_ROOT = root;
process.env.RBX_CATALOG_CRAWL = '0';
const data = (name, where = root) => path.join(where, 'Webserver', 'node', 'data', name);
// A game here uses the third number that would be given out.
fs.writeFileSync(path.join(root, 'cache', 'assets', 'id-2130000002.bin'), 'x');

const lib = (name) => require(path.join(NODE, 'lib', `${name}.js`));
const accounts = lib('accounts');
const ads = lib('ads');
const analytics = lib('analytics');
const catalog = lib('catalog');
const catalogsearch = lib('catalogsearch');
const core = lib('core');
const creatorstore = lib('creatorstore');
const marketplace = lib('marketplace');
const avatars = lib('avatarstore');
const outfits = lib('outfits');
const library = lib('library');
const ownership = lib('ownership');
const pictures = lib('pictures');
const robux = lib('robux');
const sounds = lib('sounds');
const store = lib('userassets');
const toolbox = lib('toolbox');

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}
const matches = (name, got, rule) => { if (rule.test(String(got))) passed += 1; else { failed += 1; console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${rule}`); } };

const realFetch = global.fetch;
const realNow = Date.now;
let ahead = 0;
Date.now = () => realNow() + ahead;
const RealDate = Date;
global.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [RealDate.now()])); }
};

// --- files to upload ------------------------------------------------------------------------

function picture(width, height, seed = 1) {
  const bytes = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) bytes.writeUInt32LE((0xff000000 | (Math.floor(i / 40) * 2654435 * seed + seed) % 0xffffff) >>> 0, i * 4);
  return pictures.encode({ width, height, data: bytes });
}
const template = (seed) => picture(585, 559, seed);
const frame = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(413, 0x55)]); // 128 kbit/s, 44.1 kHz
const mp3 = (seconds, note = '') => Buffer.concat([Buffer.from(note), ...Array(Math.ceil(seconds * 44100 / 1152)).fill(frame)]);
const id3 = (text) => { const body = Buffer.from(text); return Buffer.concat([Buffer.from('ID3\x03\x00\x00', 'latin1'), Buffer.from([0, 0, 0, body.length]), body]).toString('latin1'); };
const model = (inside) => Buffer.from(`<roblox xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" version="4">${inside}</roblox>`);
const part = (name, inside = '') => `<Item class="Part" referent="R${name}"><Properties><string name="Name">${name}</string></Properties>${inside}</Item>`;
const script = (source) => `<Item class="Script" referent="RS"><Properties><string name="Name">Main</string><ProtectedString name="Source"><![CDATA[${source}]]></ProtectedString></Properties></Item>`;
const solid = '<Item class="PartOperationAsset" referent="RU"><Properties><string name="Name">U</string></Properties></Item>';
const moves = (inside = '') => `<Item class="KeyframeSequence" referent="RK"><Properties><string name="Name">Wave</string></Properties><Item class="Keyframe" referent="RF"><Properties><float name="Time">0</float></Properties>${inside}</Item></Item>`;
// A union as newer Studios save it, without a collision shape, and its mesh: two boxes in an L.
const unionPart = (asset) => `<Item class="UnionOperation" referent="R1"><Properties><string name="Name">L</string><Content name="AssetId"><url>rbxassetid://${asset}</url></Content>`
  + '<Vector3 name="InitialSize"><X>4</X><Y>4</Y><Z>4</Z></Vector3><Vector3 name="size"><X>4</X><Y>4</Y><Z>4</Z></Vector3></Properties></Item>';
function unionMesh() {
  const [points, faces] = [[], []];
  for (const [low, high] of [[[-2, -2, -2], [2, 0, 2]], [[-2, 0, -2], [0, 2, 2]]]) {
    const at = points.length;
    for (let i = 0; i < 8; i++) points.push([0, 1, 2].map((k) => ((i >> k) & 1 ? high[k] : low[k])));
    for (const [a, b, c, d] of [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]]) faces.push(at + a, at + b, at + c, at + a, at + c, at + d);
  }
  const number = (n) => { const out = Buffer.alloc(4); out.writeUInt32LE(n); return out; };
  const text = (value) => Buffer.concat([number(value.length), Buffer.from(value)]);
  const vertices = Buffer.alloc(points.length * 84);
  points.forEach((point, i) => point.forEach((value, k) => vertices.writeFloatLE(value, i * 84 + k * 4)));
  const data = Buffer.concat([Buffer.from('CSGMDL'), number(2), Buffer.alloc(32), number(points.length), number(84), vertices, number(faces.length), ...faces.map(number)]);
  const key = [86, 46, 110, 88, 49, 32, 48, 4, 52, 105, 12, 119, 12, 1, 94, 0, 26, 96, 55, 105, 29, 82, 43, 7, 79, 36, 89, 101, 83, 4, 122];
  for (let i = 0; i < data.length; i++) data[i] ^= key[i % key.length];
  const chunk = (name, body) => Buffer.concat([Buffer.from(name), number(0), number(body.length), number(0), body]);
  return Buffer.concat([Buffer.from('<roblox!'), Buffer.alloc(24),
    chunk('INST', Buffer.concat([number(0), text('PartOperationAsset'), Buffer.from([0]), number(1), number(0)])),
    chunk('PROP', Buffer.concat([number(0), text('MeshData'), Buffer.from([1]), number(data.length), data])), chunk('END\0', Buffer.alloc(0))]);
}
const mesh = Buffer.from('version 1.00\n1\n' + '[0,0,0][0,1,0][0,0,0][1,0,0][0,1,0][1,0,0][0,1,1][0,1,0][0,1,0]\n');

const person = (name) => { accounts.login(name, 'a-test-password', '127.0.0.1', 'signup'); return accounts.byName(name).userId; };
const shirt = (by, seed, extra = {}, how = {}) => store.create(by, Object.assign({ type: 11, name: `Shirt ${seed}`, bytes: template(seed) }, extra), how);
const text = (found) => (found ? fs.readFileSync(found.file).toString('utf8') : null);

async function modules() {
  const [ann, bengt, cleo] = [person('Ann'), person('Bengt'), person('Cleo')];
  const as = (userId) => ({ userId });

  // --- numbers and rights
  const made = await shirt(ann, 1);
  check('a shirt is made', [made.error, made.item.id, made.item.type, made.item.status], [undefined, '2130000000', 11, 'pending']);
  const id = made.item.id;
  check('its picture is an item of its own', [made.item.image, store.get(made.item.image).type, store.get(made.item.image).of], ['2130000001', 1, id]);
  const second = await shirt(ann, 2);
  check('a number a game here uses is skipped', second.item.id, '2130000003');
  check('others get nothing while it waits', [store.file(id), store.file(id, as(bengt)), store.thumbnail(id, as(bengt)), store.file(made.item.image, as(bengt))], [null, null, null, null]);
  check('its maker gets it', [store.file(id, as(ann)).open, Boolean(store.thumbnail(id, as(ann))), Boolean(store.file(made.item.image, as(ann)))], [false, true, true]);
  check('and games of the maker', [Boolean(store.file(id, { userId: 0, owners: [ann] })), store.file(id, { userId: 0, owners: [bengt] })], [true, null]);
  matches('the item names its picture', text(store.file(id, as(ann))), /<Item class="Shirt"[\s\S]*ShirtTemplate"><url>http:\/\/www\.roblox\.com\/asset\/\?id=2130000001</);
  check('it is worn at once by its maker', [ownership.owns(ann, id), ownership.owns(bengt, id)], [true, false]);
  check('not in the catalog yet', store.forSale(new Set([11])), []);
  check('not for sale before it is approved', store.change(id, ann, { price: 20, forSale: true }).status, 400);
  check('numbers that are not ours', ['2130000099', '213000000', '02130000000', '2130000000abc', '../2130000000', '__proto__', '', null, 1.5].map((one) => store.known(one)), Array(9).fill(false));
  check('a stranger changes nothing', [store.change(id, bengt, { name: 'Mine' }).status, store.remove(id, bengt).status, (await store.replace(id, bengt, model(''))).status], [404, 404, 404]);
  check('the picture is not an item one can change', [store.change(made.item.image, ann, { name: 'x' }).status, store.remove(made.item.image, ann).status, store.review(made.item.image, true).status, store.takeDown(made.item.image, 'x').status], [404, 404, 404, 404]);

  // --- what is refused
  const refused = async (name, body, rule, how) => matches(name, (await store.create(bengt, body, how)).error, rule);
  await refused('not a template', { type: 11, name: 'x', bytes: picture(100, 100) }, /585 x 559/);
  await refused('no picture', { type: 13, name: 'x', bytes: Buffer.from('hello there, this is text') }, /PNG or JPG/);
  await refused('no name', { type: 13, name: ' \u200b\u202e ', bytes: picture(20, 20) }, /name/);
  await refused('no file', { type: 13, name: 'x' }, /Choose a file/);
  await refused('an unknown type', { type: 9, name: 'x', bytes: picture(20, 20) }, /can.t be made/);
  await refused('a type by a trick', { type: '__proto__', name: 'x', bytes: picture(20, 20) }, /can.t be made/);
  await refused('a picture alone', { type: 1, name: 'x', bytes: pictures.encode({ width: 4, height: 4, data: Buffer.alloc(64) }) }, /empty/);
  const bomb = Buffer.from(picture(10, 10));
  bomb.writeUInt32BE(30000, 16); bomb.writeUInt32BE(30000, 20);
  await refused('a picture that says it is huge', { type: 13, name: 'x', bytes: bomb }, /30000 x 30000/);
  const segment = (marker, bytes) => Buffer.concat([Buffer.from([255, marker, 0, bytes.length + 2]), bytes]);
  const jpg = (width, height) => Buffer.concat([Buffer.from([255, 0xd8]), segment(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0')), segment(0xc0, Buffer.from([8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0])), segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.alloc(40, 5), Buffer.from([255, 0xd9])]);
  await refused('a JPG that says so', { type: 13, name: 'x', bytes: jpg(30000, 30000) }, /30000 x 30000/);
  await refused('too many bytes', { type: 13, name: 'x', bytes: Buffer.alloc(4 * 1024 * 1024 + 1) }, /up to 4 MB/);
  await refused('a sound that is none', { type: 3, name: 'x', bytes: Buffer.alloc(5000, 7) }, /MP3 or OGG/);
  await refused('a sound that is too long', { type: 3, name: 'x', bytes: mp3(500) }, /7 minutes/);
  await refused('a mesh that is none', { type: 4, name: 'x', bytes: Buffer.from('version 9.99\nnothing') }, /mesh file/);
  await refused('a mesh with corners it does not have', { type: 4, name: 'x', bytes: (() => { const b = Buffer.alloc(13 + 12 + 3 * 36 + 12); b.write('version 2.00\n'); b.writeUInt16LE(12, 13); b[15] = 36; b[16] = 12; b.writeUInt32LE(3, 17); b.writeUInt32LE(1, 21); b.writeUInt32LE(99, b.length - 4); return b; })() }, /mesh file/);
  await refused('a model that is none', { type: 10, name: 'x', bytes: Buffer.from('<html>') }, /model file/);
  check('no account', [(await shirt(0, 3)).status, (await shirt(-1, 3)).status, (await shirt(99999, 3)).status], [401, 401, 401]);
  matches('the same picture again', (await shirt(ann, 1)).error, /already uploaded this/);
  matches("somebody else's picture", (await shirt(bengt, 1)).error, /Somebody else/);
  check('nothing was kept of those', fs.readdirSync(data('user-assets')).filter((name) => !/^213000000[0134]/.test(name)), []);

  // --- names
  const renamed = store.change(id, ann, { name: '  Blue\u202e\n  shirt ', description: 'One\r\n\r\n\r\n\r\ntwo\u0000' }).item;
  const rude = store.change(id, ann, { name: 'Bob said f**k this', description: "you love this edick don't you" }).item;
  check('and go through the filter', [rude.name, rude.description], ['Bob said #### this', "you love this ##### don't you"]);
  store.change(id, ann, { name: ' Blue\u202e shirt ', description: 'One\n\n\n\ntwo' });
  check('names and texts are cleaned', [renamed.name, renamed.description], ['Blue shirt', 'One\n\ntwo']);
  check('an empty name is refused', store.change(id, ann, { name: ' ' }).status, 400);
  check('bad words are hidden', store.change(id, ann, { name: 'fuck shirt' }).item.name, '#### shirt');
  store.change(id, ann, { name: 'Blue shirt', description: '' });

  // --- approving
  check('two wait', store.waiting(), 2);
  const words = async (one) => { const { Name, Description, AssetTypeId } = await marketplace.assetInfo(Number(one)); return [Name, Description, AssetTypeId]; };
  check('no words of what waits for whoever asks', [await words(id), await words(made.item.image)], [['Shirt', '', 11], ['Shirt', '', 1]]);
  check('for the game server that dresses its maker', [store.waitingClothes(id).open, text(store.waitingClothes(id)).includes(`id=${made.item.image}`), store.waitingClothes(made.item.image)], [false, true, null]);
  check('turning down needs a reason', store.review(second.item.id, false, ' ').status, 400);
  const down = store.review(second.item.id, false, 'Not a shirt', 1).item;
  check('turned down', [down.status, down.reason, down.reviewedBy, store.file(down.id, as(ann)), ownership.owns(ann, down.id), store.waitingClothes(down.id)], ['rejected', 'Not a shirt', 1, null, false, null]);
  matches('the same picture after that', (await shirt(ann, 2)).error, /turned down before/);
  matches('from somebody else too', (await shirt(cleo, 2)).error, /turned down before/);
  check('an admin still sees what waited', Boolean(store.anyFile(down.id, 'picture')), true);
  avatars.set(ann, { bodyColors: Object.fromEntries(avatars.COLOR_KEYS.map((key) => [key, 1])), assets: [{ id, typeId: 11, name: 'x' }] }, 'edited');
  avatars.saveImage(ann, picture(20, 20));
  const drawn = path.join(data('avatar-images'), `${ann}.png`);
  fs.utimesSync(drawn, new Date(), new Date(Date.now() + 1000));
  const asIs = avatars.imageIsCurrent(ann);
  ahead += 60000;
  store.review(id, true);
  check('its maker is drawn again, now with it', [asIs, avatars.imageIsCurrent(ann)], [true, false]);
  check('approved: for everybody', [store.get(id).status, store.file(id).open, store.thumbnail(id).open, store.file(made.item.image).open, store.waiting()], ['approved', true, true, true, 0]);
  check('approved things are taken down, not turned down', store.review(id, false, 'x').status, 409);

  // --- the shop
  check('prices', [4, 10001, 5.5, '7e1', -5, 'x', {}].map((price) => store.change(id, ann, { price }).status), Array(7).fill(400));
  check('for sale without a price', store.change(id, ann, { forSale: true }).status, 400);
  check('for sale', [store.change(id, ann, { price: 100, forSale: true }).item.forSale, store.forSale(new Set([11])).map((item) => [item.id, item.price, item.creator])], [true, [[id, 100, 'Ann']]]);
  const info = await catalog.itemInfo(id);
  check('its item page', [info.name, info.price, info.creator, info.creatorId, info.typeName, info.limited], ['Blue shirt', 100, 'Ann', ann, 'Shirt', false]);
  const search = async (asked) => (await catalogsearch.search(asked, null)).items.map((item) => item.id);
  check('found in the catalog', [await search({ category: 'clothing', era: 'here' }), await search({ category: 'all', keyword: 'blue', era: 'here' }), await search({ category: 'clothing', era: 'here', min: '101' }), await search({ category: 'clothing', era: 'here', sub: 'pants' })], [[id], [id], [], []]);
  const product = await marketplace.assetInfo(Number(id));
  check('in games', [product.Name, product.PriceInRobux, product.IsForSale, product.AssetTypeId, product.Creator.Name, product.ProductId], ['Blue shirt', 100, true, 11, 'Ann', Number(id)]);
  check('its picture is not sold', (await marketplace.assetInfo(Number(made.item.image))).IsForSale, false);

  // --- money
  for (const who of [ann, bengt, cleo]) robux.adjust(who, 1000 - robux.balance(who), 'test');
  check('the price moved', (await catalog.buyAsset(as(bengt), id, 99)).status, 409);
  check('bought', [(await catalog.buyAsset(as(bengt), id, 100)).balance, ownership.owns(bengt, id), store.get(id).sales, store.get(id).revenue], [900, true, 1, 70]);
  check('only once', [(await catalog.buyAsset(as(bengt), id, 100)).already, robux.balance(bengt)], [true, 900]);
  check('bought in a game', [(await marketplace.purchaseAsset(as(cleo), `productId=${id}&purchasePrice=100&locationId=1818`)).status, robux.balance(cleo), store.get(id).sales], ['Bought', 900, 2]);
  check('the maker has it already', [(await catalog.buyAsset(as(ann), id, 100)).already, robux.balance(ann)], [true, 1000]);
  creatorstore.payOut();
  check('nothing is paid at once', robux.balance(ann), 1000);
  const played = (userId, days) => { for (let day = 1; day <= days; day++) {
    const file = data(path.join('analytics', `${new Date(Date.now() - day * DAY).toISOString().slice(0, 10)}.json`));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const kept = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { hours: [], users: {}, games: {} };
    kept.users[userId] = { m: 100 };
    fs.writeFileSync(file, JSON.stringify(kept));
  } };
  ahead += 4 * DAY;
  played(bengt, 3);
  check('time played', [analytics.played(bengt), analytics.played(cleo)], [{ minutes: 300, days: 3 }, { minutes: 0, days: 0 }]);
  const pay = lib('creatorapi')({ sendJson: (ctx, status, answer) => { ctx.answer = answer; }, sendFile() {}, jsonBody: async () => ({}), playersNow: () => new Map() });
  const sales = async () => {
    const ctx = { req: { headers: {} }, queryLower: { range: '90d' } };
    await pay.route(ctx, { userId: ann }, 'creator/revenue', 'GET');
    return [ctx.answer.pending, ctx.answer.nextPayout && ctx.answer.nextPayout.amount, ctx.answer.earned, ctx.answer.transactions.map((sale) => [sale.net, sale.status])];
  };
  check('due, but one of them has not played', await sales(), [140, 70, 140, [[70, 'held'], [70, 'pending']]]);
  creatorstore.payOut();
  check('paid for the buyer who plays here', [robux.balance(ann), creatorstore.pendingOf(ann).length], [1070, 1]);
  check('no payout to wait for', await sales(), [70, null, 140, [[70, 'held'], [70, 'paid']]]);
  ahead += 27 * DAY;
  creatorstore.payOut();
  check('never for one who does not', [robux.balance(ann), creatorstore.pendingOf(ann).length, store.get(id).revenue], [1070, 0, 70]);
  check('but it stays in the list', await sales(), [0, null, 70, [[0, 'dropped'], [70, 'paid']]]);
  const twoGames = person('Emma');
  analytics.minute(['1', '2'].map((placeId) => ({ userId: twoGames, name: 'Emma', guest: false, placeId })));
  check('two games at once are still one minute', analytics.played(twoGames), { minutes: 1, days: 1 });

  // --- taken down
  const third = await shirt(ann, 3, {}, { trusted: true });
  check('an admin\'s goes up at once', third.item.status, 'approved');
  const shop = third.item.id;
  store.change(shop, ann, { price: 50, forSale: true });
  await catalog.buyAsset(as(bengt), shop, 50);
  const look = (userId) => avatars.set(userId, { bodyColors: Object.fromEntries(avatars.COLOR_KEYS.map((key) => [key, 1])), assets: [{ id: shop, typeId: 11, name: 'x' }] }, 'edited');
  look(bengt);
  look(ann);
  outfits.add(bengt, { name: 'Mine', avatar: avatars.get(bengt), image: null });
  for (const end of ['.png', '-head.png', '-head-150.png', '.json', '1.png']) fs.writeFileSync(path.join(data('avatar-images'), `${bengt}${end}`), 'x');
  const before = robux.balance(bengt);
  const ad = ads.create(ann, { title: 'My shirt', size: 'leaderboard', target: { kind: 'item', id: shop }, image: picture(728, 90).toString('base64') }).ad;
  ads.review(ad.id, true, '', 1);
  const runs = () => [Boolean(ads.pick('leaderboard', 'site')), ads.mine(ann)[0].running, ads.run(ann, ad.id, { amount: 10, days: 2 }).error];
  ads.run(ann, ad.id, { amount: 10, days: 2 });
  check('its ad runs', runs(), [true, true, undefined]);
  store.change(shop, ann, { forSale: false });
  check('not while it is off sale', runs(), [false, false, 'That item is not for sale.']);
  store.change(shop, ann, { forSale: true });
  const taken = store.takeDown(shop, 'Copied', 1);
  check('nor when it was taken down', runs(), [false, false, 'That item is not for sale.']);
  check('pictures of who wore it go', fs.readdirSync(data('avatar-images')).sort(), [`${bengt}1.png`]);
  check('taken down', [taken.item.status, taken.item.down !== undefined, taken.refunded, taken.robux, robux.balance(bengt) - before], ['rejected', true, 1, 50, 50]);
  check('gone for everybody', [store.file(shop, as(ann)), store.file(third.item.image), store.thumbnail(shop), ownership.owns(bengt, shop), ownership.owns(ann, shop)], [null, null, null, false, false]);
  check('nobody wears it', [avatars.get(bengt).assets, avatars.get(ann).assets, outfits.list(bengt)[0].assets], [[], [], []]);
  check('something harmless stands in', [store.standIn(third.item.image).type, store.standIn(shop).type, store.standIn(id)], ['image/png', 'text/xml; charset=utf-8', null]);
  check('not sold any more', [(await catalog.buyAsset(as(cleo), shop, 50)).status, (await marketplace.assetInfo(Number(shop))).IsForSale, store.change(shop, ann, { forSale: true }).status], [404, false, 400]);
  check('only once', store.takeDown(shop, 'again').status, 409);
  creatorstore.payOut();
  check('not refunded twice', robux.balance(bengt) - before, 50);
  check('an admin can change their mind', [store.review(shop, true).item.status, store.file(shop).open, ownership.owns(ann, shop), ownership.owns(bengt, shop)], ['approved', true, true, false]);
  store.takeDown(shop, 'Copied after all');
  ahead += 31 * DAY;
  store.prune();
  check('its files go after a month, the number does not', [store.anyFile(shop), store.known(shop), store.get(shop).wiped, store.review(shop, true).status], [null, true, true, 404]);
  check('what was sold long ago is not paid back', [store.takeDown(id, 'Copied').refunded, ownership.owns(bengt, id), ownership.owns(cleo, id)], [0, false, false]);
  check('so they have it again when it is approved after all', [store.review(id, true).item.lost, ownership.owns(bengt, id), ownership.owns(cleo, id)], [undefined, true, true]);

  // --- a disk that is full
  const { writeFileAtomic } = core;
  const fullFor = (name, act) => { core.writeFileAtomic = (file, contents) => (file.endsWith(name) ? false : writeFileAtomic(file, contents)); try { return act(); } catch (error) { return error.message; } finally { core.writeFileAtomic = writeFileAtomic; } };
  const fourth = (await shirt(ann, 4, {}, { trusted: true })).item.id;
  store.change(fourth, ann, { price: 50, forSale: true });
  check('what can\'t be saved is not owned', [fullFor('ownership.json', () => ownership.grant(cleo, fourth)), ownership.owns(cleo, fourth)], ['could not save what players own', false]);
  await catalog.buyAsset(as(bengt), fourth, 50);
  const purse = robux.balance(bengt);
  check('a takedown breaks off', [fullFor('creator-sales.json', () => store.takeDown(fourth, 'Copied')), store.file(fourth), robux.balance(bengt) - purse], ['could not save creator-sales.json', null, 0]);
  store.finishTakeDowns();
  check('and goes on', [robux.balance(bengt) - purse, ownership.owns(bengt, fourth), creatorstore.pendingOf(ann).length, store.takeDown(fourth, 'x').status], [50, false, 0, 409]);

  // --- sounds
  const song = await store.create(cleo, { type: 3, name: 'Song', bytes: mp3(10, id3('Somebody\'s name')), share: true });
  check('a sound', [song.item.ext, Math.round(song.item.seconds), song.item.status, song.item.shared], ['mp3', 10, 'pending', true]);
  check('without the notes in the file', fs.readFileSync(store.file(song.item.id, as(cleo)).file).includes('Somebody'), false);
  check('its first bytes', sounds.read(mp3(2)).type, 'mp3');

  const long = (type) => store.create(cleo, { type, name: 'n'.repeat(120), bytes: type === 13 ? picture(31, 31, 9) : template(901) });
  const [poster, vest] = [(await long(13)).item, (await long(11)).item];
  check('how long a name can be', [poster, vest].map((item) => [item.name.length, store.change(item.id, cleo, { name: 'm'.repeat(120) }).item.name.length]), [[100, 100], [50, 50]]);
  for (const item of [poster, vest]) store.remove(item.id, cleo);

  // --- models: private, shared, a new version, turned down
  const tree = (await store.create(cleo, { type: 10, name: 'Tree', bytes: model(part('Trunk', script('print(1)'))) })).item;
  check('a model is private', [tree.status, tree.scripts, store.file(tree.id), Boolean(store.file(tree.id, as(cleo)))], ['approved', 1, null, true]);
  const inLibrary = async (who) => (await library.search({ category: 'models', by: 'players' }, who)).items.map((item) => item.id);
  check('not in the Library', [await inLibrary(null), (await library.item(tree.id, as(ann))).status, (await library.take(as(ann), tree.id)).status], [[], 404, 404]);
  check('shared: it waits', [store.change(tree.id, cleo, { share: true }).item.status, store.file(tree.id), await inLibrary(null)], ['pending', null, []]);
  store.review(tree.id, true);
  check('approved: in the Library', [await inLibrary(null), store.file(tree.id).open], [[tree.id], true]);
  const page = (await library.item(tree.id, as(ann))).item;
  check('its page', [page.creator, page.scripts, page.own, page.typeName], [{ name: 'Cleo', userId: cleo }, 1, false, 'Model']);
  check('taken', [await library.take(as(ann), tree.id), store.get(tree.id).taken, library.taken(ann, [10]).map((item) => item.name), ownership.owns(ann, tree.id)], [{ ok: true }, 1, ['Tree'], true]);
  await library.take(as(ann), tree.id);
  check('taken twice counts once', store.get(tree.id).taken, 1);
  const first = fs.readFileSync(store.file(tree.id).file);
  const saved = await store.replace(tree.id, cleo, model(part('Trunk', script('print(2)')) + part('Leaf')));
  check('saved again: waits again', [saved.item.version, saved.item.status], [2, 'pending']);
  check('others keep the old one', [fs.readFileSync(store.file(tree.id).file).equals(first), fs.readFileSync(store.file(tree.id, as(cleo)).file).equals(first)], [true, false]);
  store.review(tree.id, false, 'No');
  check('turned down: the old one stays shared', [store.file(tree.id).file.endsWith('-1.rbxm') || store.file(tree.id).file.endsWith('-1.rbxmx'), await inLibrary(null)], [true, [tree.id]]);
  // A model's unions get their collision shape, as when Studio inserts it.
  const asked = [];
  store.setAssetBytes(async (one) => { asked.push(String(one)); return String(one) === '123456' ? unionMesh() : null; });
  const walls = (await store.create(cleo, { type: 10, name: 'Walls', bytes: model(unionPart(123456)) })).item;
  const plain = (await store.create(cleo, { type: 10, name: 'Plain', bytes: model(unionPart(123457)) })).item;
  store.setAssetBytes(async () => null);
  const physics = (one) => lib('rbxbinary').placeXml(fs.readFileSync(store.file(one.id, as(cleo)).file)).xml.includes(Buffer.from('CSGPHS').toString('base64'));
  check('the shape of a union in a model', [asked.sort(), physics(walls), physics(plain)], [['123456', '123457'], true, false]);
  await store.replace(tree.id, cleo, model(part('Leaf')));
  store.review(tree.id, true);
  check('approved: the new one', [store.file(tree.id).file.includes('-3.'), fs.readdirSync(data('user-assets')).filter((name) => name.startsWith(tree.id)).length], [true, 1]);
  check('put back', [await library.untake(as(ann), tree.id), store.get(tree.id).taken, ownership.owns(ann, tree.id)], [{ ok: true }, 0, false]);
  check('private again', [store.change(tree.id, cleo, { share: false }).item.status, store.file(tree.id), await inLibrary(null)], ['approved', null, []]);

  // --- open kinds: never wait, and stay while a place may use them
  const union = (await store.create(cleo, { type: 39, name: 'Union', bytes: model(solid) }, { from: 'studio' })).item;
  check('a union is for everybody at once', [union.status, store.file(union.id).open], ['approved', true]);
  check('the same from Studio again', [(await store.create(cleo, { type: 39, name: 'Union', bytes: model(solid) }, { from: 'studio' })).item.id], [union.id]);
  check('deleting it keeps the file', [store.remove(union.id, cleo), store.file(union.id).open, store.list((item) => item.type === 39 && !item.hidden)], [{ ok: true, kept: true }, true, []]);
  const shape = (await store.create(cleo, { type: 4, name: 'Shape', bytes: mesh })).item;
  check('a mesh', [shape && shape.status, shape && store.file(shape.id).open], ['approved', true]);

  const wave = (await store.create(cleo, { type: 24, name: 'Wave', bytes: model(moves()) }, { from: 'studio' })).item;
  check('an animation', [wave && wave.status, wave && store.file(wave.id).open], ['approved', true]);
  // Nobody looks at these first, so nothing else may ride along.
  const hidden = async (type, inside) => (await store.create(cleo, { type, name: 'x', bytes: model(inside) }, { from: 'studio' })).error;
  check('no models or scripts as one of these', [await hidden(39, part('U')), await hidden(39, solid + script('x')), await hidden(24, moves(script('x'))), await hidden(24, part('A')), await hidden(40, part('M'))],
    ['This is not a union.', 'This is not a union.', 'Save only the animation (its KeyframeSequence) to a file.', 'Save only the animation (its KeyframeSequence) to a file.', 'This is not a mesh part.']);
  const odd = (tag) => hidden(24, `${moves()}${tag}</Item>`);
  check('however it is written', [await odd(`<Item  referent="1" class='Script'>`), await odd('<Item class = "Script" >'), await odd('<Item\nclass="Script">'), await odd('<Item class="&#83;cript">'), await odd('<Item cl="x">')].map((error) => /KeyframeSequence|damaged/.test(error)), Array(5).fill(true));
  const packed = async (inside) => store.create(cleo, { type: 24, name: 'Packed', bytes: lib('rbxbinary').fromXml(model(inside)).bytes }, { from: 'studio' });
  check('nor packed', [(await packed(moves())).item.ext, (await packed(moves(script('x')))).error], ['rbxm', 'Save only the animation (its KeyframeSequence) to a file.']);
  matches('a new version neither', (await store.replace(wave.id, cleo, model(moves(script('x'))))).error, /KeyframeSequence/);

  // --- deleting
  const decal = (await store.create(ann, { type: 13, name: 'Poster', bytes: picture(300, 200, 9), share: true }, { trusted: true })).item;
  check('a decal in the Library', (await library.search({ category: 'decals', by: 'players', search: 'post' }, null)).items.map((item) => item.name), ['Poster']);
  check('deleted: gone, the number stays', [store.remove(decal.id, ann), store.isItem(decal.id), store.known(decal.id), store.known(decal.image), store.file(decal.id), store.standIn(decal.image).type], [{ ok: true, kept: false }, false, true, true, null, 'image/png']);
  const next = (await store.create(ann, { type: 13, name: 'Other', bytes: picture(300, 200, 10) })).item;
  check('its number is not given out again', Number(next.id) > Number(decal.image), true);
  const sold = (await shirt(ann, 11, {}, { trusted: true })).item;
  store.change(sold.id, ann, { price: 10, forSale: true });
  await catalog.buyAsset(as(bengt), sold.id, 10);
  check('deleted after somebody bought it: they keep it', [store.remove(sold.id, ann), Boolean(store.file(sold.id)), store.forSale(new Set([11])), ownership.owns(bengt, sold.id), ownership.owns(ann, sold.id)], [{ ok: true, kept: true }, true, [], true, false]);
  check('uploaded again: it is back', (await shirt(ann, 11, { name: 'Back' }, { trusted: true })).item.id, sold.id);

  // --- limits
  const many = person('Dora');
  const results = [];
  for (let n = 0; n < 12; n++) results.push((await shirt(many, 100 + n)).status || 'ok');
  check('ten shirts a day', [results.filter((one) => one === 'ok').length, results[10]], [10, 429]);
  check('and what is left', store.limits(many, 11), { perDay: 10, left: 0, waiting: 10, maxWaiting: 20 });
  for (let n = 0; n < 12; n++) results.push((await store.create(many, { type: 13, name: 'x', bytes: picture(30, 30, 200 + n) })).error || 'ok');
  matches('at most 20 wait', results.pop(), /waiting to be checked/);
  ahead += DAY;
  check('a new day', store.limits(many, 11).left, 10);
  matches('but they still wait', (await shirt(many, 300)).error, /waiting to be checked/);
  let last = null;
  for (let n = 0; n < 200 && !(last && last.status === 429); n++) last = await store.create(bengt, { type: 13, name: 'x', bytes: Buffer.from('not a picture') });
  matches('broken files over and over', last.error, /Wait an hour/);

  // --- trusted makers
  store.trust(many, true);
  check('a trusted maker does not wait', (await shirt(many, 301)).item.status, 'approved');
  store.trust(many, false);
  check('any more', [store.isTrusted(many), store.trusted()], [false, []]);

  // --- a maker who is renamed, or goes
  accounts.rename(ann, 'Annika');
  check('the name follows', store.forSale(new Set([11])).concat(store.catalogInfo(sold.id)).map((item) => item.creator).pop(), accounts.byUserId(ann).name);
  store.change(sold.id, ann, { price: 10, forSale: true });
  const annName = accounts.byUserId(ann).name;
  accounts.remove(annName);
  check('a deleted account: what others have stays, the rest goes', [Boolean(store.file(sold.id)), store.catalogInfo(sold.id).creator, store.catalogInfo(sold.id).price, store.isItem(next.id), store.file(union.id).open], [true, 'Deleted player', null, false, true]);

  // --- the Library with Roblox's own (its answers are made up here)
  const theirs = Array.from({ length: 60 }, (_, n) => ({ asset: { id: 1000 + n, name: `Rock ${n}`, typeId: 10, createdUtc: n % 2 ? '2015-01-01T00:00:00Z' : '2020-01-01T00:00:00Z', updatedUtc: '2016-01-01T00:00:00Z', description: 'A rock', hasScripts: false }, creator: { id: 55, name: 'Rocky', type: 1 } }));
  theirs.push({ asset: { id: 5001, name: 'A paid hat', typeId: 8, createdUtc: '2012-01-01T00:00:00Z' }, creator: { id: 1, name: 'ROBLOX', type: 1 } });
  global.fetch = async (address) => {
    const url = new URL(address);
    const json = (value) => ({ ok: true, status: 200, json: async () => value, text: async () => JSON.stringify(value) });
    if (url.pathname.endsWith('/details')) { const ids = url.searchParams.get('assetIds').split(','); return json({ data: theirs.filter((one) => ids.includes(String(one.asset.id))) }); }
    if (url.hostname.startsWith('users.')) return json({ data: [] });
    return json({ data: theirs.filter((one) => one.asset.typeId === 10).map((one) => ({ id: one.asset.id })), nextPageCursor: null });
  };
  store.change(tree.id, cleo, { share: true });
  store.review(tree.id, true);
  const one = await library.search({ category: 'models' }, as(bengt));
  check('players\' own first, then those from before 2018', [one.items[0].id, one.items.slice(1).every((item) => Number(item.id) % 2 === 1), one.more], [tree.id, true, true]);
  const two = await library.search({ category: 'models', page: '2' }, as(bengt));
  check('the next page has others', two.items.some((item) => one.items.some((was) => was.id === item.id)), false);
  check('one from after 2018, and one that costs something', [(await library.take(as(bengt), '1000')).status, (await library.take(as(bengt), '5001')).status, ownership.owns(bengt, '5001')], [404, 404, false]);
  check('one from before', [await library.take(as(bengt), '1001'), (await library.item('1001', as(bengt))).item.own, library.taken(bengt, [10]).some((item) => item.id === '1001')], [{ ok: true }, true, true]);
  check('no game pass with its number comes along', ownership.owns(bengt, '1001'), false);
  const bought = JSON.parse(fs.readFileSync(data('ownership.json'), 'utf8'));
  bought[bengt]['1001'] = '2026-01-01T00:00:00+00:00';
  fs.writeFileSync(data('ownership.json'), JSON.stringify(bought));
  check('a pass that was bought stays', [ownership.owns(bengt, '1001'), await library.untake(as(bengt), '1001'), ownership.owns(bengt, '1001')], [true, { ok: true }, true]);
  check('odd questions', [(await library.search({ category: '__proto__' }, null)).status, (await library.search({ category: 'models', page: '-5', by: 'x' }, null)).page], [400, 1]);
  // Page after page, but never the way to a far one at once; and only so many a minute.
  let asks = 0;
  global.fetch = async (address) => {
    const url = new URL(address);
    asks += 1;
    if (url.pathname.endsWith('/details')) return { ok: true, status: 200, json: async () => ({ data: url.searchParams.get('assetIds').split(',').map((one) => ({ asset: { id: Number(one), name: 'Rock', typeId: 10, createdUtc: '2015-01-01T00:00:00Z' }, creator: { id: 55, name: 'Rocky', type: 1 } })) }) };
    const from = Number(url.searchParams.get('cursor')) || 700000;
    return { ok: true, status: 200, json: async () => ({ data: Array.from({ length: 24 }, (_, n) => ({ id: from + n })), nextPageCursor: String(from + 24) }) };
  };
  const pageOf = async (page, search = 'granite') => { const got = await library.search({ category: 'models', by: 'roblox', search, page }, null, '9.9.9.9'); return [got.page, got.items && got.items[0] && got.items[0].id, got.more]; };
  check('a far page nobody came to: the first', [await pageOf('40'), asks < 7], [[1, '700000', true], true]);
  check('from there one by one', [await pageOf('2'), await pageOf('9'), await pageOf('2')], [[2, '700024', true], [3, '700048', true], [2, '700024', true]]);
  for (let n = 0; n < 26; n++) await pageOf('1');
  const soFar = asks;
  check('thirty a minute', [(await library.search({ category: 'models', search: 'basalt' }, null, '9.9.9.9')).status, asks === soFar, (await library.search({ category: 'models', search: 'basalt' }, null, '9.9.9.8')).page], [429, true, 1]);
  ahead += 61 * 1000;
  check('and then again', (await library.search({ category: 'models', search: 'basalt' }, null, '9.9.9.9')).page, 1);
  check('Studio inserts what is private only for its maker', typeof toolbox.search, 'function');

  // --- the file on disk: old and damaged
  const kept = JSON.parse(fs.readFileSync(data('user-assets.json'), 'utf8'));
  check('numbers go on after a restart', kept.nextId > Number(next.id), true);
}

// --- old data, in processes of their own ----------------------------------------------------------

function reads(content) {
  const where = folder('userassets-old');
  if (content !== null) fs.writeFileSync(data('user-assets.json', where), content);
  const result = require('child_process').spawnSync(process.execPath, ['-e', `
    const store = require(${JSON.stringify(path.join(NODE, 'lib', 'userassets.js'))});
    try { console.log(JSON.stringify([store.list().length, store.known('2130000005'), store.waiting()])); store.trust(5, true); console.log('saved'); } catch (error) { console.log(error.message); console.log(store.forSale(new Set([11])).length); }
    process.exit(0);`], { env: Object.assign({}, process.env, { RBX2017_ROOT: where }), encoding: 'utf8' });
  const after = fs.existsSync(data('user-assets.json', where)) ? fs.readFileSync(data('user-assets.json', where), 'utf8') : null;
  fs.rmSync(where, { recursive: true, force: true });
  return [result.stdout.trim().split('\n'), after];
}
function oldData() {
  check('no file yet', reads(null)[0], ['[0,false,0]', 'saved']);
  check('a file with less in it', reads('{"items":{"2130000005":{"type":13,"name":"x","description":"","by":1,"at":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-01T00:00:00.000Z","status":"pending","version":1,"ext":"rbxmx"}}}')[0], ['[1,true,1]', 'saved']);
  const [said, after] = reads('{"items": {"213');
  check('a damaged file is never written over', [/can't be read/.test(said[0]), after], [true, '{"items": {"213']);
  check('and the catalog goes on without it', said[1], '0');
}

// --- limits, with a store that is nearly full ------------------------------------------------------

// Runs in a process of its own; every limit has to stop the upload before it is looked at.
async function full(store, lib, files) {
  const accounts = lib('accounts');
  const ann = accounts.login('Ann', 'a-test-password', '127.0.0.1', 'signup').account.userId;
  const file = lib('core').rootPath('Webserver', 'node', 'data', 'user-assets.json');
  const at = new Date().toISOString();
  const item = (fields) => Object.assign({ type: 13, name: 'x', description: '', by: 9999, at, updatedAt: at, status: 'pending', version: 1, ext: 'rbxm', live: null, shared: false, price: 0, forSale: false, sales: 0, revenue: 0, taken: 0, hash: 'h', size: 10, image: null }, fields);
  let looks = 0;
  const [pictures, modelconvert] = [lib('pictures'), lib('modelconvert')];
  const [read, isModel] = [pictures.read, modelconvert.isModel];
  pictures.read = (bytes) => { looks += 1; return read(bytes); };
  modelconvert.isModel = (bytes) => { looks += 1; return isModel(bytes); };
  const out = {};
  // items: what is there; today: what Ann sent today. Hers: 2130000900 a shared model, 2130000901 a private one.
  async function when(name, many, fields, today = {}) {
    const items = { 2130000900: item({ type: 10, by: ann, status: 'approved', shared: true, live: { version: 1, ext: 'rbxm' } }), 2130000901: item({ type: 10, by: ann, status: 'approved', live: { version: 1, ext: 'rbxm' } }) };
    for (let n = 0; n < many; n++) items[2130000000 + n] = item(fields(n, ann));
    require('fs').writeFileSync(file, JSON.stringify({ items, uploads: { [ann]: Object.assign({ day: at.slice(0, 10), count: {}, bytes: 0 }, today) } }));
    const path = require.resolve(files.store);
    delete require.cache[path];
    const fresh = require(path);
    looks = 0;
    const said = (result) => result.error || 'ok';
    const decal = said(await fresh.create(ann, { type: 13, name: 'Poster', bytes: Buffer.from(files.picture, 'base64') }));
    const again = said(await fresh.replace('2130000900', ann, Buffer.from(files.model), { from: 'studio' }));
    const [lookedAt, stop] = [looks, fresh.closed(ann)];
    out[name] = [decal, again, said(await fresh.replace('2130000901', ann, Buffer.from(files.model), { from: 'studio' })), said(fresh.change('2130000901', ann, { share: true })), lookedAt, stop && stop.error];
    return fresh;
  }
  await when('nothing in the way', 0);
  await when('twenty of hers wait', 20, () => ({ by: ann }));
  await when('five hundred wait', 500, () => ({}));
  await when('200 MB today', 0, null, { bytes: 200 * 1024 * 1024 });
  await when('a gigabyte of hers', 1, () => ({ by: ann, status: 'approved', size: 1024 * 1024 * 1024 }));
  await when('300 saves today', 0, null, { count: { saves: 300 } });
  const fresh = await when('forty decals today', 0, null, { count: { 13: 40 } });
  for (let n = 0; n < 160; n++) await fresh.replace('2130000901', ann, Buffer.from('nothing'));
  looks = 0;
  out['broken files over and over'] = [(await fresh.replace('2130000901', ann, Buffer.from('nothing'))).error, looks, fresh.closed(ann).error];
  require('fs').writeFileSync(lib('core').rootPath('Webserver', 'node', 'data', 'library.json'), JSON.stringify({ [ann]: Object.fromEntries(Array.from({ length: 1000 }, (_, n) => [n + 1, { type: 10, name: 'x', at }])) }));
  const library = lib('library');
  out['a thousand from the Library'] = [(await library.take({ userId: ann }, '5000')).error, (await library.take({ userId: ann }, '7')).already];
  return out;
}
async function limits() {
  const where = folder('userassets-full');
  const files = { store: path.join(NODE, 'lib', 'userassets.js'), picture: picture(30, 30, 3).toString('base64'), model: String(model(part('Trunk'))) };
  const result = require('child_process').spawnSync(process.execPath, ['-e', `
    const lib = (name) => require(${JSON.stringify(path.join(NODE, 'lib'))} + '/' + name + '.js');
    (${full})(lib('userassets'), lib, ${JSON.stringify(files)}).then((out) => { console.log(JSON.stringify(out)); process.exit(0); }, (error) => { console.log(error); process.exit(1); });`],
  { env: Object.assign({}, process.env, { RBX2017_ROOT: where }), encoding: 'utf8' });
  fs.rmSync(where, { recursive: true, force: true });
  let out = {};
  try { out = JSON.parse(result.stdout); } catch (error) { console.log(result.stdout, result.stderr); }
  const [mine, all, day, space] = ['Too many of yours are waiting to be checked. Try again later.', 'Too many uploads are waiting to be checked. Try again later.', 'That is enough for today. Try again tomorrow.', 'Your space is used up. Delete something first.'];
  // A decal, a shared model saved again, a private one saved again, that one shared; how many files were looked at for the first two; and what the page is told before it sends anything.
  check('with room for all', out['nothing in the way'], ['ok', 'ok', 'ok', 'ok', 2, null]);
  check('twenty of hers wait: nothing more that would', out['twenty of hers wait'], [mine, mine, 'ok', mine, 0, null]);
  check('five hundred of everybody\'s wait', out['five hundred wait'], [all, all, 'ok', all, 0, null]);
  check('200 MB a day', out['200 MB today'], [day, day, day, 'ok', 0, day]);
  check('a gigabyte each', out['a gigabyte of hers'], [space, space, space, 'ok', 0, null]);
  check('300 saves a day', out['300 saves today'], ['ok', day, day, 'ok', 1, null]);
  check('forty decals a day', out['forty decals today'], ['You can upload 40 of these a day.', 'ok', 'ok', 'ok', 1, null]);
  check('150 broken files an hour', out['broken files over and over'], ['Too many tries. Wait an hour.', 0, 'Too many tries. Wait an hour.']);
  check('1000 things from the Library', out['a thousand from the Library'], ['You can take 1000 things. Put some back first.', true]);

  // Small files that say they hold a lot: by what they say, before it is unpacked.
  const packed = lib('rbxbinary').fromXml(model(part('Trunk'))).bytes;
  const chunk = (name) => packed.indexOf(Buffer.from(`${name}`));
  const huge = Buffer.from(packed);
  huge.writeUInt32LE(300 * 1024 * 1024, chunk('PROP') + 8);
  const cleo = accounts.byName('Cleo').userId;
  const began = realNow();
  const says = async (bytes, from) => (await store.create(cleo, { type: 10, name: 'x', bytes }, { from })).error;
  check('a model with too much in it', [await says(huge, 'page'), await says(huge, 'studio')], ['This model is too big.', 'This model is too big.']);
  const at = chunk('INST');
  const [length, size] = [packed.readUInt32LE(at + 4), packed.readUInt32LE(at + 8)];
  const inside = Buffer.from(length ? lib('rbxbinary').lz4Decompress(packed, at + 16, at + 16 + length, size) : packed.subarray(at + 16, at + 16 + size));
  inside.writeUInt32LE(0xfffffff0, 9 + inside.readUInt32LE(4)); // four billion parts
  const head = Buffer.from(packed.subarray(at, at + 16));
  head.writeUInt32LE(0, 4);
  const many = Buffer.concat([packed.subarray(0, at), head, inside, packed.subarray(at + 16 + (length || size))]);
  check('one with more parts than it can hold', [await says(many, 'studio'), lib('modelreader').read(many)], ['This model file is damaged.', null]);
  check('and at once', realNow() - began < 3000, true);
}

// --- over HTTP ---------------------------------------------------------------------------------------

const tokens = {}; // name -> { id, token }
const KEY = 'a-made-up-host-key';
function call(who, method, route, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const sent = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port: PORT, method, path: route, headers: Object.assign({ Host: 'www.example.com' }, who ? { Authorization: `Bearer ${tokens[who].token}` } : {},
      sent ? { 'Content-Type': 'application/json', 'Content-Length': sent.length } : {}, headers) }, (res) => {
      const parts = [];
      res.on('data', (piece) => parts.push(piece));
      res.on('end', () => {
        const bytes = Buffer.concat(parts);
        let json = null;
        try { json = JSON.parse(bytes.toString('utf8')); } catch (error) { /* a file */ }
        resolve({ status: res.statusCode, headers: res.headers, bytes, json });
      });
    });
    req.on('error', reject);
    req.end(sent || undefined);
  });
}
const sendBytes = (who, route, bytes) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: route, headers: { Host: 'www.example.com', Authorization: `Bearer ${tokens[who].token}`, 'Content-Length': bytes.length } }, (res) => { let said = ''; res.on('data', (piece) => { said += piece; }); res.on('end', () => resolve(said)); });
  req.on('error', reject);
  req.end(bytes);
});
const api = (who, method, action, body) => call(who, method, `/api/launcher/${action}`, body);
const manage = (method, action, body, headers = { 'X-Host-Key': KEY }) => call(null, method, `/api/manage/uploads${action}`, body, headers);
const upload = (who, type, bytes, extra = {}) => api(who, 'POST', 'user-assets', Object.assign({ type, name: `Thing ${type}`, file: bytes.toString('base64') }, extra));

// --- who gets what ------------------------------------------------------------------------------------

// The rules at the top of lib/userassets.js as a table, asked of every address
// that hands out a file, a picture or words.
//
// file: a letter each for somebody signed out, another player, its maker, an
//   admin, the maker's game server and somebody else's.
//   N the newest version, O the one approved before it, e an empty one that
//   stands in (a mesh or a script has none: x, "gone"), . nothing.
// page: who opens its page on Develop (the first four), and so its name and text.
// library: who opens it in the Library. listed: in the catalog or the Library.
const TABLE = {
  // Pictures, clothes, decals and sounds: an admin looks first.
  waits: {
    'waiting': { file: '..NNN.', page: '..NN', library: '..NN' },
    'approved': { file: 'NNNNNN', page: 'NNNN', library: '..N.' },
    'approved and offered': { file: 'NNNNNN', page: 'NNNN', library: 'NNNN', listed: true },
    'turned down': { file: '......', page: '..NN', library: '..N.' },
    'taken down': { file: 'eeeeee', page: '..NN', library: '..N.' },
    'deleted': { file: 'eeeeee', page: '....', library: '....' },
    'deleted, but another player has it': { file: 'NNNNNN', page: 'NNNN', library: '.N..' },
  },
  // Meshes, mesh parts, unions, animations: games break without them.
  open: {
    'made': { file: 'NNNNNN', page: 'NNNN', library: '..N.' },
    'offered': { file: 'NNNNNN', page: 'NNNN', library: 'NNNN', listed: true },
    'taken down': { file: 'eeeeee', page: '..NN', library: '..N.' },
    'deleted': { file: 'NNNNNN', page: 'NNNN', library: '....' },
  },
  // Scripts, plugins and models.
  own: {
    'made': { file: '..N.N.', page: '..NN', library: '..N.' },
    'taken down': { file: 'eeeeee', page: '..NN', library: '..N.' },
    'deleted': { file: 'eeeeee', page: '....', library: '....' },
    'shared, waiting': { file: '..NNN.', page: '..NN', library: '..NN' },
    'shared': { file: 'NNNNNN', page: 'NNNN', library: 'NNNN', listed: true },
    'shared, turned down': { file: '..N.N.', page: '..NN', library: '..N.' },
    'shared, saved again': { file: 'OONNNO', page: 'NNNN', library: 'NNNN', listed: true },
    'shared, saved again, turned down': { file: 'OONONO', page: 'NNNN', library: 'NNNN', listed: true },
    'shared, then private, and another player has it': { file: '..N.N.', page: '..NN', library: '.nN.' },
    'deleted, but another player has it': { file: 'NNNNNN', page: 'NNNN', library: '.N..' },
  },
};
const TYPES_OF = { waits: [1, 2, 3, 11, 12, 13], open: [4, 24, 39, 40], own: [5, 10, 38] };
const SHARED = new Set([3, 4, 10, 13, 24, 40]);
const WEARS = new Set([2, 11, 12]);
const NO_STAND_IN = new Set([4, 5, 40]);
const GAMES = { maker: 'a'.repeat(32), other: 'b'.repeat(32) };

const signUp = (name) => { const got = accounts.login(name, 'a-test-password', '127.0.0.1', 'signup'); tokens[name] = { id: got.account.userId, token: got.token }; return got.account.userId; };

// One of every type for every line of the table -> [{ type, state, rule, id, image, name, words, now, old }]
async function makeAll() {
  const [maker, other, admin] = [signUp('Maker'), signUp('Other'), signUp('Checker')];
  accounts.setAdmin('Checker', true);
  for (const who of [maker, other]) robux.adjust(who, 5000 - robux.balance(who), 'test');
  let seed = 5000;
  const filesFor = {
    1: () => picture(33, 33, seed), 2: () => picture(128, 128, seed), 3: () => mp3(2 + (seed % 400) / 40), 11: () => template(seed), 12: () => template(seed), 13: () => picture(34, 34, seed),
    4: () => Buffer.from(String(mesh).replace('[0,1,1]', `[0,1,${seed}]`)), 24: () => model(moves().replace('Wave', `Wave${seed}`)), 39: () => model(solid.replace('>U<', `>U${seed}<`)),
    40: () => Buffer.from(String(mesh).replace('[0,1,1]', `[1,1,${seed}]`)), 5: () => Buffer.from(`print(${seed})`), 10: () => model(part(`P${seed}`)), 38: () => model(part(`Q${seed}`)),
  };
  const all = [];
  const bytesOf = (id) => { const found = store.anyFile(id); return found ? fs.readFileSync(found.file) : null; };
  for (const [kind, states] of Object.entries(TABLE)) for (const [state, rule] of Object.entries(states)) {
    ahead += DAY; // so many a day
    for (const type of TYPES_OF[kind]) {
      const shares = SHARED.has(type);
      const taken = state.includes('another player has it');
      if ((/offered|shared/.test(state) || taken) && !shares && !WEARS.has(type)) continue;
      if (/shared/.test(state) && type !== 10) continue;
      seed += 1;
      const one = { kind, state, rule, type, name: `Kiwi${seed}`, words: `Plum${seed}` };
      const share = shares && (/offered|shared/.test(state) || taken);
      const made = await store.create(maker, { type, name: one.name, description: one.words, bytes: filesFor[type](), share }, { from: 'studio' });
      if (made.error) throw new Error(`${type} ${state}: ${made.error}`);
      Object.assign(one, { id: made.item.id, image: made.item.image });
      const { id } = one;
      const waits = made.item.status === 'pending';
      if (waits && !/waiting$|^turned down|^shared, turned down/.test(state)) store.review(id, true);
      if (waits && /^(?:shared, )?turned down/.test(state)) store.review(id, false, 'No');
      if (WEARS.has(type) && (taken || state === 'approved and offered')) store.change(id, maker, { price: 10, forSale: true });
      if (taken) { const got = WEARS.has(type) ? await catalog.buyAsset({ userId: other }, id, 10) : await library.take({ userId: other }, id); if (got.error) throw new Error(`${type} ${state}: ${got.error}`); }
      one.now = bytesOf(id);
      if (/saved again/.test(state)) {
        one.old = one.now;
        await store.replace(id, maker, model(part(`P${seed}`) + part('More', script('print(2)'))));
        one.now = bytesOf(id);
        if (/turned down/.test(state)) store.review(id, false, 'No');
      }
      if (/then private/.test(state)) { store.change(id, maker, { share: false }); store.change(id, maker, { name: `Kiwi${seed}`, description: `Plum${seed} secret` }); }
      if (state === 'taken down') store.takeDown(id, 'Copied');
      if (/^deleted/.test(state)) store.remove(id, maker);
      one.picture = one.image && store.known(one.image) ? (() => { const item = store.get(one.image); return item ? fs.readFileSync(path.join(data('user-assets'), `${one.image}-1.${item.ext}`)) : null; })() : null;
      all.push(one);
    }
  }
  return { all, maker, other, admin };
}

const VIEWERS = [[null], ['Other'], ['Maker'], ['Checker'], [null, { 'Roblox-Game-Id': GAMES.maker }], [null, { 'Roblox-Game-Id': GAMES.other }]];
const each = (many, act) => { const line = many.slice(); return Promise.all(Array.from({ length: 12 }, async () => { while (line.length) await act(line.shift()); })); }; // twelve at a time

async function table({ all, maker }) {
  const letters = async (route, read, headers = {}, viewers = VIEWERS) => (await Promise.all(viewers.map(async ([who, extra]) => {
    const as = Object.assign({}, who ? { Cookie: `.ROBLOSECURITY=${tokens[who].token}` } : {}, headers, extra);
    const got = await call(null, 'GET', route, undefined, as);
    // The phone's engine is sent on, to an address with the file's hash in it.
    return read(got.status === 302 && got.headers.location.startsWith('/asset/?') ? await call(null, 'GET', got.headers.location, undefined, as) : got);
  }))).join('');
  const PHONE = { Host: 'm.example.com' };
  const people = VIEWERS.slice(0, 4);
  const gets = (text) => text.replace(/[^NO]/g, '.').replace(/O/g, 'N');
  await each(all, async (one) => {
    const { rule, type, id } = one;
    const name = `${store.TYPES[type].name}, ${one.state}`;
    const clothes = WEARS.has(type);
    const wrong = [];
    const same = (what, got, want) => { if (got !== want) wrong.push(`${what}: ${got}, not ${want}`); };
    const file = (got) => (got.status === 404 ? '.' : got.status === 410 ? 'x' : got.status !== 200 ? '?' : one.now && got.bytes.equals(one.now) ? 'N' : one.old && got.bytes.equals(one.old) ? 'O' : got.bytes.length < 2000 && got.headers['cache-control'] === 'public, max-age=300' ? 'e' : '?');
    const seen = (got) => (got.status === 200 ? 'N' : got.status === 404 ? '.' : '?');
    const says = (got) => { const said = got.bytes.toString('utf8'); return said.includes(one.words) ? 'N' : said.includes(one.name) ? 'n' : '.'; };
    const says1 = (got) => (says(got) === '.' ? '.' : 'N');

    const want = NO_STAND_IN.has(type) ? rule.file.replace(/e/g, 'x') : rule.file;
    // What a player wears is asked for by any game server: the item, which only names its picture.
    const dressed = clothes && one.state === 'waiting' ? `${want.slice(0, 5)}N` : want;
    same('the file', await letters(`/asset/?id=${id}`, file), dressed);
    same('by its version', await letters(`/asset/?assetversionid=8${id.padStart(15, '0')}`, file), dressed);
    same('the phone', await letters(`/asset/?id=${id}`, file, PHONE), dressed);
    if (one.image) {
      const drawn = (got) => (got.status === 404 ? '.' : got.status !== 200 ? '?' : one.picture && got.bytes.equals(one.picture) ? 'N' : got.bytes.length < 200 ? 'e' : '?');
      same('its picture\'s file', await letters(`/asset/?id=${one.image}`, drawn), want);
      same('the picture\'s own thumbnail', await letters(`/asset-thumbnail/image?assetId=${one.image}&width=110&height=110`, seen), gets(want));
      same('the picture\'s words', await letters(`/marketplace/productinfo?assetId=${one.image}`, says1), gets(want)[0].repeat(6));
    }
    for (const route of [`/asset-thumbnail/image?assetId=${id}&width=110&height=110`, `/Thumbs/Asset.ashx?assetId=${id}&width=110&height=110`]) same(route.split('?')[0], await letters(route, seen), gets(want));
    same('put in by the Toolbox', await letters(`/asset/?id=${id}&toolbox=model`, seen), gets(want));
    // Games ask without saying who: the words of what everybody gets.
    same('in games', await letters(`/marketplace/productinfo?assetId=${id}`, says), gets(want)[0].repeat(6));
    same('its page', await letters(`/api/launcher/user-assets/${id}`, says, {}, people), rule.page);
    same('in the Library', await letters(`/api/launcher/library/${id}`, says, {}, people), SHARED.has(type) ? rule.library : '....');
    const buyer = clothes ? gets(want).slice(0, 4) : '....';
    same('in the catalog', await letters(`/api/launcher/item-info/${id}`, says, {}, people), buyer);
    if (type === 10 && rule.listed) {
      const scripts = (got) => (got.json.item || got.json).scripts;
      const [newest, theirs] = [one.old ? 1 : 0, 0];
      same('its scripts', await letters(`/api/launcher/user-assets/${id}`, scripts, {}, people), `${theirs}${theirs}${newest}${newest}`);
    }
    if (clothes) same('worn', await letters(`/api/launcher/item/${id}`, says1, {}, people), buyer);
    same('the phone\'s catalog', clothes ? await letters(`/catalog/${id}`, says1, PHONE, people) : '....', buyer);
    // Not in public lists, and only its maker (and an admin) sees it wait.
    one.wears = clothes && /^(?:waiting|approved)/.test(one.state) ? gets(want).slice(0, 4) : '....';
    check(name, wrong, []);
  });

  // The lists.
  const named = (got) => new Set(got.bytes.toString('utf8').match(/Kiwi\d+/g) || []);
  const list = async (route, viewer, headers = {}) => named(await call(null, 'GET', route, undefined, Object.assign({}, viewer[0] ? { Cookie: `.ROBLOSECURITY=${tokens[viewer[0]].token}` } : {}, headers)));
  const wrong = (found, wanted) => all.filter((one) => found.has(one.name) !== wanted(one)).map((one) => `${one.type} ${one.state}`);
  for (const [at, viewer] of people.entries()) {
    const who = viewer[0] || 'signed out';
    const shop = new Set();
    for (const page of [1, 2]) for (const found of await list(`/api/catalog/search?category=all&era=here&page=${page}`, viewer)) shop.add(found);
    check(`the catalog, ${who}`, wrong(shop, (one) => Boolean(one.rule.listed) && WEARS.has(one.type)), []);
    const shelf = new Set();
    for (const category of Object.keys(library.CATEGORIES)) for (const found of await list(`/api/launcher/library?category=${category}&by=players&search=kiwi`, viewer)) shelf.add(found);
    check(`the Library's lists, ${who}`, wrong(shelf, (one) => Boolean(one.rule.listed) && SHARED.has(one.type)), []);
    for (const [what, route, headers] of [['launcher', `/api/launcher/inventory?userId=${maker}&category=all`, {}], ['phone', `/users/${maker}/inventory?category=all`, PHONE]]) {
      check(`the maker's inventory in the ${what}, ${who}`, wrong(await list(route, viewer, headers), (one) => one.wears[at] === 'N'), []);
    }
  }
  // Studio's Toolbox: what is theirs to use, also a model that may not be shared.
  const boxes = ['shirts', 'pants', 'tshirts', 'my-models', 'my-decals', 'my-audio', 'my-meshes', 'my-animations', 'my-scripts'];
  const box = async (who) => { const found = new Set(); for (const category of boxes) for (const one of await list(`/IDE/ClientToolbox.aspx?category=${category}`, [who])) found.add(one); return found; };
  const inBox = (one) => ![1, 38, 39].includes(one.type);
  check('the Toolbox, its maker', wrong(await box('Maker'), (one) => inBox(one) && !/^(?:deleted|taken down)/.test(one.state) && !(one.kind === 'waits' && one.state === 'turned down')), []);
  check('the Toolbox, another player', wrong(await box('Other'), (one) => inBox(one) && /another player has it/.test(one.state)), []);

  const more = async (n) => (await call('Maker', 'POST', '/universes/create-alias-v2?universeId=3001', { Name: `Images/new${n}`, Type: 1, TargetId: 5 }));
  const five = [await more(1), await more(2)];
  check('five hundred names in a game', [five.map((got) => got.status), five[1].json.error], [[200, 400], 'A game can have up to 500 named assets.']);

  // By a name in a game: it is sent on, and asked for by its number like anything else.
  const secret = all.find((one) => one.type === 13 && one.state === 'waiting');
  const named_ = await call(null, 'GET', '/asset/?assetName=Images/x&universeId=3002', undefined, { 'Roblox-Game-Id': GAMES.other });
  check('named in somebody else\'s game', [named_.status, named_.headers.location, (await call(null, 'GET', named_.headers.location, undefined, { 'Roblox-Game-Id': GAMES.other })).status], [302, `/asset/?id=${secret.image}`, 404]);

  // The website. Its edge keeps answers for everybody: so its maker asks first, and once more at the end.
  const { site } = await siteFunctions();
  const visitors = ['Maker', 'Checker', 'Other', null, 'Maker'];
  const shown = async (route, read) => { let got = ''; for (const who of visitors) got += read(await site(who, 'GET', route)); return got; };
  const turn = (text) => [2, 3, 1, 0, 2].map((at) => text[at]).join('');
  const seen = (got) => (got.status === 200 ? 'N' : got.status === 401 || got.status === 404 ? '.' : '?');
  const says = (one) => (got) => { const said = got.bytes.toString('utf8'); return said.includes(one.words) ? 'N' : said.includes(one.name) ? 'n' : '.'; };
  await each(all, async (one) => {
    const { rule, type, id } = one;
    const clothes = WEARS.has(type);
    const wrongs = [];
    const same = (what, got, want) => { if (got !== want) wrongs.push(`${what}: ${got}, not ${want}`); };
    const files = gets(rule.file).slice(0, 4);
    const everybody = files[0].repeat(5);
    const signedIn = turn(files.replace(/^./, '.')); // own=1 goes with a sign-in
    const drawing = type === 1 || one.image; // the others have no picture of their own there
    same('its page on Develop', await shown(`user-assets/${id}`, says(one)), turn(rule.page));
    same('its page in the Library', await shown(`library/${id}`, says(one)), turn(SHARED.has(type) ? rule.library : '....'));
    same('its page in the catalog', await shown(`item/${id}`, says(one)), clothes ? turn(files) : '.....');
    if (drawing) same('a picture for everybody', await shown(`user-asset/${id}/thumb`, seen), everybody);
    if (drawing) same('its picture, by who asks', await shown(`user-asset/${id}/thumb?own=1`, seen), signedIn);
    if (type === 3) same('the sound, by who asks', await shown(`user-asset/${id}/file?own=1`, seen), signedIn);
    if (type === 3) same('a sound for everybody', await shown(`user-asset/${id}/file`, seen), everybody);
    if (clothes) same('in the avatar page', await shown(`look/item/${id}`, seen), signedIn);
    check(`the website: ${store.TYPES[type].name}, ${one.state} (${visitors})`, wrongs, []);
  });
  for (const [at, who] of visitors.entries()) {
    const found = async (route) => named(await site(who, 'GET', route));
    const shop = new Set();
    for (const page of [1, 2]) for (const one of await found(`catalog/search?category=all&era=here&page=${page}`)) shop.add(one);
    check(`the website's catalog, ${who}`, wrong(shop, (one) => Boolean(one.rule.listed) && WEARS.has(one.type)), []);
    check(`the website's inventory, ${who}`, [wrong(await found(`inventory/${maker}?category=all`), (one) => one.wears[0] === 'N'), wrong(await found(`inventory/${maker}?category=all&mine=1`), (one) => one.wears[[2, 3, 1, 0, 2][at]] === 'N')], [[], []]);
  }
}

async function server(where) {
  for (const name of ['Boss', 'Ann', 'Bengt']) { // the first account is an admin's
    const got = (await api(null, 'POST', 'login', { name, password: `${name}-test-password`, mode: 'signup' })).json;
    tokens[name] = { id: got.account.userId, token: got.token };
  }
  check('signed out: nothing of your own', [(await api(null, 'GET', 'user-assets')).status, (await upload(null, 13, picture(20, 20))).status, (await api(null, 'POST', 'library/5/take')).status], [401, 401, 401]);
  const { item } = (await upload('Ann', 11, template(1), { name: '<b>Shirt</b>', price: 5, forSale: true, status: 'approved', by: 1 })).json;
  check('uploaded', [item.name, item.status, item.price, item.forSale, item.mine, item.maker.name], ['<b>Shirt</b>', 'pending', 0, false, true, 'Ann']);
  const list = (await api('Ann', 'GET', 'user-assets?type=11')).json;
  check('listed', [list.items.length, list.limits, list.trusted], [1, { perDay: 10, left: 9, waiting: 1, maxWaiting: 20 }, false]);
  check('not to others', [(await api('Bengt', 'GET', 'user-assets?type=11')).json.items.length, (await api('Bengt', 'GET', `user-assets/${item.id}`)).status, (await api(null, 'GET', `item-info/${item.id}`)).status, (await api('Bengt', 'GET', `item/${item.id}`)).status], [0, 404, 404, 404]);

  // The file, by every way of asking.
  const at = `/asset/?id=${item.id}`;
  const asked = async (route, who, headers) => { const got = await call(who, 'GET', route, undefined, headers); return [got.status, got.headers['cache-control']]; };
  check('waiting: others', [await asked(at), await asked(at, 'Bengt')], [[404, 'no-store'], [404, 'no-store']]);
  check('waiting: its maker', [await asked(at, 'Ann'), await asked(at, null, { Cookie: `.ROBLOSECURITY=${tokens.Ann.token}` })], [[200, 'private, no-store'], [200, 'private, no-store']]);
  check('by the version number games ask with', (await asked(`/asset/?assetversionid=8${item.id.padStart(15, '0')}`, 'Ann'))[0], 200);
  check('the address on their page', [(await asked(item.file))[0], (await asked(item.thumb))[0], (await asked(item.thumb.replace(/key=\d+/, 'key=9999999999')))[0], (await asked(item.thumb.replace(item.id, String(Number(item.id) + 1))))[0]], [200, 200, 404, 404]);
  check('a game server that says it is one', (await asked(at, null, { 'Roblox-Game-Id': 'a'.repeat(32) }))[0], 404);
  check('thumbnails the other ways', [(await asked(`/asset-thumbnail/image?assetId=${item.id}&width=100&height=100`))[0], (await asked(`/Thumbs/Asset.ashx?assetId=${item.id}`))[0]], [404, 404]);

  // HEAD: as GET, without the content.
  const heads = [];
  const both = async (route, who, headers) => {
    const [get, head] = [await call(who, 'GET', route, undefined, headers), await call(who, 'HEAD', route, undefined, headers)];
    const told = (got) => [got.status, got.headers['content-type'], got.headers['content-length']].join(' ');
    if (get.status !== 200 || told(get) !== told(head) || head.bytes.length) heads.push([route, told(get), told(head), head.bytes.length]);
  };
  for (const route of [at, item.file, item.thumb, '/studio/plugins/manage', '/download/radonfx.dll', '/setting/quietget/studioappsettings',
    ...['user-assets', `user-assets/${item.id}`, 'library?category=models&by=players', 'my-games', 'shaders', 'me'].map((action) => `/api/launcher/${action}`)]) await both(route, 'Ann');
  for (const action of ['uploads', `uploads/${item.id}/picture`, 'pictures', 'overview', 'moderation', 'signin']) await both(`/api/manage/${action}`, null, { 'X-Host-Key': KEY });
  check('HEAD', heads, []);

  // The maker wears it; others don't see that.
  const colors = (await api('Ann', 'GET', 'avatar')).json.bodyColors;
  const wear = (who, assets) => api(who, 'POST', 'avatar', { bodyColors: colors, assets });
  check('worn while it waits', (await wear('Ann', [{ id: item.id }])).status, 200);
  const outfit = (await api('Ann', 'POST', 'outfits', { name: 'Mine', image: picture(20, 20, 4).toString('base64') })).json.outfit;
  const outfitPicture = async (who) => { const got = await api(who, 'GET', `outfit-image/${tokens.Ann.id}/${outfit.id}`); return [got.status, got.headers['cache-control']]; };
  check('the picture of an outfit with it is for its maker', [await outfitPicture('Ann'), (await outfitPicture('Bengt'))[0], (await outfitPicture(null))[0]], [[200, 'private, no-store'], 404, 404]);
  const stranger = await wear('Bengt', [{ id: item.id }]);
  check('not by somebody else, who is not told its name', [stranger.status, stranger.json.error], [400, 'One of these items is gone. Take it off first.']);
  const phone = async (who) => (await call(null, 'GET', `/catalog/${item.id}`, undefined, Object.assign({ Host: 'm.example.com' }, who ? { Cookie: `.ROBLOSECURITY=${tokens[who].token}` } : {}))).bytes.toString('utf8').includes('&lt;b&gt;Shirt');
  check('the phone\'s page neither', [await phone(null), await phone('Bengt'), await phone('Ann')], [false, false, true]);
  const inventory = async (who) => (await api(who, 'GET', `inventory?userId=${tokens.Ann.id}&category=shirts`)).json.items.map((one) => one.id);
  check('in the inventory for its maker only', [await inventory('Ann'), await inventory('Bengt')], [[item.id], []]);

  // /manage
  check('/manage needs the key', [(await manage('GET', '', undefined, {})).status, (await manage('POST', `/${item.id}`, { approve: true }, {})).status, (await call('Ann', 'GET', '/api/manage/uploads')).status, (await manage('GET', `/${item.id}/worn`, undefined, {})).status], [403, 403, 403, 403]);
  const waiting = (await manage('GET', '?state=waiting')).json;
  check('what waits', [waiting.waiting, waiting.items.length, waiting.items[0].by, waiting.items[0].name, waiting.trusted], [1, 1, 'Ann', '<b>Shirt</b>', []]);
  check('its pictures', [(await call(null, 'GET', waiting.items[0].picture)).headers['content-type'], (await call(null, 'GET', waiting.items[0].worn)).headers['content-type'], waiting.items[0].sound], ['image/png', 'image/png', null]);
  check('no reason given', (await manage('POST', `/${item.id}`, { approve: false })).status, 400);
  check('approved', (await manage('POST', `/${item.id}`, { approve: true })).json.item.status, 'approved');
  check('for everybody now, for five minutes at a time', [await asked(at), await outfitPicture(null)], [[200, 'public, max-age=300'], [200, 'max-age=86400']]);
  const tag = (await call(null, 'GET', at)).headers.etag;
  check('unchanged is not sent again', (await call(null, 'GET', at, undefined, { 'If-None-Match': tag })).status, 304);
  check('done', (await manage('GET', '?state=done&search=ann')).json.items.map((one) => one.status), ['approved']);

  // The shop
  check('for sale', (await api('Ann', 'POST', `user-assets/${item.id}`, { price: 25, forSale: true })).json.item.forSale, true);
  check('found', (await call(null, 'GET', '/api/catalog/search?category=clothing&era=here')).json.items.map((one) => [one.id, one.creator, one.price]), [[item.id, 'Ann', 25]]);
  const info = (await api('Bengt', 'GET', `item-info/${item.id}`)).json;
  check('its page', [info.creator, info.price, info.owned], ['Ann', 25, false]);
  const bought = await api('Bengt', 'POST', 'buy', { kind: 'asset', id: item.id, price: 25 });
  check('bought and worn', [bought.status, (await wear('Bengt', [{ id: item.id }])).status, (await api(null, 'GET', `item/${item.id}`)).json.typeId], [200, 200, 11]);
  const product = (await call(null, 'GET', `/marketplace/productinfo?assetId=${item.id}`)).json;
  // In pages: as text.
  const shown = async (who, route, headers) => { const said = (await call(null, 'GET', route, undefined, Object.assign(who ? { Cookie: `.ROBLOSECURITY=${tokens[who].token}` } : {}, headers))).bytes.toString('utf8'); return [said.includes('&lt;b&gt;Shirt'), /<b>Shirt/.test(said)]; };
  check('its name in the phone\'s pages and the Toolbox', [await shown(null, `/catalog/${item.id}`, { Host: 'm.example.com' }), await shown('Ann', `/users/${tokens.Ann.id}/inventory?category=shirts`, { Host: 'm.example.com' }), await shown('Ann', '/IDE/ClientToolbox.aspx?category=shirts')], [[true, false], [true, false], [true, false]]);
  check('product info', [product.Name, product.PriceInRobux, product.Creator.Name], ['<b>Shirt</b>', 25, 'Ann']);
  await api('Bengt', 'POST', 'report', { about: 'item', id: item.id, reason: 'Other', text: 'mine' });
  const [told] = JSON.parse(fs.readFileSync(data('reports.json', where), 'utf8')).reports;
  check('a report about it says which', [told.reportedName, told.text, told.target], ['Ann', 'mine', { kind: 'upload', id: item.id }]);
  const purse = (await api('Bengt', 'GET', 'robux')).json.balance;
  const down = (await manage('POST', `/${item.id}/takedown`, { reason: 'Copied' })).json;
  check('taken down and paid back', [down.item.status, down.refunded, down.robux, (await api('Bengt', 'GET', 'user-assets/' + item.id)).status, (await api('Bengt', 'GET', 'avatar')).json.assets.length], ['rejected', 1, 25, 404, 0]);
  const after = await call(null, 'GET', at);
  check('an empty one stands in, so that copies go', [after.status, after.bytes.includes('<Item'), after.headers['cache-control']], [200, false, 'public, max-age=300']);
  check('the balance', (await api('Bengt', 'GET', 'robux')).json.balance - purse, 25);
  check('why, for its maker', (await api('Ann', 'GET', 'user-assets?type=11')).json.items.map((one) => [one.status, one.reason]), [['rejected', 'Copied']]);

  // A model with a script, on /manage and in Studio's Toolbox
  const tree = (await upload('Ann', 10, model(part('Trunk', script('require(123)'))), { share: true })).json.item;
  const scripts = (await manage('GET', `/${tree.id}/scripts`)).json.scripts;
  check('its scripts can be read', scripts.map((one) => [one.name, one.source]), [['Trunk.Main', 'require(123)']]);
  check('inserted by its maker only', [(await call('Ann', 'GET', `/asset/?id=${tree.id}&toolbox=model`)).status, (await call('Bengt', 'GET', `/asset/?id=${tree.id}&toolbox=model`)).status], [200, 404]);
  const box = (await call('Ann', 'GET', '/IDE/ClientToolbox.aspx?category=my-models')).bytes.toString('utf8');
  check('in their Toolbox', [box.includes(`data-id="${tree.id}"`), (await call('Bengt', 'GET', '/IDE/ClientToolbox.aspx?category=my-models')).bytes.includes(tree.id)], [true, false]);
  const sound = (await upload('Ann', 3, mp3(3), { name: 'Bell & "co"' })).json.item;
  matches('a sound goes in as a Sound', (await call('Ann', 'GET', `/asset/?id=${sound.id}&toolbox=sound`)).bytes.toString('utf8'), /class="Sound"[\s\S]*Bell &amp; "co"[\s\S]*rbxassetid:\/\//);

  // Trusted, by name
  check('trusted', (await manage('POST', '/trusted', { name: 'ann', trusted: true })).json.trusted, [{ userId: tokens.Ann.id, name: 'Ann' }]);
  check('nobody by that name', (await manage('POST', '/trusted', { name: 'Nobody', trusted: true })).status, 404);
  check('goes up at once', (await upload('Ann', 13, picture(40, 40, 77))).json.item.status, 'approved');

  // Deleting, too big, nonsense
  check('deleted', [(await api('Bengt', 'DELETE', `user-assets/${sound.id}`)).status, (await api('Ann', 'DELETE', `user-assets/${sound.id}`)).json, (await call('Ann', 'GET', `/asset/?id=${sound.id}`)).status], [404, { ok: true, kept: false }, 200]);
  check('odd requests', [(await api('Ann', 'POST', 'user-assets', 'not json')).status, (await api('Ann', 'POST', 'user-assets', { type: 13, name: 'x', file: { length: 5 } })).status, (await api('Ann', 'PUT', 'user-assets')).status, (await manage('POST', '/trusted/takedown', {})).status], [400, 400, 405, 404]);
  const big = await upload('Ann', 13, Buffer.alloc(20 * 1024 * 1024)).then((got) => got.status, () => 'cut off');
  check('far too big', big === 413 || big === 'cut off' || big === 400, true);
  check('and it still answers', (await api('Ann', 'GET', 'user-assets')).status, 200);
  // Answered from the head of the request, before any of the file is sent.
  const announced = (who, route, bytes) => new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: route, agent: false, headers: { Host: 'www.example.com', Authorization: `Bearer ${tokens[who].token}`, 'Content-Type': 'application/json', 'Content-Length': bytes } }, (res) => { resolve(res.statusCode); req.destroy(); });
    const timer = setTimeout(() => { resolve('it waits for the file'); req.destroy(); }, 1500);
    req.on('close', () => clearTimeout(timer));
    req.on('error', () => {});
    req.flushHeaders();
  });
  const STUDIO = '/studio/upload?type=model&name=x';
  check('too long to be read', [await announced('Ann', '/api/launcher/user-assets', 40 * 1024 * 1024), await announced('Ann', STUDIO, 41 * 1024 * 1024)], [413, 413]);
  const zipped = await call('Ann', 'POST', '/studio/upload?type=lua&name=x', undefined, { 'Content-Length': 0 });
  check('nothing sent', zipped.bytes.toString(), 'Choose a file.');
  const unpacks = await sendBytes('Ann', '/studio/upload?type=lua&name=x', require('zlib').gzipSync(Buffer.alloc(30 * 1024 * 1024, 32)));
  check('a small one that unpacks to 30 MB', unpacks, 'This can be up to 1 MB.');

  // Suspended: they can read, and that is all.
  const before = fs.readFileSync(data('user-assets.json', where), 'utf8');
  const suspend = (action) => call(null, 'POST', `/api/manage/moderation/users/${tokens.Ann.id}`, { action, days: 1, reason: 'Other' }, { 'X-Host-Key': KEY });
  await suspend('ban');
  const tries = [
    ['POST', 'user-assets', { type: 13, name: 'x', file: picture(21, 21, 5).toString('base64') }], ['POST', `user-assets/${tree.id}`, { name: 'New', share: true }], ['POST', `user-assets/${item.id}`, { price: 9, forSale: true }],
    ['DELETE', `user-assets/${tree.id}`], ['POST', 'library/5/take'], ['POST', 'outfits', { name: 'x' }],
  ];
  const answers = [];
  for (const [method, action, body] of tries) answers.push((await api('Ann', method, action, body)).status);
  for (const route of [STUDIO, `/studio/upload?type=model&assetid=${tree.id}`, '/ide/publish/uploadnewanimation?name=x', '/ide/publish/uploadnewimage?name=x', '/data/upload.ashx?type=Lua&name=x', '/data/upload/json?name=x', '/developerproducts/add?universeid=3001', '/universes/create-alias?universeid=3001']) {
    answers.push((await call(null, 'POST', route, String(model(part('A'))), { Cookie: `.ROBLOSECURITY=${tokens.Ann.token}` })).status);
  }
  check('suspended: nothing is made, changed or sold', answers, Array(14).fill(403));
  check('nor sent', await announced('Ann', '/api/launcher/user-assets', 5 * 1024 * 1024), 403);
  check('but looked at', [(await api('Ann', 'GET', 'user-assets')).status, fs.readFileSync(data('user-assets.json', where), 'utf8') === before], [200, true]);
  await suspend('unban');
  check('and afterwards again', (await api('Ann', 'POST', `user-assets/${tree.id}`, { name: 'Tree' })).status, 200);

  const all = fs.readFileSync(data('user-assets.json', where), 'utf8');
  check('no sign-in in the file', [all.includes(tokens.Ann.token), all.includes('password')], [false, false]);
}

// --- what the launcher keeps of them on a player's PC ----------------------------------------------

async function keptCopies() {
  const { createAssetCache } = lib('proxycache');
  const cache = createAssetCache(folder('kept'));
  let answer = null;
  const get = async () => {
    const got = { sent: [] };
    const res = Object.assign(new (require('stream').Writable)({ write(chunk, encoding, done) { got.sent.push(chunk); done(); } }), { writeHead(status, headers) { got.status = status; got.state = headers['X-Launcher-Cache'] || headers['x-launcher-cache']; } });
    const over = new Promise((resolve) => res.on('finish', resolve));
    await cache.serve({ method: 'GET', url: '/asset/?id=2130000000' }, res, async () => answer);
    await over;
    return [got.status, Buffer.concat(got.sent).toString(), got.state];
  };
  const open = (text, etag) => ({ status: 200, headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=1', etag }, body: Buffer.from(text) });
  const later = () => new Promise((resolve) => { setTimeout(resolve, 1100); });
  answer = { status: 200, headers: { 'cache-control': 'private, no-store' }, body: Buffer.from('waits') };
  check('what waits is not kept', [await get(), cache.count], [[200, 'waits', 'BYPASS'], 0]);
  answer = open('picture', '"a"');
  check('approved is', [await get(), (answer = null, await get())], [[200, 'picture', 'STORED'], [200, 'picture', 'HIT']]);
  await later();
  answer = open('stand-in', '"b"');
  check('taken down: the stand-in takes its place', await get(), [200, 'stand-in', 'STORED']);
  await later();
  answer = { status: 502, headers: {}, body: Buffer.from('') };
  check('a server in trouble', await get(), [200, 'stand-in', 'STALE']);
  answer = { status: 410, headers: {}, body: Buffer.from('gone') };
  check('and what has no stand-in', [await get(), cache.count], [[410, 'gone', 'BYPASS'], 0]);
}

// --- the website's functions, against the same server --------------------------------------------------

async function siteFunctions() {
  const { onRequest } = await import(require('url').pathToFileURL(path.join(__dirname, '..', 'site', 'functions', 'api', '[[path]].js')).href);
  const kept = new Map(); // Cloudflare's edge cache
  globalThis.caches = { default: { match: async (key) => { const hit = kept.get(key.url); return hit ? new Response(hit.body, hit) : undefined; }, put: async (key, value) => { kept.set(key.url, { status: value.status, headers: new Headers(value.headers), body: await value.arrayBuffer() }); }, delete: async (key) => kept.delete(key.url) } };
  async function site(who, method, route, body, extra = {}) {
    const bytes = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const waits = [];
    const response = await onRequest({
      request: new Request(`https://site.example/api/${route}`, { method, body: bytes, headers: Object.assign({}, who ? { Cookie: `__Host-rbx2017=${tokens[who].token}` } : {},
        method === 'GET' ? {} : { Origin: 'https://site.example' }, bytes ? { 'Content-Type': 'application/json', 'Content-Length': String(bytes.length) } : {}, extra) }),
      params: { path: route.split('?')[0].split('/') }, env: { GAME_SERVER: `http://127.0.0.1:${PORT}` }, waitUntil: (one) => waits.push(one),
    });
    const got = Buffer.from(await response.arrayBuffer());
    await Promise.all(waits);
    let json = null;
    try { json = JSON.parse(got.toString('utf8')); } catch (error) { /* a file */ }
    return { status: response.status, type: response.headers.get('content-type'), cache: response.headers.get('cache-control'), range: response.headers.get('content-range'), bytes: got, json };
  }
  return { site, kept };
}

async function website() {
  const { site, kept } = await siteFunctions();
  const brief = async (...asked) => { const got = await site(...asked); return [got.status, got.cache]; };
  check('signed out', [(await site(null, 'GET', 'user-assets')).status, (await site(null, 'POST', 'user-assets', { type: 13 })).status, (await site(null, 'GET', 'library?category=models&by=players')).status], [401, 401, 200]);
  check('from another site', (await site('Bengt', 'POST', 'user-assets', { type: 13 }, { Origin: 'https://evil.example' })).status, 403);
  const { item } = (await site('Bengt', 'POST', 'user-assets', { type: 11, name: 'Site shirt', file: template(500).toString('base64') })).json;
  check('uploaded', [item.name, item.status, item.file.replace(/v=\w+/, 'v='), item.thumb.replace(/v=\w+/, 'v=')], ['Site shirt', 'pending', `/api/user-asset/${item.id}/file?v=&own=1`, `/api/user-asset/${item.id}/thumb?v=&own=1`]);
  const thumb = item.thumb.slice(5);
  check('its picture, waiting', [await brief('Bengt', 'GET', thumb), await brief('Ann', 'GET', thumb), await brief(null, 'GET', thumb), await brief('Ann', 'GET', thumb.replace('&own=1', ''))], [[200, 'private, no-store'], [404, 'private, no-store'], [401, 'private, no-store'], [404, 'public, max-age=300']]);
  check('in the avatar page', [(await site('Bengt', 'GET', `asset-thumb/${item.id}`)).type, (await site('Ann', 'GET', `asset-thumb/${item.id}`)).status, (await site('Bengt', 'GET', `look/item/${item.id}`)).status, (await site('Ann', 'GET', `look/item/${item.id}`)).status], ['image/png', 404, 200, 404]);
  const owned = async (who, mine) => (await site(who, 'GET', `inventory/${tokens.Bengt.id}?category=shirts${mine}`)).json.items.length;
  check('in the inventory', [await owned('Bengt', '&mine=1'), await owned('Ann', '&mine=1'), await owned(null, '')], [1, 0, 0]);
  await manage('POST', `/${item.id}`, { approve: true });
  const now = (await site('Bengt', 'POST', `user-assets/${item.id}`, { price: 7, forSale: true, status: 'x' })).json.item;
  check('approved', [now.forSale, now.price, now.thumb.includes('own=1')], [true, 7, false]);
  check('and its picture', [await brief(null, 'GET', now.thumb.slice(5)), kept.has(`https://site.example/__edge/user-asset/${item.id}/thumb?v=${/v=(\w+)/.exec(now.thumb)[1]}`)], [[200, 'public, max-age=300'], true]);
  check('no price that is none', (await site('Bengt', 'POST', `user-assets/${item.id}`, { price: '7' })).status, 400);
  const page = (await site(null, 'GET', `item/${item.id}`)).json;
  check('the item page', [page.creator, page.creatorId, page.price], ['Bengt', tokens.Bengt.id, 7]);
  const others = (await site(null, 'GET', 'catalog/search?category=all&creator=Bengt&era=here')).json;
  check('what else its maker made', others.items.map((one) => [one.name, one.creatorId]), [['Site shirt', tokens.Bengt.id]]);
  const big = await site('Bengt', 'POST', 'user-assets', { type: 10, name: 'Big', file: Buffer.concat([Buffer.from('<roblox>'), Buffer.alloc(10 * 1024 * 1024 + 9, 32)]).toString('base64') });
  check('a file over the limit', [big.status, big.json.error], [413, 'This file can be up to 10 MB.']);
  check('one the site does not even pass on', (await site('Bengt', 'POST', 'user-assets', { type: 10, file: 'x'.repeat(15 * 1024 * 1024) })).json.error, 'Files can be up to 10 MB.');
  const song = (await site('Ann', 'POST', 'user-assets', { type: 3, name: 'Song', file: mp3(4).toString('base64'), share: true })).json.item;
  const heard = await site(null, 'GET', song.file.slice(5));
  check('a sound', [heard.status, heard.type, heard.bytes.length > 10000], [200, 'audio/mpeg', true]);
  const size = heard.bytes.length;
  const part = async (who, route, range) => { const got = await site(who, 'GET', route, undefined, { Range: range }); return [got.status, got.range, got.bytes.length, got.status !== 206 || got.bytes.equals(heard.bytes.subarray(Number(/\d+/.exec(got.range)[0]), Number(/-(\d+)/.exec(got.range)[1]) + 1))]; };
  const heardAt = song.file.slice(5);
  check('in the parts a browser asks for', [await part(null, heardAt, 'bytes=0-'), await part(null, heardAt, 'bytes=100-199'), await part(null, heardAt, 'bytes=-50'), await part(null, heardAt, `bytes=${size}-`), await part(null, heardAt, 'bytes=x')],
    [[206, `bytes 0-${size - 1}/${size}`, size, true], [206, `bytes 100-199/${size}`, 100, true], [206, `bytes ${size - 50}-${size - 1}/${size}`, 50, true], [416, `bytes */${size}`, 0, true], [200, null, size, true]]);
  const waiting = (await site('Bengt', 'POST', 'user-assets', { type: 3, name: 'Hum', file: mp3(5).toString('base64') })).json.item;
  check('also one that waits, for its maker', [waiting.status, (await part('Bengt', waiting.file.slice(5), 'bytes=10-19')).slice(0, 1), (await part('Ann', waiting.file.slice(5), 'bytes=10-19')).slice(0, 1)], ['pending', [206], [404]]);
  // Taken down, and then the game server is away: nothing is kept for that.
  const seen = [heardAt, `asset-thumb/${item.id}`, now.thumb.slice(5), `look/asset/${item.id}`];
  for (const route of seen) await site('Ann', 'GET', route);
  check('no spare copy of what players made', [...kept.keys()].filter((key) => key.includes('/__edge-stale/') && /21[34]\d{7}/.test(key)), []);
  const { cached } = await import(require('url').pathToFileURL(path.join(__dirname, '..', 'site', 'lib', 'edge.js')).href);
  const ask = async (produce) => { const waits = []; kept.delete('https://site.example/__edge/one'); const got = await cached({ request: new Request('https://site.example/x'), waitUntil: (one) => waits.push(one) }, '/one', produce); await Promise.all(waits); return got.status; };
  const up = async () => ({ status: 200, type: 'text/plain', body: 'one', maxAge: 60 });
  const away = async () => { throw new Error('HTTP 502'); };
  check('other answers have one, until they are gone', [await ask(up), await ask(away), await ask(async () => ({ status: 404, type: 'text/plain', body: 'no', maxAge: 60 })), await ask(away)], [200, 200, 404, 502]);
  const found = (await site('Bengt', 'GET', 'library?category=audio&by=players&search=song')).json;
  check('in the Library', [found.items.map((one) => [one.name, one.creator.name, one.own]), found.more], [[['Song', 'Ann', false]], false]);
  check('taken and put back', [(await site('Bengt', 'POST', `library/${song.id}/take`)).json, (await site('Bengt', 'GET', `library/${song.id}`)).json.item.own, (await site('Bengt', 'DELETE', `library/${song.id}/take`)).json], [{ ok: true }, true, { ok: true }]);
  check('deleted', [(await site('Bengt', 'DELETE', `user-assets/${item.id}`)).json, (await site('Bengt', 'GET', 'user-assets?type=11')).json.items.length], [{ ok: true, kept: false }, 0]);
}

async function serving(where, act) {
  const child = spawn(process.execPath, [path.join(NODE, 'server.js')], {
    env: Object.assign({}, process.env, { RBX2017_ROOT: where, LEGACY_WEB_PORT: String(PORT), LEGACY_WEB_HTTPS_PORT: '0', LEGACY_WEB_HOSTS: '127.0.0.1' }), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  let over = false;
  const end = new Promise((resolve) => child.once('exit', () => { over = true; resolve(); }));
  try {
    // Its own word that it listens: another suite's server may have this port.
    for (let i = 0; !output.includes(`listening on http://127.0.0.1:${PORT}`); i++) {
      if (over || i > 100) throw new Error(`the server did not start:\n${output}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    await act();
  } finally {
    child.kill();
    await end;
    fs.rmSync(where, { recursive: true, force: true });
  }
}

(async () => {
  let made;
  try {
    await modules();
    await limits();
    made = await makeAll();
    oldData();
  } finally {
    global.fetch = realFetch;
    global.Date = RealDate;
    Date.now = realNow;
  }
  await new Promise((resolve) => setTimeout(resolve, 2300)); // what is saved a little later
  const copy = folder('userassets-table');
  fs.cpSync(root, copy, { recursive: true });
  const game = (name, id) => ({ name, file: 'x.rbxlx', enabled: true, version: 1, owner: { userId: id, name }, editors: [] });
  fs.writeFileSync(data('places.json', copy), JSON.stringify({ nextPlaceId: 4000, places: { 3001: game('Maker', made.maker), 3002: game('Other', made.other) } }));
  fs.writeFileSync(data('runner-status.json', copy), JSON.stringify({ updatedAt: new Date().toISOString(), servers: { [GAMES.maker]: { placeId: '3001', state: 'running' }, [GAMES.other]: { placeId: '3002', state: 'running' } } }));
  fs.writeFileSync(data('studio-names.json', copy), JSON.stringify({ 3001: Array.from({ length: 499 }, (_, n) => ({ name: `Images/${n}`, type: 1, target: '5' })), 3002: [{ name: 'Images/x', type: 1, target: made.all.find((one) => one.type === 13 && one.state === 'waiting').image }] }));
  await serving(copy, () => table(made));

  const where = folder('userassets-server');
  fs.writeFileSync(path.join(where, 'config', 'host-key.txt'), `${KEY}\n`);
  fs.writeFileSync(data('places.json', where), JSON.stringify({ nextPlaceId: 3000, places: {} }));
  await serving(where, async () => {
    await server(where);
    await website();
    await keptCopies();
  });
  console.log(`${passed} passed${failed ? `, ${failed} failed` : ''}`);
  process.exitCode = failed ? 1 : 0;
})().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => { fs.rmSync(root, { recursive: true, force: true }); process.exit(); });
