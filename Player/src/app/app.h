// What the whole program goes by: its folders, its settings, the server and
// the player's sign-in. The files are the ones the launcher always had.
#pragma once
#include "base/base.h"

// Somebody tells, others listen; on the window's thread.
template <class... A> class Signal {
 public:
  void listen(std::function<void(A...)> f) { all_.push_back(std::move(f)); }
  void operator()(A... a) const { for (size_t i = 0; i < all_.size(); i++) all_[i](a...); }
 private:
  vector<std::function<void(A...)>> all_;
};

namespace app {
extern bool test;              // RADON_TEST_DATA: a copy for tests, beside the installed one
string version();
const string& data();          // settings of this PC: %APPDATA%\RobloxClient Launcher
const string& root();          // game files, config, profile
string inRoot(string_view relative); // with "/"
bool useRoot(const string& folder);  // the installer: into another folder
bool find(string& problem, bool installer = false); // once, at the start; an installer makes no folder where it lies
const string& appId();         // com.rbx2017.launcher
const string& userAgent();

Json config();                 // config/client.json
void saveConfig(const Json& c);
Json options();                // Settings > General, every one of them
bool setOptions(const Json& change, string& problem);
string languageOf(const vector<string>& wanted); // the one of ours

string normalUrl(string_view text); // http://host[:port], "" when it is none
string fixedServer();          // built in; "" when this copy asks for one
string server();               // where we play, "" when it isn't set
bool isHere(const string& url); // the web server runs on this PC, where the client made for localhost finds it
bool oldTls();                 // Windows 7 and 8: the game can't do https there itself

string clientExe();
string studioExe();
bool canPlay();
bool canHost();
bool canStudio();

// Which form it was installed in: config/install.ini
bool standalone();             // no launcher window
void setStandalone(bool on);

extern Signal<> statusChanged; // look at the state again
extern Signal<const Json&> moderation;    // a warning or a ban; null: none
extern Signal<const string&, const string&> logged; // area, line
void log(const char* area, const string& line); // "play", "launcher": also in the log file
string logFile();
}

// Small things kept between starts (the window's own: theme, volume, what was seen).
namespace store {
string get(string_view key);
bool has(string_view key);
void set(string_view key, string_view value);
void remove(string_view key);
void save(); // what is not written yet
}
