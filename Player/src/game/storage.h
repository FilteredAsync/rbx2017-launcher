// What the launcher and the 2017 programs leave behind, for Settings > Storage
// and the tidy-up at each start:
//   logs       the game's, Studio's and the game server's logs and crash reports;
//              in the folder shared with the real Roblox only the 2017 names
//   updates    the launcher's downloaded installers
//   leftovers  half-finished downloads in <root>/downloads, never what a host serves
//   studio     Studio as it came from the server (on a host's PC Studio/ is the
//              copy it hands out: not ours to remove)
#pragma once
#include "app/app.h"

namespace storage {
struct Sum { double bytes = 0; int files = 0, skipped = 0; void add(const Sum& s) { bytes += s.bytes; files += s.files; skipped += s.skipped; } };
Json scan();
Sum clean(const string& kind, string& problem);
Sum atStart();
void restoreKept();  // what an update that was cut off left in config/update-keep
int newer(const string& a, const string& b); // > 0: "1.7.10" is newer than "1.7.9"
}
