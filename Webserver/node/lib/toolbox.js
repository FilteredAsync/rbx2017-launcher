'use strict';

// Studio's Toolbox (IDE/ClientToolbox.aspx), like 2017's: search Roblox's free
// models, decals, meshes and audio made before 2018, see what Radon's players
// share (a list of its own, our logo in the corner), or list the signed-in
// player's things; clicking an item inserts it, dragging one drops it where the
// mouse is. Studio's web view gives the page window.external (RobloxStudio
// RbxWorkspace): Insert(url) loads the model at url and puts it in the place,
// StartDrag(url) hangs it on the mouse. Studio 2017's web view is QtWebKit
// 5.6 (about Safari 7): ES5 and floats only. It reaches the server over
// http://localhost./ (tools/patch-2017-studio-webview.py; over https Qt refused
// the launcher proxy's self-signed certificate and the Toolbox stayed blank).
//
// Inserting goes through asset/?id=<id>&toolbox=<kind>, which hands Studio a
// model it can read: models, decals and items through the converter
// (lib/convertchild.js), meshes as a Part with a SpecialMesh, audio as a Sound.
//
// "Insert a File..." sends a model file from the player's PC here first: 2017
// Studio can't read newer ones. It comes back converted (lib/convertchild.js),
// under a random key, for that account only and for ten minutes.
//
//   const toolbox = require('./toolbox')({ send, sendUtf8, launcher, assetBytes, convertModel, ownFile });
//   toolbox.page(ctx), toolbox.insert(ctx), toolbox.upload(ctx)

const crypto = require('crypto');
const accounts = require('./accounts');

const SEARCH_URL = 'https://apis.roblox.com/toolbox-service/v1/marketplace';
const DETAILS_URL = 'https://apis.roblox.com/toolbox-service/v1/items/details';
// Only items made before this (the user's choice): newer ones lean on what
// 2017 can't run. About one search result in ten is that old, so a page reads
// several search pages.
const CUTOFF = '2018-01-01';
const PAGE_SIZE = 24;
const BATCH = 100;
const MAX_BATCHES = 6;
const DETAILS_CHUNK = 50;
const MAX_FILE = 32 * 1024 * 1024;
const KEEP_FILES = 200 * 1024 * 1024; // all of them together
const FILE_MS = 10 * 60 * 1000;

// [key, label, Roblox asset type, what an insert makes]
const SEARCHES = [
  ['models', 'Free Models', 10, 'model'],
  ['decals', 'Free Decals', 13, 'model'],
  ['meshes', 'Free Meshes', 40, 'mesh'],
  ['audio', 'Free Audio', 3, 'sound'],
];
// What players here share, each with the asset types in it.
const RADON = [
  ['radon-models', 'Radon Models', [10]], ['radon-decals', 'Radon Decals', [13]],
  ['radon-meshes', 'Radon Meshes', [4, 40]], ['radon-audio', 'Radon Audio', [3]],
];
const RADON_SHOWN = 200;
// The player's inventory: things that are models in a place.
const INVENTORY = [
  ['hats', 'Hats'], ['gear', 'Gear'], ['hair', 'Hair'], ['faces', 'Faces'], ['heads', 'Heads'],
  ['shirts', 'Shirts'], ['pants', 'Pants'], ['tshirts', 'T-Shirts'], ['face', 'Face accessories'],
  ['neck', 'Neck'], ['shoulder', 'Shoulder'], ['front', 'Front'], ['back', 'Back'], ['waist', 'Waist'],
];
// What the player made, and took from the Library: label, asset types.
const MINE = [
  ['my-models', 'My Models', [10]], ['my-decals', 'My Decals', [13]], ['my-audio', 'My Audio', [3]],
  ['my-meshes', 'My Meshes', [4, 40]], ['my-animations', 'My Animations', [24]],
  ['my-scripts', 'My Scripts', [5]],
];

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const xmlSource = (text) => String(text).split(']]>').join(']]]]><![CDATA[>').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const xmlText = (text) => String(text).replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

