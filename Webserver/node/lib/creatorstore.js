'use strict';

// Game passes and developer products players make for their own games (the
// website's Develop page, lib/creatorapi.js), and what their sales pay.
//
//   data/creator-items.json  { nextId, items: { "<id>": { kind: "pass"|"product", placeId, name,
//                              description, price, forSale, icon: "png"|"jpg"|null, by, createdAt,
//                              updatedAt, sales, revenue } } }
//   data/creator-sales.json  { sales: [{ id, at, itemId, kind (or "access": lib/gameaccess.js, "asset": lib/userassets.js), name, placeId, buyer, owner, price, net, paidAt, dropped }] }
//   data/creator-icons/<id>.png|jpg
//
// Item IDs start at 2100000000: above every asset ID of 2017 and still a
// number the engine can hold (below 2^31); from 2130000000 on they belong to
// lib/userassets.js. The same number is the item's
// product ID and its icon's asset ID, so scripts use it as they would on
// Roblox (MarketplaceService, UserOwnsGamePassAsync, ProcessReceipt).
//
// Money, as in 2017: the game's owner gets 70% of the price, 3 days after
// the sale (pending until then); the other 30% is the platform's cut and
// leaves the economy, which is what keeps Robux worth something. An owner
// buying in their own game gets nothing back, and neither do they for a buyer
// who is not in that game (accounts made only to send Robux on). Clothes are
// bought outside of games too: their maker is paid once the buyer has played
// as much as an invited player has to (lib/robux.js), and gets nothing when that
// takes a month ("dropped": what it would have been). A product counts as sold when
// the game has granted it (lib/marketplace.js refunds it otherwise). Items
// of re-uploaded Roblox games are Roblox's own (lib/marketplace.js) and pay
// nobody. config/server.json can change it: "creator": { "share": 0.7, "pendingDays": 3 }.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const core = require('./core');
const accounts = require('./accounts');
const places = require('./places');
const robux = require('./robux');

const DATA = core.rootPath('Webserver', 'node', 'data');
const ITEMS = path.join(DATA, 'creator-items.json');
const SALES = path.join(DATA, 'creator-sales.json');
const ICONS = path.join(DATA, 'creator-icons');
const FIRST_ID = 2100000000;
const LAST_ID = 2129999999;
const MAX_ITEMS = 100; // per game and kind
const MAX_PRICE = 1000000;
const MAX_ICON = 1024 * 1024;
const KEEP_SALES_MS = 400 * 24 * 3600 * 1000;
const DAY = 24 * 3600 * 1000;
const BUYER_WAIT = 30 * DAY; // how long a buyer of clothes has to play that much

let items = null;
let sales = null;

function loadItems() {
  if (items) return items;
  const data = core.readJsonFile(ITEMS) || {};
  items = { nextId: Math.max(FIRST_ID, Number(data.nextId) || 0), items: data.items && typeof data.items === 'object' ? data.items : {} };
  for (const id of Object.keys(items.items)) items.nextId = Math.max(items.nextId, Number(id) + 1);
  return items;
}

function loadSales() {
  if (sales) return sales;
  const data = core.readJsonFile(SALES) || {};
  sales = Array.isArray(data.sales) ? data.sales : [];
  return sales;
}

function write(file, value) {
  fs.mkdirSync(DATA, { recursive: true });
  if (!core.writeFileAtomic(file, `${JSON.stringify(value)}\n`)) throw new Error(`could not save ${path.basename(file)}`);
}
const saveItems = () => write(ITEMS, items);
const saveSales = () => write(SALES, { sales });

function rules() {
  const given = (core.readJsonFile(core.rootPath('config', 'server.json')) || {}).creator || {};
  const share = Number(given.share);
  const days = Number(given.pendingDays);
  const { inviteMinutes, inviteDays } = robux.rules();
  return { share: share >= 0 && share <= 1 ? share : 0.7, pendingDays: days >= 0 && days <= 60 ? days : 3, buyer: { minutes: inviteMinutes, days: inviteDays, within: BUYER_WAIT / DAY } };
}

