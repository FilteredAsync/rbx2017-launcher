// What goes on beside the pages, every 30 seconds: friends see that this
// player is online, in Studio or in a game; the system's notices for friend
// requests, chats and messages; and a server that moved.
#pragma once
#include "app/launcher.h"

namespace watch {
void start();                  // once; again does nothing
void tell();                   // something changed: now
void offline(Fn then);         // signing out, or the end
void forget();                 // somebody else signed in
}
