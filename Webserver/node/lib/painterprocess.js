'use strict';

// The game server program that draws avatars (lib/painter.js). It hosts no
// game, so whatever counts, measures or cleans up game servers leaves it out;
// this is how other processes than the web server find it.
//
//   note(pid, port)   it was started
//   pid()             its process ID while it runs, or null
//   memoryMB()        the memory that ends with it; 0 when it does not run
//   stop()            ends it, also one a killed web server left running

const fs = require('fs');
const path = require('path');
const core = require('./core');
const platform = require('./platform');

const file = () => path.join(core.cacheDir('painter'), 'running.json');

function note(pid, port) {
  core.writeFileAtomic(file(), JSON.stringify({ pid, port }));
}

// The number may belong to another program by now, so its name and port count too.
function pid() {
  if (platform.WINDOWS) return null; // lib/painter.js draws on Linux only
  const noted = core.readJsonFile(file());
  return noted && Number.isInteger(noted.pid) && noted.pid > 1 && /^RCCService\.exe$/i.test(platform.processName(noted.pid) || '')
    && platform.commandLine(noted.pid).includes(String(noted.port)) ? noted.pid : null;
}

const memoryMB = () => platform.ownMemoryMB(pid()) || 0;

function stop() {
  if (platform.WINDOWS) return;
  const running = pid();
  if (running) platform.killTree(running);
  try { fs.unlinkSync(file()); } catch (error) { /* none */ }
}

module.exports = { note, pid, memoryMB, stop };
