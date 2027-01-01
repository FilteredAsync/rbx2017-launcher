// Radon Studio: brought up to date, started, and whether it is open (friends
// see that, and its files wait until it is closed).
#pragma once
#include "app/api.h"
#include "game/boot.h"

namespace studio {
enum class Is { Open, Closed, Unknown };
Is state();            // waits a little: not on the window's thread
bool open();           // as the last look had it
bool carried();        // it is open and reaches the server only through this program
void watch();          // looks from now on
bool start(const string& url, const std::function<void(const string&)>& log, string& problem); // waits: on a worker. Its files are here
void openAlone();      // without the launcher's window: what goes on shows in the small one
bool opening();
}
