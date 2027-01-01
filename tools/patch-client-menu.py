"""Two more rows in the game's own menu (Esc > Settings): Frame Rate Limit and
Shaders. For the 0.300.0.138971 client only.

    python tools/patch-client-menu.py                       (Client/RobloxPlayerBeta.exe)
    python tools/patch-client-menu.py <RobloxPlayerBeta.exe>...
    python tools/patch-client-menu.py --check [<exe>...]    (report only)

The file size stays the same. Running it again puts the rows in
anew, so it is also how a changed client-menu/rows.lua gets in.

What it changes:
  - the client's list of built-in scripts. GameSettings, the menu's page, is now
    ours (client-menu/rows.lua, compiled by client-menu/luac.py); the client's
    own page stays as it is and is called GameSettingsPage. Ours takes it, adds
    two rows and hands it on. The name and the space come from TestHttpGet, a
    test of the phone app's avatar editor that a PC never runs;
  - the wait between two frames (0xBB6830, 240 bytes): 60 a second as before,
    unless the menu asked for more (client-menu/wait.asm). With the client's
    other scheduler (FFlagTaskSchedulerUseMk2) the menu's number goes there;
  - the property ThrottledJobSleepTime of settings().TaskScheduler. Setting it
    did nothing in this client. Now a negative number is the time between two
    frames and a number from 1 on a level for the shaders; reading it gives what
    the shaders say. Two numbers and an address in 24 unused bytes after the
    client's data, found by the shaders by the mark in front of our script
    (tools/shaders/src/menu.cpp).
settings() is open to the client's own scripts and to plugins only, so a game's
scripts get no further than before. All anybody could do with it is change the
frame rate, 60 or more, and the level of the shaders.
"""

import codecs
import os
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, 'client-menu'))
import luac  # noqa: E402

CLIENT = os.path.join(os.path.dirname(HERE), 'Client')
EXES = ('RobloxPlayerBeta.exe',)

# Entries of the client's script list: name, data, size.
PAGE, SPARE = 0x10444E4, 0x1044BB0
PAGE_NAME, SPARE_NAME, OWN_NAME = 'Settings/Pages/GameSettings', 'TestHttpGet', 'Settings/Pages/GameSettingsPage'
PAGE_DATA, PAGE_SIZE = 0x114D5E0, 17741  # the client's own page
ROOM, ROOM_SIZE = 0x1241E80, 23808       # TestHttpGet's: our mark, the page's new name, our script

MARK = b'RADON MENU 1'
LINK = 0x1AB9300          # after the end of .data, in its last page: zero when the client starts
LINK_RATE, LINK_WISH, LINK_STATE = LINK, LINK + 8, LINK + 16

WAIT, WAIT_ROOM = 0xBB6830, 240
WAIT_OLD = bytes.fromhex(
    '558bec83ec10568bf1f20f1005100c2801b903000000f20f1145f8578b86e001000099f7f983fa01750df20f1005'
    '080c2801f20f1145f88d7e1057')
WAIT_NEW = bytes.fromhex(
    'f20f10442404660f28e0f20f5c4110f20f101d11111111f20f101522222222660f50c3a801744b0f57c9f20f5ccb'
    '660f2fd1763ef20f10d9f20f585910660f28ecf20f5cebb8000040bf660f6ed0660f73f220660f2fd57716660f2f'
    'e97704660f28e3f20f116110c681d801000000c208008b81e001000083f8017408f20f101533333333660f2fd077'
    'e44083f803750233c08981e0010000ebc8f20f104424048b44240885c078133d0000f03f7209f20f2cc0a3444444'
    '44c20800b955555555f20f1181701906008079ef0074eaf20f5981709c82fff20f2cc0f7d83d2a50fe0077d58b49'
    '7c898108020000ebca')
WAIT_SET = 0x9B           # where the setter begins in it
ADDRESSES = {0x11111111: LINK_RATE, 0x22222222: 0x1280C08, 0x33333333: 0x1280C10, 0x44444444: LINK_WISH, 0x55555555: 0x1A57990}
# Until 3.1.0: the same without the client's other scheduler.
WAIT_310 = bytes.fromhex(
    'f20f10442404660f28e0f20f5c4110f20f101d11111111f20f101522222222660f50c3a801744b0f57c9f20f5ccb'
    '660f2fd1763ef20f10d9f20f585910660f28ecf20f5cebb8000040bf660f6ed0660f73f220660f2fd57716660f2f'
    'e97704660f28e3f20f116110c681d801000000c208008b81e001000083f8017408f20f101533333333660f2fd077'
    'e44083f803750233c08981e0010000ebc890f20f104424048b44240885c078133d0000f03f7209f20f2cc0a34444'
    '4444c20800f20f110555555555c20800')
