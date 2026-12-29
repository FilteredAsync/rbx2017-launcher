'use strict';

// People: who is online, friends, finding players, joining them, and profiles.

let refreshingPeople = null;

// Who is in a game, and your friends and requests; every 15 s and after
// anything that changes them.
function refreshPeople(quiet) {
  if (refreshingPeople || !serverAddress()) return refreshingPeople || Promise.resolve();
  refreshingPeople = Promise.all([api.onlinePlayers(), me ? api.friends().catch(() => friendData) : null]).then(([online, mine]) => {
    onlinePlayers = Array.isArray(online.players) ? online.players : [];
    friendData = me ? mine : null;
  }, (error) => { if (!quiet) feedback(message(error)); }).then(() => {
    refreshingPeople = null;
    showCounts({});
    updatePage();
  });
  return refreshingPeople;
}

const gameIdOf = (person) => person.gameId || (person.online && person.online.gameId) || null;

// The game someone is playing, from the game list.
function onlineGame(person) {
  const where = person.online || person;
  const gameId = gameIdOf(person);
  return (gameId ? lastGames.find((game) => (game.servers || []).some((server) => server.id === gameId)) : null)
    || (where.placeId ? listedGame(where.placeId) : null) || null;
}

// Joins the very server someone is in (a private one only if you may).
async function joinPerson(person) {
  if (!onlineGame(person)) await findGames();
  const game = onlineGame(person);
  const gameId = gameIdOf(person);
  if (!game || !gameId) { feedback(`${person.name}’s game is not in the game list right now.`); return; }
  const server = (game.servers || []).find((entry) => entry.id === gameId);
  startPlay(game, { gameId, address: server ? server.address : undefined });
}

function joinButton(person, className = 'btn-green btn-sm', label = 'Join') {
  if (UI.presenceOf(person) !== 'game' || !gameIdOf(person) || person.self) return null;
  return button(label, className, () => joinPerson(person));
}

const isMe = (person) => Boolean(me && Number(person.userId) === Number(me.account.userId));

// Someone in a grid of three: round picture, name, where they are, buttons under it.
function personCard(person, buttons = [], line = '') {
  const words = add(el('span', 'person-words'), el('span', 'person-name', person.name), line ? el('span', 'text-secondary', line) : null,
    el('span', `person-where${UI.presenceOf(person) === 'game' ? ' in-game' : ''}`, UI.presenceWord(person)));
  const link = Number(person.userId) > 0 ? a(['profile', { id: String(person.userId) }], 'person-link') : el('span', 'person-link'); // guests have no profile
  const card = add(el('div', 'person-card'), add(link, UI.personPicture(person, '', true), words));
  const row = buttons.filter(Boolean);
  if (row.length) card.append(add(el('div', 'person-buttons'), ...row));
  return card;
}

const FRIEND_DONE = {
  request: (r) => (r.became === 'friends' ? `You and ${r.name} are friends now.` : `Friend request sent to ${r.name}.`),
  accept: (r) => `You and ${r.name} are friends now.`,
  decline: (r) => `Ignored ${r.name}’s request.`,
  cancel: (r) => `Request to ${r.name} taken back.`,
  remove: (r) => `${r.name} is no longer your friend.`,
};

// verb: request | accept | decline | cancel | remove -> the server's answer, or null
async function friendAction(verb, person) {
  if (verb === 'remove' && !await UI.confirmBox({ title: 'Unfriend', text: `Remove ${person.name} from your friends?`, yes: 'Unfriend', className: 'btn-primary' })) return null;
  const result = await ask(api.friendAction(verb, { name: person.name }));
  feedback(result.ok ? FRIEND_DONE[verb](result.data) : result.error, result.ok);
  if (!result.ok) return null;
  friendData = result.data;
  showCounts({});
  updatePage();
  chatDock.friendsChanged();
  return result.data;
}

async function follow(person, on) {
  const result = await ask(api.setFollow(person.userId, on));
  feedback(!result.ok ? result.error : on ? `You follow ${person.name} now.` : `You no longer follow ${person.name}.`, result.ok);
  return result.ok ? result.data : null;
}

