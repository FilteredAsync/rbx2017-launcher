'use strict';

// Home, Games and a game's own page; starting a game and the loading screen;
// links that open games; Studio and place files.

// --- the game list ---------------------------------------------------------------------

const rating = (game) => { const v = UI.votes[game.placeId]; return v && v.up + v.down ? v.up / (v.up + v.down) : -1; };
const totalVotes = (game) => { const v = UI.votes[game.placeId]; return v ? v.up + v.down : 0; };
const byName = (x, y) => UI.plainName(x.name).localeCompare(UI.plainName(y.name), 'en', { sensitivity: 'base' });
const SORTS = {
  popular: { title: 'Popular', compare: (x, y) => y.playing - x.playing || rating(y) - rating(x) || byName(x, y) },
  'top-rated': { title: 'Top Rated', compare: (x, y) => rating(y) - rating(x) || totalVotes(y) - totalVotes(x) || byName(x, y) },
  recent: { title: 'Recently Added', compare: (x, y) => Number(y.placeId) - Number(x.placeId) },
  az: { title: 'A to Z', compare: byName },
};
const sorted = (games, sort) => games.slice().sort(SORTS[sort].compare);

let findingGames = null;
let gamesError = '';
let gamesLoaded = false;

// Asks the server for its games; the page showing hears of it (update).
function findGames() {
  if (findingGames) return findingGames;
  if (!serverAddress()) { gamesError = 'Set your server address first (Settings, Account).'; return Promise.resolve(); }
  findingGames = api.games(serverAddress()).then((games) => {
    lastGames = games.map((game) => Object.assign(game, { playing: playersIn(game) }));
    gamesError = '';
    gamesLoaded = true;
  }, (error) => {
    lastGames = [];
    gamesError = message(error);
    gamesLoaded = true;
  }).then(async () => {
    findingGames = null;
    UI.paintPlayers(lastGames);
    updatePage();
    const listed = lastGames.map((game) => String(game.placeId));
    if (!listed.length) return;
    const got = await ask(api.gameVotes(listed));
    if (!got.ok) return;
    Object.assign(UI.votes, got.data);
    UI.paintBars();
    updatePage();
  });
  return findingGames;
}

function updatePage() {
  if (screen === 'shell' && current && pages[current.name].update) pages[current.name].update();
}

// Players in a game, all its servers together: the server's count, or who it
// says is in that game (older servers).
function playersIn(game) {
  if (Number.isFinite(game.playing)) return game.playing;
  return onlinePlayers.filter((player) => String(player.placeId) === String(game.placeId)).length;
}

// Your own private games are in the list too, but not among everyone's.
const publicGames = () => lastGames.filter((game) => !game.private);
const mustBuy = (game) => Boolean(game && game.price > 0 && !game.owned);

const listedGame = (id) => lastGames.find((game) => String(game.placeId) === String(id)) || null;

// A game in the list can be played when a server runs or one can start.
function isPlayable(game) {
  return Boolean(game && lastGames.includes(game) && ((game.servers || []).length > 0 || game.canStart));
}

// The list's entry for a remembered or linked game (by place ID).
function onlineMatch(entry) {
  if (!entry) return null;
  return (entry.placeId ? listedGame(entry.placeId) : null) || lastGames.find((game) => game.name === entry.name) || null;
}

function recentList() {
  try { return JSON.parse(storage('recent') || '[]'); } catch (error) { return []; }
}

function rememberPlayed(game) {
  const list = recentList().filter((entry) => !(entry.placeId ? String(entry.placeId) === String(game.placeId) : entry.name === game.name));
  list.unshift({ name: game.name, placeId: game.placeId, creator: game.creator || '', thumbnail: game.thumbnail || null, when: Date.now() });
  storage('recent', JSON.stringify(list.slice(0, 12)));
}

// Draws a part of a page again only when what it shows changed: the focus and
// how far its rows are scrolled stay.
function drawPart(box, about, draw) {
  const now = JSON.stringify(about);
  if (box.about === now) return;
  box.about = now;
  const focused = [...box.querySelectorAll('a, button')].indexOf(document.activeElement);
  const scrolled = [...box.querySelectorAll('.game-row-track')].map((track) => track.scrollLeft);
  box.replaceChildren();
  draw(box);
  box.querySelectorAll('.game-row-track').forEach((track, i) => { if (scrolled[i]) track.scrollLeft = scrolled[i]; });
  if (focused >= 0) { const again = box.querySelectorAll('a, button')[focused]; if (again) again.focus({ preventScroll: true }); }
}

const cardFacts = (game) => [game.placeId, game.name, game.thumbnail, game.price];

// --- Home -----------------------------------------------------------------------------------

