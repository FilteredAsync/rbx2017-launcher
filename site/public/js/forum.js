// The forum: its sections, a board and a thread (2017's: grey table heads,
// the author down the left of a post).
(function () {
  'use strict';
  var R = window.Rbx;
  var $ = R.$, el = R.el, add = R.add, a = R.a, button = R.button, number = R.number;

  function forumPage() {
    var root = $('forum-root');
    var path = location.pathname.replace(/\/+$/, '');
    var params = new URLSearchParams(location.search);
    var thread = /^\/forum\/thread\/(\d{1,12})$/.exec(path);
    var board = /^\/forum\/(\d{1,3})$/.exec(path);
    var me = null;

    function crumbs(parts) {
      var list = el('ul', 'crumbs');
      parts.forEach(function (part) { list.appendChild(add(el('li'), part[1] ? a(part[1], null, part[0]) : el('span', null, part[0]))); });
      return list;
    }
    function said(result, then) {
      if (!result.ok) { R.feedback(result.data.error || 'That did not work.'); return; }
      then(result.data);
    }
    function cell(className, value, label) {
      return add(el('div', 'forum-cell ' + className), el('span', null, value), label ? el('span', 'cell-label', label) : null);
    }
    function lastPost(last) {
      if (!last) return cell('last', '-');
      return add(el('div', 'forum-cell last'), a('/forum/thread/' + last.threadId + '?page=last', null, last.title), el('span', 'text-secondary', R.whenText(last.at, true) + ' by ' + last.by.name));
    }
    function headRow(names) {
      var row = el('div', 'forum-row forum-head');
      names.forEach(function (name, index) { row.appendChild(el('div', 'forum-cell ' + ['main', 'num', 'num', 'last'][index], name)); });
      return row;
    }

    function index() {
      document.title = 'Forum - rbx2017';
      R.call('GET', 'forum').then(function (result) {
        root.textContent = '';
        root.appendChild(el('h1', 'page-title', 'Forum'));
        if (!result.ok) { root.appendChild(R.emptyState(result.data.error || 'Could not load the forum.')); return; }
        result.data.sections.forEach(function (section) {
          var table = add(el('section', 'forum-table'), headRow([section.name, 'Threads', 'Posts', 'Last Post']));
          section.forums.forEach(function (forum) {
            table.appendChild(add(el('div', 'forum-row'), add(el('div', 'forum-cell main'), a('/forum/' + forum.id, 'forum-link', forum.name), el('span', 'text-secondary', forum.description)),
              cell('num', number(forum.threads), forum.threads === 1 ? 'thread' : 'threads'), cell('num', number(forum.posts), forum.posts === 1 ? 'post' : 'posts'), lastPost(forum.last)));
          });
          root.appendChild(table);
        });
      });
    }

    function boardPage(forumId) {
      var search = (params.get('search') || '').slice(0, 50);
      var page = Number(params.get('page')) || 1;
      R.call('GET', 'forum/' + forumId + '?page=' + page + (search ? '&search=' + encodeURIComponent(search.replace(/[^0-9A-Za-z_ '.&!-]/g, '')) : '')).then(function (result) {
        root.textContent = '';
        if (!result.ok) { root.appendChild(R.emptyState(result.data.error || 'Could not load this forum.')); return; }
        var data = result.data;
        document.title = data.forum.name + ' - Forum - rbx2017';
        root.appendChild(crumbs([['Forum', '/forum'], [data.forum.section, null], [data.forum.name, null]]));
        var form = el('form', 'input-group');
        var box = R.input({ type: 'search', placeholder: 'Search this forum', value: search, max: 50, label: 'Search this forum' });
        var go = el('button', 'btn btn-secondary btn-sm', 'Search');
        go.type = 'submit';
        form.addEventListener('submit', function (event) {
          event.preventDefault();
          location.href = '/forum/' + forumId + (box.value.trim() ? '?search=' + encodeURIComponent(box.value.trim()) : '');
        });
        var head = add(el('div', 'page-head'), el('h1', null, data.forum.name), add(form, box, go));
        if (data.canPost) head.appendChild(button('New Thread', 'btn-primary btn-sm', function () { compose(forumId, data.forum.name); }));
        else if (!data.forum.adminOnly && !(me && me.account)) head.appendChild(a(R.loginUrl(), 'btn btn-secondary btn-sm', 'Log in to post'));
        root.appendChild(head);
        if (!data.threads.length) { root.appendChild(R.emptyState(search ? 'No threads found.' : 'No threads yet.')); return; }
        var table = add(el('section', 'forum-table'), headRow(['Subject', 'Replies', 'Views', 'Last Post']));
        data.threads.forEach(function (t) {
          var name = add(el('div', 'forum-cell main'), add(el('span', 'forum-subject'), t.pinned ? marked('pin', 'Pinned') : null, t.locked ? marked('lock', 'Locked') : null, a('/forum/thread/' + t.id, 'forum-link', t.title)),
            add(el('span', 'text-secondary'), 'By ', a(R.profileUrl(t.author.userId), null, t.author.name)));
          table.appendChild(add(el('div', 'forum-row' + (t.pinned ? ' pinned' : '')), name, cell('num', number(t.replies), t.replies === 1 ? 'reply' : 'replies'), cell('num', number(t.views), t.views === 1 ? 'view' : 'views'),
            add(el('div', 'forum-cell last'), a('/forum/thread/' + t.id + '?page=last', null, R.whenText(t.lastPostAt, true)), el('span', 'text-secondary', t.lastPoster.name))));
        });
        root.appendChild(table);
        if (data.pages > 1) root.appendChild(R.pager(data.page, data.pages, function (n) { location.href = '/forum/' + forumId + '?page=' + n + (search ? '&search=' + encodeURIComponent(search) : ''); }));
      });
    }

    function marked(name, label) {
      var mark = el('span', 'forum-mark');
      mark.title = label;
      mark.appendChild(R.icon(name));
      mark.appendChild(el('span', 'sr-only', label));
      return mark;
    }

    function compose(forumId, name) {
      root.textContent = '';
      var form = el('form', 'section-content form');
      form.noValidate = true;
      var title = R.input({ max: 80 });
      var text = R.input({ rows: 10, max: 4000 });
      var post = el('button', 'btn btn-primary', 'Post');
      post.type = 'submit';
      add(form, R.field('Subject', title), R.field('Message', text), add(el('div', 'form-buttons'), a('/forum/' + forumId, 'btn btn-secondary', 'Cancel'), post));
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        post.disabled = true;
        R.call('POST', 'forum/' + forumId + '/threads', { title: title.value, text: text.value }).then(function (result) {
          post.disabled = false;
          said(result, function (data) { location.href = '/forum/thread/' + data.thread.id; });
        });
      });
      add(root, crumbs([['Forum', '/forum'], [name, '/forum/' + forumId], ['New Thread', null]]), el('h1', 'page-title', 'New Thread'), form);
      title.focus();
    }

    function threadPage(threadId) {
      var page = params.get('page') === 'last' ? 'last' : (Number(params.get('page')) || 1);
      R.call('GET', 'forum/thread/' + threadId + '?page=' + page).then(function (result) {
        root.textContent = '';
        if (!result.ok) { root.appendChild(R.emptyState(result.data.error || 'Could not load this thread.')); return; }
        var data = result.data;
        var t = data.thread;
        document.title = t.title + ' - Forum - rbx2017';
        root.appendChild(crumbs([['Forum', '/forum'], [data.forum.section, null], [data.forum.name, '/forum/' + data.forum.id]]));
        var head = add(el('div', 'page-head'), add(el('h1', 'forum-title'), t.locked ? marked('lock', 'Locked') : null, t.title));
        if (data.canReply) head.appendChild(button('Reply', 'btn-primary btn-sm', function () { $('reply-text').focus(); }));
        root.appendChild(head);
        if (data.admin) root.appendChild(adminBar(data));
        function pages() { return data.pages > 1 ? R.pager(data.page, data.pages, function (n) { location.href = '/forum/thread/' + t.id + '?page=' + n; }) : null; }
        add(root, pages());
        data.posts.forEach(function (post) { root.appendChild(postBox(post)); });
        add(root, pages());
        if (data.canReply) root.appendChild(replyForm(t));
        else if (t.locked) root.appendChild(R.emptyState('This thread is locked.'));
        else root.appendChild(add(el('p'), a(R.loginUrl(), 'btn btn-secondary', 'Log in to reply')));
        var target = location.hash && document.getElementById(location.hash.slice(1));
        if (target) target.scrollIntoView();
      });
    }

    function replyForm(t) {
      var form = el('form', 'section-content form');
      var text = R.input({ rows: 6, max: 4000 });
      text.id = 'reply-text';
      var send = el('button', 'btn btn-primary', 'Post Reply');
      send.type = 'submit';
      add(form, R.field('Your reply', text), add(el('div', 'form-buttons'), send));
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        send.disabled = true;
        R.call('POST', 'forum/thread/' + t.id + '/reply', { text: text.value }).then(function (result) {
          send.disabled = false;
          said(result, function (data) {
            var next = '/forum/thread/' + t.id + '?page=' + data.pages + '#post-' + data.postId;
            var stay = location.pathname + location.search === next.split('#')[0];
            location.href = next;
            if (stay) location.reload();
          });
        });
      });
      return form;
    }

    function postBox(post) {
      var box = el('article', 'forum-post' + (post.deleted ? ' deleted' : ''));
      box.id = 'post-' + post.id;
      var author = add(el('div', 'forum-author'), R.avatarPicture(post.author.userId, post.author.name), a(R.profileUrl(post.author.userId), 'text-link', post.author.name));
      add(author, post.author.admin ? R.adminTag() : null, R.bcTag(post.author.membership), el('span', 'text-secondary', 'Posts: ' + number(post.author.posts)));
      var text = el('div', 'forum-post-text', post.deleted ? 'This post was deleted.' : post.text);
      var main = add(el('div', 'forum-post-main'), el('div', 'text-secondary', R.whenText(post.at, true) + (post.edited ? ' (edited)' : '')), text);
      var actions = el('div', 'button-row forum-post-actions');
      if (post.canEdit) {
        add(actions, button('Edit', 'btn-secondary btn-xs', function () { edit(post, text, actions); }), button('Delete', 'btn-secondary btn-xs', function () {
          R.confirmBox({ title: post.first ? 'Delete Thread' : 'Delete Post', text: post.first ? 'Delete this thread and its replies?' : 'Delete this post?', yes: 'Delete', className: 'btn-primary' }).then(function (yes) {
            if (yes) R.call('POST', 'forum/post/' + post.id + '/delete', {}).then(function (result) { said(result, function (data) { if (data.deleted) location.href = '/forum/' + data.forumId; else location.reload(); }); });
          });
        }));
      }
      if (!post.deleted && me && me.account && post.author.userId !== me.account.userId) {
        add(actions, button('Report', 'link-button report-link', function () {
          R.promptBox({ title: 'Report Post', label: 'What is wrong with it?', long: true, max: 200, yes: 'Report' }).then(function (reason) {
            if (reason !== null) R.call('POST', 'forum/post/' + post.id + '/report', { reason: reason || 'Forum post' }).then(function (result) { said(result, function () { R.feedback('Reported. Thanks.', true); }); });
          });
        }));
      }
      if (actions.firstChild) main.appendChild(actions);
      return add(box, author, main);
    }

    function edit(post, text, actions) {
      var form = el('form', 'form');
      var area = R.input({ rows: 7, max: 4000, value: post.text, label: 'Your post' });
      var save = el('button', 'btn btn-primary btn-sm', 'Save');
      save.type = 'submit';
      add(form, area, add(el('div', 'form-buttons'), button('Cancel', 'btn-secondary btn-sm', function () { form.replaceWith(text); actions.classList.remove('hidden'); }), save));
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        R.call('POST', 'forum/post/' + post.id + '/edit', { text: area.value }).then(function (result) { said(result, function () { location.reload(); }); });
      });
      text.replaceWith(form);
      actions.classList.add('hidden');
      area.focus();
    }

    function adminBar(data) {
      var t = data.thread;
      function moderate(change) {
        return function () { R.call('POST', 'forum/thread/' + t.id + '/moderate', change).then(function (result) { said(result, function () { location.reload(); }); }); };
      }
      var move = el('select', 'select-input');
      move.setAttribute('aria-label', 'Move to');
      (data.forums || []).forEach(function (f) {
        var option = el('option', null, f.name);
        option.value = String(f.id);
        option.selected = f.id === data.forum.id;
        move.appendChild(option);
      });
      move.addEventListener('change', function () { moderate({ forumId: Number(move.value) })(); });
      return add(el('div', 'forum-admin button-row'), R.adminTag(), button(t.pinned ? 'Unpin' : 'Pin', 'btn-secondary btn-sm', moderate({ pinned: !t.pinned })),
        button(t.locked ? 'Unlock' : 'Lock', 'btn-secondary btn-sm', moderate({ locked: !t.locked })), move,
        button('Delete Thread', 'btn-secondary btn-sm danger', function () {
          R.confirmBox({ title: 'Delete Thread', text: 'Delete this whole thread?', yes: 'Delete', className: 'btn-primary' }).then(function (yes) {
            if (yes) R.call('POST', 'forum/thread/' + t.id + '/delete', {}).then(function (result) { said(result, function (d) { location.href = '/forum/' + d.forumId; }); });
          });
        }));
    }

    root.appendChild(R.loadingState());
    R.loadMe().then(function (data) {
      me = data;
      if (thread) threadPage(thread[1]);
      else if (board) boardPage(board[1]);
      else index();
    });
  }

  R.pages({ forum: forumPage });
})();
