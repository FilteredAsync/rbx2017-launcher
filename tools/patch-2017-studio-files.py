"""Make Studio's own files fit the Studio we have (RobloxStudioBeta.exe 0.299).

Two things in Studio/ come from another build than the exe:

  - RobloxStudioRibbon.xml is of a later one. Buttons the exe has no action for
    stay grey for good and have no picture (Game Settings, Team Test, Exit
    Game, Beam, Network Simulator), and HOME has the Terrain buttons twice:
    each set has a flag this build doesn't know, and it keeps an entry whose
    flag it doesn't know. The set with the TERRAIN tab's names is the one that
    works. The rest goes, and the groups that leaves empty.
  - Four material textures are missing (brick, concrete, diamondplate,
    plastic: "File not found" in the Output of every place). The game client
    has them, so they are copied from Client/.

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


def missing_textures(studio, client):
    return [file.relative_to(client) for file in sorted((client / TEXTURES).rglob('*.dds'))
            if not (studio / file.relative_to(client)).exists()]


def left_to_do(studio, client):
    """What a run would still change, for tools/build-client-files.py."""
    _, buttons = ribbon((studio / 'RobloxStudioRibbon.xml').read_bytes().decode('utf-8'))
    return buttons + [str(file) for file in missing_textures(studio, client)]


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
    textures = missing_textures(studio, client)
    for name in textures:
        (studio / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(client / name, studio / name)
    print('textures:', f'copied {", ".join("/".join(name.parts[-2:]) for name in textures)}' if textures else 'already done')


if __name__ == '__main__':
    main()
