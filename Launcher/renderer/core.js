'use strict';

// The window's frame, the 2017 website's: the bar on top (back, search,
// notifications, R$, menu), the column of pages on the left, and the page
// between them. Which page shows (go, goBack), signed in or guest, keys and
// controllers. The pages are in the files after this one and register
// themselves with definePage(); app.js starts everything.
//
// Accounts live on the web server (the same ones the website and Roblox
// Studio use); the main process keeps the session (account.js). Guests join
// as "Guest_1234" with the guest look, like 2016's guests.

const api = window.launcher;
const { el, add, a, icon, button, textButton, iconButton, number, plural, short, message, ask, feedback } = UI;
const $ = (id) => document.getElementById(id);

let state = null; // main.js state:get, every 5 s (app.js)
let me = null; // { account: { name, userId, admin }, offline } when signed in
let guest = false;
let screen = 'start'; // start | account | shell
let robux = null; // { balance, earn, history }, null when signed out or on an older server
let lastGames = []; // the server's games, each with its servers (games.js)
let onlinePlayers = []; // everyone in a game (people.js)
let friendData = null; // { friends, incoming, outgoing } (people.js)
let counts = {}; // unread chats and messages, trades waiting

// --- helpers --------------------------------------------------------------------------

// What the server takes for a new name or password.
const NAME_RULE = /^[A-Za-z0-9_]{3,20}$/;
const NAME_HELP = T('Usernames are 3 to 20 letters, digits or underscores.');
const MIN_PASSWORD = 6;

// Pages and tabs that 2017 did not have show (Settings > General, Radon tabs).
// What is hidden by itself has the class radon-only (style.css).
const extras = () => document.documentElement.hasAttribute('data-extras');

function storage(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch (error) { /* storage blocked */ }
  return null;
}

