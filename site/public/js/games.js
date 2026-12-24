// The games page and a game's own page.
(function () {
  'use strict';
  var R = window.Rbx;
  var $ = R.$, el = R.el, add = R.add, a = R.a, button = R.button, number = R.number, icon = R.icon;

  // ---- all games ----
  function gamesPage() {
    var params = new URLSearchParams(location.search);
    var q = (params.get('q') || '').trim().slice(0, 60);
    var sort = R.SORTS[params.get('sort')] ? params.get('sort') : '';
    var content = $('games-content');
    var select = $('sort-select');
    var heading = $('games-heading');
    select.value = sort;
    select.addEventListener('change', function () {
      location.href = select.value ? '/games?sort=' + encodeURIComponent(select.value) : '/games';
    });
    if (q) {
      heading.textContent = 'Results for “' + q + '”';
      document.title = q + ' - Games - rbx2017';
    } else if (sort) {
      heading.textContent = R.SORTS[sort].title;
      document.title = R.SORTS[sort].title + ' Games - rbx2017';
    }
    R.skeletonCards(content.appendChild(el('div', 'game-grid')), 12);

    R.gamesWithVotes().then(function (result) {
      content.textContent = '';
      R.offlineAlert(result, content);
      if (!result.games) return;
      var games = result.games;
      if (q) {
        var needle = q.toLowerCase();
        var inName = function (game) { return game.name.toLowerCase().indexOf(needle) !== -1 ? 0 : 1; };
        var found = games.filter(function (game) {
          return (game.name + ' ' + game.creator + ' ' + game.description).toLowerCase().indexOf(needle) !== -1;
        }).sort(function (x, y) { return inName(x) - inName(y) || R.SORTS.popular.compare(x, y); });
        var line = el('p', 'result-line');
        add(line, R.plural(found.length, 'game', 'games') + ' ', a('/games', null, 'Show all games'));
        content.appendChild(line);
        if (found.length) { content.appendChild(R.gameGrid(found)); return; }
        content.appendChild(R.emptyState('No games match that.'));
        content.appendChild(R.gameRow('Popular', R.sorted(games, 'popular').slice(0, 18), '/games?sort=popular'));
        return;
      }
      if (!games.length) { content.appendChild(R.emptyState('No games yet.')); return; }
      if (sort) { content.appendChild(R.gameGrid(R.sorted(games, sort))); return; }
      ['popular', 'top-rated', 'recent'].forEach(function (key) {
        content.appendChild(R.gameRow(R.SORTS[key].title, R.sorted(games, key), '/games?sort=' + key));
      });
    });
  }

  // ---- one game ----
  function gamePage() {
    var match = /^\/games\/(\d{1,15})(?:\/|$)/.exec(location.pathname);
    var root = $('game-root');
    if (!match) { notFound(root); return; }
    var placeId = match[1];
    Promise.all([R.loadGames(), R.getJson('game/' + placeId)]).then(function (results) {
      var list = results[0];
      var page = results[1];
      var game = list.games ? list.games.filter(function (g) { return g.placeId === placeId; })[0] : null;
      root.textContent = '';
      if (!list.games && !page.ok) { R.offlineAlert(list, root); return; }
      if (!game) { notFound(root); return; }
      R.offlineAlert(list, root);
      renderGame(root, game, page.ok ? page.data : null, list.games);
    });
  }

  function notFound(root) {
    root.textContent = '';
    document.title = 'Game not found - rbx2017';
    var box = el('div', 'not-found');
    add(box, el('div', 'big', '404'), el('h1', null, 'This game isn’t here.'), a('/games', 'btn btn-primary', 'Browse games'));
    root.appendChild(box);
  }

  function renderGame(root, game, page, allGames) {
    document.title = game.name + ' - rbx2017';
    var canonical = R.gameUrl(game);
    if (location.pathname !== canonical) history.replaceState(null, '', canonical + location.search + location.hash);

    var main = el('section', 'game-main section-content');
    var media = el('div', 'game-media');
    var src = R.thumbUrl(game);
    if (src) {
      var backdrop = el('div', 'game-media-backdrop');
      backdrop.style.backgroundImage = 'url("' + src + '")';
      var img = el('img');
      img.src = src;
      img.alt = game.name;
      add(media, backdrop, img);
    } else {
      media.appendChild(R.coverFor(game));
    }

    var calls = el('div', 'game-calls');
    calls.appendChild(el('h1', 'game-name', game.name));
    if (game.creator) calls.appendChild(add(el('p', 'game-creator'), 'By ', game.creatorId ? a(R.profileUrl(game.creatorId), null, game.creator) : el('span', null, game.creator)));
    var playArea = el('div', 'game-play-area');
    var playButton = button('', 'btn-green game-play' + (game.online ? '' : ' offline'), function () { R.play(game); });
    playButton.setAttribute('aria-label', 'Play ' + game.name);
    playButton.appendChild(icon('play'));
    playArea.appendChild(playButton);
    if (!game.online) playArea.appendChild(el('p', 'game-play-note', 'Game servers are offline right now.'));
    calls.appendChild(playArea);
    calls.appendChild(voteBox(game, page));
    add(main, media, calls);
    root.appendChild(main);

    var badges = page && Array.isArray(page.badges) ? page.badges : [];
    var passes = page && Array.isArray(page.passes) ? page.passes : [];
    var tabs = R.pageTabs([['about', 'About'], ['store', 'Store', passes.length], ['servers', 'Servers', game.servers.length]]);
    root.appendChild(tabs.bar);
    Object.keys(tabs.panels).forEach(function (key) { root.appendChild(tabs.panels[key]); });
    aboutPanel(tabs.panels.about, game, page, badges, passes, allGames);
    storePanel(tabs.panels.store, game, passes, page);
    serversPanel(tabs.panels.servers, game);
    tabs.select(location.hash.slice(1) || 'about', false);

    // What only you see: your vote, and which badges and passes you have.
    R.loadMe().then(function (me) {
      if (!me || !me.account) return;
      R.call('GET', 'game/' + game.placeId + '/mine').then(function (result) {
        if (!result.ok) return;
        document.dispatchEvent(new CustomEvent('rbx:votes', { detail: result.data.votes }));
        result.data.badges.concat(result.data.passes).forEach(function (id) {
          var node = root.querySelector('[data-item="' + id + '"]');
          if (node) { node.classList.add('owned'); node.querySelector('.own-mark').classList.remove('hidden'); }
        });
      });
    });
  }

  // Thumbs with their counts and the bar between them. Voting needs an account.
  function voteBox(game, page) {
    var v = page && page.votes ? page.votes : R.votes[game.placeId] || { up: 0, down: 0 };
    var mine = 0;
    var box = el('div', 'game-votes');
    var bar = R.voteBar(game.placeId);
    function thumb(value, name, label) {
      var node = el('button', 'vote-button ' + name);
      node.type = 'button';
      node.setAttribute('aria-label', label);
      node.title = label;
      var count = el('span');
      add(node, icon(name), count);
      node.addEventListener('click', function () {
        R.loadMe().then(function (me) {
          if (!me || !me.account) { location.href = R.loginUrl(); return; }
          var next = mine === value ? 0 : value;
          R.post('game/' + game.placeId + '/vote', { vote: next }).then(function (result) {
            if (!result.ok) { R.feedback(result.data.error || 'Your vote did not count. Try again.'); return; }
            draw(Object.assign({ mine: next }, result.data.votes));
          });
        });
      });
      return { node: node, count: count, value: value };
    }
    var up = thumb(1, 'up', 'I like this game');
    var down = thumb(-1, 'down', "I don't like this game");
    function draw(votes) {
      mine = votes.mine || 0;
      R.votes[game.placeId] = { up: votes.up, down: votes.down };
      up.count.textContent = R.short(votes.up);
      down.count.textContent = R.short(votes.down);
      [up, down].forEach(function (thumbs) {
        thumbs.node.classList.toggle('on', mine === thumbs.value);
        thumbs.node.setAttribute('aria-pressed', mine === thumbs.value ? 'true' : 'false');
      });
      R.paintBar(bar);
    }
    document.addEventListener('rbx:votes', function (event) { draw(event.detail); });
    add(box, up.node, bar, down.node);
    draw(v);
    return box;
  }

  function aboutPanel(panel, game, page, badges, passes, allGames) {
    var row = el('div', 'about-row');
    var about = el('section', 'section game-about');
    about.appendChild(el('h2', null, 'Description'));
    var card = el('div', 'section-content');
    var text = el('p', 'game-description', game.description || 'No description.');
    card.appendChild(text);
    if (game.description && (game.description.length > 600 || game.description.split('\n').length > 10)) {
      text.classList.add('collapsed');
      var more = el('button', 'link-button', 'Read More');
      more.type = 'button';
      more.addEventListener('click', function () { more.textContent = text.classList.toggle('collapsed') ? 'Read More' : 'Show Less'; });
      card.appendChild(more);
    }
    var stats = el('dl', 'game-stats');
    [
      ['Playing', number(game.playing)],
      ['Visits', page && page.visits !== null && page.visits !== undefined ? R.short(page.visits) : null],
      ['Max Players', game.maxPlayers ? number(game.maxPlayers) : null],
      ['Servers', number(game.servers.length)],
      ['Badges', page && page.badges ? number(page.badges.length) : null],
      ['Passes', page && page.passes ? number(page.passes.length) : null],
    ].forEach(function (pair) {
      if (pair[1] !== null) stats.appendChild(add(el('div'), el('dt', null, pair[0]), el('dd', null, pair[1])));
    });
    card.appendChild(stats);
    about.appendChild(card);
    add(row, about, R.adSlot('rectangle'));
    panel.appendChild(row);

    if (badges.length) {
      var section = el('section', 'section');
      section.appendChild(el('h2', null, 'Game Badges'));
      var list = el('ul', 'stack-list');
      badges.forEach(function (badge) {
        var line = el('li', 'badge-row');
        line.dataset.item = badge.id;
        var words = el('div', 'badge-words');
        add(words, el('h3', null, badge.name), badge.description ? el('p', null, badge.description) : null);
        add(line, itemIcon(game, badge), words, el('span', 'own-mark hidden', 'You have this'));
        list.appendChild(line);
      });
      section.appendChild(list);
      panel.appendChild(section);
    }

    var others = R.sorted(allGames.filter(function (g) { return g.placeId !== game.placeId; }), 'popular').slice(0, 14);
    if (others.length) {
      panel.appendChild(R.gameRow('Recommended Games', others));
      R.loadVotes();
    }
  }

  function itemIcon(game, item) {
    if (!item.icon) return el('span', 'icon-blank');
    var img = el('img');
    img.src = '/api/icon/' + game.placeId + '/' + item.icon;
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', function () { img.replaceWith(el('span', 'icon-blank')); });
    return img;
  }

  function storePanel(panel, game, passes, page) {
    if (!passes.length) {
      panel.appendChild(R.emptyState(page && page.passes === null ? 'Passes are still loading. Check back in a minute.' : 'This game has no passes.'));
      return;
    }
    var section = el('section', 'section');
    section.appendChild(el('h2', null, 'Passes for this game'));
    var grid = el('div', 'pass-grid');
    passes.forEach(function (pass) {
      var card = el('div', 'pass-card');
      card.dataset.item = pass.id;
      if (pass.description) card.title = pass.description;
      add(card, itemIcon(game, pass), el('h3', null, pass.name), R.priceNode(pass.price), el('span', 'own-mark hidden', 'Owned'));
      grid.appendChild(card);
    });
    section.appendChild(grid);
    section.appendChild(el('p', 'text-secondary', 'Passes are bought inside the game.'));
    panel.appendChild(section);
  }

  function serversPanel(panel, game) {
    var section = el('section', 'section');
    section.appendChild(el('h2', null, 'Servers'));
    panel.appendChild(section);
    if (!game.servers.length) {
      section.appendChild(R.emptyState('Nobody is playing right now. Press Play to start a server.'));
      return;
    }
    var list = el('ul', 'stack-list');
    game.servers.forEach(function (server) {
      var max = server.maxPlayers || game.maxPlayers;
      var line = el('li', 'server-row');
      var info = el('div', 'server-info');
      info.appendChild(el('p', null, max ? number(server.playing) + ' of ' + number(max) + ' players max' : R.plural(server.playing, 'player', 'players')));
      if (max) {
        // One square per place, taken ones filled (as many as fit a glance).
        var seats = el('span', 'server-seats');
        for (var i = 0; i < Math.min(max, 40); i++) seats.appendChild(el('i', i < server.playing ? 'on' : null));
        info.appendChild(seats);
      }
      add(line, info, button('Join', 'btn-secondary btn-sm', function () { R.play(game, server.id); }));
      list.appendChild(line);
    });
    section.appendChild(list);
  }

  R.pages({ games: gamesPage, game: gamePage });
})();
