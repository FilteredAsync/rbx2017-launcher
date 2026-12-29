// Radon's website: what every page shares. The bar and the left column, signing
// in state, game and item cards, dialogs, ads and starting a game. The pages
// themselves are the other files in js/ (<body data-js="...">, site/shell.mjs);
// they take what they need from window.Rbx and call Rbx.pages({...}).
//
// The data comes from /api (functions/api), the site's edge copy of the game
// server's endpoints. No innerHTML with server data: text goes in through
// textContent only.
(function () {
  'use strict';

  // The launcher's server: rbx2017:// links name it, and launchers take
  // links only for the server they use.
  var GAME_HOST = 'rbx2017.com';
  var DISCORD = 'https://discord.gg/wSc6drqbkJ';

  // Our own icons on a 24 x 24 grid. s: lines, f: filled shapes, turn: upside down.
  var ICONS = {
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
    starred: { f: 'M12 3.5l2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9L6.7 20l1.1-6L3.4 9.8l6-.8z' },
    more: { f: 'M4 10.3h3.4v3.4H4zM10.3 10.3h3.4v3.4h-3.4zM16.6 10.3H20v3.4h-3.4z' },
    close: { s: 'M5.5 5.5l13 13M18.5 5.5l-13 13' },
    check: { s: 'M4.5 12.5l5 5 10-11' },
    lock: { s: 'M5.5 10.5h13V20h-13zM8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5M12 14v2.5' },
    shield: { s: 'M12 3.5l7.5 2.7V12c0 4.3-3 7.2-7.5 8.7C7.5 19.2 4.5 16.3 4.5 12V6.2z' },
    grid: { f: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z' },
    slides: { f: 'M6.5 5h11v14h-11zM2.5 7.5h2.5v9H2.5zM19 7.5h2.5v9H19z' },
    pin: { s: 'M9 3.5h6l-1 6 3.5 4h-11l3.5-4zM12 13.5V21' },
    flag: { s: 'M5.5 21V4h12l-2.5 4.5 2.5 4.5h-12' },
    pencil: { s: 'M4.5 19.5l1-4.5L16 4.5l3.5 3.5L9 18.5zM13.5 7l3.5 3.5' },
    // Where someone is, white in a colored circle on their picture.
    'in-online': { f: 'M12 5.5a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8zM5.5 19c0-3.4 2.7-5.2 6.5-5.2s6.5 1.8 6.5 5.2z' },
    'in-game': { s: 'M7 8h10a3.5 3.5 0 0 1 3.5 3.8l-.4 3.4c-.2 1.7-2.3 2.1-3.3.8L15.6 14H8.4l-1.2 2c-1 1.3-3.1.9-3.3-.8l-.4-3.4A3.5 3.5 0 0 1 7 8zM8.3 9.8v2.6M7 11.1h2.6', f: 'M14.6 10.2h1.8V12h-1.8z' },
    'in-studio': { s: 'M5 19l7.5-7.5M12 7.5a4 4 0 0 1 5-3L14.8 7l2.2 2.2L19.5 7a4 4 0 0 1-6 4.5' },
    game: { s: 'M3.5 7.5h17v9.5h-17zM8 10v4.5M5.8 12.2h4.4', f: 'M14 10h2v2h-2zM16.5 12.5h2v2h-2z' },
  };

  // ---- small helpers ----
  function $(id) { return document.getElementById(id); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  // el() with children: add(el('p'), 'By ', link) -> the p.
  function add(node) {
    for (var i = 1; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined || child === false) continue;
      node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
    }
    return node;
  }

  function a(href, className, text) {
    var node = el('a', className, text);
    node.href = href;
    return node;
  }

  function icon(name, className) {
    var ns = 'http://www.w3.org/2000/svg';
    var shape = ICONS[name];
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'icon' + (className ? ' ' + className : ''));
    svg.setAttribute('aria-hidden', 'true');
    ['s', 'f'].forEach(function (kind) {
      if (!shape[kind]) return;
      var path = document.createElementNS(ns, 'path');
      path.setAttribute('d', shape[kind]);
      if (kind === 'f') path.setAttribute('class', 'solid');
      if (shape.turn) path.setAttribute('transform', 'rotate(180 12 12)');
      svg.appendChild(path);
    });
    return svg;
  }

  function button(label, className, onClick) {
    var node = el('button', 'btn ' + (className || 'btn-secondary'), label);
    node.type = 'button';
    if (onClick) node.addEventListener('click', onClick);
    return node;
  }

  function number(value) { return Number(value || 0).toLocaleString('en-US'); }

  // 12,345 -> "12K+", as the site counted in 2017.
  function short(value) {
    var n = Number(value) || 0;
    if (n < 10000) return number(n);
    if (n < 1000000) return Math.floor(n / 1000) + 'K+';
    if (n < 1000000000) return Math.floor(n / 1000000) + 'M+';
    return Math.floor(n / 1000000000) + 'B+';
  }

  function plural(n, one, many) { return number(n) + ' ' + (n === 1 ? one : many); }
  // What follows "You get 70%, 3 days later". buyer: { minutes, days, within }, as the server's rules say.
  function buyerRule(buyer) {
    if (!buyer || !(buyer.minutes > 0)) return '';
    var time = buyer.minutes % 60 === 0 ? plural(buyer.minutes / 60, 'hour', 'hours') : buyer.minutes + ' minutes';
    return ' Clothes only pay when the buyer has played ' + time + ' on ' + plural(buyer.days, 'day', 'days') + '. New players have ' + buyer.within + ' days for that.';
  }

  function slug(name) {
    return String(name || '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'game';
  }

  function sharp() { return window.devicePixelRatio > 1.6; }
  function gameUrl(game) { return '/games/' + game.placeId + '/' + slug(game.name); }
  function profileUrl(userId) { return '/users/' + userId + '/profile'; }
  function loginUrl() { return '/login?next=' + encodeURIComponent(location.pathname + location.search); }

  // small: for a card, where 256 pixels are plenty.
  function thumbUrl(game, small) {
    if (game.private) return game.picture;
    return game.thumbnail !== null && game.thumbnail !== undefined && game.thumbnail !== '' && game.thumbnail !== false
      ? '/api/thumb/' + game.placeId + '?v=' + encodeURIComponent(game.thumbnail) + (small === true && !sharp() ? '&s=256' : '') : null;
  }

  // Name without a leading "[UPDATE]"-style tag, for A-Z order and covers.
  function plainName(name) {
    return String(name || '').replace(/^\s*(?:[[(][^\])]*[\])]\s*)+/, '').replace(/^[^A-Za-z0-9]+/, '') || String(name || '');
  }

  function coverFor(game) {
    var hash = 0;
    var name = String(game.name || game.placeId);
    for (var i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
    var hue = Math.abs(hash) % 360;
    var cover = el('span', 'cover', plainName(game.name));
    cover.style.background = 'linear-gradient(135deg, hsl(' + hue + ',55%,48%), hsl(' + ((hue + 40) % 360) + ',60%,32%))';
    return cover;
  }

  function whenText(iso, long) {
    var date = new Date(iso);
    if (isNaN(date.getTime())) return '';
    var now = new Date();
    var time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    if (date.toDateString() === now.toDateString()) return time;
    var day = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
    return long ? day + ', ' + time : day;
  }

  function dayText(iso, month) {
    var date = new Date(iso);
    return isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-US', { month: month || 'short', day: 'numeric', year: 'numeric' });
  }

  // ---- asking the site's API ----
  var OFFLINE = "Couldn't reach the site. Check your connection.";

  // Public answers, asked once per page.
  var requests = {};
  function getJson(path) {
    if (!requests[path]) {
      requests[path] = fetch('/api/' + path, { headers: { Accept: 'application/json' } }).then(function (response) {
        return response.json().catch(function () { return null; }).then(function (data) {
          return { ok: response.ok, status: response.status, stale: response.headers.get('X-Stale') === '1', data: data };
        });
      }, function () {
        return { ok: false, status: 0, stale: false, data: null };
      });
    }
    return requests[path];
  }

  // The visitor's own answers -> {ok, status, data}. A banned account's
  // writes say so: the page that explains it takes over.
  function call(method, path, body) {
    var options = { method: method, headers: { Accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' };
    if (method === 'POST') {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body || {});
    }
    return fetch('/api/' + path, options).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (response.status === 403 && data && data.banned) {
          storeMe(null);
          if (document.body.dataset.page !== 'not-approved') location.href = '/not-approved';
        }
        return { ok: response.ok, status: response.status, data: data || {} };
      });
    }, function () { return { ok: false, status: 0, data: { error: OFFLINE } }; });
  }
  function post(path, body) { return call('POST', path, body); }

  // again: not the answer this page has already.
  function loadGames(again) {
    if (again) delete requests.games;
    return getJson('games').then(function (result) {
      var games = result.ok && result.data && Array.isArray(result.data.games) ? result.data.games : null;
      return { games: games, stale: result.stale };
    });
  }

  // Votes for the card bars; the cards draw without them and fill in later.
  var votes = {};
  var votesLoading = null;
  function loadVotes() {
    if (!votesLoading) {
      votesLoading = getJson('votes').then(function (result) {
        if (result.ok && result.data && result.data.votes) {
          Object.keys(result.data.votes).forEach(function (id) { if (!votes[id]) votes[id] = result.data.votes[id]; });
        }
        applyVotes();
        return votes;
      });
    }
    return votesLoading;
  }

  // The list with its votes, or without them when they take too long.
  function gamesWithVotes() {
    return loadGames().then(function (result) {
      return Promise.race([loadVotes(), new Promise(function (resolve) { setTimeout(resolve, 2500); })]).then(function () { return result; });
    });
  }

  function rating(game) {
    var v = votes[game.placeId];
    if (!v) return 0.5;
    return (v.up + 1) / (v.up + v.down + 2);
  }

  function totalVotes(game) {
    var v = votes[game.placeId];
    return v ? v.up + v.down : 0;
  }

  function byName(x, y) { return plainName(x.name).localeCompare(plainName(y.name), 'en', { sensitivity: 'base' }); }

  var SORTS = {
    popular: { title: 'Popular', compare: function (x, y) { return y.playing - x.playing || rating(y) - rating(x) || byName(x, y); } },
    'top-rated': { title: 'Top Rated', compare: function (x, y) { return rating(y) - rating(x) || totalVotes(y) - totalVotes(x) || byName(x, y); } },
    recent: { title: 'Recently Added', compare: function (x, y) { return Number(y.placeId) - Number(x.placeId); } },
    az: { title: 'A to Z', compare: byName },
  };
  function sorted(games, sort) { return games.slice().sort(SORTS[sort].compare); }

  // ---- messages on the page ----
  function emptyState(text) { return el('div', 'empty-state', text); }

  function loadingState() {
    var box = el('div', 'loading-dots');
    box.setAttribute('role', 'status');
    box.setAttribute('aria-label', 'Loading');
    add(box, el('i'), el('i'), el('i'));
    return box;
  }

  // The bar that drops from under the header: green when it worked, red when not.
  var feedbackTimer = null;
  function feedback(text, good) {
    var bar = $('feedback');
    if (!bar) {
      bar = el('div', 'feedback');
      bar.id = 'feedback';
      bar.setAttribute('role', 'status');
      document.body.appendChild(bar);
    }
    clearTimeout(feedbackTimer);
    if (!text) { bar.classList.remove('on'); return; }
    bar.textContent = '';
    var close = el('button', 'feedback-close');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close');
    close.appendChild(icon('close'));
    close.addEventListener('click', function () { bar.classList.remove('on'); });
    add(bar, el('span', null, text), close);
    bar.className = 'feedback ' + (good ? 'good' : 'bad');
    void bar.offsetWidth;
    bar.classList.add('on');
    feedbackTimer = setTimeout(function () { bar.classList.remove('on'); }, good ? 4000 : 8000);
  }

  function offlineAlert(result, container) {
    if (result.games && !result.stale) return;
    var alert = el('div', 'alert', result.games
      ? "The game server isn't answering right now. This list may be out of date."
      : "Can't reach the game server right now. Try again in a few minutes.");
    alert.setAttribute('role', 'status');
    container.insertBefore(alert, container.firstChild);
  }

  // ---- dialogs (400 px, a title with a cross, buttons in the middle) ----
  var dialog = null;
  function closeDialog() {
    if (!dialog) return;
    var closing = dialog;
    dialog = null;
    closing.node.remove();
    document.removeEventListener('keydown', closing.onKey);
    if (closing.back && closing.back.focus) closing.back.focus();
    if (closing.onClose) closing.onClose();
  }

  // openDialog({title, body: node, buttons: [node], onClose}) -> {node, close}
  function openDialog(options) {
    closeDialog();
    var shade = el('div', 'modal-backdrop');
    var box = el('div', 'modal' + (options.className ? ' ' + options.className : ''));
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'dialog-title');
    var head = el('div', 'modal-head');
    var title = el('h2', null, options.title);
    title.id = 'dialog-title';
    var cross = el('button', 'modal-close');
    cross.type = 'button';
    cross.setAttribute('aria-label', 'Close');
    cross.appendChild(icon('close'));
    cross.addEventListener('click', closeDialog);
    add(head, title, cross);
    var body = el('div', 'modal-body');
    if (options.body) body.appendChild(options.body);
    add(box, head, body);
    if (options.buttons && options.buttons.length) {
      var row = el('div', 'modal-buttons');
      options.buttons.forEach(function (node) { row.appendChild(node); });
      box.appendChild(row);
    }
    if (options.foot) box.appendChild(options.foot);
    shade.appendChild(box);
    shade.addEventListener('mousedown', function (event) { if (event.target === shade) closeDialog(); });
    var onKey = function (event) {
      if (event.key === 'Escape') { closeDialog(); return; }
      if (event.key !== 'Tab') return;
      var stops = box.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select, textarea');
      if (!stops.length) return;
      var first = stops[0];
      var last = stops[stops.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    var mine = { node: shade, onKey: onKey, onClose: options.onClose, back: document.activeElement, title: title, body: body };
    dialog = mine;
    document.addEventListener('keydown', onKey);
    document.body.appendChild(shade);
    var start = options.focus || box.querySelector('.modal-body input, .modal-body textarea') || box.querySelector('.modal-buttons .btn') || cross;
    start.focus();
    mine.close = function () { if (dialog === mine) closeDialog(); };
    mine.open = function () { return dialog === mine; };
    return mine;
  }

  // confirmBox({title, text, yes, no, className, foot}) -> Promise<boolean>
  function confirmBox(options) {
    return new Promise(function (resolve) {
      var answered = false;
      function answer(value) {
        if (answered) return;
        answered = true;
        resolve(value);
        closeDialog();
      }
      var body = options.body || el('p', null, options.text);
      openDialog({
        title: options.title,
        body: body,
        foot: options.foot || null,
        buttons: [
          button(options.yes || 'Yes', options.className || 'btn-green', function () { answer(true); }),
          button(options.no || 'Cancel', 'btn-secondary', function () { answer(false); }),
        ],
        onClose: function () { answer(false); },
      });
    });
  }

  // promptBox({title, label, value, yes, max, type, long}) -> Promise<string|null>
  function promptBox(options) {
    return new Promise(function (resolve) {
      var answered = false;
      var form = el('form', 'form');
      form.noValidate = true;
      var input = el(options.long ? 'textarea' : 'input');
      if (options.long) input.rows = 4;
      else input.type = options.type || 'text';
      if (options.type === 'password') input.autocomplete = 'current-password';
      input.maxLength = options.max || 100;
      input.value = options.value || '';
      form.appendChild(field(options.label, input));
      function answer(value) {
        if (answered) return;
        answered = true;
        resolve(value);
        closeDialog();
      }
      form.addEventListener('submit', function (event) { event.preventDefault(); answer(input.value); });
      openDialog({
        title: options.title,
        body: form,
        buttons: [
          button(options.yes || 'OK', options.className || 'btn-primary', function () { answer(input.value); }),
          button('Cancel', 'btn-secondary', function () { answer(null); }),
        ],
        onClose: function () { answer(null); },
      });
      input.select();
    });
  }

  // Report Abuse. what: { about, id } (the game server's lib/abuse.js), name: whose or what it is.
  var REPORT_REASONS = ['Swearing', 'Harassment', 'Sexual content', 'Scamming', 'Exploiting', 'Inappropriate name', 'Other'];

  function report(what, name) {
    var form = el('form', 'form');
    var why = el('select');
    REPORT_REASONS.forEach(function (reason) { why.appendChild(el('option', null, reason)); });
    var words = input({ rows: 4, max: 500 });
    add(form, field('What is wrong?', why), field('Tell us more', words));
    form.addEventListener('submit', function (event) { event.preventDefault(); });
    confirmBox({ title: 'Report ' + name, body: form, yes: 'Send', className: 'btn-primary' }).then(function (yes) {
      if (!yes) return;
      post('report', Object.assign({ reason: why.value, text: words.value }, what)).then(function (result) {
        feedback(result.ok ? 'Reported. Thanks.' : (result.data.error || 'That did not work.'), result.ok);
      });
    });
  }
  function reportLink(what, name) { return button('Report Abuse', 'link-button report-link', function () { report(what, name); }); }

  // A form's label over its input -> the label node.
  function field(label, input, note) {
    var wrap = el('label', 'field');
    wrap.appendChild(el('span', 'field-label', label));
    wrap.appendChild(input);
    if (note) wrap.appendChild(el('span', 'field-note', note));
    return wrap;
  }

  function input(options) {
    var node = el(options.rows ? 'textarea' : 'input');
    if (options.rows) node.rows = options.rows;
    else node.type = options.type || 'text';
    if (options.max) node.maxLength = options.max;
    if (options.value !== undefined && options.value !== null) node.value = options.value;
    if (options.placeholder) node.placeholder = options.placeholder;
    if (options.autocomplete) node.autocomplete = options.autocomplete;
    if (options.label) node.setAttribute('aria-label', options.label);
    return node;
  }

  function checkLine(label, checked) {
    var wrap = el('label', 'check-line');
    var box = el('input');
    box.type = 'checkbox';
    box.checked = Boolean(checked);
    add(wrap, box, label);
    wrap.box = box;
    return wrap;
  }

  // ---- game cards and rows ----
  function voteBar(placeId) {
    var bar = el('span', 'vote-bar empty');
    bar.dataset.place = placeId;
    bar.appendChild(el('span', 'vote-fill'));
    return bar;
  }

  function paintBar(bar) {
    var v = votes[bar.dataset.place];
    var total = v ? v.up + v.down : 0;
    var fill = bar.firstChild;
    bar.classList.toggle('empty', total === 0);
    fill.style.width = total ? Math.round((v.up / total) * 100) + '%' : '0';
    var label = total ? Math.round((v.up / total) * 100) + '% liked, ' + plural(total, 'vote', 'votes') : 'No votes yet';
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', label);
    bar.title = label;
    // On a card: the numbers under the bar.
    var more = bar.parentNode && bar.parentNode.nextSibling;
    if (more && more.className === 'game-card-more') {
      more.querySelector('.up').textContent = total ? short(v.up) : '';
      more.querySelector('.down').textContent = total ? short(v.down) : '';
    }
  }

  function applyVotes() {
    var bars = document.querySelectorAll('.vote-bar[data-place]');
    for (var i = 0; i < bars.length; i++) paintBar(bars[i]);
  }

  // A game's square picture, or its name on a color when it has none.
  function gameThumb(game, className) {
    var thumb = el('span', className || 'game-card-thumb');
    var src = thumbUrl(game, true);
    if (!src) { thumb.appendChild(coverFor(game)); return thumb; }
    var img = el('img');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', function () { thumb.textContent = ''; thumb.appendChild(coverFor(game)); });
    img.src = src;
    thumb.appendChild(img);
    return thumb;
  }

  function gameCard(game) {
    var card = a(gameUrl(game), 'game-card');
    card.appendChild(gameThumb(game));
    var name = el('span', 'game-card-name', game.name);
    name.title = game.name;
    card.appendChild(name);
    if (game.price) card.appendChild(robuxNode(game.price, 'game-card-price'));
    card.appendChild(el('span', 'game-card-players', number(game.playing) + ' Playing'));
    var vote = el('span', 'game-card-vote');
    var bar = voteBar(game.placeId);
    add(vote, icon('thumb'), bar, icon('thumb', 'thumb-down'));
    card.appendChild(vote);
    // With the mouse on it: the votes in color, how many, and whose game it is.
    card.appendChild(add(el('span', 'game-card-more'), add(el('span', 'game-card-counts'), el('span', 'up'), el('span', 'down')),
      game.creator ? add(el('span', 'game-card-by'), 'By ', el('span', null, game.creator)) : null));
    paintBar(bar);
    return card;
  }

  function skeletonCards(container, n) {
    for (var i = 0; i < n; i++) {
      var card = el('span', 'game-card skeleton');
      add(card, el('span', 'game-card-thumb'), el('span', 'game-card-name'));
      container.appendChild(card);
    }
  }

  // A heading with See All on the right.
  function sectionHead(title, moreHref, moreText) {
    var head = el('div', 'container-header');
    head.appendChild(el('h2', null, title));
    if (moreHref) head.appendChild(a(moreHref, 'btn btn-primary btn-xs btn-more', moreText || 'See All'));
    return head;
  }

  // Cards that scroll sideways, an arrow at each end.
  function scroller(nodes, className) {
    var row = el('div', 'game-row' + (className ? ' ' + className : ''));
    var prev = el('button', 'scroller prev');
    var next = el('button', 'scroller next');
    prev.type = next.type = 'button';
    prev.setAttribute('aria-label', 'Scroll left');
    next.setAttribute('aria-label', 'Scroll right');
    prev.appendChild(icon('prev'));
    next.appendChild(icon('next'));
    var track = el('div', 'game-row-track');
    nodes.forEach(function (node) { track.appendChild(node); });
    function update() {
      prev.disabled = track.scrollLeft <= 2;
      next.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 2;
    }
    function by(sign) { return function () { track.scrollBy({ left: sign * (track.clientWidth - 150), behavior: 'smooth' }); }; }
    prev.addEventListener('click', by(-1));
    next.addEventListener('click', by(1));
    track.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    add(row, prev, track, next);
    requestAnimationFrame(update);
    return row;
  }

  function gameRow(title, games, seeAll) {
    var section = el('section', 'section');
    section.appendChild(sectionHead(title, seeAll));
    section.appendChild(scroller(games.map(gameCard)));
    return section;
  }

  function gameGrid(games) {
    var grid = el('div', 'game-grid');
    games.forEach(function (game) { grid.appendChild(gameCard(game)); });
    return grid;
  }

  // ---- tabs across a page (About | Store | Servers) ----
  // tabs(['key', 'Label', count]...) -> {bar, panels, select, current}
  function pageTabs(entries, onShow) {
    var bar = el('div', 'rbx-tabs');
    bar.setAttribute('role', 'tablist');
    var panels = {};
    var buttons = {};
    var current = null;
    function select(key, remember) {
      if (!panels[key]) key = entries[0][0];
      current = key;
      Object.keys(panels).forEach(function (name) {
        var on = name === key;
        panels[name].classList.toggle('hidden', !on);
        buttons[name].setAttribute('aria-selected', on ? 'true' : 'false');
        buttons[name].tabIndex = on ? 0 : -1;
      });
      if (remember) history.replaceState(null, '', key === entries[0][0] ? location.pathname + location.search : '#' + key);
      if (onShow) onShow(key, panels[key]);
    }
    entries.forEach(function (entry) {
      var tab = el('button', 'rbx-tab');
      tab.type = 'button';
      tab.id = 'tab-' + entry[0];
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', 'panel-' + entry[0]);
      tab.appendChild(el('span', null, entry[1]));
      if (entry[2]) tab.appendChild(el('span', 'count', number(entry[2])));
      tab.addEventListener('click', function () { select(entry[0], true); });
      bar.appendChild(tab);
      buttons[entry[0]] = tab;
      var panel = el('div', 'tab-panel');
      panel.id = 'panel-' + entry[0];
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
      panels[entry[0]] = panel;
    });
    bar.addEventListener('keydown', function (event) {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      var keys = Object.keys(buttons);
      var to = keys[(keys.indexOf(current) + (event.key === 'ArrowRight' ? 1 : keys.length - 1)) % keys.length];
      select(to, true);
      buttons[to].focus();
    });
    return { bar: bar, panels: panels, buttons: buttons, select: select, current: function () { return current; } };
  }

  // The menu down the left of a page: links with a blue line on the chosen one.
  function sideMenu(nav, entries, current, hrefFor, onPick) {
    nav.textContent = '';
    entries.forEach(function (entry) {
      var link = a(hrefFor(entry[0]), 'side-tab', entry[1]);
      if (entry[2]) link.appendChild(el('span', 'menu-count', entry[2]));
      if (entry[0] === current) link.setAttribute('aria-current', 'page');
      if (onPick) link.addEventListener('click', function (event) { event.preventDefault(); onPick(entry[0]); });
      nav.appendChild(link);
    });
  }

  // First, previous, page of pages, next, last. go(page) for each.
  function pager(page, pages, go) {
    var nav = el('nav', 'rbx-pager');
    nav.setAttribute('aria-label', 'Pages');
    function arrow(name, label, target, off) {
      var node = el('button');
      node.type = 'button';
      node.setAttribute('aria-label', label);
      node.disabled = off;
      node.appendChild(icon(name));
      node.addEventListener('click', function () { go(target); });
      nav.appendChild(node);
    }
    arrow('first', 'First page', 1, page <= 1);
    arrow('prev', 'Previous page', page - 1, page <= 1);
    nav.appendChild(el('span', null, 'Page'));
    var box = el('input');
    box.type = 'number';
    box.min = '1';
    box.max = String(pages);
    box.value = String(page);
    box.setAttribute('aria-label', 'Page');
    box.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') go(Math.min(pages, Math.max(1, parseInt(box.value, 10) || 1)));
    });
    add(nav, box, el('span', null, 'of ' + number(pages)));
    arrow('next', 'Next page', page + 1, page >= pages);
    arrow('last', 'Last page', pages, page >= pages);
    return nav;
  }

  // A small menu under a button (...): entries [label, onClick|href, className].
  function moreMenu(entries, label) {
    var wrap = el('div', 'more-menu');
    var open = el('button', 'more-button');
    open.type = 'button';
    open.setAttribute('aria-label', label || 'More');
    open.setAttribute('aria-haspopup', 'true');
    open.appendChild(icon('more'));
    var list = popover(open, function (box) {
      entries.forEach(function (entry) {
        var node = typeof entry[1] === 'string' ? a(entry[1], entry[2] || null, entry[0]) : el('button', entry[2] || null, entry[0]);
        if (typeof entry[1] !== 'string') { node.type = 'button'; node.addEventListener('click', entry[1]); }
        box.appendChild(node);
      });
    }, 'menu-list');
    add(wrap, open, list);
    return wrap;
  }

  // ---- popovers under header buttons ----
  var openPopover = null;
  function closePopover() {
    if (!openPopover) return;
    openPopover.list.classList.add('hidden');
    openPopover.button.setAttribute('aria-expanded', 'false');
    openPopover = null;
  }
  document.addEventListener('click', function (event) {
    if (openPopover && !openPopover.list.contains(event.target)) closePopover();
  });
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape' || !openPopover) return;
    var back = openPopover.button;
    closePopover();
    back.focus();
  });

  // fill(box) runs each time it opens.
  function popover(opener, fill, className) {
    var list = el('div', 'popover hidden' + (className ? ' ' + className : ''));
    opener.setAttribute('aria-expanded', 'false');
    opener.addEventListener('click', function (event) {
      event.stopPropagation();
      var opening = list.classList.contains('hidden');
      closePopover();
      if (!opening) return;
      list.textContent = '';
      fill(list);
      list.classList.remove('hidden');
      opener.setAttribute('aria-expanded', 'true');
      openPopover = { list: list, button: opener };
    });
    list.addEventListener('click', function (event) {
      if (event.target.closest('a, .menu-list button')) closePopover();
    });
    return list;
  }

  // ---- play ----
  function play(game, serverId, privateId) {
    // Android phones: the Radon app (tools/build-android-apk.py) takes the
    // 2017 app's own link and picks a server itself.
    var android = /Android/i.test(navigator.userAgent);
    var link = android ? 'rbx2017://placeID=' + game.placeId
      : 'rbx2017://play/' + game.placeId + '?host=' + encodeURIComponent(GAME_HOST) + (serverId ? '&server=' + serverId : '');
    var body = el('div', 'play-box');
    var spinner = loadingState();
    var status = el('p', null, android ? game.name : serverId || privateId ? 'Joining a server.' : 'Finding a server.');
    var help = el('p', 'play-help hidden', android ? 'Nothing happened? You need the Radon app.' : 'Nothing happened? You need the launcher first.');
    var get = a('/download', 'btn btn-green btn-lg hidden', android ? 'Get the app' : 'Download the launcher');
    var inLauncher = a(link, 'btn btn-secondary hidden', 'Open the launcher');
    add(body, spinner, status, help, get, inLauncher);
    var box = openDialog({ title: android ? 'Opening the app' : 'Starting ' + game.name, body: body, className: 'play-dialog', buttons: [button('Close', 'btn-secondary', closeDialog)] });

    function open(target) {
      location.href = target;
      setTimeout(function () {
        if (!box.open()) return;
        help.classList.remove('hidden');
        get.classList.remove('hidden');
      }, 2500);
    }
    if (android) { open(link); return; }

    // Signed in, the site gets the join ticket for your account and the link
    // carries it to the launcher, so the game starts as the account you use
    // here (signed out, the launcher's own account or a guest).
    function ask(tries) {
      if (!box.open()) return;
      post('play', { placeId: game.placeId, server: serverId || '', private: privateId || '' }).then(function (result) {
        if (!box.open()) return;
        var data = result.data;
        if (result.ok && data.starting && tries < 90) {
          status.textContent = data.message || 'Starting a server…';
          setTimeout(function () { ask(tries + 1); }, data.retryMs || 2000);
          return;
        }
        if (result.ok && data.ticket === null) {
          status.textContent = 'Opening the game.';
          open(link + '&launch=client');
          return;
        }
        // Without a direct way in the launcher would look for an open server.
        if (result.ok && data.ticket && data.game && (!privateId || data.game.connect)) {
          status.textContent = 'Playing as ' + data.name + '.';
          open(link + '&launch=client&ticket=' + data.ticket + '&game=' + encodeURIComponent(data.game.id)
            + (data.game.connect ? '&connect=' + data.game.connect : ''));
          return;
        }
        spinner.classList.add('hidden');
        box.title.textContent = "Couldn't start " + game.name;
        status.textContent = data.error || 'Try again in a minute.';
        // It would look for an open server instead of the private one.
        if (!privateId) inLauncher.classList.remove('hidden');
      });
    }
    ask(0);
  }

  // ---- who is signed in (functions/api: lib/account.js) ----
  // /api/me says who (the session is an HttpOnly cookie). The answer is kept
  // in this tab for 30 seconds, so moving between pages doesn't ask the game
  // server every time.
  var ME_KEY = 'rbx2017.me';

  function storedMe() {
    try {
      var item = JSON.parse(sessionStorage.getItem(ME_KEY) || 'null');
      return item && Date.now() - item.at < 30000 ? item.data : null;
    } catch (error) { return null; }
  }
  function storeMe(data) {
    try {
      if (data) sessionStorage.setItem(ME_KEY, JSON.stringify({ at: Date.now(), data: data }));
      else sessionStorage.removeItem(ME_KEY);
    } catch (error) { /* private window: ask each time */ }
  }

  var meLoading = null;
  var meAsking = false; // on its way: as fresh as it gets
  // -> { account|null, robux|null, moderation|null, turnstile|null, offline? }
  function loadMe(fresh) {
    if (meLoading && (!fresh || meAsking)) return meLoading;
    var kept = fresh ? null : storedMe();
    meAsking = !kept;
    meLoading = kept ? Promise.resolve(kept) : fetch('/api/me', { headers: { Accept: 'application/json' }, credentials: 'same-origin' }).then(function (response) {
      return response.json().catch(function () { return null; }).then(function (data) {
        meAsking = false;
        if (!response.ok || !data) return { account: null, robux: null, turnstile: data && data.turnstile, offline: true };
        storeMe(data);
        return data;
      });
    }, function () { meAsking = false; return { account: null, robux: null, offline: true }; });
    return meLoading;
  }

  // Your balance or name changed: ask again and redraw the bar.
  function refreshMe() {
    storeMe(null);
    return loadMe(true).then(function (me) { renderHeaderAccount(me); return me; });
  }

  // A same-site path from ?next=, or null.
  function safeNext() {
    var next = new URLSearchParams(location.search).get('next') || '';
    return /^\/(?![\/\\])[A-Za-z0-9\-_\/.?=&#%]*$/.test(next) ? next : null;
  }

  // -> Promise of me (signed in), or null after sending the visitor to log in.
  function signedInOnly(root) {
    return loadMe().then(function (me) {
      if (me && me.account) return me;
      if (me && me.offline) {
        if (root) { root.textContent = ''; root.appendChild(emptyState("The game server isn't answering. Try again in a minute.")); }
        return null;
      }
      location.href = loginUrl();
      return null;
    });
  }

  function logOut() {
    post('logout').then(function () {
      storeMe(null);
      location.href = '/';
    });
  }

  // ---- people ----
  var PRESENCE_TEXT = { studio: 'In Studio', online: 'Online', offline: 'Offline' };
  var BC_NAMES = { BC: 'Builders Club', TBC: 'Turbo Builders Club', OBC: 'Outrageous Builders Club' };

  function presenceWord(person) {
    if (person.presence === 'game') return person.online && person.online.gameName ? person.online.gameName : person.gameName || 'In a game';
    return PRESENCE_TEXT[person.presence] || 'Offline';
  }

  // Your picture as you last redrew it (js/avatar.js): browsers and the edge
  // keep the old one for up to 5 minutes, so it gets a new address.
  // head: the head alone, '150' or '420' px; '': the whole avatar, 'whole': small.
  function avatarUrl(userId, head) {
    var drawn = null;
    try { drawn = JSON.parse(sessionStorage.getItem('avatar-drawn')); } catch (error) { drawn = null; }
    var whole = !head || head === 'whole';
    return (whole ? '/api/avatar/' : '/api/headshot/') + userId + (head === '420' ? '/420' : head === 'whole' ? '/150' : '') + (drawn && String(drawn.userId) === String(userId) ? '?v=' + Number(drawn.at) : '');
  }
  function newAvatar(userId) {
    var kinds = ['', 'whole', '150', '420'];
    var old = kinds.map(function (head) { return avatarUrl(userId, head); });
    try { sessionStorage.setItem('avatar-drawn', JSON.stringify({ userId: String(userId), at: Date.now() })); } catch (error) { return; }
    document.querySelectorAll('img').forEach(function (img) {
      var at = old.indexOf(img.getAttribute('src'));
      if (at >= 0) img.src = avatarUrl(userId, kinds[at]);
    });
  }

  // A round picture: the head, or the whole avatar where 2017 showed that.
  function avatarPicture(userId, name, className, whole) {
    var box = el('span', 'headshot' + (className ? ' ' + className : ''));
    box.appendChild(el('span', 'avatar-letter', String(name || '?').charAt(0).toUpperCase()));
    var img = el('img');
    img.alt = '';
    img.decoding = 'async';
    img.addEventListener('load', function () { box.classList.add('has-picture'); });
    img.addEventListener('error', function () { img.remove(); });
    img.src = avatarUrl(userId, whole ? (sharp() ? '' : 'whole') : className === 'huge' ? '420' : '150');
    box.appendChild(img);
    return box;
  }

  // The picture with the dot that says where they are.
  function personPicture(person, className, whole) {
    var wrap = el('span', 'picture-wrap p-' + (person.presence || 'offline') + (className ? ' ' + className : ''));
    var dot = el('span', 'presence-dot');
    if (ICONS['in-' + person.presence]) dot.appendChild(icon('in-' + person.presence));
    add(wrap, avatarPicture(person.userId, person.name, className === 'huge' ? className : null, whole), dot);
    return wrap;
  }

  function bcTag(tier) {
    if (!BC_NAMES[tier]) return null;
    var tag = el('span', 'bc-tag bc-' + tier.toLowerCase(), tier);
    tag.title = BC_NAMES[tier];
    return tag;
  }

  function adminTag() { return el('span', 'admin-tag', 'Admin'); }

  function rbxBadge(size) {
    var badge = el('span', 'rbx-badge' + (size ? ' ' + size : ''), 'R$');
    badge.setAttribute('aria-hidden', 'true');
    return badge;
  }

  // A price as the site shows one: the R$ mark and a green number.
  function priceNode(price, className) {
    if (price) return robuxNode(price, className);
    var node = el('span', 'item-price' + (className ? ' ' + className : ''), price === 0 ? 'Free' : 'Off Sale');
    if (price !== 0) node.classList.add('off-sale');
    return node;
  }

  // An amount of R$ (a balance, a value): 0 stays 0.
  function robuxNode(amount, className) {
    var said = el('span', null, number(amount));
    said.setAttribute('aria-label', 'R$ ' + number(amount));
    return add(el('span', 'item-price' + (className ? ' ' + className : '')), rbxBadge('small'), said);
  }

  // ---- the bar's search: "x" in Games / Players / Catalog / Groups, the page's own kind first ----
  var SEARCH_IN = [
    ['Games', function (q) { return '/games?q=' + encodeURIComponent(q); }],
    ['Players', function (q) { return '/users/friends?q=' + encodeURIComponent(q.replace(/[^A-Za-z0-9_]/g, '')); }],
    ['Catalog', function (q) { return '/catalog?keyword=' + encodeURIComponent(q); }],
    ['Groups', function (q) { return '/groups?q=' + encodeURIComponent(q); }],
    ['Library', function (q) { return '/develop/library?search=' + encodeURIComponent(q); }],
  ];

  var SEARCH_FIRST = { catalog: 'Catalog', item: 'Catalog', inventory: 'Catalog', friends: 'Players', profile: 'Players', groups: 'Groups', group: 'Groups', library: 'Library', 'library-item': 'Library' };

  function fillSearch() {
    var form = $('header-search');
    var menu = $('search-menu');
    if (!form || !menu) return;
    var box = form.querySelector('input');
    var page = document.body.dataset.page;
    var params = new URLSearchParams(location.search);
    var start = page === 'games' ? params.get('q') : page === 'catalog' ? params.get('keyword') : null;
    if (start) box.value = start;
    var order = SEARCH_IN.slice().sort(function (a, b) { return (b[0] === SEARCH_FIRST[page]) - (a[0] === SEARCH_FIRST[page]); });
    var chosen = 0;
    function draw() {
      var q = box.value.trim();
      menu.textContent = '';
      var show = Boolean(q) && document.activeElement === box;
      menu.classList.toggle('hidden', !show);
      box.setAttribute('aria-expanded', show ? 'true' : 'false');
      if (!show) { box.removeAttribute('aria-activedescendant'); return; }
      order.forEach(function (kind, i) {
        var option = el('li', i === chosen ? 'selected' : null);
        option.id = 'search-in-' + i;
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', i === chosen ? 'true' : 'false');
        add(option, 'Search “', el('b', null, q), '” in ' + kind[0]);
        option.addEventListener('mousedown', function (event) { event.preventDefault(); go(i); });
        menu.appendChild(option);
      });
      box.setAttribute('aria-activedescendant', 'search-in-' + chosen);
    }
    function go(i) {
      var q = box.value.trim().slice(0, 60);
      if (q) location.href = order[i][1](q);
    }
    box.addEventListener('input', function () { chosen = 0; draw(); });
    box.addEventListener('focus', draw);
    box.addEventListener('blur', function () {
      menu.classList.add('hidden');
      if (!form.contains(document.activeElement)) setTimeout(function () { document.body.classList.remove('searching'); }, 150);
    });
    box.addEventListener('keydown', function (event) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        chosen = (chosen + (event.key === 'ArrowDown' ? 1 : order.length - 1)) % order.length;
        draw();
      } else if (event.key === 'Escape') {
        menu.classList.add('hidden');
      }
    });
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      go(chosen);
    });
    // Phones: the magnifying glass opens the search over the bar.
    var opener = $('search-open');
    if (opener) opener.addEventListener('click', function () { document.body.classList.add('searching'); box.focus(); });
  }

  // ---- the left column: your pages ----
  var LEFT_PAGES = [
    ['home', 'Home', function () { return '/home'; }],
    ['person', 'Profile', function (me) { return profileUrl(me.account.userId); }],
    ['mail', 'Messages', function () { return '/my/messages'; }, 'nav-messages'],
    ['people', 'Friends', function () { return '/users/friends'; }, 'nav-friends'],
    ['chat', 'Chat', function () { return '/chat'; }, 'nav-chat'],
    ['avatar', 'Avatar', function () { return '/my/avatar'; }],
    ['bag', 'Inventory', function (me) { return '/users/' + me.account.userId + '/inventory'; }],
    ['trade', 'Trade', function () { return '/my/trades'; }],
    ['groups', 'Groups', function () { return '/groups'; }],
    ['forum', 'Forum', function () { return '/forum'; }],
  ];

  function renderLeftCol(me) {
    var col = $('left-col');
    if (!col) return;
    var signedIn = Boolean(me && me.account);
    if (window.SiteThemes && me && !me.offline) window.SiteThemes.signedIn(signedIn);
    col.textContent = '';
    if (!signedIn) {
      col.classList.remove('open');
      return;
    }
    var user = a(profileUrl(me.account.userId), 'left-col-user');
    user.appendChild(el('span', 'left-col-name', me.account.name));
    col.appendChild(user);
    var list = el('ul');
    LEFT_PAGES.forEach(function (entry) {
      var item = el('li');
      var link = a(entry[2](me));
      link.appendChild(icon(entry[0]));
      link.appendChild(el('span', null, entry[1]));
      if (entry[3]) {
        var count = el('span', 'menu-count hidden');
        count.id = entry[3];
        link.appendChild(count);
      }
      if (location.pathname === link.pathname) link.setAttribute('aria-current', 'page');
      item.appendChild(link);
      list.appendChild(item);
    });
    col.appendChild(list);
    col.appendChild(a('/membership', 'btn btn-primary left-col-bc', me.membership ? 'Builders Club' : 'Upgrade Now'));
    if (counts) showCounts(counts);
  }

  function navToggle() {
    var toggle = $('nav-toggle');
    var col = $('left-col');
    if (!toggle || !col) return;
    function set(open) {
      col.classList.toggle('open', open);
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    toggle.addEventListener('click', function (event) {
      event.stopPropagation();
      set(!col.classList.contains('open'));
    });
    document.addEventListener('click', function (event) {
      if (col.classList.contains('open') && !col.contains(event.target)) set(false);
    });
    document.addEventListener('keydown', function (event) { if (event.key === 'Escape') set(false); });
  }

  // ---- the bar's right side: notifications, R$ and the gear ----
  function headerButton(name, label) {
    var node = el('button', 'header-icon');
    node.type = 'button';
    node.setAttribute('aria-label', label);
    node.title = label;
    node.setAttribute('aria-haspopup', 'true');
    node.appendChild(icon(name));
    return node;
  }

  function renderHeaderAccount(me) {
    var box = $('header-account');
    renderLeftCol(me);
    if (!box) return;
    box.textContent = '';
    if (!me || me.offline) return;
    if (!me.account) {
      var page = document.body.dataset.page;
      if (page !== 'signup') box.appendChild(a('/signup', 'header-link', 'Sign Up'));
      if (page !== 'login') box.appendChild(a(page === 'home' || page === 'signup' ? '/login' : loginUrl(), 'header-link', 'Log In'));
      return;
    }
    var name = a(profileUrl(me.account.userId), 'header-name', me.account.name);
    box.appendChild(name);

    var bellWrap = el('div', 'header-item');
    var bell = headerButton('bell', 'Notifications');
    var bellCount = el('span', 'header-count hidden');
    bellCount.id = 'bell-count';
    bell.appendChild(bellCount);
    add(bellWrap, bell, popover(bell, fillNotifications, 'notifications'));
    box.appendChild(bellWrap);

    if (me.robux) {
      var moneyWrap = el('div', 'header-item');
      var money = el('button', 'header-robux');
      money.type = 'button';
      money.title = 'R$ ' + number(me.robux.balance);
      money.setAttribute('aria-label', 'R$ ' + number(me.robux.balance));
      money.setAttribute('aria-haspopup', 'true');
      add(money, rbxBadge('outline'), el('span', null, short(me.robux.balance)));
      add(moneyWrap, money, popover(money, function (list) {
        add(list, a('/robux', null, 'Earn R$'), a('/my/transactions', null, 'Transactions'), a('/membership', null, 'Builders Club'));
      }, 'menu-list'));
      box.appendChild(moneyWrap);
    }

    var gearWrap = el('div', 'header-item');
    var gear = headerButton('cog', 'Settings');
    add(gearWrap, gear, popover(gear, function (list) {
      add(list, a('/my/account', null, 'Settings'), a('/help', null, 'Help'), a('/download', null, 'Download'));
      var out = el('button', null, 'Log Out');
      out.type = 'button';
      out.addEventListener('click', logOut);
      list.appendChild(out);
    }, 'menu-list'));
    box.appendChild(gearWrap);
    if (counts) showCounts(counts);
  }

  // What's new for you: friend requests (answered right here), unread
  // messages and unread chats.
  function fillNotifications(list) {
    list.appendChild(el('div', 'notifications-head', 'Notifications'));
    var body = el('div', 'notifications-body');
    body.appendChild(loadingState());
    list.appendChild(body);
    Promise.all([call('GET', 'friends/all'), call('GET', 'talk/messages?folder=inbox&page=1'), call('GET', 'talk/chat')]).then(function (all) {
      body.textContent = '';
      var rows = 0;
      function row(person, text, href, when) {
        rows += 1;
        var line = el('div', 'notification');
        line.appendChild(avatarPicture(person.userId, person.name));
        var words = a(href, 'notification-text');
        add(words, el('b', null, person.name), ' ' + text);
        if (when) words.appendChild(el('span', 'notification-when', whenText(when)));
        line.appendChild(words);
        body.appendChild(line);
        return line;
      }
      (all[0].ok && all[0].data.incoming || []).slice(0, 10).forEach(function (person) {
        var line = row(person, 'wants to be your friend.', profileUrl(person.userId));
        var buttons = el('div', 'notification-buttons');
        ['accept', 'decline'].forEach(function (verb) {
          buttons.appendChild(button(verb === 'accept' ? 'Accept' : 'Ignore', (verb === 'accept' ? 'btn-primary' : 'btn-secondary') + ' btn-xs', function () {
            call('POST', 'friends/' + verb, { userId: String(person.userId) }).then(function (result) {
              buttons.textContent = '';
              buttons.appendChild(el('span', 'text-secondary', result.ok ? (verb === 'accept' ? 'You are friends now.' : 'Ignored.') : (result.data.error || 'That did not work.')));
              refreshCounts();
              if (result.ok) document.dispatchEvent(new Event('friends-changed'));
            });
          }));
        });
        line.lastChild.after(buttons);
        line.classList.add('has-buttons');
      });
      (all[1].ok && all[1].data.messages || []).filter(function (m) { return !m.read && !m.mine; }).slice(0, 5).forEach(function (m) {
        row(m.from, 'sent you a message: ' + m.subject, '/my/messages?m=' + m.id, m.at);
      });
      (all[2].ok && all[2].data.conversations || []).filter(function (c) { return c.unread && c.last; }).slice(0, 5).forEach(function (c) {
        row({ userId: c.last.from, name: c.last.name }, 'in chat: ' + c.last.text, '/chat?c=' + c.id, c.last.at);
      });
      if (!rows) body.appendChild(el('p', 'notifications-none', all[0].ok ? 'Nothing new.' : (all[0].data.error || 'Could not load these.')));
    });
  }

  // Unread chats, messages and friend requests, in the column and on the bell.
  var counts = null;
  function showCounts(next) {
    counts = next;
    var total = (next.chat || 0) + (next.messages || 0) + (next.friendRequests || 0);
    var bell = $('bell-count');
    if (bell) { bell.textContent = total > 99 ? '99+' : String(total); bell.classList.toggle('hidden', !total); }
    [['friends', next.friendRequests], ['messages', next.messages], ['chat', next.chat]].forEach(function (pair) {
      var node = $('nav-' + pair[0]);
      if (node) { node.textContent = pair[1] > 99 ? '99+' : String(pair[1] || 0); node.classList.toggle('hidden', !pair[1]); }
    });
    var dock = $('dock-count');
    if (dock) { dock.textContent = String(next.chat || 0); dock.classList.toggle('hidden', !next.chat); }
  }
  function refreshCounts() {
    return call('GET', 'talk/counts').then(function (result) { if (result.ok) showCounts(result.data); });
  }

  // ---- warnings and bans ----
  // An account with one sees its page (/not-approved) before anything else.
  var ALWAYS_OPEN = ['not-approved', 'help', 'download', 'notfound'];
  function moderationGate(me) {
    if (!me || !me.account || !me.moderation || ALWAYS_OPEN.indexOf(document.body.dataset.page) !== -1) return false;
    location.replace('/not-approved');
    return true;
  }

  // ---- ads ----
  // <body data-ads="leaderboard skyscraper">: a leaderboard above the content
  // and a skyscraper beside it on wide screens; pages place rectangles with
  // Rbx.adSlot. A size with no ad to show leaves nothing on the page. Last
  // time's answer holds the place while this one loads, so nothing jumps.
  // The names say "spot", not "ad": ad blockers hide elements and stop
  // addresses named after ads or their sizes.
  var AD_KEY = 'rbx2017.ads';
  var SHAPES = { leaderboard: 'wide', skyscraper: 'tall', rectangle: 'box' };
  var AD_SIZES = { leaderboard: [728, 90], skyscraper: [160, 600], rectangle: [300, 250] };

  function adMemory(size, had) {
    var kept = {};
    try { kept = JSON.parse(sessionStorage.getItem(AD_KEY) || '{}') || {}; } catch (error) { kept = {}; }
    if (had === undefined) return Boolean(kept[size]);
    kept[size] = had;
    try { sessionStorage.setItem(AD_KEY, JSON.stringify(kept)); } catch (error) { /* nothing to remember */ }
    return had;
  }

  function adLink(ad) {
    var link = ad.link || {};
    if (link.kind === 'game' && link.id) return '/games/' + link.id + '/';
    if (link.kind === 'group' && link.id) return '/groups/' + link.id;
    if (link.kind === 'item' && link.id) return '/catalog/' + link.id;
    if (link.kind === 'url' && /^https:\/\//.test(link.url || '')) return link.url;
    return null;
  }

  // An outside ad network, for later. It is off: the edge only sends
  // `network` when the site's ADS_CLIENT is set, and even then nothing is
  // loaded here until this function does it. To turn one on: add its script
  // and frame hosts to the CSP (public/_headers and lib/edge.js), then load
  // it here, put its unit into `slot` and return true.
  function networkAd(slot, size, network) { // eslint-disable-line no-unused-vars
    return false;
  }

  // Counts the ad as shown once half of it has been on screen for a second,
  // or when it is clicked before that.
  function reportSeen(slot, id) {
    var told = false;
    function report() {
      if (told) return;
      told = true;
      fetch('/api/spots/' + id + '/seen', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(function () {});
    }
    if (!window.IntersectionObserver) { report(); return; }
    var timer = null;
    var watcher = new IntersectionObserver(function (entries) {
      clearTimeout(timer);
      if (!entries[entries.length - 1].isIntersecting) return;
      timer = setTimeout(function () { watcher.disconnect(); report(); }, 1000);
    }, { threshold: 0.5 });
    watcher.observe(slot);
    slot.addEventListener('click', function (event) { if (event.target.closest('.spot-link')) report(); });
  }

  // -> the slot's node, filled in or removed once the server has answered.
  function adSlot(size) {
    var slot = el('aside', 'spot spot-' + SHAPES[size]);
    slot.setAttribute('aria-label', 'Advertisement');
    slot.classList.toggle('hidden', !adMemory(size));
    call('GET', 'spots?shape=' + SHAPES[size]).then(function (result) {
      var ad = result.ok ? result.data.ad : null;
      var network = result.ok ? result.data.network : null;
      if (!ad && !(network && networkAd(slot, size, network))) {
        adMemory(size, false);
        slot.remove();
        document.dispatchEvent(new CustomEvent('rbx:ad', { detail: { size: size, shown: false } }));
        return;
      }
      if (ad) {
        var href = adLink(ad);
        var frame = href ? a(href, 'spot-link') : el('span', 'spot-link');
        if (href && /^https:/.test(href)) { frame.target = '_blank'; frame.rel = 'noopener nofollow sponsored'; }
        var img = el('img');
        img.alt = ad.title || 'Advertisement';
        img.width = AD_SIZES[size][0];
        img.height = AD_SIZES[size][1];
        img.addEventListener('error', function () { adMemory(size, false); slot.remove(); });
        img.src = ad.image;
        frame.appendChild(img);
        if (href) {
          frame.addEventListener('click', function () {
            fetch('/api/spots/' + ad.id + '/click', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(function () {});
          });
        }
        slot.textContent = '';
        slot.appendChild(frame);
        slot.appendChild(el('span', 'spot-note', 'Advertisement'));
      }
      adMemory(size, true);
      slot.classList.remove('hidden');
      if (ad) reportSeen(slot, ad.id);
      document.dispatchEvent(new CustomEvent('rbx:ad', { detail: { size: size, shown: true } }));
    });
    return slot;
  }

  function placeAds() {
    var main = document.querySelector('.container-main');
    var wanted = (document.body.dataset.ads || '').split(/\s+/);
    if (!main) return;
    if (wanted.indexOf('leaderboard') !== -1) main.insertBefore(adSlot('leaderboard'), main.firstChild);
    // Beside the content only where it fits without taking its room.
    if (wanted.indexOf('skyscraper') !== -1 && window.matchMedia('(min-width: 1340px)').matches) {
      var row = el('div', 'page-row');
      main.parentNode.insertBefore(row, main);
      add(row, main, adSlot('skyscraper'));
    }
  }

  // ---- start ----
  var handlers = {};
  function pages(more) {
    Object.keys(more).forEach(function (name) { handlers[name] = more[name]; });
    var page = document.body.dataset.page;
    if (more[page]) more[page]();
  }

  window.Rbx = {
    $: $, el: el, add: add, a: a, icon: icon, button: button, field: field, input: input, checkLine: checkLine,
    number: number, short: short, plural: plural, buyerRule: buyerRule, slug: slug, whenText: whenText, dayText: dayText,
    gameUrl: gameUrl, profileUrl: profileUrl, loginUrl: loginUrl, thumbUrl: thumbUrl, coverFor: coverFor,
    getJson: getJson, call: call, post: post,
    votes: votes, loadGames: loadGames, loadVotes: loadVotes, gamesWithVotes: gamesWithVotes, SORTS: SORTS, sorted: sorted,
    voteBar: voteBar, paintBar: paintBar, gameThumb: gameThumb, gameCard: gameCard, gameRow: gameRow, gameGrid: gameGrid, skeletonCards: skeletonCards,
    sectionHead: sectionHead, scroller: scroller, pageTabs: pageTabs, sideMenu: sideMenu, pager: pager, moreMenu: moreMenu, popover: popover,
    report: report, reportLink: reportLink, emptyState: emptyState, loadingState: loadingState, feedback: feedback, offlineAlert: offlineAlert,
    openDialog: openDialog, closeDialog: closeDialog, confirmBox: confirmBox, promptBox: promptBox,
    play: play, loadMe: loadMe, storeMe: storeMe, refreshMe: refreshMe, safeNext: safeNext, signedInOnly: signedInOnly, logOut: logOut,
    presenceWord: presenceWord, avatarPicture: avatarPicture, avatarUrl: avatarUrl, newAvatar: newAvatar, personPicture: personPicture, bcTag: bcTag, adminTag: adminTag, BC_NAMES: BC_NAMES,
    rbxBadge: rbxBadge, priceNode: priceNode, robuxNode: robuxNode, showCounts: showCounts, refreshCounts: refreshCounts,
    adSlot: adSlot, pages: pages, DISCORD: DISCORD,
  };

  fillSearch();
  navToggle();
  placeAds();
  loadMe().then(function (me) {
    if (moderationGate(me)) return;
    renderHeaderAccount(me);
    if (me && me.account) refreshCounts();
  });

  // The 404 page's Go back button.
  var back = $('go-back');
  if (back) back.addEventListener('click', function () { if (history.length > 1) history.back(); else location.href = '/'; });
})();
