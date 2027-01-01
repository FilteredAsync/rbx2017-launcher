#include "app/music.h"
#include "base/audio.h"
#include "plat/sys.h"
#include <atomic>
#include <condition_variable>
#include <thread>

namespace music {
constexpr i64 MOST = 50 << 20; constexpr int FILES_MOST = 50;
static string folder() { return files::joinPath(app::data(), "music"); }
static string serverFile() { return app::inRoot("config/menu-music.mp3"); }
static bool idOk(const string& s) { return s.size() > 17 && matches(s.substr(0, 17), "[0-9a-f]{16}.") && s[16] == '.' && isOneOf(s.substr(17), {"mp3", "ogg", "wav", "m4a"}); }
Json own() {
  Json j = files::readJson(files::joinPath(folder(), "music.json")), list = Json::list(); for (auto& f : j["files"].items()) if (idOk(f["id"].s()) && files::exists(files::joinPath(folder(), f["id"].s()))) list.push(Json::object({{"id", f["id"]}, {"name", cutText(f["name"] ? f["name"].s() : f["id"].s(), 120)}, {"size", f["size"].n()}}));
  return Json::object({{"source", j["source"].s() == "own" && list.size() ? "own" : "server"}, {"files", list}});
}
static Json save(const Json& j) { files::makeFolder(folder()); files::writeJson(files::joinPath(folder(), "music.json"), Json::object({{"source", j["source"]}, {"files", j["files"]}})); return own(); }
Json add(const vector<string>& picked) {
  Json j = own(), skipped = Json::list(); int added = 0;
  for (auto& from : picked) {
    string name = files::nameOf(from), end = files::extensionOf(from), why; i64 size = files::sizeOf(from); why = !isOneOf(end, {".mp3", ".ogg", ".wav", ".m4a"}) ? "type" : size <= 0 ? "empty" : size > MOST ? "big" : (int)j["files"].size() >= FILES_MOST ? "full" : "";
    if (why.empty()) { string id = randomHex(8) + end; files::makeFolder(folder()); if (files::copy(from, files::joinPath(folder(), id))) { j.at("files").push(Json::object({{"id", id}, {"name", name}, {"size", (double)size}})); added++; continue; } why = files::lastError(); } skipped.push(Json::object({{"name", name}, {"reason", why}}));
  }
  if (added) j.set("source", "own"); app::log("launcher", "Menu music: " + str(added) + " file(s) added" + (skipped.size() ? ", " + str((int)skipped.size()) + " skipped" : "") + "."); return Json::object({{"music", save(j)}, {"added", added}, {"skipped", skipped}});
}
Json use(const string& source) { Json j = own(); j.set("source", source == "own" && j["files"].size() ? "own" : "server"); return save(j); }
string fileOf(const string& id) { return id.empty() ? serverFile() : files::joinPath(folder(), id); }
i64 stamp() { return files::exists(serverFile()) ? files::modifiedMs(serverFile()) : -1; }

static std::atomic<bool> syncing{false};
void sync() {
  string url = app::server(); if (url.empty() || syncing.exchange(true)) return;
  sys::work([url] {
    Defer end{[] { syncing = false; }}; string file = serverFile(), info = app::inRoot("config/menu-music.json"); bool have = files::exists(file); Json known = files::readJson(info); if (have && known.isNull()) return; // the player's own
    http::Ask a; a.url = url + "/download/menu-music.mp3"; a.timeoutMs = 120000; a.packed = false; if (have && known["etag"] && known["server"].s() == url) a.headers.push_back({"If-None-Match", known["etag"].s()}); Bytes b; a.onData = [&](const u8* d, size_t n) { b.insert(b.end(), d, d + n); return (i64)b.size() <= MOST; };
    http::Answer r = http::run(a); if (!r.ok() || b.size() < 1024 || (i64)b.size() > MOST || !files::write(file, b)) return; string tag = r.header("etag"); files::writeJson(info, Json::object({{"server", url}, {"etag", tag.empty() ? Json() : Json(tag)}})); loop::post([] { app::statusChanged(); });
  });
}

// --- what plays -----------------------------------------------------------------------------------------

struct Player { std::mutex lock; std::condition_variable bell; string file, open; bool on = false, again = false, fresh = false; std::atomic<float> volume{1}; Fn ended; int turn = 0; };
static Player& player() { static Player& p = *new Player; return p; } // stays as long as its thread
// A test makes no noise: it notes what would have been heard.
static void heard(const string& file, double seconds, vector<int16_t>& b, size_t n) { static double all = 0; int most = 0; for (size_t i = 0; i < n; i++) { most = std::max(most, abs((int)b[i])); b[i] = 0; } static double noted = -1; all += seconds; if (all - noted < 1) return; noted = all; files::writeJson(app::data() + "/sound.json", Json::object({{"file", files::nameOf(file)}, {"seconds", all}, {"loudest", (double)most}})); }
static void run() {
  const bool silent = app::test;
  Player& p = player(); std::unique_ptr<audio::Source> source; std::unique_ptr<audio::Out> out; vector<int16_t> b; string bad; float at = 0;
  for (;;) {
    string file; bool again; int turn;
    { std::unique_lock<std::mutex> g(p.lock); if (!p.on) { out = nullptr; at = 0; p.bell.wait(g, [&] { return p.on; }); } file = p.file; again = p.again; turn = p.turn; if (p.fresh) { p.fresh = false; source = nullptr; out = nullptr; bad = ""; } if (!source && bad == file) { p.on = false; continue; } }
    if (!source) { source = audio::open(file); if (!source) { bad = file; app::log("launcher", "This PC can't play " + files::nameOf(file) + "."); std::lock_guard<std::mutex> g(p.lock); Fn f = p.ended; if (!again && f) loop::post([turn, f] { if (player().turn == turn) f(); }); continue; } }
    if (!out) { out = audio::speakers(source->rate, source->channels); if (!out) { std::unique_lock<std::mutex> g(p.lock); p.bell.wait_for(g, std::chrono::seconds(10), [&] { return !p.on; }); continue; } } // no sound card, or somebody else has it
    b.resize(source->rate / 10 * source->channels); size_t n = source->read(b.data(), source->rate / 10);
    if (!n) { if (again && source->rewind()) continue; source = nullptr; std::lock_guard<std::mutex> g(p.lock); p.on = false; p.file = ""; Fn f = p.ended; if (f) loop::post([turn, f] { if (player().turn == turn) f(); }); continue; }
    float to = p.volume, step = (to - at) / (float)n; for (size_t i = 0; i < n; i++) { at += step; for (int c = 0; c < source->channels; c++) { auto& v = b[i * source->channels + c]; v = (int16_t)(v * at); } } at = to; if (silent) heard(file, n / (double)source->rate, b, n * source->channels); if (!out->write(b.data(), n)) out = nullptr;
  }
}
void play(const string& file, bool again, Fn ended) {
  Player& p = player(); static bool started = false; std::lock_guard<std::mutex> g(p.lock); p.again = again; if (p.on && p.file == file) return; i64 when = files::modifiedMs(file); string open = file + str((long long)when); if (p.open != open) { p.fresh = true; p.open = open; } p.file = file; p.ended = std::move(ended); p.on = true; p.turn++; if (!started) { started = true; std::thread([] { run(); }).detach(); } p.bell.notify_all();
}
void pause() { Player& p = player(); std::lock_guard<std::mutex> g(p.lock); p.on = false; p.bell.notify_all(); }
void volume(float v) { player().volume = v; }
Json remove(const string& id) {
  Json j = own(), left = Json::list(); for (auto& f : j["files"].items()) if (f["id"].s() != id) left.push(f); j.set("files", left); if (!left.size()) j.set("source", "server"); if (idOk(id)) { Player& p = player(); { std::lock_guard<std::mutex> g(p.lock); if (p.file == fileOf(id)) { p.on = false; p.fresh = true; p.open = ""; p.file = ""; } p.bell.notify_all(); } string file = fileOf(id); if (!files::removeFile(file)) loop::after(1500, [file] { files::removeFile(file); }); } return save(j);
}
}
