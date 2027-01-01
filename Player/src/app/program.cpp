#include "app/program.h"
#include "app/lang.h"
#include "app/music.h"
#include "app/reports.h"
#include "app/standalone.h"
#include "app/migrate.h"
#include "app/pictures.h"
#include "app/theme.h"
#include "app/updates.h"
#include "app/watch.h"
#include "game/play.h"
#include "game/storage.h"
#include "game/studio.h"
#include "pages/core.h"
#include "plat/sys.h"
#include "setup/setup.h"
#include "ui/text.h"
#include <thread>

namespace program {
Fn started; static std::unique_ptr<Window> window; static Json waitingLink; static bool linkPlaying = false, behind = false, leaving = false, ending = false; static int messages = 0; static string openAt;
static void log(const string& s) { app::log("launcher", s); }

// From copies of their own: the ones in use could not be replaced with the game's files.
static void fonts() {
  static const char* const NAMES[] = {"SourceSansPro-Light.ttf", "SourceSansPro-Regular.ttf", "SourceSansPro-Semibold.ttf", "SourceSansPro-Bold.ttf"}; string from = app::inRoot("Client/content/fonts"), all = files::joinPath(app::data(), "fonts"); i64 sum = 0; for (auto n : NAMES) sum += std::max<i64>(0, files::sizeOf(files::joinPath(from, n)));
  auto have = files::list(all); if (!sum) { for (auto& e : have) if (e.folder) text::gameFonts(files::joinPath(all, e.name)); return; } string name = str((long long)sum), to = files::joinPath(all, name); files::makeFolder(to); for (auto n : NAMES) { string a = files::joinPath(from, n), b = files::joinPath(to, n); if (files::sizeOf(a) > 0 && files::sizeOf(a) != files::sizeOf(b)) files::copy(a, b); }
  text::gameFonts(to); for (auto& e : have) if (e.folder && e.name != name) files::removeTree(files::joinPath(all, e.name));
}
void gameFilesChanged() { fonts(); if (window) { window->doc.restyle(); } app::statusChanged(); if (window) redrawAvatar(); }

// --- its end -------------------------------------------------------------------------------------------

static void end() {
  if (ending) return; ending = true; leaving = true; offline::stop(); reports::closing(); updates::atEnd(); store::save(); sys::quit();
}
void quitWhenDone() {
  static int timer = 0; static int quiet = 0; if (timer) return; quiet = 0;
  timer = loop::every(2000, [] { string u = launcher::updateNow()["state"].s(); bool working = window || play::running() || play::starting() || linkPlaying || messages || alone::busy() || studio::opening() || studio::carried() || studioFiles().busy() || gameFiles().busy() || offlineFiles().busy() || u == "checking" || u == "downloading" || reports::sending(); quiet = working ? 0 : quiet + 1; if (quiet >= 3) end(); });
}
void startAgain(const string& open) {
  play::unlessPlaying("again", [open] { store::save(); sys::Start s; s.file = sys::programFile(); s.args = {"--again", str((long long)sys::ownId()), "--open", open}; s.hidden = false; string problem; auto p = sys::start(s, problem); if (!p) { log("Could not start again: " + problem); return; } p->forget(); leaving = true; if (window) window->close(); else end(); });
}
// Closing the window ends the game in it: a question first, and then the game
// closes by itself, which is when it saves its settings.
static bool mayClose() {
  if (leaving) return true; if (!play::running()) {
    if (!studio::carried() || app::standalone()) return true; messages++; int pick = sys::ask(window && !window->minimized() ? window.get() : nullptr, sys::Sign::Question, T("Studio is still open."), T("It can't publish until you open Radon Player again."), {T("Quit anyway"), T("Cancel")}, 1, 1); messages--; return pick == 0;
  }
  messages++; int pick = sys::ask(window && !window->minimized() ? window.get() : nullptr, sys::Sign::Question, T("Quitting the launcher ends your game."), "", {T("Leave the game and quit"), T("Cancel")}, 1, 1); messages--; if (pick != 0) return false; leaving = true; play::cancel();
  double from = ticksMs(); static int timer; timer = loop::every(100, [from] { if (play::running() && ticksMs() - from < 8000) return; loop::cancel(timer); if (window) window->close(); }); return false;
}

// --- the window -----------------------------------------------------------------------------------------

bool alone() { return app::standalone() && !window; }
static void open(bool hidden) { // hidden: minimized and never the active one, for a game from the website
  Window::Want w; w.title = "Radon Player"; w.w = 1264; w.h = 721; w.minW = 944; w.minH = 561; w.back = 0xFF121820; w.shown = false; fonts(); window = Window::open(w); if (!window) return; behind = hidden;
  theme::dress(window->doc); startPages(window.get(), std::exchange(openAt, "")); window->setDark(theme::dark()); window->onClose = mayClose; window->onSystemEnds = [] { if (play::running()) play::running()->stop(0); offline::stop(); reports::closing(); store::save(); };
  window->onGone = [] { stopPages(); loop::post([] { window = nullptr; if (app::standalone() && !leaving) quitWhenDone(); else if (!linkPlaying || leaving) end(); }); }; if (hidden) { window->minimize(); } else window->show(); watch::start();
}
void showWindow() { if (alone() && app::standalone()) return; if (!window) { open(false); return; } behind = false; if (window->minimized()) window->restore(); window->show(); window->front(); }
void page(const string& path) { if (app::test) { log("Would open " + SITE + path); return; } sys::openUrl(SITE + path); }
void say(const string& title, const string& text) { messages++; loop::post([title, text] { sys::ask(window && window->visible() && !window->minimized() ? window.get() : nullptr, sys::Sign::Error, title, text, {"OK"}); messages--; }); }

// --- rbx2017://play/<placeId>?host=<server>&server=<game> -------------------------------------------------
// From a game's share page or the website's Play. With launch=client the game
// starts at once, with the site's own join ticket when it gave one; the window
// waits behind it, minimized, and comes to the front afterwards.

static Json linkIn(const vector<string>& words) {
  for (auto& word : words) {
    if (!starts(lower(word), "rbx2017://")) continue; string t = word.substr(10), query; size_t q = t.find('?'); if (q != string::npos) { query = t.substr(q + 1); t = t.substr(0, q); } size_t hash = query.find('#'); if (hash != string::npos) query = query.substr(0, hash); if (!starts(lower(t), "play/")) return Json(); string place = t.substr(5); while (!place.empty() && place.back() == '/') place.pop_back(); while (!place.empty() && place[0] == '/') place = place.substr(1); if (!matches(place, "\\d{1,15}")) return Json();
    std::map<string, string> v; for (auto& part : split(query, "&")) { size_t e = part.find('='); string k = urlDecode(part.substr(0, e)); if (!v.count(k)) v[k] = e == string::npos ? "" : urlDecode(replaced(part.substr(e + 1), "+", " ")); } auto ok = [&](const char* k, const char* pattern) { return matches(lower(v[k]), pattern) ? lower(v[k]) : string(); };
    return Json::object({{"placeId", place}, {"server", ok("server", "[0-9a-f]{8,64}")}, {"host", ok("host", "[a-z0-9.:\\[\\]-]{1,255}")}, {"launch", v["launch"] == "client" ? "client" : ""}, {"ticket", ok("ticket", "[0-9a-f]{32}")}, {"gameId", ok("game", "[0-9a-f]{8,64}")}, {"connect", v["connect"] == "direct" ? "direct" : ""}});
  } return Json();
}
static string actionIn(const vector<string>& words) { for (auto w : {"player", "studio", "settings"}) for (auto& x : words) if (x == string("--") + w) return w; return ""; }
static void deliver(const Json& link) { if (!link) return; waitingLink = link; if (window) launcher::linkWaits(); }
static void linkOver(bool cancelled) { linkPlaying = false; if (leaving) return; if (!cancelled) showWindow(); else if (behind && window && window->minimized()) { leaving = true; window->close(); } if (!window) { if (app::standalone()) quitWhenDone(); else end(); } }
static void linkFailed(const Reply& r) { // nothing started
  linkPlaying = false; if (!(r.cancelled || r.error == "Cancelled.")) { if (app::standalone()) say(T("Could not start the game."), lang::server(r.error)); else { messages++; int pick = sys::ask(window && window->visible() && !window->minimized() ? window.get() : nullptr, sys::Sign::Error, T("Could not start the game."), lang::server(r.error), {"Open the launcher", "Close"}, 1, 1); messages--; if (pick == 0) showWindow(); } }
  if (!window) { if (app::standalone()) quitWhenDone(); else end(); }
}
static void playBehind(play::Options o) { o.link = true; linkPlaying = true; play::start(std::move(o), [](const Reply& r) { if (!r.ok) { linkFailed(r); return; } if (!window && !alone()) open(true); watch::start(); }); } // one that is open stays as it is
static void playFromLink(const Json& link) {
  if (linkPlaying) return; string url = app::server(), host = lower(url); size_t at = host.find("://"); if (at != string::npos) host = host.substr(at + 3); if (play::running()) { linkPlaying = true; linkFailed(Reply::bad("The game is already running. Leave it first, then press Play again.")); return; }
  if ((link["host"] && link["host"].s() != host) || (!app::canPlay() && app::canHost())) { if (alone()) { linkPlaying = true; linkFailed(Reply::bad("That game is on another server.")); return; } Json l = link; l.set("launch", ""); showWindow(); deliver(l); return; } // the window explains it
  play::Options o; string place = link["placeId"].s(), name = "place " + place; o.request = link["server"] ? Json::object({{"gameId", link["server"]}}) : Json::object({{"placeId", place}}); o.game = Json::object({{"placeId", place}, {"name", name}}); if (link["ticket"] && link["gameId"] && link["connect"].s() == "direct") { o.preset.ticket = link["ticket"].s(); o.preset.name = "the website's player"; o.preset.game = Json::object({{"id", link["gameId"]}, {"name", name}, {"placeId", place}, {"address", host}, {"connect", "direct"}}); }
  o.guest = !o.preset && !api::signedIn(); app::log("play", "Website Play: place " + place + (o.preset ? " with the website's join ticket." : ".")); playBehind(std::move(o));
}
static void run(const string& action) { if (action == "studio") studio::openAlone(); else if (action == "settings") alone::settings(); else page("/games"); }
static void other(const vector<string>& words) { // a second start
  Json link = linkIn(words); string action = actionIn(words); if (link && link["launch"].s() == "client") { playFromLink(link); return; } if (alone()) { if (link) page("/games/" + link["placeId"].s()); else run(action); return; } if (action == "studio") { studio::openAlone(); return; } showWindow(); deliver(link);
}

// --- an update before a game ------------------------------------------------------------------------------

static string putOff; // the version the player doesn't want now
static bool updateFirst(const play::TalkRef& t, const play::Options& o) { // on a worker
  double from = ticksMs(); while (!updates::settled() && ticksMs() - from < 2500 && !t->cancelled()) std::this_thread::sleep_for(std::chrono::milliseconds(50)); Json u; { std::mutex m; std::condition_variable bell; bool got = false; loop::post([&] { std::lock_guard<std::mutex> g(m); u = launcher::updateNow(); got = true; bell.notify_all(); }); std::unique_lock<std::mutex> g(m); bell.wait(g, [&] { return got; }); }
  string v = u["version"].s(); if (u["state"].s() != "ready" || v == putOff || t->cancelled()) return false; string pick = t->ask("Launcher " + v + " is ready", "", {{"update", "Update and play"}, {"later", "Play now"}}); if (pick == "cancel") return false; putOff = v; if (pick != "update") return false; app::log("play", "Updating the launcher to " + v + " first.");
  t->lock(); t->show(boot::words::LAUNCHER); boot::saveResume(o.save(), v); loop::post([] { if (updates::install(true)) end(); }); from = ticksMs(); while (ticksMs() - from < 20000) std::this_thread::sleep_for(std::chrono::milliseconds(100)); files::removeFile(app::inRoot("config/resume-play.json")); t->lock(false); app::log("play", "The launcher update did not start; going on without it."); return false;
}
static void goOn(const Json& kept) { // the game that waited for the update
  putOff = kept["version"].s(); app::log("play", "Going on with the game after the launcher update (" + app::version() + ")."); play::Options o = play::Options::of(kept["options"]); if (o.link || alone()) { if (!o.preset) o.guest = !api::signedIn(); playBehind(std::move(o)); return; }
  showWindow(); o.fromPage = false; Json game = o.game; play::start(std::move(o), [game](const Reply& r) { if (r.ok) return; showWindow(); if (!r.cancelled) launcher::playFailed(Json::object({{"text", r.error}, {"game", game}})); });
}

// --- its beginning ------------------------------------------------------------------------------------------

static void fixedServer() { // the built-in one, unless it moved players on
  string fixed = app::fixedServer(); if (fixed.empty()) return; Json c = app::config(); string now = app::server(); if (now == fixed || (!now.empty() && c["movedFrom"])) return; c.set("centralUrl", fixed); app::saveConfig(c); log("Server set to the built-in address" + (now.empty() ? "." : " (was " + now + ")."));
}
static void begin(const vector<string>& words) {
  storage::restoreKept(); fixedServer(); setup::registerLinks(); play::updateFirst = updateFirst; play::linkDone = linkOver; launcher::playFailed.listen([](const Json& f) { if (!window && !ending) say(T("Could not start the game."), lang::server(f["text"].s())); });
  Json kept = boot::takeResume(), link = kept ? Json() : linkIn(words); string action = actionIn(words); bool updated = false; for (size_t i = 0; i < words.size(); i++) { if (words[i] == "--updated") updated = true; if (words[i] == "--open" && i + 1 < words.size()) openAt = words[i + 1]; } bool atOnce = link["launch"].s() == "client", form = app::standalone();
  if (!form && !kept && !atOnce && action != "studio") { showWindow(); deliver(link); } studio::watch(); Json have = gameFiles().installed();
  log("Launcher " + app::version() + " started (" + sys::systemName() + ", folder " + app::root() + ", game files " + (have ? have["version"].s() : app::canPlay() ? "local" : "none") + ", server " + (app::server().empty() ? "not set" : app::server()) + ").");
  reports::started(); auto then = std::make_shared<Fn>(); *then = [=] { *then = nullptr; updates::start(); if (kept) goOn(kept); else if (atOnce) { updates::check(); playFromLink(link); } else if (form) { updates::check(); if (link) page("/games/" + link["placeId"].s()); else if (!action.empty() || !updated) run(action); } else if (action == "studio") studio::openAlone(); if (form || (!window && !linkPlaying)) quitWhenDone(); }; // before the first look for updates and the game's files
  auto once = [then] { if (*then) { Fn f = *then; f(); } }; loop::after(2000, once); sys::work([once] { auto s = storage::atStart(); if (s.files) app::log("launcher", "Tidied up " + str(s.files) + (s.files == 1 ? " old file (" : " old files (") + str((long long)llround(s.bytes / 1048576)) + " MB): game logs older than a week, installed launcher updates, unfinished downloads."); string c = app::options()["cacheGB"].text(); double gb = toNumber(c); if (gb > 0 && !launcher::gameRuns() && !studio::open()) gamecache::trim(gb * 1073741824.); loop::post(once); });
  if (form && !app::test) setup::tasks(true); loop::after(3000, music::sync); loop::after(4000, [] { launcher::checkServerMoved([](const Reply&) {}); }); loop::every(600000, [] { play::unlessPlaying("moved", [] { launcher::checkServerMoved([](const Reply&) {}); }); });
}
int main(const vector<string>& words) {
  string problem; if (!app::find(problem)) { if (problem.empty()) return 2; sys::ask(nullptr, sys::Sign::Error, "Radon could not start.", problem, {"OK"}); return 1; } if (words.size() > 1 && words[0] == "--again") sys::waitFor((u32)toInt(words[1]), 15000);
  if (!sys::first(app::appId(), other, words)) return 0; migrate::once(); lang::use(lang::chosen()); pictures::init(); if (started) started(); begin(words); int code = sys::run(); store::save();
  if (play::running()) std::_Exit(code); // taking our window down would wait for the game's in it, which may hang; the keeper ends the game
  return code;
}
}

