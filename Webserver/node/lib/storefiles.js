'use strict';

// The files of what players make (lib/userassets.js) for games, Studio and
// the pages: hooks of asset/, asset-thumbnail/image and the Toolbox in
// lib/routes.js.
//
//   const files = require('./storefiles')({ send, sendFile, fail, fileEtag, notModified, redirectToCopy, playerOf, askingServer });
//   files.asset(ctx, id), files.thumbnail(ctx, id)   answer the request
//   files.bytesFor(ctx, id)                          { bytes, type, item } or null
//   files.viewerOf(ctx, id)                          who asks
//
// Something still waiting is only for its maker. A request says who it is
// from by one of these: the sign-in (launcher, website, Studio), the key in
// an address on the maker's page, the cookie the game client got when it
// joined, or the game server's own ID, which stands for the game's owner (their
// private models, loaded by their scripts; not its editors, or anybody could
// name you one and load yours). Not by its address: two players in one house
// share it.
//
// The game server also fetches the clothes a player wears, in any game. What
// it gets there only names the picture, so it gets that while they wait too;
// the picture itself each client asks for, and only the maker's gets it.
//
// What everybody may have is kept for 5 minutes by launchers and browsers,
// so what an admin takes down is gone soon; the rest nobody may keep.

const fs = require('fs');
const accounts = require('./accounts');
const places = require('./places');
const userassets = require('./userassets');
const { tile } = require('./typetiles');

const MAX_AGE = 300;

module.exports = function storeFiles({ send, sendFile, fail, fileEtag, notModified, redirectToCopy, playerOf, askingServer }) {
  function viewerOf(ctx, id) {
    if (ctx.queryLower.key && userassets.checkKey(id, ctx.queryLower.key)) return { userId: (userassets.get(id) || {}).by };
    const who = accounts.fromRequest(ctx.req);
    if (who) return who;
    const player = playerOf(ctx);
    if (player && player.via === 'cookie') return { userId: player.userId };
    const server = askingServer(ctx);
    const place = server && places.exists() ? places.get(places.universeOf(server.placeId) || server.placeId) : null;
    if (!place) return null;
    return place.owner ? { userId: 0, owners: [Number(place.owner.userId)] } : null;
  }

  const PRIVATE = { 'Cache-Control': 'private, no-store', Vary: 'Authorization, Cookie' };

  function answer(ctx, found) {
    if (!found.open) return sendFile(ctx, found.file, Object.assign({ 'Content-Type': found.type, 'X-Content-Type-Options': 'nosniff' }, PRIVATE));
    const etag = fileEtag(found.file);
    const headers = Object.assign({ 'Content-Type': found.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': `public, max-age=${MAX_AGE}`, 'X-Legacy-Asset-Cache': 'PLAYER' }, etag ? { ETag: etag } : {});
    if (notModified(ctx, etag, headers)) return undefined;
    return sendFile(ctx, found.file, headers);
  }

  function asset(ctx, id) {
    const found = userassets.file(id, viewerOf(ctx, id)) || (askingServer(ctx) && userassets.waitingClothes(id));
    if (found) return found.open && redirectToCopy(ctx, found.file) ? undefined : answer(ctx, found);
    const instead = userassets.standIn(id);
    if (instead) return send(ctx, 200, { 'Content-Type': instead.type, 'Cache-Control': `public, max-age=${MAX_AGE}`, ETag: `"gone-${instead.bytes.length}"` }, instead.bytes);
    // 410 also makes launchers let go of the copy they kept (lib/proxycache.js).
    return userassets.isItem(id) && !userassets.get(id).down ? fail(ctx, 404, 'This is not public') : fail(ctx, 410, 'This was taken down');
  }

  function thumbnail(ctx, id) {
    const viewer = viewerOf(ctx, id);
    const found = userassets.thumbnail(id, viewer);
    if (found) return answer(ctx, found);
    // Without a picture of its own: a drawing of what it is.
    const file = userassets.file(id, viewer);
    const drawing = file ? tile(userassets.get(id).type) : null;
    if (!drawing) return fail(ctx, 404, 'No picture');
    return send(ctx, 200, Object.assign({ 'Content-Type': 'image/png' }, file.open ? { 'Cache-Control': `public, max-age=${MAX_AGE}` } : PRIVATE), drawing);
  }

  function bytesFor(ctx, id) {
    const found = userassets.file(id, viewerOf(ctx, id));
    if (!found) return null;
    try { return { bytes: fs.readFileSync(found.file), type: found.type, item: userassets.get(id) }; } catch (error) { return null; }
  }

  return { asset, thumbnail, bytesFor, viewerOf };
};
