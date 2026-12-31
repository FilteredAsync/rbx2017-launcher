'use strict';

// Joining a multiplayer game, shared by play.js (playGame.bat) and the
// launcher. A client that only talks to http://localhost./ needs, unless the
// web server runs on this PC, a local proxy on port 80 that forwards its
// requests to the central web server. The client folder may also hold a second
// client set up for the server's public names (directClient below), which
// talks to them itself and needs no proxy. The game connection goes straight
// to the game server when the server offers that (connect: 'direct' in the
// join answer; the 0.300 client connects where its join script says);
// otherwise through a local UDP relay on 127.0.0.1 (lib/relay.js).

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const core = require('./core');
const platform = require('./platform');
const proxy = require('./proxy');
const relay = require('./relay');

const CONFIG = core.rootPath('config', 'client.json');
const CLIENT_EXE = core.rootPath('Client', 'RobloxPlayerBeta.exe');

// Linux: the client runs under Wine (lib/clientwine.js), and only the
// rbx2017.com client (directClient below): the other one needs a proxy on
// port 80, which needs root there.
const LINUX = process.platform === 'linux';

// Windows 7 and 8: their WinInet may not get through TLS with the VPS's
// certificate, so the client there uses the same names over plain HTTP (the
// VPS serves both; tools/vps/setup-vps.sh --android).
const OLD_TLS = process.platform === 'win32' && /^6\.[12]\./.test(os.release());

// The second client next to the usual one, set up for the server's public names
// by tools/patch-0300-client.py --domain: RobloxPlayerBetaDirect.exe (which
// reads AppSettingD.xml), with ClientDirect.txt holding the base address to
// start it with (e.g. https://m.rbx2017.com/; http on Windows 7 and 8).
// Returns { exe, base }, or null to start RobloxPlayerBeta.exe through the
// proxy. Launchers before 1.21.1 always start RobloxPlayerBeta.exe, so the same
// game files work with them.
function directClient(exe) {
  const folder = path.dirname(exe);
  const direct = path.join(folder, 'RobloxPlayerBetaDirect.exe');
  const text = core.readText(path.join(folder, 'ClientDirect.txt'));
  if (text === null || !core.isFile(direct)) return null;
  const base = text.trim();
  if (!/^https?:\/\/m\.[a-z0-9-]+(?:\.[a-z0-9-]+)+\/$/i.test(base)) return null;
  return { exe: direct, base: OLD_TLS ? base.replace(/^https:/i, 'http:') : base };
}

// A client that closes this soon after starting did not get into the game
// (blocked, crashed while loading, or closed by another Roblox).
const EARLY_EXIT_SECONDS = 20;

// Windows exit codes worth a word for the player.
const EXIT_HINTS = {
  0xC0000005: 'It crashed (access violation).',
  0xC0000135: 'Windows could not find a DLL it needs.',
  0xC0000142: 'Windows could not start it (a DLL failed to load).',
  0xC0000409: 'It stopped itself after an internal error.',
};

// 0, 1, ... as is; Windows status codes in hex (3221225477 -> 0xC0000005).
function exitCodeText(code) {
  if (code === null || code === undefined) return 'none';
  const unsigned = code >>> 0;
  return unsigned > 0xffff ? `0x${unsigned.toString(16).toUpperCase()}` : String(code);
}

// What to tell the player when the client closed soon after it started;
// null when it ran normally or was closed from the launcher.
// outcome: { code, seconds, stopped }
function earlyExitProblem({ code, seconds, stopped }) {
  if (stopped || !(seconds < EARLY_EXIT_SECONDS)) return null;
  const hint = code === null || code === undefined ? '' : EXIT_HINTS[code >>> 0] || '';
  const after = Math.round(seconds);
  // Whole sentences: the launcher translates one after the other.
  const closed = after < 2 ? `Roblox closed right after starting (exit code ${exitCodeText(code)}).` : `Roblox closed ${after} seconds after starting (exit code ${exitCodeText(code)}).`;
  const help = LINUX ? ['Check that Wine runs 32-bit programs (wine32 installed), then try again.']
    : [hint, 'If your antivirus put RobloxPlayerBeta.exe in quarantine, restore and allow it.', 'If the real Roblox is open, close it and try again.'];
  return [closed, ...help].filter(Boolean).join(' ');
}

