'use strict';

// Tests of the Inbox on /manage: deciding about caught messages and reports
// (Webserver/node/lib/inbox.js, moderation.js, reports.js), undoing it, the
// chat around a caught message (chatlines.js), messages signed Radon
// (messages.js) and two people deciding at once. A folder of its own, and a
// real server on a port of its own for the rights and the calls.
//   node tools/inbox-tests.js

const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const NODE = path.join(__dirname, '..', 'Webserver', 'node');
const PORT = Number(process.env.TEST_PORT) || 18435;

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}

// A clock that can be moved ahead.
const RealDate = Date;
let ahead = 0;
global.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [RealDate.now() + ahead])); }
  static now() { return RealDate.now() + ahead; }
};
const wait = (ms) => { ahead += ms; };

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-inbox-'));
const data = (name) => path.join(root, 'Webserver', 'node', 'data', name);
for (const dir of ['config', 'cache', 'Webserver/node/data', 'Webserver/www/game', 'Server/content/places']) fs.mkdirSync(path.join(root, dir), { recursive: true });
fs.writeFileSync(path.join(root, 'config', 'host-key.txt'), 'a-key-for-tests');
fs.writeFileSync(data('places.json'), JSON.stringify({ nextPlaceId: 3000, places: {} }));
process.env.RBX2017_ROOT = root;

const lib = (name) => require(path.join(NODE, 'lib', `${name}.js`));
const accounts = lib('accounts');
const moderation = lib('moderation');
const reports = lib('reports');
const messages = lib('messages');
const chatlines = lib('chatlines');
const inbox = lib('inbox');

let made = 0;
const person = () => { made += 1; return accounts.login(`Tester${made}`, 'test-password', `10.0.0.${made}`, 'signup').account.userId; };
const call = (name, body) => inbox.call(name, body, 'Host');
const flagsOf = (userId) => moderation.user(userId).flags;
const openIds = (userId) => flagsOf(userId).filter((flag) => flag.status === 'open').map((flag) => flag.id);
const points = (userId) => moderation.user(userId).user.points;
const kinds = (userId) => moderation.user(userId).sanctions.map((item) => `${item.type}${item.liftedAt ? ' lifted' : ''}`);
const cheat = (userId, kind) => moderation.cheating({ userId, check: 'tool', kind, detail: '', action: 'kick' }, 2000); // 2 points each
const report = (about, by, extra) => reports.add(Object.assign({ source: 'game', reporterId: by, reportedId: about, reason: 'Bullying', placeId: 2000 }, extra));

