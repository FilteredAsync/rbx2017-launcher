'use strict';

// Game graphics (Settings > Theme): better light for the 2017 client, by a DLL
// of ours that sits between the game and Direct3D (tools/shaders). Off unless
// the player picks a level.
//
// The DLL comes from the player's server (lib/shaders.js there says which one)
// and is kept in the launcher's app data. It is next to the game, as d3d11.dll,
// only while a game with it runs: guard.js and the server know exactly that
// one, any other d3d11.dll still ends the game. The level, the strength and the
// player's effects go into a small text file the DLL looks at while the game
// runs, so they can be changed from the settings meanwhile.
//
// The game's own menu (Esc > Settings) has a row for the level and one for the
// frame rate limit. The DLL says what was picked there; without it the client
// keeps it with its settings (Webserver/node/lib/gamemenu.js). So that the row
// can turn the shaders on in the middle of a game, the DLL is also there with
// the level off, and then does nothing ("idle"). That is an extra: when it does
// not work, the player hears nothing and the game runs without it.
//
// DLSS is a switch of its own, with a level or without one: dlss.js. So is the
// resolution: the world is drawn smaller than the window, for slow cards. Not
// both, DLSS wins.
//
// A shader pack (shaderpack.js) is picked like a level: whole shaders of ours in
// a signed file the player got from us. "level" is then the one it builds on,
// which is also what the player gets when the pack does not work.
//
//   const shaders = require('./shaders')({ dir, log });
//   shaders.info()                    for the settings page
//   await shaders.set({ level, strength, rate, scale, dlss }, url)
//   await shaders.importPack(file), shaders.setPack(id, { on, values }), shaders.removePack(id)
//   await shaders.importEffect(file), shaders.setEffect(id, { on, values }), shaders.removeEffect(id)
//   const graphics = await shaders.prepare({ url, exe })   before a game starts
//       -> { sha256 (null: without), env, note, menu (for joining.js) }
//   shaders.without(exe)              the same for a game that has to run without
//   shaders.lost(exe)                 the same when the DLL went away before the start
//   shaders.active(), shaders.next()  a game with it runs and it was on; the next level (F8)
//   shaders.ended(outcome)            the game closed (joining.js) -> what to tell the player, or null

const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const shaderpack = require('./shaderpack');

