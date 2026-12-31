'use strict';

// The launcher on Linux (npm run dist:linux: an AppImage). An AppImage runs
// from a read-only image, so the RobloxClient folder (game files, settings,
// the client's Wine prefix) is ~/.local/share/rbx2017 instead of the app's
// own folder: the server code the launcher runs (Webserver/node, packed next
// to the app like on Windows) is copied there when the launcher version
// changes. The game itself runs under Wine (Webserver/node/lib/clientwine.js).

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LINK_DESKTOP_FILE = 'rbx2017-launcher.desktop';
const STUDIO_DESKTOP_FILE = 'rbx2017-studio.desktop';

function dataHome() {
  return process.env.XDG_DATA_HOME && path.isAbsolute(process.env.XDG_DATA_HOME)
    ? process.env.XDG_DATA_HOME
    : path.join(os.homedir(), '.local', 'share');
}

// What is left of Webserver/node when its code is replaced: what the
// launcher wrote there itself.
const KEEP = new Set(['data', 'logs']);

// The RobloxClient folder, with the server code from appDir (the folder next
// to the launcher's program) in place for this version.
function prepareRoot(appDir, version) {
  const root = path.join(dataHome(), 'rbx2017');
  const stamp = path.join(root, 'config', 'launcher-files.json');
  let current = null;
  try { current = JSON.parse(fs.readFileSync(stamp, 'utf8')).version; } catch (error) { /* first start */ }
  const node = path.join(root, 'Webserver', 'node');
  if (current === version && fs.existsSync(path.join(node, 'lib'))) return root;
  const from = path.join(appDir, 'Webserver', 'node');
  if (!fs.existsSync(path.join(from, 'lib'))) throw new Error(`the launcher's server files are missing (${from})`);
  fs.mkdirSync(node, { recursive: true });
  for (const name of fs.readdirSync(node)) {
    if (!KEEP.has(name)) fs.rmSync(path.join(node, name), { recursive: true, force: true });
  }
  fs.cpSync(from, node, {
    recursive: true,
    filter: (source) => {
      const relative = path.relative(from, source).split(path.sep);
      return !(relative.length && KEEP.has(relative[0])) && !source.endsWith('.pid');
    },
  });
  const readme = path.join(appDir, 'config', 'README.txt');
  fs.mkdirSync(path.dirname(stamp), { recursive: true });
  if (fs.existsSync(readme)) fs.copyFileSync(readme, path.join(root, 'config', 'README.txt'));
  fs.writeFileSync(stamp, `${JSON.stringify({ version }, null, 2)}\n`);
  return root;
}

// rbx2017:// links and a menu entry: a .desktop file for the AppImage (its
// path is $APPIMAGE) made the default for the link scheme. Only for the
// AppImage, and only rewritten when it changed. True when links work.
// standalone (installmode.js): Radon Studio is an entry of its own.
function registerLinks({ scheme, name, icon, root, standalone = false }) {
  const appImage = process.env.APPIMAGE;
  if (!appImage) return false;
  const apps = path.join(dataHome(), 'applications');
  const file = path.join(apps, LINK_DESKTOP_FILE);
  let iconPath = '';
  if (icon && fs.existsSync(icon)) {
    iconPath = path.join(root, 'launcher-icon.png');
    try { fs.copyFileSync(icon, iconPath); } catch (error) { iconPath = ''; }
  }
  const quoted = `"${appImage.replace(/(["`$\\])/g, '\\$1')}"`;
  const text = [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${name}`,
    'Comment=Play Radon games',
    `Exec=${quoted} %U`,
    ...(iconPath ? [`Icon=${iconPath}`] : []),
    'Terminal=false',
    'Categories=Game;',
    `MimeType=x-scheme-handler/${scheme};`,
    ...(standalone ? ['Actions=settings;', '', '[Desktop Action settings]', 'Name=Settings', `Exec=${quoted} --settings`] : []),
    '',
  ].join('\n');
  const studio = path.join(apps, STUDIO_DESKTOP_FILE);
  if (standalone) {
    fs.mkdirSync(apps, { recursive: true });
    fs.writeFileSync(studio, ['[Desktop Entry]', 'Type=Application', 'Name=Radon Studio', 'Comment=Make games with the 2017 Studio', `Exec=${quoted} --studio`,
      ...(iconPath ? [`Icon=${iconPath}`] : []), 'Terminal=false', 'Categories=Game;Development;', ''].join('\n'));
  } else fs.rmSync(studio, { force: true });
  let same = false;
  try { same = fs.readFileSync(file, 'utf8') === text; } catch (error) { /* not there yet */ }
  if (!same) {
    fs.mkdirSync(apps, { recursive: true });
    fs.writeFileSync(file, text);
    spawnSync('update-desktop-database', [apps], { stdio: 'ignore', timeout: 15000 });
  }
  const result = spawnSync('xdg-mime', ['default', LINK_DESKTOP_FILE, `x-scheme-handler/${scheme}`], { stdio: 'ignore', timeout: 15000 });
  return result.status === 0;
}

module.exports = { prepareRoot, registerLinks };
