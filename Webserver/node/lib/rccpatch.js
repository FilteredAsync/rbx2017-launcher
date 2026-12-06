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
  const name = (fs.readFileSync(`/proc/${pid}/comm`, 'utf8') || '').trim();
  if (name.toLowerCase() !== path.basename(exe).toLowerCase()) throw new Error(`process ${pid} is "${name}", not ${path.basename(exe)}`);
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

module.exports = { apply, PATCHES };
