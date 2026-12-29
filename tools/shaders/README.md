# Game graphics

Better light for the 2017 client: `radonfx.dll`, which lies next to the game as
`d3d11.dll` while a player has Settings > Theme > Game Graphics on. Off by
default. The client itself is not changed.

    python build.py            Webserver/node/shaders/radonfx.dll
    python build.py --check    is the one in the repo made from this source?
    python build.py --tests --out DIR/d3d11.dll

Needs Visual Studio 2022 with C++ and a Windows SDK. With the same versions of
both the same source gives the same bytes, in whatever folder it lies. Commit
the DLL together with the source: servers hand it out, and only accept a game
that has exactly this one (lib/shaders.js, lib/playguard.js).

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

When the level changes, the game says so at the bottom right for two seconds, the
way it does for its own graphics quality (`src/toast.cpp`).

Cards without Direct3D 11 (feature level 11_0) and Windows' software drawing are
left alone. When the card has no room for a level it goes down to the next one;
when nothing works, the game goes on without us.

## Talking to the launcher

`RADON_SHADERS_FILE` names a small text file the DLL looks at twice a second;
without it nothing happens at all. Next to it the DLL writes the same name with
`.status`. Both are described in `src/settings.cpp`, the launcher's side is
`Launcher/shaders.js`.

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

## Tests

`--tests` builds a DLL with commands in it (`src/tests.cpp`) and `standin.exe`
next to it (`test/standin.cpp`), a small program that draws like the client: for
Wine, old cards, a second device and many sizes. With the DLL that ships it needs
the client's own sky shader, `kinds.py PACK --sky FILE`; that file stays on your PC.

## Whose it is

All of it was written for Radon. The ways of doing it are published ones: ambient
occlusion by horizons, cascaded shadow maps with softer edges further away,
marching rays through the depth buffer, FXAA-like smoothing. Nothing in here
comes from Roblox, ReShade or somebody's shader pack.
