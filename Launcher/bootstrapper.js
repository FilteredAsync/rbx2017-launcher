'use strict';

// The small window between Play and the game, as in 2017: it checks that the
// game is current, updates it when it is not, offers a newer launcher that is
// ready, and stays until the game's own window is there. Roblox's own 2017
// bootstrapper is not used: it works on today's Roblox's registry keys, links,
// folders and running games, and none of that can be switched off in it.
//
// With the launcher's own window open, its loading page shows the same instead
// (inside()): one of them is on the screen, never both.
//
//   const boot = require('./bootstrapper')
//   const ui = boot.open({ BrowserWindow, ipcMain, parent, icon, onCancel, onShown })
//   const ui = boot.inside({ ipcMain, pages, onCancel })   pages: the launcher window's webContents
//   ui.show({ text, value })        value: 0 to 1, or null while there is nothing to count
//   await ui.ask({ text, detail, buttons: [{ id, label }] })  -> the id picked, "cancel" for Cancel
//   await ui.guard(promise)         the promise, or a "Cancelled." error once Cancel is pressed
//   ui.lock()                       no Cancel any more (lock(false): again)
//   ui.cancel(), ui.close()
//   await boot.bringUpToDate({ files, url, ui, log })
//   await boot.offerLauncher({ update, skip, ui })            -> 'update' | 'later' | null
//   boot.saveResume(file, data), boot.takeResume(file)        a Play that goes on after a launcher update
//
// Everything but open() is free of Electron (tools/launcher-tests.js).

const fs = require('fs');
const path = require('path');

const TEXT = {
  connect: 'Connecting to Radon...',
  update: 'Getting the latest Radon...',
  configure: 'Configuring Radon...',
  start: 'Starting Radon...',
  launcher: 'Updating the launcher...',
};

const AGAIN = { id: 'again', label: 'Try again' };
const ANYWAY = { id: 'anyway', label: 'Play anyway' };

function cancelledError() {
  return Object.assign(new Error('Cancelled.'), { cancelled: true });
}

// gamefiles.js' progress as this window shows it; null: nothing to change.
// texts: other words than TEXT (standalone.js, for Studio).
function progressView(info, texts = {}) {
  const value = info && info.total > 0 ? Math.max(0, Math.min(1, (info.received || 0) / info.total)) : null;
  switch (info && info.phase) {
    case 'checking': return { text: TEXT.connect, value: null };
    case 'download':
    case 'retry': return { text: texts.update || TEXT.update, value };
    case 'unpack': return { text: TEXT.configure, value: null };
    case 'done': return { text: texts.start || TEXT.start, value: null };
    default: return null;
  }
}

// The game files as the server has them, before a game starts. files is
// gamefiles.js. Throws "Cancelled." when the player gives up; a failed check or
// update asks first, and "Play anyway" is there only while the installed files
// are whole. -> 'current' | 'updated' | 'anyway'
async function bringUpToDate({ files, url, ui, log = () => {}, texts = {}, what = 'game' }) {
  const getting = texts.update || TEXT.update;
  for (;;) {
    if (files.isBusy()) {
      // Settings or setup is downloading them already: same files, wait for it.
      log('The game files are downloading already; waiting for that.');
      ui.show({ text: getting, value: null });
      await ui.guard(files.finished());
    }
    ui.show({ text: TEXT.connect, value: null });
    const found = await ui.guard(files.check(url));
    if (found.state === 'current') return 'current';
    let problem;
    if (found.state === 'unknown') {
      problem = { text: 'Could not check for updates', detail: found.error };
      log(`Could not check the ${what} files: ${found.error}`);
    } else {
      log(`${found.state !== 'damaged' ? `Updating the ${what} files to` : found.installed ? `The ${what} files are damaged. Getting` : `Getting the ${what} files,`} version ${found.available} (${Math.round(found.size / 1e6)} MB)...`);
      ui.show({ text: getting, value: null });
      const stop = ui.onCancel(() => files.cancel());
      try {
        await files.download(url);
        log(`The ${what} files are now version ${found.available}.`);
        return 'updated';
      } catch (error) {
        if (error.cancelled) throw error;
        log(`Could not update the ${what} files: ${error.message}`);
        problem = { text: 'The update did not work', detail: error.message };
      } finally {
        stop();
      }
      // The update may have stopped half way through replacing them.
      found.intact = files.intact();
    }
    const pick = await ui.ask(Object.assign(problem, { buttons: found.intact ? [AGAIN, texts.anyway ? { id: 'anyway', label: texts.anyway } : ANYWAY] : [AGAIN] }));
    if (pick === 'cancel') throw cancelledError();
    if (pick === 'anyway') {
      log(`Going on with version ${found.installed || 'unknown'} of the ${what} files.`);
      return 'anyway';
    }
  }
}

