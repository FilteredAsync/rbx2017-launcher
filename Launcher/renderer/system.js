'use strict';

// Settings about this PC: Storage (game files, assets, what can be freed),
// hosting a game and running the web server (only where the server is
// installed), Setup, and About with the launcher's updates.

const canHost = () => Boolean(state && state.canHost);

// What a part of the launcher is doing, the newest line at the bottom.
function logBox(id, title, open) {
  const log = el('pre', 'log');
  log.id = `log-${id}`;
  const box = add(el('details', 'log-box'), el('summary', null, title), log);
  box.open = Boolean(open);
  return box;
}
api.onLog(({ area, line, time }) => {
  const node = $(`log-${area}`);
  if (!node) return;
  const atBottom = node.scrollTop + node.clientHeight >= node.scrollHeight - 4;
  node.textContent += `${time}  ${line}\n`;
  const lines = node.textContent.split('\n');
  if (lines.length > 400) node.textContent = lines.slice(-400).join('\n');
  if (atBottom) node.scrollTop = node.scrollHeight;
});

const statusLine = (id, className) => { const node = el('span', `status${className ? ` ${className}` : ''}`); node.id = id; return node; };

// --- Storage: the game files -------------------------------------------------------------------

const storagePanel = settingsPanel('storage', 'Storage', { show: () => { showFiles(); showAssets(); showStorage(); } });
const filesPart = settingsPart(storagePanel, 'Game Files');
const filesLead = filesPart.appendChild(el('p'));
const filesServer = UI.input({ placeholder: 'https://play.example.com', className: 'text-input' });
const filesField = filesPart.appendChild(UI.field('Server address', filesServer));
const filesButton = button('Download', 'btn-green', downloadFiles);
const filesBar = el('progress', 'hidden');
filesBar.max = 1;
add(filesPart, add(el('div', 'button-row'), filesButton, statusLine('files-status')), filesBar);
let filesWanted = false; // Setup found newer ones on the server
let downloadingFiles = false;
let filesAgain = null; // the next try by itself

// Only while there is something to download.
function showFiles() {
  const needed = Boolean(state && state.needsFiles);
  if (!downloadingFiles) filesPart.parentNode.classList.toggle('hidden', !needed && !filesWanted);
  if (downloadingFiles) return;
  filesField.classList.toggle('hidden', Boolean(state && state.fixedServer));
  if (!filesServer.value) filesServer.value = serverAddress();
  filesLead.textContent = needed ? 'The game files are about 75 MB.' : 'Your server has a newer version of the game files.';
}

// The first run: the game files come by themselves, whatever page is open, and
// go on when a Play that was getting them was cancelled (app.js).
function getFirstFiles() {
  const address = state && state.needsFiles && state.clientConfig && state.clientConfig.centralUrl;
  if (!address) return false;
  filesServer.value = address;
  downloadFiles();
  return true;
}

async function downloadFiles() {
  if (downloadingFiles) return;
  const address = filesServer.value.trim();
  const first = Boolean(state && state.needsFiles);
  clearTimeout(filesAgain);
  filesAgain = null;
  downloadingFiles = true;
  if (first) task('files', 'Getting the game…', { progress: null });
  filesButton.disabled = true;
  filesBar.classList.remove('hidden');
  filesBar.removeAttribute('value');
  const got = await ask(api.downloadFiles(address));
  filesBar.classList.add('hidden');
  filesButton.disabled = false;
  if (!got.ok) {
    downloadingFiles = false;
    setStatus('files-status', got.error, 'error');
    if (first) {
      task('files', `The game did not download. ${got.error}`, { bad: true, action: ['Try Again', downloadFiles] });
      filesAgain = setTimeout(getFirstFiles, 30000);
    }
    return;
  }
  setStatus('files-status', 'The game files are ready.', 'good');
  if (first) task('files', 'The game is ready.', { done: true });
  $('play-server').value = address;
  await api.setServer(address).catch(() => {});
  await refreshState();
  setTimeout(() => {
    downloadingFiles = false;
    filesWanted = false;
    setStatus('files-status', '');
    showFiles();
    if (screen === 'shell' && !me && !guest) openSignIn('signup'); // the first run: on to an account
  }, 1500);
}

