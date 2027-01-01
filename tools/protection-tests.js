'use strict';

// The server's side of the game's protection (lib/playguard.js): Radon Player's
// own files, tampering and the lock on the account, what was found
// (lib/samples.js), and the game settings an account keeps (lib/gamesettings.js).
//   node tools/protection-tests.js

const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const NODE = path.join(__dirname, '..', 'Webserver', 'node');
const PORT = Number(process.env.TEST_PORT) || 18201;
const BASE = `http://127.0.0.1:${PORT}`;
const KEY = 'protection-tests-key';
const JOB = 'a1'.repeat(16);

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const OURS = { version: '9.0.0', files: { 'RadonPlayer.exe': sha256('exe'), 'RadonGuard.dll': sha256('dll') } };

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-protection-'));
for (const dir of ['config', 'Webserver/node/data', 'Webserver/www/game', 'Server/content/places']) fs.mkdirSync(path.join(root, dir), { recursive: true });
const data = path.join(root, 'Webserver', 'node', 'data');
fs.writeFileSync(path.join(root, 'config', 'host-key.txt'), KEY);
fs.writeFileSync(path.join(root, 'Server', 'content', 'places', '2001.rbxlx'), '<roblox version="4"></roblox>');
fs.writeFileSync(path.join(data, 'places.json'), JSON.stringify({ nextPlaceId: 3000, places: { 2001: { name: 'Open Game', file: 'places/2001.rbxlx', enabled: true, version: 1 } } }));
fs.writeFileSync(path.join(data, 'runner-status.json'), JSON.stringify({ updatedAt: new Date(Date.now() + 60000).toISOString(), servers: { [JOB]: { placeId: '2001', state: 'running', players: [] } } }));
const programs = path.join(root, 'programs.json');
fs.writeFileSync(programs, JSON.stringify({ '9.0.0': { windows: OURS.files } }));
process.env.RBX2017_ROOT = root;
process.env.RADON_PROGRAMS = programs;

