'use strict';

// What differs between Windows and Linux for the game servers. On Windows
// RCCService.exe runs as it is. On Linux it runs under Wine (WineHQ, with
// 32-bit support; tools/linux/setup-linux-server.sh installs it), started as
// "wine RCCService.exe ...". Wine keeps the process ID: the process Node
// spawns becomes RCCService.exe itself (that is its name in /proc/<pid>/comm),
// so stopping it, its memory use and its memory patches (lib/rccpatch.js)
// all go by that PID.
//
//   WINDOWS                    true on Windows
//   spawnExe(exe, args, opts)  starts a Windows program (through Wine on Linux)
//   wineProblem()              null, or why Windows programs can't run here
//   killTree(pid)              stops a process (on Windows with its children)
//   listeningPid(port)         PID of the RCCService listening on that TCP port, or null
//   processMemoryMB(pid)       its memory in use (working set / resident), or null
//   ownMemoryMB(pid)           Linux: of that, what is free again when it ends, or null
//   commandLine(pid)           Linux: its exe and arguments, [] when it is gone
//   processesNamed(name)       [{ pid, bytes }] of running processes with that exe name
//   hostsNames(names)          the names to look up for a hosts-file check

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const WINDOWS = process.platform === 'win32';

// --- Wine ------------------------------------------------------------------------------

// Wine's own program, or WINE from the environment.
function wineCommand() {
  return process.env.WINE || 'wine';
}

// The environment for Wine: quiet logs, and no Mono or Gecko install prompt
// (a headless server has nobody to answer it). WINEPREFIX comes from the
// service (tools/linux/rbx2017.service) or Wine's default, ~/.wine.
function wineEnv(base) {
  const env = Object.assign({}, base || process.env);
  if (env.WINEDEBUG === undefined) env.WINEDEBUG = '-all';
  if (env.WINEDLLOVERRIDES === undefined) env.WINEDLLOVERRIDES = 'mscoree,mshtml=;winemenubuilder.exe=d';
  // Game graphics: the d3d11.dll next to the game, which then loads Wine's own.
  if (env.RADON_SHADERS_FILE && !/d3d11/i.test(env.WINEDLLOVERRIDES)) env.WINEDLLOVERRIDES += ';d3d11=n,b';
  return env;
}

let wineChecked = null;
function wineProblem() {
  if (WINDOWS) return null;
  if (wineChecked === null) {
    const result = spawnSync(wineCommand(), ['--version'], { encoding: 'utf8', env: wineEnv(), timeout: 30000 });
    wineChecked = result.status === 0 ? ''
      : `Wine is not installed (or "${wineCommand()}" does not run), and RCCService needs it on Linux: run tools/linux/setup-linux-server.sh`;
  }
  return wineChecked || null;
}

// Starts a Windows program: the exe itself on Windows, "wine <exe> args" on Linux.
function spawnExe(exe, args, options = {}) {
  if (WINDOWS) return spawn(exe, args, options);
  return spawn(wineCommand(), [exe, ...args], Object.assign({}, options, { env: wineEnv(options.env) }));
}

// --- processes -----------------------------------------------------------------------------

// On Linux only the process itself: a Windows program's Wine helpers
// (wineserver, services.exe, explorer.exe) are shared by every RCC on this
// server and must keep running.
function killTree(pid) {
  if (!pid) return;
  if (WINDOWS) {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  try { process.kill(pid, 'SIGKILL'); } catch (error) { /* gone already */ }
}

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch (error) { return null; }
}

// Linux: the name a process runs under. Wine sets it to the exe's name (its
// first 15 letters: rccpatch.js runs RCC from wine-RCCService.exe).
function processName(pid) {
  const name = readText(`/proc/${pid}/comm`);
  if (name === null) return null;
  return name.trim() === 'wine-RCCService' ? 'RCCService.exe' : name.trim();
}

function residentBytes(pid) {
  const status = readText(`/proc/${pid}/status`);
  const match = status && /^VmRSS:\s+(\d+)\s+kB/m.exec(status);
  return match ? Number(match[1]) * 1024 : null;
}

function ownMemoryMB(pid) {
  const match = pid && /^RssAnon:\s+(\d+)\s+kB/m.exec(readText(`/proc/${pid}/status`) || '');
  return match ? Math.round(Number(match[1]) / 1024) : null;
}