// --- small caches -----------------------------------------------------------------------

// maxBytes: for Buffers, all of them together; the newest always stays.
function cache(maxEntries, ttlMs, maxBytes = Infinity) {
  const map = new Map();
  const sizeOf = (value) => (Buffer.isBuffer(value) ? value.length : 0);
  let bytes = 0;
  const drop = (key) => { if (map.has(key)) { bytes -= sizeOf(map.get(key).value); map.delete(key); } };
  return {
    get(key) {
      const entry = map.get(key);
      if (!entry) return undefined;
      if (Date.now() - entry.at > ttlMs) { drop(key); return undefined; }
      return entry.value;
    },
    set(key, value) {
      drop(key);
      map.set(key, { value, at: Date.now() });
      bytes += sizeOf(value);
      while (map.size > maxEntries || (bytes > maxBytes && map.size > 1)) drop(map.keys().next().value);
    },
  };
}
const batches = cache(300, 10 * 60 * 1000);
const itemInfo = cache(20000, 6 * 3600 * 1000);
const converted = cache(60, 3600 * 1000, 32 * 1024 * 1024);

async function getJson(url, emptyOn404 = false) {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
  if (response.status === 404 && emptyOn404) return {};
  if (!response.ok) throw new Error(`${new URL(url).host} answered HTTP ${response.status}`);
  return response.json();
}

// One page of Roblox's search: { ids, next }.
async function searchBatch(typeId, keyword, cursor, creator) {
  const key = `${typeId}|${keyword}|${cursor}|${creator ? `${creator.type}:${creator.id}` : ''}`;
  const known = batches.get(key);
  if (known) return known;
  const query = new URLSearchParams({ keyword, limit: String(BATCH) });
  if (cursor) query.set('cursor', cursor);
  if (creator) { query.set('creatorTargetId', String(creator.id)); query.set('creatorType', creator.type); }
  const data = await getJson(`${SEARCH_URL}/${typeId}?${query}`);
  const ids = (Array.isArray(data.data) ? data.data : []).map((entry) => String(entry.id)).filter((id) => /^\d{1,20}$/.test(id));
  const result = { ids, next: typeof data.nextPageCursor === 'string' && data.nextPageCursor ? data.nextPageCursor : null };
  batches.set(key, result);
  return result;
}

// Scripts in a model, as far as Roblox says: a number, or null.
function scriptCount(asset) {
  const counts = asset.modelTechnicalDetails && asset.modelTechnicalDetails.instanceCounts;
  if (counts && Number.isInteger(counts.script)) return counts.script;
  return asset.hasScripts === false ? 0 : null;
}

// Whose items to look for, by name -> { id, type: "User"|"Group" } or null.
// Known from the items shown before; else Roblox is asked.
const creators = cache(5000, 24 * 3600 * 1000);
async function creatorByName(name) {
  const known = creators.get(name.toLowerCase());
  if (known !== undefined) return known;
  const response = await fetch('https://users.roblox.com/v1/usernames/users', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ usernames: [name], excludeBannedUsers: false }), signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`users.roblox.com answered HTTP ${response.status}`);
  const data = await response.json();
  const user = Array.isArray(data.data) ? data.data[0] : null;
  const found = user && Number(user.id) > 0 ? { id: Number(user.id), type: 'User' } : null;
  creators.set(name.toLowerCase(), found);
  return found;
}

