'use strict';

// Luau and newer functions in games made with Studio 2017.
//
// The 2017 engine runs Lua 5.1. In a game with SpecialService turned on, a
// script that uses what came later works all the same: one with Luau in it, or
// a call of a newer function (table.find, task.wait, Raycast...), would only
// stop with an error there, so it is translated. The switch is on Develop
// (Configure), on /manage and in Studio, which keeps it in the place: a
// BoolValue "SpecialService", read when a new version comes. Off, scripts are
// left as they are, but for those whose first line asks for it:
//
//   --!luau        the script is written in Luau (as is one that starts with
//                  Luau's own --!strict, --!nonstrict, --!nocheck, --!native)
//   --!backports   still Lua, with newer functions
//   --!lua51       it runs exactly as it is written
//
// (A game's older "luau" setting makes every script Luau.) With it come the
// newer instances: in a game that uses a ProximityPrompt or a UICorner, every
// script can treat it like any other object (lib/specialservice/rewrite.js),
// and game:GetService("SpecialService") has Radon's own functions
// (lib/specialservice.js).
//
// Studio keeps the maker's own file. A server of the game runs a copy of it,
// Server/content/places/running/<placeId>.rbxl, with those scripts translated
// by the converter (lib/luacompat.js); dedicated.js has it made before the
// first server of a version starts (running, below). Studio's Play Solo asks
// for the same through its Radon plugin (tools/studio-plugin, lib/studio.js).
// Asset IDs too big for 2017 get their stand-ins there as well, whatever the
// switch says (lib/bigids.js).

const fs = require('fs');
const path = require('path');
const core = require('./core');
const bigids = require('./bigids');
const convertsettings = require('./convertsettings');
const luacompat = require('./luacompat');
const luaulower = require('./luaulower');
const placefile = require('./placefile');
const rbxbinary = require('./rbxbinary');
const rewriter = require('./specialservice/rewrite');
const apidump = require('./apidump');
const specialservice = require('./specialservice');

const DIR = core.rootPath('Server', 'content', 'places', 'running');
const VERSION = 3; // raise it to have every copy made again

const LUAU_MARKS = new Set(['luau', 'strict', 'nonstrict', 'nocheck', 'native', 'optimize']);

