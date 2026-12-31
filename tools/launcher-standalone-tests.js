'use strict';

// More of tools/launcher-tests.js, which runs these: Radon without the
// launcher's window (Launcher/installmode.js, Launcher/standalone.js).

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const LAUNCHER = path.join(__dirname, '..', 'Launcher');
const installMode = require(path.join(LAUNCHER, 'installmode.js'));
const bootstrapper = require(path.join(LAUNCHER, 'bootstrapper.js'));

module.exports = ({ test, folder }) => {
  test('how it is installed: the installer\'s file, the shortcuts, and what a shortcut asks for', () => {
    const dir = folder({ 'menu/Radon Player.lnk': 'old', 'program/x': '' });
    const file = path.join(dir, 'config', 'install.ini');
    const written = [];
    const shell = { writeShortcutLink: (link, how, options) => { written.push([path.relative(dir, link).replace(/\\/g, '/'), how, options.args]); fs.writeFileSync(link, options.args); return true; } };
    const install = installMode({ file, exe: path.join(dir, 'program', 'Radon.exe'), startMenu: path.join(dir, 'menu'), desktop: path.join(dir, 'desk'), shell, appId: 'x' });
    assert.strictEqual(install.mode(), 'launcher');
    install.set('standalone');
    assert.strictEqual(fs.readFileSync(file, 'latin1'), '[install]\r\nmode=standalone\r\n');
    assert.strictEqual(install.mode(), 'standalone');
    // No desktop shortcut was there, so none is made.
    assert.deepStrictEqual(written.splice(0), [['menu/Radon Player.lnk', 'replace', '--player'], ['menu/Radon Studio.lnk', 'create', '--studio']]);
    install.set('launcher');
    assert.deepStrictEqual(written.splice(0), [['menu/Radon Player.lnk', 'replace', '']]);
    assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'menu')), ['Radon Player.lnk']);
    assert.throws(() => install.set('something'), /Unknown/);
    // As the installer's WriteINIStr leaves it, and damaged.
    for (const [text, mode] of [['[install]\r\nmode=standalone\r\n', 'standalone'], ['[install]\nMode = Standalone', 'standalone'], ['mode=other', 'launcher'], ['', 'launcher']]) {
      fs.writeFileSync(file, text);
      assert.strictEqual(installMode.readMode(file), mode, text);
    }
    assert.deepStrictEqual([['x.exe', '--player'], ['x.exe', '--studio'], ['--settings'], ['x.exe', '--updated'], ['x.exe', 'rbx2017://x'], undefined].map(installMode.actionIn), ['player', 'studio', 'settings', null, null, null]);
  });

  function kit({ found = { state: 'current', installed: '1' }, download, running = false, open } = {}) {
    const did = [];
    const handlers = {};
    const views = [];
    const picks = [];
    const ui = {
      show: (view) => views.push(view.text), lock: () => did.push('lock'), close: () => did.push('close'), onCancel: () => () => {}, guard: (work) => work, cancelled: () => false,
      ask: async (question) => { views.push(question.buttons.map((button) => button.label).join('/')); return picks.shift(); },
    };
    const alone = require(path.join(LAUNCHER, 'standalone.js'))({
      BrowserWindow: class { }, app: {}, site: 'https://site.test', log: (line) => did.push(line), openPage: async (url) => { did.push(url); },
      ipcMain: { handle: (name, run) => { handlers[name] = run; } }, dialog: { showMessageBox: async (box) => { did.push(`${box.message} ${box.detail}`); } },
      bootstrapper: Object.assign({}, bootstrapper, { open: () => ui }),
      studio: {
        files: () => ({ isBusy: () => false, check: async () => found, intact: () => found.intact !== false, download: download || (async () => { did.push('download'); }), cancel() {} }),
        url: () => 'https://server.test', running: async () => running, open: open || (async () => { did.push('open'); }), onProgress: () => () => did.push('progress off'),
      },
      settings: { get: () => ({ a: 1 }), set: (change) => change, openLog() {} },
    });
    return { alone, did, handlers, views, picks };
  }

  test('standalone: Radon Player opens the website, its settings answer only their own window', async () => {
    const { alone, did, handlers } = kit();
    await alone.run('player');
    await alone.run(null); // a pinned shortcut without arguments
    await alone.page('/games/12');
    assert.deepStrictEqual(did, ['https://site.test/games', 'https://site.test/games', 'https://site.test/games/12']);
    assert.strictEqual(alone.busy(), false);
    assert.strictEqual(handlers['standalone:get']({ sender: {} }), null);
    assert.throws(() => handlers['standalone:set']({ sender: {} }, { mode: 'launcher' }), /Not from here/);
  });

  test('standalone: Radon Studio is brought up to date first, and can be opened without the update', async () => {
    const late = setTimeout;
    global.setTimeout = (run, ms, ...more) => late(run, ms > 1000 ? 1 : ms, ...more);
    try {
      let now = kit({ found: { state: 'outdated', installed: '1', available: '2', size: 5e6, intact: true } });
      await now.alone.run('studio');
      assert.deepStrictEqual(now.did.filter((step) => /^(download|open|close|lock)$/.test(step)), ['download', 'lock', 'open', 'close']);
      assert.ok(now.views.includes('Getting Radon Studio...') && now.views[now.views.length - 1] === 'Starting Radon Studio...', now.views.join('|'));
      assert.strictEqual(now.alone.busy(), false);

      now = kit({ found: { state: 'unknown', installed: '1', error: 'No answer', intact: true } });
      now.picks.push('anyway');
      await now.alone.run('studio');
      assert.ok(now.views.includes('Try again/Open anyway'), now.views.join('|'));
      assert.ok(now.did.includes('open') && !now.did.includes('download'));

      now = kit({ found: { state: 'unknown', installed: '1', error: 'No answer', intact: true } });
      now.picks.push('cancel');
      await now.alone.run('studio');
      assert.ok(!now.did.includes('open') && !now.did.some((step) => /Could not open/.test(step)));

      // Open already: nothing is replaced under it.
      now = kit({ running: true, found: { state: 'outdated', installed: '1', available: '2', size: 1 } });
      await now.alone.run('studio');
      assert.ok(now.did.includes('open') && !now.did.includes('download'));

      now = kit({ open: async () => { throw new Error('No Wine.'); } });
      await now.alone.run('studio');
      assert.ok(now.did.includes('Could not open Studio. No Wine.'));
      assert.strictEqual(now.alone.busy(), false);
    } finally {
      global.setTimeout = late;
    }
  });

  test('a player folder Windows cannot name is no reason not to start', () => {
    const folderOf = require(path.join(LAUNCHER, 'folders.js'));
    const app = { getPath: (name) => { if (name === 'desktop') throw new Error("Failed to get 'desktop' path"); return `C:\\${name}`; } };
    assert.strictEqual(folderOf(app, 'desktop'), '');
    assert.strictEqual(folderOf(app, 'documents'), 'C:\\documents');
    const packed = JSON.parse(fs.readFileSync(path.join(LAUNCHER, 'package.json'), 'utf8')).build.files;
    const tracked = fs.readFileSync(path.join(__dirname, '..', '.gitignore'), 'utf8').split(/\r?\n/);
    for (const name of fs.readdirSync(LAUNCHER).filter((one) => one.endsWith('.js'))) {
      assert.ok(!/getPath\('(desktop|documents|downloads|music|pictures|videos)'\)/.test(fs.readFileSync(path.join(LAUNCHER, name), 'utf8')), name);
      assert.ok(tracked.includes(`!/Launcher/${name}`), `${name} is ignored by git`);
      assert.ok(name.startsWith('linux') || packed.includes(name), `${name} is not packed`); // tools/linux/build-launcher.sh adds those
    }
  });

  test('standalone on Linux: Radon Studio is an entry of its own, and goes again', () => {
    const dir = folder({ 'x.AppImage': '' });
    const run = (standalone) => spawnSync(process.execPath, ['-e', `require(${JSON.stringify(path.join(LAUNCHER, 'linux.js'))}).registerLinks({ scheme: 'radon-test', name: 'Radon Player', root: ${JSON.stringify(dir)}, standalone: ${standalone} })`],
      { env: Object.assign({}, process.env, { APPIMAGE: '/home/x/Radon $1.AppImage', XDG_DATA_HOME: path.join(dir, 'share'), PATH: dir }), encoding: 'utf8' });
    const apps = path.join(dir, 'share', 'applications');
    assert.strictEqual(run(true).status, 0);
    const studio = fs.readFileSync(path.join(apps, 'rbx2017-studio.desktop'), 'utf8');
    assert.ok(studio.includes('Name=Radon Studio\n') && studio.includes('Exec="/home/x/Radon \\$1.AppImage" --studio\n'), studio);
    assert.ok(/Actions=settings;\n\n\[Desktop Action settings\]\nName=Settings\nExec=".*" --settings\n$/.test(fs.readFileSync(path.join(apps, 'rbx2017-launcher.desktop'), 'utf8')));
    assert.strictEqual(run(false).status, 0);
    assert.deepStrictEqual(fs.readdirSync(apps), ['rbx2017-launcher.desktop']);
    assert.ok(!fs.readFileSync(path.join(apps, 'rbx2017-launcher.desktop'), 'utf8').includes('Actions'));
  });
};
