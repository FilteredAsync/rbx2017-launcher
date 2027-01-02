#include "game/play.h"
#include "app/reports.h"
#include "app/program.h"
#include "app/theme.h"
#include "base/pack.h"
#include "game/pcid.h"
#include "game/relay.h"
#ifdef _WIN32
#include "game/keeper.h"
#endif
#include "game/shaders.h"
#include "ui/text.h"
#include <thread>

namespace launcher { Signal<const Json&> playProgress, playView, playFailed; Signal<bool> playEmbed; Signal<const string&> shadersNote; }

namespace play {
std::function<bool(const TalkRef&, const Options&)> updateFirst; std::function<void(bool)> linkDone;
static void log(const string& s) { app::log("play", s); }
static TalkRef talk; static std::shared_ptr<GameSession> session; static bool startingLocal = false, cancelled_ = false, covering = false, fullForGame = false; static int titleTimer = 0, stillTimer = 0, stills = 0;
static std::map<string, Fn> afterGame; static Fn stopStart;
bool starting() { return talk || startingLocal; }
GameSession* running() { return session.get(); }
void unlessPlaying(const string& name, Fn work) { if (session) afterGame[name] = std::move(work); else work(); }
Json presence() { return session ? Json::object({{"state", "game"}, {"placeId", session->placeId.empty() ? Json() : Json(session->placeId)}}) : Json(); }

Json Options::save() const { Json j = Json::object({{"request", request}, {"game", game}, {"guest", guest}, {"embed", embed}, {"fromPage", fromPage}, {"link", link}}); if (preset) j.set("preset", Json::object({{"ticket", preset.ticket}, {"name", preset.name}, {"game", preset.game}})); return j; }
Options Options::of(const Json& j) { Options o; o.request = j["request"]; o.game = j["game"]; o.guest = j["guest"].b(); o.embed = j["embed"].b(); o.fromPage = j["fromPage"].b(); o.link = j["link"].b(); const Json& p = j["preset"]; if (p.isObject()) { o.preset.ticket = p["ticket"].s(); o.preset.name = p["name"].s(); o.preset.game = p["game"]; } return o; }

// --- how it closed ---------------------------------------------------------------------------
string exitCode(u32 code) { return code > 0xffff ? "0x" + fmt("%X", code) : str((long long)code); }
string closeText(u32 code, double seconds, bool stopped) {
  if (stopped || !(seconds < 20)) return ""; int after = (int)llround(seconds); // whole sentences: the window translates one after the other
  string s = after < 2 ? "Roblox closed right after starting (exit code " + exitCode(code) + ")." : "Roblox closed " + str(after) + " seconds after starting (exit code " + exitCode(code) + ").";
#ifdef _WIN32
  const char* hint = code == 0xC0000005 ? " It crashed (access violation)." : code == 0xC0000135 ? " Windows could not find a DLL it needs." : code == 0xC0000142 ? " Windows could not start it (a DLL failed to load)." : code == 0xC0000409 ? " It stopped itself after an internal error." : ""; return s + hint + " If your antivirus put RobloxPlayerBeta.exe in quarantine, restore and allow it. If the real Roblox is open, close it and try again.";
#else
  return s + " Check that Wine runs 32-bit programs (wine32 installed), then try again.";
#endif
}

// --- the game in the window --------------------------------------------------------------------
static Window* win() { return launcher::mainWindow; }
static void setCover(bool on) { if (covering == on) return; covering = on; launcher::playEmbed(on); if (!on && titleTimer) { loop::cancel(titleTimer); titleTimer = 0; if (win()) win()->setTitle("Radon Player"); } }
static void noteStill(const char* who, double ms) { if (!session || ++stills > 40) return; log(string("The ") + who + " stood still for " + fmt("%.1f", ms / 1000) + " s (" + str((long long)llround(sys::memoryFree() / 1048576)) + " MB of memory free)."); }
static void watchStills() { stills = 0; static double last; last = ticksMs(); if (stillTimer) loop::cancel(stillTimer); stillTimer = loop::every(1000, [] { double late = ticksMs() - last - 1000; last = ticksMs(); if (late > 700) noteStill("launcher", late); }); }
static void toggleFull() { if (!win()) return; fullForGame = !win()->isFullScreen(); win()->fullScreen(fullForGame); }
static void nextGraphics() { // the settings are behind the game, so F8 does it
  sys::work([] { string name = shaders::next(); loop::post([name] { if (!win()) return; win()->setTitle("Radon Player - Game Graphics: " + name); if (titleTimer) loop::cancel(titleTimer); titleTimer = loop::after(4000, [] { titleTimer = 0; if (win()) win()->setTitle("Radon Player"); }); if (session) session->wantF8(shaders::active()); }); });
}
static void closeTalk() { auto t = std::move(talk); talk = nullptr; if (t) { t->onCancel = nullptr; t->close(); } }
static void embedNow(const std::shared_ptr<GameSession>& s) {
  if (!win() || session != s) return; closeTalk(); // before the game goes in: the launcher's window has to be the active one for the game to get the keyboard
  s->onInside = [s] {
    if (session != s) return; if (!s->inside) { setCover(false); return; } setCover(true); if (win()) s->place(win()->inside()); s->wantF8(shaders::active()); watchStills(); std::weak_ptr<GameSession> weak = s; loop::after(20000, [weak] { if (auto s = weak.lock()) if (session == s && covering) sys::trimMemory(); }); // the covered page needs none of its memory
  }; s->embed(win()->handle(), win()->inside());
}
static void follow() { static bool once = false; if (once || !win()) return; once = true; win()->onPlaced = [] { if (session && covering && win()) session->place(win()->inside()); }; win()->onActivated = [] { if (session && covering) session->focus(); }; }

// --- its end -------------------------------------------------------------------------------------
static void wearIcon(bool on) { if (win()) win()->setIconOf(on ? app::clientExe() : ""); }
struct Running { Options o; bool away = false, guarded = false; string name, placeId; gamemenu::Rows rows; };
static void trimCache() { string c = app::options()["cacheGB"].text(); double gb = toNumber(c); if (!(gb > 0) || session || talk) return; sys::work([gb] { auto gone = gamecache::trim(gb * 1073741824.0); if (gone.files) app::log("launcher", "Game downloads: " + str(gone.files) + " old files removed (" + str((long long)llround(gone.bytes / 1048576)) + " MB)."); }); }
static void over(const std::shared_ptr<GameSession>& s, const std::shared_ptr<Running>& r, u32 code) {
  double seconds = (nowMs() - s->startedAt) / 1000.; bool saved = code == 0 && profile::keepSettings(s->startedAt); log("The client closed after " + (seconds < 120 ? str((long long)llround(seconds)) + " s" : str((long long)llround(seconds / 60)) + " min") + " (exit code " + exitCode(code) + (s->stopped ? ", closed from the launcher" : "") + ").");
  string problem = closeText(code, seconds, s->stopped || !s->endedFor.empty()); if (!problem.empty()) { log(problem); for (auto& l : profile::logTail(s->startedAt)) log("  client log: " + l); }
  shaders::Ended how; how.code = code; how.seconds = seconds; how.stopped = s->stopped || !s->endedFor.empty(); if (saved) how.rows = gamemenu::read(profile::settingsFile()); string said = shaders::ended(&how); string closedFor = s->endedFor; if (!closedFor.empty() && !s->sent.empty()) closedFor += " The file was sent to Radon for a look.";
  if (!r->o.local) { reports::Game g; g.startedAt = s->startedAt; g.seconds = seconds; g.code = code; g.hasCode = true; g.stopped = s->stopped; g.problem = !closedFor.empty() ? closedFor : problem; g.placeId = r->placeId; g.name = r->name; reports::game(g); }
  if (!said.empty()) { if (!problem.empty()) problem += " " + said; else launcher::shadersNote(said); }
  bool wasCancelled = cancelled_ && !s->shown; session = nullptr; closeTalk(); wearIcon(false); if (stillTimer) loop::cancel(stillTimer); stillTimer = 0;
  loop::after(5000, [] { if (session || sys::quitting()) return; auto all = std::move(afterGame); afterGame.clear(); for (auto& w : all) w.second(); }); if (fullForGame && win() && win()->isFullScreen()) win()->fullScreen(false); fullForGame = false; setCover(false); trimCache(); if (r->o.local && r->o.local->done) r->o.local->done();
  if (r->away && !sys::quitting()) program::showWindow(); if (r->o.link && linkDone) linkDone(wasCancelled); string text = !closedFor.empty() ? closedFor : problem; if (!text.empty()) launcher::playFailed(Json::object({{"text", text}, {"game", r->o.game}})); app::statusChanged();
}

// --- its start -------------------------------------------------------------------------------------
struct Failed { Reply why; }; [[noreturn]] static void fail(const string& s) { throw Failed{Reply::bad(s)}; }
static void stopIf(const Halt& h) { if (*h) { Reply r = Reply::bad("Cancelled."); r.cancelled = true; throw Failed{r}; } }

static Ticket askTicket(const Options& o, const string& url, const Halt& halt, const std::function<void(const string&)>& wait) {
  Json body = o.request.isObject() ? o.request : Json::object({{"gameId", o.game["id"]}}); body.set("guest", o.guest || o.local != nullptr); if (!o.guest && !o.local && !api::signedIn()) fail("Sign in first, or play as a guest."); double until = ticksMs() + 180000;
  for (;;) {
    api::Call c = api::post("join", body, 10000, o.guest || o.local ? api::As::Nobody : api::As::Player); c.stop = halt; if (o.local) c.url = url; Reply r = api::now(c); stopIf(halt); if (!r.ok) { if (r.status == 404 && r.data["error"].s().empty()) fail("this server is too old for launcher sign-in; update its server files"); throw Failed{r}; }
    if (!r.data["starting"].b()) { Ticket t; t.ticket = r.data["ticket"].s(); t.name = r.data["name"].s(); t.game = r.data["game"]; return t; } if (ticksMs() > until) fail("The game server took too long to start. Try again in a minute."); wait(r.data["message"].s("Starting a server…")); double pause = std::min(5000., std::max(1000., r.data["retryMs"].n(2000))); for (double t = ticksMs() + pause; ticksMs() < t; std::this_thread::sleep_for(std::chrono::milliseconds(50))) stopIf(halt);
  }
}
#ifdef _WIN32
static const char* const PROGRAM = "RobloxClient Launcher.exe"; // as Webserver/node/lib/programs.json calls it, whatever the file is called here
#else
static const char* const PROGRAM = "radon";
#endif
static string shaOf(const string& f) { return files::exists(f) ? sha256File(f) : ""; }
// The server hears which files the game and this program are made of, and gets
// the game's replaced once when they are not its own. -> what the protection goes by
static void announce(const Ticket& t, const string& url, const string& exe, shaders::Ready& graphics, GameSession::Want& w, const TalkRef& ui) {
  static const Json program = [] { string f = sys::programFile(); return Json::object({{"version", app::version()}, {"files", Json::object({{PROGRAM, sha256File(f)}})}}); }();
  for (bool again = false;; again = true) {
    string folder = files::folderOf(exe); Json list = Json::object();
#ifdef _WIN32
    if (!graphics.sha256.empty() && !files::exists(files::joinPath(folder, "d3d11.dll"))) graphics = shaders::lost(exe); // an antivirus took it: the server would say no every time
    for (auto n : {"RobloxPlayerBeta.exe", "fmod.dll"}) { string h = shaOf(files::joinPath(folder, n)); if (!h.empty()) list.set(n, h); } if (!graphics.sha256.empty()) list.set("d3d11.dll", shaOf(files::joinPath(folder, "d3d11.dll"))); const char* platform = "win32";
#else
    const char* platform = "linux";
#endif
    api::Call c = api::post("guard", Json::object({{"ticket", t.ticket}, {"state", "start"}, {"platform", platform}, {"files", list}, {"program", program}, {"pc", pcMarks()}}), 10000, api::As::Maybe); c.stop = ui ? ui->halt : nullptr; Reply r = api::now(c); if (ui) stopIf(ui->halt); if (r.status == 404) return; // a server too old for it
    if (!r.ok && r.data["repair"].b() && !again && ui && !app::canHost()) { log("The game files are not the ones from the server. Downloading them again..."); graphics = shaders::without(exe); ui->show(boot::words::UPDATE); std::atomic<bool> done{false}; std::thread stopper([&] { while (!done) { if (ui->cancelled()) { gameFiles().cancel(); break; } std::this_thread::sleep_for(std::chrono::milliseconds(50)); } }); Reply d = gameFiles().download(url); done = true; stopper.join(); stopIf(ui->halt); if (!d.ok) throw Failed{d}; continue; }
    if (!r.ok) throw Failed{r}; w.guarded = true; w.required = r.data["required"].b(); w.pass = r.data["pass"].s(); if (r.data["settings"].isNumber()) loop::post([now = r.data["settings"].l()] { launcher::gameSettingsChanged(now); }); return;
  }
}
// The base address of a client set up for the server's public names, from the
// ClientDirect.txt beside it; http on Windows 7 and 8, whose own TLS may not do.
static string publicBase(const string& exe) {
  string b = trim(files::readText(files::joinPath(files::folderOf(exe), "ClientDirect.txt"), 1000)), l = lower(b); size_t at = starts(l, "https://m.") ? 10 : starts(l, "http://m.") ? 9 : 0; if (!at || !ends(l, "/")) return ""; auto parts = split(l.substr(at, l.size() - at - 1), "."); if (parts.size() < 2) return ""; for (auto& p : parts) if (!matches(p, "[a-z0-9-]+")) return ""; return app::oldTls() && starts(l, "https:") ? "http:" + b.substr(6) : b;
}

#ifdef _WIN32
static string knownDriver; // the game could draw with it
static bool canDraw() {
  string now = graphicsDriver(); if (now == knownDriver) return true; sys::Start s; s.file = sys::programFile(); s.args = {CHECK_GRAPHICS}; string out; sys::runAndRead(s, out, 10000); if (starts(out, "none")) return false;
  knownDriver = now; if (starts(out, "ok")) loop::post([now] { store::set("graphicsDriver", now); }); return true;
}
static void needGraphics(const TalkRef& ui) {
  const char* text = "This PC has no working graphics driver"; const char* detail = "The game needs one. Install the driver for your graphics card, then try again.";
  while (!canDraw()) { log("There is no graphics driver the game can draw with."); if (!ui) fail(string(text) + ". " + detail); string pick = ui->ask(text, detail, {{"again", "Try again"}, {"anyway", "Play anyway"}}); stopIf(ui->halt); if (pick != "again") break; }
}
#endif
struct Ready { Ticket ticket; GameSession::Want want; shaders::Ready graphics; std::shared_ptr<Relay> relay; string placeId, name; };
static Ready prepare(Options& o, const TalkRef& ui, const string& url, const Halt& halt, double began) { // on a worker
  Ready out; auto wait = [&](const string& s) { loop::post([s] { launcher::playProgress(Json::object({{"text", s}})); }); if (ui) ui->show(s); };
  if (ui) { if (updateFirst && updateFirst(ui, o)) stopIf(halt); stopIf(halt); if (!app::canHost()) { auto was = gameFiles().onProgress; gameFiles().onProgress = [ui, was](const Json& i) { boot::progress(*ui, i); if (was) was(i); }; auto now = boot::bringUpToDate(gameFiles(), url, *ui, log); gameFiles().onProgress = was; if (now == boot::Current::Cancelled) stopIf(ui->halt); stopIf(halt); if (now == boot::Current::Updated) loop::post([] { program::gameFilesChanged(); }); } ui->show(boot::words::START); }
#ifdef _WIN32
  needGraphics(ui); stopIf(halt);
#endif
  if (o.preset && ticksMs() - began > boot::TICKET_MS) { o.preset = Ticket(); o.guest = !api::signedIn(); } // a long download must not outlast it
  out.ticket = o.preset ? o.preset : askTicket(o, url, halt, wait); stopIf(halt); if (ui) ui->show(boot::words::START); Json game = out.ticket.game; if (!game.isObject()) game = Json::object({{"id", o.request["gameId"]}, {"name", o.game["name"]}, {"placeId", o.game["placeId"]}, {"address", o.request["address"]}}); // older servers name no server: then it is the one asked for
  bool direct = game["connect"].s() == "direct"; if (game["address"].s().empty() && !direct) fail("The server did not say where the game runs. Update its server files."); string exe = o.local ? o.local->exe : app::clientExe(); if (!files::exists(exe)) fail("The game client is missing (" + exe + "). If your antivirus removed it, restore it, or download the game files again (Settings > Storage)."); out.placeId = game["placeId"].text(); out.name = game["name"].s();
  string problem; if (!GameSession::ready(log, problem)) fail(problem); out.graphics = shaders::prepare(o.local ? "" : url, exe); GameSession::Want& w = out.want; if (!o.local) announce(out.ticket, url, exe, out.graphics, w, ui); stopIf(halt); if (ui) ui->show(boot::words::START);
  string home = o.local ? "http://localhost./" : publicBase(exe); if (home.empty()) { if (!app::isHere(url)) fail("These game files have no client for the server's public address. Download the game files again (Settings > Storage)."); home = "http://localhost./"; } else if (!o.local) log("The client talks to " + home + " itself.");
  string connect = "connect=direct"; if (direct) log("The client connects to the game server (" + game["address"].s() + ") itself."); else { out.relay = std::make_shared<Relay>(); if (!out.relay->start(game["address"].s(), problem)) fail("could not reach the game address " + game["address"].s() + ": " + problem); log("Relaying the game connection to " + out.relay->target() + "."); connect = "relayport=" + str(out.relay->port()); }
  w.exe = exe; w.folder = files::folderOf(exe); w.server = url; w.shaders = out.graphics.sha256; w.args = {"--play", "-a", home + "Login/Negotiate.ashx/", "-t", "Test", "-j", home + "game/placelauncher.ashx/?gameId=" + urlPart(game["id"].text()) + "&ticket=" + out.ticket.ticket + "&" + connect}; w.env = profile::environment(); for (auto& e : out.graphics.env) w.env.push_back(e);
  log("Joining \"" + out.name + "\" as " + (out.ticket.name.empty() ? "your account" : out.ticket.name) + "."); if (profile::putBackSettings()) log("Studio had changed the game's settings (volume, mouse, graphics): the player's are back."); gamemenu::put(out.graphics.rows); return out;
}

static void failed(const Options& o, bool away, const Reply& why, const Got& done) {
  closeTalk(); startingLocal = false; if (!session) { wearIcon(false); shaders::ended(nullptr); } if (away && !session && !sys::quitting()) program::showWindow(); if (o.local && o.local->done) o.local->done(); string text = why.error;
  if (!why.cancelled && text != "Cancelled." && text != "Cancelled") { log("Could not join: " + text); if (!(why.status >= 400 && why.status < 500) && !why.offline) reports::failed("join", text); } if (done) done(why); app::statusChanged();
}
void start(Options o, Got done) {
  auto no = [&](const char* s) { Reply r = Reply::bad(s); loop::post([done, r] { done(r); }); }; if (session) { no("The client is already running. Close it first."); return; } if (starting()) { no("A game is already starting."); return; }
  bool inFront = !o.link && win() && win()->visible() && !win()->minimized(), away = !o.local && inFront && app::options()["loadingWindow"].s() == "window"; cancelled_ = false; wearIcon(true); follow(); GameSession::warmUp();
  if (!o.local) { if (inFront && o.fromPage && !away) talk = boot::Talk::inside(); else talk = boot::Talk::open(inFront && !away ? win() : nullptr, [away] { if (away && win()) win()->hide(); }); talk->onCancel = [] { cancel(); }; } else startingLocal = true;
  auto ui = talk; auto halt = ui ? ui->halt : makeHalt(); static Halt current; current = halt; string url = o.local ? o.local->url : app::server(); double began = ticksMs(); auto opts = std::make_shared<Options>(std::move(o)); stopStart = [] { if (current) *current = true; };
#ifdef _WIN32
  knownDriver = store::get("graphicsDriver");
#endif
  sys::work([=] {
    std::shared_ptr<Ready> r; Reply why; try { r = std::make_shared<Ready>(prepare(*opts, ui, url, halt, began)); } catch (Failed& f) { why = f.why; }
    loop::post([=] {
      if (!r || *halt) { Reply w = why; if (r) { w = Reply::bad("Cancelled."); w.cancelled = true; } failed(*opts, away, w, done); return; } if (session) { failed(*opts, away, Reply::bad("The client is already running. Close it first."), done); return; }
      auto s = std::make_shared<GameSession>(); session = s; startingLocal = false; s->name = r->name; s->placeId = opts->local ? "" : r->placeId; s->local = opts->local != nullptr; auto about = std::make_shared<Running>(); about->o = *opts; about->away = away; about->name = r->name; about->placeId = r->placeId; if (!r->graphics.note.empty()) launcher::shadersNote(r->graphics.note); auto relay = r->relay; bool inside = opts->embed && !away && GameSession::canEmbed();
      s->onKey = [](const string& k) { if (k == "F11") toggleFull(); else if (k == "F8") nextGraphics(); }; s->onStill = [](double ms) { noteStill("game", ms); }; s->onSettings = [](long long revision) { launcher::gameSettingsChanged(revision); }; s->onExit = [s, about, relay](u32 code) { (void)relay; over(s, about, code); }; std::weak_ptr<GameSession> weak = s;
      s->onShown = [weak, inside] { auto s = weak.lock(); if (!s || session != s) return; if (inside) embedNow(s); else { auto t = talk; loop::after(300, [t] { if (t && talk == t) closeTalk(); }); } }; // it takes the focus first
      s->onStarted = [=](const string& problem) {
        auto s = weak.lock(); if (!problem.empty()) { session = nullptr; if (s) s->onExit = nullptr; failed(*opts, away, Reply::bad(problem), done); return; } log("The client started (process " + str((long long)s->pid) + (s->base.empty() ? "" : ", at " + s->base) + ")."); auto t = talk; if (t) { if (!opts->link && !away) t->lock(); loop::after(25000, [t] { if (talk == t) closeTalk(); }); } // the loading page has the button from here
        if (done) done(Reply::good(Json::object({{"name", r->ticket.name}, {"guest", opts->guest}}))); app::statusChanged();
      }; s->start(r->want);
    });
  });
}
void cancel() { cancelled_ = true; if (talk) { auto t = talk; t->onCancel = nullptr; t->cancel(); } if (!session && stopStart) stopStart(); if (session) session->stop(); }
}

namespace launcher {
void join(const Json& want, Got g) { play::Options o; o.request = want["request"]; o.game = want["game"]; o.guest = want["guest"].b(); o.embed = o.fromPage = true; play::start(std::move(o), std::move(g)); }
void stopClient() { play::cancel(); }
void pickPlay(const string& id) { if (play::talk) play::talk->picked(id); }
bool gameRuns() { return play::running() != nullptr; }
string gameTitle() { return play::running() ? play::running()->name : ""; }
}