// A spawn failure, for the player.
function startProblem(error) {
  const code = error && error.code;
  if (LINUX && code === 'ENOENT') return require('./clientwine').INSTALL_HINT;
  if (code === 'ENOENT') return 'RobloxPlayerBeta.exe is missing from the game files. If your antivirus removed it, restore it, or download the game files again (Settings > Storage).';
  if (['EACCES', 'EPERM', 'UNKNOWN', 'EBUSY'].includes(code)) return `Windows or your antivirus did not let RobloxPlayerBeta.exe start (${code}). Check your antivirus's quarantine and allow it.`;
  return `could not start the client: ${error && error.message ? error.message : error}`;
}

// The 2017 client and Studio get a profile folder of their own. They find
// AppData and Documents through USERPROFILE (not LOCALAPPDATA), so with it
// their settings (GlobalBasicSettings_13.xml, GlobalSettings_13.xml, the
// same names the real Roblox uses), logs and autosaves stay out of the real
// Roblox's folders.
const PROFILE = core.rootPath('profile');
const PROFILE_LOCAL_APPDATA = path.join(PROFILE, 'AppData', 'Local');

// Their temp folder too (TEMP and TMP, Windows only). The engine keeps its
// asset cache in <temp>\Roblox\http, and today's Roblox and Studio delete
// that folder about a minute and a half after they start. A 2017 client
// running then saved nothing more, and the next join downloaded it all again.
const PROFILE_TEMP = path.join(PROFILE_LOCAL_APPDATA, 'Temp');

function isolatedEnv() {
  for (const parts of [['AppData', 'Local'], ['AppData', 'Roaming'], ['Documents']]) {
    try { fs.mkdirSync(path.join(PROFILE, ...parts), { recursive: true }); } catch (error) { /* spawn still works; it just isn't isolated */ }
  }
  const env = Object.assign({}, process.env, { USERPROFILE: PROFILE });
  if (process.platform === 'win32') {
    try {
      fs.mkdirSync(PROFILE_TEMP, { recursive: true });
      // Windows names are case-insensitive: drop "Temp", "tmp" and the like first.
      for (const name of Object.keys(env)) if (/^(?:temp|tmp)$/i.test(name)) delete env[name];
      env.TEMP = PROFILE_TEMP;
      env.TMP = PROFILE_TEMP;
    } catch (error) { /* the shared temp folder still works */ }
  }
  return env;
}

// The client writes the player's settings (GlobalBasicSettings_13.xml: mouse,
// volume, graphics) only while it closes normally, so stop() first asks its
// window to close and ends the process only when that did not work in time.
const CLOSE_GRACE_MS = 6000;
// The program a join starts, for the launcher to check it first (Launcher/guard.js).
function clientExe() {
  const direct = directClient(CLIENT_EXE);
  return direct ? direct.exe : CLIENT_EXE;
}

