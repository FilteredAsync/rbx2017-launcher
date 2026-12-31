'use strict';

// Roblox Studio on Linux. Studio is a Windows program, so it runs under Wine
// in the game client's prefix (lib/clientwine.js). It reaches the server only
// through the launcher's local proxy on ports 80 and 443 of localhost, with
// names like www.localhost. (it refuses addresses with a port).
//
// Two things need root once, asked with pkexec (the desktop's password box):
//   - ports below 1024 for normal programs: net.ipv4.ip_unprivileged_port_start=80,
//     kept in /etc/sysctl.d (the setting Docker and Podman use for the same);
//   - the *.localhost names in /etc/hosts, where the system does not answer
//     them already (Fedora and Ubuntu do; plain Debian does not).
//
//   const studio = require('./linuxstudio')
//   await studio.missing()          [] when ready, else what is missing ('ports', 'names')
//   studio.setupScript(missing)     the shell commands, run as root
//   await studio.setUp(missing)     runs them with pkexec; throws with the commands to type
//                                   when pkexec is missing or was refused
//   studio.studioProcessPaths()     Linux paths of the running RobloxStudioBeta.exe (studiowatch.js)

const dns = require('dns');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const SYSCTL = '/proc/sys/net/ipv4/ip_unprivileged_port_start';
const SYSCTL_FILE = '/etc/sysctl.d/60-rbx2017-studio.conf';

// Studio's names (from its BaseUrl http://localhost./), as RCC's list
// (tools/linux/setup-linux-server.sh) plus the website ones Studio opens.
const NAMES = ['localhost', 'www.localhost', 'api.localhost', 'data.localhost', 'assetgame.localhost',
  'versioncompatibility.api.localhost', 'clientsettings.api.localhost', 'ephemeralcounters.api.localhost',
  'gamepersistence.api.localhost', 'setup.localhost', 'chat.localhost', 'avatar.localhost', 'thumbnails.localhost',
  'gameinstances.api.localhost', 'games.api.localhost', 'search.localhost', 'develop.localhost', 'auth.localhost',
  'friends.localhost', 'groups.localhost', 'catalog.localhost', 'textfilter.localhost', 'locale.localhost'];

function portsOpen() {
  try {
    return Number(fs.readFileSync(SYSCTL, 'utf8').trim()) <= 80;
  } catch (error) {
    return false;
  }
}

function loopback(name) {
  return new Promise((resolve) => {
    dns.lookup(name, { all: true }, (error, addresses) => {
      resolve(!error && addresses.length > 0 && addresses.every((entry) => entry.address === '::1' || entry.address.startsWith('127.')));
    });
  });
}

// glibc answers "api.localhost." (with the final dot, as Studio asks) only
// when that is listed too, so both are checked.
async function namesAnswered() {
  const checks = await Promise.all(NAMES.flatMap((name) => [name, `${name}.`]).map(loopback));
  return checks.every(Boolean);
}

async function missing() {
  const list = [];
  if (!portsOpen()) list.push('ports');
  if (!(await namesAnswered())) list.push('names');
  return list;
}

function setupScript(what) {
  const lines = ['set -e'];
  if (what.includes('ports')) {
    lines.push(`printf '%s\\n' '# Roblox Studio in Radon Player: its proxy needs ports 80 and 443.' 'net.ipv4.ip_unprivileged_port_start=80' > ${SYSCTL_FILE}`);
    lines.push('sysctl -q -w net.ipv4.ip_unprivileged_port_start=80');
  }
  if (what.includes('names')) {
    const entries = NAMES.map((name) => (name === 'localhost' ? '127.0.0.1\\tlocalhost.' : `127.0.0.1\\t${name} ${name}.`));
    lines.push("sed -i '/^# rbx2017 studio begin/,/^# rbx2017 studio end/d' /etc/hosts");
    lines.push(`printf '%b\\n' '# rbx2017 studio begin (Radon Player)' ${entries.map((entry) => `'${entry}'`).join(' ')} '# rbx2017 studio end' >> /etc/hosts`);
  }
  return lines.join('\n');
}

function run(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { encoding: 'utf8', timeout: 5 * 60 * 1000 }, (error, stdout, stderr) => {
      resolve({ error, code: error ? error.code : 0, stderr: String(stderr || '') });
    });
  });
}

async function setUp(what) {
  const script = setupScript(what);
  const typed = `sudo sh -c '${script.replace(/'/g, "'\\''").replace(/\n/g, '; ')}'`;
  const result = await run('pkexec', ['/bin/sh', '-c', script]);
  if (result.code === 'ENOENT') {
    throw new Error(`Studio needs a one-time setup, and this system has no pkexec to ask for your password. Run this in a terminal, then press Studio again: ${typed}`);
  }
  // 126: the password box was closed; 127: not allowed.
  if (result.error) {
    throw new Error(result.code === 126 || result.code === 127
      ? `Studio was not set up (the password was not given). To do it in a terminal: ${typed}`
      : `The setup failed (${result.stderr.trim().slice(0, 200) || `exit code ${result.code}`}). To do it in a terminal: ${typed}`);
  }
  const left = await missing();
  if (left.length) {
    throw new Error(left.includes('ports') ? `The setup ran, but ports 80 and 443 are still closed. To do it in a terminal: ${typed}`
      : `The setup ran, but the *.localhost names still do not work. To do it in a terminal: ${typed}`);
  }
}

// Wine shows a program's path as Z:\home\...\RobloxStudioBeta.exe (or as
// given to wine). Only this user's processes can be read, which are the
// ones that matter.
function studioProcessPaths() {
  let pids;
  try { pids = fs.readdirSync('/proc').filter((name) => /^\d+$/.test(name)); } catch (error) { return Promise.resolve(null); }
  const paths = [];
  for (const pid of pids) {
    let args;
    try { args = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean); } catch (error) { continue; }
    const exe = args.find((arg) => /robloxstudiobeta\.exe$/i.test(arg));
    if (!exe) continue;
    paths.push(/^[a-z]:\\/i.test(exe)
      ? (/^z:/i.test(exe) ? exe.slice(2).replace(/\\/g, '/') : '')
      : path.resolve(exe));
  }
  return Promise.resolve(paths);
}

module.exports = { NAMES, portsOpen, missing, setupScript, setUp, studioProcessPaths };
