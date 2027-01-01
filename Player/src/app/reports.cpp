#include "app/reports.h"
#include "app/api.h"
#include "base/pack.h"
#include "game/profile.h"
#include "plat/sys.h"
#include <atomic>
#include <thread>

namespace reports {
constexpr i64 KEEP_MS = 2 * 3600 * 1000; constexpr size_t PIECE = 768 * 1024, PACKED_MOST = 512 * 1024; constexpr int WAITING_MOST = 5;
static string folder() { return files::joinPath(app::data(), "unsent-logs"); } static string marker() { return files::joinPath(folder(), "running"); }
static std::atomic<int> jobs{0}; static bool on() { return app::options()["sendLogs"].b(); }

// A log, or its beginning and end when it is long.
static string piece(const string& file, size_t most = PIECE) {
  files::File f; if (!f.openRead(file)) return ""; i64 size = f.size(); auto read = [&](i64 from, size_t n) { string s(n, '\0'); f.seek(from); size_t got = 0; while (got < n) { size_t k = f.read(&s[got], n - got); if (!k) break; got += k; } s.resize(got); return s; }; if (size <= (i64)most) return read(0, (size_t)size); size_t first = most / 8; return read(0, first) + "\n... " + str((long long)(size - most)) + " bytes left out ...\n" + read(size - (i64)most + (i64)first, most - first);
}
static string thisRun(const string& t) { size_t at = t.rfind(" launcher Launcher "); if (at == string::npos) return t; size_t line = t.rfind('\n', at); return line == string::npos ? t : t.substr(line + 1); } // since it last started
static string runOf(const string& name) { auto p = split(name, "_"); return p.size() == 3 && lower(p[0]) == "log" && matches(lower(p[1]), "[0-9a-f]{4,8}") && matches(lower(p[2]), "\\d+\\.txt") ? upper(p[1]) : ""; }
// The game's own logs written since then: one game writes log_<hex>_1.txt, _2.txt and so on, Studio beside it others.
static string gameLog(i64 startedAt) {
  for (auto& dir : profile::logFolders()) { auto all = files::list(dir); string run; i64 born = 0; for (auto& e : all) { string r = e.folder ? "" : runOf(e.name); if (!r.empty() && e.modified >= startedAt - 2000 && e.created >= startedAt - 2000 && (run.empty() || e.created < born)) { run = r; born = e.created; } } if (run.empty()) continue;
    vector<string> names; for (auto& e : all) if (!e.folder && runOf(e.name) == run) names.push_back(e.name); std::sort(names.begin(), names.end()); string out; for (auto& n : names) out += (out.empty() ? "--- " : "\n--- ") + n + "\n" + piece(files::joinPath(dir, n), PIECE / names.size()); return out; } return "";
}
static Bytes packed(Json about, i64 startedAt) {
  Json e = Json::object({{"version", app::version()}, {"system", sys::systemName()}, {"at", isoTime(nowMs())}}); e.merge(about); if (e["problem"].s().empty()) e.remove("problem"); else e.set("problem", cutText(scrubbed(e["problem"].s()), 500)); e.set("launcherLog", validText(scrubbed(thisRun(piece(app::logFile()))))); e.set("gameLog", startedAt ? validText(scrubbed(gameLog(startedAt))) : string()); auto zip = [&] { string s = e.dump(); return pack::deflate((const u8*)s.data(), s.size(), pack::Kind::Gzip); }; Bytes b = zip();
  for (size_t most = 262144; b.size() > PACKED_MOST && most > 1024; most /= 2) { for (auto key : {"launcherLog", "gameLog"}) { string t = e[key].s(); if (t.size() > most) e.set(key, "... shortened ...\n" + validText(t.substr(t.size() - most))); } b = zip(); } return b; // unusually hard to pack: half of it at a time
}
static vector<string> waiting() {
  vector<string> names, fresh; for (auto& e : files::list(folder())) if (matches(e.name, "\\d{13}\\.gz")) names.push_back(e.name); std::sort(names.begin(), names.end()); for (auto& n : names) if (nowMs() - toInt(n.substr(0, 13)) > KEEP_MS || !on()) files::removeFile(files::joinPath(folder(), n)); else fresh.push_back(n); while (fresh.size() > WAITING_MOST) { files::removeFile(files::joinPath(folder(), fresh[0])); fresh.erase(fresh.begin()); } return fresh;
}
static void flush() {
  for (auto& n : waiting()) { string file = files::joinPath(folder(), n); Bytes b; if (files::read(file, b)) { api::Call c; c.method = "POST"; c.route = "logs"; c.bytes = b; c.type = "application/gzip"; c.timeoutMs = 60000; c.as = api::As::Maybe; Reply r = api::now(c); if (!r.ok && (r.offline || r.status >= 500 || !r.status)) return; } files::removeFile(file); } // no connection or a busy server: later. Anything else (too many): never
}
// One thing after the other, on nobody's time.
static std::mutex lock; static vector<Fn> line; static bool working = false;
static void soon(Fn f) {
  jobs++; std::lock_guard<std::mutex> g(lock); line.push_back(std::move(f)); if (working) return; working = true;
  sys::work([] { for (;;) { Fn f; { std::lock_guard<std::mutex> g(lock); if (line.empty()) { working = false; return; } f = std::move(line.front()); line.erase(line.begin()); } f(); jobs--; } });
}
static void keep(const Json& about, i64 startedAt = 0) { if (!on()) return; soon([about, startedAt] { if (startedAt) std::this_thread::sleep_for(std::chrono::milliseconds(1500)); Bytes b = packed(about, startedAt); files::makeFolder(folder()); files::write(files::joinPath(folder(), str((long long)nowMs()) + ".gz"), b); flush(); }); } // the game's last lines come after it

void started() {
  i64 left = files::modifiedMs(marker()); bool crashed = left > 0 && left > nowMs() - (i64)sys::upMs(); files::makeFolder(folder()); files::write(marker(), string_view()); if (crashed) keep(Json::object({{"kind", "launcher"}, {"end", "crashed"}, {"problem", "The launcher did not close as it should."}})); else soon(flush); // left from before the PC started: it was shut down, nothing crashed
}
void game(const Game& g) { keep(Json::object({{"kind", "game"}, {"end", !g.problem.empty() ? "failed" : g.stopped || (g.hasCode && !g.code) ? "closed" : "crashed"}, {"problem", g.problem}, {"code", g.hasCode ? Json((double)g.code) : Json()}, {"seconds", (double)llround(g.seconds)}, {"game", g.placeId.empty() && g.name.empty() ? Json() : Json::object({{"placeId", g.placeId.empty() ? Json() : Json(g.placeId)}, {"name", cutText(g.name, 100)}})}}), g.startedAt); }
void failed(const string& kind, const string& text) { static std::mutex m; static string last; static double at = -1e12; { std::lock_guard<std::mutex> l(m); if (text == last && ticksMs() - at < 60000) return; last = text; at = ticksMs(); } keep(Json::object({{"kind", kind}, {"end", "failed"}, {"problem", text}})); } // the same failure over and over is one
void closing() { files::removeFile(marker()); }
bool sending() { return jobs > 0; }
}