// --- one player ---------------------------------------------------------------------------
{
  const [bad, other, witness] = [person(), person(), person()];
  for (const kind of ['fling', 'godmode', 'dupe']) cheat(bad, kind);
  check('burst counts once', [openIds(bad).length, points(bad)], [3, 2]);
  const one = report(bad, witness);
  const two = report(bad, witness, { reason: 'Swearing' });
  const about = report(null, witness, { reason: 'Rude picture' });
  cheat(other, 'fling');

  check('a warning needs a reason', call('decide', { userId: bad, flags: openIds(bad), reports: [], action: 'warn', reason: '  ' }), { error: 'Type a reason.', status: 400 });
  check('nothing picked', call('decide', { userId: bad, action: 'dismiss' }).status, 400);
  check('an odd action', call('decide', { userId: bad, flags: openIds(bad), action: 'erase' }).status, 400);
  check('a flag of someone else', call('decide', { userId: bad, flags: openIds(other), reports: [], action: 'uphold' }), { error: 'That is about someone else.', status: 400 });
  check('a report about someone else', call('decide', { userId: other, flags: [], reports: [one.id], action: 'uphold' }).status, 400);

  const before = JSON.stringify(moderation.user(bad));
  const warned = call('decide', { userId: bad, flags: openIds(bad), reports: [one.id, two.id], action: 'warn', reason: 'Flinging others  in the harbor', note: 'Stop it.' });
  const now = moderation.user(bad);
  check('warned with the typed words', [now.sanctions[0].type, now.sanctions[0].reason, now.sanctions[0].note, now.sanctions[0].by], ['warn', 'Flinging others in the harbor', 'Stop it.', 'Host']);
  check('its flags and reports are done', [openIds(bad).length, now.flags.map((flag) => flag.outcome), reports.list().filter((item) => item.reportedId === bad).map((item) => [item.status, item.outcome, item.outcomeReason])],
    [0, ['warn', 'warn', 'warn'], [['resolved', 'warn', 'Flinging others in the harbor'], ['resolved', 'warn', 'Flinging others in the harbor']]]);
  check('one decision for all of it', new Set([...now.flags.map((flag) => flag.decision), ...reports.list().filter((item) => item.reportedId === bad).map((item) => item.decision)]).size, 1);
  check('the second one is told', call('decide', { userId: bad, flags: now.flags.map((flag) => flag.id), reports: [], action: 'ban', reason: 'x', days: 1 }), { error: 'Someone decided this already: warned.', status: 409 });
  check('and nothing more was given', kinds(bad), ['warn', 'warn']); // the ladder's own, and this one
  check('undo', call('undo', { undo: warned.undo }), { ok: true });
  check('all as before', JSON.stringify(moderation.user(bad)), before);
  check('the reports too', reports.list().filter((item) => item.reportedId === bad).map((item) => [item.status, item.outcome]), [['open', undefined], ['open', undefined]]);
  check('undo works once', call('undo', { undo: warned.undo }).status, 410);

  // The game itself has no player to warn.
  check('a report about a game', Boolean(call('decide', { userId: null, flags: [], reports: [about.id], action: 'dismiss' }).undo), true);
  check('no warning for a game', call('decide', { userId: null, flags: [], reports: [report(null, witness).id], action: 'warn', reason: 'x' }).status, 404);
}

// --- the step of the ladder -----------------------------------------------------------------
{
  const bad = person();
  cheat(bad, 'fling');
  wait(30 * 1000);
  cheat(bad, 'dupe');
  check('the ladder: a warning, then a day', [points(bad), kinds(bad), Boolean(moderation.activeBan(bad))], [4, ['ban', 'warn'], true]);
  const [newest] = openIds(bad);
  const undone = call('decide', { userId: bad, flags: [newest], reports: [], action: 'dismiss' });
  check('dismissing lifts what it brought', [points(bad), kinds(bad), moderation.activeBan(bad)], [2, ['ban lifted', 'warn'], null]);
  call('undo', { undo: undone.undo });
  check('undo: points and ban are back', [points(bad), kinds(bad), Boolean(moderation.activeBan(bad))], [4, ['ban', 'warn'], true]);
  moderation.act(bad, { action: 'unban' }, 'Host');
  wait(30 * 1000);
  // Back on the step it was: the next points must give the step after it, not that ban again.
  cheat(bad, 'godmode');
  const last = moderation.user(bad).sanctions[0];
  check('undo: the step is back too', [points(bad), Math.round((Date.parse(last.until) - Date.parse(last.at)) / 86400000)], [6, 3]);

  // Strikes cleared after a decision stay cleared.
  const again = call('decide', { userId: bad, flags: openIds(bad), reports: [], action: 'dismiss' });
  moderation.act(bad, { action: 'clear-strikes' }, 'Host');
  call('undo', { undo: again.undo });
  check('cleared strikes stay cleared', [points(bad), openIds(bad).length], [0, 3]);

  // A ban undone takes its appeal along.
  const banned = call('decide', { userId: bad, flags: openIds(bad), reports: [], action: 'ban', days: 7, reason: 'Exploiting' });
  moderation.act(bad, { action: 'clear-strikes' }, 'Host');
  moderation.appeal(bad, moderation.user(bad).sanctions[0].id, 'That was not me, honestly.');
  const appeals = moderation.counts().appeals;
  call('undo', { undo: banned.undo });
  check('a ban undone', [appeals, moderation.counts().appeals], [1, 0]);

  // Ten minutes.
  const late = call('decide', { userId: bad, flags: openIds(bad), reports: [], action: 'uphold' });
  wait(11 * 60 * 1000);
  check('too late', call('undo', { undo: late.undo }), { error: 'Too late to undo.', status: 410 });
  accounts.setAdmin(accounts.byUserId(bad).name, true);
  check('admins are not banned', [cheat(bad, 'noclip2') && call('decide', { userId: bad, flags: openIds(bad), reports: [], action: 'ban', reason: 'x' }).status, openIds(bad).length], [409, 1]);
}

