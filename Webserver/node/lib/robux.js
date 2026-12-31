'use strict';

// Robux: each account's balance, kept on this server (data/robux.json).
// Nobody can buy it, so it never has a real-money price. Players earn it:
//   - a starting amount, the first time their balance is looked up
//   - a daily bonus, the first time their launcher (or the website) checks in
//     each day, and more on every 7th day in a row
//   - time in games: an amount every few minutes (counted from the game
//     servers' own player lists), and each badge a game awards them (only the
//     game's own Roblox badges). Both share one limit a day, so a game full
//     of easy badges is worth no more than playing
//   - time in a game together with a friend, once a day
//   - other players' time in a game they made (not re-uploaded Roblox games):
//     a little per player, with a limit per player and one per creator
//   - inviting someone who then really plays: both get it, a few a month
//   - selling game passes and products (lib/creatorstore.js)
// and spend it on game passes, items and developer products (lib/marketplace.js,
// lib/catalog.js), Builders Club, groups, ads and names. Sales between players
// lose a cut, which is what keeps Robux worth something. Admins can give or
// take some on /manage.
//
// The amounts are set on /manage (data/robux-rules.json), else in
// config/server.json ("robux": { "daily": 25, ... }), else DEFAULTS. The Xbox
// app's Robux store hands out free packs up to storeDaily a day; that is off
// (0) unless a server turns it on.
//
// data/robux.json: { "<userId>": { balance, dailyDay, streak, playDay, playMinutes,
//   playPaid, friendMinutes, visitMinutes: { "<owner>": n }, visitDay, visitPaid,
//   invite: { by, at, minutes, days: [day], doneAt }, storeDay, storePaid,
//   history: [{ at, amount, reason, balance }] } }
// data/robux-ledger.json: { "<day>": { made: { "<kind>": n }, spent, back } }, for
//   /manage: what each way to earn made, what was charged, and what of that
//   went back to a player (refunds, sales).

const fs = require('fs');
const path = require('path');
const core = require('./core');

const DATA = core.rootPath('Webserver', 'node', 'data');
const FILE = path.join(DATA, 'robux.json');
const RULES = path.join(DATA, 'robux-rules.json');
const LEDGER = path.join(DATA, 'robux-ledger.json');
const DEFAULTS = {
  start: 200,
  daily: 25, streak: 50,
  playEvery: 10, playAmount: 5, playDailyMax: 60, badge: 10,       // minutes, R$, R$ a day, R$
  friendMinutes: 30, friend: 20,                                   // together in one server, once a day
  visitEvery: 10, visitAmount: 1, visitPlayerMax: 6, visitDailyMax: 200, // R$ to the creator: per player, in all
  invite: 100, inviteMinutes: 180, inviteDays: 3, inviteMax: 5,    // to both; playing on this many days; paid per 30 days
  storeDaily: 0,
  // lib/membership.js; a price above 30 days of its daily R$, or the club makes Robux.
  BCPrice: 600, BCDaily: 15, TBCPrice: 1400, TBCDaily: 35, OBCPrice: 2400, OBCDaily: 60,
};
const AT_LEAST_ONE = ['playEvery', 'friendMinutes', 'visitEvery', 'inviteDays'];
const STREAK_DAYS = 7;
const LEDGER_DAYS = 90;
const HISTORY = 30;
const MAX_AMOUNT = 1000000000;

let cache = null;

function load() {
  if (cache === null) {
    const data = core.readJsonFile(FILE);
    cache = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  }
  return cache;
}

function save() {
  fs.mkdirSync(DATA, { recursive: true });
  if (!core.writeFileAtomic(FILE, `${JSON.stringify(cache)}\n`)) throw new Error('could not save Robux balances');
}

// The amounts in use.
function rules() {
  const config = (core.readJsonFile(core.rootPath('config', 'server.json')) || {}).robux;
  const set = core.readJsonFile(RULES);
  const given = Object.assign({}, config && typeof config === 'object' ? config : {}, set && typeof set === 'object' ? set : {});
  const out = {};
  for (const [key, fallback] of Object.entries(DEFAULTS)) {
    const value = Number(given[key]);
    out[key] = given[key] !== null && Number.isFinite(value) && value >= 0 ? Math.min(Math.floor(value), MAX_AMOUNT) : fallback;
  }
  for (const key of AT_LEAST_ONE) out[key] = Math.max(1, out[key]);
  return out;
}

