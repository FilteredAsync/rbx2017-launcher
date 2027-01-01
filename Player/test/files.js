'use strict';

// The game files (src/game/files.cpp) against a server of its own, with made-up
// files: a first download, one that breaks off, "what changed" packages, a
// damaged download and folder, and a file that wants out of its folder.
//   node Player/test/files.js <radon-test program> [port]

const { spawnSync, spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const PROGRAM = path.resolve(process.argv[2]);
const PORT = Number(process.argv[3]) || 18221;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'radon-files-'));
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
let good = 0;
let bad = 0;
function check(name, ok, seen) {
  if (ok) { good += 1; return; }
  bad += 1;
  console.log(`FAIL ${name}\n${seen || ''}`);
}

function tar(files) {
  const parts = [];
  const add = (name, bytes, type) => {
    const head = Buffer.alloc(512);
    head.write(name, 0, 100); head.write('0000644\0', 100); head.write('0000000\0', 108); head.write('0000000\0', 116);
    head.write(`${bytes.length.toString(8).padStart(11, '0')}\0`, 124); head.write('00000000000\0', 136); head.write('        ', 148); head.write(type, 156); head.write('ustar\0' + '00', 257);
    head.write(`${head.reduce((sum, b) => sum + b, 0).toString(8).padStart(6, '0')}\0 `, 148);
    parts.push(head, bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512));
  };
  for (const [name, data] of Object.entries(files)) {
    const bytes = Buffer.from(data);
    if (Buffer.byteLength(name) > 100) add('././@LongLink', Buffer.from(`${name}\0`), 'L');
    add(name.slice(0, 100), bytes, '0');
  }
  parts.push(Buffer.alloc(1024));
  return zlib.zstdCompressSync(Buffer.concat(parts));
}

const noise = (seed, size) => { const out = Buffer.alloc(size); let h = Buffer.from(seed); for (let at = 0; at < size; at += 32) { h = crypto.createHash('sha256').update(h).digest(); h.copy(out, at); } return out; };
const long = `Client/content/${'deep/'.repeat(30)}file.txt`;
const one = { 'Client/RobloxPlayerBeta.exe': noise('exe', 300000), 'Client/fmod.dll': noise('fmod', 70000), 'Client/AppSettings.xml': '<a/>', 'Client/content/old.txt': 'goes', 'Client/content/same.bin': noise('same', 2500000), [long]: 'long names' };
const two = Object.assign({}, one, { 'Client/RobloxPlayerBeta.exe': noise('exe2', 310000), 'Client/content/new file.txt': 'new' });
delete two['Client/content/old.txt'];
const contents = (files) => Object.fromEntries(Object.entries(files).map(([name, data]) => [name, sha(Buffer.from(data))]));
const versionOf = (files) => sha(JSON.stringify(contents(files))).slice(0, 12);
const [v1, v2] = [versionOf(one), versionOf(two)];

const served = {};
function offer(files, deltas) {
  const put = (name, bytes) => { served[name] = { bytes, etag: `"${sha(bytes).slice(0, 8)}"` }; return { file: name, size: bytes.length, sha256: sha(bytes) }; };
  const list = { version: versionOf(files), size: 1, sha256: '0'.repeat(64), package: put('game-files.tar.zst', tar(files)), deltas: {} };
  for (const [from, delta] of Object.entries(deltas || {})) list.deltas[from] = put(`game-files-from-${from}.tar.zst`, delta);
  served['game-files.json'] = { bytes: Buffer.from(JSON.stringify(list)) };
}
let breaks = 0; // that many answers end early
let damage = false;
const asked = [];
const server = http.createServer((request, response) => {
  const entry = served[request.url.replace('/download/', '')];
  asked.push(`${request.url} ${request.headers.range || ''}`);
  if (!entry) { response.writeHead(404); response.end(); return; }
  let bytes = entry.bytes;
  const range = /^bytes=(\d+)-$/.exec(request.headers.range || '');
  const from = range && request.headers['if-range'] === entry.etag ? Number(range[1]) : 0;
  if (damage && /zst$/.test(request.url)) { bytes = Buffer.from(bytes); bytes[bytes.length - 9] ^= 1; }
  response.writeHead(from ? 206 : 200, Object.assign({ 'Content-Length': bytes.length - from }, entry.etag ? { ETag: entry.etag } : {}));
  if (breaks > 0 && /zst$/.test(request.url)) { breaks -= 1; response.write(bytes.subarray(from, from + Math.floor((bytes.length - from) / 2)), () => setTimeout(() => response.destroy(), 50)); return; }
  response.end(bytes.subarray(from));
});

