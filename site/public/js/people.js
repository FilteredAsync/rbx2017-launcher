// Friends, finding people and profiles. Rbx.people has the cards other pages
// use (group members).
(function () {
  'use strict';
  var R = window.Rbx;
  var $ = R.$, el = R.el, add = R.add, a = R.a, button = R.button, number = R.number;

  // Someone in a grid of three: round picture, name, where they are, buttons under it.
  function personCard(person, buttons, line) {
    var card = el('div', 'person-card');
    var link = a(R.profileUrl(person.userId), 'person-link');
    var words = el('span', 'person-words');
    add(words, el('span', 'person-name', person.name), line ? el('span', 'text-secondary', line) : null);
    if (person.presence === 'game' && person.online && person.online.placeId) {
      add(words, el('span', 'person-where in-game', 'Playing ' + R.presenceWord(person)));
    } else add(words, el('span', 'person-where', R.presenceWord(person)));
    add(link, R.personPicture(person, null, true), words);
    card.appendChild(link);
    if (buttons && buttons.length) {
      var row = el('div', 'person-buttons');
      buttons.forEach(function (node) { row.appendChild(node); });
      card.appendChild(row);
    }
    return card;
  }

  var DONE = {
    request: function (r) { return r.became === 'friends' ? 'You and ' + r.name + ' are friends now.' : 'Friend request sent to ' + r.name + '.'; },
    accept: function (r) { return 'You and ' + r.name + ' are friends now.'; },
    decline: function (r) { return 'Ignored ' + r.name + '’s request.'; },
    cancel: function (r) { return 'Request to ' + r.name + ' taken back.'; },
    remove: function (r) { return r.name + ' is no longer your friend.'; },
  };

  // -> Promise of the server's answer ({ok, data})
  function friendAction(verb, person) {
    var sure = verb === 'remove' ? R.confirmBox({ title: 'Unfriend', text: 'Remove ' + person.name + ' from your friends?', yes: 'Unfriend', className: 'btn-primary' }) : Promise.resolve(true);
    return sure.then(function (yes) {
      if (!yes) return { ok: false, data: {} };
      return R.call('POST', 'friends/' + verb, { userId: String(person.userId) }).then(function (result) {
        R.feedback(result.ok ? DONE[verb](result.data) : (result.data.error || 'That did not work.'), result.ok);
        if (result.ok) { R.refreshCounts(); document.dispatchEvent(new Event('friends-changed')); }
        return result;
      });
    });
  }

  function joinButton(person) {
    if (person.presence !== 'game' || !person.online || !person.online.placeId || !person.online.gameId) return null;
    return button('Join Game', 'btn-green btn-sm', function () {
      R.play({ placeId: person.online.placeId, name: person.online.gameName || 'the game' }, person.online.gameId);
    });
  }

  function chatButton(person) { return a('/chat?with=' + person.userId, 'btn btn-secondary btn-sm', 'Chat'); }

  function askButton(person, after) {
    if (person.friendStatus === 'FriendRequestReceived') {
      return button('Accept', 'btn-green btn-sm', function () { friendAction('accept', person).then(function (r) { if (r.ok) after(); }); });
    }
    if (person.friendStatus !== 'NotFriend') return null;
    var ask = button('Add Friend', 'btn-green btn-sm', function () {
      friendAction('request', person).then(function (r) {
        if (!r.ok) return;
        ask.disabled = true;
        ask.textContent = r.data.became === 'friends' ? 'Friends' : 'Request Sent';
        after();
      });
    });
    return ask;
  }

  // Under a long list, 18 to a page.
  var PER_PAGE = 18;
  function pages(where, total, page, go) {
    if (total > PER_PAGE) where.appendChild(R.pager(page, Math.ceil(total / PER_PAGE), function (to) { go(to); window.scrollTo(0, 0); }));
  }

  // ---- my friends: Friends | Following | Followers | Requests ----
  function friendsPage() {
    var root = $('friends-root');
    root.appendChild(R.loadingState());
    R.signedInOnly(root).then(function (me) {
      if (!me) return;
      var data = null;
      var follows = null;
      var shownPage = {};
      var asked = new URLSearchParams(location.search).get('q');

      function draw(key) {
        root.textContent = '';
        var tabs = R.pageTabs([
          ['friends', 'Friends'], ['following', 'Following'], ['followers', 'Followers'], ['requests', 'Requests'],
        ]);
        root.appendChild(tabs.bar);
        Object.keys(tabs.panels).forEach(function (name) { root.appendChild(tabs.panels[name]); });

        head(tabs.panels.friends, 'Friends', data.friends);
        fill(tabs.panels.friends, data.friends, 'No friends yet. Find players with the search above.', function (person) {
          return [joinButton(person), chatButton(person),
            R.moreMenu([['Send Message', '/my/messages?to=' + encodeURIComponent(person.name)],
              ['Unfriend', function () { friendAction('remove', person).then(reload); }]], 'More for ' + person.name)].filter(Boolean);
        });
        if (follows) {
          head(tabs.panels.following, 'Following', follows.following);
          fill(tabs.panels.following, follows.following, 'You don’t follow anyone.', function (person) {
            return [joinButton(person), button('Unfollow', 'btn-secondary btn-sm', function () {
              R.post('unfollow', { userId: String(person.userId) }).then(function (r) { if (!r.ok) R.feedback(r.data.error || 'That did not work.'); reload(); });
            })].filter(Boolean);
          });
          head(tabs.panels.followers, 'Followers', follows.followers);
          fill(tabs.panels.followers, follows.followers, 'Nobody follows you yet.', function (person) {
            return person.following ? [] : [button('Follow', 'btn-secondary btn-sm', function () {
              R.post('follow', { userId: String(person.userId) }).then(function (r) { if (!r.ok) R.feedback(r.data.error || 'That did not work.'); reload(); });
            })];
          });
        }
        var requests = tabs.panels.requests;
        head(requests, 'Friend Requests', data.incoming, data.incoming.length > 1 ? button('Ignore All', 'btn-secondary btn-xs btn-more', ignoreAll) : null);
        fill(requests, data.incoming, 'No friend requests.', function (person) {
          return [
            button('Ignore', 'btn-secondary btn-sm', function () { friendAction('decline', person).then(reload); }),
            button('Accept', 'btn-primary btn-sm', function () { friendAction('accept', person).then(reload); }),
          ];
        }, 'halves');
        if (data.outgoing.length) {
          requests.appendChild(el('h2', 'grid-head', 'Sent'));
          var sent = requests.appendChild(el('div', 'person-grid'));
          data.outgoing.forEach(function (person) {
            sent.appendChild(personCard(person, [button('Take Back', 'btn-secondary btn-sm', function () { friendAction('cancel', person).then(reload); })]));
          });
        }
        tabs.select(key || location.hash.slice(1), false);
        draw.tabs = tabs;
      }

      function head(panel, title, list, tool) {
        var words = el('h2', tool ? null : 'grid-head', title + ' (' + number(list.length) + ')');
        panel.appendChild(tool ? add(el('div', 'container-header'), words, tool) : words);
      }
      function fill(panel, list, empty, buttonsFor, className) {
        if (!list.length) { panel.appendChild(R.emptyState(empty)); return; }
        var box = panel.appendChild(el('div'));
        // The page you were on, also after an answer took somebody off the list.
        function show(page) {
          page = Math.min(page, Math.ceil(list.length / PER_PAGE));
          shownPage[empty] = page;
          box.textContent = '';
          var grid = box.appendChild(el('div', 'person-grid' + (className ? ' ' + className : '')));
          list.slice((page - 1) * PER_PAGE, page * PER_PAGE).forEach(function (person) { grid.appendChild(personCard(person, buttonsFor(person))); });
          pages(box, list.length, page, show);
        }
        show(shownPage[empty] || 1);
      }
      function ignoreAll() {
        R.confirmBox({ title: 'Ignore All', text: 'Ignore all ' + number(data.incoming.length) + ' friend requests?', yes: 'Ignore All', className: 'btn-primary' }).then(function (yes) {
          if (!yes) return;
          R.call('POST', 'friends/decline', { all: true }).then(function (result) {
            if (!result.ok) R.feedback(result.data.error || 'That did not work.');
            R.refreshCounts();
            reload();
          });
        });
      }

      function load(key) {
        return Promise.all([R.call('GET', 'friends/all'), R.call('GET', 'following')]).then(function (both) {
          if (!both[0].ok) { root.textContent = ''; root.appendChild(R.emptyState(both[0].data.error || 'Could not load your friends.')); return; }
          data = { friends: both[0].data.friends || [], incoming: both[0].data.incoming || [], outgoing: both[0].data.outgoing || [] };
          follows = both[1].ok ? { following: both[1].data.following || [], followers: both[1].data.followers || [] } : null;
          draw(key);
        });
      }
      function reload() { load(draw.tabs ? draw.tabs.current() : null); }

      function find(q) {
        $('friends-heading').textContent = 'Search Results';
        root.textContent = '';
        root.appendChild(R.loadingState());
        var page = 1;
        R.call('GET', 'people?search=' + encodeURIComponent(q.replace(/[^A-Za-z0-9_]/g, ''))).then(function (result) {
          var people = result.data.people || [];
          if (!result.ok || !people.length) { root.textContent = ''; root.appendChild(R.emptyState(result.ok ? 'Nobody found.' : (result.data.error || 'Could not search.'))); return; }
          function show() {
            root.textContent = '';
            var first = (page - 1) * PER_PAGE;
            root.appendChild(el('p', 'result-line', number(first + 1) + ' - ' + number(Math.min(first + PER_PAGE, people.length)) + ' of ' + R.plural(people.length, 'Result', 'Results')));
            var grid = root.appendChild(el('div', 'person-grid'));
            people.slice(first, first + PER_PAGE).forEach(function (person) {
              var friend = person.friendStatus === 'Friend';
              grid.appendChild(personCard(person, [joinButton(person), friend ? chatButton(person) : askButton(person, function () {})].filter(Boolean), friend ? 'You are friends' : person.self ? 'You' : null));
            });
            pages(root, people.length, page, function (to) { page = to; show(); });
          }
          show();
        });
      }

      $('people-form').addEventListener('submit', function (event) {
        event.preventDefault();
        var q = $('people-q').value.trim();
        if (!q) return;
        history.replaceState(null, '', '/users/friends?q=' + encodeURIComponent(q));
        find(q);
      });
      if (asked) { $('people-q').value = asked.slice(0, 20); find(asked.slice(0, 20)); }
      else load();
    });
  }

  // ---- a profile: the header card, then About | Creations ----
  function profilePage() {
    var match = /^\/users\/(\d{1,15})\/profile/.exec(location.pathname);
    var root = $('profile-root');
    if (!match) { location.href = '/'; return; }
    var userId = match[1];
    var tabs = null;

    function load() {
      return Promise.all([R.call('GET', 'profile/' + userId), R.loadMe()]).then(function (both) {
        var me = both[1] && both[1].account ? both[1] : null;
        root.textContent = '';
        if (!both[0].ok) { root.appendChild(R.emptyState(both[0].data.error || 'Could not load this profile.')); return; }
        draw(both[0].data, me);
      });
    }

    function draw(person, me) {
      document.title = person.name + ' - Radon';
      root.appendChild(header(person, me));
      var shown = tabs ? tabs.current() : location.hash.slice(1);
      tabs = R.pageTabs([['about', 'About'], ['creations', 'Creations']]);
      add(root, tabs.bar, tabs.panels.about, tabs.panels.creations);
      about(tabs.panels.about, person, me);
      creations(tabs.panels.creations, person);
      tabs.select(shown, false);
    }

    function act(route, done) {
      return function () {
        R.post(route, { userId: String(userId) }).then(function (result) {
          R.feedback(result.ok ? done : (result.data.error || 'That did not work.'), result.ok);
          if (result.ok) load();
        });
      };
    }

    function header(person, me) {
      var card = el('section', 'section-content profile-header');
      var words = el('div', 'profile-words');
      add(words, add(el('h1', 'profile-name'), person.name, R.bcTag(person.membership), person.admin ? R.adminTag() : null));
      var where = el('p', 'profile-where p-' + (person.presence || 'offline'));
      if (person.presence === 'game' && person.online && person.online.placeId) {
        add(where, 'Playing ', a(R.gameUrl({ placeId: person.online.placeId, name: person.online.gameName || '' }), null, person.online.gameName || 'a game'));
      } else where.textContent = R.presenceWord(person);
      if (!person.self || person.presence !== 'offline') words.appendChild(where);
      var stats = el('ul', 'profile-stats');
      [['Friends', person.friendCount, 'friends'], ['Followers', person.followerCount, 'followers'], ['Following', person.followingCount, 'following']].forEach(function (stat) {
        if (typeof stat[1] !== 'number') return;
        var count = person.self ? a('/users/friends' + (stat[2] === 'friends' ? '' : '#' + stat[2]), 'stat-count', R.short(stat[1])) : el('span', 'stat-count', R.short(stat[1]));
        stats.appendChild(add(el('li'), el('span', 'stat-label', stat[0]), count));
      });
      words.appendChild(stats);
      add(card, R.personPicture(person, 'huge'), words);

      var again = function (r) { if (r.ok) load(); };
      var actions = el('div', 'profile-actions');
      if (person.self) {
        add(actions, a('/my/avatar', 'btn btn-secondary', 'Edit Avatar'));
      } else if (!me) {
        add(actions, a(R.loginUrl(), 'btn btn-secondary', 'Add Friend'));
      } else if (person.blocked) {
        add(actions, button('Unblock', 'btn-secondary', act('unblock', person.name + ' is unblocked.')));
      } else {
        var status = person.friendStatus;
        add(actions, a('/my/messages?to=' + encodeURIComponent(person.name), 'btn btn-secondary', 'Message'));
        if (status === 'Friend') add(actions, a('/chat?with=' + person.userId, 'btn btn-secondary', 'Chat'));
        else if (status === 'FriendRequestSent') add(actions, button('Request Sent', 'btn-secondary', function () { friendAction('cancel', person).then(again); }));
        else if (status === 'FriendRequestReceived') {
          add(actions, button('Accept', 'btn-primary', function () { friendAction('accept', person).then(again); }), button('Ignore', 'btn-secondary', function () { friendAction('decline', person).then(again); }));
        } else add(actions, button('Add Friend', 'btn-secondary', function () { friendAction('request', person).then(again); }));
        var join = joinButton(person);
        if (join) { join.className = 'btn btn-green'; add(actions, join); }
        var more = [[person.following ? 'Unfollow' : 'Follow', act(person.following ? 'unfollow' : 'follow', person.following ? 'You no longer follow ' + person.name + '.' : 'You follow ' + person.name + ' now.')],
          ['Trade Items', '/my/trades?with=' + person.userId]];
        if (status === 'Friend') more.push(['Unfriend', function () { friendAction('remove', person).then(again); }]);
        more.push(['Block', function () {
          R.confirmBox({ title: 'Block ' + person.name, text: 'They can’t message, chat or trade with you.', yes: 'Block', className: 'btn-primary' }).then(function (yes) { if (yes) act('block', person.name + ' is blocked.')(); });
        }]);
        more.push(['Report Abuse', function () { R.report({ about: 'player', id: String(person.userId) }, person.name); }]);
        card.appendChild(R.moreMenu(more, 'More for ' + person.name));
      }
      card.appendChild(actions);
      return card;
    }

    function about(panel, person, me) {
      var section = el('section', 'section');
      var head = el('div', 'container-header');
      head.appendChild(el('h2', null, 'About'));
      if (person.self) head.appendChild(button('Edit', 'btn-secondary btn-xs btn-more', function () { editBio(person); }));
      section.appendChild(head);
      var box = el('div', 'section-content profile-about');
      box.appendChild(el('p', person.bio ? 'about-text' : 'about-text text-secondary', person.bio || (person.self ? 'Say something about yourself.' : person.name + ' has no description.')));
      var foot = el('div', 'profile-about-foot');
      if (person.previousNames && person.previousNames.length) {
        foot.appendChild(add(el('span', 'text-secondary'), 'Past usernames: ', person.previousNames.join(', ')));
      }
      if (me && !person.self) foot.appendChild(R.reportLink({ about: 'player', id: String(person.userId) }, person.name));
      if (foot.firstChild) box.appendChild(foot);
      section.appendChild(box);
      panel.appendChild(section);

      panel.appendChild(wearing(person));
      if (person.self) panel.appendChild(friendsRow());
      groupsRow(panel.appendChild(el('div')), person);
      favoritesRow(panel.appendChild(el('div')), person);

      var stats = el('section', 'section');
      var visits = (person.games || []).reduce(function (sum, game) { return sum + (game.visits || 0); }, 0);
      stats.appendChild(el('h2', null, 'Statistics'));
      var list = el('dl', 'section-content stat-row');
      add(list, add(el('div'), el('dt', null, 'Join Date'), el('dd', null, person.joinedAt ? R.dayText(person.joinedAt) : '-')),
        add(el('div'), el('dt', null, 'Place Visits'), el('dd', null, number(visits))),
        typeof person.forumPosts === 'number' ? add(el('div'), el('dt', null, 'Forum Posts'), el('dd', null, number(person.forumPosts))) : null);
      stats.appendChild(list);
      panel.appendChild(stats);
    }

    function editBio(person) {
      R.promptBox({ title: 'About', label: 'Your description', value: person.bio, long: true, max: 200, yes: 'Save' }).then(function (text) {
        if (text === null) return;
        R.post('profile', { bio: text }).then(function (result) {
          if (!result.ok) { R.feedback(result.data.error || 'That did not work.'); return; }
          load();
        });
      });
    }

    // Their picture on the left, what they have on on the right.
    function wearing(person) {
      var section = el('section', 'section');
      section.appendChild(R.sectionHead('Currently Wearing', '/users/' + person.userId + '/inventory', 'Inventory'));
      var box = el('div', 'section-content profile-avatar');
      var picture = el('div', 'profile-avatar-picture');
      var img = el('img');
      img.alt = person.name + '’s avatar';
      img.src = R.avatarUrl(person.userId);
      img.addEventListener('error', function () { img.remove(); picture.appendChild(el('span', 'text-secondary', 'No picture yet')); });
      picture.appendChild(img);
      var items = el('div', 'profile-items');
      add(box, picture, items);
      section.appendChild(box);
      // Eight at a time, dots to see the rest.
      var worn = person.wearing || [];
      var dots = el('div', 'profile-dots');
      function show(page) {
        items.textContent = '';
        worn.slice(page * 8, page * 8 + 8).forEach(function (item) {
          var link = a(R.items.pageUrl(item));
          link.title = item.name || '';
          link.appendChild(R.items.picture(item, 'profile-item'));
          items.appendChild(link);
        });
        dots.textContent = '';
        for (var i = 0; worn.length > 8 && i * 8 < worn.length; i++) dots.appendChild(dot(i, page));
        if (dots.firstChild) items.appendChild(dots);
      }
      function dot(i, page) {
        var node = el('button', i === page ? 'on' : null);
        node.type = 'button';
        node.setAttribute('aria-label', 'Items ' + (i * 8 + 1) + ' and on');
        node.addEventListener('click', function () { show(i); });
        return node;
      }
      show(0);
      if (!worn.length) items.appendChild(el('p', null, 'No items.'));
      return section;
    }

    function friendsRow() {
      var section = el('section', 'section');
      R.call('GET', 'friends/all').then(function (result) {
        var friends = result.ok ? result.data.friends || [] : [];
        if (!friends.length) { section.remove(); return; }
        section.appendChild(R.sectionHead('Friends (' + friends.length + ')', '/users/friends'));
        var row = section.appendChild(el('div', 'section-content friends-row'));
        friends.slice(0, 9).forEach(function (friend) {
          row.appendChild(add(el('div', 'friend'), add(a(R.profileUrl(friend.userId), 'friend-link'), R.personPicture(friend, null, true), el('span', 'friend-name', friend.name))));
        });
      });
      return section;
    }

    function favoritesRow(section, person) {
      if (!(person.favorites || []).length) { section.remove(); return; }
      R.gamesWithVotes().then(function (result) {
        var games = person.favorites.map(function (id) { return (result.games || []).filter(function (game) { return game.placeId === id; })[0]; }).filter(Boolean);
        if (games.length) section.replaceWith(R.gameRow('Favorite Games', games)); else section.remove();
      });
    }

    function groupsRow(section, person) {
      R.call('GET', 'groups/of/' + person.userId).then(function (result) {
        var groups = result.ok ? result.data.groups || [] : [];
        if (!groups.length) { section.remove(); return; }
        section.className = 'section';
        section.appendChild(el('h2', null, 'Groups'));
        section.appendChild(R.scroller(groups.slice(0, 40).map(function (group) { return R.groups.card(group, group.role); })));
      });
    }

    // Their games, as big slides or a grid; on your own profile you choose which.
    function creations(panel, person) {
      var games = person.games || [];
      var grid = false;
      var slide = 0;
      var section = el('section', 'section');
      panel.appendChild(section);
      function render() {
        section.textContent = '';
        var head = el('div', 'container-header');
        head.appendChild(el('h2', null, 'Games'));
        var tools = el('div', 'button-row');
        if (person.self) tools.appendChild(button('Choose Games', 'btn-secondary btn-xs', function () { chooseGames(); }));
        if (games.length > 1) {
          [['slides', 'Slides', false], ['grid', 'Grid', true]].forEach(function (kind) {
            var view = button('', 'btn-secondary btn-xs view-button', function () { grid = kind[2]; render(); });
            view.setAttribute('aria-label', kind[1]);
            view.setAttribute('aria-pressed', grid === kind[2] ? 'true' : 'false');
            view.appendChild(R.icon(kind[0]));
            tools.appendChild(view);
          });
        }
        head.appendChild(tools);
        section.appendChild(head);
        if (!games.length) {
          section.appendChild(R.emptyState(person.self ? 'No games on your profile. Choose some of yours to show here.' : person.name + ' shows no games.'));
          return;
        }
        if (grid) {
          section.appendChild(R.gameGrid(games));
          R.loadVotes().then(function () { section.querySelectorAll('.vote-bar').forEach(R.paintBar); });
          return;
        }
        var game = games[slide % games.length];
        var box = el('div', 'section-content creation-slide');
        var words = el('div', 'creation-words');
        add(words, a(R.gameUrl(game), 'creation-name', game.name), el('p', 'about-text', game.description || ''),
          add(el('div', 'creation-foot'), add(el('dl', 'stat-row'), add(el('div'), el('dt', null, 'Playing'), el('dd', null, number(game.playing))), add(el('div'), el('dt', null, 'Visits'), el('dd', null, number(game.visits)))),
            button('Play', 'btn-green btn-lg', function () { R.play(game); })));
        add(box, add(a(R.gameUrl(game), 'creation-side'), R.gameThumb(game, 'creation-picture')), words);
        if (games.length > 1) {
          [['prev', 'Previous game', games.length - 1], ['next', 'Next game', 1]].forEach(function (way) {
            var arrow = el('button', 'slide-arrow ' + way[0]);
            arrow.type = 'button';
            arrow.setAttribute('aria-label', way[1]);
            arrow.appendChild(R.icon(way[0]));
            arrow.addEventListener('click', function () { slide = (slide + way[2]) % games.length; render(); });
            box.appendChild(arrow);
          });
        }
        section.appendChild(box);
      }

      function chooseGames() {
        R.call('GET', 'creator/games').then(function (result) {
          if (!result.ok) { R.feedback(result.data.error || 'Could not load your games.'); return; }
          var max = result.data.maxOnProfile || 10;
          var mine = result.data.games || [];
          var body = el('div', 'choose-games');
          var boxes = [];
          if (!mine.length) add(body, el('p', null, 'You have no games yet. Publish one from Studio first.'));
          mine.forEach(function (game) {
            var line = R.checkLine('', game.onProfile);
            line.classList.add('choose-game');
            if (game.access === 'private') { game.private = true; game.picture = '/api/creator/game-icon/' + game.placeId + '?v=' + encodeURIComponent(game.thumbnail || ''); }
            add(line, R.gameThumb(game, 'choose-picture'), add(el('span'), game.name, game.enabled && !game.private ? null : el('span', 'text-secondary', ' (Private)')));
            line.box.value = game.placeId;
            line.box.addEventListener('change', limit);
            boxes.push(line.box);
            body.appendChild(line);
          });
          function limit() {
            var full = boxes.filter(function (box) { return box.checked; }).length >= max;
            boxes.forEach(function (box) { box.disabled = full && !box.checked; });
          }
          limit();
          R.confirmBox({ title: 'Games on Your Profile', body: body, yes: 'Save', className: 'btn-primary' }).then(function (yes) {
            if (!yes || !mine.length) return;
            R.post('profile/games', { placeIds: boxes.filter(function (box) { return box.checked; }).map(function (box) { return box.value; }) }).then(function (saved) {
              if (!saved.ok) { R.feedback(saved.data.error || 'That did not work.'); return; }
              R.feedback('Saved.', true);
              load();
            });
          });
        });
      }
      render();
    }

    load();
  }

  R.people = { card: personCard, friendAction: friendAction };
  R.pages({ friends: friendsPage, profile: profilePage });
})();
