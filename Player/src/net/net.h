// Talking to servers: TCP, TLS (the system's own) and HTTP/1.1.
#pragma once
#include "base/base.h"
#include <atomic>

using Halt = std::shared_ptr<std::atomic<bool>>;
inline Halt makeHalt() { return std::make_shared<std::atomic<bool>>(false); }

// A way to somebody: read and write wait until `until` (ticksMs) or the stop.
struct Pipe {
  virtual ~Pipe() {}
  virtual int read(u8* to, size_t size, double until) = 0; // 0: closed, < 0: failed
  virtual bool write(const u8* from, size_t size, double until) = 0;
  virtual bool quiet() = 0; // nothing waits and it is still open
  Halt stop;
  string problem; // "ECONNRESET"
};
vector<string> ownAddresses(); // IPv4, of this PC
// Programs on this PC that ask us: on 127.0.0.1 and ::1, each on a thread of its own.
class Listener {
 public:
  ~Listener() { close(); }
  bool start(int port, std::function<void(std::unique_ptr<Pipe>)> came, string& problem);
  void close();
 private:
  Halt over_;
};
#ifdef _WIN32
std::unique_ptr<Pipe> tlsServed(std::unique_ptr<Pipe> tcp, double until, string& problem); // our side is the server's, with a certificate made for the moment
void forgetServedKey();
#endif
std::unique_ptr<Pipe> tcpTo(const string& host, int port, double until, const Halt& stop, string& problem);
// On top of it: TLS 1.2 or later, the certificate checked against the name.
std::unique_ptr<Pipe> tlsOver(std::unique_ptr<Pipe> tcp, const string& host, double until, string& problem);
const vector<Bytes>& ownRoots(); // the certificates we bring, DER
extern bool onlyOwnRoots; // for the checks

struct Url {
  string scheme, host, path; int port = 0; // path: with the query
  bool ok = false;
  Url() {}
  explicit Url(string_view text);
  string origin() const;
  string hostPort() const; // without the usual port
};

namespace http {
using Headers = vector<std::pair<string, string>>;
struct Answer {
  int status = 0;
  Headers headers;
  Bytes body;
  string problem;   // why there is no answer: "ECONNREFUSED"
  bool timedOut = false;
  string url;       // after redirects
  bool ok() const { return status >= 200 && status < 300; }
  string header(string_view name) const;
  Json json() const { return Json::parse(string_view((const char*)body.data(), body.size())); }
};
struct Ask {
  string method = "GET", url;
  Headers headers;
  Bytes body;
  double timeoutMs = 20000; // of the whole; of each silence when onData is there
  size_t most = 64u << 20;
  int redirects = 5;
  bool packed = true;       // takes gzip
  std::function<bool(const Answer&)> onHead;          // on the worker; false: no more
  std::function<bool(const u8*, size_t)> onData;      // on the worker, instead of body
  Halt stop;
};
Answer run(const Ask& a);
void go(Ask a, std::function<void(Answer&)> done); // done is on the window's thread
extern string agent; // User-Agent
}
