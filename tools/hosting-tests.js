'use strict';

// Checks how game servers are started (lib/hosting.js): the job ID, and what
// runs before the game's own scripts; the copy of RCCService.exe for Wine
// (lib/rccpatch.js) and which empty servers stop (lib/emptyservers.js). A small stand-in answers for RCC and
// keeps what it is sent. Then a game's settings on /manage (chat, anti-cheat),
// the old "player data" (Player:LoadNumber and so on) and joins of a player whose
// old connection is still open, on a real server on a port of its own; both in
// folders of their own.
//   node tools/hosting-tests.js

const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const NODE = path.join(__dirname, '..', 'Webserver', 'node');
const PORT = Number(process.env.TEST_PORT) || 18425;
const BASE = `http://127.0.0.1:${PORT}`;
const KEY = 'hosting-tests-key';

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-hosting-'));
  for (const dir of ['config', 'Webserver/node/data', 'Webserver/www/game', 'Server/content/places']) fs.mkdirSync(path.join(root, dir), { recursive: true });
  const at = '2026-12-01T00:00:00.000Z';
  const place = (id, fields) => Object.assign({ name: `Game ${id}`, file: `places/${id}.rbxlx`, enabled: true, version: 1, createdAt: at, updatedAt: at }, fields);
  fs.writeFileSync(path.join(root, 'config', 'host-key.txt'), KEY);
  fs.writeFileSync(path.join(root, 'Server', 'gameserver.lua'), 'function start(placeId, port) end\ngame:SetServerSaveUrl(dataUrl .. "/ide/publish/UploadFromCloudEdit")\n');
  fs.writeFileSync(path.join(root, 'Webserver', 'node', 'data', 'places.json'), JSON.stringify({ nextPlaceId: 3000, places: {
    2001: place(2001), 2002: place(2002, { chatStyle: 'Loud' }),
  } }));
  return root;
}

// --- starting a game server ---------------------------------------------------------------------

// Answers SOAP calls like RCC: only for a job it has opened. here: the user IDs in
// its game, who go STAY ms after their connection was closed; takenOut: who was
// asked for, by job. silent: it hangs.
const STAY = 700;
function fakeRcc(...open) {
  const jobs = new Set(open);
  const calls = [];
  const rcc = { calls, here: new Set(), takenOut: [], silent: false };
  const unescape = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const opened = (/<ns1:job><ns1:id>([^<]*)</.exec(text) || [])[1];
      const job = opened || (/<ns1:jobID>([^<]*)</.exec(text) || [])[1];
      const script = unescape((/<ns1:script>([^<]*)<\/ns1:script>/.exec(text) || [])[1] || '');
      calls.push({ job, opened: Boolean(opened), script });
      if (rcc.silent) return;
      if (opened) jobs.add(opened);
      if (!jobs.has(job)) { response.writeHead(500); response.end(`<faultstring>JobItem ${job} not found</faultstring>`); return; }
      if (/:CloseConnection\(\)/.test(script)) {
        const userId = Number(/\.userId == (-?\d+) then n = n \+ 1/.exec(script)[1]);
        rcc.takenOut.push([job, userId]);
        const { here } = rcc;
        if (here.has(userId)) setTimeout(() => here.delete(userId), STAY);
        response.end(`<ns1:value>${rcc.here.has(userId) ? 1 : 0}</ns1:value>`);
        return;
      }
      response.end(/GetPlayers/.test(script) && !/start\(/.test(script) ? '<ns1:value>Ann&#xA;Ben</ns1:value>' : '<ns1:value>1</ns1:value>');
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(Object.assign(rcc, { port: server.address().port, close: () => { server.close(); server.closeAllConnections(); } }))));
}