// --- many at once -----------------------------------------------------------------------------
{
  const people = Array.from({ length: 6 }, person);
  for (const userId of people) cheat(userId, 'fling');
  const flags = people.flatMap(openIds);
  const picked = people.map((userId) => report(userId, people[(people.indexOf(userId) + 1) % 6]).id);
  call('decide', { userId: people[0], flags: openIds(people[0]), reports: [], action: 'uphold' });
  const done = call('many', { flags, reports: picked, action: 'dismiss', reason: 'All from one lag spike' });
  check('many: one was decided already', [done.done, done.missed], [11, 1]);
  check('many: points gone, but not the upheld ones', people.map(points), [2, 0, 0, 0, 0, 0]);
  check('many: one line for each player', new Set(people.slice(1).flatMap((userId) => flagsOf(userId).map((flag) => flag.decision))).size, 5);
  check('many: nothing left', call('many', { flags, reports: picked, action: 'uphold' }).status, 409);
  call('undo', { undo: done.undo });
  check('many: undone', [people.map(points), people.flatMap(openIds).length], [[2, 2, 2, 2, 2, 2], 5]);
  const before = reports.list().length;
  const gone = call('many', { flags: [], reports: picked, action: 'delete' });
  check('reports deleted', [before - reports.list().length, gone.done], [6, 6]);
  check('deleted twice', call('many', { reports: picked, action: 'delete' }).status, 409);
  call('undo', { undo: gone.undo });
  check('and back', reports.list().filter((item) => picked.includes(item.id) && item.status === 'open').length, 6);
  check('many: an odd action', call('many', { reports: picked, action: 'ban' }).status, 400);
  check('nothing else is a call', [call('constructor', {}), call('call', {})], [null, null]);
}

// --- more than 300 waiting ----------------------------------------------------------------------
{
  for (let i = 0; i < 420; i++) moderation.cheating({ userId: -1000 - i, check: 'speed', kind: 'speed', detail: '', action: 'report' }, 2000);
  const all = moderation.overview();
  const open = all.flags.filter((flag) => flag.status === 'open');
  check('every open flag is listed', open.length, all.counts.flags);
  const start = Date.now();
  const done = call('many', { flags: open.map((flag) => flag.id), action: 'dismiss' });
  check('all at once', [done.done === open.length, moderation.counts().flags, Date.now() - start < 2000], [true, 0, true]);
}

// --- the chat around it -----------------------------------------------------------------------------
{
  const [bad, friend] = [person(), person()];
  const [room, elsewhere] = [{ id: 'room-one', placeId: 2000 }, { id: 'room-two', placeId: 2000 }];
  // The game server sends every line for the filter, and those for everybody again (chatwatch.js).
  const everybody = (where, userId, text) => { chatlines.said(where, userId, text); chatlines.heard(where, userId, text); };
  everybody(elsewhere, friend, 'somewhere else');
  for (let i = 1; i <= 10; i++) everybody(room, friend, `line ${i}`);
  chatlines.said(room, friend, 'a whisper or team chat');
  everybody(room, friend, '/w Tester1 this is between us');
  everybody(room, friend, '% only for the team');
  chatlines.heard(room, bad, 'join discord.gg/abc123'); // its copy may be first
  check('the line others see', chatlines.said(room, bad, 'join discord.gg/abc123'), 'join #################');
  chatlines.said(room, friend, 'whispered after it');
  for (let i = 1; i <= 6; i++) everybody(room, friend, `after ${i}`);
  const flag = () => moderation.overview().flags.find((item) => item.userId === bad);
  check('eight before, four after', flag().lines.map((line) => line.text), ['line 3', 'line 4', 'line 5', 'line 6', 'line 7', 'line 8', 'line 9', 'line 10', 'after 1', 'after 2', 'after 3', 'after 4']);
  check('with names', [flag().lines[0].name, flag().lines[0].after, flag().lines[8].after], [accounts.byUserId(friend).name, undefined, true]);
  everybody(room, friend, 'or discord.gg/abc456');
  check('others are censored', moderation.overview().flags.find((item) => item.userId === friend).lines.some((line) => line.text === 'join #################'), true);
  const decided = call('decide', { userId: bad, flags: [flag().id], action: 'uphold' });
  check('gone with the decision', flag().lines, undefined);
  call('undo', { undo: decided.undo });
  check('back with undo', flag().lines.length, 12);
  // Said again later: the lines around the first time are as old as before.
  wait(6 * 24 * 3600 * 1000);
  moderation.dropOldLines();
  check('six days on', flag().lines.length, 12);
  chatlines.said(room, bad, 'join discord.gg/abc123');
  wait(2 * 24 * 3600 * 1000);
  moderation.dropOldLines(); // the server does it every minute, whoever looks
  check('gone after a week', moderation.user(bad).flags.map((item) => item.lines && item.lines.map((line) => line.text)).filter((lines) => lines && lines.includes('line 3')), []);
}

