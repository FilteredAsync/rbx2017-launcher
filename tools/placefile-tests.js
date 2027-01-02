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
const crypto = require('crypto');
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
const modelconvert = require(path.join(lib, 'modelconvert'));
const placefile = require(path.join(lib, 'placefile'));
const rbxbinary = require(path.join(lib, 'rbxbinary'));
const unionmesh = require(path.join(lib, 'unionmesh'));
const unionshapes = require(path.join(lib, 'unionshapes'));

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

// --- unions with a newer kind of mesh ---------------------------------------------------

// A box as a union's mesh (lib/unionmesh.js) in version 2, 4 or 5, with a
// simpler second level (its first four faces) in the newer ones.
const MESH_KEY = [86, 46, 110, 88, 49, 32, 48, 4, 52, 105, 12, 119, 12, 1, 94, 0, 26, 96, 55, 105, 29, 82, 43, 7, 79, 36, 89, 101, 83, 4, 122];
const hide = (bytes, to = bytes.length) => Buffer.from(bytes.map((byte, i) => (i < to ? byte ^ MESH_KEY[i % MESH_KEY.length] : byte)));
const u32le = (...list) => { const b = Buffer.alloc(list.length * 4); list.forEach((n, i) => b.writeUInt32LE(n, i * 4)); return b; };
const u16le = (...list) => { const b = Buffer.alloc(list.length * 2); list.forEach((n, i) => b.writeUInt16LE(n, i * 2)); return b; };
const f32le = (...list) => { const b = Buffer.alloc(list.length * 4); list.forEach((n, i) => b.writeFloatLE(n, i * 4)); return b; };
function boxMesh(version, { sides = true, corners = 24 } = {}) {
  const vertices = [];
  for (let side = 0; side < 6; side++) {
    const [axis, sign] = [side % 3, side < 3 ? 1 : -1];
    const normal = [0, 0, 0];
    normal[axis] = sign;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const position = [0, 0, 0];
      position[axis] = 2 * sign;
      position[(axis + 1) % 3] = a * sign;
      position[(axis + 2) % 3] = b * 3;
      vertices.push({ position, normal, side: sides ? side + 1 : 0, uv: [a, b] });
    }
  }
  const faces = vertices.flatMap((_, i) => (i % 4 === 0 ? [i, i + 1, i + 2, i, i + 2, i + 3] : []));
  const indices = [...faces, ...faces.slice(0, 24)].map((n) => n % corners);
  const head = Buffer.concat([Buffer.from('CSGMDL'), u32le(version)]);
  if (version < 5) {
    const body = Buffer.concat(vertices.map((v) => Buffer.concat([f32le(...v.position, ...v.normal), Buffer.from([1, 2, 3, 255, v.side, 0, 0, 0]), f32le(...v.uv, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0)])));
    const used = version === 2 ? faces : indices;
    return hide(Buffer.concat([head, Buffer.alloc(32), u32le(24, 84), body, u32le(used.length, ...used), ...(version === 4 ? [u32le(3, 0, 36, 60)] : [])]));
  }
  const directions = (get) => Buffer.concat([u16le(24), u32le(24 * 6), u16le(...vertices.flatMap((v) => get(v).map((n) => Math.round((n + 1) * 32767))))]);
  let last = 0;
  // Steps from the index before: one byte when small, else three.
  const packed = Buffer.from(indices.flatMap((n) => {
    const step = n - last;
    last = n;
    return step >= -8 && step < 8 ? [step & 0x7f] : [0x80 | ((step >> 16) & 0x7f), (step >> 8) & 0xff, step & 0xff];
  }));
  return hide(Buffer.concat([head, u16le(24), f32le(...vertices.flatMap((v) => v.position)), directions((v) => v.normal),
    u16le(24), Buffer.concat(vertices.map(() => Buffer.from([1, 2, 3, 255]))), u16le(24), Buffer.from(vertices.map((v) => v.side)),
    u16le(24), f32le(...vertices.flatMap((v) => v.uv)), directions(() => [1, 0, 0]),
    u32le(indices.length, packed.length), packed, Buffer.from([3]), u32le(0, 36, 60)]), 10);
}
const isBox = (bytes) => {
  const made = unionmesh.read(bytes);
  assert.ok(made && made.version === 2, 'not a version 2 mesh');
  assert.deepStrictEqual([made.levels, made.vertices.length], [[[0, 36]], 24 * 84]);
  const old = unionmesh.read(boxMesh(2));
  assert.ok(made.vertices.equals(old.vertices), 'other vertices');
  assert.deepStrictEqual(made.indices, old.indices);
  const plain = hide(bytes);
  assert.strictEqual(plain.toString('latin1', 10, 26), unionmesh.checkValue(Buffer.concat([plain.subarray(50, 50 + 24 * 84), plain.subarray(54 + 24 * 84)]), plain.subarray(26, 42)));
};

