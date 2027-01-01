'use strict';

// The RCC memory patches on Linux, where RCCService runs under Wine. On
// Windows lib/hosting.js runs RobloxClient\patch-rcc-*.ps1, which write the
// same bytes with WriteProcessMemory; here they are written through
// /proc/<pid>/mem. Only the process that started RCC may do that (Linux's
// Yama ptrace rule: an ancestor of the process), which is the one hosting the
// game, so this runs in-process rather than as a helper program. The writes
// go past the page protection, so nothing is made writable first.
// RCCService.exe on disk is not changed.
//
//   rccpatch.apply(pid, exe, script) -> line to log; throws when the build
//     does not match (then nothing was written)
//
// The bytes and their reasons are in the .ps1 files named here; keep both in step.
//
//   rccpatch.sharedExe(exe, domain) -> the exe to start under Wine: a copy
//     beside it that running servers share in memory, or the exe itself (below).
//     domain: the copy also talks to the server by these public names
//     (addresses.js) instead of localhost., which it goes on trusting

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// The relocated address of the string "http" (RCC base + this) follows each
// "push 5" that becomes "push 4": push imm32 (68 xx xx xx xx).
const HTTP_STRING_RVA = 0x00B5A5F4;

const PATCHES = {
  'patch-rcc-place-auth.ps1': {
    done: 'local place authorization enabled',
    already: 'local place authorization was already enabled',
    sites: [
      // ServerReplicator::dataOutStep: cmp dword ptr [esi+8338h], 3 -> -1
      { name: 'place-auth instruction', rva: 0x007DF4DC, original: [0x03], patched: [0xFF] },
    ],
  },
  'patch-rcc-http-urls.ps1': {
    done: 'LuaWebService and API calls now reach the web server',
    already: 'LuaWebService and API calls already reached the web server',
    sites: [
      { name: 'https helper', rva: 0x0013C6D9, original: [0x83, 0xFE, 0xFF, 0x75, 0x31], patched: [0x83, 0xC8, 0xFF, 0x90, 0x90] },
      { name: 'LuaWebService trust check', rva: 0x001036E4, original: [0x84, 0xC0, 0x75, 0x18], patched: [0x84, 0xC0, 0x75, 0x14] },
      { name: 'API address scheme (HttpRbxApiService)', rva: 0x001B676B, original: [0x6A, 0x05], patched: [0x6A, 0x04], pushHttp: true },
      { name: 'FriendService friend requests scheme', rva: 0x0026841E, original: [0x6A, 0x05], patched: [0x6A, 0x04], pushHttp: true },
      { name: 'FriendService friends scheme', rva: 0x00268F61, original: [0x6A, 0x05], patched: [0x6A, 0x04], pushHttp: true },
      { name: 'inventory scheme', rva: 0x00402464, original: [0x6A, 0x05], patched: [0x6A, 0x04], pushHttp: true },
    ],
  },
  'patch-rcc-signature.ps1': {
    done: 'the client\'s bad-signature report is now ignored',
    already: 'the client\'s bad-signature report was already ignored',
    sites: [
      // push 8 (the flag's bit) ; push edi -> push 0 ; push edi
      { name: 'signature check', rva: 0x007E776B, original: [0x6A, 0x08, 0x57], patched: [0x6A, 0x00, 0x57] },
    ],
  },
};

// Where Wine mapped the exe: the start of its first mapping (file offset 0).
function imageBase(pid, exe) {
  const wanted = path.basename(exe).toLowerCase();
  const maps = fs.readFileSync(`/proc/${pid}/maps`, 'utf8');
  for (const line of maps.split('\n')) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 6 || cols[2] !== '00000000') continue;
    if (path.basename(cols.slice(5).join(' ')).toLowerCase() !== wanted) continue;
    return parseInt(cols[0].split('-')[0], 16);
  }
  throw new Error(`${path.basename(exe)} is not mapped in process ${pid}`);
}

const same = (buffer, bytes) => buffer.length === bytes.length && bytes.every((byte, i) => buffer[i] === byte);
const hex = (buffer) => [...buffer].map((byte) => byte.toString(16).toUpperCase().padStart(2, '0')).join('-');

function apply(pid, exe, script) {
  const patch = PATCHES[script];
  if (!patch) throw new Error(`no Linux version of ${script}`);
  const name = (fs.readFileSync(`/proc/${pid}/comm`, 'utf8') || '').trim(); // 15 letters at most
  if (name.toLowerCase() !== path.basename(exe).toLowerCase().slice(0, 15)) throw new Error(`process ${pid} is "${name}", not ${path.basename(exe)}`);
  const base = imageBase(pid, exe);
  const fd = fs.openSync(`/proc/${pid}/mem`, 'r+');
  try {
    const read = (address, size) => {
      const buffer = Buffer.alloc(size);
      if (fs.readSync(fd, buffer, 0, size, address) !== size) throw new Error(`could not read RCC memory at 0x${address.toString(16)}`);
      return buffer;
    };
    // Every site is checked first, so nothing is written to an unexpected build.
    const todo = [];
    for (const site of patch.sites) {
      const address = base + site.rva;
      const now = read(address, site.original.length);
      if (site.pushHttp) {
        const follow = read(address + site.original.length, 5);
        const expected = Buffer.alloc(5);
        expected[0] = 0x68;
        expected.writeUInt32LE((base + HTTP_STRING_RVA) >>> 0, 1);
        if (!follow.equals(expected)) throw new Error(`RCC ${site.name} did not match the expected build (found ${hex(follow)} after it)`);
      }
      if (same(now, site.patched)) continue;
      if (!same(now, site.original)) throw new Error(`RCC ${site.name} did not match the expected build (found ${hex(now)})`);
      todo.push({ site, address });
    }
    for (const { site, address } of todo) {
      const bytes = Buffer.from(site.patched);
      if (fs.writeSync(fd, bytes, 0, bytes.length, address) !== bytes.length) throw new Error(`could not patch the RCC ${site.name}`);
    }
    return `${todo.length === 0 ? patch.already : patch.done} in RCC process ${pid} (RCCService.exe was not modified)`;
  } finally {
    fs.closeSync(fd);
  }
}

