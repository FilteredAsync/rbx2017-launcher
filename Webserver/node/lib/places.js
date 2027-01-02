'use strict';

// The server's game library: every place it can host, each with a permanent
// place ID. Uploading a place gives it the next free ID, which never changes
// and is never handed out again (saves and thumbnails are kept by place ID).
//
//   Webserver/node/data/places.json            the library
//   Server/content/places/<placeId>.rbxl       uploaded places (binary; older ones .rbxlx, XML)
//   Server/content/places/old/                 replaced versions (last 3 kept; /manage can restore them)
//   Server/content/places/deleted/             removed places
//
// "enabled": true means the game is on (/manage turns games off): the always-on server
// (dedicated.js) starts a server for it when someone joins and stops it once
// it has been empty for a while; "keepRunning": true keeps one server up all
// the time (off unless ticked on /manage, also for places from before servers
// started on demand, which have no setting).
// "maxPlayers": players per server; more players get another server. The web server changes the library (lib/routes.js, /manage);
// dedicated.js reads it, takes restart requests from data/control.json and
// reports what runs in data/runner-status.json.
// "private": true: only its owner, editors and admins can play it; "price":
// what it costs to play, in R$ (lib/gameaccess.js; none is free). Both count
// for the whole game.
// "parentId": the place is a subplace of that game (its start place), as in
// a Roblox universe: it is not listed as a game of its own, players reach it
// with TeleportService, it shares the start place's DataStores, and it is
// online when the start place is (its "enabled" follows the start place's).
// Only one level: a start place is never a subplace itself.
// "converter": the game's own rule for which converter steps run, over the
// server's defaults (lib/convertsettings.js); missing means the defaults.

const fs = require('fs');
const path = require('path');
const core = require('./core');
const anticheat = require('./anticheat');
const convertsettings = require('./convertsettings');
const scriptmodes = () => require('./scriptmodes'); // which asks this file for places

const DATA = core.rootPath('Webserver', 'node', 'data');
const LIBRARY = path.join(DATA, 'places.json');
const CONTROL = path.join(DATA, 'control.json');
const STATUS = path.join(DATA, 'runner-status.json');
const CONTENT = core.rootPath('Server', 'content');
const PLACES_DIR = path.join(CONTENT, 'places');
const FIRST_UPLOAD_ID = 2000;
const DEFAULT_MAX_PLAYERS = 12;
const MAX_MAX_PLAYERS = 50;

function maxPlayersOf(place) {
  const n = Math.round(Number(place && place.maxPlayers));
  return n >= 1 && n <= MAX_MAX_PLAYERS ? n : DEFAULT_MAX_PLAYERS;
}

// Avatars in the game's servers (/manage): "R6" (the default), "R15", or
// "choice": what each player picked in the avatar editor. The game server
// asks for each player's (lib/routes.js avatarFetch).
const AVATAR_TYPES = ['R6', 'R15', 'choice'];
function avatarTypeOf(place) {
  return place && AVATAR_TYPES.includes(place.avatarType) ? place.avatarType : 'R6';
}

// The client's chat (/manage): the chat window, speech bubbles or both (the
// default). For games that draw bubbles or a chat of their own. Sent with the
// join script (lib/routes.js join); the client knows only these words.
const CHAT_STYLES = ['ClassicAndBubble', 'Classic', 'Bubble'];
function chatStyleOf(place) {
  return place && CHAT_STYLES.includes(place.chatStyle) ? place.chatStyle : CHAT_STYLES[0];
}

// Games run on Roblox 2017. Until 2026-12 a game could be set to another year
// ("engine" in its library entry), and its file was then converted for that
// year: true when it still has to be converted for 2017 (lib/routes.js
// "reconvert"), which dedicated.js does before the game's next server starts.
function needs2017(place) {
  return Boolean(place && place.engine && String(place.engine) !== '2017');
}
const KEEP_OLD_VERSIONS = 3;

function now() {
  return new Date().toISOString();
}

function cleanText(value, max) {
  return String(value === undefined || value === null ? '' : value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, max);
}

function placeKey(value) {
  const id = core.decimal(String(value === undefined || value === null ? '' : value));
  return id !== null && id !== '0' && id.length <= 15 ? id : null;
}

// --- library file -----------------------------------------------------------------