// /manage's change: { key: whole number, or null for the default } -> the amounts in use. Throws a message.
function setRules(changes) {
  const set = Object.assign({}, core.readJsonFile(RULES));
  for (const [key, value] of Object.entries(changes && typeof changes === 'object' ? changes : {})) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULTS, key)) continue;
    if (value === null) { delete set[key]; continue; }
    const low = AT_LEAST_ONE.includes(key) ? 1 : 0;
    if (!Number.isInteger(value) || value < low || value > 1000000) throw new Error(`Type a whole number from ${low} to 1,000,000.`);
    set[key] = value;
  }
  fs.mkdirSync(DATA, { recursive: true });
  if (!core.writeFileAtomic(RULES, `${JSON.stringify(set, null, 1)}\n`)) throw new Error('could not save the amounts');
  return rules();
}

// The server's own calendar day (daily bonuses and limits reset at its midnight).
function dayOf(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
const today = () => dayOf(new Date());
function yesterday() {
  const date = new Date();
  date.setDate(date.getDate() - 1);
  return dayOf(date);
}

const userKey = (userId) => (/^\d{1,15}$/.test(String(userId)) && Number(userId) > 0 ? String(Number(userId)) : null);

// joined: small amounts of one kind (playing, visits) add up in one line a day.
function note(entry, amount, reason, joined) {
  entry.history = Array.isArray(entry.history) ? entry.history : [];
  const text = String(reason || '').slice(0, 80);
  let sum = amount;
  if (joined) {
    const day = today();
    const i = entry.history.findIndex((line) => line.reason === text && dayOf(new Date(line.at)) === day);
    if (i !== -1) sum += entry.history.splice(i, 1)[0].amount;
  }
  entry.history.unshift({ at: core.isoDate(), amount: sum, reason: text, balance: entry.balance });
  entry.history.length = Math.min(entry.history.length, HISTORY);
}

// --- the ledger ------------------------------------------------------------------------------
// Written a little later, many changes at once.
let ledger = null;
let ledgerTimer = null;

function ledgerDays() {
  if (ledger === null) {
    const data = core.readJsonFile(LEDGER);
    ledger = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  }
  return ledger;
}
function saveLedger() {
  clearTimeout(ledgerTimer);
  ledgerTimer = null;
  const days = Object.keys(ledgerDays()).sort();
  for (const day of days.slice(0, Math.max(0, days.length - LEDGER_DAYS))) delete ledger[day];
  fs.mkdirSync(DATA, { recursive: true });
  core.writeFileAtomic(LEDGER, `${JSON.stringify(ledger)}\n`);
}
process.on('exit', () => { if (ledgerTimer) try { saveLedger(); } catch (error) { /* only numbers */ } });

// kind: a way to earn, 'spent' or 'back'.
function count(kind, amount) {
  const days = ledgerDays();
  const day = today();
  const entry = days[day] || (days[day] = { made: {}, spent: 0, back: 0 });
  if (kind === 'spent' || kind === 'back') entry[kind] += amount;
  else entry.made[kind] = (entry.made[kind] || 0) + amount;
  if (!ledgerTimer) {
    ledgerTimer = setTimeout(() => { try { saveLedger(); } catch (error) { /* only numbers */ } }, 5000);
    if (ledgerTimer.unref) ledgerTimer.unref();
  }
}

// Newly made Robux for an account (callers save).
function pay(entry, amount, reason, kind, joined) {
  entry.balance = Math.min(entry.balance + amount, MAX_AMOUNT);
  note(entry, amount, reason, joined);
  count(kind, amount);
}

// The account's entry, made with the starting amount the first time
// (null for guests and bad IDs). Callers save.
function entryFor(userId, data = load()) {
  const key = userKey(userId);
  if (!key) return null;
  if (!data[key] || typeof data[key] !== 'object') {
    const start = rules().start;
    data[key] = { balance: 0, history: [] };
    if (start > 0) pay(data[key], start, 'Welcome bonus', 'start');
    data[key].fresh = true;
  }
  const entry = data[key];
  if (!Number.isFinite(entry.balance) || entry.balance < 0) entry.balance = 0;
  return entry;
}

// Saves an entry made just now (its starting amount) along with any change.
function commit(entry) {
  if (entry) delete entry.fresh;
  save();
}

function balance(userId) {
  const entry = entryFor(userId);
  if (!entry) return 0;
  if (entry.fresh) commit(entry);
  return entry.balance;
}

// Adds amount (> 0) -> the new balance, or null for guests. kind: the way it
// was earned, or 'back' for Robux another charge took (a refund, a sale).
function credit(userId, amount, reason, kind = 'back') {
  const entry = entryFor(userId);
  const add = Math.floor(Number(amount));
  if (!entry || !(add > 0)) return entry ? balance(userId) : null;
  pay(entry, add, reason, kind);
  commit(entry);
  return entry.balance;
}

// Takes amount (>= 0) if the account has it -> { ok, balance }.
function charge(userId, amount, reason) {
  const entry = entryFor(userId);
  const cost = Math.max(0, Math.floor(Number(amount) || 0));
  if (!entry) return { ok: false, balance: 0 };
  if (entry.balance < cost) {
    if (entry.fresh) commit(entry);
    return { ok: false, balance: entry.balance };
  }
  if (cost === 0) {
    if (entry.fresh) commit(entry);
    return { ok: true, balance: entry.balance };
  }
  entry.balance -= cost;
  note(entry, -cost, reason);
  try {
    commit(entry);
  } catch (error) {
    entry.balance += cost;
    entry.history.shift();
    throw error;
  }
  count('spent', cost);
  return { ok: true, balance: entry.balance };
}

// A Robux pack from the Xbox app's store -> { balance, added } or { error, left }.
// A pack bigger than what is left today is refused (not cut down), so a player
// can always see what a pack gives.
function storePack(userId, amount, packName) {
  const entry = entryFor(userId);
  const add = Math.floor(Number(amount));
  if (!entry) return { error: 'Sign in to an account to get Robux.', left: 0 };
  if (!(add > 0)) return { error: 'Unknown pack.', left: 0 };
  const limit = rules().storeDaily;
  const day = today();
  const paid = entry.storeDay === day ? Number(entry.storePaid) || 0 : 0;
  const left = Math.max(0, limit - paid);
  if (add > left) {
    if (entry.fresh) commit(entry);
    return { error: limit === 0 ? 'The Robux store is off on this server.' : `That's more than today's limit. You can get ${left} more ROBUX today.`, left };
  }
  entry.storeDay = day;
  entry.storePaid = paid + add;
  pay(entry, add, `Xbox store: ${packName}`, 'store');
  commit(entry);
  return { balance: entry.balance, added: add };
}

// An admin's change (+ or -) -> { balance } or { error }.
function adjust(userId, amount, reason) {
  const change = Math.trunc(Number(amount));
  if (!Number.isFinite(change) || change === 0 || Math.abs(change) > MAX_AMOUNT) return { error: 'Type an amount, such as 100 or -50.' };
  if (change > 0) return { balance: credit(userId, change, reason || 'From an admin', 'admin') };
  const result = charge(userId, -change, reason || 'Taken by an admin');
  return result.ok ? { balance: result.balance } : { error: `They only have R$ ${result.balance}.` };
}

// The launcher, website or phone app checked in: the daily bonus, once a day, and the
// extra on every 7th day in a row -> the amount given (0 if not).
function checkIn(userId) {
  const entry = entryFor(userId);
  if (!entry) return 0;
  // Builders Club's daily R$ (lib/membership.js), on the same beat.
  try { require('./membership').checkIn(userId); } catch (error) { /* next time */ }
  const day = today();
  if (entry.dailyDay === day) {
    if (entry.fresh) commit(entry);
    return 0;
  }
  const { daily, streak } = rules();
  entry.streak = entry.dailyDay === yesterday() ? (Number(entry.streak) || 1) + 1 : 1;
  entry.dailyDay = day;
  let given = 0;
  if (daily > 0) { pay(entry, daily, 'Daily bonus', 'daily'); given += daily; }
  if (streak > 0 && entry.streak % STREAK_DAYS === 0) { pay(entry, streak, `${entry.streak} days in a row`, 'streak'); given += streak; }
  commit(entry);
  return given;
}

// Starts the day's counters again on a new day.
function playDay(entry, day) {
  if (entry.playDay === day) return;
  Object.assign(entry, { playDay: day, playMinutes: 0, playPaid: 0, friendMinutes: 0, visitMinutes: {} });
}

// One more minute in a game for each of these accounts (the play clock calls
// this every minute): [{ userId, gameId, placeId }]. areFriends(a, b) and
// creatorOf(placeId) (null for games that pay nobody) come from the caller.
function playMinute(players, { areFriends = () => false, creatorOf = () => null } = {}) {
  const data = load();
  const day = today();
  const r = rules();
  const online = new Map();
  for (const player of players) if (userKey(player.userId) && !online.has(userKey(player.userId))) online.set(userKey(player.userId), player);
  for (const [userId, player] of online) {
    const entry = entryFor(userId, data);
    delete entry.fresh;
    playDay(entry, day);

    entry.playMinutes = (Number(entry.playMinutes) || 0) + 1;
    const room = r.playDailyMax - (Number(entry.playPaid) || 0);
    if (entry.playMinutes % r.playEvery === 0 && room > 0 && r.playAmount > 0) {
      const amount = Math.min(r.playAmount, room);
      entry.playPaid = (Number(entry.playPaid) || 0) + amount;
      pay(entry, amount, 'Playing games', 'play', true);
    }

    if (r.friend > 0 && (Number(entry.friendMinutes) || 0) < r.friendMinutes
      && [...online].some(([other, theirs]) => other !== userId && theirs.gameId === player.gameId && areFriends(userId, other))) {
      entry.friendMinutes = (Number(entry.friendMinutes) || 0) + 1;
      if (entry.friendMinutes === r.friendMinutes) pay(entry, r.friend, 'Playing with a friend', 'friend');
    }

    const creator = r.visitAmount > 0 ? userKey(creatorOf(player.placeId)) : null;
    if (creator && creator !== userId) visited(entry, creator, entryFor(creator, data), day, r);

    if (entry.invite && !entry.invite.doneAt) invitedPlayed(userId, entry, day, r, data);
  }
  if (online.size) save();
}

// A minute of one player in a creator's game.
function visited(player, creatorId, creator, day, r) {
  delete creator.fresh;
  player.visitMinutes = player.visitMinutes || {};
  const minutes = (Number(player.visitMinutes[creatorId]) || 0) + 1;
  player.visitMinutes[creatorId] = minutes;
  if (minutes % r.visitEvery !== 0 || (minutes / r.visitEvery) * r.visitAmount > r.visitPlayerMax) return;
  if (creator.visitDay !== day) Object.assign(creator, { visitDay: day, visitPaid: 0 });
  const amount = Math.min(r.visitAmount, r.visitDailyMax - creator.visitPaid);
  if (!(amount > 0)) return;
  creator.visitPaid += amount;
  pay(creator, amount, 'Players in your games', 'visits', true);
}

// --- invites -------------------------------------------------------------------------------

// A new account named who invited it.
function invited(userId, inviterId) {
  const by = userKey(inviterId);
  const entry = entryFor(userId);
  if (!entry || !by || by === userKey(userId) || entry.invite) return false;
  entry.invite = { by, at: core.isoDate(), minutes: 0, days: [], doneAt: null };
  commit(entry);
  return true;
}

// A minute played by an invited account: once it has really played, both get
// the bonus (the inviter only for so many people a month).
function invitedPlayed(userId, entry, day, r, data) {
  const { invite } = entry;
  invite.minutes += 1;
  if (!invite.days.includes(day)) invite.days = [...invite.days, day].slice(-31);
  if (invite.minutes < r.inviteMinutes || invite.days.length < r.inviteDays) return;
  const accounts = require('./accounts');
  const inviter = accounts.byUserId(invite.by);
  const me = accounts.byUserId(userId);
  const month = Date.now() - 30 * 24 * 3600 * 1000;
  const lately = Object.values(data).filter((other) => other && other.invite && other.invite.by === invite.by && other.invite.paid && Date.parse(other.invite.doneAt) > month).length;
  invite.doneAt = core.isoDate();
  if (!(r.invite > 0)) return;
  if (inviter) pay(entry, r.invite, `Invited by ${inviter.name}`, 'invite');
  if (!inviter || lately >= r.inviteMax) return;
  invite.paid = true;
  const theirs = entryFor(invite.by, data);
  delete theirs.fresh;
  pay(theirs, r.invite, `Invited ${me ? me.name : 'a player'}`, 'invite');
}

// The people an account invited, newest first.
function invitesOf(userId) {
  const by = userKey(userId);
  const accounts = require('./accounts');
  return Object.entries(load()).filter(([, entry]) => entry && entry.invite && entry.invite.by === by)
    .sort((a, b) => String(b[1].invite.at).localeCompare(String(a[1].invite.at))).slice(0, 20)
    .map(([id, entry]) => {
      const account = accounts.byUserId(id);
      return account ? { userId: account.userId, name: account.name, minutes: entry.invite.minutes, days: entry.invite.days.length, done: Boolean(entry.invite.doneAt) } : null;
    }).filter(Boolean);
}

// A game awarded a badge for the first time -> the amount given (what is left
// of the day's limit for playing, at most).
function badgeEarned(userId, badgeName) {
  const r = rules();
  const entry = entryFor(userId);
  if (!entry) return 0;
  playDay(entry, today());
  const amount = Math.min(r.badge, r.playDailyMax - (Number(entry.playPaid) || 0));
  if (amount > 0) {
    entry.playPaid = (Number(entry.playPaid) || 0) + amount;
    pay(entry, amount, `Badge: ${badgeName || 'a badge'}`, 'badge');
  }
  commit(entry);
  return Math.max(0, amount);
}

// What the launcher and website show.
function summary(userId) {
  const entry = entryFor(userId);
  if (!entry) return null;
  if (entry.fresh) commit(entry);
  const day = today();
  const r = rules();
  const playing = entry.playDay === day;
  const inRow = entry.dailyDay === day || entry.dailyDay === yesterday() ? Number(entry.streak) || (entry.dailyDay ? 1 : 0) : 0;
  return {
    balance: entry.balance,
    earn: {
      daily: r.daily, dailyDone: entry.dailyDay === day,
      streak: r.streak, streakDays: STREAK_DAYS, streakDay: inRow === 0 ? 0 : ((inRow - 1) % STREAK_DAYS) + 1,
      playAmount: r.playAmount, playEvery: r.playEvery, playToday: playing ? Number(entry.playPaid) || 0 : 0, playMax: r.playDailyMax,
      badge: r.playDailyMax > 0 ? r.badge : 0,
      friend: r.friend, friendMinutes: r.friendMinutes, friendToday: playing ? Number(entry.friendMinutes) || 0 : 0,
      visitAmount: r.visitDailyMax > 0 ? r.visitAmount : 0, visitEvery: r.visitEvery, visitToday: entry.visitDay === day ? Number(entry.visitPaid) || 0 : 0, visitMax: r.visitDailyMax,
      invite: r.invite, inviteMinutes: r.inviteMinutes, inviteDays: r.inviteDays,
    },
    invites: invitesOf(userId),
    history: (entry.history || []).slice(0, HISTORY),
  };
}

// For /manage: the last days' numbers, newest last, and what players hold.
function books(days) {
  const all = ledgerDays();
  const list = [];
  const date = new Date();
  date.setDate(date.getDate() - (days - 1));
  for (let i = 0; i < days; i++) {
    const entry = all[dayOf(date)] || { made: {}, spent: 0, back: 0 };
    list.push({ day: dayOf(date), made: entry.made, spent: entry.spent - entry.back });
    date.setDate(date.getDate() + 1);
  }
  const held = Object.values(balances());
  return { days: list, since: Object.keys(all).sort()[0] || null, held: held.reduce((sum, value) => sum + value, 0), holders: held.length };
}

// For /manage: balances by user ID, without making entries.
function balances() {
  const data = load();
  const out = {};
  for (const [key, entry] of Object.entries(data)) if (entry && Number.isFinite(entry.balance)) out[key] = entry.balance;
  return out;
}

module.exports = { rules, setRules, balance, credit, charge, adjust, storePack, checkIn, playMinute, badgeEarned, invited, invitesOf, summary, books, balances, DEFAULTS };
