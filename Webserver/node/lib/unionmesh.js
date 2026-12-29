'use strict';

// The finished mesh of a union ("CSGMDL"), in the newer versions and in the
// one the 2017 engine draws.
//
// 2017 knows version 2 only and draws nothing for any other:
//   2  all of it XORed with KEY. A check value and its salt, 84-byte vertices,
//      32-bit indices.
//   4  the same, and after the indices where each level of detail starts:
//      the full mesh first, then simpler ones for further away.
//   5  only the first ten bytes XORed. Each part of a vertex in a list of its
//      own, directions as 16-bit numbers, indices as steps from the one before.
//
// A vertex of version 2: position, normal, color, which side of a box it is on
// (1 to 6: +X +Y +Z -X -Y -Z), texture position, and later the tangent. The
// rest is 0 in files Studio made.

const crypto = require('crypto');

const KEY = [86, 46, 110, 88, 49, 32, 48, 4, 52, 105, 12, 119, 12, 1, 94, 0, 26, 96, 55, 105, 29, 82, 43, 7, 79, 36, 89, 101, 83, 4, 122];
const HEAD = 10; // "CSGMDL" and the version
const CHECK = 32; // check value and salt
const VERTEX = 84;
const AT = { normal: 12, color: 24, side: 28, uv: 32, tangent: 56 };

function xored(bytes, from = 0, to = bytes.length) {
  const out = Buffer.from(bytes);
  for (let i = from; i < to; i++) out[i] ^= KEY[i % KEY.length];
  return out;
}

// -> 2, 4, 5, another number, or 0 when it is no union mesh.
function versionOf(bytes) {
  if (!bytes || bytes.length < HEAD) return 0;
  const head = xored(bytes.subarray(0, HEAD));
  return head.toString('latin1', 0, 6) === 'CSGMDL' ? head.readUInt32LE(6) : 0;
}

// Which side of a box a normal points to.
function sideOf(x, y, z) {
  const [a, b, c] = [Math.abs(x), Math.abs(y), Math.abs(z)];
  if (a >= b && a >= c) return x < 0 ? 4 : 1;
  if (b >= c) return y < 0 ? 5 : 2;
  return z < 0 ? 6 : 3;
}

// Where the levels of detail start -> [[start, end], ...], the full mesh first.
function levelsOf(starts, total) {
  const at = [...new Set([0, ...starts, total])].filter((n) => n % 3 === 0 && n <= total).sort((a, b) => a - b);
  return at.slice(1).map((end, i) => [at[i], end]);
}

function readOld(bytes, version) {
  if (bytes.length < HEAD + CHECK + 12) return null;
  const d = xored(bytes);
  let p = HEAD + CHECK;
  const count = d.readUInt32LE(p);
  if (count === 0 || d.readUInt32LE(p + 4) !== VERTEX) return null;
  p += 8;
  if (p + count * VERTEX + 4 > d.length) return null;
  const vertices = d.subarray(p, p + count * VERTEX);
  p += count * VERTEX;
  const total = d.readUInt32LE(p);
  p += 4;
  if (total === 0 || p + total * 4 > d.length) return null;
  const indices = new Uint32Array(total);
  for (let i = 0; i < total; i++) indices[i] = d.readUInt32LE(p + i * 4);
  p += total * 4;
  const starts = [];
  if (version === 4 && p + 4 <= d.length) {
    const levels = d.readUInt32LE(p);
    for (let i = 0; i < levels && p + 8 + i * 4 <= d.length; i++) starts.push(d.readUInt32LE(p + 4 + i * 4));
  }
  return { vertices, indices, levels: levelsOf(starts, total) };
}

function readNew(d) {
  let p = HEAD;
  const need = (n) => { if (p + n > d.length) throw new Error('cut off'); };
  const u16 = () => { need(2); p += 2; return d.readUInt16LE(p - 2); };
  const u32 = () => { need(4); p += 4; return d.readUInt32LE(p - 4); };
  // One value per vertex, `size` bytes each -> where they start, or -1 when there are none.
  const list = (size, sized) => {
    const n = u16();
    const length = sized ? u32() : n * size;
    if (n !== 0 && (n !== count || length !== n * size)) throw new Error('lists of different lengths');
    need(length);
    p += length;
    return n === 0 ? -1 : p - length;
  };
  const count = u16();
  if (count === 0) return null;
  need(count * 12);
  const positions = p;
  p += count * 12;
  const normals = list(6, true);
  const colors = list(4);
  const sides = list(1);
  const uvs = list(8);
  const tangents = list(6, true);
  const total = u32();
  const length = u32();
  need(length);
  if (total === 0 || total > length) return null;
  const indices = new Uint32Array(total);
  const end = p + length;
  for (let i = 0, at = 0; i < total; i++) {
    if (p >= end) return null;
    let step = d[p++];
    if (step < 0x80) step = step >= 0x40 ? step - 0x80 : step;
    else {
      if (p + 2 > end) return null;
      step = ((step & 0x7f) << 16) | (d[p] << 8) | d[p + 1];
      if (step >= 0x400000) step -= 0x800000;
      p += 2;
    }
    at += step;
    if (at < 0) return null;
    indices[i] = at;
  }
  p = end;
  const starts = [];
  if (p < d.length) for (let n = d[p++]; n > 0 && p + 4 <= d.length; n--) starts.push(u32());

  const vertices = Buffer.alloc(count * VERTEX);
  const direction = (from, i, at) => {
    for (let k = 0; k < 3; k++) vertices.writeFloatLE(d.readUInt16LE(from + i * 6 + k * 2) / 32767 - 1, at + k * 4);
  };
  for (let i = 0; i < count; i++) {
    const v = i * VERTEX;
    d.copy(vertices, v, positions + i * 12, positions + i * 12 + 12);
    if (normals >= 0) direction(normals, i, v + AT.normal);
    if (colors >= 0) d.copy(vertices, v + AT.color, colors + i * 4, colors + i * 4 + 4);
    else vertices.fill(0xff, v + AT.color, v + AT.color + 4);
    if (sides >= 0) vertices[v + AT.side] = d[sides + i];
    if (uvs >= 0) d.copy(vertices, v + AT.uv, uvs + i * 8, uvs + i * 8 + 8);
    if (tangents >= 0) direction(tangents, i, v + AT.tangent);
  }
  return { vertices, indices, levels: levelsOf(starts, total) };
}

