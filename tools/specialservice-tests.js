'use strict';

// Checks that SpecialService (Webserver/node/lib/specialservice) and its
// reference say the same: every function, property, event, class, service and
// enum in the code is in the reference, and the other way round; that every
// example is good code; and that the website has the newest reference. What it
// all does can only be seen in a game.
//   node tools/specialservice-tests.js

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const LIB = path.join(__dirname, '..', 'Webserver', 'node', 'lib');
const service = require(path.join(LIB, 'specialservice.js'));
const modes = require(path.join(LIB, 'scriptmodes.js'));
const docs = require(path.join(LIB, 'specialservice', 'docs.js'));
const luacompat = require(path.join(LIB, 'luacompat.js'));

const { reference, members } = service;
const lua = Object.fromEntries(fs.readdirSync(path.join(LIB, 'specialservice')).filter((name) => name.endsWith('.lua')).map((name) => [name.slice(0, -4), fs.readFileSync(path.join(LIB, 'specialservice', name), 'utf8')]));
const all = Object.values(lua).join('\n');

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}
// Both ways: what only one of them has.
function same(name, code, told) {
  const [a, b] = [new Set(code), new Set(told)];
  check(`${name}: in the code, not in the reference`, [...a].filter((one) => !b.has(one)), []);
  check(`${name}: in the reference, not in the code`, [...b].filter((one) => !a.has(one)), []);
}
const every = (pattern, text) => [...text.matchAll(pattern)].map((match) => match[1]);
const names = (entry, ...kinds) => members(entry).filter((member) => kinds.length === 0 || kinds.includes(member.kind)).map((member) => member.name);
const entries = ['classes', 'services', 'objects', 'functions', 'direct', 'libraries'].flatMap((key) => reference[key].map((entry) => Object.assign({ key }, entry)));
const entry = (name) => entries.find((one) => one.name === name);

// --- Special.* -----------------------------------------------------------------------------------

