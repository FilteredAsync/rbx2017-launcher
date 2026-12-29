'use strict';

// What Studio saves besides places, and the Game Explorer's lists. The things
// themselves are in lib/userassets.js.
//
//   /UI/Save.aspx?type=Model|Lua       "Save to Roblox"            -> studio/save.html
//   /studio/plugins/publish, /studio/animations/publish  the same for a plugin and an animation
//   /studio/plugins/manage             Plugins > Manage Plugins    -> studio/plugins.html
//   /studio/animations/import          the Animation Editor's Import -> studio/animations.html
//   /universes/configure, /build/upload  "Configure Products", "Create Badge" -> studio/configure.html
//   /studio/upload?type=               what the save page sends the selection to
//   /ide/publish/uploadnew...          unions, meshes, mesh parts and their pictures, while a place is published
//   /data/upload/json                  the Game Explorer's pictures
//   /universes/...-alias...            their names (rbxgameasset://Images/x)
//   /developerproducts/...             a game's products (lib/creatorstore.js)
//
//   data/studio-names.json  { "<game>": [{ name: "Images/x", type: 1, target: "<asset>" }] }
//
//   const studioassets = require('./studioassets')({ send, sendFile, sendJson, jsonBody, askingServer, studio });
//   studioassets.routes
//   studioassets.named(ctx, name, placeIds)   answers rbxgameasset://<name>; false when no game named it
//   require('./studioassets').aliasFor(universeId, name)   -> asset number (text) or null
//
// Studio wants the new number as plain text. The save page shows anything
// else, so there an error is a 200 with the reason in it: Studio hands the
// page nothing at all of an answer that failed.

const path = require('path');
const zlib = require('zlib');
const core = require('./core');
const accounts = require('./accounts');
const places = require('./places');
const rbxbinary = require('./rbxbinary');
const userassets = require('./userassets');

const PAGES = path.join(__dirname, '..', 'studio');
const NAMES = core.rootPath('Webserver', 'node', 'data', 'studio-names.json');
const MAX_NAMES = 500; // per game
const MB = 1024 * 1024;
const MAX_BODY = 40 * MB; // read whole, so Studio gets the reason and not a cut line

// The save page's kinds, and Studio's own words for a type.
const KINDS = { model: 10, lua: 5, plugin: 38, animation: 24 };
const STUDIO_TYPES = { solidmodel: 39, animation: 24, model: 10, plugin: 38, lua: 5, image: 1, decal: 13, mesh: 4, meshpart: 40 };
const MADE_IN_STUDIO = new Set(Object.values(STUDIO_TYPES));
// What stands behind a name: an asset (1), as Studio says it.
const ASSET_NAME = 1;
const TYPE_BY_FOLDER = { images: 1, scripts: 5, meshes: 40, animations: 24 };

// --- names in a game -------------------------------------------------------------------------

let names = null;
function loadNames() {
  if (names) return names;
  const saved = core.readJsonFile(NAMES);
  if (saved === null && core.isFile(NAMES)) throw new Error('studio-names.json can\'t be read');
  names = new Map(Object.entries(saved || {}).filter(([, list]) => Array.isArray(list)));
  return names;
}
function saveNames() {
  if (!core.writeFileAtomic(NAMES, `${JSON.stringify(Object.fromEntries([...names].filter(([, list]) => list.length)))}\n`)) throw new Error('could not save studio-names.json');
}
// All places of a game share its names.
const gameOf = (universeId) => (places.exists() && places.universeOf(universeId)) || null;
const namesOf = (universeId) => loadNames().get(String(gameOf(universeId))) || [];

function aliasFor(universeId, name) {
  const found = namesOf(universeId).find((entry) => entry.name === String(name));
  return found ? found.target : null;
}

