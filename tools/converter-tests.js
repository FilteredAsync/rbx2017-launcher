#!/usr/bin/env node
'use strict';

// Quick checks of the place converter (no game server needed; the corpus
// runner, tools/converter-corpus.js, checks real places in one).
//
//   node tools/converter-tests.js [--api-dumps <dir with api2016.txt, api2017.txt, api2018.txt>]
//
// Checks that need an engine's API dump are skipped without it (the dumps
// are Roblox's own lists and stay out of the repo).

const assert = require('assert');
const path = require('path');

const args = process.argv.slice(2);
const dumpsAt = args.indexOf('--api-dumps');
if (dumpsAt >= 0) process.env.RBX_API_DUMPS = path.resolve(args[dumpsAt + 1]);

const lib = path.join(__dirname, '..', 'Webserver', 'node', 'lib');
const apidump = require(path.join(lib, 'apidump'));
const luacompat = require(path.join(lib, 'luacompat'));
const luaulower = require(path.join(lib, 'luaulower'));
const placefile = require(path.join(lib, 'placefile'));
const attributes = require(path.join(lib, 'attributes'));
const rbxbinary = require(path.join(lib, 'rbxbinary'));
const convertreport = require(path.join(lib, 'convertreport'));
const unionshapes = require(path.join(lib, 'unionshapes'));
const converterrules = require(path.join(lib, 'converterrules'));

const has = { 2016: Boolean(apidump.get('2016') && !apidump.get('2016').fallback), 2017: Boolean(apidump.get('2017')), 2018: Boolean(apidump.get('2018') && !apidump.get('2018').fallback) };
let passed = 0;
let skipped = 0;
const failures = [];
function test(name, needs, fn) {
  if (needs.some((year) => !has[year])) { skipped++; return; }
  try {
    fn();
    passed++;
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
  }
}
const convert = (source, engine = '2017') => luacompat.convertSource(source, { engine }).text;
const lines = (text) => text.split('\n').length;

test('a script\'s own Enum table keeps its fields', ['2017'], () => {
  const out = convert('local Enum = {}\nEnum.enums = {}\nreturn Enum.enums');
  assert.ok(!out.includes('EnumType'), out);
});

test('newer Enum items still become the nearest item', ['2017'], () => {
  assert.ok(convert('local m = Enum.Material.Glass').includes('Enum.Material.SmoothPlastic'));
});

test('local Random = Random.new() gets the Random stand-in', ['2017'], () => {
  assert.ok(convert('local Random = Random.new()\nreturn Random').includes('local Random = {new = '));
});

test('local math = math still gets math.clamp', ['2017'], () => {
  assert.ok(convert('local math = math\nreturn math.clamp(5, 1, 3)').includes('clamp = function'));
});

test('\\z line continuations are lowered and keep the line count', [], () => {
  const source = 'warn("\\z\n\t\tabc \\z\n\t\tdef")\nlocal x = 1\n';
  const out = luaulower.lower(source).text;
  assert.ok(out.startsWith('warn("abc def"'), JSON.stringify(out));
  assert.strictEqual(lines(out), lines(source));
});

test('CFrame.fromMatrix and Animator:GetPlayingAnimationTracks get stand-ins', ['2017'], () => {
  const out = convert('local c = CFrame.fromMatrix(p, x, y)\nlocal t = animator:GetPlayingAnimationTracks()');
  assert.ok(out.includes('fromMatrix = function'), out);
  assert.ok(out.includes('__rbx2017.GetPlayingAnimationTracks(animator)'), out);
});

test('2016: signals, typeof, Color3.fromRGB, TweenService, TextSize', ['2016'], () => {
  const out = convert('local c = x.Changed:Connect(f) c:Disconnect() print(typeof(x)) local k = Color3.fromRGB(1, 2, 3) '
    + 'local t = game:GetService("TweenService") label.TextSize = 20 local f = model:FindFirstChildOfClass("Part")', '2016');
  for (const part of ['__rbx2017.Connect(x.Changed, f)', '__rbx2017.Disconnect(c)', 'local typeof = typeof or (function', 'fromRGB = function',
    '__rbx2017.TweenService(game)', '__rbx2017.SetTextSize(label, "TextSize", 20)', '__rbx2017.FindFirstChildOfClass(model, "Part")']) {
    assert.ok(out.includes(part), `missing ${part}`);
  }
});

