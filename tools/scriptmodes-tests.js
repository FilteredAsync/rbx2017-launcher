'use strict';

// Tests of Luau, newer functions and newer instances in games made with Studio
// 2017 (Webserver/node/lib/scriptmodes.js, specialservice.js): what a script
// uses or its first line asks for, the copy of a place its servers run, the
// game's Luau setting on Develop and /manage, and what Studio's plugin asks for. A real
// server on a port of its own, in a folder of its own; nothing is asked from
// Roblox. What the scripts do in the engine can only be seen in a game.
//   node tools/scriptmodes-tests.js

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const NODE = path.join(__dirname, '..', 'Webserver', 'node');
const PORT = Number(process.env.TEST_PORT) || 18447;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-scripts-'));
const PLACES = path.join(root, 'Server', 'content', 'places');
for (const dir of ['config', 'cache/assets', 'Webserver/node/data', 'Webserver/www/game', 'Server/content/places']) fs.mkdirSync(path.join(root, dir), { recursive: true });
fs.writeFileSync(path.join(root, 'config', 'host-key.txt'), 'a-key-for-tests');
process.env.RBX2017_ROOT = root;

const modes = require(path.join(NODE, 'lib', 'scriptmodes.js'));
const service = require(path.join(NODE, 'lib', 'specialservice.js'));
const luaulower = require(path.join(NODE, 'lib', 'luaulower.js'));
const rbxbinary = require(path.join(NODE, 'lib', 'rbxbinary.js'));
const placefile = require(path.join(NODE, 'lib', 'placefile.js'));

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}

