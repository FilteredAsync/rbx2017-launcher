'use strict';

// The games library: pictures or a list (filters, sorting, picking several for
// one change), a game's state as every page shows it, and Upload. One game's
// page is in game.js.

// --- state of a game ----------------------------------------------------------------------

function gameState(place) {
  const servers = place.servers || [];
  const live = servers.filter((server) => server.state === 'running');
  if (!place.enabled) return servers.length ? { kind: 'busy', text: 'Turning off' } : { kind: 'off', text: 'Offline', title: place.offByAdmin ? 'Turned off by an admin' : '' };
  if (!data.runner.running) return { kind: 'busy', text: 'Waiting', title: 'The always-on server is not running.' };
  if (live.length) return { kind: 'live', text: 'Live' };
  const broken = servers.find((server) => server.state === 'error');
  if (broken) return { kind: 'error', text: 'Error', title: broken.lastError || '' };
  if (servers.some((server) => server.state === 'restarting')) return { kind: 'busy', text: 'Restarting' };
  if (servers.length || place.keepRunning) return { kind: 'busy', text: 'Starting' };
  return { kind: 'ready', text: 'Ready', title: 'Online. A server starts when someone joins.' };
}
const playersIn = (place) => (place.servers || []).reduce((sum, server) => sum + (Array.isArray(server.players) ? server.players.length : 0), 0);
const reportOf = (placeId) => (data.overview && data.overview.convertReports[placeId]) || null;

// What is wrong with a game, for the Problems filter and its row.
function troubleOf(place) {
  const out = [];
  if ((place.servers || []).some((server) => server.state === 'error')) out.push('server error');
  const report = reportOf(place.placeId);
  if (report && report.loads === false) out.push("doesn't load");
  else if (report && report.errors) out.push(plural(report.errors, 'converter error'));
  return out;
}

function thumb(place, big) {
  const box = h('div', { class: `thumb${big ? ' big' : ''}` });
  if (place.thumbnail) box.append(h('img', { alt: '', loading: 'lazy', src: `/api/thumbnails/${place.placeId}?v=${place.thumbnail}` }));
  else box.textContent = (place.name || '?').trim().charAt(0).toUpperCase();
  return box;
}

// A subplace's game (its start place), or null.
const gameOf = (place) => (place && place.parentId ? placeById(place.parentId) : null);
// A game's other places.
const subplacesOf = (place) => data.places.filter((other) => other.parentId === place.placeId).sort((a, b) => Number(a.placeId) - Number(b.placeId));

function onlineSwitch(place) {
  // A subplace is online when its game is.
  const parent = gameOf(place);
  if (parent) {
    return h('input', {
      type: 'checkbox', class: 'switch', checked: place.enabled, disabled: true, title: `Goes ${place.enabled ? 'offline' : 'online'} with ${parent.name}`,
      'aria-label': `${place.name} online`, onclick: (event) => event.stopPropagation(),
    });
  }
  return h('input', {
    type: 'checkbox', class: 'switch', checked: place.enabled, title: place.enabled ? 'Online' : 'Offline',
    'aria-label': `${place.name} online`,
    onclick: (event) => event.stopPropagation(),
    onchange: async (event) => {
      const box = event.target;
      const on = box.checked;
      const players = on ? 0 : playersIn(place);
      if (players && !await ask(`Take ${place.name} offline?`, `${players === 1 ? '1 player is' : `${players} players are`} saved and sent back to the launcher.`, 'Take offline', true)) { box.checked = true; return; }
      act(() => change('POST', `/api/places/${place.placeId}`, JSON.stringify({ enabled: on })), on ? `Putting ${place.name} online` : `Taking ${place.name} offline`, on ? `${place.name} is online` : `${place.name} is offline`);
    },
  });
}

// "5 players on 2 servers", "Empty"
function liveLine(place) {
  const servers = (place.servers || []).filter((server) => server.state === 'running').length;
  if (!servers) return '';
  const players = playersIn(place);
  if (!players) return servers > 1 ? `${servers} servers, empty` : 'Empty';
  return `${plural(players, 'player')}${servers > 1 ? ` on ${servers} servers` : ''}`;
}

// --- the library ------------------------------------------------------------------------------

const games = {
  look: stored('manageGames') === 'list' ? 'list' : 'pictures',
  text: '',
  state: 'all',
  sort: 'busy',
  selected: new Set(),
  order: [],      // place IDs as sorted when the view opened, so a switched game stays put
};