WAIT_310_SET = 0x9C
ADDRESSES_310 = {**ADDRESSES, 0x55555555: LINK_RATE}
# What that scheduler has in this client: its time between frames (1/60 s in
# nanoseconds) where it is made, where it is kept, and a billion.
MK2 = {0xBBFB25: 'c786080200002a50fe00', 0xBB8420: 'a30c7aa501', 0xBB83C9: '803d7f79a50100', 0x1281600: '0000000065cdcd41'}

GETTER, GETTER_OLD = 0x5CA310, 0x1474068  # fld qword ptr [..]; ret
SETTER, SETTER_OLD = 0x412225, 0x589F00   # push ..


class Exe:
    def __init__(self, path):
        with open(path, 'rb') as handle:
            self.data = bytearray(handle.read())
        d = self.data
        pe = struct.unpack_from('<I', d, 0x3C)[0]
        if d[:2] != b'MZ' or d[pe:pe + 4] != b'PE\0\0':
            raise ValueError('not a program')
        count, optional = struct.unpack_from('<H', d, pe + 6)[0], struct.unpack_from('<H', d, pe + 20)[0]
        self.base = struct.unpack_from('<I', d, pe + 24 + 28)[0]
        self.sections = []
        for i in range(count):
            size, rva, raw_size, raw = struct.unpack_from('<4I', d, pe + 24 + optional + 40 * i + 8)
            self.sections.append((rva, size, raw, raw_size))
        self.moves = struct.unpack_from('<2I', d, pe + 24 + 96 + 8 * 5)

    def at(self, va):
        for rva, _, raw, raw_size in self.sections:
            if rva <= va - self.base < rva + raw_size:
                return raw + va - self.base - rva
        raise ValueError(f'{va:#x} is not in the file')

    def read(self, va, size):
        return bytes(self.data[self.at(va):self.at(va) + size])

    def write(self, va, data):
        self.data[self.at(va):self.at(va) + len(data)] = data

    def number(self, va):
        return struct.unpack('<I', self.read(va, 4))[0]

    def name(self, va):
        return codecs.decode(self.read(va, 200).split(b'\0')[0].decode('latin1'), 'rot13')

    def addresses(self, va, size):
        """Where in the relocation list the addresses in that piece of code are: {va: file offset}."""
        first, last, found = va - self.base, va - self.base + size, {}
        at = self.at(self.base + self.moves[0])
        end = at + self.moves[1]
        while at < end:
            page, length = struct.unpack_from('<2I', self.data, at)
            if not length:
                break
            if page < last and page + 0x1000 > first:
                for entry in range(at + 8, at + length, 2):
                    value = struct.unpack_from('<H', self.data, entry)[0]
                    if value >> 12 == 3 and first <= page + (value & 0xFFF) < last:
                        found[self.base + page + (value & 0xFFF)] = entry
            at += length
        return found


def wait_code(code, addresses):
    """The code with its addresses in it, and where they are."""
    places = sorted(WAIT + code.index(struct.pack('<I', stand_in)) for stand_in in addresses)
    for stand_in, address in addresses.items():
        code = code.replace(struct.pack('<I', stand_in), struct.pack('<I', address))
    return code.ljust(WAIT_ROOM, b'\xCC'), places


