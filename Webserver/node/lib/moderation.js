'use strict';

// Moderation: what the text filter (lib/textfilter.js), the anti-cheat and
// admins do about players. Kept in data/moderation.json:
//   { users: { "<userId>": { strikes: [{ id, at, points, category, flagId }], level,
//                            sanctions: [{ id, type: "warn"|"ban", at, until, reason, note, text, by,
//                                          acknowledged, liftedAt, liftedBy, lock, flagId, flowers (lib/flowers.js) }] } },
//     flags: [{ id, at, userId, name, source, placeId, text, filtered, category, severity, points, count, status,
//               lines (the chat around it while it waits: lib/chatlines.js),
//               by, decidedAt, outcome: "dismiss"|"uphold"|"warn"|"ban", reason, decision (lib/inbox.js) }],
//     appeals: [{ id, at, userId, sanctionId, text, status, answer, by, answeredAt }],
//     settings: { ... } }
//
// Everything a player writes goes through say(): it comes back censored, and
// anything severe becomes a flag for the admins and a strike. Strikes count
// for windowDays; when their points reach a step of the ladder, the account
// gets that step by itself: a warning first, then bans that get longer. The
// ladder has no permanent ban: only an admin gives one (/manage). Admin
// accounts are flagged, never punished automatically.
//
// An account whose game protection was changed or taken out is locked (lockDown):
// a ban that an admin has to lift, with everything else of Radon closed to it too.
//
// A banned account can sign in, read, appeal and nothing else
// (lib/launcherapi.js); it can't join games, and is taken out of the one it
// is in (kicks below, asked by lib/anticheat.js in the game server).
// A Flowers Ban (lib/flowers.js) is one that is not in force yet: it waits for
// its player to be in a game, and nobody but the admins can tell until then.
// Kept in memory after the first read; only the web server writes the file.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const core = require('./core');
const textfilter = require('./textfilter');

const DATA = core.rootPath('Webserver', 'node', 'data');
const FILE = path.join(DATA, 'moderation.json');
const DAY = 24 * 3600 * 1000;
const MAX_FLAGS = 2000;
const MAX_OPEN_EACH = 20; // open flags of one player
const LINES_DAYS = 7;     // the chat around a flag nobody looked at
const MAX_APPEALS = 1000;
const MAX_APPEAL = 1000;
const DISCORD = 'https://discord.gg/wSc6drqbkJ';

const DEFAULTS = {
  autoAction: true,
  // Off by default: the launcher already locks and watches the game on every
  // 2.0.0 launcher. On, Windows players whose launcher cannot protect them
  // (an old one, or a tampered one) are turned away -- the host switches this
  // on once players have had the new launcher (lib/playguard.js).
  protection: false,
  // A player program whose protection was changed or taken out: "lock" the
  // account, or only "flag" it.
  tampering: 'lock',
  windowDays: 30,
  // days 0: a warning.
  ladder: [{ points: 2, days: 0 }, { points: 4, days: 1 }, { points: 6, days: 3 }, { points: 8, days: 7 }, { points: 12, days: 14 }],
  allowedLinks: textfilter.DEFAULT_ALLOWED_LINKS.slice(),
  blockedWords: [],
  allowedWords: [],
};
const POINTS = { 2: 1, 3: 2, 4: 4 };
const REASONS = {
  swearing: 'Swearing', sexual: 'Sexual content', slur: 'Hate speech', hate: 'Hate speech', severe: 'Sexual content',
  evading: 'Coming back after a ban', 'self-harm': 'Telling someone to hurt themselves', threat: 'Threats', grooming: 'Sexual requests', scam: 'Scamming',
  invite: 'Advertising other sites', link: 'Sending links', custom: 'Blocked words', cheating: 'Exploiting',
};
const REASON_LIST = [...new Set(Object.values(REASONS))].concat(['Harassment', 'Inappropriate name', 'Other']);

let cache = null;
const lastStrike = new Map(); // userId -> time: one burst of messages is one strike

const now = () => new Date().toISOString();
const newId = () => crypto.randomBytes(6).toString('hex');
const oneLine = (text, max) => String(text === undefined || text === null ? '' : text).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const accountOf = (userId) => { try { return require('./accounts').byUserId(userId); } catch (error) { return null; } };
const nameOf = (userId) => {
  if (Number(userId) < 0) return `Guest_${-Number(userId)}`;
  const account = accountOf(userId);
  return account ? account.name : `User ${userId}`;
};

function wordList(value, max = 500) {
  return [...new Set((Array.isArray(value) ? value : []).map((word) => oneLine(word, 40).toLowerCase()).filter(Boolean))].slice(0, max);
}