test('newer union meshes as the version 2017 draws, an old one as it is', false, () => {
  isBox(unionmesh.for2017(boxMesh(4)));
  isBox(unionmesh.for2017(boxMesh(5)));
  isBox(unionmesh.for2017(boxMesh(5, { sides: false }))); // the engine needs to know the side
  assert.strictEqual(unionmesh.for2017(boxMesh(2)), null);
  // The full mesh only: the simpler ones lie inside it.
  assert.deepStrictEqual([4, 5].map((version) => unionmesh.shape(boxMesh(version)).indices.length), [36, 36]);
});

test('a damaged union mesh is left alone', false, () => {
  for (const version of [4, 5]) {
    const bytes = boxMesh(version);
    for (let length = 0; length < bytes.length - 20; length += 7) assert.strictEqual(unionmesh.for2017(bytes.subarray(0, length)), null, `version ${version} cut at ${length}`);
  }
  assert.strictEqual(unionmesh.for2017(hide(Buffer.concat([Buffer.from('CSGMDL'), u32le(6), Buffer.alloc(500, 1)]))), null);
  // An index past the last vertex.
  const bytes = hide(boxMesh(4));
  bytes.writeUInt32LE(24, 50 + 24 * 84 + 4);
  assert.strictEqual(unionmesh.for2017(hide(bytes)), null);
});

const meshIn = (bytes) => Buffer.from(/<BinaryString name="MeshData">([^<]*)</.exec(modelText(bytes))[1], 'base64');
const chunkString = (bytes) => Buffer.concat([u32le(bytes.length), bytes]);
test('a cached union gets the mesh 2017 draws', false, () => {
  const { bytes, changes } = mesh.normalizeAsset(model('PartOperationAsset', 1, [['ChildData', 1, chunkString(Buffer.from('x'))], ['MeshData', 1, chunkString(boxMesh(5))]]));
  assert.deepStrictEqual(changes, ['model']);
  isBox(meshIn(bytes));
  const old = model('PartOperationAsset', 1, [['MeshData', 1, chunkString(boxMesh(2))]]);
  assert.strictEqual(mesh.normalizeAsset(old).bytes, old);
});

const shared = (list) => `<SharedStrings>${Object.entries(list).map(([key, bytes]) => `<SharedString md5="${key}">${bytes.toString('base64')}</SharedString>`).join('')}</SharedStrings>`;
const ownUnion = (name, key, props = '', className = 'UnionOperation') => item(className, name, `<BinaryString name="ChildData"></BinaryString><SharedString name="ChildData2">NONE</SharedString><SharedString name="MeshData2">${key}</SharedString>${props}`);
const meshDataOf = (text, name) => Buffer.from((new RegExp(`<string name="Name">${name}</string>`).exec(text) && /<BinaryString name="MeshData">([^<]*)</.exec(text.slice(text.lastIndexOf('<Item', text.indexOf(`>${name}</string>`)), text.indexOf('</Properties>', text.indexOf(`>${name}</string>`)))) || ['', ''])[1], 'base64');

