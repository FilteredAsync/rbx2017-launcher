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
    if (params.get('sort') === 'favorites' && !q) { favorites(content, heading); return; }
    if (q) {
      heading.textContent = 'Results for “' + q + '”';
      document.title = q + ' - Games - Radon';
    } else if (sort) {
      heading.textContent = R.SORTS[sort].title;
      document.title = R.SORTS[sort].title + ' Games - Radon';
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

  function favorites(content, heading) {
    heading.textContent = 'My Favorites';
    document.title = 'My Favorites - Radon';
    R.signedInOnly(content).then(function (me) {
      if (!me) return;
      Promise.all([R.gamesWithVotes(), R.call('GET', 'my/games')]).then(function (both) {
        content.textContent = '';
        R.offlineAlert(both[0], content);
        if (!both[0].games) return;
        var ids = both[1].ok ? both[1].data.favorites || [] : [];
        var games = ids.map(function (id) { return both[0].games.filter(function (game) { return game.placeId === id; })[0]; }).filter(Boolean);
        content.appendChild(games.length ? R.gameGrid(games) : R.emptyState('No favorites yet. Press the star on a game’s page.'));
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
      R.offlineAlert(list, root);
      if (game) { renderGame(root, game, page.ok ? page.data : null, list.games); return; }
      // Not in the list: a private game, for those who may play it.
      R.loadMe().then(function (me) {
        if (!me || !me.account) { notFound(root); return; }
        R.call('GET', 'game/' + placeId + '/mine').then(function (result) {
          if (result.ok && result.data.game) renderGame(root, result.data.game, result.data.page, list.games || []);
          else notFound(root, result.data);
        });
      });
    });
  }

  function notFound(root, why) {
    var hidden = why && why.reason === 'private';
    root.textContent = '';
    document.title = (hidden ? 'Private game' : 'Game not found') + ' - Radon';
    var box = el('div', 'not-found');
    add(box, hidden ? null : el('div', 'big', '404'), el('h1', null, hidden ? 'This game is private.' : 'This game isn’t here.'), a('/games', 'btn btn-primary', 'Browse games'));
    root.appendChild(box);
  }

  function renderGame(root, game, page, allGames) {
    document.title = game.name + ' - Radon';
    var canonical = R.gameUrl(game);
    // What Play and Join do: a paid game is bought first.
    var access = { mustBuy: game.price > 0, known: !game.price };
    var start = function (serverId) {
      if (!access.known) return;
      if (!access.mustBuy) { R.play(game, serverId); return; }
      buyGame(game).then(function (bought) { if (bought) { access.mustBuy = false; paintPlay(); } });
    };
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
      img.addEventListener('error', function () { media.textContent = ''; media.appendChild(R.coverFor(game)); });
      add(media, backdrop, img);
    } else {
      media.appendChild(R.coverFor(game));
    }

    var calls = el('div', 'game-calls');
    calls.appendChild(el('h1', 'game-name', game.name));
    if (game.creator) calls.appendChild(add(el('p', 'game-creator'), 'By ', a(game.creatorId ? R.profileUrl(game.creatorId) : '/games?q=' + encodeURIComponent(game.creator), null, game.creator)));
    var playArea = el('div', 'game-play-area');
    var playButton = button('', '', function () { start(); });
    var playNote = el('p', 'game-play-note');
    add(playArea, playButton, playNote);
    function paintPlay() {
      var buying = access.known && access.mustBuy;
      playButton.className = 'btn btn-green game-play' + (game.online ? '' : ' offline') + (buying ? ' game-buy' : '');
      playButton.disabled = !access.known;
      playButton.textContent = '';
      playButton.appendChild(document.createTextNode(buying ? 'Buy for R$ ' + number(game.price) : 'Play'));
      playButton.setAttribute('aria-label', (buying ? 'Buy ' : 'Play ') + game.name);
      playNote.textContent = !game.online ? 'Game servers are offline right now.' : game.private ? 'Private' : '';
    }
    paintPlay();
    calls.appendChild(playArea);
    calls.appendChild(add(el('div', 'game-likes'), favoriteButton(game, page), voteBox(game, page)));
    add(main, media, calls);
    root.appendChild(main);

    var badges = page && Array.isArray(page.badges) ? page.badges : [];
    var passes = page && Array.isArray(page.passes) ? page.passes : [];
    var tabs = R.pageTabs([['about', 'About'], ['store', 'Store'], ['leaderboards', 'Leaderboards'], ['servers', 'Servers']], function (key) { if (key === 'servers') openServers(); });
    root.appendChild(tabs.bar);
    Object.keys(tabs.panels).forEach(function (key) { root.appendChild(tabs.panels[key]); });
    aboutPanel(tabs.panels.about, game, page, badges, passes, allGames);
    storePanel(tabs.panels.store, game, passes, page);
    leadersPanel(tabs.panels.leaderboards, page);
    var openServers = serversPanel(tabs.panels.servers, game, start, access);
    tabs.select(location.hash.slice(1) || 'about', false);

    // What only you see: your vote, which badges and passes you have, and
    // whether a paid game is yours.
    R.loadMe().then(function (me) {
      if (!me || !me.account) { access.known = true; paintPlay(); return; }
      R.call('GET', 'game/' + game.placeId + '/mine').then(function (result) {
        if (result.ok) {
          // The list is up to half a minute old; this is the price now.
          game.price = result.data.price;
          access.mustBuy = game.price > 0 && !result.data.owned;
        }
        access.known = true;
        paintPlay();
        if (!result.ok) return;
        document.dispatchEvent(new CustomEvent('rbx:votes', { detail: result.data.votes }));
        document.dispatchEvent(new CustomEvent('rbx:favorite', { detail: result.data }));
        result.data.badges.concat(result.data.passes).forEach(function (id) {
          var node = root.querySelector('[data-item="' + id + '"]');
          if (node) { node.classList.add('owned'); node.querySelector('.own-mark').classList.remove('hidden'); }
        });
      });
    });
  }

  // Buys a paid game -> Promise<boolean>. Once, for good.
  function buyGame(game) {
    return R.loadMe().then(function (me) {
      if (!me || !me.account) { location.href = R.loginUrl(); return false; }
      var balance = me.robux ? me.robux.balance : null;
      if (balance !== null && balance < game.price) {
        R.openDialog({
          title: 'Not Enough R$',
          body: add(el('p'), 'You need ', R.priceNode(game.price - balance, 'inline'), ' more to play this.'),
          buttons: [a('/robux', 'btn btn-green', 'Get R$'), button('Cancel', 'btn-secondary', R.closeDialog)],
        });
        return false;
      }
      return R.confirmBox({
        title: 'Buy Access',
        body: add(el('p'), 'Buy ', el('b', null, game.name), ' for ', R.priceNode(game.price, 'inline'), '? You pay once.'),
        yes: 'Buy Now',
        foot: balance === null ? null : el('p', 'modal-foot', 'Your balance after this will be R$ ' + number(balance - game.price) + '.'),
      }).then(function (yes) {
        if (!yes) return false;
        return R.post('game/' + game.placeId + '/buy', { price: game.price }).then(function (result) {
          // Another price by now: ask again with that one.
          if (result.status === 409 && result.data.price > 0 && result.data.price !== game.price) { game.price = result.data.price; return buyGame(game); }
          if (!result.ok) { R.feedback(result.data.error || 'That did not work. Try again.'); return false; }
          R.refreshMe();
          R.feedback('You can play ' + game.name + ' now.', true);
          return true;
        });
      });
    });
  }

  // The star, gold once it is yours, and how many have it.
  function favoriteButton(game, page) {
    var node = el('button', 'favorite-button');
    node.type = 'button';
    var mine = false;
    var count = page && page.favorites ? page.favorites : 0;
    function draw() {
      node.textContent = '';
      add(node, icon(mine ? 'starred' : 'star'), el('span', null, R.short(count)));
      node.title = mine ? 'Remove from Favorites' : 'Add to Favorites';
      node.setAttribute('aria-label', node.title);
      node.setAttribute('aria-pressed', mine ? 'true' : 'false');
    }
    node.addEventListener('click', function () {
      R.loadMe().then(function (me) {
        if (!me || !me.account) { location.href = R.loginUrl(); return; }
        R.post('game/' + game.placeId + '/favorite', { on: !mine }).then(function (result) {
          if (!result.ok) { R.feedback(result.data.error || 'That did not work.'); return; }
          mine = result.data.favorite;
          count = result.data.favorites;
          draw();
        });
      });
    });
    document.addEventListener('rbx:favorite', function (event) { mine = event.detail.favorite; count = event.detail.favorites; draw(); });
    draw();
    return node;
  }

  // The thumbs, the bar between them and the counts under it. Voting needs an account.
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
      var count = el('span', 'vote-count ' + name);
      node.appendChild(icon(name));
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
    add(box, up.node, add(el('div', 'vote-middle'), bar, add(el('div', 'vote-counts'), up.count, down.count)), down.node);
    draw(v);
    return box;
  }

  function shortDate(iso) { return new Date(iso).toLocaleDateString('en-US'); }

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
      ['Created', page && page.createdAt ? shortDate(page.createdAt) : null],
      ['Updated', page && page.updatedAt ? shortDate(page.updatedAt) : null],
      ['Max Players', game.maxPlayers ? number(game.maxPlayers) : null],
      ['Allowed Gear', page && typeof page.allowGear === 'boolean' ? (page.allowGear ? 'All' : 'None') : null],
    ].forEach(function (pair) {
      if (pair[1] !== null) stats.appendChild(add(el('div'), el('dt', null, pair[0]), el('dd', null, pair[1])));
    });
    card.appendChild(stats);
    about.appendChild(card);
    R.loadMe().then(function (me) {
      if (me && me.account && game.creatorId !== me.account.userId) card.appendChild(add(el('div', 'report-line'), R.reportLink({ about: 'game', id: String(game.placeId) }, game.name)));
    });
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

  // Who has the most points in the game (PointsService).
  function leadersPanel(panel, page) {
    var section = el('section', 'section');
    section.appendChild(el('h2', null, 'Players'));
    panel.appendChild(section);
    var leaders = page && page.leaders || [];
    if (!leaders.length) { section.appendChild(R.emptyState('No points yet.')); return; }
    var list = el('ol', 'section-content leaders');
    leaders.forEach(function (one, index) {
      list.appendChild(add(el('li'), el('span', 'leader-rank', number(index + 1)), R.avatarPicture(one.userId, one.name),
        a(R.profileUrl(one.userId), 'leader-name', one.name), el('span', 'leader-points', number(one.points))));
    });
    section.appendChild(list);
  }

  // Private servers, the servers with friends in them, then the rest.
  function serversPanel(panel, game, start, access) {
    var refresh = button('Refresh', 'btn-secondary btn-xs btn-more', function () {
      refresh.disabled = true;
      Promise.all([load(), R.loadGames(true).then(function (result) {
        var now = (result.games || []).filter(function (one) { return one.placeId === game.placeId; })[0];
        if (now) { game.servers = now.servers; game.playing = now.playing; }
      })]).then(function () { refresh.disabled = false; draw(); });
    });
    var privates = panel.appendChild(el('section', 'section hidden'));
    var section = panel.appendChild(el('section', 'section'));
    var others = panel.appendChild(el('section', 'section'));
    var friendsIn = {};
    // The phone app picks a server itself, so it can't be sent to a private one.
    var android = /Android/i.test(navigator.userAgent);
    function head(where, title, tool) { where.textContent = ''; where.appendChild(add(el('div', 'container-header'), el('h2', null, title), tool)); }
    function draw() {
      var first = privates.classList.contains('hidden');
      if (!first) privates.firstChild.appendChild(refresh);
      head(section, 'Servers My Friends Are In', first ? refresh : null);
      head(others, 'Other Servers');
      serverList(section, game.servers.filter(function (server) { return friendsIn[server.id]; }), 'No Servers Found.');
      serverList(others, game.servers.filter(function (server) { return !friendsIn[server.id]; }), game.servers.length ? 'No Servers Found.' : 'Nobody is playing right now. Press Play to start a server.');
    }
    function load() {
      return R.loadMe().then(function (me) {
        if (!me || !me.account) return null;
        return Promise.all([R.call('GET', 'friends').then(function (result) {
          if (!result.ok) return;
          friendsIn = {};
          (result.data.friends || []).forEach(function (friend) {
            if (friend.gameId) (friendsIn[friend.gameId] = friendsIn[friend.gameId] || []).push(friend);
          });
        }), android ? null : loadPrivate(me)]);
      });
    }
    draw();

    // ---- private servers: yours, and the ones you may join (the game server's lib/privateservers.js) ----
    function loadPrivate(me) {
      return R.call('GET', 'my/private-servers?placeId=' + game.placeId).then(function (result) {
        if (result.ok) drawPrivate(result.data.servers || [], me);
      });
    }
    function changed(result, done) {
      R.feedback(result.ok ? done : (result.data.error || 'That did not work.'), result.ok);
      if (result.ok) load().then(draw);
    }
    function drawPrivate(servers, me) {
      privates.classList.remove('hidden');
      head(privates, 'Private Servers');
      privates.appendChild(add(el('div', 'section-content private-make'), el('p', null, 'Play this game with friends and people you invite.'), add(el('div', 'button-row'),
        button('Enter Code', 'btn-secondary btn-sm', function () {
          R.promptBox({ title: 'Enter Code', label: 'Invite code', max: 12, yes: 'Add' }).then(function (code) {
            if (code) R.post('my/private-servers/redeem', { code: code }).then(function (result) { changed(result, result.ok && 'You can join ' + result.data.server.name + ' now.'); });
          });
        }),
        button('Create Private Server', 'btn-primary btn-sm', function () {
          R.promptBox({ title: 'Create Private Server', label: 'Name', value: (me.account.name + '’s server').slice(0, 40), max: 40, yes: 'Create' }).then(function (name) {
            if (name !== null) R.post('my/private-servers', { placeId: String(game.placeId), name: name.trim() }).then(function (result) { changed(result, result.ok && 'Made ' + result.data.server.name + '.'); });
          });
        }))));
      if (!servers.length) { privates.appendChild(R.emptyState('No Private Servers Found.')); return; }
      var list = privates.appendChild(el('ul', 'stack-list'));
      servers.forEach(function (server) {
        var info = add(el('div', 'server-info'), el('p', 'server-name', server.name),
          add(el('p', 'text-secondary'), server.mine ? 'Yours' : 'By ' + server.owner.name, server.playing ? ', ' + number(server.playing) + ' playing: ' + server.players.join(', ') : ''));
        var join = button('Join', 'btn-secondary btn-sm', function () {
          if (access.mustBuy) start(); else R.play(game, null, server.id);
        });
        function act(verb, body, done) { R.post('my/private-servers/' + server.id + '/' + verb, body).then(function (result) { changed(result, done); }); }
        function sure(title, text, yes, then) { R.confirmBox({ title: title, text: text, yes: yes, className: 'btn-primary' }).then(function (ok) { if (ok) then(); }); }
        var more = server.mine ? [
          ['Copy Code', function () { copy(server.code); }],
          ['New Code', function () { sure('New Code', 'The old code stops working. Anyone who joined with it stays.', 'New Code', function () { act('code', {}, 'The code changed.'); }); }],
          [server.friendsCanJoin ? 'Keep Friends Out' : 'Let Friends Join', function () { act('friends', { on: !server.friendsCanJoin }, server.friendsCanJoin ? 'Only people with the code can join.' : 'Your friends can join.'); }],
          ['Rename', function () {
            R.promptBox({ title: 'Rename', label: 'Name', value: server.name, max: 40, yes: 'Save' }).then(function (name) { if (name && name.trim()) act('rename', { name: name.trim() }, 'Saved.'); });
          }],
          ['Delete', function () { sure('Delete Private Server', 'Delete “' + server.name + '”? Anyone in it leaves the game.', 'Delete', function () { act('delete', {}, 'Deleted ' + server.name + '.'); }); }],
        ] : server.member ? [['Leave', function () { sure('Leave Private Server', 'You need the code to join “' + server.name + '” again.', 'Leave', function () { act('leave', {}, 'You left ' + server.name + '.'); }); }]] : null;
        list.appendChild(add(el('li', 'server-row'), info, server.mine ? add(el('span', 'server-code'), 'Code ', el('code', null, server.code)) : null, join, more ? R.moreMenu(more, 'Options for ' + server.name) : null));
      });
    }
    function copy(code) {
      var done = navigator.clipboard ? navigator.clipboard.writeText(code) : Promise.reject();
      done.then(function () { R.feedback('Code copied.', true); }, function () { R.feedback('The code is ' + code + '.', true); });
    }

    // Asked for when the tab is first opened, not with every game page.
    var asked = false;
    function open() {
      if (asked) return;
      asked = true;
      load().then(draw);
    }

    function serverList(where, servers, empty) {
      if (!servers.length) { where.appendChild(R.emptyState(empty)); return; }
      var list = el('ul', 'stack-list');
      servers.forEach(function (server) {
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
        var inIt = el('span', 'server-friends');
        (friendsIn[server.id] || []).forEach(function (friend) {
          var link = a(R.profileUrl(friend.userId));
          link.title = friend.name;
          inIt.appendChild(add(link, R.avatarPicture(friend.userId, friend.name)));
        });
        add(line, info, inIt, button('Join', 'btn-secondary btn-sm', function () { start(server.id); }));
        list.appendChild(line);
      });
      where.appendChild(list);
    }
    return open;
  }

  R.pages({ games: gamesPage, game: gamePage });
})();