// --- Friends ---------------------------------------------------------------------------------

definePage('friends', {
  tab: null,
  show(root, { q, tab }) {
    const finding = q !== undefined;
    const box = UI.input({ max: 20, value: q || '', placeholder: 'Find players', label: 'Find players', autocomplete: 'off' });
    const form = add(el('form', 'input-group'), box, add(el('button', 'btn btn-secondary btn-sm', 'Search')));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const wanted = box.value.trim();
      if (wanted && !/^[A-Za-z0-9_]{1,20}$/.test(wanted)) { feedback('Names have letters, digits and _ only.'); return; }
      go('friends', { q: wanted });
    });
    const heading = el('h1', null, !finding ? 'My Friends' : q ? 'Search Results' : 'Everyone');
    root.replaceChildren(add(el('div', 'page-head'), heading, finding && me ? button('My Friends', 'btn-secondary btn-sm', () => go('friends')) : null,
      !finding || q ? button('Everyone', 'btn-secondary btn-sm', () => go('friends', { q: '' })) : null, form), el('div'));
    this.content = root.lastChild;
    this.key = tab || 'friends';
    this.follows = null;
    this.found = null;
    if (finding) this.find(q);
    else if (!me) accountNeeded(this.content, 'Sign up to add friends, see where they are playing and join them.');
    else {
      if (friendData) this.update(); else this.content.append(UI.loadingState());
      refreshPeople(false);
      this.loadFollows();
    }
  },
  async loadFollows() {
    const at = visit;
    const got = await ask(api.following());
    if (at !== visit || !got.ok) return;
    this.follows = { following: got.data.following || [], followers: got.data.followers || [] };
    this.update();
  },
  async find(q) {
    const at = visit;
    if (!this.found) this.content.replaceChildren(UI.loadingState());
    const got = await ask(api.people(q));
    if (at !== visit) return;
    if (!got.ok) { this.content.replaceChildren(UI.emptyState(got.error)); return; }
    this.found = (got.data.people || []).slice(0, 120);
    this.update();
  },
  refresh() { // with the 15 s tick (app.js)
    if (current.params.q !== undefined) this.find(current.params.q);
    else if (me) this.loadFollows();
  },
  update() {
    const facts = (list) => list.map((p) => [p.userId, p.name, UI.presenceOf(p), UI.presenceWord(p), p.friendStatus, p.following]);
    if (current.params.q !== undefined) {
      if (!this.found) return;
      const people = this.found;
      drawPart(this.content, facts(people), (box) => {
        if (!people.length) { box.append(UI.emptyState('Nobody found.')); return; }
        const online = people.filter((person) => UI.presenceOf(person) !== 'offline').length;
        box.append(el('p', 'result-line', `${plural(people.length, 'player', 'players')}${online ? `, ${online} online` : ''}`), add(el('div', 'person-grid'), ...people.map((person) => personCard(person, [joinButton(person), this.askButton(person)], isMe(person) ? 'You' : person.friendStatus === 'Friend' ? 'Friend' : ''))));
      });
      return;
    }
    if (!me || !friendData) return;
    const { friends, incoming, outgoing } = friendData;
    const follows = this.follows || { following: [], followers: [] };
    drawPart(this.content, [facts(friends), facts(incoming), facts(outgoing), facts(follows.following), facts(follows.followers), Boolean(this.follows)], (box) => {
      const tabs = UI.pageTabs([['friends', 'Friends', friends.length], ['following', 'Following', follows.following.length], ['followers', 'Followers', follows.followers.length], ['requests', 'Requests', incoming.length]],
        (key) => { this.key = key; });
      add(box, tabs.bar, ...Object.values(tabs.panels));
      const fill = (panel, list, empty, buttons, className = '') => {
        if (!list.length) panel.append(UI.emptyState(empty));
        else panel.append(add(el('div', `person-grid${className}`), ...list.map((person) => personCard(person, buttons(person)))));
      };
      fill(tabs.panels.friends, friends, 'No friends yet. Find players with the search above.', (person) => [joinButton(person), button('Chat', 'btn-secondary btn-sm', () => chatDock.startWith(person.userId)),
        UI.moreMenu([['Send Message', () => go('messages', { to: person.name })], ['Unfriend', () => friendAction('remove', person)]], `More for ${person.name}`)]);
      const unfollow = (person, on) => button(on ? 'Follow' : 'Unfollow', 'btn-secondary btn-sm', async () => { if (await follow(person, on)) this.loadFollows(); });
      const empty = (text) => (this.follows ? text : 'Loading…');
      fill(tabs.panels.following, follows.following, empty('You don’t follow anyone.'), (person) => [joinButton(person), unfollow(person, false)]);
      fill(tabs.panels.followers, follows.followers, empty('Nobody follows you yet.'), (person) => [person.following ? null : unfollow(person, true)]);
      fill(tabs.panels.requests, incoming, 'No friend requests.', (person) => [button('Ignore', 'btn-secondary btn-sm', () => friendAction('decline', person)), button('Accept', 'btn-primary btn-sm', () => friendAction('accept', person))], ' halves');
      if (outgoing.length) {
        tabs.panels.requests.append(el('h2', null, 'Sent'), add(el('div', 'person-grid'), ...outgoing.map((person) => personCard(person, [button('Take Back', 'btn-secondary btn-sm', () => friendAction('cancel', person))]))));
      }
      tabs.select(this.key);
    });
  },
  askButton(person) {
    if (!me || isMe(person)) return null;
    if (person.friendStatus === 'FriendRequestReceived') return button('Accept', 'btn-green btn-sm', async () => { if (await friendAction('accept', person)) this.find(current.params.q); });
    if (person.friendStatus === 'FriendRequestSent') return button('Request Sent', 'btn-secondary btn-sm', async () => { if (await friendAction('cancel', person)) this.find(current.params.q); });
    if (person.friendStatus !== 'NotFriend') return null;
    return button('Add Friend', 'btn-green btn-sm', async () => { if (await friendAction('request', person)) this.find(current.params.q); });
  },
});

