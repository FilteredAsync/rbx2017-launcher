// The program's own updates, from the newest release on GitHub, whose
// latest.yml (latest-linux.yml) names the installer, its size and SHA-512. It
// comes in the background and is installed when the program closes, at once
// with "Restart to Update", or before a game.
#pragma once
#include "app/api.h"

namespace updates {
string folder();           // where they come into; the one electron-updater had
bool can();                // this copy was installed by our installer
void start();              // after a while and every 30 minutes
void check();
bool settled();            // the check that runs has its answer
bool install(bool again);  // the one that is ready; again: and start after it. false: it could not be started
void atEnd();              // the program closes
}
