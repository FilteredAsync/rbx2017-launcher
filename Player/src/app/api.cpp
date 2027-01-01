#include "app/music.h"
#include "app/watch.h"
#include "app/api.h"
#include "app/lang.h"
#include "plat/sys.h"
#include <list>

string Reply::say() const {
  if (has(lower(error), "unknown launcher request") || has(error, "HTTP 404")) return T("Your server doesn’t have this yet.");
  return lang::server(error);
}

namespace api {
static std::mutex lock_;
static string sessionFile() { return app::inRoot("config/session.json"); }
static Json sessions() { Json s = files::readJson(sessionFile()); return s.isObject() ? s : Json::object(); }
static void saveSessions(const Json& s) { files::write(sessionFile(), s.dump(2) + "\n"); }

Session session(const string& url) {
  std::lock_guard<std::mutex> g(lock_);
  Json e = sessions()[url.empty() ? app::server() : url]; Session s; string t = e["token"].s();
  if (t.size() != 64 || !matches(t, "[0-9a-f]{64}")) return s;
  s.token = t; s.name = e["name"].s(); s.userId = e["userId"].l(); s.admin = e["admin"].b(); return s;
}
bool signedIn() { return session().ok(); }
void carrySession(const string& from, const string& to) {
  std::lock_guard<std::mutex> g(lock_); Json s = sessions();
  if (s.has(from) && !s.has(to)) { Json e = s[from]; s.set(to, e); saveSessions(s); }
}
static void forgetSession(const string& url) { std::lock_guard<std::mutex> g(lock_); Json s = sessions(); s.remove(url); saveSessions(s); }
static Json keepSession(const string& url, const Json& d) {
  std::lock_guard<std::mutex> g(lock_); Json s = sessions(); const Json& a = d["account"];
  s.set(url, Json::object({{"token", d["token"].s()}, {"name", a["name"]}, {"userId", a["userId"]}, {"admin", a["admin"].b()}})); saveSessions(s);
  return Json::object({{"account", a}, {"created", d["created"].b()}});
}

string clientHeader() { return app::userAgent() + app::version() + "/" + (app::standalone() ? "standalone" : "launcher"); }

// The last answer to each question: the server says when it is still the same.
struct Kept { string key, etag, text; };
static std::list<Kept> kept_;
static std::mutex keptLock_;

static string told_ = "null";
void tell(const Json& m) {
  loop::post([m] { string t = m.dump(); if (t == told_) return; told_ = t; app::moderation(m); });
}

static bool prepare(const Call& c, http::Ask& a, string& key, string& url, Reply& r) {
  url = c.url.empty() ? app::server() : c.url;
  if (url.empty()) { r.error = "Set your server address first (Settings, Account Info)."; return false; }
  Session s; if (c.as != As::Nobody) { s = session(url); if (!s.ok() && c.as == As::Player) { r.error = "Sign in first."; return false; } }
  a.method = c.method; a.url = url + "/api" + (starts(c.route, "/") ? c.route : "/launcher/" + c.route); a.timeoutMs = c.timeoutMs; a.stop = c.stop;
  a.headers.push_back({"X-Radon-Client", clientHeader()});
  if (s.ok()) a.headers.push_back({"Authorization", "Bearer " + s.token});
  if (!c.bytes.empty()) { a.headers.push_back({"Content-Type", c.type}); a.body = c.bytes; }
  else if (!c.body.isNull()) { a.headers.push_back({"Content-Type", "application/json"}); a.body = asBytes(c.body.dump()); }
  key = a.url + " " + s.token;
  if (c.method == "GET") { std::lock_guard<std::mutex> g(keptLock_); for (auto& k : kept_) if (k.key == key) a.headers.push_back({"If-None-Match", k.etag}); }
  return true;
}

static Reply finish(const Call& c, const http::Answer& x, const string& key) {
  Reply r; r.status = x.status;
  if (!x.status) {
    r.offline = true; r.cancelled = c.stop && c.stop->load();
    r.error = "Could not reach your server (" + (x.timedOut ? string("it did not answer in time") : x.problem) + ")."; return r;
  }
  string text = asText(x.body);
  {
    std::lock_guard<std::mutex> g(keptLock_);
    auto at = std::find_if(kept_.begin(), kept_.end(), [&](auto& k) { return k.key == key; });
    if (x.status == 304 && at != kept_.end()) text = at->text;
    else {
      if (at != kept_.end()) kept_.erase(at);
      string etag = x.header("etag"); if (c.method == "GET" && x.ok() && !etag.empty() && !text.empty()) kept_.push_back({key, etag, text});
      if (kept_.size() > 40) kept_.pop_front();
    }
  }
  bool good = false; r.data = Json::parse(text, &good); if (!good || r.data.isNull()) r.data = Json::object();
  bool mine = false; for (char ch : key.substr(key.rfind(' ') + 1)) if (ch) mine = true;
  if (!x.ok() && x.status != 304) {
    r.error = r.data["error"].s(); if (r.error.empty()) r.error = x.status == 404 ? "Your server is too old for launcher accounts. The host needs to update its server files." : "Your server answered HTTP " + str(x.status) + ".";
    if (x.status == 403 && r.data["banned"].b()) tell(r.data["moderation"]);
    return r;
  }
  if (mine && r.data.has("moderation")) tell(r.data["moderation"]);
  r.ok = true; return r;
}

void go(Call c, Got done) {
  http::Ask a; string key, url; Reply r;
  if (!prepare(c, a, key, url, r)) { loop::post([done, r] { if (done) done(r); }); return; }
  auto call = std::make_shared<Call>(std::move(c));
  http::go(std::move(a), [call, key, done](http::Answer& x) { Reply r = finish(*call, x, key); if (done) done(r); });
}
Reply now(const Call& c) {
  http::Ask a; string key, url; Reply r; if (!prepare(c, a, key, url, r)) return r;
  return finish(c, http::run(a), key);
}
} // namespace api

