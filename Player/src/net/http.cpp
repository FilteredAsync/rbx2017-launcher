// HTTP/1.1: connections are kept for the next question, answers unpacked,
// redirects followed (never from https to http).
#include "net/net.h"
#include "base/pack.h"
#include "plat/sys.h"

namespace http {
string agent = "Radon";

string Answer::header(string_view name) const { for (auto& h : headers) if (sameNoCase(h.first, name)) return h.second; return ""; }

namespace {
struct Kept { std::unique_ptr<Pipe> pipe; double since; };
std::mutex lock;
std::unordered_map<string, vector<Kept>> kept; // by origin

std::unique_ptr<Pipe> take(const string& origin) {
  std::lock_guard<std::mutex> g(lock); double now = ticksMs();
  for (auto i = kept.begin(); i != kept.end();) { auto& v = i->second; for (size_t k = 0; k < v.size();) if (now - v[k].since > 4000) v.erase(v.begin() + k); else k++; if (v.empty()) i = kept.erase(i); else ++i; }
  auto f = kept.find(origin); if (f == kept.end()) return nullptr;
  while (!f->second.empty()) { auto p = std::move(f->second.back().pipe); f->second.pop_back(); if (p->quiet()) return p; } return nullptr;
}
void give(const string& origin, std::unique_ptr<Pipe> p) { p->stop = nullptr; std::lock_guard<std::mutex> g(lock); auto& v = kept[origin]; if (v.size() < 6) v.push_back({std::move(p), ticksMs()}); }

// What came, and more when it is used up.
struct Reader {
  Pipe& pipe; double until; u8 buf[16384]; size_t at = 0, end = 0; bool any = false, closed = false;
  Reader(Pipe& p, double u) : pipe(p), until(u) {}
  bool fill() { if (at < end) return true; if (closed) return false; int n = pipe.read(buf, sizeof buf, until); if (n <= 0) { closed = true; return false; } any = true; at = 0; end = n; return true; }
  bool line(string& s) { s.clear(); for (;;) { if (!fill()) return false; while (at < end) { char c = (char)buf[at++]; if (c == '\n') { if (!s.empty() && s.back() == '\r') s.pop_back(); return true; } s += c; if (s.size() > 65536) return false; } } }
};

enum class Got { Done, Failed, TryAgain };
Got once(const Ask& a, const Url& u, Answer& out, bool fresh, double began) {
  double whole = a.onData ? ticksMs() + a.timeoutMs : began + a.timeoutMs; string origin = u.origin(); auto pipe = fresh ? nullptr : take(origin); bool used = (bool)pipe;
  if (!pipe) { string why; double until = std::min(whole, ticksMs() + 20000); pipe = tcpTo(u.host, u.port, until, a.stop, why); if (pipe && u.scheme == "https") pipe = tlsOver(std::move(pipe), u.host, until, why); if (!pipe) { out.timedOut = why == "timeout"; out.problem = why; return Got::Failed; } }
  pipe->stop = a.stop;
  string head = a.method + " " + u.path + " HTTP/1.1\r\nHost: " + u.host + (u.port == (u.scheme == "https" ? 443 : 80) ? "" : ":" + str(u.port)) + "\r\n"; bool hasAgent = false;
  for (auto& h : a.headers) { if (h.second.find_first_of("\r\n") != string::npos) continue; head += h.first + ": " + h.second + "\r\n"; if (sameNoCase(h.first, "user-agent")) hasAgent = true; }
  if (!hasAgent) head += "User-Agent: " + agent + "\r\n"; if (a.packed) head += "Accept-Encoding: gzip\r\n"; if (!a.body.empty() || a.method != "GET") head += "Content-Length: " + str((long long)a.body.size()) + "\r\n"; head += "Connection: keep-alive\r\n\r\n";
  auto failed = [&](bool any) { out.problem = pipe->problem.empty() ? "ECONNRESET" : pipe->problem; out.timedOut = out.problem == "timeout"; return used && !any && !out.timedOut && out.problem != "stopped" ? Got::TryAgain : Got::Failed; };
  Bytes first(head.begin(), head.end()); if (a.body.size() < 32768) first.insert(first.end(), a.body.begin(), a.body.end());
  if (!pipe->write(first.data(), first.size(), whole) || (a.body.size() >= 32768 && !pipe->write(a.body.data(), a.body.size(), whole))) return failed(false);
  Reader r(*pipe, whole); string line; out.headers.clear();
  do { // 100 and the like come before the answer
    if (!r.line(line)) return failed(r.any); if (!starts(line, "HTTP/1.")) { out.problem = "no HTTP"; return Got::Failed; } out.status = (int)toInt(string_view(line).substr(std::min<size_t>(line.size(), 9), 3)); out.headers.clear();
    for (;;) { if (!r.line(line)) return failed(true); if (line.empty()) break; size_t c = line.find(':'); if (c != string::npos && out.headers.size() < 200) out.headers.push_back({trim(line.substr(0, c)), trim(line.substr(c + 1))}); }
  } while (out.status >= 100 && out.status < 200);
  bool close = has(lower(out.header("connection")), "close"), chunked = has(lower(out.header("transfer-encoding")), "chunked"), none = a.method == "HEAD" || out.status == 204 || out.status == 304; string length = out.header("content-length");
  i64 left = none ? 0 : chunked ? -1 : length.empty() ? -1 : toInt(length, -1); bool gz = sameNoCase(out.header("content-encoding"), "gzip"), pass = a.onData && out.ok(); if (pass && a.onHead && !a.onHead(out)) { out.problem = "stopped"; return Got::Failed; }
  size_t total = 0; auto put = [&](const u8* d, size_t n) { total += n; if (pass) { r.until = ticksMs() + a.timeoutMs; if (!a.onData(d, n)) { out.problem = "stopped"; return false; } return true; } if (total > a.most) { out.problem = "too large"; return false; } out.body.insert(out.body.end(), d, d + n); return true; };
  if (!none) {
    if (chunked) for (;;) {
      if (!r.line(line)) return failed(true); i64 n = 0; bool any = false; for (char c : line) { int v = c >= '0' && c <= '9' ? c - '0' : (c | 32) >= 'a' && (c | 32) <= 'f' ? (c | 32) - 'a' + 10 : -1; if (v < 0) break; any = true; n = n * 16 + v; if (n > (1ll << 40)) { any = false; break; } } if (!any) { out.problem = "broken answer"; return Got::Failed; }
      if (!n) { while (r.line(line) && !line.empty()) {} break; }
      while (n > 0) { if (!r.fill()) return failed(true); size_t k = (size_t)std::min<i64>(n, r.end - r.at); if (!put(r.buf + r.at, k)) return Got::Failed; r.at += k; n -= k; } r.line(line);
    } else if (left >= 0) { if (!pass && left < (i64)a.most) out.body.reserve((size_t)left); while (left > 0) { if (!r.fill()) return failed(true); size_t k = (size_t)std::min<i64>(left, r.end - r.at); if (!put(r.buf + r.at, k)) return Got::Failed; r.at += k; left -= k; } }
    else { close = true; while (r.fill()) { if (!put(r.buf + r.at, r.end - r.at)) return Got::Failed; r.at = r.end; } if (!pipe->problem.empty()) return failed(true); }
  }
  if (gz && !pass && !out.body.empty()) { Bytes plain; if (!pack::inflate(out.body.data(), out.body.size(), plain, pack::Kind::Gzip, a.most)) { out.problem = "broken answer"; return Got::Failed; } out.body = std::move(plain); }
  if (!close && !r.closed && r.at == r.end) give(origin, std::move(pipe)); return Got::Done;
}
}

Answer run(const Ask& asked) {
  Ask a = asked; double began = ticksMs(); Answer out;
  for (int hop = 0;; hop++) {
    Url u(a.url); out = Answer(); out.url = a.url; if (!u.ok) { out.problem = "bad address"; return out; }
    Got g = once(a, u, out, false, began); if (g == Got::TryAgain) { out = Answer(); out.url = a.url; g = once(a, u, out, true, began); } if (g != Got::Done) { out.status = 0; out.body.clear(); return out; }
    if (a.redirects <= 0 || !(out.status == 301 || out.status == 302 || out.status == 303 || out.status == 307 || out.status == 308)) return out;
    string to = out.header("location"); if (to.empty()) return out; if (starts(to, "//")) to = u.scheme + ":" + to; else if (to[0] == '/') to = u.origin() + to; else if (!has(to, "://")) to = u.origin() + files::folderOf(u.path.substr(0, u.path.find('?'))) + "/" + to;
    if (hop >= a.redirects) { out.status = 0; out.problem = "too many redirects"; return out; } Url n(to); if (!n.ok || (u.scheme == "https" && n.scheme != "https")) { out.status = 0; out.problem = "bad redirect"; return out; }
    if (n.origin() != u.origin()) a.headers.erase(std::remove_if(a.headers.begin(), a.headers.end(), [](auto& h) { return sameNoCase(h.first, "authorization") || sameNoCase(h.first, "cookie"); }), a.headers.end()); // not for others
    if (out.status == 303 || (out.status < 303 && a.method == "POST")) { a.method = "GET"; a.body.clear(); } a.url = to;
  }
}

void go(Ask a, std::function<void(Answer&)> done) {
  sys::work([a = std::move(a), done = std::move(done)] { auto r = std::make_shared<Answer>(run(a)); loop::post([r, done] { if (done) done(*r); }); });
}
}
