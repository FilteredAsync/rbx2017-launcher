'use strict';

// Server management page (/manage). Its API is in lib/routes.js, lib/studio.js,
// lib/admin.js and lib/manageapi.js. Nothing shows until the server accepts
// the host key or a manage token: the launcher's Manage games button opens
// /manage#token=...
//
// This file holds what every page shares: requests, dialogs, menus, the
// router, the data the pages read and polling. Each page registers itself in
// `views`: dash.js (Overview), trends.js, games.js (the library), game.js
// (one game), converter.js, assets.js, players.js (accounts and one player),
// moderation.js, reports.js, posters.js, system.js (announcements, status and
// updates, logs), signin.js and perf.js. charts.js draws the charts,
// worldmap.js holds the country map, find.js is the top bar's search, icons.js
// the icons and theme.js light and dark.

const $ = (id) => document.getElementById(id);

// What the server said last. Views read it; loaders below fill it.
const data = {
  places: [],                 // /api/places
  runner: { running: false },
  overview: null,             // /api/manage/overview
  missing: [],                // /api/assets/missing
  search: null,               // /api/manage/asset-search
  reports: [],                // /api/reports
  accounts: [],               // /api/studio/accounts
  moderation: null,           // /api/manage/moderation
  serverInfo: null,           // /api/server/status
};

const views = {};             // name -> { title, show(args), render(what), tick(view), dirty(), leave() -> Promise<bool> }
let view = null;
let viewArgs = [];
let shownHash = '';           // the address of the page on screen (a refused leave goes back to it)
let busy = false;             // a change is being sent; polling waits

// --- small helpers ---------------------------------------------------------------------

function h(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}
function svg(tag, attrs, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs || {})) if (value !== undefined && value !== null) node.setAttribute(key, value);
  for (const child of children.flat()) if (child) node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  return node;
}
const btn = (text, className, onclick, extra) => h('button', Object.assign({ type: 'button', class: `btn ${className || ''}`.trim(), text, onclick }, extra || {}));
const plural = (n, word, many) => `${n} ${n === 1 ? word : (many || `${word}s`)}`;
const link = (text, hash, className) => h('a', { href: `#${hash}`, class: className || null, text });
const iconBtn = (name, label, onclick, extra) => h('button', Object.assign({ type: 'button', class: 'icon-btn', 'aria-label': label, title: label, onclick }, extra || {}), icon(name));
const number = (value) => Math.round(Number(value) || 0).toLocaleString('en-US');
const share = (part) => (part > 0 && part < 0.01 ? 'Under 1%' : `${Math.round(part * 100)}%`);
const facePic = (name) => h('span', { class: 'face', 'aria-hidden': 'true', text: String(name || '?').charAt(0).toUpperCase() });
const playerHash = (name, tab) => `players/${encodeURIComponent(name)}${tab ? `/${tab}` : ''}`;

