// Messages and chat.
(function () {
  'use strict';
  var R = window.Rbx;
  var $ = R.$, el = R.el, add = R.add, a = R.a, button = R.button;

  // ---- messages: Inbox | Sent | News | Archive, a list, one message, writing one ----
  function messagesPage() {
    var root = $('messages-main');
    var nav = $('message-folders');
    var params = new URLSearchParams(location.search);
    var FOLDERS = [['inbox', 'Inbox'], ['sent', 'Sent'], ['news', 'News'], ['archive', 'Archive']];
    var folder = FOLDERS.some(function (f) { return f[0] === params.get('folder'); }) ? params.get('folder') : 'inbox';
    var page = 1;
    R.signedInOnly(root).then(function (me) {
      if (!me) return;

      function folders() {
        nav.textContent = '';
        FOLDERS.forEach(function (pair) {
          var link = a('/my/messages?folder=' + pair[0], 'rbx-tab', pair[1]);
          if (pair[0] === folder) link.setAttribute('aria-current', 'page');
          link.addEventListener('click', function (event) {
            event.preventDefault();
            folder = pair[0];
            page = 1;
            history.replaceState(null, '', '/my/messages?folder=' + folder);
            list();
          });
          nav.appendChild(link);
        });
      }

      function news() {
        R.getJson('announcements').then(function (result) {
          root.textContent = '';
          var items = result.ok && result.data ? result.data.announcements || [] : [];
          if (!items.length) { root.appendChild(R.emptyState('No news.')); return; }
          var box = root.appendChild(el('div', 'section-content'));
          items.forEach(function (item) {
            box.appendChild(add(el('article', 'news-item'), el('h3', null, item.title || item.text), item.title ? el('p', null, item.text) : null, el('time', 'text-secondary', R.dayText(item.at))));
          });
        });
      }

      function list() {
        folders();
        root.textContent = '';
        root.appendChild(R.loadingState());
        if (folder === 'news') { news(); return; }
        R.call('GET', 'talk/messages?folder=' + folder + '&page=' + page).then(function (result) {
          root.textContent = '';
          if (!result.ok) { root.appendChild(R.emptyState(result.data.error || 'Could not load messages.')); return; }
          var data = result.data;
          if (!data.messages.length) { root.appendChild(R.emptyState(folder === 'inbox' ? 'No messages.' : folder === 'sent' ? 'Nothing sent yet.' : 'Nothing archived.')); return; }
          var picked = {};
          var table = el('div', 'message-list section-content');
          if (folder !== 'sent') {
            var move = button(folder === 'archive' ? 'Move to Inbox' : 'Archive', 'btn-secondary btn-xs', function () {
              Promise.all(Object.keys(picked).map(function (id) { return R.call('POST', 'talk/messages/' + id + '/archive', { archived: folder !== 'archive' }); })).then(list);
            });
            move.disabled = true;
            var all = R.checkLine('', false);
            all.box.setAttribute('aria-label', 'Choose all');
            all.box.addEventListener('change', function () {
              table.querySelectorAll('.message-row input').forEach(function (box) { if (box.checked !== all.box.checked) box.click(); });
            });
            table.appendChild(add(el('div', 'message-tools'), all, move));
            table.update = function () { move.disabled = !Object.keys(picked).length; };
          }
          data.messages.forEach(function (m) {
            var other = m.mine ? m.to : m.from;
            var row = el('div', 'message-row' + (m.read ? '' : ' unread'));
            if (table.update) {
              var tick = R.checkLine('', false);
              tick.box.setAttribute('aria-label', 'Choose “' + m.subject + '”');
              tick.box.addEventListener('change', function () {
                if (tick.box.checked) picked[m.id] = true; else delete picked[m.id];
                table.update();
              });
              row.appendChild(tick);
            }
            var open = button('', 'message-open', function () { read(m.id); });
            open.className = 'message-open';
            add(open, R.avatarPicture(other.userId, other.name),
              add(el('span', 'message-words'), el('span', 'message-who', (m.mine ? 'To ' : '') + other.name),
                add(el('span', 'message-line'), el('b', null, m.subject), el('span', 'message-preview', ' ' + m.body.slice(0, 160)))),
              el('span', 'message-when', R.whenText(m.at)));
            row.appendChild(open);
            table.appendChild(row);
          });
          root.appendChild(table);
          if (data.pages > 1) root.appendChild(R.pager(data.page, data.pages, function (to) { page = to; list(); }));
        });
      }

      function read(id) {
        R.call('GET', 'talk/messages/' + id).then(function (result) {
          if (!result.ok) { R.feedback(result.data.error || 'Could not open it.'); if (!root.firstChild) list(); return; }
          var m = result.data.message;
          var other = m.mine ? m.to : m.from;
          root.textContent = '';
          var tools = add(el('div', 'message-tools'), button('Back', 'btn-secondary btn-sm', list));
          if (!m.mine) {
            add(tools, button('Reply', 'btn-secondary btn-sm', function () { write(other.name, m.subject.indexOf('RE: ') === 0 ? m.subject : 'RE: ' + m.subject, m.id); }),
              button(m.archived ? 'Move to Inbox' : 'Archive', 'btn-secondary btn-sm', function () {
                R.call('POST', 'talk/messages/' + m.id + '/archive', { archived: !m.archived }).then(function (r) {
                  if (!r.ok) { R.feedback(r.data.error || 'That did not work.'); return; }
                  list();
                });
              }));
          }
          root.appendChild(add(el('article', 'section-content message-full'), tools, el('h2', null, m.subject),
            add(el('div', 'message-from'), R.avatarPicture(other.userId, other.name),
              add(el('div'), m.mine ? 'To ' : '', a(R.profileUrl(other.userId), 'text-link', other.name), el('div', 'text-secondary', R.whenText(m.at, true)))),
            el('div', 'message-body', m.body)));
          R.refreshCounts();
        });
      }

      function write(to, subject, replyTo) {
        root.textContent = '';
        var form = el('form', 'section-content form message-write');
        form.noValidate = true;
        var toBox = R.input({ max: 20, value: to || '', autocomplete: 'off' });
        var subjectBox = R.input({ max: 64, value: subject || '' });
        var bodyBox = R.input({ rows: 9, max: 1000 });
        var send = el('button', 'btn btn-primary', 'Send');
        send.type = 'submit';
        add(form, el('h2', null, replyTo ? 'Reply' : 'New Message'), R.field('To', toBox), R.field('Subject', subjectBox), R.field('Message', bodyBox),
          add(el('div', 'form-buttons'), button('Cancel', 'btn-secondary', list), send));
        form.addEventListener('submit', function (event) {
          event.preventDefault();
          send.disabled = true;
          R.call('POST', 'talk/messages', { to: toBox.value.trim(), subject: subjectBox.value, body: bodyBox.value, replyTo: replyTo || null }).then(function (result) {
            send.disabled = false;
            if (!result.ok) { R.feedback(result.data.error || 'That did not work.'); return; }
            folder = 'sent';
            page = 1;
            history.replaceState(null, '', '/my/messages?folder=sent');
            list();
            R.feedback('Message sent.', true);
          });
        });
        root.appendChild(form);
        (to ? bodyBox : toBox).focus();
      }

      $('compose-button').addEventListener('click', function (event) {
        event.preventDefault();
        write('', '', null);
      });
      folders();
      if (params.get('to')) write(params.get('to').slice(0, 20), '', null);
      else if (/^[0-9a-z]{1,20}$/i.test(params.get('m') || '')) read(params.get('m'));
      else list();
    });
  }

  // ---- chat ----
  function chatPage() {
    var main = $('chat-main');
    var listBox = $('chat-list');
    var layout = document.querySelector('.chat-page');
    var convos = [];
    var open = null; // { id, convo, lastSeq }
    var shown = [];
    var timer = null;
    var sending = false;
    R.signedInOnly(main).then(function (me) {
      if (!me) return;

      function renderList() {
        listBox.textContent = '';
        if (!convos.length) { listBox.appendChild(el('p', 'chat-none', 'No chats yet.')); return; }
        convos.forEach(function (c) {
          var other = c.members.filter(function (m) { return !m.self; })[0] || c.members[0];
          var item = button('', '', function () { openChat(c.id); });
          item.className = 'chat-item' + (c.unread ? ' unread' : '');
          if (open && open.id === c.id) item.setAttribute('aria-current', 'true');
          var last = c.last ? (c.last.mine ? 'You: ' : c.type === 'group' ? c.last.name + ': ' : '') + c.last.text : 'No messages yet';
          add(item, R.personPicture(other), add(el('span', 'chat-item-words'), el('b', null, c.title), el('span', null, last)), c.unread ? el('span', 'menu-count', c.unread) : null);
          listBox.appendChild(item);
        });
      }

      function loadList() {
        return R.call('GET', 'talk/chat').then(function (result) {
          if (!result.ok) { listBox.textContent = ''; listBox.appendChild(el('p', 'chat-none', result.data.error || 'Could not load chats.')); return; }
          convos = result.data.conversations || [];
          renderList();
          if (result.data.counts) R.showCounts(result.data.counts);
        });
      }

      function messageNode(m, previous) {
        var run = previous && previous.from === m.from && new Date(m.at) - new Date(previous.at) < 300000;
        var row = el('div', 'chat-msg ' + (m.mine ? 'mine' : 'theirs') + (run ? ' run' : ''));
        if (!m.mine) row.appendChild(run ? el('span', 'chat-msg-gap') : R.avatarPicture(m.from, m.name));
        var words = el('div', 'chat-msg-words');
        if (!run && !m.mine && open.convo.type === 'group') words.appendChild(el('span', 'chat-msg-name', m.name));
        var bubble = el('span', 'chat-msg-text', m.text);
        bubble.title = R.whenText(m.at, true);
        words.appendChild(bubble);
        row.appendChild(words);
        return row;
      }

      function renderMessages(stick) {
        var box = $('chat-messages');
        if (!box) return;
        var near = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
        box.textContent = '';
        if (!shown.length) box.appendChild(el('p', 'chat-none', 'Say hi!'));
        shown.forEach(function (m, index) { box.appendChild(messageNode(m, shown[index - 1])); });
        if (stick || near) box.scrollTop = box.scrollHeight;
      }

      function renderOpen() {
        var c = open.convo;
        main.textContent = '';
        layout.classList.add('showing');
        var back = el('button', 'chat-back');
        back.type = 'button';
        back.setAttribute('aria-label', 'All chats');
        back.appendChild(R.icon('prev'));
        back.addEventListener('click', function () { open = null; showEmpty(); });
        var members = el('div', 'chat-members');
        c.members.forEach(function (m) { members.appendChild(a(R.profileUrl(m.userId), 'p-' + (m.presence || 'offline'), m.self ? 'You' : m.name)); });
        var head = add(el('div', 'chat-head'), back, add(el('div', 'chat-title'), el('h2', null, c.title), members));
        if (c.type === 'group') {
          head.appendChild(R.moreMenu([
            ['Add Friends', function () { pick('add'); }],
            ['Rename', function () {
              R.promptBox({ title: 'Rename Group', label: 'Name', value: c.customTitle || '', max: 50, yes: 'Save' }).then(function (name) {
                if (name === null) return;
                R.call('POST', 'talk/chat/' + c.id + '/rename', { title: name }).then(function (r) { if (!r.ok) R.feedback(r.data.error || 'That did not work.'); refreshOpen(); loadList(); });
              });
            }],
            ['Leave', function () {
              R.confirmBox({ title: 'Leave Group', text: 'Leave “' + c.title + '”?', yes: 'Leave', className: 'btn-primary' }).then(function (yes) {
                if (yes) R.call('POST', 'talk/chat/' + c.id + '/leave', {}).then(function () { open = null; showEmpty(); loadList(); });
              });
            }],
          ], 'Group options'));
        }
        main.appendChild(head);
        var box = main.appendChild(el('div', 'chat-messages'));
        box.id = 'chat-messages';
        var typing = main.appendChild(el('div', 'chat-typing'));
        typing.id = 'chat-typing';
        if (c.canSend) composer(c);
        else main.appendChild(el('p', 'chat-closed', c.reason || ''));
        renderMessages(true);
      }

      function composer(c) {
        var form = el('form', 'chat-form');
        var box = R.input({ max: 200, placeholder: 'Send a message', autocomplete: 'off', label: 'Send a message' });
        var send = el('button', 'btn btn-primary btn-sm', 'Send');
        send.type = 'submit';
        add(form, box, send);
        var typedAt = 0;
        box.addEventListener('input', function () {
          if (!box.value.trim() || Date.now() - typedAt < 3000) return;
          typedAt = Date.now();
          R.call('POST', 'talk/chat/' + c.id + '/typing', { on: true });
        });
        form.addEventListener('submit', function (event) {
          event.preventDefault();
          var text = box.value.trim();
          if (!text || sending) return;
          sending = true;
          R.call('POST', 'talk/chat/' + c.id + '/send', { text: text }).then(function (r) {
            sending = false;
            if (!r.ok) { R.feedback(r.data.error || 'Not sent.'); return; }
            box.value = '';
            typedAt = 0;
            if (open && r.data.message && r.data.message.seq > open.lastSeq) {
              shown.push(r.data.message);
              open.lastSeq = r.data.message.seq;
              renderMessages(true);
            }
            loadList();
            box.focus();
          });
        });
        main.appendChild(form);
        box.focus();
      }

      function showEmpty() {
        clearInterval(timer);
        layout.classList.remove('showing');
        main.textContent = '';
        main.appendChild(el('p', 'chat-empty', convos.length ? 'Pick a chat.' : 'Start a chat with a friend.'));
        renderList();
      }

      function openChat(id) {
        clearInterval(timer);
        R.call('GET', 'talk/chat/' + id).then(function (result) {
          if (!result.ok) { R.feedback(result.data.error || 'Could not open it.'); if (!open) showEmpty(); return; }
          open = { id: id, convo: result.data.conversation, lastSeq: 0 };
          shown = result.data.messages || [];
          open.lastSeq = shown.length ? shown[shown.length - 1].seq : 0;
          renderOpen();
          history.replaceState(null, '', '/chat?c=' + id);
          if (open.convo.unread) R.call('POST', 'talk/chat/' + id + '/read', {}).then(loadList);
          else renderList();
          timer = setInterval(refreshOpen, 3000);
        });
      }

      function refreshOpen() {
        if (!open || document.hidden) return;
        var id = open.id;
        R.call('GET', 'talk/chat/' + id + '?after=' + open.lastSeq).then(function (result) {
          if (!open || open.id !== id) return;
          if (!result.ok) { if (result.status === 404) { open = null; showEmpty(); loadList(); } return; }
          var now = result.data.conversation;
          var fresh = (result.data.messages || []).filter(function (m) { return m.seq > open.lastSeq; });
          var changed = ['canSend', 'title'].some(function (key) { return open.convo[key] !== now[key]; }) || open.convo.members.length !== now.members.length;
          open.convo = now;
          if (changed) renderOpen();
          if (fresh.length) {
            shown = shown.concat(fresh);
            open.lastSeq = fresh[fresh.length - 1].seq;
            renderMessages(false);
            R.call('POST', 'talk/chat/' + id + '/read', {}).then(loadList);
          }
          var names = result.data.typing || [];
          var typing = $('chat-typing');
          if (typing) typing.textContent = names.length ? names.join(', ') + (names.length === 1 ? ' is' : ' are') + ' typing…' : '';
        });
      }

      // Picking friends: a new chat (one), a new group, or adding to the open group.
      function pick(kind) {
        var box = el('div', 'chat-picker form');
        var name = kind === 'group' ? R.input({ max: 50 }) : null;
        if (name) box.appendChild(R.field('Group name', name));
        var grid = box.appendChild(el('div', 'picker-grid'));
        grid.appendChild(R.loadingState());
        var chosen = {};
        var buttons = [button('Cancel', 'btn-secondary', R.closeDialog)];
        if (kind !== 'one') {
          buttons.unshift(button(kind === 'group' ? 'Start' : 'Add', 'btn-primary', function () {
            var ids = Object.keys(chosen).map(Number);
            if (!ids.length) { R.feedback('Pick at least one friend.'); return; }
            var request = kind === 'group' ? R.call('POST', 'talk/chat/group', { userIds: ids, title: name.value }) : R.call('POST', 'talk/chat/' + open.id + '/add', { userIds: ids });
            request.then(function (r) {
              if (!r.ok) { R.feedback(r.data.error || 'That did not work.'); return; }
              R.closeDialog();
              if (r.data.rejected && r.data.rejected.length) R.feedback('Couldn’t add ' + r.data.rejected.join(', ') + '.');
              loadList().then(function () { openChat(kind === 'group' ? r.data.conversation.id : open.id); });
            });
          }));
        }
        R.openDialog({ title: kind === 'one' ? 'New Chat' : kind === 'group' ? 'New Group' : 'Add Friends', body: box, buttons: buttons });
        R.call('GET', 'friends/all').then(function (result) {
          grid.textContent = '';
          var inIt = {};
          if (kind === 'add' && open) open.convo.members.forEach(function (m) { inIt[m.userId] = true; });
          var list = (result.data.friends || []).filter(function (f) { return !inIt[f.userId]; });
          if (!list.length) { grid.appendChild(el('p', 'chat-none', kind === 'add' ? 'All your friends are in it already.' : 'No friends yet.')); return; }
          list.forEach(function (friend) {
            var chip = button('', '', function () {
              if (kind === 'one') { R.closeDialog(); startWith(friend.userId); return; }
              if (chosen[friend.userId]) delete chosen[friend.userId]; else chosen[friend.userId] = true;
              chip.setAttribute('aria-pressed', chosen[friend.userId] ? 'true' : 'false');
            });
            chip.className = 'picker-friend';
            grid.appendChild(add(chip, R.personPicture(friend), el('span', null, friend.name)));
          });
        });
      }

      function startWith(userId) {
        R.call('POST', 'talk/chat/start', { userId: Number(userId) }).then(function (r) {
          if (!r.ok) { R.feedback(r.data.error || 'That did not work.'); showEmpty(); return; }
          loadList().then(function () { openChat(r.data.conversation.id); });
        });
      }

      $('chat-new').addEventListener('click', function () { pick('one'); });
      $('chat-new-group').addEventListener('click', function () { pick('group'); });
      var params = new URLSearchParams(location.search);
      loadList().then(function () {
        if (/^\d{1,15}$/.test(params.get('with') || '')) startWith(params.get('with'));
        else if (/^\d{1,12}$/.test(params.get('c') || '')) openChat(Number(params.get('c')));
        else showEmpty();
      });
      setInterval(function () { if (!document.hidden) loadList(); }, 10000);
    });
  }

  R.pages({ messages: messagesPage, chat: chatPage });
})();
