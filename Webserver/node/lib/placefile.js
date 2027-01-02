'use strict';

// Place file converter: makes a place or model saved by a newer Roblox Studio
// load in the 2017 client and RCC. XML (.rbxlx / .rbxmx); a binary .rbxl is
// read into XML first (lib/rbxbinary.js placeXml).
//
// What it changes:
//   - asset addresses: roblox.com and assetdelivery links become
//     rbxassetid://, rbxthumb:// becomes the web server's thumbnail routes,
//     and rbxgameasset:// becomes a lookup in the game's universe (when the
//     universe is known)
//   - value types the 2017 engine cannot read: ContentId becomes Content,
//     FontFace becomes the old Font list, MeshContent/TextureContent/
//     ImageContent fill MeshId/TextureID/Image when those are missing, and
//     SharedString, UniqueId, SecurityCapabilities, OptionalCoordinateFrame,
//     int64, NetAssetRef and attributes are removed (IntValue values,
//     int64 in newer files, become the 2017 int instead, tags and body
//     colors what 2017 stores)
//   - scripts: simple compound assignments (x += 1) are written out here;
//     the rest of Luau's syntax by lib/luaulower.js, and newer functions
//     (task, buffer, attributes...) get stand-ins from lib/luacompat.js
// What it reports but cannot fix: classes the 2017 engine does not have,
// unions saved in the newer CSG format, and Luau syntax the lowering left
// (continue in a repeat loop, anything it could not parse).

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const bigids = require('./bigids');
const luacompat = require('./luacompat');
const unionmesh = require('./unionmesh');
const unionshapes = require('./unionshapes');
const gamepatches = require('./gamepatches');
const attributes = require('./attributes');
const luaulower = require('./luaulower');
const apidump = require('./apidump');
const newerinstances = require('./specialservice/fromplace');

const LOCAL = 'http://localhost./';
// The engines the converter knows (options.engine). Games run on 2017.
const ENGINE_TARGETS = ['2016', '2017', '2018'];
// Whether a step runs: options.steps (lib/convertsettings.js) turns steps
// off by key; without it every step runs.
const stepOn = (options, key) => !options || !options.steps || options.steps[key] !== false;

// --- XML text ----------------------------------------------------------------

const NAMED_ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function xmlUnescape(text) {
  return text.replace(/&(lt|gt|amp|quot|apos|#x[0-9a-f]+|#\d+);/gi, (match, entity) => {
    if (NAMED_ENTITIES[entity.toLowerCase()] !== undefined) return NAMED_ENTITIES[entity.toLowerCase()];
    const code = entity[1] === 'x' || entity[1] === 'X' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return code > 0 && code < 256 ? String.fromCharCode(code) : match;
  });
}

