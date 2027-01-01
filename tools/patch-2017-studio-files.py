"""Make Studio's own files fit the Studio we have (RobloxStudioBeta.exe 0.299),
and add Radon's plugin (tools/studio-plugin) and the "Radon Only" settings
(tools/studio-addon, which Studio loads as one of its picture formats).

Some things in Studio/ come from another build than the exe:

  - RobloxStudioRibbon.xml is of a later one. Buttons the exe has no action for
    stay grey for good and have no picture (Game Settings, Team Test, Exit
    Game, Beam, Network Simulator), and HOME has the Terrain buttons twice:
    each set has a flag this build doesn't know, and it keeps an entry whose
    flag it doesn't know. The set with the TERRAIN tab's names is the one that
    works. The rest goes, and the groups that leaves empty.
  - Four material textures are missing (brick, concrete, diamondplate,
    plastic: "File not found" in the Output of every place). The game client
    has them, so they are copied from Client/.
  - So are the R15 body and its animations under the names this exe asks for.
    Without them Studio crashes on Play for everyone with an R15 avatar.

The settings complete and check scripts with the client's list of the API,
which goes beside Studio as apidump.txt.

    python tools/patch-2017-studio-files.py                    (Studio/ and Client/)
    python tools/patch-2017-studio-files.py <Studio> <Client>  (other folders)

Safe to run again. The original ribbon is kept as RobloxStudioRibbon.xml.bak,
which tools/build-client-files.py leaves out. Pack Studio again afterwards:
python tools/build-client-files.py studio
"""
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEAD = ['gameSettingsAction', 'startTeamTestAction', 'cleanupTeamTestAction', 'Beam', 'simulationDiabolicalModeAction']
OLD_TERRAIN = '!StudioEnableHomeTerrainButtons'
TEXTURES = 'PlatformContent/pc/textures'
R15 = ['content/fonts/characterR15.rbxm', 'content/fonts/humanoidAnimateR15_4.rbxm']
PLUGIN = Path(__file__).resolve().parent / 'studio-plugin'
ADDON = Path(__file__).resolve().parent / 'studio-addon' / 'radonstudio.dll'

ACTION = re.compile(r'[ \t]*<addaction\b[^>]*?/>[ \t]*\r?\n?')
EMPTY_GROUP = re.compile(r'[ \t]*<Group\b[^>]*>(?:\s|<addseparator\b[^>]*/>)*</Group>[ \t]*\r?\n?')


def attribute(tag, name):
    found = re.search(r'\s' + name + r'\s*=\s*"([^"]*)"', tag)
    return found.group(1) if found else None


def ribbon(text):
    """-> the ribbon without the buttons above, and the names of those."""
    removed = []

    def keep(match):
        tag = match.group(0)
        if attribute(tag, 'name') in DEAD or attribute(tag, 'fflag') == OLD_TERRAIN:
            removed.append(attribute(tag, 'text') or attribute(tag, 'name'))
            return ''
        return tag

    text = ACTION.sub(keep, text)
    return (EMPTY_GROUP.sub('', text) if removed else text), removed


def missing_files(studio, client):
    return [file.relative_to(client) for file in [*sorted((client / TEXTURES).rglob('*.dds')), *(client / name for name in R15)]
            if not (studio / file.relative_to(client)).exists()]


def plugin_files():
    """What goes into Studio for Radon's plugin: path in Studio/ -> bytes."""
    source, window = [(PLUGIN / name).read_bytes().decode('utf-8') for name in ('Radon.lua', 'Window.lua')]
    if ']]>' in source + window:
        raise SystemExit("tools/studio-plugin: ]]> would end the plugin's text early")
    model = ('<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" version="4">\n\t<Item class="Model" referent="RADON0">\n'
             '\t\t<Properties><string name="Name">Radon</string></Properties>\n\t\t<Item class="Script" referent="RADON1">\n'
             '\t\t\t<Properties><bool name="Disabled">false</bool><string name="Name">Radon</string>'
             f'<ProtectedString name="Source"><![CDATA[{source}]]></ProtectedString></Properties>\n\t\t\t<Item class="ModuleScript" referent="RADON2">\n'
             f'\t\t\t\t<Properties><string name="Name">Window</string><ProtectedString name="Source"><![CDATA[{window}]]></ProtectedString></Properties>\n'
             '\t\t\t</Item>\n\t\t</Item>\n\t</Item>\n</roblox>\n')
    files = {'BuiltInPlugins/Radon.rbxmx': model.encode('utf-8')}
    for picture in sorted(PLUGIN.glob('*.png')):
        files[f'content/textures/Radon/{picture.name}'] = picture.read_bytes()
    return files


def addon_files(client):
    return {'Plugins/Qt5/imageformats/radonstudio.dll': ADDON.read_bytes(), 'apidump.txt': (client / 'apidump.txt').read_bytes()}


def old_files(studio, files):
    return [name for name, content in files.items() if not (studio / name).is_file() or (studio / name).read_bytes() != content]


def left_to_do(studio, client):
    """What a run would still change, for tools/build-client-files.py."""
    _, buttons = ribbon((studio / 'RobloxStudioRibbon.xml').read_bytes().decode('utf-8'))
    return buttons + [str(file) for file in missing_files(studio, client)] + old_files(studio, {**plugin_files(), **addon_files(client)})


def main():
    studio, client = [Path(name) for name in sys.argv[1:3]] if len(sys.argv) > 2 else (ROOT / 'Studio', ROOT / 'Client')
    file = studio / 'RobloxStudioRibbon.xml'
    result, removed = ribbon(file.read_bytes().decode('utf-8'))
    if removed:
        backup = file.with_name(file.name + '.bak')
        if not backup.exists():
            shutil.copy2(file, backup)
        file.write_bytes(result.encode('utf-8'))
    print('ribbon:', f'removed {", ".join(removed)}' if removed else 'already done')
    files = missing_files(studio, client)
    for name in files:
        (studio / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(client / name, studio / name)
    print('missing files:', f'copied {", ".join("/".join(name.parts[-2:]) for name in files)}' if files else 'already done')
    for title, files in (("Radon's plugin:", plugin_files()), ('Radon Only settings:', addon_files(client))):
        old = old_files(studio, files)
        for name in old:
            (studio / name).parent.mkdir(parents=True, exist_ok=True)
            (studio / name).write_bytes(files[name])
        print(title, f'wrote {", ".join(old)}' if old else 'already done')


if __name__ == '__main__':
    main()