const loop = /for _, name in ipairs\(\{([^}]*)\}\) do method\(name, helpers\[name\]\) end/.exec(lua.service)[1];
const functions = [...every(/\bmethod\("(\w+)"/g, all), ...every(/"(\w+)"/g, loop)];
const libraries = every(/^\t(\w+) = \{$/gm, service.source().replace(/^(\w+) = \{$/gm, '\t$1 = {'));
const told = [...reference.functions.flatMap((one) => names(one)), ...reference.direct.filter((one) => one.special).flatMap((one) => names(one))];
same('Special:Name()', functions, told);
check('no name twice', told.filter((name, i) => told.indexOf(name) !== i), []);

// What stands in a table of its own: Special.Spring.new and so on.
const makes = every(/^(?:\tlocal \w+ = )?Special\.(\w+) = /gm, all);
const start = JSON.stringify(docs.START);
for (const name of makes) check(`Special.${name} is told of`, name === 'Kit' || Boolean(entry(name)) || start.includes(`Special.${name}`) || name === 'Enum' || /RaycastParams/.test(name), true);

// --- classes, services and objects -----------------------------------------------------------------

same('services', every(/^services\.(\w+) = /gm, all), reference.services.map((one) => one.name));
same('classes that are tables', every(/^function makers\.(\w+)\(/gm, all), reference.classes.filter((one) => one.table).map((one) => one.name));
same('behaviours', [...every(/^behaviours\.(\w+) = /gm, all), ...every(/^decoration\("(\w+)"\)/gm, all)], reference.classes.filter((one) => one.base).map((one) => one.name));
for (const one of reference.classes) {
  if (!one.base) continue;
  const own = new RegExp(String.raw`^\tmethods\.${one.name} = \{\n([\s\S]*?)^\t\}`, 'm').exec(all);
  same(`functions of ${one.name}`, own ? every(/^\t\t(\w+) = function/gm, own[1]) : [], names(one, 'method'));
  const events = names(one, 'event');
  check(`events of ${one.name} are fired`, events.filter((name) => !new RegExp(`"${name}"`).test(all)), []);
  check(`properties of ${one.name} are used`, names(one, 'property').filter((name) => !new RegExp(String.raw`\b${name}\b`).test(`${lua.kit}${lua.movement}${lua.interface}${lua.prompt}`)), []);
}

// table -> the name of its functions' owner in the code
const pieces = {
  MessagingService: ['servers', 'Messaging'], MemoryStoreService: ['servers', 'Memory'], MemoryStoreQueue: ['servers', 'queue'], TeleportOptions: ['servers', 'options'],
  ProfileStore: ['data', 'store'], Profile: ['data', 'profile'], Leaderboard: ['data', 'board'],
  Spring: ['things', 'spring'], Sequence: ['things', 'sequence'], Cleaner: ['things', 'cleaner'], Zone: ['things', 'zone'], Signal: ['service', 'signal'],
};
const USUAL = new Set(['IsA', 'Destroy']); // what every instance has
for (const [name, [file, owner]] of Object.entries(pieces)) {
  const code = every(new RegExp(String.raw`function ${owner}:(\w+)\(`, 'g'), lua[file]);
  const more = every(new RegExp(String.raw`\b${owner}\.([A-Z]\w+) = ${owner}\.`, 'g'), lua[file]);
  const known = names(entry(name), 'method');
  same(`functions of ${name}`, [...code, ...more].filter((one) => known.includes(one) || !USUAL.has(one)), known);
}
const mapCode = lua.servers.slice(lua.servers.indexOf('local function mapFunctions'), lua.servers.indexOf('function Memory:GetQueue'));
const [both, sorted, hash] = [mapCode.slice(0, mapCode.indexOf('function Memory:GetSortedMap')), mapCode.slice(mapCode.indexOf('function Memory:GetSortedMap'), mapCode.indexOf('function Memory:GetHashMap')), mapCode.slice(mapCode.indexOf('function Memory:GetHashMap'))].map((text) => every(/function map:(\w+)\(/g, text));
same('functions of MemoryStoreSortedMap', [...both, ...sorted], names(entry('MemoryStoreSortedMap'), 'method'));
same('functions of MemoryStoreHashMap', [...both, ...hash], names(entry('MemoryStoreHashMap'), 'method'));
const springs = /local get = \{([\s\S]*?)\n\t\}/.exec(lua.things)[1];
same('properties of Spring', every(/^\t\t(\w+) = /gm, springs), names(entry('Spring'), 'property'));
same('properties of TextChatCommand', every(/(\w+) = (?:""|true)/g, /local command, state, removes = \{\}, \{([^\n]*)\}, \{\}/.exec(lua.chat)[1]).filter((name) => name !== 'AutocompleteVisible'), names(entry('TextChatCommand'), 'property'));
same('functions of Path', every(/function p:(\w+)\(/g, luacompat.HELPERS.CreatePath).filter((name) => !['GetPointCoordinates', 'Destroy'].includes(name)), names(entry('Path'), 'method'));

// --- newer functions of older things ----------------------------------------------------------------

same('functions through SpecialService', every(/^function F\.(\w+)\(/gm, all.replace(lua.kit, '')), reference.methods.map((one) => one.name));
for (const one of reference.methods) check(`${one.name} is on its page`, Boolean(entry(one.page)) && names(entry(one.page)).includes(one.name), true);
for (const one of reference.direct) {
  const known = new Set([...reference.methods.map((method) => method.name), ...functions]);
  check(`${one.name}: its functions are there`, names(one).filter((name) => !known.has(name)), []);
}

// --- libraries --------------------------------------------------------------------------------------

const listed = (one) => (one.list ? every(/(\w+)\(/g, one.list) : names(one));
const Random = /Random = \{\} do ([\s\S]*)$/.exec(luacompat.RANDOM)[1];
for (const one of reference.libraries) {
  if (one.name === 'Random') same('Random', ['new', ...every(/function r:(\w+)\(/g, Random).filter((name) => name !== 'NextUnitVector')], names(one));
  else same(one.name, Object.keys(luacompat.LIBRARY[one.name]), listed(one));
}
check('the module has these libraries', reference.libraries.map((one) => one.name).filter((name) => name !== 'Random' && !libraries.includes(name)), []);

// --- Studio's window (tools/studio-plugin/Window.lua) -------------------------------------------------

const windowLua = fs.readFileSync(path.join(__dirname, 'studio-plugin', 'Window.lua'), 'utf8');
same('classes in the window', every(/"(\w+)"/g, /local ORDER = \{([^}]*)\}/.exec(windowLua)[1]), reference.classes.filter((one) => one.base).map((one) => one.name));
check('it knows where each goes', reference.classes.filter((one) => one.base && !(/^\w+( \w+)*$/.test(one.into) && /^Select .*\.$/.test(one.pick))).map((one) => one.name), []);
const fields = new Set([...every(/^\t\t(\w+) = \{(?:short|rgb|function)/gm, windowLua), ...every(/kind == "(\w+)"/g, windowLua)]);
check('it has a field for each kind', [...new Set(reference.classes.filter((one) => one.base).flatMap((one) => members(one)).filter((member) => member.kind === 'property').map((member) => member.type))].filter((type) => !type.startsWith('Enum.') && !fields.has(type)), []);
check('it is plain ASCII', /[^\x00-\x7f]/.test(windowLua), false);

// --- the texts --------------------------------------------------------------------------------------

const enumTypes = entries.flatMap((one) => members(one)).map((member) => /^Enum\.(\w+)$/.exec(member.type || '')).filter(Boolean).map((match) => match[1]);
const usedText = `${JSON.stringify(entries)}${JSON.stringify(docs.START)}`;
check('newer enums are used', Object.keys(reference.enums).filter((name) => !enumTypes.includes(name) && !usedText.includes(`Enum.${name}`)), []);

let count = 0;
for (const group of docs.groups()) {
  for (const item of group.items) {
    for (const example of item.examples) {
      count += 1;
      const done = modes.translate(example.code);
      check(`the example "${example.title}" is good code`, [done.problems, /[^\x00-\x7f]/.test(example.code), typeof example.where], [[], false, 'string']);
      const asks = /SpecialService/.test(example.code);
      check(`the example "${example.title}" asks for SpecialService when it uses it`, /\bSpecial[.:]/.test(example.code), asks);
    }
  }
}
check('there are examples', count > 40, true);
const pages = docs.groups().flatMap((group) => group.items);
check('every id is there once', pages.map((item) => item.id).filter((id, i, ids) => ids.indexOf(id) !== i), []);
check('sentences end', pages.flatMap((item) => [item.about, ...item.notes, ...item.tables.flatMap((table) => (table.head[1] === 'Items' ? [] : table.rows.map((row) => row.cells[row.cells.length - 1])))]).filter((text) => !/[.?!]$/.test(text)), []);
check('the module is plain ASCII', /[^\x00-\x7f]/.test(service.source()), false);
check('and is not too big for a script', service.source().length < 199999, true);

// A beam of a place file keeps its picture, as either Studio wrote it.
const beam = (content) => /name="Value">([^<]*)</.exec(require(path.join(LIB, 'specialservice', 'fromplace.js')).convert('Beam', '<Item class="Beam" referent="A">',
  `<Content name="Texture${content}</Content><float name="TextureLength">12.5</float><string name="Name">Beam</string>`, null).props)[1];
check('the picture of a beam', [beam('"><url>rbxassetid://5</url>'), beam('Content"> <uri>rbxassetid://5</uri> '), beam('"><null></null>')],
  ['Radon:Beam; Texture=rbxassetid://5; TextureLength=12.5', 'Radon:Beam; Texture=rbxassetid://5; TextureLength=12.5', 'Radon:Beam; TextureLength=12.5']);

const page = spawnSync(process.execPath, [path.join(__dirname, 'build-scripting-page.js'), '--check'], { encoding: 'utf8', windowsHide: true });
check('the website has it', page.stdout.trim(), 'up to date');

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