// --- signing in -----------------------------------------------------------------------------

#include "app/launcher.h"

namespace launcher {
using namespace api;

static Got keeping(const string& url, Got done) { // the answer carries a session: kept
  return [url, done](const Reply& r) { if (!r.ok || !r.data["token"].isText()) { done(r); return; } Reply x = r; x.data = keepSession(url, r.data); watch::forget(); watch::tell(); music::sync(); done(x); };
}
void signIn(const Json& o, Got done) {
  string url = app::server(); bool up = o["mode"].s() == "signup";
  Json body = Json::object({{"name", o["name"]}, {"password", o["password"]}, {"mode", up ? "signup" : "signin"}});
  if (up && o["invitedBy"]) body.set("invitedBy", cut(o["invitedBy"].s(), 21));
  go(post("login", body, 20000, As::Nobody), [url, done](const Reply& r) {
    if (!r.ok && r.status == 401 && r.data["twoStep"].b()) {
      Json m = r.data["methods"].isList() ? r.data["methods"] : Json::list({"totp", "backup"});
      done(Reply::good(Json::object({{"twoStep", true}, {"challenge", r.data["challenge"].s()}, {"methods", m}, {"error", r.data["error"].s()}}))); return;
    }
    keeping(url, done)(r);
  });
}
static Got orGone(Got done) { return [done](const Reply& r) { if (!r.ok && r.status == 410) done(Reply::good(Json::object({{"gone", true}, {"error", r.error}}))); else done(r); }; }
void verifySignIn(const string& challenge, bool backup, const string& code, Got done) {
  string url = app::server();
  go(post("login/verify", Json::object({{"challenge", challenge}, {"method", backup ? "backup" : "totp"}, {"code", cut(trim(code), 40)}}), 20000, As::Nobody), orGone(keeping(url, done)));
}
static Got opening(Got done) { // the page of an answer ({ url }), in the browser
  return [done](const Reply& r) { if (!r.ok || !r.data["url"].isText()) { done(r); return; } if (!openPage(r.data["url"].s())) { done(Reply::bad("That link cannot be opened.")); return; } done(Reply::good(Json::object({{"opened", true}}))); };
}
void approveSignIn(const string& challenge, const string& provider, Got done) { go(post("login/external", Json::object({{"challenge", challenge}, {"provider", provider}}), 20000, As::Nobody), opening(orGone(done))); }
void pollSignIn(const string& challenge, Got done) {
  string url = app::server();
  go(post("login/poll", Json::object({{"challenge", challenge}}), 8000, As::Nobody), [url, done](const Reply& r) {
    if (r.ok && r.data["token"].isText()) { keeping(url, done)(r); return; }
    if (r.ok || r.offline || r.status == 429 || r.status >= 500) { done(Reply::good(Json::object({{"waiting", true}}))); return; }
    done(Reply::good(Json::object({{"gone", true}, {"error", r.error}})));
  });
}
void signOut(Got done) {
  string url = app::server(); Session s = session(url);
  Call c = post("logout", Json(), 5000); c.body = Json::object();
  if (!s.ok()) { loop::post([done] { done(Reply::good()); }); return; }
  watch::offline([c, url, done] { go(c, [done](const Reply&) { done(Reply::good()); }); forgetSession(url); watch::forget(); }); // the request has its token already
}
// The account as the server has it; as it was when the server can't be reached.
void currentAccount(Got done) {
  string url = app::server(); Session s = session(url);
  if (!s.ok()) { loop::post([done] { done(Reply::good(Json())); }); return; }
  go(get("me", 8000), [url, s, done](const Reply& r) {
    if (r.ok) {
      if (r.data["account"]["name"].s() != s.name) keepSession(url, Json::object({{"token", s.token}, {"account", r.data["account"]}}));
      done(Reply::good(Json::object({{"account", r.data["account"]}, {"server", url}, {"offline", false}, {"moderation", r.data["moderation"]}}))); return;
    }
    if (r.status == 401) { forgetSession(url); done(Reply::good(Json())); return; }
    done(Reply::good(Json::object({{"account", Json::object({{"name", s.name}, {"userId", (double)s.userId}, {"admin", s.admin}})}, {"server", url}, {"offline", true}})));
  });
}
void changeUsername(const string& name, const string& password, Got done) {
  string url = app::server(); Session s = session(url);
  go(post("account/username", Json::object({{"name", trim(name)}, {"password", password}})), [url, s, done](const Reply& r) {
    if (r.ok) keepSession(url, Json::object({{"token", s.token}, {"account", r.data["account"]}}));
    done(r);
  });
}
void security(Got done) { go(get("account/security", 10000), [done](const Reply& r) { done(!r.ok && r.status == 404 ? Reply::good(Json()) : r); }); } // null: the server is from before it
void changeSecurity(const string& route, const Json& body, Got done) {
  Got then = [done](const Reply& r) { if (!r.ok && r.data["needCode"].b()) done(Reply::good(Json::object({{"needCode", true}, {"error", r.error}}))); else done(r); };
  go(post(route, body.isNull() ? Json::object() : body, 30000), route == "account/link" ? opening(then) : then);
}

// Only web pages, and only encrypted ones: nothing that could start a program.
bool openPage(const string& address) {
  Url u(address); if (!u.ok || u.scheme != "https" || !has(u.host, ".") || has(address.substr(0, address.find('/', 8)), "@")) return false;
  sys::openUrl(address); return true;
}
} // namespace launcher

