'use strict';

// What the protection found in a player's game (a strange DLL, another program,
// a piece of changed memory), kept for a day so an admin can look at it on
// /manage. Nothing here can run: a sample is never written down as the file it
// was, only packed and scrambled, readable for the server alone, and the folder
// is one the system starts nothing from (NoExecPaths in tools/linux/rbx2017.service).
// What an admin sees is read out of the bytes when they come in (describe).
//
//   data/samples/index.json   [{ id, at, userId, name, platform, kind, file, size, sha256, about, seen }]
//   data/samples/<id>.sample  the scrambled bytes

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const core = require('./core');

const DIR = core.rootPath('Webserver', 'node', 'data', 'samples');
const INDEX = path.join(DIR, 'index.json');
const KEEP_MS = 24 * 60 * 60 * 1000;
const MAX_RAW = 16 * 1024 * 1024;
const MAX_ALL = 300 * 1024 * 1024;
const MAX_EACH = 10; // of one player at a time
const KINDS = ['dll', 'program', 'code'];

const line = (value, length) => String(value === undefined || value === null ? '' : value).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, length);
const isHash = (text) => /^[0-9a-f]{64}$/.test(String(text || ''));

let list = null;
function load() {
  if (list === null) {
    const data = core.readJsonFile(INDEX);
    list = Array.isArray(data) ? data.filter((item) => item && /^[0-9a-f]{16}$/.test(item.id)) : [];
  }
  return list;
}
function save() {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  core.writeFileAtomic(INDEX, JSON.stringify(list));
}
const fileOf = (id) => path.join(DIR, `${id}.sample`);

// Takes away what is a day old, and files nothing knows of.
function clean() {
  const before = load().length;
  const fresh = list.filter((item) => Date.now() - Date.parse(item.at) < KEEP_MS);
  let names = [];
  try { names = fs.readdirSync(DIR); } catch (error) { return; }
  const wanted = new Set(['index.json', ...fresh.map((item) => `${item.id}.sample`)]);
  for (const name of names) if (!wanted.has(name)) try { fs.unlinkSync(path.join(DIR, name)); } catch (error) { /* next time */ }
  list = fresh;
  if (fresh.length !== before) save();
}

const wanted = (sha256) => isHash(sha256) && !load().some((item) => item.sha256 === sha256);

// from: { userId, name, platform }; given: { kind, name, sha256 }; packed: gzip.
// -> { ok } or { error, status }.
async function keep(from, given, packed) {
  clean();
  const sha256 = String(given.sha256 || '').toLowerCase();
  if (!KINDS.includes(given.kind) || !isHash(sha256)) return { error: 'kind and sha256 are needed', status: 400 };
  const same = load().find((item) => item.sha256 === sha256);
  if (same) return { ok: true };
  if (list.filter((item) => item.userId === from.userId).length >= MAX_EACH) return { error: 'enough samples from this player', status: 429 };
  let bytes;
  try {
    bytes = await new Promise((resolve, reject) => zlib.gunzip(packed, { maxOutputLength: MAX_RAW }, (error, out) => (error ? reject(error) : resolve(out))));
  } catch (error) {
    return { error: 'not a gzip of at most 16 MB', status: 400 };
  }
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== sha256) return { error: 'the sample does not match its sha256', status: 400 };
  while (list.length && list.reduce((sum, item) => sum + item.size, bytes.length) > MAX_ALL) remove(list[list.length - 1].id);
  const id = crypto.randomBytes(8).toString('hex');
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(fileOf(id), scramble(packed, id), { mode: 0o600 });
  list.unshift({
    id, at: new Date(Date.now()).toISOString(), userId: from.userId, name: line(from.name, 40), platform: line(from.platform, 10),
    kind: given.kind, file: line(path.win32.basename(String(given.name || '')), 120) || (given.kind === 'code' ? 'Memory of the game' : 'Without a name'), size: bytes.length, sha256, about: describe(bytes),
  });
  save();
  return { ok: true };
}

// The same call turns it back.
function scramble(bytes, id) {
  const cipher = crypto.createCipheriv('aes-256-ctr', crypto.createHash('sha256').update(`sample ${id}`).digest(), Buffer.alloc(16));
  return Buffer.concat([cipher.update(bytes), cipher.final()]);
}

