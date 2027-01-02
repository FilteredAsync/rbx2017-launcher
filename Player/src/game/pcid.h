#pragma once
#include "base/base.h"

// What this PC is known by on the server, so that a player whose account was
// closed for good is known again (Webserver/node/lib/marks.js). Only hashes
// leave the PC, never a number itself. "board" is the mainboard's, "windows"
// the one the system gave itself as it was installed; either may be missing.
Json pcMarks();
