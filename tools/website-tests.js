'use strict';

// Tests of what the website asks the game server for: Report Abuse
// (Webserver/node/lib/abuse.js), ignoring every friend request, private
// servers, head shots, outfits and a private game's page, through the site's
// own functions (site/lib/account.js). A real server and the site's preview, on
// ports of their own, in a folder of their own.
//   node tools/website-tests.js

const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..');
const NODE = path.join(REPO, 'Webserver', 'node');
const PORT = Number(process.env.TEST_PORT) || 18431;
const SITE = PORT + 1;

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-website-'));
const data = (name) => path.join(root, 'Webserver', 'node', 'data', name);
const readData = (name) => JSON.parse(fs.readFileSync(data(name), 'utf8'));
for (const dir of ['config', 'cache', 'Webserver/node/data', 'Webserver/www/game', 'Server/content/places']) fs.mkdirSync(path.join(root, dir), { recursive: true });

const people = {}; // name -> { id, token, cookie }
function request(port, method, route, body, headers) {
  return new Promise((resolve, reject) => {
    const text = body === undefined ? null : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port, method, path: route, headers: Object.assign({}, headers, text === null ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) }) }, (res) => {
      const parts = [];
      res.on('data', (part) => parts.push(part));
      res.on('end', () => {
        const got = Buffer.concat(parts);
        let json = null;
        try { json = JSON.parse(got.toString('utf8')); } catch (error) { /* a picture */ }
        resolve({ status: res.statusCode, json, type: res.headers['content-type'] || '', cookie: [].concat(res.headers['set-cookie'] || []).map((line) => line.split(';')[0]).join('; ') });
      });
    });
    req.on('error', reject);
    req.end(text === null ? undefined : text);
  });
}
// The game server, as a launcher asks it; and the website, as a browser does.
const launcher = (who, method, action, body) => request(PORT, method, `/api/launcher/${action}`, body, Object.assign({ Host: 'www.example.com' }, who ? { Authorization: `Bearer ${people[who].token}` } : {}));
const site = (who, method, route, body) => request(SITE, method, `/api/${route}`, body, Object.assign({ Host: `localhost:${SITE}`, Origin: `http://localhost:${SITE}`, 'Sec-Fetch-Site': 'same-origin' }, who ? { Cookie: people[who].cookie } : {}));

const report = async (who, body) => {
  const got = await site(who, 'POST', 'report', Object.assign({ reason: 'Other', text: 'look at this' }, body));
  return got.status === 200 ? 'kept' : `${got.status} ${got.json && got.json.error}`;
};
const newest = () => readData('reports.json').reports[0];

function places() {
  const place = (name, owner, more) => Object.assign({ name, file: 'none.rbxl', enabled: true, maxPlayers: 10, owner: { userId: people[owner].id, name: owner }, createdAt: '2026-01-02T03:04:05.000Z', updatedAt: '2026-02-03T04:05:06.000Z' }, more);
  fs.writeFileSync(data('places.json'), JSON.stringify({ nextPlaceId: 3000, places: {
    2001: place('Paper Boats', 'Ann'), 2002: place('Secret Garden', 'Ann', { private: true, allowGear: true }),
  } }));
}