test('2017 and 2018 keep Connect, typeof, fromRGB and TweenService', ['2017', '2018'], () => {
  const source = 'local c = x.Changed:Connect(f) print(typeof(x)) local k = Color3.fromRGB(1, 2, 3) local t = game:GetService("TweenService")';
  for (const engine of ['2017', '2018']) assert.strictEqual(convert(source, engine), source);
});

test('2016 place file: TextSize -> FontSize, AnchorPoint folded into Position, fonts past 6 mapped', ['2016'], () => {
  const xml = Buffer.from('<roblox version="4"><Item class="TextLabel" referent="A"><Properties><string name="Name">L</string>'
    + '<Vector2 name="AnchorPoint"><X>0.5</X><Y>1</Y></Vector2><UDim2 name="Position"><XS>0.5</XS><XO>0</XO><YS>1</YS><YO>0</YO></UDim2>'
    + '<UDim2 name="Size"><XS>0.2</XS><XO>100</XO><YS>0</YS><YO>50</YO></UDim2><float name="TextSize">24</float><token name="Font">10</token>'
    + '</Properties></Item></roblox>', 'latin1');
  const out = placefile.convertPlace(xml, { engine: '2016' }).output.toString('latin1');
  assert.ok(out.includes('<token name="FontSize">7</token>'), out);
  assert.ok(out.includes('<XS>0.4</XS><XO>-50</XO><YS>1</YS><YO>-50</YO>'), out);
  assert.ok(!out.includes('AnchorPoint') && !out.includes('TextSize'), out);
  assert.ok(out.includes('<token name="Font">3</token>'), out);
  const same = placefile.convertPlace(xml, { engine: '2017' }).output.toString('latin1');
  assert.ok(same.includes('AnchorPoint') && same.includes('TextSize'), same);
});

test('attributes holding binary data stay valid XML', [], () => {
  const name = Buffer.from('Bench', 'latin1');
  const value = Buffer.from([0x00, 0x07, 0x3c, 0x26, 0xff, 0xfe, 0x41]);
  const parts = [Buffer.alloc(4), Buffer.alloc(4), name, Buffer.from([0x02]), Buffer.alloc(4), value];
  parts[0].writeUInt32LE(1);
  parts[1].writeUInt32LE(name.length);
  parts[4].writeUInt32LE(value.length);
  const list = attributes.decode(Buffer.concat(parts).toString('base64'));
  assert.strictEqual(list[0].value, value.toString('latin1'));
  const xml = Buffer.from(`<roblox version="4">${attributes.items(list)}</roblox>`, 'latin1');
  const stored = rbxbinary.placeToStore(xml);
  assert.strictEqual(stored.bytes.subarray(0, 8).toString('latin1'), '<roblox!', stored.notes.join(' '));
});

test('terrain shoreline cells become cells the old engines read', [], () => {
  // chunks of 2x2x2: 3 grass, 1 shoreline (ground 9 + water 255), 4 air
  const grid = Buffer.from([1, 1, ...new Array(12).fill(0), 0x80 | 2, 2, 0x80 | 0x40 | 14, 9, 0, 255, 0x80, 3]);
  const xml = Buffer.from(`<roblox version="4"><Item class="Terrain" referent="T"><Properties><string name="Name">Terrain</string>`
    + `<BinaryString name="SmoothGrid">${grid.toString('base64')}</BinaryString></Properties></Item></roblox>`, 'latin1');
  const out = placefile.convertPlace(xml, { engine: '2017' }).output.toString('latin1');
  const data = Buffer.from(/<BinaryString name="SmoothGrid">([^<]*)</.exec(out)[1], 'base64');
  assert.deepStrictEqual([...data], [1, 1, ...new Array(12).fill(0), 0x80 | 2, 2, 1, 0x80, 3]);
});

