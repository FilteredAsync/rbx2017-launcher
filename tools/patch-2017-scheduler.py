"""Turns on the second task scheduler the 2017 game client has in it.

    python tools/patch-2017-scheduler.py                       (Client/RobloxPlayerBeta.exe)
    python tools/patch-2017-scheduler.py <RobloxPlayerBeta.exe>...
    python tools/patch-2017-scheduler.py --check [<exe>...]    (report only)
    python tools/patch-2017-scheduler.py --off [<exe>...]      (back to the first one)

It runs the work of a frame on as many threads as the PC has processors, then
waits, where the first one lets every thread look for work by itself. At 60
frames a second that takes 40 % less processor time, and without a limit there
are more frames. It is three flags in the client's own ClientSettings; the
program does not change.

The Frame Rate Limit in the game's menu only reaches this scheduler in a
client tools/patch-client-menu.py has been run on since 3.2. With an older one
every choice would mean 60, so the flags are not set there.
"""

import json
import os
import sys

CLIENT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'Client', 'RobloxPlayerBeta.exe')
FLAGS = ('FFlagTaskSchedulerUseMk2', 'FFlagTSMk2ThrottleStreamJob', 'FFlagTSMk2ThrottleVCJ')

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
menu = __import__('patch-client-menu')


def knows_limit(exe):
    """The menu's setter hands the chosen rate to this scheduler as well."""
    with open(exe, 'rb') as handle:
        return menu.wait_code(menu.WAIT_NEW, menu.ADDRESSES)[0] in handle.read()


def patch(exe, check_only=False, off=False):
    path = os.path.join(os.path.dirname(os.path.abspath(exe)), 'ClientSettings', 'ClientAppSettings.json')
    with open(path, encoding='utf-8-sig') as handle:
        flags = json.load(handle)
    on = all(str(flags.get(name)).lower() == 'true' for name in FLAGS)
    if check_only:
        return 'second scheduler' if on else 'first scheduler'
    if not off and not knows_limit(exe):
        raise ValueError('its Frame Rate Limit does not reach the second scheduler yet: run tools/patch-client-menu.py first')
    for name in FLAGS:
        if off:
            flags.pop(name, None)
        else:
            flags[name] = True
    with open(path, 'w', encoding='utf-8', newline='\n') as handle:
        json.dump(flags, handle, separators=(',', ':'))
    return 'first scheduler' if off else 'second scheduler'


def main():
    args = sys.argv[1:]
    check_only, off = '--check' in args, '--off' in args
    exes = [arg for arg in args if arg not in ('--check', '--off')] or ([CLIENT] if os.path.exists(CLIENT) else [])
    if not exes or any(arg.startswith('-') for arg in exes):
        sys.exit(__doc__)
    failed = False
    for exe in exes:
        try:
            print(f'{exe}: {patch(exe, check_only, off)}')
        except (OSError, ValueError) as error:
            failed = True
            print(f'{exe}: {error}. Nothing changed.')
    if failed:
        sys.exit(1)


if __name__ == '__main__':
    main()
