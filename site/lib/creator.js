// The Develop page's data (public/develop.html): the signed-in visitor's own
// games, their numbers, passes, developer products and earnings, passed on to
// the game server's lib/creatorapi.js with the visitor's session.
//
//   GET  /api/creator/games                      your games, their places and totals
//   GET  /api/creator/passes, /api/creator/badges   those of all your games
//   GET  /api/creator/games/<placeId>?range=     one game's numbers (range=1d|7d|30d|90d, or from= and to=)
//   POST /api/creator/games/<placeId>            {name?, description?, maxPlayers?, access?, price?, onProfile?}
//   GET|POST /api/creator/games/<placeId>/products   its passes and products; makes one
//   POST /api/creator/products/<id>              changes one
//   GET  /api/creator/revenue?range=
//   GET  /api/creator/product-icon/<id>?v=       a pass or product picture: public, kept at the edge
//   GET  /api/creator/game-icon/<placeId>?v=     a picture of a game you own or edit, private ones too (/api/thumb has only listed games)
//   POST /api/profile/games {placeIds}           the games on your profile
//
// Only known fields go on to the game server, which checks who owns what.
import { ask, reply, sessionOf } from './account.js';
import { cached, gameServer, image, json, SECURITY_HEADERS } from './edge.js';

const WEEK = 7 * 24 * 3600;
const MAX_ICON = 1024 * 1024;
// A picture of 1 MB is 1.4 million characters of base64; the texts are small.
const MAX_WITH_ICON = Math.ceil(MAX_ICON / 3) * 4 + 16 * 1024;
const MAX_BODY = 16 * 1024;
const MAX_ON_PROFILE = 50;
const RANGES = ['1d', '7d', '30d', '90d'];

const GAME = /^creator\/games\/(\d{1,15})$/;
const PRODUCTS = /^creator\/games\/(\d{1,15})\/products$/;
const PRODUCT = /^creator\/products\/(\d{10})$/;
const PRODUCT_ICON = /^creator\/product-icon\/(\d{10})$/;
const GAME_ICON = /^creator\/game-icon\/(\d{1,15})$/;
const PROMO = /^promos\/([0-9a-f]{12})$/;
const PROMO_RUN = /^promos\/([0-9a-f]{12})\/run$/;

// Changes only from this site's own pages, as in lib/account.js.
function sameOrigin(request) {
  const origin = request.headers.get('Origin');
  if (origin) return origin === new URL(request.url).origin;
  return request.headers.get('Sec-Fetch-Site') === 'same-origin';
}

// -> { body } or { refusal }
async function readJson(request, limit) {
  if (!/^application\/json\b/i.test(request.headers.get('Content-Type') || '')) return { refusal: reply({ error: 'Send JSON.' }, 415) };
  const tooLong = () => ({ refusal: reply({ error: limit > MAX_BODY ? 'Pictures can be up to 1 MB.' : 'That was too long.' }, 413) });
  if (Number(request.headers.get('Content-Length') || 0) > limit) return tooLong();
  const text = await request.text();
  if (text.length > limit) return tooLong();
  try {
    const body = JSON.parse(text);
    if (body && typeof body === 'object' && !Array.isArray(body)) return { body };
  } catch (error) { /* said below */ }
  return { refusal: reply({ error: 'That did not work. Try again.' }, 400) };
}

const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : undefined);
const flag = (value) => (typeof value === 'boolean' ? value : undefined);
const whole = (value) => (Number.isInteger(value) ? value : undefined);

// undefined fields are left out by JSON.stringify, so the game server keeps
// what it has for them.
const gameFields = (body) => ({
  name: text(body.name, 200), description: text(body.description, 4000), maxPlayers: whole(body.maxPlayers),
  access: ['public', 'private'].includes(body.access) ? body.access : undefined, onProfile: flag(body.onProfile),
  // null, not left out: the game server then says what prices can be.
  price: body.price === undefined || Number.isInteger(body.price) ? body.price : null,
});
const itemFields = (body) => ({
  name: text(body.name, 200), description: text(body.description, 4000), forSale: flag(body.forSale),
  // null, not left out: the game server then says what prices can be.
  price: body.price === undefined || Number.isInteger(body.price) ? body.price : null,
  icon: typeof body.icon === 'string' && body.icon ? body.icon : undefined,
});

