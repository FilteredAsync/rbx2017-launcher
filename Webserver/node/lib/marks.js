'use strict';

// What an account is known by besides its name, to know a player again whose
// account was closed for good (lib/flowers.js). data/marks.json:
//   { users: { "<userId>": { "<mark>": last seen, in ms } } }
// A mark is "<kind>:<code>", kind one of
//   pc       the mainboard's number, hashed by Radon Player before it is sent
//   windows  the number Windows (or Linux) gave itself as it was installed, the same way
//   address  the internet address; of an IPv6 one only the home's part
//   discord, roblox   the account linked there
// Only the code is kept, made with this server's own key: nobody can read a
// number or an address from the file. Forgotten after KEEP_DAYS.

const net = require('net');
const path = require('path');
const fs = require('fs');
const core = require('./core');
const accounts = require('./accounts');
const sitekey = require('./sitekey');

const DATA = core.rootPath('Webserver', 'node', 'data');
const FILE = path.join(DATA, 'marks.json');
const KEEP_DAYS = 90;
const MOST_EACH = 12;
const FRESH_MS = 6 * 3600 * 1000; // written again only when older
const DAY = 24 * 3600 * 1000;

let cache = null;
function load() {
  if (cache) return cache;
  const data = core.readJsonFile(FILE) || {};
  cache = { users: data.users && typeof data.users === 'object' ? data.users : {} };
  return cache;
}

let timer = null;
function save() {
  clearTimeout(timer);
  timer = null;
  const old = Date.now() - KEEP_DAYS * DAY;
  for (const [id, own] of Object.entries(cache.users)) {
    for (const [mark, at] of Object.entries(own)) if (!(at > old)) delete own[mark];
    if (!Object.keys(own).length) delete cache.users[id];
  }
  fs.mkdirSync(DATA, { recursive: true });
  core.writeFileAtomic(FILE, `${JSON.stringify(cache)}\n`);
}
function saveSoon() {
  if (timer) return;
  timer = setTimeout(() => { try { save(); } catch (error) { timer = null; } }, 2000);
  if (timer.unref) timer.unref();
}
process.on('exit', () => { if (timer) try { save(); } catch (error) { /* going away */ } });

// The part of an address that is one home's: all of an IPv4 one, half of an IPv6 one.
function home(address) {
  const ip = String(address || '').replace(/^::ffff:/i, '').replace(/%.*$/, '').toLowerCase();
  if (!sitekey.isPublic(ip)) return null; // this PC's, the VPS's, a game server's
  if (net.isIP(ip) !== 6) return ip;
  const [head, tail] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const all = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return all.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, '')).join(':');
}

const hash = (value) => (/^[0-9a-f]{64}$/.test(String(value || '')) ? String(value) : null);

// { address, pc: { board, windows }, discord, roblox } -> ["<kind>:<code>", ...]
function from(what = {}) {
  const pc = what.pc && typeof what.pc === 'object' ? what.pc : {};
  const given = { pc: hash(pc.board), windows: hash(pc.windows), address: home(what.address), discord: what.discord, roblox: what.roblox };
  return Object.entries(given).filter(([, value]) => value).map(([kind, value]) => `${kind}:${accounts.mac(`mark.${kind}.${value}`)}`);
}

// Written down. -> whether any of it is new for this account.
function seen(userId, what) {
  const id = String(Number(userId));
  const given = from(what);
  if (!given.length || !(Number(userId) > 0)) return false;
  const data = load();
  const own = data.users[id] || (data.users[id] = {});
  const at = Date.now();
  const fresh = given.filter((mark) => !own[mark]);
  for (const mark of given) {
    if (at - (own[mark] || 0) < FRESH_MS) continue;
    own[mark] = at;
    saveSoon();
  }
  const kept = Object.entries(own).sort((a, b) => b[1] - a[1]);
  for (const [mark] of kept.slice(MOST_EACH)) delete own[mark];
  return fresh.length > 0;
}

// The accounts that have any of these marks.
function sharing(list) {
  const wanted = new Set(list);
  return Object.entries(load().users).filter(([, own]) => Object.keys(own).some((mark) => wanted.has(mark))).map(([id]) => Number(id));
}

// An account's marks, its linked accounts always with them.
function of(userId) {
  const linked = from({ discord: accounts.linkOf(userId, 'discord'), roblox: accounts.linkOf(userId, 'roblox') });
  return [...new Set([...linked, ...Object.keys(load().users[String(Number(userId))] || {})])];
}

function forget(userId) {
  if (!load().users[String(Number(userId))]) return;
  delete cache.users[String(Number(userId))];
  save();
}

module.exports = { from, seen, of, sharing, forget, KEEP_DAYS };