function run(...todo) {
  return new Promise((resolve) => {
    const child = spawn(PROGRAM, ['files', `http://127.0.0.1:${PORT}`, ...todo], { env: Object.assign({}, process.env, { RADON_TEST_DATA: path.join(root, 'data'), RADON_TEST_ROOT: root }) });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.on('exit', () => resolve(out));
  });
}
function same(files) {
  const found = {};
  (function look(dir, rel) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { if (e.isDirectory()) look(path.join(dir, e.name), `${rel}/${e.name}`); else found[`${rel}/${e.name}`] = sha(fs.readFileSync(path.join(dir, e.name))); } })(path.join(root, 'Client'), 'Client');
  const want = contents(files);
  return JSON.stringify(Object.keys(found).sort().map((k) => [k, found[k]])) === JSON.stringify(Object.keys(want).sort().map((k) => [k, want[k]]));
}

(async () => {
  await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
  let out = await run('check', 'get');
  check('no list', /check unknown .*no game files to hand out/.test(out) && /get failed/.test(out), out);
  offer(one);
  out = await run('check', 'get', 'check');
  check('first download', /check damaged/.test(out) && /get ok .*"via":"package"/.test(out) && new RegExp(`check current installed=${v1}`).test(out) && same(one), out);

  const delta = (changed, info) => tar(Object.assign({ '.delta.json': JSON.stringify(Object.assign({ from: v1, to: v2, removed: ['Client/content/old.txt', '../outside.txt', 'config/client-files.json'], contents: contents(two) }, info)) }, changed));
  const changed = { 'Client/RobloxPlayerBeta.exe': two['Client/RobloxPlayerBeta.exe'], 'Client/content/new file.txt': 'new' };
  fs.writeFileSync(path.join(root, 'Client', 'content', 'mine.txt'), 'not part of it');
  offer(two, { [v1]: delta(changed) });
  out = await run('check', 'get', 'check');
  check('what changed', /check outdated/.test(out) && /"via":"delta"/.test(out) && /check current/.test(out) && same(two) && fs.existsSync(path.join(root, 'config', 'client-files.json')), out);

  fs.writeFileSync(path.join(root, 'Client', 'fmod.dll'), 'broken');
  out = await run('check', 'get');
  check('a damaged folder gets the whole package', /check damaged/.test(out) && /"via":"package"/.test(out) && same(two), out);

  offer(one, { [v2]: delta({}, { from: v2, to: v1, contents: contents(one), removed: [] }) });
  out = await run('get');
  check('a small update that does not fit', /"via":"package"/.test(out) && same(one), out);

  offer(two); asked.length = 0; breaks = 2;
  out = await run('get');
  check('it goes on where it broke off', /get ok/.test(out) && /retry=2/.test(out) && same(two) && asked.filter((line) => /bytes=\d+/.test(line)).length === 2, out + asked.join('\n'));

  offer(one); breaks = 9;
  const first = run('stop:900');
  out = await first;
  check('cancelled, the part stays', /get cancelled/.test(out) && same(two) && fs.existsSync(path.join(root, 'downloads', 'game-files.tar.zst.part')), out);
  breaks = 0; asked.length = 0;
  out = await run('get');
  check('and is used the next time', /get ok/.test(out) && /bytes=\d+/.test(asked.join()) && same(one), out + asked.join('\n'));

  offer(two); damage = true;
  out = await run('get');
  check('a damaged download changes nothing', /get failed The download was damaged/.test(out) && same(one), out);
  damage = false;

  offer(Object.assign({}, two, { 'Client/../../evil.txt': 'x' }));
  out = await run('get');
  check('a name that leads out', /get failed Could not unpack/.test(out) && same(one) && !fs.existsSync(path.join(root, '..', 'evil.txt')), out);

  offer(two);
  const held = spawn(process.execPath, ['-e', `const fs=require('fs');process.chdir(${JSON.stringify(path.join(root, 'Client'))});console.log('held');setTimeout(()=>{},60000)`], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve) => held.stdout.once('data', resolve));
  out = await run('get', 'check');
  check('a folder in use: the new files go over the old ones', process.platform !== 'win32' || (/get ok/.test(out) && /check current/.test(out)), out);
  held.kill();

  server.close();
  await new Promise((resolve) => setTimeout(resolve, 300));
  out = await run('check');
  check('no server', /check unknown .*Could not reach/.test(out), out);
  console.log(`${good} right, ${bad} wrong`);
  fs.rmSync(root, { recursive: true, force: true });
  process.exit(bad ? 1 : 0);
})();
