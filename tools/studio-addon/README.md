# The "Radon Only" settings of Studio

`radonstudio.dll` adds them to Studio 2017 (0.299). Studio loads it at its start
as one of Qt's picture formats, from `Plugins/Qt5/imageformats`, so its exe
needs no change for it. `tools/patch-2017-studio-files.py` puts it there,
together with the list of the API that completion and checks read.

They are under File > Radon Only... and on the Plugins tab. Everything is off
until someone switches it on, and is kept in
`%LOCALAPPDATA%\<Studio's name>\Radon` (`studio.json`, `icons`, `studio.log`).

| Part | Source |
| --- | --- |
| Loading, faults, safe start | `plugin.cpp`, `start.cpp`, `hook.cpp`, `settings.cpp` |
| The window | `window.cpp` |
| Theme | `theme.cpp`, `rows.cpp`, `texts.cpp`, `pages.cpp` (web pages in Studio) |
| Camera sensitivity | `camera.cpp` |
| Reading scripts, completing, checking | `lua_*.cpp` (no Qt, no Studio) |
| Completion and command line | `assist.cpp`, `scripts.cpp`, `engine.cpp` (the open place) |
| Marks and the Script Analysis list | `marks.cpp` |
| Icons | `icons.cpp`, `rows.cpp` |
| The plugin's translations on Studio's own site | `trust.cpp` |

When something in Studio isn't as expected, that part stays off and
`studio.log` says why. After two starts that didn't finish, everything is off
until someone switches it on again. To start without any of it, set
`RADON_STUDIO_OFF=1` or put a file named `off` in the folder above.

Build (Visual Studio 2022 with C++, the headers of a Qt 5):

    python tools/studio-addon/build.py --studio <Studio 2017> --qt <Qt>/include

After a change of the server's reference for newer Luau or SpecialService:

    node tools/studio-addon/names.js

Tests of completion and checks, without Studio:

    python tools/studio-addon/build.py --checker <program>
    node tools/studio-tests.js --checker <program>
