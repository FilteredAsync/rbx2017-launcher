// The game on Linux: a Windows program, so Wine runs it, in a place of its own
// (<root>/wine), in a window of its own, as before 3.2.
#include "game/session.h"
#include "app/launcher.h"
#include "game/profile.h"
#include "plat/lin.h"
#include <errno.h>
#include <fcntl.h>
#include <mutex>
#include <signal.h>
#include <sys/stat.h>
#include <thread>
#include <unistd.h>

// --- Wine ------------------------------------------------------------------------------------------
namespace wine {
static const char* const HINT = "The game needs Wine on Linux, and it is not installed. On Debian or Ubuntu: sudo dpkg --add-architecture i386 && sudo apt update && sudo apt install wine wine32:i386 (elsewhere: Wine with 32-bit support). Then try again.";
string command() { string w = sys::environment("WINE"); return w.empty() ? "wine" : w; }
string prefix() { return app::inRoot("wine"); }
static string version() { static std::mutex lock; static string v; std::lock_guard<std::mutex> g(lock); if (!v.empty()) return v; sys::Start s; s.file = command(); s.args = {"--version"}; s.env = profile::environment(); string t; if (sys::runAndRead(s, t, 30000) == 0 && has(lower(t), "wine")) { v = trim(t); v = v.substr(0, v.find('\n')); } return v; } // asked again after a miss: no restart is needed once it is installed
static bool ready() { return files::exists(files::joinPath(prefix(), "system.reg")); }
static bool make(const std::function<void(const string&)>& log, string& problem) {
  static std::mutex lock; std::lock_guard<std::mutex> g(lock); if (ready()) return true; log("Setting up Wine for the game (first time only, about 15 seconds)..."); files::makeFolder(prefix()); string out; sys::Start s; s.file = command(); s.args = {"wineboot", "-i"}; s.env = profile::environment(); int code = sys::runAndRead(s, out, 300000); if (code) { problem = "could not set up Wine (wineboot exit code " + str(code) + ")"; return false; }
  s.file = "wineserver"; s.args = {"-w"}; sys::runAndRead(s, out, 60000); for (int i = 0; i < 30 && !ready(); i++) sleep(1); if (!ready()) { problem = "could not set up Wine (it did not finish its setup)"; return false; } return true; // its registry is written when its server stops
}
}
void windowsProgram(sys::Start& s) { s.args.insert(s.args.begin(), s.file); s.file = wine::command(); bool shaders = false; for (auto& e : s.env) if (e.first == "RADON_SHADERS_FILE" && !e.second.empty()) shaders = true; if (shaders) for (auto& e : s.env) if (e.first == "WINEDLLOVERRIDES" && !has(lower(e.second), "d3d11")) e.second += ";d3d11=n,b"; }
bool GameSession::ready(const std::function<void(const string&)>& log, string& problem) { string v = wine::version(); if (v.empty()) { problem = wine::HINT; return false; } if (!wine::make(log, problem)) return false; return true; }
string wineVersion() { return wine::version(); }
bool GameSession::canEmbed() { return false; }
void GameSession::warmUp() {}
string startProblem(u32, const string& text) { return has(text, "not installed") ? string(wine::HINT) : "could not start the client: " + text; }

