# Radon Player, the native program

One C++17 program for Windows 7 SP1 to 11 (32-bit) and Linux x86-64. It takes the place of `Launcher/` (Electron). No web engine, no Node, no PowerShell in it.

## Its parts

| Folder | What it does |
|---|---|
| `src/base` | text, JSON, files, hashes, zstd/tar/deflate/Brotli, P-256 check, regular expressions, sound decoders (WAV, Ogg Vorbis) |
| `src/net` | sockets, HTTP/1.1, TLS (SChannel on Windows, 1.2 and up, with root certificates of our own as a fallback; OpenSSL on Linux) |
| `src/ui` | the toolkit: a tree of nodes, CSS, layout, painting, text, pictures (PNG, JPEG, WebP, SVG), fonts that come with a theme, input |
| `src/plat` | windows, system dialogs, other programs, TLS, sound for each system (`win_*`, `lin_*`) |
| `src/app` | settings, sign-in, server calls, themes, languages, music, log reports, updates, the program's life |
| `src/pages` | the screens |
| `src/avatar` | the avatar editor's 3D view: a painter that works without a graphics card |
| `src/game` | game files, joining, the update window, the keeper process, graphics, Studio and its local way to the server on Windows 7 and 8, playing a file |
| `src/setup` | the installer: the program installs, updates and removes itself |
| `offline/` | the script for "Play a File"; it runs on the Node of the offline files, a separate download |
| `tools/` | `assets.js` packs texts, style sheets and icons into the program; `package.js` makes the files of a release and prints the entry for `programs.json` |
| `src/test`, `test/` | test builds only: a door for test scripts (`RADON_DRIVE`), checks, a stand-in game and a stand-in cheat |

The screens use today's style sheets (`theme-web.css`, `style.css`, `views.css`) through a CSS reader of our own, so the look and players' own themes carry over. `assets/native.css` has the few differences. The language files are converted while building, not typed again.

Third-party code: none is copied in. Loaded from the system at run time: SChannel, GDI, Media Foundation (MP3, M4A), on Linux OpenSSL, X11, FreeType, fontconfig, ALSA or Pulse. Fonts: Source Sans Pro comes with the game files and is not in this repository; before they are there, Segoe UI or Arial.

## Processes on Windows

1. The program: window, pages, downloads.
2. The keeper (`--keeper`): starts the game, holds the window between the launcher's and the game's, watches the game and talks to the server about it. A launcher that stands still does not stop the game, because the keeper's own window answers the game.

They talk in lines of JSON over the keeper's input and output. The game is in a job of the keeper's: when the keeper goes, the game goes.

## Another memory address at every start

Windows keeps one address for a program file until the PC restarts. Measured with client 0.300 (started suspended, ended before it ran):

| Way | Starts | Addresses | Same as the one before | Time for a start |
|---|---|---|---|---|
| nothing | 12 | 1 | 11 | - |
| a fresh copy of the file | 12 | 12 | 0 | 77 ms |
| **opening the file for writing first** | 400 | 197 | 0 | 5 ms |

The third one is used (`src/game/win_place.cpp`). Windows drops its kept image when somebody opens the file for writing. Nothing is written, so the server's file check, the firewall rule and the single-instance logic see the same file. While another game of the same file runs, opening fails and the address stays. On Windows 7 60 starts had 58 addresses, and 1 without it. Under Wine the program makes a copy of the file with another address in it instead.

## What the protection says, and the evidence for it

A false lock is worse than a missed cheat. `tampered` locks an account until an admin lifts it, so it needs one of these:

| Word | Evidence | What happens |
|---|---|---|
| `tampered` | The code of the keeper or the launcher in memory differs from the program file in more than one byte, and in the same way at two looks 12 seconds apart | game closes, account locked |
| `tampered` | One of the keeper's own two threads was ended by somebody else while the process lives | the same |
| `found` | As `Launcher/guard.js`: a foreign or unsigned DLL, names of known executors, a DLL hidden from the list, a thread in a block of 64 KB or more outside every DLL, changed game code, a debugger | game closes, kick, a sample is handed in (not for a debugger) |
| `lost` | The keeper was ended or crashed, a look failed, or another program suspended it for the third time | game closes, flag, no lock |
| noted only | Threads in small blocks, big blocks without a DLL, the game's process opened up by an administrator's program, an unsigned DLL under Program Files, a signature with an unknown root on Windows 7 | nothing |

