'use strict';

// The Android app's Forums (More > Forum opens Forum/default.aspx; the APK
// build points it here): 2017's addresses, plain HTML and forms on m.<domain>
// with the app's session cookie (lib/mobile.js). Rules: lib/forums.js.
// Pinning, locking and moving are done on the website.
//
//   GET  Forum/default.aspx                         sections and forums
//   GET  Forum/ShowForum.aspx?ForumID=&page=        a forum's threads
//   GET  Forum/ShowPost.aspx?PostID=<thread>&page=  a thread (PostID is the thread's ID here)
//   GET  Forum/AddPost.aspx?ForumID=                a new thread
//   POST Forum/AddPost.aspx                         forumId, title, text  |  threadId, text (a reply)
//   POST Forum/DeletePost.aspx                      postId (your own)

const accounts = require('./accounts');
const forums = require('./forums');
const look = require('./mobilelook');

const { escapeHtml, escapeOwn } = look;

module.exports = function mobileForum({ page, send, q, redirect, sameSite, form, backTo, NEXT }) {
  const nameOf = (userId) => {
    const found = accounts.byUserId(userId);
    return found ? found.name : 'Deleted account';
  };
  const when = (iso) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  };
  const count = (n, one, many) => `${look.number(n)} ${n === 1 ? one : many}`;
  const pager = (info, href) => (info.pages > 1
    ? `<div class="pages">${info.page > 1 ? `<a class="b grey xs" href="${escapeHtml(href(info.page - 1))}">Back</a>` : '<span></span>'}<span>Page ${info.page} of ${info.pages}</span>`
      + `${info.page < info.pages ? `<a class="b grey xs" href="${escapeHtml(href(info.page + 1))}">Next</a>` : '<span></span>'}</div>`
    : '');
  // The way up, and the page's name.
  const title = (trail, name) => `<p class="sub">${trail}</p><h1>${name}</h1>`;
  const FORUMS = '<a href="/Forum/default.aspx">Forums</a>';

  function index(ctx) {
    if (ctx.method !== 'GET') return NEXT;
    return page(ctx, 'Forums', `<h1>Forums</h1>${forums.sections().map((section) => `${look.head(escapeOwn(section.name))}<div class="list">${section.forums.map((f) => `<a class="line whole" href="/Forum/ShowForum.aspx?ForumID=${f.id}">`
      + `<b>${escapeOwn(f.name)}</b><span>${escapeOwn(f.description)}</span><div class="sub">${count(f.threads, 'thread', 'threads')} · ${count(f.posts, 'post', 'posts')}</div>`
      + `${f.last ? `<div class="sub cut">Last post ${escapeOwn(when(f.last.at))} by ${escapeHtml(nameOf(f.last.by))}</div>` : ''}</a>`).join('')}</div>`).join('')}`);
  }

  function showForum(ctx) {
    if (ctx.method !== 'GET') return NEXT;
    const f = forums.forum(q(ctx, 'ForumID'));
    if (!f) return page(ctx, 'Forums', look.empty(`No such forum.<br><br>${FORUMS}`));
    const who = accounts.fromRequest(ctx.req);
    const result = forums.threadsOf(f.id, { page: q(ctx, 'page') });
    const canPost = who && (!f.adminOnly || forums.isAdmin(who.userId));
    return page(ctx, f.name, `${title(`${FORUMS} › ${escapeOwn(f.section)}`, escapeOwn(f.name))}${look.note(ctx)}${canPost ? `<p style="margin-bottom:12px"><a class="b grey" href="/Forum/AddPost.aspx?ForumID=${f.id}">New Thread</a></p>` : ''}`
      + (result.threads.length ? `<div class="list">${result.threads.map((t) => `<a class="line whole" href="/Forum/ShowPost.aspx?PostID=${t.id}"><b>${t.locked ? `${look.ICONS.lock} ` : ''}${escapeHtml(t.title)}</b>`
        + `<div class="sub cut">${t.pinned ? '<span class="owned">Pinned</span> · ' : ''}${escapeHtml(nameOf(t.author))} · ${count(t.posts.length - 1, 'reply', 'replies')} · ${count(t.views, 'view', 'views')}</div>`
        + `<div class="sub">Last post ${escapeOwn(when(t.lastPostAt))}</div></a>`).join('')}</div>` : look.empty('No threads yet.'))
      + pager(result, (n) => `/Forum/ShowForum.aspx?ForumID=${f.id}&page=${n}`));
  }

  function showPost(ctx) {
    if (ctx.method !== 'GET') return NEXT;
    const t = forums.view(q(ctx, 'PostID'));
    if (!t) return page(ctx, 'Forums', look.empty(`No such thread.<br><br>${FORUMS}`));
    const f = forums.forum(t.forumId);
    const who = accounts.fromRequest(ctx.req);
    const result = forums.postsOf(t, { page: q(ctx, 'page') === 'last' ? 1e9 : q(ctx, 'page') });
    let body = `${title(`${FORUMS} › <a href="/Forum/ShowForum.aspx?ForumID=${f.id}">${escapeOwn(f.name)}</a>`, `${t.locked ? `${look.ICONS.lock} ` : ''}${escapeHtml(t.title)}`)}${look.note(ctx)}`;
    body += `<div class="list">${result.posts.map((p) => {
      const mine = who && p.author === who.userId && !p.deleted;
      return `<div class="line" style="align-items:flex-start"><a href="/users/${p.author}/profile">${look.face(p.author)}</a><div class="t"><a class="cut" href="/users/${p.author}/profile">${escapeHtml(nameOf(p.author))}</a>`
        + `<div class="sub">${count(forums.postCount(p.author), 'post', 'posts')} · ${escapeOwn(when(p.at))}${p.edited ? ' · edited' : ''}</div>`
        + `<div class="text">${p.deleted ? '<span class="sub">This post was deleted.</span>' : escapeHtml(p.text)}</div>`
        + `${mine ? `<form method="post" action="/Forum/DeletePost.aspx"><input type="hidden" name="postId" value="${p.id}"><div class="btns"><button class="b grey xs">Delete</button></div></form>` : ''}</div></div>`;
    }).join('')}</div>${pager(result, (n) => `/Forum/ShowPost.aspx?PostID=${t.id}&page=${n}`)}`;
    if (who && (!t.locked || forums.isAdmin(who.userId))) {
      body += `${look.head('Reply')}<form class="card" method="post" action="/Forum/AddPost.aspx"><input type="hidden" name="threadId" value="${t.id}">`
        + `<textarea name="text" rows="5" maxlength="${forums.MAX_TEXT}"></textarea><div class="btns"><button class="b">Post Reply</button></div></form>`;
    } else body += `<p class="sub">${t.locked ? 'This thread is locked.' : 'Sign in to the app to reply.'}</p>`;
    return page(ctx, t.title, body);
  }

  function addPostPage(ctx) {
    const who = accounts.fromRequest(ctx.req);
    const f = forums.forum(q(ctx, 'ForumID'));
    if (!who || !f) return page(ctx, 'Forums', look.empty(who ? 'No such forum.' : 'Sign in to the app first.'));
    return page(ctx, 'New Thread', `${title(`${FORUMS} › <a href="/Forum/ShowForum.aspx?ForumID=${f.id}">${escapeOwn(f.name)}</a>`, 'New Thread')}${look.note(ctx)}`
      + `<form class="form card" method="post" action="/Forum/AddPost.aspx"><input type="hidden" name="forumId" value="${f.id}">`
      + `<label>Title<input type="text" name="title" maxlength="${forums.MAX_TITLE}" value="${escapeHtml(q(ctx, 'title').slice(0, forums.MAX_TITLE))}"></label>`
      + `<label>Post<textarea name="text" rows="8" maxlength="${forums.MAX_TEXT}"></textarea></label><button class="b">Post Thread</button></form>`);
  }

  async function addPost(ctx) {
    if (!sameSite(ctx)) return send(ctx, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Post from the app.');
    const who = accounts.fromRequest(ctx.req);
    const fields = await form(ctx);
    if (!who) return redirect(ctx, '/Forum/default.aspx');
    if (fields.get('threadId')) {
      const threadId = Number(fields.get('threadId'));
      const result = forums.reply(who.userId, threadId, fields.get('text'));
      if (result.error) return redirect(ctx, backTo(`/Forum/ShowPost.aspx?PostID=${threadId}&page=last`, result.error));
      return redirect(ctx, backTo(`/Forum/ShowPost.aspx?PostID=${threadId}&page=last`, 'Posted.', true));
    }
    const forumId = Number(fields.get('forumId'));
    const result = forums.startThread(who.userId, forumId, fields.get('title'), fields.get('text'));
    if (result.error) return redirect(ctx, backTo(`/Forum/AddPost.aspx?ForumID=${forumId}&title=${encodeURIComponent(fields.get('title') || '')}`, result.error));
    return redirect(ctx, `/Forum/ShowPost.aspx?PostID=${result.thread.id}`);
  }

  async function deletePost(ctx) {
    if (ctx.method !== 'POST') return NEXT;
    if (!sameSite(ctx)) return send(ctx, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Do this from the app.');
    const who = accounts.fromRequest(ctx.req);
    const fields = await form(ctx);
    const found = forums.findPost(fields.get('postId'));
    if (!who || !found) return redirect(ctx, '/Forum/default.aspx');
    const result = forums.removePost(who.userId, found.post.id);
    if (result.deletedThread) return redirect(ctx, backTo(`/Forum/ShowForum.aspx?ForumID=${result.forumId}`, 'Thread deleted.', true));
    return redirect(ctx, backTo(`/Forum/ShowPost.aspx?PostID=${found.thread.id}`, result.error || 'Post deleted.', !result.error));
  }

  return {
    pageRoutes: [
      [/^forum\/?(?:default\.aspx)?$/i, index],
      [/^forum\/showforum\.aspx$/i, showForum],
      [/^forum\/showpost\.aspx$/i, showPost],
      [/^forum\/addpost\.aspx$/i, (ctx) => (ctx.method === 'POST' ? addPost(ctx) : addPostPage(ctx))],
      [/^forum\/deletepost\.aspx$/i, deletePost],
    ],
  };
};