const isItem = (id) => Number(id) >= FIRST_ID && Boolean(loadItems().items[String(Number(id))]);

function get(id) {
  const item = loadItems().items[String(Number(id))];
  return item ? Object.assign({ id: Number(id) }, item) : null;
}

const itemsOf = (placeId, kind = null) => Object.entries(loadItems().items)
  .filter(([, item]) => item.placeId === String(placeId) && (!kind || item.kind === kind))
  .map(([id, item]) => Object.assign({ id: Number(id) }, item))
  .sort((a, b) => b.id - a.id);

// The game's owner now: { userId, name } or null.
function ownerOf(placeId) {
  const place = places.exists() ? places.get(places.universeOf(placeId)) : null;
  return place && place.owner && accounts.byUserId(place.owner.userId) ? place.owner : null;
}

// As Roblox's own product info (lib/marketplace.js forSale adds the rest).
function info(id) {
  const item = get(id);
  if (!item) return null;
  const owner = ownerOf(item.placeId) || { userId: 0, name: '' };
  const account = accounts.byUserId(owner.userId);
  return {
    TargetId: item.id, ProductType: item.kind === 'pass' ? 'Game Pass' : 'Developer Product', AssetId: item.kind === 'pass' ? item.id : 0,
    ProductId: item.id, Name: item.name, Description: item.description, AssetTypeId: item.kind === 'pass' ? 34 : 0,
    Creator: { Id: owner.userId, Name: account ? account.name : owner.name, CreatorType: 'User', CreatorTargetId: owner.userId },
    IconImageAssetId: item.icon ? item.id : 0, Created: item.createdAt, Updated: item.updatedAt, PriceInRobux: item.price,
  };
}

// --- making and changing them ------------------------------------------------------------

