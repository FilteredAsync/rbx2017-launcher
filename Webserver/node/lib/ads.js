'use strict';

// User Ads, like 2017 Roblox: a player makes a banner for one of their games,
// a catalog item or a group, an admin approves it, and then the player bids
// Robux to run it for a day. Ads of a size take turns by that day's bid, so a
// bigger bid is shown more often. The Robux is spent (it leaves the economy,
// lib/robux.js); no one earns it. The server counts how often each is shown
// and clicked. No ad network and no tracking of players.
//
//   data/ads.json   { ads: [{ id, userId, title, size, image:"png"|"jpg"|"gif", imageAt,
//                     target:{kind:"game"|"item"|"group", id}, status:"pending"|"approved"|"rejected",
//                     reason, reviewedBy, reviewedAt, bids:{ "YYYY-MM-DD": robux }, spent,
//                     createdAt, days:{ "YYYY-MM-DD":[shown,clicked] } }] }
//   data/ads/<id>.<ext>
//
// Serving (the website edge and the launcher, through creatorapi.js):
//   GET  /api/(launcher/)ads?size=&where=site|launcher -> { ad } (null: nothing)
//   GET  /api/(launcher/)ads/<id>/image     POST .../click
// Making and running them (creatorapi.js, signed in):
//   GET  ads/mine      POST ads   POST ads/<id>/run {amount, days}   DELETE ads/<id>
// Approving (lib/manageapi.js, /manage):
//   GET /api/manage/posters   POST /api/manage/posters/<id> {approve|reject, reason}   DELETE .../<id>

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const core = require('./core');

const DATA = core.rootPath('Webserver', 'node', 'data');
const FILE = path.join(DATA, 'ads.json');
const DIR = path.join(DATA, 'ads');
const SIZES = { leaderboard: [728, 90], skyscraper: [160, 600], rectangle: [300, 250] };
const KINDS = ['game', 'item', 'group'];
const MAX_IMAGE = 1024 * 1024;
const MAX_ADS = 50; // per creator
const MIN_BID = 10; // Robux a day
const MAX_BID = 100000;
const MAX_DAYS = 30; // days one "run" can cover
const TYPES = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif' };

let cache = null;
let dirty = false;

function load() {
  if (!cache) {
    const data = core.readJsonFile(FILE) || {};
    cache = Array.isArray(data.ads) ? data.ads.filter((ad) => ad && ad.id && SIZES[ad.size]) : [];
  }
  return cache;
}

function save() {
  fs.mkdirSync(DATA, { recursive: true });
  if (!core.writeFileAtomic(FILE, `${JSON.stringify({ ads: load() })}\n`)) throw new Error('could not save the ads');
  dirty = false;
}
// Impression and click counts are written once a minute, not on every view.
const timer = setInterval(() => { if (dirty) try { save(); } catch (error) { /* next minute */ } }, 60 * 1000);
if (timer.unref) timer.unref();

const today = () => new Date().toISOString().slice(0, 10);
const find = (id) => load().find((ad) => ad.id === String(id)) || null;
const bidToday = (ad) => (ad.status === 'approved' && ad.bids && Number(ad.bids[today()])) || 0;

function count(ad, index) {
  if (!ad.days || typeof ad.days !== 'object') ad.days = {};
  const day = ad.days[today()] || (ad.days[today()] = [0, 0]);
  day[index]++;
  for (const name of Object.keys(ad.days).sort().slice(0, -120)) delete ad.days[name];
  dirty = true;
}

// The target as the launcher and website follow it (lib/creator.js adOf):
// game/group/item lead to that page.
const linkOf = (ad) => (ad.target && KINDS.includes(ad.target.kind) ? { kind: ad.target.kind, id: String(ad.target.id) } : null);
const imageUrl = (ad) => `/api/launcher/ads/${ad.id}/image?v=${ad.imageAt}`;

// Not for a game that went private or off, nor for something a player made
// that was taken down, deleted or taken off sale.
function isOpen(target) {
  if (!target) return true;
  if (target.kind === 'game') return require('./gameaccess').isPublic(target.id);
  if (target.kind !== 'item') return true;
  try {
    const userassets = require('./userassets');
    const item = userassets.known(target.id) ? userassets.catalogInfo(target.id) : { price: 0 };
    return Boolean(item && item.price !== null);
  } catch (error) {
    return false;
  }
}

// One running ad of a size, chosen by today's bid. where is kept for older
// callers; a User Ad shows on the website and the launcher both. A page that
// says so (reports) tells the server itself once the ad is on screen (seen);
// for older ones being handed the ad counts as shown.
function pick(size, where, reports = false) {
  const list = load().filter((ad) => ad.size === size && bidToday(ad) > 0 && ad.image && isOpen(ad.target));
  const total = list.reduce((sum, ad) => sum + bidToday(ad), 0);
  if (!total) return null;
  let left = Math.random() * total;
  const ad = list.find((entry) => (left -= bidToday(entry)) < 0) || list[list.length - 1];
  if (!ad) return null;
  if (!reports) count(ad, 0);
  return { id: ad.id, size: ad.size, image: imageUrl(ad), link: linkOf(ad), title: ad.title };
}

