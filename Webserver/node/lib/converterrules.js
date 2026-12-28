'use strict';

// The host's own converter rules (/manage, Games, Converter, Own rules): edits
// to a place file around the converter's built-in steps (lib/placefile.js),
// for every game or for some.
//
//   data/converter-rules.json   { "nextId": n, "rules": [rule] }, applied in order
//
//   rule = { id, name, on, games: [placeId] (empty: every game),
//            when: "before" | "after" the built-in steps, kind, ...its fields }
//
//   kind "script"    script (names, "" for every script), find, replace, regex
//   kind "property"  className, name, property, value
//   kind "remove"    className, name            objects with all that is in them
//   kind "class"     className, name, newClass
//   kind "add"       parent (a service), scriptClass, scriptName, source
//
// Names take * for any text ("Door*") and commas between several. className
// may be a base class (BasePart). A rule "before" sees the file as it was
// uploaded, so what it writes may be Luau; the converter still lowers it.
//
//   apply(xml, rules, { samples }) -> { output, results: [{ id, name, hits, error, samples }] }
//
// The converter's own fixes for single games (lib/gamefixes/) are such rules
// too, with two fields a host's rule cannot have: "at", the full path of the
// object the rule's one is in, and "xml" (with "add"), any <Item>s to put
// there. "unless": not added when the file has this text.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const core = require('./core');
const apidump = require('./apidump');
const placefile = require('./placefile');

const FILE = core.rootPath('Webserver', 'node', 'data', 'converter-rules.json');
const MAX_RULES = 200;
const MAX_CODE = 100000;
const REGEX_MS = 1500; // for one script; a pattern that takes longer is stopped
const KINDS = ['script', 'property', 'remove', 'class', 'add'];
const PARENTS = ['ServerScriptService', 'ReplicatedFirst', 'ReplicatedStorage', 'StarterGui', 'StarterPack', 'StarterPlayerScripts', 'StarterCharacterScripts', 'Workspace', 'ServerStorage'];
const NESTED = new Set(['StarterPlayerScripts', 'StarterCharacterScripts']); // in StarterPlayer, not at the top
const SCRIPTS = ['Script', 'LocalScript', 'ModuleScript'];

// --- the list -------------------------------------------------------------------------

const line = (value, max) => String(value === undefined || value === null ? '' : value).replace(/[\x00-\x1f]/g, ' ').trim().slice(0, max);
const code = (value) => String(value === undefined || value === null ? '' : value).replace(/\r\n?/g, '\n').replace(/\0/g, '');
const WORD = /^[A-Za-z_]\w{0,63}$/;

// A rule from a request or the file -> { rule } or { error }.
function clean(raw) {
  if (!raw || typeof raw !== 'object') return { error: 'That is not a rule.' };
  if (!KINDS.includes(raw.kind)) return { error: 'Pick what the rule does.' };
  const rule = {
    id: Number(raw.id) > 0 ? Math.floor(Number(raw.id)) : 0,
    name: line(raw.name, 60),
    on: raw.on !== false,
    games: [...new Set((Array.isArray(raw.games) ? raw.games : []).map(String).filter((id) => /^\d{1,15}$/.test(id)))].slice(0, 200),
    when: raw.when === 'after' ? 'after' : 'before',
    kind: raw.kind,
  };
  if (rule.kind === 'script') {
    Object.assign(rule, { script: line(raw.script, 200), find: code(raw.find), replace: code(raw.replace), regex: raw.regex === true });
    if (!rule.find) return { error: 'Type what to find.' };
    if (rule.find.length > MAX_CODE || rule.replace.length > MAX_CODE) return { error: 'That text is too long.' };
    if (rule.regex) {
      try {
        if (new RegExp(rule.find, 'gm').test('')) return { error: 'That pattern also matches nothing at all, so it would match everywhere.' };
      } catch (error) {
        return { error: `That pattern does not work: ${error.message.replace(/^Invalid regular expression: /, '')}` };
      }
    } else if (rule.find === rule.replace) {
      return { error: 'Both texts are the same.' };
    }
  } else if (rule.kind === 'add') {
    Object.assign(rule, { parent: String(raw.parent || ''), scriptClass: String(raw.scriptClass || 'Script'), scriptName: line(raw.scriptName, 60), source: code(raw.source) });
    if (!PARENTS.includes(rule.parent)) return { error: 'Pick where the script goes.' };
    if (!SCRIPTS.includes(rule.scriptClass)) return { error: 'Pick what script it is.' };
    if (!rule.scriptName) return { error: 'The script needs a name.' };
    if (!rule.source.trim()) return { error: 'The script is empty.' };
    if (rule.source.length > MAX_CODE) return { error: 'That script is too long.' };
  } else {
    Object.assign(rule, { className: line(raw.className, 200), objectName: line(raw.objectName, 200) });
    if (!splitNames(rule.className).every((name) => WORD.test(name))) return { error: 'Type a class name, like Part.' };
    if (rule.kind === 'remove' && !rule.className && !rule.objectName) return { error: 'Type a class or a name.' };
    if (rule.kind !== 'remove' && !rule.className) return { error: 'Type a class, like Part.' };
    if (rule.kind === 'property') {
      Object.assign(rule, { property: line(raw.property, 64), value: code(raw.value).slice(0, 5000) });
      if (!WORD.test(rule.property)) return { error: 'Type a property, like Transparency.' };
    }
    if (rule.kind === 'class') {
      rule.newClass = line(raw.newClass, 64);
      const api = apidump.get('2017');
      if (!WORD.test(rule.newClass)) return { error: 'Type the new class.' };
      if (api && !api.hasClass(rule.newClass)) return { error: `2017 has no class ${rule.newClass}.` };
    }
  }
  if (!rule.name) rule.name = titleOf(rule);
  return { rule };
}

