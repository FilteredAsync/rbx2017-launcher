'use strict';

// Groups: yours, popular ones and a search; making one costs R$; a group's
// page with its shout, games, members, wall and what its admins can change
// (the server's lib/groupapi.js through /api/launcher/groups).

function groupEmblem(group, className) {
  const box = add(el('span', `group-emblem${className ? ` ${className}` : ''}`), el('span', 'avatar-letter', String(group.name || '?').charAt(0).toUpperCase()));
  if (group.emblem) {
    const img = el('img');
    img.alt = '';
    img.decoding = 'async';
    img.addEventListener('load', () => box.classList.add('has-picture'));
    img.addEventListener('error', () => img.remove());
    img.src = UI.NET + group.emblem;
    box.append(img);
  }
  return box;
}

function groupCard(group, line) {
  const name = el('span', 'group-card-name', group.name);
  name.title = group.name;
  return add(a(['group', { id: String(group.id) }], 'group-card'), groupEmblem(group), name, el('span', 'group-card-line', line || plural(group.memberCount, 'member', 'members')));
}

definePage('groups', {
  tab: null,
  async show(root, { q }) {
    const at = visit;
    const box = UI.input({ type: 'search', max: 50, value: q || '', placeholder: T('Find groups'), label: T('Find groups'), autocomplete: 'off' });
    const form = add(el('form', 'input-group'), box, el('button', 'btn btn-secondary btn-sm', T('Search')));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const wanted = box.value.trim();
      go('groups', wanted ? { q: wanted } : {});
    });
    const section = (title) => {
      const grid = add(el('div', 'group-grid'), UI.loadingState());
      const heading = el('h2', null, title);
      return { node: add(el('section', 'section'), heading, grid), grid, heading };
    };
    const fill = (grid, got, empty, line) => {
      const groups = got.data.groups || [];
      grid.replaceChildren(...(groups.length ? groups.slice(0, 48).map((group) => groupCard(group, line ? line(group) : null)) : [UI.emptyState(got.ok ? empty : got.error)]));
    };
    const results = q ? section(T('Results')) : null;
    const mine = me ? section(T('My Groups')) : null;
    const popular = section(T('Popular'));
    let cost = 100;
    root.replaceChildren(add(el('div', 'page-head'), el('h1', null, T('Groups')), form, me ? button(T('Create Group'), 'btn-secondary btn-sm', () => createGroup(cost)) : null));
    add(root, results && results.node, mine && mine.node, popular.node);
    const [found, own, all] = await Promise.all([
      results ? ask(api.groups('GET', `groups?search=${encodeURIComponent(q.replace(/[^0-9A-Za-z_ '.&!-]/g, '').slice(0, 50))}`)) : null,
      mine ? ask(api.groups('GET', 'groups/mine')) : null, ask(api.groups('GET', 'groups'))]);
    if (at !== visit) return;
    if (results) fill(results.grid, found, T('No groups found.'));
    if (mine) {
      fill(mine.grid, own, T('You are not in any groups yet.'), (group) => group.mine && group.mine.role);
      if (own.ok) mine.heading.textContent = T('My Groups ({0})', (own.data.groups || []).length);
      cost = own.data.cost || cost;
    }
    fill(popular.grid, all, T('No groups yet.'));
  },
});

function createGroup(cost) {
  const name = UI.input({ max: 50 });
  const description = UI.input({ rows: 5, max: 1000 });
  const open = UI.checkLine(T('Anyone can join'), true);
  const error = UI.errorLine();
  const form = add(el('form', 'form'), UI.field(T('Name'), name), UI.field(T('Description'), description), open, error);
  const make = button(T('Create for R$ {0}', number(cost)), 'btn-green', async () => {
    make.disabled = true;
    const result = await ask(api.groups('POST', 'groups', { name: name.value, description: description.value, public: open.box.checked }));
    make.disabled = false;
    if (!result.ok) { error.say(result.error, name); return; }
    UI.closeDialog();
    setBalance(result.data.balance);
    go('group', { id: String(result.data.group.id) });
  });
  form.addEventListener('submit', (event) => { event.preventDefault(); make.click(); });
  UI.openDialog({ title: T('Create Group'), body: form, buttons: [make, button(T('Cancel'), 'btn-secondary', UI.closeDialog)] });
}