definePage('home', {
  tab: null,
  show(root) {
    root.replaceChildren(
      add(el('section', 'hello'), a(me ? ['avatar'] : () => openSignIn('signup'), 'hello-picture'), el('h1', null, me ? `Hello, ${me.account.name}!` : 'Hello, Guest!')),
      el('div'), el('div'), UI.adSlot('leaderboard'), el('div'), el('div'), el('div'));
    const picture = root.querySelector('.hello-picture');
    picture.title = me ? 'Edit your avatar' : 'Sign up';
    picture.append(UI.avatarPicture(me ? me.account.userId : 0, me ? me.account.name : 'Guest', 'huge'));
    [this.friends, this.recent] = [root.children[1], root.children[2]];
    [this.rows, this.halves, this.host] = [root.children[4], root.children[5], root.children[6]];
    this.update();
    findGames();
    refreshPeople(true);
    refreshRobux().then(() => { if (showing('home')) this.update(); });
  },
  update() {
    drawPart(this.friends, [Boolean(me), friendData && friendData.friends.slice(0, 18).map((f) => [f.userId, f.name, UI.presenceOf(f), UI.presenceWord(f)])], (box) => { if (me) homeFriends(box); });

    const played = recentList();
    const noFiles = Boolean(state && state.needsFiles && !downloadingFiles);
    drawPart(this.recent, [noFiles, played.map((entry) => [entry.placeId, entry.thumbnail, Boolean(onlineMatch(entry)), gamesLoaded])], (box) => {
      if (noFiles) {
        box.append(add(el('div', 'alert'), 'The game files aren’t on this PC yet. ', button('Download', 'btn-secondary btn-sm', () => { if (!getFirstFiles()) go('settings', { panel: 'storage' }); })));
      }
      if (played.length) {
        box.append(add(el('section', 'section'), UI.sectionHead('Continue Playing'), UI.scroller(played.map((entry) => {
          const online = onlineMatch(entry);
          return UI.gameCard(online || entry, online || !gamesLoaded ? '' : 'Offline');
        }))));
      }
    });

    drawPart(this.rows, gamesLoaded ? [gamesError, sorted(publicGames(), 'popular').slice(0, 18).map(cardFacts), publicGames().length] : ['loading'], (box) => {
      if (!gamesLoaded) box.append(UI.skeletonCards(6));
      else if (gamesError) box.append(UI.emptyState(gamesError));
      else if (!publicGames().length) box.append(UI.emptyState('No games are online right now.'));
      else {
        box.append(UI.gameRow('Popular', sorted(publicGames(), 'popular').slice(0, 18), ['games', { sort: 'popular' }]));
        if (publicGames().length > 5) box.append(UI.gameRow('Recently Added', sorted(publicGames(), 'recent').slice(0, 18), ['games', { sort: 'recent' }]));
      }
    });

    const news = shownNews();
    drawPart(this.halves, [news.map((item) => item.id), robux && [robux.balance, robux.earn]], (box) => {
      if (!news.length && !robux) return;
      const halves = box.appendChild(el('div', 'halves'));
      if (news.length || robux) {
        const list = el('div', 'section-content');
        if (!news.length) list.append(el('p', 'text-secondary', 'No news.'));
        for (const item of news.slice(0, 5)) {
          list.append(add(el('article', `news-item${item.level === 'important' ? ' important' : ''}`), el('h3', null, item.title || item.text), item.title ? el('p', null, item.text) : null,
            el('time', 'text-secondary', UI.dayText(item.postedAt)), iconButton('close', 'Dismiss', 'news-dismiss', () => dismissNews(item))));
        }
        halves.append(add(el('section', 'section'), UI.sectionHead('News'), list));
      }
      if (robux) halves.append(add(el('section', 'section'), UI.sectionHead('Earn R$', ['robux', { tab: 'robux' }], 'See More'), add(el('div', 'section-content'), earnList(robux))));
    });

    // The host's own machine at a glance.
    const web = state && state.canHost ? state.web : null;
    drawPart(this.host, web ? [web.running, web.tailscaleUrl, onlinePlayers.length] : [], (box) => {
      if (!web) return;
      const stats = el('dl', 'section-content stat-row');
      for (const [label, value] of [['Web server', web.running ? 'Running' : 'Stopped'], ['Tailscale', web.tailscaleUrl ? hostOf(web.tailscaleUrl) : 'Not connected'], ['Players in games', number(onlinePlayers.length)]]) {
        stats.append(add(el('div'), el('dt', null, label), el('dd', null, value)));
      }
      box.append(add(el('section', 'section'), UI.sectionHead('Your Server', ['settings', { panel: 'server' }], 'Manage'), stats));
    });
  },
});

function homeFriends(box) {
  const friends = friendData ? friendData.friends : [];
  const row = el('div', 'section-content friends-row');
  box.append(add(el('section', 'section'), UI.sectionHead(friendData ? `Friends (${friends.length})` : 'Friends', ['friends']), row));
  if (!friendData) { row.append(UI.loadingState()); return; }
  if (!friends.length) {
    add(row, el('p', null, 'No friends yet.'), a(['friends', { q: '' }], 'btn btn-secondary btn-sm', 'Find Players'));
    row.classList.add('empty');
    return;
  }
  // Whoever is around comes first; two rows of nine, as in 2017.
  for (const friend of friends.slice(0, 18)) {
    const presence = UI.presenceOf(friend);
    const card = add(el('div', 'friend'), add(a(['profile', { id: String(friend.userId) }], 'friend-link'), UI.personPicture(friend, null, true), el('span', 'friend-name', friend.name)));
    if (presence !== 'offline') card.append(el('span', 'friend-status', UI.presenceWord(friend)));
    if (presence === 'game' && onlineGame(friend)) card.append(button('Join', 'btn-green btn-xs', () => joinPerson(friend)));
    card.title = `${friend.name}, ${UI.presenceWord(friend)}`;
    row.append(card);
  }
}