function titleOf(rule) {
  const short = (text) => { const first = text.trim().split('\n')[0].trim(); return first.length > 30 ? `${first.slice(0, 29)}…` : first; };
  if (rule.kind === 'script') return `Replace ${short(rule.find)}`;
  if (rule.kind === 'add') return `Add ${rule.scriptName}`;
  const what = [rule.className, rule.objectName].filter(Boolean).join(' ');
  if (rule.kind === 'property') return `${what}: ${rule.property}`.slice(0, 60);
  return (rule.kind === 'remove' ? `Remove ${what}` : `${what} to ${rule.newClass}`).slice(0, 60);
}

function load() {
  const raw = core.readJsonFile(FILE) || {};
  const rules = (Array.isArray(raw.rules) ? raw.rules : []).map((entry) => clean(entry).rule).filter((rule) => rule && rule.id);
  return { nextId: Math.max(Number(raw.nextId) || 1, 1, ...rules.map((rule) => rule.id + 1)), rules };
}
function save(data) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  if (!core.writeFileAtomic(FILE, `${JSON.stringify(data, null, 2)}\n`)) throw new Error('could not save the converter rules');
}

const list = () => load().rules;

// A new rule (no id) or a changed one -> { rule } or { error }.
function put(raw) {
  const result = clean(raw);
  if (result.error) return result;
  const data = load();
  const { rule } = result;
  const at = data.rules.findIndex((other) => other.id === rule.id);
  if (rule.id && at < 0) return { error: 'That rule is gone.', status: 404 };
  if (at >= 0) data.rules[at] = rule;
  else {
    if (data.rules.length >= MAX_RULES) return { error: `${MAX_RULES} rules is the most.` };
    rule.id = data.nextId++;
    data.rules.push(rule);
  }
  save(data);
  return { rule };
}
function remove(id) {
  const data = load();
  const rules = data.rules.filter((rule) => rule.id !== Number(id));
  if (rules.length === data.rules.length) return { error: 'That rule is gone.', status: 404 };
  save(Object.assign(data, { rules }));
  return { ok: true };
}
// by: -1 (earlier) or 1 (later).
function move(id, by) {
  const data = load();
  const at = data.rules.findIndex((rule) => rule.id === Number(id));
  const to = at + (Number(by) < 0 ? -1 : 1);
  if (at < 0) return { error: 'That rule is gone.', status: 404 };
  if (data.rules[to]) {
    [data.rules[at], data.rules[to]] = [data.rules[to], data.rules[at]];
    save(data);
  }
  return { ok: true };
}

// The rules a game's file gets (null: a new upload, which has no place ID yet).
function forPlace(placeId) {
  return list().filter((rule) => rule.on && (rule.games.length === 0 || (placeId && rule.games.includes(String(placeId)))));
}

// --- matching -------------------------------------------------------------------------

