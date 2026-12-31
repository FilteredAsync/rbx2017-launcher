'use strict';

// SpecialService: newer Roblox features for games written for 2017.
//
//   local Special = game:GetService("SpecialService")
//   Special:GetDescendants(workspace)
//   Special.Instance.new("ProximityPrompt", part)
//
// The engine has no such service. It is a ModuleScript (specialservice/*.lua,
// with the converter's stand-ins from lib/luacompat.js) that Radon puts into
// ReplicatedStorage of a game whose scripts ask for it (lib/scriptmodes.js),
// and a LocalScript that has every player's client draw its instances.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { HELPERS, LIBRARY, RANDOM } = require('./luacompat');

const reference = require('./specialservice/reference');

const NAME = 'SpecialService';
const DIR = path.join(__dirname, 'specialservice');

// The stand-ins service.lua uses.
const USED = ['GetDescendants', 'GetAttribute', 'SetAttribute', 'GetAttributes', 'GetAttributeChangedSignal', 'HasTag', 'AddTag', 'RemoveTag', 'GetTags',
  'CSGetTagged', 'CSGetInstanceAddedSignal', 'CSGetInstanceRemovedSignal', 'GetPivot', 'PivotTo', 'GetScale', 'ScaleTo', 'GetBoundingBox', 'Once',
  'RaycastParams', 'Raycast', 'GetPartBoundsInBox', 'GetPartBoundsInRadius', 'GetPartsInPart', 'CreatePath', 'typeof'];
const LIBRARIES = ['math', 'table', 'string', 'task', 'bit32', 'buffer', 'coroutine', 'os', 'Vector3', 'Vector2', 'UDim2', 'CFrame', 'Color3', 'OverlapParams', 'DateTime'];

// The files of the module, in this order. All but the first are blocks of their
// own: Lua 5.1 has room for 200 locals in one.
const PARTS = ['kit', 'movement', 'interface', 'prompt', 'servers', 'data', 'chat', 'character', 'things'];

// --- the reference as data -------------------------------------------------------------------

// The lines of "members" (reference.js) -> [{ kind, name, type, default, args, returns, about, on }].
function members(entry) {
  return String(entry.members || '').split('\n').filter((line) => line.trim() !== '').map((line) => {
    const [, what, about] = /^(.*?)\s*-- (.*)$/.exec(line) || [];
    const property = /^\.?(\w+): ([\w.]+)(?: =(?: (.*))?)?$/.exec(what || '');
    if (property) return { kind: 'property', name: property[1], type: property[2], default: property[3] === 'nil' ? undefined : property[3] || (property[2] === 'string' ? '' : undefined), about };
    const call = /^(event |(\w*)([:.]))(\w+)\((.*?)\)(?: -> (.+))?$/.exec(what || '');
    if (!call) throw new Error(`reference.js, ${entry.name}: cannot read "${line}"`);
    return { kind: { ':': 'method', '.': 'function' }[call[3]] || 'event', name: call[4], args: call[5], returns: call[6], about, on: call[2] || undefined };
  });
}

// The classes as the module's tables.
const quoted = (text) => JSON.stringify(text);
function schema() {
  return reference.classes.filter((entry) => entry.base).map((entry) => {
    const all = members(entry);
    const rows = all.filter((member) => member.kind === 'property').map((member) => {
      const newer = reference.enums[member.type.replace(/^Enum\./, '')];
      return `{${quoted(member.name)}, ${quoted(member.type === 'Instance' ? 'object' : member.type)}, ${member.default === undefined ? 'nil' : quoted(member.default)}${newer ? `, ${quoted(newer.join(' '))}` : ''}}`;
    });
    const events = all.filter((member) => member.kind === 'event').map((member) => `${member.name} = true`);
    return `\t${entry.name} = {base = ${quoted(`Instance ${entry.base === 'Instance' ? '' : entry.base}`.trim())}, nothing = ${quoted(entry.nothing || '')}, into = ${quoted(entry.into)}, pick = ${quoted(entry.pick)}, events = {${events.join(', ')}}, properties = {\n\t\t${rows.join(',\n\t\t')}}},`;
  }).join('\n');
}
const simple = () => reference.classes.filter((entry) => entry.simple).map((entry) => `${entry.name} = ${quoted(entry.simple)}`).join(', ');

// --- the module ------------------------------------------------------------------------------

let built = null;

// The ModuleScript's text (ASCII).
function source() {
  if (built) return built;
  const file = (name) => fs.readFileSync(path.join(DIR, `${name}.lua`), 'utf8').trimEnd();
  const helpers = USED.map((name) => {
    if (!HELPERS[name]) throw new Error(`SpecialService: no stand-in ${name}`);
    return `\t${name} = ${HELPERS[name]},`;
  });
  const library = LIBRARIES.map((name) => `\t${name} = {\n${Object.entries(LIBRARY[name])
    .map(([member, value]) => `\t\t${member} = ${value === 'HELPER_split' ? HELPERS.split : value},`).join('\n')}\n\t},`);
  const parts = PARTS.map((name, i) => (i === 0 ? file(name) : `do\n${file(name)}\nend`));
  const pieces = { helpers: `\n${helpers.join('\n')}\n`, random: RANDOM, library: `\n${library.join('\n')}\n`, parts: [...parts, file('start')].join('\n\n'), schema: `\n${schema()}\n`, simple: simple() };
  const fill = (text) => text.replace(/--@(\w+)\b/g, (match, name) => (pieces[name] === undefined ? match : fill(pieces[name])));
  // (Every player gets it: without what only people need.)
  const [head, ...rest] = fill(file('service')).split('\n\n');
  built = `${head}\n\n${rest.join('\n\n').split('\n').filter((line) => !/^\s*(?:--(?!\[\[)|$)/.test(line)).map((line) => line.replace(/^\t+/, '')).join('\n')}\n`;
  return built;
}

// The LocalScript for StarterPlayerScripts, and the Script for
// ServerScriptService: a LinearVelocity moves a part without any script too.
const CLIENT = `-- Runs the newer instances of this game (added by Radon).\nrequire(game:GetService("ReplicatedStorage"):WaitForChild("${NAME}"))\n`;

// Changes when the module does.
const version = () => crypto.createHash('sha1').update(source()).update(CLIENT).digest('hex').slice(0, 12);

// The tag the newer instances carry (kit.lua).
const TAG = 'RadonInstance';

module.exports = { NAME, TAG, source, CLIENT, version, members, reference };