async function call(method, route, { as, body, key, raw } = {}) {
  const headers = {};
  if (as) headers.Authorization = `Bearer ${as}`;
  if (key) headers['X-Host-Key'] = KEY;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(BASE + route, { method, headers, body: body ? JSON.stringify(body) : raw });
  const text = await response.text();
  let answer = text;
  try { answer = JSON.parse(text); } catch (error) { /* a page */ }
  return { status: response.status, data: answer };
}
const api = (method, route, options) => call(method, `/api/launcher/${route}`, options);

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
    const sign = async (name) => (await api('POST', 'login', { body: { name, password: 'test-password', mode: 'signup' } })).data;
    const [ann, bob] = [await sign('HonestAnn'), await sign('CheatingBob')];
    await call('POST', '/api/games/register', { key: true, body: { address: '127.0.0.1:53640', placeId: '2001', jobId: JOB, name: 'Open Game' } });
    const ticket = async (as) => (await api('POST', 'join', { as, body: Object.assign({ placeId: '2001' }, as ? {} : { guest: true }) })).data.ticket;
    const start = async (as, program) => api('POST', 'guard', { body: { ticket: await ticket(as), state: 'start', platform: 'win32', files: { 'RobloxPlayerBeta.exe': 'x' }, program } });

    // Radon Player's own files.
    const good = await start(ann.token, OURS);
    check('a clean start', [good.status, good.data.everySeconds, typeof good.data.pass, good.data.settings], [200, 20, 'string', 0]);
    const changed = await start(ann.token, { version: '9.0.0', files: Object.assign({}, OURS.files, { 'RadonGuard.dll': sha256('patched') }) });
    check('a changed file', [changed.status, changed.data], [409, { error: 'Radon Player was changed on this PC. Install it again from www.rbx2017.com.' }]);
    check('a missing file', (await start(ann.token, { version: '9.0.0', files: { 'RadonPlayer.exe': OURS.files['RadonPlayer.exe'] } })).status, 409);
    check('a version this server does not know', (await start(ann.token, { version: '9.9.9', files: {} })).status, 200);
    check('an older launcher', (await start(ann.token, undefined)).status, 200);

    // Game settings.
    const settings = (method, body) => api(method, 'account/game', { as: ann.token, body });
    check('no settings yet', (await settings('GET')).data, { game: {}, revision: 0 });
    check('changing them', (await settings('POST', { level: 'high', strength: 0.456, cacheGB: 5, sendLogs: false })).data, { game: { level: 'high', strength: 0.46, cacheGB: 5, sendLogs: false }, revision: 1 });
    check('the same again', (await settings('POST', { level: 'high' })).data.revision, 1);
    check('one back to the program\'s own', (await settings('POST', { cacheGB: null, dlss: '4.5' })).data, { game: { level: 'high', strength: 0.46, sendLogs: false, dlss: '4.5' }, revision: 2 });
    check('not a setting', [(await settings('POST', { level: 'ultra' })).status, (await settings('POST', { money: 5 })).status, (await settings('GET')).data.revision], [400, 400, 2]);
    check('signed out', (await api('GET', 'account/game')).status, 401);
    const annPass = (await start(ann.token, OURS)).data.pass;
    check('a beat tells the revision', (await api('POST', 'guard', { body: { pass: annPass, state: 'on' } })).data, { ok: true, settings: 2 });

    // What was found.
    const dll = Buffer.alloc(4096);
    dll.writeUInt16LE(0x5a4d, 0); dll.writeUInt32LE(0x80, 0x3c); dll.writeUInt32LE(0x4550, 0x80); dll.writeUInt16LE(0x14c, 0x84); dll.writeUInt16LE(1, 0x86); dll.writeUInt16LE(0xe0, 0x94); dll.writeUInt16LE(0x2102, 0x96);
    dll.write('.text', 0x178, 'latin1'); dll.write('WriteProcessMemory\0MyExecutor v2\0nothing here\0', 0x400, 'latin1');
    const hash = sha256(dll);
    const sample = (method, pass, extra = '', raw) => api(method, `guard/sample?pass=${encodeURIComponent(pass)}&sha256=${hash}${extra}`, { raw });
    check('nothing found, nothing taken', (await sample('GET', annPass)).status, 403);
    const pass = (await start(bob.token, OURS)).data.pass;
    await api('POST', 'guard', { body: { pass, state: 'found', finding: { kind: 'executor', detail: 'evil.dll' } } });
    check('wanted', (await sample('GET', pass)).data, { wanted: true });
    check('not what it says', (await sample('POST', pass, '&kind=dll&name=evil.dll', zlib.gzipSync('other'))).status, 400);
    check('taken', (await sample('POST', pass, '&kind=dll&name=C:%5CUsers%5Cme%5Cevil.dll', zlib.gzipSync(dll))).data, { ok: true });
    check('once is enough', (await sample('GET', pass)).data, { wanted: false });
    const manage = async () => (await call('GET', '/api/manage/moderation', { key: true })).data;
    const [item] = (await manage()).samples;
    check('on /manage', [item.file, item.name, item.size, item.about.what, item.about.sections, item.about.calls, item.about.texts], ['evil.dll', 'CheatingBob', 4096, 'Windows DLL, 32-bit', ['.text'], ['WriteProcessMemory'], ['MyExecutor v2']]);
    const kept = fs.readFileSync(path.join(data, 'samples', `${item.id}.sample`));
    check('kept as nothing that runs', [kept.subarray(0, 2).toString('latin1') !== 'MZ', kept.readUInt16BE(0) !== 0x1f8b, kept.includes('MyExecutor')], [true, true, false]);

    // Tampering.
    const tampered = await api('POST', 'guard', { body: { pass, state: 'tampered', finding: { kind: 'tampered', detail: 'RadonGuard.dll was patched' } } });
    check('locked', [tampered.status, tampered.data.locked, /^This account is locked/.test(tampered.data.error)], [423, true, true]);
    check('no more beats', (await api('POST', 'guard', { body: { pass, state: 'on' } })).status, 423);
    check('reading is closed', [(await api('GET', 'games', { as: bob.token })).status, (await api('GET', 'games', { as: bob.token })).data.locked], [403, true]);
    check('so is writing', (await api('POST', 'account/game', { as: bob.token, body: { level: 'low' } })).status, 403);
    check('who it is, is not', (await api('GET', 'me', { as: bob.token })).data.moderation.locked, true);
    check('joining', (await api('POST', 'join', { as: bob.token, body: { placeId: '2001' } })).status, 403);
    check('others go on', (await api('GET', 'games', { as: ann.token })).status, 200);
    const flag = (await manage()).flags.find((entry) => entry.name === 'CheatingBob' && /^tampered/.test(entry.text));
    check('flagged', Boolean(flag), true);
    await call('POST', `/api/manage/moderation/flags/${flag.id}`, { key: true, body: { action: 'dismiss' } });
    check('dismissing the flag unlocks', (await api('GET', 'games', { as: bob.token })).status, 200);
    check('deleting a sample', [(await call('DELETE', `/api/manage/samples/${item.id}`, { key: true })).status, (await manage()).samples.length, fs.existsSync(path.join(data, 'samples', `${item.id}.sample`))], [200, 0, false]);
    check('not without the key', (await call('DELETE', `/api/manage/samples/${item.id}`)).status, 403);
  } finally {
    server.kill();
    await new Promise((resolve) => server.once('exit', resolve));
  }
}