// Also while a game is starting: its loading screen says the same. The first
// download shows on every page (also one that Play started).
api.onFilesProgress((info) => {
  const starting = playStarting && loading;
  const first = Boolean(state && state.needsFiles);
  const say = (text, onLoading, fraction) => {
    setStatus('files-status', text);
    if (first) task('files', fraction === undefined ? `Getting the game: ${text}` : `Getting the game, ${text}`, { progress: fraction === undefined ? null : fraction });
    if (fraction === undefined) filesBar.removeAttribute('value');
    else filesBar.value = fraction;
    if (!starting) return;
    setLoadingStatus(onLoading);
    setLoadingBar(fraction === undefined ? null : fraction);
  };
  const [done, total] = [UI.mbText(info.received || 0), UI.mbText(info.total || 0)];
  if (info.phase === 'checking') say('Contacting the server…', 'The server has new game files. Updating…');
  if (info.phase === 'download') say(`${done} of ${total} MB`, `Updating the game files, ${done} of ${total} MB`, info.total ? info.received / info.total : 0);
  if (info.phase === 'retry') say(`The connection dropped. Continuing from ${done} MB (try ${info.attempt})…`, `The connection dropped. Continuing the update from ${done} MB…`);
  if (info.phase === 'unpack') say('Unpacking…', 'Installing the game files update…');
  if (info.phase === 'done' && first) { task('files', 'The game is ready.', { done: true }); refreshState(); }
  if (info.phase === 'done' && starting) setLoadingStatus('Game files updated. Joining the server…');
});

// --- Storage: assets of the games you play, and what can be deleted -----------------------------------

const assetsPart = settingsPart(storagePanel, 'Game Assets');
const assetsClear = button('Clear', 'btn-secondary btn-sm', async () => {
  assetsClear.disabled = true;
  const cleared = await ask(api.clearAssetCache());
  if (!cleared.ok) feedback(cleared.error);
  showAssets();
});
const assetsText = statusLine('assets-status');
settingLine(assetsPart, 'On this PC', assetsText, assetsClear);

async function showAssets() {
  const got = await ask(api.assetCache());
  if (!got.ok) { setStatus('assets-status', got.error, 'error'); return; }
  const info = got.data;
  setStatus('assets-status', info.limitBytes === 0 ? 'Turned off ("assetCacheMB": 0 in config\\client.json)' : `${UI.megabytes(info.bytes)} of up to ${UI.megabytes(info.limitBytes)}`);
  assetsText.title = info.limitBytes === 0 ? '' : plural(info.files, 'file', 'files');
  assetsClear.disabled = info.files === 0;
}

const CLEANABLE = [
  ['logs', 'Game logs and crash reports', 'Delete'],
  ['updates', 'Launcher update files', 'Delete'],
  ['leftovers', 'Unfinished downloads', 'Delete'],
  ['studio', 'Studio', 'Remove'],
];
const cleanPart = settingsPart(storagePanel, 'Free Up Space');
const cleanRows = {};
let cleaning = false;
for (const [kind, label, verb] of CLEANABLE) {
  const size = el('span', 'text-secondary');
  const remove = button(verb, 'btn-secondary btn-sm', () => clean(kind));
  cleanRows[kind] = { size, remove, row: settingLine(cleanPart, label, size, remove) };
}

async function showStorage() {
  const got = await ask(api.storage());
  if (!got.ok) { feedback(got.error); return; }
  for (const [kind] of CLEANABLE) {
    const { size, remove, row } = cleanRows[kind];
    const part = got.data[kind];
    row.classList.toggle('hidden', !part);
    if (!part) continue;
    size.textContent = part.files === 0 ? 'None' : UI.megabytes(part.bytes);
    remove.disabled = cleaning || part.files === 0;
  }
}

async function clean(kind) {
  if (cleaning) return;
  if (kind === 'studio' && !await UI.confirmBox({ title: 'Remove Studio', text: 'It downloads again the next time you open it.', yes: 'Remove', className: 'btn-primary' })) return;
  cleaning = true;
  for (const row of Object.values(cleanRows)) row.remove.disabled = true;
  const done = await ask(api.cleanStorage(kind));
  cleaning = false;
  if (!done.ok) feedback(done.error);
  else {
    const kept = done.data.skipped ? ` ${plural(done.data.skipped, 'file is', 'files are')} in use and stayed.` : '';
    feedback(`Freed ${UI.megabytes(done.data.bytes)}.${kept}`, true);
  }
  showStorage();
}

// --- Host a Game -------------------------------------------------------------------------------------