// --- one copy of the program for all servers -----------------------------------
// The sections of RCCService.exe start in the middle of file pages. Windows
// shares them between processes all the same, but Wine then reads the whole
// program into every one: 13 to 16 MB each. In this copy every section starts
// on a page of its own and Linux shares them. No byte of code or data changes.
// Only for the program this was checked with (KNOWN: its SHA-256 without the
// key for signed scripts, which every server may have replaced by its own).
const KNOWN = '2d322482a186df68648752c5e4e8a158fc62ae07421eb6155595d7fdc6a34ee1';
const COPY = 'wine-RCCService.exe';
const PAGE = 0x1000;

function fingerprint(data) {
  const copy = Buffer.from(data);
  for (let at = copy.indexOf('BgIAAA'); at >= 0; at = copy.indexOf('BgIAAA', at + 200)) {
    if (/^[A-Za-z0-9+/=]{200}$/.test(copy.toString('latin1', at, at + 200))) copy.fill(0, at, at + 200);
  }
  return crypto.createHash('sha256').update(copy).digest('hex');
}

function align(data) {
  const up = (value) => Math.ceil(value / PAGE) * PAGE;
  const pe = data.readUInt32LE(0x3c);
  const optional = pe + 24;
  const table = optional + data.readUInt16LE(pe + 20);
  const header = Buffer.alloc(PAGE);
  data.copy(header, 0, 0, data.readUInt32LE(optional + 60));
  const parts = [header];
  const sections = [];
  let end = PAGE;
  for (let i = 0; i < data.readUInt16LE(pe + 6); i++) {
    const at = table + i * 40;
    const [size, from] = [data.readUInt32LE(at + 16), data.readUInt32LE(at + 20)];
    const section = { rva: data.readUInt32LE(at + 12), size, from, to: size ? end : 0 };
    sections.push(section);
    parts.push(data.subarray(from, from + size), Buffer.alloc(up(size) - size));
    header.writeUInt32LE(up(size), at + 16);
    header.writeUInt32LE(section.to, at + 20);
    end += up(size);
  }
  header.writeUInt32LE(PAGE, optional + 36); // file alignment
  header.writeUInt32LE(PAGE, optional + 60); // size of the headers
  header.writeUInt32LE(0, optional + 64);    // checksum
  header.writeUInt32LE(0, optional + 128);   // the signature after the sections stays behind
  header.writeUInt32LE(0, optional + 132);
  const out = Buffer.concat(parts);
  // The debug entries say where in the file their data is.
  const debug = data.readUInt32LE(optional + 144);
  const holds = sections.filter((section) => section.rva <= debug).pop();
  for (let i = 0; i < Math.floor(data.readUInt32LE(optional + 148) / 28); i++) {
    const at = holds.to + debug - holds.rva + i * 28 + 24;
    const old = out.readUInt32LE(at);
    const section = sections.find((other) => old >= other.from && old < other.from + other.size);
    if (section) out.writeUInt32LE(old - section.from + section.to, at);
  }
  return out;
}

let made = null; // { stamp, exe } what sharedExe found out last
function sharedExe(exe, domain = null, known = KNOWN) {
  try {
    const stat = fs.statSync(exe);
    const stamp = `${exe} ${stat.size} ${stat.mtimeMs} ${domain}`;
    if (made && made.stamp === stamp && fs.existsSync(made.exe)) return made.exe;
    made = { stamp, exe };
    const data = fs.readFileSync(exe);
    if (fingerprint(data) !== known) return exe;
    if (domain) require('./addresses').point(data, domain);
    const copy = path.join(path.dirname(exe), COPY);
    const wanted = align(data);
    let there = null;
    try { there = fs.readFileSync(copy); } catch (error) { /* the first time */ }
    // A new file, never over the old one: servers may be running it.
    if (!there || !there.equals(wanted)) {
      fs.writeFileSync(`${copy}.new`, wanted);
      fs.renameSync(`${copy}.new`, copy);
    }
    made.exe = copy;
    return copy;
  } catch (error) {
    return exe; // a folder that can't be written, a full disk
  }
}

// The copy did not start: the exe itself from now on.
const dropShared = (exe) => { if (made) made.exe = exe; };

module.exports = { apply, PATCHES, sharedExe, dropShared, align, fingerprint };
