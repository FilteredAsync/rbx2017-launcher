'use strict';

// Checks what the servers of one game share (Webserver/node/lib/gamelink.js):
// messages, maps, queues, bans and their limits, then the key, the join check
// and a restart on a real server on a port of its own, both in folders of
// their own. The Lua side (specialservice/servers.lua) needs a real RCC.
//   node tools/gamelink-tests.js

const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const NODE = path.join(__dirname, '..', 'Webserver', 'node');
const PORT = Number(process.env.TEST_PORT) || 18449;
const HOST_KEY = 'gamelink-tests-key';

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Two games: 2001 with its subplace 2002, and 2003.
function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-gamelink-'));
  for (const dir of ['config', 'Webserver/node/data', 'Webserver/node/logs', 'Webserver/www/game', 'Server/content/places']) fs.mkdirSync(path.join(root, dir), { recursive: true });
  const at = '2026-12-01T00:00:00.000Z';
  const place = (id, fields) => Object.assign({ name: `Game ${id}`, file: `places/${id}.rbxlx`, enabled: true, version: 1, createdAt: at, updatedAt: at }, fields);
  fs.writeFileSync(path.join(root, 'config', 'host-key.txt'), HOST_KEY);
  fs.writeFileSync(path.join(root, 'Webserver', 'node', 'data', 'places.json'), JSON.stringify({ nextPlaceId: 3000, places: { 2001: place(2001), 2002: place(2002, { parentId: '2001' }), 2003: place(2003) } }));
  return root;
}

// The time these tests go on by, without waiting for it.
const realNow = Date.now;
let ahead = 0;
const later = (seconds) => { ahead += seconds * 1000; };

// --- the module --------------------------------------------------------------------------------