function splitNames(text) {
  return String(text || '').split(',').map((part) => part.trim()).filter(Boolean);
}
// "Door*, Gate" -> a test for a name; nothing typed fits every name.
function nameTest(text) {
  const parts = splitNames(text).map((part) => new RegExp(`^${part.split('*').map((piece) => piece.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's'));
  return parts.length ? (name) => parts.some((part) => part.test(name)) : () => true;
}
function classTest(text, api) {
  const names = splitNames(text);
  return names.length ? (className) => names.some((name) => name === className || Boolean(api && api.isA(className, name))) : () => true;
}

// The file is read as latin-1, which keeps every byte: names and texts turn
// into those bytes and back where they are compared or changed.
const toBytes = (text) => Buffer.from(text, 'utf8').toString('latin1');
const fromBytes = (text) => Buffer.from(text, 'latin1').toString('utf8');
const escapeXml = (text) => text.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]);
const unescapeXml = (text) => text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(lt|gt|amp|quot|apos));/gi, (all, dec, hex, word) => (word ? { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[word.toLowerCase()]
  : toBytes(String.fromCodePoint(Math.min(0x10ffff, dec ? Number(dec) : parseInt(hex, 16))))));

// --- values -----------------------------------------------------------------------------

const numbers = (text, count) => {
  const parts = text.split(/[\s,;]+/).filter(Boolean).map(Number);
  return parts.length === count && parts.every(Number.isFinite) ? parts : null;
};
const axes = (names) => (text) => { const list = numbers(text, names.length); return list && names.map((name, i) => `<${name}>${list[i]}</${name}>`).join(''); };
const whole = (text) => (/^-?\d{1,15}$/.test(text.trim()) ? text.trim() : null);
const real = (text) => (text.trim() !== '' && Number.isFinite(Number(text)) ? String(Number(text)) : null);
const rgb = (text) => {
  const hex = /^#?([0-9a-f]{6})$/i.exec(text.trim());
  if (hex) return [0, 2, 4].map((at) => parseInt(hex[1].slice(at, at + 2), 16));
  const list = numbers(text, 3);
  return list && list.every((part) => part >= 0 && part <= 255) ? list : null;
};
// How a value is written per XML type, and what to type for it.
const WRITE = {
  bool: [(text) => (/^(?:true|on|yes)$/i.test(text.trim()) ? 'true' : /^(?:false|off|no)$/i.test(text.trim()) ? 'false' : null), 'true or false'],
  int: [whole, 'a whole number'], int64: [whole, 'a whole number'],
  float: [real, 'a number'], double: [real, 'a number'],
  string: [(text) => escapeXml(toBytes(text)), 'text'],
  Content: [(text) => (text.trim() ? `<url>${escapeXml(toBytes(text.trim()))}</url>` : '<null></null>'), 'a link or an asset ID'],
  Vector3: [axes(['X', 'Y', 'Z']), 'x, y, z'], Vector2: [axes(['X', 'Y']), 'x, y'],
  UDim2: [axes(['XS', 'XO', 'YS', 'YO']), 'x scale, x offset, y scale, y offset'], UDim: [axes(['S', 'O']), 'scale, offset'],
  Color3: [(text) => { const list = rgb(text); return list && ['R', 'G', 'B'].map((name, i) => `<${name}>${list[i] / 255}</${name}>`).join(''); }, 'r, g, b (0 to 255)'],
  Color3uint8: [(text) => { const list = rgb(text); return list && String(list.reduce((all, part) => all * 256 + Math.round(part), 255)); }, 'r, g, b (0 to 255)'],
};
const API_TAGS = { bool: 'bool', int: 'int', int64: 'int64', float: 'float', double: 'double', string: 'string', Content: 'Content', BrickColor: 'int', Vector3: 'Vector3', Vector2: 'Vector2', UDim2: 'UDim2', UDim: 'UDim', Color3: 'Color3' };
// Parts keep these under another name in the file.
const FILE_NAMES = { Color: ['Color3uint8', 'Color3uint8'], Size: ['Vector3', 'size'], Shape: ['token', 'shape'] };

// A property's element in an item's properties: [whole text, tag, name].
function elementOf(props, name) {
  for (const match of props.matchAll(/<!\[CDATA\[[\s\S]*?\]\]>|<(\w+)\s+name="(\w+)"\s*(?:\/>|>[\s\S]*?<\/\1>)/g)) if (match[2] === name) return match;
  return null;
}
// props with the property set. Throws an Error that says what is wrong with the rule.
function setProperty(props, className, rule, api) {
  const part = api ? api.isA(className, 'BasePart') : /Part$|^UnionOperation$/.test(className);
  const other = part ? FILE_NAMES[rule.property] : null;
  const found = elementOf(props, rule.property) || (other && elementOf(props, other[1]));
  const member = api ? api.member(className, rule.property) : null;
  let tag = found ? found[1] : other ? other[0] : member && member.kind === 'Property' ? API_TAGS[member.type] || (api.enum(member.type) ? 'token' : null) : null;
  const name = found ? found[2] : other ? other[1] : rule.property;
  if (!tag) throw new Error(member ? `${className}.${rule.property} can't be set by a rule` : `${className} has no ${rule.property}`);
  let text;
  if (tag === 'token') {
    const items = member && api.enum(member.type);
    const word = rule.value.trim().split('.').pop();
    text = /^\d{1,6}$/.test(word) ? word : items && items.has(word) ? String(items.get(word)) : null;
    if (text === null) throw new Error(`${rule.property} needs an item of ${member ? `Enum.${member.type}` : 'its Enum'}, or its number`);
  } else {
    const [write, wanted] = WRITE[tag] || [];
    if (!write) throw new Error(`${className}.${rule.property} can't be set by a rule`);
    text = write(rule.value);
    if (text === null || text === false) throw new Error(`${rule.property} needs ${wanted}`);
  }
  const element = `<${tag} name="${name}">${text}</${tag}>`;
  return found ? props.slice(0, found.index) + element + props.slice(found.index + found[0].length) : props + element;
}

// --- finding and replacing in a script ----------------------------------------------------

// A pattern runs with a time limit: some never finish on some texts.
let sandbox = null;
const REPLACE = new vm.Script('hits = 0; out = text.replace(new RegExp(find, "gm"), (...a) => { hits++; const named = typeof a[a.length - 1] === "object" ? a.pop() : null; const whole = a.pop(); const at = a.pop();'
  + ' return to.replace(/\\$(?:(\\$)|(&)|(\\d{1,2})|<(\\w+)>)/g, (all, dollar, amp, n, word) => dollar ? "$" : amp ? a[0] : n !== undefined ? (Number(n) < a.length && Number(n) > 0 ? a[Number(n)] || "" : all) : named ? named[word] || "" : all); });');
function replaceIn(source, rule) {
  if (!rule.regex) {
    const windows = source.includes('\r\n');
    const [find, to] = [rule.find, rule.replace].map((text) => toBytes(windows ? text.replace(/\n/g, '\r\n') : text));
    const parts = source.split(find);
    return { text: parts.join(to), hits: parts.length - 1 };
  }
  // As characters, unless the script's bytes aren't UTF-8.
  const decoded = fromBytes(source);
  const utf8 = toBytes(decoded) === source;
  if (!sandbox) sandbox = vm.createContext({});
  Object.assign(sandbox, { text: utf8 ? decoded : source, find: rule.find, to: rule.replace, out: '', hits: 0 });
  try {
    REPLACE.runInContext(sandbox, { timeout: REGEX_MS });
  } catch (error) {
    sandbox = null;
    throw new Error(/timed out/i.test(error.message) ? 'the pattern takes too long' : error.message);
  }
  const result = { text: utf8 ? toBytes(sandbox.out) : sandbox.out, hits: sandbox.hits };
  Object.assign(sandbox, { text: '', out: '' });
  return result;
}
const SOURCE = /(<ProtectedString\s+name="Source">)(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))(<\/ProtectedString>)/;
const cdata = (text) => (text.includes(']]>') ? escapeXml(text) : `<![CDATA[${text}]]>`);

// The first line that differs, for the "Try it" list.
function firstChange(before, after) {
  const [one, two] = [before, after].map((text) => text.split('\n'));
  let at = 0;
  while (at < one.length && at < two.length && one[at] === two[at]) at++;
  const cut = (text) => fromBytes(text === undefined ? '' : text.trim().slice(0, 160));
  return { line: at + 1, before: cut(one[at]), after: cut(two[at]) };
}

// --- the walk over a file ------------------------------------------------------------------

const TOKEN = /<!\[CDATA\[[\s\S]*?\]\]>|<Item\s+class="([^"]+)"[^>]*>|<\/Item>|<\/roblox>/g;
const PROPS = /\s*<Properties>/y;

