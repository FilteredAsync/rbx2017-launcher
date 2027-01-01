'use strict';

// Makes a Linux program ask for the old versions of glibc's functions, where
// it was linked against newer ones of the same function, so that it runs on
// older systems (see src/plat/lin_old.cpp for the functions they lack).
// Fails when a function has no old version.
//
//   node oldglibc.js <program>

const fs = require('fs');
const MOST = [2, 18], OLD = 'GLIBC_2.2.5';
const LIBS = ['/lib/x86_64-linux-gnu', '/usr/lib/x86_64-linux-gnu', '/lib64', '/usr/lib64', '/usr/lib'];

function elf(file) {
  const b = fs.readFileSync(file); if (b.readUInt32BE(0) !== 0x7f454c46 || b[4] !== 2) throw new Error(`${file} is not a 64-bit Linux program.`);
  const at = Number(b.readBigUInt64LE(40)), size = b.readUInt16LE(58), count = b.readUInt16LE(60), names = b.readUInt16LE(62);
  const raw = Array.from({ length: count }, (_, i) => { const s = at + i * size; return { name: b.readUInt32LE(s), offset: Number(b.readBigUInt64LE(s + 24)), size: Number(b.readBigUInt64LE(s + 32)), link: b.readUInt32LE(s + 40), info: b.readUInt32LE(s + 44) }; });
  const text = (from) => b.toString('latin1', from, b.indexOf(0, from)); const sections = {}; for (const s of raw) sections[text(raw[names].offset + s.name)] = s;
  const strings = sections['.dynstr'].offset, symbols = []; const syms = sections['.dynsym']; for (let i = 0; i < syms.size / 24; i++) { const s = syms.offset + i * 24; symbols.push({ name: text(strings + b.readUInt32LE(s)), there: b.readUInt16LE(s + 6) !== 0, version: b.readUInt16LE(sections['.gnu.version'].offset + i * 2) & 0x7fff }); }
  return { b, sections, strings, text, symbols };
}
// The functions a library has under the old version.
function oldOnes(name) {
  const file = LIBS.map((d) => `${d}/${name}`).find((f) => fs.existsSync(f)); const e = elf(file), d = e.sections['.gnu.version_d']; let at = d.offset, index = -1;
  for (let i = 0; i < d.info; i++) { if (e.text(e.strings + e.b.readUInt32LE(at + e.b.readUInt32LE(at + 12))) === OLD) index = e.b.readUInt16LE(at + 4) & 0x7fff; at += e.b.readUInt32LE(at + 16); }
  return new Set(e.symbols.filter((s) => s.there && s.version === index).map((s) => s.name));
}
const hash = (name) => { let h = 0; for (const c of Buffer.from(name)) { h = ((h << 4) + c) >>> 0; const g = h & 0xf0000000; if (g) h ^= g >>> 24; h = (h & ~g) >>> 0; } return h; };

const file = process.argv[2], p = elf(file), need = p.sections['.gnu.version_r']; const asText = p.b.indexOf(Buffer.from(`\0${OLD}\0`, 'latin1'), p.strings) + 1 - p.strings; if (asText <= 0 || asText > p.sections['.dynstr'].size) throw new Error(`${OLD} is not in the program's names.`);
const missing = []; let changed = 0, at = need.offset;
for (let i = 0; i < need.info; i++) {
  const lib = p.text(p.strings + p.b.readUInt32LE(at + 4)); let one = at + p.b.readUInt32LE(at + 8), old = null;
  for (let k = 0; k < p.b.readUInt16LE(at + 2); k++) {
    const name = p.text(p.strings + p.b.readUInt32LE(one + 8)), v = /^GLIBC_(\d+)\.(\d+)/.exec(name), index = p.b.readUInt16LE(one + 6) & 0x7fff;
    if (v && (Number(v[1]) > MOST[0] || (Number(v[1]) === MOST[0] && Number(v[2]) > MOST[1]))) { old = old || oldOnes(lib); for (const s of p.symbols) if (s.version === index && !old.has(s.name)) missing.push(`${s.name} (${name}, ${lib})`); p.b.writeUInt32LE(hash(OLD), one); p.b.writeUInt32LE(asText, one + 8); changed++; }
    else if (!v && /^GLIBC/.test(name)) missing.push(`${name} (${lib})`);
    one += p.b.readUInt32LE(one + 12);
  }
  at += p.b.readUInt32LE(at + 12);
}
if (missing.length) { console.error(`error: these need a newer glibc than ${MOST.join('.')}: ${missing.join(', ')}`); process.exit(1); }
fs.writeFileSync(file, p.b); console.log(`${changed} versions made older.`);
