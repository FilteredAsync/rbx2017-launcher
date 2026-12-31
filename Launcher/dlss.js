'use strict';

// DLSS (Settings > Theme > Game Graphics): NVIDIA's smooth edges, for the
// GeForce RTX cards that can do it. The game is a 32-bit program and NVIDIA's
// file is for 64-bit ones only, so the DLL of the game graphics starts a small
// program of ours for it (tools/shaders/dlss, radondlss.exe). That one comes
// from the player's server together with the DLL, which starts no other.
//
// NVIDIA's own file never comes from us: the player's launcher gets it from
// NVIDIA's page on GitHub once the player says so, and the driver only takes a
// file that NVIDIA signed. Both lie in the launcher's app data. (fetchNvidia is
// Electron's net.fetch, which trusts what Windows trusts: Node alone refuses the
// certificate of GitHub's file server.)
//
//   const dlss = require('./dlss')({ dir, log });
//   await dlss.look()                 is there a card for it?
//   dlss.about()                      { file: it is here, loading: percent or null, problem }
//   await dlss.getHelper(about, url)  about: { sha256, size, url } from the server, null: the one there is
//   await dlss.getFile()
//   dlss.helper()                     where the program is, null as long as something is missing

const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HELPER = 'radondlss.exe';
const FILE = 'nvngx_dlss.dll';
// DLSS 310.5.0, the version that was tried with our game. id: what git calls
// the file, sha1("blob <size>\0" + the file).
const NVIDIA = {
  url: 'https://raw.githubusercontent.com/NVIDIA/DLSS/v310.5.0/lib/Windows_x86_64/rel/nvngx_dlss.dll',
  size: 54778992,
  id: '220fd1b9e522a279e9fcf11e0b03e8abd91cf58d',
};
const MOST = 8 * 1024 * 1024; // our program
const CARDS = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}';
const CHECK_MS = 30000;

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const gitId = (bytes) => crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

// What a program of Windows or of ours says; '' when it cannot be asked.
function ask(program, args, ms) {
  return new Promise((resolve) => {
    let out = '';
    const child = spawn(program, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const timer = setTimeout(() => child.kill(), ms);
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.on('error', () => { clearTimeout(timer); resolve(''); });
    child.on('close', () => { clearTimeout(timer); resolve(out); });
  });
}

// An RTX card in a 64-bit Windows 10 or later (two programs drawing together need 1703).
async function hasCard() {
  const [major, , build] = os.release().split('.').map(Number);
  if (process.platform !== 'win32' || major < 10 || build < 15063) return false;
  if (process.arch !== 'x64' && !process.env.PROCESSOR_ARCHITEW6432) return false;
  const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
  return /DriverDesc\s+REG_SZ\s+.*\bNVIDIA\b.*\bRTX\b/i.test(await ask(reg, ['query', CARDS, '/s', '/v', 'DriverDesc'], 5000));
}

// What our program says after trying. -> '' (it works) or what is wrong
const PROBLEMS = {
  card: 'Your graphics card or its driver cannot do DLSS. A newer driver may help.',
  driver: 'DLSS needs a newer NVIDIA driver.',
  file: 'The file from NVIDIA is missing.',
};
async function tryIt(helper) {
  const said = await ask(helper, ['--check'], CHECK_MS);
  if (/^able=/m.test(said)) return '';
  const problem = (/^problem=(\w+)/m.exec(said) || [])[1];
  return PROBLEMS[problem] || 'DLSS does not start on this PC.';
}

module.exports = function dlss({ dir, log = () => {}, ownHelper = null, fetchFile = (...args) => fetch(...args), fetchNvidia = fetchFile, card = hasCard, check = tryIt, nvidia = NVIDIA }) {
  const folder = path.join(dir, 'dlss');
  const helperFile = path.join(folder, HELPER);
  const file = path.join(folder, FILE);
  let able = null;    // a card for it: true, false, null: not looked yet
  let loading = null; // percent
  let problem = '';
  let getting = null;

  const hashOf = (name) => { try { return sha256(fs.readFileSync(name)); } catch (error) { return null; } };
  const haveFile = () => { try { return fs.statSync(file).size === nvidia.size; } catch (error) { return false; } };
  function put(name, bytes) {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(`${name}.new`, bytes);
    fs.renameSync(`${name}.new`, name);
  }

  async function look() {
    if (able === null) able = await card().catch(() => false);
    return able;
  }

  async function getHelper(about, url) {
    if (about === null) {
      if (!fs.existsSync(helperFile)) throw new Error('Go online once to download DLSS.');
      return;
    }
    if (!about || !/^[0-9a-f]{64}$/.test(about.sha256) || !(about.size > 0 && about.size <= MOST)) throw new Error('Your server does not have DLSS yet.');
    if (hashOf(helperFile) === about.sha256) return;
    let bytes = ownHelper && hashOf(ownHelper) === about.sha256 ? fs.readFileSync(ownHelper) : null;
    if (!bytes) {
      try {
        const response = await fetchFile(new URL(String(about.url || ''), `${url}/`).href, { signal: AbortSignal.timeout(60000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        bytes = Buffer.from(await response.arrayBuffer());
      } catch (error) {
        throw new Error(`Could not download DLSS (${error.message}).`);
      }
      if (sha256(bytes) !== about.sha256) throw new Error('DLSS did not download right. Try again.');
    }
    put(helperFile, bytes);
  }

  async function load() {
    const response = await fetchNvidia(nvidia.url, { signal: AbortSignal.timeout(20 * 60000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const parts = [];
    let size = 0;
    for await (const part of response.body) {
      parts.push(part);
      size += part.length;
      if (size > nvidia.size) break;
      loading = Math.floor((100 * size) / nvidia.size);
    }
    return Buffer.concat(parts);
  }

  // NVIDIA's file, from NVIDIA. Then our program tries whether it all works.
  function getFile() {
    if (getting) return getting;
    problem = '';
    getting = (async () => {
      if (!haveFile()) {
        loading = 0;
        let bytes;
        try { bytes = await load(); } catch (error) { throw new Error(`Could not download the file from NVIDIA (${error.message}).`); }
        if (bytes.length !== nvidia.size || gitId(bytes) !== nvidia.id) throw new Error('The file from NVIDIA did not download right. Try again.');
        put(file, bytes);
        log(`Downloaded NVIDIA's DLSS (${Math.round(bytes.length / 1024 / 1024)} MB).`);
      }
      problem = fs.existsSync(helperFile) ? await check(helperFile) : '';
      if (problem) log(`DLSS: ${problem}`);
    })().catch((error) => { problem = error.message; }).finally(() => { loading = null; getting = null; });
    return getting;
  }

  return {
    look, getHelper, getFile,
    about: () => (able ? { file: haveFile(), loading, problem } : null),
    helper: () => (able && !problem && loading === null && haveFile() && fs.existsSync(helperFile) ? helperFile : null),
    wrong: (text) => { problem = text; },
  };
};
Object.assign(module.exports, { hasCard, tryIt, gitId, NVIDIA });
