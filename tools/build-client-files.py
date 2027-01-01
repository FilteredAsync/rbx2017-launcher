"""Packs the game client (or Roblox Studio) for launchers to download.

    python tools/build-client-files.py            the game client
    python tools/build-client-files.py studio     Roblox Studio
    python tools/build-client-files.py offline    the game server for offline play
    python tools/build-client-files.py --edited-corescripts
        the game client with this PC's edited CoreScripts (see ORIGINALS)
    --out <folder>   write somewhere else than downloads/ (for tests)

Writes, in downloads/ (game-files for this folder's Client/, as Client/...;
studio-files for Studio/ with "studio"; offline-files with "offline": RCC,
the web root and the RCC patch scripts as Offline/..., for the launcher's
offline play, Launcher/offline.js, without any key or place):
  <name>.tar.zst   every file, zstd-compressed (launchers 1.7.2 and newer)
  <name>-from-<old version>.tar.zst   only the files that changed since one
                   of the last few versions (history/<name>/ keeps their file
                   lists), so updates download a few MB instead of everything
  <name>.zip       every file, for launchers before 1.7.2
  <name>.json      the version (from the files' contents, so building again
                   without changes is no update), sizes and SHA-256s
The web server hands these out at /download/<name>; the launcher from the
small Setup.exe downloads the game files on first run, and Studio when a
player opens it. Put the downloads folder on the server (a private update of
downloads) and run this again whenever Client/ or Studio/ changes: launchers
offer the new version. Needs Node 22.15 or newer on PATH (tools/zstd.js).
"""

import atexit
import base64
import datetime
import fnmatch
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, 'downloads')
# Versions whose players get a "what changed" package instead of everything.
KEEP_VERSIONS = 5
# A "what changed" package bigger than this share of the full one is not worth it.
DELTA_MAX_SHARE = 0.6

KINDS = {
    'client': {
        'folder': 'Client',
        'exe': 'RobloxPlayerBeta.exe',
        'name': 'game-files',
        # The name until 3.1.0, when the game had two clients. Launchers from
        # before that still ask for it: the last package stays as it is.
        'was': 'client-files',
        # Same exclusions as the full installer (Launcher/package.json).
        'exclude': ['Client/RobloxPlayerBeta_aecandidate.exe', 'Client/RobloxPlayerBeta_tracecandidate.exe',
                    'Client/rbxsig_private.pem', 'Client/corescripts-original', 'Client/corescripts-original/*',
                    'Client/d3d11.dll*'],  # the game graphics (Launcher/shaders.js), there only while playing
    },
    'studio': {
        'folder': 'Studio',
        'exe': 'RobloxStudioBeta.exe',
        'name': 'studio-files',
        # Keys, the patcher and the unpatched or backup copies of the exe stay here.
        'exclude': ['Studio/rbxsig_private.pem', 'Studio/rbxsig_public.pub', 'Studio/rbxsig_blob.txt',
                    'Studio/roblox-auto-patcher.exe', 'Studio/RobloxStudioBeta_unPatched.exe',
                    'Studio/*.bak', 'Studio/*.before-key-patch', 'Studio/ClientSettings/*.original'],
    },
    # Packed as Offline/<path>. The keys stay here: each launcher makes its own
    # (Launcher/offline.js) and patches its copies of RCC and the client.
    'offline': {
        'folder': 'Offline',
        'exe': 'Server/RCCService.exe',
        'name': 'offline-files',
        'parts': ['Server', 'Webserver/www', 'Client/apidump.txt', 'patch-rcc-place-auth.ps1',
                  'patch-rcc-http-urls.ps1', 'patch-rcc-signature.ps1',
                  # Since 3.2 the program has no Node inside: the server's code and a Node come along.
                  'Webserver/node/dedicated.js', 'Webserver/node/server.js', 'Webserver/node/play.js',
                  'Webserver/node/lib', 'Webserver/node/manage', 'Webserver/node/studio'],
        'node': True,
        # As tools/build-linux-installer.py, and no places, keys or backups.
        'exclude': ['Webserver/node/lib/programs.json',  # which launchers may play online
                    'Server/Regshot-1.9.0', 'Server/battest.bat', 'Server/roblox-auto-patcher.exe', 'Server/gameserver - Copy.lua',
                    'Server/content/place.before-localhost.rbxlx', 'Server/content/place.rbxlx.orig', 'Server/content/*.bak',
                    'Server/content/scripts-unsigned-backup', 'Server/content/places', 'Server/*.pem', 'Server/*.pub',
                    'Server/rbxsig_blob.txt', 'Server/*.bak', 'Server/*.before-*', 'Server/wine-RCCService.exe*',
                    'Server/content/place.rbxlx', 'Webserver/www/.*', 'Webserver/www/content/LT2.rbxl',
                    'Webserver/www/v1/dump', 'Webserver/www/Error/captures', 'Webserver/www/*.pem', 'Webserver/www/*/*.pem',
                    'Webserver/www/*/*.PEM', 'Webserver/www/*/*/*.pem', 'Webserver/www/game/server-state.json',
                    'Webserver/www/game/current-user.txt', 'Webserver/www/device/initialize/post.txt'],
    },
}

