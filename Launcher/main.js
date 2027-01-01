'use strict';

// Radon Player: one window for playing, hosting and running the web
// server. The work is done by the same modules as playGame.bat, hostGame.bat
// and startWeb.bat (RobloxClient/Webserver/node/lib), so the console scripts
// and the launcher behave the same. Node scripts run on Electron's own Node,
// so players do not need Node.js installed.

// Fills in what Electron 22 (the Windows 7 build) lacks; first, before anything uses fetch.
const legacy = require('./legacy');
const { app, BrowserWindow, ipcMain, shell, clipboard, dialog, protocol, screen, globalShortcut, Notification, nativeImage, net: electronNet } = require('electron');
const { spawn, spawnSync } = require('child_process');
const dns = require('dns').promises;
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const bootstrapper = require('./bootstrapper');
const { LINK_SCHEME, linkIn, linkPlay } = require('./playlink');
const launcherPages = require('./interface');
const installMode = require('./installmode');
const folderOf = require('./folders');

// Settings, themes, music and the log stay where they were when this was the
// "RobloxClient Launcher" (up to 2.2.0). First, before anything opens them.
// RADON_TEST_DATA: a test copy, with a folder of its own. It leaves the PC's
// rbx2017:// links and the updates to the installed launcher.
const TEST_COPY = Boolean(process.env.RADON_TEST_DATA);
const APP_ID = TEST_COPY ? 'com.rbx2017.launcher.test' : 'com.rbx2017.launcher';
const APP_DATA = TEST_COPY ? path.resolve(process.env.RADON_TEST_DATA) : path.join(app.getPath('appData'), 'RobloxClient Launcher');
fs.mkdirSync(APP_DATA, { recursive: true });
app.setPath('userData', APP_DATA);

// Menu music is the server's (config/menu-music.mp3, served to the window as
// launcher-media://menu-music) or the player's own files (app data\music,
// launcher-media://own-music/<id>); neither is part of the app.
// launcher-net:// brings the window pictures, meshes and item data from the
// web server and the client's own content files (account.js), the menu's
// sound effects too (stream: audio loads fail at random without it).
protocol.registerSchemesAsPrivileged([
  { scheme: 'launcher-media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
  { scheme: 'launcher-net', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: launcherPages.SCHEME, privileges: { standard: true, secure: true } }, // the pages (interface.js)
]);

// The RobloxClient folder: the first folder above this app that has the client.
// The Linux AppImage runs from a read-only image: there it is
// ~/.local/share/rbx2017, with the app's server code copied in (linux.js).
function findRoot() {
  if (app.isPackaged && process.platform === 'linux') {
    try {
      return require('./linux').prepareRoot(path.dirname(process.execPath), app.getVersion());
    } catch (error) {
      console.error(`Could not set up the game folder: ${error.message}`);
      return null;
    }
  }
  const start = app.isPackaged ? path.dirname(process.execPath) : __dirname;
  const hasWeb = (dir) => fs.existsSync(path.join(dir, 'Webserver', 'node', 'lib'));
  let firstWeb = null;
  let dir = start;
  for (let i = 0; i < 8; i++) {
    // A server-only folder (no Client) works too: it can run the web server
    // and host, just not play.
    const hasGame = fs.existsSync(path.join(dir, 'Client', 'RobloxPlayerBeta.exe')) || fs.existsSync(path.join(dir, 'Server', 'RCCService.exe'));
    if (hasWeb(dir)) {
      if (hasGame) return dir;
      if (firstWeb === null) firstWeb = dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // A fresh install of the small installer has no game files yet: its own
  // folder is the root, and the setup screen downloads them into it.
  return firstWeb;
}

const ROOT = findRoot();
const lib = (name) => require(path.join(ROOT, 'Webserver', 'node', 'lib', name));
const account = ROOT === null ? null : require('./account')({ ROOT, lib });

let win = null;
// Set once quitting with Studio open was asked (or an update restart needs no asking).
let quitWithStudioConfirmed = false;
let hostSession = null;
let playSession = null;
let webChild = null;
// The bootstrapper while a game is starting (bootstrapper.js), else null.
let boot = null;
// The player chose to quit: a game that ends now brings no window back.
let quitting = false;
// The window was opened minimised for a website Play and not looked at yet.
let windowBehind = false;

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

// --- launcher log ---------------------------------------------------------------
// What the window's game log shows (joining, game files, Studio) also goes to
// launcher.log in the launcher's app data folder, which updates keep: a
// player can send it when the game does not start (Settings > About > Open
// launcher log). 1 MB, then it moves to launcher.old.log. The host and web
// server logs have their own files in Webserver\node\logs.
const LOG_FILE_AREAS = new Set(['play', 'launcher']);
const LOG_MAX_BYTES = 1024 * 1024;
let logFilePath = null;

function launcherLogFile() {
  if (!logFilePath) logFilePath = path.join(app.getPath('logs'), 'launcher.log');
  return logFilePath;
}

function writeLogFile(area, line) {
  try {
    const file = launcherLogFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      if (fs.statSync(file).size > LOG_MAX_BYTES) fs.renameSync(file, path.join(path.dirname(file), 'launcher.old.log'));
    } catch (error) { /* no log yet */ }
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    fs.appendFileSync(file, `${stamp}  ${area.padEnd(8)} ${line}\n`);
  } catch (error) {
    // Logging must never break anything.
  }
}

function logger(area) {
  return (line) => {
    if (LOG_FILE_AREAS.has(area)) writeLogFile(area, String(line));
    send('log', { area, line: String(line), time: new Date().toLocaleTimeString() });
  };
}

// --- the launcher's own settings (options.js) -----------------------------------------
let optionsModule = null;
function launcherOptions() {
  if (!optionsModule) {
    const joining = lib('joining');
    optionsModule = require('./options')({ load: () => joining.loadConfig(), save: (config) => joining.saveConfig(config) });
  }
  return optionsModule;
}

function changeOptions(change) {
  const options = launcherOptions().set(change);
  if (change && 'cacheGB' in change) trimGameCache();
  return options;
}

// --- logs to the server after a game or a failure (logsender.js) ----------------------
let logsModule = null;
function logs() {
  if (!logsModule) {
    logsModule = require('./logsender')({
      dir: path.join(app.getPath('userData'), 'unsent-logs'), launcherLog: launcherLogFile, gameLogDirs: () => lib('joining').clientLogDirs(),
      version: app.getVersion(), system: `${process.platform === 'win32' ? 'Windows' : 'Linux'} ${os.release()}`,
      on: () => launcherOptions().get().sendLogs, post: (bytes) => account.sendLogs(account.serverUrl(), bytes),
      scrub: require('./scrub')({ names: [os.userInfo().username, os.hostname()], home: os.homedir() }), log: logger('launcher'),
    });
  }
  return logsModule;
}
// What the server itself answered (a private game, a full server) is no failure.
function joinFailed(error) {
  if (!(error.status >= 400 && error.status < 500) && !error.offline) logs().failed('join', error.message);
}
function launcherFailed(what, error) {
  const text = `${what}: ${error && error.stack ? error.stack : error}`;
  writeLogFile('launcher', text);
  if (app.isReady()) logs().failed('launcher', text);
}
// Electron still shows its own message; this only writes it down.
process.on('uncaughtExceptionMonitor', (error) => launcherFailed('Error in the launcher', error));
process.on('unhandledRejection', (error) => launcherFailed('Error in the launcher (not waited for)', error));

// --- standalone: no launcher window (installmode.js, standalone.js) ----------------------
let installModule = null;
function installKind() {
  if (!installModule) {
    // A test copy gets shortcuts of its own.
    const startMenu = TEST_COPY ? path.join(APP_DATA, 'start-menu') : path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    if (TEST_COPY) fs.mkdirSync(startMenu, { recursive: true });
    const studioIcon = path.join(path.dirname(process.execPath), 'studio.ico');
    installModule = installMode({
      file: path.join(ROOT, 'config', 'install.ini'), exe: process.execPath, startMenu, desktop: TEST_COPY ? '' : folderOf(app, 'desktop'),
      studioIcon: fs.existsSync(studioIcon) ? studioIcon : '', shell: app.isPackaged && process.platform === 'win32' ? shell : null, appId: APP_ID, log: logger('launcher'),
    });
  }
  return installModule;
}
// A launcher window that is open stays one until it is closed.
const isStandalone = () => installKind().mode() === 'standalone' && !(win && !win.isDestroyed());

function setInstallMode(mode) {
  installKind().set(mode);
  if (!TEST_COPY) standalone().tasks(mode === 'standalone');
  if (process.platform === 'linux') registerLinkScheme();
  logger('launcher')(`Installed as: ${mode}.`);
  return mode;
}

// The small windows' language until one is picked.
const pcLanguage = () => require('./options').languageOf(launcherPages.pcLanguages(app));

let standaloneModule = null;
function standalone() {
  if (!standaloneModule) {
    let progress = null;
    onStudioProgress = (info) => { if (progress) progress(info); };
    const graphics = require('./shaders').LEVELS.map((level) => [level, { off: 'Off', low: 'Low', medium: 'Medium', high: 'High', rays: 'Ray tracing' }[level] || level]);
    const now = (note = '') => {
      const { cacheGB, sendLogs, language } = launcherOptions().get();
      const { level, rate } = gameShaders().info();
      return { levels: process.platform === 'win32' ? graphics : [], graphics: level, rate: process.platform === 'win32' ? rate : null, cacheGB, sendLogs, language: language || pcLanguage(), mode: installKind().mode(), version: app.getVersion(), note };
    };
    standaloneModule = require('./standalone')({
      BrowserWindow, ipcMain, dialog, app, bootstrapper, icon: windowIcon(), site: 'https://www.rbx2017.com', log: logger('play'),
      openPage: (url) => (TEST_COPY ? logger('launcher')(`Would open ${url}`) : shell.openExternal(url)),
      studio: {
        files: studioFiles, running: studioRunning, url: () => account.serverUrl(), open: () => openStudio(account.serverUrl()),
        onProgress: (show) => { progress = show; return () => { progress = null; }; },
      },
      settings: {
        get: () => now(),
        openLog: () => { shell.showItemInFolder(launcherLogFile()); },
        async set({ graphics: level, rate, mode, ...options }) {
          let note = '';
          if (Object.keys(options).length) changeOptions(options);
          if (level !== undefined || rate !== undefined) note = (await gameShaders().set({ level, rate }, account.serverUrl())).problem || '';
          if (mode !== undefined && setInstallMode(mode) === 'launcher') {
            setTimeout(() => { showWindow(); standalone().closeSettings(); }, 300);
          }
          return now(note);
        },
      },
    });
  }
  return standaloneModule;
}
let onStudioProgress = () => {};

// Without a window, the launcher ends by itself when nothing is left to do.
let doneTimer = null;
function quitWhenDone() {
  if (doneTimer) return;
  let quiet = 0;
  doneTimer = setInterval(() => {
    const working = !isStandalone() || playSession || boot || linkPlaying || standalone().busy() || studioFiles().isBusy() || gameFiles().isBusy()
      || (studioWatchModule && studioWatchModule.forwarding()) || ['checking', 'downloading'].includes(updateStatus.state) || logs().sending();
    quiet = working ? 0 : quiet + 1;
    if (quiet >= 3) app.quit();
  }, 2000);
}

// --- the window's pages (interface.js) ----------------------------------------------
// Set when the app is ready. Never replaced while something is going on.
let pages = null;
function busyNow() {
  return Boolean(playSession || boot || hostSession || linkPlaying || gameFiles().isBusy() || studioFiles().isBusy() || (offlineFilesModule && offlineFilesModule.isBusy()));
}

function canConnect(port, host, timeoutMs = 800) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (ok) => { socket.destroy(); resolve(ok); };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

// Runs a Node script (relative to RobloxClient) on Electron's own Node.
function nodeScript(relative, args, options = {}) {
  return spawn(process.execPath, [...legacy.nodeFlags, path.join(ROOT, relative), ...args], Object.assign({
    cwd: ROOT,
    env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }),
    windowsHide: true,
  }, options));
}

// --- web server -----------------------------------------------------------------

async function webStatus() {
  const core = lib('core');
  const running = await canConnect(80, '127.0.0.1');
  const tailscale = core.tailscaleIPv4();
  return {
    running,
    managed: Boolean(webChild && webChild.exitCode === null),
    localUrl: 'http://127.0.0.1',
    tailscaleUrl: tailscale ? `http://${tailscale}` : null,
  };
}