// --- pictures, meshes and item data ------------------------------------------------------------

namespace api {
static bool digits(string_view s, size_t most) { return !s.empty() && s.size() <= most && allDigits(s); }
static bool plain(string_view s, size_t most) { if (s.empty() || s.size() > most) return false; for (char c : s) if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-')) return false; return true; }
bool mayFetch(const string& relative) {
  string p = lower(relative); auto under = [&](const char* a, string& rest) { if (!starts(p, a)) return false; rest = p.substr(strlen(a)); return true; }; string r;
  if (p == "asset" || p == "asset/") return true;
  for (auto* k : {"asset", "bundle", "group", "avatar", "headshot"}) if (p == string(k) + "-thumbnail/image") return true;
  if (under("api/launcher/item/", r)) return digits(r, 19);
  if (under("api/launcher/picture/", r) || under("api/thumbnails/", r) || under("api/launcher/creator/product-icon/", r)) return digits(r, 15);
  if (under("api/launcher/ads/", r)) { size_t s = r.find('/'); return s != string::npos && r.substr(s) == "/image" && s <= 32 && matches(r.substr(0, s), "[0-9a-f]+"); }
  if (under("api/launcher/outfit-image/", r)) { size_t s = r.find('/'); return s != string::npos && digits(r.substr(0, s), 15) && matches(r.substr(s + 1), "[0-9a-f]{12}"); }
  if (under("api/launcher/art/", r)) { if (!ends(r, ".svg") && !ends(r, ".png")) return false; r.resize(r.size() - 4); size_t s = r.find('/'); return s == string::npos ? plain(r, 40) : plain(r.substr(0, s), 40) && plain(r.substr(s + 1), 40); }
  return false;
}
static string idIn(const string& relative, const string& query) {
  string p = lower(relative); if (starts(p, "api/launcher/item/")) return p.substr(18);
  for (auto& q : split(query, "&")) { string l = lower(q); if (starts(l, "id=")) return q.substr(3); if (starts(l, "assetid=")) return q.substr(8); }
  return "";
}

// Kept in memory, the oldest go first.
struct File { string key; Bytes bytes; };
static std::list<File> files_; static size_t held_ = 0; static std::mutex filesLock_;
static size_t mostHeld() { static size_t m = [] { double all = sys::memoryOf(); return all > 0 && all < 1.6e9 ? (size_t)24 << 20 : (size_t)96 << 20; }(); return m; }

NetFile fetchNet(const string& url, const Halt& stop) {
  NetFile out;
  if (starts(url, "launcher-net://client/")) {
    string rel = urlDecode(url.substr(22)); size_t q = rel.find('?'); if (q != string::npos) rel.resize(q);
    if (has(rel, "..") || has(rel, ":") || has(rel, "\\")) return out;
    out.ok = files::read(app::inRoot("Client/content/" + rel), out.bytes, 64u << 20); out.status = out.ok ? 200 : 404; return out;
  }
  if (!starts(url, "launcher-net://server/")) return out;
  string rest = url.substr(22), query; size_t q = rest.find('?'); if (q != string::npos) { query = rest.substr(q + 1); rest.resize(q); }
  string rel = urlDecode(rest); if (!mayFetch(rel)) { out.status = 404; return out; }
  string base = app::server(); if (base.empty()) return out;
  string target = base + "/" + rel + (query.empty() ? "" : "?" + query), low = lower(rel);
  // Pictures of avatars change when players save; everything else is fixed by its ID.
  bool changes = starts(low, "avatar-thumbnail") || starts(low, "headshot-thumbnail") || starts(low, "api/thumbnails") || starts(low, "api/launcher/picture");
  string id = idIn(rel, query); bool made = id.size() == 10 && (starts(id, "213") || starts(id, "214")) && allDigits(id); // by players here
  bool keep = (!changes && !made) || (starts(low, "api/thumbnails") && has("&" + query, "&v="));
  if (keep) { std::lock_guard<std::mutex> g(filesLock_); for (auto i = files_.begin(); i != files_.end(); ++i) if (i->key == target) { files_.splice(files_.end(), files_, i); out.ok = true; out.status = 200; out.bytes = files_.back().bytes; return out; } }
  http::Ask a; a.url = target; a.timeoutMs = 30000; a.stop = stop; a.headers.push_back({"X-Radon-Client", clientHeader()});
  if (made || starts(low, "api/launcher/outfit-image/")) { Session s = session(base); if (s.ok()) a.headers.push_back({"Authorization", "Bearer " + s.token}); }
  http::Answer x = http::run(a); out.status = x.status; out.ok = x.ok(); out.bytes = std::move(x.body);
  if (!out.ok) return out;
  // A picture that is only there until a better one is made says so.
  string rule = lower(x.header("cache-control")); size_t m = rule.find("max-age="); bool forNow = has(low, "-thumbnail/") && m != string::npos && toInt(rule.substr(m + 8)) < 3600;
  if (keep && !forNow && !has(rule, "no-store")) {
    std::lock_guard<std::mutex> g(filesLock_); files_.push_back({target, out.bytes}); held_ += out.bytes.size();
    while (held_ > mostHeld() && files_.size() > 1) { held_ -= files_.front().bytes.size(); files_.pop_front(); }
  }
  return out;
}
} // namespace api