function xmlEscape(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// --- Asset addresses ---------------------------------------------------------------

function thumbParams(url) {
  const params = {};
  for (const part of url.replace(/^rbxthumb:\/\//i, '').split('&')) {
    const split = part.indexOf('=');
    if (split > 0) params[part.slice(0, split).toLowerCase()] = part.slice(split + 1);
  }
  return params;
}

// The addresses a place's scripts compare a property with (Texture ==
// "http://www.roblox.com/asset/?id=1"): rewritten in the file, they never
// match again. The engine loads this form too, so they stay (convertUrl).
const OLD_LINK = Buffer.from('http://www.roblox.com/asset/?id=', 'latin1');
function comparedLinks(input) {
  const links = new Set();
  for (let at = input.indexOf(OLD_LINK); at >= 0; at = input.indexOf(OLD_LINK, at + OLD_LINK.length)) {
    const link = /^([^"'&<\s]+\d)(?:"|'|&quot;|&apos;)(\s*[=~]=)?/.exec(input.toString('latin1', at, at + 80));
    if (link && (link[2] || /[=~]=\s*(?:"|'|&quot;|&apos;)$/.test(input.toString('latin1', Math.max(0, at - 24), at)))) links.add(link[1]);
  }
  return links;
}

// The address the 2017 engine can load for `url`, or null to leave it.
function convertUrl(url, options, counts) {
  const trimmed = url.trim();
  if (options.comparedLinks && options.comparedLinks.has(trimmed)) {
    counts.keptLinks++;
    return null;
  }
  let match = /^https?:\/\/(?:www\.|web\.)?roblox\.com\/+asset\/?\?(?:[^#]*?&)?id=(\d+)/i.exec(trimmed)
    || /^https?:\/\/assetdelivery\.roblox\.com\/v1\/asset\/?\?(?:[^#]*?&)?id=(\d+)/i.exec(trimmed);
  if (match) {
    counts.robloxLinks++;
    return `rbxassetid://${match[1]}`;
  }
  if (/^rbxthumb:\/\//i.test(trimmed)) {
    const p = thumbParams(trimmed);
    const id = /^\d+$/.test(p.id || '') ? p.id : null;
    const w = /^\d+$/.test(p.w || '') ? p.w : '420';
    const h = /^\d+$/.test(p.h || '') ? p.h : w;
    const type = (p.type || '').toLowerCase();
    if (id !== null && type === 'asset') {
      counts.thumbnails++;
      return `${LOCAL}Game/Tools/ThumbnailAsset.ashx?fmt=png&wd=${w}&ht=${h}&aid=${id}`;
    }
    if (id !== null && (type === 'avatar' || type === 'avatarbust')) {
      counts.thumbnails++;
      return `${LOCAL}Thumbs/Avatar.ashx?x=${w}&y=${h}&userId=${id}`;
    }
    if (id !== null && type === 'avatarheadshot') {
      counts.thumbnails++;
      return `${LOCAL}Thumbs/HeadShot.ashx?x=${w}&y=${h}&userId=${id}`;
    }
    counts.unsupportedThumbnails.add(p.type || '?');
    return null;
  }
  match = /^rbxgameasset:\/\/(.+)$/i.exec(trimmed);
  if (match) {
    counts.gameAssetNames.add(match[1]);
    if (!options.universeId) return null;
    counts.gameAssets++;
    return `${LOCAL}asset/?universeId=${options.universeId}&assetName=${encodeURIComponent(match[1])}`;
  }
  return null;
}

// --- Fonts -------------------------------------------------------------------

// Font family file -> 2017 Font enum (Legacy 0, Arial 1, ArialBold 2,
// SourceSans 3, SourceSansBold 4, SourceSansLight 5, SourceSansItalic 6,
// Bodoni 7, Garamond 8, Cartoon 9, Code 10, Highway 11, SciFi 12, Arcade 13,
// Fantasy 14, Antique 15). Families the 2017 engine never had become Source Sans.
const FONT_FAMILIES = {
  legacyarial: 0, accanthisadfstd: 7, guru: 8, comicneueangular: 9, inconsolata: 10,
  highwaygothic: 11, zekton: 12, pressstart2p: 13, balthazar: 14, romanantique: 15,
};

function fontEnum(fontXml, api) {
  return fontFor(fontEnum2017(fontXml), api);
}

// A 2017 Font value the engine lacks (2016 has 0-6) -> the nearest it has.
const FONT_DOWN = { 7: 3, 8: 3, 9: 4, 10: 3, 11: 4, 12: 4, 13: 4, 14: 4, 15: 3 };
function fontFor(value, api) {
  const fonts = api && api.enum('Font');
  if (!fonts || [...fonts.values()].includes(value)) return value;
  return FONT_DOWN[value] !== undefined ? FONT_DOWN[value] : 3;
}

function fontEnum2017(fontXml) {
  const family = /<Family>\s*<url>([^<]*)<\/url>/i.exec(fontXml);
  const name = family ? path.basename(family[1].trim(), '.json').toLowerCase() : '';
  const weight = parseInt((/<Weight>(\d+)<\/Weight>/i.exec(fontXml) || [])[1] || '400', 10);
  const italic = /<Style>\s*Italic\s*<\/Style>/i.test(fontXml);
  if (FONT_FAMILIES[name] !== undefined) return FONT_FAMILIES[name];
  if (name === 'arial') return weight >= 600 ? 2 : 1;
  if (weight >= 600) return 4;
  if (italic) return 6;
  if (weight <= 300) return 5;
  return 3;
}

// TextSize -> the nearest FontSize (Size8 0 ... Size96 14) for engines before 2017.
const FONT_SIZES = [[8, 0], [9, 1], [10, 2], [11, 3], [12, 4], [14, 5], [18, 6], [24, 7], [28, 10], [32, 11], [36, 8], [42, 12], [48, 9], [60, 13], [96, 14]];
function fontSizeFor(size) {
  let best = 5;
  let distance = Infinity;
  for (const [points, value] of FONT_SIZES) {
    if (Math.abs(points - size) < distance) { best = value; distance = Math.abs(points - size); }
  }
  return best;
}

// --- Terrain -----------------------------------------------------------------

// Terrain.SmoothGrid: version 1, log2 of the chunk size, then per chunk its
// 12-byte position and runs of cells (2016 source, App/voxel2/Grid.cpp):
// a byte of material (bits 0-5), "occupancy follows" (bit 6) and "count
// follows" (bit 7); the count byte holds count - 1. Newer Studio (shorelines,
// 2022) also writes a count byte of 0, which the old engines read as one
// cell: there it is one cell followed by one more byte, its water. Every
// 2016-2018 engine then refused the whole place ("Error while decoding data:
// chunk overflow"). Such cells become one cell of the old kind: water when
// the water fills more of it than its material does.
const WATER = 1;
function oldSmoothGrid(data) {
  if (data.length < 2 || data[0] !== 1 || data[1] > 8) return null;
  const cellsPerChunk = (1 << data[1]) ** 3;
  const out = [data.subarray(0, 2)];
  let changed = 0;
  let p = 2;
  while (p < data.length) {
    if (p + 12 > data.length) return null;
    out.push(data.subarray(p, p + 12));
    p += 12;
    let cells = 0;
    let copyFrom = p;
    while (cells < cellsPerChunk) {
      if (p >= data.length) return null;
      const start = p;
      const meta = data[p++];
      const occupancy = meta & 64 ? data[p++] : 255;
      let count = 1;
      if (meta & 128) {
        const c = data[p++];
        if (c === 0) {
          const water = data[p++];
          if (p > data.length) return null;
          out.push(data.subarray(copyFrom, start));
          const material = meta & 63;
          const solid = material === 0 ? 0 : occupancy;
          const cell = water > solid ? [WATER, water] : [material, occupancy];
          out.push(Buffer.from(cell[0] !== 0 && cell[1] !== 255 ? [cell[0] | 64, cell[1]] : [cell[0]]));
          copyFrom = p;
          changed++;
        } else {
          count = c + 1;
        }
      }
      cells += count;
    }
    if (cells !== cellsPerChunk) return null;
    out.push(data.subarray(copyFrom, p));
  }
  return changed > 0 ? { data: Buffer.concat(out), changed } : null;
}

// --- Scripts -----------------------------------------------------------------

// Target: a name with fields and one-level indexes (t[k].x, s[a.b][c.d].n).
const COMPOUND = /^(\s*)([A-Za-z_]\w*(?:\.[A-Za-z_]\w*|\[[^[\]\n]+\])*)\s*(\/\/|\.\.|[-+*/%^])=\s*(.+?)\s*$/;

// "x += expr -- note" -> "x = x + (expr) -- note"; null when it is not that
// simple (string quotes, a second statement, a long comment, an expression
// that goes on to the next line). lib/luaulower.js does those.
function expandCompound(line) {
  const match = COMPOUND.exec(line);
  if (!match) return null;
  const [, indent, target, op] = match;
  let expr = match[4];
  let comment = '';
  if (expr.includes('`') || /\b(?:if|then|function|do|end)\b/.test(expr)) return null;
  const dash = expr.indexOf('--');
  if (dash >= 0) {
    const before = expr.slice(0, dash);
    if ((before.split('"').length - 1) % 2 !== 0 || (before.split("'").length - 1) % 2 !== 0) return null;
    comment = ` ${expr.slice(dash)}`;
    expr = before.trim();
  }
  if (expr === '' || expr.includes(';') || expr.includes('[[') || /(^|[^=~<>])=($|[^=])/.test(expr)) return null;
  const count = (c) => expr.split(c).length - 1;
  if (count('(') !== count(')') || count('[') !== count(']') || count('{') !== count('}') || /[-+*/%^,.(]$|\.\.$/.test(expr)) return null;
  if (op === '//') return `${indent}${target} = math.floor(${target} / (${expr}))${comment}`;
  return `${indent}${target} = ${target} ${op} (${expr})${comment}`;
}

function convertScript(source, counts, scriptName, api, options) {
  // Fixes for single games' own scripts (lib/gamepatches.js).
  let text = stepOn(options, 'gamePatches') ? gamepatches.apply(source, counts.gamePatches, options.gameFixes) : source;
  let changed = text !== source;
  const luau = stepOn(options, 'luau');
  // (task.wait/spawn/delay/defer/cancel get stand-ins in lib/luacompat.js:
  // 2017's spawn and delay pass no arguments and return no thread.)
  // Line by line, outside long strings and long comments.
  const lines = text.split('\n');
  let inLong = false;
  for (let i = 0; luau && i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, '');
    const startsLong = /\[=*\[/.test(line);
    if (!inLong) {
      const expanded = expandCompound(line);
      if (expanded !== null && !startsLong) {
        lines[i] = expanded + (lines[i].endsWith('\r') ? '\r' : '');
        counts.compoundAssignments++;
        changed = true;
      }
    }
    if (inLong) {
      if (/\]=*\]/.test(line)) inLong = false;
    } else if (startsLong && !/\[=*\[[\s\S]*\]=*\]/.test(line)) {
      inLong = true;
    }
  }
  if (changed) text = lines.join('\n');
  // Functions and features newer than 2017 (lib/luacompat.js).
  const compat = luacompat.convertSource(text, {
    api, attributes: counts.attributesInUse, newerProperties: counts.newerProperties,
    lower: luau, standIns: stepOn(options, 'standIns'),
    special: counts.newerClasses.size > 0 ? (given, marked) => newerinstances.rewrite(given, { classes: counts.newerClasses, marked }) : null,
  });
  if (compat.changes.length > 0) {
    text = compat.text;
    changed = true;
    counts.compatScripts++;
    for (const change of compat.changes) counts.compatChanges.set(change, (counts.compatChanges.get(change) || 0) + 1);
  }
  const found = luaulower.leftovers(text);
  if (found.length > 0) counts.luauScripts.push(`${scriptName}: ${found.join(', ')}`);
  return changed ? text : null;
}

// --- Properties ----------------------------------------------------------------

const DROPPED_TYPES = ['OptionalCoordinateFrame', 'UniqueId', 'SecurityCapabilities', 'NetAssetRef', 'SharedString', 'int64'];
// Each removal takes the line break and indent before it, so the file keeps its layout.
const LEAD = '(?:\\r?\\n[ \\t]*)?';
const DROPPED_PROPERTY = new RegExp(`${LEAD}<(${DROPPED_TYPES.join('|')})\\s+name="[^"]*"\\s*(?:/>|>[\\s\\S]*?</\\1>)`, 'g');
// Content properties by the names the 2017 engine reads (tested in it: under
// any other name the value is ignored, so decals, sounds, animations and
// mesh textures were blank). Newer files use ...Content names; places
// converted before this used TextureID for every class, fixed here too.
const IMAGE_NAMES = { TextureContent: 'Texture', TextureID: 'Texture', TextureId: 'Texture' };
const MESH_NAMES = { MeshContent: 'MeshId', MeshID: 'MeshId', TextureContent: 'TextureId', TextureID: 'TextureId' };
const TOOL_NAMES = { TextureContent: 'TextureId', TextureID: 'TextureId' };
const CONTENT_NAMES = {
  Decal: IMAGE_NAMES, Texture: IMAGE_NAMES, ParticleEmitter: IMAGE_NAMES, Trail: IMAGE_NAMES, Beam: IMAGE_NAMES,
  SpecialMesh: MESH_NAMES, FileMesh: MESH_NAMES,
  MeshPart: { MeshContent: 'MeshId', TextureContent: 'TextureID' },
  Tool: TOOL_NAMES, HopperBin: TOOL_NAMES,
  Sound: { AudioContent: 'SoundId', SoundContent: 'SoundId' },
  Animation: { AnimationContent: 'AnimationId' },
  Shirt: { ShirtTemplateContent: 'ShirtTemplate' },
  Pants: { PantsTemplateContent: 'PantsTemplate' },
  ShirtGraphic: { GraphicContent: 'Graphic', TextureID: 'Graphic', TextureContent: 'Graphic' },
  Sky: {
    SkyboxBackContent: 'SkyboxBk', SkyboxDownContent: 'SkyboxDn', SkyboxFrontContent: 'SkyboxFt',
    SkyboxLeftContent: 'SkyboxLf', SkyboxRightContent: 'SkyboxRt', SkyboxUpContent: 'SkyboxUp',
  },
  ScrollingFrame: { TopImageContent: 'TopImage', MidImageContent: 'MidImage', BottomImageContent: 'BottomImage', ImageContent: 'Image' },
  ImageLabel: { ImageContent: 'Image' },
  ImageButton: { ImageContent: 'Image', HoverImageContent: 'HoverImage', PressedImageContent: 'PressedImage' },
  // Newer unions name their geometry asset "Content"; 2017 reads AssetId.
  UnionOperation: { Content: 'AssetId' }, NegateOperation: { Content: 'AssetId' },
};
const OTHER_NAMES = { MeshContent: 'MeshId', TextureContent: 'TextureID', ImageContent: 'Image' };

// IntValue values are int64 in newer files and <int> in 2017. Dropped with
// the other int64 values, every IntValue started at 0: Clone Tycoon 2's walk
// speed (16) and health (100) became 0, so a player who closed the Build menu
// (WalkSpeed = CloneStats.Speed.Value) could not move again.
const INT_VALUE_CLASSES = { IntValue: 'NumberValue', IntConstrainedValue: 'DoubleConstrainedValue' };
const INT32_MIN = -2147483648n;
const INT32_MAX = 2147483647n;
const INT64_ENDS = new Set(['-9223372036854775808', '9223372036854775807']);

// A number the 2017 int cannot hold (the engine would cap it at 2147483647):
// the object becomes the number class of the same name, so a picture's ID
// stays right. The largest and smallest 64-bit numbers are no real values but
// what an overflow left behind (a tycoon's cash to collect): 0. Limits of an
// IntConstrainedValue become the nearest that fits.
// -> { className, props, note } or null when everything fits.
function wideInt(className, props) {
  const ints = /<(int64|int)\s+name="(Value|value|MinValue|MaxValue)">\s*(-?\d+)\s*<\/\1>/g;
  const fits = (text) => BigInt(text) >= INT32_MIN && BigInt(text) <= INT32_MAX;
  const value = ([...props.matchAll(ints)].find((match) => match[2].toLowerCase() === 'value') || [])[3];
  const wide = value !== undefined && !fits(value) && !INT64_ENDS.has(value);
  const notes = wide ? [`${value} is too big for a 2017 ${className}: now a ${INT_VALUE_CLASSES[className]}`] : [];
  const out = props.replace(ints, (match, type, name, text) => {
    if (wide) return `<double name="${name}">${text}</double>`;
    if (fits(text)) return match;
    const nearest = name.toLowerCase() === 'value' ? 0n : BigInt(text) > 0n ? INT32_MAX : INT32_MIN;
    notes.push(`${name} ${text} is too big for 2017: now ${nearest}`);
    return `<int name="${name}">${nearest}</int>`;
  });
  return notes.length > 0 ? { className: wide ? INT_VALUE_CLASSES[className] : className, props: out, note: notes.join('; ') } : null;
}

// CharacterMesh IDs are plain numbers in 2017 (<int>); newer files use int64
// (dropped below) or Content for the textures.
const CHARACTER_MESH_IDS = { MeshId: 'MeshId', BaseTextureId: 'BaseTextureId', OverlayTextureId: 'OverlayTextureId', BaseTextureContent: 'BaseTextureId', OverlayTextureContent: 'OverlayTextureId', MeshContent: 'MeshId' };

// Unions about this full of their box get box collision when no shape could
// be made from their mesh (see convertProperties).
const BOX_COLLISION_FILL = 0.75;

// Part materials the 2017 engine lacks (newer, or terrain-only) -> nearest it has.
const MATERIALS_2017 = new Set([256, 272, 288, 512, 528, 784, 800, 816, 832, 848, 864, 880, 1040, 1056, 1072, 1088, 1280, 1296, 1312, 1536]);
const MATERIAL_MAP = {
  788: 800, 804: 800, 820: 816, 836: 816, 896: 800, 912: 1296, 1284: 1280, 1328: 1296, 1344: 1296, 1360: 1296,
  1376: 816, 1392: 1296, 1552: 1536, 1568: 272, 1584: 272,
};
function material2017(value, api) {
  const n = Number(value);
  const materials = api && api.enum('Material') ? new Set(api.enum('Material').values()) : MATERIALS_2017;
  if (materials.has(n)) return n;
  return MATERIAL_MAP[n] !== undefined && materials.has(MATERIAL_MAP[n]) ? MATERIAL_MAP[n] : 256;
}
const SCRIPT_CLASSES = new Set(['Script', 'LocalScript', 'ModuleScript']);

// Body colours. Newer files hold them as Color3 values (HeadColor3...), and
// 2017 reads only BrickColor numbers (HeadColor...), so every figure of such a
// file got the engine's own yellow, green and blue. They become the nearest
// BrickColor. The list: every BrickColor of the 2017 server, number:color.
const BRICK_COLORS = `
  1:f2f3f3 2:a1a5a2 3:f9e999 5:d7c59a 6:c2dab8 9:e8bac8 11:80bbdb 12:cb8442 18:cc8e69 21:c4281c 22:c470a0 23:0d69ac
  24:f5cd30 25:624732 26:1b2a35 27:6d6e6c 28:287f47 29:a1c48c 36:f3cf9b 37:4b974b 38:a05f35 39:c1cade 40:ececec
  41:cd544b 42:c1dff0 43:7bb6e8 44:f7f18d 45:b4d2e4 47:d9856c 48:84b68d 49:f8f184 50:ece8de 100:eec4b6 101:da867a
  102:6e99ca 103:c7c1b7 104:6b327c 105:e29b40 106:da8541 107:008f9c 108:685c43 110:435493 111:bfb7b1 112:6874ac
  113:e4adc8 115:c7d23c 116:55a5af 118:b7d7d5 119:a4bd47 120:d9e4a7 121:e7ac58 123:d36f4c 124:923978 125:eab892
  126:a5a5cb 127:dcbc81 128:ae7a59 131:9ca3a8 133:d5733d 134:d8dd56 135:74869d 136:877c90 137:e09864 138:958a73
  140:203a56 141:27462d 143:cfe2f7 145:7988a1 146:958ea3 147:938767 148:575857 149:161d32 150:abadac 151:789082
  153:957977 154:7b2e2f 157:fff67b 158:e1a4c2 168:756c62 176:97695b 178:b48455 179:898788 180:d7a94b 190:f9d62e
  191:e8ab2d 192:694028 193:cf6024 194:a3a2a5 195:4667a4 196:23478b 198:8e4285 199:635f62 200:828a5d 208:e5e4df
  209:b08e44 210:709578 211:79b5b5 212:9fc3e9 213:6c81b7 216:8f4c2a 217:7c5c46 218:96709f 219:6b629b 220:a7a9ce
  221:cd6298 222:e4adc8 223:dc9095 224:f0d5a0 225:ebb87f 226:fdea8d 232:7dbbdd 268:342b75 301:506d54 302:5b5d69
  303:0010b0 304:2c651d 305:527cae 306:335882 307:102adc 308:3d1585 309:348e40 310:5b9a4c 311:9fa1ac 312:592259
  313:1f801d 314:9fadc0 315:0989cf 316:7b007b 317:7c9c6b 318:8aab85 319:b9c4b1 320:cacbd1 321:a75e9b 322:7b2f7b
  323:94be81 324:a8bd99 325:dfdfde 327:970000 328:b1e5a6 329:98c2db 330:ff98dc 331:ff5959 332:750000 333:efb838
  334:f8d96d 335:e7e7ec 336:c7d4e4 337:ff9494 338:be6862 339:562424 340:f1e7c7 341:fef3bb 342:e0b2d0 343:d490bd
  344:965555 345:8f4c2a 346:d3be96 347:e2dcbc 348:edeaea 349:e9dada 350:883e3e 351:bc9b5d 352:c7ac78 353:cabfa3
  354:bbb3b2 355:6c584b 356:a0844f 357:958988 358:aba89e 359:af9483 360:966766 361:564236 362:7e683f 363:69665c
  364:5a4c42 365:6a3909 1001:f8f8f8 1002:cdcdcd 1003:111111 1004:ff0000 1005:ffaf00 1006:b480ff 1007:a34b4b
  1008:c1be42 1009:ffff00 1010:0000ff 1011:002060 1012:2154b9 1013:04afec 1014:aa5500 1015:aa00aa 1016:ff66cc
  1017:ffaf00 1018:12eed4 1019:00ffff 1020:00ff00 1021:3a7d15 1022:7f8e64 1023:8c5b9f 1024:afddff 1025:ffc9c9
  1026:b1a7ff 1027:9ff3e9 1028:ccffcc 1029:ffffcc 1030:ffcc99 1031:6225d1 1032:ff00bf
`.trim().split(/\s+/).map((entry) => {
    const [number, hex] = entry.split(':');
    return [Number(number), parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4), 16)];
  });
const BODY_COLOR = /<Color3\s+name="((?:Head|Torso|LeftArm|RightArm|LeftLeg|RightLeg)Color)3">\s*<R>([^<]*)<\/R>\s*<G>([^<]*)<\/G>\s*<B>([^<]*)<\/B>\s*<\/Color3>/g;

function nearestBrickColor(rgb) {
  let best = 194;
  let distance = Infinity;
  for (const [number, ...brick] of BRICK_COLORS) {
    const d = brick.reduce((sum, part, k) => sum + Math.abs(part - rgb[k] * 255), 0);
    if (d < distance) { best = number; distance = d; }
  }
  return best;
}

function brickBodyColors(props, counts) {
  return props.replace(BODY_COLOR, (match, name, ...rest) => {
    const rgb = rest.slice(0, 3).map(Number);
    if (props.includes(`name="${name}"`) || rgb.some(Number.isNaN)) return match;
    counts.bodyColors++;
    return `<int name="${name}">${nearestBrickColor(rgb)}</int>`;
  });
}

// Collision groups. Newer files keep the place's groups in Workspace's
// CollisionGroupData: version 1, their number, then per group its ID, the
// size of its mask (4), the mask (which groups it collides with) and its name
// after a length byte. 2017 has the same groups as text, CollisionGroups:
// "name^id^mask" joined by "\\". Without them every part is in "Default".
// -> the text, or null (only "Default", or not readable).
function collisionGroupsText(data) {
  const groups = [];
  let p = 2;
  if (data.length < 2 || data[0] !== 1) return null;
  for (let i = 0; i < data[1]; i++) {
    const end = p + 7 + (p + 6 < data.length ? data[p + 6] : 0);
    if (data[p + 1] !== 4 || end > data.length) return null;
    const name = data.toString('latin1', p + 7, end);
    if (/[\\^]/.test(name)) return null;
    groups.push(`${name}^${data[p]}^${data.readInt32LE(p + 2)}`);
    p = end;
  }
  return groups.length > 1 ? groups.join('\\') : null;
}

// Whether a part's longest side is under 3 studs.
function smallPart(props) {
  const size = /<Vector3\s+name="[sS]ize">\s*<X>([^<]+)<\/X>\s*<Y>([^<]+)<\/Y>\s*<Z>([^<]+)<\/Z>/.exec(props);
  return Boolean(size) && Math.max(Number(size[1]), Number(size[2]), Number(size[3])) < 3;
}

function convertProperties(className, props, options, counts) {
  let out = props;
  // Text (a script's, or a string's) is none of these properties, whatever it holds.
  const texts = [];
  out = out.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, (text) => `<![CDATA[${texts.push(text) - 1}]]>`);
  const api = options.api || null;

  // 2017 unions carry their geometry in ChildData/MeshData or load it from
  // AssetId; newer ones keep it only in shared strings (ChildData2/MeshData2).
  // Their mesh is written the way 2017 reads it (lib/unionmesh.js), and one
  // without collision data gets a shape made from it.
  let ownShape;
  if ((className === 'UnionOperation' || className === 'NegateOperation')
    && !/<Content\s+name="(?:AssetId|Content)">\s*<ur[il]>[^<]*\d/.test(out)) {
    const info = unionshapes.unionInfo(out, options.boxCollisionKeys);
    const inside = [...out.matchAll(/<BinaryString\s+name="MeshData">\s*([^<\s][^<]*)/g)].map((match) => match[1].replace(/\s+/g, '')).pop() || '';
    const mesh = options.sharedMeshes.of(info.meshKey, inside);
    if (mesh) {
      if (mesh.value !== inside) {
        out = `<BinaryString name="MeshData">${mesh.value}</BinaryString>${out.replace(/<BinaryString\s+name="MeshData">[^<]*<\/BinaryString>/g, '')}`;
        counts.unionMeshes++;
      }
      if (className === 'UnionOperation' && stepOn(options, 'unionShapes') && unionshapes.lacksShape(info)) ownShape = mesh.shape();
    } else if (inside === '' && /<SharedString\s+name="(?:ChildData2|MeshData2)">/.test(out) && !/<BinaryString\s+name="ChildData">\s*[^<\s]/.test(out)) counts.newCsg++;
  }

  // Union collision. The 2017 engine loads a union's asset only to draw it;
  // collision comes from its PhysicsData, which newer files keep elsewhere
  // (PhysicalConfigData) and 2017-era copies often lack: such unions are
  // drawn but walked and fallen through. A union Roblox gives box collision
  // (PhysicalConfigData "CSGPHS" BLOCK, which 2017 reads) gets that box. Any
  // other gets a shape made from its mesh (options.unionShapes,
  // lib/unionshapes.js), as does a union an earlier conversion gave a box
  // although it is not one. Only when no shape could be made does a union
  // about as full as its box (UnscaledVolume / InitialSize) get box collision:
  // newer files often give the box's volume, so this rule alone made arches,
  // frames and hollow unions solid boxes.
  // A newer file's own collision data comes first, for a union and for a
  // MeshPart, which 2017 would give its box. Not for one that is small or does
  // not collide: every player downloads the shapes when joining (a game with
  // its pets in ReplicatedStorage has 27 MB of them, and a fifth that matters).
  let given = null;
  const plain = className === 'MeshPart' && (/<bool\s+name="CanCollide">\s*false/.test(out) || smallPart(out));
  if (!plain && (className === 'UnionOperation' || className === 'MeshPart') && stepOn(options, 'unionShapes') && /"PhysicalConfigData"/.test(out)) {
    const info = unionshapes.unionInfo(out, options.boxCollisionKeys);
    if (info.physics === '' && /"InitialSize"/.test(out)) given = options.sharedMeshes.collision(info.configKey);
    if (given) {
      out = `<BinaryString name="PhysicsData">${given}</BinaryString>${out.replace(/<BinaryString\s+name="PhysicsData">[^<]*<\/BinaryString>/g, '')}`;
      counts.shapes++;
    }
  }
  if (className === 'UnionOperation' && !given) {
    const info = unionshapes.unionInfo(out, options.boxCollisionKeys);
    const shape = ownShape || (stepOn(options, 'unionShapes') && options.unionShapes && unionshapes.wantsShape(info) ? options.unionShapes.get(info.assetId) : undefined);
    const box = info.physics === '' && (info.sourceBox || (info.fill !== null && info.fill >= BOX_COLLISION_FILL));
    const physics = shape || (box ? unionshapes.BLOCK_PHYSICS : null);
    if (physics) {
      out = out.replace(/(?:\r?\n[ \t]*)?<BinaryString\s+name="PhysicsData">[^<]*<\/BinaryString>/g, '');
      out = out.replace(/(\r?\n[ \t]*)?(<\/?[A-Za-z]+[\s>])/, (match, lead, tag) => `${lead || ''}<BinaryString name="PhysicsData">${physics}</BinaryString>${lead || ''}${tag}`);
      if (shape) counts.unionShapes++;
      else if (info.sourceBox) counts.unionBoxes++;
      else counts.unionCollision++;
    }
  }

  // FilteringEnabled. Newer files leave it out (it is always on now) and the
  // 2017 engine then runs the game with it off: every player's local changes
  // (a menu script moving the lobby, a gun's effects) reach the server and
  // all the other players. Games made since 2018 expect it on. Files from a
  // 2017-era Studio always have it and keep their setting.
  if (className === 'Workspace' && stepOn(options, 'filteringEnabled') && !/<bool\s+name="FilteringEnabled">/.test(out)) {
    const before = out;
    out = out.replace(/(\r?\n[ \t]*)?(<\/?[A-Za-z]+[\s>])/, (match, lead, tag) => `${lead || ''}<bool name="FilteringEnabled">true</bool>${lead || ''}${tag}`);
    if (out !== before) counts.filteringEnabled++;
  }
  // The PGS physics solver, the same way. Since about 2018 it is the only
  // solver and files leave the setting out; the 2017 engine then runs its
  // older solver, in which VectorForce, Torque and the other newer
  // constraints do nothing (Jailbreak's cars, which run on them, would not
  // move). It cannot be changed by a script, only in the place file.
  if (className === 'Workspace' && stepOn(options, 'pgsSolver') && !/<bool\s+name="PGSPhysicsSolverEnabled">/.test(out)) {
    const before = out;
    out = out.replace(/(\r?\n[ \t]*)?(<\/?[A-Za-z]+[\s>])/, (match, lead, tag) => `${lead || ''}<bool name="PGSPhysicsSolverEnabled">true</bool>${lead || ''}${tag}`);
    if (out !== before) counts.pgsSolver++;
  }
  // StreamingEnabled. 2017 has an early streaming that newer games' scripts
  // do not expect: they wait for far-away parts that never arrive (Clone
  // Tycoon 2's tycoons). Off, every player gets the whole map.
  if (className === 'Workspace' && stepOn(options, 'streaming') && /<bool\s+name="StreamingEnabled">true<\/bool>/.test(out)) {
    out = out.replace(/<bool\s+name="StreamingEnabled">true<\/bool>/, '<bool name="StreamingEnabled">false</bool>');
    counts.streaming++;
  }

  if (className === 'Workspace' && !/<string\s+name="CollisionGroups">/.test(out)) {
    out = out.replace(/<BinaryString\s+name="CollisionGroupData">\s*(?:<!\[CDATA\[)?([^<\]]+)(?:\]\]>)?\s*<\/BinaryString>/, (match, body) => {
      const text = collisionGroupsText(Buffer.from(body.replace(/\s+/g, ''), 'base64'));
      if (text === null) return match;
      counts.collisionGroups = text.split('\\').length;
      return `<string name="CollisionGroups">${xmlEscape(text)}</string>`;
    });
  }

  // ContentId (2024) is the old Content type renamed.
  out = out.replace(/<ContentId(\s[^>]*)>([\s\S]*?)<\/ContentId>/g, (match, attrs, body) => {
    counts.contentIds++;
    return `<Content${attrs}>${body}</Content>`;
  });
  // Content that points at an object rather than an address: nothing to load.
  out = out.replace(/(?:\r?\n[ \t]*)?<Content\s+name="[^"]*">\s*<(?:Ref|Object)>[\s\S]*?<\/(?:Ref|Object)>\s*<\/Content>/g, () => {
    counts.droppedProperties++;
    return '';
  });
  // <uri> is the newer spelling of <url>; then fix the address itself.
  const assetLinks = stepOn(options, 'assetLinks');
  out = out.replace(/<(url|uri)>([^<]*)<\/\1>/g, (match, tag, value) => {
    const converted = assetLinks ? convertUrl(xmlUnescape(value), options, counts) : null;
    if (converted === null) {
      if (tag === 'url') return match;
      counts.contentIds++;
      return `<url>${value}</url>`;
    }
    return `<url>${xmlEscape(converted)}</url>`;
  });
  // Property names the 2017 engine reads. When both names are there, the
  // one 2017 reads is kept and the other dropped.
  const names = CONTENT_NAMES[className] || OTHER_NAMES;
  for (const [from, to] of Object.entries(names)) {
    const fromTag = new RegExp(`(?:\\r?\\n[ \\t]*)?<Content\\s+name="${from}">[\\s\\S]*?<\\/Content>`);
    if (!fromTag.test(out)) continue;
    counts.contentIds++;
    if (new RegExp(`<Content\\s+name="${to}">`).test(out)) out = out.replace(fromTag, '');
    else out = out.replace(new RegExp(`<Content\\s+name="${from}">`), `<Content name="${to}">`);
  }
  if (className === 'CharacterMesh') {
    out = out.replace(/<(int64|int|Content)\s+name="(\w+)">([\s\S]*?)<\/\1>/g, (match, type, name, body) => {
      const to = CHARACTER_MESH_IDS[name];
      if (!to) return match;
      const id = type === 'Content' ? (/rbxassetid:\/\/(\d+)|[?&]id=(\d+)/i.exec(body) || []).slice(1).find(Boolean) : body.trim();
      if (type === 'int' && to === name) return match;
      counts.contentIds++;
      if (!/^\d{1,16}$/.test(String(id || ''))) return '';
      if (bigids.isBig(Number(id))) bigids.note([id]);
      return `<int name="${to}">${bigids.standIn(id)}</int>`;
    });
  }
  if (INT_VALUE_CLASSES[className]) {
    out = out.replace(/<int64\s+name="(\w+)">\s*(-?\d+)\s*<\/int64>/g, (match, name, value) => {
      if (name === 'SourceAssetId') return match;
      counts.intValues++;
      return `<int name="${name}">${value}</int>`;
    });
  }
  if (className === 'BodyColors') out = brickBodyColors(out, counts);
  // WeldConstraint (new in 2017): newer files name its ends Part0Internal and
  // Part1Internal, and keep Enabled as the lowest bit of State. 2017 read
  // neither, so every weld was empty and the parts fell off.
  if (className === 'WeldConstraint' && /<Ref\s+name="Part[01]Internal">/.test(out)) {
    counts.weldConstraints++;
    for (const end of ['Part0', 'Part1']) {
      const own = new RegExp(`<Ref\\s+name="${end}">`).test(out);
      out = out.replace(new RegExp(`((?:\\r?\\n[ \\t]*)?)<Ref\\s+name="${end}Internal">([^<]*)</Ref>`), own ? '' : `$1<Ref name="${end}">$2</Ref>`);
    }
    if (!/<bool\s+name="Enabled">/.test(out)) out = out.replace(/<int\s+name="State">\s*\d*[02468]\s*<\/int>/, '<bool name="Enabled">false</bool>');
  }
  out = out.replace(/<token\s+name="Material">(\d+)<\/token>/, (match, value) => {
    const mapped = material2017(value, api);
    if (mapped === Number(value)) return match;
    counts.materials++;
    return `<token name="Material">${mapped}</token>`;
  });

  // FontFace -> Font; a Font past the 2017 list (0-15) takes the FontFace's.
  const face = /<Font\s+name="FontFace">([\s\S]*?)<\/Font>/.exec(out);
  out = out.replace(/<token\s+name="Font">(\d+)<\/token>/, (match, value) => {
    if (Number(value) <= 15 && fontFor(Number(value), api) === Number(value)) return match;
    counts.fonts++;
    return `<token name="Font">${face ? fontEnum(face[1], api) : fontFor(Number(value) <= 15 ? Number(value) : 3, api)}</token>`;
  });
  out = out.replace(/(\r?\n[ \t]*)?<Font\s+name="FontFace">([\s\S]*?)<\/Font>/g, (match, lead, body) => {
    counts.fonts++;
    if (/<token\s+name="Font">/.test(out)) return '';
    return `${lead || ''}<token name="Font">${fontEnum(body, api)}</token>`;
  });

  if (options.sharedTags && options.sharedTags.size > 0) {
    out = out.replace(/<SharedString\s+name="Tags">\s*([^<]*?)\s*<\/SharedString>/, (match, key) => {
      if (!options.sharedTags.has(key)) return match;
      counts.tags++;
      return `<BinaryString name="Tags">${options.sharedTags.get(key)}</BinaryString>`;
    });
  }
  out = out.replace(DROPPED_PROPERTY, () => {
    counts.droppedProperties++;
    return '';
  });
  out = out.replace(/(?:\r?\n[ \t]*)?<BinaryString\s+name="AttributesSerialize">[\s\S]*?<\/BinaryString>/g, (match) => {
    if (!/<BinaryString\s+name="AttributesSerialize">\s*<\/BinaryString>/.test(match)) counts.attributes++;
    return '';
  });

  // Terrain saved by newer Studio (shoreline cells) -> the format 2016-2018 read.
  if (className === 'Terrain') {
    out = out.replace(/(<BinaryString\s+name="SmoothGrid">)([^<]*)(<\/BinaryString>)/, (match, open, body, close) => {
      const grid = oldSmoothGrid(Buffer.from(body.replace(/\s+/g, ''), 'base64'));
      if (!grid) return match;
      counts.terrainCells += grid.changed;
      return `${open}${grid.data.toString('base64')}${close}`;
    });
  }

  // Engines older than 2017 (2016) have no TextSize (the FontSize list
  // instead) and no AnchorPoint: the nearest FontSize, and the anchor folded
  // into Position (Position - AnchorPoint * Size, exact for scale and offset).
  if (api && Number(api.engine) < 2017) {
    out = out.replace(/(\r?\n[ \t]*)?<float\s+name="TextSize">([^<]*)<\/float>/, (match, lead, value) => {
      counts.oldGui++;
      if (/<token\s+name="FontSize">/.test(out)) return '';
      return `${lead || ''}<token name="FontSize">${fontSizeFor(Number(value))}</token>`;
    });
    const anchor = /(?:\r?\n[ \t]*)?<Vector2\s+name="AnchorPoint">\s*<X>([^<]*)<\/X>\s*<Y>([^<]*)<\/Y>\s*<\/Vector2>/.exec(out);
    if (anchor) {
      const [ax, ay] = [Number(anchor[1]) || 0, Number(anchor[2]) || 0];
      const udim2 = (name) => {
        const m = new RegExp(`<UDim2\\s+name="${name}">\\s*<XS>([^<]*)</XS>\\s*<XO>([^<]*)</XO>\\s*<YS>([^<]*)</YS>\\s*<YO>([^<]*)</YO>\\s*</UDim2>`).exec(out);
        return m ? m.slice(1, 5).map(Number) : null;
      };
      const position = udim2('Position') || [0, 0, 0, 0];
      const size = udim2('Size') || [0, 0, 0, 0];
      out = out.replace(anchor[0], '');
      if (ax !== 0 || ay !== 0) {
        const moved = [position[0] - ax * size[0], position[1] - ax * size[1], position[2] - ay * size[2], position[3] - ay * size[3]];
        const xml = `<UDim2 name="Position"><XS>${moved[0]}</XS><XO>${Math.round(moved[1])}</XO><YS>${moved[2]}</YS><YO>${Math.round(moved[3])}</YO></UDim2>`;
        if (/<UDim2\s+name="Position">/.test(out)) out = out.replace(/<UDim2\s+name="Position">[\s\S]*?<\/UDim2>/, xml);
        else out = out.replace(/(\r?\n[ \t]*)?(<\/?[A-Za-z]+[\s>])/, (match, lead, tag) => `${lead || ''}${xml}${lead || ''}${tag}`);
        counts.oldGui++;
      }
    }
  }

  // UIAspectRatioConstraint.AspectRatio must be above 0 in 2017: one at 0
  // stops the whole file from loading, in Studio and on the game server
  // ("AspectRatio set to a non-positive value"; Build A Boat for Treasure has
  // 102). 1 is Roblox's default.
  if (className === 'UIAspectRatioConstraint') {
    const before = out;
    out = out.replace(/(<float\s+name="AspectRatio">)([^<]*)(<\/float>)/, (match, open, value, close) => (Number(value) > 0 ? match : `${open}1${close}`));
    // Newer files leave the default (1) out, and 2017 then refuses the place
    // the same way (6 places of the corpus).
    if (!/<float\s+name="AspectRatio">/.test(out)) {
      out = out.replace(/(\r?\n[ \t]*)?(<\/?[A-Za-z]+[\s>])/, (match, lead, tag) => `${lead || ''}<float name="AspectRatio">1</float>${lead || ''}${tag}`);
      if (!/<float\s+name="AspectRatio">/.test(out)) out = `<float name="AspectRatio">1</float>${out}`;
    }
    if (out !== before) counts.aspectRatios++;
  }

  if (texts.length > 0) out = out.replace(/<!\[CDATA\[(\d+)\]\]>/g, (match, i) => texts[i]);
  if (SCRIPT_CLASSES.has(className)) {
    const name = xmlUnescape((/<string\s+name="Name">([^<]*)<\/string>/.exec(out) || [])[1] || className);
    out = out.replace(/(<ProtectedString\s+name="Source">)([\s\S]*?)(<\/ProtectedString>)/, (match, open, body, close) => {
      const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(body);
      if (cdata && !cdata[1].includes(']]>')) {
        const converted = convertScript(cdata[1], counts, name, api, options);
        return converted === null ? match : `${open}<![CDATA[${converted}]]>${close}`;
      }
      if (body.includes('<![CDATA[')) return match;
      const converted = convertScript(xmlUnescape(body), counts, name, api, options);
      return converted === null ? match : `${open}${xmlEscape(converted).replace(/\r/g, '&#13;')}${close}`;
    });
  }
  return out;
}

// --- Whole file ------------------------------------------------------------------

// Part classes of the engine: BasePart and every class under it (API dump),
// or the usual ones without a dump.
const USUAL_PARTS = ['Part', 'WedgePart', 'CornerWedgePart', 'TrussPart', 'MeshPart', 'UnionOperation', 'NegateOperation',
  'SpawnLocation', 'Seat', 'VehicleSeat', 'SkateboardPlatform', 'Terrain'];
const partClasses = new Map(); // engine -> Set
function partClassesOf(api) {
  const key = api ? api.engine : '';
  if (!partClasses.has(key)) {
    const set = new Set();
    if (api) for (const name of api.classes.keys()) if (api.isA(name, 'BasePart')) set.add(name);
    partClasses.set(key, set.size > 0 ? set : new Set(USUAL_PARTS));
  }
  return partClasses.get(key);
}

// Objects the 2017 engine allows only under certain parents. It refuses the
// whole place when one is elsewhere ("Attachments must be parented by a
// PartInstance", "team must be a child of the Teams service"), and newer
// Studio allows more (an attachment inside another, e.g. in R15 rigs). Such
// an object becomes a Folder of the same name, so the place loads and
// scripts still find it; its children stay in it.
// Newer classes 2017 would skip with everything inside, as the nearest class
// it has: an Actor (parallel Luau, 2021) is a Model holding scripts that games
// find by name (Defenders Legacy's zone workers); a ViewportFrame a Frame
// without its picture, which menus still reach into.
// An IntersectOperation is a union by another rule: its asset or mesh is one.
const CLASS_STANDINS = new Map([['Actor', 'Model'], ['WorldModel', 'Model'], ['ViewportFrame', 'Frame'], ['IntersectOperation', 'UnionOperation']]);

// Wrapping lists: 2017's UIListLayout has no Wraps, so its items ran on in
// one line. They become UIGridLayouts whose cells take the size of the first
// shown item (set by this script, as games add and show items while playing;
// hidden templates are left out, as layouts leave them out).
function wrapScriptItem(n) {
  const source = 'local layout = script.Parent local frame = layout.Parent '
    + 'local function fit() for _, c in ipairs(frame:GetChildren()) do if c:IsA("GuiObject") and c.Visible then if layout.CellSize ~= c.Size then layout.CellSize = c.Size end return end end end '
    + 'local function watch(c) if c:IsA("GuiObject") then c.Changed:connect(function(p) if p == "Visible" or p == "Size" then fit() end end) end fit() end '
    + 'frame.ChildAdded:connect(watch) frame.ChildRemoved:connect(fit) for _, c in ipairs(frame:GetChildren()) do watch(c) end';
  return `<Item class="LocalScript" referent="RBX2017WRAP${n}"><Properties><bool name="Disabled">false</bool><string name="Name">__2017Wrap</string>`
    + `<ProtectedString name="Source"><![CDATA[${source}]]></ProtectedString></Properties></Item>`;
}

function misplaced(className, parentClass, api) {
  if (className === 'Attachment') return !partClassesOf(api).has(parentClass);
  if (className === 'Team') return parentClass !== 'Teams';
  return false;
}

// Newer chat. A place may carry its own copy of Roblox's chat system in the
// Chat service; newer copies (since about 2019, recognisable by their
// ChatLocalization) need what 2017 lacks (if-then-else expressions, utf8,
// LocalizationService, VoiceChatService), so the game had no working chat.
// The Chat service's own children are then set aside (renamed, scripts
// disabled), and the 2017 server installs its own chat, as for any game
// without a copy. Older or partial copies (e.g. only ChatSettings) stay.
function hasNewerChat(input) {
  const open = [];
  for (const piece of pieces(input)) {
    const text = piece.toString('latin1');
    for (const match of text.matchAll(/<!\[CDATA\[[\s\S]*?\]\]>|<Item\s+class="([^"]+)"[^>]*>|<\/Item>|<string\s+name="Name">([^<]*)<\/string>/g)) {
      if (match[0].startsWith('<![')) continue;
      if (match[1] !== undefined) { open.push({ className: match[1], named: false, name: '' }); continue; }
      if (match[0] === '</Item>') { open.pop(); continue; }
      const top = open[open.length - 1];
      if (!top || top.named) continue;
      top.named = true;
      top.name = match[2];
      // Inside a copy set aside before (a ChatLocalization can sit deeper
      // than the Chat service's own children): nothing more to do.
      if (match[2] === 'ChatLocalization' && open.some((item) => item.className === 'Chat')
        && !open.some((item) => item.name.endsWith(SET_ASIDE))) return true;
    }
  }
  return false;
}

// A copy of Roblox's own UI scripts (TopBar, Modules.PlayerlistModule,
// BackpackScript...) that place-saving tools took from CoreGui and put in
// StarterGui as a ScreenGui named RobloxGui. On Roblox these never ran from
// there; on 2017 they would run as the game's own scripts, next to the 2017
// topbar, backpack and player list (twice of each, and the newer copies
// fail). -> the referents of that ScreenGui and everything in it.
function dumpedCoreGui(input) {
  const open = [];
  const found = new Set();
  for (const piece of pieces(input)) {
    const text = piece.toString('latin1');
    for (const match of text.matchAll(/<!\[CDATA\[[\s\S]*?\]\]>|<Item\s+class="([^"]+)"([^>]*)>|<\/Item>|<string\s+name="Name">([^<]*)<\/string>/g)) {
      if (match[0].startsWith('<![')) continue;
      if (match[1] !== undefined) {
        const referent = (/referent="([^"]+)"/.exec(match[2]) || [])[1];
        const owner = open.find((item) => item.candidate);
        if (owner && referent) owner.inside.push(referent);
        open.push({ className: match[1], referent, named: false, candidate: false, inside: [], core: false });
        continue;
      }
      if (match[0] === '</Item>') {
        const item = open.pop();
        if (item && item.candidate && item.core) {
          found.add(item.referent);
          for (const referent of item.inside) found.add(referent);
        }
        continue;
      }
      const top = open[open.length - 1];
      if (!top || top.named) continue;
      top.named = true;
      const parent = open[open.length - 2];
      if (top.className === 'ScreenGui' && match[3] === 'RobloxGui' && parent && parent.className === 'StarterGui' && top.referent) top.candidate = true;
      if (parent && parent.candidate && ['Modules', 'TopBar', 'CoreScripts'].includes(match[3])) parent.core = true;
    }
  }
  return found;
}

// Localization tables. Newer games get their text through
// LocalizationTable:GetTranslator(locale):FormatByKey(key) (2018); the 2017
// engine has no GetTranslator, and its clients do not even get the tables
// (LocalizationService's contents), so games like Jailbreak stopped loading
// their shops and menus. Each table's English text goes into a ModuleScript
// in ReplicatedStorage (LOCALIZATION_FOLDER), which the GetTranslator
// stand-in of lib/luacompat.js reads.
const LOCALIZATION_FOLDER = 'LocalizationTables (2017)';

function localizationTables(input) {
  const tables = new Map(); // name -> { key: English text }
  let present = false;
  for (const piece of pieces(input)) {
    const text = piece.toString('latin1');
    if (text.includes(`<string name="Name">${LOCALIZATION_FOLDER}</string>`)) present = true;
    for (const match of text.matchAll(/<Item\s+class="LocalizationTable"[^>]*>\s*<Properties>([\s\S]*?)<\/Properties>/g)) {
      const name = xmlUnescape((/<string\s+name="Name">([^<]*)<\/string>/.exec(match[1]) || [])[1] || '');
      const contents = /<string\s+name="Contents">([\s\S]*?)<\/string>/.exec(match[1]);
      if (!name || !contents || tables.has(name)) continue;
      let entries;
      try {
        entries = JSON.parse(xmlUnescape(contents[1]));
      } catch (error) {
        continue;
      }
      if (!Array.isArray(entries)) continue;
      const strings = {};
      for (const entry of entries) {
        if (entry && typeof entry.key === 'string' && entry.key !== '' && typeof entry.source === 'string') strings[entry.key] = entry.source;
      }
      if (Object.keys(strings).length > 0) tables.set(name, strings);
    }
  }
  return present ? new Map() : tables;
}

// A Lua string literal of text whose characters below 256 are bytes (the
// file is read as Latin-1, so UTF-8 text arrives as its bytes).
function luaString(text) {
  let out = '"';
  for (const char of text) {
    const code = char.codePointAt(0);
    const bytes = code > 255 ? [...Buffer.from(char, 'utf8')] : [code];
    for (const b of bytes) {
      if (b === 0x5c) out += '\\\\';
      else if (b === 0x22) out += '\\"';
      else if (b === 0x0a) out += '\\n';
      else if (b >= 0x20 && b < 0x7f) out += String.fromCharCode(b);
      else out += `\\${String(b).padStart(3, '0')}`;
    }
  }
  return `${out}"`;
}

// The folder of ModuleScripts (XML Items) for ReplicatedStorage.
function localizationFolder(tables) {
  let n = 0;
  const modules = [...tables].map(([name, strings]) => {
    const source = `return {\n${Object.entries(strings).map(([key, value]) => `[${luaString(key)}] = ${luaString(value)},`).join('\n')}\n}\n`;
    n++;
    return `<Item class="ModuleScript" referent="RBX2017LOCALIZATION${n}"><Properties><string name="Name">${xmlEscape(name)}</string>`
      + `<ProtectedString name="Source">${xmlEscape(source)}</ProtectedString></Properties></Item>`;
  });
  return `<Item class="Folder" referent="RBX2017LOCALIZATION0"><Properties><string name="Name">${LOCALIZATION_FOLDER}</string></Properties>${modules.join('')}</Item>`;
}

// PlayerModule. Newer Roblox gives every player a PlayerModule (camera and
// controls) in PlayerScripts, and games use it, e.g. Jailbreak's cars read
// PlayerModule.ControlModule:GetMoveVector(); the 2017 engine has its own
// camera and control scripts and no PlayerModule, so such modules stopped
// loading. A game whose scripts look for one gets a stand-in in
// StarterPlayerScripts: GetMoveVector from the keys (WASD, arrows) and the
// gamepad's left stick, the rest doing nothing (2017's controls stay).
const PLAYER_MODULE = String.raw`-- Stand-in for the PlayerModule of newer Roblox (added by the 2017 converter).
local PlayerModule = {}
function PlayerModule:GetControls() return require(script.ControlModule) end
function PlayerModule:GetCameras() return require(script.CameraModule) end
return PlayerModule
`;
const CONTROL_MODULE = String.raw`-- Stand-in ControlModule (added by the 2017 converter): the move input only.
local UserInputService = game:GetService("UserInputService")
local Controls = {}
local function down(a, b) return UserInputService:IsKeyDown(a) or UserInputService:IsKeyDown(b) end
function Controls:GetMoveVector()
	local focused = false
	pcall(function() focused = UserInputService:GetFocusedTextBox() ~= nil end)
	if focused then return Vector3.new() end
	local x, z = 0, 0
	if down(Enum.KeyCode.W, Enum.KeyCode.Up) then z = z - 1 end
	if down(Enum.KeyCode.S, Enum.KeyCode.Down) then z = z + 1 end
	if down(Enum.KeyCode.A, Enum.KeyCode.Left) then x = x - 1 end
	if down(Enum.KeyCode.D, Enum.KeyCode.Right) then x = x + 1 end
	pcall(function()
		for _, input in ipairs(UserInputService:GetGamepadState(Enum.UserInputType.Gamepad1)) do
			if input.KeyCode == Enum.KeyCode.Thumbstick1 and input.Position.Magnitude > 0.2 then x, z = input.Position.X, -input.Position.Y end
		end
	end)
	return Vector3.new(x, 0, z)
end
function Controls:GetIsJumping() return UserInputService:IsKeyDown(Enum.KeyCode.Space) end
function Controls:GetActiveController() return nil end
function Controls:Enable() end
function Controls:Disable() end
return Controls
`;

function needsPlayerModule(input) {
  let used = false;
  for (const piece of pieces(input)) {
    const text = piece.toString('latin1');
    if (text.includes('<string name="Name">PlayerModule</string>')) return false;
    if (!used && /PlayerModule/.test(text)) used = /(?:WaitForChild|FindFirstChild)\(\s*(?:&quot;|")PlayerModule(?:&quot;|")|\.PlayerModule\b/.test(text);
  }
  return used;
}

function playerModuleItems() {
  const module = (name, source, children = '') => `<Item class="ModuleScript" referent="RBX2017PLAYERMODULE${name}"><Properties><string name="Name">${name}</string>`
    + `<ProtectedString name="Source">${xmlEscape(source)}</ProtectedString></Properties>${children}</Item>`;
  return module('PlayerModule', PLAYER_MODULE, module('ControlModule', CONTROL_MODULE) + module('CameraModule', 'return {}\n'));
}

// The place's own walk speed and jump power (StarterPlayer, 2018). 2017 has
// neither, and gave everybody 16 and 50. A server script sets them on each
// new character. A speed the game's own scripts set stays, and so does a model
// a script makes somebody's character (that one is in the world already when
// CharacterAdded fires, a new character is not).
// -> { walk, jump } or null when they are 2017's own.
function starterMovement(input) {
  const at = input.indexOf('<Item class="StarterPlayer"', 0, 'latin1');
  if (at < 0) return null;
  const props = input.toString('latin1', at, input.indexOf('</Properties>', at, 'latin1'));
  const read = (name, normal) => {
    const match = new RegExp(`<float\\s+name="${name}">([^<]*)</float>`).exec(props);
    return match && Number.isFinite(Number(match[1])) ? Number(match[1]) : normal;
  };
  const walk = read('CharacterWalkSpeed', 16);
  // Off: the place goes by CharacterJumpHeight instead.
  const jump = /<bool\s+name="CharacterUseJumpPower">false</.test(props) ? 50 : read('CharacterJumpPower', 50);
  return walk === 16 && jump === 50 ? null : { walk, jump };
}

function movementScriptItem({ walk, jump }) {
  const source = `-- This place's walk speed and jump power (added by the 2017 converter).
local function set(character)
	local humanoid = character:FindFirstChildOfClass("Humanoid")
	if not humanoid then return end
	if humanoid.WalkSpeed == 16 then humanoid.WalkSpeed = ${walk} end
	if humanoid.JumpPower == 50 then humanoid.JumpPower = ${jump} end
end
local function watch(player)
	player.CharacterAdded:connect(function(character) if not character.Parent then set(character) end end)
	if player.Character then set(player.Character) end
end
local Players = game:GetService("Players")
Players.PlayerAdded:connect(watch)
for _, player in ipairs(Players:GetPlayers()) do watch(player) end
`;
  return '<Item class="Script" referent="RBX2017MOVEMENT"><Properties><bool name="Disabled">false</bool><string name="Name">__2017Movement</string>'
    + `<ProtectedString name="Source"><![CDATA[${source}]]></ProtectedString></Properties></Item>`;
}

const SET_ASIDE = ' (newer, unused)';
function setAside(props) {
  let out = props.replace(/(<string\s+name="Name">)([^<]*)(<\/string>)/, (match, open, name, close) => `${open}${unsetAside(name)}${SET_ASIDE}${close}`);
  out = out.replace(/<bool\s+name="Disabled">false<\/bool>/, '<bool name="Disabled">true</bool>');
  return out;
}

// A name without the set-aside mark (converters before this one added it
// again on each "Convert again").
function unsetAside(name) {
  let base = name;
  while (base.endsWith(SET_ASIDE)) base = base.slice(0, -SET_ASIDE.length);
  return base;
}

// input: Buffer of an .rbxlx/.rbxmx. options.universeId: the Roblox universe
// the place came from, for rbxgameasset:// names. options.steps: { key: false }
// skips those steps (lib/convertsettings.js lists them).
// -> { output: Buffer, counts, summary: [lines] }
function convertPlace(input, options) {
  options = Object.assign({}, options || {});
  // The engine it is converted for, and that engine's API (lib/apidump.js).
  const api = options.api !== undefined ? options.api : apidump.get(options.engine);
  options.api = api;
  const engine = ENGINE_TARGETS.includes(String(options.engine)) ? String(options.engine) : '2017';
  const head = input.subarray(0, 16).toString('latin1');
  if (head.startsWith('<roblox!')) {
    throw new Error('This is a binary place file (.rbxl): read it into XML first (lib/rbxbinary.js placeXml).');
  }
  if (!/<roblox[\s>]/.test(input.subarray(0, 512).toString('latin1'))) {
    throw new Error('This is not a Roblox XML place or model file (.rbxlx / .rbxmx).');
  }
  const counts = {
    robloxLinks: 0, thumbnails: 0, gameAssets: 0, contentIds: 0, fonts: 0, droppedProperties: 0, weldConstraints: 0, intValues: 0,
    attributes: 0, attributeSets: 0, attributeValues: 0, attributesInUse: false, wrappingLists: 0, sharedStrings: 0, newCsg: 0, compoundAssignments: 0, materials: 0, unionCollision: 0, shapes: 0, unionBoxes: 0, unionShapes: 0, unionMeshes: 0, filteringEnabled: 0, aspectRatios: 0, pgsSolver: 0, streaming: 0, oldGui: 0, terrainCells: 0, gamePatches: new Set(),
    compatScripts: 0, compatChanges: new Map(), madeFolders: new Map(), standIns: new Map(), chatSetAside: 0, coreGuiSetAside: 0, localizationTables: 0, playerModule: false,
    gameAssetNames: new Set(), unsupportedThumbnails: new Set(), luauScripts: [], unknownClasses: new Map(),
    keptLinks: 0, bigNumbers: [], bodyColors: 0, collisionGroups: 0, tags: 0, movement: null, guiScripts: [],
  };
  counts.engine = engine;
  counts.apiDumpMissing = !api || api.fallback;
  const known = api ? new Set(api.classes.keys()) : null;
  // The file's shared strings that hold a union's box collision (they are
  // dropped below, so read them first).
  if (options.boxCollisionKeys === undefined) options.boxCollisionKeys = boxCollisionKeys(input);
  if (stepOn(options, 'gamePatches')) options.gameFixes = options.gameFixes || gamepatches.forPlace(input).scripts;
  if (stepOn(options, 'assetLinks')) options.comparedLinks = comparedLinks(input);
  options.sharedTags = sharedStrings(input, 'Tags');
  options.sharedMeshes = sharedMeshes(input);
  const output = [];
  // Classes of the open <Item>s (as written out), across pieces; a model's
  // top-level items have no parent and are left as they are.
  const openItems = [];
  // Steps turned off (options.steps), by key.
  counts.stepsOff = options.steps ? Object.keys(options.steps).filter((key) => options.steps[key] === false) : [];
  const newerChat = stepOn(options, 'chat') && hasNewerChat(input);
  const setAsideRefs = new Set();
  const coreGuiRefs = stepOn(options, 'coreGui') ? dumpedCoreGui(input) : new Set();
  const translations = stepOn(options, 'localization') ? localizationTables(input) : new Map();
  const playerModule = stepOn(options, 'playerModule') && needsPlayerModule(input);
  const fileAttributes = stepOn(options, 'attributes');
  // Attributes in the file (kept as folders) or set by a script: GetChildren
  // then leaves out the __2017Attributes folders (lib/luacompat.js).
  const usesAttributes = (text) => {
    if (/:SetAttribute\s*\(/.test(text)) return true;
    if (!fileAttributes) return false;
    for (const [, value] of text.matchAll(/AttributesSerialize">\s*(?:<!\[CDATA\[\s*)?([A-Za-z0-9+/=][A-Za-z0-9+/=\s]*)/g)) {
      try { if (attributes.forScripts(attributes.decode(value)).length > 0) return true; } catch (error) { /* unreadable: none are made */ }
    }
    return false;
  };
  counts.attributesInUse = [...pieces(input)].some((piece) => usesAttributes(piece.toString('latin1')));
  // Newer properties the file has: scripts setting them are guarded.
  counts.newerProperties = new Set();
  const standIns = stepOn(options, 'standIns');
  const movement = standIns && !(api && api.member('StarterPlayer', 'CharacterWalkSpeed')) ? starterMovement(input) : null;
  // Server scripts in StarterGui, for the report (by referent); a tool's
  // scripts there run once a player holds the tool.
  const guiScripts = new Set();
  let filtering = false;
  counts.newerInstances = new Map();
  counts.newerClasses = stepOn(options, 'newer') ? newerinstances.classesIn(input, { api, scripts: !options.model }) : new Set();
  if (standIns) for (const piece of pieces(input)) luacompat.newerPropertyNames(piece.toString('latin1'), counts.newerProperties, { api });
  for (const piece of pieces(dropSharedStrings(input, counts))) {
    // Latin-1 keeps every byte as it was; only ASCII markup is touched.
    let text = piece.toString('latin1');
    text = text.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<Item\s+class="([^"]+)"([^>]*)>|<\/Item>/g, (match, className, rest) => {
      if (className === undefined) {
        if (match === '</Item>') openItems.pop();
        return match;
      }
      if (standIns && CLASS_STANDINS.has(className)) {
        const standIn = CLASS_STANDINS.get(className);
        counts.standIns.set(className, standIn);
        openItems.push(standIn);
        return `<Item class="${standIn}"${rest}>`;
      }
      if (openItems.length > 0 && misplaced(className, openItems[openItems.length - 1], api)) {
        counts.madeFolders.set(className, (counts.madeFolders.get(className) || 0) + 1);
        openItems.push('Folder');
        return `<Item class="Folder"${rest}>`;
      }
      if (newerChat && openItems[openItems.length - 1] === 'Chat') {
        const referent = /referent="([^"]+)"/.exec(rest);
        if (referent) setAsideRefs.add(referent[1]);
      }
      // The dumped core UI's ScreenGui becomes a folder (nothing of it shows).
      if (className === 'ScreenGui' && coreGuiRefs.size > 0 && openItems[openItems.length - 1] === 'StarterGui') {
        const referent = /referent="([^"]+)"/.exec(rest);
        if (referent && coreGuiRefs.has(referent[1])) {
          openItems.push('Folder');
          return `<Item class="Folder"${rest}>`;
        }
      }
      if (className === 'Script' && openItems.includes('StarterGui') && !openItems.includes('Tool')) guiScripts.add((/referent="([^"]+)"/.exec(rest) || [])[1]);
      openItems.push(className);
      return match;
    });
    text = replaceItems(text, (match, open, className, original, close) => {
      let props = original;
      const wide = INT_VALUE_CLASSES[className] ? wideInt(className, props) : null;
      if (wide !== null) {
        counts.bigNumbers.push({ referent: (/referent="([^"]+)"/.exec(open) || [])[1], note: wide.note });
        open = open.replace(`class="${className}"`, `class="${wide.className}"`);
        className = wide.className;
        props = wide.props;
      }
      // Studio writes some binary values as CDATA, other tools all of them, or
      // leave the tag empty. Other CDATA (a script's text) is passed over.
      if (props.includes('<BinaryString')) {
        props = props.replace(/<!\[CDATA\[[\s\S]*?\]\]>|(<BinaryString\s+name="[^"]*")(?:\s*(\/>)|>\s*<!\[CDATA\[([A-Za-z0-9+/=\s]*)\]\]>\s*<\/BinaryString>)/g,
          (all, tag, empty, value) => (tag === undefined ? all : `${tag}>${empty ? '' : value}</BinaryString>`));
      }
      if (known !== null && !known.has(className) && !counts.newerClasses.has(className)) counts.unknownClasses.set(className, (counts.unknownClasses.get(className) || 0) + 1);
      // Attributes -> Value objects in a __2017Attributes child (lib/attributes.js).
      let attributeItems = '';
      const [, serialized] = [...props.matchAll(/<!\[CDATA\[[\s\S]*?\]\]>|<BinaryString\s+name="AttributesSerialize">([^<]+)<\/BinaryString>/g)].find((found) => found[1] !== undefined) || [];
      // A model's scale (Model:ScaleTo, 2023) as an attribute for the GetScale stand-in.
      const scale = className === 'Model' ? /<float\s+name="ScaleFactor">([^<]+)<\/float>/.exec(props) : null;
      if (fileAttributes && (serialized || (scale && Number(scale[1]) !== 1))) {
        try {
          const all = serialized ? attributes.decode(serialized) : [];
          if (all.length > 0) counts.attributeSets++;
          const list = attributes.forScripts(all);
          if (scale && Number(scale[1]) !== 1 && Number.isFinite(Number(scale[1]))) list.push({ name: '__2017Scale', type: 'number', value: Number(scale[1]) });
          attributeItems = attributes.items(list);
          counts.attributeValues += list.length;
        } catch (error) {
          // unreadable: dropped as before
        }
      }
      let converted = convertProperties(className, props, options, counts);
      // A ProximityPrompt and the like, for SpecialService (lib/specialservice/fromplace.js).
      if (counts.newerClasses.has(className)) {
        const made = newerinstances.convert(className, open, converted, api);
        counts.newerInstances.set(className, (counts.newerInstances.get(className) || 0) + 1);
        return made.open + made.props + close + made.children + attributeItems;
      }
      // A UIListLayout that wraps (Wraps, 2023) -> a UIGridLayout of the same name.
      if (className === 'UIListLayout' && stepOn(options, 'wrapLists') && /<bool\s+name="Wraps">\s*true\s*<\/bool>/.test(props)) {
        const pad = /<UDim\s+name="Padding">\s*<S>([^<]*)<\/S>\s*<O>([^<]*)<\/O>\s*<\/UDim>/.exec(props);
        const [s, o] = pad ? [pad[1], pad[2]] : ['0', '0'];
        counts.wrappingLists++;
        return open.replace(/class="UIListLayout"/, 'class="UIGridLayout"') + converted
          + `<UDim2 name="CellPadding"><XS>${s}</XS><XO>${o}</XO><YS>${s}</YS><YO>${o}</YO></UDim2><UDim2 name="CellSize"><XS>0</XS><XO>100</XO><YS>0</YS><YO>100</YO></UDim2>`
          + close + attributeItems + wrapScriptItem(counts.wrappingLists);
      }
      const referent = setAsideRefs.size > 0 || coreGuiRefs.size > 0 || guiScripts.size > 0 ? /referent="([^"]+)"/.exec(open) : null;
      if (referent && setAsideRefs.has(referent[1])) {
        converted = setAside(converted);
        counts.chatSetAside++;
      }
      // A set-aside mark added more than once (earlier converters) -> once.
      if (converted.includes(`${SET_ASIDE}${SET_ASIDE}`)) {
        converted = converted.replace(/(<string\s+name="Name">)([^<]*)(<\/string>)/, (m, a, name, b) => (name.endsWith(SET_ASIDE) ? `${a}${unsetAside(name)}${SET_ASIDE}${b}` : m));
      }
      if (referent && coreGuiRefs.has(referent[1])) {
        if (className === 'Folder') converted = setAside(converted);
        else converted = converted.replace(/<bool\s+name="Disabled">false<\/bool>/, '<bool name="Disabled">true</bool>');
        counts.coreGuiSetAside++;
      }
      if (className === 'Workspace') filtering = /<bool\s+name="FilteringEnabled">true<\/bool>/.test(converted);
      if (referent && guiScripts.has(referent[1]) && !/<bool\s+name="Disabled">true<\/bool>/.test(converted)) counts.guiScripts.push({ referent: referent[1] });
      // What goes in as the item's first children.
      let children = attributeItems;
      // The localization tables' text.
      if (className === 'ReplicatedStorage' && translations.size > 0 && counts.localizationTables === 0) {
        counts.localizationTables = translations.size;
        children += localizationFolder(translations);
      }
      if (className === 'StarterPlayerScripts' && playerModule && !counts.playerModule) {
        counts.playerModule = true;
        children += playerModuleItems();
      }
      if (className === 'ServerScriptService' && movement && !counts.movement) {
        counts.movement = movement;
        children += movementScriptItem(movement);
      }
      return converted === original && children === '' && wide === null ? match : open + converted + close + children;
    });
    output.push(Buffer.from(text, 'latin1'));
  }
  if (!filtering) counts.guiScripts = []; // they run then
  options.sharedMeshes.addList(output);
  nameObjects(output, [...counts.bigNumbers, ...counts.guiScripts]);
  return { output: output.length === 1 ? output[0] : Buffer.concat(output), counts, summary: summarize(counts, options) };
}