// Today's ways to earn R$, each with how far you are.
function earnList(data) {
  const earn = data.earn || {};
  const list = el('ul', 'earn-list');
  const row = (what, amount, how, done) => list.append(add(el('li', done ? 'done' : null), el('span', 'earn-what', what), UI.priceNode(amount), add(el('span', 'earn-state'), done ? icon('check') : null, how)));
  const ofDay = `${number(earn.playToday)} of ${number(earn.playMax)} today`;
  if (earn.daily) row('Visit every day', earn.daily, earn.dailyDone ? 'Done today' : 'Not yet', earn.dailyDone);
  if (earn.streak) row(`Visit ${earn.streakDays} days in a row`, earn.streak, `Day ${earn.streakDay} of ${earn.streakDays}`, earn.streakDay === earn.streakDays);
  if (earn.playAmount) row(`Play for ${earn.playEvery} minutes`, earn.playAmount, ofDay, earn.playToday >= earn.playMax);
  // Older servers count badges on their own.
  if (earn.badge) row('Win a badge', earn.badge, 'streak' in earn ? ofDay : 'Each', 'streak' in earn && earn.playToday >= earn.playMax);
  if (earn.friend) row(`Play ${earn.friendMinutes} minutes with a friend`, earn.friend, earn.friendToday >= earn.friendMinutes ? 'Done today' : `${number(earn.friendToday)} of ${number(earn.friendMinutes)} min`, earn.friendToday >= earn.friendMinutes);
  if (earn.visitAmount) row(`Someone plays your game for ${earn.visitEvery} minutes`, earn.visitAmount, `${number(earn.visitToday)} of ${number(earn.visitMax)} today`, earn.visitToday >= earn.visitMax);
  return list;
}

// --- Games ------------------------------------------------------------------------------------

definePage('games', {
  left: null,
  show(root, { q = '', sort = '' }) {
    const heading = el('h1', null, q ? `Results for “${q}”` : sort ? SORTS[sort].title : 'Games');
    const order = UI.select([['', 'Default'], ...Object.keys(SORTS).map((key) => [key, SORTS[key].title])], sort, 'Sort games', (value) => go('games', value ? { sort: value } : {}));
    order.disabled = Boolean(q);
    const reload = iconButton('refresh', 'Refresh', 'icon-button', async () => { reload.disabled = true; await findGames(); reload.disabled = false; });
    root.replaceChildren(
      add(el('div', 'page-head'), heading, add(el('div', 'button-row'), button('Studio', 'btn-secondary btn-sm', () => openStudio()), button('Play a File', 'btn-secondary btn-sm', () => playFile()),
        order, reload)),
      UI.adSlot('leaderboard'), el('div'));
    this.content = root.lastChild;
    this.update();
    findGames();
  },
  update() {
    const { q = '', sort = '' } = current.params;
    drawPart(this.content, gamesLoaded ? [gamesError, sorted(publicGames(), sort || 'popular').map(cardFacts), sorted(publicGames(), 'top-rated').map((game) => game.placeId),
      lastGames.filter((game) => game.private).map(cardFacts)] : ['loading'], (box) => {
      if (!gamesLoaded) { box.append(add(el('div', 'game-grid'), ...UI.skeletonCards(12).childNodes)); return; }
      if (gamesError) { box.append(add(UI.emptyState(gamesError), button('Try Again', 'btn-secondary btn-sm', () => findGames()))); return; }
      if (q) {
        const needle = q.toLowerCase();
        const inName = (game) => (game.name.toLowerCase().includes(needle) ? 0 : 1);
        const found = publicGames().filter((game) => `${game.name} ${game.creator} ${game.description}`.toLowerCase().includes(needle))
          .sort((x, y) => inName(x) - inName(y) || SORTS.popular.compare(x, y));
        box.append(add(el('p', 'result-line'), `${plural(found.length, 'game', 'games')} `, a(['games'], null, 'Show all games')));
        if (found.length) { box.append(UI.gameGrid(found)); return; }
        box.append(UI.emptyState('No games match that.'), UI.gameRow('Popular', sorted(publicGames(), 'popular').slice(0, 18), ['games', { sort: 'popular' }]));
        return;
      }
      const own = sort ? [] : lastGames.filter((game) => game.private);
      if (own.length) box.append(UI.gameRow('Your Private Games', own));
      if (!publicGames().length) { box.append(UI.emptyState('No games are online right now.')); return; }
      if (sort) { box.append(UI.gameGrid(sorted(publicGames(), sort))); return; }
      // Few games: all of them at once, not the same ones three times.
      if (publicGames().length < 8) { box.append(UI.gameGrid(sorted(publicGames(), 'popular'))); return; }
      for (const key of ['popular', 'top-rated', 'recent']) box.append(UI.gameRow(SORTS[key].title, sorted(publicGames(), key), ['games', { sort: key }]));
    });
  },
});

// --- a game's page --------------------------------------------------------------------------------

const SIDE_AD_MIN = 1360; // the window's width with room for a skyscraper beside the page
let gameShown = null; // { game, page, canVote, tab, ... } of the page showing

