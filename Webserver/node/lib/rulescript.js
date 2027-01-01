'use strict';

// The language of the host's own converter rules (lib/converterrules.js): a
// small Lua with settings at the top and one function without a name.
//
//   Replacing = {".Enabled"}
//   From = {"Scripts*"}
//
//   function (Input)
//     if classOf(Input) == "Scripts*" then
//       return ".Disabled"
//     end
//   end
//
//   compile(code) -> { settings: Map(name -> value), line: Map(name -> line), call(args, host) }
//     throws RuleError (message, line)
//   program.call(args, host) -> the function's first answer. host: { classOf,
//     valueOf, setTo, objectOf, print }, what those functions do this time.
//   evaluate(text) -> the value of one expression ("true", "Vector3.new(1, 2, 3)")
//
// Values: undefined (nil), booleans, numbers, strings, Table, Data (Vector3
// and others, Enum items), ClassName (equal to every pattern that fits it) and
// functions, which take an array and return one. There is nothing else to
// reach from a rule, and one that never ends is stopped.

const luaulower = require('./luaulower');

const CALL_STEPS = 2000000; // for one answer
const MAX_TEXT = 4000000; // characters in one string
const MAX_DEPTH = 150;

class RuleError extends Error {
  constructor(message, line) {
    super(line ? `line ${line}: ${message}` : message);
    this.line = line || 0;
    this.plain = message;
  }
}

// --- values ---------------------------------------------------------------------------

class Table {
  constructor() { this.map = new Map(); this.n = 0; }
  static of(list) { const table = new Table(); for (const value of list) table.set(table.n + 1, value); return table; }
  get(key) { return this.map.get(keyOf(key)); }
  set(key, value) {
    const k = keyOf(key);
    if (k === undefined || Number.isNaN(k)) throw new RuleError('a table needs a key that is not nil');
    if (value === undefined) {
      this.map.delete(k);
      if (k === this.n) while (this.n > 0 && !this.map.has(this.n)) this.n--;
    } else {
      this.map.set(k, value);
      if (k === this.n + 1) while (this.map.has(this.n + 1)) this.n++;
    }
  }
  list() { const out = []; for (let i = 1; i <= this.n; i++) out.push(this.map.get(i)); return out; }
}

// Vector3, Color3 (parts 0 to 1), UDim2 and so on, and Enum items.
class Data {
  constructor(type, parts, names) { Object.assign(this, { type, parts, names }); }
  // As a property's value is typed (lib/converterrules.js, WRITE).
  get text() {
    if (this.type === 'EnumItem') return `Enum.${this.parts.join('.')}`;
    return this.parts.map((part) => numberText(this.type === 'Color3' ? Math.round(part * 255e6) / 1e6 : part)).join(', ');
  }
}
const DATA = {
  Vector3: ['X', 'Y', 'Z'], Vector2: ['X', 'Y'], UDim: ['Scale', 'Offset'],
  Color3: ['R', 'G', 'B'], UDim2: ['XScale', 'XOffset', 'YScale', 'YOffset'],
};
const data = (type, parts) => new Data(type, parts, DATA[type]);

// The class an object has: "fits" says whether a name or a pattern is meant.
class ClassName {
  constructor(name, fits) { this.name = name; this.fits = fits; }
}

const keyOf = (key) => (key instanceof ClassName ? key.name : key);
function numberText(value) {
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
  if (!Number.isFinite(value)) return Number.isNaN(value) ? 'nan' : value > 0 ? 'inf' : '-inf';
  return String(Number(value.toPrecision(14)));
}
// The text of a string, number or class, else null.
function textOf(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return numberText(value);
  return value instanceof ClassName ? value.name : null;
}
function shown(value) {
  const text = textOf(value);
  if (text !== null) return text;
  if (value === undefined) return 'nil';
  if (value instanceof Data) return value.text;
  return typeof value === 'boolean' ? String(value) : value instanceof Table ? 'table' : 'function';
}
function typeName(value) {
  if (value === undefined) return 'nil';
  if (value instanceof ClassName) return 'string';
  if (value instanceof Table) return 'table';
  return value instanceof Data ? 'userdata' : typeof value;
}
function numberOf(value) {
  if (typeof value === 'number') return value;
  const text = typeof value === 'string' ? value.trim() : '';
  if (/^[+-]?0[xX][0-9a-fA-F]+$/.test(text)) return (text[0] === '-' ? -1 : 1) * parseInt(text.replace(/^[+-]/, ''), 16);
  return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text) ? Number(text) : undefined;
}
function equal(a, b) {
  if (a === b) return true;
  if (a instanceof ClassName) return b instanceof ClassName ? a.name === b.name : typeof b === 'string' && a.fits(b);
  if (b instanceof ClassName) return typeof a === 'string' && b.fits(a);
  return a instanceof Data && b instanceof Data && a.type === b.type && a.text === b.text;
}
const truthy = (value) => value !== undefined && value !== false;

// --- Lua's text patterns (string.find, match, gmatch, gsub) -----------------------------

