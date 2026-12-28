#!/usr/bin/env node
'use strict';

// Checks of what the converter does with a place's objects and values
// (lib/placefile.js, lib/rbxbinary.js, lib/attributes.js) and of the model
// files handed out as assets (lib/mesh.js, lib/assets.js). Scripts and rules:
// tools/converter-tests.js.
//
//   node tools/placefile-tests.js [--api-dumps <dir with api2016.txt, api2017.txt, api2018.txt>]
//
// Checks that need an engine's API dump are skipped without it.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const args = process.argv.slice(2);
const dumpsAt = args.indexOf('--api-dumps');
if (dumpsAt >= 0) process.env.RBX_API_DUMPS = path.resolve(args[dumpsAt + 1]);

const lib = path.join(__dirname, '..', 'Webserver', 'node', 'lib');
const apidump = require(path.join(lib, 'apidump'));
const assets = require(path.join(lib, 'assets'));
const attributes = require(path.join(lib, 'attributes'));
const convertreport = require(path.join(lib, 'convertreport'));
const mesh = require(path.join(lib, 'mesh'));
const placefile = require(path.join(lib, 'placefile'));
const rbxbinary = require(path.join(lib, 'rbxbinary'));

const has2017 = Boolean(apidump.get('2017'));
let passed = 0;
let skipped = 0;
const failures = [];
function test(name, needsDump, fn) {
  if (needsDump && !has2017) { skipped++; return; }
  try {
    fn();
    passed++;
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
  }
}

let refs = 0;
const item = (className, name, props = '', children = '') => `<Item class="${className}" referent="T${++refs}"><Properties><string name="Name">${name}</string>${props}</Properties>${children}</Item>`;
const script = (className, name, source, props = '') => item(className, name, `<ProtectedString name="Source"><![CDATA[${source}]]></ProtectedString>${props}`);
const FILTERING = '<bool name="FilteringEnabled">true</bool>';
// Converts a place made of `items` -> { text, counts }
function convert(items, workspace = '', options = {}) {
  const place = `<roblox version="4">${item('Workspace', 'Workspace', workspace)}${items}</roblox>`;
  const { output, counts } = placefile.convertPlace(Buffer.from(place), { engine: '2017', ...options });
  return { text: output.toString('utf8'), counts };
}
// One attribute (an AttributesSerialize value): a string.
function stringAttribute(name, value) {
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  return `<BinaryString name="AttributesSerialize">${Buffer.concat([u32(1), u32(name.length), Buffer.from(name), Buffer.from([2]), u32(value.length), Buffer.from(value)]).toString('base64')}</BinaryString>`;
}
const between = (text, from, to) => text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)));

// --- objects with attributes ----------------------------------------------------------

test('attributes do not keep the localization tables and the player module out', true, () => {
  const table = item('LocalizationTable', 'Words', '<string name="Contents">[{"key":"hello","source":"Hello","values":{"en":"Hello"}}]</string>');
  const { text, counts } = convert(item('ReplicatedStorage', 'ReplicatedStorage', stringAttribute('Kind', 'x'), table));
  assert.ok(text.includes('RBX2017LOCALIZATION'), 'no localization folder');
  assert.ok(text.includes('<string name="Value">x</string>'), 'no attribute');
  assert.strictEqual(counts.localizationTables, 1);
  const player = convert(item('StarterPlayer', 'StarterPlayer', '', item('StarterPlayerScripts', 'StarterPlayerScripts', stringAttribute('Kind', 'x')))
    + script('LocalScript', 'Uses', 'local m = require(game.Players.LocalPlayer.PlayerScripts:WaitForChild("PlayerModule"))'));
  assert.ok(player.counts.playerModule, 'no player module');
  assert.ok(player.text.includes('<string name="Value">x</string>'), 'no attribute');
});

test('a wrapping list with attributes still wraps', true, () => {
  const { counts } = convert(item('StarterGui', 'StarterGui', '', item('UIListLayout', 'List', `<bool name="Wraps">true</bool>${stringAttribute('Kind', 'x')}`)));
  assert.strictEqual(counts.wrappingLists, 1);
});

test('attributes without a Value class of their own can be read back', false, () => {
  const { text } = convert(item('Folder', 'F', '<BinaryString name="AttributesSerialize">AQAAAAQAAABTaXplEAAAAD8AAAA/</BinaryString>'));
  const value = /<string name="Value">(@@2017@@[^<]*)<\/string>/.exec(text);
  assert.ok(value, text);
  assert.ok(/^@@2017@@(\w+)@@(.*)$/.test(value[1]), value[1]);
  assert.strictEqual(value[1], '@@2017@@Vector2@@0.5,0.5');
});

