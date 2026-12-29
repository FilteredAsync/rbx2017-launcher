'use strict';

// The Library: free things to build with. What players here share
// (lib/userassets.js) comes first, then Roblox's own from before 2018, out of
// the same search as Studio's Toolbox (lib/toolbox.js).
//
//   await search({ category, search, page, by, creator }, viewer, address) -> { items, page, more } or { error, status }
//   await item(id, viewer)       one item, with its description -> { item } or { error, status }
//   await take(who, id), untake(who, id)   into the player's things, and out again
//   taken(userId, types)         [{ id, type, name, at }], for the Toolbox
//
//   data/library.json  { "<userId>": { "<id>": { type, name, at } } }
//
// What players here made is noted in lib/ownership.js as well (its maker can't
// take it from those who have it). Roblox's own is not: a game asks there for
// its passes, and an old pass has the number of some old free model.

const fs = require('fs');
const path = require('path');
const core = require('./core');
const accounts = require('./accounts');
const ownership = require('./ownership');
const toolbox = require('./toolbox');
const userassets = require('./userassets');

const FILE = path.join(core.rootPath('Webserver', 'node', 'data'), 'library.json');
// types: players' own; roblox: the type to look for there (it shares no animations).
const CATEGORIES = {
  models: { types: [10], roblox: 10 }, decals: { types: [13], roblox: 13 }, audio: { types: [3], roblox: 3 },
  meshes: { types: [4, 40], roblox: 40 }, animations: { types: [24], roblox: null },
};
const ROBLOX_TYPES = new Set([3, 10, 13, 40]);
const PER_PAGE = 24;
const MAX_PAGE = 40;
const MAX_TAKEN = 1000;

let data = null;
function load() {
  if (data) return data;
  const saved = core.readJsonFile(FILE);
  data = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  return data;
}
function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  if (!core.writeFileAtomic(FILE, `${JSON.stringify(load())}\n`)) throw new Error('could not save library.json');
}

const has = (userId, id) => Boolean((load()[String(userId)] || {})[String(id)]);
const isOpen = (id) => { const item = userassets.get(id); return Boolean(item && userassets.isOpen(item)); };
const takenHere = (id) => Object.values(load()).filter((mine) => mine && mine[id]).length;

// --- items -------------------------------------------------------------------------------

// own: the asker has it already, or made it.
function ourItem(item, viewer) {
  const maker = userassets.makerOf(item);
  const view = userassets.view(item, viewer);
  return {
    id: item.id, name: item.name, type: item.type, typeName: view.typeName, creator: { name: maker.name, userId: maker.userId },
    updated: item.updatedAt, taken: item.taken || 0, thumb: view.thumb, seconds: view.seconds,
    own: Boolean(viewer) && (viewer.userId === item.by || has(viewer.userId, item.id)),
  };
}
function theirItem(info, viewer) {
  return {
    id: info.id, name: info.name, type: info.typeId, typeName: (userassets.TYPES[info.typeId] || {}).name || 'Asset', creator: { name: info.creator || 'Roblox', userId: null },
    updated: info.updated || info.created, taken: takenHere(info.id), seconds: info.seconds || null,
    thumb: info.typeId === 3 ? null : `/asset-thumbnail/image?assetId=${info.id}&width=150&height=150`,
    own: Boolean(viewer) && has(viewer.userId, info.id),
  };
}

// What players here share, newest first.
function shared(types, keyword = '', creator = '') {
  const words = keyword.toLowerCase().split(/\s+/).filter(Boolean);
  const by = creator.toLowerCase();
  return userassets.listOrNone((item) => types.includes(item.type) && item.shared && !item.hidden && userassets.isOpen(item)
    && words.every((word) => `${item.name} ${item.description}`.toLowerCase().includes(word))
    && (!by || userassets.makerOf(item).name.toLowerCase() === by));
}

