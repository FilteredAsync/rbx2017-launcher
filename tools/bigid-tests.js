'use strict';

// Asset IDs too big for the 2017 engine (Webserver/node/lib/bigids.js).
//   node tools/bigid-tests.js

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bigids-'));
fs.cpSync(path.join(__dirname, '..', 'Webserver', 'node', 'lib'), path.join(root, 'Webserver', 'node', 'lib'), { recursive: true });
fs.mkdirSync(path.join(root, 'Webserver', 'node', 'data'));
const lib = (name) => require(path.join(root, 'Webserver', 'node', 'lib', name));
const bigids = lib('bigids');
const scriptmodes = lib('scriptmodes');
const rbxbinary = lib('rbxbinary');

let passed = 0;
let failed = 0;
function check(what, got, wanted) {
  const ok = JSON.stringify(got) === JSON.stringify(wanted);
  if (ok) passed++; else { failed++; console.log(`FAILED: ${what}\n  got    ${JSON.stringify(got)}\n  wanted ${JSON.stringify(wanted)}`); }
}
const short = (text, ids) => { const out = bigids.inScript(text, ids); return out && out.replace(/^(--\[\[2017\]\])?local function __rbx2017Id.*? return s end /, '$1'); };
const LONG = 104928374928374;

check('a stand-in fits 32 bits', [9046863253, LONG, 2147483648].map(bigids.standIn).every((id) => id >= 1900000000 && id < 2100000000), true);
check('an ID that fits has none', bigids.standIn(1818), 1818);
bigids.note([LONG, '9046863253', 55]);
check('the real ID of a stand-in', bigids.real(String(bigids.standIn(LONG))), String(LONG));
check('the real ID of what Lua wrote', [bigids.real('1.0492837492837e+14'), bigids.real('1.0492837492837e 14')], [String(LONG), String(LONG)]);
check('other texts stay', ['1818', '1950000000', 'abc', '104928374928374'].map(bigids.real), ['1818', '1950000000', 'abc', '104928374928374']);
check('they are kept', JSON.parse(fs.readFileSync(path.join(root, 'Webserver', 'node', 'data', 'big-ids.json'), 'utf8')), [String(LONG), '9046863253']);
check('numbers in a text', [...bigids.inText('a = 9046863253 b="rbxassetid://104928374928374" c = 1700000000 d = 0.12345678901 e1234567890123')], [9046863253, LONG]);

check('a call', short('M:GetProductInfo(9046863253)'), 'M:GetProductInfo(__rbx2017Id(9046863253))');
check('the second argument', short('M:PromptPurchase(f(1, 2), t[1], true)'), 'M:PromptPurchase(f(1, 2), __rbx2017Id(t[1]), true)');
check('inside another call', short('pcall(function() x = M:LoadAsset(id) end)'), 'pcall(function() x = M:LoadAsset(__rbx2017Id(id)) end)');
check('an event', short('M.PromptPurchaseFinished:connect(function(p, id) if id == 1 then f() end end)'), 'M.PromptPurchaseFinished:connect(__rbx2017Id(function(p, id) if id == 1 then f() end end))');
check('receipts', short('M.ProcessReceipt = function(info) for i = 1, 2 do f() end return 1 end\nx = 1'), 'M.ProcessReceipt = __rbx2017Id(function(info) for i = 1, 2 do f() end return 1 end)\nx = 1');
check('a named handler', short('M.ProcessReceipt = Shop.receipt\nfoo()'), 'M.ProcessReceipt = __rbx2017Id(Shop.receipt)\nfoo()');
check('a function of that name', short('function Shop:GetProductInfo(id) end'), null);
check('a converted script keeps its mark first', short('--[[2017]]M:LoadAsset(x)'), '--[[2017]]M:LoadAsset(__rbx2017Id(x))');
check('an address', short('a.Image = "rbxassetid://" .. Info.Image\nfoo()', [LONG]), 'a.Image = "rbxassetid://" .. __rbx2017Id(Info.Image, true)\nfoo()');
check('with tostring', short("a = 'http://www.roblox.com/asset/?id=' .. tostring(t[i].id) .. '&x=1'", [LONG]), "a = 'http://www.roblox.com/asset/?id=' .. __rbx2017Id(t[i].id, true) .. '&x=1'");
check('the next line is not part of it', short('a = "rbxassetid://" .. id\n(f or g)()', [LONG]), 'a = "rbxassetid://" .. __rbx2017Id(id, true)\n(f or g)()');
check('only with IDs that long', short('a = "rbxassetid://" .. id', [9046863253]), null);
check('a format', short('a = ("rbxassetid://%d"):format(9046863253)'), 'a = ("rbxassetid://%.0f"):format(9046863253)');
check('nothing to do', short('print("rbxassetid://9046863253")'), null);