// Gives each entry { referent } its object's path (Workspace.Model.Value),
// from the converted file's pieces.
function nameObjects(parts, entries) {
  if (entries.length === 0) return;
  const wanted = new Map(entries.map((entry) => [entry.referent, entry]));
  const stack = [];
  for (const part of parts) {
    for (const match of part.toString('latin1').matchAll(/<!\[CDATA\[[\s\S]*?\]\]>|<Item\s+class="([^"]+)"([^>]*)>|<\/Item>|<string\s+name="Name">([^<]*)<\/string>/g)) {
      const top = stack[stack.length - 1];
      if (match[1] !== undefined) stack.push({ name: null, className: match[1], referent: (/referent="([^"]+)"/.exec(match[2]) || [])[1] });
      else if (match[0] === '</Item>') stack.pop();
      else if (match[3] !== undefined && top && top.name === null) {
        top.name = xmlUnescape(match[3]);
        if (wanted.has(top.referent)) wanted.get(top.referent).path = Buffer.from(stack.map((item) => item.name || item.className).join('.'), 'latin1').toString('utf8');
      }
    }
  }
}

// The unions of a place (Buffer of an .rbxlx) that get a shape made from
// their mesh (lib/unionshapes.js): a Set of their asset IDs. Build the shapes
// with unionshapes.buildShapes and pass them to convertPlace as
// options.unionShapes.
function unionsNeedingShapes(input) {
  const assetIds = new Set();
  const boxKeys = boxCollisionKeys(input);
  const meshes = sharedMeshes(input);
  for (const piece of pieces(input)) {
    const text = piece.toString('latin1');
    for (const match of text.matchAll(/<Item\s+class="(?:Union|Intersect)Operation"[^>]*>\s*<Properties>([\s\S]*?)<\/Properties>/g)) {
      const info = unionshapes.unionInfo(match[1], boxKeys);
      if (info.assetId !== null && unionshapes.wantsShape(info) && (info.physics !== '' || !meshes.collision(info.configKey))) assetIds.add(info.assetId);
    }
  }
  return assetIds;
}

