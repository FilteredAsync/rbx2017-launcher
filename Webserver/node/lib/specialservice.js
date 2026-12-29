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

const NAME = 'SpecialService';
const DIR = path.join(__dirname, 'specialservice');

// The stand-ins service.lua uses.
const USED = ['GetDescendants', 'GetAttribute', 'SetAttribute', 'GetAttributes', 'GetAttributeChangedSignal', 'HasTag', 'AddTag', 'RemoveTag', 'GetTags',
  'CSGetTagged', 'CSGetInstanceAddedSignal', 'CSGetInstanceRemovedSignal', 'GetPivot', 'PivotTo', 'GetScale', 'ScaleTo', 'GetBoundingBox', 'Once',
  'RaycastParams', 'Raycast', 'GetPartBoundsInBox', 'GetPartBoundsInRadius', 'GetPartsInPart', 'typeof'];
const LIBRARIES = ['math', 'table', 'string', 'task', 'bit32', 'buffer', 'coroutine', 'os', 'Vector3', 'Vector2', 'UDim2', 'CFrame', 'Color3', 'OverlapParams', 'DateTime'];

let built = null;

// The ModuleScript's text (ASCII).
function source() {
  if (built) return built;
  const service = fs.readFileSync(path.join(DIR, 'service.lua'), 'utf8');
  const instances = fs.readFileSync(path.join(DIR, 'instances.lua'), 'utf8');
  const helpers = USED.map((name) => {
    if (!HELPERS[name]) throw new Error(`SpecialService: no stand-in ${name}`);
    return `\t${name} = ${HELPERS[name]},`;
  });
  const library = LIBRARIES.map((name) => `\t${name} = {\n${Object.entries(LIBRARY[name])
    .map(([member, value]) => `\t\t${member} = ${value === 'HELPER_split' ? HELPERS.split : value},`).join('\n')}\n\t},`);
  const pieces = { helpers: `\n${helpers.join('\n')}\n`, random: RANDOM, library: `\n${library.join('\n')}\n`, instances };
  built = service.replace(/--@(helpers|random|library|instances)\b/g, (match, name) => pieces[name]);
  return built;
}

// The LocalScript for StarterPlayerScripts.
const CLIENT = `-- Draws ${NAME}'s instances (added by Radon).\nrequire(game:GetService("ReplicatedStorage"):WaitForChild("${NAME}"))\n`;

// Changes when the module does.
const version = () => crypto.createHash('sha1').update(source()).update(CLIENT).digest('hex').slice(0, 12);

// The names of its newer classes, for scripts that say Instance.new("Highlight").
function classes() {
  const names = new Set();
  const text = source();
  for (const m of text.matchAll(/^classes\.(\w+) = |^decoration\("(\w+)"/gm)) names.add(m[1] || m[2]);
  for (const m of (/^local SIMPLE = \{(.*)\}/m.exec(text) || ['', ''])[1].matchAll(/(\w+) = /g)) names.add(m[1]);
  return names;
}

module.exports = { NAME, source, CLIENT, version, classes };
