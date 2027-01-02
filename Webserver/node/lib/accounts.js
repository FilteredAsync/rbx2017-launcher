'use strict';

// Studio accounts: a username and password per person, kept on this server.
// The first login with a name creates the account ("claims" the name); after
// that the password is needed. User IDs are the same ones the game uses for
// that name (core.localUserId), so avatars and saves line up.
//
// data/accounts.json holds the accounts (passwords as scrypt hashes) and the
// login sessions (as SHA-256 hashes of their tokens, so the file never holds
// a usable session). Studio carries the session in a .ROBLOSECURITY cookie,
// the name the 2017 engine expects.
//
// Accounts can be renamed (rename below, for Robux): the old names stay in
// previousNames, so nobody else can take them and be mistaken for the player.
// 2-step verification and linked Discord and Roblox accounts are on the
// account too (lib/twostep.js, lib/links.js).
//
// Edit tokens are separate and need no storage: an HMAC over (user, place,
// expiry) with a secret in data/studio-secret.txt. The edit script puts one in
// the place's download and upload addresses, so saving keeps working when
// Studio's own cookies are not set and after the web server restarts.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const core = require('./core');
const twostep = require('./twostep');

const DATA = core.rootPath('Webserver', 'node', 'data');
const FILE = path.join(DATA, 'accounts.json');
const SECRET_FILE = path.join(DATA, 'studio-secret.txt');
const SESSION_DAYS = 30;
const NAME_RE = /^[A-Za-z0-9_]{3,20}$/;
const MIN_PASSWORD = 6;
const MAX_PASSWORD = 200;

// --- storage -------------------------------------------------------------------------

function empty() {
  return { accounts: {}, sessions: {} };
}

function load() {
  const data = core.readJsonFile(FILE);
  if (!data || typeof data !== 'object') return empty();
  if (!data.accounts || typeof data.accounts !== 'object') data.accounts = {};
  if (!data.sessions || typeof data.sessions !== 'object') data.sessions = {};
  Object.setPrototypeOf(data.accounts, null); // names are keys: "constructor" is only a name
  return data;
}

function save(data) {
  fs.mkdirSync(DATA, { recursive: true });
  if (!core.writeFileAtomic(FILE, `${JSON.stringify(data, null, 2)}\n`)) throw new Error('could not save accounts');
  known = null;
}

let secretCache = null;
function secret() {
  if (secretCache) return secretCache;
  try {
    const text = fs.readFileSync(SECRET_FILE, 'utf8').trim();
    if (/^[0-9a-f]{64}$/.test(text)) secretCache = Buffer.from(text, 'hex');
  } catch (error) { /* made below */ }
  if (!secretCache) {
    secretCache = crypto.randomBytes(32);
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(SECRET_FILE, `${secretCache.toString('hex')}\n`);
  }
  return secretCache;
}

function now() {
  return new Date().toISOString();
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), Buffer.from(salt, 'hex'), 64).toString('hex');
}

// "Importer" is who made the imported games (lib/places.js).
const badName = (name) => {
  if (/^importer$/i.test(String(name || '').trim())) return true;
  try { return require('./moderation').badName(name); } catch (error) { return false; }
};

const previousOf = (account) => (Array.isArray(account.previousNames) ? account.previousNames : []);

// The account that has the name, or had it before; null when it is free.
function holderOf(data, name) {
  const key = String(name || '').toLowerCase();
  return data.accounts[key] || Object.values(data.accounts).find((account) => previousOf(account).some((old) => String(old).toLowerCase() === key)) || null;
}

// Deleted accounts that had been renamed: { userId, name, previousNames }. The
// user ID comes from the first name, so without this whoever signed up with an
// old name would get the ID, its games and its Robux. Only the last name brings
// the ID back (deleting an account is how a forgotten password is reset).
const retiredOf = (data) => (Array.isArray(data.retired) ? data.retired : []);
const isRetired = (data, name) => retiredOf(data).some((entry) => String(entry.userId) === String(core.localUserId(name))
  || [entry.name, ...entry.previousNames].some((old) => String(old).toLowerCase() === String(name).toLowerCase()));

