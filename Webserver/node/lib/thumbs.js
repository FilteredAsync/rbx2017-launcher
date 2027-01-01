'use strict';

// Thumbnail images behind the 2017 engine's old thumbnail addresses:
//   /Game/Tools/ThumbnailAsset.ashx?fmt=png&wd=420&ht=420&aid=123   pictures in places
//                                                                    (Lumber Tycoon 2's shop items)
//   /Thumbs/Asset.ashx?width=420&height=420&assetId=123
//   /Thumbs/Avatar.ashx?x=100&y=100&userId=123                      settings menu, friend prompts
//   /Thumbs/HeadShot.ashx?x=48&y=48&userId=123
//   /asset-thumbnail/image, /avatar-thumbnail/image, /headshot-thumbnail/image
// Roblox retired these; each is answered with a PNG from thumbnails.roblox.com,
// kept in cache/thumbs so it is fetched once.
//
// Things to wear and packages (itemPicture): Roblox leaves a wide empty border
// around them, so theirs are made from its 700 px picture with the border cut
// off, in 420 and 150 px (<kind>-<id>-cut-<size>.png). Packages show today's
// hair and clothes on Roblox; lib/painter.js draws them as they are, where it
// can (bundle-<id>-figure-<size>.png). Pictures fetched before that stay in use
// until the better one is there, which is made in the background, one after the other.

const fs = require('fs');
const path = require('path');
const core = require('./core');
const assets = require('./assets');
const picturework = require('./picturework');

// The sizes thumbnails.roblox.com accepts for each kind.
const SIZES = {
  asset: ['30x30', '42x42', '50x50', '60x62', '75x75', '110x110', '140x140', '150x150', '160x100', '160x600', '250x250',
    '256x144', '300x250', '304x166', '384x216', '396x216', '420x420', '480x270', '512x512', '576x324', '700x700', '728x90', '768x432'],
  avatar: ['30x30', '48x48', '60x60', '75x75', '100x100', '110x110', '140x140', '150x150', '150x200', '180x180', '250x250',
    '352x352', '420x420', '720x720'],
  headshot: ['48x48', '50x50', '60x60', '75x75', '100x100', '110x110', '150x150', '180x180', '352x352', '420x420', '720x720'],
  bundle: ['150x150', '250x250', '420x420'],
};

const ENDPOINTS = {
  asset: 'https://thumbnails.roblox.com/v1/assets?assetIds=%ID%&returnPolicy=PlaceHolder&size=%SIZE%&format=Png&isCircular=false',
  avatar: 'https://thumbnails.roblox.com/v1/users/avatar?userIds=%ID%&size=%SIZE%&format=Png&isCircular=false',
  headshot: 'https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=%ID%&size=%SIZE%&format=Png&isCircular=false',
  // Packages in the launcher's avatar editor.
  bundle: 'https://thumbnails.roblox.com/v1/bundles/thumbnails?bundleIds=%ID%&size=%SIZE%&format=Png&isCircular=false',
};

// The requested size if Roblox offers it, else the smallest square at least
// as large, else the largest square.
function pickSize(kind, width, height) {
  const sizes = SIZES[kind];
  const wanted = `${width}x${height}`;
  if (sizes.includes(wanted)) return wanted;
  const squares = sizes.filter((size) => { const [w, h] = size.split('x'); return w === h; })
    .sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
  const edge = Math.max(width || 0, height || 0) || 420;
  return squares.find((size) => parseInt(size, 10) >= edge) || squares[squares.length - 1];
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const inflight = new Map();

// A place like Lumber Tycoon 2 asks for ~140 shop pictures the moment a
// player joins; all at once, some CDN downloads time out. Six at a time.
const MAX_PARALLEL = 6;
let running = 0;
const waiting = [];
async function limited(task) {
  if (running >= MAX_PARALLEL) await new Promise((resolve) => waiting.push(resolve));
  running++;
  try {
    return await task();
  } finally {
    running--;
    const next = waiting.shift();
    if (next) next();
  }
}

async function fetchImage(url) {
  let image = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    image = await assets.httpGet(url, {}, 20000);
    if (image.status === 200 && image.body.length >= 8 && image.body.subarray(0, 4).equals(PNG)) return image;
    if (image.status >= 400 && image.status < 500) break;
  }
  return image;
}

