'use strict';

// Menu music and Settings > Sound: the server's music (the main process
// downloads it), or the player's own files, which the main process keeps in
// its app data: those play on shuffle, one after another.

const music = $('music');
let ownTrack = null; // the own file playing: { id, name, size }

// Music volume 0-100 (0 is off). Launchers before 1.10 stored only on/off.
function musicVolume() {
  const stored = Number(storage('musicVolume'));
  if (storage('musicVolume') !== null && Number.isFinite(stored)) return Math.max(0, Math.min(100, stored));
  return storage('music') === 'off' ? 0 : 45;
}

function setMusicVolume(value) {
  const volume = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  storage('musicVolume', String(volume));
  if (volume > 0) storage('musicVolumeLast', String(volume));
  updateMusic();
}

// M, Y on a controller and the bar's menu: mute, or back to the last volume.
function toggleMusic() {
  setMusicVolume(musicVolume() > 0 ? 0 : Number(storage('musicVolume') === '0' && storage('musicVolumeLast')) || 45);
}

// Left and right on a focused slider (controllers) change it.
function nudgeSlider(slider, direction) {
  const step = Number(slider.step) || 1;
  slider.value = String(Math.max(Number(slider.min), Math.min(Number(slider.max), Number(slider.value) + step * direction)));
  slider.dispatchEvent(new Event('input', { bubbles: true }));
}

// { source: "server" | "own", files } from the main process (state.menuMusic).
function menuMusic() {
  const info = state && state.menuMusic;
  return info && Array.isArray(info.files) ? info : { source: 'server', files: [] };
}

// Any own file but the one that just played (when there are more).
function nextOwnTrack(files, previous) {
  const choices = previous && files.length > 1 ? files.filter((file) => file.id !== previous.id) : files;
  return choices[Math.floor(Math.random() * choices.length)] || null;
}

function updateMusic() {
  const volume = musicVolume();
  music.volume = volume / 100;
  const mine = menuMusic();
  const own = mine.source === 'own' && mine.files.length > 0;
  let src = null;
  if (own) {
    if (!ownTrack || !mine.files.some((file) => file.id === ownTrack.id)) ownTrack = nextOwnTrack(mine.files, null);
    src = `launcher-media://own-music/${encodeURIComponent(ownTrack.id)}`;
    music.loop = mine.files.length === 1;
  } else {
    ownTrack = null;
    // A new stamp means the file changed (downloaded again from the server).
    if (state && state.hasMusic) src = `launcher-media://menu-music/?v=${state.musicStamp || 0}`;
    music.loop = true;
  }
  drawSound(mine, own, Boolean(src));
  if (!src) { music.pause(); return; }
  if (music.dataset.src !== src) {
    music.dataset.src = src;
    music.src = src;
  }
  if (volume > 0 && !(state && state.play.active)) music.play().catch(() => {});
  else music.pause();
}

// Your own music: the next file when one ends (a single file just loops).
music.addEventListener('ended', () => {
  const mine = menuMusic();
  if (mine.source !== 'own' || mine.files.length < 2) return;
  ownTrack = nextOwnTrack(mine.files, ownTrack);
  updateMusic();
});

// --- Settings > Theme: Music ------------------------------------------------------------------

const soundBox = settingsPart(themePanel, T('Music'));
const volumeBar = el('input', 'volume');
volumeBar.type = 'range';
[volumeBar.min, volumeBar.max, volumeBar.step] = ['0', '100', '5'];
volumeBar.setAttribute('aria-label', T('Music volume'));
volumeBar.addEventListener('input', () => setMusicVolume(volumeBar.value));
const volumeWord = el('span', 'volume-value');
settingLine(soundBox, T('Volume'), volumeBar, volumeWord);
const musicSource = UI.select([['server', T('The server’s')], ['own', T('My own files')]], 'server', T('Menu music'), chooseMusic);
settingLine(soundBox, T('Plays'), musicSource, null);
const musicNow = el('span', 'text-secondary');
settingLine(soundBox, T('Now'), musicNow, null);
const musicFiles = settingsPart(themePanel, T('My Music'));
const musicList = musicFiles.appendChild(el('div'));
{
  const status = el('span', 'status');
  status.id = 'music-status';
  add(musicFiles, add(el('div', 'button-row'), button(T('Add Music'), 'btn-secondary btn-sm', addMusic), el('span', 'text-secondary', T('MP3, OGG, WAV or M4A, up to 50 MB each')), status));
}

function drawSound(mine, own, available) {
  const volume = musicVolume();
  if (document.activeElement !== volumeBar || Number(volumeBar.value) !== volume) volumeBar.value = String(volume);
  volumeWord.textContent = volume ? `${volume}%` : T('Off');
  if (document.activeElement !== musicSource) musicSource.value = own ? 'own' : 'server';
  musicNow.textContent = !available ? T('No music yet') : !volume ? T('Off') : own && ownTrack ? ownTrack.name : T('The server’s music');
  // Drawn again only when it changed: this runs every few seconds.
  drawPart(musicList, [mine.files.map((file) => file.id), ownTrack && ownTrack.id], (box) => {
    for (const file of mine.files) {
      const row = settingLine(box, file.name, UI.megabytes(file.size), button(T('Remove'), 'btn-secondary btn-xs', () => removeMusic(file)));
      row.className = `setting-row music-file${ownTrack && ownTrack.id === file.id ? ' on' : ''}`;
      row.title = file.name;
    }
  });
}

function applyMusic(info) {
  if (state && info && Array.isArray(info.files)) state.menuMusic = info;
  updateMusic();
}

const SKIP_WORDS = { type: T('not MP3, OGG, WAV or M4A'), empty: T('empty'), big: T('over 50 MB'), full: T('you have 50 files') };
async function addMusic() {
  setStatus('music-status', '');
  const added = await ask(api.addMusic());
  if (!added.ok) { setStatus('music-status', added.error, 'error'); return; }
  if (!added.data || added.data.canceled) return;
  applyMusic(added.data.music);
  const skipped = added.data.skipped || [];
  if (skipped.length) setStatus('music-status', T('Skipped {0}.', skipped.map((entry) => `${entry.name} (${SKIP_WORDS[entry.reason] || entry.reason})`).join(', ')), 'error');
}

async function removeMusic(file) {
  const removed = await ask(api.removeMusic(file.id));
  if (removed.ok) applyMusic(removed.data);
  setStatus('music-status', removed.ok ? '' : removed.error, 'error');
}

async function chooseMusic(source) {
  setStatus('music-status', '');
  musicSource.blur(); // so it follows what is really on
  // "My own" with nothing added yet: pick files first.
  if (source === 'own' && !menuMusic().files.length) await addMusic();
  else {
    const chosen = await ask(api.setMusicSource(source));
    if (chosen.ok) applyMusic(chosen.data);
    else setStatus('music-status', chosen.error, 'error');
  }
  updateMusic();
}