// Settings from the file or a request, with anything odd left at its default.
function cleanSettings(value, base = DEFAULTS) {
  const given = value && typeof value === 'object' ? value : {};
  const out = {
    autoAction: typeof given.autoAction === 'boolean' ? given.autoAction : base.autoAction,
    protection: typeof given.protection === 'boolean' ? given.protection : base.protection,
    tampering: ['lock', 'flag'].includes(given.tampering) ? given.tampering : base.tampering,
    windowDays: Number(given.windowDays) >= 1 && Number(given.windowDays) <= 365 ? Math.round(Number(given.windowDays)) : base.windowDays,
    ladder: base.ladder.map((step) => ({ points: step.points, days: step.days })),
    allowedLinks: base.allowedLinks.slice(),
    blockedWords: base.blockedWords.slice(),
    allowedWords: base.allowedWords.slice(),
  };
  if (Array.isArray(given.ladder)) {
    const steps = given.ladder
      .map((step) => ({ points: Math.round(Number(step && step.points)), days: Math.round(Number(step && step.days)) }))
      .filter((step) => step.points >= 1 && step.points <= 1000 && step.days >= 0 && step.days <= 365)
      .sort((a, b) => a.points - b.points)
      .filter((step, index, all) => index === 0 || step.points !== all[index - 1].points)
      .slice(0, 10);
    if (steps.length) out.ladder = steps;
  }
  if (Array.isArray(given.allowedLinks)) {
    out.allowedLinks = wordList(given.allowedLinks, 100).map((host) => host.replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, ''))
      .filter((host) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host));
  }
  if (Array.isArray(given.blockedWords)) out.blockedWords = wordList(given.blockedWords);
  if (Array.isArray(given.allowedWords)) out.allowedWords = wordList(given.allowedWords);
  return out;
}

function load() {
  if (cache) return cache;
  const data = core.readJsonFile(FILE) || {};
  cache = {
    users: data.users && typeof data.users === 'object' ? data.users : {},
    flags: Array.isArray(data.flags) ? data.flags.filter((flag) => flag && flag.id) : [],
    appeals: Array.isArray(data.appeals) ? data.appeals.filter((appeal) => appeal && appeal.id) : [],
    settings: cleanSettings(data.settings),
  };
  return cache;
}

// Flags come with every bad message: written down a second later, together.
let timer = null;
function saveSoon() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    try { save(); } catch (error) { /* the next one tries again */ }
  }, 1000);
  if (timer.unref) timer.unref();
}
process.on('exit', () => { if (timer) try { save(); } catch (error) { /* going away */ } });

function save() {
  clearTimeout(timer);
  timer = null;
  fs.mkdirSync(DATA, { recursive: true });
  if (!core.writeFileAtomic(FILE, `${JSON.stringify(cache)}\n`)) throw new Error('could not save moderation data');
}

function userEntry(userId, make = false) {
  const data = load();
  const key = String(Number(userId));
  let entry = data.users[key];
  if (!entry && make) entry = data.users[key] = {};
  if (!entry) return { strikes: [], sanctions: [], level: -1 };
  if (!Array.isArray(entry.strikes)) entry.strikes = [];
  if (!Array.isArray(entry.sanctions)) entry.sanctions = [];
  if (!Number.isInteger(entry.level)) entry.level = -1;
  return entry;
}

// --- text ---------------------------------------------------------------------------------

function filter(text) {
  return textfilter.filter(text, load().settings);
}

// Censored, with nothing written down (text the game server only wants to show).
function clean(text) {
  return filter(text).text;
}

// A player's text on its way to others -> the text to show.
// where: { source: "game"|"chat"|"message"|"forum"|"group"|"profile"|"name"|"game page", placeId,
//          caught(flag): called when it became a flag }
function say(userId, text, where = {}) {
  const result = filter(text);
  if (result.severity >= 2) {
    try {
      const flag = note(userId, text, result, where);
      if (flag && where.caught) where.caught(flag);
    } catch (error) { /* censored all the same */ }
  }
  return result.text;
}