module.exports = function studioAssets({ send, sendFile, sendJson, jsonBody, askingServer, studio }) {
  const text = (ctx, status, body) => send(ctx, status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, Buffer.from(String(body)));
  const page = (name) => (ctx) => sendFile(ctx, path.join(PAGES, name), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });

  // --- saving ----------------------------------------------------------------------------------

  // The posted file; Studio may pack it, whatever its headers say.
  async function posted(ctx, type) {
    const limit = userassets.TYPES[type].max * MB;
    const tooBig = { error: `This can be up to ${userassets.TYPES[type].max} MB.`, status: 413 };
    let bytes = await ctx.body(MAX_BODY);
    if (bytes.length > limit) return tooBig;
    if (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
      try { bytes = zlib.gunzipSync(bytes, { maxOutputLength: limit }); } catch (error) {
        return error.code === 'ERR_BUFFER_TOO_LARGE' ? tooBig : { error: 'The upload could not be unpacked.', status: 400 };
      }
    }
    return { bytes };
  }

  // "Images/Sword" is the name in the game; the thing itself is just "Sword".
  const plain = (name, type) => String(name || '').replace(/^(?:images|meshes|scripts|animations)\//i, '').trim()
    .replace(/^(?:SolidModel|RenderMesh)$/, '') || userassets.TYPES[type].name;

  // -> { item } or { error, status }
  async function keep(ctx, type, { id = '', name, description = '', share = false }) {
    const account = accounts.fromRequest(ctx.req);
    if (!account) return { error: 'Log in to Studio first.', status: 401 };
    const stop = userassets.closed(account.userId);
    if (stop) return stop;
    const read = await posted(ctx, type);
    if (read.error) return read;
    // With nothing selected Studio sends a file with nothing in it.
    if (rbxbinary.isBinary(read.bytes) && read.bytes.length >= 24 && read.bytes.readInt32LE(20) === 0) return { error: 'Select something in Studio first.', status: 400 };
    const how = { trusted: Boolean(account.admin), from: 'studio' };
    if (/^[1-9]\d*$/.test(id)) {
      const item = userassets.get(id);
      if (!item || item.type !== type) return { error: 'That is not one of yours.', status: 404 };
      return userassets.replace(id, account.userId, read.bytes, how);
    }
    return userassets.create(account.userId, { type, name, description, bytes: read.bytes, share }, how);
  }

  // Studio's own uploads: the number, or why not.
  const upload = (typeOf) => async (ctx) => {
    if (ctx.method !== 'POST') return text(ctx, 405, 'use POST');
    const query = ctx.queryLower;
    const type = typeOf(query);
    if (!MADE_IN_STUDIO.has(type)) return text(ctx, 400, 'This can\u2019t be saved here.');
    const made = await keep(ctx, type, { id: String(query.assetid || ''), name: plain(query.name, type), description: /^(?:SolidModel|RenderMesh|MeshPart|Image)$/.test(query.description || '') ? '' : query.description });
    return made.error ? text(ctx, made.status || 400, made.error) : text(ctx, 200, made.item.id);
  };

  // From the save page.
  async function savePage(ctx) {
    if (ctx.method !== 'POST') return text(ctx, 405, 'use POST');
    const query = ctx.queryLower;
    const type = Object.hasOwn(KINDS, String(query.type)) ? KINDS[query.type] : 0;
    if (!type) return text(ctx, 400, 'This can\u2019t be saved here.');
    const made = await keep(ctx, type, { id: String(query.assetid || ''), name: query.name, description: query.description, share: query.share === '1' });
    return text(ctx, 200, made.error || made.item.id);
  }

  // The Game Explorer's "Add Image": a decal with its picture, so it is with
  // the others on the Develop page. Studio names the picture in the game next.
  async function uploadJson(ctx) {
    if (ctx.method !== 'POST') return sendJson(ctx, 405, { Success: false, Message: 'use POST' });
    const type = Number(ctx.queryLower.assettypeid || 13);
    if (type !== 13 && type !== 1) return sendJson(ctx, 200, { Success: false, Message: 'Only pictures can be added here.' });
    const made = await keep(ctx, 13, { name: plain(ctx.queryLower.name, 13) });
    if (made.error) return sendJson(ctx, 200, { Success: false, Message: made.error });
    return sendJson(ctx, 200, { Success: true, AssetId: Number(made.item.id), BackingAssetId: Number(made.item.image) });
  }

  // Data/Upload.ashx: a place, or with type=Lua the source of a linked script.
  async function dataUpload(ctx) {
    const query = ctx.queryLower;
    if (!/^lua$/i.test(query.type || '')) return studio.uploadPlace(ctx);
    if (ctx.method !== 'POST') return text(ctx, 405, 'use POST');
    const made = await keep(ctx, 5, { id: String(query.assetid || ''), name: plain(query.name, 5), description: query.description });
    if (made.error) return text(ctx, made.status || 400, made.error);
    return sendJson(ctx, 200, { AssetId: Number(made.item.id), AssetVersionId: Number(made.item.id), Success: true });
  }

  // GET studio/api/assets?type=model|lua|plugin|animation [&taken=1] -> what the pages list.
  function mine(ctx) {
    const account = accounts.fromRequest(ctx.req);
    if (!account) return sendJson(ctx, 401, { error: 'Log in first.' });
    const kind = String(ctx.queryLower.type || '');
    const type = Object.hasOwn(KINDS, kind) ? KINDS[kind] : 0;
    if (!type) return sendJson(ctx, 400, { error: 'No such type.' });
    const own = userassets.list((item) => item.by === account.userId && item.type === type && userassets.isUsable(item))
      .map((item) => ({ id: item.id, name: item.name, description: item.description, version: item.version, updatedAt: item.updatedAt }));
    const taken = ctx.queryLower.taken ? require('./library').taken(account.userId, [type]).map((item) => ({ id: String(item.id), name: item.name })) : [];
    return sendJson(ctx, 200, { items: own, taken, shares: Boolean(userassets.TYPES[type].shares), waits: !(account.admin || userassets.isTrusted(account.userId)) && Boolean(userassets.TYPES[type].own) });
  }

  // --- a game in the Game Explorer ---------------------------------------------------------------

  // The game (its start place) this account may edit -> { account, place } or null.
  function editing(ctx, universeId) {
    const account = accounts.fromRequest(ctx.req);
    const place = places.exists() ? places.get(gameOf(universeId)) : null;
    if (!account || !place) return null;
    const { userId } = account;
    const asked = places.get(universeId) || place;
    const may = account.admin || [place, asked].some((one) => (one.owner && one.owner.userId === userId) || one.editors.some((editor) => editor.userId === userId));
    return may ? { account, place, owner: Boolean(account.admin || (place.owner && place.owner.userId === userId)) } : null;
  }
  const notYours = (ctx) => sendJson(ctx, 403, { errors: [{ code: 0, message: 'You may not edit this game.' }], error: 'You may not edit this game.' });

  function typeOfTarget(entry) {
    const item = userassets.get(entry.target);
    return item ? item.type : TYPE_BY_FOLDER[entry.name.split('/')[0].toLowerCase()] || 1;
  }

  function listNames(ctx) {
    const game = editing(ctx, ctx.queryLower.universeid);
    const list = game && Number(ctx.queryLower.page || 1) <= 1 ? namesOf(game.place.placeId) : [];
    sendJson(ctx, 200, {
      FinalPage: true, PageSize: 50,
      Aliases: list.map((entry) => ({
        Name: entry.name, Type: entry.type, TargetId: Number(entry.target),
        Asset: { Id: Number(entry.target), TypeId: typeOfTarget(entry), Name: entry.name },
      })),
    });
  }

  // universes/(create|update|delete)-alias(-v2)
  async function changeName(ctx, match) {
    if (ctx.method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
    const game = editing(ctx, ctx.queryLower.universeid);
    if (!game) return notYours(ctx);
    const what = match[1].toLowerCase();
    const no = (message) => sendJson(ctx, 400, { errors: [{ code: 0, message }], error: message });
    const root = String(game.place.placeId);
    let list = namesOf(root).slice();
    const old = what === 'create' ? null : String((what === 'delete' ? ctx.queryLower.name : ctx.queryLower.oldname) || '');
    const before = old === null ? null : list.find((entry) => entry.name === old);
    if (old !== null && !before) return no('There is nothing with that name.');
    if (what === 'delete') list = list.filter((entry) => entry !== before);
    else {
      const body = await jsonBody(ctx);
      const name = String(body.Name === undefined ? (before || {}).name || '' : body.Name).trim();
      const target = String(body.TargetId || body.AssetId || (before || {}).target || '');
      if (!/^[^\u0000-\u001f\u007f<>"\\?&#]{1,100}$/.test(name)) return no('This name can\u2019t be used.');
      if (!/^[1-9]\d{0,14}$/.test(target)) return no('There is no asset with that number.');
      if (list.some((entry) => entry !== before && entry.name.toLowerCase() === name.toLowerCase())) return no('This name is taken.');
      if (what === 'create' && list.length >= MAX_NAMES) return no(`A game can have up to ${MAX_NAMES} named assets.`);
      const entry = { name, type: Number(body.Type) || ASSET_NAME, target };
      if (before) list[list.indexOf(before)] = entry;
      else list.push(entry);
    }
    loadNames().set(root, list);
    saveNames();
    return sendJson(ctx, 200, {});
  }

  // rbxgameasset://<name>, from any of these games -> true when it answered.
  // Sent on to the asset itself: launchers keep answers by address, and this
  // one means something else in the next game.
  function named(ctx, name, placeIds) {
    const asked = Number(ctx.queryLower.universeid) > 0 ? [String(ctx.queryLower.universeid)] : [];
    const games = asked.concat(placeIds || [], studio.openedPlace(ctx) || []);
    for (const id of games) {
      const target = aliasFor(id, name);
      if (target === null) continue;
      send(ctx, 302, { Location: `/asset/?id=${target}`, 'Cache-Control': 'no-store' }, '');
      return true;
    }
    return false;
  }

  // --- developer products ------------------------------------------------------------------------

  const productView = (item) => ({
    ProductId: item.id, DeveloperProductId: item.id, Name: item.name, Description: item.description,
    PriceInRobux: item.price, IconImageAssetId: item.icon ? item.id : 0,
  });

  // For Studio, and MarketplaceService:GetDeveloperProductsAsync in a game's servers.
  function listProducts(ctx) {
    const creatorstore = require('./creatorstore');
    const server = askingServer(ctx);
    const universe = ctx.queryLower.universeid || ctx.queryLower.placeid;
    const game = editing(ctx, universe);
    const root = game ? game.place.placeId : server ? gameOf(server.placeId) : null;
    const items = root && Number(ctx.queryLower.page || 1) <= 1 ? creatorstore.itemsOf(root, 'product').filter((item) => game || item.forSale) : [];
    sendJson(ctx, 200, { DeveloperProducts: items.map(productView), FinalPage: true, PageSize: 50, Name: game ? game.place.name : undefined, Owner: Boolean(game && game.owner) });
  }

  // Studio sends every number as text.
  async function changeProduct(ctx, match) {
    if (ctx.method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
    const creatorstore = require('./creatorstore');
    const game = editing(ctx, ctx.queryLower.universeid);
    if (!game) return notYours(ctx);
    if (!game.owner) return sendJson(ctx, 403, { error: 'Only the game\u2019s owner can change its products.' });
    const body = await jsonBody(ctx);
    const fields = { name: body.Name, description: body.Description };
    if (body.PriceInRobux !== undefined) fields.price = Number(body.PriceInRobux);
    let result;
    if (match[1].toLowerCase() === 'add') result = creatorstore.create(game.place.placeId, game.account.userId, Object.assign(fields, { kind: 'product' }));
    else {
      const item = creatorstore.get(body.ProductId);
      if (!item || item.kind !== 'product' || item.placeId !== String(game.place.placeId)) return sendJson(ctx, 404, { error: 'No such product.' });
      result = creatorstore.update(item.id, game.account.userId, fields);
    }
    return result.error ? sendJson(ctx, 400, { error: result.error }) : sendJson(ctx, 200, productView(result.item));
  }

  const routes = [
    [/^ui\/save\.aspx\/?$/i, page('save.html')],
    [/^studio\/(?:plugins|animations)\/publish\/?$/i, page('save.html')],
    [/^studio\/plugins\/manage\/?$/i, page('plugins.html')],
    [/^studio\/animations\/import\/?$/i, page('animations.html')],
    [/^(?:universes\/configure|build\/upload)\/?$/i, page('configure.html')],
    [/^studio\/api\/assets\/?$/i, mine],
    [/^studio\/upload\/?$/i, savePage],
    [/^ide\/publish\/(?:uploadnewasset|uploadexistingasset)\/?$/i, upload((query) => STUDIO_TYPES[String(query.assettypename || '').toLowerCase()])],
    [/^ide\/publish\/uploadnewanimation\/?$/i, upload(() => 24)],
    [/^ide\/publish\/uploadnewmeshpart\/?$/i, upload(() => 40)],
    [/^ide\/publish\/uploadnewmesh\/?$/i, upload(() => 4)],
    [/^ide\/publish\/uploadnewimage\/?$/i, upload(() => 1)],
    [/^data\/newasset\.ashx\/?$/i, upload((query) => Number(query.type))],
    [/^data\/upload\/json\/?$/i, uploadJson],
    [/^data\/upload\.ashx\/?$/i, dataUpload],
    [/^universes\/get-aliases\/?$/i, listNames],
    [/^universes\/(create|update|delete)-alias(?:-v2)?\/?$/i, changeName],
    [/^developerproducts\/list\/?$/i, listProducts],
    [/^developerproducts\/(add|update)\/?$/i, changeProduct],
  ];
  return { routes, named };
};

Object.assign(module.exports, { aliasFor });
