'use strict';

// How this copy is installed: with the launcher's window, or "standalone":
// Radon Player and Radon Studio in the Start menu, as Roblox was in 2017. The
// installer asks (build/installer.nsh), Settings > Storage changes it. Kept in
// config\install.ini, which updates keep and the installer can read:
//
//   [install]
//   mode=standalone
//
//   const install = require('./installmode')({ file, exe, startMenu, desktop, studioIcon, shell, appId })
//   install.mode()              'launcher' | 'standalone'
//   install.set('standalone')   also puts the shortcuts right
//   installmode.actionIn(argv)  what a shortcut asks for: 'player' | 'studio' | 'settings' | null

const fs = require('fs');
const path = require('path');

const MODES = ['launcher', 'standalone'];
const PLAYER = 'Radon Player.lnk';
const STUDIO = 'Radon Studio.lnk';

function readMode(file) {
  try {
    const found = /^\s*mode\s*=\s*(\w+)\s*$/im.exec(fs.readFileSync(file, 'latin1'));
    return found && MODES.includes(found[1].toLowerCase()) ? found[1].toLowerCase() : 'launcher';
  } catch (error) {
    return 'launcher';
  }
}

module.exports = function installMode({ file, exe = '', startMenu = '', desktop = '', studioIcon = '', shell = null, appId = '', log = () => {} }) {
  // The same as the installer makes them. A desktop shortcut only when there is one.
  function shortcuts(mode) {
    if (!shell || !startMenu) return;
    const player = { target: exe, args: mode === 'standalone' ? '--player' : '', cwd: path.dirname(exe), icon: exe, iconIndex: 0, description: 'Play on the 2017 client.', appUserModelId: appId };
    const write = (link, options, always) => {
      const there = fs.existsSync(link);
      if (!there && !always) return;
      if (!shell.writeShortcutLink(link, there ? 'replace' : 'create', options)) log(`Could not write the shortcut ${path.basename(link)}.`);
    };
    write(path.join(startMenu, PLAYER), player, true);
    if (desktop) write(path.join(desktop, PLAYER), player, false);
    const studio = path.join(startMenu, STUDIO);
    if (mode === 'standalone') write(studio, Object.assign({}, player, { args: '--studio', icon: studioIcon || exe, description: 'Make games with the 2017 Studio.' }), true);
    else fs.rmSync(studio, { force: true });
  }

  return {
    mode: () => readMode(file),
    set(mode) {
      if (!MODES.includes(mode)) throw new Error('Unknown way to install.');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `[install]\r\nmode=${mode}\r\n`);
      try { shortcuts(mode); } catch (error) { log(`Could not change the shortcuts: ${error.message}`); }
      return mode;
    },
  };
};

module.exports.MODES = MODES;
module.exports.readMode = readMode;
module.exports.actionIn = (argv) => ['player', 'studio', 'settings'].find((name) => (argv || []).includes(`--${name}`)) || null;