const commandLine = (pid) => (readText(`/proc/${pid}/cmdline`) || '').split('\0').filter(Boolean);

function windowsTasks(filter) {
  const task = spawnSync('tasklist', ['/FI', filter, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true });
  return String(task.stdout || '');
}

// Linux: socket inodes listening on a TCP port of 127.0.0.1 or 0.0.0.0.
function listeningInodes(port) {
  const inodes = new Set();
  const table = readText('/proc/net/tcp') || '';
  for (const line of table.split('\n').slice(1)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 10 || cols[3] !== '0A') continue; // 0A: LISTEN
    const [address, portHex] = cols[1].split(':');
    if (parseInt(portHex, 16) !== port || (address !== '0100007F' && address !== '00000000')) continue;
    inodes.add(cols[9]);
  }
  return inodes;
}

function pidsHolding(inodes) {
  const found = [];
  if (inodes.size === 0) return found;
  let pids = [];
  try { pids = fs.readdirSync('/proc').filter((name) => /^\d+$/.test(name)); } catch (error) { return found; }
  for (const pid of pids) {
    let fds = [];
    try { fds = fs.readdirSync(`/proc/${pid}/fd`); } catch (error) { continue; } // another user's process
    for (const fd of fds) {
      let target = '';
      try { target = fs.readlinkSync(`/proc/${pid}/fd/${fd}`); } catch (error) { continue; }
      const match = /^socket:\[(\d+)\]$/.exec(target);
      if (match && inodes.has(match[1])) {
        found.push(Number(pid));
        break;
      }
    }
  }
  return found;
}

// PID of the RCCService listening for SOAP on a TCP port, or null. Under Wine
// wineserver holds the socket too, so the one named RCCService.exe counts.
function listeningPid(port) {
  if (WINDOWS) {
    const result = spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true });
    for (const line of (result.stdout || '').split(/\r?\n/)) {
      const match = /^\s*TCP\s+(?:127\.0\.0\.1|0\.0\.0\.0):(\d+)\s+\S+\s+LISTENING\s+(\d+)/i.exec(line);
      if (!match || Number(match[1]) !== port) continue;
      const pid = Number(match[2]);
      return /RCCService\.exe/i.test(windowsTasks(`PID eq ${pid}`)) ? pid : null;
    }
    return null;
  }
  return pidsHolding(listeningInodes(port)).find((pid) => /^RCCService\.exe$/i.test(processName(pid) || '')) || null;
}

function processMemoryMB(pid) {
  if (!pid) return null;
  if (WINDOWS) {
    const match = /"([\d.,\s]+) K"\s*$/m.exec(windowsTasks(`PID eq ${pid}`));
    return match ? Math.round(Number(match[1].replace(/[.,\s]/g, '')) / 1024) : null;
  }
  const bytes = residentBytes(pid);
  return bytes === null ? null : Math.round(bytes / 1048576);
}

// Linux only (Windows: lib/hoststats.ps1): running processes with this exe name.
function processesNamed(name) {
  if (WINDOWS) return [];
  const wanted = String(name).toLowerCase();
  const list = [];
  let pids = [];
  try { pids = fs.readdirSync('/proc').filter((entry) => /^\d+$/.test(entry)); } catch (error) { return list; }
  for (const pid of pids) {
    if ((processName(pid) || '').toLowerCase() !== wanted) continue;
    list.push({ pid: Number(pid), bytes: residentBytes(pid) || 0 });
  }
  return list;
}

// RCC asks for names ending in a dot ("api.localhost."). Windows' hosts file
// answers those from its plain entries; glibc's /etc/hosts needs the dotted
// name as an entry of its own, so on Linux both are checked.
function hostsNames(names) {
  if (WINDOWS) return names.slice();
  return names.flatMap((name) => [name, `${name}.`]);
}

// The file that lists those names.
const HOSTS_FILE = WINDOWS ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts') : '/etc/hosts';

module.exports = {
  WINDOWS, HOSTS_FILE, spawnExe, wineProblem, wineEnv, killTree, listeningPid, processName, processMemoryMB, ownMemoryMB, commandLine, processesNamed, hostsNames,
};
