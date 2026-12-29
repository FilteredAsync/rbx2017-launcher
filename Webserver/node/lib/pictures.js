'use strict';

// Pictures, without packages (PNG is zlib, which Node has):
//   read(bytes)      what an uploaded file is, taken from its own bytes, with
//                    the notes cameras and programs leave in it taken out
//   decode(bytes)    a PNG's pixels, always RGBA; encode(picture) writes one
//   used(picture)    the part that isn't empty
//   shrink(picture, size, square)  smaller by averaging, which smooths edges
// For uploads (lib/userassets.js), the pictures the 2017 engine draws of
// players, and item pictures with their empty border cut off.

const zlib = require('zlib');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const KEEP = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'gAMA', 'sRGB']);

let table = null;
function crc(bytes) {
  if (!table) table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// -> [{ type, data }] or null when the file is cut short or not a PNG.
function chunks(bytes) {
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(PNG)) return null;
  const list = [];
  for (let at = 8; at + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(at);
    if (at + 12 + size > bytes.length) return null;
    const type = bytes.toString('latin1', at + 4, at + 8);
    list.push({ type, data: bytes.subarray(at + 8, at + 8 + size) });
    at += 12 + size;
    if (type === 'IEND') return list[0].type === 'IHDR' && list[0].data.length === 13 ? list : null;
  }
  return null;
}

function build(list) {
  const out = [PNG];
  for (const { type, data } of list) {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const end = Buffer.alloc(4);
    end.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
    out.push(head, data, end);
  }
  return Buffer.concat(out);
}

// What a picture is -> { type: "png"|"jpg", width, height, bytes (without
// comments, camera and place notes) } or null.
function read(bytes) {
  const list = chunks(bytes);
  if (list) {
    const head = list[0].data;
    return { type: 'png', width: head.readUInt32BE(0), height: head.readUInt32BE(4), bytes: build(list.filter((c) => KEEP.has(c.type))) };
  }
  if (bytes.length < 20 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const kept = [bytes.subarray(0, 2)];
  let size = null;
  for (let at = 2; at + 4 <= bytes.length && bytes[at] === 0xff;) {
    const marker = bytes[at + 1];
    const length = 2 + bytes.readUInt16BE(at + 2);
    if (marker === 0xda) { kept.push(bytes.subarray(at)); break; }
    if (at + length > bytes.length) return null;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) size = { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
    if (!(marker >= 0xe1 && marker <= 0xef) && marker !== 0xfe) kept.push(bytes.subarray(at, at + length)); // APP1..15, comments
    at += length;
  }
  return size ? Object.assign({ type: 'jpg', bytes: Buffer.concat(kept) }, size) : null;
}

// A PNG's pixels -> { width, height, data: RGBA } or null (interlaced, broken,
// or bigger than max on a side).
function decode(bytes, max = 4096) {
  const list = chunks(bytes);
  if (!list) return null;
  const head = list[0].data;
  const [width, height] = [head.readUInt32BE(0), head.readUInt32BE(4)];
  const [depth, color, , , interlaced] = head.subarray(8);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color];
  if (!channels || interlaced || !(width > 0 && height > 0 && width <= max && height <= max) || ![1, 2, 4, 8, 16].includes(depth)) return null;
  const line = Math.ceil((width * channels * depth) / 8);
  const step = Math.max(1, (channels * depth) >> 3);
  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(list.filter((c) => c.type === 'IDAT').map((c) => c.data)), { maxOutputLength: (line + 1) * height + 1 }); } catch (error) { return null; }
  if (raw.length < (line + 1) * height) return null;
  const palette = (list.find((c) => c.type === 'PLTE') || {}).data;
  const clear = (list.find((c) => c.type === 'tRNS') || {}).data;
  if (color === 3 && !palette) return null;
  const data = Buffer.alloc(width * height * 4);
  let above = Buffer.alloc(line);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (line + 1)];
    const row = raw.subarray(y * (line + 1) + 1, (y + 1) * (line + 1));
    for (let i = 0; i < line; i++) {
      const a = i >= step ? row[i - step] : 0;
      const b = above[i];
      const c = i >= step ? above[i - step] : 0;
      if (filter === 1) row[i] += a;
      else if (filter === 2) row[i] += b;
      else if (filter === 3) row[i] += (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c; const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)]; row[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
    }
    above = row;
    if (color === 6 && depth === 8) { row.copy(data, y * width * 4); continue; }
    const sample = (n) => (depth === 8 ? row[n] : depth === 16 ? row[n * 2] : (row[(n * depth) >> 3] >> (8 - depth - ((n * depth) & 7))) & ((1 << depth) - 1));
    const grey = depth < 8 ? 255 / ((1 << depth) - 1) : 1;
    for (let x = 0; x < width; x++) {
      const to = (y * width + x) * 4;
      if (color === 3) {
        const n = sample(x);
        data[to] = palette[n * 3]; data[to + 1] = palette[n * 3 + 1]; data[to + 2] = palette[n * 3 + 2];
        data[to + 3] = clear && n < clear.length ? clear[n] : 255;
      } else if (channels < 3) {
        data[to] = data[to + 1] = data[to + 2] = sample(x * channels) * grey;
        data[to + 3] = channels === 2 ? sample(x * 2 + 1) : 255;
      } else {
        for (let k = 0; k < 3; k++) data[to + k] = sample(x * channels + k);
        data[to + 3] = channels === 4 ? sample(x * 4 + 3) : 255;
      }
    }
  }
  return { width, height, data };
}