const hostPanel = settingsPanel('host', 'Host a Game', { when: canHost, show: () => { fillHost(); loadHostPicture(); } });
const hostPart = settingsPart(hostPanel, 'Host a Game');
const hostForm = hostPart.appendChild(el('form', 'form form-grid'));
hostForm.addEventListener('submit', (event) => { event.preventDefault(); startHost(); });
const host = {
  name: UI.input({ max: 100 }),
  place: UI.input({ max: 15 }),
  port: UI.input({ max: 5 }),
  reach: UI.select([['tailscale', 'Tailscale'], ['custom', 'Another address']], 'tailscale'),
  custom: UI.input({ placeholder: 'abc.gl.at.ply.gg:23456' }),
  central: UI.input({ placeholder: 'http://127.0.0.1' }),
  key: UI.input({ type: 'password', autocomplete: 'off' }),
};
host.place.inputMode = host.port.inputMode = 'numeric';
const hostCustom = UI.field('Public game address', host.custom);
const hostKey = UI.field('Host key', host.key, 'The last line of config\\host-key.txt on the web server PC');
add(hostForm, UI.field('Game name', host.name), UI.field('Place ID', host.place), UI.field('Game port (UDP)', host.port),
  UI.field('Players reach this PC through', host.reach), hostCustom, UI.field('Web server address', host.central), hostKey);
const hostPicture = el('div', 'host-picture');
const hostPictureRemove = button('Remove', 'btn-secondary btn-sm hidden', () => changeHostPicture('remove'));
hostPart.append(add(el('div', 'host-picture-row'), hostPicture, add(el('div'), el('span', 'field-label', 'Thumbnail'),
  add(el('div', 'button-row'), button('Choose Picture', 'btn-secondary btn-sm', () => changeHostPicture('pick')), hostPictureRemove), statusLine('thumb-status'))));
const hostStart = button('Start', 'btn-green', startHost);
const hostStop = button('Stop', 'btn-secondary danger hidden', stopHost);
const hostFacts = el('div', 'hidden');
const hostAddress = el('span', 'selectable');
const hostPlayers = el('span');
settingLine(hostFacts, 'Address', hostAddress, null);
settingLine(hostFacts, 'Players', hostPlayers, null);
add(hostPart, hostFacts, add(el('div', 'button-row'), hostStart, hostStop, statusLine('host-status')));
hostPanel.append(logBox('host', 'Log', true));
let hostFilled = false;
let hostTimer = null;

// The last used settings, once: what you type stays.
function fillHost() {
  if (hostFilled || !state) return;
  hostFilled = true;
  const config = state.hostConfig || {};
  const tailscale = /^tailscale:/i.test(config.publicAddress || '') || !config.publicAddress;
  host.name.value = config.gameName || '';
  host.place.value = config.placeId || '1818';
  host.port.value = config.gamePort || 53640;
  host.reach.value = tailscale ? 'tailscale' : 'custom';
  host.custom.value = tailscale ? '' : config.publicAddress;
  host.central.value = config.centralUrl || 'http://127.0.0.1';
  host.key.value = config.hostKey || '';
  paintHostFields();
}

const hostNeedsKey = () => {
  const name = hostOf(host.central.value);
  const own = state && state.web.tailscaleUrl ? hostOf(state.web.tailscaleUrl) : '';
  return !['', '127.0.0.1', 'localhost', '::1', '[::1]', own].includes(name);
};
function paintHostFields() {
  hostCustom.classList.toggle('hidden', host.reach.value !== 'custom');
  hostKey.classList.toggle('hidden', !hostNeedsKey());
}
host.reach.addEventListener('change', paintHostFields);
host.central.addEventListener('input', paintHostFields);
host.central.addEventListener('change', loadHostPicture);
host.place.addEventListener('input', loadHostPicture);

async function startHost() {
  const port = Number(host.port.value);
  const custom = host.custom.value.trim();
  if (!Number.isInteger(port) || port < 1024 || port > 65535) { setStatus('host-status', 'The game port must be a number from 1024 to 65535.', 'error'); return; }
  if (host.reach.value === 'custom' && !/^([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\]):\d{1,5}$/.test(custom)) { setStatus('host-status', 'The public game address must look like host:port.', 'error'); return; }
  const config = {
    gameName: host.name.value.trim() || 'My game',
    placeId: host.place.value.trim() || '1818',
    gamePort: port,
    publicAddress: host.reach.value === 'tailscale' ? `tailscale:${port}` : custom,
    centralUrl: host.central.value.trim() || 'http://127.0.0.1',
  };
  if (hostNeedsKey()) config.hostKey = host.key.value.trim();
  hostStart.disabled = true;
  setStatus('host-status', 'Starting, about 10 seconds…');
  const started = await ask(api.startHosting(config));
  hostStart.disabled = false;
  setStatus('host-status', started.ok ? '' : started.error, 'error');
  refreshState();
  findGames();
}

