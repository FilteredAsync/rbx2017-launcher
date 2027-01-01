"""Builds share/RobloxServer-Linux-<date>.run: the always-on server for a Linux
machine in one file (tools/linux/README.md).

    python tools/build-linux-installer.py [--files DIR] [--out FILE]

    --files DIR   the project folder that has Server/, Webserver/www, cache/ and
                  downloads/ (default: this one). For building from a worktree,
                  which has only the code.

On the Linux machine: sudo bash RobloxServer-Linux-<date>.run --data OLD

Inside: RCCService and the game-server files, the web server (this checkout's
code), its web root, the asset cache and the game files and Studio that players'
launchers download. Never inside: games, accounts, avatars, saves, the host
key, the Roblox API key or the update signing key. Those stay with the server
they belong to and are moved by --data.

It does hold Roblox's files and the key that signs join scripts
(Server/rbxsig_private.pem), so give it to the server's owner only. Never
publish it.
"""

import argparse
import datetime
import fnmatch
import hashlib
import io
import json
import os
import subprocess
import sys
import tarfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEMPLATES = os.path.join(ROOT, 'packaging', 'server')
# Never packed, wherever they turn up.
NEVER = {'host-key.txt', 'roblox-api-key.txt', '.roblosecurity', 'client.json', 'host.json', 'session.json', 'moved.json',
         'accounts.json', 'local-users.json', 'studio-secret.txt', 'menu-music.mp3', 'update-signing-key.pem', 'shader-pack-key.pem', 'default-server.txt'}
TREES = {
    'Server': ['Server/Regshot-1.9.0', 'Server/battest.bat', 'Server/roblox-auto-patcher.exe', 'Server/gameserver - Copy.lua',
               'Server/content/place.before-localhost.rbxlx', 'Server/content/place.rbxlx.orig', 'Server/content/*.bak',
               'Server/content/scripts-unsigned-backup', 'Server/content/places/old', 'Server/content/places/deleted', 'Server/content/places/running',
               'Server/content/places/[0-9]*', 'Server/wine-RCCService.exe*'],
    # The keys in there are leftovers of the original web server; nothing reads them.
    'Webserver/www': ['Webserver/www/v1/dump', 'Webserver/www/Error/captures', 'Webserver/www/*PrivateKey*.pem'],
    'Webserver/bin/apache/certificats': ['Webserver/bin/apache/certificats/old.*'],
    'cache/assets': [],
    'cache/thumbs': [],
    'assets-override': [],
}
FILES = ['Client/apidump.txt', 'Launcher/renderer/roblox-logo.png', 'Launcher/renderer/roblox-logo-tagline.png']
TEXT = {'.sh', '.service'}

STUB = r'''#!/usr/bin/env bash
# Radon's always-on server for Linux, in one file. As root:
#   bash @NAME@ --data OLD [--tunnel FILE]   install, with the old server's games, accounts and saves
#   bash @NAME@ --fresh [--tunnel FILE]      install with no games or accounts
#   bash @NAME@                              update the server that is installed
#   bash @NAME@ --check                      is everything working?
# OLD is the Windows server's folder (RobloxServer: a copy, a .zip or its disk).
# FILE is the VPS's tunnel file, when the tunnel is not up here yet.
# Build @LABEL@. Private: do not share or upload it.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this as root: sudo bash $0 $*"; exit 1; }
for option in "$@"; do
  if [ "$option" = --check ]; then
    [ -f /opt/rbx2017/tools/linux/setup-linux-server.sh ] || { echo "The server is not installed here yet."; exit 1; }
    exec bash /opt/rbx2017/tools/linux/setup-linux-server.sh --check
  fi
done
START=$(awk '/^__PAYLOAD__$/ {print NR + 1; exit}' "$0")
echo "== Checking the file"
if [ "$(tail -n +"$START" "$0" | sha256sum | cut -d" " -f1)" != "@SHA256@" ]; then
  echo "This file is damaged or incomplete: copy it here again."
  exit 1
fi
TMP=$(mktemp -d /var/tmp/rbx2017.XXXXXX)
trap 'rm -rf "$TMP"' EXIT
echo "== Unpacking"
tail -n +"$START" "$0" | tar -xz --no-same-owner -C "$TMP"
bash "$TMP/RobloxServer/tools/linux/setup-linux-server.sh" --package "$TMP/RobloxServer" "$@"
exit $?
__PAYLOAD__
'''


