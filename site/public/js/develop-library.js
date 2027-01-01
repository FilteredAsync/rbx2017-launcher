// The Library (/develop/library): free models, decals, sounds, meshes and
// animations to build with, and one thing's page (/library/<id>/<name>).
// What players here share comes first, then Roblox's own from before 2018.
(function () {
  'use strict';

  var R = window.Rbx;
  var S = window.DevelopStore;
  var $ = R.$, el = R.el, add = R.add, a = R.a, number = R.number;

  // In 2017's order; the names are lib/library.js's.
  var CATEGORIES = ['models', 'decals', 'audio', 'meshes', 'animations'];
  var BY = [['all', T('Everyone')], ['players', T('Players here')], ['roblox', T('Roblox, until 2017')]];
  var MAX_PAGE = 40; // as far as the game server goes

  // ---- addresses ----
  function parse(search) {
    var query = new URLSearchParams(search);
    var category = query.get('category');
    var by = query.get('by');
    return {
      category: CATEGORIES.indexOf(category) >= 0 ? category : 'models',
      search: (query.get('search') || '').trim().slice(0, 60),
      creator: (query.get('creator') || '').trim().slice(0, 50),
      by: BY.some(function (entry) { return entry[0] === by; }) ? by : 'all',
      page: Math.max(1, Math.min(MAX_PAGE, parseInt(query.get('page'), 10) || 1)),
    };
  }
  function queryOf(state) {
    var query = new URLSearchParams({ category: state.category });
    if (state.search) query.set('search', state.search);
    if (state.creator) query.set('creator', state.creator);
    if (state.by !== 'all') query.set('by', state.by);
    if (state.page > 1) query.set('page', state.page);
    return query.toString();
  }
  function address(patch) { return '/develop/library?' + queryOf(Object.assign({ category: 'models', search: '', creator: '', by: 'all', page: 1 }, patch)); }
  function pageOf(item) { return '/library/' + item.id + '/' + R.slug(item.name); }
  function maker(item) { return a(item.creator.userId ? R.profileUrl(item.creator.userId) : address({ category: S.kindOf(item.type) || 'models', creator: item.creator.name }), null, item.creator.name); }

  // ---- a card ----
  function card(item) {
    var node = el('li', 'item-card');
    var link = a(pageOf(item));
    var picture = S.picture(item, 'item-card-thumb');
    var name = el('div', 'item-card-name', item.name);
    name.title = item.name;
    if (item.creator.userId) picture.appendChild(el('span', 'item-tag', T('Radon')));
    if (item.type === 3) {
      picture.appendChild(S.playButton('/api/library/' + item.id + '/sound', item.name));
      if (item.seconds) picture.appendChild(el('span', 'dv-length', S.clock(item.seconds)));
    }
    return add(node, add(link, picture, name), add(el('div', 'item-card-by'), Lang.fill(T('By {0}'), maker(item))), add(el('div', 'item-card-foot'), item.own ? el('div', 'item-owned', T('Owned')) : R.priceNode(0)));
  }

  // ---- the list ----
  function libraryPage() {
    var state = parse(location.search);
    var turn = 0;
    var grid = $('library-grid');
    var status = $('library-status');
    var words = $('library-q');
    var inside = $('library-in');
    var options = $('search-options');
    var toggle = $('library-filters-toggle');
    var root = $('library-root');
    root.insertBefore(S.top('library'), root.firstChild);
    CATEGORIES.forEach(function (key) { inside.appendChild(new Option(S.KINDS[key].many, key)); });

    $('library-search').addEventListener('submit', function (event) {
      event.preventDefault();
      change({ search: words.value.trim(), category: inside.value, page: 1 });
    });
    toggle.addEventListener('click', function () { toggle.setAttribute('aria-expanded', options.classList.toggle('open') ? 'true' : 'false'); });
    window.addEventListener('popstate', function () { state = parse(location.search); draw(); });

    function change(patch) {
      Object.assign(state, patch);
      history.pushState(null, '', address(state));
      draw();
    }

    // Links, so a category can be opened in a new tab.
    function drawCategories() {
      var list = $('library-cats');
      list.textContent = '';
      CATEGORIES.forEach(function (key) {
        var link = a(address({ category: key, search: state.search, by: state.by }), null, S.KINDS[key].many);
        if (key === state.category) link.setAttribute('aria-current', 'page');
        link.addEventListener('click', function (event) {
          if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          change({ category: key, creator: '', page: 1 });
        });
        list.appendChild(add(el('li', 'cat-head'), link));
      });
    }

    function drawFilters() {
      var box = $('library-filters');
      box.textContent = '';
      var by = el('ul', 'filter-list');
      BY.forEach(function (entry) {
        if (entry[0] === 'roblox' && state.category === 'animations') return; // Roblox shared none
        var radio = el('input');
        radio.type = 'radio';
        radio.name = 'library-by';
        radio.checked = entry[0] === state.by;
        radio.addEventListener('change', function () { change({ by: entry[0], page: 1 }); });
        by.appendChild(add(el('li'), add(el('label'), radio, entry[1])));
      });
      var form = el('form', 'filter-inline');
      var name = R.input({ max: 50, value: state.creator, placeholder: T('Name'), label: T('Creator'), autocomplete: 'off' });
      form.addEventListener('submit', function (event) { event.preventDefault(); change({ creator: name.value.trim(), page: 1 }); });
      var go = R.button(T('Go'), 'btn-secondary btn-xs');
      go.type = 'submit';
      add(box, el('div', 'filter-label', T('Made by')), by, el('div', 'filter-label', T('Creator')), add(form, name, go));
    }

    function drawCrumbs() {
      var list = $('library-crumbs');
      list.textContent = '';
      function crumb(text, patch, className) {
        var node = R.button(text, '', function () { change(Object.assign({ page: 1 }, patch)); });
        node.className = className || '';
        list.appendChild(add(el('li'), node));
      }
      crumb(S.KINDS[state.category].many, { search: '', creator: '', by: 'all' });
      if (state.by !== 'all') crumb(BY.filter(function (entry) { return entry[0] === state.by; })[0][1], { by: 'all' }, 'crumb-filter');
      if (state.creator) crumb(state.creator, { creator: '' }, 'crumb-filter');
      if (state.search) crumb('“' + state.search + '”', { search: '' }, 'crumb-filter');
    }

    // How many pages there are is not known: one back, one on.
    function drawPager(page, more) {
      var nav = $('library-pager');
      nav.textContent = '';
      nav.classList.toggle('hidden', page === 1 && !more);
      function arrow(name, label, target, off) {
        var node = el('button');
        node.type = 'button';
        node.setAttribute('aria-label', label);
        node.disabled = off;
        node.appendChild(R.icon(name));
        node.addEventListener('click', function () { change({ page: target }); window.scrollTo(0, 0); });
        nav.appendChild(node);
      }
      arrow('prev', T('Previous page'), page - 1, page <= 1);
      nav.appendChild(el('span', null, T('Page {0}', page)));
      arrow('next', T('Next page'), page + 1, !more);
    }

    function draw() {
      words.value = state.search;
      inside.value = state.category;
      document.title = Lang.title(S.KINDS[state.category].many + ' - ' + T('Library') + ' - Radon');
      S.stopSound();
      drawCategories();
      drawFilters();
      drawCrumbs();
      load();
    }

    function load() {
      var mine = turn += 1;
      grid.classList.add('loading');
      status.className = 'status-line';
      status.textContent = '';
      if (!grid.children.length) status.appendChild(R.loadingState());
      R.call('GET', 'library?' + queryOf(state)).then(function (result) {
        if (mine !== turn) return;
        grid.classList.remove('loading');
        grid.textContent = '';
        status.textContent = '';
        if (!result.ok) {
          status.textContent = result.status === 502 && !result.data.error ? T('The game server isn’t answering. Try again in a minute.') : result.data.error || T('Could not load this.');
          status.className = 'status-line error';
          drawPager(state.page, false);
          return;
        }
        result.data.items.forEach(function (item) { grid.appendChild(card(item)); });
        if (!result.data.items.length) status.textContent = T('Nothing found.');
        drawPager(result.data.page, result.data.more);
      });
    }

    draw();
  }

  // ---- one thing ----
  function itemPage() {
    var root = $('library-item-root');
    var match = /^\/library\/(\d{1,15})/.exec(location.pathname);
    if (!match) { location.href = '/develop/library'; return; }
    Promise.all([R.call('GET', 'library/' + match[1]), R.loadMe()]).then(function (results) {
      root.textContent = '';
      if (results[0].ok) drawItem(root, results[0].data.item, results[1]);
      else root.appendChild(R.emptyState(results[0].data.error || T('This item could not be found.')));
    });
  }

  function drawItem(root, item, me) {
    var kind = S.kindOf(item.type) || 'models';
    var signedIn = Boolean(me && me.account);
    var mine = signedIn && item.creator.userId === Number(me.account.userId);
    document.title = Lang.title(item.name + ' - Radon');
    var crumbs = el('ul', 'crumbs item-crumbs');
    [[T('Library'), '/develop/library'], [S.KINDS[kind].many, address({ category: kind })]].forEach(function (pair) { crumbs.appendChild(add(el('li'), a(pair[1], null, pair[0]))); });

    var page = el('section', 'section-content item-page');
    var picture = S.picture(item, 'item-picture');
    var info = el('div', 'item-info');
    var by = add(el('p', 'item-by'), Lang.fill(T('By {0}'), maker(item)));
    add(info, el('h1', null, item.name), by);
    if (item.status === 'pending') info.appendChild(add(el('p', 'dv-state'), S.stateNode(item), ' ' + T('Others see it after an admin has looked at it.')));

    var row = el('div', 'item-buy');
    var action = el('div', 'item-action');
    add(row, R.priceNode(0), action);
    info.appendChild(row);
    if (item.type === 3 && item.file) info.appendChild(S.player(item.file, item.name, item.seconds));
    function drawAction() {
      action.textContent = '';
      if (mine) { action.appendChild(a('/develop/configure?id=' + item.id, 'btn btn-secondary btn-lg', T('Configure'))); return; }
      if (!signedIn) { action.appendChild(a(R.loginUrl(), 'btn btn-green btn-lg', T('Get'))); return; }
      var button = R.button(item.own ? T('Remove') : T('Get'), (item.own ? 'btn-secondary' : 'btn-green') + ' btn-lg', function () {
        button.disabled = true;
        R.call(item.own ? 'DELETE' : 'POST', 'library/' + item.id + '/take').then(function (result) {
          button.disabled = false;
          if (!result.ok) { R.feedback(result.data.error || T('That did not work. Try again.')); return; }
          item.own = !item.own;
          item.taken = Math.max(0, item.taken + (item.own ? 1 : -1));
          drawAction();
          taken.textContent = number(item.taken);
        });
      });
      action.appendChild(button);
      if (item.own) action.appendChild(el('span', 'item-owned', T('In Studio it is in your Toolbox.')));
    }

    var facts = el('dl', 'item-facts');
    function fact(name, value, className) {
      if (value === null || value === undefined || value === '') return null;
      var dd = el('dd', className || null, value);
      facts.appendChild(add(el('div'), el('dt', null, name), dd));
      return dd;
    }
    fact(T('Type'), item.typeName);
    var taken = fact(T('Taken'), number(item.taken));
    if (item.type === 3 && item.seconds) fact(T('Length'), S.clock(item.seconds));
    if (item.width) fact(T('Size'), item.width + ' x ' + item.height);
    fact(T('Created'), item.created && R.dayText(item.created));
    fact(T('Updated'), item.updated && R.dayText(item.updated));
    if (item.scripts !== null) fact(T('Scripts'), number(item.scripts));
    fact('ID', item.id);
    fact(T('Description'), item.description, 'item-description');
    drawAction();
    info.appendChild(facts);
    if (signedIn && !mine && item.creator.userId && R.reportLink) info.appendChild(add(el('div', 'report-line'), R.reportLink({ about: 'item', id: String(item.id) }, item.name)));
    add(root, crumbs, add(page, picture, info));
    if (item.creator.userId) moreFrom(root, item, kind);
  }

  function moreFrom(root, item, kind) {
    R.call('GET', 'library?' + queryOf({ category: kind, search: '', creator: item.creator.name, by: 'players', page: 1 })).then(function (result) {
      var others = result.ok ? result.data.items.filter(function (other) { return other.id !== item.id; }).slice(0, 7) : [];
      if (!others.length) return;
      var section = el('section', 'section');
      var list = el('ul', 'item-cards one-row');
      others.forEach(function (other) { list.appendChild(card(other)); });
      root.appendChild(add(section, R.sectionHead(T('More from {0}', item.creator.name), address({ category: kind, creator: item.creator.name, by: 'players' })), list));
    });
  }

  R.pages({ library: libraryPage, 'library-item': itemPage });
})();
