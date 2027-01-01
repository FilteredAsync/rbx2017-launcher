'use strict';

// Asset IDs over 2147483647 in the 2017 engine. In a content address
// ("rbxassetid://104928374928374") it takes any ID, but
//   - a number of 15 digits joined to a text loses its end: Lua 5.1 writes
//     104928374928374 as 1.0492837492837e+14, which is no address;
//   - calls that take the ID as a number (GetProductInfo, LoadAsset,
//     PromptPurchase, AwardBadge...) and a CharacterMesh hold 32 bits.
// So the IDs in a place's scripts and values are kept here when its servers'
// copy is made (lib/scriptmodes.js) and when it is converted
// (lib/placefile.js). What the engine asks for is turned back (real, in
// lib/routes.js), and in the scripts such calls get a stand-in that fits and
// addresses the whole number (inScript).
//
//   data/big-ids.json   ["<ID>", ...]

const path = require('path');
const core = require('./core');
const luaulower = require('./luaulower');

const FILE = path.join(core.rootPath('Webserver', 'node', 'data'), 'big-ids.json');
const LIMIT = 2147483647;
const TOP = Number.MAX_SAFE_INTEGER;
const MAX_IDS = 200000;
// Stand-ins: 1900000000 to 2099999990. Roblox gave these out in the summer of
// 2018, lib/userassets.js and lib/mobileids.js have the numbers above them.
const FIRST = 1900000000;
const SPAN = 199999991;
const WAIT_MS = 2000;

const isBig = (id) => Number.isSafeInteger(id) && id > LIMIT;
const standIn = (id) => (isBig(Number(id)) ? (Number(id) % SPAN) + FIRST : Number(id));
// What is left of an ID once Lua 5.1 has written it ("%.14g").
const written = (id) => Number(id.toPrecision(14));

let table = null; // { ids: Set, back: Map(stand-in -> ID), texts: Map(what is left -> ID) }
let readAt = 0;
let fileAt = -1;

function add(id) {
  if (!isBig(id) || table.ids.has(id) || table.ids.size >= MAX_IDS) return false;
  table.ids.add(id);
  if (!table.back.has(standIn(id))) table.back.set(standIn(id), id);
  if (id >= 1e14 && !table.texts.has(written(id))) table.texts.set(written(id), id);
  return true;
}

// The converter writes the file from a process of its own, so it is read
// again when it has changed.
function load() {
  const now = Date.now();
  if (table && now - readAt < 500) return table;
  readAt = now;
  const at = core.mtimeMs(FILE) || 0;
  if (table && at === fileAt) return table;
  fileAt = at;
  const data = core.readJsonFile(FILE);
  if (!table) table = { ids: new Set(), back: new Map(), texts: new Map() };
  for (const id of Array.isArray(data) ? data : []) add(Number(id));
  return table;
}

// Keeps these IDs (numbers or texts; others are passed over).
function note(ids) {
  load();
  readAt = 0;
  load(); // what another process wrote just now
  if (ids.map((id) => add(Number(id))).includes(true)) {
    core.writeFileAtomic(FILE, JSON.stringify([...table.ids].map(String)));
    fileAt = core.mtimeMs(FILE) || 0;
  }
}

// The ID behind what the engine asked for, as a text: a stand-in, or a number
// as Lua 5.1 writes it ("1.0492837492837e+14"; the + comes as a space).
// Anything else comes back as it was.
function real(asked) {
  const text = String(asked);
  if (/^\d\.?\d*e[ +]?1[45]$/i.test(text)) {
    const id = Number(text.replace(' ', '+'));
    return String(load().texts.get(id) || id);
  }
  const id = Number(text);
  return id >= FIRST && id < FIRST + SPAN ? String(load().back.get(id) || text) : text;
}

