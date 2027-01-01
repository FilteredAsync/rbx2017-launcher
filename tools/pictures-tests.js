'use strict';

// Checks the pictures of items and avatars: cutting off empty borders
// (lib/picturework.js), item pictures and how they are renewed (lib/thumbs.js),
// head shots (lib/avatarstore.js), how long the website keeps a picture, drawing
// with the engine (lib/painter.js, a small stand-in answers for RCC) and the
// addresses on a real server on a port of its own. In folders of its own;
// nothing is asked of Roblox.
//   node tools/pictures-tests.js

const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const NODE = path.join(__dirname, '..', 'Webserver', 'node');
const pictures = require(path.join(NODE, 'lib', 'pictures.js'));

// A clear picture with a filled box on it: [x0, y0, x1, y1].
function drawing(width, height, box, color = [200, 40, 40, 255]) {
  const data = Buffer.alloc(width * height * 4);
  for (let y = box[1]; y < box[3]; y++) for (let x = box[0]; x < box[2]; x++) data.set(color, (y * width + x) * 4);
  return pictures.encode({ width, height, data });
}

// --- the stand-in for RCC (this file started again with a port) ----------------------------------

if (process.argv[2] === '--engine') {
  const note = (text) => fs.appendFileSync(process.env.ENGINE_LOG, `${text}\n`);
  const mode = () => { try { return fs.readFileSync(process.env.ENGINE_MODE, 'utf8'); } catch (error) { return ''; } };
  note(`start ${process.argv.slice(4).join(' ')}`);
  http.createServer((request, response) => {
    const parts = [];
    request.on('data', (part) => parts.push(part));
    request.on('end', () => {
      const text = Buffer.concat(parts).toString('utf8');
      const job = /return picture\((.*)\)/.exec(text)[1];
      note(`job ${job}`);
      if (/key/i.test(job)) note('A KEY WAS SENT');
      const now = mode();
      if (now === 'crash') { fs.writeFileSync(process.env.ENGINE_MODE, ''); process.exit(1); }
      const views = [...job.matchAll(/kind="(\w+)"/g)].map((match) => match[1]);
      // Something wide reaches the edge of the first view, something huge that
      // of the second one too.
      const wide = (now === 'wide' && views.length > 1) || (now === 'huge' && /far=(14|24)\b/.test(job));
      const box = (kind) => (kind === 'full' && wide ? [0, 60, 200, 120] : [70, 50, 130, 150]);
      const values = [now === 'less' ? 'hats=0 clothes=0 parts=0' : 'hats=9 clothes=9 parts=9', ...views.map((kind) => drawing(200, 200, box(kind)).toString('base64'))];
      setTimeout(() => {
        response.writeHead(200, { 'Content-Type': 'text/xml' });
        response.end(now === 'error' ? '<f><faultstring>it broke</faultstring></f>' : `<e>${values.map((value) => `<ns1:LuaValue><ns1:value>${value}</ns1:value></ns1:LuaValue>`).join('')}</e>`);
      }, now === 'slow' ? 1500 : 20);
    });
  }).listen(Number(process.argv[3]), '127.0.0.1');
  return;
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-pictures-'));
process.env.RBX2017_ROOT = root;
for (const dir of ['config', 'cache', 'downloads', 'Webserver/node/data', 'Webserver/node/logs', 'Webserver/www', 'Server/content/places']) fs.mkdirSync(path.join(root, dir), { recursive: true });

const lib = (name) => require(path.join(NODE, 'lib', name));
const picturework = lib('picturework.js');
const assets = lib('assets.js');
const thumbs = lib('thumbs.js');
const avatarStore = lib('avatarstore.js');
const platform = lib('platform.js');
const painter = lib('painter.js');
const avatar = lib('avatar.js');

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(test, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const value = await test();
    if (value) return value;
    await wait(50);
  }
  return null;
}
const sizeOf = (bytes) => { const picture = bytes && pictures.decode(bytes); return picture ? [picture.width, picture.height] : null; };
// How much of a picture's width and height is filled, in percent.
function filled(bytes) {
  const picture = pictures.decode(bytes);
  for (let i = 3; i < picture.data.length; i += 4) if (picture.data[i] < 40) picture.data[i] = 0; // faint ones at an edge
  const box = pictures.used(picture);
  return box && [Math.round((100 * (box.x1 - box.x0)) / picture.width), Math.round((100 * (box.y1 - box.y0)) / picture.height)];
}