// "luau", "backports", "lua51" or null (no mark). Comments and empty lines may
// come before the mark.
function modeOf(source) {
  if (typeof source !== 'string' || source.startsWith(luacompat.MARK)) return null;
  for (const line of source.slice(0, 2000).replace(/^(?:\xef\xbb\xbf|\ufeff)/, '').split('\n')) {
    const text = line.trim();
    if (text === '') continue;
    const mark = /^--!\s*(\w+)/.exec(text);
    if (mark) {
      if (['backports', 'lua51'].includes(mark[1].toLowerCase())) return mark[1].toLowerCase();
      if (LUAU_MARKS.has(mark[1].toLowerCase())) return 'luau';
    } else if (!text.startsWith('--') || /^--\[=*\[/.test(text)) return null;
  }
  return null;
}

const SERVICE = /\bgame\s*(?::\s*(?:GetService|getService|service|FindService)\s*(?:\(\s*(["'])SpecialService\1\s*\)|(["'])SpecialService\2)|\.\s*SpecialService\b)/g;
const REQUIRE = `require(game:GetService("ReplicatedStorage"):WaitForChild("${specialservice.NAME}"))`;
// Comments and strings are left alone: "outside" is called with the rest.
function outsideStrings(text, pattern, change) {
  const tokens = luaulower.tokenize(text);
  const starts = new Set(tokens.map((t) => t.start));
  return text.replace(pattern, (...found) => (starts.has(found[found.length - 2]) ? change(...found) : found[0]));
}

// --- scripts without a mark ---
// Names of functions 2017 lacks: a script that has one is worth a closer look.
const LIBRARY_NAMES = Object.entries(luacompat.LIBRARY).filter(([name]) => name !== 'debug')
  .map(([name, members]) => `${name}\\s*\\.\\s*(?:${Object.keys(members).join('|')})`);
const METHOD_NAMES = Object.keys(luacompat.METHODS).filter((name) => !['split', 'GetChildren', 'GetAsync', 'UpdateAsync', 'BindToRenderStep', 'SendMessage', 'ToHSV', 'FromName', 'FromValue', 'GetPlayingAnimationTracks'].includes(name))
  .concat('Raycast', 'PivotTo', 'GetPivot', 'ToWorldSpace', 'ToObjectSpace', 'PointToWorldSpace', 'PointToObjectSpace', 'VectorToWorldSpace', 'VectorToObjectSpace');
const MEMBER_NAMES = ['LookVector', 'RightVector', 'UpVector', 'Destroying', 'PreRender', 'PreSimulation', 'PostSimulation', 'PreAnimation', 'AssemblyLinearVelocity', 'AssemblyAngularVelocity'];
const NEWER_CALLS = new RegExp(String.raw`(?<![\w.:])(?:${LIBRARY_NAMES.join('|')}|Random\s*\.\s*new|RaycastParams\s*\.\s*new)\b|:\s*(?:${METHOD_NAMES.join('|')})\s*\(|\.\s*(?:${MEMBER_NAMES.join('|')})\b|:split\s*\(\s*["']`);
// Signs of Luau: x += 1, `text`, continue, types, if-expressions, a // b.
const LUAU_SIGNS = /[\w\])]\s*(?:\.\.|\/\/|[-+*/%^])=(?!=)|`|\bcontinue\b|^\s*(?:export\s+)?type\s+\w+|\blocal\s+(?:function\s+)?[\w.:]+\s*(?:<[^>\n]*>)?\s*[:(]|\bfunction\b[^\n]*:\s*[\w{(?]|(?:=|\breturn|\(|,)\s*if\b|\w\s*\/\/\s*\w|\b0[bB][01]|\d_\d|::|\bconst\b/m;
// What a script without a mark is: "luau", "backports", or null when it runs
// as it is.
function modeByLook(text) {
  if (LUAU_SIGNS.test(text) && luacompat.convertSource(text, { lower: true, standIns: false }).changes.length > 0) return 'luau';
  return NEWER_CALLS.test(text) && luacompat.convertSource(text, { lower: false, standIns: true }).changes.length > 0 ? 'backports' : null;
}

// For Studio's plugin (tools/studio-plugin/Radon.lua), which has no patterns
// like these: plain texts one of which is in every script that may need
// something here. It asks for those, and is told when one needs nothing.
const words = [...new Set([...rewriter.WORDS, '--!', '-- !', 'SpecialService', ...METHOD_NAMES.map((name) => `:${name}(`), ...bigids.METHODS.map((name) => `:${name}(`), ':split(', 'Random.new', 'RaycastParams.new', ...MEMBER_NAMES.map((name) => `.${name}`),
  ...Object.entries(luacompat.LIBRARY).filter(([name]) => name !== 'debug').flatMap(([name, members]) => (['task', 'bit32', 'buffer', 'DateTime', 'OverlapParams'].includes(name) ? [`${name}.`] : Object.keys(members).map((member) => `${name}.${member}`))),
  '+=', '-=', '*=', '/=', '%=', '^=', '..=', '`', 'continue', '//', 'type ', ': ', '= if ', '(if ', 'return if ', ', if ', '::'])];
const studioSigns = () => ({ sure: rewriter.SURE, quoted: rewriter.QUOTED, words });

// What a script asks for that is not there: classes and services of newer
// Roblox that 2017 lacks and nothing here stands in for.
function missing(text) {
  const api = apidump.get('2017');
  if (!api) return [];
  const problems = [];
  const tokens = luaulower.tokenize(text);
  const word = (i, value) => tokens[i] && tokens[i].type === 'name' && (value === undefined || tokens[i].value === value);
  for (let i = 0; i + 3 < tokens.length; i++) {
    const instance = word(i, 'Instance') && tokens[i + 1].value === '.' && word(i + 2, 'new');
    if (!instance && !(tokens[i].value === ':' && word(i + 1, 'GetService'))) continue;
    const at = tokens[i + (instance ? 3 : 2)];
    const argument = at.type === 'string' ? at : tokens[i + (instance ? 4 : 3)];
    if (!argument || argument.type !== 'string') continue;
    const name = text.slice(argument.start, argument.end).replace(/^["']|["']$/g, '');
    if (!/^[A-Z]\w+$/.test(name) || api.hasClass(name) || (instance ? rewriter.NAMES.has(name) : rewriter.SERVICES.has(name) || name === specialservice.NAME)) continue;
    const line = text.slice(0, tokens[i].start).split('\n').length;
    problems.push(`line ${line}: 2017 has no ${name}, and Radon has no stand-in for it`);
  }
  return [...new Set(problems)].slice(0, 5);
}

// One script -> { text, changed, mode, service, problems }. whole: every
// script of the game is Luau. look: false leaves scripts without a mark alone.
// classes: the newer classes the game uses (default: those the script does).
// service: it needs SpecialService. problems: Luau the converter could not
// translate, and what 2017 can't do.
function translate(source, options = {}) {
  // One that can't be translated must not stop the others.
  try {
    return translateOne(source, options);
  } catch (error) {
    return { text: source, changed: false, mode: modeOf(source), service: false, problems: [error.message] };
  }
}
const ASKS_SERVICE = `WaitForChild("${specialservice.NAME}")`;
function translateOne(source, { whole = false, look = true, classes = null, ids = true }) {
  const own = modeOf(source);
  const result = { text: source, changed: false, mode: own, service: false, problems: [] };
  if (own === 'lua51') return result;
  const converted = source.startsWith(luacompat.MARK);
  let mode = own || (whole && !converted ? 'luau' : null);
  if (mode === null && look && !converted) mode = modeByLook(source);
  result.mode = mode;
  let text = source;
  if (/SpecialService/.test(text)) text = outsideStrings(text, SERVICE, () => REQUIRE);
  const used = classes ? new Set([...classes].filter((name) => rewriter.NAMES.has(name))) : converted ? new Set() : rewriter.classesIn(text);
  const special = used.size > 0 || (!converted && rewriter.otherIn(text)) ? (given, marked) => rewriter.rewrite(given, { classes: used, marked }) : null;
  if (mode !== null || special) {
    const compat = luacompat.convertSource(text, { lower: mode === 'luau', standIns: mode !== null, special });
    if (compat.changes.length > 0) text = compat.text;
    if (mode === 'luau') result.problems = luaulower.leftovers(text);
  }
  if (!converted) result.problems.push(...missing(source));
  if (ids && bigids.inText(source).size > 0) text = bigids.inScript(text) || text;
  result.text = text;
  result.changed = text !== source;
  result.service = text.includes(ASKS_SERVICE);
  return result;
}

// --- a whole place ---------------------------------------------------------------------------

// Whether any script of a place file could need a copy: its texts are only
// looked through, which takes a moment even for a big place.
const SIGNS = new RegExp(String.raw`--\s?!|SpecialService|Radon:|\b(?:${rewriter.WORDS.join('|')})\b|${NEWER_CALLS.source}|${LUAU_SIGNS.source}`, 'm');
function mayNeed(bytes) {
  const has = (data) => SIGNS.test(data.toString('latin1'));
  if (!rbxbinary.isBinary(bytes)) return has(bytes);
  for (const chunk of rbxbinary.reader.chunks(bytes)) {
    if (chunk.name !== 'PROP') continue;
    const data = rbxbinary.reader.chunkData(bytes, chunk);
    // class ID (4 bytes), then the property's name: "Source" is a script's
    // text, "Value" can be a newer instance (specialservice/kit.lua).
    const name = data.length > 14 ? data.toString('latin1', 8, 8 + Math.min(data.readUInt32LE(4), 8)) : '';
    if (name === 'Source' ? has(data) : name === 'Value' && data.includes('Radon:')) return true;
  }
  return false;
}

const module_ = (name, source) => `<Item class="ModuleScript" referent="RADONSPECIAL0"><Properties><string name="Name">${name}</string>`
  + `<ProtectedString name="Source">${placefile.xmlEscape(source)}</ProtectedString></Properties>`
  + '<Item class="RemoteEvent" referent="RADONSPECIAL1"><Properties><string name="Name">Remote</string></Properties></Item></Item>';
const starter = (className, name, source) => `<Item class="${className}" referent="RADONSPECIAL${className === 'Script' ? 8 : 3}"><Properties><bool name="Disabled">false</bool><string name="Name">${name}</string>`
  + `<ProtectedString name="Source">${placefile.xmlEscape(source)}</ProtectedString></Properties></Item>`;

const SOURCE = /(<ProtectedString\s+name="Source">)(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))(<\/ProtectedString>)/;
const cdata = (text) => `<![CDATA[${text.replace(/\]\]>/g, ']]]]><![CDATA[>')}]]>`;

// A newer instance (specialservice/kit.lua) in a place's file: a StringValue
// with its class in its text. -> that class, or null.
const VALUE = /<string\s+name="Value">\s*Radon:(\w+)/;
const instanceIn = (props) => { const found = VALUE.exec(props); return found && rewriter.NAMES.has(found[1]) ? found[1] : null; };
// The tag it is found by when the game starts.
const TAGS = /<BinaryString\s+name="Tags">(?:<!\[CDATA\[)?([A-Za-z0-9+/=\s]*)(?:\]\]>)?<\/BinaryString>|<BinaryString\s+name="Tags"\s*\/>/;
function tagged(props) {
  const found = TAGS.exec(props);
  const tags = found && found[1] ? Buffer.from(found[1], 'base64').toString('latin1').split('\0').filter(Boolean) : [];
  if (tags.includes(specialservice.TAG)) return props;
  const text = `<BinaryString name="Tags">${Buffer.from([...tags, specialservice.TAG].join('\0'), 'latin1').toString('base64')}</BinaryString>`;
  return found ? props.replace(TAGS, () => text) : props + text;
}

// The switch Studio's plugin keeps in a place: a BoolValue "SpecialService".
// -> true, false or undefined (it has none).
function switchIn(bytes) {
  if (!rbxbinary.isBinary(bytes)) {
    for (const [, props] of bytes.toString('latin1').matchAll(/<Item\s+class="BoolValue"[^>]*>\s*<Properties>([\s\S]*?)<\/Properties>/g)) {
      if (props.includes(`<string name="Name">${specialservice.NAME}</string>`)) return /<bool\s+name="Value">\s*true/.test(props);
    }
    return undefined;
  }
  let type = -1;
  const found = {};
  for (const chunk of rbxbinary.reader.chunks(bytes)) {
    if (chunk.name !== 'INST' && (chunk.name !== 'PROP' || type < 0)) continue;
    const data = rbxbinary.reader.chunkData(bytes, chunk);
    const name = data.toString('latin1', 8, 8 + data.readUInt32LE(4));
    if (chunk.name === 'INST') { if (name === 'BoolValue') type = data.readInt32LE(0); continue; }
    if (data.readInt32LE(0) === type && (name === 'Name' || name === 'Value')) found[name] = data.subarray(9 + name.length); // (a byte for the property's type)
  }
  if (!found.Name || !found.Value) return undefined;
  for (let at = 0, i = 0; at + 4 <= found.Name.length; i++) {
    const length = found.Name.readUInt32LE(at);
    if (found.Name.toString('latin1', at + 4, at + 4 + length) === specialservice.NAME) return found.Value[i] === 1;
    at += 4 + length;
  }
  return undefined;
}

// How many scripts and newer instances would need the switch, while it is off
// (looked for three seconds at most: a server may be waiting to start). The
// instances of a converted place work without it.
function countWanting(texts, each, converted) {
  const until = Date.now() + 3000;
  let count = 0;
  for (const text of texts) {
    each(text, (match, open, className, props, close, found, source) => {
      if (!found) { if (!converted && instanceIn(props)) count++; return match; }
      if (Date.now() > until || modeOf(source) !== null || source.startsWith(luacompat.MARK) || !SIGNS.test(source)) return match;
      const script = translate(source, { ids: false });
      if (script.changed || script.service) count++;
      return match;
    });
  }
  return count;
}

// A place's file -> null when its servers can run it as it is, else
// { bytes, scripts, service, problems: ["Script: what is left"] }.
// on: the game's switch (null: an older game that never had one, so it goes by
// what its scripts use). ask: a switch in the file counts instead. Then the
// answer has "switch" when there is one, and "wanted" (scripts that would need
// it) when it is off; bytes is null when the file itself will do.
function translatePlace(bytes, options = {}) {
  const ids = bigids.inPlace(bytes);
  const result = translateScripts(bytes, options);
  if (ids.length === 0) return result;
  bigids.note(ids);
  const withIds = idScripts((result && result.bytes) || bytes, ids);
  return withIds ? Object.assign({ scripts: 0, problems: [], onlyIds: !(result && result.bytes) }, result, { bytes: withIds }) : result;
}

// The scripts of a place that do something with big IDs made ready for 2017
// -> its file with them, or null.
function idScripts(bytes, ids) {
  const withIds = (source) => (modeOf(source) === 'lua51' ? null : bigids.inScript(source, ids));
  if (rbxbinary.isBinary(bytes)) return rbxbinary.replaceSources(bytes, placefile.SCRIPT_CLASSES, withIds);
  let changed = false;
  const pieces = placefile.pieces(rbxbinary.placeXml(bytes).xml).map((piece) => Buffer.from(placefile.replaceItems(piece.toString('latin1'), (match, open, className, props, close) => {
    const found = placefile.SCRIPT_CLASSES.has(className) ? SOURCE.exec(props) : null;
    if (!found) return match;
    const source = found[2] !== undefined ? found[2].replace(/\]\]><!\[CDATA\[/g, '') : placefile.xmlUnescape(found[3]);
    const text = withIds(source);
    if (text === null) return match;
    changed = true;
    return open + props.slice(0, found.index) + found[1] + cdata(text) + found[4] + props.slice(found.index + found[0].length) + close;
  }), 'latin1'));
  return changed ? rbxbinary.placeToStore(Buffer.concat(pieces)).bytes : null;
}

function translateScripts(bytes, { whole = false, look = true, on = null, ask = false }) {
  const own = ask ? switchIn(bytes) : undefined;
  if (own !== undefined) on = own;
  const extra = own === undefined ? null : { bytes: null, scripts: 0, problems: [], switch: own };
  if (on === false) whole = look = false;
  if (!whole && !mayNeed(bytes)) return extra;
  const { xml } = rbxbinary.placeXml(bytes);
  const result = { scripts: 0, service: false, problems: [] };
  if (own !== undefined) result.switch = own;
  let objects = 0;
  const each = (text, change) => placefile.replaceItems(text, (match, open, className, props, close) => {
    if (className === 'StringValue') return change(match, open, className, props, close, null);
    if (!placefile.SCRIPT_CLASSES.has(className)) return match;
    const found = SOURCE.exec(props);
    // (A text with "]]>" in it can come as two CDATA sections, one after the other.)
    return found ? change(match, open, className, props, close, found, found[2] !== undefined ? found[2].replace(/\]\]><!\[CDATA\[/g, '') : placefile.xmlUnescape(found[3])) : match;
  });
  const texts = placefile.pieces(xml).map((piece) => piece.toString('latin1')); // keeps every byte
  // The newer classes the game uses, in any script or in the place itself.
  const classes = new Set();
  // Off: the scripts that asked by themselves, and what the converter made of
  // a newer place, go on as before.
  const left = (source) => on === false && modeOf(source) === null && !source.startsWith(luacompat.MARK);
  if (on === false) {
    let converted = false;
    for (const text of texts) each(text, (match, open, className, props, close, found, source) => { converted = converted || Boolean(found && source.includes(ASKS_SERVICE)); return match; });
    const wanted = countWanting(texts, each, converted);
    if (wanted > 0) result.wanted = wanted;
    if (!converted && !texts.some((text) => /--\s?!/.test(text))) return wanted > 0 || extra ? Object.assign({ bytes: null }, result) : null;
  }
  for (const text of texts) {
    each(text, (match, open, className, props, close, found, source) => {
      if (found && left(source)) return match;
      if (!found) { const name = instanceIn(props); if (name) { classes.add(name); objects++; } } else if (modeOf(source) !== 'lua51' && (!source.startsWith(luacompat.MARK) || source.includes(ASKS_SERVICE))) rewriter.classesIn(source, classes);
      return match;
    });
  }
  const pieces = texts.map((text) => {
    let changed = false;
    const out = each(text, (match, open, className, props, close, found, source) => {
      if (!found) {
        if (objects === 0 || !instanceIn(props)) return match;
        changed = true;
        return open + tagged(props) + close;
      }
      if (left(source)) return match;
      const script = translate(source, { whole, look, classes: [...classes], ids: false });
      if (script.service) result.service = true;
      if (script.problems.length > 0) {
        const name = /<string\s+name="Name">([^<]*)<\/string>/.exec(props);
        result.problems.push(`${name ? placefile.xmlUnescape(name[1]) : className}: ${script.problems.join(', ')}`);
      }
      if (!script.changed) return match;
      result.scripts++;
      changed = true;
      return open + props.slice(0, found.index) + found[1] + cdata(script.text) + found[4] + props.slice(found.index + found[0].length) + close;
    });
    return changed ? out : text;
  });
  if (objects > 0) { result.service = true; addLooks(pieces); }
  if (result.scripts === 0 && !result.service) return result.wanted || extra ? Object.assign({ bytes: null }, result) : null;
  if (result.service) addService(pieces);
  const stored = rbxbinary.placeToStore(Buffer.concat(pieces.map((text) => Buffer.from(text, 'latin1'))));
  return Object.assign(result, { bytes: stored.bytes });
}

// An interface object with a UICorner or UIGradient in it gets the folder its
// look is drawn in as its first child: what comes first is behind the rest
// (specialservice/interface.lua).
const LOOK = 'SpecialServiceLook';
function addLooks(pieces) {
  const open = []; // the items around: where each one's children start
  const wanted = new Map(); // "piece position" -> [piece, position]
  pieces.forEach((text, piece) => {
    for (const match of text.matchAll(/<!\[CDATA\[[\s\S]*?\]\]>|<Item\s+class="([^"]+)"|<\/Item>|<\/Properties>/g)) {
      const top = open[open.length - 1];
      if (match[1] !== undefined) open.push({ className: match[1], from: match.index, piece });
      else if (match[0] === '</Item>') open.pop();
      else if (match[0] === '</Properties>' && top && top.at === undefined) {
        Object.assign(top, { at: match.index + match[0].length, piece });
        const parent = open[open.length - 2];
        if (top.className !== 'StringValue' || !parent || !/^(?:Frame|ScrollingFrame|Text(?:Label|Button|Box)|Image(?:Label|Button))$/.test(parent.className)) continue;
        if (/^UI(?:Corner|Gradient)$/.test(instanceIn(text.slice(top.from, top.at)) || '')) wanted.set(`${parent.piece} ${parent.at}`, [parent.piece, parent.at]);
      }
    }
  });
  let n = wanted.size;
  for (const [piece, at] of [...wanted.values()].sort((a, b) => b[0] - a[0] || b[1] - a[1])) {
    const text = pieces[piece];
    if (/^\s*<Item\s+class="Folder"[^>]*>\s*<Properties>(?:(?!<\/Properties>)[\s\S])*SpecialServiceLook</.test(text.slice(at, at + 2000))) continue;
    pieces[piece] = `${text.slice(0, at)}<Item class="Folder" referent="RADONLOOK${n--}"><Properties><string name="Name">${LOOK}</string></Properties></Item>${text.slice(at)}`;
  }
}

// SpecialService and its LocalScript into the place (a list of XML pieces).
function addService(pieces) {
  const put = (className, item, instead) => {
    let done = false;
    for (let i = 0; i < pieces.length && !done; i++) {
      if (!pieces[i].includes(`class="${className}"`)) continue;
      pieces[i] = placefile.replaceItems(pieces[i], (match, open, name) => {
        if (done || name !== className) return match;
        done = true;
        return match + item;
      });
    }
    if (!done) instead(item);
  };
  const atEnd = (item) => {
    const last = pieces.length - 1;
    const end = pieces[last].lastIndexOf('</roblox>');
    pieces[last] = pieces[last].slice(0, end) + item + pieces[last].slice(end);
  };
  const service = (className, item, n) => `<Item class="${className}" referent="RADONSPECIAL${n}"><Properties><string name="Name">${className}</string></Properties>${item}</Item>`;
  put('ReplicatedStorage', module_(specialservice.NAME, specialservice.source()), (item) => atEnd(service('ReplicatedStorage', item, 4)));
  put('ServerScriptService', starter('Script', `${specialservice.NAME}Server`, specialservice.CLIENT), (item) => atEnd(service('ServerScriptService', item, 7)));
  put('StarterPlayerScripts', starter('LocalScript', `${specialservice.NAME}Client`, specialservice.CLIENT), (item) => {
    put('StarterPlayer', service('StarterPlayerScripts', item, 5), (scripts) => atEnd(service('StarterPlayer', scripts, 6)));
  });
}

// --- the copies --------------------------------------------------------------------------------

const infoFile = (placeId) => path.join(DIR, `${placeId}.json`);
// place: as places.get gives it (a subplace's "luau" is its game's).
// A game whose converter is told to leave scripts alone keeps them as they are
// (lib/convertsettings.js), but for those with a mark.
const looks = (place) => { const steps = convertsettings.stepsFor(place); return steps.luau && steps.standIns; };
const stamp = (place) => `${VERSION}:${place.version || 1}:${place.special === false ? 'off' : place.luau === true ? 1 : 0}${looks(place) ? '' : '-'}:${specialservice.version()}`;

// The copy a server of this place runs, when it has one that is current:
// { file: "places/running/<id>.rbxl" or null (it runs the place's own file),
// scripts, problems }, else undefined (it has to be made).
function current(placeId, place) {
  const info = core.readJsonFile(infoFile(placeId));
  if (!info || info.stamp !== stamp(place)) return undefined;
  if (info.file && !core.isFile(path.join(DIR, path.basename(info.file)))) return undefined;
  return info;
}

// What the switch shows: an older game's that nobody touched is on when its
// copy, or a subplace's, has something newer in it.
function isOn(placeId, place) {
  if (typeof place.special === 'boolean') return place.special;
  const uses = (id) => { const info = core.readJsonFile(infoFile(id)); return Boolean(info && info.file && !info.onlyIds); };
  return place.luau === true || uses(placeId) || require('./places').subplacesOf(placeId).some(uses);
}
// How much in the game would need it, while it is off.
function wanting(placeId) {
  const info = core.readJsonFile(infoFile(placeId));
  return (info && info.wanted) || 0;
}

const making = new Map();

// Makes sure the copy is current -> what current() gives. make(file, options):
// translatePlace in a process of its own (lib/convertchild.js).
function running(placeId, place, file, make) {
  const id = String(placeId);
  const there = current(id, place);
  if (there) return Promise.resolve(there);
  const key = `${id} ${stamp(place)}`;
  if (making.has(key)) return making.get(key);
  const work = (async () => {
    const { special = null, switchDue = false } = place;
    const result = await make(file, { whole: place.luau === true, look: looks(place), on: special, ask: switchDue });
    const uses = Boolean(result && result.bytes && !result.onlyIds);
    if (switchDue || special === null) place = require('./places').settleSpecial(id, place.version || 1, result ? result.switch : undefined, uses) || place;
    fs.mkdirSync(DIR, { recursive: true });
    const info = { stamp: stamp(place), file: null, scripts: 0, problems: [], madeAt: new Date().toISOString() };
    if (result && result.wanted) info.wanted = result.wanted;
    if (result && result.bytes) {
      const name = `${id}.${rbxbinary.isBinary(result.bytes) ? 'rbxl' : 'rbxlx'}`;
      if (!core.writeFileAtomic(path.join(DIR, name), result.bytes)) throw new Error('could not save the translated copy');
      Object.assign(info, { file: `places/running/${name}`, scripts: result.scripts, service: result.service, problems: result.problems.slice(0, 50) }, result.onlyIds ? { onlyIds: true } : {});
    }
    core.writeFileAtomic(infoFile(id), JSON.stringify(info, null, 2));
    return info;
  })().finally(() => making.delete(key));
  making.set(key, work);
  return work;
}

// Has the copy made now, so that the next server starts at once (after a
// publish, a Team Create save and a change of the setting).
function soon(placeId, say = () => {}) {
  const places = require('./places');
  const place = places.get(placeId);
  if (!place) return Promise.resolve(null);
  return running(placeId, place, places.filePath(place), require('./convertchild')({ assetBytes: null }).runningCopy).then((info) => {
    if (info.file && info.scripts > 0) say(`${place.name}: ${info.scripts} script${info.scripts === 1 ? '' : 's'} translated for its servers`);
    for (const problem of info.problems) say(`${place.name}: ${problem}`);
    return info;
  }).catch((error) => { say(`${place.name}: could not translate its scripts: ${error.message}`); return null; });
}

// A removed place's copy goes with it.
function forget(placeId) {
  for (const type of ['json', 'rbxl', 'rbxlx']) {
    try { fs.unlinkSync(path.join(DIR, `${placeId}.${type}`)); } catch (error) { /* it had none */ }
  }
}

module.exports = { VERSION, modeOf, translate, studioSigns, mayNeed, switchIn, translatePlace, isOn, wanting, current, running, soon, forget, DIR };