// MeshData -> { version, vertices: Buffer (84 bytes each), indices: Uint32Array,
// levels: [[start, end], ...] }, or null when it can't be read.
function read(bytes) {
  const version = versionOf(bytes);
  let mesh = null;
  try {
    if (version === 2 || version === 4) mesh = readOld(bytes, version);
    else if (version === 5) mesh = readNew(bytes);
  } catch (error) {
    return null;
  }
  if (!mesh || mesh.levels.length === 0) return null;
  const count = mesh.vertices.length / VERTEX;
  for (const index of mesh.indices) if (index >= count) return null;
  return Object.assign(mesh, { version });
}

// The check value 2017 compares: over vertices, indices and salt, stirred.
function checkValue(content, salt) {
  const all = Buffer.concat([content, salt]);
  let seed = 1337;
  for (let i = 0; i < all.length; i++) {
    seed = (Math.imul(seed, 214013) + 2531011) >>> 0;
    const other = ((seed >>> 16) & 0x7fff) % all.length;
    const byte = all[i];
    all[i] = all[other];
    all[other] = byte;
  }
  return crypto.createHash('md5').update(all).digest('hex').slice(0, 16);
}

// One level of a mesh as version 2.
function write(mesh, [start, end]) {
  const corners = mesh.indices.subarray(start, end);
  const places = new Map();
  const indices = Buffer.alloc(corners.length * 4);
  corners.forEach((corner, i) => {
    if (!places.has(corner)) places.set(corner, places.size);
    indices.writeUInt32LE(places.get(corner), i * 4);
  });
  const vertices = Buffer.alloc(places.size * VERTEX);
  for (const [from, to] of places) {
    mesh.vertices.copy(vertices, to * VERTEX, from * VERTEX, (from + 1) * VERTEX);
    const v = to * VERTEX;
    for (const at of [0, 4, 8]) if (!Number.isFinite(vertices.readFloatLE(v + at))) return null;
    // The engine sorts the vertices by it without looking whether it is one.
    const side = vertices[v + AT.side];
    if (side < 1 || side > 6) vertices[v + AT.side] = sideOf(...[0, 4, 8].map((k) => vertices.readFloatLE(v + AT.normal + k)));
  }
  const content = Buffer.concat([vertices, indices]);
  const salt = crypto.createHash('md5').update(content).digest(); // the same mesh always gives the same bytes
  const head = Buffer.alloc(HEAD);
  head.write('CSGMDL', 0, 'latin1');
  head.writeUInt32LE(2, 6);
  const sizes = Buffer.alloc(12);
  sizes.writeUInt32LE(places.size, 0);
  sizes.writeUInt32LE(VERTEX, 4);
  sizes.writeUInt32LE(corners.length, 8);
  return xored(Buffer.concat([head, Buffer.from(checkValue(content, salt), 'latin1'), salt, sizes.subarray(0, 8), vertices, sizes.subarray(8), indices]));
}

// MeshData of any version -> version 2, the full mesh; null when it is that
// already or can't be read.
function for2017(bytes) {
  const mesh = versionOf(bytes) === 2 ? null : read(bytes);
  return mesh ? write(mesh, mesh.levels[0]) : null;
}

// The full mesh -> { positions: Float32Array (x, y, z...), indices: Uint32Array }, or null.
function shape(bytes) {
  const mesh = read(bytes);
  if (!mesh) return null;
  const count = mesh.vertices.length / VERTEX;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) positions[i * 3 + k] = mesh.vertices.readFloatLE(i * VERTEX + k * 4);
  return { positions, indices: mesh.indices.slice(...mesh.levels[0]) };
}

module.exports = { versionOf, read, for2017, shape, checkValue };