function units() {
  Date.now = () => realNow() + ahead;
  const link = require(path.join(NODE, 'lib', 'gamelink.js'));
  const { LIMITS } = link;
  let servers = 0;
  const server = (placeId) => ({ id: `server${++servers}`, placeId: String(placeId) });
  const [a, b, sub, other] = [server(2001), server(2001), server(2002), server(2003)];
  const ask = (game, what, body = {}) => link.handle(game, what, body);

  // Messages.
  const topics = ['News', 'constructor'];
  const start = ask(b, 'poll', { since: -1, topics }).now;
  check('an old message is not for a new listener', [ask(a, 'publish', { topic: 'News', data: '1' }), ask(b, 'poll', { since: -1, topics }).messages, ask(b, 'poll', { topics }).messages], [{ ok: true }, [], []]);
  ask(a, 'publish', { topic: 'Other', data: '2' });
  ask(sub, 'publish', { topic: 'constructor', data: '{"A":3}' });
  ask(other, 'publish', { topic: 'News', data: '"another game"' });
  const got = ask(b, 'poll', { since: start, topics });
  check('messages of its topics, from subplaces too', got.messages.map((message) => [message.topic, message.data, Math.abs(message.sent - Date.now() / 1000) < 5]), [['News', '1', true], ['constructor', '{"A":3}', true]]);
  check('each once', [ask(b, 'poll', { since: got.now, topics }).messages, ask(sub, 'poll', { since: start, topics }).messages.length], [[], 2]);
  check('another game sees nothing of it', ask(other, 'poll', { since: start, topics }).messages.map((message) => message.data), ['"another game"']);
  check('odd questions', [ask(b, 'poll', { since: 'x', topics }).messages, ask(b, 'poll', { since: start }).messages, ask(b, 'poll', { since: start, topics: 'News' }).messages], [[], [], []]);
  later(61);
  check('gone after a minute', ask(b, 'poll', { since: start, topics }).messages, []);

  // Maps. (Values are JSON for the Lua side, any text here.)
  const map = (game, op, body = {}, name = 'M') => ask(game, 'memory', Object.assign({ kind: 'map', name, op }, body));
  const set = (key, value, more = {}) => map(a, 'set', Object.assign({ key, value: String(value), seconds: 60 }, more));
  check('a map', [set('k', 1), set('k', 2), map(b, 'get', { key: 'k' }).value, map(sub, 'get', { key: 'k' }).value, map(a, 'get', { key: 'none' })], [{ added: true }, { added: false }, '2', '2', { version: 0 }]);
  check('one per game and name', [map(other, 'get', { key: 'k' }), map(a, 'get', { key: 'k' }, 'M2')], [{ version: 0 }, { version: 0 }]);
  const { version } = map(a, 'get', { key: 'k' });
  check('two change it at once', [set('k', 'first', { version }), set('k', 'second', { version }), map(a, 'get', { key: 'k' }).value], [{ added: false }, { changed: true }, 'first']);
  check('two make it at once', [set('new', 'first', { version: 0 }), set('new', 'second', { version: 0 }), map(a, 'get', { key: 'new' }).value], [{ added: true }, { changed: true }, 'first']);
  check('removed', [map(b, 'remove', { key: 'new' }), map(a, 'get', { key: 'new' }), set('new', 'again', { version: 0 })], [{ ok: true }, { version: 0 }, { added: true }]);
  set('__proto__', 'p');
  check('any key', map(a, 'get', { key: '__proto__' }).value, 'p');
  map(a, 'clear');
  check('cleared', [map(a, 'size').size, map(a, 'range').items], [0, []]);

  for (const [key, sort] of [['c', 3], ['a', 1], ['b2', 2], ['b1', 2], ['text', 'abc'], ['none', undefined], ['last', undefined]]) set(key, key, { sort });
  const range = (body) => map(b, 'range', Object.assign({ count: 100 }, body)).items.map((item) => item.key).join(' ');
  check('in order', [range(), range({ down: true })], ['a b1 b2 c text last none', 'none last text c b2 b1 a']);
  check('count', [range({ count: 2 }), range({ count: 2, down: true }), range({ count: 0 }), map(b, 'range', { count: 1 }).items[0].sort], ['a b1', 'none last', 'a b1 b2 c text last none', 1]);
  check('above and below a sort key', [range({ above: { sort: 2 } }), range({ below: { sort: 2 } }), range({ above: { sort: 1 }, below: { sort: 3 } }), range({ above: { sort: 1 }, below: { sort: 3 }, down: true })], ['c text last none', 'a', 'b1 b2', 'b2 b1']);
  check('above and below a key', [range({ above: { key: 'b1', sort: 2 } }), range({ below: { key: 'b2', sort: 2 } }), range({ above: { key: 'last' } })], ['b2 c text last none', 'a b1', 'none']);
  set('short', 's', { seconds: 5, sort: 0 });
  check('there', [range({ count: 1 }), map(a, 'size').size], ['short', 8]);
  later(6);
  check('and over', [map(a, 'get', { key: 'short' }), range({ count: 1 }), map(a, 'size').size, set('short', 'x', { version: 0, seconds: 1 })], [{ version: 0 }, 'a', 7, { added: true }]);

  // Queues.
  const queue = (game, op, body = {}) => ask(game, 'memory', Object.assign({ kind: 'queue', name: 'Q', op }, body));
  for (const [value, priority] of [['a'], ['b'], ['vip', 5], ['c']]) queue(a, 'add', { value, priority, seconds: 60 });
  const first = queue(a, 'read', { count: 2, hide: 10 });
  check('priority, then the oldest', first.items, ['vip', 'a']);
  check('hidden from others', [queue(b, 'size').size, queue(b, 'size', { free: true }).size, queue(b, 'read', { count: 5, all: true }).items], [4, 2, []]);
  check('all of them', queue(b, 'read', { count: 2, all: true, hide: 100 }).items, ['b', 'c']);
  check('nothing left', queue(b, 'read', { count: 1 }), { items: [] });
  queue(a, 'done', { id: first.id.split(',')[0] });
  later(11);
  check('not done: again', [queue(b, 'read', { count: 5, hide: 10 }).items, queue(b, 'size').size], [['a'], 3]);
  later(60);
  check('over', queue(b, 'size').size, 0);
  check('a queue is no map', map(a, 'get', { key: 'a' }, 'Q'), { version: 0 });

  // Limits.
  const long = 'x'.repeat(LIMITS.name + 1);
  const wrong = (answer) => (answer && typeof answer.error === 'string' && answer.error !== '' ? 'error' : answer);
  const errors = (list) => check('refused', list.map(wrong), list.map(() => 'error'));
  errors([ask(a, 'publish', { topic: '', data: '1' }), ask(a, 'publish', { topic: long, data: '1' }), ask(a, 'publish', { topic: 'T', data: 'x'.repeat(LIMITS.message + 1) }),
    map(a, 'set', { key: 'k', value: 'x'.repeat(LIMITS.item + 1), seconds: 60 }), map(a, 'set', { key: 'k', seconds: 60 }), map(a, 'set', { key: 'k', value: 1, seconds: 60 }), map(a, 'set', { key: long, value: '1', seconds: 60 }),
    map(a, 'set', { key: 'k', value: '1' }), map(a, 'set', { key: 'k', value: '1', seconds: 0 }), map(a, 'set', { key: 'k', value: '1', seconds: LIMITS.seconds + 1 }), map(a, 'get', { key: 'k' }, long), map(a, 'get', { key: 'k' }, ''),
    map(a, 'toString'), map(a, '__proto__'), map(a, undefined), ask(a, 'nothing'), ask(a, 'constructor')]);
  check('the most is not too much', [ask(a, 'publish', { topic: 'T', data: 'x'.repeat(LIMITS.message) }), map(a, 'set', { key: 'k', value: 'x'.repeat(LIMITS.item), seconds: LIMITS.seconds })], [{ ok: true }, { added: true }]);

  // (New servers of the same game, for their requests a minute.)
  const fill = (game, value, seconds) => {
    let key = 0;
    for (let from = null; ; key++) {
      if (key % 800 === 0) from = server(game);
      if (map(from, 'set', { key: `f${key}`, value, seconds }, 'Full').error) return key;
    }
  };
  const room = fill(2003, 'x'.repeat(LIMITS.item), 100);
  check('memory is full at its limit', [room, wrong(map(server(2003), 'set', { key: 'one more', value: 'x'.repeat(LIMITS.item), seconds: 5 })), map(server(2003), 'get', { key: 'f0' }, 'Full').value.length], [Math.floor(LIMITS.bytes / (LIMITS.item + 102.6)), 'error', LIMITS.item]);
  check('not that of another game', map(server(2001), 'set', { key: 'k2', value: 'x'.repeat(LIMITS.item), seconds: 5 }), { added: true });
  check('changing one thing still works', map(server(2003), 'set', { key: 'f0', value: 'small', seconds: 100 }, 'Full'), { added: false });
  later(101);
  check('room again when they are over', map(server(2003), 'set', { key: 'k', value: 'x'.repeat(LIMITS.item), seconds: 5 }), { added: true });
  check('too many small things', fill(2003, '1', 100), LIMITS.items - 1);
  later(101);

  const busy = server(2001);
  let done = 0;
  while (!map(busy, 'get', { key: 'k' }).error) done++;
  check('requests a minute', [done, map(server(2001), 'get', { key: 'none' }), ask(busy, 'poll', { since: -1 }).messages], [LIMITS.requests, { version: 0 }, []]);
  later(61);
  check('and again after it', map(busy, 'get', { key: 'none' }), { version: 0 });
  done = 0;
  while (!ask(busy, 'publish', { topic: 'T', data: '1' }).error) done++;
  check('messages a minute, of the whole game', [done, wrong(ask(server(2002), 'publish', { topic: 'T', data: '1' })), ask(server(2003), 'publish', { topic: 'T', data: '1' })], [LIMITS.published, 'error', { ok: true }]);
  later(61);

  // Bans.
  const history = (game, userId) => ask(game, 'bans', { userId }).bans;
  check('nobody is banned', [link.banOf(2001, 5), history(a, 5)], [null, []]);
  check('banned', [ask(a, 'ban', { userIds: [5, 6], seconds: 7200, reason: 'Speeding.', note: 'secret' }).text, link.banText(link.banOf('2001', '5')).includes('secret')], ['You are banned from this game for another 2 hours. Speeding.', false]);
  check('in all places of the game, and only there', [Boolean(link.banOf(2002, 6)), link.banOf(2003, 6), link.banOf(2001, 7)], [true, null, null]);
  check('history', [history(sub, 5), history(other, 5)].map((list) => list.map((entry) => [entry.ban, entry.seconds, entry.reason, entry.note, entry.active])), [[[true, 7200, 'Speeding.', 'secret', true]], []]);
  ask(b, 'unban', { userIds: [5, 999] });
  check('lifted', [link.banOf(2001, 5), Boolean(link.banOf(2001, 6)), history(a, 5).map((entry) => [entry.ban, entry.active]), history(a, 999)], [null, true, [[false, false]], []]);
  later(7201);
  check('over', [link.banOf(2001, 6), history(a, 6).map((entry) => [entry.ban, entry.active])], [null, [[true, false]]]);
  check('for good', [ask(a, 'ban', { userIds: [6], seconds: -1 }).text, history(a, 6).map((entry) => entry.seconds)], ['You are banned from this game.', [-1, 7200]]);
  later(400 * 86400);
  check('that is long', Boolean(link.banOf(2001, 6)), true);
  errors([ask(a, 'ban', { userIds: [], seconds: 5 }), ask(a, 'ban', { seconds: 5 }), ask(a, 'ban', { userIds: ['__proto__'], seconds: 5 }), ask(a, 'ban', { userIds: [5] }), ask(a, 'ban', { userIds: [5], seconds: 0 }), ask(a, 'ban', { userIds: [5], seconds: -2 })]);
  const words = [ask(a, 'ban', { userIds: [8], seconds: 30 }), ask(a, 'ban', { userIds: [8], seconds: 600 }), ask(a, 'ban', { userIds: [8], seconds: 86400 * 3 })];
  check('how long', words.map((answer) => answer.text), ['1 minute', '10 minutes', '3 days'].map((text) => `You are banned from this game for another ${text}.`));
  check('nothing else is shown to players', /[<>]|undefined|null/.test(words.map((answer) => answer.text).join()), false);

  // The start script's part.
  const lua = link.linkCall('localhost.', 'ab'.repeat(16));
  check('the start script', [link.linkCall(null, 'ab'.repeat(16)), link.linkCall('localhost.', null), lua.includes(`http://localhost./game/link/%s?key=${'ab'.repeat(16)}`), /[^\x00-\x7f]/.test(lua)], ['', '', true, false]);
  Date.now = realNow;
}