// The first library: Lumber Tycoon 2 as place 1818 (Server/content/place.rbxlx),
// plus any games an older config/dedicated.json listed.
function initialLibrary() {
  const library = { nextPlaceId: FIRST_UPLOAD_ID, places: {} };
  const add = (placeId, fields) => {
    const id = placeKey(placeId);
    if (id === null || library.places[id]) return;
    library.places[id] = Object.assign({
      name: `Place ${id}`, description: '', file: 'place.rbxlx', enabled: false, universeId: '',
      version: 1, createdAt: now(), updatedAt: now(), uploadedFrom: 'this PC', notes: [],
    }, fields);
  };
  const dedicated = core.readJsonFile(core.rootPath('config', 'dedicated.json'));
  if (dedicated && Array.isArray(dedicated.games)) {
    for (const game of dedicated.games) {
      add(game.placeId, { name: cleanText(game.name, 60) || undefined, file: game.placeFile || 'place.rbxlx', enabled: game.enabled !== false });
    }
  }
  if (core.isFile(path.join(CONTENT, 'place.rbxlx'))) {
    const config = core.assetConfig();
    add('1818', { name: 'Lumber Tycoon 2', enabled: true, universeId: config.gameUniverseId ? String(config.gameUniverseId) : '' });
  }
  for (const id of Object.keys(library.places)) {
    if (Number(id) >= library.nextPlaceId && id.length < 10) library.nextPlaceId = Number(id) + 1;
  }
  return library;
}

// The saved library, or the first one (not saved until something changes or
// ensure() is called, so a PC that is not the always-on server gets no
// library file just from someone listing games).
function load() {
  const library = core.readJsonFile(LIBRARY);
  if (library && library.places && typeof library.places === 'object') {
    if (!Number.isFinite(library.nextPlaceId)) library.nextPlaceId = FIRST_UPLOAD_ID;
    ownersOff(library);
    return library;
  }
  return initialLibrary();
}

// Before 2.2.0 owners turned their games off themselves. That is "private"
// now, and off is only for games turned off on /manage.
function ownersOff(library) {
  for (const [id, place] of Object.entries(library.places)) {
    if (!place || place.enabled || place.offByAdmin || place.parentId || !place.owner || !place.owner.userId) continue;
    place.enabled = true;
    place.private = true;
    for (const sub of subplacesIn(library, id)) library.places[sub].enabled = true;
  }
}

function exists() {
  return core.isFile(LIBRARY);
}

// Saves the first library if there is none yet (the always-on server does this).
function ensure() {
  if (!exists()) save(initialLibrary());
  return load();
}

function save(library) {
  rootCache = { at: 0, library: null };
  fs.mkdirSync(DATA, { recursive: true });
  if (!core.writeFileAtomic(LIBRARY, `${JSON.stringify(library, null, 2)}\n`)) throw new Error('could not save the place library');
}

function filePath(place) {
  return path.join(CONTENT, ...String(place.file).split('/'));
}

// --- games with several places ---------------------------------------------------------

// The start place of the game a place belongs to (its own ID for a start
// place or a place on its own); a subplace whose start place is gone counts
// as its own game.
function rootIn(library, placeId) {
  const id = placeKey(placeId);
  const place = id === null ? null : library.places[id];
  const parent = place && place.parentId ? String(place.parentId) : null;
  return parent && library.places[parent] ? parent : id;
}

// The game (universe) of a place: its start place's ID. DataStores are kept
// per game (lib/datastore.js). Reads the library at most once a second.
let rootCache = { at: 0, library: null };
function universeOf(placeId) {
  if (Date.now() - rootCache.at > 1000) rootCache = { at: Date.now(), library: load() };
  return rootIn(rootCache.library, placeId) || placeKey(placeId);
}

// A game's subplaces (place IDs, lowest first).
function subplacesIn(library, rootId) {
  return Object.keys(library.places)
    .filter((id) => id !== String(rootId) && String(library.places[id].parentId || '') === String(rootId))
    .sort((a, b) => Number(a) - Number(b));
}

// Why a place cannot become a subplace of parentId, or null.
function parentProblem(library, id, parentId) {
  const parent = library.places[parentId];
  if (!parent) return 'That game does not exist.';
  if (parentId === id) return 'A place cannot be a place of itself.';
  if (parent.parentId) return 'That place is a subplace itself. Pick the start place of its game.';
  if (id !== null && subplacesIn(library, id).length) return 'This place has places of its own. Move them out first.';
  return null;
}

// Joins a place to a game: it goes online and offline with the start place,
// and takes the game's Roblox universe (icons, badges, passes) if it has none.
function attach(place, parent, parentId) {
  place.parentId = parentId;
  place.enabled = Boolean(parent.enabled);
  delete place.offByAdmin;
  delete place.private;
  delete place.price;
  if (!place.universeId && parent.universeId) place.universeId = parent.universeId;
}

