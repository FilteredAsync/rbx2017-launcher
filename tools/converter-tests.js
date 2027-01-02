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
const fs = require('fs');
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
  assert.ok(convert('local Random = Random.new()\nreturn Random').includes('local Random = {} do '));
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

test('weld constraints of newer files keep their two parts', [], () => {
  const weld = (state) => `<roblox version="4"><Item class="WeldConstraint" referent="RBX3"><Properties><string name="Name">W</string><Ref name="Part0Internal">RBX1</Ref>`
    + `<Ref name="Part1Internal">null</Ref><int name="State">${state}</int></Properties></Item></roblox>`;
  const on = String(placefile.convertPlace(Buffer.from(weld(3)), {}).output);
  assert.ok(on.includes('<Ref name="Part0">RBX1</Ref>') && on.includes('<Ref name="Part1">null</Ref>') && !on.includes('Internal') && !on.includes('Enabled'), on);
  assert.ok(String(placefile.convertPlace(Buffer.from(weld(0)), {}).output).includes('<bool name="Enabled">false</bool>'));
});

test('tweens of objects outside the game get a stand-in, other Create methods do not', ['2017'], () => {
  const out = convert('ts:Create(frame, info, {Size = s}):Play()\nmaker:Create(a, b)\nlocal t = ts:Create(game.Lighting, info, {ClockTime = 3})');
  assert.ok(out.includes('__rbx2017.TweenOutside(ts, frame, info, {Size = s}):Play()') && out.includes('maker:Create(a, b)') && out.includes('__rbx2017.TweenCreate(ts, game.Lighting'), out);
});

test('Magnitude of a Vector2, attachments in the world, GetServerTimeNow', ['2017'], () => {
  const out = convert('local d = (a - b).Magnitude + cam.ViewportSize.Magnitude + force.Magnitude + f(x).Magnitude\n'
    + 'att.WorldCFrame = CFrame.lookAt(\n  p,\n  q\n)\natt.WorldPosition = Vector3.new(1, 2, 3)\nlocal t = workspace:GetServerTimeNow()\nlocal w = att.WorldPosition\none.WorldCFrame = cf');
  for (const part of ['(a - b).magnitude + cam.ViewportSize.magnitude + force.Magnitude + f(x).Magnitude', '__rbx2017.SetWorld(att, "WorldPosition", Vector3.new(1, 2, 3))',
    '__rbx2017.GetServerTimeNow(workspace)', 'local w = att.WorldPosition', '__rbx2017.SetWorldCF(one, cf)']) assert.ok(out.includes(part), `${part}\n${out}`);
  assert.ok(/__rbx2017\.SetWorld\(att, "WorldCFrame", [^\n]*\(\s*p,\s*q\s*\)\)/.test(out), out);
});

test('the helper table takes no local in a script that has many', ['2017'], () => {
  const many = Array.from({ length: 70 }, (_, i) => `local v${i} = ${i}`).join('\n');
  const use = '\nts:Create(frame, info, {Size = s})';
  assert.ok(convert(`local a = 1${use}`).startsWith('--[[2017]] local __rbx2017 = {'));
  const out = convert(many + use);
  assert.ok(out.startsWith('--[[2017]] __rbx2017 = {TweenOutside'), out.slice(0, 80));
  const again = convert(`${out}\nseat:Sit(humanoid)`);
  assert.ok(again.startsWith('--[[2017]] __rbx2017 = {TweenOutside') && again.includes(', Sit = function') && again.split('__rbx2017 = {').length === 2, again.slice(0, 200));
  assert.ok(convert(`setfenv(1, {})\n${many}${use}`).startsWith('--[[2017]] local __rbx2017 = {'));
});

test('a guarded property takes a comparison as its value', ['2017'], () => {
  const out = convert('label.AutoLocalize = string.find(s, "x") == nil\nprint(1)');
  assert.ok(out.includes('string.find(s, "x") == nil') && !/label\.AutoLocalize =/.test(out), out);
});

test('PlayerGui is waited for on players, not on a table of the script', ['2017'], () => {
  assert.ok(convert('x.Parent = player.PlayerGui').includes('player:WaitForChild("PlayerGui")'));
  assert.ok(convert('x.Parent = game.Players.LocalPlayer.PlayerGui').includes('LocalPlayer:WaitForChild("PlayerGui")'));
  assert.ok(convert('x.Parent = Lib.Player.PlayerGui').includes('Lib.Player.PlayerGui'));
});

