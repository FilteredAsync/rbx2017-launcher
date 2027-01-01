# Game graphics

Better light for the 2017 client: `radonfx.dll`, which lies next to the game as
`d3d11.dll` while a game runs. Off by default: then it only passes the client's
calls on and draws nothing, so that the Shaders row in the game's own menu can
switch it on while playing (it cannot be loaded into a game that already draws).
Without that row (`../patch-client-menu.py`), on Linux, and when the server says
so (`IDLE` in lib/shaders.js), it is there only while Settings > Theme > Game
Graphics is on.

    python build.py            Webserver/node/shaders/radonfx.dll and radondlss.exe
    python build.py --check    are the ones in the repo made from this source?
    python build.py --tests --out DIR/d3d11.dll

Needs Visual Studio 2022 with C++ and a Windows SDK. With the same versions of
both the same source gives the same bytes, in whatever folder it lies. Commit
both together with the source: servers hand it out, and only accept a game
that has exactly this DLL (lib/shaders.js, lib/playguard.js). The DLL carries the
checksum of `radondlss.exe` and starts no other.

## How it works

The client loads "d3d11.dll" by name, so ours is found first. It passes
everything on to Windows' own and gives the client's device a table of
functions of ours (`src/calls.cpp`): that way it sees what is drawn. A frame of
the client is always the same: solid things, the sky, terrain water, then glass,
signs, names and particles, then the interface. After the water the DLL takes
the picture and its depth, works on them (`src/passes.cpp`) and puts the picture
back, so everything after that stays sharp and as it was.

What is drawn is known by the client's shaders: every compiled shader carries a
checksum, and `kinds.txt` says what the ones that matter draw. `kinds.py` makes
that list from the shader pack of a client on your PC. It has checksums only,
nothing of Roblox's.

For sun shadows the client's own draws are kept and repeated from the sun's side
(`src/sun.cpp`), parts that stand still not in every frame. A game that has its
shadows switched off gets none (`hlsl/sunny.hlsl` looks at the client's own light).

| Level | What it does |
| --- | --- |
| Low | shade in corners, glow, colors, smooth edges |
| Medium | and shadows of the sun, light in the air, water that mirrors and is clear where it is shallow |
| High | and softer shadows, shine on smooth materials, warmer sun and cooler shade |
| Ray tracing | and light that surfaces give each other, stronger mirrors |

Ray tracing follows rays through what is on the screen. What is behind something
or outside the picture is not there for it. A smooth part whose mirrored ray
leaves the picture gets the sky's color of that height instead
(`hlsl/skyline.hlsl` remembers it), or its shine would end in the middle of a
floor. Reflections are made at half size and get softer the further away the
mirrored thing is (`hlsl/mirrorblur.hlsl`); `hlsl/final.hlsl` puts them back onto
full size without going over edges.

While a level is on, the client draws no dark lines along the edges of parts:
the DLL gives it the numbers of its own `Lighting.Outlines = false`. Where the
client smooths edges itself, a pixel there has several samples of different
surfaces; `hlsl/seams.hlsl` gives each one the light of its own.

When the level changes, the game says so at the bottom right for two seconds, the
way it does for its own graphics quality (`src/toast.cpp`).

Cards without Direct3D 11 (feature level 11_0) and Windows' software drawing are
left alone. When the card has no room for a level it goes down to the next one;
when nothing works, the game goes on without us.

## DLSS

A switch of its own, off by default, for GeForce RTX cards: NVIDIA's DLSS at full
size, so for smooth edges and not for more frames. It takes the place of the
level's own smooth edges and also works with the level off. DLSS 4 is NVIDIA's
model K, DLSS 4.5 its model M.

NVIDIA's `nvngx_dlss.dll` is for 64-bit programs only, the game is a 32-bit one.
So `src/dlss.cpp` starts a small 64-bit program (`dlss/helper.cpp`). Both use the
same pictures on the graphics card and tell each other through a fence when it
is their turn. The DLL waits 40 ms at most: after that the frame goes on without
DLSS, a program that hangs or ends is started again, and after the third time
DLSS stays off for that game.

DLSS puts several frames together, so it has to know where everything was:

- the world is drawn shifted by a part of a pixel, another one in every frame:
  the client's own camera block is changed while solid things, sky and water are
  drawn, and put back before signs, names and the interface (`src/calls.cpp`);
- what stands still gets its movement from its depth and the last frame's camera
  (`hlsl/motion.hlsl`);
- what moves by itself (players, loose parts) is drawn twice more with the
  client's own vertex shaders, once with this frame's places and once with the
  last one's; the difference is its movement (`src/moves.cpp`, `hlsl/moved.hlsl`);
- after a jump of the camera it starts anew.

`dlss/ngx.h` has the few declarations it needs, written for this. NVIDIA's file is
not in here and must not be: the player's launcher downloads it from NVIDIA's page
once the player says so (`Launcher/dlss.js`, which also has its version, size and
checksum), and the driver takes only files that NVIDIA signed. `DLSS` in
lib/shaders.js on the server takes the switch away from everybody.

## Resolution

For slow cards: at 75 or 50 percent the world is drawn smaller than the window
and enlarged right before the interface, which stays sharp. It works with the
level off, and a level or a pack then works at the smaller size too. At 100
percent none of it runs. Not together with DLSS, which wants the window's size.

`src/scale.cpp` gives each picture as large as the window that the game draws the
world into a small twin and puts that in its place: as a target, for shaders, for
copies, in viewports, and in the constant that tells full-screen draws the size
of their target (the client reads its depth by pixel number when it has several
samples; with the wrong size its corner shade lands in the wrong place). The
client puts the world onto the window's picture in one draw. Right after that one
`hlsl/enlarge.hlsl` fills the window: smoother along the edges of parts, sharper
across them.

If the client does anything else, or memory is short, it gets its own pictures
back, and the status says `scale=50 other` or `memory` instead of `ok`. Names and
signs in the world belong to the world, so small text on them gets harder to read.

To check a change here, compare the shading at 50 percent with 100 percent in
the same view, with 4 samples and the client's own corner shade on, which it only
is while frames come fast enough.

## Talking to the launcher

`RADON_SHADERS_FILE` names a small text file the DLL looks at twice a second;
without it nothing happens at all. Next to it the DLL writes the same name with
`.status`. Both are described in `src/settings.cpp`, the launcher's side is
`Launcher/shaders.js`.

## Talking to the game's menu

`src/menu.cpp`: three numbers in the client's data, found by a mark that
`../patch-client-menu.py` leaves there. The rows write the frame rate and the
level somebody picked, the DLL writes what is on. The launcher hears of a pick
through `.status` (`picks` counts them), so its settings and the menu's stay the
same. The worst wrong numbers can do there is another level or frame rate.

## Players' effects

One `.hlsl` file with `float3 effect(float2 uv)`; `Launcher/effects/comic.hlsl`
is the example. `hlsl/effecthead.hlsl` goes in front of it: an effect gets the
picture, the distance, which way surfaces face, the time and its sliders,
nothing else. Past the end of the fog and where the game's picture is black all
points have the same distance and direction (`hlsl/hide.hlsl`), so an effect
cannot show what a game hides. No includes, 64 KB, 10 seconds to compile;
one that needs more than 20 ms on the card is left out. Keep the head to what
Wine's compiler knows (it has no `isnan`). The launcher asks `CheckEffect` in the
DLL, from a process of its own, when an effect is imported.

## Shader packs

Whole shaders of ours in one file, `NAME.radonfx`, for the people we hand it to.
A pack builds on a level: its passes take the place of the level's own ones or
come after them, and can draw into pictures of their own. The player imports the
file under Settings > Theme and picks it like a level.

    node pack.js key              once: makes our key
    node pack.js build FOLDER     FOLDER/pack.json and its shaders -> one signed file
    node pack.js show FILE        what is in one

Only packs signed with our key load. The private half is `config/shader-pack-key.pem`:
never commit or share it, and keep a copy, or no new packs can be made for the
launchers that are out. The public half is `Launcher/effects/pack-key.txt`; commit
it, and run `build.py` after it changed, as it is built into the DLL. Without that
file there are no packs and the launcher shows nothing of them.

The DLL checks the signature itself and uses the bytes it checked
(`src/pack.cpp`); the launcher's own check (`Launcher/shaderpack.js`, which has the
format) is only for a clear message. A pack holds compiled compute shaders, names
and numbers, and nothing the processor runs. When one does not load within 10
seconds, needs more than 100 ms a frame on the card or finds no room there, the
level it builds on is drawn and the launcher says why.

