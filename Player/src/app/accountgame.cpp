// The game settings that are also on the account (and so on the website): the
// graphics, the frame rate, the size of the downloads, the logs. A value the
// account doesn't have is this PC's own. Every change has a number; the server
// says the newest with a game's start and its beats.
#include "app/launcher.h"
#include "app/music.h"
#include "game/files.h"
#include "game/shaders.h"
#include "plat/sys.h"

namespace launcher {
static string key(const char* what) { return string(what) + ":" + str((long long)api::session().userId); }
static void take(const Json& d) { // the account's, on this PC
  if (!d["game"].isObject()) return; store::set(key("gameRevision"), d["revision"].text()); Json options = Json::object(), graphics = Json::object(), have = app::options(); for (auto k : {"cacheGB", "sendLogs"}) if (!d["game"][k].isNull() && d["game"][k] != have[k]) options.set(k, d["game"][k]);
  for (auto k : {"level", "strength", "rate", "scale", "dlss"}) if (!d["game"][k].isNull()) graphics.set(k, d["game"][k]); string problem; if (options.size()) { app::setOptions(options, problem); app::statusChanged(); } if (!graphics.size()) return; string url = app::server();
  sys::work([graphics, url] { Json now = shaders::info(), change = Json::object(); for (auto& e : graphics.entries()) { const Json& is = now[e.first]; if (e.first == "dlss" ? now["dlss"] && now["dlss"]["model"] != e.second : !is.isNull() && is != e.second) change.set(e.first, e.second); } string problem; if (change.size()) { shaders::set(change, url, problem); if (!problem.empty()) app::log("launcher", "Game settings from the account: " + problem); loop::post([] { shaders::picked(); }); } });
}
static void sendWaiting(Fn then) { // what the server couldn't be told
  string k = key("gameWaiting"); Json waiting = Json::parse(store::get(k)); if (!waiting.isObject() || !waiting.size()) { then(); return; }
  accountGame(waiting, [k, waiting, then](const Reply& r) { if (r.ok || (r.status >= 400 && r.status < 500 && r.status != 429)) { if (Json::parse(store::get(k)) == waiting) store::remove(k); if (r.ok && r.data["revision"]) store::set(key("gameRevision"), r.data["revision"].text()); then(); } });
}
void gameSettingsChanged(long long revision) {
  if (!api::signedIn() || (revision >= 0 && str(revision) == store::get(key("gameRevision")))) return; static double asked = -1e12; if (revision >= 0 && ticksMs() - asked < 5000) return; asked = ticksMs();
  sendWaiting([] { string was = store::get(key("gameRevision")); accountGame(Json(), [was](const Reply& r) { if (r.ok && r.data["revision"].text() != was) take(r.data); }); });
}
void gameSettingPicked(const Json& change) { if (!api::signedIn()) return; string k = key("gameWaiting"); Json waiting = Json::parse(store::get(k)); if (!waiting.isObject()) waiting = Json::object(); waiting.merge(change); store::set(k, waiting.dump()); sendWaiting([] {}); }

Json state() {
  Json c = app::config(), files = gameFiles().installed(); bool play = app::canPlay(), host = app::canHost(); i64 music = music::stamp();
  return Json::object({{"root", app::root()}, {"version", app::version()}, {"play", Json::object({{"active", gameRuns()}})}, {"clientConfig", c}, {"options", app::options()}, {"canPlay", play}, {"canHost", host}, {"canStudio", app::canStudio()}, {"fixedServer", !app::fixedServer().empty()}, {"needsFiles", !play && !host}, {"gettingFiles", gameFiles().busy()},
    {"installMode", host || app::fixedServer().empty() ? Json() : Json(app::standalone() ? "standalone" : "launcher")}, {"hasMusic", music >= 0}, {"musicStamp", music >= 0 ? Json((double)music) : Json()}, {"menuMusic", music::own()}, {"update", updateNow()}, {"filesVersion", files["version"]}});
}
}
