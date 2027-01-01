// The menu's music: the server's (config/menu-music.mp3, fetched from it and
// again when it changes there; one the player put there is never replaced), or
// the player's own files, copied into the launcher's folder (music/).
#pragma once
#include "app/api.h"

namespace music {
Json own();                       // { source: "server" | "own", files: [{ id, name, size }] }
Json add(const vector<string>& picked); // -> { music, added, skipped: [{ name, reason }] }
Json remove(const string& id);
Json use(const string& source);
string fileOf(const string& id);  // "": the server's
i64 stamp();                      // of the server's, -1: none here
void sync();                      // beside the window; tells app::statusChanged when a new one came

// what plays, on a thread of its own; on the window's thread
void play(const string& file, bool again, Fn ended); // the same one again: goes on
void pause();
void volume(float v);             // 0 to 1
}
