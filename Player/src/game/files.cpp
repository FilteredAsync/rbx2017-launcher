#include "game/files.h"
#include "base/pack.h"
#include "plat/sys.h"
#include <thread>

static const char* FILE_OF[] = {"game-files", "studio-files", "offline-files"}; // on the server
static const char* STATE_OF[] = {"client-files", "studio-files", "offline-files"}; // its name from before 3.1.0 stayed
static const char* FOLDER[] = {"Client", "Studio", "Offline"};
static const char* WHAT[] = {"the game files", "Studio", "the offline server"};
static const char* BUILD[] = {"tools/build-client-files.py", "tools/build-client-files.py studio", "tools/build-client-files.py offline"};
static const char* MISSING[] = {"the client is missing", "Studio is missing", "RCC is missing"};
constexpr int RETRIES = 4; // when the connection drops; each goes on where it was
static const string CANCELLED = "Cancelled.";

Files& gameFiles() { static Files f(Files::Client); return f; }
Files& studioFiles() { static Files f(Files::Studio); return f; }
Files& offlineFiles() { static Files f(Files::Offline); return f; }

static bool nap(double ms, const std::function<bool()>& stopped) { double until = ticksMs() + ms; while (ticksMs() < until) { if (stopped()) return false; std::this_thread::sleep_for(std::chrono::milliseconds(50)); } return !stopped(); }
static void say(const string& line) { app::log("play", line); }
static string mb(double n, bool one = false) { return one ? fmt("%.1f", n / 1048576) : str((long long)llround(n / 1e6)); }

const char* Files::name() const { return WHAT[kind_]; }
string Files::folder() const { return app::inRoot(FOLDER[kind_]); }
string Files::stateFile() const { return app::inRoot("config/" + string(STATE_OF[kind_]) + ".json"); }
Json Files::installed() const { Json j = files::readJson(stateFile()); return j.isObject() ? j : Json(); }
static bool thereFor(Files::Kind k) { return k == Files::Client ? app::canPlay() : k == Files::Studio ? app::canStudio() : files::exists(app::inRoot("Offline/Server/RCCService.exe")); }

// The client's own programs and their settings, whose sizes are written down:
// an antivirus that took one, or a disk that filled up, shows before the game starts.
static bool keyFile(const string& name) { return isOneOf(files::extensionOf(name), {".exe", ".dll", ".xml", ".txt"}); }
bool Files::whole() const {
  if (!thereFor(kind_)) return false; Json s = installed(); if (s["incomplete"]) return false; if (kind_ != Client) return true;
  for (auto& e : s["key"].entries()) if (files::sizeOf(files::joinPath(folder(), files::nameOf(e.first))) != e.second.l()) return false; return true;
}
bool Files::intact() const { return whole() && !(kind_ == Client && files::exists(app::inRoot("Client/RobloxPlayerBetaDirect.exe"))); }

void Files::tell(const char* phase, double received, double total, int attempt) { if (!onProgress) return; Json j = Json::object({{"phase", phase}}); if (received >= 0) j.set("received", received); if (total >= 0) j.set("total", total); if (attempt) j.set("attempt", attempt); onProgress(j); }
void Files::cancel() { std::lock_guard<std::mutex> g(lock_); if (stop_) *stop_ = true; }
void Files::finish(const Halt& stop) { while (busy_ && !(stop && *stop)) std::this_thread::sleep_for(std::chrono::milliseconds(100)); }

