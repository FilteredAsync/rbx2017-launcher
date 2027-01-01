"""The game client starts without waiting for Windows' certificate servers.

    python tools/patch-2017-signature.py                       (Client/RobloxPlayerBeta.exe)
    python tools/patch-2017-signature.py <RobloxPlayerBeta.exe>...
    python tools/patch-2017-signature.py --check [<exe>...]    (report only)

The first thing the client does is ask Windows whether its own file is signed
(WinVerifyTrust). Windows then looks for newer certificates on Microsoft's
servers. Where it cannot reach them (no internet but a local game, a firewall,
an old PC) it waits: 18 seconds without a window on a fresh Windows 7.

One byte changes: the question now says "with what this PC has"
(WTD_CACHE_ONLY_URL_RETRIEVAL). The client still asks, and still does the same
with the answer: only a file without any signature counts as not signed.
Found by the code's shape, not by an address. Running it again does nothing.
"""

import os
import re
import sys

CLIENT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'Client', 'RobloxPlayerBeta.exe')
# dwProvFlags = WTD_SAFER_FLAG; dwUIContext = 0; call WinVerifyTrust; cmp eax, TRUST_E_NOSIGNATURE
SHAPE = re.compile(rb'\xC7\x45(.)\x00([\x01\x11])\x00\x00\xC7\x45(.)\x00{4}\xE8.{4}\x3D\x00\x01\x0B\x80', re.S)
ONLINE, CACHED = 0x01, 0x11


def patch(exe, check_only=False):
    with open(exe, 'rb') as handle:
        data = bytearray(handle.read())
    found = list(SHAPE.finditer(data))
    if len(found) != 1 or found[0].group(3)[0] - found[0].group(1)[0] != 4:
        raise ValueError(f'the question about the signature was found {len(found)} times, not once: not the 0.300 client')
    at = found[0].start(2)
    if data[at] == CACHED:
        return 'asks with what the PC has already'
    if check_only:
        return 'waits for the certificate servers'
    data[at] = CACHED
    with open(exe, 'wb') as handle:
        handle.write(data)
    return f'asks with what the PC has now (one byte at file offset {at:#x})'


def main():
    args = sys.argv[1:]
    check_only = '--check' in args
    exes = [arg for arg in args if arg != '--check'] or ([CLIENT] if os.path.exists(CLIENT) else [])
    if not exes or any(arg.startswith('-') for arg in exes):
        sys.exit(__doc__)
    failed = False
    for exe in exes:
        try:
            print(f'{exe}: {patch(exe, check_only)}')
        except (OSError, ValueError) as error:
            failed = True
            print(f'{exe}: {error}. Nothing changed.')
    if failed:
        sys.exit(1)


if __name__ == '__main__':
    main()
