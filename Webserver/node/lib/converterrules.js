'use strict';

// The host's own converter rules (/manage, Games, Converter, Own rules): edits
// to a place file around the converter's built-in steps (lib/placefile.js),
// for every game or for some.
//
//   data/converter-rules.json   { "nextId": n, "rules": [rule] }, applied in order
//
//   rule = { id, name, on, games: [placeId] (empty: every game), kind: "code",
//            when: "before" | "after" the built-in steps (from the code), code }
//
// The code is a small Lua (lib/rulescript.js): settings, then one function
// that gets each text the rule looks for and returns what to put there (nil:
// it stays).
//
//   Replacing   the texts. ".Enabled" is a property or a method in the code;
//               ".Enabled = true" a property set to that; anything else is text
//   From        classes to look in, "Scripts*" when left out. Scripts: their
//               code. Other objects: their properties
//   Named       names of those objects ("Door*")
//   Properties  true: the properties of scripts too, not their code
//   Exact       true: the texts letter by letter, also inside words and strings
//   Regex       true: the texts are regular expressions; their groups come
//               after Input in the function
//   After       true: after the built-in steps, not before them
//   Adding, Into, Name   a class of script, a service and a name instead of
//               Replacing: the function returns the code of a new script
//
//   classOf(Input)   what the object is that the property belongs to
//   valueOf(Input)   that property's value in the file
//   setTo(Input)     in a script: the code it is set to, nil when it is read
//   objectOf(Input)  the code of the object, or its name
//
// A * in a class means the ones like it too (see "fits"). What a script does
// with objects made while the game runs is not always known (classOf gives
// nil, lib/scriptclasses.js). In a script, what the function returns may be
// a property (".Disabled"), a whole assignment (".Disabled = false") or code
// around the object ("not .Disabled": not door.Disabled). Of an object it is
// the property's new value, or ".Name" or ".Name = value" for another one;
// ".Parent = nil" removes the object and .ClassName is its class.
//
// A rule "before" sees the file as it was uploaded, so what it writes may be
// Luau; the converter still lowers it.
//
//   apply(xml, rules, { samples }) -> { output, results: [{ id, name, hits, error, samples, left, printed }] }
//
// Rules made before 2027 were forms of five kinds; "written" turns them into
// code. apply still takes those kinds for the converter's own fixes for
// single games (lib/gamefixes/):
//
//   kind "script"    script (names, "" for every script), find, replace, regex
//   kind "property"  className, name, property, value
//   kind "remove"    className, name            objects with all that is in them
//   kind "class"     className, name, newClass
//   kind "add"       parent (a service), scriptClass, scriptName, source
//
// with two fields of their own: "at", the full path of the object the rule's
// one is in, and "xml" (with "add"), any <Item>s to put there. "unless": not
// added when the file has this text.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const core = require('./core');
const apidump = require('./apidump');
const placefile = require('./placefile');
const rulecode = require('./rulecode');
const rulescript = require('./rulescript');
const { ScriptTypes } = require('./scriptclasses');
const { TOKEN, PROPS, SOURCE, propsEnd, elementOf, setProperty, cdata, toBytes, fromBytes, escapeXml, unescapeXml } = require('./placeprops');

const FILE = core.rootPath('Webserver', 'node', 'data', 'converter-rules.json');
const MAX_RULES = 200;
const MAX_CODE = 100000;
const MAX_RULE = 500000; // a rule's code, which may hold a whole script
const REGEX_MS = 1500; // for one script; a pattern that takes longer is stopped
const KINDS = ['script', 'property', 'remove', 'class', 'add'];
const NESTED = new Set(['StarterPlayerScripts', 'StarterCharacterScripts']); // in StarterPlayer, not at the top
const { PARENTS, SCRIPTS } = rulecode;
const RULES_MS = 120000; // for one rule in one game

// --- the list -------------------------------------------------------------------------

const line = (value, max) => String(value === undefined || value === null ? '' : value).replace(/[\x00-\x1f]/g, ' ').trim().slice(0, max);
const code = (value) => String(value === undefined || value === null ? '' : value).replace(/\r\n?/g, '\n').replace(/\0/g, '');
const WORD = /^[A-Za-z_]\w{0,63}$/;