Against false alarms: one changed byte is not enough (overlays and antivirus programs patch single functions); sleep and hibernation are not silence, because `end` is sent before and the looks start fresh after; a slow PC only makes looks later. The first two times somebody suspends the keeper, the launcher wakes it.

Not covered: a kernel driver that lies to us, and a changed program of ours that never says anything wrong. The second is what the server's `programs.json` and the silence rule are for.

The keeper starts the game without Windows' error window, or a crashed game would hang on for over a minute until the report is written. Closing the launcher while a game is open ends the process at once after saving, so a frozen game cannot hold it.

On Linux the game runs under Wine. The program looks at the game's and its own code there too, in a thread of its own instead of a keeper.

## Installer and updates

`Radon-Setup-<v>.exe` is the program with a mark at its end: `<program><game files or nothing><JSON><length>RADONPKG`. It takes the words electron-updater uses (`--updated /S --force-run`, `/D=`), finds the old folder in the registry, puts the new program in its place, removes only what the old launcher had installed, and keeps game files, settings and anything else in the folder.

The program updates itself from the same GitHub release: `latest.yml`, size and SHA-512 checked, downloads go on where they stopped.

On Linux, electron-updater swaps the file at `$APPIMAGE` without looking at its format. So the new Linux file is the plain program under the old name, `Radon-Linux-<v>.AppImage`.

## Moving over from Electron

`config/` (sign-in, server, form), themes, music and shaders are read where they are. Theme, language, volume and what was seen were in Chromium's storage, a LevelDB; `src/app/migrate.cpp` reads it once. Chromium's caches are deleted then.

## Everything a player has today

State: **seen** = tried in the program with the stated method; **written** = not tried; **look** = the screen was compared with today's launcher in pictures, its functions were not all tried; **part** = some of it is not tried, named beside it; **open** = missing.

Methods: *flow* = a script clicks through two running copies against a test server; *life* = starts, links, second starts on a hidden desktop; *guard* = made-up attacks against a stand-in game; *real* = client 0.300 with a real game server on the same PC; *win7* = a 32-bit Windows 7 SP1 without updates, one processor, 1 GB, no graphics driver; *px* = share of pixels far off today's launcher.

Compared in pictures, most pages are 0.15 to 0.9 % off, Home up to 6 % and the avatar editor 2.8 to 7 %.

### Window and pages

| Today | State | How |
|---|---|---|
| Sign up, log in, 2-step sign-in, backup codes, log out, guest | seen | flow |
| Home: greeting, friends with Join, ads, game rows, feed of news | seen | flow; Join from Home too |
| Games, search, sorts | seen | flow |
| Game page: pictures, votes, favorite, servers, store, private servers | seen | flow |
| Play, loading screen, update window, cancel, retry | seen | flow, life, real, win7 |
| Share links `rbx2017://`, website Play, second start hands over | seen | life |
| Profile, bio, friends, requests, follow, block, report | seen | flow |
| Messages | seen | flow |
| Chat dock, groups of friends in chat | seen | flow |
| Catalog, item page, buying with ROBUX | seen | flow |
| Avatar: 3D view, wear, body colors, outfits, R6 and R15, pictures sent to the server | seen | flow; 3D view 0.01 to 0.81 % off today's; "Copy from Roblox" against made-up answers |
| Inventory | look | |
| Trade | seen | flow |
| Groups: make, join, leave, wall, admin | seen | flow |
| ROBUX, transactions, Builders Club | seen | flow |
| Warning, ban, appeal, locked page | seen | flow, guard |
| Notifications, news, What's New | seen | flow |
| Keyboard, mouse back, Escape, right-click menus, clipboard | seen | flow |
| Game controller, typing with an input method | part | the logic through the test door; no real controller and no real input method |
| Names for screen readers (UI Automation) | part | a UI Automation client read 134 elements; no screen reader program. Windows only |
| Arabic and Thai letters joined as they should be | seen | alike with today's on Windows; on Linux other fonts step in |
| English and 8 languages | seen | every page at the smallest window; nobody who speaks them has read the program's own new texts |
| Light theme | seen | flow, pictures |
| 125, 150 and 200 % scaling | seen | pictures on Windows; 200 % on Linux not tried |