definePage('group', {
  tab: null,
  left: 'groups',
  async show(root, { id, tab }) {
    const at = visit;
    this.root = root;
    this.id = String(id);
    this.section = tab || 'about';
    this.role = 0;
    this.page = 1;
    root.replaceChildren(UI.loadingState());
    const got = await ask(api.groups('GET', `groups/${this.id}`));
    if (at !== visit) return;
    if (got.ok) this.draw(got.data.group); else root.replaceChildren(UI.emptyState(got.error));
  },

  // Everything that changes the group answers with it as it is now.
  async act(route, body, done) {
    const at = visit;
    const result = await ask(api.groups('POST', `groups/${this.id}/${route}`, body || {}));
    if (!result.ok) { feedback(result.error); return null; }
    if (done) feedback(typeof done === 'function' ? done(result.data) : done, true);
    if (at !== visit) return result.data;
    if (result.data.group) this.draw(result.data.group); else go('groups', {}, { replace: true });
    return result.data;
  },
  async sure(title, text, yes, then) {
    if (await UI.confirmBox({ title, text, yes, className: 'btn-primary' })) then();
  },

  draw(group) {
    const stats = add(el('ul', 'profile-stats'), add(el('li'), el('span', 'stat-label', T('Members')), el('span', 'stat-count', short(group.memberCount))),
      group.mine ? add(el('li'), el('span', 'stat-label', T('Rank')), el('span', 'stat-count', group.mine.role)) : null);
    const words = add(el('div', 'group-words'), el('h1', null, group.name),
      add(el('p', 'group-by'), Lang.fill(T('By {0}'), group.owner.userId ? a(['profile', { id: String(group.owner.userId) }], null, group.owner.name) : group.owner.name)), stats);
    const actions = el('div', 'profile-actions');
    if (!me) actions.append(button(group.public ? T('Join Group') : T('Ask to Join'), 'btn-green', () => openSignIn('signup')));
    else if (group.mine) {
      if (!(group.canOwn && group.owner.userId)) actions.append(button(T('Leave Group'), 'btn-secondary', () => this.sure(T('Leave Group'), T('Leave {0}?', group.name), T('Leave'), () => this.act('leave', {}, T('You left {0}.', group.name)))));
    } else if (group.requested) actions.append(button(T('Cancel Request'), 'btn-secondary', () => this.act('leave', {}, T('Request taken back.'))));
    else actions.append(button(group.public ? T('Join Group') : T('Ask to Join'), 'btn-green', () => this.act('join', {}, (d) => (d.requested ? T('Asked to join.') : T('You joined {0}.', group.name)))));

    const card = add(el('section', 'section-content group-head'), groupEmblem(group, 'big'), words, actions);
    if (group.shout) {
      card.append(add(el('div', 'group-shout'), UI.avatarPicture(group.shout.by.userId, group.shout.by.name),
        add(el('div'), el('p', null, group.shout.text), el('span', 'text-secondary', `${group.shout.by.name}, ${UI.whenText(group.shout.at, true)}`))));
    }
    const entries = [['about', T('About')], ['members', T('Members')], ['wall', T('Wall')]];
    if (group.canManage || group.isAdmin) entries.push(['manage', T('Manage'), group.requestCount]);
    const drawn = new Set();
    const tabs = UI.pageTabs(entries, (key, panel) => {
      this.section = key;
      if (drawn.has(key)) return;
      drawn.add(key);
      this[key](panel, group);
    });
    this.root.replaceChildren(card, tabs.bar, ...Object.values(tabs.panels));
    tabs.select(this.section);
  },

  about(panel, group) {
    panel.append(add(el('section', 'section'), el('h2', null, T('Description')), add(el('div', 'section-content'), el('p', `about-text${group.description ? '' : ' text-secondary'}`, group.description || T('No description.')),
      group.imported ? null : el('p', 'text-secondary', T('Made {0}', UI.dayText(group.created))))));
    if (!group.games || !group.games.length) return;
    panel.append(add(el('section', 'section'), el('h2', null, T('Games')), UI.gameGrid(group.games.map((game) => listedGame(game.placeId) || game))));
  },

  members(panel, group) {
    const filter = UI.select([['0', T('All members ({0})', group.memberCount)], ...group.roles.slice().reverse().map((role) => [String(role.id), `${role.name} (${role.count})`])], String(this.role), T('Rank'),
      (value) => { this.role = Number(value) || 0; this.page = 1; load(); });
    const grid = el('div', 'person-grid');
    const pages = el('div');
    add(panel, add(el('div', 'container-header'), el('h2', null, T('Members')), add(el('div', 'member-filter'), filter)), grid, pages);
    const load = async () => {
      grid.replaceChildren(UI.loadingState());
      pages.replaceChildren();
      const got = await ask(api.groups('GET', `groups/${this.id}/members?role=${this.role}&page=${this.page}`));
      if (!grid.isConnected) return;
      const list = got.data.members || [];
      if (!list.length) { grid.replaceChildren(UI.emptyState(got.ok ? T('Nobody here.') : got.error)); return; }
      const rank = group.canOwn ? 256 : group.mine ? group.mine.rank : 0;
      grid.replaceChildren(...list.map((member) => this.member(group, member, rank)));
      if (got.data.pages > 1) pages.append(UI.pager(got.data.page || this.page, got.data.pages, (to) => { this.page = to; load(); }));
    };
    load();
  },
  member(group, member, myRank) {
    if (!group.canManage || !me || isMe(member) || member.rank >= myRank || member.userId === group.owner.userId) return personCard(member, [], member.role);
    const pick = UI.select(group.roles.filter((role) => role.rank < Math.min(myRank, 255)).map((role) => [String(role.id), role.name]), String(member.roleId), T('{0}’s rank', member.name),
      (value) => this.act(`members/${member.userId}/rank`, { roleId: Number(value) }, T('{0} is now {1}.', member.name, pick.selectedOptions[0].textContent)));
    pick.classList.add('rank-pick');
    return personCard(member, [pick, button(T('Remove'), 'btn-secondary btn-sm', () => this.sure(T('Remove Member'), T('Remove {0} from {1}?', member.name, group.name), T('Remove'), () => this.act(`members/${member.userId}/kick`, {}, T('Removed {0}.', member.name))))], member.role);
  },

  async wall(panel, group) {
    if (group.mine) {
      const text = UI.input({ rows: 3, max: 500, placeholder: T('Say something'), label: T('Say something') });
      const post = el('button', 'btn btn-secondary btn-sm', T('Post'));
      const form = add(el('form', 'section-content form wall-form'), text, add(el('div', 'form-buttons'), post));
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!text.value.trim()) return;
        post.disabled = true;
        await this.act('wall', { text: text.value });
        post.disabled = false;
      });
      panel.append(form);
    }
    const list = add(el('ul', 'stack-list'), UI.loadingState());
    panel.append(list);
    const got = await ask(api.groups('GET', `groups/${this.id}/wall`));
    const posts = got.data.posts || [];
    list.replaceChildren(...posts.map((post) => add(el('li', 'wall-post'), UI.avatarPicture(post.from.userId, post.from.name),
      add(el('div', 'post-words'), a(['profile', { id: String(post.from.userId) }], 'text-link', post.from.name), el('p', 'about-text', post.text), el('span', 'text-secondary', UI.whenText(post.at, true))),
      post.canDelete ? UI.moreMenu([[T('Delete'), () => this.act(`wall/${post.id}/delete`, {}, T('Post deleted.'))]]) : null)));
    if (!posts.length) panel.append(UI.emptyState(got.ok ? T('No posts yet.') : got.error));
  },

  manage(panel, group) {
    const part = (title) => {
      const box = el('div', 'section-content form');
      panel.append(add(el('section', 'section'), el('h2', null, title), box));
      return box;
    };
    if (group.canManage) {
      const shout = UI.input({ max: 255, value: group.shout ? group.shout.text : '', label: T('Shout') });
      const form = add(el('form', 'input-group'), shout, el('button', 'btn btn-secondary', T('Group Shout')));
      form.addEventListener('submit', (event) => { event.preventDefault(); this.act('shout', { text: shout.value }, T('Shout updated.')); });
      part(T('Shout')).append(form);
      if (!group.public || group.requestCount) {
        const grid = add(el('div', 'person-grid halves'), UI.loadingState());
        panel.append(add(el('section', 'section'), el('h2', null, T('Requests')), grid));
        ask(api.groups('GET', `groups/${this.id}/requests`)).then((got) => {
          const requests = got.data.requests || [];
          if (!requests.length) { grid.replaceChildren(UI.emptyState(got.ok ? T('Nobody is waiting.') : got.error)); return; }
          grid.replaceChildren(...requests.map((person) => personCard(person, [
            button(T('Decline'), 'btn-secondary btn-sm', () => this.act(`requests/${person.userId}/decline`, {}, T('Declined.'))),
            button(T('Accept'), 'btn-primary btn-sm', () => this.act(`requests/${person.userId}/accept`, {}, T('{0} joined.', person.name)))])));
        });
      }
    }
    if (group.canOwn) {
      const description = UI.input({ rows: 5, max: 1000, value: group.description || '' });
      const open = UI.checkLine(T('Anyone can join'), group.public);
      add(part(T('Settings')), UI.field(T('Description'), description), open, add(el('div', 'form-buttons'), button(T('Save'), 'btn-secondary btn-sm', () => this.act('settings', { description: description.value, public: open.box.checked }, T('Saved.')))));

      const file = el('input', 'hidden');
      file.type = 'file';
      file.accept = 'image/png,image/jpeg';
      file.addEventListener('change', () => this.upload(file.files && file.files[0]));
      add(part(T('Picture')), add(el('div', 'button-row'), groupEmblem(group), file, button(T('Upload Picture'), 'btn-secondary btn-sm', () => file.click()),
        group.emblem ? button(T('Remove Picture'), 'btn-secondary btn-sm', () => this.act('emblem/remove', {}, T('Picture removed.'))) : null));
      this.ranks(part(T('Ranks')), group);
      if (group.owner.userId) {
        const who = UI.input({ max: 20, placeholder: T('Member name'), label: T('Member name') });
        add(part(T('Owner')), add(el('div', 'input-group'), who, button(T('Give Group Away'), 'btn-secondary', () => this.giveAway(group, who.value.trim()))));
      }
    }
    if (group.isAdmin && !group.canOwn && group.emblem) add(part(T('Server Admin')), add(el('div', 'button-row'), button(T('Remove Picture'), 'btn-secondary btn-sm', () => this.act('emblem/remove', {}, T('Picture removed.')))));
    if (group.isAdmin || (group.canOwn && group.owner.userId && group.memberCount === 1)) {
      panel.append(button(T('Delete Group'), 'btn-secondary btn-sm danger', () => this.sure(T('Delete Group'), T('Delete {0} for good? Its members, wall and ranks go with it.', group.name), T('Delete'), () => this.act('delete', {}, T('Group deleted.')))));
    }
  },
  async upload(chosen) {
    if (!chosen) return;
    if (chosen.size > 1024 * 1024) { feedback(T('Pictures can be up to 1 MB.')); return; }
    const at = visit;
    const result = await ask(api.groupEmblem(this.id, new Uint8Array(await chosen.arrayBuffer())));
    feedback(result.ok ? T('Picture changed.') : result.error, result.ok);
    if (result.ok && at === visit) this.draw(result.data.group);
  },
  ranks(box, group) {
    const rows = [];
    const list = el('div', 'rank-list');
    const row = (role) => {
      const name = UI.input({ max: 50, placeholder: T('Rank name'), label: T('Rank name'), value: role.name || '' });
      const level = UI.input({ type: 'number', placeholder: '1-254', label: T('Rank number'), value: role.rank || '' });
      level.min = '1';
      level.max = '254';
      const entry = { id: role.id || 0, name, level };
      rows.push(entry);
      const line = add(el('div', 'rank-row'), name, level, button(T('Remove'), 'btn-secondary btn-sm', () => { rows.splice(rows.indexOf(entry), 1); line.remove(); }));
      list.append(line);
    };
    for (const role of group.roles) if (role.rank < 255) row(role);
    add(box, list, add(el('div', 'form-buttons'), button(T('Add Rank'), 'btn-secondary btn-sm', () => row({})),
      button(T('Save'), 'btn-secondary btn-sm', () => this.act('roles', { roles: rows.map((r) => ({ id: r.id, name: r.name.value, rank: Number(r.level.value) })) }, T('Ranks saved.')))));
  },
  async giveAway(group, typed) {
    if (!typed) return;
    let member = null;
    for (let page = 1, pages = 1; page <= pages && !member; page++) {
      const got = await ask(api.groups('GET', `groups/${this.id}/members?page=${page}`));
      if (!got.ok) { feedback(got.error); return; }
      pages = got.data.pages || 1;
      member = got.data.members.find((m) => m.name.toLowerCase() === typed.toLowerCase());
    }
    if (!member) { feedback(T('{0} is not in the group.', typed)); return; }
    this.sure(T('Give Group Away'), T('Give {0} to {1}? You can’t undo this yourself.', group.name, member.name), T('Give Away'), () => this.act('transfer', { userId: member.userId }, T('{0} owns {1} now.', member.name, group.name)));
  },
});
