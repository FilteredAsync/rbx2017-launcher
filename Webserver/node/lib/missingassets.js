'use strict';

// Assets Roblox will not hand out (private since the 2022 audio privacy
// change, removed for copyright, moderated) and the replacement files hosts
// upload for them on the /manage page.
//
//   cache/assets/id-<id>.bin.missing        a failed download (lib/routes.js)
//   assets-override/<id>.<ext>              a replacement, served instead of the
//                                           Roblox asset from then on
//   Webserver/node/data/asset-info.json     names and types looked up on Roblox
//   Webserver/node/data/missing-asset-places.json
//                                           which games asked for each one

const fs = require('fs');
const path = require('path');
const core = require('./core');
const assets = require('./assets');
const places = require('./places');
const games = require('./games');
const assetobjects = require('./assetobjects');

const OVERRIDES = core.rootPath('assets-override');
const INFO = core.rootPath('Webserver', 'node', 'data', 'asset-info.json');
const USES = core.rootPath('Webserver', 'node', 'data', 'missing-asset-places.json');
const USES_PER_ASSET = 20;
const USES_ASSETS = 5000;
const USES_SAVE_MS = 5000;
const MAX_BYTES = 20 * 1024 * 1024;
const TYPE_NAMES = { 1: 'Image', 2: 'T-Shirt', 3: 'Audio', 4: 'Mesh', 8: 'Hat', 10: 'Model', 11: 'Shirt', 12: 'Pants', 13: 'Decal', 24: 'Animation', 40: 'MeshPart', 62: 'Video' };

// Replacement files, recognized by their first bytes.
const KINDS = [
  { ext: 'ogg', test: (b) => b.toString('latin1', 0, 4) === 'OggS' },
  { ext: 'mp3', test: (b) => b.toString('latin1', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) },
  { ext: 'wav', test: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE' },
  { ext: 'png', test: (b) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47 },
  { ext: 'jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'rbxm', test: (b) => b.toString('latin1', 0, 8) === '<roblox!' },
  { ext: 'rbxmx', test: (b) => /^\s*<roblox[\s>]/.test(b.toString('latin1', 0, 64)) },
];

function readInfo() {
  return core.readJsonFile(INFO) || {};
}

function reasonOf(marker) {
  const status = marker && marker.status !== undefined ? Number(marker.status) : null;
  const text = marker && marker.reason ? String(marker.reason) : '';
  if (status === 403 || /not authorized/i.test(text)) return 'Private on Roblox';
  if (/not approved/i.test(text)) return 'Moderated or not approved';
  if (status === 404) return 'Not found on Roblox';
  if (text) return text.replace(/\s*\(.*\)\s*$/, '');
  return 'Failed to download (no details recorded)';
}

function replacementOf(id) {
  try {
    const file = fs.readdirSync(OVERRIDES).find((name) => path.parse(name).name === id);
    return file ? path.join(OVERRIDES, file) : null;
  } catch (error) {
    return null;
  }
}

// Which games asked for each missing asset:
//   { "<assetId>": { "<placeId>" | "avatar" | "unknown": lastSeen } }
// Kept in memory, saved a few seconds after a change, and kept when a
// replacement is uploaded (the newest assets and places win past the caps).
let uses = null;
let usesTimer = null;

function readUses() {
  if (uses === null) {
    const data = core.readJsonFile(USES);
    uses = data && !Array.isArray(data) ? data : {};
  }
  return uses;
}

function saveUses() {
  if (usesTimer) clearTimeout(usesTimer);
  usesTimer = null;
  fs.mkdirSync(path.dirname(USES), { recursive: true });
  core.writeFileAtomic(USES, JSON.stringify(uses));
}
process.on('exit', () => { if (usesTimer) saveUses(); });

const lastSeenOf = (seen) => Object.values(seen).reduce((newest, at) => (String(at) > newest ? String(at) : newest), '');

// placeIds: the games the request came from ([] when nobody knows).
function noteUse(assetId, placeIds) {
  const id = String(assetId);
  if (!/^\d{1,15}$/.test(id)) return;
  const keys = [...new Set((placeIds || []).map(String).filter((key) => /^\d{1,15}$/.test(key) || key === 'avatar' || key === 'unknown'))];
  if (!keys.length) keys.push('unknown');
  const all = readUses();
  const seen = all[id] && typeof all[id] === 'object' ? all[id] : (all[id] = {});
  const now = Date.now();
  // The same game asking again within a minute changes nothing worth a save.
  if (keys.every((key) => seen[key] && now - Date.parse(seen[key]) < 60000)) return;
  const at = core.isoDate();
  for (const key of keys) seen[key] = at;
  const placeKeys = Object.keys(seen);
  if (placeKeys.length > USES_PER_ASSET) {
    placeKeys.sort((a, b) => String(seen[b]).localeCompare(String(seen[a])));
    for (const key of placeKeys.slice(USES_PER_ASSET)) delete seen[key];
  }
  const assetIds = Object.keys(all);
  if (assetIds.length > USES_ASSETS) {
    // Drop to 90% so this sort runs once per few hundred new assets.
    assetIds.sort((a, b) => lastSeenOf(all[b]).localeCompare(lastSeenOf(all[a])));
    for (const old of assetIds.slice(Math.floor(USES_ASSETS * 0.9))) delete all[old];
  }
  if (!usesTimer) {
    usesTimer = setTimeout(saveUses, USES_SAVE_MS);
    if (usesTimer.unref) usesTimer.unref();
  }
}

// -> [{ placeId, name, lastSeen, count, objects }], newest first. name is
// null for 'avatar', 'unknown' and places no longer in the library or the
// games list. objects: which of the game's objects use it, count: how many
// (lib/assetobjects.js; null before the game was searched for it).
function usedBy(id, names) {
  const seen = readUses()[id];
  if (!seen || typeof seen !== 'object') return [];
  return Object.entries(seen)
    .map(([placeId, lastSeen]) => Object.assign({ placeId, name: names.get(placeId) || null, lastSeen }, assetobjects.of(placeId, id) || { count: null, objects: [] }))
    .sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen)));
}