### Settings

| Today | State | How |
|---|---|---|
| Account Info, Security, Privacy, Notifications, Billing | part | flow; linking an account was not done to the end |
| General: Radon tabs, notices, language, loading window, downloads, logs | seen | flow |
| Theme: Dark, Light, make your own, import, export | seen | flow; fonts in a theme as .ttf, .otf, .woff and .woff2, every letter's outline checked against fontTools; not compared with today's launcher |
| Game Graphics: level, strength, resolution, DLSS, frame limit, F8 | part | real, all levels and DLSS 4; the download of DLSS not tried |
| Own effects and shader packs | seen | real |
| Game settings kept with the account | seen | flow, both ways, also into a running game |
| Music: server's, own files, volume | part | decoders checked against ffmpeg; never listened to (tests are silent) |
| Storage: game files, downloads, limit, clear, free up space | seen | flow |
| Launcher or standalone | seen | life, win7 |
| About, log, updates | seen | life |
| Server address, moved server | seen | flow |

### The game and the system

| Today | State | How |
|---|---|---|
| Game files: first download, small updates, repair, resume | seen | the real package: 1,580 files the same as today's |
| The game inside the window, F11, resize, minimized | seen | life, real, win7. On Linux the game has a window of its own, as today |
| A launcher that stands still does not stop the game | seen | guard ("stall") |
| Protection, samples, lock, silence | part | guard; real for 2 minutes, win7 for 8 minutes without a false alarm; no long games, no overlays (Discord, Steam, Afterburner) |
| Another address at every start | seen | this PC and win7 |
| Presence for friends, full server, private places | part | flow for presence and private servers; a full server not tried |
| Relay for servers without a direct way | seen | 5,000 of 5,000 packets; win7 |
| Logs to the server | seen | flow |
| Play a File | seen | real |
| Studio: download, open, place from the launcher, who is in it | part | a stand-in for Studio on this PC |
| Studio on Windows 7 and 8 | part | win7 with the real Studio: starts, signs in, opens an editor. Opening a place, publishing and Team Create not tried. It needs two files of Microsoft's in the Studio package (see REPORT) |
| Play a File on Windows 7, 8 and 32-bit Windows | **open** | needs an older or 32-bit Node in the offline files |
| Installer: folder, form, shortcuts, Radon Studio in the Start menu | part | test folders, win7; installing for all users with an administrator's password not tried |
| Silent install over an Electron version, update, update at the end, uninstall | seen | the real 3.1.0 with its own updater on win7, from a local server instead of GitHub |
| Taking over theme, language, volume, sign-in | seen | storage written by today's launcher with made-up data |
| Tailscale question | seen | made-up folder |
| Host a Game, Web Server, host's Setup checks, Convert a Place File | **open** | they need Node; a host uses the server's own tools |
| The store of downloaded pictures beside Studio | gone | part of the old proxy; Studio has one of its own |
| Pages handed out by the server between releases | gone | a new version of the program instead |
| Packages of servers from before 2026-11-14 (`.zip`) | gone | |

### Linux

| Today | State | How |
|---|---|---|
| The program, pages, secure connections, input | part | flow on Debian 13 without a real desktop; needs glibc 2.18 and X11 (or XWayland) |
| The game through Wine, with the protection | part | the real client started without a false alarm; changed code closes it |
| Play a File | seen | real |
| Update from the Electron version | part | its way of swapping the file, copied; not the updater itself |
| Studio through Wine | written | |
| Sound | written | |