async function stopHost() {
  hostStop.disabled = true;
  setStatus('host-status', 'Stopping…');
  await ask(api.stopHosting());
  hostStop.disabled = false;
  setStatus('host-status', '');
  refreshState();
  findGames();
}

async function paintHostPlayers() {
  const names = await api.players().catch(() => null);
  hostPlayers.textContent = !Array.isArray(names) ? 'The game server is busy' : names.length ? names.join(', ') : 'Nobody yet';
}

// The thumbnail is kept on the web server for the place ID in the form.
let pictureTimer = null;
const pictureOptions = (action) => ({ action, centralUrl: host.central.value.trim() || 'http://127.0.0.1', placeId: host.place.value.trim(), hostKey: host.key.value.trim() });
function loadHostPicture() {
  clearTimeout(pictureTimer);
  pictureTimer = setTimeout(async () => {
    const got = /^\d{1,15}$/.test(host.place.value.trim()) ? await ask(api.hostThumbnail(pictureOptions('get'))) : { ok: false };
    showHostPicture(got.ok ? got.data.dataUrl : null);
  }, 300);
}
function showHostPicture(dataUrl) {
  hostPicture.replaceChildren();
  hostPictureRemove.classList.toggle('hidden', !dataUrl);
  if (!dataUrl) { hostPicture.append(UI.coverFor({ name: host.name.value || 'My game' })); return; }
  const img = el('img');
  img.alt = '';
  img.src = dataUrl;
  hostPicture.append(img);
}
async function changeHostPicture(action) {
  setStatus('thumb-status', action === 'pick' ? 'Uploading…' : '');
  const done = await ask(api.hostThumbnail(pictureOptions(action)));
  setStatus('thumb-status', done.ok ? '' : done.error, 'error');
  if (!done.ok || done.data.canceled) return;
  showHostPicture(done.data.dataUrl);
  findGames();
}

// --- Web Server ------------------------------------------------------------------------------------------

const webPanel = settingsPanel('server', 'Web Server', { when: canHost });
const webPart = settingsPart(webPanel, 'Web Server');
const webWord = el('b');
const webStart = button('Start', 'btn-green btn-sm', async () => { webStart.disabled = true; await ask(api.startWeb()); refreshState(); findGames(); });
const webStop = button('Stop', 'btn-secondary btn-sm', async () => { webStop.disabled = true; await ask(api.stopWeb()); refreshState(); });
settingLine(webPart, 'Status', webWord, add(el('span', 'button-row'), webStart, webStop));
settingLine(webPart, 'On this PC', el('code', null, 'http://127.0.0.1'));
const webTailscale = el('code');
const webCopy = button('Copy', 'btn-secondary btn-sm', () => { if (state.web.tailscaleUrl) copyWith(webCopy, state.web.tailscaleUrl); });
settingLine(webPart, 'For friends', webTailscale, webCopy);
webPanel.append(logBox('web', 'Log', true));

// What runs on this PC, every time the state came in (app.js).
function paintHosting() {
  if (!canHost()) return;
  const active = state.host.active;
  hostStart.classList.toggle('hidden', active);
  hostStop.classList.toggle('hidden', !active);
  hostFacts.classList.toggle('hidden', !active);
  for (const input of Object.values(host)) input.disabled = active;
  if (active) {
    hostAddress.textContent = state.host.publicAddress;
    if (!hostTimer) { paintHostPlayers(); hostTimer = setInterval(paintHostPlayers, 8000); }
  } else if (hostTimer) { clearInterval(hostTimer); hostTimer = null; }
  webWord.textContent = !state.web.running ? 'Stopped' : state.web.managed ? 'Running' : 'Running, started outside the launcher';
  webWord.className = state.web.running ? 'on' : '';
  webStart.classList.toggle('hidden', state.web.running);
  webStop.classList.toggle('hidden', !state.web.running);
  webStart.disabled = webStop.disabled = false;
  webTailscale.textContent = state.web.tailscaleUrl || 'Tailscale is not connected';
  webCopy.disabled = !state.web.tailscaleUrl;
  paintHostFields();
}

