'use strict';

// These pages can come from the server and change while the launcher runs
// (interface.js in the main process). Here: telling the launcher that they
// work, and taking newer ones when nobody is in the middle of something, on
// the same page as before. The first script, to hear when a later one fails.

const PLACE_KEY = 'rbx2017.place';
let pagesBroken = false; // a script did not load
let newPages = false; // newer ones wait
let lastTouch = Date.now();
const typedIn = new Set(); // fields somebody typed in

window.addEventListener('error', (event) => {
  if (!event.message || /ResizeObserver/.test(event.message)) return;
  if (document.readyState === 'loading') pagesBroken = true;
  if (window.launcher.reportProblem) window.launcher.reportProblem(`${event.message} (${String(event.filename || '').split('/').pop()}:${event.lineno})`);
});
for (const name of ['pointerdown', 'pointermove', 'keydown', 'wheel']) document.addEventListener(name, () => { lastTouch = Date.now(); }, { passive: true, capture: true });
document.addEventListener('input', (event) => { if (/^(?:INPUT|TEXTAREA)$/.test(event.target.tagName)) typedIn.add(event.target); }, true);

// The start screen is gone, or only the server's answer is missing.
function pagesReady() {
  if (pagesBroken || !state || !api.uiReady) return;
  if (placeBefore.music) {
    music.addEventListener('loadedmetadata', () => { if (music.dataset.src === placeBefore.music.src) music.currentTime = placeBefore.music.time; }, { once: true });
  }
  if (api.onNewUi) {
    api.onNewUi(() => { newPages = true; });
    api.uiWaiting().then((waits) => { newPages = Boolean(waits); }).catch(() => {});
    setInterval(takeNewPages, 5000);
  }
  let left = 12;
  const look = () => {
    if (screen === 'start' && left-- > 0) { setTimeout(look, 250); return; }
    api.uiReady();
  };
  look();
}

function nobodyBusy() {
  const away = !document.hasFocus() || document.hidden;
  if (Date.now() - lastTouch < (away ? 20000 : 180000)) return false;
  if (loading || UI.dialogOpen() || UI.popoverOpen() || themeEditor || downloadingFiles || showing('avatar') || (screen === 'account' && !away)) return false;
  if (state && (state.play.active || state.host.active)) return false;
  if (document.querySelector('.task:not(.bad)')) return false;
  for (const field of typedIn) if (!field.isConnected) typedIn.delete(field);
  return ![...typedIn].some((field) => !/^(?:checkbox|radio|range|color|file)$/.test(field.type) && field.id !== 'search-box' && field.value.trim());
}

async function takeNewPages() {
  if (!newPages || !nobodyBusy()) return;
  const place = current && screen === 'shell' ? { name: current.name, params: plainParams(current.params), scroll: $('pages').scrollTop, guest } : null;
  try {
    sessionStorage.setItem(PLACE_KEY, JSON.stringify({ at: Date.now(), place, music: music.paused ? null : { src: music.dataset.src, time: music.currentTime } }));
  } catch (error) { /* storage blocked: the start page then */ }
  await ask(api.showNewUi());
}

// Where the pages before these were, once.
const placeBefore = (() => {
  try {
    const kept = JSON.parse(sessionStorage.getItem(PLACE_KEY) || 'null');
    sessionStorage.removeItem(PLACE_KEY);
    return kept && Date.now() - kept.at < 60000 ? kept : {};
  } catch (error) { return {}; }
})();
function takePlaceBefore() {
  const { place } = placeBefore;
  placeBefore.place = null;
  return place && pages[place.name] ? place : null;
}