test('unions whose mesh is only in the place are drawn: each mesh once, by name', false, () => {
  const strings = shared({ BOX: boxMesh(5), OLD: boxMesh(4), BAD: Buffer.from('CSGK and nothing') });
  const unions = `${ownUnion('A', 'BOX')}${ownUnion('B', 'BOX')}${ownUnion('C', 'OLD', '', 'NegateOperation')}${ownUnion('D', 'BAD')}`
    + ownUnion('E', 'BOX', '<Content name="AssetId"><url>rbxassetid://123</url></Content>');
  for (const list of ['', item('CSGDictionaryService', 'CSGDictionaryService')]) {
    const { text, counts } = convert(unions + list + strings);
    assert.deepStrictEqual([counts.unionMeshes, counts.newCsg, counts.unionShapes], [3, 1, 2]);
    assert.strictEqual(text.split('class="CSGDictionaryService"').length, 2);
    const meshes = [...between(text, 'class="CSGDictionaryService"', '</roblox>').matchAll(/<BinaryString name="Value">([^<]*)</g)].map((match) => Buffer.from(match[1], 'base64'));
    assert.strictEqual(meshes.length, 1); // both versions are the same box
    isBox(meshes[0]);
    const listName = `CSGK${crypto.createHash('md5').update(meshes[0]).digest('hex')}`;
    for (const name of ['A', 'B', 'C']) assert.strictEqual(meshDataOf(text, name).toString('latin1'), listName);
    assert.deepStrictEqual(['D', 'E'].map((name) => meshDataOf(text, name).length), [0, 0]);
    assert.ok(!text.includes('SharedString'));
    // Players walk on it: a shape made from the mesh, not nothing.
    assert.strictEqual(text.split('<BinaryString name="PhysicsData">Q1NHUEhT').length, 3);
  }
});

test('a model holds the meshes in its unions', false, () => {
  const { output, counts } = placefile.convertPlace(Buffer.from(`<roblox version="4">${item('Model', 'Model', '', ownUnion('A', 'BOX') + ownUnion('B', 'BOX', '', 'IntersectOperation'))}${shared({ BOX: boxMesh(5) })}</roblox>`), { engine: '2017' });
  const text = output.toString('latin1');
  assert.strictEqual(counts.unionMeshes, 2);
  assert.ok(!text.includes('CSGDictionaryService') && !text.includes('IntersectOperation'));
  isBox(meshDataOf(text, 'A'));
  isBox(meshDataOf(text, 'B'));
  assert.ok(rbxbinary.placeToStore(output).bytes.includes('<roblox!'));
});

test('a union with its own mesh gets a shape however the file was written', false, () => {
  const physicsOf = (text, name) => (/<BinaryString name="PhysicsData">([^<]*)</.exec(text.slice(text.lastIndexOf('<Item', text.indexOf(`>${name}</string>`)), text.indexOf('</Item>', text.indexOf(`>${name}</string>`)))) || ['', ''])[1];
  // Some tools write empty values as CDATA, or as an empty tag: that one must
  // not stay behind the new one.
  const empty = '<BinaryString name="MeshData"><![CDATA[]]></BinaryString><BinaryString name="PhysicsData"><![CDATA[]]></BinaryString>';
  const { text } = convert(ownUnion('A', 'BOX', empty) + ownUnion('B', 'BOX', '<BinaryString name="MeshData"/>') + shared({ BOX: boxMesh(5) }));
  const stored = rbxbinary.toXml(rbxbinary.placeToStore(Buffer.from(text)).bytes).xml.toString('latin1');
  for (const name of ['A', 'B']) {
    assert.ok(physicsOf(stored, name).startsWith('Q1NHUEhT'), `${name} has no collision`);
    assert.strictEqual(meshDataOf(stored, name).toString('latin1', 0, 4), 'CSGK');
  }
  // An earlier conversion's box goes when the union is no box.
  const boxed = (volume) => physicsOf(convert(ownUnion('A', 'BOX', `<BinaryString name="PhysicsData">${unionshapes.BLOCK_PHYSICS}</BinaryString><float name="UnscaledVolume">${volume}</float><Vector3 name="InitialSize"><X>2</X><Y>3</Y><Z>4</Z></Vector3>`) + shared({ BOX: boxMesh(5) })).text, 'A') === unionshapes.BLOCK_PHYSICS;
  assert.deepStrictEqual([boxed(24), boxed(8)], [true, false]);
  // Unless its maker chose a box.
  assert.strictEqual(physicsOf(convert(ownUnion('A', 'BOX', '<token name="CollisionFidelity">2</token>') + shared({ BOX: boxMesh(5) })).text, 'A'), unionshapes.BLOCK_PHYSICS);
  // A value that is there stays, CDATA or not.
  const kept = convert(ownUnion('A', 'BOX', '<BinaryString name="PhysicsData"><![CDATA[AAAA]]></BinaryString>') + shared({ BOX: boxMesh(5) })).text;
  assert.strictEqual(physicsOf(kept, 'A'), 'AAAA');
  // One whose mesh is in it already (a model repaired in the cache first).
  const inside = (bytes) => convert(item('UnionOperation', 'A', `<BinaryString name="MeshData"></BinaryString><BinaryString name="MeshData">${bytes.toString('base64')}</BinaryString>`)).text;
  assert.ok(physicsOf(inside(boxMesh(2)), 'A').startsWith('Q1NHUEhT'));
  assert.strictEqual(meshDataOf(inside(boxMesh(4)), 'A').toString('latin1', 0, 4), 'CSGK');
});

