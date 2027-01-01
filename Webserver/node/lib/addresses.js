'use strict';

// The names the 2017 programs talk to are built into them: "localhost." (put
// there instead of Roblox's, of the same length) or a public domain such as
// rbx2017.com. This knows where they stand and changes them, in place:
//
//   addresses.point(data, domain, scheme)   data (the exe's bytes) for a domain, or
//       for localhost. (domain null). Returns what changed, [] for nothing;
//       throws, with data as it was, when the file is not one of ours or the
//       domain is too long. The scheme (https) is for Studio's web pages
//   addresses.pointSettings(text, domain)   the same for AppSettings.xml
//   addresses.programOf(data)       'client' | 'server' | 'studio' | null
//   addresses.DOMAIN                Radon's
//
// Used by tools/patch-2017-domain.js (the players' game client),
// lib/rccpatch.js (RCC's copy on the server) and Launcher/offline.js (the
// client for a server on this PC).
//
// Under a domain they use m. (the site), api., assetgame., clientsettings.api.
// and ephemeralcounters.api., the names the phone app has too
// (tools/vps/setup-vps.sh --android). Studio uses m., api. and assetgame. only.

const DOMAIN = 'rbx2017.com';

// Each string may take up its own bytes and the padding after it, up to the
// next 4-byte boundary. So where a domain is longer than "localhost." an entry
// of the lists of trusted sites loses its leading dot or trailing slash, and
// the API address the slash before "?": the first form that fits is used.
// Some code has the length of its string built in ("push 11; push <string>"):
// the entries of a row after the third are where such bytes stand.
const m = (domain) => [`http://m.${domain}`];
const plain = (domain) => [domain];
const dotted = (domain) => [`.${domain}`, domain];
const slashed = (domain) => [`${domain}/`, domain];
const assetgame = (domain) => [`assetgame.${domain}`];
const api = (domain) => [`%s://%sapi.${domain}/%s/?apiKey=%s`, `%s://%sapi.${domain}/%s?apiKey=%s`];
const API = '%s://%sapi.localhost./%s/?apiKey=%s';
// The builder of API addresses takes everything before ".localhost." in the
// base address and compares it with "http://m" and the like. Where that entry
// has lost its dot, the dot is still there: "http://m.". (https://m. gets the
// room of https://www, which is no name here.)
const before = (start) => (domain) => [`${start}${dotted(domain)[0].length < 12 ? '' : '.'}`];

// Any other address in a text: on the site's own name.
const inText = (local) => (domain) => [local.replace(/(?:www|wiki|test\.public\.ecs)\.localhost\./g, `m.${domain}`)];
const text = (at, local, ...lengths) => [at, local, inText(local), ...lengths];

