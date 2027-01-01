// The launcher's log and the game's go to the server after a game, and when the
// game or the launcher failed (Settings > General, Send logs). The server keeps
// them for 2 hours. Personal things are taken out first (scrub.cpp). Nothing
// here waits for anything or fails out loud: what could not be sent stays in
// the folder and goes with the next start or game, for 2 hours.
#pragma once
#include "app/app.h"

namespace reports {
void started(); // what the last run left
struct Game { i64 startedAt = 0; double seconds = 0; i64 code = 0; bool hasCode = false, stopped = false; string problem, placeId, name; };
void game(const Game& g);
void failed(const string& kind, const string& text); // "launcher", "join", "page"
void closing(); // it ends as it should
bool sending();
}
string scrubbed(const string& text); // without what is nobody's business
string scrubbed(const string& text, const vector<string>& names, const string& home);

// What games downloaded, kept to the size picked in Settings > General: the
// client's own cache (it only counts files) and the one older launchers' proxy
// kept. The longest unused go first. Only while neither the game nor Studio runs.
namespace gamecache {
struct Sum { double bytes = 0; int files = 0; };
Sum usage();
Sum trim(double most); // -> what went
}