async function webStart() {
  if (await canConnect(80, '127.0.0.1')) return webStatus();
  const log = logger('web');
  webChild = nodeScript(path.join('Webserver', 'node', 'server.js'), []);
  const forward = (data) => String(data).split(/\r?\n/).filter(Boolean).forEach((line) => log(line.replace(/^\S+ \S+\s+/, '')));
  webChild.stdout.on('data', forward);
  webChild.stderr.on('data', forward);
  webChild.on('exit', (code) => { log(`web server stopped (exit code ${code})`); send('status-changed'); });
  for (let i = 0; i < 20; i++) {
    if (await canConnect(80, '127.0.0.1')) break;
    if (webChild.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  send('status-changed');
  return webStatus();
}

async function webStop() {
  const log = logger('web');
  if (webChild && webChild.exitCode === null) {
    webChild.kill();
  } else {
    // Started outside the launcher (startWeb.bat): stop it through its PID file.
    const pidFile = path.join(ROOT, 'Webserver', 'node', 'server.pid');
    const pid = fs.existsSync(pidFile) ? fs.readFileSync(pidFile, 'utf8').trim() : '';
    if (/^\d+$/.test(pid) && process.platform !== 'win32') {
      try {
        process.kill(Number(pid));
        log(`stopped the web server (PID ${pid})`);
      } catch (error) {
        log(`could not stop the web server: ${error.message}`);
      }
    } else if (/^\d+$/.test(pid)) {
      const result = spawnSync('taskkill', ['/PID', pid, '/F'], { encoding: 'utf8', windowsHide: true });
      log(result.status === 0 ? `stopped the web server (PID ${pid})` : `could not stop the web server: ${(result.stderr || '').trim()}`);
    } else {
      log('no web server started by RobloxClient is running');
    }
  }
  for (let i = 0; i < 20 && await canConnect(80, '127.0.0.1'); i++) await new Promise((resolve) => setTimeout(resolve, 250));
  send('status-changed');
  return webStatus();
}

// What this install can do. A player install (Setup.exe) has the client
// only; hosting and running the web server need the server files too.
const STUDIO_EXE = () => path.join(ROOT, 'Studio', 'RobloxStudioBeta.exe');

// Studio runs on Windows, and on Linux under Wine (linuxstudio.js).
function capabilities() {
  return {
    canStudio: (process.platform === 'win32' || process.platform === 'linux') && fs.existsSync(STUDIO_EXE()),
    canPlay: fs.existsSync(path.join(ROOT, 'Client', 'RobloxPlayerBeta.exe')),
    canHost: fs.existsSync(path.join(ROOT, 'Server', 'RCCService.exe')) && fs.existsSync(path.join(ROOT, 'Webserver', 'www')),
  };
}

// --- game files (downloader installer) ---------------------------------------------
// Installs from the small Setup.exe download the game client from the server
// on first run (and when the server has a newer version): see gamefiles.js.

let gameFilesModule = null;
function gameFiles() {
  if (!gameFilesModule) {
    gameFilesModule = require('./gamefiles')({
      root: ROOT,
      normalizeUrl: (url) => lib('proxy').normalizeCentralUrl(url),
      canPlay: () => capabilities().canPlay,
      onProgress: (info) => {
        send('files-progress', info);
        const view = boot && bootstrapper.progressView(info);
        if (view) boot.show(view);
      },
      log: logger('play'),
    });
  }
  return gameFilesModule;
}

function installedFiles() {
  return gameFiles().installed();
}

async function downloadGameFiles(centralUrl) {
  if (playSession) throw new Error('Close the game first.');
  // Play is getting them already: the same files.
  if (gameFiles().isBusy()) {
    await gameFiles().finished();
    if (gameFiles().intact()) return installedFiles();
  }
  const result = await gameFiles().download(centralUrl);
  send('status-changed');
  return result;
}

function filesUpdate(centralUrl) {
  return gameFiles().update(centralUrl);
}

// Before each game, a player install takes the server's newer game files
// (client fixes and flags reach everyone without a visit to Setup), or all of
// them when they are not there yet (waiting for a download that runs); the
// bootstrapper's window shows it and asks when it does not work. Progress goes
// to the launcher's window too ('files-progress'). A host install plays from
// its own Client/.
async function updateFilesBeforePlay(centralUrl, ui, log) {
  if (capabilities().canHost) return;
  if (await bootstrapper.bringUpToDate({ files: gameFiles(), url: centralUrl, ui, log }) === 'updated') send('status-changed');
}

// --- menu music ----------------------------------------------------------------------
// The host's music (config/menu-music.mp3 on the server PC) is downloaded from
// its web server into this launcher's config folder, and fetched again when
// the host changes it. An MP3 the player put there themselves (no
// menu-music.json beside it) is theirs and is never replaced.
const MUSIC_MAX_BYTES = 50 * 1024 * 1024;
let musicSync = null;

function musicFile() {
  return path.join(ROOT, 'config', 'menu-music.mp3');
}

function musicStamp() {
  try {
    return Math.floor(fs.statSync(musicFile()).mtimeMs);
  } catch (error) {
    return null;
  }
}

async function downloadMenuMusic(centralUrl) {
  const url = lib('proxy').normalizeCentralUrl(centralUrl || (lib('joining').loadConfig() || {}).centralUrl || '');
  if (url === null) return false;
  const file = musicFile();
  const infoFile = path.join(ROOT, 'config', 'menu-music.json');
  let info = null;
  try {
    info = JSON.parse(fs.readFileSync(infoFile, 'utf8'));
  } catch (error) {
    info = null;
  }
  const have = fs.existsSync(file);
  if (have && !info) return false;
  const headers = have && info.etag && info.server === url ? { 'If-None-Match': info.etag } : {};
  const response = await fetch(`${url}/download/menu-music.mp3`, { headers, signal: AbortSignal.timeout(120000) });
  if (!response.ok) return false; // 304 (unchanged) or a server without music
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MUSIC_MAX_BYTES) return false;
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 1024 || bytes.length > MUSIC_MAX_BYTES) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, bytes);
  fs.renameSync(`${file}.tmp`, file);
  fs.writeFileSync(infoFile, JSON.stringify({ server: url, etag: response.headers.get('etag') || null }, null, 2));
  return true;
}

// --- the player's own menu music (Settings > Sound > Menu music) -----------------------
// Files the player picks are copied into the launcher's app data (music\), so
// launcher updates and the server's music never touch them. music.json there:
// { source: "server" | "own", files: [{ id, name, size }] }. The window plays
// them on shuffle; the server's music stays the default.
const OWN_MUSIC_TYPES = { '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4' };
const OWN_MUSIC_FILES = 50;
const OWN_MUSIC_ID = /^[0-9a-f]{16}\.(?:mp3|ogg|wav|m4a)$/;

function ownMusicDir() {
  return path.join(app.getPath('userData'), 'music');
}

function ownMusic() {
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(path.join(ownMusicDir(), 'music.json'), 'utf8')) || {};
  } catch (error) {
    data = {};
  }
  const files = (Array.isArray(data.files) ? data.files : [])
    .filter((file) => file && OWN_MUSIC_ID.test(String(file.id)) && fs.existsSync(path.join(ownMusicDir(), file.id)))
    .map((file) => ({ id: file.id, name: String(file.name || file.id).slice(0, 120), size: Number(file.size) || 0 }));
  return { source: data.source === 'own' && files.length > 0 ? 'own' : 'server', files };
}

function saveOwnMusic(info) {
  fs.mkdirSync(ownMusicDir(), { recursive: true });
  const file = path.join(ownMusicDir(), 'music.json');
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ source: info.source, files: info.files }, null, 2));
  fs.renameSync(`${file}.tmp`, file);
  return ownMusic();
}

function registerMusicIpc() {
  ipcMain.handle('music:add', async () => {
    const pick = await dialog.showOpenDialog(win, {
      title: 'Add menu music',
      filters: [{ name: 'Music', extensions: ['mp3', 'ogg', 'wav', 'm4a'] }],
      properties: ['openFile', 'multiSelections'],
    });
    if (pick.canceled || pick.filePaths.length === 0) return { canceled: true };
    const info = ownMusic();
    const skipped = [];
    let added = 0;
    for (const source of pick.filePaths) {
      const name = path.basename(source);
      const ext = path.extname(source).toLowerCase();
      let size = -1;
      try { size = fs.statSync(source).size; } catch (error) { /* gone */ }
      if (!OWN_MUSIC_TYPES[ext]) skipped.push({ name, reason: 'type' });
      else if (size <= 0) skipped.push({ name, reason: 'empty' });
      else if (size > MUSIC_MAX_BYTES) skipped.push({ name, reason: 'big' });
      else if (info.files.length >= OWN_MUSIC_FILES) skipped.push({ name, reason: 'full' });
      else {
        const id = `${crypto.randomBytes(8).toString('hex')}${ext}`;
        fs.mkdirSync(ownMusicDir(), { recursive: true });
        await fs.promises.copyFile(source, path.join(ownMusicDir(), id));
        info.files.push({ id, name, size });
        added++;
      }
    }
    if (added) info.source = 'own';
    logger('launcher')(`Menu music: ${added} file(s) added${skipped.length ? `, ${skipped.length} skipped` : ''}.`);
    return { music: saveOwnMusic(info), added, skipped };
  });
  ipcMain.handle('music:remove', (event, id) => {
    if (!OWN_MUSIC_ID.test(String(id))) throw new Error('Unknown music file.');
    const info = ownMusic();
    info.files = info.files.filter((file) => file.id !== id);
    try { fs.unlinkSync(path.join(ownMusicDir(), id)); } catch (error) { /* already gone */ }
    if (info.files.length === 0) info.source = 'server';
    return saveOwnMusic(info);
  });
  ipcMain.handle('music:source', (event, source) => {
    const info = ownMusic();
    info.source = source === 'own' && info.files.length > 0 ? 'own' : 'server';
    return saveOwnMusic(info);
  });
}

// A music file for the window's <audio>, with byte ranges (seeking, and m4a
// files whose index is at the end). Reads only the part asked for.
function mediaHeader(request, name) {
  const headers = request.headers || {};
  if (typeof headers.get === 'function') return headers.get(name);
  const key = Object.keys(headers).find((entry) => entry.toLowerCase() === name);
  return key ? headers[key] : null;
}

function mediaResponse(request, file, type) {
  let size;
  try { size = fs.statSync(file).size; } catch (error) { return new Response('not found', { status: 404 }); }
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(mediaHeader(request, 'range') || '').trim());
  let start = 0;
  let end = size - 1;
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(Number(range[2]), size - 1);
    } else {
      start = Math.max(0, size - Number(range[2]));
    }
    if (start >= size || start > end) return new Response('', { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
  const bytes = Buffer.alloc(end - start + 1);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, bytes, 0, bytes.length, start); } finally { fs.closeSync(fd); }
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': String(bytes.length) };
  if (!range || !(range[1] || range[2])) return new Response(bytes, { headers });
  headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  return new Response(bytes, { status: 206, headers });
}

function syncMenuMusic(centralUrl) {
  if (!musicSync) {
    musicSync = downloadMenuMusic(centralUrl)
      .then((changed) => { if (changed) send('status-changed'); return changed; })
      .catch(() => false)
      .finally(() => { musicSync = null; });
  }
  return musicSync;
}

// --- moved servers --------------------------------------------------------------------
// When the host moves the server to another PC, the old one answers
// /api/launcher/moved with the new address (config/moved.json there). The
// launcher switches to it once the new server answers, and stays signed in:
// accounts and their sessions move with the server.
let movedCheck = null;

async function followMovedServer() {
  const joining = lib('joining');
  const proxy = lib('proxy');
  const url = proxy.normalizeCentralUrl((joining.loadConfig() || {}).centralUrl || '');
  if (url === null) return false;
  let movedTo = null;
  try {
    const response = await fetch(`${url}/api/launcher/moved`, { signal: AbortSignal.timeout(6000) });
    if (!response.ok) return false;
    movedTo = (await response.json()).movedTo;
  } catch (error) {
    return false;
  }
  const target = typeof movedTo === 'string' ? proxy.normalizeCentralUrl(movedTo) : null;
  if (!target || target === url) return false;
  try {
    const check = await fetch(`${target}/api/games`, { signal: AbortSignal.timeout(8000) });
    if (!check.ok) return false;
  } catch (error) {
    return false; // not reachable (yet): try again later
  }
  // movedFrom: a server move wins over the address built into the launcher (fixedServer).
  joining.saveConfig(Object.assign({}, joining.loadConfig() || {}, { centralUrl: target, movedFrom: url }));
  account.carrySession(url, target);
  syncMenuMusic(target);
  send('server-moved', { from: url, to: target });
  pages.check();
  send('status-changed');
  return true;
}

// --- Tailscale --------------------------------------------------------------------------
// Players reach the server through the VPS relay; Tailscale is only for a
// server still on a Tailscale address (100.64.0.0/10).
function tailscaleAddress(url) {
  const match = /^https?:\/\/100\.(\d{1,3})\.\d{1,3}\.\d{1,3}(?::\d+)?\/?$/i.exec(String(url || ''));
  return Boolean(match && Number(match[1]) >= 64 && Number(match[1]) <= 127);
}

// --- the built-in server address ---------------------------------------------------------
// Release builds play on one server: Launcher/default-server.txt, packed into
// the build on the PC that makes it and kept out of the public repository.
// Players then never see or change the address. Running from source (no such
// file), it is set in Settings as before.
let fixedServerUrl;
function fixedServer() {
  if (fixedServerUrl === undefined) {
    fixedServerUrl = null;
    try {
      fixedServerUrl = lib('proxy').normalizeCentralUrl(fs.readFileSync(path.join(__dirname, 'default-server.txt'), 'utf8').trim());
    } catch (error) { /* not a release build */ }
  }
  return fixedServerUrl;
}

// At start: play on the built-in server, unless the server moved players on.
function applyFixedServer() {
  const fixed = fixedServer();
  if (!fixed) return;
  const joining = lib('joining');
  const config = joining.loadConfig() || {};
  const current = config.centralUrl ? lib('proxy').normalizeCentralUrl(config.centralUrl) : null;
  if (current === fixed || (current && config.movedFrom)) return;
  joining.saveConfig(Object.assign({}, config, { centralUrl: fixed }));
  logger('launcher')(`Server set to the built-in address${current ? ` (was ${current})` : ''}.`);
}

// --- presence -------------------------------------------------------------------------------
// Every 30 s, and whenever it changes, the server hears that this launcher is
// open and whether Studio or a game is running (Webserver/node/lib/presence.js),
// so friends see a blue (online), orange (Studio) or green (in game) ring.
let studioPid = null;
let presenceTimer = null;

function studioAlive() {
  if (!studioPid) return false;
  try {
    process.kill(studioPid, 0);
    return true;
  } catch (error) {
    studioPid = null;
    return false;
  }
}

function presenceNow() {
  if (playSession) return { state: 'game', placeId: playSession.placeId || null };
  if (studioAlive() || (studioWatchModule && studioWatchModule.held())) return { state: 'studio' };
  return { state: 'online' };
}

function sendPresence(state) {
  let url;
  try { url = account.serverUrl(); } catch (error) { return Promise.resolve(); }
  return account.presence(url, state || presenceNow()).catch(() => {}); // signed out, or the server is older
}

function startPresence() {
  if (presenceTimer) return;
  sendPresence();
  accountPrefs().look();
  presenceTimer = setInterval(() => { sendPresence(); accountPrefs().look().then(() => { checkFriendNews(); checkTalkNews(); }); }, 30000);
}

// Which of them the player wants (accountsettings.js).
let prefsModule = null;
function accountPrefs() {
  if (!prefsModule) prefsModule = require('./accountsettings')({ account, server: () => account.serverUrl(), onThisPc: () => launcherOptions().get() });
  return prefsModule;
}