// The shared strings of a place (Buffer of an .rbxlx) that hold a union's box
// collision (lib/unionshapes.js boxSharedStrings): a Set of their md5 keys.
function boxCollisionKeys(input) {
  const keys = new Set();
  for (const piece of pieces(input)) unionshapes.boxSharedStrings(piece.toString('latin1'), keys);
  return keys;
}

// Node cannot hold a string much over 512 MB, so a big place is converted in
// pieces of about PIECE_BYTES. Each piece ends just before an <Item> tag that
// is not inside a script's CDATA, so every <Properties> block (all that
// convertProperties changes) stays whole in one piece.
const PIECE_BYTES = 64 * 1024 * 1024;
const ITEM_TAG = Buffer.from('<Item ', 'latin1');
const CDATA_OPEN = Buffer.from('<![CDATA[', 'latin1');
const CDATA_CLOSE = Buffer.from(']]>', 'latin1');

function pieces(input) {
  const result = [];
  let start = 0;
  while (input.length - start > PIECE_BYTES) {
    let cut = input.indexOf(ITEM_TAG, start + PIECE_BYTES);
    // Inside a CDATA section: the next <Item after it ends.
    for (let inside = cdataAround(input, start, cut); cut >= 0 && inside !== -1; inside = cdataAround(input, start, cut)) {
      cut = inside === null ? -1 : input.indexOf(ITEM_TAG, inside);
    }
    if (cut < 0) break;
    result.push(input.subarray(start, cut));
    start = cut;
  }
  result.push(input.subarray(start));
  return result;
}

