'use strict';

// What the launcher asks the web server for (all under /api/launcher/):
//
//   POST login            {name, password, mode: "signin"|"signup", invitedBy?} -> {token, account}
//   POST logout           (session)
//   GET  me               (session) -> {account}
//   POST join             (session, or none for a guest) one of
//                           {placeId}    any public server of the game with room
//                           {gameId}     that server (its job ID)
//                           {privateId}  a private server you may join
//                         -> {ticket, name, userId, guest, game: {id, name, placeId, address, engine, connect}}
//                         or 202 {starting: true}: a server is starting; ask again in a moment
//   GET  games            the games: each with its public servers and players
//   GET  private-servers  (session) ?placeId= the private servers you may join
//   POST private-servers  (session) {placeId, name} makes one (you own it)
//   POST private-servers/redeem       (session) {code}: join one by its invite code
//   POST private-servers/<id>/rename {name} | friends {on} | code | delete | leave   (session)
//   GET  players          who is in which game
//   GET  avatar           (session) -> the account's avatar
//   POST avatar           (session) {bodyColors, assets: [{id}]} -> saves it
//   POST avatar/copy      (session) copies the Roblox account with the same name
//   POST avatar/image     (session, or ?guest=1) PNG the launcher drew of the avatar,
//                         then with ?head=1 the one of its head -> {soon: a better one is drawn}
//   GET  catalog          ?category=&keyword=&cursor= -> items (featured list without a keyword)
//   GET  bundle/<id>      the items in a package
//   GET  item-info/<id>   an item's page: price (null off sale), type, creator, owned
//   POST buy              (session) {kind: "asset"|"bundle", id, price} -> {balance}
//                         (lib/catalog.js; items must be owned to be worn)
//   GET  inventory        ?userId=&category= what a player owns (public, like 2017)
//   POST account/password (session) {current, password}: other sessions end
//   GET  friends          (session) friends (and where they play), requests
//   POST friends/request  (session) {name} or {userId}
//   POST friends/accept | decline | cancel | remove   (session) {userId}
//   GET  people           ?search= -> accounts (online first), with where they play
//   GET  profile/<userId> a player's profile: bio, where they play, friends, follows, badges
//   GET  badges           the website's badges and what they are for (lib/sitebadges.js)
//   GET  art/<name>       the badge icons and the Robux sign (lib/art.js)
//   POST profile          (session) {bio} -> your profile
//   POST presence         (session) {state: "online"|"studio"|"game"|"offline", placeId?}
//                         the launcher is open (every 30 s); lib/presence.js
//   GET  following        (session) who you follow, and who follows you
//   POST follow | unfollow   (session) {userId} -> their profile
//   POST report           (session) {userId, reason, text}: reports a player to the admins
//   POST block | unblock  (session) {userId} -> their profile (lib/blocks.js)
//   POST warm             {placeId}: start a server for a game whose page is open
//   GET  outfits          (session) your saved avatars
//   POST outfits          (session) {name, image: PNG as base64} saves what you wear
//   POST outfits/<id>/wear | rename {name} | delete   (session)
//   GET  outfit-image/<userId>/<id>   an outfit's picture
//   GET  game/<placeId>   a game's page: votes, badges (earned or not) and game passes
//                         (owned or not); badges/passes null while first looked up
//   POST game/<placeId>/vote   (session) {vote: 1 | -1 | 0} -> {votes}
//   GET  robux            (session) your Robux: {balance, earn, history}
//                         (lib/robux.js); also gives the daily bonus
//   GET  picture/<userId> an account's saved avatar picture (PNG), for the website;
//                         ?head=1 the head alone (&size=420 large, else 150 px)
//   GET  counts, chat..., messages...   chat and private messages (lib/talkapi.js)
//   GET|POST groups...   groups (lib/groupapi.js)
//   GET|POST membership..., limiteds..., trades...   Builders Club, limiteds, trades (lib/economyapi.js)
//   GET|POST forum...    the forums (lib/forumapi.js)
//   GET|POST login/..., account/..., moderation/...   2-step verification, linked accounts,
//                        a new username, warnings and bans (lib/accountapi.js)
//   GET|POST creator..., profile/games, ads...   the Develop page, games on profiles, banners (lib/creatorapi.js)
//   GET|POST|DELETE user-assets..., library...   things players make, the Library (lib/storeapi.js)
//
// The session is the token from login, sent as "Authorization: Bearer ...",
// the same accounts and sessions Studio uses (lib/accounts.js).
//
// Joining: the launcher asks for a ticket, then starts the client with
// placelauncher.ashx?ticket=... The ticket decides the player's name and user
// ID, so nobody can join as someone else by typing their name. Without a
// ticket (older launchers, playGame.bat) the player joins as a guest:
// "Guest_1234", a negative user ID and the guest look, like 2016's guests.

const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const path = require('path');
const core = require('./core');
const assets = require('./assets');
const accounts = require('./accounts');
const accountsettings = require('./accountsettings');
const art = require('./art');
const avatar = require('./avatar');
const avatarStore = require('./avatarstore');
const games = require('./games');
const friends = require('./friends');
const follows = require('./follows');
const blocks = require('./blocks');
const presence = require('./presence');
const places = require('./places');
const privateservers = require('./privateservers');
const reservedservers = require('./reservedservers');
const gamethumbs = require('./gamethumbs');
const creators = require('./creators');
const limiteds = require('./limiteds');
const outfits = require('./outfits');
const announcements = require('./announcements');
const wearables = require('./wearables');
const marketplace = require('./marketplace');
const badges = require('./badges');
const ownership = require('./ownership');
const votes = require('./votes');
const robux = require('./robux');
const sitebadges = require('./sitebadges');
const catalog = require('./catalog');
const analytics = require('./analytics');
const creatorstore = require('./creatorstore');
const userassets = require('./userassets');
const favorites = require('./favorites');
const forums = require('./forums');
const points = require('./points');
const gameaccess = require('./gameaccess');
const moderation = require('./moderation');
const playguard = require('./playguard');
const flowers = require('./flowers');
const samples = require('./samples');
const painter = require('./painter');

const TICKET_MS = 5 * 60 * 1000;
const tickets = new Map();

// Avatar editor categories -> Roblox asset types (or packages).
const CATEGORIES = {
  hats: { types: [8], label: 'Hats' },
  hair: { types: [41], label: 'Hair' },
  face: { types: [42], label: 'Face Accessories' },
  neck: { types: [43], label: 'Neck' },
  shoulder: { types: [44], label: 'Shoulder' },
  front: { types: [45], label: 'Front' },
  back: { types: [46], label: 'Back' },
  waist: { types: [47], label: 'Waist' },
  faces: { types: [18], label: 'Faces' },
  heads: { types: [17], label: 'Heads' },
  shirts: { types: [11], label: 'Shirts' },
  pants: { types: [12], label: 'Pants' },
  tshirts: { types: [2], label: 'T-Shirts' },
  packages: { bundles: true, label: 'Packages' },
  gear: { types: [19], label: 'Gear' },
  // Limited items Roblox made before 2018 (hats, accessories, faces, gear).
  limiteds: { types: [8, 41, 42, 43, 44, 45, 46, 47, 18, 19], limiteds: true, label: 'Limiteds' },
  // Roblox's catalog does not list body parts on their own: these come out of
  // its packages, so parts of different packages can be mixed.
  torsos: { types: [27], fromPackages: true, label: 'Torsos' },
  rightarms: { types: [28], fromPackages: true, label: 'Right Arms' },
  leftarms: { types: [29], fromPackages: true, label: 'Left Arms' },
  leftlegs: { types: [30], fromPackages: true, label: 'Left Legs' },
  rightlegs: { types: [31], fromPackages: true, label: 'Right Legs' },
};
// A package's parts are named "<package> Torso", "<package> Right Arm"...
const PART_NAMES = { 27: /\btorso$/i, 28: /\bright arm$/i, 29: /\bleft arm$/i, 30: /\bleft leg$/i, 31: /\bright leg$/i };
// Roblox's catalog no longer lists classic faces and heads (faces became
// dynamic-head bundles), so these are fixed lists of Roblox's own classic
// ones, checked against economy.roblox.com. Any other ID can still be worn by
// typing it into the editor.
const CLASSIC = {
  faces: [
    [144075659, 'Smile'], [7074661, 'Classic Goof'], [7074786, 'Check It'], [7074729, 'Glee'], [7074764, 'Chill'],
    [7074893, 'Drool'], [7074836, 'Classic Vampire'], [7075142, 'Fang'], [7076076, 'Hmmm...'], [8329679, 'Stitchface'],
    [9250660, 'Concerned'], [12145366, 'Freckles'], [15432080, ':3'], [16132514, ':D'], [20418658, 'Err...'],
    [20722130, 'Shiny Teeth'], [23219981, 'Nervous'], [25166274, 'Squiggle Mouth'], [27725434, 'Friendly Puppy'],
    [31117267, 'Skeptic'], [86487700, 'Man Face'], [141728790, 'Tired Face'], [162068415, 'YAAAWWN.'],
    [209994875, 'Smiling Girl'], [255827175, 'Serious Scar Face'], [334656210, 'Miss Scarlet'], [616380929, 'The Winning Smile'],
  ],
  heads: [
    [6340101, 'Blockhead'], [6340133, 'Octoblox'], [6340141, 'Hex'], [6340154, 'ROX BOX'], [6340161, 'Eraser Head'],
    [6340192, 'Cylinder Madness'], [6340208, 'Flat Top'], [6340213, 'Roundy'], [6340227, 'Trim'], [6340258, 'Cool Thing'],
    [6340269, 'Perfection'],
  ],
};
const ACCESSORY_TYPES = new Set([8, 41, 42, 43, 44, 45, 46, 47]);
const SINGLE_TYPES = new Set([2, 11, 12, 17, 18, 27, 28, 29, 30, 31]);
const BODY_PART_TYPES = new Set([27, 28, 29, 30, 31]);
const MAX_HATS = 3;
const MAX_ACCESSORIES = 10;
// Gear: equipped gear goes into the backpack in games that allow it (/manage).
const GEAR_TYPE = 19;
const MAX_GEAR = 3;
// Items Roblox released up to the end of 2017 have IDs below this; the
// featured lists keep to them.
const CLASSIC_MAX_ID = 1300000000;
// The classic faces and heads above: Roblox sells none of them any more, so
// they are free here (lib/catalog.js offSalePrice).
const CLASSIC_IDS = new Set([...CLASSIC.faces, ...CLASSIC.heads].map(([id]) => String(id)));
// Request bodies (ctx.body(limit), server.js): the 2017 friend and follow
// calls send a few form fields; pictures are PNGs (lib/avatarstore.js and
// lib/outfits.js check their own sizes), an outfit's as base64 in JSON.
const FORM_LIMIT = 64 * 1024;
const AVATAR_IMAGE_LIMIT = 2 * 1024 * 1024;
const OUTFIT_JSON_LIMIT = 3 * 1024 * 1024;

const SENT_ONLY = 'That is a private server. Only the game itself can send you there.';

// What an item costs here: its price, or nothing for those faces and heads.
function priceHere(info) {
  if (!info) return null;
  return !info.limited && CLASSIC_IDS.has(String(info.id)) && (info.robloxPrice === null || info.price === null) ? 0 : info.price;
}

