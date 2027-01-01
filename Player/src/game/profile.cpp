#include "game/profile.h"
#include "plat/sys.h"
#include <algorithm>

namespace profile {
#ifdef _WIN32
string folder() { return app::inRoot("profile"); }
string localData() { return files::joinPath(folder(), "AppData", "Local"); }
vector<std::pair<string, string>> environment() {
  // They find AppData and Documents through USERPROFILE. Their temp folder is
  // there, too: the engine keeps its downloads in <temp>\Roblox\http, and
  // today's Roblox deletes that folder in the shared one.
  string temp = files::joinPath(localData(), "Temp"); files::makeFolder(temp); files::makeFolder(files::joinPath(folder(), "AppData", "Roaming")); files::makeFolder(files::joinPath(folder(), "Documents")); return {{"USERPROFILE", folder()}, {"TEMP", temp}, {"TMP", temp}};
}
vector<string> logFolders() { vector<string> out = {files::joinPath(localData(), "Roblox", "logs")}; string shared = sys::environment("LOCALAPPDATA"); if (!shared.empty() && !app::test) out.push_back(files::joinPath(shared, "Roblox", "logs")); return out; }
#else
string folder() { return files::joinPath(app::inRoot("wine"), "drive_c", "users", sys::userName()); }
string localData() { return files::joinPath(folder(), "AppData", "Local"); }
vector<std::pair<string, string>> environment() { // no questions about Mono and Gecko, no menu entries
  string debug = sys::environment("WINEDEBUG"), dlls = sys::environment("WINEDLLOVERRIDES"); return {{"WINEPREFIX", app::inRoot("wine")}, {"WINEDEBUG", debug.empty() ? "-all" : debug}, {"WINEDLLOVERRIDES", dlls.empty() ? "mscoree,mshtml=;winemenubuilder.exe=d" : dlls}};
}
vector<string> logFolders() { return {files::joinPath(localData(), "Roblox", "logs")}; }
#endif
string settingsFile() { return files::joinPath(localData(), "Roblox", "GlobalBasicSettings_13.xml"); }
string settingsCopy() { return files::joinPath(localData(), "Roblox", "GlobalBasicSettings_13.game.xml"); }

static bool whole(const string& t) { return ends(trim(t), "</roblox>"); }
static string wholeSettings(const string& file) { string t = files::readText(file); return whole(t) && has(t, "UserGameSettings") ? t : ""; }
bool keepSettings(i64 startedAt) { if (files::modifiedMs(settingsFile()) < startedAt) return false; string t = wholeSettings(settingsFile()); return !t.empty() && files::write(settingsCopy(), t); }
bool putBackSettings() { string t = wholeSettings(settingsCopy()); return !t.empty() && t != wholeSettings(settingsFile()) && files::write(settingsFile(), t); }
bool moveStudioPlugins() {
  string file = files::joinPath(localData(), "Roblox", "GlobalSettings_13.xml"), t = files::readText(file), open = "<QDir name=\"PluginsDir\">"; size_t a = t.find(open); if (a == string::npos) return false; a += open.size(); size_t b = t.find("</QDir>", a); if (b == string::npos) return false;
  auto plain = [](string s) { s = replaced(s, "\\", "/"); while (!s.empty() && s.back() == '/') s.pop_back(); return s; }; string home = plain(sys::home()); if (!sameNoCase(plain(t.substr(a, b - a)), home + "/AppData/Local/Roblox/Plugins")) return false; return files::write(file, t.substr(0, a) + home + "/AppData/Local/ROBLOX2017 Revival/Plugins" + t.substr(b));
}

// log_<hex>_<n>.txt
static bool gameLog(const string& name) { auto p = split(lower(name), "_"); return p.size() == 3 && p[0] == "log" && p[1].size() >= 4 && p[1].size() <= 8 && matches(p[1], "[0-9a-f]+") && matches(p[2], "\\d+\\.txt"); }
// Players share this log: join tickets and signatures stay out of it.
static string redacted(const string& line) {
  string out; for (size_t i = 0; i < line.size();) { bool start = !i || !(isalnum((u8)line[i - 1]) || line[i - 1] == '_'), cut = false; if (start) for (auto k : {"ticket=", "sig=", "t="}) { size_t n = strlen(k); if (sameNoCase(string_view(line).substr(i, n), k)) { out += line.substr(i, n) + "…"; i += n; while (i < line.size() && !strchr("& \t\"\\", line[i])) i++; cut = true; break; } } if (!cut) out += line[i++]; } return out;
}
vector<string> logTail(i64 startedAt, int lines) {
  string path, name; i64 newest = 0; for (auto& dir : logFolders()) { if (!path.empty()) break; for (auto& e : files::list(dir)) if (!e.folder && gameLog(e.name) && e.modified >= startedAt - 2000 && e.modified > newest) { newest = e.modified; name = e.name; path = files::joinPath(dir, e.name); } } // the shared folder may hold another program's of the same name
  if (path.empty()) return {}; vector<string> all, out; for (auto& l : split(replaced(files::readText(path), "\r\n", "\n"), "\n")) if (!trim(l).empty()) all.push_back(l); out.push_back("(" + name + ")"); for (size_t i = all.size() > (size_t)lines ? all.size() - lines : 0; i < all.size(); i++) out.push_back(redacted(all[i])); return out;
}
}

