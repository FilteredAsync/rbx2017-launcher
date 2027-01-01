// What the program carries with it, packed by tools/assets.js.
#pragma once
#include "base/base.h"
struct Asset { const char* name; const u32* data; u32 size, full; bool packed; };
extern const Asset ASSETS[];
Bytes asset(string_view name); // empty when there is none
inline string assetText(string_view name) { return asText(asset(name)); }