module.exports = function launcherApi({ send, sendJson, sendFile, jsonBody, assetBytes }) {
  const talk = require('./talkapi')({ sendJson, jsonBody, presenceOf, presenceContext });
  const groupApi = require('./groupapi')({ send, sendJson, jsonBody, presenceOf, presenceContext });
  const economyApi = require('./economyapi')({ sendJson, jsonBody });
  const forumApi = require('./forumapi')({ sendJson, jsonBody });
  const accountApi = require('./accountapi')({ send, sendJson, jsonBody });
  const creatorApi = require('./creatorapi')({ sendJson, sendFile, jsonBody, playersNow });
  const storeApi = require('./storeapi')({ sendJson, jsonBody });
  function account(ctx) {
    const who = accounts.fromRequest(ctx.req);
    if (who) try { analytics.seen(who.userId, ctx); } catch (error) { /* only numbers */ }
    return who;
  }

  // Players in each game now, its subplaces' included: Map(start place -> count).
  function playersNow() {
    const counts = new Map();
    for (const player of onlinePlayers()) {
      const root = String(places.universeOf(player.placeId) || player.placeId);
      counts.set(root, (counts.get(root) || 0) + 1);
    }
    return counts;
  }

  function needAccount(ctx) {
    const who = account(ctx);
    if (!who) sendJson(ctx, 401, { error: 'Sign in first.' });
    return who;
  }

  // --- join tickets -------------------------------------------------------------------

  function pruneTickets() {
    const now = Date.now();
    for (const [key, entry] of tickets) if (entry.expires < now) tickets.delete(key);
  }

  function guestNumber() {
    const taken = new Set([...tickets.values()].filter((entry) => entry.guest).map((entry) => entry.userId));
    for (let attempt = 0; attempt < 50; attempt++) {
      const number = 1000 + crypto.randomInt(9000);
      if (!taken.has(-number)) return number;
    }
    return 1000 + crypto.randomInt(9000);
  }

  // 2016's guests were "Guest 1234", but this client turns any name with a
  // space into "Player" on the player's own screen, so guests get an
  // underscore instead.
  function guestIdentity() {
    const number = guestNumber();
    return { name: `Guest_${number}`, userId: -number, guest: true };
  }

  // gameId: the server it is for (a private server lets in only its tickets).
  function newTicket(identity, gameId = null) {
    pruneTickets();
    const ticket = crypto.randomBytes(16).toString('hex');
    tickets.set(ticket, Object.assign({}, identity, { gameId, expires: Date.now() + TICKET_MS }));
    return ticket;
  }

  // True when the ticket was handed out for that server.
  function ticketAllows(ticket, gameId) {
    pruneTickets();
    const entry = /^[0-9a-f]{32}$/.test(String(ticket || '')) ? tickets.get(ticket) : null;
    return Boolean(entry && entry.gameId && entry.gameId === gameId);
  }

  // Who a placelauncher request joins as: the ticket's player, or a new guest.
  // The address it came from is remembered: the game client's own web
  // requests (friend buttons) carry no sign-in, so that address stands for
  // the player until another join from it.
  const players = new Map(); // remote address -> { name, userId, guest, at }
  const PLAYER_MS = 24 * 60 * 60 * 1000;
  // A client on the server PC may come in over IPv4 or IPv6 loopback.
  const addressKey = (remote) => (/^(?:127\.|::1$|::ffff:127\.)/.test(String(remote || '')) ? 'loopback' : String(remote || ''));

  function joinIdentity(ticket, remote) {
    pruneTickets();
    const entry = /^[0-9a-f]{32}$/.test(String(ticket || '')) ? tickets.get(ticket) : null;
    const who = entry ? { name: entry.name, userId: entry.userId, guest: entry.guest } : guestIdentity();
    const game = entry && entry.gameId ? games.get(String(entry.gameId)) : null;
    if (remote) players.set(addressKey(remote), Object.assign({ at: Date.now(), placeId: game ? String(game.placeId) : null }, who));
    return who;
  }

  // --- who a teleport is for ---------------------------------------------------------------
  // TeleportService in the game client asks Game/PlaceLauncher.ashx itself
  // (request=RequestGame&placeId=, or RequestGameJob&gameId= for one
  // server), without the launcher's ticket. Each join answer sets a play
  // cookie naming the player, which the client sends back; without it the
  // player is the one who joined last from that address, if they are in a
  // game now (the client asks before it leaves its server).
  const PLAY_COOKIE = 'rbxplay';
  const PLAY_MS = 24 * 60 * 60 * 1000;
  // Signed, not kept in a list: players in a game when this server restarts
  // must still be known at their next teleport.
  const playText = (at, guest, userId, name) => `play.${at}.${guest}.${userId}.${name}`;

  // The Set-Cookie value that names this player for their teleports. A
  // public name shares it with the domain: the client starts on m.<domain>
  // and teleports through assetgame.<domain>.
  function playCookie(ctx, identity) {
    const parts = [Date.now(), identity.guest ? 1 : 0, identity.userId, encodeURIComponent(identity.name)];
    const token = `${parts.join('.')}.${accounts.mac(playText(...parts))}`;
    // Behind the launcher's proxy the client only knows localhost. names: a
    // cookie for the public name would be dropped there.
    const asked = String(ctx.req.headers['x-forwarded-host'] || '');
    const local = /^(?:[a-z0-9-]+\.)*localhost\.?(?::\d+)?$/i.test(asked);
    const host = String((local && asked) || ctx.publicHost || ctx.req.headers.host || '').replace(/:\d+$/, '').replace(/\.$/, '').toLowerCase();
    const publicName = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) && !/(^|\.)localhost$/.test(host) && net.isIP(host) === 0;
    const domain = publicName ? `; Domain=.${host.split('.').slice(-2).join('.')}` : '';
    return `${PLAY_COOKIE}=${token}; Path=/; Max-Age=${PLAY_MS / 1000}; HttpOnly${domain}`;
  }

  function playTokenIdentity(ctx) {
    const match = new RegExp(`(?:^|;\\s*)${PLAY_COOKIE}=(\\d{13})\\.([01])\\.(-?\\d{1,15})\\.([\\w%-]{1,120})\\.([\\w-]{32})(?:;|$)`).exec(String(ctx.req.headers.cookie || ''));
    if (!match || Date.now() - Number(match[1]) > PLAY_MS || !accounts.checkMac(playText(match[1], match[2], match[3], match[4]), match[5])) return null;
    return { name: decodeURIComponent(match[4]), userId: Number(match[3]), guest: match[2] === '1', via: 'cookie' };
  }

  // The player who last joined from this address, while they are in a game
  // (or were handed a server in the last minute).
  function addressIdentity(remote) {
    const entry = remote ? players.get(addressKey(remote)) : null;
    if (!entry || entry.at < Date.now() - PLAY_MS) return null;
    const inGame = onlinePlayers().some((player) => player.name === entry.name)
      || [...recentJoins.values()].some((list) => list.has(entry.name) && Date.now() - list.get(entry.name) < RECENT_MS);
    return inGame ? { name: entry.name, userId: entry.userId, guest: entry.guest, via: 'address' } : null;
  }

  // A join asked by the game client itself (the Android app's, or the PC
  // client's TeleportService): body { placeId } or { gameId }; teleport: the
  // client is in a game and moves to another place. accessCode: to that
  // reserved server (lib/reservedservers.js), for players the game sent there.
  // -> { game, identity, cookie } (cookie: Set-Cookie value), { starting: true } or { status, error }.
  // The account comes from its sign-in cookie; a teleport keeps the player
  // it is for (playTokenIdentity, addressIdentity); anyone else is a guest.
  function clientJoin(ctx, body, { teleport = false, accessCode = null } = {}) {
    const who = account(ctx);
    const kept = who ? null : playTokenIdentity(ctx) || (teleport ? addressIdentity(ctx.remote) : null);
    const signedIn = who || (kept && !kept.guest && kept.userId > 0 ? accounts.byUserId(kept.userId) : null);
    const reserved = accessCode === null ? null : reservedservers.admit(accessCode, (who || kept || {}).userId);
    if (accessCode !== null && !reserved) return { status: 403, error: SENT_ONLY };
    const refused = signedIn ? flowers.seen(signedIn.userId, { address: ctx.remote }) : flowers.guestProblem({ address: ctx.remote });
    if (refused) return { status: 403, error: refused };
    const chosen = chooseServer(body, signedIn, reserved);
    if (chosen.error || chosen.starting) return chosen;
    const target = gameFor(chosen.game);
    const identity = who ? { name: who.name, userId: who.userId, guest: false }
      : kept ? { name: kept.name, userId: kept.userId, guest: kept.guest } : guestIdentity();
    noteJoin(chosen.game.id, identity.name);
    // The game server lets this player in for the next few minutes (games.checkJoin).
    games.allowJoin(chosen.game.id, identity.userId);
    // Their old connection to it goes first (games.takeOut); the answer waits
    // for ctx.oldGone (lib/routes.js). A teleport asks while its player is still
    // in a game: the server they are in is left alone. Nor does a browser that
    // opened a link to this address end its owner's game (it accepts text/html).
    const byLink = /text\/html/i.test(String(ctx.req.headers.accept || ''));
    const inGame = teleport ? games.joinedGame(identity.userId) : null;
    if (!byLink && (who || (kept && kept.via === 'cookie')) && (!teleport || (inGame !== null && inGame !== chosen.game.id))) {
      ctx.oldGone = games.takeOut(chosen.game.id, identity.userId);
    }
    // Phones and the Xbox app have no launcher to protect them; a teleport stays what it was.
    const device = teleport ? null : /xbox|android|iphone|ipad/i.exec(String(ctx.req.headers['user-agent'] || ''));
    if (device) playguard.exempt(identity.userId, device[0].toLowerCase());
    if (ctx.remote) players.set(addressKey(ctx.remote), Object.assign({ at: Date.now(), placeId: String(chosen.game.placeId) }, identity));
    if (teleport) core.appendLog(core.rootPath('local-api-requests.log'), `${core.isoDate()} teleport: ${identity.name} (${identity.userId}) to place ${chosen.game.placeId}, server ${chosen.game.id}${kept ? ` (player from the ${kept.via})` : who ? ' (signed in)' : ' (new guest)'}`);
    return { game: target, identity, cookie: playCookie(ctx, identity) };
  }

  // The Android app's placelauncher (lib/mobile.js), the same as clientJoin.
  function mobileJoin(ctx, body, options) {
    return clientJoin(ctx, body, options);
  }

  // The game the player at that address joined last (missing assets name it), or null.
  function placeAt(remote) {
    const entry = players.get(addressKey(remote));
    return entry && entry.at > Date.now() - PLAYER_MS && entry.placeId ? entry.placeId : null;
  }

  function playerAt(remote) {
    const entry = players.get(addressKey(remote));
    return entry && entry.at > Date.now() - PLAYER_MS && !entry.guest && entry.userId > 0 ? entry : null;
  }

  // Whose game client is asking (null: nobody known, or a guest): the play
  // cookie its join set, else whoever joined last from that address. Two
  // players in one house share the address, and one must not pay for the other.
  function playerOf(ctx) {
    const kept = playTokenIdentity(ctx);
    if (!kept) return playerAt(ctx.remote);
    return !kept.guest && kept.userId > 0 ? kept : null;
  }

  // join.php gets the name and ID in its address, with this signature so they
  // cannot be changed on the way.
  function joinSignature(userId, name, placeId) {
    return accounts.mac(`join.${userId}.${name}.${placeId}`);
  }

  function checkJoinSignature(userId, name, placeId, signature) {
    return accounts.checkMac(`join.${userId}.${name}.${placeId}`, signature);
  }

  // --- players ------------------------------------------------------------------------

  // The always-on server's last report, or null when it is not running.
  function runner() {
    const status = places.runnerStatus();
    return status && !status.stale ? status : null;
  }

  // Its game servers by job ID ({ placeId, privateId, state, players, ... }).
  function runnerServers(status = runner()) {
    return status && status.servers && typeof status.servers === 'object' ? status.servers : {};
  }

  // Player names from a status report (older ones held several names in
  // one, XML-escaped).
  function namesIn(list) {
    if (!Array.isArray(list)) return [];
    return [].concat(...list.map((raw) => String(raw).split(/&#xA;|\n/i).map((text) => text.trim()).filter(Boolean)));
  }

  function libraryPlaces() {
    return places.exists() ? places.load().places : {};
  }

  // Who is in which server right now (gameId: the server's job ID).
  function onlinePlayers() {
    const library = libraryPlaces();
    const result = [];
    for (const [jobId, entry] of Object.entries(runnerServers())) {
      if (!entry) continue;
      const place = library[entry.placeId];
      for (const name of namesIn(entry.players)) {
        const known = accounts.byName(name);
        const guestMatch = /^Guest[ _](\d{1,6})$/.exec(name);
        result.push({
          name,
          userId: known ? known.userId : guestMatch ? -Number(guestMatch[1]) : null,
          guest: Boolean(guestMatch),
          placeId: String(entry.placeId),
          gameId: jobId,
          privateServer: Boolean(entry.privateId),
          gameName: place ? place.name : `Place ${entry.placeId}`,
        });
      }
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
  }

  creatorstore.playersFrom(onlinePlayers);

  // The play clock: every minute, each account in a game server (by the
  // servers' own player lists) gets a minute towards its Robux for playing
  // (lib/robux.js), and developer products a game never granted are refunded.
  samples.start();
  const playClock = setInterval(() => {
    const online = onlinePlayers();
    try { analytics.minute(online); } catch (error) { /* only numbers */ }
    try { gameaccess.played(online, creatorstore.soldAccess); } catch (error) { /* next minute */ }
    try { userassets.finishTakeDowns(); } catch (error) { /* next minute */ }
    try { creatorstore.payOut(); } catch (error) { /* next minute */ }
    try {
      const library = libraryPlaces();
      robux.playMinute(online.filter((player) => !player.guest && player.userId > 0), {
        areFriends: friends.areFriends,
        // Their own games pay creators, re-uploaded Roblox games nobody.
        creatorOf: (placeId) => {
          const game = library[places.universeOf(placeId)];
          const owner = game && !game.universeId ? creatorstore.ownerOf(placeId) : null;
          return owner ? owner.userId : null;
        },
      });
    } catch (error) { /* tried again next minute */ }
    try { marketplace.expireReceipts(); } catch (error) { /* next minute */ }
  }, 60 * 1000);
  if (playClock.unref) playClock.unref();

  // What presence needs, worked out once per request: who is in which game,
  // and who is editing in Team Create.
  // viewer: who it is shown to; a private game's name is only for its members.
  function presenceContext(viewer = null) {
    const status = runner();
    const editing = new Set();
    for (const edit of Object.values(status && status.cloudEdit && typeof status.cloudEdit === 'object' ? status.cloudEdit : {})) {
      for (const name of namesIn(edit && edit.editors)) editing.add(name.toLowerCase());
    }
    return { online: onlinePlayers(), editing, viewer };
  }

  // -> { presence: "game"|"studio"|"online"|"offline", online: where they play or null }
  // A game on the always-on server wins (it has the server to join), then
  // what the player's launcher says, then Team Create.
  function presenceOf(userId, name, context) {
    const lower = String(name || '').toLowerCase();
    const where = context.online.find((entry) => entry.userId === userId || entry.name.toLowerCase() === lower) || null;
    const hidden = (placeId) => {
      const problem = gameaccess.check(placeId, context.viewer);
      return Boolean(problem && problem.reason === 'private');
    };
    if (where) {
      if (hidden(where.placeId)) return { presence: 'game', online: null, gameName: null };
      // Who may follow them into the server (their privacy settings).
      if (!accountsettings.allows(userId, 'join', context.viewer ? context.viewer.userId : 0)) return { presence: 'game', online: null, gameName: where.gameName };
      return { presence: 'game', online: { gameId: where.gameId, gameName: where.gameName, placeId: where.placeId, privateServer: where.privateServer } };
    }
    const said = presence.of(userId);
    if (said && said.state === 'game') {
      const place = said.placeId && !hidden(said.placeId) ? libraryPlaces()[said.placeId] : null;
      return { presence: 'game', online: null, gameName: place ? place.name : null };
    }
    if ((said && said.state === 'studio') || context.editing.has(lower)) return { presence: 'studio', online: null };
    return { presence: said ? 'online' : 'offline', online: null };
  }

  // --- choosing a server ----------------------------------------------------------------

  // Players handed a ticket for a server in the last minute, who may not show
  // in its player list yet: they count towards it being full.
  const recentJoins = new Map(); // jobId -> Map(name -> time)
  const RECENT_MS = 60 * 1000;

  function noteJoin(jobId, name) {
    const list = recentJoins.get(jobId) || new Map();
    list.set(name, Date.now());
    recentJoins.set(jobId, list);
  }

  function fillOf(jobId, server) {
    const players = namesIn(server && server.players);
    const list = recentJoins.get(jobId);
    let coming = 0;
    if (list) {
      for (const [name, at] of list) {
        if (Date.now() - at > RECENT_MS) list.delete(name);
        else if (!players.includes(name)) coming++;
      }
      if (list.size === 0) recentJoins.delete(jobId);
    }
    return players.length + coming;
  }

  // The game list (games.listAll) has the address as text already; a server
  // looked up by job ID (games.get, "Join" on a friend) has it as {host, port}.
  function gameFor(game) {
    const address = game.address && typeof game.address === 'object' ? games.addressText(game.address) : game.address;
    return {
      id: game.id, name: game.name, placeId: String(game.placeId), address, privateId: game.privateId || null,
      // Launchers 1.18 to 1.23 pick the client by "engine"; games are all 2017.
      engine: '2017',
      // This server's placelauncher puts the game's own address in the join
      // script on &connect=direct, and the client connects there itself, so
      // it needs no game relay. Older servers leave this out and launchers
      // relay as before.
      connect: 'direct',
    };
  }

  // Servers of a game (or a private server) that have room, fullest first.
  function openServers(placeId, privateId) {
    const servers = runnerServers();
    const place = libraryPlaces()[placeId];
    return games.listAll()
      .filter((game) => String(game.placeId) === String(placeId) && (game.privateId || null) === (privateId || null))
      .map((game) => {
        const server = servers[game.id] || null; // null: hosted from another PC
        const max = game.maxPlayers || (place ? places.maxPlayersOf(place) : 100);
        return { game, server, count: fillOf(game.id, server), max };
      })
      .filter((entry) => (!entry.server || entry.server.state === 'running') && entry.count < entry.max)
      .sort((a, b) => b.count - a.count);
  }

  // No server with room: one starting, or ask the always-on server for one.
  const pendingStarts = new Map(); // "placeId[/privateId]" -> { requestId, at }
  const START_WAIT_MS = 120 * 1000;
  const startKey = (placeId, privateId) => (privateId ? `${placeId}/${privateId}` : String(placeId));

  // Why no other reserved server could start now (for that player), or null.
  function reservedRefusal(userId = null) {
    const status = runner();
    if (!status) return 'the always-on server is not running';
    return reservedservers.refusal(Object.values(runnerServers(status)).filter((server) => server.state !== 'stopping'), status.maxGames, userId);
  }

  function serverComing(placeId, privateId, openedBy = null) {
    const status = runner();
    if (!status) return { status: 503, error: 'The game server PC is not running its games right now. Try again later.' };
    const key = startKey(placeId, privateId);
    const pending = pendingStarts.get(key);
    // All of them: a reserved server's key never comes up again once it is gone.
    for (const [other, entry] of pendingStarts) if (Date.now() - entry.at > START_WAIT_MS) pendingStarts.delete(other);
    const failed = pending && (status.startFailures || []).find((entry) => entry.id === pending.requestId);
    if (failed) {
      pendingStarts.delete(key);
      return { status: 503, error: failed.error };
    }
    const mine = Object.values(runnerServers(status)).filter((server) => String(server.placeId) === String(placeId)
      && (server.privateId || null) === (privateId || null) && server.state !== 'stopping');
    if (mine.some((server) => server.converting)) return { starting: true, message: 'Getting the game ready…' };
    if (mine.some((server) => server.state === 'starting' || server.state === 'restarting')) return { starting: true };
    const broken = mine.find((server) => server.state === 'error');
    if (broken) {
      pendingStarts.delete(key); // that start is over: a later join asks again
      return { status: 503, error: `The game's server could not start (${broken.lastError || 'unknown error'}). Try again in a few minutes.` };
    }
    // Started, but not on the game list yet (it registers as it starts).
    if (mine.some((server) => server.state === 'running' && !games.get(server.jobId))) return { starting: true };
    const refused = !pendingStarts.has(key) && reservedservers.isId(privateId) ? reservedRefusal(openedBy) : null;
    if (refused) return { status: 503, error: refused };
    if (!pendingStarts.has(key)) pendingStarts.set(key, { requestId: places.requestStart(placeId, privateId, openedBy), at: Date.now() });
    return { starting: true };
  }

  // -> { game } (a server to join), { starting: true } or { status, error }.
  // reserved: { id, placeId, userId }, the reserved server the game sent this
  // player to. Only clientJoin checks that, so it is never taken from the body.
  function chooseServer(body, who, reserved = null) {
    const ban = who && moderation.joinBan(who.userId);
    if (ban) return { status: 403, error: moderation.banText(ban), banned: true };
    const library = libraryPlaces();
    // Off, private, or not bought yet (lib/gameaccess.js).
    const closed = (id) => gameaccess.check(id, who);
    const privateCheck = (privateId) => {
      if (reservedservers.isId(privateId)) return { status: 403, error: SENT_ONLY };
      const server = privateservers.get(privateId);
      if (!server) return { status: 404, error: 'That private server no longer exists.' };
      if (!who) return { status: 401, error: 'Sign in to join private servers.' };
      if (!privateservers.canJoin(server, who.userId)) return { status: 403, error: 'That is a private server. Ask its owner for an invite code.' };
      return { server };
    };
    if (body.gameId && !reserved) {
      const game = games.get(String(body.gameId));
      if (!game) return { status: 404, error: 'That server is no longer running. Press Play to join another one.' };
      if (game.privateId) {
        const check = privateCheck(game.privateId);
        if (check.error) return check;
      }
      const problem = closed(game.placeId);
      if (problem) return problem;
      const place = library[game.placeId];
      const max = game.maxPlayers || (place ? places.maxPlayersOf(place) : 100);
      if (fillOf(game.id, runnerServers()[game.id]) >= max) return { status: 409, error: 'That server is full. Press Play to join another one.' };
      return { game };
    }
    let placeId;
    let privateId = null;
    if (reserved) {
      placeId = reserved.placeId;
      privateId = reserved.id;
    } else if (body.privateId) {
      const check = privateCheck(String(body.privateId));
      if (check.error) return check;
      placeId = check.server.placeId;
      privateId = check.server.id;
    } else {
      placeId = places.placeKey(body.placeId);
      if (placeId === null) return { status: 400, error: 'Which game? (placeId)' };
    }
    const place = library[placeId];
    const problem = closed(placeId);
    if (problem) return problem;
    const open = openServers(placeId, privateId);
    if (open.length) {
      // A start asked for earlier has done its job: the next full server asks again.
      pendingStarts.delete(startKey(placeId, privateId));
      // An empty one may be about to stop: asking for it again keeps it.
      if (reserved && open[0].count === 0) places.requestStart(placeId, privateId, reserved.userId);
      return { game: open[0].game };
    }
    // There is only ever one: it runs, so it is full.
    if (reserved && games.listAll().some((game) => game.privateId === privateId && (runnerServers()[game.id] || {}).state === 'running')) {
      return { status: 409, error: 'That server is full.' };
    }
    if (!place) {
      // Not in this server's library: hosted from another PC (hostGame.bat).
      const any = !privateId && games.list().some((game) => String(game.placeId) === placeId);
      return any ? { status: 409, error: 'Every server of this game is full right now.' } : { status: 404, error: 'This game is not online right now.' };
    }
    return serverComing(placeId, privateId, reserved && reserved.userId);
  }

  // --- the game list ------------------------------------------------------------------------

  // Every game players can join: library games that are online (their
  // servers start when someone joins) and games hosted from other PCs. A
  // game with subplaces is listed once, by its start place: players in its
  // other places count towards it, but only start place servers are listed.
  // Private games are left out, except the viewer's own ("private": true).
  // Paid ones have their price, and "owned" when the viewer plays for free.
  function gameList(viewer = null) {
    const library = libraryPlaces();
    creators.fillMissing();
    const status = runner();
    const servers = runnerServers(status);
    const result = new Map();
    const rootOf = (placeId) => places.rootIn({ places: library }, placeId) || String(placeId);
    const entryFor = (placeId, fields) => Object.assign({
      placeId: String(placeId), name: `Place ${placeId}`, description: '', creator: '', creatorId: null, thumbnail: gamethumbs.version(placeId),
      maxPlayers: null, canStart: false, starting: false, playing: 0, servers: [], price: 0, owned: false, private: false,
    }, fields);
    for (const [placeId, place] of Object.entries(library)) {
      if (!place.enabled || rootOf(placeId) !== placeId) continue;
      const member = Boolean(viewer && gameaccess.isMember(place, viewer.userId));
      if (place.private && !member) continue;
      const creator = places.creatorOf(place);
      const price = gameaccess.priceOf(place);
      result.set(placeId, entryFor(placeId, {
        price, owned: Boolean(price && viewer && (member || gameaccess.owns(placeId, viewer.userId))), private: Boolean(place.private),
        name: place.name, description: place.description || '', creator: creator ? creator.name : '', creatorId: creator && creator.source === 'owner' ? creator.id : null,
        maxPlayers: places.maxPlayersOf(place), canStart: Boolean(status),
      }));
    }
    for (const game of games.listAll()) {
      const root = library[game.placeId] ? rootOf(game.placeId) : String(game.placeId);
      let entry = result.get(root);
      if (!entry) {
        if (library[game.placeId]) continue; // turned off (its servers are stopping) or private
        entry = entryFor(game.placeId, { name: game.name, maxPlayers: game.maxPlayers });
        result.set(entry.placeId, entry);
      }
      const server = servers[game.id] || null;
      const players = namesIn(server && server.players);
      entry.playing += players.length;
      if (game.privateId || root !== String(game.placeId)) continue;
      entry.servers.push({
        id: game.id, players, playing: players.length, maxPlayers: game.maxPlayers || entry.maxPlayers, upSeconds: game.upSeconds,
      });
    }
    for (const server of Object.values(servers)) {
      const entry = result.get(String(server.placeId));
      if (entry && !server.privateId && (server.state === 'starting' || server.state === 'restarting')) entry.starting = true;
    }
    const earning = analytics.earningRanks();
    for (const entry of result.values()) {
      entry.servers.sort((a, b) => b.playing - a.playing || b.upSeconds - a.upSeconds);
      entry.earning = earning[entry.placeId] || 0; // 1: players spend the most here, 0: nothing
    }
    return [...result.values()].sort((a, b) => b.playing - a.playing || a.name.localeCompare(b.name));
  }

  // --- private servers ----------------------------------------------------------------------

  function privateFor(server, viewer, servers = runnerServers(), library = libraryPlaces()) {
    const owner = accounts.byUserId(server.ownerId);
    const mine = Boolean(viewer && viewer.userId === server.ownerId);
    const running = Object.values(servers).filter((entry) => entry.privateId === server.id);
    const players = [].concat(...running.map((entry) => namesIn(entry.players)));
    const place = library[server.placeId];
    const result = {
      id: server.id,
      placeId: server.placeId,
      gameName: place ? place.name : `Place ${server.placeId}`,
      gameOnline: Boolean(place && !['off', 'private'].includes((gameaccess.check(server.placeId, viewer) || {}).reason)),
      name: server.name,
      owner: { userId: server.ownerId, name: owner ? owner.name : `User ${server.ownerId}` },
      mine,
      friendsCanJoin: server.friends,
      running: running.some((entry) => entry.state === 'running'),
      players,
      playing: players.length,
    };
    if (viewer && server.members.includes(viewer.userId)) result.member = true;
    if (mine) Object.assign(result, { code: server.code, members: server.members.length });
    return result;
  }

  async function privateRoute(ctx, who, action, method) {
    if (action === 'private-servers' && method === 'GET') {
      const placeId = ctx.queryLower.placeid ? places.placeKey(ctx.queryLower.placeid) : null;
      const servers = runnerServers();
      const library = libraryPlaces();
      return sendJson(ctx, 200, {
        servers: privateservers.visibleTo(who.userId, placeId).map((server) => privateFor(server, who, servers, library)),
        max: privateservers.MAX_PER_OWNER,
      });
    }
    if (method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
    const body = await jsonBody(ctx);
    if (action === 'private-servers') {
      const placeId = places.placeKey(body.placeId);
      const place = placeId ? libraryPlaces()[placeId] : null;
      if (!place || !place.enabled) return sendJson(ctx, 404, { error: 'This game is not online on this server, so it cannot have private servers.' });
      const problem = gameaccess.check(placeId, who);
      if (problem) return sendJson(ctx, problem.status, problem);
      const result = privateservers.create(who, placeId, body.name || `${who.name}'s server`);
      if (result.error) return sendJson(ctx, 400, { error: result.error });
      return sendJson(ctx, 200, { server: privateFor(result.server, who) });
    }
    if (action === 'private-servers/redeem') {
      const result = privateservers.redeem(body.code, who.userId);
      if (result.error) return sendJson(ctx, 404, { error: result.error });
      return sendJson(ctx, 200, { server: privateFor(result.server, who) });
    }
    const match = /^private-servers\/([0-9a-f]{12})\/(rename|friends|code|delete|leave)$/.exec(action);
    const server = match ? privateservers.get(match[1]) : null;
    if (!server) return sendJson(ctx, 404, { error: 'That private server no longer exists.' });
    const verb = match[2];
    if (verb === 'leave') {
      privateservers.leave(server.id, who.userId);
      return sendJson(ctx, 200, { ok: true });
    }
    if (server.ownerId !== who.userId && !(verb === 'delete' && who.admin)) return sendJson(ctx, 403, { error: 'Only its owner can change this private server.' });
    let result;
    if (verb === 'rename') result = privateservers.rename(server.id, body.name);
    else if (verb === 'friends') result = privateservers.setFriends(server.id, body.on);
    else if (verb === 'code') result = privateservers.resetCode(server.id);
    else result = privateservers.remove(server.id);
    if (result.error) return sendJson(ctx, 400, { error: result.error });
    return sendJson(ctx, 200, result.server ? { server: privateFor(result.server, who) } : { ok: true });
  }

  // --- asset details (types and names, cached) ------------------------------------------------

  const DETAILS_FILE = () => path.join(core.cacheDir(''), 'asset-details.json');
  let detailsCache = null;

  function details() {
    if (!detailsCache) {
      const data = core.readJsonFile(DETAILS_FILE());
      detailsCache = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    }
    return detailsCache;
  }

  let detailsTimer = null;
  function rememberDetails(id, typeId, name) {
    const table = details();
    const key = String(id);
    if (table[key] && table[key].typeId === typeId && table[key].name === name) return;
    table[key] = { typeId, name };
    if (!detailsTimer) {
      detailsTimer = setTimeout(() => {
        detailsTimer = null;
        core.writeFileAtomic(DETAILS_FILE(), JSON.stringify(details()));
      }, 2000);
    }
  }

  async function assetDetails(id) {
    // Made here (lib/userassets.js): its maker can rename it.
    if (userassets.known(id)) { const item = userassets.get(id); return item ? { typeId: item.type, name: item.name } : null; }
    const known = details()[String(id)];
    if (known) return known;
    const data = await assets.httpGetJson(`https://economy.roblox.com/v2/assets/${id}/details`, 10000);
    if (!data || !Number.isInteger(data.AssetTypeId)) return null;
    rememberDetails(id, data.AssetTypeId, String(data.Name || ''));
    return details()[String(id)];
  }

  // An asset's type (8 hat, 27 torso...) if it was looked up before, as all
  // that players own or wear is; 0 if not.
  function knownType(id) {
    if (userassets.known(id)) return (userassets.get(id) || { type: 0 }).type;
    const info = details()[String(id)];
    return info ? info.typeId : 0;
  }

  // --- avatar ----------------------------------------------------------------------------

  async function describeAvatar(who) {
    let saved = avatarStore.get(who.userId);
    if (!saved) {
      // First visit: start from the Roblox account with the same name.
      const copied = await avatar.robloxCharacter(who.name);
      const found = ['live', 'cache', 'stale-cache'].includes(copied.source);
      saved = { avatarType: copied.avatarType, bodyColors: copied.bodyColors, assets: copied.assets, source: found ? 'roblox-copy' : 'default' };
      if (found) avatarStore.set(who.userId, saved, 'roblox-copy');
    }
    for (const asset of saved.assets) rememberDetails(asset.id, asset.typeId, asset.name);
    return { account: who, avatarType: saved.avatarType === 'R15' ? 'R15' : 'R6', bodyColors: saved.bodyColors, assets: saved.assets, source: saved.source || 'edited', hasImage: avatarStore.imageIsCurrent(who.userId), hasHead: avatarStore.hasHead(who.userId) };
  }

  const worn = (userId) => ((avatarStore.get(userId) || {}).assets || []);
  // Among these is something that waits for an admin: pictures of it are not for others yet.
  const anyWaits = (assets) => assets.some((asset) => userassets.known(asset.id) && !userassets.file(asset.id));
  const wearsWaiting = (userId) => anyWaits(worn(userId));

  // Checks what the editor sends: known, wearable items, at most one of each
  // kind (three hats, ten accessories in all).
  // who: the account saving it; its items must be owned (lib/catalog.js).
  async function cleanAvatar(body, who) {
    const wanted = Array.isArray(body.assets) ? body.assets.slice(0, 40) : [];
    const result = [];
    const counts = new Map();
    let accessories = 0;
    for (const item of wanted) {
      const id = core.decimal(String(item && item.id));
      if (id === null || id === '0' || result.some((asset) => asset.id === id)) continue;
      const info = userassets.known(id) && !userassets.file(id, who) ? null : await assetDetails(id);
      if (!info) return { error: userassets.known(id) ? 'One of these items is gone. Take it off first.' : `Could not look up item ${id} on Roblox. Try again in a minute.` };
      const typeId = info.typeId;
      if (!ACCESSORY_TYPES.has(typeId) && !SINGLE_TYPES.has(typeId) && typeId !== GEAR_TYPE) return { error: `"${info.name}" cannot be worn in this version of Roblox.` };
      const count = (counts.get(typeId) || 0) + 1;
      if (typeId === GEAR_TYPE && count > MAX_GEAR) return { error: `At most ${MAX_GEAR} gear.` };
      if (SINGLE_TYPES.has(typeId) && count > 1) return { error: `Only one item of each kind: "${info.name}" is the second.` };
      if (typeId === 8 && count > MAX_HATS) return { error: `At most ${MAX_HATS} hats.` };
      if (ACCESSORY_TYPES.has(typeId) && typeId !== 8 && count > 1) return { error: `Only one accessory of each kind: "${info.name}" is the second.` };
      if (ACCESSORY_TYPES.has(typeId) && ++accessories > MAX_ACCESSORIES) return { error: `At most ${MAX_ACCESSORIES} accessories.` };
      counts.set(typeId, count);
      if (who && !catalog.owns(who.userId, id)) return { error: `You don't own "${info.name}" yet. Buy it first.`, notOwned: id };
      result.push({ id, typeId, name: info.name });
    }
    const colors = {};
    for (const key of avatarStore.COLOR_KEYS) {
      const value = Number(body.bodyColors && body.bodyColors[key]);
      if (!Number.isInteger(value) || value < 0 || value > 1999) return { error: 'Pick each body color from the palette.' };
      colors[key] = value;
    }
    // Without one (launchers before 2.3.0) the saved one stays (lib/avatarstore.js).
    const avatarType = ['R6', 'R15'].includes(body.avatarType) ? body.avatarType : undefined;
    return { avatar: { avatarType, bodyColors: colors, assets: result } };
  }

  // Wear a package (bundle): its body parts, head and face replace those the
  // account's saved avatar wears; hats, clothes and colors stay.
  async function wearBundle(who, bundleId) {
    const bundle = await bundleItems(String(bundleId));
    if (bundle.error) return bundle;
    if (bundle.items.length === 0) return { error: 'This package has nothing to wear.' };
    const current = await describeAvatar(who);
    const replaced = new Set(bundle.items.map((item) => item.typeId));
    const assets = current.assets.filter((asset) => !replaced.has(asset.typeId)).concat(bundle.items);
    if (ownership.ownsBundle(who.userId, bundle.id)) ownership.grantAll(who.userId, bundle.items.map((item) => item.id).filter((id) => !marketplace.isPassHere(id)));
    const cleaned = await cleanAvatar({ bodyColors: current.bodyColors, assets }, who);
    if (cleaned.error) return cleaned;
    avatarStore.set(who.userId, cleaned.avatar, 'edited');
    return { ok: true };
  }

  // The phone's avatar editor (lib/mobileavatar.js): new body colors, R6 or
  // R15, and/or the items worn. Items the player doesn't own, or this client can't wear,
  // are left off rather than failing the save (the editor sends a failed save
  // again every few seconds); one of each single kind, at most 3 hats.
  async function saveAvatarParts(who, { bodyColors, assetIds, avatarType }) {
    const current = await describeAvatar(who);
    const colors = Object.assign({}, current.bodyColors, bodyColors || {});
    let assets = current.assets.map((asset) => ({ id: asset.id }));
    if (Array.isArray(assetIds)) {
      const kept = [];
      const singles = new Set();
      let hats = 0;
      let gear = 0;
      for (const raw of assetIds.slice(0, 40)) {
        const id = core.decimal(String(raw));
        if (!id || kept.some((asset) => asset.id === id) || !catalog.owns(who.userId, id)) continue;
        const info = await assetDetails(id);
        if (!info || (!ACCESSORY_TYPES.has(info.typeId) && !SINGLE_TYPES.has(info.typeId) && info.typeId !== GEAR_TYPE)) continue;
        if ((SINGLE_TYPES.has(info.typeId) || (ACCESSORY_TYPES.has(info.typeId) && info.typeId !== 8)) && singles.has(info.typeId)) continue;
        if (info.typeId === 8 && ++hats > MAX_HATS) continue;
        if (info.typeId === GEAR_TYPE && ++gear > MAX_GEAR) continue;
        if (info.typeId !== 8 && info.typeId !== GEAR_TYPE) singles.add(info.typeId);
        kept.push({ id });
      }
      assets = kept;
    }
    const cleaned = await cleanAvatar({ avatarType, bodyColors: colors, assets }, who);
    if (cleaned.error) return cleaned;
    avatarStore.set(who.userId, cleaned.avatar, 'edited');
    return { ok: true };
  }

  // Catalog items with their price and whether the viewer owns them: the
  // classic face/head lists come without a price, so theirs is looked up.
  async function shopItems(items, who) {
    return Promise.all(items.map(async (item) => {
      const out = Object.assign({}, item);
      if (item.kind === 'asset' && item.price === undefined) {
        out.price = priceHere(await catalog.itemInfo(item.id));
      }
      if (who) {
        out.owned = item.kind === 'bundle' ? ownership.ownsBundle(who.userId, item.id) : catalog.owns(who.userId, item.id);
      }
      return out;
    }));
  }

  // GET inventory: what a player owns, by category (CATEGORIES keys, or
  // "packages", "gear"), newest first. Game passes and other non-catalog IDs
  // in data/ownership.json are left out. viewer: who looks; clothes that wait
  // for an admin are only listed for their maker.
  async function inventory(userId, categoryKey, viewer = null) {
    catalog.grantStarter(userId);
    const out = [];
    if (categoryKey === 'packages' || categoryKey === 'all') {
      for (const id of ownership.bundleIds(userId).slice(0, 200)) {
        const bundle = await bundleItems(id);
        if (!bundle.error) out.push({ id, kind: 'bundle', name: bundle.name, typeId: 32, typeName: 'Package' });
      }
      if (categoryKey === 'packages') return out;
    }
    const types = categoryKey === 'gear' ? [19] : CATEGORIES[categoryKey] ? CATEGORIES[categoryKey].types : null;
    const seen = new Set();
    const ids = ownership.assetIds(userId).map((entry) => entry.id);
    for (const copy of limiteds.inventory(userId)) ids.push(String(copy.assetId));
    const worn = avatarStore.get(userId);
    if (worn) for (const asset of worn.assets) ids.push(String(asset.id));
    for (const id of ids) {
      if (seen.has(id) || out.length >= 300) continue;
      seen.add(id);
      if (userassets.known(id) && !userassets.file(id, viewer)) continue;
      const info = await assetDetails(id);
      if (!info || !catalog.TYPE_NAMES[info.typeId] || info.typeId === 32) continue;
      if (types && !types.includes(info.typeId)) continue;
      out.push({ id, kind: 'asset', name: info.name, typeId: info.typeId, typeName: catalog.TYPE_NAMES[info.typeId] });
    }
    return out;
  }

  // --- catalog ----------------------------------------------------------------------------

  // Roblox's catalog search answers "429 Too Many Requests" after a few quick
  // searches, so results are kept for 30 minutes and searches go one at a time.
  const searchCache = new Map();
  const SEARCH_TTL_MS = 30 * 60 * 1000;
  let searchQueue = Promise.resolve();
  let lastSearchAt = 0;

  function queued(task) {
    const run = searchQueue.then(async () => {
      const wait = lastSearchAt + 1200 - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      try {
        return await task();
      } finally {
        lastSearchAt = Date.now();
      }
    });
    searchQueue = run.catch(() => {});
    return run;
  }

  async function robloxJson(url) {
    const response = await assets.httpRequest(url, { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' }, 15000);
    if (response.status === 429) return { error: "Roblox's catalog is busy. Try again in a minute.", status: 503 };
    if (response.status !== 200) return { error: `Roblox's catalog answered HTTP ${response.status || 0}.`, status: 502 };
    try {
      return { data: JSON.parse(response.body.toString('utf8')) };
    } catch (error) {
      return { error: "Roblox's catalog sent something unreadable.", status: 502 };
    }
  }

  // A search result with its price here (lib/catalog.js rules): Roblox's
  // price; off-sale items made before 2018 at a fixed price by type; limiteds
  // made before 2018 from the stock here or the cheapest seller (lib/limiteds.js).
  function itemFrom(raw) {
    const bundle = raw.itemType === 'Bundle';
    const restrictions = Array.isArray(raw.itemRestrictions) ? raw.itemRestrictions.map(String) : [];
    const limited = restrictions.some((r) => /^limited/i.test(r));
    const collectible = restrictions.some((r) => /collectible/i.test(r));
    const created = typeof raw.itemCreatedUtc === 'string' ? raw.itemCreatedUtc : null;
    const classic = catalog.isClassic(created);
    const offSale = raw.priceStatus === 'Off Sale' || raw.isOffSale === true || !Number.isInteger(raw.price);
    const item = {
      id: String(raw.id),
      kind: bundle ? 'bundle' : 'asset',
      name: String(raw.name || ''),
      typeId: bundle ? null : Number(raw.assetType) || null,
      creator: String(raw.creatorName || ''),
      created,
      price: null,
    };
    if (limited && classic && !bundle) {
      const seed = Number(raw.lowestResalePrice) || Number(raw.lowestPrice) || Number(raw.price) || 0;
      limiteds.ensure(item.id, { price: seed, name: item.name, typeId: item.typeId });
      const next = limiteds.next(item.id);
      const record = limiteds.summary(item.id);
      item.price = next ? next.price : null;
      item.limited = true;
      item.limitedInfo = record ? { remaining: record.remaining, stock: record.stock, rap: record.rap, from: next ? next.from : null } : { remaining: 0 };
    } else if (limited || collectible) {
      item.price = null;
    } else if (!offSale) {
      item.price = raw.price;
    } else if (classic && !bundle) {
      item.price = CLASSIC_IDS.has(String(item.id)) ? 0 : catalog.offSalePrice(item.typeId);
    }
    if (!bundle && marketplace.isPassHere(item.id)) item.price = null; // lib/catalog.js does not sell it
    if (!bundle && item.typeId) rememberDetails(item.id, item.typeId, item.name);
    return item;
  }

  // Package ID -> its assets [{id, name}], filled many packages at a time.
  const packageParts = new Map();
  async function partsFromPackages(category, keyword, cursor, classicOnly) {
    const packages = await search('packages', keyword, cursor, classicOnly);
    if (packages.error) return packages;
    const missing = packages.items.map((item) => item.id).filter((id) => !packageParts.has(id));
    if (missing.length) {
      const answer = await queued(() => robloxJson(`https://catalog.roblox.com/v1/bundles/details?bundleIds=${missing.join(',')}`));
      if (answer.error) return answer;
      for (const bundle of Array.isArray(answer.data) ? answer.data : []) {
        packageParts.set(String(bundle.id), (Array.isArray(bundle.items) ? bundle.items : [])
          .filter((item) => item.type === 'Asset').map((item) => ({ id: String(item.id), name: String(item.name || '').trim() })));
      }
      if (packageParts.size > 3000) packageParts.delete(packageParts.keys().next().value);
    }
    const typeId = category.types[0];
    const items = [];
    for (const pack of packages.items) {
      const part = (packageParts.get(pack.id) || []).find((entry) => PART_NAMES[typeId].test(entry.name));
      if (!part) continue;
      rememberDetails(part.id, typeId, part.name);
      items.push({ id: part.id, kind: 'asset', name: part.name, typeId, creator: 'Roblox', packageId: pack.id, packageName: pack.name, packagePrice: pack.price });
    }
    return { items, nextCursor: packages.nextCursor };
  }

  // Kept search results with each limited's price and stock as they are now.
  function freshLimiteds(result) {
    if (!result.items || !result.items.some((item) => item.limited)) return result;
    return Object.assign({}, result, {
      items: result.items.map((item) => {
        if (!item.limited) return item;
        const next = limiteds.next(item.id);
        const record = limiteds.summary(item.id);
        return Object.assign({}, item, { price: next ? next.price : null, limitedInfo: record ? { remaining: record.remaining, stock: record.stock, rap: record.rap, from: next ? next.from : null } : item.limitedInfo });
      }),
    });
  }

  // Clothes that players here made and sell come before Roblox's.
  async function search(categoryKey, keyword, cursor, classicOnly) {
    const category = CATEGORIES[categoryKey];
    const words = keyword.toLowerCase().split(/\s+/).filter(Boolean);
    const ours = !category || cursor || !(category.types || []).some((type) => userassets.CLOTHES.has(type)) ? [] : userassets.forSale(new Set(category.types))
      .filter((item) => words.every((word) => `${item.name} ${item.creator}`.toLowerCase().includes(word))).slice(0, 30)
      .map((item) => ({ id: item.id, kind: 'asset', name: item.name, typeId: item.type, creator: item.creator, price: item.price, created: item.created }));
    const result = await searchRoblox(categoryKey, keyword, cursor, classicOnly);
    if (!ours.length) return result;
    return result.error ? { items: ours, nextCursor: null } : Object.assign({}, result, { items: ours.concat(result.items) });
  }

  async function searchRoblox(categoryKey, keyword, cursor, classicOnly) {
    const category = CATEGORIES[categoryKey];
    if (!category) return { error: 'Unknown category.', status: 400 };
    if (category.fromPackages) return partsFromPackages(category, keyword, cursor, classicOnly);
    if (CLASSIC[categoryKey]) {
      const typeId = category.types[0];
      const needle = keyword.toLowerCase();
      const items = CLASSIC[categoryKey]
        .filter(([, name]) => !needle || name.toLowerCase().includes(needle))
        .map(([id, name]) => {
          rememberDetails(String(id), typeId, name);
          return { id: String(id), kind: 'asset', name, typeId, creator: 'Roblox' };
        });
      return { items, nextCursor: null };
    }
    const params = new URLSearchParams({ Limit: '30', SortType: keyword ? '0' : '1' });
    if (category.bundles) params.set('bundleTypeIds', '1');
    else params.set('assetTypeIds', category.types.join(','));
    if (category.limiteds) params.set('SalesTypeFilter', '2');
    if (keyword) params.set('Keyword', keyword.slice(0, 50));
    if (!keyword && !category.limiteds) params.set('CreatorName', 'Roblox');
    if (cursor) params.set('Cursor', cursor);
    const key = `${categoryKey}|${params.toString()}|${classicOnly}`;
    // Limiteds' prices move with each sale here: only Roblox's answer is kept.
    const hit = searchCache.get(key);
    if (hit && hit.at > Date.now() - SEARCH_TTL_MS) return freshLimiteds(hit.result);
    const answer = await queued(() => robloxJson(`https://catalog.roblox.com/v2/search/items/details?${params}`));
    if (answer.error) return answer;
    const data = answer.data || {};
    let items = (Array.isArray(data.data) ? data.data : []).map(itemFrom)
      .filter((item) => (category.bundles ? item.kind === 'bundle' : item.kind === 'asset' && category.types.includes(item.typeId)));
    // Featured lists stay with classic items (packages: Roblox's own bundles,
    // which all date from 2017 or later but carry classic R6 parts).
    if (classicOnly && !category.bundles) items = items.filter((item) => Number(item.id) < CLASSIC_MAX_ID);
    if (category.limiteds) items = items.filter((item) => item.limited && catalog.isClassic(item.created));
    const result = { items, nextCursor: data.nextPageCursor || null };
    searchCache.set(key, { at: Date.now(), result });
    if (searchCache.size > 500) searchCache.delete(searchCache.keys().next().value);
    return result;
  }

  const bundleCache = new Map();
  async function bundleItems(id) {
    if (bundleCache.has(id)) return bundleCache.get(id);
    const answer = await queued(() => robloxJson(`https://catalog.roblox.com/v1/bundles/${id}/details`));
    if (answer.error) return answer;
    const data = answer.data || {};
    const items = (Array.isArray(data.items) ? data.items : [])
      .filter((item) => item.type === 'Asset')
      .map((item) => ({ id: String(item.id), name: String(item.name || ''), typeId: Number(item.assetType) || null }))
      .filter((item) => item.typeId && (BODY_PART_TYPES.has(item.typeId) || item.typeId === 17 || item.typeId === 18));
    for (const item of items) rememberDetails(item.id, item.typeId, item.name);
    // price: Robux, 0 when free, null when not for sale.
    const product = data.product || {};
    const price = product.isFree ? 0 : product.isForSale && Number.isInteger(product.priceInRobux) ? product.priceInRobux : null;
    const result = { id: String(id), name: String(data.name || ''), description: String(data.description || ''), price, items };
    bundleCache.set(id, result);
    if (bundleCache.size > 2000) bundleCache.delete(bundleCache.keys().next().value);
    return result;
  }

  // --- items for the 3D preview (lib/wearables.js) --------------------------------------------

  // 2: R15 parts, 3: gear, and meshes of the newest files (the others are as in 2).
  const WEARABLE_FORMAT = 3;
  const wearableStays = (cached) => cached.format === WEARABLE_FORMAT
    || (cached.format === 2 && cached.typeId !== 19 && Boolean(cached.item) && !JSON.stringify(cached.item).includes('"meshId":null'));
  const wearableCache = new Map();

  async function wearable(id, viewer = null) {
    if (userassets.known(id)) { // made here: may be renamed, approved or taken down at any time
      const found = userassets.file(id, viewer);
      const made = found && userassets.get(id);
      if (!made) return { error: 'No such item.', status: 404 };
      return { format: WEARABLE_FORMAT, id: String(id), typeId: made.type, name: made.name, item: wearables.describe(made.type, fs.readFileSync(found.file)) };
    }
    if (wearableCache.has(id)) return wearableCache.get(id);
    const file = path.join(core.cacheDir('wearables'), `${id}.json`);
    const cached = core.readJsonFile(file);
    if (cached && wearableStays(cached)) {
      wearableCache.set(id, cached);
      if (wearableCache.size > 2000) wearableCache.delete(wearableCache.keys().next().value);
      return cached;
    }
    const info = await assetDetails(id);
    if (!info) return { error: 'Could not look up this item on Roblox.', status: 502 };
    const bytes = await assetBytes(id);
    if (!bytes) return { error: 'Could not download this item.', status: 502 };
    const description = wearables.describe(info.typeId, bytes);
    const result = { format: WEARABLE_FORMAT, id: String(id), typeId: info.typeId, name: info.name, item: description };
    core.writeFileAtomic(file, JSON.stringify(result));
    wearableCache.set(id, result);
    if (wearableCache.size > 2000) wearableCache.delete(wearableCache.keys().next().value);
    return result;
  }

  // --- friends ---------------------------------------------------------------------------------

  // Online first: in a game, in Studio, launcher open, then offline.
  const PRESENCE_ORDER = { game: 0, studio: 1, online: 2, offline: 3 };
  const byPresence = (a, b) => (PRESENCE_ORDER[a.presence] - PRESENCE_ORDER[b.presence]) || a.name.localeCompare(b.name);

  function friendSummary(who) {
    const context = presenceContext(who);
    const person = (userId) => {
      const account = accounts.byUserId(userId);
      const name = account ? account.name : `User ${userId}`;
      return Object.assign({ userId, name }, presenceOf(userId, name, context));
    };
    const list = friends.friendIds(who.userId).filter((id) => accounts.byUserId(id)).map(person).sort(byPresence);
    return {
      friends: list,
      incoming: friends.incoming(who.userId).filter((r) => accounts.byUserId(r.from)).map((r) => Object.assign(person(r.from), { at: r.at })),
      outgoing: friends.outgoing(who.userId).filter((r) => accounts.byUserId(r.to)).map((r) => Object.assign(person(r.to), { at: r.at })),
      max: friends.MAX_FRIENDS,
    };
  }

  function friendTarget(body) {
    if (body.name !== undefined) return accounts.byName(String(body.name).trim());
    return accounts.byUserId(String(body.userId || ''));
  }

  async function friendsRoute(ctx, who, verb) {
    if (!verb) return sendJson(ctx, 200, friendSummary(who));
    const body = await jsonBody(ctx);
    if (verb === 'decline' && body.all === true) {
      friends.declineAll(who.userId);
      return sendJson(ctx, 200, Object.assign({ became: null }, friendSummary(who)));
    }
    const other = friendTarget(body);
    if (!other) {
      const typed = body.name !== undefined ? String(body.name).trim() : '';
      return sendJson(ctx, 404, { error: typed ? `Nobody on this server is called "${typed}".` : 'No such player.' });
    }
    let result;
    if (verb === 'request') result = friends.request(who.userId, other.userId);
    else if (verb === 'accept') result = friends.accept(who.userId, other.userId);
    else if (verb === 'decline' || verb === 'cancel') result = friends.dropRequest(who.userId, other.userId);
    else if (verb === 'remove') result = friends.unfriend(who.userId, other.userId);
    else return sendJson(ctx, 404, { error: 'unknown friends request' });
    if (result.error) return sendJson(ctx, 400, { error: result.error });
    return sendJson(ctx, 200, Object.assign({ became: result.became || null, name: other.name }, friendSummary(who)));
  }

  // --- the 2017 client's and RCC's friend calls ------------------------------------------
  // Client (Player:RequestFriendship / RevokeFriendship, the player list):
  //   user/request-friendship?recipientUserId=  user/accept-friend-request?requesterUserId=
  //   user/decline-friend-request?requesterUserId=  user/unfriend?friendUserId=
  //   user/get-friendship-count[?userId=]  friends/filter-requests?otherUserIds=
  // RCC (FriendService) and Players:GetFriendsAsync:
  //   users/filter-friends?userId=&otherUserIds=  user/multiget-friend-requests?userId=&otherUserIds=
  //   users/<id>/friends?page=

  function idList(text) {
    return String(text || '').split(',').map((part) => Number(part.trim())).filter((id) => Number.isInteger(id) && id > 0).slice(0, 200);
  }

  // The parameters of a friend call: from the address, and for a POST (how
  // RCC's FriendService asks: users/filter-friends) also from the body,
  // form-encoded or JSON. Keys lowercased; a repeated key (otherUserIds once
  // per player) becomes a comma list.
  async function friendParams(ctx) {
    const q = Object.assign({}, ctx.queryLower);
    if (ctx.method !== 'POST') return q;
    const text = (await ctx.body(FORM_LIMIT)).toString('utf8').trim();
    if (!text) return q;
    if (text[0] === '{') {
      try {
        for (const [key, value] of Object.entries(JSON.parse(text))) q[key.toLowerCase()] = Array.isArray(value) ? value.join(',') : String(value);
      } catch (error) { /* not JSON after all */ }
      return q;
    }
    const seen = new Set();
    for (const [key, value] of new URLSearchParams(text)) {
      const k = key.toLowerCase();
      q[k] = seen.has(k) && q[k] ? `${q[k]},${value}` : value;
      seen.add(k);
    }
    // A body in some other shape: note it in the web log (/manage > Server).
    if (!q.userid && Date.now() - lastOddFriendBody > 60000) {
      lastOddFriendBody = Date.now();
      core.appendLog(core.rootPath('Webserver', 'node', 'logs', 'server.log'),
        `${core.gmdate()}  friends: unreadable ${ctx.req.url} body from ${ctx.remote}: ${JSON.stringify(text.slice(0, 200))}`, 5 * 1024 * 1024);
    }
    return q;
  }
  let lastOddFriendBody = 0;

  function gameFriendRoute(kind) {
    return async (ctx, match) => {
      const q = await friendParams(ctx);
      const reply = (value) => sendJson(ctx, 200, value);
      if (kind === 'statuses') {
        // Only edited CoreScripts ask this, and the 2017 client never runs
        // CoreScripts from its content folder (it uses the ones built into
        // the program). Friend icons come from RCC's FriendService instead
        // (filter-friends below), which hosting.js makes sure exists.
        const me = Number(q.userid);
        const statuses = {};
        if (me > 0) for (const id of idList(q.otheruserids)) statuses[id] = friends.status(me, id);
        return reply({ success: true, statuses });
      }
      if (kind === 'filter-friends') {
        const mine = new Set(friends.friendIds(Number(q.userid)));
        return reply(idList(q.otheruserids).filter((id) => mine.has(id)).map((id) => ({ Id: id })));
      }
      if (kind === 'multiget-requests') {
        const me = Number(q.userid);
        const others = new Set(idList(q.otheruserids));
        const list = [...friends.incoming(me), ...friends.outgoing(me)]
          .filter((r) => others.size === 0 || others.has(r.from) || others.has(r.to))
          .map((r) => ({ SenderId: r.from, RecipientId: r.to }));
        return reply(list);
      }
      if (kind === 'friend-list') {
        const page = Math.max(1, Number(q.page) || 1);
        const online = onlinePlayers();
        const list = friends.friendIds(match[1]).map((id) => accounts.byUserId(id)).filter(Boolean)
          .map((account) => ({ Id: account.userId, Username: account.name, IsOnline: online.some((p) => p.userId === account.userId), IsBestFriend: false }));
        return reply(page === 1 ? list : []);
      }
      const me = playerOf(ctx);
      if (kind === 'count') {
        const userId = q.userid !== undefined ? Number(q.userid) : (me ? me.userId : 0);
        return reply({ success: true, count: userId > 0 ? friends.friendIds(userId).length : 0 });
      }
      if (!me) return reply({ success: false, message: 'Only signed-in players have friends.' });
      if (kind === 'filter-requests') {
        const others = new Set(idList(q.otheruserids));
        return reply({ success: true, FriendRequestsToUser: friends.incoming(me.userId).map((r) => r.from).filter((id) => others.has(id)) });
      }
      const target = Number(q.recipientuserid || q.requesteruserid || q.frienduserid);
      if (!(target > 0) || !accounts.byUserId(target)) return reply({ success: false, message: 'That player cannot have friends.' });
      let result = { error: 'unknown friend request' };
      if (kind === 'request') result = friends.request(me.userId, target);
      else if (kind === 'accept') result = friends.accept(me.userId, target);
      else if (kind === 'decline') result = friends.dropRequest(me.userId, target);
      else if (kind === 'unfriend') result = friends.unfriend(me.userId, target);
      return reply(result.error ? { success: false, message: result.error } : { success: true, message: 'Success' });
    };
  }

  // --- the 2017 player list's Block and Follow --------------------------------------------
  // RCC (for the client): POST userblock/blockuser | unblockuser  blockerId=&blockeeId=
  // Client: GET userblock/getblockedusers?userId=&page=  -> {success, userList}
  // Client: GET user/following-exists?userId=&followerUserId=  -> {success, isFollowing}
  // Client: POST user/follow | user/unfollow  followedUserId=  (the player is who joined from that address)
  // RCC:    POST user/multi-following-exists {userId, otherUserIds}  -> {FollowingDetails}

  // RCC on the server PC, or a game server another PC registered.
  function fromGameServer(remote) {
    const address = String(remote || '').replace(/^::ffff:/i, '');
    if (address === '::1' || /^127\./.test(address)) return true;
    return games.listAll().some((listed) => {
      const game = games.get(listed.id);
      return Boolean(game && String(game.registeredFrom || '').replace(/^::ffff:/i, '') === address);
    });
  }

  function socialRoute(kind) {
    return async (ctx) => {
      if ((kind === 'block' || kind === 'unblock') && !fromGameServer(ctx.remote)) {
        return sendJson(ctx, 403, { success: false, message: 'Only game servers can do that.' });
      }
      const q = await friendParams(ctx);
      const reply = (value) => sendJson(ctx, 200, value);
      if (kind === 'block' || kind === 'unblock') {
        const blocker = Number(q.blockerid);
        const blockee = Number(q.blockeeid);
        if (!accounts.byUserId(blocker) || !accounts.byUserId(blockee)) return reply({ success: false, message: 'Guests cannot block or be blocked.' });
        const result = kind === 'block' ? blocks.block(blocker, blockee) : blocks.unblock(blocker, blockee);
        return reply(result.error ? { success: false, message: result.error } : { success: true });
      }
      if (kind === 'blocked-list') {
        const page = Math.max(1, Number(q.page) || 1);
        return reply({ success: true, userList: page === 1 ? blocks.blockedBy(Number(q.userid)) : [] });
      }
      if (kind === 'following-exists') {
        return reply({ success: true, isFollowing: follows.isFollowing(Number(q.followeruserid), Number(q.userid)) });
      }
      if (kind === 'multi-following') {
        const me = Number(q.userid);
        const data = follows.load();
        return reply({
          FollowingDetails: idList(q.otheruserids).map((other) => ({
            UserId1: me, UserId2: other,
            User1FollowsUser2: follows.isFollowing(me, other, data),
            User2FollowsUser1: follows.isFollowing(other, me, data),
          })),
        });
      }
      const me = playerOf(ctx);
      if (!me) return reply({ success: false, message: 'Only signed-in players can follow.' });
      const target = Number(q.followeduserid);
      if (!accounts.byUserId(target)) return reply({ success: false, message: 'That player cannot be followed.' });
      const result = kind === 'follow' ? follows.follow(me.userId, target) : follows.unfollow(me.userId, target);
      return reply(result.error ? { success: false, message: result.error } : { success: true });
    };
  }

  // --- warming a server -----------------------------------------------------------------------
  // Opening a game's page in the launcher starts a server for it when none is
  // running, so it's usually ready by the time Play is pressed.
  const warmed = new Map(); // placeId -> time asked
  function warm(placeId, who) {
    const id = String(placeId || '');
    if (!libraryPlaces()[id] || gameaccess.check(id, who) || !runner()) return false;
    if (Date.now() - (warmed.get(id) || 0) < 60 * 1000) return false;
    warmed.set(id, Date.now());
    if (openServers(id, null).length) return false;
    const coming = serverComing(id, null);
    return Boolean(coming.starting);
  }

  // --- routes ------------------------------------------------------------------------------

  async function route(ctx, match) {
    const action = (match[1] || '').toLowerCase();
    const method = ctx.method === 'HEAD' ? 'GET' : ctx.method; // send() leaves the body out

    if (action === 'login' && method === 'POST') {
      const body = await jsonBody(ctx);
      const mode = body.mode === 'signup' ? 'signup' : 'signin';
      const result = accounts.login(body.name, body.password, ctx.remote, mode, body.code);
      if (result.twoStep) return sendJson(ctx, 401, { error: result.error, twoStep: true, challenge: result.challenge, methods: result.methods });
      if (result.error) return sendJson(ctx, result.status || 400, { error: result.error });
      flowers.seen(result.account.userId, { address: ctx.remote });
      // Who invited them (robux.js pays both once they have really played).
      const inviter = result.created && body.invitedBy ? accounts.byName(String(body.invitedBy).trim().replace(/^@/, '')) : null;
      if (inviter) try { robux.invited(result.account.userId, inviter.userId); } catch (error) { /* the account is what matters */ }
      return sendJson(ctx, 200, { token: result.token, account: result.account, created: result.created });
    }
    if (action === 'logout' && method === 'POST') {
      accounts.logout(accounts.bearerToken(ctx.req.headers.authorization));
      return sendJson(ctx, 200, { ok: true });
    }
    if (action === 'me' && method === 'GET') {
      const who = needAccount(ctx);
      if (who) sendJson(ctx, 200, { account: who, membership: require('./membership').tierOf(who.userId), moderation: moderation.state(who.userId) });
      return;
    }
    if (action === 'join' && method === 'POST') {
      const body = await jsonBody(ctx);
      const who = account(ctx);
      if (!who && !body.guest) return sendJson(ctx, 401, { error: 'Your sign-in ran out. Sign in again, or play as a guest.' });
      const refused = who ? flowers.seen(who.userId, { address: ctx.remote }) : flowers.guestProblem({ address: ctx.remote });
      if (refused) return sendJson(ctx, 403, { error: refused });
      const chosen = chooseServer(body, who);
      if (chosen.banned) return sendJson(ctx, 403, { error: chosen.error, banned: true, moderation: moderation.state(who.userId) });
      if (chosen.error) return sendJson(ctx, chosen.status || 400, { error: chosen.error, reason: chosen.reason, price: chosen.price });
      if (chosen.starting) return sendJson(ctx, 202, { starting: true, message: chosen.message || 'Starting a server…', retryMs: 1000 });
      const identity = who ? { name: who.name, userId: who.userId, guest: false } : guestIdentity();
      noteJoin(chosen.game.id, identity.name);
      games.expect(chosen.game.id, identity.userId);
      return sendJson(ctx, 200, Object.assign({ ticket: newTicket(identity, chosen.game.id), game: gameFor(chosen.game) }, identity));
    }
    // The launcher's protection against executors (lib/playguard.js), guests' too.
    if (action === 'guard/sample') {
      const q = ctx.queryLower;
      const from = playguard.sampleFrom(q.pass);
      if (!from) return sendJson(ctx, 403, { error: 'Nothing was found in this game.' });
      if (method === 'GET') return sendJson(ctx, 200, { wanted: samples.wanted(String(q.sha256 || '').toLowerCase()) });
      const result = await samples.keep(from, { kind: q.kind, name: q.name, sha256: q.sha256 }, await ctx.body(samples.MAX_RAW + 1024 * 1024));
      return sendJson(ctx, result.status || 200, result.error ? { error: result.error } : result);
    }
    if (action === 'guard' && method === 'POST') {
      const body = await jsonBody(ctx);
      const locked = (userId) => {
        const ban = playguard.banOn(userId);
        if (ban) sendJson(ctx, 423, { locked: true, banned: true, error: moderation.banText(ban) });
        return Boolean(ban);
      };
      if (body.state !== 'start') {
        const pass = playguard.readPass(body.pass);
        if (pass && body.state !== 'end' && locked(pass.userId)) return;
        const answer = playguard.beat(body);
        if (pass && body.state === 'tampered' && locked(pass.userId)) return;
        return sendJson(ctx, answer ? 200 : 403, answer || { error: 'Unknown game.' });
      }
      pruneTickets();
      const entry = /^[0-9a-f]{32}$/.test(String(body.ticket || '')) ? tickets.get(body.ticket) : null;
      if (!entry) return sendJson(ctx, 403, { error: 'That took too long. Press Play again.' });
      if (locked(entry.userId)) return;
      const refused = entry.userId > 0 ? flowers.seen(entry.userId, { address: ctx.remote, pc: body.pc }) : flowers.guestProblem({ address: ctx.remote, pc: body.pc });
      if (refused) return sendJson(ctx, 403, { error: refused });
      const answer = await playguard.start(entry, body);
      if (body.platform !== 'darwin') try { analytics.playedOn(entry.userId, body.platform === 'linux' ? 'Linux' : 'Windows'); } catch (error) { /* only numbers */ }
      return sendJson(ctx, answer.error ? 409 : 200, answer);
    }
    if (action === 'games' && method === 'GET') {
      return sendJson(ctx, 200, { games: gameList(account(ctx)) });
    }
    if (action === 'warm' && method === 'POST') {
      const body = await jsonBody(ctx);
      return sendJson(ctx, 200, { starting: warm(body.placeId, account(ctx)) });
    }
    if ((action === 'block' || action === 'unblock') && method === 'POST') {
      const who = needAccount(ctx);
      if (!who) return;
      const other = friendTarget(await jsonBody(ctx));
      if (!other) return sendJson(ctx, 404, { error: 'No such player.' });
      const result = action === 'block' ? blocks.block(who.userId, other.userId) : blocks.unblock(who.userId, other.userId);
      if (result.error) return sendJson(ctx, 400, { error: result.error });
      return sendJson(ctx, 200, profileOf(accounts.profile(other.userId), who));
    }
    if (action === 'private-servers' || action.startsWith('private-servers/')) {
      const who = needAccount(ctx);
      if (who) await privateRoute(ctx, who, action, method);
      return;
    }
    if (action === 'badges' && method === 'GET') return sendJson(ctx, 200, { badges: sitebadges.BADGES.map(({ key, name, group, text }) => ({ key, name, group, text })) });
    if (accountApi.handles(action)) return accountApi.route(ctx, account(ctx), action, method);
    if (creatorApi.handles(action)) return creatorApi.route(ctx, account(ctx), action, method);
    if (storeApi.handles(action)) return storeApi.route(ctx, account(ctx), action, method);
    if (groupApi.handles(action)) return groupApi.route(ctx, account(ctx), action, method);
    if (economyApi.handles(action)) return economyApi.route(ctx, account(ctx), action, method);
    if (forumApi.handles(action)) return forumApi.route(ctx, account(ctx), action, method);
    if (talk.handles(action)) {
      const who = needAccount(ctx);
      if (who) await talk.route(ctx, who, action, method);
      return;
    }
    const friendsMatch = /^friends(?:\/(request|accept|decline|cancel|remove))?$/.exec(action);
    if (friendsMatch && (friendsMatch[1] ? method === 'POST' : method === 'GET')) {
      const who = needAccount(ctx);
      if (who) await friendsRoute(ctx, who, friendsMatch[1] || null);
      return;
    }
    if (action === 'presence' && method === 'POST') {
      const who = needAccount(ctx);
      if (!who) return;
      const body = await jsonBody(ctx);
      presence.report(who.userId, String(body.state || ''), body.placeId);
      try { robux.checkIn(who.userId); } catch (error) { /* the next beat */ }
      return sendJson(ctx, 200, { ok: true, everySeconds: 30, moderation: moderation.state(who.userId) });
    }
    // An account's saved avatar picture, for the website (only saved ones:
    // a made-up ID costs a file lookup, never a Roblox one).
    const picture = /^picture\/(\d{1,15})$/.exec(action);
    if (picture && method === 'GET') {
      // ?head=1: the head alone, 150 px. The whole one is large. &size=: as many pixels as are shown.
      const { head, size } = ctx.queryLower;
      const pixels = /^\d{1,4}$/.test(size || '') ? Number(size) : 0;
      const image = accounts.byUserId(picture[1]) ? (head === '1' ? avatarStore.headFor(picture[1], pixels || 150) : avatarStore.imageFor(picture[1], pixels)) : null;
      if (!image) return sendJson(ctx, 404, { error: 'No picture saved for this player yet.' });
      return send(ctx, 200, { 'Content-Type': 'image/png', 'Cache-Control': `public, max-age=${painter.soon(picture[1]) ? 5 : 300}` }, image);
    }
    if (action === 'robux' && method === 'GET') {
      const who = needAccount(ctx);
      if (!who) return;
      robux.checkIn(who.userId);
      return sendJson(ctx, 200, robux.summary(who.userId));
    }
    if (action === 'following' && method === 'GET') {
      const who = needAccount(ctx);
      if (!who) return;
      const context = presenceContext(who);
      const people = (ids) => ids.map((id) => accounts.byUserId(id)).filter(Boolean).map((found) => personFor(found, who, context)).sort(byPresence);
      return sendJson(ctx, 200, { following: people(follows.following(who.userId)), followers: people(follows.followers(who.userId)), max: follows.MAX_FOLLOWING });
    }
    if ((action === 'follow' || action === 'unfollow') && method === 'POST') {
      const who = needAccount(ctx);
      if (!who) return;
      const other = friendTarget(await jsonBody(ctx));
      if (!other) return sendJson(ctx, 404, { error: 'No such player.' });
      const result = action === 'follow' ? follows.follow(who.userId, other.userId) : follows.unfollow(who.userId, other.userId);
      if (result.error) return sendJson(ctx, 400, { error: result.error });
      return sendJson(ctx, 200, profileOf(accounts.profile(other.userId), who));
    }
    if (action === 'report' && method === 'POST') {
      // A player, a game, a group, a message... (lib/abuse.js).
      const who = needAccount(ctx);
      if (!who) return;
      const answer = await require('./abuse').report(who, await jsonBody(ctx));
      return sendJson(ctx, answer.status, answer.body);
    }
    if (action === 'announcements' && method === 'GET') {
      // The host's notices (lib/announcements.js), for every launcher.
      return sendJson(ctx, 200, { announcements: announcements.list() });
    }
    if (action === 'moved' && method === 'GET') {
      // The server moved to another PC (config/moved.json, {"to": "http://100.x.y.z"}):
      // launchers 1.5.2 and newer switch to that address by themselves.
      const moved = core.readJsonFile(core.rootPath('config', 'moved.json'));
      const to = moved && typeof moved.to === 'string' && /^https?:\/\/[^\s\/]+$/i.test(moved.to.replace(/\/+$/, '')) ? moved.to.replace(/\/+$/, '') : null;
      return sendJson(ctx, 200, { movedTo: to });
    }
    if (action === 'players' && method === 'GET') {
      return sendJson(ctx, 200, { players: onlinePlayers() });
    }
    if (action === 'avatar' && method === 'GET') {
      const who = needAccount(ctx);
      if (who) sendJson(ctx, 200, await describeAvatar(who));
      return;
    }
    if (action === 'avatar' && method === 'POST') {
      const who = needAccount(ctx);
      if (!who) return;
      const cleaned = await cleanAvatar(await jsonBody(ctx), who);
      if (cleaned.error) return sendJson(ctx, 400, { error: cleaned.error });
      avatarStore.set(who.userId, cleaned.avatar, 'edited');
      return sendJson(ctx, 200, await describeAvatar(who));
    }
    if (action === 'avatar/copy' && method === 'POST') {
      const who = needAccount(ctx);
      if (!who) return;
      const copied = await avatar.robloxCharacter(who.name);
      if (!['live', 'cache', 'stale-cache'].includes(copied.source)) {
        return sendJson(ctx, 404, { error: `Could not find a Roblox account named ${who.name}.` });
      }
      avatarStore.set(who.userId, { avatarType: copied.avatarType, bodyColors: copied.bodyColors, assets: copied.assets }, 'roblox-copy');
      return sendJson(ctx, 200, await describeAvatar(who));
    }
    if (action === 'avatar/image' && method === 'POST') {
      const guest = ctx.queryLower.guest !== undefined;
      const who = guest ? null : needAccount(ctx);
      if (!guest && !who) return;
      const declared = Number(ctx.req.headers['content-length']);
      if (Number.isFinite(declared) && declared > AVATAR_IMAGE_LIMIT) return sendJson(ctx, 413, { error: 'the picture is too big' });
      const id = guest ? 'guest' : who.userId;
      // ?head=1: the picture of the head, sent after the whole one.
      const head = ctx.queryLower.head === '1';
      const kept = () => sendJson(ctx, 200, { ok: true, kept: true, soon: false, userId: guest ? undefined : who.userId });
      // Anyone may draw the shared guest picture, but only once it is missing;
      // and what lib/painter.js drew of this look is better.
      if ((guest && (head ? avatarStore.hasHead('-1') : avatarStore.imageFor('-1'))) || painter.current(id)) return kept();
      const bytes = await ctx.body(AVATAR_IMAGE_LIMIT);
      // A picture is for everybody: none while they wear something that waits for an admin.
      if (!guest && wearsWaiting(who.userId)) return kept();
      const result = head ? await avatarStore.saveHead(id, bytes) : avatarStore.saveImage(id, bytes);
      // soon: a better one is drawn in a moment.
      return sendJson(ctx, result.error ? 400 : 200, result.error ? result : { ok: true, soon: painter.on(), userId: guest ? undefined : who.userId });
    }
    if (action === 'guest-avatar' && method === 'GET') {
      const look = avatarStore.guest();
      return sendJson(ctx, 200, { bodyColors: look.bodyColors, assets: look.assets, hasImage: Boolean(avatarStore.imageFor('-1')), hasHead: avatarStore.hasHead('-1') });
    }
    if (action === 'catalog' && method === 'GET') {
      const q = ctx.queryLower;
      const keyword = String(q.keyword || '').trim();
      const result = await search(String(q.category || 'hats'), keyword, String(q.cursor || ''), !keyword);
      if (result.error) return sendJson(ctx, result.status || 502, { error: result.error });
      return sendJson(ctx, 200, Object.assign({}, result, { items: await shopItems(result.items, account(ctx)) }));
    }
    if (action === 'categories' && method === 'GET') {
      return sendJson(ctx, 200, { categories: Object.entries(CATEGORIES).map(([key, value]) => ({ key, label: value.label, types: value.types || [] })) });
    }
    const item = /^item\/(\d{1,19})$/.exec(action);
    if (item && method === 'GET') {
      const result = await wearable(item[1], userassets.known(item[1]) ? account(ctx) : null);
      if (result.error) return sendJson(ctx, result.status || 502, { error: result.error });
      return sendJson(ctx, 200, result);
    }
    const itemPage = /^item-info\/(\d{1,15})$/.exec(action);
    if (itemPage && method === 'GET') {
      const info = await catalog.itemInfo(itemPage[1]);
      if (userassets.known(itemPage[1]) && !(info && userassets.file(itemPage[1], account(ctx)))) return sendJson(ctx, 404, { error: 'No such item.' });
      if (!info) return sendJson(ctx, 502, { error: 'Could not look this item up on Roblox. Try again in a minute.' });
      if (!info.typeName) return sendJson(ctx, 404, { error: 'This is not a catalog item.' });
      const who = account(ctx);
      const mine = info.limited && who ? catalog.priced(info, who.userId) : null;
      return sendJson(ctx, 200, Object.assign({}, info, mine || {}, {
        price: mine ? mine.price : priceHere(info),
        owned: who ? catalog.owns(who.userId, info.id) : null,
        balance: who ? robux.balance(who.userId) : null,
      }));
    }
    if (action === 'buy' && method === 'POST') {
      const who = needAccount(ctx);
      if (!who) return;
      const body = await jsonBody(ctx);
      const result = body.kind === 'bundle'
        ? await catalog.buyBundle(who, /^\d{1,12}$/.test(String(body.id)) ? await bundleItems(String(body.id)) : null, body.price)
        : await catalog.buyAsset(who, body.id, body.price, CLASSIC_IDS.has(String(body.id)) ? 0 : undefined);
      if (result.error) return sendJson(ctx, result.status || 400, { error: result.error, price: result.price });
      return sendJson(ctx, 200, { ok: true, already: Boolean(result.already), balance: result.balance });
    }
    if (action === 'inventory' && method === 'GET') {
      const userId = core.decimal(String(ctx.queryLower.userid || ''));
      const owner = userId ? accounts.byUserId(userId) : null;
      if (!owner) return sendJson(ctx, 404, { error: 'No such player.' });
      const viewer = account(ctx);
      if (!accountsettings.allows(owner.userId, 'inventory', viewer ? viewer.userId : 0)) return sendJson(ctx, 403, { error: `${owner.name} keeps their inventory to themselves.`, hidden: true });
      const categoryKey = String(ctx.queryLower.category || 'hats');
      if (!['all', 'packages', 'gear'].includes(categoryKey) && !CATEGORIES[categoryKey]) return sendJson(ctx, 400, { error: 'Unknown category.' });
      return sendJson(ctx, 200, { userId: Number(owner.userId), name: owner.name, category: categoryKey, items: await inventory(owner.userId, categoryKey, viewer) });
    }
    if (action === 'account/password' && method === 'POST') {
      const body = await jsonBody(ctx);
      const token = accounts.bearerToken(ctx.req.headers.authorization) || accounts.cookieToken(ctx.req.headers.cookie);
      const result = accounts.changePassword(token, body.current, body.password, ctx.remote);
      if (result.error) return sendJson(ctx, result.status || 400, { error: result.error });
      return sendJson(ctx, 200, { ok: true });
    }
    const bundle = /^bundle\/(\d{1,12})$/.exec(action);
    if (bundle && method === 'GET') {
      const result = await bundleItems(bundle[1]);
      if (result.error) return sendJson(ctx, result.status || 502, { error: result.error });
      return sendJson(ctx, 200, result);
    }
    const gamePage = await gameRoute(ctx, action, method);
    if (gamePage !== false) return gamePage;
    const people = await peopleRoute(ctx, action, method);
    if (people !== false) return people;
    return sendJson(ctx, 404, { error: 'unknown launcher request' });
  }

  // --- a game's page: votes, badges, game passes ----------------------------------------------

  // Answers game/<placeId>[/vote|/buy|/favorite] and my-games; false when the action is not one.
  async function gameRoute(ctx, action, method) {
    // Home's rows: place IDs, newest first.
    if (action === 'my-games' && method === 'GET') {
      const who = needAccount(ctx);
      if (!who) return undefined;
      return sendJson(ctx, 200, { recent: analytics.recentGames(who.userId, 18), favorites: favorites.list(who.userId).slice(0, 100) });
    }
    const match = /^game\/(\d{1,15})(?:\/(vote|buy|favorite))?$/.exec(action);
    if (!match) return false;
    const place = places.exists() ? places.get(match[1]) : null;
    if (!place) return sendJson(ctx, 404, { error: 'There is no game with that place ID.' });
    if (match[2] === 'buy') {
      if (method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
      const who = needAccount(ctx);
      if (!who) return undefined;
      const result = gameaccess.buy(who, place.placeId, (await jsonBody(ctx)).price);
      return sendJson(ctx, result.ok ? 200 : result.status, result);
    }
    const viewer = account(ctx);
    const problem = gameaccess.check(place.placeId, viewer);
    if (problem && problem.reason !== 'buy') return sendJson(ctx, problem.status, { error: problem.error, reason: problem.reason });
    if (match[2] === 'favorite') {
      if (method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
      const who = needAccount(ctx);
      if (!who) return undefined;
      const on = (await jsonBody(ctx)).on === true;
      if (favorites.isFavorite(place.placeId, who.userId) !== on) favorites.toggle(place.placeId, who.userId);
      return sendJson(ctx, 200, { favorite: on, favorites: favorites.count(place.placeId) });
    }
    if (match[2] === 'vote') {
      if (method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
      const who = needAccount(ctx);
      if (!who) return undefined;
      if (problem) return sendJson(ctx, 403, { error: 'Buy this game to vote on it.' });
      const body = await jsonBody(ctx);
      const vote = Number(body.vote);
      if (![1, -1, 0].includes(vote)) return sendJson(ctx, 400, { error: 'Vote 1, -1 or 0.' });
      return sendJson(ctx, 200, { votes: votes.cast(place.placeId, who.userId, vote) });
    }
    if (method !== 'GET') return sendJson(ctx, 405, { error: 'use GET' });
    return sendJson(ctx, 200, await gameDetails(place, viewer, problem));
  }

  // What a game's page shows besides its entry in gameList. problem: what
  // gameaccess.check said (null, or that viewer has to buy it first).
  async function gameDetails(place, viewer, problem) {
    const userId = viewer ? viewer.userId : 0;
    const price = gameaccess.priceOf(places.load().places[places.universeOf(place.placeId)] || {});
    // The game's Roblox universe (from its upload) has its badges and passes.
    const [passList, badgeList] = await Promise.all([marketplace.universePasses(place.universeId), marketplace.universeBadges(place.universeId)]);
    const ownPasses = creatorstore.itemsOf(place.placeId, 'pass').filter((pass) => pass.forSale)
      .map((pass) => Object.assign(pass, { icon: pass.icon ? pass.id : 0 }));
    return {
      placeId: place.placeId,
      visits: analytics.visits(place.placeId),
      createdAt: place.createdAt || null, updatedAt: place.updatedAt || null,
      allowGear: place.allowGear === true,
      favorites: favorites.count(place.placeId),
      favorite: Boolean(userId && favorites.isFavorite(place.placeId, userId)),
      leaders: points.top(place.placeId).map((entry) => Object.assign(entry, { name: (accounts.byUserId(entry.userId) || {}).name, membership: require('./membership').tierOf(entry.userId) })).filter((entry) => entry.name),
      creatorMembership: place.owner ? require('./membership').tierOf(place.owner.userId) : null,
      votes: votes.of(place.placeId, userId),
      canVote: Boolean(viewer && !problem),
      price, owned: Boolean(price && !problem),
      // Not in the public list: what its members' pages show.
      game: place.access === 'private' ? gameList(viewer.admin ? { userId: place.owner ? place.owner.userId : 0 } : viewer).find((entry) => entry.placeId === place.placeId) || null : undefined,
      badges: badgeList && badgeList.filter((badge) => badge.enabled).map((badge) => ({
        id: badge.id, name: badge.name, description: badge.description, icon: badge.icon, owned: Boolean(userId && badges.has(userId, badge.id)),
      })),
      // Those made on this server for the game first (lib/creatorstore.js), then its Roblox ones.
      passes: (ownPasses.length || passList) && ownPasses.concat(passList || []).map((pass) => ({
        id: pass.id, name: pass.name, description: pass.description, price: pass.price, icon: pass.icon, owned: Boolean(userId && ownership.owns(userId, pass.id)),
      })),
    };
  }

  // --- people, profiles and outfits ----------------------------------------------------------

  // A player as the People tab shows them, seen by viewer (an account or null).
  // `online` (where they play) is what launchers before 1.8.0 read; `presence`
  // adds Studio and "launcher open".
  function personFor(person, viewer, context) {
    const self = Boolean(viewer && viewer.userId === person.userId);
    // Read once for a whole list.
    if (viewer && !context.friends) Object.assign(context, { friends: friends.load(), follows: follows.load() });
    return Object.assign({
      userId: person.userId,
      name: person.name,
      admin: Boolean(person.admin),
      self,
      friendStatus: viewer && !self ? friends.status(viewer.userId, person.userId, context.friends) : null,
      following: Boolean(viewer && !self && follows.isFollowing(viewer.userId, person.userId, context.follows)),
    }, presenceOf(person.userId, person.name, context));
  }

  // A full profile: the person plus bio and counts.
  function profileOf(found, viewer, context = presenceContext(viewer)) {
    const data = follows.load();
    const live = (ids) => ids.filter((id) => accounts.byUserId(id)).length;
    const avatar = avatarStore.get(found.userId);
    const wearing = worn(found.userId).filter((asset) => !userassets.known(asset.id) || userassets.file(asset.id));
    return Object.assign(personFor(found, viewer, context), {
      bio: found.bio, joinedAt: found.joinedAt,
      friendCount: live(friends.friendIds(found.userId)),
      followerCount: live(follows.followers(found.userId, data)),
      followingCount: live(follows.following(found.userId, data)),
      followsYou: Boolean(viewer && viewer.userId !== found.userId && follows.isFollowing(found.userId, viewer.userId, data)),
      blocked: Boolean(viewer && viewer.userId !== found.userId && blocks.hasBlocked(viewer.userId, found.userId)),
      membership: require('./membership').tierOf(found.userId),
      previousNames: found.previousNames,
      badges: sitebadges.of(found),
      games: creatorApi.profileGames(found.userId, found.games),
      forumPosts: forums.postCount(found.userId),
      favorites: favorites.list(found.userId).slice(0, 18),
      wearing: wearing.slice(0, 16).map((asset) => ({ id: asset.id, name: (userassets.get(asset.id) || asset).name })),
      // For the 3D picture, and nine friends for the row below it (online ones
      // first; where they are as far as their own settings allow).
      look: avatar ? { avatarType: avatar.avatarType, bodyColors: avatar.bodyColors, assets: wearing.map((asset) => ({ id: asset.id, typeId: asset.typeId })) } : null,
      friends: friends.friendIds(found.userId).map((id) => accounts.byUserId(id)).filter(Boolean)
        .map((one) => Object.assign({ userId: one.userId, name: one.name }, presenceOf(one.userId, one.name, context))).sort(byPresence).slice(0, 9),
    });
  }

  // Answers people/profile/outfit requests; false when the action is not one.
  async function peopleRoute(ctx, action, method) {
    if (action === 'people' && method === 'GET') {
      const viewer = account(ctx);
      const context = presenceContext(viewer);
      const found = accounts.search(ctx.queryLower.search || '', 60).map((person) => personFor(person, viewer, context)).sort(byPresence);
      return sendJson(ctx, 200, { people: found });
    }
    const profileMatch = /^profile\/(\d{1,15})$/.exec(action);
    if (profileMatch && method === 'GET') {
      const found = accounts.profile(profileMatch[1]);
      if (!found) return sendJson(ctx, 404, { error: 'Nobody on this server has that user ID.' });
      return sendJson(ctx, 200, profileOf(found, account(ctx)));
    }
    if (action === 'profile' && method === 'POST') {
      const who = needAccount(ctx);
      if (!who) return undefined;
      const body = await jsonBody(ctx);
      if (typeof body.bio !== 'string') return sendJson(ctx, 400, { error: 'Send the bio as text.' });
      if (body.bio.length > 2000) return sendJson(ctx, 400, { error: `A bio is at most ${accounts.MAX_BIO} characters.` });
      const saved = accounts.setBio(who.userId, body.bio);
      return saved ? sendJson(ctx, 200, profileOf(saved, who))
        : sendJson(ctx, 404, { error: 'Your account is gone. Sign in again.' });
    }
    const image = /^outfit-image\/(\d{1,15})\/([0-9a-f]{12})$/.exec(action);
    if (image && method === 'GET') {
      const file = outfits.imagePath(image[1], image[2]);
      let bytes = null;
      try { bytes = file ? fs.readFileSync(file) : null; } catch (error) { bytes = null; }
      const outfit = bytes && outfits.get(image[1], image[2]);
      const waits = outfit && anyWaits(outfit.assets);
      const who = waits ? account(ctx) : null;
      if (!outfit || (waits && !(who && who.userId === Number(image[1])))) return sendJson(ctx, 404, { error: 'no picture' });
      return send(ctx, 200, { 'Content-Type': 'image/png', 'Cache-Control': waits ? 'private, no-store' : 'max-age=86400' }, bytes);
    }
    if (action === 'outfits' && method === 'GET') {
      const who = needAccount(ctx);
      if (who) sendJson(ctx, 200, { outfits: outfits.list(who.userId), max: outfits.MAX_OUTFITS });
      return undefined;
    }
    if (action === 'outfits' && method === 'POST') {
      const who = needAccount(ctx);
      if (!who) return undefined;
      const body = await jsonBody(ctx, OUTFIT_JSON_LIMIT);
      const wearing = await describeAvatar(who);
      let picture = null;
      if (typeof body.image === 'string' && body.image) {
        picture = Buffer.from(body.image.replace(/^data:image\/png;base64,/, ''), 'base64');
      }
      const result = outfits.add(who.userId, { name: body.name, avatar: wearing, image: picture });
      if (result.error) return sendJson(ctx, 400, { error: result.error });
      return sendJson(ctx, 200, { outfit: result.outfit, outfits: outfits.list(who.userId), max: outfits.MAX_OUTFITS });
    }
    const outfitMatch = /^outfits\/([0-9a-f]{12})\/(wear|rename|delete)$/.exec(action);
    if (outfitMatch && method === 'POST') {
      const who = needAccount(ctx);
      if (!who) return undefined;
      const [, id, verb] = outfitMatch;
      const outfit = outfits.get(who.userId, id);
      if (!outfit) return sendJson(ctx, 404, { error: 'That outfit is gone.' });
      if (verb === 'delete') {
        outfits.remove(who.userId, id);
        return sendJson(ctx, 200, { outfits: outfits.list(who.userId), max: outfits.MAX_OUTFITS });
      }
      if (verb === 'rename') {
        const body = await jsonBody(ctx);
        outfits.rename(who.userId, id, body.name);
        return sendJson(ctx, 200, { outfits: outfits.list(who.userId), max: outfits.MAX_OUTFITS });
      }
      // Wear: checked again like an edit (items may have stopped working).
      const cleaned = await cleanAvatar({ avatarType: outfit.avatarType, bodyColors: outfit.bodyColors, assets: outfit.assets }, who);
      if (cleaned.error) return sendJson(ctx, 400, { error: cleaned.error });
      avatarStore.set(who.userId, cleaned.avatar, 'outfit');
      return sendJson(ctx, 200, Object.assign(await describeAvatar(who), { outfit: outfit.name }));
    }
    return false;
  }

  return {
    routes: [
      [/^api\/launcher\/art\/((?:(?:badges|club)\/)?[a-z0-9-]{1,40}\.svg)$/, (ctx, match) => art.serve(ctx, match[1], { sendJson, sendFile })],
      [/^api\/launcher\/([a-z0-9/-]+?)\/?$/i, route],
      ...groupApi.routes,
      ...accountApi.routes,
      [/^user\/request-friendship\/?$/i, gameFriendRoute('request')],
      [/^user\/accept-friend-request\/?$/i, gameFriendRoute('accept')],
      [/^user\/decline-friend-request\/?$/i, gameFriendRoute('decline')],
      [/^user\/unfriend\/?$/i, gameFriendRoute('unfriend')],
      [/^user\/get-friendship-count\/?$/i, gameFriendRoute('count')],
      [/^user\/friend-statuses\/?$/i, gameFriendRoute('statuses')],
      [/^friends\/filter-requests\/?$/i, gameFriendRoute('filter-requests')],
      [/^users\/filter-friends\/?$/i, gameFriendRoute('filter-friends')],
      [/^user\/multiget-friend-requests\/?$/i, gameFriendRoute('multiget-requests')],
      [/^users\/(\d{1,15})\/friends\/?$/i, gameFriendRoute('friend-list')],
      [/^userblock\/blockuser\/?$/i, socialRoute('block')],
      [/^userblock\/unblockuser\/?$/i, socialRoute('unblock')],
      [/^userblock\/getblockedusers\/?$/i, socialRoute('blocked-list')],
      [/^user\/following-exists\/?$/i, socialRoute('following-exists')],
      [/^user\/multi-following-exists\/?$/i, socialRoute('multi-following')],
      [/^user\/follow\/?$/i, socialRoute('follow')],
      [/^user\/unfollow\/?$/i, socialRoute('unfollow')],
    ],
    joinIdentity,
    playerOf,
    placeAt,
    ticketAllows,
    joinSignature,
    checkJoinSignature,
    guestIdentity,
    mobileJoin,
    knownType,
    clientJoin,
    onlinePlayers,
    reservedRefusal,
    playCookie,
    gameList,
    buyGame: gameaccess.buy,
    gameDetails,
    talk,
    groupApi,
    // where a player is: {presence, online?} (lib/mobilechat.js presence/users)
    presence: (userId, name) => presenceOf(Number(userId), name, presenceContext()),
    // the Xbox app's avatar store (lib/xbox.js)
    packagePage: (cursor) => search('packages', '', cursor || '', true),
    bundleItems: (id) => bundleItems(String(id)),
    wearBundle,
    describeAvatar,
    saveAvatarParts,
    assetType: async (id) => { const info = await assetDetails(String(id)); return info ? info.typeId : null; },
    // the phone's catalog, inventory and settings pages (lib/mobileshop.js)
    shop: {
      categories: () => Object.entries(CATEGORIES).map(([key, value]) => ({ key, label: value.label })),
      search: async (categoryKey, keyword, cursor, who) => {
        const result = await search(categoryKey, keyword || '', cursor || '', !keyword);
        return result.error ? result : Object.assign({}, result, { items: await shopItems(result.items, who) });
      },
      inventory,
      owns: (userId, id) => catalog.owns(userId, id),
      buy: async (who, body) => (body.kind === 'bundle'
        ? catalog.buyBundle(who, /^\d{1,12}$/.test(String(body.id)) ? await bundleItems(String(body.id)) : null, body.price)
        : catalog.buyAsset(who, body.id, body.price, CLASSIC_IDS.has(String(body.id)) ? 0 : undefined)),
      // {}: nothing this player may see (what waits for an admin, or was turned down).
      itemInfo: async (id, who) => {
        const info = await catalog.itemInfo(id);
        if (userassets.known(id) && !(info && userassets.file(id, who))) return {};
        return info ? Object.assign({}, info, { price: priceHere(info) }) : null;
      },
    },
  };
};
