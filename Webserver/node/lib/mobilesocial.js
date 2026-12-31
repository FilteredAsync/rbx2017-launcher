'use strict';

// The Android app's friends, profile, player search and Messages pages: web
// pages it opens on m.<domain> (lib/mobile.js), plain HTML and forms with the
// app's session cookie. Chat itself is native (lib/mobilechat.js).
//
//   GET  users/<id>/friends        friends (yours: requests first; the app adds #!/friend-requests)
//   POST users/friends/<verb>      verb request|accept|decline|cancel|remove; userId, back
//   GET  users/<id>/profile        a profile with friend and message buttons
//   GET  users/search?keyword=     players
//   GET  my/messages/              ?folder=inbox|sent|archive&page=, ?id= one message, ?to= write one
//   POST my/messages/send          to, subject, body, replyTo
//   POST my/messages/<id>/archive  archived=1|0
//
// The game engine also asks users/<id>/friends (Players:GetFriendsAsync);
// only web views (Accept: text/html) get the page, others go on (NEXT).

const accounts = require('./accounts');
const blocks = require('./blocks');
const follows = require('./follows');
const friends = require('./friends');
const look = require('./mobilelook');
const membership = require('./membership');
const messages = require('./messages');

const { escapeHtml, escapeOwn, number } = look;
const WHERE = { game: 'In a game', studio: 'In Studio', online: 'Online', offline: 'Offline' };