// --- HTTP --------------------------------------------------------------------------------------

function call(method, route, { headers = {}, json } = {}) {
  const bytes = json === undefined ? Buffer.alloc(0) : Buffer.from(typeof json === 'string' ? json : JSON.stringify(json));
  return new Promise((resolve, reject) => {
    const request = http.request(`http://127.0.0.1:${PORT}${route}`, { method, headers: Object.assign({ 'Content-Type': 'application/json', 'Content-Length': bytes.length }, headers) }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let data = null;
        try { data = JSON.parse(text); } catch (error) { /* not JSON */ }
        resolve({ status: response.statusCode, text, data });
      });
    });
    request.on('error', reject);
    request.end(bytes);
  });
}

async function withServer(root, run) {
  const running = spawn(process.execPath, [path.join(NODE, 'server.js')], {
    env: Object.assign({}, process.env, { RBX2017_ROOT: root, LEGACY_WEB_PORT: String(PORT), LEGACY_WEB_HTTPS_PORT: '0', LEGACY_WEB_HOSTS: '127.0.0.1' }), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let output = '';
  for (const stream of [running.stdout, running.stderr]) stream.on('data', (chunk) => { output += chunk; });
  try {
    for (let i = 0; ; i++) {
      try { await call('GET', '/api/launcher/games'); break; } catch (error) { if (i > 80) throw new Error(`the server did not start:\n${output}`); await wait(100); }
    }
    return await run();
  } finally {
    running.kill();
    await new Promise((resolve) => running.once('exit', resolve));
  }
}

const [KEY, SUB_KEY, OTHER_KEY] = ['a1', 'b2', 'c3'].map((part) => part.repeat(16));
const LOBBY = 'a1'.repeat(8);
const link = (key, what, body, options = {}) => call(options.method || 'POST', `/game/link/${what}${key === null ? '' : `?key=${key}`}`, Object.assign({ json: body }, options));
async function register() {
  for (const [jobId, placeId, joinKey] of [[LOBBY, 2001, KEY], ['b2'.repeat(8), 2002, SUB_KEY], ['c3'.repeat(8), 2003, OTHER_KEY]]) {
    await call('POST', '/api/games/register', { headers: { 'X-Host-Key': HOST_KEY }, json: { address: '127.0.0.1:53640', placeId, jobId, name: 'x', maxPlayers: 12, joinKey } });
  }
}
async function joining(player) {
  const join = await call('POST', '/api/launcher/join', { headers: { Authorization: `Bearer ${player.token}` }, json: { gameId: LOBBY } });
  return call('GET', `/Game/PlaceLauncher.ashx?gameId=${LOBBY}&ticket=${join.data.ticket}`);
}
const joinCheck = async (userId, key = KEY) => (await call('GET', `/game/join-check?key=${key}&userId=${userId}`)).text;

let ann = null;
let since = null;

async function overHttp() {
  await register();
  const body = { since: -1, topics: ['News'] };
  check('the key', [(await link(KEY, 'poll', body)).status, (await link(null, 'poll', body)).status, (await link('', 'poll', body)).status, (await link('d4'.repeat(16), 'poll', body)).status, (await link(KEY.slice(1), 'poll', body)).status, (await link(HOST_KEY, 'poll', body)).status], [200, 403, 403, 403, 403, 403]);
  check('not through a launcher', (await link(KEY, 'poll', body, { headers: { 'X-Launcher-Proxy': '1' } })).status, 403);
  check('POST only', (await link(KEY, 'poll', undefined, { method: 'GET' })).status, 405);
  check('a refusal is said', [(await link(KEY, 'nothing', {})).data, (await link(KEY, 'memory', 'no JSON')).data].map((answer) => typeof answer.error), ['string', 'string']);

  since = (await link(SUB_KEY, 'poll', body)).data.now;
  await link(KEY, 'publish', { topic: 'News', data: '"hello"', placeId: 2003, universe: '2003' });
  const read = async (key) => (await link(key, 'poll', { since, topics: ['News'] })).data.messages.map((message) => message.data);
  check('from one server to another', [await read(SUB_KEY), await read(OTHER_KEY)], [['"hello"'], []]);
  await link(KEY, 'memory', { kind: 'map', name: 'M', op: 'set', key: 'k', value: '1', seconds: 60 });
  const get = async (key) => (await link(key, 'memory', { kind: 'map', name: 'M', op: 'get', key: 'k', placeId: 2001 })).data;
  check('and memory', [(await get(SUB_KEY)).value, await get(OTHER_KEY)], ['1', { version: 0 }]);

  const got = await call('POST', '/api/launcher/login', { json: { name: 'AnnLink', password: 'test-password', mode: 'signup' } });
  ann = { token: got.data.token, userId: got.data.account.userId };
  await joining(ann);
  check('a player comes in', await joinCheck(ann.userId), 'ok');
  await link(SUB_KEY, 'ban', { userIds: [ann.userId], seconds: -1, reason: 'Cheating.' });
  check('and not when the game banned them', [await joinCheck(ann.userId), (await joinCheck(ann.userId, OTHER_KEY)).startsWith('why')], ['why You are banned from this game. Cheating.', false]);
  const log = fs.readFileSync(path.join(NODE, 'logs', 'access.log'), 'utf8').slice(-20000);
  check('no key in the log', [log.includes('/game/link/poll?key='), log.includes(KEY)], [true, false]);
}

async function afterRestart() {
  await register();
  await joining(ann);
  check('a ban stays after a restart', await joinCheck(ann.userId), 'why You are banned from this game. Cheating.');
  await link(KEY, 'publish', { topic: 'News', data: '"after"' });
  check('messages go on after a restart', (await link(SUB_KEY, 'poll', { since, topics: ['News'] })).data.messages.map((message) => message.data), ['"after"']);
  await link(KEY, 'unban', { userIds: [ann.userId] });
  check('let in again', await joinCheck(ann.userId), 'ok');
}

(async () => {
  const roots = [makeRoot(), makeRoot()];
  process.env.RBX2017_ROOT = roots[0];
  try {
    units();
    await withServer(roots[1], overHttp);
    await withServer(roots[1], afterRestart);
  } finally {
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  }
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