async function starting(root) {
  process.env.RBX2017_ROOT = root;
  const hosting = require(path.join(NODE, 'lib', 'hosting.js'));
  const quiet = () => {};
  const rcc = await fakeRcc();
  const start = async (jobId, cloudEdit = null, reservedId = null) => {
    rcc.calls.length = 0;
    await hosting.startGameJob(jobId, '2001', 53640, 'localhost.', 10, quiet, rcc.port, 'place.rbxlx', cloudEdit, 12, 'ab'.repeat(16), reservedId);
    for (let i = 0; rcc.calls.length < 2 && i < 50; i++) await wait(20);
    return rcc.calls[1].script;
  };

  const script = await start('0123456789abcdef');
  check('one job, by its own name', rcc.calls.map((call) => [call.job, call.opened]), [['0123456789abcdef', true], ['0123456789abcdef', false]]);
  check('who is in that job', await hosting.rccPlayers(rcc.port, '0123456789abcdef'), ['Ann', 'Ben']);
  check('a server of start-server.ps1', [await hosting.rccPlayers(rcc.port), rcc.calls[rcc.calls.length - 1].job], [null, 'GameServer']);

  // Before start() enables the game's scripts: after it, the receipt answer
  // would replace the game's own, and player data would be saved before a
  // game's own PlayerRemoving writes to it.
  const order = ['.ProcessReceipt = function', 'math.randomseed(', ':SetLoadDataUrl(', 'start(2001, 53640', '__2017Dressed'].map((text) => script.indexOf(text));
  check('all there, in order', [order.every((at) => at > 0), [...order].sort((a, b) => a - b)], [true, order]);
  check('open until a script handles it', /ProcessReceipt = function\(receipt\)[\s\S]*?return Enum\.ProductPurchaseDecision\.(\w+)/.exec(script)[1], 'NotProcessedYet');
  // On the thread the game's scripts run on (see randomCall).
  const seed = (text) => Number((/wait\(\) math\.randomseed\((\d+)\)\r\n/.exec(text) || [])[1]);
  const seeds = [seed(script), seed(await start('0123456789abcdef'))];
  check('random numbers of its own', [seeds.every((value) => value >= 1 && value < 2 ** 31), seeds[0] !== seeds[1]], [true, true]);

  // A minute for the start (else RCC may drop its own chat script), then 10 s.
  const limits = [/start\((.*?)\)\r\n/.exec(script)[1].split(', ')[6], script.indexOf('SetTimeout(10)') > script.indexOf('start(2001')];
  check('time for a slow start', limits, ['60', true]);

  // What the 64-bit Android app sends wrongly, taken back once the place is in.
  const sizes = script.indexOf('if o:IsA("GuiObject") and o.SizeFromContents then o.SizeFromContents = false end');
  check('GUI sizes, without FilteringEnabled', [sizes > script.indexOf('start(2001'), script.slice(0, sizes).split('if workspace.FilteringEnabled then return end').length], [true, 2]);

  // A game asks for this at the top of its scripts.
  const reserved = await start('0123456789abcdef', null, 'r0123456789ab');
  const vip = reserved.indexOf('game:SetVIPServerId("r0123456789ab") game:SetVIPServerOwnerId(0)');
  check('a reserved server says so first', [vip > 0 && vip < reserved.indexOf('start(2001, 53640'), script.includes('SetVIPServer')], [true, false]);

  const team = await start('fedcba9876543210', { saveUrl: 'http://localhost./save' });
  check('Team Create runs no game scripts', [team.includes('ProcessReceipt'), team.includes('randomseed'), team.includes('SizeFromContents'), team.includes('start(2001')], [false, false, false, true]);

  // Downloaded files are not kept in memory beside what RCC made of them.
  const cache = script.indexOf('"ContentProvider"):SetCacheSize(8)');
  check('a small content cache, before the place loads', cache > 0 && cache < script.indexOf('start(2001'), true);

  // --- a player's old connection ---
  const takeOut = async (userId, limit = 3000, job = '0123456789abcdef') => { const from = Date.now(); const took = await hosting.takeOutPlayer(rcc.port, job, userId, limit); return [took !== null, Date.now() - from]; };
  const nobody = await takeOut(5);
  check('not in the game', [nobody[0], nobody[1] < 500, rcc.takenOut.length], [false, true, 1]);
  rcc.here = new Set([5, 6]);
  const gone = await takeOut(5);
  check('taken out, and waited for', [gone[0], gone[1] >= STAY - 20, gone[1] < 2500, [...rcc.here]], [true, true, true, [6]]);
  const lua = rcc.calls[rcc.calls.length - 1].script;
  check('that connection only', [/r:GetPlayer\(\)\.userId == 5 then r:CloseConnection\(\)/.test(lua), /:Kick\(/.test(lua)], [true, false]);
  // Run by a busy RCC after the answer went out, it would hit the player's new window.
  const latest = Number(/^if os\.time\(\) >= (\d+) then return 0 end/.exec(lua)[1]) * 1000;
  check('nothing once it is too late', [latest <= Date.now() + 3000, latest > Date.now() - 3000], [true, true]);
  rcc.here = new Set([5]);
  const limited = await takeOut(5, 300);
  check('no longer than the limit', [limited[0], limited[1] >= 250, limited[1] < STAY], [true, true, true]);
  check('no such job', (await takeOut(5, 3000, 'ffffffffffffffff'))[0], false);
  rcc.silent = true;
  const hung = await takeOut(5, 600);
  check('no answer', [hung[0], hung[1] >= 550, hung[1] < 1500], [false, true, true]);
  rcc.close();
  const closed = await takeOut(5);
  check('not running', [closed[0], closed[1] < 2900], [false, true]);

  // Told by the game server itself, and only one on this PC.
  const games = require(path.join(NODE, 'lib', 'games.js'));
  const listed = (given, remote) => games.register({ address: '127.0.0.1:53640', placeId: 2001, jobId: 'c1'.repeat(8), name: 'x', rcc: given }, remote).game.rcc;
  const at = { port: 64989, jobId: 'c1'.repeat(8) };
  check('where its RCC is', [listed(at, '127.0.0.1'), listed(at, '::ffff:127.0.0.1'), listed(at, '::1')], [at, at, at]);
  check('not from another PC', [listed(at, '10.0.0.5'), listed(at, '::ffff:100.64.0.7'), listed(at, '')], [null, null, null]);
  check('nor nonsense', [undefined, 'x', { port: 0, jobId: at.jobId }, { port: 70000, jobId: at.jobId }, { port: 'x', jobId: at.jobId }, { port: 64989 }, { port: 64989, jobId: 'x<y>' }].map((given) => listed(given, '127.0.0.1')), Array(7).fill(null));
  listed(at, '127.0.0.1');
  check('never listed', [games.list(), games.listAll()].map((list) => [list.length, /rcc|64989/.test(JSON.stringify(list))]), [[1, false], [1, false]]);

  // Somebody on their way keeps an empty server alive: from the ticket on, not
  // for ever, and only the server they chose last.
  const lobby = 'c1'.repeat(8);
  const other = 'd2'.repeat(8);
  games.expect(lobby, 5);
  games.allowJoin(lobby, 6);
  games.allowJoin(other, 7);
  games.expect(other, 8);
  const joinKey = 'ab'.repeat(16);
  games.register({ address: '127.0.0.1:53640', placeId: 2001, jobId: lobby, name: 'x', joinKey }, '127.0.0.1');
  const expected = () => [lobby, other, 'e3'.repeat(8)].map(games.expected);
  check('players on their way', expected(), [2, 2, 0]);
  games.allowJoin(lobby, 5);
  games.allowJoin(lobby, 8);
  check('one server each', expected(), [3, 1, 0]);
  games.checkJoin(joinKey, 5);
  games.checkJoin(joinKey, 6);
  check('arrived', expected(), [1, 1, 0]);
  check('it stays while somebody comes', [games.closeUnlessExpected(lobby), games.get(lobby) !== null], [1, true]);
  const now = Date.now;
  Date.now = () => now() + 4.9 * 60 * 1000;
  const slow = expected();
  Date.now = () => now() + 5.1 * 60 * 1000;
  check('a slow PC, and one that never comes', [slow, expected()], [[1, 1, 0], [0, 0, 0]]);
  Date.now = now;
  games.register({ address: '127.0.0.1:53640', placeId: 2001, jobId: lobby, name: 'x', joinKey }, '127.0.0.1');
  check('else it is off the list at once', [games.closeUnlessExpected(lobby), games.get(lobby)], [0, null]);

  // Saves of a game nobody plays are read from its file again, never lost.
  const datastore = require(path.join(NODE, 'lib', 'datastore.js'));
  const later = Date.now() + 60 * 60 * 1000;
  const file = path.join(datastore.DATA_DIR, 'datastore-2002.json');
  const store = (key, value) => datastore.handle(value === undefined ? 'getv2' : 'set', { placeId: '2002', type: 'standard', scope: 'global', key: 's', target: key },
    value === undefined ? { 'qkeys[0].scope': 'global', 'qkeys[0].target': key, 'qkeys[0].key': 's' } : { value });
  const got = (key) => (store(key).data[0] || {}).Value;
  store('a', '1');
  datastore.dropUnused(later);
  check('not written yet: it stays', [got('a'), fs.existsSync(file)], ['1', false]);
  datastore.flushAll();
  datastore.dropUnused();
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"1"', '"2"'));
  check('in use: it stays', got('a'), '1');
  datastore.dropUnused(later);
  check('unused: read again', got('a'), '2');
  fs.rmSync(file);
  fs.mkdirSync(path.join(file, 'x'), { recursive: true }); // it can't be written
  store('a', '3');
  datastore.flushAll();
  datastore.dropUnused(later);
  check('not saved: it stays', got('a'), '3');
  fs.rmSync(file, { recursive: true });

  // --- a game's settings ---
  const places = require(path.join(NODE, 'lib', 'places.js'));
  const style = (id) => places.get(id).chatStyle;
  check('chat, unless set', [style(2001), style(2002)], ['ClassicAndBubble', 'ClassicAndBubble']);
  check('chat, set', ['Classic', 'Bubble', 'ClassicAndBubble'].map((chatStyle) => { places.update(2001, { chatStyle }); return style(2001); }), ['Classic', 'Bubble', 'ClassicAndBubble']);
  places.update(2001, { chatStyle: 'Classic' });
  places.update(2001, { chatStyle: 'Bubble"' });
  places.update(2001, { name: 'Renamed' });
  check('chat, kept', [style(2001), places.chatStyleOf(places.load().places[2001]), places.chatStyleOf(null)], ['Classic', 'Classic', 'ClassicAndBubble']);
}

// --- RCC itself --------------------------------------------------------------------------------

// A made-up program: two sections that do not start on a page, one without
// data, a debug entry and a key.
function madeUpExe(key = 'BgIAAA' + 'k'.repeat(194), last = 7) {
  const data = Buffer.alloc(0x400 + 0x600 + 0x200);
  const pe = 0x80;
  data.write('MZ', 0, 'latin1');
  data.writeUInt32LE(pe, 0x3c);
  data.write('PE\0\0', pe, 'latin1');
  data.writeUInt16LE(3, pe + 6);
  data.writeUInt16LE(0xe0, pe + 20);
  const optional = pe + 24;
  data.writeUInt32LE(0x1000, optional + 32);
  data.writeUInt32LE(0x200, optional + 36);
  data.writeUInt32LE(0x400, optional + 60);
  data.writeUInt32LE(0x1234, optional + 64);
  data.writeUInt32LE(0x2010, optional + 144); // the debug entry, in the second section
  data.writeUInt32LE(28, optional + 148);
  [['.text', 0x1000, 0x600, 0x400], ['.rdata', 0x2000, 0x200, 0xa00], ['.bss', 0x3000, 0, 0]].forEach(([name, rva, size, from], i) => {
    const at = optional + 0xe0 + i * 40;
    data.write(name, at, 'latin1');
    data.writeUInt32LE(rva, at + 12);
    data.writeUInt32LE(size, at + 16);
    data.writeUInt32LE(from, at + 20);
  });
  data.write(key, 0x500, 'latin1');
  data.writeUInt32LE(0xa80, 0xa00 + 0x10 + 24); // where its data is in the file
  data[data.length - 1] = last;
  return data;
}

async function rccItself(root) {
  const rccpatch = require(path.join(NODE, 'lib', 'rccpatch.js'));
  const plain = madeUpExe();
  const made = rccpatch.align(plain);
  const table = 0x80 + 24 + 0xe0;
  const section = (i) => [made.readUInt32LE(table + i * 40 + 16), made.readUInt32LE(table + i * 40 + 20)];
  check('every section on a page of its own', [section(0), section(1), section(2), made.length], [[0x1000, 0x1000], [0x1000, 0x2000], [0, 0], 0x3000]);
  check('the same bytes in them', [made.subarray(0x1000, 0x1600).equals(plain.subarray(0x400, 0xa00)), made.subarray(0x2000, 0x2028).equals(plain.subarray(0xa00, 0xa28)), made[0x21ff], made.subarray(0x1600, 0x2000).every((byte) => byte === 0)], [true, true, 7, true]);
  check('what the header says of it', [made.readUInt32LE(0x80 + 24 + 36), made.readUInt32LE(0x80 + 24 + 60), made.readUInt32LE(0x80 + 24 + 64), made.readUInt32LE(0x2010 + 24)], [0x1000, 0x1000, 0, 0x2080]);
  const known = rccpatch.fingerprint(plain);
  check('known with a key of the server\'s own', [rccpatch.fingerprint(madeUpExe('BgIAAA' + 'z'.repeat(194))) === known, rccpatch.fingerprint(madeUpExe(undefined, 8)) === known], [true, false]);

  const exe = path.join(root, 'Server', 'RCCService.exe');
  fs.writeFileSync(exe, plain);
  const files = () => fs.readdirSync(path.join(root, 'Server')).filter((name) => /exe/i.test(name));
  check('another program is left alone', [rccpatch.sharedExe(exe), files()], [exe, ['RCCService.exe']]);
  fs.writeFileSync(exe, madeUpExe('BgIAAA' + 'y'.repeat(194)));
  fs.utimesSync(exe, 1, 1);
  const copy = rccpatch.sharedExe(exe, null, known);
  check('a copy beside it', [path.dirname(copy), files().length, fs.readFileSync(copy).length, fs.readFileSync(copy).includes('y'.repeat(194))], [path.dirname(exe), 2, 0x3000, true]);
  fs.writeFileSync(exe, plain); // an update
  check('made again for a new one', [rccpatch.sharedExe(exe, null, known), fs.readFileSync(copy).equals(made), fs.readFileSync(exe).equals(plain)], [copy, true, true]);
  check('pointed at a domain: only the program whose names it knows', rccpatch.sharedExe(exe, 'rbx2017.com', known), exe);
  check('and back', rccpatch.sharedExe(exe, null, known), copy);
  rccpatch.dropShared(exe);
  check('not after it failed to start', rccpatch.sharedExe(exe, null, known), exe);
  // The names the service needs for that stand in two places.
  const script = fs.readFileSync(path.join(__dirname, 'linux/setup-linux-server.sh'), 'utf8').match(/^SITE_NAMES="([^"]+)"/m)[1].split(/\s+/);
  check('the setup script lists every name', require('../Webserver/node/lib/hosting').SITE_NAMES.map((name) => `${name}.rbx2017.com`).sort(), script.sort());
  check('no program there', rccpatch.sharedExe(path.join(root, 'none.exe')), path.join(root, 'none.exe'));

  // One that is killed (out of memory) has a signal and no exit code.
  const { rccReady, howEnded } = require(path.join(NODE, 'lib', 'hosting.js'));
  const nobodyThere = 18424;
  const end = async (run) => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
    const from = Date.now();
    const ready = rccReady(child, nobodyThere);
    await wait(100);
    run(child);
    return [await ready, howEnded(child), Date.now() - from < 5000];
  };
  check('killed while it starts: noticed at once', await end((child) => child.kill('SIGKILL')), [false, 'killed by SIGKILL', true]);
}