// A rule from a request or the file -> { rule } or { error }.
function clean(raw) {
  if (!raw || typeof raw !== 'object') return { error: 'That is not a rule.' };
  const rule = {
    id: Number(raw.id) > 0 ? Math.floor(Number(raw.id)) : 0,
    name: line(raw.name, 60),
    on: raw.on !== false,
    games: [...new Set((Array.isArray(raw.games) ? raw.games : []).map(String).filter((id) => /^\d{1,15}$/.test(id)))].slice(0, 200),
    when: 'before',
    kind: 'code',
  };
  if (raw.kind === 'code' || raw.code !== undefined) {
    rule.code = code(raw.code).trimEnd();
  } else {
    const old = formRule(raw);
    if (old.error) return old;
    if (!rule.name) rule.name = titleOf(old.rule);
    rule.code = written(old.rule);
  }
  if (!rule.code.trim()) return { error: 'The rule is empty.' };
  if (rule.code.length > MAX_RULE) return { error: 'That rule is too long.' };
  let program;
  try {
    program = rulecode.read(rule.code);
  } catch (error) {
    return { error: error.message.replace(/^./, (c) => c.toUpperCase()) };
  }
  if (program.after) rule.when = 'after';
  if (!rule.name) rule.name = program.about.slice(0, 60);
  return { rule };
}

// A rule of before 2027, as its form sent it -> { rule } or { error }.
function formRule(raw) {
  if (!KINDS.includes(raw.kind)) return { error: 'The rule is empty.' };
  const rule = { kind: raw.kind, when: raw.when === 'after' ? 'after' : 'before' };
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
  return { rule };
}

// The groups of a regular expression: their names, '' for one without.
function groupsOf(find) {
  const names = [];
  for (let i = 0, set = false; i < find.length; i++) {
    if (find[i] === '\\') i++;
    else if (set) set = find[i] !== ']';
    else if (find[i] === '[') set = true;
    else if (find[i] === '(') { const named = /^\(\?<(\w+)>/.exec(find.slice(i, i + 80)); if (named || find[i + 1] !== '?') names.push(named ? named[1] : ''); }
  }
  return names;
}

// Such a rule as code that does the same.
function written(rule) {
  const { literal } = rulescript;
  const texts = (list) => `{${list.map(literal).join(', ')}}`;
  const put = (settings, value, args = 'Input') => `${settings.filter(Boolean).join('\n')}\n\nfunction (${args})\n  return ${value}\nend`;
  const after = rule.when === 'after' && 'After = true';
  if (rule.kind === 'add') return put([`Adding = ${literal(rule.scriptClass)}`, `Into = ${literal(rule.parent)}`, `Name = ${literal(rule.scriptName)}`, after], literal(rule.source), '');
  if (rule.kind === 'script') {
    const names = splitNames(rule.script).filter((name) => name !== '*');
    const settings = [`Replacing = ${texts([rule.find])}`, 'From = {"Scripts*"}', names.length > 0 && names.length === splitNames(rule.script).length && `Named = ${texts(names)}`, rule.regex ? 'Regex = true' : 'Exact = true', after];
    if (!rule.regex) return put(settings, literal(rule.replace));
    // "$2, $1" -> b .. ", " .. a
    const groups = groupsOf(rule.find);
    const args = groups.map((_, i) => (groups.length < 9 ? 'abcdefgh'[i] : `g${i + 1}`));
    const parts = [];
    const say = (text) => { if (!text) return; if (parts.length && parts[parts.length - 1].text !== undefined) parts[parts.length - 1].text += text; else parts.push({ text }); };
    let at = 0;
    for (const match of rule.replace.matchAll(/\$(?:(\$)|(&)|(\d{1,2})|<(\w+)>)/g)) {
      say(rule.replace.slice(at, match.index));
      at = match.index + match[0].length;
      const group = match[3] !== undefined ? Number(match[3]) - 1 : match[4] !== undefined ? groups.indexOf(match[4]) : -1;
      if (match[1]) say('$');
      else if (match[2]) parts.push({ name: 'Input' });
      else if (args[group]) parts.push({ name: args[group] });
      else if (match[3] !== undefined) say(match[0]);
    }
    say(rule.replace.slice(at));
    return put(settings, parts.map((part) => part.name || literal(part.text)).join(' .. ') || '""', ['Input', ...args].join(', '));
  }
  // A class meant the ones made from it too.
  const api = apidump.get('2017');
  const from = splitNames(rule.className).flatMap((name) => (api && !rulecode.family(name) ? [name, ...[...api.classes.keys()].filter((other) => other !== name && api.isA(other, name))] : [name]));
  const classes = from.length ? [...new Set(from)] : ['*'];
  const names = splitNames(rule.objectName);
  const settings = (property) => [
    `Replacing = ${texts([`.${property}`])}`, `From = ${texts(classes)}`, names.length > 0 && `Named = ${texts(names)}`,
    (!from.length || SCRIPTS.some((name) => classes.some((one) => rulecode.fits(name, one, api)))) && 'Properties = true', after,
  ];
  if (rule.kind === 'remove') return put(settings('Parent'), '".Parent = nil"');
  if (rule.kind === 'class') return put(settings('ClassName'), literal(rule.newClass));
  const plain = /^(?:true|false|-?\d+(?:\.\d+)?)$/.test(rule.value.trim());
  // (A text that looks like ".Name" would mean another property.)
  const odd = /^\s*\./.test(rule.value);
  return put(settings(rule.property), plain ? rule.value.trim() : odd ? literal(`.${rule.property} = ${literal(rule.value)}`) : literal(rule.value));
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
  // One that no longer reads is kept as it is: it says so when it runs.
  const rules = (Array.isArray(raw.rules) ? raw.rules : []).map((entry) => clean(entry).rule || (entry && entry.kind === 'code' && Array.isArray(entry.games) ? entry : null)).filter((rule) => rule && rule.id);
  return { nextId: Math.max(Number(raw.nextId) || 1, 1, ...rules.map((rule) => rule.id + 1)), rules };
}
function save(data) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  if (!core.writeFileAtomic(FILE, `${JSON.stringify(data, null, 2)}\n`)) throw new Error('could not save the converter rules');
}

