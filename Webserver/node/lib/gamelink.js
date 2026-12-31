'use strict';

// What servers of one game share: MessagingService, MemoryStoreService and
// Players:BanAsync of SpecialService (specialservice/servers.lua).
//
// Scripts can't reach this web server. The start script of a game server
// (hosting.js) puts a BindableFunction "RadonLink" into ServerStorage of a game
// that has SpecialService, which posts here with the server's own key:
//   POST /game/link/<what>?key=<joinKey>   JSON -> JSON, { error } when it can't
// The key says which game it is (games.byJoinKey); nothing a script sends does.
// A game is a universe: its place and its subplaces.
//
//   publish  { topic, data }                      to all servers of the game
//   poll     { since, topics: [...] }             -> { now, messages: [{ topic, data, sent }] }
//            since: the "now" of the last answer, or -1 at first
//   memory   { kind: "map" | "queue", name, op, ... }   see OPS below
//   ban      { userIds, seconds (-1: for good), reason, note }
//   unban    { userIds }
//   bans     { userId }                           -> { bans: [...] }, newest first
//
// Messages and memory are kept in memory, up to the limits below: they are for
// what is going on now, and gone when this web server restarts. Bans are saved
// in data/game-bans.json; a banned player is turned away at /game/join-check.

const path = require('path');
const core = require('./core');
const places = require('./places');

const LIMITS = {
  requests: 900, // a minute, one game server, without its questions for messages
  published: 600, // a minute, one game
  message: 1024, // letters
  messages: 500, // kept, one game
  item: 32 * 1024, // letters of one thing in memory
  bytes: 8 * 1024 * 1024, // one game's memory
  items: 20000,
  all: 256 * 1024 * 1024, // every game's together
  name: 128, // letters of a name or key
  seconds: 3888000, // 45 days
  bans: 5000, // one game
};
const KEEP_MS = 60 * 1000; // a message
class Refused extends Error {}
const refuse = (text) => { throw new Refused(text); };

// --- one game's things -----------------------------------------------------------------------

const universes = new Map(); // id -> { messages, last, stores, bytes, items, counts }
let total = 0;
function of(universe) {
  let found = universes.get(universe);
  if (!found) {
    // (last: goes on from the time, so it is higher than before a restart.)
    found = { messages: [], last: Date.now(), stores: new Map(), bytes: 0, items: 0, published: [] };
    universes.set(universe, found);
  }
  return found;
}

const name = (value, what) => {
  const text = String(value === undefined || value === null ? '' : value);
  if (text === '' || text.length > LIMITS.name) refuse(`${what} has to be 1 to ${LIMITS.name} letters long.`);
  return text;
};
const count = (value, most, usual) => { const n = Math.floor(Number(value)); return Number.isFinite(n) && n >= 1 ? Math.min(n, most) : usual; };

// At most "most" in a minute: list holds when the last ones were.
function often(list, most) {
  const now = Date.now();
  while (list.length > 0 && list[0] < now - 60000) list.shift();
  if (list.length >= most) return true;
  list.push(now);
  return false;
}

// --- messages --------------------------------------------------------------------------------

function publish(game, body) {
  const topic = name(body.topic, 'The topic');
  const data = String(body.data === undefined ? 'null' : body.data);
  if (data.length > LIMITS.message) refuse(`The message is too long: ${LIMITS.message} letters is the most.`);
  if (often(game.published, LIMITS.published)) refuse('Too many messages in a minute.');
  game.last += 1;
  game.messages.push({ id: game.last, topic, data, sent: Date.now() });
  if (game.messages.length > LIMITS.messages) game.messages.splice(0, game.messages.length - LIMITS.messages);
  return { ok: true };
}

function poll(game, body) {
  const now = Date.now();
  while (game.messages.length > 0 && game.messages[0].sent < now - KEEP_MS) game.messages.shift();
  const topics = new Set(Array.isArray(body.topics) ? body.topics.slice(0, 200).map(String) : []);
  const since = Number(body.since);
  // The first question only says where to go on from.
  if (body.since === undefined || !Number.isFinite(since) || since < 0) return { now: game.last, messages: [] };
  return { now: game.last, messages: game.messages.filter((one) => one.id > since && topics.has(one.topic)).map(({ topic, data, sent }) => ({ topic, data, sent: sent / 1000 })) };
}