// Who made a game -> { id, name, type: 'User' | 'Group', source } or null:
// the Studio owner for games made here ("owner"); for imported Roblox games
// the original creator, looked up from the universe ID by lib/creators.js
// ("roblox"), or a name typed on /manage ("manual"). An empty typed name
// means "nobody": no lookup. Games nobody is known for, and those put there
// on /manage (place.importer), are by "Importer" ("importer"), an account
// nobody can have (lib/accounts.js); the ID stays the original creator's, since
// a game's scripts may look at it.
const IMPORTER = 'Importer';
function creatorOf(place) {
  if (!place) return null;
  if (place.owner && place.owner.userId) {
    // The account's name now (it may have been renamed since).
    let name = String(place.owner.name || '');
    try {
      const account = require('./accounts').byUserId(place.owner.userId);
      if (account && account.name) name = account.name;
    } catch (error) { /* no accounts here */ }
    return { id: Number(place.owner.userId), name, type: 'User', source: 'owner' };
  }
  const creator = place.creator;
  // A subplace with no creator of its own: its game's.
  if ((creator === undefined || place.importer) && place.parentId) {
    const parent = load().places[String(place.parentId)];
    if (parent && !parent.parentId) return creatorOf(parent);
  }
  const unknown = !creator || !creator.name;
  if (unknown || place.importer) return { id: unknown ? 0 : Number(creator.id) || 0, name: IMPORTER, type: !unknown && creator.type === 'Group' ? 'Group' : 'User', source: 'importer' };
  return {
    id: Number(creator.id) || 0,
    name: String(creator.name),
    type: creator.type === 'Group' ? 'Group' : 'User',
    source: creator.source === 'roblox' ? 'roblox' : 'manual',
  };
}

// The same for game.CreatorId. Admin scripts take 0 for an unpublished game in
// Studio and make everybody its owner, so a game whose creator is not known
// gets ID 1, which no account here has.
function scriptCreatorOf(place) {
  const creator = creatorOf(place);
  return creator && creator.id > 0 ? { id: Math.floor(creator.id), type: creator.type === 'Group' ? 'Group' : 'User' } : { id: 1, type: 'User' };
}

// What it costs to play, as in 2017: R$ 25 to 1,000, or 0 (free).
const MIN_PRICE = 25;
const MAX_PRICE = 1000;
const isPrice = (value) => value === 0 || (Number.isInteger(value) && value >= MIN_PRICE && value <= MAX_PRICE);
const priceOf = (place) => (place && isPrice(place.price) ? place.price : 0);

// Library entries as the API shows them.
function describe(placeId, place, library) {
  const game = (place.parentId && library && library.places[place.parentId]) || place;
  let size = null;
  try { size = fs.statSync(filePath(place)).size; } catch (error) { size = null; }
  return {
    placeId,
    name: place.name,
    description: place.description || '',
    enabled: Boolean(place.enabled),
    offByAdmin: place.offByAdmin === true,
    access: game.private ? 'private' : 'public',
    price: priceOf(game),
    keepRunning: place.keepRunning === true,
    // Players' gear loads into this game's backpacks (lib/avatar.js).
    allowGear: place.allowGear === true,
    avatarType: avatarTypeOf(place),
    chatStyle: chatStyleOf(place),
    maxPlayers: maxPlayersOf(place),
    file: place.file,
    fileSize: size,
    universeId: place.universeId || '',
    // The game's start place when this is a subplace, else null.
    parentId: place.parentId ? String(place.parentId) : null,
    version: place.version || 1,
    createdAt: place.createdAt,
    updatedAt: place.updatedAt,
    uploadedFrom: place.uploadedFrom || '',
    notes: Array.isArray(place.notes) ? place.notes : [],
    // Studio: who made it (may publish over it and choose editors) and who
    // else may edit it. Places uploaded on /manage have no owner: only admins.
    owner: place.owner && place.owner.userId ? { userId: Number(place.owner.userId), name: creatorOf(place).name } : null,
    editors: Array.isArray(place.editors) ? place.editors.map((e) => ({ userId: Number(e.userId), name: String(e.name || '') })) : [],
    // Who made it, as the game client and the launcher show it (creatorOf).
    creator: creatorOf(place),
    // On /manage: "Under Importer", and who made it originally.
    importer: place.importer === true,
    credit: place.creator ? String(place.creator.name || '') : '',
    // Team Create: Studio opens it on a shared cloud edit server.
    teamCreate: Boolean(place.teamCreate),
    // Where the current version came from: "teamcreate" (autosaves of a
    // Team Create server) goes live once nobody is playing; others at once.
    versionSource: place.versionSource || 'upload',
    // Converter steps this game turns on or off ({ key: bool }), or null.
    converter: convertsettings.clean(place.converter),
    // SpecialService: newer instances and functions (lib/scriptmodes.js). null:
    // an older game nobody decided for. A subplace follows its game.
    special: typeof game.special === 'boolean' ? game.special : null,
    // A new version can bring Studio's own switch; it has not been read yet.
    switchDue: place.switchRead !== (place.version || 1),
    // Every script of the game is Luau.
    luau: game.luau === true,
    anticheat: anticheat.settingsFor(place),
  };
}

