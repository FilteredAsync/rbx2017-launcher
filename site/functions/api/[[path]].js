// /api/* for the site's pages: read-only, trimmed and edge-cached copies of
// the game server's public endpoints (lib/edge.js).
//   /api/games              the game list
//   /api/votes              every game's votes (game card bars)
//   /api/game/<placeId>     votes, badges and passes
//   /api/thumb/<placeId>?v= the game's thumbnail (v = its version; &s=256: small)
//   /api/icon/<placeId>/<iconId>  a badge or pass icon of that game
//   /api/release            the newest launcher release
//   /api/art/<name>         the badge icons, the Robux sign and the Builders Club icons, which only the game server has
// Game, thumbnail and icon IDs are checked against the cached game list and
// game page first, so made-up IDs never reach the game server.
// Signing in and the signed-in pages' data: lib/account.js.
// The catalog's search: lib/catalog.js. The Develop page's data: lib/creator.js.
// Things players make and the Library: lib/store.js.
import { art, cached, gameServer, json, gameList, allVotes, gamePage, image, release } from '../../lib/edge.js';
import { accountRoute } from '../../lib/account.js';
import { catalogRoute } from '../../lib/catalog.js';
import { creatorRoute } from '../../lib/creator.js';
import { storeRoute } from '../../lib/store.js';

const WEEK = 7 * 24 * 3600;

async function cachedJson(response) {
  if (!response.ok) return null;
  try { return await response.json(); } catch (error) { return null; }
}

// The game's entry in the list; `known` is false only when the list came
// back and doesn't have it.
async function listed(context, server, placeId) {
  const data = await cachedJson(await cached(context, '/games', () => gameList(server)));
  if (!data || !Array.isArray(data.games)) return { known: true, game: null };
  const game = data.games.find((entry) => entry.placeId === placeId) || null;
  return { known: Boolean(game), game };
}

function gamePageCached(context, server, placeId) {
  return cached(context, `/game/${placeId}`, () => gamePage(server, placeId));
}

export async function onRequest(context) {
  const { request, env } = context;
  const route = [].concat(context.params.path || []).join('/');
  const catalog = await catalogRoute(context, route);
  if (catalog) return catalog;
  const creator = await creatorRoute(context, route);
  if (creator) return creator;
  const store = await storeRoute(context, route);
  if (store) return store;
  const account = await accountRoute(context, route);
  if (account) return account;
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Use GET.' }, 405);
  const server = gameServer(env);
  let match;
  if ((match = /^art\/((?:(?:badges|club)\/)?[a-z0-9-]{1,40}\.svg)$/.exec(route))) return cached(context, `/${route}`, () => art(`${server}/api/launcher/art/${match[1]}`));
  if (route === 'games') return cached(context, '/games', () => gameList(server));
  if (route === 'votes') return cached(context, '/votes', () => allVotes(server));
  if (route === 'release') return cached(context, '/release', () => release(), 'GitHub did not answer.');
  if (route === 'release/win7') return cached(context, '/release-win7', () => release('win7'), 'GitHub did not answer.');

  if ((match = /^game\/(\d{1,15})$/.exec(route))) {
    const placeId = match[1];
    if (!(await listed(context, server, placeId)).known) return json({ error: 'No such game.' }, 404, 60);
    return gamePageCached(context, server, placeId);
  }

  if ((match = /^thumb\/(\d{1,15})$/.exec(route))) {
    const placeId = match[1];
    const { known, game } = await listed(context, server, placeId);
    if (!known) return json({ error: 'No such game.' }, 404, 60);
    // Only the current version gets the long cache; any other v shares the
    // short-lived unversioned copy.
    const query = new URL(request.url).searchParams;
    const asked = query.get('v') || '';
    const small = query.get('s') === '256';
    const version = game && game.thumbnail !== null && String(game.thumbnail) === asked ? asked : '';
    return cached(context, `/thumb2/${placeId}${small ? '/256' : ''}${version ? `?v=${version}` : ''}`,
      () => image(`${server}/api/thumbnails/${placeId}?v=${version}${small ? '&size=256' : ''}`, version ? WEEK : 300));
  }

  if ((match = /^icon\/(\d{1,15})\/(\d{1,20})$/.exec(route))) {
    const [, placeId, iconId] = match;
    if (!(await listed(context, server, placeId)).known) return json({ error: 'No such game.' }, 404, 60);
    const page = await cachedJson(await gamePageCached(context, server, placeId));
    const items = page ? [].concat(page.badges || [], page.passes || []) : [];
    const item = items.find((entry) => entry && entry.icon === iconId);
    if (!item) return json({ error: 'No such icon.' }, 404, 300);
    // A pass made here has its picture under its own ID, and its maker can
    // change it; the others are Roblox assets.
    const ours = item.id === iconId;
    const source = ours ? `asset-thumbnail/image?assetId=${iconId}&width=150&height=150` : `asset/?id=${iconId}`;
    return cached(context, `/icon/${placeId}/${iconId}`, () => image(`${server}/${source}`, ours ? 600 : WEEK));
  }

  return json({ error: 'Not found.' }, 404);
}