async function reports() {
  check('signed out', await report(null, { about: 'player', id: String(people.Bengt.id) }), '401 Log in first.');

  // Who, what, and what the admins read.
  check('a player', await report('Ann', { about: 'player', id: String(people.Bengt.id) }), 'kept');
  let kept = newest();
  check('as it is kept', [kept.source, kept.reporterName, kept.reportedName, kept.reason, kept.text], ['website', 'Ann', 'Bengt', 'Other', 'look at this']);
  check('nobody', await report('Ann', { about: 'player', id: '99' }), '404 No such player.');
  check('yourself', await report('Ann', { about: 'player', id: String(people.Ann.id) }), "400 You can't report yourself.");
  check('no reason', await report('Ann', { about: 'player', id: String(people.Bengt.id), reason: ' ' }), '400 Pick a reason.');
  check('something else', [await report('Ann', { about: 'planet' }), await report('Ann', { about: 'constructor' }), await report('Ann', { about: '__proto__' })], Array(3).fill("400 That can't be reported."));

  check('a game', await report('Bengt', { about: 'game', id: '2001' }), 'kept');
  kept = newest();
  check('the game, not its maker', [kept.reportedId, kept.placeId, kept.gameName], [null, '2001', 'Paper Boats']);
  check('your own game', await report('Ann', { about: 'game', id: '2001' }), '400 That is yours.');
  check('a private game says nothing', [await report('Bengt', { about: 'game', id: '2002' }), await report('Bengt', { about: 'game', id: '7' }), await report('Bengt', { about: 'game', id: '../7' })], Array(3).fill('404 No such game.'));

  // The launcher's own report button, from before the website had one.
  check('from a launcher', (await launcher('Cleo', 'POST', 'report', { name: 'Bengt', reason: 'Scamming', text: 'x' })).status, 200);
  check('says so', [newest().source, newest().reportedName], ['launcher', 'Bengt']);

  // A message: only one you got, and in its own words.
  await launcher('Bengt', 'POST', 'messages', { to: 'Ann', subject: 'Boats', body: 'give me your <b>boats</b>' });
  const inbox = (await launcher('Ann', 'GET', 'messages?folder=inbox&page=1')).json.messages;
  const mail = inbox.find((m) => m.from.name === 'Bengt');
  check('a message', await report('Ann', { about: 'message', id: mail.id, words: 'made up' }), 'kept');
  kept = newest();
  check("its words apart from the reporter's", [kept.reportedName, kept.title, kept.words, kept.text], ['Bengt', 'Message "Boats"', 'give me your <b>boats</b>', 'look at this']);
  check("somebody else's message", await report('Cleo', { about: 'message', id: mail.id }), '404 No such message.');
  check('one you sent', await report('Bengt', { about: 'message', id: mail.id }), '404 No such message.');

  // A chat with a friend: both sides' last lines.
  await launcher('Bengt', 'POST', 'friends/request', { name: 'Ann' });
  await launcher('Ann', 'POST', 'friends/accept', { name: 'Bengt' });
  const chat = (await launcher('Ann', 'GET', 'chat')).json.conversations[0];
  for (let i = 1; i <= 3; i++) await launcher(i % 2 ? 'Bengt' : 'Ann', 'POST', `chat/${chat.id}/send`, { text: `line ${i}` });
  check('a chat', await report('Ann', { about: 'chat', id: chat.id }), 'kept');
  check('its lines', [newest().reportedName, newest().messages], ['Bengt', ['Bengt: line 1', 'Ann: line 2', 'Bengt: line 3']]);
  check('a chat you are not in', await report('Cleo', { about: 'chat', id: chat.id }), '404 No such chat.');

  // Groups: the group is its owner's, a shout and a post their writer's.
  await launcher('Bengt', 'POST', 'groups', { name: 'Boat Club', description: 'We sink', public: true });
  const club = readData('groups.json').groups.find((group) => group.name === 'Boat Club');
  const group = { id: String(club.id) };
  await launcher('Bengt', 'POST', `groups/${club.id}/shout`, { text: 'Row!' });
  await launcher('Bengt', 'POST', `groups/${club.id}/wall`, { text: 'First' });
  check('a group', await report('Ann', Object.assign({ about: 'group' }, group)), 'kept');
  check('for its owner', [newest().reportedName, newest().gameName, newest().title, newest().words, newest().text, newest().target], ['Bengt', 'Group "Boat Club"', `Group "Boat Club" (${club.id})`, 'We sink', 'look at this', { kind: 'group', id: group.id }]);
  check('its shout', [await report('Ann', Object.assign({ about: 'shout' }, group)), newest().words], ['kept', 'Row!']);
  const post = readData('groups.json').groups.find((one) => one.id === club.id).wall[0];
  check('a post', [await report('Ann', Object.assign({ about: 'post', postId: post.id }, group)), newest().words], ['kept', 'First']);
  check('a post that is gone', await report('Ann', Object.assign({ about: 'post', postId: 999 }, group)), '404 That post is gone.');
  check('your own post', await report('Bengt', Object.assign({ about: 'post', postId: post.id }, group)), '400 That is yours.');
  check('no such group', await report('Ann', { about: 'group', id: '1' }), '404 No such group.');

  // Not a way to fill the list: long words are cut, and ten an hour.
  check('long words', [await report('Ann', { about: 'player', id: String(people.Bengt.id), text: 'a'.repeat(5000), reason: 'b'.repeat(500) }), newest().text.length, newest().reason.length], ['kept', 1000, 100]);
  let answer = 'kept';
  let sent = 0;
  while (answer === 'kept' && sent < 20) { answer = await report('Ann', { about: 'player', id: String(people.Bengt.id) }); sent += 1; }
  check('ten an hour', [answer, readData('reports.json').reports.filter((one) => one.reporterName === 'Ann').length], ["429 You've sent a lot of reports. Try again later.", 10]);
}

