'use strict';

// Properties in a place file (.rbxlx, read as latin-1): finding one in an
// object's <Properties>, reading its value and setting it. For the host's
// converter rules (lib/converterrules.js, lib/rulecode.js).

const rulescript = require('./rulescript');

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

// What a rule sees of a property: a boolean, a number, text, a Vector3 and so
// on, an Enum item; undefined for what it can't read.
const inner = (found) => found[0].replace(/^<[^>]*>|<\/\w+>$/g, '');
const plainText = (xml) => fromBytes(/^\s*<!\[CDATA\[/.test(xml) ? xml.replace(/^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/, '$1') : unescapeXml(xml));
function readValue(found, className, name, api) {
  const text = /\/>$/.test(found[0]) ? '' : inner(found);
  const part = (tag) => Number((new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(text) || [])[1] || 0);
  const parts = (type, tags) => rulescript.data(type, tags.map(part));
  switch (found[1]) {
    case 'bool': return text.trim() === 'true';
    case 'int': case 'int64': case 'float': case 'double': return Number(text);
    case 'token': {
      const member = api && api.member(className, name);
      const items = member && api.enum(member.type);
      const item = items && [...items].find(([, value]) => value === Number(text));
      return item ? new rulescript.Data('EnumItem', [member.type, item[0]]) : Number(text);
    }
    case 'string': case 'ProtectedString': case 'BinaryString': return plainText(text);
    case 'Content': { const url = /<url>([\s\S]*)<\/url>/.exec(text); return url ? plainText(url[1]) : ''; }
    case 'Vector3': return parts('Vector3', ['X', 'Y', 'Z']);
    case 'Vector2': return parts('Vector2', ['X', 'Y']);
    case 'UDim2': return parts('UDim2', ['XS', 'XO', 'YS', 'YO']);
    case 'UDim': return parts('UDim', ['S', 'O']);
    case 'Color3': return parts('Color3', ['R', 'G', 'B']);
    case 'Color3uint8': { const rgb8 = Number(text) >>> 0; return rulescript.data('Color3', [16, 8, 0].map((shift) => ((rgb8 >>> shift) & 255) / 255)); }
    default: return undefined;
  }
}
// The element of a property a rule names, under the name the file has for it.
function propertyOf(props, className, name, api) {
  const part = api ? api.isA(className, 'BasePart') : /Part$|^UnionOperation$/.test(className);
  return elementOf(props, name) || (part && FILE_NAMES[name] ? elementOf(props, FILE_NAMES[name][1]) : null);
}
// Could the 2017 engine set it, when the file leaves it out?
function settable(className, name, api) {
  const member = api ? api.member(className, name) : null;
  return Boolean(member) && member.kind === 'Property' && !member.tags.has('readonly') && Boolean(API_TAGS[member.type] || api.enum(member.type));
}

// --- a file's markup ---

const SOURCE = /(<ProtectedString\s+name="Source">)(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))(<\/ProtectedString>)/;
const cdata = (text) => (text.includes(']]>') ? escapeXml(text) : `<![CDATA[${text}]]>`);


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

module.exports = {
  TOKEN, PROPS, SOURCE, propsEnd, elementOf, propertyOf, readValue, setProperty, settable, plainText, inner, cdata, toBytes, fromBytes, escapeXml, unescapeXml,
};
