'use strict';

// Packs the launcher's pages (Launcher/renderer) into the signed bundle a server
// hands to launchers (Webserver/node/lib/launcherui.js). Server updates and the
// server packages take it from here by themselves; on its own:
//
//   node tools/build-launcher-ui.js <file> [--committed] [--unsigned]
//       --committed  as in the last commit, not as on disk
//       --unsigned   without the key; only a launcher on the same PC takes it
//
// Signs with config/update-signing-key.pem, like server updates.

const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.dirname(__dirname);
const { pack, fits } = require(path.join(ROOT, 'Webserver', 'node', 'lib', 'launcherui.js'));
const { uiStamp } = require(path.join(ROOT, 'Launcher', 'build', 'ui-stamp.js'));
const PAGES = 'Launcher/renderer';
const KEY_FILE = path.join(ROOT, 'config', 'update-signing-key.pem');
const TARGET = 'Webserver/node/launcherui/ui.bundle';

// Only what git knows (or would take): no logo or notes that lie about there.
function uiBundle({ committed = false, key = null } = {}) {
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, maxBuffer: 64 * 1048576, windowsHide: true });
  const names = (committed ? git('ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', PAGES) : git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', PAGES))
    .toString('utf8').split('\0').filter(Boolean).filter((name) => fits(name.slice(PAGES.length + 1)))
    .filter((name) => committed || fs.existsSync(path.join(ROOT, name)));
  const files = names.map((name) => ({ path: name.slice(PAGES.length + 1), data: committed ? git('cat-file', 'blob', `HEAD:${name}`) : fs.readFileSync(path.join(ROOT, name)) }));
  const build = uiStamp(ROOT, { committed });
  return { build, files: files.length, data: pack({ build, files, privateKey: key }) };
}

function main() {
  const args = process.argv.slice(2);
  const out = args.find((arg) => !arg.startsWith('--'));
  if (!out) { console.error('Usage: node tools/build-launcher-ui.js <file> [--committed] [--unsigned]'); process.exit(1); }
  const unsigned = args.includes('--unsigned');
  if (!unsigned && !fs.existsSync(KEY_FILE)) { console.error('No signing key (config/update-signing-key.pem): launchers would refuse these pages.'); process.exit(1); }
  const made = uiBundle({ committed: args.includes('--committed'), key: unsigned ? null : crypto.createPrivateKey(fs.readFileSync(KEY_FILE)) });
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, made.data);
  console.log(`${out}: launcher pages ${made.build}, ${made.files} files, ${Math.round(made.data.length / 1024)} KB${unsigned ? ', not signed' : ''}`);
}

module.exports = { uiBundle, TARGET };
if (require.main === module) main();
