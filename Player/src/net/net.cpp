// Sockets, the same on both systems but for the names.
#include "net/net.h"
#include "base/assets.h"
#include <thread>
#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
using Sock = SOCKET;
#define poll WSAPoll
static int lastError() { return WSAGetLastError(); }
static void shut(Sock s) { closesocket(s); }
static void later(Sock s) { u_long on = 1; ioctlsocket(s, FIONBIO, &on); }
enum { Waits = WSAEWOULDBLOCK, Refused = WSAECONNREFUSED, Reset = WSAECONNRESET, NoNet = WSAENETUNREACH, NoHost = WSAEHOSTUNREACH, TimedOut = WSAETIMEDOUT, Aborted = WSAECONNABORTED, Denied = WSAEACCES, Going = WSAEWOULDBLOCK, InUse = WSAEADDRINUSE };
#else
#include <sys/socket.h>
#include <arpa/inet.h>
#include <netdb.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>
#include <signal.h>
using Sock = int;
constexpr Sock INVALID_SOCKET = -1;
static int lastError() { return errno; }
static void shut(Sock s) { close(s); }
static void later(Sock s) { fcntl(s, F_SETFL, fcntl(s, F_GETFL) | O_NONBLOCK); fcntl(s, F_SETFD, FD_CLOEXEC); }
enum { Waits = EAGAIN, Refused = ECONNREFUSED, Reset = ECONNRESET, NoNet = ENETUNREACH, NoHost = EHOSTUNREACH, TimedOut = ETIMEDOUT, Aborted = ECONNABORTED, Denied = EACCES, Going = EINPROGRESS, InUse = EADDRINUSE };
#endif

static string nameOfError(int e) {
  switch (e) { case Refused: return "ECONNREFUSED"; case Reset: return "ECONNRESET"; case NoNet: return "ENETUNREACH"; case NoHost: return "EHOSTUNREACH"; case TimedOut: return "ETIMEDOUT"; case Aborted: return "ECONNABORTED"; case Denied: return "EACCES"; }
  return fmt("error %d", e);
}
static void startSockets() {
#ifdef _WIN32
  static bool up = [] { WSADATA d; return WSAStartup(MAKEWORD(2, 2), &d) == 0; }(); (void)up;
#else
  static bool up = [] { signal(SIGPIPE, SIG_IGN); return true; }(); (void)up;
#endif
}
vector<string> ownAddresses() {
  startSockets(); vector<string> out; char name[256] = ""; gethostname(name, sizeof name - 1); addrinfo want{}, *all = nullptr; want.ai_family = AF_INET; if (getaddrinfo(name, nullptr, &want, &all)) return out; for (auto* a = all; a; a = a->ai_next) { char t[64] = ""; inet_ntop(AF_INET, &((sockaddr_in*)a->ai_addr)->sin_addr, t, sizeof t); out.push_back(t); } freeaddrinfo(all); return out;
}

namespace {
struct Tcp : Pipe {
  Sock s;
  explicit Tcp(Sock x) : s(x) {}
  ~Tcp() override { shut(s); }
  bool wait(short what, double until) {
    for (;;) {
      if (stop && *stop) { problem = "stopped"; return false; }
      double left = until - ticksMs(); if (left <= 0) { problem = "timeout"; return false; }
      pollfd p{}; p.fd = s; p.events = what; int n = poll(&p, 1, (int)std::min(left + 1, 100.0)); if (n > 0) return true; if (n < 0 && lastError() != 0) { int e = lastError(); 
#ifndef _WIN32
        if (e == EINTR) continue;
#endif
        problem = nameOfError(e); return false; }
    }
  }
  int read(u8* to, size_t size, double until) override {
    for (;;) { int n = (int)recv(s, (char*)to, (int)std::min<size_t>(size, 1 << 20), 0); if (n >= 0) return n; int e = lastError(); if (e != Waits) { problem = nameOfError(e); return -1; } if (!wait(POLLIN, until)) return -1; }
  }
  bool write(const u8* from, size_t size, double until) override {
    while (size) { int n = (int)send(s, (const char*)from, (int)std::min<size_t>(size, 1 << 18), 0); if (n > 0) { from += n; size -= n; continue; } int e = lastError(); if (e != Waits) { problem = nameOfError(e); return false; } if (!wait(POLLOUT, until)) return false; }
    return true;
  }
  bool quiet() override { pollfd p{}; p.fd = s; p.events = POLLIN; return poll(&p, 1, 0) == 0; }
};
}