// --- one script ---
function scripts() {
  const mode = (text) => modes.modeOf(text);
  check('marks', ['--!luau\nprint()', '-- !backports', '--!strict', '--!native\n', '\n\n-- By me\n--!luau', '\ufeff--!luau', '--!LUAU'].map(mode), ['luau', null, 'luau', 'luau', 'luau', 'luau', 'luau']);
  check('no mark', ['print()', 'print()\n--!luau', '--[[ --!luau ]]\n--!luau', '--!', '', '--!lint'].map(mode), [null, null, null, null, null, null]);
  check('a converted script is done', mode('--[[2017]] --!luau\n'), null);
  check('--!lua51 runs as it is', [mode('--!lua51\n'), modes.translate('--!lua51\ntask.wait(1) Instance.new("Highlight")').changed, modes.translate('--!lua51\nlocal a = 1', { whole: true }).changed], ['lua51', false, false]);

  const luau = modes.translate('--!luau\nlocal n: number = 1\nn += 2\nprint(`n is {n}`)\n');
  check('Luau becomes Lua', [luau.changed, luau.mode, luau.problems, /n\s*=\s*n\s*\+\s*\(?2/.test(luau.text), luau.text.split('\n').length], [true, 'luau', [], true, 5]);
  const newer = modes.translate('--!backports\nfor _, o in pairs(workspace:GetDescendants()) do print(table.find({1}, 1), o) end');
  check('newer functions', [newer.changed, newer.mode, /__rbx2017\.GetDescendants\(workspace\)/.test(newer.text), newer.service], [true, 'backports', true, false]);
  const byLook = (text) => { const done = modes.translate(text); return [done.changed, done.mode]; };
  check('without a mark a script gets what it uses', ['workspace:GetDescendants()', 'task.wait(1)', 'local a = 1 a += 1', 'local t: number = 1', 'print(`{1}`)'].map(byLook), [[true, 'backports'], [true, 'backports'], [true, 'luau'], [true, 'luau'], [true, 'luau']]);
  check('and stays as it is when it uses nothing newer', ['print("a += 1") -- https://x', 'local continue = 1 print(continue)', 'local task = {} function task.wait() end', 'x = x + 1', 'local s = "task.wait" -- `', 'print("Highlight", part.Enabled, gui.Triggered)', 'local a = {b = 1} print(a.b)'].map((text) => modes.translate(text).changed), Array(7).fill(false));
  check('unless the whole game is Luau', [modes.translate('local a = 1 a += 1', { whole: true }).changed, modes.translate('print("hi")', { whole: true }).changed], [true, false]);
  check('--!backports stays Lua in such a game', modes.translate('--!backports\nlocal a = 1', { whole: true }).mode, 'backports');
  check('what is left is said', modes.translate('--!luau\nlocal = = 3').problems.length > 0 || modes.translate('--!luau\nlocal = = 3').changed === false, true);

  const asks = (text) => { const done = modes.translate(text); return [done.service, /WaitForChild\("SpecialService"\)/.test(done.text)]; };
  check('SpecialService in any script', [
    'local S = game:GetService("SpecialService")', "local S = game:GetService('SpecialService')", 'local S = game:GetService"SpecialService"', 'local S = game.SpecialService',
  ].map(asks), Array(4).fill([true, true]));
  check('its name in a text or comment is only a name', ['print("game.SpecialService")', '-- game:GetService("SpecialService")', '--[[ game.SpecialService ]] print(1)'].map(asks), Array(3).fill([false, false]));

  const made = modes.translate('--!luau\nlocal h = Instance.new("Highlight")\nlocal p = Instance.new("Part")');
  check('Instance.new of a newer class', [made.service, (made.text.match(/WaitForChild\("SpecialService"\)/g) || []).length, /Instance\.new\("Part"\)/.test(made.text)], [true, 1, true]);
  const own = 'local S = game:GetService("SpecialService")\nlocal h = S.Instance.new("Highlight")';
  for (const mark of ['', '--!backports\n', '--!luau\n']) check(`S.Instance.new stays (${mark.trim() || 'Lua'})`, /\bS\.Instance\.new\("Highlight"\)/.test(modes.translate(mark + own).text), true);
}

// --- newer instances: what becomes of a script that uses them ---
function instances() {
  const body = (text, options) => modes.translate(text, options).text.replace(/^--\[\[2017\]\] local __rbx2017 = \{[^\n]*?\};\s?/, '').replace(/__rbx2017\./g, '');
  const cases = [
    ['made', 'local p = Instance.new("ProximityPrompt") p.ActionText = "Open"', 'local p = F.New("ProximityPrompt") K[p].ActionText = "Open"'],
    ['found by path', 'workspace.Door.ProximityPrompt.Triggered:connect(print)', 'K[workspace.Door.ProximityPrompt].Triggered:connect(print)'],
    ['an event with a small c, a function in it', 'p.Triggered:connect(function(player) p.Enabled = false end)', 'K[p].Triggered:connect(function(player) K[p].Enabled = false end)'],
    ['one worth more', 'p.Triggered:Connect(print) p.HoldDuration = p.HoldDuration + 1', 'K[p].Triggered:Connect(print) K[p].HoldDuration = K[p].HoldDuration + 1'],
    ['two at once', 'local p = Instance.new("ProximityPrompt") p.ActionText, p.ObjectText = "a", "b"', 'local p = F.New("ProximityPrompt") K[p].ActionText, K[p].ObjectText = "a", "b"'],
    ['its class', 'if x:IsA("ProximityPrompt") or x.ClassName == "ProximityPrompt" then end', 'if K[x]:IsA("ProximityPrompt") or K[x].ClassName == "ProximityPrompt" then end'],
    ['looked for', 'local p = d:FindFirstChildOfClass("ProximityPrompt") or d:FindFirstChildWhichIsA("ProximityPrompt", true)', 'local p = F.FindFirstChildOfClass(d, "ProximityPrompt") or F.FindFirstChildWhichIsA(d, "ProximityPrompt", true)'],
    ['a class from elsewhere', 'local function make(class) return Instance.new(class) end make("UICorner")', 'local function make(class) return F.New(class) end make("UICorner")'],
    ['in a loop', 'local c = Instance.new("UIStroke") for k, v in pairs(t) do c[k] = v end', 'local c = F.New("UIStroke") for k, v in pairs(t) do K[c][k] = v end'],
    ['an old class next to it', 'Instance.new("Highlight") Instance.new("Part")', 'F.New("Highlight") Instance.new("Part")'],
    ['its service', 'game:GetService("ProximityPromptService").PromptTriggered:Connect(print)', 'F.Service("ProximityPromptService").PromptTriggered:Connect(print)'],
    ['a newer choice', 'p.Style = Enum.ProximityPromptStyle.Custom', 'K[p].Style = ("Custom")'],
  ];
  const classes = ['ProximityPrompt', 'Highlight', 'UICorner', 'UIStroke'];
  for (const [name, from, to] of cases) check(`a newer instance: ${name}`, [body(from, { classes }), modes.translate(from, { classes }).service], [to, true]);
  check('the first and the last word of a script', body('return p.Enabled', { classes }), 'return K[p].Enabled');
  check('the script says how many there are', modes.translate('Instance.new("ProximityPrompt")').text.split('\n').length, 1);
  check('lists leave out what is only for the looks', body('for _, c in pairs(f:GetChildren()) do end x = #workspace.A:GetDescendants()', { classes }), 'for _, c in pairs(F.GetChildren(f)) do end x = #F.GetDescendants(workspace.A)');
  check('names of its own are left alone', body('Instance.new("ProximityPrompt") local t = {Enabled = true, Triggered = 1} function t.Triggered() end self.Enabled = false'), 'F.New("ProximityPrompt") local t = {Enabled = true, Triggered = 1} function t.Triggered() end self.Enabled = false');
  check('only in a game that uses the class', [body('x.Enabled = true x.Triggered:Connect(print)', { classes: [] }), body('x.Enabled = true x.Triggered:Connect(print)', { classes: ['ProximityPrompt'] })], ['x.Enabled = true x.Triggered:Connect(print)', 'K[x].Enabled = true K[x].Triggered:Connect(print)']);
  check('nor when the game says so', modes.translate('task.wait(1)', { look: false }).changed, false);

  // Newer services, functions of older ones, and classes that are only tables.
  const newer = [
    ['a service', 'local s = game:GetService("MessagingService") s:PublishAsync("News", "hi")', 'local s = F.Service("MessagingService") s:PublishAsync("News", "hi")'],
    ['the chat', 'game:GetService("TextChatService").TextChannels.RBXGeneral:DisplaySystemMessage("hi")', 'F.Service("TextChatService").TextChannels.RBXGeneral:DisplaySystemMessage("hi")'],
    ['a function of Players', 'game.Players:BanAsync({UserIds = {1}, Duration = 60})', 'F.BanAsync(game.Players, {UserIds = {1}, Duration = 60})'],
    ['teleports', 'local o = Instance.new("TeleportOptions") game:GetService("TeleportService"):TeleportAsync(2, {p}, o)', 'local o = F.New("TeleportOptions") F.TeleportAsync(game:GetService("TeleportService"), 2, {p}, o)'],
    ['what came along', 'local d = player:GetJoinData().TeleportData', 'local d = F.GetJoinData(player).TeleportData'],
  ];
  for (const [name, from, to] of newer) check(`newer functions: ${name}`, [body(from), modes.translate(from).service], [to, true]);
  check('a path needs no SpecialService', [/CreatePath\(game:GetService/.test(body('game:GetService("PathfindingService"):CreatePath():ComputeAsync(a, b)')), modes.translate('game:GetService("PathfindingService"):CreatePath():ComputeAsync(a, b)').service], [true, false]);
}

// --- SpecialService itself ---
function module_() {
  const text = service.source();
  const classes = new Set(service.reference.classes.map((entry) => entry.name));
  check('nothing is left to fill in', /--@\w/.test(text), false);
  check('it is Lua 5.1', [luaulower.leftovers(text), luaulower.leftovers(service.CLIENT)], [[], []]);
  check('only ASCII', /[^\t\n\r -~]/.test(text), false);
  check('its classes', ['ProximityPrompt', 'Highlight', 'Beam', 'UICorner', 'UIStroke', 'UIGradient', 'LinearVelocity', 'AngularVelocity', 'RigidConstraint', 'Atmosphere', 'CanvasGroup'].filter((name) => !classes.has(name)), []);
  check('none that 2017 has', ['Part', 'WeldConstraint', 'UIListLayout'].filter((name) => classes.has(name)), []);
  check('a version', /^[0-9a-f]{12}$/.test(service.version()), true);
}

// --- a place ---
const script = (className, name, source) => `<Item class="${className}" referent="S${name}"><Properties><string name="Name">${name}</string><ProtectedString name="Source"><![CDATA[${source}]]></ProtectedString></Properties></Item>`;
const place = (...items) => Buffer.from(`<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" version="4"><Item class="Workspace" referent="W"><Properties><string name="Name">Workspace</string><string name="Note">\u00e9 ${'x'.repeat(40)}</string></Properties></Item>`
  + `<Item class="ServerScriptService" referent="SSS"><Properties><string name="Name">ServerScriptService</string></Properties>${items.join('')}</Item></roblox>`, 'utf8');
const texts = (bytes) => {
  const found = {};
  for (const piece of placefile.pieces(rbxbinary.placeXml(bytes).xml)) {
    placefile.replaceItems(piece.toString('latin1'), (match, open, className, props) => {
      const name = /<string\s+name="Name">([^<]*)</.exec(props);
      const source = /<ProtectedString\s+name="Source">(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))</.exec(props);
      found[name ? name[1] : className] = source ? (source[1] !== undefined ? source[1] : placefile.xmlUnescape(source[2])) : className;
      return match;
    });
  }
  return found;
};
function wholePlace() {
  const plain = place(script('Script', 'Plain', 'print("hi") workspace:GetChildren()'));
  check('a place with nothing newer needs no copy', [modes.mayNeed(plain), modes.translatePlace(plain)], [false, null]);
  check('nor does one that only looks like it', modes.translatePlace(place(script('Script', 'A', '-- SpecialService is nice'))), null);

  const mixed = place(script('Script', 'Plain', 'print("hi") workspace:GetChildren()'), script('LocalScript', 'New', '--!luau\nlocal a = 1\na += 1'), script('ModuleScript', 'Asks', 'return game:GetService("SpecialService")'));
  const done = modes.translatePlace(mixed);
  const after = texts(done.bytes);
  check('scripts that use more are translated, others not', [done.scripts, done.service, after.Plain, /\+=/.test(after.New), /WaitForChild/.test(after.Asks)], [2, true, 'print("hi") workspace:GetChildren()', false, true]);
  check('SpecialService is put in', [after.SpecialService === service.source(), after.SpecialServiceClient === service.CLIENT, after.SpecialServiceServer === service.CLIENT, after.Remote], [true, true, true, 'RemoteEvent']);
  const again = modes.translatePlace(place(script('Script', 'A', '--!luau\nlocal a = 1 a += 1')));
  check('but only for a game that asks for it', [again.service, 'SpecialService' in texts(again.bytes)], [false, false]);
  const whole = modes.translatePlace(place(script('Script', 'A', 'local a = 1 a += 1'), script('Script', 'B', 'print(1)')), { whole: true });
  check('a whole game in Luau', [whole.scripts, /\+=/.test(texts(whole.bytes).A), texts(whole.bytes).B], [1, false, 'print(1)']);
  // One script makes it, another only uses it.
  const two = texts(modes.translatePlace(place(script('Script', 'Makes', 'Instance.new("ProximityPrompt", workspace.Door)'), script('Script', 'Uses', 'workspace.Door:WaitForChild("ProximityPrompt").Triggered:Connect(print)'), script('Script', 'Not', 'script.Parent.Touched:Connect(print)'))).bytes);
  check('every script knows the classes the game uses', [/K\[workspace\.Door:WaitForChild\("ProximityPrompt"\)\]\.Triggered/.test(two.Uses), two.Not], [true, 'script.Parent.Touched:Connect(print)']);
  // One that is saved in the place, made in Studio.
  const saved = (value, more = '') => `<Item class="StringValue" referent="V"><Properties><string name="Name">ProximityPrompt</string><string name="Value">${value}</string>${more}</Properties></Item>`;
  const made = modes.translatePlace(place(saved('Radon:ProximityPrompt; ActionText=Open'), script('Script', 'Uses', 'print(script.Parent.ProximityPrompt.ActionText)')));
  const xml = rbxbinary.placeXml(made.bytes).xml.toString('latin1');
  const tags = /<BinaryString\s+name="Tags">(?:<!\[CDATA\[)?([^<\]]*)/.exec(xml);
  check('one saved in the place', [made.scripts, made.service, tags && Buffer.from(tags[1], 'base64').toString(), /K\[script\.Parent\.ProximityPrompt\]\.ActionText/.test(texts(made.bytes).Uses)], [1, true, service.TAG, true]);
  check('without a script it still needs the service', 'SpecialService' in texts(modes.translatePlace(place(saved('Radon:Highlight'))).bytes), true);
  const corner = '<Item class="StarterGui" referent="SG"><Properties><string name="Name">StarterGui</string></Properties><Item class="Frame" referent="F"><Properties><string name="Name">F</string></Properties><Item class="TextLabel" referent="T"><Properties><string name="Name">T</string></Properties></Item>'
    + '<Item class="StringValue" referent="C"><Properties><string name="Name">UICorner</string><string name="Value">Radon:UICorner</string></Properties></Item></Item></Item>';
  const round = modes.translatePlace(place(corner));
  check('what has a UICorner gets its look folder first', /name="Name">F<\/string>[\s\S]{0,60}<\/Properties>\s*<Item class="Folder"[^>]*>\s*<Properties>\s*<string name="Name">SpecialServiceLook</.test(rbxbinary.placeXml(round.bytes).xml.toString('latin1')), true);
  check('any other StringValue is one', modes.translatePlace(place(saved('Radon:Nothing')), {}), null);
  check('a tag of its own stays', (() => { const out = rbxbinary.placeXml(modes.translatePlace(place(saved('Radon:Highlight', `<BinaryString name="Tags">${Buffer.from('Mine').toString('base64')}</BinaryString>`))).bytes).xml.toString('latin1'); return Buffer.from(/<BinaryString\s+name="Tags">(?:<!\[CDATA\[)?([^<\]]*)/.exec(out)[1], 'base64').toString(); })(), `Mine\0${service.TAG}`);

  // The game's switch, and the one Studio keeps in the place.
  const newer = script('Script', 'A', 'local a = 1 a += 1');
  const marked = script('Script', 'B', '--!luau\nlocal b = 1 b += 1');
  const converted = script('Script', 'C', '--[[2017]] local S = require(game:GetService("ReplicatedStorage"):WaitForChild("SpecialService"))');
  const flagged = (on, name = 'SpecialService') => `<Item class="BoolValue" referent="RBXF"><Properties><string name="Name">${name}</string><bool name="Value">${on}</bool></Properties></Item>`;
  check('off: scripts stay as they are, and are counted', (({ bytes, wanted }) => [bytes, wanted])(modes.translatePlace(place(newer, script('Script', 'Z', 'print(1)')), { on: false })), [null, 1]);
  check('but for those with a mark', (() => { const out = modes.translatePlace(place(newer, marked), { on: false }); const now = texts(out.bytes); return [out.scripts, out.wanted, /\+=/.test(now.A), /\+=/.test(now.B)]; })(), [1, 1, true, false]);
  check('and what the converter made', (() => { const out = modes.translatePlace(place(newer, converted, saved('Radon:ProximityPrompt')), { on: false }); const now = texts(out.bytes); return [out.service, out.wanted, /\+=/.test(now.A), 'SpecialService' in now]; })(), [true, 1, true, true]);
  check('newer instances count too', modes.translatePlace(place(saved('Radon:Highlight')), { on: false }).wanted, 1);
  check('off with nothing newer', modes.translatePlace(place(script('Script', 'Z', 'print(1)')), { on: false }), null);
  const both = (xml) => [modes.switchIn(xml), modes.switchIn(rbxbinary.placeToStore(xml).bytes)];
  check('the switch in a place is found', [both(place(newer, flagged(true, 'Other'), flagged(true))), both(place(flagged(false, 'Other'), flagged(false))), both(place(flagged(true, 'Other'))), both(place(newer))],
    [[true, true], [false, false], [undefined, undefined], [undefined, undefined]]);
  check('it goes before the game\'s', [
    modes.translatePlace(place(newer, flagged(true)), { on: false, ask: true }).scripts,
    (({ bytes, switch: own, wanted }) => [bytes, own, wanted])(modes.translatePlace(place(newer, flagged(false)), { on: true, ask: true })),
    modes.translatePlace(place(newer, flagged(false)), { on: true }).scripts,
    (({ bytes, switch: own }) => [bytes, own])(modes.translatePlace(place(script('Script', 'Z', 'print(1)'), flagged(true)), { ask: true })),
  ], [1, [null, false, 1], 1, [null, true]]);
  const split = modes.translatePlace(place(script('Script', 'A', '--!luau\nlocal a = 1 a += 1\nif t[t[1]]]]><![CDATA[>0 then end')));
  check('a text in two CDATA sections', texts(split.bytes).A.replace(/&gt;/g, '>').includes('if t[t[1]]>0 then end'), true);
  check('the same from a binary file', (() => { const stored = rbxbinary.placeToStore(mixed); const made = modes.translatePlace(stored.bytes); return [rbxbinary.isBinary(stored.bytes), made && made.scripts, made && made.service]; })(), [rbxbinary.isBinary(rbxbinary.placeToStore(mixed).bytes), 2, true]);
}

// --- a server ---
let child = null;
const tokens = {};
async function ask(method, route, { body, headers } = {}) {
  const response = await fetch(`http://127.0.0.1:${PORT}/${route}`, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, headers), body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch (error) { /* not JSON */ }
  return { status: response.status, json, text };
}
const as = (name) => ({ Authorization: `Bearer ${tokens[name]}` });
const HOST = { 'X-Host-Key': 'a-key-for-tests' };
async function start() {
  child = spawn(process.execPath, [path.join(NODE, 'server.js')], {
    env: Object.assign({}, process.env, { RBX_CATALOG_CRAWL: '0', LEGACY_WEB_PORT: String(PORT), LEGACY_WEB_HTTPS_PORT: '0', LEGACY_WEB_HOSTS: '127.0.0.1' }), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  for (let i = 0; ; i++) {
    try { await ask('GET', 'api/launcher/games'); return; } catch (error) { if (i > 80) throw new Error(`the server did not start:\n${output}`); await new Promise((r) => setTimeout(r, 100)); }
  }
}
async function until(what) {
  for (let i = 0; i < 100; i++) { const got = what(); if (got) return got; await new Promise((r) => setTimeout(r, 100)); }
  return null;
}
const info = (id) => { try { return JSON.parse(fs.readFileSync(path.join(PLACES, 'running', `${id}.json`), 'utf8')); } catch (error) { return null; } };

async function server() {
  await start();
  for (const name of ['Ann', 'Bengt']) tokens[name] = (await ask('POST', 'api/launcher/login', { body: { name, password: 'a-test-password', mode: 'signup' } })).json;
  const ids = Object.fromEntries(Object.entries(tokens).map(([name, answer]) => [name, (answer.account || answer).userId]));
  for (const name of Object.keys(tokens)) tokens[name] = tokens[name].token;
  child.kill();
  await new Promise((resolve) => child.once('exit', resolve));
  const at = new Date().toISOString();
  const entry = (name, more) => Object.assign({ name, description: '', enabled: true, maxPlayers: 10, universeId: '', version: 1, createdAt: at, updatedAt: at, owner: { userId: ids.Ann, name: 'Ann' } }, more);
  fs.writeFileSync(path.join(PLACES, '3000.rbxlx'), place(script('Script', 'A', 'local a = 1 a += 1')));
  fs.writeFileSync(path.join(PLACES, '3001.rbxlx'), place(script('Script', 'A', 'local b = 1 b += 1')));
  fs.writeFileSync(path.join(root, 'Webserver', 'node', 'data', 'places.json'), JSON.stringify({ nextPlaceId: 3010, places: {
    3000: entry('Hills', { file: 'places/3000.rbxlx' }), 3001: entry('Hills: Cave', { file: 'places/3001.rbxlx', parentId: '3000' }),
  } }));
  await start();

  const on = async (id) => /On<\/string><bool name="Value">(\w+)</.exec((await ask('GET', `asset/?radon=special&placeId=${id}`)).text)[1];
  const special = async (id, all) => (await ask('GET', `asset/?radon=special&placeId=${id}${all ? '&all=1' : ''}`)).text;
  const says = (xml) => /name="Luau"?>?[\s\S]*?<bool name="Value">(\w+)</.exec(xml) || /Luau<\/string><bool name="Value">(\w+)</.exec(xml);
  check('off at first', [(await ask('GET', 'api/launcher/creator/games', { headers: as('Ann') })).status, says(await special(3000))[1]], [200, 'false']);
  check('the module only when asked for', [(await special(3000)).includes('SpecialServiceClient'), (await special(3000, true)).includes('SpecialServiceClient'), (await special('nope', true)).includes('SpecialServiceClient')], [false, true, true]);

  check('only its owner can turn it on', (await ask('POST', 'api/launcher/creator/games/3000', { headers: as('Bengt'), body: { luau: true } })).status >= 400, true);
  // An older game nobody decided for goes by what it uses, until its copy is made.
  const stored = () => JSON.parse(fs.readFileSync(path.join(root, 'Webserver', 'node', 'data', 'places.json'), 'utf8')).places;
  const older = await modes.soon('3000');
  check('an older game that uses something newer stays on', [older.scripts, stored()['3000'].special, await on(3000), await on(3001)], [1, true, 'true', 'true']);
  const switched = await ask('POST', 'api/launcher/creator/games/3000', { headers: as('Ann'), body: { special: false } });
  check('its owner turns it off', [switched.status, switched.json.game.special, await on(3000), await on(3001)], [200, false, 'false', 'false']);
  const plain = await until(() => { const now = info(3000); return now && now.stamp.split(':')[2] === 'off' ? now : null; });
  check('then its servers run the game\'s own file', plain && [plain.file, plain.wanted], [null, 1]);
  check('and the page can say that the game uses some of it', (await ask('GET', 'api/launcher/creator/games', { headers: as('Ann') })).json.games.map((game) => [game.special, game.needsSpecial]), [[false, true]]);
  check('/manage too', (await ask('GET', 'api/places', { headers: HOST })).json.places.map((one) => [one.placeId, one.specialOn, one.needsSpecial]), [['3000', false, true], ['3001', undefined, false]]);
  const turned = await ask('POST', 'api/launcher/creator/games/3000', { headers: as('Ann'), body: { luau: true } });
  check('turned on', [turned.status, turned.json.game.luau, says(await special(3000))[1], await on(3000)], [200, true, 'true', 'true']);
  const made = await until(() => { const now = info(3000); return now && now.stamp.split(':')[2] === '1' ? now : null; });
  check('its servers\' copy is made at once', made && [made.file, made.scripts, fs.existsSync(path.join(PLACES, 'running', path.basename(made.file || 'x'))), made.problems], ['places/running/3000.rbxl', 1, true, []]);
  check('and its subplace\'s', [Boolean(await until(() => info(3001))), says(await special(3001))[1]], [true, 'true']);

  const translate = async (body) => (await ask('POST', 'studio/api/translate', { body })).json;
  const both = ['local a = 1 a += 1 print("h\u00e9")', 'print(1)'];
  const whole = await translate({ placeId: 3000, scripts: both });
  check('Studio gets the whole game', whole.scripts.map((one) => [one.text ? /\+=/.test(one.text) : null, one.service]), [[false, false], [null, false]]);
  check('letters stay whole', whole.scripts[0].text.includes('h\u00e9'), true);
  check('elsewhere those that use something newer', (await translate({ placeId: 0, scripts: [...both, '--!luau\nprint(1)', 'print("a += 1")'] })).scripts.map((one) => Boolean(one.text)), [true, false, false, false]);
  check('the classes the place uses', (await translate({ placeId: 0, classes: ['ProximityPrompt'], scripts: ['x.Triggered:Connect(print)'] })).scripts.map((one) => [/K\[x\]\.Triggered/.test(one.text || ''), one.service]), [[true, true]]);
  const signs = JSON.parse(placefile.xmlUnescape(/Signs<\/string><string name="Value">([^<]*)</.exec(await special(3000))[1]));
  check('the plugin is told what to look for', [signs.sure.includes('ProximityPrompt'), signs.quoted.includes('Highlight'), signs.words.includes('+='), signs.words.includes(':GetDescendants(')], [true, true, true, true]);
  // Every script the server would change has one of these words in it (or the plugin would never ask).
  const asked = (text) => signs.words.some((word) => text.includes(word)) || signs.sure.some((word) => text.includes(word));
  check('and that covers what the server translates', ['a += 1', 'local x: number = 1', 'print(`a`)', 'for i = 1, 2 do continue end', 'local a = if b then 1 else 2', 'return if b then 1 else 2', 'print(5 // 2)', 'type A = number', 'task.wait()', 'math.clamp(1, 2, 3)', 'x:GetDescendants()', 'table.find(t, 1)', 'Random.new()', 'cf.LookVector', 'x :: number', 'r.PreSimulation:Connect(f)', 'p.AssemblyLinearVelocity = v'].filter((text) => modes.translate(text).changed && !asked(text)), []);
  check('nothing to do', [(await translate({ placeId: 0 })), (await ask('POST', 'studio/api/translate', { body: 'x' })).status, (await ask('GET', 'studio/api/translate')).status], [{ scripts: [] }, 200, 405]);

  const many = await Promise.all(Array.from({ length: 12 }, () => ask('POST', 'studio/api/translate', { body: { placeId: 0, scripts: [`--!luau\n${'local a = 1 a += 1\n'.repeat(3000)}`] } })));
  check('nobody can keep it busy', [many.some((one) => one.status === 200), many.some((one) => one.status === 429), (await translate({ placeId: 0, scripts: ['print(1)'] })).scripts.length], [true, true, 1]);

  const off = await ask('POST', 'api/places/3000', { headers: HOST, body: { luau: false } });
  check('/manage turns it off', [off.status, off.json.place.luau, off.json.place.special], [200, false, true]);
  const flag = () => ((info(3000) || {}).stamp || '').split(':')[2];
  check('and a new copy is made', await until(() => flag() === '0'), true);
  await ask('POST', 'api/places/3000', { headers: HOST, body: { converter: { luau: false } } });
  const left = await modes.soon('3000'); // (as when its next server starts)
  check('a game that wants its scripts left alone runs its own file', [left.file, left.stamp.split(':')[2]], [null, '0-']);
  await ask('POST', 'api/places/3001', { headers: HOST, body: { luau: true } });
  check('a subplace has no switch of its own', says(await special(3001))[1], 'false');

  await ask('POST', 'api/places/3000', { headers: HOST, body: { luau: true } });
  await ask('POST', 'api/places/3001', { headers: HOST, body: { parentId: '' } });
  check('a subplace that becomes its own game stays Luau', says(await special(3001))[1], 'true');
  await ask('POST', 'api/places/3001', { headers: HOST, body: { parentId: '3000' } });
  await ask('POST', 'api/places/3000', { headers: HOST, body: { luau: false } });
  await until(() => flag() === '0-');

  // What dedicated.js asks for: no second copy while the first is current.
  const probe = spawnSync(process.execPath, ['-e', `
    const modes = require(${JSON.stringify(path.join(NODE, 'lib', 'scriptmodes.js'))}); const places = require(${JSON.stringify(path.join(NODE, 'lib', 'places.js'))});
    let made = 0; const make = async () => { made++; return null; };
    (async () => { const place = places.get('3000'); await modes.running('3000', place, 'x', make); const first = made;
      const newer = Object.assign({}, place, { version: place.version + 1 }); await Promise.all([modes.running('3000', newer, 'x', make), modes.running('3000', newer, 'x', make)]);
      let error = ''; try { await modes.running('3000', Object.assign({}, place, { version: 9 }), 'x', async () => { throw new Error('no'); }); } catch (e) { error = e.message; }
      console.log(JSON.stringify([first, made, error])); })();`], { env: process.env, encoding: 'utf8' });
  check('a copy is made once per version', probe.stdout.trim(), '[0,1,"no"]');

  check('a removed place takes its copy along', [(await ask('DELETE', 'api/places/3000', { headers: HOST })).status, info(3000), fs.existsSync(path.join(PLACES, 'running', '3000.rbxl'))], [200, null, false]);
}

(async () => {
  scripts();
  instances();
  module_();
  wholePlace();
  try { await server(); } finally { if (child && child.exitCode === null) { child.kill(); await new Promise((resolve) => child.once('exit', resolve)); } }
  fs.rmSync(root, { recursive: true, force: true });
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