# Never packed, wherever they turn up (as tools/build-linux-installer.py).
NEVER = {'host-key.txt', 'roblox-api-key.txt', '.roblosecurity', 'client.json', 'host.json', 'session.json', 'moved.json',
         'accounts.json', 'local-users.json', 'studio-secret.txt', 'menu-music.mp3', 'update-signing-key.pem', 'shader-pack-key.pem', 'default-server.txt'}


def walk(top, exclude):
    """Files under ROOT/top (or top itself, a file), as paths relative to ROOT."""
    found = []
    if os.path.isfile(os.path.join(ROOT, top)):
        return [top] if not any(fnmatch.fnmatch(top, p) for p in exclude) else []
    for directory, subdirs, names in os.walk(os.path.join(ROOT, top)):
        rel_dir = os.path.relpath(directory, ROOT).replace(os.sep, '/')
        subdirs[:] = sorted(s for s in subdirs if not any(fnmatch.fnmatch(f'{rel_dir}/{s}', p) for p in exclude))
        for name in sorted(names):
            rel = f'{rel_dir}/{name}'
            if name not in NEVER and not any(fnmatch.fnmatch(rel, p) or fnmatch.fnmatch(rel.lower(), p.lower()) for p in exclude):
                found.append(rel)
    return found


def private_parts():
    """A piece of the private half of each script key, to look for in what is packed."""
    found = []
    for folder in ('Client', 'Server', 'Studio'):
        path = os.path.join(ROOT, folder, 'rbxsig_private.pem')
        if not os.path.isfile(path):
            continue
        with open(path, encoding='ascii') as handle:
            key = base64.b64decode(''.join(line for line in handle.read().split() if re.fullmatch(r'[A-Za-z0-9+/=]{20,}', line)))
        at = key.find(b'\x02\x03\x01\x00\x01')  # 65537; the private exponent comes next
        if at < 0 or len(key) < at + 60:
            sys.exit(f'{folder}/rbxsig_private.pem: no RSA key as expected')
        found.append(key[at + 20:at + 52])
    return found


def holds_key(data, parts):
    """Whether a file holds one of those keys, as it is or written in base64."""
    if any(part in data for part in parts):
        return True
    for run in re.finditer(rb'[A-Za-z0-9+/=\r\n]{400,}', data):
        text = re.sub(rb'[\r\n=]', b'', run.group())
        for shift in range(4):  # the run may begin with letters that are not part of the key
            piece = text[shift:len(text) - (len(text) - shift) % 4]
            if any(part in base64.b64decode(piece) for part in parts):
                return True
    return False


