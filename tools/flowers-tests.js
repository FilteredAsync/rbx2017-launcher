'use strict';

// The Flowers Ban (Webserver/node/lib/flowers.js, marks.js): when it happens,
// what the game server is sent, and who counts as the same player.
//   node tools/flowers-tests.js
// What it looks like can only be seen in a game.

const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const NODE = path.join(__dirname, '..', 'Webserver', 'node');
const PORT = Number(process.env.TEST_PORT) || 18231;
const BASE = `http://127.0.0.1:${PORT}`;
const KEY = 'flowers-tests-key';
const SITE = 'flowers-tests-site-key-0123456789';
const JOB = 'f1'.repeat(16);
const JOIN_KEY = 'e2'.repeat(16);

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-flowers-'));
for (const dir of ['config', 'Webserver/node/data', 'Webserver/www/game', 'Server/content/places']) fs.mkdirSync(path.join(root, dir), { recursive: true });
const data = path.join(root, 'Webserver', 'node', 'data');
fs.writeFileSync(path.join(root, 'config', 'host-key.txt'), KEY);
fs.writeFileSync(path.join(root, 'config', 'site-key.txt'), SITE);
fs.writeFileSync(path.join(root, 'Server', 'content', 'places', '2001.rbxlx'), '<roblox version="4"></roblox>');
fs.writeFileSync(path.join(data, 'places.json'), JSON.stringify({ nextPlaceId: 3000, places: { 2001: { name: 'Open Game', file: 'places/2001.rbxlx', enabled: true, version: 1 } } }));
fs.writeFileSync(path.join(data, 'runner-status.json'), JSON.stringify({ updatedAt: new Date(Date.now() + 60000).toISOString(), servers: { [JOB]: { placeId: '2001', state: 'running', players: [] } } }));
process.env.RBX2017_ROOT = root;

// --- the parts by themselves, with a clock that can be moved ------------------------------------

const RealDate = Date;
let ahead = 0;
global.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [RealDate.now() + ahead])); }
  static now() { return RealDate.now() + ahead; }
};
const wait = (seconds) => { ahead += seconds * 1000; };
const DAY = 24 * 3600;