// --- what the player reads -----------------------------------------------------------------------------
{
  const [bad, banned, warned] = [person(), person(), person()];
  moderation.say(bad, 'join discord.gg/abc123', { source: 'chat' });
  wait(1000);
  moderation.say(bad, 'kill yourself', { source: 'chat' });
  wait(1000);
  moderation.say(bad, 'or discord.gg/abc456', { source: 'chat' });
  call('decide', { userId: bad, flags: openIds(bad), reports: [], action: 'ban', days: 1, reason: 'Threats' });
  check('the worst message, not the first', moderation.state(bad).text, 'kill yourself');

  // The notice is gone with the ban, so the answer comes as a message.
  const appeal = (userId) => { moderation.appeal(userId, moderation.state(userId).id, 'That was not me, honestly.'); return () => moderation.overview().appeals.find((item) => item.userId === userId && item.status === 'open').id; };
  const mail = (userId) => messages.folder(userId, 'inbox').messages.map((m) => [m.from, m.subject]);
  moderation.act(banned, { action: 'ban', days: 3, reason: 'Exploiting' }, 'Host');
  moderation.decideAppeal(appeal(banned)(), 'accept', 'Our mistake. Welcome back.', 'Host');
  check('an accepted appeal is answered', [moderation.activeBan(banned), mail(banned)], [null, [[0, 'Your appeal was accepted']]]);
  moderation.act(warned, { action: 'warn', reason: 'Swearing' }, 'Host');
  moderation.decideAppeal(appeal(warned)(), 'deny', 'It is in the log.', 'Host');
  check('a denied one is on the notice', [moderation.state(warned).appeal.answer, mail(warned)], ['It is in the log.', []]);
  moderation.acknowledge(warned);
  moderation.act(warned, { action: 'warn', reason: 'Swearing' }, 'Host');
  const second = appeal(warned);
  moderation.acknowledge(warned);
  moderation.decideAppeal(second(), 'deny', 'It is in the log.', 'Host');
  check('unless they clicked it away', mail(warned), [[0, 'Your appeal was denied']]);
}

// --- messages signed Radon -----------------------------------------------------------------------------
{
  const reader = person();
  check('no such player', call('message', { userId: 987654321, subject: 'Hi', text: 'Hi' }).status, 404);
  check('no text', call('message', { userId: reader, subject: 'Hi', text: ' ' }), { error: 'Write a message first.' });
  check('too long', call('message', { userId: reader, subject: 'Hi', text: 'x'.repeat(1001) }).error, 'Messages can be up to 1000 characters.');
  check('sent', call('message', { userId: reader, subject: 'About your game', text: 'Please take down the <b>sign</b>.' }), { ok: true });
  check('in the inbox', messages.folder(reader, 'inbox').messages.map((m) => [m.from, m.subject, m.read]), [[0, 'About your game', false]]);
  // Servers up to 2.3 drop these from messages.json: they lie beside it.
  const saved = (name) => JSON.parse(fs.readFileSync(data(name), 'utf8'));
  check('in a file of its own', [saved('messages.json').messages.some((m) => m.from === 0), saved('server-messages.json').messages.every((m) => m.id < saved('messages.json').nextId), saved('server-messages.json').messages.some((m) => m.subject === 'About your game')], [false, true, true]);
  check('nobody signs up as Radon', accounts.login('raDon', 'test-password', '10.1.0.1', 'signup').error, 'Pick another username.');
}