async function friendRequests() {
  for (const name of ['Ann', 'Bengt', 'Cleo']) await launcher(name, 'POST', 'friends/request', { name: 'Dora' });
  await launcher('Dora', 'POST', 'friends/request', { name: 'Emil' });
  const count = async () => { const got = (await site('Dora', 'GET', 'friends/all')).json; return [got.incoming.length, got.outgoing.length, got.friends.length]; };
  check('three want to be friends', await count(), [3, 1, 0]);
  const got = await site('Dora', 'POST', 'friends/decline', { all: true });
  check('Ignore All', [got.status, got.json.incoming.length, await count()], [200, 0, [0, 1, 0]]);
  check('others keep theirs', (await site('Emil', 'GET', 'friends/all')).json.incoming.map((one) => one.name), ['Dora']);
}

async function privateServers() {
  const list = async (who, placeId = '2001') => (await site(who, 'GET', `my/private-servers?placeId=${placeId}`)).json.servers;
  check('signed out', (await site(null, 'GET', 'my/private-servers?placeId=2001')).status, 401);
  const made = await site('Ann', 'POST', 'my/private-servers', { placeId: '2001', name: 'Harbor' });
  const { id, code } = made.json.server;
  check('made one', [made.status, made.json.server.name, made.json.server.mine], [200, 'Harbor', true]);
  check('others do not see it', await list('Cleo'), []);
  const other = (await site('Ann', 'POST', 'my/private-servers', { placeId: '2002', name: 'Shed' })).json.server;
  check("each game's own", [(await list('Ann')).map((one) => one.name), (await list('Ann', '2002')).map((one) => one.name)], [['Harbor'], ['Shed']]);
  await site('Ann', 'POST', `my/private-servers/${other.id}/delete`, {});
  const joined = await site('Cleo', 'POST', 'my/private-servers/redeem', { code: code.toLowerCase() });
  const [seen] = await list('Cleo');
  check('with its code', [joined.status, seen.id, seen.mine, seen.member, seen.code === undefined], [200, id, false, true, true]);
  check("not yours to change", [(await site('Cleo', 'POST', `my/private-servers/${id}/delete`, {})).status !== 200, (await list('Ann')).length], [true, 1]);
  check('no other ways in', [(await site('Ann', 'POST', `my/private-servers/${id}/join`, {})).status !== 200, (await site('Ann', 'POST', 'my/private-servers/zzz/delete', {})).status !== 200], [true, true]);

  // Joining: with an account, and only where you may.
  check('signed out, no join', (await site(null, 'POST', 'play', { placeId: '2001', private: id })).status, 401);
  const kept = await site('Emil', 'POST', 'play', { placeId: '2001', private: id });
  check('not invited', [kept.status >= 400, kept.json.ticket === undefined], [true, true]);
  check('leaving', [(await site('Cleo', 'POST', `my/private-servers/${id}/leave`, {})).status, await list('Cleo')], [200, []]);
  check('deleted', [(await site('Ann', 'POST', `my/private-servers/${id}/delete`, {})).status, await list('Ann')], [200, []]);
}

async function pages() {
  check('a head shot is for players', (await site(null, 'GET', `headshot/${people.Ann.id}`)).status, 401);
  check('none saved yet', (await site('Bengt', 'GET', `headshot/${people.Cleo.id}`)).status, 404);
  const figure = fs.readFileSync(path.join(__dirname, '..', 'Webserver', 'node', 'lib', 'default-figure.png'));
  const sent = await fetch(`http://127.0.0.1:${PORT}/api/launcher/avatar/image`, { method: 'POST', headers: { Authorization: `Bearer ${people.Ann.token}`, 'Content-Type': 'image/png' }, body: figure });
  check('her picture', sent.status, 200);
  for (const route of [`headshot/${people.Ann.id}`, `headshot/${people.Ann.id}/420`, `avatar/${people.Ann.id}`]) {
    const picture = await site('Bengt', 'GET', route);
    check(route.replace(/\d{4,}/, 'Ann'), [picture.status, picture.type], [200, 'image/png']);
  }

  // A private game isn't in the list: its page comes whole, for those who may play it.
  const mine = await site('Ann', 'GET', 'game/2002/mine');
  check('your private game', [mine.status, mine.json.game.name, mine.json.game.private], [200, 'Secret Garden', true]);
  check('its page has what every page has', [mine.json.page.createdAt, mine.json.page.updatedAt, mine.json.page.allowGear, mine.json.page.leaders, mine.json.page.favorites], ['2026-01-02T03:04:05.000Z', '2026-02-03T04:05:06.000Z', true, [], 0]);
  check('not for others', [(await site('Bengt', 'GET', 'game/2002/mine')).status, (await site('Bengt', 'GET', 'games')).json.games.map((game) => game.name)], [403, ['Paper Boats']]);
}

