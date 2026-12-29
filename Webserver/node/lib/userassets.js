'use strict';

// Things players make: shirts, pants, T-shirts, decals, sounds, models,
// animations, meshes, unions, plugins, scripts.
//
//   data/user-assets.json    { nextId, trusted: [userId], uploads: { "<userId>": { day, count: { "<type>": n }, bytes } },
//                              refused: { "<hash>": day an admin said no },
//                              items: { "<id>": { type, name, description, by, at, updatedAt, status: "approved"|"pending"|"rejected",
//                                reason, reviewedBy, reviewedAt, version, ext, live: { version, ext, scripts, size } | null, shared, price, forSale,
//                                sales, revenue, taken, hash, size, width, height, seconds, scripts, image: <id of its picture> | null } } }
//   data/user-assets/<id>-<version>.<ext>   the file
//   data/user-assets/<id>.look.png          its picture in lists: clothes on a grey figure, a decal made smaller
//
// A shirt or a decal is two assets, as on Roblox: the picture (type 1, "of"
// says whose) and the item that names it. A picture has no state of its own.
//
// Who gets a file:
//   everybody     meshes, mesh parts, unions, animations: games break without
//                 them, so they never wait. The others once an admin approved
//                 them; a model only while its maker shares it.
//   its maker     always, and the maker's own games (viewer.owners); not any
//                 more when it was turned down.
//   nobody        what an admin took down ("down"). Scripts and plugins are
//                 for their maker only.
// A shared model saved again waits again; until then others get the version
// that was approved ("live").
//
// Numbers: 2130000000 to 2146999999, which Roblox gave out from the end of
// July 2018 on: nothing from 2017 uses them, and one that a game here does use
// is skipped. A number is never given out twice: what is gone leaves a mark
// ("gone"), or Roblox's asset with that number would turn up in its place.
//
// Money: sold() writes the sale into lib/creatorstore.js, which pays the maker.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const core = require('./core');
const accounts = require('./accounts');
const pictures = require('./pictures');
const clothpicture = require('./clothpicture');
const sounds = require('./sounds');

const DATA = core.rootPath('Webserver', 'node', 'data');
const FILE = path.join(DATA, 'user-assets.json');
const DIR = path.join(DATA, 'user-assets');
const FIRST_ID = 2130000000;
const LAST_ID = 2146999999; // the phone's stand-ins start above it (lib/mobileids.js)
const MB = 1024 * 1024;
const DAY = 24 * 3600 * 1000;
const IMAGE = 1;

// max: MB. waits: an admin looks at it first. shares: can be in the Library.
// open: everybody gets it at once. own: only its maker, until it is shared.
// saves: can be saved again under the same number.
const TYPES = {
  1: { name: 'Image', kind: 'picture', max: 4, perDay: 40, waits: true },
  2: { name: 'T-Shirt', kind: 'tshirt', max: 2, perDay: 10, waits: true, minPrice: 2 },
  3: { name: 'Audio', kind: 'sound', max: 8, perDay: 5, waits: true, shares: true },
  4: { name: 'Mesh', kind: 'mesh', max: 5, perDay: 200, open: true, shares: true },
  5: { name: 'Script', kind: 'text', max: 1, perDay: 100, own: true, saves: true },
  10: { name: 'Model', kind: 'model', max: 10, perDay: 40, own: true, shares: true, saves: true },
  11: { name: 'Shirt', kind: 'shirt', max: 2, perDay: 10, waits: true, minPrice: 5 },
  12: { name: 'Pants', kind: 'pants', max: 2, perDay: 10, waits: true, minPrice: 5 },
  13: { name: 'Decal', kind: 'picture', max: 4, perDay: 40, waits: true, shares: true },
  24: { name: 'Animation', kind: 'model', max: 10, perDay: 40, open: true, shares: true, saves: true },
  38: { name: 'Plugin', kind: 'model', max: 5, perDay: 10, own: true, saves: true },
  39: { name: 'Union', kind: 'model', max: 10, perDay: 1000, open: true },
  40: { name: 'Mesh Part', kind: 'mesh', max: 5, perDay: 200, open: true, shares: true },
};
const CLOTHES = new Set([2, 11, 12]);
const TEMPLATE = [585, 559];
const MAX_SIDE = 1024;
const MAX_SECONDS = 7 * 60;
const MAX_PRICE = 10000;
const MAX_WAITING = 20; // per player
const MAX_WAITING_ALL = 500;
const MAX_DAY_BYTES = 200 * MB; // per player
const MAX_BYTES = 1024 * MB; // per player, all of it
const MAX_SAVES = 300; // a day, of things saved again
const MAX_TRIES = 150; // an hour
const MAX_UNPACKED = 256 * MB; // a model, once its data is unpacked
const KEEP_REFUSED = 30 * DAY; // an admin can still look at it, and change their mind
// The item's model: class, the property that names the picture, name.
const MODEL = { 2: ['ShirtGraphic', 'Graphic', 'Shirt Graphic'], 11: ['Shirt', 'ShirtTemplate', 'Shirt'], 12: ['Pants', 'PantsTemplate', 'Pants'], 13: ['Decal', 'Texture', 'Decal'] };
const TYPE_OF = {
  png: 'image/png', jpg: 'image/jpeg', mp3: 'audio/mpeg', ogg: 'audio/ogg', rbxmx: 'text/xml; charset=utf-8',
  rbxm: 'application/octet-stream', mesh: 'application/octet-stream', lua: 'text/plain; charset=utf-8',
};

const no = (error, status = 400) => ({ error, status });
const GONE = no('That is gone.', 404);

// --- the file --------------------------------------------------------------------------

