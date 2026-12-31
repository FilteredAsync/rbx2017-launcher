'use strict';

// Lets every script of a game use SpecialService's newer instances (kit.lua)
// like real ones. 2017 has no way to give an object a new property, so where
// a script reads or sets one, the object goes through a table first:
//
//   prompt.ActionText = "Open"          __rbx2017.K[prompt].ActionText = "Open"
//   Instance.new("ProximityPrompt")     __rbx2017.F.New("ProximityPrompt")
//   x:FindFirstChildOfClass(name)       __rbx2017.F.FindFirstChildOfClass(x, name)
//
// K[x] is x itself for everything 2017 knows, so nothing else changes. Only
// games that use a newer instance are rewritten, and in them only the names
// that the classes they use have.

const luacompat = require('../luacompat');
const service = require('../specialservice');

const { Code, preludeEnd, objectStart, matchForward } = luacompat;
const { reference } = service;

// class -> the names (properties, events, methods) its instances have.
const NAMES = new Map(reference.classes.map((entry) => [entry.name, entry.simple || entry.table ? [] : [...service.members(entry).map((member) => member.name), ...(entry.nothing || '').split(' ').filter(Boolean)]]));
// Of these a game's own objects and texts can have the name as well, so only
// Instance.new("Highlight") and the like count as a use.
const COMMON = new Set(['Highlight', 'Beam', 'Atmosphere', 'Actor', 'LinearVelocity', 'AngularVelocity']);
const SURE = [...NAMES.keys()].filter((name) => !COMMON.has(name));
const EVERY = [...NAMES.keys()];

const SERVICES = new Set(reference.services.map((entry) => entry.name));
const CALLS = new Set(reference.methods.map((entry) => entry.name));
const ENUMS = new Map(Object.entries(reference.enums).map(([name, items]) => [name, new Set(items)]));

const USED = [
  new RegExp(String.raw`(?<![\w])(${SURE.join('|')})(?![\w])`, 'g'),
  new RegExp(String.raw`(?:Instance\s*\.\s*new|:\s*\w*(?:[Ii]sA|OfClass|WhichIsA))\s*\(?\s*["'](${EVERY.join('|')})["']`, 'g'),
  new RegExp(String.raw`ClassName\s*[=~]=\s*["'](${EVERY.join('|')})["']`, 'g'),
];
const any = (names) => ([...names].join('|') || '(?!)');
const OTHER = new RegExp(String.raw`["'](?:${any(SERVICES)})["']|[:.]\s*(?:${any(CALLS)})\b`);

// The newer classes a script's text uses (added to a Set).
function classesIn(text, into = new Set()) {
  for (const pattern of USED) for (const match of text.matchAll(pattern)) into.add(match[1]);
  return into;
}
const otherIn = (text) => OTHER.test(text);

// Every word that can make a script need this, for a first quick look.
const WORDS = [...EVERY, ...SERVICES, ...CALLS];