// text with every item's properties given to change(match, open, className,
// properties, close), as String.replace does. A script's text can hold place
// XML: it is neither an item nor the end of one.
function replaceItems(text, change) {
  const start = /<!\[CDATA\[|<Item\s+class="([^"]+)"[^>]*>\s*<Properties>/g;
  const [close, cdataOpen, cdataClose] = ['</Properties>', '<![CDATA[', ']]>'];
  const out = [];
  let from = 0;
  let cdata = 0; // the next one, from where it was last looked for; -1: no more
  for (let found = start.exec(text); found; found = start.exec(text)) {
    if (found[1] === undefined) {
      const end = text.indexOf(cdataClose, start.lastIndex);
      if (end < 0) break;
      start.lastIndex = end + cdataClose.length;
      continue;
    }
    let at = start.lastIndex;
    let end = text.indexOf(close, at);
    for (;;) {
      if (cdata >= 0 && cdata < at) cdata = text.indexOf(cdataOpen, at);
      if (end < 0 || cdata < 0 || cdata > end) break;
      at = text.indexOf(cdataClose, cdata) + cdataClose.length;
      if (at < cdataClose.length) return out.join('') + text.slice(from); // never ends
      if (end < at) end = text.indexOf(close, at);
    }
    if (end < 0) break;
    const props = text.slice(start.lastIndex, end);
    out.push(text.slice(from, found.index), change(found[0] + props + close, found[0], found[1], props, close));
    from = end + close.length;
    start.lastIndex = from;
  }
  out.push(text.slice(from));
  return out.join('');
}

