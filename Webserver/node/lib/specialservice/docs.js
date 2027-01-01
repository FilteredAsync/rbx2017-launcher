'use strict';

// The reference as pages of text, for the website (tools/build-scripting-page.js)
// and for the window in Studio (lib/studio.js, tools/studio-plugin/Radon.lua):
// groups() -> [{ name, items: [{ id, name, what, about, tables, notes, examples }] }]
//   tables: [{ head: [...], rows: [{ id, cells: [...] }] }], the last cell is a
//   sentence, the others are code
// `text` in a sentence is code.

const { reference, members } = require('../specialservice');

const ORDER = ['Start here', 'In the world', 'Physics', 'Motion', 'Interface', 'Characters', 'Players', 'Chat', 'Saving', 'Between servers', 'Everyday helpers', 'Newer functions', 'Libraries', 'Stand-ins'];

const START = [
  {
    id: 'start', name: 'Scripting in Radon',
    about: 'Games here run on the Roblox of 2017. With SpecialService turned on, your scripts can also use Luau, many newer functions and newer instances like ProximityPrompt.',
    notes: [
      'Turn it on in Studio (PLUGINS, SpecialService) or in the game\'s settings on Develop. It is one switch for the whole game.',
      'Then write `count += 1`, `workspace:Raycast(...)` or `Instance.new("Highlight")` in any script, and it works in the game and in Studio\'s tests.',
    ],
    examples: [{
      title: 'Try this first', where: 'part', code: `
local prompt = Instance.new("ProximityPrompt")
prompt.ActionText = "Say hello"
prompt.Parent = script.Parent

prompt.Triggered:Connect(function(player)
	print("Hello " .. player.Name)
end)`,
    }],
  },
  {
    id: 'marks', name: 'The first line of a script',
    about: 'Tells Radon how to run this one script, whether SpecialService is on or off.',
    tables: [{ head: ['First line', ''], rows: [
      ['--!luau', 'The whole script is Luau: types, `+=`, `continue`, `if` in the middle of a line, text like `` `{n} coins` ``.'],
      ['--!backports', 'It stays the Lua of 2017, and can use everything newer on this page.'],
      ['--!lua51', 'It runs exactly as you wrote it, with nothing newer.'],
      ['(none)', 'With SpecialService on, Radon looks at what the script uses. With it off, the script runs as you wrote it.'],
    ] }],
  },
  {
    id: 'SpecialService', name: 'SpecialService',
    about: 'What newer Roblox doesn\'t have either: saved profiles, chat commands, springs and more. It is there in every game that has it turned on.',
    tables: [{ head: ['', ''], rows: [
      ['Special:Name(...)', 'How its functions are called on this page. `Special.Name(...)` works too.'],
      ['Special.Instance.new(class)', 'The same as `Instance.new(class)`, for scripts with --!lua51 on top.'],
      ['Special.typeof(value)', 'The type of a value, like "Vector3" or "Instance".'],
    ] }],
    examples: [{
      title: 'Ask for it', where: 'server', code: `
local Special = game:GetService("SpecialService")

print(Special:FormatNumber(1234567))`,
    }],
  },
  {
    id: 'instances', name: 'Newer instances',
    about: 'ProximityPrompt, Highlight, UICorner and the others here behave like real ones in your scripts: FindFirstChild, IsA, Clone, Changed, tweens and saving in the place file.',
    notes: [
      'In Studio, select a part and click Newer instances under PLUGINS. That window inserts them and changes their properties, and it has this reference with its examples.',
      'The Explorer shows them as StringValues with the name of their class.',
      'The command bar and scripts with --!lua51 on top also see a StringValue.',
      'Places from newer Studio keep theirs when you upload them.',
    ],
  },
  {
    id: 'problems', name: 'When something doesn\'t work',
    about: 'Look into the output (F9 in the game, VIEW > Output in Studio).',
    tables: [{ head: ['It says', 'What to do'], rows: [
      ['ActionText is not a valid member of StringValue', 'The script has --!lua51 on top. Take that line away.'],
      ['Unable to create an Instance of type "..."', 'Radon doesn\'t have this class. The ones on this page work.'],
      ['2017 has no ..., and Radon has no stand-in for it', 'This function is not here. Look for another way on this page.'],
      ['... only works in Scripts, not in LocalScripts', 'Do it in a Script, and tell it with a RemoteEvent what you want.'],
      ['Radon did not answer. Try again', 'Put the call into Special:Retry(3, f).'],
    ] }],
    notes: ['These are not here at all: ViewportFrame, VideoFrame, EditableImage, voice chat, parallel Luau.'],
  },
];

const KINDS = { service: 'Service', object: 'Object', special: 'SpecialService', library: 'Library' };
const WHERE = { part: 'Script in a part', server: 'Script in ServerScriptService', client: 'LocalScript in StarterPlayerScripts', gui: 'LocalScript in a ScreenGui' };