definePage('game', {
  tab: 'games',
  left: null,
  async show(root, params) {
    const at = visit;
    const id = String(params.game ? params.game.placeId : params.id);
    if (!listedGame(id) && (!params.game || !gamesLoaded)) {
      root.replaceChildren(UI.loadingState());
      await findGames();
      if (at !== visit) return;
    }
    const game = listedGame(id) || (params.game && params.game.name ? params.game : null);
    if (!game) {
      root.replaceChildren(add(UI.emptyState('That game isn’t on this server.'), a(['games'], 'btn btn-secondary btn-sm', 'Browse Games')));
      return;
    }
    gameShown = { game, page: null, tab: params.tab || 'about' };
    drawGame(root);
    if (window.innerWidth >= SIDE_AD_MIN) $('page-side').replaceChildren(UI.adSlot('skyscraper'));
    loadGamePage(at);
    // Starts a server now if none runs, so it is ready (or nearly) by Play.
    if (isPlayable(game) && !gameOpen()) api.warmGame(game.placeId);
    findGames();
  },
  // Who's playing and the servers, every 15 s.
  update() {
    if (!gameShown) return;
    const game = listedGame(gameShown.game.placeId);
    if (game) gameShown.game = game;
    paintPlay();
    drawGameStats();
    drawServers();
  },
  leave() {
    gameShown = null;
    $('page-side').replaceChildren();
  },
});

const gameOpen = () => Boolean(state && state.play.active);

function drawGame(root) {
  const { game } = gameShown;
  const media = el('div', 'game-media');
  const src = UI.thumbUrl(game);
  if (src) {
    const backdrop = el('div', 'game-media-backdrop');
    backdrop.style.backgroundImage = `url("${src}")`;
    const img = el('img');
    img.alt = '';
    img.addEventListener('error', () => media.replaceChildren(UI.coverFor(game)));
    img.src = src;
    add(media, backdrop, img);
  } else media.append(UI.coverFor(game));

  const play = button('', 'btn-green game-play', () => playShown());
  play.id = 'game-play';
  gameShown.votes = voteBox();
  const calls = add(el('div', 'game-calls'),
    iconButton('share', 'Copy a link to this game', 'icon-button game-share', () => copyShareLink(gameShown.game)),
    el('h1', 'game-name', game.name), game.creator ? add(el('p', 'game-creator'), 'By ', el('span', null, game.creator)) : null,
    add(el('div', 'game-play-area'), play, el('p', 'game-play-note')), gameShown.votes.node);

  const tabs = UI.pageTabs([['about', 'About'], ['store', 'Store'], ['servers', 'Servers']], (key) => { gameShown.tab = key; });
  gameShown.tabs = tabs;
  root.replaceChildren(add(el('section', 'game-main section-content'), media, calls), tabs.bar, ...Object.values(tabs.panels));

  // About: what it is, its numbers, badges, more games.
  const text = el('p', 'about-text game-description', game.description || 'No description.');
  const card = add(el('div', 'section-content'), text);
  if (game.description && (game.description.length > 600 || game.description.split('\n').length > 10)) {
    text.classList.add('collapsed');
    const more = textButton('Read More', () => { more.textContent = text.classList.toggle('collapsed') ? 'Read More' : 'Show Less'; });
    card.append(more);
  }
  gameShown.stats = el('dl', 'game-stats');
  card.append(gameShown.stats);
  gameShown.badges = el('div');
  const others = sorted(publicGames().filter((entry) => String(entry.placeId) !== String(game.placeId)), 'popular').slice(0, 14);
  add(tabs.panels.about, add(el('div', 'about-row'), add(el('section', 'section game-about'), el('h2', null, 'Description'), card), UI.adSlot('rectangle')),
    gameShown.badges, others.length ? UI.gameRow('Recommended Games', others) : null);

  gameShown.store = tabs.panels.store.appendChild(el('div'));
  gameShown.store.append(UI.loadingState());
  gameShown.servers = tabs.panels.servers.appendChild(el('div'));
  gameShown.privates = tabs.panels.servers.appendChild(el('div'));
  tabs.select(gameShown.tab);
  paintPlay();
  drawGameStats();
  drawServers();
  loadPrivate();
}

function paintPlay() {
  const { game } = gameShown;
  const play = $('game-play');
  if (!play) return;
  const playable = isPlayable(game);
  const buying = mustBuy(game);
  play.disabled = !playable || gameOpen();
  play.classList.toggle('game-buy', buying);
  play.replaceChildren(buying ? `Buy for R$ ${number(game.price)}` : icon('play'));
  play.setAttribute('aria-label', `${buying ? 'Buy' : 'Play'} ${game.name}`);
  const note = play.nextSibling;
  note.textContent = !playable ? 'This game is offline right now.' : gameOpen() ? 'A game is already open.' : game.private ? 'Private' : me || buying ? '' : 'You join as a guest.';
}

function drawGameStats() {
  const { game, page, stats } = gameShown;
  const servers = game.servers || [];
  const known = (list) => (Array.isArray(list) ? number(list.length) : null);
  const facts = [
    ['Playing', number(lastGames.includes(game) ? game.playing : 0)],
    ['Visits', page && Number.isFinite(page.visits) ? short(page.visits) : null],
    ['Max Players', game.maxPlayers ? number(game.maxPlayers) : null],
    ['Servers', number(servers.length)],
    ['Badges', page ? known(page.badges) : null],
    ['Passes', page ? known(page.passes) : null],
  ].filter((fact) => fact[1] !== null);
  drawPart(stats, facts, (box) => { for (const [label, value] of facts) box.append(add(el('div'), el('dt', null, label), el('dd', null, value))); });
}