const oneLine = (text, max) => String(text === undefined || text === null ? '' : text).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanText = (text, max) => String(text || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim().slice(0, max);

function readIcon(value) {
  const bytes = Buffer.from(String(value).replace(/^data:image\/[a-z]+;base64,/, ''), 'base64');
  if (bytes.length > MAX_ICON) return { error: 'Pictures can be up to 1 MB.' };
  if (bytes.length > 8 && bytes.readUInt32BE(0) === 0x89504e47) return { bytes, type: 'png' };
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { bytes, type: 'jpg' };
  return { error: 'Use a PNG or JPG picture.' };
}

// The given fields, checked -> { fields, icon } or { error }
function readFields(body, by, placeId, isNew) {
  const { say } = require('./moderation');
  const where = { source: 'game page', placeId };
  const fields = {};
  if (isNew || body.name !== undefined) {
    const name = oneLine(body.name, 50);
    if (!name) return { error: 'Give it a name.' };
    fields.name = say(by, name, where);
  }
  if (body.description !== undefined) fields.description = say(by, cleanText(body.description, 1000), where);
  if (isNew || body.price !== undefined) {
    const price = Number(body.price);
    if (!Number.isInteger(price) || price < 1 || price > MAX_PRICE) return { error: `Prices are R$ 1 to ${MAX_PRICE.toLocaleString('en-US')}.` };
    fields.price = price;
  }
  if (body.forSale !== undefined) fields.forSale = Boolean(body.forSale);
  let icon = null;
  if (body.icon) {
    icon = readIcon(body.icon);
    if (icon.error) return icon;
    fields.icon = icon.type;
  }
  return { fields, icon };
}

function storeIcon(id, icon) {
  fs.mkdirSync(ICONS, { recursive: true });
  for (const type of ['png', 'jpg']) if (type !== icon.type) fs.rmSync(path.join(ICONS, `${id}.${type}`), { force: true });
  if (!core.writeFileAtomic(path.join(ICONS, `${id}.${icon.type}`), icon.bytes)) throw new Error('could not save the picture');
}

// -> { item } or { error }
function create(placeId, by, body) {
  const kind = body.kind === 'product' ? 'product' : body.kind === 'pass' ? 'pass' : null;
  if (!kind) return { error: 'A game pass or a developer product?' };
  const data = loadItems();
  if (itemsOf(placeId, kind).length >= MAX_ITEMS) return { error: `A game can have up to ${MAX_ITEMS} of these.` };
  if (data.nextId > LAST_ID) return { error: 'No item IDs left.' };
  const read = readFields(body, by, placeId, true);
  if (read.error) return read;
  const id = data.nextId;
  const at = new Date().toISOString();
  if (read.icon) storeIcon(id, read.icon);
  data.nextId++;
  data.items[String(id)] = Object.assign({
    kind, placeId: String(placeId), name: '', description: '', price: 0, forSale: true, icon: null, by: Number(by),
    createdAt: at, updatedAt: at, sales: 0, revenue: 0,
  }, read.fields);
  saveItems();
  return { item: get(id) };
}

function update(id, by, body) {
  const item = loadItems().items[String(Number(id))];
  if (!item) return { error: 'No such item.' };
  const read = readFields(body, by, item.placeId, false);
  if (read.error) return read;
  if (read.icon) storeIcon(Number(id), read.icon);
  Object.assign(item, read.fields, { updatedAt: new Date().toISOString() });
  saveItems();
  return { item: get(id) };
}

// -> { file, type } or null
function icon(id) {
  const item = get(id);
  if (!item || !item.icon) return null;
  const file = path.join(ICONS, `${item.id}.${item.icon}`);
  return core.isFile(file) ? { file, type: item.icon === 'png' ? 'image/png' : 'image/jpeg' } : null;
}

// --- sales ------------------------------------------------------------------------------------

// Whether the player is in the game (any of its places): by the last join its
// server confirmed, or its player list now.
let onlineNow = null; // () => [{ userId, placeId }], from lib/launcherapi.js
const playersFrom = (fn) => { onlineNow = fn; };
const rootOf = (placeId) => String(places.universeOf(placeId) || placeId);
function isIn(userId, placeId) {
  const root = rootOf(placeId);
  const last = require('./games').joinedPlace(userId);
  if (last && rootOf(last) === root) return true;
  return Boolean(onlineNow) && onlineNow().some((player) => player.userId === Number(userId) && rootOf(player.placeId) === root);
}

// Someone bought an item (a pass they own now, a product the game granted).
function sold(id, buyerId, price) {
  const item = loadItems().items[String(Number(id))];
  if (!item || !(price > 0)) return;
  const owner = ownerOf(item.placeId);
  const mine = Boolean(owner && owner.userId === Number(buyerId));
  const net = owner && !mine && isIn(buyerId, item.placeId) ? Math.floor(price * rules().share + 1e-6) : 0;
  loadSales().push({
    id: crypto.randomBytes(6).toString('hex'), at: new Date().toISOString(), itemId: Number(id), kind: item.kind, name: item.name,
    placeId: item.placeId, buyer: Number(buyerId), owner: owner ? owner.userId : 0, price, net, paidAt: null,
  });
  item.sales = (item.sales || 0) + 1;
  item.revenue = (item.revenue || 0) + net;
  saveSales();
  saveItems();
}

// A paid game's buyer played it for the first time (lib/gameaccess.js): sold
// like a pass, under the game's own ID.
function soldAccess(placeId, buyerId, price) {
  const owner = ownerOf(placeId);
  if (!owner || !(price > 0)) return;
  const net = owner.userId === Number(buyerId) ? 0 : Math.floor(price * rules().share + 1e-6);
  loadSales().push({
    id: crypto.randomBytes(6).toString('hex'), at: new Date().toISOString(), itemId: Number(placeId), kind: 'access', name: 'Game access',
    placeId: String(placeId), buyer: Number(buyerId), owner: owner.userId, price, net, paidAt: null,
  });
  saveSales();
}

// Clothes a player made were bought (lib/userassets.js) -> the maker's part.
function soldAsset({ id, name, owner, buyer, price }) {
  if (!(price > 0)) return 0;
  const net = Number(owner) === Number(buyer) ? 0 : Math.floor(price * rules().share + 1e-6);
  loadSales().push({
    id: crypto.randomBytes(6).toString('hex'), at: new Date().toISOString(), itemId: Number(id), kind: 'asset', name,
    placeId: '', buyer: Number(buyer), owner: Number(owner), price, net, paidAt: null,
  });
  saveSales();
  return net;
}

// Something was taken down: whoever paid for it in the last days, before its
// maker was paid, gets their Robux back. -> { sales, net, robux, buyers: [userId] }
function refund(id) {
  const back = loadSales().filter((sale) => sale.kind === 'asset' && sale.itemId === Number(id) && !sale.paidAt);
  if (!back.length) return { sales: 0, net: 0, robux: 0, buyers: [] };
  // Out of the list and saved first: a crash in between must not pay twice.
  const before = sales;
  sales = sales.filter((sale) => !back.includes(sale));
  try { saveSales(); } catch (error) { sales = before; throw error; }
  for (const sale of back) if (accounts.byUserId(sale.buyer)) robux.credit(sale.buyer, sale.price, `Refund: ${sale.name}`);
  return { sales: back.length, net: back.reduce((sum, sale) => sum + sale.net, 0), robux: back.reduce((sum, sale) => sum + sale.price, 0), buyers: back.map((sale) => sale.buyer) };
}

// Whether a buyer is somebody who plays here, not an account made to send
// Robux on. true for good once it is.
const players = new Set();
function hasPlayed(userId) {
  if (players.has(userId)) return true;
  const { inviteMinutes, inviteDays } = robux.rules();
  const { minutes, days } = require('./analytics').played(userId);
  if (minutes < inviteMinutes || days < inviteDays) return false;
  players.add(userId);
  return true;
}
const awaitsBuyer = (sale) => sale.kind === 'asset' && sale.net > 0 && !hasPlayed(sale.buyer);

// Pays what has been pending long enough (every minute, lib/launcherapi.js).
function payOut() {
  const due = Date.now() - rules().pendingDays * DAY;
  const list = loadSales();
  const byOwner = new Map();
  for (const sale of list) {
    if (sale.paidAt || Date.parse(sale.at) > due) continue;
    if (awaitsBuyer(sale)) {
      if (Date.parse(sale.at) > Date.now() - BUYER_WAIT) continue;
      require('./userassets').unpaid(sale.itemId, sale.net);
      sale.dropped = sale.net;
      sale.net = 0;
    }
    if (!byOwner.has(sale.owner)) byOwner.set(sale.owner, []);
    byOwner.get(sale.owner).push(sale);
  }
  const oldest = Date.now() - KEEP_SALES_MS;
  const kept = list.filter((sale) => !sale.paidAt || Date.parse(sale.at) >= oldest);
  if (!byOwner.size && kept.length === list.length) return;
  const at = new Date().toISOString();
  for (const [owner, group] of byOwner) {
    const total = group.reduce((sum, sale) => sum + sale.net, 0);
    // Marked and saved first: a crash in between must not pay twice.
    for (const sale of group) sale.paidAt = at;
    saveSales();
    if (total > 0 && accounts.byUserId(owner)) robux.credit(owner, total, group.length === 1 ? `Sold ${group[0].name}` : `${group.length} ${group.every((sale) => sale.kind === 'asset') ? 'item' : 'game'} sales`);
  }
  if (kept.length !== list.length) {
    sales = kept;
    saveSales();
  }
}

const salesOf = (test) => loadSales().filter(test);
const pendingOf = (userId) => salesOf((sale) => sale.owner === Number(userId) && !sale.paidAt);

module.exports = { playersFrom, rules, isItem, get, info, itemsOf, ownerOf, create, update, icon, sold, soldAccess, soldAsset, refund, payOut, awaitsBuyer, salesOf, pendingOf, FIRST_ID };