// Where a <Properties> block that starts at "from" ends (before its closing
// tag), passing over scripts that have the tag in their text. next.script:
// the next script's start, kept between calls (a file with few scripts would
// be searched to its end for every object).
function propsEnd(text, from, next) {
  for (let at = from; ;) {
    const end = text.indexOf('</Properties>', at);
    if (end < 0) return -1;
    if (next.script < at) next.script = text.indexOf('<![CDATA[', at);
    if (next.script < 0) next.script = Infinity;
    if (next.script > end) return end;
    const close = text.indexOf(']]>', next.script);
    if (close < 0) return -1;
    at = close + 3;
  }
}

function scriptItem(rule) {
  if (rule.xml) return toBytes(rule.xml);
  return `<Item class="${rule.scriptClass}" referent="RBXRULE${rule.id || 0}"><Properties>${rule.scriptClass === 'ModuleScript' ? '' : '<bool name="Disabled">false</bool>'}`
    + `<string name="Name">${escapeXml(toBytes(rule.scriptName))}</string><ProtectedString name="Source">${cdata(toBytes(rule.source))}</ProtectedString></Properties></Item>`;
}

// input: Buffer of an .rbxlx. samples: how many changed places to describe per rule.
function apply(input, rules, { samples = 0 } = {}) {
  const api = apidump.get('2017');
  const work = rules.map((rule) => ({
    rule, id: rule.id, name: rule.name, hits: 0, error: null, samples: [],
    classFits: classTest(rule.kind === 'script' ? 'Script, LocalScript, ModuleScript' : rule.className, rule.kind === 'script' ? null : api),
    nameFits: nameTest(rule.kind === 'script' ? rule.script : rule.objectName),
  }));
  const results = () => work.map(({ id, name, hits, error, samples: seen }) => ({ id, name, hits, error, samples: seen }));
  if (!work.length) return { output: input, results: [] };
  // A script that is there already (the stored file, converted again) is not added twice.
  const adding = work.filter((entry) => entry.rule.kind === 'add');
  if (adding.length) {
    const there = placefile.scriptsOf(input);
    for (const entry of adding) {
      if (entry.rule.xml) entry.done = Boolean(entry.rule.unless) && input.includes(Buffer.from(entry.rule.unless, 'utf8'));
      else entry.done = there.some((script) => script.path.endsWith(`${toBytes(entry.rule.at || entry.rule.parent)}.${toBytes(entry.rule.scriptName)}`) && script.source.trim() === toBytes(entry.rule.source).trim());
    }
  }
  const edits = work.filter((entry) => entry.rule.kind !== 'add');
  const stack = []; // { className, name } of the open items
  let skipping = 0; // inside a removed item: how many of its items are open
  const hit = (entry, count, className, name, detail) => {
    entry.hits += count;
    if (entry.samples.length < samples) entry.samples.push(Object.assign({ path: fromBytes([...stack.map((item) => item.name || item.className), name || className].join('.')).slice(-200), className }, detail));
  };
  // The path of the innermost open item, for rules with "at".
  const pathNow = () => stack.map((item) => item.name || item.className).join('.');
  const output = [];
  for (const piece of placefile.pieces(input)) {
    const text = piece.toString('latin1');
    const out = [];
    let from = 0; // what is copied so far
    const next = { script: -1 };
    TOKEN.lastIndex = 0;
    for (let match = TOKEN.exec(text); match; match = TOKEN.exec(text)) {
      if (match[0] === '</Item>') {
        if (skipping > 0) {
          skipping--;
          if (skipping === 0) from = TOKEN.lastIndex;
        } else stack.pop();
        continue;
      }
      if (match[0] === '</roblox>') {
        // Services the file leaves out are made for the scripts that go in them.
        const late = adding.filter((entry) => !entry.done && !entry.rule.at && !NESTED.has(entry.rule.parent));
        if (!late.length) continue;
        out.push(text.slice(from, match.index));
        for (const service of new Set(late.map((entry) => entry.rule.parent))) {
          const inside = late.filter((entry) => entry.rule.parent === service);
          out.push(`<Item class="${service}" referent="RBXRULE${service}"><Properties><string name="Name">${service}</string></Properties>${inside.map((entry) => scriptItem(entry.rule)).join('')}</Item>`);
          for (const entry of inside) { entry.done = true; hit(entry, 1, entry.rule.scriptClass, `${service}.${toBytes(entry.rule.scriptName)}`, {}); }
        }
        from = match.index;
        continue;
      }
      if (match[1] === undefined) continue; // a script's text, not markup
      if (skipping > 0) { skipping++; continue; }
      let className = match[1];
      let tag = match[0];
      PROPS.lastIndex = TOKEN.lastIndex;
      const block = PROPS.exec(text);
      const start = block ? PROPS.lastIndex : -1;
      const end = block ? propsEnd(text, start, next) : -1;
      let props = end >= 0 ? text.slice(start, end) : '';
      const original = props;
      const named = elementOf(props, 'Name');
      const name = named ? unescapeXml(named[0].replace(/^<[^>]*>|<\/\w+>$/g, '').replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1')) : '';
      const shown = fromBytes(name);
      let removed = false;
      for (const entry of edits) {
        const { rule } = entry;
        if (entry.error || !entry.classFits(className) || !entry.nameFits(shown)) continue;
        if (rule.at !== undefined && toBytes(rule.at) !== pathNow()) continue;
        // The services themselves stay; only what is in them goes or changes class.
        if ((rule.kind === 'remove' || rule.kind === 'class') && stack.length === 0) continue;
        try {
          if (rule.kind === 'remove') {
            hit(entry, 1, className, name, {});
            removed = true;
            break;
          }
          if (rule.kind === 'class') {
            if (className === rule.newClass) continue;
            hit(entry, 1, className, name, { before: className, after: rule.newClass });
            tag = tag.replace(/class="[^"]+"/, `class="${rule.newClass}"`);
            className = rule.newClass;
          } else if (rule.kind === 'property') {
            const changed = setProperty(props, className, rule, api);
            if (changed === props) continue;
            hit(entry, 1, className, name, { after: `${rule.property} = ${rule.value.slice(0, 80)}` });
            props = changed;
          } else {
            const source = SOURCE.exec(props);
            if (!source) continue;
            const before = source[2] !== undefined ? source[2] : unescapeXml(source[3]);
            const result = replaceIn(before, rule);
            if (!result.hits || result.text === before) continue;
            hit(entry, result.hits, className, name, samples ? firstChange(before, result.text) : {});
            props = props.slice(0, source.index) + source[1] + cdata(result.text) + source[4] + props.slice(source.index + source[0].length);
          }
        } catch (error) {
          entry.error = error.message;
        }
      }
      if (removed) {
        out.push(text.slice(from, match.index));
        skipping = 1;
        if (end >= 0) TOKEN.lastIndex = end;
        continue;
      }
      if (tag !== match[0] || props !== original) {
        out.push(text.slice(from, match.index), tag);
        if (end >= 0) out.push(text.slice(match.index + match[0].length, start), props);
        from = end >= 0 ? end : match.index + match[0].length;
      }
      if (end >= 0) TOKEN.lastIndex = end + '</Properties>'.length;
      stack.push({ className, name });
      for (const entry of adding) {
        if (entry.done) continue;
        if (entry.rule.at ? toBytes(entry.rule.at) !== pathNow() : entry.rule.parent !== className || (NESTED.has(className) ? stack.length !== 2 : stack.length !== 1)) continue;
        out.push(text.slice(from, TOKEN.lastIndex), scriptItem(entry.rule));
        from = TOKEN.lastIndex;
        entry.done = true;
        stack.pop();
        hit(entry, 1, entry.rule.scriptClass || 'Item', `${name || className}.${toBytes(entry.rule.scriptName || '')}`, {});
        stack.push({ className, name });
      }
    }
    if (skipping === 0) out.push(text.slice(from));
    output.push(Buffer.from(out.join(''), 'latin1'));
  }
  for (const entry of adding) if (!entry.done) entry.error = `the file has no ${entry.rule.at || entry.rule.parent}`;
  return { output: output.length === 1 ? output[0] : Buffer.concat(output), results: results() };
}

module.exports = { KINDS, PARENTS, SCRIPTS, clean, list, put, remove, move, forPlace, apply, FILE: path.normalize(FILE) };