// The addresses one after the other, the next one a little later: one that
// does not work (often IPv6) must not hold up the others.
std::unique_ptr<Pipe> tcpTo(const string& host, int port, double until, const Halt& stop, string& problem) {
  startSockets(); addrinfo want{}, *list = nullptr; want.ai_family = AF_UNSPEC; want.ai_socktype = SOCK_STREAM; string h = host; if (h.size() > 2 && h[0] == '[') h = h.substr(1, h.size() - 2);
  int r = getaddrinfo(h.c_str(), str(port).c_str(), &want, &list); if (r != 0 || !list) { problem = r == EAI_AGAIN ? "EAI_AGAIN" : "ENOTFOUND"; return nullptr; }
  vector<addrinfo*> six, four, order; for (auto* a = list; a; a = a->ai_next) (a->ai_family == AF_INET6 ? six : four).push_back(a);
  bool sixFirst = list->ai_family == AF_INET6; for (size_t i = 0; i < std::max(six.size(), four.size()); i++) { auto& a = sixFirst ? six : four; auto& b = sixFirst ? four : six; if (i < a.size()) order.push_back(a[i]); if (i < b.size()) order.push_back(b[i]); }
  vector<Sock> going; Sock won = INVALID_SOCKET; size_t next = 0; double nextAt = 0; int last = 0;
  while (won == INVALID_SOCKET) {
    double now = ticksMs(); if (stop && *stop) { problem = "stopped"; break; } if (now > until) { problem = "timeout"; break; }
    if (next < order.size() && now >= nextAt) {
      auto* a = order[next++]; nextAt = now + 250; Sock s = socket(a->ai_family, a->ai_socktype, a->ai_protocol); if (s == INVALID_SOCKET) { last = lastError(); nextAt = 0; continue; }
      later(s); int on = 1; setsockopt(s, IPPROTO_TCP, TCP_NODELAY, (const char*)&on, sizeof on);
      if (connect(s, a->ai_addr, (int)a->ai_addrlen) == 0) { won = s; break; } int e = lastError(); if (e != Going) { last = e; shut(s); nextAt = 0; continue; } going.push_back(s);
    }
    if (going.empty()) { if (next >= order.size()) { problem = last ? nameOfError(last) : "ENETUNREACH"; break; } continue; }
    for (size_t i = 0; i < going.size() && won == INVALID_SOCKET; i++) { // one by one: Windows 7's poll does not tell of a refused one
      fd_set w, x; FD_ZERO(&w); FD_ZERO(&x); FD_SET(going[i], &w); FD_SET(going[i], &x); timeval t{0, i + 1 == going.size() ? 20000 : 0}; int n = select((int)going[i] + 1, nullptr, &w, &x, &t); if (n <= 0) continue;
      int e = 0; socklen_t size = sizeof e; getsockopt(going[i], SOL_SOCKET, SO_ERROR, (char*)&e, &size); if (!e && FD_ISSET(going[i], &w)) won = going[i]; else { last = e ? e : (int)Refused; shut(going[i]); nextAt = 0; } going.erase(going.begin() + i); i--;
    }
  }
  for (Sock s : going) shut(s); freeaddrinfo(list); if (won == INVALID_SOCKET) return nullptr;
  auto p = std::make_unique<Tcp>(won); p->stop = stop; return p;
}

