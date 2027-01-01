// "Play a file": a place file on a game server on this PC. The server files
// (Offline/, with a Node of their own) come from the player's server the first
// time; offline.js, which runs there, does the rest.
#include "base/assets.h"
#include "game/files.h"
#include "game/play.h"
#include "game/session.h"
#include "plat/sys.h"

namespace offline {
static std::shared_ptr<sys::Process> server; static string text; static std::function<void(const Json&)> heard; // on the window's thread
static void log(const string& s) { app::log("play", s); }
static void send(const Json& j) { if (server) server->write(j.dump() + "\n"); }
void stop() { if (server) send(Json::object({{"stop", true}})); }
static string node() {
#ifdef _WIN32
  return app::inRoot("Offline/node/node.exe");
#else
  for (auto& dir : split(sys::environment("PATH"), ":")) if (!dir.empty() && files::exists(files::joinPath(dir, "node"))) return files::joinPath(dir, "node"); return "";
#endif
}
static bool begin(string& problem) {
  if (server && server->running()) return true; string n = node(), script = app::inRoot("offline-data/offline.js");
  if (n.empty() || !files::exists(n) || !files::exists(app::inRoot("Offline/Webserver/node/dedicated.js"))) { problem = n.empty() ? "Games from a file need Node.js on this PC. Install it with your system's package manager (nodejs), then try again." : "The offline server files on your server are from an older version. Ask your host to build them again."; return false; }
  files::makeFolder(app::inRoot("offline-data")); files::write(script, asset("offline.js")); sys::Start s; s.file = n; s.args = {script, app::root()}; s.folder = app::root(); s.output = true; s.dies = true; s.env = {{"NODE_OPTIONS", ""}}; text = ""; server = sys::start(s, problem); if (!server) return false;
  server->onOutput = [](const string& some) { text += some; for (size_t at; (at = text.find('\n')) != string::npos;) { Json j = Json::parse(text.substr(0, at)); text = text.substr(at + 1); if (j["log"]) log(j["log"].s()); else if (j["status"]) launcher::playProgress(Json::object({{"text", j["status"]}})); else if (j.isObject() && heard) { auto f = heard; heard = nullptr; f(j); } } };
  server->onExit = [](int code) { server = nullptr; if (heard) { auto f = heard; heard = nullptr; f(Json::object({{"error", "The offline game server stopped (exit code " + str(code) + ")."}})); } }; return true;
}
static void failed(const string& why, bool lan, const Got& g) { log("Offline play failed: " + why); if (!lan) stop(); g(Reply::bad(why)); } // without a game it would only hold port 80
static void play(const string& file, const Got& g) {
  string problem; bool lan = app::config()["offlineOthersCanJoin"].b(); if (!begin(problem)) { failed(problem, lan, g); return; }
  heard = [=](const Json& j) {
    if (j["error"]) { failed(j["error"].s(), lan, g); return; } string name = files::nameOf(file), place = j["ready"]["placeId"].text(); size_t dot = name.rfind('.'); if (dot != string::npos) name = name.substr(0, dot); log("Playing " + files::nameOf(file) + " offline (place " + place + " on this PC" + (lan ? ", others on this network can join" : "") + ").");
    play::Options o; o.request = Json::object({{"placeId", place}}); o.game = Json::object({{"placeId", place}, {"name", name}}); o.guest = true; o.local = std::make_shared<play::Local>(play::Local{"http://127.0.0.1", j["ready"]["exe"].s(), [lan] { if (!lan) stop(); }}); play::start(std::move(o), g);
  }; send(Json::object({{"file", file}, {"assetServer", app::server()}, {"lan", lan}}));
}
}

namespace launcher {
void playOffline(Got g) {
  auto no = [g](const string& s) { loop::post([g, s] { g(Reply::bad(s)); }); }; if (gameRuns() || play::starting() || offline::heard) { no("The game is already running. Leave it first."); return; }
  auto picked = sys::pickFiles(mainWindow, "Play a place file", {{"Roblox places", {"rbxl", "rbxlx"}}}); if (picked.empty()) { loop::post([g] { g(Reply::good(Json())); }); return; } string file = picked[0], url = app::server(); bool runs = offline::server != nullptr;
  offlineFiles().onProgress = [](const Json& i) { Json j = i; j.set("label", "the offline server"); loop::post([j] { studioProgress(j); }); };
  sys::work([=] {
    string problem; if (!runs) { Files& f = offlineFiles(); bool here = files::exists(app::inRoot("Offline/Server/RCCService.exe")); Json update = here ? f.update(url) : Json(); if (!here) offline::log("Downloading the offline server files from your server..."); else if (update) offline::log("Updating the offline server files (" + update["installed"].s() + " -> " + update["available"].s() + ")..."); if (!here || update) { Reply r = f.download(url); if (!r.ok && !here) { loop::post([=] { offline::failed(r.error, false, g); }); return; } } }
    if (!localPorts(offline::log, problem) || !GameSession::ready(offline::log, problem)) { loop::post([=] { offline::failed(problem, false, g); }); return; } loop::post([=] { offline::play(file, g); });
  });
}
}
