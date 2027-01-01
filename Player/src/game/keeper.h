// The small second process that looks after a running game (Windows): it starts
// the game, holds its window inside the launcher's, and protects it. It is this
// same program with the word KEEPER. A launcher that is busy never holds the
// game up, and the protection goes on by itself.
//
// Both sides talk in lines of JSON over the keeper's input and output.
//   to it:    { do: "start", exe, args, env, folder, guard: { server, client, pass, required, shaders } | null }
//             { do: "embed", parent, x, y, w, h }   the game's window, once it shows, goes in there
//             { do: "place", x, y, w, h }  { do: "focus" }  { do: "keys", f8 }  { do: "trim" }
//             { do: "close", grace }       asks the game to close, ends it after grace ms
//   from it:  { ready: 1 }                 it runs
//             { started: pid, base }       { failed: code, text }
//             { shown: 1 }                 the game has its window
//             { inside: true | false, text }
//             { front: bool } { key: "F8" } { still: ms } { settings: revision } { log: text }
//             { ends: text }               the protection closes the game, and why
//             { locked: text }             the server locked the account
//             { sent: name }               a file went to the server
//             { exit: code }               the game is gone; then the keeper goes, too
#pragma once
#include "app/app.h"

constexpr const char* KEEPER = "--keeper";
int keeperMain(const vector<string>& words);
// Only the test build sets these: others may stop this process, and a DLL in
// the game that is ours (software drawing on a PC without a graphics card).
extern bool keeperOpen;
extern string keeperKnows;

// A player's effect, compiled by the DLL of the game graphics in a process of
// its own, which can be ended when it takes too long. Says "ok" or "bad <why>".
constexpr const char* CHECK_EFFECT = "--check-effect";
int checkEffectMain(const string& dll, const string& file);

// Whether the game can draw on this PC, asked in a process of its own: a
// graphics driver takes memory and does not always behave. Says "none" or "ok".
constexpr const char* CHECK_GRAPHICS = "--check-graphics";
int checkGraphicsMain();
string graphicsDriver(); // which cards and drivers Windows uses now
