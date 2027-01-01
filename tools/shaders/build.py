"""Builds Webserver/node/shaders/radonfx.dll (32 bit, like the client) and
radondlss.exe next to it (64 bit, for DLSS, which has no 32-bit version).

  python build.py                    both, as they ship
  python build.py --tests --out FILE with test commands (src/tests.cpp), never ships;
                                     next to it comes standin.exe (test/standin.cpp)
  python build.py --check            builds and compares with the one in the repo

Needs Visual Studio 2022 with C++ and a Windows SDK. The same input gives the
same bytes with the same versions of both.
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
TARGET = HERE.parent.parent / 'Webserver' / 'node' / 'shaders' / 'radonfx.dll'
HELPER = TARGET.with_name('radondlss.exe')
PACK_KEY = HERE.parent.parent / 'Launcher' / 'effects' / 'pack-key.txt'
SOURCES = ['main', 'calls', 'passes', 'sun', 'effects', 'pack', 'settings', 'menu', 'toast', 'dlss', 'moves', 'scale']


def jobs(tests):
    """Every shader: the name in the C++, its file, its kind and what is defined for it."""
    plain = [('Normal', 'normal'), ('ShadeBlur', 'shadeblur'), ('ShadowBlur', 'shadowblur'), ('AirBlur', 'airblur'), ('Bounce', 'bounce'),
             ('GlowDown', 'glowdown'), ('GlowUp', 'glowup'), ('Edges', 'edges'), ('Seams', 'seams'), ('Half', 'half'), ('Depth', 'depth'), ('Round', 'round'), ('Sunny', 'sunny'), ('Hide', 'hide'),
             ('Skyline', 'skyline'), ('MirrorBlur', 'mirrorblur')]
    out = [(name, file, 'cs', {}) for name, file in plain]
    out += [('DepthSamples', 'depth', 'cs', {'SAMPLES': 1}), ('MirrorBlurAgain', 'mirrorblur', 'cs', {'AGAIN': 1})]
    out += [('Motion', 'motion', 'cs', {}), ('MotionSamples', 'motion', 'cs', {'SAMPLES': 1}), ('MovedVS', 'moved', 'vs', {'VS': 1}), ('MovedPS', 'moved', 'ps', {})]
    for name, file, levels in [('Shade', 'shade', (1, 2, 3)), ('Shadow', 'shadow', (2, 3)), ('Air', 'air', (2, 3)), ('Light', 'light', (1, 2, 3, 4)),
                               ('Mirror', 'mirror', (2, 3, 4)), ('GlowIn', 'glowin', (1, 2)), ('Final', 'final', (1, 2, 3, 4))]:
        out += [(f'{name}{q}', file, 'cs', {'Q': q}) for q in levels]
    out += [(f'Smooth{wide}', 'smooth', 'cs', {'WIDE': wide}) for wide in (1, 2, 4)]
    out += [(f'Mark{name}', 'mark', 'ps', {'VALUE': value}) for name, value in [('Mirror', 0.6), ('Metal', 0.4), ('Polished', 0.25), ('Plastic', 0.1)]]
    out += [('FullVS', 'fullvs', 'vs', {}), ('FullPS', 'fullps', 'ps', {}), ('Enlarge', 'enlarge', 'ps', {}), ('Sign', 'sign', 'ps', {}), ('CardVS', 'card', 'vs', {'VS': 1}), ('CardPS', 'card', 'ps', {})]
    if tests:
        out.append(('Show', 'show', 'cs', {}))
    return out


def newest(paths):
    return max(paths, key=lambda p: [int(n) for n in re.findall(r'\d+', str(p))], default=None)


def tools():
    x86 = Path(os.environ.get('ProgramFiles(x86)', 'C:/Program Files (x86)'))
    fxc = newest((x86 / 'Windows Kits/10/bin').glob('10.*/x86/fxc.exe'))
    where = x86 / 'Microsoft Visual Studio/Installer/vswhere.exe'
    found = json.loads(subprocess.run([str(where), '-version', '[17,18)', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-format', 'json', '-utf8'], capture_output=True).stdout or b'[]') if where.exists() else []
    if not fxc or not found:
        raise SystemExit('Visual Studio 2022 with C++ and a Windows SDK are needed.')
    envs = []
    for bits in (32, 64):
        vcvars = Path(found[0]['installationPath']) / f'VC/Auxiliary/Build/vcvars{bits}.bat'
        lines = subprocess.run(f'"{vcvars}" >nul && set', shell=True, capture_output=True, text=True).stdout.splitlines()
        envs.append(dict(line.split('=', 1) for line in lines if '=' in line))
        if 'INCLUDE' not in envs[-1]:
            raise SystemExit('The Visual Studio tools could not be set up.')
    return fxc, envs[0], envs[1]


def fxc_arguments(fxc, kind, defines, made, source):
    args = [str(fxc), '/nologo', '/O3', '/Qstrip_debug', '/Qstrip_reflect', '/T', f'{kind}_5_0', '/E', 'main']
    for word, value in defines.items():
        args += ['/D', f'{word}={value}']
    return args + ['/Fo', str(made), str(source)]


def compile_shaders(fxc, work, tests):
    common = (HERE / 'hlsl/common.hlsli').read_bytes()

    def one(job):
        name, file, kind, defines = job
        source = HERE / 'hlsl' / f'{file}.hlsl'
        key = hashlib.sha256(common + source.read_bytes() + repr(job).encode()).hexdigest()[:20]
        made = work / f'{name}-{key}.cso'
        if not made.exists():
            done = subprocess.run(fxc_arguments(fxc, kind, defines, made, source), capture_output=True, text=True)
            if done.returncode:
                return name, None, (done.stdout + done.stderr).strip()
        return name, made.read_bytes(), ''

    with ThreadPoolExecutor(3) as pool:
        results = list(pool.map(one, jobs(tests)))
    for name, code, problem in results:
        if code is None:
            print(f'{name}: {problem}', file=sys.stderr)
    if any(code is None for _, code, _ in results):
        raise SystemExit(1)
    (work / 'shaders.inc').write_text(''.join(as_array(name, code) for name, code, _ in results), newline='\n')
    print(len(results), 'shaders,', sum(len(code) for _, code, _ in results) // 1024, 'KB')


def as_array(name, code):
    return f'static const unsigned char k{name}[] = {{{",".join(map(str, code))}}};\n'


def build_standin(fxc, env, work, out):
    """The stand-in for the client -> the line for kinds.inc with its sky."""
    text = ''
    for name, kind, defines in [('Corners', 'vs', {'VS': 1}), ('Solid', 'ps', {}), ('Sky', 'ps', {'SKY': 1})]:
        made = work / f'standin-{name}.cso'
        done = subprocess.run(fxc_arguments(fxc, kind, defines, made, HERE / 'test/standin.hlsl'), capture_output=True, text=True)
        if done.returncode:
            raise SystemExit(done.stdout + done.stderr)
        text += as_array(name, made.read_bytes())
    (work / 'standin.inc').write_text(text, newline='\n')
    done = subprocess.run(['cl', '/nologo', '/std:c++17', '/O2', '/MT', '/EHsc', '/W3', '/WX', '/wd4996', '/utf-8', f'/I{work}', 'standin.cpp', f'/Fe{out}', f'/Fo{work}\\'],
                          cwd=HERE / 'test', env=env, shell=True, capture_output=True, text=True)
    if done.returncode:
        raise SystemExit(done.stdout + done.stderr)
    return (work / 'standin-Sky.cso').read_bytes()[4:20].hex() + ' Sky'


def compile_cpp(env, folder, sources, made, work, flags, link):
    # Relative names and /Brepro: neither the time nor this folder's place get into the file.
    flags = ['/nologo', '/std:c++17', '/O2', '/GL-', '/MT', '/EHsc', '/W3', '/WX', '/wd4996', '/utf-8', '/Brepro', '/DUNICODE', f'/I{work}', '/MP3'] + flags
    done = subprocess.run(['cl'] + flags + [f'{name}.cpp' for name in sources] + [f'/Fe{made}', f'/Fo{work}\\', '/link', '/Brepro', '/OPT:REF', '/OPT:ICF', '/DYNAMICBASE', '/NXCOMPAT'] + link,
                          cwd=HERE / folder, env=env, shell=True, capture_output=True, text=True)
    if done.returncode:
        print(done.stdout, done.stderr, file=sys.stderr)
        raise SystemExit(1)
    return made.read_bytes()


def build_helper(env, work):
    """The 64-bit one first: the DLL starts only exactly this one (helper.inc)."""
    code = compile_cpp(env, 'dlss', ['helper'], work / 'radondlss.exe', work, [], ['/SUBSYSTEM:WINDOWS', '/ENTRY:wmainCRTStartup', 'd3d11.lib', 'dxgi.lib', 'advapi32.lib', 'user32.lib'])
    (work / 'helper.inc').write_text('static const unsigned char kHelper[32] = {' + ','.join(map(str, hashlib.sha256(code).digest())) + '};\n', newline='\n')
    return code


def write_tables(work, more=()):
    lines = []
    for line in [*(HERE / 'kinds.txt').read_text(encoding='utf8').splitlines(), *more]:
        if line and not line.startswith('#'):
            key, kind = line.split()
            lines.append(f'{{{{{",".join(str(b) for b in bytes.fromhex(key))}}}, {kind}}},\n')
    (work / 'kinds.inc').write_text(''.join(lines), newline='\n')
    head = (HERE / 'hlsl/effecthead.hlsl').read_text(encoding='utf8')
    (work / 'effecthead.inc').write_text(f'static const char kEffectHead[] = R"RADON({head})RADON";\n', newline='\n')


def write_pack_key(work, file):
    """The public key shader packs are checked with (pack.js key) -> packkey.inc; without one none is taken."""
    key = bytes.fromhex(file.read_text(encoding='utf8').strip()) if file.exists() else b''
    if len(key) not in (0, 64):
        raise SystemExit(f'{file} is not a key.')
    (work / 'packkey.inc').write_text(f'static const bool kHavePackKey = {"true" if key else "false"};\nstatic const unsigned char kPackKey[64] = {{{",".join(map(str, key)) or "0"}}};\n', newline='\n')
    print('shader packs:', hashlib.sha256(key).hexdigest()[:16] if key else 'no key, so none is taken (pack.js key)')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--tests', action='store_true')
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--out', type=Path)
    parser.add_argument('--work', type=Path, help='keeps compiled shaders there for the next time')
    parser.add_argument('--pack-key', type=Path, default=PACK_KEY, help='another public key for shader packs, for tests')
    options = parser.parse_args()
    if options.tests and not options.out:
        raise SystemExit('A test build needs --out: it does not belong into the repo.')
    if options.pack_key != PACK_KEY and not options.out:
        raise SystemExit('Another key only with --out: the one in the repo is made with ours.')
    fxc, env, env64 = tools()
    with tempfile.TemporaryDirectory() as temporary:
        work = (options.work or Path(temporary)).resolve()
        work.mkdir(parents=True, exist_ok=True)
        compile_shaders(fxc, work, options.tests)
        write_tables(work, [build_standin(fxc, env, work, options.out.resolve().with_name('standin.exe'))] if options.tests else [])
        write_pack_key(work, options.pack_key)
        helper = build_helper(env64, work)
        code = compile_cpp(env, 'src', SOURCES + (['tests'] if options.tests else []), work / 'radonfx.dll', work, ['/LD'] + (['/DRADONFX_TESTS'] if options.tests else []),
                           ['/DEF:radonfx.def', 'dxguid.lib', 'user32.lib', 'gdi32.lib', 'dxgi.lib', 'advapi32.lib', 'bcrypt.lib'])
        target = options.out or TARGET
        both = [(target, code), (target.with_name(HELPER.name), helper)]
        if options.check:
            same = all(file.exists() and file.read_bytes() == made for file, made in both)
            print('same as the ones in the repo' if same else 'NOT the same as the ones in the repo')
            raise SystemExit(0 if same else 1)
        target.parent.mkdir(parents=True, exist_ok=True)
        for file, made in both:
            file.write_bytes(made)
            print(file, len(made) // 1024, 'KB', hashlib.sha256(made).hexdigest())


if __name__ == '__main__':
    main()