test('require by string loads the instance', ['2017'], () => {
  const out = convert('local a = require("@self/system") local b = require("./util") local c = require("@rbx/Pkg")');
  assert.ok(out.includes('require(script:WaitForChild("system"))'), out);
  assert.ok(out.includes('require(script.Parent:WaitForChild("util"))'), out);
  assert.ok(out.includes('__rbx2017.Stub()'), out);
});

test('RunService.PreRender and Enum.X:FromName', ['2017'], () => {
  const out = convert('rs.PreRender:Connect(f) rs.PreSimulation:Connect(f) local k = Enum.KeyCode:FromName("E")');
  for (const part of ['rs.RenderStepped:Connect(f)', '__rbx2017.SteppedDt(rs):Connect(f)', '__rbx2017.FromName(Enum.KeyCode, "E")']) assert.ok(out.includes(part), `missing ${part}`);
});

test('type declarations keep their lines', ['2017'], () => {
  const source = 'export type T =\n\t| A\n\t| B\nlocal x: {\n\ta: number,\n} = {}\nreturn x\n';
  const out = convert(source);
  assert.ok(!/\btype\b|number/.test(out.replace(/^--\[\[2017\]\]/, '')), out);
  assert.strictEqual(lines(out), lines(source));
});

test('a game\'s own method definitions are left alone', ['2017'], () => {
  const source = 'function Signal.__index:Connect(f) end\nfunction M.PromptPremiumPurchaseFinished:Connect() end\n';
  assert.strictEqual(convert(source), source);
  assert.ok(!convert(source, '2016').includes('function __rbx2017'));
});

test('nested generalized loops are wrapped one inside the other', [], () => {
  const source = 'for _, s in f({ function() for _, v in g(x) do end end }) do end';
  const out = luaulower.lower(source).text;
  assert.strictEqual(out, 'for _, s in __rbx2017.Iter(f({ function() for _, v in __rbx2017.Iter(g(x)) do end end })) do end');
});

test('targets of a multiple assignment are not read rewrites', ['2017'], () => {
  const out = convert('copy.G, copy.F = nil, nil\nlocal g = c.G');
  assert.ok(out.includes('copy.G, copy.F = nil, nil'), out);
  assert.ok(out.includes('__rbx2017.C3(c, "G")'), out);
});

test('a guarded property set keeps a space before a following word', ['2017'], () => {
  const out = convert('x.CanTouch = a[1]end');
  assert.ok(/end end$/.test(out), out);
});

test('a UIAspectRatioConstraint without AspectRatio gets 1', [], () => {
  const xml = Buffer.from('<roblox version="4"><Item class="UIAspectRatioConstraint" referent="A"><Properties><BinaryString name="Tags"></BinaryString></Properties></Item>'
    + '<Item class="UIAspectRatioConstraint" referent="B"><Properties></Properties></Item></roblox>', 'latin1');
  const out = placefile.convertPlace(xml, { engine: '2017' }).output.toString('latin1');
  assert.strictEqual((out.match(/<float name="AspectRatio">1<\/float>/g) || []).length, 2, out);
});