namespace launcher {
Signal<> linkWaits; Signal<const Json&> filesProgress;
Json takeLink() { Json l = program::waitingLink; program::waitingLink = Json(); return l; }
void showLauncher() { if (!program::window) program::open(false); else program::showWindow(); }
void copy(const string& t) { if (mainWindow) mainWindow->setClipboard(t); }
void openLauncherLog() { if (!files::exists(app::logFile())) app::log("launcher", "Log opened (nothing logged yet)."); sys::showFile(app::logFile()); }
void openFolder(const string& which) { sys::openFolder(which == "config" ? app::inRoot("config") : which == "logs" ? files::folderOf(app::logFile()) : app::root()); }
string installUpdate() { if (gameRuns() || play::starting()) return "Close the game first."; if (updateNow()["state"].s() != "ready") return "No update is ready yet."; if (!updates::install(true)) return "The update did not start: " + files::lastError(); program::leaving = true; if (program::window) program::window->close(); else program::end(); return ""; }
void setInstallMode(const string& mode, Got g) { bool on = mode == "standalone"; app::setStandalone(on); setup::shortcuts(on); if (!app::test) setup::tasks(on); setup::registerLinks(); app::log("launcher", "Installed as: " + mode + "."); loop::post([g, mode] { g(Reply::good(mode)); }); }
void setOptions(const Json& change, Got g) {
  string problem; bool ok = app::setOptions(change, problem); Json game = Json::object(); for (auto k : {"cacheGB", "sendLogs"}) if (change.has(k)) game.set(k, change[k]); if (ok && game.size()) gameSettingPicked(game); Json now = app::options(); double gb = toNumber(now["cacheGB"].text()); if (ok && change.has("cacheGB") && gb > 0 && !gameRuns() && !play::starting() && !studio::open()) sys::work([gb] { gamecache::trim(gb * 1073741824.); }); loop::post([=] { g(ok ? Reply::good(now) : Reply::bad(problem)); });
}
void setServer(const string& address, Got g) { string fixed = app::fixedServer(), url = fixed.empty() ? app::normalUrl(address) : fixed; if (url.empty()) { loop::post([g] { g(Reply::bad("That server address does not look right (use http://host or host:port).")); }); return; } if (fixed.empty()) { Json c = app::config(); c.set("centralUrl", url); app::saveConfig(c); music::sync(); } loop::post([g, url] { g(Reply::good(url)); }); }
void downloadFiles(Got g) {
  if (gameRuns()) { loop::post([g] { g(Reply::bad("Close the game first.")); }); return; } string url = app::server(); gameFiles().onProgress = [](const Json& i) { loop::post([i] { filesProgress(i); }); };
  sys::work([g, url] { Files& f = gameFiles(); Reply r; if (f.busy()) { f.finish(nullptr); if (f.intact()) r = Reply::good(); } if (!r.ok) r = f.download(url); loop::post([g, r] { if (r.ok) program::gameFilesChanged(); g(r); }); }); // Play is getting them already: the same files
}
void setupChecks(Got g) {
  sys::work([g] {
    Json out = Json::list(); auto put = [&](const char* id, const string& label, bool ok, const string& detail, bool get) { out.push(Json::object({{"id", id}, {"label", label}, {"ok", ok}, {"detail", detail}, {"action", get ? Json("download-files") : Json()}})); }; bool play = app::canPlay(); Json have = gameFiles().installed(); if (app::canHost()) { put("files", play ? "Client and server files" : "Server files (server-only folder: playing from this PC is off)", true, "RobloxClient folder: " + app::root(), false); loop::post([g, out] { g(Reply::good(out)); }); return; }
    put("files", "Game files", play, play ? "Installed in: " + app::root() + (have ? " (version " + have["version"].s() + ")" : "") : "Not downloaded yet: they come from your server.", !play); if (play) { Json u = gameFiles().update(app::server()); if (u) put("files-update", "Game files update", false, "Version " + u["available"].s() + " is on the server (you have " + u["installed"].s() + ", " + str((long long)llround(u["size"].n() / 1e6)) + " MB).", true); }
#ifndef _WIN32
    string problem, wine; if (GameSession::ready([&](const string& s) { wine = s; }, problem)) problem = ""; put("wine", "Wine (runs the game on Linux)", problem.empty(), problem.empty() ? wine : problem, false);
#endif
    loop::post([g, out] { g(Reply::good(out)); });
  });
}
}
