'use strict';

// Game files for installs from the small Setup.exe (no game client inside).
// On first run, and when the server has a newer version (checked before each
// game), the launcher downloads them from <server>/download/ and swaps the
// whole Client/ folder for the new one, so files the new version no longer
// has do not stay behind; config/client-files.json records the version. kind
// 'studio' does the same for Roblox Studio (studio-files, Studio/). No
// Electron here, so it can be tested with plain Node.
//
// What it downloads (tools/build-client-files.py makes them), smallest first:
//   <name>-from-<installed version>.tar.zst   only the files that changed:
//       applied to a copy of the installed folder, then every file is checked
//       against the new version's list (any mismatch: the full package instead)
//   <name>.tar.zst   every file, zstd-compressed
//   <name>.zip       servers from before 2026-11-14 have only this
// Downloads continue where they stopped after a dropped connection (a few
// tries), and after a restart within a day (downloads/<file>.part).
//
//   const files = require('./gamefiles')({ root, normalizeUrl, canPlay, onProgress, kind, log });
//   files.installed()            -> { version, ... } or null
//   await files.download(url)    -> { version, via }
//   await files.update(url)      -> { installed, available, size } or null
//   await files.check(url)       -> { state, installed, available, size, intact, error }
//       state: 'current' | 'outdated' | 'damaged' | 'unknown' (the server could not be asked)
//   files.cancel()               stops a running download (the part stays for next time)
//   await files.finished()       a running download is over, however it went
//   files.intact()               the installed files are whole, at a quick look

const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const zlib = require('zlib');

const KINDS = {
  // Until 3.1.0 these were "client-files", with two game clients in them; the
  // server still hands those to launchers that start the second one. The name
  // of the installed version's file stayed.
  client: { file: 'game-files', state: 'client-files', folder: 'Client', what: 'the game files', missing: 'the client is missing', build: 'tools/build-client-files.py' },
  studio: { file: 'studio-files', folder: 'Studio', what: 'Studio', missing: 'Studio is missing', build: 'tools/build-client-files.py studio' },
  // keep: folders the launcher fills itself (offline play's places), moved
  // into each new download.
  offline: { file: 'offline-files', folder: 'Offline', what: 'the offline server', missing: 'RCC is missing', build: 'tools/build-client-files.py offline', keep: ['Server/content/places'] },
};

// zstd is in Node 22.15 and newer (the launcher's Electron has it).
const HAS_ZSTD = typeof zlib.createZstdDecompress === 'function';
// Windows' own tar; elsewhere the tar on PATH.
const WINDOWS_TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : null;
// Tries per download when the connection drops (each resumes).
const RETRIES = 4;
// The client's own programs and their settings, whose sizes are written down
// when they are installed: an antivirus that took one, or a disk that filled
// up, shows before the game starts.
const KEY_FILES = /\.(?:exe|dll|xml|txt)$/i;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Antivirus scanners hold new files for a moment, so a folder rename can
// fail at first.
async function renameRetry(from, to) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      if (attempt >= 6 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
      await sleep(500);
    }
  }
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file).on('error', reject).on('data', (chunk) => hash.update(chunk)).on('end', () => resolve(hash.digest('hex')));
  });
}

