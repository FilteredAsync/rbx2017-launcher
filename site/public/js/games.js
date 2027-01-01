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
      heading.textContent = T('Results for “{0}”', q);
      heading.classList.remove('sr-only');
      document.title = Lang.title(q + ' - Games - Radon');
    } else if (sort) {
      heading.textContent = R.SORTS[sort].title;
      heading.classList.remove('sr-only');
      document.title = Lang.title(R.SORTS[sort].title + ' - Games - Radon');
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
        add(line, R.plural(found.length, 'game', 'games') + ' ', a('/games', null, T('Show all games')));
        content.appendChild(line);
        if (found.length) { content.appendChild(R.gameGrid(found)); return; }
        content.appendChild(R.emptyState(T('No games match that.')));
        content.appendChild(R.gameRow(T('Popular'), R.sorted(games, 'popular').slice(0, 18), '/games?sort=popular'));
        return;
      }
      if (!games.length) { content.appendChild(R.emptyState(T('No games yet.'))); return; }
      if (sort) { content.appendChild(R.gameGrid(R.sorted(games, sort))); return; }
      ['popular', 'top-earning', 'top-rated', 'recommended', 'recent'].forEach(function (key) {
        var list = R.sorted(games, key);
        if (list.length) content.appendChild(R.gameRow(R.SORTS[key].title, list, '/games?sort=' + key));
      });
    });
  }

  function favorites(content, heading) {
    heading.textContent = T('My Favorites');
    heading.classList.remove('sr-only');
    document.title = Lang.title('My Favorites - Radon');
    R.signedInOnly(content).then(function (me) {
      if (!me) return;
      Promise.all([R.gamesWithVotes(), R.call('GET', 'my/games')]).then(function (both) {
        content.textContent = '';
        R.offlineAlert(both[0], content);
        if (!both[0].games) return;
        var ids = both[1].ok ? both[1].data.favorites || [] : [];
        var games = ids.map(function (id) { return both[0].games.filter(function (game) { return game.placeId === id; })[0]; }).filter(Boolean);
        content.appendChild(games.length ? R.gameGrid(games) : R.emptyState(T('No favorites yet. Press the star on a game’s page.')));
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
    document.title = Lang.title((hidden ? T('Private game') : T('Game not found')) + ' - Radon');
    var box = el('div', 'not-found');
    add(box, hidden ? null : el('div', 'big', '404'), el('h1', null, hidden ? T('This game is private.') : T('This game isn’t here.')), a('/games', 'btn btn-primary', T('Browse games')));
    root.appendChild(box);
  }

  function renderGame(root, game, page, allGames) {
    document.title = Lang.title(game.name + ' - Radon');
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
    if (game.creator) calls.appendChild(add(el('p', 'game-creator'), add(el('span'), Lang.fill(T('By {0}'), a(game.creatorId ? R.profileUrl(game.creatorId) : '/games?q=' + encodeURIComponent(game.creator), null, game.creator))), R.bcTag(page && page.creatorMembership)));
    var playArea = el('div', 'game-play-area');
    var playButton = button('', '', function () { start(); });
    var playNote = el('p', 'game-play-note');
    add(playArea, playButton, R.WEB_PLAY && game.online ? a(R.WEB_PLAY.replace('{0}', game.placeId), 'btn btn-secondary game-web-play', T('Play in your browser')) : null, playNote);
    function paintPlay() {
      var buying = access.known && access.mustBuy;
      playButton.className = 'btn btn-green game-play' + (game.online ? '' : ' offline') + (buying ? ' game-buy' : '');
      playButton.disabled = !access.known;
      playButton.textContent = '';
      playButton.appendChild(document.createTextNode(buying ? T('Buy for R$ {0}', number(game.price)) : T('Play')));
      playButton.setAttribute('aria-label', buying ? T('Buy {0}', game.name) : T('Play {0}', game.name));
      playNote.textContent = !game.online ? T('Game servers are offline right now.') : game.private ? T('Private') : '';
    }
    paintPlay();
    calls.appendChild(playArea);
    calls.appendChild(add(el('div', 'game-likes'), favoriteButton(game, page), voteBox(game, page)));
    add(main, media, calls);
    R.vpnNote(root);
    root.appendChild(main);

    var badges = page && Array.isArray(page.badges) ? page.badges : [];
    var passes = page && Array.isArray(page.passes) ? page.passes : [];
    var tabs = R.pageTabs([['about', T('About')], ['store', T('Store')], ['leaderboards', T('Leaderboards')], ['servers', T('Servers')]], function (key) { if (key === 'servers') openServers(); });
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
          title: T('Not Enough ROBUX'),
          body: add(el('p'), Lang.fill(T('You need {0} more to play this.'), R.priceNode(game.price - balance, 'inline'))),
          buttons: [a('/robux', 'btn btn-green', T('Get ROBUX')), button(T('Cancel'), 'btn-secondary', R.closeDialog)],
        });
        return false;
      }
      return R.confirmBox({
        title: T('Buy Access'),
        body: add(el('p'), Lang.fill(T('Buy {0} for {1}? You pay once.'), el('b', null, game.name), R.priceNode(game.price, 'inline'))),
        yes: T('Buy Now'),
        foot: balance === null ? null : el('p', 'modal-foot', T('Your balance after this will be R$ {0}.', number(balance - game.price))),
      }).then(function (yes) {
        if (!yes) return false;
        return R.post('game/' + game.placeId + '/buy', { price: game.price }).then(function (result) {
          // Another price by now: ask again with that one.
          if (result.status === 409 && result.data.price > 0 && result.data.price !== game.price) { game.price = result.data.price; return buyGame(game); }
          if (!result.ok) { R.feedback(result.data.error || T('That did not work. Try again.')); return false; }
          R.refreshMe();
          R.feedback(T('You can play {0} now.', game.name), true);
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
      node.title = mine ? T('Remove from Favorites') : T('Add to Favorites');
      node.setAttribute('aria-label', node.title);
      node.setAttribute('aria-pressed', mine ? 'true' : 'false');
    }
    node.addEventListener('click', function () {
      R.loadMe().then(function (me) {
        if (!me || !me.account) { location.href = R.loginUrl(); return; }
        R.post('game/' + game.placeId + '/favorite', { on: !mine }).then(function (result) {
          if (!result.ok) { R.feedback(result.data.error || T('That did not work.')); return; }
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
            if (!result.ok) { R.feedback(result.data.error || T('Your vote did not count. Try again.')); return; }
            draw(Object.assign({ mine: next }, result.data.votes));
          });
        });
      });
      return { node: node, count: count, value: value };
    }
    var up = thumb(1, 'up', T('I like this game'));
    var down = thumb(-1, 'down', T('I don\'t like this game'));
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

  function aboutPanel(panel, game, page, badges, passes, allGames) {
    var row = el('div', 'about-row');
    var about = el('section', 'section game-about');
    about.appendChild(el('h2', null, T('Description')));
    var card = el('div', 'section-content');
    var text = el('p', 'game-description', game.description || T('No description.'));
    card.appendChild(text);
    if (game.description && (game.description.length > 600 || game.description.split('\n').length > 10)) {
      text.classList.add('collapsed');
      var more = el('button', 'link-button', T('Read More'));
      more.type = 'button';
      more.addEventListener('click', function () { more.textContent = text.classList.toggle('collapsed') ? T('Read More') : T('Show Less'); });
      card.appendChild(more);
    }
    var stats = el('dl', 'game-stats');
    [
      [T('Playing'), number(game.playing)],
      [T('Visits'), page && page.visits !== null && page.visits !== undefined ? R.short(page.visits) : null],
      [T('Created'), page && page.createdAt ? R.shortDate(page.createdAt) : null],
      [T('Updated'), page && page.updatedAt ? R.shortDate(page.updatedAt) : null],
      [T('Max Players'), game.maxPlayers ? number(game.maxPlayers) : null],
      [T('Allowed Gear'), page && typeof page.allowGear === 'boolean' ? (page.allowGear ? T('All') : T('None')) : null],
    ].forEach(function (pair) {
      if (pair[1] !== null) stats.appendChild(add(el('div'), el('dt', null, pair[0]), el('dd', null, pair[1])));
    });
    card.appendChild(stats);
    about.appendChild(card);
    var foot = card.appendChild(add(el('div', 'game-foot'), el('span', null, T('This game is copylocked'))));
    R.loadMe().then(function (me) {
      if (me && me.account && game.creatorId !== me.account.userId) foot.appendChild(R.reportLink({ about: 'game', id: String(game.placeId) }, game.name));
    });
    add(row, about, R.adSlot('rectangle'));
    panel.appendChild(row);

    if (badges.length) {
      var section = el('section', 'section');
      section.appendChild(el('h2', null, T('Game Badges')));
      var list = el('ul', 'stack-list');
      badges.forEach(function (badge) {
        var line = el('li', 'badge-row');
        line.dataset.item = badge.id;
        var words = el('div', 'badge-words');
        add(words, el('h3', null, badge.name), badge.description ? el('p', null, badge.description) : null);
        add(line, itemIcon(game, badge), words, el('span', 'own-mark hidden', T('You have this')));
        list.appendChild(line);
      });
      section.appendChild(list);
      panel.appendChild(section);
    }

    var others = R.sorted(allGames.filter(function (g) { return g.placeId !== game.placeId; }), 'popular').slice(0, 14);
    if (others.length) {
      panel.appendChild(R.gameRow(T('Recommended Games'), others));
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
      panel.appendChild(R.emptyState(page && page.passes === null ? T('Passes are still loading. Check back in a minute.') : T('This game has no passes.')));
      return;
    }
    var section = el('section', 'section');
    section.appendChild(el('h2', null, T('Passes for this game')));
    var grid = el('div', 'pass-grid');
    passes.forEach(function (pass) {
      var card = el('div', 'pass-card');
      card.dataset.item = pass.id;
      if (pass.description) card.title = pass.description;
      var name = el('h3', null, pass.name);
      name.title = pass.name;
      add(card, itemIcon(game, pass), add(el('div', 'pass-words'), name, R.priceNode(pass.price)), el('span', 'own-mark hidden', T('Owned')));
      grid.appendChild(card);
    });
    section.appendChild(grid);
    section.appendChild(el('p', 'text-secondary', T('Passes are bought inside the game.')));
    panel.appendChild(section);
  }

  // Who has the most points in the game (PointsService).
  function leadersPanel(panel, page) {
    var section = el('section', 'section');
    section.appendChild(el('h2', null, T('Players')));
    panel.appendChild(section);
    var leaders = page && page.leaders || [];
    if (!leaders.length) { section.appendChild(R.emptyState(T('No points yet.'))); return; }
    var list = el('ol', 'section-content leaders');
    leaders.forEach(function (one, index) {
      list.appendChild(add(el('li'), el('span', 'leader-rank', number(index + 1)), R.avatarPicture(one.userId, one.name),
        a(R.profileUrl(one.userId), 'leader-name', one.name), R.bcTag(one.membership), el('span', 'leader-points', number(one.points))));
    });
    section.appendChild(list);
  }

  // Private servers, the servers with friends in them, then the rest.
  function serversPanel(panel, game, start, access) {
    var refresh = button(T('Refresh'), 'btn-secondary btn-xs btn-more', function () {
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
      head(section, T('Servers My Friends Are In'), first ? refresh : null);
      head(others, T('Other Servers'));
      serverList(section, game.servers.filter(function (server) { return friendsIn[server.id]; }), T('No Servers Found.'));
      serverList(others, game.servers.filter(function (server) { return !friendsIn[server.id]; }), game.servers.length ? T('No Servers Found.') : T('Nobody is playing right now. Press Play to start a server.'));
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
      R.feedback(result.ok ? done : (result.data.error || T('That did not work.')), result.ok);
      if (result.ok) load().then(draw);
    }
    function drawPrivate(servers, me) {
      privates.classList.remove('hidden');
      head(privates, T('Private Servers'));
      privates.appendChild(add(el('div', 'section-content private-make'), el('p', null, T('Play this game with friends and other people you invite.')), add(el('div', 'button-row'),
        button(T('Enter Code'), 'btn-secondary', function () {
          R.promptBox({ title: T('Enter Code'), label: T('Invite code'), max: 12, yes: T('Add') }).then(function (code) {
            if (code) R.post('my/private-servers/redeem', { code: code }).then(function (result) { changed(result, result.ok && T('You can join {0} now.', result.data.server.name)); });
          });
        }),
        button(T('Create Private Server'), 'btn-primary', function () {
          R.promptBox({ title: T('Create Private Server'), label: T('Name'), value: (T('{0}’s server', me.account.name)).slice(0, 40), max: 40, yes: T('Create') }).then(function (name) {
            if (name !== null) R.post('my/private-servers', { placeId: String(game.placeId), name: name.trim() }).then(function (result) { changed(result, result.ok && T('Made {0}.', result.data.server.name)); });
          });
        }))));
      if (!servers.length) { privates.appendChild(R.emptyState(T('No Private Servers Found.'))); return; }
      var list = privates.appendChild(el('ul', 'stack-list'));
      servers.forEach(function (server) {
        var info = add(el('div', 'server-info'), el('p', 'server-name', server.name),
          add(el('p', 'text-secondary'), server.mine ? T('Yours') : T('By {0}', server.owner.name), server.playing ? T(', {0} playing: {1}', number(server.playing), server.players.join(', ')) : ''));
        var join = button(T('Join'), 'btn-secondary btn-sm', function () {
          if (access.mustBuy) start(); else R.play(game, null, server.id);
        });
        function act(verb, body, done) { R.post('my/private-servers/' + server.id + '/' + verb, body).then(function (result) { changed(result, done); }); }
        function sure(title, text, yes, then) { R.confirmBox({ title: title, text: text, yes: yes, className: 'btn-primary' }).then(function (ok) { if (ok) then(); }); }
        var more = server.mine ? [
          [T('Copy Code'), function () { copy(server.code); }],
          [T('New Code'), function () { sure(T('New Code'), T('The old code stops working. Anyone who joined with it stays.'), T('New Code'), function () { act('code', {}, T('The code changed.')); }); }],
          [server.friendsCanJoin ? T('Keep Friends Out') : T('Let Friends Join'), function () { act('friends', { on: !server.friendsCanJoin }, server.friendsCanJoin ? T('Only people with the code can join.') : T('Your friends can join.')); }],
          [T('Rename'), function () {
            R.promptBox({ title: T('Rename'), label: T('Name'), value: server.name, max: 40, yes: T('Save') }).then(function (name) { if (name && name.trim()) act('rename', { name: name.trim() }, T('Saved.')); });
          }],
          [T('Delete'), function () { sure(T('Delete Private Server'), T('Delete “{0}”? Anyone in it leaves the game.', server.name), T('Delete'), function () { act('delete', {}, T('Deleted {0}.', server.name)); }); }],
        ] : server.member ? [[T('Leave'), function () { sure(T('Leave Private Server'), T('You need the code to join “{0}” again.', server.name), T('Leave'), function () { act('leave', {}, T('You left {0}.', server.name)); }); }]] : null;
        list.appendChild(add(el('li', 'server-row'), info, server.mine ? add(el('span', 'server-code'), T('Code') + ' ', el('code', null, server.code)) : null, join, more ? R.moreMenu(more, T('Options for {0}', server.name)) : null));
      });
    }
    function copy(code) {
      var done = navigator.clipboard ? navigator.clipboard.writeText(code) : Promise.reject();
      done.then(function () { R.feedback(T('Code copied.'), true); }, function () { R.feedback(T('The code is {0}.', code), true); });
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
        var line = el('li', 'server-row live');
        var info = add(el('div', 'server-status'), el('p', null, max ? T('{0} of {1} players max', number(server.playing), number(max)) : R.plural(server.playing, 'player', 'players')),
          button(T('Join'), 'btn-secondary btn-xs', function () { start(server.id); }));
        // A face for everyone in it: those we know, then plain heads for the rest.
        var inIt = el('div', 'server-players');
        var known = (server.players && server.players.length ? server.players : friendsIn[server.id] || []).slice(0, 30);
        known.forEach(function (player) {
          var link = a(R.profileUrl(player.userId));
          link.title = player.name;
          inIt.appendChild(add(link, R.avatarPicture(player.userId, player.name)));
        });
        for (var i = known.length; i < Math.min(server.playing, 30); i++) inIt.appendChild(add(el('span', 'headshot'), icon('person')));
        add(line, info, inIt);
        list.appendChild(line);
      });
      where.appendChild(list);
    }
    return open;
  }

  R.pages({ games: gamesPage, game: gamePage });
})();