namespace gamecache {
struct Kept { vector<string> files; double bytes; i64 used; };
static vector<Kept> all() {
  vector<Kept> out; string client = files::joinPath(profile::localData(), "Temp", "Roblox", "http"), assets = app::inRoot("cache/server-assets"); for (auto& e : files::list(client)) if (!e.folder && matches(lower(e.name), "[0-9a-f]{32}")) out.push_back({{files::joinPath(client, e.name)}, (double)e.size, std::max(e.modified, e.used)});
  for (auto& s : files::list(assets)) if (s.folder) { string dir = files::joinPath(assets, s.name); for (auto& e : files::list(dir)) if (!e.folder && matches(lower(e.name), "[0-9a-f]{40}\\.bin")) { string file = files::joinPath(dir, e.name), about = file.substr(0, file.size() - 4) + ".json"; out.push_back({{about, file}, (double)e.size, std::max(e.modified, files::modifiedMs(about))}); } } return out;
}
Sum usage() { Sum s; for (auto& e : all()) { s.bytes += e.bytes; s.files++; } return s; }
Sum trim(double most) {
  Sum gone; auto l = all(); double total = 0; for (auto& e : l) total += e.bytes; if (total <= most) return gone; std::sort(l.begin(), l.end(), [](const Kept& a, const Kept& b) { return a.used < b.used; }); for (auto& e : l) { if (total <= most * .9) break; bool ok = true; for (auto& f : e.files) ok = (!files::exists(f) || files::removeFile(f)) && ok; if (!ok) continue; total -= e.bytes; gone.bytes += e.bytes; gone.files++; } return gone; // in use: it stays
}
}
