'use strict';

// Makes the files of a release from the built programs, and prints the entry
// for Webserver/node/lib/programs.json, which the server checks players'
// programs against.
//
//   node Player/tools/package.js --out <folder> [--windows <radon.exe>] [--linux <radon>]
//        [--game <downloads folder>]
//
// Windows: Radon-Setup-<v>.exe (the program is its own installer), the same
// file as Radon-Setup-Win7-<v>.exe (the site and the launchers up to 3.1 on
// Windows 7 look for that name), latest.yml and win7.yml. With --game also
// Radon-Setup-Full-<v>.exe with the game files inside (game-files.json and
// its package): that one holds Roblox's client and must never be published.
// Linux: Radon-Linux-<v>.AppImage and latest-linux.yml.
//
// The entry has only what the program never writes itself: itself.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const args = {}; for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const version = fs.readFileSync(path.join(__dirname, '..', 'version.txt'), 'utf8').trim();
const out = args.out; if (!out || !(args.windows || args.linux)) { console.error('node Player/tools/package.js --out <folder> [--windows <radon.exe>] [--linux <radon>] [--game <downloads folder>]'); process.exit(2); }
const hash = (b, kind = 'sha256', as = 'hex') => crypto.createHash(kind).update(b).digest(as);
fs.mkdirSync(out, { recursive: true });

// What electron-updater reads, and our own updater after it.
function yml(name, file, bytes) {
  const sha512 = hash(bytes, 'sha512', 'base64');
  fs.writeFileSync(path.join(out, name), `version: ${version}\nfiles:\n  - url: ${file}\n    sha512: ${sha512}\n    size: ${bytes.length}\npath: ${file}\nsha512: ${sha512}\nreleaseDate: '${new Date().toISOString()}'\n`);
}
function check(bytes, kind) {
  const ok = kind === 'windows' ? bytes.subarray(0, 2).toString('latin1') === 'MZ' : bytes.subarray(0, 4).toString('latin1') === '\x7fELF'; if (!ok) throw new Error(`The ${kind} program is not one.`);
  if (bytes.subarray(-8).toString('latin1') === 'RADONPKG') throw new Error(`The ${kind} program is an installer already.`);
  if (!args.test) for (const word of ['RADON_DRIVE', 'RADON_TEST_OPEN']) if (bytes.includes(word)) throw new Error(`The ${kind} program is a test build.`);
  if (!bytes.includes(version)) throw new Error(`The ${kind} program is not version ${version}.`);
}
// <program><game files or nothing><JSON><its length, 4 bytes>RADONPKG (src/setup/win_setup.cpp)
function installer(file, program, pack, manifest) {
  const about = Buffer.from(JSON.stringify({ version, program: hash(program), pack: pack ? fs.statSync(pack).size : 0, ...(manifest ? { manifest } : {}) })); const length = Buffer.alloc(4); length.writeUInt32LE(about.length);
  const f = fs.openSync(path.join(out, file), 'w'); fs.writeSync(f, program);
  if (pack) { const from = fs.openSync(pack, 'r'), b = Buffer.alloc(1 << 22); for (let n; (n = fs.readSync(from, b, 0, b.length, null)) > 0;) fs.writeSync(f, b, 0, n); fs.closeSync(from); }
  fs.writeSync(f, Buffer.concat([about, length, Buffer.from('RADONPKG')])); fs.closeSync(f);
}

const entry = {};
if (args.windows) {
  const program = fs.readFileSync(args.windows); check(program, 'windows'); const name = `Radon-Setup-${version}.exe`, seven = `Radon-Setup-Win7-${version}.exe`;
  installer(name, program); const bytes = fs.readFileSync(path.join(out, name)); fs.writeFileSync(path.join(out, seven), bytes); yml('latest.yml', name, bytes); yml('win7.yml', seven, bytes); entry.windows = { 'RobloxClient Launcher.exe': hash(program) };
  if (args.game) { const manifest = JSON.parse(fs.readFileSync(path.join(args.game, 'game-files.json'), 'utf8')); if (!manifest.package || !/\.tar\.zst$/.test(manifest.package.file)) throw new Error('game-files.json has no .tar.zst package.'); const pack = path.join(args.game, manifest.package.file); if (hash(fs.readFileSync(pack)) !== manifest.package.sha256) throw new Error('The game files are not the ones in game-files.json.'); installer(`Radon-Setup-Full-${version}.exe`, program, pack, { ...manifest, deltas: {} }); }
}
if (args.linux) {
  const program = fs.readFileSync(args.linux); check(program, 'linux'); const name = `Radon-Linux-${version}.AppImage`; fs.writeFileSync(path.join(out, name), program, { mode: 0o755 }); yml('latest-linux.yml', name, program); entry.linux = { radon: hash(program) };
}
for (const f of fs.readdirSync(out)) console.error(`${f}  ${fs.statSync(path.join(out, f)).size}`);
console.log(JSON.stringify({ [version]: entry }, null, 2));