module.exports = function mobileSocial({ page, send, launcher, q, redirect, wantsHtml, sameSite, form, backTo, NEXT }) {
  const safeBack = (value, fallback) => (/^\/(?![/\\])[A-Za-z0-9\-_/.?=&%]*$/.test(String(value || '')) ? String(value).replace(/[?&](?:ok|msg)=[^&]*/g, '') : fallback);

  function seenOf(account) {
    const seen = launcher.presence(account.userId, account.name);
    const kind = seen.presence || 'offline';
    return { kind, html: kind === 'game' && seen.online && seen.online.gameName ? escapeHtml(seen.online.gameName) : WHERE[kind] || 'Offline' };
  }
  const whereOf = (seen) => `<div class="sub cut where at-${seen.kind}">${seen.html}</div>`;

  function friendButton(verb, userId, label, kind, back) {
    return `<form method="post" action="/users/friends/${verb}"><input type="hidden" name="userId" value="${userId}">`
      + `<input type="hidden" name="back" value="${escapeHtml(back)}"><button class="b ${kind}">${label}</button></form>`;
  }

  function personRow(account, buttons = '') {
    const seen = seenOf(account);
    const profile = `/users/${account.userId}/profile`;
    return `<div class="line"><a href="${profile}">${look.face(account.userId, seen.kind)}</a><div class="t"><a class="cut" href="${profile}">${escapeHtml(account.name)}</a>${whereOf(seen)}</div>`
      + `${buttons ? `<div class="side">${buttons}</div>` : ''}</div>`;
  }

  const live = (ids) => ids.map((id) => accounts.byUserId(id)).filter(Boolean);
  const nobody = (ctx, title) => page(ctx, title, look.empty('Nobody here has that user ID.'));

  function friendsPage(ctx, match) {
    if (!wantsHtml(ctx) || ctx.method !== 'GET') return NEXT;
    const who = accounts.fromRequest(ctx.req);
    const owner = accounts.byUserId(match[1]);
    if (!owner) return nobody(ctx, 'Friends');
    const mine = Boolean(who && who.userId === owner.userId);
    const back = `/users/${owner.userId}/friends`;
    let body = `<h1>${mine ? 'My Friends' : `${escapeHtml(owner.name)}’s Friends`}</h1>${look.note(ctx)}${look.search('/users/search', 'Find players', '', { max: 20 })}`;
    if (mine) {
      const incoming = live(friends.incoming(who.userId).map((r) => r.from));
      if (incoming.length) {
        body += `${look.head(`Requests (${incoming.length})`)}<div class="list">${incoming.map((account) => personRow(account,
          friendButton('decline', account.userId, 'Ignore', 'grey xs', back) + friendButton('accept', account.userId, 'Accept', 'xs', back))).join('')}</div>`;
      }
    }
    const list = live(friends.friendIds(owner.userId)).sort((a, b) => a.name.localeCompare(b.name));
    body += look.head(`Friends (${list.length})`);
    body += list.length ? `<div class="list">${list.map((account) => personRow(account)).join('')}</div>`
      : look.empty(mine ? 'No friends yet. Find players above.' : 'No friends yet.');
    if (mine) {
      const outgoing = live(friends.outgoing(who.userId).map((r) => r.to));
      if (outgoing.length) {
        body += `${look.head(`Sent Requests (${outgoing.length})`)}<div class="list">${outgoing.map((account) => personRow(account,
          friendButton('cancel', account.userId, 'Cancel', 'grey xs', back))).join('')}</div>`;
      }
    }
    return page(ctx, 'Friends', body);
  }

  const DONE = {
    request: (r, name) => (r.became === 'friends' ? `You and ${name} are now friends!` : `Friend request sent to ${name}.`),
    accept: (r, name) => `You and ${name} are now friends!`,
    decline: (r, name) => `Ignored ${name}'s request.`,
    cancel: (r, name) => `Canceled your request to ${name}.`,
    remove: (r, name) => `${name} is no longer your friend.`,
  };

  async function friendAction(ctx, match) {
    if (ctx.method !== 'POST') return send(ctx, 405, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Method Not Allowed');
    if (!sameSite(ctx)) return send(ctx, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Do this from the app.');
    const who = accounts.fromRequest(ctx.req);
    const fields = await form(ctx);
    const back = safeBack(fields.get('back'), '/users/search');
    if (!who) return redirect(ctx, backTo(back, 'Sign in to the app first.'));
    const other = accounts.byUserId(String(fields.get('userId') || ''));
    if (!other) return redirect(ctx, backTo(back, 'No such player.'));
    const verb = match[1].toLowerCase();
    let result;
    if (verb === 'request') result = friends.request(who.userId, other.userId);
    else if (verb === 'accept') result = friends.accept(who.userId, other.userId);
    else if (verb === 'decline' || verb === 'cancel') result = friends.dropRequest(who.userId, other.userId);
    else result = friends.unfriend(who.userId, other.userId);
    if (result.error) return redirect(ctx, backTo(back, result.error));
    return redirect(ctx, backTo(back, DONE[verb](result, other.name), true));
  }

  function profilePage(ctx, match) {
    if (!wantsHtml(ctx) || ctx.method !== 'GET') return NEXT;
    const who = accounts.fromRequest(ctx.req);
    const person = accounts.profile(match[1]);
    if (!person) return nobody(ctx, 'Profile');
    const back = `/users/${person.userId}/profile`;
    const self = Boolean(who && who.userId === person.userId);
    const followed = follows.load();
    const friendList = live(friends.friendIds(person.userId));
    const tier = membership.tierOf(person.userId);
    let buttons = '';
    if (who && !self && !blocks.between(who.userId, person.userId)) {
      const status = friends.status(who.userId, person.userId);
      buttons += `<a class="b grey" href="/my/messages/?to=${encodeURIComponent(person.name)}">Message</a>`;
      if (tier) buttons += `<a class="b grey" href="/my/trades/new?with=${person.userId}">Trade</a>`;
      if (status === 'Friend') buttons += friendButton('remove', person.userId, 'Unfriend', 'grey', back);
      else if (status === 'FriendRequestSent') buttons += friendButton('cancel', person.userId, 'Pending', 'grey', back);
      else if (status === 'FriendRequestReceived') {
        buttons += friendButton('decline', person.userId, 'Ignore', 'grey', back) + friendButton('accept', person.userId, 'Accept', '', back);
      } else buttons += friendButton('request', person.userId, 'Add Friend', '', back);
    }
    const seen = seenOf(person);
    const joined = person.joinedAt ? new Date(person.joinedAt).toLocaleDateString('en-US', { year: 'numeric', month: 'numeric', day: 'numeric' }) : '';
    return page(ctx, person.name, `${look.note(ctx)}<div class="card"><div class="hello" style="margin:0">${look.face(person.userId, seen.kind)}`
      + `<div style="min-width:0"><h1>${escapeHtml(person.name)}</h1>${tier ? `<div class="sub">${escapeHtml(membership.status(person.userId).name)}</div>` : ''}${whereOf(seen)}</div></div>`
      + look.stats([['Friends', number(friendList.length)], ['Followers', number(live(follows.followers(person.userId, followed)).length)], ['Following', number(live(follows.following(person.userId, followed)).length)]])
      + `${buttons ? `<div class="btns even after">${buttons}</div>` : ''}</div>`
      + `${look.head('About', `/users/${person.userId}/inventory`, 'Inventory')}<div class="card"><div class="text">${person.bio ? escapeHtml(person.bio) : '<span class="sub">Nothing written yet.</span>'}</div></div>`
      + (friendList.length ? `${look.head(`Friends (${friendList.length})`, `/users/${person.userId}/friends`)}<div class="scroll">${friendList.slice(0, 30).map((account) => `<a class="friend" href="/users/${account.userId}/profile">`
        + `${look.face(account.userId, seenOf(account).kind)}<span>${escapeHtml(account.name)}</span></a>`).join('')}</div>` : '')
      + groupList(person.userId)
      + (joined ? `${look.head('Statistics')}<div class="card">${look.stats([['Join Date', joined]]).replace('class="stats"', 'class="stats" style="margin:0;padding:0;border:0"')}</div>` : ''));
  }

  // A profile's groups, as links.
  function groupList(userId) {
    const list = require('./groups').groupsOf(userId);
    if (!list.length) return '';
    return `${look.head(`Groups (${list.length})`)}<div class="list">${list.slice(0, 30).map(({ group, membership: member }) => `<a class="line" href="/groups/${group.id}">`
      + `${group.emblem ? `<img src="/group-thumbnail/image?groupId=${group.id}" alt="" loading="lazy">` : '<span class="ph"></span>'}`
      + `<span class="t"><b>${escapeHtml(group.name)}</b><span class="sub cut">${escapeHtml(member.role)}</span></span></a>`).join('')}</div>`;
  }

  function searchPage(ctx) {
    if (ctx.method !== 'GET') return NEXT;
    const who = accounts.fromRequest(ctx.req);
    const keyword = q(ctx, 'keyword').replace(/[^A-Za-z0-9_]/g, '').slice(0, 20);
    const found = keyword ? accounts.search(keyword, 40).filter((account) => !who || account.userId !== who.userId) : [];
    const back = `/users/search?keyword=${encodeURIComponent(keyword)}`;
    let body = `<h1>Players</h1>${look.note(ctx)}${look.search('/users/search', 'Find players', keyword, { max: 20 })}`;
    if (!keyword) body += look.empty('Type a name.');
    else if (!found.length) body += look.empty('Nobody found.');
    else {
      body += `<div class="list">${found.map((account) => {
        const status = who ? friends.status(who.userId, account.userId) : null;
        const button = status === 'NotFriend' && !blocks.between(who.userId, account.userId) ? friendButton('request', account.userId, 'Add Friend', 'grey xs', back)
          : status === 'FriendRequestReceived' ? friendButton('accept', account.userId, 'Accept', 'xs', back) : '';
        return personRow(account, button);
      }).join('')}</div>`;
    }
    return page(ctx, 'Players', body);
  }

  // --- Messages ------------------------------------------------------------------------------

  const when = (iso) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  // Who a message is from or to: 0 is the server itself (lib/messages.js), null a deleted account.
  const writer = (userId) => (userId === 0 ? { userId: 0, name: messages.SERVER_NAME } : accounts.byUserId(userId));

  function messagesPage(ctx) {
    const who = accounts.fromRequest(ctx.req);
    if (!who) return page(ctx, 'Messages', look.empty('Sign in to the app first.'));
    if (q(ctx, 'to') || q(ctx, 'compose')) return writePage(ctx, q(ctx, 'to'), q(ctx, 'subject'), q(ctx, 'replyto'));
    if (/^\d{1,12}$/.test(q(ctx, 'id'))) return readPage(ctx, who, q(ctx, 'id'));
    const folder = ['inbox', 'sent', 'archive'].includes(q(ctx, 'folder')) ? q(ctx, 'folder') : 'inbox';
    const result = messages.folder(who.userId, folder, q(ctx, 'page'), 20);
    let body = `<div class="head"><h1 style="margin:0">Messages</h1><a class="b grey xs" href="/my/messages/?compose=1">New Message</a></div>${look.note(ctx)}`
      + look.tabs([['inbox', 'Inbox'], ['sent', 'Sent'], ['archive', 'Archive']].map(([key, label]) => ({ key, label, href: `/my/messages/?folder=${key}` })), folder);
    if (!result.messages.length) body += look.empty(folder === 'inbox' ? 'No messages.' : folder === 'sent' ? 'Nothing sent yet.' : 'Nothing archived.');
    else {
      body += `<div class="list">${result.messages.map((m) => {
        const mine = m.from === who.userId;
        const other = writer(mine ? m.to : m.from);
        return `<a class="line${!mine && !m.read ? ' unread' : ''}" href="/my/messages/?id=${m.id}">${look.face(other ? other.userId : 0)}<span class="t"><b>${escapeHtml(other ? other.name : 'Deleted account')}</b>`
          + `<span class="cut">${escapeHtml(m.subject)}</span></span><span class="side sub">${escapeOwn(when(m.at))}</span></a>`;
      }).join('')}</div>`;
    }
    if (result.pages > 1) {
      const link = (n, label) => `<a class="b grey xs" href="/my/messages/?folder=${folder}&amp;page=${n}">${label}</a>`;
      body += `<div class="pages">${result.page > 1 ? link(result.page - 1, 'Newer') : '<span></span>'}<span>Page ${result.page} of ${result.pages}</span>`
        + `${result.page < result.pages ? link(result.page + 1, 'Older') : '<span></span>'}</div>`;
    }
    return page(ctx, 'Messages', body);
  }

  function readPage(ctx, who, id) {
    const m = messages.get(id, who.userId);
    if (!m) return page(ctx, 'Messages', look.empty('No such message.<br><br><a href="/my/messages/">Messages</a>'));
    if (m.to === who.userId && !m.read) messages.mark(m.id, who.userId, { read: true });
    const mine = m.from === who.userId;
    const other = writer(mine ? m.to : m.from);
    const name = other ? other.name : 'Deleted account';
    const subject = m.subject.startsWith('RE: ') ? m.subject : `RE: ${m.subject}`;
    let buttons = '<a class="b grey" href="/my/messages/">Back</a>';
    if (!mine && other) {
      buttons += `<form method="post" action="/my/messages/${m.id}/archive"><input type="hidden" name="archived" value="${m.archived ? '0' : '1'}">`
        + `<button class="b grey">${m.archived ? 'Move to Inbox' : 'Archive'}</button></form>`
        + (other.userId ? `<a class="b" href="/my/messages/?to=${encodeURIComponent(name)}&amp;subject=${encodeURIComponent(subject)}&amp;replyTo=${m.id}">Reply</a>` : '');
    }
    return page(ctx, m.subject, `${look.note(ctx)}<h1>${escapeHtml(m.subject)}</h1><div class="list"><div class="line">${look.face(other ? other.userId : 0)}<div class="t">`
      + `${other && other.userId ? `<a class="cut" href="/users/${other.userId}/profile">${escapeHtml(name)}</a>` : escapeHtml(name)}<div class="sub">${mine ? 'Sent' : 'Received'} ${escapeOwn(when(m.at))}</div></div></div>`
      + `<div class="line whole text">${escapeHtml(m.body)}</div></div><div class="btns even">${buttons}</div>`);
  }

  function writePage(ctx, to, subject, replyTo) {
    page(ctx, 'New Message', `<h1>New Message</h1>${look.note(ctx)}<form class="form card" method="post" action="/my/messages/send">`
      + `<label>To<input type="text" name="to" value="${escapeHtml(String(to || '').trim().slice(0, 20))}" maxlength="20" autocomplete="off"></label>`
      + `<label>Subject<input type="text" name="subject" value="${escapeHtml(String(subject || '').slice(0, 64))}" maxlength="64"></label>`
      + `<label>Message<textarea name="body" rows="8" maxlength="${messages.MAX_BODY}"></textarea></label>`
      + `<input type="hidden" name="replyTo" value="${/^\d{1,12}$/.test(String(replyTo || '')) ? replyTo : ''}">`
      + '<div class="btns even"><a class="b grey" href="/my/messages/">Cancel</a><button class="b">Send</button></div></form>');
  }

  async function sendMessage(ctx) {
    if (ctx.method !== 'POST') return send(ctx, 405, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Method Not Allowed');
    if (!sameSite(ctx)) return send(ctx, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Send it from the app.');
    const who = accounts.fromRequest(ctx.req);
    if (!who) return redirect(ctx, '/my/messages/');
    const fields = await form(ctx);
    const to = String(fields.get('to') || '').trim();
    const target = accounts.byName(to);
    const again = (text) => redirect(ctx, `/my/messages/?to=${encodeURIComponent(to || ' ')}&subject=${encodeURIComponent(fields.get('subject') || '')}&msg=${encodeURIComponent(text)}`);
    if (!target) return again(to ? `Nobody here is called "${to}".` : 'Who is it for?');
    const result = messages.send(who.userId, target.userId, fields.get('subject'), fields.get('body'), fields.get('replyTo'));
    if (result.error) return again(result.error);
    return redirect(ctx, `/my/messages/?folder=sent&ok=1&msg=${encodeURIComponent(`Sent to ${target.name}.`)}`);
  }

  async function archive(ctx, match) {
    if (ctx.method !== 'POST') return send(ctx, 405, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Method Not Allowed');
    if (!sameSite(ctx)) return send(ctx, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Do this from the app.');
    const who = accounts.fromRequest(ctx.req);
    if (!who) return redirect(ctx, '/my/messages/');
    const fields = await form(ctx);
    const result = messages.mark(match[1], who.userId, { archived: fields.get('archived') !== '0' });
    if (result.error) return redirect(ctx, `/my/messages/?msg=${encodeURIComponent(result.error)}`);
    return redirect(ctx, `/my/messages/?ok=1&msg=${encodeURIComponent(result.message.archived ? 'Archived.' : 'Moved to your inbox.')}`);
  }

  return {
    pageRoutes: [
      [/^users\/(\d{1,15})\/friends\/?$/i, friendsPage],
      [/^users\/friends\/(request|accept|decline|cancel|remove)\/?$/i, friendAction],
      [/^users\/(\d{1,15})\/profile\/?$/i, profilePage],
      [/^users\/search\/?$/i, searchPage],
      [/^my\/messages\/?$/i, (ctx) => (ctx.method === 'GET' ? messagesPage(ctx) : NEXT)],
      [/^my\/messages\/send\/?$/i, sendMessage],
      [/^my\/messages\/(\d{1,12})\/archive\/?$/i, archive],
    ],
  };
};