async function download(kind, id, size) {
  const url = ENDPOINTS[kind].replace('%ID%', id).replace('%SIZE%', size);
  // Roblox renders a thumbnail nobody asked for recently on demand: the first
  // answer is often "Pending" and a second or two later "Completed".
  let entry = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 1500));
    const data = await assets.httpGetJson(url, 15000);
    entry = data && Array.isArray(data.data) ? data.data[0] : null;
    if (!entry || entry.state !== 'Pending') break;
  }
  if (!entry) return { ok: false, status: 0, reason: 'thumbnails.roblox.com did not answer' };
  if (entry.state === 'Pending' || entry.state === 'InReview') return { ok: false, status: 0, reason: `thumbnail ${entry.state.toLowerCase()}` };
  if (typeof entry.imageUrl !== 'string' || !/^https:\/\//i.test(entry.imageUrl)) {
    return { ok: false, status: 404, reason: `no thumbnail (${entry.state || 'unknown state'})` };
  }
  const image = await fetchImage(entry.imageUrl);
  if (image.status !== 200 || image.body.length < 8 || !image.body.subarray(0, 4).equals(PNG)) {
    return { ok: false, status: 0, reason: `image download failed (HTTP ${image.status}${image.error ? ` ${image.error}` : ''})` };
  }
  return { ok: true, bytes: image.body };
}

// --- items ------------------------------------------------------------------------

// Hats and accessories, shirts, pants, heads, gear, body parts. Not faces and
// T-shirts: how big they are and where they sit is part of the picture.
const CUT_TYPES = new Set([8, 11, 12, 17, 19, 27, 28, 29, 30, 31, 41, 42, 43, 44, 45, 46, 47]);
const ITEM_SIZES = [420, 250, 150];
const LATER_PAUSE_MS = 1500; // between two pictures made in the background
const MAX_LATER = 400;
const MAX_NOW = 3;
const RETRY_MS = 6 * 3600 * 1000;

const MARGIN = 0.15; // around an item: 2017's filled about three quarters of their pictures

// The 3 is for the room around them; those from before are shown until theirs are made.
const itemFile = (kind, id, how, size) => path.join(core.cacheDir('thumbs'), `${kind}-${id}-${how}3-${size}.png`);
const before = (kind, id, how) => ['420', '150', '250'].map((size) => path.join(core.cacheDir('thumbs'), `${kind}-${id}-${how}2-${size}.png`));

function kept(file) {
  try {
    const bytes = fs.readFileSync(file);
    return bytes.length > 0 ? bytes : null;
  } catch (error) {
    return null;
  }
}

// Draws a package: { on(): boolean, draw(bundleId): Promise<PNG bytes | null> }.
let figures = null;
function setFigures(painter) { figures = painter; }

async function makeCut(kind, id) {
  const source = await limited(() => download(kind, id, kind === 'bundle' ? '420x420' : '700x700'));
  if (!source.ok) return null;
  // At most as many pixels as Roblox's picture has, or it would be blurry.
  return picturework.cut(source.bytes, ITEM_SIZES, { margin: kind === 'bundle' ? 0.04 : MARGIN, most: kind === 'bundle' ? 1.4 : 2 });
}

async function makeFigure(kind, id) {
  const bytes = await figures.draw(id);
  return bytes ? picturework.small(bytes, ITEM_SIZES) : null;
}

const makers = { cut: makeCut, figure: makeFigure };
const failed = new Map(); // what could not be made -> when

