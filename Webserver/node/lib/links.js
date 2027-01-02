'use strict';

// Linking a player's real Discord or Roblox account, and approving sign-ins
// with it (2-step verification, lib/twostep.js).
//
// With OAuth (sign in on discord.com or roblox.com, which send the player
// back to /api/link/<provider>/callback): needs an application made on their
// developer pages. Its client ID and secret go in config/oauth.json, set on
// /manage:
//   { "base": "https://rbx2017.com", "discord": { "clientId", "clientSecret" }, "roblox": { ... } }
// Redirect addresses to give them: <base>/api/link/discord/callback and
// <base>/api/link/roblox/callback.
//
// Roblox also links without an application: the player puts a few words in
// their Roblox profile's About, and this server reads the public profile.
//
// Only the account's ID and name there are kept; their tokens are used once
// and dropped.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const core = require('./core');
const accounts = require('./accounts');
const twostep = require('./twostep');

const FILE = core.rootPath('config', 'oauth.json');
const DEFAULT_BASE = 'https://rbx2017.com';
const STATE_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 10000;
const NAMES = { discord: 'Discord', roblox: 'Roblox' };
const OAUTH = {
  discord: {
    authorize: 'https://discord.com/oauth2/authorize', token: 'https://discord.com/api/oauth2/token', scope: 'identify',
    user: 'https://discord.com/api/users/@me', read: (me) => ({ id: me.id, username: me.global_name || me.username }),
  },
  roblox: {
    authorize: 'https://apis.roblox.com/oauth/v1/authorize', token: 'https://apis.roblox.com/oauth/v1/token', scope: 'openid profile',
    user: 'https://apis.roblox.com/oauth/v1/userinfo', read: (me) => ({ id: me.sub, username: me.preferred_username || me.name }),
  },
};
// Plain words: Roblox's own text filter blanks codes with digits.
const WORDS = ('apple river stone cloud maple tiger piano lemon ocean candle garden silver rocket violet window bridge planet '
  + 'coffee winter summer forest button guitar pepper mirror castle dragon island marble orange pencil rabbit saddle turtle '
  + 'velvet walnut yellow zebra basket copper falcon ginger hammer jungle kitten ladder meadow nickel').split(' ');

const states = new Map(); // state -> { provider, userId, challenge | null, expires, link, confirm }
const phrases = new Map(); // userId -> { robloxId, username, phrase, expires }

function config() {
  const data = core.readJsonFile(FILE) || {};
  const app = (provider) => {
    const given = data[provider] && typeof data[provider] === 'object' ? data[provider] : {};
    return /^\d{5,25}$/.test(String(given.clientId || '')) && given.clientSecret
      ? { clientId: String(given.clientId), clientSecret: String(given.clientSecret) } : null;
  };
  const base = /^https?:\/\/[^\s/]+$/.test(String(data.base || '')) ? String(data.base) : DEFAULT_BASE;
  return { base, discord: app('discord'), roblox: app('roblox') };
}

const providers = () => {
  const { discord, roblox } = config();
  return { discord: Boolean(discord), roblox: Boolean(roblox) };
};

const callbackUrl = (provider) => `${config().base}/api/link/${provider}/callback`;

// For /manage: never the secrets themselves.
function settings() {
  const now = config();
  const view = (provider) => ({ clientId: now[provider] ? now[provider].clientId : '', set: Boolean(now[provider]), callback: callbackUrl(provider) });
  return { base: now.base, discord: view('discord'), roblox: view('roblox') };
}

// { discord: { clientId, clientSecret }, roblox: {...} }: an empty client ID
// turns one off; a missing secret keeps the one there is.
function setSettings(body) {
  const data = core.readJsonFile(FILE) || {};
  for (const provider of Object.keys(OAUTH)) {
    const given = body[provider];
    if (!given || typeof given !== 'object') continue;
    const clientId = String(given.clientId || '').trim();
    if (!clientId) { delete data[provider]; continue; }
    if (!/^\d{5,25}$/.test(clientId)) return { error: `That is not a ${NAMES[provider]} client ID: it is a long number.` };
    const old = data[provider] || {};
    const clientSecret = String(given.clientSecret || '').trim() || (old.clientId === clientId ? old.clientSecret : '');
    if (!clientSecret) return { error: `Paste the ${NAMES[provider]} client secret too.` };
    data[provider] = { clientId, clientSecret };
  }
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  if (!core.writeFileAtomic(FILE, `${JSON.stringify(data, null, 2)}\n`)) return { error: 'Could not save that.' };
  return { settings: settings() };
}

// --- OAuth ------------------------------------------------------------------------------------

