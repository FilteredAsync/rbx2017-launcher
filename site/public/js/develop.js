// The Develop page (/develop): what you made, what it earns, and one game's
// numbers, passes, developer products and settings.
//   /develop                     your games; ?view=shirts, decals... for the
//                                other kinds (js/develop-creations.js)
//   /develop?view=groups          what your groups made
//   /develop?view=revenue         ROBUX from everything you sell
//   /develop?game=<placeId>       a game's overview; &view=analytics|passes|products|settings
// range=1d|7d|30d|90d, or from= and to= (days), on the pages with numbers.
// The Library (/develop/library) and an item's settings (/develop/configure)
// are pages of their own. The data is lib/creator.js's /api/creator/...;
// charts are in js/develop-charts.js, the pass and product dialogs in
// js/develop-items.js.
(function () {
  'use strict';

  var R = window.Rbx;
  var C = window.DevelopCharts;
  var Items = window.DevelopItems;
  var Promos = window.DevelopPromos;
  var Creations = window.DevelopCreations;
  var Store = window.DevelopStore;
  var el = R.el;
  var add = R.add;
  var number = R.number;
  var root = null;

  var DAY = 24 * 3600 * 1000;
  var RANGES = [['1d', T('Past day')], ['7d', T('7 days')], ['30d', T('30 days')], ['90d', T('90 days')]];
  var BEFORE = { '1d': T('the day before'), '7d': T('the 7 days before'), '30d': T('the 30 days before'), '90d': T('the 90 days before') };
  var VIEWS = { overview: T('Overview'), analytics: T('Analytics'), passes: T('Passes'), products: T('Developer products'), settings: T('Settings') };
  var LIVE_MS = 60 * 1000; // the game server counts players once a minute

  // Our own icons on a 24 x 24 grid, drawn as lines like the site's.
  var ICONS = {
    overview: 'M4 4.5h7v8.5H4zM13 4.5h7v5h-7zM13 11.5h7v8h-7zM4 15h7v4.5H4z',
    analytics: 'M4 4v16h16M8 16v-4M12 16V8M16 16v-6',
    passes: 'M3.5 7h17v3.2a1.9 1.9 0 0 0 0 3.6V17h-17v-3.2a1.9 1.9 0 0 0 0-3.6zM14.5 7v2M14.5 11v2M14.5 15v2',
    products: 'M12 3.5l7.5 4.2v8.6L12 20.5l-7.5-4.2V7.7zM4.5 7.7L12 12l7.5-4.3M12 12v8.5',
    settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.7a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6zM9 14.7a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6z',
    back: 'M14.5 5.5L8 12l6.5 6.5',
    swap: 'M8 9.5L12 5l4 4.5M8 14.5l4 4.5 4-4.5',
    up: 'M12 19V5.5M6 11.5l6-6 6 6',
    down: 'M12 5v13.5M6 12.5l6 6 6-6',
    calendar: 'M4 6h16v14H4zM4 10.5h16M8 3.5V7M16 3.5V7',
    again: 'M19.5 12a7.5 7.5 0 1 1-2.3-5.4L20 9.2M20 4.5v4.7h-4.7',
    out: 'M13.5 5H19v5.5M19 5l-8.5 8.5M16 14.5V19H5V8h4.5',
  };

  function icon(name) {
    var svg = C.svgNode('svg', 'c-icon', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
    svg.appendChild(C.svgNode('path', null, { d: ICONS[name] }));
    return svg;
  }

  // ---- words and numbers ----
  function money(value) { return 'R$ ' + number(value); }
  function percent(share) { return share > 0 && share < 0.01 ? T('under 1%') : Math.round(share * 100) + '%'; }
  function minutes(value) {
    var n = Number(value) || 0;
    if (n < 10 && n !== Math.round(n)) return T('{0} min', n);
    if (n < 90) return T('{0} min', Math.round(n));
    return T('{0} h {1} min', Math.floor(n / 60), Math.round(n % 60));
  }
  function utcDay(t) { return C.when(t, 'day'); }
  function today() { return new Date().toISOString().slice(0, 10); }

  function ago(iso) {
    var days = Math.floor((Date.now() - Date.parse(iso)) / DAY);
    if (!(days >= 0)) return '';
    if (days === 0) return new Date(iso).toDateString() === new Date().toDateString() ? T('Today') : T('Yesterday');
    if (days === 1) return T('Yesterday');
    if (days < 14) return T('{0} days ago', days);
    return R.dayText(iso);
  }

  // "Today, 9:26 AM", "Dec 22, 4:35 PM"
  function stamp(iso) {
    var date = new Date(iso);
    var day = Math.round((new Date(date).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / DAY);
    var time = date.toLocaleTimeString(Lang.locale, { hour: 'numeric', minute: '2-digit' });
    return ({ '-1': T('Yesterday'), 0: T('Today'), 1: T('Tomorrow') }[day] || C.dayHere(iso)) + ', ' + time;
  }

  // The change against the time before: an arrow and a percentage, or null
  // when there is nothing fair to compare with.
  function changeOf(now, before) {
    if (!(before > 0) || now === null || now === undefined) return null;
    return (now - before) / before;
  }
  function changeNode(change, words) {
    if (change === null) return null;
    var rounded = Math.round(change * 100);
    var node = el('span', 'c-change ' + (rounded > 0 ? 'up' : rounded < 0 ? 'down' : 'same'));
    if (rounded !== 0) node.appendChild(icon(rounded > 0 ? 'up' : 'down'));
    node.appendChild(document.createTextNode(rounded === 0 ? T('No change') : number(Math.abs(rounded)) + '%'));
    var said = rounded === 0 ? T('The same as {0}', words) : rounded > 0 ? T('More than {0}', words) : T('Less than {0}', words);
    node.title = said;
    node.appendChild(el('span', 'sr-only', ', ' + said));
    return node;
  }

  // ---- addresses ----
  function parse() {
    var query = new URLSearchParams(location.search);
    var game = /^\d{1,15}$/.test(query.get('game') || '') ? query.get('game') : null;
    var view = query.get('view') || '';
    var from = query.get('from');
    var to = query.get('to');
    var isDay = function (value) { return /^\d{4}-\d\d-\d\d$/.test(value || '') && !isNaN(Date.parse(value)); };
    var at = {
      game: game,
      // ?View=11 is how 2017's links name a kind.
      view: game ? (VIEWS[view] ? view : 'overview') : (view === 'revenue' || view === 'groups' ? view : Creations.viewOf(view || query.get('View')) || 'games'),
      range: RANGES.some(function (entry) { return entry[0] === query.get('range'); }) ? query.get('range') : null,
    };
    if (isDay(from) && isDay(to) && from <= to) { at.from = from; at.to = to; at.range = null; }
    return at;
  }

  function address(at) {
    var query = new URLSearchParams();
    if (at.game) query.set('game', at.game);
    if (at.view && at.view !== 'overview' && at.view !== 'games') query.set('view', at.view);
    if (at.from) { query.set('from', at.from); query.set('to', at.to); } else if (at.range) query.set('range', at.range);
    var text = query.toString();
    return '/develop' + (text ? '?' + text : '');
  }

  // What to ask the server for: the chosen range, or the page's usual one.
  function rangeQuery(at, usual) {
    return at.from ? 'from=' + at.from + '&to=' + at.to : 'range=' + (at.range || usual);
  }

  // ---- moving between views without loading the page again ----
  var current = null;
  var cleanups = []; // timers of the view on screen
  var guard = null; // settings with unsaved changes: () -> Promise<may leave>
  var account = null; // who is signed in
  var myRobux = 0; // the visitor's ROBUX, for the run dialog
  var held = null; // the same view's last content, dimmed while another time range loads

  function later(stop) { cleanups.push(stop); }

  function go(at, replace) {
    history[replace ? 'replaceState' : 'pushState'](null, '', address(at));
    show();
  }

  function mayLeave() { return guard ? guard() : Promise.resolve(true); }

  function follow(event) {
    var link = event.target.closest('a[href="/develop"], a[href^="/develop?"]');
    if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    mayLeave().then(function (yes) {
      if (!yes) return;
      guard = null;
      history.pushState(null, '', link.getAttribute('href'));
      show();
      if (window.scrollY > 200) window.scrollTo(0, 0);
    });
  }

  // ---- asking, with the last answers kept so views open at once ----
  var kept = {};
  function ask(path) {
    return R.call('GET', path).then(function (result) {
      if (result.status === 401) { location.href = R.loginUrl(); return new Promise(function () {}); }
      if (result.ok) kept[path] = result.data;
      return result;
    });
  }

  var share = 0.7;
  var games = null; // the last creator/games answer
  function loadGames() {
    return ask('creator/games').then(function (result) {
      if (result.ok) { games = result.data; share = Number.isFinite(games.share) ? games.share : 0.7; }
      return result;
    });
  }

  // ---- small parts ----
  function panel(className) { return el('section', 'c-panel' + (className ? ' ' + className : '')); }

  function problem(result, again) {
    var box = panel('c-problem');
    box.appendChild(el('p', null, result.status === 502 || result.status === 503 ? T('The game server isn\'t answering. Try again in a minute.') : result.data.error || T('Something went wrong.')));
    if (again) box.appendChild(R.button(T('Try again'), 'btn-secondary btn-sm', again));
    return box;
  }

  function waiting() {
    var box = el('div', 'c-waiting');
    box.appendChild(R.loadingState());
    return box;
  }

  // A game's square picture, or the first letter of its name.
  function gamePicture(game, className) {
    var box = el('span', 'c-picture' + (className ? ' ' + className : ''));
    var letter = function () { box.textContent = (String(game.name).replace(/^\s*(?:[[(][^\])]*[\])]\s*)+/, '') || '?').charAt(0).toUpperCase(); };
    if (game.thumbnail === null || game.thumbnail === undefined) { letter(); return box; }
    var img = el('img');
    img.alt = '';
    img.addEventListener('error', letter);
    img.src = '/api/creator/game-icon/' + game.placeId + '?v=' + encodeURIComponent(game.thumbnail);
    box.appendChild(img);
    return box;
  }

  // The page a sale belongs to: a pass, a product, or the game's own price.
  function pageOf(kind) { return { pass: 'passes', access: 'settings' }[kind] || 'products'; }

  function itemPicture(item, className) {
    var box = el('span', 'c-picture item' + (className ? ' ' + className : ''));
    var none = function () { box.textContent = ''; box.appendChild(icon(pageOf(item.kind))); };
    if (!item.icon) { none(); return box; }
    var img = el('img');
    img.alt = '';
    img.addEventListener('error', none);
    img.src = item.icon;
    box.appendChild(img);
    return box;
  }

  function state(game) {
    var open = game.enabled && game.access === 'public';
    var node = el('span', 'c-state' + (open ? ' on' : ''), !game.enabled ? T('Turned off') : open ? T('Public') : T('Private'));
    if (!game.enabled) node.title = T('Turned off by an admin');
    return node;
  }

  // One of a few: picker(label, [[value, text]], value, changed()) -> node.value
  function picker(label, options, value, changed) {
    var node = el('div', 'c-picker');
    node.setAttribute('role', 'radiogroup');
    node.setAttribute('aria-label', label);
    var buttons = options.map(function (option) {
      var one = el('button', null, option[1]);
      one.type = 'button';
      one.setAttribute('role', 'radio');
      one.addEventListener('click', function () { set(option[0]); one.focus(); changed(); });
      one.addEventListener('keydown', function (event) {
        var step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        buttons[(buttons.indexOf(one) + step + buttons.length) % buttons.length].click();
      });
      node.appendChild(one);
      return one;
    });
    function set(next) {
      node.value = next;
      buttons.forEach(function (one, i) {
        var on = options[i][0] === next;
        one.setAttribute('aria-checked', on ? 'true' : 'false');
        one.tabIndex = on ? 0 : -1;
      });
    }
    set(value);
    return node;
  }

  // A switch: toggle(label, on, change(on) -> Promise<ok>|undefined).
  function toggle(label, on, change) {
    var node = el('button', 'c-switch');
    node.type = 'button';
    node.setAttribute('role', 'switch');
    node.setAttribute('aria-label', label);
    node.set = function (value) { node.setAttribute('aria-checked', value ? 'true' : 'false'); node.on = value; };
    node.set(on);
    node.addEventListener('click', function () {
      if (node.busy) return;
      var next = !node.on;
      node.set(next);
      var done = change(next);
      if (!done) return;
      node.busy = true;
      done.then(function (ok) { node.busy = false; if (!ok) node.set(!next); });
    });
    return node;
  }

  // Past day, 7, 30, 90 days and (on request) any days.
  function rangePicker(at, usual, custom) {
    var box = el('div', 'c-range');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', T('Time'));
    RANGES.forEach(function (entry) {
      var on = !at.from && (at.range || usual) === entry[0];
      var link = R.a(address({ game: at.game, view: at.view, range: entry[0] }), null, entry[1]);
      if (on) link.setAttribute('aria-current', 'true');
      box.appendChild(link);
    });
    if (!custom) return box;
    var wrap = el('div', 'c-range-custom');
    var open = el('button', null, at.from ? utcDay(at.from + 'T00:00:00Z') + (at.to === at.from ? '' : ' ' + T('to {0}', utcDay(at.to + 'T00:00:00Z'))) : T('Custom'));
    open.type = 'button';
    open.setAttribute('aria-haspopup', 'true');
    if (at.from) open.setAttribute('aria-current', 'true');
    var list = R.popover(open, function (pop) {
      var form = el('form', 'form');
      var from = R.input({ type: 'date', value: at.from || new Date(Date.now() - 13 * DAY).toISOString().slice(0, 10) });
      var to = R.input({ type: 'date', value: at.to || today() });
      from.max = to.max = today();
      from.required = to.required = true;
      var use = R.button(T('Show'), 'btn-primary btn-sm btn-block');
      use.type = 'submit';
      add(form, R.field(T('From date'), from), R.field(T('To date'), to), use);
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        var days = [from.value, to.value].sort();
        if (days[0]) go({ game: at.game, view: at.view, from: days[0], to: days[1] });
      });
      pop.appendChild(form);
    }, 'c-dates');
    add(wrap, open, list);
    box.appendChild(wrap);
    return box;
  }

  function viewHead(title) {
    var head = el('div', 'c-head');
    head.appendChild(el('h1', null, title));
    for (var i = 1; i < arguments.length; i++) if (arguments[i]) head.appendChild(arguments[i]);
    return head;
  }

  function panelHead(title, more) {
    var head = el('div', 'c-panel-head');
    head.appendChild(el('h2', null, title));
    if (more) head.appendChild(more);
    return head;
  }

  // table([[label, className]...], rows of cells) -> node in a scrolling box
  function table(columns, rows, className) {
    var wrap = el('div', 'c-scroll');
    var node = el('table', 'c-table' + (className ? ' ' + className : ''));
    var head = el('tr');
    columns.forEach(function (column) {
      var cell = el('th', column[1] || null, column[0]);
      cell.scope = 'col';
      head.appendChild(cell);
    });
    add(node, add(el('thead'), head));
    var body = el('tbody');
    rows.forEach(function (row) { body.appendChild(row); });
    add(wrap, add(node, body));
    return wrap;
  }

  function cell(content, className) {
    var node = el('td', className || null);
    if (content === null || content === undefined) return node;
    if (typeof content === 'object') node.appendChild(content);
    else node.textContent = String(content);
    return node;
  }

  function figure(label, value, more) {
    var box = el('div', 'c-figure');
    add(box, el('span', 'c-label', label), el('b', 'c-value', value));
    if (more) box.appendChild(more);
    return box;
  }

  // ---- what you made: the lists are in js/develop-creations.js ----
  function creationsView(at, turn) {
    // Draws an answer into body, or what is wrong with it. The last answer is
    // drawn at once, and again only when the new one differs. fresh: only the
    // new one counts.
    function draws(load, path, body, draw, fresh) {
      var before = fresh ? null : kept[path];
      if (before) draw(before);
      else if (!fresh) body.appendChild(waiting());
      load(path).then(function (result) {
        if (turn !== shown) return;
        if (result.ok) { if (!before || JSON.stringify(before) !== JSON.stringify(result.data)) draw(result.data); return; }
        if (before || fresh) return;
        body.textContent = '';
        body.appendChild(problem(result, show));
      });
    }
    Creations.show(root, at.view, {
      ask: function (path, body, draw, fresh) { draws(ask, path, body, draw, fresh); },
      games: function (body, draw) {
        draws(loadGames, 'creator/games', body, draw);
        if (at.view !== 'games') return;
        var timer = setInterval(function () {
          if (document.hidden) return;
          loadGames().then(function (result) { if (turn === shown && result.ok && !body.querySelector('[aria-expanded="true"]')) draw(result.data); });
        }, LIVE_MS);
        later(function () { clearInterval(timer); });
      },
      ads: function (main) { adsView(main, turn); },
      promote: promote,
    });
  }

  // The dialog for an ad, filled in; then your ads.
  function promote(kind, id) {
    Promos.open({ games: games ? games.games : [], sizes: adSizes, target: { kind: kind, id: String(id) }, onSaved: function () { go({ view: 'ads' }); } });
  }

  function payoutText(next) {
    var at = Date.parse(next.at);
    return money(next.amount) + ', ' + (at <= Date.now() + 60000 ? T('any minute now') : stamp(next.at));
  }

  // ---- one game: its menu, then the view ----
  function gameLayout(at, game) {
    var layout = el('div', 'c-layout');
    var side = el('aside', 'c-side');
    var back = R.a('/develop', 'c-back');
    add(back, icon('back'), T('All games'));

    var head = el('div', 'c-game');
    var words = el('div', 'c-game-words');
    add(words, el('b', null, game.name), state(game));
    add(head, gamePicture(game, 'big'), words);
    var others = games ? games.games.filter(function (other) { return other.placeId !== game.placeId; }) : [];
    if (others.length) {
      var swap = el('button', 'c-swap');
      swap.type = 'button';
      swap.setAttribute('aria-label', T('Another game'));
      swap.title = T('Another game');
      swap.setAttribute('aria-haspopup', 'true');
      swap.appendChild(icon('swap'));
      add(head, swap, R.popover(swap, function (list) {
        others.forEach(function (other) {
          var link = R.a(address({ game: other.placeId, view: at.view, range: at.range }), 'c-other');
          add(link, gamePicture(other), el('span', null, other.name));
          list.appendChild(link);
        });
      }, 'menu-list c-others'));
    }

    var menu = el('nav', 'c-menu');
    menu.setAttribute('aria-label', game.name);
    [[null, ['overview', 'analytics']], [T('Monetization'), ['passes', 'products']], [T('Configure'), ['settings']]].forEach(function (group) {
      var list = el('div', 'c-menu-group');
      if (group[0]) list.appendChild(el('span', 'c-menu-label', group[0]));
      group[1].forEach(function (view) {
        var link = R.a(address({ game: game.placeId, view: view, range: at.range, from: at.from, to: at.to }));
        add(link, icon(view), VIEWS[view]);
        if (view === at.view) link.setAttribute('aria-current', 'page');
        list.appendChild(link);
      });
      menu.appendChild(list);
    });
    if (game.enabled) {
      var page = R.a(R.gameUrl(game), 'c-gamepage');
      add(page, icon('out'), T('Game page'));
      menu.appendChild(add(el('div', 'c-menu-group last'), page));
    }
    var main = el('div', 'c-main');
    add(side, back, head, menu);
    add(layout, side, main);
    root.textContent = '';
    root.appendChild(layout);
    // On phones the menu is a row that scrolls: keep the chosen one in sight.
    var chosen = menu.querySelector('[aria-current]');
    if (chosen && menu.scrollWidth > menu.clientWidth) menu.scrollLeft = chosen.offsetLeft - 24;
    return main;
  }

  function gameView(at, turn) {
    // The list names the game and its neighbours in the menu.
    var known = games && games.games.filter(function (game) { return game.placeId === at.game; })[0];
    if (!known) {
      root.textContent = '';
      root.appendChild(waiting());
      loadGames().then(function (result) {
        if (turn !== shown) return;
        root.textContent = '';
        if (!result.ok) { root.appendChild(problem(result, show)); return; }
        if (result.data.games.some(function (game) { return game.placeId === at.game; })) { show(); return; }
        var box = panel('c-problem');
        add(box, el('p', null, T('That is not one of your games.')), R.a('/develop', 'btn btn-secondary btn-sm', T('All games')));
        root.appendChild(box);
      });
      return;
    }
    document.title = Lang.title(known.name + ' - Develop - Radon');
    var main = gameLayout(at, known);
    if (at.view === 'overview') overview(at, turn, main);
    else if (at.view === 'analytics') analytics(at, turn, main);
    else if (at.view === 'settings') settings(at, turn, main, known);
    else itemsView(at, turn, main);
  }

  function hold(body) {
    if (!held) { body.appendChild(waiting()); return; }
    body.appendChild(held);
    body.classList.add('c-dim');
  }

  // Numbers for a view: what was kept is drawn at once (or what was there
  // stays, dimmed), then the fresh answer.
  function numbers(path, turn, body, draw) {
    var old = kept[path];
    if (old) draw(old);
    else hold(body);
    ask(path).then(function (result) {
      if (turn !== shown) return;
      body.classList.remove('c-dim');
      if (result.ok) {
        if (!old || JSON.stringify(old) !== JSON.stringify(result.data)) { body.textContent = ''; draw(result.data); }
        return;
      }
      if (!old) { body.textContent = ''; body.appendChild(problem(result, show)); }
    });
  }

  // ---- what a game earned: the owner's part of each sale ----
  // The server's totals.robux and series.robux are what players paid, all of
  // it; sales have the owner's part. `earned` fields are used when it sends them.
  function earnings(data) {
    var known = Number.isFinite(data.totals.earned);
    var sold = data.sales.reduce(function (sum, sale) { return sum + sale.robux; }, 0);
    var perDay = data.series.length > 0 && Number.isFinite(data.series[0].earned);
    return {
      value: known ? data.totals.earned : sold,
      // Without it, what players paid stands in for the change: fair while the
      // part is its usual share, not when sales that pay the owner nothing are in there.
      change: known ? changeOf(data.totals.earned, data.totals.earnedPrev) : sold >= data.totals.robux * 0.6 ? changeOf(data.totals.robux, data.totals.robuxPrev) : null,
      points: data.series.map(function (point) { return { t: point.t, v: perDay ? point.earned : point.robux }; }),
      chart: perDay ? T('ROBUX earned') : T('ROBUX spent by players'),
    };
  }

  function measures(data) {
    var totals = data.totals;
    var earned = earnings(data);
    var series = function (key) { return data.series.map(function (point) { return { t: point.t, v: point[key] }; }); };
    // A game made halfway through the time before has no fair comparison.
    // Neither has the time before counting began.
    var fair = data.range.compare !== false && !(Date.parse(data.game.createdAt) > 2 * Date.parse(data.range.from) - Date.parse(data.range.to));
    var against = function (now, before) { return fair ? changeOf(now, before) : null; };
    return {
      visits: { label: T('Visits'), value: number(totals.visits), change: against(totals.visits, totals.visitsPrev), points: series('visits'), kind: 'columns', format: function (v) { return R.plural(v, 'visit', 'visits'); }, empty: T('No visits in this time') },
      players: { label: T('Players'), value: number(totals.players), change: against(totals.players, totals.playersPrev), points: series('players'), kind: 'line', format: function (v) { return R.plural(v, 'player', 'players'); }, empty: T('No players in this time') },
      session: {
        label: T('Average session'), short: T('Avg session'), value: totals.visits ? minutes(totals.avgSessionMinutes) : T('None'), change: against(totals.avgSessionMinutes, totals.avgSessionPrev), kind: 'line', integer: false,
        points: data.series.map(function (point) { return { t: point.t, v: point.visits ? point.avgSession : null }; }), format: minutes, axis: function (v) { return T('{0} min', v); }, empty: T('No visits in this time'),
      },
      earned: { label: T('ROBUX earned'), chartLabel: earned.chart, value: money(earned.value), change: fair ? earned.change : null, points: earned.points, kind: 'columns', tone: 'money', format: money, empty: T('No sales in this time') },
      ccu: { label: T('Concurrent players'), value: number(totals.peakCcu), change: against(totals.peakCcu, totals.peakCcuPrev), points: series('ccu'), kind: 'line', format: function (v) { return R.plural(v, 'player', 'players'); }, empty: T('Nobody played in this time') },
    };
  }

  function chartOf(measure, bucket, height) {
    return C.chart({
      points: measure.points, kind: measure.kind, tone: measure.tone, bucket: bucket, format: measure.format, axis: measure.axis,
      integer: measure.integer, label: measure.chartLabel || measure.label, height: height, empty: measure.empty,
    });
  }

  function beforeWords(at, usual) { return at.from ? T('the same time before') : BEFORE[at.range || usual]; }

  // ---- overview ----
  var chosenMeasure = 'visits'; // stays chosen from game to game
  function overview(at, turn, main) {
    var body = el('div', 'c-stack');
    var words = beforeWords(at, '30d');
    add(main, viewHead(T('Overview'), rangePicker(at, '30d')), body);

    // The numbers and the item list (for pictures and what never sold) together.
    var path = 'creator/games/' + at.game + '?' + rangeQuery(at, '30d');
    var itemsPath = 'creator/games/' + at.game + '/products';
    var live = livePanel(at.game, turn);

    function draw(data, items) {
      body.textContent = '';
      body.classList.remove('c-dim');
      var top = el('div', 'c-split');
      add(top, performance(data, words), live);
      var under = el('div', 'c-split even');
      add(under, bestSellers(at, data, items), standsOut(at, data, items, words));
      add(body, top, under);
    }
    if (kept[path] && kept[itemsPath]) draw(kept[path], kept[itemsPath]);
    else hold(body);
    Promise.all([ask(path), ask(itemsPath)]).then(function (both) {
      if (turn !== shown) return;
      if (both[0].ok) { draw(both[0].data, both[1].ok ? both[1].data : null); return; }
      if (!kept[path]) { body.classList.remove('c-dim'); body.textContent = ''; body.appendChild(problem(both[0], show)); }
    });
  }

  // Four numbers; the chosen one has its chart under them.
  function performance(data, words) {
    var box = panel('c-performance');
    var all = measures(data);
    var tabs = el('div', 'c-measures');
    tabs.setAttribute('role', 'tablist');
    var under = el('div', 'c-measure-chart');
    under.setAttribute('role', 'tabpanel');
    var keys = ['visits', 'players', 'session', 'earned'];
    var buttons = {};
    function select(key) {
      chosenMeasure = key;
      keys.forEach(function (name) {
        buttons[name].setAttribute('aria-selected', name === key ? 'true' : 'false');
        buttons[name].tabIndex = name === key ? 0 : -1;
      });
      under.textContent = '';
      var measure = all[key];
      if (measure.chartLabel && measure.chartLabel !== measure.label) under.appendChild(el('p', 'c-label', measure.chartLabel));
      under.appendChild(chartOf(measure, data.range.bucket, 236));
    }
    keys.forEach(function (key) {
      var measure = all[key];
      var tab = el('button', 'c-measure');
      tab.type = 'button';
      tab.setAttribute('role', 'tab');
      add(tab, add(el('span', 'c-measure-head'), el('span', 'c-label', measure.short || measure.label), changeNode(measure.change, words)), el('b', 'c-value', measure.value), C.spark(measure.points.map(function (point) { return point.v; }), measure.tone));
      tab.addEventListener('click', function () { select(key); });
      buttons[key] = tab;
      tabs.appendChild(tab);
    });
    tabs.addEventListener('keydown', function (event) {
      var by = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!by) return;
      var next = keys[(keys.indexOf(chosenMeasure) + by + keys.length) % keys.length];
      select(next);
      buttons[next].focus();
    });
    add(box, tabs, under);
    select(chosenMeasure);
    return box;
  }

  // Who is playing right now, and the last 24 hours. Asks again every minute.
  function livePanel(gameId, turn) {
    var box = panel('c-live');
    var count = el('b', 'c-live-count');
    var chart = el('div');
    var peak = el('p', 'c-under');
    var path = 'creator/games/' + gameId + '?range=1d';
    add(box, panelHead(T('Playing now'), el('span', 'c-pulse')), count, peak, chart);
    function draw(data) {
      count.textContent = number(data.totals.ccu);
      box.classList.toggle('some', data.totals.ccu > 0);
      chart.textContent = '';
      // The hour now counts whoever is in there this minute.
      var points = data.series.map(function (point, i) { return { t: point.t, v: i === data.series.length - 1 ? Math.max(point.ccu, data.totals.ccu) : point.ccu }; });
      chart.appendChild(C.chart({ points: points, kind: 'columns', bucket: 'hour', label: T('Players in the last 24 hours'), height: 196, format: function (v) { return R.plural(v, 'player', 'players'); }, empty: T('Nobody in 24 hours') }));
      var most = Math.max.apply(null, points.map(function (point) { return point.v; }));
      peak.textContent = most ? T('Up to {0} in the last 24 hours', number(most)) : '';
    }
    if (kept[path]) draw(kept[path]);
    else count.textContent = '–';
    function refresh() { ask(path).then(function (result) { if (turn === shown && result.ok) draw(result.data); }); }
    refresh();
    var timer = setInterval(function () { if (!document.hidden) refresh(); }, LIVE_MS);
    later(function () { clearInterval(timer); });
    return box;
  }

  function bestSellers(at, data, items) {
    var box = panel();
    var byId = {};
    if (items) items.passes.concat(items.products).forEach(function (item) { byId[item.id] = item; });
    var link = R.a(address({ game: at.game, view: 'passes' }), 'c-more', T('Passes'));
    box.appendChild(panelHead(T('Best sellers'), data.sales.length ? link : null));
    if (!data.sales.length) {
      var none = el('div', 'c-empty');
      var any = data.game.price || (items && (items.passes.length || items.products.length));
      none.appendChild(el('p', null, any ? T('Nothing sold in this time.') : T('Nothing to buy in this game yet.')));
      if (!any) none.appendChild(R.a(address({ game: at.game, view: 'passes' }), 'btn btn-secondary btn-sm', T('Create a pass')));
      box.appendChild(none);
      return box;
    }
    var most = data.sales[0].robux || 1;
    var list = el('ol', 'c-sellers');
    data.sales.slice(0, 6).forEach(function (sale) {
      var row = el('li');
      var words = el('div', 'c-seller-words');
      var item = byId[sale.id] || sale;
      var bar = el('span', 'c-bar money');
      var fill = el('i');
      fill.style.width = Math.max(1, (sale.robux / most) * 100) + '%';
      bar.appendChild(fill);
      add(words, el('span', 'c-seller-name', item.name), bar);
      add(row, itemPicture({ kind: sale.kind, icon: item.icon || null }), words, el('span', 'c-seller-count', T('{0} sold', number(sale.count))), el('b', null, money(sale.robux)));
      list.appendChild(row);
    });
    box.appendChild(list);
    return box;
  }

  // Plain sentences the numbers can carry; with too little to go on, none.
  function standsOut(at, data, items, words) {
    var box = panel('c-stands');
    box.appendChild(panelHead(T('What stands out')));
    var found = [];
    var to = function (view) { return address({ game: at.game, view: view, range: at.range, from: at.from, to: at.to }); };
    var note = function (kind, text, href) { found.push([kind, text, href]); };
    var all = measures(data);
    var totals = data.totals;
    var listed = items ? items.passes.concat(items.products) : [];
    var sold = data.sales.reduce(function (sum, sale) { return sum + sale.count; }, 0);

    if (!data.game.enabled) note('settings', T('An admin turned this game off, so nobody can play it.'), to('settings'));
    else if (data.game.access === 'private') note('settings', T('Private: only you and your editors can play it.'), to('settings'));
    var visits = all.visits.change;
    if (visits !== null && totals.visitsPrev >= 20 && Math.abs(visits) >= 0.15) {
      note(visits > 0 ? 'up' : 'down', visits > 0 ? T('{0} visits, up from {1} in {2}.', number(totals.visits), number(totals.visitsPrev), words) : T('{0} visits, down from {1} in {2}.', number(totals.visits), number(totals.visitsPrev), words), to('analytics'));
    }
    var session = all.session.change;
    if (session !== null && totals.visits >= 20 && totals.visitsPrev >= 20 && Math.abs(session) >= 0.1) {
      note(session > 0 ? 'up' : 'down', session > 0 ? T('Players stay {0} on average, longer than the {1} before.', minutes(totals.avgSessionMinutes), minutes(totals.avgSessionPrev)) : T('Players stay {0} on average, shorter than the {1} before.', minutes(totals.avgSessionMinutes), minutes(totals.avgSessionPrev)), to('analytics'));
    }
    var day = busiestDay(data);
    if (day) note('calendar', T('{0} is the busiest day: {1} visits on average, against {2} on other days.', day.name, number(Math.round(day.most)), number(Math.round(day.rest))), to('analytics'));
    var cohort = data.retention.cohorts.filter(function (entry) { return entry.d1 !== null; }).reduce(function (sum, entry) { return sum + entry.size; }, 0);
    if (data.retention.d1 !== null && cohort >= 20) {
      note('again', data.retention.d7 !== null ? T('{0} of new players came back the next day, {1} a week later.', percent(data.retention.d1), percent(data.retention.d7)) : T('{0} of new players came back the next day.', percent(data.retention.d1)), to('analytics'));
    }
    if (sold >= 5 && data.sales.length >= 2) {
      var earned = data.sales.reduce(function (sum, sale) { return sum + sale.robux; }, 0);
      if (earned > 0 && data.sales[0].robux / earned >= 0.3) note(pageOf(data.sales[0].kind), T('{0} made {1} of your ROBUX.', data.sales[0].name, percent(data.sales[0].robux / earned)), to(pageOf(data.sales[0].kind)));
    }
    if (sold >= 5) {
      var idle = listed.filter(function (item) { return item.forSale && Date.parse(item.createdAt) < Date.parse(data.range.from) && !data.sales.some(function (sale) { return sale.id === item.id; }); });
      if (idle.length) note(idle[0].kind === 'pass' ? 'passes' : 'products', T('Not sold in this time: {0}', idle.slice(0, 2).map(function (item) { return item.name; }).join(', ') + (idle.length > 2 ? ', +' + (idle.length - 2) : '')), to(idle[0].kind === 'pass' ? 'passes' : 'products'));
    }
    if (items && !listed.length && !data.game.price && totals.visits >= 20) note('passes', T('{0} visits and nothing to buy yet.', number(totals.visits)), to('passes'));

    if (!found.length) { box.appendChild(add(el('div', 'c-empty'), el('p', null, T('Not enough visits yet to say anything.')))); return box; }
    var list = el('ul', 'c-notes');
    found.slice(0, 5).forEach(function (entry) {
      var link = R.a(entry[2], entry[0]);
      add(link, icon(entry[0]), el('span', null, entry[1]));
      list.appendChild(add(el('li'), link));
    });
    box.appendChild(list);
    return box;
  }

  // From three full weeks on: the weekday with clearly the most visits.
  function busiestDay(data) {
    if (data.range.bucket !== 'day') return null;
    var full = data.series.filter(function (point) { return Date.parse(point.t) + DAY <= Date.now(); });
    if (full.length < 21 || full.reduce(function (sum, point) { return sum + point.visits; }, 0) < 60) return null;
    var sums = [0, 0, 0, 0, 0, 0, 0];
    var counts = [0, 0, 0, 0, 0, 0, 0];
    full.forEach(function (point) {
      var day = new Date(point.t).getUTCDay();
      sums[day] += point.visits;
      counts[day]++;
    });
    var average = sums.map(function (sum, day) { return counts[day] ? sum / counts[day] : 0; });
    var top = average.indexOf(Math.max.apply(null, average));
    var total = sums.reduce(function (sum, n) { return sum + n; }, 0);
    var rest = (total - sums[top]) / (full.length - counts[top]);
    if (!(rest > 0) || average[top] / rest < 1.25) return null;
    return { name: [T('Sunday'), T('Monday'), T('Tuesday'), T('Wednesday'), T('Thursday'), T('Friday'), T('Saturday')][top], most: average[top], rest: rest };
  }

  // ---- analytics ----
  function analytics(at, turn, main) {
    var body = el('div', 'c-stack');
    var words = beforeWords(at, '30d');
    var save = R.button(T('Download CSV'), 'btn-secondary btn-sm c-csv');
    save.disabled = true;
    add(main, viewHead(T('Analytics'), rangePicker(at, '30d', true)), body);
    numbers('creator/games/' + at.game + '?' + rangeQuery(at, '30d'), turn, body, function (data) {
      var all = measures(data);
      var hours = data.range.bucket === 'hour';
      function measurePanel(measure, height, className, label) {
        var box = panel('c-chart-panel' + (className ? ' ' + className : ''));
        var line = el('div', 'c-measure-line');
        add(line, el('b', 'c-value', measure.value), changeNode(measure.change, words));
        // What the chart counts, when that is not the number above it.
        var other = height && measure.chartLabel && measure.chartLabel !== measure.label;
        add(line, other ? el('span', 'c-chart-of', measure.chartLabel) : null);
        add(box, el('h2', null, label || measure.label), line);
        if (height) box.appendChild(chartOf(measure, data.range.bucket, height));
        return box;
      }
      var players = measurePanel(all.players, 170);
      players.appendChild(newAndBack(data.totals));
      var grid = el('div', 'c-grid');
      add(grid, measurePanel(all.visits, 216), players, measurePanel(all.session, 190), measurePanel(all.earned, 190));
      var under = el('div', 'c-split');
      add(under, retention(data), countries(data));
      add(body, measurePanel(all.ccu, 240, null, T('Most players at once')), grid, under, add(el('div', 'c-foot'), el('span', null, hours ? T('Hours are in your time.') : T('Days start at midnight UTC.')), save));
      save.disabled = false;
      save.onclick = function () { downloadCsv(data); };
    });
  }

  // Of the players in this time: here for the first time, or back again.
  function newAndBack(totals) {
    var box = el('div', 'c-newback');
    if (!totals.players) return box;
    var fresh = Math.min(totals.newPlayers, totals.players);
    var back = totals.players - fresh;
    var bar = el('div', 'c-parts');
    [['new', fresh], ['back', back]].forEach(function (part) {
      if (!part[1]) return;
      var piece = el('i', part[0]);
      piece.style.flexGrow = String(part[1]);
      bar.appendChild(piece);
    });
    var words = el('div', 'c-parts-words');
    add(words, add(el('span', 'new'), Lang.fill(T('{0} new'), el('b', null, number(fresh)))), add(el('span', 'back'), Lang.fill(T('{0} returning'), el('b', null, number(back)))));
    add(box, bar, words);
    return box;
  }

  function retention(data) {
    var box = panel('c-retention');
    box.appendChild(panelHead(T('Retention')));
    var list = data.retention.cohorts;
    if (!list.length) { box.appendChild(add(el('div', 'c-empty'), el('p', null, T('No new players in this time.')))); return box; }
    var two = el('div', 'c-two');
    [[T('Back the next day'), data.retention.d1], [T('Back after 7 days'), data.retention.d7]].forEach(function (entry) {
      add(two, figure(entry[0], entry[1] === null ? T('Not yet') : percent(entry[1])));
    });
    box.appendChild(two);
    var share = function (value) {
      var node = el('td', 'num heat', value === null ? '' : percent(value));
      if (value === null) node.title = T('That day isn\'t over yet');
      else node.style.setProperty('--heat', Math.round(Math.min(1, value) * 62) + '%');
      return node;
    };
    var rows = list.slice().reverse().map(function (entry) {
      var row = el('tr');
      add(row, cell(C.when(entry.day + 'T00:00:00Z', 'day', true)), cell(number(entry.size), 'num'), share(entry.d1), share(entry.d7));
      return row;
    });
    var node = table([[T('First played')], [T('New players'), 'num'], [T('Next day'), 'num'], [T('7 days'), 'num']], rows, 'c-cohorts');
    box.appendChild(node);
    showSome(box, rows, 10);
    return box;
  }

  // Long tables start short, with a button for the rest.
  function showSome(box, rows, first, step) {
    var visible = first;
    var more = R.button('', 'btn-secondary btn-sm c-showmore', function () {
      visible = step ? visible + step : rows.length;
      apply();
    });
    function apply() {
      rows.forEach(function (row, i) { row.classList.toggle('hidden', i >= visible); });
      more.classList.toggle('hidden', visible >= rows.length);
      more.textContent = step ? T('Show more') : T('Show all {0}', number(rows.length));
    }
    apply();
    box.appendChild(more);
  }

  function countries(data) {
    var box = panel('c-countries');
    box.appendChild(panelHead(T('Countries')));
    if (!data.countries.length) {
      box.appendChild(add(el('div', 'c-empty'), el('p', null, data.totals.players < 5 ? T('Shown from 5 players on.') : T('Not known for these players.'))));
      return box;
    }
    var top = data.countries.slice(0, 9);
    var rest = data.countries.slice(9).reduce(function (sum, entry) { return sum + entry.share; }, 0);
    if (rest > 0) top.push({ name: T('Others'), share: rest });
    var most = data.countries[0].share;
    var list = el('ol', 'c-ranked');
    top.forEach(function (entry) {
      var row = el('li');
      var bar = el('span', 'c-bar');
      var fill = el('i');
      fill.style.width = Math.max(1, Math.min(1, entry.share / most) * 100) + '%';
      bar.appendChild(fill);
      add(row, el('span', null, entry.name), el('b', null, percent(entry.share)), bar);
      list.appendChild(row);
    });
    box.appendChild(list);
    return box;
  }

  function downloadCsv(data) {
    var earned = earnings(data);
    var rows = [[data.range.bucket === 'hour' ? T('hour (UTC)') : T('day (UTC)'), T('most players at once'), 'visits', 'players', T('average session (minutes)'), earned.chart]];
    data.series.forEach(function (point, i) {
      rows.push([data.range.bucket === 'hour' ? point.t.slice(0, 16).replace('T', ' ') : point.t.slice(0, 10), point.ccu, point.visits, point.players, point.avgSession, earned.points[i].v]);
    });
    var link = el('a');
    var url = URL.createObjectURL(new Blob([rows.map(function (row) { return row.join(','); }).join('\r\n') + '\r\n'], { type: 'text/csv' }));
    link.href = url;
    link.download = T('{0}-{1}-to-{2}.csv', R.slug(data.game.name), data.range.from.slice(0, 10), new Date(Date.parse(data.range.to) - 1).toISOString().slice(0, 10));
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  // ---- passes and developer products ----
  function itemsView(at, turn, main) {
    var kind = at.view === 'passes' ? 'pass' : 'product';
    var words = Items.WORDS[kind];
    var body = el('div', 'c-stack');
    var path = 'creator/games/' + at.game + '/products';
    var make = function () { Items.open({ gameId: at.game, kind: kind, item: null, share: share, onSaved: saved }); };
    var create = R.button(words.title, 'btn-primary btn-sm', make);
    add(main, viewHead(VIEWS[at.view], create), body);

    function saved(item, isNew) {
      var data = kept[path];
      if (!data || turn !== shown) return;
      var list = item.kind === 'pass' ? data.passes : data.products;
      if (isNew) list.unshift(item);
      else list.forEach(function (old, i) { if (old.id === item.id) list[i] = item; });
      draw(data);
    }

    function draw(data) {
      body.textContent = '';
      var list = kind === 'pass' ? data.passes : data.products;
      create.classList.toggle('hidden', !list.length);
      if (!list.length) {
        var none = panel('c-noitems');
        add(none, el('h2', null, kind === 'pass' ? T('No passes yet') : T('No developer products yet')),
          el('p', null, kind === 'pass' ? T('Bought once and kept for good.') : T('Bought as often as a player likes.')), R.button(words.title, 'btn-primary', make));
        body.appendChild(none);
        return;
      }
      var box = panel('c-items');
      box.appendChild(table([[kind === 'pass' ? T('Pass') : T('Product'), 'main'], ['ID', 'id'], [T('Price'), 'num price'], [T('Sold'), 'num sold'], [T('ROBUX earned'), 'num earned'], [T('On sale'), 'sale'], ['', 'actions']], list.map(row)));
      body.appendChild(box);
    }

    function row(item) {
      var node = el('tr');
      var edit = function () { Items.open({ gameId: at.game, kind: item.kind, item: item, share: share, onSaved: saved }); };
      var name = el('button', 'c-name');
      name.type = 'button';
      name.title = T('Edit');
      name.addEventListener('click', edit);
      add(name, itemPicture(item), el('span', null, item.name));
      var id = el('span', 'c-id');
      add(id, el('span', null, item.id), Items.copyIcon(item.id, T('Copy ID')));
      var selling = toggle(T('On sale: {0}', item.name), item.forSale, function (on) {
        return R.post('creator/products/' + item.id, { forSale: on }).then(function (result) {
          if (!result.ok || !result.data.product) { R.feedback(result.data.error || T('That did not work. Try again.'), false); return false; }
          item.forSale = result.data.product.forSale;
          return true;
        });
      });
      var actions = el('div', 'c-actions');
      add(actions, R.button(T('Script'), 'btn-secondary btn-xs', function () { Items.script(item, false); }), R.button(T('Edit'), 'btn-secondary btn-xs', edit));
      add(node, cell(name, 'main'), cell(id, 'id'), cell(money(item.price), 'num price'), cell(number(item.sales), 'num sold'), cell(money(item.revenue), 'num earned'), cell(selling, 'sale'), cell(actions, 'actions'));
      return node;
    }

    numbers(path, turn, body, draw);
  }

  // ---- settings ----
  function settings(at, turn, main, game) {
    var form = el('form', 'form c-panel c-settings');
    form.noValidate = true;
    var name = R.input({ max: 60, value: game.name });
    var about = R.input({ rows: 6, max: 1000, value: game.description || '' });
    var most = R.input({ type: 'number', value: game.maxPlayers });
    most.min = 1;
    most.max = 50;
    most.inputMode = 'numeric';
    var access = picker(T('Who can play'), [['public', T('Public')], ['private', T('Private')]], game.access, function () { changed(); });
    var price = R.input({ type: 'number', value: game.price || '', placeholder: T('Free') });
    price.min = 25;
    price.max = 1000;
    price.inputMode = 'numeric';
    var profile = toggle(T('Show on your profile'), game.onProfile, function () { changed(); });
    var special = toggle('SpecialService', game.special, function () { changed(); });
    var error = el('p', 'form-error hidden');
    error.setAttribute('role', 'alert');
    var switchLine = function (label, node, words) {
      var line = el('div', 'c-switch-line');
      add(line, add(el('div'), el('span', null, label), el('span', 'field-note', words)), node);
      return line;
    };
    var players = R.field(T('Players per server'), most, T('1 to 50'));
    players.classList.add('c-short');
    var whoLine = switchLine(T('Who can play'), access, T('Everyone'));
    var specialLine = switchLine('SpecialService', special, T('Newer instances, functions and Luau for its scripts.') + ' ' + (game.needsSpecial ? T('This game uses some of it.') + ' ' : ''));
    specialLine.querySelector('.field-note').appendChild(R.a('/develop/scripting', null, T('More')));
    var priceField = R.field(T('Price in ROBUX'), price, T('25 to 1,000, paid once') + (game.buyers ? '. ' + T('Bought by {0}', R.plural(game.buyers, 'player', 'players')) : ''));
    priceField.classList.add('c-short');
    var bar = el('div', 'c-savebar hidden');
    var yes = R.button(T('Save'), 'btn-primary btn-sm', save);
    add(bar, el('span', null, T('Not saved yet')), R.button(T('Discard'), 'btn-secondary btn-sm', function () { guard = null; show(); }), yes);
    add(form, R.field(T('Name'), name), R.field(T('Description'), about), players,
      whoLine, priceField, switchLine(T('Show on your profile'), profile, null), specialLine, error);
    add(main, viewHead(T('Settings')), game.enabled ? null : el('div', 'alert', T('An admin turned this game off. Nobody can play it.')), form, bar);
    paintAccess();

    function paintAccess() {
      whoLine.querySelector('.field-note').textContent = access.value === 'public' ? T('Everyone') : T('You and your editors');
      priceField.classList.toggle('hidden', access.value !== 'public');
    }

    function changes() {
      var out = {};
      if (name.value.trim() !== game.name) out.name = name.value.trim();
      if (about.value.trim() !== (game.description || '').trim()) out.description = about.value.trim();
      if (Number(most.value) !== game.maxPlayers) out.maxPlayers = Number(most.value);
      if (access.value !== game.access) out.access = access.value;
      if (Number(price.value) !== game.price) out.price = Number(price.value);
      if (profile.on !== game.onProfile) out.onProfile = profile.on;
      if (typeof game.special === 'boolean' && special.on !== game.special) out.special = special.on;
      return out;
    }
    function changed() {
      paintAccess();
      var any = Object.keys(changes()).length > 0;
      bar.classList.toggle('hidden', !any);
      guard = any ? function () {
        return R.confirmBox({ title: T('Leave without saving?'), text: T('Your changes to {0} will be lost.', game.name), yes: T('Leave'), no: T('Stay'), className: 'btn-primary' });
      } : null;
    }
    form.addEventListener('input', function () { error.classList.add('hidden'); changed(); });
    form.addEventListener('submit', function (event) { event.preventDefault(); save(); });

    function fail(text, input) {
      error.textContent = text;
      error.classList.remove('hidden');
      if (input) input.focus();
    }
    function save() {
      var body = changes();
      if (yes.disabled || !Object.keys(body).length) return;
      error.classList.add('hidden');
      if (body.name === '') return fail(T('Give the game a name.'), name);
      if (body.maxPlayers !== undefined && !(Number.isInteger(body.maxPlayers) && body.maxPlayers >= 1 && body.maxPlayers <= 50)) return fail(T('Players per server is a whole number from 1 to 50.'), most);
      if (body.price && !(Number.isInteger(body.price) && body.price >= 25 && body.price <= 1000)) return fail(T('A price is R$ 25 to 1,000. Leave it empty for a free game.'), price);
      yes.disabled = true;
      yes.textContent = T('Saving…');
      R.post('creator/games/' + game.placeId, body).then(function (result) {
        yes.disabled = false;
        yes.textContent = T('Save');
        if (!result.ok || !result.data.game) return fail(result.data.error || T('That did not work. Try again.'));
        var now = result.data.game;
        var filtered = (body.name !== undefined && now.name !== body.name) || (body.description !== undefined && now.description !== body.description);
        games.games = games.games.map(function (other) { return other.placeId === now.placeId ? now : other; });
        kept = {};
        guard = null;
        R.feedback(filtered ? T('Saved. Some words were filtered out.') : T('Saved.'), true);
        if (turn === shown) show();
      });
    }
  }

  // ---- your ads (User Ads) ----
  var adLimits = { minBid: 10, maxBid: 100000, maxDays: 30 };
  var adSizes = { leaderboard: [728, 90], skyscraper: [160, 600], rectangle: [300, 250] };
  var SIZE_LABEL = { leaderboard: T('Leaderboard'), skyscraper: T('Skyscraper'), rectangle: T('Rectangle') };

  function adStatus(ad) {
    if (ad.status === 'approved') return ad.running ? el('em', 'dv-on', T('Running')) : el('em', null, T('Not running'));
    return ad.status === 'rejected' ? el('em', 'dv-no', T('Turned down')) : el('em', 'dv-wait', T('Pending'));
  }

  function adThumb(ad) {
    var box = el('span', 'c-adthumb c-thumb-' + ad.size);
    var img = el('img');
    img.alt = '';
    img.loading = 'lazy';
    // ad.image is the game server's path; the edge serves it under /api/spots.
    img.src = String(ad.image).replace('/api/launcher/ads/', '/api/spots/');
    img.addEventListener('error', function () { box.classList.add('c-adthumb-none'); img.remove(); });
    box.appendChild(img);
    return box;
  }

  function adsView(main, turn) {
    var body = el('div');
    add(main, add(el('div', 'dv-bar'), R.button(T('Create an Ad'), 'btn-green', openMake)), body);
    // The game shortcut in the make dialog needs the creator's games.
    if (!games) loadGames();

    function openMake() {
      Promos.open({ games: games ? games.games : [], sizes: adSizes, onSaved: function (ad) { added(ad); } });
    }

    var data = null;
    function added(ad) {
      if (!data) return;
      data.ads.unshift(ad);
      draw(data);
    }
    function replace(ad) {
      if (!data) return;
      data.ads.forEach(function (old, i) { if (old.id === ad.id) data.ads[i] = ad; });
      draw(data);
    }

    function row(ad) {
      var run = ad.status === 'approved' ? R.button(ad.running ? T('Bid More') : T('Run'), 'btn-secondary btn-xs', function () {
        Promos.run({ ad: ad, limits: adLimits, balance: myRobux, onRan: function (next, left) { if (typeof left === 'number') { myRobux = left; R.refreshMe(); } replace(next); } });
      }) : null;
      return Creations.row({
        picture: adThumb(ad), name: ad.title,
        under: [adStatus(ad), ad.status === 'rejected' ? ad.reason : ad.targetName, SIZE_LABEL[ad.size], ad.running ? T('{0} today', money(ad.bidToday)) : null, ad.spent ? T('{0} in all', money(ad.spent)) : null],
        numbers: [[T('Shown:'), ad.impressions], [T('Clicks:'), ad.clicks]],
        actions: [run], menu: [[T('Delete'), function () { removeAd(ad); }]],
      });
    }

    function removeAd(ad) {
      R.confirmBox({ title: T('Delete this ad?'), text: T('“{0}” and how it did are removed.', ad.title), yes: T('Delete'), no: T('Keep'), className: 'btn-primary' }).then(function (sure) {
        if (!sure) return;
        R.call('DELETE', 'promos/' + ad.id).then(function (result) {
          if (!result.ok) { R.feedback(result.data.error || T('That did not work.'), false); return; }
          if (data) { data.ads = data.ads.filter(function (entry) { return entry.id !== ad.id; }); draw(data); }
        });
      });
    }

    function draw(answer) {
      data = answer;
      if (answer.minBid) adLimits = { minBid: answer.minBid, maxBid: answer.maxBid, maxDays: answer.maxDays };
      body.textContent = '';
      body.appendChild(Creations.rows(answer.ads, row, T('Make a banner for a game, a catalog item or a group, then bid Robux to have it shown. An admin checks each ad first.')));
    }

    body.appendChild(waiting());
    ask('promos/mine').then(function (result) {
      if (turn !== shown) return;
      if (result.ok) { draw(result.data); return; }
      body.textContent = '';
      body.appendChild(problem(result, show));
    });
  }

  // ---- revenue from everything you sell ----
  function revenueView(at, turn) {
    var body = el('div', 'c-stack');
    root.textContent = '';
    add(root, Store.top('revenue'), add(el('div', 'dv-range'), rangePicker(at, '30d', true)), body);
    numbers('creator/revenue?' + rangeQuery(at, '30d'), turn, body, function (data) {
      var top = el('div', 'c-split');
      var chart = panel('c-chart-panel');
      add(chart, el('h2', null, T('ROBUX earned')), add(el('div', 'c-measure-line'), el('b', 'c-value', money(data.earned))));
      chart.appendChild(C.chart({ points: data.series.map(function (point) { return { t: point.t, v: point.robux }; }), kind: 'columns', tone: 'money', bucket: data.range.bucket, label: T('ROBUX earned'), format: money, height: 230, empty: T('No sales in this time') }));
      var purse = panel('c-purse');
      var pending = el('div');
      add(pending, el('span', 'c-label', T('Pending')), el('b', 'c-value', money(data.pending)));
      var days = Number.isFinite(data.pendingDays) ? data.pendingDays : 3;
      var plan = payouts(data, days);
      if (plan) pending.appendChild(plan);
      else if (data.nextPayout) pending.appendChild(el('span', 'c-under', T('Next: {0}', payoutText(data.nextPayout))));
      add(purse, add(el('div'), el('span', 'c-label', T('Your balance')), el('b', 'c-live-count', money(data.balance))), pending,
        el('p', 'c-rule', T('You get {0} of every sale, {1} later.', percent(data.share), R.plural(days, 'day', 'days')) + R.buyerRule(data.buyer)));
      add(top, chart, purse);
      add(body, top, transactions(data));
    });
  }

  // What is paid out on which day, when the sales listed are all that is pending.
  function payouts(data, days) {
    var waitingSales = data.transactions.filter(function (sale) { return sale.status === 'pending' || sale.status === 'held'; });
    if (!waitingSales.length || waitingSales.reduce(function (sum, sale) { return sum + sale.net; }, 0) !== data.pending) return null;
    var list = el('ul', 'c-payouts');
    var byDay = [];
    var held = 0; // from buyers who have hardly played yet
    waitingSales.slice().reverse().forEach(function (sale) {
      if (sale.status === 'held') { held += sale.net; return; }
      var day = stamp(new Date(Math.max(Date.now(), Date.parse(sale.at) + days * DAY)).toISOString()).split(', ')[0];
      if (!byDay.length || byDay[byDay.length - 1][0] !== day) byDay.push([day, 0]);
      byDay[byDay.length - 1][1] += sale.net;
    });
    byDay = byDay.slice(0, held ? 4 : 5);
    if (held) byDay.push([T('New buyers'), held]);
    byDay.forEach(function (entry) { list.appendChild(add(el('li'), el('span', null, entry[0]), el('span', null, money(entry[1])))); });
    return list;
  }

  var STATUS = { pending: T('Pending'), held: T('New buyer'), paid: T('Paid'), dropped: T('Not paid'), refunded: T('Refunded') };
  function transactions(data) {
    var box = panel('c-sales');
    box.appendChild(panelHead(T('Sales')));
    // The newest sales, at most 200: those of the time chosen above.
    var from = Date.parse(data.range.from);
    var to = Date.parse(data.range.to);
    var list = data.transactions.filter(function (sale) { return Date.parse(sale.at) >= from && Date.parse(sale.at) < to; });
    var oldest = data.transactions.length ? Date.parse(data.transactions[data.transactions.length - 1].at) : 0;
    var cutOff = data.transactions.length >= 200 && oldest > from;
    if (!list.length) {
      box.appendChild(add(el('div', 'c-empty'), el('p', null, !data.transactions.length ? T('Nothing sold yet.') : cutOff ? T('Only the last 200 sales are listed.') : T('No sales in this time.'))));
      return box;
    }
    var rows = list.map(function (sale) {
      var row = el('tr');
      var name = el('div', 'c-sale-name');
      add(name, el('span', null, sale.item), el('span', 'c-kind', sale.typeName || { pass: T('Pass'), access: T('Paid game') }[sale.kind] || T('Product')));
      add(row, cell(stamp(sale.at), 'when'), cell(name, 'main'), cell(sale.gameName, 'game'), cell(money(sale.price), 'num price'),
        cell('−' + number(sale.cut), 'num cut'), cell(money(sale.net), 'num net'), cell(el('span', 'c-status ' + sale.status, STATUS[sale.status] || sale.status), 'status'));
      return row;
    });
    box.appendChild(table([[T('Sold'), 'when'], [T('Item'), 'main'], [T('Game'), 'game'], [T('Price'), 'num price'], [T('Radon’s cut'), 'num cut'], [T('You get'), 'num net'], [T('Payout'), 'status']], rows));
    showSome(box, rows, 15, 40);
    if (cutOff) box.appendChild(el('p', 'c-under', T('Only the last 200 sales are listed.')));
    return box;
  }

  // ---- start ----
  var shown = 0; // the view on screen; answers for an older one are dropped
  function show() {
    cleanups.forEach(function (stop) { stop(); });
    cleanups = [];
    guard = null;
    shown += 1;
    var before = current;
    current = parse();
    held = null;
    var stack = root.querySelector('.c-stack');
    if (stack && !stack.querySelector('.c-waiting') && before && before.game === current.game && before.view === current.view && address(before) !== address(current)) {
      held = document.createDocumentFragment();
      while (stack.firstChild) held.appendChild(stack.firstChild);
    }
    document.title = Lang.title('Develop - Radon');
    root.classList.toggle('dv', !current.game);
    if (current.game) gameView(current, shown);
    else if (current.view === 'revenue') revenueView(current, shown);
    else if (current.view === 'groups') Creations.groups(root);
    else creationsView(current, shown);
  }

  R.pages({
    develop: function () {
      root = R.$('create-root');
      root.appendChild(waiting());
      R.signedInOnly(root).then(function (me) {
        // A warning or ban: the site's own page about it takes over.
        if (!me || me.moderation) return;
        account = me.account;
        myRobux = me.robux ? me.robux.balance : 0;
        root.addEventListener('click', follow);
        window.addEventListener('popstate', function () {
          if (!guard) { show(); return; }
          var target = location.href;
          history.pushState(null, '', address(current));
          mayLeave().then(function (yes) { if (yes) { history.replaceState(null, '', target); show(); } });
        });
        window.addEventListener('beforeunload', function (event) { if (guard) event.preventDefault(); });
        show();
      });
    },
  });
})();
