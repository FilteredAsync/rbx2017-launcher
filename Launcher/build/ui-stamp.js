'use strict';

// The build number of the launcher's pages (Launcher/renderer), for telling
// newer ones from older ones: YYYYMMDDhhmmss (UTC) of the last commit that
// changed them, or now when they were changed since, or without a repository
// (the Linux build works on a copy).
//
//   uiStamp(root, { committed })   committed: what is not committed does not count
//   module.exports.beforePack      electron-builder: writes Launcher/ui-build.json,
//                                  which the launcher compares with the server's

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const PAGES = 'Launcher/renderer';
const stampOf = (ms) => Number(new Date(ms).toISOString().replace(/\D/g, '').slice(0, 14));

function uiStamp(root, { committed = false } = {}) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    if (git('rev-parse', '--show-prefix') !== '') return stampOf(Date.now()); // a folder in another repository
    if (!committed && git('status', '--porcelain', '--', PAGES)) return stampOf(Date.now());
    const seconds = Number(git('log', '-1', '--format=%ct', '--', PAGES));
    return seconds > 0 ? stampOf(seconds * 1000) : stampOf(Date.now());
  } catch (error) {
    return stampOf(Date.now());
  }
}

async function beforePack() {
  const launcher = path.dirname(__dirname);
  const build = uiStamp(path.dirname(launcher));
  fs.writeFileSync(path.join(launcher, 'ui-build.json'), `${JSON.stringify({ build })}\n`);
}

module.exports = { uiStamp, beforePack, default: beforePack };