// Each line is written with the filter that leaves the smallest numbers: about
// half the size of a picture without.
function encode({ width, height, data }) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  const line = width * 4;
  const raw = Buffer.allocUnsafe((line + 1) * height);
  const tries = [0, 1, 2, 3, 4].map(() => Buffer.allocUnsafe(line));
  for (let y = 0; y < height; y++) {
    const at = y * line;
    let best = 0;
    let least = Infinity;
    for (let filter = 0; filter < 5; filter++) {
      const into = tries[filter];
      let sum = 0;
      for (let x = 0; x < line; x++) {
        const a = x >= 4 ? data[at + x - 4] : 0;
        const b = y ? data[at + x - line] : 0;
        const c = x >= 4 && y ? data[at + x - line - 4] : 0;
        let guess = 0;
        if (filter === 1) guess = a;
        else if (filter === 2) guess = b;
        else if (filter === 3) guess = (a + b) >> 1;
        else if (filter === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); guess = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        const value = (data[at + x] - guess) & 255;
        into[x] = value;
        sum += value < 128 ? value : 256 - value;
      }
      if (sum < least) { least = sum; best = filter; }
    }
    raw[y * (line + 1)] = best;
    tries[best].copy(raw, y * (line + 1) + 1);
  }
  return build([{ type: 'IHDR', data: head }, { type: 'IDAT', data: zlib.deflateSync(raw, { level: 9 }) }, { type: 'IEND', data: Buffer.alloc(0) }]);
}

// The part of a picture that isn't empty -> { x0, y0, x1, y1 } (x1 and y1 are
// just past it), or null when there is nothing on it.
function used({ width, height, data }) {
  let [x0, y0, x1, y1] = [width, height, 0, 0];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] <= 8) continue;
      if (x < x0) x0 = x;
      if (x >= x1) x1 = x + 1;
      if (y < y0) y0 = y;
      if (y >= y1) y1 = y + 1;
    }
  }
  return x1 ? { x0, y0, x1, y1 } : null;
}

// size x size pixels averaged from a square of the picture. The square may
// reach past the picture: it is empty there. multiplied: the colors were
// already multiplied by their alpha, as the 2017 engine writes them.
function shrink({ width, height, data }, size, { left = 0, top = 0, edge = width, multiplied = false } = {}) {
  const out = Buffer.alloc(size * size * 4);
  const step = edge / size;
  for (let y = 0; y < size; y++) {
    const fromY = top + y * step;
    const toY = fromY + step;
    for (let x = 0; x < size; x++) {
      const fromX = left + x * step;
      const toX = fromX + step;
      let [r, g, b, a] = [0, 0, 0, 0];
      for (let sy = Math.max(0, Math.floor(fromY)); sy < toY && sy < height; sy++) {
        const wy = Math.min(toY, sy + 1) - Math.max(fromY, sy);
        for (let sx = Math.max(0, Math.floor(fromX)); sx < toX && sx < width; sx++) {
          const weight = wy * (Math.min(toX, sx + 1) - Math.max(fromX, sx));
          if (weight <= 0) continue;
          const i = (sy * width + sx) * 4;
          const alpha = data[i + 3];
          const color = multiplied ? weight : (weight * alpha) / 255;
          r += data[i] * color;
          g += data[i + 1] * color;
          b += data[i + 2] * color;
          a += alpha * weight;
        }
      }
      const area = step * step;
      const alpha = a / area;
      if (alpha < 0.5) continue;
      const undo = 255 / alpha / area;
      const to = (y * size + x) * 4;
      out[to] = Math.min(255, Math.round(r * undo));
      out[to + 1] = Math.min(255, Math.round(g * undo));
      out[to + 2] = Math.min(255, Math.round(b * undo));
      out[to + 3] = Math.min(255, Math.round(alpha));
    }
  }
  return { width: size, height: size, data: out };
}

module.exports = { read, decode, encode, used, shrink };