// Every file under dir, as paths relative to base with "/" (Client/a/b.txt).
async function listFiles(base, dir, out = []) {
  for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await listFiles(base, full, out);
    else if (entry.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

function dropped(error) {
  const reason = error && error.cause && error.cause.code ? error.cause.code : error && error.message ? error.message : String(error);
  return Object.assign(new Error(`The connection dropped during the download (${reason}).`), { retry: true });
}

function cancelledError() {
  return Object.assign(new Error('Cancelled.'), { cancelled: true });
}

module.exports = function gameFiles({ root, normalizeUrl, canPlay, onProgress = () => {}, kind = 'client', log = () => {} }) {
  const k = KINDS[kind];
  const stateFile = path.join(root, 'config', `${k.state || k.file}.json`);
  const downloads = path.join(root, 'downloads');
  const target = path.join(root, k.folder);
  let busy = false;
  let running = Promise.resolve(); // the download under way, or the last one
  let abort = null; // its AbortController

  function installed() {
    try {
      return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    } catch (error) {
      return null;
    }
  }

  function saveState(state) {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
  }

  function keyFiles() {
    const key = {};
    for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
      if (entry.isFile() && KEY_FILES.test(entry.name)) key[entry.name] = fs.statSync(path.join(target, entry.name)).size;
    }
    return key;
  }

  // The installed files are whole, as far as a quick look can tell.
  function whole() {
    if (!canPlay()) return false;
    const state = installed();
    if (state && state.incomplete) return false;
    if (kind !== 'client') return true;
    if (state && state.key && typeof state.key === 'object') {
      return Object.entries(state.key).every(([name, size]) => {
        try { return fs.statSync(path.join(target, path.basename(name))).size === size; } catch (error) { return false; }
      });
    }
    return true; // installed by a launcher that kept no sizes
  }

  // And this launcher can play with them: not with the ones from before 3.1.0,
  // whose RobloxPlayerBeta.exe needs a proxy. They update like any others.
  const intact = () => whole() && !(kind === 'client' && fs.existsSync(path.join(target, 'RobloxPlayerBetaDirect.exe')));

  function checkCancelled() {
    if (abort && abort.signal.aborted) throw cancelledError();
  }

  // Waits, unless the download is cancelled first.
  function pause(ms) {
    return new Promise((resolve, reject) => {
      const signal = abort.signal;
      const stopped = () => { clearTimeout(timer); reject(cancelledError()); };
      const timer = setTimeout(() => { signal.removeEventListener('abort', stopped); resolve(); }, ms);
      signal.addEventListener('abort', stopped, { once: true });
      if (signal.aborted) stopped();
    });
  }

  async function manifestFrom(url, timeoutMs = 8000) {
    let response;
    try {
      response = await fetch(`${url}/download/${k.file}.json`, { signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      throw new Error(`Could not reach ${url}. Is the server running?`);
    }
    if (response.status === 404) {
      throw Object.assign(new Error(kind === 'studio' ? `That server has no Studio to hand out yet (its host runs ${k.build}).`
        : kind === 'offline' ? `That server has no offline server files to hand out yet (its host runs ${k.build}).`
          : `That server has no game files to hand out yet (its host runs ${k.build}).`), { status: 404 });
    }
    if (!response.ok) throw new Error(`The server answered HTTP ${response.status}.`);
    const manifest = await response.json().catch(() => null);
    if (!manifest || !/^[0-9a-f]{64}$/.test(String(manifest.sha256)) || !Number.isFinite(manifest.size)) {
      throw new Error(`The server sent a broken list for ${k.what}.`);
    }
    return manifest;
  }

  // A package entry from the list: { file, size, sha256 } with one of our names.
  function validEntry(entry) {
    return Boolean(entry && typeof entry.file === 'string' && entry.file.startsWith(`${k.file}`)
      && /^[a-z]+-files(?:-\d{4})?(?:-from-[0-9a-f]{12})?\.tar\.zst$/.test(entry.file)
      && /^[0-9a-f]{64}$/.test(String(entry.sha256)) && Number.isFinite(entry.size) && entry.size > 0);
  }

  // What to download for an install at `current` (null: nothing installed).
  function planFor(manifest, current) {
    const zip = { type: 'zip', entry: { file: `${k.file}.zip`, size: manifest.size, sha256: manifest.sha256 } };
    if (!HAS_ZSTD || !validEntry(manifest.package)) return zip;
    const delta = current && manifest.deltas && typeof manifest.deltas === 'object' ? manifest.deltas[current.version] : null;
    if (validEntry(delta) && fs.existsSync(target)) return { type: 'delta', entry: delta };
    return { type: 'package', entry: manifest.package };
  }

  // Downloads <url>/download/<entry.file> to downloads/<entry.file>.part:
  // continues a part an earlier try left (same SHA-256, the server's ETag
  // unchanged), and after a dropped connection. Checks size and SHA-256.
  async function fetchEntry(url, entry) {
    const file = path.join(downloads, `${entry.file}.part`);
    const meta = `${file}.json`;
    let etag = null;
    let have = 0;
    try {
      const info = JSON.parse(fs.readFileSync(meta, 'utf8'));
      if (info.sha256 === entry.sha256 && typeof info.etag === 'string') {
        have = fs.statSync(file).size;
        etag = info.etag;
      }
    } catch (error) {
      have = 0;
    }
    if (have >= entry.size) have = 0;
    if (have > 0) log(`Continuing the download of ${entry.file} from ${Math.round(have / 1048576)} MB.`);
    for (let attempt = 0; ; attempt += 1) {
      try {
        const headers = have > 0 && etag ? { Range: `bytes=${have}-`, 'If-Range': etag } : {};
        let response;
        try {
          response = await fetch(`${url}/download/${entry.file}`, { headers, signal: abort.signal });
        } catch (error) {
          checkCancelled();
          throw dropped(error);
        }
        if (response.status === 416) {
          have = 0;
          etag = null;
          throw Object.assign(new Error('The server would not continue the download.'), { retry: true });
        }
        if (!response.ok || !response.body) throw Object.assign(new Error(`The download failed (HTTP ${response.status}).`), { status: response.status });
        if (response.status !== 206) have = 0; // the whole file after all
        etag = response.headers.get('etag');
        fs.writeFileSync(meta, JSON.stringify({ sha256: entry.sha256, etag }));
        const out = fs.openSync(file, have > 0 ? 'a' : 'w');
        let received = have;
        let shown = 0;
        try {
          const reader = response.body.getReader();
          for (;;) {
            let chunk;
            try {
              chunk = await reader.read();
            } catch (error) {
              checkCancelled();
              throw dropped(error);
            }
            if (chunk.done) break;
            fs.writeSync(out, chunk.value);
            received += chunk.value.length;
            if (Date.now() - shown > 200) {
              shown = Date.now();
              onProgress({ phase: 'download', received, total: entry.size });
            }
          }
        } finally {
          fs.closeSync(out);
          have = fs.statSync(file).size;
        }
        if (have < entry.size) throw dropped(new Error('the answer ended early'));
        break;
      } catch (error) {
        if (!error.retry || attempt >= RETRIES) throw error;
        log(`${error.message} Trying again (${attempt + 1} of ${RETRIES})…`);
        onProgress({ phase: 'retry', attempt: attempt + 1, received: have, total: entry.size });
        await pause(1500 * (attempt + 1));
      }
    }
    onProgress({ phase: 'download', received: entry.size, total: entry.size });
    if (fs.statSync(file).size !== entry.size || await sha256File(file) !== entry.sha256) {
      fs.rmSync(file, { force: true });
      fs.rmSync(meta, { force: true });
      throw new Error('The download was damaged (its size or checksum did not match). Try again.');
    }
    return file;
  }

  function forgetPart(file) {
    for (const name of [file, `${file}.json`]) {
      try { fs.rmSync(name, { force: true }); } catch (error) { /* in use: tidied up later */ }
    }
  }

  function runTar(args, input) {
    return new Promise((resolve, reject) => {
      const child = spawn(WINDOWS_TAR || 'tar', args, { windowsHide: true, stdio: [input ? 'pipe' : 'ignore', 'ignore', 'pipe'] });
      let errors = '';
      let failed = null;
      child.stderr.on('data', (chunk) => { errors += chunk; });
      if (input) {
        child.stdin.on('error', (error) => { if (error.code !== 'EPIPE' && error.code !== 'EOF') failed = failed || error; });
        input(child.stdin, (error) => { failed = failed || error; try { child.kill(); } catch (ignored) { /* gone */ } });
      }
      child.on('error', (error) => reject(new Error(`Could not unpack ${k.what}: ${error.message}`)));
      child.on('exit', (code) => {
        if (failed) reject(new Error(`Could not unpack ${k.what}: ${failed.message}`));
        else if (code !== 0) reject(new Error(`Could not unpack ${k.what}: ${errors.trim().slice(0, 200) || `tar exit code ${code}`}`));
        else resolve();
      });
    });
  }

  // A .zip (Windows' tar reads zip) or a .tar.zst (unpacked here, fed to tar;
  // on Linux the system's tar, which then needs no zstd of its own).
  // Windows 7, 8 and 8.1 have no tar.exe; their launcher (Node 16, no zstd)
  // only gets zips, and unzip.js unpacks them, as on Linux (GNU tar reads no zip).
  function unpack(file, destination) {
    if (!/\.tar\.zst(\.part)?$/.test(file)) {
      if (!WINDOWS_TAR || !fs.existsSync(WINDOWS_TAR)) {
        return require('./unzip')(file, destination).catch((error) => { throw new Error(`Could not unpack ${k.what}: ${error.message}`); });
      }
      return runTar(['-xf', file, '-C', destination]);
    }
    return runTar(['-xf', '-', '-C', destination], (stdin, fail) => {
      const source = fs.createReadStream(file);
      const unzstd = zlib.createZstdDecompress();
      source.on('error', fail);
      unzstd.on('error', fail);
      source.pipe(unzstd).pipe(stdin);
    });
  }

  // Unpacks with fill(stage) into downloads/<file>-new/ and swaps that folder
  // in for the old one (moved to downloads/<file>-old-<time>/, deleted once
  // the new one is in place; one still in use, say by a client started
  // outside the launcher, is deleted on a later update). If the old folder
  // cannot be moved, over(root) lays the new files over it as before.
  async function install(fill, over) {
    const stage = path.join(downloads, `${k.file}-new`);
    const old = path.join(downloads, `${k.file}-old-${Date.now()}`);
    for (const name of fs.existsSync(downloads) ? fs.readdirSync(downloads) : []) {
      if (name.startsWith(`${k.file}-old-`)) fs.rm(path.join(downloads, name), { recursive: true, force: true }, () => {});
    }
    fs.rmSync(stage, { recursive: true, force: true });
    fs.mkdirSync(stage, { recursive: true });
    try {
      await fill(stage);
      checkCancelled(); // the last moment: from here on the old files go
      const fresh = path.join(stage, k.folder);
      if (!fs.existsSync(fresh)) throw new Error(`The download has no ${k.folder} folder; ask your host to rebuild it (${k.build}).`);
      let movedOld = false;
      if (fs.existsSync(target)) {
        try {
          await renameRetry(target, old);
          movedOld = true;
        } catch (error) {
          // A game that is still open keeps its own files locked, so this may
          // stop half way: until it is done the files count as damaged.
          if (kind === 'client') saveState(Object.assign({}, installed(), { incomplete: true }));
          try {
            await over(root);
          } catch (overError) {
            log(`Could not lay the new files over the old ones: ${overError.message}`);
            throw new Error(`Some of ${k.what} are in use. Close any Radon game that is still open, then try again.`);
          }
          return;
        }
      }
      try {
        await renameRetry(fresh, target);
      } catch (error) {
        if (movedOld) {
          try { fs.renameSync(old, target); } catch (restoreError) { /* left in downloads */ }
        }
        throw new Error(`Could not put ${k.what} in place: ${error.message}`);
      }
      for (const rel of movedOld ? k.keep || [] : []) {
        const from = path.join(old, ...rel.split('/'));
        const to = path.join(target, ...rel.split('/'));
        if (!fs.existsSync(from)) continue;
        try {
          fs.rmSync(to, { recursive: true, force: true });
          fs.mkdirSync(path.dirname(to), { recursive: true });
          fs.renameSync(from, to);
        } catch (error) {
          log(`Could not keep ${rel} from the old ${k.folder} folder: ${error.message}`);
        }
      }
      fs.rm(old, { recursive: true, force: true }, () => {});
    } finally {
      fs.rm(stage, { recursive: true, force: true }, () => {});
    }
  }

  // After a "what changed" package was unpacked into base: drops the files the
  // new version no longer has, then checks every file against its list
  // (contents: { "Client/a.txt": sha256 }); files not on it are removed.
  async function applyDeltaInfo(base, expect) {
    const infoFile = path.join(base, '.delta.json');
    const info = JSON.parse(fs.readFileSync(infoFile, 'utf8'));
    fs.rmSync(infoFile, { force: true });
    if (info.from !== expect.from || info.to !== expect.to || !info.contents || typeof info.contents !== 'object') {
      throw new Error('the update package is for another version');
    }
    const folder = path.resolve(base, k.folder);
    const inside = (rel) => {
      const full = path.resolve(base, ...String(rel).split('/'));
      return full.startsWith(folder + path.sep) ? full : null;
    };
    for (const rel of Array.isArray(info.removed) ? info.removed : []) {
      const full = inside(rel);
      if (full) fs.rmSync(full, { force: true });
    }
    const present = new Set(await listFiles(base, folder));
    for (const rel of present) {
      if (!Object.prototype.hasOwnProperty.call(info.contents, rel)) fs.rmSync(path.join(base, ...rel.split('/')), { force: true });
    }
    for (const [rel, sha256] of Object.entries(info.contents)) {
      const full = inside(rel);
      if (!full || !present.has(rel)) throw new Error(`${rel} is missing after the update`);
      if (await sha256File(full) !== sha256) throw new Error(`${rel} does not match after the update`);
    }
  }

  async function installDelta(url, manifest, current, entry) {
    const file = await fetchEntry(url, entry);
    onProgress({ phase: 'unpack' });
    const expect = { from: current.version, to: manifest.version };
    await install(
      async (stage) => {
        await fsp.cp(target, path.join(stage, k.folder), { recursive: true });
        await unpack(file, stage);
        await applyDeltaInfo(stage, expect);
      },
      async (base) => {
        await unpack(file, base);
        await applyDeltaInfo(base, expect);
      },
    );
    forgetPart(file);
  }

  async function installWhole(url, entry) {
    const file = await fetchEntry(url, entry);
    onProgress({ phase: 'unpack' });
    await install((stage) => unpack(file, stage), (base) => unpack(file, base));
    forgetPart(file);
  }

  function download(centralUrl) {
    const already = busy;
    const run = runDownload(centralUrl);
    if (busy && !already) running = run.catch(() => {});
    return run;
  }

  async function runDownload(centralUrl) {
    if (busy) throw new Error(`${kind === 'studio' ? 'Studio is' : 'The game files are'} already downloading.`);
    const url = normalizeUrl(centralUrl || '');
    if (url === null) throw new Error('Enter the server address first, for example http://100.101.102.103');
    busy = true;
    abort = new AbortController();
    try {
      onProgress({ phase: 'checking' });
      const manifest = await manifestFrom(url);
      checkCancelled();
      fs.mkdirSync(downloads, { recursive: true });
      // Only the changed files are no help when the installed ones are damaged.
      const current = whole() ? installed() : null;
      let plan = planFor(manifest, current);
      if (plan.type === 'delta') {
        log(`Updating ${k.what} ${current.version} -> ${manifest.version}: ${plan.entry.changed !== undefined ? `${plan.entry.changed} changed files, ` : ''}${(plan.entry.size / 1048576).toFixed(1)} MB.`);
        try {
          await installDelta(url, manifest, current, plan.entry);
        } catch (error) {
          if (error.cancelled) throw error;
          log(`The small update did not work (${error.message}); downloading all of ${k.what} instead.`);
          plan = planFor(manifest, null);
        }
      }
      if (plan.type !== 'delta') {
        log(`Downloading all of ${k.what} (version ${manifest.version}, ${(plan.entry.size / 1048576).toFixed(1)} MB${plan.type === 'zip' ? ', zip' : ''}).`);
        try {
          await installWhole(url, plan.entry);
        } catch (error) {
          // A server whose list names a package it cannot hand out yet: the zip.
          if (plan.type !== 'package' || error.status !== 404) throw error;
          plan = { type: 'zip', entry: { file: `${k.file}.zip`, size: manifest.size, sha256: manifest.sha256 } };
          log(`The server has no ${manifest.package.file} yet; downloading the zip instead.`);
          await installWhole(url, plan.entry);
        }
      }
      if (!canPlay()) throw new Error(`${kind === 'studio' ? 'Studio was' : 'The game files were'} unpacked but ${k.missing}; ask your host to rebuild ${kind === 'studio' ? 'it' : 'them'}.`);
      saveState(Object.assign({ version: manifest.version, sha256: plan.entry.sha256, from: url, via: plan.type, installedAt: new Date().toISOString() },
        kind === 'client' ? { key: keyFiles() } : {}));
      onProgress({ phase: 'done', version: manifest.version });
      return { version: manifest.version, via: plan.type };
    } catch (error) {
      if (error.code === 'ENOSPC') throw new Error('This drive is full. Free some space, then try again.');
      throw error;
    } finally {
      busy = false;
      abort = null;
    }
  }

  function cancel() {
    if (abort) abort.abort();
  }

  // How the installed files compare with the server's. Unlike update() it says
  // so when the server could not be asked, and it notices missing or damaged
  // files and files nothing is known about.
  async function check(centralUrl, { tries = 2, timeoutMs = 5000 } = {}) {
    const state = installed();
    const ready = intact();
    const result = { state: 'unknown', installed: state ? state.version || null : null, available: null, size: 0, intact: ready, error: null };
    const url = normalizeUrl(centralUrl || '');
    if (url === null) return Object.assign(result, { error: 'No server address is set.' });
    let manifest = null;
    for (let attempt = 1; !manifest; attempt += 1) {
      try {
        manifest = await manifestFrom(url, timeoutMs);
      } catch (error) {
        // A server that hands out no files: what is installed is what there is.
        if (error.status === 404 && ready) return Object.assign(result, { state: 'current' });
        result.error = error.message;
        if (error.status === 404 || attempt >= tries) return result;
        await sleep(500);
      }
    }
    result.error = null;
    result.available = manifest.version;
    result.size = planFor(manifest, whole() ? state : null).entry.size;
    result.state = !ready ? 'damaged' : result.installed !== manifest.version ? 'outdated' : 'current';
    return result;
  }

  // A newer version on the server, or null. size is what the download will be.
  async function update(centralUrl) {
    const current = installed();
    const url = normalizeUrl(centralUrl || '');
    if (!current || url === null) return null;
    try {
      const manifest = await manifestFrom(url, 3000);
      if (manifest.version === current.version) return null;
      return { installed: current.version, available: manifest.version, size: planFor(manifest, current).entry.size };
    } catch (error) {
      return null;
    }
  }

  return { installed, download, update, check, intact, cancel, finished: () => running, isBusy: () => busy, planFor };
};

module.exports.HAS_ZSTD = HAS_ZSTD;
module.exports.KINDS = KINDS;