const list = () => load().rules;
// For /manage: each with a line on what it does.
function listed() {
  return list().map((rule) => { let about = ''; try { ({ about } = rulecode.read(rule.code)); } catch (error) { about = error.message; } return Object.assign({ about }, rule); });
}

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
// "Door*, Gate" (or a list) -> a test for a name; nothing typed fits every name.
function nameTest(text) {
  const parts = (Array.isArray(text) ? text : splitNames(text)).map((part) => new RegExp(`^${part.split('*').map((piece) => piece.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's'));
  return parts.length ? (name) => parts.some((part) => part.test(name)) : () => true;
}
function classTest(text, api) {
  const names = splitNames(text);
  return names.length ? (className) => names.some((name) => name === className || Boolean(api && api.isA(className, name))) : () => true;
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
// The first line that differs, for the "Try it" list.
function firstChange(before, after) {
  const [one, two] = [before, after].map((text) => text.split('\n'));
  let at = 0;
  while (at < one.length && at < two.length && one[at] === two[at]) at++;
  const cut = (text) => fromBytes(text === undefined ? '' : text.trim().slice(0, 160));
  return { line: at + 1, before: cut(one[at]), after: cut(two[at]) };
}

// --- the walk over a file ------------------------------------------------------------------

function scriptItem(rule) {
  if (rule.xml) return toBytes(rule.xml);
  return `<Item class="${rule.scriptClass}" referent="RBXRULE${rule.id || 0}"><Properties>${rule.scriptClass === 'ModuleScript' ? '' : '<bool name="Disabled">false</bool>'}`
    + `<string name="Name">${escapeXml(toBytes(rule.scriptName))}</string><ProtectedString name="Source">${cdata(toBytes(rule.source))}</ProtectedString></Properties></Item>`;
}

// A rule's code, ready to run: { program, classFits, nameFits }. One that adds
// a script is an "add" rule from here on.
function programOf(rule, entry, api) {
  const none = { classFits: () => false, nameFits: () => false };
  try {
    const program = rulecode.read(rule.code);
    program.limit(RULES_MS);
    if (program.adding) {
      const source = program.call([], { print: (text) => entry.printed.push(text) });
      if (typeof source !== 'string') throw new Error('the function has to return the new script\'s code');
      return Object.assign({ rule: { id: rule.id, kind: 'add', parent: program.into, scriptClass: program.adding, scriptName: program.name, source } }, none);
    }
    const fitting = new Map(); // class -> does it fit
    return {
      program,
      classFits: (className) => { if (!fitting.has(className)) fitting.set(className, program.from.some((pattern) => rulecode.fits(className, pattern, api))); return fitting.get(className); },
      nameFits: nameTest(program.named),
    };
  } catch (error) {
    entry.error = error.message;
    return Object.assign({ rule: { kind: 'none' } }, none);
  }
}

// input: Buffer of an .rbxlx. samples: how many changed places to describe per rule.
function apply(input, rules, { samples = 0 } = {}) {
  const api = apidump.get('2017');
  const work = rules.map((rule) => {
    const entry = { rule, id: rule.id, name: rule.name, hits: 0, error: null, samples: [], left: 0, leftSamples: [], printed: [] };
    if (rule.kind === 'code') return Object.assign(entry, programOf(rule, entry, api));
    return Object.assign(entry, {
      classFits: classTest(rule.kind === 'script' ? 'Script, LocalScript, ModuleScript' : rule.className, rule.kind === 'script' ? null : api),
      nameFits: nameTest(rule.kind === 'script' ? rule.script : rule.objectName),
    });
  });
  const results = () => work.map(({ id, name, hits, error, samples: seen, left, leftSamples, printed }) => ({ id, name, hits, error, samples: seen, left, leftSamples, printed }));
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
  // The objects of the file, for classOf and valueOf in scripts; read when a rule first asks.
  let tree = null;
  const objects = () => { if (!tree) tree = rulecode.readTree(placefile.pieces(input)); return tree; };
  let item = -1; // the number of the <Item> the walk is at
  const stack = []; // { className, name } of the open items
  let skipping = 0; // inside a removed item: how many of its items are open
  const hit = (entry, count, className, name, detail) => {
    entry.hits += count;
    if (entry.samples.length < samples) entry.samples.push(Object.assign({ path: fromBytes([...stack.map((item) => item.name || item.className), name || className].join('.')).slice(-200), className }, detail));
  };
  // What a rule's code did with an object or script.
  const note = (entry, result, className, name) => {
    entry.hits += result.hits;
    entry.left += result.count;
    if (!samples) return;
    const path = fromBytes([...stack.map((one) => one.name || one.className), name || className].join('.')).slice(-200);
    for (const [from, to] of [[result.changes, entry.samples], [result.left, entry.leftSamples]]) for (const one of from) if (to.length < samples) to.push(Object.assign({ path, className }, one));
    entry.printed.push(...result.printed.slice(0, 50 - entry.printed.length));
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
      item++;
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
          if (entry.program) {
            const source = entry.program.properties ? null : SOURCE.exec(props);
            if (!source) {
              const parent = stack.length ? fromBytes(stack[stack.length - 1].name) : '';
              const result = rulecode.onObject(entry.program, { props, className, name: shown, parent }, api);
              if (result.lacks) entry.lacks = result.lacks; else entry.met = true;
              if (stack.length === 0 && (result.removed || result.className !== className)) continue;
              note(entry, result, className, name);
              props = result.props;
              if (result.className !== className) tag = tag.replace(/class="[^"]+"/, `class="${result.className}"`);
              ({ className } = result);
              if (result.removed) { removed = true; break; }
              continue;
            }
            entry.met = true;
            const before = source[2] !== undefined ? source[2] : unescapeXml(source[3]);
            // As characters, unless the script's bytes aren't UTF-8.
            const decoded = fromBytes(before);
            const utf8 = toBytes(decoded) === before;
            const at = item;
            const result = rulecode.onScript(entry.program, utf8 ? decoded : before, {
              api, samples,
              types: (text) => new ScriptTypes(text, objects().nodes[at], objects().root, api),
              valueOf: (node, property) => rulecode.valueIn(objects(), node, property, api),
            });
            if (!result) continue;
            note(entry, result, className, name);
            if (result.hits) props = props.slice(0, source.index) + source[1] + cdata(utf8 ? toBytes(result.text) : result.text) + source[4] + props.slice(source.index + source[0].length);
            continue;
          }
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
  for (const entry of work) if (entry.lacks && !entry.met && !entry.error) entry.error = entry.lacks;
  for (const entry of adding) if (!entry.done) entry.error = `the file has no ${entry.rule.at || entry.rule.parent}`;
  return { output: output.length === 1 ? output[0] : Buffer.concat(output), results: results() };
}

module.exports = { PARENTS, SCRIPTS, clean, list, listed, put, remove, move, forPlace, apply, FILE: path.normalize(FILE) };