// A page of Roblox's takes up to 18 requests to them. Asked too often they stop
// answering, for Studio's Toolbox too: so only so many a minute, for one
// account or address.
const PAGES_A_MINUTE = 30;
let asking = { since: 0, pages: new Map() };
function mayAsk(asker) {
  if (Date.now() - asking.since > 60 * 1000) asking = { since: Date.now(), pages: new Map() };
  const pages = (asking.pages.get(asker) || 0) + 1;
  asking.pages.set(asker, pages);
  return pages <= PAGES_A_MINUTE;
}

// Roblox's search goes from one page to the next; where each page of a search
// starts is kept here, so page 5 can be asked for by its number. A page nobody
// has come to yet gives the last one before it (page: which one it is).
const starts = new Map(); // "type|keyword|creator" -> { at, tokens: [token of page 1, 2, ...] }
async function robloxPage(type, keyword, creator, page) {
  const key = `${type}|${keyword.toLowerCase()}|${creator ? `${creator.type}:${creator.id}` : ''}`;
  let entry = starts.get(key);
  if (!entry || Date.now() - entry.at > 30 * 60 * 1000) entry = { tokens: [''] };
  entry.at = Date.now();
  starts.delete(key);
  starts.set(key, entry);
  if (starts.size > 300) starts.delete(starts.keys().next().value);
  const at = Math.min(page, entry.tokens.length);
  const token = entry.tokens[at - 1];
  if (token === null) return { items: [], page: at, more: false };
  const result = await toolbox.search(type, keyword, token, creator);
  entry.tokens[at] = result.next;
  return { items: result.items, page: at, more: Boolean(result.next) };
}