Json Files::manifest(const string& url, double timeoutMs, const Halt& stop, string& problem, int& status) {
  http::Ask a; a.url = url + "/download/" + FILE_OF[kind_] + ".json"; a.timeoutMs = timeoutMs; a.stop = stop; a.headers.push_back({"X-Radon-Client", api::clientHeader()}); http::Answer r = http::run(a); status = r.status;
  if (!r.status) { problem = "Could not reach " + url + ". Is the server running?"; return Json(); }
  if (r.status == 404) { problem = (kind_ == Studio ? "That server has no Studio to hand out yet" : kind_ == Offline ? "That server has no offline server files to hand out yet" : "That server has no game files to hand out yet") + string(" (its host runs ") + BUILD[kind_] + ")."; return Json(); }
  if (!r.ok()) { problem = "The server answered HTTP " + str(r.status) + "."; return Json(); }
  Json m = r.json(); if (!matches(m["sha256"].s(), "[0-9a-f]{64}") || !m["size"].isNumber()) { problem = string("The server sent a broken list for ") + WHAT[kind_] + "."; return Json(); } return m;
}
Files::Entry Files::entryOf(const Json& j) const {
  Entry e; e.file = j["file"].s(); e.sha256 = j["sha256"].s(); e.size = j["size"].n();
  e.ok = starts(e.file, FILE_OF[kind_]) && matches(e.file, "[a-z]+-files[a-z0-9-]*\\.tar\\.zst") && matches(e.sha256, "[0-9a-f]{64}") && e.size > 0; return e;
}
Files::Plan Files::planFor(const Json& m, const Json& current) const {
  Plan p; if (!current.isNull() && files::isFolder(folder())) { Entry d = entryOf(m["deltas"][current["version"].s()]); if (d.ok) { p.delta = true; p.entry = d; return p; } } p.entry = entryOf(m["package"]); return p;
}

// Into downloads/<file>.part, going on with what an earlier try left (the same
// SHA-256, the server's ETag unchanged). Size and SHA-256 are checked.
string Files::fetch(const string& url, const Entry& e, string& problem) {
  string file = app::inRoot("downloads/" + e.file + ".part"), meta = file + ".json", etag; double have = 0; Json info = files::readJson(meta);
  if (info["sha256"].s() == e.sha256 && info["etag"].isText()) { have = (double)std::max<i64>(0, files::sizeOf(file)); etag = info["etag"].s(); } if (have >= e.size) have = 0; if (have > 0) say("Continuing the download of " + e.file + " from " + str((long long)llround(have / 1048576)) + " MB.");
  for (int attempt = 0;; attempt++) {
    files::File out; bool retry = false, full = false; double received = have, shown = 0; int status = 0; problem = ""; http::Ask a; a.url = url + "/download/" + e.file; a.packed = false; a.timeoutMs = 60000; { std::lock_guard<std::mutex> g(lock_); a.stop = stop_; } a.headers.push_back({"X-Radon-Client", api::clientHeader()});
    if (have > 0 && !etag.empty()) { a.headers.push_back({"Range", "bytes=" + str((long long)have) + "-"}); a.headers.push_back({"If-Range", etag}); }
    a.onHead = [&](const http::Answer& r) {
      status = r.status; if (r.status != 200 && r.status != 206) return false; if (r.status != 206) have = received = 0; // the whole file after all
      etag = r.header("etag"); files::writeJson(meta, Json::object({{"sha256", e.sha256}, {"etag", etag.empty() ? Json() : Json(etag)}})); return out.openWrite(file, have > 0);
    };
    a.onData = [&](const u8* d, size_t n) { if (received + n > e.size) return false; if (!out.write(d, n)) { full = true; return false; } received += n; if (ticksMs() - shown > 200) { shown = ticksMs(); tell("download", received, e.size); } return true; };
    http::Answer r = http::run(a); out.close(); if (stopped()) { problem = CANCELLED; return ""; } if (status) have = (double)std::max<i64>(0, files::sizeOf(file));
    if (full) { i64 room = files::freeSpace(file); problem = room >= 0 && room < 4 << 20 ? "This drive is full. Free some space, then try again." : "Could not write the download: " + files::lastError(); return ""; }
    if (status == 416) { have = 0; etag = ""; retry = true; problem = "The server would not continue the download."; }
    else if (status && status != 200 && status != 206) { problem = "The download failed (HTTP " + str(status) + ")."; return ""; }
    else if (!status || have < e.size) { retry = true; problem = "The connection dropped during the download (" + (r.problem.empty() ? string("the answer ended early") : r.problem) + ")."; }
    if (!retry) break; if (attempt >= RETRIES) return ""; say(problem + " Trying again (" + str(attempt + 1) + " of " + str(RETRIES) + ")…"); tell("retry", have, e.size, attempt + 1); if (!nap(1500. * (attempt + 1), [this] { return stopped(); })) { problem = CANCELLED; return ""; }
  }
  tell("download", e.size, e.size); if ((double)files::sizeOf(file) != e.size || sha256File(file) != e.sha256) { files::removeFile(file); files::removeFile(meta); problem = "The download was damaged (its size or checksum did not match). Try again."; return ""; } return file;
}