// Whether position "at" is inside a CDATA section (scanning from "from",
// which is not): -1 when it is not, else where that section ends (null: never).
function cdataAround(input, from, at) {
  let position = from;
  for (;;) {
    const open = input.indexOf(CDATA_OPEN, position);
    if (open < 0 || open >= at) return -1;
    const close = input.indexOf(CDATA_CLOSE, open + CDATA_OPEN.length);
    if (close < 0) return null;
    if (close + CDATA_CLOSE.length > at) return close + CDATA_CLOSE.length;
    position = close + CDATA_CLOSE.length;
  }
}

// Newer files store CollectionService tags and the meshes of unions as shared
// strings, which are dropped below; 2017 keeps them in the object. -> Map(key ->
// value as base64) of the shared strings the property `name` names.
function sharedStrings(input, name) {
  const property = Buffer.from(`<SharedString name="${name}">`, 'latin1');
  const entry = Buffer.from('<SharedString md5="', 'latin1');
  const keys = new Set();
  for (let at = input.indexOf(property); at >= 0; at = input.indexOf(property, at + property.length)) {
    keys.add(input.toString('latin1', at + property.length, input.indexOf(0x3c, at + property.length)).trim());
  }
  const values = new Map();
  for (let at = keys.size > 0 ? input.indexOf(entry) : -1; at >= 0; at = input.indexOf(entry, at + entry.length)) {
    const key = input.toString('latin1', at + entry.length, input.indexOf(0x22, at + entry.length));
    if (!keys.has(key)) continue;
    const start = input.indexOf(0x3e, at) + 1;
    const value = input.toString('latin1', start, input.indexOf(0x3c, start)).replace(/\s+/g, '');
    if (value !== '') values.set(key, value);
  }
  return values;
}