def collect(source):
    """-> { path in the server folder: file on disk or bytes }"""
    found = {}

    def add(rel, value):
        name = os.path.basename(rel)
        if name.lower() in NEVER or name.startswith('.') or name.endswith(('.log', '.pid', '.dmp')):
            return
        found[rel] = value

    for tree, exclude in TREES.items():
        base = os.path.join(source, *tree.split('/'))
        for directory, subdirs, files in os.walk(base):
            rel = os.path.relpath(directory, source).replace(os.sep, '/')
            skip = lambda name: any(fnmatch.fnmatch(f'{rel}/{name}', pattern) for pattern in exclude)
            subdirs[:] = sorted(s for s in subdirs if not skip(s) and (not s.startswith('.') or s in ('.test', '.127.0.0.1')))
            for name in sorted(files):
                if not skip(name):
                    add(f'{rel}/{name}', os.path.join(directory, name))
    for rel in FILES:
        if os.path.isfile(os.path.join(source, rel)):
            add(rel, os.path.join(source, rel))

    # Game files and Studio for players' launchers: what the two lists name.
    for kind in ('client', 'studio'):
        listing = os.path.join(source, 'downloads', f'{kind}-files.json')
        if not os.path.isfile(listing):
            print(f'note: no downloads/{kind}-files.json; launchers cannot download those files from this server')
            continue
        with open(listing, encoding='utf-8') as file:
            data = json.load(file)
        names = [f'{kind}-files.json', f'{kind}-files.zip', data.get('package', {}).get('file')]
        names += [delta['file'] for delta in data.get('deltas', {}).values()]
        for name in filter(None, names):
            path = os.path.join(source, 'downloads', name)
            if not os.path.isfile(path):
                sys.exit(f'missing: downloads/{name} (named in {kind}-files.json)')
            add(f'downloads/{name}', path)

    # The code, as tracked by git: nothing private or half-made slips in.
    tracked = subprocess.run(['git', 'ls-files', '-z', 'Webserver/node', 'tools/linux'], cwd=ROOT, check=True, capture_output=True)
    for rel in filter(None, tracked.stdout.decode('utf-8').split('\0')):
        add(rel, os.path.join(ROOT, rel))
    # The launcher's pages it hands out, signed (tools/build-launcher-ui.js).
    pages = os.path.join(ROOT, 'share', 'launcher-pages.bundle')
    subprocess.run(['node', os.path.join(ROOT, 'tools', 'build-launcher-ui.js'), pages], cwd=ROOT, check=True)
    add('Webserver/node/launcherui/ui.bundle', pages)
    if 'tools/linux/allow-remote.sh' not in found:
        sys.exit('tools/linux is not complete (git add the new files first)')

    for name in ('server.json', 'README.txt'):
        add(f'config/{name}', os.path.join(ROOT, 'config', name))
    add('config/dedicated.json', os.path.join(TEMPLATES, 'dedicated.json'))
    with open(os.path.join(ROOT, 'config', 'assets.json'), encoding='utf-8-sig') as file:
        settings = json.load(file)
    settings.pop('allowNamedJoins', None)
    add('config/assets.json', (json.dumps(settings, indent=4) + '\n').encode())

    for needed in ('Server/RCCService.exe', 'Server/rbxsig_private.pem', 'Server/gameserver.lua', 'Webserver/node/dedicated.js', 'Client/apidump.txt'):
        if needed not in found:
            sys.exit(f'missing: {needed} (is --files the project folder?)')
    return found


def main():
    parser = argparse.ArgumentParser(description='Builds the one-file Linux server installer.')
    parser.add_argument('--files', default=ROOT)
    parser.add_argument('--out')
    options = parser.parse_args()
    now = datetime.datetime.now(datetime.timezone.utc)
    out = options.out or os.path.join(ROOT, 'share', f'RobloxServer-Linux-{now:%Y-%m-%d}.run')
    found = collect(os.path.abspath(options.files))
    # Released updates older than this build are not installed over it.
    label = f'{now:%Y-%m-%d %H:%M} UTC'
    found['server-version.json'] = (json.dumps({'public': int(f'{now:%Y%m%d%H%M%S}'), 'publicLabel': label,
                                                'updatedAt': now.isoformat()}, indent=2) + '\n').encode()

    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    payload = out + '.payload'
    with tarfile.open(payload, 'w:gz', compresslevel=6, format=tarfile.GNU_FORMAT) as archive:
        for rel in sorted(found):
            value = found[rel]
            if not isinstance(value, bytes) and os.path.splitext(rel)[1] in TEXT:
                with open(value, 'rb') as file:
                    value = file.read().replace(b'\r\n', b'\n')
            info = tarfile.TarInfo('RobloxServer/' + rel)
            info.mode = 0o755 if rel.endswith('.sh') else 0o644
            info.mtime = int(now.timestamp()) if isinstance(value, bytes) else int(os.path.getmtime(value))
            if isinstance(value, bytes):
                info.size = len(value)
                archive.addfile(info, io.BytesIO(value))
            else:
                info.size = os.path.getsize(value)
                with open(value, 'rb') as file:
                    archive.addfile(info, file)
    digest = hashlib.sha256()
    with open(payload, 'rb') as file:
        while chunk := file.read(1 << 20):
            digest.update(chunk)
    stub = STUB.replace('@NAME@', os.path.basename(out)).replace('@LABEL@', label).replace('@SHA256@', digest.hexdigest())
    with open(out + '.new', 'wb') as target, open(payload, 'rb') as file:
        target.write(stub.encode())
        while chunk := file.read(1 << 20):
            target.write(chunk)
    os.remove(payload)
    os.replace(out + '.new', out)
    print(f'{out}: {len(found)} files, {round(os.path.getsize(out) / 1e6)} MB. Private: never publish it.')


if __name__ == '__main__':
    main()
