'use strict';

// Tests of friends in the chat lists (Webserver/node/lib/chat.js, friends.js,
// talkapi.js, mobilechat.js): every friend is listed at once, for both, in the
// launcher, on the website and in the phone app. And of the friend message a
// game server gets (friendjoins.js). A real server on a port of its own, in a
// folder of its own.
//   node tools/friends-tests.js

const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const NODE = path.join(__dirname, '..', 'Webserver', 'node');
const PORT = Number(process.env.TEST_PORT) || 18427;

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-friends-'));
const data = (name) => path.join(root, 'Webserver', 'node', 'data', name);
for (const dir of ['config', 'cache', 'Webserver/node/data', 'Webserver/www/game', 'Server/content/places']) fs.mkdirSync(path.join(root, dir), { recursive: true });
fs.writeFileSync(data('places.json'), JSON.stringify({ nextPlaceId: 3000, places: {} }));

const people = {}; // name -> { id, token }
function call(who, method, route, body, host = 'www.example.com') {
  return new Promise((resolve, reject) => {
    const text = body === undefined ? null : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: PORT, method, path: route, headers: Object.assign({ Host: host }, who ? { Authorization: `Bearer ${people[who].token}` } : {},
      text === null ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) }) }, (res) => {
      let got = '';
      res.on('data', (part) => { got += part; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(got); } catch (error) { /* a page */ }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    req.end(text === null ? undefined : text);
  });
}
const launcher = async (who, method, action, body) => (await call(who, method, `/api/launcher/${action}`, body)).json;
const chats = async (who) => (await launcher(who, 'GET', 'chat')).conversations;
const titles = async (who) => (await chats(who)).map((c) => c.title);
const phoneTitles = async (who) => (await call(who, 'GET', '/v2/get-user-conversations?pageNumber=1&pageSize=30', undefined, 'chat.example.com')).json.map((c) => c.title);
const friend = (who, verb, name) => launcher(who, 'POST', `friends/${verb}`, { userId: String(people[name].id) });
async function befriend(one, two) {
  await friend(one, 'request', two);
  return friend(two, 'accept', one);
}
const second = () => new Promise((resolve) => setTimeout(resolve, 1100)); // the lists' times are whole seconds

// The phone app's realtime connection, by long polling.
async function phone(who) {
  const M = 'm.example.com';
  const { ConnectionToken } = (await call(who, 'GET', '/notifications/negotiate?clientProtocol=1.3', undefined, M)).json;
  const at = (kind) => `/notifications/${kind}?transport=longPolling&connectionToken=${encodeURIComponent(ConnectionToken)}`;
  await call(who, 'GET', at('connect'), undefined, M);
  // What it is told, until nothing more comes for a moment.
  const told = [];
  let on = true;
  (async () => {
    while (on) {
      const got = (await call(who, 'GET', at('poll'), undefined, M)).json;
      told.push(...((got && got.M) || []).filter((m) => m.M === 'notification').map((m) => JSON.parse(m.A[1]).Type));
    }
  })().catch(() => {}); // the server stops at the end
  return { stop: () => { on = false; }, news: async () => { await new Promise((resolve) => setTimeout(resolve, 400)); return told.splice(0).filter((type) => type); } };
}