function size(bytes) {
  if (!Number.isFinite(bytes)) return '?';
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
function duration(ms) {
  const minutes = Math.max(0, Math.round(ms / 60000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ${minutes % 60} min` : `${Math.floor(hours / 24)} days`;
}
function when(iso) {
  const time = typeof iso === 'number' ? iso : Date.parse(String(iso || '').replace(' ', 'T'));
  if (!Number.isFinite(time)) return '';
  const date = new Date(time);
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? `Today ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : date.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
// In the middle of a sentence.
const whenIn = (iso) => when(iso).replace(/^Today/, 'today');
// Who gave a warning or a ban: "Automatic" is the filter's own work.
const byWho = (name) => (name === 'Automatic' ? 'automatic' : `by ${name}`);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
// Without the time: "24 Dec" this year, "24 Dec 2025" before.
function day(iso) {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleDateString([], date.getFullYear() === new Date().getFullYear() ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' });
}
function ago(iso) {
  const time = Date.parse(String(iso || '').replace(' ', 'T'));
  if (!Number.isFinite(time)) return '';
  const minutes = Math.round((Date.now() - time) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days < 45 ? `${days} d ago` : when(iso);
}
const placeById = (id) => data.places.find((place) => place.placeId === String(id)) || null;

// Redraws a container only when what it shows changed, so focus, open
// <details> and hover survive polling.
function paint(container, signature, build) {
  if (container.dataset.sig === signature) return false;
  container.dataset.sig = signature;
  container.replaceChildren(...[].concat(build()).filter(Boolean));
  return true;
}

// The number behind a tab's or filter's label ('' hides it).
function badge(element, value, className) {
  let count = element.querySelector('.n');
  if (!count) { count = h('span', { class: 'n' }); element.append(count); }
  count.textContent = value || value === 0 ? String(value) : '';
  if (className) count.classList.toggle(className, Boolean(value));
}

// Copies text, or says how to do it by hand.
async function copyText(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done, 'good');
  } catch (error) {
    toast("Couldn't copy. Select the text and copy it.", 'error');
  }
}

// --- key / token -------------------------------------------------------------------------

function stored(name) { try { return localStorage.getItem(name) || ''; } catch (error) { return ''; } }
function store(name, value) {
  try { if (value) localStorage.setItem(name, value); else localStorage.removeItem(name); } catch (error) { /* private window */ }
}
const storedKey = () => stored('hostKey');
const storedToken = () => stored('manageToken');

// A token from the launcher (#token=...) is kept and taken out of the address.
function takeTokenFromAddress() {
  const match = /(?:^#|&)token=([0-9a-f]{64})/.exec(location.hash);
  if (!match) return false;
  store('manageToken', match[1]);
  history.replaceState(null, '', location.pathname + location.search);
  return true;
}
takeTokenFromAddress();

function authHeaders(extra) {
  const headers = Object.assign({}, extra || {});
  if (storedKey()) headers['X-Host-Key'] = storedKey();
  if (storedToken()) headers['X-Manage-Token'] = storedToken();
  return headers;
}

// GET -> parsed JSON, or throws with the server's message.
async function getJson(url) {
  const response = await fetch(url, { headers: authHeaders(), cache: 'no-store' });
  const result = await response.json().catch(() => ({}));
  if (response.status === 403) unlock();
  if (!response.ok) throw new Error(result.error || `The server answered HTTP ${response.status}.`);
  return result;
}

// Sends a change -> parsed JSON, or throws with the server's message.
async function change(method, url, body, contentType) {
  const response = await fetch(url, { method, headers: authHeaders({ 'Content-Type': contentType || 'application/json' }), body });
  const result = await response.json().catch(() => ({}));
  if (response.status === 403) unlock();
  if (!response.ok) throw new Error(result.error || `The server answered HTTP ${response.status}.`);
  return result;
}

// Uploads a file with progress -> parsed JSON, or throws.
function uploadFile(url, file, progress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', url);
    for (const [name, value] of Object.entries(authHeaders({ 'Content-Type': 'application/octet-stream' }))) request.setRequestHeader(name, value);
    request.upload.onprogress = (event) => { if (progress && event.lengthComputable) progress(Math.round((event.loaded / event.total) * 100)); };
    // Sent: the server works on it now (progress may never have said 100).
    request.upload.onload = () => { if (progress) progress(100); };
    request.onload = () => {
      let result = {};
      try { result = JSON.parse(request.responseText || '{}'); } catch (error) { result = {}; }
      if (request.status === 403) unlock();
      if (request.status >= 200 && request.status < 300) resolve(result);
      else reject(new Error(result.error || `The server answered HTTP ${request.status}.`));
    };
    request.onerror = () => reject(new Error('The upload failed. Is the server still reachable?'));
    request.send(file);
  });
}

// --- toasts and confirmations --------------------------------------------------------------

function toast(text, kind, sticky) {
  const words = h('span', { text });
  const item = h('div', { class: `toast ${kind || ''}`, role: kind === 'error' ? 'alert' : 'status' }, kind === 'good' && icon('check'), kind === 'error' && icon('alert'), words);
  $('toasts').append(item);
  const close = () => { item.classList.add('out'); setTimeout(() => item.remove(), 260); };
  if (kind === 'error') item.addEventListener('click', close);
  if (!sticky) setTimeout(close, kind === 'error' ? 9000 : 3200);
  item.close = close;
  item.say = (next) => { words.textContent = next; };
  return item;
}

function ask(title, body, ok, danger) {
  return new Promise((resolve) => {
    const dialog = $('ask');
    $('ask-title').textContent = title;
    $('ask-body').textContent = body || '';
    $('ask-body').hidden = !body;
    $('ask-ok').textContent = ok || 'OK';
    $('ask-ok').className = `btn ${danger ? 'danger-solid' : 'primary'}`;
    dialog.returnValue = '';
    dialog.onclose = () => resolve(dialog.returnValue === 'ok');
    dialog.showModal();
    $('ask-ok').focus();
  });
}

// A form in a dialog. save() sends it: what it throws is shown and the form
// stays open. -> what save() returned, or null when it was closed.
function openForm({ title, body, ok, danger, size: width, save }) {
  return new Promise((resolve) => {
    const dialog = $('form-dialog');
    const error = h('span', { class: 'form-error', role: 'alert' });
    const submit = h('button', { type: 'submit', class: `btn ${danger ? 'danger-solid' : 'primary'}`, text: ok || 'Save' });
    let result = null;
    let sending = false;
    const form = h('form', { autocomplete: 'off' },
      h('header', { class: 'modal-head' }, h('h2', { text: title }), iconBtn('close', 'Close', () => dialog.close())),
      h('div', { class: 'modal-body' }, body),
      h('footer', { class: 'modal-foot' }, error, h('span', { class: 'grow' }), btn('Cancel', '', () => dialog.close()), submit));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (sending) return;
      sending = true;
      submit.disabled = true;
      error.textContent = '';
      try {
        result = await save();
        dialog.close();
      } catch (problem) {
        error.textContent = problem.message;
      }
      sending = false;
      submit.disabled = false;
    });
    // What was wrong is being put right.
    for (const type of ['input', 'change']) form.addEventListener(type, () => { error.textContent = ''; });
    dialog.className = `modal ${width || ''}`.trim();
    dialog.replaceChildren(form);
    dialog.onclose = () => { dialog.replaceChildren(); resolve(result); };
    dialog.showModal();
    const start = form.querySelector('.modal-body input:not([type=file]):not([type=checkbox]), .modal-body select, .modal-body textarea');
    if (start) start.focus();
  });
}

// A menu under a button. items: { label, icon, run, href, ticked, danger } or null.
let menuOpen = null;
function closeMenu(focus) {
  if (!menuOpen) return;
  const { menu, anchor } = menuOpen;
  menuOpen = null;
  menu.remove();
  anchor.setAttribute('aria-expanded', 'false');
  if (focus) anchor.focus();
}
function openMenu(anchor, items, head) {
  const again = menuOpen && menuOpen.anchor === anchor;
  closeMenu();
  if (again) return;
  const menu = h('div', { class: 'menu', role: 'menu' }, head && h('div', { class: 'menu-head', text: head }),
    items.filter(Boolean).map((item) => h(item.href ? 'a' : 'button', {
      type: item.href ? null : 'button', href: item.href || null, role: 'menuitem', class: item.danger ? 'danger' : null,
      onclick: () => { closeMenu(); if (item.run) item.run(); },
    }, item.icon && icon(item.icon), h('span', { text: item.label }), item.ticked && icon('check', 'tick'))));
  document.body.append(menu);
  const spot = anchor.getBoundingClientRect();
  const below = spot.bottom + 4 + menu.offsetHeight <= window.innerHeight;
  menu.style.top = `${below ? spot.bottom + 4 : Math.max(4, spot.top - 4 - menu.offsetHeight)}px`;
  menu.style.left = `${Math.max(4, Math.min(window.innerWidth - menu.offsetWidth - 8, spot.right - menu.offsetWidth))}px`;
  anchor.setAttribute('aria-expanded', 'true');
  menuOpen = { menu, anchor };
  const choices = [...menu.querySelectorAll('[role=menuitem]')];
  if (choices[0]) choices[0].focus();
  menu.addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      choices[(choices.indexOf(document.activeElement) + step + choices.length) % choices.length].focus();
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    }
  });
}