let data = null;
function load() {
  if (data) return data;
  const saved = core.readJsonFile(FILE);
  // A file that is there but can't be read must not be written over with nothing.
  if (saved === null && core.isFile(FILE)) throw new Error('user-assets.json can\'t be read');
  const given = saved || {};
  const object = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
  data = {
    nextId: Math.max(FIRST_ID, Number(given.nextId) || 0),
    trusted: Array.isArray(given.trusted) ? given.trusted.map(Number).filter((id) => id > 0) : [],
    uploads: object(given.uploads), refused: object(given.refused), items: object(given.items),
  };
  for (const id of Object.keys(data.items)) data.nextId = Math.max(data.nextId, Number(id) + 1);
  return data;
}
function save() {
  fs.mkdirSync(DATA, { recursive: true });
  if (!core.writeFileAtomic(FILE, `${JSON.stringify(load())}\n`)) throw new Error('could not save user-assets.json');
}
function put(name, bytes) {
  fs.mkdirSync(DIR, { recursive: true });
  if (!core.writeFileAtomic(path.join(DIR, name), bytes)) throw new Error('could not save the file');
}
const drop = (name) => { try { fs.unlinkSync(path.join(DIR, name)); } catch (error) { /* gone already */ } };
const nameOf = (id, { version, ext }) => `${id}-${version}.${ext}`;
// What others get of a model, also after it is saved again (item.live).
const liveOf = ({ version, ext, scripts, size }) => ({ version, ext, scripts, size });
const lookOf = (id) => `${id}.look.png`;

const key = (id) => (/^\d{10}$/.test(String(id)) && Number(id) >= FIRST_ID && Number(id) <= LAST_ID ? String(id) : null);
const raw = (id) => { const k = key(id); return k ? load().items[k] || null : null; };
// A number that was given out here, even if nothing is behind it any more.
const known = (id) => Boolean(raw(id));
const isItem = (id) => { const item = raw(id); return Boolean(item && !item.gone); };
const get = (id) => (isItem(id) ? Object.assign({ id: String(id) }, raw(id)) : null);
const mainOf = (item) => (item && item.of ? load().items[item.of] || null : item);

function list(test = () => true) {
  const found = [];
  for (const [id, item] of Object.entries(load().items)) if (!item.gone && !item.of && test(item)) found.push(Object.assign({ id }, item));
  return found.sort((a, b) => b.id - a.id);
}
// For lists with Roblox's own things in them: those go on when the file can't be read.
function listOrNone(test) {
  try {
    return list(test);
  } catch (error) {
    core.assetLog(`user assets: ${error.message}`);
    return [];
  }
}
const waiting = () => list((item) => item.status === 'pending' && !item.hidden).length;

function takeId() {
  const all = load();
  const assets = require('./assets');
  const used = (id) => all.items[id] || core.isFile(path.join(core.cacheDir('assets'), `id-${id}.bin`)) || assets.findOverride(String(id));
  while (used(all.nextId)) all.nextId++;
  if (all.nextId > LAST_ID) throw new Error('no asset numbers left');
  return String(all.nextId++);
}

// --- who may see what ---------------------------------------------------------------------

const ruleOf = (item) => TYPES[item.type] || {};
// Everybody gets it (some version of it).
const isOpen = (item) => Boolean(!item.down && (ruleOf(item).open || (item.status === 'approved' && ruleOf(item).waits) || (ruleOf(item).own && item.shared && item.live)));
// viewer: { userId, admin, owners: [userId] } or null. owners: whose game asks.
const isMine = (item, viewer) => Boolean(viewer) && (Number(viewer.userId) === item.by || (viewer.owners || []).includes(item.by));

// Its maker can still use it: also a model that may not be shared.
const isUsable = (item) => !item.hidden && !item.down && (item.status !== 'rejected' || Boolean(ruleOf(item).own));

// The version this viewer gets -> { version, ext, open } or null.
function versionFor(item, viewer) {
  const main = mainOf(item);
  if (!main || item.gone || main.down) return null;
  const open = isOpen(main);
  const mine = isMine(main, viewer) && (ruleOf(main).own || main.status !== 'rejected');
  const checking = Boolean(viewer && viewer.admin) && main.status === 'pending';
  const newest = { version: item.version, ext: item.ext };
  const live = item.live || newest;
  if (mine || checking) return Object.assign(newest, { open: open && live.version === item.version });
  return open ? Object.assign({}, live, { open: true }) : null;
}

// Its file -> { file, type, open } or null. open: anybody may keep it.
function file(id, viewer = null) {
  const item = raw(id);
  const version = item ? versionFor(item, viewer) : null;
  if (!version) return null;
  const at = path.join(DIR, nameOf(id, version));
  return core.isFile(at) ? { file: at, type: TYPE_OF[version.ext] || 'application/octet-stream', open: version.open } : null;
}

// Clothes that wait, for the game server that dresses their maker: the item
// only names its picture (lib/storefiles.js).
function waitingClothes(id) {
  const item = raw(id);
  return item && CLOTHES.has(item.type) && item.status === 'pending' && !item.down ? file(id, { userId: item.by }) : null;
}

// Its picture in lists and shops, as file(); null for what has none.
function thumbnail(id, viewer = null) {
  const item = raw(id);
  const version = item ? versionFor(item, viewer) : null;
  if (!version) return null;
  const look = path.join(DIR, lookOf(id));
  if (core.isFile(look)) return { file: look, type: 'image/png', open: version.open };
  if (item.image) return file(item.image, viewer);
  return item.type === IMAGE ? file(id, viewer) : null;
}

// For /manage: also what was turned down or taken down, while it is still here.
function anyFile(id, what = 'file') {
  const item = raw(id);
  if (!item || item.gone) return null;
  const image = item.image ? raw(item.image) : null;
  const pick = what === 'look' ? lookOf(id) : what === 'picture' && image ? nameOf(item.image, image) : nameOf(id, item);
  const at = path.join(DIR, pick);
  return core.isFile(at) ? { file: at, type: TYPE_OF[pick.split('.').pop()] || 'application/octet-stream' } : null;
}