def without_key(source, parts, folder):
    """The original gameserver.lua begins with a comment that holds the private
    key: a copy without that line (the server itself does not need it)."""
    with open(source, 'rb') as handle:
        lines = handle.read().split(b'\n')
    kept = [line for line in lines if not (line.startswith(b'--') and holds_key(line, parts))]
    if len(kept) == len(lines):
        return source
    copy = os.path.join(folder, os.path.basename(source))
    with open(copy, 'wb') as handle:
        handle.write(b'\n'.join(kept))
    return copy


def check_studio_key(exe):
    """Studio must trust the server's script key (tools/patch-studio-key.py)."""
    with open(os.path.join(ROOT, 'Server', 'rbxsig_blob.txt'), 'rb') as handle:
        blob = handle.read().strip()
    with open(exe, 'rb') as handle:
        if blob not in handle.read():
            sys.exit('Studio does not trust the server key yet: run python tools/patch-studio-key.py first.')
    # It talks to the server's public names (tools/patch-2017-domain.js), the
    # last step: that also gives its web pages their https back, which
    # tools/patch-2017-studio-webview.py had taken away for localhost.
    import importlib.util
    spec = importlib.util.spec_from_file_location('webview', os.path.join(ROOT, 'tools', 'patch-2017-studio-webview.py'))
    webview = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(webview)
    state = webview.patch(exe, check_only=True)
    if not state.endswith('needs patching'):
        sys.exit(f'Studio web view: {state}. Run node tools/patch-2017-domain.js again.')
    # Its plugins may switch HttpEnabled (tools/patch-2017-studio-http.py).
    spec = importlib.util.spec_from_file_location('studiohttp', os.path.join(ROOT, 'tools', 'patch-2017-studio-http.py'))
    http = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(http)
    state = http.patch(exe, check_only=True)
    if not state.endswith('already patched'):
        sys.exit(f'Studio HttpEnabled: {state}. Run python tools/patch-2017-studio-http.py first.')
    # Its ribbon, textures, Radon's plugin and settings (tools/patch-2017-studio-files.py).
    spec = importlib.util.spec_from_file_location('studiofiles', os.path.join(ROOT, 'tools', 'patch-2017-studio-files.py'))
    files = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(files)
    left = files.left_to_do(files.ROOT / 'Studio', files.ROOT / 'Client')
    if left:
        sys.exit(f'Studio files to fix: {", ".join(left)}. Run python tools/patch-2017-studio-files.py first.')
    # Its flags: Team Create fails with one of the client's (tools/patch-2017-studio-settings.py).
    spec = importlib.util.spec_from_file_location('settings', os.path.join(ROOT, 'tools', 'patch-2017-studio-settings.py'))
    settings = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(settings)
    state = settings.fix_flags(exe, check_only=True)
    if not state.endswith(': fine'):
        sys.exit(f'Studio flags: {state}. Run python tools/patch-2017-studio-settings.py first.')


# CoreScripts edited on this PC for in-game friend status (not yet verified
# in game): until they are, players get the originals kept in
# Client/corescripts-original. --edited-corescripts packs the edited ones.
ORIGINALS = {
    'Client/content/scripts/CoreScripts/CoreScripts/BlockPlayerPrompt.lua': 'BlockPlayerPrompt.lua',
    'Client/content/scripts/CoreScripts/CoreScripts/FriendPlayerPrompt.lua': 'FriendPlayerPrompt.lua',
    'Client/content/scripts/CoreScripts/CoreScripts/Topbar.lua': 'Topbar.lua',
    'Client/content/scripts/CoreScripts/Modules/PlayerDropDown.lua': 'PlayerDropDown.lua',
    'Client/content/scripts/CoreScripts/Modules/PlayerlistModule.lua': 'PlayerlistModule.lua',
    'Client/content/scripts/CoreScripts/Modules/Settings/Pages/Players.lua': 'Players.lua',
}


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as handle:
        for block in iter(lambda: handle.read(1 << 20), b''):
            digest.update(block)
    return digest.hexdigest()


