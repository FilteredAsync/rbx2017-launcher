'use strict';

// Checks what games are told about passes, products and items, and what that
// lets a player buy (lib/marketplace.js): prices, free things, things without
// a price, lookups that fail, passes of another universe, catalog items with
// the number of a pass, and what
// lib/gamefixes/ takes off sale or renames. Nothing is asked from Roblox: its
// answers are made up here. Uses a folder of its own and a clock it can move.
//   node tools/marketplace-tests.js

const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-marketplace-'));
process.env.RBX2017_ROOT = root;
for (const dir of ['config', 'Webserver/node/data']) fs.mkdirSync(path.join(root, dir), { recursive: true });

const data = (name) => path.join(root, 'Webserver', 'node', 'data', name);
// As kept before it was noted whether something without a price is free.
const old = (fields) => ({ at: Date.now(), info: Object.assign({ TargetId: 0, ProductType: null, ProductId: 0, Description: '', AssetTypeId: 3, IconImageAssetId: 0 }, fields) });
fs.writeFileSync(data('product-info.json'), JSON.stringify({
  'asset:601': old({ AssetId: 601, Name: 'Old free song', PriceInRobux: null }),
  'asset:602': old({ AssetId: 602, Name: 'Old hat', AssetTypeId: 8, ProductId: 9602, PriceInRobux: 12 }),
  'passes:77': { at: Date.now(), info: [{ id: 603, productId: 9603, name: 'Old off sale pass', description: '', price: 0, icon: 0 }] },
}));

const lib = path.join(__dirname, '..', 'Webserver', 'node', 'lib');
const assets = require(path.join(lib, 'assets.js'));
const gamepatches = require(path.join(lib, 'gamepatches.js'));
const accounts = require(path.join(lib, 'accounts.js'));
const ownership = require(path.join(lib, 'ownership.js'));
const robux = require(path.join(lib, 'robux.js'));
const marketplace = require(path.join(lib, 'marketplace.js'));
const avatars = require(path.join(lib, 'avatarstore.js'));
const catalog = require(path.join(lib, 'catalog.js'));

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}

// --- Roblox's answers -----------------------------------------------------------------------

const item = (id, name, typeId, fields) => Object.assign({ TargetId: id, ProductType: 'User Product', AssetId: id, ProductId: 0, Name: name, Description: '',
  AssetTypeId: typeId, IconImageAssetId: 0, PriceInRobux: null, IsForSale: false, IsPublicDomain: false, IsLimited: false }, fields);
const pass = (id, name, price, productId) => ({ TargetId: id, ProductType: 'Game Pass', AssetId: 0, ProductId: productId, Name: name, Description: '',
  AssetTypeId: 0, IconImageAssetId: id + 5000, PriceInRobux: price, IsForSale: price !== null, IsPublicDomain: false });
const ANSWERS = {
  'assets/501/': item(501, 'Hat', 8, { ProductId: 9501, PriceInRobux: 30, IsForSale: true }),
  'assets/502/': item(502, 'Free hat', 8, { ProductId: 9502, PriceInRobux: 0, IsForSale: true }),
  'assets/503/': item(503, 'Song', 3, { ProductType: null, IsPublicDomain: true }),
  'assets/504/': item(504, 'Off sale hat', 8, { ProductId: 9504 }),
  'assets/505/': item(505, 'Limited hat', 8, { ProductId: 9505, PriceInRobux: 0, IsLimited: true }),
  'assets/506/': item(506, "Somebody's Place", 9, { PriceInRobux: 25, IsForSale: true }),
  'assets/507/': item(507, 'A stranger\'s shirt', 11, { ProductId: 9507, PriceInRobux: 5, IsForSale: true }),
  'assets/508/': item(508, 'Something else', 13, { ProductType: null, IsPublicDomain: true }),
  'assets/601/': item(601, 'Old free song', 3, { ProductType: null, IsPublicDomain: true }),
  'game-passes/507/': pass(507, 'VIP', 150, 8507),
  'game-passes/509/': pass(509, 'Retired pass', null, 8509),
  'universes/77/': { gamePasses: [] },
  'universes/88/': { gamePasses: [
    { id: 511, productId: 8511, displayName: 'Own pass', price: 40, isForSale: true, displayIconImageAssetId: 1 },
    { id: 512, productId: 8512, displayName: 'Own retired pass', price: null, isForSale: false },
    { id: 513, productId: 8513, displayName: 'Does nothing', price: 60, isForSale: true },
  ] },
  'developer-products/701/': item(701, '500 Coins', 0, { ProductId: 701, ProductType: 'Developer Product', PriceInRobux: 45, IsForSale: true }),
  'developer-products/702/': item(702, 'New name', 0, { ProductId: 702, ProductType: 'Developer Product', PriceInRobux: 999, IsForSale: true }),
  'developer-products/703/': item(703, 'Vehicle rent', 0, { ProductId: 703, ProductType: 'Developer Product', PriceInRobux: 20, IsForSale: true }),
  'developer-products/705/': item(705, 'Late', 0, { ProductId: 705, ProductType: 'Developer Product', PriceInRobux: 10, IsForSale: true }),
};
let down = 0; // the HTTP status while Roblox is down (0 also: no connection)
let isDown = false;
let slow = false;
const asked = [];
assets.httpRequest = async (url) => {
  asked.push(url);
  if (slow) await new Promise((resolve) => setTimeout(resolve, 4300));
  if (isDown) return { status: down, body: Buffer.alloc(0) };
  const key = Object.keys(ANSWERS).find((part) => url.includes(`/${part}`));
  return key ? { status: 200, body: Buffer.from(JSON.stringify(ANSWERS[key])) } : { status: 404, body: Buffer.from('{"errors":[]}') };
};
const asks = async (run) => { const before = asked.length; await run(); return asked.length - before; };

