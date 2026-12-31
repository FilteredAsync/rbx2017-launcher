// Chat, docked at the bottom right on wide screens once you are signed in: a
// tab that opens the list, and a window for each open chat beside it. Phones
// and narrow windows use the page at /chat (js/talk.js), which shares the
// picker and the message rows here.
//
// Every request passes through Cloudflare, so the windows share one poll: the
// list says which chats have something new, and only those are read. It asks
// every 4 s while people are talking, slower after that, and not at all while
// the tab is hidden.
(function () {
  'use strict';
  var R = window.Rbx;
  var $ = R.$, el = R.el, add = R.add, a = R.a, button = R.button, icon = R.icon;

  var WIDE = '(min-width: 900px)'; // site.css hides the dock below it
  var FAST = 4000, SLOW = 12000, IDLE = 60000;
  var TALKING = 2 * 60000; // how long after the last message the fast poll goes on
  var AWAY = 5 * 60000; // nobody touched the page for this long
  var RUN = 5 * 60000; // lines closer than this from one sender share a name and picture
  var WINDOW = 270; // a window's width with its gap (site.css)

  // ---- parts the chat page uses too ----
  function sameDay(one, two) { return new Date(one).toDateString() === new Date(two).toDateString(); }
  function clock(iso) { return new Date(iso).toLocaleTimeString(Lang.locale, { hour: 'numeric', minute: '2-digit' }); }
  function monthDay(iso) { return new Date(iso).toLocaleDateString(Lang.locale, { month: 'short', day: 'numeric' }); }
  function partner(convo) { return convo.members.filter(function (m) { return !m.self; })[0] || convo.members[0]; }
  function lastLine(convo) {
    if (!convo.last) return convo.type === 'group' ? T('No messages yet') : R.presenceWord(partner(convo));
    return (convo.last.mine ? T('You:') + ' ' : convo.type === 'group' ? convo.last.name + ': ' : '') + convo.last.text;
  }

  // The messages as rows: a line for each day, and names on groups' first ones.
  function messageRows(messages, group) {
    if (!messages.length) return [el('p', 'chat-none', T('Say hi!'))];
    var rows = [];
    messages.forEach(function (m, i) {
      var before = messages[i - 1];
      var newDay = !before || !sameDay(before.at, m.at);
      if (newDay) rows.push(el('p', 'chat-day', (sameDay(m.at, Date.now()) ? T('Today') : monthDay(m.at)) + ' | ' + clock(m.at)));
      var run = !newDay && before.from === m.from && new Date(m.at) - new Date(before.at) < RUN;
      var bubble = el('span', 'chat-msg-text', m.text);
      bubble.title = R.whenText(m.at, true);
      rows.push(add(el('div', 'chat-msg ' + (m.mine ? 'mine' : 'theirs') + (run ? ' run' : '')),
        m.mine ? null : run ? el('span', 'chat-msg-gap') : R.avatarPicture(m.from, m.name),
        add(el('div', 'chat-msg-words'), !run && !m.mine && group ? el('span', 'chat-msg-name', m.name) : null, bubble)));
    });
    return rows;
  }

  // Picks friends in a dialog. inIt: a group's members, when adding to one;
  // otherwise it is a new chat, and more than one friend makes it a group.
  // done(userIds, groupName) returns a promise of an error text, or nothing.
  function pickFriends(inIt, done) {
    var chosen = {};
    var grid = add(el('div', 'picker-grid'), R.loadingState());
    var name = R.input({ max: 50 });
    var nameField = add(el('div', 'hidden'), R.field(T('Group name'), name));
    var yes = button(inIt ? T('Add') : T('Chat'), 'btn-primary', function () {
      var ids = Object.keys(chosen).map(Number);
      if (!ids.length) { R.feedback(T('Pick a friend first.')); return; }
      yes.disabled = true;
      done(ids, name.value).then(function (error) {
        yes.disabled = false;
        if (error) R.feedback(error); else R.closeDialog();
      });
    });
    R.openDialog({ title: inIt ? T('Add Friends') : T('New Chat'), body: add(el('div', 'chat-picker form'), nameField, grid), buttons: [yes, button(T('Cancel'), 'btn-secondary', R.closeDialog)] });
    R.call('GET', 'friends/all').then(function (result) {
      grid.textContent = '';
      var list = (result.data.friends || []).filter(function (f) { return !(inIt || []).some(function (m) { return m.userId === f.userId; }); });
      if (!list.length) { grid.appendChild(el('p', 'chat-none', !result.ok ? result.data.error || T('Could not load friends.') : inIt ? T('All your friends are in it already.') : T('No friends yet.'))); return; }
      list.forEach(function (friend) {
        var chip = el('button', 'picker-friend');
        chip.type = 'button';
        chip.setAttribute('aria-pressed', 'false');
        chip.addEventListener('click', function () {
          if (chosen[friend.userId]) delete chosen[friend.userId]; else chosen[friend.userId] = true;
          chip.setAttribute('aria-pressed', chosen[friend.userId] ? 'true' : 'false');
          nameField.classList.toggle('hidden', Boolean(inIt) || Object.keys(chosen).length < 2);
        });
        grid.appendChild(add(chip, R.personPicture(friend), el('span', null, friend.name)));
      });
    });
  }
  // The chat for the friends picked: { id } or { error }.
  function chatWith(ids, title) {
    return R.call('POST', ids.length === 1 ? 'talk/chat/start' : 'talk/chat/group', ids.length === 1 ? { userId: ids[0] } : { userIds: ids, title: title }).then(function (r) {
      if (!r.ok) return { error: r.data.error || T('That did not work.') };
      if (r.data.rejected && r.data.rejected.length) R.feedback(T('Couldn’t add {0}.', r.data.rejected.join(', ')));
      return { id: r.data.conversation.id };
    });
  }
  function typingText(names) { return names && names.length ? (names.length === 1 ? T('{0} is typing…', names[0]) : T('{0} are typing…', names.join(', '))) : ''; }

  // ---- the dock ----
  function startDock(me) {
    if (!me || !me.account || me.moderation || ['chat', 'develop', 'not-approved'].indexOf(document.body.dataset.page) !== -1) return;
    var wide = window.matchMedia(WIDE);
    if (!wide.matches) { wide.addEventListener('change', function () { startDock(me); }, { once: true }); return; }
    var KEY = 'chatDock:' + me.account.userId;
    var windows = []; // the newest first: it sits beside the list
    var convos = [];
    var loaded = false;
    var listError = '';
    var maxText = 200;
    var listOpen = false;
    var restoring = false;
    var talkedAt = 0;
    var touchedAt = Date.now();
    var askedAt = Date.now(); // site.js has just asked for the counts
    var asking = false;
    var askAgain = false;
    var drawn = '';

    var root = el('div');
    root.id = 'chat-dock';
    var count = el('span', 'menu-count hidden');
    count.id = 'dock-count'; // site.js showCounts
    var tab = add(el('button', 'dock-title'), icon('chat'), el('span', null, T('Chat')), count);
    tab.type = 'button';
    tab.addEventListener('click', function () { showList(!listOpen, true); });
    var find = R.input({ max: 30, placeholder: T('Search friends'), autocomplete: 'off', label: T('Search friends') });
    find.addEventListener('input', drawList);
    var listBox = el('div', 'chat-list');
    var list = add(el('section', 'dock-panel dock-list closed'), add(el('header', 'dock-head'), tab, iconButton('pencil', T('New Chat'), newChat)), add(el('div', 'dock-find'), icon('search'), find), listBox);
    list.setAttribute('aria-label', T('Chat'));
    root.appendChild(list);
    document.body.appendChild(root);
    document.body.classList.add('has-dock');

    function iconButton(name, label, onClick) {
      var node = add(el('button', 'dock-button'), icon(name));
      node.type = 'button';
      node.title = label;
      node.setAttribute('aria-label', label);
      if (onClick) node.addEventListener('click', onClick);
      return node;
    }

    function showList(open, focus) {
      listOpen = open;
      list.classList.toggle('closed', !open);
      tab.setAttribute('aria-expanded', open ? 'true' : 'false');
      fit();
      if (!open) return;
      drawList();
      load();
      if (focus) find.focus();
    }

    // One request for everything: the list, and what changed in the windows.
    // A call while one is on its way asks once more after it: that answer may be from before a change.
    function load() {
      if (asking) { askAgain = true; return Promise.resolve(); }
      asking = true;
      askedAt = Date.now();
      return R.call('GET', 'talk/chat').then(function (result) {
        asking = false;
        listError = result.ok ? '' : result.data.error || T('Could not load chats.');
        if (result.ok) {
          loaded = true;
          convos = result.data.conversations || [];
          maxText = result.data.maxText || 200;
          windows.slice().forEach(function (win) {
            var now = convos.filter(function (c) { return c.id === win.id; })[0];
            if (!now) { if (win.convo) shut(win); return; }
            update(win, now);
          });
          if (result.data.counts) R.showCounts(result.data.counts);
        }
        drawList();
        if (askAgain) { askAgain = false; load(); }
      });
    }

    function drawList() {
      if (!listOpen) return;
      var q = find.value.trim().toLowerCase();
      function has(name) { return name.toLowerCase().indexOf(q) !== -1; }
      var shown = convos.filter(function (c) { return !q || has(c.title) || c.members.some(function (m) { return !m.self && has(m.name); }); });
      var facts = JSON.stringify([q, loaded, listError, shown.map(function (c) { return [c.id, c.title, c.unread, c.last, c.members.map(function (m) { return [m.presence, R.presenceWord(m)]; })]; }), windows.map(function (w) { return w.id; })]);
      if (facts === drawn) return;
      drawn = facts;
      listBox.textContent = '';
      shown.forEach(function (c) {
        var row = chatRow(partner(c), c.title, lastLine(c), function () { open(c.id, true); });
        if (c.unread) row.classList.add('unread');
        if (windows.some(function (w) { return w.id === c.id; })) row.setAttribute('aria-current', 'true');
        row.appendChild(add(el('span', 'chat-item-side'), c.last ? el('time', null, sameDay(c.last.at, Date.now()) ? clock(c.last.at) : monthDay(c.last.at)) : null, c.unread ? el('span', 'menu-count', c.unread) : null));
        listBox.appendChild(row);
      });
      if (!listBox.firstChild) listBox.appendChild(el('p', 'chat-none', listError || (!loaded ? T('Loading…') : q ? T('Nobody by that name.') : T('Add friends to chat with them.'))));
    }
    function chatRow(person, title, line, onClick) {
      var row = add(el('button', 'chat-item'), R.personPicture(person), add(el('span', 'chat-item-words'), el('b', null, title), el('span', null, line)));
      row.type = 'button';
      row.addEventListener('click', onClick);
      return row;
    }

    // ---- a chat's window ----
    function open(id, focus, closed) {
      var there = windows.filter(function (w) { return w.id === id; })[0];
      if (there) {
        if (there.closed) fold(there, false);
        if (focus && there.input) there.input.focus();
        return;
      }
      var win = { id: id, convo: null, shown: null, lastSeq: 0, oldest: 0, hasOlder: false, closed: Boolean(closed), input: null };
      win.head = el('header', 'dock-head');
      win.box = add(el('div', 'chat-messages'), R.loadingState());
      win.typing = el('div', 'chat-typing');
      win.foot = el('div', 'dock-foot');
      win.node = add(el('section', 'dock-panel dock-window' + (closed ? ' closed' : '')), win.head, win.box, win.typing, win.foot);
      windows.unshift(win);
      root.insertBefore(win.node, list);
      fit();
      win.convo = convos.filter(function (c) { return c.id === id; })[0] || null;
      drawHead(win);
      if (!closed) read(win, focus);
    }

    // The window's chat, from the start.
    function read(win, focus) {
      win.reading = true;
      R.call('GET', 'talk/chat/' + win.id).then(function (result) {
        win.reading = false;
        if (windows.indexOf(win) < 0) return;
        if (!result.ok) { shut(win); if (focus) R.feedback(result.data.error || T('Could not open it.')); return; }
        win.shown = result.data.messages || [];
        win.lastSeq = win.shown.length ? win.shown[win.shown.length - 1].seq : 0;
        win.oldest = win.shown.length ? win.shown[0].seq : 0;
        win.hasOlder = win.shown.length >= 50;
        win.convo = result.data.conversation;
        drawHead(win);
        drawFoot(win);
        drawMessages(win, true);
        win.typing.textContent = typingText(result.data.typing);
        markRead(win);
        drawList();
        if (focus && win.input) win.input.focus();
      });
    }

    // What the list says about an open window's chat.
    function update(win, now) {
      var could = win.convo && win.convo.canSend;
      win.convo = now;
      drawHead(win);
      if (win.closed || !win.shown || win.reading) return;
      if (could !== now.canSend) drawFoot(win);
      win.typing.textContent = typingText(now.typing);
      if (now.last && now.last.seq > win.lastSeq) more(win);
      else markRead(win);
    }
    function more(win) {
      win.reading = true;
      R.call('GET', 'talk/chat/' + win.id + '?after=' + win.lastSeq).then(function (result) {
        win.reading = false;
        if (!result.ok || windows.indexOf(win) < 0) return;
        var fresh = (result.data.messages || []).filter(function (m) { return m.seq > win.lastSeq; });
        if (fresh.length) {
          talkedAt = Date.now();
          win.shown = win.shown.concat(fresh);
          win.lastSeq = fresh[fresh.length - 1].seq;
          drawMessages(win, false);
        }
        markRead(win);
      });
    }
    function older(win) {
      R.call('GET', 'talk/chat/' + win.id + '?before=' + win.oldest).then(function (result) {
        if (windows.indexOf(win) < 0) return;
        if (!result.ok) { R.feedback(result.data.error || T('That did not work.')); return; }
        var before = result.data.messages || [];
        win.hasOlder = before.length >= 50;
        if (before.length) { win.shown = before.concat(win.shown); win.oldest = before[0].seq; }
        var below = win.box.scrollHeight - win.box.scrollTop;
        drawMessages(win, false);
        win.box.scrollTop = win.box.scrollHeight - below;
      });
    }
    function markRead(win) {
      if (!win.convo || !win.convo.unread || win.closed || document.hidden) return;
      win.convo.unread = 0;
      R.call('POST', 'talk/chat/' + win.id + '/read', {}).then(load);
    }

    function shut(win) {
      var at = windows.indexOf(win);
      if (at < 0) return;
      windows.splice(at, 1);
      win.node.remove();
      remember();
      drawList();
    }
    // Down to its title at the bottom edge, and back up.
    function fold(win, closed) {
      win.closed = closed;
      win.node.classList.toggle('closed', closed);
      remember();
      drawHead(win);
      if (closed) return;
      read(win, true);
    }
    // As many windows as fit beside the list; the ones opened first close.
    function fit() {
      if (!wide.matches) return;
      var most = Math.max(1, Math.floor((window.innerWidth - list.offsetWidth - 48) / WINDOW));
      while (windows.length > most) windows.pop().node.remove();
      remember();
    }
    window.addEventListener('resize', fit);

    function drawHead(win) {
      var c = win.convo;
      if (!c) { win.head.textContent = ''; add(win.head, el('span', 'dock-title', '…')); return; }
      var facts = JSON.stringify([win.closed, c.title, win.closed && c.unread, c.isOwner, c.members.map(function (m) { return [m.userId, m.name, m.presence]; })]);
      if (win.facts === facts) return;
      win.facts = facts;
      var group = c.type === 'group';
      var other = partner(c);
      var state = group ? R.plural(c.members.length, 'person', 'people') : (other.presence || 'offline') === 'offline' ? '' : R.presenceWord(other);
      var title = add(el('button', 'dock-title'), R.personPicture(other), add(el('span', 'dock-words'), el('b', null, c.title), state ? el('span', null, state) : null), win.closed && c.unread ? el('span', 'menu-count', c.unread) : null);
      title.type = 'button';
      title.title = win.closed ? T('Open') : T('Minimize');
      title.setAttribute('aria-expanded', win.closed ? 'false' : 'true');
      title.addEventListener('click', function () { fold(win, !win.closed); });
      win.head.textContent = '';
      win.head.classList.toggle('new', Boolean(win.closed && c.unread));
      win.head.appendChild(title);
      if (!win.closed) {
        var gear = iconButton('cog', T('Options'));
        win.head.appendChild(add(el('div', 'more-menu'), gear, R.popover(gear, function (box) {
          c.members.filter(function (m) { return !m.self; }).forEach(function (m) { box.appendChild(a(R.profileUrl(m.userId), null, group ? m.name : T('View Profile'))); });
          if (!group) {
            var complain = el('button', null, T('Report Abuse'));
            complain.type = 'button';
            complain.addEventListener('click', function () { R.report({ about: 'chat', id: win.id }, c.title); });
            box.appendChild(complain);
            return;
          }
          [[T('Add Friends'), function () { pickFriends(win.convo.members, function (ids) { return change(win, 'add', { userIds: ids }); }); }, 'menu-line'], [T('Rename'), function () { rename(win); }]]
            .concat(c.isOwner ? c.members.filter(function (m) { return !m.self; }).map(function (m) { return [T('Remove {0}', m.name), function () { removeMember(win, m); }]; }) : [])
            .concat([[T('Leave'), function () { leave(win); }]]).forEach(function (entry) {
              var node = el('button', entry[2] || null, entry[0]);
              node.type = 'button';
              node.addEventListener('click', entry[1]);
              box.appendChild(node);
            });
        }, 'menu-list')));
      }
      win.head.appendChild(iconButton('close', T('Close'), function () { shut(win); }));
    }

    // The box to type in, or why there is none; what is being typed stays.
    function drawFoot(win) {
      if (!win.convo.canSend) {
        win.input = null;
        win.foot.textContent = '';
        win.foot.appendChild(el('p', 'chat-closed', win.convo.reason || ''));
        return;
      }
      if (win.input) return;
      var input = R.input({ max: maxText, placeholder: T('Send a message'), autocomplete: 'off', label: T('Message {0}', win.convo.title) });
      var form = add(el('form', 'chat-form'), input);
      var typed = 0;
      var sending = false;
      input.addEventListener('input', function () {
        talkedAt = Date.now();
        if (!input.value.trim() || Date.now() - typed < 4000) return;
        typed = Date.now();
        R.call('POST', 'talk/chat/' + win.id + '/typing', { on: true });
      });
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        var text = input.value.trim();
        if (!text || sending) return;
        sending = true;
        R.call('POST', 'talk/chat/' + win.id + '/send', { text: text }).then(function (r) {
          sending = false;
          if (!r.ok) { R.feedback(r.data.error || T('Not sent.')); return; }
          if (input.value.trim() === text) input.value = '';
          typed = 0;
          talkedAt = Date.now();
          // Something they said a moment before may still be missing: more() reads both.
          if (r.data.message && r.data.message.seq > win.lastSeq) more(win);
          load();
        });
      });
      win.input = input;
      win.foot.textContent = '';
      win.foot.appendChild(form);
    }

    function drawMessages(win, stick) {
      var box = win.box;
      var near = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
      box.textContent = '';
      if (win.hasOlder) box.appendChild(button(T('Older messages'), 'btn-secondary btn-xs chat-older', function () { older(win); }));
      messageRows(win.shown, win.convo.type === 'group').forEach(function (row) { box.appendChild(row); });
      if (stick || near) box.scrollTop = box.scrollHeight;
    }

    // ---- groups, and new chats ----
    function change(win, verb, body) {
      return R.call('POST', 'talk/chat/' + win.id + '/' + verb, body).then(function (r) {
        if (!r.ok) return r.data.error || T('That did not work.');
        if (r.data.rejected && r.data.rejected.length) R.feedback(T('Couldn’t add {0}.', r.data.rejected.join(', ')));
        load();
        return '';
      });
    }
    function tell(error) { if (error) R.feedback(error); return !error; }
    function rename(win) {
      R.promptBox({ title: T('Rename Group'), label: T('Name'), value: win.convo.customTitle || '', max: 50, yes: T('Save') }).then(function (name) {
        if (name !== null) change(win, 'rename', { title: name }).then(tell);
      });
    }
    function removeMember(win, member) {
      R.confirmBox({ title: T('Remove from Group'), text: T('Remove {0} from this group?', member.name), yes: T('Remove'), className: 'btn-primary' }).then(function (yes) {
        if (yes) change(win, 'remove', { userId: member.userId }).then(tell);
      });
    }
    function leave(win) {
      R.confirmBox({ title: T('Leave Group'), text: T('Leave “{0}”?', win.convo.title), yes: T('Leave'), className: 'btn-primary' }).then(function (yes) {
        if (yes) change(win, 'leave', {}).then(function (error) { if (tell(error)) shut(win); });
      });
    }
    function opened(result) {
      if (result.error) return result.error;
      find.value = '';
      talkedAt = Date.now();
      load();
      open(result.id, true);
      return '';
    }
    function newChat() { pickFriends(null, function (ids, title) { return chatWith(ids, title).then(opened); }); }
    function startWith(userId) { chatWith([Number(userId)]).then(opened).then(tell); }

    // ---- whose windows were open, and keeping them current ----
    function remember() {
      if (restoring) return;
      try { localStorage.setItem(KEY, JSON.stringify({ open: listOpen, windows: windows.map(function (w) { return [w.id, w.closed]; }) })); } catch (error) { /* private browsing */ }
    }
    var saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (error) { saved = {}; }
    restoring = true;
    var before = (Array.isArray(saved.windows) ? saved.windows : []).slice().reverse().filter(function (pair) { return Number(pair[0]) > 0; });
    before.forEach(function (pair) { open(Number(pair[0]), false, pair[1]); });
    showList(Boolean(saved.open), false);
    if (before.length && !saved.open) load();
    restoring = false;

    // A friend more or less (js/people.js, js/site.js): shown at once.
    document.addEventListener('friends-changed', function () { if (listOpen || windows.length) load(); });

    // Links to the chat page open here instead.
    document.addEventListener('click', function (event) {
      var link = event.target.closest('a[href^="/chat"]');
      if (!link || event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || !wide.matches) return;
      var url = new URL(link.href);
      if (url.pathname !== '/chat') return;
      event.preventDefault();
      if (url.searchParams.get('with')) startWith(url.searchParams.get('with'));
      else if (Number(url.searchParams.get('c')) > 0) open(Number(url.searchParams.get('c')), true);
      else showList(true, true);
    });

    ['pointermove', 'pointerdown', 'keydown', 'scroll'].forEach(function (name) { window.addEventListener(name, function () { touchedAt = Date.now(); }, { passive: true }); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { touchedAt = Date.now(); askedAt = 0; } });
    setInterval(function () {
      if (document.hidden || !wide.matches) return;
      var now = Date.now();
      var using = listOpen || windows.some(function (w) { return !w.closed; });
      var every = !using || now - touchedAt > AWAY ? IDLE : now - talkedAt < TALKING ? FAST : SLOW;
      if (now - askedAt < every) return;
      if (using || windows.length) load();
      else { askedAt = now; R.refreshCounts(); }
    }, 1000);
  }

  R.chat = { messageRows: messageRows, pickFriends: pickFriends, chatWith: chatWith, partner: partner, lastLine: lastLine, typingText: typingText };
  R.loadMe().then(startDock);
})();
