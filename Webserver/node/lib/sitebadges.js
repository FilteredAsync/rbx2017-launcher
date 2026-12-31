'use strict';

// The website's own badges, as Roblox had them until 2017 (a game's badges are
// lib/badges.js). Most follow from what the server knows anyway: Builders Club,
// admins, the age of the account, friends, visits. They are looked at whenever
// a profile is, and written down, since a badge once earned stays:
//
//   data/site-badges.json  { "<userId>": { got: { "<key>": iso }, kos, wipeouts } }
//
// bc, tbc, obc and administrator show only for as long as they are true.
// modelmaker is given by hand on /manage. kos and wipeouts come from games
// with the classic weapons (watchCall, POST /game/combat): whoever left the
// "creator" tag on a player who dies gets the victory.

const path = require('path');
const fs = require('fs');
const core = require('./core');

const DATA = core.rootPath('Webserver', 'node', 'data');
const FILE = path.join(DATA, 'site-badges.json');
const DAY_MS = 24 * 3600 * 1000;

const BADGES = [
  { key: 'welcome', name: 'Welcome To The Club', group: 'Membership Badges', text: 'For everyone who has ever been in Builders Club.' },
  { key: 'bc', name: 'Builders Club', group: 'Membership Badges', text: 'For members of Builders Club.', now: true },
  { key: 'tbc', name: 'Turbo Builders Club', group: 'Membership Badges', text: 'For members of Turbo Builders Club.', now: true },
  { key: 'obc', name: 'Outrageous Builders Club', group: 'Membership Badges', text: 'For members of Outrageous Builders Club.', now: true },
  { key: 'administrator', name: 'Administrator', group: 'Community Badges', text: 'For the people who run Radon. Someone who says so without this badge is not an admin.', now: true },
  { key: 'veteran', name: 'Veteran', group: 'Community Badges', text: 'For players who have been here for a year or more.' },
  { key: 'friendship', name: 'Friendship', group: 'Community Badges', text: 'For players with at least 20 friends.' },
  { key: 'ambassador', name: 'Ambassador', group: 'Community Badges', text: 'For players who invited five people who stayed to play.' },
  { key: 'inviter', name: 'Inviter', group: 'Community Badges', text: 'For players who invited someone who stayed to play.' },
  { key: 'homestead', name: 'Homestead', group: 'Developer Badges', text: 'For players with a game that was visited 100 times.' },
  { key: 'bricksmith', name: 'Bricksmith', group: 'Developer Badges', text: 'For players with a game that was visited 1,000 times.' },
  { key: 'modelmaker', name: 'Official Model Maker', group: 'Developer Badges', text: 'For players whose models the admins picked out as very good.', given: true },
  { key: 'combat', name: 'Combat Initiation', group: 'Gamer Badges', text: 'For 10 victories in games with the classic weapons.' },
  { key: 'warrior', name: 'Warrior', group: 'Gamer Badges', text: 'For 100 victories in games with the classic weapons.' },
  { key: 'bloxxer', name: 'Bloxxer', group: 'Gamer Badges', text: 'For 250 victories with fewer than 250 wipeouts.' },
];
const BY_KEY = new Map(BADGES.map((badge) => [badge.key, badge]));

let cache = null;

function load() {
  if (cache) return cache;
  const raw = core.readJsonFile(FILE) || {};
  cache = {};
  for (const [id, entry] of Object.entries(raw)) {
    if (!/^\d{1,15}$/.test(id) || !entry || typeof entry !== 'object') continue;
    const got = {};
    for (const [key, at] of Object.entries(entry.got || {})) if (BY_KEY.has(key)) got[key] = String(at);
    cache[id] = { got, kos: Number(entry.kos) || 0, wipeouts: Number(entry.wipeouts) || 0 };
  }
  return cache;
}

let timer = null;
function save(soon = false) {
  if (soon) {
    if (!timer) timer = setTimeout(() => { timer = null; save(); }, 20 * 1000).unref();
    return;
  }
  fs.mkdirSync(DATA, { recursive: true });
  if (!core.writeFileAtomic(FILE, `${JSON.stringify(cache, null, 1)}\n`)) throw new Error('could not save the badges');
}

const entryOf = (userId) => {
  const id = String(Number(userId));
  const data = load();
  if (!data[id]) data[id] = { got: {}, kos: 0, wipeouts: 0 };
  return data[id];
};

