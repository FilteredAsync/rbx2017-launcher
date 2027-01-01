"""Builds radonstudio.dll, the "Radon Only" settings of Studio 2017 (README.md).

  python build.py --studio DIR --qt DIR          radonstudio.dll beside this file
  python build.py ... --out FILE                 somewhere else
  python build.py ... --tests --out FILE         with test commands (src/tests.cpp), never ships
  python build.py --checker FILE                 the script checks as a program of their own,
                                                 for tools/studio-tests.js; needs neither DIR

--studio: a 2017 Studio folder, for what its Qt DLLs export. --qt: the include
folder of any Qt 5 from 5.6 on. Needs Visual Studio 2022 with C++ and a Windows
SDK. The same input gives the same bytes with the same versions of both.
"""
import argparse
import json
import os
import re
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
TARGET = HERE / 'radonstudio.dll'
QT = ['Core', 'Gui', 'Widgets']


def tools(bits):
    x86 = Path(os.environ.get('ProgramFiles(x86)', 'C:/Program Files (x86)'))
    where = x86 / 'Microsoft Visual Studio/Installer/vswhere.exe'
    found = json.loads(subprocess.run([str(where), '-version', '[17,18)', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-format', 'json', '-utf8'], capture_output=True).stdout or b'[]') if where.exists() else []
    if not found:
        raise SystemExit('Visual Studio 2022 with C++ and a Windows SDK are needed.')
    vcvars = Path(found[0]['installationPath']) / f'VC/Auxiliary/Build/vcvars{bits}.bat'
    lines = subprocess.run(f'"{vcvars}" >nul && set', shell=True, capture_output=True, text=True).stdout.splitlines()
    env = dict(line.split('=', 1) for line in lines if '=' in line)
    if 'INCLUDE' not in env:
        raise SystemExit('The Visual Studio tools could not be set up.')
    return env


def run(args, env, cwd):
    done = subprocess.run(args, cwd=cwd, env=env, shell=True, capture_output=True, text=True, errors='replace')
    if done.returncode:
        print(done.stdout, done.stderr, file=sys.stderr)
        raise SystemExit(1)


def exports(dll):
    """The names a DLL exports, read from the file."""
    data = dll.read_bytes()
    pe = struct.unpack_from('<I', data, 0x3c)[0]
    count, optional = struct.unpack_from('<H', data, pe + 6)[0], struct.unpack_from('<H', data, pe + 20)[0]
    sections = [struct.unpack_from('<IIII', data, pe + 24 + optional + 40 * i + 8) for i in range(count)]

    def at(rva):
        for size, start, raw_size, raw in sections:
            if start <= rva < start + max(size, raw_size):
                return raw + rva - start
        raise SystemExit(f'{dll.name}: unreadable')
    table = at(struct.unpack_from('<I', data, pe + 24 + 96)[0])
    total, names = struct.unpack_from('<I', data, table + 24)[0], at(struct.unpack_from('<I', data, table + 32)[0])
    out = []
    for i in range(total):
        start = at(struct.unpack_from('<I', data, names + 4 * i)[0])
        out.append(data[start:data.index(b'\0', start)].decode('ascii'))
    return out


def import_libraries(studio, env, work):
    """A .lib for each Qt DLL of Studio: a function 5.6.1 does not have fails here, not on a player's PC."""
    libs = []
    for name in QT:
        definition, lib = work / f'{name}.def', work / f'Qt5{name}.lib'
        definition.write_text(f'LIBRARY Qt5{name}.dll\nEXPORTS\n' + ''.join(f'  {one}\n' for one in exports(studio / f'Qt5{name}.dll')), newline='\n')
        run(['lib', '/nologo', f'/def:{definition}', f'/out:{lib}', '/machine:x86'], env, work)
        libs.append(str(lib))
    return libs


def binary_json(value):
    """Qt 5's own binary JSON, which is how a plugin says what it is."""
    def pad(data):
        return data + b'\0' * (-len(data) % 4)

    def text(string):
        return pad(struct.pack('<H', len(string)) + string.encode('latin1'))

    def container(items, is_object):
        # items: (key or None, value)
        body, table = b'', []
        for key, item in items:
            head = 0
            if is_object:
                table.append(12 + len(body))
            at = 12 + len(body) + (4 + len(text(key)) if is_object else 0)
            if isinstance(item, bool):
                bits, extra = 1 | (int(item) << 5), b''
            elif isinstance(item, int):
                bits, extra = 2 | 8 | (item << 5), b''
            elif isinstance(item, str):
                bits, extra = 3 | 8, text(item)
            else:
                bits, extra = (5 if isinstance(item, dict) else 4), base(item)
            if is_object:
                bits |= 16
            if extra:
                bits |= at << 5
            head = struct.pack('<I', bits)
            if is_object:
                body += head + text(key) + extra
            else:
                table.append((head, extra))
        if is_object:
            offset = 12 + len(body)
            return struct.pack('<III', offset + 4 * len(table), len(table) << 1 | 1, offset) + body + b''.join(struct.pack('<I', one) for one in table)
        # An array: the values stand in the table, what they point to before it.
        entries = b''
        for (head, extra) in table:
            bits = struct.unpack('<I', head)[0]
            if extra:
                bits = (bits & 31) | (12 + len(body)) << 5
            body += extra
            entries += struct.pack('<I', bits)
        return struct.pack('<III', 12 + len(body) + len(entries), len(table) << 1, 12 + len(body)) + body + entries

    def base(item):
        if isinstance(item, dict):
            return container(sorted(item.items()), True)
        return container([(None, one) for one in item], False)

    return b'qbjs' + struct.pack('<I', 1) + base(value)


def write_metadata(work):
    data = b'QTMETADATA  ' + binary_json({
        'IID': 'org.qt-project.Qt.QImageIOHandlerFactoryInterface', 'className': 'RadonStudio', 'version': 0x050600, 'debug': False,
        'MetaData': {'Keys': ['radonstudio'], 'MimeTypes': ['image/x-radonstudio']}})
    (work / 'metadata.inc').write_text(','.join(map(str, data)) + '\n', newline='\n')


def write_names(work):
    for name in ('names-2017', 'names-newer'):
        (work / f'{name}.inc').write_text(','.join(map(str, (HERE / f'{name}.txt').read_bytes())) + '\n', newline='\n')


def build_dll(args, work):
    if not args.studio or not args.qt:
        raise SystemExit('--studio and --qt are needed (see the top of this file).')
    qt, studio = Path(args.qt).resolve(), Path(args.studio).resolve()
    if (qt / 'include').is_dir():
        qt = qt / 'include'
    env = tools(32)
    libs = import_libraries(studio, env, work)
    write_metadata(work)
    write_names(work)
    sources = sorted(p.name for p in (HERE / 'src').glob('*.cpp') if p.name not in ('checker.cpp',) and (args.tests or p.name != 'tests.cpp'))
    made = work / 'radonstudio.dll'
    # /MD: Studio brings the runtime along, and shares its heap with Qt.
    flags = ['/nologo', '/std:c++17', '/O2', '/GL-', '/MD', '/EHsc', '/W3', '/WX', '/wd4996', '/wd4530', '/wd4577', '/utf-8', '/Brepro', '/MP4', '/LD', '/arch:SSE2',
             '/DUNICODE', '/D_UNICODE', '/DNDEBUG', '/DQT_NO_DEBUG', '/DQT_NO_VERSION_TAGGING', '/DQT_NO_CAST_TO_ASCII', '/D_WIN32_WINNT=0x0601', f'/I{work}', f'/external:I{qt}', '/external:W0']
    flags += [f'/external:I{qt / ("Qt" + name)}' for name in QT] + (['/DRADON_TESTS'] if args.tests else [])
    run(['cl'] + flags + sources + [f'/Fe{made}', f'/Fo{work}\\', '/link', '/Brepro', '/OPT:REF', '/OPT:ICF', '/DYNAMICBASE', '/NXCOMPAT', '/SUBSYSTEM:WINDOWS,6.01'] + libs + ['user32.lib', 'gdi32.lib'], env, HERE / 'src')
    check_imports(made, studio)
    return made


def check_imports(made, studio):
    """Everything it asks of the runtime must be in the one Studio has."""
    data = made.read_bytes()
    pe = struct.unpack_from('<I', data, 0x3c)[0]
    count, optional = struct.unpack_from('<H', data, pe + 6)[0], struct.unpack_from('<H', data, pe + 20)[0]
    sections = [struct.unpack_from('<IIII', data, pe + 24 + optional + 40 * i + 8) for i in range(count)]

    def at(rva):
        return next(raw + rva - start for size, start, raw_size, raw in sections if start <= rva < start + max(size, raw_size))

    def string(rva):
        start = at(rva)
        return data[start:data.index(b'\0', start)].decode('ascii')
    entry = at(struct.unpack_from('<I', data, pe + 24 + 104)[0])
    while True:
        names, _, _, dll, _ = struct.unpack_from('<IIIII', data, entry)
        if not dll:
            break
        file = studio / string(dll)
        if file.exists():
            known, spot = set(exports(file)), at(names)
            while struct.unpack_from('<I', data, spot)[0]:
                name = string(struct.unpack_from('<I', data, spot)[0] + 2)
                if name not in known:
                    raise SystemExit(f'{file.name} of Studio has no {name}')
                spot += 4
        entry += 20


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--studio')
    parser.add_argument('--qt')
    parser.add_argument('--out')
    parser.add_argument('--tests', action='store_true')
    parser.add_argument('--checker')
    parser.add_argument('--work', help='keep what is made on the way here')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as temporary:
        work = Path(args.work).resolve() if args.work else Path(temporary)
        work.mkdir(parents=True, exist_ok=True)
        if args.checker:
            out = Path(args.checker).resolve()
            write_names(work)
            sources = ['checker.cpp'] + sorted(p.name for p in (HERE / 'src').glob('lua_*.cpp'))
            run(['cl', '/nologo', '/std:c++17', '/O2', '/MT', '/EHsc', '/W3', '/WX', '/wd4996', '/utf-8', '/MP4', f'/I{work}', *sources, f'/Fe{out}', f'/Fo{work}\\'], tools(64), HERE / 'src')
        else:
            if args.tests and not args.out:
                raise SystemExit('--tests needs --out: that one never ships.')
            code = build_dll(args, work).read_bytes()
            out = Path(args.out).resolve() if args.out else TARGET
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(code)
        print(out, out.stat().st_size // 1024, 'KB')


if __name__ == '__main__':
    main()