function seen(id) {
  const ad = find(id);
  if (ad && bidToday(ad) > 0) count(ad, 0);
  return Boolean(ad);
}

function click(id) {
  const ad = find(id);
  if (ad && bidToday(ad) > 0) count(ad, 1);
  return Boolean(ad);
}

function image(id) {
  const ad = find(id);
  const file = ad && ad.image ? path.join(DIR, `${ad.id}.${ad.image}`) : null;
  return file && core.isFile(file) ? { file, type: TYPES[ad.image] } : null;
}

// --- the picture --------------------------------------------------------------------------

// The picture's type and size from its first bytes, or null.
function readImage(bytes) {
  if (bytes.length > 24 && bytes.readUInt32BE(0) === 0x89504e47) return { type: 'png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  if (bytes.length > 10 && bytes.toString('latin1', 0, 4) === 'GIF8') return { type: 'gif', width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff;) {
      const marker = bytes[at + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { type: 'jpg', width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
      at += 2 + bytes.readUInt16BE(at + 2);
    }
  }
  return null;
}

// Saves body.image for an ad of this size -> { type } or { error }.
function saveImage(ad, body) {
  const bytes = Buffer.from(String(body.image).replace(/^data:image\/[a-z]+;base64,/, ''), 'base64');
  if (bytes.length > MAX_IMAGE) return { error: 'Pictures can be up to 1 MB.' };
  const found = readImage(bytes);
  if (!found) return { error: 'Use a PNG, JPG or GIF picture.' };
  const [width, height] = SIZES[ad.size];
  if (Math.abs(found.width / found.height - width / height) > (width / height) * 0.03 || found.width < width) {
    return { error: `That picture is ${found.width} x ${found.height}. It has to be ${width} x ${height}.` };
  }
  fs.mkdirSync(DIR, { recursive: true });
  if (!core.writeFileAtomic(path.join(DIR, `${ad.id}.${found.type}`), bytes)) return { error: 'Could not save the picture.' };
  if (ad.image && ad.image !== found.type) fs.rmSync(path.join(DIR, `${ad.id}.${ad.image}`), { force: true });
  return { type: found.type };
}

// --- the target -------------------------------------------------------------------------------

// The game, item or group an ad points to -> { target, name } or { error }.
// The name is for the create page and the approval queue.
function readTarget(target) {
  const given = target && typeof target === 'object' ? target : {};
  const kind = given.kind;
  const id = String(given.id || '');
  if (!KINDS.includes(kind)) return { error: 'Advertise a game, a catalog item or a group.' };
  if (!/^\d{1,15}$/.test(id)) return { error: 'Which one? Type its ID.' };
  try {
    if (kind === 'game') {
      const places = require('./places');
      const place = places.exists() ? places.get(id) : null;
      if (!place) return { error: 'No game here has that ID.' };
      return { target: { kind, id }, name: place.name || `Place ${id}` };
    }
    if (kind === 'item') {
      const made = require('./userassets').get(id);
      const item = made ? (made.forSale && made.status === 'approved' && made) : require('./creatorstore').get(id);
      if (!item) return { error: 'No catalog item has that ID.' };
      return { target: { kind, id }, name: item.name || `Item ${id}` };
    }
    const group = require('./groups').get(id);
    if (!group) return { error: 'No group has that ID.' };
    return { target: { kind, id }, name: group.name || `Group ${id}` };
  } catch (error) {
    return { error: 'Could not look that up. Try again.' };
  }
}

function targetName(ad) {
  if (!ad.target) return '';
  const read = readTarget(ad.target);
  return read.name || `${ad.target.kind} ${ad.target.id}`;
}

// --- views ----------------------------------------------------------------------------------

function stats(ad) {
  const sum = (index) => Object.values(ad.days || {}).reduce((total, day) => total + day[index], 0);
  return { impressions: sum(0), clicks: sum(1) };
}

// For the creator (their own ad).
function mineView(ad) {
  return Object.assign({
    id: ad.id, title: ad.title, size: ad.size, image: imageUrl(ad), target: ad.target, targetName: targetName(ad),
    status: ad.status, reason: ad.reason || '', createdAt: ad.createdAt,
    bidToday: bidToday(ad), running: bidToday(ad) > 0 && isOpen(ad.target), spent: ad.spent || 0,
    bids: ad.bids || {}, days: ad.days || {},
  }, stats(ad));
}

// For /manage (every ad, with who made it).
function adminView(ad) {
  let name = `User ${ad.userId}`;
  try { const account = require('./accounts').byUserId(ad.userId); if (account) name = account.name; } catch (error) { /* keep the id */ }
  return Object.assign(mineView(ad), { userId: ad.userId, by: name, reviewedAt: ad.reviewedAt || null });
}

const list = () => load().slice().sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || String(b.createdAt).localeCompare(String(a.createdAt))).map(adminView);
const mine = (userId) => load().filter((ad) => ad.userId === Number(userId)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map(mineView);

// --- making and running (the creator) -----------------------------------------------------------

// A new ad (pending approval). body: { title, size, target, image }. by: userId.
function create(by, body) {
  if (!(Number(by) > 0)) return { error: 'Sign in to make an ad.' };
  if (load().filter((ad) => ad.userId === Number(by)).length >= MAX_ADS) return { error: `You can have up to ${MAX_ADS} ads.` };
  if (!SIZES[String(body.size)]) return { error: 'Pick a size.' };
  const target = readTarget(body.target);
  if (target.error) return target;
  if (target.target.kind === 'game' && !isOpen(target.target)) return { error: 'That game is private.' };
  // The title is public once it runs, so it is filtered and can be flagged.
  let title = String(body.title || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  try { title = require('./moderation').say(by, title, { source: 'ad' }); } catch (error) { /* filter off */ }
  if (!title) return { error: 'Give the ad a title.' };
  const ad = {
    id: crypto.randomBytes(6).toString('hex'), userId: Number(by), title, size: String(body.size),
    target: target.target, status: 'pending', bids: {}, spent: 0, createdAt: new Date().toISOString(), days: {},
  };
  if (!body.image) return { error: 'Add a picture.' };
  const saved = saveImage(ad, body);
  if (saved.error) return saved;
  ad.image = saved.type;
  ad.imageAt = Date.now().toString(36);
  load().push(ad);
  save();
  return { ad: mineView(ad) };
}

// Runs an approved ad: bids body.amount Robux a day for body.days days from
// today, charged now. -> { ad, balance } or { error }.
function run(by, id, body) {
  const ad = find(id);
  if (!ad || ad.userId !== Number(by)) return { error: 'That ad is gone.', status: 404 };
  if (ad.status !== 'approved') return { error: ad.status === 'pending' ? 'This ad is still waiting to be approved.' : 'This ad was turned down.' };
  if (!isOpen(ad.target)) return { error: ad.target.kind === 'game' ? 'That game is private.' : 'That item is not for sale.' };
  const amount = Math.floor(Number(body.amount));
  const days = Math.min(MAX_DAYS, Math.max(1, Math.floor(Number(body.days) || 1)));
  if (!(amount >= MIN_BID)) return { error: `Bid at least R$ ${MIN_BID} a day.` };
  if (amount > MAX_BID) return { error: `The most a day is R$ ${MAX_BID}.` };
  const robux = require('./robux');
  const cost = amount * days;
  const paid = robux.charge(by, cost, `Ran the ad "${ad.title}"`);
  if (!paid.ok) return { error: `You need R$ ${cost} to run this (${days === 1 ? '' : `${days} days x `}R$ ${amount}). You have R$ ${paid.balance}.`, balance: paid.balance };
  const start = new Date();
  for (let day = 0; day < days; day++) {
    const date = new Date(start.getTime() + day * 86400000).toISOString().slice(0, 10);
    ad.bids[date] = (Number(ad.bids[date]) || 0) + amount;
  }
  ad.spent = (ad.spent || 0) + cost;
  // Keep only the last and the days ahead.
  for (const date of Object.keys(ad.bids)) if (date < today()) delete ad.bids[date];
  save();
  return { ad: mineView(ad), balance: paid.balance };
}

// A creator deleting their own ad (the past days it ran are forgotten too).
function removeMine(by, id) {
  const ad = find(id);
  if (!ad || ad.userId !== Number(by)) return false;
  return remove(id);
}

// --- approving (an admin) --------------------------------------------------------------------

// approve: true or false (rejected, with a reason). by: admin userId. was: the
// status the admin saw; another admin may have been faster.
function review(id, approve, reason, by, was) {
  const ad = find(id);
  if (!ad) return { error: 'That ad is gone.', status: 404 };
  if (was && was !== ad.status) return { error: `Someone ${ad.status === 'approved' ? 'approved' : 'turned down'} this ad already.`, status: 409 };
  ad.status = approve ? 'approved' : 'rejected';
  ad.reason = approve ? '' : String(reason || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  ad.reviewedBy = Number(by) || null;
  ad.reviewedAt = new Date().toISOString();
  if (!approve) ad.bids = {}; // a rejected ad does not run, even if it was paid for
  save();
  return { ad: adminView(ad) };
}

function remove(id) {
  const ad = find(id);
  if (!ad) return false;
  cache = load().filter((entry) => entry !== ad);
  save();
  if (ad.image) fs.rmSync(path.join(DIR, `${ad.id}.${ad.image}`), { force: true });
  return true;
}

module.exports = {
  SIZES, KINDS, MIN_BID, MAX_BID, MAX_DAYS,
  pick, seen, click, image, linkOf,
  create, run, mine, removeMine,
  list, review, remove,
};