// Name, creator and date of each item: Map id -> info. Items Roblox no longer
// lists are left out (and remembered as gone: asked for alone, Roblox answers 404).
const GONE = { gone: true };
async function details(ids) {
  const found = new Map();
  const missing = [];
  for (const id of ids) {
    const info = itemInfo.get(id);
    if (info === undefined) missing.push(id);
    else if (info !== GONE) found.set(id, info);
  }
  for (let i = 0; i < missing.length; i += DETAILS_CHUNK) {
    const chunk = missing.slice(i, i + DETAILS_CHUNK);
    const data = await getJson(`${DETAILS_URL}?assetIds=${chunk.join(',')}`, true);
    for (const id of chunk) itemInfo.set(id, GONE);
    for (const entry of Array.isArray(data.data) ? data.data : []) {
      const asset = entry && entry.asset;
      if (!asset || asset.id === undefined) continue;
      const info = {
        id: String(asset.id),
        name: String(asset.name || 'Item').slice(0, 100),
        creator: entry.creator && entry.creator.name ? String(entry.creator.name).slice(0, 50) : '',
        created: String(asset.createdUtc || ''),
        typeId: Number(asset.typeId) || 0,
        // for the Library (lib/library.js)
        description: String(asset.description || '').slice(0, 1000),
        updated: String(asset.updatedUtc || ''),
        scripts: scriptCount(asset),
        seconds: Number(asset.duration) || null,
      };
      if (info.creator && Number(entry.creator.id) > 0) creators.set(info.creator.toLowerCase(), { id: Number(entry.creator.id), type: Number(entry.creator.type) === 2 ? 'Group' : 'User' });
      itemInfo.set(info.id, info);
      found.set(info.id, info);
    }
  }
  return found;
}

// Where a page starts: Roblox's cursor plus a place in that batch, as one token.
const pageToken = (cursor, index) => `${index}.${cursor}`;
function readToken(token) {
  const match = /^(\d{1,3})\.(.{0,600})$/.exec(String(token || ''));
  return match ? { index: Number(match[1]), cursor: match[2] } : { index: 0, cursor: '' };
}

// A page of items made before the cutoff: { items, next } (next: token or null).
// creator: only this one's, as creatorByName gives it.
async function search(typeId, keyword, token, creator = null) {
  let { cursor, index } = readToken(token);
  const items = [];
  for (let n = 0; n < MAX_BATCHES; n += 1) {
    const batch = await searchBatch(typeId, keyword, cursor, creator);
    const info = await details(batch.ids.slice(index));
    for (let i = index; i < batch.ids.length; i += 1) {
      const item = info.get(batch.ids[i]);
      if (!item || !item.created || item.created >= CUTOFF || item.typeId !== typeId) continue;
      if (items.length === PAGE_SIZE) return { items, next: pageToken(cursor, i) };
      items.push(item);
    }
    index = 0;
    if (!batch.next) return { items, next: null };
    cursor = batch.next;
  }
  return { items, next: pageToken(cursor, 0) };
}

// --- the page ----------------------------------------------------------------------------

const STYLE = `body{margin:0;font:13px/1.35 "Source Sans Pro",Arial,sans-serif;background:#fff;color:#191919}
form{margin:0;padding:6px;background:#f2f2f2}
select{width:100%;font-size:13px;padding:2px;margin:0 0 5px}
.find{position:relative;height:24px}
.find input{float:left;width:100%;height:24px;font-size:13px;padding:2px 30px 2px 5px;border:1px solid #b8b8b8;box-sizing:border-box;-webkit-box-sizing:border-box}
.find button{position:absolute;right:1px;top:1px;width:26px;height:22px;border:0;border-left:1px solid #ddd;background:#fff;cursor:pointer;font-size:14px;color:#555;padding:0}
.grid{padding:4px}.grid:after{content:"";display:block;clear:both}
.tile{float:left;width:84px;margin:3px;text-align:center;cursor:pointer;border:1px solid transparent;border-radius:3px;padding:3px 0 2px}
.tile:hover{border-color:#00a2ff;background:#eef8ff}.tile img{width:70px;height:70px;display:block;margin:0 auto 2px}
.tname{display:block;height:2.6em;overflow:hidden;font-size:11px;padding:0 2px;word-wrap:break-word}
.tby{display:block;height:1.3em;overflow:hidden;font-size:10px;color:#888;padding:0 2px;white-space:nowrap;text-overflow:ellipsis}
/* tools/build-logo.py's picture at 32 px */
.tile{position:relative}.mark{position:absolute;right:7px;top:57px;width:16px;height:16px;background:url(data:image/png;base64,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) no-repeat;background-size:16px 16px}
.tile,.tile img{-webkit-user-select:none}
.file{padding:0 6px 6px;background:#f2f2f2;border-bottom:1px solid #ddd}.file input{position:absolute;left:-999px;width:1px}
.file button{width:100%;height:24px;font:inherit;border:1px solid #b8b8b8;background:#fff;color:#191919;cursor:pointer;padding:0}.file button:hover{border-color:#00a2ff;background:#eef8ff}
.note{padding:8px 10px;color:#666}
.status{position:fixed;left:0;right:0;bottom:0;padding:5px 8px;background:#fff;border-top:1px solid #ddd;color:#02883f}.status:empty{display:none}.status.bad{color:#c0392b}
.pager{padding:6px 8px 36px;text-align:center}.pager a{color:#00a2ff;text-decoration:none;margin:0 10px}`;

