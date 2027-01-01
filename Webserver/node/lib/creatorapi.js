'use strict';

// The Develop page (the website's creator dashboard), games on profiles and
// ad banners, under /api/launcher/ (from lib/launcherapi.js):
//
//   GET  creator/games                      your games and what they do now, with their places
//   GET  creator/passes, creator/badges     the game passes and badges of all your games
//   GET  creator/games/<placeId>?range=     one game's numbers (lib/analytics.js)
//   POST creator/games/<placeId>            {name?, description?, maxPlayers?, access?: "public"|"private", price?, special?, onProfile?}
//   GET|POST creator/games/<placeId>/products   its game passes and developer products
//   POST creator/products/<id>              changes one
//   GET  creator/product-icon/<id>
//   GET  creator/revenue?range=
//   POST profile/games   {placeIds}         the games on your profile
//   GET  ads?size=&where=&reports=, GET ads/<id>/image, POST ads/<id>/seen|click   (lib/ads.js)
//   GET  promos/mine   POST promos   POST promos/<id>/run   DELETE promos/<id>   your User Ads
//
// "Your games" are those you own (made and published from Studio, or given
// to you on /manage). Re-uploaded Roblox games have no owner here.

const accounts = require('./accounts');
const ads = require('./ads');
const analytics = require('./analytics');
const creatorstore = require('./creatorstore');
const gameaccess = require('./gameaccess');
const gamethumbs = require('./gamethumbs');
const marketplace = require('./marketplace');
const moderation = require('./moderation');
const places = require('./places');
const robux = require('./robux');
const scriptmodes = require('./scriptmodes');
const userassets = require('./userassets');
const votes = require('./votes');

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const ICON_JSON_LIMIT = 2 * 1024 * 1024;
const CHANGEABLE = ['name', 'description', 'maxPlayers', 'access', 'price', 'luau', 'special'];

