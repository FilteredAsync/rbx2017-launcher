#include "app/updates.h"
#include "app/launcher.h"
#include "base/pack.h"
#include "game/play.h"
#include "game/storage.h"
#include "plat/sys.h"
#include "setup/setup.h"

namespace updates {
static const char* const RELEASES = "https://github.com/FilteredAsync/rbx2017-launcher/releases/latest/download/";
#ifdef _WIN32
static const char* const LIST = "latest.yml"; static const char* const FIXED = "This copy does not update itself (it was not installed with Setup.exe).";
#else
static const char* const LIST = "latest-linux.yml"; static const char* const FIXED = "This copy does not update itself (its file cannot be replaced).";
#endif
static Json now_ = Json::object({{"state", "off"}}); static string ready_; static bool taken = false; static std::atomic<bool> settled_{true};
static string pending() { return files::joinPath(folder(), "pending"); }
static string source() { string t = app::test ? sys::environment("RADON_TEST_UPDATES") : ""; return t.empty() ? RELEASES : t; }
bool can() { return app::test ? !sys::environment("RADON_TEST_UPDATES").empty() : setup::installed(); }
bool settled() { return settled_; }
static void tell(Json j) { string s = j["state"].s(); now_ = std::move(j); if (isOneOf(s, {"current", "ready", "error"})) settled_ = true; launcher::updateStatus(now_); }
static void later(Json j) { loop::post([j] { tell(j); }); }

struct Found { string version, file, sha512, problem; double size = 0; };
static Found read(const string& yml) { // the few lines electron-builder's file has
  Found f; string url, first; bool inFiles = false; for (auto& raw : split(replaced(yml, "\r", ""), "\n")) {
    string line = trim(raw); if (starts(line, "- ")) line = trim(line.substr(2)); size_t c = line.find(':'); if (c == string::npos) continue; string k = line.substr(0, c), v = trim(line.substr(c + 1)); if (v.size() > 1 && (v[0] == '\'' || v[0] == '"') && v.back() == v[0]) v = v.substr(1, v.size() - 2);
    if (k == "version") f.version = v; else if (k == "url") { if (inFiles) break; url = v; inFiles = true; } else if (k == "sha512" && f.sha512.empty()) f.sha512 = v; else if (k == "size" && !f.size) f.size = toNumber(v); else if (k == "path") first = v;
  } f.file = url.empty() ? first : url; Bytes sum; if (!matches(f.version, "\\d+\\.\\d+\\.\\d+[a-z0-9.-]*") || !matches(f.file, "[A-Za-z0-9._-]+") || !unbase64(f.sha512, sum) || sum.size() != 64 || f.size <= 0) f.problem = "The list of updates is broken."; return f;
}
static bool right(const string& file, const Found& f) { Bytes sum; unbase64(f.sha512, sum); return (double)files::sizeOf(file) == f.size && sha512File(file) == asText(sum); }
static void look() { // on a worker
  auto bad = [](const string& s) { later(Json::object({{"state", "error"}, {"message", cut(s, 200)}})); }; http::Ask a; a.url = source() + LIST; a.timeoutMs = 20000; a.headers.push_back({"Cache-Control", "no-cache"}); http::Answer r = http::run(a); if (!r.ok()) { bad(r.status ? "HTTP " + str(r.status) : r.problem); return; }
  Found f = read(asText(r.body)); if (!f.problem.empty()) { bad(f.problem); return; } if (storage::newer(f.version, app::version()) <= 0) { later(Json::object({{"state", "current"}, {"version", app::version()}})); return; }
  string file = files::joinPath(pending(), f.file), part = file + ".part", info = files::joinPath(pending(), "update-info.json"); auto got = [&] { files::writeJson(info, Json::object({{"fileName", f.file}, {"sha512", f.sha512}})); string v = f.version; loop::post([file, v] { ready_ = file; app::log("launcher", "Launcher " + v + " is ready to install."); tell(Json::object({{"state", "ready"}, {"version", v}})); }); };
  if (right(file, f)) { got(); return; } later(Json::object({{"state", "downloading"}, {"version", f.version}, {"percent", 0}})); files::makeFolder(pending()); for (auto& e : files::list(pending())) if (!e.folder && e.name != files::nameOf(part)) files::removeFile(files::joinPath(pending(), e.name));
  for (int attempt = 0; attempt < 4; attempt++) {
    i64 have = std::max<i64>(0, files::sizeOf(part)); if (have >= (i64)f.size) { files::removeFile(part); have = 0; } files::File out; int shown = -1; http::Ask d; d.url = source() + f.file; d.packed = false; d.timeoutMs = 60000; if (have) d.headers.push_back({"Range", "bytes=" + str((long long)have) + "-"});
    d.onHead = [&](const http::Answer& h) { if (h.status != 200 && h.status != 206) return false; if (h.status == 200) have = 0; return out.openWrite(part, have > 0); };
    d.onData = [&](const u8* p, size_t n) { if ((double)(have + (i64)n) > f.size || !out.write(p, n)) return false; have += n; int percent = (int)(have * 100 / f.size); if (percent != shown) { shown = percent; later(Json::object({{"state", "downloading"}, {"version", f.version}, {"percent", percent}})); settled_ = true; } return true; };
    r = http::run(d); out.close(); if ((double)files::sizeOf(part) == f.size) { if (right(part, f) && files::move(part, file)) { got(); return; } files::removeFile(part); } std::this_thread::sleep_for(std::chrono::milliseconds(1500 * (attempt + 1)));
  } bad("The download did not work" + (r.status ? "." : " (" + r.problem + ")."));
}
void check() { string s = now_["state"].s(); if (!can() || isOneOf(s, {"checking", "downloading", "ready"})) return; settled_ = false; tell(Json::object({{"state", "checking"}, {"version", app::version()}})); sys::work(look); }
void start() { if (!can()) return; tell(Json::object({{"state", "current"}, {"version", app::version()}})); loop::after(8000, check); loop::every(30 * 60 * 1000, [] { play::unlessPlaying("updates", check); }); }
bool install(bool again) { if (ready_.empty() || taken) return false; taken = setup::runUpdate(ready_, again); if (!taken) app::log("launcher", "The launcher update did not start: " + files::lastError()); return taken; }
void atEnd() { if (!ready_.empty() && !taken) install(false); }
}

namespace launcher {
Signal<const Json&> updateStatus;
Json updateNow() { return updates::now_; }
void checkForUpdates() { if (!updates::can()) { updateStatus(Json::object({{"state", "error"}, {"message", updates::FIXED}})); return; } updates::check(); }
}