function remove(id) {
  const found = load().find((item) => item.id === String(id));
  if (!found) return false;
  try { fs.unlinkSync(fileOf(found.id)); } catch (error) { /* clean() tries again */ }
  list = list.filter((item) => item !== found);
  save();
  return true;
}

// --- reading one ------------------------------------------------------------------------------

// Words that tell an executor or a cheat from a harmless overlay.
const TELLING = /execut|inject|exploit|loadstring|getgenv|getrawmetatable|hookfunction|readfile|writefile|syn\.|krnl|bypass|cheat|aimbot|\besp\b|speedhack|noclip|lua|roblox|radon|https?:\/\/|\\\\.\\pipe/i;
const CALLS = ['WriteProcessMemory', 'ReadProcessMemory', 'CreateRemoteThread', 'VirtualAllocEx', 'VirtualProtect', 'SetWindowsHookExA', 'SetWindowsHookExW', 'NtMapViewOfSection', 'QueueUserAPC', 'SuspendThread', 'SetThreadContext', 'OpenProcess',
  'LoadLibraryA', 'LoadLibraryW', 'LdrLoadDll', 'InternetOpenA', 'InternetOpenW', 'URLDownloadToFileA', 'URLDownloadToFileW', 'WinExec', 'ShellExecuteA', 'ShellExecuteW', 'IsDebuggerPresent', 'SendInput', 'mouse_event'];

// -> { what: "Windows DLL, 32-bit", built: ISO date or null, sections: [names], calls: [names], texts: [strings] }
function describe(bytes) {
  const out = { what: 'Memory', built: null, sections: [], calls: [], texts: [] };
  const at = bytes.length > 0x40 && bytes.readUInt16LE(0) === 0x5a4d ? bytes.readUInt32LE(0x3c) : -1;
  if (at > 0 && at + 24 <= bytes.length && bytes.readUInt32LE(at) === 0x4550) {
    const machine = bytes.readUInt16LE(at + 4);
    const flags = bytes.readUInt16LE(at + 22);
    out.what = `Windows ${flags & 0x2000 ? 'DLL' : 'program'}, ${{ 0x14c: '32-bit', 0x8664: '64-bit', 0xaa64: 'ARM' }[machine] || 'unknown kind'}`;
    const built = bytes.readUInt32LE(at + 8);
    if (built > 631152000 && built * 1000 < Date.now()) out.built = new Date(built * 1000).toISOString();
    const first = at + 24 + bytes.readUInt16LE(at + 20);
    for (let i = 0; i < Math.min(bytes.readUInt16LE(at + 6), 20) && first + i * 40 + 8 <= bytes.length; i++) {
      out.sections.push(line(bytes.toString('latin1', first + i * 40, first + i * 40 + 8).replace(/\0+$/, ''), 8));
    }
  } else if (bytes.length > 4 && bytes.readUInt32BE(0) === 0x7f454c46) out.what = `Linux program or library, ${bytes[4] === 2 ? '64-bit' : '32-bit'}`;
  const text = bytes.toString('latin1');
  out.calls = CALLS.filter((name) => text.includes(name));
  // Plain texts, and Windows' own with a zero after every letter.
  const seen = new Set();
  const look = (pattern, plain) => {
    for (const [found] of text.matchAll(pattern)) {
      const words = plain(found).trim();
      if (words.length >= 5 && TELLING.test(words)) seen.add(line(words, 160));
      if (seen.size >= 60) return;
    }
  };
  look(/[\x20-\x7e]{5,400}/g, (found) => found);
  look(/(?:[\x20-\x7e]\0){5,400}/g, (found) => found.replace(/\0/g, ''));
  out.texts = [...seen];
  return out;
}

const all = () => { clean(); return list.map((item) => Object.assign({ until: new Date(Date.parse(item.at) + KEEP_MS).toISOString() }, item)); };

let timer = null;
// Called once by the web server.
function start() {
  if (timer) return;
  clean();
  timer = setInterval(clean, 15 * 60 * 1000);
  timer.unref();
}

module.exports = { MAX_RAW, wanted, keep, remove, all, clean, start, describe };
