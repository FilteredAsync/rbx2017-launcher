// What ties the program to the PC on Linux. It is one file that lies wherever
// its owner put it; it makes its own entries in the menu, and an update takes
// the file's place.
#include "setup/setup.h"
#include "app/updates.h"
#include "base/assets.h"
#include "plat/sys.h"
#include <errno.h>
#include <sys/stat.h>
#include <unistd.h>

namespace updates { string folder() { if (app::test) return files::joinPath(app::data(), "updates"); string x = sys::environment("XDG_CACHE_HOME"); return files::joinPath(starts(x, "/") ? x : files::joinPath(sys::home(), ".cache"), "robloxclient-launcher-updater"); } }

namespace setup {
static const char* const PLAYER = "rbx2017-launcher.desktop"; static const char* const STUDIO = "rbx2017-studio.desktop"; // as before 3.2
static void log(const string& s) { app::log("launcher", s); }
// A copy of its own: not one somebody is building, and one it may replace.
static bool own() { string f = sys::programFile(); return app::test ? !sys::environment("RADON_TEST_MENU").empty() : !f.empty() && !has(f, "/build") && access(f.c_str(), W_OK) == 0; }
bool installed() { string f = sys::programFile(); return own() && access(files::folderOf(f).c_str(), W_OK) == 0; }

static string menu() { string t = app::test ? sys::environment("RADON_TEST_MENU") : ""; if (!t.empty()) return t; string x = sys::environment("XDG_DATA_HOME"); return files::joinPath(starts(x, "/") ? x : files::joinPath(sys::home(), ".local", "share"), "applications"); }
static bool entry(const char* name, const string& text) { string f = files::joinPath(menu(), name); if (files::readText(f) == text) return false; files::makeFolder(menu()); if (!files::write(f, text)) { log("Could not write " + f + ": " + files::lastError()); return false; } return true; }
void registerLinks() {
  if (!own()) return; string icon = files::joinPath(app::root(), "launcher-icon.png"); Bytes logo = asset("logo.png"); if (files::sizeOf(icon) != (i64)logo.size()) files::write(icon, logo); string exe = "\""; for (char c : sys::programFile()) { if (strchr("\"`$\\", c)) exe += '\\'; exe += c; } exe += "\""; exe = replaced(exe, "%", "%%"); string look = "Icon=" + icon + "\nTerminal=false\n"; bool alone = app::standalone();
  bool fresh = entry(PLAYER, string("[Desktop Entry]\nType=Application\nName=Radon Player\nComment=Play Radon games\nExec=") + exe + (alone ? " --player" : "") + " %U\n" + look + "Categories=Game;\nStartupWMClass=Radon Player\nMimeType=x-scheme-handler/rbx2017;\n" + (alone ? "Actions=settings;\n\n[Desktop Action settings]\nName=Settings\nExec=" + exe + " --settings\n" : string()));
  fresh |= entry(STUDIO, string("[Desktop Entry]\nType=Application\nName=Radon Studio\nComment=Make games with the 2017 Studio\nExec=") + exe + " --studio\n" + look + "Categories=Game;Development;\n"); if (app::test) return;
  string folder = menu(); sys::work([fresh, folder] { string out; if (fresh) { sys::Start s; s.file = "update-desktop-database"; s.args = {folder}; sys::runAndRead(s, out, 15000); } sys::Start s; s.file = "xdg-mime"; s.args = {"default", PLAYER, "x-scheme-handler/rbx2017"}; if (sys::runAndRead(s, out, 15000)) log("Could not register rbx2017:// links (share links will not open the launcher)."); });
}
void shortcuts(bool) { registerLinks(); }
void tasks(bool) {}

// The new file comes to where this one is. One with its version in its name
// gets the new one's name, as the updater before did it.
bool runUpdate(const string& file, bool again) {
  string me = sys::programFile(), to = me; if (me.empty()) return false; string name = files::nameOf(me); for (size_t i = 0; i < name.size(); i++) { size_t j = i; int dots = 0; while (j < name.size() && (isdigit((u8)name[j]) || (name[j] == '.' && j + 1 < name.size() && isdigit((u8)name[j + 1]) && dots < 2))) dots += name[j++] == '.'; if (dots == 2 && isdigit((u8)name[i])) { to = files::joinPath(files::folderOf(me), files::nameOf(file)); break; } }
  string part = to + ".new"; if (!files::copy(file, part) || chmod(part.c_str(), 0755) || rename(part.c_str(), to.c_str())) { log(string("Could not put the update in place: ") + strerror(errno)); unlink(part.c_str()); return false; } if (to != me) unlink(me.c_str()); files::removeFile(file); log("The launcher update is in place: " + to);
  if (again) { sys::Start s; s.file = to; s.args = {"--again", str((long long)sys::ownId())}; s.folder = sys::home(); s.hidden = false; string problem; auto p = sys::start(s, problem); if (p) p->forget(); else log("Could not start again: " + problem); } return true;
}
bool main(const vector<string>& words, int& code) {
  if (words.size() == 1 && words[0] == "--version") { printf("%s\n", app::version().c_str()); code = 0; return true; } return false;
}
}
