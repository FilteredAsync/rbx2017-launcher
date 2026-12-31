'use strict';

// What games downloaded and this PC keeps: the 2017 client's own cache
// (<profile>\AppData\Local\Temp\Roblox\http, one file for each download) and
// the local proxy's (cache\server-assets, Webserver/node/lib/proxycache.js).
// The client only counts files (from 3000 on it goes back to 1500), so the
// size the player picked is kept here: the longest unused go first, at start
// and after a game.
//
//   const cache = require('./gamecache')({ client, assets })     the two folders
//   await cache.usage()             -> { bytes, files }
//   await cache.trim(maxBytes)      -> { bytes, files } that went
//   await cache.clear()             -> the same, all of it
//
// Only while neither the game nor Studio runs.

const fsp = require('fs/promises');
const path = require('path');

const CLIENT_FILE = /^[0-9a-f]{32}$/i;
const ASSET_FILE = /^[0-9a-f]{40}\.bin$/i;

module.exports = function gameCache({ client, assets }) {
  // One entry for each thing kept: [{ files: [path], bytes, used }]
  async function entries() {
    const found = [];
    const list = async (dir) => { try { return await fsp.readdir(dir); } catch (error) { return []; } };
    const stat = async (file) => { try { return await fsp.stat(file); } catch (error) { return null; } };
    for (const name of await list(client)) {
      if (!CLIENT_FILE.test(name)) continue;
      const file = path.join(client, name);
      const info = await stat(file);
      if (info && info.isFile()) found.push({ files: [file], bytes: info.size, used: Math.max(info.mtimeMs, info.atimeMs) });
    }
    for (const server of await list(assets)) {
      const dir = path.join(assets, server);
      for (const name of await list(dir)) {
        if (!ASSET_FILE.test(name)) continue;
        const file = path.join(dir, name);
        const about = file.replace(/\.bin$/i, '.json');
        const [info, meta] = [await stat(file), await stat(about)];
        // Its .json is written again when it is used.
        if (info) found.push({ files: [about, file], bytes: info.size, used: Math.max(info.mtimeMs, meta ? meta.mtimeMs : 0) });
      }
    }
    return found;
  }

  async function usage() {
    const all = await entries();
    return { bytes: all.reduce((sum, entry) => sum + entry.bytes, 0), files: all.length };
  }

  async function trim(maxBytes) {
    const gone = { bytes: 0, files: 0 };
    const all = await entries();
    let total = all.reduce((sum, entry) => sum + entry.bytes, 0);
    if (total <= maxBytes) return gone;
    for (const entry of all.sort((a, b) => a.used - b.used)) {
      if (total <= maxBytes * 0.9) break;
      try {
        for (const file of entry.files) await fsp.rm(file, { force: true });
      } catch (error) { continue; } // in use
      total -= entry.bytes;
      gone.bytes += entry.bytes;
      gone.files += 1;
    }
    return gone;
  }

  return { usage, trim, clear: () => trim(0) };
};

// options.js cacheGB -> bytes, or null when nothing is to be trimmed.
module.exports.limitOf = (choice) => (typeof choice === 'number' ? choice * 1024 ** 3 : null);
