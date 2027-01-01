#include "app/lang.h"
#include "game/studio.h"
#include "app/program.h"
#include "app/watch.h"
#include "game/play.h"
#include "game/profile.h"
#include "game/proxy.h"
#include "game/session.h"
#include "plat/sys.h"

namespace studio {
static std::atomic<bool> open_{false}; static std::atomic<int> without{0}; static bool opening_ = false;
bool open() { return open_; }
bool opening() { return opening_; }
static void set(bool on) { if (open_.exchange(on) != on) loop::post([] { watch::tell(); }); }
Is state() { // each opened place is a program of its own
  string ours = lower(app::inRoot("Studio")); bool hidden = false; for (auto& p : sys::programs("RobloxStudioBeta.exe")) { if (p.empty()) hidden = true; else if (lower(files::folderOf(p)) == ours) return Is::Open; } return hidden ? Is::Unknown : Is::Closed;
}
#ifdef _WIN32
// Studio can't reach the server itself: this program passes on what it asks.
static string needed() { string url = app::server(); return url.empty() || direct() || app::isHere(url) ? "" : url; }
static bool carry(string& problem) { if (direct()) { string why; if (!point(false, why)) app::log("play", "Studio's addresses were not changed: " + why + "."); } string url = needed(); return url.empty() || proxy::hold(url, problem); }
static void carryOn(bool open) { // what the look every 20 s found: also a Studio started without this program
  static string last; if (!open) { if (proxy::held()) { proxy::release(); app::log("play", "Studio closed; its requests are not passed on any more."); } return; } string url = needed(), problem; if (url.empty() || proxy::held()) return;
  if (proxy::hold(url, problem)) app::log("play", "Studio is open: its requests go on to " + url + "."); else if (problem != last) app::log("play", problem); last = problem;
}
#else
static bool carry(string&) { return true; }
static void carryOn(bool) {}
#endif
bool carried() {
#ifdef _WIN32
  return open_ && proxy::held();
#else
  return false;
#endif
}
void watch() { // every 20 s, every 2 minutes during a game
#ifdef _WIN32
  studioFiles().around = [](bool over) { string why; if (!point(!over, why)) app::log("play", "Studio's addresses were not changed: " + why + "."); };
#endif
  static std::atomic<bool> looking{false}; static int looks = 0; auto look = [] { if (play::running() && !carried() && looks++ % 6) return; if (!open_ && !app::canStudio()) return; if (looking.exchange(true)) return; sys::work([] { Is now = state(); if (now == Is::Open) { without = 0; set(true); carryOn(true); } else if (now == Is::Closed && open_ && ++without >= 2) { set(false); carryOn(false); } looking = false; }); }; // one place closing and the next opening can leave a moment without
  loop::after(5000, look); loop::every(20000, look);
}
bool start(const string& url, const std::function<void(const string&)>& log, string& problem) {
  if (!GameSession::ready(log, problem) || !carry(problem)) return false; if (profile::moveStudioPlugins()) log("Studio plugins now load from AppData\\Local\\ROBLOX2017 Revival\\Plugins.");
  sys::Start s; s.file = app::studioExe(); s.folder = files::folderOf(s.file); s.env = profile::environment(); s.hidden = false; windowsProgram(s); auto p = sys::start(s, problem); if (!p) { problem = startProblem(0, problem); return false; } loop::post([p] { p->forget(); }); without = 0; set(true); log("Roblox Studio started (server " + url + "). Log in on its start page."); return true;
}
static const boot::Texts TEXTS{"Getting Radon Studio...", "Starting Radon Studio...", "Open anyway", "Studio"};
void openAlone() {
  if (opening_) return; opening_ = true; auto t = boot::Talk::open(nullptr, nullptr); string url = app::server(); auto log = [](const string& s) { app::log("play", s); };
  studioFiles().onProgress = [t](const Json& i) { boot::progress(*t, i, TEXTS); };
  sys::work([=] {
    string problem; bool gone = false; if (url.empty()) problem = "Set your server address first (Settings, Account Info)."; else if (state() != Is::Open) gone = boot::bringUpToDate(studioFiles(), url, *t, log, TEXTS) == boot::Current::Cancelled; studioFiles().onProgress = nullptr;
    if (!gone && problem.empty()) { t->lock(); t->show(TEXTS.start); if (start(url, log, problem)) std::this_thread::sleep_for(std::chrono::seconds(5)); } // it needs about that long to show its window
    loop::post([=] { t->onCancel = nullptr; t->close(); opening_ = false; if (!gone && !problem.empty()) { log("Could not open Studio: " + problem); program::say(T("Could not open Studio."), lang::server(problem)); } });
  });
}
}

namespace launcher {
Signal<const Json&> studioProgress;
void openStudio(Got g) {
  string url = app::server(); if (url.empty()) { loop::post([g] { g(Reply::bad("Set your server address first (Settings, Account Info).")); }); return; } auto log = [](const string& s) { app::log("play", s); }; studioFiles().onProgress = [](const Json& i) { loop::post([i] { studioProgress(i); }); };
  sys::work([=] {
    auto done = [g](const Reply& r) { loop::post([g, r] { g(r); app::statusChanged(); }); }; Files& f = studioFiles(); bool here = app::canStudio();
    if (!here || studio::state() == studio::Is::Closed) { Json update = here ? f.update(url) : Json(); if (!here) log("Downloading Roblox Studio from the server..."); else if (update) log("Updating Roblox Studio (" + update["installed"].s() + " -> " + update["available"].s() + ")..."); if (!here || update) { Reply r = f.download(url); if (!r.ok) { done(r); return; } } }
    string problem; done(studio::start(url, log, problem) ? Reply::good() : Reply::bad(problem));
  });
}
}
