'use strict';

// The window's pages: served to it as radon-ui://app/..., from the launcher's
// own files or from a newer interface of the server (uibundle.js decides which).
//
//   const pages = require('./interface')({ app, BrowserWindow, protocol, ipcMain, log, server, busy, crashed })
//   await pages.start()      once, when the app is ready and before a window opens
//   pages.show(win)          loads the pages into the window and watches over them
//   pages.check()            asks the server for a newer interface (background)
//   pages.state()            { build, source, tooOld }
//
// An interface from the server that does not say it is ready (launcher.uiReady,
// renderer/fresh.js) is left for the one before it. A new one replaces the one
// that shows only when its page says nobody is in the middle of something.

const fs = require('fs');
const path = require('path');

const SCHEME = 'radon-ui';
const HOME = `${SCHEME}://app/index.html`;
// What the pages may load, as a header: an interface cannot loosen it.
const POLICY = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob: launcher-net:; font-src 'self' data: launcher-net:; "
  + "media-src 'self' launcher-media: launcher-net:; connect-src launcher-net:; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
// Raised when preload.js gets something new that pages may need. It only ever
// grows: pages for an older bridge keep working.
const BRIDGE = 1;
const START_MS = 25000; // from loading to ready, at most
const LOADED_MS = 8000; // from loaded to ready

// The PC's languages, for i18n.js. navigator.languages always begins with
// English here, the only language this program has files of its own for
// (package.json electronLanguages).
function pcLanguages(app) {
  let list = [];
  try { list = app.getPreferredSystemLanguages(); } catch (error) { list = [app.getLocale()]; } // an older Electron
  return [...new Set(list)].filter((code) => /^[A-Za-z0-9-]{2,20}$/.test(code));
}

function ownBuild() {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'ui-build.json'), 'utf8')).build; } catch (error) { return null; } // run from source
}

module.exports = function launcherPages({ app, BrowserWindow, protocol, ipcMain, log, server, busy, send, crashed = () => {} }) {
  const dir = path.join(app.getPath('userData'), 'ui');
  const ui = require('./uibundle')({ dir, ownDir: path.join(__dirname, 'renderer'), ownBuild: app.isPackaged ? ownBuild() : null, bridge: BRIDGE, log });
  let window = null;
  let timer = null;
  let ready = false;
  let waiting = false; // a newer interface is here and does not show yet
  let revived = 0; // when a crashed page was last loaded again
  let problems = 0;

  const address = () => { try { return server(); } catch (error) { return ''; } };

  // Up to 2.5.0 the pages were files (file://), which have a storage of their
  // own: theme, music volume, what was seen. Copied over once.
  async function moveStorage() {
    const done = path.join(dir, 'storage-moved');
    if (fs.existsSync(done)) return;
    if (fs.existsSync(path.join(app.getPath('userData'), 'Local Storage'))) {
      const hidden = new BrowserWindow({ show: false, width: 200, height: 100, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
      try {
        await hidden.loadFile(path.join(__dirname, 'bootstrapper', 'blank.html'));
        const kept = await hidden.webContents.executeJavaScript('JSON.stringify(Object.assign({}, localStorage))');
        await hidden.loadURL(`${SCHEME}://app/blank.html`);
        await hidden.webContents.executeJavaScript(`(() => { const kept = ${JSON.stringify(kept)}; const all = JSON.parse(kept); if (!localStorage.length) for (const key of Object.keys(all)) localStorage.setItem(key, all[key]); return true; })()`);
      } finally {
        hidden.destroy();
      }
    }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(done, '');
  }

  function answer(request) {
    const url = new URL(request.url);
    const headers = { 'Content-Security-Policy': POLICY, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' };
    if (url.hostname !== 'app' || request.method !== 'GET') return new Response('not found', { status: 404, headers });
    if (url.pathname === '/blank.html') return new Response('<!doctype html><title></title>', { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
    const file = ui.file(url.pathname);
    if (!file) return new Response('not found', { status: 404, headers });
    return new Response(file.data, { headers: { ...headers, 'Content-Type': file.type } });
  }

  async function start() {
    protocol.handle(SCHEME, answer);
    ipcMain.handle('ui:ready', (event) => {
      if (!window || window.isDestroyed() || event.sender !== window.webContents) return false;
      clearTimeout(timer);
      if (!ready) ui.works();
      ready = true;
      return true;
    });
    // The page says nobody is busy: the new interface, if this side agrees.
    ipcMain.handle('ui:switch', () => {
      if (!waiting || busy() || !window || window.isDestroyed()) return false;
      log('Showing the new interface.');
      setImmediate(load);
      return true;
    });
    ipcMain.handle('ui:waiting', () => waiting);
    // A script error in the pages: into the launcher's log, a few at most.
    ipcMain.on('ui:problem', (event, text) => {
      if (problems >= 20) return;
      problems += 1;
      log(`Page error: ${String(text).slice(0, 500)}`);
      crashed(`Page error: ${String(text).slice(0, 500)}`);
    });
    try { await moveStorage(); } catch (error) { log(`The settings of the pages could not be moved: ${error.message}`); }
  }

  function failed() {
    clearTimeout(timer);
    if (!window || window.isDestroyed() || ready) return;
    if (ui.broken()) load();
  }

  function load() {
    clearTimeout(timer);
    if (!window || window.isDestroyed()) return;
    waiting = false;
    ready = false;
    const now = ui.choose(address());
    if (now.source === 'server') timer = setTimeout(failed, START_MS);
    window.loadURL(HOME).catch(() => { /* did-fail-load, or loaded again meanwhile */ });
  }

  function show(win) {
    window = win;
    const pages = win.webContents;
    // The pages stay where they are, and open nothing by themselves.
    pages.on('will-navigate', (event, url) => { if (url !== HOME) event.preventDefault(); });
    pages.on('will-redirect', (event) => event.preventDefault());
    pages.setWindowOpenHandler(() => ({ action: 'deny' }));
    pages.session.setPermissionRequestHandler((contents, permission, callback) => callback(['fullscreen', 'clipboard-sanitized-write'].includes(permission)));
    pages.on('did-finish-load', () => {
      if (ready || ui.current().source !== 'server') return;
      clearTimeout(timer);
      timer = setTimeout(failed, LOADED_MS);
    });
    pages.on('did-fail-load', (event, code, text, url, main) => { if (main && code !== -3) failed(); });
    pages.on('render-process-gone', (event, details) => {
      if (details.reason === 'clean-exit' || win.isDestroyed()) return;
      log(`The window's page ended (${details.reason}, ${details.exitCode}).`);
      crashed(`The window's page ended (${details.reason}).`);
      if (!ready && ui.current().source === 'server') { failed(); return; }
      if (Date.now() - revived < 60000) return;
      revived = Date.now();
      setTimeout(load, 500);
    });
    load();
  }

  async function check() {
    const found = await ui.check(address());
    if (found === 'new' && !waiting) {
      waiting = true;
      send('ui-new', null);
    }
    return found;
  }

  return { start, show, check, state: () => ({ ...ui.current(), tooOld: ui.tooOld(), bridge: BRIDGE }) };
};

Object.assign(module.exports, { SCHEME, BRIDGE, POLICY, pcLanguages });