async function makeItem(kind, id, how) {
  const key = `${kind}-${id}-${how}`;
  let pending = inflight.get(key);
  if (!pending) {
    pending = makers[how](kind, id).catch(() => null).finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  const made = await pending;
  if (!made) {
    if (failed.size > 5000) failed.clear();
    failed.set(key, Date.now());
    return null;
  }
  ITEM_SIZES.forEach((size, i) => core.writeFileAtomic(itemFile(kind, id, how, size), made[i]));
  for (const file of before(kind, id, how)) fs.rmSync(file, { force: true });
  return made;
}

const triedLately = (kind, id, how) => Date.now() - (failed.get(`${kind}-${id}-${how}`) || 0) < RETRY_MS;

let makingNow = 0;
// One line of what is made later for each way: `${kind}-${id}` -> [kind, id].
const later = { cut: new Map(), figure: new Map() };
const lineRuns = {};
function makeLater(kind, id, how) {
  const line = later[how];
  if (line.size >= MAX_LATER || triedLately(kind, id, how)) return;
  line.set(`${kind}-${id}`, [kind, id]);
  if (lineRuns[how]) return;
  lineRuns[how] = true;
  const next = async () => {
    const [key, job] = line.entries().next().value;
    await makeItem(...job, how).catch(() => null);
    line.delete(key);
    if (line.size === 0) { lineRuns[how] = false; return; }
    setTimeout(next, LATER_PAUSE_MS).unref();
  };
  setTimeout(next, 200).unref();
}

// An item's picture -> { ok, bytes, soon } (soon: a better one is being made),
// or null when it is to come as it is on Roblox. type: its asset type, 0 when
// nobody asked for it yet.
async function itemPicture(kind, id, size, type) {
  const [w, h] = size.split('x').map(Number);
  if (w !== h || w > 420 || (kind === 'asset' ? !CUT_TYPES.has(type) : kind !== 'bundle')) return null;
  const at = ITEM_SIZES.findLastIndex((edge) => edge >= w);
  const file = (how) => itemFile(kind, id, how, ITEM_SIZES[at]);
  const figure = kind === 'bundle' ? kept(file('figure')) : null;
  if (figure) return { ok: true, bytes: figure };
  const better = kind === 'bundle' && Boolean(figures && figures.on()) && !triedLately(kind, id, 'figure');
  if (better) makeLater(kind, id, 'figure');
  const last = (how) => kept(before(kind, id, how)[w > 150 ? 0 : 1]);
  const drawn = kind === 'bundle' ? last('figure') : null;
  if (drawn) return { ok: true, bytes: drawn, soon: better };
  const cut = kept(file('cut'));
  if (cut) return { ok: true, bytes: cut, soon: better };
  if (triedLately(kind, id, 'cut')) return null;
  // A page full of items whose pictures are from before: a few are made while
  // the page waits, the others later.
  const old = last('cut') || (makingNow >= MAX_NOW ? [size, '420x420', '150x150'].map((one) => kept(path.join(core.cacheDir('thumbs'), `${kind}-${id}-${one}.png`))).find(Boolean) : null);
  if (old) {
    makeLater(kind, id, 'cut');
    return { ok: true, bytes: old, soon: true };
  }
  makingNow++;
  try {
    const made = await makeItem(kind, id, 'cut');
    return made ? { ok: true, bytes: made[at], soon: better } : null;
  } finally {
    makingNow--;
  }
}

// -> { ok: true, bytes, soon } or { ok: false, message }
async function thumbnail(kind, id, width, height, type = 0) {
  let size = pickSize(kind, width, height);
  const item = await itemPicture(kind, id, size, type);
  if (item) return item;
  if (kind === 'bundle' && size === '250x250') size = '420x420'; // Roblox has none of that size
  const file = path.join(core.cacheDir('thumbs'), `${kind}-${id}-${size}.png`);
  const missing = `${file}.missing`;
  try {
    if (fs.statSync(file).size > 0) return { ok: true, bytes: fs.readFileSync(file) };
  } catch (error) { /* not cached yet */ }

  // A thumbnail Roblox has none of is not asked for again for a day; a
  // network problem or a pending render is retried after a few minutes.
  if (core.isFile(missing)) {
    const marked = core.readJsonFile(missing);
    const ttl = marked && marked.status === 404 ? 86400000 : 60000;
    if (core.mtimeMs(missing) >= Date.now() - ttl) return { ok: false, message: `no thumbnail: ${marked && marked.reason}` };
    try { fs.unlinkSync(missing); } catch (error) { /* raced */ }
  }

  const key = `${kind}-${id}-${size}`;
  let pending = inflight.get(key);
  if (!pending) {
    pending = limited(() => download(kind, id, size)).finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  const result = await pending;
  if (!result.ok) {
    core.assetLog(`${kind} thumbnail ${id} (${size}): ${result.reason}`);
    try { fs.writeFileSync(missing, JSON.stringify({ status: result.status, reason: result.reason, at: core.isoDate() })); } catch (error) { /* ignore */ }
    return { ok: false, message: `no thumbnail: ${result.reason}` };
  }
  core.writeFileAtomic(file, result.bytes);
  return { ok: true, bytes: result.bytes };
}

module.exports = { thumbnail, pickSize, setFigures };
