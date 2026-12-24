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
    const box = UI.input({ type: 'search', max: 50, value: q || '', placeholder: 'Find groups', label: 'Find groups', autocomplete: 'off' });
    const form = add(el('form', 'input-group'), box, el('button', 'btn btn-secondary btn-sm', 'Search'));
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
    const results = q ? section('Results') : null;
    const mine = me ? section('My Groups') : null;
    const popular = section('Popular');
    let cost = 100;
    root.replaceChildren(add(el('div', 'page-head'), el('h1', null, 'Groups'), form, me ? button('Create Group', 'btn-secondary btn-sm', () => createGroup(cost)) : null));
    add(root, results && results.node, mine && mine.node, popular.node);
    const [found, own, all] = await Promise.all([
      results ? ask(api.groups('GET', `groups?search=${encodeURIComponent(q.replace(/[^0-9A-Za-z_ '.&!-]/g, '').slice(0, 50))}`)) : null,
      mine ? ask(api.groups('GET', 'groups/mine')) : null, ask(api.groups('GET', 'groups'))]);
    if (at !== visit) return;
    if (results) fill(results.grid, found, 'No groups found.');
    if (mine) {
      fill(mine.grid, own, 'You are not in any groups yet.', (group) => group.mine && group.mine.role);
      if (own.ok) mine.heading.textContent = `My Groups (${(own.data.groups || []).length})`;
      cost = own.data.cost || cost;
    }
    fill(popular.grid, all, 'No groups yet.');
  },
});

