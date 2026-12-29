'use strict';

// Luau and newer functions in games made with Studio 2017.
//
// The 2017 engine runs Lua 5.1 and has no way to add a property to scripts,
// so the first line of a script says what it wants:
//
//   --!luau        the script is written in Luau (as is one that starts with
//                  Luau's own --!strict, --!nonstrict, --!nocheck, --!native)
//   --!backports   still Lua, with newer functions (GetDescendants, table.find,
//                  task.wait, Raycast...)
//
// and a game's "luau" setting (Develop, Configure, and /manage) makes every
// script Luau. game:GetService("SpecialService") works in all of them
// (lib/specialservice.js).
//
// Studio keeps the maker's own file. A server of the game runs a copy of it,
// Server/content/places/running/<placeId>.rbxl, with those scripts translated
// by the converter (lib/luacompat.js); dedicated.js has it made before the
// first server of a version starts (running, below). Studio's Play Solo asks
// for the same through its Radon plugin (tools/studio-plugin, lib/studio.js).

const fs = require('fs');
const path = require('path');
const core = require('./core');
const luacompat = require('./luacompat');
const luaulower = require('./luaulower');
const placefile = require('./placefile');
const rbxbinary = require('./rbxbinary');
const specialservice = require('./specialservice');

const DIR = core.rootPath('Server', 'content', 'places', 'running');
const VERSION = 1; // raise it to have every copy made again

const LUAU_MARKS = new Set(['luau', 'strict', 'nonstrict', 'nocheck', 'native', 'optimize']);

