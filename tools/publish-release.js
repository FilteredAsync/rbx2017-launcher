'use strict';

// Publishes the players' program as a GitHub release that installed ones
// update to on their own.
//
//   node tools/build-player.js
//   node tools/publish-release.js                  notes from Launcher/changelog.json
//   node tools/publish-release.js --notes notes.md
//
// Uploads what tools/build-player.js made (the installer, the same one under
// the name Windows 7 copies up to 3.1 look for, the Linux file, and the three
// .yml files installed copies read) to a new release v<version>, using the
// GitHub CLI (gh). Raise Player/version.txt for each release and add its
// entry at the top of Launcher/changelog.json. The server update with the
// version's entry in Webserver/node/lib/programs.json goes out first.
// Never upload the full installer: it contains Roblox's client.
// tools/schedule-release.js uses the same checks for releases that go out later.

const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.dirname(__dirname);
const { DIST, PROGRAMS, version: launcherVersion } = require('./build-player.js');
const CHANGELOG = path.join(ROOT, 'Launcher', 'changelog.json');
const BUILD = 'node tools/build-player.js';

// Installed copies update from their own .yml in the newest release, so all
// three must be in every one. win7.yml is for copies up to 3.1 on Windows 7,
// 8 and 8.1; the file it names is the same program.
const BUILDS = [
  { setup: (version) => `Radon-Setup-${version}.exe`, yml: 'latest.yml', system: 'windows', file: 'RobloxClient Launcher.exe' },
  { setup: (version) => `Radon-Setup-Win7-${version}.exe`, yml: 'win7.yml', system: 'windows', file: 'RobloxClient Launcher.exe' },
  { setup: (version) => `Radon-Linux-${version}.AppImage`, yml: 'latest-linux.yml', system: 'linux', file: 'radon' },
];

const hash = (data, kind = 'sha256', as = 'hex') => crypto.createHash(kind).update(data).digest(as);

// The program inside an installer: <program><nothing><JSON><its length, 4 bytes>RADONPKG (Player/tools/package.js).
function programIn(data, name) {
  if (data.subarray(-8).toString('latin1') !== 'RADONPKG') return data;
  const length = data.readUInt32LE(data.length - 12);
  const about = JSON.parse(data.subarray(data.length - 12 - length, data.length - 12).toString('utf8'));
  if (about.pack) throw new Error(`${name} has game files inside. It must never be published.`);
  return data.subarray(0, data.length - 12 - length);
}

// The built files for the version in Player/version.txt -> { version, tag, files }, or throws why not.
function checkBuild(version = launcherVersion()) {
  const files = [];
  let known = {};
  try { known = JSON.parse(fs.readFileSync(PROGRAMS, 'utf8'))[version] || {}; } catch { /* said below */ }
  for (const build of BUILDS) {
    const name = build.setup(version);
    const setup = path.join(DIST, name);
    const yml = path.join(DIST, build.yml);
    for (const file of [setup, yml]) {
      if (!fs.existsSync(file)) throw new Error(`Missing ${path.relative(ROOT, file)}: run "${BUILD}" first.`);
    }
    const text = fs.readFileSync(yml, 'utf8');
    const line = (key, value) => text.split(/\r?\n/).includes(`${key}: ${value}`);
    if (!line('version', version)) throw new Error(`${build.yml} is not for version ${version}: run "${BUILD}" again.`);
    if (/Radon-Setup-Full/i.test(text)) throw new Error(`${build.yml} points at the full installer, which must never be published.`);
    if (!line('path', name)) throw new Error(`${build.yml} does not point at ${name}: run "${BUILD}" again.`);
    const data = fs.readFileSync(setup);
    if (!line('sha512', hash(data, 'sha512', 'base64'))) throw new Error(`${name} is not the file in ${build.yml}: run "${BUILD}" again.`);
    const program = programIn(data, name);
    checkAddress(program, name);
    if ((known[build.system] || {})[build.file] !== hash(program)) throw new Error(`Webserver/node/lib/programs.json has another ${build.system} program for ${version}: the server would turn this one away. Run "${BUILD}" again.`);
    files.push(setup, yml);
  }
  return { version, tag: `v${version}`, files };
}

// The program must carry the server's address, or players have to type it.
function checkAddress(program, name) {
  let address = '';
  try { address = fs.readFileSync(path.join(ROOT, 'Launcher', 'default-server.txt'), 'utf8').trim(); } catch { /* said below */ }
  if (!address) throw new Error('Launcher/default-server.txt is missing or empty.');
  if (!program.includes(address)) throw new Error(`${name} has no server address in it: run "${BUILD}" again.`);
}

// Release notes ("## title" and "- item" lines) from the version's entry in Launcher/changelog.json.
function changelogNotes(version) {
  let list;
  try {
    list = JSON.parse(fs.readFileSync(CHANGELOG, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read Launcher/changelog.json (${error.code === 'ENOENT' ? 'missing' : error.message}).`);
  }
  const entry = Array.isArray(list) ? list.find((item) => item && item.version === version) : null;
  const items = entry && Array.isArray(entry.items) ? entry.items.map((item) => String(item).trim()).filter(Boolean) : [];
  if (!entry || !String(entry.title || '').trim() || !items.length) {
    throw new Error(`Launcher/changelog.json has no entry for ${version}. Add one at the top: { "version": "${version}", "date": "YYYY-MM-DD", "title": "...", "items": ["..."] }`);
  }
  return `## ${String(entry.title).trim()}\n\n${items.map((item) => `- ${item}`).join('\n')}\n`;
}

// 'published', 'draft' (scheduled with tools/schedule-release.js) or null when there is no such release.
function releaseState(tag) {
  const result = spawnSync('gh', ['release', 'view', tag, '--json', 'isDraft'], { cwd: ROOT, encoding: 'utf8' });
  if (result.status !== 0) return null;
  try {
    return JSON.parse(result.stdout).isDraft ? 'draft' : 'published';
  } catch {
    return 'published';
  }
}

function main() {
  const notesAt = process.argv.indexOf('--notes');
  const notesFile = notesAt > 0 ? process.argv[notesAt + 1] : null;
  if (notesAt > 0 && (!notesFile || !fs.existsSync(notesFile))) {
    console.error('Usage: node tools/publish-release.js [--notes <release-notes.md>]   (without --notes: Launcher/changelog.json)');
    process.exit(2);
  }
  let build;
  let notesArgs;
  try {
    build = checkBuild();
    notesArgs = notesFile ? ['--notes-file', notesFile] : ['--notes', changelogNotes(build.version)];
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  const state = releaseState(build.tag);
  if (state === 'draft') {
    console.error(`Release ${build.tag} is already scheduled (a draft). It goes out by itself; to drop it, delete it on GitHub or run: gh release delete ${build.tag} --yes`);
    process.exit(1);
  }
  if (state) {
    console.error(`Release ${build.tag} already exists. Raise Player/version.txt.`);
    process.exit(1);
  }
  // --latest: installed copies and the website follow GitHub's
  // "Latest" release. Left to GitHub, 1.21.0 and 1.21.1 never became Latest,
  // so players stayed on 1.20.0 until 1.22.0.
  const result = spawnSync('gh', ['release', 'create', build.tag, ...build.files, '--title', `Radon Player ${build.version}`, ...notesArgs, '--target', 'main', '--latest'],
    { cwd: ROOT, stdio: 'inherit' });
  process.exit(result.status === null ? 1 : result.status);
}

module.exports = { ROOT, DIST, CHANGELOG, launcherVersion, checkBuild, changelogNotes, releaseState };

if (require.main === module) main();
