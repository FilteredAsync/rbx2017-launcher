'use strict';

// The host's converter rules at work (the code is described in
// lib/converterrules.js, its language is lib/rulescript.js): reading one, and
// running it over a script or an object's properties.
//
//   read(code) -> program, or throws with what is wrong
//   program.about               a line on what it does
//   program.after, .adding      from its settings
//   onScript(program, code, { types }) -> { text, hits, changes, left }
//   onObject(program, object, api) -> { props, className, removed, hits, changes, left, lacks }
//   fits(className, pattern, api)
//   readTree(pieces) -> a file's objects, for lib/scriptclasses.js
//
// changes: [{ line, before, after, target }], left: [{ line, before, why }],
// the places it did not touch though it may have been meant to.

const vm = require('vm');
const luaulower = require('./luaulower');
const rulescript = require('./rulescript');

const { tokenize } = luaulower;
const { TOKEN, PROPS, propsEnd, elementOf, propertyOf, readValue, setProperty, settable, plainText, toBytes, escapeXml } = require('./placeprops');
const { RuleError, Table, Data, ClassName } = rulescript;

const SCRIPTS = ['Script', 'LocalScript', 'ModuleScript'];
const PARENTS = ['ServerScriptService', 'ReplicatedFirst', 'ReplicatedStorage', 'StarterGui', 'StarterPack', 'StarterPlayerScripts', 'StarterCharacterScripts', 'Workspace', 'ServerStorage'];
const REGEX_MS = 1500; // for one script; a pattern that takes longer is stopped
const MEMBER = /^\s*([.:])\s*[A-Za-z_]/;

// --- classes ------------------------------------------------------------------------------

// Classes no object has itself: their name means every class made from them.
const FAMILIES = new Set(['Instance', 'PVInstance', 'BasePart', 'FormFactorPart', 'BaseScript', 'LuaSourceContainer', 'GuiBase', 'GuiBase2d', 'GuiBase3d', 'GuiObject', 'GuiButton', 'GuiLabel', 'LayerCollector',
  'UIBase', 'UIComponent', 'UILayout', 'UIConstraint', 'UIGridStyleLayout', 'Light', 'PostEffect', 'SoundEffect', 'Constraint', 'JointInstance', 'DynamicRotate', 'ManualSurfaceJointInstance', 'BodyMover', 'DataModelMesh', 'FaceInstance',
  'CharacterAppearance', 'Accoutrement', 'BackpackItem', 'TriangleMeshPart', 'PartOperation', 'PVAdornment', 'HandleAdornment', 'PartAdornment', 'HandlesBase', 'SelectionLasso', 'Controller', 'ValueBase']);
const wordsOf = (name) => name.match(/[A-Z]+(?![a-z])|[A-Z][a-z]*|[a-z]+|\d+/g) || [];

const made = new Map(); // pattern -> what it is made of
function patternOf(pattern, api) {
  const key = `${api ? api.engine : ''} ${pattern}`;
  if (made.has(key)) return made.get(key);
  let base = pattern.trim();
  const star = base.includes('*');
  const sides = [base.startsWith('*'), base.endsWith('*')];
  base = base.replace(/^\*+|\*+$/g, '');
  // "Scripts" is Script.
  if (api && /s$/.test(base) && !api.hasClass(base)) { const one = base.slice(0, -1); if (api.hasClass(one) || star) base = one; }
  const middle = base.includes('*') ? new RegExp(`^${sides[0] ? '.*' : ''}${base.split('*').map((part) => part.replace(/\W/g, '')).join('.*')}${sides[1] ? '.*' : ''}$`) : null;
  const entry = { base, star, middle, words: wordsOf(base) };
  if (made.size > 500) made.clear();
  made.set(key, entry);
  return entry;
}
// Does a class fit "Part", "Scripts*", "*Light", "*"? With a star it is the
// class, what is made from it and the ones named like it: Part* is Part,
// SpawnLocation, MeshPart, WedgePart, but not ParticleEmitter.
function fits(className, pattern, api) {
  const { base, star, middle, words } = patternOf(pattern, api);
  if (!base) return star;
  if (middle) return middle.test(className);
  if (className === base) return true;
  const isA = (other) => Boolean(api) && api.isA(className, other);
  if (!star) return FAMILIES.has(base) && isA(base);
  if (base === 'Script') return SCRIPTS.includes(className) || className === 'BaseScript' || isA('LuaSourceContainer');
  if (isA(base)) return true;
  const own = wordsOf(className);
  const same = (at) => words.length > 0 && words.every((word, i) => own[at + i] === word);
  if (same(0) || same(own.length - words.length)) return true;
  // "Tex*": part of a word.
  return Boolean(api) && !api.hasClass(base) && !wordKnown(words, api) && className.startsWith(base);
}
const knownWords = new Map();
function wordKnown(words, api) {
  if (!knownWords.has(api)) { const all = new Set(); for (const name of api.classes.keys()) for (const word of wordsOf(name)) all.add(word); knownWords.set(api, all); }
  return words.every((word) => knownWords.get(api).has(word));
}
const classValue = (name, api) => (name ? new ClassName(name, (pattern) => fits(name, pattern, api)) : undefined);

