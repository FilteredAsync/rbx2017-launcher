'use strict';

// The 2017 client on Linux (the launcher's player side): it is a Windows
// program, so it runs under Wine (lib/platform.js spawnExe), with a Wine
// prefix of its own in <RobloxClient>/wine, made on first use. Studio and
// hosting stay Windows-only.

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const core = require('./core');
const platform = require('./platform');

const PREFIX = core.rootPath('wine');

const INSTALL_HINT = 'The game needs Wine on Linux, and it is not installed. On Debian or Ubuntu: '
  + 'sudo dpkg --add-architecture i386 && sudo apt update && sudo apt install wine wine32:i386 '
  + '(elsewhere: Wine with 32-bit support). Then try again.';

function env(base) {
  return platform.wineEnv(Object.assign({}, base || process.env, { WINEPREFIX: PREFIX }));
}

// Wine's version ("wine-11.0"), or null when it does not run. Asked again
// after a miss, so installing Wine needs no launcher restart.
let version = null;
function wineVersion() {
  if (version) return version;
  const result = spawnSync(process.env.WINE || 'wine', ['--version'], { encoding: 'utf8', env: env(), timeout: 30000 });
  if (result.status === 0 && /wine/i.test(result.stdout || '')) version = result.stdout.trim();
  return version;
}

function prefixReady() {
  return fs.existsSync(path.join(PREFIX, 'system.reg'));
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: env(), stdio: 'ignore' });
    child.on('error', reject);
    child.on('exit', (code) => resolve(code));
  });
}

// Makes the prefix the first time (about 15 seconds).
async function ensurePrefix(log = () => {}) {
  if (prefixReady()) return;
  log('Setting up Wine for the game (first time only, about 15 seconds)...');
  fs.mkdirSync(PREFIX, { recursive: true });
  let code;
  try {
    code = await run(process.env.WINE || 'wine', ['wineboot', '-i']);
  } catch (error) {
    throw new Error(`could not set up Wine: ${error.message}`);
  }
  if (code !== 0) throw new Error(`could not set up Wine (wineboot exit code ${code})`);
  // Wine writes the prefix's registry (system.reg) when its wineserver stops,
  // a few seconds after wineboot is done: wait for that (or for the file,
  // where wineserver is not on PATH).
  await run('wineserver', ['-w']).catch(() => {});
  for (let i = 0; i < 30 && !prefixReady(); i++) await new Promise((resolve) => setTimeout(resolve, 1000));
  if (!prefixReady()) throw new Error('could not set up Wine (it did not finish its setup)');
}

// The prefix user's AppData\Local: the client's settings and logs.
function localAppData() {
  return path.join(PREFIX, 'drive_c', 'users', os.userInfo().username, 'AppData', 'Local');
}

module.exports = { PREFIX, INSTALL_HINT, env, wineVersion, prefixReady, ensurePrefix, localAppData };
