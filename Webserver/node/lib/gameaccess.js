'use strict';

// Who may play a game, and paid games (as Roblox's paid access was: Welcome
// to Bloxburg for R$ 25).
//
//   off       turned off on /manage: nobody
//   private   its owner, its editors and admins; not in any list
//   public    everyone; with a price, those who bought it (its owner and
//             editors play for free). Bought once, kept for good, also when
//             the price changes. Guests can't buy, so they can't play it.
//
// The setting is the start place's (lib/places.js "private", "price"), for
// the game's other places too. Every way in goes through check(): the
// launcher, the website, teleports, phones, Xbox, private servers.
//
//   Webserver/node/data/game-access.json
//     { "<start place>": { "<userId>": { at, price, sold } } }
//
// The owner's share (lib/creatorstore.js) counts as sold once the buyer has
// played the game: an account made only to send Robux on earns nobody
// anything.

const fs = require('fs');
const path = require('path');
const core = require('./core');
const places = require('./places');
const robux = require('./robux');

const DATA = core.rootPath('Webserver', 'node', 'data');
const FILE = path.join(DATA, 'game-access.json');

let bought = null;
function load() {
  if (bought === null) {
    const data = core.readJsonFile(FILE);
    bought = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  }
  return bought;
}
function save() {
  fs.mkdirSync(DATA, { recursive: true });
  if (!core.writeFileAtomic(FILE, `${JSON.stringify(bought)}\n`)) throw new Error('could not save who bought which game');
}

// The start place of a game here -> { id, place }, or null (hosted elsewhere).
function gameOf(placeId, library = places.exists() ? places.load() : null) {
  const id = library && places.rootIn(library, placeId);
  return id && library.places[id] ? { id, place: library.places[id] } : null;
}

// The owner or an editor.
function isMember(place, userId) {
  if (!(userId > 0)) return false;
  if (place.owner && Number(place.owner.userId) === Number(userId)) return true;
  return Array.isArray(place.editors) && place.editors.some((editor) => Number(editor.userId) === Number(userId));
}

const priceOf = (place) => (place.private ? 0 : places.priceOf(place));

function owns(placeId, userId) {
  const game = gameOf(placeId);
  const buyers = game && load()[game.id];
  return Boolean(buyers && buyers[String(userId)]);
}

// Whether someone (an account, or null for a guest) may play a place here:
// null, or why not -> { status, error, reason: "off"|"private"|"buy", price? }.
function check(placeId, who, library) {
  const game = gameOf(placeId, library);
  if (!game) return null;
  const { id, place } = game;
  if (!place.enabled) return { status: 404, error: 'This game is not online right now.', reason: 'off' };
  if (who && isMember(place, who.userId)) return null;
  if (place.private) return who && who.admin ? null : { status: 403, error: 'This game is private.', reason: 'private' };
  const price = priceOf(place);
  if (!price || (who && load()[id] && load()[id][String(who.userId)])) return null;
  return who ? { status: 402, error: `This game costs R$ ${price}. Buy it on its page first.`, reason: 'buy', price }
    : { status: 401, error: `This game costs R$ ${price}. Log in to buy it.`, reason: 'buy', price };
}

const isPublic = (placeId, library) => {
  const game = gameOf(placeId, library);
  return !game || (Boolean(game.place.enabled) && !game.place.private);
};

// expected: the price the player was shown. -> { ok, already?, balance } or { error, status, price? }
function buy(who, placeId, expected) {
  if (!who || !(who.userId > 0)) return { error: 'Log in to buy games.', status: 401 };
  const game = gameOf(placeId);
  if (!game) return { error: 'There is no game with that place ID.', status: 404 };
  const problem = check(game.id, who);
  if (!problem) return { ok: true, already: true, balance: robux.balance(who.userId) };
  if (problem.reason !== 'buy') return problem;
  const { price } = problem;
  if (Number(expected) !== price) return { error: `The price is now R$ ${price}.`, status: 409, price };
  const paid = robux.charge(who.userId, price, `Game: ${game.place.name}`);
  if (!paid.ok) return { error: `You need R$ ${price - paid.balance} more.`, status: 402, price };
  const data = load();
  const buyers = data[game.id] || (data[game.id] = {});
  buyers[String(who.userId)] = { at: core.isoDate(), price, sold: false };
  try {
    save();
  } catch (error) {
    delete buyers[String(who.userId)];
    robux.credit(who.userId, price, `Refund: ${game.place.name}`);
    return { error: 'Could not save the purchase. You were not charged.', status: 500 };
  }
  return { ok: true, balance: paid.balance };
}

// Every minute (lib/launcherapi.js): players in a game they bought. The first
// time, the sale counts for the owner. sold(placeId, userId, price)
function played(players, sold) {
  const data = load();
  let changed = false;
  for (const player of players) {
    if (!(player.userId > 0)) continue;
    const id = String(places.universeOf(player.placeId) || player.placeId);
    const entry = data[id] && data[id][String(player.userId)];
    if (!entry || entry.sold) continue;
    entry.sold = true; // first: a crash in between must not pay twice
    changed = true;
    save();
    sold(id, player.userId, entry.price);
  }
  return changed;
}

const buyers = (placeId) => Object.keys(load()[String(placeId)] || {}).length;

module.exports = { check, isMember, isPublic, priceOf, owns, buy, played, buyers };
