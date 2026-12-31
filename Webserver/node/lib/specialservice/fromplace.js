'use strict';

// The newer instances of a place or model made with a newer Studio, as 2017
// can load them: a real ProximityPrompt becomes the StringValue that
// SpecialService reads (kit.lua), with all that was set on it. 2017 would
// leave the object out.
//
//   classesIn(bytes, { api, scripts }) -> Set: the newer classes the file uses,
//                       in its scripts too, but for those the engine has
//   convert(className, open, props, api) -> { open, props, children }
//   rewrite(text, { classes, marked })   a script of it (rewrite.js)

const reference = require('./reference');
const rewriter = require('./rewrite');
const { members, TAG } = require('../specialservice');

const CLASSES = new Map(reference.classes.filter((entry) => entry.base).map((entry) => [entry.name, members(entry).filter((member) => member.kind === 'property')]));

function classesIn(bytes, { api, scripts }) {
  const classes = new Set();
  // (In pieces: one text can't hold the biggest files.)
  const SIZE = 64 * 1024 * 1024;
  for (let at = 0; at < bytes.length; at += SIZE) {
    const text = bytes.toString('latin1', Math.max(0, at - 200), at + SIZE);
    for (const [, name] of text.matchAll(/<Item\s+class="(\w+)"/g)) if (CLASSES.has(name)) classes.add(name);
    if (scripts) for (const [, script] of text.matchAll(/<ProtectedString\s+name="Source">([\s\S]*?)<\/ProtectedString>/g)) rewriter.classesIn(script.startsWith('<![CDATA[') ? script : unescape(script), classes);
  }
  if (api) for (const name of [...classes]) if (api.hasClass(name)) classes.delete(name);
  for (const name of [...classes]) if (!CLASSES.has(name)) classes.delete(name);
  return classes;
}

const unescape = (text) => text.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[\da-f]+);/gi, (all, code) => {
  const named = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[code.toLowerCase()];
  // (The file's letters are bytes here.)
  return named || Buffer.from(String.fromCodePoint(/^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1)))).toString('latin1');
});
const escape = (text) => text.replace(/[&<>"\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] || `&#${c.charCodeAt(0)};`));

// A number as Lua writes it (%.9g is enough for the 32-bit numbers of a file).
function number(text) {
  const value = String(text).trim().toLowerCase();
  if (/^[-+]?(?:inf|nan)/.test(value)) return value.startsWith('-') ? '-inf' : value.includes('nan') ? '0' : 'inf';
  const n = Number(value);
  return Number.isFinite(n) ? String(Number(n.toPrecision(9))) : '0';
}
const parts = (xml, ...names) => names.map((name) => number((new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml) || [])[1] || 0)).join(', ');
const points = (text, size) => {
  const all = text.trim().split(/\s+/).map(number);
  const out = [];
  // A ColorSequence's points have an envelope too, always 0.
  for (let i = 0; i + size - 1 < all.length; i += size) out.push(all.slice(i, i + (size === 5 ? 4 : size)).join(', '));
  return out.join(' | ');
};
function enumText(type, text, api) {
  const name = type.slice(5);
  const value = Number(text);
  if (reference.enums[name]) return reference.enums[name][value] || null;
  const items = api && api.enum(name);
  if (items) for (const [item, number_] of items) if (Number(number_) === value) return item;
  return null;
}

// One property's XML -> its text (kit.lua, kinds), or null.
function textOf(type, content, api) {
  switch (type) {
    case 'string': return unescape(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.test(content) ? '' : content).replace(/[\\;\n\r]/g, (c) => ({ '\\': '\\\\', ';': '\\s', '\n': '\\n', '\r': '\\r' }[c]));
    case 'bool': return String(content.trim() === 'true');
    case 'number': return number(content);
    case 'Vector2': return parts(content, 'X', 'Y');
    case 'Vector3': return parts(content, 'X', 'Y', 'Z');
    case 'UDim': return parts(content, 'S', 'O');
    case 'Color3': return /<R>/.test(content) ? parts(content, 'R', 'G', 'B') : [16, 8, 0].map((shift) => number(((Number(content) >>> shift) & 255) / 255)).join(', ');
    case 'NumberSequence': return points(content, 3);
    case 'ColorSequence': return points(content, 5);
    default: return type.startsWith('Enum.') ? enumText(type, content, api) : null;
  }
}

let made = 0;
function convert(className, open, props, api) {
  const texts = [`Radon:${className}`];
  let children = '';
  for (const member of CLASSES.get(className)) {
    // (A newer Studio keeps a picture as TextureContent.)
    const found = new RegExp(`<([\\w]+)\\s+name="${member.name}(?:Content)?">([\\s\\S]*?)</\\1>`).exec(props);
    if (!found) continue;
    if (found[1] === 'Content') found[2] = (/<ur[il]>([^<]*)</.exec(found[2]) || [])[1] || '';
    if (member.type === 'Instance') {
      const target = found[2].trim();
      if (target === '' || target === 'null' || target === 'nil') continue;
      made++;
      children += `<Item class="ObjectValue" referent="RADONREF${made}"><Properties><string name="Name">__${member.name}</string><Ref name="Value">${target}</Ref></Properties></Item>`;
      continue;
    }
    const text = textOf(member.type, found[2], api);
    const usual = String(member.default === undefined ? '' : member.default);
    if (text !== null && text !== usual) texts.push(`${member.name}=${text}`);
  }
  const name = /<string\s+name="Name">[^<]*<\/string>/.exec(props);
  const kept = /<BinaryString\s+name="Tags">([^<]*)<\/BinaryString>/.exec(props);
  const tags = kept ? Buffer.from(kept[1], 'base64').toString('latin1').split('\0').filter((tag) => tag && tag !== TAG) : [];
  return {
    open: open.replace(`class="${className}"`, 'class="StringValue"'),
    props: `${name ? name[0] : `<string name="Name">${className}</string>`}<BinaryString name="Tags">${Buffer.from([...tags, TAG].join('\0'), 'latin1').toString('base64')}</BinaryString><string name="Value">${escape(texts.join('; '))}</string>`,
    children,
  };
}

module.exports = { classesIn, convert, rewrite: rewriter.rewrite };
