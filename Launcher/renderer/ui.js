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

  // Our own icons on a 24 x 24 grid. s: lines, f: filled shapes, turn: upside down.
  const ICONS = {
    search: { s: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.3 15.3l5.2 5.2' },
    menu: { s: 'M3.5 6.5h17M3.5 12h17M3.5 17.5h17' },
    up: { s: 'M3.5 10.5h4V20h-4zM7.5 11l3.4-7.2c1.6 0 2.5 1.1 2.3 2.6l-.5 3.1h5.6c1.2 0 2 1.1 1.8 2.2l-1.3 6.6c-.2 1-1 1.7-2 1.7H7.5' },
    thumb: { f: 'M3 10.5h4V20H3zM8 11l3.2-7.4c1.7 0 2.7 1.2 2.4 2.8l-.5 2.9h5.3c1.3 0 2.2 1.2 1.9 2.4l-1.3 6.6c-.2 1-1.1 1.7-2.1 1.7H8z' },
    down: { s: 'M3.5 10.5h4V20h-4zM7.5 11l3.4-7.2c1.6 0 2.5 1.1 2.3 2.6l-.5 3.1h5.6c1.2 0 2 1.1 1.8 2.2l-1.3 6.6c-.2 1-1 1.7-2 1.7H7.5', turn: true },
    play: { f: 'M7 4.2v15.6L20 12z' },
    prev: { s: 'M15 5l-7 7 7 7' },
    next: { s: 'M9 5l7 7-7 7' },
    caret: { s: 'M6 9.5l6 6 6-6' },
    first: { s: 'M18 5l-7 7 7 7M6.5 5v14' },
    last: { s: 'M6 5l7 7-7 7M17.5 5v14' },
    home: { s: 'M3.5 11.5L12 4l8.5 7.5M6 10v10h4.5v-5.5h3V20H18V10' },
    person: { s: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.5 20c0-3.7 3.2-5.5 7.5-5.5s7.5 1.8 7.5 5.5z' },
    mail: { s: 'M3.5 6h17v12.5h-17zM3.5 7l8.5 6.5L20.5 7' },
    people: { s: 'M9 5.5a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4zM3 19c0-3 2.5-4.6 6-4.6s6 1.6 6 4.6zM15 5.7a3 3 0 1 1 1 5.9M17.5 14.6c2.2.5 3.5 2 3.5 4.4h-3' },
    chat: { s: 'M3.5 5h17v11.5H11L7 20v-3.5H3.5z', f: 'M7.3 9.7h2v2h-2zM11 9.7h2v2h-2zM14.7 9.7h2v2h-2z' },
    avatar: { s: 'M9 4L4 7l1.8 4L8 10v10h8V10l2.2 1L20 7l-5-3c-.4 1.4-1.5 2.2-3 2.2S9.4 5.4 9 4z' },
    bag: { s: 'M5 9.5C5 6 7.5 4.5 12 4.5S19 6 19 9.5V20H5zM9 4.8V3h6v1.8M8.5 13.5h7V20M8.5 13.5V20M5 11h14' },
    trade: { s: 'M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4' },
    groups: { s: 'M12 5.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6.5 19.5c0-3 2.2-4.7 5.5-4.7s5.5 1.7 5.5 4.7zM5.7 7.5a2 2 0 1 0-.2 4M2.5 16.5c0-1.7.8-2.9 2.6-3.2M18.3 7.5a2 2 0 1 1 .2 4M21.5 16.5c0-1.7-.8-2.9-2.6-3.2' },
    forum: { s: 'M3.5 4h12.5v8.5H9L6 15.5v-3H3.5zM19 8.5h1.5V17H18v3l-3-3H9.5' },
    coins: { s: 'M4 7c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 7v5c0 1.7 3.6 3 8 3s8-1.3 8-3V7M4 12v5c0 1.7 3.6 3 8 3s8-1.3 8-3v-5' },
    bell: { s: 'M6 17v-6.5a6 6 0 0 1 12 0V17l1.5 1.5h-15zM10 21h4M12 4.5V3' },
    cog: { s: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 5.7a6.3 6.3 0 1 0 0 12.6 6.3 6.3 0 0 0 0-12.6zM12 2.8v2.9M12 18.3v2.9M2.8 12h2.9M18.3 12h2.9M5.5 5.5l2 2M16.5 16.5l2 2M5.5 18.5l2-2M16.5 7.5l2-2' },
    star: { s: 'M12 3.5l2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9L6.7 20l1.1-6L3.4 9.8l6-.8z' },
    more: { f: 'M4 10.3h3.4v3.4H4zM10.3 10.3h3.4v3.4h-3.4zM16.6 10.3H20v3.4h-3.4z' },
    close: { s: 'M5.5 5.5l13 13M18.5 5.5l-13 13' },
    check: { s: 'M4.5 12.5l5 5 10-11' },
    warn: { s: 'M12 4l9 16H3zM12 10v5M12 17.3v.4' },
    lock: { s: 'M5.5 10.5h13V20h-13zM8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5M12 14v2.5' },
    shield: { s: 'M12 3.5l7.5 2.7V12c0 4.3-3 7.2-7.5 8.7C7.5 19.2 4.5 16.3 4.5 12V6.2z' },
    grid: { f: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z' },
    slides: { f: 'M6.5 5h11v14h-11zM2.5 7.5h2.5v9H2.5zM19 7.5h2.5v9H19z' },
    pin: { s: 'M9 3.5h6l-1 6 3.5 4h-11l3.5-4zM12 13.5V21' },
    flag: { s: 'M5.5 21V4h12l-2.5 4.5 2.5 4.5h-12' },
    pencil: { s: 'M4.5 19.5l1-4.5L16 4.5l3.5 3.5L9 18.5zM13.5 7l3.5 3.5' },
    game: { s: 'M3.5 7.5h17v9.5h-17zM8 10v4.5M5.8 12.2h4.4', f: 'M14 10h2v2h-2zM16.5 12.5h2v2h-2z' },
    share: { s: 'M17 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM6 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM17 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8.3 10.9l6.4-2.8M8.3 13.1l6.4 2.8' },
    refresh: { s: 'M19.5 12a7.5 7.5 0 1 1-2.3-5.4M17.5 3v4h-4' },
    turnLeft: { s: 'M4.5 12a7.5 7.5 0 1 1 2.3 5.4M6.5 21v-4h4' },
    turnRight: { s: 'M19.5 12a7.5 7.5 0 1 0-2.3 5.4M17.5 21v-4h-4' },
    tools: { s: 'M4.5 4.5l5 1 4 4-4 4-4-4zM12.5 12.5l7 7M14.5 9.5l3-3 3 3-3 3z' },
  };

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
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', `icon${className ? ` ${className}` : ''}`);
    svg.setAttribute('aria-hidden', 'true');
    for (const kind of ['s', 'f']) {
      if (!shape[kind]) continue;
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', shape[kind]);
      if (kind === 'f') path.setAttribute('class', 'solid');
      if (shape.turn) path.setAttribute('transform', 'rotate(180 12 12)');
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

  const number = (value) => Number(value || 0).toLocaleString('en-US');
  const plural = (n, one, many) => `${number(n)} ${n === 1 ? one : many}`;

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
      return { ok: false, data: {}, error: tooOld(error) ? "Your server doesn't have this yet." : message(error) };
    }
  }

  function whenText(iso, long) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const now = new Date();
    const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    if (date.toDateString() === now.toDateString()) return time;
    const day = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
    return long ? `${day}, ${time}` : day;
  }

  function dayText(iso, month = 'short') {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-US', { month, day: 'numeric', year: 'numeric' });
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
    box.setAttribute('aria-label', 'Loading');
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
    add(bar, el('span', null, text), iconButton('close', 'Close', 'feedback-close', () => {}));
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
    const cross = options.locked ? null : iconButton('close', 'Close', 'modal-close', closeDialog);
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
          button(options.yes || 'Yes', options.className || 'btn-green', () => answer(true)),
          button(options.no || 'Cancel', 'btn-secondary', () => answer(false)),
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
          button('Cancel', 'btn-secondary', () => answer(null)),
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
    bar.title = total ? `${share}% liked, ${plural(total, 'vote', 'votes')}` : 'No votes yet';
    bar.setAttribute('aria-label', bar.title);
  }
  const paintBars = () => document.querySelectorAll('.vote-bar[data-place]').forEach(paintBar);

  // line: what stands under the name instead of "12 Playing".
  function gameCard(game, line) {
    const card = a(['game', { game }], 'game-card');
    if (!line) card.dataset.place = game.placeId;
    const name = el('span', 'game-card-name', game.name);
    name.title = game.name;
    return add(card, gameThumb(game), name, game.price && !line ? priceNode(game.price, 'game-card-price') : null, el('span', 'game-card-players', line || `${number(game.playing)} Playing`),
      add(el('span', 'game-card-vote'), icon('thumb'), voteBar(game.placeId), icon('thumb', 'thumb-down')));
  }

  // The list came in again: who's playing now, on the cards already there.
  function paintPlayers(games) {
    for (const card of document.querySelectorAll('.game-card[data-place]')) {
      const game = games.find((entry) => String(entry.placeId) === card.dataset.place);
      if (game) card.querySelector('.game-card-players').textContent = `${number(game.playing)} Playing`;
    }
  }

  const skeletonCards = (n) => add(el('div', 'game-row-track'), ...Array.from({ length: n }, () => add(el('span', 'game-card skeleton'), el('span', 'game-card-thumb'), el('span', 'game-card-name'))));

  // A heading, with a button on the right (See All).
  function sectionHead(title, more, moreText) {
    return add(el('div', 'container-header'), el('h2', null, title), more ? a(more, 'btn btn-primary btn-xs btn-more', moreText || 'See All') : null);
  }

  // Cards that scroll sideways, an arrow at each end.
  function scroller(nodes, className) {
    const track = add(el('div', 'game-row-track'), ...nodes);
    const by = (sign) => () => track.scrollBy({ left: sign * (track.clientWidth - 150), behavior: 'smooth' });
    const prev = iconButton('prev', 'Scroll left', 'scroller prev', by(-1));
    const next = iconButton('next', 'Scroll right', 'scroller next', by(1));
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

  // The menu down the left of a page: a blue line on the chosen one.
  function sideMenu(nav, entries, current, onPick) {
    nav.replaceChildren(...entries.map(([key, label, count]) => {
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
    nav.setAttribute('aria-label', 'Pages');
    const arrow = (name, label, target, off) => {
      const node = iconButton(name, label, '', () => go(target));
      node.disabled = off;
      return node;
    };
    const box = input({ type: 'number', value: page, label: 'Page' });
    box.min = '1';
    box.max = String(pages);
    box.addEventListener('keydown', (event) => { if (event.key === 'Enter') go(Math.min(pages, Math.max(1, parseInt(box.value, 10) || 1))); });
    return add(nav, arrow('first', 'First page', 1, page <= 1), arrow('prev', 'Previous page', page - 1, page <= 1),
      el('span', null, 'Page'), box, el('span', null, `of ${number(pages)}`),
      arrow('next', 'Next page', page + 1, page >= pages), arrow('last', 'Last page', pages, page >= pages));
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
    const opener = iconButton('more', label || 'More', 'more-button');
    return add(el('div', 'more-menu'), opener, popover(opener, (list) => menuRows(list, entries), 'menu-list'));
  }

  // --- people ----------------------------------------------------------------------------------------

  const PRESENCE_TEXT = { studio: 'In Studio', online: 'Online', offline: 'Offline' };
  const BC_NAMES = { BC: 'Builders Club', TBC: 'Turbo Builders Club', OBC: 'Outrageous Builders Club' };

  // presence: game | studio | online | offline. Servers before 1.8.0 only say who is in a game.
  function presenceOf(person) {
    if (!person) return 'offline';
    return person.presence || (person.online || person.gameId ? 'game' : 'offline');
  }

  function presenceWord(person) {
    const presence = presenceOf(person);
    if (presence !== 'game') return PRESENCE_TEXT[presence] || 'Offline';
    const where = person.online && person.online.gameName ? person.online : person;
    return where.gameName ? `${where.gameName}${where.privateServer ? ' (private server)' : ''}` : 'In a game';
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
    img.src = avatarUrl(userId, className === 'huge' || (whole && sharp()) ? 420 : 150, !whole);
    return add(box, img);
  }

  // The picture with the dot that says where they are.
  const personPicture = (person, className, whole) => add(el('span', `picture-wrap p-${presenceOf(person)}`), avatarPicture(person.userId, person.name, className, whole), el('span', 'presence-dot'));

  function bcTag(tier) {
    if (!BC_NAMES[tier]) return null;
    const tag = el('span', `bc-tag bc-${tier.toLowerCase()}`, tier);
    tag.title = BC_NAMES[tier];
    return tag;
  }
  const adminTag = () => el('span', 'admin-tag', 'Admin');

  // --- R$ --------------------------------------------------------------------------------------------

  function rbxBadge(size) {
    const badge = el('span', `rbx-badge${size ? ` ${size}` : ''}`, 'R$');
    badge.setAttribute('aria-hidden', 'true');
    return badge;
  }

  // A price as the site shows one: the R$ mark and a green number.
  function priceNode(price, className) {
    const node = el('span', `item-price${className ? ` ${className}` : ''}`);
    if (price === null || price === undefined) { node.classList.add('off-sale'); node.textContent = 'Off Sale'; return node; }
    if (price === 0) { node.textContent = 'Free'; return node; }
    const said = el('span', null, number(price));
    said.setAttribute('aria-label', `R$ ${number(price)}`);
    return add(node, rbxBadge('small'), said);
  }

  // --- ads -------------------------------------------------------------------------------------------

  // A banner of the server's (Develop, the website sells them). None to show, or
  // an older server: the slot takes no room. The last one shown holds the
  // place while the next is asked for, so the page doesn't jump.
  const AD_SIZES = { leaderboard: [728, 90], skyscraper: [160, 600], rectangle: [300, 250] };
  const lastAds = {};
  function adSlot(size) {
    const slot = el('aside', `spot spot-${{ leaderboard: 'wide', skyscraper: 'tall', rectangle: 'box' }[size]} hidden`);
    slot.setAttribute('aria-label', 'Advertisement');
    const show = (ad) => {
      const frame = a(() => {
        window.launcher.adClicked(ad.id);
        const link = ad.link || {};
        if (link.kind === 'url') window.launcher.openPage(link.url).catch((error) => feedback(message(error)));
        else if (link.kind && link.id) UI.go({ game: 'game', group: 'group', item: 'item' }[link.kind], { id: String(link.id) });
      }, 'spot-link');
      const img = el('img');
      [img.width, img.height] = AD_SIZES[size];
      img.alt = ad.title || 'Advertisement';
      img.addEventListener('error', () => { lastAds[size] = null; slot.classList.add('hidden'); });
      img.src = NET + String(ad.image).replace(/^\//, '');
      slot.replaceChildren(add(frame, img), el('span', 'spot-note', 'Advertisement'));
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

  // The icons the page's own markup asks for: <span data-icon="home">.
  document.querySelectorAll('[data-icon]').forEach((node) => node.prepend(icon(node.dataset.icon)));

  return {
    NET, el, add, a, icon, button, textButton, iconButton, number, plural, short, message, tooOld, ask, whenText, dayText, megabytes, mbText, plainName,
    emptyState, loadingState, feedback, openDialog, closeDialog, dismissDialog, confirmBox, promptBox, dialogOpen: () => dialog,
    field, input, checkLine, select, errorLine,
    coverFor, thumbUrl, gameThumb, votes, voteBar, paintBar, paintBars, paintPlayers, gameCard, gameRow, gameGrid, skeletonCards, sectionHead, scroller,
    pageTabs, sideMenu, pager, popover, closePopover, popoverOpen: () => openPopover, menuRows, moreMenu,
    presenceOf, presenceWord, avatarUrl, newAvatar, avatarPicture, personPicture, bcTag, adminTag, BC_NAMES, rbxBadge, priceNode, adSlot,
    go: () => {}, // core.js
  };
}());
