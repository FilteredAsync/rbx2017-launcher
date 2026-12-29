'use strict';

// rbx2017:// links: from a game's share page and the website's Play. No
// Electron here, so it can be tested with plain Node (tools/launcher-tests.js).
//
//   rbx2017://play/<placeId>?host=<server>&server=<job ID>
//       the launcher's window opens and joins that game, or that server of it
//   ...&launch=client(&ticket=<32 hex>&game=<job ID>&connect=direct)
//       the website's Play: the game starts at once, with the site's own join
//       ticket when it gave one; the launcher waits minimised behind it and
//       comes to the front when the player leaves

const LINK_SCHEME = 'rbx2017';

function parseLink(text) {
  try {
    const url = new URL(String(text));
    if (url.protocol !== `${LINK_SCHEME}:` || url.hostname !== 'play') return null;
    const placeId = url.pathname.replace(/^\/+|\/+$/g, '');
    if (!/^\d{1,15}$/.test(placeId)) return null;
    const server = url.searchParams.get('server') || '';
    const host = url.searchParams.get('host') || '';
    const ticket = url.searchParams.get('ticket') || '';
    const gameId = url.searchParams.get('game') || '';
    return {
      placeId,
      server: /^[0-9a-f]{8,64}$/i.test(server) ? server.toLowerCase() : '',
      host: /^[A-Za-z0-9.:[\]-]{1,255}$/.test(host) ? host.toLowerCase() : '',
      launch: url.searchParams.get('launch') === 'client' ? 'client' : '',
      ticket: /^[0-9a-f]{32}$/.test(ticket) ? ticket : '',
      gameId: /^[0-9a-f]{8,64}$/i.test(gameId) ? gameId.toLowerCase() : '',
      connect: url.searchParams.get('connect') === 'direct' ? 'direct' : '',
    };
  } catch (error) {
    return null;
  }
}

function linkIn(argv) {
  const arg = (argv || []).find((item) => String(item).toLowerCase().startsWith(`${LINK_SCHEME}://`));
  return arg ? parseLink(arg) : null;
}

// What the website's Play does. serverUrl: the launcher's server; canPlay: the
// game files are here, or come before the game starts.
//   { window: link }   the launcher's window has to explain it first: a folder
//                      that only hosts, or a link for another server (it
//                      follows one that moved)
//   { options }        what to join with (main.js joinFromLauncher)
function linkPlay(link, { canPlay, serverUrl, signedIn }) {
  let host = '';
  try { host = new URL(serverUrl).host.toLowerCase(); } catch (error) { host = ''; }
  if (!canPlay || (link.host && link.host !== host)) return { window: Object.assign({}, link, { launch: '' }) };
  const name = `place ${link.placeId}`;
  const preset = link.ticket && link.gameId && link.connect === 'direct'
    ? { ticket: link.ticket, name: 'the website\'s player', game: { id: link.gameId, name, placeId: link.placeId, address: host, connect: 'direct' } }
    : null;
  return {
    options: {
      request: link.server ? { gameId: link.server } : { placeId: link.placeId },
      game: { placeId: link.placeId, name },
      guest: !preset && !signedIn,
      embed: false,
      preset,
    },
  };
}

module.exports = { LINK_SCHEME, parseLink, linkIn, linkPlay };