// range=, or from= and to= as days; anything else is left out.
function rangeOf(request) {
  const query = new URL(request.url).searchParams;
  const kept = new URLSearchParams();
  const day = (value) => /^\d{4}-\d\d-\d\d$/.test(value || '') && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
  if (RANGES.includes(query.get('range'))) kept.set('range', query.get('range'));
  else if (day(query.get('from')) && day(query.get('to'))) {
    kept.set('from', query.get('from'));
    kept.set('to', query.get('to'));
  }
  const out = kept.toString();
  return out ? `?${out}` : '';
}

// The game server names a picture by its own address; here it is under /api/creator/.
function withIcon(item) {
  const match = /^\/api\/launcher\/(creator\/product-icon\/\d{10}\?v=[0-9a-z]{1,16})$/.exec(String((item && item.icon) || ''));
  return Object.assign({}, item, { icon: match ? `/api/${match[1]}` : null });
}

function answer(result, token) {
  if (result.status === 401) return reply({ error: 'Log in first.' }, 401, token ? '__Host-rbx2017=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax' : null);
  if (result.status === 404 && /unknown launcher request/i.test(String(result.data.error || ''))) return reply({ error: "The game server doesn't have this yet." }, 404);
  const data = Object.assign({}, result.data);
  for (const list of ['passes', 'products']) if (Array.isArray(data[list])) data[list] = data[list].map(withIcon);
  if (data.product) data.product = withIcon(data.product);
  return reply(data, result.status >= 500 ? 502 : result.status);
}

async function productIcon(context, id) {
  const version = /^[0-9a-z]{1,16}$/.test(new URL(context.request.url).searchParams.get('v') || '') ? new URL(context.request.url).searchParams.get('v') : '';
  return cached(context, `/creator-icon/${id}${version ? `?v=${version}` : ''}`,
    () => image(`${gameServer(context.env)}/api/launcher/creator/product-icon/${id}`, version ? WEEK : 300));
}

// Only for the game's owner and editors: a private game's picture is nobody else's
// business, and a cookie being there says nothing about whose it is.
async function gameIcon(context, placeId) {
  const token = sessionOf(context.request);
  if (!token) return reply({ error: 'Log in first.' }, 401);
  const mine = await ask(context, 'GET', 'creator/games', { token });
  if (mine.status !== 200) return answer(mine, token);
  const list = Array.isArray(mine.data.games) ? mine.data.games : [];
  let game = list.concat(...list.map((one) => one.places || [])).find((one) => String(one.placeId) === placeId) || null;
  if (!game) game = (await ask(context, 'GET', `game/${placeId}`, { token })).data.game || null;
  if (!game) return reply({ error: 'That is not one of your games.' }, 404);
  let item = null;
  try { item = await image(`${gameServer(context.env)}/api/thumbnails/${placeId}?v=${encodeURIComponent(game.thumbnail || '')}`, WEEK); } catch (error) { item = null; }
  if (!item) return reply({ error: 'The game server did not answer.' }, 502);
  const kept = item.status === 200 && new URL(context.request.url).searchParams.get('v') ? `private, max-age=${WEEK}` : 'private, no-store';
  return new Response(item.body, { status: item.status, headers: Object.assign({ 'Content-Type': item.type, 'Cache-Control': kept }, SECURITY_HEADERS) });
}

