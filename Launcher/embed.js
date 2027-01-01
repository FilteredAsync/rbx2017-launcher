'use strict';

// Puts the 2017 client's window inside the launcher's window (Settings >
// Menu > Game window). Electron cannot do this itself, so the Windows helper
// (helper.js) does: it finds the client's main window by its process ID,
// makes it a child window of the launcher's (no title bar or frame), and
// moves it when the launcher's window changes size. "Pop out" puts it back as
// a window of its own. The helper is DPI aware, so sizes are real pixels.
// It needs main.js's disable-direct-composition switch, or the game is black.
//
//   const embedder = require('./embed')({ log, onFront, helper });
//       onFront(front)          while embedded: whether inFront() is true, at first and when it changes
//   const handle = await embedder.attach(pid, parentHwnd, rect, timeoutMs)  -> child HWND or null
//   await embedder.move(rect)       rect: { x, y, w, h } in the parent's client area (pixels)
//   await embedder.release(rect)    a window of its own again, at rect (screen pixels)
//   await embedder.focus()          the game becomes the active window (after the launcher's is activated)
//   await embedder.inFront()        the launcher's window or the game is the foreground window
//   embedder.attached()             the child HWND while embedded, else null
//   await embedder.visible(pid, ms)  waits for the program's window; true when it is there
//   await embedder.close(pid)       asks the game's window to close (like its X); false when
//                                   it has none
//   embedder.stop()

module.exports = function embedder({ log = () => {}, onFront = () => {}, helper = require('./helper')() } = {}) {
  let child = null; // the client's window while embedded (decimal string)
  helper.onFront = onFront;

  // One command at a time, in order.
  let chain = Promise.resolve();
  function call(command, timeoutMs) {
    const run = () => helper.window(command, timeoutMs);
    const result = chain.then(run, run);
    chain = result.catch(() => {});
    return result;
  }

  const box = (rect) => `${Math.round(rect.x)} ${Math.round(rect.y)} ${Math.max(1, Math.round(rect.w))} ${Math.max(1, Math.round(rect.h))}`;

  // The program's main window, once it shows (up to timeoutMs), else null.
  // One look per call: the game can be asked to close in between.
  async function find(pid, timeoutMs) {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const [hwnd, alive] = await call(`find ${pid}`, 15000);
      if (hwnd && hwnd !== '0') return hwnd;
      if (alive !== '1' || Date.now() > until) return null;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  async function visible(pid, timeoutMs = 45000) {
    return Boolean(await find(pid, timeoutMs));
  }

  // Waits for the program's window (up to timeoutMs) and puts it inside parent.
  async function attach(pid, parentHwnd, rect, timeoutMs = 45000) {
    const hwnd = await find(pid, timeoutMs);
    if (!hwnd) return null;
    await call(`embed ${hwnd} ${parentHwnd} ${box(rect)}`);
    child = hwnd;
    log('The game window is inside the launcher.');
    await focus().catch(() => {});
    return child;
  }

  async function move(rect) {
    if (!child) return;
    await call(`move ${child} ${box(rect)}`);
  }

  // The game becomes the active window (see Activate above); while a move,
  // resize, menu or frame button press is under way, once it is over.
  let focusing = null;
  function focus() {
    if (!child) return Promise.resolve();
    if (!focusing) {
      focusing = (async () => {
        const until = Date.now() + 20000;
        while (child && Date.now() < until) {
          const [state] = await call(`focus ${child}`);
          if (state !== 'busy') return state;
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
        return 'busy';
      })().finally(() => { focusing = null; });
    }
    return focusing;
  }

  // The launcher's window or the game is the foreground window.
  async function inFront() {
    if (!child) return false;
    return (await call(`front ${child}`))[0] === '1';
  }

  async function release(rect) {
    if (!child) return;
    const window = child;
    child = null;
    const [exists] = await call(`exists ${window}`).catch(() => ['0']);
    if (exists === '1') {
      await call(`release ${window} ${box(rect)}`);
      log('The game window is a window of its own again.');
    }
  }

  // Asks the game to close, inside the launcher or in a window of its own.
  // Starting the helper for it takes about a second (warmUp does it earlier).
  async function close(pid) {
    return Number((await call(`close ${child || 0} ${pid}`, 4000))[0]) > 0;
  }

  // The game closed: its window is gone with it.
  function forget() {
    child = null;
    if (helper.running()) call('unwatch').catch(() => {});
  }

  function stop() {
    child = null;
    helper.stop();
  }

  return { attach, move, focus, inFront, release, close, visible, forget, stop, attached: () => child, warmUp: () => helper.start().up };
};
