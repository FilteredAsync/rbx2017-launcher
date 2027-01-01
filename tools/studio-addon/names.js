'use strict';

// names-newer.txt: what Radon's script modes and SpecialService add to Roblox
// of 2017, for the completion and the checks in Studio (src/lua_names.cpp).
// Everything comes from the server's own reference.
//
//   node tools/studio-addon/names.js      after a change of the reference;
//                                         tools/studio-tests.js says when it is needed

const fs = require('fs');
const path = require('path');
const LIB = path.join(__dirname, '..', '..', 'Webserver', 'node', 'lib');

function text() {
  const { enums, classes } = require(path.join(LIB, 'specialservice', 'reference.js'));
  const { services, objects, functions, direct, libraries } = require(path.join(LIB, 'specialservice', 'functions.js'));
  const { ENUM_NEAREST, NEWER_NAMES, LIBRARY } = require(path.join(LIB, 'luacompat.js'));
  const out = ['# Made by names.js from Webserver/node/lib/specialservice. Do not change it by hand.'];
  // Without the defaults: "= 10" says nothing about the kind of value.
  const lines = (members = '') => members.trim().split('\n').filter(Boolean).map((line) => line
    .replace(/^(\w+: [\w.]+) = .*?(?= -- |$)/, '$1').replace(/-> bool\b/g, '-> boolean').replace(/^(\w+): bool\b/, '$1: boolean')
    .replace(/^(:GetDescendants\(\) -> list)(?! of)/, '$1 of Instance').replace(/^(:GetPart\w+\(.*?\) -> list)\b/, '$1 of BasePart'));
  const section = (head, body) => out.push('', head, ...body);
  for (const [name, items] of Object.entries(enums)) out.push('', `enum ${name}: ${items.join(' ')}`);
  for (const one of classes) {
    if (!one.simple && !one.base) section(`object ${one.name}`, lines(one.members));
    else section(`class ${one.name} : ${one.simple || one.base.split(' ')[0]}`, [...lines(one.members), ...(one.nothing || '').split(' ').filter(Boolean).map((name) => `${name}: any`)]);
  }
  for (const one of services) section(`class ${one.name} : Instance service`, lines(one.members));
  for (const one of objects) section(`object ${one.name}`, lines(one.members));
  section('object SpecialService', [...functions.flatMap((one) => lines(one.members)), ...direct.filter((one) => one.special).flatMap((one) => lines(one.members).filter((line) => line.startsWith(':')).map((line) => line.replace(/^(:\w+\()/, '$1thing, ').replace(', )', ')')))]);
  const on = { object: 'class Instance', event: 'data RBXScriptSignal', model: 'class Model', workspace: 'class Workspace' };
  for (const one of direct) {
    const own = lines(one.members).filter((line) => /^[:.\w]+[(:]/.test(line) && !/^\w+:\w+\(/.test(line));
    section(on[one.on] || `class ${one.on}`, own);
    for (const line of lines(one.members)) if (line.startsWith('player:')) section('class Player', [line.slice(6)]);
  }
  for (const one of libraries) {
    const data = /^(Vector[23]|UDim2|CFrame|Color3|DateTime|Random)$/.test(one.name);
    const list = (one.list || '').match(/\w+\([^)]*\)/g) || [];
    section(`${data ? 'data' : 'library'} ${one.name}`, one.list ? list.map((line) => `.${line}`) : lines(one.members));
  }
  // What the converter turns into 2017's names (lib/scriptmodes.js, NEWER_CALLS).
  section('data CFrame', ['Position: Vector3', 'LookVector: Vector3', 'RightVector: Vector3', 'UpVector: Vector3', 'XVector: Vector3', 'YVector: Vector3', 'ZVector: Vector3', 'Rotation: CFrame',
    ':Inverse() -> CFrame', ':Lerp(goal, alpha) -> CFrame', ':ToWorldSpace(other) -> CFrame', ':ToObjectSpace(other) -> CFrame', ':PointToWorldSpace(point) -> Vector3', ':PointToObjectSpace(point) -> Vector3', ':VectorToWorldSpace(vector) -> Vector3', ':VectorToObjectSpace(vector) -> Vector3', ':GetComponents() -> number']);
  section('data RaycastParams', ['.new() -> RaycastParams', 'FilterDescendantsInstances: list', 'FilterType: Enum.RaycastFilterType', 'IgnoreWater: boolean', 'CollisionGroup: string', 'RespectCanCollide: boolean']);
  section('data OverlapParams', ['.new() -> OverlapParams', 'FilterDescendantsInstances: list', 'FilterType: Enum.RaycastFilterType', 'MaxParts: number', 'CollisionGroup: string']);
  out.push('', 'enum RaycastFilterType: Include Exclude Blacklist Whitelist');
  section('object RaycastResult', ['Instance: BasePart', 'Position: Vector3', 'Normal: Vector3', 'Material: Enum.Material', 'Distance: number']);
  section('class PVInstance', [':PivotTo(cframe)', ':GetPivot() -> CFrame']);
  section('class Instance', ['event Destroying()', ':GetDescendants() -> list of Instance']);
  section('class BasePart', ['AssemblyLinearVelocity: Vector3', 'AssemblyAngularVelocity: Vector3']);
  section('class RunService', ['event PreRender(delta)', 'event PreSimulation(delta)', 'event PostSimulation(delta)', 'event PreAnimation(delta)']);
  section('data Color3', ['R: number', 'G: number', 'B: number', ':ToHSV() -> number']);
  section('class CollectionService', [':AddTag(object, tag)', ':RemoveTag(object, tag)', ':HasTag(object, tag) -> boolean', ':GetTags(object) -> list', ':GetTagged(tag) -> list of Instance',
    ':GetInstanceAddedSignal(tag) -> event', ':GetInstanceRemovedSignal(tag) -> event']);
  // The libraries of today's Studio that the reference does not describe.
  const there = out.join('\n');
  for (const [name, members] of Object.entries(LIBRARY)) {
    const own = there.split(new RegExp(`^(?:data|library) ${name}$`, 'm')).slice(1).map((one) => one.split('\n\n')[0]).join('\n');
    const missing = Object.keys(typeof members === 'string' ? {} : members).filter((member) => !own.includes(`.${member}(`) && !own.includes(`.${member}:`));
    if (missing.length) section(`${/^[A-Z]/.test(name) ? 'data' : 'library'} ${name}`, missing.map((member) => `.${member}(...)`));
  }
  // Understood in scripts, though the completion does not offer them.
  out.push('', `newer: ${NEWER_NAMES.join(' ')}`);
  for (const [name, items] of ENUM_NEAREST) out.push(`newer items ${name}: ${Object.keys(items).join(' ')}`);
  return out.join('\n') + '\n';
}

module.exports = { text, FILE: path.join(__dirname, 'names-newer.txt') };
if (require.main === module) {
  fs.writeFileSync(module.exports.FILE, text());
  console.log(`${text().split('\n').length} lines`);
}
