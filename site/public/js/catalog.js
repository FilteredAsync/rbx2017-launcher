// The catalog, an item's page and inventories.
(function () {
  'use strict';
  var R = window.Rbx;
  var $ = R.$, el = R.el, add = R.add, a = R.a, number = R.number, plural = R.plural;

  // ---- the catalog (2017's: a category tree, filters, sorts and pages) ----
  // Answers come from /api/catalog/search (the game server's lib/catalogsearch.js).
  var CATALOG = [
    ['all', T('All Categories'), [['all', T('All Categories')]]],
    ['featured', T('Featured'), [['all', T('All Featured Items')], ['accessories', T('Featured Accessories')], ['faces', T('Featured Faces')], ['gear', T('Featured Gear')], ['packages', T('Featured Packages')]]],
    ['collectibles', T('Collectibles'), [['all', T('All Collectibles')], ['accessories', T('Collectible Accessories')], ['faces', T('Collectible Faces')], ['gear', T('Collectible Gear')]]],
    ['clothing', T('Clothing'), [['all', T('All Clothing')], ['shirts', T('Shirts')], ['tshirts', T('T-Shirts')], ['pants', T('Pants')], ['packages', T('Packages')]]],
    ['bodyparts', T('Body Parts'), [['all', T('All Body Parts')], ['heads', T('Heads')], ['faces', T('Faces')], ['packages', T('Packages')]]],
    ['gear', T('Gear'), [['all', T('All Gear')], ['building', T('Building')], ['explosive', T('Explosive')], ['melee', T('Melee')], ['musical', T('Musical')], ['navigation', T('Navigation')], ['powerup', T('Power Up')], ['ranged', T('Ranged')], ['social', T('Social')], ['transport', T('Transport')]]],
    ['accessories', T('Accessories'), [['all', T('All Accessories')], ['hats', T('Hats')], ['hair', T('Hair')], ['face', T('Face')], ['neck', T('Neck')], ['shoulder', T('Shoulder')], ['front', T('Front')], ['back', T('Back')], ['waist', T('Waist')]]],
  ];
  var CATALOG_SORTS = [['relevance', T('Relevance')], ['favorited', T('Most Favorited')], ['bestselling', T('Bestselling')], ['updated', T('Recently Updated')], ['price-asc', T('Price (Low to High)')], ['price-desc', T('Price (High to Low)')]];
  // Links from the old catalog (?category=hats) and the launcher.
  var OLD_CATEGORIES = {
    hats: ['accessories', 'hats'], hair: ['accessories', 'hair'], face: ['accessories', 'face'], neck: ['accessories', 'neck'],
    shoulder: ['accessories', 'shoulder'], front: ['accessories', 'front'], back: ['accessories', 'back'], waist: ['accessories', 'waist'],
    faces: ['bodyparts', 'faces'], heads: ['bodyparts', 'heads'], packages: ['bodyparts', 'packages'], torsos: ['bodyparts', 'packages'],
    rightarms: ['bodyparts', 'packages'], leftarms: ['bodyparts', 'packages'], rightlegs: ['bodyparts', 'packages'], leftlegs: ['bodyparts', 'packages'],
    shirts: ['clothing', 'shirts'], pants: ['clothing', 'pants'], tshirts: ['clothing', 'tshirts'], limiteds: ['collectibles', 'all'],
  };
  // An item's place in the tree, by asset type (the item page's links to it).
  var TYPE_PLACE = {
    8: ['accessories', 'hats'], 41: ['accessories', 'hair'], 42: ['accessories', 'face'], 43: ['accessories', 'neck'], 44: ['accessories', 'shoulder'],
    45: ['accessories', 'front'], 46: ['accessories', 'back'], 47: ['accessories', 'waist'], 17: ['bodyparts', 'heads'], 18: ['bodyparts', 'faces'],
    11: ['clothing', 'shirts'], 2: ['clothing', 'tshirts'], 12: ['clothing', 'pants'], 19: ['gear', 'all'], 32: ['bodyparts', 'packages'],
  };

  function catalogCategory(key) {
    for (var i = 0; i < CATALOG.length; i++) if (CATALOG[i][0] === key) return CATALOG[i];
    return null;
  }
  function catalogSubName(category, sub) {
    var entry = catalogCategory(category);
    var found = entry && entry[2].filter(function (pair) { return pair[0] === sub; })[0];
    return found ? found[1] : '';
  }

  // The search as the address says it.
  function catalogState(search) {
    var p = new URLSearchParams(search);
    var s = {
      category: p.get('category') || (p.get('keyword') || p.get('q') || p.get('creator') ? 'all' : 'featured'), sub: p.get('sub') || 'all',
      keyword: (p.get('keyword') || p.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 50),
      creator: (p.get('creator') || '').trim().slice(0, 20), min: p.get('min') || '', max: p.get('max') || '',
      free: p.get('free') === '1', sort: p.get('sort') || '', era: p.get('era') === 'any' || p.get('era') === 'here' ? p.get('era') : 'classic',
      unavailable: p.get('unavailable') === 'show', page: Math.min(400, Math.max(1, parseInt(p.get('page'), 10) || 1)),
    };
    if (OLD_CATEGORIES[s.category]) { s.sub = OLD_CATEGORIES[s.category][1]; s.category = OLD_CATEGORIES[s.category][0]; }
    if (s.category === 'gear' && !p.get('sub')) s.sub = 'all';
    var category = catalogCategory(s.category);
    if (!category) { s.category = 'featured'; category = catalogCategory('featured'); }
    if (!category[2].some(function (pair) { return pair[0] === s.sub; })) s.sub = 'all';
    if (!/^[A-Za-z0-9_ ]*$/.test(s.creator)) s.creator = '';
    if (!/^\d{1,8}$/.test(s.min)) s.min = '';
    if (!/^\d{1,8}$/.test(s.max)) s.max = '';
    if (!CATALOG_SORTS.some(function (pair) { return pair[0] === s.sort; })) s.sort = '';
    return s;
  }

  function catalogQuery(s) {
    var q = new URLSearchParams();
    if (s.category !== 'featured' || s.keyword || s.creator) q.set('category', s.category);
    if (s.sub !== 'all') q.set('sub', s.sub);
    if (s.keyword) q.set('keyword', s.keyword);
    if (s.creator) q.set('creator', s.creator);
    if (s.free) q.set('free', '1');
    else {
      if (s.min) q.set('min', s.min);
      if (s.max) q.set('max', s.max);
    }
    if (s.sort) q.set('sort', s.sort);
    if (s.era !== 'classic') q.set('era', s.era);
    if (s.unavailable) q.set('unavailable', 'show');
    if (s.page > 1) q.set('page', String(s.page));
    return q;
  }

  function radioList(name, options, current, onPick) {
    var list = el('ul', 'filter-list');
    options.forEach(function (option) {
      var item = el('li');
      var label = el('label');
      var radio = el('input');
      radio.type = 'radio';
      radio.name = name;
      radio.value = option[0];
      radio.checked = option[0] === current;
      radio.addEventListener('change', function () { if (radio.checked) onPick(option[0]); });
      label.appendChild(radio);
      label.appendChild(document.createTextNode(option[1]));
      item.appendChild(label);
      if (option[2]) item.appendChild(option[2]);
      list.appendChild(item);
    });
    return list;
  }

  function catalogPage() {
    var state = catalogState(location.search);
    var me = null;
    var grid = $('catalog-grid');
    var status = $('catalog-status');
    var pager = $('catalog-pager');
    var asked = 0;

    var inCategory = $('catalog-in');
    CATALOG.forEach(function (entry) {
      var option = el('option', null, entry[1]);
      option.value = entry[0];
      inCategory.appendChild(option);
    });
    var sortSelect = $('catalog-sort');
    CATALOG_SORTS.forEach(function (pair) {
      var option = el('option', null, pair[1]);
      option.value = pair[0];
      sortSelect.appendChild(option);
    });
    sortSelect.addEventListener('change', function () { change({ sort: sortSelect.value, page: 1 }); });
    $('catalog-search').addEventListener('submit', function (event) {
      event.preventDefault();
      var category = inCategory.value === 'featured' ? 'all' : inCategory.value;
      change({ keyword: $('catalog-q').value.replace(/\s+/g, ' ').trim().slice(0, 50), category: category, sub: category === state.category ? state.sub : 'all', page: 1, sort: '' });
    });
    var toggle = $('catalog-filters-toggle');
    toggle.addEventListener('click', function () {
      var open = !$('search-options').classList.contains('open');
      $('search-options').classList.toggle('open', open);
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });

    function change(patch) {
      Object.keys(patch).forEach(function (key) { state[key] = patch[key]; });
      var query = catalogQuery(state).toString();
      history.pushState(null, '', '/catalog' + (query ? '?' + query : ''));
      draw();
      load();
    }
    window.addEventListener('popstate', function () {
      state = catalogState(location.search);
      draw();
      load();
    });

    function drawTree() {
      var menu = $('catalog-cats');
      menu.textContent = '';
      CATALOG.forEach(function (entry) {
        var item = el('li');
        var head = el('div', 'cat-head');
        var link = el('a', null, entry[0] === 'all' ? T('View All Items') : entry[1]);
        link.href = '/catalog?category=' + entry[0];
        if (state.category === entry[0]) link.setAttribute('aria-current', 'true');
        link.addEventListener('click', function (event) {
          event.preventDefault();
          change({ category: entry[0], sub: 'all', page: 1 });
        });
        head.appendChild(link);
        var subs = null;
        if (entry[2].length > 1) {
          var open = state.category === entry[0];
          var plus = el('button', 'cat-toggle' + (open ? ' open' : ''));
          plus.type = 'button';
          plus.setAttribute('aria-label', open ? T('Hide {0}', entry[1]) : T('Show {0}', entry[1]));
          plus.setAttribute('aria-expanded', open ? 'true' : 'false');
          head.appendChild(plus);
          subs = el('ul', 'cat-subs' + (open ? '' : ' hidden'));
          entry[2].forEach(function (pair) {
            var subItem = el('li');
            var subLink = el('a', null, pair[1]);
            subLink.href = '/catalog?category=' + entry[0] + (pair[0] === 'all' ? '' : '&sub=' + pair[0]);
            if (state.category === entry[0] && state.sub === pair[0]) subLink.setAttribute('aria-current', 'true');
            subLink.addEventListener('click', function (event) {
              event.preventDefault();
              change({ category: entry[0], sub: pair[0], page: 1 });
            });
            subItem.appendChild(subLink);
            subs.appendChild(subItem);
          });
          plus.addEventListener('click', function () {
            var opening = subs.classList.contains('hidden');
            subs.classList.toggle('hidden', !opening);
            plus.classList.toggle('open', opening);
            plus.setAttribute('aria-expanded', opening ? 'true' : 'false');
          });
        }
        item.appendChild(head);
        if (subs) item.appendChild(subs);
        menu.appendChild(item);
      });
    }

    function drawFilters() {
      var box = $('catalog-filters');
      box.textContent = '';
      function label(text) { box.appendChild(el('div', 'filter-label', text)); }

      label(T('Creator'));
      var creatorName = el('input');
      creatorName.type = 'text';
      creatorName.placeholder = T('Username');
      creatorName.maxLength = 20;
      creatorName.setAttribute('aria-label', T('Creator name'));
      var robloxMade = /^roblox$/i.test(state.creator);
      if (state.creator && !robloxMade) creatorName.value = state.creator;
      var creatorGo = el('button', 'btn btn-secondary btn-xs', T('Go'));
      creatorGo.type = 'button';
      function pickCreator() {
        var name = creatorName.value.trim().replace(/[^A-Za-z0-9_ ]/g, '');
        if (name) change({ creator: name, page: 1, era: 'any' });
      }
      creatorGo.addEventListener('click', pickCreator);
      creatorName.addEventListener('keydown', function (event) { if (event.key === 'Enter') { event.preventDefault(); pickCreator(); } });
      var creatorRow = el('div', 'filter-inline');
      creatorRow.appendChild(creatorName);
      creatorRow.appendChild(creatorGo);
      box.appendChild(radioList('creator', [['', T('All Creators')], ['roblox', T('Roblox')], ['custom', '', creatorRow]],
        !state.creator ? '' : robloxMade ? 'roblox' : 'custom', function (value) {
          if (value === 'custom') { creatorName.focus(); return; }
          change({ creator: value === 'roblox' ? T('Roblox') : '', page: 1 });
        }));

      label(T('Price'));
      var min = el('input');
      min.type = 'number';
      min.min = '0';
      min.placeholder = T('Min');
      min.setAttribute('aria-label', T('Lowest price'));
      min.value = state.min;
      var max = el('input');
      max.type = 'number';
      max.min = '0';
      max.placeholder = T('Max');
      max.setAttribute('aria-label', T('Highest price'));
      max.value = state.max;
      var priceGo = el('button', 'btn btn-secondary btn-xs', T('Go'));
      priceGo.type = 'button';
      function pickPrice() {
        var low = /^\d{1,8}$/.test(min.value) ? min.value : '';
        var high = /^\d{1,8}$/.test(max.value) ? max.value : '';
        change({ min: low, max: high, free: false, page: 1 });
      }
      priceGo.addEventListener('click', pickPrice);
      [min, max].forEach(function (input) {
        input.addEventListener('keydown', function (event) { if (event.key === 'Enter') { event.preventDefault(); pickPrice(); } });
      });
      var priceRow = el('div', 'filter-inline');
      priceRow.appendChild(min);
      priceRow.appendChild(el('span', 'to', T('to')));
      priceRow.appendChild(max);
      priceRow.appendChild(priceGo);
      box.appendChild(radioList('price', [['any', T('Any Price')], ['free', T('Free')], ['range', 'R$', priceRow]],
        state.free ? 'free' : state.min || state.max ? 'range' : 'any', function (value) {
          if (value === 'range') { min.focus(); return; }
          change({ free: value === 'free', min: '', max: '', page: 1 });
        }));

      label(T('Made'));
      box.appendChild(radioList('era', [['classic', T('Before 2018')], ['any', T('Any year')], ['here', T('On Radon')]], state.era, function (value) {
        // Only clothes are made here.
        change(value === 'here' && state.category !== 'all' && state.category !== 'clothing' ? { era: value, category: 'clothing', sub: 'all', page: 1 } : { era: value, page: 1 });
      }));

      label(T('Unavailable Items'));
      box.appendChild(radioList('unavailable', [['hide', T('Hide')], ['show', T('Show')]], state.unavailable ? 'show' : 'hide', function (value) {
        change({ unavailable: value === 'show', page: 1 });
      }));
    }

    function crumb(text, onClick, className) {
      var item = el('li');
      var button = el('button', className || null, text);
      button.type = 'button';
      button.addEventListener('click', onClick);
      item.appendChild(button);
      return item;
    }

    function drawCrumbs() {
      var list = $('catalog-crumbs');
      list.textContent = '';
      var category = catalogCategory(state.category);
      list.appendChild(crumb(category[1], function () { change({ sub: 'all', page: 1 }); }));
      if (state.sub !== 'all') list.appendChild(crumb(catalogSubName(state.category, state.sub), function () { change({ page: 1 }); }));
      if (state.creator) list.appendChild(crumb((/^roblox$/i.test(state.creator) ? T('Roblox') : state.creator), function () { change({ creator: '', page: 1 }); }, 'crumb-filter'));
      if (state.free) list.appendChild(crumb(T('Free'), function () { change({ free: false, page: 1 }); }, 'crumb-filter'));
      else if (state.min || state.max) {
        var text = state.min && state.max ? 'R$ ' + number(state.min) + ' - ' + number(state.max) : state.min ? T('R$ {0} and up', number(state.min)) : T('R$ {0} and below', number(state.max));
        list.appendChild(crumb(text, function () { change({ min: '', max: '', page: 1 }); }, 'crumb-filter'));
      }
      if (state.era !== 'classic') list.appendChild(crumb(state.era === 'here' ? T('Made on Radon') : T('Any year'), function () { change({ era: 'classic', page: 1 }); }, 'crumb-filter'));
      if (state.unavailable) list.appendChild(crumb(T('Unavailable shown'), function () { change({ unavailable: false, page: 1 }); }, 'crumb-filter'));
      if (state.keyword) list.appendChild(crumb('“' + state.keyword + '”', function () { $('catalog-q').value = ''; change({ keyword: '', page: 1, sort: '' }); }, 'crumb-filter'));
    }

    function draw() {
      $('catalog-q').value = state.keyword;
      inCategory.value = state.category;
      sortSelect.value = state.sort || (state.keyword ? 'relevance' : 'favorited');
      drawTree();
      drawFilters();
      drawCrumbs();
      var featured = state.category === 'featured' && state.sub === 'all' && !state.keyword && state.page === 1;
      $('catalog-featured').classList.toggle('hidden', !featured);
      grid.classList.toggle('splash', featured); // five big ones first
      var title = state.keyword ? '“' + state.keyword + '”' : state.sub !== 'all' ? catalogSubName(state.category, state.sub) : catalogCategory(state.category)[1];
      document.title = Lang.title(title + ' - Catalog - Radon');
    }

    function drawPager(page, pages) {
      pager.textContent = '';
      pager.classList.toggle('hidden', pages <= 1);
      if (pages <= 1) return;
      var nav = R.pager(page, pages, function (target) { change({ page: target }); scrollTo(0, 0); });
      while (nav.firstChild) pager.appendChild(nav.firstChild);
    }

    function load() {
      var mine = ++asked;
      var query = catalogQuery(state);
      grid.classList.add('loading');
      status.className = 'status-line';
      status.textContent = state.keyword ? T('Searching…') : '';
      R.call('GET', 'catalog/search' + (query.toString() ? '?' + query : '')).then(function (result) {
        if (mine !== asked) return;
        grid.classList.remove('loading');
        grid.textContent = '';
        var count = $('catalog-count');
        count.textContent = '';
        if (!result.ok) {
          status.textContent = result.data.error || T('The catalog did not answer. Try again in a minute.');
          status.className = 'status-line error';
          drawPager(1, 1);
          return;
        }
        var data = result.data;
        var signedIn = Boolean(me && me.account);
        (data.items || []).forEach(function (item) { grid.appendChild(R.items.card(item, signedIn, 'li')); });
        if (data.total) {
          var first = (data.page - 1) * data.perPage + 1;
          count.appendChild(el('span', null, number(first) + ' - ' + number(first + data.items.length - 1)));
          count.appendChild(el('span', null, T('of {0}', plural(data.total, 'result', 'results'))));
          status.textContent = signedIn ? '' : T('Log in to buy items.');
        } else {
          grid.appendChild(el('li', 'empty-state wide', state.keyword ? T('No items found.') : T('Nothing here yet.')));
          status.textContent = '';
        }
        if (data.page && data.page !== state.page) {
          state.page = data.page;
          history.replaceState(null, '', '/catalog' + (catalogQuery(state).toString() ? '?' + catalogQuery(state) : ''));
        }
        drawPager(data.page || 1, data.pages || 1);
      });
    }

    draw();
    R.loadMe().then(function (data) {
      me = data;
      load();
    });
  }

  // ---- an item's page: picture left, name, the grey labels, Buy on the right ----
  function itemPage() {
    var root = $('item-root');
    var match = /^\/catalog\/(\d{1,15})/.exec(location.pathname);
    if (!match) { location.href = '/catalog'; return; }
    Promise.all([R.call('GET', 'item/' + match[1]), R.loadMe()]).then(function (results) {
      var result = results[0];
      var me = results[1];
      root.textContent = '';
      if (!result.ok) { root.appendChild(R.emptyState(result.data.error || T('This item could not be found.'))); return; }
      drawItem(root, result.data, me);
    });
  }

  function drawItem(root, item, me) {
    document.title = Lang.title(item.name + ' - Radon');
    var place = TYPE_PLACE[item.typeId];
    var page = el('section', 'section-content item-page');
    var picture = R.items.picture({ kind: 'asset', id: item.id }, 'item-picture');
    if (item.limited) picture.appendChild(el('span', 'item-tag', T('Limited')));
    var info = el('div', 'item-info');
    add(info, el('h1', null, item.name), add(el('p', 'item-by'), add(el('span'), Lang.fill(T('By {0}'), a(item.creatorId ? '/users/' + item.creatorId + '/profile' : R.items.creatorUrl(item.creator), null, item.creator))), R.bcTag(item.creatorMembership),
      item.owned ? add(el('span', 'item-have'), R.icon('check'), T('Item Owned')) : null));

    var facts = el('dl', 'item-facts');
    function fact(name, value, className) {
      if (value === null || value === undefined || value === '') return null;
      var dd = el('dd', className || null, typeof value === 'object' ? null : value);
      if (typeof value === 'object') dd.appendChild(value);
      add(facts, add(el('div'), el('dt', null, name), dd));
      return dd;
    }
    var row = el('div', 'item-buy');
    var action = el('div', 'item-action');
    var stock = item.limitedInfo;
    var signedIn = Boolean(me && me.account);
    var price = add(el('dd'), R.priceNode(item.price, 'big'));
    if (item.limited && item.classic) price.appendChild(add(el('p', 'item-more'), Lang.fill(T('See more {0}'), a('#resellers', null, T('Resellers')))));
    add(row, add(el('dl', 'item-facts'), add(el('div'), el('dt', null, item.limited ? T('Best Price') : T('Price')), price)), action);
    info.appendChild(row);

    if (item.owned && !item.limited) {
      add(action, R.items.wearLink(item, 'btn btn-secondary btn-lg'), signedIn && item.creatorId === Number(me.account.userId) ? a('/develop/configure?id=' + item.id, null, T('Configure')) : null);
    } else if (item.limited && !item.classic) {
      action.appendChild(el('span', 'item-owned', T('Only limiteds made before 2018 are sold here.')));
    } else if (item.price !== null) {
      action.appendChild(R.button(item.price === 0 ? T('Get') : T('Buy'), 'btn-green btn-lg', function () {
        R.items.buy({ kind: 'asset', id: item.id, price: item.price, name: item.name, from: item.creator }).then(function (bought) { if (bought) location.reload(); });
      }));
    } else if (item.limited) {
      action.appendChild(el('span', 'item-owned', signedIn ? T('Nobody is selling one right now.') : T('Not for sale right now.')));
    }

    row.classList.toggle('only-words', !action.querySelector('.btn'));

    if (item.limited && item.classic && stock) {
      fact(T('Left here'), stock.remaining > 0 ? T('{0} of {1}', number(stock.remaining), number(stock.stock)) : T('Sold out'));
      fact(T('Average price'), stock.rap ? R.priceNode(stock.rap) : null);
    }
    var type = (place && place[0] === 'accessories' ? T('Accessory') + ' | ' : '') + T.server(item.typeName || '');
    fact(T('Type'), type && place ? a('/catalog?category=' + place[0] + (place[1] === 'all' ? '' : '&sub=' + place[1]), null, type) : type);
    fact(T('Description'), item.description, 'item-description');
    info.appendChild(facts);
    if (signedIn && !/^roblox$/i.test(item.creator) && item.creatorId !== Number(me.account.userId)) {
      page.appendChild(R.moreMenu([[T('Report Abuse'), function () { R.report({ about: 'item', id: String(item.id) }, item.name); }]], T('More')));
    }
    add(page, picture, info);
    root.appendChild(page);
    if (item.limited && item.classic) resellers(root, item, me);
    moreLike(root, item, signedIn, place);
  }

  // A limited's sellers and your own copies (lib/limiteds.js on the game server).
  function resellers(root, item, me) {
    var section = root.appendChild(el('section', 'section hidden'));
    R.call('GET', 'limiteds/item/' + item.id).then(function (result) {
      if (!result.ok) return;
      var data = result.data;
      if (data.owned && data.owned.length) {
        section.appendChild(el('h2', null, T('Your Copies')));
        var mine = section.appendChild(el('ul', 'stack-list'));
        var left = item.limitedInfo ? item.limitedInfo.remaining : 0;
        data.owned.forEach(function (copy) {
          // Copies can be resold once the stock here is gone.
          if (left > 0 && !copy.listed) {
            mine.appendChild(add(el('li', 'seller-row'), el('b', null, '#' + copy.serial), el('span', 'text-secondary', T('You can sell it when the stock here is gone.'))));
            return;
          }
          var price = R.input({ type: 'number', placeholder: T('Price'), label: T('Price') });
          price.min = '1';
          price.className = 'text-input short';
          if (copy.listed) price.value = String(copy.listed);
          var line = add(el('li', 'seller-row'), el('b', null, '#' + copy.serial), copy.listed ? el('span', 'text-secondary', T('On sale')) : el('span', 'text-secondary', T('Not on sale')), price,
            R.button(copy.listed ? T('Change') : T('Sell'), 'btn-secondary btn-sm', function () {
              R.call('POST', 'limiteds/' + copy.uaid + '/sell', { price: Number(price.value) }).then(function (r) {
                if (!r.ok) { R.feedback(r.data.error || T('That did not work.')); return; }
                section.remove();
                resellers(root, item, me);
                R.feedback(T('On sale for R$ {0}. You get 70%.', number(price.value)), true);
              });
            }));
          if (copy.listed) {
            line.appendChild(R.button(T('Take Off Sale'), 'btn-secondary btn-sm', function () {
              R.call('POST', 'limiteds/' + copy.uaid + '/sell', { price: null }).then(function () { location.reload(); });
            }));
          }
          mine.appendChild(line);
        });
      }
      section.appendChild(el('h2', null, T('Resellers'))).id = 'resellers';
      if (!data.listings.length) section.appendChild(R.emptyState(T('Nobody is selling one right now.')));
      else {
        var list = section.appendChild(el('ul', 'stack-list'));
        data.listings.forEach(function (listing) {
          list.appendChild(add(el('li', 'seller-row'), R.avatarPicture(listing.seller.userId, listing.seller.name),
            add(el('span', 'seller-name'), add(el('span'), a(R.profileUrl(listing.seller.userId), null, listing.seller.name), R.bcTag(listing.seller.membership)), el('span', 'text-secondary', T('Serial #{0}', listing.serial))), R.priceNode(listing.price)));
        });
      }
      section.classList.remove('hidden');
    });
  }

  // Recommended: more of its kind, or more by someone here.
  function moreLike(root, item, signedIn, place) {
    var query = new URLSearchParams(place && !item.creatorId ? { category: place[0], sub: place[1] } : { category: 'all', creator: item.creator, era: item.creatorId ? 'here' : 'any', sort: 'favorited' });
    R.call('GET', 'catalog/search?' + query).then(function (result) {
      var others = result.ok && Array.isArray(result.data.items) ? result.data.items.filter(function (other) { return other.id !== String(item.id); }).slice(0, 7) : [];
      if (!others.length) return;
      var section = el('section', 'section');
      section.appendChild(R.sectionHead(place && !item.creatorId ? T('Recommended') : T('More from {0}', item.creator), '/catalog?' + query));
      var list = el('ul', 'item-cards one-row');
      others.forEach(function (other) { list.appendChild(R.items.card(other, signedIn, 'li')); });
      section.appendChild(list);
      root.appendChild(section);
    });
  }

  // ---- what someone owns ----
  function inventoryPage() {
    var match = /^\/users\/(\d{1,15})\/inventory/.exec(location.pathname);
    if (!match) { location.href = '/'; return; }
    var userId = match[1];
    var asked = new URLSearchParams(location.search).get('category');
    var category = R.items.CATEGORIES.some(function (entry) { return entry[0] === asked; }) ? asked : 'hats';
    var grid = $('inventory-grid');
    var status = $('inventory-status');
    R.sideMenu($('inventory-cats'), R.items.CATEGORIES, category, function (key) { return '/users/' + userId + '/inventory?category=' + key; });
    grid.appendChild(R.loadingState());
    var own = false;
    R.loadMe().then(function (me) {
      own = Boolean(me && me.account && String(me.account.userId) === userId);
      return R.getJson('inventory/' + userId + '?category=' + category + (own ? '&mine=1' : ''));
    }).then(function (result) {
      grid.textContent = '';
      if (!result.ok || !result.data) { status.textContent = (result.data && result.data.error) || T('Could not load this inventory.'); status.className = 'status-line error'; return; }
      var data = result.data;
      $('inventory-heading').textContent = own ? T('My Inventory') : T('{0}’s Inventory', data.name);
      document.title = Lang.title(T('{0}’s Inventory', data.name) + ' - Radon');
      data.items.forEach(function (item) { grid.appendChild(R.items.card(item, false)); });
      if (!data.items.length) grid.appendChild(el('div', 'empty-state wide', T('Nothing here yet.')));
    });
  }

  R.pages({ catalog: catalogPage, item: itemPage, inventory: inventoryPage });
})();