function placeNames() {
  const names = new Map();
  try {
    for (const game of games.listAll()) if (game.name) names.set(String(game.placeId), game.name);
  } catch (error) { /* no games */ }
  try {
    for (const [placeId, place] of Object.entries(places.load().places)) if (place && place.name) names.set(placeId, String(place.name));
  } catch (error) { /* no library */ }
  return names;
}

// Finds the objects behind the listed assets (list() then names them).
async function lookUpObjects(ids) {
  const wanted = new Map();
  for (const id of ids) {
    for (const placeId of Object.keys(readUses()[id] || {})) {
      if (!/^\d+$/.test(placeId)) continue;
      if (!wanted.has(placeId)) wanted.set(placeId, []);
      wanted.get(placeId).push(id);
    }
  }
  const library = places.exists() ? places.load().places : {};
  await assetobjects.lookUp(wanted, (placeId) => (library[placeId] ? places.filePath(library[placeId]) : null));
}

// Every missing asset, plus every asset that has a replacement.
function list() {
  const info = readInfo();
  const names = placeNames();
  const byId = new Map();
  const dir = core.cacheDir('assets');
  for (const name of fs.readdirSync(dir)) {
    const match = /^id-(\d+)\.bin\.missing$/.exec(name);
    if (!match) continue;
    let marker = core.readJsonFile(path.join(dir, name));
    if (marker === null) marker = { at: (core.readText(path.join(dir, name)) || '').trim() };
    byId.set(match[1], { id: match[1], reason: reasonOf(marker), failedAt: marker.at || null });
  }
  try {
    for (const name of fs.readdirSync(OVERRIDES)) {
      const id = path.parse(name).name;
      if (/^\d+$/.test(id) && !byId.has(id)) byId.set(id, { id, reason: 'Replaced', failedAt: null });
    }
  } catch (error) { /* no overrides yet */ }
  return [...byId.values()].map((entry) => {
    const known = info[entry.id] || {};
    const replacement = replacementOf(entry.id);
    return Object.assign(entry, {
      name: known.name || null,
      type: known.type || null,
      creator: known.creator || null,
      replaced: replacement !== null,
      replacement: replacement ? path.basename(replacement) : null,
      usedBy: usedBy(entry.id, names),
    });
  }).sort((a, b) => (a.type || 'zzz').localeCompare(b.type || 'zzz') || (a.name || '').localeCompare(b.name || ''));
}

// Looks up names and types of the listed assets that are not known yet.
let lookingUp = false;
async function lookUpNames(ids) {
  if (lookingUp) return;
  lookingUp = true;
  try {
    const info = readInfo();
    const todo = ids.filter((id) => !info[id]).slice(0, 200);
    for (const id of todo) {
      const data = await assets.httpGetJson(`https://economy.roblox.com/v2/assets/${id}/details`, 8000);
      info[id] = data
        ? { name: String(data.Name || ''), type: TYPE_NAMES[data.AssetTypeId] || `Type ${data.AssetTypeId}`, creator: data.Creator ? String(data.Creator.Name || '') : '' }
        : { name: '', type: 'Unknown', creator: '' };
    }
    if (todo.length) {
      fs.mkdirSync(path.dirname(INFO), { recursive: true });
      core.writeFileAtomic(INFO, JSON.stringify(info, null, 2));
    }
  } finally {
    lookingUp = false;
  }
}

// The extension a replacement file would get ('ogg', 'png', ...), or null
// when it is none of the kinds a replacement may be.
function kindOf(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 4) return null;
  const kind = KINDS.find((candidate) => candidate.test(bytes));
  return kind ? kind.ext : null;
}

// -> { file } or { error }
function saveReplacement(id, bytes) {
  if (!/^\d{1,15}$/.test(String(id))) return { error: 'the asset ID must be a number' };
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) return { error: 'no file was sent' };
  if (bytes.length > MAX_BYTES) return { error: 'the file is larger than 20 MB' };
  const kind = KINDS.find((candidate) => candidate.test(bytes));
  if (!kind) return { error: 'use an OGG, MP3 or WAV sound, a PNG or JPG image, or a .rbxm/.rbxmx model (e.g. an animation exported from Studio)' };
  if (kind.ext === 'rbxm') bytes = assets.normalizeAsset(bytes).bytes; // from a newer Studio
  removeReplacement(id);
  fs.mkdirSync(OVERRIDES, { recursive: true });
  const file = path.join(OVERRIDES, `${id}.${kind.ext}`);
  if (!core.writeFileAtomic(file, bytes)) return { error: 'could not save the file' };
  // Forget the failed download, so nothing remembers it as missing.
  for (const suffix of ['.bin', '.bin.json', '.bin.missing']) {
    try { fs.unlinkSync(path.join(core.cacheDir('assets'), `id-${id}${suffix}`)); } catch (error) { /* none */ }
  }
  return { file: path.basename(file) };
}

function removeReplacement(id) {
  const existing = replacementOf(String(id));
  if (!existing) return false;
  fs.unlinkSync(existing);
  return true;
}

module.exports = { list, lookUpNames, lookUpObjects, saveReplacement, removeReplacement, noteUse, kindOf, readInfo, TYPE_NAMES, MAX_BYTES };