// Votes, visits, badges and passes (the server's game/<placeId>).
async function loadGamePage(at, attempt = 0) {
  const got = await ask(api.gamePage(gameShown.game.placeId));
  if (at !== visit || !gameShown) return;
  const page = got.ok ? got.data : { badges: [], passes: [] }; // an older server has no game pages
  gameShown.page = page;
  if (page.votes) gameShown.votes.set(page.votes, page.canVote);
  if (got.ok && Number.isFinite(page.price)) { Object.assign(gameShown.game, { price: page.price, owned: Boolean(page.owned) }); paintPlay(); }
  drawGameStats();
  if (Array.isArray(page.badges)) drawBadges(page.badges);
  if (Array.isArray(page.passes)) drawPasses(page.passes);
  // The server is still looking these up: ask again shortly.
  if (page.badges === null || page.passes === null) {
    if (attempt < 3) setTimeout(() => { if (at === visit) loadGamePage(at, attempt + 1); }, 2500);
    else if (page.passes === null) gameShown.store.replaceChildren(UI.emptyState('Passes are still loading. Check back in a minute.'));
  }
}

// Thumbs with their counts and the bar between them. Voting needs an account.
function voteBox() {
  const placeId = gameShown.game.placeId;
  const bar = UI.voteBar(placeId);
  let votes = Object.assign({ up: 0, down: 0, mine: 0 }, UI.votes[placeId]);
  let canVote = false;
  const thumb = (value, name, label) => {
    const node = add(iconButton(name, label, `vote-button ${name}`, () => cast(value)), el('span'));
    return { node, value, name };
  };
  const thumbs = [thumb(1, 'up', 'I like this game'), thumb(-1, 'down', 'I don’t like this game')];
  const draw = (next) => {
    votes = next;
    UI.votes[placeId] = { up: votes.up, down: votes.down };
    for (const { node, value, name } of thumbs) {
      node.lastChild.textContent = short(votes[name]);
      node.classList.toggle('on', votes.mine === value);
      node.setAttribute('aria-pressed', String(votes.mine === value));
    }
    UI.paintBar(bar);
  };
  async function cast(value) {
    if (!me) { feedback('Log in to vote on games.'); return; }
    if (!canVote) { feedback('You can’t vote on this game.'); return; }
    const before = votes;
    const mine = before.mine === value ? 0 : value;
    // At once on screen; the server's count follows.
    draw({ up: before.up - (before.mine === 1) + (mine === 1), down: before.down - (before.mine === -1) + (mine === -1), mine });
    const result = await ask(api.vote(placeId, mine));
    if (!result.ok) feedback(result.error);
    draw(result.ok && result.data && result.data.votes ? result.data.votes : before);
  }
  draw(votes);
  return { node: add(el('div', 'game-votes'), thumbs[0].node, bar, thumbs[1].node), set: (next, can) => { canVote = Boolean(can); draw(Object.assign({ mine: 0 }, next)); } };
}

// A badge's or pass's picture: the asset, or for a pass made on Develop the
// server's own copy (its icon is the pass itself).
function itemIcon(item) {
  const blank = () => el('span', 'icon-blank');
  if (!item.icon) return blank();
  const img = el('img');
  img.alt = '';
  const id = encodeURIComponent(String(item.icon));
  img.src = String(item.icon) === String(item.id) ? `${UI.NET}api/launcher/creator/product-icon/${id}` : `${UI.NET}asset/?id=${id}`;
  img.addEventListener('error', () => img.replaceWith(blank()));
  return img;
}

function drawBadges(badges) {
  if (!badges.length) return;
  const earned = badges.filter((badge) => badge.owned).length;
  const list = el('ul', 'stack-list');
  for (const badge of badges) {
    list.append(add(el('li', `badge-row${badge.owned ? ' owned' : ''}`), itemIcon(badge),
      add(el('div', 'badge-words'), el('h3', null, badge.name), badge.description ? el('p', null, badge.description) : null), badge.owned ? el('span', 'own-mark', 'You have this') : null));
  }
  gameShown.badges.replaceChildren(add(el('section', 'section'), add(el('div', 'container-header'), el('h2', null, 'Game Badges'), me ? el('span', 'text-secondary', `${earned} of ${badges.length} won`) : null), list));
}

function drawPasses(passes) {
  if (!passes.length) { gameShown.store.replaceChildren(UI.emptyState('This game has no passes.')); return; }
  const grid = el('div', 'pass-grid');
  for (const pass of passes) {
    const card = button('', 'pass-card', () => UI.openDialog({
      title: pass.name,
      body: add(el('div', 'pass-detail'), itemIcon(pass), add(el('div'), pass.description ? el('p', 'about-text', pass.description) : null, UI.priceNode(pass.price), el('p', 'text-secondary', pass.owned ? 'You own this.' : 'Passes are bought inside the game.'))),
      buttons: [button('Close', 'btn-secondary', UI.closeDialog)],
    }));
    card.className = `pass-card${pass.owned ? ' owned' : ''}`;
    if (pass.description) card.title = pass.description;
    grid.append(add(card, itemIcon(pass), el('span', 'pass-name', pass.name), pass.owned ? el('span', 'own-mark', 'Owned') : UI.priceNode(pass.price)));
  }
  gameShown.store.replaceChildren(add(el('section', 'section'), el('h2', null, 'Passes for this game'), grid));
}