const byId = (data, userId) => Object.values(data.accounts).find((account) => String(account.userId) === String(userId)) || null;

function rightPassword(account, password) {
  const expected = Buffer.from(account.hash, 'hex');
  const actual = Buffer.from(hashPassword(password, account.salt), 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function publicAccount(account) {
  return account ? { name: account.name, userId: Number(account.userId), admin: Boolean(account.admin) } : null;
}

// --- login rate limit (per address) --------------------------------------------------

const failures = new Map();
const FAILURE_WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILURES = 10;

function tooManyFailures(address) {
  const entry = failures.get(address);
  if (!entry) return false;
  if (Date.now() - entry.first > FAILURE_WINDOW_MS) {
    failures.delete(address);
    return false;
  }
  return entry.count >= MAX_FAILURES;
}

// New accounts per address and day: enough for a family, too few for a farm.
const signups = new Map();
const MAX_SIGNUPS = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

function tooManySignups(address) {
  for (const [key, entry] of signups) if (Date.now() - entry.first > DAY_MS) signups.delete(key);
  return !isLoopback(address) && (signups.get(address) || { count: 0 }).count >= MAX_SIGNUPS;
}

function noteSignup(address) {
  const entry = signups.get(address);
  if (entry) entry.count++;
  else signups.set(address, { first: Date.now(), count: 1 });
}

function noteFailure(address) {
  const entry = failures.get(address);
  if (!entry || Date.now() - entry.first > FAILURE_WINDOW_MS) failures.set(address, { first: Date.now(), count: 1 });
  else entry.count++;
}

// --- accounts and sessions -------------------------------------------------------------

function newSession(data, account) {
  const token = crypto.randomBytes(32).toString('hex');
  data.sessions[hashToken(token)] = { name: account.name.toLowerCase(), createdAt: now(), lastSeenAt: now() };
  return token;
}

function pruneSessions(data) {
  const cutoff = Date.now() - SESSION_DAYS * 24 * 60 * 60 * 1000;
  for (const [key, session] of Object.entries(data.sessions)) {
    if (!data.accounts[session.name] || Date.parse(session.lastSeenAt) < cutoff) delete data.sessions[key];
  }
}

function isLoopback(address) {
  return /^(?:127\.|::1$|::ffff:127\.)/.test(String(address || ''));
}

// -> { account, token, created } or { error, status }
// The first account made on the server PC itself (a loopback address) is an
// admin: admins may edit every game. /manage changes who is one.
// mode: 'claim' (Studio's page: the first login with a name creates it),
// 'signin' (the account must exist) or 'signup' (the name must be free).
// An account with 2-step verification and no right code answers { status: 401,
// twoStep: true, challenge, methods, error }: verifyLogin or finishLogin below.
function login(name, password, address, mode = 'claim', code = '') {
  name = String(name || '').trim();
  password = String(password || '');
  if (tooManyFailures(address)) return { status: 429, error: 'Too many wrong passwords. Wait a few minutes and try again.' };
  if (!NAME_RE.test(name)) return { status: 400, error: 'Usernames are 3 to 20 letters, digits or underscores.' };
  if (password.length === 0) return { status: 400, error: 'Type your password.' };
  if (password.length > MAX_PASSWORD) return { status: 400, error: 'That password is too long.' };
  const data = load();
  const key = name.toLowerCase();
  let account = data.accounts[key];
  let created = false;
  const before = account ? null : holderOf(data, key);
  if (before && mode !== 'signup') return { status: 404, error: `That account is called ${before.name} now.` };
  if ((account || before) && mode === 'signup') return { status: 409, error: 'That name is taken. Pick another, or sign in if it is yours.' };
  if (!account && mode === 'signin') return { status: 404, error: 'No account has that name. Check the spelling, or create one.' };
  if (!account) {
    if (password.length < MIN_PASSWORD) {
      return { status: 400, error: `New account: pick a password of at least ${MIN_PASSWORD} characters.` };
    }
    if (badName(name)) return { status: 400, error: 'Pick another username.' };
    if (tooManySignups(address)) return { status: 429, error: 'Too many new accounts from here today. Try again tomorrow.' };
    const kept = retiredOf(data).find((entry) => entry.name.toLowerCase() === key) || null;
    if (!kept && isRetired(data, name)) return { status: 409, error: 'That name is taken. Pick another, or sign in if it is yours.' };
    const userId = kept ? String(kept.userId) : core.localUserId(name);
    if (Object.values(data.accounts).some((other) => String(other.userId) === userId)) {
      return { status: 409, error: 'That name clashes with an existing account. Pick another name.' };
    }
    const salt = crypto.randomBytes(16).toString('hex');
    account = {
      name, userId: Number(userId), salt, hash: hashPassword(password, salt),
      admin: isLoopback(address) && !Object.values(data.accounts).some((other) => other.admin),
      createdAt: now(), lastLoginAt: now(),
    };
    if (kept) {
      if (kept.previousNames.length) account.previousNames = kept.previousNames;
      data.retired = retiredOf(data).filter((entry) => entry !== kept);
    }
    data.accounts[key] = account;
    noteSignup(address);
    created = true;
  } else {
    const methods = twostep.methodsOf(account);
    let right = rightPassword(account, password);
    if (!right && methods.length) {
      // The code typed behind the password (Studio, phones, older launchers).
      const split = twostep.splitPassword(password).find(([first]) => rightPassword(account, first));
      if (split) [right, code] = [true, split[1]];
    }
    if (!right) {
      noteFailure(address);
      return { status: 403, error: 'Wrong password for that account.' };
    }
    if (methods.length) {
      const guesses = `code:${account.userId}`; // however many addresses the guesses come from
      if (tooManyFailures(guesses)) return { status: 429, error: 'Too many wrong codes. Wait a few minutes and try again.' };
      if (!twostep.useCode(account, code, null, secret())) {
        if (code) {
          noteFailure(address);
          noteFailure(guesses);
        }
        return {
          status: 401, twoStep: true, methods, challenge: twostep.startChallenge(account.userId),
          error: code ? 'That code is wrong or was used already.' : 'This account has 2-step verification. Type your password with the 6-digit code (or a backup code) right behind it.',
        };
      }
    }
    account.lastLoginAt = now();
  }
  pruneSessions(data);
  const token = newSession(data, account);
  save(data);
  return { account: publicAccount(account), token, created };
}

// The second step of a sign-in: a code for the challenge -> { account, token } or { status, error }.
function verifyLogin(challenge, method, code, address) {
  const entry = twostep.challenge(challenge);
  if (!entry) return { status: 410, error: 'That took too long. Sign in again.' };
  const guesses = `code:${entry.userId}`;
  if (tooManyFailures(address) || tooManyFailures(guesses)) return { status: 429, error: 'Too many wrong codes. Wait a few minutes and try again.' };
  const data = load();
  const account = byId(data, entry.userId);
  if (!account || !twostep.useCode(account, code, method === 'backup' ? 'backup' : 'totp', secret())) {
    noteFailure(address);
    noteFailure(guesses);
    const left = twostep.wrong(challenge);
    return left ? { status: 403, error: 'That code is wrong or was used already.' } : { status: 410, error: 'Too many wrong codes. Sign in again.' };
  }
  save(data);
  return finishLogin(challenge);
}

// Signs in the account of a challenge whose second step is done.
function finishLogin(challenge) {
  const entry = twostep.challenge(challenge);
  const data = load();
  const account = entry ? byId(data, entry.userId) : null;
  if (!account) return { status: 410, error: 'That took too long. Sign in again.' };
  twostep.finish(challenge);
  account.lastLoginAt = now();
  pruneSessions(data);
  const token = newSession(data, account);
  save(data);
  return { account: publicAccount(account), token };
}

// The account behind a session token, or null. Marks the session as used
// (at most once an hour, to keep writes down).
function fromToken(token) {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const data = load();
  const session = data.sessions[hashToken(token)];
  if (!session) return null;
  const account = data.accounts[session.name];
  if (!account) return null;
  const last = Date.parse(session.lastSeenAt);
  if (Date.now() - last > SESSION_DAYS * 24 * 60 * 60 * 1000) return null;
  if (Date.now() - last > 60 * 60 * 1000) {
    session.lastSeenAt = now();
    try { save(data); } catch (error) { /* read-only */ }
  }
  return publicAccount(account);
}

// A launcher sends its session as "Authorization: Bearer <token>".
function bearerToken(header) {
  const match = /^Bearer\s+([0-9a-f]{64})$/i.exec(String(header || '').trim());
  return match ? match[1].toLowerCase() : null;
}

function cookieToken(cookieHeader) {
  const match = /(?:^|;\s*)\.ROBLOSECURITY=([0-9a-f]{64})(?:;|$)/i.exec(String(cookieHeader || ''));
  return match ? match[1].toLowerCase() : null;
}

function fromRequest(req) {
  return fromToken(bearerToken(req.headers.authorization) || cookieToken(req.headers.cookie));
}

function logout(token) {
  if (!token) return;
  const data = load();
  if (data.sessions[hashToken(token)]) {
    delete data.sessions[hashToken(token)];
    save(data);
  }
}

// Lists of friends ask for hundreds of names: one reading of the file serves
// them all until it changes.
let known = null; // { stamp, people: Map(user ID -> account) }

function byUserId(userId) {
  let stamp = '';
  try {
    const file = fs.statSync(FILE);
    stamp = `${file.mtimeMs} ${file.size} ${file.ino}`;
  } catch (error) { /* no accounts yet */ }
  if (!known || known.stamp !== stamp) {
    const people = new Map();
    for (const account of Object.values(load().accounts)) if (!people.has(String(account.userId))) people.set(String(account.userId), publicAccount(account));
    known = { stamp, people };
  }
  const found = known.people.get(String(userId));
  return found ? Object.assign({}, found) : null;
}

function byName(name) {
  const data = load();
  return publicAccount(holderOf(data, name));
}

// For /manage.
function list() {
  const data = load();
  return Object.values(data.accounts)
    .map((account) => ({
      name: account.name, userId: Number(account.userId), admin: Boolean(account.admin),
      createdAt: account.createdAt, lastLoginAt: account.lastLoginAt || null,
      twoStep: twostep.methodsOf(account).length > 0, previousNames: previousOf(account),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// --- profiles (the launcher's People tab) --------------------------------------------------

const MAX_BIO = 200;

function cleanBio(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '')
    .split('\n').slice(0, 4).join('\n')
    .trim()
    .slice(0, MAX_BIO);
}

// What anyone may see of an account -> { name, userId, admin, bio, joinedAt } or null.
function profile(userId) {
  const data = load();
  const account = Object.values(data.accounts).find((entry) => String(entry.userId) === String(userId));
  if (!account) return null;
  return Object.assign(publicAccount(account), { bio: account.bio || '', joinedAt: account.createdAt || null, previousNames: previousOf(account), games: Array.isArray(account.games) ? account.games.map(String) : [] });
}

function setBio(userId, text) {
  const data = load();
  const account = Object.values(data.accounts).find((entry) => String(entry.userId) === String(userId));
  if (!account) return null;
  const bio = cleanBio(text);
  account.bio = bio === (account.bio || '') ? bio : require('./moderation').say(userId, bio, { source: 'profile' });
  save(data);
  return profile(userId);
}

// The games someone shows on their profile (place IDs, checked by lib/creatorapi.js).
const MAX_PROFILE_GAMES = 10;
function setGames(userId, placeIds) {
  const data = load();
  const account = byId(data, userId);
  if (!account) return null;
  account.games = [...new Set(placeIds.map(String))].slice(0, MAX_PROFILE_GAMES);
  save(data);
  return profile(userId);
}

// Accounts whose name contains the text (names starting with it first) -> [publicAccount].
function search(text, limit = 40) {
  const needle = String(text || '').trim().toLowerCase();
  const data = load();
  return Object.values(data.accounts)
    .filter((account) => !needle || account.name.toLowerCase().includes(needle))
    .sort((a, b) => {
      const pa = needle && a.name.toLowerCase().startsWith(needle) ? 0 : 1;
      const pb = needle && b.name.toLowerCase().startsWith(needle) ? 0 : 1;
      return pa - pb || a.name.localeCompare(b.name);
    })
    .slice(0, limit)
    .map(publicAccount);
}

function setAdmin(name, admin) {
  const data = load();
  const account = data.accounts[String(name || '').toLowerCase()];
  if (!account) return null;
  account.admin = Boolean(admin);
  save(data);
  return publicAccount(account);
}

// Deletes the account and logs it out everywhere; its name can be claimed again
// (that is how a forgotten password is reset).
function remove(name) {
  const data = load();
  const key = String(name || '').toLowerCase();
  if (!data.accounts[key]) return false;
  // Its friendships go with it (required here: friends.js needs no accounts).
  try { require('./friends').forget(data.accounts[key].userId); } catch (error) { /* no friends file */ }
  try { require('./privateservers').forget(data.accounts[key].userId); } catch (error) { /* no private servers file */ }
  try { require('./follows').forget(data.accounts[key].userId); } catch (error) { /* no follows file */ }
  try { require('./blocks').forget(data.accounts[key].userId); } catch (error) { /* no blocks file */ }
  try { require('./chat').forget(data.accounts[key].userId); } catch (error) { /* no chat file */ }
  try { require('./messages').forget(data.accounts[key].userId); } catch (error) { /* no messages file */ }
  try { require('./groups').forget(data.accounts[key].userId); } catch (error) { /* no groups file */ }
  try { require('./trades').forget(data.accounts[key].userId); } catch (error) { /* no trades file */ }
  try { require('./limiteds').forget(data.accounts[key].userId); } catch (error) { /* no limiteds file */ }
  try { require('./membership').forget(data.accounts[key].userId); } catch (error) { /* no membership file */ }
  try { require('./gamesettings').forget(data.accounts[key].userId); } catch (error) { /* no game settings file */ }
  try { require('./forums').forget(data.accounts[key].userId); } catch (error) { /* no forums file */ }
  try { require('./moderation').forget(data.accounts[key].userId); } catch (error) { /* no moderation file */ }
  try { require('./marks').forget(data.accounts[key].userId); } catch (error) { /* no marks file */ }
  try { require('./userassets').forget(data.accounts[key].userId); } catch (error) { /* made nothing */ }
  try { require('./library').forget(data.accounts[key].userId); } catch (error) { /* took nothing */ }
  try { require('./accountsettings').forget(data.accounts[key].userId); } catch (error) { /* no settings file */ }
  try { require('./sitebadges').forget(data.accounts[key].userId); } catch (error) { /* no badges file */ }
  const gone = data.accounts[key];
  if (previousOf(gone).length) data.retired = [...retiredOf(data), { userId: Number(gone.userId), name: gone.name, previousNames: previousOf(gone) }];
  delete data.accounts[key];
  for (const [hash, session] of Object.entries(data.sessions)) {
    if (session.name === key) delete data.sessions[hash];
  }
  save(data);
  return true;
}

// --- edit tokens ---------------------------------------------------------------------------

function base64url(buffer) {
  return Buffer.from(buffer).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function editToken(userId, placeId, days = 7) {
  const expires = Math.floor(Date.now() / 1000) + days * 24 * 60 * 60;
  const payload = `${Number(userId)}.${Number(placeId)}.${expires}`;
  const mac = base64url(crypto.createHmac('sha256', secret()).update(payload).digest()).slice(0, 32);
  return `${payload}.${mac}`;
}

// Short HMAC over any text with the server secret (join tickets).
function mac(text) {
  return base64url(crypto.createHmac('sha256', secret()).update(String(text)).digest()).slice(0, 32);
}

function checkMac(text, value) {
  const expected = Buffer.from(mac(text));
  const actual = Buffer.from(String(value || ''));
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

// -> { userId, placeId } or null
function checkEditToken(token) {
  const match = /^(\d{1,12})\.(\d{1,15})\.(\d{1,12})\.([A-Za-z0-9_-]{32})$/.exec(String(token || ''));
  if (!match) return null;
  const payload = `${match[1]}.${match[2]}.${match[3]}`;
  const expected = base64url(crypto.createHmac('sha256', secret()).update(payload).digest()).slice(0, 32);
  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(match[4]))) return null;
  if (Number(match[3]) < Date.now() / 1000) return null;
  return { userId: Number(match[1]), placeId: Number(match[2]) };
}

// A new password for the account signed in with token -> { ok } or { error, status }.
// The current password must be right; the account's other sessions end
// (signed-in launchers, the website and phones sign in again), this one stays.
function changePassword(token, current, next, address) {
  current = String(current || '');
  next = String(next || '');
  if (tooManyFailures(address)) return { status: 429, error: 'Too many wrong passwords. Wait a few minutes and try again.' };
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return { status: 401, error: 'Sign in first.' };
  const data = load();
  const session = data.sessions[hashToken(token)];
  const account = session ? data.accounts[session.name] : null;
  if (!account) return { status: 401, error: 'Sign in first.' };
  if (!rightPassword(account, current)) {
    noteFailure(address);
    return { status: 403, error: 'Your current password is wrong.' };
  }
  if (next.length < MIN_PASSWORD) return { status: 400, error: `Pick a new password of at least ${MIN_PASSWORD} characters.` };
  if (next.length > MAX_PASSWORD) return { status: 400, error: 'That password is too long.' };
  if (next === current) return { status: 400, error: 'That is your current password.' };
  account.salt = crypto.randomBytes(16).toString('hex');
  account.hash = hashPassword(next, account.salt);
  account.passwordChangedAt = now();
  const keep = hashToken(token);
  for (const [key, other] of Object.entries(data.sessions)) {
    if (other.name === session.name && key !== keep) delete data.sessions[key];
  }
  save(data);
  return { ok: true };
}

// --- names, 2-step verification and linked accounts -------------------------------------------

// Checks the password of someone signed in before a change that needs it -> null or { status, error }.
function passwordProblem(userId, password, address) {
  if (tooManyFailures(address)) return { status: 429, error: 'Too many wrong passwords. Wait a few minutes and try again.' };
  const account = byId(load(), userId);
  if (!account) return { status: 401, error: 'Sign in first.' };
  if (rightPassword(account, String(password || ''))) return null;
  noteFailure(address);
  return { status: 403, error: password ? 'Wrong password.' : 'Type your password.' };
}

// With 2-step verification on, changing it needs a code too: the password alone
// must not be enough to swap the authenticator. -> null or { status, error, needCode }.
function codeProblem(userId, code) {
  const data = load();
  const account = byId(data, userId);
  if (!account || !twostep.methodsOf(account).length) return null;
  const guesses = `code:${account.userId}`;
  if (tooManyFailures(guesses)) return { status: 429, error: 'Too many wrong codes. Wait a few minutes and try again.' };
  if (!twostep.useCode(account, code, null, secret())) {
    if (code) noteFailure(guesses);
    return { status: 403, needCode: true, error: code ? 'That code is wrong or was used already.' : account.twoStep.totp ? 'Type a code from your authenticator app or a backup code too.' : 'Type a backup code too.' };
  }
  save(data);
  return null;
}

// Whether a linked account counts as a second step.
function stepOn(userId, provider) {
  const account = byId(load(), userId);
  return Boolean(account) && twostep.methodsOf(account).includes(provider);
}

// Why the account can't take that name, or null.
function nameProblem(userId, name) {
  name = String(name || '').trim();
  if (!NAME_RE.test(name)) return { status: 400, error: 'Usernames are 3 to 20 letters, digits or underscores.' };
  const data = load();
  const account = byId(data, userId);
  if (!account) return { status: 401, error: 'Sign in first.' };
  if (account.name === name) return { status: 400, error: 'That is your username already.' };
  const holder = holderOf(data, name);
  if ((holder && holder !== account) || isRetired(data, name)) return { status: 409, error: 'That name is taken.' };
  // User IDs come from the name an account was made with: that name stays its own.
  const userIdOf = core.localUserId(name);
  if (Object.values(data.accounts).some((other) => other !== account && String(other.userId) === String(userIdOf))) return { status: 409, error: 'That name is taken.' };
  if (badName(name)) return { status: 400, error: 'Pick another username.' };
  return null;
}

// -> { account } or { status, error }. The user ID, password and sessions stay.
function rename(userId, name) {
  name = String(name || '').trim();
  const problem = nameProblem(userId, name);
  if (problem) return problem;
  const data = load();
  const account = byId(data, userId);
  const from = account.name.toLowerCase();
  const to = name.toLowerCase();
  if (from !== to) {
    const names = previousOf(account).filter((old) => String(old).toLowerCase() !== to && String(old).toLowerCase() !== from);
    account.previousNames = [account.name, ...names];
    delete data.accounts[from];
    data.accounts[to] = account;
    for (const session of Object.values(data.sessions)) if (session.name === from) session.name = to;
  }
  account.name = name;
  save(data);
  return { account: publicAccount(account) };
}

// What the account's security settings show.
function security(userId) {
  const account = byId(load(), userId);
  if (!account) return null;
  const two = account.twoStep || {};
  const links = account.links || {};
  return {
    twoStep: {
      enabled: twostep.methodsOf(account).length > 0, totp: Boolean(two.totp), discord: Boolean(two.discord && links.discord),
      roblox: Boolean(two.roblox && links.roblox), backupLeft: Array.isArray(two.backup) ? two.backup.length : 0,
    },
    links: {
      discord: links.discord ? { username: links.discord.username } : null,
      roblox: links.roblox ? { username: links.roblox.username, userId: Number(links.roblox.id) } : null,
    },
    previousNames: previousOf(account),
  };
}

// Secrets shown on the settings page and not confirmed with a code yet.
const pendingTotp = new Map(); // userId -> { secret, expires }

function startTotp(userId) {
  const account = byId(load(), userId);
  if (!account) return null;
  const made = twostep.newSecret();
  pendingTotp.set(Number(userId), { secret: made, expires: Date.now() + 15 * 60 * 1000 });
  return { secret: made, uri: twostep.uri(account.name, made) };
}

// Backup codes for an account that turned on its first second step, else undefined.
function firstBackupCodes(two) {
  if (Array.isArray(two.backup) && two.backup.length) return undefined;
  const { codes, hashes } = twostep.newBackupCodes();
  two.backup = hashes;
  return codes;
}

function enableTotp(userId, code) {
  const pending = pendingTotp.get(Number(userId));
  if (!pending || pending.expires < Date.now()) return { status: 410, error: 'That took too long. Start again.' };
  const step = twostep.stepOf(pending.secret, code);
  if (step === null) return { status: 400, error: 'That code is wrong. Check that your phone\'s clock is right.' };
  const data = load();
  const account = byId(data, userId);
  if (!account) return { status: 401, error: 'Sign in first.' };
  account.twoStep = Object.assign({ discord: false, roblox: false, backup: [] }, account.twoStep);
  account.twoStep.totp = { secret: twostep.seal(pending.secret, secret()), step, at: now() };
  const backupCodes = firstBackupCodes(account.twoStep);
  save(data);
  pendingTotp.delete(Number(userId));
  return { ok: true, backupCodes: backupCodes || [] };
}

// Turns off the authenticator app; needs a code from it (or a backup code).
function disableTotp(userId, code) {
  const guesses = `code:${userId}`;
  if (tooManyFailures(guesses)) return { status: 429, error: 'Too many wrong codes. Wait a few minutes and try again.' };
  const data = load();
  const account = byId(data, userId);
  if (!account || !account.twoStep || !account.twoStep.totp) return { status: 400, error: 'It is off already.' };
  if (!twostep.useCode(account, code, null, secret())) {
    noteFailure(guesses);
    return { status: 403, error: 'That code is wrong or was used already.' };
  }
  account.twoStep.totp = null;
  if (!twostep.methodsOf(account).length) delete account.twoStep;
  save(data);
  return { ok: true };
}

function newBackupCodes(userId) {
  const data = load();
  const account = byId(data, userId);
  if (!account || !twostep.methodsOf(account).length) return { status: 400, error: 'Turn on 2-step verification first.' };
  const { codes, hashes } = twostep.newBackupCodes();
  account.twoStep.backup = hashes;
  save(data);
  return { backupCodes: codes };
}

// A linked Discord or Roblox account as a second step, on or off.
function setProviderStep(userId, provider, on) {
  const data = load();
  const account = byId(data, userId);
  if (!account) return { status: 401, error: 'Sign in first.' };
  if (on && !(account.links && account.links[provider])) return { status: 400, error: 'Link the account first.' };
  account.twoStep = Object.assign({ totp: null, discord: false, roblox: false, backup: [] }, account.twoStep);
  account.twoStep[provider] = Boolean(on);
  const backupCodes = on ? firstBackupCodes(account.twoStep) : undefined;
  if (!twostep.methodsOf(account).length) delete account.twoStep;
  save(data);
  return { backupCodes };
}

// link: { id, username } from Discord or Roblox, or null to unlink. One of
// theirs goes with one account here.
function setLink(userId, provider, link) {
  const data = load();
  const account = byId(data, userId);
  if (!account) return { status: 401, error: 'Sign in first.' };
  if (link) {
    const other = Object.values(data.accounts).find((entry) => entry !== account && entry.links && entry.links[provider] && String(entry.links[provider].id) === String(link.id));
    if (other) return { status: 409, error: 'That account is linked to another player here.' };
  }
  account.links = Object.assign({}, account.links);
  if (link) account.links[provider] = { id: String(link.id), username: String(link.username || '').slice(0, 60), at: now() };
  else delete account.links[provider];
  if (account.twoStep && !link) {
    account.twoStep[provider] = false;
    if (!twostep.methodsOf(account).length) delete account.twoStep;
  }
  save(data);
  return { ok: true };
}

// The linked account's ID there, or null.
function linkOf(userId, provider) {
  const account = byId(load(), userId);
  return account && account.links && account.links[provider] ? String(account.links[provider].id) : null;
}

// For someone locked out (/manage): 2-step verification off, links kept.
function resetTwoStep(name) {
  const data = load();
  const account = data.accounts[String(name || '').toLowerCase()];
  if (!account) return false;
  delete account.twoStep;
  save(data);
  return true;
}

module.exports = {
  codeProblem, stepOn, verifyLogin, finishLogin, passwordProblem, nameProblem, rename, security, startTotp, enableTotp, disableTotp, newBackupCodes,
  setProviderStep, setLink, linkOf, resetTwoStep, setGames, MAX_PROFILE_GAMES,
  changePassword,
  login, logout, fromToken, fromRequest, cookieToken, bearerToken, byUserId, byName, list, setAdmin, remove,
  profile, setBio, search, MAX_BIO,
  editToken, checkEditToken, mac, checkMac, NAME_RE, MIN_PASSWORD,
};