function byThemselves() {
  const accounts = require(path.join(NODE, 'lib', 'accounts'));
  const moderation = require(path.join(NODE, 'lib', 'moderation'));
  const flowers = require(path.join(NODE, 'lib', 'flowers'));
  const marks = require(path.join(NODE, 'lib', 'marks'));
  let from = 0;
  const make = (name) => Number(accounts.login(name, 'test-password', `10.9.0.${++from}`, 'signup').account.userId);
  const give = (id) => moderation.act(id, { action: 'ban', flowers: true, days: 3, reason: 'Exploiting' }, 'Admin');
  const mine = (id) => moderation.user(id).sanctions[0];
  const phase = (id) => { const item = moderation.user(id).sanctions.find((entry) => entry.flowers); return item ? item.flowers.phase : null; };
  const reason = (id) => { const ban = moderation.activeBan(id); return ban && ban.reason; };
  const PC = { board: sha256('board 1'), windows: sha256('windows 1') };
  const HOME = '93.184.216.34';

  // In a game as it is given.
  const ann = make('InGameAnn');
  check('nothing for a player without a ban', flowers.poll([ann]).length, 0);
  check('given', [give(ann).error, mine(ann).until, mine(ann).flowers.phase, mine(ann).active], [undefined, null, 'waiting', true]);
  check('twice', give(ann).status, 409);
  check('the player can\'t tell', [moderation.activeBan(ann), moderation.joinBan(ann), moderation.state(ann)], [null, null, null]);
  flowers.said(ann, 'you can  not ban me\n lol');
  wait(15);
  const [shown, ...more] = flowers.poll([ann]);
  check('it starts at once', [more.length, shown.userId, shown.seconds, shown.freeze, /^This account is banned for good: Exploiting\. Appeal/.test(shown.reason)], [0, ann, flowers.SECONDS, flowers.FREEZE_AT, true]);
  check('for that player', [shown.source.includes('name = "InGameAnn"'), shown.source.includes('words = "you can not ban me lol"'), shown.source.includes('= CONFIG')], [true, true, false]);
  check('only once', flowers.poll([ann]).length, 0);
  check('no way back in', [moderation.activeBan(ann), Boolean(moderation.joinBan(ann)), moderation.kicks([ann]).length, phase(ann)], [null, true, 0, 'showing']);
  // Let in a moment ago: the game server has not said yet that they are there.
  const may = make('JustInMay');
  flowers.arrived(may);
  give(may);
  wait(14);
  check('at once for somebody who just came in', flowers.poll([may]).map((entry) => entry.userId), [may]);
  wait(120);
  check('then an ordinary ban', [reason(ann), moderation.kicks([ann]).length, moderation.state(ann).type, phase(ann)], ['Exploiting', 1, 'ban', 'over']);

  // Not in a game: after five minutes in games, however many.
  const bob = make('HomeBob');
  give(bob);
  wait(3 * 3600);
  let polls = 0;
  for (; polls < 100 && !flowers.poll([bob]).length; polls++) { wait(15); if (polls === 7) wait(DAY); }
  check('after five minutes of playing', polls, 300 / 15 + 1);
  const cat = make('NeverCat');
  give(cat);
  wait(6 * DAY);
  check('a week to come back', reason(cat), null);
  wait(1.1 * DAY);
  check('closed without it', [reason(cat), flowers.poll([cat]).length], ['Exploiting', 0]);
  const dan = make('LiftedDan');
  give(dan);
  moderation.act(dan, { action: 'unban' }, 'Admin');
  flowers.poll([dan]);
  wait(600);
  check('lifted before it happened', [phase(dan), flowers.poll([dan]).length, moderation.state(dan)], [null, 0, null]);
  check('a warning is not one', moderation.act(dan, { action: 'warn', flowers: true, reason: 'Spam' }, 'Admin').sanctions[0].flowers, undefined);

  // The same player again.
  const eve = make('ClosedEve');
  const brother = make('OlderBrother');
  flowers.seen(eve, { address: HOME, pc: PC });
  accounts.setLink(eve, 'discord', { id: '111', username: 'eve' });
  flowers.seen(brother, { address: HOME, pc: PC });
  flowers.poll([eve]);
  give(eve);
  check('an older account before it began', phase(brother), null);
  wait(15);
  check('it began', flowers.poll([eve]).length, 1);
  const flagged = (id) => moderation.user(id).flags.map((flag) => [flag.category, flag.text]);
  check('an older account on the same PC is a question', [phase(brother), flagged(brother)], [null, [['evading', 'Same PC as ClosedEve, whose account was closed.']]]);
  flowers.seen(brother, { address: '8.8.8.8' });
  check('asked once', flagged(brother).length, 1);
  wait(200);
  const again = make('EveAgain');
  flowers.seen(again, { pc: PC });
  check('a new account on the same PC', [phase(again), mine(again).by, mine(again).flowers.evading.text], ['waiting', 'Automatic', 'Same PC as ClosedEve, whose account was closed.']);
  const windows = make('NewWindows');
  flowers.seen(windows, { pc: { board: sha256('another'), windows: PC.windows } });
  check('only the same Windows', [phase(windows), flagged(windows).length], [null, 1]);
  const neighbour = make('SameHouse');
  flowers.seen(neighbour, { address: `::ffff:${HOME}` });
  check('only the same address', [phase(neighbour), flagged(neighbour)], [null, [['evading', 'Same internet address as ClosedEve, whose account was closed.']]]);
  const stranger = make('SomebodyElse');
  flowers.seen(stranger, { address: '8.8.4.4', pc: { board: sha256('board 2'), windows: sha256('windows 2') } });
  check('somebody else', [phase(stranger), flagged(stranger)], [null, []]);
  flowers.seen(stranger, { address: '10.0.0.1', pc: { board: '', windows: 'not a hash' } });
  check('nothing known', [phase(stranger), flagged(stranger)], [null, []]);
  flowers.linked(stranger, 'discord', '111');
  check('the same Discord account', [phase(stranger), mine(stranger).flowers.evading.how], ['waiting', 'discord']);
  check('guests', [flowers.guestProblem({ address: HOME }), flowers.guestProblem({ pc: PC }), flowers.guestProblem({ address: '8.8.8.1' })].map(Boolean), [true, true, false]);

  // An admin, and lifting.
  const boss = make('BossAdmin');
  accounts.setAdmin('BossAdmin', true);
  flowers.seen(boss, { address: HOME, pc: PC });
  check('never an admin', [phase(boss), flagged(boss), give(boss).status], [null, [], 409]);
  moderation.act(eve, { action: 'unban' }, 'Admin');
  check('lifting one lifts what came from it', [phase(eve), phase(again), phase(stranger)], [null, null, null]);
  const later = make('AfterLifting');
  flowers.seen(later, { address: HOME, pc: PC });
  check('and nobody else gets one', [phase(later), flagged(later)], [null, []]);

  // A deleted account stays known; an address is forgotten.
  const fay = make('DeletedFay');
  flowers.seen(fay, { address: '93.184.216.99', pc: { board: sha256('board 3') } });
  flowers.poll([fay]);
  give(fay);
  flowers.poll([fay]);
  wait(200);
  accounts.remove('DeletedFay');
  const back = make('FayAgain');
  flowers.seen(back, { pc: { board: sha256('board 3') } });
  check('a deleted account\'s player', phase(back), 'waiting');
  wait(31 * DAY);
  const moved = make('NewTenant');
  flowers.seen(moved, { address: '93.184.216.99' });
  check('an address a month later', flagged(moved), []);

  // What is kept.
  check('IPv6: the home, not the PC', marks.from({ address: '2001:4860:4860:12::1' }), marks.from({ address: '2001:4860:4860:0012:aaaa:bbbb:cccc:dddd' }));
  check('IPv6: another home', marks.from({ address: '2001:4860:4860:13::1' })[0] === marks.from({ address: '2001:4860:4860:12::1' })[0], false);
  check('not our own addresses', marks.from({ address: '127.0.0.1' }), []);
}

