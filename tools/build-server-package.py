"""Builds share/RobloxServer.zip: the always-on server for a dedicated PC.

    python tools/build-server-package.py

It takes this RobloxClient folder's server files (Server/, the web server,
its web root, scripts, the launcher build for its runtime, the image cache
and the saves in Webserver/node/data) plus packaging/server/ (README and
default config), and leaves out everything personal or temporary: keys,
cookies, your client/host settings, menu music, logs, crash dumps, test
uploads. Build the launcher first (cd Launcher && npm run package).
"""

import fnmatch
import json
import os
import subprocess
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEMPLATES = os.path.join(ROOT, 'packaging', 'server')
OUT = os.path.join(ROOT, 'share', 'RobloxServer.zip')
PREFIX = 'RobloxServer/'
# Never packaged, wherever they are.
PERSONAL = {'host-key.txt', 'roblox-api-key.txt', '.roblosecurity', 'client.json', 'host.json',
            'menu-music.mp3', 'server.pid', 'dedicated.pid', 'update-signing-key.pem', 'shader-pack-key.pem'}

# Moving this server to another PC (tools/build-server-installer.py): these
# come along too, with the games, accounts and saves.
MOVED_TOO = {'host-key.txt', 'roblox-api-key.txt', 'menu-music.mp3'}

# Of the web server's data a fresh server gets the saves and what was looked up
# on Roblox. All else is people's (accounts, avatars, messages, purchases, what
# they made) or this server's own, also files that are new since this list.
DATA_FOR_ALL = ('datastore-*.json', 'asset-info.json', 'product-info.json')

entries = {}  # name in the zip -> file on disk
generated = {}  # name in the zip -> bytes made here
dirs = set()
moving = False


def add_file(src, rel):
    name = os.path.basename(rel)
    if (name in PERSONAL and not (moving and name in MOVED_TOO)) or name.startswith('.') or name.endswith('.log'):
        return
    entries[PREFIX + rel.replace(os.sep, '/')] = src


def add_tree(rel_dir, exclude=()):
    base = os.path.join(ROOT, rel_dir)
    for directory, subdirs, files in os.walk(base):
        rel = os.path.relpath(directory, ROOT).replace(os.sep, '/')
        subdirs[:] = [s for s in subdirs
                      if not any(fnmatch.fnmatch(f'{rel}/{s}', pattern) for pattern in exclude)
                      and (not s.startswith('.') or s in ('.test', '.127.0.0.1'))]
        for name in files:
            rel_file = f'{rel}/{name}'
            if not any(fnmatch.fnmatch(rel_file, pattern) for pattern in exclude):
                add_file(os.path.join(directory, name), rel_file)


def launcher_pages():
    """The launcher's pages this server hands out, signed (tools/build-launcher-ui.js)."""
    out = os.path.join(ROOT, 'share', 'launcher-pages.bundle')
    made = subprocess.run(['node', os.path.join(ROOT, 'tools', 'build-launcher-ui.js'), out], cwd=ROOT, capture_output=True, text=True)
    if made.returncode:
        print(f'note: without the launcher\'s pages ({made.stderr.strip()}); launchers use their own')
        return
    print(made.stdout.strip())
    entries[PREFIX + 'Webserver/node/launcherui/ui.bundle'] = out