// Where text (a Buffer) is next, at or after from, but not inside a CDATA
// section (a script may hold place XML); -1: nowhere.
function outsideText(input, text, from = 0) {
  for (let at = input.indexOf(text, from); at >= 0; at = input.indexOf(text, from)) {
    const end = cdataAround(input, from, at);
    if (end === -1) return at;
    if (end === null) return -1;
    from = end;
  }
  return -1;
}
// Where a real <Item class="..."> starts, or -1.
const itemAt = (input, className) => outsideText(input, Buffer.from(`<Item class="${className}"`, 'latin1'));

// The meshes of unions kept in the file. A place holds each once, in
// CSGDictionaryService, and its unions name it, as 2017's own places do; a
// model (no Workspace) holds them in the unions themselves.
//   of(key, inside) a union's mesh: the shared string `key`, or what its own
//       MeshData says (base64, or '') -> { value: what that should say,
//       shape(): the PhysicsData of its shape (base64), or null }, or null when
//       there is none 2017 can draw
//   collision(key) the same for a part's newer collision data (shared string
//       `key`): what its PhysicsData should say, or null
//   addList(output) puts them in a place's list (newer files have it, empty)
const MAX_OWN_MESHES = 64 * 1024 * 1024; // in a model
const MAX_LISTED_MESHES = 256 * 1024 * 1024; // in a place
function sharedMeshes(input) {
  const strings = sharedStrings(input, 'MeshData2');
  const shapes = sharedStrings(input, 'PhysicalConfigData');
  const values = new Map(); // shared string -> what collision() says
  const listed = itemAt(input, 'Workspace') >= 0;
  const list = new Map(); // name in the list -> { kind, data }
  const nameOf = (data) => `CSGK${crypto.createHash('md5').update(data).digest('hex')}`;
  const made = new Map();
  let room = listed ? MAX_LISTED_MESHES : MAX_OWN_MESHES;
  const read = (id, text) => {
    if (!made.has(id)) {
      const raw = Buffer.from(text, 'base64');
      const version = unionmesh.versionOf(raw);
      const mesh = version === 2 ? raw : unionmesh.for2017(raw);
      let shape;
      made.set(id, mesh && {
        mesh,
        old: version === 2,
        shape: () => {
          if (shape === undefined) shape = unionshapes.shapeOf(unionmesh.shape(mesh));
          return shape;
        },
      });
    }
    return made.get(id);
  };
  return {
    of(key, inside) {
      const own = inside !== '';
      const entry = own ? read(crypto.createHash('md5').update(inside).digest('hex'), inside) : read(`shared ${key}`, strings.get(key) || '');
      if (!entry) return null;
      const { mesh, shape } = entry;
      if (own && entry.old) return { value: inside, shape };
      if (listed && !entry.name) entry.name = nameOf(mesh);
      const { name } = entry;
      if (!listed || !list.has(name)) {
        if (mesh.length > room) return null;
        room -= mesh.length;
      }
      if (!listed) return { value: mesh.toString('base64'), shape };
      list.set(name, { kind: 'MeshData', data: mesh });
      return { value: Buffer.from(name, 'latin1').toString('base64'), shape };
    },
    collision(key) {
      if (!shapes.has(key)) return null;
      if (!values.has(key)) {
        const data = unionshapes.shapeFor2017(Buffer.from(shapes.get(key), 'base64'));
        const small = data && data.length < 64;
        values.set(key, data && { data, small, name: nameOf(data) });
      }
      const entry = values.get(key);
      if (!entry) return null;
      const { data, small, name } = entry;
      if (!listed || small) {
        if (data.length > room) return null;
        room -= data.length;
        return data.toString('base64');
      }
      if (!list.has(name)) {
        if (data.length > room) return null;
        room -= data.length;
        list.set(name, { kind: 'PhysicsData', data });
      }
      return Buffer.from(name, 'latin1').toString('base64');
    },
    addList(output) {
      if (list.size === 0) return;
      const items = [...list.values()].map(({ kind, data }, i) => Buffer.from(`<Item class="BinaryStringValue" referent="RBX2017MESH${i + 1}"><Properties><string name="Name">${kind}</string><BinaryString name="Value">${data.toString('base64')}</BinaryString></Properties></Item>`, 'latin1'));
      const put = (i, at, before, after) => { output[i] = Buffer.concat([output[i].subarray(0, at), Buffer.from(before), ...items, Buffer.from(after), output[i].subarray(at)]); };
      for (let i = 0; i < output.length; i++) {
        const at = itemAt(output[i], 'CSGDictionaryService');
        const end = at < 0 ? -1 : output[i].indexOf('</Properties>', at, 'latin1');
        if (end >= 0) return put(i, end + '</Properties>'.length, '', '');
      }
      const last = output.length - 1;
      put(last, output[last].lastIndexOf('</roblox>'), '<Item class="CSGDictionaryService" referent="RBX2017MESH0"><Properties><string name="Name">CSGDictionaryService</string></Properties>', '</Item>');
    },
  };
}

