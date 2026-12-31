'use strict';

// The account's own settings on the server: privacy, notifications and
// language (GET and POST /api/launcher/account/settings), and which Windows
// notifications the player wants on this PC.
//
//   const settings = require('./accountsettings')({ account, server, onThisPc })
//   await settings.get()          -> { privacy, notices, language }, or null: the server has none
//   await settings.set(change)    -> the same after the change
//   settings.wants('messages')    false when it is off on this PC or for the account
//   settings.look()               keeps what wants() knows fresh; forget() on signing in or out

const PRIVACY = { keys: ['message', 'chat', 'join', 'trade', 'inventory'], values: ['everyone', 'friends', 'nobody'] };
const NOTICES = ['messages', 'friends', 'trades', 'groups'];
const FRESH_MS = 10 * 60 * 1000;

// Only what the contract names goes to the server.
function checked(change) {
  const clean = {};
  const { privacy, notices, language } = change || {};
  for (const [key, value] of Object.entries(privacy || {})) {
    if (!PRIVACY.keys.includes(key) || !PRIVACY.values.includes(value)) throw new Error('Unknown privacy setting.');
    clean.privacy = Object.assign(clean.privacy || {}, { [key]: value });
  }
  for (const [key, value] of Object.entries(notices || {})) {
    if (!NOTICES.includes(key) || typeof value !== 'boolean') throw new Error('Unknown notification setting.');
    clean.notices = Object.assign(clean.notices || {}, { [key]: value });
  }
  if (language !== undefined) {
    if (!/^(?:[a-z]{2,3}(?:-[a-z]{2,4})?)?$/.test(String(language))) throw new Error('Unknown language.');
    clean.language = String(language);
  }
  return clean;
}

module.exports = function accountSettings({ account, server, onThisPc }) {
  let known = null; // { url, at, notices }

  function keep(url, data) {
    known = { url, at: Date.now(), notices: (data && data.notices) || {} };
    return data;
  }

  async function get() {
    const url = server();
    try {
      return keep(url, await account.settings(url));
    } catch (error) {
      if (error.status !== 404) throw error;
      return keep(url, null);
    }
  }

  async function set(change) {
    const url = server();
    return keep(url, await account.settings(url, checked(change)));
  }

  function wants(kind) {
    if (kind === 'messages' && !onThisPc().messageNotices) return false;
    return !(known && known.notices[kind] === false);
  }

  function look() {
    let url;
    try { url = server(); } catch (error) { return Promise.resolve(); }
    if (known && known.url === url && Date.now() - known.at < FRESH_MS) return Promise.resolve();
    return get().then(() => {}, () => {}); // signed out, or offline: asked again next time
  }

  return { get, set, wants, look, forget: () => { known = null; } };
};

module.exports.checked = checked;