def content_version(contents):
    """12 hex digits from the files' names and contents."""
    digest = hashlib.sha256()
    for rel in sorted(contents):
        digest.update(f'{rel}\0{contents[rel]}\n'.encode('utf-8'))
    return digest.hexdigest()[:12]


def write_tar_zst(path, members, delta_info=None):
    """A zstd-compressed tar of members [(rel, source path)], through tools/zstd.js.
    delta_info goes first as .delta.json."""
    node = shutil.which('node')
    if not node:
        sys.exit('node not found on PATH: it compresses the packages (tools/zstd.js).')
    temporary = path + '.new'
    process = subprocess.Popen([node, os.path.join(ROOT, 'tools', 'zstd.js'), temporary, '19'], stdin=subprocess.PIPE)
    try:
        with tarfile.open(fileobj=process.stdin, mode='w|', format=tarfile.PAX_FORMAT) as archive:
            if delta_info is not None:
                data = json.dumps(delta_info, indent=1).encode('utf-8')
                info = tarfile.TarInfo('.delta.json')
                info.size = len(data)
                info.mtime = int(datetime.datetime.now().timestamp())
                archive.addfile(info, io.BytesIO(data))
            for rel, source in members:
                archive.add(source, arcname=rel, recursive=False)
    finally:
        process.stdin.close()
    if process.wait() != 0:
        sys.exit(f'compressing {os.path.basename(path)} failed')
    os.replace(temporary, path)
    return {'file': os.path.basename(path), 'size': os.path.getsize(path), 'sha256': sha256_file(path)}


def seed_history(out_dir, name, history_dir):
    """Before the first build with history, the file list of the package the
    server hands out now (its zip), so its players get a small update too."""
    old_json = os.path.join(out_dir, f'{name}.json')
    old_zip = os.path.join(out_dir, f'{name}.zip')
    if os.listdir(history_dir) or not (os.path.isfile(old_json) and os.path.isfile(old_zip)):
        return
    with open(old_json, encoding='utf-8') as handle:
        old = json.load(handle)
    if not old.get('version') or old.get('contents'):
        return
    contents = {}
    with zipfile.ZipFile(old_zip) as archive:
        for info in archive.infolist():
            if info.is_dir():
                continue
            digest = hashlib.sha256()
            with archive.open(info) as member:
                for block in iter(lambda: member.read(1 << 20), b''):
                    digest.update(block)
            contents[info.filename] = digest.hexdigest()
    with open(os.path.join(history_dir, f'{old["version"]}.json'), 'w', encoding='utf-8') as handle:
        json.dump({'version': old['version'], 'createdAt': old.get('createdAt'), 'contents': contents}, handle)
    print(f'history: recorded the current {name} {old["version"]} ({len(contents)} files)')