// --- empty servers -------------------------------------------------------------------------------

function emptyServers() {
  const { next, longestEmpty, memoryShort } = require(path.join(NODE, 'lib', 'emptyservers.js'));
  const MIN = 60 * 1000;
  const slot = (name, idle, more = {}) => Object.assign({ name, state: 'running', failures: 0, reserved: false, idleFor: () => idle }, more);
  const config = { idleStopMinutes: 5, keepFreeMB: 1500 };
  const kept = (one) => one.name === 'kept';
  const pick = (slots, freeMB = 8000, own = {}) => { const found = next(slots, { kept, config: Object.assign({}, config, own), freeMB }); return found && found.slot.name; };
  const slots = [slot('played', 0), slot('kept', 90 * MIN), slot('short', 1.5 * MIN), slot('long', 3 * MIN)];
  check('five minutes', [pick(slots), pick([...slots, slot('old', 5.1 * MIN)])], [null, 'old']);
  check('never', pick([slot('old', 500 * MIN)], 100, { idleStopMinutes: 0 }), null);
  check('memory is short: the longest empty one', [pick(slots, 1400), pick(slots.slice(0, 2), 100), pick([slot('new', 0.9 * MIN)], 100), pick(slots, 1400, { keepFreeMB: 0 })], ['long', null, null, null]);
  check('reserved ones have their own time', [pick([slot('r', 1.9 * MIN, { reserved: true })], 100), pick([slot('r', 2.1 * MIN, { reserved: true })])], [null, 'r']);
  check('does not start', [pick([slot('bad', 0, { state: 'error', failures: 3 })]), pick([slot('bad', 0, { state: 'error', failures: 2 })])], ['bad', null]);
  check('room for another game', [longestEmpty(slots, kept).name, longestEmpty([slot('just left', 5000), slots[0], slots[1]], kept)], ['long', null]);
  // What the avatar painter takes comes back by itself: no server stops for it.
  const painterprocess = require(path.join(NODE, 'lib', 'painterprocess.js'));
  const [real, free] = [painterprocess.memoryMB, os.freemem];
  os.freemem = () => 1300 * 1048576;
  painterprocess.memoryMB = () => 250;
  check('memory with the painter at work', memoryShort(config), false);
  painterprocess.memoryMB = () => 0;
  check('and without it', memoryShort(config), true);
  painterprocess.memoryMB = real;
  os.freemem = free;
  check('short of memory', [memoryShort(config, 1499), memoryShort(config, 1500), memoryShort({ keepFreeMB: 0 }, 1)], [true, false, false]);
}