// --- friend notifications -------------------------------------------------------------------
// A Windows notification when someone sends you a friend request or accepts
// yours (checked with the presence beat), unless you're looking at the launcher.
let friendSnapshot = null; // { url, incoming: Set, outgoing: Set, friends: Set } of the last check (reset on sign-in/out)

async function checkFriendNews() {
  let url;
  try { url = account.serverUrl(); } catch (error) { return; }
  let data;
  try { data = await account.friends(url); } catch (error) { friendSnapshot = null; return; } // signed out
  const ids = (list) => new Set((list || []).map((person) => person.userId));
  const now = { url, incoming: ids(data.incoming), outgoing: ids(data.outgoing), friends: ids(data.friends) };
  const before = friendSnapshot && friendSnapshot.url === url ? friendSnapshot : null;
  friendSnapshot = now;
  if (!before) return; // the first look only remembers
  const looking = win && !win.isDestroyed() && win.isFocused() && !win.isMinimized() && embedState !== 'embedded';
  if (looking || !Notification.isSupported()) return;
  const named = (list, id) => ((list || []).find((person) => person.userId === id) || {}).name || 'Someone';
  for (const id of now.incoming) {
    if (!before.incoming.has(id)) notify('friends', 'Friend request', `${named(data.incoming, id)} wants to be your friend.`);
  }
  for (const id of now.friends) {
    if (!before.friends.has(id) && before.outgoing.has(id)) notify('friends', 'New friend', `${named(data.friends, id)} accepted your friend request.`);
  }
}

// New chat lines and messages (same beat): a notification when you're not
// looking, and the counts for the Chat tab's badge either way.
let talkSnapshot = null; // { url, last: Map(conversation id -> seq), newest: message id }

async function checkTalkNews() {
  let url;
  try { url = account.serverUrl(); } catch (error) { return; }
  let chats;
  let inbox;
  try {
    [chats, inbox] = await Promise.all([account.talk(url, 'GET', 'chat'), account.talk(url, 'GET', 'messages')]);
  } catch (error) { talkSnapshot = null; return; } // signed out, or a server without chat
  send('talk-news', chats.counts || null);
  const now = { url, last: new Map(), newest: 0 };
  for (const c of chats.conversations || []) now.last.set(c.id, c.last ? c.last.seq : 0);
  for (const m of inbox.messages || []) now.newest = Math.max(now.newest, m.id);
  const before = talkSnapshot && talkSnapshot.url === url ? talkSnapshot : null;
  talkSnapshot = now;
  if (!before) return;
  const looking = win && !win.isDestroyed() && win.isFocused() && !win.isMinimized() && embedState !== 'embedded';
  if (looking || !Notification.isSupported()) return;
  const fresh = (chats.conversations || []).filter((c) => c.last && !c.last.mine && c.unread > 0 && c.last.seq > (before.last.get(c.id) || 0));
  for (const c of fresh.slice(0, 3)) {
    const who = c.type === 'group' ? `${c.last.name} in ${c.title}` : c.last.name;
    notify('messages', who, c.last.text.slice(0, 120), 'chat');
  }
  const letters = (inbox.messages || []).filter((m) => m.id > before.newest && !m.read && !m.mine);
  for (const m of letters.slice(0, 2)) notify('messages', `Message from ${m.from.name}`, m.subject, 'messages');
}

// kind: 'friends' | 'messages', as the player's settings name them.
function notify(kind, title, body, viewName = 'players') {
  if (!accountPrefs().wants(kind)) return;
  const note = new Notification({ title, body, silent: false });
  note.on('click', () => {
    if (isStandalone()) standalone().page({ chat: '/chat', messages: '/my/messages' }[viewName] || '/users/friends');
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (embedState !== 'embedded') send('open-view', viewName);
  });
  note.show();
}

function checkMovedServer() {
  if (!movedCheck) {
    movedCheck = followMovedServer().catch(() => false).finally(() => { movedCheck = null; });
  }
  return movedCheck;
}

// --- announcements --------------------------------------------------------------------
// Notices for players: the host's, from their server (posted on its /manage
// page), and the project's, from announcements.json in the GitHub repository,
// which still reach players while their server is down.
const PROJECT_NEWS_URL = 'https://raw.githubusercontent.com/FilteredAsync/rbx2017-launcher/main/announcements.json';
// For GitHub's file server: Node refuses its certificate (UNABLE_TO_GET_ISSUER_CERT),
// Electron's own fetch asks Windows. (Electron 22, for Windows 7, has none.)
const systemFetch = (...args) => (electronNet.fetch ? electronNet.fetch(...args) : fetch(...args));

function cleanNews(list, source) {
  if (!Array.isArray(list)) return [];
  const now = Date.now();
  return list.filter((item) => item && typeof item.id === 'string' && typeof item.text === 'string' && item.text.trim())
    .filter((item) => !item.expiresAt || !(Date.parse(item.expiresAt) <= now))
    .slice(0, 20)
    .map((item) => ({
      id: `${source}:${item.id.slice(0, 40)}`,
      source,
      title: String(item.title || '').slice(0, 80),
      text: item.text.slice(0, 1000),
      level: item.level === 'important' ? 'important' : 'info',
      postedAt: typeof item.postedAt === 'string' ? item.postedAt : null,
    }));
}

async function listAnnouncements() {
  const [server, project] = await Promise.all([
    account.announcements().then((data) => cleanNews(data.announcements, 'server'), () => null),
    systemFetch(PROJECT_NEWS_URL, { signal: AbortSignal.timeout(8000), cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : {}))
      .then((data) => cleanNews(data && data.announcements, 'project'), () => []),
  ]);
  const all = [...project, ...(server || [])];
  all.sort((a, b) => String(b.postedAt || '').localeCompare(String(a.postedAt || '')));
  return { announcements: all, serverReached: server !== null };
}

// --- Roblox Studio --------------------------------------------------------------------
// Downloaded from the server like the game files (Studio/), on first use and
// when the server has a newer one. On a player's PC Studio reaches the
// server through the shared local proxy (http and https on localhost, plus
// Team Create's UDP relay); it stays up while any Studio window is open.

let studioFilesModule = null;
function studioFiles() {
  if (!studioFilesModule) {
    studioFilesModule = require('./gamefiles')({
      root: ROOT,
      kind: 'studio',
      normalizeUrl: (url) => lib('proxy').normalizeCentralUrl(url),
      canPlay: () => fs.existsSync(STUDIO_EXE()),
      onProgress: (info) => { send('studio-progress', info); onStudioProgress(info); },
      log: logger('play'),
    });
    const { download } = studioFilesModule;
    studioFilesModule.download = async (...args) => {
      pointStudio(true);
      try {
        return await download(...args);
      } finally {
        pointStudio(false);
      }
    };
  }
  return studioFilesModule;
}

// Offline play (offline.js) and its server files (gamefiles.js "offline").
let offlineModule = null;
function offlinePlay() {
  if (!offlineModule) offlineModule = require('./offline')({ root: ROOT, nodeScript, log: logger('play') });
  return offlineModule;
}
let offlineFilesModule = null;
function offlineFiles() {
  if (!offlineFilesModule) {
    offlineFilesModule = require('./gamefiles')({
      root: ROOT,
      kind: 'offline',
      normalizeUrl: (url) => lib('proxy').normalizeCentralUrl(url),
      canPlay: () => fs.existsSync(path.join(ROOT, 'Offline', 'Server', 'RCCService.exe')),
      onProgress: (info) => send('studio-progress', Object.assign({}, info, { label: 'the offline server' })),
      log: logger('play'),
    });
  }
  return offlineFilesModule;
}

// Studio knows the server by its public name, like the game client, unless it
// is an older one (localhost. names) that needs the local proxy. Windows 7 and
// 8 cannot do the encryption the server wants on their own, so Studio is set
// back to the proxy there after a download, and forward again before an update
// (byte for byte the server's file).
const studioDirect = () => lib('joining').publicBase(STUDIO_EXE()) !== null;
function pointStudio(there) {
  if (!lib('joining').OLD_TLS || !fs.existsSync(STUDIO_EXE())) return;
  const addresses = lib('addresses');
  const folder = path.dirname(STUDIO_EXE());
  const mark = path.join(folder, 'ClientDirect.txt');
  const away = path.join(folder, 'ClientDirect.off');
  if (!fs.existsSync(there ? away : mark)) return;
  const domain = there ? addresses.DOMAIN : null;
  const settings = path.join(folder, 'AppSettings.xml');
  const data = fs.readFileSync(STUDIO_EXE());
  addresses.point(data, domain);
  fs.writeFileSync(STUDIO_EXE(), data);
  fs.writeFileSync(settings, addresses.pointSettings(fs.readFileSync(settings, 'latin1'), domain, 'https'), 'latin1');
  fs.renameSync(there ? away : mark, there ? mark : away);
}
// Studio windows from this install (each opened place is its own process),
// and the proxy hold that keeps an older Studio reaching the server
// (studiowatch.js).
let studioWatchModule = null;
function studioWatch() {
  if (!studioWatchModule) {
    studioWatchModule = require('./studiowatch')({
      studioDir: path.join(ROOT, 'Studio'),
      acquire: (url) => (studioDirect() ? null : lib('proxy').acquireProxy(url, logger('play'))),
      log: logger('play'),
      ...(process.platform === 'linux' ? { listPaths: require('./linuxstudio').studioProcessPaths } : {}),
    });
  }
  return studioWatchModule;
}

// True unless Studio is surely closed (when Windows cannot say, assume open).
async function studioRunning() {
  return (await studioWatch().state()) !== 'stopped';
}

// The server Studio talks to, or null on the server's own PC (no proxy there).
function studioServerUrl() {
  const proxy = lib('proxy');
  const url = proxy.normalizeCentralUrl((lib('joining').loadConfig() || {}).centralUrl || '');
  return url === null || proxy.centralIsLocalPort80(url) ? null : url;
}

async function holdProxyForStudio(url) {
  if (lib('proxy').centralIsLocalPort80(url)) return; // the server's own PC
  await studioWatch().hold(url);
}

// Every 20 s while Studio is installed (2 minutes during a game or for a Studio
// that needs no proxy): friends see that Studio is open, and an older one gets
// the proxy also when this launcher did not start it.
function startStudioWatch() {
  if (process.platform !== 'win32' && process.platform !== 'linux') return;
  let looks = 0;
  const look = () => {
    if ((playSession || studioDirect()) && looks++ % 6) return;
    if (!fs.existsSync(STUDIO_EXE()) && !(studioWatchModule && studioWatchModule.held())) return;
    studioWatch().check(studioServerUrl()).catch((error) => logger('play')(`Studio check failed: ${error.message}`));
  };
  setTimeout(look, 5000);
  setInterval(look, 20000);
}