// <SharedStrings> sections (newer places; the 2017 engine has none), with
// the line break before them, removed from the bytes.
function dropSharedStrings(input, counts) {
  const open = Buffer.from('<SharedStrings>', 'latin1');
  const close = Buffer.from('</SharedStrings>', 'latin1');
  const entry = Buffer.from('<SharedString', 'latin1');
  const kept = [];
  let from = 0;
  for (;;) {
    const start = outsideText(input, open, from);
    const end = start < 0 ? -1 : input.indexOf(close, start + open.length);
    if (end < 0) break;
    for (let at = input.indexOf(entry, start + open.length); at >= 0 && at < end; at = input.indexOf(entry, at + entry.length)) {
      if ([0x20, 0x09, 0x0a, 0x0d].includes(input[at + entry.length])) counts.sharedStrings++;
    }
    let cut = start;
    let back = start;
    while (back > from && (input[back - 1] === 0x20 || input[back - 1] === 0x09)) back--;
    if (back > from && input[back - 1] === 0x0a) cut = back - 1 > from && input[back - 2] === 0x0d ? back - 2 : back - 1;
    kept.push(input.subarray(from, cut));
    from = end + close.length;
  }
  if (kept.length === 0) return input;
  kept.push(input.subarray(from));
  return Buffer.concat(kept);
}

function summarize(counts, options) {
  const lines = [];
  const year = counts.engine || '2017';
  const changed = (n, what) => { if (n > 0) lines.push(`  ${n} ${what}`); };
  lines.push(year === '2017' ? 'Changed:' : `Changed (for Roblox ${year}):`);
  changed(counts.robloxLinks, 'roblox.com asset links -> rbxassetid://');
  changed(counts.keptLinks, 'roblox.com asset links left as they are (a script compares them)');
  changed(counts.thumbnails, 'rbxthumb:// thumbnails -> local thumbnail addresses');
  changed(counts.gameAssets, `rbxgameasset:// names -> universe ${options.universeId} lookups`);
  changed(counts.contentIds, 'newer Content values (ContentId, <uri>, MeshContent...) rewritten');
  changed(counts.fonts, 'FontFace values -> the old Font list');
  changed(counts.intValues, 'IntValue values int64 -> int (2017 would read them as 0)');
  changed(counts.weldConstraints, 'weld constraints joined again (newer files name their two parts differently)');
  changed(counts.bigNumbers.length, 'IntValues with a number too big for 2017 -> NumberValue, or 0 for junk (listed in the report)');
  changed(counts.bodyColors, 'body colors (HeadColor3...) -> the nearest BrickColor');
  changed(counts.tags, 'objects with CollectionService tags stored the newer way -> 2017\'s');
  changed(counts.droppedProperties, `values of types the ${year} engine cannot read removed`);
  changed(counts.attributeValues, 'attributes kept as Value objects (in a __2017Attributes child; scripts read them through stand-ins)');
  changed(counts.attributes - counts.attributeSets, 'attribute sets removed (unreadable)');
  changed(counts.sharedStrings, 'shared strings removed');
  changed(counts.compoundAssignments, 'compound assignments (x += 1) written out');
  changed(counts.unionMeshes, 'unions with a newer kind of mesh -> 2017\'s');
  changed(counts.unionShapes, 'unions given collision shaped like them (made from their mesh; 2017 cannot read their newer collision data)');
  changed(counts.shapes, 'meshes and unions collide like in Roblox (their newer collision data, written the way 2017 reads it)');
  changed(counts.unionBoxes, 'unions given the box collision they have in Roblox');
  changed(counts.unionCollision, 'unions given box collision (no mesh to shape it from)');
  changed(counts.terrainCells, 'terrain shoreline cells (newer) -> water or ground cells (the place would not load)');
  changed(counts.oldGui, `GUI sizes and anchors ${year} lacks (TextSize, AnchorPoint) -> FontSize and Position`);
  changed(counts.materials, `part materials the ${year} engine lacks (Glass, ForceField...) -> the nearest it has`);
  if (counts.chatSetAside > 0) lines.push(`  a newer chat system the ${year} engine cannot run set aside; the game gets the ${year} chat`);
  if (counts.coreGuiSetAside > 0) lines.push('  a copy of Roblox\'s own UI scripts saved into StarterGui (RobloxGui) set aside; players get the 2017 topbar, backpack and player list');
  if (counts.playerModule) lines.push('  a stand-in PlayerModule (move input) added to StarterPlayerScripts, which the game\'s scripts look for');
  if (counts.localizationTables > 0) lines.push(`  ${counts.localizationTables} localization table${counts.localizationTables === 1 ? '' : 's'} given to clients as ModuleScripts (ReplicatedStorage.${LOCALIZATION_FOLDER}) for the GetTranslator stand-in`);
  if (counts.collisionGroups > 0) lines.push(`  the place's ${counts.collisionGroups} collision groups written the ${year} way`);
  if (counts.movement) lines.push(`  a server script (ServerScriptService.__2017Movement) gives players the place's walk speed ${counts.movement.walk} and jump power ${counts.movement.jump}`);
  changed(counts.wrappingLists, 'wrapping lists (UIListLayout.Wraps) -> grids of the same name');
  if (counts.newerInstances.size > 0) lines.push(`  newer instances through SpecialService: ${[...counts.newerInstances].map(([name, n]) => `${name} x${n}`).join(", ")}`);
  if (counts.standIns.size > 0) lines.push(`  newer classes as the nearest 2017 one: ${[...counts.standIns].map(([from, to]) => `${from} -> ${to}`).join(", ")}`);
  if (counts.madeFolders.size > 0) {
    lines.push(`  ${[...counts.madeFolders].map(([name, n]) => `${n} ${name}${n === 1 ? '' : 's'}`).join(', ')} where the ${year} engine does not allow them (it would refuse the whole place) -> folders of the same name`);
  }
  if (counts.aspectRatios > 0) lines.push(`  ${counts.aspectRatios} UIAspectRatioConstraint AspectRatio set to 1 (0 stops 2017 from loading the file)`);
  if (counts.filteringEnabled > 0) lines.push(`  FilteringEnabled turned on (the file leaves it out, and the ${year} engine would run the game with it off)`);
  if (counts.pgsSolver > 0) lines.push('  the PGS physics solver turned on (the file leaves it out; with the older solver, forces and newer constraints do nothing)');
  if (counts.streaming > 0) lines.push('  StreamingEnabled turned off (with 2017 streaming, newer games wait for parts that never arrive)');
  for (const name of counts.gamePatches) lines.push(`  Fixed: ${name}`);
  if (counts.compatScripts > 0) {
    lines.push(`  ${counts.compatScripts} scripts made to run on ${year}: ${[...counts.compatChanges].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name} x${n}`).join(', ')}`);
  }
  if (lines.length === 1) lines.push(`  nothing - the file already uses the ${year} format`);
  if (counts.apiDumpMissing && year !== '2017') lines.push(`  (no API list for ${year} on this server: converted with 2017's)`);

  const notes = [];
  if (counts.gameAssetNames.size > 0 && !options.universeId) {
    notes.push(`${counts.gameAssetNames.size} rbxgameasset:// names (e.g. ${[...counts.gameAssetNames].slice(0, 3).join(', ')}) need the game's universe:`
      + ' give the Roblox place ID it came from, or set gameUniverseId in config/assets.json.');
  }
  if (counts.unsupportedThumbnails.size > 0) notes.push(`rbxthumb:// types with no local route left as they were: ${[...counts.unsupportedThumbnails].join(', ')}.`);
  if (counts.newCsg > 0) notes.push(`${counts.newCsg} unions use the newer CSG format and will not show in the ${year} engine. Separate them in Studio, or re-union them in a 2017-era Studio.`);
  if (counts.unknownClasses.size > 0) {
    const list = [...counts.unknownClasses.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name} x${n}`);
    notes.push(`Classes the ${year} engine does not have (skipped when the place loads): ${list.slice(0, 20).join(', ')}${list.length > 20 ? ', ...' : ''}.`);
  }
  if (counts.luauScripts.length > 0) {
    notes.push(`${counts.luauScripts.length} scripts use Luau syntax Lua 5.1 cannot run; edit these by hand:`);
    for (const entry of counts.luauScripts.slice(0, 25)) notes.push(`    ${entry}`);
    if (counts.luauScripts.length > 25) notes.push(`    ... and ${counts.luauScripts.length - 25} more`);
  }
  if (notes.length > 0) {
    lines.push('Needs attention:');
    for (const note of notes) lines.push(note.startsWith('    ') ? note : `  - ${note}`);
  }
  return lines;
}

// Every script of a place (Buffer of an .rbxlx): [{ path, className, source,
// disabled }], path as Instance:GetFullName() gives it (Workspace.Model.Script).
function scriptsOf(input) {
  const list = [];
  const stack = [];
  const pattern = /<Item\s+class="([^"]+)"[^>]*>|<\/Item>|<string\s+name="Name">([^<]*)<\/string>|<bool\s+name="Disabled">(true|false)<\/bool>|<ProtectedString\s+name="Source">(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))<\/ProtectedString>|<!\[CDATA\[[\s\S]*?\]\]>/g;
  for (const piece of pieces(input)) {
    const text = piece.toString('latin1');
    for (const match of text.matchAll(pattern)) {
      if (match[1] !== undefined) {
        stack.push({ className: match[1], name: null, source: null, disabled: false });
      } else if (match[0] === '</Item>') {
        const item = stack.pop();
        if (item && item.source !== null && SCRIPT_CLASSES.has(item.className)) {
          list.push({ path: [...stack, item].map((i) => (i.name === null ? i.className : i.name)).join('.'), className: item.className, source: item.source, disabled: item.disabled });
        }
      } else if (stack.length > 0) {
        const top = stack[stack.length - 1];
        if (match[2] !== undefined) { if (top.name === null) top.name = xmlUnescape(match[2]); }
        else if (match[3] !== undefined) top.disabled = match[3] === 'true';
        else if (match[4] !== undefined || match[5] !== undefined) top.source = match[4] !== undefined ? match[4] : xmlUnescape(match[5]);
      }
    }
  }
  return list;
}

// Roblox place ID -> universe ID (for rbxgameasset:// names), or null.
async function universeForPlace(placeId) {
  if (!/^\d{1,15}$/.test(String(placeId))) return null;
  try {
    const response = await fetch(`https://apis.roblox.com/universes/v1/places/${placeId}/universe`, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) return null;
    const data = await response.json();
    return data && data.universeId ? String(data.universeId) : null;
  } catch (error) {
    return null;
  }
}

module.exports = {
  convertPlace, unionsNeedingShapes, universeForPlace, convertUrl, expandCompound, fontEnum, scriptsOf, pieces, replaceItems, xmlEscape, xmlUnescape,
  SCRIPT_CLASSES, ENGINE_TARGETS, CONTENT_NAMES, CHARACTER_MESH_IDS, CLASS_STANDINS,
};
