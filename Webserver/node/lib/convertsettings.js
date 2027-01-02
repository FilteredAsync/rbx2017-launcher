'use strict';

// Which steps of the place converter run (lib/placefile.js convertPlace
// options.steps), set on /manage (Games, Converter):
//
//   Webserver/node/data/converter-settings.json   { "steps": { "<key>": false, ... } }
//                                                  the server's defaults
//   data/places.json, a place's "converter"        { "<key>": true|false }
//                                                  that game's own rule
//
// A game's rule wins over the defaults; a step nobody set is on, as before
// there were settings. Format fixes the 2017 engine needs to load a file at
// all (value types, terrain, misplaced objects...) always run.

const fs = require('fs');
const path = require('path');
const core = require('./core');

const FILE = core.rootPath('Webserver', 'node', 'data', 'converter-settings.json');

// In the order /manage shows them.
const STEPS = [
  { key: 'luau', group: 'Scripts', label: 'Rewrite Luau into 2017 Lua', hint: 'Types, continue, x += 1, if-expressions, `strings`' },
  { key: 'standIns', group: 'Scripts', label: 'Stand-ins for newer classes and properties', hint: 'Also guards scripts that set newer properties' },
  { key: 'gamePatches', group: 'Scripts', label: 'Game-specific fixes' },
  { key: 'newer', group: 'Objects', label: 'Newer instances through SpecialService', hint: 'ProximityPrompt, Highlight, UICorner, UIStroke, UIGradient, LinearVelocity...' },
  { key: 'attributes', group: 'Objects', label: 'Attributes as value objects', hint: 'In __2017Attributes folders' },
  { key: 'unionShapes', group: 'Objects', label: 'Meshes and unions collide with their real shape', hint: 'Off: solid boxes' },
  { key: 'coreGui', group: 'Objects', label: 'Drop the newer built-in core UI', hint: 'A RobloxGui copy in StarterGui' },
  { key: 'chat', group: 'Objects', label: 'Swap a newer chat for the 2017 chat' },
  { key: 'playerModule', group: 'Objects', label: 'PlayerModule stand-in' },
  { key: 'localization', group: 'Objects', label: 'Localization tables as ModuleScripts' },
  { key: 'wrapLists', group: 'Objects', label: 'Wrapping lists as grids' },
  { key: 'assetLinks', group: 'Objects', label: 'Rewrite asset links', hint: 'roblox.com, rbxthumb://, rbxgameasset://' },
  { key: 'filteringEnabled', group: 'Workspace', label: 'Turn on FilteringEnabled', hint: 'When the file leaves it out' },
  { key: 'pgsSolver', group: 'Workspace', label: 'Turn on the PGS solver', hint: 'When the file leaves it out' },
  { key: 'streaming', group: 'Workspace', label: 'Turn off StreamingEnabled' },
];
const KEYS = new Set(STEPS.map((step) => step.key));

// { key: true|false } with only known keys and real booleans; null when empty.
function clean(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  for (const step of STEPS) if (typeof value[step.key] === 'boolean') out[step.key] = value[step.key];
  return Object.keys(out).length > 0 ? out : null;
}

// The server's defaults: every step, true or false.
function defaults() {
  const saved = clean((core.readJsonFile(FILE) || {}).steps) || {};
  const out = {};
  for (const step of STEPS) out[step.key] = saved[step.key] !== false;
  return out;
}

function saveDefaults(value) {
  const steps = {};
  const given = clean(value) || {};
  for (const step of STEPS) steps[step.key] = given[step.key] !== false;
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  if (!core.writeFileAtomic(FILE, `${JSON.stringify({ steps }, null, 2)}\n`)) throw new Error('could not save the converter settings');
  return steps;
}

// The steps for a place (its library entry, or null for a new upload):
// the defaults with its rule on top.
function stepsFor(place) {
  return Object.assign(defaults(), (place && clean(place.converter)) || {});
}

// The keys of the steps that are off.
function off(steps) {
  return STEPS.filter((step) => steps && steps[step.key] === false).map((step) => step.key);
}

const labelOf = (key) => (STEPS.find((step) => step.key === key) || { label: key }).label;

module.exports = { STEPS, KEYS, clean, defaults, saveDefaults, stepsFor, off, labelOf, FILE: path.normalize(FILE) };
