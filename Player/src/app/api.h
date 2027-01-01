// The server's answers, and who is signed in there (config/session.json, one
// sign-in for each server, the same file the launcher always had).
#pragma once
#include "app/app.h"
#include "net/net.h"

struct Reply {
  bool ok = false;
  Json data = Json::object();
  string error;          // as the server or the launcher says it, in English
  int status = 0;
  bool offline = false;  // no answer at all
  bool cancelled = false;
  explicit operator bool() const { return ok; }
  string say() const;    // the error in the player's language
  static Reply good(Json data = true) { Reply r; r.ok = true; r.data = std::move(data); return r; }
  static Reply bad(string why) { Reply r; r.error = std::move(why); return r; }
};
using Got = std::function<void(const Reply&)>;

namespace api {
enum class As { Nobody, Maybe, Player }; // without the sign-in, with it if there is one, only with it
struct Call {
  string method = "GET";
  string route;           // under /api/launcher/, or "/..." under /api
  As as = As::Player;
  Json body;              // null: none
  Bytes bytes; string type = "image/png";
  double timeoutMs = 20000;
  string url;             // another server than ours
  Halt stop;
};
void go(Call c, Got done);       // done is on the window's thread
Reply now(const Call& c);        // waits; not on the window's thread

inline Call get(string route, double ms = 20000, As as = As::Player) { Call c; c.route = std::move(route); c.timeoutMs = ms; c.as = as; return c; }
inline Call post(string route, Json body = Json::object(), double ms = 20000, As as = As::Player) { Call c; c.method = "POST"; c.route = std::move(route); c.body = std::move(body); c.timeoutMs = ms; c.as = as; return c; }

string clientHeader();           // X-Radon-Client
struct Session { string token, name; i64 userId = 0; bool admin = false; bool ok() const { return !token.empty(); } };
Session session(const string& url = "");
bool signedIn();
void carrySession(const string& from, const string& to); // the server moved
void tell(const Json& moderation);

// What the window's pictures come from: launcher-net://server/<path> and launcher-net://client/<path>
struct NetFile { bool ok = false; Bytes bytes; int status = 0; };
NetFile fetchNet(const string& url, const Halt& stop = nullptr); // waits
bool mayFetch(const string& relative);
}