bool Listener::start(int port, std::function<void(std::unique_ptr<Pipe>)> came, string& problem) {
  startSockets(); close(); auto over = makeHalt(); vector<Sock> all;
  for (int family : {AF_INET, AF_INET6}) {
    Sock s = socket(family, SOCK_STREAM, 0); if (s == INVALID_SOCKET) { if (family == AF_INET) { problem = nameOfError(lastError()); return false; } continue; } int on = 1; sockaddr_in a{}; sockaddr_in6 b{}; a.sin_family = AF_INET; a.sin_port = htons((u16)port); a.sin_addr.s_addr = htonl(0x7F000001); b.sin6_family = AF_INET6; b.sin6_port = htons((u16)port); b.sin6_addr = in6addr_loopback;
#ifdef _WIN32
    setsockopt(s, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, (const char*)&on, sizeof on);
#else
    setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &on, sizeof on);
#endif
    if (family == AF_INET6) setsockopt(s, IPPROTO_IPV6, IPV6_V6ONLY, (const char*)&on, sizeof on);
    bool ok = bind(s, family == AF_INET ? (sockaddr*)&a : (sockaddr*)&b, family == AF_INET ? (socklen_t)sizeof a : (socklen_t)sizeof b) == 0 && listen(s, 64) == 0; if (!ok) { int e = lastError(); shut(s); if (family == AF_INET) { problem = e == InUse || e == Denied ? "EADDRINUSE" : nameOfError(e); return false; } continue; } // the first one is enough
    later(s); all.push_back(s);
  }
  over_ = over;
  std::thread([all, over, came] {
    auto busy = std::make_shared<std::atomic<int>>(0);
    while (!*over) {
      fd_set set; FD_ZERO(&set); Sock top = 0; for (Sock s : all) { FD_SET(s, &set); top = std::max(top, s); } timeval t{0, 500000}; if (select((int)top + 1, &set, nullptr, nullptr, &t) <= 0) continue;
      for (Sock s : all) if (FD_ISSET(s, &set)) { Sock c = accept(s, nullptr, nullptr); if (c == INVALID_SOCKET) continue; if (*busy >= 64) { shut(c); continue; } later(c); int on = 1; setsockopt(c, IPPROTO_TCP, TCP_NODELAY, (const char*)&on, sizeof on); auto p = new Tcp(c); p->stop = over; ++*busy; std::thread([p, came, busy] { came(std::unique_ptr<Pipe>(p)); --*busy; }).detach(); }
    }
    for (Sock s : all) shut(s);
  }).detach();
  return true;
}
void Listener::close() { if (over_) *over_ = true; over_ = nullptr; }

bool onlyOwnRoots = false;
const vector<Bytes>& ownRoots() {
  static vector<Bytes> all = [] { vector<Bytes> v; string t = assetText("roots.pem"); size_t at = 0; while ((at = t.find("-----BEGIN CERTIFICATE-----", at)) != string::npos) { at += 27; size_t e = t.find("-----END", at); if (e == string::npos) break; string b; for (char c : t.substr(at, e - at)) if (c > ' ') b += c; Bytes der; if (unbase64(b, der)) v.push_back(der); at = e; } return v; }();
  return all;
}

Url::Url(string_view t) {
  size_t a = t.find("://"); if (a == string::npos) return; scheme = lower(t.substr(0, a)); if (scheme != "http" && scheme != "https") return; t.remove_prefix(a + 3);
  size_t e = t.find_first_of("/?#"); string_view h = t.substr(0, e); path = e == string::npos ? "/" : string(t.substr(e)); size_t cutAt = path.find('#'); if (cutAt != string::npos) path.resize(cutAt); if (path.empty() || path[0] != '/') path = "/" + path;
  if (h.find('@') != string::npos) return; size_t c = h.rfind(':'); port = scheme == "https" ? 443 : 80; if (c != string::npos && h.find(']', c) == string::npos) { string_view p = h.substr(c + 1); if (!p.empty()) { if (!allDigits(p) || p.size() > 5) return; port = (int)toInt(p); } h = h.substr(0, c); }
  host = lower(h); ok = !host.empty() && port > 0 && port < 65536; for (char ch : host) if ((u8)ch <= 32 || strchr("/\\%<>\"", ch)) ok = false; for (char ch : path) if ((u8)ch <= 32) ok = false;
}
string Url::hostPort() const { bool usual = port == (scheme == "https" ? 443 : 80); return host + (usual ? "" : ":" + str(port)); }
string Url::origin() const { return scheme + "://" + hostPort(); }