// --- a profile: the header card, then About | Creations ------------------------------------------

const REPORT_REASONS = ['Swearing', 'Harassment', 'Sexual content', 'Scamming', 'Exploiting', 'Inappropriate name', 'Other'];

async function reportPlayer(person) {
  const why = UI.select([['', 'Pick a reason'], ...REPORT_REASONS.map((reason) => [reason, reason])], '');
  const words = UI.input({ rows: 4, max: 1000 });
  const form = add(el('form', 'form'), UI.field('What is wrong?', why), UI.field('Tell us more', words));
  form.addEventListener('submit', (event) => event.preventDefault());
  if (!await UI.confirmBox({ title: `Report ${person.name}`, body: form, yes: 'Send', className: 'btn-primary' })) return;
  if (!why.value) { feedback('Not sent: pick a reason.'); return; }
  const result = await ask(api.reportPlayer({ userId: person.userId, reason: why.value, text: [person.about, words.value.trim()].filter(Boolean).join('\n') }));
  feedback(result.ok ? 'Reported. Thanks.' : result.error, result.ok);
}

definePage('profile', {
  tab: null,
  async show(root, params) {
    const at = visit;
    this.root = root;
    this.key = params.tab || 'about';
    this.person = null;
    if (!params.id) { accountNeeded(root, 'Sign up for a profile of your own.'); return; }
    root.replaceChildren(UI.loadingState());
    await this.load(at);
  },
  leave() { this.person = null; },
  async load(at = visit) {
    const got = await ask(api.profile(current.params.id));
    if (at !== visit) return;
    if (!got.ok) { this.root.replaceChildren(UI.emptyState(got.error)); return; }
    this.person = got.data;
    this.draw();
  },
  // Where they are, kept current; the rest is only read when the page opens.
  async refresh() {
    if (!this.person || UI.dialogOpen()) return;
    const at = visit;
    const got = await ask(api.profile(current.params.id));
    if (at !== visit || !got.ok) return;
    const facts = (p) => JSON.stringify([UI.presenceOf(p), UI.presenceWord(p), gameIdOf(p), p.friendStatus, p.following, p.friendCount, p.followerCount, p.followingCount]);
    const changed = facts(this.person) !== facts(got.data);
    this.person = got.data;
    if (changed) this.root.firstChild.replaceWith(this.header(got.data));
  },
  draw() {
    const { person } = this;
    const tabs = UI.pageTabs([['about', 'About'], ['creations', 'Creations']], (key) => { this.key = key; });
    this.root.replaceChildren(this.header(person), tabs.bar, tabs.panels.about, tabs.panels.creations);
    this.about(tabs.panels.about, person);
    this.creations(tabs.panels.creations, person);
    tabs.select(this.key);
  },

  header(person) {
    const words = add(el('div', 'profile-words'), add(el('h1', 'profile-name'), person.name, UI.bcTag(person.membership), person.admin ? UI.adminTag() : null));
    const where = el('p', `profile-where p-${UI.presenceOf(person)}`);
    const game = UI.presenceOf(person) === 'game' ? onlineGame(person) : null;
    if (game) add(where, 'Playing ', a(['game', { game }], null, game.name), person.online && person.online.privateServer ? ' (private server)' : null);
    else where.textContent = isMe(person) && UI.presenceOf(person) === 'offline' ? '' : UI.presenceWord(person);
    const stats = el('ul', 'profile-stats');
    for (const [label, count, tab] of [['Friends', person.friendCount, 'friends'], ['Followers', person.followerCount, 'followers'], ['Following', person.followingCount, 'following']]) {
      if (!Number.isFinite(count)) continue;
      stats.append(add(el('li'), el('span', 'stat-label', label), person.self ? a(['friends', { tab }], 'stat-count', short(count)) : el('span', 'stat-count', short(count))));
    }
    add(words, where, stats, person.followsYou && !person.self ? el('span', 'text-secondary', 'Follows you') : null);
    const card = add(el('section', 'section-content profile-header'), UI.personPicture(person, 'huge'), words);
    const again = (verb) => async () => { if (await friendAction(verb, person)) this.load(); };
    const actions = el('div', 'profile-actions');
    if (person.self) {
      add(actions, button('Edit Avatar', 'btn-secondary', () => go('avatar')));
    } else if (!me) {
      add(actions, button('Add Friend', 'btn-secondary', () => openSignIn('signup')));
    } else if (person.blocked) {
      add(actions, button('Unblock', 'btn-secondary', () => this.block(person, false)));
    } else {
      const status = person.friendStatus;
      add(actions, button('Message', 'btn-secondary', () => go('messages', { to: person.name })));
      if (status === 'Friend') add(actions, button('Chat', 'btn-secondary', () => chatDock.startWith(person.userId)));
      else if (status === 'FriendRequestSent') add(actions, button('Request Sent', 'btn-secondary', again('cancel')));
      else if (status === 'FriendRequestReceived') add(actions, button('Accept', 'btn-primary', again('accept')), button('Ignore', 'btn-secondary', again('decline')));
      else add(actions, button('Add Friend', 'btn-secondary', again('request')));
      add(actions, joinButton(person, 'btn-green', 'Join Game'));
      card.append(UI.moreMenu([
        person.following === undefined ? null : [person.following ? 'Unfollow' : 'Follow', async () => { if (await follow(person, !person.following)) this.load(); }],
        ['Trade Items', () => go('trade', { with: String(person.userId), name: person.name })],
        status === 'Friend' ? ['Unfriend', again('remove')] : null,
        person.blocked === false ? ['Block', () => this.block(person, true)] : null,
        ['Report', () => reportPlayer(person)],
      ], `More for ${person.name}`));
    }
    card.append(actions);
    return card;
  },

  async block(person, on) {
    if (on && !await UI.confirmBox({ title: `Block ${person.name}`, text: 'They can’t message, chat or trade with you, and you stop being friends.', yes: 'Block', className: 'btn-primary' })) return;
    const result = await ask(api.setBlock(person.userId, on));
    feedback(result.ok ? `${person.name} is ${on ? 'blocked' : 'unblocked'}.` : result.error, result.ok);
    if (result.ok) { this.load(); refreshPeople(true); }
  },

  about(panel, person) {
    const head = add(el('div', 'container-header'), el('h2', null, 'About'), person.self ? button('Edit', 'btn-secondary btn-xs btn-more', () => this.editBio(person)) : null);
    const box = add(el('div', 'section-content profile-about'), el('p', `about-text${person.bio ? '' : ' text-secondary'}`, person.bio || (person.self ? 'Say something about yourself.' : `${person.name} has no description.`)));
    const foot = el('div', 'profile-about-foot');
    if (person.previousNames && person.previousNames.length) foot.append(el('span', 'text-secondary', `Past usernames: ${person.previousNames.join(', ')}`));
    if (me && !person.self) foot.append(textButton('Report', () => reportPlayer(person), 'report-link'));
    if (foot.firstChild) box.append(foot);
    panel.append(add(el('section', 'section'), head, box), this.wearing(person));

    if (person.self && friendData && friendData.friends.length) {
      panel.append(add(el('section', 'section'), UI.sectionHead(`Friends (${friendData.friends.length})`, ['friends']),
        add(el('div', 'section-content friends-row'), ...friendData.friends.slice(0, 9).map((friend) => add(el('div', 'friend'), add(a(['profile', { id: String(friend.userId) }], 'friend-link'), UI.personPicture(friend, null, true), el('span', 'friend-name', friend.name)))))));
    }
    this.groups(panel.appendChild(el('div')), person);

    const visits = (person.games || []).reduce((sum, game) => sum + (game.visits || 0), 0);
    panel.append(add(el('section', 'section'), el('h2', null, 'Statistics'), add(el('dl', 'section-content stat-row'),
      add(el('div'), el('dt', null, 'Join Date'), el('dd', null, person.joinedAt ? UI.dayText(person.joinedAt) : '-')),
      add(el('div'), el('dt', null, 'Place Visits'), el('dd', null, number(visits))))));
  },

  async editBio(person) {
    const text = await UI.promptBox({ title: 'About', label: 'Your description', value: person.bio, long: true, max: 200, yes: 'Save' });
    if (text === null) return;
    const result = await ask(api.saveBio(text));
    feedback(result.ok ? 'Saved.' : result.error, result.ok);
    if (result.ok) this.load();
  },

  // Their picture on the left, some of what they own on the right.
  wearing(person) {
    const picture = el('div', 'profile-avatar-picture');
    const img = el('img');
    img.alt = '';
    img.addEventListener('error', () => img.replaceWith(el('span', 'text-secondary', 'No picture yet')));
    img.src = UI.avatarUrl(person.userId, 420);
    picture.append(img);
    const items = el('div', 'profile-items');
    this.collection(items, person);
    return add(el('section', 'section'), UI.sectionHead('Avatar', ['inventory', person.self ? {} : { id: String(person.userId), name: person.name }], 'Inventory'), add(el('div', 'section-content profile-avatar'), picture, items));
  },
  async collection(box, person) {
    const at = visit;
    let shown = 0;
    for (const category of ['hats', 'hair', 'faces', 'shirts', 'gear']) {
      if (shown >= 8) break;
      const got = await ask(api.inventory({ userId: person.userId, category }));
      if (at !== visit) return;
      for (const item of (got.data.items || []).slice(0, 8 - shown)) {
        const link = add(a(() => openItem(item)), itemPicture(item, 'profile-item'));
        link.title = item.name || '';
        box.append(link);
        shown += 1;
      }
    }
    if (!shown) box.append(el('p', 'text-secondary', 'No items yet.'));
  },

  async groups(box, person) {
    const at = visit;
    const got = await ask(api.groups('GET', `groups/of/${person.userId}`));
    const groups = got.data.groups || [];
    if (at !== visit || !groups.length) return;
    box.className = 'section';
    add(box, el('h2', null, `Groups (${groups.length})`), UI.scroller(groups.slice(0, 40).map((group) => groupCard(group, group.role))));
  },

  // Their games, as big slides or a grid; on your own profile you choose which.
  creations(panel, person) {
    const games = person.games || [];
    let grid = false;
    let slide = 0;
    const section = panel.appendChild(el('section', 'section'));
    const render = () => {
      const tools = el('div', 'button-row');
      if (person.self) tools.append(button('Choose Games', 'btn-secondary btn-xs', () => this.chooseGames()));
      if (games.length > 1) {
        for (const [name, label, asGrid] of [['slides', 'Slides', false], ['grid', 'Grid', true]]) {
          const view = iconButton(name, label, 'btn btn-secondary btn-xs view-button', () => { grid = asGrid; render(); });
          view.setAttribute('aria-pressed', String(grid === asGrid));
          tools.append(view);
        }
      }
      section.replaceChildren(add(el('div', 'container-header'), el('h2', null, 'Games'), tools));
      if (!games.length) { section.append(UI.emptyState(person.self ? 'No games on your profile.' : `${person.name} shows no games.`)); return; }
      if (grid) { section.append(UI.gameGrid(games)); return; }
      const game = games[slide % games.length];
      const play = button('Play', 'btn-green', () => { const listed = onlineMatch(game); if (listed) playGame(listed); else go('game', { game }); });
      play.disabled = !isPlayable(onlineMatch(game)) || gameOpen();
      const words = add(el('div', 'creation-words'), a(['game', { game }], 'creation-name', game.name), el('p', 'about-text', game.description || (onlineMatch(game) || {}).description || ''),
        add(el('dl', 'stat-row'), add(el('div'), el('dt', null, 'Playing'), el('dd', null, number(game.playing))), add(el('div'), el('dt', null, 'Visits'), el('dd', null, short(game.visits)))), play);
      const box = add(el('div', 'section-content creation-slide'), add(a(['game', { game }]), UI.gameThumb(game, 'creation-picture')), words);
      if (games.length > 1) {
        for (const [name, label, by] of [['prev', 'Previous game', games.length - 1], ['next', 'Next game', 1]]) {
          box.append(iconButton(name, label, `slide-arrow ${name}`, () => { slide = (slide + by) % games.length; render(); }));
        }
      }
      section.append(box);
    };
    render();
  },

  async chooseGames() {
    const got = await ask(api.myGames());
    if (!got.ok) { feedback(got.error); return; }
    const max = got.data.maxOnProfile || 10;
    const mine = got.data.games || [];
    if (!mine.length) {
      UI.openDialog({ title: 'Games on Your Profile', body: el('p', null, 'You have no games yet. Publish one from Studio first.'), buttons: [button('Open Studio', 'btn-primary', () => { UI.closeDialog(); openStudio(); }), button('Close', 'btn-secondary', UI.closeDialog)] });
      return;
    }
    const lines = mine.map((game) => {
      const line = UI.checkLine('', game.onProfile);
      line.classList.add('choose-game');
      line.box.value = game.placeId;
      line.box.addEventListener('change', () => limit());
      return add(line, UI.gameThumb(game, 'choose-picture'), add(el('span'), game.name, game.enabled ? null : el('span', 'text-secondary', ' (Private)')));
    });
    const limit = () => {
      const full = lines.filter((line) => line.box.checked).length >= max;
      for (const line of lines) line.box.disabled = full && !line.box.checked;
    };
    limit();
    if (!await UI.confirmBox({ title: 'Games on Your Profile', body: add(el('div', 'choose-games'), ...lines), yes: 'Save', className: 'btn-primary' })) return;
    const saved = await ask(api.showGames(lines.filter((line) => line.box.checked).map((line) => line.box.value)));
    feedback(saved.ok ? 'Saved.' : saved.error, saved.ok);
    if (saved.ok) this.load();
  },
});