const idOf = (text) => String(text).replace(/[^\w.]+/g, '-').replace(/^-|-$/g, '');

function tablesOf(entry, id) {
  const list = members(entry);
  const front = (member) => {
    if (member.on) return `${member.on}:`;
    if (entry.kind === 'special') return 'Special:';
    if (entry.kind === 'library') return member.kind === 'method' ? 'random:' : `${entry.name}.`;
    return entry.kind === 'direct' ? `${entry.on}:` : '';
  };
  const tables = [];
  const row = (member, cells) => ({ id: `${id}.${member.name}`, cells: [...cells, member.about] });
  const of = (kinds) => list.filter((member) => kinds.includes(member.kind));
  const properties = of(['property']);
  if (properties.length > 0 && entry.kind === 'library') tables.push({ head: ['Value', ''], rows: properties.map((member) => row(member, [front(member) + member.name])) });
  else if (properties.length > 0) {
    const shown = (member) => (member.default !== undefined ? (member.type === 'string' ? `"${member.default}"` : member.default) : '');
    tables.push({ head: ['Property', 'Type', 'Default', ''], rows: properties.map((member) => row(member, [member.name, member.type.replace(/^Enum\./, ''), shown(member)])) });
  }
  const calls = of(['method', 'function']);
  if (calls.length > 0) tables.push({ head: ['Function', 'Gives', ''], rows: calls.map((member) => row(member, [`${front(member)}${member.name}(${member.args})`, member.returns || ''])) });
  const events = of(['event']);
  if (events.length > 0) tables.push({ head: ['Event', ''], rows: events.map((member) => row(member, [`${member.name}(${member.args})`])) });
  if (entry.list) tables.push({ head: ['Functions', ''], rows: [{ id: `${id}.list`, cells: [entry.list.split(/ (?=\w+\()/).map((call) => `${entry.name}.${call}`).join('  '), entry.about] }] });
  return tables;
}

let made = null;
function groups() {
  if (made) return made;
  const found = new Map(ORDER.map((name) => [name, []]));
  const add = (group, entry, kind) => {
    const name = entry.name;
    const id = idOf(name);
    const notes = [...(entry.notes || [])];
    if (entry.special) notes.push(`SpecialService has these too: \`Special:${members(entry)[0].name}(${entry.on}, ...)\`.`);
    if (entry.nothing) notes.push(`Scripts can set these, but nothing happens: ${entry.nothing.split(' ').join(', ')}.`);
    const item = { id, name, what: kind, about: entry.about || `Newer functions of ${name}.`, tables: tablesOf(entry, id), notes, examples: [] };
    if (entry.new) item.fresh = true;
    item.examples = (entry.examples || []).map((example) => ({ title: example.title, where: WHERE[example.where], put: example.where, code: example.code.trim() }));
    found.get(group).push(item);
  };
  for (const item of START) {
    found.get('Start here').push(Object.assign({ what: '', notes: [], examples: [] }, item, {
      tables: (item.tables || []).map((table) => ({ head: table.head, rows: table.rows.map((cells) => ({ cells })) })),
      examples: (item.examples || []).map((example) => ({ title: example.title, where: WHERE[example.where], put: example.where, code: example.code.trim() })),
    }));
  }
  const simple = reference.classes.filter((entry) => entry.simple);
  for (const entry of reference.classes) if (entry.base) add(entry.group, entry, 'Instance');
  for (const entry of reference.services) add(entry.group, Object.assign({ kind: 'service' }, entry), KINDS.service);
  for (const entry of reference.functions) add(entry.group, entry, KINDS.special);
  for (const entry of reference.direct) add(entry.group, entry, '');
  for (const entry of reference.objects) add(entry.group, entry, entry.table ? 'Instance' : KINDS.object);
  for (const entry of reference.libraries) add('Libraries', Object.assign({ kind: 'library' }, entry), KINDS.library);
  found.get('Stand-ins').push({ id: 'Stand-ins', name: 'Classes that become others', what: '', about: 'Instance.new and uploaded places take these. They do what the older class does.', notes: [], examples: [],
    tables: [{ head: ['Class', ''], rows: simple.map((entry) => ({ id: entry.name, cells: [entry.name, entry.about] })) }] });
  found.get('Stand-ins').push({ id: 'Enums', name: 'Newer enums', what: '', about: 'Written as always: `Enum.HighlightDepthMode.Occluded`. In 2017 they are texts, so print shows "Occluded".', notes: [], examples: [],
    tables: [{ head: ['Enum', 'Items'], rows: Object.entries(reference.enums).map(([name, items]) => ({ id: `Enum.${name}`, cells: [name, items.join(', ')] })) }] });
  made = ORDER.map((name) => ({ name, items: found.get(name) })).filter((group) => group.items.length > 0);
  return made;
}

module.exports = { groups, START, WHERE };
