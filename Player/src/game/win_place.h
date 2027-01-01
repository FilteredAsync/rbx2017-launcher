// Where Windows puts the game in memory.
#pragma once
#include "plat/win.h"

namespace place {
// The address a program starts at, of one that is there already; 0: unknown.
u32 baseOf(HANDLE process);
// Windows picks an address at random when it first loads a program's file, and
// then keeps it for as long as the file is known to it: until the PC starts
// again, mostly. Opening the file for writing, with nothing written, makes it
// forget, so that the next start gets another address.
bool forget(const string& exe);
}
