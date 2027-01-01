# Radon (rbx2017)

Radon, formerly rbx2017: a launcher, web server and hosting tools for playing
a 2017-era Roblox client (RobloxPlayerBeta 0.299 / RCCService 0.300)
together over Tailscale. The website is [www.rbx2017.com](https://www.rbx2017.com).

- **Radon Player** (`Player/`, C++): the players' launcher and client in one
  program, styled like the 2017 Roblox website,
  with sign-in (accounts on your server, or play as a guest), Home with your avatar, friends, recently played and
  online games, a 3D avatar editor (hats, faces, clothes, packages and body
  colors from the Roblox catalog, and saved outfits), People (find players,
  profiles with a bio, friends and which game they are in, join them), a
  loading screen, menu music and controller support. Joins games and opens Roblox Studio (on Linux too, under
  Wine; both programs know the server by its public names,
  `Webserver/node/lib/addresses.js`), hosts games, runs the web server, and converts places. The
  website's Play starts the game client straight from the launcher, and
  Play a file plays an `.rbxl` or `.rbxlx` on a game server on your own PC
  (offline play, `Launcher/offline.js`).
- **Web server** (`Webserver/node/`, Node.js, no dependencies): accounts,
  guests, friends and each account's avatar, assets
  (with mesh conversion, thumbnails and `rbxgameasset://` names),
  DataStore saves, the chat filter, LuaWebService (group and friend checks),
  join scripts, the game list and the place library.
- **Always-on server** (`Webserver/node/dedicated.js`, `startServer.bat`):
  runs every online game from the place library, restarts crashed or stuck
  games, restarts daily after saving players, and is managed in a browser
  at `http://<server>/manage` by its host (upload games, which get
  permanent place IDs, turn them on or off, update, rename, delete). The
  page needs the host key.
- **Place converter** (`Webserver/node/convert-place.js`): makes places saved
  by a newer Roblox Studio load in the 2017 engine.
- **SpecialService** (`Webserver/node/lib/specialservice/`): Luau, newer
  functions and newer objects in a game's scripts. One switch per game, in
  Studio (PLUGINS) or on Develop.
- **RCC fixes in memory** (`patch-rcc-*.ps1`): local place authorization,
  and http addresses for LuaWebService. `RCCService.exe` on disk is never
  changed.

## What is not in this repository

Git tracks only this project's own code (see `.gitignore`, an allow-list).
These come from the original RobloxClient bundle and stay local:

| Folder / file | What it is |
| --- | --- |
| `Client/` | the 2017 game client (Roblox's) |
| `Server/` | RCCService and its content, including `Server/content/place.rbxlx` |
| `Webserver/www/`, `Webserver/bin/` | the bundle's web root (templates the web server serves) and its HTTPS certificate |
| `Launcher/renderer/roblox-logo.png` | the old logo (the launcher shows text without it) |
| `config/menu-music.mp3` | optional menu music |
| `Webserver/node/art/` | Roblox's own badge icons and Robux sign (`lib/art.js`); without them the pages draw their own |

Never commit keys or personal files: `config/host-key.txt`,
`config/roblox-api-key.txt`, `cache/.roblosecurity`, `config/client.json`,
`config/host.json`, `config/session.json`, or anything under
`Webserver/node/data/` (saves, accounts and avatars).

The launcher's 3D avatar uses [three.js](https://threejs.org/) r149 (MIT,
`Launcher/renderer/vendor/`).

## Players: Setup.exe

The program is its own installer. It installs per user (no administrator
rights), lets the player pick a folder, adds shortcuts for Radon Player and
Radon Studio, and an entry in Apps & features. One file runs on Windows 7 to
11; on Linux it is one AppImage.

| | `Radon-Setup-<version>.exe` | `Radon-Setup-Full-<version>.exe` |
| --- | --- | --- |
| Build | `node tools/build-player.js` | the same with `--game <downloads folder>` |
| Size | about 6 MB | about 70 MB |
| Game client | downloaded on first run from your server | inside |
| Share on | GitHub Releases | privately only (it contains Roblox's client) |

The first time, the small one asks for your server's address and downloads the
game files from it (about 85 MB, checked against their SHA-256). When the server
has newer game files, the launcher gets them before the next game.

Setup also asks how to install: with the launcher, or **standalone**, which puts
only the player and Studio in the Start menu. Games then start from the website's
Play button. Settings > Storage changes it later.

The server hands out the game files once you build them (and again whenever
`Client/` changes):

```
python tools/build-client-files.py
```

This writes `downloads/game-files.zip` and `.json`, which the web server
serves at `/download/game-files.zip` and `tools/build-server-package.py`
includes in the server package.

Building needs Visual Studio 2022 with C++ for Windows, and for Linux a
"Debian" system in WSL with cmake, ninja, g++ and the X11, freetype and
fontconfig headers (`tools/linux/build-player.sh` names them):

```
node tools/build-player.js           # both, into Player/build/release/
node tools/build-player.js windows   # only that one (or: linux)
```

The version is in `Player/version.txt`. The build also writes the version's
SHA-256 into `Webserver/node/lib/programs.json`: the server turns away a
program of a version it knows that is not that file, so **update the server
before you release**. Style sheets, icons and languages come from `Launcher/`
(`Player/tools/assets.js`); how the program is put together is in
[Player/DESIGN.md](Player/DESIGN.md).

Windows 7 players still get `Radon-Setup-Win7-<version>.exe`, which is the
same file under the old name, and update from `win7.yml`; every release
carries both (`tools/publish-release.js` checks).

The installers are not code-signed, so Windows SmartScreen may say "Windows
protected your PC": choose **More info > Run anyway**. Installing over an
older version, the Electron launcher included, keeps each player's settings
(server address, sign-in), cache and downloaded game files.

The Electron launcher (`Launcher/`) is no longer given to players. It stays as
the host's tool (Host a Game, Web Server, Setup checks, Convert a Place File):
`cd Launcher && npm install && npm start`.

Players also need [Tailscale](https://tailscale.com/download), signed in to
your tailnet.

## The always-on server: RobloxServer.zip

```
cd Launcher && npm run package && cd ..
python tools/build-server-package.py
```

This makes `share/RobloxServer.zip` from this folder's server files, the
saves in `Webserver/node/data` and `packaging/server/` (its README and
default settings), leaving out keys and personal settings. Setup on the
server PC is in `packaging/server/README-SERVER.txt`.

Server updates: always-on servers update their own program files
(`Webserver/node/lib/updates.js`, `Webserver/node/apply-update.js`), never
their data. Packages are signed with `config/update-signing-key.pem`, which
exists only on the developer's PC; keep a backup of it, since servers accept
only updates signed with it.

```
node tools/build-server-update.js public                 # the committed server code
node tools/publish-server-update.js share/RobloxServer-update-<build>.rbxupd
node tools/build-server-update.js private Server/appearance-hook.lua downloads   # never published
```

A public update goes out as a GitHub pre-release (`server-<build>`): servers
find it within a few hours and install it once nobody is playing; launchers
ignore pre-releases. A private update is uploaded on the server's `/manage`
page ("Server" > "Install an update file"). `--exe` also makes a
`RobloxServer-Update-<build>.exe` that installs the same files on the server
PC without `/manage`, for servers set up before the updater.

To move a running server to another PC with everything it has (games,
saves, accounts, avatars, friends, keys), `python tools/build-server-installer.py`
makes `share/RobloxServer-Setup-<date>.exe`, an installer that also sets
Windows up for the server (`packaging/server/setup-server.ps1`). It contains
the accounts and keys, so it is never published. Players' launchers follow
the move through `config/moved.json` on the old server ("Moving this server to
another PC" in README-SERVER.txt). The host posts announcements to every
launcher from the server's `/manage` page; `announcements.json` in this
repository's main branch, if present, reaches every launcher too, even while
a server is down:

```json
{ "announcements": [{ "id": "2026-11-move", "title": "Server moving", "text": "...",
  "level": "important", "postedAt": "2026-11-13T18:00:00Z", "expiresAt": "2026-11-20T00:00:00Z" }] }
```

## The launcher's pages

Radon Player has its pages built in (`Player/src/pages/`); changes to them
reach players with a new version. Electron launchers up to 3.1.0 show the
newest pages their server has, from `Launcher/renderer/`. `tools/build-server-update.js` packs and signs them
(`tools/build-launcher-ui.js`). Pages that need something new from the
launcher's own code raise `bridge` in `Launcher/preload.js` and
`Launcher/interface.js`; older launchers then keep the pages they have.

## Languages

The website and the launcher come in English, Spanish, Portuguese, French,
German, Polish, Russian, Turkish and Indonesian. Texts stand in the pages in
English, in `T('...')`; the other languages are in `js/lang/<code>.js`, the same
files in `site/public/js/` and `Launcher/renderer/`. `node
tools/language-tests.js` lists every text that has no translation yet.

## Development

- Radon Player: `node tools/build-player.js`; its tests are in `Player/test/`
- Electron launcher (host's tools): `cd Launcher && npm install && npm start`
- Web server alone: `node Webserver/node/server.js` (or `startWeb.bat`)
- Settings and how everything fits together: `config/README.txt`
- Project goals: `Requirements.txt`
