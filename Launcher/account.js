'use strict';

// Signing in to the host's web server, the avatar editor's requests, and the
// launcher-net:// protocol that hands the window pictures, meshes and item
// data from that server (and a few of the client's own files).
//
// Accounts with 2-step verification answer a password with a challenge
// instead of a session: signIn() returns { twoStep, challenge, methods }, and
// verifySignIn() or pollSignIn() finishes it. The server says in several
// answers whether an admin (or the text filter) warned or banned the account;
// onModeration() hears of it (ipc-extra.js passes it to the window).
//
// Sessions are kept per server in config/session.json:
//   { "<server address>": { "token": "...", "name": "...", "userId": 123, "admin": false } }
// They are the same accounts Studio uses; the token is sent as
// "Authorization: Bearer <token>" (Webserver/node/lib/launcherapi.js).
//
//   launcher-net://server/<path>?...   GET <server>/<path>?... (only the paths below)
//   launcher-net://client/<path>       Client/content/<path> (meshes, textures, fonts)

const fs = require('fs');
const path = require('path');

const SERVER_PATHS = /^(?:asset\/?|asset-thumbnail\/image|bundle-thumbnail\/image|group-thumbnail\/image|avatar-thumbnail\/image|headshot-thumbnail\/image|api\/launcher\/item\/\d{1,19}|api\/launcher\/ads\/[0-9a-f]{1,32}\/image|api\/launcher\/creator\/product-icon\/\d{1,15}|api\/launcher\/picture\/\d{1,15}|api\/launcher\/art\/(?:[a-z0-9-]{1,40}\/)?[a-z0-9-]{1,40}\.(?:svg|png)|api\/launcher\/outfit-image\/\d{1,15}\/[0-9a-f]{12}|api\/thumbnails\/\d{1,15})$/i;
const CLIENT_TYPES = { '.mesh': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp3': 'audio/mpeg' };
const CACHE_LIMIT = 160 * 1024 * 1024;
// Pictures of avatars change when players save; everything else is fixed by ID.
const UNCACHED = /^(?:avatar-thumbnail|headshot-thumbnail|api\/thumbnails|api\/launcher\/picture)/i;
// Things players made (lib/userassets.js) are asked for with the sign-in, as
// some are only for their maker yet, and may change or go.
const MADE_HERE = (relative, search) => /^21[34]\d{7}$/.test((/^api\/launcher\/item\/(\d+)$/i.exec(relative) || /^\?(?:.*&)?(?:id|assetId)=(\d+)(?:&|$)/i.exec(search) || [])[1] || '');

module.exports = function accountModule({ ROOT, lib }) {
  const FILE = path.join(ROOT, 'config', 'session.json');

  function serverUrl(centralUrl) {
    const saved = (lib('joining').loadConfig() || {}).centralUrl || '';
    const url = lib('proxy').normalizeCentralUrl(centralUrl || saved);
    if (url === null) throw new Error('Set your server address first (Settings, Account Info).');
    return url;
  }

  function loadSessions() {
    try {
      const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    } catch (error) {
      return {};
    }
  }

  function saveSessions(sessions) {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, `${JSON.stringify(sessions, null, 2)}\n`);
  }

  function session(url) {
    const entry = loadSessions()[url];
    return entry && /^[0-9a-f]{64}$/.test(String(entry.token || '')) ? entry : null;
  }

  // The last answer to each question: the server says when it is still the same.
  const answers = new Map(); // address and session -> { etag, text }
  const MAX_ANSWERS = 40;

  // route: under /api/launcher/, or a whole path after /api ("/catalog/search?...").
  async function request(url, method, route, { body = null, token = null, bytes = null, type = 'image/png', timeoutMs = 20000 } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    let payload;
    if (bytes) {
      headers['Content-Type'] = type;
      payload = bytes;
    } else if (body) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const address = `${url}/api${route.startsWith('/') ? route : `/launcher/${route}`}`;
    const key = `${address} ${token || ''}`;
    const last = method === 'GET' ? answers.get(key) : null;
    if (last) headers['If-None-Match'] = last.etag;
    let response;
    try {
      response = await fetch(address, { method, headers, body: payload, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      const reason = error.name === 'TimeoutError' ? 'it did not answer in time' : (error.cause && error.cause.code) || error.message;
      const failure = new Error(`Could not reach your server (${reason}).`);
      failure.offline = true;
      throw failure;
    }
    let data = {};
    if (response.status === 304 && last) {
      data = JSON.parse(last.text);
    } else {
      let text = '';
      try { text = await response.text(); data = JSON.parse(text); } catch (error) { data = {}; }
      const etag = response.headers.get('etag');
      answers.delete(key);
      if (method === 'GET' && response.ok && etag && text) answers.set(key, { etag, text });
      if (answers.size > MAX_ANSWERS) answers.delete(answers.keys().next().value);
    }
    if (!response.ok && response.status !== 304) {
      const failure = new Error(data.error || (response.status === 404
        ? 'Your server is too old for launcher accounts. The host needs to update its server files.'
        : `Your server answered HTTP ${response.status}.`));
      failure.status = response.status;
      failure.data = data;
      if (response.status === 403 && data.banned) tellModeration(data.moderation);
      throw failure;
    }
    if (token && data.moderation !== undefined) tellModeration(data.moderation);
    return data;
  }

  // A warning or a ban (null: none), from any answer that mentions it.
  let moderationListener = null;
  function tellModeration(moderation) {
    if (moderationListener) moderationListener(moderation || null);
  }

  // The server moved to another address: the same account works there.
  function carrySession(from, to) {
    const sessions = loadSessions();
    if (sessions[from] && !sessions[to]) {
      sessions[to] = sessions[from];
      saveSessions(sessions);
    }
  }

  function withSession(centralUrl) {
    const url = serverUrl(centralUrl);
    const entry = session(url);
    if (!entry) throw new Error('Sign in first.');
    return { url, token: entry.token };
  }

  function keepSession(url, data) {
    const sessions = loadSessions();
    sessions[url] = { token: data.token, name: data.account.name, userId: data.account.userId, admin: Boolean(data.account.admin) };
    saveSessions(sessions);
    return { account: data.account, created: Boolean(data.created) };
  }

  // -> { account, created }, or { twoStep, challenge, methods, error } when the
  // account wants a second step. That one is returned, not thrown: an error
  // on its way to the window keeps only its message.
  async function signIn({ centralUrl, name, password, mode, invitedBy }) {
    const url = serverUrl(centralUrl);
    try {
      return keepSession(url, await request(url, 'POST', 'login', { body: { name, password, mode: mode === 'signup' ? 'signup' : 'signin', invitedBy: mode === 'signup' && invitedBy ? String(invitedBy).slice(0, 21) : undefined } }));
    } catch (error) {
      const data = error.data || {};
      if (error.status !== 401 || !data.twoStep) throw error;
      return { twoStep: true, challenge: String(data.challenge || ''), methods: Array.isArray(data.methods) ? data.methods : ['totp', 'backup'], error: data.error || '' };
    }
  }

  // The second step: a code from the app or a backup code.
  async function verifySignIn({ centralUrl, challenge, method, code }) {
    const url = serverUrl(centralUrl);
    return keepSession(url, await request(url, 'POST', 'login/verify', {
      body: { challenge: String(challenge || ''), method: method === 'backup' ? 'backup' : 'totp', code: String(code || '').trim().slice(0, 40) },
    }));
  }

  // Or approving it with the linked Discord or Roblox account, in the browser.
  function approveSignIn({ centralUrl, challenge, provider }) {
    return open(centralUrl, 'POST', 'login/external', { body: { challenge: String(challenge || ''), provider: String(provider || '') } });
  }

  // Approved yet? -> { waiting: true }, { account } or { gone: true, error } (start over).
  async function pollSignIn({ centralUrl, challenge }) {
    const url = serverUrl(centralUrl);
    try {
      const data = await request(url, 'POST', 'login/poll', { body: { challenge: String(challenge || '') }, timeoutMs: 8000 });
      return data.token ? keepSession(url, data) : { waiting: true };
    } catch (error) {
      if (error.offline || error.status === 429 || error.status >= 500) return { waiting: true };
      return { gone: true, error: error.message };
    }
  }

  async function signOut(centralUrl) {
    const url = serverUrl(centralUrl);
    const entry = session(url);
    const sessions = loadSessions();
    delete sessions[url];
    saveSessions(sessions);
    if (entry) await request(url, 'POST', 'logout', { token: entry.token, timeoutMs: 5000 }).catch(() => {});
    return true;
  }

  // The signed-in account for this server: checked with the server when it
  // answers; kept as it was when the server cannot be reached.
  async function current(centralUrl) {
    let url;
    try { url = serverUrl(centralUrl); } catch (error) { return null; }
    const entry = session(url);
    if (!entry) return null;
    try {
      const data = await request(url, 'GET', 'me', { token: entry.token, timeoutMs: 8000 });
      // Renamed on the website or on another PC.
      if (data.account.name !== entry.name) keepSession(url, { token: entry.token, account: data.account });
      return { account: data.account, server: url, offline: false, moderation: data.moderation || null };
    } catch (error) {
      if (error.status === 401) {
        const sessions = loadSessions();
        delete sessions[url];
        saveSessions(sessions);
        return null;
      }
      return { account: { name: entry.name, userId: entry.userId, admin: entry.admin }, server: url, offline: true };
    }
  }

  async function authed(centralUrl, method, route, options = {}) {
    const { url, token } = withSession(centralUrl);
    return request(url, method, route, Object.assign({ token }, options));
  }

  // With the session when there is one (the server then says how you and
  // others relate), without it for guests.
  async function maybeAuthed(centralUrl, method, route, options = {}) {
    const url = serverUrl(centralUrl);
    const entry = session(url);
    return request(url, method, route, Object.assign({ token: entry ? entry.token : null }, options));
  }

  // The logs after a game or a failure (logsender.js), also from guests.
  const sendLogs = (centralUrl, bytes) => maybeAuthed(centralUrl, 'POST', 'logs', { bytes, type: 'application/gzip', timeoutMs: 60000 });

  async function open(centralUrl, method, route, options = {}) {
    return request(serverUrl(centralUrl), method, route, options);
  }

  // --- account settings (lib/accountapi.js; servers from 2026-12-24 on) ---

  const ACCOUNT_ROUTES = /^account\/(?:2fa\/(?:start|enable|disable|backup|provider)|link|link\/check|unlink)$/;

  // 2-step verification, linked accounts and the price of a new name; null on
  // a server from before them.
  async function security(centralUrl) {
    try {
      return await authed(centralUrl, 'GET', 'account/security', { timeoutMs: 10000 });
    } catch (error) {
      if (error.status === 404) return null;
      throw error;
    }
  }

  function changeSecurity(centralUrl, route, body) {
    if (!ACCOUNT_ROUTES.test(String(route || ''))) throw new Error('unknown account request');
    // Looking at a Roblox profile takes the server a moment.
    return authed(centralUrl, 'POST', route, { body: body || {}, timeoutMs: 30000 });
  }

  // -> { account, balance }; the session goes on under the new name.
  async function rename(centralUrl, { name, password }) {
    const { url, token } = withSession(centralUrl);
    const data = await request(url, 'POST', 'account/username', { token, body: { name: String(name || '').trim(), password: String(password || '') } });
    keepSession(url, { token, account: data.account });
    return data;
  }

  // Join ticket for the client: the account's, or a guest's.
  // request: { placeId } | { gameId } | { privateId }; options: onWait, cancelled.
  async function joinTicket(centralUrl, request, guest, options = {}) {
    const url = serverUrl(centralUrl);
    const entry = guest ? null : session(url);
    if (!guest && !entry) throw new Error('Sign in first, or play as a guest.');
    return lib('joining').joinTicket(url, request, entry ? entry.token : null, options);
  }

  // What the game's protection says (guard.js), for accounts and guests; null
  // from a server that is too old for it.
  async function guard(centralUrl, body) {
    try {
      return await open(centralUrl, 'POST', 'guard', { body, timeoutMs: 10000 });
    } catch (error) {
      if (error.status === 404) return null;
      if (error.data && error.data.repair) return error.data;
      throw error;
    }
  }

  // --- launcher-net:// -------------------------------------------------------------------

  const cache = new Map();
  let cacheBytes = 0;

  function remember(key, entry) {
    cache.set(key, entry);
    cacheBytes += entry.bytes.length;
    while (cacheBytes > CACHE_LIMIT && cache.size > 1) {
      const [oldKey, old] = cache.entries().next().value;
      cache.delete(oldKey);
      cacheBytes -= old.bytes.length;
    }
  }

  function reply(entry) {
    return new Response(entry.bytes, {
      status: entry.status,
      headers: { 'Content-Type': entry.type, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' },
    });
  }

  function notFound(text) {
    return new Response(text || 'not found', { status: 404, headers: { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' } });
  }

  async function handleNet(request) {
    if (request.method !== 'GET') return notFound('GET only');
    const url = new URL(request.url);
    const relative = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    if (url.hostname === 'client') {
      const base = path.join(ROOT, 'Client', 'content');
      const file = path.resolve(base, relative);
      const type = CLIENT_TYPES[path.extname(file).toLowerCase()];
      if (!type || !file.startsWith(base + path.sep)) return notFound();
      try {
        return reply({ status: 200, type, bytes: fs.readFileSync(file) });
      } catch (error) {
        return notFound();
      }
    }
    if (url.hostname !== 'server' || !SERVER_PATHS.test(relative)) return notFound();
    let base;
    try { base = serverUrl(); } catch (error) { return notFound('no server set'); }
    const target = `${base}/${relative}${url.search}`;
    // A game's picture asked for by its version (?v=) never changes.
    const madeHere = MADE_HERE(relative, url.search);
    const cacheable = (!UNCACHED.test(relative) && !madeHere) || (/^api\/thumbnails/i.test(relative) && /[?&]v=\w/.test(url.search));
    if (cacheable && cache.has(target)) {
      const entry = cache.get(target);
      cache.delete(target); // most recently used last
      cache.set(target, entry);
      return reply(entry);
    }
    try {
      // An outfit with clothes that wait for an admin: only its owner gets the picture.
      const mine = madeHere || /^api\/launcher\/outfit-image\//i.test(relative) ? session(base) : null;
      const response = await fetch(target, { headers: mine ? { Authorization: `Bearer ${mine.token}` } : {}, signal: AbortSignal.timeout(30000) });
      const entry = {
        status: response.status,
        type: response.headers.get('content-type') || 'application/octet-stream',
        bytes: Buffer.from(await response.arrayBuffer()),
      };
      // An item's picture that is only there until a better one is made says
      // so: it may be kept for 10 minutes, the others for a day.
      const rule = response.headers.get('cache-control') || '';
      const keep = /max-age=(\d+)/.exec(rule);
      const forNow = /-thumbnail\//i.test(relative) && keep && Number(keep[1]) < 3600;
      if (cacheable && response.ok && !forNow && !/no-store/i.test(rule)) remember(target, entry);
      return reply(entry);
    } catch (error) {
      return new Response('server unreachable', { status: 502, headers: { 'Access-Control-Allow-Origin': '*' } });
    }
  }

  return {
    serverUrl,
    // True when the launcher is signed in on that server (no check with it).
    signedIn: (centralUrl) => Boolean(session(serverUrl(centralUrl))),
    carrySession,
    signIn,
    verifySignIn,
    approveSignIn,
    pollSignIn,
    signOut,
    current,
    security,
    changeSecurity,
    rename,
    // Warnings and bans (lib/moderation.js on the server).
    onModeration: (listener) => { moderationListener = listener; },
    acknowledge: (centralUrl) => authed(centralUrl, 'POST', 'moderation/acknowledge', { body: { read: true } }),
    appeal: (centralUrl, { id, text }) => authed(centralUrl, 'POST', 'moderation/appeal', { body: { id: String(id || ''), text: String(text || '').slice(0, 1000) } }),
    // Ad banners: { ad } or { ad: null } (lib/ads.js on the server).
    ad: (centralUrl, size) => {
      if (!['leaderboard', 'skyscraper', 'rectangle'].includes(size)) throw new Error('unknown ad size');
      return open(centralUrl, 'GET', `ads?size=${size}&where=launcher&reports=1`, { timeoutMs: 8000 });
    },
    adSeen: (centralUrl, id) => {
      if (!/^[0-9a-f]{1,32}$/.test(String(id || ''))) throw new Error('unknown ad');
      return open(centralUrl, 'POST', `ads/${id}/seen`, { body: {}, timeoutMs: 8000 });
    },
    adClicked: (centralUrl, id) => {
      if (!/^[0-9a-f]{1,32}$/.test(String(id || ''))) throw new Error('unknown ad');
      return open(centralUrl, 'POST', `ads/${id}/click`, { body: { from: 'launcher' }, timeoutMs: 8000 });
    },
    // The games you made, and which of them your profile shows.
    myGames: (centralUrl) => authed(centralUrl, 'GET', 'creator/games', { timeoutMs: 12000 }),
    showGames: (centralUrl, placeIds) => authed(centralUrl, 'POST', 'profile/games', {
      body: { placeIds: (Array.isArray(placeIds) ? placeIds : []).map(String).filter((id) => /^\d{1,15}$/.test(id)) },
    }),
    // The catalog like the website's (lib/catalogsearch.js): a category tree,
    // filters, sorts and numbered pages -> { items, total, page, pages, perPage }.
    browse: (centralUrl, wanted) => {
      const query = new URLSearchParams();
      for (const key of ['category', 'sub', 'keyword', 'creator', 'min', 'max', 'free', 'sort', 'era', 'unavailable', 'page']) {
        const value = wanted && wanted[key];
        if (value !== undefined && value !== null && value !== '' && value !== false) query.set(key, String(value).slice(0, 50));
      }
      return maybeAuthed(centralUrl, 'GET', `/catalog/search?${query}`, { timeoutMs: 30000 });
    },
    // An item's page in the catalog: price, type, who made it, whether you own it.
    itemInfo: (centralUrl, id) => {
      if (!/^\d{1,15}$/.test(String(id || ''))) throw new Error('unknown item');
      return maybeAuthed(centralUrl, 'GET', `item-info/${id}`, { timeoutMs: 20000 });
    },
    joinTicket,
    guard,
    sendLogs,
    privateServers: (centralUrl, placeId) => authed(centralUrl, 'GET', `private-servers${placeId ? `?placeId=${encodeURIComponent(String(placeId))}` : ''}`),
    createPrivateServer: (centralUrl, { placeId, name }) => authed(centralUrl, 'POST', 'private-servers', { body: { placeId: String(placeId || ''), name: String(name || '').slice(0, 40) } }),
    redeemPrivateCode: (centralUrl, code) => authed(centralUrl, 'POST', 'private-servers/redeem', { body: { code: String(code || '').slice(0, 20) } }),
    privateServerAction: (centralUrl, { id, verb, body }) => {
      if (!/^[0-9a-f]{12}$/.test(String(id || '')) || !['rename', 'friends', 'code', 'delete', 'leave'].includes(verb)) throw new Error('Unknown private server action.');
      return authed(centralUrl, 'POST', `private-servers/${id}/${verb}`, { body: body || {} });
    },
    handleNet,
    avatar: (centralUrl) => authed(centralUrl, 'GET', 'avatar'),
    saveAvatar: (centralUrl, body) => authed(centralUrl, 'POST', 'avatar', { body }),
    copyAvatar: (centralUrl) => authed(centralUrl, 'POST', 'avatar/copy', { timeoutMs: 40000 }),
    // head: the picture of the head, sent after the whole one.
    uploadAvatarImage: (centralUrl, bytes, guest, head) => (guest
      ? open(centralUrl, 'POST', `avatar/image?guest=1${head ? '&head=1' : ''}`, { bytes })
      : authed(centralUrl, 'POST', `avatar/image${head ? '?head=1' : ''}`, { bytes })),
    guestAvatar: (centralUrl) => open(centralUrl, 'GET', 'guest-avatar'),
    catalog: (centralUrl, { category, keyword, cursor }) => {
      const query = new URLSearchParams({ category: String(category || 'hats') });
      if (keyword) query.set('keyword', String(keyword).slice(0, 50));
      if (cursor) query.set('cursor', String(cursor));
      // With the session, items say whether you own them.
      return maybeAuthed(centralUrl, 'GET', `catalog?${query}`, { timeoutMs: 60000 });
    },
    // Buying (servers from 2026-11-19 on: items must be owned to be worn).
    buy: (centralUrl, { kind, id, price }) => authed(centralUrl, 'POST', 'buy', {
      body: { kind: kind === 'bundle' ? 'bundle' : 'asset', id: String(id || ''), price: price === null || price === undefined ? null : Number(price) },
      timeoutMs: 30000,
    }),
    inventory: (centralUrl, { userId, category }) => {
      const query = new URLSearchParams({ userId: String(userId || ''), category: String(category || 'hats') });
      // With the session, your own clothes that wait for an admin are listed too.
      return maybeAuthed(centralUrl, 'GET', `inventory?${query}`, { timeoutMs: 60000 });
    },
    changePassword: (centralUrl, { current, password }) => authed(centralUrl, 'POST', 'account/password', {
      body: { current: String(current || ''), password: String(password || '') },
    }),
    bundle: (centralUrl, id) => open(centralUrl, 'GET', `bundle/${encodeURIComponent(String(id))}`, { timeoutMs: 60000 }),
    item: (centralUrl, id) => maybeAuthed(centralUrl, 'GET', `item/${encodeURIComponent(String(id))}`, { timeoutMs: 60000 }),
    players: (centralUrl) => open(centralUrl, 'GET', 'players', { timeoutMs: 8000 }),
    announcements: (centralUrl) => open(centralUrl, 'GET', 'announcements', { timeoutMs: 8000 }),
    friends: (centralUrl) => authed(centralUrl, 'GET', 'friends', { timeoutMs: 8000 }),
    people: (centralUrl, search) => maybeAuthed(centralUrl, 'GET', `people?search=${encodeURIComponent(String(search || '').slice(0, 20))}`, { timeoutMs: 8000 }),
    profile: (centralUrl, userId) => maybeAuthed(centralUrl, 'GET', `profile/${encodeURIComponent(String(userId))}`, { timeoutMs: 8000 }),
    saveBio: (centralUrl, bio) => authed(centralUrl, 'POST', 'profile', { body: { bio: String(bio || '') } }),
    outfits: (centralUrl) => authed(centralUrl, 'GET', 'outfits'),
    saveOutfit: (centralUrl, body) => authed(centralUrl, 'POST', 'outfits', { body, timeoutMs: 40000 }),
    outfitAction: (centralUrl, id, verb, body) => {
      if (!/^[0-9a-f]{12}$/.test(String(id)) || !['wear', 'rename', 'delete'].includes(verb)) throw new Error('unknown outfit action');
      return authed(centralUrl, 'POST', `outfits/${id}/${verb}`, { body: body || {}, timeoutMs: 40000 });
    },
    friendAction: (centralUrl, verb, body) => {
      if (!['request', 'accept', 'decline', 'cancel', 'remove'].includes(verb)) throw new Error('unknown friends action');
      return authed(centralUrl, 'POST', `friends/${verb}`, { body });
    },
    presence: (centralUrl, body) => authed(centralUrl, 'POST', 'presence', { body, timeoutMs: 8000 }),
    // The games on the server, with your own private ones and the paid ones you have.
    games: (url) => maybeAuthed(url, 'GET', 'games', { timeoutMs: 10000 }),
    buyGame: (centralUrl, placeId, price) => authed(centralUrl, 'POST', `game/${encodeURIComponent(String(placeId))}/buy`, { body: { price: Number(price) }, timeoutMs: 15000 }),
    warm: (centralUrl, placeId) => maybeAuthed(centralUrl, 'POST', 'warm', { body: { placeId: String(placeId || '') }, timeoutMs: 8000 }),
    // A game's page: votes, badges and game passes (badges/passes null while the server first looks them up).
    gamePage: (centralUrl, placeId) => maybeAuthed(centralUrl, 'GET', `game/${encodeURIComponent(String(placeId))}`, { timeoutMs: 12000 }),
    vote: (centralUrl, placeId, vote) => authed(centralUrl, 'POST', `game/${encodeURIComponent(String(placeId))}/vote`, { body: { vote: Number(vote) } }),
    favorite: (centralUrl, placeId, on) => authed(centralUrl, 'POST', `game/${encodeURIComponent(String(placeId))}/favorite`, { body: { on: on === true } }),
    homeGames: (centralUrl) => authed(centralUrl, 'GET', 'my-games'), // played and favorites
    // Your Robux: {balance, earn, history} (servers from 2026-11-17 on).
    robux: (centralUrl) => authed(centralUrl, 'GET', 'robux', { timeoutMs: 8000 }),
    block: (centralUrl, userId, on) => authed(centralUrl, 'POST', on ? 'block' : 'unblock', { body: { userId: String(userId) } }),
    following: (centralUrl) => authed(centralUrl, 'GET', 'following', { timeoutMs: 8000 }),
    follow: (centralUrl, userId, on) => authed(centralUrl, 'POST', on ? 'follow' : 'unfollow', { body: { userId: String(userId) } }),
    // Builders Club, limited items and trades (servers from 2026-11-21 on).
    economy: (centralUrl, method, route, body) => {
      const path = String(route || '');
      const ok = /^(?:membership(?:\/buy|\/renew)?|limiteds\/(?:of|item)\/\d{1,15}|limiteds\/\d{1,12}\/sell|trades(?:\?kind=[a-z]{1,10})?|trades\/\d{1,12}(?:\/(?:accept|decline))?)$/.test(path);
      if (!ok) throw new Error('unknown request');
      if (method === 'POST') return authed(centralUrl, 'POST', path, { body: body || {}, timeoutMs: 15000 });
      return maybeAuthed(centralUrl, 'GET', path, { timeoutMs: 10000 });
    },
    // Groups (servers from 2026-11-21 on): reading works signed out too.
    groups: (centralUrl, method, route, body) => {
      const path = String(route || '');
      const [where, query = ''] = path.split('?');
      const okPath = /^groups(?:\/mine|\/of\/\d{1,15}|\/\d{1,15}(?:\/(?:members|wall|requests|join|leave|settings|roles|transfer|emblem\/remove|shout|delete|requests\/\d{1,15}\/(?:accept|decline)|members\/\d{1,15}\/(?:rank|kick)|wall\/\d{1,12}\/delete))?)?$/.test(where);
      const okQuery = /^(?:[a-z]{1,10}=[%0-9A-Za-z_.-]{0,80}(?:&|$)){0,3}$/.test(query);
      if (!okPath || !okQuery) throw new Error('unknown groups request');
      if (method === 'POST') return authed(centralUrl, 'POST', path, { body: body || {}, timeoutMs: 15000 });
      return maybeAuthed(centralUrl, 'GET', path, { timeoutMs: 10000 });
    },
    groupEmblem: (centralUrl, groupId, bytes) => {
      if (!/^\d{1,15}$/.test(String(groupId))) throw new Error('unknown group');
      return authed(centralUrl, 'POST', `groups/${groupId}/emblem`, { bytes: Buffer.from(bytes), timeoutMs: 30000 });
    },
    // Chat and private messages (servers from 2026-11-21 on; older ones answer 404).
    talk: (centralUrl, method, route, body) => {
      const verb = method === 'POST' ? 'POST' : 'GET';
      const path = String(route || '');
      const query = /^(?:chat\/\d{1,12}|messages)\?(?:[a-z]+=[0-9a-z]{0,12}&?){0,4}$/.test(path);
      const plain = /^(?:counts|chat|chat\/(?:start|group)|chat\/\d{1,12}(?:\/(?:send|read|typing|add|remove|leave|rename))?|messages|messages\/\d{1,12}(?:\/(?:read|archive))?)$/.test(path);
      if (!query && !plain) throw new Error('unknown chat request');
      return authed(centralUrl, verb, path, verb === 'POST' ? { body: body || {}, timeoutMs: 12000 } : { timeoutMs: 10000 });
    },
    // Privacy, notifications and language (accountsettings.js; servers from 3.0.0 on).
    settings: (centralUrl, change) => authed(centralUrl, change ? 'POST' : 'GET', 'account/settings', { body: change || null, timeoutMs: 10000 }),
    report: (centralUrl, { userId, reason, text }) => authed(centralUrl, 'POST', 'report', { body: { userId: String(userId), reason: String(reason || '').slice(0, 100), text: String(text || '').slice(0, 1000) } }),
  };
};