// --- the game's window ------------------------------------------------------------------------------
namespace {
XAtomId atom(const char* n) { return XInternAtom(display(), n, 0); }
struct Quiet { int (*old)(XDisplay*, XErrorEvent*); Quiet() { old = XSetErrorHandler([](XDisplay*, XErrorEvent*) { return 0; }); } ~Quiet() { XSync(display(), 0); XSetErrorHandler(old); } }; // windows of others may go at any time
long number(XWindowId w, const char* name) { XAtomId t; int f = 0; unsigned long n = 0, left; unsigned char* d = nullptr; long v = 0; if (!XGetWindowProperty(display(), w, atom(name), 0, 1, 0, AnyPropertyType, &t, &f, &n, &left, &d) && d) { if (f == 32 && n) v = *(long*)d; XFree(d); } return v; }
// The window of that program's that one sees; the largest one.
XWindowId windowOf(u32 pid, const string& exe) {
  XWindowId best = 0; long size = 0; std::function<void(XWindowId, int)> look = [&](XWindowId w, int depth) {
    XWindowId root, parent, *kids = nullptr; unsigned n = 0; if (!XQueryTree(display(), w, &root, &parent, &kids, &n)) return; for (unsigned i = 0; i < n; i++) {
      XWindowAttributes a; if (!XGetWindowAttributes(display(), kids[i], &a)) continue; XClassHint c{}; bool ours = (u32)number(kids[i], "_NET_WM_PID") == pid; if (XGetClassHint(display(), kids[i], &c)) { if (!ours && c.res_name && sameNoCase(c.res_name, exe) && !number(kids[i], "_NET_WM_PID")) ours = true; if (c.res_name) XFree(c.res_name); if (c.res_class) XFree(c.res_class); } else ours = false;
      if (ours && a.map_state == IsViewable && a.width > 200 && a.height > 150 && (long)a.width * a.height > size) { size = (long)a.width * a.height; best = kids[i]; } if (!ours && depth < 2) look(kids[i], depth + 1);
    } if (kids) XFree(kids);
  }; Quiet q; look(DefaultRootWindow(display()), 0); return best;
}
void tellWindow(XWindowId w, const char* protocol) { XEvent e{}; e.xclient.type = ClientMessage; e.xclient.window = w; e.xclient.message_type = atom("WM_PROTOCOLS"); e.xclient.format = 32; e.xclient.data.l[0] = (long)atom(protocol); e.xclient.data.l[1] = CurrentTime; XSendEvent(display(), w, 0, 0, &e); }

// --- the protection -----------------------------------------------------------------------------------
// It looks at the two programs' code only: what other programs do in Wine is
// not for it to judge.
struct Watch { std::atomic<bool> over{false}; std::mutex lock; std::condition_variable bell; };
bool readAt(int fd, u64 at, void* to, size_t n) { size_t got = 0; while (got < n) { ssize_t k = pread(fd, (u8*)to + got, n - got, (off_t)(at + got)); if (k <= 0) return false; got += (size_t)k; } return true; }
// Our own code in memory against our file. -> how many bytes differ, and where; -1: can't tell
int ownChanged(string& where) {
  string me = sys::programFile(); static struct Part { u64 from = 0, size = 0, offset = 0; } part; static Bytes file; if (!part.size) { for (auto& l : split(files::readText("/proc/self/maps", 1 << 20), "\n")) { unsigned long a, b, off; char kind[8] = ""; if (sscanf(l.c_str(), "%lx-%lx %7s %lx", &a, &b, kind, &off) == 4 && kind[2] == 'x' && ends(l, me)) { part = {a, b - a, off}; break; } } if (!part.size) return -1; files::File f; if (!f.openRead("/proc/self/exe") || !f.seek((i64)part.offset)) { part.size = 0; return -1; } file.resize(part.size); file.resize(f.read(file.data(), file.size())); }
  int n = 0; const u8* now = (const u8*)part.from; for (size_t i = 0; i < file.size(); i += 4096) { size_t k = std::min<size_t>(4096, file.size() - i); if (!memcmp(now + i, &file[i], k)) continue; for (size_t j = i; j < i + k; j++) if (now[j] != file[j] && ++n <= 8) where += (where.empty() ? "" : " ") + fmt("%zX", j); } return n;
}
// The game's first section in memory against its file, moved to where it is.
struct GameCode {
  string exe; Bytes code; u32 at = 0, base = 0; bool tried = false;
  bool learn(u32 pid) {
    string name = lower(files::nameOf(exe)); base = 0; for (auto& l : split(files::readText("/proc/" + str((long long)pid) + "/maps", 8 << 20), "\n")) { unsigned long a, b, off; char kind[8]; if (sscanf(l.c_str(), "%lx-%lx %7s %lx", &a, &b, kind, &off) == 4 && off == 0 && ends(lower(l), "/" + name) && a < 0x100000000ull) { base = (u32)a; break; } } if (!base) return false;
    Bytes f; if (!files::read(exe, f) || f.size() < 0x400) return false; auto w16 = [&](size_t i) -> u32 { return i + 2 <= f.size() ? (u32)f[i] | (u32)f[i + 1] << 8 : 0; }; auto w32 = [&](size_t i) -> u32 { return w16(i) | w16(i + 2) << 16; }; size_t pe = w32(0x3c); if (w32(pe) != 0x4550 || w16(pe + 24) != 0x10b) return false; size_t table = pe + 24 + w16(pe + 20); u32 moved = base - w32(pe + 52), first = w32(table + 12), size = std::min(w32(table + 8), w32(table + 16)), raw = w32(table + 20); if ((size_t)raw + size > f.size() || !size) return false; code.assign(f.begin() + raw, f.begin() + raw + size); at = base + first;
    u32 reloc = w32(pe + 24 + 136); i64 left = w32(pe + 24 + 140); size_t from = 0; for (u32 i = 0; i < w16(pe + 6); i++) { u32 s = w32(table + i * 40 + 12); if (reloc >= s && reloc < s + w32(table + i * 40 + 16)) from = reloc - s + w32(table + i * 40 + 20); }
    while (moved && from && left > 8) { u32 page = w32(from), length = w32(from + 4); if (length < 8 || from + length > f.size()) break; for (u32 i = 8; i + 2 <= length; i += 2) { u32 e = w16(from + i); i64 w = (i64)page + (e & 0xfff) - first; if (e >> 12 != 3 || w < 0 || w + 4 > (i64)size) continue; u32 v; memcpy(&v, &code[(size_t)w], 4); v += moved; memcpy(&code[(size_t)w], &v, 4); } from += length; left -= length; } return true;
  }
  int changed(u32 pid, string& where) { // -1: can't tell (the system may not let us look)
    if (code.empty()) { if (tried) return -1; tried = true; if (!learn(pid)) return -1; } int fd = open(("/proc/" + str((long long)pid) + "/mem").c_str(), O_RDONLY | O_CLOEXEC); if (fd < 0) return -1; Bytes now(1 << 16); int n = 0; for (size_t i = 0; i < code.size(); i += now.size()) { size_t k = std::min(now.size(), code.size() - i); if (!readAt(fd, (u64)at + i, now.data(), k)) { close(fd); return -1; } if (!memcmp(now.data(), &code[i], k)) continue; for (size_t j = 0; j < k; j++) if (now[j] != code[i + j] && ++n <= 8) where += (where.empty() ? "" : " ") + fmt("%zX", at - base + i + j); } close(fd); return n;
  }
};
}