// --- memory ----------------------------------------------------------------------------------

function storeOf(game, body) {
  const kind = body.kind === 'queue' ? 'queue' : 'map';
  const key = `${kind} ${name(body.name, 'The name')}`;
  let store = game.stores.get(key);
  if (!store) {
    if (game.stores.size >= 1000) sweep(game);
    if (game.stores.size >= 1000) refuse('The game has too many maps and queues.');
    store = { items: new Map(), sorted: null, next: 1 };
    game.stores.set(key, store);
  }
  return store;
}

function forget(game, store, key) {
  const item = store.items.get(key);
  if (!item) return;
  store.items.delete(key);
  store.sorted = null;
  game.bytes -= item.size;
  game.items -= 1;
  total -= item.size;
}
function find(game, store, key) {
  const item = store.items.get(key);
  if (item && item.until <= Date.now()) { forget(game, store, key); return null; }
  return item || null;
}
// Takes away what has run out, and stores with nothing in them.
function sweep(game) {
  for (const [key, store] of game.stores) {
    for (const id of [...store.items.keys()]) find(game, store, id);
    if (store.items.size === 0) game.stores.delete(key);
  }
}
function keep(game, store, key, value, seconds, more) {
  if (typeof value !== 'string') refuse('There is no value to keep.');
  if (value.length > LIMITS.item) refuse(`The value is too big: ${LIMITS.item / 1024} KB is the most.`);
  const time = Number(seconds);
  if (!(time > 0) || time > LIMITS.seconds) refuse(`The time has to be between 1 and ${LIMITS.seconds} seconds.`);
  const size = value.length + String(key).length + 100;
  forget(game, store, key);
  if (game.bytes + size > LIMITS.bytes || game.items >= LIMITS.items || total + size > LIMITS.all) sweep(game);
  if (game.bytes + size > LIMITS.bytes || game.items >= LIMITS.items || total + size > LIMITS.all) refuse('The game\'s memory is full.');
  store.next += 1;
  store.items.set(key, Object.assign({ key, value, size, until: Date.now() + time * 1000, version: store.next }, more));
  store.sorted = null;
  game.bytes += size;
  game.items += 1;
  total += size;
  return store.items.get(key);
}

// Sort keys: numbers before texts before none, then by key.
const rank = (sort) => (typeof sort === 'number' ? 0 : typeof sort === 'string' ? 1 : 2);
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const compare = (a, b) => rank(a.sort) - rank(b.sort) || order(a.sort === undefined ? 0 : a.sort, b.sort === undefined ? 0 : b.sort) || order(a.key, b.key);
const sortKey = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : typeof value === 'string' ? value.slice(0, LIMITS.name) : undefined);
const seen = (item) => ({ key: item.key, value: item.value, sort: item.sort, version: item.version });

