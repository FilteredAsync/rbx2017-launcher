'use strict';

// What a player chose on the settings page about their account, for the
// website, the launcher and the phone alike (GET|POST account/settings,
// lib/accountapi.js):
//
//   data/account-settings.json  { "<userId>": { privacy: {...}, notices: {...}, language } }
//
// Only what differs from the defaults is kept.
//   privacy   who may send you messages, chat with you, follow you into a
//             game, trade with you, see what you own: everyone, friends, nobody
//   notices   what the website and the launcher tell you about
//   language  "" (the computer's) or a code such as "pt-br"

const fs = require('fs');
const path = require('path');
const core = require('./core');

const DATA = core.rootPath('Webserver', 'node', 'data');
const FILE = path.join(DATA, 'account-settings.json');
const WHO = ['everyone', 'friends', 'nobody'];
const DEFAULTS = {
  privacy: { message: 'everyone', chat: 'friends', join: 'everyone', trade: 'everyone', inventory: 'everyone' },
  notices: { messages: true, friends: true, trades: true, groups: true },
  language: '',
};

let cache = null;

function clean(raw) {
  const entry = { privacy: {}, notices: {} };
  for (const key of Object.keys(DEFAULTS.privacy)) {
    const value = raw && raw.privacy && raw.privacy[key];
    if (WHO.includes(value) && value !== DEFAULTS.privacy[key]) entry.privacy[key] = value;
  }
  for (const key of Object.keys(DEFAULTS.notices)) if (raw && raw.notices && raw.notices[key] === false) entry.notices[key] = false;
  if (raw && typeof raw.language === 'string' && /^[a-z]{2}(?:-[a-z]{2})?$/.test(raw.language)) entry.language = raw.language;
  return entry;
}

const isEmpty = (entry) => !entry.language && !Object.keys(entry.privacy).length && !Object.keys(entry.notices).length;

function load() {
  if (cache) return cache;
  cache = {};
  for (const [id, raw] of Object.entries(core.readJsonFile(FILE) || {})) {
    const entry = clean(raw);
    if (/^\d{1,15}$/.test(id) && !isEmpty(entry)) cache[id] = entry;
  }
  return cache;
}

function save() {
  fs.mkdirSync(DATA, { recursive: true });
  if (!core.writeFileAtomic(FILE, `${JSON.stringify(cache, null, 1)}\n`)) throw new Error('could not save the settings');
}

function of(userId) {
  const entry = load()[String(Number(userId))] || { privacy: {}, notices: {} };
  return {
    privacy: Object.assign({}, DEFAULTS.privacy, entry.privacy),
    notices: Object.assign({}, DEFAULTS.notices, entry.notices),
    language: entry.language || '',
  };
}

// changes: the same shape as of(), with only what changes -> of(userId).
function change(userId, changes) {
  const id = String(Number(userId));
  const now = of(id);
  const raw = changes && typeof changes === 'object' ? changes : {};
  const entry = clean({
    privacy: Object.assign({}, now.privacy, raw.privacy),
    notices: Object.assign({}, now.notices, raw.notices),
    language: raw.language === undefined ? now.language : raw.language,
  });
  const data = load();
  if (isEmpty(entry)) delete data[id];
  else data[id] = entry;
  save();
  return of(id);
}

// May `other` (a user ID, or 0 for a visitor) do this to `owner`?
function allows(owner, what, other) {
  if (Number(owner) === Number(other)) return true;
  const who = of(owner).privacy[what];
  if (who === 'everyone') return true;
  return who === 'friends' && Number(other) > 0 && require('./friends').areFriends(owner, other);
}

function forget(userId) {
  const data = load();
  if (!data[String(Number(userId))]) return;
  delete data[String(Number(userId))];
  save();
}

module.exports = { DEFAULTS, of, change, allows, forget };