// Wine puts a program where its file says, always the same address. So it gets
// a copy that says another one each time, with everything that points into it
// moved along. The game does not take links for its folders, so the copy lies
// beside the real one.
static string movedCopy(const string& exe, string& where) {
  Bytes f; if (!files::read(exe, f) || f.size() < 0x400) return exe; auto w16 = [&](size_t i) -> u32 { return i + 2 <= f.size() ? (u32)f[i] | (u32)f[i + 1] << 8 : 0; }; auto w32 = [&](size_t i) -> u32 { return w16(i) | w16(i + 2) << 16; }; auto put = [&](size_t i, u32 v) { if (i + 4 <= f.size()) memcpy(&f[i], &v, 4); }; size_t pe = w32(0x3c); u32 reloc = w32(pe + 24 + 136); i64 left = w32(pe + 24 + 140); if (w32(pe) != 0x4550 || w16(pe + 24) != 0x10b || !reloc || w16(pe + 22) & 1) return exe;
  struct Part { u32 from, size, raw; }; vector<Part> parts; size_t table = pe + 24 + w16(pe + 20); for (u32 i = 0; i < w16(pe + 6); i++) parts.push_back({w32(table + i * 40 + 12), w32(table + i * 40 + 16), w32(table + i * 40 + 20)}); auto at = [&](u32 a) -> size_t { for (auto& p : parts) if (a >= p.from && a < p.from + p.size) return a - p.from + p.raw; return 0; };
  u32 pick = 0; randomBytes(&pick, 4); u32 base = 0x400000 + (1 + pick % 1023) * 0x10000, moved = base - w32(pe + 52); size_t from = at(reloc); if (!from) return exe; while (left > 8) { u32 page = w32(from), length = w32(from + 4); if (length < 8 || from + length > f.size()) return exe; for (u32 i = 8; i + 2 <= length; i += 2) { u32 e = w16(from + i); if (!(e >> 12)) continue; size_t to = at(page + (e & 0xfff)); if (e >> 12 != 3 || !to) return exe; put(to, w32(to) + moved); } from += length; left -= length; } put(pe + 52, base);
  string to = exe.substr(0, exe.size() - 4) + "Run.exe"; if (!files::write(to, f)) return exe; where = fmt("%08X", base); return to;
}