// Runs a change with a toast, then refreshes.
async function act(work, message, done) {
  if (busy) { toast('Wait for the last change to finish.'); return null; }
  busy = true;
  const note = toast(message, 'busy', true);
  try {
    const result = await work(note);
    note.close();
    toast(done || 'Done', 'good');
    return result;
  } catch (error) {
    note.close();
    toast(error.message, 'error');
    return null;
  } finally {
    busy = false;
    await loadPlaces();
  }
}

// Runs one change per item, one after another -> how many worked.
async function actEach(items, work, message, done) {
  if (busy) { toast('Wait for the last change to finish.'); return 0; }
  if (!items.length) return 0;
  busy = true;
  const note = toast(message(0, items.length), 'busy', true);
  let worked = 0;
  const failed = [];
  try {
    for (let i = 0; i < items.length; i++) {
      note.say(message(i + 1, items.length));
      try { await work(items[i]); worked++; } catch (error) { failed.push(error.message); }
    }
  } finally {
    note.close();
    busy = false;
  }
  if (failed.length) toast(`${failed.length} of ${items.length} failed: ${failed[0]}`, 'error');
  else toast(done(worked), 'good');
  await loadPlaces();
  return worked;
}

// --- loading -----------------------------------------------------------------------------

async function loadPlaces() {
  try {
    const response = await fetch('/api/places', { headers: authHeaders(), cache: 'no-store' });
    const result = await response.json();
    data.places = result.places || [];
    data.runner = result.runner || { running: false };
    data.placesError = null;
  } catch (error) {
    data.placesError = "Can't reach the web server.";
  }
  renderNav();
  redraw('places');
}

