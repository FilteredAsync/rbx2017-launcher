'use strict';

// Address -> two-letter country code, from a table on this server
// (geoip.bin, made by tools/build-geoip.py from the lists the five regional
// internet registries publish). No address leaves the server and none is
// stored: lib/analytics.js keeps only the country. It is the country the
// address block is registered in, which is right nearly always.
//
// geoip.bin, gzipped: "GEO1", count of IPv4 rows, count of IPv6 rows
// (uint32), then the rows, sorted: IPv4 start (uint32) + 2 letters; IPv6
// first 48 bits + 2 letters. A row holds up to the next one; "--" means
// nobody's.

const fs = require('fs');
const net = require('net');
const path = require('path');
const zlib = require('zlib');

const FILE = path.join(__dirname, 'geoip.bin');
let table; // undefined: not read yet; null: no file

function load() {
  if (table !== undefined) return table;
  table = null;
  try {
    const bytes = zlib.gunzipSync(fs.readFileSync(FILE));
    if (bytes.toString('latin1', 0, 4) !== 'GEO1') return table;
    const four = bytes.readUInt32BE(4);
    const six = bytes.readUInt32BE(8);
    table = { bytes, four: { at: 12, count: four, size: 6, key: 4 }, six: { at: 12 + four * 6, count: six, size: 8, key: 6 } };
  } catch (error) { /* no countries then */ }
  return table;
}

function find(part, wanted) {
  const { bytes } = table;
  let low = 0;
  let high = part.count - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (bytes.readUIntBE(part.at + middle * part.size, part.key) <= wanted) low = middle + 1;
    else high = middle - 1;
  }
  if (high < 0) return null;
  const code = bytes.toString('latin1', part.at + high * part.size + part.key, part.at + (high + 1) * part.size);
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

// The first 48 bits of an IPv6 address, as a number.
function high48(address) {
  const [head, tail] = address.split('%')[0].split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...new Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return parseInt(groups[0] || '0', 16) * 2 ** 32 + parseInt(groups[1] || '0', 16) * 2 ** 16 + parseInt(groups[2] || '0', 16);
}

function lookup(address) {
  const ip = String(address || '').replace(/^::ffff:(?=\d+\.)/i, '');
  const kind = net.isIP(ip);
  if (!kind || !load()) return null;
  if (kind === 4) return find(table.four, ip.split('.').reduce((sum, part) => sum * 256 + Number(part), 0));
  return find(table.six, high48(ip));
}

module.exports = { lookup };