// --- the server ---------------------------------------------------------------------------------

async function call(method, route, { headers = {}, json, body } = {}) {
  const response = await fetch(BASE + route, { method, headers: Object.assign(json ? { 'Content-Type': 'application/json' } : {}, headers), body: json ? JSON.stringify(json) : body });
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch (error) { /* not JSON */ }
  return { status: response.status, text, data };
}

async function withServer(root, run) {
  const running = spawn(process.execPath, [path.join(NODE, 'server.js')], {
    env: Object.assign({}, process.env, { RBX2017_ROOT: root, LEGACY_WEB_PORT: String(PORT), LEGACY_WEB_HTTPS_PORT: '0', LEGACY_WEB_HOSTS: '127.0.0.1' }), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [running.stdout, running.stderr]) stream.on('data', (chunk) => { output += chunk; });
  try {
    for (let i = 0; ; i++) {
      try { await fetch(`${BASE}/api/launcher/games`); break; } catch (error) { if (i > 80) throw new Error(`the server did not start:\n${output}`); await wait(100); }
    }
    await run();
  } finally {
    running.kill();
    await new Promise((resolve) => running.once('exit', resolve));
  }
}

// A launcher's join, step by step, while the runner would like to stop the server.
async function onTheWay() {
  const host = { 'X-Host-Key': KEY };
  const [jobId, joinKey] = ['b7'.repeat(8), 'cd'.repeat(16)];
  await call('POST', '/api/games/register', { headers: host, json: { address: '127.0.0.1:53640', placeId: 2001, jobId, name: 'x', joinKey } });
  const mayStop = async () => { const answer = await call('POST', `/api/games/${jobId}/close`, { headers: host, json: { unlessExpected: true } }); return [answer.status, answer.data.expected]; };
  const joined = await call('POST', '/api/launcher/join', { json: { placeId: 2001, guest: true } });
  check('a ticket', [joined.status, joined.data.game && joined.data.game.id], [200, jobId]);
  check('with a ticket it stays', await mayStop(), [200, 1]);
  const launched = await call('GET', `/game/placelauncher.ashx?gameId=${jobId}&ticket=${joined.data.ticket}&connect=direct`);
  check('let in', [launched.data.status, await mayStop()], [2, [200, 1]]);
  const arrived = await call('GET', `/game/join-check?key=${joinKey}&userId=${joined.data.userId}`);
  check('arrived: it may stop, and is off the list', [arrived.text, await mayStop(), (await call('POST', '/api/launcher/join', { json: { gameId: jobId, guest: true } })).status], ['ok', [200, 0], 404]);
}

async function settings() {
  const flags = JSON.parse((await call('GET', '/Setting/QuietGet/RCCServiceRCCService/')).text);
  check('memory settings of RCC', ['DFIntMinSoundStreamSizeBytes', 'FIntContentProviderThreadPoolSize', 'DFIntContentProviderThreadPoolSize'].map((name) => flags[name]), [100000, 2, 2]);
  const save = async (json) => (await call('POST', '/api/places/2001', { headers: { 'X-Host-Key': KEY }, json })).data.place;
  check('chat, on /manage', (await save({ chatStyle: 'Classic' })).chatStyle, 'Classic');
  const cheat = (await save({ anticheat: { teleport: 'watch' } })).anticheat;
  check('teleports only reported', [cheat.teleport, cheat.speed, cheat.mode], ['watch', true, 'on']);
  check('nothing else changed', (await save({ description: 'x' })).chatStyle, 'Classic');
}

// "Player data": the engine keeps one text per player and place, and reads
// and writes it itself.
const EMPTY = '<Table></Table>';
const saved = (n) => `<Table>\r\n<Entry><Key type="string">Points</Key><Value type="double">${n}</Value></Entry>\r\n</Table>`;
const player = (placeId, userId, options) => call(options ? 'POST' : 'GET', `/persistence/player?placeId=${placeId}&userId=${userId}`, options);

async function playerData() {
  const read = async (...who) => (await player(...who)).text;
  check('a new player', [(await player(2001, 5)).status, await read(2001, 5)], [200, EMPTY]);
  check('saved', [(await player(2001, 5, { body: saved(12) })).status, await read(2001, 5)], [200, saved(12)]);
  check('theirs, in that game', [await read(2001, 6), await read(2002, 5)], [EMPTY, EMPTY]);
  // RCC packs bigger bodies.
  check('packed', [(await player(2001, 6, { body: zlib.gzipSync(saved(77)) })).status, await read(2001, 6)], [200, saved(77)]);
  check('written over', [(await player(2001, 5, { body: saved(13) })).status, await read(2001, 5)], [200, saved(13)]);
  const big = `<Table>${'x'.repeat(900 * 1024)}</Table>`;
  check('a big one', [(await player(2002, 6, { body: big })).status, await read(2002, 6) === big], [200, true]);
  check('nothing sent', [(await player(2001, 5, { body: '' })).status, await read(2001, 5)], [400, saved(13)]);
  check('too much', [(await player(2001, 5, { body: zlib.gzipSync('x'.repeat(2 * 1024 * 1024)) })).status, await read(2001, 5)], [400, saved(13)]);
  check('refused', [(await player('', 5)).status, (await player(2001, 'x')).status, (await player(2001, -5)).status], [400, 400, 400]);
  check('not from a player', [(await call('GET', '/persistence/player?placeId=2001&userId=5', { headers: { 'X-Launcher-Proxy': '1' } })).status,
    (await player(2001, 5, { body: saved(9999), headers: { 'X-Launcher-Proxy': '1' } })).status, await read(2001, 5)], [403, 403, saved(13)]);
  // A DataStore with a similar name is something else.
  await call('POST', '/persistence/set?placeId=2001&type=standard&scope=global&key=playerdata&target=5&valueLength=1', { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'value=1' });
  check('beside DataStores', await read(2001, 5), saved(13));
  const foreign = `<Table>${'\u041f\u0440\u0438\u0432\u0435\u0442 \u00e9 \u{1f600}'}</Table>`;
  await player(2002, 5, { body: foreign });
  check('foreign letters', await read(2002, 5), foreign);
}

// What a DataStore hands back is UTF-8: JSON:Decode refuses anything else.
async function foreignLetters() {
  const text = '"\u041f\u0440\u0438\u0432\u0435\u0442 \u00e9 \u{1f600}"';
  const form = { 'Content-Type': 'application/x-www-form-urlencoded' };
  const where = 'placeId=2001&type=standard&scope=global';
  await call('POST', `/persistence/set?${where}&key=board&target=1&valueLength=${Buffer.byteLength(text)}`, { headers: form, body: `value=${encodeURIComponent(text)}` });
  const answer = await call('POST', `/persistence/getv2?placeId=2001&type=standard&scope=global`, { headers: form, body: `qkeys[0].scope=global&qkeys[0].target=1&qkeys[0].key=board` });
  check('foreign letters in a DataStore', answer.data && answer.data.data[0].Value, text);
}

// --- joining while the old connection is still open ------------------------------------------------

const LOBBY = 'a1'.repeat(8); // place 2001
const ISLAND = 'a2'.repeat(8); // place 2002

// http.request: fetch may not name another Host.
function ask(route, { cookie, host, accept } = {}) {
  return new Promise((resolve, reject) => {
    const from = Date.now();
    http.get(BASE + route, { headers: Object.assign({}, cookie ? { Cookie: cookie } : {}, host ? { Host: host } : {}, accept ? { Accept: accept } : {}) }, (response) => {
      let text = '';
      response.on('data', (chunk) => { text += chunk; });
      response.on('end', () => resolve({ status: JSON.parse(text).status, text, ms: Date.now() - from, cookie: String(response.headers['set-cookie'] || '').split(';')[0] }));
    }).on('error', reject);
  });
}

async function register(rcc) {
  const add = (jobId, placeId, joinKey) => call('POST', '/api/games/register', { headers: { 'X-Host-Key': KEY }, json: { address: '127.0.0.1:53640', placeId, jobId, joinKey, name: 'x', maxPlayers: 12, rcc: { port: rcc.port, jobId } } });
  await add(LOBBY, 2001, 'd1'.repeat(16));
  await add(ISLAND, 2002, 'd2'.repeat(16));
}

async function oldConnections() {
  const rcc = await fakeRcc(LOBBY, ISLAND);
  await register(rcc);
  const signUp = async (name) => { const { data } = await call('POST', '/api/launcher/login', { json: { name, password: 'test-password', mode: 'signup' } }); return { token: data.token, userId: data.account.userId }; };
  const [ann, ben] = [await signUp('AnnHosting'), await signUp('BenHosting')];
  const ticket = async (player) => (await call('POST', '/api/launcher/join', { headers: player ? { Authorization: `Bearer ${player.token}` } : {}, json: Object.assign({ gameId: LOBBY }, player ? {} : { guest: true }) })).data.ticket;
  const enter = (text) => ask(`/Game/PlaceLauncher.ashx?gameId=${LOBBY}${text ? `&ticket=${text}` : ''}`);
  // -> [its answer, who was still in the game then, who RCC was asked for]
  const seen = async (joining) => { rcc.takenOut = []; const got = await joining(); return [got.status, [...rcc.here], [...new Set(rcc.takenOut.map(String))]]; };
  const asked = (jobId, player) => `${jobId},${player.userId}`;

  rcc.here = new Set([ann.userId, ben.userId]);
  const pass = await ticket(ann);
  check('not when the launcher asks: the window comes later', [rcc.takenOut.length, rcc.here.size], [0, 2]);
  let annIn = null;
  check('the old one goes first, nobody else', await seen(async () => { annIn = await enter(pass); return annIn; }), [2, [ben.userId], [asked(LOBBY, ann)]]);
  const alone = await enter(await ticket(ann));
  check('no wait without one', [alone.status, alone.ms < STAY + 200], [2, true]);
  rcc.here = new Set([ann.userId, ben.userId]);
  const all = [ann.userId, ben.userId];
  check('guests take nobody out', [await seen(async () => enter(await ticket(null))), await seen(() => enter(null)), await seen(() => enter('x'.repeat(32)))], Array(3).fill([2, all, []]));
  check('nor a typed ID', await seen(() => ask(`/Game/PlaceLauncher.ashx?gameId=${LOBBY}&id=${ann.userId}&user=AnnHosting`)), [2, all, []]);

  // Teleports: asked while the player is still in the game they leave.
  const arrive = (key, player) => call('GET', `/game/join-check?key=${key.repeat(16)}&userId=${player.userId}`);
  const teleport = (placeId, options) => ask(`/Game/PlaceLauncher.ashx?request=RequestGame&placeId=${placeId}&isTeleport=true`, options);
  const cookie = annIn.cookie;
  check('no game server said where they are', await seen(() => teleport(2001, { cookie })), [2, all, []]);
  await arrive('d1', ann);
  check('to the server they are in', await seen(() => teleport(2001, { cookie })), [2, all, []]);
  check('to another place', await seen(() => teleport(2002, { cookie })), [2, [ben.userId], [asked(ISLAND, ann)]]);
  rcc.here = new Set(all);
  await arrive('d1', ann);
  // Without the cookie the player is only guessed from the address: others may live there too.
  check('a guessed player', await seen(() => teleport(2002)), [2, all, []]);
  // Phones, and the PC client that uses the public name (lib/mobile.js).
  const host = 'assetgame.example.com';
  check('by the public name', [await seen(() => ask('/Game/PlaceLauncher.ashx?request=RequestGame&placeId=2001', { cookie, host }))], [[2, [ben.userId], [asked(LOBBY, ann)]]]);
  rcc.here = new Set(all);
  check('nor a link opened in a browser', await seen(() => ask('/Game/PlaceLauncher.ashx?request=RequestGame&placeId=2001', { cookie, host, accept: 'text/html,application/xhtml+xml,*/*;q=0.8' })), [2, all, []]);
  check('a guest by the public name', await seen(() => ask('/Game/PlaceLauncher.ashx?request=RequestGame&placeId=2001', { host })), [2, all, []]);

  const lists = await Promise.all(['/api/games', '/api/launcher/games', '/api/places', `/api/launcher/games/${LOBBY}`].map((route) => call('GET', route)));
  lists.push(await call('GET', '/api/places', { headers: { 'X-Host-Key': KEY } }), await call('GET', '/api/games', { headers: { 'X-Host-Key': KEY } }));
  check('on no list', lists.map((got) => got.text.includes('"rcc"') || got.text.includes(String(rcc.port))), lists.map(() => false));

  // A game server that hangs must not keep the player waiting for long.
  rcc.silent = true;
  const slow = await enter(await ticket(ann));
  check('RCC hangs', [slow.status, slow.ms >= 2900, slow.ms < 4500], [2, true, true]);
  rcc.close();
  const none = await enter(await ticket(ann));
  check('RCC is gone', [none.status, none.ms < 2900], [2, true]);
}

// "allowNamedJoins" (config/assets.json): anyone may type any name and ID.
async function typedNames() {
  const rcc = await fakeRcc(LOBBY, ISLAND);
  await register(rcc);
  rcc.here = new Set([5]);
  const got = await ask(`/Game/PlaceLauncher.ashx?gameId=${LOBBY}&id=5&user=Somebody`);
  check('typed names take nobody out', [got.status, /[?&]id=5&user=Somebody&/.test(JSON.parse(got.text).joinScriptUrl), rcc.takenOut.length, rcc.here.size], [2, true, 0, 1]);
  rcc.close();
}

(async () => {
  const roots = [makeRoot(), makeRoot()];
  try {
    await starting(roots[0]);
    await rccItself(roots[0]);
    emptyServers();
    await withServer(roots[1], async () => { await onTheWay(); await settings(); await playerData(); await foreignLetters(); await oldConnections(); await wait(1500); });
    fs.writeFileSync(path.join(roots[1], 'config', 'assets.json'), JSON.stringify({ allowNamedJoins: true }));
    await withServer(roots[1], async () => { check('after a restart', (await player(2001, 5)).text, saved(13)); await typedNames(); });
  } finally {
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  }
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