// A newer launcher that is downloaded and waiting. update: main.js'
// updateStatus; skip: the version the player already put off, or that did not
// install.
async function offerLauncher({ update, skip = null, ui }) {
  if (!update || update.state !== 'ready' || !update.version || update.version === skip) return null;
  const pick = await ui.ask({
    text: `Launcher ${update.version} is ready`,
    detail: '',
    buttons: [{ id: 'update', label: 'Update and play' }, { id: 'later', label: 'Play now' }],
  });
  if (pick === 'cancel') throw cancelledError();
  return pick;
}

// "Update and play": what was being played, for the launcher that starts after
// the update. Good for ten minutes and one time.
const RESUME_MS = 10 * 60 * 1000;
// The website's join tickets last five minutes; without one the launcher's
// own account joins.
const TICKET_MS = 4 * 60 * 1000;

function saveResume(file, data, now = Date.now()) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(Object.assign({}, data, { at: now })));
}

function takeResume(file, now = Date.now()) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.rmSync(file, { force: true });
  } catch (error) {
    return null;
  }
  const age = data && now - data.at;
  if (!data || !data.options || typeof data.options !== 'object' || !(age >= 0 && age < RESUME_MS)) return null;
  if (age > TICKET_MS) data.options.preset = null;
  return data;
}

// --- the window -----------------------------------------------------------------

const WIDTH = 500;
const HEIGHT = 320;

// What the player sees and answers, wherever it shows. paint(state) draws it;
// gone(): there is nothing to draw on any more; shut(): take it away.
function conversation({ paint, gone, shut, onCancel }) {
  const state = { text: TEXT.connect, detail: '', value: null, buttons: [], cancel: true };
  const cancelHooks = new Set();
  let closing = false;
  let cancelled = false;
  let answer = null; // the open question's resolve
  let rejectCancel;
  const whenCancelled = new Promise((resolve, reject) => { rejectCancel = reject; });
  whenCancelled.catch(() => {});

  const push = () => { if (!gone()) paint(state); };

  function cancel() {
    if (cancelled || closing) return;
    cancelled = true;
    if (answer) answer('cancel');
    for (const hook of cancelHooks) hook();
    rejectCancel(cancelledError());
    onCancel();
  }

  function show(view) {
    Object.assign(state, { detail: '', buttons: [] }, view);
    push();
  }

  return {
    // A button was pressed there, or it is ready to draw ("ready").
    picked(id) {
      if (id === 'ready') push();
      else if (id === 'cancel') { if (state.cancel) cancel(); } else if (answer && state.buttons.some((button) => button.id === id)) answer(id);
    },
    closing: () => closing,
    ui: {
      show,
      ask({ text, detail = '', buttons }) {
        if (cancelled || gone()) return Promise.resolve('cancel');
        show({ text, detail, buttons, value: undefined });
        return new Promise((resolve) => {
          answer = (id) => { answer = null; show({ text: state.text, value: null }); resolve(id); };
        });
      },
      guard: (promise) => Promise.race([promise, whenCancelled]),
      // Runs hook on Cancel; the result takes it back.
      onCancel(hook) {
        cancelHooks.add(hook);
        return () => cancelHooks.delete(hook);
      },
      lock(on = true) {
        state.cancel = !on;
        push();
      },
      cancel,
      cancelled: () => cancelled,
      close() {
        closing = true;
        shut();
      },
    },
  };
}

function open({ BrowserWindow, ipcMain, parent = null, icon = {}, language = '', onCancel = () => {}, onShown = () => {} }) {
  const folder = path.join(__dirname, 'bootstrapper');
  const window = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    ...(parent ? { parent } : {}),
    ...icon,
    show: false,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    center: true,
    title: 'Radon',
    backgroundColor: '#ffffff',
    webPreferences: { preload: path.join(folder, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const gone = () => window.isDestroyed();
  const talk = conversation({
    gone, onCancel,
    paint: (state) => window.webContents.send('boot:view', state),
    shut: () => { if (!gone()) window.destroy(); },
  });
  const pick = (event, id) => { if (!gone() && event.sender === window.webContents) talk.picked(id); };
  ipcMain.on('boot:pick', pick);
  window.on('closed', () => {
    ipcMain.removeListener('boot:pick', pick);
    talk.ui.cancel(); // closed by the player (Alt+F4, the taskbar); after close() this does nothing
  });
  window.once('ready-to-show', () => {
    if (gone() || talk.closing()) return;
    window.show();
    onShown();
  });
  window.loadFile(path.join(folder, 'index.html'), { hash: language });
  return Object.assign(talk.ui, { window });
}

// On the launcher's own loading page (renderer/games.js), with no window of its own.
function inside({ ipcMain, pages, onCancel = () => {} }) {
  let over = false;
  const gone = () => over || pages.isDestroyed();
  const pick = (event, id) => { if (!gone() && event.sender === pages) talk.picked(String(id)); };
  const talk = conversation({
    gone, onCancel,
    paint: (state) => pages.send('play-view', state),
    shut: () => { over = true; ipcMain.removeListener('play:pick', pick); },
  });
  ipcMain.on('play:pick', pick);
  return Object.assign(talk.ui, { window: null });
}

module.exports = { open, inside, bringUpToDate, offerLauncher, progressView, saveResume, takeResume, cancelledError, TEXT, TICKET_MS };