function gameMatches(place) {
  const text = games.text.trim().toLowerCase();
  if (text && !place.name.toLowerCase().includes(text) && !place.placeId.includes(text)
    && !(place.creator && place.creator.name.toLowerCase().includes(text))) return false;
  if (games.state === 'online') return place.enabled;
  if (games.state === 'offline') return !place.enabled;
  if (games.state === 'private') return (gameOf(place) || place).access === 'private';
  if (games.state === 'playing') return playersIn(place) > 0;
  if (games.state === 'problems') return troubleOf(place).length > 0;
  return true;
}

function sortGames() {
  const by = {
    busy: (a, b) => (b.enabled - a.enabled) || (playersIn(b) - playersIn(a)) || a.name.localeCompare(b.name),
    name: (a, b) => a.name.localeCompare(b.name),
    changed: (a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')),
    id: (a, b) => Number(a.placeId) - Number(b.placeId),
  }[games.sort] || (() => 0);
  games.order = data.places.slice().sort(by).map((place) => place.placeId);
}

const gameTick = (place) => h('input', {
  type: 'checkbox', checked: games.selected.has(place.placeId), 'aria-label': `Select ${place.name}`,
  onclick: (event) => event.stopPropagation(),
  onchange: (event) => { if (event.target.checked) games.selected.add(place.placeId); else games.selected.delete(place.placeId); renderGames(); },
});
// What is wrong, without what the state says already.
const saidOf = (place, state) => troubleOf(place).filter((text) => text !== 'server error' || state.kind !== 'error');
const gameTags = (place) => [
  place.avatarType !== 'R6' && h('span', { class: 'tag', text: place.avatarType === 'choice' ? 'R6 or R15' : 'R15' }),
  !place.parentId && place.access === 'private' && h('span', { class: 'tag', text: 'Private' }), !place.parentId && place.price > 0 && h('span', { class: 'tag', text: `R$ ${place.price.toLocaleString('en-US')}` })];

// The picture, who plays, its state and the switch.
function gameTile(place) {
  const state = gameState(place);
  const parent = gameOf(place);
  const said = saidOf(place, state);
  const players = playersIn(place);
  const at = `#games/${place.placeId}`;
  return h('article', { class: `tile ${state.kind}${games.selected.has(place.placeId) ? ' picked' : ''}`, dataset: { id: place.placeId } },
    h('a', { class: 'tile-pic', href: at, tabIndex: -1, 'aria-hidden': 'true' }, thumb(place, true), players ? h('span', { class: 'tile-players', text: `${players} playing` }) : null),
    h('label', { class: 'tile-tick' }, gameTick(place)),
    h('div', { class: 'tile-text' }, h('a', { class: 'tile-name', href: at, text: place.name, title: place.name }),
      h('div', { class: 'tile-sub', text: parent ? `In ${parent.name}` : place.creator ? `By ${place.creator.name}` : `Place ${place.placeId}` }),
      gameTags(place).some(Boolean) ? h('div', { class: 'tile-tags' }, gameTags(place)) : null),
    h('div', { class: 'tile-foot' }, h('span', { class: `state ${said.length ? 'error' : state.kind}`, text: said.length ? capital(said.join(', ')) : state.text, title: said.length ? null : state.title || null }), onlineSwitch(place)));
}

function gameRow(place) {
  const state = gameState(place);
  const parent = gameOf(place);
  const open = () => { location.hash = `games/${place.placeId}`; };
  const live = (place.servers || []).filter((server) => server.state === 'running').length;
  const report = reportOf(place.placeId);
  const said = saidOf(place, state);
  return h('tr', {
    class: `clickable ${place.enabled ? '' : 'off'} ${games.selected.has(place.placeId) ? 'picked' : ''}`,
    dataset: { id: place.placeId },
    tabIndex: 0,
    onclick: open,
  },
  h('td', { class: 'pick' }, gameTick(place)),
  h('td', {}, h('div', { class: 'game-cell' }, thumb(place),
    h('div', { class: 'game-text' },
      h('div', { class: 'game-name' }, h('span', { text: place.name }), gameTags(place)),
      h('div', { class: 'sub' }, h('span', { text: `Place ${place.placeId}` }), parent && h('span', { text: `in ${parent.name}` }))))),
  h('td', {}, h('span', { class: `state ${state.kind}`, text: state.text, title: state.title || null }),
    live > 1 && h('div', { class: 'state-sub', text: `${live} servers` }),
    playersIn(place) > 0 && h('div', { class: 'state-sub only-sm', text: `${playersIn(place)} playing` }),
    !place.enabled && place.offByAdmin && h('div', { class: 'state-sub', text: 'By an admin' }),
    said.length > 0 && h('div', { class: 'state-sub bad', text: said.join(', '), title: report && report.convertedAt ? `Converted ${whenIn(report.convertedAt)}` : null })),
  h('td', { class: 'num hide-sm' }, playersIn(place) || h('span', { class: 'muted', text: '0' })),
  h('td', { class: 'hide-sm' }, !place.creator ? h('span', { class: 'muted', text: 'Unknown' }) : accountByName(place.creator.name) ? h('span', { onclick: (event) => event.stopPropagation() }, link(place.creator.name, playerHash(place.creator.name), 'plain')) : place.creator.name),
  h('td', { class: 'hide-sm sub nowrap', text: ago(place.updatedAt), title: when(place.updatedAt) }),
  h('td', { class: 'right' }, onlineSwitch(place)));
}

function renderGames() {
  if (data.places.some((place) => !games.order.includes(place.placeId))) sortGames();
  const rank = (place) => games.order.indexOf(place.placeId);
  const shown = data.places.filter(gameMatches).sort((a, b) => rank(a) - rank(b));
  for (const id of [...games.selected]) if (!placeById(id)) games.selected.delete(id);

  // Filter counts
  for (const button of document.querySelectorAll('#games-state button')) {
    button.classList.toggle('active', button.dataset.filter === games.state);
    const saved = games.state;
    games.state = button.dataset.filter;
    const count = data.places.filter(gameMatches).length;
    games.state = saved;
    badge(button, button.dataset.filter === 'all' ? '' : count || '');
  }

  const pictures = games.look === 'pictures';
  for (const button of document.querySelectorAll('#games-look button')) {
    button.classList.toggle('active', button.dataset.look === games.look);
    button.setAttribute('aria-pressed', String(button.dataset.look === games.look));
  }
  $('games-list').hidden = pictures || !shown.length;
  $('games-tiles').hidden = !pictures || !shown.length;
  const box = $(pictures ? 'games-tiles' : 'games-rows');
  const wanted = shown.map((place) => {
    const signature = JSON.stringify([place, data.runner.running, games.selected.has(place.placeId), reportOf(place.placeId), gameOf(place) && gameOf(place).name, data.accounts.length]);
    const old = box.querySelector(`[data-id="${place.placeId}"]`);
    if (old && (old.dataset.sig === signature || (old.contains(document.activeElement) && document.activeElement.type !== 'checkbox'))) return old;
    const item = pictures ? gameTile(place) : gameRow(place);
    item.dataset.sig = signature;
    return item;
  });
  // The box that had the focus may be a new one now.
  const focus = document.activeElement instanceof HTMLInputElement && box.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
  box.replaceChildren(...wanted);
  const same = focus && [...box.querySelectorAll('input')].find((input) => input.getAttribute('aria-label') === focus);
  if (same) same.focus();
  $('games-none').hidden = shown.length > 0;
  paint($('games-none'), String(data.places.length > 0), () => (data.places.length ? 'No game matches.' : h('div', { class: 'empty-start' }, h('div', { text: 'No games yet.' }), btn('Upload one', 'primary', () => openUpload()))));
  const all = $('games-all');
  const shownIds = shown.map((place) => place.placeId);
  all.checked = shownIds.length > 0 && shownIds.every((id) => games.selected.has(id));
  all.indeterminate = !all.checked && shownIds.some((id) => games.selected.has(id));

  const live = data.places.reduce((sum, place) => sum + (place.servers || []).filter((server) => server.state === 'running').length, 0);
  const players = data.places.reduce((sum, place) => sum + playersIn(place), 0);
  $('games-sub').textContent = data.placesError || (data.places.length
    ? `${plural(live, 'server')} running, ${plural(players, 'player')}`
    : '');
  const banner = $('runner-banner');
  banner.replaceChildren();
  if (!data.runner.running) banner.append("The always-on server isn't running, so games can't start. Start it on the server PC.");
  for (const problem of data.runner.problems || []) banner.append(h('div', { text: problem }));
  banner.hidden = data.runner.running && !(data.runner.problems || []).length;
  renderBulk();
}

// --- changing several games at once -----------------------------------------------------------

function renderBulk() {
  const picked = [...games.selected].map(placeById).filter(Boolean);
  const bar = $('games-bulk');
  bar.hidden = picked.length === 0;
  if (!picked.length) return;
  const signature = JSON.stringify(picked.map((place) => place.placeId));
  // The games as they are when a button is clicked (the bar outlives polling).
  const now = () => [...games.selected].map(placeById).filter(Boolean);
  paint(bar, signature, () => [
    h('b', { text: `${picked.length} selected` }),
    btn('Online', 'small', () => bulkEnable(now(), true)),
    btn('Offline', 'small', () => bulkEnable(now(), false)),
    btn('Restart', 'small', () => bulkRestart(now())),
    btn('Convert again', 'small', () => bulkReconvert(now())),
    h('span', { class: 'grow' }),
    btn('All', 'small quiet', () => { for (const place of data.places.filter(gameMatches)) games.selected.add(place.placeId); renderGames(); }),
    btn('Clear', 'small quiet', () => { games.selected.clear(); renderGames(); }),
  ]);
}

async function bulkEnable(picked, on) {
  const todo = picked.filter((place) => place.enabled !== on && !gameOf(place));
  if (!todo.length) { toast(on ? 'They are all online.' : 'They are all offline.'); return; }
  const players = todo.reduce((sum, place) => sum + playersIn(place), 0);
  if (!on && players && !await ask(`Take ${plural(todo.length, 'game')} offline?`, `${players === 1 ? '1 player is' : `${players} players are`} saved and sent back to the launcher.`, 'Take offline', true)) return;
  actEach(todo, (place) => change('POST', `/api/places/${place.placeId}`, JSON.stringify({ enabled: on })),
    (i, n) => `${on ? 'Putting online' : 'Taking offline'} ${i} of ${n}`, (n) => `${plural(n, 'game')} ${on ? 'online' : 'offline'}`);
}

async function bulkRestart(picked) {
  const todo = picked.filter((place) => (place.servers || []).length);
  if (!todo.length) { toast('None of them has a server running.'); return; }
  if (!await ask(`Restart ${plural(todo.length, 'game')}?`, 'Players are saved first.', 'Restart')) return;
  actEach(todo, (place) => change('POST', `/api/places/${place.placeId}/restart`, '{}'), (i, n) => `Restarting ${i} of ${n}`, (n) => `${plural(n, 'game')} restarting`);
}

async function bulkReconvert(picked) {
  if (!await ask(`Convert ${plural(picked.length, 'game')} again?`, 'Each gets a new version from its stored file. Running servers restart, and old files are kept.', 'Convert')) return;
  actEach(picked, (place) => change('POST', `/api/places/${place.placeId}/reconvert`, '{}'), (i, n) => `Converting ${i} of ${n}`, (n) => `${plural(n, 'game')} converted`);
}

// --- upload a game ---------------------------------------------------------------------------

let uploadedId = null;
// parentId: add a subplace to that game (the game page's Places card).
function openUpload(parentId) {
  $('upload-form').reset();
  const pickParent = $('upload-parent');
  pickParent.replaceChildren(h('option', { value: '', text: 'A new game' }),
    ...data.places.filter((place) => !place.parentId).sort((a, b) => a.name.localeCompare(b.name))
      .map((place) => h('option', { value: place.placeId, text: `Subplace of ${place.name}` })));
  pickParent.value = typeof parentId === 'string' && placeById(parentId) ? parentId : '';
  pickParent.dispatchEvent(new Event('change'));
  $('upload-enabled').checked = true;
  $('upload-importer').checked = true;
  $('upload-file-name').textContent = 'Choose a .rbxl or .rbxlx file, or drop it here';
  $('upload-fields').hidden = false;
  $('upload-done').hidden = true;
  $('upload-button').hidden = false;
  $('upload-open-game').hidden = true;
  $('upload-cancel').textContent = 'Cancel';
  $('upload-status').textContent = '';
  $('upload-status').className = 'modal-status';
  $('upload').showModal();
}
function closeUpload() { if (!$('upload-button').disabled) $('upload').close(); }

views.games = {
  title: 'Games',
  show(args, changed) {
    if (changed) sortGames();
    renderGames();
  },
  render(what) { if (['places', 'overview'].includes(what)) renderGames(); },
};

document.addEventListener('DOMContentLoaded', () => {
  $('games-filter').addEventListener('input', () => { games.text = $('games-filter').value; renderGames(); });
  for (const button of document.querySelectorAll('#games-state button')) {
    button.addEventListener('click', () => { games.state = button.dataset.filter; renderGames(); });
  }
  for (const button of document.querySelectorAll('#games-look button')) {
    button.addEventListener('click', () => { games.look = button.dataset.look; store('manageGames', games.look); renderGames(); });
  }
  $('games-sort').addEventListener('change', () => { games.sort = $('games-sort').value; sortGames(); renderGames(); });
  $('games-all').addEventListener('change', () => {
    const shown = data.places.filter(gameMatches).map((place) => place.placeId);
    for (const id of shown) { if ($('games-all').checked) games.selected.add(id); else games.selected.delete(id); }
    renderGames();
  });

  $('upload-open').addEventListener('click', () => openUpload());
  // A subplace is online with its game.
  $('upload-parent').addEventListener('change', () => {
    const sub = Boolean($('upload-parent').value);
    $('upload-enabled-row').hidden = sub;
    $('upload-parent-hint').hidden = !sub;
    $('upload-title').textContent = sub ? 'Add a subplace' : 'Upload a game';
  });
  $('upload-close').addEventListener('click', closeUpload);
  $('upload-cancel').addEventListener('click', closeUpload);
  $('upload').addEventListener('cancel', (event) => { if ($('upload-button').disabled) event.preventDefault(); });
  $('upload-open-game').addEventListener('click', () => { $('upload').close(); if (uploadedId) location.hash = `games/${uploadedId}`; });

  // A place file dropped anywhere on the Games view opens Upload with it.
  const gamesView = document.querySelector('section[data-view="games"]');
  gamesView.addEventListener('dragover', (event) => {
    if (!hasFiles(event) || $('upload').open) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    gamesView.classList.add('dropping');
  });
  gamesView.addEventListener('dragleave', (event) => {
    if (!gamesView.contains(event.relatedTarget)) gamesView.classList.remove('dropping');
  });
  gamesView.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    gamesView.classList.remove('dropping');
    const file = event.dataTransfer.files[0];
    if (!file || !/\.rbx[lm]x?$/i.test(file.name)) { toast(`${file ? file.name : 'That'} isn't a place file. Use a .rbxl or .rbxlx.`, 'error'); return; }
    openUpload();
    $('upload-file').files = event.dataTransfer.files;
    $('upload-file').dispatchEvent(new Event('change'));
    $('upload-name').focus();
  });

  $('upload-file').addEventListener('change', () => {
    const file = $('upload-file').files[0];
    $('upload-file-name').textContent = file ? `${file.name} (${size(file.size)})` : 'Choose a .rbxl or .rbxlx file, or drop it here';
    if (file && !$('upload-name').value) $('upload-name').value = file.name.replace(/\.rbx[lm]x?$/i, '').slice(0, 60);
  });
  const drop = $('upload-drop');
  drop.addEventListener('dragover', () => drop.classList.add('over'));
  for (const type of ['dragleave', 'drop']) drop.addEventListener(type, () => drop.classList.remove('over'));

  $('upload-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const file = $('upload-file').files[0];
    const status = $('upload-status');
    const from = $('upload-from').value.trim();
    if (!file) return;
    if (from && !/^\d{1,15}$/.test(from)) {
      status.textContent = 'The Roblox place ID is a number.';
      status.className = 'modal-status error';
      return;
    }
    const query = new URLSearchParams({ name: $('upload-name').value.trim(), description: $('upload-description').value.trim(), enabled: $('upload-enabled').checked ? '1' : '0' });
    if ($('upload-importer').checked) query.set('importer', '1');
    if (from) query.set('fromPlace', from);
    if ($('upload-parent').value) query.set('parentId', $('upload-parent').value);
    $('upload-button').disabled = true;
    $('upload-cancel').disabled = true;
    $('upload-progress').hidden = false;
    status.className = 'modal-status';
    status.textContent = 'Uploading';
    busy = true;
    try {
      const result = await uploadFile(`/api/places?${query}`, file, (percent) => {
        $('upload-progress').value = percent;
        status.textContent = percent < 100 ? `Uploading ${percent}%` : 'Converting';
      });
      uploadedId = result.place.placeId;
      $('upload-fields').hidden = true;
      $('upload-done').hidden = false;
      $('upload-done-line').textContent = `${result.place.name} is place ${result.place.placeId}.`;
      $('upload-notes').textContent = (result.notes || []).join('\n');
      $('upload-notes-box').hidden = !(result.notes || []).length;
      $('upload-button').hidden = true;
      $('upload-open-game').hidden = false;
      $('upload-cancel').textContent = 'Close';
      status.textContent = '';
    } catch (error) {
      status.textContent = error.message;
      status.className = 'modal-status error';
    } finally {
      busy = false;
      $('upload-button').disabled = false;
      $('upload-cancel').disabled = false;
      $('upload-progress').hidden = true;
      $('upload-progress').value = 0;
      loadPlaces();
    }
  });
});
