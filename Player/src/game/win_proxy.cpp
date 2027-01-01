#include "game/proxy.h"
#include "app/app.h"
#include "base/assets.h"
#include "game/relay.h"
#include "net/net.h"
#include "plat/sys.h"

namespace proxy {
namespace {
struct Link { string server; Listener plain, secure; std::mutex lock; std::map<string, std::shared_ptr<Relay>> relays; };
std::mutex lock; std::shared_ptr<Link> link;
void log(const string& s) { app::log("play", s); }

struct Talk { // what a program on this PC asks
  Pipe& pipe; u8 buf[16384]; size_t at = 0, end = 0;
  explicit Talk(Pipe& p) : pipe(p) {}
  bool fill(double until) { if (at < end) return true; int n = pipe.read(buf, sizeof buf, until); if (n <= 0) return false; at = 0; end = n; return true; }
  bool line(string& s, double until) { s.clear(); for (;;) { if (!fill(until)) return false; while (at < end) { char c = (char)buf[at++]; if (c == '\n') { if (!s.empty() && s.back() == '\r') s.pop_back(); return true; } s += c; if (s.size() > 65536) return false; } } }
  bool some(Bytes& to, i64 n, double until) { while (n > 0) { if (!fill(until)) return false; size_t k = (size_t)std::min<i64>(n, end - at); to.insert(to.end(), buf + at, buf + at + k); at += k; n -= k; } return true; }
  bool say(const string& s) { return pipe.write((const u8*)s.data(), s.size(), ticksMs() + 60000); }
};
constexpr i64 MOST = 1ll << 30;

// Studio asking for its Team Create server: that one is UDP, which goes through a relay.
bool teamCreate(const string& path) { string l = lower(path); size_t q = l.find("request=cloudedit"); return has(l, "placelauncher.ashx") && q != string::npos && (l[q - 1] == '?' || l[q - 1] == '&') && (q + 17 == l.size() || l[q + 17] == '&'); }
void changeWord(string& url, const string& name, const string& value) { string l = lower(url); for (char c : {'?', '&'}) { size_t a = l.find(c + name + "="); if (a == string::npos) continue; a += name.size() + 2; size_t e = url.find('&', a); url.replace(a, (e == string::npos ? url.size() : e) - a, value); return; } }
void throughRelay(Link& l, Bytes& body) {
  Json j = Json::parse(string_view((const char*)body.data(), body.size())); Json s = j["settings"]; if (j["status"].l() != 2 || !s["MachineAddress"] || !s["ServerPort"]) return; string to = s["MachineAddress"].s() + ":" + s["ServerPort"].text(); std::shared_ptr<Relay> r; { std::lock_guard<std::mutex> g(l.lock); r = l.relays[to]; }
  if (!r) { r = std::make_shared<Relay>(); string why; if (!r->start(to, why)) { log("Team Create: could not start the relay: " + why); return; } std::lock_guard<std::mutex> g(l.lock); l.relays[to] = r; }
  s.set("MachineAddress", "127.0.0.1"); s.set("ServerPort", r->port()); j.set("settings", s); if (j["joinScriptUrl"]) { string u = j["joinScriptUrl"].s(); changeWord(u, "ip", "127.0.0.1"); changeWord(u, "port", str(r->port())); j.set("joinScriptUrl", u); } log("Team Create: 127.0.0.1:" + str(r->port()) + " goes to " + r->target() + "."); string t = j.dump(); body.assign(t.begin(), t.end());
}

void serve(const std::shared_ptr<Link>& l, std::unique_ptr<Pipe> pipe, bool secure) {
  string why; if (secure) { pipe = tlsServed(std::move(pipe), ticksMs() + 30000, why); if (!pipe) { static std::atomic<int> told{0}; if (why != "ECONNRESET" && why != "stopped" && ++told <= 3) log("Studio's secure connection failed: " + why); return; } }
  auto talk = std::make_unique<Talk>(*pipe); Talk& t = *talk;
  for (;;) {
    string line; if (!t.line(line, ticksMs() + 30000)) return; if (line.empty()) continue; size_t a = line.find(' '), b = line.rfind(' '); if (a == string::npos || b <= a || !starts(line.substr(b + 1), "HTTP/1.")) { t.say("HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"); return; }
    http::Ask q; q.method = line.substr(0, a); string path = line.substr(a + 1, b - a - 1); bool old = ends(line, "/1.0"), close = old, chunked = false, waits = false; i64 size = 0; string host = "localhost."; if (Url u(path); u.ok) path = u.path; if (path.empty() || path[0] != '/') path = "/" + path;
    for (;;) {
      if (!t.line(line, ticksMs() + 30000)) return; if (line.empty()) break; size_t c = line.find(':'); if (c == string::npos || q.headers.size() > 200) continue; string name = trim(line.substr(0, c)), value = trim(line.substr(c + 1)), n = lower(name);
      if (n == "host") host = value; else if (n == "content-length") size = toInt(value, -1); else if (n == "transfer-encoding") chunked = has(lower(value), "chunked"); else if (n == "connection") { string v = lower(value); if (has(v, "close")) close = true; else if (has(v, "keep-alive")) close = false; } else if (n == "expect") waits = true; else if (!isOneOf(n, {"keep-alive", "proxy-connection", "te", "upgrade", "x-forwarded-host", "x-forwarded-proto"})) q.headers.push_back({name, value});
    }
    if (size < 0 || size > MOST) { t.say("HTTP/1.1 413 Too Large\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"); return; } if (waits && !t.say("HTTP/1.1 100 Continue\r\n\r\n")) return; double until = ticksMs() + 600000;
    if (chunked) for (;;) { if (!t.line(line, until)) return; i64 n = (i64)strtoll(line.c_str(), nullptr, 16); if (n < 0 || n > MOST - (i64)q.body.size()) return; if (!n) { while (t.line(line, until) && !line.empty()) {} break; } if (!t.some(q.body, n, until) || !t.line(line, until)) return; }
    else if (!t.some(q.body, size, until)) return;
    bool team = teamCreate(path), begun = false, lost = false, pieces = false; q.url = l->server + path; q.packed = false; q.redirects = 0; q.timeoutMs = 600000; q.stop = pipe->stop; q.most = (size_t)MOST; q.headers.push_back({"X-Forwarded-Host", host}); q.headers.push_back({"X-Forwarded-Proto", secure ? "https" : "http"});
    if (team) q.headers.erase(std::remove_if(q.headers.begin(), q.headers.end(), [](auto& h) { return sameNoCase(h.first, "accept-encoding"); }), q.headers.end());
    auto head = [&](const http::Answer& r, i64 length) { // < 0: as the server said, or in pieces
      string s = "HTTP/1.1 " + str(r.status) + (r.status == 200 ? " OK" : r.status == 304 ? " Not Modified" : r.status == 302 ? " Found" : r.status == 404 ? " Not Found" : " Answer") + "\r\n"; bool told = false;
      for (auto& h : r.headers) { string n = lower(h.first); if (isOneOf(n, {"connection", "keep-alive", "transfer-encoding"}) || (length >= 0 && isOneOf(n, {"content-length", "content-encoding"}))) continue; if (n == "content-length") told = true; s += h.first + ": " + h.second + "\r\n"; }
      if (length >= 0) s += "Content-Length: " + str((long long)length) + "\r\n"; else if (!told && r.status != 204 && r.status != 304 && q.method != "HEAD") { if (old) close = true; else { pieces = true; s += "Transfer-Encoding: chunked\r\n"; } } s += close ? "Connection: close\r\n\r\n" : "Connection: keep-alive\r\n\r\n"; begun = true; return t.say(s);
    };
    if (!team) { q.onHead = [&](const http::Answer& r) { return !(lost = !head(r, -1)); }; q.onData = [&](const u8* d, size_t n) { if (pieces && !t.say(fmt("%zx\r\n", n))) return !(lost = true); bool ok = pipe->write(d, n, ticksMs() + 60000) && (!pieces || t.say("\r\n")); lost = !ok; return ok; }; }
    http::Answer r = http::run(q); if (lost || *pipe->stop) return;
    if (!r.status) { if (begun) return; log("Studio's " + q.method + " " + path.substr(0, path.find('?')) + " did not reach the server: " + r.problem); string s = "Could not reach the server: " + r.problem; if (!t.say("HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: " + str((long long)s.size()) + "\r\nConnection: close\r\n\r\n" + s)) return; return; }
    if (begun) { if (pieces && !t.say("0\r\n\r\n")) return; } else { if (team && r.status == 200) throughRelay(*l, r.body); bool none = q.method == "HEAD" || r.status == 304 || r.status == 204; if (!head(r, none ? -1 : (i64)r.body.size()) || (!none && !r.body.empty() && !pipe->write(r.body.data(), r.body.size(), ticksMs() + 600000))) return; }
    if (close) return;
  }
}
}

bool held() { std::lock_guard<std::mutex> g(lock); return link != nullptr; }
bool hold(const string& server, string& problem) {
  std::lock_guard<std::mutex> g(lock); if (link && link->server == server) return true; if (link) { link->plain.close(); link->secure.close(); link = nullptr; } auto l = std::make_shared<Link>(); l->server = server; int ports[2] = {80, 443}; string t = app::test ? sys::environment("RADON_TEST_PROXY") : ""; if (!t.empty()) { ports[0] = (int)toInt(t); ports[1] = ports[0] + 1; } std::weak_ptr<Link> weak = l;
  for (int i = 0; i < 2; i++) { auto& at = i ? l->secure : l->plain; if (!at.start(ports[i], [weak, i](std::unique_ptr<Pipe> p) { if (auto l = weak.lock()) serve(l, std::move(p), i == 1); }, problem)) { if (problem == "EADDRINUSE") problem = "Studio cannot reach the server: another program on this PC uses port " + str(ports[i]) + "."; else problem = "Studio cannot reach the server (" + problem + ")."; return false; } }
  link = l; return true;
}
void release() { std::shared_ptr<Link> l; { std::lock_guard<std::mutex> g(lock); l = std::move(link); link = nullptr; } if (!l) return; l->plain.close(); l->secure.close(); forgetServedKey(); }
}