namespace gamemenu {
static const std::pair<int, const char*> RATES[] = {{60, "60"}, {120, "120"}, {144, "144"}, {240, "240"}, {0, "Unlimited"}};
static const std::pair<const char*, const char*> LEVELS[] = {{"off", "Off"}, {"low", "Low"}, {"medium", "Medium"}, {"high", "High"}, {"rays", "Ray tracing"}};
static const char* const OPEN = "<string name=\"CompletedTutorials\">";
static const char* const EMPTY = "<roblox xmlns:xmime=\"http://www.w3.org/2005/05/xmlmime\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" xsi:noNamespaceSchemaLocation=\"http://www.roblox.com/roblox.xsd\" version=\"4\">\n\t<External>null</External>\n\t<External>nil</External>\n\t<Item class=\"UserGameSettings\" referent=\"RBX0\">\n\t\t<Properties>\n\t\t\t<string name=\"CompletedTutorials\"></string>\n\t\t\t<string name=\"Name\">GameSettings</string>\n\t\t</Properties>\n\t</Item>\n</roblox>";

bool has(const string& exe) {
  static std::mutex lock; static string key; static bool rows = false; std::lock_guard<std::mutex> g(lock); string k = exe + " " + str((long long)files::sizeOf(exe)) + " " + str((long long)files::modifiedMs(exe)); if (k == key) return rows; files::File f; char b[12]{}; rows = f.openRead(exe) && f.seek(0xe40280) && f.read(b, 12) == 12 && !memcmp(b, "RADON MENU 1", 12); key = k; return rows;
}
static bool listIn(const string& t, size_t& a, size_t& b) { a = t.find(OPEN); if (a == string::npos) return false; a += strlen(OPEN); b = t.find('<', a); return b != string::npos && t.compare(b, 9, "</string>") == 0; }
Rows read(const string& file) {
  Rows r; string t = files::readText(file); size_t a, b; if (!listIn(t, a, b)) return r; bool rate = false, level = false;
  for (auto& e : split(t.substr(a, b - a), ",")) { if (!rate && starts(e, "RadonRate")) for (auto& x : RATES) if (e.substr(9) == x.second) { r.rate = x.first; rate = true; } if (!level && starts(e, "RadonShaders")) for (auto& x : LEVELS) if (e.substr(12) == x.second) { r.level = x.first; level = true; } } r.ok = rate && level; return r;
}
string changed(const string& text, const Rows& r) {
  string t = text; if (!profile::whole(t)) return ""; size_t a, b; if (!listIn(t, a, b)) { size_t i = t.find("<Item class=\"UserGameSettings\""); i = i == string::npos ? i : t.find("<Properties>", i); if (i == string::npos) return ""; t.insert(i + 12, string("\n\t\t\t") + OPEN + "</string>"); listIn(t, a, b); }
  string list, rate, level; for (auto& x : RATES) if (x.first == r.rate) rate = x.second; for (auto& x : LEVELS) if (r.level == x.first) level = x.second; if (rate.empty() || level.empty()) return "";
  for (auto& e : split(t.substr(a, b - a), ",")) if (!e.empty() && !starts(e, "RadonRate") && !starts(e, "RadonShaders")) list += e + ","; list += "RadonRate" + rate + ",RadonShaders" + level + ","; return t.substr(0, a) + list + t.substr(b); // the game wants a comma behind every one, the last too
}
void put(const Rows& r) {
  string first = profile::settingsFile(); for (auto& file : {first, profile::settingsCopy()}) { string t = files::readText(file); if (t.empty()) { if (file != first || (r.rate == 60 && r.level == "off")) continue; t = EMPTY; files::makeFolder(files::folderOf(file)); } string now = changed(t, r); if (!now.empty() && now != files::readText(file)) files::write(file, now); } // the first has to be there for the game; one that is not whole stays as it is
}
}