// A few tries per account: each one can mean a request to Discord or Roblox.
const tries = new Map(); // userId -> { first, count }
const TRIES_MS = 10 * 60 * 1000;
const MAX_TRIES = 12;
function tooMany(userId) {
  for (const [key, entry] of tries) if (Date.now() - entry.first > TRIES_MS) tries.delete(key);
  const entry = tries.get(Number(userId)) || { first: Date.now(), count: 0 };
  entry.count++;
  tries.set(Number(userId), entry);
  return entry.count > MAX_TRIES ? { status: 429, error: 'Too many tries. Wait a few minutes.' } : null;
}

function start(provider, fields) {
  const app = config()[provider];
  if (!app) return { status: 503, error: `${NAMES[provider] || 'That'} sign-in is not set up on this server.` };
  const busy = tooMany(fields.userId);
  if (busy) return busy;
  // One open page per account and purpose.
  for (const [key, entry] of states) {
    if (entry.expires < Date.now() || (entry.userId === fields.userId && entry.challenge === fields.challenge)) states.delete(key);
  }
  const state = crypto.randomBytes(24).toString('hex');
  states.set(state, Object.assign({ provider, expires: Date.now() + STATE_MS, link: null }, fields));
  const query = new URLSearchParams({
    client_id: app.clientId, redirect_uri: callbackUrl(provider), response_type: 'code', scope: OAUTH[provider].scope, state,
  });
  return { url: `${OAUTH[provider].authorize}?${query}` };
}

const startLink = (provider, userId) => start(provider, { userId: Number(userId), challenge: null });

// For a sign-in waiting for its second step.
function startApproval(provider, challenge) {
  const entry = twostep.challenge(challenge);
  if (!entry) return { status: 410, error: 'That took too long. Sign in again.' };
  if (!accounts.stepOn(entry.userId, provider)) return { status: 400, error: `This account does not use ${NAMES[provider]} to sign in.` };
  return start(provider, { userId: entry.userId, challenge: String(challenge) });
}

