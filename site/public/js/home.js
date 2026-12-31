// The signed-in home page: who's online, the games you played, liked and
// your friends are in, more games, news and how to earn ROBUX.
(function () {
  'use strict';
  var R = window.Rbx;
  var $ = R.$, el = R.el, add = R.add, a = R.a;

  function friendCard(friend) {
    var playing = friend.presence === 'game' && friend.placeId;
    var card = el('div', 'friend');
    var link = a(R.profileUrl(friend.userId), 'friend-link');
    add(link, R.personPicture(friend, null, true), el('span', 'friend-name', friend.name));
    card.appendChild(link);
    if (friend.presence !== 'offline') card.appendChild(el('span', 'friend-status', R.presenceWord(friend)));
    if (playing) {
      card.title = T('Playing {0}', friend.gameName || T('a game'));
      if (friend.gameId) {
        card.appendChild(R.button(T('Join'), 'btn-green btn-xs', function () {
          R.play({ placeId: friend.placeId, name: friend.gameName || T('the game') }, friend.gameId);
        }));
      }
    }
    return card;
  }

  // Recently Played, My Favorites, Friend Activity: a row each, if there is anything in it.
  function myRows(games, mine, friends) {
    var byId = {};
    games.forEach(function (game) { byId[game.placeId] = game; });
    var known = function (ids) { return (ids || []).map(function (id) { return byId[id]; }).filter(Boolean).slice(0, 18); };
    var active = {};
    friends.forEach(function (friend) { if (friend.presence === 'game' && friend.placeId) active[friend.placeId] = (active[friend.placeId] || 0) + 1; });
    var box = $('my-rows');
    box.textContent = '';
    [[T('Recently Played'), known(mine.recent)], [T('My Favorites'), known(mine.favorites), '/games?sort=favorites'],
      [T('Friend Activity'), known(Object.keys(active).sort(function (x, y) { return active[y] - active[x]; }))]].forEach(function (row) {
      if (row[1].length) box.appendChild(R.gameRow(row[0], row[1], row[2]));
    });
    // With rows of your own, Popular is enough below them.
    $('account-rows').classList.toggle('one-row', box.childNodes.length > 1);
  }

  // -> Promise<friends>
  function friendsSection() {
    var box = $('friends-row');
    return R.call('GET', 'friends').then(function (result) {
      box.textContent = '';
      if (!result.ok) { box.appendChild(R.emptyState(T('Couldn\'t load your friends.'))); return []; }
      var friends = result.data.friends;
      $('friends-title').textContent = T('Friends ({0})', friends.length);
      if (!friends.length) {
        box.classList.add('empty');
        add(box, el('p', null, T('No friends yet.')), a('/users/friends', 'btn btn-secondary btn-sm', T('Find players')));
        return [];
      }
      // Whoever is around comes first; two rows of nine, as in 2017.
      friends.slice(0, 18).forEach(function (friend) { box.appendChild(friendCard(friend)); });
      return friends;
    });
  }

  function newsSection() {
    var box = $('home-news');
    R.getJson('announcements').then(function (result) {
      var list = result.ok && result.data ? result.data.announcements || [] : [];
      box.textContent = '';
      if (!list.length) { box.appendChild(R.emptyState(T('No news.'))); return; }
      list.slice(0, 4).forEach(function (item) {
        var entry = el('article', 'news-item');
        add(entry, el('h3', null, item.title || item.text), item.title ? el('p', null, item.text) : null, el('time', 'text-secondary', R.dayText(item.at)));
        box.appendChild(entry);
      });
    });
  }

  function homePage() {
    R.loadMe(true).then(function (me) {
      var hello = $('hello-name');
      hello.classList.remove('loading');
      if (!me.account) {
        if (!me.offline) location.replace('/login?next=%2Fhome');
        else hello.textContent = T('The game server isn\'t answering. Try again in a minute.');
        return;
      }
      hello.textContent = T('Hello, {0}!', me.account.name);
      var picture = $('hello-picture');
      picture.href = R.profileUrl(me.account.userId);
      picture.appendChild(R.avatarPicture(me.account.userId, me.account.name, 'huge'));
      if (me.robux) $('home-earn').appendChild(R.earnList(me.robux));
      else $('home-earn').appendChild(R.emptyState(T('Couldn\'t load your ROBUX.')));
      Promise.all([R.gamesWithVotes(), R.call('GET', 'my/games'), friendsSection()]).then(function (all) {
        if (all[0].games) myRows(all[0].games, all[1].ok ? all[1].data : {}, all[2] || []);
      });
      newsSection();
    });
    var rows = $('account-rows');
    R.skeletonCards(rows.appendChild(el('div', 'game-row-track')), 6);
    R.gamesWithVotes().then(function (result) {
      rows.textContent = '';
      R.offlineAlert(result, rows);
      if (!result.games || !result.games.length) return;
      rows.appendChild(R.gameRow(T('Popular'), R.sorted(result.games, 'popular').slice(0, 18), '/games?sort=popular'));
      rows.appendChild(R.gameRow(T('Recently Added'), R.sorted(result.games, 'recent').slice(0, 18), '/games?sort=recent'));
    });
  }

  R.pages({ 'account-home': homePage });
})();