// --- text and addresses -----------------------------------------------------------------

test('UTF-8 text written byte by byte is read as text', false, () => {
  const read = (text) => Buffer.from(rbxbinary.decodeText(text), 'latin1').toString('utf8');
  assert.strictEqual(read('&#226;&#150;&#178; up'), '\u25b2 up');
  assert.strictEqual(read('caf&#195;&#169;'), 'caf\u00e9');
  // Real characters stay: these are not UTF-8 byte by byte.
  assert.strictEqual(read('&#161;&#191;'), '\u00a1\u00bf');
  assert.strictEqual(read('&#233;&#232;'), '\u00e9\u00e8');
  assert.strictEqual(read('&#233;'), '\u00e9');
  assert.strictEqual(read('&#171;&#187;'), '\u00ab\u00bb');
});

const picture = (url) => item('Decal', 'D', `<Content name="Texture"><url>${url}</url></Content>`);
const OLD = 'http://www.roblox.com/asset/?id=';

test('an address a script compares stays as it is', false, () => {
  const source = `if script.Parent.Texture == "${OLD}111" or '${OLD}222' ~= x then end\nscript.Parent.Texture = "${OLD}333"`;
  const { text, counts } = convert(picture(`${OLD}111`) + picture(`${OLD}222`) + picture(`${OLD}333`) + picture(`${OLD}1112`) + script('Script', 'S', source));
  assert.ok(text.includes(`<url>${OLD}111</url>`) && text.includes(`<url>${OLD}222</url>`), text);
  assert.ok(text.includes('<url>rbxassetid://333</url>') && text.includes('<url>rbxassetid://1112</url>'), text);
  assert.strictEqual(counts.keptLinks, 2);
});

test('an address compared in an escaped script stays too', false, () => {
  const source = '<ProtectedString name="Source">if t == &quot;http://www.roblox.com/asset/?id=111&quot; then end</ProtectedString>';
  assert.ok(convert(picture(`${OLD}111`) + item('Script', 'S', source)).text.includes(`<url>${OLD}111</url>`));
});

// --- numbers ------------------------------------------------------------------------------

test('an IntValue 2017 cannot hold becomes a NumberValue, junk becomes 0', false, () => {
  const int = (name, value, type = 'int64') => item('IntValue', name, `<${type} name="Value">${value}</${type}>`);
  const { text, counts } = convert(item('ReplicatedStorage', 'ReplicatedStorage', '', item('Folder', 'Pictures', '',
    int('Fits', 2147483647) + int('Low', -2147483648) + int('Big', 6123266671) + int('Junk', '9223372036854775807') + int('JunkLow', '-9223372036854775808'))));
  const of = (name) => between(text, `<string name="Name">${name}</string>`, '</Properties>');
  assert.ok(of('Fits').includes('<int name="Value">2147483647</int>'));
  assert.ok(of('Low').includes('<int name="Value">-2147483648</int>'));
  assert.ok(of('Big').includes('<double name="Value">6123266671</double>'), of('Big'));
  assert.ok(/<Item class="NumberValue"[^>]*><Properties><string name="Name">Big</.test(text));
  assert.ok(of('Junk').includes('<int name="Value">0</int>') && of('JunkLow').includes('<int name="Value">0</int>'));
  assert.deepStrictEqual(counts.bigNumbers.map((entry) => entry.path), ['ReplicatedStorage.Pictures.Big', 'ReplicatedStorage.Pictures.Junk', 'ReplicatedStorage.Pictures.JunkLow']);
  const issues = convertreport.conversionIssues(counts, []);
  assert.strictEqual(issues.filter((issue) => issue.kind === 'number').length, 3);
});

test('an IntConstrainedValue: a big value as DoubleConstrainedValue, big limits capped', false, () => {
  const constrained = (name, value, min, max) => item('IntConstrainedValue', name, `<int64 name="MaxValue">${max}</int64><int64 name="MinValue">${min}</int64><int64 name="value">${value}</int64>`);
  const { text } = convert(constrained('A', 5000000000, 0, 6000000000) + constrained('B', 7, 0, 6000000000));
  assert.ok(/<Item class="DoubleConstrainedValue"[^>]*><Properties><string name="Name">A<\/string><double name="MaxValue">6000000000<\/double><double name="MinValue">0<\/double><double name="value">5000000000<\/double>/.test(text), text);
  assert.ok(/<Item class="IntConstrainedValue"[^>]*><Properties><string name="Name">B<\/string><int name="MaxValue">2147483647<\/int><int name="MinValue">0<\/int><int name="value">7<\/int>/.test(text), text);
});

