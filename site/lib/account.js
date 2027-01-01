// Signing in on the website, and what the signed-in pages show. Accounts
// live on the game server (the launcher's accounts), so these pass each
// request on with the visitor's session and send back only what the pages
// use. Nothing here is cached at the edge except avatar pictures: each
// visitor's answers are their own.
//
//   POST /api/login   {name, password}             -> {account}  (sets the session cookie)
//        or 401 {twoStep: true, challenge, methods} for an account with 2-step verification, then
//   POST /api/login/verify {challenge, method, code}, or POST /api/login/external {challenge, provider}
//        -> {url} (Discord's or Roblox's page) and POST /api/login/poll {challenge} until it answers
//   POST /api/signup  {name, password, turnstile?, invitedBy?} -> {account}
//   POST /api/logout
//   GET  /api/me        -> {account|null, robux|null, moderation|null, turnstile: site key|null}
//   GET|POST /api/account/...   settings: 2-step verification, linked accounts, a new username,
//        and account/settings: privacy, notifications, language
//        account/game: what the game runs with (graphics, frame rate, cache)
//   GET  /api/badges            the website's badges and what they are for (cached)
//   POST /api/moderation/<acknowledge|appeal>   a warning's or ban's page
//   GET  /api/my/robux          your R$: how you earn it and the last changes
//   GET|POST /api/my/avatar, /api/my/outfits...   what you wear, and saved outfits
//   GET  /api/inventory/<userId>?category=, GET /api/bundle/<id>   a player's items, a package's parts
//   POST /api/play    {placeId, server? | private?}  -> {ticket, game, name} (202 {starting} while a server starts; {ticket: null} signed out)
//   GET  /api/friends   -> {friends: [{userId, name, presence, placeId, gameName, gameId}], requests}
//   GET  /api/avatar/<userId>   an account's avatar picture (cached 5 minutes), and
//        /api/headshot/<userId> the head alone (150 px); /60 to /420 after either: as many pixels
//   POST /api/my/avatar/image   PNG the avatar page drew of you, your new picture
//   GET  /api/look/<item|asset>/<id>, /api/look/client/<file>   what the 3D avatar is drawn with
//   GET  /api/friends/all       friends, requests to you and from you
//   POST /api/friends/<request|accept|decline|cancel|remove>  {userId} or {name}
//   GET  /api/people?search=    players; GET /api/profile/<userId> a profile
//   POST /api/profile {bio}, /api/profile/games {placeIds}   your own
//   GET  /api/following; POST /api/<follow|unfollow|block|unblock>  {userId}
//   POST /api/report {about, id, reason, text}   a player, game, item, group, message... (the game server's lib/abuse.js)
//   GET  /api/my/private-servers?placeId=        the private servers you may join; POST makes one {placeId, name}
//   POST /api/my/private-servers/redeem {code}, /api/my/private-servers/<id>/<rename|friends|code|delete|leave>
//   GET  /api/game/<placeId>/mine   your vote and passes; POST /api/game/<placeId>/vote {vote}, /favorite {on}
//   GET  /api/my/games          the games you played last and your favorites
//   GET  /api/announcements     the host's notices (cached a minute)
//   GET  /api/spots?shape=      one ad banner or null; /api/spots/<id>/image, POST /api/spots/<id>/seen|click
//   GET|POST /api/groups...     groups (pages public; POST groups/<id>/emblem takes PNG/JPG bytes)
//   GET  /api/group-emblem/<id>?v=  a group's picture (cached at the edge)
//   GET|POST /api/membership..., /api/limiteds..., /api/trades...   Builders Club, limiteds, trades
//   GET|POST /api/forum...      the forums (reading needs no sign-in)
//   GET|POST /api/talk/<counts|chat...|messages...>  chat and private messages
//                               (the game server's lib/talkapi.js, passed on as is)
//
// The session is the game server's own token, in an HttpOnly cookie page
// scripts can't read. The game server limits wrong passwords per address;
// these requests all come from Cloudflare, so each carries the visitor's
// address, country (two letters, for the host's map) and browser, signed with the
// website key (env SITE_KEY, from /manage's Server page; the game server's
// lib/sitekey.js). Sign-ups pass Cloudflare
// Turnstile first when TURNSTILE_SITE_KEY and TURNSTILE_SECRET are set.
import { cached, forget, gameServer, image, json, lookFile, SECURITY_HEADERS, trimGame, trimPage } from './edge.js';
import { madeHere, noSpare, publicOrOwn, thumbOf } from './store.js';

const COOKIE = '__Host-rbx2017';
const MAX_AGE = 30 * 24 * 3600;
// Forum posts are up to 4000 characters.
const MAX_BODY = 16 * 1024;

