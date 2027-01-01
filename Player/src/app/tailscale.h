#pragma once
#include "app/app.h"
#include "app/api.h"

// Players reach the server over the internet now: a Tailscale that earlier
// join codes installed can go (Windows; on Linux we never installed it).
namespace tailscale {
#ifdef _WIN32
bool installed();
Reply uninstall(); // its own uninstaller, to the end -> { removed }
#else
inline bool installed() { return false; }
inline Reply uninstall() { return Reply::good(Json::object({{"removed", true}})); }
#endif
}