// "luau", "backports" or null (plain Lua). Comments and empty lines may come
// before the mark.
function modeOf(source) {
  if (typeof source !== 'string' || source.startsWith(luacompat.MARK)) return null;
  for (const line of source.slice(0, 2000).replace(/^(?:\xef\xbb\xbf|\ufeff)/, '').split('\n')) {
    const text = line.trim();
    if (text === '') continue;
    const mark = /^--!\s*(\w+)/.exec(text);
    if (mark) {
      if (mark[1].toLowerCase() === 'backports') return 'backports';
      if (LUAU_MARKS.has(mark[1].toLowerCase())) return 'luau';
    } else if (!text.startsWith('--') || /^--\[=*\[/.test(text)) return null;
  }
  return null;
}

const SERVICE = /\bgame\s*(?::\s*(?:GetService|getService|service|FindService)\s*(?:\(\s*(["'])SpecialService\1\s*\)|(["'])SpecialService\2)|\.\s*SpecialService\b)/g;
const REQUIRE = `require(game:GetService("ReplicatedStorage"):WaitForChild("${specialservice.NAME}"))`;
const NEW = /(?<![\w.:])Instance\s*\.\s*new\s*(?:\(\s*(["'])(\w+)\1|(["'])(\w+)\3)/g;
let newerClasses = null;

// Comments and strings are left alone: "outside" is called with the rest.
function outsideStrings(text, pattern, change) {
  const tokens = luaulower.tokenize(text);
  const starts = new Set(tokens.map((t) => t.start));
  return text.replace(pattern, (...found) => (starts.has(found[found.length - 2]) ? change(...found) : found[0]));
}

// One script -> { text, changed, mode, service, problems }. whole: every
// script of the game is Luau. service: it needs SpecialService. problems:
// Luau the converter could not translate.
function translate(source, options = {}) {
  // One that can't be translated must not stop the others.
  try {
    return translateOne(source, options);
  } catch (error) {
    return { text: source, changed: false, mode: modeOf(source), service: false, problems: [error.message] };
  }
}
function translateOne(source, { whole = false }) {
  const own = modeOf(source);
  const converted = source.startsWith(luacompat.MARK);
  const mode = own || (whole && !converted ? 'luau' : null);
  const result = { text: source, changed: false, mode, service: false, problems: [] };
  let text = source;
  if (/SpecialService/.test(text)) {
    text = outsideStrings(text, SERVICE, () => { result.service = true; return REQUIRE; });
  }
  if (mode !== null) {
    newerClasses = newerClasses || specialservice.classes();
    if (/Instance\s*\.\s*new/.test(text)) {
      text = outsideStrings(text, NEW, (match, q1, inBrackets, q2, bare) => {
        if (!newerClasses.has(inBrackets || bare)) return match;
        result.service = true;
        return `${REQUIRE}.${match}`;
      });
    }
    const compat = luacompat.convertSource(text, { lower: mode === 'luau', standIns: true });
    if (compat.changes.length > 0) text = compat.text;
    if (mode === 'luau') result.problems = luaulower.leftovers(text);
  }
  result.text = text;
  result.changed = text !== source;
  return result;
}

// --- a whole place ---------------------------------------------------------------------------

// Whether any script of a place file could need a copy: its texts are only
// looked through, which takes a moment even for a big place.
function mayNeed(bytes) {
  const has = (data) => data.includes('--!') || data.includes('-- !') || data.includes('SpecialService');
  if (!rbxbinary.isBinary(bytes)) return has(bytes);
  for (const chunk of rbxbinary.reader.chunks(bytes)) {
    if (chunk.name !== 'PROP') continue;
    const data = rbxbinary.reader.chunkData(bytes, chunk);
    // class ID (4 bytes), then the property's name: "Source" is a script's text.
    if (data.length > 14 && data.readUInt32LE(4) === 6 && data.toString('latin1', 8, 14) === 'Source' && has(data)) return true;
  }
  return false;
}

const module_ = (name, source) => `<Item class="ModuleScript" referent="RADONSPECIAL0"><Properties><string name="Name">${name}</string>`
  + `<ProtectedString name="Source">${placefile.xmlEscape(source)}</ProtectedString></Properties>`
  + '<Item class="RemoteEvent" referent="RADONSPECIAL1"><Properties><string name="Name">Remote</string></Properties></Item>'
  + '<Item class="Folder" referent="RADONSPECIAL2"><Properties><string name="Name">Live</string></Properties></Item></Item>';
const client = (name, source) => `<Item class="LocalScript" referent="RADONSPECIAL3"><Properties><bool name="Disabled">false</bool><string name="Name">${name}</string>`
  + `<ProtectedString name="Source">${placefile.xmlEscape(source)}</ProtectedString></Properties></Item>`;

const SOURCE = /(<ProtectedString\s+name="Source">)(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))(<\/ProtectedString>)/;
const cdata = (text) => `<![CDATA[${text.replace(/\]\]>/g, ']]]]><![CDATA[>')}]]>`;

// A place's file -> null when its servers can run it as it is, else
// { bytes, scripts, service, problems: ["Script: what is left"] }.
function translatePlace(bytes, { whole = false } = {}) {
  if (!whole && !mayNeed(bytes)) return null;
  const { xml } = rbxbinary.placeXml(bytes);
  const result = { scripts: 0, service: false, problems: [] };
  const pieces = placefile.pieces(xml).map((piece) => {
    const text = piece.toString('latin1'); // keeps every byte
    let changed = false;
    const out = placefile.replaceItems(text, (match, open, className, props, close) => {
      if (!placefile.SCRIPT_CLASSES.has(className)) return match;
      const found = SOURCE.exec(props);
      if (!found) return match;
      // (A text with "]]>" in it can come as two CDATA sections, one after the other.)
      const script = translate(found[2] !== undefined ? found[2].replace(/\]\]><!\[CDATA\[/g, '') : placefile.xmlUnescape(found[3]), { whole });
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
  if (result.scripts === 0) return null;
  if (result.service) {
    addService(pieces);
  }
  const stored = rbxbinary.placeToStore(Buffer.concat(pieces.map((text) => Buffer.from(text, 'latin1'))));
  return Object.assign(result, { bytes: stored.bytes });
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
  put('StarterPlayerScripts', client(`${specialservice.NAME}Client`, specialservice.CLIENT), (item) => {
    put('StarterPlayer', service('StarterPlayerScripts', item, 5), (scripts) => atEnd(service('StarterPlayer', scripts, 6)));
  });
}

// --- the copies --------------------------------------------------------------------------------

const infoFile = (placeId) => path.join(DIR, `${placeId}.json`);
// place: as places.get gives it (a subplace's "luau" is its game's).
const stamp = (place) => `${VERSION}:${place.version || 1}:${place.luau === true ? 1 : 0}:${specialservice.version()}`;

// The copy a server of this place runs, when it has one that is current:
// { file: "places/running/<id>.rbxl" or null (it runs the place's own file),
// scripts, problems }, else undefined (it has to be made).
function current(placeId, place) {
  const info = core.readJsonFile(infoFile(placeId));
  if (!info || info.stamp !== stamp(place)) return undefined;
  if (info.file && !core.isFile(path.join(DIR, path.basename(info.file)))) return undefined;
  return info;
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
    const result = await make(file, { whole: place.luau === true });
    fs.mkdirSync(DIR, { recursive: true });
    const info = { stamp: stamp(place), file: null, scripts: 0, problems: [], madeAt: new Date().toISOString() };
    if (result) {
      const name = `${id}.${rbxbinary.isBinary(result.bytes) ? 'rbxl' : 'rbxlx'}`;
      if (!core.writeFileAtomic(path.join(DIR, name), result.bytes)) throw new Error('could not save the translated copy');
      Object.assign(info, { file: `places/running/${name}`, scripts: result.scripts, service: result.service, problems: result.problems.slice(0, 50) });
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
    if (info.file) say(`${place.name}: ${info.scripts} script${info.scripts === 1 ? '' : 's'} translated for its servers`);
    for (const problem of info.problems) say(`${place.name}: not translated: ${problem}`);
    return info;
  }).catch((error) => { say(`${place.name}: could not translate its scripts: ${error.message}`); return null; });
}

// A removed place's copy goes with it.
function forget(placeId) {
  for (const type of ['json', 'rbxl', 'rbxlx']) {
    try { fs.unlinkSync(path.join(DIR, `${placeId}.${type}`)); } catch (error) { /* it had none */ }
  }
}

module.exports = { VERSION, modeOf, translate, mayNeed, translatePlace, current, running, soon, forget, DIR };