// --- Setup: what this PC needs, and place files from newer Studios ------------------------------------------

const ACTION_LABELS = {
  hosts: 'Add Hosts Entries',
  firewall: 'Open Firewall',
  'tailscale-download': 'Get Tailscale',
  'download-files': 'Download',
};
const setupPanel = settingsPanel('setup', 'Setup', { show: () => { refreshChecks(); convertPart.parentNode.classList.toggle('hidden', !canHost()); } });
const checksPart = settingsPart(setupPanel, 'Setup', button('Check Again', 'btn-secondary btn-xs', () => refreshChecks()));

async function refreshChecks() {
  if (!checksPart.firstChild) checksPart.append(UI.loadingState());
  const got = await ask(api.checks());
  checksPart.replaceChildren();
  if (!got.ok) { checksPart.append(UI.emptyState(got.error)); return; }
  for (const check of got.data) {
    const fix = check.action ? button(ACTION_LABELS[check.action] || 'Fix', 'btn-secondary btn-sm', async () => {
      if (check.action === 'download-files') { filesWanted = true; go('settings', { panel: 'storage' }); return; }
      const started = await ask(api.runSetup(check.action));
      if (!started.ok) { feedback(started.error); return; }
      fix.textContent = 'Started';
      fix.disabled = true;
    }) : null;
    if (fix && (check.action === 'hosts' || check.action === 'firewall')) fix.title = 'Asks Windows for permission';
    checksPart.append(add(el('div', `check-row${check.ok ? ' ok' : ''}`), icon(check.ok ? 'check' : 'warn'), add(el('div', 'check-words'), el('div', null, check.label), el('div', 'text-secondary selectable', check.detail)), fix));
  }
}

const convertPart = settingsPart(setupPanel, 'Convert a Place File');
const convertId = UI.input({ max: 15, placeholder: '13822889' });
convertId.inputMode = 'numeric';
const convertReport = el('pre', 'log hidden');
const convertInstall = button('Host This Place', 'btn-secondary hidden', installConverted);
let convertedPlace = null;
add(convertPart, el('p', null, 'Makes a place saved by a newer Studio (.rbxlx) work in 2017.'),
  add(el('div', 'form'), UI.field('Place ID on Roblox, if you know it', convertId)),
  add(el('div', 'button-row'), button('Choose File', 'btn-primary', convertPlace), convertInstall, statusLine('convert-status')), convertReport);

async function convertPlace() {
  const placeId = convertId.value.trim();
  if (placeId && !/^\d{1,15}$/.test(placeId)) { setStatus('convert-status', 'The place ID is a number, like 13822889.', 'error'); return; }
  setStatus('convert-status', 'Converting…');
  const got = await ask(api.convertPlace({ robloxPlaceId: placeId }));
  const result = got.ok ? got.data : { ok: false, error: got.error };
  if (result.canceled) { setStatus('convert-status', ''); return; }
  convertReport.classList.remove('hidden');
  convertInstall.classList.toggle('hidden', !result.ok);
  convertedPlace = result.ok ? result.output : null;
  setStatus('convert-status', result.ok ? `Saved ${result.output.split(/[\\/]/).pop()}` : 'Could not convert it', result.ok ? 'good' : 'error');
  convertReport.textContent = result.ok
    ? [...(result.universeId ? [`Universe ${result.universeId}`] : []), ...result.summary, '', `Saved to ${result.output}`].join('\n')
    : result.error;
}

async function installConverted() {
  if (!convertedPlace) return;
  const got = await ask(api.installPlace(convertedPlace));
  const result = got.ok ? got.data : { ok: false, error: got.error };
  if (result.canceled) return;
  convertInstall.classList.toggle('hidden', result.ok);
  setStatus('convert-status', result.ok ? `Hosted from now on${result.backup ? ` (the old place is ${result.backup})` : ''}. Restart hosting to load it.` : result.error || 'Could not make it the hosted place.', result.ok ? 'good' : 'error');
}

// --- About and updates ----------------------------------------------------------------------------------------