// Linux: the one-time setup for the local proxy of an older Studio and of games
// from a file (linuxstudio.js), after a yes.
async function studioSetupOnLinux(log) {
  const linuxStudio = require('./linuxstudio');
  const missing = await linuxStudio.missing();
  if (!missing.length) return;
  const options = {
    type: 'question',
    message: 'Studio needs a one-time setup.',
    detail: `It connects through ports 80 and 443 on this computer${missing.includes('names') ? ' and needs the *.localhost names in /etc/hosts' : ''}. Your system asks for your password next.`,
    buttons: ['Continue', 'Cancel'], defaultId: 0, cancelId: 1, noLink: true,
  };
  const answer = await (win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
  if (answer.response !== 0) throw new Error('Studio was not set up.');
  log(`Setting up Studio (${missing.join(', ')})...`);
  await linuxStudio.setUp(missing);
  log('Studio is set up.');
}

async function openStudio(centralUrl) {
  if (process.platform !== 'win32' && process.platform !== 'linux') throw new Error('Studio runs on Windows and Linux only.');
  const linux = process.platform === 'linux';
  const joining = lib('joining');
  const url = lib('proxy').normalizeCentralUrl(centralUrl || (joining.loadConfig() || {}).centralUrl || '');
  if (url === null) throw new Error('Set your server address first (Settings, Account Info).');
  const log = logger('play');
  const files = studioFiles();
  if (!fs.existsSync(STUDIO_EXE())) {
    log('Downloading Roblox Studio from the server...');
    await files.download(url);
  } else if (!(await studioRunning())) {
    const update = await files.update(url);
    if (update) {
      log(`Updating Roblox Studio (${update.installed} -> ${update.available})...`);
      await files.download(url);
    }
  }
  let clientwine = null;
  if (linux) {
    clientwine = lib('clientwine');
    if (!clientwine.wineVersion()) throw new Error(clientwine.INSTALL_HINT);
    if (!studioDirect()) await studioSetupOnLinux(log);
    await clientwine.ensurePrefix(log);
  }
  await holdProxyForStudio(url);
  try {
    if (!linux && joining.moveStudioPluginsSetting()) log('Studio plugins now load from AppData\\Local\\ROBLOX2017 Revival\\Plugins.');
  } catch (error) {
    log(`Could not update Studio's plugins folder setting: ${error.message}`);
  }
  // Its own profile folder, like the client's (lib/joining.js isolatedEnv);
  // on Linux the client's Wine prefix.
  const child = linux
    ? lib('platform').spawnExe(STUDIO_EXE(), [], { cwd: path.dirname(STUDIO_EXE()), detached: true, stdio: 'ignore', env: clientwine.env() })
    : spawn(STUDIO_EXE(), [], { cwd: path.dirname(STUDIO_EXE()), detached: true, stdio: 'ignore', env: lib('joining').isolatedEnv() });
  child.on('error', (error) => log(`Could not start Studio: ${error.message}`));
  child.unref();
  studioPid = child.pid || null;
  sendPresence();
  log(`Roblox Studio started (server ${url}). Log in on its start page.`);
  send('status-changed');
  return true;
}

// --- the game window inside the launcher (embed.js) -------------------------------------
// The client's window becomes the whole of the launcher's window. Players
// leave from the game's own menu (Esc > Leave Game); F11 toggles full screen.
// If it cannot be done, the game simply stays a window of its own.
let embedModule = null;
let embedState = 'off'; // off | waiting | embedded
let fullScreenForGame = false;

// The hidden PowerShell both of the next two work with (helper.js): only there
// for a game.
let helperModule = null;
function windowsHelper() {
  if (!helperModule) {
    helperModule = require('./helper')();
    helperModule.onStill = (ms) => noteStill('game', ms);
  }
  return helperModule;
}

function embedder() {
  if (!embedModule) embedModule = require('./embed')({ log: logger('play'), helper: windowsHelper(), onFront: (front) => { gameInFront = front; holdKeys(); } });
  return embedModule;
}

// Keeps executors out of the game (guard.js), Windows only.
let guardModule = null;
function guardian() {
  if (!guardModule) guardModule = require('./guard')({ log: logger('play'), helper: windowsHelper() });
  return guardModule;
}

// Game graphics (shaders.js): the DLL next to the game, its level and effects.
let shadersModule = null;
function gameShaders() {
  if (!shadersModule) {
    shadersModule = require('./shaders')({
      dir: path.join(app.getPath('userData'), 'shaders'), log: logger('play'),
      ownDll: path.join(ROOT, 'Webserver', 'node', 'shaders', 'radonfx.dll'),
      exe: () => lib('joining').clientExe(), hasRows: (exe) => lib('gamemenu').hasRows(exe), onPick: () => holdKeys(),
      dlss: { fetchNvidia: systemFetch },
    });
  }
  return shadersModule;
}

// F11 while a game is inside the launcher. The game window has the keyboard,
// so the launcher only hears it as a global shortcut, held just while playing
// and only with the game in front: other programs do not get the key then.
// The game's window is then the active one, which Electron does not count.
async function toggleGameFullScreen() {
  if (!win || win.isDestroyed()) return;
  if (!win.isFocused() && !(embedModule && await embedModule.inFront().catch(() => false))) return;
  fullScreenForGame = !win.isFullScreen();
  win.setFullScreen(fullScreenForGame);
}

// F8 there: the next level of the game graphics, as the settings are behind
// the game. The window's title says which for a moment.
let titleTimer = null;
async function nextGameGraphics() {
  if (!win || win.isDestroyed()) return;
  if (!win.isFocused() && !(embedModule && await embedModule.inFront().catch(() => false))) return;
  const level = await gameShaders().next();
  if (!win || win.isDestroyed()) return;
  win.setTitle(`Radon Player - Game Graphics: ${level}`);
  clearTimeout(titleTimer);
  titleTimer = setTimeout(() => { if (win && !win.isDestroyed()) win.setTitle('Radon Player'); }, 4000);
}

let gameInFront = false; // the launcher with the game inside (embed.js)
function holdKeys() {
  const keys = { F11: toggleGameFullScreen, F8: nextGameGraphics };
  for (const key of Object.keys(keys)) {
    const held = embedState === 'embedded' && gameInFront && (key !== 'F8' || gameShaders().active());
    try {
      if (held && !globalShortcut.isRegistered(key)) globalShortcut.register(key, keys[key]);
      if (!held && globalShortcut.isRegistered(key)) globalShortcut.unregister(key);
    } catch (error) { /* another program owns it */ }
  }
}

function setEmbedState(state) {
  embedState = state;
  if (state === 'off') gameInFront = false;
  holdKeys();
  send('play-embed', { state });
}

// Where the game goes in the launcher's window: all of it (pixels).
function gameRect() {
  const [width, height] = win.getContentSize();
  const scale = screen.getDisplayMatching(win.getBounds()).scaleFactor || 1;
  return { x: 0, y: 0, w: Math.round(width * scale), h: Math.round(height * scale) };
}

async function embedClient(session) {
  if (!win || win.isDestroyed() || !session.pid) return;
  setEmbedState('waiting');
  try {
    if (!await embedder().visible(session.pid)) {
      setEmbedState('off');
      return;
    }
    // Before the game goes in: the launcher's window has to be the active one
    // for the game to get the keyboard.
    closeBoot();
    const handle = win.getNativeWindowHandle(); // 4 bytes in the 32-bit Windows 7 build
    const parent = (handle.length >= 8 ? handle.readBigUInt64LE(0) : handle.readUInt32LE(0)).toString();
    const child = await embedder().attach(session.pid, parent, gameRect());
    if (!child || playSession !== session) {
      setEmbedState('off');
      return;
    }
    setEmbedState('embedded');
    relayoutGame();
    giveMemoryBack(session);
    watchStills();
  } catch (error) {
    logger('play')(`Could not put the game window inside the launcher (${error.message}); it stays a window of its own.`);
    setEmbedState('off');
  }
}

// Follows the launcher's window size (one move at a time, the latest wins).
let relayingOut = false;
let relayoutAgain = false;
async function relayoutGame() {
  if (!embedModule || !embedModule.attached() || !win || win.isDestroyed()) return;
  if (relayingOut) {
    relayoutAgain = true;
    return;
  }
  relayingOut = true;
  try {
    do {
      relayoutAgain = false;
      await embedModule.move(gameRect());
    } while (relayoutAgain);
  } catch (error) {
    logger('play')(`Could not resize the game window: ${error.message}`);
  } finally {
    relayingOut = false;
  }
}

// The bootstrapper's window stays until the game's own is there. Where the
// window helper does not run (Linux, a Windows 7 without PowerShell 3), a few
// seconds have to do.
function closeBoot() {
  const ui = boot;
  boot = null;
  if (ui) ui.close();
}

const BOOT_MAX_MS = 25000;
async function closeBootWithGame(session) {
  const ui = boot;
  if (!ui) return;
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const shown = process.platform === 'win32'
    ? embedder().visible(session.pid, BOOT_MAX_MS).catch(() => pause(5000))
    : pause(6000);
  await Promise.race([shown, session.exited.catch(() => {}), pause(BOOT_MAX_MS)]);
  // Closing it while it is still the active window would hand the focus to
  // the launcher's: let the game's window take it first.
  await pause(300);
  if (boot === ui) closeBoot();
}

// --- the PC is the game's while one runs ---------------------------------------------
// What looks after itself on a clock waits until it is over: updates, new
// pages, a server that moved.
const afterGame = new Set();
const unlessPlaying = (work) => () => {
  if (playSession) afterGame.add(work);
  else work();
};

// The covered page and what draws it need none of their memory: it goes back
// to Windows once the game has loaded. Not this process's own, which has to
// answer at once.
const MEMORY_BACK_MS = 20000;
function giveMemoryBack(session) {
  setTimeout(() => {
    if (playSession !== session || embedState !== 'embedded') return;
    windowsHelper().trim(app.getAppMetrics().map((one) => one.pid).filter((pid) => pid !== process.pid));
  }, MEMORY_BACK_MS);
}

// Long pauses in a game, for the log: the game's own, or this program's.
let stills = 0;
let stillTimer = null;
function noteStill(who, ms) {
  if (!playSession || ++stills > 40) return;
  logger('play')(`The ${who} stood still for ${(ms / 1000).toFixed(1)} s (${megabytes(os.freemem())} of memory free).`);
}
function watchStills() {
  stills = 0;
  let last = Date.now();
  clearInterval(stillTimer);
  stillTimer = setInterval(() => {
    const late = Date.now() - last - 1000;
    last = Date.now();
    if (late > 700) noteStill('launcher', late);
  }, 1000);
}

function gameClosed() {
  clearInterval(stillTimer);
  if (embedModule) embedModule.forget();
  if (helperModule) helperModule.stop(20000); // unless another game starts
  setTimeout(() => {
    if (playSession || quitting) return;
    for (const work of afterGame) work();
    afterGame.clear();
  }, 5000);
  if (fullScreenForGame && win && !win.isDestroyed() && win.isFullScreen()) win.setFullScreen(false);
  fullScreenForGame = false;
  if (embedState !== 'off') setEmbedState('off');
}

// --- storage --------------------------------------------------------------------------
// Settings > Storage, and a tidy-up at each start (cleanup.js): the 2017
// programs' logs and crash reports older than a week, the installer of a
// launcher update that is now installed, and unfinished downloads.

// electron-updater's download folder (%LOCALAPPDATA%\<name>-updater, named
// in app-update.yml); null for copies that do not update themselves.
function updaterDir() {
  if (!app.isPackaged || !process.env.LOCALAPPDATA) return null;
  try {
    const yml = fs.readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf8');
    const match = /^updaterCacheDirName:\s*['"]?([A-Za-z0-9._-]+)['"]?\s*$/m.exec(yml);
    return match ? path.join(process.env.LOCALAPPDATA, match[1]) : null;
  } catch (error) {
    return null;
  }
}

let cleanerModule = null;
function cleaner() {
  if (!cleanerModule) {
    cleanerModule = require('./cleanup')({
      root: ROOT,
      localAppData: process.env.LOCALAPPDATA || null,
      privateLocalAppData: lib('joining').PROFILE_LOCAL_APPDATA,
      updaterDir: updaterDir(),
      appVersion: app.getVersion(),
      // Only Studio this launcher downloaded: on a host's PC, Studio\ is the
      // copy its server hands out.
      studioDownloaded: () => !capabilities().canHost && fs.existsSync(path.join(ROOT, 'Studio')) && fs.existsSync(path.join(ROOT, 'config', 'studio-files.json')),
      busy: () => gameFiles().isBusy() || studioFiles().isBusy(),
    });
  }
  return cleanerModule;
}

// What games downloaded, kept to the size picked in Settings > General (gamecache.js).
let cacheModule = null;
function gameCache() {
  if (!cacheModule) {
    const local = process.platform === 'linux' ? lib('clientwine').localAppData() : lib('joining').PROFILE_LOCAL_APPDATA;
    cacheModule = require('./gamecache')({ client: path.join(local, 'Temp', 'Roblox', 'http'), assets: lib('proxy').assetCacheRoot() });
  }
  return cacheModule;
}
const cacheInUse = () => Boolean(playSession || boot || lib('proxy').proxyActive() || studioAlive());

async function trimGameCache() {
  const limit = require('./gamecache').limitOf(launcherOptions().get().cacheGB);
  if (limit === null || cacheInUse()) return;
  try {
    const gone = await gameCache().trim(limit);
    if (gone.files) logger('launcher')(`Game downloads: ${gone.files} old files removed (${megabytes(gone.bytes)}).`);
  } catch (error) {
    logger('launcher')(`Game downloads could not be tidied: ${error.message}`);
  }
}

function megabytes(bytes) {
  return `${Math.round(bytes / 1048576)} MB`;
}

async function tidyAtStart() {
  const log = logger('launcher');
  try {
    const removed = await cleaner().atStart();
    if (removed.files > 0) log(`Tidied up ${removed.files} old file${removed.files === 1 ? '' : 's'} (${megabytes(removed.bytes)}): game logs older than a week, installed launcher updates, unfinished downloads.`);
  } catch (error) {
    log(`Tidy-up failed: ${error.message}`);
  }
  await trimGameCache();
}

async function cleanStorage(kind) {
  if (kind === 'updates' && ['downloading', 'ready'].includes(updateStatus.state)) {
    throw new Error('A launcher update is downloading or waiting to install. Restart to update first.');
  }
  if (kind === 'studio' && await studioRunning()) throw new Error('Close Studio first.');
  const result = await cleaner().clean(kind);
  logger('launcher')(`Storage: removed ${result.files} file${result.files === 1 ? '' : 's'} (${megabytes(result.bytes)}) of ${kind}${result.skipped ? `; ${result.skipped} in use were kept` : ''}.`);
  if (kind === 'studio') send('status-changed');
  return result;
}

// --- setup checks -----------------------------------------------------------------

async function checks() {
  const core = lib('core');
  const result = [];
  const add = (id, label, ok, detail, action) => result.push({ id, label, ok, detail, action: action || null });
  const { canPlay, canHost } = capabilities();

  if (!canHost) {
    // Player install: the game files are all it needs.
    const installed = installedFiles();
    add('files', 'Game files', canPlay,
      canPlay ? `Installed in: ${ROOT}${installed ? ` (version ${installed.version})` : ''}` : 'Not downloaded yet: they come from your server.',
      canPlay ? null : 'download-files');
    if (canPlay) {
      const update = await filesUpdate((lib('joining').loadConfig() || {}).centralUrl);
      if (update) add('files-update', 'Game files update', false, `Version ${update.available} is on the server (you have ${update.installed}, ${Math.round(update.size / 1e6)} MB).`, 'download-files');
    }
    if (process.platform === 'linux') {
      const clientwine = lib('clientwine');
      const wineVersion = clientwine.wineVersion();
      add('wine', 'Wine (runs the game on Linux)', Boolean(wineVersion), wineVersion || clientwine.INSTALL_HINT);
    }
    return result;
  }

  add('files', canPlay ? 'Client and server files' : 'Server files (server-only folder: playing from this PC is off)', true,
    `RobloxClient folder: ${ROOT}`);

  let hostsOk = true;
  for (const name of ['api.localhost', 'data.localhost', 'versioncompatibility.api.localhost']) {
    try {
      const resolved = await dns.lookup(name);
      if (!/^127\.|^::1$/.test(resolved.address)) hostsOk = false;
    } catch (error) {
      hostsOk = false;
    }
  }
  add('hosts', 'Hosts entries (needed to host games)', hostsOk,
    hostsOk ? 'api.localhost and the other names RCC uses point at this PC.' : 'RCC cannot accept players or load characters without them.', hostsOk ? null : 'hosts');

  const tailscaleIp = core.tailscaleIPv4();
  const tailscaleInstalled = fs.existsSync('C:\\Program Files\\Tailscale\\tailscale.exe');
  add('tailscale', 'Tailscale connected', Boolean(tailscaleIp),
    tailscaleIp ? `This PC's Tailscale address: ${tailscaleIp}` : (tailscaleInstalled ? 'Tailscale is installed but not connected.' : 'Not installed (tailscale.com/download). Only needed to play with friends over Tailscale.'),
    tailscaleIp ? null : 'tailscale-download');

  const firewall = spawnSync('powershell.exe', ['-NoProfile', '-Command',
    "(Get-NetFirewallRule -Group 'RobloxClient (Tailscale)' -ErrorAction SilentlyContinue | Measure-Object).Count"], { encoding: 'utf8', windowsHide: true });
  const ruleCount = Number(String(firewall.stdout || '').trim()) || 0;
  add('firewall', 'Firewall open for Tailscale players (hosting)', ruleCount >= 2,
    ruleCount >= 2 ? 'TCP 80 and the UDP game port accept Tailscale addresses.' : 'Players on Tailscale cannot reach this PC\'s web server or game.', ruleCount >= 2 ? null : 'firewall');

  const web = await webStatus();
  add('web', 'Web server running on this PC', web.running,
    web.running ? 'Needed on the PC that hosts the game list (and for hosting with http://127.0.0.1).' : 'Only needed on the PC that runs the web server.', null);

  const apiKey = fs.existsSync(path.join(ROOT, 'config', 'roblox-api-key.txt')) || fs.existsSync(path.join(ROOT, 'cache', '.roblosecurity'));
  add('apikey', 'Roblox sign-in for assets (optional)', apiKey,
    apiKey ? 'Assets that need a signed-in download can load.' : 'Some images and sounds need config\\roblox-api-key.txt (see config\\README.txt).', null);
  return result;
}

function runSetupAction(action) {
  const scripts = { hosts: 'add-hosts-entries.ps1', firewall: 'tailscale-firewall.ps1' };
  if (action === 'tailscale-download') {
    shell.openExternal('https://tailscale.com/download/windows');
    return true;
  }
  const script = scripts[action];
  if (!script) return false;
  // These scripts ask for administrator themselves (a UAC prompt).
  spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, script)], { cwd: ROOT, detached: true, stdio: 'ignore' }).unref();
  return true;
}