test('newer unions: box collision only where Roblox has it, else a shape from the mesh; CanCollide kept', [], () => {
  // Two newer unions (asset in "Content" with <uri>, UnscaledVolume = the box's):
  // one Roblox gives box collision, one it gives a shape; one of them non-collidable.
  const union = (ref, asset, config, canCollide) => `<Item class="UnionOperation" referent="${ref}"><Properties>`
    + `<Content name="Content"><uri>http://www.roblox.com//asset/?id=${asset}</uri></Content>`
    + '<Vector3 name="InitialSize"><X>2</X><Y>2</Y><Z>2</Z></Vector3><float name="UnscaledVolume">8</float>'
    + `<BinaryString name="PhysicsData"></BinaryString><SharedString name="PhysicalConfigData">${config}</SharedString>`
    + `<bool name="CanCollide">${canCollide}</bool><SharedString name="MeshData2">E</SharedString></Properties></Item>`;
  const xml = Buffer.from(`<roblox version="4">${union('A', 111, 'BOX', 'true')}${union('B', 222, 'HULL', 'false')}`
    + `<SharedStrings><SharedString md5="BOX">${unionshapes.BLOCK_PHYSICS}</SharedString>`
    + '<SharedString md5="HULL">Q1NHUEhTCAAAAA==</SharedString><SharedString md5="E"></SharedString></SharedStrings></roblox>', 'latin1');
  assert.deepStrictEqual([...placefile.unionsNeedingShapes(xml)], ['222']);
  const result = placefile.convertPlace(xml, { engine: '2017', unionShapes: new Map([['222', 'U0hBUEU=']]) });
  const out = result.output.toString('latin1');
  const item = (ref) => new RegExp(`referent="${ref}"[\\s\\S]*?</Item>`).exec(out)[0];
  assert.ok(item('A').includes(`<BinaryString name="PhysicsData">${unionshapes.BLOCK_PHYSICS}</BinaryString>`), item('A'));
  assert.ok(item('A').includes('<bool name="CanCollide">true</bool>'), item('A'));
  assert.ok(item('B').includes('<BinaryString name="PhysicsData">U0hBUEU=</BinaryString>'), item('B'));
  assert.ok(item('B').includes('<bool name="CanCollide">false</bool>'), item('B'));
  assert.ok(!result.summary.some((line) => /will not show/.test(line)), result.summary.join('\n'));
});

test('scriptsOf gives full names', [], () => {
  const xml = Buffer.from('<roblox><Item class="Workspace" referent="A"><Properties><string name="Name">Workspace</string></Properties>'
    + '<Item class="Model" referent="B"><Properties><string name="Name">M</string></Properties><Item class="Script" referent="C"><Properties>'
    + '<string name="Name">S</string><ProtectedString name="Source"><![CDATA[print(1)]]></ProtectedString></Properties></Item></Item></Item></roblox>', 'latin1');
  assert.deepStrictEqual(placefile.scriptsOf(xml).map((s) => [s.path, s.source]), [['Workspace.M.S', 'print(1)']]);
});

test('reports list check results and conversion notes', [], () => {
  const report = convertreport.build({
    placeId: 2001, engine: '2016', counts: { engine: '2016', unknownClasses: new Map([['Beam', 2]]), luauScripts: ['Workspace.S: continue'] },
    check: { loads: true, scripts: 3, scriptsFailed: 1, compileErrors: [{ path: 'Workspace.S', error: 'x' }], runErrors: [{ message: 'boom', path: 'Workspace.T', count: 2 }] },
  });
  assert.deepStrictEqual(report.checks, { loads: true, scripts: 3, scriptsFailed: 1, runErrors: 1 });
  assert.deepStrictEqual(report.issues.map((i) => i.kind), ['compile', 'runtime', 'luau', 'class']);
  assert.strictEqual(report.engine, '2016');
});

// --- the host's own rules (lib/converterrules.js) ---
const RULED = Buffer.from('<roblox version="4"><Item class="Workspace" referent="W"><Properties><string name="Name">Workspace</string></Properties>'
  + '<Item class="Part" referent="A"><Properties><string name="Name">Door1</string><float name="Transparency">0</float><Vector3 name="size"><X>1</X><Y>2</Y><Z>3</Z></Vector3></Properties></Item>'
  + '<Item class="Model" referent="B"><Properties><string name="Name">Ads &amp; co</string></Properties><Item class="Part" referent="C"><Properties><string name="Name">Door2</string></Properties></Item></Item>'
  + '<Item class="Script" referent="D"><Properties><string name="Name">Main</string><ProtectedString name="Source"><![CDATA[local a = 1\r\n-- </Properties> <Item class="Part">\r\nprint("caf\u00c3\u00a9", a, a)]]></ProtectedString></Properties></Item>'
  + '<Item class="Script" referent="E"><Properties><string name="Name">Other</string><ProtectedString name="Source">if a &lt; 2 then print(a) end</ProtectedString></Properties></Item>'
  + '</Item></roblox>', 'latin1');