async function load(key, url, pick) {
  try {
    data[key] = pick(await getJson(url));
    data[`${key}Error`] = null;
  } catch (error) {
    data[`${key}Error`] = error.message;
  }
  renderNav();
  redraw(key);
}
const loadOverview = () => load('overview', '/api/manage/overview', (result) => result);
const loadMissing = () => load('missing', '/api/assets/missing', (result) => result.assets || []);
const loadSearch = () => load('search', '/api/manage/asset-search', (result) => result);
const loadReports = () => load('reports', '/api/reports', (result) => result.reports || []);
const loadAccounts = () => load('accounts', '/api/studio/accounts', (result) => result.accounts || []);
const loadModeration = () => load('moderation', '/api/manage/moderation', (result) => result);
async function loadServer() {
  try {
    const response = await fetch('/api/server/status', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data.serverInfo = await response.json();
    data.serverInfoError = null;
  } catch (error) {
    data.serverInfoError = `Couldn't read the server's state: ${error.message}`;
  }
  renderNav();
  redraw('serverInfo');
}

// The open view draws again with the new data (it decides what changed).
function redraw(what) {
  const current = views[view];
  if (current && current.render) current.render(what);
}

// --- top bar and sidebar --------------------------------------------------------------------

// Found copies of missing assets that wait for a decision.
const reviewCount = () => (data.search ? Object.values(data.search.assets).reduce((sum, entry) => sum + entry.found.filter((item) => item.status === 'pending').length, 0) : 0);
const openReports = () => data.reports.filter((report) => report.status === 'open');
const openFlags = () => (data.moderation ? data.moderation.counts.flags : 0);
const openAppeals = () => (data.moderation ? data.moderation.counts.appeals : 0);

function serverState() {
  const info = data.serverInfo;
  if (!data.runner.running) return ['bad', 'Not running'];
  if (info && info.staged.some((item) => item.failed)) return ['bad', 'Update failed'];
  if (info && info.staged.some((item) => !item.failed)) return ['warn', 'Update ready'];
  return ['good', 'Running'];
}

function renderNav() {
  const count = (id, value, hot, title) => {
    $(id).textContent = value || '';
    $(id).classList.toggle('hot', Boolean(hot && value));
    $(id).title = title || '';
  };
  const review = reviewCount();
  count('nav-games', data.places.length);
  count('nav-assets', review || data.missing.filter((asset) => !asset.replaced).length, review, review ? `${plural(review, 'copy', 'copies')} to review` : '');
  count('nav-moderation', openFlags() + openAppeals(), true, `${plural(openFlags(), 'flag')}, ${plural(openAppeals(), 'appeal')}`);
  count('nav-reports', openReports().length, true, plural(openReports().length, 'open report'));
  const [kind, text] = serverState();
  $('nav-server').className = `dot ${kind}`;
  $('nav-server').title = text;
  paint($('top-state'), `${kind} ${text}`, () => [h('span', { class: `dot ${kind}` }), h('span', { text })]);
  $('top-state').setAttribute('aria-label', `Server: ${text}`);
}

const narrow = window.matchMedia('(max-width: 1099px)');
function closeSide() {
  document.body.classList.remove('side-open');
  $('side-scrim').hidden = true;
}
function toggleSide() {
  if (narrow.matches) {
    $('side-scrim').hidden = !document.body.classList.toggle('side-open');
  } else {
    store('manageSide', document.body.classList.toggle('side-off') ? 'off' : '');
    window.dispatchEvent(new Event('resize'));
  }
}

function paintThemeButton() {
  $('theme-button').replaceChildren(icon(document.documentElement.dataset.theme === 'dark' ? 'moon' : 'sun'));
}
function themeMenu() {
  const pick = (choice, label, name) => ({ label, icon: name, ticked: themeChoice() === choice, run: () => { setTheme(choice); paintThemeButton(); } });
  openMenu($('theme-button'), [pick('system', 'Same as the system', 'screen'), pick('light', 'Light', 'sun'), pick('dark', 'Dark', 'moon')]);
}

// --- router -----------------------------------------------------------------------------------

// #dashboard, #analytics[/<range>], #games, #games/converter[/<id>], #games/<id>[/<tab>], #assets[/<tab>[/<game>]],
// #players[/<name>[/<tab>]], #moderation[/<tab>], #reports[/game/<id>], #news, #ads, #server, #performance,
// #logs[/<log>], #signin
const ALIASES = { announcements: 'news', accounts: 'players', overview: 'dashboard' };   // older links
const PARENT = { game: 'games', player: 'players' };   // which sidebar link is lit
function pageOf(hash) {
  const [asked, ...args] = hash.replace(/^#/, '').split('/').map((part) => { try { return decodeURIComponent(part); } catch (error) { return part; } });
  const name = ALIASES[asked] || asked;
  if (name === 'games' && args[0] === 'converter') return ['converter', args.slice(1)];
  if (name === 'games' && args[0]) return ['game', args];
  if (name === 'players' && args[0]) return ['player', args];
  return [views[name] ? name : 'dashboard', args];
}

async function route() {
  const [next, args] = pageOf(location.hash);
  const leaving = views[view];
  if (leaving && leaving.leave && !await leaving.leave(next, args)) {
    history.replaceState(null, '', shownHash);
    return;
  }
  const changed = next !== view;
  view = next;
  viewArgs = args;
  shownHash = location.hash || '#dashboard';
  closeSide();
  closeMenu();
  for (const section of document.querySelectorAll('main > section')) section.hidden = section.dataset.view !== view;
  for (const item of document.querySelectorAll('.side a')) {
    const on = item.dataset.nav === (PARENT[view] || view);
    item.classList.toggle('active', on);
    if (on) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  titleTab(views[view].title);
  if (changed) window.scrollTo(0, 0);
  views[view].show(args, changed);
}
function titleTab(text) { document.title = text ? `${text} - rbx2017 Manage` : 'rbx2017 Manage'; }

// --- lock ---------------------------------------------------------------------------------------

let unlocked = false;
let started = false;

function lock(message) {
  unlocked = false;
  document.body.classList.add('locked');
  $('key-state').textContent = message || '';
  if (!message) $('host-key').focus();
}

async function unlock() {
  if (!storedKey() && !storedToken()) return lock('');
  let response;
  try {
    response = await fetch('/api/manage/whoami', { headers: authHeaders(), cache: 'no-store' });
  } catch (error) {
    return lock("Can't reach the web server.");
  }
  if (!response.ok) {
    const hadToken = Boolean(storedToken());
    store('manageToken', '');
    if (storedKey()) return lock("That key wasn't accepted.");
    return lock(hadToken ? 'That link has expired. Open Manage games from the launcher again.' : '');
  }
  const who = await response.json().catch(() => ({}));
  unlocked = true;
  document.body.classList.remove('locked');
  const name = who.via === 'account' ? who.name : 'Host key';
  $('who').dataset.head = who.via === 'account' ? 'Signed in from the launcher' : 'Signed in with the host key';
  $('who').replaceChildren(facePic(name), h('span', { class: 'who-name', text: name }), icon('down', 's'));
  if (started) return loadPlaces();
  started = true;
  await loadPlaces();
  route();
  loadOverview();
  loadServer();
  loadMissing();
  loadSearch();
  loadReports();
  loadAccounts();
  loadModeration();
  setInterval(() => {
    if (busy || !unlocked || document.hidden) return;
    loadPlaces();
    for (const item of Object.values(views)) if (item.tick) item.tick(view);
  }, 5000);
  let turn = 0;
  setInterval(() => {
    if (busy || !unlocked || document.hidden) return;
    turn++;
    loadOverview();
    loadServer();
    loadReports();
    loadMissing();
    loadSearch();
    if (view === 'players' || view === 'player') loadAccounts();
    // A long list, so once a minute is enough for the sidebar's number.
    if (['moderation', 'players', 'player'].includes(view) || turn % 4 === 0) loadModeration();
  }, 15000);
  return undefined;
}

function boot() {
  $('side-host').textContent = location.host;
  $('lock-host').textContent = location.host;
  $('host-key').value = storedKey();
  $('key-form').addEventListener('submit', (event) => {
    event.preventDefault();
    store('hostKey', $('host-key').value.trim());
    unlock();
  });
  const signOut = () => {
    store('hostKey', '');
    store('manageToken', '');
    $('host-key').value = '';
    lock('');
  };
  $('who').addEventListener('click', () => openMenu($('who'), [{ label: 'Sign out', run: signOut }], $('who').dataset.head));
  paintThemeButton();
  systemDark.addEventListener('change', paintThemeButton);
  $('theme-button').addEventListener('click', themeMenu);
  document.body.classList.toggle('side-off', stored('manageSide') === 'off');
  $('side-toggle').addEventListener('click', toggleSide);
  $('side-scrim').addEventListener('click', closeSide);
  document.addEventListener('pointerdown', (event) => {
    if (menuOpen && !menuOpen.menu.contains(event.target) && !menuOpen.anchor.contains(event.target)) closeMenu();
  });
  window.addEventListener('scroll', () => closeMenu(), { passive: true });
  // Mouse clicks and Enter open a table row the same way.
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && document.body.classList.contains('side-open')) closeSide();
    const row = event.target instanceof Element && event.target.matches('tr.clickable') ? event.target : null;
    if (row && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); row.click(); }
  });
  window.addEventListener('hashchange', () => {
    if (takeTokenFromAddress()) unlock();
    else if (unlocked) route();
  });
  window.addEventListener('beforeunload', (event) => {
    if (!Object.values(views).some((item) => item.dirty && item.dirty())) return;
    event.preventDefault();
    event.returnValue = '';
  });
  // "/" jumps to the open page's search box, or the top bar's.
  document.addEventListener('keydown', (event) => {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')) return;
    if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return;
    const own = document.querySelector(`main > section[data-view="${view}"] input[type=search]`);
    const box = own && own.offsetParent ? own : $('find-box');
    event.preventDefault();
    box.focus();
    box.select();
  });
  // A file dropped where nothing takes it would open in the tab and lose the page.
  const fileInput = (target) => target instanceof Element && target.matches('input[type=file]');
  document.addEventListener('dragover', (event) => {
    if (!hasFiles(event) || event.defaultPrevented || fileInput(event.target)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'none';
  });
  document.addEventListener('drop', (event) => {
    if (hasFiles(event) && !event.defaultPrevented && !fileInput(event.target)) event.preventDefault();
  });
  unlock();
}
const hasFiles = (event) => Array.from(event.dataTransfer ? event.dataTransfer.types : []).includes('Files');

document.addEventListener('DOMContentLoaded', boot);