// A name from a package that stays inside the folder it goes into; "" for others.
static string safeName(string name) {
  for (char& c : name) if (c == '\\') c = '/'; while (starts(name, "./")) name = name.substr(2); while (!name.empty() && name.back() == '/') name.pop_back(); if (name.empty() || name == "." || name[0] == '/' || has(name, ":")) return "";
  for (auto& part : split(name, "/")) if (part.empty() || part == "." || part == "..") return ""; return name;
}
bool Files::unpack(const string& file, const string& to, string& problem) {
  files::File in, out; if (!in.openRead(file)) { problem = string("Could not unpack ") + WHAT[kind_] + ": " + files::lastError(); return false; }
  pack::Untar tar; string bad; string lastFolder; tar.onFile = [&](const string& raw, i64) { string name = safeName(raw); if (name.empty()) { bad = "a name in it is wrong"; return false; } string path = files::joinPath(to, name), dir = files::folderOf(path); if (dir != lastFolder) { files::makeFolder(dir); lastFolder = dir; } out.close(); if (!out.openWrite(path)) { bad = files::lastError(); return false; } return true; };
  tar.onData = [&](const u8* d, size_t n) { if (!out.write(d, n)) { bad = files::lastError(); return false; } return true; }; tar.onEnd = [&] { out.close(); return true; };
  string why; bool ok = pack::unzstd([&](u8* b, size_t n) { return in.read(b, n); }, [&](const u8* d, size_t n) { return !stopped() && tar.feed(d, n); }, why); out.close();
  if (stopped()) { problem = CANCELLED; return false; } if (ok && tar.problem.empty() && bad.empty()) return true;
  i64 room = files::freeSpace(to); problem = room >= 0 && room < 8 << 20 ? "This drive is full. Free some space, then try again." : string("Could not unpack ") + WHAT[kind_] + ": " + (!bad.empty() ? bad : !tar.problem.empty() ? tar.problem : why); return false;
}
static void listAll(const string& base, const string& rel, vector<string>& out) { for (auto& e : files::list(files::joinPath(base, rel))) { string r = rel + "/" + e.name; if (e.folder) listAll(base, r, out); else out.push_back(r); } }
static bool copyAll(const string& from, const string& to) { files::makeFolder(to); for (auto& e : files::list(from)) { string a = files::joinPath(from, e.name), b = files::joinPath(to, e.name); if (!(e.folder ? copyAll(a, b) : files::copy(a, b))) return false; } return true; }

// After a "what changed" package was unpacked into base: the files the new
// version no longer has go, and every file is checked against its list.
bool Files::applyDelta(const string& base, const string& from, const string& to, string& problem) {
  string file = files::joinPath(base, ".delta.json"); Json info = files::readJson(file); files::removeFile(file); const Json& want = info["contents"]; if (info["from"].s() != from || info["to"].s() != to || !want.isObject()) { problem = "the update package is for another version"; return false; }
  string top = string(FOLDER[kind_]) + "/"; for (auto& r : info["removed"].items()) { string n = safeName(r.s()); if (starts(n, top)) files::removeFile(files::joinPath(base, n)); }
  std::unordered_map<string, string> sums; for (auto& e : want.entries()) sums[e.first] = e.second.s(); vector<string> there; listAll(base, FOLDER[kind_], there); size_t right = 0;
  for (auto& n : there) { if (stopped()) { problem = CANCELLED; return false; } auto i = sums.find(n); if (i == sums.end()) { files::removeFile(files::joinPath(base, n)); continue; } if (sha256File(files::joinPath(base, n)) != i->second) { problem = n + " does not match after the update"; return false; } right++; }
  if (right != sums.size()) { problem = "a file is missing after the update"; return false; } return true;
}

