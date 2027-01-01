// What ties the program to the PC: the installer (the program is its own, with
// a mark at its end and perhaps the game files), updates in place, shortcuts,
// rbx2017:// links, the taskbar's list, and taking it all away again.
#pragma once
#include "app/app.h"

namespace setup {
bool installed();                    // by our installer, or by the old one
bool runUpdate(const string& file, bool again);
void registerLinks();                // rbx2017:// opens this copy
void shortcuts(bool standalone);     // after a change in Settings
void tasks(bool on);                 // a right click on the program in the taskbar
// main.cpp: is this an installer, or asked to install or to go? -> did it, with its exit code
bool main(const vector<string>& words, int& code);

// The end of an installer: <program><game files, or nothing>{ "version", "program", "pack", "manifest" }<its length, 4 bytes>RADONPKG
struct Mark { i64 program = 0, pack = 0; Json about; explicit operator bool() const { return program > 0; } };
Mark mark(const string& file);
}