const isSymbol = (t, value) => Boolean(t) && t.type === 'symbol' && t.value === value;
const isName = (t) => Boolean(t) && t.type === 'name';
const literal = (t) => (t && t.type === 'string' ? t.text.replace(/^(?:["']|\[=*\[)|(?:["']|\]=*\])$/g, '') : null);

// Values that are never an instance.
const GLOBALS = new Set(['Enum', 'math', 'table', 'string', 'coroutine', 'os', 'debug', 'task', 'bit32', 'buffer', 'utf8',
  'Color3', 'Vector3', 'Vector2', 'CFrame', 'UDim', 'UDim2', 'BrickColor', 'Instance', 'Ray', 'Region3', 'Rect', 'TweenInfo', 'NumberRange', 'Random',
  'NumberSequence', 'ColorSequence', 'NumberSequenceKeypoint', 'ColorSequenceKeypoint', 'PhysicalProperties', 'Faces', 'Axes']);
const TABLES = new Set(['self', '_G', 'shared']); // these themselves, not what is in them
const LISTS = new Set(['GetChildren', 'GetDescendants']); // without what is only there for the looks
const OF_CLASS = new Set(['FindFirstChildOfClass', 'FindFirstChildWhichIsA', 'FindFirstAncestorOfClass', 'FindFirstAncestorWhichIsA']);
const PROPERTY_VARIABLE = /^(?:prop|property)(?:name|key)?$|^(?:propname|propertyname|p_?name)$/i;

// (Rules look at the next tokens: there are always some.)
const END = '\n;;;';

// text -> { text, helpers }: helpers are the fields (K, F) the script now needs
// in its __rbx2017 table (lib/luacompat.js). classes: a Set, the newer classes
// the game uses. marked: converted before, with its stand-ins at the top.
function rewrite(text, { classes, marked = false }) {
  const names = new Set();
  for (const name of classes) for (const member of NAMES.get(name) || []) names.add(member);
  const instances = classes.size > 0;
  if (instances) for (const name of ['ClassName', 'className', 'Changed', 'Triggered']) names.add(name);
  // Class names that tell a newer instance from 2017's own when asked for.
  const bases = new Set(['Instance']);
  for (const entry of reference.classes) if (classes.has(entry.name) && entry.base) for (const base of entry.base.split(' ')) bases.add(base);
  const asks = (argument) => {
    const name = literal(argument);
    return name === null || classes.has(name) || bases.has(name) || name === 'StringValue' || NAMES.has(name);
  };

  const code = new Code(text + END);
  const { tokens } = code;
  // for name, value in pairs(properties) do object[name] = value end
  const pairsLoops = new Set();
  if (instances) {
    for (let i = 0; i + 5 < tokens.length; i++) {
      if (tokens[i].type === 'keyword' && tokens[i].value === 'for' && isName(tokens[i + 1]) && isSymbol(tokens[i + 2], ',') && isName(tokens[i + 3])
        && tokens[i + 4].value === 'in' && ['pairs', 'next', 'ipairs'].includes(tokens[i + 5].value)) pairsLoops.add(`${tokens[i + 1].value} ${tokens[i + 3].value}`);
    }
  }
  const textOf = (from, to) => code.textBefore(from, to) + tokens[to].text;
  const inFront = (i) => tokens[i - 1] && ((isSymbol(tokens[i - 1], '.')) || isSymbol(tokens[i - 1], ':'));
  // The first token of the object that ends before tokens[i], or -1 when it
  // needs no look: it has had one, or can't be an instance.
  const objectBefore = (i) => {
    const start = objectStart(tokens, i);
    if (start < 0) return -1;
    if (tokens[start].value === '__rbx2017') {
      if (isSymbol(tokens[start + 1], '.') && tokens[start + 2].value === 'K' && isSymbol(tokens[start + 3], '[') && matchForward(tokens, start + 3) === i - 1) return -1;
    } else if (isName(tokens[start]) && (GLOBALS.has(tokens[start].value) || (start === i - 1 && TABLES.has(tokens[start].value)))) return -1;
    return start;
  };
  const wrapped = (start, i) => [start, i - 1, `__rbx2017.K[${textOf(start, i - 1)}]`];
  // object:Name( ... -> __rbx2017.F.Name(object, ...
  const called = (start, i) => {
    const name = tokens[i + 1].value;
    const object = textOf(start, i - 1);
    if (tokens[i + 2].type === 'string') return [start, i + 2, `__rbx2017.F.${name}(${object}, ${tokens[i + 2].text})`];
    const empty = isSymbol(tokens[i + 3], ')');
    return [start, i + 2, `__rbx2017.F.${name}(${object}${empty ? '' : ', '}`];
  };
  const hasArguments = (i) => isSymbol(tokens[i], '(') || tokens[i].type === 'string';

  const rule = (i) => {
    const t = tokens[i];
    const next = tokens[i + 1];
    if (isSymbol(t, '.') && isName(next)) {
      if (names.has(next.value) && !isSymbol(tokens[i + 2], '(')) {
        const start = objectBefore(i);
        return start < 0 ? null : wrapped(start, i);
      }
      // pcall(TeleportService.TeleportAsync, TeleportService, ...)
      if (CALLS.has(next.value) && isSymbol(tokens[i + 2], ',')) {
        const start = objectBefore(i);
        if (start < 1 || !isSymbol(tokens[start - 1], '(')) return null;
        return [start, i + 1, `__rbx2017.F.${next.value}`];
      }
      return null;
    }
    if (isSymbol(t, ':') && isName(next) && hasArguments(i + 2)) {
      const name = next.value;
      const argument = isSymbol(tokens[i + 2], '(') ? tokens[i + 3] : tokens[i + 2];
      const alone = argument === tokens[i + 2] || isSymbol(tokens[i + 4], ')') || isSymbol(tokens[i + 4], ',');
      if (/^(?:GetService|getService|service|FindService)$/.test(name) && SERVICES.has(literal(argument)) && alone) {
        const start = objectStart(tokens, i);
        return start < 0 ? null : [start, argument === tokens[i + 2] ? i + 2 : i + 4, `__rbx2017.F.Service("${literal(argument)}")`];
      }
      if (CALLS.has(name)) {
        const start = objectBefore(i);
        return start < 0 ? null : called(start, i);
      }
      if (!instances) return null;
      if (LISTS.has(name) && isSymbol(tokens[i + 2], '(')) {
        const start = objectStart(tokens, i);
        return start < 0 || (tokens[start].value === '__rbx2017' && start === i - 1) ? null : called(start, i);
      }
      const known = alone ? argument : null; // (a longer expression can be anything)
      if (name === 'IsA' || name === 'isA' ? asks(known) : name === 'GetPropertyChangedSignal' ? !known || literal(known) === null || names.has(literal(known)) : names.has(name)) {
        const start = objectBefore(i);
        return start < 0 ? null : wrapped(start, i);
      }
      if (OF_CLASS.has(name) && asks(known)) {
        const start = objectBefore(i);
        return start < 0 ? null : called(start, i);
      }
      if (name === 'Create' && isSymbol(tokens[i + 2], '(')) {
        const start = objectBefore(i);
        const close = matchForward(tokens, i + 2);
        if (start < 0 || close < 0) return null;
        // TweenService:Create(object, info, properties): three arguments.
        let commas = 0;
        for (let k = i + 3; k < close; k++) {
          if (isSymbol(tokens[k], '(') || isSymbol(tokens[k], '{') || isSymbol(tokens[k], '[')) { k = matchForward(tokens, k); if (k < 0) return null; } else if (isSymbol(tokens[k], ',')) commas++;
        }
        return commas === 2 ? called(start, i) : null;
      }
      return null;
    }
    // object["Enabled"], and object[name] = value of a table of properties.
    if (instances && isSymbol(t, '[') && next && isSymbol(tokens[i + 2], ']') && i > 0) {
      const text2 = literal(next);
      const looped = isName(next) && isSymbol(tokens[i + 3], '=') && isName(tokens[i + 4]) && pairsLoops.has(`${next.value} ${tokens[i + 4].value}`);
      if (!(text2 !== null && names.has(text2)) && !looped && !(isName(next) && PROPERTY_VARIABLE.test(next.value))) return null;
      if (tokens[i - 1].type === 'keyword' || (tokens[i - 1].type === 'symbol' && ![')', ']'].includes(tokens[i - 1].value))) return null; // a key: {["Enabled"] = true}
      const start = objectBefore(i);
      return start < 0 ? null : wrapped(start, i);
    }
    if (!isName(t) || inFront(i)) return null;
    // Instance.new
    if (instances && t.value === 'Instance' && isSymbol(next, '.') && tokens[i + 2].value === 'new') {
      const argument = isSymbol(tokens[i + 3], '(') ? tokens[i + 4] : tokens[i + 3];
      const name = literal(argument);
      if (name !== null && !NAMES.has(name)) return null;
      return [i, i + 2, '__rbx2017.F.New'];
    }
    // Enum.HighlightDepthMode.Occluded
    if (t.value === 'Enum' && isSymbol(next, '.') && isName(tokens[i + 2]) && ENUMS.has(tokens[i + 2].value) && isSymbol(tokens[i + 3], '.') && isName(tokens[i + 4]) && ENUMS.get(tokens[i + 2].value).has(tokens[i + 4].value)) {
      return [i, i + 4, `("${tokens[i + 4].value}")`];
    }
    // What the converter made of these before it knew them.
    if (instances && t.value === '__rbx2017' && isSymbol(next, '.') && isSymbol(tokens[i + 3], '(')) {
      const name = tokens[i + 2].value;
      const argument = tokens[i + 4];
      if (LISTS.has(name)) return [i, i + 2, `__rbx2017.F.${name}`];
      if (name === 'New' && (literal(argument) === null || NAMES.has(literal(argument)))) return [i, i + 2, '__rbx2017.F.New'];
      if (['Event', 'Prop', 'Set'].includes(name)) return firstArgument(i + 4);
    }
    if (instances && t.value === '__o2017' && isSymbol(next, ',') && isSymbol(tokens[i + 3], '=')) return firstArgument(i + 4);
    return null;
  };
  // The expression from tokens[from] to the next comma, through K.
  const firstArgument = (from) => {
    if (tokens[from].value === '__rbx2017') return null;
    let k = from;
    for (; k < tokens.length && !isSymbol(tokens[k], ','); k++) {
      if (['(', '{', '['].some((open) => isSymbol(tokens[k], open))) { k = matchForward(tokens, k); if (k < 0) return null; }
      if (isSymbol(tokens[k], ')')) { if (!isSymbol(tokens[k + 1], ',')) continue; k++; break; }
    }
    if (k >= tokens.length || k === from) return null;
    return [from, k - 1, `__rbx2017.K[${textOf(from, k - 1)}]`];
  };

  code.rewriteAll(rule, () => (marked ? preludeEnd(tokens) : 0), 0);
  const result = code.toString().slice(0, -END.length);
  if (result === text) return { text, helpers: [] };
  return { text: result, helpers: ['K', 'F'].filter((name) => result.includes(`__rbx2017.${name}${name === 'K' ? '[' : '.'}`)) };
}

module.exports = { classesIn, otherIn, rewrite, WORDS, SURE, QUOTED: [...COMMON], NAMES, SERVICES, CALLS };