// --- what 2017 stores otherwise -----------------------------------------------------------

test('tags stored as shared strings stay on their objects', false, () => {
  const tags = Buffer.from('Lava\0Door').toString('base64');
  const shared = `<SharedStrings><SharedString md5="k1==">${tags}</SharedString><SharedString md5="k2=="></SharedString></SharedStrings>`;
  const place = `<roblox version="4">${item('Workspace', 'Workspace', '', item('Part', 'A', '<SharedString name="Tags">k1==</SharedString>') + item('Part', 'B', '<SharedString name="Tags">k2==</SharedString>'))}${shared}</roblox>`;
  const { output, counts } = placefile.convertPlace(Buffer.from(place), { engine: '2017' });
  const text = output.toString('latin1');
  assert.strictEqual(text.split(`<BinaryString name="Tags">${tags}</BinaryString>`).length, 2);
  assert.ok(!text.includes('SharedString'), text);
  assert.strictEqual(counts.tags, 1);
});

test('the place\'s collision groups in 2017\'s text', false, () => {
  const group = (id, mask, name) => { const b = Buffer.alloc(7); b[0] = id; b[1] = 4; b.writeInt32LE(mask, 2); b[6] = name.length; return Buffer.concat([b, Buffer.from(name)]); };
  const data = (...groups) => `<BinaryString name="CollisionGroupData">${Buffer.concat([Buffer.from([1, groups.length]), ...groups]).toString('base64')}</BinaryString>`;
  const { text, counts } = convert('', data(group(0, -1, 'Default'), group(1, -3, 'Players')));
  assert.ok(text.includes('<string name="CollisionGroups">Default^0^-1\\Players^1^-3</string>'), text);
  assert.strictEqual(counts.collisionGroups, 2);
  assert.ok(!convert('', data(group(0, -1, 'Default'))).text.includes('"CollisionGroups"'));
  const old = '<string name="CollisionGroups">Default^0^-1\\Old^1^-1</string>';
  assert.strictEqual(convert('', old + data(group(0, -1, 'Default'), group(1, -3, 'Players'))).text.split('"CollisionGroups"').length, 2);
});

const color3 = (name, r, g, b) => `<Color3 name="${name}"><R>${r}</R><G>${g}</G><B>${b}</B></Color3>`;

test('body colors as the nearest BrickColor, only where the file has no number', false, () => {
  const { text, counts } = convert(item('BodyColors', 'Body Colors', color3('HeadColor3', 0.9921569, 0.9176471, 0.5529412) + color3('TorsoColor3', 1, 0, 0) + '<int name="TorsoColor">23</int>'));
  assert.ok(text.includes('<int name="HeadColor">226</int>'), text);
  assert.ok(text.includes('<int name="TorsoColor">23</int>') && !text.includes('<int name="TorsoColor">1004</int>'), text);
  assert.strictEqual(counts.bodyColors, 1);
});

test('a ViewportFrame is a Frame that keeps its children', true, () => {
  const { text } = convert(item('StarterGui', 'StarterGui', '', item('ScreenGui', 'Gui', '', item('ViewportFrame', 'View', '', item('TextLabel', 'Label')))));
  assert.ok(/<Item class="Frame"[^>]*><Properties><string name="Name">View</.test(text), text);
});

test('the place\'s own walk speed and jump power, only when they differ from 2017\'s', false, () => {
  const starter = (props) => convert(item('StarterPlayer', 'StarterPlayer', props) + item('ServerScriptService', 'ServerScriptService', stringAttribute('Kind', 'x')));
  const plain = '<float name="CharacterJumpHeight">7.2</float><float name="CharacterJumpPower">50</float><float name="CharacterWalkSpeed">16</float>';
  assert.ok(!starter('').text.includes('__2017Movement') && !starter(plain).text.includes('__2017Movement'));
  const { text, counts } = starter('<float name="CharacterJumpPower">70</float><bool name="CharacterUseJumpPower">true</bool><float name="CharacterWalkSpeed">30</float>');
  assert.ok(text.includes('humanoid.WalkSpeed = 30') && text.includes('humanoid.JumpPower = 70'), text);
  assert.deepStrictEqual(counts.movement, { walk: 30, jump: 70 });
  assert.ok(text.includes('<string name="Value">x</string>'), 'no attribute');
  // Off: CharacterJumpHeight counts, not the power.
  assert.deepStrictEqual(starter('<float name="CharacterJumpPower">70</float><bool name="CharacterUseJumpPower">false</bool><float name="CharacterWalkSpeed">30</float>').counts.movement, { walk: 30, jump: 50 });
});