// Studio's addresses are built into its file, each with a room of its own.
// Only a file whose every place holds one of the two forms is written to, so
// the server's file comes back byte for byte.
namespace studio {
static string mark(const char* name) { return app::inRoot(string("Studio/") + name); }
bool direct() { string b = lower(trim(files::readText(mark("ClientDirect.txt"), 1000))); return (starts(b, "https://m.") || starts(b, "http://m.")) && ends(b, "/"); }
bool point(bool there, string& problem) {
  if (!app::oldTls() && !(app::test && !sys::environment("RADON_TEST_PROXY").empty())) return true; string on = mark("ClientDirect.txt"), off = mark("ClientDirect.off"), exe = app::studioExe(), xml = mark("AppSettings.xml"); if (!files::exists(there ? off : on) || !files::exists(exe)) return true;
  Json table = Json::parse(assetText("studio-addresses.json")); string domain = table["domain"].s(); Bytes data; string settings = files::readText(xml, 1 << 20); size_t a = settings.find("<BaseUrl>"), b = settings.find("</BaseUrl>"); if (!files::read(exe, data) || (double)data.size() != table["size"].n() || a == string::npos || b == string::npos) { problem = "this Studio is not one we know"; return false; }
  if (!has(lower(files::readText(there ? off : on, 1000)), "//m." + domain + "/")) { problem = "it is for another server"; return false; }
  for (auto& e : table["strings"].items()) {
    size_t at = (size_t)e[0].n(), room = (size_t)e[1].n(); string now((const char*)&data[at], strnlen((const char*)&data[at], room)), local = e[2].s(), far_ = e[3].s(); if (now != local && now != far_) { problem = fmt("no address at 0x%zx", at); return false; } auto& want = there ? far_ : local; memset(&data[at], 0, room); memcpy(&data[at], want.data(), want.size());
    for (size_t i = 4; i < e.size(); i++) { size_t k = (size_t)e[i].n(); if (data[k - 1] != 0x6A) { problem = fmt("no length at 0x%zx", k); return false; } data[k] = (u8)want.size(); }
  }
  auto& web = table["webView"]; size_t at = (size_t)web["at"].n(); u32 now, local = (u32)web["local"].n(), far_ = (u32)web["domain"].n(); memcpy(&now, &data[at], 4); if (data[at - 1] != 0x68 || (now != local && now != far_)) { problem = "no web view address"; return false; } memcpy(&data[at], there ? &far_ : &local, 4);
  settings.replace(a + 9, b - a - 9, there ? "https://m." + domain + "/" : "http://localhost./"); if (!files::write(exe, data) || !files::write(xml, settings) || !files::move(there ? off : on, there ? on : off)) { problem = files::lastError(); return false; } return true;
}
}