const ruled = (raw, input = RULED) => {
  const checked = converterrules.clean(Object.assign({ id: 1 }, raw));
  assert.ok(!checked.error, checked.error);
  const { output, results: [result] } = converterrules.apply(input, [checked.rule], { samples: 5 });
  return Object.assign({ text: output.toString('utf8') }, result);
};

test('own rules: no rules leave the file alone', [], () => {
  assert.strictEqual(converterrules.apply(RULED, []).output, RULED);
  const missed = converterrules.apply(RULED, [converterrules.clean({ kind: 'remove', className: 'Sound' }).rule]);
  assert.ok(missed.output.equals(RULED));
  assert.strictEqual(missed.results[0].hits, 0);
});

test('own rules: find and replace in scripts', [], () => {
  const plain = ruled({ kind: 'script', script: 'Main', find: 'print(', replace: 'warn(' });
  assert.strictEqual(plain.hits, 1);
  assert.ok(plain.text.includes('warn("caf\u00e9", a, a)') && plain.text.includes('print(a) end'), plain.text);
  assert.deepStrictEqual([plain.samples[0].path, plain.samples[0].line, plain.samples[0].after], ['Workspace.Main', 3, 'warn("caf\u00e9", a, a)']);
  const over = ruled({ kind: 'script', find: 'local a = 1\n-- </Properties>', replace: 'local a = 5\n--' });
  assert.ok(over.text.includes('local a = 5\r\n-- <Item'), over.text);
  const escaped = ruled({ kind: 'script', script: 'O*', find: 'a < 2', replace: 'a < 3' });
  assert.ok(escaped.text.includes('<![CDATA[if a < 3 then print(a) end]]>'), escaped.text);
  assert.strictEqual(ruled({ kind: 'script', find: 'a]]>', replace: 'b' }).hits, 0);
});

test('own rules: patterns', [], () => {
  const swapped = ruled({ kind: 'script', regex: true, find: 'print\\((.+?), (\\w), (\\w)\\)', replace: 'log($2, $1) -- $$$&' });
  assert.ok(swapped.text.includes('log(a, "caf\u00e9") -- $print("caf\u00e9", a, a)'), swapped.text);
  assert.ok(converterrules.clean({ kind: 'script', regex: true, find: '(' }).error);
  assert.ok(converterrules.clean({ kind: 'script', regex: true, find: 'x*' }).error);
  const slow = Buffer.from(RULED.toString('latin1').replace('local a = 1', `${'a'.repeat(40)}!`), 'latin1');
  const started = Date.now();
  assert.match(ruled({ kind: 'script', regex: true, find: '(a+)+$', replace: '' }, slow).error, /too long/);
  assert.ok(Date.now() - started < 5000);
});

test('own rules: properties', ['2017'], () => {
  const both = ruled({ kind: 'property', className: 'BasePart', objectName: 'Door*', property: 'Transparency', value: '0.5' });
  assert.strictEqual(both.hits, 2);
  assert.strictEqual(both.text.split('<float name="Transparency">0.5</float>').length, 3);
  assert.ok(ruled({ kind: 'property', className: 'Part', property: 'Size', value: '4, 5, 6' }).text.includes('<Vector3 name="size"><X>4</X><Y>5</Y><Z>6</Z></Vector3>'));
  assert.ok(ruled({ kind: 'property', className: 'Part', property: 'Material', value: 'Enum.Material.Neon' }).text.includes('<token name="Material">288</token>'));
  assert.ok(ruled({ kind: 'property', className: 'Part', property: 'Color', value: '#ff0000' }).text.includes('<Color3uint8 name="Color3uint8">4294901760</Color3uint8>'));
  assert.match(ruled({ kind: 'property', className: 'Part', property: 'Transparency', value: 'lots' }).error, /needs a number/);
  assert.match(ruled({ kind: 'property', className: 'Part', property: 'Speed', value: '1' }).error, /has no Speed/);
});