// --- servers ---------------------------------------------------------------------------------------

function drawServers() {
  const { game } = gameShown;
  const servers = game.servers || [];
  const canJoin = isPlayable(game) && !gameOpen();
  drawPart(gameShown.servers, [canJoin, servers.map((server) => [server.id, server.playing, server.players, server.maxPlayers])], (box) => {
    const section = box.appendChild(add(el('section', 'section'), el('h2', null, 'Servers')));
    if (!servers.length) { section.append(UI.emptyState(canJoin ? 'Nobody is playing right now. Press Play to start a server.' : 'No servers are running.')); return; }
    const list = section.appendChild(el('ul', 'stack-list'));
    for (const server of servers) {
      const max = server.maxPlayers || game.maxPlayers;
      const full = Boolean(server.maxPlayers && server.playing >= server.maxPlayers);
      const info = add(el('div', 'server-info'), el('p', null, max ? `${number(server.playing)} of ${number(max)} players max` : plural(server.playing, 'player', 'players')));
      if (max) {
        // One square per place, taken ones filled (as many as fit a glance).
        const seats = el('span', 'server-seats');
        for (let i = 0; i < Math.min(max, 40); i++) seats.append(el('i', i < server.playing ? 'on' : null));
        info.append(seats);
      }
      if (server.players && server.players.length) info.append(el('p', 'text-secondary server-names', server.players.join(', ')));
      const join = button(full ? 'Full' : 'Join', 'btn-secondary btn-sm', () => startPlay(gameShown.game, { gameId: server.id, address: server.address }));
      join.disabled = full || !canJoin;
      list.append(add(el('li', 'server-row'), info, iconButton('share', 'Copy a link to this server', 'icon-button', () => copyShareLink(gameShown.game, server.id)), join));
    }
  });
}

// Private servers: yours and the ones you may join.
async function loadPrivate() {
  const at = visit;
  const { game, privates } = gameShown;
  if (!me || me.offline || game.legacy || !lastGames.includes(game) || !game.canStart) return;
  const section = add(el('section', 'section'), add(el('div', 'container-header'), el('h2', null, 'Private Servers'),
    add(el('div', 'button-row'), button('Enter Code', 'btn-secondary btn-xs', enterCode), button('Create', 'btn-secondary btn-xs', createPrivate))), UI.loadingState());
  if (!privates.firstChild) privates.append(section);
  const got = await ask(api.privateServers(game.placeId));
  if (at !== visit || !gameShown) return;
  const servers = got.ok && Array.isArray(got.data.servers) ? got.data.servers : [];
  section.lastChild.remove();
  privates.replaceChildren(section);
  if (!servers.length) { section.append(UI.emptyState(got.ok ? 'No private servers yet.' : got.error)); return; }
  const list = section.appendChild(el('ul', 'stack-list'));
  for (const server of servers) {
    const info = add(el('div', 'server-info'), el('p', null, server.name), el('p', 'text-secondary', `${server.mine ? 'Yours' : `By ${server.owner.name}`}${server.playing ? `, ${number(server.playing)} playing` : ''}`));
    if (server.players && server.players.length) info.append(el('p', 'text-secondary server-names', server.players.join(', ')));
    const join = button('Join', 'btn-green btn-sm', () => startPlay(game, { privateId: server.id }));
    join.disabled = gameOpen();
    list.append(add(el('li', 'server-row'), info, server.mine ? add(el('span', 'server-code'), 'Code ', el('code', null, server.code)) : null, join, server.mine ? UI.moreMenu([
      ['Copy Code', () => api.copy(server.code).then(() => feedback('Code copied.', true))],
      ['Delete', () => deletePrivate(server)],
    ], 'Server options') : null));
  }
}

async function deletePrivate(server) {
  if (!await UI.confirmBox({ title: 'Delete Private Server', text: `Delete “${server.name}”? Anyone in it goes back to the launcher.`, yes: 'Delete', className: 'btn-primary' })) return;
  const result = await ask(api.privateServerAction({ id: server.id, verb: 'delete' }));
  feedback(result.ok ? `Deleted ${server.name}.` : result.error, result.ok);
  if (gameShown) loadPrivate();
}

async function createPrivate() {
  const { game } = gameShown;
  const name = await UI.promptBox({ title: 'Create Private Server', label: 'Name', value: `${me.account.name}'s server`.slice(0, 40), max: 40, yes: 'Create', className: 'btn-green' });
  if (name === null) return;
  const result = await ask(api.createPrivateServer({ placeId: game.placeId, name: name.trim() || `${me.account.name}'s server` }));
  feedback(result.ok ? `Made ${result.data.server.name}. Friends can join; anyone else needs the code ${result.data.server.code}.` : result.error, result.ok, 9000);
  if (gameShown) loadPrivate();
}

async function enterCode() {
  const { game } = gameShown;
  const code = await UI.promptBox({ title: 'Enter Code', label: 'Invite code', max: 12, yes: 'Add' });
  if (code === null || !code.trim()) return;
  const result = await ask(api.redeemPrivateCode(code.trim()));
  if (!result.ok) { feedback(result.error); return; }
  const { server } = result.data;
  if (String(server.placeId) === String(game.placeId)) { feedback(`Added ${server.name}.`, true); if (gameShown) loadPrivate(); return; }
  feedback(`That code is for ${server.name} in ${server.gameName}.`, true);
  go('game', { id: String(server.placeId), tab: 'servers' });
}

