"""Let 2017 Studio's plugins switch HttpService.HttpEnabled, as newer Studios do.

Radon's plugin (tools/studio-plugin) sends scripts written in Luau to the server
to have them translated for Play Solo. HttpService refuses while the place has
HttpEnabled off, and in this Studio only Studio itself may set that. The
property is registered with the security it needs (3 = LocalUser); it becomes 1
(Plugin). Scripts of a place, and free models in it, still can't touch it.

    python tools/patch-2017-studio-http.py            (Studio/RobloxStudioBeta.exe)
    python tools/patch-2017-studio-http.py <exe>
    python tools/patch-2017-studio-http.py --check    (report only)

One byte changes. Running it again does nothing once patched. Made for Studio
0.299.0.136981; on any other build it refuses rather than guess.
"""

import os
import struct
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_EXE = os.path.join(ROOT, 'Studio', 'RobloxStudioBeta.exe')

# push security; sub esp, 0xc; mov ecx, prop_httpEnabled; mov eax, esp;
# push offset of httpEnabled; push category_Data; push "HttpEnabled"
REST = bytes.fromhex('83ec0cb9203fa2018bc46a6868bc175701') + b'\x68' + struct.pack('<I', 0x15CE4E4)
OLD, NEW = b'\x6a\x03' + REST, b'\x6a\x01' + REST


def patch(path, check_only=False):
    with open(path, 'rb') as handle:
        data = handle.read()
    if data.count(NEW) == 1 and OLD not in data:
        return f'{path}: already patched'
    if data.count(OLD) != 1:
        return f'{path}: not Studio 0.299.0.136981 (HttpEnabled not found); left alone'
    if check_only:
        return f'{path}: needs patching'
    temp = path + '.patching'
    with open(temp, 'wb') as handle:
        handle.write(data.replace(OLD, NEW))
    os.replace(temp, path)
    return f'{path}: patched'


if __name__ == '__main__':
    for exe in [arg for arg in sys.argv[1:] if not arg.startswith('--')] or [DEFAULT_EXE]:
        print(patch(exe, '--check' in sys.argv))