def patch(path, check_only=False):
    exe = Exe(path)
    if exe.base != 0x400000 or len(exe.sections) < 5:
        raise ValueError('not the 0.300 client')

    code, places = wait_code(WAIT_NEW, ADDRESSES)
    before = wait_code(WAIT_310, ADDRESSES_310)
    if any(exe.read(at, len(text) // 2).hex() != text for at, text in MK2.items()):
        raise ValueError('not the 0.300 client')

    page, spare = [exe.number(PAGE + i) for i in (0, 4, 8)], [exe.number(SPARE + i) for i in (0, 4, 8)]
    done = exe.read(ROOM, len(MARK)) == MARK
    if done:
        now = (exe.read(WAIT, WAIT_ROOM), exe.number(SETTER + 1) - WAIT)
        fits = (now in ((code, WAIT_SET), (before[0], WAIT_310_SET)) and exe.name(page[0]) == PAGE_NAME and exe.name(spare[0]) == OWN_NAME
                and spare[1:] == [PAGE_DATA, PAGE_SIZE] and exe.number(GETTER + 2) == LINK_STATE)
        current = fits and now[0] == code
    else:
        fits = (exe.read(WAIT, len(WAIT_OLD)) == WAIT_OLD and exe.name(page[0]) == PAGE_NAME and exe.name(spare[0]) == SPARE_NAME
                and page[1:] == [PAGE_DATA, PAGE_SIZE] and spare[1:] == [ROOM, ROOM_SIZE]
                and exe.read(GETTER, 2) == b'\xDD\x05' and exe.number(GETTER + 2) == GETTER_OLD
                and exe.read(SETTER, 1) == b'\x68' and exe.number(SETTER + 1) == SETTER_OLD)
    if not fits:
        raise ValueError('not the 0.300 client, or changed by something else')
    # The zeros after .data: in its last page, past its end.
    data = next(s for s in exe.sections if s[0] <= LINK - exe.base < s[0] + s[1] + 0x1000 and s[1] > s[3])
    if not data[0] + data[1] <= LINK - exe.base <= (data[0] + data[1] + 0xFFF & ~0xFFF) - 24:
        raise ValueError('its data ends somewhere else')
    moves = exe.addresses(WAIT, WAIT_ROOM)
    if len(moves) != len(places) or done and sorted(moves) != (places if current else before[1]):
        raise ValueError('its list of addresses is another one')

    # The client's own page has to be one luac.py understands: then ours will be read too.
    stream = luac.unwrap(exe.read(PAGE_DATA, PAGE_SIZE))
    for pc, word in luac.instructions(stream):
        if luac.encode(luac.decode(word, pc), pc) != word:
            raise ValueError('its scripts are written in another way')

    name = codecs.encode(OWN_NAME, 'rot13').encode() + b'\0'
    start = 16 + len(name) + 15 & ~15
    with open(os.path.join(HERE, 'client-menu', 'rows.lua'), encoding='utf-8') as source:
        script = luac.compile_lua(source.read(), 'rows.lua')
    room = (MARK + struct.pack('<I', LINK - exe.base) + name).ljust(start, b'\0') + script
    if len(room) > ROOM_SIZE:
        raise ValueError(f'rows.lua is too long by {len(room) - ROOM_SIZE} bytes')
    room = room.ljust(ROOM_SIZE, b'\0')
    if done and current and exe.read(ROOM, ROOM_SIZE) == room and page[1:] == [ROOM + start, len(script)]:
        return 'has the rows already'
    if check_only:
        return 'would get the rows anew' if done else 'would get the rows'

    exe.write(ROOM, room)
    exe.write(PAGE + 4, struct.pack('<2I', ROOM + start, len(script)))
    exe.write(SPARE, struct.pack('<3I', ROOM + 16, PAGE_DATA, PAGE_SIZE))
    exe.write(WAIT, code)
    for entry, place in zip(sorted(moves.values()), places):
        exe.data[entry:entry + 2] = struct.pack('<H', 3 << 12 | place - exe.base & 0xFFF)
    exe.write(GETTER + 2, struct.pack('<I', LINK_STATE))
    exe.write(SETTER + 1, struct.pack('<I', WAIT + WAIT_SET))
    with open(path, 'wb') as handle:
        handle.write(exe.data)
    return f'has the rows now ({len(script)} bytes of script)'


def main():
    args = sys.argv[1:]
    check_only = '--check' in args
    exes = [arg for arg in args if arg != '--check'] or [os.path.join(CLIENT, name) for name in EXES if os.path.exists(os.path.join(CLIENT, name))]
    if not exes or any(arg.startswith('-') for arg in exes):
        sys.exit(__doc__)
    failed = False
    for exe in exes:
        try:
            print(f'{exe}: {patch(exe, check_only)}')
        except (OSError, ValueError, struct.error) as error:
            failed = True
            print(f'{exe}: {error}. Nothing changed.')
    if failed:
        sys.exit(1)


if __name__ == '__main__':
    main()