test('server scripts in StarterGui are listed, not those of a tool or switched off', false, () => {
  const items = item('StarterGui', 'StarterGui', '', item('ScreenGui', 'Gui', '', script('Script', 'Runs', 'print(1)') + script('Script', 'Off', 'print(1)', '<bool name="Disabled">true</bool>')
    + script('LocalScript', 'Local', 'print(1)') + item('Tool', 'Gift', '', script('Script', 'InTool', 'print(1)'))));
  const { counts } = convert(items, FILTERING);
  assert.deepStrictEqual(counts.guiScripts.map((entry) => entry.path), ['StarterGui.Gui.Runs']);
  assert.strictEqual(convertreport.conversionIssues(counts, []).filter((issue) => issue.path === 'StarterGui.Gui.Runs').length, 1);
});

// --- model files ---------------------------------------------------------------------------

// A binary model with one chunk per entry of `properties`: [name, type, data].
function model(className, count, properties, before = [], extra = []) {
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
  const text = (s) => Buffer.concat([u32(s.length), Buffer.from(s)]);
  const chunk = (name, data) => { const head = Buffer.alloc(16); head.write(name, 0, 'latin1'); head.writeUInt32LE(data.length, 8); return Buffer.concat([head, data]); };
  // 0, 1, 2...: each referent one more than the one before.
  const referents = Buffer.alloc(4 * count);
  for (let i = 1; i < count; i++) referents[3 * count + i] = 2;
  const head = Buffer.concat([Buffer.from('<roblox!\x89\xff\r\n\x1a\n\0\0', 'latin1'), u32(1), u32(count), Buffer.alloc(8)]);
  return Buffer.concat([head, ...before.map(([name, data]) => chunk(name, data)),
    chunk('INST', Buffer.concat([u32(0), text(className), Buffer.from([0]), u32(count), referents])),
    ...properties.map(([name, type, data]) => chunk('PROP', Buffer.concat([u32(0), text(name), Buffer.from([type]), data]))),
    ...extra.map(([name, data]) => chunk(name, data)), chunk('END', Buffer.from('</roblox>'))]);
}
const int64s = (...values) => {
  const out = Buffer.alloc(8 * values.length);
  values.forEach((value, i) => {
    const zigzag = BigInt.asUintN(64, (BigInt(value) << 1n) ^ (BigInt(value) >> 63n));
    for (let k = 0; k < 8; k++) out[k * values.length + i] = Number((zigzag >> BigInt(56 - 8 * k)) & 255n);
  });
  return out;
};
const modelText = (bytes) => rbxbinary.toXml(bytes).xml.toString('latin1');

test('a model with 64-bit IntValues becomes one 2017 loads', false, () => {
  const { bytes, changes } = mesh.normalizeAsset(model('IntValue', 5, [['Value', 0x1b, int64s(7, -7, '9223372036854775807', 5000000000, -5000000000)]]));
  assert.deepStrictEqual(changes, ['model']);
  assert.deepStrictEqual([...modelText(bytes).matchAll(/<int name="Value">(-?\d+)<\/int>/g)].map((match) => Number(match[1])), [7, -7, 0, 2147483647, -2147483648]);
  const again = mesh.normalizeAsset(bytes);
  assert.ok(again.bytes === bytes && again.changes.length === 0, 'changed twice');
});

test('a CharacterMesh ID 2017 cannot hold is no other mesh', false, () => {
  const { bytes } = mesh.normalizeAsset(model('CharacterMesh', 2, [['MeshId', 0x1b, int64s(82907977, 5000000000)]]));
  assert.deepStrictEqual([...modelText(bytes).matchAll(/<int name="MeshId">(\d+)<\/int>/g)].map((match) => Number(match[1])), [82907977, 0]);
});

