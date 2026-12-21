'use strict';

// The icon inside a Windows program (.exe), read from its resources, so the
// launcher can show the game client's own icon while the game runs without
// shipping any of Roblox's pictures. Works on any system (plain file reading).
//
//   const png = require('./exeicon').largestPng(exePath)   -> PNG Buffer or null
//
// Icons are kept as RT_GROUP_ICON (the list) and RT_ICON (each size); big
// sizes are usually stored as PNG. Only PNG entries are used.

const fs = require('fs');

const RT_ICON = 3;
const RT_GROUP_ICON = 14;
const PNG_SIGNATURE = 0x89504e47;

function readPe(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 0x40 || buf.readUInt16LE(0) !== 0x5a4d) return null; // MZ
  const pe = buf.readUInt32LE(0x3c);
  if (pe + 24 > buf.length || buf.readUInt32LE(pe) !== 0x00004550) return null; // PE\0\0
  const sectionCount = buf.readUInt16LE(pe + 6);
  const optionalSize = buf.readUInt16LE(pe + 20);
  const optional = pe + 24;
  const dataDirs = optional + (buf.readUInt16LE(optional) === 0x20b ? 112 : 96);
  const resourceRva = buf.readUInt32LE(dataDirs + 2 * 8);
  const sections = [];
  for (let i = 0; i < sectionCount; i++) {
    const at = optional + optionalSize + i * 40;
    sections.push({ va: buf.readUInt32LE(at + 12), size: Math.max(buf.readUInt32LE(at + 8), buf.readUInt32LE(at + 16)), raw: buf.readUInt32LE(at + 20) });
  }
  const offset = (rva) => {
    const section = sections.find((s) => rva >= s.va && rva < s.va + s.size);
    return section ? rva - section.va + section.raw : -1;
  };
  const base = offset(resourceRva);
  return base < 0 ? null : { buf, base, offset };
}

// Entries of one resource directory: [{ id, to }] (to: offset in the resource section).
function entries(pe, at) {
  const { buf } = pe;
  const count = buf.readUInt16LE(at + 12) + buf.readUInt16LE(at + 14);
  const list = [];
  for (let i = 0; i < count; i++) {
    const e = at + 16 + i * 8;
    list.push({ id: buf.readUInt32LE(e), to: buf.readUInt32LE(e + 4) & 0x7fffffff });
  }
  return list;
}

// { id -> Buffer } for one resource type (first language of each).
function resources(pe, type) {
  const found = new Map();
  const typeEntry = entries(pe, pe.base).find((e) => e.id === type);
  if (!typeEntry) return found;
  for (const name of entries(pe, pe.base + typeEntry.to)) {
    const language = entries(pe, pe.base + name.to)[0];
    if (!language) continue;
    const dataEntry = pe.base + language.to;
    const at = pe.offset(pe.buf.readUInt32LE(dataEntry));
    const size = pe.buf.readUInt32LE(dataEntry + 4);
    if (at >= 0 && at + size <= pe.buf.length) found.set(name.id, pe.buf.subarray(at, at + size));
  }
  return found;
}

// The biggest PNG image of the program's first icon, or null.
function largestPng(file) {
  try {
    const pe = readPe(file);
    if (!pe) return null;
    const groups = resources(pe, RT_GROUP_ICON);
    const icons = resources(pe, RT_ICON);
    const group = groups.values().next().value;
    if (!group || group.length < 6) return null;
    const count = group.readUInt16LE(4);
    let best = null;
    for (let i = 0; i < count && 6 + i * 14 + 14 <= group.length; i++) {
      const entry = 6 + i * 14;
      const size = group[entry] || 256;
      const image = icons.get(group.readUInt16LE(entry + 12));
      if (!image || image.length < 8 || image.readUInt32BE(0) !== PNG_SIGNATURE) continue;
      if (!best || size > best.size) best = { size, image };
    }
    return best ? Buffer.from(best.image) : null;
  } catch (error) {
    return null;
  }
}

module.exports = { largestPng };
