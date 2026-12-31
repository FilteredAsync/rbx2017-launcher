'use strict';

// Radon without the launcher's window (installmode.js): Radon Player opens the
// website, its Play starts the game (main.js playFromLink), Radon Studio brings
// Studio up to date and opens it. What the launcher's Settings had that a
// player still needs is in a small window, from a right click on Radon Player.
//
//   const alone = require('./standalone')({ BrowserWindow, ipcMain, dialog, app, icon, site, log,
//     bootstrapper, studio: { files, running, open, url, onProgress }, settings: { get, set, openLog } })
//   alone.run('player' | 'studio' | 'settings')
//   alone.say(text)        a message, when a game did not start or closed
//   alone.busy()           one of its windows is open
//   alone.tasks(on)        the entries of the right click

const path = require('path');

const STUDIO_TEXT = { update: 'Getting Radon Studio...', start: 'Starting Radon Studio...', anyway: 'Open anyway' };
const STUDIO_SHOWN_MS = 5000; // Studio needs about that long to show its window

module.exports = function standalone({ BrowserWindow, ipcMain, dialog, app, icon = {}, openPage, site, log, bootstrapper, studio, settings }) {
  let windowOpen = null; // the settings
  let starting = null; // Studio on its way: the bootstrapper's ui
  let messages = 0;

  async function say(text, title = 'Could not start the game.') {
    messages += 1;
    try { await dialog.showMessageBox({ type: 'error', title: 'Radon', message: title, detail: String(text || ''), buttons: ['OK'], noLink: true }); } finally { messages -= 1; }
  }

  async function openStudio() {
    if (starting) return;
    const ui = bootstrapper.open({ BrowserWindow, ipcMain, icon, language: settings.get().language });
    starting = ui;
    try {
      const running = await studio.running();
      if (!running) {
        const stop = studio.onProgress((info) => { const view = bootstrapper.progressView(info, STUDIO_TEXT); if (view) ui.show(view); });
        try { await bootstrapper.bringUpToDate({ files: studio.files(), url: studio.url(), ui, log, texts: STUDIO_TEXT, what: 'Studio' }); } finally { stop(); }
      }
      ui.lock();
      ui.show({ text: STUDIO_TEXT.start, value: null });
      await studio.open();
      await new Promise((resolve) => setTimeout(resolve, STUDIO_SHOWN_MS));
    } catch (error) {
      ui.close();
      if (error.cancelled) return;
      log(`Could not open Studio: ${error.message}`);
      await say(error.message, 'Could not open Studio.');
    } finally {
      ui.close();
      starting = null;
    }
  }

  const fromWindow = (event) => Boolean(windowOpen && !windowOpen.isDestroyed() && event.sender === windowOpen.webContents);
  ipcMain.handle('standalone:get', (event) => (fromWindow(event) ? settings.get() : null));
  ipcMain.handle('standalone:set', (event, change) => {
    if (!fromWindow(event)) throw new Error('Not from here.');
    return settings.set(change && typeof change === 'object' ? change : {});
  });
  ipcMain.handle('standalone:log', (event) => (fromWindow(event) ? settings.openLog() : null));

  function openSettings() {
    if (windowOpen && !windowOpen.isDestroyed()) {
      if (windowOpen.isMinimized()) windowOpen.restore();
      windowOpen.show();
      windowOpen.focus();
      return;
    }
    windowOpen = new BrowserWindow({
      width: 460, height: 376, useContentSize: true, resizable: false, maximizable: false, fullscreenable: false, show: false, center: true,
      title: 'Radon Settings', backgroundColor: '#ffffff', autoHideMenuBar: true, ...icon,
      webPreferences: { preload: path.join(__dirname, 'bootstrapper', 'settings-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    windowOpen.setMenu(null);
    windowOpen.webContents.on('will-navigate', (event) => event.preventDefault());
    windowOpen.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    windowOpen.once('ready-to-show', () => windowOpen.show());
    windowOpen.on('closed', () => { windowOpen = null; });
    windowOpen.loadFile(path.join(__dirname, 'bootstrapper', 'settings.html'), { hash: settings.get().language });
  }

  async function run(action) {
    try {
      if (action === 'studio') await openStudio();
      else if (action === 'settings') openSettings();
      else await openPage(`${site}/games`);
    } catch (error) {
      log(`Radon Player: ${error.message}`);
    }
  }

  return {
    run,
    say,
    page: (where) => Promise.resolve(openPage(site + where)).catch((error) => log(`Could not open the website: ${error.message}`)),
    busy: () => Boolean(starting || messages || windowOpen),
    closeSettings: () => { if (windowOpen && !windowOpen.isDestroyed()) windowOpen.close(); },
    // Windows keeps them with the shortcut, also while nothing runs.
    tasks(on) {
      if (process.platform !== 'win32') return;
      const task = (name, title, description) => ({ program: process.execPath, arguments: `--${name}`, iconPath: process.execPath, iconIndex: 0, title, description });
      app.setUserTasks(on ? [task('player', 'Games', 'Open the website'), task('studio', 'Radon Studio', 'Make games'), task('settings', 'Settings', 'Graphics, downloads and logs')] : []);
    },
  };
};