// In a real Lua 5.1, where there is one.
const lua = ['lua5.1', 'lua'].find((name) => { const run = spawnSync(name, ['-v'], { encoding: 'utf8' }); return !run.error && /5\.1/.test(run.stdout + run.stderr); });
if (lua) {
  const code = bigids.inScript(`
    game = { GetService = function() return { Preload = function(_, url) told = url end } end }
    M = { GetProductInfo = function(_, id) return id end, PromptPurchaseFinished = { connect = function(_, f) back = f end } }
    local id = ${LONG}
    M.PromptPurchaseFinished:connect(function(p, got) event = got end)
    M.ProcessReceipt = function(info) return info.ProductId end
    local asked = M:GetProductInfo(id)
    back(1, asked)
    print(asked, string.format("%.0f", event), "rbxassetid://" .. id, M:GetProductInfo(5), M:GetProductInfo("x"), told)
    print(string.format("%.0f", M.ProcessReceipt({ ProductId = asked, x = 1 })), M.ProcessReceipt({ ProductId = 7 }))`);
  const file = path.join(root, 'a.lua');
  fs.writeFileSync(file, code);
  const run = spawnSync(lua, [file], { encoding: 'utf8' });
  check('in Lua 5.1', run.stdout.trim().split(/\s+/), [String(bigids.standIn(LONG)), String(LONG), `rbxassetid://${LONG}`, '5', 'x', `http://www.roblox.com/asset/?told=${LONG}`, String(LONG), '7']);
}

// A whole place: the copy its servers run.
const place = (source) => Buffer.from(`<roblox version="4"><Item class="ServerScriptService" referent="A"><Properties><string name="Name">S</string></Properties><Item class="Script" referent="B"><Properties><string name="Name">Shop</string><ProtectedString name="Source"><![CDATA[${source}]]></ProtectedString></Properties></Item></Item></roblox>`);
const made = scriptmodes.translatePlace(place('M:GetProductInfo(3333333333)'), { on: false });
check('a place with the switch off', [made.onlyIds, made.scripts, bigids.real(String(bigids.standIn(3333333333)))], [true, 0, '3333333333']);
check('a place without such IDs', scriptmodes.translatePlace(place('M:GetProductInfo(33)'), { on: false }), null);
check('IDs that fit, written out', bigids.inScript('M:GetProductInfo(1818) M:AwardBadge(p, 142376088)', [3333333333]), null);

// A binary place: only its scripts change.
const binary = rbxbinary.placeToStore(place('print("caf\xc3\xa9")\r\nM:GetProductInfo(3333333333)')).bytes;
const inside = scriptmodes.translatePlace(binary, { on: false });
const read = (bytes) => rbxbinary.toXml(bytes).xml.toString('latin1');
check('a binary place', [rbxbinary.isBinary(binary), rbxbinary.isBinary(inside.bytes), inside.onlyIds], [true, true, true]);
check('its script', /M:GetProductInfo\(__rbx2017Id\(3333333333\)\)/.test(read(inside.bytes)), true);
check('and nothing else', read(inside.bytes).replace(/local function __rbx2017Id.*?return s end /, '').replace('__rbx2017Id(3333333333)', '3333333333') === read(binary), true);
check('a binary place without such IDs', scriptmodes.translatePlace(rbxbinary.placeToStore(place('M:GetProductInfo(33)')).bytes, { on: false }), null);
check('a script marked lua51', scriptmodes.translatePlace(place('--!lua51\nM:GetProductInfo(3333333333)'), { on: false }), null);

fs.rmSync(root, { recursive: true, force: true });
console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