// --- reading a rule -------------------------------------------------------------------------

const TEXTS = ['Replacing', 'From', 'Named'];
const FLAGS = ['Properties', 'Exact', 'Regex', 'After'];
const WORDS = ['Adding', 'Into', 'Name'];

function read(code) {
  const program = rulescript.compile(code);
  const { settings } = program;
  const fail = (name, message) => { throw new RuleError(message, name ? program.line.get(name) : 0); };
  const out = { call: program.call, limit: program.limit };
  for (const [name, value] of settings) {
    if (TEXTS.includes(name)) {
      const list = value instanceof Table ? value.list() : [value];
      if (!list.length || list.length > 200 || list.some((text) => typeof text !== 'string' || !text.trim())) fail(name, `${name} needs texts, like {"${name === 'Replacing' ? '.Enabled' : name === 'From' ? 'Scripts*' : 'Door*'}"}`);
      out[name.toLowerCase()] = list;
    } else if (FLAGS.includes(name)) {
      if (typeof value !== 'boolean') fail(name, `${name} is true or false`);
      out[name.toLowerCase()] = value;
    } else if (WORDS.includes(name)) {
      if (typeof value !== 'string' || !value.trim()) fail(name, `${name} needs a text`);
      out[name.toLowerCase()] = value.trim();
    } else {
      const near = [...TEXTS, ...FLAGS, ...WORDS].find((one) => one.toLowerCase().slice(0, 4) === name.toLowerCase().slice(0, 4));
      fail(name, `there is no setting ${name}${near ? `; did you mean ${near}?` : `. For a value of your own write “local ${name}”`}`);
    }
  }
  if (out.adding) {
    if (out.replacing) fail('Adding', 'a rule has Replacing or Adding, not both');
    if (!SCRIPTS.includes(out.adding)) fail('Adding', `Adding is ${SCRIPTS.join(', ')}`);
    if (!PARENTS.includes(out.into)) fail(out.into ? 'Into' : 'Adding', `Into is one of ${PARENTS.join(', ')}`);
    if (!out.name) fail('Adding', 'the script needs a Name');
    out.about = `Adds ${out.adding} ${out.name} to ${out.into}`;
    return out;
  }
  if (!out.replacing) fail(null, 'Replacing is missing, like Replacing = {".Enabled"}');
  out.from = out.from || ['Scripts*'];
  out.named = out.named || [];
  if (out.exact && out.regex) fail('Regex', 'a rule is Exact or Regex, not both');
  if (out.regex) {
    for (const find of out.replacing) {
      try {
        if (new RegExp(find, 'gm').test('')) fail('Replacing', `“${find}” also matches nothing at all, so it would match everywhere`);
      } catch (error) {
        if (error instanceof RuleError) throw error;
        fail('Replacing', `that pattern does not work: ${error.message.replace(/^Invalid regular expression: /, '')}`);
      }
    }
  }
  out.wants = out.replacing.map((text) => wantOf(text, out));
  const many = (list) => (list.length > 2 ? `${list.slice(0, 2).join(', ')} and ${list.length - 2} more` : list.join(' and '));
  const short = (text) => { const first = text.trim().split('\n')[0]; return first.length > 40 ? `${first.slice(0, 39)}…` : first; };
  out.about = `${many(out.replacing.map(short))} in ${many(out.from)}${out.named.length ? ` named ${many(out.named)}` : ''}${out.after ? ', after the steps' : ''}`;
  return out;
}