// Asks the client's window to close, like its X does. closeWindow(pid) is the
// launcher's own way (Launcher/embed.js): it also reaches a game inside the
// launcher's window (a child window, which taskkill does not see) and asks
// every window, while taskkill can stop at one Windows itself put in the
// program (Windows 11's input indicators). Resolves false when no window
// could be asked.
async function askToClose({ pid, exe, closeWindow = null }) {
  if (closeWindow) {
    try { if (await closeWindow(pid)) return true; } catch (error) { /* taskkill then */ }
  }
  // Without /F taskkill only posts WM_CLOSE. Under Wine a Windows program has
  // another process ID than the one Linux sees, so there it goes by name (the
  // client has a Wine prefix of its own, so no other program can match).
  const [command, args, options] = LINUX
    ? [process.env.WINE || 'wine', ['taskkill', '/IM', path.basename(exe)], { env: require('./clientwine').env() }]
    : ['taskkill', ['/PID', String(pid)], { windowsHide: true }];
  return new Promise((resolve) => {
    const asking = spawn(command, args, Object.assign({ stdio: 'ignore' }, options));
    const timer = setTimeout(() => { asking.kill(); resolve(false); }, CLOSE_GRACE_MS);
    asking.on('error', () => { clearTimeout(timer); resolve(false); });
    asking.on('exit', (code) => { clearTimeout(timer); resolve(code === 0); });
  });
}

// Closes a running client: asked first, ended after CLOSE_GRACE_MS (at once
// when it has no window to ask, e.g. while it is still loading).
function closeClient(child, { exe, closeWindow = null, graceMs = CLOSE_GRACE_MS } = {}) {
  const running = () => child.exitCode === null && child.signalCode === null;
  const end = () => {
    if (!running()) return;
    try { child.kill(); } catch (error) { /* already gone */ }
  };
  if (!running() || !child.pid) return;
  const timer = setTimeout(end, graceMs);
  child.once('exit', () => clearTimeout(timer));
  askToClose({ pid: child.pid, exe, closeWindow }).then((asked) => { if (!asked) end(); });
}

// Studio reads GlobalBasicSettings_13.xml when it starts and writes it back as
// it was when it closes, so what a player changed in a game meanwhile was gone.
// The game's own copy: made when a client closed normally (it has just saved),
// and put back before the next one starts.
function settingsFiles() {
  const dir = path.join(LINUX ? require('./clientwine').localAppData() : PROFILE_LOCAL_APPDATA, 'Roblox');
  return { file: path.join(dir, 'GlobalBasicSettings_13.xml'), copy: path.join(dir, 'GlobalBasicSettings_13.game.xml') };
}

function wholeSettings(file) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    return /<\/roblox>\s*$/.test(text) && text.includes('UserGameSettings') ? text : null;
  } catch (error) {
    return null;
  }
}

function keepGameSettings(startedAt, files = settingsFiles()) {
  try {
    if (fs.statSync(files.file).mtimeMs < startedAt) return false; // not saved by this client
    const text = wholeSettings(files.file);
    if (!text) return false;
    fs.writeFileSync(`${files.copy}.new`, text);
    fs.renameSync(`${files.copy}.new`, files.copy);
    return true;
  } catch (error) {
    return false;
  }
}

function putBackGameSettings(files = settingsFiles()) {
  const text = wholeSettings(files.copy);
  if (!text || text === wholeSettings(files.file)) return false;
  try {
    fs.writeFileSync(files.file, text);
    return true;
  } catch (error) {
    return false;
  }
}

// Studio's plugins folder is AppData\Local\ROBLOX2017 Revival\Plugins under
// the real home folder (its Qt side ignores USERPROFILE). Before Studio files
// had tools/patch-2017-isolation.py's folder patch it was AppData\Local\Roblox\
// Plugins, the current Roblox Studio's, whose plugins don't compile in 2017.
// Settings Studio saved then keep that path; this moves it. True when changed.
function moveStudioPluginsSetting(home = require('os').homedir()) {
  const file = path.join(PROFILE_LOCAL_APPDATA, 'Roblox', 'GlobalSettings_13.xml');
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (error) { return false; }
  const base = home.replace(/\\/g, '/').replace(/\/+$/, '');
  const old = `${base}/AppData/Local/Roblox/Plugins`.toLowerCase();
  const pattern = /(<QDir name="PluginsDir">)([^<]*)(<\/QDir>)/;
  const match = text.match(pattern);
  if (!match || match[2].replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() !== old) return false;
  const moved = text.replace(pattern, (all, open, value, close) => `${open}${base}/AppData/Local/ROBLOX2017 Revival/Plugins${close}`);
  fs.writeFileSync(file, moved);
  return true;
}

