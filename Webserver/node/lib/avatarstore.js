'use strict';

// Avatars of this server's accounts, made in the launcher's avatar editor.
//
//   data/avatars.json              { "<userId>": { avatarType, bodyColors, assets, source, updatedAt } }
//   data/avatar-images/<id>.png    the picture of each avatar, shown in the launcher
//                                  and in games' menus, and <id>-head.png (420 px)
//                                  and <id>-head-150.png of the head alone. The
//                                  launcher or the website draws them when a player
//                                  changes something; lib/painter.js better ones
//                                  where it can (<id>.json says of which look)
//
// An account without a saved avatar gets a copy of what the Roblox account
// with the same name wears (lib/avatar.js does the copying). Guests
// (negative user IDs) wear the 2016 guest look, or "guestAppearance" from
// config/assets.json.

const fs = require('fs');
const path = require('path');
const core = require('./core');

const DATA = core.rootPath('Webserver', 'node', 'data');
const FILE = path.join(DATA, 'avatars.json');
const IMAGES = path.join(DATA, 'avatar-images');
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const COLOR_KEYS = ['HeadColor', 'TorsoColor', 'LeftArmColor', 'RightArmColor', 'LeftLegColor', 'RightLegColor'];

// From September 2016 guests wore the Robloxian 2.0 body and the ROBLOX 'R'
// Baseball Cap.
const GUEST_DEFAULT = {
  bodyColors: { HeadColor: 24, TorsoColor: 23, LeftArmColor: 24, RightArmColor: 24, LeftLegColor: 119, RightLegColor: 119 },
  assets: [
    { id: '417457461', typeId: 8, name: "ROBLOX 'R' Baseball Cap" },
    { id: '27112025', typeId: 27, name: 'Roblox 2.0 Torso' },
    { id: '27112039', typeId: 28, name: 'Roblox 2.0 Right Arm' },
    { id: '27112052', typeId: 29, name: 'Roblox 2.0 Left Arm' },
    { id: '27112056', typeId: 30, name: 'Roblox 2.0 Left Leg' },
    { id: '27112068', typeId: 31, name: 'Roblox 2.0 Right Leg' },
  ],
};

function load() {
  const data = core.readJsonFile(FILE);
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}

function cleanColors(colors, fallback) {
  const result = {};
  for (const key of COLOR_KEYS) {
    const value = colors && Number(colors[key]);
    result[key] = Number.isInteger(value) && value >= 0 && value < 2000 ? value : fallback[key];
  }
  return result;
}

function cleanAssets(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((asset) => ({ id: core.decimal(String(asset && asset.id)), typeId: Math.trunc(Number(asset && asset.typeId)) || 0, name: String((asset && asset.name) || '').slice(0, 100) }))
    .filter((asset) => asset.id !== null && asset.id !== '0' && asset.typeId > 0);
}

// "R6" (also for avatars saved before there was a choice) or "R15". It shows
// in games that let players choose (/manage, "Avatars").
const typeOf = (value) => (value === 'R15' ? 'R15' : 'R6');

function get(userId) {
  const entry = load()[String(userId)];
  if (!entry) return null;
  return {
    avatarType: typeOf(entry.avatarType),
    bodyColors: cleanColors(entry.bodyColors, GUEST_DEFAULT.bodyColors),
    assets: cleanAssets(entry.assets),
    source: entry.source || 'edited',
    updatedAt: entry.updatedAt || null,
  };
}

function set(userId, avatar, source = 'edited') {
  const data = load();
  const before = data[String(userId)];
  data[String(userId)] = {
    // Launchers before 2.3.0 do not send it: it stays what it was.
    avatarType: typeOf(avatar.avatarType || (before && before.avatarType)),
    bodyColors: cleanColors(avatar.bodyColors, GUEST_DEFAULT.bodyColors),
    assets: cleanAssets(avatar.assets),
    source,
    updatedAt: core.isoDate(),
  };
  fs.mkdirSync(DATA, { recursive: true });
  if (!core.writeFileAtomic(FILE, `${JSON.stringify(data, null, 2)}\n`)) throw new Error('could not save the avatar');
  for (const listener of listeners) listener(String(userId));
  return get(userId);
}