function createGroup(cost) {
  const name = UI.input({ max: 50 });
  const description = UI.input({ rows: 5, max: 1000 });
  const open = UI.checkLine('Anyone can join', true);
  const error = UI.errorLine();
  const form = add(el('form', 'form'), UI.field('Name', name), UI.field('Description', description), open, error);
  const make = button(`Create for R$ ${number(cost)}`, 'btn-green', async () => {
    make.disabled = true;
    const result = await ask(api.groups('POST', 'groups', { name: name.value, description: description.value, public: open.box.checked }));
    make.disabled = false;
    if (!result.ok) { error.say(result.error, name); return; }
    UI.closeDialog();
    setBalance(result.data.balance);
    go('group', { id: String(result.data.group.id) });
  });
  form.addEventListener('submit', (event) => { event.preventDefault(); make.click(); });
  UI.openDialog({ title: 'Create Group', body: form, buttons: [make, button('Cancel', 'btn-secondary', UI.closeDialog)] });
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
    const stats = add(el('ul', 'profile-stats'), add(el('li'), el('span', 'stat-label', 'Members'), el('span', 'stat-count', short(group.memberCount))),
      group.mine ? add(el('li'), el('span', 'stat-label', 'Rank'), el('span', 'stat-count', group.mine.role)) : null);
    const words = add(el('div', 'group-words'), el('h1', null, group.name),
      add(el('p', 'group-by'), 'By ', group.owner.userId ? a(['profile', { id: String(group.owner.userId) }], null, group.owner.name) : group.owner.name), stats);
    const actions = el('div', 'profile-actions');
    if (!me) actions.append(button(group.public ? 'Join Group' : 'Ask to Join', 'btn-green', () => openSignIn('signup')));
    else if (group.mine) {
      if (!(group.canOwn && group.owner.userId)) actions.append(button('Leave Group', 'btn-secondary', () => this.sure('Leave Group', `Leave ${group.name}?`, 'Leave', () => this.act('leave', {}, `You left ${group.name}.`))));
    } else if (group.requested) actions.append(button('Cancel Request', 'btn-secondary', () => this.act('leave', {}, 'Request taken back.')));
    else actions.append(button(group.public ? 'Join Group' : 'Ask to Join', 'btn-green', () => this.act('join', {}, (d) => (d.requested ? 'Asked to join.' : `You joined ${group.name}.`))));

    const card = add(el('section', 'section-content group-head'), groupEmblem(group, 'big'), words, actions);
    if (group.shout) {
      card.append(add(el('div', 'group-shout'), UI.avatarPicture(group.shout.by.userId, group.shout.by.name),
        add(el('div'), el('p', null, group.shout.text), el('span', 'text-secondary', `${group.shout.by.name}, ${UI.whenText(group.shout.at, true)}`))));
    }
    const entries = [['about', 'About'], ['members', 'Members'], ['wall', 'Wall']];
    if (group.canManage || group.isAdmin) entries.push(['manage', 'Manage', group.requestCount]);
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
    panel.append(add(el('section', 'section'), el('h2', null, 'Description'), add(el('div', 'section-content'), el('p', `about-text${group.description ? '' : ' text-secondary'}`, group.description || 'No description.'),
      group.imported ? null : el('p', 'text-secondary', `Made ${UI.dayText(group.created)}`))));
    if (!group.games || !group.games.length) return;
    panel.append(add(el('section', 'section'), el('h2', null, 'Games'), UI.gameGrid(group.games.map((game) => listedGame(game.placeId) || game))));
  },

  members(panel, group) {
    const filter = UI.select([['0', `All members (${group.memberCount})`], ...group.roles.slice().reverse().map((role) => [String(role.id), `${role.name} (${role.count})`])], String(this.role), 'Rank',
      (value) => { this.role = Number(value) || 0; this.page = 1; load(); });
    const grid = el('div', 'person-grid');
    const pages = el('div');
    add(panel, add(el('div', 'container-header'), el('h2', null, 'Members'), add(el('div', 'member-filter'), filter)), grid, pages);
    const load = async () => {
      grid.replaceChildren(UI.loadingState());
      pages.replaceChildren();
      const got = await ask(api.groups('GET', `groups/${this.id}/members?role=${this.role}&page=${this.page}`));
      if (!grid.isConnected) return;
      const list = got.data.members || [];
      if (!list.length) { grid.replaceChildren(UI.emptyState(got.ok ? 'Nobody here.' : got.error)); return; }
      const rank = group.canOwn ? 256 : group.mine ? group.mine.rank : 0;
      grid.replaceChildren(...list.map((member) => this.member(group, member, rank)));
      if (got.data.pages > 1) pages.append(UI.pager(got.data.page || this.page, got.data.pages, (to) => { this.page = to; load(); }));
    };
    load();
  },
  member(group, member, myRank) {
    if (!group.canManage || !me || isMe(member) || member.rank >= myRank || member.userId === group.owner.userId) return personCard(member, [], member.role);
    const pick = UI.select(group.roles.filter((role) => role.rank < Math.min(myRank, 255)).map((role) => [String(role.id), role.name]), String(member.roleId), `${member.name}’s rank`,
      (value) => this.act(`members/${member.userId}/rank`, { roleId: Number(value) }, `${member.name} is now ${pick.selectedOptions[0].textContent}.`));
    pick.classList.add('rank-pick');
    return personCard(member, [pick, button('Remove', 'btn-secondary btn-sm', () => this.sure('Remove Member', `Remove ${member.name} from ${group.name}?`, 'Remove', () => this.act(`members/${member.userId}/kick`, {}, `Removed ${member.name}.`)))], member.role);
  },

  async wall(panel, group) {
    if (group.mine) {
      const text = UI.input({ rows: 3, max: 500, placeholder: 'Say something', label: 'Say something' });
      const post = el('button', 'btn btn-secondary btn-sm', 'Post');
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
      post.canDelete ? UI.moreMenu([['Delete', () => this.act(`wall/${post.id}/delete`, {}, 'Post deleted.')]]) : null)));
    if (!posts.length) panel.append(UI.emptyState(got.ok ? 'No posts yet.' : got.error));
  },

  manage(panel, group) {
    const part = (title) => {
      const box = el('div', 'section-content form');
      panel.append(add(el('section', 'section'), el('h2', null, title), box));
      return box;
    };
    if (group.canManage) {
      const shout = UI.input({ max: 255, value: group.shout ? group.shout.text : '', label: 'Shout' });
      const form = add(el('form', 'input-group'), shout, el('button', 'btn btn-secondary', 'Group Shout'));
      form.addEventListener('submit', (event) => { event.preventDefault(); this.act('shout', { text: shout.value }, 'Shout updated.'); });
      part('Shout').append(form);
      if (!group.public || group.requestCount) {
        const grid = add(el('div', 'person-grid halves'), UI.loadingState());
        panel.append(add(el('section', 'section'), el('h2', null, 'Requests'), grid));
        ask(api.groups('GET', `groups/${this.id}/requests`)).then((got) => {
          const requests = got.data.requests || [];
          if (!requests.length) { grid.replaceChildren(UI.emptyState(got.ok ? 'Nobody is waiting.' : got.error)); return; }
          grid.replaceChildren(...requests.map((person) => personCard(person, [
            button('Decline', 'btn-secondary btn-sm', () => this.act(`requests/${person.userId}/decline`, {}, 'Declined.')),
            button('Accept', 'btn-primary btn-sm', () => this.act(`requests/${person.userId}/accept`, {}, `${person.name} joined.`))])));
        });
      }
    }
    if (group.canOwn) {
      const description = UI.input({ rows: 5, max: 1000, value: group.description || '' });
      const open = UI.checkLine('Anyone can join', group.public);
      add(part('Settings'), UI.field('Description', description), open, add(el('div', 'form-buttons'), button('Save', 'btn-secondary btn-sm', () => this.act('settings', { description: description.value, public: open.box.checked }, 'Saved.'))));

      const file = el('input', 'hidden');
      file.type = 'file';
      file.accept = 'image/png,image/jpeg';
      file.addEventListener('change', () => this.upload(file.files && file.files[0]));
      add(part('Picture'), add(el('div', 'button-row'), groupEmblem(group), file, button('Upload Picture', 'btn-secondary btn-sm', () => file.click()),
        group.emblem ? button('Remove Picture', 'btn-secondary btn-sm', () => this.act('emblem/remove', {}, 'Picture removed.')) : null));
      this.ranks(part('Ranks'), group);
      if (group.owner.userId) {
        const who = UI.input({ max: 20, placeholder: 'Member name', label: 'Member name' });
        add(part('Owner'), add(el('div', 'input-group'), who, button('Give Group Away', 'btn-secondary', () => this.giveAway(group, who.value.trim()))));
      }
    }
    if (group.isAdmin && !group.canOwn && group.emblem) add(part('Server Admin'), add(el('div', 'button-row'), button('Remove Picture', 'btn-secondary btn-sm', () => this.act('emblem/remove', {}, 'Picture removed.'))));
    if (group.isAdmin || (group.canOwn && group.owner.userId && group.memberCount === 1)) {
      panel.append(button('Delete Group', 'btn-secondary btn-sm danger', () => this.sure('Delete Group', `Delete ${group.name} for good? Its members, wall and ranks go with it.`, 'Delete', () => this.act('delete', {}, 'Group deleted.'))));
    }
  },
  async upload(chosen) {
    if (!chosen) return;
    if (chosen.size > 1024 * 1024) { feedback('Pictures can be up to 1 MB.'); return; }
    const at = visit;
    const result = await ask(api.groupEmblem(this.id, new Uint8Array(await chosen.arrayBuffer())));
    feedback(result.ok ? 'Picture changed.' : result.error, result.ok);
    if (result.ok && at === visit) this.draw(result.data.group);
  },
  ranks(box, group) {
    const rows = [];
    const list = el('div', 'rank-list');
    const row = (role) => {
      const name = UI.input({ max: 50, placeholder: 'Rank name', label: 'Rank name', value: role.name || '' });
      const level = UI.input({ type: 'number', placeholder: '1-254', label: 'Rank number', value: role.rank || '' });
      level.min = '1';
      level.max = '254';
      const entry = { id: role.id || 0, name, level };
      rows.push(entry);
      const line = add(el('div', 'rank-row'), name, level, button('Remove', 'btn-secondary btn-sm', () => { rows.splice(rows.indexOf(entry), 1); line.remove(); }));
      list.append(line);
    };
    for (const role of group.roles) if (role.rank < 255) row(role);
    add(box, list, add(el('div', 'form-buttons'), button('Add Rank', 'btn-secondary btn-sm', () => row({})),
      button('Save', 'btn-secondary btn-sm', () => this.act('roles', { roles: rows.map((r) => ({ id: r.id, name: r.name.value, rank: Number(r.level.value) })) }, 'Ranks saved.'))));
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
    if (!member) { feedback(`${typed} is not in the group.`); return; }
    this.sure('Give Group Away', `Give ${group.name} to ${member.name}? You can’t undo this yourself.`, 'Give Away', () => this.act('transfer', { userId: member.userId }, `${member.name} owns ${group.name} now.`));
  },
});