// Smaller, and still sharp: a black line on white, and edges stay solid.
function shrinking() {
  const line = { width: 300, height: 300, data: Buffer.alloc(300 * 300 * 4, 255) };
  for (let y = 0; y < 300; y++) for (let x = 150; x < 154; x++) line.data.fill(0, (y * 300 + x) * 4, (y * 300 + x) * 4 + 3);
  const small = pictures.shrink(line, 100);
  const at = (x, y) => small.data[(y * 100 + x) * 4];
  check('a thin line stays dark', [at(48, 50) > 230, at(50, 50) < 40, at(53, 50) > 230], [true, true, true]);
  check('solid to the edge', [0, 99].every((x) => [0, 99].every((y) => small.data[(y * 100 + x) * 4 + 3] === 255)), true);
  const past = pictures.shrink(line, 100, { left: -300, top: 0, edge: 600 });
  check('empty past the edge', [past.data[(20 * 100 + 40) * 4 + 3], past.data[(20 * 100 + 60) * 4 + 3], past.data[(70 * 100 + 60) * 4 + 3]], [0, 255, 0]);
}

// --- cutting --------------------------------------------------------------------------------------

async function cutting() {
  const small = drawing(700, 700, [300, 250, 500, 450]);
  const [large, less] = await picturework.cut(small, [420, 150], { margin: 0.04, most: 2 });
  check('two sizes', [sizeOf(large), sizeOf(less)], [[420, 420], [150, 150]]);
  check('at most twice as big', filled(large), [57, 57]);
  check('to the edge, with some room', filled((await picturework.cut(drawing(700, 700, [100, 200, 500, 400]), [420], { margin: 0.04, most: 2 }))[0]), [93, 47]);
  check('a full one stays', filled((await picturework.cut(drawing(700, 700, [0, 0, 700, 700]), [420], {}))[0]), [100, 100]);
  check('an empty one stays', filled((await picturework.cut(drawing(100, 100, [0, 0, 0, 0]), [50], {}))[0]), null);
  check('no picture', await picturework.cut(Buffer.from('this is no picture at all, not even close to one'), [420], {}), null);
  check('a page too big', await picturework.small(pictures.encode({ width: 5000, height: 2, data: Buffer.alloc(40000) }), [150]), null);

  const view = { keep: 0.7, whole: true };
  const inside = await picturework.finish(drawing(1000, 1000, [400, 300, 600, 700]), [420], view);
  check('a character that fits', [inside.touches, filled(inside.pictures[0])], [false, [29, 57]]);
  const over = await picturework.finish(drawing(1000, 1000, [0, 300, 900, 700]), [420], view);
  check('wings over the edge', over, { touches: true, pictures: null });
  const [again] = (await picturework.finish(drawing(1000, 1000, [100, 300, 900, 700]), [420], { keep: 0.4, most: 2.6 })).pictures;
  check('and with a wider view', filled(again), [96, 48]);
  // Higher than the usual square, and still inside the picture.
  const [tall] = (await picturework.finish(drawing(1000, 1000, [400, 20, 600, 790]), [420], { keep: 0.7, most: 3 })).pictures;
  const box = pictures.used(pictures.decode(tall));
  check('a tall hat is not cut off', [box.y0 > 0, box.y1 < 420], [true, true]);
  check('nothing drawn', await picturework.finish(drawing(100, 100, [0, 0, 0, 0]), [50], view), null);

  // Copies of game pictures: in the picture's own shape, as JPEG unless something shows through.
  const noise = (width, height, alpha = 255) => {
    const data = require('crypto').randomBytes(width * height * 4);
    for (let i = 3; i < data.length; i += 4) data[i] = alpha;
    return pictures.encode({ width, height, data });
  };
  const shape = (bytes) => { const read = pictures.read(bytes); return read && [read.type, read.width, read.height]; };
  check('copies of a wide picture', (await picturework.copies(noise(800, 450), [256, 512])).map(shape), [['jpg', 256, 144], ['jpg', 512, 288]]);
  check('a small picture is not made bigger', (await picturework.copies(noise(100, 300), [256, 512])).map(shape), [['jpg', 85, 256], ['jpg', 100, 300]]);
  check('a see-through one stays a PNG', (await picturework.copies(noise(600, 600, 100), [256])).map(shape), [['png', 256, 256]]);
  const gamethumbs = lib('gamethumbs.js');
  const big = noise(700, 700);
  const first = gamethumbs.save('77', big).version;
  const [little, large2, twice] = await Promise.all([gamethumbs.copy('77', 256), gamethumbs.copy('77', 5000), gamethumbs.copy('77', 200)]);
  const weight = (one) => fs.statSync(one.file).size;
  check('the copy a game card gets', [little.type, weight(little) < big.length / 4, twice.file === little.file, shape(fs.readFileSync(large2.file))], ['image/jpeg', true, true, ['jpg', 512, 512]]);
  fs.utimesSync(gamethumbs.get('77').file, new Date(), new Date(first + 5000));
  const newer = await gamethumbs.copy('77', 256);
  check('a new picture gets new copies', [newer.version > first, newer.file !== little.file, fs.readdirSync(path.dirname(newer.file)).filter((name) => name.startsWith('77-')).length <= 4], [true, true, true]);
  gamethumbs.save('78', drawing(50, 50, [0, 0, 50, 50]));
  check('a small file is sent as it is', (await gamethumbs.copy('78', 256)).file, gamethumbs.get('78').file);
  check('no picture, no copy', await gamethumbs.copy('79', 256), null);

  // The whole avatar, small: made after it was first asked for.
  const avatars = lib('avatarstore.js');
  avatars.saveImage('88', drawing(420, 420, [100, 20, 300, 400]));
  const before = shape(avatars.imageFor('88', 60));
  for (let i = 0; i < 60 && shape(avatars.imageFor('88', 60))[1] === 420; i++) await new Promise((done) => setTimeout(done, 50));
  check('a small avatar', [before, shape(avatars.imageFor('88', 60)), shape(avatars.imageFor('88', 420)), shape(avatars.imageFor('88'))], [['png', 420, 420], ['png', 60, 60], ['png', 420, 420], ['png', 420, 420]]);
}

