// TLS with the system's own OpenSSL, 1.1 or 3, whichever is there. It is
// loaded when it is first needed, so one program runs with both.
#include "net/net.h"
#include <dlfcn.h>
#include <mutex>

namespace {
struct Ssl { // only what both versions have under the same name
  void* ssl = nullptr; void* crypto = nullptr;
  const void* (*TLS_client_method)(); void* (*SSL_CTX_new)(const void*); long (*SSL_CTX_ctrl)(void*, int, long, void*); int (*SSL_CTX_set_default_verify_paths)(void*); void* (*SSL_CTX_get_cert_store)(const void*); void (*SSL_CTX_set_verify)(void*, int, void*); int (*SSL_CTX_set_cipher_list)(void*, const char*);
  void* (*SSL_new)(void*); void (*SSL_free)(void*); long (*SSL_ctrl)(void*, int, long, void*); int (*SSL_set1_host)(void*, const char*); void (*SSL_set_connect_state)(void*); void (*SSL_set_bio)(void*, void*, void*); int (*SSL_do_handshake)(void*); int (*SSL_read)(void*, void*, int); int (*SSL_write)(void*, const void*, int); int (*SSL_get_error)(const void*, int); long (*SSL_get_verify_result)(const void*); int (*SSL_pending)(const void*); int (*SSL_shutdown)(void*);
  void* (*BIO_new)(const void*); const void* (*BIO_s_mem)(); int (*BIO_read)(void*, void*, int); int (*BIO_write)(void*, const void*, int); size_t (*BIO_ctrl_pending)(void*); long (*BIO_ctrl)(void*, int, long, void*);
  void* (*d2i_X509)(void**, const unsigned char**, long); void (*X509_free)(void*); int (*X509_STORE_add_cert)(void*, void*); unsigned long (*ERR_get_error)(); void (*ERR_clear_error)(); void (*ERR_error_string_n)(unsigned long, char*, size_t);
  bool ok = false;
};
const Ssl& lib() {
  static Ssl s = [] {
    Ssl x; for (auto v : {"3", "1.1"}) { x.ssl = dlopen((string("libssl.so.") + v).c_str(), RTLD_NOW | RTLD_LOCAL); x.crypto = x.ssl ? dlopen((string("libcrypto.so.") + v).c_str(), RTLD_NOW | RTLD_LOCAL) : nullptr; if (x.crypto) break; x.ssl = nullptr; } if (!x.crypto) return x; bool all = true;
    auto get = [&](void* from, const char* name, auto& to) { to = (typename std::remove_reference<decltype(to)>::type)dlsym(from, name); if (!to) all = false; };
#define S(n) get(x.ssl, #n, x.n);
#define C(n) get(x.crypto, #n, x.n);
    S(TLS_client_method) S(SSL_CTX_new) S(SSL_CTX_ctrl) S(SSL_CTX_set_default_verify_paths) S(SSL_CTX_get_cert_store) S(SSL_CTX_set_verify) S(SSL_CTX_set_cipher_list) S(SSL_new) S(SSL_free) S(SSL_ctrl) S(SSL_set1_host) S(SSL_set_connect_state) S(SSL_set_bio) S(SSL_do_handshake) S(SSL_read) S(SSL_write) S(SSL_get_error) S(SSL_get_verify_result) S(SSL_pending) S(SSL_shutdown)
    C(BIO_new) C(BIO_s_mem) C(BIO_read) C(BIO_write) C(BIO_ctrl_pending) C(BIO_ctrl) C(d2i_X509) C(X509_free) C(X509_STORE_add_cert) C(ERR_get_error) C(ERR_clear_error) C(ERR_error_string_n)
#undef S
#undef C
    x.ok = all; return x;
  }();
  return s;
}
// One context for all: the system's trusted roots, and ours.
void* context(string& problem) {
  static std::mutex lock; static void* c = nullptr; static bool own = false; std::lock_guard<std::mutex> g(lock); auto& l = lib(); if (!l.ok) { problem = "no OpenSSL (libssl.so.3 or libssl.so.1.1)"; return nullptr; } if (c && own == onlyOwnRoots) return c;
  void* n = l.SSL_CTX_new(l.TLS_client_method()); if (!n) { problem = "TLS did not start"; return nullptr; } l.SSL_CTX_ctrl(n, 123 /* SET_MIN_PROTO_VERSION */, 0x0303, nullptr); l.SSL_CTX_set_cipher_list(n, "HIGH:!aNULL:!MD5:!RC4:!3DES"); if (!onlyOwnRoots) l.SSL_CTX_set_default_verify_paths(n);
  void* store = l.SSL_CTX_get_cert_store(n); for (auto& r : ownRoots()) { const unsigned char* p = r.data(); if (void* x = l.d2i_X509(nullptr, &p, (long)r.size())) { l.X509_STORE_add_cert(store, x); l.X509_free(x); } } l.ERR_clear_error(); l.SSL_CTX_set_verify(n, 1 /* PEER */, nullptr); own = onlyOwnRoots; c = n; return c; // an old one stays: others may still use it
}
struct Tls : Pipe {
  std::unique_ptr<Pipe> tcp; void* s = nullptr; void* in = nullptr; void* out = nullptr; bool over = false;
  ~Tls() override { if (s) lib().SSL_free(s); }
  bool quiet() override { auto& l = lib(); return !over && !l.SSL_pending(s) && !l.BIO_ctrl_pending(in) && tcp->quiet(); }
  bool flush(double until) { auto& l = lib(); u8 b[16384]; tcp->stop = stop; while (l.BIO_ctrl_pending(out)) { int n = l.BIO_read(out, b, sizeof b); if (n <= 0) break; if (!tcp->write(b, (size_t)n, until)) { problem = tcp->problem; return false; } } return true; }
  int more(double until) { u8 b[16384]; tcp->stop = stop; int n = tcp->read(b, sizeof b, until); if (n > 0) lib().BIO_write(in, b, n); else problem = n < 0 ? tcp->problem : ""; return n; }
  string why(int kind) {
    auto& l = lib(); long v = l.SSL_get_verify_result(s); if (v == 10 || v == 9) return "CERT_HAS_EXPIRED"; if (v == 62 || v == 64) return "CERT_WRONG_NAME"; if (v == 18 || v == 19 || v == 20 || v == 21 || v == 2 || v == 27) return "CERT_UNTRUSTED"; if (v) return "CERT " + str((int)v);
    if (unsigned long e = l.ERR_get_error()) { char t[200]; l.ERR_error_string_n(e, t, sizeof t); return string("TLS ") + t; } return "TLS " + str(kind);
  }
  bool shake(const string& host, double until) {
    auto& l = lib(); void* c = context(problem); if (!c) return false; s = l.SSL_new(c); in = l.BIO_new(l.BIO_s_mem()); out = l.BIO_new(l.BIO_s_mem()); l.BIO_ctrl(in, 130 /* SET_MEM_EOF_RETURN */, -1, nullptr); l.BIO_ctrl(out, 130, -1, nullptr); l.SSL_set_bio(s, in, out);
    bool number = !host.empty() && host.find_first_not_of("0123456789.") == string::npos; if (!number) l.SSL_ctrl(s, 55 /* SET_TLSEXT_HOSTNAME */, 0, (void*)host.c_str()); l.SSL_set1_host(s, host.c_str()); l.SSL_set_connect_state(s);
    for (;;) { l.ERR_clear_error(); int r = l.SSL_do_handshake(s); string was = r == 1 ? "" : "?"; int kind = r == 1 ? 0 : l.SSL_get_error(s, r); string say = kind == 1 || kind == 5 ? why(kind) : ""; if (!flush(until) && say.empty()) return false; if (r == 1) return true; if (kind != 2) { problem = say.empty() ? why(kind) : say; return false; } if (more(until) <= 0) { if (problem.empty()) problem = "ECONNRESET"; return false; } }
  }
  int read(u8* to, size_t size, double until) override {
    auto& l = lib(); if (over) return 0; for (;;) { l.ERR_clear_error(); int n = l.SSL_read(s, to, (int)std::min<size_t>(size, 1 << 20)); if (n > 0) return n; int kind = l.SSL_get_error(s, n); if (kind == 6) { over = true; return 0; } if (kind != 2) { over = true; problem = why(kind); return -1; } if (!flush(until)) return -1; int m = more(until); if (m == 0) { over = true; return 0; } if (m < 0) return -1; }
  }
  bool write(const u8* from, size_t size, double until) override {
    auto& l = lib(); while (size) { l.ERR_clear_error(); int n = l.SSL_write(s, from, (int)std::min<size_t>(size, 16384)); if (n > 0) { from += n; size -= (size_t)n; if (!flush(until)) return false; continue; } int kind = l.SSL_get_error(s, n); if (kind != 2) { problem = why(kind); return false; } if (!flush(until) || more(until) <= 0) { if (problem.empty()) problem = "ECONNRESET"; return false; } } return true;
  }
};
}
std::unique_ptr<Pipe> tlsOver(std::unique_ptr<Pipe> tcp, const string& host, double until, string& problem) {
  auto t = std::make_unique<Tls>(); t->stop = tcp->stop; t->tcp = std::move(tcp); if (!t->shake(host, until)) { problem = t->problem; return nullptr; } return t;
}