static bool renameRetry(const string& a, const string& b) { for (int i = 0;; i++) { if (files::move(a, b)) return true; if (i >= 6) return false; std::this_thread::sleep_for(std::chrono::milliseconds(500)); } } // antivirus programs hold new files for a moment
// Unpacks into downloads/<file>-new/ and swaps that folder in for the old one,
// which is deleted once the new one is there. If the old one can't be moved,
// the new files go over it.
bool Files::install(const std::function<bool(const string&, string&)>& fill, const std::function<bool(string&)>& over, string& problem) {
  string downloads = app::inRoot("downloads"), stage = files::joinPath(downloads, string(FILE_OF[kind_]) + "-new"), old = files::joinPath(downloads, string(FILE_OF[kind_]) + "-old-" + str((long long)nowMs())), target = folder();
  for (auto& e : files::list(downloads)) if (starts(e.name, string(FILE_OF[kind_]) + "-old-")) { string p = files::joinPath(downloads, e.name); sys::work([p] { files::removeTree(p); }); }
  files::removeTree(stage); files::makeFolder(stage); Defer tidy{[stage] { sys::work([stage] { files::removeTree(stage); }); }}; if (!fill(stage, problem)) return false; if (stopped()) { problem = CANCELLED; return false; } // the last moment: from here on the old files go
  string fresh = files::joinPath(stage, FOLDER[kind_]); if (!files::isFolder(fresh)) { problem = string("The download has no ") + FOLDER[kind_] + " folder; ask your host to rebuild it (" + BUILD[kind_] + ")."; return false; } bool moved = false;
  if (files::isFolder(target)) {
    if (renameRetry(target, old)) moved = true;
    else { // a game that is still open keeps its files locked, so this may stop half way: until it is done they count as damaged
      if (kind_ == Client) { Json s = installed(); if (s.isNull()) s = Json::object(); s.set("incomplete", true); files::writeJson(stateFile(), s); } string why; if (over(why)) return true;
      say("Could not lay the new files over the old ones: " + why); problem = why == CANCELLED ? why : string("Some of ") + WHAT[kind_] + " are in use. Close any Radon game that is still open, then try again."; return false;
    }
  }
  if (!renameRetry(fresh, target)) { string why = files::lastError(); if (moved) files::move(old, target); problem = string("Could not put ") + WHAT[kind_] + " in place: " + why; return false; }
  if (moved && kind_ == Offline) { string from = files::joinPath(old, "Server", "content", "places"), to = files::joinPath(target, "Server", "content", "places"); if (files::isFolder(from)) { files::removeTree(to); files::makeFolder(files::folderOf(to)); if (!files::move(from, to)) say("Could not keep the offline places: " + files::lastError()); } } // the places played before
  if (moved) sys::work([old] { files::removeTree(old); }); return true;
}