// --- avatar picture -------------------------------------------------------------------

// Custom game thumbnails live on the web server (/api/thumbnails/<placeId>,
// see Webserver/node/lib/gamethumbs.js). The window gets them as data: URLs,
// cached per place and thumbnail version; null when a place has none.
const thumbnailCache = new Map();
const THUMBNAIL_TYPES = { 'image/png': true, 'image/jpeg': true, 'image/gif': true, 'image/webp': true };

async function gameThumbnail(centralUrl, placeId, version) {
  const url = lib('proxy').normalizeCentralUrl(centralUrl);
  if (url === null || !/^\d{1,15}$/.test(String(placeId || ''))) return null;
  const key = `${url}|${placeId}|${version || ''}`;
  if (thumbnailCache.has(key)) return thumbnailCache.get(key);
  try {
    const response = await fetch(`${url}/api/thumbnails/${placeId}${version ? `?v=${encodeURIComponent(version)}` : ''}`, { signal: AbortSignal.timeout(8000) });
    const type = (response.headers.get('content-type') || '').split(';')[0].trim();
    const dataUrl = response.ok && THUMBNAIL_TYPES[type]
      ? `data:${type};base64,${Buffer.from(await response.arrayBuffer()).toString('base64')}`
      : null;
    if (response.ok || response.status === 404) thumbnailCache.set(key, dataUrl);
    return dataUrl;
  } catch (error) {
    return null; // web server offline: the tile keeps its generated cover
  }
}