function list() {
  const library = load();
  return Object.entries(library.places)
    .map(([id, place]) => describe(id, place, library))
    .sort((a, b) => Number(a.placeId) - Number(b.placeId));
}

function get(placeId) {
  const id = placeKey(placeId);
  const library = load();
  const place = id === null ? null : library.places[id];
  return place ? describe(id, place, library) : null;
}

// --- changes -----------------------------------------------------------------------

// While a server of the game is starting, RCC has its place file open, and
// Windows does not let an open file be moved: the old version cannot go to
// places/old yet. Such an error has busy: true.
const FILE_BUSY_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);

// Binary files (lib/rbxbinary.js writes converted places so, Studio
// publishes so) are stored as .rbxl, XML as .rbxlx; RCC reads either.
function storePlaceFile(placeId, bytes) {
  fs.mkdirSync(PLACES_DIR, { recursive: true });
  const ext = bytes.toString('latin1', 0, 8) === '<roblox!' ? 'rbxl' : 'rbxlx';
  const relative = `places/${placeId}.${ext}`;
  const target = path.join(CONTENT, 'places', `${placeId}.${ext}`);
  const current = ['rbxlx', 'rbxl'].filter((kind) => core.isFile(path.join(PLACES_DIR, `${placeId}.${kind}`)));
  if (current.length > 0) {
    const oldDir = path.join(PLACES_DIR, 'old');
    fs.mkdirSync(oldDir, { recursive: true });
    const stamp = now().replace(/[-:]/g, '').replace(/\..*$/, '');
    for (const kind of current) {
      try {
        fs.renameSync(path.join(PLACES_DIR, `${placeId}.${kind}`), path.join(oldDir, `${placeId}-${stamp}.${kind}`));
      } catch (error) {
        if (FILE_BUSY_CODES.has(error.code)) throw Object.assign(new Error(`the place file is in use (${error.code})`), { busy: true });
        throw error;
      }
    }
    const old = fs.readdirSync(oldDir).filter((name) => name.startsWith(`${placeId}-`)).sort();
    for (const name of old.slice(0, Math.max(0, old.length - KEEP_OLD_VERSIONS))) {
      try { fs.unlinkSync(path.join(oldDir, name)); } catch (error) { /* in use */ }
    }
  }
  if (!core.writeFileAtomic(target, bytes)) throw new Error('could not save the place file');
  return relative;
}