static std::map<GameSession*, std::shared_ptr<Watch>> watches; // on the window's thread
static void guardGame(GameSession* s, std::weak_ptr<GameSession> weak, std::shared_ptr<Watch> w, GameSession::Want want, u32 pid, string exe) {
  auto post = [want](Json b, double ms) { b.set("pass", want.pass); http::Ask a; a.method = "POST"; a.url = want.server + "/api/launcher/guard"; a.timeoutMs = ms; a.headers = {{"Content-Type", "application/json"}, {"X-Radon-Client", api::clientHeader()}}; a.body = asBytes(b.dump()); return http::run(a); };
  std::thread([=] { // the game fills in a few bytes of its own code when it starts: what it is then counts as its own
    double beat = ticksMs() + 20000, look = ticksMs() + 8000; GameCode game; game.exe = exe; string gameBefore, ownBefore, base; bool baseSet = false; bool ended = false, blind = false; long long revision = -1; auto finish = [&](const string& text) { ended = true; loop::post([weak, text] { if (auto s = weak.lock()) { s->endedFor = text; app::log("play", text); s->stop(1000); } }); };
    auto heard = [&](const http::Answer& r) { Json j = r.json(); if (r.status == 423) { finish(j["error"].s("Your account is locked.")); loop::post([] { launcher::currentAccount([](const Reply&) {}); }); return; } if (r.ok() && j["settings"].isNumber() && j["settings"].l() != revision) { revision = j["settings"].l(); long long now = revision; loop::post([weak, now] { auto s = weak.lock(); if (s && s->onSettings) s->onSettings(now); }); } };
    while (!w->over) {
      { std::unique_lock<std::mutex> g(w->lock); double left = std::max(1., std::min(beat, look) - ticksMs()); w->bell.wait_for(g, std::chrono::milliseconds((int)left), [&] { return w->over.load(); }); } if (w->over) break; if (ended) { beat = look = ticksMs() + 20000; continue; }
      if (ticksMs() >= look) {
        look = ticksMs() + 12000; string where; int n = ownChanged(where); string now = n > 1 ? str(n) + " " + where : ""; if (!now.empty() && now == ownBefore) { finish("The game closed because its protection was changed."); heard(post(Json::object({{"state", "tampered"}, {"finding", Json::object({{"kind", "tampered"}, {"detail", "the code of the launcher was changed (" + str(n) + " bytes at " + where + ")"}})}}), 10000)); continue; } ownBefore = now;
        where = ""; n = game.changed(pid, where); if (n < 0 && !blind) { blind = true; app::log("play", "Protection: this system does not let the launcher look at the game."); } now = n >= 0 ? str(n) + " " + where : ""; if (n >= 0 && (!baseSet || starts(base, "0 ")) && n <= 8) { base = now; baseSet = true; } if (n > 1 && now != base && now == gameBefore) { app::log("play", "Protection: the game's code was changed (" + now + ")."); finish("The game closed because a program was changing it. Close any cheats and play again."); heard(post(Json::object({{"state", "found"}, {"finding", Json::object({{"kind", "code"}, {"detail", "the game's code was changed (" + str(n) + " bytes at " + where + ")"}})}}), 10000)); continue; } gameBefore = now;
      }
      if (ticksMs() >= beat) { beat = ticksMs() + 20000; heard(post(Json::object({{"state", "on"}}), 10000)); }
    }
    if (!ended) post(Json::object({{"state", "end"}}), 5000);
  }).detach(); (void)s;
}