const SPECIAL = /[\^$*+?.([%-]/;
const CLASSES = {
  a: /[A-Za-z]/, d: /[0-9]/, l: /[a-z]/, s: /[ \t\n\r\f\v]/, u: /[A-Z]/, w: /[A-Za-z0-9]/, x: /[A-Fa-f0-9]/, p: /[!-/:-@[-`{-~]/, c: /[\0-\x1f\x7f]/,
};
class Pattern {
  constructor(text, pattern, tick) { Object.assign(this, { text, pattern, tick, captures: [], depth: 0 }); }

  single(ch, p) { // does one character fit the class at p
    const c = this.pattern[p];
    if (c === '.') return true;
    if (c === '%') return this.named(ch, this.pattern[p + 1]);
    if (c === '[') return this.set(ch, p, this.classEnd(p) - 1);
    return c === ch;
  }
  named(ch, name) {
    const test = CLASSES[name.toLowerCase()];
    return test ? test.test(ch) === (name === name.toLowerCase()) : name === ch;
  }
  set(ch, p, end) {
    let at = p + 1;
    const not = this.pattern[at] === '^';
    if (not) at++;
    for (let first = true; at < end; first = false) {
      if (this.pattern[at] === '%') { if (this.named(ch, this.pattern[at + 1])) return !not; at += 2; continue; }
      if (this.pattern[at + 1] === '-' && at + 2 < end && !(first && this.pattern[at] === ']')) {
        if (this.pattern[at] <= ch && ch <= this.pattern[at + 2]) return !not;
        at += 3;
        continue;
      }
      if (this.pattern[at] === ch) return !not;
      at++;
    }
    return not;
  }
  classEnd(p) {
    const c = this.pattern[p];
    if (c === '%') {
      if (p + 1 >= this.pattern.length) throw new RuleError('the pattern ends with %');
      return p + 2;
    }
    if (c !== '[') return p + 1;
    let at = p + 1;
    if (this.pattern[at] === '^') at++;
    do {
      if (at >= this.pattern.length) throw new RuleError('the pattern has [ without ]');
      if (this.pattern[at++] === '%') at++;
    } while (this.pattern[at] !== ']' || at >= this.pattern.length);
    return at + 1;
  }

  match(s, p) { // where the match ends, or -1
    this.tick();
    if (++this.depth > 5000) throw new RuleError('the pattern is too hard for this text');
    try {
      for (;;) {
        if (p >= this.pattern.length) return s;
        const c = this.pattern[p];
        if (c === '(') {
          const position = this.pattern[p + 1] === ')';
          this.captures.push({ start: s, length: position ? -2 : -1 });
          const end = this.match(s, p + (position ? 2 : 1));
          if (end < 0) this.captures.pop();
          return end;
        }
        if (c === ')') {
          const open = this.captures.slice().reverse().find((capture) => capture.length === -1);
          if (!open) throw new RuleError('the pattern has ) without (');
          open.length = s - open.start;
          const end = this.match(s, p + 1);
          if (end < 0) open.length = -1;
          return end;
        }
        if (c === '$' && p + 1 === this.pattern.length) return s === this.text.length ? s : -1;
        if (c === '%' && /[0-9]/.test(this.pattern[p + 1] || '')) {
          const back = this.captures[Number(this.pattern[p + 1]) - 1];
          if (!back || back.length < 0) throw new RuleError('the pattern uses a capture it does not have');
          const text = this.text.substr(back.start, back.length);
          if (!this.text.startsWith(text, s)) return -1;
          s += text.length; p += 2;
          continue;
        }
        if (c === '%' && this.pattern[p + 1] === 'b') {
          const [open, close] = [this.pattern[p + 2], this.pattern[p + 3]];
          if (close === undefined) throw new RuleError('%b needs two characters');
          if (this.text[s] !== open) return -1;
          let at = s + 1;
          for (let level = 1; ; at++) {
            if (at >= this.text.length) return -1;
            if (this.text[at] === close) { if (--level === 0) break; } else if (this.text[at] === open) level++;
          }
          s = at + 1; p += 4;
          continue;
        }
        if (c === '%' && this.pattern[p + 1] === 'f') {
          if (this.pattern[p + 2] !== '[') throw new RuleError('%f needs [');
          const end = this.classEnd(p + 2);
          const [before, here] = [s === 0 ? '\0' : this.text[s - 1], s < this.text.length ? this.text[s] : '\0'];
          if (this.set(before, p + 2, end - 1) || !this.set(here, p + 2, end - 1)) return -1;
          p = end;
          continue;
        }
        const end = this.classEnd(p);
        const fits = s < this.text.length && this.single(this.text[s], p);
        const how = this.pattern[end];
        if (how === '?') {
          if (fits) { const rest = this.match(s + 1, end + 1); if (rest >= 0) return rest; }
          p = end + 1;
          continue;
        }
        if (how === '*' || how === '+') {
          let count = 0;
          while (s + count < this.text.length && this.single(this.text[s + count], p)) { count++; this.tick(); }
          for (const least = how === '+' ? 1 : 0; count >= least; count--) {
            const rest = this.match(s + count, end + 1);
            if (rest >= 0) return rest;
          }
          return -1;
        }
        if (how === '-') {
          for (;;) {
            const rest = this.match(s, end + 1);
            if (rest >= 0) return rest;
            if (s < this.text.length && this.single(this.text[s], p)) { s++; this.tick(); } else return -1;
          }
        }
        if (!fits) return -1;
        s++; p = end;
      }
    } finally {
      this.depth--;
    }
  }
  values(s, end, whole) {
    if (!this.captures.length) return whole ? [this.text.slice(s, end)] : [];
    return this.captures.map((capture) => {
      if (capture.length === -1) throw new RuleError('the pattern has ( without )');
      return capture.length === -2 ? capture.start + 1 : this.text.substr(capture.start, capture.length);
    });
  }
  // The first match from "from" on: [start, end] or null.
  find(from) {
    const anchor = this.pattern[0] === '^';
    for (let s = from; s <= this.text.length; s++) {
      this.captures = [];
      const end = this.match(s, anchor ? 1 : 0);
      if (end >= 0) return [s, end];
      if (anchor) return null;
    }
    return null;
  }
}

// --- the functions a rule can use ---------------------------------------------------------

function library(run) {
  const fail = (message) => { throw new RuleError(message, run.line); };
  const str = (value, name) => { const text = textOf(value); return text === null ? fail(`${name} needs text, not ${typeName(value)}`) : text; };
  const num = (value, name, otherwise) => {
    if (value === undefined && otherwise !== undefined) return otherwise;
    const number = numberOf(value);
    return number === undefined ? fail(`${name} needs a number, not ${typeName(value)}`) : number;
  };
  const tab = (value, name) => (value instanceof Table ? value : fail(`${name} needs a table, not ${typeName(value)}`));
  const made = (text) => (text.length > MAX_TEXT ? fail('the text gets too long') : text);
  const from = (at, length) => (at > 0 ? at : at === 0 ? 1 : Math.max(1, length + at + 1));
  const pattern = (text, pat) => new Pattern(text, pat, run.tick);
  const pack = (members) => { const table = new Table(); for (const [name, value] of Object.entries(members)) table.set(name, value); return table; };

  function find(name, [value, pat, start, plain], whole) {
    const text = str(value, name);
    const wanted = str(pat, name);
    const at = from(Math.floor(num(start, name, 1)), text.length) - 1;
    if (at > text.length) return [undefined];
    if (whole && (truthy(plain) || !SPECIAL.test(wanted))) {
      const found = text.indexOf(wanted, at);
      return found < 0 ? [undefined] : [found + 1, found + wanted.length];
    }
    const match = pattern(text, wanted);
    const found = match.find(at);
    if (!found) return [undefined];
    return whole ? [found[0] + 1, found[1], ...match.values(found[0], found[1], false)] : match.values(found[0], found[1], true);
  }
  function gsub([value, pat, to, most]) {
    const text = str(value, 'gsub');
    const wanted = str(pat, 'gsub');
    const limit = num(most, 'gsub', Infinity);
    const match = pattern(text, wanted);
    const out = [];
    let [at, count] = [0, 0];
    while (count < limit) {
      const found = match.find(at);
      if (!found) break;
      const [start, end] = found;
      const all = text.slice(start, end);
      const values = match.values(start, end, true);
      let put;
      if (to instanceof Table) put = to.get(values[0]);
      else if (typeof to === 'function') [put] = to(values);
      else {
        put = str(to, 'gsub').replace(/%(.?)/g, (_, c) => {
          if (c === '0') return all;
          if (!/[1-9]/.test(c)) return c;
          if (values[c - 1] === undefined) fail('gsub uses a capture the pattern does not have');
          return textOf(values[c - 1]);
        });
      }
      if (put !== undefined && put !== false && textOf(put) === null) fail(`gsub can't put ${typeName(put)} into text`);
      out.push(text.slice(at, start), truthy(put) ? textOf(put) : all);
      count++;
      at = end;
      if (end === start) {
        if (start >= text.length) break;
        out.push(text[start]);
        at = start + 1;
      }
      if (wanted[0] === '^') break;
    }
    out.push(text.slice(at));
    return [made(out.join('')), count];
  }
  function format([pat, ...values]) {
    let next = 0;
    return [made(str(pat, 'format').replace(/%([-+ #0]*)(\d{0,2})(?:\.(\d{0,2}))?(.)/g, (all, flags, width, digits, kind) => {
      if (kind === '%') return '%';
      const value = values[next++];
      let out;
      if (kind === 's') { out = shown(value); if (digits !== undefined) out = out.slice(0, Number(digits)); }
      else if (kind === 'q') out = quoted(str(value, 'format'));
      else if (kind === 'c') out = String.fromCharCode(num(value, 'format'));
      else if (kind === 'd' || kind === 'i' || kind === 'u') out = String(Math.trunc(num(value, 'format')));
      else if (kind === 'x') out = Math.trunc(num(value, 'format')).toString(16);
      else if (kind === 'X') out = Math.trunc(num(value, 'format')).toString(16).toUpperCase();
      else if (kind === 'f') out = num(value, 'format').toFixed(digits === undefined ? 6 : Number(digits));
      else if (kind === 'g') out = String(Number(num(value, 'format').toPrecision(Math.max(1, digits === undefined ? 6 : Number(digits)))));
      else fail(`format does not know %${kind}`);
      if (flags.includes('+') && /[dif]/.test(kind) && !out.startsWith('-')) out = `+${out}`;
      if (flags.includes('-')) return out.padEnd(Number(width) || 0);
      return flags.includes('0') && /[dixXf]/.test(kind) ? out.replace(/^([+-]?)(.*)$/, (_, sign, rest) => sign + rest.padStart((Number(width) || 0) - sign.length, '0')) : out.padStart(Number(width) || 0);
    }))];
  }

  const string = pack({
    len: ([s]) => [str(s, 'len').length],
    lower: ([s]) => [str(s, 'lower').toLowerCase()],
    upper: ([s]) => [str(s, 'upper').toUpperCase()],
    reverse: ([s]) => [[...str(s, 'reverse')].reverse().join('')],
    sub: ([s, a, b]) => {
      const text = str(s, 'sub');
      const end = Math.floor(num(b, 'sub', -1));
      return [text.slice(from(Math.floor(num(a, 'sub', 1)), text.length) - 1, Math.max(0, end < 0 ? text.length + end + 1 : end))];
    },
    rep: ([s, n, between]) => {
      const text = str(s, 'rep');
      const gap = between === undefined ? '' : str(between, 'rep');
      const count = Math.max(0, Math.floor(num(n, 'rep')));
      if ((text.length + gap.length) * count > MAX_TEXT) fail('the text gets too long');
      return [Array(count).fill(text).join(gap)];
    },
    byte: ([s, a, b]) => {
      const text = str(s, 'byte');
      const first = from(Math.floor(num(a, 'byte', 1)), text.length);
      return [...text.slice(first - 1, Math.floor(num(b, 'byte', first)))].slice(0, 200).map((ch) => ch.charCodeAt(0));
    },
    char: (codes) => [String.fromCharCode(...codes.map((code) => num(code, 'char')))],
    find: (args) => find('find', args, true),
    match: (args) => find('match', args, false),
    gmatch: ([value, pat]) => {
      const match = pattern(str(value, 'gmatch'), str(pat, 'gmatch'));
      let at = 0;
      return [() => {
        const found = at <= match.text.length ? match.find(at) : null;
        if (!found) return [undefined];
        at = found[1] === found[0] ? found[1] + 1 : found[1];
        return match.values(found[0], found[1], true);
      }];
    },
    gsub,
    format,
    split: ([s, by]) => [Table.of(str(s, 'split').split(by === undefined ? ',' : str(by, 'split')))],
  });
  const sorted = (list, before) => list.sort((a, b) => {
    run.tick();
    const less = (x, y) => (before ? truthy(before([x, y])[0]) : run.less(x, y));
    return less(a, b) ? -1 : less(b, a) ? 1 : 0;
  });
  const table = pack({
    concat: ([t, by, a, b]) => {
      const list = tab(t, 'concat');
      const out = [];
      for (let i = num(a, 'concat', 1), end = num(b, 'concat', list.n); i <= end; i++) { run.tick(); out.push(str(list.get(i), 'concat')); }
      return [made(out.join(by === undefined ? '' : str(by, 'concat')))];
    },
    insert: (args) => {
      const list = tab(args[0], 'insert');
      if (args.length < 3) { list.set(list.n + 1, args[1]); return []; }
      const at = num(args[1], 'insert');
      for (let i = list.n; i >= at; i--) { run.tick(); list.set(i + 1, list.get(i)); }
      list.set(at, args[2]);
      return [];
    },
    remove: ([t, at]) => {
      const list = tab(t, 'remove');
      const [start, end] = [num(at, 'remove', list.n), list.n];
      const gone = list.get(start);
      if (start < 1 || start > end) return [gone];
      for (let i = start; i < end; i++) { run.tick(); list.set(i, list.get(i + 1)); }
      list.set(end, undefined);
      return [gone];
    },
    find: ([t, value]) => { const at = tab(t, 'find').list().findIndex((item) => equal(item, value)); return [at < 0 ? undefined : at + 1]; },
    sort: ([t, before]) => { const list = tab(t, 'sort'); sorted(list.list(), before).forEach((value, i) => list.set(i + 1, value)); return []; },
    unpack: ([t]) => tab(t, 'unpack').list(),
  });
  const maths = {
    pi: Math.PI, huge: Infinity,
    max: (list) => [Math.max(...list.map((value) => num(value, 'max')))], min: (list) => [Math.min(...list.map((value) => num(value, 'min')))],
    clamp: ([x, low, high]) => [Math.min(Math.max(num(x, 'clamp'), num(low, 'clamp')), num(high, 'clamp'))],
    round: ([x]) => { const value = num(x, 'round'); return [Math.sign(value) * Math.round(Math.abs(value))]; },
    fmod: ([a, b]) => [num(a, 'fmod') % num(b, 'fmod')],
  };
  for (const name of ['floor', 'ceil', 'abs', 'sqrt', 'sin', 'cos', 'tan', 'exp', 'log']) maths[name] = ([x]) => [Math[name](num(x, name))];

  const makers = {};
  for (const type of Object.keys(DATA)) makers[type] = { new: (args) => [data(type, DATA[type].map((_, i) => num(args[i], type, 0)))] };
  makers.Color3.fromRGB = (args) => [data('Color3', [0, 1, 2].map((i) => num(args[i], 'Color3', 0) / 255))];
  makers.UDim2.fromScale = ([x, y]) => [data('UDim2', [num(x, 'UDim2', 0), 0, num(y, 'UDim2', 0), 0])];
  makers.UDim2.fromOffset = ([x, y]) => [data('UDim2', [0, num(x, 'UDim2', 0), 0, num(y, 'UDim2', 0)])];

  const each = (t) => { const entries = [...t.map.entries()]; let i = 0; return () => { const entry = entries[i++]; return entry ? [entry[0], entry[1]] : [undefined]; }; };
  const host = (name) => ([input]) => {
    if (!run.host) return fail(`${name} only works inside the function`);
    if (input !== run.input) return fail(`${name} wants the function's own Input`);
    return [run.host[name] ? run.host[name]() : undefined];
  };
  const globals = {
    string, table, math: pack(maths),
    tostring: ([value]) => [shown(value)],
    tonumber: ([value, base]) => {
      if (base === undefined) return [numberOf(value instanceof ClassName ? value.name : value)];
      const out = parseInt(str(value, 'tonumber'), num(base, 'tonumber'));
      return [Number.isNaN(out) ? undefined : out];
    },
    type: ([value]) => [typeName(value)],
    typeof: ([value]) => [value instanceof Data ? value.type : typeName(value)],
    pairs: ([t]) => [each(tab(t, 'pairs'))],
    ipairs: ([t]) => { const list = tab(t, 'ipairs'); let i = 0; return [() => { i++; const value = list.get(i); return value === undefined ? [undefined] : [i, value]; }]; },
    unpack: ([t]) => tab(t, 'unpack').list(),
    select: ([n, ...rest]) => (n === '#' ? [rest.length] : rest.slice(num(n, 'select') - 1)),
    print: (values) => { if (run.host && run.host.print) run.host.print(values.map(shown).join(' ').slice(0, 500)); return []; },
    error: ([message]) => fail(shown(message)),
    assert: (values) => (truthy(values[0]) ? values : fail(values[1] === undefined ? 'assertion failed' : shown(values[1]))),
    classOf: host('classOf'), valueOf: host('valueOf'), setTo: host('setTo'), objectOf: host('objectOf'),
  };
  for (const [type, members] of Object.entries(makers)) globals[type] = pack(members);
  return { globals, string };
}

// Text as Lua writes it.
const quoted = (text) => `"${text.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t').replace(/\0/g, '\\0')}"`;
function literal(text) {
  if (!text.includes('\n') || text.includes('\r')) return quoted(text);
  let level = '';
  while (text.includes(`]${level}]`) || text.endsWith(`]${level}`)) level += '=';
  return `[${level}[\n${text}]${level}]`;
}

// --- from text to closures ------------------------------------------------------------------

const ESCAPES = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v' };
function unquote(raw) {
  const long = /^\[(=*)\[(?:\r\n|\n)?/.exec(raw);
  if (long) return raw.slice(long[0].length, raw.length - long[1].length - 2);
  return raw.slice(1, -1).replace(/\\(?:(\d{1,3})|x([0-9a-fA-F]{2})|u\{([0-9a-fA-F]+)\}|z\s*|(\r\n|[\s\S]))/g, (all, dec, hex, point, other) => {
    if (dec) return String.fromCharCode(Number(dec) & 255);
    if (hex) return String.fromCharCode(parseInt(hex, 16));
    if (point) return String.fromCodePoint(Math.min(0x10ffff, parseInt(point, 16)));
    return other === undefined ? '' : ESCAPES[other] || (other === '\r\n' ? '\n' : other);
  });
}

// Binary operators: [left priority, right priority].
const BINARY = {
  or: [1, 1], and: [2, 2], '<': [3, 3], '>': [3, 3], '<=': [3, 3], '>=': [3, 3], '~=': [3, 3], '==': [3, 3],
  '..': [5, 4], '+': [6, 6], '-': [6, 6], '*': [7, 7], '/': [7, 7], '//': [7, 7], '%': [7, 7], '^': [10, 9],
};
const UNARY = 8;
const COMPOUND = new Set(['+=', '-=', '*=', '/=', '//=', '%=', '^=', '..=']);
const BREAK = { stop: true };
const CONTINUE = { next: true };

class Scope {
  constructor(up) { this.up = up; this.vars = new Map(); }
  owner(name) { for (let scope = this; scope; scope = scope.up) if (scope.vars.has(name)) return scope; return null; }
}

class Parser {
  constructor(code, run) {
    this.code = code;
    this.run = run;
    this.i = 0;
    this.tokens = luaulower.tokenize(code);
    // != is what many write for ~=.
    for (let i = 0; i + 1 < this.tokens.length; i++) {
      const [a, b] = [this.tokens[i], this.tokens[i + 1]];
      if (a.value === '!' && b.value === '=' && a.end === b.start) this.tokens.splice(i, 2, { type: 'symbol', value: '~=', start: a.start, end: b.end });
    }
    this.main = null;
    this.named = [];
    this.names = [new Set()]; // the locals each open block has
  }

  get t() { return this.tokens[this.i]; }
  line(token = this.t) {
    const end = Math.min(token.start, this.code.trimEnd().length);
    let line = 1;
    for (let at = this.code.indexOf('\n'); at >= 0 && at < end; at = this.code.indexOf('\n', at + 1)) line++;
    return line;
  }
  fail(message, token) { throw new RuleError(message, this.line(token)); }
  word(token = this.t) { return token.type === 'eof' ? 'the end' : `“${this.code.slice(token.start, Math.min(token.end, token.start + 30))}”`; }
  is(value) { return (this.t.type === 'symbol' || this.t.type === 'keyword') && this.t.value === value; }
  take(value) { if (!this.is(value)) return false; this.i++; return true; }
  need(value, why) { if (!this.take(value)) this.fail(`“${value}” is missing${why ? ` ${why}` : ''} before ${this.word()}`); }
  name() { if (this.t.type !== 'name') this.fail(`a name is missing before ${this.word()}`); return this.tokens[this.i++].value; }
  known(name) { return this.names.some((set) => set.has(name)); }
  declare(name) { this.names[this.names.length - 1].add(name); }

  // keep: the caller drops the block's own names (repeat ... until sees them).
  block(ends, names = [], keep = false) {
    const list = [];
    const from = this.t;
    this.names.push(new Set(names));
    if (this.names.length > MAX_DEPTH) this.fail('the blocks are nested too deep');
    while (!ends.some((end) => this.is(end))) {
      if (this.t.type === 'eof') this.fail(`“${ends[0]}” is missing`, this.tokens[Math.max(0, this.i - 1)] || from);
      const last = this.is('return');
      const statement = this.statement();
      if (statement) list.push(statement);
      if (last) {
        this.take(';');
        if (this.t.type !== 'eof' && !ends.some((end) => this.is(end))) this.fail(`nothing can come after return: ${this.word()}`);
      }
    }
    if (!keep) this.names.pop();
    return (scope) => {
      for (const statement of list) { const signal = statement(scope); if (signal) return signal; }
      return null;
    };
  }

  // A statement that says which line it is on, for errors.
  statement(top = false) {
    while (this.take(';')) { /* nothing */ }
    if (top && this.t.type === 'eof') return null;
    if (this.is('end') || this.is('until') || this.is('else') || this.is('elseif')) { if (top) this.fail(`one ${this.word()} too many`); return null; }
    const line = this.line();
    const run = this.make(top);
    if (!run) return null;
    return (scope) => { this.run.line = line; this.run.tick(); return run(scope); };
  }

  make(top) {
    if (this.take('local')) return this.local();
    if (this.is('if')) return this.branch();
    if (this.take('while')) {
      const test = this.expression();
      this.need('do');
      const body = this.block(['end']);
      this.i++;
      return (scope) => { while (truthy(test(scope))) { this.run.tick(); const signal = body(new Scope(scope)); if (signal === BREAK) break; if (signal && signal !== CONTINUE) return signal; } return null; };
    }
    if (this.take('repeat')) {
      const body = this.block(['until'], [], true);
      this.i++;
      const test = this.expression();
      this.names.pop();
      return (scope) => { for (;;) { this.run.tick(); const inner = new Scope(scope); const signal = body(inner); if (signal === BREAK) break; if (signal && signal !== CONTINUE) return signal; if (truthy(test(inner))) break; } return null; };
    }
    if (this.take('for')) return this.loop();
    if (this.take('do')) { const body = this.block(['end']); this.i++; return (scope) => body(new Scope(scope)); }
    if (this.take('break')) return () => BREAK;
    if (this.t.type === 'name' && this.t.value === 'continue' && this.tokens[this.i + 1].type !== 'symbol') { this.i++; return () => CONTINUE; }
    if (this.is('function')) return this.functionStatement(top);
    if (this.take('return')) {
      if (top) {
        // "return function(Input)", as a module would have it.
        if (!this.is('function')) this.fail('only the function can return something');
        return this.functionStatement(true);
      }
      const values = this.is('end') || this.is('else') || this.is('elseif') || this.is('until') || this.is(';') || this.t.type === 'eof' ? () => [] : this.list();
      return (scope) => ({ values: values(scope) });
    }
    return this.assignment(top);
  }

  local() {
    if (this.take('function')) {
      const name = this.name();
      this.declare(name);
      const body = this.functionBody(name);
      return (scope) => { scope.vars.set(name, undefined); scope.vars.set(name, body(scope)); return null; };
    }
    const names = [];
    do names.push(this.name()); while (this.take(','));
    const values = this.take('=') ? this.list() : () => [];
    for (const name of names) this.declare(name);
    return (scope) => { const list = values(scope); names.forEach((name, i) => scope.vars.set(name, list[i])); return null; };
  }

  branch() {
    const parts = [];
    let otherwise = null;
    this.i++;
    for (;;) {
      const test = this.expression();
      if (this.is('=')) this.fail('comparing needs ==');
      this.need('then');
      parts.push([test, this.block(['end', 'elseif', 'else'])]);
      if (this.take('elseif')) continue;
      if (this.take('else')) otherwise = this.block(['end']);
      this.need('end');
      break;
    }
    return (scope) => {
      for (const [test, body] of parts) if (truthy(test(scope))) return body(new Scope(scope));
      return otherwise ? otherwise(new Scope(scope)) : null;
    };
  }

  loop() {
    const names = [this.name()];
    if (this.take('=')) {
      const from = this.expression();
      this.need(',');
      const to = this.expression();
      const by = this.take(',') ? this.expression() : () => 1;
      this.need('do');
      const body = this.block(['end'], names);
      this.i++;
      return (scope) => {
        const [start, end, step] = [from(scope), to(scope), by(scope)].map(numberOf);
        if (start === undefined || end === undefined || !step) throw new RuleError('for needs numbers', this.run.line);
        for (let at = start; step > 0 ? at <= end : at >= end; at += step) {
          this.run.tick();
          const inner = new Scope(scope);
          inner.vars.set(names[0], at);
          const signal = body(inner);
          if (signal === BREAK) break;
          if (signal && signal !== CONTINUE) return signal;
        }
        return null;
      };
    }
    while (this.take(',')) names.push(this.name());
    this.need('in');
    const values = this.list();
    this.need('do');
    const body = this.block(['end'], names);
    this.i++;
    return (scope) => {
      let [next, state, at] = values(scope);
      if (next instanceof Table) [next] = this.run.globals.pairs([next]);
      if (typeof next !== 'function') throw new RuleError(`for … in can't go through ${typeName(next)}`, this.run.line);
      for (;;) {
        this.run.tick();
        const list = next([state, at]);
        if (list[0] === undefined) return null;
        [at] = list;
        const inner = new Scope(scope);
        names.forEach((name, i) => inner.vars.set(name, list[i]));
        const signal = body(inner);
        if (signal === BREAK) return null;
        if (signal && signal !== CONTINUE) return signal;
      }
    };
  }

  functionStatement(top) {
    const at = this.t;
    this.i++;
    if (this.is('(')) {
      if (!top) this.fail('only the rule\'s own function has no name', at);
      if (this.main) this.fail('a rule has one function without a name', at);
      this.main = this.functionBody('the function');
      return null;
    }
    const name = this.name();
    if (!top) this.fail('write “local function” here', at);
    this.declare(name);
    const body = this.functionBody(name);
    this.named.push(name);
    return (scope) => { scope.vars.set(name, body(scope)); return null; };
  }

  // From the ( on; a closure: scope -> function.
  functionBody(name) {
    this.need('(');
    const names = [];
    let rest = false;
    if (!this.is(')')) do { if (this.take('...')) { rest = true; break; } names.push(this.name()); } while (this.take(','));
    this.need(')');
    const body = this.block(['end'], names);
    this.need('end');
    const { run } = this;
    return (scope) => (args) => {
      if (++run.depth > MAX_DEPTH) { run.depth = 0; throw new RuleError(`${name} calls itself too often`, run.line); }
      run.tick();
      const inner = new Scope(scope);
      names.forEach((param, i) => inner.vars.set(param, args[i]));
      if (rest) inner.vars.set('...', args.slice(names.length));
      const signal = body(inner);
      run.depth--;
      return signal && signal.values ? signal.values : [];
    };
  }

  assignment(top) {
    const first = this.t;
    const target = this.suffixed();
    if (this.is('=') || this.is(',')) {
      const targets = [target];
      while (this.take(',')) targets.push(this.suffixed());
      this.need('=');
      const setting = top && targets.length === 1 && target.name && !this.known(target.name) ? target.name : null;
      if (setting && !this.run.settings) this.fail(`unknown name ${setting}`, first);
      for (const one of targets) {
        if (!one.set) this.fail(`${this.word(first)} can't be set`, first);
        if (one.name && !this.known(one.name) && !setting) this.fail(`write “local ${one.name}” first`, first);
      }
      const values = this.list();
      if (setting) {
        const line = this.line(first);
        return (scope) => {
          if (this.run.settings.has(setting)) throw new RuleError(`${setting} is there twice`, line);
          this.run.settings.set(setting, values(scope)[0]);
          this.run.lines.set(setting, line);
          return null;
        };
      }
      return (scope) => { const list = values(scope); targets.forEach((one, i) => one.set(scope, list[i])); return null; };
    }
    if (this.t.type === 'symbol' && COMPOUND.has(this.t.value)) {
      const op = this.t.value.slice(0, -1);
      if (!target.set || (target.name && !this.known(target.name))) this.fail(`${this.word(first)} can't be set`, first);
      this.i++;
      const value = this.expression();
      return (scope) => { target.set(scope, this.run.binary(op, target.one(scope), value(scope))); return null; };
    }
    if (!target.call) this.fail(`${this.word(first)} does nothing by itself`, first);
    return (scope) => { target.many(scope); return null; };
  }

  // Comma separated expressions -> scope -> [values]; a call at the end gives all it returns.
  list() {
    const parts = [];
    do parts.push(this.node(0)); while (this.take(','));
    const last = parts.pop();
    return (scope) => { const out = parts.map((part) => part.one(scope)); if (last.many) out.push(...last.many(scope)); else out.push(last.one(scope)); return out; };
  }
  expression() { return this.node(0).one; }

  // A node: { one(scope), many(scope)?, set(scope, value)?, call?, name? }.
  node(limit) {
    const { run } = this;
    if (++this.nesting > MAX_DEPTH) this.fail('this is nested too deep');
    let left;
    const line = this.line();
    if (this.take('not')) { const { one } = this.node(UNARY); left = { one: (scope) => !truthy(one(scope)) }; }
    else if (this.take('-')) { const { one } = this.node(UNARY); left = { one: (scope) => { const value = numberOf(one(scope)); if (value === undefined) throw new RuleError('- needs a number', line); return -value; } }; }
    else if (this.take('#')) {
      const { one } = this.node(UNARY);
      left = { one: (scope) => { const value = one(scope); if (value instanceof Table) return value.n; const text = typeof value === 'number' ? null : textOf(value); if (text === null) throw new RuleError(`# needs text or a table, not ${typeName(value)}`, line); return text.length; } };
    } else left = this.simple();
    for (;;) {
      const op = this.t.type === 'symbol' || this.t.type === 'keyword' ? this.t.value : '';
      const priority = Object.prototype.hasOwnProperty.call(BINARY, op) ? BINARY[op] : null;
      if (!priority || priority[0] <= limit) break;
      const at = this.line();
      this.i++;
      const [a, b] = [left.one, this.node(priority[1]).one];
      if (op === 'and') left = { one: (scope) => { const value = a(scope); return truthy(value) ? b(scope) : value; } };
      else if (op === 'or') left = { one: (scope) => { const value = a(scope); return truthy(value) ? value : b(scope); } };
      else left = { one: (scope) => { const [x, y] = [a(scope), b(scope)]; run.line = at; return run.binary(op, x, y); } };
    }
    this.nesting--;
    return left;
  }

  simple() {
    const token = this.t;
    if (token.type === 'number') {
      this.i++;
      const text = this.code.slice(token.start, token.end).replace(/_/g, '');
      const value = /^0[bB]/.test(text) ? parseInt(text.slice(2), 2) : Number(text);
      if (Number.isNaN(value)) this.fail(`${this.word(token)} is no number`, token);
      return { one: () => value };
    }
    if (token.type === 'string') {
      const raw = this.code.slice(token.start, token.end);
      if (!token.long && (raw.length < 2 || raw[raw.length - 1] !== raw[0])) this.fail('the text is not closed', token);
      if (token.long && !/\]=*\]$/.test(raw)) this.fail('the long text is not closed', token);
      // "text":upper() is no Lua, but ("text"):upper() is.
      this.i++;
      const value = unquote(raw);
      return { one: () => value };
    }
    if (token.type === 'interp') this.fail('join texts with .. here', token);
    if (this.take('nil')) return { one: () => undefined };
    if (this.take('true')) return { one: () => true };
    if (this.take('false')) return { one: () => false };
    if (this.take('function')) { const body = this.functionBody('a function'); return { one: body }; }
    if (this.take('...')) return { one: (scope) => this.rest(scope)[0], many: (scope) => this.rest(scope) };
    if (this.is('{')) return { one: this.constructorTable() };
    return this.suffixed();
  }
  rest(scope) { const owner = scope.owner('...'); return owner ? owner.vars.get('...') : []; }

  constructorTable() {
    const open = this.t;
    this.i++;
    const items = [];
    while (!this.is('}')) {
      if (this.t.type === 'eof') this.fail('the { is not closed', open);
      if (this.take('[')) { const key = this.expression(); this.need(']'); this.need('='); items.push([key, this.expression()]); }
      else if (this.t.type === 'name' && this.tokens[this.i + 1].type === 'symbol' && this.tokens[this.i + 1].value === '=') { const key = this.name(); this.i++; items.push([() => key, this.expression()]); }
      else items.push([null, this.node(0)]);
      if (this.t.type !== 'eof' && !this.take(',') && !this.take(';') && !this.is('}')) this.fail(`a comma is missing before ${this.word()}`);
    }
    this.i++;
    return (scope) => {
      const table = new Table();
      items.forEach(([key, value], i) => {
        this.run.tick();
        if (key) table.set(key(scope), value(scope));
        else if (value.many && i === items.length - 1) for (const one of value.many(scope)) table.set(table.n + 1, one);
        else table.set(table.n + 1, value.one(scope));
      });
      return table;
    };
  }

  suffixed() {
    const { run } = this;
    const token = this.t;
    let node;
    if (this.take('(')) {
      const { one } = this.node(0);
      if (this.is('=')) this.fail('comparing needs ==');
      this.need(')');
      node = { one };
    } else if (token.type === 'name') {
      const name = this.name();
      const local = this.known(name);
      if (!local && !(name in run.globals) && name !== 'Enum' && !(this.is('=') || this.is(',')) && !this.named.includes(name)) this.fail(`there is no “${name}” here`, token);
      node = {
        name,
        one: (scope) => { const owner = scope.owner(name); return owner ? owner.vars.get(name) : name === 'Enum' ? run.enums : run.globals[name]; },
        set: (scope, value) => { const owner = scope.owner(name); if (owner) owner.vars.set(name, value); else throw new RuleError(`there is no “${name}” here`, run.line); },
      };
    } else this.fail(/[\u2018-\u201f]/.test(this.code[token.start]) ? 'use straight quotes: "' : `something is missing before ${this.word()}`);
    for (;;) {
      const line = this.line();
      const { one } = node;
      if (this.take('.')) {
        const key = this.name();
        node = { one: (scope) => run.index(one(scope), key, line), set: (scope, value) => run.put(one(scope), key, value, line) };
      } else if (this.take('[')) {
        const key = this.expression();
        this.need(']');
        node = { one: (scope) => run.index(one(scope), key(scope), line), set: (scope, value) => run.put(one(scope), key(scope), value, line) };
      } else if (this.take(':')) {
        const key = this.name();
        const args = this.args();
        if (!args) this.fail(`( is missing after :${key}`);
        node = this.callNode((scope) => { const object = one(scope); return [run.index(object, key, line), object]; }, args, key, line);
      } else {
        const args = this.args();
        if (!args) return node;
        node = this.callNode((scope) => [one(scope)], args, node.name || 'this', line);
      }
    }
  }
  args() {
    if (this.take('(')) {
      if (this.take(')')) return () => [];
      const values = this.list();
      this.need(')');
      return values;
    }
    if (this.t.type === 'string' || this.is('{')) { const { one } = this.simple(); return (scope) => [one(scope)]; }
    return null;
  }
  callNode(target, args, name, line) {
    const many = (scope) => {
      const [fn, ...self] = target(scope);
      const values = [...self, ...args(scope)];
      this.run.line = line;
      this.run.tick();
      if (typeof fn !== 'function') throw new RuleError(`${name} is no function`, line);
      const out = fn(values);
      this.run.line = line;
      return out;
    };
    return { one: (scope) => many(scope)[0], many, call: true };
  }
}
Parser.prototype.nesting = 0;

// --- running -------------------------------------------------------------------------------

class Run {
  constructor() {
    Object.assign(this, { line: 0, steps: 0, depth: 0, host: null, input: undefined, settings: new Map(), lines: new Map(), deadline: 0 });
    this.tick = () => {
      if (++this.steps > CALL_STEPS) throw new RuleError('this never seems to end, so it was stopped', this.line);
      if (this.deadline && (this.steps & 1023) === 0 && Date.now() > this.deadline) throw new RuleError('the rule takes too long for this game', this.line);
    };
    const { globals, string } = library(this);
    this.globals = Object.assign(Object.create(null), globals);
    this.string = string;
    this.enums = { enums: true };
  }

  index(object, key, line) {
    this.line = line;
    if (object instanceof Table) return object.get(key);
    if (object === this.enums) return { enumName: String(key) };
    if (object && object.enumName) return new Data('EnumItem', [object.enumName, String(key)]);
    if (object instanceof Data) {
      if (object.type === 'EnumItem') {
        if (key === 'Name') return object.parts[1];
      } else {
        const at = object.names.indexOf(key);
        if (at >= 0) return object.parts[at];
      }
      throw new RuleError(`${object.type} has no ${shown(key)}`, line);
    }
    if (textOf(object) !== null && typeof object !== 'number') {
      const member = this.string.get(key);
      if (member !== undefined) return member;
      throw new RuleError(`text has no ${shown(key)}`, line);
    }
    throw new RuleError(`${object === undefined ? 'nil' : typeName(object)} has no ${shown(key)}`, line);
  }
  put(object, key, value, line) {
    if (!(object instanceof Table)) throw new RuleError(`${typeName(object)} can't hold ${shown(key)}`, line);
    object.set(key, value);
  }

  less(a, b) {
    if (typeof a === 'number' && typeof b === 'number') return a < b;
    const [x, y] = [textOf(a), textOf(b)];
    if (x === null || y === null || typeof a === 'number' || typeof b === 'number') throw new RuleError(`${typeName(a)} and ${typeName(b)} can't be compared`, this.line);
    return x < y;
  }
  binary(op, a, b) {
    switch (op) {
      case '==': return equal(a, b);
      case '~=': return !equal(a, b);
      case '<': return this.less(a, b);
      case '>': return this.less(b, a);
      case '<=': return !this.less(b, a);
      case '>=': return !this.less(a, b);
      case '..': {
        const [x, y] = [textOf(a), textOf(b)];
        if (x === null || y === null) throw new RuleError(`${typeName(x === null ? a : b)} can't be joined to text; use tostring()`, this.line);
        if (x.length + y.length > MAX_TEXT) throw new RuleError('the text gets too long', this.line);
        return x + y;
      }
      default: {
        const [x, y] = [numberOf(a), numberOf(b)];
        if (x === undefined || y === undefined) throw new RuleError(`${op} needs numbers, not ${typeName(x === undefined ? a : b)}`, this.line);
        if (op === '+') return x + y;
        if (op === '-') return x - y;
        if (op === '*') return x * y;
        if (op === '/') return x / y;
        if (op === '//') return Math.floor(x / y);
        if (op === '%') return y === Infinity ? x : x - Math.floor(x / y) * y;
        return x ** y;
      }
    }
  }
}

// What a stack that is too deep or a mistake in here says to the rule's writer.
function told(error, line) {
  if (error instanceof RuleError) return error.line || !line ? error : new RuleError(error.plain, line);
  if (error instanceof RangeError) return new RuleError('this is nested too deep', line);
  return error;
}

function compile(code) {
  const run = new Run();
  const parser = new Parser(code, run);
  const scope = new Scope(null);
  try {
    const statements = [];
    while (parser.t.type !== 'eof') { const statement = parser.statement(true); if (statement) statements.push(statement); }
    for (const statement of statements) statement(scope);
  } catch (error) {
    throw told(error, run.line);
  }
  let main = parser.main ? parser.main(scope) : null;
  if (!main && parser.named.length === 1) main = scope.vars.get(parser.named[0]);
  if (!main) throw new RuleError('the rule needs its function: function (Input) … end');
  return {
    settings: run.settings,
    line: run.lines,
    // ms: how long all its answers together may still take.
    limit(ms) { run.deadline = Date.now() + ms; },
    // (setTo asks for the changes inside a value, which calls this again.)
    call(args, host = {}) {
      const { steps, depth, host: outer, input, line } = run;
      Object.assign(run, { steps: 0, depth: 0, host, input: args[0], line: 0 });
      try {
        return main(args)[0];
      } catch (error) {
        throw told(error, run.line);
      } finally {
        Object.assign(run, { steps, depth, host: outer, input, line });
      }
    },
  };
}

function evaluate(text) {
  const run = new Run();
  run.settings = null;
  const parser = new Parser(text, run);
  try {
    const value = parser.expression();
    if (parser.t.type !== 'eof') parser.fail(`${parser.word()} is too much`);
    return value(new Scope(null));
  } catch (error) {
    throw told(error, run.line);
  }
}

module.exports = { compile, evaluate, literal, RuleError, Table, Data, ClassName, data, DATA, textOf, typeName, equal };