// A saved outfit with your own shirt, which waits for an admin: its picture is
// yours alone until then.
async function outfits() {
  const pictures = require(path.join(NODE, 'lib', 'pictures'));
  const png = (width, height) => pictures.encode({ width, height, data: Buffer.alloc(width * height * 4, 0x7f) });
  const added = await launcher('Bengt', 'POST', 'user-assets', { type: 11, name: 'Paper Shirt', file: png(585, 559).toString('base64') });
  check('a shirt of your own', added.status, 200);
  const shirt = added.json.item.id;
  const { bodyColors } = (await launcher('Bengt', 'GET', 'avatar')).json;
  check('worn', (await site('Bengt', 'POST', 'my/avatar', { bodyColors, assets: [{ id: shirt }] })).status, 200);
  const saved = await site('Bengt', 'POST', 'my/outfits', { name: 'Paper', image: png(20, 20).toString('base64') });
  check('saved', saved.status, 200);
  const seen = async (who) => { const got = await site(who, 'GET', `outfit-image/${people.Bengt.id}/${saved.json.outfit.id}`); return [got.status, got.type.split(';')[0]]; };
  check('its picture', [await seen('Bengt'), (await seen('Ann'))[0], (await seen(null))[0], await seen('Bengt')], [[200, 'image/png'], 404, 404, [200, 'image/png']]);
}

// Names come from memory until accounts.json changes, whoever changes it.
async function names() {
  const nameOf = async (who) => { const got = await launcher(null, 'GET', `profile/${people[who].id}`); return got.json.name || got.status; };
  check('a name', await nameOf('Emil'), 'Emil');
  const file = readData('accounts.json');
  file.accounts.emil.name = 'EMIL';
  fs.writeFileSync(data('accounts.json'), JSON.stringify(file));
  check('changed on disk', await nameOf('Emil'), 'EMIL');
  check('in lists too', (await site('Dora', 'GET', 'friends/all')).json.outgoing.map((one) => one.name), ['EMIL']);
  delete file.accounts.emil;
  fs.writeFileSync(data('accounts.json'), JSON.stringify(file));
  check('gone', [await nameOf('Emil'), (await site('Dora', 'GET', 'friends/all')).json.outgoing], [404, []]);
}

async function started(port, route, output) {
  for (let i = 0; ; i++) {
    try { await request(port, 'GET', route, undefined, { Host: 'localhost' }); return; } catch (error) { if (i > 80) throw new Error(`did not start:\n${output()}`); await new Promise((r) => setTimeout(r, 100)); }
  }
}

(async () => {
  let output = '';
  const start = (args, env) => {
    const child = spawn(process.execPath, args, { env: Object.assign({}, process.env, env), stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    return child;
  };
  const children = [];
  try {
    children.push(start([path.join(NODE, 'server.js')], { RBX2017_ROOT: root, LEGACY_WEB_PORT: String(PORT), LEGACY_WEB_HTTPS_PORT: '0', LEGACY_WEB_HOSTS: '127.0.0.1' }));
    await started(PORT, '/api/launcher/games', () => output);
    children.push(start([path.join(REPO, 'site', 'dev-server.mjs'), String(SITE)], { GAME_SERVER: `http://127.0.0.1:${PORT}` }));
    await started(SITE, '/robots.txt', () => output);
    for (const name of ['Ann', 'Bengt', 'Cleo', 'Dora', 'Emil']) {
      const body = { name, password: `${name}-test-password` };
      const got = (await launcher(null, 'POST', 'login', Object.assign({ mode: 'signup' }, body))).json;
      people[name] = { id: got.account ? got.account.userId : got.userId, token: got.token };
      const web = await site(null, 'POST', 'login', body);
      people[name].cookie = web.cookie;
      if (!web.cookie) throw new Error(`no session on the site: ${web.status} ${JSON.stringify(web.json)}`);
    }
    places();
    await reports();
    await friendRequests();
    await privateServers();
    await pages();
    await outfits();
    await names();
  } finally {
    children.forEach((child) => child.kill());
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log(`${passed} passed${failed ? `, ${failed} failed` : ''}`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