// One text of Replacing: { text, member: { name, tokens, value } } or { text }.
function wantOf(text, { exact, regex }) {
  const want = { text };
  if (exact || regex || !MEMBER.test(text)) return want;
  const tokens = tokenize(text).slice(0, -1);
  want.member = { mark: tokens[0].value, name: tokens[1].value, tokens: tokens.map((t) => ({ type: t.type, text: tokenText(text, t) })) };
  // ".Enabled = true", of an object: only when it has that value.
  const value = /^\s*\.\s*\w+\s*=(?!=)([\s\S]+)$/.exec(text);
  if (value) { try { want.member.value = { is: rulescript.evaluate(value[1]) }; } catch (error) { want.member.never = true; } }
  else want.member.never = tokens.length > 2;
  return want;
}
// A token's text, for comparing: "a" and 'a' are the same.
function tokenText(code, t) {
  const text = code.slice(t.start, t.end);
  return t.type === 'string' && !t.long ? text.slice(1, -1) : text;
}

// --- finding the texts ------------------------------------------------------------------------

// A pattern runs with a time limit: some never finish on some texts.
let sandbox = null;
const EVERY = new vm.Script('out = []; for (const m of text.matchAll(new RegExp(find, "gm"))) { if (m[0] !== "") out.push([m.index, ...m]); } out = JSON.stringify(out.map((m) => m.map((x) => x === undefined ? null : x)));');
function everyMatch(text, find) {
  if (!sandbox) sandbox = vm.createContext({});
  Object.assign(sandbox, { text, find, out: '' });
  try {
    EVERY.runInContext(sandbox, { timeout: REGEX_MS });
  } catch (error) {
    sandbox = null;
    throw new RuleError(/timed out/i.test(error.message) ? 'the pattern takes too long' : error.message);
  }
  const out = JSON.parse(sandbox.out);
  Object.assign(sandbox, { text: '', out: '' });
  return out;
}

// The plain texts of a rule in a text: [{ start, end, want, groups }].
function plainFound(text, program, wants = program.wants.filter((want) => !want.member)) {
  const found = [];
  const windows = text.includes('\r\n');
  for (const want of wants) {
    if (program.regex) {
      for (const [at, all, ...groups] of everyMatch(text, want.text)) found.push({ start: at, end: at + all.length, want, input: all, groups: groups.map((group) => group || '') });
      continue;
    }
    const wanted = windows ? want.text.replace(/\n/g, '\r\n') : want.text;
    for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + wanted.length)) {
      const end = at + wanted.length;
      if (!program.exact && ((/^\w/.test(wanted) && /\w/.test(text[at - 1] || '')) || (/\w$/.test(wanted) && /\w/.test(text[end] || '')))) continue;
      found.push({ start: at, end, want, input: want.text, groups: [] });
    }
  }
  return found;
}
const inOrder = (found) => found.sort((a, b) => a.start - b.start || b.end - a.end);

// What the function returned, as text.
function answerOf(value) {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return String(value);
  if (value instanceof Data) return value.text;
  const text = rulescript.textOf(value);
  if (text === null) throw new RuleError(`the function returned a ${rulescript.typeName(value)}, not a text`);
  return text;
}

// --- in a script ----------------------------------------------------------------------------------

const isSym = (t, v) => Boolean(t) && t.type === 'symbol' && t.value === v;
const endsObject = (t) => Boolean(t) && (t.type === 'name' || t.type === 'string' || isSym(t, ')') || isSym(t, ']') || isSym(t, '}'));
const OPERATORS = new Set(['==', '~=', '<', '>', '<=', '>=', '..', '+', '-', '*', '/', '//', '%', '^', '#']);

// The code a function returned for a property: does it set something, where
// does it leave out the object (".X" after nothing), is it a calculation?
function shape(text) {
  const tokens = tokenize(text).slice(0, -1);
  const out = { sets: false, open: [], operator: false, suffix: isSym(tokens[0], '.') || isSym(tokens[0], ':') || isSym(tokens[0], '['), word: tokens.length === 1 && tokens[0].type === 'name' };
  let depth = 0;
  tokens.forEach((t, i) => {
    if (t.type === 'symbol') {
      if (t.value === '(' || t.value === '{' || t.value === '[') depth++;
      else if (t.value === ')' || t.value === '}' || t.value === ']') depth--;
      else if (depth === 0 && t.value === '=') out.sets = true;
      else if (depth === 0 && OPERATORS.has(t.value)) out.operator = true;
      if ((t.value === '.' || t.value === ':') && tokens[i + 1] && tokens[i + 1].type === 'name' && !endsObject(tokens[i - 1])) out.open.push(t.start);
    } else if (t.type === 'keyword' && depth === 0 && ['not', 'and', 'or'].includes(t.value)) out.operator = true;
  });
  return out;
}