async function whoIs(provider, code) {
  const app = config()[provider];
  const answer = await fetch(OAUTH[provider].token, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      client_id: app.clientId, client_secret: app.clientSecret, grant_type: 'authorization_code', code, redirect_uri: callbackUrl(provider),
    }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const token = await answer.json();
  if (!answer.ok || !token.access_token) throw new Error(`${provider} gave no token (HTTP ${answer.status})`);
  const user = await fetch(OAUTH[provider].user, { headers: { Authorization: `Bearer ${token.access_token}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!user.ok) throw new Error(`${provider} did not say who it is (HTTP ${user.status})`);
  const found = OAUTH[provider].read(await user.json());
  if (!/^\d{1,25}$/.test(String(found.id || ''))) throw new Error(`${provider} gave no user ID`);
  return found;
}

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(title, text, form = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title><style>
:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 "Source Sans Pro",system-ui,sans-serif;background:light-dark(#e3e3e3,#1b1d1f);color:light-dark(#191919,#f2f4f5)}
main{box-sizing:border-box;width:min(420px,calc(100vw - 32px));padding:28px;background:light-dark(#fff,#2b2d30);box-shadow:0 1px 4px #0003}
h1{margin:0 0 8px;font-size:22px;font-weight:600}p{margin:0}form{display:flex;gap:10px;margin-top:22px}
button{flex:1;padding:10px;border:1px solid light-dark(#b8b8b8,#5a5d61);border-radius:3px;background:none;color:inherit;font:inherit;cursor:pointer}
button.yes{border-color:#02b757;background:#02b757;color:#fff}</style></head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p>${form}</main></body></html>`;
}

// The question the page ends with. Its answer needs "confirm", which only this
// page has: the state is in the address, so whoever started this knows it.
function ask(provider, state, entry, title, text, yes) {
  entry.confirm = crypto.randomBytes(24).toString('hex');
  return {
    status: 200,
    html: page(title, text, `<form method="post" action="/api/link/${provider}/callback"><input type="hidden" name="state" value="${state}"><input type="hidden" name="confirm" value="${entry.confirm}">`
      + `<button name="answer" value="no">No</button><button class="yes" name="answer" value="yes">${escapeHtml(yes)}</button></form>`),
  };
}

// GET, then POST with the answer: /api/link/<provider>/callback -> { status, html }
async function callback(provider, method, fields) {
  const state = String(fields.state || '');
  const entry = /^[0-9a-f]{48}$/.test(state) ? states.get(state) : null;
  if (!entry || entry.provider !== provider || entry.expires < Date.now()) {
    return { status: 410, html: page('This page ran out', 'Go back to Radon and try again.') };
  }
  const label = NAMES[provider];
  if (method === 'POST') {
    if (!entry.link || !entry.confirm || String(fields.confirm || '') !== entry.confirm) return { status: 403, html: page('That did not work', 'Go back to Radon and try again.') };
    states.delete(state);
    if (!entry.challenge) {
      if (fields.answer !== 'yes') return { status: 200, html: page('Nothing was linked', 'You can close this page.') };
      const result = accounts.setLink(entry.userId, provider, entry.link);
      require('./flowers').linked(entry.userId, provider, entry.link.id);
      if (result.error) return { status: result.status || 400, html: page('Not linked', result.error) };
      return { status: 200, html: page(`${label} linked`, `${entry.link.username} is linked. You can close this page and go back to Radon.`) };
    }
    const challenge = twostep.challenge(entry.challenge);
    if (!challenge) return { status: 410, html: page('This page ran out', 'Sign in again.') };
    if (fields.answer !== 'yes') {
      twostep.finish(entry.challenge);
      return { status: 200, html: page('Sign-in stopped', 'If it was not you, change your Radon password: someone knows it.') };
    }
    challenge.approved = true;
    return { status: 200, html: page('You are signed in', 'You can close this page and go back to Radon.') };
  }
  if (fields.error || !fields.code) {
    states.delete(state);
    return { status: 200, html: page('Nothing was linked', `${label} did not say yes. You can close this page.`) };
  }
  let found;
  try {
    found = await whoIs(provider, String(fields.code));
  } catch (error) {
    states.delete(state);
    return { status: 502, html: page(`${label} did not answer`, 'Try again in a minute.') };
  }
  const account = accounts.byUserId(entry.userId);
  const player = account ? account.name : 'this player';
  if (!entry.challenge) {
    entry.link = found;
    return ask(provider, state, entry, `Link ${label} to ${player}?`, `${found.username} on ${label} will belong to ${player} on Radon.`, 'Link');
  }
  // A sign-in: the right account, and a yes, so a link someone was tricked
  // into opening lets nobody in by itself.
  if (accounts.linkOf(entry.userId, provider) !== String(found.id)) {
    states.delete(state);
    return { status: 403, html: page(`Wrong ${label} account`, `${found.username} is not the account linked to this player.`) };
  }
  entry.link = found;
  return ask(provider, state, entry, `Sign in as ${player}?`, 'Someone typed your Radon password and is waiting to get in. Only say yes if it is you, now.', "Yes, it's me");
}

// The waiting sign-in -> { waiting } | { token, account } | { status, error }
function poll(challenge) {
  const entry = twostep.challenge(challenge);
  if (!entry) return { status: 410, error: 'That sign-in ran out or was stopped. Sign in again.' };
  return entry.approved ? accounts.finishLogin(challenge) : { waiting: true };
}

// --- Roblox by a phrase in the profile ----------------------------------------------------------

async function robloxJson(url, options = {}) {
  const answer = await fetch(url, Object.assign({ signal: AbortSignal.timeout(TIMEOUT_MS) }, options));
  if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
  return answer.json();
}

async function startPhrase(userId, username) {
  const name = String(username || '').trim();
  if (!/^[A-Za-z0-9_]{3,20}$/.test(name)) return { status: 400, error: 'Type your Roblox username.' };
  const busy = tooMany(userId);
  if (busy) return busy;
  let user;
  try {
    const found = await robloxJson('https://users.roblox.com/v1/usernames/users', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usernames: [name], excludeBannedUsers: true }),
    });
    user = found && Array.isArray(found.data) ? found.data[0] : null;
  } catch (error) {
    return { status: 502, error: 'Roblox did not answer. Try again in a minute.' };
  }
  if (!user || !(Number(user.id) > 0)) return { status: 404, error: `Roblox has no user called ${name}.` };
  const phrase = Array.from({ length: 6 }, () => WORDS[crypto.randomInt(WORDS.length)]).join(' ');
  phrases.set(Number(userId), { robloxId: String(user.id), username: user.name, phrase, expires: Date.now() + 30 * 60 * 1000 });
  return { phrase, username: user.name, profileUrl: `https://www.roblox.com/users/${user.id}/profile` };
}

async function checkPhrase(userId) {
  const entry = phrases.get(Number(userId));
  if (!entry || entry.expires < Date.now()) return { status: 410, error: 'That took too long. Start again.' };
  const busy = tooMany(userId);
  if (busy) return busy;
  let profile;
  try {
    profile = await robloxJson(`https://users.roblox.com/v1/users/${entry.robloxId}`);
  } catch (error) {
    return { status: 502, error: 'Roblox did not answer. Try again in a minute.' };
  }
  const flat = (text) => String(text || '').toLowerCase().replace(/[^a-z]+/g, ' ');
  if (!flat(profile.description).includes(entry.phrase)) return { status: 409, error: `The words are not in ${entry.username}'s About yet. Save them there, then check again.` };
  const result = accounts.setLink(userId, 'roblox', { id: entry.robloxId, username: profile.name || entry.username });
  require('./flowers').linked(userId, 'roblox', entry.robloxId);
  if (!result.error) phrases.delete(Number(userId));
  return result;
}

module.exports = { providers, settings, setSettings, startLink, startApproval, callback, poll, startPhrase, checkPhrase, NAMES };
