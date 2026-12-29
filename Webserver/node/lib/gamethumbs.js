'use strict';

// Custom game thumbnails: one picture per place ID, shown on the game's tile
// in every player's launcher. Hosts upload them from the launcher's Host tab
// (with the host key, like listing a game); they are kept in
// Webserver/node/data/thumbnails and survive restarts.
//
//   GET    /api/thumbnails/<placeId>   the picture; ?size=256: a small copy
//   POST   /api/thumbnails/<placeId>   body: the image file; X-Host-Key header
//   DELETE /api/thumbnails/<placeId>   X-Host-Key header
// /api/games lists each game's "thumbnail" (a version number, or null).
//
// What is sent is a copy, at most 512 or 256 pixels wide: uploads are often
// PNGs of half a megabyte, and a launcher that starts loads all of them.

const fs = require('fs');
const path = require('path');
const core = require('./core');
const picturework = require('./picturework');

const DIR = core.rootPath('Webserver', 'node', 'data', 'thumbnails');
const MAX_BYTES = 4 * 1024 * 1024;
const SIZES = [256, 512];
const SMALL_ENOUGH = 40 * 1024; // sent as it is

// Recognized by their first bytes, never by a file name.
const TYPES = [
  { ext: 'png', type: 'image/png', test: (b) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47 },
  { ext: 'jpg', type: 'image/jpeg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'gif', type: 'image/gif', test: (b) => b.length > 6 && b.toString('latin1', 0, 4) === 'GIF8' },
  { ext: 'webp', type: 'image/webp', test: (b) => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' },
];

function placeKey(placeId) {
  const id = core.decimal(String(placeId === undefined || placeId === null ? '' : placeId));
  return id !== null && id !== '0' && id.length <= 15 ? id : null;
}

// -> { file, type, version } or null
function get(placeId) {
  const id = placeKey(placeId);
  if (id === null) return null;
  for (const t of TYPES) {
    const file = path.join(DIR, `${id}.${t.ext}`);
    if (core.isFile(file)) return { file, type: t.type, version: Math.round(core.mtimeMs(file)) };
  }
  return null;
}

function version(placeId) {
  const found = get(placeId);
  return found ? found.version : null;
}

function remove(placeId) {
  const id = placeKey(placeId);
  if (id === null) return false;
  let removed = false;
  for (const t of TYPES) {
    try { fs.unlinkSync(path.join(DIR, `${id}.${t.ext}`)); removed = true; } catch (error) { /* none of this type */ }
  }
  return removed;
}

// -> { version } or { error }
function save(placeId, bytes) {
  const id = placeKey(placeId);
  if (id === null) return { error: 'the place ID must be a number' };
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) return { error: 'no image was sent' };
  if (bytes.length > MAX_BYTES) return { error: 'the image is larger than 4 MB' };
  const type = TYPES.find((t) => t.test(bytes));
  if (!type) return { error: 'use a PNG, JPEG, GIF or WebP image' };
  fs.mkdirSync(DIR, { recursive: true });
  remove(id);
  const file = path.join(DIR, `${id}.${type.ext}`);
  if (!core.writeFileAtomic(file, bytes)) return { error: 'could not save the image on the web server' };
  return { version: Math.round(core.mtimeMs(file)) };
}

const typeOf = (file) => {
  const head = Buffer.alloc(16);
  let handle = null;
  try {
    handle = fs.openSync(file, 'r');
    fs.readSync(handle, head, 0, 16, 0);
  } catch (error) {
    return null;
  } finally {
    if (handle !== null) fs.closeSync(handle);
  }
  const found = TYPES.find((t) => t.test(head));
  return found ? found.type : null;
};

const making = new Map(); // file name without the size -> promise

async function make(id, found, name) {
  const dir = core.cacheDir('gamethumbs');
  for (const old of fs.readdirSync(dir)) {
    if (old.startsWith(`${id}-`) && !old.startsWith(name)) fs.unlink(path.join(dir, old), () => {});
  }
  const bytes = await fs.promises.readFile(found.file);
  const copies = await picturework.copies(bytes, SIZES);
  SIZES.forEach((size, n) => {
    const best = copies && copies[n].length < bytes.length ? copies[n] : bytes;
    core.writeFileAtomic(path.join(dir, `${name}${size}`), best);
  });
}

// The picture to send, for something that shows it `size` pixels wide.
// -> { file, type, version } or null
async function copy(placeId, size) {
  const found = get(placeId);
  // Only PNGs can be read here; the others are small as a rule.
  if (!found || found.type !== 'image/png') return found;
  const id = placeKey(placeId);
  const name = `${id}-${found.version}-`;
  const file = path.join(core.cacheDir('gamethumbs'), `${name}${SIZES.find((one) => one >= size) || SIZES[SIZES.length - 1]}`);
  try {
    if (!core.isFile(file)) {
      if (fs.statSync(found.file).size <= SMALL_ENOUGH) return found;
      if (!making.has(name)) making.set(name, make(id, found, name).finally(() => making.delete(name)));
      await making.get(name);
    }
    const type = typeOf(file);
    return type ? { file, type, version: found.version } : found;
  } catch (error) {
    return found;
  }
}

// At the start of the web server: the copies that aren't there yet.
async function prepare() {
  let files = [];
  try { files = fs.readdirSync(DIR); } catch (error) { /* no pictures yet */ }
  for (const file of files) await copy(path.parse(file).name, SIZES[0]);
}

module.exports = { get, copy, prepare, version, save, remove, MAX_BYTES };