class ScriptPass {
  constructor(program, code, { types, valueOf, api }) {
    Object.assign(this, { program, code, api, valueOfNode: valueOf, makeTypes: types, types: null, left: [], printed: [] });
    this.newline = code.includes('\r\n') ? '\r\n' : '\n';
    this.done = new Map();
    this.found = inOrder([...plainFound(code, program), ...this.members()]);
  }
  get seen() { if (!this.types) this.types = this.makeTypes(this.code); return this.types; }
  get tokens() { if (!this.list) this.list = this.types ? this.types.tokens : tokenize(this.code); return this.list; }

  members() {
    const wants = this.program.wants.filter((want) => want.member && this.code.includes(want.member.name));
    if (!wants.length) return [];
    const { tokens, code } = this;
    const found = [];
    for (let i = 1; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.type !== 'symbol' || (t.value !== '.' && t.value !== ':') || !endsObject(tokens[i - 1])) continue;
      for (const want of wants) {
        const all = want.member.tokens;
        if (!all.every((one, n) => tokens[i + n] && tokens[i + n].type === one.type && tokenText(code, tokens[i + n]) === one.text)) continue;
        found.push({ start: t.start, end: tokens[i + all.length - 1].end, want, input: want.text, groups: [], dot: i });
      }
    }
    return found;
  }

  // The object a place in the code is about: { from: its first token, type }.
  object(occ) {
    if (occ.object) return occ.object;
    let dot = occ.dot;
    if (dot === undefined) {
      const { tokens } = this.seen;
      const at = tokens.findIndex((t) => t.start >= occ.start);
      if (at < 0 || tokens[at].start !== occ.start) return (occ.object = { from: -1, type: null });
      if (at > 0 && (isSym(tokens[at], '.') || isSym(tokens[at], ':')) && endsObject(tokens[at - 1])) dot = at;
      else {
        // A text that is an object itself: script.Parent
        let end = at;
        while (end < tokens.length && tokens[end].end < occ.end) end++;
        return (occ.object = { from: at, type: end < tokens.length && tokens[end].end === occ.end ? this.seen.range(at, end + 1) : null });
      }
    }
    return (occ.object = Object.assign({ dot }, this.seen.before(dot)));
  }
  // x.Enabled can also be an object of that name in x.
  isObject(occ) {
    const { type, dot } = this.object(occ);
    const name = dot === undefined || !type || !type.node ? null : this.seen.tokens[dot + 1].value;
    return name !== null && Boolean(this.api) && this.api.hasMember(name) && !this.api.member(type.cls, name) && type.node.kids.some((kid) => kid.name === name);
  }
  classOf(occ) { const { type } = this.object(occ); return type && !type.list && type.cls !== 'RBXScriptSignal' ? type.cls : null; }
  valueOf(occ) {
    const { type, dot } = this.object(occ);
    const name = dot === undefined ? null : this.seen.tokens[dot + 1].value;
    return name && type && type.node ? this.valueOfNode(type.node, name) : undefined;
  }

  // x.Name = value around a property: { from, to, alone }, its "=" and its
  // value's characters; null when it is only read.
  assignment(occ) {
    if (occ.assignment !== undefined) return occ.assignment;
    occ.assignment = null;
    const { dot, from } = this.object(occ);
    if (dot === undefined) return null;
    const { tokens } = this.seen;
    const next = tokens[dot + 2];
    if (!next || next.type !== 'symbol') return null;
    if (/^(?:\+|-|\*|\/|\/\/|%|\^|\.\.)=$/.test(next.value)) return (occ.assignment = { alone: false, value: null });
    if (next.value !== '=') return null;
    const end = this.seen.end(dot + 3);
    const several = end < 0 || from < 0 || isSym(tokens[from - 1], ',') || isSym(tokens[end], ',');
    return (occ.assignment = { alone: !several, value: several ? null : [tokens[dot + 3].start, tokens[end - 1].end] });
  }

  // The function's answer for one place.
  ask(occ) {
    const used = { unknown: null, target: null, inside: null };
    const host = {
      classOf: () => {
        const cls = this.isObject(occ) ? null : this.classOf(occ);
        Object.assign(used, { target: cls, unknown: cls ? null : this.isObject(occ) ? 'it is an object of that name' : 'its class is not known' });
        return classValue(cls, this.api);
      },
      valueOf: () => this.valueOf(occ),
      setTo: () => {
        const set = this.assignment(occ);
        if (!set || !set.value) return undefined;
        used.inside = this.run(set.value[0], set.value[1], true);
        return used.inside.text;
      },
      objectOf: () => { const { from, dot } = this.object(occ); return dot === undefined || from < 0 ? undefined : this.code.slice(this.seen.tokens[from].start, this.seen.tokens[dot - 1].end); },
      print: (text) => { if (this.printed.length < 50) this.printed.push(text); },
    };
    return Object.assign(used, { answer: answerOf(this.program.call([occ.input, ...occ.groups], host)) });
  }

  // Where the answer goes: { start, end, to } or { why }.
  put(occ, answer) {
    let to = this.newline === '\n' ? answer : answer.replace(/\r?\n/g, '\r\n');
    const { code } = this;
    if (!occ.want.member) return { start: occ.start, end: occ.end, to };
    const { tokens } = this;
    const nameEnd = tokens[occ.dot + 1].end;
    if (!to.trim()) {
      const set = this.assignment(occ);
      if (!set) return { start: occ.start, end: occ.end, to };
      if (!set.alone) return { why: 'several are set at once' };
      return { start: this.seen.tokens[this.object(occ).from].start, end: set.value[1], to: '' };
    }
    let made = shape(to);
    if (made.word) { to = occ.want.member.mark + to.trim(); made = shape(to); } // "Disabled" for ".Disabled"
    const whole = !made.suffix || made.open.some((at) => at > 0 && to.slice(0, at).trim() !== '');
    if (!made.sets && !whole) return { start: occ.start, end: /=/.test(occ.want.text) && occ.want.member.value ? nameEnd : occ.end, to };
    const set = this.assignment(occ);
    if (made.sets && !set) return { why: 'it is only read here' };
    if (made.sets && !set.alone) return { why: 'several are set at once' };
    if (!made.sets && set) return { why: 'it is set here' };
    const end = made.sets ? set.value[1] : occ.end;
    if (!whole) return { start: occ.start, end, to };
    const { from } = this.object(occ);
    if (from < 0) return { why: 'the object is not clear' };
    const object = code.slice(this.seen.tokens[from].start, this.seen.tokens[occ.dot - 1].end);
    for (const at of made.open.reverse()) to = to.slice(0, at) + object + to.slice(at);
    return { start: this.seen.tokens[from].start, end, to: made.operator && !made.sets ? `(${to.trim()})` : to };
  }

  // The code from a to b with the rule's changes.
  run(a, b, inside = false) {
    const key = `${a} ${b}`;
    if (this.done.has(key)) return this.done.get(key);
    const edits = [];
    let [at, hits] = [a, 0];
    const left = new Map();
    const missed = (occ, why) => { if (!left.has(occ.start)) left.set(occ.start, { start: occ.start, why }); };
    for (const occ of this.found) {
      if (occ.start < at || occ.start < a) continue;
      if (occ.start >= b) break;
      if (occ.end > b) continue;
      const asked = this.ask(occ);
      if (asked.answer === null) { if (asked.unknown) missed(occ, asked.unknown); continue; }
      const edit = this.put(occ, asked.answer);
      if (!edit.why && (edit.start < at || edit.end > b)) edit.why = 'another change is in the way';
      if (edit.why) { missed(occ, edit.why); continue; }
      left.delete(occ.start);
      if (this.code.slice(edit.start, edit.end) === edit.to) continue;
      const nested = asked.inside && edit.end >= this.assignment(occ).value[1] ? asked.inside : null;
      edits.push(Object.assign(edit, { target: asked.target }));
      hits += 1 + (nested ? nested.hits : 0);
      if (nested) for (const one of nested.left) left.set(one.start, one);
      at = Math.max(edit.end, edit.start + 1);
    }
    const parts = [];
    let from = a;
    for (const edit of edits) { parts.push(this.code.slice(from, edit.start), edit.to); from = edit.end; }
    parts.push(this.code.slice(from, b));
    const result = { text: parts.join(''), hits, edits, left: [...left.values()] };
    if (inside) this.done.set(key, result);
    return result;
  }

  // For "Try": the line a change is in, before and after.
  describe({ edits, left }, most) {
    const { code } = this;
    const lineAt = (at) => { let n = 1; for (let i = code.indexOf('\n'); i >= 0 && i < at; i = code.indexOf('\n', i + 1)) n++; return n; };
    const cut = (text) => text.trim().slice(0, 200);
    const line = (at) => { const start = code.lastIndexOf('\n', at - 1) + 1; const end = code.indexOf('\n', at); return [start, end < 0 ? code.length : end]; };
    return {
      changes: edits.slice(0, most).map((edit) => {
        const [start] = line(edit.start);
        const [, end] = line(Math.max(edit.start, edit.end - 1));
        const after = code.slice(start, edit.start) + edit.to + code.slice(edit.end, end);
        // The line that differs, of a change over several.
        const [one, two] = [code.slice(start, end).split('\n'), after.split('\n')];
        let n = 0;
        while (n < one.length - 1 && n < two.length - 1 && one[n] === two[n]) n++;
        return { line: lineAt(edit.start) + n, before: cut(one[n]), after: cut(two[n]), target: edit.target || undefined };
      }),
      left: left.slice(0, most).map((one) => { const [start, end] = line(one.start); return { line: lineAt(one.start), before: cut(code.slice(start, end)), why: one.why }; }),
    };
  }
}