// --- over the wire: rights, ads, a restart ---------------------------------------------------------------
function request(method, route, { key, token, body, phone, range } = {}) {
  return new Promise((resolve, reject) => {
    const text = body === undefined ? null : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: PORT, method, path: route, headers: Object.assign(phone ? { Host: 'm.example.com', 'User-Agent': 'Mozilla/5.0 (Linux; Android 9) ROBLOX Android App 2.271.97572 Hybrid() GooglePlayStore' } : { Host: 'www.example.com' }, key ? { 'X-Host-Key': key } : {}, token ? { Authorization: `Bearer ${token}` } : {}, range ? { Range: range } : {},
      text === null ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) }) }, (res) => {
      let got = '';
      res.on('data', (part) => { got += part; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(got); } catch (error) { /* a page */ }
        resolve({ status: res.statusCode, json, text: got, size: Number(res.headers['content-length']) });
      });
    });
    req.on('error', reject);
    req.end(text === null ? undefined : text);
  });
}

(async () => {
  const reader = accounts.login('ReaderOne', 'test-password', '10.2.0.1', 'signup');
  const admin = accounts.login('AdminOne', 'test-password', '10.2.0.2', 'signup');
  accounts.setAdmin('AdminOne', true);
  call('message', { userId: reader.account.userId, subject: 'After a restart', text: 'Still here?' });
  cheat(reader.account.userId, 'fling');
  const [flag] = openIds(reader.account.userId);
  fs.mkdirSync(data('ads'), { recursive: true });
  fs.writeFileSync(data('ads.json'), JSON.stringify({ ads: [{ id: 'ad0000000001', userId: reader.account.userId, title: 'New boats', size: 'rectangle', target: { kind: 'game', id: '2000' }, status: 'pending', bids: {}, spent: 0, createdAt: new Date().toISOString(), days: {} }] }));
  // 20 seconds of nothing: frames of 128 kbit/s
  const frame = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(413, 0x55)]);
  const horn = (await lib('userassets').create(reader.account.userId, { type: 3, name: 'Foghorn', bytes: Buffer.concat(Array(766).fill(frame)) })).item;
  moderation.setSettings({}); // written down now

  const server = spawn(process.execPath, [path.join(NODE, 'server.js')], { env: Object.assign({}, process.env, { LEGACY_WEB_PORT: String(PORT), LEGACY_WEB_HTTPS_PORT: '0', LEGACY_WEB_HOSTS: '127.0.0.1' }), stdio: 'ignore' });
  try {
    for (let i = 0; i < 80; i++) { if (await request('GET', '/manage').then(() => true, () => false)) break; await new Promise((done) => setTimeout(done, 250)); }
    const key = 'a-key-for-tests';
    for (const [name, body] of [['decide', { userId: reader.account.userId, flags: [flag], action: 'dismiss' }], ['many', { flags: [flag], action: 'dismiss' }], ['undo', { undo: 'x' }], ['message', { userId: reader.account.userId, subject: 'x', text: 'x' }]]) {
      check(`${name}: not without the key`, [(await request('POST', `/api/manage/inbox/${name}`, { body })).status, (await request('POST', `/api/manage/inbox/${name}`, { body, key: 'wrong' })).status, (await request('POST', `/api/manage/inbox/${name}`, { body, token: reader.token })).status], [403, 403, 403]);
    }
    const asAdmin = (await request('GET', '/api/manage/moderation', { token: admin.token })).status;
    check('an admin account: as in every other call', (await request('POST', '/api/manage/inbox/undo', { body: { undo: 'x' }, token: admin.token })).status, asAdmin === 200 ? 410 : asAdmin);
    check('POST only', (await request('GET', '/api/manage/inbox/decide', { key })).status, 405);
    check('no such call', (await request('POST', '/api/manage/inbox/nothing', { key, body: {} })).status, 404);

    // Two windows with the same thing open.
    const both = await Promise.all(['warn', 'dismiss'].map((action) => request('POST', '/api/manage/inbox/decide', { key, body: { userId: reader.account.userId, flags: [flag], reports: [], action, reason: 'Flinging' } })));
    check('two at once: one wins', both.map((one) => one.status).sort(), [200, 409]);
    check('two at once: the other is told', /^Someone decided this already: (warned|dismissed)\.$/.test(both.find((one) => one.status === 409).json.error), true);
    const ad = (approve, was) => request('POST', '/api/manage/posters/ad0000000001', { key, body: { approve, reason: approve ? '' : 'Too loud', was } });
    check('an ad: the first', [(await ad(true, 'pending')).json.ad.status], ['approved']);
    check('an ad: the second is told', (await ad(false, 'pending')).json, { error: 'Someone approved this ad already.' });
    check('an ad: taken down later', (await ad(false, 'approved')).json.ad.status, 'rejected');
    check('an ad: without a state, as before', (await ad(true)).json.ad.status, 'approved');

    const sound = (await request('GET', '/api/manage/uploads?state=waiting', { key })).json.items[0].sound;
    check('a sound: the whole', [(await request('GET', sound)).status, (await request('GET', sound)).size], [200, horn.size]);
    const part = await request('GET', sound, { range: 'bytes=1000-1999' });
    check('a sound: a part, to jump in it', [part.status, part.size], [206, 1000]);
    const upload = (approve, was) => request('POST', `/api/manage/uploads/${horn.id}`, { key, body: { approve, reason: approve ? '' : 'Too loud', was } });
    check('an upload: the first', (await upload(false, 'pending')).json.item.status, 'rejected');
    check('an upload: the second is told', [(await upload(true, 'pending')).status, (await upload(true, 'pending')).json], [409, { error: 'Someone turned down this already.' }]);
    const { version } = (await request('GET', '/api/manage/uploads?state=done', { key })).json.items[0];
    const approve = (seen) => request('POST', `/api/manage/uploads/${horn.id}`, { key, body: { approve: true, version: seen } });
    check('an upload: replaced since it was looked at', [(await approve(version + 1)).status, (await approve(version + 1)).json], [409, { error: 'It was changed meanwhile. Look again.' }]);
    check('an upload: the version looked at', (await approve(version)).json.item.status, 'approved');
    check('an upload: without a state', (await upload(true)).json.item.status, 'approved');

    const mail = (await request('GET', '/api/launcher/messages', { token: reader.token })).json;
    check('the message after a restart', mail.messages.map((m) => [m.from, m.subject, m.read]), [[{ userId: 0, name: 'Radon' }, 'After a restart', false]]);
    const list = await request('GET', '/my/messages/', { token: reader.token, phone: true });
    check('on the phone', [/<b>Radon<\/b>/.test(list.text), /Deleted account/.test(list.text)], [true, false]);
    const open = await request('GET', `/my/messages/?id=${mail.messages[0].id}`, { token: reader.token, phone: true });
    check('on the phone: nobody to answer', [/Still here\?/.test(open.text), />Reply</.test(open.text), /users\/0\//.test(open.text)], [true, false, false]);
    check('the page', (await request('GET', '/manage')).status, 200);
    for (const file of ['home.js', 'inbox.js', 'cases.js', 'done.js', 'inbox.css']) check(`the page: ${file}`, (await request('GET', `/manage/${file}`)).status, 200);
    for (const file of ['dash.js', 'reports.js']) check(`the page: no ${file}`, (await request('GET', `/manage/${file}`)).status, 404);
  } finally {
    server.kill();
    await new Promise((done) => { server.on('exit', done); setTimeout(done, 3000); });
  }
})().catch((error) => { failed += 1; console.log(error); }).finally(() => {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (error) { /* a file still open */ }
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