const OPS = {
  // --- maps: { key, value (JSON), seconds, sort, version } ---
  // version: only when it is still that one (0: when there is none yet).
  set(game, store, body) {
    const key = name(body.key, 'The key');
    const before = find(game, store, key);
    if (body.version !== undefined && (before ? before.version : 0) !== body.version) return { changed: true };
    keep(game, store, key, body.value, body.seconds, { sort: sortKey(body.sort) });
    return { added: !before };
  },
  get(game, store, body) {
    const item = find(game, store, name(body.key, 'The key'));
    return item ? seen(item) : { version: 0 };
  },
  remove(game, store, body) { forget(game, store, name(body.key, 'The key')); return { ok: true }; },
  // { count, down, above: { key, sort }, below: { key, sort } } -> { items }
  range(game, store, body) {
    for (const key of [...store.items.keys()]) find(game, store, key);
    if (!store.sorted) store.sorted = [...store.items.values()].sort(compare);
    // A bound without a sort key is one of items without, as in Roblox.
    const bound = (value) => (value && typeof value === 'object' ? { key: value.key === undefined ? undefined : String(value.key), sort: sortKey(value.sort) } : null);
    const beside = (item, edge) => (edge.key === undefined ? rank(item.sort) - rank(edge.sort) || order(item.sort, edge.sort) : compare(item, edge));
    const above = bound(body.above);
    const below = bound(body.below);
    let list = store.sorted.filter((item) => (!above || beside(item, above) > 0) && (!below || beside(item, below) < 0));
    if (body.down === true) list = list.reverse();
    return { items: list.slice(0, count(body.count, 200, 100)).map(seen) };
  },
  size(game, store, body) {
    const now = Date.now();
    for (const key of [...store.items.keys()]) find(game, store, key);
    return { size: body.free === true ? [...store.items.values()].filter((item) => !(item.hidden > now)).length : store.items.size };
  },
  clear(game, store) { for (const key of [...store.items.keys()]) forget(game, store, key); return { ok: true }; },
  // --- queues: higher priority first, then the oldest ---
  add(game, store, body) {
    const id = store.next + 1;
    keep(game, store, id, body.value, body.seconds, { priority: Number(body.priority) || 0 });
    return { ok: true };
  },
  // Those read are hidden from others for "hide" seconds, until they are removed.
  read(game, store, body) {
    const now = Date.now();
    for (const key of [...store.items.keys()]) find(game, store, key);
    const most = count(body.count, 100, 1);
    const free = [...store.items.values()].filter((item) => !(item.hidden > now)).sort((a, b) => b.priority - a.priority || a.key - b.key).slice(0, most);
    if (free.length === 0 || (body.all === true && free.length < most)) return { items: [] };
    const until = now + Math.max(1, Math.min(LIMITS.seconds, Number(body.hide) || 30)) * 1000;
    for (const item of free) item.hidden = until;
    return { items: free.map((item) => item.value), id: free.map((item) => item.key).join(',') };
  },
  done(game, store, body) {
    for (const id of String(body.id || '').split(',').slice(0, 100)) forget(game, store, Number(id));
    return { ok: true };
  },
};

function memory(game, body) {
  const op = Object.prototype.hasOwnProperty.call(OPS, String(body.op)) ? OPS[body.op] : null;
  if (!op) refuse('There is no such call.');
  return op(game, storeOf(game, body), body);
}

// --- bans ------------------------------------------------------------------------------------

const BANS = core.rootPath('Webserver', 'node', 'data', 'game-bans.json');
let bans = null; // universe -> { userId: [{ at, until (null: for good), reason, note, by, lifted }] }
const allBans = () => { if (bans === null) bans = core.readJsonFile(BANS) || {}; return bans; };
function saveBans() {
  if (!core.writeFileAtomic(BANS, `${JSON.stringify(allBans(), null, 1)}\n`)) refuse('The ban could not be saved.');
}
const users = (list) => (Array.isArray(list) ? list : []).map(Number).filter((id) => Number.isSafeInteger(id) && id !== 0).slice(0, 50);
const active = (entry) => Boolean(entry) && !entry.lifted && (entry.until === null || entry.until > Date.now());

// A game's ban of a player now, or null.
function banOf(placeId, userId) {
  const list = (allBans()[places.universeOf(placeId)] || {})[String(userId)];
  return list && active(list[0]) ? list[0] : null;
}
// What the player reads.
function banText(entry) {
  const reason = entry.reason ? ` ${entry.reason}` : '';
  if (entry.until === null) return `You are banned from this game.${reason}`;
  const minutes = Math.max(1, Math.ceil((entry.until - Date.now()) / 60000));
  const left = minutes >= 2880 ? `${Math.ceil(minutes / 1440)} days` : minutes >= 120 ? `${Math.ceil(minutes / 60)} hours` : minutes === 1 ? '1 minute' : `${minutes} minutes`;
  return `You are banned from this game for another ${left}.${reason}`;
}