def main():
    global OUT_DIR
    if '--out' in sys.argv:
        OUT_DIR = os.path.abspath(sys.argv[sys.argv.index('--out') + 1])
    skip = {sys.argv.index(word) + 1 for word in ('--out', '--node') if word in sys.argv}
    args = [arg for i, arg in enumerate(sys.argv[1:], 1) if not arg.startswith('--') and i not in skip]
    edited = '--edited-corescripts' in sys.argv
    kind_name = args[0].lower() if args else 'client'
    if kind_name not in KINDS:
        sys.exit(f'usage: python tools/build-client-files.py [{"|".join(KINDS)}]')
    kind = KINDS[kind_name]
    parts = kind.get('parts')
    exe = os.path.join(ROOT, kind['exe']) if parts else os.path.join(ROOT, kind['folder'], kind['exe'])
    if not os.path.isfile(exe):
        sys.exit(f'{kind["exe"] if parts else kind["folder"] + "/" + kind["exe"]} not found')
    # Both talk to the server's public names.
    if kind['name'] != 'offline-files' and not os.path.isfile(os.path.join(os.path.dirname(exe), 'ClientDirect.txt')):
        sys.exit(f'{kind["folder"]} still uses localhost.: run node tools/patch-2017-domain.js <exe> --domain <domain> last.')
    if kind_name == 'studio':
        check_studio_key(exe)
    exclude = kind['exclude']
    # packed name -> path under ROOT (the same, except for kinds with parts)
    origin = {}
    for top in (parts or [kind['folder']]):
        for rel in walk(top, exclude):
            origin[f'{kind["folder"]}/{rel}' if parts else rel] = rel
    files = sorted(origin)
    if kind.get('node'):
        node = os.path.abspath(sys.argv[sys.argv.index('--node') + 1]) if '--node' in sys.argv else shutil.which('node')
        licence = node and os.path.join(os.path.dirname(node), 'LICENSE')
        if not node or not node.lower().endswith('.exe') or not os.path.isfile(node):
            sys.exit('The offline files need Node for Windows: --node <folder>/node.exe, with its LICENSE beside it.')
        if not os.path.isfile(licence):
            licence = os.path.join(ROOT, 'Player', 'offline', 'node-LICENSE.txt')
        origin['Offline/node/node.exe'], origin['Offline/node/LICENSE'] = node, licence
        files = sorted(origin)
    if parts:
        leaked = [rel for rel in files if rel.lower().endswith(('.pem', '.key')) or os.path.basename(rel) in NEVER]
        if leaked:
            sys.exit(f'refusing to pack keys: {leaked[:5]}')
    os.makedirs(OUT_DIR, exist_ok=True)
    name = kind['name']
    # Where each packed file comes from (the original CoreScripts unless
    # --edited-corescripts) and its SHA-256.
    sources = {}
    originals = 0
    for rel in files:
        source = origin[rel] if os.path.isabs(origin[rel]) else os.path.join(ROOT, *origin[rel].split('/'))
        original = os.path.join(ROOT, 'Client', 'corescripts-original', ORIGINALS[rel]) if rel in ORIGINALS else None
        if original and not edited and os.path.isfile(original):
            source = original
            originals += 1
        sources[rel] = source
    if originals:
        print(f'note: packed the {originals} original CoreScripts from Client/corescripts-original (--edited-corescripts packs the edited ones)')
    secret = private_parts()
    if kind_name == 'offline' and not secret:
        sys.exit('Server/rbxsig_private.pem is missing: what is packed cannot be checked for it.')
    clean = tempfile.mkdtemp(prefix='radon-pack-')
    atexit.register(shutil.rmtree, clean, True)
    for rel in files:
        if rel.endswith('/gameserver.lua'):
            sources[rel] = without_key(sources[rel], secret, clean)
        with open(sources[rel], 'rb') as handle:
            if holds_key(handle.read(), secret):
                sys.exit(f'refusing to pack {rel}: a private key is in it')
    contents = {rel: sha256_file(source) for rel, source in sources.items()}
    version = content_version(contents)

    history_dir = os.path.join(OUT_DIR, 'history', name)
    os.makedirs(history_dir, exist_ok=True)
    # Under its new name, the first package still has updates from the versions
    # players have.
    was = os.path.join(OUT_DIR, 'history', kind.get('was', ''))
    if kind.get('was') and os.path.isdir(was) and not os.listdir(history_dir):
        for entry in os.listdir(was):
            shutil.copy2(os.path.join(was, entry), history_dir)
    seed_history(OUT_DIR, name, history_dir)
    # The same files as a version already handed out keep its name, so
    # launchers see no update (and download nothing).
    for entry in sorted(os.listdir(history_dir)):
        if entry.endswith('.json'):
            with open(os.path.join(history_dir, entry), encoding='utf-8') as handle:
                recorded = json.load(handle)
            if recorded.get('contents') == contents:
                version = recorded['version']
                break
    old_manifest = None
    if os.path.isfile(os.path.join(OUT_DIR, f'{name}.json')):
        with open(os.path.join(OUT_DIR, f'{name}.json'), encoding='utf-8') as handle:
            old_manifest = json.load(handle)

    # For launchers before 1.7.2. Kept as it is when the version did not change
    # (a new zip would differ in its timestamps and look like an update to them).
    zip_path = os.path.join(OUT_DIR, f'{name}.zip')
    if (old_manifest and old_manifest.get('version') == version and os.path.isfile(zip_path)
            and sha256_file(zip_path) == old_manifest.get('sha256')):
        zip_sha256 = old_manifest['sha256']
        print(f'{name}.zip: unchanged (version {version})')
    else:
        with zipfile.ZipFile(zip_path + '.new', 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
            for rel in files:
                archive.write(sources[rel], rel)
        os.replace(zip_path + '.new', zip_path)
        zip_sha256 = sha256_file(zip_path)

    package = write_tar_zst(os.path.join(OUT_DIR, f'{name}.tar.zst'), [(rel, sources[rel]) for rel in files])
    print(f'{package["file"]}: {len(files)} files, {package["size"] / 1e6:.1f} MB (zip {os.path.getsize(zip_path) / 1e6:.1f} MB)')

    # This version joins the history; the oldest beyond KEEP_VERSIONS leave it.
    with open(os.path.join(history_dir, f'{version}.json'), 'w', encoding='utf-8') as handle:
        json.dump({'version': version, 'createdAt': datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds'), 'contents': contents}, handle)
    recorded = sorted((os.path.getmtime(os.path.join(history_dir, entry)), entry[:-5])
                      for entry in os.listdir(history_dir) if entry.endswith('.json'))
    for _, old_version in recorded[:-(KEEP_VERSIONS + 1)]:
        os.remove(os.path.join(history_dir, f'{old_version}.json'))
    kept = [old_version for _, old_version in recorded[-(KEEP_VERSIONS + 1):] if old_version != version]

    # "What changed" packages from each kept version.
    deltas = {}
    for old_version in kept:
        with open(os.path.join(history_dir, f'{old_version}.json'), encoding='utf-8') as handle:
            old_contents = json.load(handle)['contents']
        changed = [rel for rel in files if old_contents.get(rel) != contents[rel]]
        removed = sorted(rel for rel in old_contents if rel not in contents)
        delta_path = os.path.join(OUT_DIR, f'{name}-from-{old_version}.tar.zst')
        info = {'from': old_version, 'to': version, 'removed': removed, 'contents': contents}
        delta = write_tar_zst(delta_path, [(rel, sources[rel]) for rel in changed], info)
        if delta['size'] > package['size'] * DELTA_MAX_SHARE:
            os.remove(delta_path)
            print(f'  from {old_version}: {len(changed)} changed, not worth a separate package')
            continue
        delta['changed'] = len(changed)
        delta['removed'] = len(removed)
        deltas[old_version] = delta
        print(f'  from {old_version}: {len(changed)} changed, {len(removed)} removed, {delta["size"] / 1e6:.1f} MB')
    for entry in os.listdir(OUT_DIR):
        match = entry.startswith(f'{name}-from-') and entry.endswith('.tar.zst') and entry[len(name) + 6:-8]
        if match and match not in deltas:
            os.remove(os.path.join(OUT_DIR, entry))

    manifest = {
        'version': version,
        # The zip, for launchers before 1.7.2.
        'size': os.path.getsize(zip_path),
        'sha256': zip_sha256,
        'files': len(files),
        'createdAt': datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds'),
        'package': package,
        'deltas': deltas,
    }
    with open(os.path.join(OUT_DIR, f'{name}.json'), 'w', encoding='utf-8') as handle:
        json.dump(manifest, handle, indent=2)
    print(f'{name}: version {version}, {len(files)} files, {len(deltas)} update package(s)')


if __name__ == '__main__':
    main()