export function sessionOf(request) {
  const match = new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{64})(?:;|$)`).exec(request.headers.get('Cookie') || '');
  return match ? match[1] : null;
}

const sessionCookie = (token) => `${COOKIE}=${token}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;
const clearedCookie = () => `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

// A private answer (never cached), optionally setting or clearing the cookie.
export function reply(data, status = 200, cookie = null) {
  const headers = new Headers(Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' }, SECURITY_HEADERS));
  if (cookie) headers.append('Set-Cookie', cookie);
  return new Response(JSON.stringify(data), { status, headers });
}

// Changes only from this site's own pages (SameSite=Lax already keeps other
// sites' forms from carrying the cookie).
function sameOrigin(request) {
  const origin = request.headers.get('Origin');
  if (origin) return origin === new URL(request.url).origin;
  return request.headers.get('Sec-Fetch-Site') === 'same-origin';
}

async function readBody(request, limit = MAX_BODY) {
  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > limit) return null;
  const text = await request.text();
  if (text.length > limit) return null;
  try {
    const data = JSON.parse(text);
    return data && typeof data === 'object' ? data : null;
  } catch (error) {
    return null;
  }
}

// Who a request stands for, for the game server. "XX" (unknown) and "T1"
// (Tor) are not countries.
function visitorHeaders(context) {
  const { request, env } = context;
  const visitor = request.headers.get('CF-Connecting-IP');
  if (!env.SITE_KEY || !visitor) return {};
  const headers = { 'X-Rbx-Site-Key': env.SITE_KEY, 'X-Rbx-Client-Ip': visitor };
  const country = String((request.cf && request.cf.country) || request.headers.get('CF-IPCountry') || '').toUpperCase();
  if (/^[A-Z]{2}$/.test(country) && country !== 'XX') headers['X-Rbx-Client-Country'] = country;
  // The visitor's own browser: the one that gets there is this site's.
  const agent = String(request.headers.get('User-Agent') || '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 300);
  if (agent) headers['X-Visitor-Agent'] = agent;
  return headers;
}

// -> { status, data }; status 502 when the game server can't be reached.
// route: under /api/launcher/, or a whole path when it starts with "/".
// stream: JSON passed on as it comes in (lib/store.js).
export async function ask(context, method, route, { token = null, body = null, stream = null, timeoutMs = 10000 } = {}) {
  const headers = Object.assign({ Accept: 'application/json', 'User-Agent': 'rbx2017-site' }, visitorHeaders(context));
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body || stream) headers['Content-Type'] = 'application/json';
  try {
    const url = route.startsWith('/') ? `${gameServer(context.env)}${route}` : `${gameServer(context.env)}/api/launcher/${route}`;
    const response = await fetch(url, {
      method, headers, body: stream || (body ? JSON.stringify(body) : undefined), signal: AbortSignal.timeout(timeoutMs), ...(stream ? { duplex: 'half' } : {}),
    });
    let data = null;
    try { data = await response.json(); } catch (error) { data = null; }
    return { status: response.status, data: data || {} };
  } catch (error) {
    return { status: 502, data: { error: 'The game server did not answer. Try again in a minute.' } };
  }
}

const str = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');

// A warning or ban as its page shows it, or null.
function moderationOf(found) {
  if (!found || typeof found !== 'object' || !['warn', 'ban'].includes(found.type)) return null;
  const appeal = found.appeal && typeof found.appeal === 'object' ? found.appeal : null;
  const until = found.until ? str(found.until, 40) : null;
  return {
    type: found.type, id: str(String(found.id || ''), 40), reason: str(found.reason, 200), note: str(found.note, 1000), text: str(found.text, 1000) || null,
    at: str(found.at, 40), until,
    // A ban that ran out waits for "I agree", like a warning does.
    over: found.type === 'ban' && (found.active === false || Boolean(until && Date.parse(until) <= Date.now())),
    appeal: appeal ? { status: ['accepted', 'denied'].includes(appeal.status) ? appeal.status : 'open', text: str(appeal.text, 2000), answer: str(appeal.answer, 2000), at: str(appeal.at, 40) } : null,
    canAppeal: Boolean(found.canAppeal),
    // Shut because the game's protection was changed, not for breaking a rule.
    locked: found.locked === true,
  };
}

// A refused request. A banned account's say so, for the page that explains it.
function refused(result, fallback, extra = {}) {
  const status = result.status === 200 || result.status >= 500 ? 502 : result.status;
  const banned = result.status === 403 && result.data.banned ? { banned: true } : {};
  // 2-step verification is on: the page asks for a code too and sends again.
  const code = result.status === 403 && result.data.needCode === true ? { needCode: true } : {};
  return reply(Object.assign({ error: str(result.data.error, 400) || fallback }, extra, banned, code), status);
}

const accountOf = (data) => (data && data.account ? { name: String(data.account.name), userId: Number(data.account.userId), admin: Boolean(data.account.admin) } : null);

async function turnstileOk(context, token) {
  const { TURNSTILE_SECRET } = context.env;
  if (!TURNSTILE_SECRET) return true;
  if (typeof token !== 'string' || !token || token.length > 2048) return false;
  const form = new FormData();
  form.append('secret', TURNSTILE_SECRET);
  form.append('response', token);
  const visitor = context.request.headers.get('CF-Connecting-IP');
  if (visitor) form.append('remoteip', visitor);
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form, signal: AbortSignal.timeout(8000) });
    const result = await response.json();
    return Boolean(result && result.success);
  } catch (error) {
    return false;
  }
}

async function signIn(context, mode) {
  const { request } = context;
  if (request.method !== 'POST') return reply({ error: 'Use POST.' }, 405);
  if (!sameOrigin(request)) return reply({ error: 'Sign in from this site.' }, 403);
  const body = await readBody(request);
  if (!body) return reply({ error: 'Type a username and password.' }, 400);
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (mode === 'signup' && !(await turnstileOk(context, body.turnstile))) {
    return reply({ error: "We couldn't check you're human. Try the check again." }, 400);
  }
  const result = await ask(context, 'POST', 'login', {
    body: { name, password, mode: mode === 'signup' ? 'signup' : 'signin', invitedBy: mode === 'signup' && typeof body.invitedBy === 'string' ? body.invitedBy.slice(0, 21) : undefined },
  });
  if (result.status === 401 && result.data.twoStep && CHALLENGE.test(String(result.data.challenge))) {
    const methods = Array.isArray(result.data.methods) ? result.data.methods : [];
    return reply({ twoStep: true, challenge: result.data.challenge, methods: STEP_METHODS.filter((method) => methods.includes(method)) }, 401);
  }
  return signedIn(result);
}

// The session for a finished sign-in, or why there is none.
function signedIn(result) {
  if (result.status !== 200 || !/^[0-9a-f]{64}$/.test(String(result.data.token || ''))) return refused(result, 'That did not work. Try again.');
  return reply({ account: accountOf(result.data), created: Boolean(result.data.created) }, 200, sessionCookie(result.data.token));
}

// ---- the second step of a sign-in (game server lib/twostep.js, lib/links.js) ----

const CHALLENGE = /^[0-9a-f]{32}$/;
const STEP_METHODS = ['totp', 'discord', 'roblox', 'backup'];
const PROVIDERS = ['discord', 'roblox'];
// The only places a sign-in or linking page may send someone.
const PROVIDER_PAGES = ['https://discord.com/', 'https://apis.roblox.com/', 'https://www.roblox.com/'];
const providerPage = (url) => (PROVIDER_PAGES.some((start) => String(url || '').startsWith(start)) ? String(url) : null);

async function secondStep(context, step) {
  const { request } = context;
  if (request.method !== 'POST') return reply({ error: 'Use POST.' }, 405);
  if (!sameOrigin(request)) return reply({ error: 'Sign in from this site.' }, 403);
  const body = await readBody(request);
  if (!body || !CHALLENGE.test(String(body.challenge || ''))) return reply({ error: 'That took too long. Log in again.' }, 410);
  const { challenge } = body;
  if (step === 'verify') {
    const code = str(body.code, 40).trim();
    if (!code) return reply({ error: 'Type the code.' }, 400);
    return signedIn(await ask(context, 'POST', 'login/verify', { body: { challenge, method: body.method === 'backup' ? 'backup' : 'totp', code } }));
  }
  if (step === 'external') {
    if (!PROVIDERS.includes(body.provider)) return reply({ error: 'Discord or Roblox?' }, 400);
    const result = await ask(context, 'POST', 'login/external', { body: { challenge, provider: body.provider } });
    const url = result.status === 200 ? providerPage(result.data.url) : null;
    return url ? reply({ url }) : refused(result, 'That did not work. Try again.');
  }
  const result = await ask(context, 'POST', 'login/poll', { body: { challenge } });
  return result.status === 202 ? reply({ waiting: true }, 202) : signedIn(result);
}

async function signOut(context) {
  const { request } = context;
  if (request.method !== 'POST') return reply({ error: 'Use POST.' }, 405);
  if (!sameOrigin(request)) return reply({ error: 'Sign out from this site.' }, 403);
  const token = sessionOf(request);
  if (token) await ask(context, 'POST', 'logout', { token });
  return reply({ ok: true }, 200, clearedCookie());
}

function robuxOf(data, entries = 10) {
  if (!data || !Number.isFinite(data.balance)) return null;
  const num = (value) => (Number.isFinite(value) ? value : 0);
  // The ways to earn: numbers, and dailyDone.
  const earn = {};
  for (const [key, value] of Object.entries(data.earn || {})) if (/^[a-zA-Z]{1,30}$/.test(key)) earn[key] = typeof value === 'boolean' ? value : num(value);
  return {
    balance: data.balance,
    earn,
    invites: (Array.isArray(data.invites) ? data.invites : []).slice(0, 20).map((one) => ({
      userId: num(one.userId), name: String(one.name || ''), minutes: num(one.minutes), days: num(one.days), done: Boolean(one.done),
    })),
    history: (Array.isArray(data.history) ? data.history : []).slice(0, entries).map((entry) => ({
      at: String(entry.at || ''), amount: num(entry.amount), reason: String(entry.reason || '').slice(0, 80),
    })),
  };
}

async function me(context) {
  const turnstile = context.env.TURNSTILE_SITE_KEY && context.env.TURNSTILE_SECRET ? String(context.env.TURNSTILE_SITE_KEY) : null;
  const token = sessionOf(context.request);
  if (!token) return reply({ account: null, robux: null, moderation: null, turnstile });
  // The Robux look also gives the day's bonus (the game server's lib/robux.js).
  const [who, robux] = await Promise.all([ask(context, 'GET', 'me', { token }), ask(context, 'GET', 'robux', { token })]);
  if (who.status === 401) return reply({ account: null, robux: null, moderation: null, turnstile }, 200, clearedCookie());
  if (who.status !== 200) return reply({ error: who.data.error || 'The game server did not answer.', turnstile }, who.status === 502 ? 502 : 503);
  return reply({ account: accountOf(who.data), membership: /^(BC|TBC|OBC)$/.test(who.data.membership) ? who.data.membership : null, robux: robux.status === 200 ? robuxOf(robux.data) : null, moderation: moderationOf(who.data.moderation), turnstile });
}

async function myRobux(context) {
  const token = sessionOf(context.request);
  if (!token) return reply({ error: 'Log in first.' }, 401);
  const result = await ask(context, 'GET', 'robux', { token });
  if (result.status === 401) return reply({ error: 'Log in first.' }, 401, clearedCookie());
  return result.status === 200 ? reply(robuxOf(result.data, 100)) : refused(result, 'The game server did not answer.');
}

// POST /api/moderation/<acknowledge|appeal>
async function moderation(context, action) {
  const { request } = context;
  if (request.method !== 'POST') return reply({ error: 'Use POST.' }, 405);
  if (!sameOrigin(request)) return reply({ error: 'Do this from this site.' }, 403);
  const token = sessionOf(request);
  if (!token) return reply({ error: 'Log in first.' }, 401);
  const body = await readBody(request);
  if (!body) return reply({ error: 'That was too long.' }, 400);
  const sent = action === 'appeal' ? { id: str(String(body.id || ''), 40), text: str(body.text, 4000) } : {};
  const result = await ask(context, 'POST', `moderation/${action}`, { token, body: sent });
  if (result.status !== 200) return refused(result, 'That did not work. Try again.');
  return reply({ moderation: moderationOf(result.data.moderation) });
}

async function friends(context) {
  const token = sessionOf(context.request);
  if (!token) return reply({ error: 'Sign in first.' }, 401);
  const result = await ask(context, 'GET', 'friends', { token });
  if (result.status === 401) return reply({ error: 'Sign in first.' }, 401, clearedCookie());
  if (result.status !== 200) return reply({ error: result.data.error || 'The game server did not answer.' }, 502);
  const list = Array.isArray(result.data.friends) ? result.data.friends : [];
  return reply({
    friends: list.slice(0, 200).map((friend) => {
      const online = friend.online && typeof friend.online === 'object' ? friend.online : null;
      return {
        userId: Number(friend.userId), name: String(friend.name || ''),
        presence: ['game', 'studio', 'online'].includes(friend.presence) ? friend.presence : 'offline',
        placeId: online && /^\d{1,15}$/.test(String(online.placeId)) ? String(online.placeId) : null,
        gameName: online ? String(online.gameName || '').slice(0, 120) : (friend.gameName ? String(friend.gameName).slice(0, 120) : null),
        // Friends in a private server can't be joined from a link.
        gameId: online && !online.privateServer && /^[0-9a-f]{8,64}$/i.test(String(online.gameId)) ? String(online.gameId) : null,
      };
    }),
    requests: Array.isArray(result.data.incoming) ? result.data.incoming.length : 0,
  });
}

// ---- the catalog, inventories and account settings (game server lib/catalog.js) ----

const CATEGORY_KEYS = new Set(['hats', 'hair', 'faces', 'heads', 'shirts', 'pants', 'tshirts', 'packages', 'face', 'neck', 'shoulder',
  'front', 'back', 'waist', 'torsos', 'rightarms', 'leftarms', 'leftlegs', 'rightlegs', 'gear', 'limiteds']);

const price = (value) => (Number.isInteger(value) && value >= 0 ? value : null);

function shopItem(item) {
  return {
    id: String(item.id), kind: item.kind === 'bundle' ? 'bundle' : 'asset', name: String(item.name || '').slice(0, 100),
    typeId: Number(item.typeId) || null, price: price(item.price), owned: typeof item.owned === 'boolean' ? item.owned : null,
    packageId: /^\d{1,12}$/.test(String(item.packageId || '')) ? String(item.packageId) : null,
    packageName: item.packageName ? String(item.packageName).slice(0, 100) : null, packagePrice: price(item.packagePrice),
    limited: Boolean(item.limited), limitedInfo: limitedInfo(item.limitedInfo),
  };
}

// A limited's stock here: { remaining, stock, rap, from } (lib/limiteds.js on the game server).
function limitedInfo(info) {
  if (!info || typeof info !== 'object') return null;
  const n = (value) => (Number.isFinite(value) && value >= 0 ? Math.floor(value) : null);
  return { remaining: n(info.remaining), stock: n(info.stock), rap: n(info.rap), from: info.from === 'stock' || info.from === 'resale' ? info.from : null };
}

// GET /api/catalog?category=&keyword=&cursor=: with the session the items
// say whether you own them (never cached then); without it, shared for 5 minutes.
async function catalogList(context) {
  const query = new URL(context.request.url).searchParams;
  const category = query.get('category') || 'hats';
  if (!CATEGORY_KEYS.has(category)) return reply({ error: 'Unknown category.' }, 400);
  const keyword = (query.get('keyword') || '').trim().slice(0, 50);
  const cursor = (query.get('cursor') || '').slice(0, 500);
  const asked = new URLSearchParams({ category });
  if (keyword) asked.set('keyword', keyword);
  if (cursor) asked.set('cursor', cursor);
  const token = sessionOf(context.request);
  const produce = async () => {
    const result = await ask(context, 'GET', `catalog?${asked}`, { token });
    if (result.status !== 200) return { status: result.status, data: { error: result.data.error || 'The catalog did not answer. Try again in a minute.' } };
    const items = Array.isArray(result.data.items) ? result.data.items.slice(0, 60).map(shopItem) : [];
    return { status: 200, data: { items, nextCursor: typeof result.data.nextCursor === 'string' ? result.data.nextCursor : null } };
  };
  if (token) {
    const out = await produce();
    return reply(out.data, out.status);
  }
  return cached(context, `/catalog?${asked}`, async () => {
    const out = await produce();
    return { status: out.status, type: 'application/json; charset=utf-8', body: JSON.stringify(out.data), maxAge: 300 };
  });
}

// GET /api/item/<id>: an item's page.
async function itemPage(context, id) {
  const token = sessionOf(context.request);
  const result = await ask(context, 'GET', `item-info/${id}`, { token });
  if (result.status !== 200) return reply({ error: result.data.error || 'Could not look this item up.' }, result.status === 404 ? 404 : 502);
  const data = result.data;
  return reply({
    id: String(data.id), name: String(data.name || '').slice(0, 100), description: String(data.description || '').slice(0, 1000),
    typeId: Number(data.typeId) || null, typeName: data.typeName ? String(data.typeName) : null, price: price(data.price),
    limited: Boolean(data.limited), limitedInfo: limitedInfo(data.limitedInfo), classic: Boolean(data.classic),
    creator: String(data.creator || 'Roblox').slice(0, 60), creatorId: Number(data.creatorId) > 0 ? Number(data.creatorId) : null, // an account here
    created: data.created ? String(data.created).slice(0, 40) : null, updated: data.updated ? String(data.updated).slice(0, 40) : null,
    owned: typeof data.owned === 'boolean' ? data.owned : null, balance: Number.isFinite(data.balance) ? data.balance : null,
  });
}

// POST /api/buy {kind, id, price}
async function buy(context) {
  const { request } = context;
  if (request.method !== 'POST') return reply({ error: 'Use POST.' }, 405);
  if (!sameOrigin(request)) return reply({ error: 'Buy from this site.' }, 403);
  const token = sessionOf(request);
  if (!token) return reply({ error: 'Log in to buy items.' }, 401);
  const body = await readBody(request);
  if (!body || !/^\d{1,15}$/.test(String(body.id || ''))) return reply({ error: 'No such item.' }, 400);
  const result = await ask(context, 'POST', 'buy', {
    token, body: { kind: body.kind === 'bundle' ? 'bundle' : 'asset', id: String(body.id), price: price(body.price) },
  });
  if (result.status === 401) return reply({ error: 'Log in to buy items.' }, 401, clearedCookie());
  if (result.status !== 200) return refused(result, 'That did not work. Try again.', { price: price(result.data.price) });
  return reply({ ok: true, balance: Number.isFinite(result.data.balance) ? result.data.balance : null });
}

async function wholeInventory(load) {
  const parts = await Promise.all([...CATEGORY_KEYS].filter((key) => key !== 'limiteds').map(load));
  const good = parts.filter((part) => part.status === 200);
  if (!good.length) return parts[0];
  const items = new Map();
  for (const part of good) for (const item of Array.isArray(part.data.items) ? part.data.items : []) items.set(`${item.kind} ${item.id}`, item);
  return { status: 200, data: Object.assign({}, good[0].data, { items: [...items.values()] }) };
}

// GET /api/inventory/<userId>?category= (or "all"): public, like 2017 profiles.
// &mine=1: with your session, so your clothes that wait for an admin are listed too.
async function inventoryPage(context, userId) {
  const category = new URL(context.request.url).searchParams.get('category') || 'hats';
  if (category !== 'all' && !CATEGORY_KEYS.has(category)) return json({ error: 'Unknown category.' }, 400);
  let token = new URL(context.request.url).searchParams.get('mine') === '1' ? sessionOf(context.request) : null;
  const produce = async () => {
    const load = (key) => ask(context, 'GET', `inventory?userId=${userId}&category=${encodeURIComponent(key)}`, { token });
    let result = await load(category);
    // A server that has no "all" yet: put its categories together.
    if (category === 'all' && result.status === 400) result = await wholeInventory(load);
    if (result.status !== 200) return { status: [403, 404].includes(result.status) ? result.status : 502, type: 'application/json; charset=utf-8', body: JSON.stringify({ error: result.data.error || 'Could not load this inventory.' }), maxAge: 60 };
    const data = result.data;
    const body = {
      userId: Number(data.userId), name: String(data.name || ''), category,
      items: (Array.isArray(data.items) ? data.items : []).slice(0, 300).map((item) => ({
        id: String(item.id), kind: item.kind === 'bundle' ? 'bundle' : 'asset', name: String(item.name || '').slice(0, 100), typeName: item.typeName ? String(item.typeName) : null,
        typeId: Number(item.typeId) || null,
      })),
    };
    return { status: 200, type: 'application/json; charset=utf-8', body: JSON.stringify(body), maxAge: 60 };
  };
  if (!token) {
    const open = await cached(context, `/inventory/${userId}?category=${category}`, produce);
    // Kept to friends: ask again as whoever is looking.
    if (open.status !== 403 || !sessionOf(context.request)) return open;
    token = sessionOf(context.request);
  }
  const own = await produce();
  return reply(JSON.parse(own.body), own.status);
}

// GET /api/bundle/<id>: the parts of a package (the avatar page wears them all at once).
async function bundleParts(context, id) {
  return cached(context, `/bundle/${id}`, async () => {
    const result = await ask(context, 'GET', `bundle/${id}`);
    if (result.status !== 200) return { status: result.status === 404 ? 404 : 502, type: 'application/json; charset=utf-8', body: JSON.stringify({ error: 'Could not load this package.' }), maxAge: 60 };
    const items = (Array.isArray(result.data.items) ? result.data.items : []).slice(0, 20)
      .map((item) => ({ id: String(item.id), typeId: Number(item.typeId) || null, name: String(item.name || '').slice(0, 100) }));
    return { status: 200, type: 'application/json; charset=utf-8', body: JSON.stringify({ id, name: String(result.data.name || '').slice(0, 100), items }), maxAge: 3600 };
  });
}

// POST /api/password {current, password}
async function password(context) {
  const { request } = context;
  if (request.method !== 'POST') return reply({ error: 'Use POST.' }, 405);
  if (!sameOrigin(request)) return reply({ error: 'Change it from this site.' }, 403);
  const token = sessionOf(request);
  if (!token) return reply({ error: 'Log in first.' }, 401);
  const body = await readBody(request);
  if (!body) return reply({ error: 'Type both passwords.' }, 400);
  const result = await ask(context, 'POST', 'account/password', {
    token, body: { current: typeof body.current === 'string' ? body.current : '', password: typeof body.password === 'string' ? body.password : '' },
  });
  if (result.status !== 200) return refused(result, 'That did not work. Try again.');
  return reply({ ok: true });
}

// ---- account settings (game server lib/accountapi.js) ----

const ACCOUNT_ROUTE = /^account\/(?:2fa\/(?:start|enable|disable|backup|provider)|link|link\/check|unlink|username)$/;
const OAUTH_ROBLOX_PROFILE = /^https:\/\/www\.roblox\.com\/users\/\d{1,15}\/profile$/;

function securityOf(data) {
  const step = data.twoStep || {};
  const links = data.links || {};
  const providers = data.providers || {};
  const username = data.username || {};
  const linked = (link) => (link && typeof link === 'object' ? { username: str(link.username, 60), userId: Number(link.userId) || null } : null);
  return {
    twoStep: { enabled: Boolean(step.enabled), totp: Boolean(step.totp), discord: Boolean(step.discord), roblox: Boolean(step.roblox), backupLeft: Number(step.backupLeft) || 0 },
    links: { discord: linked(links.discord), roblox: linked(links.roblox) },
    providers: { discord: Boolean(providers.discord), roblox: Boolean(providers.roblox) },
    username: { price: price(username.price), balance: Number.isFinite(username.balance) ? username.balance : null, previous: (Array.isArray(username.previous) ? username.previous : []).slice(0, 50).map((name) => str(name, 20)) },
    backupCodes: backupCodes(data),
  };
}

const backupCodes = (data) => (Array.isArray(data.backupCodes) ? data.backupCodes.slice(0, 20).map((code) => str(code, 40)) : null);

async function accountSettings(context, route) {
  const { request } = context;
  const reading = route === 'account/security';
  if (request.method !== (reading ? 'GET' : 'POST')) return reply({ error: reading ? 'Use GET.' : 'Use POST.' }, 405);
  if (!reading && !sameOrigin(request)) return reply({ error: 'Change it from this site.' }, 403);
  const token = sessionOf(request);
  if (!token) return reply({ error: 'Log in first.' }, 401);
  let body = null;
  if (!reading) {
    const given = await readBody(request);
    if (!given) return reply({ error: 'That was too long.' }, 400);
    body = {};
    for (const key of ['password', 'code', 'name', 'username']) if (typeof given[key] === 'string') body[key] = given[key].slice(0, 200);
    if (PROVIDERS.includes(given.provider)) body.provider = given.provider;
    if (typeof given.on === 'boolean') body.on = given.on;
  }
  const result = await ask(context, reading ? 'GET' : 'POST', route, { token, body });
  if (result.status === 401) return reply({ error: 'Log in first.' }, 401, clearedCookie());
  if (result.status !== 200) return refused(result, 'That did not work. Try again.');
  const { data } = result;
  if (route === 'account/2fa/start') {
    // Shown as a picture (<img src="data:...">), never as markup.
    const qr = str(data.qr, 60000);
    return reply({ secret: str(data.secret, 100).replace(/[^A-Z2-7 ]/gi, ''), qr: /^<svg[\s>]/.test(qr) ? qr : null });
  }
  if (route === 'account/2fa/enable' || route === 'account/2fa/backup') return reply({ ok: true, backupCodes: backupCodes(data) || [] });
  if (route === 'account/2fa/disable') return reply({ ok: true });
  if (route === 'account/username') return reply({ account: accountOf(data), balance: Number.isFinite(data.balance) ? data.balance : null });
  if (route === 'account/link') {
    const url = providerPage(data.url);
    if (url) return reply({ url });
    // Roblox without its sign-in page: words to put in the profile's About.
    if (data.phrase && OAUTH_ROBLOX_PROFILE.test(String(data.profileUrl))) return reply({ phrase: str(data.phrase, 200), username: str(data.username, 40), profileUrl: data.profileUrl });
    return reply({ error: 'That did not work. Try again.' }, 502);
  }
  return reply(securityOf(data));
}

// ---- ad banners (game server lib/ads.js) ----

// Called "spots" here and on the pages: ad blockers hide and stop whatever is
// named after ads or their sizes, and these are players' own banners.
const AD_SHAPES = { wide: 'leaderboard', tall: 'skyscraper', box: 'rectangle' };
const AD_SIZES = Object.values(AD_SHAPES);
const AD_ID = /^[0-9a-f]{8,32}$/;

function adOf(ad, size) {
  if (!ad || typeof ad !== 'object' || !AD_ID.test(String(ad.id)) || ad.size !== size) return null;
  const link = ad.link && typeof ad.link === 'object' ? ad.link : {};
  const version = ((/[?&]v=([0-9A-Za-z]{1,24})/.exec(String(ad.image)) || [])[1]) || '';
  let to = null;
  if (['game', 'group', 'item'].includes(link.kind) && /^\d{1,15}$/.test(String(link.id))) to = { kind: link.kind, id: String(link.id) };
  else if (link.kind === 'url' && /^https:\/\/[^\s"'<>]{1,500}$/.test(String(link.url))) to = { kind: 'url', url: String(link.url) };
  return { id: String(ad.id), size, title: str(ad.title, 120), image: `/api/spots/${ad.id}/image${version ? `?v=${version}` : ''}`, link: to };
}

// An outside ad network's ID (env ADS_CLIENT), for the hook in js/site.js.
// Without it, nothing about one reaches the page.
function adNetwork(env) {
  const client = String((env && env.ADS_CLIENT) || '').trim();
  return /^[A-Za-z0-9-]{4,60}$/.test(client) ? { client } : null;
}

async function adsRoute(context, route) {
  const { request } = context;
  const query = new URL(request.url).searchParams;
  // Pages from before "spots" (still open, or in a cache) say ads?size=.
  if (route === 'ads' || route === 'spots') {
    if (request.method !== 'GET') return reply({ error: 'Use GET.' }, 405);
    const size = route === 'spots' ? AD_SHAPES[query.get('shape')] : query.get('size');
    if (!AD_SIZES.includes(size)) return reply({ error: 'Which size?' }, 400);
    // Not cached: the game server takes turns between ads. A page that asks
    // for a spot says itself when the ad is on screen.
    const result = await ask(context, 'GET', `ads?size=${size}&where=site${route === 'spots' ? '&reports=1' : ''}`);
    const network = adNetwork(context.env);
    return reply(Object.assign({ ad: result.status === 200 ? adOf(result.data.ad, size) : null }, network ? { network } : {}));
  }
  const match = /^(?:ads|spots)\/([0-9a-f]{8,32})\/(image|seen|click)$/.exec(route);
  if (!match) return null;
  if (match[2] === 'image') {
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Use GET.' }, 405);
    const version = (query.get('v') || '').replace(/[^0-9A-Za-z]/g, '').slice(0, 24);
    return cached(context, `/ad/${match[1]}?v=${version}`, () => image(`${gameServer(context.env)}/api/launcher/ads/${match[1]}/image`, version ? 7 * 24 * 3600 : 300));
  }
  if (request.method !== 'POST') return reply({ error: 'Use POST.' }, 405);
  if (!sameOrigin(request)) return reply({ error: 'Do this from this site.' }, 403);
  await ask(context, 'POST', `ads/${match[1]}/${match[2]}`, { body: {} });
  return reply({ ok: true });
}

// ---- friends, people, chat and messages (the visitor's own data, passed on) ----

const TALK_ROUTE = /^(?:counts|chat|chat\/(?:start|group)|chat\/\d{1,12}(?:\/(?:send|read|typing|add|remove|leave|rename))?|messages|messages\/\d{1,12}(?:\/(?:read|archive))?)$/;
const QUERY_KEYS = new Set(['after', 'before', 'folder', 'page', 'search', 'role', 'kind', 'placeId']);

function queryOf(request) {
  const params = new URL(request.url).searchParams;
  const kept = new URLSearchParams();
  for (const [key, value] of params) {
    const ok = key === 'search' ? /^[0-9A-Za-z_ '.&!-]{0,50}$/.test(value) : /^[0-9A-Za-z_]{0,20}$/.test(value);
    if (QUERY_KEYS.has(key) && ok) kept.set(key, value);
  }
  const text = kept.toString();
  return text ? `?${text}` : '';
}

async function passOn(context, method, route, { needsSession = true, limit = MAX_BODY } = {}) {
  const { request } = context;
  if (request.method !== method) return reply({ error: `Use ${method}.` }, 405);
  if (method === 'POST' && !sameOrigin(request)) return reply({ error: 'Do this from this site.' }, 403);
  const token = sessionOf(request);
  if (!token && needsSession) return reply({ error: 'Log in first.' }, 401);
  let body = null;
  if (method === 'POST') {
    body = await readBody(request, limit);
    if (!body) return reply({ error: 'That was too long.' }, 400);
  }
  const result = await ask(context, method, `${route}${method === 'GET' ? queryOf(request) : ''}`, { token, body });
  if (result.status === 401) return reply({ error: 'Log in first.' }, 401, token ? clearedCookie() : null);
  if (result.status === 404 && /unknown launcher request/i.test(String(result.data.error || ''))) {
    return reply({ error: "The game server doesn't have this yet." }, 404);
  }
  return reply(result.data, result.status >= 500 ? 502 : result.status);
}

const ECONOMY_ROUTE = /^(?:membership(?:\/buy|\/renew)?|limiteds\/(?:of|item)\/\d{1,15}|limiteds\/\d{1,12}\/sell|trades|trades\/\d{1,12}(?:\/(?:accept|decline))?)$/;
const FORUM_ROUTE = /^forum(?:\/\d{1,3}(?:\/threads)?|\/thread\/\d{1,12}(?:\/(?:reply|moderate|delete))?|\/post\/\d{1,12}\/(?:edit|delete|report))?$/;
const GROUP_ROUTE = /^groups(?:\/mine|\/of\/\d{1,15}|\/\d{1,15}(?:\/(?:members|wall|requests|join|leave|settings|roles|transfer|emblem|emblem\/remove|shout|delete|requests\/\d{1,15}\/(?:accept|decline)|members\/\d{1,15}\/(?:rank|kick)|wall\/\d{1,12}\/delete))?)?$/;
const MAX_EMBLEM = 1024 * 1024;

// A group picture (PNG or JPG) or your avatar's (PNG): the bytes, passed on
// as they are.
async function pictureUpload(context, route, types = /^image\/(?:png|jpeg)$/i) {
  const { request } = context;
  if (!sameOrigin(request)) return reply({ error: 'Do this from this site.' }, 403);
  const token = sessionOf(request);
  if (!token) return reply({ error: 'Log in first.' }, 401);
  const type = String(request.headers.get('Content-Type') || '');
  if (!types.test(type)) return reply({ error: 'Use a PNG or JPG picture.' }, 415);
  if (Number(request.headers.get('Content-Length') || 0) > MAX_EMBLEM) return reply({ error: 'Pictures can be up to 1 MB.' }, 413);
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_EMBLEM) return reply({ error: 'Pictures can be up to 1 MB.' }, 413);
  const headers = Object.assign({ Accept: 'application/json', 'User-Agent': 'rbx2017-site', Authorization: `Bearer ${token}`, 'Content-Type': type }, visitorHeaders(context));
  try {
    const response = await fetch(`${gameServer(context.env)}/api/launcher/${route}`, { method: 'POST', headers, body: bytes, signal: AbortSignal.timeout(20000) });
    let data = {};
    try { data = await response.json(); } catch (error) { data = {}; }
    if (route.startsWith('avatar/image') && response.ok && /^\d{1,15}$/.test(String(data.userId))) {
      await Promise.all(['', '/60', '/100', '/150', '/250', '/420'].flatMap((size) => [`/avatar/${data.userId}${size}`, `/headshot/${data.userId}${size}`]).map((key) => forget(context, key)));
    }
    return reply(data, response.status >= 500 ? 502 : response.status);
  } catch (error) {
    return reply({ error: 'The game server did not answer. Try again in a minute.' }, 502);
  }
}

// What the avatar page draws you with (js/avatar3d.js): an item's parts, its
// meshes and pictures, and the few body files of the 2017 client. Signed-in
// pages only, and kept at the edge, so the game server is rarely asked.
const LOOK_FILE = /^(?:fonts\/(?:R15)?Composit[A-Za-z]{4,20}\.mesh|fonts\/(?:torso|leftarm|rightarm|leftleg|rightleg)\.mesh|avatar\/heads\/head\.mesh|textures\/face\.png)$/;

function lookRoute(context, what) {
  if (context.request.method !== 'GET') return reply({ error: 'Use GET.' }, 405);
  if (!sessionOf(context.request)) return reply({ error: 'Log in first.' }, 401);
  const server = gameServer(context.env);
  const [, kind, id] = /^(item|asset)\/(\d{1,19})$/.exec(what) || [];
  if (kind === 'item' && madeHere(id)) return madeItem(context, id);
  if (kind === 'item') {
    return cached(context, `/look/${what}`, async () => {
      const result = await ask(context, 'GET', `item/${id}`);
      if (result.status !== 200) throw new Error(`HTTP ${result.status}`);
      return { status: 200, type: 'application/json; charset=utf-8', body: JSON.stringify({ item: result.data.item || null }), maxAge: 24 * 3600 };
    });
  }
  if (kind === 'asset' && madeHere(id)) return publicOrOwn(context, id, `asset/?id=${id}`, () => cached(context, `/look/${what}`, () => noSpare(lookFile(`${server}/asset/?id=${id}`, 300))));
  if (kind === 'asset') return cached(context, `/look/${what}`, () => lookFile(`${server}/asset/?id=${id}`, 7 * 24 * 3600));
  const file = what.replace(/^client\//, '');
  if (file === what || !LOOK_FILE.test(file)) return reply({ error: 'No such file.' }, 404);
  return cached(context, `/look/${what}`, () => lookFile(`${server}/content/${file}`, 7 * 24 * 3600));
}

// Clothes made here may be changed or go, and wait for an admin at first:
// asked for with the session, and not kept.
async function madeItem(context, id) {
  const result = await ask(context, 'GET', `item/${id}`, { token: sessionOf(context.request) });
  return result.status === 200 ? reply({ item: result.data.item || null }) : reply({ error: 'No such item.' }, result.status >= 500 ? 502 : 404);
}

// GET /api/game/<placeId>/mine: your own vote, the badges and passes you
// have, and whether a paid game is yours. A private game you may play isn't
// in the public list, so it comes whole ("game", "page").
async function gameMine(context, placeId) {
  if (context.request.method !== 'GET') return reply({ error: 'Use GET.' }, 405);
  const token = sessionOf(context.request);
  if (!token) return reply({ error: 'Log in first.' }, 401);
  const result = await ask(context, 'GET', `game/${placeId}`, { token });
  if (result.status === 403 && result.data.reason === 'private') return reply({ error: 'This game is private.', reason: 'private' }, 403);
  if (result.status !== 200) return refused(result, 'The game server did not answer.');
  const votes = result.data.votes || {};
  const have = (list) => (Array.isArray(list) ? list : []).filter((item) => item && item.owned).slice(0, 200).map((item) => String(item.id));
  const n = (value) => (Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
  const hidden = result.data.game;
  return reply({
    owned: Boolean(result.data.owned), price: n(result.data.price),
    favorite: Boolean(result.data.favorite), favorites: n(result.data.favorites),
    game: hidden ? Object.assign(trimGame(hidden), { private: true, picture: hidden.thumbnail ? `/api/creator/game-icon/${placeId}?v=${encodeURIComponent(hidden.thumbnail)}` : null }) : undefined,
    page: hidden ? trimPage(result.data, placeId) : undefined,
    votes: { up: n(votes.up), down: n(votes.down), mine: votes.mine === 1 || votes.mine === -1 ? votes.mine : 0 },
    canVote: Boolean(result.data.canVote), badges: have(result.data.badges), passes: have(result.data.passes),
  });
}

function announcements(context) {
  if (context.request.method !== 'GET') return reply({ error: 'Use GET.' }, 405);
  return cached(context, '/announcements', async () => {
    const result = await ask(context, 'GET', 'announcements');
    if (result.status !== 200) throw new Error(`HTTP ${result.status}`);
    const list = (Array.isArray(result.data.announcements) ? result.data.announcements : []).slice(0, 10).map((item) => ({
      id: str(String(item.id || ''), 40), title: str(item.title, 200), text: str(item.text, 2000), level: str(item.level, 20), at: str(item.postedAt, 40),
    }));
    return { status: 200, type: 'application/json; charset=utf-8', body: JSON.stringify({ announcements: list }), maxAge: 60 };
  });
}

function socialRoute(context, route) {
  const method = context.request.method === 'POST' ? 'POST' : 'GET';
  if (route === 'friends/all') return passOn(context, 'GET', 'friends');
  if (route === 'account/settings' || route === 'account/game') return passOn(context, method, route);
  if (route === 'badges') {
    return cached(context, '/badges', async () => {
      const result = await ask(context, 'GET', 'badges');
      return { status: result.status, type: 'application/json; charset=utf-8', body: JSON.stringify(result.data), maxAge: 3600 };
    });
  }
  if (/^(?:follow|unfollow|block|unblock|report|profile|profile\/games)$/.test(route)) return passOn(context, 'POST', route);
  if (route === 'following') return passOn(context, 'GET', 'following');
  if (route === 'my/games') return passOn(context, 'GET', 'my-games');
  if (route === 'my/private-servers') return passOn(context, method, 'private-servers');
  if (/^my\/private-servers\/(?:redeem|[0-9a-f]{12}\/(?:rename|friends|code|delete|leave))$/.test(route)) return passOn(context, 'POST', route.slice(3));
  // What you wear and your saved outfits; the pictures are public, like avatars.
  if (route === 'my/avatar/image') {
    if (method !== 'POST') return reply({ error: 'Use POST.' }, 405);
    // ?head=1: the head alone, sent after the whole picture.
    const head = new URL(context.request.url).searchParams.get('head') === '1';
    return pictureUpload(context, head ? 'avatar/image?head=1' : 'avatar/image', /^image\/png$/i);
  }
  // A new outfit comes with its picture (as base64).
  if (/^my\/(?:avatar|outfits)$/.test(route)) return passOn(context, method, route.slice(3), { limit: route === 'my/outfits' ? 2 * MAX_EMBLEM : MAX_BODY });
  if (route.startsWith('look/')) return lookRoute(context, route.slice(5));
  if (/^my\/outfits\/[0-9a-f]{12}\/(?:wear|rename|delete)$/.test(route)) return passOn(context, 'POST', route.slice(3));
  let match;
  if ((match = /^outfit-image\/(\d{1,15})\/([0-9a-f]{12})$/.exec(route))) {
    if (method !== 'GET') return reply({ error: 'Use GET.' }, 405);
    // With clothes that wait for an admin only its owner gets it.
    return publicOrOwn(context, match[2], `api/launcher/${route}`, () => cached(context, `/${route}`, () => image(`${gameServer(context.env)}/api/launcher/${route}`, 24 * 3600)));
  }
  if ((match = /^game\/(\d{1,15})\/(vote|buy|favorite|mine)$/.exec(route))) {
    return match[2] !== 'mine' ? passOn(context, 'POST', route) : gameMine(context, match[1]);
  }
  if (route === 'announcements') return announcements(context);
  if ((match = /^friends\/(request|accept|decline|cancel|remove)$/.exec(route))) return passOn(context, 'POST', `friends/${match[1]}`);
  if (route === 'people') return passOn(context, 'GET', 'people', { needsSession: false });
  // The forums: reading is open, posting needs the session (lib/forumapi.js on the game server).
  if (FORUM_ROUTE.test(route)) return passOn(context, method, route, { needsSession: method === 'POST' });
  // Builders Club, limiteds and trades (lib/economyapi.js on the game server).
  if (ECONOMY_ROUTE.test(route)) {
    const open = method === 'GET' && /^limiteds\/(?:of|item)\//.test(route);
    return passOn(context, method, route, { needsSession: !open });
  }
  // Groups: pages are public, changes need the session (lib/groupapi.js on the game server).
  if (GROUP_ROUTE.test(route)) {
    if (method === 'POST' && /^groups\/\d{1,15}\/emblem$/.test(route)) return pictureUpload(context, route);
    return passOn(context, method, route, { needsSession: method === 'POST' || route === 'groups/mine' });
  }
  if ((match = /^group-emblem\/(\d{1,15})$/.exec(route))) {
    if (method !== 'GET') return reply({ error: 'Use GET.' }, 405);
    const version = (new URL(context.request.url).searchParams.get('v') || '').replace(/[^0-9a-z]/g, '').slice(0, 16);
    return cached(context, `/group-emblem/${match[1]}?v=${version}`, () => image(`${gameServer(context.env)}/group-thumbnail/image?groupId=${match[1]}`, version ? 7 * 24 * 3600 : 300));
  }
  if ((match = /^profile\/(\d{1,15})$/.exec(route))) return passOn(context, 'GET', `profile/${match[1]}`, { needsSession: false });
  if ((match = /^talk\/(.+)$/.exec(route)) && TALK_ROUTE.test(match[1])) return passOn(context, method, match[1]);
  return null;
}

// Play: a join ticket for the signed-in account. The page puts it in the
// rbx2017:// link; launchers from 1.25.0 start the game client with it at
// once, older ones open their window and join by themselves. Signed out:
// {ticket: null}, and the launcher plays as its own account (or a guest).
// Tickets last 5 minutes and name one server.
async function playTicket(context) {
  const { request } = context;
  if (request.method !== 'POST') return reply({ error: 'Use POST.' }, 405);
  if (!sameOrigin(request)) return reply({ error: 'Play from this site.' }, 403);
  const body = await readBody(request);
  const placeId = body && /^\d{1,15}$/.test(String(body.placeId || '')) ? String(body.placeId) : null;
  const server = body && /^[0-9a-f]{8,64}$/i.test(String(body.server || '')) ? String(body.server).toLowerCase() : null;
  const privateId = body && /^[0-9a-f]{12}$/.test(String(body.private || '')) ? String(body.private) : null;
  if (!placeId) return reply({ error: 'No such game.' }, 400);
  const token = sessionOf(request);
  if (!token) return privateId ? reply({ error: 'Log in to join a private server.' }, 401) : reply({ ticket: null });
  const result = await ask(context, 'POST', 'join', { token, body: privateId ? { privateId } : server ? { gameId: server } : { placeId } });
  if (result.status === 401) return reply({ error: 'Your sign-in ran out. Log in again.' }, 401, token ? clearedCookie() : null);
  if (result.status === 202) {
    return reply({ starting: true, message: String(result.data.message || 'Starting a server…').slice(0, 120), retryMs: Math.min(5000, Math.max(1000, Number(result.data.retryMs) || 2000)) }, 202);
  }
  const ticket = String(result.data.ticket || '');
  const game = result.data.game || {};
  if (result.status !== 200 || !/^[0-9a-f]{32}$/.test(ticket) || !/^[0-9a-f]{8,64}$/i.test(String(game.id || ''))) return refused(result, 'That did not work. Try again.');
  return reply({
    ticket,
    game: { id: String(game.id).toLowerCase(), placeId: String(game.placeId || placeId), name: String(game.name || ''), connect: game.connect === 'direct' ? 'direct' : '' },
    name: String(result.data.name || ''),
    guest: Boolean(result.data.guest),
  });
}

// Handles the account routes -> a Response, or null for other routes.
export async function accountRoute(context, route) {
  const social = socialRoute(context, route);
  if (social) return social;
  if (/^(?:ads|spots)(?:\/|$)/.test(route)) return adsRoute(context, route);
  if (route === 'account/security' || ACCOUNT_ROUTE.test(route)) return accountSettings(context, route);
  if (route === 'moderation/acknowledge' || route === 'moderation/appeal') return moderation(context, route.slice(11));
  if (route === 'login') return signIn(context, 'signin');
  if (/^login\/(?:verify|external|poll)$/.test(route)) return secondStep(context, route.slice(6));
  if (route === 'signup') return signIn(context, 'signup');
  if (route === 'logout') return signOut(context);
  if (route === 'play') return playTicket(context);
  if (route === 'me' || route === 'friends' || route === 'my/robux') {
    if (context.request.method !== 'GET') return reply({ error: 'Use GET.' }, 405);
    return route === 'me' ? me(context) : route === 'friends' ? friends(context) : myRobux(context);
  }
  if (route === 'catalog') {
    if (context.request.method !== 'GET') return reply({ error: 'Use GET.' }, 405);
    return catalogList(context);
  }
  if (route === 'buy') return buy(context);
  if (route === 'password') return password(context);
  let shop;
  if ((shop = /^item\/(\d{1,15})$/.exec(route))) {
    if (context.request.method !== 'GET') return reply({ error: 'Use GET.' }, 405);
    return itemPage(context, shop[1]);
  }
  if ((shop = /^bundle\/(\d{1,15})$/.exec(route))) {
    if (context.request.method !== 'GET') return json({ error: 'Use GET.' }, 405);
    return bundleParts(context, shop[1]);
  }
  if ((shop = /^inventory\/(\d{1,15})$/.exec(route))) {
    if (context.request.method !== 'GET') return json({ error: 'Use GET.' }, 405);
    return inventoryPage(context, shop[1]);
  }
  // Item pictures (the site only shows its own images): cached for a week.
  if ((shop = /^(asset|bundle)-thumb\/(\d{1,15})(?:\/(150|250))?$/.exec(route))) {
    if (context.request.method !== 'GET' && context.request.method !== 'HEAD') return json({ error: 'Use GET.' }, 405);
    const [, kind, id, size = '420'] = shop;
    if (kind === 'asset' && madeHere(id)) return thumbOf(context, id, size);
    const path = kind === 'asset' ? `asset-thumbnail/image?assetId=${id}&width=${size}&height=${size}` : `bundle-thumbnail/image?bundleId=${id}&width=${size}&height=${size}`;
    return cached(context, `/${kind}-thumb3/${id}/${size}`, () => image(`${gameServer(context.env)}/${path}`, 7 * 24 * 3600, true));
  }
  const match = /^(avatar|headshot)\/(\d{1,15})(?:\/(60|100|150|250|420))?$/.exec(route);
  if (match) {
    if (context.request.method !== 'GET' && context.request.method !== 'HEAD') return json({ error: 'Use GET.' }, 405);
    // Only for signed-in pages, so crawlers don't walk made-up IDs.
    if (!sessionOf(context.request)) return json({ error: 'Sign in first.' }, 401);
    const [, kind, id, size] = match;
    const query = [kind === 'headshot' ? 'head=1' : '', size ? `size=${size}` : ''].filter(Boolean).join('&');
    return cached(context, `/${route}`, () => image(`${gameServer(context.env)}/api/launcher/picture/${id}${query && `?${query}`}`, 300, true));
  }
  return null;
}