test('tags of a model stored as shared strings', false, () => {
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const shared = Buffer.concat([u32(0), u32(2), Buffer.alloc(16), u32(0), Buffer.alloc(16), u32(4), Buffer.from('Lava')]);
  const { bytes } = mesh.normalizeAsset(model('Part', 2, [['Tags', 0x1c, Buffer.from([0, 0, 0, 0, 0, 0, 1, 0])]], [['SSTR', shared]]));
  const text = modelText(bytes);
  assert.ok(text.includes(`<BinaryString name="Tags">${Buffer.from('Lava').toString('base64')}</BinaryString>`), text);
  assert.ok(!text.includes('<SharedString name="Tags">'), text);
});

test('the newer flag and sixth number of CustomPhysicalProperties go', false, () => {
  const floats = (...values) => { const b = Buffer.alloc(4 * values.length); values.forEach((value, i) => b.writeFloatLE(value, 4 * i)); return b; };
  const newer = Buffer.concat([Buffer.from([2]), Buffer.from([3]), floats(1, 2, 3, 4, 5, 6)]);
  const { bytes } = mesh.normalizeAsset(model('Part', 2, [['CustomPhysicalProperties', 0x19, newer]]));
  const text = modelText(bytes);
  assert.ok(text.includes('<ElasticityWeight>5</ElasticityWeight>') && !text.includes('AcousticAbsorption'), text);
  const older = model('Part', 2, [['CustomPhysicalProperties', 0x19, Buffer.concat([Buffer.from([0]), Buffer.from([1]), floats(1, 2, 3, 4, 5)])]]);
  assert.strictEqual(mesh.normalizeAsset(older).bytes, older);
});

test('an animation\'s event names its keyframe', false, () => {
  const place = (frame) => `<roblox version="4">${item('KeyframeSequence', 'Anim', '', item('Keyframe', frame, '<float name="Time">0</float>', item('KeyframeMarker', 'Hit')) + item('Keyframe', 'Keyframe', '<float name="Time">1</float>'))}</roblox>`;
  const names = (frame) => {
    const { bytes } = mesh.normalizeAsset(rbxbinary.fromXml(Buffer.from(place(frame), 'latin1')).bytes);
    return [...modelText(bytes).matchAll(/<Item class="Keyframe"[^>]*>\s*<Properties>[\s\S]*?<string name="Name">([^<]*)</g)].map((match) => match[1]).sort();
  };
  assert.deepStrictEqual(names('Keyframe'), ['Hit', 'Keyframe']);
  assert.deepStrictEqual(names('Swing'), ['Keyframe', 'Swing']);
});

test('a cached model is repaired once, a fine one stays byte for byte', false, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'placefile-tests-'));
  try {
    const check = (name, bytes, metadata) => {
      const file = path.join(dir, name);
      const notes = `${file}.json`;
      fs.writeFileSync(file, bytes);
      if (metadata) fs.writeFileSync(notes, JSON.stringify(metadata));
      const repaired = assets.repairCached(file, notes, bytes.subarray(0, 32));
      const again = assets.repairCached(file, notes, fs.readFileSync(file).subarray(0, 32));
      return { repaired, again, stored: fs.readFileSync(file), notes: fs.existsSync(notes) ? JSON.parse(fs.readFileSync(notes, 'utf8')) : null };
    };
    const old = check('id-1.bin', model('IntValue', 1, [['Value', 0x1b, int64s(7)]]), { contentType: 'binary/octet-stream' });
    assert.ok(old.repaired && old.stored.equals(old.repaired) && modelText(old.stored).includes('<int name="Value">7</int>'));
    assert.strictEqual(old.again, null);
    assert.strictEqual(old.notes.contentType, 'binary/octet-stream');
    const bytes = model('IntValue', 1, [['Value', 3, Buffer.from([0, 0, 0, 14])]]);
    const fine = check('id-2.bin', bytes);
    assert.ok(fine.repaired === null && fine.again === null && fine.stored.equals(bytes) && fine.notes.modelCheck);
    const sound = check('id-3.bin', Buffer.from('OggS and so on, longer than a head of 32 bytes'));
    assert.ok(sound.repaired === null && sound.notes === null);
    const cut = Buffer.concat([bytes.subarray(0, 60), Buffer.from('cut')]);
    assert.ok(check('id-4.bin', cut).stored.equals(cut), 'a damaged file was changed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

console.log(`${passed} passed, ${failures.length} failed, ${skipped} skipped${skipped ? ' (no API dumps: --api-dumps <dir>)' : ''}`);
for (const failure of failures) console.log(`  FAIL ${failure}`);
process.exit(failures.length ? 1 : 0);