// --- its life --------------------------------------------------------------------------------------------
void GameSession::send(const Json&) {} void GameSession::keeperGone(int) {} void GameSession::watchKeeper() {} void GameSession::word(const Json&) {}
void GameSession::start(const Want& w) {
  want_ = w; going_ = true; startedAt = nowMs(); std::weak_ptr<GameSession> weak = shared_from_this(); sys::work([weak, w] { string where, file = movedCopy(w.exe, where); loop::post([weak, file, where] { if (auto me = weak.lock()) { me->base = where; me->run(file); } }); });
}
void GameSession::run(const string& file) {
  auto failed = [this](const string& text) { string why = startProblem(0, text); app::log("play", why); going_ = false; if (onStarted) { auto f = onStarted; onStarted = nullptr; f(why); } }; if (stopped) { over = true; failed("it was stopped"); return; }
  sys::Start s; s.file = file; s.args = want_.args; s.env = want_.env; s.folder = files::folderOf(file); s.dies = want_.guarded; windowsProgram(s); string problem; auto p = sys::start(s, problem); if (!p) { failed(problem); return; } startedAt = nowMs(); ran_ = file;
  game_ = p; pid = p->id; std::weak_ptr<GameSession> weak = shared_from_this(); p->onExit = [weak](int code) { if (auto me = weak.lock()) me->exited((u32)code); }; if (want_.guarded) { auto k = std::make_shared<Watch>(); watches[this] = k; guardGame(this, weak, k, want_, pid, file); }
  watch_ = loop::every(150, [this] { // until its window is there; then whether it still is, and who has the keyboard
    if (!display()) return; if (!shown) { XWindowId g = windowOf(pid, files::nameOf(ran_)); if (!g) return; handle_ = (void*)(uintptr_t)g; shown = true; loop::cancel(watch_); watch_ = 0; if (onShown) onShown(); } });
  if (onStarted) { auto f = onStarted; onStarted = nullptr; f(""); }
}
void GameSession::exited(u32 code) { if (over) return; auto hold = shared_from_this(); over = true; going_ = false; inside = front = false; if (watch_) loop::cancel(watch_); watch_ = 0; auto i = watches.find(this); if (i != watches.end()) { { std::lock_guard<std::mutex> g(i->second->lock); i->second->over = true; } i->second->bell.notify_all(); watches.erase(i); } handle_ = nullptr; if (onExit) { auto f = onExit; onExit = nullptr; f(code); } }
// Its window is asked to close, so that the game writes its settings; by force
// only when that does not work in time.
void GameSession::stop(double graceMs) {
  if (stopped || over) return; stopped = true; if (!game_) return; if (handle_ && display()) { Quiet q; tellWindow((XWindowId)(uintptr_t)handle_, "WM_DELETE_WINDOW"); } else { string exe = files::nameOf(ran_); sys::work([exe] { sys::Start s; s.file = "taskkill"; s.args = {"/IM", exe}; s.env = profile::environment(); windowsProgram(s); string out; sys::runAndRead(s, out, 6000); }); }
  std::weak_ptr<GameSession> weak = shared_from_this(); loop::after(graceMs, [weak] { auto me = weak.lock(); if (me && !me->over && me->game_) me->game_->end(); });
}
void GameSession::embed(void*, IRect) { if (onInside) onInside(); }
void GameSession::place(IRect) {}
void GameSession::focus() {}
void GameSession::wantF8(bool) {}
GameSession::~GameSession() { if (watch_) loop::cancel(watch_); if (game_) game_->forget(); auto i = watches.find(this); if (i != watches.end()) { i->second->over = true; i->second->bell.notify_all(); watches.erase(i); } }
