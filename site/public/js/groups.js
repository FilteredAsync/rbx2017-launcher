// Groups: the list, making one, and a group's page. Rbx.groups has the card
// profiles use.
(function () {
  'use strict';
  var R = window.Rbx;
  var $ = R.$, el = R.el, add = R.add, a = R.a, button = R.button, plural = R.plural;

  function groupUrl(group) { return '/groups/' + group.id + '/' + R.slug(group.name); }

  function emblem(group, className) {
    var box = el('span', 'group-emblem' + (className ? ' ' + className : ''));
    box.appendChild(el('span', 'avatar-letter', String(group.name || '?').charAt(0).toUpperCase()));
    if (group.emblem) {
      var version = /[?&]v=([0-9a-z]+)/.exec(group.emblem);
      var img = el('img');
      img.alt = '';
      img.decoding = 'async';
      img.addEventListener('load', function () { box.classList.add('has-picture'); });
      img.addEventListener('error', function () { img.remove(); });
      img.src = '/api/group-emblem/' + group.id + (version ? '?v=' + version[1] : '');
      box.appendChild(img);
    }
    return box;
  }

  function groupCard(group, line) {
    var card = a(groupUrl(group), 'group-card');
    var name = el('span', 'group-card-name', group.name);
    name.title = group.name;
    return add(card, emblem(group), name, el('span', 'group-card-line', line || plural(group.memberCount, 'member', 'members')));
  }

  function fillGroups(grid, list, empty, lineFor) {
    grid.textContent = '';
    if (!list.length) { grid.appendChild(R.emptyState(empty)); return; }
    list.forEach(function (group) { grid.appendChild(groupCard(group, lineFor ? lineFor(group) : null)); });
  }

  function groupsPage() {
    var cost = 100;
    R.call('GET', 'groups').then(function (result) {
      if (!result.ok) { $('groups-popular-grid').appendChild(R.emptyState(result.data.error || 'Could not load groups.')); return; }
      cost = result.data.cost || cost;
      fillGroups($('groups-popular-grid'), result.data.groups.slice(0, 24), 'No groups yet.');
    });
    R.loadMe().then(function (me) {
      if (!me || !me.account) { $('groups-mine').classList.add('hidden'); return; }
      var create = $('groups-create');
      create.classList.remove('hidden');
      create.addEventListener('click', showCreate);
      if (location.hash === '#create') showCreate();
      R.call('GET', 'groups/mine').then(function (result) {
        if (!result.ok) return;
        $('groups-mine-title').textContent = 'My Groups (' + result.data.groups.length + ')';
        fillGroups($('groups-mine-grid'), result.data.groups, 'You are not in any groups yet.', function (group) { return group.mine.role; });
      });
    });
    $('groups-form').addEventListener('submit', function (event) {
      event.preventDefault();
      var q = $('groups-q').value.trim();
      var section = $('groups-results');
      section.classList.toggle('hidden', !q);
      $('groups-popular').classList.toggle('hidden', Boolean(q));
      R.loadMe().then(function (me) { $('groups-mine').classList.toggle('hidden', Boolean(q) || !me || !me.account); });
      if (!q) return;
      var grid = $('groups-results-grid');
      grid.textContent = '';
      grid.appendChild(R.loadingState());
      R.call('GET', 'groups?search=' + encodeURIComponent(q.replace(/[^0-9A-Za-z_ '.&!-]/g, '').slice(0, 50))).then(function (result) {
        fillGroups(grid, result.ok ? result.data.groups : [], result.ok ? 'No groups found.' : (result.data.error || 'Could not search.'));
      });
    });
    var asked = new URLSearchParams(location.search).get('q');
    if (asked) { $('groups-q').value = asked.slice(0, 50); $('groups-form').requestSubmit(); }

    function showCreate() {
      var form = el('form', 'form');
      form.noValidate = true;
      var name = R.input({ max: 50 });
      var description = R.input({ rows: 5, max: 1000 });
      var open = R.checkLine('Anyone can join', true);
      add(form, R.field('Name', name), R.field('Description', description), open);
      var error = el('p', 'form-error hidden');
      form.appendChild(error);
      function send(event) {
        if (event) event.preventDefault();
        go.disabled = true;
        R.call('POST', 'groups', { name: name.value, description: description.value, public: open.box.checked }).then(function (result) {
          go.disabled = false;
          if (!result.ok) { error.textContent = result.data.error || 'That did not work.'; error.classList.remove('hidden'); return; }
          R.storeMe(null);
          location.href = groupUrl(result.data.group);
        });
      }
      var go = button('Create for R$ ' + cost, 'btn-green', send);
      form.addEventListener('submit', send);
      R.openDialog({ title: 'Create Group', body: form, buttons: [go, button('Cancel', 'btn-secondary', R.closeDialog)] });
    }
  }

  function groupPage() {
    var match = /^\/groups\/(\d{1,15})/.exec(location.pathname);
    var root = $('group-root');
    if (!match) { location.href = '/groups'; return; }
    var groupId = match[1];
    var section = location.hash.slice(1);
    var roleFilter = 0;
    var me = null;

    function act(route, body, done) {
      return R.call('POST', 'groups/' + groupId + '/' + route, body || {}).then(function (result) {
        if (!result.ok) { R.feedback(result.data.error || 'That did not work.'); return null; }
        if (done) R.feedback(typeof done === 'function' ? done(result.data) : done, true);
        if (result.data.group) render(result.data.group);
        else location.href = '/groups';
        return result.data;
      });
    }
    function sure(title, text, yes, then) {
      R.confirmBox({ title: title, text: text, yes: yes, className: 'btn-primary' }).then(function (ok) { if (ok) then(); });
    }

    root.appendChild(R.loadingState());
    Promise.all([R.call('GET', 'groups/' + groupId), R.loadMe()]).then(function (both) {
      me = both[1] && both[1].account ? both[1] : null;
      root.textContent = '';
      if (!both[0].ok) { root.appendChild(R.emptyState(both[0].data.error || 'Could not load this group.')); return; }
      render(both[0].data.group);
    });

    function render(group) {
      document.title = group.name + ' - Radon';
      root.textContent = '';
      var card = el('section', 'section-content group-head');
      var words = el('div', 'group-words');
      add(words, el('h1', null, group.name));
      var by = add(el('p', 'group-by'), 'By ', group.owner.userId ? a(R.profileUrl(group.owner.userId), null, group.owner.name) : group.owner.name);
      words.appendChild(by);
      var stats = el('ul', 'profile-stats');
      add(stats, add(el('li'), el('span', 'stat-label', 'Members'), el('span', 'stat-count', R.short(group.memberCount))));
      if (group.mine) add(stats, add(el('li'), el('span', 'stat-label', 'Rank'), el('span', 'stat-count', group.mine.role)));
      words.appendChild(stats);
      var actions = el('div', 'profile-actions');
      if (!me) add(actions, a(R.loginUrl(), 'btn btn-green', group.public ? 'Join Group' : 'Ask to Join'));
      else if (group.mine) {
        if (!(group.canOwn && group.owner.userId)) {
          add(actions, button('Leave Group', 'btn-secondary', function () {
            sure('Leave Group', 'Leave ' + group.name + '?', 'Leave', function () { act('leave', {}, 'You left ' + group.name + '.'); });
          }));
        }
      } else if (group.requested) add(actions, button('Cancel Request', 'btn-secondary', function () { act('leave', {}, 'Request taken back.'); }));
      else {
        add(actions, button(group.public ? 'Join Group' : 'Ask to Join', 'btn-green', function () {
          act('join', {}, function (d) { return d.requested ? 'Asked to join.' : 'You joined ' + group.name + '.'; });
        }));
      }
      add(card, emblem(group, 'big'), words, actions);
      if (group.shout) {
        add(card, add(el('div', 'group-shout'), R.avatarPicture(group.shout.by.userId, group.shout.by.name),
          add(el('div'), el('p', null, group.shout.text), add(el('span', 'text-secondary'), group.shout.by.name + ', ' + R.whenText(group.shout.at, true))),
          me && group.shout.by.userId !== me.account.userId ? R.reportLink({ about: 'shout', id: String(group.id) }, 'this shout') : null));
      }
      root.appendChild(card);

      var entries = [['about', 'About'], ['members', 'Members'], ['wall', 'Wall']];
      if (group.canManage || group.isAdmin) entries.push(['manage', 'Manage', group.requestCount]);
      var drawn = {};
      var tabs = R.pageTabs(entries, function (key, panel) {
        section = key;
        if (drawn[key]) return;
        drawn[key] = true;
        ({ about: about, members: members, wall: wall, manage: manage })[key](panel, group);
      });
      root.appendChild(tabs.bar);
      entries.forEach(function (entry) { root.appendChild(tabs.panels[entry[0]]); });
      tabs.select(section, false);
    }

    function about(panel, group) {
      var box = add(el('section', 'section'), el('h2', null, 'Description'));
      add(box, add(el('div', 'section-content'), el('p', 'about-text' + (group.description ? '' : ' text-secondary'), group.description || 'No description.'),
        group.imported ? null : el('p', 'text-secondary', 'Made ' + R.dayText(group.created)),
        me && group.owner.userId !== me.account.userId ? add(el('div', 'report-line'), R.reportLink({ about: 'group', id: String(group.id) }, group.name)) : null));
      panel.appendChild(box);
      if (group.games && group.games.length) {
        var games = add(el('section', 'section'), el('h2', null, 'Games'));
        var grid = games.appendChild(el('div', 'game-grid'));
        R.loadGames().then(function (result) {
          group.games.forEach(function (game) {
            var full = (result.games || []).filter(function (g) { return String(g.placeId) === String(game.placeId); })[0];
            grid.appendChild(full ? R.gameCard(full) : a(R.gameUrl(game), 'btn btn-secondary btn-sm', game.name));
          });
          R.loadVotes().then(function () { grid.querySelectorAll('.vote-bar').forEach(R.paintBar); });
        });
        panel.appendChild(games);
      }
    }

    function members(panel, group) {
      var filter = el('select', 'select-input');
      filter.setAttribute('aria-label', 'Rank');
      var all = el('option', null, 'All members (' + group.memberCount + ')');
      all.value = '0';
      filter.appendChild(all);
      group.roles.slice().reverse().forEach(function (role) {
        var option = el('option', null, role.name + ' (' + role.count + ')');
        option.value = String(role.id);
        option.selected = role.id === roleFilter;
        filter.appendChild(option);
      });
      var grid = el('div', 'person-grid');
      filter.addEventListener('change', function () { roleFilter = Number(filter.value) || 0; load(); });
      add(panel, add(el('div', 'container-header'), el('h2', null, 'Members'), add(el('div', 'member-filter'), filter)), grid);
      function load() {
        grid.textContent = '';
        grid.appendChild(R.loadingState());
        R.call('GET', 'groups/' + groupId + '/members?role=' + roleFilter).then(function (result) {
          grid.textContent = '';
          if (!result.ok || !result.data.members.length) { grid.appendChild(R.emptyState(result.ok ? 'Nobody here.' : (result.data.error || 'Could not load members.'))); return; }
          var myRank = group.canOwn ? 256 : group.mine ? group.mine.rank : 0;
          result.data.members.forEach(function (member) { grid.appendChild(memberCard(group, member, myRank)); });
        });
      }
      load();
    }

    function memberCard(group, member, myRank) {
      var buttons = [];
      if (group.canManage && me && member.userId !== me.account.userId && member.rank < myRank && member.userId !== group.owner.userId) {
        var pick = el('select', 'select-input rank-pick');
        pick.setAttribute('aria-label', member.name + '’s rank');
        group.roles.forEach(function (role) {
          if (role.rank >= Math.min(myRank, 255)) return;
          var option = el('option', null, role.name);
          option.value = String(role.id);
          option.selected = role.id === member.roleId;
          pick.appendChild(option);
        });
        pick.addEventListener('change', function () {
          act('members/' + member.userId + '/rank', { roleId: Number(pick.value) }, member.name + ' is now ' + pick.options[pick.selectedIndex].textContent + '.');
        });
        buttons = [pick, button('Remove', 'btn-secondary btn-sm', function () {
          sure('Remove Member', 'Remove ' + member.name + ' from ' + group.name + '?', 'Remove', function () { act('members/' + member.userId + '/kick', {}, 'Removed ' + member.name + '.'); });
        })];
      }
      return R.people.card(member, buttons, member.role);
    }

    function wall(panel, group) {
      var list = el('ul', 'stack-list');
      if (group.mine) {
        var form = el('form', 'section-content form wall-form');
        var text = R.input({ rows: 3, max: 500, placeholder: 'Say something', label: 'Say something' });
        var go = el('button', 'btn btn-secondary btn-sm', 'Post');
        go.type = 'submit';
        form.addEventListener('submit', function (event) {
          event.preventDefault();
          if (!text.value.trim()) return;
          go.disabled = true;
          act('wall', { text: text.value }).then(function () { go.disabled = false; });
        });
        add(form, text, add(el('div', 'form-buttons'), go));
        panel.appendChild(form);
      }
      panel.appendChild(list);
      list.appendChild(R.loadingState());
      R.call('GET', 'groups/' + groupId + '/wall').then(function (result) {
        list.textContent = '';
        if (!result.ok || !result.data.posts.length) { panel.appendChild(R.emptyState(result.ok ? 'No posts yet.' : (result.data.error || 'Could not load the wall.'))); return; }
        result.data.posts.forEach(function (post) {
          var words = add(el('div', 'post-words'), a(R.profileUrl(post.from.userId), 'text-link', post.from.name), el('p', 'about-text', post.text), el('span', 'text-secondary', R.whenText(post.at, true)));
          var more = [
            post.canDelete ? ['Delete', function () { act('wall/' + post.id + '/delete', {}, 'Post deleted.'); }] : null,
            me && post.from.userId !== me.account.userId ? ['Report Abuse', function () { R.report({ about: 'post', id: String(group.id), postId: post.id }, post.from.name + '’s post'); }] : null,
          ].filter(Boolean);
          list.appendChild(add(el('li', 'wall-post'), R.avatarPicture(post.from.userId, post.from.name), words, more.length ? R.moreMenu(more, 'More') : null));
        });
      });
    }

    function manage(panel, group) {
      function part(title) {
        var box = el('div', 'section-content form');
        panel.appendChild(add(el('section', 'section'), el('h2', null, title), box));
        return box;
      }
      if (group.canManage) {
        var shoutBox = part('Shout');
        var shout = R.input({ max: 255, value: group.shout ? group.shout.text : '', label: 'Shout' });
        var shoutForm = add(el('form', 'input-group'), shout, el('button', 'btn btn-secondary', 'Group Shout'));
        shoutForm.addEventListener('submit', function (event) { event.preventDefault(); act('shout', { text: shout.value }, 'Shout updated.'); });
        shoutBox.appendChild(shoutForm);
        if (!group.public || group.requestCount) {
          var requests = panel.appendChild(add(el('section', 'section'), el('h2', null, 'Requests'))).appendChild(el('div', 'person-grid halves'));
          R.call('GET', 'groups/' + groupId + '/requests').then(function (result) {
            if (!result.ok || !result.data.requests.length) { requests.appendChild(R.emptyState(result.ok ? 'Nobody is waiting.' : (result.data.error || 'Could not load requests.'))); return; }
            result.data.requests.forEach(function (request) {
              requests.appendChild(R.people.card(request, [
                button('Decline', 'btn-secondary btn-sm', function () { act('requests/' + request.userId + '/decline', {}, 'Declined.'); }),
                button('Accept', 'btn-primary btn-sm', function () { act('requests/' + request.userId + '/accept', {}, request.name + ' joined.'); }),
              ]));
            });
          });
        }
      }
      if (group.canOwn) {
        var settings = part('Settings');
        var description = R.input({ rows: 5, max: 1000, value: group.description || '' });
        var open = R.checkLine('Anyone can join', group.public);
        add(settings, R.field('Description', description), open, add(el('div', 'form-buttons'), button('Save', 'btn-secondary btn-sm', function () {
          act('settings', { description: description.value, public: open.box.checked }, 'Saved.');
        })));

        var picture = part('Picture');
        var file = el('input', 'hidden');
        file.type = 'file';
        file.accept = 'image/png,image/jpeg';
        file.addEventListener('change', function () { upload(file.files && file.files[0]); });
        add(picture, add(el('div', 'button-row'), emblem(group), file, button('Upload Picture', 'btn-secondary btn-sm', function () { file.click(); }),
          group.emblem ? button('Remove Picture', 'btn-secondary btn-sm', function () { act('emblem/remove', {}, 'Picture removed.'); }) : null));

        ranks(part('Ranks'), group);

        if (group.owner.userId) {
          var give = part('Owner');
          var who = R.input({ max: 20, placeholder: 'Member name', label: 'Member name' });
          add(give, add(el('div', 'input-group'), who, button('Give Group Away', 'btn-secondary', function () { giveAway(group, who.value.trim()); })));
        }
      }
      if (group.isAdmin && !group.canOwn && group.emblem) {
        add(part('Server Admin'), button('Remove Picture', 'btn-secondary btn-sm', function () { act('emblem/remove', {}, 'Picture removed.'); }));
      }
      if (group.isAdmin || (group.canOwn && group.owner.userId && group.memberCount === 1)) {
        panel.appendChild(button('Delete Group', 'btn-secondary btn-sm danger', function () {
          sure('Delete Group', 'Delete ' + group.name + ' for good? Its members, wall and ranks go with it.', 'Delete', function () { act('delete', {}, 'Group deleted.'); });
        }));
      }
    }

    function upload(chosen) {
      if (!chosen) return;
      if (chosen.size > 1024 * 1024) { R.feedback('Pictures can be up to 1 MB.'); return; }
      fetch('/api/groups/' + groupId + '/emblem', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': chosen.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', Accept: 'application/json' }, body: chosen })
        .then(function (response) { return response.json().catch(function () { return {}; }).then(function (data) { return { ok: response.ok, data: data }; }); })
        .then(function (result) {
          if (!result.ok) { R.feedback(result.data.error || 'That did not work.'); return; }
          R.feedback('Picture changed.', true);
          render(result.data.group);
        }, function () { R.feedback("Couldn't reach the site."); });
    }

    function ranks(box, group) {
      var rows = [];
      var list = box.appendChild(el('div', 'rank-list'));
      function addRow(role) {
        var name = R.input({ max: 50, placeholder: 'Rank name', label: 'Rank name', value: role.name || '' });
        var level = R.input({ type: 'number', placeholder: '1-254', label: 'Rank number', value: role.rank || '' });
        level.min = '1';
        level.max = '254';
        var entry = { id: role.id || 0, name: name, level: level };
        rows.push(entry);
        var row = add(el('div', 'rank-row'), name, level);
        row.appendChild(button('Remove', 'btn-secondary btn-sm', function () { rows.splice(rows.indexOf(entry), 1); row.remove(); }));
        list.appendChild(row);
      }
      group.roles.forEach(function (role) { if (role.rank < 255) addRow(role); });
      add(box, add(el('div', 'form-buttons'), button('Add Rank', 'btn-secondary btn-sm', function () { addRow({}); }), button('Save', 'btn-secondary btn-sm', function () {
        act('roles', { roles: rows.map(function (r) { return { id: r.id, name: r.name.value, rank: Number(r.level.value) }; }) }, 'Ranks saved.');
      })));
    }

    function giveAway(group, typed) {
      if (!typed) return;
      R.call('GET', 'groups/' + groupId + '/members').then(function (result) {
        var member = result.ok ? result.data.members.filter(function (m) { return m.name.toLowerCase() === typed.toLowerCase(); })[0] : null;
        if (!member) { R.feedback(typed + ' is not in the group, or not on the first page of members.'); return; }
        sure('Give Group Away', 'Give ' + group.name + ' to ' + member.name + '? You can’t undo this yourself.', 'Give Away', function () {
          act('transfer', { userId: member.userId }, member.name + ' owns ' + group.name + ' now.');
        });
      });
    }
  }

  R.groups = { card: groupCard, url: groupUrl, emblem: emblem };
  R.pages({ groups: groupsPage, group: groupPage });
})();
