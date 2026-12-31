// The Linux launcher (npm run dist:linux, on Linux: in WSL works): an
// AppImage for 64-bit Linux. It plays only, with the 2017 client under Wine
// (Webserver/node/lib/clientwine.js); its game files go to
// ~/.local/share/rbx2017 (linux.js). Installed AppImages update from
// latest-linux.yml in the newest release, like the Windows builds from
// latest.yml and win7.yml.

const { electronDist, win, nsis, ...base } = require('../package.json').build;

module.exports = {
  ...base,
  files: [...base.files, 'linux.js', 'linuxstudio.js'],
  extraFiles: base.extraFiles.filter((entry) => entry.to !== 'studio.ico'),
  extraResources: [{ from: 'build/icon.png', to: 'icon.png' }],
  linux: {
    target: [{ target: 'AppImage', arch: ['x64'] }],
    icon: 'build/icon.png',
    category: 'Game',
    executableName: 'rbx2017-launcher',
    synopsis: 'Play Radon games',
    artifactName: 'Radon-Linux-${version}.${ext}',
  },
};
