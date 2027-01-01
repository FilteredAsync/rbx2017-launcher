'use strict';

// The window's toolkit: the parts every page is made of, the same ones as the
// website's (site/public/js/site.js), so both look alike. Icons, buttons,
// forms, dialogs, tabs, pagers, menus, game and item cards, people's pictures
// and ad slots. Text goes in through textContent only.
//
// The pages themselves are in the other files; they tell this one where links
// lead through UI.go (core.js sets it).

const UI = (function () {
  // Pictures come from the game server through the main process (account.js).
  const NET = 'launcher-net://server/';

  const ICONS = window.RadonIcons; // icons.js

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  };

  // el() with children: add(el('p'), 'By ', link) -> the p. Empty ones are left out.
  const add = (node, ...children) => {
    for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(child);
    return node;
  };

  // A link to one of the window's pages: go is [view, params] or a function.
  function a(go, className, text) {
    const node = el('a', className, text);
    node.tabIndex = 0;
    node.setAttribute('role', 'link');
    node.addEventListener('click', (event) => {
      event.preventDefault();
      if (typeof go === 'function') go(event);
      else UI.go(go[0], go[1]);
    });
    return node;
  }

  function icon(name, className) {
    const ns = 'http://www.w3.org/2000/svg';
    const shape = ICONS[name];
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 28 28');
    svg.setAttribute('class', `icon${className ? ` ${className}` : ''}`);
    svg.setAttribute('aria-hidden', 'true');
    for (const kind of ['s', 'f']) {
      if (!shape[kind]) continue;
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', shape[kind]);
      if (kind === 'f') path.setAttribute('class', 'solid');
      if (shape.turn) path.setAttribute('transform', 'rotate(180 14 14)');
      svg.append(path);
    }
    return svg;
  }

  function button(label, className, onClick) {
    const node = el('button', `btn ${className || 'btn-secondary'}`, label);
    node.type = 'button';
    if (onClick) node.addEventListener('click', onClick);
    return node;
  }

  // A button that looks like a link.
  function textButton(label, onClick, className) {
    const node = el('button', `link-button${className ? ` ${className}` : ''}`, label);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  }

  function iconButton(name, label, className, onClick) {
    const node = el('button', className);
    node.type = 'button';
    node.setAttribute('aria-label', label);
    node.title = label;
    node.append(icon(name));
    if (onClick) node.addEventListener('click', onClick);
    return node;
  }

  // --- words and numbers ---------------------------------------------------------------------

  const number = (value) => Number(value || 0).toLocaleString(Lang.locale);
  const plural = (n, one, many) => T.count(n, number(n), one, many);

  // 12,345 -> "12K+", as the site counted in 2017.
  function short(value) {
    const n = Number(value) || 0;
    if (n < 10000) return number(n);
    if (n < 1e6) return `${Math.floor(n / 1e3)}K+`;
    if (n < 1e9) return `${Math.floor(n / 1e6)}M+`;
    return `${Math.floor(n / 1e9)}B+`;
  }

  // Electron wraps errors from the main process; only their message is for people.
  const message = (error) => String(error && error.message ? error.message : error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

  // A server from before a feature existed.
  const tooOld = (error) => /unknown launcher request|HTTP 404|No handler registered/i.test(message(error));

  // A request's answer without throwing -> { ok, data } or { ok: false, error }.
  async function ask(promise) {
    try {
      return { ok: true, data: await promise };
    } catch (error) {
      return { ok: false, data: {}, error: tooOld(error) ? T('Your server doesn’t have this yet.') : T.server(message(error)) };
    }
  }

  function whenText(iso, long) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const now = new Date();
    const time = date.toLocaleTimeString(Lang.locale, { hour: 'numeric', minute: '2-digit' });
    if (date.toDateString() === now.toDateString()) return time;
    const day = date.toLocaleDateString(Lang.locale, { month: 'short', day: 'numeric', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
    return long ? `${day}, ${time}` : day;
  }

  function dayText(iso, month = 'short') {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(Lang.locale, { month, day: 'numeric', year: 'numeric' });
  }

  const megabytes = (bytes) => (bytes >= 1073741824 ? `${(bytes / 1073741824).toFixed(1)} GB` : `${Math.max(bytes ? 1 : 0, Math.round(bytes / 1048576))} MB`);
  // "3.4" or "85" (MB): small downloads still show progress.
  const mbText = (bytes) => (bytes < 1e7 ? (bytes / 1e6).toFixed(1) : String(Math.round(bytes / 1e6)));

  // Name without a leading "[UPDATE]"-style tag, for A-Z order and covers.
  const plainName = (name) => String(name || '').replace(/^\s*(?:[[(][^\])]*[\])]\s*)+/, '').replace(/^[^A-Za-z0-9]+/, '') || String(name || '');

  // --- what the page says back ----------------------------------------------------------------

  const emptyState = (text, ...more) => add(el('div', 'empty-state', text), ...more);

  function loadingState() {
    const box = el('div', 'loading-dots');
    box.setAttribute('role', 'status');
    box.setAttribute('aria-label', T('Loading'));
    return add(box, el('i'), el('i'), el('i'));
  }

  // The bar that drops from under the header: green when it worked, red when not.
  let feedbackTimer = null;
  function feedback(text, good, ms) {
    const bar = document.getElementById('feedback');
    clearTimeout(feedbackTimer);
    bar.onclick = () => bar.classList.remove('on'); // it covers the top of the page
    if (!text) { bar.classList.remove('on'); return; }
    bar.textContent = '';
    add(bar, el('span', null, text), iconButton('close', T('Close'), 'feedback-close', () => {}));
    bar.className = `feedback ${good ? 'good' : 'bad'}`;
    void bar.offsetWidth; // so it slides again
    bar.classList.add('on');
    feedbackTimer = setTimeout(() => bar.classList.remove('on'), ms || (good ? 3000 : 6000));
  }

  // --- dialogs (400 px, a title with a cross, buttons in the middle) ----------------------------

  let dialog = null;
  function closeDialog() {
    if (!dialog) return;
    const closing = dialog;
    dialog = null;
    closing.node.remove();
    if (closing.back && closing.back.isConnected) closing.back.focus({ preventScroll: true });
    if (closing.onClose) closing.onClose();
  }

  // openDialog({ title, body, buttons, foot, className, focus, onClose, locked })
  // locked: no cross and Escape does nothing, one of its buttons has to be used.
  function openDialog(options) {
    closeDialog();
    const shade = el('div', 'modal-backdrop');
    const box = el('div', `modal${options.className ? ` ${options.className}` : ''}`);
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'dialog-title');
    const title = el('h2', null, options.title);
    title.id = 'dialog-title';
    const cross = options.locked ? null : iconButton('close', T('Close'), 'modal-close', closeDialog);
    const body = add(el('div', 'modal-body'), options.body);
    add(box, add(el('div', 'modal-head'), title, cross), body);
    if (options.buttons && options.buttons.length) box.append(add(el('div', 'modal-buttons'), ...options.buttons));
    if (options.foot) box.append(options.foot);
    shade.append(box);
    shade.addEventListener('mousedown', (event) => { if (event.target === shade && !options.locked) closeDialog(); });
    const mine = { node: shade, onClose: options.onClose, back: document.activeElement, title, body, locked: Boolean(options.locked) };
    dialog = mine;
    document.body.append(shade);
    const start = options.focus || box.querySelector('.modal-body input:not([type="checkbox"]), .modal-body textarea') || box.querySelector('.modal-buttons .btn') || cross;
    if (start) start.focus();
    mine.close = () => { if (dialog === mine) closeDialog(); };
    mine.open = () => dialog === mine;
    return mine;
  }

  // Escape and the controller's B: closes what can be closed. -> true when a dialog is open.
  function dismissDialog() {
    if (!dialog) return false;
    if (!dialog.locked) closeDialog();
    return true;
  }

  // confirmBox({ title, text | body, yes, no, className, foot }) -> Promise<boolean>
  function confirmBox(options) {
    return new Promise((resolve) => {
      let answered = false;
      const answer = (value) => {
        if (answered) return;
        answered = true;
        resolve(value);
        closeDialog();
      };
      openDialog({
        title: options.title,
        body: options.body || el('p', null, options.text),
        className: options.wide ? 'wide' : '',
        foot: options.foot || null,
        buttons: [
          button(options.yes || T('Yes'), options.className || 'btn-green', () => answer(true)),
          button(options.no || T('Cancel'), 'btn-secondary', () => answer(false)),
        ],
        onClose: () => answer(false),
      });
    });
  }

  // promptBox({ title, label, value, yes, max, type, long, note }) -> Promise<string|null>
  function promptBox(options) {
    return new Promise((resolve) => {
      let answered = false;
      const form = el('form', 'form');
      form.noValidate = true;
      const box = input({ rows: options.long ? 4 : 0, type: options.type || 'text', max: options.max || 100, value: options.value || '', placeholder: options.placeholder, autocomplete: options.type === 'password' ? 'current-password' : 'off' });
      form.append(field(options.label, box, options.note));
      const answer = (value) => {
        if (answered) return;
        answered = true;
        resolve(value);
        closeDialog();
      };
      form.addEventListener('submit', (event) => { event.preventDefault(); answer(box.value); });
      openDialog({
        title: options.title,
        body: form,
        buttons: [
          button(options.yes || 'OK', options.className || 'btn-primary', () => answer(box.value)),
          button(T('Cancel'), 'btn-secondary', () => answer(null)),
        ],
        onClose: () => answer(null),
      });
      box.select();
    });
  }

  // --- forms ------------------------------------------------------------------------------------

  // A form's label over its input -> the label node.
  function field(label, control, note) {
    return add(el('label', 'field'), el('span', 'field-label', label), control, note ? el('span', 'field-note', note) : null);
  }

  function input(options = {}) {
    const node = el(options.rows ? 'textarea' : 'input', options.className);
    if (options.rows) node.rows = options.rows;
    else node.type = options.type || 'text';
    if (options.max) node.maxLength = options.max;
    if (options.value !== undefined && options.value !== null) node.value = options.value;
    if (options.placeholder) node.placeholder = options.placeholder;
    if (options.autocomplete) node.autocomplete = options.autocomplete;
    if (options.label) node.setAttribute('aria-label', options.label);
    node.spellcheck = Boolean(options.rows);
    return node;
  }

  function checkLine(label, checked) {
    const wrap = el('label', 'check-line');
    wrap.box = el('input');
    wrap.box.type = 'checkbox';
    wrap.box.checked = Boolean(checked);
    return add(wrap, wrap.box, label);
  }

  // 2017's switch. save(on) -> a promise; the switch goes back when it fails.
  function toggle(label, on, save) {
    const node = el('button', 'toggle');
    node.type = 'button';
    node.setAttribute('role', 'switch');
    node.setAttribute('aria-label', label);
    node.set = (value) => node.setAttribute('aria-checked', String(Boolean(value)));
    node.set(on);
    node.addEventListener('click', async () => {
      const next = node.getAttribute('aria-checked') !== 'true';
      node.set(next);
      const result = await ask(save(next));
      if (!result.ok) { node.set(!next); feedback(result.error); }
    });
    return node;
  }

  // options: [[value, label]]
  function select(options, value, label, onChange) {
    const node = el('select', 'select-input');
    if (label) node.setAttribute('aria-label', label);
    for (const [key, text] of options) {
      const option = el('option', null, text);
      option.value = key;
      node.append(option);
    }
    node.value = value;
    if (onChange) node.addEventListener('change', () => onChange(node.value));
    return node;
  }

  // An error line under a form: line.say(text, input to go back to).
  function errorLine() {
    const line = el('p', 'form-error hidden');
    line.setAttribute('role', 'alert');
    line.say = (text, box, good) => {
      line.textContent = text || '';
      line.className = `${good ? 'form-good' : 'form-error'}${text ? '' : ' hidden'}`;
      if (text && box) box.focus();
    };
    return line;
  }

  // --- games ------------------------------------------------------------------------------------

  // A game without a picture: its name on a flat color of its own.
  function coverFor(game) {
    let hash = 0;
    for (const ch of String(game.name || game.placeId)) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
    const cover = el('span', 'cover', plainName(game.name));
    cover.style.background = `hsl(${Math.abs(hash) % 360}, 38%, 38%)`;
    return cover;
  }

  // size: how wide it is shown, for a small copy of it.
  const thumbUrl = (game, size) => (game.thumbnail && game.placeId ? `${NET}api/thumbnails/${encodeURIComponent(game.placeId)}?v=${encodeURIComponent(game.thumbnail)}${size ? `&size=${size}` : ''}` : null);
  const sharp = () => window.devicePixelRatio > 1.6;

  // Chromium makes pictures smaller with a soft filter, so one is asked for
  // about as large as it is shown: choose(pixels) once its box has a size.
  const unsized = new WeakMap();
  const sizes = new ResizeObserver((entries) => {
    for (const { target, contentRect } of entries) {
      const choose = unsized.get(target);
      if (!choose || !contentRect.width) continue;
      sizes.unobserve(target);
      unsized.delete(target);
      choose(contentRect.width * window.devicePixelRatio);
    }
  });
  function whenSized(box, choose) {
    unsized.set(box, choose);
    sizes.observe(box);
  }
  // The smallest of the sizes that is not much too small.
  const sizeFrom = (list, pixels) => list.find((size) => size >= pixels * 0.95) || list[list.length - 1];

  // A game's square picture, or its name on a color when it has none.
  function gameThumb(game, className) {
    const thumb = el('span', className || 'game-card-thumb');
    const src = thumbUrl(game, sharp() ? 512 : 256);
    if (!src) return add(thumb, coverFor(game));
    const img = el('img');
    img.alt = '';
    img.decoding = 'async';
    img.addEventListener('error', () => thumb.replaceChildren(coverFor(game)));
    img.src = src;
    return add(thumb, img);
  }

  // Likes and dislikes as a bar; votes: placeId -> { up, down } (games.js fills it).
  const votes = {};
  function voteBar(placeId) {
    const bar = el('span', 'vote-bar empty');
    bar.dataset.place = placeId;
    bar.append(el('span', 'vote-fill'));
    paintBar(bar);
    return bar;
  }
  function paintBar(bar) {
    const v = votes[bar.dataset.place];
    const total = v ? v.up + v.down : 0;
    const share = total ? Math.round((v.up / total) * 100) : 0;
    bar.classList.toggle('empty', total === 0);
    bar.firstChild.style.width = `${share}%`;
    bar.setAttribute('role', 'img');
    bar.title = total ? T('{0}% liked, {1}', share, plural(total, 'vote', 'votes')) : T('No votes yet');
    bar.setAttribute('aria-label', bar.title);
  }
  const paintBars = () => document.querySelectorAll('.vote-bar[data-place]').forEach(paintBar);

  // line: what stands under the name instead of "12 Playing".
  function gameCard(game, line) {
    const card = a(['game', { game }], 'game-card');
    if (!line) card.dataset.place = game.placeId;
    const name = el('span', 'game-card-name', game.name);
    name.title = game.name;
    return add(card, gameThumb(game), name, game.price && !line ? priceNode(game.price, 'game-card-price') : null, el('span', 'game-card-players', line || T('{0} Playing', number(game.playing))),
      add(el('span', 'game-card-vote'), icon('thumb'), voteBar(game.placeId), icon('thumb', 'thumb-down')));
  }

  // The list came in again: who's playing now, on the cards already there.
  function paintPlayers(games) {
    for (const card of document.querySelectorAll('.game-card[data-place]')) {
      const game = games.find((entry) => String(entry.placeId) === card.dataset.place);
      if (game) card.querySelector('.game-card-players').textContent = T('{0} Playing', number(game.playing));
    }
  }

  const skeletonCards = (n) => add(el('div', 'game-row-track'), ...Array.from({ length: n }, () => add(el('span', 'game-card skeleton'), el('span', 'game-card-thumb'), el('span', 'game-card-name'))));

  // A heading, with a button on the right (See All).
  function sectionHead(title, more, moreText) {
    return add(el('div', 'container-header'), el('h2', null, title), more ? a(more, 'btn btn-primary btn-xs btn-more', moreText || T('See All')) : null);
  }

  // Cards that scroll sideways, an arrow at each end.
  function scroller(nodes, className) {
    const track = add(el('div', 'game-row-track'), ...nodes);
    const by = (sign) => () => track.scrollBy({ left: sign * (track.clientWidth - 150), behavior: 'smooth' });
    const prev = iconButton('prev', T('Scroll left'), 'scroller prev', by(-1));
    const next = iconButton('next', T('Scroll right'), 'scroller next', by(1));
    prev.tabIndex = next.tabIndex = -1; // keys and controllers move along the cards instead
    const update = () => {
      prev.disabled = track.scrollLeft <= 2;
      next.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 2;
    };
    track.addEventListener('scroll', update, { passive: true });
    new ResizeObserver(update).observe(track);
    return add(el('div', `game-row${className ? ` ${className}` : ''}`), prev, track, next);
  }

  const gameRow = (title, games, seeAll) => add(el('section', 'section'), sectionHead(title, seeAll), scroller(games.map((game) => gameCard(game))));
  const gameGrid = (games) => add(el('div', 'game-grid'), ...games.map((game) => gameCard(game)));

  // --- tabs, side menus, pages --------------------------------------------------------------------

  // Tabs across a page: entries [key, label, count] -> { bar, panels, select, current }
  function pageTabs(entries, onShow) {
    const bar = el('div', 'rbx-tabs');
    bar.setAttribute('role', 'tablist');
    const panels = {};
    const buttons = {};
    let current = null;
    const select = (key) => {
      current = panels[key] ? key : entries[0][0];
      for (const [name] of entries) {
        panels[name].classList.toggle('hidden', name !== current);
        buttons[name].setAttribute('aria-selected', String(name === current));
      }
      if (onShow) onShow(current, panels[current]);
    };
    for (const [key, label, count] of entries) {
      const tab = el('button', 'rbx-tab');
      tab.type = 'button';
      tab.setAttribute('role', 'tab');
      add(tab, el('span', null, label), count ? el('span', 'count', number(count)) : null);
      tab.addEventListener('click', () => select(key));
      bar.append(tab);
      buttons[key] = tab;
      panels[key] = el('div', 'tab-panel');
      panels[key].setAttribute('role', 'tabpanel');
    }
    return { bar, panels, buttons, select, current: () => current };
  }

  // The menu down the left of a page: a blue line on the chosen one. An entry
  // without a key is a heading.
  function sideMenu(nav, entries, current, onPick) {
    nav.replaceChildren(...entries.map(([key, label, count]) => {
      if (key === null) return el('h3', 'side-heading', label);
      const link = el('button', 'side-tab', label);
      link.type = 'button';
      link.dataset.key = key;
      if (count) link.append(el('span', 'menu-count', count));
      if (key === current) link.setAttribute('aria-current', 'page');
      link.addEventListener('click', () => onPick(key));
      return link;
    }));
  }

  // First, previous, page of pages, next, last. go(page) for each.
  function pager(page, pages, go) {
    const nav = el('nav', 'rbx-pager');
    nav.setAttribute('aria-label', T('Pages'));
    const arrow = (name, label, target, off) => {
      const node = iconButton(name, label, '', () => go(target));
      node.disabled = off;
      return node;
    };
    const box = input({ type: 'number', value: page, label: T('Page') });
    box.min = '1';
    box.max = String(pages);
    box.addEventListener('keydown', (event) => { if (event.key === 'Enter') go(Math.min(pages, Math.max(1, parseInt(box.value, 10) || 1))); });
    return add(nav, arrow('first', T('First page'), 1, page <= 1), arrow('prev', T('Previous page'), page - 1, page <= 1),
      el('span', null, T('Page')), box, el('span', null, T('of {0}', number(pages))),
      arrow('next', T('Next page'), page + 1, page >= pages), arrow('last', T('Last page'), pages, page >= pages));
  }

  // --- menus under buttons --------------------------------------------------------------------------

  let openPopover = null;
  function closePopover() {
    if (!openPopover) return false;
    const { list, opener } = openPopover;
    openPopover = null;
    list.classList.add('hidden');
    opener.setAttribute('aria-expanded', 'false');
    return true;
  }
  document.addEventListener('click', (event) => { if (openPopover && !openPopover.list.contains(event.target)) closePopover(); });

  // fill(box) runs each time it opens.
  function popover(opener, fill, className) {
    const list = el('div', `popover hidden${className ? ` ${className}` : ''}`);
    opener.setAttribute('aria-expanded', 'false');
    opener.setAttribute('aria-haspopup', 'true');
    opener.addEventListener('click', (event) => {
      event.stopPropagation();
      const opening = list.classList.contains('hidden');
      closePopover();
      if (!opening) return;
      list.textContent = '';
      fill(list);
      list.classList.remove('hidden');
      opener.setAttribute('aria-expanded', 'true');
      openPopover = { list, opener };
    });
    list.addEventListener('click', (event) => { if (event.target.closest('a, .menu-list button')) closePopover(); });
    return list;
  }

  // Rows of a menu: [label, onClick | [view, params], className], empty ones left out.
  function menuRows(list, entries) {
    for (const entry of entries.filter(Boolean)) {
      if (Array.isArray(entry[1])) { list.append(a(entry[1], entry[2], entry[0])); continue; }
      const row = el('button', entry[2], entry[0]);
      row.type = 'button';
      row.addEventListener('click', entry[1]);
      list.append(row);
    }
  }

  // A small menu under a "..." button.
  function moreMenu(entries, label) {
    const opener = iconButton('more', label || T('More'), 'more-button');
    return add(el('div', 'more-menu'), opener, popover(opener, (list) => menuRows(list, entries), 'menu-list'));
  }

  // --- people ----------------------------------------------------------------------------------------

  const PRESENCE_TEXT = { studio: T('In Studio'), online: T('Online'), offline: T('Offline') };
  const BC_NAMES = { BC: T('Builders Club'), TBC: T('Turbo Builders Club'), OBC: T('Outrageous Builders Club') };

  // presence: game | studio | online | offline. Servers before 1.8.0 only say who is in a game.
  function presenceOf(person) {
    if (!person) return 'offline';
    return person.presence || (person.online || person.gameId ? 'game' : 'offline');
  }

  function presenceWord(person) {
    const presence = presenceOf(person);
    if (presence !== 'game') return PRESENCE_TEXT[presence] || T('Offline');
    const where = person.online && person.online.gameName ? person.online : person;
    return where.gameName ? where.privateServer ? T('{0} (private server)', where.gameName) : where.gameName : T('In a game');
  }

  // Your own picture changes while the window is open: then it gets a new
  // address (newAvatar), and the ones already showing are asked for again.
  const avatarVersions = {};
  const avatarUrl = (userId, size = 150, head = false) => `${NET}avatar-thumbnail/image?userId=${encodeURIComponent(userId)}&width=${size}&height=${size}${head ? '&head=1' : ''}${avatarVersions[userId] ? `&v=${avatarVersions[userId]}` : ''}`;
  function newAvatar(userId) {
    avatarVersions[userId] = Date.now();
    document.querySelectorAll('img').forEach((img) => {
      const url = String(img.src);
      if (url.startsWith(`${NET}avatar-thumbnail/image?userId=${userId}&`)) img.src = `${url.replace(/&v=\d+$/, '')}&v=${avatarVersions[userId]}`;
    });
  }

  // A round picture: the head, or the whole avatar where 2017 showed that (whole).
  function avatarPicture(userId, name, className, whole = false) {
    const box = add(el('span', `headshot${className ? ` ${className}` : ''}`), el('span', 'avatar-letter', String(name || '?').charAt(0).toUpperCase()));
    if (!(Number(userId) > 0)) return box; // guests
    const img = el('img');
    img.alt = '';
    img.decoding = 'async';
    img.addEventListener('load', () => box.classList.add('has-picture'));
    img.addEventListener('error', () => img.remove());
    whenSized(box, (pixels) => { img.src = avatarUrl(userId, sizeFrom([60, 100, 150, 250, 420], pixels), !whole); });
    return add(box, img);
  }

  // The picture with the dot that says where they are.
  function personPicture(person, className, whole) {
    const where = presenceOf(person);
    return add(el('span', `picture-wrap p-${where}`), avatarPicture(person.userId, person.name, className, whole), add(el('span', 'presence-dot'), ICONS[`in-${where}`] ? icon(`in-${where}`) : null));
  }

  // The hat and its letters: blue, gold, black and orange.

  function bcTag(tier) {
    if (!BC_NAMES[tier]) return null;
    const tag = add(el('span', `bc-tag bc-${tier.toLowerCase()}`), icon(tier.toLowerCase()), el('b', null, tier));
    tag.title = BC_NAMES[tier];
    return tag;
  }
  const adminTag = () => el('span', 'admin-tag', T('Admin'));

  // --- ROBUX -----------------------------------------------------------------------------------------

  // The Robux sign and the badge icons of 2017 are pictures only the server has
  // (lib/art.js there; class has-art on <html>); without them, "R$" in a ring.
  const ART = `${NET}api/launcher/art/`;
  function findArt() {
    const probe = new Image();
    const found = (yes) => {
      document.documentElement.classList.toggle('has-art', yes);
      try { localStorage.setItem('rbx2017.art', yes ? '1' : ''); } catch (error) { /* asked again next time */ }
    };
    probe.onload = () => found(true);
    probe.onerror = () => found(false);
    probe.src = `${ART}robux.svg`;
  }
  try { if (localStorage.getItem('rbx2017.art')) document.documentElement.classList.add('has-art'); } catch (error) { /* no storage */ }
  findArt();

  // One of the badges players earn; a trophy where the server has no picture of it.
  function badgePicture(key) {
    const img = el('img', 'site-badge');
    img.alt = '';
    img.addEventListener('error', () => img.replaceWith(add(el('span', 'site-badge no-picture'), icon('trophy'))));
    img.src = `${ART}badges/${encodeURIComponent(key)}.svg`;
    return img;
  }

  function rbxBadge(size) {
    const badge = el('span', `rbx-badge${size ? ` ${size}` : ''}`, 'R$');
    badge.setAttribute('aria-hidden', 'true');
    return badge;
  }

  // A price as the site shows one: the ROBUX mark and a green number.
  function priceNode(price, className) {
    if (price) return robuxNode(price, className);
    const node = el('span', `item-price${className ? ` ${className}` : ''}`, price === 0 ? T('Free') : T('Off Sale'));
    if (price !== 0) node.classList.add('off-sale');
    return node;
  }

  // An amount of ROBUX (a balance, a value): 0 stays 0.
  function robuxNode(amount, className) {
    const said = el('span', null, number(amount));
    said.setAttribute('aria-label', `${number(amount)} ROBUX`);
    return add(el('span', `item-price${className ? ` ${className}` : ''}`), rbxBadge('small'), said);
  }

  // --- ads -------------------------------------------------------------------------------------------

  // A banner of the server's (Develop, the website sells them). None to show, or
  // an older server: the slot takes no room. The last one shown holds the
  // place while the next is asked for, so the page doesn't jump.
  const AD_SIZES = { leaderboard: [728, 90], skyscraper: [160, 600], rectangle: [300, 250] };
  const lastAds = {};
  function adSlot(size) {
    const slot = el('aside', `spot spot-${{ leaderboard: 'wide', skyscraper: 'tall', rectangle: 'box' }[size]} hidden`);
    slot.setAttribute('aria-label', T('Advertisement'));
    const show = (ad) => {
      const frame = a(() => {
        window.launcher.adClicked(ad.id);
        const link = ad.link || {};
        if (link.kind === 'url') window.launcher.openPage(link.url).catch((error) => feedback(message(error)));
        else if (link.kind && link.id) UI.go({ game: 'game', group: 'group', item: 'item' }[link.kind], { id: String(link.id) });
      }, 'spot-link');
      const img = el('img');
      [img.width, img.height] = AD_SIZES[size];
      img.alt = ad.title || T('Advertisement');
      img.addEventListener('error', () => { lastAds[size] = null; slot.classList.add('hidden'); });
      img.src = NET + String(ad.image).replace(/^\//, '');
      slot.replaceChildren(add(frame, img), el('span', 'spot-note', T('Advertisement')));
      slot.classList.remove('hidden');
    };
    if (lastAds[size]) show(lastAds[size]);
    window.launcher.ad(size).then(({ ad }) => {
      lastAds[size] = ad;
      if (!ad) { slot.classList.add('hidden'); return; }
      show(ad);
      // Counted as shown once half of it has been on screen for a second, or
      // when it is clicked before that.
      let told = false;
      const report = () => {
        if (told) return;
        told = true;
        window.launcher.adSeen(ad.id);
      };
      slot.addEventListener('click', (event) => { if (event.target.closest('.spot-link')) report(); });
      let timer = null;
      const watcher = new IntersectionObserver((entries) => {
        clearTimeout(timer);
        if (!entries[entries.length - 1].isIntersecting) return;
        timer = setTimeout(() => { watcher.disconnect(); report(); }, 1000);
      }, { threshold: 0.5 });
      watcher.observe(slot);
    }, () => {});
    return slot;
  }

  // --- clocks ---
  // A game inside the window covers all of it (games.js): what is due on a
  // clock waits until the game is gone, and is done then.

  const covered = () => document.body.classList.contains('in-game');
  const due = new Set();
  const every = (ms, work) => setInterval(() => { if (covered()) due.add(work); else work(); }, ms);
  function uncovered() {
    const list = [...due];
    due.clear();
    for (const work of list) work();
  }

  // The icons the page's own markup asks for: <span data-icon="home">.
  document.querySelectorAll('[data-icon]').forEach((node) => node.prepend(icon(node.dataset.icon)));

  return {
    NET, el, add, a, icon, button, textButton, iconButton, number, plural, short, message, tooOld, ask, whenText, dayText, megabytes, mbText, plainName,
    emptyState, loadingState, feedback, openDialog, closeDialog, dismissDialog, confirmBox, promptBox, dialogOpen: () => dialog,
    field, input, checkLine, toggle, select, errorLine,
    coverFor, thumbUrl, gameThumb, votes, voteBar, paintBar, paintBars, paintPlayers, gameCard, gameRow, gameGrid, skeletonCards, sectionHead, scroller,
    pageTabs, sideMenu, pager, popover, closePopover, popoverOpen: () => openPopover, menuRows, moreMenu,
    presenceOf, presenceWord, avatarUrl, newAvatar, whenSized, sizeFrom, avatarPicture, personPicture, bcTag, adminTag, BC_NAMES, rbxBadge, badgePicture, priceNode, robuxNode, findArt, adSlot, covered, every, uncovered,
    go: () => {}, // core.js
  };
}());
