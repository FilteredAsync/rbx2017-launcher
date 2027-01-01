// The game graphics: better light for the 2017 game, by a DLL of ours between it
// and Direct3D that comes from the player's server. It lies next to the game,
// as d3d11.dll, only while a game with it runs: the protection and the server
// know exactly that one. The level, the strength, the effects and the pack go
// into a small text file the DLL looks at while the game runs. It is also
// there with the level off (it then does nothing), so that the row in the
// game's own menu can turn the shaders on.
#pragma once
#include "app/api.h"
#include "game/profile.h"

namespace shaders {
struct Ready { string sha256; vector<std::pair<string, string>> env; string note; gamemenu::Rows rows; }; // sha256 "": the game runs without it
struct Ended { u32 code = 0; double seconds = 0; bool stopped = false; gamemenu::Rows rows; };

Ready prepare(const string& url, const string& exe); // waits; url "": offline play
Ready without(const string& exe);     // for a game that has to run without
Ready lost(const string& exe);        // the DLL went away before the start
string ended(const Ended* how);       // the game closed (null: it never ran) -> what to tell the player

// For the settings page and the keys; all of these may wait for the server.
Json info();
Json set(const Json& change, const string& url, string& problem); // { level, strength, rate, scale, dlss }
Json importEffect(const string& file, const string& url, string& problem); // -> { name, problem }
bool setEffect(const string& id, const Json& change, string& problem);
void removeEffect(const string& id);
Json importPack(const string& file, const string& url, string& problem);
bool setPack(const string& id, const Json& change, const string& url, string& problem);
void removePack(const string& id);
string packPicture(const string& id); // a data: address
void getDlssFile();                   // NVIDIA's own, from NVIDIA, once the player said so
string exampleText();
string next();                        // one level up, then the packs, and round again -> its name
bool active();                        // a game runs with it, and with a level
extern Signal<> picked;               // something was picked in the game's menu
}