module.exports = function toolboxPages({ send, sendUtf8, launcher, assetBytes, convertModel, ownFile }) {
  const userassets = require('./userassets');
  const library = require('./library');
  function html(ctx, body) {
    sendUtf8(ctx, 200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' },
      `<!doctype html><html><head><meta charset="utf-8"><style>${STYLE}</style></head><body>${body}</body></html>`);
  }

  function form(category, keyword) {
    const option = ([key, label]) => `<option value="${key}"${key === category ? ' selected' : ''}>${escapeHtml(label)}</option>`;
    return '<form id="f" method="get" action="/IDE/ClientToolbox.aspx">'
      + `<select name="category" id="cat"><optgroup label="Made before 2018">${SEARCHES.map(option).join('')}</optgroup>`
      + `<optgroup label="Made on Radon">${RADON.map(option).join('')}</optgroup>`
      + `<optgroup label="My things">${MINE.map(option).join('')}</optgroup>`
      + `<optgroup label="My inventory">${INVENTORY.map(option).join('')}</optgroup></select>`
      + `<div class="find"><input type="text" name="q" value="${escapeHtml(keyword)}" placeholder="Search" maxlength="60"><button type="submit" title="Search">&#9906;</button></div>`
      + '</form><div class="file"><input type="file" id="file" accept=".rbxm,.rbxmx" tabindex="-1"><button type="button" id="pick">Insert a File...</button></div>';
  }

  // decal: it needs a part to sit on, so the page says what to do next.
  function tiles(items, kind, decal = false) {
    return items.map((item) => `<div class="tile" draggable="true" title="${escapeHtml(item.name)}" data-id="${escapeHtml(item.id)}" data-kind="${kind}"${decal ? ' data-decal="1"' : ''}>`
      + `<img src="/asset-thumbnail/image?assetId=${encodeURIComponent(item.id)}&amp;width=110&amp;height=110" alt="">${userassets.known(item.id) ? '<i class="mark" title="Made on Radon"></i>' : ''}`
      + `<span class="tname">${escapeHtml(item.name)}</span>${item.creator ? `<span class="tby">by ${escapeHtml(item.creator)}</span>` : ''}</div>`).join('');
  }

  const SCRIPT = `<script>(function () {
  var select = document.getElementById('cat');
  select.onchange = function () { document.getElementById('f').submit(); };
  var grid = document.getElementById('grid');
  var status = document.getElementById('status');
  var base = location.protocol + '//' + location.host + '/asset/?id=';
  function say(text, bad) { status.className = bad ? 'status bad' : 'status'; status.textContent = text; }
  function insert(url, name, after) {
    say('Inserting ' + name + '...');
    setTimeout(function () {
      var ok = false;
      try { ok = window.external && window.external.Insert(url); } catch (e) { ok = false; }
      if (ok) say('Inserted ' + name + '.' + (after || ''));
      else say('Could not insert ' + name + '.', true);
    }, 30);
  }

  var file = document.getElementById('file');
  document.getElementById('pick').onclick = function () { file.click(); };
  file.onchange = function () {
    var chosen = file.files && file.files[0];
    if (!chosen) return;
    var name = chosen.name;
    if (chosen.size > ${MAX_FILE}) { say('Files can be up to ${MAX_FILE / 1048576} MB.', true); file.value = ''; return; }
    say('Reading ' + name + '...');
    var request = new XMLHttpRequest();
    request.open('POST', '/ide/toolbox/file');
    request.onreadystatechange = function () {
      if (request.readyState !== 4) return;
      var answer = {};
      try { answer = JSON.parse(request.responseText); } catch (e) { answer = {}; }
      if (answer.key) insert(base + '1&toolbox=file&key=' + answer.key, name);
      else say(answer.error || 'The server did not answer. Try again.', true);
    };
    request.send(chosen);
    file.value = '';
  };

  if (!grid) return;
  function tileOf(node) {
    while (node && node !== grid && !(node.className && node.className.indexOf('tile') === 0)) node = node.parentNode;
    return node && node !== grid ? node : null;
  }
  function addressOf(tile) { return base + tile.getAttribute('data-id') + '&toolbox=' + tile.getAttribute('data-kind'); }
  // Studio's own drag: the item hangs on the mouse until it is let go over the place.
  grid.ondragstart = function (event) {
    var tile = tileOf(event.target);
    if (event.preventDefault) event.preventDefault();
    if (tile) try { window.external.StartDrag(addressOf(tile)); } catch (e) { /* not in Studio */ }
    return false;
  };
  grid.onclick = function (event) {
    var tile = tileOf(event.target);
    if (tile) insert(addressOf(tile), tile.getAttribute('title'), tile.getAttribute('data-decal') ? ' With nothing selected, click the part it goes on.' : '');
  };
})();</script>`;

  async function page(ctx) {
    const who = accounts.fromRequest(ctx.req);
    const asked = String(ctx.queryLower.category || 'models');
    const keyword = String(ctx.queryLower.q || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60);
    const searchEntry = SEARCHES.find(([key]) => key === asked);
    const inventoryEntry = INVENTORY.find(([key]) => key === asked);
    const mineEntry = MINE.find(([key]) => key === asked);
    const radonEntry = RADON.find(([key]) => key === asked);
    const category = searchEntry || inventoryEntry || mineEntry || radonEntry ? asked : 'models';
    let body = form(category, keyword) + '<div class="status" id="status"></div>';

    if (inventoryEntry) {
      if (!who) {
        body += '<p class="note">Log in to Studio from the launcher to see your inventory.</p>';
      } else {
        const wanted = keyword.toLowerCase();
        const items = (await launcher.shop.inventory(who.userId, category, who))
          .filter((item) => !wanted || String(item.name).toLowerCase().includes(wanted))
          .map((item) => ({ id: String(item.id), name: item.name, creator: '' }));
        body += items.length ? `<div class="grid" id="grid">${tiles(items, 'model')}</div>`
          : '<p class="note">Nothing here. Get items in the launcher\'s Avatar tab or on the website\'s catalog.</p>';
      }
      return html(ctx, body + SCRIPT);
    }

    if (mineEntry) {
      const wanted = keyword.toLowerCase();
      const made = who ? userassets.list((item) => item.by === who.userId && mineEntry[2].includes(item.type) && userassets.isUsable(item)) : [];
      const items = made.concat(who ? library.taken(who.userId, mineEntry[2]) : []).filter((item) => !wanted || item.name.toLowerCase().includes(wanted)).slice(0, 200);
      if (!who) body += '<p class="note">Log in to Studio from the launcher to see your things.</p>';
      else body += items.length ? `<div class="grid" id="grid">${items.map((item) => tiles([item], insertKind(item.id, item.type), item.type === 13)).join('')}</div>` : '<p class="note">Nothing here yet.</p>';
      return html(ctx, body + SCRIPT);
    }

    if (radonEntry) {
      const shared = library.shared(radonEntry[2], keyword).slice(0, RADON_SHOWN);
      body += shared.length ? `<div class="grid" id="grid">${shared.map((item) => tiles([{ id: item.id, name: item.name, creator: userassets.makerOf(item).name }], insertKind(item.id, item.type), item.type === 13)).join('')}</div>`
        : `<p class="note">${keyword ? 'Nothing made on Radon matches that.' : 'Nobody has shared any yet.'}</p>`;
      return html(ctx, body + SCRIPT);
    }

    const [, , typeId, kind] = searchEntry || SEARCHES[0];
    let result;
    try {
      result = await search(typeId, keyword, ctx.queryLower.page);
    } catch (error) {
      return html(ctx, `${body}<p class="note">Search is not answering right now (${escapeHtml(error.message)}). Try again in a moment.</p>${SCRIPT}`);
    }
    if (!result.items.length) body += `<p class="note">${keyword ? 'Nothing from before 2018 matches that.' : 'Nothing found.'}</p>`;
    else body += `<div class="grid" id="grid">${tiles(result.items, kind, typeId === 13)}</div>`;
    const links = [];
    if (ctx.queryLower.page) links.push('<a href="javascript:history.back()">&lsaquo; Back</a>');
    if (result.next) {
      const query = new URLSearchParams({ category, q: keyword, page: result.next });
      links.push(`<a href="/IDE/ClientToolbox.aspx?${escapeHtml(query.toString())}">More &rsaquo;</a>`);
    }
    if (links.length) body += `<div class="pager">${links.join('')}</div>`;
    html(ctx, body + SCRIPT);
  }

  // --- inserting ---------------------------------------------------------------------------

  const REFERENT = 'RBX2017TOOLBOX';
  const xmlModel = (items) => '<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" '
    + `xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">\n${items}</roblox>\n`;

  function meshModel(id, name) {
    return xmlModel(`<Item class="Part" referent="${REFERENT}0"><Properties>`
      + `<string name="Name">${xmlText(name)}</string><bool name="Anchored">true</bool>`
      + '<Vector3 name="size"><X>4</X><Y>4</Y><Z>4</Z></Vector3>'
      + `</Properties><Item class="SpecialMesh" referent="${REFERENT}1"><Properties>`
      + '<string name="Name">Mesh</string><token name="MeshType">5</token>'
      + `<Content name="MeshId"><url>rbxassetid://${id}</url></Content>`
      + '<Vector3 name="Scale"><X>1</X><Y>1</Y><Z>1</Z></Vector3>'
      + '</Properties></Item></Item>\n');
  }

  function animationModel(id, name) {
    return xmlModel(`<Item class="Animation" referent="${REFERENT}0"><Properties>`
      + `<string name="Name">${xmlText(name)}</string>`
      + `<Content name="AnimationId"><url>rbxassetid://${id}</url></Content>`
      + '</Properties></Item>\n');
  }

  // How something goes into a place: as it is, or as the object that uses it.
  function insertKind(id, type) {
    const made = userassets.get(id);
    if (type === 3) return 'sound';
    if (type === 24) return 'animation';
    if (type === 5) return 'script';
    return type === 4 || (type === 40 && (!made || made.ext === 'mesh')) ? 'mesh' : 'model';
  }

  function scriptModel(source, name) {
    return xmlModel(`<Item class="Script" referent="${REFERENT}0"><Properties>`
      + `<string name="Name">${xmlText(name)}</string>`
      + `<ProtectedString name="Source"><![CDATA[${xmlSource(source)}]]></ProtectedString>`
      + '</Properties></Item>\n');
  }

  function soundModel(id, name) {
    return xmlModel(`<Item class="Sound" referent="${REFERENT}0"><Properties>`
      + `<string name="Name">${xmlText(name)}</string>`
      + `<Content name="SoundId"><url>rbxassetid://${id}</url></Content>`
      + '<float name="Volume">0.5</float>'
      + '</Properties></Item>\n');
  }

  // Converted files waiting to be inserted: key -> { userId, bytes, at }.
  const files = new Map();
  const converting = new Set(); // accounts, one file at a time each
  function forgetFiles(room = 0) {
    let size = room;
    for (const [key, file] of files) if (Date.now() - file.at > FILE_MS) files.delete(key);
    for (const file of files.values()) size += file.bytes.length;
    for (const [key, file] of files) {
      if (size <= KEEP_FILES) break;
      files.delete(key);
      size -= file.bytes.length;
    }
  }

  // POST ide/toolbox/file: a model file -> { key }
  async function upload(ctx) {
    const json = (status, body) => sendUtf8(ctx, status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(body));
    if (ctx.method !== 'POST') return json(405, { error: 'use POST' });
    const account = accounts.fromRequest(ctx.req);
    if (!account) return json(401, { error: 'Log in to Studio first.' });
    if (converting.has(account.userId)) return json(429, { error: 'Your last file is still being read.' });
    converting.add(account.userId);
    try {
      const { bytes } = await convertModel(await ctx.body(MAX_FILE));
      const key = crypto.randomBytes(16).toString('hex');
      forgetFiles(bytes.length);
      files.set(key, { userId: account.userId, bytes, at: Date.now() });
      return json(200, { key });
    } catch (error) {
      if (error.status) throw error; // too big or cut off: server.js answers
      return json(422, { error: error.message });
    } finally {
      converting.delete(account.userId);
    }
  }

  // asset/?id=<id>&toolbox=<model|mesh|sound|animation|script|file> (lib/routes.js assetEndpoint): the
  // engine only loads content from asset paths, so inserts use that address.
  async function insert(ctx) {
    const id = String(ctx.queryLower.id || '');
    const kind = String(ctx.queryLower.toolbox || 'model');
    if (!/^\d{1,20}$/.test(id)) return sendUtf8(ctx, 400, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Invalid id');
    const headers = { 'Content-Type': 'text/xml; charset=utf-8', 'Cache-Control': 'no-store' };
    if (kind === 'file') {
      forgetFiles();
      const file = files.get(String(ctx.queryLower.key || ''));
      const account = accounts.fromRequest(ctx.req);
      if (!file || !account || account.userId !== file.userId) return sendUtf8(ctx, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'That file is gone. Insert it again.');
      return send(ctx, 200, Object.assign({}, headers, { 'Content-Type': 'application/octet-stream' }), file.bytes);
    }
    if (userassets.known(id)) { // made here (lib/userassets.js)
      const found = ownFile(ctx, id);
      if (!found) return sendUtf8(ctx, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Asset unavailable');
      const { type, name } = found.item;
      const as = insertKind(id, type);
      if (as === 'model') return send(ctx, 200, Object.assign({}, headers, { 'Content-Type': found.type }), found.bytes);
      return sendUtf8(ctx, 200, headers, as === 'mesh' ? meshModel(id, name) : as === 'sound' ? soundModel(id, name) : as === 'script' ? scriptModel(found.bytes.toString('utf8'), name) : animationModel(id, name));
    }
    if (kind === 'mesh' || kind === 'sound') {
      let name = kind === 'mesh' ? 'Mesh' : 'Sound';
      try { name = ((await details([id])).get(id) || {}).name || name; } catch (error) { /* keep the plain name */ }
      return sendUtf8(ctx, 200, headers, kind === 'mesh' ? meshModel(id, name) : soundModel(id, name));
    }
    let model = converted.get(id);
    if (!model) {
      const bytes = await assetBytes(id);
      if (!bytes) return sendUtf8(ctx, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Asset unavailable');
      try {
        model = (await convertModel(bytes)).bytes;
      } catch (error) {
        return sendUtf8(ctx, 422, { 'Content-Type': 'text/plain; charset=utf-8' }, `Could not convert this model: ${error.message}`);
      }
      converted.set(id, model);
    }
    send(ctx, 200, Object.assign({}, headers, { 'Content-Type': 'application/octet-stream' }), model);
  }

  return { page, insert, upload };
};

// The same search, for the Library (lib/library.js).
Object.assign(module.exports, { search, details, creatorByName, CUTOFF });