const text = (value, max) => String(value || '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

async function search(asked, viewer, address = '') {
  const category = Object.hasOwn(CATEGORIES, String(asked.category || 'models')) ? CATEGORIES[asked.category || 'models'] : null;
  if (!category) return { error: 'Unknown category.', status: 400 };
  const keyword = text(asked.search, 60);
  const creatorName = text(asked.creator, 50);
  const by = ['players', 'roblox'].includes(asked.by) ? asked.by : 'all';
  const page = Math.max(1, Math.min(MAX_PAGE, Math.floor(Number(asked.page)) || 1));

  // Full pages of our own, then the rest of them together with Roblox's first page.
  const ours = by === 'roblox' ? [] : shared(category.types, keyword, creatorName);
  const roblox = by === 'players' ? null : category.roblox;
  const own = (at) => ours.slice((at - 1) * PER_PAGE, at * PER_PAGE).map((item) => ourItem(item, viewer));
  const items = own(page);
  const ownPages = Math.floor(ours.length / PER_PAGE);
  if (!roblox) return { items, page, more: ours.length > page * PER_PAGE };
  if (page <= ownPages) return { items, page, more: page < MAX_PAGE };
  if (!mayAsk(viewer ? viewer.userId : address)) return { error: 'That was a lot of searching. Wait a minute.', status: 429 };
  try {
    const creator = creatorName ? await toolbox.creatorByName(creatorName) : null;
    if (creatorName && !creator) return { items, page, more: false };
    const found = await robloxPage(roblox, keyword, creator, page - ownPages);
    const at = ownPages + found.page;
    return { items: own(at).concat(found.items.map((info) => theirItem(info, viewer))), page: at, more: found.more && at < MAX_PAGE };
  } catch (error) {
    if (items.length) return { items, page, more: false };
    return { error: 'Roblox\'s search is not answering. Try again in a minute.', status: 502 };
  }
}

// Roblox's own: a free kind of thing from before 2018, or null.
async function robloxInfo(id) {
  const info = (await toolbox.details([id])).get(id);
  return info && ROBLOX_TYPES.has(info.typeId) && info.created && info.created < toolbox.CUTOFF ? info : null;
}

// Something of ours the asker may see in the Library, or null. Who took it can
// still put it back once it is private again: by the name they know.
function visible(id, viewer) {
  const item = userassets.get(id);
  if (!item || item.of || !(userassets.TYPES[item.type] || {}).shares) return null;
  const maker = Boolean(viewer) && viewer.userId === item.by && !item.hidden;
  if (maker || (viewer && viewer.admin && item.status === 'pending')) return item;
  if (viewer && has(viewer.userId, id)) return userassets.isOpen(item) ? item : Object.assign(item, { name: load()[String(viewer.userId)][id].name, description: '', scripts: 0, size: null, width: null, height: null, live: null });
  return item.shared && !item.hidden && userassets.isOpen(item) ? item : null;
}

async function item(id, viewer) {
  if (userassets.known(id)) {
    const found = visible(id, viewer);
    if (!found) return { error: 'That is not in the Library.', status: 404 };
    const view = userassets.view(found, viewer);
    return { item: Object.assign(ourItem(found, viewer), {
      created: found.at, description: found.description, scripts: found.type === 10 ? view.scripts || 0 : null, size: view.size || null,
      width: found.width || null, height: found.height || null, file: found.type === 3 ? view.file : null, shared: Boolean(found.shared), status: view.status,
    }) };
  }
  let info;
  try { info = await robloxInfo(id); } catch (error) { return { error: 'Roblox is not answering. Try again in a minute.', status: 502 }; }
  if (!info) return { error: 'That is not in the Library.', status: 404 };
  return { item: Object.assign(theirItem(info, viewer), {
    created: info.created, description: info.description, scripts: info.typeId === 10 ? info.scripts : null, size: null, width: null, height: null,
    file: info.typeId === 3 ? `/asset/?id=${id}` : null, shared: true, status: 'approved',
  }) };
}

// --- taking ---------------------------------------------------------------------------------

// Free things only: what is bought is lib/catalog.js's.
async function take(who, id) {
  const mine = load()[String(who.userId)] || {};
  if (mine[id]) return { ok: true, already: true };
  if (Object.keys(mine).length >= MAX_TAKEN) return { error: `You can take ${MAX_TAKEN} things. Put some back first.`, status: 400 };
  let entry;
  if (userassets.known(id)) {
    const found = visible(id, null);
    if (!found) return { error: 'That is not in the Library.', status: 404 };
    if (found.by === who.userId) return { ok: true, already: true };
    entry = { type: found.type, name: found.name };
  } else {
    let info;
    try { info = await robloxInfo(id); } catch (error) { return { error: 'Roblox is not answering. Try again in a minute.', status: 502 }; }
    if (!info) return { error: 'That is not in the Library.', status: 404 };
    entry = { type: info.typeId, name: info.name };
  }
  const all = load();
  if (!all[String(who.userId)]) all[String(who.userId)] = {};
  if (all[String(who.userId)][id]) return { ok: true, already: true }; // a second click meanwhile
  if (userassets.known(id)) ownership.grant(who.userId, id);
  all[String(who.userId)][id] = Object.assign(entry, { at: new Date().toISOString() });
  save();
  userassets.tookIt(id, 1);
  return { ok: true };
}

function untake(who, id) {
  if (!has(who.userId, id)) return { ok: true };
  delete load()[String(who.userId)][id];
  save();
  if (userassets.known(id)) ownership.revoke(id, who.userId);
  userassets.tookIt(id, -1);
  return { ok: true };
}

const taken = (userId, types) => Object.entries(load()[String(userId)] || {}).filter(([, entry]) => types.includes(entry.type))
  .map(([id, entry]) => Object.assign({ id }, entry, isOpen(id) ? { name: userassets.get(id).name } : {}))
  .sort((a, b) => String(b.at).localeCompare(String(a.at)));

// Taken down (lib/userassets.js), or a deleted account.
function forgetItem(id) {
  let changed = false;
  for (const mine of Object.values(load())) if (mine && mine[id]) { delete mine[id]; changed = true; }
  if (changed) save();
}
function forget(userId) {
  if (!load()[String(userId)]) return;
  delete load()[String(userId)];
  save();
}

module.exports = { search, item, take, untake, taken, shared, forgetItem, forget, CATEGORIES };