test('own rules: removing objects and changing a class', ['2017'], () => {
  const gone = ruled({ kind: 'remove', className: 'Model', objectName: 'Ads & co' });
  assert.ok(!gone.text.includes('Door2') && gone.text.includes('Door1') && gone.text.includes('>Main<'), gone.text);
  assert.strictEqual(gone.text.split('<Item ').length, gone.text.split('</Item>').length + 1); // one more is in Main's text
  assert.strictEqual(ruled({ kind: 'remove', objectName: 'Workspace' }).hits, 0);
  assert.ok(ruled({ kind: 'class', className: 'Script', objectName: 'Main', newClass: 'LocalScript' }).text.includes('<Item class="LocalScript" referent="D">'));
  assert.ok(converterrules.clean({ kind: 'class', className: 'Part', newClass: 'Sofa' }).error);
});

test('own rules: adding a script', [], () => {
  const add = { kind: 'add', parent: 'Workspace', scriptClass: 'Script', scriptName: 'Fix', source: 'print("<hi>")' };
  const once = ruled(add);
  assert.ok(once.text.includes('<string name="Name">Fix</string>'), once.text);
  const twice = ruled(add, Buffer.from(once.text, 'utf8'));
  assert.strictEqual(twice.hits, 0);
  assert.strictEqual(twice.text, once.text);
  const made = ruled(Object.assign({}, add, { parent: 'ServerScriptService' }));
  assert.deepStrictEqual(placefile.scriptsOf(Buffer.from(made.text, 'utf8')).map((s) => s.path).filter((p) => /Fix/.test(p)), ['ServerScriptService.Fix']);
  assert.match(ruled(Object.assign({}, add, { parent: 'StarterPlayerScripts' })).error, /has no StarterPlayerScripts/);
});

test('own rules: many objects and one script stay quick', ['2017'], () => {
  const parts = '<Item class="Part" referent="P"><Properties><string name="Name">P</string></Properties></Item>'.repeat(60000);
  const text = RULED.toString('latin1');
  const at = text.indexOf('<Item class="Part" referent="C">');
  const started = Date.now();
  assert.strictEqual(ruled({ kind: 'property', className: 'Part', objectName: 'P', property: 'Transparency', value: '1' }, Buffer.from(text.slice(0, at) + parts + text.slice(at), 'latin1')).hits, 60000);
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
});

test('a number the engine keeps as a BrickColor is stored as one', ['2017'], () => {
  const place = '<roblox version="4"><Item class="Workspace" referent="A"><Properties><string name="Name">Workspace</string></Properties>'
    + '<Item class="SpawnLocation" referent="B"><Properties><string name="Name">S</string><int name="TeamColor">194</int></Properties></Item></Item></roblox>';
  const stored = rbxbinary.placeToStore(Buffer.from(place));
  assert.ok(rbxbinary.placeXml(stored.bytes).xml.toString('latin1').includes('<BrickColor name="TeamColor">194</BrickColor>') || stored.bytes.includes(Buffer.from('TeamColor\x0b', 'latin1')));
});

test('own rules: a file read in pieces', [], () => {
  const filler = `<Item class="Folder" referent="F"><Properties><string name="Name">F</string><string name="X">${'x'.repeat(40 * 1024 * 1024)}</string></Properties></Item>`;
  const text = RULED.toString('latin1');
  const at = text.indexOf('<Item class="Part" referent="C">');
  const big = Buffer.from(text.slice(0, at) + filler + filler + text.slice(at), 'latin1');
  assert.ok(placefile.pieces(big).length > 1);
  const [removed] = [converterrules.apply(big, [converterrules.clean({ kind: 'remove', className: 'Model' }).rule])];
  assert.strictEqual(removed.output.toString('utf8'), ruled({ kind: 'remove', className: 'Model' }).text);
  const kept = converterrules.apply(big, [converterrules.clean({ kind: 'script', script: 'Main', find: 'print(', replace: 'print(' + ' ' }).rule]);
  assert.strictEqual(kept.output.length, big.length + 1);
});

console.log(`${passed} passed, ${failures.length} failed, ${skipped} skipped${skipped ? ' (no API dumps: --api-dumps <dir>)' : ''}`);
for (const failure of failures) console.log(`  FAIL ${failure}`);
process.exit(failures.length ? 1 : 0);