const LEVELS = ['off', 'low', 'medium', 'high', 'rays'];
const NAMES = ['Off', 'Low', 'Medium', 'High', 'Ray tracing'];
const RATES = [60, 120, 144, 240, 0]; // frames a second at most; 0: no limit
const SCALES = [100, 75, 50]; // percent of the window
const MODELS = ['off', '4', '4.5']; // of DLSS
const DLL = 'd3d11.dll';
// In every version of our DLL, and in nobody else's: how a leftover is known
// when settings.json with the list of the placed ones got lost.
const MARK = Buffer.from('RADON_SHADERS_FILE', 'utf16le');
// In those that know the game's menu.
const MENU = Buffer.from('RADON MENU 1');
// In those that know shader packs.
const PACKS = Buffer.from('RADON PACK 1');
// In those that know the resolution.
const SCALE = Buffer.from('RADON SCALE 1');
const REMOVED = 'Your antivirus may have removed them.';
const EXAMPLE = 'comic';
const LIMITS = { file: 64 * 1024, dll: 8 * 1024 * 1024, own: 20, packs: 20, on: 8, sliders: 8, name: 40, slider: 24 };
// A game that closes sooner than this may have closed because of the DLL.
const EARLY_SECONDS = 60;
const CHECK_MS = 20000;
const LOOK_MS = 1000;

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const line = (text, most) => String(text || '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, most);

// The head of an effect: its name, who made it and its sliders, in comments.
//   // name: Comic
//   // author: Somebody
//   // slider: Lines | 0 | 3 | 1.5        its name, from, to, at first
// -> { name, author, sliders: [{ name, min, max, value }] }, or an error to read.
function readEffect(text, fallback = 'Effect') {
  if (Buffer.byteLength(text) > LIMITS.file) throw new Error('That file is too big for an effect (64 KB at most).');
  if (text.includes('\0') || !/\bfloat3\s+effect\s*\(/.test(text)) throw new Error('That is not an effect: it needs "float3 effect(float2 uv)".');
  if (/^[ \t]*#[ \t]*include\b/m.test(text)) throw new Error('An effect is one file, so it cannot use #include.');
  const out = { name: '', author: '', sliders: [] };
  for (const [, key, value] of text.matchAll(/^[ \t]*\/\/[ \t]*(name|author|slider):[ \t]*(.+)$/gim)) {
    if (key.toLowerCase() !== 'slider') {
      out[key.toLowerCase()] = out[key.toLowerCase()] || line(value, LIMITS.name);
      continue;
    }
    const [name, ...numbers] = value.split('|').map((part) => part.trim());
    const [min, max, start] = numbers.map((part) => (part === '' ? NaN : Number(part)));
    if (!name || numbers.length !== 3 || ![min, max, start].every((n) => Number.isFinite(n) && Math.abs(n) <= 1e6) || min >= max) {
      throw new Error(`This slider is not written right: ${line(value, 60)}. It should look like "Lines | 0 | 3 | 1.5".`);
    }
    if (out.sliders.length === LIMITS.sliders) throw new Error(`An effect can have ${LIMITS.sliders} sliders.`);
    out.sliders.push({ name: line(name, LIMITS.slider), min, max, value: Math.min(max, Math.max(min, start)) });
  }
  out.name = out.name || line(fallback, LIMITS.name) || 'Effect';
  return out;
}
// "(2,35-44): error X3004: undeclared identifier 'Colour'", for people.
const plain = (problem) => line(problem, 300).replace(/^\((\d+),[\d-]+\): error [A-Z]*\d+: /, 'Line $1: ');
// The same effect brought in again (changed) takes the old one's place.
const effectId = (effect) => sha256(`${effect.name.toLowerCase()}\n${effect.author.toLowerCase()}`).slice(0, 16);

// What the DLL wrote next to the settings.
//   card=...  level=...  problem=card|broken|memory  effect=<file> ok|wait|<problem>
//   asked=<level>  rate=<rate>  picks=<how often something was picked in the game's menu>
//   dlss=ok|wait|<problem>  pack=<file> ok|wait|off|<problem>  scale=<percent> ok|memory|other
function readStatus(text) {
  const out = { card: '', level: '', problem: '', effects: {}, asked: '', rate: null, picks: 0, dlss: '', pack: null, scale: '' };
  for (const row of String(text).split(/\r?\n/)) {
    const at = row.indexOf('=');
    if (at < 0) continue;
    const [key, value] = [row.slice(0, at), row.slice(at + 1)];
    const effect = key === 'effect' ? /^([a-z0-9]{1,32})\.hlsl (.+)$/.exec(value) : null;
    const pack = key === 'pack' ? /^([a-z0-9-]{1,32})\.radonfx (.+)$/.exec(value) : null;
    if (pack) out.pack = { id: pack[1], problem: ['ok', 'wait', 'off'].includes(pack[2]) ? '' : line(pack[2], 200) };
    else if (key === 'scale') out.scale = line(value.replace(/^\d+ (ok$)?/, ''), 40);
    else if (effect) out.effects[effect[1]] = effect[2] === 'ok' || effect[2] === 'wait' ? '' : plain(effect[2]);
    else if (key === 'card' || key === 'level' || key === 'problem' || key === 'asked' || key === 'dlss') out[key] = line(value, 120);
    else if (key === 'rate' || key === 'picks') out[key] = Number(value) || 0;
  }
  return out;
}

// Asks the DLL whether an effect compiles, in a process of its own that can be
// ended: it is 32 bit, so in the 32-bit PowerShell.
const CHECK = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class EffectCheck {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadLibraryW(string file);
  [DllImport("kernel32.dll", CharSet = CharSet.Ansi)] static extern IntPtr GetProcAddress(IntPtr library, string name);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int Check([MarshalAs(UnmanagedType.LPWStr)] string file, byte[] message, int size);
  public static string Run(string dll, string file) {
    IntPtr library = LoadLibraryW(dll);
    IntPtr at = library == IntPtr.Zero ? IntPtr.Zero : GetProcAddress(library, "CheckEffect");
    if (at == IntPtr.Zero) return "none";
    byte[] message = new byte[1024];
    int bad = ((Check)Marshal.GetDelegateForFunctionPointer(at, typeof(Check)))(file, message, message.Length);
    return bad == 0 ? "ok" : "bad " + Convert.ToBase64String(message, 0, Math.Max(0, Array.IndexOf(message, (byte)0)));
  }
}
'@
[EffectCheck]::Run($env:RADON_CHECK_DLL, $env:RADON_CHECK_FILE)
`;
// -> '' (fine), what is wrong with it, or null: it could not be asked.
function checkEffect(dll, file) {
  if (process.platform !== 'win32') return Promise.resolve(null);
  const windows = process.env.SystemRoot || 'C:\\Windows';
  const shell = ['SysWOW64', 'System32'].map((folder) => path.join(windows, folder, 'WindowsPowerShell', 'v1.0', 'powershell.exe')).find((name) => fs.existsSync(name));
  if (!shell || !fs.existsSync(dll)) return Promise.resolve(null);
  return new Promise((resolve) => {
    let out = '';
    const child = spawn(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(CHECK, 'utf16le').toString('base64')], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], env: Object.assign({}, process.env, { RADON_CHECK_DLL: dll, RADON_CHECK_FILE: file }),
    });
    const timer = setTimeout(() => { resolve('It takes too long to compile.'); child.kill(); }, CHECK_MS);
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('exit', () => {
      clearTimeout(timer);
      const answer = /^(ok|none|bad)(?: (\S*))?\s*$/m.exec(out);
      if (!answer || answer[1] === 'none') resolve(null);
      else resolve(answer[1] === 'ok' ? '' : plain(Buffer.from(answer[2] || '', 'base64').toString('utf8')) || 'It does not compile.');
    });
  });
}

module.exports = function shaders({ dir, log = () => {}, ownDll = null, exe: gameExe = () => null, hasRows = () => false, onPick = () => {}, check = checkEffect, packKey = shaderpack.ownKey(), fetchFile = (...args) => fetch(...args), dlss: dlssParts = {} }) {
  const settingsFile = path.join(dir, 'settings.json');
  const gameFile = path.join(dir, 'game.txt');
  const keptDll = path.join(dir, 'radonfx.dll');
  const effectFile = (id) => path.join(dir, 'effects', `${id}.hlsl`);
  const packFile = (id) => path.join(dir, 'packs', `${id}.radonfx`);
  // How the game names a file: under Wine, this PC's folders are drive Z.
  const forGame = (file) => (process.platform === 'linux' ? `Z:${file.replace(/\//g, '\\')}` : file);

  const dlss = require('./dlss')(Object.assign({ dir, log, fetchFile, ownHelper: ownDll && path.join(path.dirname(ownDll), 'radondlss.exe') }, dlssParts));

  let running = null; // { target, sha256, used (it was on), level (and not only DLSS), picks, timer }: a game with the DLL
  let server = null;  // what it said about its DLL
  let sent = null;    // { rate, level } the game's menu started with
  let problem = '';   // why it cannot be used at the moment

  // --- what is kept ----------------------------------------------------------------------

  let kept = null;
  function settings() {
    if (kept) return kept;
    let read = {};
    try { read = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) || {}; } catch (error) { /* the first time */ }
    kept = {
      level: LEVELS.includes(read.level) ? read.level : 'off',
      strength: Number.isFinite(read.strength) ? Math.min(1, Math.max(0, read.strength)) : 1,
      rate: RATES.includes(read.rate) ? read.rate : 60,
      scale: SCALES.includes(read.scale) ? read.scale : 100,
      dlss: MODELS.includes(read.dlss) ? read.dlss : 'off',
      own: (Array.isArray(read.own) ? read.own : []).filter((id) => /^[a-f0-9]{16}$/.test(id)).slice(0, LIMITS.own),
      effects: read.effects && typeof read.effects === 'object' ? read.effects : {}, // id -> { on, values, problem }
      pack: typeof read.pack === 'string' ? read.pack : '', // the one that is on
      packs: read.packs && typeof read.packs === 'object' && !Array.isArray(read.packs) ? read.packs : {}, // id -> { values, problem }
      placed: (Array.isArray(read.placed) ? read.placed : []).filter((hash) => /^[0-9a-f]{64}$/.test(hash)).slice(-20), // DLLs of ours next to the game
      crashes: Number(read.crashes) || 0,
      skip: read.skip === true,
      noIdle: /^[0-9a-f]{64}$/.test(read.noIdle) ? read.noIdle : '', // a game with this one, doing nothing, closed right away
      note: line(read.note, 200),
    };
    return kept;
  }
  function write(file, text) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.new`, text);
    try {
      fs.renameSync(`${file}.new`, file);
    } catch (error) { // the game is just reading it
      fs.writeFileSync(file, text);
      fs.rmSync(`${file}.new`, { force: true });
    }
  }
  const save = () => write(settingsFile, `${JSON.stringify(settings(), null, 2)}\n`);
  const dlssHelper = () => (settings().dlss === 'off' ? null : dlss.helper());
  const wanted = () => settings().level !== 'off' || settings().scale < 100 || dlssHelper() !== null;

  // --- effects ---------------------------------------------------------------------------

  // The example comes with the launcher; it is copied because the game cannot
  // read inside the launcher's package.
  function effectText(id) {
    if (id !== EXAMPLE) return fs.readFileSync(effectFile(id), 'utf8');
    const text = fs.readFileSync(path.join(__dirname, 'effects', 'comic.hlsl'), 'utf8');
    let there = null;
    try { there = fs.readFileSync(effectFile(id), 'utf8'); } catch (error) { /* not yet */ }
    if (there !== text) write(effectFile(id), text);
    return text;
  }
  function effects() {
    const list = [];
    for (const id of [EXAMPLE, ...settings().own]) {
      try {
        const effect = readEffect(effectText(id));
        const state = settings().effects[id] || {};
        const values = Array.isArray(state.values) ? state.values : [];
        list.push(Object.assign(effect, {
          id,
          example: id === EXAMPLE,
          on: state.on === true,
          problem: line(state.problem, 300),
          sliders: effect.sliders.map((slider, i) => Object.assign(slider, Number.isFinite(values[i]) ? { value: Math.min(slider.max, Math.max(slider.min, values[i])) } : {})),
        }));
      } catch (error) { /* its file is gone */ }
    }
    return list;
  }

  // --- shader packs ----------------------------------------------------------------------

  const seenPacks = new Map(); // id -> { key, pack }, as reading one checks its signature
  function readPack(id) {
    const stat = fs.statSync(packFile(id));
    const key = `${stat.size} ${stat.mtimeMs}`;
    if (!seenPacks.has(id) || seenPacks.get(id).key !== key) seenPacks.set(id, { key, pack: shaderpack.read(fs.readFileSync(packFile(id)), packKey) });
    return seenPacks.get(id).pack;
  }
  const within = (sliders, values) => sliders.map((slider, i) => {
    const value = values && values[i] !== null && values[i] !== '' ? Number(values[i]) : NaN;
    return Number.isFinite(value) ? Math.min(slider.max, Math.max(slider.min, value)) : slider.value;
  });
  function packs() {
    const { packs: kept, pack: on } = settings();
    const list = [];
    for (const id of Object.keys(kept).filter((name) => /^[a-z0-9-]{1,32}$/.test(name)).slice(0, LIMITS.packs)) {
      const state = kept[id] || {};
      try {
        const pack = readPack(id);
        const values = within(pack.sliders, state.values);
        // The picture itself only once, by packPicture(): the page asks for the rest every two seconds.
        list.push(Object.assign({}, pack, { id, on: id === on, picture: pack.picture ? seenPacks.get(id).key : null, problem: line(state.problem, 200), sliders: pack.sliders.map((slider, i) => Object.assign({}, slider, { value: values[i] })) }));
      } catch (error) { // its file is gone, or somebody changed it
        list.push({ id, name: id, author: '', version: '', about: '', base: '', sliders: [], picture: null, on: false, problem: /shader pack/.test(error.message) ? error.message : 'Its file is gone. Import it again.' });
      }
    }
    return list;
  }
  function packPicture(id) {
    try { return Object.prototype.hasOwnProperty.call(settings().packs, id) ? readPack(id).picture : null; } catch (error) { return null; }
  }
  const packOn = () => packs().find((pack) => pack.on) || null;

  function importPack(file) {
    if (fs.statSync(file).size > shaderpack.LIMITS.file) throw new Error('That file is too big for a shader pack.');
    const bytes = fs.readFileSync(file);
    const pack = shaderpack.read(bytes, packKey);
    const state = settings();
    if (!state.packs[pack.id] && Object.keys(state.packs).length >= LIMITS.packs) throw new Error(`You have ${LIMITS.packs} shader packs. Remove one first.`);
    write(packFile(pack.id), bytes);
    state.packs[pack.id] = { values: (state.packs[pack.id] || {}).values || [], problem: '' };
    save();
    log(`Shader pack imported: ${pack.name} ${pack.version}.`);
    return pack;
  }

  function setPack(id, { on, values } = {}) {
    const pack = packs().find((entry) => entry.id === id);
    if (!pack || !pack.base) throw new Error('That shader pack is gone.');
    const state = settings();
    if (Array.isArray(values)) state.packs[id].values = within(pack.sliders, values);
    if (on === true) {
      changeLevel(pack.base);
      state.pack = id;
      state.packs[id].problem = ''; // tried again
    } else if (on === false && state.pack === id) state.pack = '';
    save();
    writeGameFile();
  }

  function removePack(id) {
    const state = settings();
    if (!Object.prototype.hasOwnProperty.call(state.packs, id)) return;
    delete state.packs[id];
    if (state.pack === id) state.pack = '';
    seenPacks.delete(id);
    save();
    writeGameFile();
    fs.rmSync(packFile(id), { force: true });
  }

  // What the DLL reads (tools/shaders/src/settings.cpp).
  function writeGameFile() {
    const { level, strength, rate, scale } = settings();
    const rows = [`level=${level}`, `rate=${rate}`, `strength=${strength.toFixed(2)}`];
    if (scale < 100) rows.push(`scale=${scale}`);
    const pack = level === 'off' ? null : packOn();
    if (pack) rows.push(`pack=${forGame(packFile(pack.id))}`, ...pack.sliders.map((slider) => `slider=${slider.value}`));
    for (const effect of level === 'off' ? [] : effects().filter((entry) => entry.on)) {
      rows.push(`effect=${forGame(effectFile(effect.id))}`, ...effect.sliders.map((slider) => `slider=${slider.value}`));
    }
    if (dlssHelper()) rows.push(`dlss=${forGame(dlssHelper())}`, `model=${settings().dlss}`);
    write(gameFile, `${rows.join('\n')}\n`);
  }

  async function importEffect(file) {
    if (fs.statSync(file).size > LIMITS.file) throw new Error('That file is too big for an effect (64 KB at most).');
    const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    const effect = readEffect(text, path.basename(file).replace(/\.[^.]*$/, ''));
    const id = effectId(effect);
    const state = settings();
    if (!state.own.includes(id) && state.own.length >= LIMITS.own) throw new Error(`You have ${LIMITS.own} effects. Remove one first.`);
    // One without a name of its own gets the file's, so it is found again.
    write(effectFile(id), /^[ \t]*\/\/[ \t]*name:/im.test(text) ? text : `${text}\n// name: ${effect.name}\n`);
    const wrong = await check(currentDll() || '', effectFile(id));
    if (!state.own.includes(id)) state.own.push(id);
    const before = state.effects[id] || {};
    state.effects[id] = { on: wrong ? false : before.on !== false, values: before.values || [], problem: wrong || '' };
    if (state.effects[id].on && effects().filter((entry) => entry.on).length > LIMITS.on) state.effects[id].on = false;
    save();
    writeGameFile();
    log(`Effect imported: ${effect.name}${wrong ? ` (${wrong})` : ''}.`);
    return { name: effect.name, problem: wrong || '' };
  }

  function setEffect(id, { on, values } = {}) {
    const effect = effects().find((entry) => entry.id === id);
    if (!effect) throw new Error('That effect is gone.');
    const state = settings();
    const next = Object.assign({ on: false, values: [], problem: '' }, state.effects[id]);
    if (typeof on === 'boolean') {
      if (on && !effect.on && effects().filter((entry) => entry.on).length >= LIMITS.on) throw new Error(`${LIMITS.on} effects at a time.`);
      next.on = on;
      if (on) next.problem = ''; // tried again
    }
    if (Array.isArray(values)) next.values = effect.sliders.map((slider, i) => (Number.isFinite(Number(values[i])) ? Math.min(slider.max, Math.max(slider.min, Number(values[i]))) : slider.value));
    state.effects[id] = next;
    save();
    writeGameFile();
  }

  function removeEffect(id) {
    const state = settings();
    if (!state.own.includes(id)) return;
    state.own = state.own.filter((other) => other !== id);
    delete state.effects[id];
    save();
    writeGameFile();
    fs.rmSync(effectFile(id), { force: true });
  }

  // --- the DLL ---------------------------------------------------------------------------

  let looked = null; // { key, marks }: the DLL that is here
  function knows(mark) {
    const file = currentDll();
    try {
      const stat = fs.statSync(file);
      const key = `${file} ${stat.size} ${stat.mtimeMs}`;
      if (!looked || looked.key !== key) {
        const bytes = fs.readFileSync(file);
        looked = { key, marks: [PACKS, SCALE].filter((entry) => bytes.includes(entry)) };
      }
      return looked.marks.includes(mark);
    } catch (error) { return false; }
  }
  const hashOf = (file) => { try { return sha256(fs.readFileSync(file)); } catch (error) { return null; } };
  const currentDll = () => [keptDll, ownDll].find((file) => file && fs.existsSync(file)) || null;

  // The one this server has, downloaded when it is not here yet. url null
  // (offline play): the one there is. idle: for a game with the level off, null
  // when this server wants none there. -> its sha256
  async function getDll(url, { idle = false } = {}) {
    if (url === null) {
      const have = currentDll();
      if (!have) throw new Error('Go online once to download the game graphics.');
      if (have !== keptDll) write(keptDll, fs.readFileSync(have));
      return hashOf(keptDll);
    }
    let response;
    try {
      response = await fetchFile(`${url}/api/launcher/shaders`, { signal: AbortSignal.timeout(idle ? 3000 : 8000) });
    } catch (error) {
      throw new Error('Could not reach the server for the game graphics.');
    }
    const about = response.ok ? await response.json().catch(() => null) : null;
    if (!about || !/^[0-9a-f]{64}$/.test(about.sha256) || !(about.size > 0 && about.size <= LIMITS.dll)) throw new Error('Your server does not have the game graphics yet.');
    server = about;
    if (idle && (about.idle !== true || settings().noIdle === about.sha256)) return null;
    if (hashOf(keptDll) === about.sha256) return about.sha256;
    let bytes = ownDll && hashOf(ownDll) === about.sha256 ? fs.readFileSync(ownDll) : null;
    if (!bytes) {
      try {
        response = await fetchFile(new URL(String(about.url || ''), `${url}/`).href, { signal: AbortSignal.timeout(60000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        bytes = Buffer.from(await response.arrayBuffer());
      } catch (error) {
        throw new Error(`Could not download the game graphics (${error.message}).`);
      }
      if (sha256(bytes) !== about.sha256) throw new Error('The game graphics did not download right. Try again.');
      log(`Downloaded the game graphics (${Math.round(bytes.length / 1024)} KB).`);
    }
    write(keptDll, bytes);
    return about.sha256;
  }

  const ours = (file, hash) => {
    if (settings().placed.includes(hash)) return true;
    try { return fs.readFileSync(file).includes(MARK); } catch (error) { return false; }
  };

  // Ours next to the game goes again; somebody else's stays (guard.js ends the
  // game for it). -> the sha256 of ours when it could not be removed
  function takeAway(target) {
    const hash = hashOf(target);
    if (!hash || !ours(target, hash)) return null;
    try { fs.rmSync(target, { force: true }); } catch (error) { /* a game still has it */ }
    return fs.existsSync(target) ? hash : null;
  }

  function place(target, hash) {
    const there = hashOf(target);
    if (there === hash) return;
    if (there && !ours(target, there)) throw new Error('Another program put its own d3d11.dll into the game\'s folder.');
    if (!settings().placed.includes(hash)) {
      settings().placed = [...settings().placed, hash].slice(-20);
      save();
    }
    write(target, fs.readFileSync(keptDll));
    if (hashOf(target) !== hash) throw new Error(REMOVED);
  }

  // --- a game ----------------------------------------------------------------------------

  function stopLooking() {
    if (running) clearInterval(running.timer);
    running = null;
  }

  // What the rows in the game's menu show at first.
  function menu() {
    const { level, rate } = settings();
    sent = { level, rate };
    return Object.assign({}, sent);
  }

  // A game without it. -> as prepare()
  function without(exe, note = null) {
    stopLooking();
    if (note) log(note);
    return { sha256: takeAway(path.join(path.dirname(exe), DLL)), env: {}, note, menu: menu() };
  }

  function failed(exe, why) {
    if (!wanted()) { // nobody asked for it
      log(`Without the game graphics. ${why}`);
      return without(exe);
    }
    problem = why;
    return without(exe, `This game runs without the game graphics. ${why}`);
  }

  async function prepare({ url = null, exe }) {
    const target = path.join(path.dirname(exe), DLL);
    const state = settings();
    if (state.dlss !== 'off') await dlss.look();
    const idle = !wanted();
    stopLooking();
    if (idle && (process.platform !== 'win32' || !hasRows(exe))) return without(exe);
    if (state.skip && !idle) {
      state.skip = false;
      state.note = '';
      save();
      return without(exe, 'The last game closed right away, so this one runs without the game graphics.');
    }
    try {
      const hash = await getDll(url, { idle });
      if (!hash || (idle && !fs.readFileSync(keptDll).includes(MENU))) return without(exe);
      if (dlssHelper()) await dlss.getHelper(url === null ? null : server.dlss || {}, url).catch((error) => dlss.wrong(error.message));
      place(target, hash);
      writeGameFile();
      fs.rmSync(`${gameFile}.status`, { force: true });
      running = { target, sha256: hash, used: !idle, level: state.level !== 'off', picks: 0, timer: setInterval(learn, LOOK_MS) };
      if (running.timer.unref) running.timer.unref();
      problem = '';
      if (!idle) state.note = '';
      log(`Game graphics: ${packOn() ? `${packOn().name} on ` : ''}${state.level}${dlssHelper() ? `, DLSS ${state.dlss}` : state.scale < 100 ? `, resolution ${state.scale}%` : ''}.`);
      return { sha256: hash, env: { RADON_SHADERS_FILE: forGame(gameFile) }, note: null, menu: menu() };
    } catch (error) {
      return failed(exe, error.message);
    }
  }

  // outcome: joining.js's { code, seconds, stopped }; null when it never ran.
  function ended(outcome) {
    const status = learn();
    const state = settings();
    // What the client kept, unless it was changed here meanwhile.
    const picked = {};
    for (const key of ['level', 'rate']) if (outcome && outcome.menu && sent && outcome.menu[key] !== sent[key] && state[key] === sent[key]) picked[key] = outcome.menu[key];
    sent = null;
    take(picked);
    if (!running) return null;
    const { target, sha256: hash, used } = running;
    stopLooking();
    takeAway(target);
    // Closed by the launcher or in the usual way: nothing wrong.
    if (!outcome || outcome.stopped || outcome.code === 0 || outcome.seconds >= EARLY_SECONDS) {
      if (outcome && outcome.seconds >= EARLY_SECONDS && state.crashes) { state.crashes = 0; save(); }
      return null;
    }
    if (!used) { // it did nothing, so only this one: no more of it until it is wanted, or there is another one
      log('The game closed early with the game graphics off.');
      state.noIdle = hash;
      save();
      return null;
    }
    state.crashes += 1;
    log(`The game closed early with the game graphics on (${packOn() ? `${state.pack} on ` : ''}${state.level}, DLSS ${state.dlss}, resolution ${state.scale}%, ${(status && status.card) || 'no graphics card seen'}).`);
    if (state.crashes >= 2) {
      Object.assign(state, { level: 'off', pack: '', dlss: 'off', scale: 100, crashes: 0, skip: false });
      state.note = 'Turned off, because two games closed right away with it.';
      save();
      return 'The game graphics are off now, because two games closed right away with them.';
    }
    state.skip = true;
    state.note = 'The last game closed right away, so the next one runs without.';
    save();
    return 'The next game runs without the game graphics.';
  }

  // Picked in the game's menu.
  function take({ level, rate }) {
    const state = settings();
    const before = [state.level, state.rate];
    if (LEVELS.includes(level) && level !== state.level) changeLevel(level);
    if (RATES.includes(rate)) state.rate = rate;
    if (before[0] === state.level && before[1] === state.rate) return;
    save();
    writeGameFile(); // the player's effects come with a level
    log(`From the game's menu: shaders ${state.level}, frame rate limit ${state.rate || 'none'}.`);
    onPick();
  }

  function changeLevel(level) {
    Object.assign(settings(), { level, pack: '', crashes: 0, skip: false, noIdle: '', note: '' });
    if (running && level !== 'off') running.used = running.level = true;
  }

  // Reads what the DLL says, and keeps what is wrong with an effect.
  function learn() {
    if (!running) return null;
    let status;
    try { status = readStatus(fs.readFileSync(`${gameFile}.status`, 'utf8')); } catch (error) { return null; }
    const state = settings();
    let changed = false;
    for (const [id, wrong] of Object.entries(status.effects)) {
      if (!state.effects[id] || (state.effects[id].problem || '') === wrong) continue;
      state.effects[id].problem = wrong;
      changed = true;
    }
    const pack = status.pack && state.packs[status.pack.id];
    if (pack && (pack.problem || '') !== status.pack.problem) {
      pack.problem = status.pack.problem;
      changed = true;
    }
    if (changed) save();
    if (status.picks !== running.picks) {
      running.picks = status.picks;
      take({ level: status.asked, rate: status.rate });
    }
    return status;
  }

  // --- the settings page -----------------------------------------------------------------

  function info() {
    const status = learn();
    const state = settings();
    const { level, strength, rate, scale, note, dlss: model } = state;
    const exe = gameExe();
    return {
      level, strength, scale, note, problem,
      rate: !exe || !fs.existsSync(exe) || hasRows(exe) ? rate : null, // null: these game files have no limit to change
      rateWaits: Boolean(!running && playing() && sent && sent.rate !== rate),
      playing: status ? { card: status.card, level: status.level, problem: status.problem, dlss: status.dlss } : null,
      waits: Boolean(!running && playing() && wanted()), // a game without the DLL runs
      scaleProblem: dlssHelper() ? 'dlss' : scale === 100 ? '' : currentDll() && !knows(SCALE) ? 'old' : status ? status.scale : '', // old: the server's DLL
      dlss: dlss.about() ? Object.assign({ model }, dlss.about()) : null, // null: no card for it
      key: process.platform === 'win32' ? 'F8' : null, // main.js nextGameGraphics
      effects: effects(),
      packs: packKey ? packs() : null, // null: this launcher takes none
      packsWait: Boolean(state.pack && currentDll() && !knows(PACKS)), // the server's DLL is older than they are
    };
  }
  let playing = () => false;

  // DLSS works once both files are here; the player says when NVIDIA's may be downloaded.
  async function setDlss(model, url) {
    if (!MODELS.includes(model)) throw new Error('Unknown kind of DLSS.');
    Object.assign(settings(), { dlss: model, crashes: 0, skip: false });
    save();
    dlss.wrong('');
    if (model !== 'off' && await dlss.look()) await getDll(url).then(() => dlss.getHelper(url === null ? null : server.dlss || {}, url)).catch((error) => dlss.wrong(error.message));
    if (running && dlssHelper()) running.used = true;
  }
  async function getDlssFile() {
    await dlss.getFile();
    if (running && dlssHelper()) running.used = true;
    writeGameFile();
    return info();
  }

  async function set({ level, strength, rate, scale, dlss: model } = {}, url = null) {
    learn(); // something may have been picked in the game just now
    const state = settings();
    if (level !== undefined) {
      if (!LEVELS.includes(level)) throw new Error('Unknown level.');
      if (level !== state.level || state.pack) changeLevel(level);
    }
    if (rate !== undefined) {
      if (!RATES.includes(rate)) throw new Error('Unknown frame rate.');
      state.rate = rate;
    }
    if (scale !== undefined) {
      if (!SCALES.includes(scale)) throw new Error('Unknown resolution.');
      Object.assign(state, { scale, crashes: 0, skip: false, noIdle: '', note: '' });
      if (running && scale < 100) running.used = true;
    }
    if (Number.isFinite(strength)) state.strength = Math.min(1, Math.max(0, strength));
    if (model !== undefined) await setDlss(model, url);
    save();
    writeGameFile();
    if (level !== undefined || scale !== undefined) {
      problem = '';
      if ((state.level !== 'off' || state.scale < 100) && !running) await getDll(url).catch((error) => { problem = error.message; });
    }
    return info();
  }

  // The key in the game: one level up, then the packs, and round again. -> its name
  async function next() {
    learn();
    const own = packs().filter((pack) => pack.base);
    const now = own.findIndex((pack) => pack.on);
    const at = ((now < 0 ? LEVELS.indexOf(settings().level) : LEVELS.length + now) + 1) % (LEVELS.length + own.length);
    if (at >= LEVELS.length) setPack(own[at - LEVELS.length].id, { on: true });
    else await set({ level: LEVELS[at] });
    return at < LEVELS.length ? NAMES[at] : own[at - LEVELS.length].name;
  }

  // The window's requests; main.js calls this once.
  function register({ ipcMain, dialog, window, serverUrl, documents, isPlaying }) {
    playing = isPlaying;
    const address = () => { try { return serverUrl() || ''; } catch (error) { return ''; } };
    ipcMain.handle('shaders:get', () => dlss.look().then(info));
    ipcMain.handle('shaders:set', (event, options) => set(options || {}, address()));
    ipcMain.handle('shaders:dlss', () => getDlssFile());
    ipcMain.handle('shaders:effect', (event, id, change) => { setEffect(String(id), change || {}); return info(); });
    ipcMain.handle('shaders:remove', (event, id) => { removeEffect(String(id)); return info(); });
    ipcMain.handle('shaders:import', async () => {
      const pick = await dialog.showOpenDialog(window(), { title: 'Import an effect', filters: [{ name: 'Effect', extensions: ['hlsl'] }], properties: ['openFile'] });
      if (pick.canceled || !pick.filePaths.length) return { canceled: true };
      if (!currentDll()) await getDll(address()).catch(() => { /* then the game says what is wrong */ });
      const added = await importEffect(pick.filePaths[0]);
      return Object.assign(added, { info: info() });
    });
    // getDll as set() does, so that the player hears what is wrong before the next game.
    const fetched = () => (running ? null : getDll(address()).then(() => { problem = ''; }, (error) => { problem = error.message; }));
    ipcMain.handle('shaders:pack', async (event, id, change) => {
      setPack(String(id), change || {});
      if (change && change.on === true) await fetched();
      return info();
    });
    ipcMain.handle('shaders:pack-picture', (event, id) => packPicture(String(id)));
    ipcMain.handle('shaders:pack-remove', (event, id) => { removePack(String(id)); return info(); });
    ipcMain.handle('shaders:pack-import', async () => {
      const pick = await dialog.showOpenDialog(window(), { title: 'Import a shader pack', filters: [{ name: 'Shader pack', extensions: ['radonfx'] }], properties: ['openFile'] });
      if (pick.canceled || !pick.filePaths.length) return { canceled: true };
      const added = importPack(pick.filePaths[0]);
      setPack(added.id, { on: true });
      await fetched();
      return { name: added.name, info: info() };
    });
    ipcMain.handle('shaders:example', async () => {
      const pick = await dialog.showSaveDialog(window(), { title: 'Save the example', defaultPath: path.join(documents(), 'My effect.hlsl'), filters: [{ name: 'Effect', extensions: ['hlsl'] }] });
      if (pick.canceled || !pick.filePath) return { canceled: true };
      fs.writeFileSync(pick.filePath, effectText(EXAMPLE));
      return { file: path.basename(pick.filePath) };
    });
  }

  return { info, set, importEffect, setEffect, removeEffect, importPack, setPack, removePack, packPicture, prepare, without, lost: (exe) => failed(exe, REMOVED), ended, getDlssFile, active: () => running !== null && running.level, next, register, settings };
};
Object.assign(module.exports, { LEVELS, RATES, SCALES, MODELS, LIMITS, EXAMPLE, readEffect, effectId, readStatus, checkEffect });