module.exports = function creatorApi({ sendJson, sendFile, jsonBody, playersNow }) {
  const fail = (ctx, result, status = 400) => sendJson(ctx, result.status || status, { error: result.error });

  function handles(action) {
    return /^(?:creator|ads|promos)(?:\/|$)/.test(action) || action === 'profile/games';
  }

  // The start places of the games an account owns.
  function gamesOf(userId) {
    return places.exists() ? places.list().filter((place) => !place.parentId && place.owner && place.owner.userId === Number(userId)) : [];
  }

  function mine(placeId, userId) {
    return gamesOf(userId).find((place) => place.placeId === String(Number(placeId))) || null;
  }

  function gameView(place, playing, shown) {
    const count = votes.of(place.placeId, 0);
    return {
      placeId: place.placeId, name: place.name, description: place.description, thumbnail: gamethumbs.version(place.placeId), enabled: place.enabled, offByAdmin: place.offByAdmin,
      access: place.access, price: place.price, buyers: gameaccess.buyers(place.placeId), luau: place.luau, special: scriptmodes.isOn(place.placeId, place), needsSpecial: place.special === false && scriptmodes.wanting(place.placeId) > 0,
      maxPlayers: place.maxPlayers, playing: playing.get(place.placeId) || 0, visits: analytics.visits(place.placeId),
      votes: { up: count.up, down: count.down }, createdAt: place.createdAt, updatedAt: place.updatedAt, onProfile: shown.includes(place.placeId),
    };
  }

  const itemView = (item) => ({
    id: item.id, kind: item.kind, name: item.name, description: item.description, price: item.price, forSale: item.forSale,
    icon: item.icon ? `/api/launcher/creator/product-icon/${item.id}?v=${Date.parse(item.updatedAt).toString(36)}` : null,
    sales: item.sales || 0, revenue: item.revenue || 0, createdAt: item.createdAt, updatedAt: item.updatedAt,
  });

  // What the lists show besides that: this week's visits (counted per game),
  // and the game's places, the start place first.
  function listView(place, playing, shown, week, all) {
    const placeView = (one) => ({ placeId: one.placeId, name: one.name, thumbnail: gamethumbs.version(one.placeId), start: one.placeId === place.placeId, createdAt: one.createdAt, updatedAt: one.updatedAt });
    return Object.assign(gameView(place, playing, shown), {
      visits7: week[place.placeId] || 0, places: [place, ...all.filter((one) => one.parentId === place.placeId)].map(placeView),
    });
  }

  // Game passes made here, of all your games, newest first.
  function passesOf(userId) {
    const week = Date.now() - 7 * DAY;
    const sold = new Map();
    for (const sale of creatorstore.salesOf((entry) => entry.kind === 'pass' && entry.owner === userId && Date.parse(entry.at) >= week)) sold.set(sale.itemId, (sold.get(sale.itemId) || 0) + 1);
    return gamesOf(userId).flatMap((place) => creatorstore.itemsOf(place.placeId, 'pass')
      .map((item) => Object.assign(itemView(item), { placeId: place.placeId, gameName: place.name, sales7: sold.get(item.id) || 0 }))).sort((a, b) => b.id - a.id);
  }

  // Badges belong to a game's Roblox universe; none can be made here.
  async function badgesOf(userId) {
    const lists = await Promise.all(gamesOf(userId).map(async (place) => ((await marketplace.universeBadges(place.universeId)) || [])
      .map((badge) => ({ id: badge.id, name: badge.name, description: badge.description, icon: badge.icon, enabled: Boolean(badge.enabled), placeId: place.placeId, gameName: place.name }))));
    return lists.flat();
  }

  // Games on a profile, for everyone: those still public and still theirs.
  function profileGames(userId, placeIds) {
    if (!placeIds.length) return [];
    const playing = playersNow();
    const owned = new Map(gamesOf(userId).map((place) => [place.placeId, place]));
    return placeIds.map((id) => owned.get(id)).filter((place) => place && gameaccess.isPublic(place.placeId))
      .map((place) => ({ placeId: place.placeId, name: place.name, thumbnail: gamethumbs.version(place.placeId), playing: playing.get(place.placeId) || 0, visits: analytics.visits(place.placeId) }));
  }

  function revenue(userId, query) {
    const range = analytics.rangeOf(query);
    const series = range.buckets.map((at) => ({ t: new Date(at).toISOString(), robux: 0 }));
    const list = creatorstore.salesOf((sale) => sale.owner === userId && (sale.net > 0 || sale.dropped > 0));
    let earned = 0;
    for (const sale of list) {
      const at = Date.parse(sale.at);
      if (at < range.from || at >= range.to) continue;
      earned += sale.net;
      series[Math.floor((at - range.from) / range.step)].robux += sale.net;
    }
    const pending = list.filter((sale) => !sale.paidAt);
    const { share, pendingDays, buyer } = creatorstore.rules();
    // Held: due, but whoever bought it has hardly played here yet.
    const due = Date.now() - pendingDays * DAY;
    const held = new Set(pending.filter((sale) => Date.parse(sale.at) <= due && creatorstore.awaitsBuyer(sale)));
    const first = pending.find((sale) => !held.has(sale));
    const statusOf = (sale) => (sale.dropped ? 'dropped' : sale.paidAt ? 'paid' : held.has(sale) ? 'held' : 'pending');
    const library = places.exists() ? places.load().places : {};
    return {
      range: analytics.viewRange(range), balance: robux.balance(userId), pending: pending.reduce((sum, sale) => sum + sale.net, 0),
      nextPayout: first ? { at: new Date(Date.parse(first.at) + pendingDays * DAY).toISOString(), amount: first.net } : null,
      earned, series, share, pendingDays, buyer,
      transactions: list.slice(-200).reverse().map((sale) => ({
        at: sale.at, item: sale.name, kind: sale.kind, typeName: sale.kind === 'asset' ? (userassets.TYPES[(userassets.get(sale.itemId) || {}).type] || {}).name || 'Clothing' : undefined, gameName: sale.kind === 'asset' ? 'Catalog' : library[sale.placeId] ? library[sale.placeId].name : `Place ${sale.placeId}`,
        price: sale.price, cut: sale.price - sale.net, net: sale.net, status: statusOf(sale),
      })),
    };
  }

  // Showing ads and counting them: open to everyone (guests see ads too).
  // Returns true when it answered, false when the request is for an owner.
  async function publicAds(ctx, action, method) {
    if (action === 'ads' && method === 'GET') {
      const where = ctx.queryLower.where === 'launcher' ? 'launcher' : 'site';
      if (!ads.SIZES[ctx.queryLower.size]) { sendJson(ctx, 400, { error: 'Which size?' }); return true; }
      sendJson(ctx, 200, { ad: ads.pick(ctx.queryLower.size, where, ctx.queryLower.reports === '1') });
      return true;
    }
    const match = /^ads\/([0-9a-f]{12})\/(image|seen|click)$/.exec(action);
    if (!match) return false;
    if (match[2] !== 'image') {
      if (method !== 'POST') sendJson(ctx, 405, { error: 'use POST' });
      else sendJson(ctx, ads[match[2]](match[1]) ? 200 : 404, { ok: true });
      return true;
    }
    const image = ads.image(match[1]);
    if (!image) sendJson(ctx, 404, { error: 'no picture' });
    else sendFile(ctx, image.file, { 'Content-Type': image.type, 'Cache-Control': 'public, max-age=86400' });
    return true;
  }

  // Making and running your own ads (User Ads, lib/ads.js); signed in. The
  // path says "promos", not "ads", so ad blockers do not stop it.
  async function myAds(ctx, me, action, method) {
    if (action === 'promos/mine' && method === 'GET') return sendJson(ctx, 200, { ads: ads.mine(me), sizes: ads.SIZES, minBid: ads.MIN_BID, maxBid: ads.MAX_BID, maxDays: ads.MAX_DAYS });
    if (action === 'promos' && method === 'POST') {
      const result = ads.create(me, await jsonBody(ctx, ICON_JSON_LIMIT));
      return result.error ? fail(ctx, result) : sendJson(ctx, 200, { ad: result.ad });
    }
    const match = /^promos\/([0-9a-f]{12})(?:\/(run))?$/.exec(action);
    if (!match) return sendJson(ctx, 404, { error: 'unknown ad request' });
    if (match[2] === 'run' && method === 'POST') {
      const result = ads.run(me, match[1], await jsonBody(ctx));
      return result.error ? fail(ctx, result) : sendJson(ctx, 200, { ad: result.ad, balance: result.balance });
    }
    if (!match[2] && method === 'DELETE') return ads.removeMine(me, match[1]) ? sendJson(ctx, 200, { ok: true }) : sendJson(ctx, 404, { error: 'That ad is gone.' });
    return sendJson(ctx, 405, { error: 'use GET, POST or DELETE' });
  }

  async function route(ctx, who, action, method) {
    if ((action === 'ads' || action.startsWith('ads/')) && await publicAds(ctx, action, method)) return;
    const iconMatch = /^creator\/product-icon\/(\d{10})$/.exec(action);
    if (iconMatch) {
      const icon = creatorstore.icon(iconMatch[1]);
      if (!icon) return sendJson(ctx, 404, { error: 'no picture' });
      return sendFile(ctx, icon.file, { 'Content-Type': icon.type, 'Cache-Control': 'public, max-age=300' });
    }
    if (!who) return sendJson(ctx, 401, { error: 'Sign in first.' });
    if (method !== 'GET' && method !== 'POST' && method !== 'DELETE') return sendJson(ctx, 405, { error: 'use GET, POST or DELETE' });
    if (method === 'POST' && !/application\/json/i.test(String(ctx.req.headers['content-type'] || ''))) return sendJson(ctx, 415, { error: 'Send JSON.' });
    const me = who.userId;
    const shown = () => (accounts.profile(me) || { games: [] }).games;

    if (action === 'promos' || action.startsWith('promos/')) return myAds(ctx, me, action, method);

    if (action === 'profile/games') {
      if (method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
      const body = await jsonBody(ctx);
      const wanted = (Array.isArray(body.placeIds) ? body.placeIds : []).map(String);
      const owned = new Set(gamesOf(me).map((place) => place.placeId));
      if (wanted.some((id) => !owned.has(id))) return sendJson(ctx, 403, { error: 'You can only show games you made.' });
      if (wanted.length > accounts.MAX_PROFILE_GAMES) return sendJson(ctx, 400, { error: `You can show up to ${accounts.MAX_PROFILE_GAMES} games.` });
      accounts.setGames(me, wanted);
      return sendJson(ctx, 200, { games: profileGames(me, wanted), placeIds: wanted });
    }

    if (action === 'creator/games' && method === 'GET') {
      const playing = playersNow();
      const week = analytics.visitsIn(7);
      const all = places.exists() ? places.list() : [];
      const list = gamesOf(me).map((place) => listView(place, playing, shown(), week, all));
      const since = analytics.rangeOf({ range: '30d' }).from; // the same days as creator/revenue
      return sendJson(ctx, 200, {
        games: list.sort((a, b) => b.playing - a.playing || b.visits - a.visits || a.name.localeCompare(b.name)),
        totals: {
          playing: list.reduce((sum, game) => sum + game.playing, 0), visits: list.reduce((sum, game) => sum + game.visits, 0),
          robux30d: creatorstore.salesOf((sale) => sale.owner === me && Date.parse(sale.at) >= since).reduce((sum, sale) => sum + sale.net, 0),
          pending: creatorstore.pendingOf(me).reduce((sum, sale) => sum + sale.net, 0),
        },
        share: creatorstore.rules().share, maxOnProfile: accounts.MAX_PROFILE_GAMES,
      });
    }
    if (action === 'creator/passes' && method === 'GET') return sendJson(ctx, 200, { passes: passesOf(me) });
    if (action === 'creator/badges' && method === 'GET') return sendJson(ctx, 200, { badges: await badgesOf(me) });
    if (action === 'creator/revenue' && method === 'GET') return sendJson(ctx, 200, revenue(me, ctx.queryLower));

    const product = /^creator\/products\/(\d{10})$/.exec(action);
    if (product) {
      const item = creatorstore.get(product[1]);
      if (!item || !mine(item.placeId, me)) return sendJson(ctx, 404, { error: 'No such item in your games.' });
      if (method === 'GET') return sendJson(ctx, 200, { product: itemView(item) });
      const result = creatorstore.update(item.id, me, await jsonBody(ctx, ICON_JSON_LIMIT));
      return result.error ? fail(ctx, result) : sendJson(ctx, 200, { product: itemView(result.item) });
    }

    const match = /^creator\/games\/(\d{1,15})(?:\/(products))?$/.exec(action);
    if (!match) return sendJson(ctx, 404, { error: 'unknown creator request' });
    const place = mine(match[1], me);
    if (!place) return sendJson(ctx, 404, { error: 'That is not one of your games.' });
    if (match[2]) {
      if (method === 'GET') {
        return sendJson(ctx, 200, { passes: creatorstore.itemsOf(place.placeId, 'pass').map(itemView), products: creatorstore.itemsOf(place.placeId, 'product').map(itemView) });
      }
      const result = creatorstore.create(place.placeId, me, await jsonBody(ctx, ICON_JSON_LIMIT));
      return result.error ? fail(ctx, result) : sendJson(ctx, 200, { product: itemView(result.item) });
    }
    if (method === 'GET') {
      const playing = playersNow();
      const numbers = analytics.game(place.placeId, ctx.queryLower);
      const from = Date.parse(numbers.range.from);
      const to = Date.parse(numbers.range.to);
      // robux is what players paid; earned is the owner's part of it.
      const part = numbers.range.bucket === 'hour' ? HOUR : DAY;
      numbers.totals.earned = 0;
      numbers.totals.earnedPrev = 0;
      for (const point of numbers.series) point.earned = 0;
      const sold = new Map();
      for (const sale of creatorstore.salesOf((entry) => entry.placeId === place.placeId && entry.owner === me && Date.parse(entry.at) >= from - (to - from) && Date.parse(entry.at) < to)) {
        const at = Date.parse(sale.at);
        if (at < from) {
          numbers.totals.earnedPrev += sale.net;
          continue;
        }
        numbers.totals.earned += sale.net;
        numbers.series[Math.floor((at - from) / part)].earned += sale.net;
        const sum = sold.get(sale.itemId) || { id: sale.itemId, kind: sale.kind, name: sale.name, count: 0, robux: 0 };
        sum.count++;
        sum.robux += sale.net;
        sold.set(sale.itemId, sum);
      }
      numbers.totals.ccu = playing.get(place.placeId) || 0;
      return sendJson(ctx, 200, Object.assign({ game: gameView(place, playing, shown()) }, numbers, { benchmarks: null, sales: [...sold.values()].sort((a, b) => b.robux - a.robux) }));
    }
    const body = await jsonBody(ctx);
    const change = {};
    for (const key of CHANGEABLE) if (body[key] !== undefined) change[key] = body[key];
    if (change.name !== undefined && !String(change.name).trim()) return sendJson(ctx, 400, { error: 'Give the game a name.' });
    for (const key of ['name', 'description']) {
      if (change[key] !== undefined) change[key] = moderation.say(me, String(change[key]), { source: 'game page', placeId: place.placeId });
    }
    // Pages from before 2.2.0 turn a game off and on.
    if (body.enabled !== undefined && change.access === undefined) change.access = body.enabled ? 'public' : 'private';
    if (change.access !== undefined && !['public', 'private'].includes(change.access)) return sendJson(ctx, 400, { error: 'A game is public or private.' });
    if (change.price !== undefined && !places.isPrice(change.price)) {
      return sendJson(ctx, 400, { error: `A game costs R$ ${places.MIN_PRICE} to ${places.MAX_PRICE.toLocaleString('en-US')}, or nothing.` });
    }
    if (change.maxPlayers !== undefined && !(Number.isInteger(change.maxPlayers) && change.maxPlayers >= 1 && change.maxPlayers <= places.MAX_MAX_PLAYERS)) {
      return sendJson(ctx, 400, { error: `Players per server can be 1 to ${places.MAX_MAX_PLAYERS}.` });
    }
    if (Object.keys(change).length) places.update(place.placeId, change);
    if (body.onProfile !== undefined) {
      const rest = shown().filter((id) => id !== place.placeId);
      if (body.onProfile && rest.length >= accounts.MAX_PROFILE_GAMES) return sendJson(ctx, 400, { error: `You can show up to ${accounts.MAX_PROFILE_GAMES} games.` });
      accounts.setGames(me, body.onProfile ? [...rest, place.placeId] : rest);
    }
    return sendJson(ctx, 200, { game: gameView(places.get(place.placeId), playersNow(), shown()) });
  }

  return { handles, route, profileGames };
};
