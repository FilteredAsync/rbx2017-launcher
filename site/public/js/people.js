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
    add(words, el('span', 'person-name', person.name), line ? add(el('span', 'person-friends'), person.self ? null : R.icon('people'), line) : null);
    if (person.presence === 'game' && person.online && person.online.placeId) {
      add(words, el('span', 'person-where in-game', T('Playing {0}', R.presenceWord(person))));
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
    request: function (r) { return r.became === 'friends' ? T('You and {0} are friends now.', r.name) : T('Friend request sent to {0}.', r.name); },
    accept: function (r) { return T('You and {0} are friends now.', r.name); },
    decline: function (r) { return T('Ignored {0}’s request.', r.name); },
    cancel: function (r) { return T('Request to {0} taken back.', r.name); },
    remove: function (r) { return T('{0} is no longer your friend.', r.name); },
  };

  // -> Promise of the server's answer ({ok, data})
  function friendAction(verb, person) {
    var sure = verb === 'remove' ? R.confirmBox({ title: T('Unfriend'), text: T('Remove {0} from your friends?', person.name), yes: T('Unfriend'), className: 'btn-primary' }) : Promise.resolve(true);
    return sure.then(function (yes) {
      if (!yes) return { ok: false, data: {} };
      return R.call('POST', 'friends/' + verb, { userId: String(person.userId) }).then(function (result) {
        R.feedback(result.ok ? DONE[verb](result.data) : (result.data.error || T('That did not work.')), result.ok);
        if (result.ok) { R.refreshCounts(); document.dispatchEvent(new Event('friends-changed')); }
        return result;
      });
    });
  }

  function joinButton(person) {
    if (person.presence !== 'game' || !person.online || !person.online.placeId || !person.online.gameId) return null;
    return button(T('Join Game'), 'btn-secondary btn-sm', function () {
      R.play({ placeId: person.online.placeId, name: person.online.gameName || T('the game') }, person.online.gameId);
    });
  }

  function chatButton(person) { return a('/chat?with=' + person.userId, 'btn btn-secondary btn-sm', T('Chat')); }

  function askButton(person, after) {
    if (person.friendStatus === 'FriendRequestReceived') {
      return button(T('Accept'), 'btn-primary btn-sm', function () { friendAction('accept', person).then(function (r) { if (r.ok) after(); }); });
    }
    if (person.friendStatus !== 'NotFriend') return null;
    var ask = button(T('Add Friend'), 'btn-secondary btn-sm', function () {
      friendAction('request', person).then(function (r) {
        if (!r.ok) return;
        ask.disabled = true;
        ask.textContent = r.data.became === 'friends' ? T('Friends') : T('Request Sent');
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
          ['friends', T('Friends')], ['following', T('Following')], ['followers', T('Followers')], ['requests', T('Requests')],
        ]);
        root.appendChild(tabs.bar);
        Object.keys(tabs.panels).forEach(function (name) { root.appendChild(tabs.panels[name]); });

        head(tabs.panels.friends, T('Friends'), data.friends);
        fill(tabs.panels.friends, data.friends, T('No friends yet. Find players with the search above.'), function (person) {
          return [joinButton(person), chatButton(person),
            R.moreMenu([[T('Send Message'), '/my/messages?to=' + encodeURIComponent(person.name)],
              [T('Unfriend'), function () { friendAction('remove', person).then(reload); }]], T('More for {0}', person.name))].filter(Boolean);
        });
        if (follows) {
          head(tabs.panels.following, T('Following'), follows.following);
          fill(tabs.panels.following, follows.following, T('You don’t follow anyone.'), function (person) {
            return [joinButton(person), button(T('Unfollow'), 'btn-secondary btn-sm', function () {
              R.post('unfollow', { userId: String(person.userId) }).then(function (r) { if (!r.ok) R.feedback(r.data.error || T('That did not work.')); reload(); });
            })].filter(Boolean);
          });
          head(tabs.panels.followers, T('Followers'), follows.followers);
          fill(tabs.panels.followers, follows.followers, T('Nobody follows you yet.'), function (person) {
            return person.following ? [] : [button(T('Follow'), 'btn-secondary btn-sm', function () {
              R.post('follow', { userId: String(person.userId) }).then(function (r) { if (!r.ok) R.feedback(r.data.error || T('That did not work.')); reload(); });
            })];
          });
        }
        var requests = tabs.panels.requests;
        head(requests, T('Friend Requests'), data.incoming, data.incoming.length > 1 ? button(T('Ignore All'), 'btn-secondary btn-xs btn-more', ignoreAll) : null);
        fill(requests, data.incoming, T('No friend requests.'), function (person) {
          return [
            button(T('Ignore'), 'btn-secondary btn-sm', function () { friendAction('decline', person).then(reload); }),
            button(T('Accept'), 'btn-primary btn-sm', function () { friendAction('accept', person).then(reload); }),
          ];
        }, 'halves');
        if (data.outgoing.length) {
          requests.appendChild(el('h2', 'grid-head', T('Requests You Sent')));
          var sent = requests.appendChild(el('div', 'person-grid'));
          data.outgoing.forEach(function (person) {
            sent.appendChild(personCard(person, [button(T('Take Back'), 'btn-secondary btn-sm', function () { friendAction('cancel', person).then(reload); })]));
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
        R.confirmBox({ title: T('Ignore All'), text: T('Ignore all {0} friend requests?', number(data.incoming.length)), yes: T('Ignore All'), className: 'btn-primary' }).then(function (yes) {
          if (!yes) return;
          R.call('POST', 'friends/decline', { all: true }).then(function (result) {
            if (!result.ok) R.feedback(result.data.error || T('That did not work.'));
            R.refreshCounts();
            reload();
          });
        });
      }

      function load(key) {
        return Promise.all([R.call('GET', 'friends/all'), R.call('GET', 'following')]).then(function (both) {
          if (!both[0].ok) { root.textContent = ''; root.appendChild(R.emptyState(both[0].data.error || T('Could not load your friends.'))); return; }
          data = { friends: both[0].data.friends || [], incoming: both[0].data.incoming || [], outgoing: both[0].data.outgoing || [] };
          follows = both[1].ok ? { following: both[1].data.following || [], followers: both[1].data.followers || [] } : null;
          draw(key);
        });
      }
      function reload() { load(draw.tabs ? draw.tabs.current() : null); }

      function find(q) {
        $('friends-heading').textContent = T('Search Results');
        root.textContent = '';
        root.appendChild(R.loadingState());
        var page = 1;
        R.call('GET', 'people?search=' + encodeURIComponent(q.replace(/[^A-Za-z0-9_]/g, ''))).then(function (result) {
          var people = result.data.people || [];
          if (!result.ok || !people.length) { root.textContent = ''; root.appendChild(R.emptyState(result.ok ? T('Nobody found.') : (result.data.error || T('Could not search.')))); return; }
          function show() {
            root.textContent = '';
            var first = (page - 1) * PER_PAGE;
            root.appendChild(el('p', 'result-line', T('{0} - {1} of {2}', number(first + 1), number(Math.min(first + PER_PAGE, people.length)), R.plural(people.length, 'Result', 'Results'))));
            var grid = root.appendChild(el('div', 'person-grid'));
            people.slice(first, first + PER_PAGE).forEach(function (person) {
              var friend = person.friendStatus === 'Friend';
              grid.appendChild(personCard(person, [joinButton(person), friend ? chatButton(person) : askButton(person, function () {})].filter(Boolean), friend ? T('You are friends') : person.self ? T('You') : null));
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
        if (!both[0].ok) { root.appendChild(R.emptyState(both[0].data.error || T('Could not load this profile.'))); return; }
        draw(both[0].data, me);
      });
    }

    function draw(person, me) {
      document.title = Lang.title(person.name + ' - Radon');
      root.appendChild(header(person, me));
      var shown = tabs ? tabs.current() : location.hash.slice(1);
      tabs = R.pageTabs([['about', T('About')], ['creations', T('Creations')]]);
      add(root, tabs.bar, tabs.panels.about, tabs.panels.creations);
      about(tabs.panels.about, person, me);
      creations(tabs.panels.creations, person);
      tabs.select(shown, false);
    }

    function act(route, done) {
      return function () {
        R.post(route, { userId: String(userId) }).then(function (result) {
          R.feedback(result.ok ? done : (result.data.error || T('That did not work.')), result.ok);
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
        add(where, Lang.fill(T('Playing {0}'), a(R.gameUrl({ placeId: person.online.placeId, name: person.online.gameName || '' }), null, person.online.gameName || T('a game'))));
      } else where.textContent = R.presenceWord(person);
      if (!person.self || person.presence !== 'offline') words.appendChild(where);
      var stats = el('ul', 'profile-stats');
      [[T('Friends'), person.friendCount, 'friends'], [T('Followers'), person.followerCount, 'followers'], [T('Following'), person.followingCount, 'following']].forEach(function (stat) {
        if (typeof stat[1] !== 'number') return;
        var count = person.self ? a('/users/friends' + (stat[2] === 'friends' ? '' : '#' + stat[2]), 'stat-count', R.short(stat[1])) : el('span', 'stat-count', R.short(stat[1]));
        stats.appendChild(add(el('li'), el('span', 'stat-label', stat[0]), count));
      });
      add(card, R.personPicture(person, 'huge'), words);

      var again = function (r) { if (r.ok) load(); };
      // Join Game, Chat, Message and the friend button last, as in 2017.
      // On a phone each is its picture with a small word under it.
      var actions = el('div', 'profile-actions');
      function shown(node, picture) { node.insertBefore(R.icon(picture), node.firstChild); actions.appendChild(node); return node; }
      if (person.self) {
        shown(a('/my/avatar', 'btn btn-secondary', T('Edit Avatar')), 'avatar');
      } else if (!me) {
        shown(a(R.loginUrl(), 'btn btn-secondary', T('Add Friend')), 'person');
      } else if (person.blocked) {
        shown(button(T('Unblock'), 'btn-secondary', act('unblock', T('{0} is unblocked.', person.name))), 'person');
      } else {
        var status = person.friendStatus;
        var join = joinButton(person);
        if (join) { join.className = 'btn btn-green'; shown(join, 'bigplay'); }
        if (status === 'Friend') shown(a('/chat?with=' + person.userId, 'btn btn-secondary', T('Chat')), 'chat');
        shown(a('/my/messages?to=' + encodeURIComponent(person.name), 'btn btn-secondary', T('Message')), 'mail');
        if (status === 'Friend') shown(button(T('Unfriend'), 'btn-secondary', function () { friendAction('remove', person).then(again); }), 'person');
        else if (status === 'FriendRequestSent') shown(button(T('Pending'), 'btn-secondary', function () { friendAction('cancel', person).then(again); }), 'clock').title = T('Take the request back');
        else if (status === 'FriendRequestReceived') {
          shown(button(T('Ignore'), 'btn-secondary', function () { friendAction('decline', person).then(again); }), 'close');
          shown(button(T('Accept'), 'btn-secondary', function () { friendAction('accept', person).then(again); }), 'check');
        } else shown(button(T('Add Friend'), 'btn-secondary', function () { friendAction('request', person).then(again); }), 'person');
        var more = [[person.following ? T('Unfollow') : T('Follow'), act(person.following ? 'unfollow' : 'follow', person.following ? T('You no longer follow {0}.', person.name) : T('You follow {0} now.', person.name))],
          [T('Trade Items'), '/my/trades?with=' + person.userId]];
        more.push([T('Block'), function () {
          R.confirmBox({ title: T('Block {0}', person.name), text: T('They can’t message, chat or trade with you.'), yes: T('Block'), className: 'btn-primary' }).then(function (yes) { if (yes) act('block', T('{0} is blocked.', person.name))(); });
        }]);
        more.push([T('Report Abuse'), function () { R.report({ about: 'player', id: String(person.userId) }, person.name); }]);
        card.appendChild(R.moreMenu(more, T('More for {0}', person.name)));
      }
      words.appendChild(add(el('div', 'profile-foot'), stats, actions));
      return card;
    }

    function about(panel, person, me) {
      var section = el('section', 'section');
      var head = el('div', 'container-header');
      head.appendChild(el('h2', null, T('About')));
      if (person.self) head.appendChild(button(T('Edit'), 'btn-secondary btn-xs btn-more', function () { editBio(person); }));
      section.appendChild(head);
      var box = el('div', 'section-content profile-about');
      var bio = box.appendChild(el('p', person.bio ? 'about-text' : 'about-text text-secondary', person.bio || (person.self ? T('Say something about yourself.') : T('{0} has no description.', person.name))));
      // Three lines of it; Read More when there is more.
      requestAnimationFrame(function () {
        bio.classList.add('short');
        if (bio.scrollHeight <= bio.clientHeight + 2) { bio.classList.remove('short'); return; }
        var read = button(T('Read More'), 'link-button', function () { read.textContent = bio.classList.toggle('short') ? T('Read More') : T('Show Less'); });
        read.className = 'link-button';
        bio.insertAdjacentElement('afterend', read);
      });
      var foot = el('div', 'profile-about-foot');
      if (person.previousNames && person.previousNames.length) {
        foot.appendChild(add(el('span', 'text-secondary'), T('Past usernames:') + ' ', person.previousNames.join(', ')));
      }
      if (me && !person.self) foot.appendChild(R.reportLink({ about: 'player', id: String(person.userId) }, person.name));
      if (foot.firstChild) box.appendChild(foot);
      section.appendChild(box);
      panel.appendChild(section);

      panel.appendChild(wearing(person));
      if (person.self || (person.friends && person.friends.length)) panel.appendChild(friendsRow(person));
      groupsRow(panel.appendChild(el('div')), person);
      if ((person.badges || []).length) panel.appendChild(badgeRow(person));
      favoritesRow(panel.appendChild(el('div')), person);

      var stats = el('section', 'section');
      var visits = (person.games || []).reduce(function (sum, game) { return sum + (game.visits || 0); }, 0);
      stats.appendChild(el('h2', null, T('Statistics')));
      var list = el('dl', 'section-content stat-row');
      add(list, add(el('div'), el('dt', null, T('Join Date')), el('dd', null, person.joinedAt ? R.shortDate(person.joinedAt) : '-')),
        add(el('div'), el('dt', null, T('Place Visits')), el('dd', null, number(visits))),
        typeof person.forumPosts === 'number' ? add(el('div'), el('dt', null, T('Forum Posts')), el('dd', null, number(person.forumPosts))) : null);
      stats.appendChild(list);
      panel.appendChild(stats);
    }

    function editBio(person) {
      R.promptBox({ title: T('About'), label: T('Your description'), value: person.bio, long: true, max: 200, yes: T('Save') }).then(function (text) {
        if (text === null) return;
        R.post('profile', { bio: text }).then(function (result) {
          if (!result.ok) { R.feedback(result.data.error || T('That did not work.')); return; }
          load();
        });
      });
    }

    // Their picture on the left, what they have on on the right.
    function wearing(person) {
      var section = el('section', 'section');
      section.appendChild(R.sectionHead(T('Currently Wearing'), '/users/' + person.userId + '/inventory', T('Inventory')));
      var box = el('div', 'section-content profile-avatar');
      var picture = el('div', 'profile-avatar-picture');
      var img = el('img');
      img.alt = T('{0}’s avatar', person.name);
      img.src = R.avatarUrl(person.userId);
      img.addEventListener('error', function () { img.remove(); picture.appendChild(el('span', 'text-secondary', T('No picture yet'))); });
      picture.appendChild(img);
      if (person.look) picture.appendChild(turnButton(picture, img, person));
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
        node.setAttribute('aria-label', T('Items {0} and on', i * 8 + 1));
        node.addEventListener('click', function () { show(i); });
        return node;
      }
      show(0);
      if (!worn.length) items.appendChild(el('p', null, T('No items.')));
      return section;
    }

    // 3D and back to the picture, in its corner.
    function turnButton(picture, img, person) {
      var canvas = null;
      var turn = button(T('3D'), 'btn-secondary btn-xs view-3d', function () {
        if (canvas) {
          var flat = img.classList.toggle('hidden') === false;
          canvas.classList.toggle('hidden', flat);
          turn.textContent = flat ? T('3D') : T('2D');
          return;
        }
        turn.disabled = true;
        R.load3d().then(function () {
          canvas = el('canvas');
          canvas.setAttribute('role', 'img');
          canvas.setAttribute('aria-label', img.alt);
          var view = window.Avatar3D.create(canvas);
          if (!view.works) throw new Error('no 3D here');
          return view.show(person.look).then(function () {
            img.classList.add('hidden');
            picture.insertBefore(canvas, img);
            view.resize();
            R.turnable(canvas, view);
            turn.textContent = T('2D');
            turn.disabled = false;
          });
        }).catch(function () { turn.remove(); R.feedback(T('That did not work.')); });
      });
      return turn;
    }

    // Yours with a way to all of them; somebody else's first nine come with their profile.
    function friendsRow(person) {
      var section = el('section', 'section');
      function show(friends, count, href) {
        if (!friends.length) { section.remove(); return; }
        section.appendChild(R.sectionHead(T('Friends ({0})', number(count)), href));
        var row = section.appendChild(el('div', 'section-content friends-row'));
        friends.slice(0, 9).forEach(function (friend) {
          row.appendChild(add(el('div', 'friend'), add(a(R.profileUrl(friend.userId), 'friend-link'), R.personPicture(friend, null, true), el('span', 'friend-name', friend.name))));
        });
      }
      if (person.self) {
        R.call('GET', 'friends/all').then(function (result) {
          var friends = result.ok ? result.data.friends || [] : [];
          show(friends, friends.length, '/users/friends');
        });
      } else show(person.friends, person.friendCount || person.friends.length);
      return section;
    }

    // The website's own badges, six across; See More shows the rest.
    function badgeRow(person) {
      var section = el('section', 'section');
      var head = add(el('div', 'container-header'), el('h2', null, T('Radon Badges')));
      var list = el('ul', 'section-content site-badges');
      person.badges.forEach(function (badge) {
        var link = a('/badges#' + badge.key);
        link.title = T.server(badge.text);
        list.appendChild(add(el('li'), add(link, R.badgePicture(badge.key), el('span', null, T.server(badge.name)))));
      });
      if (person.badges.length > 6) {
        list.classList.add('short');
        var more = button(T('See More'), 'btn-secondary btn-xs btn-more', function () { more.textContent = list.classList.toggle('short') ? T('See More') : T('See Less'); });
        head.appendChild(more);
      }
      return add(section, head, list);
    }

    function favoritesRow(section, person) {
      if (!(person.favorites || []).length) { section.remove(); return; }
      R.gamesWithVotes().then(function (result) {
        var games = person.favorites.map(function (id) { return (result.games || []).filter(function (game) { return game.placeId === id; })[0]; }).filter(Boolean);
        if (games.length) section.replaceWith(R.gameRow(T('Favorite Games'), games)); else section.remove();
      });
    }

    function groupsRow(section, person) {
      R.call('GET', 'groups/of/' + person.userId).then(function (result) {
        var groups = result.ok ? result.data.groups || [] : [];
        if (!groups.length) { section.remove(); return; }
        section.className = 'section';
        showcase(section, T('Groups'), groups.slice(0, 40), function (group) {
          return slide({
            link: R.groups.url(group), name: group.name, text: group.description, className: 'group', picture: R.groups.emblem(group, 'creation-picture'),
            stats: [[T('Members'), number(group.memberCount)], [T('Rank'), T.server(group.role)]],
          });
        }, function () {
          var cards = el('div', 'group-grid');
          groups.slice(0, 40).forEach(function (group) { cards.appendChild(R.groups.card(group, T.server(group.role))); });
          return cards;
        });
      });
    }

    // One game or group, half a page wide: its picture on a colour, name, words and two numbers.
    function slide(one) {
      var words = el('div', 'creation-words');
      var name = a(one.link, 'creation-name', one.name);
      name.title = one.name;
      var stats = el('dl', 'stat-row');
      one.stats.forEach(function (stat) { stats.appendChild(add(el('div'), el('dt', null, stat[0]), el('dd', null, stat[1]))); });
      add(words, name, el('p', 'about-text', one.text || ''), add(el('div', 'creation-foot'), stats, one.button));
      return add(el('div', 'section-content creation-slide'), add(a(one.link, 'creation-side' + (one.className ? ' ' + one.className : '')), one.picture), words);
    }

    // A heading with the two views at its right, and below it one slide at a time or all in a grid.
    function showcase(section, title, list, slideOf, gridOf, tool) {
      var grid = false;
      var at = 0;
      function render() {
        section.textContent = '';
        var tools = el('div', 'button-row');
        if (tool) tools.appendChild(tool());
        if (list.length > 1) {
          [['slides', T('Slides'), false], ['grid', T('Grid'), true]].forEach(function (kind) {
            var view = button('', 'btn-secondary btn-xs view-button', function () { grid = kind[2]; render(); });
            view.setAttribute('aria-label', kind[1]);
            view.setAttribute('aria-pressed', grid === kind[2] ? 'true' : 'false');
            view.appendChild(R.icon(kind[0]));
            tools.appendChild(view);
          });
        }
        section.appendChild(add(el('div', 'container-header'), el('h2', null, title), tools));
        if (grid) { section.appendChild(gridOf(section)); return; }
        var box = slideOf(list[at % list.length]);
        if (list.length > 1) {
          [['prev', T('Scroll left'), list.length - 1], ['next', T('Scroll right'), 1]].forEach(function (way) {
            var arrow = el('button', 'slide-arrow ' + way[0]);
            arrow.type = 'button';
            arrow.setAttribute('aria-label', way[1]);
            arrow.appendChild(R.icon(way[0]));
            arrow.addEventListener('click', function () { at = (at + way[2]) % list.length; render(); section.querySelector('.slide-arrow.' + way[0]).focus(); });
            box.appendChild(arrow);
          });
        }
        section.appendChild(box);
      }
      render();
    }

    // Their games, as big slides or a grid; on your own profile you choose which.
    function creations(panel, person) {
      var games = person.games || [];
      var section = panel.appendChild(el('section', 'section'));
      var choose = person.self ? function () { return button(T('Choose Games'), 'btn-secondary btn-xs', chooseGames); } : null;
      if (games.length) {
        showcase(section, T('Games'), games, function (game) {
          return slide({
            link: R.gameUrl(game), name: game.name, text: game.description, picture: R.gameThumb(game, 'creation-picture'),
            stats: [[T('Playing'), number(game.playing)], [T('Visits'), R.short(game.visits)]],
            button: button(T('Play'), 'btn-green', function () { R.play(game); }),
          });
        }, function () {
          R.loadVotes().then(function () { section.querySelectorAll('.vote-bar').forEach(R.paintBar); });
          return R.gameGrid(games);
        }, choose);
      } else {
        add(section, add(el('div', 'container-header'), el('h2', null, T('Games')), choose ? choose() : null),
          R.emptyState(person.self ? T('No games on your profile. Choose some of yours to show here.') : T('{0} shows no games.', person.name)));
      }

      function chooseGames() {
        R.call('GET', 'creator/games').then(function (result) {
          if (!result.ok) { R.feedback(result.data.error || T('Could not load your games.')); return; }
          var max = result.data.maxOnProfile || 10;
          var mine = result.data.games || [];
          var body = el('div', 'choose-games');
          var boxes = [];
          if (!mine.length) add(body, el('p', null, T('You have no games yet. Publish one from Studio first.')));
          mine.forEach(function (game) {
            var line = R.checkLine('', game.onProfile);
            line.classList.add('choose-game');
            if (game.access === 'private') { game.private = true; game.picture = '/api/creator/game-icon/' + game.placeId + '?v=' + encodeURIComponent(game.thumbnail || ''); }
            add(line, R.gameThumb(game, 'choose-picture'), add(el('span'), game.name, game.enabled && !game.private ? null : el('span', 'text-secondary', ' ' + T('(Private)'))));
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
          R.confirmBox({ title: T('Games on Your Profile'), body: body, yes: T('Save'), className: 'btn-primary' }).then(function (yes) {
            if (!yes || !mine.length) return;
            R.post('profile/games', { placeIds: boxes.filter(function (box) { return box.checked; }).map(function (box) { return box.value; }) }).then(function (saved) {
              if (!saved.ok) { R.feedback(saved.data.error || T('That did not work.')); return; }
              R.feedback(T('Saved.'), true);
              load();
            });
          });
        });
      }
    }

    load();
  }

  // ---- /badges: what each one is for ----
  function badgesPage() {
    var root = $('badges-root');
    R.call('GET', 'badges').then(function (result) {
      root.textContent = '';
      if (!result.ok) { root.appendChild(R.emptyState(result.data.error || T('Could not load the badges.'))); return; }
      var groups = {};
      result.data.badges.forEach(function (badge) {
        if (!groups[badge.group]) {
          groups[badge.group] = el('ul', 'section-content badge-list');
          root.appendChild(add(el('section', 'section'), el('h2', null, badge.group), groups[badge.group]));
        }
        var line = add(el('li'), R.badgePicture(badge.key), add(el('div'), el('h3', null, T('{0} Badge', badge.name)), el('p', null, badge.text)));
        line.id = badge.key;
        groups[badge.group].appendChild(line);
      });
      var wanted = document.getElementById(location.hash.slice(1));
      if (wanted) { wanted.scrollIntoView({ block: 'center' }); wanted.classList.add('wanted'); }
    });
  }

  R.people = { card: personCard, friendAction: friendAction };
  R.pages({ friends: friendsPage, profile: profilePage, badges: badgesPage });
})();