// --- the whole server ---------------------------------------------------------------------------

async function call(method, route, { as, body, key, ip } = {}) {
  const headers = {};
  if (as) headers.Authorization = `Bearer ${as}`;
  if (key) headers['X-Host-Key'] = KEY;
  if (ip) Object.assign(headers, { 'X-Rbx-Site-Key': SITE, 'X-Rbx-Client-Ip': ip });
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(BASE + route, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const bytes = Buffer.from(await response.arrayBuffer());
  let answer = bytes;
  try { answer = JSON.parse(bytes.toString('utf8')); } catch (error) { /* a sound */ }
  return { status: response.status, data: answer, type: response.headers.get('content-type') };
}

async function overHttp() {
  const server = spawn(process.execPath, [path.join(NODE, 'server.js')], {
    env: Object.assign({}, process.env, { LEGACY_WEB_PORT: String(PORT), LEGACY_WEB_HTTPS_PORT: '0', LEGACY_WEB_HOSTS: '127.0.0.1' }), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let output = '';
  for (const stream of [server.stdout, server.stderr]) stream.on('data', (chunk) => { output += chunk; });
  try {
    for (let i = 0; ; i++) {
      try { await fetch(`${BASE}/api/launcher/games`); break; } catch (error) { if (i > 80) throw new Error(`the server did not start:\n${output}`); await new Promise((r) => setTimeout(r, 100)); }
    }
    const PC = { board: sha256('http board'), windows: sha256('http windows') };
    const sign = async (name) => (await call('POST', '/api/launcher/login', { body: { name, password: 'test-password', mode: 'signup' } })).data;
    await call('POST', '/api/games/register', { key: true, body: { address: '127.0.0.1:53640', placeId: '2001', jobId: JOB, joinKey: JOIN_KEY, name: 'Open Game' } });
    const join = (as, ip) => call('POST', '/api/launcher/join', { as, ip, body: Object.assign({ placeId: '2001' }, as ? {} : { guest: true }) });
    const start = async (as, pc) => { const given = await join(as); return given.status === 200 ? call('POST', '/api/launcher/guard', { body: { ticket: given.data.ticket, state: 'start', platform: 'win32', files: { 'RobloxPlayerBeta.exe': 'x' }, pc } }) : given; };
    const poll = async (...userIds) => (await call('POST', `/game/anticheat?key=${JOIN_KEY}`, { body: { events: [], players: userIds, systems: {} } })).data;

    const eve = await sign('HttpEve');
    const id = Number(eve.account.userId);
    check('joins', (await start(eve.token, PC)).status, 200);
    const gave = await call('POST', `/api/manage/moderation/users/${id}`, { key: true, body: { action: 'ban', flowers: true, reason: 'Exploiting' } });
    check('given on Manage', [gave.status, gave.data.sanctions[0].flowers.phase, gave.data.sanctions[0].flowers.marks], [200, 'waiting', undefined]);
    check('still joins', (await join(eve.token)).status, 200);
    const sees = await call('GET', '/api/launcher/me', { as: eve.token });
    check('is not told', JSON.stringify(sees.data).includes('lowers'), false);
    const all = await call('GET', '/api/manage/moderation', { key: true });
    const [listed] = all.data.sanctions.filter((item) => item.userId === id);
    check('the overview', [listed.active, listed.flowers.phase, JSON.stringify(all.data).includes('"marks"')], [true, 'waiting', false]);
    const sound = await call('GET', '/asset/?whistle=1');
    check('the whistle', [sound.status, sound.type, sound.data.subarray(0, 4).toString('latin1'), sound.data.length > 100000], [200, 'audio/wav', 'RIFF', true]);
    check('a game server is told nothing yet', await poll(id), { kick: [] });
    const undo = await call('POST', `/api/manage/moderation/users/${id}`, { key: true, body: { action: 'unban' } });
    check('lifted', [undo.status, undo.data.sanctions[0].active], [200, false]);
    // In the game as it is given: from Manage to the game server and out of the game.
    await call('POST', `/game/chat?key=${JOIN_KEY}`, { body: { userId: id, text: 'you will never catch me' } });
    await call('POST', `/api/manage/moderation/users/${id}`, { key: true, body: { action: 'ban', flowers: true, reason: 'Exploiting' } });
    await call('POST', `/game/chat?key=${JOIN_KEY}`, { body: { userId: id, text: 'you will never catch me' } });
    const told = await poll(id);
    check('it begins', [told.kick, told.show.length, String(told.show[0].userId), told.show[0].source.includes('you will never catch me')], [[], 1, String(id), true]);
    check('once', await poll(id), { kick: [] });
    const refused = await join(eve.token);
    check('and there is no way back', [refused.status, refused.data.banned], [403, true]);
    check('nor as a guest', [(await start(null, PC)).status, (await start(null, { board: sha256('other') })).status], [403, 200]);
    const again = await sign('HttpEveAgain');
    await start(again.token, PC);
    const second = await call('GET', `/api/manage/moderation/users/${again.account.userId}`, { key: true });
    check('another account on that PC', [second.data.sanctions[0].flowers.phase, second.data.sanctions[0].flowers.evading.how], ['waiting', 'pc']);
    const stored = fs.existsSync(path.join(data, 'marks.json')) ? fs.readFileSync(path.join(data, 'marks.json'), 'utf8') : '';
    check('kept as codes only', [stored.includes(PC.board), stored.includes('127.0.0.1')], [false, false]);
  } finally {
    server.kill();
    await new Promise((resolve) => { server.once('exit', resolve); setTimeout(resolve, 3000); });
  }
}

(async () => {
  try {
    byThemselves();
    global.Date = RealDate;
    await overHttp();
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${error.stack}`);
  }
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