const PROGRAMS = {
  // RobloxPlayerBeta.exe 0.300.0.138971. The plain "localhost." is the entry
  // its join trust check reads, so it trusts one of the two names, never both.
  client: {
    size: 20579544,
    strings: [
      [0xBBD28C, 'assetgame.localhost.', assetgame, 0x110AA5],
      [0xBC9C7C, 'localhost.', plain],
      [0xBCE314, '.localhost.', dotted, 0x1EDBDC],
      [0xBCE33C, 'https://www', before('https://m')],
      [0xBCE348, 'm', before('m')],
      [0xBCE34C, 'http://m', before('http://m')],
      [0xBCE358, API, api],
      [0xBF4604, 'http://www.localhost.', m, 0x3A798E],
      [0xE811F0, 'localhost./', slashed, 0x7E0656],
    ],
  },
  // RCCService.exe 0.300.0.138971. Its lists have a second name each (Roblox's
  // test site), which keeps localhost. trusted: places and scripts name it.
  server: {
    size: 16684248,
    strings: [
      [0xB59678, 'localhost.', plain],
      [0xB59684, 'robloxlabs.com', () => ['localhost.']],
      [0xB652C0, '.localhost.', dotted, 0x1CD36C],
      [0xB652CC, '.robloxlabs.com', () => ['.localhost.'], 0x1CD3B8],
      [0xB652EC, 'https://www', before('https://m')],
      [0xB652F8, 'm', before('m')],
      [0xB652FC, 'http://m', before('http://m')],
      [0xB65308, API, api],
      [0xB673D8, 'assetgame.localhost.', assetgame, 0x1F97C5],
      [0xB81400, 'http://www.localhost.', m, 0x360C7E],
      [0xBF254C, 'localhost./', slashed, 0x78F416],
      [0xBF2558, '.robloxlabs.com/', () => ['.localhost./'], 0x78F432],
    ],
  },
  // RobloxStudioBeta.exe 0.299.0.136981. Its second slots keep localhost.
  // trusted too: places name it.
  studio: {
    size: 24155864,
    strings: [
      text(0xDFFF70, 'Animation data detected! Studio does not support animation data. You may experience issues if the mesh is dependent on the initial position of the animation data. <a href="http://wiki.localhost./index.php?title=Mesh_Importation_Issues#Contains_Rigging.2FAnimation_Data">More</a>'),
      text(0xE00088, 'Multiple meshes detected! The meshes were joined together, and textures may now be incorrect. <a href="http://wiki.localhost./index.php?title=Mesh_Importation_Issues#Multiple_Meshes">More</a>'),
      text(0xE00148, 'Multiple textures detected! We only allow one texture per MeshPart which may now result in the mesh texture not looking correct. <a href="http://wiki.localhost./index.php?title=Mesh_Importation_Issues#Multiple_Textures">More</a>'),
      text(0xE00A68, 'http://www.localhost./asset/?id=%d'),
      [0x1132578, 'localhost.', plain],
      text(0x1139F78, 'http://wiki.localhost./index.php/Studio'),
      text(0x113A34C, 'http://wiki.localhost./index.php/'),
      [0x113E154, 'http://www.localhost.', m, 0x887B, 0x70A7FE],
      text(0x115A158, 'http://wiki.localhost./index.php/How_To_Make_Plugins'),
      text(0x115A8BC, 'http://wiki.localhost./index.php/Joint#Automatic_creation'),
      text(0x115FBB4, 'http://wiki.localhost./index.php?title=AllTutorials', 0xAF3B),
      text(0x115FC08, 'http://wiki.localhost./index.php?title=StudioTutorials&studiomode=true', 0xB01B),
      text(0x115FC68, 'http://wiki.localhost./index.php?title=Studio_Tutorials_Landing&studiomode=true', 0xAFAB),
      [0x1167E50, 'https://assetgame.localhost./Game/ClientPresence.ashx?version=old&LocationType=Studio&PlaceID=',
        (domain) => [`https://m.${domain}/Game/ClientPresence.ashx?version=old&LocationType=Studio&PlaceID=`]],
      [0x11703B0, 'robloxlabs.com', () => ['localhost.']],
      [0x11703C0, 'assetgame.localhost.', assetgame, 0x3833D6],
      [0x117AF68, '.localhost.', dotted, 0x40502C],
      [0x117AF84, 'https://www', before('https://m')],
      [0x117AF90, 'm', before('m')],
      [0x117AF94, 'http://m', before('http://m')],
      [0x117AFA0, API, api],
      // What its one function for other names (data., setup., inventory.) looks
      // for to put them there: never found, so all of that stays on m.
      [0x117AFE4, 'm.', () => ['*.']],
      text(0x117BDA4, 'http://test.public.ecs.localhost./', 0x195CB),
      [0x12111D4, 'localhost./', slashed, 0xA05DA7],
      [0x12111E0, '.robloxlabs.com/', () => ['.localhost./'], 0xA05DC3],
    ],
    // Its web view takes "https" for every address; with the local proxy it has
    // to be "http" (tools/patch-2017-studio-webview.py): the operand of a push.
    webView: { at: 0x2A5A93, local: 0x155A314, domain: 0x1229470 },
    // A picture in a model it brings along: packed, with the "asset" in it used
    // again further on, so nothing in it may move.
    picture: { at: 0x1071E0A, local: 'http://www.localhost./asset?id=58264306', form: (domain) => `http://m.${domain}//asset?id=58264306` },
  },
};

