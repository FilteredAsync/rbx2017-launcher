#include "game/storage.h"
#include "app/updates.h"
#include "app/launcher.h"
#include "app/reports.h"
#include "game/files.h"
#include "game/play.h"
#include "game/profile.h"
#include "game/studio.h"

namespace storage {
constexpr i64 DAY = 24 * 3600 * 1000;
static bool isLog(const string& n) { string l = lower(n); if (!starts(l, "log_")) return false; size_t h = 4; while (h < l.size() && matches(l.substr(h, 1), "[0-9a-f]")) h++; if (h < 8 || h > 12) return false; string rest = l.substr(h); return matches(rest, "_\\d+\\.txt") || (matches(rest, " 0, \\d{3}, \\d, \\d+\\.[a-z.]+") && !has(rest, "..") && rest.back() != '.'); }
static bool isLeftFolder(string n) { for (auto k : {"client-files", "studio-files", "offline-files"}) if (starts(n, k)) { n = n.substr(strlen(k)); if (n.size() > 5 && matches(n.substr(0, 5), "-\\d{4}")) n = n.substr(5); return n == "-new" || matches(n, "-old-\\d+"); } return false; }
static bool isLeftFile(const string& n) { return (starts(n, "client-files") || starts(n, "studio-files") || starts(n, "offline-files")) && (ends(n, ".part") || ends(n, ".part.json")); }
int newer(const string& a, const string& b) { auto p = split(replaced(a, "-", "."), "."), q = split(replaced(b, "-", "."), "."); for (size_t i = 0; i < std::max(p.size(), q.size()); i++) { i64 x = i < p.size() ? toInt(p[i]) : 0, y = i < q.size() ? toInt(q[i]) : 0; if (x != y) return x > y ? 1 : -1; } return 0; }

static Sum sizeOf(const string& at) { Sum s; if (!files::isFolder(at)) { i64 n = files::sizeOf(at); if (n >= 0) s = {(double)n, 1}; return s; } for (auto& e : files::list(at)) { if (e.folder) s.add(sizeOf(files::joinPath(at, e.name))); else { s.bytes += e.size; s.files++; } } return s; }
static Sum drop(const string& at) { Sum was = sizeOf(at); bool ok = files::isFolder(at) ? files::removeTree(at) : files::removeFile(at); if (ok) return was; Sum left = sizeOf(at); return {was.bytes - left.bytes, was.files - left.files, std::max(1, left.files)}; } // a file in use stays
struct Found { string file; i64 size, modified; };
static vector<Found> logs() { vector<Found> out; for (auto& dir : profile::logFolders()) for (auto& d : {dir, files::joinPath(dir, "archive")}) for (auto& e : files::list(d)) if (!e.folder && isLog(e.name)) out.push_back({files::joinPath(d, e.name), e.size, e.modified}); return out; }
static vector<string> leftovers(bool keepRecent = false) {
  vector<string> out; string dir = app::inRoot("downloads"); for (auto& e : files::list(dir)) { string full = files::joinPath(dir, e.name); if (e.folder ? isLeftFolder(e.name) : isLeftFile(e.name) && !(keepRecent && nowMs() - e.modified < DAY)) out.push_back(full); } // a day at start: they can go on
  if (files::exists(files::joinPath(dir, "tailscale"))) out.push_back(files::joinPath(dir, "tailscale")); return out;
}
static bool ours() { return !app::canHost() && files::exists(app::inRoot("Studio")) && files::exists(app::inRoot("config/studio-files.json")); }
static bool busy() { return gameFiles().busy() || studioFiles().busy(); }
static Json pair(const Sum& s) { return Json::object({{"bytes", s.bytes}, {"files", s.files}}); }
Json scan() {
  Sum l, left; for (auto& f : logs()) l.add({(double)f.size, 1}); for (auto& f : leftovers()) left.add(sizeOf(f)); string u = ::updates::folder();
  return Json::object({{"logs", pair(l)}, {"updates", u.empty() ? Json() : pair(sizeOf(u))}, {"leftovers", pair(left)}, {"studio", ours() ? pair(sizeOf(app::inRoot("Studio"))) : Json()}});
}
Sum clean(const string& kind, string& problem) {
  Sum all; if (kind == "logs") { for (auto& f : logs()) all.add(drop(f.file)); return all; }
  if (kind == "updates") { string u = ::updates::folder(); if (!u.empty()) for (auto& e : files::list(u)) all.add(drop(files::joinPath(u, e.name))); return all; }
  if (busy()) { problem = "A download is running. Try again when it is done."; return all; } if (kind == "leftovers") { for (auto& f : leftovers()) all.add(drop(f)); return all; }
  if (kind != "studio" || !ours()) { problem = "Studio was not downloaded by this launcher."; return all; }
  // In one move first: a Studio that is open stays whole instead of half gone.
  string from = app::inRoot("Studio"), aside = app::inRoot("downloads/studio-files-old-" + str((long long)nowMs())); files::makeFolder(app::inRoot("downloads")); all = sizeOf(from); if (!files::move(from, aside)) { problem = "Studio is in use. Close it and try again."; return Sum(); } files::removeFile(app::inRoot("config/studio-files.json")); all.skipped = drop(aside).skipped; return all;
}
static string pendingVersion() { string u = ::updates::folder(); if (u.empty()) return ""; string name = files::readJson(files::joinPath(u, "pending", "update-info.json"))["fileName"].s(); for (size_t i = 0; i < name.size(); i++) if (isdigit((u8)name[i])) { size_t e = i; while (e < name.size() && (isdigit((u8)name[e]) || name[e] == '.')) e++; string v = name.substr(i, e - i); while (!v.empty() && v.back() == '.') v.pop_back(); if (matches(v, "\\d+\\.\\d+\\.\\d+")) return v; i = e; } return ""; }
Sum atStart() {
  Sum all; for (auto& f : logs()) if (nowMs() - f.modified > 7 * DAY) all.add(drop(f.file)); string p = pendingVersion(); if (!p.empty() && newer(p, app::version()) <= 0) all.add(drop(files::joinPath(::updates::folder(), "pending"))); if (string u = ::updates::folder(); !u.empty()) for (auto n : {"installer.exe", "current.blockmap"}) if (string f = files::joinPath(u, n); files::exists(f)) all.add(drop(f)); /* what the updater before kept for its small updates */ if (!busy()) for (auto& f : leftovers(true)) all.add(drop(f)); return all;
}
void restoreKept() {
  string kept = app::inRoot("config/update-keep"); if (!files::exists(kept)) return; vector<string> back; for (auto name : {"profile", "Offline", "offline-data"}) { string from = files::joinPath(kept, name), to = app::inRoot(name); if (files::exists(from) && !files::exists(to) && files::move(from, to)) back.push_back(name); }
  bool left = false; for (auto name : {"profile", "Offline", "offline-data"}) left |= files::exists(files::joinPath(kept, name)) && !files::exists(app::inRoot(name)); if (!left) files::removeTree(kept); if (!back.empty()) app::log("launcher", "Put back after an interrupted update: " + join(back, ", ") + ".");
}
}

