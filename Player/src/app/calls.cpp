// The plain questions to the server, one line each.
#include "app/launcher.h"
#include "base/assets.h"
#include "plat/sys.h"
#include <set>

namespace launcher {
using namespace api;
static void no(const Got& done, const char* why) { string w = why; loop::post([done, w] { done(Reply::bad(w)); }); }
static bool isId(const string& s, size_t most = 15) { return !s.empty() && s.size() <= most && allDigits(s); }
static string query(const Json& wanted, const vector<string>& keys) {
  string q; for (auto& k : keys) { const Json& v = wanted[k]; if (v.isNull() || (v.isText() && v.s().empty()) || (v.isBool() && !v.b())) continue; q += (q.empty() ? "" : "&") + k + "=" + urlPart(cutText(v.isBool() ? "true" : v.text(), 50)); } return q;
}

void changePassword(const string& current, const string& password, Got g) { go(post("account/password", Json::object({{"current", current}, {"password", password}})), g); }

// Servers from before servers on demand only list running games: each becomes
// a game with that one server.
void games(Got g) {
  go(get("games", 10000, As::Maybe), [g](const Reply& r) {
    if (r.ok && r.data["games"].isList()) { Reply x = r; x.data = r.data["games"]; g(x); return; }
    if (r.offline) { g(r); return; }
    go(get("/games", 10000, As::Nobody), [g](const Reply& r) {
      if (!r.ok) { g(r); return; }
      Json list = Json::list();
      for (auto& one : r.data["games"].items()) {
        string key = one["placeId"].text(); Json* entry = nullptr; for (auto& e : list.items()) if (e["placeId"].s() == key) entry = &e;
        if (!entry) { list.push(Json::object({{"placeId", key}, {"name", one["name"]}, {"description", one["description"].s()}, {"creator", one["creator"].s()}, {"thumbnail", one["thumbnail"]}, {"maxPlayers", Json()}, {"canStart", false}, {"starting", false}, {"playing", 0}, {"servers", Json::list()}, {"legacy", true}})); entry = &list.items().back(); }
        int playing = one["playing"].i(); entry->set("playing", (*entry)["playing"].i() + playing);
        entry->at("servers").push(Json::object({{"id", one["id"]}, {"players", Json::list()}, {"playing", playing}, {"maxPlayers", Json()}, {"upSeconds", one["upSeconds"]}, {"address", one["address"]}}));
      }
      g(Reply::good(list));
    });
  });
}
void gamePage(const string& id, Got g) { go(get("game/" + urlPart(id), 12000, As::Maybe), g); }
void buyGame(const string& id, double price, Got g) { go(post("game/" + urlPart(id) + "/buy", Json::object({{"price", price}}), 15000), g); }
void vote(const string& id, int v, Got g) { go(post("game/" + urlPart(id) + "/vote", Json::object({{"vote", v}})), g); }
void favorite(const string& id, bool on, Got g) { go(post("game/" + urlPart(id) + "/favorite", Json::object({{"on", on}})), g); }
void homeGames(Got g) { go(get("my-games"), g); }
void myGames(Got g) { go(get("creator/games", 12000), g); }
void showGames(const vector<string>& ids, Got g) { Json list = Json::list(); for (auto& i : ids) if (isId(i)) list.push(i); go(post("profile/games", Json::object({{"placeIds", list}})), g); }
void warmGame(const string& id) { go(post("warm", Json::object({{"placeId", id}}), 8000, As::Maybe), nullptr); }

// Votes for the bars on game cards -> { placeId: { up, down } }. They come from
// each game's page, a few at a time, and are kept for five minutes.
struct Votes { double at; int up, down; };
static std::map<string, Votes> votes_;
void gameVotes(const vector<string>& ids, Got g) {
  struct Work { vector<string> wanted, queue; int running = 0; Got done; };
  auto w = std::make_shared<Work>(); w->done = g; string server = app::server(); std::set<string> seen;
  for (auto& i : ids) if (isId(i) && seen.insert(i).second && w->wanted.size() < 200) { w->wanted.push_back(i); auto k = votes_.find(server + i); if (k == votes_.end() || ticksMs() - k->second.at > 300000) w->queue.push_back(i); }
  auto finish = [w, server] { Json out = Json::object(); for (auto& i : w->wanted) { auto k = votes_.find(server + i); if (k != votes_.end()) out.set(i, Json::object({{"up", k->second.up}, {"down", k->second.down}})); } w->done(Reply::good(out)); };
  if (w->queue.empty()) { loop::post(finish); return; }
  auto step = std::make_shared<Fn>();
  *step = [w, server, finish, step] {
    while (!w->queue.empty() && w->running < 4) {
      string id = w->queue.front(); w->queue.erase(w->queue.begin()); w->running++;
      gamePage(id, [w, server, id, finish, step](const Reply& r) {
        w->running--; if (r.ok && r.data["votes"].isObject()) votes_[server + id] = {ticksMs(), r.data["votes"]["up"].i(), r.data["votes"]["down"].i()};
        if (w->queue.empty() && !w->running) { finish(); *step = nullptr; } else if (*step) (*step)();
      });
    }
  };
  (*step)();
}

void privateServers(const string& id, Got g) { go(get(id.empty() ? "private-servers" : "private-servers?placeId=" + urlPart(id)), g); }
void createPrivateServer(const string& id, const string& name, Got g) { go(post("private-servers", Json::object({{"placeId", id}, {"name", cutText(name, 40)}})), g); }
void redeemPrivateCode(const string& code, Got g) { go(post("private-servers/redeem", Json::object({{"code", cutText(code, 20)}})), g); }
void privateServerAction(const string& id, const string& verb, const Json& body, Got g) { go(post("private-servers/" + urlPart(id) + "/" + verb, body.isNull() ? Json::object() : body), g); }

void robux(Got g) { go(get("robux", 8000), g); }
void economy(const string& method, const string& route, const Json& body, Got g) { go(method == "POST" ? post(route, body.isNull() ? Json::object() : body, 15000) : get(route, 10000, As::Maybe), g); }
void browseCatalog(const Json& w, Got g) { go(get("/catalog/search?" + query(w, {"category", "sub", "keyword", "creator", "min", "max", "free", "sort", "era", "unavailable", "page"}), 30000, As::Maybe), g); }
void itemInfo(const string& id, Got g) { if (!isId(id)) { no(g, "unknown item"); return; } go(get("item-info/" + id, 20000, As::Maybe), g); }
void catalog(const Json& o, Got g) { string q = "category=" + urlPart(o["category"].s("hats")); if (o["keyword"]) q += "&keyword=" + urlPart(cutText(o["keyword"].s(), 50)); if (o["cursor"]) q += "&cursor=" + urlPart(o["cursor"].text()); go(get("catalog?" + q, 60000, As::Maybe), g); }
void bundle(const string& id, Got g) { go(get("bundle/" + urlPart(id), 60000, As::Nobody), g); }
void item(const string& id, Got g) { go(get("item/" + urlPart(id), 60000, As::Maybe), g); }
void buy(const Json& o, Got g) { go(post("buy", Json::object({{"kind", o["kind"].s() == "bundle" ? "bundle" : "asset"}, {"id", o["id"].text()}, {"price", o["price"].isNull() ? Json() : Json(o["price"].n())}}), 30000), g); }
void inventory(const string& user, const string& category, Got g) { go(get("inventory?userId=" + urlPart(user) + "&category=" + urlPart(category.empty() ? "hats" : category), 60000, As::Maybe), g); }
void getAvatar(Got g) { go(get("avatar"), g); }
void saveAvatar(const Json& b, Got g) { go(post("avatar", b), g); }
void copyAvatar(Got g) { Call c = post("avatar/copy", Json(), 40000); go(c, g); }
void guestAvatar(Got g) { go(get("guest-avatar", 20000, As::Nobody), g); }
void uploadAvatarImage(const Bytes& png, bool guest, bool head, Got g) { Call c = post(guest ? string("avatar/image?guest=1") + (head ? "&head=1" : "") : string("avatar/image") + (head ? "?head=1" : ""), Json(), 20000, guest ? As::Nobody : As::Player); c.bytes = png; go(c, g); }
void outfits(Got g) { go(get("outfits"), g); }
void saveOutfit(const Json& b, Got g) { go(post("outfits", b, 40000), g); }
void outfitAction(const string& id, const string& verb, const Json& b, Got g) { go(post("outfits/" + urlPart(id) + "/" + verb, b.isNull() ? Json::object() : b, 40000), g); }

void onlinePlayers(Got g) { go(get("players", 8000, As::Nobody), g); }
void friends(Got g) { go(get("friends", 8000), g); }
void friendAction(const string& verb, const Json& b, Got g) { go(post("friends/" + verb, b), g); }
void people(const string& s, Got g) { go(get("people?search=" + urlPart(cut(s, 20)), 8000, As::Maybe), g); }
void profile(const string& id, Got g) { go(get("profile/" + urlPart(id), 8000, As::Maybe), g); }
void saveBio(const string& bio, Got g) { go(post("profile", Json::object({{"bio", bio}})), g); }
void following(Got g) { go(get("following", 8000), g); }
void setFollow(const string& id, bool on, Got g) { go(post(on ? "follow" : "unfollow", Json::object({{"userId", id}})), g); }
void reportPlayer(const Json& b, Got g) { go(post("report", Json::object({{"userId", b["userId"].text()}, {"reason", cutText(b["reason"].s(), 100)}, {"text", cutText(b["text"].s(), 1000)}})), g); }
void setBlock(const string& id, bool on, Got g) { go(post(on ? "block" : "unblock", Json::object({{"userId", id}})), g); }
void talk(const string& m, const string& route, const Json& b, Got g) { go(m == "POST" ? post(route, b.isNull() ? Json::object() : b, 12000) : get(route, 10000), g); }
void groups(const string& m, const string& route, const Json& b, Got g) { go(m == "POST" ? post(route, b.isNull() ? Json::object() : b, 15000) : get(route, 10000, As::Maybe), g); }
void groupEmblem(const string& id, const Bytes& b, Got g) { Call c = post("groups/" + urlPart(id) + "/emblem", Json(), 30000); c.bytes = b; go(c, g); }
void acknowledge(Got g) { go(post("moderation/acknowledge", Json::object({{"read", true}})), g); }
void appeal(const string& id, const string& text, Got g) { go(post("moderation/appeal", Json::object({{"id", id}, {"text", cutText(text, 1000)}})), g); }
void accountGame(const Json& change, Got g) { go(change.isNull() ? get("account/game", 10000) : post("account/game", change, 10000), g); }

// Ad banners: an older server, or none reached, means no ad.
void ad(const string& size, Got g) { go(get("ads?size=" + size + "&where=launcher&reports=1", 8000, As::Nobody), [g](const Reply& r) { g(r.ok ? r : Reply::good(Json::object({{"ad", Json()}}))); }); }
void adSeen(const string& id) { if (matches(id, "[0-9a-f]{1,32}")) go(post("ads/" + id + "/seen", Json::object(), 8000, As::Nobody), nullptr); }
void adClicked(const string& id) { if (matches(id, "[0-9a-f]{1,32}")) go(post("ads/" + id + "/click", Json::object({{"from", "launcher"}}), 8000, As::Nobody), nullptr); }

// Notices: the host's, from their server, and the project's, from its public
// repository, which still reach players while their server is down.
static vector<Json> cleanNews(const Json& list, const string& source) {
  vector<Json> out; i64 now = nowMs();
  for (auto& i : list.items()) {
    if (!i["id"].isText() || trim(i["text"].s()).empty() || out.size() >= 20) continue;
    i64 end = i["expiresAt"].isText() ? parseIso(i["expiresAt"].s()) : -1; if (end >= 0 && end <= now) continue;
    out.push_back(Json::object({{"id", source + ":" + cut(i["id"].s(), 40)}, {"source", source}, {"title", cutText(i["title"].s(), 80)}, {"text", cutText(i["text"].s(), 1000)}, {"level", i["level"].s() == "important" ? "important" : "info"}, {"postedAt", i["postedAt"].isText() ? i["postedAt"] : Json()}}));
  }
  return out;
}
void announcements(Got g) {
  struct Both { vector<Json> all; int left = 2; bool reached = false; }; auto b = std::make_shared<Both>();
  auto done = [b, g] {
    if (--b->left) return;
    std::stable_sort(b->all.begin(), b->all.end(), [](const Json& a, const Json& c) { return a["postedAt"].s() > c["postedAt"].s(); });
    Json list = Json::list(); for (auto& i : b->all) list.push(i);
    g(Reply::good(Json::object({{"announcements", list}, {"serverReached", b->reached}})));
  };
  go(get("announcements", 8000, As::Nobody), [b, done](const Reply& r) { b->reached = r.ok; if (r.ok) for (auto& i : cleanNews(r.data["announcements"], "server")) b->all.push_back(i); done(); });
  http::Ask a; a.timeoutMs = 8000; a.url = "https://raw.githubusercontent.com/FilteredAsync/rbx2017-launcher/main/announcements.json";
  if (app::test) { loop::post(done); return; }
  http::go(a, [b, done](http::Answer& x) { if (x.ok()) for (auto& i : cleanNews(x.json()["announcements"], "project")) b->all.push_back(i); done(); });
}

Json changelog() { Json l = Json::parse(assetText("changelog.json")); return l.isList() ? l : Json::list(); }

// Privacy, notifications and language: { privacy, notices, language }, null on an older server.
void accountSettings(const Json& change, Got g) {
  go(change.isNull() ? get("account/settings", 10000) : post("account/settings", change, 10000), [g](const Reply& r) { Reply x = !r.ok && r.status == 404 ? Reply::good(Json()) : r; if (x.ok) known.keep(x.data); g(x); });
}
Known known;
void Known::keep(const Json& d) { url = app::server(); at = ticksMs(); notices = d["notices"]; }
bool Known::wants(const string& kind) const { if (kind == "messages" && !app::options()["messageNotices"].b()) return false; return !(notices.has(kind) && !notices[kind].b()); }
void Known::look() { if (!signedIn() || (url == app::server() && ticksMs() - at < 600000)) return; accountSettings(Json(), [](const Reply&) {}); }

void saveCodes(const Json& codes, Got g) {
  string text; for (auto& c : codes.items()) if (matches(c.s(), "[A-Za-z0-9-]{4,24}")) text += c.s() + "\r\n";
  if (text.empty()) { no(g, "There are no codes to save."); return; }
  string file = sys::pickSave(mainWindow, "Save your backup codes", "Radon backup codes.txt", {{"Text", {"txt"}}});
  if (file.empty()) { loop::post([g] { g(Reply::good(Json::object({{"canceled", true}}))); }); return; }
  if (!files::write(file, "Radon backup codes. Each works once.\r\n\r\n" + text)) { no(g, files::lastError().c_str()); return; }
  loop::post([g, file] { g(Reply::good(Json::object({{"file", files::nameOf(file)}}))); });
}
Window* mainWindow = nullptr;
} // namespace launcher