const slot = (text) => (text.length + 4) & ~3; // its NUL included

function programOf(data) {
  return Object.keys(PROGRAMS).find((name) => {
    const { size, strings } = PROGRAMS[name];
    return data.length === size && strings.every(([at, local]) => data[at - 1] === 0 && data[at + slot(local) - 1] === 0);
  }) || null;
}

function point(data, domain, scheme = 'https') {
  if (domain !== null && !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domain)) throw new Error(`${domain} is not a domain name`);
  const program = programOf(data);
  if (!program) throw new Error('not one of the 2017 programs this knows');
  const changes = [];
  for (const [at, local, forms, ...lengths] of PROGRAMS[program].strings) {
    const room = slot(local);
    const bytes = data.subarray(at, at + room);
    const now = bytes.toString('latin1').replace(/\0+$/, '');
    if (!/^[\x20-\x7e]+$/.test(now)) throw new Error(`no address at 0x${at.toString(16)}`);
    const wanted = domain === null ? local : forms(domain).find((form) => form.length < room);
    if (!wanted) throw new Error(`${domain} is too long for "${local}"`);
    for (const length of lengths) {
      if (data[length - 1] !== 0x6a) throw new Error(`no length at 0x${length.toString(16)}`); // push imm8
    }
    if (now !== wanted || lengths.some((length) => data[length] !== wanted.length)) changes.push({ at, room, now, wanted, lengths });
  }
  const { webView, picture } = PROGRAMS[program];
  if (picture) {
    const { at, local, form } = picture;
    const now = data.toString('latin1', at, at + local.length);
    const wanted = domain === null ? local : form(domain);
    if (!/^http:/.test(now)) throw new Error(`no address at 0x${at.toString(16)}`);
    if (now !== wanted && wanted.length === local.length) changes.push({ at, room: local.length, now, wanted, lengths: [] });
  }
  if (webView) {
    const now = data.readUInt32LE(webView.at);
    if (data[webView.at - 1] !== 0x68 || ![webView.local, webView.domain].includes(now)) throw new Error('no web view address');
    const plainHttp = domain === null || scheme === 'http';
    const wanted = plainHttp ? webView.local : webView.domain;
    if (now !== wanted) changes.push({ operand: webView.at, value: wanted, now: 'web view', wanted: plainHttp ? 'http' : 'https' });
  }
  for (const { at, room, wanted, lengths, operand, value } of changes) {
    if (operand) {
      data.writeUInt32LE(value, operand);
      continue;
    }
    data.fill(0, at, at + room).write(wanted, at, 'latin1');
    for (const length of lengths) data[length] = wanted.length;
  }
  return changes.map(({ now, wanted }) => `${now} -> ${wanted}`);
}

// Byte for byte otherwise: the client's reader needs the file's CRLF line ends.
function pointSettings(text, domain, scheme = 'http') {
  if (!/<BaseUrl>[^<]*<\/BaseUrl>/.test(text)) throw new Error('no <BaseUrl> in the settings');
  return text.replace(/<BaseUrl>[^<]*<\/BaseUrl>/, `<BaseUrl>${domain === null ? 'http://localhost./' : `${scheme}://m.${domain}/`}</BaseUrl>`);
}

// The programs' own settings (ClientSettings): how many of 100 starts report
// to Roblox's account at www.google-analytics.com. Its address is built in.
const NO_ANALYTICS = { GoogleAnalyticsLoadPlayer: 0, GoogleAnalyticsLoadStudio: 0, GoogleAnalyticsLoad: 0 };

module.exports = { NO_ANALYTICS, point, pointSettings, programOf, PROGRAMS, DOMAIN };
