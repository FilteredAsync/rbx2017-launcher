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
      add(words, el('span', 'person-where in-game', R.presenceWord(person)));
    } else add(words, el('span', 'person-where', R.presenceWord(person)));
    add(link, R.personPicture(person), words);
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
        if (result.ok) R.refreshCounts();
        return result;
      });
    });
  }

  function joinButton(person) {
    if (person.presence !== 'game' || !person.online || !person.online.placeId || !person.online.gameId) return null;
    return button('Join', 'btn-green btn-sm', function () {
      R.play({ placeId: person.online.placeId, name: person.online.gameName || 'the game' }, person.online.gameId);
    });
  }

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

  // ---- my friends: Friends | Following | Followers | Requests ----
  function friendsPage() {
    var root = $('friends-root');
    root.appendChild(R.loadingState());
    R.signedInOnly(root).then(function (me) {
      if (!me) return;
      var data = null;
      var follows = null;
      var asked = new URLSearchParams(location.search).get('q');

      function draw(key) {
        root.textContent = '';
        var tabs = R.pageTabs([
          ['friends', 'Friends', data.friends.length], ['following', 'Following', follows ? follows.following.length : 0],
          ['followers', 'Followers', follows ? follows.followers.length : 0], ['requests', 'Requests', data.incoming.length],
        ]);
        root.appendChild(tabs.bar);
        Object.keys(tabs.panels).forEach(function (name) { root.appendChild(tabs.panels[name]); });

        fill(tabs.panels.friends, data.friends, 'No friends yet. Find players with the search above.', function (person) {
          return [joinButton(person), a('/chat?with=' + person.userId, 'btn btn-secondary btn-sm', 'Chat'),
            R.moreMenu([['Send Message', '/my/messages?to=' + encodeURIComponent(person.name)],
              ['Unfriend', function () { friendAction('remove', person).then(reload); }]], 'More for ' + person.name)].filter(Boolean);
        });
        if (follows) {
          fill(tabs.panels.following, follows.following, 'You don’t follow anyone.', function (person) {
            return [joinButton(person), button('Unfollow', 'btn-secondary btn-sm', function () {
              R.post('unfollow', { userId: String(person.userId) }).then(function (r) { if (!r.ok) R.feedback(r.data.error || 'That did not work.'); reload(); });
            })].filter(Boolean);
          });
          fill(tabs.panels.followers, follows.followers, 'Nobody follows you yet.', function (person) {
            return person.following ? [] : [button('Follow', 'btn-secondary btn-sm', function () {
              R.post('follow', { userId: String(person.userId) }).then(function (r) { if (!r.ok) R.feedback(r.data.error || 'That did not work.'); reload(); });
            })];
          });
        }
        var requests = tabs.panels.requests;
        fill(requests, data.incoming, 'No friend requests.', function (person) {
          return [
            button('Ignore', 'btn-secondary btn-sm', function () { friendAction('decline', person).then(reload); }),
            button('Accept', 'btn-primary btn-sm', function () { friendAction('accept', person).then(reload); }),
          ];
        }, 'halves');
        if (data.outgoing.length) {
          requests.appendChild(el('h2', null, 'Sent'));
          var sent = requests.appendChild(el('div', 'person-grid'));
          data.outgoing.forEach(function (person) {
            sent.appendChild(personCard(person, [button('Take Back', 'btn-secondary btn-sm', function () { friendAction('cancel', person).then(reload); })]));
          });
        }
        tabs.select(key || location.hash.slice(1), false);
        draw.tabs = tabs;
      }

      function fill(panel, list, empty, buttonsFor, className) {
        if (!list.length) { panel.appendChild(R.emptyState(empty)); return; }
        var grid = panel.appendChild(el('div', 'person-grid' + (className ? ' ' + className : '')));
        list.forEach(function (person) { grid.appendChild(personCard(person, buttonsFor(person))); });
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
        R.call('GET', 'people?search=' + encodeURIComponent(q.replace(/[^A-Za-z0-9_]/g, ''))).then(function (result) {
          root.textContent = '';
          var back = a('/users/friends', 'btn btn-secondary btn-sm', 'My Friends');
          var people = (result.data.people || []).filter(function (person) { return !person.self; });
          add(root, add(el('div', 'container-header'), el('h2', null, result.ok ? 'People named “' + q + '”' : 'People'), back));
          if (!result.ok || !people.length) { root.appendChild(R.emptyState(result.ok ? 'Nobody found.' : (result.data.error || 'Could not search.'))); return; }
          var grid = root.appendChild(el('div', 'person-grid'));
          people.slice(0, 60).forEach(function (person) {
            grid.appendChild(personCard(person, [joinButton(person), askButton(person, function () {})].filter(Boolean)));
          });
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
  var REPORT_REASONS = ['Swearing', 'Harassment', 'Sexual content', 'Scamming', 'Exploiting', 'Inappropriate name', 'Other'];

  function report(person) {
    var form = el('form', 'form');
    var why = el('select');
    REPORT_REASONS.forEach(function (reason) { why.appendChild(el('option', null, reason)); });
    var words = R.input({ rows: 4, max: 500 });
    add(form, R.field('What is wrong?', why), R.field('Tell us more', words));
    form.addEventListener('submit', function (event) { event.preventDefault(); });
    R.confirmBox({ title: 'Report ' + person.name, body: form, yes: 'Send', className: 'btn-primary' }).then(function (yes) {
      if (!yes) return;
      R.post('report', { userId: String(person.userId), reason: why.value, text: words.value }).then(function (result) {
        R.feedback(result.ok ? 'Reported. Thanks.' : (result.data.error || 'That did not work.'), result.ok);
      });
    });
  }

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
      document.title = person.name + ' - rbx2017';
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
        if (join) { join.className = 'btn btn-green'; join.textContent = 'Join Game'; add(actions, join); }
        var more = [[person.following ? 'Unfollow' : 'Follow', act(person.following ? 'unfollow' : 'follow', person.following ? 'You no longer follow ' + person.name + '.' : 'You follow ' + person.name + ' now.')],
          ['Trade Items', '/my/trades?with=' + person.userId]];
        if (status === 'Friend') more.push(['Unfriend', function () { friendAction('remove', person).then(again); }]);
        more.push(['Block', function () {
          R.confirmBox({ title: 'Block ' + person.name, text: 'They can’t message, chat or trade with you.', yes: 'Block', className: 'btn-primary' }).then(function (yes) { if (yes) act('block', person.name + ' is blocked.')(); });
        }]);
        more.push(['Report', function () { report(person); }]);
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
      if (me && !person.self) foot.appendChild(button('Report', 'link-button report-link', function () { report(person); }));
      if (foot.firstChild) box.appendChild(foot);
      section.appendChild(box);
      panel.appendChild(section);

      panel.appendChild(wearing(person));
      if (person.self) panel.appendChild(friendsRow());
      groupsRow(panel.appendChild(el('div')), person);

      var stats = el('section', 'section');
      var visits = (person.games || []).reduce(function (sum, game) { return sum + (game.visits || 0); }, 0);
      stats.appendChild(el('h2', null, 'Statistics'));
      var list = el('dl', 'section-content stat-row');
      add(list, add(el('div'), el('dt', null, 'Join Date'), el('dd', null, person.joinedAt ? R.dayText(person.joinedAt) : '-')),
        add(el('div'), el('dt', null, 'Place Visits'), el('dd', null, number(visits))));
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

    // Their picture on the left, some of what they own on the right.
    function wearing(person) {
      var section = el('section', 'section');
      section.appendChild(R.sectionHead('Avatar', '/users/' + person.userId + '/inventory', 'Inventory'));
      var box = el('div', 'section-content profile-avatar');
      var picture = el('div', 'profile-avatar-picture');
      var img = el('img');
      img.alt = person.name + '’s avatar';
      img.src = '/api/avatar/' + person.userId;
      img.addEventListener('error', function () { img.remove(); picture.appendChild(el('span', 'text-secondary', 'No picture yet')); });
      picture.appendChild(img);
      var items = el('div', 'profile-items');
      add(box, picture, items);
      section.appendChild(box);
      var shown = [];
      var wanted = ['hats', 'hair', 'faces', 'shirts', 'gear'];
      (function next() {
        if (shown.length >= 8 || !wanted.length) {
          if (!shown.length) items.appendChild(el('p', 'text-secondary', 'No items yet.'));
          return;
        }
        R.getJson('inventory/' + person.userId + '?category=' + wanted.shift()).then(function (result) {
          (result.ok && result.data ? result.data.items || [] : []).slice(0, 8 - shown.length).forEach(function (item) {
            shown.push(item.id);
            var url = R.items.pageUrl(item);
            var link = url ? a(url) : el('span');
            link.title = item.name || '';
            link.appendChild(R.items.picture(item, 'profile-item'));
            items.appendChild(link);
          });
          next();
        });
      })();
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
          row.appendChild(add(el('div', 'friend'), add(a(R.profileUrl(friend.userId), 'friend-link'), R.personPicture(friend), el('span', 'friend-name', friend.name))));
        });
      });
      return section;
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
          add(el('dl', 'stat-row'), add(el('div'), el('dt', null, 'Playing'), el('dd', null, number(game.playing))), add(el('div'), el('dt', null, 'Visits'), el('dd', null, R.short(game.visits)))),
          button('Play', 'btn-green', function () { R.play(game); }));
        add(box, add(a(R.gameUrl(game)), R.gameThumb(game, 'creation-picture')), words);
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

  R.people = { card: personCard, friendAction: friendAction, report: report };
  R.pages({ friends: friendsPage, profile: profilePage });
})();