// An item nobody may wear any more (lib/userassets.js) comes off: from one
// player's avatar, or with null from all. Their pictures still show it, so
// those go too. -> the user IDs it was taken off
function takeOff(assetId, userId = null) {
  const data = load();
  const item = String(assetId);
  const changed = [];
  for (const [user, entry] of Object.entries(data)) {
    if (userId !== null && user !== String(userId)) continue;
    if (!entry || !Array.isArray(entry.assets) || !entry.assets.some((asset) => asset && String(asset.id) === item)) continue;
    entry.assets = entry.assets.filter((asset) => !asset || String(asset.id) !== item);
    entry.updatedAt = core.isoDate();
    changed.push(user);
  }
  if (changed.length && !core.writeFileAtomic(FILE, `${JSON.stringify(data, null, 2)}\n`)) throw new Error('could not save the avatars');
  for (const user of changed) dropPictures(user);
  return changed;
}

// Everything drawn of one avatar: <id>.png and what lies beside it.
function dropPictures(userId) {
  const own = new RegExp(`^${String(userId).replace(/[^\d-]/g, '')}(\\.png|\\.json|-[a-z0-9][a-z0-9-]*\\.png)$`);
  let names = [];
  try { names = fs.readdirSync(IMAGES).filter((name) => own.test(name)); } catch (error) { /* no pictures yet */ }
  for (const name of names) fs.rmSync(path.join(IMAGES, name), { force: true });
}

// Something worn looks different from now on (clothes an admin approved):
// the pictures of who wears it are drawn again. -> their user IDs
function touch(assetId) {
  const data = load();
  const item = String(assetId);
  const wearers = Object.keys(data).filter((user) => data[user] && Array.isArray(data[user].assets) && data[user].assets.some((asset) => asset && String(asset.id) === item));
  for (const user of wearers) data[user].updatedAt = core.isoDate();
  if (wearers.length) core.writeFileAtomic(FILE, `${JSON.stringify(data, null, 2)}\n`);
  return wearers;
}

// Told of every avatar that was saved (its user ID).
const listeners = [];
const onSave = (listener) => { listeners.push(listener); };