// The same for a call of the engine: a game can use an ID that is in none of
// its scripts, which it says just before (helper, "told" below).
async function realSoon(asked) {
  const id = Number(asked);
  const until = Date.now() + WAIT_MS;
  while (id >= FIRST && id < FIRST + SPAN && !load().back.has(id) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
  return real(asked);
}

// --- the IDs in a place ------------------------------------------------------------

const NUMBER = /(?<![\w.])\d{10,16}(?![\w.])/g;
function inText(text, found = new Set()) {
  for (const [digits] of text.matchAll(NUMBER)) if (isBig(Number(digits))) found.add(Number(digits));
  return found;
}

// In a place's file (RBXL or XML): the numbers in its scripts and values.
function inPlace(bytes) {
  const rbxbinary = require('./rbxbinary');
  const found = new Set();
  if (!rbxbinary.isBinary(bytes)) return [...inText(bytes.toString('latin1'), found)];
  for (const chunk of rbxbinary.reader.chunks(bytes)) {
    if (chunk.name !== 'PROP') continue;
    const data = rbxbinary.reader.chunkData(bytes, chunk);
    // class ID (4 bytes), the property's name, its type (1 string, 5 double)
    const length = data.length > 14 ? data.readUInt32LE(4) : 0;
    const name = length === 5 || length === 6 ? data.toString('latin1', 8, 8 + length) : '';
    if (name !== 'Source' && name !== 'Value') continue;
    const type = data[8 + length];
    if (type === 1) inText(data.toString('latin1', 9 + length), found);
    else if (type === 5) for (let at = 9 + length; at + 8 <= data.length; at += 8) if (isBig(data.readDoubleLE(at))) found.add(data.readDoubleLE(at));
  }
  return [...found];
}

// --- in a script ---------------------------------------------------------------

// Which argument is an asset, pass, badge or product ID.
const CALLS = {
  GetProductInfo: 1, LoadAsset: 1, LoadAssetVersion: 1, GetLatestAssetVersionAsync: 1, GetKeyframeSequenceById: 1,
  PlayerOwnsAsset: 2, PromptPurchase: 2, PromptProductPurchase: 2, UserOwnsGamePassAsync: 2, PromptGamePassPurchase: 2, PlayerHasPass: 2,
  AwardBadge: 2, UserHasBadge: 2, UserHasBadgeAsync: 2,
};
// What hands one back: events (the second thing) and MarketplaceService.ProcessReceipt (ProductId).
const EVENTS = new Set(['PromptPurchaseFinished', 'PromptGamePassPurchaseFinished', 'PromptProductPurchaseFinished']);
const SIGN = new RegExp(String.raw`:\s*(?:${Object.keys(CALLS).join('|')})\s*\(|\b(?:${[...EVENTS, 'ProcessReceipt'].join('|')})\b`);
const ADDRESS = /(?:rbxassetid:\/\/|[?&](?:id|aid|assetid)=)(?=["']$)/i; // ends like this, and an ID comes next
const PLACED = /((?:rbxassetid:\/\/|[?&](?:id|aid|assetid)=)%)[di]/gi; // string.format: %d holds 32 bits
const MARK = '--[[2017]]'; // lib/luacompat.js
const MOST = 300; // IDs written into a script
// Numbers that fit stay as they are. An ID seen for the first time is told to
// the server ("told"). A function gets the real ID for the stand-in.
// With "true" it gives the ID as an address needs it.
const helper = (ids) => `local function __rbx2017Id(v, text) if text then if type(v) == "number" and v >= 1e14 and v <= ${TOP} then return string.format("%.0f", v) end return v end `
  + 'local M = _G.__rbx2017Ids if not M then M = {} _G.__rbx2017Ids = M end '
  + (ids.length > 0 ? `for _, n in pairs({${ids.join(',')}}) do M[n % ${SPAN} + ${FIRST}] = n end ` : '')
  + 'if type(v) == "function" then return function(a, id, ...) if type(a) == "table" and M[a.ProductId] then local t = {} for k, x in pairs(a) do t[k] = x end t.ProductId = M[a.ProductId] a = t end return v(a, M[id] or id, ...) end end '
  + `local n = type(v) == "string" and tonumber(v) or v if type(n) ~= "number" or n <= ${LIMIT} or n > ${TOP} or n % 1 ~= 0 then return v end `
  + `local s = n % ${SPAN} + ${FIRST} if not M[s] then M[s] = n `
  + 'pcall(function() game:GetService("ContentProvider"):Preload(string.format("http://www.roblox.com/asset/?told=%.0f", n)) end) end return s end ';

// -> the script with those IDs going through __rbx2017Id, or null when there
// is nothing to change. ids: of the whole place, for what comes back.
function inScript(text, ids = [...inText(text)]) {
  const long = ids.some((id) => id >= 1e14);
  if ((!SIGN.test(text) && !/rbxassetid:\/\/["'%]|[?&](?:id|aid|assetid)=["'%]/i.test(text)) || text.includes('__rbx2017Id(')) return null;
  const tokens = luaulower.tokenize(text);
  const is = (i, value) => Boolean(tokens[i]) && tokens[i].type !== 'string' && text.slice(tokens[i].start, tokens[i].end) === value;
  const name = (i) => (tokens[i] && tokens[i].type === 'name' ? tokens[i].value : '');
  const opens = (i) => is(i, '(') || is(i, '{') || is(i, '[') || is(i, 'function') || is(i, 'do') || is(i, 'then') || is(i, 'repeat');
  const closes = (i) => is(i, ')') || is(i, '}') || is(i, ']') || is(i, 'end') || is(i, 'until') || is(i, 'elseif');
  // The argument number `wanted` of the call whose "(" is token i -> [first, last] token, or null.
  const argument = (i, wanted) => {
    let depth = 0;
    let at = 1;
    let from = i + 1;
    for (let k = i; k < tokens.length; k++) {
      if (opens(k)) depth++;
      if (closes(k)) depth--;
      if (depth === 0 || (depth === 1 && is(k, ','))) {
        if (at === wanted) return k > from ? [from, k - 1] : null;
        if (depth === 0) return null;
        at++;
        from = k + 1;
      }
    }
    return null;
  };
  // A function written out, or a name (handler, module.handler), from token i.
  const handler = (i) => {
    if (is(i, 'function')) {
      for (let k = i, depth = 0; k < tokens.length; k++) {
        if (opens(k)) depth++;
        if (closes(k) && --depth === 0) return [i, k];
      }
      return null;
    }
    let k = i;
    while (name(k) && is(k + 1, '.') && name(k + 2)) k += 2;
    return name(k) && !['(', ':', '[', '{'].some((next) => is(k + 1, next)) && tokens[k + 1].type !== 'string' ? [i, k] : null;
  };
  // What is joined to an address, from token i: a name, a call, x.y[z]... -> [first, last].
  const joined = (i) => {
    let k = i;
    const past = (at) => { let depth = 0; for (; at < tokens.length; at++) { if (opens(at)) depth++; if (closes(at) && --depth === 0) return at; } return -1; };
    if (is(k, '(')) k = past(k);
    else if (!name(k) && tokens[k].type !== 'number') return null;
    while (k >= 0) {
      if (is(k + 1, '.') && name(k + 2)) k += 2;
      else if (is(k + 1, ':') && name(k + 2) && is(k + 3, '(')) k = past(k + 3);
      else if (is(k + 1, '[') || (is(k + 1, '(') && !/[\r\n]/.test(text.slice(tokens[k].end, tokens[k + 1].start)))) k = past(k + 1);
      else return ['+', '-', '*', '/', '%', '^'].some((next) => is(k + 1, next)) ? null : [i, k];
    }
    return null;
  };
  const puts = []; // [position, text, how much of the script it replaces]
  let back = false;
  // (a short ID written out fits as it is)
  const fits = ([from, to]) => from === to && tokens[from].type === 'number' && Number(text.slice(tokens[from].start, tokens[from].end)) <= LIMIT;
  const through = (found) => { if (!found || fits(found)) return false; puts.push([tokens[found[0]].start, '__rbx2017Id('], [tokens[found[1]].end, ')']); return true; };
  for (let i = 1; i + 2 < tokens.length; i++) {
    if (tokens[i].type === 'string') {
      const written = text.slice(tokens[i].start, tokens[i].end);
      if (PLACED.test(written)) puts.push([tokens[i].start, written.replace(PLACED, '$1.0f'), written.length]);
      PLACED.lastIndex = 0;
      const next = long && ADDRESS.test(written) && is(i + 1, '..') ? joined(i + 2) : null;
      if (next && !fits(next)) {
        const whole = name(next[0]) === 'tostring' && is(next[0] + 1, '(') && next[1] > next[0] + 1;
        if (whole) puts.push([tokens[next[0]].start, '__rbx2017Id', 'tostring'.length], [tokens[next[1]].start, ', true']);
        else puts.push([tokens[next[0]].start, '__rbx2017Id('], [tokens[next[1]].end, ', true)']);
      }
      continue;
    }
    if (is(i, '.') && name(i + 1) === 'ProcessReceipt' && is(i + 2, '=')) { back = through(handler(i + 3)) || back; continue; }
    if (!is(i, ':') || !is(i + 2, '(')) continue;
    const method = name(i + 1);
    const event = /^[Cc]onnect$/.test(method) && EVENTS.has(name(i - 1));
    const wanted = Object.hasOwn(CALLS, method) ? CALLS[method] : event ? 1 : 0;
    // (function x:GetProductInfo(id) is a game's own one)
    let start = i - 1;
    while (start > 0 && (name(start) || is(start, '.'))) start--;
    if (wanted === 0 || is(start, 'function')) continue;
    if (through(argument(i + 2, wanted)) && event) back = true;
  }
  if (puts.length === 0) return null;
  puts.sort((a, b) => a[0] - b[0]);
  let out = '';
  let at = 0;
  for (const [position, put, instead = 0] of puts) {
    out += text.slice(at, position) + put;
    at = position + instead;
  }
  out += text.slice(at);
  const head = out.includes('__rbx2017Id') ? helper(back ? ids.slice(0, MOST) : []) : '';
  return out.startsWith(MARK) ? MARK + head + out.slice(MARK.length) : head + out;
}

// IDs from a running game: no more than 60 new ones a minute are kept.
let minute = 0;
let fresh = 0;
function told(id) {
  const now = Math.floor(Date.now() / 60000);
  if (now !== minute) { minute = now; fresh = 0; }
  if (!isBig(Number(id)) || load().ids.has(Number(id)) || fresh++ >= 60) return;
  note([id]);
}

module.exports = { METHODS: Object.keys(CALLS), isBig, standIn, note, told, real, realSoon, inText, inPlace, inScript };