// code: the script's text. types(code) -> ScriptTypes; valueOf(node, name);
// samples: how many changes to describe.
function onScript(program, code, { types, valueOf, api, samples = 0 }) {
  if (!program.regex && !program.wants.some((want) => code.includes(want.member ? want.member.name : want.text.split('\n')[0]))) return null;
  const pass = new ScriptPass(program, code, { types, valueOf, api });
  if (!pass.found.length) return null;
  const result = pass.run(0, code.length);
  return Object.assign({ text: result.text, hits: result.hits, count: result.left.length, printed: pass.printed }, pass.describe(result, samples));
}

// --- an object's properties --------------------------------------------------------------------------

const ANSWER = /^\s*\.\s*([A-Za-z_]\w*)\s*(?:=(?!=)([\s\S]*))?$/;
const NOT_TEXT = new Set(['AttributesSerialize', 'Tags', 'AttributesReplicate']);

// object: { props, className, name, parent (names) }.
function onObject(program, { props, className, name, parent }, api) {
  const out = { props, className, removed: false, hits: 0, count: 0, changes: [], left: [], printed: [], lacks: null };
  const call = (input, groups, value) => answerOf(program.call([input, ...groups], {
    classOf: () => classValue(out.className, api), valueOf: () => value, setTo: () => undefined, objectOf: () => name || out.className,
    print: (text) => { if (out.printed.length < 50) out.printed.push(text); },
  }));
  const changed = (before, after) => { out.hits++; out.changes.push({ before: before === undefined ? undefined : String(before).slice(0, 200), after: String(after).slice(0, 200) }); };
  const valueText = (value) => (value === undefined ? undefined : answerOf(value));

  for (const want of program.wants) {
    if (!want.member) continue;
    const { member } = want;
    if (member.mark !== '.' || member.never) continue;
    const special = member.name === 'ClassName' ? classValue(out.className, api) : member.name === 'Parent' ? parent : null;
    const found = special === null ? propertyOf(out.props, out.className, member.name, api) : null;
    if (special === null && !found && !settable(out.className, member.name, api)) { out.lacks = `${out.className} has no ${member.name}`; continue; }
    const value = special === null ? (found ? readValue(found, out.className, member.name, api) : undefined) : special;
    out.lacks = null;
    if (member.value && !rulescript.equal(value, member.value.is) && valueText(value) !== valueText(member.value.is)) continue;
    const answer = call(want.text, [], value);
    if (answer === null) continue;
    // ".Name", ".Name = value", or just the value.
    const other = ANSWER.exec(answer);
    const property = other ? other[1] : member.name;
    let to = answer;
    if (other) to = other[2] === undefined ? valueText(value) : valueText(rulescript.evaluate(other[2]));
    if (property === 'Parent') {
      if (to !== undefined) throw new RuleError('.Parent can only be set to nil, which removes the object');
      out.removed = true;
      changed(undefined, 'removed');
      return out;
    }
    if (to === undefined) { if (!other || other[2] === undefined) continue; throw new RuleError(`.${property} can't be nil`); }
    if (property === 'ClassName') {
      if (api && !api.hasClass(to)) throw new RuleError(`2017 has no class ${to}`);
      if (to === out.className) continue;
      changed(out.className, to);
      out.className = to;
      continue;
    }
    let next = setProperty(out.props, out.className, { property, value: to }, api);
    if (property !== member.name && found) { const old = elementOf(next, found[2]); if (old) next = next.slice(0, old.index) + next.slice(old.index + old[0].length); }
    if (next === out.props) continue;
    changed(value === undefined ? undefined : `${member.name} = ${valueText(value)}`, `${property} = ${to}`);
    out.props = next;
  }

  const wants = program.wants.filter((want) => !want.member);
  if (wants.length) {
    out.props = out.props.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<(string|Content)\s+name="(\w+)"\s*>([\s\S]*?)<\/\1>/g, (all, tag, key) => {
      if (!tag || NOT_TEXT.has(key)) return all;
      const text = readValue([all, tag, key], out.className, key, api);
      if (!text) return all;
      const parts = [];
      let at = 0;
      for (const occ of inOrder(plainFound(text, program, wants))) {
        if (occ.start < at) continue;
        const answer = call(occ.input, occ.groups, text);
        if (answer === null || answer === text.slice(occ.start, occ.end)) continue;
        parts.push(text.slice(at, occ.start), answer);
        at = occ.end;
      }
      if (!parts.length) return all;
      parts.push(text.slice(at));
      const to = parts.join('');
      changed(`${key} = ${text}`, `${key} = ${to}`);
      const xml = escapeXml(toBytes(to));
      return `<${tag} name="${key}">${tag === 'Content' ? (to ? `<url>${xml}</url>` : '<null></null>') : xml}</${tag}>`;
    });
  }
  return out;
}