function ban(universe, body) {
  const all = allBans();
  all[universe] = all[universe] || {};
  const seconds = Number(body.seconds);
  if (!(seconds > 0) && seconds !== -1) refuse('Duration has to be a number of seconds, or -1 for good.');
  const clean = require('./moderation').clean;
  const entry = { at: Date.now(), until: seconds === -1 ? null : Date.now() + Math.min(seconds, 1e10) * 1000, reason: clean(String(body.reason || '').slice(0, 400)), note: String(body.note || '').slice(0, 1000) };
  const ids = users(body.userIds);
  if (ids.length === 0) refuse('UserIds has to be a list of user IDs.');
  for (const id of ids) {
    if (!all[universe][id] && Object.keys(all[universe]).length >= LIMITS.bans) refuse('The game has too many bans.');
    all[universe][id] = [Object.assign({}, entry), ...(all[universe][id] || [])].slice(0, 10);
  }
  saveBans();
  return { text: banText(entry) };
}
function unban(universe, body) {
  const list = allBans()[universe] || {};
  for (const id of users(body.userIds)) if (list[id] && active(list[id][0])) list[id][0].lifted = Date.now();
  saveBans();
  return { ok: true };
}
const history = (universe, body) => ({ bans: ((allBans()[universe] || {})[String(Number(body.userId))] || []).map((entry) => ({
  ban: !entry.lifted, at: entry.at / 1000, seconds: entry.until === null ? -1 : Math.round((entry.until - entry.at) / 1000), reason: entry.reason, note: entry.note, active: active(entry),
})) });

// --- the call --------------------------------------------------------------------------------

const BODY_LIMIT = 256 * 1024;
const requests = new Map(); // key -> when its last requests were

// key: the game server's; game: what games.byJoinKey gave. -> the answer.
function handle(game, what, body) {
  const universe = String(places.universeOf(game.placeId));
  if (what !== 'poll') {
    if (!requests.has(game.id)) requests.set(game.id, []);
    if (often(requests.get(game.id), LIMITS.requests)) return { error: 'Too many requests in a minute.' };
  }
  try {
    switch (what) {
      case 'publish': return publish(of(universe), body);
      case 'poll': return poll(of(universe), body);
      case 'memory': return memory(of(universe), body);
      case 'ban': return ban(universe, body);
      case 'unban': return unban(universe, body);
      case 'bans': return history(universe, body);
      default: return { error: 'There is no such call.' };
    }
  } catch (error) {
    if (error instanceof Refused) return { error: error.message };
    throw error;
  }
}

setInterval(() => {
  for (const [id, list] of requests) if (list.length === 0 || list[list.length - 1] < Date.now() - 60000) requests.delete(id);
  for (const [id, game] of universes) {
    sweep(game);
    if (game.stores.size === 0 && (game.messages.length === 0 || game.messages[game.messages.length - 1].sent < Date.now() - 3600000)) universes.delete(id);
  }
}, 5 * 60 * 1000).unref();

// --- the start script's part (hosting.js) ----------------------------------------------------

function linkCall(domain, joinKey) {
  if (domain === null || !joinKey) return '';
  return [
    'pcall(function()',
    '  if not game:GetService("ReplicatedStorage"):FindFirstChild("SpecialService") then return end',
    `  local url = ${JSON.stringify(`http://${domain}/game/link/%s?key=${joinKey}`)}`,
    '  local link = Instance.new("BindableFunction")',
    '  link.Name = "RadonLink"',
    '  link.Archivable = false',
    '  link.OnInvoke = function(what, body)',
    '    if type(what) ~= "string" or not what:match("^%l+$") or type(body) ~= "string" then return nil end',
    '    local ok, answer = pcall(function() return game:HttpPostAsync(string.format(url, what), body, "application/json") end)',
    '    return ok and answer or nil',
    '  end',
    '  link.Parent = game:GetService("ServerStorage")',
    'end)',
  ].join('\r\n');
}

module.exports = { handle, banOf, banText, linkCall, BODY_LIMIT, LIMITS, FILE: path.normalize(BANS) };
