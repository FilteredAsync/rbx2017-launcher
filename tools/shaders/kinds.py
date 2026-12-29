"""Writes kinds.txt: what the game's shaders draw, by the checksum each compiled
shader carries itself. Needed again only for another client version.

  python kinds.py C:/.../Client/shaders/shaders_d3d11.pack
  python kinds.py PACK --sky FILE    only takes the sky's shader out of the pack,
                                     for test/standin.cpp; it stays on this PC

Only checksums and our own words go into kinds.txt, nothing of the shaders.
"""
import re
import struct
import sys
from pathlib import Path

# Name in the pack -> what it is for us (Kind in src/radonfx.h). The first that fits counts.
KINDS = [
    (r'SkyFS', 'Sky'), (r'SmoothWater.*FS', 'Water'), (r'UILitFS', 'Sign'), (r'UIFS', 'Interface'), (r'SSAOCompositFS', 'Shade'), (r'DefaultShadowFS', 'Blob'),
    (r'DefaultNeon.*FS', 'Neon'), (r'Default.*Reflection.*FS', 'Mirror'), (r'Default(Metal|Aluminum|Diamondplate|Ice)HQFS', 'Metal'),
    (r'Default(Marble|Granite)HQFS', 'Polished'), (r'Default(Smooth)?Plastic(HQ)?FS', 'Plastic'),
    (r'DefaultStatic.*VS', 'Still'), (r'DefaultSkinned.*VS', 'Moving'), (r'SmoothCluster.*VS', 'Ground'),
]


def shaders(pack):
    data = Path(pack).read_bytes()
    if data[:4] != b'RBXS':
        raise SystemExit('This is not a shader pack.')
    _, count = struct.unpack_from('<II', data, 4)
    for i in range(count):
        entry = data[16 + i * 96:16 + (i + 1) * 96]
        offset, size = struct.unpack_from('<II', entry, 80)
        code = data[offset:offset + size]
        if code[:4] == b'DXBC':
            yield entry[:64].split(b'\0')[0].decode(), code


def main():
    if len(sys.argv) == 4 and sys.argv[2] == '--sky':
        Path(sys.argv[3]).write_bytes(dict(shaders(sys.argv[1]))['SkyFS'])
        return
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    found = {}
    for name, code in shaders(sys.argv[1]):
        for pattern, kind in KINDS:
            if re.fullmatch(pattern, name):
                found[code[4:20].hex()] = kind
                break
    order = [kind for _, kind in KINDS]
    lines = sorted(found.items(), key=lambda item: (order.index(item[1]), item[0]))
    text = '# Made by kinds.py: the checksum of a compiled shader, and what it draws.\n' + ''.join(f'{key} {kind}\n' for key, kind in lines)
    Path(__file__).with_name('kinds.txt').write_text(text, encoding='utf8', newline='\n')
    print(len(lines), 'shaders')


if __name__ == '__main__':
    main()
