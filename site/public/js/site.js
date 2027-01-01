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

  // Our own icons (js/icons.js), drawn after the 2017 site's: 28 x 28, two-pixel lines.
  var ICONS = window.RadonIcons;

  // ---- small helpers ----
  function $(id) { return document.getElementById(id); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  // el() with children: add(el('p'), icon, link) -> the p.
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
    svg.setAttribute('viewBox', '0 0 28 28');
    svg.setAttribute('class', 'icon' + (className ? ' ' + className : ''));
    svg.setAttribute('aria-hidden', 'true');
    ['s', 'f'].forEach(function (kind) {
      if (!shape[kind]) return;
      var path = document.createElementNS(ns, 'path');
      path.setAttribute('d', shape[kind]);
      if (kind === 'f') path.setAttribute('class', 'solid');
      if (shape.turn) path.setAttribute('transform', 'rotate(180 14 14)');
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

  function number(value) { return Number(value || 0).toLocaleString(Lang.locale); }

  // 12,345 -> "12K+", as the site counted in 2017.
  function short(value) {
    var n = Number(value) || 0;
    if (n < 10000) return number(n);
    if (n < 1000000) return Math.floor(n / 1000) + 'K+';
    if (n < 1000000000) return Math.floor(n / 1000000) + 'M+';
    return Math.floor(n / 1000000000) + 'B+';
  }

  function plural(n, one, many) { return T.count(n, number(n), one, many); }
  // What follows "You get 70%, 3 days later". buyer: { minutes, days, within }, as the server's rules say.
  function buyerRule(buyer) {
    if (!buyer || !(buyer.minutes > 0)) return '';
    var time = buyer.minutes % 60 === 0 ? plural(buyer.minutes / 60, 'hour', 'hours') : T('{0} minutes', buyer.minutes);
    return ' ' + T('Clothes only pay when the buyer has played {0} on {1}. New players have {2} days for that.', time, plural(buyer.days, 'day', 'days'), buyer.within);
  }

  function slug(name) {
    return String(name || '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'game';
  }

  function sharp() { return window.devicePixelRatio > 1.6; }

  // Browsers make pictures smaller with a soft filter, so one is asked for about
  // as large as it is shown: choose(pixels) once its box has a size.
  var unsized = new WeakMap();
  var sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(function (entries) {
    entries.forEach(function (entry) {
      var choose = unsized.get(entry.target);
      if (!choose || !entry.contentRect.width) return;
      sizes.unobserve(entry.target);
      unsized.delete(entry.target);
      choose(entry.contentRect.width * (window.devicePixelRatio || 1));
    });
  }) : null;
  function whenSized(box, choose) {
    if (!sizes) { choose(420); return; }
    unsized.set(box, choose);
    sizes.observe(box);
  }
  // The smallest of the sizes that is not much too small.
  function sizeFrom(list, pixels) {
    return list.filter(function (size) { return size >= pixels * 0.95; })[0] || list[list.length - 1];
  }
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
    var time = date.toLocaleTimeString(Lang.locale, { hour: 'numeric', minute: '2-digit' });
    if (date.toDateString() === now.toDateString()) return time;
    var day = date.toLocaleDateString(Lang.locale, { month: 'short', day: 'numeric', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
    return long ? day + ', ' + time : day;
  }

  function shortDate(iso) { return new Date(iso).toLocaleDateString(Lang.locale); }

  function dayText(iso, month) {
    var date = new Date(iso);
    return isNaN(date.getTime()) ? '' : date.toLocaleDateString(Lang.locale, { month: month || 'short', day: 'numeric', year: 'numeric' });
  }

  // ---- asking the site's API ----
  var OFFLINE = T('Couldn\'t reach the site. Check your connection.');

  // Names and lines in the answers that the server wrote, not a player: in the
  // player's language.
  var SERVER_WORDS = [[/^badges/, ['name', 'text', 'group']], [/^membership/, ['name']], [/^forum/, ['name', 'description', 'section'], /^(?:sections|forums|forum|\d+)$/]];
  function inWords(path, data) {
    if (!data || typeof data !== 'object' || Lang.code === 'en') return data;
    if (data.error) data.error = T.server(data.error);
    SERVER_WORDS.forEach(function (rule) {
      if (!rule[0].test(path)) return;
      (function walk(at) {
        Object.keys(at).forEach(function (key) {
          if (typeof at[key] === 'string') { if (rule[1].indexOf(key) !== -1) at[key] = T.server(at[key]); }
          else if (at[key] && typeof at[key] === 'object' && (!rule[2] || rule[2].test(key))) walk(at[key]);
        });
      })(data);
    });
    return data;
  }

  // Public answers, asked once per page.
  var requests = {};
  function getJson(path) {
    if (!requests[path]) {
      requests[path] = fetch('/api/' + path, { headers: { Accept: 'application/json' } }).then(function (response) {
        return response.json().catch(function () { return null; }).then(function (data) {
          return { ok: response.ok, status: response.status, stale: response.headers.get('X-Stale') === '1', data: inWords(path, data) };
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
        return { ok: response.ok, status: response.status, data: inWords(path, data) || {} };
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
    popular: { title: T('Popular'), compare: function (x, y) { return y.playing - x.playing || rating(y) - rating(x) || byName(x, y); } },
    'top-earning': { title: T('Top Earning'), only: function (game) { return game.earning > 0; }, compare: function (x, y) { return x.earning - y.earning; } },
    'top-rated': { title: T('Top Rated'), compare: function (x, y) { return rating(y) - rating(x) || totalVotes(y) - totalVotes(x) || byName(x, y); } },
    // Well liked by many, a different order each day.
    recommended: { title: T('Recommended'), compare: function (x, y) { return liking(y) - liking(x) || byName(x, y); } },
    recent: { title: T('Recently Added'), compare: function (x, y) { return Number(y.placeId) - Number(x.placeId); } },
    az: { title: T('A to Z'), compare: byName },
  };
  function liking(game) {
    var day = Math.floor(Date.now() / 86400000);
    return rating(game) * Math.log(3 + totalVotes(game)) * (0.6 + ((Number(game.placeId) * 7919 + day * 104729) % 1000) / 1250);
  }
  function sorted(games, sort) {
    var only = SORTS[sort].only;
    return (only ? games.filter(only) : games.slice()).sort(SORTS[sort].compare);
  }

  // ---- messages on the page ----
  function emptyState(text) { return el('div', 'empty-state', text); }

  function loadingState() {
    var box = el('div', 'loading-dots');
    box.setAttribute('role', 'status');
    box.setAttribute('aria-label', T('Loading'));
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
    close.setAttribute('aria-label', T('Close'));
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
      ? T('The game server isn\'t answering right now. This list may be out of date.')
      : T('Can\'t reach the game server right now. Try again in a few minutes.'));
    alert.setAttribute('role', 'status');
    container.insertBefore(alert, container.firstChild);
  }

  // Web Play: the page that runs a game in the browser, {0} for the game's ID.
  // Empty: there is none yet, and nothing on the site speaks of it.
  var WEB_PLAY = '';

  // Before somebody plays: one line about VPNs, until they close it.
  function vpnNote(container, before) {
    try { if (localStorage.getItem('vpn-note')) return; } catch (error) { /* shown every time then */ }
    var note = el('div', 'alert vpn-alert');
    var close = button('', 'alert-close', function () {
      note.remove();
      try { localStorage.setItem('vpn-note', 'read'); } catch (error) { /* no storage */ }
    });
    close.classList.remove('btn');
    close.setAttribute('aria-label', T('Close'));
    close.title = T('Close');
    close.appendChild(icon('close'));
    add(note, add(el('p'), T('Game servers can see your network address. Please use a VPN.'), ' ', a('/help#privacy', null, T('Read more'))), close);
    container.insertBefore(note, before || container.firstChild);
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
    cross.setAttribute('aria-label', T('Close'));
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
          button(options.yes || T('Yes'), options.className || 'btn-green', function () { answer(true); }),
          button(options.no || T('Cancel'), 'btn-secondary', function () { answer(false); }),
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
          button(T('Cancel'), 'btn-secondary', function () { answer(null); }),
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
    REPORT_REASONS.forEach(function (reason) { why.appendChild(el('option', null, T(reason))).value = reason; });
    var words = input({ rows: 4, max: 500 });
    add(form, field(T('What is wrong?'), why), field(T('Tell us more'), words));
    form.addEventListener('submit', function (event) { event.preventDefault(); });
    confirmBox({ title: T('Report {0}', name), body: form, yes: T('Send'), className: 'btn-primary' }).then(function (yes) {
      if (!yes) return;
      post('report', Object.assign({ reason: why.value, text: words.value }, what)).then(function (result) {
        feedback(result.ok ? T('Reported. Thanks.') : (result.data.error || T('That did not work.')), result.ok);
      });
    });
  }
  function reportLink(what, name, label) { return button(label || T('Report Abuse'), 'link-button report-link', function () { report(what, name); }); }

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

  // An on/off switch; saved(on) -> Promise of a result, back to how it was when that fails.
  function toggle(label, on, save) {
    var node = el('button', 'toggle');
    node.type = 'button';
    node.setAttribute('role', 'switch');
    node.setAttribute('aria-label', label);
    function draw() {
      var word = on ? T('ON') : T('OFF');
      node.textContent = word;
      node.classList.toggle('long', word.length > 4);
      node.setAttribute('aria-checked', on ? 'true' : 'false');
    }
    node.addEventListener('click', function () {
      on = !on;
      draw();
      Promise.resolve(save(on)).then(function (result) {
        if (!result || result.ok) return;
        on = !on;
        draw();
        feedback(result.data.error || T('That did not work. Try again.'));
      });
    });
    draw();
    return node;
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
    var label = total ? T('{0}% liked, {1}', Math.round((v.up / total) * 100), plural(total, 'vote', 'votes')) : T('No votes yet');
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
    card.appendChild(el('span', 'game-card-players', T('{0} Playing', number(game.playing))));
    var vote = el('span', 'game-card-vote');
    var bar = voteBar(game.placeId);
    add(vote, icon('thumb'), bar, icon('thumb', 'thumb-down'));
    card.appendChild(vote);
    // With the mouse on it: the votes in color, how many, and whose game it is.
    card.appendChild(add(el('span', 'game-card-more'), add(el('span', 'game-card-counts'), el('span', 'up'), el('span', 'down')),
      game.creator ? add(el('span', 'game-card-by'), Lang.fill(T('By {0}'), el('span', null, game.creator))) : null));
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
    if (moreHref) head.appendChild(a(moreHref, 'btn btn-primary btn-xs btn-more', moreText || T('See All')));
    return head;
  }

  // Cards that scroll sideways, an arrow at each end.
  function scroller(nodes, className) {
    var row = el('div', 'game-row' + (className ? ' ' + className : ''));
    var prev = el('button', 'scroller prev');
    var next = el('button', 'scroller next');
    prev.type = next.type = 'button';
    prev.setAttribute('aria-label', T('Scroll left'));
    next.setAttribute('aria-label', T('Scroll right'));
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
      if (!entry[0]) { nav.appendChild(el('span', 'side-heading', entry[1])); return; }
      var link = a(hrefFor(entry[0]), 'side-tab', entry[1]);
      if (entry[2]) link.appendChild(el('span', 'menu-count', entry[2]));
      if (entry[0] === current) link.setAttribute('aria-current', 'page');
      if (onPick) link.addEventListener('click', function (event) { event.preventDefault(); onPick(entry[0]); });
      nav.appendChild(link);
    });
    // On a phone the menu is a row that scrolls: the open tab is in view.
    requestAnimationFrame(function () {
      var open = nav.querySelector('[aria-current]');
      if (open && nav.scrollWidth > nav.clientWidth) nav.scrollLeft += open.getBoundingClientRect().left - nav.getBoundingClientRect().left - (nav.clientWidth - open.offsetWidth) / 2;
    });
  }

  // First, previous, page of pages, next, last. go(page) for each.
  function pager(page, pages, go) {
    var nav = el('nav', 'rbx-pager');
    nav.setAttribute('aria-label', T('Pages'));
    function arrow(name, label, target, off) {
      var node = el('button');
      node.type = 'button';
      node.setAttribute('aria-label', label);
      node.disabled = off;
      node.appendChild(icon(name));
      node.addEventListener('click', function () { go(target); });
      nav.appendChild(node);
    }
    arrow('first', T('First page'), 1, page <= 1);
    arrow('prev', T('Previous page'), page - 1, page <= 1);
    var box = el('input');
    box.type = 'number';
    box.min = '1';
    box.max = String(pages);
    box.value = String(page);
    box.setAttribute('aria-label', T('Page'));
    box.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') go(Math.min(pages, Math.max(1, parseInt(box.value, 10) || 1)));
    });
    add(nav, box, el('span', null, T('of {0}', number(pages))));
    arrow('next', T('Next page'), page + 1, page >= pages);
    arrow('last', T('Last page'), pages, page >= pages);
    return nav;
  }

  // A small menu under a button (...): entries [label, onClick|href, className].
  function moreMenu(entries, label) {
    var wrap = el('div', 'more-menu');
    var open = el('button', 'more-button');
    open.type = 'button';
    open.setAttribute('aria-label', label || T('More'));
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
    var status = el('p', null, android ? game.name : serverId || privateId ? T('Joining a server.') : T('Finding a server.'));
    var help = el('p', 'play-help hidden', android ? T('Nothing happened? You need the Radon app.') : T('Nothing happened? You need the launcher first.'));
    var get = a('/download', 'btn btn-green btn-lg hidden', android ? T('Get the app') : T('Download the launcher'));
    var inLauncher = a(link, 'btn btn-secondary hidden', T('Open the launcher'));
    add(body, spinner, status, help, get, inLauncher);
    var box = openDialog({ title: android ? T('Opening the app') : T('Starting {0}', game.name), body: body, className: 'play-dialog', buttons: [button(T('Close'), 'btn-secondary', closeDialog)] });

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
          status.textContent = data.message || T('Starting a server…');
          setTimeout(function () { ask(tries + 1); }, data.retryMs || 2000);
          return;
        }
        if (result.ok && data.ticket === null) {
          status.textContent = T('Opening the game.');
          open(link + '&launch=client');
          return;
        }
        // Without a direct way in the launcher would look for an open server.
        if (result.ok && data.ticket && data.game && (!privateId || data.game.connect)) {
          status.textContent = T('Playing as {0}.', data.name);
          open(link + '&launch=client&ticket=' + data.ticket + '&game=' + encodeURIComponent(data.game.id)
            + (data.game.connect ? '&connect=' + data.game.connect : ''));
          return;
        }
        spinner.classList.add('hidden');
        box.title.textContent = T('Couldn\'t start {0}', game.name);
        status.textContent = data.error || T('Try again in a minute.');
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
        if (root) { root.textContent = ''; root.appendChild(emptyState(T('The game server isn\'t answering. Try again in a minute.'))); }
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
  var PRESENCE_TEXT = { studio: T('In Studio'), online: T('Online'), offline: T('Offline') };
  var BC_NAMES = { BC: T('Builders Club'), TBC: T('Turbo Builders Club'), OBC: T('Outrageous Builders Club') };

  function presenceWord(person) {
    if (person.presence === 'game') return person.online && person.online.gameName ? person.online.gameName : person.gameName || T('In a game');
    return PRESENCE_TEXT[person.presence] || T('Offline');
  }

  // Your picture as you last redrew it (js/avatar.js): browsers and the edge
  // keep the old one for up to 5 minutes, so it gets a new address.
  // size: how many pixels are shown, 0 for the large one.
  var AVATAR_SIZES = [60, 100, 150, 250, 420];
  function avatarUrl(userId, size, head) {
    var drawn = null;
    try { drawn = JSON.parse(sessionStorage.getItem('avatar-drawn')); } catch (error) { drawn = null; }
    var edge = size ? sizeFrom(AVATAR_SIZES, size) : 420;
    return '/api/' + (head ? 'headshot/' : 'avatar/') + userId + (edge === (head ? 150 : 420) ? '' : '/' + edge) + (drawn && String(drawn.userId) === String(userId) ? '?v=' + Number(drawn.at) : '');
  }
  function newAvatar(userId) {
    var at = Date.now();
    try { sessionStorage.setItem('avatar-drawn', JSON.stringify({ userId: String(userId), at: at })); } catch (error) { return; }
    document.querySelectorAll('img').forEach(function (img) {
      var old = /^(\/api\/(?:avatar|headshot)\/(\d+)(?:\/\d+)?)(?:\?v=\d+)?$/.exec(img.getAttribute('src') || '');
      if (old && old[2] === String(userId)) img.src = old[1] + '?v=' + at;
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
    whenSized(box, function (pixels) { img.src = avatarUrl(userId, pixels, !whole); });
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

  // The character in 3D (js/avatar3d.js). Its scripts are big and only fetched
  // when someone asks: the page names them in <template id="avatar3d-scripts">,
  // where site/stamp.mjs keeps their addresses. -> Promise
  var loading3d = null;
  function load3d() {
    if (loading3d) return loading3d;
    window.AVATAR3D_FROM = {
      item: function (id) { return '/api/look/item/' + id; },
      asset: function (id) { return '/api/look/asset/' + id; },
      client: function (name) { return '/api/look/client/' + name; },
    };
    var from = $('avatar3d-scripts');
    loading3d = Array.from(from ? from.content.querySelectorAll('script') : []).reduce(function (before, one) {
      return before.then(function () {
        return new Promise(function (resolve, reject) {
          var script = el('script');
          script.src = one.getAttribute('src');
          script.onload = resolve;
          script.onerror = function () { script.remove(); reject(new Error('not loaded')); };
          document.head.appendChild(script);
        });
      });
    }, Promise.resolve());
    loading3d.catch(function () { loading3d = null; });
    return loading3d;
  }

  // Turns with the mouse or a finger on it.
  function turnable(canvas, view) {
    var from = null;
    canvas.addEventListener('pointerdown', function (event) { from = event.clientX; canvas.setPointerCapture(event.pointerId); });
    canvas.addEventListener('pointermove', function (event) {
      if (from === null) return;
      view.rotateBy((event.clientX - from) * 0.012);
      from = event.clientX;
    });
    ['pointerup', 'pointercancel'].forEach(function (type) { canvas.addEventListener(type, function () { from = null; }); });
  }

  // Builders Club beside a name: 2017's own picture when the game server has it
  // (class has-club on <html>), else a hat and its letters. small: only the hat.
  function bcTag(tier, small) {
    if (!BC_NAMES[tier]) return null;
    var tag = add(el('span', 'bc-tag bc-' + tier.toLowerCase() + (small ? ' small' : '')), icon(tier.toLowerCase()), small ? null : el('b', null, tier));
    tag.title = BC_NAMES[tier];
    tag.setAttribute('role', 'img');
    tag.setAttribute('aria-label', BC_NAMES[tier]);
    return tag;
  }

  function adminTag() { return el('span', 'admin-tag', T('Admin')); }

  // The Robux sign. The real one is a picture only the game server has
  // (/api/art, class has-art on <html>); without it, "R$" in a ring.
  function findArt() {
    [['art', 'robux.svg'], ['club', 'club/bc.svg']].forEach(function (one) {
      var probe = new Image();
      function found(yes) {
        document.documentElement.classList.toggle('has-' + one[0], yes);
        try { localStorage.setItem('rbx2017.' + one[0], yes ? '1' : ''); } catch (error) { /* asked again on the next page */ }
      }
      probe.onload = function () { found(true); };
      probe.onerror = function () { found(false); };
      probe.src = '/api/art/' + one[1];
    });
  }

  // One of the website's badges; a trophy where the server has no picture of it.
  function badgePicture(key) {
    var img = el('img', 'site-badge');
    img.alt = '';
    img.addEventListener('error', function () { img.replaceWith(add(el('span', 'site-badge no-picture'), icon('trophy'))); });
    img.src = '/api/art/badges/' + encodeURIComponent(key) + '.svg';
    return img;
  }

  function rbxBadge(size) {
    var badge = el('span', 'rbx-badge' + (size ? ' ' + size : ''), 'R$');
    badge.setAttribute('aria-hidden', 'true');
    return badge;
  }

  // A price as the site shows one: the ROBUX mark and a green number.
  function priceNode(price, className) {
    if (price) return robuxNode(price, className);
    var node = el('span', 'item-price' + (className ? ' ' + className : ''), price === 0 ? T('Free') : T('Off Sale'));
    if (price !== 0) node.classList.add('off-sale');
    return node;
  }

  // An amount of ROBUX (a balance, a value): 0 stays 0.
  function robuxNode(amount, className) {
    var said = el('span', null, number(amount));
    said.setAttribute('aria-label', 'R$ ' + number(amount));
    return add(el('span', 'item-price' + (className ? ' ' + className : '')), rbxBadge('small'), said);
  }

  // ---- the bar's search: "x" in Games / Players / Catalog / Groups, the page's own kind first ----
  var SEARCH_IN = [
    [T('Games'), function (q) { return '/games?q=' + encodeURIComponent(q); }],
    [T('Players'), function (q) { return '/users/friends?q=' + encodeURIComponent(q.replace(/[^A-Za-z0-9_]/g, '')); }],
    [T('Catalog'), function (q) { return '/catalog?keyword=' + encodeURIComponent(q); }],
    [T('Groups'), function (q) { return '/groups?q=' + encodeURIComponent(q); }],
    [T('Library'), function (q) { return '/develop/library?search=' + encodeURIComponent(q); }],
  ];

  var SEARCH_FIRST = { catalog: T('Catalog'), item: T('Catalog'), inventory: T('Catalog'), friends: T('Players'), profile: T('Players'), groups: T('Groups'), group: T('Groups'), library: T('Library'), 'library-item': T('Library') };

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
        add(option, Lang.fill(T('Search “{0}” in {1}'), el('b', null, q), kind[0]));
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
    ['home', T('Home'), function () { return '/home'; }],
    ['person', T('Profile'), function (me) { return profileUrl(me.account.userId); }],
    ['mail', T('Messages'), function () { return '/my/messages'; }, 'nav-messages'],
    ['people', T('Friends'), function () { return '/users/friends'; }, 'nav-friends'],
    ['chat', T('Chat'), function () { return '/chat'; }, 'nav-chat', 'radon-only'],
    ['avatar', T('Avatar'), function () { return '/my/avatar'; }],
    ['bag', T('Inventory'), function (me) { return '/users/' + me.account.userId + '/inventory'; }],
    ['trade', T('Trade'), function () { return '/my/trades'; }, 'nav-trades'],
    ['groups', T('Groups'), function () { return '/groups'; }],
    ['forum', T('Forum'), function () { return '/forum'; }],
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
      var item = el('li', 'nav-' + entry[0] + (entry[4] ? ' ' + entry[4] : ''));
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
    col.appendChild(a('/membership', 'btn btn-primary left-col-bc', me.membership ? T('Builders Club') : T('Upgrade Now')));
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

  // ---- the bar's right side: notifications, ROBUX and the gear ----
  function headerButton(name, label) {
    var node = el('button', 'header-icon');
    node.type = 'button';
    node.setAttribute('aria-label', label);
    node.title = label;
    node.setAttribute('aria-haspopup', 'true');
    node.appendChild(icon(name));
    return node;
  }

  function headerLogin() {
    var form = el('form', 'header-login');
    form.noValidate = true;
    function field(label, type, autocomplete) {
      var box = input({ type: type, max: type === 'password' ? 200 : 20, placeholder: label, label: label, autocomplete: autocomplete });
      box.spellcheck = false;
      box.autocapitalize = 'off';
      return form.appendChild(box);
    }
    var name = field(T('Username'), 'text', 'username');
    var password = field(T('Password'), 'password', 'current-password');
    var go = form.appendChild(button(T('Log In'), 'btn-green'));
    go.type = 'submit';
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var who = name.value.trim();
      if (!who) { name.focus(); return; }
      if (!password.value) { password.focus(); return; }
      go.disabled = true;
      post('login', { name: who, password: password.value }).then(function (result) {
        if (result.ok) { storeMe(null); location.href = '/home'; return; }
        go.disabled = false;
        // A second step needs the log-in page.
        if (result.data && result.data.twoStep) {
          try { sessionStorage.setItem('login-step', JSON.stringify(result.data)); } catch (error) { /* then they type it again */ }
          location.href = '/login';
          return;
        }
        feedback((result.data && result.data.error) || T('That did not work. Try again.'));
        password.select();
      });
    });
    return form;
  }

  function renderHeaderAccount(me) {
    var box = $('header-account');
    renderLeftCol(me);
    if (!box) return;
    box.textContent = '';
    if (!me || me.offline) return;
    if (!me.account) {
      var page = document.body.dataset.page;
      // The front page has the two fields right in the bar (narrow: the link).
      if (page === 'home') { box.appendChild(headerLogin()); box.classList.add('with-login'); }
      if (page !== 'signup') box.appendChild(a('/signup', 'header-link', T('Sign Up')));
      if (page !== 'login') box.appendChild(a(page === 'home' || page === 'signup' ? '/login' : loginUrl(), 'header-link', T('Log In')));
      return;
    }
    var name = a(profileUrl(me.account.userId), 'header-name', me.account.name);
    box.appendChild(name);

    var bellWrap = el('div', 'header-item');
    var bell = headerButton('bell', T('Notifications'));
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
      add(money, rbxBadge('white'), el('span', null, short(me.robux.balance)));
      add(moneyWrap, money, popover(money, function (list) {
        add(list, a('/robux', null, number(me.robux.balance) + ' ROBUX'), a('/my/transactions', null, T('Transactions')), a('/robux', null, T('Earn ROBUX')), a('/membership', null, T('Builders Club')));
      }, 'menu-list'));
      box.appendChild(moneyWrap);
    }

    var gearWrap = el('div', 'header-item');
    var gear = headerButton('cog', T('Settings'));
    add(gearWrap, gear, popover(gear, function (list) {
      add(list, a('/my/account', null, T('Settings')), a('/help', null, T('Help')), a('/download', null, T('Download')));
      var out = el('button', null, T('Log Out'));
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
    list.appendChild(el('div', 'notifications-head', T('Notifications')));
    var body = el('div', 'notifications-body');
    var want = (counts && counts.notices) || {};
    body.appendChild(loadingState());
    list.appendChild(body);
    Promise.all([call('GET', 'friends/all'), call('GET', 'talk/messages?folder=inbox&page=1'), call('GET', 'talk/chat'),
      want.trades !== false && counts && counts.trades ? call('GET', 'trades?kind=inbound') : { ok: false }]).then(function (all) {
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
      (want.friends !== false && all[0].ok && all[0].data.incoming || []).slice(0, 10).forEach(function (person) {
        var line = row(person, T('wants to be your friend.'), profileUrl(person.userId));
        var buttons = el('div', 'notification-buttons');
        ['accept', 'decline'].forEach(function (verb) {
          buttons.appendChild(button(verb === 'accept' ? T('Accept') : T('Ignore'), (verb === 'accept' ? 'btn-primary' : 'btn-secondary') + ' btn-xs', function () {
            call('POST', 'friends/' + verb, { userId: String(person.userId) }).then(function (result) {
              buttons.textContent = '';
              buttons.appendChild(el('span', 'text-secondary', result.ok ? (verb === 'accept' ? T('You are friends now.') : T('Ignored.')) : (result.data.error || T('That did not work.'))));
              refreshCounts();
              if (result.ok) document.dispatchEvent(new Event('friends-changed'));
            });
          }));
        });
        line.lastChild.after(buttons);
        line.classList.add('has-buttons');
      });
      (want.messages !== false && all[1].ok && all[1].data.messages || []).filter(function (m) { return !m.read && !m.mine; }).slice(0, 5).forEach(function (m) {
        row(m.from, T('sent you a message: {0}', m.subject), '/my/messages?m=' + m.id, m.at);
      });
      (want.messages !== false && all[2].ok && all[2].data.conversations || []).filter(function (c) { return c.unread && c.last; }).slice(0, 5).forEach(function (c) {
        row({ userId: c.last.from, name: c.last.name }, T('in chat: {0}', c.last.text), '/chat?c=' + c.id, c.last.at);
      });
      (all[3].ok && all[3].data.trades || []).slice(0, 5).forEach(function (trade) {
        row(trade.from, T('sent you a trade.'), '/my/trades', trade.created);
      });
      if (!rows) body.appendChild(el('p', 'notifications-none', all[0].ok ? T('Nothing new.') : (all[0].data.error || T('Could not load these.'))));
    });
  }

  // Unread chats, messages and friend requests, in the column and on the bell.
  var counts = null;
  function showCounts(next) {
    counts = next;
    var want = next.notices || {};
    var total = (want.messages === false ? 0 : (next.chat || 0) + (next.messages || 0)) + (want.friends === false ? 0 : next.friendRequests || 0) + (want.trades === false ? 0 : next.trades || 0);
    var bell = $('bell-count');
    if (bell) { bell.textContent = total > 99 ? '99+' : String(total); bell.classList.toggle('hidden', !total); }
    [['friends', next.friendRequests], ['messages', next.messages], ['chat', next.chat], ['trades', next.trades]].forEach(function (pair) {
      var node = $('nav-' + pair[0]);
      if (node) { node.textContent = pair[1] > 99 ? '99+' : String(pair[1] || 0); node.classList.toggle('hidden', !pair[1]); }
    });
    var dock = $('dock-count');
    if (dock) { dock.textContent = String(next.chat || 0); dock.classList.toggle('hidden', !next.chat || want.messages === false); }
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
    slot.setAttribute('aria-label', T('Advertisement'));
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
        img.alt = ad.title || T('Advertisement');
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
        slot.appendChild(add(el('span', 'spot-note'), el('span', null, T('Advertisement')), reportLink({ about: 'ad', id: String(ad.id) }, ad.title || T('this ad'), T('Report'))));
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
    $: $, el: el, add: add, a: a, icon: icon, button: button, field: field, input: input, checkLine: checkLine, toggle: toggle,
    number: number, short: short, plural: plural, buyerRule: buyerRule, slug: slug, whenText: whenText, dayText: dayText, shortDate: shortDate,
    gameUrl: gameUrl, profileUrl: profileUrl, loginUrl: loginUrl, thumbUrl: thumbUrl, coverFor: coverFor,
    getJson: getJson, call: call, post: post,
    votes: votes, loadGames: loadGames, loadVotes: loadVotes, gamesWithVotes: gamesWithVotes, SORTS: SORTS, sorted: sorted,
    voteBar: voteBar, paintBar: paintBar, gameThumb: gameThumb, gameCard: gameCard, gameRow: gameRow, gameGrid: gameGrid, skeletonCards: skeletonCards,
    sectionHead: sectionHead, scroller: scroller, pageTabs: pageTabs, sideMenu: sideMenu, pager: pager, moreMenu: moreMenu, popover: popover,
    report: report, reportLink: reportLink, emptyState: emptyState, loadingState: loadingState, feedback: feedback, offlineAlert: offlineAlert, vpnNote: vpnNote,
    openDialog: openDialog, closeDialog: closeDialog, confirmBox: confirmBox, promptBox: promptBox,
    play: play, loadMe: loadMe, storeMe: storeMe, refreshMe: refreshMe, safeNext: safeNext, signedInOnly: signedInOnly, logOut: logOut,
    presenceWord: presenceWord, avatarPicture: avatarPicture, avatarUrl: avatarUrl, newAvatar: newAvatar, whenSized: whenSized, sizeFrom: sizeFrom, personPicture: personPicture, bcTag: bcTag, adminTag: adminTag, BC_NAMES: BC_NAMES,
    load3d: load3d, turnable: turnable,
    rbxBadge: rbxBadge, badgePicture: badgePicture, priceNode: priceNode, robuxNode: robuxNode, showCounts: showCounts, refreshCounts: refreshCounts,
    adSlot: adSlot, pages: pages, DISCORD: DISCORD, WEB_PLAY: WEB_PLAY,
  };

  window.Lang.page(document.body);
  findArt();
  fillSearch();
  navToggle();
  placeAds();
  loadMe().then(function (me) {
    if (moderationGate(me)) return;
    renderHeaderAccount(me);
    if (me && me.account && !me.moderation) refreshCounts();
  });

  // The 404 page's Go back button.
  var back = $('go-back');
  if (back) back.addEventListener('click', function () { if (history.length > 1) history.back(); else location.href = '/'; });
})();