test('Seat:Sit, SetCore before the CoreScripts, AbsoluteCanvasSize and twist limits', ['2017'], () => {
  const out = convert('seat:Sit(humanoid)\ngame:GetService("StarterGui"):SetCore("ResetButtonCallback", false)\n'
    + 'print(frame.AbsoluteCanvasSize.Y)\njoint.TwistLimitsEnabled = true\nlocal s = humanoid.Sit');
  for (const part of ['__rbx2017.Sit(seat, humanoid)', '__rbx2017.SetCore(game:GetService("StarterGui"), "ResetButtonCallback", false)',
    '__rbx2017.AbsoluteCanvasSize(frame).Y', 'local s = humanoid.Sit']) assert.ok(out.includes(part), `${part}\n${out}`);
  assert.ok(!/^joint\.TwistLimitsEnabled/m.test(out), out);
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

// (5 or x) and true or false is 5 to the 2017 compiler, not true.
test('if-expressions: true after an "or" is not written with and/or', [], () => {
  const lower = (source) => luaulower.lower(source).text;
  assert.strictEqual(lower('x = if a then true else b'), 'x = ((a) and (true) or (b))');
  assert.strictEqual(lower('x = if a or b then 1 else 2'), 'x = ((a or b) and (1) or (2))');
  assert.strictEqual(lower('x = if a or b then true else false'), 'x = (((a or b) and {(true)} or {(false)})[1])');
  assert.strictEqual(lower('x = if a then 1 elseif b or c then true else false'), 'x = (((a) and {(1)} or (b or c) and {(true)} or {(false)})[1])');
  assert.ok(lower('x = if (if a then b else c) then true else false').endsWith('and {(true)} or {(false)})[1])'));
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

test("a script's own global called type does not break the helpers", ['2017'], () => {
  const out = convert('for _, v in pairs(x:GetDescendants()) do end\ntype = "a"\nif type == "a" then t = {type = 1, b.type} end');
  assert.ok(out.includes('type_own = type; for _, v in pairs('), out);
  assert.ok(out.includes('\ntype_own = "a"\nif type_own == "a" then t = {type = 1, b.type} end'), out);
  assert.ok(!convert('local type = "a"\nx:GetDescendants()').includes('type_own'));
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

// --- rules as code (lib/rulescript.js, rulecode.js, scriptclasses.js) ---
const item = (className, name, props = '', inside = '') => `<Item class="${className}" referent="R${name}"><Properties><string name="Name">${name}</string>${props}</Properties>${inside}</Item>`;
const script = (name, source, className = 'Script', props = '') => item(className, name, `${props}<ProtectedString name="Source"><![CDATA[${source}]]></ProtectedString>`);
const placeOf = (...items) => Buffer.from(`<roblox version="4">${item('Workspace', 'Workspace', '', items.join(''))}${item('Players', 'Players')}</roblox>`, 'utf8');
const coded = (code, input) => {
  const checked = converterrules.clean({ id: 1, code });
  assert.ok(!checked.error, checked.error);
  const { output, results: [result] } = converterrules.apply(input, [checked.rule], { samples: 25 });
  return Object.assign(result, { output, source: (name) => placefile.scriptsOf(output).find((one) => one.path.endsWith(name)).source, rule: checked.rule });
};
const ENABLED = `Replacing = {".Enabled"}
From = {"Scripts*"} -- Script, LocalScript and ModuleScript

function (Input)
   if classOf(Input) == "Scripts*" then
      if setTo(Input) then
         return ".Disabled = not (" .. setTo(Input) .. ")"
      end
      return "not .Disabled"
    end
end`;

test('rule code: the class decides what is replaced', ['2017'], () => {
  const rule = `Replacing = {".Enabled"}\nFrom = {"Scripts*"}\n\nfunction (Input)\n   if classOf(Input) == "Scripts*" then\n      return "ReplacementString"\n    end\nend`;
  const input = placeOf(item('Tool', 'Sword', '<bool name="Enabled">true</bool>'), script('Other', ''), script('Main', 'script.Parent.Other.Enabled = true\nscript.Parent.Sword.Enabled = true\nthing.Enabled = true -- .Enabled\nprint(".Enabled")'));
  const result = coded(rule, input);
  assert.strictEqual(result.source('Main'), 'script.Parent.Other.ReplacementString = true\nscript.Parent.Sword.Enabled = true\nthing.Enabled = true -- .Enabled\nprint(".Enabled")');
  assert.deepStrictEqual([result.hits, result.left, result.leftSamples[0].line, result.leftSamples[0].why], [1, 1, 3, 'its class is not known']);
  assert.deepStrictEqual([result.samples[0].line, result.samples[0].target, result.samples[0].path], [1, 'Script', 'Workspace.Main']);
});

test('rule code: a script\'s Enabled becomes Disabled the right way round', ['2017'], () => {
  const input = placeOf(script('Other', '', 'LocalScript'), item('Folder', 'Lamps', '', item('PointLight', 'Lamp')), script('Main', [
    'local o = script.Parent:WaitForChild("Other")', 'o.Enabled = true', 'o.Enabled=a and b', 'if o.Enabled then o.Enabled = not o.Enabled end', 'for _, v in pairs(workspace:GetDescendants()) do',
    '  if v:IsA("Script") or v:IsA("LocalScript") then v.Enabled = false elseif v:IsA("PointLight") then v.Enabled = false end', 'end', 'print(script.Enabled == true, o.EnabledAt)',
    'for _, v in pairs(workspace.Lamps:GetChildren()) do v.Enabled = true end', 'Instance.new("ScreenGui").Enabled = true',
  ].join('\n')));
  const result = coded(ENABLED, input);
  assert.deepStrictEqual(result.source('Main').split('\n'), [
    'local o = script.Parent:WaitForChild("Other")', 'o.Disabled = not (true)', 'o.Disabled = not (a and b)', 'if (not o.Disabled) then o.Disabled = not (not (not o.Disabled)) end', 'for _, v in pairs(workspace:GetDescendants()) do',
    '  if v:IsA("Script") or v:IsA("LocalScript") then v.Disabled = not (false) elseif v:IsA("PointLight") then v.Enabled = false end', 'end', 'print((not script.Disabled) == true, o.EnabledAt)',
    'for _, v in pairs(workspace.Lamps:GetChildren()) do v.Enabled = true end', 'Instance.new("ScreenGui").Enabled = true',
  ]);
  assert.strictEqual(result.hits, 7);
  assert.strictEqual(result.left, 0);
});

test('rule code: texts that set a value, and what the answer may be', ['2017'], () => {
  const input = placeOf(script('Main', 'script.Enabled  =  true\nscript.Enabled = false\nlocal a = script.Enabled\nscript.Enabled, a = true, false\nscript.Name = "x"\nscript:Destroy()'));
  const both = coded('Replacing = {".Enabled = true", ".Enabled = false"}\nfunction (Input)\n  if Input == ".Enabled = true" then return ".Disabled = false" end\n  return ".Disabled = true"\nend', input);
  assert.strictEqual(both.source('Main').split('\n').slice(0, 4).join('|'), 'script.Disabled = false|script.Disabled = true|local a = script.Enabled|script.Enabled, a = true, false');
  // A whole assignment can't stand where the value is read.
  const read = coded('Replacing = {".Enabled"}\nfunction (Input) return ".Disabled = false" end', input);
  assert.strictEqual(read.source('Main').split('\n')[2], 'local a = script.Enabled');
  assert.deepStrictEqual([read.hits, read.left, read.leftSamples[0].why], [2, 2, 'it is only read here']);
  // A name alone, code around the object, another call, nothing.
  const answer = (text, replacing = '.Enabled') => coded(`Replacing = {"${replacing}"}\nfunction (Input) return ${JSON.stringify(text)} end`, input).source('Main').split('\n');
  assert.strictEqual(answer('Archivable')[2], 'local a = script.Archivable');
  assert.strictEqual(answer('get(.Parent, "Enabled")')[2], 'local a = get(script.Parent, "Enabled")');
  assert.strictEqual(answer('true')[2], 'local a = true');
  assert.strictEqual(answer('game.Debris:AddItem(.Parent)', ':Destroy()')[5], 'game.Debris:AddItem(script.Parent)');
  assert.strictEqual(answer('', '.Name')[4], '');
  assert.strictEqual(answer(".Name = 'y'", '.Name')[4], "script.Name = 'y'");
});

test('rule code: valueOf is the value in the file', ['2017'], () => {
  const input = placeOf(item('Part', 'Door', '<float name="Transparency">0.25</float><token name="Material">256</token><Vector3 name="size"><X>1</X><Y>2</Y><Z>3</Z></Vector3>'), script('Off', '', 'Script', '<bool name="Disabled">true</bool>'),
    script('Main', 'local d = workspace.Door\nprint(d.Transparency, d.Material, d.Size, d.Name, d.Reflectance, script.Parent.Off.Enabled)'));
  const rule = 'Replacing = {".Transparency", ".Material", ".Size", ".Name", ".Reflectance", ".Enabled"}\nfunction (Input)\n  return "." .. type(valueOf(Input)) .. " " .. tostring(valueOf(Input))\nend';
  assert.strictEqual(coded(rule.replace('return "."', 'return "--[["').replace('tostring(valueOf(Input))', 'tostring(valueOf(Input)) .. "]]"'), input).source('Main').split('\n')[1],
    'print(--[[number 0.25]], --[[userdata Enum.Material.Plastic]], --[[userdata 1, 2, 3]], --[[string Door]], --[[nil nil]], --[[boolean false]])');
});

test('rule code: properties of objects', ['2017'], () => {
  const input = placeOf(item('Part', 'Door', '<float name="Transparency">0.25</float><Vector3 name="size"><X>1</X><Y>2</Y><Z>3</Z></Vector3><bool name="Anchored">false</bool>'),
    item('WedgePart', 'Roof', '<float name="Transparency">0</float><bool name="Anchored">true</bool>'), item('ParticleEmitter', 'Fire', '<Content name="Texture"><url>rbxassetid://123</url></Content><bool name="Enabled">true</bool>'),
    item('Decal', 'Sign', '<Content name="Texture"><url>http://www.roblox.com/asset/?id=1234&amp;x=123</url></Content>'), script('Main', 'x.Transparency = 1'));
  const text = (code) => { const result = coded(code, input); return Object.assign(result, { text: result.output.toString('utf8') }); };
  const half = text('Replacing = {".Transparency"}\nFrom = {"Part*"}\nfunction (Input)\n  if valueOf(Input) > 0 then return valueOf(Input) * 2 end\nend');
  assert.ok(half.text.includes('<float name="Transparency">0.5</float>') && half.text.includes('<float name="Transparency">0</float>') && half.text.includes('x.Transparency = 1'));
  assert.deepStrictEqual([half.hits, half.samples[0].before, half.samples[0].after, half.samples[0].path], [1, 'Transparency = 0.25', 'Transparency = 0.5', 'Workspace.Door']);
  assert.ok(text('Replacing = {".Size"}\nFrom = {"BasePart"}\nNamed = {"Do*"}\nfunction (Input)\n  local s = valueOf(Input)\n  return Vector3.new(s.X + 1, s.Y, s.Z)\nend').text.includes('<Vector3 name="size"><X>2</X><Y>2</Y><Z>3</Z></Vector3>'));
  const other = text('Replacing = {".Anchored = true"}\nFrom = {"BasePart"}\nfunction () return ".CanCollide = false" end');
  assert.ok(other.hits === 1 && other.text.includes('<bool name="CanCollide">false</bool>') && !other.text.includes('<bool name="Anchored">true</bool>') && other.text.includes('<bool name="Anchored">false</bool>'));
  const asset = text('Replacing = {"123"}\nFrom = {"ParticleEmitter", "Decal"}\nfunction () return "456" end');
  assert.ok(asset.hits === 2 && asset.text.includes('rbxassetid://456') && asset.text.includes('?id=1234&amp;x=456'), asset.text);
  assert.ok(text('Replacing = {".ClassName"}\nFrom = {"WedgePart"}\nfunction () return "CornerWedgePart" end').text.includes('<Item class="CornerWedgePart" referent="RRoof">'));
  assert.ok(!text('Replacing = {".Parent"}\nFrom = {"Decal"}\nfunction () return ".Parent = nil" end').text.includes('Sign'));
  assert.match(text('Replacing = {".Sped"}\nFrom = {"Part"}\nfunction () return 1 end').error, /Part has no Sped/);
  assert.match(text('Replacing = {".Anchored"}\nFrom = {"Part"}\nfunction () return "maybe" end').error, /needs true or false/);
});

test('rule code: what a class with a star means', ['2017'], () => {
  const { fits } = require(path.join(lib, 'rulecode'));
  const api = apidump.get('2017');
  const which = (pattern) => ['Script', 'LocalScript', 'ModuleScript', 'Part', 'MeshPart', 'SpawnLocation', 'ParticleEmitter', 'PointLight', 'Lighting', 'TextLabel', 'TextButton', 'ScreenGui'].filter((name) => fits(name, pattern, api)).join(' ');
  assert.strictEqual(which('Scripts*'), 'Script LocalScript ModuleScript');
  assert.strictEqual(which('Script*'), which('Scripts*'));
  assert.strictEqual(which('Script'), 'Script');
  assert.strictEqual(which('Part*'), 'Part MeshPart SpawnLocation');
  assert.strictEqual(which('BasePart'), 'Part MeshPart SpawnLocation');
  assert.strictEqual(which('Lights*'), 'PointLight');
  assert.strictEqual(which('Text*'), 'TextLabel TextButton');
  assert.strictEqual(which('*Gui'), 'ScreenGui');
  assert.strictEqual(which('*').split(' ').length, 12);
});

test('rule code: mistakes are told with their line', [], () => {
  const wrong = (code) => converterrules.clean({ code }).error;
  assert.match(wrong(''), /empty/);
  assert.match(wrong('Replacing = {".a"}\nfunction (Input)\n  return 1'), /^Line 3: “end” is missing/);
  assert.match(wrong('Replace = {".a"}\nfunction () end'), /^Line 1: there is no setting Replace; did you mean Replacing/);
  assert.match(wrong('function () end'), /Replacing is missing/);
  assert.match(wrong('Replacing = {".a"}'), /needs its function/);
  assert.match(wrong('Replacing = {".a"}\nfunction (Input)\n  return require("fs")\nend'), /^Line 3: there is no “require” here/);
  const input = placeOf(script('Main', 'a.Name = 1'));
  assert.match(coded('Replacing = {".Name"}\nfunction (Input)\n  while true do end\nend', input).error, /^line 3: this never seems to end/);
  assert.match(coded('Replacing = {".Name"}\nfunction (Input)\n  return valueOf(Input) + 1\nend', input).error, /^line 3: \+ needs numbers, not nil/);
  assert.match(coded('Replacing = {".Name"}\nfunction (Input) return {} end', input).error, /returned a table/);
  assert.deepStrictEqual(coded('Replacing = {".Name"}\nfunction (Input) print(Input, objectOf(Input), setTo(Input)) end', input).printed, ['.Name a 1']);
});

test('rule code: objects named like the property, copies, and earlier rules', ['2017'], () => {
  const inner = item('LocalScript', 'Climb', '<ProtectedString name="Source"><![CDATA[script.Enabled.Value = true\nscript.Parent.Name = "x"]]></ProtectedString>', item('BoolValue', 'Enabled'));
  const input = placeOf(item('Smoke', 'Gone', '', script('Lost', 'script.Enabled = true')), inner,
    item('Script', 'Main', '<ProtectedString name="Source"><![CDATA[script.Give.Enabled = true\nscript.Enabled = false]]></ProtectedString>', script('Give', 'script.Parent.Enabled = true', 'LocalScript')));
  const result = coded(ENABLED, input);
  assert.strictEqual(result.source('Climb').split('\n')[0], 'script.Enabled.Value = true');
  assert.strictEqual(result.leftSamples[0].why, 'it is an object of that name');
  assert.strictEqual(result.source('Workspace.Main'), 'script.Give.Disabled = not (true)\nscript.Disabled = not (false)');
  // The script inside another is handed out: its parent is not that script then.
  assert.strictEqual(result.source('Main.Give'), 'script.Parent.Enabled = true');
  // An object an earlier rule removed does not shift the ones after it.
  const rules = ['Replacing = {".Parent"}\nFrom = {"Smoke"}\nfunction () return ".Parent = nil" end', ENABLED].map((code, i) => converterrules.clean({ id: i + 1, code }).rule);
  const both = converterrules.apply(input, rules);
  assert.ok(!both.output.includes('Gone'));
  assert.strictEqual(placefile.scriptsOf(both.output).find((one) => one.path === 'Workspace.Main').source, 'script.Give.Disabled = not (true)\nscript.Disabled = not (false)');
});

test('rule code: CRLF and letters outside ASCII stay as they are', ['2017'], () => {
  const input = placeOf(script('Main', '-- é ☃\r\nscript.Enabled = true -- ü\r\nprint("é")\r\n'));
  assert.strictEqual(coded(ENABLED, input).output.toString('utf8').includes('-- é ☃\r\nscript.Disabled = not (true) -- ü\r\nprint("é")\r\n'), true);
  assert.ok(coded('Replacing = {"é"}\nfunction () return "ö" end', input).output.toString('utf8').includes('-- ö ☃\r\n'));
});

test('rule code: the old forms become code that does the same', ['2017'], () => {
  const as = (raw) => converterrules.clean(Object.assign({ id: 3, name: 'Mine', games: ['2060'] }, raw)).rule;
  assert.deepStrictEqual(as({ kind: 'script', script: '*', find: '.Enabled = true', replace: '.Disabled = false', when: 'before' }), {
    id: 3, name: 'Mine', on: true, games: ['2060'], when: 'before', kind: 'code',
    code: 'Replacing = {".Enabled = true"}\nFrom = {"Scripts*"}\nExact = true\n\nfunction (Input)\n  return ".Disabled = false"\nend',
  });
  assert.strictEqual(as({ kind: 'script', find: 'a', replace: 'b', when: 'after' }).when, 'after');
  const named = placeOf(script('Main', 'log("x", 12)'));
  assert.strictEqual(coded(as({ kind: 'script', regex: true, find: 'log\\((?<text>"\\w+"), ([0-9(]+)\\)', replace: '$2.$<text>.$9$$' }).code, named).source('Main'), '12."x".$9$');
  const again = as(as({ kind: 'add', parent: 'ServerStorage', scriptClass: 'ModuleScript', scriptName: 'M', source: 'local t = [[a]]\nreturn t[t[1]]\n' }));
  assert.strictEqual(coded(again.code, named).source('ServerStorage.M'), 'local t = [[a]]\nreturn t[t[1]]\n');
});

test('a method taken as a value goes through its helper', ['2017'], () => {
  const out = convert('local a = pcall(m.GetPivot, m)\nlocal b = pcall(S.HasTag, S, part, "x")\ntask.defer(w.SendMessage, w, "Go", 1, 2)\nlocal c = pcall(a.b().GetPivot, a.b())');
  assert.ok(out.includes('pcall(__rbx2017.GetPivot, m)'), out);
  assert.ok(out.includes('pcall(__rbx2017.CSHasTag, S, part, "x")'), out);
  assert.ok(out.includes('(__rbx2017.SendMessage, w, "Go", 1, 2)'), out);
  assert.ok(out.includes('pcall(__rbx2017.GetPivot, a.b())'), out);
  for (const same of ['pcall(m.GetPivot, other)', 'pcall(m.GetPivot, m, 1)', 'local t = {m.GetPivot, m}', 'pcall(m.GetPivot, m.x)', 'f(m.GetChildren, m)']) assert.strictEqual(convert(same), same);
});

test('mouse.Hit and CFrame products read Position through the stand-in', ['2017'], () => {
  const out = convert('local d = (mouse.Hit.Position - p).Unit\nlocal e = plr:GetMouse().Hit.Rotation\nlocal at = center:inverse() * CFrame.new(x, 1, f(2))\nlocal q = at.Position\nlocal hit = Mouse.Hit\nlocal z = hit.Position');
  for (const part of ['CFMember(mouse.Hit, "Position")', 'CFMember(plr:GetMouse().Hit, "Rotation")', 'CFMember(at, "Position")', 'CFMember(hit, "Position")']) assert.ok(out.includes(part), out);
  const same = 'local v = (a * CFrame.new(1, 2, 3)).p\nlocal w = v.Position\nlocal h = result.Hit.Position';
  assert.strictEqual(convert(same), same);
});

test('properties in tables are values, not assignment targets', ['2017'], () => {
  for (const [source, wanted] of [
    ['local t = {size = p.ExtentsSize, part = p}', '{size = __rbx2017.ExtentsSize(p), part = p}'],
    ['local t = {p.ExtentsSize, name = 1}', '{__rbx2017.ExtentsSize(p), name = 1}'],
    ['local t = {a = 2 * l.ClockTime, b = 1}', '{a = 2 * __rbx2017.ClockTime(l), b = 1}'],
    ['local t = {n = "x" .. p.DisplayName, b = 1}', '"x" .. __rbx2017.DisplayName(p), b = 1}'],
    ['local t = {a = p and p.DisplayName, b = 1}', '{a = p and __rbx2017.DisplayName(p), b = 1}'],
    ['local t = {a = not p.DisplayName, b = 1}', '{a = not __rbx2017.DisplayName(p), b = 1}'],
  ]) assert.ok(convert(source).includes(wanted), convert(source));
  const both = convert('x = 1 c.R, d.Name = 1, 2');
  assert.ok(both.includes('c.R, d.Name = 1, 2'), both);
  assert.ok(convert('a.Name, b.CanTouch = 1, 2').includes('do local __m2017_1, __m2017_2 = 1, 2'));
});

test('tags on clients: own tables, the engine and the record', ['2017'], () => {
  const out = convert('S:GetInstanceAddedSignal("Door"):Connect(f)\nS:RemoveTag(door, "Door")');
  assert.ok(out.includes('__rbx2017.CSGetInstanceAddedSignal(S, "Door")'), out);
  assert.ok(out.includes('if type(cs) == "table" then return cs:GetInstanceAddedSignal(t) end'), out);
  assert.ok(out.includes('if type(cs) == "table" then return cs:RemoveTag(o, t) end'), out);
  assert.ok(out.includes('__2017Untagged'), out);
});

test('coroutine.yield() waits for a resume in scripts of the task library only', ['2017'], () => {
  const old = 'local co = coroutine.wrap(function() coroutine.yield() end)';
  assert.strictEqual(convert(old), old);
  const out = convert('local co = coroutine.running()\ntask.spawn(co)\nreturn coroutine.yield(), coroutine.yield(1)');
  assert.ok(out.endsWith('return Instance.new("BindableEvent").Event:wait(), coroutine.yield(1)'), out);
});

test('a huge script with thousands of rewrites takes seconds, and all of them are made', ['2017'], () => {
  const count = 6000;
  const line = 'local name = player.DisplayName or model:GetDescendants()[1] print("ordinary code", name)\n';
  const started = Date.now();
  const out = convert(line.repeat(count / 2));
  const seconds = (Date.now() - started) / 1000;
  assert.strictEqual(out.split('__rbx2017.DisplayName(player)').length - 1, count / 2);
  assert.strictEqual(out.split('__rbx2017.GetDescendants(model)').length - 1, count / 2);
  assert.ok(seconds < 20, `${seconds} s`); // (well under 1 s; it was minutes)
});

test('a rewrite makes an earlier line convertible that was not before', ['2017'], () => {
  // The value is simple only once its end is a call: f"x".RootPart is no plain operand.
  const out = convert('part.CanTouch = a.b.c.d.e.f and workspace.Some.Model.Deep.Inside:FindFirstChild"Humanoid".RootPart\nreturn 1');
  assert.ok(out.includes('do local __o2017, __v2017 = part, a.b.c.d.e.f and __rbx2017.RootPart(workspace.Some.Model.Deep.Inside:FindFirstChild"Humanoid") pcall('), out);
});

test('a huge script inside one spawn, and a huge flat list, take seconds too', ['2017'], () => {
  const line = 'local name = player.DisplayName or model:GetDescendants()[1] print("ordinary code", name)\n';
  let started = Date.now();
  const out = convert(`local x = 1\nspawn(function()\n${line.repeat(3000)}end)`);
  assert.strictEqual(out.split('__rbx2017.DisplayName(player)').length - 1, 3000);
  assert.ok(Date.now() - started < 20000, `spawn: ${Date.now() - started} ms`);
  started = Date.now();
  const list = `return {${'Enum.Material.Grass, Enum.Material.Sand, '.repeat(20000)}}`;
  assert.strictEqual(convert(list), list);
  assert.ok(Date.now() - started < 20000, `list: ${Date.now() - started} ms`);
});

test('spawn with arguments: only code can declare a spawn of its own', ['2017'], () => {
  assert.ok(convert('x = 1 -- no local spawn here\nspawn(f, 1)').endsWith('__rbx2017.Spawn(f, 1)'));
  const own = 'local function spawn(f, x) f(x) end\nspawn(f, 1)';
  assert.ok(!convert(own).includes('__rbx2017.Spawn'));
});

test('GetTranslator keeps its line breaks, so a comment does not take its bracket', ['2017'], () => {
  const source = 'local t = tbl:GetTranslator(\n\tloc -- the locale\n)\nreturn t';
  const out = convert(source);
  assert.ok(out.includes('loc -- the locale\n)'), out);
  assert.strictEqual(lines(out), lines(source));
  assert.ok(convert('return tbl:GetTranslator(--[[ all ]])').endsWith('nil, nil)'));
});

test('an attribute goes as a whole, also with an escape or 1_000 in it', [], () => {
  for (const inside of ['reason = "use \\x41"', 'reason = "\\u{41}"', 'n = 1_000']) {
    const out = convert(`@[deprecated{${inside}}]\nlocal function f() return 1 end\nreturn f`);
    assert.ok(out.endsWith('\nlocal function f() return 1 end\nreturn f') && !out.includes('@') && !out.includes('deprecated'), out);
  }
});

test('a type that never ends stops nothing, and a variable called type is no type', [], () => {
  for (const source of ['local a: Map<string', 'type A = Map<string, {x: number}', 'function f<T', 'local t: Array<number>= {}']) assert.ok(convert(source).includes(source), source);
  const plain = 'local type\nsmall = a < b\nbig = a > b';
  assert.strictEqual(convert(plain), plain);
});

test('words stay apart where a rewrite puts one next to another', ['2017'], () => {
  assert.ok(convert('return(cf).LookVector').endsWith('return __rbx2017.CFMember((cf), "LookVector")'));
  assert.ok(convert('if x then part.CanTouch = v[1]end').includes('__o2017.CanTouch = __v2017 end) end end'));
});

test('a type with a cast in it goes as a whole', [], () => {
  assert.strictEqual(convert('local x: typeof(y :: number) = 1\nreturn x').replace(/^--\[\[2017\]\]\s*/, ''), 'local x = 1\nreturn x');
});

test('xpcall with arguments, or in scripts of the task library', ['2017'], () => {
  const old = 'local ok = xpcall(function() return 1 end, debug.traceback)';
  assert.strictEqual(convert(old), old);
  assert.ok(convert('return xpcall(f, h, 1)').endsWith('return __rbx2017.XpCall(f, h, 1)'));
  assert.ok(convert('task.wait()\nreturn xpcall(f, h)').endsWith('return __rbx2017.XpCall(f, h)'));
  assert.ok(luacompat.convertSource(old, { engine: '2017', newerProperties: new Set(['CanQuery']) }).text.includes('__rbx2017.XpCall(function()'));
  const own = 'local function xpcall(f, h, x) return f(x) end\nreturn xpcall(f, h, 1)';
  assert.strictEqual(convert(own), own);
});

test('asset ids in formats, ClockTime\'s signal and thumbnail sizes', ['2017'], () => {
  assert.strictEqual(convert('a = ("rbxassetid://%d"):format(id)\nb = ("?id=%d&v=1"):format(id)').split('\n').map((l) => l.includes('%.0f')).join(), 'true,true');
  const same = 'local id = s:match("rbxassetid://%d+") or s:match("%?id=(%d+)") or ("%d"):format(5)';
  assert.strictEqual(convert(same), same);
  assert.ok(convert('L:GetPropertyChangedSignal("ClockTime"):Connect(f)').includes('L:GetPropertyChangedSignal("TimeOfDay"):Connect(f)'));
  assert.ok(convert('P:GetUserThumbnailAsync(1, t, Enum.ThumbnailSize.Size100x100)').includes('Enum.ThumbnailSize.Size180x180'));
});

test('CurrentCamera is guarded on anything but the Workspace', ['2017'], () => {
  assert.ok(convert('view.CurrentCamera = cam').includes('pcall(function() __o2017.CurrentCamera = __v2017 end)'));
  for (const same of ['workspace.CurrentCamera = cam', 'game.Workspace.CurrentCamera = cam', 'game:GetService("Workspace").CurrentCamera = cam']) assert.strictEqual(convert(same), same);
});

test('data store key info only where a script reads it', ['2017'], () => {
  const out = convert('local data, keyInfo = store:GetAsync(k)\nlocal new, info = store:UpdateAsync(k, f)');
  assert.ok(out.includes('local data, keyInfo = __rbx2017.GetAsync(store, k)') && out.includes('__rbx2017.UpdateAsync(store, k, f)'), out);
  const same = 'local keyInfo = "BP_"\ntable.insert(t, store:GetAsync(keyInfo .. id))';
  assert.strictEqual(convert(same), same);
});

test('local table = require(...) keeps its members and gets the missing ones', ['2017'], () => {
  const out = convert('local table = require(script.Table)\nreturn table.find(list, x), table.insert(list, x)');
  assert.ok(out.endsWith('return __rbx2017.Either(table.find, __rbx2017.L_table_find)(list, x), table.insert(list, x)'), out);
  const own = 'local table = {find = f}\nreturn table.find(list, x)';
  assert.strictEqual(convert(own), own);
});

test('Destroying is a signal that fires, and a script\'s own typeof stays apart', ['2017'], () => {
  const out = convert('typeof = "door"\npart.Destroying:Connect(f)\nprint(typeof)');
  assert.ok(out.includes('n == "Destroying" and typeof(o) == "Instance"'), out);
  assert.ok(out.includes('typeof_own = "door"') && out.includes('print(typeof_own)'), out);
});

test('what only looks like task, a pattern or a use of table stays', ['2017'], () => {
  const yields = 'for _, task in pairs(tasks) do coroutine.yield() n = n + #task.name end -- task.wait()';
  assert.strictEqual(convert(yields), yields);
  const pattern = 'if id:match("rbxassetid://%d") or string.find(id, "?id=%d") then f() end';
  assert.strictEqual(convert(pattern), pattern);
  assert.ok(convert('local s = ("rbxassetid://%d"):format(id)').includes('rbxassetid://%.0f'));
  const own = convert('local table = require(script.Table)\nfunction table.find(a, b) return 1 end');
  assert.ok(/function table(?:_own)?\.find\(a, b\)/.test(own), own);
});

test('collision groups in a CDATA block', [], () => {
  const group = (id, name) => [id, 4, 255, 255, 255, 255, name.length, ...Buffer.from(name)];
  const data = Buffer.from([1, 2, ...group(0, 'Default'), ...group(1, 'Doors')]).toString('base64');
  const place = (value) => Buffer.from(`<roblox version="4"><Item class="Workspace" referent="R1"><Properties><BinaryString name="CollisionGroupData">${value}</BinaryString><string name="Name">Workspace</string></Properties></Item></roblox>`);
  const [plain, cdata] = [data, `<![CDATA[${data}]]>`].map((value) => String(placefile.convertPlace(place(value), {}).output));
  assert.ok(plain.includes('<string name="CollisionGroups">Default^0^-1\\Doors^1^-1</string>'), plain);
  assert.strictEqual(plain, cdata);
});

test('every file of the games\' own fixes loads', [], () => {
  const gamepatches = require(path.join(lib, 'gamepatches.js'));
  assert.strictEqual(gamepatches.gameFixes().length, fs.readdirSync(path.join(lib, 'gamefixes')).length);
});

// Booga Booga's animals: a look from a point to the same point hung the server.
test('an animal that stays where it is gets a goal of its own', [], () => {
  const gamepatches = require(path.join(lib, 'gamepatches.js'));
  const look = 'local cf = CFrame.new(Vector3.new(pos.X, 0, pos.Z), Vector3.new(goal.X, 0, goal.Z))';
  const own = gamepatches.forPlace(Buffer.from('Lurky Boi, Shelly Bag, Iron Turret Rubble')).scripts;
  const applied = new Set();
  const fixed = gamepatches.apply(`\tlocal pos = shelly.PrimaryPart.Position\n\t${look}\n\tbg.CFrame = cf\n`, applied, own);
  assert.strictEqual(applied.size, 1);
  assert.ok(/then goal = goal \+ Vector3\.new\(1, 0, 0\) end local cf = /.test(fixed) && fixed.endsWith(`${look}\n\tbg.CFrame = cf\n`), fixed);
  assert.strictEqual(gamepatches.apply(fixed, new Set(), own), fixed); // converted again
});

// Jailbreak: the list of vehicles kept every one that was taken away.
test('a vehicle that is taken away leaves the list', [], () => {
  const gamepatches = require(path.join(lib, 'gamepatches.js'));
  const own = gamepatches.gameFixes().find((entry) => entry.game === 'Jailbreak').scripts;
  const source = '\t\t\tif canDestroy then\n\t\t\t\tpacket.Parent = nil\n\t\t\t\tvehicle.Parent = nil\n\t\t\tend\n';
  const applied = new Set();
  const fixed = gamepatches.apply(source, applied, own);
  assert.strictEqual(applied.size, 1);
  assert.ok(fixed.includes('table.remove(list, i)') && fixed.includes('vehicle:Destroy()') && !fixed.includes('vehicle.Parent = nil'), fixed);
  assert.strictEqual(gamepatches.apply(fixed, new Set(), own), fixed); // converted again
});

// Jailbreak: the doors went on asking about players who had left.
test('nothing asks about a player who has left', [], () => {
  const gamepatches = require(path.join(lib, 'gamepatches.js'));
  const own = gamepatches.gameFixes().find((entry) => entry.game === 'Jailbreak').scripts;
  const source = 'function module:StartBase(player)\n\tmodule:SetupBase()\n\tfor i, v in pairs(module.Cache) do\n\t\tRunService.Stepped:Connect(function()\n'
    + '\t\t\tlocal char = player.Character or player.CharacterAdded:Wait()\n\t\t\tlocal hrp = char:FindFirstChild("HumanoidRootPart")\n';
  const applied = new Set();
  const fixed = gamepatches.apply(source, applied, own);
  assert.strictEqual(applied.size, 1);
  assert.ok(fixed.includes('if #module.Cache == 0 then module:SetupBase() end') && fixed.includes('if not player.Parent then connection:Disconnect() return end') && !fixed.includes(':Wait()'), fixed);
  assert.strictEqual(gamepatches.apply(fixed, new Set(), own), fixed); // converted again
});

// Newer instances of a file become SpecialService's (lib/specialservice/fromplace.js).
test('a ProximityPrompt and a Highlight of a newer place', ['2017'], () => {
  const place = Buffer.from('<roblox version="4"><Item class="Workspace" referent="W"><Properties><string name="Name">Workspace</string></Properties>'
    + '<Item class="Part" referent="P"><Properties><string name="Name">Door</string></Properties>'
    + '<Item class="ProximityPrompt" referent="X"><Properties><string name="ActionText">Open; now \u00e9</string><bool name="Enabled">true</bool><token name="Exclusivity">2</token><float name="HoldDuration">1.5</float><token name="KeyboardKeyCode">102</token>'
    + '<string name="Name">Use</string><string name="ObjectText">A &amp; B</string><token name="Style">0</token><Vector2 name="UIOffset"><X>0</X><Y>-5</Y></Vector2></Properties></Item>'
    + '<Item class="Highlight" referent="H"><Properties><Ref name="Adornee">P</Ref><Color3 name="FillColor"><R>0</R><G>1</G><B>0</B></Color3><float name="FillTransparency">0.5</float><string name="Name">Highlight</string><BinaryString name="Tags">TWluZQ==</BinaryString></Properties></Item>'
    + '<Item class="UIGradient" referent="G"><Properties><ColorSequence name="Color">0 1 0 0 0 1 0 0 1 0 </ColorSequence><string name="Name">G</string><NumberSequence name="Transparency">0 0 0 1 1 0 </NumberSequence></Properties></Item>'
    + '<Item class="Script" referent="S"><Properties><string name="Name">S</string><ProtectedString name="Source"><![CDATA[script.Parent.Use.Triggered:Connect(function() script.Parent.Highlight.Enabled = false end) Instance.new("UICorner")]]></ProtectedString></Properties></Item></Item></Item></roblox>');
  const done = placefile.convertPlace(place, {});
  const out = String(done.output);
  assert.ok(out.includes('<string name="Value">Radon:ProximityPrompt; ActionText=Open\\s now \u00e9; ObjectText=A &amp; B; KeyboardKeyCode=F; HoldDuration=1.5; Exclusivity=AlwaysShow; UIOffset=0, -5</string>'), out);
  assert.ok(out.includes('<string name="Name">Use</string>') && !out.includes('class="ProximityPrompt"'), out);
  assert.ok(/<string name="Value">Radon:Highlight; FillColor=0, 1, 0<\/string><\/Properties><Item class="ObjectValue"[^>]*><Properties><string name="Name">__Adornee<\/string><Ref name="Value">P<\/Ref>/.test(out), out);
  assert.ok(out.includes(Buffer.from('Mine\0RadonInstance').toString('base64')), out);
  assert.ok(out.includes('Radon:UIGradient; Color=0, 1, 0, 0 | 1, 0, 0, 1; Transparency=0, 0, 0 | 1, 1, 0'), out);
  assert.ok(out.includes('__rbx2017.Event(__rbx2017.K[script.Parent.Use], "Triggered"):Connect(') && out.includes('__rbx2017.K[script.Parent.Highlight].Enabled = false') && out.includes('__rbx2017.F.New("UICorner")'), out);
  assert.deepStrictEqual([done.counts.unknownClasses.size, done.counts.newerInstances.get('Highlight')], [0, 1]);
  // Again, and with the step off.
  assert.ok(String(placefile.convertPlace(done.output, {}).output).includes('Radon:ProximityPrompt; ActionText=Open'));
  const off = placefile.convertPlace(place, { steps: { newer: false } });
  assert.ok(!String(off.output).includes('Radon:') && off.counts.unknownClasses.get('ProximityPrompt') === 1);
  // A model's scripts must not wait for a service the game may not have.
  const model = String(placefile.convertPlace(Buffer.from('<roblox version="4"><Item class="Script" referent="S"><Properties><string name="Name">S</string><ProtectedString name="Source">Instance.new("UICorner", f)</ProtectedString></Properties></Item></roblox>'), { model: true }).output);
  assert.ok(!model.includes('SpecialService'), model);
});

// --- converting in a process of its own (lib/convertchild.js) ---------------------
// These start processes: one after the other, after the tests above.
const convertchild = require(path.join(lib, 'convertchild.js'));
const later = [];
const PLACE = Buffer.from('<roblox version="4"><Item class="Workspace" referent="W"><Properties><string name="Name">Workspace</string></Properties>'
  + '<Item class="Script" referent="S"><Properties><string name="Name">S</string><ProtectedString name="Source">local x = math.clamp(5, 1, 3)</ProtectedString></Properties></Item></Item></roblox>');
// A union: the converter asks for its mesh.
const UNION = Buffer.from('<roblox version="4"><Item class="Workspace" referent="W"><Properties><string name="Name">Workspace</string></Properties>'
  + '<Item class="UnionOperation" referent="U"><Properties><string name="Name">U</string><Content name="AssetId"><url>rbxassetid://123456</url></Content>'
  + '<Vector3 name="InitialSize"><X>1</X><Y>1</Y><Z>1</Z></Vector3><Vector3 name="size"><X>1</X><Y>1</Y><Z>1</Z></Vector3></Properties></Item></Item></roblox>');
const temp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'converter-tests-'));
const child = (name, code) => { const file = path.join(temp, name); fs.writeFileSync(file, code); return file; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return false; } };
const until = async (fn, ms) => { for (const end = Date.now() + ms; Date.now() < end;) { if (fn()) return true; await new Promise((resolve) => setTimeout(resolve, 50)); } return Boolean(fn()); };

later.push(['a place converted in a process of its own comes out the same, from bytes or a path', async () => {
  const { convert, tryRule, convertModel, restoreValues } = convertchild({ assetBytes: async () => null });
  const placeconvert = require(path.join(lib, 'placeconvert.js'))({ assetBytes: async () => null });
  const here = await placeconvert.convert(PLACE, { ownRules: false });
  const [there, fromPath] = await Promise.all([convert(PLACE, { ownRules: false }), convert(child('place.rbxlx', PLACE), { ownRules: false })]);
  assert.ok(Buffer.isBuffer(there.bytes) && there.bytes.equals(here.bytes) && fromPath.bytes.equals(here.bytes));
  assert.deepStrictEqual(there.notes, here.notes);
  assert.deepStrictEqual(there.scripts, here.scripts);
  if (apidump.get()) assert.ok((await convertModel(PLACE)).bytes.equals((await require(path.join(lib, 'modelconvert.js')).convert(PLACE)).bytes));
  const values = await restoreValues(here.bytes, PLACE);
  assert.ok(Buffer.isBuffer(values.bytes) && Array.isArray(values.restored), JSON.stringify(Object.keys(values)));
  const tried = await tryRule(PLACE, { id: 'r1', name: 'x', kind: 'script', script: '', find: 'math.clamp', replace: 'clamp', regex: false, when: 'before', games: [] }, {});
  assert.strictEqual(tried.hits, 1, JSON.stringify(tried));
}]);

later.push(['started with "node -e": its code is not run again', async () => {
  const code = `console.log('once'); require(${JSON.stringify(path.join(lib, 'convertchild.js'))})({ assetBytes: async () => null }).convert(Buffer.from(${JSON.stringify(PLACE.toString())}), { ownRules: false }).then((x) => console.log(x.bytes.length > 0));`;
  const run = require('child_process').spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', timeout: 20000, windowsHide: true });
  assert.strictEqual(run.stdout.replace(/\r/g, ''), 'once\ntrue\n', run.stdout + run.stderr);
}]);

later.push(['the converting process asks this one for assets', async () => {
  const asked = [];
  await convertchild({ assetBytes: async (id) => { asked.push(String(id)); return Buffer.from('no mesh'); } }).convert(UNION, { ownRules: false });
  assert.ok(asked.includes('123456'), JSON.stringify(asked));
}]);

later.push(['what the converter says about a bad file arrives', async () => {
  const { convert, convertModel } = convertchild({ assetBytes: async () => null });
  await assert.rejects(convert(Buffer.from('not a place'), {}), (error) => !/converter stopped/.test(error.message) && error.message.length > 5);
  await assert.rejects(convertModel(Buffer.from('not a model')));
}]);

later.push(['no second process: converted here; one that dies is an error', async () => {
  const never = convertchild({ assetBytes: async () => null, file: child('never.js', 'process.exit(1);') });
  assert.ok((await never.convert(PLACE, { ownRules: false })).bytes.length > 0);
  const dies = convertchild({ assetBytes: async () => null, file: child('dies.js', "process.on('message', () => process.exit(3)); process.send({ ready: true });") });
  await assert.rejects(dies.convert(PLACE, {}), /The converter stopped \(exit code 3\)/);
}]);

later.push(['the converting process ends with the one that started it', async () => {
  const started = path.join(temp, 'started');
  const web = child('web.js', `const convertchild = require(${JSON.stringify(path.join(lib, 'convertchild.js'))});
    // Asked for the mesh: the converter is at work, and waits for an answer that never comes.
    convertchild({ assetBytes: () => new Promise(() => { require('fs').writeFileSync(${JSON.stringify(started)}, String([...process._getActiveHandles()].map((handle) => handle.pid).find(Boolean))); }) })
      .convert(Buffer.from(${JSON.stringify(UNION.toString())}), { ownRules: false });`);
  for (const signal of ['SIGKILL', 'SIGTERM']) {
    fs.rmSync(started, { force: true });
    const process_ = require('child_process').spawn(process.execPath, [web], { stdio: 'ignore', windowsHide: true });
    assert.ok(await until(() => fs.existsSync(started) && fs.readFileSync(started, 'utf8') !== '', 20000), 'it never started');
    const pid = Number(fs.readFileSync(started, 'utf8'));
    assert.ok(pid > 0 && alive(pid), `no converter (${pid})`);
    process_.kill(signal);
    assert.ok(await until(() => !alive(pid), 10000), `still there after ${signal}`);
  }
}]);

(async () => {
  for (const [name, fn] of later) {
    try {
      await fn();
      passed++;
    } catch (error) {
      failures.push(`${name}: ${error.message}`);
    }
  }
  fs.rmSync(temp, { recursive: true, force: true });
  console.log(`${passed} passed, ${failures.length} failed, ${skipped} skipped${skipped ? ' (no API dumps: --api-dumps <dir>)' : ''}`);
  for (const failure of failures) console.log(`  FAIL ${failure}`);
  process.exit(failures.length ? 1 : 0);
})();
