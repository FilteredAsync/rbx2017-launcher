#include "app/watch.h"
#include "app/music.h"
#include "app/program.h"
#include "game/play.h"
#include "game/studio.h"
#include "plat/sys.h"
#include <set>

namespace watch {
static bool started_ = false; static std::atomic<bool> leaving{false};
static Json now() { Json p = play::presence(); return p ? p : Json::object({{"state", studio::open() ? "studio" : "online"}}); }
static void beat(const Json& state, Fn then = nullptr) { if (!api::signedIn()) { if (then) loop::post(then); return; } api::go(api::post("presence", state, 5000), [then](const Reply&) { if (then) then(); }); } // signed out, or the server is older
void tell() { if (started_ && !leaving) beat(now()); }
void offline(Fn then) { beat(Json::object({{"state", "offline"}}), std::move(then)); }

static bool looking() { Window* w = launcher::mainWindow; return w && w->active() && !w->minimized() && !launcher::gameRuns(); }
static void notify(const char* kind, const string& title, const string& body, const string& view) {
  if (!launcher::known.wants(kind)) return; sys::notify(title, body, [view] { if (app::standalone() && !launcher::mainWindow) { program::page(view == "chat" ? "/chat" : view == "messages" ? "/my/messages" : "/users/friends"); return; } program::showWindow(); if (!launcher::gameRuns()) launcher::openView(view); });
}
struct Friends { string url; std::set<i64> in, out, all; }; static std::unique_ptr<Friends> friends_; struct Talks { string url; std::map<string, i64> last; i64 newest = 0; }; static std::unique_ptr<Talks> talks_; // as the last look had them; the first only remembers
static std::set<i64> ids(const Json& l) { std::set<i64> s; for (auto& p : l.items()) s.insert(p["userId"].l()); return s; }
static void friendNews() {
  string url = app::server(); launcher::friends([url](const Reply& r) {
    if (!r.ok) { friends_ = nullptr; return; } auto n = std::make_unique<Friends>(); n->url = url; n->in = ids(r.data["incoming"]); n->out = ids(r.data["outgoing"]); n->all = ids(r.data["friends"]); auto before = std::move(friends_); friends_ = std::move(n); if (!before || before->url != url || looking()) return;
    auto named = [](const Json& l, i64 id) { for (auto& p : l.items()) if (p["userId"].l() == id && p["name"]) return p["name"].s(); return string("Someone"); }; for (i64 id : friends_->in) if (!before->in.count(id)) notify("friends", "Friend request", named(r.data["incoming"], id) + " wants to be your friend.", "players"); for (i64 id : friends_->all) if (!before->all.count(id) && before->out.count(id)) notify("friends", "New friend", named(r.data["friends"], id) + " accepted your friend request.", "players");
  });
}
static void talkNews() {
  string url = app::server(); launcher::talk("GET", "chat", Json(), [url](const Reply& c) { if (!c.ok) { talks_ = nullptr; return; } launcher::talk("GET", "messages", Json(), [url, c](const Reply& m) {
    if (!m.ok) { talks_ = nullptr; return; } launcher::talkNews(c.data["counts"]); auto n = std::make_unique<Talks>(); n->url = url; for (auto& t : c.data["conversations"].items()) n->last[t["id"].text()] = t["last"]["seq"].l(); for (auto& l : m.data["messages"].items()) n->newest = std::max<i64>(n->newest, l["id"].l()); auto before = std::move(talks_); talks_ = std::move(n); if (!before || before->url != url || looking()) return;
    int said = 0; for (auto& t : c.data["conversations"].items()) { const Json& l = t["last"]; if (said == 3) break; if (!l || l["mine"].b() || t["unread"].n() <= 0 || l["seq"].l() <= before->last[t["id"].text()]) continue; said++; notify("messages", t["type"].s() == "group" ? l["name"].s() + " in " + t["title"].s() : l["name"].s(), cutText(l["text"].s(), 120), "chat"); }
    said = 0; for (auto& l : m.data["messages"].items()) if (said < 2 && l["id"].l() > before->newest && !l["read"].b() && !l["mine"].b()) { said++; notify("messages", "Message from " + l["from"]["name"].s(), l["subject"].s(), "messages"); }
  }); });
}
void forget() { friends_ = nullptr; talks_ = nullptr; launcher::known.at = -1e12; }
void start() {
  if (started_) return; started_ = true; tell(); launcher::known.look(); launcher::gameSettingsChanged(-1); loop::every(30000, [] { tell(); if (!api::signedIn()) return; launcher::known.look(); friendNews(); talkNews(); });
}
}

// --- a server that moved ------------------------------------------------------------------------------
// The old one answers /api/launcher/moved with the new address. We switch once
// that one answers, and stay signed in: accounts and sign-ins move with it.
namespace launcher {
Signal<const Json&> talkNews, serverMoved; Signal<const string&> openView;
void checkServerMoved(Got g) {
  static bool looking = false; static vector<Got> waiting; waiting.push_back(std::move(g)); if (looking) return; looking = true; string url = app::server();
  sys::work([url] {
    string to; if (!url.empty()) { api::Call c = api::get("moved", 6000, api::As::Nobody); c.url = url; Reply r = api::now(c); if (r.ok && r.data["movedTo"].isText()) to = app::normalUrl(r.data["movedTo"].s()); if (to == url) to = ""; if (!to.empty()) { api::Call n = api::get("/games", 8000, api::As::Nobody); n.url = to; if (!api::now(n).ok) to = ""; } } // not there yet: another time
    loop::post([url, to] {
      looking = false; bool moved = !to.empty() && app::server() == url; if (moved) { Json c = app::config(); c.set("centralUrl", to); c.set("movedFrom", url); app::saveConfig(c); api::carrySession(url, to); app::log("launcher", "The server moved to " + to + "."); music::sync(); serverMoved(Json::object({{"from", url}, {"to", to}})); app::statusChanged(); } auto all = std::move(waiting); waiting.clear(); for (auto& w : all) w(Reply::good(moved));
    });
  });
}
}
