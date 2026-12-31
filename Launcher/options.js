'use strict';

// The launcher's own settings (Settings > General), kept in config\client.json
// under "launcher". Each has a fixed set of values, the first one is what
// counts until the player picks another.
//
//   const options = require('./options')({ load, save })   load() -> the config or null, save(config)
//   options.get()              -> every setting
//   options.set({ extras: true }) -> every setting after it; throws on anything unknown

const VALUES = {
  extras: [false, true], // Radon tabs: pages Roblox did not have in 2017
  messageNotices: [true, false],
  loadingWindow: ['launcher', 'window'], // where Play shows what it is doing
  cacheGB: ['auto', 1, 2, 5, 10, 'none'], // what the game may keep of its downloads (gamecache.js); auto: as it does by itself
  sendLogs: [true, false],
  language: ['', 'en', 'es', 'pt-br', 'fr', 'de', 'pl', 'ru', 'tr', 'id'], // for the small windows (bootstrapper/); '': this PC's
};

module.exports = function launcherOptions({ load, save }) {
  function get() {
    const kept = (load() || {}).launcher;
    const result = {};
    for (const [name, values] of Object.entries(VALUES)) {
      const value = kept && typeof kept === 'object' ? kept[name] : undefined;
      result[name] = values.includes(value) ? value : values[0];
    }
    return result;
  }

  function set(change) {
    const next = Object.assign({}, change);
    for (const [name, value] of Object.entries(next)) {
      if (!Object.hasOwn(VALUES, name) || !VALUES[name].includes(value)) throw new Error('This launcher does not know that setting.');
    }
    const config = load() || {};
    save(Object.assign({}, config, { launcher: Object.assign({}, config.launcher, next) }));
    return get();
  }

  return { get, set };
};

// The PC's languages, best first -> the one of ours to use (renderer/i18n.js
// goes by the same rule).
function languageOf(list) {
  for (const one of list) {
    const tag = String(one).toLowerCase();
    const found = VALUES.language.find((code) => code && (code === tag || code === tag.slice(0, 2) || code.slice(0, 2) === tag.slice(0, 2)));
    if (found) return found;
  }
  return 'en';
}

module.exports.VALUES = VALUES;
module.exports.languageOf = languageOf;