// --- share links -------------------------------------------------------------------------------------
// https links (chat apps make them clickable) to the server's /play page,
// which opens the launcher through rbx2017:// (main.js) to join the game.

function shareLink(game, serverId) {
  return `${serverAddress().replace(/\/+$/, '')}/play/${encodeURIComponent(String(game.placeId))}${serverId ? `?server=${encodeURIComponent(serverId)}` : ''}`;
}

async function copyShareLink(game, serverId) {
  if (!game || !game.placeId || !serverAddress()) return;
  const copied = await ask(api.copy(shareLink(game, serverId)));
  feedback(!copied.ok ? copied.error : serverId ? 'Link copied. Friends who open it join this server.' : `Link copied. Friends who open it play ${game.name}.`, copied.ok);
}

// A share link the launcher was opened with (or sent while open).
async function openLink(link) {
  if (!link || !link.placeId) return;
  const host = () => { try { return new URL(serverAddress()).host.toLowerCase(); } catch (error) { return ''; } };
  if (!host()) { feedback('Set your server first (Settings), then open the link again.'); return; }
  // A server that moved to a new address hands out links for it: switch
  // first (the launcher only checks a while after starting).
  if (link.host && link.host !== host() && await api.checkServerMoved().catch(() => false)) await refreshState();
  if (link.host && link.host !== host()) { feedback(`That link is for another server (${link.host}). This launcher uses ${host()}.`); return; }
  if (!listedGame(link.placeId)) await findGames();
  const game = listedGame(link.placeId);
  if (!game) { feedback('That game is not on this server right now.'); return; }
  go('game', { game });
  if (!isPlayable(game)) return; // the page says it is offline
  if (gameOpen()) { feedback('A game is already open. Leave it first, then open the link again.'); return; }
  if (link.server) {
    const server = (game.servers || []).find((entry) => String(entry.id).toLowerCase() === link.server);
    if (server) { startPlay(game, { gameId: server.id, address: server.address }); return; }
    feedback('That server has closed. Joining another one.', true);
  }
  playGame(game);
}

async function takeLink() {
  if (screen !== 'shell') return; // taken on entering (app.js)
  const link = await api.takeLink();
  if (link) openLink(link);
}
api.onOpenLink(() => takeLink());

// --- playing ------------------------------------------------------------------------------------------
// The loading screen: from Play until the game's own window takes over (the
// launcher loses focus to it): the game, its creator and what is happening.

let loading = null; // { game, cancelled, started, failed }
let playStarting = false; // while Play waits: a game files update shows here (settings.js)
let lastPlayGame = null;

function setLoadingStatus(text, bad) {
  $('loading-status').textContent = text;
  $('loading-status').classList.toggle('bad', Boolean(bad));
}

function setLoadingBar(fraction) {
  $('loading-bar').classList.toggle('hidden', fraction === null);
  if (fraction !== null) $('loading-bar').value = Math.max(0, Math.min(1, fraction));
}

function showLoading(game) {
  UI.closeDialog();
  UI.closePopover();
  loading = { game, cancelled: false, started: false, failed: false };
  $('loading-cover').replaceChildren(UI.gameThumb(game, 'loading-thumb'));
  $('loading-name').textContent = game.name || 'Game';
  $('loading-by').textContent = game.creator ? `By ${game.creator}` : '';
  $('loading-screen').classList.remove('hidden', 'failed');
  $('loading-log').classList.add('hidden');
  $('loading-cancel').textContent = 'Cancel';
  setLoadingStatus('Getting ready…');
  setLoadingBar(null);
  $('loading-cancel').focus();
}

function hideLoading() {
  loading = null;
  $('loading-screen').classList.add('hidden');
  if (gameShown) paintPlay();
}

$('loading-cancel').addEventListener('click', () => {
  if (!loading) { hideLoading(); return; }
  if (!loading.started) loading.cancelled = true; // stops the client as soon as it starts
  api.stopClient(); // and stops waiting for a server
  hideLoading();
});
$('loading-log').addEventListener('click', () => api.openLauncherLog());

// While the server starts a game server for this join, or the offline one.
api.onPlayProgress((info) => {
  if (!info || !info.text) return;
  if (loading && !loading.started) setLoadingStatus(info.text);
  else if (offlineBusy) task('offline', info.text);
});

// Roblox closed soon after starting, or could not start (main.js
// 'play-failed'): the loading screen stays (or comes back) with the reason.
api.onPlayFailed((info) => {
  if (!loading) showLoading(lastPlayGame || (info && info.game) || { name: 'Roblox' });
  loading.started = true;
  loading.failed = true;
  $('loading-screen').classList.add('failed');
  setLoadingBar(null);
  setLoadingStatus((info && info.text) || 'Roblox closed right after starting.', true);
  $('loading-log').classList.remove('hidden');
  $('loading-cancel').textContent = 'Close';
  $('loading-cancel').focus();
});

// The game fills the launcher's window (main.js embedClient); nothing of the
// launcher shows until it closes.
api.onPlayEmbed(({ state: embed }) => {
  const inside = embed === 'embedded';
  document.body.classList.toggle('in-game', inside);
  if (!inside) return;
  if (loading && !loading.failed) hideLoading();
  music.pause();
});