// Replaced versions kept in places/old (the last KEEP_OLD_VERSIONS), newest
// first -> [{ id, savedAt, replacedAt, size }]. id is the file name; savedAt
// is when that version was written (a move keeps the time), replacedAt when
// a newer one took its place.
function oldVersions(placeId) {
  const id = placeKey(placeId);
  if (id === null) return [];
  const oldDir = path.join(PLACES_DIR, 'old');
  let names = [];
  try { names = fs.readdirSync(oldDir); } catch (error) { return []; }
  const pattern = new RegExp(`^${id}-(\\d{4})(\\d{2})(\\d{2})T(\\d{2})(\\d{2})(\\d{2})\\.rbxlx?$`);
  const list = [];
  for (const name of names) {
    const match = pattern.exec(name);
    if (!match) continue;
    let stat;
    try { stat = fs.statSync(path.join(oldDir, name)); } catch (error) { continue; }
    if (!stat.isFile()) continue;
    const [, y, mo, d, h, mi, s] = match;
    list.push({ id: name, savedAt: new Date(stat.mtimeMs).toISOString(), replacedAt: `${y}-${mo}-${d}T${h}:${mi}:${s}Z`, size: stat.size });
  }
  return list.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

// The bytes of one of oldVersions(placeId), or null.
function oldVersionBytes(placeId, versionId) {
  const found = oldVersions(placeId).find((version) => version.id === versionId);
  if (!found) return null;
  try { return fs.readFileSync(path.join(PLACES_DIR, 'old', found.id)); } catch (error) { return null; }
}

// Drops one of oldVersions(placeId): after it was restored it is the current
// file, and listing it again would only offer the same file twice. savedAt
// must still match, in case the file it replaced moved in under the same
// name (both within one second).
function removeOldVersion(placeId, versionId, savedAt) {
  const found = oldVersions(placeId).find((version) => version.id === versionId);
  if (!found || found.savedAt !== savedAt) return false;
  try { fs.unlinkSync(path.join(PLACES_DIR, 'old', found.id)); return true; } catch (error) { return false; }
}

// A new place from an already converted .rbxlx -> its description.
// parentId: make it a subplace of that game (checked first: a bad one
// throws with badParent: true and stores nothing).
function create({ name, description, universeId, enabled, access, bytes, notes, from, owner, parentId, importer }) {
  const library = load();
  const parentKey = placeKey(parentId);
  if (parentKey !== null) {
    const problem = parentProblem(library, null, parentKey);
    if (problem) throw Object.assign(new Error(problem), { badParent: true });
  }
  let id = Math.max(library.nextPlaceId, FIRST_UPLOAD_ID);
  while (library.places[String(id)]) id++;
  const placeId = String(id);
  const file = storePlaceFile(placeId, bytes);
  library.places[placeId] = {
    name: cleanText(name, 60) || `Place ${placeId}`,
    description: cleanText(description, 1000),
    file,
    enabled: Boolean(enabled),
    // New games start when someone joins (turn on "keep running" on /manage).
    keepRunning: false,
    maxPlayers: DEFAULT_MAX_PLAYERS,
    universeId: placeKey(universeId) || '',
    version: 1,
    createdAt: now(),
    updatedAt: now(),
    uploadedFrom: cleanText(from, 60),
    notes: Array.isArray(notes) ? notes.slice(0, 60) : [],
  };
  if (owner && owner.userId) library.places[placeId].owner = { userId: Number(owner.userId), name: String(owner.name || '') };
  else if (importer === true) library.places[placeId].importer = true;
  if (access === 'private') library.places[placeId].private = true;
  if (parentKey !== null) attach(library.places[placeId], library.places[parentKey], parentKey);
  else library.places[placeId].special = false;
  library.nextPlaceId = id + 1;
  save(library);
  return describe(placeId, library.places[placeId], library);
}

// A new file for an existing place; its servers restart with it. When the
// current file is in use (a server of the game is loading it), this waits for
// it, up to BUSY_WAIT_MS, and then throws an error with busy: true.
const BUSY_WAIT_MS = 60 * 1000;
const BUSY_RETRY_MS = 2000;

async function replaceFile(placeId, fields) {
  const started = Date.now();
  for (;;) {
    try {
      return replaceFileNow(placeId, fields);
    } catch (error) {
      if (!error.busy || Date.now() - started >= BUSY_WAIT_MS) throw error;
      await new Promise((resolve) => setTimeout(resolve, BUSY_RETRY_MS));
    }
  }
}

function replaceFileNow(placeId, { bytes, notes, universeId, from, source }) {
  const id = placeKey(placeId);
  const library = load();
  const place = id === null ? null : library.places[id];
  if (!place) return null;
  place.file = storePlaceFile(id, bytes);
  place.version = (place.version || 1) + 1;
  place.updatedAt = now();
  place.uploadedFrom = cleanText(from, 60) || place.uploadedFrom;
  if (placeKey(universeId)) setUniverse(place, placeKey(universeId));
  place.notes = Array.isArray(notes) ? notes.slice(0, 60) : [];
  place.versionSource = source || 'upload';
  save(library);
  return describe(id, place, library);
}

function update(placeId, fields) {
  const id = placeKey(placeId);
  const library = load();
  const place = id === null ? null : library.places[id];
  if (!place) return null;
  if (fields.name !== undefined) place.name = cleanText(fields.name, 60) || place.name;
  if (fields.description !== undefined) place.description = cleanText(fields.description, 1000);
  // A subplace is online when its game is: turning the start place on or off
  // turns its places too, and a subplace's own switch does nothing.
  if (fields.enabled !== undefined && !(place.parentId && library.places[place.parentId])) {
    place.enabled = Boolean(fields.enabled);
    for (const sub of subplacesIn(library, id)) library.places[sub].enabled = place.enabled;
  }
  // Turned off on /manage: its owner can't turn it on again (Develop page, Studio).
  if (fields.offByAdmin === true) place.offByAdmin = true;
  else if (fields.offByAdmin === false) delete place.offByAdmin;
  // Who can play and the price are the start place's too.
  const isGame = !(place.parentId && library.places[place.parentId]);
  if (isGame && fields.access === 'private') place.private = true;
  else if (isGame && fields.access === 'public') delete place.private;
  if (isGame && isPrice(fields.price)) {
    if (fields.price) place.price = fields.price;
    else delete place.price;
  }
  if (fields.keepRunning !== undefined && fields.keepRunning !== null) place.keepRunning = Boolean(fields.keepRunning);
  if (fields.allowGear !== undefined && fields.allowGear !== null) place.allowGear = Boolean(fields.allowGear);
  const scriptsWere = `${place.special} ${place.luau === true}`;
  if (isGame && fields.luau === true) place.luau = true;
  else if (isGame && fields.luau === false) delete place.luau;
  if (isGame && (fields.special === true || fields.special === false)) {
    place.special = fields.special;
    if (!place.special) delete place.luau;
    // This is newer than what the files say.
    for (const one of [id, ...subplacesIn(library, id)]) library.places[one].switchRead = library.places[one].version || 1;
  } else if (isGame && fields.luau === true) place.special = true;
  if (AVATAR_TYPES.includes(fields.avatarType)) place.avatarType = fields.avatarType;
  if (CHAT_STYLES.includes(fields.chatStyle)) place.chatStyle = fields.chatStyle;
  if (fields.maxPlayers !== undefined && fields.maxPlayers !== null && fields.maxPlayers !== '') {
    const n = Math.round(Number(fields.maxPlayers));
    if (n >= 1 && n <= MAX_MAX_PLAYERS) place.maxPlayers = n;
  }
  if (fields.universeId !== undefined) setUniverse(place, placeKey(fields.universeId) || '');
  if (fields.teamCreate !== undefined) place.teamCreate = Boolean(fields.teamCreate);
  // Its anti-cheat settings; only what differs from the defaults is kept.
  if (fields.anticheat !== undefined) {
    const own = Object.entries(anticheat.clean(fields.anticheat) || {}).filter(([key, value]) => value !== anticheat.DEFAULTS[key]);
    if (own.length) place.anticheat = Object.fromEntries(own);
    else delete place.anticheat;
  }
  // The game's converter rule; null or {} goes back to the defaults.
  if (fields.converter !== undefined) {
    const rule = convertsettings.clean(fields.converter);
    if (rule) place.converter = rule;
    else delete place.converter;
  }
  // A typed creator name (/manage); empty means "nobody".
  if (fields.creator !== undefined && fields.creator !== null) {
    const name = cleanText(fields.creator, 60);
    // Unchanged (or still empty) leaves a looked-up creator, or the lookup, alone.
    if (!(place.owner && place.owner.userId) && name !== (place.creator ? String(place.creator.name || '') : '')) place.creator = { name, source: 'manual' };
  }
  if (fields.importer !== undefined) {
    if (fields.importer === true) place.importer = true;
    else delete place.importer;
  }
  place.updatedAt = now();
  save(library);
  if (scriptsWere !== `${place.special} ${place.luau === true}`) for (const one of [id, ...subplacesIn(library, id)]) scriptmodes().soon(one);
  return describe(id, place, library);
}

// A subplace that becomes a game of its own: its scripts go on as they did.
function keepScripts(place, game) {
  if (game.luau === true) place.luau = true;
  else delete place.luau;
  if (typeof game.special === 'boolean') place.special = game.special;
  else delete place.special;
}

// A version's file has been looked through (lib/scriptmodes.js): "own" is the
// switch Studio put into it, if any; "uses": it has something newer. An older
// game without a switch is on when it does. -> the place, or null.
function settleSpecial(placeId, version, own, uses) {
  const id = placeKey(placeId);
  const library = load();
  const place = id === null ? null : library.places[id];
  if (!place || (place.version || 1) !== version) return null;
  const game = (place.parentId && library.places[place.parentId]) || place;
  place.switchRead = version;
  if (typeof own === 'boolean') game.special = own;
  else if (game.special === undefined && uses) game.special = true;
  else if (game.special === undefined && game === place && subplacesIn(library, id).length === 0) game.special = false;
  if (game.special === false) delete game.luau;
  save(library);
  return describe(id, place, library);
}
const subplacesOf = (placeId) => subplacesIn(load(), String(placeId));

// Makes a place a subplace of the game parentId, or its own game again
// (parentId '' or null; it stays off or private when the game was).
// -> { place } or { error }.
function setParent(placeId, parentId) {
  const id = placeKey(placeId);
  const library = load();
  const place = id === null ? null : library.places[id];
  if (!place) return { error: 'no such place' };
  const parentKey = placeKey(parentId);
  if (parentKey === null) {
    if (!place.parentId) return { place: describe(id, place) };
    const game = library.places[place.parentId];
    if (game && game.private) place.private = true;
    if (game && game.offByAdmin) place.offByAdmin = true;
    if (game) keepScripts(place, game);
    delete place.parentId;
  } else {
    if (String(place.parentId || '') === parentKey) return { place: describe(id, place, library) };
    const problem = parentProblem(library, id, parentKey);
    if (problem) return { error: problem };
    attach(place, library.places[parentKey], parentKey);
  }
  place.updatedAt = now();
  save(library);
  return { place: describe(id, place, library) };
}

// A new universe ID: a creator looked up from the old one is looked up again.
function setUniverse(place, universeId) {
  if (universeId !== (place.universeId || '') && place.creator && place.creator.source === 'roblox') delete place.creator;
  place.universeId = universeId;
}

// The creator lib/creators.js found on Roblox. Only fills a place that has
// none (a typed name or an owner wins); does not count as an edit.
function setLookedUpCreator(placeId, creator) {
  const id = placeKey(placeId);
  const library = load();
  const place = id === null ? null : library.places[id];
  if (!place || place.creator !== undefined || !creator || !creator.name) return null;
  place.creator = { id: Number(creator.id) || 0, name: cleanText(creator.name, 60), type: creator.type === 'Group' ? 'Group' : 'User', source: 'roblox' };
  save(library);
  return describe(id, place, library);
}

// Owner and editors: { owner: {userId, name} | null, editors: [{userId, name}] }.
function setAccess(placeId, { owner, editors }) {
  const id = placeKey(placeId);
  const library = load();
  const place = id === null ? null : library.places[id];
  if (!place) return null;
  if (owner !== undefined) {
    if (owner && owner.userId) place.owner = { userId: Number(owner.userId), name: String(owner.name || '') };
    else delete place.owner;
  }
  if (editors !== undefined) {
    const seen = new Set();
    place.editors = (Array.isArray(editors) ? editors : [])
      .filter((e) => e && e.userId && !seen.has(Number(e.userId)) && seen.add(Number(e.userId)))
      .slice(0, 50)
      .map((e) => ({ userId: Number(e.userId), name: String(e.name || '') }));
  }
  place.updatedAt = now();
  save(library);
  return describe(id, place, library);
}

// Takes a place off the library. Its file moves to places/deleted; its saves
// and thumbnail stay, and its place ID is never given to another place.
// A start place's subplaces become games of their own, offline.
function remove(placeId) {
  const id = placeKey(placeId);
  const library = load();
  const place = id === null ? null : library.places[id];
  if (!place) return false;
  for (const sub of subplacesIn(library, id)) {
    keepScripts(library.places[sub], place);
    delete library.places[sub].parentId;
    library.places[sub].enabled = false;
  }
  if (place.file !== 'place.rbxlx') {
    const deletedDir = path.join(PLACES_DIR, 'deleted');
    fs.mkdirSync(deletedDir, { recursive: true });
    try { fs.renameSync(filePath(place), path.join(deletedDir, `${id}-${now().replace(/[-:]/g, '').replace(/\..*$/, '')}${path.extname(place.file) || '.rbxlx'}`)); } catch (error) { /* already gone */ }
  }
  delete library.places[id];
  save(library);
  scriptmodes().forget(id);
  return true;
}

// The uploaded file a place's current version was converted from
// (places/originals/<placeId>.rbxl or .rbxlx, with <placeId>.json naming that
// version), so "Convert again" converts the original again.
// A restored older version has no original (it was converted from another).
const ORIGINALS_DIR = path.join(PLACES_DIR, 'originals');

function storeOriginal(placeId, bytes, version) {
  const id = placeKey(placeId);
  if (id === null || !Buffer.isBuffer(bytes)) return false;
  fs.mkdirSync(ORIGINALS_DIR, { recursive: true });
  const ext = bytes.toString('latin1', 0, 8) === '<roblox!' ? 'rbxl' : 'rbxlx';
  for (const kind of ['rbxl', 'rbxlx']) {
    if (kind !== ext) { try { fs.unlinkSync(path.join(ORIGINALS_DIR, `${id}.${kind}`)); } catch (error) { /* none */ } }
  }
  if (!core.writeFileAtomic(path.join(ORIGINALS_DIR, `${id}.${ext}`), bytes)) return false;
  return core.writeFileAtomic(path.join(ORIGINALS_DIR, `${id}.json`), JSON.stringify({ version, ext, savedAt: now() }));
}

// The original of the place's current version -> its path, or null.
function originalFile(place, placeId) {
  const id = placeKey(placeId);
  const info = id === null ? null : core.readJsonFile(path.join(ORIGINALS_DIR, `${id}.json`));
  if (!place || !info || info.version !== (place.version || 1) || !/^rbxlx?$/.test(String(info.ext))) return null;
  const file = path.join(ORIGINALS_DIR, `${id}.${info.ext}`);
  return core.isFile(file) ? file : null;
}

// The current version (after "Convert again") still comes from the same original.
function keepOriginal(placeId, version) {
  const id = placeKey(placeId);
  const info = id === null ? null : core.readJsonFile(path.join(ORIGINALS_DIR, `${id}.json`));
  if (!info) return false;
  return core.writeFileAtomic(path.join(ORIGINALS_DIR, `${id}.json`), JSON.stringify(Object.assign(info, { version })));
}

// --- talking to the always-on server -------------------------------------------------

// The game's file is a 2017 one now (needs2017).
function set2017(placeId) {
  const library = load();
  const place = library.places[placeKey(placeId)];
  if (!place || place.engine === undefined) return;
  delete place.engine;
  save(library);
}

// Asks dedicated.js to restart (or start) a place soon.
// extra: more fields for dedicated.js ({ privateId } or { jobId }). -> the request's ID
function request(action, placeId, extra = {}) {
  const control = core.readJsonFile(CONTROL) || {};
  const requests = Array.isArray(control.requests) ? control.requests.slice(-50) : [];
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  requests.push(Object.assign({}, extra, { id, action, placeId: String(placeId), at: now() }));
  core.writeFileAtomic(CONTROL, JSON.stringify({ requests }, null, 2));
  return id;
}

// Every server of a place, or the one with that job ID.
function requestRestart(placeId, jobId = null) {
  request('restart', placeId, jobId ? { jobId: String(jobId) } : {});
}

// Asks dedicated.js for a new server of a place (or a private server's
// server) -> the request's ID, which its status names if it cannot start one.
// openedBy: the user ID whose reserved server it is (lib/reservedservers.js).
function requestStart(placeId, privateId = null, openedBy = null) {
  return request('start', placeId, Object.assign(privateId ? { privateId: String(privateId) } : {}, openedBy === null ? {} : { openedBy }));
}

// Saves the players of one server and stops it.
function requestStopServer(placeId, jobId) {
  request('stop-server', placeId, { jobId: String(jobId) });
}

// Asks dedicated.js to start a Team Create (cloud edit) server for a place.
function requestCloudEdit(placeId) {
  request('cloudedit', placeId);
}

// Asks dedicated.js to do something with the whole server: 'update-check',
// 'update-install' or 'server-restart' (lib/updates.js, the /manage page).
function requestServer(action) {
  request(action, '0');
}

function readRequests() {
  const control = core.readJsonFile(CONTROL);
  return control && Array.isArray(control.requests) ? control.requests : [];
}

// What the always-on server last reported, or null when it is not running.
function runnerStatus() {
  const status = core.readJsonFile(STATUS);
  if (!status || !status.updatedAt) return null;
  const age = Date.now() - Date.parse(status.updatedAt);
  return Object.assign(status, { stale: !(age < 60000) });
}

function writeRunnerStatus(status) {
  fs.mkdirSync(DATA, { recursive: true });
  core.writeFileAtomic(STATUS, JSON.stringify(Object.assign({ updatedAt: now() }, status), null, 2));
}

module.exports = {
  load, exists, ensure, list, get, create, replaceFile, oldVersions, oldVersionBytes, removeOldVersion, update, setAccess, remove, filePath, placeKey,
  setParent, universeOf, rootIn, subplacesIn, subplacesOf, settleSpecial,
  priceOf, isPrice, MIN_PRICE, MAX_PRICE,
  creatorOf, scriptCreatorOf, setLookedUpCreator, maxPlayersOf, MAX_MAX_PLAYERS, avatarTypeOf, chatStyleOf, needs2017, set2017, storeOriginal, originalFile, keepOriginal,
  requestRestart, requestStart, requestStopServer, requestCloudEdit, requestServer, readRequests, runnerStatus, writeRunnerStatus,
  LIBRARY, CONTROL, STATUS,
};