// What the account has a right to at this moment -> Set of keys.
function earned(account, entry) {
  const keys = new Set();
  const id = account.userId;
  const tier = require('./membership').tierOf(id);
  if (tier) keys.add('welcome').add(tier.toLowerCase());
  if (account.admin) keys.add('administrator');
  if (account.joinedAt && Date.now() - Date.parse(account.joinedAt) >= 365 * DAY_MS) keys.add('veteran');
  if (!entry.got.friendship && require('./friends').friendIds(id).length >= 20) keys.add('friendship');
  if (!entry.got.ambassador) {
    const played = require('./robux').invitesOf(id).filter((invite) => invite.done).length;
    if (played >= 1) keys.add('inviter');
    if (played >= 5) keys.add('ambassador');
  }
  if (!entry.got.bricksmith) {
    const places = require('./places');
    const analytics = require('./analytics');
    const mine = places.exists() ? Object.entries(places.load().places).filter(([, place]) => place.owner && Number(place.owner.userId) === Number(id)) : [];
    const most = Math.max(0, ...mine.map(([placeId]) => analytics.visits(placeId)));
    if (most >= 100) keys.add('homestead');
    if (most >= 1000) keys.add('bricksmith');
  }
  if (entry.kos >= 10) keys.add('combat');
  if (entry.kos >= 100) keys.add('warrior');
  if (entry.kos >= 250 && entry.wipeouts < 250) keys.add('bloxxer');
  return keys;
}

// account: what accounts.profile() gives. -> [{ key, name, text, at }], in the page's order.
function of(account) {
  const id = String(Number(account.userId));
  const entry = load()[id] || { got: {}, kos: 0, wipeouts: 0 };
  const now = earned(account, entry);
  let changed = false;
  for (const key of now) {
    if (BY_KEY.get(key).now || entry.got[key]) continue;
    entry.got[key] = core.isoDate();
    changed = true;
  }
  if (changed) {
    load()[id] = entry;
    try { save(); } catch (error) { /* written the next time */ }
  }
  return BADGES.filter((badge) => (badge.now ? now.has(badge.key) : entry.got[badge.key]))
    .map(({ key, name, text }) => ({ key, name, text, at: entry.got[key] || null }));
}

const has = (userId, key) => { const entry = load()[String(Number(userId))]; return Boolean(entry && entry.got[key]); };

// By hand, from /manage -> { badges } or { error }.
function give(account, key, on) {
  const badge = BY_KEY.get(key);
  if (!badge || !badge.given) return { error: 'That badge is earned, not given.' };
  const entry = entryOf(account.userId);
  if (on) entry.got[key] = entry.got[key] || core.isoDate();
  else delete entry.got[key];
  save();
  return { badges: of(account) };
}

// --- victories and wipeouts ----------------------------------------------------------------

const PAIR_A_DAY = 5; // the same two players, so that nobody farms a friend
const pairs = new Map(); // "day:winner:loser" -> count

// What a game server saw: [{ winner, loser }], user IDs.
function combat(list) {
  const accounts = require('./accounts');
  const day = core.isoDate().slice(0, 10);
  for (const key of pairs.keys()) if (!key.startsWith(day)) pairs.delete(key);
  let counted = 0;
  for (const raw of (Array.isArray(list) ? list : []).slice(0, 200)) {
    const winner = Number(raw && raw.winner);
    const loser = Number(raw && raw.loser);
    if (!(winner > 0) || !(loser > 0) || winner === loser || !accounts.byUserId(winner) || !accounts.byUserId(loser)) continue;
    const pair = `${day}:${winner}:${loser}`;
    const times = pairs.get(pair) || 0;
    if (times >= PAIR_A_DAY) continue;
    pairs.set(pair, times + 1);
    entryOf(winner).kos += 1;
    entryOf(loser).wipeouts += 1;
    counted += 1;
  }
  if (counted) save(true);
  return counted;
}

// Lua each game server runs (lib/hosting.js): a player's Humanoid with a
// "creator" tag that names another player dies. Sent every half minute.
function watchCall(domain, joinKey) {
  if (domain === null || !joinKey) return '';
  return `pcall(function()
  local players = game:GetService("Players")
  local http = game:GetService("HttpService")
  local seen = {}
  local function watch(p)
    local function character(c)
      local h = c:WaitForChild("Humanoid", 30)
      if not h then return end
      h.Died:connect(function()
        local tag = h:FindFirstChild("creator")
        local by = tag and tag:IsA("ObjectValue") and tag.Value
        if by and by ~= p and by:IsA("Player") and by.userId > 0 and p.userId > 0 and #seen < 200 then
          table.insert(seen, { winner = by.userId, loser = p.userId })
        end
      end)
    end
    p.CharacterAdded:connect(character)
    if p.Character then spawn(function() character(p.Character) end) end
  end
  players.PlayerAdded:connect(watch)
  for _, p in pairs(players:GetPlayers()) do watch(p) end
  spawn(function()
    while wait(30) do
      if #seen > 0 then
        local list = seen
        seen = {}
        pcall(function() game:HttpPostAsync(${JSON.stringify(`http://${domain}/game/combat?key=${joinKey}`)}, http:JSONEncode({ list = list }), "application/json") end)
      end
    end
  end)
end)`;
}

function forget(userId) {
  const data = load();
  if (!data[String(Number(userId))]) return;
  delete data[String(Number(userId))];
  save();
}

module.exports = { BADGES, of, has, give, combat, watchCall, forget };