gamepatches.sales = () => ({
  passes: new Set([507, 509, 510]),
  offSale: new Set([513, 703]),
  products: new Map([[702, ['2,500 Cash', '2500', 5, 321]], [704, ['Nothing yet', '', null, 0]]]),
});

const RealDate = Date;
let ahead = 0;
global.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [RealDate.now() + ahead])); }
  static now() { return RealDate.now() + ahead; }
};
const later = (seconds) => { ahead += seconds * 1000; };

const seen = (info) => [info.Name, info.PriceInRobux, info.IsForSale, info.IsPublicDomain];
const buyer = { userId: accounts.login('Buyer', 'test-password', '127.0.0.1', 'signup').account.userId };
const form = (fields) => new URLSearchParams(fields).toString();
const buy = async (productId, price, universeIds) => { const result = await marketplace.purchaseAsset(buyer, form({ productId, purchasePrice: price, locationId: 2001 }), universeIds); return [result.success, result.status]; };
const buyProduct = async (productId, price) => { const result = await marketplace.submitPurchase(buyer, form({ productId, expectedUnitPrice: price, placeId: 2001 })); return [result.success, result.status]; };
const spent = async (run) => { const before = robux.balance(buyer.userId); await run(); return before - robux.balance(buyer.userId); };

async function run() {
  // Items: what costs something, what is free, and what is neither.
  check('a hat', seen(await marketplace.assetInfo(501)), ['Hat', 30, true, false]);
  check('a free hat', seen(await marketplace.assetInfo(502)), ['Free hat', 0, true, true]);
  check('a free song', seen(await marketplace.assetInfo(503)), ['Song', 0, true, true]);
  check('off sale', seen(await marketplace.assetInfo(504)), ['Off sale hat', 0, false, false]);
  check('a limited at R$ 0', seen(await marketplace.assetInfo(505)), ['Limited hat', 0, false, false]);
  check('a place, even at a price', seen(await marketplace.assetInfo(506)), ["Somebody's Place", 25, false, false]);
  check('nothing', seen(await marketplace.assetInfo(999)), ['Local Asset 999', 0, false, false]);
  check('buying', [await buy(9501, 30), await buy(9502, 0), await buy(503, 0), await buy(9504, 0), await buy(9505, 0), await buy(506, 25), await buy(999, 0)],
    [[true, 'Bought'], [true, 'Bought'], [true, 'Bought'], [false, 'NotForSale'], [false, 'NotForSale'], [false, 'NotForSale'], [false, 'NotForSale']]);
  check('owned', [501, 502, 503, 504, 505, 506, 999].map((id) => ownership.owns(buyer.userId, id)), [true, true, true, false, false, false, false]);

  // What was kept without saying whether it is free is asked about again.
  check('a song kept earlier', seen(await marketplace.assetInfo(601)), ['Old free song', 0, true, true]);
  check('a hat kept earlier', [await asks(() => marketplace.assetInfo(602)), seen(await marketplace.assetInfo(602))], [0, ['Old hat', 12, true, false]]);
  check('a pass kept earlier', seen(await marketplace.assetInfo(603, [77])), ['Old off sale pass', 0, false, false]);

  // The game's own passes, by its universe.
  check('own pass', seen(await marketplace.assetInfo(511, [88])), ['Own pass', 40, true, false]);
  check('own pass, off sale', seen(await marketplace.assetInfo(512, [88])), ['Own retired pass', 0, false, false]);
  check('for the game page', (await marketplace.universePasses(88)).map((entry) => entry.price), [40, null, 60]);

  // Passes of another universe, known to be passes.
  const vip = await marketplace.assetInfo(507, [88]);
  check('a pass, not the shirt', seen(vip), ['VIP', 150, true, false]);
  check('its numbers', [vip.TargetId, vip.AssetId, vip.ProductId, vip.AssetTypeId, vip.ProductType, marketplace.passIcon(507)], [507, 507, 8507, 34, 'Game Pass', '5507']);
  check('off sale', seen(await marketplace.assetInfo(509)), ['Retired pass', 0, false, false]);
  const unknown = await marketplace.assetInfo(510);
  check('no pass has that ID', [seen(unknown), unknown.AssetTypeId], [['Game Pass 510', 0, false, false], 34]);
  check('any other ID is the item it always was', [seen(await marketplace.assetInfo(508)), asked.some((url) => url.includes('game-passes/508/'))], [['Something else', 0, true, true], false]);
  check('bought as that pass', [await spent(async () => check('buy it', await buy(8507, 150), [true, 'Bought'])), ownership.owns(buyer.userId, 507)], [150, true]);

  // Off sale in lib/gamefixes/.
  check('a pass nobody hands over', seen(await marketplace.assetInfo(513, [88])), ['Does nothing', 60, false, false]);
  check('a product nobody hands over', seen(await marketplace.productInfo(703)), ['Vehicle rent', 20, false, false]);
  check('neither can be bought', [await buy(8513, 60, [88]), await buyProduct(703, 20), ownership.owns(buyer.userId, 513)], [[false, 'NotForSale'], [false, 'NotForSale'], false]);

  // Products.
  check('a product', seen(await marketplace.productInfo(701)), ['500 Coins', 45, true, false]);
  const cash = await marketplace.productInfo(702);
  check('as its game knows it', [seen(cash), cash.Description, cash.IconImageAssetId], [['2,500 Cash', 5, true, false], '2500', 321]);
  check('known without a price', seen(await marketplace.productInfo(704)), ['Nothing yet', 0, false, false]);
  check('the packs of place 1818', seen(await marketplace.productInfo(25386984)), ['$500', 9, true, false]);
  robux.adjust(buyer.userId, 1000);
  check('costs that price', await spent(async () => check('buy it', await buyProduct(702, 5), [true, 'Bought'])), 5);
  check('no such product', [seen(await marketplace.productInfo(460)), await buyProduct(460, 0)], [['Product 460', 0, false, false], [false, 'NotForSale']]);
  check('Roblox said so, so it is not asked at once', await asks(async () => { later(120); await marketplace.productInfo(460); }), 0);
  check('but again after a while', await asks(async () => { later(600); await marketplace.productInfo(460); }), 1);

  // Roblox does not answer: nothing is given away, and it is asked again soon.
  for (const status of [0, 429, 503]) {
    isDown = true;
    down = status;
    const id = 710 + status;
    ANSWERS[`developer-products/${id}/`] = Object.assign({}, ANSWERS['developer-products/705/'], { ProductId: id });
    check(`down (${status})`, [seen(await marketplace.productInfo(id)), await buyProduct(id, 0)], [[`Product ${id}`, 0, false, false], [false, 'NotForSale']]);
    isDown = false;
    check('not at once', (await marketplace.productInfo(id)).IsForSale, false);
    later(61);
    check('a minute later', seen(await marketplace.productInfo(id)), ['Late', 10, true, false]);
  }
  // A known price outlasts it.
  later(8 * 24 * 3600);
  isDown = true;
  check('down, a week later', [seen(await marketplace.assetInfo(501)), seen(await marketplace.assetInfo(502)), seen(await marketplace.assetInfo(507))],
    [['Hat', 30, true, false], ['Free hat', 0, true, true], ['VIP', 150, true, false]]);
  isDown = false;

  // Old things with the number of a pass of a game here: nobody has the pass for them.
  const old2009 = { ProductId: 0, PriceInRobux: 5, IsForSale: true, Created: '2009-01-01T00:00:00Z' };
  for (const [id, name] of [[511, 'Shirt 511'], [514, 'Shirt 514'], [516, 'Shirt 516']]) ANSWERS[`assets/${id}/`] = item(id, name, 11, old2009);
  ANSWERS['assets/515/'] = item(515, 'Free model', 10, { ProductType: null, IsPublicDomain: true });
  ANSWERS['universes/99/'] = { gamePasses: [515, 516].map((id) => ({ id, productId: 8000 + id, displayName: `Pass ${id}`, price: 400, isForSale: true })) };
  assets.httpGetJson = async (url) => { const answer = await assets.httpRequest(url); return answer.status === 200 ? JSON.parse(answer.body.toString()) : null; };
  const place = (universeId) => ({ name: 'Game', file: 'x.rbxlx', enabled: true, version: 1, universeId });
  fs.writeFileSync(data('places.json'), JSON.stringify({ nextPlaceId: 3000, places: { 2001: place('88'), 2002: place('99') } }));
  later(11);
  robux.adjust(buyer.userId, 1000);
  const fromCatalog = async (id) => { const result = await catalog.buyAsset(buyer, String(id), 5); return result.error || 'bought'; };
  check('a shirt, and two with the number of a pass', [await fromCatalog(514), await fromCatalog(511), await fromCatalog(516)], ['bought', 'This item is not sold here.', 'This item is not sold here.']);
  check('their price', [(await catalog.itemInfo('514')).price, (await catalog.itemInfo('511')).price, (await catalog.itemInfo('516')).price], [5, null, null]);
  const pack = async (...ids) => { const result = await catalog.buyBundle(buyer, { id: `9${ids[0]}`, name: 'Pack', price: 5, items: ids.map((id) => ({ id: String(id) })) }, 5); return result.error || 'bought'; };
  check('nor in a package', [await pack(514, 516), await pack(514)], ['This package is not sold here.', 'bought']);
  check('not free in somebody\'s own game', [seen(await marketplace.assetInfo(515, [88])), await buy(515, 0, [88])], [['Free model', 0, false, false], [false, 'NotForSale']]);
  check('in its own game it is the pass', seen(await marketplace.assetInfo(515, [99])), ['Pass 515', 400, true, false]);
  avatars.set(buyer.userId, { bodyColors: Object.fromEntries(avatars.COLOR_KEYS.map((key) => [key, 1])), assets: [{ id: '511', typeId: 11, name: 'x' }] }, 'edited');
  check('worn, it is still not the pass', [ownership.owns(buyer.userId, 511), catalog.owns(buyer.userId, 511), ownership.owns(buyer.userId, 516)], [false, true, false]);
  check('bought as the pass, it is', [await buy(8511, 40, [88]), ownership.owns(buyer.userId, 511)], [[true, 'Bought'], true]);
  fs.unlinkSync(data('places.json'));

  // Too slow for the game that asks; the answer is there the next time.
  slow = true;
  const late = marketplace.productInfo(705);
  check('slow', seen(await late), ['Product 705', 0, false, false]);
  slow = false;
  await new Promise((resolve) => setTimeout(resolve, 600));
  check('then known', [await asks(() => marketplace.productInfo(705)), seen(await marketplace.productInfo(705))], [0, ['Late', 10, true, false]]);

  // After a restart the pass is still found by its ProductId.
  await new Promise((resolve) => setTimeout(resolve, 2200));
  delete require.cache[require.resolve(path.join(lib, 'marketplace.js'))];
  const other = { userId: accounts.login('Other', 'test-password', '127.0.0.1', 'signup').account.userId };
  const again = require(path.join(lib, 'marketplace.js'));
  const result = await again.purchaseAsset(other, form({ productId: 8507, purchasePrice: 150, locationId: 2001 }), []);
  check('after a restart', [result.success, result.assetId, ownership.owns(other.userId, 507)], [true, 507, true]);
}

// After lib/robux.js, which still saves as the process ends.
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));

run().then(() => {
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}).catch((error) => { console.error(error); process.exit(1); });
