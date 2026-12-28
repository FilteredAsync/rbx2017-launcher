'use strict';

// Checks how game servers are started (lib/hosting.js): the job ID, and what
// runs before the game's own scripts. A small stand-in answers for RCC and
// keeps what it is sent. Then a game's settings on /manage (chat, anti-cheat)
// and the old "player data" (Player:LoadNumber and so on) on a real server on
// a port of its own; both in folders of their own.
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

// Answers SOAP calls like RCC: only for a job it has opened.
function fakeRcc() {
  const jobs = new Set();
  const calls = [];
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
      if (opened) jobs.add(opened);
      if (!jobs.has(job)) { response.writeHead(500); response.end(`<faultstring>JobItem ${job} not found</faultstring>`); return; }
      response.end(/GetPlayers/.test(script) && !/start\(/.test(script) ? '<ns1:value>Ann&#xA;Ben</ns1:value>' : '<ns1:value>1</ns1:value>');
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, calls, close: () => server.close() })));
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
  rcc.close();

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

async function settings() {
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

(async () => {
  const roots = [makeRoot(), makeRoot()];
  try {
    await starting(roots[0]);
    await withServer(roots[1], async () => { await settings(); await playerData(); await foreignLetters(); await wait(1500); });
    await withServer(roots[1], async () => check('after a restart', (await player(2001, 5)).text, saved(13)));
  } finally {
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  }
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
