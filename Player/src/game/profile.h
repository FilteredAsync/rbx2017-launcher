// The 2017 programs' own folders: a profile apart from the real Roblox's, the
// settings the game keeps there, and its logs.
#pragma once
#include "app/app.h"

namespace profile {
string folder();                  // <root>/profile; on Linux inside the Wine prefix
string localData();               // ...\AppData\Local
vector<std::pair<string, string>> environment(); // for a program that runs with it; the folders are made
string settingsFile();            // GlobalBasicSettings_13.xml
string settingsCopy();

// Studio writes the settings file back as it was when it closes, so what a
// player changed in a game meanwhile was gone. The game's own copy is made
// when a game closed normally and put back before the next one starts.
bool keepSettings(i64 startedAt);
bool putBackSettings();
bool moveStudioPlugins();         // a setting older Studio files left behind

vector<string> logFolders();
vector<string> logTail(i64 startedAt, int lines = 15); // the game's own log's last lines, without tickets
}

// The two rows at the bottom of the game's own Esc > Settings, the frame rate
// limit and the shaders. The game keeps what was picked with its settings, as
// finished tutorials: "RadonRate144", "RadonShadersHigh".
namespace gamemenu {
struct Rows { int rate = 60; string level = "off"; bool ok = false; };
bool has(const string& exe);      // this game has the rows
Rows read(const string& file);    // after a game
string changed(const string& text, const Rows& rows); // the file with them in it; "" when it is not whole
void put(const Rows& rows);       // before a game
}