function hostOf(url) {
  try { return new URL(/^https?:\/\//i.test(url) ? url : `http://${url}`).hostname.toLowerCase(); } catch (error) { return ''; }
}

function serverAddress() {
  return (state && state.clientConfig && state.clientConfig.centralUrl) || $('play-server').value.trim() || '';
}

function setStatus(id, text, kind) {
  const node = $(id);
  node.textContent = text || '';
  node.className = `status${kind ? ` ${kind}` : ''}`;
}

// --- pages ----------------------------------------------------------------------------
// Each has its own <main id="page-..."> in index.html.
//   definePage(name, {
//     show(root, params)   draws it; may be async
//     update()             the game list or the people changed (every 15 s)
//     leave()              another page takes over
//     needsAccount         text for guests instead of the page
//     tab, left            the header's tab and the column's entry it belongs to
//   })

const pages = {};
let current = null; // { name, params }
let visit = 0; // goes up with every page shown: answers for an earlier one are dropped
const trail = []; // the places before this one, for Back

function definePage(name, page) {
  pages[name] = page;
}

const pageRoot = (name) => $(`page-${name}`);
const showing = (name) => screen === 'shell' && Boolean(current) && current.name === name;

function go(name, params = {}, options = {}) {
  if (!pages[name]) return Promise.resolve();
  const same = current && current.name === name && JSON.stringify(plainParams(current.params)) === JSON.stringify(plainParams(params));
  if (current && !same && !options.replace) {
    trail.push(Object.assign({}, current, { scroll: $('pages').scrollTop }));
    if (trail.length > 60) trail.shift();
  }
  return open({ name, params }, options);
}
UI.go = go;

// A whole game in the params (from a card) counts as its place ID.
function plainParams(params) {
  const { game, ...rest } = params || {};
  return game ? Object.assign(rest, { id: String(game.placeId) }) : rest;
}

async function open(place, options = {}) {
  if (screen !== 'shell') showScreen('shell');
  const page = pages[place.name];
  if (current && pages[current.name].leave) pages[current.name].leave();
  current = place;
  visit += 1;
  const at = visit;
  UI.closePopover();
  document.querySelectorAll('.container-main').forEach((main) => main.classList.toggle('hidden', main.id !== `page-${place.name}`));
  const main = pageRoot(place.name);
  markPlace();
  $('pages').scrollTop = 0;
  if (page.needsAccount && !me) accountNeeded(main, page.needsAccount);
  else await page.show(main, place.params);
  if (at !== visit) return;
  if (options.scroll) $('pages').scrollTop = options.scroll;
  if (options.focus !== false && navByKeys()) focusPage();
}

// Draws the page again where it is (after signing in or out, a bought item).
function redraw() {
  if (current) open(current, { scroll: $('pages').scrollTop, focus: false });
}

function back() {
  const place = trail.pop();
  if (place) open(place, { scroll: place.scroll });
  $('header-back').disabled = trail.length === 0;
  return Boolean(place);
}

// Changes what the page is about without a step back of its own (a tab, a sort).
function setParams(params) {
  current.params = params;
  markPlace();
}

// The header's tab and the column's entry for the page showing.
function markPlace() {
  const page = pages[current.name];
  const own = me && current.name === 'profile' && String(current.params.id) === String(me.account.userId);
  const left = own ? 'profile' : (page.left === undefined ? current.name : page.left);
  document.querySelectorAll('.header-nav a').forEach((link) => mark(link, link.dataset.page === (page.tab === undefined ? current.name : page.tab)));
  document.querySelectorAll('.left-col [data-page]').forEach((link) => mark(link, link.dataset.page === left && (left !== 'profile' || own)));
  $('header-back').disabled = trail.length === 0;
}
const mark = (link, on) => { if (on) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current'); };

function accountNeeded(root, text) {
  root.replaceChildren(add(el('div', 'section-content need-account'), el('p', null, text),
    add(el('div', 'button-row'), button(T('Sign Up'), 'btn-green', () => openSignIn('signup')), button(T('Log In'), 'btn-secondary', () => openSignIn('signin')))));
}

// --- screens --------------------------------------------------------------------------

function showScreen(name) {
  screen = name;
  $('screen-start').classList.toggle('hidden', name !== 'start');
  $('screen-account').classList.toggle('hidden', name !== 'account');
  $('shell').classList.toggle('hidden', name !== 'shell');
  document.body.classList.toggle('on-account', name === 'account');
}

// --- who you are ------------------------------------------------------------------------

function updateIdentity() {
  renderHeaderAccount();
  renderLeftCol();
  robux = me && robux && robux.userId === me.account.userId ? robux : null;
  showRobux(robux);
  refreshRobux();
  renderAccountSettings(); // settings.js
  loadAccountPrefs(); // general.js
  chatDock.identity(); // chat.js
}

// Unread counts in the column, on the bell, on the chat tab and on a page's own tabs.
function showCounts(next) {
  counts = Object.assign(counts, next);
  if (!me) counts = {};
  const requests = me && friendData ? friendData.incoming.length : 0;
  const bell = (counts.chat || 0) + (counts.messages || 0) + requests;
  const set = (id, n) => {
    const node = $(id);
    if (!node) return;
    node.textContent = n > 99 ? '99+' : String(n || 0);
    node.classList.toggle('hidden', !n);
  };
  set('bell-count', bell);
  set('nav-friends', requests);
  set('nav-messages', counts.messages);
  set('nav-chat', counts.chat);
  set('nav-trade', counts.trades);
}

const LEFT_PAGES = [
  ['home', 'home', T('Home')],
  ['profile', 'person', T('Profile')],
  ['messages', 'mail', T('Messages'), 'nav-messages'],
  ['friends', 'people', T('Friends'), 'nav-friends'],
  ['avatar', 'avatar', T('Avatar')],
  ['inventory', 'bag', T('Inventory')],
  ['trade', 'trade', T('Trade'), 'nav-trade'],
  ['groups', 'groups', T('Groups')],
];
// Pages of the website the launcher has no page for; they open in the browser.
const SITE = 'https://www.rbx2017.com';
const SITE_PAGES = [['forum', T('Forum'), '/forum']];

function renderLeftCol() {
  const col = $('left-col');
  const name = me ? me.account.name : T('Guest');
  const user = add(a(me ? ['profile', { id: String(me.account.userId) }] : () => openSignIn('signin'), 'left-col-user'),
    el('span', 'left-col-name', name));
  const list = el('ul');
  const entry = (link, count) => {
    if (count) {
      const badge = el('span', 'menu-count hidden');
      badge.id = count;
      link.append(badge);
    }
    return list.appendChild(add(el('li'), link));
  };
  for (const [page, picture, label, count] of LEFT_PAGES) {
    const link = add(a(() => go(page, page === 'profile' && me ? { id: String(me.account.userId) } : {})), icon(picture), el('span', null, label));
    link.dataset.page = page;
    entry(link, count).className = `nav-${picture}`;
  }
  for (const [picture, label, path] of SITE_PAGES) entry(add(a(() => openSite(path)), icon(picture), el('span', null, label)));
  col.replaceChildren(user, list);
  if (me && !me.offline) {
    const club = col.appendChild(a(['robux', { tab: 'club' }], 'btn btn-primary left-col-bc', T('Upgrade Now')));
    ask(api.economy('GET', 'membership')).then((got) => { if (got.ok && got.data.tier) club.textContent = T('Builders Club'); });
  }
  if (current) markPlace();
  showCounts({});
}

function openSite(path) {
  api.openPage(SITE + path).catch((error) => feedback(message(error)));
}

// The bar's right side: your name, notifications, R$ and the menu.
function renderHeaderAccount() {
  const box = $('header-account');
  box.replaceChildren();
  if (!me) {
    add(box, button(T('Log In'), 'header-link', () => openSignIn('signin')), button(T('Sign Up'), 'header-link green', () => openSignIn('signup')));
    box.querySelectorAll('.btn').forEach((node) => node.classList.remove('btn'));
  } else {
    const name = a(['profile', { id: String(me.account.userId) }], 'header-name', me.account.name);
    if (me.offline) name.title = T('The server can’t be reached');
    const bell = iconButton('bell', T('Notifications'), 'header-icon');
    bell.id = 'header-bell';
    const bellCount = el('span', 'header-count hidden');
    bellCount.id = 'bell-count';
    bell.append(bellCount);
    const money = add(el('button', 'header-robux hidden'), UI.rbxBadge('white'), el('span'));
    money.type = 'button';
    money.id = 'header-robux';
    add(box, name, add(el('div', 'header-item'), bell, UI.popover(bell, fillNotifications, 'notifications')),
      add(el('div', 'header-item'), money, UI.popover(money, (list) => UI.menuRows(list, [
        [T('Earn ROBUX'), ['robux', { tab: 'robux' }]],
        [T('Transactions'), ['robux', { tab: 'transactions' }]],
        [T('Builders Club'), ['robux', { tab: 'club' }]],
      ]), 'menu-list')));
  }
  const gear = iconButton('cog', T('Menu'), 'header-icon');
  gear.id = 'header-gear';
  add(box, add(el('div', 'header-item'), gear, UI.popover(gear, (list) => UI.menuRows(list, [
    [T('Settings'), ['settings']],
    [T('Open Studio'), () => openStudio()],
    [T('Play a File'), () => playFile(), 'radon-only'],
    [musicVolume() > 0 ? T('Mute Music') : T('Play Music'), () => toggleMusic()],
    me ? [T('Log Out'), () => signOut()] : null,
  ]), 'menu-list')));
}

// Requests answered right here, unread messages and unread chats.
async function fillNotifications(list) {
  const body = add(el('div', 'notifications-body'), UI.loadingState());
  add(list, el('div', 'notifications-head', T('Notifications')), body);
  const [friends, mail, chats] = await Promise.all([ask(api.friends()), ask(api.talk('GET', 'messages?folder=inbox&page=1')), ask(api.talk('GET', 'chat'))]);
  body.replaceChildren();
  const row = (person, text, to, when) => {
    const words = add(a(to, 'notification-text'), el('b', null, person.name), ` ${text}`, when ? el('span', 'notification-when', UI.whenText(when)) : null);
    words.addEventListener('click', () => UI.closePopover());
    const line = add(el('div', 'notification'), UI.avatarPicture(person.userId, person.name), words);
    body.append(line);
    return line;
  };
  for (const person of (friends.data.incoming || []).slice(0, 10)) {
    const buttons = el('div', 'notification-buttons');
    const answer = (verb) => async () => {
      const result = await ask(api.friendAction(verb, { name: person.name }));
      buttons.replaceChildren(el('span', 'text-secondary', result.ok ? (verb === 'accept' ? T('You are friends now.') : T('Ignored.')) : result.error));
      refreshPeople(true);
      chatDock.friendsChanged();
    };
    row(person, T('wants to be your friend.'), ['profile', { id: String(person.userId) }]).append(
      add(buttons, button(T('Accept'), 'btn-primary btn-xs', answer('accept')), button(T('Ignore'), 'btn-secondary btn-xs', answer('decline'))));
  }
  for (const m of (mail.data.messages || []).filter((entry) => !entry.read && !entry.mine).slice(0, 5)) {
    row(m.from, T('sent you a message: {0}', m.subject), ['messages', { read: m.id }], m.at);
  }
  for (const c of (chats.data.conversations || []).filter((entry) => entry.unread && entry.last).slice(0, 5)) {
    row({ userId: c.last.from, name: c.last.name }, T('in chat: {0}', c.last.text), () => chatDock.open(c.id), c.last.at);
  }
  if (!body.firstChild) body.append(el('p', 'notifications-none', friends.ok ? T('Nothing new.') : friends.error));
}

// --- R$ ---------------------------------------------------------------------------------

async function refreshRobux() {
  if (!me || me.offline) { showRobux(null); return; }
  const userId = me.account.userId;
  try {
    const result = await api.robux();
    if (me && me.account.userId === userId) showRobux(result && Number.isFinite(result.balance) ? Object.assign({ userId }, result) : null);
  } catch (error) {
    // Signed out meanwhile, offline, or a server without R$: the count goes.
    if (!robux || UI.tooOld(error)) showRobux(null);
  }
}

function showRobux(next) {
  robux = next;
  const node = $('header-robux');
  if (!node) return;
  node.classList.toggle('hidden', !next);
  if (!next) return;
  node.title = `R$ ${number(next.balance)}`;
  node.setAttribute('aria-label', node.title);
  node.lastChild.textContent = short(next.balance);
}

// After buying something: the new balance, the rest stays.
function setBalance(balance) {
  if (robux && Number.isFinite(balance)) showRobux(Object.assign({}, robux, { balance }));
  else refreshRobux();
}

window.addEventListener('focus', () => { if (screen === 'shell') refreshRobux(); });
UI.every(30000, () => { if (screen === 'shell') refreshRobux(); });

// --- the bar: tabs, search ----------------------------------------------------------------

document.querySelectorAll('.header-nav a').forEach((link) => link.addEventListener('click', () => {
  if (link.dataset.site) openSite(link.dataset.site);
  else go(link.dataset.page);
}));
$('brand').addEventListener('click', () => go('home'));
$('header-back').addEventListener('click', back);

const SEARCH_IN = [
  [T('Games'), (q) => go('games', { q })],
  [T('Catalog'), (q) => go('catalog', { keyword: q })],
  [T('People'), (q) => go('friends', { q: q.replace(/[^A-Za-z0-9_]/g, '').slice(0, 20) })],
  [T('Groups'), (q) => go('groups', { q })],
];
const SEARCH_FIRST = { catalog: 1, item: 1, inventory: 1, friends: 2, profile: 2, groups: 3, group: 3 };
let searchChosen = 0;

function searchOrder() {
  const first = SEARCH_FIRST[current && current.name] || 0;
  return [first, ...SEARCH_IN.keys()].filter((n, i) => i === 0 || n !== first);
}

function drawSearch() {
  const box = $('search-box');
  const menu = $('search-menu');
  const q = box.value.trim();
  const show = Boolean(q) && document.activeElement === box;
  menu.classList.toggle('hidden', !show);
  box.setAttribute('aria-expanded', String(show));
  menu.replaceChildren(...(show ? searchOrder() : []).map((index, i) => {
    const option = add(el('li', i === searchChosen ? 'selected' : null), Lang.fill(T('Search “{0}” in {1}'), el('b', null, q), SEARCH_IN[index][0]));
    option.id = `search-in-${i}`;
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', String(i === searchChosen));
    option.addEventListener('mousedown', (event) => { event.preventDefault(); search(i); });
    return option;
  }));
  if (show) box.setAttribute('aria-activedescendant', `search-in-${searchChosen}`);
  else box.removeAttribute('aria-activedescendant');
}

function search(i) {
  const q = $('search-box').value.trim().slice(0, 50);
  if (!q) return;
  const [, open] = SEARCH_IN[searchOrder()[i]];
  $('search-box').blur();
  open(q);
}
$('search-box').addEventListener('input', () => { searchChosen = 0; drawSearch(); });
$('search-box').addEventListener('focus', drawSearch);
$('search-box').addEventListener('blur', () => $('search-menu').classList.add('hidden'));
$('header-search').addEventListener('submit', (event) => { event.preventDefault(); search(searchChosen); });
$('search-box').addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  event.stopPropagation();
  searchChosen = (searchChosen + (event.key === 'ArrowDown' ? 1 : SEARCH_IN.length - 1)) % SEARCH_IN.length;
  drawSearch();
});

// --- what runs in the background, bottom right ------------------------------------------------
// The game while it is open, a Studio download, a place file being played.

function task(id, text, options = {}) {
  let row = document.querySelector(`.task[data-task="${id}"]`);
  if (!text) { if (row) row.remove(); return; }
  if (!row) {
    row = el('div', 'task');
    row.dataset.task = id;
    row.setAttribute('role', 'status');
    $('tasks').append(row);
  }
  if (row.dataset.text === text && !options.progress) return; // nothing new: keep its button's focus
  row.dataset.text = text;
  row.className = `task${options.bad ? ' bad' : ''}`;
  row.replaceChildren(el('span', 'task-text', text));
  if (options.action) row.append(button(options.action[0], 'btn-secondary btn-xs', options.action[1]));
  if (options.progress !== undefined) {
    const bar = el('progress');
    bar.max = 1;
    if (options.progress !== null) bar.value = options.progress; // null: nothing to count yet
    row.append(bar);
  }
  clearTimeout(row.timer);
  if (options.done) row.timer = setTimeout(() => row.remove(), options.bad ? 12000 : 6000);
  if (options.bad) row.append(iconButton('close', T('Close'), 'task-close', () => row.remove()));
}

// --- keys and controllers -------------------------------------------------------------------
// Arrow keys, Tab, the stick or d-pad move between what can be pressed.

function navByKeys() {
  return document.documentElement.hasAttribute('data-keys');
}
document.addEventListener('mousemove', () => document.documentElement.removeAttribute('data-keys'), { passive: true });
document.addEventListener('mousedown', () => document.documentElement.removeAttribute('data-keys'), true);

function focusables(root) {
  return [...root.querySelectorAll('button, a[tabindex], input, select, textarea, summary')]
    .filter((node) => !node.disabled && node.tabIndex !== -1 && node.offsetParent !== null);
}

function focusEl(node) {
  if (!node) return;
  node.focus({ preventScroll: true });
  node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function focusPage() {
  const root = $('pages').querySelector('.container-main:not(.hidden)');
  if (root && !root.contains(document.activeElement)) focusEl(focusables(root)[0]);
}

// What the arrows and the stick move between on the current screen.
function navPool() {
  const dialog = UI.dialogOpen();
  if (dialog) return focusables(dialog.node);
  if (!$('ban').classList.contains('hidden')) return focusables($('ban'));
  if (loading) return focusables($('loading-screen'));
  if (screen === 'start') return [];
  if (screen === 'account') return [...focusables($('screen-account')), ...focusables($('tasks'))];
  const popover = UI.popoverOpen();
  if (popover) return focusables(popover.list);
  return [...focusables($('header')), ...focusables($('left-col')), ...focusables($('pages')), ...focusables($('tasks')), ...focusables(chatDock.root)];
}

// Spatial navigation: the nearest control in the pressed direction.
function move(dx, dy) {
  document.documentElement.setAttribute('data-keys', '');
  const pool = navPool();
  const from = document.activeElement && pool.includes(document.activeElement) ? document.activeElement : null;
  if (!from) { focusEl(pool.find((node) => $('pages').contains(node)) || pool[0]); return; }
  const box = from.getBoundingClientRect();
  const cx = box.left + box.width / 2;
  const cy = box.top + box.height / 2;
  let best = null;
  let bestScore = Infinity;
  for (const node of pool) {
    if (node === from) continue;
    const b = node.getBoundingClientRect();
    const x = (dx > 0 ? b.left : dx < 0 ? b.right : b.left + b.width / 2) - (dx > 0 ? box.right : dx < 0 ? box.left : cx);
    const y = (dy > 0 ? b.top : dy < 0 ? b.bottom : b.top + b.height / 2) - (dy > 0 ? box.bottom : dy < 0 ? box.top : cy);
    const along = dx ? x * dx : y * dy;
    if (along < -2) continue;
    const across = dx ? Math.abs((b.top + b.height / 2) - cy) : Math.abs((b.left + b.width / 2) - cx);
    const score = Math.max(0, along) + across * 1.6;
    if (score < bestScore) { bestScore = score; best = node; }
  }
  if (best) focusEl(best);
}

// Escape and the controller's B.
function goBack() {
  if (UI.dismissDialog()) return;
  if (!$('ban').classList.contains('hidden')) return;
  if (UI.closePopover()) return;
  if (loading) return;
  if (screen === 'account') { leaveSignIn(); return; }
  if (screen !== 'shell') return;
  if (document.activeElement === $('search-box')) { $('search-box').value = ''; $('search-box').blur(); return; }
  if (!back() && !showing('home')) go('home');
}

// Page Up and Page Down, LB and RB: the pages of the left column, one after another.
function switchPage(step) {
  if (loading || UI.dialogOpen() || screen !== 'shell' || !$('ban').classList.contains('hidden')) return;
  document.documentElement.setAttribute('data-keys', '');
  const names = ['home', 'games', 'catalog', ...LEFT_PAGES.slice(1).map(([page]) => page), 'settings'];
  const at = Math.max(0, names.indexOf(current.name));
  const name = names[(at + step + names.length) % names.length];
  go(name, name === 'profile' && me ? { id: String(me.account.userId) } : {});
}

function press() {
  const node = document.activeElement;
  if (!node || node === document.body || (node.tagName === 'INPUT' && node.type !== 'checkbox' && node.type !== 'radio')) return;
  node.click();
}

document.addEventListener('keydown', (event) => {
  const target = event.target;
  const typing = target && (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) && !/^(checkbox|radio)$/.test(target.type);
  if (event.key === 'Tab') { document.documentElement.setAttribute('data-keys', ''); return; }
  if (event.key === 'Escape') { event.preventDefault(); goBack(); return; }
  if (event.altKey && event.key === 'ArrowLeft') { event.preventDefault(); goBack(); return; }
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.key === 'Enter' && target && target.tagName === 'A') { event.preventDefault(); target.click(); return; }
  // Not in a longer text, where they scroll; a search box has no use for them.
  const paging = !typing || (target.tagName === 'INPUT' && target.type !== 'range' && target.type !== 'number');
  if (event.key === 'PageUp' && paging) { event.preventDefault(); switchPage(-1); return; }
  if (event.key === 'PageDown' && paging) { event.preventDefault(); switchPage(1); return; }
  const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (dirs[event.key]) {
    if (typing && (target.tagName !== 'INPUT' || target.type === 'range' || target.type === 'number' || dirs[event.key][0])) return;
    if (target && target.getAttribute && target.getAttribute('role') === 'radio' && target.closest('[role="radiogroup"]') === null) return;
    event.preventDefault();
    move(...dirs[event.key]);
    return;
  }
  if (!typing && (event.key === 'm' || event.key === 'M')) toggleMusic();
});
// The mouse's own back button.
document.addEventListener('mouseup', (event) => {
  if (event.button !== 3) return;
  event.preventDefault();
  if (screen === 'shell' && !loading && !UI.dialogOpen()) back();
});

// A controller works too (standard layout): stick or d-pad move, A select,
// B back, X settings, Y mutes the music, LB/RB the next page, LT/RT (or the
// right stick) turn the avatar.
const pad = { pressed: {}, nextRepeat: 0, held: false, looking: false };
function pollGamepad(time) {
  const gamepad = [...(navigator.getGamepads ? navigator.getGamepads() : [])].find(Boolean);
  if (gamepad) {
    const down = (i) => Boolean(gamepad.buttons[i] && gamepad.buttons[i].pressed);
    const edge = (i, action) => {
      const now = down(i);
      if (now && !pad.pressed[i]) { document.documentElement.setAttribute('data-keys', ''); action(); }
      pad.pressed[i] = now;
    };
    edge(0, press);
    edge(1, goBack);
    edge(2, () => { if (screen === 'shell' && !loading && !UI.dialogOpen()) go('settings'); });
    edge(3, toggleMusic);
    edge(4, () => switchPage(-1));
    edge(5, () => switchPage(1));
    if (showing('avatar')) {
      const turn = (gamepad.buttons[7] ? gamepad.buttons[7].value : 0) - (gamepad.buttons[6] ? gamepad.buttons[6].value : 0)
        + (Math.abs(gamepad.axes[2] || 0) > 0.25 ? gamepad.axes[2] : 0);
      if (Math.abs(turn) > 0.05) editor.rotate(turn * 0.06);
    }
    const x = (down(15) ? 1 : 0) - (down(14) ? 1 : 0) || (Math.abs(gamepad.axes[0]) > 0.6 ? Math.sign(gamepad.axes[0]) : 0);
    const y = (down(13) ? 1 : 0) - (down(12) ? 1 : 0) || (Math.abs(gamepad.axes[1]) > 0.6 ? Math.sign(gamepad.axes[1]) : 0);
    if ((x || y) && time >= pad.nextRepeat) {
      const active = document.activeElement;
      if (x && !y && active && active.type === 'range') nudgeSlider(active, x);
      else move(y ? 0 : x, y);
      pad.nextRepeat = time + (pad.held ? 150 : 380);
      pad.held = true;
    } else if (!x && !y) {
      pad.held = false;
      pad.nextRepeat = 0;
    }
  }
  // Each frame, for as long as there is one and the page shows.
  pad.looking = Boolean(gamepad) && !UI.covered();
  if (pad.looking) requestAnimationFrame(pollGamepad);
}
function startGamepad() {
  if (pad.looking) return;
  pad.looking = true;
  requestAnimationFrame(pollGamepad);
}
window.addEventListener('gamepadconnected', startGamepad);