// A game that goes on without its protection, and a day passing.
async function quiet() {
  const lib = (name) => require(path.join(NODE, 'lib', `${name}.js`));
  const guard = lib('playguard');
  const moderation = lib('moderation');
  const samples = lib('samples');
  const account = lib('accounts').login('QuietQuinn', 'test-password', '127.0.0.1', 'signup').account;
  const real = Date.now;
  let ahead = 0;
  Date.now = () => real() + ahead;
  try {
    const game = (program) => guard.start({ userId: account.userId, name: account.name }, { platform: 'win32', files: {}, program });
    await game(OURS);
    check('fine at first', guard.kicks([account.userId]), []);
    ahead += 101000;
    check('then it has gone quiet', guard.kicks([account.userId]).map((kick) => kick.userId), [account.userId]);
    guard.kicks([account.userId]);
    check('once is no lock', moderation.activeBan(account.userId), null);
    await game(OURS); ahead += 101000; guard.kicks([account.userId]);
    check('nor twice', moderation.activeBan(account.userId), null);
    await game(OURS); ahead += 101000; guard.kicks([account.userId]);
    const lock = moderation.activeBan(account.userId);
    check('the third time is, for a day', [lock.lock, Math.round((Date.parse(lock.until) - Date.parse(lock.at)) / 3600000), / locked until /.test(moderation.banText(lock))], [true, 24, true]);
    await game(undefined); ahead += 101000;
    check('an older launcher is let be', guard.kicks([account.userId]), []);

    // The Windows game with a phone's word.
    const anticheat = lib('anticheat');
    const poser = lib('accounts').login('PosingPete', 'test-password', '127.0.0.1', 'signup').account;
    const body = (system) => JSON.stringify({ events: [], players: [poser.userId], systems: { [poser.userId]: system } });
    const look = (system) => guard.kicks(anticheat.players(body(system)), anticheat.systems(body(system))).length;
    const flags = () => moderation.overview().flags.filter((flag) => flag.userId === poser.userId).map((flag) => flag.text);
    guard.exempt(poser.userId, 'android');
    check('a phone', [look('Android'), look(''), flags()], [0, 0, []]);
    check('a Windows game that says it is one', [look('Win32'), flags().length], [0, 1]);
    moderation.setSettings({ protection: true });
    check('kicked where the protection is required', [look('Win32'), look('Win32'), flags().length], [1, 1, 1]);
    guard.exempt(poser.userId, 'android');
    check('a real phone is not', look('Android'), 0);
    moderation.setSettings({ protection: false });

    const from = { userId: 5, name: 'Somebody', platform: 'win32' };
    const keep = (text) => samples.keep(from, { kind: 'code', name: '', sha256: sha256(text) }, zlib.gzipSync(text));
    await keep('one');
    ahead += 23 * 3600 * 1000;
    await keep('two');
    check('both there', samples.all().length, 2);
    ahead += 2 * 3600 * 1000;
    check('a day later the first is gone', [samples.all().length, fs.readdirSync(path.join(data, 'samples')).length], [1, 2]);
    check('too big', (await samples.keep(from, { kind: 'code', sha256: sha256('x') }, zlib.gzipSync(Buffer.alloc(samples.MAX_RAW + 1)))).status, 400);
  } finally {
    Date.now = real;
  }
}

overHttp().then(quiet).catch((error) => { failed += 1; console.log(error); }).finally(() => {
  fs.rmSync(root, { recursive: true, force: true });
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