// What stands in for a file an admin took down -> { type, bytes } or null.
// Launchers up to 2.3 go on using the copy they kept when an asset is gone
// (lib/proxycache.js), so they need something else to keep.
const EMPTY = {
  png: () => ({ type: 'image/png', bytes: pictures.encode({ width: 2, height: 2, data: Buffer.alloc(16) }) }),
  model: () => ({ type: 'text/xml; charset=utf-8', bytes: Buffer.from(`${XML_HEAD}</roblox>\n`) }),
  sound: () => {
    const bytes = Buffer.alloc(44 + 800, 128);
    bytes.write('RIFF', 0); bytes.writeUInt32LE(836, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
    bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(8000, 28); bytes.writeUInt16LE(1, 32); bytes.writeUInt16LE(8, 34); bytes.write('data', 36); bytes.writeUInt32LE(800, 40);
    return { type: 'audio/wav', bytes };
  },
};
function standIn(id) {
  const item = raw(id);
  const main = mainOf(item);
  if (!main || !(main.down || main.gone)) return null;
  const { kind } = TYPES[item.type] || {};
  if (item.type === IMAGE) return EMPTY.png();
  if (kind === 'sound') return EMPTY.sound();
  return kind === 'mesh' || kind === 'text' ? null : EMPTY.model();
}

// --- what is in an upload ------------------------------------------------------------------

const XML_HEAD = '<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">\n';
function modelXml(type, imageId) {
  const [className, property, name] = MODEL[type];
  return `${XML_HEAD}\t<External>null</External>\n\t<External>nil</External>\n`
    + `\t<Item class="${className}" referent="RBX0">\n\t\t<Properties>\n\t\t\t<Content name="${property}"><url>http://www.roblox.com/asset/?id=${imageId}</url></Content>\n`
    + `\t\t\t<string name="Name">${name}</string>\n\t\t\t<bool name="archivable">true</bool>\n\t\t</Properties>\n\t</Item>\n</roblox>\n`;
}

const hashOf = (...parts) => { const hash = crypto.createHash('sha256'); for (const part of parts) hash.update(part); return hash.digest('hex').slice(0, 32); };

// A picture smaller, keeping its shape.
function fit(picture, side) {
  const edge = Math.max(picture.width, picture.height);
  if (edge <= side) return picture;
  const square = pictures.shrink(picture, side, { edge });
  const [width, height] = [picture.width, picture.height].map((n) => Math.max(1, Math.round((n / edge) * side)));
  const out = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) square.data.copy(out, y * width * 4, y * side * 4, (y * side + width) * 4);
  return { width, height, data: out };
}

function readPicture(type, bytes) {
  const picture = pictures.read(bytes);
  if (!picture || !(picture.width > 0 && picture.height > 0)) return no('Use a PNG or JPG picture.');
  const template = type === 11 || type === 12;
  if (template && (picture.width !== TEMPLATE[0] || picture.height !== TEMPLATE[1])) return no(`Your picture is ${picture.width} x ${picture.height}. It has to be 585 x 559, like the template.`);
  const big = Math.max(picture.width, picture.height);
  if (big > 2 * MAX_SIDE || (picture.type === 'jpg' && big > MAX_SIDE)) return no(`Your picture is ${picture.width} x ${picture.height}. It can be up to 1024 x 1024.`);
  let pixels = picture.type === 'png' ? pictures.decode(picture.bytes, 2 * MAX_SIDE) : null;
  if (picture.type === 'png' && !pixels) return no('This PNG can\u2019t be read. Save it again without interlacing.');
  if (template && !pixels) return no('Use a PNG picture.');
  if (pixels && big > MAX_SIDE) {
    pixels = fit(pixels, MAX_SIDE);
    Object.assign(picture, { width: pixels.width, height: pixels.height, bytes: pictures.encode(pixels) });
  }
  if (pixels && !pictures.used(pixels)) return no('This picture is empty.');
  const hash = pixels ? hashOf(`${pixels.width}x${pixels.height} `, pixels.data) : hashOf(picture.bytes);
  let look = null;
  if (CLOTHES.has(type)) {
    // A T-shirt from a JPG has no figure: there is no JPG reader here.
    look = pixels ? clothpicture.draw(TYPES[type].kind, pixels, 420) : null;
  } else if (pixels && Math.max(pixels.width, pixels.height) > 420) look = pictures.encode(fit(pixels, 420));
  return { bytes: picture.bytes, ext: picture.type, width: picture.width, height: picture.height, hash, look };
}

function readSound(bytes) {
  const sound = sounds.read(bytes);
  if (!sound) return no('Use an MP3 or OGG file.');
  if (sound.seconds > MAX_SECONDS + 1) return no('Sounds can be up to 7 minutes long.');
  return { bytes: sound.bytes, ext: sound.type, seconds: Math.round(sound.seconds * 10) / 10, hash: hashOf(sound.bytes) };
}

// A mesh file ("version 2.00" and so on), as the 2017 engine reads it.
function readMesh(bytes) {
  const wrong = no('This is not a mesh file the game can read.');
  if (!/^version \d\.\d\d\r?\n/.test(bytes.toString('latin1', 0, 14))) return wrong;
  let out = bytes;
  try {
    const { normalizeAsset, needsNormalizing } = require('./mesh');
    if (needsNormalizing(bytes.subarray(0, 32))) {
      const result = normalizeAsset(bytes);
      if (result.changes.includes('mesh-unconverted')) return wrong;
      out = result.bytes;
    }
  } catch (error) {
    return wrong;
  }
  const start = out.indexOf(10) + 1;
  if (out.toString('latin1', 8, 9) === '1') { // text: the number of faces, then [x,y,z] nine times each
    return /^\d{1,6}\r?\n\s*\[[-\d.eE+, ]+\]/.test(out.toString('latin1', start, start + 200)) ? { bytes: out, ext: 'mesh', hash: hashOf(bytes) } : wrong;
  }
  if (out.length < start + 12) return wrong;
  const [head, vertex, face] = [out.readUInt16LE(start), out[start + 2], out[start + 3]];
  const [vertices, faces] = [out.readUInt32LE(start + 4), out.readUInt32LE(start + 8)];
  const facesAt = start + head + vertices * vertex;
  if (vertex < 32 || face !== 12 || !vertices || !faces || facesAt + faces * 12 > out.length) return wrong;
  for (let at = facesAt; at < facesAt + faces * 12; at += 4) if (out.readUInt32LE(at) >= vertices) return wrong;
  return { bytes: out, ext: 'mesh', hash: hashOf(bytes) };
}

// A small file can hold a lot: how much is written in it, before any of it is unpacked.
function tooBig(bytes) {
  const { isBinary, reader } = require('./rbxbinary');
  if (!isBinary(bytes)) return false;
  try { return reader.chunks(bytes).reduce((sum, chunk) => sum + chunk.size, 0) > MAX_UNPACKED; } catch (error) { return false; }
}

