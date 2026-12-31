'use strict';

// The Android app's Groups pages (More > Groups opens my/groups; its search
// opens search/groups?keyword=): plain HTML and forms on m.<domain> with the
// app's session cookie (lib/mobile.js). Rules: lib/groups.js. Ranks, roles,
// emblems and settings are changed on the launcher or the website.
//
//   GET  my/groups                      your groups, search, Create
//   GET  search/groups?keyword=         groups by name
//   GET  groups/<id>[/<name>]           a group (web views only; the engine's groups/<id> goes on)
//   GET  groups/<id>/members?page=
//   GET  groups/create                  POST groups/create  name, description, public
//   POST groups/<id>/join | leave | wall (text) | shout (text) | requests (userId, accept=1|0)

const accounts = require('./accounts');
const groups = require('./groups');
const look = require('./mobilelook');

const { escapeHtml, escapeOwn, number } = look;

module.exports = function mobileGroups({ page, send, q, redirect, wantsHtml, sameSite, form, backTo, NEXT }) {
  const nameOf = (userId) => {
    const found = accounts.byUserId(userId);
    return found ? found.name : 'Deleted account';
  };
  const ownerName = (g) => (g.owner ? `<a href="/users/${g.owner}/profile">${escapeHtml(nameOf(g.owner))}</a>` : escapeHtml(groups.WEBSITE));
  const emblem = (g) => (g.emblem ? `<img src="/group-thumbnail/image?groupId=${g.id}&amp;v=${Date.parse(g.emblem.at).toString(36)}" alt="" loading="lazy">` : '<span class="ph"></span>');
  const when = (iso) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  };
  const members = (g) => `${number(g.members.length)} ${g.members.length === 1 ? 'member' : 'members'}`;

  function groupRow(g, extra = '') {
    return `<a class="line" href="/groups/${g.id}">${emblem(g)}<span class="t"><b>${escapeHtml(g.name)}</b>`
      + `<span class="sub cut">${extra ? `${escapeHtml(extra)} · ` : ''}${members(g)}</span></span></a>`;
  }
  const groupRows = (list) => `<div class="list">${list.join('')}</div>`;
  const searchBox = (keyword = '') => look.search('/search/groups', 'Find groups', keyword);

  function myGroups(ctx) {
    if (ctx.method !== 'GET') return NEXT;
    const who = accounts.fromRequest(ctx.req);
    let body = `<div class="head"><h1 style="margin:0">Groups</h1>${who ? '<a class="b grey xs" href="/groups/create">Create Group</a>' : ''}</div>${look.note(ctx)}${searchBox()}`;
    if (!who) return page(ctx, 'Groups', body + look.empty('Sign in to the app to join groups.'));
    const mine = groups.groupsOf(who.userId);
    body += look.head('My Groups') + (mine.length ? groupRows(mine.map(({ group, membership }) => groupRow(group, membership.role))) : look.empty('You are not in any groups yet.'));
    const popular = groups.search('', 10).filter((g) => !groups.memberOf(g, who.userId));
    if (popular.length) body += look.head('Popular') + groupRows(popular.map((g) => groupRow(g)));
    return page(ctx, 'Groups', body);
  }

  function searchPage(ctx) {
    if (ctx.method !== 'GET') return NEXT;
    const keyword = q(ctx, 'keyword').slice(0, 50);
    const found = groups.search(keyword, 40);
    return page(ctx, 'Groups', `<h1>Groups</h1>${searchBox(keyword)}${found.length ? groupRows(found.map((g) => groupRow(g))) : look.empty('No groups found.')}`);
  }

  function action(path, label, kind, fields = '') {
    return `<form method="post" action="${path}">${fields}<button class="b ${kind}">${label}</button></form>`;
  }

  // Somebody's words with their picture: the shout and the wall.
  const said = (userId, text, at) => `<div class="line" style="align-items:flex-start"><a href="/users/${userId}/profile">${look.face(userId)}</a><div class="t"><a class="cut" href="/users/${userId}/profile">${escapeHtml(nameOf(userId))}</a>`
    + `<div class="text">${escapeHtml(text)}</div><div class="sub">${escapeOwn(when(at))}</div></div></div>`;

  function groupPage(ctx, match) {
    if (!wantsHtml(ctx) || ctx.method !== 'GET') return NEXT;
    const g = groups.get(match[1]);
    if (!g) return page(ctx, 'Groups', look.empty('No such group.<br><br><a href="/my/groups">Groups</a>'));
    const who = accounts.fromRequest(ctx.req);
    const mine = who ? groups.membership(g.id, who.userId) : null;
    const manage = Boolean(who && groups.canManage(g, who.userId));
    const base = `/groups/${g.id}`;
    let buttons = `<a class="b grey" href="${base}/members">Members</a>`;
    if (who) {
      if (mine) {
        if (g.owner !== who.userId) buttons += action(`${base}/leave`, 'Leave Group', 'grey');
      } else if (g.requests.some((r) => r.userId === who.userId)) {
        buttons += action(`${base}/leave`, 'Cancel Request', 'grey');
      } else buttons += action(`${base}/join`, g.public ? 'Join Group' : 'Ask to Join', '');
    }
    let body = `${look.note(ctx)}<div class="list"><div class="line big">${emblem(g)}<div class="t"><h1 style="margin:0;font-size:24px">${escapeHtml(g.name)}</h1>`
      + `<div class="sub">By ${look.gap(ownerName(g))}</div><div class="sub">${members(g)}${mine ? ` · Rank: ${escapeHtml(mine.role)}` : ''}</div></div></div>`
      + `<div class="line whole"><div class="btns even" style="margin-top:-3px">${buttons}</div></div></div>`;
    if (g.shout || manage) {
      body += `${look.head('Shout')}<div class="list">${g.shout ? said(g.shout.by, g.shout.text, g.shout.at) : ''}`
        + (manage ? `<form class="line whole form" method="post" action="${base}/shout"><input type="text" name="text" maxlength="${groups.MAX_SHOUT}" value="${escapeHtml(g.shout ? g.shout.text : '')}" placeholder="Enter your shout"><div class="btns"><button class="b grey">Group Shout</button></div></form>` : '')
        + '</div>';
    }
    if (g.description) body += `${look.head('Description')}<div class="card text">${escapeHtml(g.description)}</div>`;
    if (manage && g.requests.length) {
      const answer = (r, accept) => action(`${base}/requests`, accept ? 'Accept' : 'Decline', accept ? 'xs' : 'grey xs', `<input type="hidden" name="userId" value="${r.userId}"><input type="hidden" name="accept" value="${accept ? 1 : 0}">`);
      body += `${look.head(`Requests (${g.requests.length})`)}<div class="list">${g.requests.slice(0, 30).map((r) => `<div class="line">${look.face(r.userId)}<div class="t"><a class="cut" href="/users/${r.userId}/profile">${escapeHtml(nameOf(r.userId))}</a></div>`
        + `<div class="side">${answer(r, false)}${answer(r, true)}</div></div>`).join('')}</div>`;
    }
    const posts = g.wall.slice(-20).reverse();
    body += look.head('Wall');
    if (mine || posts.length) {
      body += '<div class="list">';
      if (mine) body += `<form class="line whole form" method="post" action="${base}/wall"><textarea name="text" rows="3" maxlength="${groups.MAX_POST}" placeholder="Say something..."></textarea><div class="btns"><button class="b grey">Post</button></div></form>`;
      body += `${posts.map((p) => said(p.from, p.text, p.at)).join('')}</div>`;
    } else body += look.empty('No posts yet.');
    return page(ctx, g.name, body);
  }

  function membersPage(ctx, match) {
    if (ctx.method !== 'GET') return NEXT;
    const g = groups.get(match[1]);
    if (!g) return page(ctx, 'Groups', look.empty('No such group.'));
    const list = g.members.map((m) => ({ m, role: groups.roleOf(g, m.roleId) || groups.lowestRole(g) }))
      .sort((a, b) => b.role.rank - a.role.rank || nameOf(a.m.userId).localeCompare(nameOf(b.m.userId)));
    const per = 40;
    const pages = Math.max(1, Math.ceil(list.length / per));
    const n = Math.min(pages, Math.max(1, Math.floor(Number(q(ctx, 'page'))) || 1));
    const link = (to, label) => `<a class="b grey xs" href="/groups/${g.id}/members?page=${to}">${label}</a>`;
    let body = `<h1><a href="/groups/${g.id}">${escapeHtml(g.name)}</a></h1>${look.head(`Members (${number(list.length)})`)}`;
    if (!list.length) body += look.empty('No members yet.');
    else {
      body += `<div class="list">${list.slice((n - 1) * per, n * per).map(({ m, role }) => `<a class="line" href="/users/${m.userId}/profile">`
        + `${look.face(m.userId)}<span class="t"><b>${escapeHtml(nameOf(m.userId))}</b><span class="sub cut">${escapeHtml(role.name)}</span></span></a>`).join('')}</div>`;
    }
    if (pages > 1) body += `<div class="pages">${n > 1 ? link(n - 1, 'Back') : '<span></span>'}<span>Page ${n} of ${pages}</span>${n < pages ? link(n + 1, 'Next') : '<span></span>'}</div>`;
    return page(ctx, g.name, body);
  }

  function createPage(ctx) {
    const who = accounts.fromRequest(ctx.req);
    if (!who) return page(ctx, 'Create Group', look.empty('Sign in to the app first.'));
    return page(ctx, 'Create Group', `<h1>Create a Group</h1>${look.note(ctx)}<form class="form card" method="post" action="/groups/create">`
      + `<label>Name<input type="text" name="name" maxlength="${groups.MAX_NAME}" value="${escapeHtml(q(ctx, 'name').slice(0, groups.MAX_NAME))}"></label>`
      + `<label>Description<textarea name="description" rows="4" maxlength="${groups.MAX_DESCRIPTION}"></textarea></label>`
      + '<label><input type="checkbox" name="public" value="1" checked> Anyone can join</label>'
      + `<button class="b green">Create for R$ ${groups.COST}</button></form><p class="sub">Add a picture from the launcher or the website.</p>`);
  }

  async function post(ctx, match) {
    if (ctx.method !== 'POST') return send(ctx, 405, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Method Not Allowed');
    if (!sameSite(ctx)) return send(ctx, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Do this from the app.');
    const who = accounts.fromRequest(ctx.req);
    const fields = await form(ctx);
    if (match[1] === 'create') {
      if (!who) return redirect(ctx, '/my/groups');
      const result = groups.create(who.userId, { name: fields.get('name'), description: fields.get('description'), public: fields.get('public') === '1' });
      if (result.error) return redirect(ctx, backTo(`/groups/create?name=${encodeURIComponent(fields.get('name') || '')}`, result.error));
      return redirect(ctx, backTo(`/groups/${result.group.id}`, `Made ${result.group.name}.`, true));
    }
    const base = `/groups/${match[1]}`;
    if (!who) return redirect(ctx, backTo(base, 'Sign in to the app first.'));
    const verb = match[2];
    let result;
    let done = '';
    if (verb === 'join') {
      result = groups.join(match[1], who.userId);
      done = result.requested ? 'Asked to join.' : 'Joined.';
    } else if (verb === 'leave') {
      result = groups.leave(match[1], who.userId);
      done = 'Left the group.';
    } else if (verb === 'wall') {
      result = groups.post(match[1], who.userId, fields.get('text'));
      done = 'Posted.';
    } else if (verb === 'shout') {
      result = groups.setShout(match[1], who.userId, fields.get('text'));
      done = 'Shout updated.';
    } else {
      result = groups.answerRequest(match[1], who.userId, Number(fields.get('userId')), fields.get('accept') === '1');
      done = fields.get('accept') === '1' ? 'Accepted.' : 'Declined.';
    }
    return redirect(ctx, result.error ? backTo(base, result.error) : backTo(base, done, true));
  }

  return {
    pageRoutes: [
      [/^my\/groups\/?$/i, myGroups],
      [/^search\/groups\/?$/i, searchPage],
      [/^groups\/create\/?$/i, (ctx) => (ctx.method === 'GET' ? createPage(ctx) : post(ctx, ['', 'create']))],
      [/^groups\/(\d{1,15})\/members\/?$/i, membersPage],
      [/^groups\/(\d{1,15})\/(join|leave|wall|shout|requests)\/?$/i, post],
      [/^groups\/(\d{1,15})(?:\/[^/]*)?\/?$/i, groupPage],
    ],
  };
};