void Files::written(const string& version, const string& sha256, const string& url, const string& via) {
  Json s = Json::object({{"version", version}, {"sha256", sha256}, {"from", url}, {"via", via}, {"installedAt", isoTime(nowMs())}}); if (kind_ == Client) { Json key = Json::object(); for (auto& e : files::list(folder())) if (!e.folder && keyFile(e.name)) key.set(e.name, (double)e.size); s.set("key", key); } files::writeJson(stateFile(), s);
}
// From a package that is here already: the one in the installer.
Reply Files::place(const string& file, const Json& m) {
  bool no = false; if (!busy_.compare_exchange_strong(no, true)) return Reply::bad("The game files are already downloading."); { std::lock_guard<std::mutex> g(lock_); stop_ = makeHalt(); } string problem; files::makeFolder(app::inRoot("downloads")); tell("unpack"); bool ok = install([&](const string& to, string& p) { return unpack(file, to, p); }, [&](string& p) { return unpack(file, app::root(), p); }, problem);
  if (ok) { written(m["version"].s(), m["package"]["sha256"].s(), "installer", "package"); tell("done"); } { std::lock_guard<std::mutex> g(lock_); stop_ = nullptr; } busy_ = false; return ok ? Reply::good() : Reply::bad(problem);
}
Reply Files::download(const string& url) {
  bool no = false; if (!busy_.compare_exchange_strong(no, true)) return Reply::bad(string(kind_ == Studio ? "Studio is" : "The game files are") + " already downloading.");
  { std::lock_guard<std::mutex> g(lock_); stop_ = makeHalt(); } if (around) around(false); Reply r = run(url); if (around) around(true); { std::lock_guard<std::mutex> g(lock_); stop_ = nullptr; } busy_ = false; if (r.error == CANCELLED) r.cancelled = true; return r;
}
Reply Files::run(const string& url) {
  if (url.empty()) return Reply::bad("Enter the server address first, for example http://100.101.102.103"); tell("checking"); string problem; int status = 0; Halt stop; { std::lock_guard<std::mutex> g(lock_); stop = stop_; } Json m = manifest(url, 8000, stop, problem, status); if (*stop) return Reply::bad(CANCELLED); if (m.isNull()) return Reply::bad(problem);
  files::makeFolder(app::inRoot("downloads")); Json current = whole() ? installed() : Json(); Plan plan = planFor(m, current); string version = m["version"].s(), via = plan.delta ? "delta" : "package"; bool done = false; // only the changed files are no help when the installed ones are damaged
  auto forgetPart = [](const string& f) { files::removeFile(f); files::removeFile(f + ".json"); };
  if (plan.delta) {
    string from = current["version"].s(); say(string("Updating ") + WHAT[kind_] + " " + from + " -> " + version + ": " + mb(plan.entry.size, true) + " MB."); string file = fetch(url, plan.entry, problem);
    if (!file.empty()) { tell("unpack"); done = install([&](const string& to, string& p) { if (!copyAll(folder(), files::joinPath(to, FOLDER[kind_]))) { p = files::lastError(); return false; } return unpack(file, to, p) && applyDelta(to, from, version, p); }, [&](string& p) { return unpack(file, app::root(), p) && applyDelta(app::root(), from, version, p); }, problem); if (done) forgetPart(file); }
    if (!done) { if (problem == CANCELLED) return Reply::bad(problem); say("The small update did not work (" + problem + "); downloading all of " + WHAT[kind_] + " instead."); plan = planFor(m, Json()); via = "package"; }
  }
  if (!done) {
    if (!plan.entry.ok) return Reply::bad(string("The server sent a broken list for ") + WHAT[kind_] + "."); say(string("Downloading all of ") + WHAT[kind_] + " (version " + version + ", " + mb(plan.entry.size, true) + " MB)."); string file = fetch(url, plan.entry, problem); if (file.empty()) return Reply::bad(problem);
    tell("unpack"); if (!install([&](const string& to, string& p) { return unpack(file, to, p); }, [&](string& p) { return unpack(file, app::root(), p); }, problem)) return Reply::bad(problem); forgetPart(file);
  }
  if (!thereFor(kind_)) return Reply::bad(string(kind_ == Studio ? "Studio was" : "The game files were") + " unpacked but " + MISSING[kind_] + "; ask your host to rebuild " + (kind_ == Studio ? "it" : "them") + ".");
  written(version, plan.entry.sha256, url, via);
  tell("done"); return Reply::good(Json::object({{"version", version}, {"via", via}}));
}

Files::Found Files::check(const string& url, const Halt& stop, int tries, double timeoutMs) {
  Found f; Json s = installed(); f.installed = s["version"].s(); f.intact = intact(); if (url.empty()) { f.error = "No server address is set."; return f; } Json m;
  for (int i = 1;; i++) { int status = 0; m = manifest(url, timeoutMs, stop, f.error, status); if (!m.isNull()) break; if (stop && *stop) return f; if (status == 404 && f.intact) { f.state = "current"; f.error = ""; return f; } if (status == 404 || i >= tries) return f; nap(500, [&] { return stop && *stop; }); } // a server that hands out no files: what is installed is what there is
  f.error = ""; f.available = m["version"].s(); f.size = planFor(m, whole() ? s : Json()).entry.size; f.state = !f.intact ? "damaged" : f.installed != f.available ? "outdated" : "current"; return f;
}
Json Files::update(const string& url) {
  Json current = installed(); if (current.isNull() || url.empty()) return Json(); string problem; int status; Json m = manifest(url, 3000, nullptr, problem, status); if (m.isNull() || m["version"] == current["version"]) return Json();
  return Json::object({{"installed", current["version"]}, {"available", m["version"]}, {"size", planFor(m, current).entry.size}});
}
