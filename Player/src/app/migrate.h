#pragma once
#include "base/base.h"

// What the launchers up to 3.1 kept in their window's storage (theme, music
// volume, language, what was seen): Chromium's "Local Storage", a LevelDB.
// Everything else (config/, themes, music, the sign-in) is read where it is.
namespace migrate {
Json storage(const string& levelDb); // { key: text }, empty when there is none
void once();                         // on the first start: taken over, and Chromium's caches go
}
