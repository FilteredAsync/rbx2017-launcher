'use strict';

// Uploads on /manage: what players sent in and waits for an answer, what was
// decided, and whose uploads need none (lib/userassets.js). Same rights as
// the ads: the host key.
//
//   GET  api/manage/uploads?state=waiting|done&search=   { items, waiting, trusted: [{ userId, name }] }
//          waiting: longest waiting first. done: decided lately first; with a
//          search (name, maker or ID) also what never had to wait.
//   GET  api/manage/uploads/<id>/picture|worn|sound|scripts
//   POST api/manage/uploads/<id>            { approve: true } or { approve: false, reason }; was: the status the page
//                                           showed, version: the one it showed, 409 when either changed meanwhile
//   POST api/manage/uploads/<id>/takedown   { reason } -> { item, refunded, robux }
//   POST api/manage/uploads/trusted         { userId (or name), trusted } -> { trusted }

const fs = require('fs');
const accounts = require('./accounts');
const admin = require('./admin');
const userassets = require('./userassets');

const LISTED = 200;
const SOURCE = 20000;

module.exports = function uploadsApi({ sendJson, sendFile, jsonBody }) {
  const trusted = () => userassets.trusted().map((userId) => ({ userId, name: (accounts.byUserId(userId) || { name: `User ${userId}` }).name }));

  function view(item) {
    const { kind, name } = userassets.TYPES[item.type];
    const address = (what) => (userassets.anyFile(item.id, what) ? `/api/manage/uploads/${item.id}/${what === 'look' ? 'worn' : what}?v=${item.version}${Date.parse(item.updatedAt).toString(36)}&key=${userassets.keyFor(item.id, 'manage')}` : null);
    return {
      id: item.id, type: item.type, typeName: name, name: item.name, description: item.description, price: item.price || 0, forSale: Boolean(item.forSale),
      userId: item.by, by: userassets.makerOf(item).name, at: item.at, status: item.status, reason: item.reason || '', down: Boolean(item.down), removed: Boolean(item.hidden),
      reviewedBy: item.reviewedBy || null, reviewedAt: item.reviewedAt || null, width: item.width || null, height: item.height || null, size: item.size || 0,
      picture: item.image || kind === 'picture' ? address('picture') : null, worn: userassets.CLOTHES.has(item.type) ? address('look') : null,
      sound: kind === 'sound' ? address('file').replace('/file?', '/sound?') : null, seconds: item.seconds || null,
      scripts: item.scripts === undefined ? null : item.scripts, version: item.version, shared: Boolean(item.shared), sales: item.sales || 0,
    };
  }

  function list(ctx) {
    const words = String(ctx.queryLower.search || '').trim().toLowerCase().slice(0, 60);
    const fits = (item) => !words || item.id === words || item.name.toLowerCase().includes(words) || userassets.makerOf(item).name.toLowerCase().includes(words);
    let items;
    if (ctx.queryLower.state === 'done') {
      items = userassets.list((item) => item.status !== 'pending' && (words || item.reviewedAt || userassets.TYPES[item.type].waits)).filter(fits)
        .sort((a, b) => String(b.reviewedAt || b.at).localeCompare(String(a.reviewedAt || a.at)));
    } else items = userassets.list((item) => item.status === 'pending' && !item.hidden).filter(fits).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    sendJson(ctx, 200, { items: items.slice(0, LISTED).map(view), waiting: userassets.waiting(), trusted: trusted() });
  }

  // A model's scripts, to read before it goes into the Library.
  function scripts(id) {
    const found = userassets.anyFile(id);
    const instances = found ? require('./modelreader').read(fs.readFileSync(found.file)) : null;
    if (!instances) return null;
    const pathOf = (one) => { const names = []; for (let at = one; at && names.length < 20; at = at.parent) names.unshift(String(at.name || at.className).slice(0, 60)); return names.join('.'); };
    return instances.filter((one) => /^(?:Script|LocalScript|ModuleScript)$/.test(one.className)).slice(0, 200).map((one) => {
      const source = String(one.props.Source || '');
      return { name: pathOf(one), type: one.className, source: source.slice(0, SOURCE), cut: source.length > SOURCE };
    });
  }

  const reading = (ctx) => ctx.method === 'GET' || ctx.method === 'HEAD';
  function part(ctx, id, what) {
    if (!reading(ctx)) return sendJson(ctx, 405, { error: 'use GET' });
    if (what === 'scripts') {
      const list_ = scripts(id);
      return list_ ? sendJson(ctx, 200, { scripts: list_ }) : sendJson(ctx, 404, { error: 'That is gone.' });
    }
    const item = userassets.get(id);
    const found = item && (what !== 'sound' || item.type === 3) ? userassets.anyFile(id, { picture: 'picture', worn: 'look', sound: 'file' }[what]) : null;
    if (!found) return sendJson(ctx, 404, { error: 'That is gone.' });
    ctx.ranges = true; // or a sound can't be jumped in
    return sendFile(ctx, found.file, { 'Content-Type': found.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=3600', ETag: `"${id}-${item.version}-${Date.parse(item.updatedAt).toString(36)}"` });
  }

  // match[1]: what follows api/manage/uploads, with its slashes.
  return async function uploads(ctx, match) {
    const [id, action] = String(match[1] || '').split('/').filter(Boolean).map((one) => one.toLowerCase());
    const files = /^(?:picture|worn|sound|scripts)$/.test(action || '');
    // Pictures and sounds stand in the page by their address, which carries a key.
    if (!admin.allowed(ctx) && !(files && action !== 'scripts' && userassets.checkKey(id, ctx.queryLower.key, 'manage'))) return sendJson(ctx, 403, admin.DENIED);
    if (!id) return reading(ctx) ? list(ctx) : sendJson(ctx, 405, { error: 'use GET' });
    if (files) return part(ctx, id, action);
    if (ctx.method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
    const body = await jsonBody(ctx);
    if (id === 'trusted' && !action) {
      const account = body.name !== undefined ? accounts.byName(String(body.name).trim()) : accounts.byUserId(String(body.userId || ''));
      // Someone whose account is gone can still be taken off the list.
      const userId = account ? account.userId : body.trusted === false ? Number(body.userId) : 0;
      if (!(userId > 0)) return sendJson(ctx, 404, { error: 'No such player.' });
      userassets.trust(userId, body.trusted === true);
      return sendJson(ctx, 200, { trusted: trusted() });
    }
    const now = userassets.get(id);
    if (now && body.was && now.status !== body.was) return sendJson(ctx, 409, { error: now.status === 'approved' ? 'Someone approved this already.' : 'Someone turned down this already.' });
    if (now && body.version && now.version !== Number(body.version)) return sendJson(ctx, 409, { error: 'It was changed meanwhile. Look again.' });
    const who = admin.who(ctx);
    const by = (who && who.userId) || null;
    const result = !action ? userassets.review(id, body.approve === true, body.reason, by) : action === 'takedown' ? userassets.takeDown(id, body.reason, by) : { error: 'unknown uploads call', status: 404 };
    if (result.error) return sendJson(ctx, result.status || 400, { error: result.error });
    return sendJson(ctx, 200, Object.assign({}, result, { item: view(result.item) }));
  };
};