// --- the objects of a file -----------------------------------------------------------------------------

// pieces: of placefile.pieces. -> { root, nodes } (nodes in the order of their
// <Item> tags), each { cls, name, up, kids }, and propsOf(node).
function readTree(pieces) {
  const root = { cls: 'DataModel', name: 'game', up: null, kids: [] };
  const nodes = [];
  let open = root;
  pieces.forEach((piece, index) => {
    const text = piece.toString('latin1');
    const next = { script: -1 };
    TOKEN.lastIndex = 0;
    for (let match = TOKEN.exec(text); match; match = TOKEN.exec(text)) {
      if (match[0] === '</Item>') { if (open.up) open = open.up; continue; }
      if (match[1] === undefined) continue;
      PROPS.lastIndex = TOKEN.lastIndex;
      const start = PROPS.exec(text) ? PROPS.lastIndex : -1;
      const end = start < 0 ? -1 : propsEnd(text, start, next);
      const node = { cls: match[1], name: match[1], up: open, kids: [], piece: index, from: start, to: end };
      if (end >= 0) {
        // The name alone: most objects are never asked about.
        const block = text.slice(start, end);
        const at = block.indexOf('<string name="Name">');
        const close = at < 0 ? -1 : block.indexOf('</string>', at);
        const script = block.indexOf('<![CDATA[');
        const plain = at >= 0 && (script < 0 || script > at);
        const found = plain ? null : elementOf(block, 'Name');
        if (plain) node.name = plainText(block.slice(at + 20, close));
        else if (found) node.name = readValue(found, node.cls, 'Name', null);
        TOKEN.lastIndex = end + '</Properties>'.length;
      }
      open.kids.push(node);
      nodes.push(node);
      open = node;
    }
  });
  return { root, nodes, propsOf: (node) => (node.to >= 0 ? pieces[node.piece].toString('latin1', node.from, node.to) : '') };
}
// A property's value in the file, for valueOf in a script.
function valueIn(tree, node, name, api) {
  if (!tree || node === tree.root) return undefined;
  if (name === 'Name') return node.name;
  if (name === 'ClassName') return classValue(node.cls, api);
  const props = tree.propsOf(node);
  const found = propertyOf(props, node.cls, name, api);
  if (found) return readValue(found, node.cls, name, api);
  // Newer files still have a script's Enabled as Disabled.
  if (name === 'Enabled' && fits(node.cls, 'Script*', api)) { const disabled = elementOf(props, 'Disabled'); return disabled ? !readValue(disabled, node.cls, 'Disabled', api) : undefined; }
  return undefined;
}

const family = (name) => FAMILIES.has(name);

module.exports = { read, onScript, onObject, readTree, valueIn, fits, family, SCRIPTS, PARENTS };