// Every account with a saved avatar, last changed first: [{ userId, updatedAt }].
function all() {
  return Object.entries(load()).map(([userId, entry]) => ({ userId, updatedAt: (entry && entry.updatedAt) || '' }))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

function guest() {
  const configured = core.assetConfig().guestAppearance;
  const source = configured && typeof configured === 'object' ? configured : GUEST_DEFAULT;
  return { avatarType: 'R6', bodyColors: cleanColors(source.bodyColors, GUEST_DEFAULT.bodyColors), assets: cleanAssets(source.assets || GUEST_DEFAULT.assets), source: 'guest' };
}

function isGuestId(userId) {
  return /^-\d{1,9}$/.test(String(userId));
}

// --- pictures ------------------------------------------------------------------------

function imagePath(userId) {
  const id = String(userId);
  return /^-?\d{1,15}$/.test(id) ? path.join(IMAGES, `${id}.png`) : null;
}

// Guests share one picture ("guest.png", saved by any launcher that drew the
// guest look).
const imageName = (userId) => (userId === 'guest' || isGuestId(userId) ? 'guest' : imagePath(userId) && String(userId));
const beside = (name, end) => path.join(IMAGES, `${name}${end}`);

function readImage(file) {
  try {
    return fs.readFileSync(file);
  } catch (error) {
    return null;
  }
}

// The saved picture for a player of this server, or null. size: how many
// pixels are shown; small copies are made when they are first asked for, and
// until then a larger one is sent.
const SMALL = 150;
const COPIES = [60, 100, SMALL, 250];
const shrinking = new Set();
const imageFor = (userId, size = 0) => sized(imageName(userId), '', size);
function sized(name, part, size) {
  if (!name) return null;
  const full = beside(name, `${part}.png`);
  const edges = size > 0 ? COPIES.filter((one) => one >= size) : [];
  const stamp = edges.length ? core.mtimeMs(full) : 0;
  if (stamp === 0) return readImage(full);
  const copy = (edge) => beside(name, `${part}-${edge}.png`);
  const ready = edges.find((edge) => core.mtimeMs(copy(edge)) >= stamp);
  if (ready !== edges[0]) shrinkLater(full, copy(edges[0]), edges[0], stamp);
  return (ready && readImage(copy(ready))) || readImage(full);
}
async function shrinkLater(full, copy, edge, stamp) {
  if (shrinking.has(copy)) return;
  shrinking.add(copy);
  try {
    const [small] = (await require('./picturework').small(readImage(full), [edge])) || [];
    // A newer picture may have come in meanwhile.
    if (small && core.mtimeMs(full) === stamp) core.writeFileAtomic(copy, small);
  } catch (error) {
    /* the large one stays in use */
  } finally {
    shrinking.delete(copy);
  }
}

// The picture of the head, or the whole one when there is none of this look:
// launchers before 2.4.0 send only that. size: how many pixels are shown.
function hasHead(userId) {
  const name = imageName(userId);
  const head = name ? core.mtimeMs(beside(name, '-head.png')) : 0;
  return head > 0 && head >= core.mtimeMs(beside(name, '.png')) - 60000;
}
function headFor(userId, size = 0) {
  if (!hasHead(userId)) return imageFor(userId, size);
  return sized(imageName(userId), '-head', size);
}

// Whether that picture shows what the player wears now: a change made where
// nothing could draw it (a phone, a browser without WebGL) leaves the old one
// until the launcher or the website draws it again.
function imageIsCurrent(userId) {
  try {
    const drawn = fs.statSync(imagePath(userId)).mtimeMs;
    const entry = load()[String(userId)];
    return !(entry && Date.parse(entry.updatedAt) > drawn);
  } catch (error) {
    return false;
  }
}

const isPicture = (bytes) => Buffer.isBuffer(bytes) && bytes.length >= PNG.length && bytes.length <= MAX_IMAGE_BYTES && bytes.subarray(0, 8).equals(PNG);

function saveImage(userId, bytes) {
  if (!isPicture(bytes)) return { error: 'the picture must be a PNG under 2 MB' };
  const name = imageName(userId);
  if (!name) return { error: 'bad user ID' };
  fs.mkdirSync(IMAGES, { recursive: true });
  if (!core.writeFileAtomic(beside(name, '.png'), bytes)) return { error: 'could not save the picture' };
  return { ok: true };
}

// The head alone, after saveImage. small: the same at 150 px; without it (what
// a player's launcher sent) both sizes are made here.
async function saveHead(userId, bytes, small = null) {
  if (!isPicture(bytes)) return { error: 'the picture must be a PNG under 2 MB' };
  const name = imageName(userId);
  if (!name) return { error: 'bad user ID' };
  const [large, less] = small ? [bytes, small] : (await require('./picturework').small(bytes, [420, SMALL])) || [];
  if (!less) return { error: 'this PNG could not be read' };
  fs.mkdirSync(IMAGES, { recursive: true });
  if (!core.writeFileAtomic(beside(name, '-head.png'), large) || !core.writeFileAtomic(beside(name, '-head-150.png'), less)) return { error: 'could not save the picture' };
  return { ok: true };
}

// Which look lib/painter.js drew last: { version, look } or null.
function drawn(userId) {
  const name = imageName(userId);
  const note = name && core.readJsonFile(beside(name, '.json'));
  return note && typeof note === 'object' ? note : null;
}
function setDrawn(userId, note) {
  const name = imageName(userId);
  if (name) core.writeFileAtomic(beside(name, '.json'), JSON.stringify(note));
}

module.exports = {
  get, set, takeOff, touch, onSave, all, guest, isGuestId, imageFor, headFor, hasHead, imageIsCurrent, saveImage, saveHead, drawn, setDrawn, COLOR_KEYS, GUEST_DEFAULT,
};