// Host tab: pick a picture and upload it for the place, or remove it. Uses
// the same host key as listing the game.
async function hostThumbnail({ action, centralUrl, placeId, hostKey }) {
  const url = lib('proxy').normalizeCentralUrl(centralUrl);
  if (url === null) throw new Error('Enter the web server address first.');
  if (!/^\d{1,15}$/.test(String(placeId || ''))) throw new Error('Enter the place ID first.');
  if (action === 'get') {
    for (const key of [...thumbnailCache.keys()]) if (key.startsWith(`${url}|${placeId}|`)) thumbnailCache.delete(key);
    return { ok: true, dataUrl: await gameThumbnail(url, placeId, `host-${Date.now()}`) };
  }
  const local = lib('proxy').centralIsLocalPort80(url);
  const key = local ? lib('hosting').localHostKey() : String(hostKey || '').trim();
  if (!key) throw new Error(local ? 'Start the web server once so it creates the host key.' : 'Enter the host key first.');
  let body;
  if (action === 'pick') {
    const pick = await dialog.showOpenDialog(win, {
      title: 'Choose a thumbnail for this game',
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }],
      properties: ['openFile'],
    });
    if (pick.canceled || pick.filePaths.length === 0) return { canceled: true };
    const size = fs.statSync(pick.filePaths[0]).size;
    if (size > 4 * 1024 * 1024) throw new Error('That image is larger than 4 MB.');
    body = fs.readFileSync(pick.filePaths[0]);
  } else if (action !== 'remove') {
    throw new Error('Unknown thumbnail action.');
  }
  let response;
  try {
    response = await fetch(`${url}/api/thumbnails/${placeId}`, {
      method: action === 'pick' ? 'POST' : 'DELETE',
      headers: { 'X-Host-Key': key, 'Content-Type': 'application/octet-stream' },
      body,
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    throw new Error(`Could not reach the web server at ${url}. Is it running?`);
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `The web server answered HTTP ${response.status}.`);
  for (const cached of [...thumbnailCache.keys()]) if (cached.startsWith(`${url}|${placeId}|`)) thumbnailCache.delete(cached);
  return { ok: true, dataUrl: action === 'pick' ? await gameThumbnail(url, placeId, result.thumbnail) : null };
}

// --- IPC ----------------------------------------------------------------------------

// --- theme packs (Settings > Theme: Import, Make your own) ------------------------------
// Imported and made themes stay on this PC, in the launcher's app data
// (themes\<id>.json), checked and cleaned by renderer/themepack.js: CSS and
// pictures only, nothing fetched from elsewhere. Never sent anywhere; Export
// writes one to a file the player picks.
const THEME_LIMIT = 30;
function themesDir() {
  return path.join(app.getPath('userData'), 'themes');
}

function storedThemes() {
  const ThemePack = require('./renderer/themepack.js');
  let files = [];
  try { files = fs.readdirSync(themesDir()).filter((name) => /^[a-z0-9-]{1,48}\.json$/.test(name)); } catch (error) { return []; }
  const themes = [];
  for (const file of files) {
    try {
      const pack = ThemePack.check(fs.readFileSync(path.join(themesDir(), file), 'utf8'));
      pack.added = fs.statSync(path.join(themesDir(), file)).mtimeMs;
      themes.push(pack);
    } catch (error) { /* a file that no longer passes: left out */ }
  }
  return themes.sort((a, b) => a.added - b.added);
}

// Checks a pack (JSON text) and stores it; replacing: the id of the one it
// takes the place of (an edited pack gets a new id when it changes).
function keepTheme(text, replacing) {
  const ThemePack = require('./renderer/themepack.js');
  const pack = ThemePack.check(text);
  const old = /^[a-z0-9-]{1,48}$/.test(String(replacing || '')) && replacing !== pack.id ? replacing : null;
  fs.mkdirSync(themesDir(), { recursive: true });
  const target = path.join(themesDir(), `${pack.id}.json`);
  if (!fs.existsSync(target) && !old && storedThemes().length >= THEME_LIMIT) throw new Error(`You have ${THEME_LIMIT} themes. Remove one first.`);
  fs.writeFileSync(target, JSON.stringify(pack));
  if (old) fs.rmSync(path.join(themesDir(), `${old}.json`), { force: true });
  pack.added = Date.now();
  return pack;
}

function registerThemeIpc() {
  ipcMain.handle('themes:list', () => storedThemes());
  ipcMain.handle('themes:import', async () => {
    const ThemePack = require('./renderer/themepack.js');
    const pick = await dialog.showOpenDialog(win, {
      title: 'Import a theme',
      filters: [{ name: 'Theme pack', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (pick.canceled || pick.filePaths.length === 0) return { canceled: true };
    const file = pick.filePaths[0];
    if (fs.statSync(file).size > ThemePack.LIMITS.file) throw new Error('That file is too big for a theme (8 MB at most).');
    const pack = keepTheme(fs.readFileSync(file, 'utf8'), null);
    logger('launcher')(`Theme imported: ${pack.name} (${pack.id}).`);
    return { theme: pack };
  });
  // From the maker: the pack, and the id of the one it replaces when editing.
  ipcMain.handle('themes:save', (event, input, replacing) => {
    const pack = keepTheme(JSON.stringify(input || null), replacing);
    logger('launcher')(`Theme saved: ${pack.name} (${pack.id}).`);
    return { theme: pack };
  });
  ipcMain.handle('themes:export', async (event, input) => {
    const ThemePack = require('./renderer/themepack.js');
    const pack = ThemePack.check(JSON.stringify(input || null));
    const name = `${pack.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'theme'}.radontheme.json`;
    const pick = await dialog.showSaveDialog(win, {
      title: 'Export a theme',
      defaultPath: path.join(folderOf(app, 'documents'), name),
      filters: [{ name: 'Theme pack', extensions: ['json'] }],
    });
    if (pick.canceled || !pick.filePath) return { canceled: true };
    const out = {};
    for (const key of ['rbx2017Theme', 'name', 'year', 'author', 'description', 'targets', 'base', 'dark', 'vars', 'css', 'assets', 'preview']) {
      if (pack[key] !== undefined && pack[key] !== '') out[key] = pack[key];
    }
    fs.writeFileSync(pick.filePath, JSON.stringify(out, null, 2));
    return { file: path.basename(pick.filePath) };
  });
  ipcMain.handle('themes:remove', (event, id) => {
    if (!/^[a-z0-9-]{1,48}$/.test(String(id))) throw new Error('Unknown theme.');
    const target = path.join(themesDir(), `${id}.json`);
    if (fs.existsSync(target)) fs.unlinkSync(target);
    return true;
  });
}

function registerIpc() {
  gameShaders().register({
    ipcMain, dialog, window: () => win, serverUrl: () => account.serverUrl(),
    documents: () => folderOf(app, 'documents'), isPlaying: () => playSession !== null,
  });
  // Programs come from the built-in server, whatever address the page names.
  const programsFrom = (centralUrl) => (fixedServer() ? account.serverUrl() : centralUrl);
  ipcMain.handle('files:download', (event, centralUrl) => downloadGameFiles(programsFrom(centralUrl)));
  ipcMain.handle('studio:open', (event, centralUrl) => openStudio(programsFrom(centralUrl)));
  ipcMain.handle('games:thumbnail', (event, options) => gameThumbnail(options && options.centralUrl, options && options.placeId, options && options.version));
  ipcMain.handle('host:thumbnail', (event, options) => hostThumbnail(options || {}));
  ipcMain.handle('state', async () => {
    const hosting = lib('hosting');
    const joining = lib('joining');
    return {
      root: ROOT,
      version: app.getVersion(),
      web: await webStatus(),
      host: hostSession ? { active: true, gameId: hostSession.gameId, publicAddress: hostSession.publicAddress } : { active: false },
      play: { active: Boolean(playSession) },
      clientConfig: joining.loadConfig(),
      options: launcherOptions().get(),
      installMode: app.isPackaged && fixedServer() && !capabilities().canHost ? installKind().mode() : null, // null: nothing to choose
      hostConfig: hosting.loadConfig(),
      hasLocalHostKey: Boolean(hosting.localHostKey()),
      hasMusic: musicStamp() !== null,
      musicStamp: musicStamp(),
      menuMusic: ownMusic(),
      ...capabilities(),
      fixedServer: Boolean(fixedServer()),
      needsFiles: !capabilities().canPlay && !capabilities().canHost,
      gettingFiles: gameFiles().isBusy(),
      update: updateStatus,
      pages: pages.state(),
      filesVersion: (installedFiles() || {}).version || null,
    };
  });

  registerThemeIpc();
  registerMusicIpc();
  // More window requests, kept in a file of their own (2-step codes, links, ads).
  if (fs.existsSync(path.join(__dirname, 'ipc-extra.js'))) require('./ipc-extra').register({ ipcMain, account, shell, send });

  // Tailscale is no longer needed once the server answers on a public
  // address (the VPS relay): offer to remove it, once, on player installs.
  ipcMain.handle('tailscale:offer', async () => {
    const tailscale = require('./tailscale');
    if (!tailscale.installed() || capabilities().canHost) return { offer: false };
    const config = lib('joining').loadConfig() || {};
    if (config.keepTailscale) return { offer: false };
    const url = lib('proxy').normalizeCentralUrl(config.centralUrl || '');
    if (!url || tailscaleAddress(url)) return { offer: false };
    try {
      const response = await fetch(`${url}/api/games`, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) return { offer: false };
    } catch (error) {
      return { offer: false };
    }
    return { offer: true };
  });
  ipcMain.handle('tailscale:keep', () => {
    const joining = lib('joining');
    joining.saveConfig(Object.assign({}, joining.loadConfig() || {}, { keepTailscale: true }));
    return true;
  });
  ipcMain.handle('tailscale:uninstall', async () => {
    logger('launcher')('Removing Tailscale (the server no longer needs it).');
    const result = await require('./tailscale').uninstall();
    logger('launcher')(result.removed ? 'Tailscale removed.' : `Tailscale is still installed (uninstaller exit code ${result.code}).`);
    return result;
  });

  // The games on the server, each with its servers (lib/launcherapi.js).
  // Servers from before servers on demand only list running games: each
  // becomes a game with that one server.
  ipcMain.handle('play:games', async (event, centralUrl) => {
    const proxy = lib('proxy');
    const url = proxy.normalizeCentralUrl(centralUrl);
    if (url === null) throw new Error('That web server address does not look right (use http://host or host:port).');
    try {
      const data = await account.games(url);
      if (Array.isArray(data.games)) return data.games;
    } catch (error) { /* the older list below says why the server is unreachable */ }
    const byPlace = new Map();
    for (const game of await lib('joining').fetchGames(url)) {
      const key = String(game.placeId);
      const entry = byPlace.get(key) || {
        placeId: key, name: game.name, description: game.description || '', creator: game.creator || '', thumbnail: game.thumbnail || null,
        maxPlayers: null, canStart: false, starting: false, playing: 0, servers: [], legacy: true,
      };
      const playing = Number.isFinite(game.playing) ? game.playing : 0;
      entry.playing += playing;
      entry.servers.push({ id: game.id, players: [], playing, maxPlayers: null, upSeconds: game.upSeconds, address: game.address });
      byPlace.set(key, entry);
    }
    return [...byPlace.values()];
  });

  // Joins as the signed-in account, or as a guest ("Guest 1234"): the server
  // picks a server with room (or starts one, while this waits) and hands out
  // a join ticket that decides who the player is.
  // request: { placeId } | { gameId } | { privateId } (lib/joining.js).
  let joinCancelled = false;
  cancelPlay = () => {
    joinCancelled = true; // still waiting for a server: give up
    if (boot) boot.cancel();
    if (playSession) playSession.stop();
  };
  joinGameFor = (options, log) => joinFromLauncher(options, log);
  // Every Play on the server goes through the bootstrapper: on the launcher's
  // own loading page, or in its small window, for the website's Play and when
  // Settings > General says so. Then the launcher is away until the game closes.
  async function joinFromLauncher(options, log) {
    if (playSession) throw new Error('The client is already running. Close it first.');
    if (boot) throw new Error('A game is already starting.');
    wearClientIcon(true);
    const inFront = !options.link && win && !win.isDestroyed() && win.isVisible() && !win.isMinimized();
    const away = Boolean(inFront && launcherOptions().get().loadingWindow === 'window');
    if (inFront && options.fromPage && !away) {
      boot = bootstrapper.inside({ ipcMain, pages: win.webContents, onCancel: () => cancelPlay() });
    } else {
      boot = bootstrapper.open({
        BrowserWindow, ipcMain, icon: windowIcon(), parent: inFront && !away ? win : null, language: launcherOptions().get().language || pcLanguage(),
        onCancel: () => cancelPlay(),
        onShown: () => { if (away && !win.isDestroyed()) win.hide(); },
      });
    }
    // Ready by the time the game's window has to be found, or asked to close.
    if (process.platform === 'win32') {
      embedder().warmUp();
      guardian().warmUp();
    }
    try {
      return await startJoin(Object.assign({}, options, { away, embed: options.embed && !away }), log);
    } catch (error) {
      closeBoot();
      if (away && !playSession) showWindow();
      if (!playSession && guardModule) guardModule.stop();
      if (!playSession) gameShaders().ended(null);
      if (!playSession) wearClientIcon(false);
      throw error;
    }
  }
  // preset: a join ticket made elsewhere (the website's Play), { ticket, name, game }.
  // local: { url, exe } for offline play (the server on this PC, its own client copy).
  // link: from the website, so the launcher comes to the front afterwards.
  // away: the launcher's window is hidden until then.
  async function startJoin(options, log) {
    const { request, game, embed, local = null, link = false, away = false } = options;
    let { guest, preset = null } = options;
    const joining = lib('joining');
    const url = local ? local.url : account.serverUrl();
    const began = Date.now();
    const ui = local ? null : boot;
    joinCancelled = false;
    if (ui) {
      await updateLauncherBeforePlay(options, ui, log);
      await updateFilesBeforePlay(url, ui, log);
      ui.show({ text: bootstrapper.TEXT.start, value: null });
    }
    if (playSession) throw new Error('The client is already running. Close it first.');
    // The ticket comes after any update, so a long download cannot outlast it;
    // the website's came before it.
    if (preset && Date.now() - began > bootstrapper.TICKET_MS) {
      preset = null;
      guest = !account.signedIn(url);
    }
    const waiting = {
      onWait: (text) => {
        send('play-progress', { text });
        if (ui) ui.show({ text, value: null });
      },
      cancelled: () => joinCancelled,
    };
    const asking = preset || (local
      ? joining.joinTicket(url, request, null, waiting)
      : account.joinTicket(url, request || { gameId: game && game.id }, Boolean(guest), waiting));
    const ticket = await (ui ? ui.guard(asking) : asking);
    if (joinCancelled) throw new Error('Cancelled.');
    if (ui) ui.show({ text: bootstrapper.TEXT.start, value: null });
    // Older servers name no server: then it is the one asked for.
    const target = ticket.game || { id: request && request.gameId, name: game && game.name, placeId: game && game.placeId, address: request && request.address };
    if (!target.address && target.connect !== 'direct') throw new Error('The server did not say where the game runs. Update its server files.');
    const exe = local ? local.exe : joining.clientExe();
    let graphics = await gameShaders().prepare({ url: local ? null : url, exe });
    // The server hears which game files are about to run, and gets them
    // replaced when they are not its own.
    const post = (body) => account.guard(url, body);
    let guarded = null;
    if (!local) {
      const announcing = guardian().announce({
        ticket: ticket.ticket, exe, post, shaders: graphics.sha256,
        lost: () => { graphics = gameShaders().lost(exe); },
        repair: ui && !capabilities().canHost ? async () => {
          const stopRepair = ui.onCancel(() => gameFiles().cancel());
          graphics = gameShaders().without(exe);
          try { await gameFiles().download(url); } finally { stopRepair(); }
        } : null,
      });
      guarded = await (ui ? ui.guard(announcing) : announcing);
      if (joinCancelled) throw new Error('Cancelled.');
      if (ui) ui.show({ text: bootstrapper.TEXT.start, value: null });
    }
    const session = await joining.joinGame({
      centralUrl: url, ticket: ticket.ticket, name: ticket.name, game: target, log, exe: local ? local.exe : null, extraEnv: graphics.env, menu: graphics.menu,
      closeWindow: process.platform === 'win32' ? (pid) => embedder().close(pid) : null,
    });
    playSession = session;
    const startedAt = Date.now();
    if (graphics.note) send('shaders-note', graphics.note);
    let closedFor = null; // why the protection closed the game
    if (guarded && process.platform === 'win32') {
      guardian().protect({
        session, pass: guarded.pass, required: guarded.required, post, shaders: graphics.sha256,
        end: (text) => {
          closedFor = text;
          log(text);
          session.stop({ graceMs: 1000 });
        },
      });
    }
    if (joinCancelled) session.stop();
    // Presence tells friends on the real server; an offline game is not there.
    playSession.placeId = target.placeId && !local ? String(target.placeId) : null;
    if (local && local.done) playSession.exited.finally(local.done);
    send('status-changed');
    sendPresence();
    // Putting the game inside the launcher's window is Windows-only (embed.js).
    const inside = embed && process.platform === 'win32';
    if (inside) embedClient(session);
    if (ui) {
      if (!link && !away) ui.lock(); // the launcher's loading screen has the button from here
      closeBootWithGame(session);
    }
    // joinGame logs how the client closed; a client that closed soon after
    // starting (or could not start) is shown on the loading screen.
    let problem = null;
    session.exited.then(
      (outcome) => { problem = (outcome && outcome.problem) || null; return outcome; },
      (error) => { problem = error.message; return null; },
    ).then((outcome) => {
      const said = gameShaders().ended(outcome);
      const how = outcome || {};
      if (!local) logs().game({ startedAt, seconds: (Date.now() - startedAt) / 1000, code: how.code, stopped: how.stopped, problem: closedFor || problem, game: { placeId: target.placeId, name: target.name || (game && game.name) } });
      if (said && problem) problem = `${problem} ${said}`;
      else if (said) sendWhenLoaded('shaders-note', said);
      playSession = null;
      closeBoot();
      wearClientIcon(false);
      gameClosed();
      trimGameCache();
      if (away && !quitting) showWindow();
      if (link && !quitting) {
        // Cancelled before the game's window was there: as if never started.
        if (!joinCancelled) showWindow();
        else if (windowBehind && win && !win.isDestroyed() && win.isMinimized()) app.quit();
      }
      if (closedFor || problem) sendWhenLoaded('play-failed', { text: closedFor || problem, game });
      send('status-changed');
      sendPresence();
    });
    return { name: ticket.name, guest: Boolean(ticket.guest) };
  }
  ipcMain.handle('play:join', async (event, options) => {
    const log = logger('play');
    try {
      // Only what a page may ask for: "local" and "preset" name programs and tickets.
      const { request, game, guest, embed } = options || {};
      return await joinFromLauncher({ request, game, guest, embed, fromPage: true }, log);
    } catch (error) {
      if (!/^Cancelled\.?$/.test(error.message)) {
        log(`Could not join: ${error.message}`);
        joinFailed(error);
      }
      throw error;
    }
  });

  // Offline play (offline.js): a place file on a game server on this PC.
  ipcMain.handle('offline:play', async () => {
    const log = logger('play');
    if (playSession || boot) throw new Error('The game is already running. Leave it first.');
    const picked = await dialog.showOpenDialog(win, {
      title: 'Play a place file',
      filters: [{ name: 'Roblox places', extensions: ['rbxl', 'rbxlx'] }],
      properties: ['openFile'],
    });
    if (picked.canceled || !picked.filePaths.length) return null;
    const file = picked.filePaths[0];
    let lan = false;
    try {
      const offline = offlinePlay();
      const url = account.serverUrl();
      const status = (text) => send('play-progress', { text });
      if (!offline.running()) {
        const kit = offlineFiles();
        if (!offline.installed()) {
          log('Downloading the offline server files from your server...');
          await kit.download(url);
        } else {
          const update = await kit.update(url).catch(() => null);
          if (update) {
            log(`Updating the offline server files (${update.installed} -> ${update.available})...`);
            await kit.download(url);
          }
        }
      }
      if (process.platform === 'linux') {
        await studioSetupOnLinux(log); // the same ports and names as Studio
        await lib('clientwine').ensurePrefix(log);
      }
      const { clientExe } = offline.prepare();
      lan = (lib('joining').loadConfig() || {}).offlineOthersCanJoin === true;
      status('Starting the game server…');
      await offline.start({ assetServer: url, lan });
      status('Adding the place…');
      const placeId = await offline.addPlace(file);
      const name = path.basename(file).replace(/\.rbxlx?$/i, '');
      log(`Playing ${path.basename(file)} offline (place ${placeId} on this PC${lan ? ', others on this network can join' : ''}).`);
      wearClientIcon(true);
      try {
        return await startJoin({
          request: { placeId }, game: { placeId, name }, guest: true, embed: false,
          // The server stops with the game unless others may join.
          local: { url: 'http://127.0.0.1', exe: clientExe, done: () => { if (!lan) offline.stop(); } },
        }, log);
      } catch (error) {
        if (!playSession) { wearClientIcon(false); gameShaders().ended(null); }
        throw error;
      }
    } catch (error) {
      log(`Offline play failed: ${error.message}`);
      // No game: the server would only hold port 80 until the launcher quits.
      if (!lan && !playSession && offlineModule) offlineModule.stop();
      throw error;
    }
  });

  ipcMain.handle('play:stop', async () => {
    cancelPlay();
    return true;
  });

  // Game assets kept on this PC by the local proxy (lib/proxycache.js)
  // and by the game itself (gamecache.js).
  ipcMain.handle('assets:cache', () => gameCache().usage());
  ipcMain.handle('assets:clear', async () => {
    if (cacheInUse()) throw new Error('Close the game and Studio first.');
    await gameCache().clear();
    lib('proxycache').clear(lib('proxy').assetCacheRoot());
    return true;
  });

  // Private servers (the game's details).
  ipcMain.handle('private:list', (event, placeId) => account.privateServers(account.serverUrl(), placeId));
  ipcMain.handle('private:create', (event, options) => account.createPrivateServer(account.serverUrl(), options || {}));
  ipcMain.handle('private:redeem', (event, code) => account.redeemPrivateCode(account.serverUrl(), code));
  ipcMain.handle('private:action', (event, options) => account.privateServerAction(account.serverUrl(), options || {}));

  ipcMain.handle('host:start', async (event, config) => {
    if (hostSession) throw new Error('Already hosting.');
    const hosting = lib('hosting');
    const core = lib('core');
    const saved = Object.assign(hosting.loadConfig(), config);
    hosting.saveConfig(saved);
    // Shown in the window and kept in host.log, like hostGame.bat.
    const show = logger('host');
    const log = (line) => {
      show(line);
      core.appendLog(path.join(ROOT, 'Webserver', 'node', 'logs', 'host.log'), `${core.gmdate()}  ${line}`, 1048576);
    };
    hostSession = await hosting.startHosting(saved, { log });
    log('Hosting. Players can join from the Play tab or playGame.bat.');
    send('status-changed');
    hostSession.stopped.then(() => {
      hostSession = null;
      send('status-changed');
    });
    return { gameId: hostSession.gameId, publicAddress: hostSession.publicAddress };
  });

  ipcMain.handle('host:stop', async () => {
    if (hostSession) await hostSession.stop('stopping...');
    return true;
  });

  ipcMain.handle('host:players', async () => (hostSession ? hostSession.players() : null));

  ipcMain.handle('web:start', () => webStart());
  ipcMain.handle('web:stop', () => webStop());
  ipcMain.handle('setup:checks', () => checks());
  ipcMain.handle('setup:run', (event, action) => runSetupAction(action));
  ipcMain.handle('open:folder', (event, which) => {
    const folders = { root: ROOT, config: path.join(ROOT, 'config'), logs: path.join(ROOT, 'Webserver', 'node', 'logs') };
    if (folders[which]) shell.openPath(folders[which]);
    return true;
  });
  // Shows launcher.log selected in Explorer, so it can be sent as it is.
  ipcMain.handle('open:launcher-log', () => {
    const file = launcherLogFile();
    if (!fs.existsSync(file)) writeLogFile('launcher', 'Log opened (nothing logged yet).');
    shell.showItemInFolder(file);
    return true;
  });
  ipcMain.handle('storage:scan', () => cleaner().scan());
  ipcMain.handle('storage:clean', (event, kind) => cleanStorage(String(kind)));
  ipcMain.handle('clipboard:write', (event, text) => { clipboard.writeText(String(text)); return true; });
  // A share link waiting for the window (deliverLink), taken once.
  ipcMain.handle('link:take', () => { const link = pendingLink; pendingLink = null; return link; });
  ipcMain.handle('game:page', (event, placeId) => account.gamePage(account.serverUrl(), placeId));
  ipcMain.handle('game:vote', (event, placeId, vote) => account.vote(account.serverUrl(), placeId, vote));
  ipcMain.handle('game:favorite', (event, placeId, on) => account.favorite(account.serverUrl(), placeId, on));
  ipcMain.handle('games:home', () => account.homeGames(account.serverUrl()));
  ipcMain.handle('game:buy', (event, placeId, price) => account.buyGame(account.serverUrl(), placeId, price));
  ipcMain.handle('robux:get', () => account.robux(account.serverUrl()));

  // Accounts, avatars and the catalog (account.js; all on the server in the
  // launcher's settings).
  ipcMain.handle('update:check', () => {
    if (!checkForUpdatesNow) throw new Error('This copy does not update itself (it was not installed with Setup.exe).');
    checkForUpdatesNow();
    return updateStatus;
  });
  ipcMain.handle('server:set', (event, centralUrl) => {
    if (fixedServer()) return fixedServer();
    const url = lib('proxy').normalizeCentralUrl(centralUrl);
    if (url === null) throw new Error('That server address does not look right (use http://host or host:port).');
    const joining = lib('joining');
    joining.saveConfig(Object.assign({}, joining.loadConfig() || {}, { centralUrl: url }));
    syncMenuMusic(url);
    return url;
  });
  ipcMain.handle('options:set', (event, change) => changeOptions(change));
  ipcMain.handle('install:mode', (event, mode) => setInstallMode(String(mode)));
  ipcMain.handle('account:settings', (event, change) => (change ? accountPrefs().set(change) : accountPrefs().get()));
  ipcMain.handle('auth:current', () => account.current());
  ipcMain.handle('auth:signin', async (event, options) => {
    const result = await account.signIn(options || {});
    syncMenuMusic();
    sendPresence();
    friendSnapshot = null;
    accountPrefs().forget();
    checkFriendNews();
    return result;
  });
  ipcMain.handle('auth:signout', async () => {
    await sendPresence({ state: 'offline' });
    friendSnapshot = null;
    accountPrefs().forget();
    return account.signOut();
  });
  ipcMain.handle('avatar:get', () => account.avatar());
  ipcMain.handle('avatar:save', (event, body) => account.saveAvatar(undefined, body));
  ipcMain.handle('avatar:copy', () => account.copyAvatar());
  ipcMain.handle('avatar:guest', () => account.guestAvatar());
  ipcMain.handle('avatar:upload', (event, { bytes, guest, head }) => {
    const buffer = Buffer.from(bytes);
    if (buffer.length > 2 * 1024 * 1024) throw new Error('picture too big');
    return account.uploadAvatarImage(undefined, buffer, Boolean(guest), Boolean(head));
  });
  ipcMain.handle('catalog:search', (event, options) => account.catalog(undefined, options || {}));
  ipcMain.handle('catalog:bundle', (event, id) => account.bundle(undefined, id));
  ipcMain.handle('catalog:item', (event, id) => account.item(undefined, id));
  ipcMain.handle('catalog:buy', (event, options) => account.buy(undefined, options || {}));
  ipcMain.handle('catalog:inventory', (event, options) => account.inventory(undefined, options || {}));
  ipcMain.handle('auth:password', (event, options) => account.changePassword(undefined, options || {}));
  ipcMain.handle('players:list', () => account.players());
  ipcMain.handle('server:moved-check', () => checkMovedServer());
  ipcMain.handle('announcements:list', () => listAnnouncements());
  ipcMain.handle('friends:list', () => account.friends());
  ipcMain.handle('friends:action', (event, { verb, body }) => account.friendAction(undefined, verb, body || {}));
  ipcMain.handle('people:search', (event, search) => account.people(undefined, search));
  ipcMain.handle('people:profile', (event, userId) => account.profile(undefined, userId));
  ipcMain.handle('profile:bio', (event, bio) => account.saveBio(undefined, bio));
  ipcMain.handle('follows:list', () => account.following());
  ipcMain.handle('follows:set', async (event, { userId, on }) => account.follow(undefined, userId, Boolean(on)));
  ipcMain.handle('talk:call', (event, { method, route, body }) => account.talk(undefined, method, route, body));
  ipcMain.handle('groups:call', (event, { method, route, body }) => account.groups(undefined, method, route, body));
  ipcMain.handle('groups:emblem', (event, { groupId, bytes }) => account.groupEmblem(undefined, groupId, bytes));
  ipcMain.handle('economy:call', (event, { method, route, body }) => account.economy(undefined, method, route, body));
  ipcMain.handle('players:report', (event, body) => account.report(undefined, body || {}));
  ipcMain.handle('players:block', (event, { userId, on }) => account.block(undefined, userId, Boolean(on)));
  // A game's page opened: the server starts one for it if none runs (older servers: 404, ignored).
  ipcMain.handle('play:warm', (event, placeId) => account.warm(undefined, placeId).catch(() => null));
  // The update log (changelog.json, newest first), for Settings > About and "What's new".
  ipcMain.handle('app:changelog', () => {
    try {
      const list = JSON.parse(fs.readFileSync(path.join(__dirname, 'changelog.json'), 'utf8'));
      return Array.isArray(list) ? list : [];
    } catch (error) {
      return [];
    }
  });
  ipcMain.handle('outfits:list', () => account.outfits());
  ipcMain.handle('outfits:save', (event, body) => account.saveOutfit(undefined, body || {}));
  ipcMain.handle('outfits:action', (event, { id, verb, body }) => account.outfitAction(undefined, id, verb, body));

  // Place converter (Webserver/node/convert-place.js): pick a newer .rbxlx,
  // write <name>.2017.rbxlx beside it, and optionally host it.
  const converted = new Set();
  const converter = () => require(path.join(ROOT, 'Webserver', 'node', 'convert-place.js'));
  ipcMain.handle('place:convert', async (event, options) => {
    const robloxPlaceId = options && /^\d{1,15}$/.test(String(options.robloxPlaceId || '')) ? String(options.robloxPlaceId) : null;
    const pick = await dialog.showOpenDialog(win, {
      title: 'Choose a place file to convert',
      filters: [{ name: 'Roblox XML place or model', extensions: ['rbxlx', 'rbxmx'] }, { name: 'All files', extensions: ['*'] }],
      properties: ['openFile'],
    });
    if (pick.canceled || pick.filePaths.length === 0) return { canceled: true };
    const input = pick.filePaths[0];
    try {
      const result = await converter().convertFile(input, { fromPlace: robloxPlaceId });
      converted.add(result.out);
      return { ok: true, input, output: result.out, universeId: result.universeId, summary: result.summary };
    } catch (error) {
      return { ok: false, input, error: error.message || String(error) };
    }
  });
  ipcMain.handle('place:install', async (event, file) => {
    if (!converted.has(file)) return { ok: false, error: 'Convert the place first.' };
    const answer = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: ['Host this place', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      message: 'Make this the hosted place?',
      detail: `${path.basename(file)} replaces Server\\content\\place.rbxlx. The current place is kept as a .bak file next to it. Restart hosting to load the new place.`,
    });
    if (answer.response !== 0) return { ok: false, canceled: true };
    try {
      const installed = converter().install(file);
      return { ok: true, backup: installed.backup ? path.basename(installed.backup) : null };
    } catch (error) {
      return { ok: false, error: error.message || String(error) };
    }
  });
}

// --- window -------------------------------------------------------------------------

function windowIcon() {
  const linuxIcon = app.isPackaged && process.platform === 'linux' ? path.join(process.resourcesPath, 'icon.png') : null;
  if (linuxIcon && fs.existsSync(linuxIcon)) return { icon: linuxIcon };
  const fromSource = path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  return fs.existsSync(fromSource) ? { icon: fromSource } : {};
}

// While the game client starts and runs, the launcher's window and taskbar
// button wear the client's own icon, read from the client program
// (exeicon.js: nothing of Roblox's is shipped); the launcher's comes back
// when the game closes.
let launcherIconImage = null;
let clientIconCache = null; // { key, image }
function launcherIcon() {
  if (!launcherIconImage) {
    const file = windowIcon().icon;
    const png = file ? null : require('./exeicon').largestPng(process.execPath);
    launcherIconImage = file ? nativeImage.createFromPath(file) : (png ? nativeImage.createFromBuffer(png) : null);
  }
  return launcherIconImage;
}
function clientIcon() {
  const exe = path.join(ROOT, 'Client', 'RobloxPlayerBeta.exe');
  let key;
  try { key = `${exe}|${fs.statSync(exe).mtimeMs}`; } catch (error) { return null; }
  if (!clientIconCache || clientIconCache.key !== key) {
    const png = require('./exeicon').largestPng(exe);
    if (!png) return null;
    clientIconCache = { key, image: nativeImage.createFromBuffer(png) };
  }
  return clientIconCache.image;
}
function wearClientIcon(on) {
  if (!win || win.isDestroyed()) return;
  try {
    const icon = on ? clientIcon() : launcherIcon();
    if (icon && !icon.isEmpty()) win.setIcon(icon);
  } catch (error) {
    logger('launcher')(`Could not change the window icon: ${error.message}`);
  }
}

// behind: minimised and never the active window, for a game started from the
// website; it signs in there and is ready when the player leaves the game.
function createWindow({ behind = false } = {}) {
  win = new BrowserWindow({
    show: !behind,
    width: 1280,
    height: 760,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#121820',
    title: 'Radon Player',
    // Packaged Windows builds take the icon from the .exe; running from source
    // uses this; the Linux build has icon.png next to its resources.
    ...windowIcon(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      autoplayPolicy: 'no-user-gesture-required',
      additionalArguments: [`--pc-languages=${launcherPages.pcLanguages(app).join(',')}`],
    },
  });
  pages.show(win);
  windowBehind = behind;
  if (behind && process.platform === 'win32') {
    // Minimising a window that was never shown makes it the active one first,
    // and the game would then open behind the browser.
    win.setOpacity(0);
    win.showInactive();
    win.minimize();
    win.setOpacity(1);
  } else if (behind) {
    win.minimize();
  }
  // Windows is shutting down or the player signs out: the game saves its
  // settings only when it is asked to close.
  win.on('session-end', () => {
    if (playSession) playSession.stop();
    logs().closing(); // Windows ends the launcher here
  });
  for (const name of ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'restore']) {
    win.on(name, () => relayoutGame());
  }
  // Back from another window (Alt+Tab, the taskbar, a click): Windows makes the
  // launcher's window the active one and gives it the keyboard and mouse, so
  // the game (which reads them as raw input) got none. Make it active again
  // (also after the window is dragged or resized by its frame).
  for (const name of ['focus', 'restore', 'show', 'moved', 'resized']) {
    win.on(name, () => {
      if (embedState !== 'embedded' || !embedModule) return;
      setTimeout(() => { if (embedState === 'embedded' && embedModule.attached()) embedModule.focus().catch(() => {}); }, 30);
    });
  }
  let leaveGameConfirmed = false;
  // A question on a minimised window would not show.
  const ask = (options) => (win.isMinimized() ? dialog.showMessageBox(options) : dialog.showMessageBox(win, options));
  win.on('close', async (event) => {
    // A Studio from before 3.1.0 reaches the server through the launcher's
    // proxy; it stays open, but cannot publish until the launcher is back
    // (studiowatch.js).
    if (!playSession && !quitWithStudioConfirmed && studioWatchModule && studioWatchModule.forwarding()) {
      event.preventDefault();
      const answer = await ask({
        type: 'question',
        buttons: ['Quit anyway', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        message: 'Studio is still open.',
        detail: 'It reaches the server through the launcher, so it can\'t publish until you open the launcher again.',
      });
      if (answer.response !== 0) return;
      quitWithStudioConfirmed = true;
      if (!win.isDestroyed()) win.close();
      return;
    }
    // The game reaches the server through the launcher (its local proxy and
    // game relay), and Windows ends it with the launcher: ask, then leave the
    // game properly (a game inside the window goes with it).
    if (playSession && !leaveGameConfirmed) {
      event.preventDefault();
      const answer = await ask({
        type: 'question',
        buttons: ['Leave the game and quit', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        message: 'Quitting the launcher ends your game.',
        detail: studioWatchModule && studioWatchModule.forwarding()
          ? 'The game and Studio reach your server through the launcher.'
          : 'The game reaches your server through the launcher.',
      });
      if (answer.response !== 0) return;
      leaveGameConfirmed = true;
      quitWithStudioConfirmed = true;
      quitting = true;
      // The game closes by itself first, which is when it saves its settings
      // (joining.js closeClient); Windows would end it with the launcher.
      const session = playSession;
      if (session) {
        session.stop();
        await Promise.race([session.exited.catch(() => {}), new Promise((resolve) => setTimeout(resolve, lib('joining').CLOSE_GRACE_MS + 2000))]);
      }
      if (!win.isDestroyed()) win.close();
      return;
    }
    if (!hostSession && !(webChild && webChild.exitCode === null)) return;
    event.preventDefault();
    const what = [hostSession ? 'the game you are hosting' : null, webChild && webChild.exitCode === null ? 'the web server' : null].filter(Boolean).join(' and ');
    const answer = await ask({
      type: 'question',
      buttons: ['Stop and quit', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: `Quitting stops ${what}.`,
      detail: 'Players in the game will be disconnected.',
    });
    if (answer.response !== 0) return;
    if (hostSession) await hostSession.stop('launcher closed');
    if (webChild && webChild.exitCode === null) webChild.kill();
    win.destroy();
  });
}

// --- share links ------------------------------------------------------------------
// rbx2017://play/... links (playlink.js), from a game's share page or the
// website's Play. A link arrives as an argument, at start or in a second start.
let pendingLink = null;

// Installed (packaged) launchers only: one run from source would otherwise
// take the links from the installed one.
function registerLinkScheme() {
  if (!app.isPackaged || TEST_COPY) return;
  let ok;
  if (process.platform === 'linux') {
    try {
      ok = require('./linux').registerLinks({ scheme: LINK_SCHEME, name: 'Radon Player', icon: path.join(process.resourcesPath, 'icon.png'), root: ROOT, standalone: installKind().mode() === 'standalone' });
    } catch (error) {
      ok = false;
    }
  } else {
    ok = app.setAsDefaultProtocolClient(LINK_SCHEME);
  }
  if (!ok) logger('launcher')('Could not register rbx2017:// links (share links will not open the launcher).');
}

// The window, made on first need (a launcher started by a website Play link has
// none at first), or brought to the front.
function showWindow() {
  if (isStandalone()) return;
  if (!win || win.isDestroyed()) {
    createWindow();
    startPresence();
    return;
  }
  windowBehind = false;
  if (win.isMinimized()) win.restore();
  win.show();
  // Windows lets only the program in use bring itself forward, and after a
  // game that is whatever was behind it: on top for a moment always works.
  if (process.platform === 'win32') {
    win.setAlwaysOnTop(true);
    win.setAlwaysOnTop(false);
  }
  win.focus();
}

// To the window's page, also when it is still loading.
function sendWhenLoaded(channel, payload) {
  if (channel === 'play-failed' && isStandalone()) standalone().say(payload.text);
  if (!win || win.isDestroyed()) return;
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => send(channel, payload));
  else send(channel, payload);
}

// The website's Play (launch=client): the game starts at once, with the
// site's join ticket when it gave one (the site's account or a guest), else as
// this launcher's account or a guest. The launcher's window waits minimised
// and comes to the front when the player leaves the game. It opens at once
// only when the player is needed: a link for another server, an error.
let linkPlaying = false;
let joinGameFor = null; // registerIpc's join (the same as the window's Play)
let cancelPlay = null; // registerIpc's: stops the game, or the start of it
async function playFromLink(link) {
  if (linkPlaying) return;
  linkPlaying = true;
  const log = logger('play');
  try {
    if (playSession) throw new Error('The game is already running. Leave it first, then press Play again.');
    const url = account.serverUrl();
    const { canPlay, canHost } = capabilities();
    const plan = linkPlay(link, { canPlay: canPlay || !canHost, serverUrl: url, signedIn: account.signedIn(url) });
    // The window explains these (and follows a server that moved).
    if (plan.window && isStandalone()) throw new Error('That game is on another server.');
    if (plan.window) {
      log('A website Play link needs the launcher: opening it.');
      showWindow();
      deliverLink(plan.window);
      return;
    }
    log(`Website Play: place ${link.placeId}${plan.options.preset ? ' with the website\'s join ticket' : ''}.`);
    await playBehind(plan.options, log);
  } catch (error) {
    if (error.cancelled || /^Cancelled\.?$/.test(error.message)) return;
    log(`Could not start the game from the website: ${error.message}`);
    joinFailed(error);
    const owner = win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() ? win : null;
    if (isStandalone()) {
      await standalone().say(error.message);
      return;
    }
    const options = { type: 'error', message: 'Could not start the game.', detail: error.message, buttons: ['Open the launcher', 'Close'], defaultId: 1, cancelId: 1, noLink: true };
    const answer = await (owner ? dialog.showMessageBox(owner, options) : dialog.showMessageBox(options));
    if (answer.response === 0) showWindow();
  } finally {
    linkPlaying = false;
    // Cancelled or closed, and nothing was open before.
    if (isStandalone()) quitWhenDone();
    else if (!win || win.isDestroyed()) app.quit();
  }
}

// Starts the game, then the launcher's window behind it (one that is open
// already stays as it is).
async function playBehind(options, log) {
  await joinGameFor(Object.assign({}, options, { link: true }), log);
  // Open already, or the game is over (Cancel, a client that did not start).
  if ((win && !win.isDestroyed()) || !playSession) return;
  if (!isStandalone()) createWindow({ behind: true });
  startPresence();
}

// "Update and play" (updateLauncherBeforePlay): the launcher starts again
// after the update and goes on with that game.
function resumeFile() {
  return path.join(ROOT, 'config', 'resume-play.json');
}

async function resumePlay({ options, version }) {
  const log = logger('play');
  updatePutOff = version; // asked already; if it did not install, just play
  log(`Going on with the game after the launcher update (${app.getVersion()}).`);
  linkPlaying = Boolean(options.link) || isStandalone();
  try {
    if (linkPlaying) {
      // The website's ticket may have run out meanwhile.
      if (!options.preset) options.guest = !account.signedIn(account.serverUrl());
      await playBehind(options, log);
    } else {
      showWindow();
      if (win.webContents.isLoading()) await new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
      await joinGameFor(Object.assign({}, options, { fromPage: false }), log); // that page does not show it
    }
  } catch (error) {
    showWindow();
    if (error.cancelled || /^Cancelled\.?$/.test(error.message)) return;
    log(`Could not start the game: ${error.message}`);
    joinFailed(error);
    sendWhenLoaded('play-failed', { text: error.message, game: options.game });
  } finally {
    linkPlaying = false;
  }
}

// The window takes the link when it is ready for it (link:take), or at once
// when it already runs.
function deliverLink(link) {
  if (!link) return;
  pendingLink = link;
  if (win && !win.isDestroyed() && !win.webContents.isLoading()) send('open-link', link);
}

// One launcher at a time (two could both try to host); a second start
// brings the open window forward instead.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  pendingLink = linkIn(process.argv);
  app.on('second-instance', (event, argv) => {
    const link = linkIn(argv);
    if (!pages) {
      if (link) pendingLink = link;
      return;
    }
    if (link && link.launch === 'client') {
      playFromLink(link);
      return;
    }
    const action = installMode.actionIn(argv);
    if (isStandalone()) {
      if (link) openGamePage(link);
      else standalone().run(action);
      return;
    }
    if (action === 'studio') openStudioAlone();
    showWindow();
    deliverLink(link);
  });
}

// A share link without the launcher's window: the game's page on the website.
function openGamePage(link) {
  standalone().page(`/games/${link.placeId}`);
}
// "Radon Studio" was pinned and the launcher's window is back since: both.
function openStudioAlone() {
  openStudio(account.serverUrl()).catch((error) => logger('play')(`Could not open Studio: ${error.message}`));
}

// Windows shows notifications under the installed app's ID (package.json build.appId).
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);
// The offline game server (offline.js) saves its players and stops with the launcher.
app.on('will-quit', () => {
  if (offlineModule) offlineModule.stop();
  if (logsModule) logsModule.closing();
});

// The game inside the launcher's window (embed.js) showed only black: with
// DirectComposition, Chromium's picture of the page is drawn over the child
// windows, so a game that presents the old way (blt model) is hidden. Windows
// switches some games to the newer flip model itself, which is why it showed
// for some players. Without DirectComposition, the game is on top again.
if (process.platform === 'win32') app.commandLine.appendSwitch('disable-direct-composition');

app.whenReady().then(async () => {
  if (ROOT === null) {
    dialog.showErrorBox('Radon Player', 'Put it inside the RobloxClient folder (next to Client, Server and Webserver).');
    app.quit();
    return;
  }
  protocol.handle('launcher-net', (request) => account.handleNet(request));
  protocol.handle('launcher-media', (request) => {
    const url = new URL(request.url);
    if (url.hostname === 'own-music') {
      const id = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
      if (!OWN_MUSIC_ID.test(id)) return new Response('not found', { status: 404 });
      return mediaResponse(request, path.join(ownMusicDir(), id), OWN_MUSIC_TYPES[path.extname(id)]);
    }
    if (url.hostname !== 'menu-music') return new Response('not found', { status: 404 });
    return mediaResponse(request, musicFile(), 'audio/mpeg');
  });
  try {
    const restored = require('./cleanup').restoreKept(ROOT);
    if (restored.length) logger('launcher')(`Put back after an interrupted update: ${restored.join(', ')}.`);
  } catch (error) {
    logger('launcher')(`Could not put back what an update kept: ${error.message}`);
  }
  applyFixedServer();
  registerLinkScheme();
  const shown = launcherPages({ app, BrowserWindow, protocol, ipcMain, log: logger('launcher'), server: () => account.serverUrl(), busy: busyNow, send, crashed: (text) => logs().failed('page', text) });
  await shown.start();
  pages = shown;
  registerIpc();
  const resumed = bootstrapper.takeResume(resumeFile());
  const link = !resumed && pendingLink && pendingLink.launch === 'client' ? pendingLink : null;
  if (link) pendingLink = null;
  const alone = isStandalone();
  const action = installMode.actionIn(process.argv);
  if (!resumed && !link) showWindow();
  startStudioWatch();
  const files = installedFiles();
  logger('launcher')(`Launcher ${app.getVersion()} started (${app.isPackaged ? 'installed' : 'from source'}, ${process.platform === 'win32' ? 'Windows' : process.platform === 'linux' ? 'Linux' : process.platform} ${os.release()}, folder ${ROOT}, `
    + `game files ${files ? files.version : capabilities().canPlay ? 'local' : 'none'}, server ${(lib('joining').loadConfig() || {}).centralUrl || 'not set'}).`);
  logs().started();
  // Before the first update check, which may download into the updater's
  // folder, and before a game's files are updated.
  const tidied = Promise.race([tidyAtStart(), new Promise((resolve) => setTimeout(resolve, 2000))]);
  setupUpdates();
  if (alone) {
    if (!TEST_COPY) standalone().tasks(true);
    if (!resumed && !link) {
      if (checkForUpdatesNow) checkForUpdatesNow();
      if (pendingLink) openGamePage(pendingLink);
      else if (action || !process.argv.includes('--updated')) tidied.then(() => standalone().run(action));
      pendingLink = null;
    }
    quitWhenDone();
  } else if (action === 'studio') openStudioAlone();
  if (resumed) {
    tidied.then(() => resumePlay(resumed));
  } else if (link) {
    tidied.then(() => {
      // The launcher has only just started: see now whether it is current.
      if (checkForUpdatesNow) checkForUpdatesNow();
      playFromLink(link);
    });
  }
  setTimeout(() => syncMenuMusic(), 3000);
  setTimeout(checkMovedServer, 4000);
  setInterval(unlessPlaying(checkMovedServer), 10 * 60 * 1000);
  setTimeout(pages.check, 6000);
  setInterval(unlessPlaying(pages.check), 20 * 60 * 1000);
}).catch((error) => {
  // Without a window nobody would know, and the next start would only find this one.
  launcherFailed('The launcher did not start', error);
  if (win && !win.isDestroyed()) return;
  dialog.showErrorBox('Radon Player', `Radon could not start. ${error.message}\n\nInstall it again from www.rbx2017.com/download.`);
  app.quit();
});

// While a website link starts a game there may be no window for a moment.
// A standalone one ends by itself (quitWhenDone).
app.on('window-all-closed', () => {
  if (!pages) return; // starting: that was only the window that moves the pages' settings (interface.js)
  if (isStandalone()) quitWhenDone();
  else if (!linkPlaying) app.quit();
});

// --- launcher updates -------------------------------------------------------------
// Installed launchers update themselves from the newest GitHub release
// (electron-updater reads latest.yml there; tools/publish-release.js uploads
// it). The update downloads in the background and installs when the launcher
// closes, or at once with the "Restart to update" button. Builds without
// app-update.yml (running from source, the server package's launcher) skip this.
let updateStatus = { state: 'off' };
// Set by setupUpdates when this copy updates itself; Settings > About calls it.
let checkForUpdatesNow = null;
// Set by setupUpdates: installs the downloaded update and starts again.
let restartForUpdate = null;
// Settled once a check has its answer (or real downloading starts).
let updateAnswered = Promise.resolve();
let answerUpdate = () => {};
// The version the player chose to put off this time.
let updatePutOff = null;

function setUpdateStatus(status) {
  updateStatus = status;
  if (['current', 'ready', 'error'].includes(status.state)) answerUpdate();
  send('update-status', status);
}

// Before each game: a launcher update that is downloaded is offered ("Update
// and play" or "Play now"). One that still has to download never holds the
// game up; it installs when the launcher closes, or is offered next time.
async function updateLauncherBeforePlay(options, ui, log) {
  // The check a start by a website link begins with; an update downloaded
  // earlier turns up within a second or so.
  await ui.guard(Promise.race([updateAnswered, new Promise((resolve) => setTimeout(resolve, 2500))]));
  if (!restartForUpdate || hostSession || (webChild && webChild.exitCode === null)) return;
  const pick = await bootstrapper.offerLauncher({ update: updateStatus, skip: updatePutOff, ui });
  if (pick === null) return;
  updatePutOff = updateStatus.version;
  if (pick !== 'update') return;
  log(`Updating the launcher to ${updateStatus.version} first.`);
  ui.lock();
  ui.show({ text: bootstrapper.TEXT.launcher, value: null });
  bootstrapper.saveResume(resumeFile(), { version: updateStatus.version, options });
  updateAnswered = new Promise((resolve) => { answerUpdate = resolve; });
  restartForUpdate();
  // The launcher quits here. If the update cannot start, the game does.
  await Promise.race([updateAnswered, new Promise((resolve) => setTimeout(resolve, 20000))]);
  fs.rmSync(resumeFile(), { force: true });
  ui.lock(false);
  log('The launcher update did not start; going on without it.');
}

function setupUpdates() {
  if (!app.isPackaged || TEST_COPY || !fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) return;
  let autoUpdater;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (error) {
    return;
  }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  let version = null;
  autoUpdater.on('checking-for-update', () => {
    if (!['downloading', 'ready'].includes(updateStatus.state)) setUpdateStatus({ state: 'checking', version: app.getVersion() });
  });
  autoUpdater.on('update-available', (info) => { version = info.version; setUpdateStatus({ state: 'downloading', version, percent: 0 }); });
  autoUpdater.on('update-not-available', () => setUpdateStatus({ state: 'current', version: app.getVersion() }));
  autoUpdater.on('download-progress', (progress) => {
    answerUpdate();
    setUpdateStatus({ state: 'downloading', version, percent: Math.round(progress.percent) });
  });
  autoUpdater.on('update-downloaded', (info) => setUpdateStatus({ state: 'ready', version: info.version }));
  autoUpdater.on('error', (error) => setUpdateStatus({ state: 'error', message: String(error && error.message || error).slice(0, 200) }));
  ipcMain.handle('update:install', () => {
    if (playSession) throw new Error('Close the game first.');
    if (hostSession) throw new Error('Stop hosting first.');
    if (updateStatus.state !== 'ready') throw new Error('No update is ready yet.');
    restartForUpdate();
    return true;
  });
  restartForUpdate = () => {
    // Studio stays open; the restarted launcher picks it up again (studiowatch.js).
    quitWithStudioConfirmed = true;
    setImmediate(() => autoUpdater.quitAndInstall(true, true));
  };
  // At start, every 30 minutes, and from Settings > About. Not while an
  // update is already downloading or waiting for a restart.
  checkForUpdatesNow = () => {
    if (['checking', 'downloading', 'ready'].includes(updateStatus.state)) return;
    updateAnswered = new Promise((resolve) => { answerUpdate = resolve; });
    autoUpdater.checkForUpdates().catch(() => answerUpdate());
  };
  setTimeout(checkForUpdatesNow, 8000);
  setInterval(unlessPlaying(checkForUpdatesNow), 30 * 60 * 1000);
}