// What is in a model: { "<class>": how many }; null when it can't be read.
function classesIn(bytes) {
  const { isBinary, reader } = require('./rbxbinary');
  const classes = Object.create(null);
  const count = (name, n) => { classes[name] = (classes[name] || 0) + n; };
  if (!isBinary(bytes)) {
    // Also in the text of scripts: too many is better than one that hides.
    const text = bytes.toString('latin1');
    for (const [, inside] of text.matchAll(/<\s*item\b([^<>]*)/gi)) {
      const name = /\bclass\s*=\s*["']\s*([A-Za-z]\w*)\s*["']/i.exec(inside);
      count(name ? name[1] : '?', 1);
    }
    return classes['?'] && /<\s*item\b(?![^<>]*\bclass\s*=\s*["']\s*[A-Za-z]\w*\s*["'])/i.test(text.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')) ? null : classes;
  }
  try {
    for (const chunk of reader.chunks(bytes)) {
      if (chunk.name !== 'INST') continue;
      // Packed data grows by 255 at most: more is no honest file.
      if (chunk.size > (chunk.end - chunk.start) * 260 + 64 || chunk.size > 64 * MB) return null;
      const inside = reader.chunkData(bytes, chunk);
      const length = inside.readUInt32LE(4);
      if (length > 200) return null;
      const many = inside.readUInt32LE(9 + length);
      if (13 + length + many * 4 > inside.length) return null;
      count(inside.toString('latin1', 8, 8 + length), many);
    }
    return classes;
  } catch (error) {
    return null;
  }
}

// What everybody gets without an admin looking holds this and nothing else.
const ONLY = {
  24: { has: 'KeyframeSequence', also: ['Keyframe', 'KeyframeMarker', 'Pose', 'NumberPose', 'AnimationRigData', 'Folder'], error: 'Save only the animation (its KeyframeSequence) to a file.' },
  39: { has: 'PartOperationAsset', also: [], error: 'This is not a union.' },
  40: { has: 'MeshPart', also: ['Decal', 'Texture', 'Attachment'], error: 'This is not a mesh part.' },
};
const SCRIPTS = ['Script', 'LocalScript', 'ModuleScript'];

// The converter asks for the meshes of a model's unions (lib/routes.js assetBytes).
let assetBytes = async () => null;
const setAssetBytes = (fetch) => { assetBytes = fetch; };
let converter = null;
async function readModel(type, bytes, from) {
  const { isModel } = require('./modelconvert');
  if (!isModel(bytes)) return no('Use a Roblox model file (.rbxm or .rbxmx).');
  if (tooBig(bytes)) return no('This model is too big.', 413);
  let out = bytes;
  // Studio 2017 wrote it itself: it is already as games need it.
  if (from !== 'studio') {
    if (!converter) converter = require('./convertchild')({ assetBytes: (id) => assetBytes(id) });
    try { out = (await converter.convertModel(bytes)).bytes; } catch (error) { return no(error.message, /^Too many files/.test(error.message) ? 429 : 400); }
  }
  const classes = classesIn(out);
  if (!classes) return no('This model file is damaged.');
  const only = ONLY[type];
  if (only && !(classes[only.has] && Object.keys(classes).every((name) => name === only.has || only.also.includes(name)))) return no(only.error);
  const scripts = SCRIPTS.reduce((sum, name) => sum + (classes[name] || 0), 0);
  const binary = require('./rbxbinary').isBinary(out);
  return { bytes: out, ext: binary ? 'rbxm' : 'rbxmx', scripts, hash: hashOf(bytes) };
}

function readText(bytes) {
  const text = bytes.toString('utf8');
  if (text.includes('\u0000') || text.includes('\ufffd')) return no('Use a text file with a script.');
  return { bytes: Buffer.from(text), ext: 'lua', hash: hashOf(bytes) };
}

async function readUpload(type, bytes, from) {
  const rule = TYPES[type];
  if (!Buffer.isBuffer(bytes) || !bytes.length) return no('Choose a file.');
  if (bytes.length > rule.max * MB) return no(`This file can be up to ${rule.max} MB.`, 413);
  if (rule.kind === 'sound') return readSound(bytes);
  if (rule.kind === 'text') return readText(bytes);
  // Studio saves a mesh part as a model with the part in it.
  if (rule.kind === 'mesh' && !(type === 40 && require('./modelconvert').isModel(bytes))) return readMesh(bytes);
  if (rule.kind === 'model' || rule.kind === 'mesh') return readModel(type, bytes, from);
  return readPicture(type, bytes);
}

// --- limits -------------------------------------------------------------------------------

const today = () => new Date().toISOString().slice(0, 10);
function uploadsOf(userId) {
  const { uploads } = load();
  const day = today();
  for (const id of Object.keys(uploads)) if (uploads[id].day !== day) delete uploads[id];
  return uploads[String(userId)] || { day, count: {}, bytes: 0 };
}
function countUpload(userId, type, bytes) {
  const mine = uploadsOf(userId);
  mine.count[type] = (mine.count[type] || 0) + 1;
  mine.bytes += bytes;
  load().uploads[String(userId)] = mine;
}
const waitingOf = (userId) => list((item) => item.by === Number(userId) && item.status === 'pending').length;

// -> { perDay, left, waiting }: how many of this type may still come today.
function limits(userId, type) {
  const rule = TYPES[type];
  const perDay = rule ? rule.perDay : 0;
  return { perDay, left: Math.max(0, perDay - (uploadsOf(userId).count[type] || 0)), waiting: waitingOf(userId), maxWaiting: MAX_WAITING };
}

// Broken files cost the server work too: tries per hour, in memory.
const tries = new Map();
function tooManyTries(userId, type) {
  const now = Date.now();
  for (const [id, entry] of tries) if (now - entry.at > 3600 * 1000) tries.delete(id);
  const entry = tries.get(Number(userId)) || { at: now, n: 0 };
  entry.n += TYPES[type].open ? 0.1 : 1;
  tries.set(Number(userId), entry);
  return entry.n > MAX_TRIES;
}
const TRIES = no('Too many tries. Wait an hour.', 429);
const TODAY = no('That is enough for today. Try again tomorrow.', 429);
const SPACE = no('Your space is used up. Delete something first.', 429);
const WAITING = no('Too many of yours are waiting to be checked. Try again later.', 429);
const WAITING_ALL = no('Too many uploads are waiting to be checked. Try again later.', 429);

const spaceOf = (userId) => list((item) => item.by === userId).reduce((sum, item) => sum + (item.size || 0), 0);
// One more of theirs may wait for an admin.
const mayWait = (userId) => (waitingOf(userId) >= MAX_WAITING ? WAITING : waiting() >= MAX_WAITING_ALL ? WAITING_ALL : null);

// Before an upload is even read: null, or why this player can't send any now.
function closed(userId) {
  const stop = mayMake(userId);
  if (stop) return stop;
  const entry = tries.get(Number(userId));
  if (entry && Date.now() - entry.at <= 3600 * 1000 && entry.n >= MAX_TRIES) return TRIES;
  return uploadsOf(userId).bytes >= MAX_DAY_BYTES ? TODAY : null;
}

// --- making and changing ---------------------------------------------------------------------

const oneLine = (text, max) => String(text === undefined || text === null ? '' : text).replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanText = (text, max) => String(text || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const said = (by, text) => require('./moderation').say(by, text, { source: 'item page' });

const isTrusted = (userId) => load().trusted.includes(Number(userId));
function trust(userId, on) {
  const all = load();
  const id = Number(userId);
  all.trusted = all.trusted.filter((one) => one !== id);
  if (on) all.trusted.push(id);
  save();
  return all.trusted.slice();
}

function mayMake(by) {
  if (!(Number(by) > 0) || !accounts.byUserId(by)) return no('Sign in first.', 401);
  if (require('./moderation').activeBan(by)) return no('Your account is banned.', 403);
  return null;
}

// Something new -> { item } or { error, status }.
// trusted: goes up without waiting (admins; trusted makers do so by themselves).
// from: "studio" for what Studio saved itself; there the same file again gives
// the number it already has.
async function create(by, { type: given, name, description, bytes, share } = {}, { trusted = false, from = 'page' } = {}) {
  const type = Number(given);
  const rule = Object.hasOwn(TYPES, String(type)) ? TYPES[type] : null;
  if (!rule) return no('This can\u2019t be made here.');
  const stop = mayMake(by);
  if (stop) return stop;
  const userId = Number(by);
  const label = oneLine(name, CLOTHES.has(type) ? 50 : 100);
  if (!label) return no('Give it a name.');
  const sure = trusted || isTrusted(userId);
  const waits = Boolean(rule.waits || (rule.own && share && rule.shares)) && !sure;

  const full = () => {
    const now = limits(userId, type);
    if (now.left <= 0) return no(`You can upload ${rule.perDay} of these a day.`, 429);
    const wait = waits ? mayWait(userId) : null;
    if (wait) return wait;
    const size = Buffer.isBuffer(bytes) ? bytes.length : 0;
    if (uploadsOf(userId).bytes + size > MAX_DAY_BYTES) return TODAY;
    return spaceOf(userId) + size > MAX_BYTES ? SPACE : null;
  };
  const before = full();
  if (before) return before;
  if (tooManyTries(userId, type)) return TRIES;
  const read = await readUpload(type, bytes, from);
  if (read.error) return read;
  const after = full(); // converting takes time, and others may have come in meanwhile
  if (after) return after;

  // The same file again.
  const same = list((item) => item.type === type && item.hash === read.hash);
  const mine = same.find((item) => item.by === userId && item.status !== 'rejected');
  if (mine && mine.hidden) { // taken away before, and somebody still has it: back again
    const item = raw(mine.id);
    delete item.hidden;
    Object.assign(item, { name: said(userId, label), description: said(userId, cleanText(description, 1000)), shared: Boolean(share && rule.shares && (!rule.own || item.live)), updatedAt: new Date().toISOString() });
    save();
    if (CLOTHES.has(type)) require('./ownership').grant(userId, mine.id);
    return { item: get(mine.id) };
  }
  if (mine && (from === 'studio' || rule.open)) return { item: mine, already: true };
  if (mine) return no(`You already uploaded this: ${mine.name}`, 409);
  if (!sure && rule.waits && load().refused[read.hash]) return no('This was turned down before.');
  if (CLOTHES.has(type) && same.some((item) => item.by !== userId && item.status !== 'rejected')) return no('Somebody else already uploaded this picture.', 409);

  const at = new Date().toISOString();
  const id = takeId();
  const picture = MODEL[type] ? takeId() : null;
  const item = {
    type, name: said(userId, label), description: said(userId, cleanText(description, 1000)), by: userId, at, updatedAt: at,
    status: waits ? 'pending' : 'approved', reason: '', reviewedBy: null, reviewedAt: null, version: 1, ext: picture ? 'rbxmx' : read.ext, live: null,
    shared: Boolean(share && rule.shares), price: 0, forSale: false, sales: 0, revenue: 0, taken: 0, hash: read.hash, size: read.bytes.length, image: picture,
  };
  for (const name_ of ['width', 'height', 'seconds', 'scripts']) if (read[name_] !== undefined) item[name_] = read[name_];
  if (rule.own && !waits) item.live = liveOf(item);
  const all = load().items;
  if (picture) {
    put(nameOf(picture, { version: 1, ext: read.ext }), read.bytes);
    put(nameOf(id, item), Buffer.from(modelXml(type, picture)));
    all[picture] = { type: IMAGE, name: item.name, by: userId, at, of: id, version: 1, ext: read.ext, width: read.width, height: read.height, size: read.bytes.length };
  } else put(nameOf(id, item), read.bytes);
  if (read.look) put(lookOf(id), read.look);
  all[id] = item;
  countUpload(userId, type, read.bytes.length);
  save();
  // Clothes are their maker's: worn and listed like bought ones.
  if (CLOTHES.has(type)) require('./ownership').grant(userId, id);
  if (item.status === 'approved') drawFigure(id);
  return { item: get(id) };
}

const mineOf = (id, by) => { const item = isItem(id) ? raw(id) : null; return item && !item.of && !item.hidden && item.by === Number(by) ? item : null; };

// Saved again from Studio: a new version under the same number.
async function replace(id, by, bytes, { trusted = false, from = 'studio' } = {}) {
  const item = mineOf(id, by);
  if (!item || item.down) return no('That is not one of yours.', 404);
  const rule = ruleOf(item);
  if (!rule.saves) return no('This can\u2019t be changed. Upload a new one.');
  const stop = mayMake(by);
  if (stop) return stop;
  const size = Buffer.isBuffer(bytes) ? bytes.length : 0;
  // Others get a shared one once an admin saw it.
  const sure = () => !rule.own || !item.shared || trusted || isTrusted(by);
  const full = () => {
    if (uploadsOf(by).bytes + size > MAX_DAY_BYTES || (uploadsOf(by).count.saves || 0) >= MAX_SAVES) return TODAY;
    if (spaceOf(item.by) - (item.size || 0) + size > MAX_BYTES) return SPACE;
    return sure() || item.status === 'pending' ? null : mayWait(item.by);
  };
  const before = full();
  if (before) return before;
  if (tooManyTries(by, item.type)) return TRIES;
  const read = await readUpload(item.type, bytes, from);
  if (read.error) return read;
  if (mineOf(id, by) !== item || item.down) return GONE;
  const after = full();
  if (after) return after;
  const old = { version: item.version, ext: item.ext };
  const next = { version: item.version + 1, ext: read.ext };
  put(nameOf(id, next), read.bytes);
  Object.assign(item, next, { size: read.bytes.length, hash: read.hash, scripts: read.scripts, updatedAt: new Date().toISOString() });
  const live = item.live;
  if (sure()) Object.assign(item, { status: 'approved', reason: '', live: rule.own ? liveOf(item) : null });
  else Object.assign(item, { status: 'pending', reason: '' });
  countUpload(by, 'saves', read.bytes.length);
  save();
  // The version others still get stays until the new one is approved.
  const used = item.live || item;
  if (old.version !== used.version) drop(nameOf(id, old));
  if (live && live.version !== old.version && live.version !== used.version) drop(nameOf(id, live));
  return { item: get(id) };
}

// Its maker's changes: { name, description, price, forSale, share } -> { item } or { error, status }.
function change(id, by, body = {}, { trusted = false } = {}) {
  const item = mineOf(id, by);
  if (!item) return no('That is not one of yours.', 404);
  const stop = mayMake(by);
  if (stop) return stop;
  if (item.down) return no('This was taken down.');
  const rule = ruleOf(item);
  const next = {};
  if (body.name !== undefined) {
    const name = oneLine(body.name, CLOTHES.has(item.type) ? 50 : 100);
    if (!name) return no('Give it a name.');
    if (name !== item.name) next.name = said(by, name);
  }
  if (body.description !== undefined) {
    const text = cleanText(body.description, 1000);
    if (text !== item.description) next.description = said(by, text);
  }
  if (body.price !== undefined && body.price !== null) {
    if (!rule.minPrice) return no('This has no price.');
    const price = typeof body.price === 'number' || /^\d{1,9}$/.test(String(body.price)) ? Number(body.price) : NaN;
    if (!Number.isInteger(price) || price < rule.minPrice || price > MAX_PRICE) return no(`Prices are R$ ${rule.minPrice} to ${MAX_PRICE.toLocaleString('en-US')}.`);
    next.price = price;
  }
  if (body.forSale !== undefined) {
    if (body.forSale && !rule.minPrice) return no('This can\u2019t be sold.');
    if (body.forSale && item.status !== 'approved') return no('It has to be approved first.');
    if (body.forSale && !((next.price || item.price) > 0)) return no('Give it a price first.');
    next.forSale = Boolean(body.forSale);
  }
  if (body.share !== undefined) {
    if (body.share && !rule.shares) return no('This can\u2019t be shared.');
    if (body.share && item.status === 'rejected' && rule.waits) return no('This was turned down.');
    next.shared = Boolean(body.share);
    // A model others may take is looked at first; one taken back need not wait.
    if (rule.own && next.shared && !item.shared) {
      const sure = trusted || isTrusted(by);
      if (!sure && item.refused === item.version) return no('This was turned down. Save a changed model first.');
      const wait = sure || item.status === 'pending' ? null : mayWait(item.by);
      if (wait) return wait;
      Object.assign(next, { status: sure ? 'approved' : 'pending', reason: '', live: sure ? liveOf(item) : null });
    } else if (rule.own && !next.shared && item.shared) {
      dropLive(id, item);
      Object.assign(next, { status: 'approved', reason: '', live: liveOf(item) });
    }
  }
  if (Object.keys(next).length) {
    Object.assign(item, next, { updatedAt: new Date().toISOString() });
    save();
  }
  return { item: get(id) };
}

function dropLive(id, item) {
  if (item.live && item.live.version !== item.version) drop(nameOf(id, item.live));
}

// Everything an item left behind on disk.
function wipe(id) {
  const item = raw(id);
  if (!item) return;
  dropLive(id, item);
  drop(nameOf(id, item));
  drop(lookOf(id));
  if (item.image && raw(item.image)) drop(nameOf(item.image, raw(item.image)));
}

// Nothing behind these numbers any more, but they stay taken.
function bury(id) {
  const items = load().items;
  const item = items[id];
  wipe(id);
  const at = new Date().toISOString();
  if (item.image && items[item.image]) items[item.image] = { type: IMAGE, by: item.by, of: id, gone: at };
  items[id] = { type: item.type, name: '', by: item.by, image: item.image || null, gone: at };
  // Somebody may have a model that is private again by now.
  if (ruleOf(item).shares) try { require('./library').forgetItem(id); } catch (error) { /* nobody took it */ }
}

// Whether somebody else still needs it: clothes they own, things they took,
// and what games everywhere may be built with.
function isNeeded(id, item) {
  if (item.down) return false;
  if (ruleOf(item).open) return true;
  return isOpen(item) && require('./ownership').ownersOf(id).some((userId) => userId !== item.by);
}

// Its maker takes it away -> { ok, kept } or { error, status }. kept: gone
// from every list, but those who have it keep it.
function remove(id, by) {
  const item = mineOf(id, by);
  if (!item) return no('That is not one of yours.', 404);
  const kept = isNeeded(String(id), item);
  if (CLOTHES.has(item.type)) takeAway(id, item.by);
  if (kept) Object.assign(item, { hidden: new Date().toISOString(), forSale: false, shared: ruleOf(item).own ? item.shared : false });
  else bury(String(id));
  save();
  return { ok: true, kept };
}

// --- admins -------------------------------------------------------------------------------------

// Out of inventories and off avatars. userId: only this player's.
function takeAway(id, userId = null) {
  const ownership = require('./ownership');
  const from = userId === null ? ownership.ownersOf(id) : [userId];
  ownership.revoke(id, userId);
  require('./outfits').takeOff(id, userId);
  drawAvatars(require('./avatarstore').takeOff(id, userId));
  return from.length;
}

function drawAvatars(userIds) {
  try {
    const painter = require('./painter');
    if (painter.on()) userIds.forEach((userId) => painter.avatar(Number(userId)));
  } catch (error) { /* no painter here: drawn when they look next */ }
}

// The same picture or sound can't be sent again.
function refuse(item, on) {
  const { refused } = load();
  if (!item.hash || !ruleOf(item).waits) return;
  if (on) refused[item.hash] = today();
  else delete refused[item.hash];
  const hashes = Object.keys(refused);
  if (hashes.length > 5000) delete refused[hashes[0]];
}

// An admin's answer -> { item } or { error, status }.
function review(id, approve, reason, by) {
  const item = isItem(id) ? raw(id) : null;
  if (!item || item.of) return GONE;
  if (!approve && item.status === 'approved') return no('It is approved already. Take it down instead.', 409);
  if (approve && !anyFile(id)) return GONE;
  const why = oneLine(reason, 200);
  if (!approve && !why) return no('Say why.');
  const at = new Date().toISOString();
  Object.assign(item, { status: approve ? 'approved' : 'rejected', reason: approve ? '' : why, reviewedBy: by || null, reviewedAt: at, updatedAt: at });
  refuse(item, !approve);
  if (approve) {
    delete item.down;
    delete item.unfinished;
    delete item.refused;
    dropLive(id, item);
    if (ruleOf(item).own) item.live = liveOf(item);
    if (CLOTHES.has(item.type)) {
      // Taken down by mistake: also back to whoever paid and got nothing back.
      require('./ownership').grantTo([item.by, ...(item.lost || []).filter((userId) => accounts.byUserId(userId))], id);
      delete item.lost;
      drawAvatars(require('./avatarstore').touch(id)); // so far without it
    }
  } else {
    item.forSale = false;
    item.refused = item.version;
    // A model that may not be shared is still its maker's own, and an earlier
    // version that was approved stays in the Library.
    if (ruleOf(item).own) item.shared = Boolean(item.shared && item.live);
    else if (CLOTHES.has(item.type)) takeAway(id);
  }
  save();
  if (approve) drawFigure(id);
  return { item: get(id) };
}

// Something that was public goes: the file, the sale, and every copy players
// have. Who paid in the last days, before the maker was paid, gets it back; who
// did before that is noted ("lost") for when an admin approves it after all.
// One that broke off halfway ("unfinished") can be done again.
// -> { item, refunded, robux } or { error, status }
function takeDown(id, reason, by) {
  const item = isItem(id) ? raw(id) : null;
  if (!item || item.of) return GONE;
  if (item.down && !item.unfinished) return no('It is down already.', 409);
  const why = oneLine(reason, 200);
  if (!why) return no('Say why.');
  const at = new Date().toISOString();
  Object.assign(item, { status: 'rejected', down: at, unfinished: true, reason: why, reviewedBy: by || null, reviewedAt: at, updatedAt: at, forSale: false, shared: false });
  refuse(item, true);
  save(); // first: whatever else goes wrong, it is off the server
  const back = require('./creatorstore').refund(id);
  item.sales = Math.max(0, item.sales - back.sales);
  item.revenue = Math.max(0, item.revenue - back.net);
  if (!item.lost && CLOTHES.has(item.type)) item.lost = require('./ownership').ownersOf(id).filter((userId) => userId !== item.by && !back.buyers.includes(userId));
  takeAway(id);
  try { require('./library').forgetItem(id); } catch (error) { /* nobody took it */ }
  delete item.unfinished;
  save();
  return { item: get(id), refunded: back.sales, robux: back.robux };
}
// Those that broke off (a full disk, a crash), every minute (lib/launcherapi.js).
function finishTakeDowns() {
  for (const item of list((one) => one.unfinished)) takeDown(item.id, item.reason, item.reviewedBy);
}

// What was turned or taken down a month ago leaves the disk (every day).
function prune() {
  const oldest = Date.now() - KEEP_REFUSED;
  let changed = false;
  for (const [id, item] of Object.entries(load().items)) {
    if (item.gone || item.of || item.wiped || item.status !== 'rejected' || (ruleOf(item).own && !item.down) || Date.parse(item.reviewedAt || item.at) > oldest) continue;
    wipe(id);
    item.wiped = true; // the line stays on its maker's page, with the reason
    changed = true;
  }
  if (changed) save();
}
const pruning = setInterval(() => { try { prune(); } catch (error) { core.assetLog(`user assets: ${error.message}`); } }, DAY);
if (pruning.unref) pruning.unref();

// A deleted account (lib/accounts.js): its things go with it, except what
// others have or games may need.
function forget(userId) {
  const by = Number(userId);
  const all = load();
  for (const [id, item] of Object.entries(all.items)) {
    if (item.by !== by || item.of || item.gone) continue;
    if (isNeeded(id, item)) Object.assign(item, { hidden: item.hidden || new Date().toISOString(), forSale: false });
    else bury(id);
  }
  all.trusted = all.trusted.filter((one) => one !== by);
  delete all.uploads[String(by)];
  save();
}

// The engine's own picture of approved clothes, where a second game server
// draws them (lib/painter.js); else the one from clothpicture stays.
async function drawFigure(id) {
  const item = raw(id);
  const slot = item && { 2: 'tshirt', 11: 'shirt', 12: 'pants' }[item.type];
  if (!slot) return;
  try {
    const painter = require('./painter');
    if (!painter.on()) return;
    const bytes = await painter.figure({ [slot]: String(id) });
    const picture = bytes && pictures.read(bytes);
    if (!picture || picture.type !== 'png' || !isItem(id) || raw(id).status !== 'approved') return;
    put(lookOf(id), picture.bytes);
    item.updatedAt = new Date().toISOString();
    save();
  } catch (error) { /* no painter here */ }
}

// --- for the pages and the engine ----------------------------------------------------------------

const makerOf = (item) => accounts.byUserId(item.by) || { userId: item.by, name: 'Deleted player' };
const priceNow = (item) => (item.forSale && item.status === 'approved' && !item.hidden && !item.down ? item.price : null);

// As lib/catalog.js itemInfo gives Roblox's items; null when it is gone.
function catalogInfo(id) {
  const item = raw(id);
  if (!item || item.gone || item.of || item.down) return null;
  const price = priceNow(item);
  const maker = makerOf(item);
  return {
    id: String(id), name: item.name, description: item.description, typeId: item.type, typeName: CLOTHES.has(item.type) ? TYPES[item.type].name : null,
    price, robloxPrice: price, limited: false, limitedInfo: null, originalPrice: item.price || null, classic: false,
    creator: maker.name, creatorId: maker.userId, created: item.at, updated: item.updatedAt, sales: item.sales, local: true, status: item.status,
  };
}

// As Roblox's product info, for games (lib/marketplace.js adds the rest).
function productInfo(id) {
  const number = Number(id);
  const item = raw(id);
  const main = mainOf(item);
  if (!main) return null;
  const away = Boolean(item.gone || main.gone || main.down);
  // Anybody can ask: only the words of what everybody gets.
  const unseen = !isOpen(main);
  const maker = away ? { userId: 1, name: 'ROBLOX' } : makerOf(main);
  const price = item === main ? priceNow(main) : null;
  const free = item === main && Boolean(ruleOf(main).shares && main.shared && isOpen(main));
  return {
    TargetId: number, ProductType: 'User Product', AssetId: number, ProductId: number,
    Name: away ? '[ Content Deleted ]' : unseen ? ruleOf(main).name : main.name, Description: away || unseen || item !== main ? '' : main.description, AssetTypeId: item.type,
    Creator: { Id: maker.userId, Name: maker.name, CreatorType: 'User', CreatorTargetId: maker.userId }, IconImageAssetId: 0,
    Created: main.at || main.gone, Updated: main.updatedAt || main.gone, PriceInRobux: price, IsForSale: price !== null || free, IsPublicDomain: free,
  };
}

// Clothes for sale, newest first, as lib/catalogsearch.js keeps its entries.
const forSale = (types) => listOrNone((item) => types.has(item.type) && priceNow(item) !== null)
  .map((item) => ({ id: item.id, type: item.type, name: item.name, price: item.price, creator: makerOf(item).name, creatorId: item.by, created: item.at, updated: item.updatedAt, sales: item.sales }));

// Somebody bought it (lib/catalog.js, lib/marketplace.js).
function sold(id, buyer, price) {
  const item = isItem(id) ? raw(id) : null;
  if (!item) return;
  const net = require('./creatorstore').soldAsset({ id: Number(id), name: item.name, owner: item.by, buyer: Number(buyer), price });
  item.sales = (item.sales || 0) + 1;
  item.revenue = (item.revenue || 0) + net;
  save();
}
// A sale that never got paid after all (lib/creatorstore.js payOut).
function unpaid(id, net) {
  const item = raw(id);
  if (!item || item.gone) return;
  item.revenue = Math.max(0, (item.revenue || 0) - net);
  save();
}
function tookIt(id, by) {
  const item = isItem(id) ? raw(id) : null;
  if (!item) return;
  item.taken = Math.max(0, (item.taken || 0) + by);
  save();
}

// Addresses of a file only some may see carry a key, for a day: pictures on a
// page are asked for without a sign-in. page: "manage" for the admins' own,
// which also show what was turned or taken down.
const keyText = (id, until, page) => `user-asset.${page ? `${page}.` : ''}${id}.${until}`;
function keyFor(id, page = '') {
  const until = (Math.floor(Date.now() / DAY) + 2) * 86400;
  return `${until}.${accounts.mac(keyText(id, until, page))}`;
}
function checkKey(id, value, page = '') {
  const match = /^(\d{10})\.([\w-]{32})$/.exec(String(value || ''));
  return Boolean(match) && Number(match[1]) * 1000 > Date.now() && accounts.checkMac(keyText(id, match[1], page), match[2]);
}

function view(item, viewer = null) {
  const id = String(item.id);
  const rule = ruleOf(item);
  const mine = Boolean(viewer) && Number(viewer.userId) === item.by;
  const maker = makerOf(item);
  const week = Date.now() - 7 * DAY;
  // A shared model saved again: for others it is still the version before.
  const now = !mine && !(viewer && viewer.admin) && item.live && isOpen(item) ? Object.assign({}, item, item.live, { status: 'approved' }) : item;
  const stamp = `v=${now.version}${now.status[0]}${Date.parse(item.updatedAt).toString(36)}`;
  // The key belongs to the maker (or an admin), who gets the page.
  const address = (where, found) => (found ? `${where}&${stamp}${found.open ? '' : `&key=${keyFor(id)}`}` : null);
  return {
    id, type: item.type, typeName: rule.name || 'Asset', name: item.name, description: item.description,
    maker: { userId: maker.userId, name: maker.name }, at: item.at, updatedAt: item.updatedAt,
    status: now.status, reason: mine || (viewer && viewer.admin) ? item.reason || '' : '',
    price: item.price || 0, forSale: Boolean(item.forSale), minPrice: rule.minPrice || null, maxPrice: rule.minPrice ? MAX_PRICE : null,
    shared: Boolean(item.shared), sales: item.sales || 0,
    sales7: mine && item.sales ? require('./creatorstore').salesOf((sale) => sale.itemId === Number(id) && Date.parse(sale.at) >= week).length : 0,
    revenue: mine ? item.revenue || 0 : 0, taken: item.taken || 0,
    width: item.width || null, height: item.height || null, seconds: item.seconds || null, scripts: now.scripts === undefined ? null : now.scripts, size: now.size || 0,
    thumb: address(`/asset-thumbnail/image?assetId=${id}&width=420&height=420`, thumbnail(id, viewer)),
    file: address(`/asset/?id=${id}`, file(id, viewer)), mine,
    image: item.image || null, // the number of its picture, for scripts
  };
}

module.exports = {
  TYPES, CLOTHES, FIRST_ID, LAST_ID, MAX_PRICE,
  isItem, known, get, list, listOrNone, waiting, limits, closed, isTrusted, trust, trusted: () => load().trusted.slice(),
  create, replace, change, remove, review, takeDown, finishTakeDowns, prune, forget,
  file, waitingClothes, thumbnail, anyFile, standIn, keyFor, checkKey, isOpen, isUsable,
  catalogInfo, productInfo, forSale, sold, unpaid, tookIt, view, makerOf, setAssetBytes,
};
