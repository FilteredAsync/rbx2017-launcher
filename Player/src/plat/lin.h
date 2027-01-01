// Shared by the Linux files. X11 calls a few things as we do; they are renamed here.
#pragma once
#include "plat/sys.h"
#define Window XWindowId
#define Cursor XCursorId
#define Atom XAtomId
#define Mask XMaskId
#define Display XDisplay
#include <X11/Xlib.h>
#include <X11/Xatom.h>
#include <X11/Xresource.h>
#include <X11/Xutil.h>
#include <X11/cursorfont.h>
#include <X11/keysym.h>
#undef Window
#undef Cursor
#undef Atom
#undef Mask
#undef Display
#undef None
#undef Status

XDisplay* display();                              // null: there is none
bool calmDesktop();
void pump(const std::function<bool()>& done);    // the windows' loop, until done says so
vector<Bytes> iconsOf(const string& program);    // the pictures (PNG) of a Windows program's icon