async function run() {
  for (const name of ['Ann', 'Bengt', 'Cleo', 'Dora', 'Emil']) {
    const got = await launcher(null, 'POST', 'login', { name, password: `${name}-test-password`, mode: 'signup' });
    people[name] = { id: got.account ? got.account.userId : got.userId, token: got.token };
  }
  check('no friends, no chats', await chats('Ann'), []);

  // At the moment of becoming friends, for both, and pushed to the phone app.
  const app = await phone('Bengt');
  await app.news();
  await friend('Bengt', 'request', 'Ann');
  check('not while it is only a request', [await titles('Ann'), await titles('Bengt')], [[], []]);
  await friend('Ann', 'accept', 'Bengt');
  check('listed at once for both', [await titles('Ann'), await titles('Bengt')], [['Bengt'], ['Ann']]);
  check('the phone app is told', await app.news(), ['NewConversation']);
  check('and lists it', [await phoneTitles('Ann'), await phoneTitles('Bengt')], [['Bengt'], ['Ann']]);
  const [first] = await chats('Ann');
  check('ready to write in', [first.type, first.canSend, first.last, first.unread], ['one', true, null, 0]);
  check('"Chat" opens the same one', (await launcher('Bengt', 'POST', 'chat/start', { userId: people.Ann.id })).conversation.id, first.id);
  check('nothing unread', (await launcher('Bengt', 'GET', 'counts')).chat, 0);

  // Order: the newest message or friend first.
  await second();
  await befriend('Ann', 'Dora');
  check('a new friend on top', await titles('Ann'), ['Dora', 'Bengt']);
  await second();
  await launcher('Bengt', 'POST', `chat/${first.id}/send`, { text: 'hello' });
  check('a new message on top', await titles('Ann'), ['Bengt', 'Dora']);

  // Friends from before this list knew them: after the others, by name.
  const file = JSON.parse(fs.readFileSync(data('friends.json'), 'utf8'));
  const pair = (one, two) => [people[one].id, people[two].id].sort((a, b) => a - b).join('-');
  file.friends.push(pair('Ann', 'Emil'), pair('Ann', 'Cleo'));
  fs.writeFileSync(data('friends.json'), JSON.stringify(file));
  check('old friends too', await titles('Ann'), ['Bengt', 'Dora', 'Cleo', 'Emil']);
  check('from the other side', await titles('Emil'), ['Ann']);
  check('the same chat for both', (await chats('Emil'))[0].id, (await chats('Ann')).find((c) => c.title === 'Emil').id);

  // No longer friends.
  await friend('Ann', 'remove', 'Dora');
  check('without messages it leaves both lists', [await titles('Ann'), await titles('Dora')], [['Bengt', 'Cleo', 'Emil'], []]);
  await friend('Bengt', 'remove', 'Ann');
  const [kept] = await chats('Ann');
  check('with messages it stays, closed', [kept.title, kept.canSend, kept.last.text], ['Bengt', false, 'hello']);
  await app.news();
  check('nothing more goes in', (await call('Bengt', 'POST', `/api/launcher/chat/${first.id}/send`, { text: 'hey' })).status, 400);
  await second();
  await befriend('Ann', 'Bengt');
  check('friends again, the same chat', (await chats('Ann')).filter((c) => c.title === 'Bengt').map((c) => [c.id, c.canSend, c.last.text]), [[first.id, true, 'hello']]);
  check('the phone app sees it come back', await app.news(), ['NewConversation']);
  await friend('Bengt', 'request', 'Dora');
  await friend('Dora', 'accept', 'Bengt');
  check('the phone app, a new friend', await app.news(), ['NewConversation']);
  await friend('Dora', 'remove', 'Bengt');
  check('the phone app, a friend less', await app.news(), ['ConversationRemoved']);
  app.stop();

  // Blocking ends the friendship.
  await launcher('Ann', 'POST', 'block', { userId: people.Cleo.id });
  check('blocked', [await titles('Ann'), await titles('Cleo')], [['Bengt', 'Emil'], []]);

  // One player can't take the messages of both away.
  check('a one-to-one can not be left', (await call('Ann', 'POST', `/api/launcher/chat/${first.id}/leave`, {})).status, 400);
  await second();
  const group = (await launcher('Ann', 'POST', 'chat/group', { userIds: [people.Bengt.id, people.Emil.id], title: 'Obby' })).conversation;
  check('groups as before', await titles('Bengt'), ['Obby', 'Ann']);
  check('and left as before', [(await call('Bengt', 'POST', `/api/launcher/chat/${group.id}/leave`, {})).status, await titles('Bengt')], [200, ['Ann']]);

  // The game server's part.
  const { friendJoinCall } = require(path.join(NODE, 'lib', 'friendjoins.js'));
  const lua = friendJoinCall('localhost.');
  check('the message', lua.includes('"Your friend " .. joined .. " has joined the game."'), true);
  check('one long text inside another', [lua.split('[==[').length, lua.split(']==]').length], [2, 2]);
  const asks = /"http:\/\/localhost\.(\/users\/[^"]+)" \.\. joined\.userId \.\. "([^"]+)"/.exec(lua);
  const here = ['Bengt', 'Cleo', 'Dora', 'Emil'].map((name) => people[name].id);
  const answer = (await call(null, 'GET', `${asks[1]}${people.Ann.id}${asks[2]}${here.join(',')}`)).json;
  check('the friends among those here', answer, [{ Id: people.Bengt.id }, { Id: people.Emil.id }]);
  check('read the way the script reads it', [...JSON.stringify(answer).matchAll(/"Id":(\d+)/g)].map((m) => Number(m[1])), [people.Bengt.id, people.Emil.id]);
}

(async () => {
  const server = spawn(process.execPath, [path.join(NODE, 'server.js')], {
    env: Object.assign({}, process.env, { RBX2017_ROOT: root, LEGACY_WEB_PORT: String(PORT), LEGACY_WEB_HTTPS_PORT: '0', LEGACY_WEB_HOSTS: '127.0.0.1' }), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  server.stdout.on('data', (chunk) => { output += chunk; });
  server.stderr.on('data', (chunk) => { output += chunk; });
  try {
    for (let i = 0; ; i++) {
      try { await call(null, 'GET', '/api/launcher/games'); break; } catch (error) { if (i > 80) throw new Error(`the server did not start:\n${output}`); await new Promise((r) => setTimeout(r, 100)); }
    }
    await run();
  } finally {
    server.kill();
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log(`${passed} passed${failed ? `, ${failed} failed` : ''}`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