// --- item pictures -------------------------------------------------------------------------------

const cacheFile = (name) => path.join(root, 'cache', 'thumbs', name);

async function items() {
  const asked = [];
  let now = 0;
  let most = 0;
  const source = drawing(700, 700, [300, 300, 500, 500]);
  assets.httpGetJson = async (url) => {
    asked.push(url.replace(/^https:\/\/thumbnails\.roblox\.com\/v1\/(\w+).*?Ids=(\d+).*size=(\d+x\d+).*$/, '$1 $2 $3'));
    return { data: [{ state: 'Completed', imageUrl: 'https://example.test/picture.png' }] };
  };
  assets.httpGet = async () => {
    now += 1;
    most = Math.max(most, now);
    await wait(20);
    now -= 1;
    return { status: 200, body: source };
  };
  const hat = await thumbs.thumbnail('asset', '1001', 420, 420, 8);
  check('a hat', [hat.ok, Boolean(hat.soon), sizeOf(hat.bytes), filled(hat.bytes)], [true, false, [420, 420], [57, 57]]);
  check('from the 700 px picture', asked, ['assets 1001 700x700']);
  const less = async (edge) => sizeOf((await thumbs.thumbnail('asset', '1001', edge, edge, 8)).bytes)[0];
  check('its small ones', [await less(110), await less(150), await less(180), await less(250), await less(300)], [150, 150, 250, 250, 420]);
  check('asked for once', asked.length, 1);

  asked.length = 0;
  for (const [id, type] of [['1002', 18], ['1003', 2], ['1004', 0]]) check(`type ${type} as on Roblox`, (await thumbs.thumbnail('asset', id, 420, 420, type)).bytes.equals(source), true);
  check('at the size asked for', asked, ['assets 1002 420x420', 'assets 1003 420x420', 'assets 1004 420x420']);

  // Pictures cut before 3.1.0 stay until the sharper one is there.
  const soft = drawing(420, 420, [10, 10, 410, 410]);
  for (const size of [420, 150]) fs.writeFileSync(cacheFile(`asset-1050-cut2-${size}.png`), soft);
  const kept = await thumbs.thumbnail('asset', '1050', 420, 420, 8);
  check('the old cut one first', [kept.bytes.equals(soft), kept.soon], [true, true]);
  await until(() => fs.existsSync(cacheFile('asset-1050-cut3-150.png')) && !fs.existsSync(cacheFile('asset-1050-cut2-150.png')));
  const sharper = await thumbs.thumbnail('asset', '1050', 420, 420, 8);
  check('then the new one', [sharper.bytes.equals(soft), Boolean(sharper.soon), fs.existsSync(cacheFile('asset-1050-cut2-420.png'))], [false, false, false]);

  // A page of items with pictures from before.
  asked.length = 0;
  most = 0;
  const old = drawing(150, 150, [70, 70, 80, 80]);
  const ids = Array.from({ length: 9 }, (_, i) => String(1100 + i));
  for (const id of ids) fs.writeFileSync(cacheFile(`asset-${id}-150x150.png`), old);
  const page = await Promise.all(ids.map((id) => thumbs.thumbnail('asset', id, 420, 420, 41)));
  check('three are new at once', page.map((one) => Boolean(one.soon)), [false, false, false, true, true, true, true, true, true]);
  check('the others from before', page.slice(3).every((one) => one.bytes.equals(old)), true);
  check('three questions, or the next has begun', asked.length === 3 || asked.length === 4, true);
  most = 0;
  await until(() => fs.existsSync(cacheFile('asset-1104-cut3-420.png')));
  check('then one after the other', [most, asked.length], [1, 5]);

  // Packages: Roblox's picture until the engine has drawn one.
  let draws = 0;
  let able = false;
  thumbs.setFigures({ on: () => able, draw: async () => { draws += 1; return drawing(420, 420, [100, 20, 320, 400]); } });
  check('a package', Boolean((await thumbs.thumbnail('bundle', '77', 420, 420)).soon), false);
  able = true;
  check('a better one soon', Boolean((await thumbs.thumbnail('bundle', '77', 420, 420)).soon), true);
  await until(() => fs.existsSync(cacheFile('bundle-77-figure3-150.png')));
  const figure = await thumbs.thumbnail('bundle', '77', 420, 420);
  check('drawn once', [Boolean(figure.soon), draws, filled(figure.bytes)], [false, 1, [52, 90]]);

  // What Roblox sends is no PNG this can read: the old way.
  const broken = Buffer.concat([source.subarray(0, 60), Buffer.alloc(40)]);
  assets.httpGet = async () => ({ status: 200, body: broken });
  check('one that cannot be read', (await thumbs.thumbnail('asset', '1200', 420, 420, 8)).bytes.equals(broken), true);
}

