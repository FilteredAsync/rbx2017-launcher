'use strict';

// What players call to make things and to use the Library, for the launcher
// and the website (below api/launcher/; the website's are the same below
// /api/, site/lib/store.js). The rules are in lib/userassets.js and
// lib/library.js.
//
//   GET    user-assets?type=11     (session) yours, newest first: { items, limits: { perDay, left, waiting, maxWaiting }, trusted }
//   POST   user-assets             (session) { type, name, description, file (base64), share } -> { item }
//   GET    user-assets/<id>        one of yours, or one that is public: { item, pay: { share, pendingDays } }
//   POST   user-assets/<id>        (session) { name?, description?, price?, forSale?, share? } -> { item }
//   DELETE user-assets/<id>        (session) -> { ok, kept }
//   GET    library?category=&search=&page=&by=&creator=   -> { items, page, more }
//   GET    library/<id>            -> { item }
//   POST   library/<id>/take       (session) into your things; DELETE takes it out
//
//   const storeApi = require('./storeapi')({ sendJson, jsonBody });
//   if (storeApi.handles(action)) return storeApi.route(ctx, account(ctx), action, method);

const creatorstore = require('./creatorstore');
const library = require('./library');
const userassets = require('./userassets');

const LISTED = 500;

module.exports = function storeApi({ sendJson, jsonBody }) {
  const reply = (ctx, result) => (result.error ? sendJson(ctx, result.status || 400, { error: result.error }) : sendJson(ctx, 200, result));
  const shown = (ctx, result, who) => reply(ctx, result.item ? { item: userassets.view(result.item, who) } : result);

  // One upload at a time per player: each takes the server some work.
  const busy = new Set();
  async function upload(ctx, who) {
    if (busy.has(who.userId)) return sendJson(ctx, 429, { error: 'Your last upload is still on its way. Wait a moment.' });
    const stop = userassets.closed(who.userId);
    if (stop) return reply(ctx, stop); // before 14 MB are read
    busy.add(who.userId);
    try {
      const limit = Math.max(...Object.values(userassets.TYPES).map((type) => type.max)) * 1024 * 1024;
      const body = await jsonBody(ctx, Math.ceil(limit * 1.4) + 64 * 1024);
      const text = typeof body.file === 'string' ? body.file.replace(/^data:[\w.+/-]{0,100};base64,/, '') : '';
      return shown(ctx, await userassets.create(who.userId, {
        type: body.type, name: body.name, description: body.description, share: body.share === true, bytes: Buffer.from(text, 'base64'),
      }, { trusted: who.admin === true }), who);
    } finally {
      busy.delete(who.userId);
    }
  }

  async function mine(ctx, who, id, method) {
    const trusted = who && who.admin === true;
    if (!id && method === 'GET') {
      const type = /^\d{1,2}$/.test(String(ctx.queryLower.type || '')) ? Number(ctx.queryLower.type) : null;
      const list = userassets.list((item) => item.by === who.userId && !item.hidden && (type === null ? item.type !== 1 : item.type === type));
      return sendJson(ctx, 200, {
        items: list.slice(0, LISTED).map((item) => userassets.view(item, who)), limits: type === null ? null : userassets.limits(who.userId, type),
        trusted: trusted || userassets.isTrusted(who.userId),
      });
    }
    if (!id) return method === 'POST' ? upload(ctx, who) : sendJson(ctx, 405, { error: 'use GET or POST' });
    if (method === 'GET') {
      const item = userassets.get(id);
      const may = item && !item.of && (userassets.isOpen(item) || (who && (who.userId === item.by || who.admin)));
      return may ? sendJson(ctx, 200, { item: userassets.view(item, who), pay: creatorstore.rules() }) : sendJson(ctx, 404, { error: 'No such item.' });
    }
    if (method === 'POST') return shown(ctx, userassets.change(id, who.userId, await jsonBody(ctx), { trusted }), who);
    if (method === 'DELETE') return reply(ctx, userassets.remove(id, who.userId));
    return sendJson(ctx, 405, { error: 'use GET, POST or DELETE' });
  }

  async function route(ctx, who, action, method) {
    const [area, id, take] = action.split('/');
    const open = method === 'GET' && (area === 'library' || Boolean(id));
    if (!who && !open) return sendJson(ctx, 401, { error: 'Sign in first.' });
    if (area === 'user-assets') return mine(ctx, who, id, method);
    if (take) {
      if (method === 'POST') return reply(ctx, await library.take(who, id));
      return method === 'DELETE' ? reply(ctx, library.untake(who, id)) : sendJson(ctx, 405, { error: 'use POST or DELETE' });
    }
    if (method !== 'GET') return sendJson(ctx, 405, { error: 'use GET' });
    return reply(ctx, id ? await library.item(id, who) : await library.search(ctx.queryLower, who, ctx.remote));
  }

  return { handles: (action) => /^(?:user-assets(?:\/\d{10})?|library(?:\/[1-9]\d{0,14}(?:\/take)?)?)$/.test(action), route };
};