// The game window takes the focus once it is up.
window.addEventListener('blur', () => {
  if (loading && loading.started && !loading.failed) setTimeout(() => { if (loading && loading.started && !loading.failed) hideLoading(); }, 400);
});

const playShown = () => playGame(gameShown.game);

// Any server of the game with room (the server starts one if none has).
// Older servers cannot pick: then the first listed server.
function playGame(game) {
  const first = (game.servers || [])[0];
  if (!game.legacy) return startPlay(game, { placeId: game.placeId });
  return first ? startPlay(game, { gameId: first.id, address: first.address }) : null;
}

// request: { placeId } | { gameId, address } | { privateId } (main.js play:join)
// Buys a paid game (once, for good) -> true when you may play it.
async function buyGame(game) {
  if (!me) { openSignIn('signup'); return false; }
  const balance = robux ? robux.balance : null;
  if (balance !== null && balance < game.price) {
    UI.openDialog({
      title: 'Not Enough R$',
      body: add(el('p'), 'You need ', UI.priceNode(game.price - balance, 'inline'), ' more to play this.'),
      buttons: [button('Get R$', 'btn-green', () => { UI.closeDialog(); go('robux', { tab: 'robux' }); }), button('Cancel', 'btn-secondary', UI.closeDialog)],
    });
    return false;
  }
  const yes = await UI.confirmBox({
    title: 'Buy Access',
    body: add(el('p'), 'Buy ', el('b', null, game.name), ' for ', UI.priceNode(game.price, 'inline'), '? You pay once.'),
    yes: 'Buy Now',
    foot: balance === null ? null : el('p', 'modal-foot', `Your balance after this will be R$ ${number(balance - game.price)}.`),
  });
  if (!yes) return false;
  const result = await ask(api.buyGame(game.placeId, game.price));
  if (!result.ok) { feedback(result.error); findGames(); return false; }
  setBalance(result.data && result.data.balance);
  game.owned = true;
  feedback(`You can play ${game.name} now.`, true);
  if (gameShown) { if (String(gameShown.game.placeId) === String(game.placeId)) gameShown.game.owned = true; paintPlay(); loadGamePage(visit); }
  return true;
}

async function startPlay(game, request) {
  if (!game || loading) return;
  const listing = listedGame(game.placeId) || game;
  if (mustBuy(listing)) { await buyGame(listing); return; }
  showLoading(game);
  lastPlayGame = game;
  const mine = loading;
  playStarting = true;
  try {
    setLoadingStatus(request.privateId ? 'Joining the private server…' : 'Finding a server…');
    const joined = await api.join({ request, game: { name: game.name, placeId: game.placeId }, guest: !me, embed: true });
    playStarting = false;
    rememberPlayed(game);
    if (mine.cancelled) { api.stopClient(); return; }
    if (loading !== mine) return;
    mine.started = true;
    setLoadingBar(null);
    setLoadingStatus(joined.guest ? `Starting Roblox as ${joined.name}…` : 'Starting Roblox…');
    $('loading-cancel').textContent = 'Close Game';
    // If the window never takes the focus (another window in front), stop waiting.
    setTimeout(() => { if (loading === mine && !mine.failed) hideLoading(); }, 25000);
  } catch (error) {
    playStarting = false;
    if (/sign in/i.test(message(error)) && me) { // the session ran out on the server
      me = null;
      updateIdentity();
    }
    if (loading !== mine) return;
    hideLoading();
    if (/^cancelled\.?$/i.test(message(error))) return;
    feedback(message(error));
    checkModeration(); // a ban is a reason too (moderation.js)
  }
}

// --- Studio, place files, the server's own page -----------------------------------------------------------

// Roblox Studio: downloaded from the server the first time, then started.
let studioBusy = false;
async function openStudio() {
  if (studioBusy) return;
  studioBusy = true;
  task('studio', 'Starting Studio…');
  const opened = await ask(api.openStudio(serverAddress()));
  studioBusy = false;
  task('studio', opened.ok ? (me ? `Studio is open. Log in there as ${me.account.name}.` : 'Studio is open. It needs an account, so sign up here first.') : opened.error, { done: true, bad: !opened.ok });
}

// A place file played on a game server on this PC (main.js offline:play).
let offlineBusy = false;
async function playFile() {
  if (offlineBusy) return;
  offlineBusy = true;
  const played = await ask(api.playOffline());
  offlineBusy = false;
  task('offline', '');
  if (!played.ok) task('offline', played.error, { done: true, bad: true });
}

api.onStudioProgress((info) => {
  const id = offlineBusy && !studioBusy ? 'offline' : 'studio';
  const what = info.label || 'Studio'; // 'the offline server' for Play a File
  if (info.phase === 'checking') task(id, 'Contacting the server…');
  if (info.phase === 'download') task(id, `Downloading ${what}, ${UI.mbText(info.received)} of ${UI.mbText(info.total)} MB`, { progress: info.total ? info.received / info.total : 0 });
  if (info.phase === 'retry') task(id, `The connection dropped. Continuing ${what} from ${UI.mbText(info.received)} MB (try ${info.attempt})…`);
  if (info.phase === 'unpack') task(id, `Unpacking ${what}…`);
});
