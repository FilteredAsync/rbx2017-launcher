'use strict';

// The phone app's Home and Games tabs and its game pages (lib/mobile.js), as
// the phone site had them in 2017: friends and rows of games on Home, sorts on
// Games, and a page per game with Play, votes, passes, badges and servers.
// The app itself starts a game when its web view opens games/start?placeid=N,
// and its search box opens games/?Keyword=.

const accounts = require('./accounts');
const announcements = require('./announcements');
const friends = require('./friends');
const gameaccess = require('./gameaccess');
const places = require('./places');
const robux = require('./robux');
const votes = require('./votes');
const look = require('./mobilelook');

const { escapeHtml, escapeOwn, number } = look;
const ROW = 18; // games in a row; See All has the rest
const PER_PAGE = 60;

module.exports = function mobileGames({ page, send, launcher, q, redirect, wantsHtml, sameSite, form, backTo, NEXT }) {
  const notHere = (ctx) => page(ctx, 'Games', look.empty('This game isn\'t here.<br><br><a href="/games">Games</a>'));
  const startUrl = (placeId) => `/games/start?placeid=${encodeURIComponent(placeId)}`;

  // --- lists of games -------------------------------------------------------------------

  const byName = (a, b) => a.name.localeCompare(b.name);
  function gamesFor(who) {
    const all = votes.load();
    return launcher.gameList(who).map((game) => {
      const cast = votes.of(game.placeId, null, all);
      const total = cast.up + cast.down;
      return Object.assign({}, game, { votes: cast, total, rating: total ? cast.up / total : 0 });
    });
  }
  // The website's sorts (site/public/js/site.js SORTS).
  const SORTS = {
    popular: ['Popular', (a, b) => b.playing - a.playing || b.rating - a.rating || byName(a, b)],
    'top-rated': ['Top Rated', (a, b) => b.rating - a.rating || b.total - a.total || byName(a, b)],
    recent: ['Recently Added', (a, b) => Number(b.placeId) - Number(a.placeId)],
  };
  const cards = (list) => list.map((game) => look.gameCard(game, game.votes)).join('');
  const row = (title, list, href = '') => (list.length ? look.head(title, list.length > 3 ? href : '') + `<div class="scroll">${cards(list.slice(0, ROW))}</div>` : '');
  const sortRow = (key, list) => row(SORTS[key][0], list.slice().sort(SORTS[key][1]), `/games?sort=${key}`);

  // --- Home -----------------------------------------------------------------------------

  const AROUND = { game: 0, studio: 1, online: 2, offline: 3 };
  function friendsRow(who) {
    const list = friends.friendIds(who.userId).map((id) => accounts.byUserId(id)).filter(Boolean)
      .map((account) => ({ account, seen: launcher.presence(account.userId, account.name).presence || 'offline' }))
      .sort((a, b) => AROUND[a.seen] - AROUND[b.seen] || byName(a.account, b.account));
    const all = `/users/${who.userId}/friends`;
    if (!list.length) return look.head('Friends', '') + look.empty('<a class="b grey xs" href="/users/search">Find Friends</a>');
    return look.head(`Friends (${list.length})`, all) + `<div class="scroll">${list.slice(0, 30).map(({ account, seen }) => `<a class="friend" href="/users/${account.userId}/profile">`
      + `${look.face(account.userId, seen)}<span>${escapeHtml(account.name)}</span></a>`).join('')}</div>`;
  }

  function news() {
    const list = announcements.list().slice(0, 3);
    if (!list.length) return '';
    const day = (at) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    return look.head('News') + `<div class="list">${list.map((item) => `<div class="line whole">${item.title ? `<b>${escapeHtml(item.title)}</b>` : ''}`
      + `<div class="text">${escapeHtml(item.text)}</div><div class="sub">${escapeOwn(day(item.postedAt))}</div></div>`).join('')}</div>`;
  }

  function homePage(ctx) {
    const who = accounts.fromRequest(ctx.req);
    const games = gamesFor(who);
    const hello = who ? `<div class="hello"><a href="/users/${who.userId}/profile">${look.face(who.userId)}</a><h1>Hello, ${escapeHtml(who.name)}!</h1></div>${friendsRow(who)}` : '<h1>Home</h1>';
    page(ctx, 'Home', hello + (games.length ? sortRow('popular', games) + sortRow('recent', games) : look.empty('No games are online right now.')) + news());
  }

  // --- Games ----------------------------------------------------------------------------

  function gamesPage(ctx) {
    const keyword = q(ctx, 'Keyword').trim().slice(0, 50);
    const games = gamesFor(accounts.fromRequest(ctx.req));
    if (keyword) {
      const words = keyword.toLowerCase().split(/\s+/);
      const text = (game) => `${game.name} ${game.creator}`.toLowerCase();
      const found = games.filter((game) => words.every((word) => text(game).includes(word))).sort(SORTS.popular[1]);
      return page(ctx, 'Games', `<h1>Results for “${escapeHtml(keyword)}”</h1>${found.length ? `<div class="grid">${cards(found.slice(0, PER_PAGE))}</div>` : look.empty('No games found.<br><br><a href="/games">All games</a>')}`);
    }
    const sort = Object.prototype.hasOwnProperty.call(SORTS, q(ctx, 'sort')) ? q(ctx, 'sort') : '';
    if (sort) {
      const sorted = games.sort(SORTS[sort][1]);
      const pages = Math.max(1, Math.ceil(sorted.length / PER_PAGE));
      const n = Math.min(pages, Math.max(1, Math.floor(Number(q(ctx, 'page'))) || 1));
      const link = (to, label) => `<a class="b grey" href="/games?sort=${sort}&amp;page=${to}">${label}</a>`;
      return page(ctx, 'Games', look.tabs(Object.keys(SORTS).map((key) => ({ key, label: SORTS[key][0], href: `/games?sort=${key}` })), sort)
        + `<div class="grid">${cards(sorted.slice((n - 1) * PER_PAGE, n * PER_PAGE))}</div>`
        + (pages > 1 ? `<div class="pages">${n > 1 ? link(n - 1, 'Back') : '<span></span>'}<span>Page ${n} of ${pages}</span>${n < pages ? link(n + 1, 'Next') : '<span></span>'}</div>` : ''));
    }
    return page(ctx, 'Games', `<h1>Games</h1>${games.length ? Object.keys(SORTS).map((key) => sortRow(key, games)).join('') : look.empty('No games are online right now.')}`);
  }

  // --- a game ---------------------------------------------------------------------------

  function voteBox(game, cast, canVote) {
    const button = (value, name, count, label) => `<button class="${name}${cast.mine === value ? ' on' : ''}" name="vote" value="${cast.mine === value ? 0 : value}" aria-label="${label}"${canVote ? '' : ' disabled'}>`
      + `${look.ICONS[name]} ${look.short(count)}</button>`;
    return `<form class="vote" method="post" action="/games/${game.placeId}/vote">${button(1, 'up', cast.up, 'I like this game')}${look.voteBar(cast)}${button(-1, 'down', cast.down, "I don't like this game")}</form>`;
  }

  // A pass made on Develop has the server's own copy of its picture (its icon is the pass itself).
  const icon = (item) => (item.icon ? `<img src="${String(item.icon) === String(item.id) ? '/api/launcher/creator/product-icon/' : '/asset/?id='}${encodeURIComponent(item.icon)}" alt="" loading="lazy">` : '');

  function about(game, details, games) {
    let body = look.head('Description') + `<div class="card"><div class="text">${game.description ? escapeHtml(game.description) : 'No description.'}</div>`
      + look.stats([['Playing', number(game.playing)], ['Visits', look.short(details.visits)], ['Max Players', game.maxPlayers ? number(game.maxPlayers) : '-']]) + '</div>';
    if (details.badges && details.badges.length) {
      body += look.head('Game Badges') + `<div class="list">${details.badges.map((badge) => `<div class="line">${icon(badge) || '<span class="ph"></span>'}<div class="t"><b>${escapeHtml(badge.name)}</b>`
        + `<div class="sub">${escapeHtml(badge.description || '')}</div>${badge.owned ? '<div class="owned">You have this</div>' : ''}</div></div>`).join('')}</div>`;
    }
    return body + row('Recommended Games', games.filter((other) => other.placeId !== game.placeId).sort(SORTS.popular[1]));
  }

  function store(details) {
    if (!details.passes || !details.passes.length) return look.empty(details.passes ? 'This game has no passes.' : 'Passes are still loading. Check back in a minute.');
    return look.head('Passes for this game') + `<div class="grid">${details.passes.map((pass) => `<div class="thing"><span class="pic fit">${icon(pass)}</span><span class="n">${escapeHtml(pass.name)}</span>`
      + `${pass.owned ? '<span class="owned">Owned</span>' : `<span class="price">${look.robux(pass.price)}</span>`}</div>`).join('')}</div><p class="sub after">Passes are bought inside the game.</p>`;
  }

  function servers(game) {
    if (!game.servers.length) return look.empty('Nobody is playing right now.');
    return look.head('Servers') + `<div class="list">${game.servers.map((server) => {
      const max = server.maxPlayers || game.maxPlayers;
      const names = server.players.map((name) => accounts.byName(name)).filter(Boolean).slice(0, 12);
      return `<div class="line whole"><div>${max ? `${number(server.playing)} of ${number(max)} players max` : `${number(server.playing)} playing`}</div>`
        + `${names.length ? `<div class="btns">${names.map((account) => `<a href="/users/${account.userId}/profile" title="${escapeHtml(account.name)}">${look.face(account.userId)}</a>`).join('')}</div>` : ''}</div>`;
    }).join('')}</div>`;
  }

  async function gamePage(ctx, match) {
    if (!wantsHtml(ctx) || ctx.method !== 'GET') return NEXT;
    const who = accounts.fromRequest(ctx.req);
    const games = gamesFor(who);
    const game = games.find((entry) => entry.placeId === match[1]);
    if (!game) return notHere(ctx);
    // A game open on the runner but not in the library (started by hand) has no details.
    const place = places.exists() ? places.get(game.placeId) : null;
    const problem = place ? gameaccess.check(place.placeId, who) : null;
    const details = place ? await launcher.gameDetails(place, who, problem) : { visits: 0, votes: game.votes, passes: [], badges: [] };
    const buy = game.price > 0 && !game.owned;
    const base = `/games/${game.placeId}`;
    const tab = ['store', 'servers'].includes(q(ctx, 'tab')) ? q(ctx, 'tab') : 'about';
    const by = game.creator ? `<p class="by">By ${look.gap(game.creatorId ? `<a href="/users/${encodeURIComponent(game.creatorId)}/profile">${escapeHtml(game.creator)}</a>` : escapeHtml(game.creator))}</p>` : '';
    return page(ctx, game.name, `${look.note(ctx)}<div class="card"><span class="pic wide">${look.gamePicture(game)}</span><h1 class="after" style="margin-bottom:0">${escapeHtml(game.name)}</h1>${by}`
      + `<a class="b green wide" href="${buy ? `/games/buy?placeid=${game.placeId}` : startUrl(game.placeId)}">${buy ? `R$ ${number(game.price)}` : `${look.ICONS.play} Play`}</a>`
      + `${place ? voteBox(game, details.votes, Boolean(who && !problem)) : ''}</div>`
      + look.tabs([['about', 'About'], ['store', 'Store'], ['servers', 'Servers']].map(([key, label]) => ({ key, label, href: key === 'about' ? base : `${base}?tab=${key}` })), tab)
      + (tab === 'store' ? store(details) : tab === 'servers' ? servers(game) : about(game, details, games)));
  }

  async function vote(ctx, match) {
    if (ctx.method !== 'POST') return NEXT;
    if (!sameSite(ctx)) return send(ctx, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Vote from the app.');
    const who = accounts.fromRequest(ctx.req);
    const base = `/games/${match[1]}`;
    if (!who) return redirect(ctx, backTo(base, 'Sign in to the app to vote.'));
    const place = places.exists() ? places.get(match[1]) : null;
    const value = Number((await form(ctx)).get('vote'));
    if (!place || ![1, -1, 0].includes(value)) return redirect(ctx, base);
    const problem = gameaccess.check(place.placeId, who);
    if (problem) return redirect(ctx, backTo(base, problem.reason === 'buy' ? 'Buy this game to vote on it.' : problem.error));
    votes.cast(place.placeId, who.userId, value);
    return redirect(ctx, base);
  }

  // The app starts the game itself when its web view opens this; a browser
  // gets a link that opens the app.
  function startPage(ctx) {
    const placeId = /^\d{1,15}$/.test(q(ctx, 'placeid')) ? q(ctx, 'placeid') : '';
    page(ctx, 'Play', look.empty(placeId ? `<a class="b green" href="rbx2017://placeID=${placeId}">Open in the app</a>` : 'Which game?'));
  }

  // --- buying a paid game ----------------------------------------------------------------

  function buyPage(ctx) {
    const who = accounts.fromRequest(ctx.req);
    const game = launcher.gameList(who).find((entry) => entry.placeId === q(ctx, 'placeid'));
    if (!game) return notHere(ctx);
    if (!game.price || game.owned) return redirect(ctx, `/games/${game.placeId}`);
    let body = '<p>Sign in to the app to buy games.</p>';
    if (who) {
      body = `<p>Buy ${look.gap(`<b>${escapeHtml(game.name)}</b>`)} for ${look.gap(`<span class="price">${look.robux(game.price)}</span>`)}? You pay once.</p>`
        + `<form method="post" action="/games/buy"><input type="hidden" name="placeid" value="${escapeHtml(game.placeId)}"><input type="hidden" name="price" value="${game.price}">`
        + `<div class="btns even"><a class="b grey" href="/games/${game.placeId}">Cancel</a><button class="b green">Buy Now</button></div></form><p class="sub after">You have R$ ${number(robux.balance(who.userId))}.</p>`;
    }
    return page(ctx, game.name, `<h1>Buy Access</h1>${look.note(ctx)}<div class="card">${body}</div>`);
  }

  async function buy(ctx) {
    if (!sameSite(ctx)) return send(ctx, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Buy from the app.');
    const fields = await form(ctx);
    const placeId = /^\d{1,15}$/.test(fields.get('placeid') || '') ? fields.get('placeid') : '0';
    const result = launcher.buyGame(accounts.fromRequest(ctx.req), placeId, Number(fields.get('price')));
    if (result.ok) return redirect(ctx, backTo(`/games/${placeId}`, 'You can play it now.', true));
    return redirect(ctx, backTo(`/games/buy?placeid=${placeId}`, result.error));
  }

  return {
    pageRoutes: [
      [/^(?:home)?\/?$/i, homePage],
      [/^games\/?$/i, gamesPage],
      [/^games\/start\/?$/i, startPage],
      [/^games\/buy\/?$/i, (ctx) => (ctx.method === 'POST' ? buy(ctx) : buyPage(ctx))],
      [/^games\/(\d{1,15})\/vote\/?$/i, vote],
      [/^games\/(\d{1,15})(?:\/[^/]*)?\/?$/i, gamePage],
    ],
  };
};