namespace launcher {
static string mb(double b) { return str((long long)llround(b / 1048576)) + " MB"; }
void storageSizes(Got g) { sys::work([g] { Json j = storage::scan(); loop::post([g, j] { g(Reply::good(j)); }); }); }
void cleanStorage(const string& kind, Got g) {
  string s = updateNow()["state"].s(); if (kind == "updates" && (s == "downloading" || s == "ready")) { loop::post([g] { g(Reply::bad("A launcher update is downloading or waiting to install. Restart to update first.")); }); return; }
  sys::work([kind, g] {
    if (kind == "studio" && studio::state() != studio::Is::Closed) { loop::post([g] { g(Reply::bad("Close Studio first.")); }); return; } string problem; auto r = storage::clean(kind, problem); loop::post([=] {
      if (!problem.empty()) { g(Reply::bad(problem)); return; } app::log("launcher", "Storage: removed " + str(r.files) + (r.files == 1 ? " file (" : " files (") + mb(r.bytes) + ") of " + kind + (r.skipped ? "; " + str(r.skipped) + " in use were kept" : "") + "."); if (kind == "studio") app::statusChanged(); g(Reply::good(Json::object({{"bytes", r.bytes}, {"files", r.files}, {"skipped", r.skipped}}))); });
  });
}
static bool cacheInUse() { return gameRuns() || play::starting() || studio::open(); }
void assetCache(Got g) { sys::work([g] { auto s = gamecache::usage(); loop::post([g, s] { g(Reply::good(Json::object({{"bytes", s.bytes}, {"files", s.files}}))); }); }); }
void clearAssetCache(Got g) { if (cacheInUse()) { loop::post([g] { g(Reply::bad("Close the game and Studio first.")); }); return; } sys::work([g] { gamecache::trim(-1); loop::post([g] { g(Reply::good()); }); }); }
}