def collect(move=False):
    """Fills entries/generated/dirs. move=True: everything this server has
    (games, accounts, avatars, friends, saves, keys, music, settings), for
    moving it to another PC; False: a fresh server (RobloxServer.zip)."""
    global moving
    moving = move
    launcher = os.path.join(ROOT, 'Launcher', 'dist', 'RobloxClient Launcher-win32-x64')
    if not os.path.isdir(launcher):
        sys.exit('Build the launcher first: cd Launcher && npm run package')

    library = [] if move else ['Server/content/places/[0-9]*.rbxlx']
    add_tree('Server', exclude=[
        'Server/wine-RCCService.exe*', # a Linux server makes it itself (lib/rccpatch.js)
        'Server/Regshot-1.9.0', 'Server/battest.bat', 'Server/roblox-auto-patcher.exe', 'Server/gameserver - Copy.lua',
        'Server/content/place.before-localhost.rbxlx', 'Server/content/place.rbxlx.orig', 'Server/content/*.bak',
        'Server/content/places/old', 'Server/content/places/deleted', 'Server/content/places/running', *library])
    dirs.add(PREFIX + 'Server/content/places/')
    add_tree('Webserver/node', exclude=['Webserver/node/logs', 'Webserver/node/data', 'Webserver/node/node_modules', 'Webserver/node/launcherui'])
    launcher_pages()
    dirs.add(PREFIX + 'Webserver/node/logs/')
    if move:
        add_tree('Webserver/node/data', exclude=['Webserver/node/data/control.json', 'Webserver/node/data/runner-status.json'])
    else:
        data = os.path.join(ROOT, 'Webserver', 'node', 'data')
        for name in sorted(os.listdir(data)) if os.path.isdir(data) else ():
            if os.path.isfile(os.path.join(data, name)) and any(fnmatch.fnmatch(name, pattern) for pattern in DATA_FOR_ALL):
                add_file(os.path.join(data, name), 'Webserver/node/data/' + name)
    add_tree('Webserver/www', exclude=['Webserver/www/v1/dump', 'Webserver/www/Error/captures'])
    add_tree('Webserver/bin/apache/certificats')
    for name in ('server.json', 'README.txt'):
        add_file(os.path.join(ROOT, 'config', name), 'config/' + name)
    # assets.json without "allowNamedJoins": that is for this PC's players
    # while they update; a new server starts with sign-in required.
    with open(os.path.join(ROOT, 'config', 'assets.json'), encoding='utf-8-sig') as source:
        settings = json.load(source)
    settings.pop('allowNamedJoins', None)
    generated[PREFIX + 'config/assets.json'] = (json.dumps(settings, indent=4) + chr(10)).encode('utf-8')
    if move:
        # This PC's settings and keys; never moved.json (that would send the
        # new server's players on to another address).
        for name in ('dedicated.json', 'host-key.txt', 'roblox-api-key.txt', 'oauth.json', 'menu-music.mp3'):
            if os.path.isfile(os.path.join(ROOT, 'config', name)):
                add_file(os.path.join(ROOT, 'config', name), 'config/' + name)
        for name in ('asset-details.json', 'local-users.json'):
            if os.path.isfile(os.path.join(ROOT, 'cache', name)):
                add_file(os.path.join(ROOT, 'cache', name), 'cache/' + name)
        if os.path.isdir(os.path.join(ROOT, 'cache', 'wearables')):
            add_tree('cache/wearables')
    else:
        add_file(os.path.join(TEMPLATES, 'dedicated.json'), 'config/dedicated.json')
    for sub in ('assets', 'thumbs', 'avatars'):
        add_tree('cache/' + sub)
    # Replacement files for assets Roblox will not hand out (the /manage page).
    if os.path.isdir(os.path.join(ROOT, 'assets-override')):
        add_tree('assets-override')
    add_file(os.path.join(ROOT, 'cache', 'roblox-users.json'), 'cache/roblox-users.json')
    add_file(os.path.join(ROOT, 'Client', 'apidump.txt'), 'Client/apidump.txt')
    for name in ('patch-rcc-place-auth.ps1', 'patch-rcc-http-urls.ps1', 'patch-rcc-signature.ps1', 'add-hosts-entries.ps1', 'addHostsEntries.bat',
                 'tailscale-firewall.ps1', 'tailscaleFirewall.bat', 'wireguard-firewall.ps1', 'wireguardFirewall.bat', 'startServer.bat', 'restartServer.bat', 'restart-server.ps1', 'autostart.ps1',
                 'autostartServer.bat', 'convertPlace.bat', 'Launcher.bat'):
        add_file(os.path.join(ROOT, name), name)
    add_tree('Launcher/dist/RobloxClient Launcher-win32-x64')
    # The ROBLOX logo players' launchers download from the server.
    for name in ('roblox-logo.png', 'roblox-logo-tagline.png'):
        if os.path.isfile(os.path.join(ROOT, 'Launcher', 'renderer', name)):
            add_file(os.path.join(ROOT, 'Launcher', 'renderer', name), 'Launcher/renderer/' + name)
    add_file(os.path.join(TEMPLATES, 'README-SERVER.txt'), 'README-SERVER.txt')
    add_file(os.path.join(TEMPLATES, 'setup-server.ps1'), 'setup-server.ps1')
    # The game files the server hands to new players (tools/build-client-files.py).
    if os.path.isfile(os.path.join(ROOT, 'downloads', 'game-files.zip')):
        for name in ('game-files.zip', 'game-files.json'):
            add_file(os.path.join(ROOT, 'downloads', name), 'downloads/' + name)
    else:
        print('note: no downloads/game-files.zip (run tools/build-client-files.py); players with the small Setup.exe cannot get game files from this server')
    # Roblox Studio for players' launchers (tools/build-client-files.py studio).
    if os.path.isfile(os.path.join(ROOT, 'downloads', 'studio-files.zip')):
        for name in ('studio-files.zip', 'studio-files.json'):
            add_file(os.path.join(ROOT, 'downloads', name), 'downloads/' + name)
    else:
        print('note: no downloads/studio-files.zip (run tools/build-client-files.py studio); players cannot get Studio from this server')

    missing = [name for name, src in entries.items() if not os.path.isfile(src)]
    if missing:
        sys.exit('missing: ' + ', '.join(missing))


def main():
    collect(move=False)
    total = sum(os.path.getsize(src) for src in entries.values())
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with zipfile.ZipFile(OUT + '.new', 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        written = set()
        for name in sorted(set(entries) | set(generated) | dirs):
            parts = name.rstrip('/').split('/')
            for i in range(1, len(parts)):
                folder = '/'.join(parts[:i]) + '/'
                if folder not in written:
                    archive.writestr(folder, b'')
                    written.add(folder)
            if name.endswith('/'):
                if name not in written:
                    archive.writestr(name, b'')
                    written.add(name)
            elif name in generated:
                archive.writestr(name, generated[name])
            else:
                archive.write(entries[name], name)
    os.replace(OUT + '.new', OUT)
    print(f'{OUT}: {len(entries)} files, {round(total / 1e6)} MB unpacked, {round(os.path.getsize(OUT) / 1e6)} MB zipped')


if __name__ == '__main__':
    main()