`packs/example` is a small one. `pack.json`:

| | |
| --- | --- |
| `id`, `name`, `author`, `version`, `about` | the id is what makes a file a new version of a pack |
| `base` | the level it builds on: `low`, `medium`, `high` or `rays` |
| `picture` | a PNG or JPEG for the launcher, 512 KB at most |
| `sliders` | 8 at most: `name`, `min`, `max`, `value`, and `use`, its name in the shaders |
| `targets` | pictures of its own: `size` (`"1/4"` of the picture, or `"512x512"`), `format` (`r8` `rg8` `rgba8` `r16f` `rg16f` `rgba16f` `rg11b10f` `r32f`), `keep` for the last frame's as `NAME.last` |
| `passes` | `file`, `instead` or `after` a pass of the level, the pictures `in` and `out`; `once`: only when the pictures are new |

`STEPS` and `PICTURES` in `pack.js` have the names of the level's passes and
pictures. A pass with `instead` draws into the level's own pictures and reads what
that one read unless it says something else; one with `after` draws into the
pack's, and after `final` also into `Now`, the finished picture. Everything in
`in` is there under its name (`Clouds.last` as `CloudsLast`), what it draws into as
`Out` and `Out2`, together with all of `hlsl/common.hlsli` and `HISTORY` (0: the
pictures of the last frame are empty). When the block in `common.hlsli`, a name or
a picture's meaning changes so that older packs break, raise `API` in `pack.cpp`
and `shaderpack.js`.

## Tests

`--tests` builds a DLL with commands in it (`src/tests.cpp`) and `standin.exe`
next to it (`test/standin.cpp`), a small program that draws like the client: for
Wine, old cards, a second device and many sizes. With the DLL that ships it needs
the client's own sky shader, `kinds.py PACK --sky FILE`; that file stays on your PC.
`--pack-key FILE` builds one that takes the packs of another key.

## Whose it is

All of it was written for Radon. The ways of doing it are published ones: ambient
occlusion by horizons, cascaded shadow maps with softer edges further away,
marching rays through the depth buffer, FXAA-like smoothing. Nothing in here
comes from Roblox, ReShade or somebody's shader pack.