// Where the 2017 client writes its log, log_<hex>_<n>.txt; before 1.9.0 that
// was %LOCALAPPDATA%\Roblox\logs.
function clientLogDirs() {
  const dirs = [path.join(LINUX ? require('./clientwine').localAppData() : PROFILE_LOCAL_APPDATA, 'Roblox', 'logs')];
  if (process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, 'Roblox', 'logs'));
  return dirs;
}

// The last lines of the client's own log written since startedAt, or [].
function clientLogTail(startedAt, lines = 15) {
  const dirs = clientLogDirs();
  let newest = null;
  try {
    for (const dir of dirs) {
      // The shared folder may hold another program's log of the same name.
      if (newest) break;
      let names = [];
      try { names = fs.readdirSync(dir); } catch (error) { continue; }
      for (const name of names) {
        if (!/^log_[0-9A-F]{4,8}_\d+\.txt$/i.test(name)) continue;
        const stat = fs.statSync(path.join(dir, name));
        if (stat.mtimeMs >= startedAt - 2000 && (!newest || stat.mtimeMs > newest.mtimeMs)) newest = { dir, name, mtimeMs: stat.mtimeMs };
      }
    }
    if (!newest) return [];
    const text = fs.readFileSync(path.join(newest.dir, newest.name), 'utf8');
    // Players share this log: leave out join tickets and signatures.
    const redact = (line) => line.replace(/\b(ticket|sig|t)=[^&\s"\\]+/gi, '$1=…');
    return [`(${newest.name})`, ...text.split(/\r?\n/).filter((line) => line.trim()).slice(-lines).map(redact)];
  } catch (error) {
    return [];
  }
}

function validUsername(name) {
  return /^[A-Za-z0-9_]{3,20}$/.test(String(name || ''));
}

function loadConfig() {
  return core.readJsonFile(CONFIG) || {};
}

function saveConfig(config) {
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  fs.writeFileSync(CONFIG, JSON.stringify(config, null, 4) + '\n');
}

async function fetchGames(centralUrl) {
  let response;
  try {
    response = await fetch(`${centralUrl}/api/games`, { signal: AbortSignal.timeout(10000) });
  } catch (error) {
    throw new Error(`could not reach the web server at ${centralUrl}: ${error.cause && error.cause.code ? error.cause.code : error.message}`);
  }
  if (!response.ok) throw new Error(`the web server at ${centralUrl} answered HTTP ${response.status}`);
  const data = await response.json();
  return Array.isArray(data.games) ? data.games : [];
}

// Asks the web server for a join ticket (lib/launcherapi.js): with a session
// token the player joins as that account, without one as a guest.
// request: { placeId } (any server of the game with room), { gameId } (that
// server) or { privateId } (a private server); a plain string is a game ID.
// When the game has no server with room, the web server starts one and
// answers 202 { starting }: this asks again every few seconds (onWait is
// told each time) until the server is up, cancelled() is true, or waitMs.
// -> { ticket, name, userId, guest, game: { id, name, placeId, address } }
async function joinTicket(centralUrl, request, token, { onWait = null, cancelled = () => false, waitMs = 180000 } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const body = JSON.stringify(Object.assign({}, request && typeof request === 'object' ? request : { gameId: request }, { guest: !token }));
  const until = Date.now() + waitMs;
  for (;;) {
    let response;
    try {
      response = await fetch(`${centralUrl}/api/launcher/join`, { method: 'POST', headers, body, signal: AbortSignal.timeout(10000) });
    } catch (error) {
      throw new Error(`could not reach the web server at ${centralUrl}: ${error.cause && error.cause.code ? error.cause.code : error.message}`);
    }
    let data = {};
    try { data = await response.json(); } catch (error) { data = {}; }
    if (response.status === 404 && !data.error) throw new Error('this server is too old for launcher sign-in; update its server files');
    if (!response.ok) throw new Error(data.error || `the web server answered HTTP ${response.status}`);
    if (!data.starting) return data;
    if (Date.now() > until) throw new Error('The game server took too long to start. Try again in a minute.');
    if (onWait) onWait(data.message || 'Starting a server…');
    await new Promise((resolve) => setTimeout(resolve, Math.min(5000, Math.max(1000, Number(data.retryMs) || 2000))));
    if (cancelled()) throw Object.assign(new Error('Cancelled.'), { cancelled: true });
  }
}

// Starts the client in game ({ id, name, address }). Resolves once the client
// is running, with { exited, stop() }; "exited" resolves when the client
// closes (proxy and relay are closed then too).
// With a ticket (from joinTicket) the server decides who joins; a bare
// username works only on servers with "allowNamedJoins" (otherwise the
// player becomes a guest). exe: another client that talks to
// http://localhost./ (the launcher's offline play, Launcher/offline.js).
// extraEnv: more for the client's environment (Launcher/shaders.js).
// menu: what the two rows in the game's menu show (lib/gamemenu.js); what they
// say after a normal end is the outcome's menu.
// closeWindow: see askToClose. stop() returns at once; "exited" resolves when
// the client is gone, up to CLOSE_GRACE_MS later.
async function joinGame({ centralUrl, username, ticket = null, name = null, game, log = console.log, dryRun = false, exe: localExe = null, closeWindow = null, extraEnv = {}, menu = null }) {
  if (process.platform !== 'win32' && !LINUX) throw new Error('the 2017 client runs on Windows, and on Linux with Wine');
  const exe = localExe || CLIENT_EXE;
  if (!core.isFile(exe)) throw new Error(`The game client is missing (${exe}). If your antivirus removed it, restore it, or download the game files again (Settings > Storage).`);
  if (!ticket && !validUsername(username)) throw new Error('the username needs 3-20 letters, digits or _');
  const userId = ticket ? null : core.localUserId(username);

  // Shared with Studio (both need port 80); closed when neither runs. A client
  // set up for the public names goes there itself.
  const direct = localExe ? null : directClient(exe);
  if (LINUX && !dryRun) {
    const clientwine = require('./clientwine');
    if (!direct && !localExe) throw new Error('These game files have no client for the server\'s public address, which Linux needs. Download the game files again (Settings > Storage).');
    if (!clientwine.wineVersion()) throw new Error(clientwine.INSTALL_HINT);
    await clientwine.ensurePrefix(log);
  }
  const home = direct ? direct.base : 'http://localhost./';
  let localProxy = null;
  if (direct) {
    log(`The client talks to ${direct.base} itself.`);
  } else if (!proxy.centralIsLocalPort80(centralUrl)) {
    localProxy = await proxy.acquireProxy(centralUrl, log);
    log(`Forwarding the client's web requests to ${centralUrl}.`);
  }
  // The game connection: straight to the game server when the server offers
  // it, else through a local relay.
  const connectDirect = game.connect === 'direct';
  let gameRelay = null;
  if (connectDirect) {
    log(`The client connects to the game server (${game.address}) itself.`);
  } else {
    try {
      gameRelay = await relay.startRelay(game.address, log);
    } catch (error) {
      if (localProxy) localProxy.release();
      throw new Error(`could not reach the game address ${game.address}: ${error.message}`);
    }
    log(`Relaying the game connection to ${gameRelay.target}.`);
  }
  const closeAll = () => {
    if (gameRelay) gameRelay.close();
    if (localProxy) localProxy.release();
  };

  const who = ticket ? `ticket=${ticket}` : `username=${encodeURIComponent(username)}&id=${userId}`;
  const connect = connectDirect ? 'connect=direct' : `relayport=${gameRelay.port}`;
  const joinUrl = `${home}game/placelauncher.ashx/?gameId=${encodeURIComponent(game.id)}&${who}&${connect}`;
  const args = ['--play', '-a', `${home}Login/Negotiate.ashx/`, '-t', 'Test', '-j', joinUrl];
  if (dryRun) {
    log(`Would start the client with ${args.join(' ')}`);
    closeAll();
    return { userId, exited: Promise.resolve(), stop() {} };
  }

  log(`Joining "${game.name}" as ${ticket ? name || 'your account' : `${username} (user ID ${userId})`}.`);
  if (putBackGameSettings()) log('Studio had changed the game\'s settings (volume, mouse, graphics): the player\'s are back.');
  if (menu) require('./gamemenu').put(Object.values(settingsFiles()), menu);
  const startedAt = Date.now();
  let stopped = false;
  let child;
  try {
    // Linux: "wine RobloxPlayerBetaDirect.exe ..." in the client's own prefix;
    // Wine keeps the PID, so stop() and the exit code are the client's.
    child = LINUX
      ? platform.spawnExe(direct ? direct.exe : exe, args, { cwd: path.dirname(exe), stdio: 'ignore', env: require('./clientwine').env(Object.assign({}, process.env, extraEnv)) })
      : spawn(direct ? direct.exe : exe, args, {
        cwd: path.dirname(exe),
        stdio: 'ignore',
        env: Object.assign(isolatedEnv(), extraEnv),
      });
  } catch (error) {
    // Windows refuses some files at once (spawn UNKNOWN: blocked, damaged or
    // not a program) instead of through the 'error' event.
    closeAll();
    const problem = startProblem(error);
    log(`${problem} [${error.message}]`);
    throw Object.assign(new Error(problem), { code: error.code });
  }
  if (child.pid) log(`The client started (process ${child.pid}).`);
  // Resolves with { code, seconds, stopped, problem }: problem says what went
  // wrong when the client closed soon after it started (else null).
  const exited = new Promise((resolve, reject) => {
    child.on('exit', (code, signal) => {
      closeAll();
      const saved = code === 0 && keepGameSettings(startedAt);
      const seconds = (Date.now() - startedAt) / 1000;
      const outcome = { code, signal, seconds, stopped, problem: null, menu: menu && saved ? require('./gamemenu').read(settingsFiles().file) : null };
      log(`The client closed after ${seconds < 120 ? `${Math.round(seconds)} s` : `${Math.round(seconds / 60)} min`} (exit code ${exitCodeText(code)}${stopped ? ', closed from the launcher' : ''}).`);
      outcome.problem = earlyExitProblem(outcome);
      if (outcome.problem) {
        log(outcome.problem);
        for (const line of clientLogTail(startedAt)) log(`  client log: ${line}`);
      }
      resolve(outcome);
    });
    child.on('error', (error) => {
      closeAll();
      const problem = startProblem(error);
      log(`${problem} [${error.message}]`);
      reject(Object.assign(new Error(problem), { code: error.code }));
    });
  });
  return {
    userId,
    pid: child.pid,
    exe: direct ? direct.exe : exe,
    exited,
    stop({ graceMs = CLOSE_GRACE_MS } = {}) {
      if (stopped) return;
      stopped = true;
      closeClient(child, { exe: direct ? direct.exe : exe, closeWindow, graceMs });
    },
  };
}

module.exports = {
  joinGame, joinTicket, fetchGames, validUsername, loadConfig, saveConfig, CONFIG, CLIENT_EXE,
  earlyExitProblem, startProblem, exitCodeText, clientLogTail, clientLogDirs, EARLY_EXIT_SECONDS, isolatedEnv, PROFILE, PROFILE_LOCAL_APPDATA,
  moveStudioPluginsSetting, closeClient, CLOSE_GRACE_MS, clientExe,
  keepGameSettings, putBackGameSettings,
};