// User Ads the visitor makes and runs (the Ads tab). The path says "promos",
// not "ads", so ad blockers leave the management calls alone. Only known
// fields go on; the game server (lib/ads.js) checks who owns and approves what.
async function promosRoute(context, route) {
  const { request } = context;
  const reading = request.method === 'GET' || request.method === 'HEAD';
  const token = sessionOf(request);
  let match;

  if (route === 'promos/mine') {
    if (!reading) return json({ error: 'Use GET.' }, 405);
    if (!token) return reply({ error: 'Log in first.' }, 401);
    return answer(await ask(context, 'GET', 'promos/mine', { token }), token);
  }

  // A change: POST to make or run one, DELETE to remove one.
  if (!sameOrigin(request)) return reply({ error: 'Do this from this site.' }, 403);
  if (!token) return reply({ error: 'Log in first.' }, 401);

  if (route === 'promos' && request.method === 'POST') {
    const read = await readJson(request, MAX_WITH_ICON);
    if (read.refusal) return read.refusal;
    const b = read.body;
    const target = b.target && typeof b.target === 'object' ? { kind: text(b.target.kind, 10), id: text(String(b.target.id == null ? '' : b.target.id), 20) } : undefined;
    const image = typeof b.image === 'string' && b.image ? b.image : undefined;
    if (image && !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) return reply({ error: 'Use a PNG, JPG or GIF picture.' }, 400);
    if (image && image.length * 0.75 > MAX_ICON + 2) return reply({ error: 'Pictures can be up to 1 MB.' }, 413);
    return answer(await ask(context, 'POST', 'promos', { token, body: { title: text(b.title, 200), size: text(b.size, 20), target, image } }), token);
  }
  if ((match = PROMO_RUN.exec(route)) && request.method === 'POST') {
    const read = await readJson(request, MAX_BODY);
    if (read.refusal) return read.refusal;
    return answer(await ask(context, 'POST', `promos/${match[1]}/run`, { token, body: { amount: whole(read.body.amount), days: whole(read.body.days) } }), token);
  }
  if ((match = PROMO.exec(route)) && request.method === 'DELETE') {
    return answer(await ask(context, 'DELETE', `promos/${match[1]}`, { token }), token);
  }
  return reply({ error: 'Not found.' }, 404);
}

// Handles the Develop page's routes -> a Response, or null for other routes.
export async function creatorRoute(context, route) {
  const { request } = context;
  const reading = request.method === 'GET' || request.method === 'HEAD';
  let match;
  if ((match = PRODUCT_ICON.exec(route))) return reading ? productIcon(context, match[1]) : json({ error: 'Use GET.' }, 405);
  if ((match = GAME_ICON.exec(route))) return reading ? gameIcon(context, match[1]) : json({ error: 'Use GET.' }, 405);
  if (route === 'promos' || route.startsWith('promos/')) return promosRoute(context, route);

  // What each route takes: GET with a range, POST with these fields.
  let get = false;
  let fields = null;
  let limit = MAX_BODY;
  if (/^creator\/(?:games|revenue|passes|badges)$/.test(route)) get = true;
  else if (GAME.test(route)) { get = true; fields = gameFields; }
  else if (PRODUCTS.test(route)) {
    get = true;
    fields = (body) => Object.assign({ kind: body.kind === 'pass' || body.kind === 'product' ? body.kind : undefined }, itemFields(body));
    limit = MAX_WITH_ICON;
  } else if (PRODUCT.test(route)) { fields = itemFields; limit = MAX_WITH_ICON; }
  else if (route === 'profile/games') fields = (body) => ({ placeIds: (Array.isArray(body.placeIds) ? body.placeIds : []).slice(0, MAX_ON_PROFILE).map(String).filter((id) => /^\d{1,15}$/.test(id)) });
  else return route.startsWith('creator') ? reply({ error: 'Not found.' }, 404) : null;

  const token = sessionOf(request);
  if (get && reading) {
    if (!token) return reply({ error: 'Log in first.' }, 401);
    return answer(await ask(context, 'GET', `${route}${rangeOf(request)}`, { token }), token);
  }
  if (!fields || request.method !== 'POST') return reply({ error: fields ? 'Use POST.' : 'Use GET.' }, 405);
  if (!sameOrigin(request)) return reply({ error: 'Do this from this site.' }, 403);
  if (!token) return reply({ error: 'Log in first.' }, 401);
  const read = await readJson(request, limit);
  if (read.refusal) return read.refusal;
  const body = fields(read.body);
  if (body.icon && !/^[A-Za-z0-9+/]+={0,2}$/.test(body.icon)) return reply({ error: 'Use a PNG or JPG picture.' }, 400);
  if (body.icon && body.icon.length * 0.75 > MAX_ICON + 2) return reply({ error: 'Pictures can be up to 1 MB.' }, 413);
  return answer(await ask(context, 'POST', route, { token, body }), token);
}