test('attributes and terrain are read when Studio wrote them as CDATA', false, () => {
  const wrapped = (xml) => xml.replace(/">([^<]+)</, '"><![CDATA[$1]]><');
  const { text, counts } = convert(item('Model', 'A', wrapped(stringAttribute('ItemName', 'Hammer')))
    + item('Model', 'B', wrapped(stringAttribute('RBX_Note', 'x')))
    + item('Terrain', 'T', '<BinaryString name="SmoothGrid"><![CDATA[AQE=]]></BinaryString>'));
  assert.deepStrictEqual([counts.attributeValues, counts.attributes, counts.attributeSets], [1, 2, 2]); // none unreadable
  assert.ok(/__2017Attributes[\s\S]*ItemName[\s\S]*Hammer/.test(text));
  assert.ok(!text.includes('RBX_Note') && !text.includes('AttributesSerialize'));
  assert.strictEqual(counts.attributesInUse, true);
  assert.strictEqual(convert(item('Model', 'B', wrapped(stringAttribute('RBX_Note', 'x')))).counts.attributesInUse, false);
  assert.ok(text.includes('<BinaryString name="SmoothGrid">AQE=</BinaryString>'));
});

test('text that names the shared strings costs nothing', false, () => {
  const source = 'write("<SharedStrings>") write("<SharedString md5=")';
  const { text } = convert(script('ModuleScript', 'Saver', source) + item('StringValue', 'Words', '<string name="Value"><![CDATA[<uri>a</uri>]]></string>') + ownUnion('A', 'BOX') + shared({ BOX: boxMesh(5) }));
  assert.ok(text.includes(source) && text.includes('>A</string>') && text.includes('<uri>a</uri>'));
  assert.ok(!text.includes('</SharedStrings>'));
  assert.strictEqual(text.split('<Item ').length, text.split('</Item>').length);
});

test('a script keeps its attributes and its text, whatever is in it', true, () => {
  const wrapped = stringAttribute('Kind', 'boss').replace(/">([^<]+)</, '"><![CDATA[$1]]><');
  for (const className of ['Script', 'LocalScript', 'ModuleScript']) {
    const { text, counts } = convert(script(className, 'S', 'return 1', wrapped));
    assert.strictEqual(counts.attributeValues, 1, className);
    assert.ok(/return 1[\s\S]*__2017Attributes[\s\S]*<string name="Value">boss</.test(text), className);
  }
  // Place XML as text: items, an empty tag, a union, attributes, an address.
  const xml = `<Item class="Part"><Properties><BinaryString name="Tags"/></Properties></Item><Item class="UnionOperation"><Properties>`
    + `<BinaryString name="MeshData">${boxMesh(4).toString('base64')}</BinaryString><uri>rbxassetid://1</uri><ContentId name="A"></ContentId>${stringAttribute('No', 'x')}</Properties></Item>`;
  for (const props of ['', wrapped]) {
    const { text, counts } = convert(script('Script', 'S', `local x = [[${xml}]] print(x)`, props) + item('Part', 'After', stringAttribute('Yes', 'y')));
    assert.ok(text.includes(`[[${xml}]]`), 'the text was changed');
    assert.strictEqual(counts.attributeValues, props ? 2 : 1);
    assert.ok(text.includes('<string name="Value">y</string>'));
  }
});

test('text in a script is no list of meshes and no place', false, () => {
  const text = '<Item class="Workspace"></Item><Item class="CSGDictionaryService" referent="X"><Properties></Properties></Item>';
  const place = convert(script('ModuleScript', 'Data', `return [[${text}]]`) + ownUnion('A', 'BOX') + shared({ BOX: boxMesh(5) })).text;
  assert.ok(place.includes(`return [[${text}]]`), 'the script was changed');
  assert.ok(place.includes('<Item class="CSGDictionaryService" referent="RBX2017MESH0">'));
  const { output } = placefile.convertPlace(Buffer.from(`<roblox version="4">${script('ModuleScript', 'Data', `return [[${text}]]`)}${ownUnion('A', 'BOX')}${shared({ BOX: boxMesh(5) })}</roblox>`), { engine: '2017' });
  isBox(meshDataOf(output.toString('latin1'), 'A'));
  assert.ok(!output.includes('RBX2017MESH0'));
});

test('a model of intersections only gets its shapes too', true, () => {
  let asked = false;
  const xml = `<roblox version="4">${item('IntersectOperation', 'A', '<Content name="AssetId"><url>rbxassetid://111</url></Content>')}</roblox>`;
  assert.deepStrictEqual([...placefile.unionsNeedingShapes(Buffer.from(xml))], ['111']);
  modelconvert.convert(Buffer.from(xml), () => { asked = true; return new Map(); }).catch(() => {});
  assert.ok(asked);
});

test('a small file that names one big value many times stays small', false, () => {
  const strings = (bytes) => [['SSTR', Buffer.concat([u32le(0, 1), Buffer.alloc(16), chunkString(bytes)])]];
  const unpacked = (bytes) => rbxbinary.reader.chunks(bytes).reduce((sum, chunk) => sum + chunk.size, 0);
  const big = Buffer.alloc(1024 * 1024, 65);
  assert.ok(unpacked(mesh.normalizeAsset(model('Part', 200, [['Tags', 0x1c, Buffer.alloc(800)]], strings(big))).bytes) < 70 * 1024 * 1024);
  // Meshes that are in the file already are not counted: none may go.
  const own = Buffer.concat([boxMesh(2), Buffer.alloc(12 * 1024 * 1024)]);
  const both = [['SSTR', Buffer.concat([u32le(0, 2), Buffer.alloc(16), chunkString(Buffer.alloc(0)), Buffer.alloc(16), chunkString(boxMesh(5))])]];
  const second = Buffer.alloc(28);
  second[21] = 1; // the first names a mesh, the others nothing
  const kept = mesh.normalizeAsset(model('UnionOperation', 7, [['MeshData', 1, Buffer.concat(Array(7).fill(chunkString(own)))], ['MeshData2', 0x1c, second]], both)).bytes;
  const last = rbxbinary.reader.chunks(kept).filter((chunk) => chunk.name === 'PROP').pop();
  assert.ok(last.size > 6 * own.length && last.size < 7 * own.length, String(last.size));
  const many = Array.from({ length: 50 }, () => ['MeshData2', 0x1c, Buffer.alloc(4 * 40)]);
  const fixed = mesh.normalizeAsset(model('UnionOperation', 40, many, strings(boxMesh(5)))).bytes;
  assert.strictEqual(rbxbinary.reader.chunks(fixed).filter((chunk) => chunk.name === 'PROP' && rbxbinary.reader.chunkData(fixed, chunk).toString('latin1', 8, 17) === 'MeshData\x01').length, 1);
});

test('a repaired model file has them too, and the nearest 2017 class', false, () => {
  const strings = Buffer.concat([u32le(0, 1), Buffer.alloc(16), chunkString(boxMesh(5))]);
  const bytes = model('IntersectOperation', 1, [['MeshData2', 0x1c, Buffer.alloc(4)]], [['SSTR', strings]]);
  const fixed = mesh.normalizeAsset(bytes).bytes;
  isBox(meshIn(fixed));
  assert.ok(modelText(fixed).includes('<Item class="UnionOperation"'));
});

test('newer collision data of meshes and unions is written once, the way 2017 reads it', [], () => {
  const own = Buffer.from(unionshapes.physicsData([[[0, 0, 0], [1, 1, 1]], [[1, 0, 0], [2, 1, 1]]]), 'base64');
  const newer = (version, extra) => Buffer.concat([Buffer.from(`CSGPHS${String.fromCharCode(version)}\0\0\0`, 'latin1'), Buffer.alloc(extra, 7), own.subarray(10)]);
  assert.ok(unionshapes.shapeFor2017(newer(6, 40)).equals(own) && unionshapes.shapeFor2017(newer(7, 41)).equals(own) && unionshapes.shapeFor2017(own).equals(own));
  for (const bad of [newer(8, 41), newer(6, 41), newer(6, 40).subarray(0, -1), Buffer.from('CSGPHS'), Buffer.alloc(0)]) assert.strictEqual(unionshapes.shapeFor2017(bad), null);
  const part = (className, ref, config, physics = '', more = '') => `<Item class="${className}" referent="${ref}"><Properties><string name="Name">${ref}</string>${more}`
    + `<Vector3 name="InitialSize"><X>2</X><Y>1</Y><Z>1</Z></Vector3><BinaryString name="PhysicsData">${physics}</BinaryString><SharedString name="PhysicalConfigData">${config}</SharedString></Properties></Item>`;
  const strings = `<SharedStrings><SharedString md5="SIX">${newer(6, 40).toString('base64')}</SharedString><SharedString md5="BOX">${unionshapes.BLOCK_PHYSICS}</SharedString>`
    + `<SharedString md5="EIGHT">${newer(8, 41).toString('base64')}</SharedString></SharedStrings>`;
  const parts = part('MeshPart', 'A', 'SIX') + part('UnionOperation', 'B', 'SIX') + part('MeshPart', 'C', 'BOX') + part('MeshPart', 'D', 'EIGHT') + part('MeshPart', 'E', 'SIX', 'T1dO')
    + part('MeshPart', 'F', 'SIX', '', '<bool name="CanCollide">false</bool>') + part('MeshPart', 'G', 'SIX', '', '<Vector3 name="size"><X>2</X><Y>1</Y><Z>1</Z></Vector3>');
  const read = (xml, options = {}) => {
    const out = placefile.convertPlace(Buffer.from(xml, 'latin1'), { engine: '2017', ...options }).output.toString('latin1');
    const of = (ref) => [...new RegExp(`referent="${ref}"[\\s\\S]*?</Item>`).exec(out)[0].matchAll(/"PhysicsData">([^<]*)</g)].map((m) => m[1]).join();
    return { out, of };
  };
  const place = read(`<roblox version="4"><Item class="Workspace" referent="W"><Properties><string name="Name">Workspace</string></Properties>${parts}</Item>${strings}</roblox>`);
  const name = Buffer.from(place.of('A'), 'base64').toString('latin1');
  assert.ok(/^CSGK[0-9a-f]{32}$/.test(name), name);
  assert.deepStrictEqual([place.of('B') === place.of('A'), place.of('C'), place.of('D'), place.of('E'), place.of('F'), place.of('G')], [true, unionshapes.BLOCK_PHYSICS, '', 'T1dO', '', '']);
  const items = [...place.out.matchAll(/<Item class="BinaryStringValue"[^>]*><Properties><string name="Name">PhysicsData<\/string><BinaryString name="Value">([^<]*)</g)];
  assert.deepStrictEqual(items.map((m) => m[1]), [own.toString('base64')]);
  const model = read(`<roblox version="4">${parts}${strings}</roblox>`, { model: true });
  assert.deepStrictEqual([model.of('A'), model.of('B')], [own.toString('base64'), own.toString('base64')]);
  assert.strictEqual(read(`<roblox version="4">${parts}${strings}</roblox>`, { steps: { unionShapes: false } }).of('A'), '');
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
