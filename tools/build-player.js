'use strict';

// Builds the players' program (Player/, C++) for Windows and Linux and makes
// the files of a release from it.
//
//   node tools/build-player.js               both, into Player/build/release/
//   node tools/build-player.js windows       only that one (or: linux)
//   node tools/build-player.js --game <downloads folder>   also the full installer, which is never published
//
// Windows: Visual Studio 2022 with C++ (its own CMake and Ninja). Linux: the
// "Debian" system in WSL with cmake, ninja, g++, pkg-config, nodejs and the
// X11, freetype and fontconfig headers; on Linux itself this runs directly.
// The server's address comes from Launcher/default-server.txt, the version
// from Player/version.txt.
//
// Writes the version's entry into Webserver/node/lib/programs.json. The
// server turns away a program of a version it knows that is not that file,
// so the server update with this entry goes out BEFORE the release.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.dirname(__dirname);
const PLAYER = path.join(ROOT, 'Player');
const BUILD = path.join(PLAYER, 'build');
const DIST = path.join(BUILD, 'release');
const SERVER = path.join(ROOT, 'Launcher', 'default-server.txt');
const PROGRAMS = path.join(ROOT, 'Webserver', 'node', 'lib', 'programs.json');

const version = () => fs.readFileSync(path.join(PLAYER, 'version.txt'), 'utf8').trim();

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path.basename(command)} ended with ${result.status}.`);
  return result;
}

// The environment of Visual Studio's compiler for 32-bit programs, and where its CMake is.
function visualStudio() {
  const where = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  const folder = spawnSync(where, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'], { encoding: 'utf8' }).stdout;
  if (!folder || !folder.trim()) throw new Error('Visual Studio with C++ is missing.');
  const home = folder.trim().split(/\r?\n/)[0];
  const set = spawnSync(`call "${path.join(home, 'VC', 'Auxiliary', 'Build', 'vcvarsamd64_x86.bat')}" >nul && set`, { shell: 'cmd.exe', encoding: 'utf8', maxBuffer: 1 << 24 });
  if (set.status !== 0) throw new Error('Visual Studio\'s compiler did not start.');
  const env = {};
  for (const line of set.stdout.split(/\r?\n/)) { const at = line.indexOf('=', 1); if (at > 0) env[line.slice(0, at)] = line.slice(at + 1); }
  const tools = path.join(home, 'Common7', 'IDE', 'CommonExtensions', 'Microsoft', 'CMake');
  return { env, cmake: path.join(tools, 'CMake', 'bin', 'cmake.exe'), ninja: path.join(tools, 'Ninja', 'ninja.exe') };
}

function buildWindows() {
  const { env, cmake, ninja } = visualStudio();
  const folder = path.join(BUILD, 'windows');
  run(cmake, ['-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${ninja}`, '-S', PLAYER, '-B', folder, '-DCMAKE_BUILD_TYPE=Release', `-DRADON_SERVER_FILE=${SERVER.replace(/\\/g, '/')}`], { env });
  run(ninja, ['-C', folder, '-j', '8', 'player'], { env });
  return path.join(folder, 'RobloxClient Launcher.exe');
}

// Built on Linux's own disk (WSL reads the Windows one slowly), then copied here.
function buildLinux() {
  const script = 'tools/linux/build-player.sh';
  if (process.platform === 'win32') run('wsl.exe', ['-d', 'Debian', '--', 'bash', script]);
  else run('bash', [script]);
  return path.join(BUILD, 'linux', 'radon');
}

function main() {
  const args = process.argv.slice(2);
  const gameAt = args.indexOf('--game');
  const game = gameAt >= 0 ? args.splice(gameAt, 2)[1] : null;
  const want = args.length ? args : ['windows', 'linux'];
  if (want.some((name) => !['windows', 'linux'].includes(name)) || (gameAt >= 0 && !game)) { console.error('node tools/build-player.js [windows|linux] [--game <downloads folder>]'); process.exit(2); }
  if (!fs.existsSync(SERVER) || !fs.readFileSync(SERVER, 'utf8').trim()) throw new Error('Launcher/default-server.txt is missing: players would have to type the address.');
  const made = {};
  if (want.includes('windows')) made.windows = buildWindows();
  if (want.includes('linux')) made.linux = buildLinux();
  if (want.length === 2) fs.rmSync(DIST, { recursive: true, force: true });
  const pack = run(process.execPath, [path.join(PLAYER, 'tools', 'package.js'), '--out', DIST, ...Object.entries(made).flatMap(([name, file]) => [`--${name}`, file]), ...(game ? ['--game', game] : [])], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
  const entry = JSON.parse(pack.stdout)[version()];
  let all = {};
  try { all = JSON.parse(fs.readFileSync(PROGRAMS, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  all[version()] = { ...all[version()], ...entry };
  fs.writeFileSync(PROGRAMS, `${JSON.stringify(all, null, 2)}\n`);
  console.log(`Radon Player ${version()} is in ${path.relative(ROOT, DIST)}, and its entry is in ${path.relative(ROOT, PROGRAMS)}.`);
}

module.exports = { ROOT, PLAYER, DIST, PROGRAMS, version };

if (require.main === module) {
  try { main(); } catch (error) { console.error(error.message); process.exit(1); }
}
