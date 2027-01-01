#include "app/app.h"
#include "base/assets.h"
#include "base/pack.h"
#include "net/net.h"
#include "plat/sys.h"
#include "version.h"

namespace app {
bool test = false;
static string data_, root_, id_, agent_;
static std::recursive_mutex lock_;
Signal<> statusChanged;
Signal<const Json&> moderation;
Signal<const string&, const string&> logged;

static const char* volatile built = RADON_VERSION; // in the file as text: tools/package.js looks for it
string version() { string v = test ? sys::environment("RADON_TEST_VERSION") : ""; return v.empty() ? string(built) : v; }
const string& data() { return data_; }
const string& root() { return root_; }
const string& appId() { return id_; }
const string& userAgent() { return agent_; }
string inRoot(string_view relative) { string p(relative); if (files::SEP != '/') for (char& c : p) if (c == '/') c = files::SEP; return files::joinPath(root_, p); }

static bool hasWeb(const string& dir) { return files::exists(files::joinPath(dir, "Webserver", "node", "lib")); }
static bool hasGame(const string& dir) { return files::exists(files::joinPath(dir, "Client", "RobloxPlayerBeta.exe")) || files::exists(files::joinPath(dir, "Server", "RCCService.exe")); }

// The folder with the game: the program's own where it is installed; above it
// where it stands inside a host's folder.
static string findRoot() {
  if (test) { string r = sys::environment("RADON_TEST_ROOT"); if (!r.empty()) return r; }
#ifndef _WIN32
  string x = sys::environment("XDG_DATA_HOME"); return files::joinPath(starts(x, "/") ? x : files::joinPath(sys::home(), ".local", "share"), "rbx2017");
#else
  string own = files::folderOf(sys::programFile()), at = own;
  for (int i = 0; i < 8 && !at.empty(); i++) {
    if (hasWeb(at) && hasGame(at)) return at;
    string up = files::folderOf(at); if (up == at || up.size() < 3) break; at = up;
  }
  return own;
#endif
}

bool find(string& problem, bool installer) {
  string t = sys::environment("RADON_TEST_DATA"); test = !t.empty();
  // Fresh from the compiler it must not get at the settings of whoever builds it.
  if (!test) { string own = files::folderOf(sys::programFile()); for (auto& f : {own, files::folderOf(own)}) if (files::exists(files::joinPath(f, "CMakeCache.txt"))) { fputs("This is a build folder. Set RADON_TEST_DATA to a folder for its data.\n", stderr); problem = ""; return false; } }
  data_ = test ? t : files::joinPath(sys::dataHome(), "RobloxClient Launcher");
  id_ = test ? "com.rbx2017.launcher.test." + sha256(data_.data(), data_.size()).substr(0, 8) : "com.rbx2017.launcher"; // test copies run side by side
  files::makeFolder(data_);
  logs::open(files::joinPath(data_, "logs", "launcher.log"));
  root_ = findRoot();
  if (!installer && !files::makeFolder(files::joinPath(root_, "config"))) { problem = files::lastError(); return false; }
#ifdef _WIN32
  agent_ = "windows/";
#else
  agent_ = "linux/";
#endif
  http::agent = "Radon Player/" + version();
  return true;
}

bool useRoot(const string& folder) { root_ = folder; return files::makeFolder(files::joinPath(root_, "config")); }
string logFile() { return logs::file(); }
void log(const char* area, const string& line) {
  string a = area;
  if (a == "play" || a == "launcher") logs::say(area, line);
  loop::post([a, line] { logged(a, line); });
}

// --- config/client.json ------------------------------------------------------------------

Json config() { std::lock_guard<std::recursive_mutex> g(lock_); Json c = files::readJson(inRoot("config/client.json")); return c.isObject() ? c : Json::object(); }
void saveConfig(const Json& c) { std::lock_guard<std::recursive_mutex> g(lock_); files::write(inRoot("config/client.json"), c.dump(4) + "\n"); }

// The first value of each counts until the player picks another.
static const vector<std::pair<const char*, vector<Json>>>& values() {
  static const vector<std::pair<const char*, vector<Json>>> all = {
    {"extras", {false, true}},          // pages Roblox did not have in 2017
    {"messageNotices", {true, false}},
    {"loadingWindow", {"launcher", "window"}},
    {"cacheGB", {"auto", 1, 2, 5, 10, "none"}},
    {"sendLogs", {true, false}},
    {"language", {"", "en", "es", "pt-br", "fr", "de", "pl", "ru", "tr", "id"}},
  };
  return all;
}
Json options() {
  Json kept = config()["launcher"], out = Json::object();
  for (auto& v : values()) { const Json& have = kept[v.first]; bool known = false; for (auto& x : v.second) if (x == have) known = true; out.set(v.first, known ? have : v.second[0]); }
  return out;
}
bool setOptions(const Json& change, string& problem) {
  for (auto& e : change.entries()) {
    bool known = false; for (auto& v : values()) if (e.first == v.first) for (auto& x : v.second) if (x == e.second) known = true;
    if (!known) { problem = "This launcher does not know that setting."; return false; }
  }
  std::lock_guard<std::recursive_mutex> g(lock_);
  Json c = config(); Json l = c["launcher"].isObject() ? c["launcher"] : Json::object(); l.merge(change); c.set("launcher", l); saveConfig(c);
  return true;
}
string languageOf(const vector<string>& wanted) {
  static const char* ours[] = {"en", "es", "pt-br", "fr", "de", "pl", "ru", "tr", "id"};
  for (auto& one : wanted) { string tag = lower(one); for (auto* code : ours) if (tag == code || cut(tag, 2) == code || cut(code, 2) == cut(tag, 2)) return code; }
  return "en";
}

// --- the server --------------------------------------------------------------------------

string normalUrl(string_view text) {
  string v = trim(text); if (v.empty()) return "";
  string low = lower(v); if (!starts(low, "http://") && !starts(low, "https://")) v = "http://" + v;
  Url u(v); if (!u.ok || u.host.empty() || (u.path != "/" && !u.path.empty())) return "";
  return u.origin();
}
string fixedServer() {
  static string fixed = [] { string t = test ? sys::environment("RADON_TEST_SERVER") : ""; return normalUrl(t.empty() ? assetText("default-server.txt") : t); }();
  return fixed;
}
string server() { return normalUrl(config()["centralUrl"].s()); }
bool isHere(const string& url) {
  string h = lower(url); if (!starts(h, "http://")) return false; h = h.substr(7); h = h.substr(0, h.find('/')); if (ends(h, ":80")) h = h.substr(0, h.size() - 3); if (has(h, ":")) return false; return h == "localhost" || h == "localhost." || starts(h, "127.") || [&] { for (auto& a : ownAddresses()) if (a == h) return true; return false; }();
}
bool oldTls() {
#ifdef _WIN32
  static bool old = [] { string n = sys::systemName(); return starts(n, "Windows 6."); }();
  return old;
#else
  return false;
#endif
}

string clientExe() { return inRoot("Client/RobloxPlayerBeta.exe"); }
string studioExe() { return inRoot("Studio/RobloxStudioBeta.exe"); }
bool canPlay() { return files::exists(clientExe()); }
bool canHost() { return files::exists(inRoot("Server/RCCService.exe")) && files::exists(inRoot("Webserver/www")); }
bool canStudio() { return files::exists(studioExe()); }

bool standalone() {
  string t = files::readText(inRoot("config/install.ini"));
  for (auto& line : split(replaced(t, "\r", ""), "\n")) { string l = lower(trim(line)); if (starts(l, "mode") && has(l, "=")) return trim(l.substr(l.find('=') + 1)) == "standalone"; }
  return false;
}
void setStandalone(bool on) { files::write(inRoot("config/install.ini"), string("[install]\r\nmode=") + (on ? "standalone" : "launcher") + "\r\n"); }
} // namespace app

// --- small things -------------------------------------------------------------------------

namespace store {
static Json all_; static bool loaded_ = false, changed_ = false; static int timer_ = 0;
static string file() { return files::joinPath(app::data(), "window.json"); }
static void load() { if (loaded_) return; loaded_ = true; all_ = files::readJson(file()); if (!all_.isObject()) all_ = Json::object(); }
void save() { if (!changed_) return; changed_ = false; files::writeJson(file(), all_, 0); }
static void later() { changed_ = true; if (!timer_) timer_ = loop::after(400, [] { timer_ = 0; save(); }); }
string get(string_view key) { load(); return all_[key].s(); }
bool has(string_view key) { load(); return all_.has(key); }
void set(string_view key, string_view value) { load(); if (all_.has(key) && all_[key].s() == value) return; all_.set(key, value); later(); }
void remove(string_view key) { load(); if (all_.has(key)) { all_.remove(key); later(); } }
}