// A name nobody may take (accounts, groups): with a bad word or a link in it,
// also one written into it (Fuck_You, xXShitXx). Radon signs the moderators' messages.
function badName(name) {
  const text = String(name || '');
  if (/^radon$/i.test(text.trim())) return true;
  const apart = text.replace(/[_\d.-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
  return filter(text).changed || filter(apart).changed;
}

// Writes down severe text: a flag, and a strike for accounts. The same words
// again within two minutes only add to the flag.
function note(userId, text, result, { source = 'game', placeId = null } = {}) {
  const id = Number(userId);
  if (!id) return null;
  const worst = result.hits.reduce((top, hit) => (!top || hit.severity > top.severity ? hit : top), null);
  if (!worst) return null;
  const data = load();
  const words = result.hits.filter((hit) => hit.severity >= 2).map((hit) => hit.match.toLowerCase()).sort().join('|');
  const recent = data.flags.find((flag) => flag.userId === id && flag.words === words && Date.now() - Date.parse(flag.at) < 2 * 60 * 1000);
  if (recent) {
    recent.count = (recent.count || 1) + 1;
    recent.lastAt = now();
    saveSoon();
    return recent;
  }
  return addFlag(id, {
    source, placeId, text: String(text).slice(0, 500), filtered: result.text.slice(0, 500),
    category: worst.category, severity: worst.severity, words,
  });
}

function addFlag(id, fields) {
  const data = load();
  // Lines sent together are one strike, for the worst of them.
  const last = lastStrike.get(id);
  const burst = last && Date.now() - last.at < 20 * 1000 ? last : null;
  const full = id > 0 ? (fields.points !== undefined ? fields.points : POINTS[fields.severity] || 0) : 0;
  const points = Math.max(0, full - (burst ? burst.points : 0));
  const mine = data.flags.filter((item) => item.userId === id && item.status === 'open');
  const flag = mine.length >= MAX_OPEN_EACH ? mine[0] : {
    id: newId(), at: now(), userId: id, name: nameOf(id), source: fields.source || 'game',
    placeId: fields.placeId ? String(fields.placeId) : null,
    text: fields.text || '', filtered: fields.filtered || '', category: fields.category, severity: fields.severity, words: fields.words || '',
    points, count: 1, status: 'open',
  };
  if (flag === mine[0]) {
    // Enough of theirs to look at: the newest one counts the rest and shows the worst.
    Object.assign(flag, { count: (flag.count || 1) + 1, lastAt: now(), points: flag.points + points });
    if (fields.severity > flag.severity) Object.assign(flag, { text: fields.text || '', filtered: fields.filtered || '', category: fields.category, severity: fields.severity, lines: undefined });
  } else {
    data.flags.unshift(flag);
    while (data.flags.length > MAX_FLAGS) {
      const decided = data.flags.findLastIndex((item) => item.status !== 'open');
      data.flags.splice(decided === -1 ? data.flags.length - 1 : decided, 1);
    }
  }
  let punished = false;
  if (points > 0) {
    lastStrike.set(id, burst ? { at: burst.at, points: full } : { at: Date.now(), points });
    punished = strike(id, points, Object.assign({}, flag, { text: fields.text || '', category: fields.category }));
  }
  if (punished) save();
  else saveSoon();
  return flag;
}

// The chat around an open flag (lib/chatlines.js). Goes with the decision.
function keepLines(id, lines) {
  const flag = load().flags.find((item) => item.id === id && item.status === 'open');
  if (!flag) return;
  flag.lines = lines;
  saveSoon();
}

function dropOldLines() {
  const oldest = Date.now() - LINES_DAYS * DAY;
  const old = load().flags.filter((flag) => flag.lines && flag.lines.length && flag.lines.every((line) => !(Date.parse(line.at) >= oldest)));
  for (const flag of old) delete flag.lines;
  if (old.length) saveSoon();
}

// --- strikes and the ladder ---------------------------------------------------------------

function livePoints(entry) {
  const oldest = Date.now() - load().settings.windowDays * DAY;
  return entry.strikes.filter((item) => Date.parse(item.at) >= oldest).reduce((sum, item) => sum + item.points, 0);
}

const stepFor = (points, ladder) => ladder.reduce((found, step, index) => (points >= step.points ? index : found), -1);

function strike(id, points, flag) {
  const { settings } = load();
  const entry = userEntry(id, true);
  // Old strikes ran out: the next one starts lower on the ladder again.
  entry.level = Math.min(entry.level, stepFor(livePoints(entry), settings.ladder));
  entry.strikes.unshift({ id: newId(), at: now(), points, category: flag.category, flagId: flag.id });
  entry.strikes.length = Math.min(entry.strikes.length, 100);
  const step = stepFor(livePoints(entry), settings.ladder);
  const account = accountOf(id);
  if (!settings.autoAction || !account || account.admin || step < 0) return false;
  const again = step === settings.ladder.length - 1 && entry.level === step; // past the last step: that step again
  if (step <= entry.level && !again) return false;
  if (activeBan(id)) return false; // still serving one (a message sent as it began)
  entry.level = step;
  const { days } = settings.ladder[step];
  addSanction(entry, {
    type: days > 0 ? 'ban' : 'warn', days, reason: REASONS[flag.category] || 'Breaking the rules', text: flag.text, by: 'Automatic',
  });
  return true;
}

function addSanction(entry, { type, days, reason, note: remark = '', text = '', by }) {
  const sanction = {
    id: newId(), type, at: now(), until: type === 'ban' && days > 0 ? new Date(Date.now() + days * DAY).toISOString() : null,
    reason: oneLine(reason, 100) || 'Breaking the rules', note: oneLine(remark, 500), text: oneLine(text, 300), by: oneLine(by, 40) || 'Automatic',
    acknowledged: false, liftedAt: null, liftedBy: null,
  };
  entry.sanctions.unshift(sanction);
  entry.sanctions.length = Math.min(entry.sanctions.length, 100);
  return sanction;
}

// How far a Flowers Ban is: "waiting", "showing" or "over"; null for anything else.
const FLOWERS_MS = 90 * 1000; // what happens in the game, and a little more
const FLOWERS_DAYS = 7;
function phase(sanction) {
  const { flowers } = sanction;
  if (!flowers || sanction.liftedAt) return null;
  if (flowers.startedAt) return Date.now() - Date.parse(flowers.startedAt) < FLOWERS_MS ? 'showing' : 'over';
  return Date.now() < Date.parse(flowers.until) ? 'waiting' : 'over';
}
const pending = (sanction) => ['waiting', 'showing'].includes(phase(sanction));
const running = (sanction) => sanction.type === 'ban' && !sanction.liftedAt && !pending(sanction) && (sanction.until === null || Date.parse(sanction.until) > Date.now());
// For the admins, who see a Flowers Ban from the start (but not what recognises the player).
const adminView = (sanction) => {
  const view = Object.assign({ active: running(sanction) || pending(sanction) }, sanction);
  if (sanction.flowers) view.flowers = { phase: phase(sanction), played: Math.round(sanction.flowers.played || 0), until: sanction.flowers.until, evading: sanction.flowers.evading || null };
  return view;
};

// The ban in force (the one that ends last), or null.
function activeBan(userId) {
  if (!(Number(userId) > 0)) return null;
  const bans = userEntry(userId).sanctions.filter(running);
  return bans.reduce((longest, ban) => (!longest || ban.until === null || (longest.until !== null && ban.until > longest.until) ? ban : longest), null);
}

// Why an account can't join a game: its ban, or a Flowers Ban that has begun.
function joinBan(userId) {
  return activeBan(userId) || flowersOf(userId, 'showing');
}

const appealOf = (sanctionId) => load().appeals.find((appeal) => appeal.sanctionId === sanctionId) || null;

// What the player sees: the ban, else a warning not read yet, else a ban that
// ran out and was not acknowledged; null when there is nothing.
function state(userId) {
  if (!(Number(userId) > 0)) return null;
  const { sanctions } = userEntry(userId);
  const found = activeBan(userId) || sanctions.find((item) => !item.acknowledged && !item.liftedAt && !pending(item));
  if (!found) return null;
  const appeal = appealOf(found.id);
  return {
    type: found.type, id: found.id, reason: found.reason, note: found.note, text: found.text || null, at: found.at, until: found.until,
    active: running(found), locked: Boolean(found.lock) && running(found),
    appeal: appeal ? { status: appeal.status, text: appeal.text, answer: appeal.answer || '', at: appeal.at } : null,
    canAppeal: !appeal && (running(found) || found.type === 'warn'),
    discord: DISCORD,
  };
}

// One line for places that can only show an error (older launchers, the game's join).
function banText(ban) {
  if (ban.lock) return `This account is locked${ban.until ? ` until ${ban.until.slice(0, 16).replace('T', ' ')} UTC` : ''}: the game's protection was changed or taken out. If that is a mistake, appeal at www.rbx2017.com or ${DISCORD.replace('https://', '')}.`;
  const until = ban.until ? `until ${ban.until.slice(0, 16).replace('T', ' ')} UTC` : 'for good';
  return `This account is banned ${until}: ${ban.reason}. Appeal at www.rbx2017.com or ${DISCORD.replace('https://', '')}.`;
}

function acknowledge(userId) {
  let changed = false;
  for (const sanction of userEntry(userId).sanctions) {
    if (sanction.acknowledged || running(sanction) || pending(sanction)) continue;
    sanction.acknowledged = true;
    changed = true;
  }
  if (changed) save();
  return state(userId);
}

function appeal(userId, sanctionId, text) {
  const sanction = userEntry(userId).sanctions.find((item) => item.id === String(sanctionId));
  if (!sanction || sanction.liftedAt || pending(sanction)) return { error: 'There is nothing to appeal.', status: 404 };
  if (appealOf(sanction.id)) return { error: 'You already appealed this.', status: 409 };
  const body = String(text || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim();
  if (body.length < 10) return { error: 'Say why this was a mistake.', status: 400 };
  if (body.length > MAX_APPEAL) return { error: `Appeals can be up to ${MAX_APPEAL} characters.`, status: 400 };
  const data = load();
  data.appeals.unshift({ id: newId(), at: now(), userId: Number(userId), sanctionId: sanction.id, text: body, status: 'open', answer: '', by: null, answeredAt: null });
  data.appeals.length = Math.min(data.appeals.length, MAX_APPEALS);
  save();
  return { moderation: state(userId) };
}

// --- admins (/manage) ----------------------------------------------------------------------

// { action: "warn"|"ban"|"unban"|"clear-strikes", days, reason, note, text: what it is for, flowers: true for a Flowers Ban }
function act(userId, body, by) {
  const account = accountOf(userId);
  if (!account) return { error: 'No such player.', status: 404 };
  const entry = userEntry(userId, true);
  if (body.action === 'warn' || body.action === 'ban') {
    const reason = oneLine(body.reason, 100);
    if (!reason) return { error: 'Pick a reason.', status: 400 };
    if (body.action === 'ban' && account.admin) return { error: 'Take away admin first.', status: 409 };
    const flowers = body.action === 'ban' && body.flowers === true;
    const days = flowers || body.days === null || body.days === undefined || body.days === '' ? null : Number(body.days);
    if (body.action === 'ban' && days !== null && !(days > 0 && days <= 3650)) return { error: 'How many days?', status: 400 };
    if (flowers && flowersOf(userId)) return { error: 'They have a Flowers Ban already.', status: 409 };
    const closed = Boolean(activeBan(userId)); // they can't be in a game: nothing to wait for
    const given = addSanction(entry, { type: body.action, days: days || 0, reason, note: body.note, text: body.text, by });
    if (flowers) plant(given, userId, { begun: closed });
  } else if (body.action === 'unban') {
    for (const sanction of entry.sanctions) if (running(sanction) || pending(sanction)) lift(sanction, by);
  } else if (body.action === 'clear-strikes') {
    Object.assign(entry, { strikes: [], level: -1, clearedAt: now() });
  } else return { error: 'Unknown action.', status: 400 };
  save();
  return user(userId);
}

function user(userId) {
  const entry = userEntry(userId);
  const data = load();
  const name = nameOf(userId);
  return {
    user: { userId: Number(userId), name, points: livePoints(entry), banned: Boolean(activeBan(userId)) },
    strikes: entry.strikes,
    sanctions: entry.sanctions.map(adminView),
    flags: data.flags.filter((flag) => flag.userId === Number(userId)).slice(0, 100).map((flag) => flagView(flag, () => name)),
    appeals: data.appeals.filter((item) => item.userId === Number(userId)).map((item) => appealView(item, () => name)),
  };
}

function gameName(placeId) {
  if (!placeId) return null;
  try {
    const place = require('./places').load().places[String(placeId)];
    return place ? place.name : `Place ${placeId}`;
  } catch (error) {
    return `Place ${placeId}`;
  }
}

// Names for a whole list at once: accounts.json is read once, not per row.
function namer() {
  const names = new Map(require('./accounts').list().map((account) => [account.userId, account.name]));
  return (userId) => names.get(Number(userId)) || (Number(userId) < 0 ? `Guest_${-Number(userId)}` : `User ${userId}`);
}

function flagView(flag, name = nameOf) {
  const { words, lines, ...rest } = flag;
  if (lines) rest.lines = lines.map((line) => Object.assign({ name: name(line.userId) }, line));
  return Object.assign(rest, { name: flag.userId > 0 ? name(flag.userId) : flag.name, gameName: gameName(flag.placeId) });
}

function appealView(item, name = nameOf) {
  const sanction = userEntry(item.userId).sanctions.find((entry) => entry.id === item.sanctionId) || null;
  return Object.assign({}, item, { name: name(item.userId), sanction: sanction ? adminView(sanction) : null });
}

function overview() {
  dropOldLines();
  const data = load();
  const sanctions = [];
  for (const [userId, entry] of Object.entries(data.users)) {
    for (const sanction of Array.isArray(entry.sanctions) ? entry.sanctions : []) {
      sanctions.push(Object.assign({ userId: Number(userId) }, adminView(sanction)));
    }
  }
  sanctions.sort((a, b) => b.at.localeCompare(a.at));
  const name = namer();
  // Everything that still needs an answer, then the newest of the rest.
  const openFirst = (list) => [...list.filter((item) => item.status === 'open'), ...list.filter((item) => item.status !== 'open').slice(0, 300)];
  return {
    flags: openFirst(data.flags).map((flag) => flagView(flag, name)),
    appeals: openFirst(data.appeals).map((item) => appealView(item, name)),
    sanctions: sanctions.slice(0, 300).map((sanction) => Object.assign({ name: name(sanction.userId) }, sanction)),
    counts: counts(),
    settings: data.settings,
    reasons: REASON_LIST,
    reasonOf: REASONS,
  };
}

function counts() {
  const data = load();
  return { flags: data.flags.filter((flag) => flag.status === 'open').length, appeals: data.appeals.filter((item) => item.status === 'open').length };
}

// Takes a flag's strike back, and lifts what it brought when that was automatic
// and the points no longer reach it. -> what it changed (putBack), or null.
function dropStrike(flag, by) {
  const entry = userEntry(flag.userId);
  const strikes = entry.strikes.filter((item) => item.flagId === flag.id);
  const locks = entry.sanctions.filter((item) => item.lock && item.flagId === flag.id && !item.liftedAt);
  if (!strikes.length && !locks.length) return null;
  const change = { strikes, level: entry.level, lifted: locks.map((item) => item.id) };
  for (const lock of locks) Object.assign(lock, { liftedAt: now(), liftedBy: by });
  entry.strikes = entry.strikes.filter((item) => item.flagId !== flag.id);
  const step = stepFor(livePoints(entry), load().settings.ladder);
  if (step >= entry.level) return change;
  entry.level = step;
  for (const sanction of entry.sanctions) {
    if (sanction.by === 'Automatic' && !sanction.flowers && !sanction.liftedAt && !sanction.acknowledged && Date.parse(sanction.at) >= Date.parse(flag.at) - 1000) {
      Object.assign(sanction, { liftedAt: now(), liftedBy: by });
      change.lifted.push(sanction.id);
    }
  }
  return change;
}

const DECIDED = ['status', 'by', 'decidedAt', 'outcome', 'reason', 'decision', 'lines'];

// Several flags at once. given: { outcome, reason, decision } from lib/inbox.js.
// -> { changes: for putBack } or { error }.
function decideFlags(ids, action, by, given = {}) {
  if (action !== 'uphold' && action !== 'dismiss') return { error: 'Unknown action.', status: 400 };
  const known = new Map(load().flags.map((flag) => [flag.id, flag]));
  const flags = [...new Set(ids.map(String))].map((id) => known.get(id));
  if (flags.includes(undefined)) return { error: 'That flag is gone.', status: 404 };
  const at = now();
  const changes = flags.map((flag) => {
    const change = { id: flag.id, userId: flag.userId, at, was: Object.fromEntries(DECIDED.filter((key) => key in flag).map((key) => [key, flag[key]])) };
    change.strike = action === 'dismiss' && flag.status !== 'dismissed' ? dropStrike(flag, by) : null;
    delete flag.lines;
    Object.assign(flag, {
      status: action === 'dismiss' ? 'dismissed' : 'upheld', by, decidedAt: at, outcome: given.outcome || action, reason: oneLine(given.reason, 100),
      decision: given.decision ? `${given.decision}:${flag.userId}` : null,
    });
    return change;
  });
  save();
  return { changes };
}

function decideFlag(id, action, by) {
  const result = decideFlags([id], action, by);
  return result.error ? result : { flag: flagView(load().flags.find((flag) => flag.id === String(id))), counts: counts() };
}

// Undoes decideFlags, and the warning or ban given with it. Leaves alone what
// happened since: a flag decided again, strikes that were cleared.
function putBack(changes, given = null) {
  const data = load();
  if (given && data.users[String(Number(given.userId))]) {
    const entry = userEntry(given.userId);
    for (const item of entry.sanctions) if (item.id === given.id) lift(item, 'Undo');
    entry.sanctions = entry.sanctions.filter((item) => item.id !== given.id);
    data.appeals = data.appeals.filter((item) => item.sanctionId !== given.id);
  }
  for (const { id, userId, at, was, strike } of changes.slice().reverse()) {
    const flag = data.flags.find((item) => item.id === id);
    if (flag && flag.decidedAt !== at) continue;
    if (flag) {
      for (const key of DECIDED) delete flag[key];
      Object.assign(flag, was);
    }
    if (!strike || !data.users[String(userId)]) continue;
    const entry = userEntry(userId);
    if (entry.clearedAt && entry.clearedAt >= at) continue;
    entry.strikes = [...entry.strikes, ...strike.strikes].sort((a, b) => b.at.localeCompare(a.at));
    entry.level = Math.max(entry.level, strike.level);
    for (const sanction of entry.sanctions) if (strike.lifted.includes(sanction.id)) Object.assign(sanction, { liftedAt: null, liftedBy: null });
  }
  save();
}

const flagsById = (ids) => { const wanted = new Set(ids.map(String)); return load().flags.filter((flag) => wanted.has(flag.id)); };

function decideAppeal(id, action, answer, by) {
  const item = load().appeals.find((entry) => entry.id === String(id));
  if (!item) return { error: 'That appeal is gone.', status: 404 };
  if (item.status !== 'open') return { error: 'That appeal was already answered.', status: 409 };
  if (action !== 'accept' && action !== 'deny') return { error: 'Unknown action.', status: 400 };
  Object.assign(item, { status: action === 'accept' ? 'accepted' : 'denied', answer: oneLine(answer, 500), by, answeredAt: now() });
  if (action === 'accept') {
    const sanction = userEntry(item.userId).sanctions.find((entry) => entry.id === item.sanctionId);
    if (sanction && !sanction.liftedAt) Object.assign(lift(sanction, by), { acknowledged: true });
  }
  save();
  // The notice shows the answer, but it is gone once lifted, or read before.
  const notice = state(item.userId);
  if (item.answer && !(notice && notice.id === item.sanctionId)) {
    require('./messages').sendFromServer(item.userId, `Your appeal was ${item.status}`, item.answer);
  }
  return { appeal: appealView(item), counts: counts() };
}

function setSettings(value) {
  const data = load();
  data.settings = cleanSettings(value, data.settings);
  save();
  return data.settings;
}

const settings = () => load().settings;

function test(text) {
  const result = filter(String(text || '').slice(0, 2000));
  return { text: result.text, hits: result.hits };
}

// --- games ----------------------------------------------------------------------------------

// Of the players in a game server (user IDs), those to take out, with why.
function kicks(userIds) {
  const out = [];
  for (const id of new Set(userIds.map(Number))) {
    const ban = activeBan(id);
    if (ban) out.push({ userId: id, reason: `Banned: ${ban.reason}` });
  }
  return out;
}

// The anti-cheat's findings worth an admin's look (lib/anticheat.js, and
// check "client" from lib/playguard.js): { userId, check, kind, detail, action }.
// A kick for something no game or program does by itself is a strike. One for
// moving oddly, or for a strange DLL in the game, is not: an admin decides that.
const UNSURE = ['speed', 'teleport', 'fly', 'noclip', 'dll', 'hidden', 'debugger'];
function cheating(event, placeId) {
  const id = Number(event.userId);
  if (!id) return null;
  const data = load();
  const words = `cheat:${event.kind}`;
  // Kicks count again after a quarter of an hour; mere reports are one a day.
  const again = event.action === 'kick' ? 15 * 60 * 1000 : 24 * 3600 * 1000;
  const recent = data.flags.find((flag) => flag.userId === id && flag.words === words && Date.now() - Date.parse(flag.at) < again);
  if (recent && !(event.action === 'kick' && recent.severity < 3)) {
    recent.count = (recent.count || 1) + 1;
    recent.lastAt = now();
    saveSoon();
    return recent;
  }
  return addFlag(id, {
    source: 'anti-cheat', placeId, text: oneLine(`${event.kind}: ${event.detail || ''}`, 300), category: 'cheating',
    severity: event.action === 'kick' ? 3 : 2, points: event.action === 'kick' && !UNSURE.includes(event.check === 'client' ? event.kind : event.check) ? 2 : 0, words,
  });
}

// The player program's protection was changed or taken out (lib/playguard.js): a
// flag, and the account is locked until an admin lifts it or dismisses the flag,
// or for some days. Admins are only flagged. -> the ban in force, or null.
function lockDown(userId, detail, days = 0) {
  const id = Number(userId);
  const flag = cheating({ userId: id, check: 'client', kind: 'tampered', action: 'report', detail }, null);
  const account = accountOf(id);
  if (!flag || !account || account.admin || load().settings.tampering !== 'lock' || activeBan(id)) return activeBan(id);
  Object.assign(addSanction(userEntry(id, true), { type: 'ban', days, reason: 'The game protection was changed or taken out', text: detail, by: 'Automatic' }), { lock: true, flagId: flag.id });
  save();
  return activeBan(id);
}

// --- Flowers Bans (lib/flowers.js) -------------------------------------------------------------

// Makes a ban that was just given one. options: { begun: the account is closed at
// once, evading: { userId, sanctionId, how }, marks, now: start without waiting }
function plant(sanction, userId, options = {}) {
  const flowers = require('./flowers');
  sanction.flowers = {
    until: new Date(Date.now() + FLOWERS_DAYS * DAY).toISOString(), now: options.now !== undefined ? options.now : flowers.inGame(userId), played: 0, startedAt: null,
    marks: options.marks || require('./marks').of(userId),
  };
  if (options.evading) sanction.flowers.evading = options.evading;
  if (options.begun) sanction.flowers.startedAt = new Date(Date.now() - FLOWERS_MS).toISOString();
  return sanction;
}

// Lifts one, and the ones other accounts got because of it.
function lift(sanction, by) {
  Object.assign(sanction, { liftedAt: now(), liftedBy: by });
  if (!sanction.flowers) return sanction;
  for (const entry of Object.values(load().users)) {
    for (const other of Array.isArray(entry.sanctions) ? entry.sanctions : []) {
      if (other.flowers && !other.liftedAt && other.flowers.evading && other.flowers.evading.sanctionId === sanction.id) lift(other, by);
    }
  }
  return sanction;
}

// An account's Flowers Ban (in that phase), or null.
function flowersOf(userId, wanted = null) {
  const entry = Number(userId) > 0 ? load().users[String(Number(userId))] : null;
  const list = entry && Array.isArray(entry.sanctions) ? entry.sanctions : [];
  return list.find((sanction) => sanction.flowers && (wanted ? phase(sanction) === wanted : phase(sanction) !== null)) || null;
}

// Those that have begun -> [{ userId, ban }]
function allFlowers() {
  const out = [];
  for (const [id, entry] of Object.entries(load().users)) {
    for (const ban of Array.isArray(entry.sanctions) ? entry.sanctions : []) if (['showing', 'over'].includes(phase(ban))) out.push({ userId: Number(id), ban });
  }
  return out;
}

function startFlowers(ban, marks) {
  ban.flowers.startedAt = now();
  ban.flowers.marks = [...new Set([...(ban.flowers.marks || []), ...marks])];
  save();
}

// The same player with another account -> its own Flowers Ban.
function evading(userId, from, text, marks, playing) {
  const entry = userEntry(userId, true);
  const first = userEntry(from.userId).sanctions.find((item) => item.id === from.sanctionId);
  const closed = Boolean(activeBan(userId));
  const ban = plant(addSanction(entry, { type: 'ban', days: 0, reason: 'Coming back after a ban', note: '', by: 'Automatic' }), userId, { evading: from, marks, now: playing, begun: closed });
  ban.flowers.evading.text = oneLine(text, 200);
  if (first && first.flowers) first.flowers.marks = [...new Set([...(first.flowers.marks || []), ...marks])];
  save();
  return ban;
}

// It may be the same player: for an admin to look at, once for every closed account.
function suspect(userId, from, text) {
  const words = `evading:${Number(from)}`;
  if (load().flags.some((flag) => flag.userId === Number(userId) && flag.words === words)) return;
  addFlag(Number(userId), { source: 'ban evasion', text: oneLine(text, 300), category: 'evading', severity: 2, points: 0, words });
}

// A deleted account (lib/accounts.js remove): its record goes, flags stay as text.
// A Flowers Ban stays, or deleting the account would let its player back in.
function forget(userId) {
  const data = load();
  const entry = data.users[String(Number(userId))];
  if (!entry) return;
  const closed = (Array.isArray(entry.sanctions) ? entry.sanctions : []).filter((sanction) => phase(sanction) !== null);
  if (closed.length) data.users[String(Number(userId))] = { sanctions: closed };
  else delete data.users[String(Number(userId))];
  data.appeals = data.appeals.filter((item) => item.userId !== Number(userId));
  save();
}

module.exports = {
  say, clean, filter, badName, activeBan, state, banText, acknowledge, appeal, act, user, overview, counts, decideFlag, decideFlags, putBack, flagsById, decideAppeal, keepLines, dropOldLines,
  settings, setSettings, test, kicks, cheating, lockDown, forget, REASON_LIST, DISCORD,
  joinBan, flowersOf, allFlowers, startFlowers, evading, suspect, keep: saveSoon,
};