// --- item files --------------------------------------------------------------------------------------

function itemFiles() {
  const rbxbinary = lib('rbxbinary.js');
  const rbxm = lib('rbxm.js');
  const xml = (link) => Buffer.from(`<roblox version="4"><Item class="SpecialMesh" referent="A"><Properties><string name="Name">Mesh</string><Content name="MeshId"><url>${link}</url></Content><Content name="TextureId"><url>rbxassetid://5</url></Content></Properties></Item></roblox>`);
  const linkOf = (bytes) => /name="MeshId"><url>([^<]*)</.exec(bytes.toString('latin1'))[1];
  const https = 'https://www.roblox.com/asset/?id=123';
  check('https in an XML model', linkOf(rbxbinary.xmlFor2017(xml(https))), 'http://www.roblox.com/asset/?id=123');
  const plain = xml('http://www.roblox.com/asset/?id=123');
  check('http stays', rbxbinary.xmlFor2017(plain) === plain, true);
  const other = xml('https://example.test/asset/?id=123');
  check('other addresses stay', rbxbinary.xmlFor2017(other) === other, true);

  const made = rbxbinary.fromXml(xml(https));
  const binary = Buffer.isBuffer(made) ? made : made.bytes;
  const fixed = rbxbinary.modelFor2017(binary);
  check('and in a binary one', linkOf(Buffer.from(rbxbinary.toXml(fixed).xml || rbxbinary.toXml(fixed))), 'http://www.roblox.com/asset/?id=123');
  check('only once', rbxbinary.modelFor2017(fixed) === fixed, true);

  // The newest files: Content values under other names. Written here as a chunk
  // of its own in place of MeshId.
  const newest = rbxbinary.reader.chunks(binary);
  const at = newest.find((part) => part.name === 'PROP' && rbxbinary.reader.chunkData(binary, part).includes('MeshId'));
  const data = rbxbinary.reader.chunkData(binary, at);
  const u32 = (value) => { const bytes = Buffer.alloc(4); bytes.writeUInt32LE(value, 0); return bytes; };
  const text = (value) => Buffer.concat([u32(value.length), Buffer.from(value)]);
  // one address (source type 1, written big-endian and zigzag), no objects
  const content = Buffer.concat([data.subarray(0, 4), text('MeshContent'), Buffer.from([0x22, 0, 0, 0, 2]), u32(1), text('rbxassetid://777'), u32(0), u32(0)]);
  const chunk = Buffer.concat([Buffer.from('PROP'), u32(0), u32(content.length), u32(0), content]);
  const newer = Buffer.concat([binary.subarray(0, at.start - 16), chunk, binary.subarray(at.end)]);
  const sameNames = rbxbinary.modelFor2017(newer);
  const read = rbxbinary.toXml(sameNames);
  check('a mesh in a newest file', [/MeshContent/.test(String(rbxbinary.toXml(newer).xml)), linkOf(Buffer.from(read.xml))], [true, 'rbxassetid://777']);
  check('its file for the preview', lib('modelreader.js').read(sameNames)[0].props.MeshId, 'rbxassetid://777');

  const mesh = (id) => ({ name: 'M', bodyPart: 1, meshId: BigInt(id), baseTextureId: 0n, overlayTextureId: 0n });
  const meshes = rbxm.characterMeshXml([mesh(0), mesh(55)]);
  check('body parts without an R6 shape are left out', [meshes.kept, meshes.skipped, /MeshId">0</.test(meshes.xml)], [1, 0, false]);
}

// --- head shots ------------------------------------------------------------------------------------------

const LOOK = { avatarType: 'R6', bodyColors: Object.fromEntries(avatarStore.COLOR_KEYS.map((key) => [key, 194])), assets: [{ id: '41', typeId: 8, name: 'A hat' }] };

async function heads() {
  const body = drawing(420, 420, [150, 20, 270, 400]);
  const head = drawing(420, 420, [60, 60, 360, 420], [40, 40, 200, 255]);
  check('no picture yet', avatarStore.headFor('501'), null);
  avatarStore.saveImage('501', body);
  check('the whole one until there is a head', [avatarStore.hasHead('501'), avatarStore.headFor('501').equals(body)], [false, true]);
  check('saved', await avatarStore.saveHead('501', head), { ok: true });
  check('large and small', [sizeOf(avatarStore.headFor('501')), sizeOf(avatarStore.headFor('501', 48)), sizeOf(avatarStore.headFor('501', 420))], [[420, 420], [150, 150], [420, 420]]);
  check('no picture is refused', (await avatarStore.saveHead('501', Buffer.concat([head.subarray(0, 40), Buffer.alloc(60)]))).error, 'this PNG could not be read');
  check('nor another user\'s folder', (await avatarStore.saveHead('../501', head)).error, 'bad user ID');
  // A launcher from before sends only the whole one of a new look.
  const file = path.join(root, 'Webserver', 'node', 'data', 'avatar-images', '501-head.png');
  const before = new Date(Date.now() - 3600000);
  fs.utimesSync(file, before, before);
  check('a head of an older look is not shown', avatarStore.headFor('501').equals(body), true);
}

// --- drawing with the engine -----------------------------------------------------------------------------------

// A zip with one stored file, as downloads/game-files.zip has the shaders.
function zipOf(name, data) {
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  const entry = Buffer.alloc(46);
  entry.writeUInt32LE(0x02014b50, 0);
  entry.writeUInt32LE(data.length, 20);
  entry.writeUInt32LE(data.length, 24);
  entry.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + name.length, 12);
  end.writeUInt32LE(30 + name.length + data.length, 16);
  return Buffer.concat([local, Buffer.from(name), data, entry, Buffer.from(name), end]);
}

async function drawingThem() {
  const log = path.join(root, 'engine.log');
  const mode = path.join(root, 'engine.mode');
  const setMode = (text) => fs.writeFileSync(mode, text);
  const lines = () => { try { return fs.readFileSync(log, 'utf8').split('\n').filter(Boolean); } catch (error) { return []; } };
  const count = (start) => lines().filter((line) => line.startsWith(start)).length;
  const started = [];
  const running = () => started.filter((child) => child.exitCode === null && child.signalCode === null).length;
  fs.writeFileSync(path.join(root, 'config', 'host-key.txt'), 'pictures-tests-key');

  check('off without the web server', [painter.on(), painter.state().possible, await painter.figure({ shirt: '5' })], [false, false, null]);
  // This PC stands in for the Linux server.
  Object.assign(platform, {
    WINDOWS: false,
    wineProblem: () => null,
    wineEnv: (env) => env,
    processMemoryMB: () => 300,
    killTree: (pid) => { try { process.kill(pid); } catch (error) { /* gone */ } },
    spawnExe: (exe, args) => {
      const child = spawn(process.execPath, [__filename, '--engine', ...args], { env: Object.assign({}, process.env, { ENGINE_LOG: log, ENGINE_MODE: mode }), stdio: 'ignore' });
      started.push(child);
      return child;
    },
  });
  lib('rccpatch.js').apply = () => {};
  fs.symlinkSync = () => {};
  os.freemem = () => 8e9;
  os.loadavg = () => [0, 0, 0];
  painter.start({ port: 80, typeOf: (id) => ({ 61: 8, 62: 28 }[id] || 0) });
  check('without the program', painter.state().why, 'Server/RCCService.exe is missing.');
  fs.writeFileSync(path.join(root, 'Server', 'RCCService.exe'), 'stand-in');
  check('without the game files', [await until(() => /game-files/.test(painter.state().why || '')), painter.on()], [true, false]);
  fs.writeFileSync(path.join(root, 'downloads', 'game-files.zip'), zipOf('Client/shaders/shaders_glsl.pack', Buffer.from('RBXS and so on')));
  painter.set({});
  check('with them', [await until(() => painter.on()), painter.state().why], [true, null]);

  // A save: both pictures, a few seconds later.
  avatarStore.set('601', LOOK);
  check('waiting', [painter.soon('601'), painter.current('601')], [true, false]);
  await until(() => painter.current('601'));
  check('drawn', [painter.current('601'), painter.soon('601'), sizeOf(avatarStore.imageFor('601')), sizeOf(avatarStore.headFor('601')), sizeOf(avatarStore.headFor('601', 48))],
    [true, false, [420, 420], [420, 420], [150, 150]]);
  check('one program, without a place or a key', [count('start'), lines()[0], count('A KEY')], [1, lines()[0].includes('-PlaceId:0') && lines()[0], 0]);
  check('counted', painter.state().drawn, 1);

  // It is no game server: not in the numbers on /manage, and one that a killed
  // web server left is found and ended. A program with its old number is not.
  const engine = started[0];
  Object.assign(platform, {
    processName: (pid) => (pid === engine.pid && engine.exitCode === null && engine.signalCode === null ? 'RCCService.exe' : null),
    commandLine: (pid) => (pid === engine.pid ? engine.spawnargs : []),
    ownMemoryMB: (pid) => (pid === engine.pid ? 250 : null),
    processesNamed: () => [{ pid: engine.pid, bytes: 1 }, { pid: 1, bytes: 2 }],
  });
  const painterprocess = lib('painterprocess.js');
  check('found from outside', [painterprocess.pid() === engine.pid, painterprocess.memoryMB(), lib('hoststats.js').gameServers()], [true, 250, [{ pid: 1, bytes: 2 }]]);
  const port = JSON.parse(fs.readFileSync(path.join(root, 'cache', 'painter', 'running.json'), 'utf8')).port;
  painterprocess.note(engine.pid, port + 1);
  check('not another program', [painterprocess.pid(), painterprocess.memoryMB(), lib('hoststats.js').gameServers().length], [null, 0, 2]);
  painterprocess.note(engine.pid, port);
  painterprocess.stop();
  await until(() => running() === 0);
  check('ended from outside', [running(), painterprocess.pid()], [0, null]);

  // Clothes made here that wait for an admin are not in the picture everybody sees.
  const userassets = lib('userassets.js');
  const real = [userassets.known, userassets.file];
  userassets.known = (id) => /^2130/.test(id);
  userassets.file = (id) => (id === '2130000002' ? { file: 'x', open: true } : null);
  const poses = [];
  const pose = avatar.pose;
  avatar.pose = (id, look) => { poses.push(look.assets.map((asset) => asset.id)); return pose(id, look); };
  avatarStore.set('607', Object.assign({}, LOOK, { assets: [{ id: '2130000001', typeId: 11, name: 'Waits' }, { id: '2130000002', typeId: 12, name: 'Approved' }] }));
  await until(() => painter.current('607'));
  check('what waits is left out', [poses[0], avatarStore.get('607').assets.length], [['2130000002'], 2]);
  avatar.pose = pose;
  [userassets.known, userassets.file] = real;

  // It crashes: a new one, and the picture is made all the same.
  setMode('crash');
  avatarStore.set('602', LOOK);
  await until(() => painter.current('602'));
  check('after a crash', [painter.current('602'), count('start') - 1, running(), /^\S+ Avatar 602: /.test(painter.state().lastError)], [true, 2, 1, true]);

  // Changed while it was being drawn: the newer look counts.
  setMode('slow');
  const before = count('job');
  avatarStore.set('603', LOOK);
  await until(() => count('job') > before);
  avatarStore.set('603', Object.assign({}, LOOK, { avatarType: 'R15' }));
  await wait(2500);
  check('the older look is not kept', [avatarStore.imageFor('603'), painter.current('603')], [null, false]);
  setMode('');
  await until(() => painter.current('603'));
  check('the newer one is drawn', [painter.current('603'), avatarStore.drawn('603').look === avatarStore.get('603').updatedAt], [true, true]);

  // Wings: once more with a wider view.
  setMode('wide');
  const jobs = count('job');
  avatarStore.set('604', LOOK);
  await until(() => painter.current('604'));
  check('a second view', count('job') - jobs, 2);
  setMode('huge');
  const more = count('job');
  avatarStore.set('606', LOOK);
  await until(() => painter.current('606'));
  check('and a third one from further away', [count('job') - more, /far=40\b/.test(lines().pop())], [3, true]);

  // Something did not come: what the launcher drew stays for now.
  setMode('less');
  avatarStore.set('605', LOOK);
  const sent = drawing(420, 420, [150, 20, 270, 400]);
  avatarStore.saveImage('605', sent);
  const drawn = count('job');
  await until(() => count('job') > drawn);
  await wait(1000);
  check('an incomplete one waits', [avatarStore.imageFor('605').equals(sent), painter.current('605')], [true, false]);
  setMode('');

  // Clothes and packages.
  const [figure, none] = await Promise.all([painter.figure({ shirt: '2130000001', pants: 'x"}' }), painter.figure({ ids: ['63'] })]);
  check('a figure', [sizeOf(figure), none], [[420, 420], null]);
  check('a package by its numbers', sizeOf(await painter.figure({ ids: [61, { id: '62', typeId: 28 }] })), [420, 420]);
  setMode('error');
  check('a fault is no picture', [await painter.figure({ shirt: '7' }), /it broke/.test(painter.state().lastError)], [null, true]);
  setMode('');

  // The switch.
  const off = painter.set({ on: false });
  check('off', [off.on, off.possible, painter.on(), await painter.figure({ shirt: '7' })], [false, true, false, null]);
  await until(() => running() === 0);
  check('and nothing runs', [running(), JSON.parse(fs.readFileSync(path.join(root, 'Webserver', 'node', 'data', 'painter.json'), 'utf8')).on], [0, false]);
  const redraw = painter.set({ on: true, redraw: true });
  check('all of them again', [redraw.on, redraw.waiting >= 5, painter.current('601')], [true, true, false]);
  painter.stop();
  painter.set({ on: false });
}

// --- the website's edge -------------------------------------------------------------------------------

async function edge() {
  const { image } = await import(pathToFileURL(path.join(__dirname, '..', 'site', 'lib', 'edge.js')).href);
  const real = global.fetch;
  const bytes = drawing(10, 10, [2, 2, 8, 8]);
  const keeps = async (header, ...options) => {
    global.fetch = async () => new Response(bytes, { headers: { 'Content-Type': 'image/png', 'Cache-Control': header } });
    return (await image('https://example.test/picture', ...options)).maxAge;
  };
  try {
    check('kept as long as asked', [await keeps('public, max-age=86400', 604800, true), await keeps('public, max-age=600', 604800)], [604800, 604800]);
    check('one for now is kept shortly', [await keeps('public, max-age=600', 604800, true), await keeps('public, max-age=5', 300, true), await keeps('no-cache', 300, true)], [600, 5, 300]);
  } finally {
    global.fetch = real;
  }
}

// --- on a server ----------------------------------------------------------------------------------------------------

async function addresses() {
  const PORT = Number(process.env.TEST_PORT) || 18439;
  const base = `http://127.0.0.1:${PORT}`;
  const KEY = 'pictures-tests-key';
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-pictures-'));
  for (const dir of ['config', 'Webserver/node/data', 'Webserver/www', 'Server/content/places']) fs.mkdirSync(path.join(home, dir), { recursive: true });
  fs.writeFileSync(path.join(home, 'config', 'host-key.txt'), KEY);
  const server = spawn(process.execPath, [path.join(NODE, 'server.js')], {
    env: Object.assign({}, process.env, { RBX2017_ROOT: home, LEGACY_WEB_PORT: String(PORT), LEGACY_WEB_HTTPS_PORT: '0', LEGACY_WEB_HOSTS: '127.0.0.1' }), stdio: 'ignore',
  });
  const get = async (address, options) => {
    const response = await fetch(`${base}/${address}`, options);
    const bytes = Buffer.from(await response.arrayBuffer());
    let data = null;
    try { data = JSON.parse(bytes.toString('utf8')); } catch (error) { data = null; }
    return { status: response.status, bytes, data };
  };
  try {
    if (!await until(() => fetch(`${base}/api/launcher/games`).then(() => true, () => false))) throw new Error('the server did not start');
    const login = (await get('api/launcher/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'PictureTester', password: 'test-password', mode: 'signup' }) })).data;
    const id = login.account.userId;
    const headers = { Authorization: `Bearer ${login.token}`, 'Content-Type': 'image/png' };
    const body = drawing(420, 420, [150, 20, 270, 400]);
    const head = drawing(420, 420, [60, 60, 360, 420], [40, 40, 200, 255]);
    const send = (address, bytes, more = headers) => get(address, { method: 'POST', headers: more, body: bytes });
    check('nobody else\'s picture', (await send('api/launcher/avatar/image?head=1', head, { 'Content-Type': 'image/png' })).status, 401);
    check('no head without a picture', (await get(`avatar-thumbnail/image?userId=${id}&width=150&height=150&head=1`)).status, 404);
    const sent = await send('api/launcher/avatar/image', body);
    check('the whole one', [sent.status, sent.data], [200, { ok: true, soon: false, userId: id }]);
    check('then the head', (await send('api/launcher/avatar/image?head=1', head)).data, { ok: true, soon: false, userId: id });
    const blue = async (address) => { const one = await get(address); const picture = pictures.decode(one.bytes); return picture ? [picture.width, picture.data[(picture.width * Math.floor(picture.height / 2) + picture.width / 2) * 4 + 2] > 150] : one.status; };
    check('every head shot address', [
      await blue(`Thumbs/HeadShot.ashx?x=48&y=48&userId=${id}`), await blue(`headshot-thumbnail/image?userId=${id}&width=420&height=420`),
      await blue(`avatar-thumbnail/image?userId=${id}&width=150&height=150&head=1`), await blue(`api/launcher/picture/${id}?head=1`), await blue(`api/launcher/picture/${id}?head=1&size=420`),
    ], [[150, true], [420, true], [150, true], [150, true], [420, true]]);
    check('bodies stay bodies', [await blue(`Thumbs/Avatar.ashx?x=100&y=100&userId=${id}`), await blue(`api/launcher/picture/${id}`)], [[420, false], [420, false]]);

    check('the switch is not for players', [(await get('api/manage/pictures')).status, (await get('api/manage/pictures', { headers })).status,
      (await get('api/manage/pictures', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"on":false}' })).status], [403, 403, 403]);
    const state = await get('api/manage/pictures', { headers: { 'X-Host-Key': KEY } });
    check('its state', [state.status, Object.keys(state.data || {}), state.data && state.data.on, state.data && state.data.possible], [200, ['on', 'possible', 'why', 'waiting', 'drawn', 'lastError'], true, false]);
    const off = await get('api/manage/pictures', { method: 'POST', headers: { 'X-Host-Key': KEY, 'Content-Type': 'application/json' }, body: '{"on":false}' });
    check('switched off', [off.status, off.data && off.data.on], [200, false]);
  } finally {
    server.kill();
    await new Promise((resolve) => server.once('exit', resolve));
    fs.rmSync(home, { recursive: true, force: true });
  }
}

(async () => {
  try {
    shrinking();
    await cutting();
    await items();
    itemFiles();
    await heads();
    await edge();
    await addresses();
    await drawingThem();
  } catch (error) {
    failed += 1;
    console.log(error);
  }
  painter.stop();
  picturework.stop();
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (error) { /* a file still open */ }
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