const aboutPanel = settingsPanel('about', 'About', { show: () => drawAbout() });
const aboutPart = settingsPart(aboutPanel, 'About');
const aboutVersion = el('span', 'selectable');
const aboutFiles = el('span', 'selectable');
const aboutUpdate = el('span', 'text-secondary');
const updateCheck = button('Check for Updates', 'btn-secondary btn-sm', async () => {
  updateChecked = Date.now();
  const got = await ask(api.checkForUpdates());
  showUpdate(got.ok ? got.data : { state: 'error', message: got.error });
});
const updateRestart = button('Restart to Update', 'btn-green btn-sm hidden', restartToUpdate);
settingLine(aboutPart, 'Launcher', aboutVersion, button('Update Log', 'btn-secondary btn-sm', () => showWhatsNew(null)));
const aboutFilesRow = settingLine(aboutPart, 'Game files', aboutFiles, null);
settingLine(aboutPart, 'Updates', aboutUpdate, add(el('span', 'button-row'), updateCheck, updateRestart));
settingLine(aboutPart, 'Launcher log', greyText('Send it to your host when a game won’t start'), button('Open', 'btn-secondary btn-sm', () => api.openLauncherLog()));
settingLine(aboutPart, 'Folders', '', add(el('span', 'button-row'), ...[['root', 'Launcher'], ['config', 'Config'], ['logs', 'Logs']].map(([which, label]) => button(label, 'btn-secondary btn-sm', () => api.openFolder(which)))));
aboutPanel.append(logBox('play', 'Game Log'));

let latestUpdate = null; // the newest update status from the main process
let updateChecked = 0;

function drawAbout() {
  if (!state) return;
  aboutVersion.textContent = state.version;
  aboutFilesRow.classList.toggle('hidden', !state.filesVersion);
  aboutFiles.textContent = state.filesVersion ? `Version ${state.filesVersion}` : '';
  const update = latestUpdate || state.update || {};
  const texts = {
    checking: 'Checking…',
    current: updateChecked ? `Up to date, checked at ${UI.whenText(new Date(updateChecked).toISOString())}` : 'Up to date',
    downloading: `Downloading ${update.version || ''}, ${update.percent || 0}%`,
    ready: `Version ${update.version} is ready`,
    error: `Could not check: ${update.message || ''}`,
    off: 'Off for this copy',
  };
  aboutUpdate.textContent = texts[update.state] || '';
  updateCheck.classList.toggle('hidden', update.state === 'off' || update.state === 'ready');
  updateCheck.disabled = update.state === 'checking' || update.state === 'downloading';
  updateRestart.classList.toggle('hidden', update.state !== 'ready');
}

// The green button in the bar: an update coming in, then ready.
function showUpdate(update) {
  latestUpdate = update || latestUpdate;
  const pill = $('update-pill');
  const word = update && update.state;
  pill.classList.toggle('hidden', word !== 'downloading' && word !== 'ready');
  pill.disabled = word !== 'ready';
  if (word === 'downloading') pill.textContent = `Updating ${update.percent || 0}%`;
  if (word === 'ready') pill.textContent = 'Restart to Update';
  pill.title = update && update.version ? `Launcher ${update.version}` : '';
  drawAbout();
}

async function restartToUpdate() {
  const done = await ask(api.installUpdate());
  if (!done.ok) feedback(done.error);
}
$('update-pill').addEventListener('click', restartToUpdate);
api.onUpdateStatus((update) => {
  if (update && update.state === 'current' && !updateChecked) updateChecked = Date.now();
  showUpdate(update);
});

// changelog.json (shipped in the app, newest first): About > Update Log shows
// all of it; after an update, What's New shows the new version once.
let changelog = null;
async function showWhatsNew(version) {
  if (!changelog) changelog = await api.changelog().catch(() => []);
  const entries = version ? changelog.filter((entry) => entry.version === version) : changelog;
  if (!entries.length) return;
  UI.openDialog({
    title: version ? `What’s New in ${version}` : 'Update Log',
    className: 'wide',
    body: add(el('div', 'changelog'), ...entries.map((entry) => add(el('section', 'changelog-entry'),
      version ? null : add(el('h3'), el('span', null, entry.version), entry.date ? el('time', 'text-secondary', UI.dayText(`${entry.date}T12:00:00`, 'long')) : null),
      entry.title ? el('b', null, entry.title) : null,
      add(el('ul'), ...(entry.items || []).map((item) => el('li', null, item)))))),
    buttons: [button('Close', 'btn-secondary', UI.closeDialog)],
  });
}
