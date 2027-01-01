// TLS with Windows' own SChannel. On Windows 7 TLS 1.2 is there but off unless
// it is asked for by name, and its list of trusted roots may be years old: the
// roots we bring count too.
#include <winsock2.h>
#include "plat/win.h"
#include "net/net.h"
#define SECURITY_WIN32
#define SCHANNEL_USE_BLACKLISTS
#include <winternl.h>
#include <security.h>
#include <schannel.h>
#include <wincrypt.h>
#pragma comment(lib, "secur32")

#ifndef SP_PROT_TLS1_3_CLIENT
#define SP_PROT_TLS1_3_CLIENT 0x2000
#endif
namespace {
// One set of credentials for all connections: SChannel keeps the sessions in it.
CredHandle* credentials(string& problem) {
  static std::mutex lock; static CredHandle c; static bool have = false; std::lock_guard<std::mutex> g(lock); if (have) return &c; SECURITY_STATUS s = SEC_E_INTERNAL_ERROR; auto& v = windowsVersion();
  DWORD flags = SCH_CRED_NO_DEFAULT_CREDS | SCH_CRED_MANUAL_CRED_VALIDATION | SCH_USE_STRONG_CRYPTO;
  if (v.build >= 20348 && !onlyOwnRoots) { TLS_PARAMETERS p{}; p.grbitDisabledProtocols = (DWORD)~(SP_PROT_TLS1_2_CLIENT | SP_PROT_TLS1_3_CLIENT); SCH_CREDENTIALS n{}; n.dwVersion = SCH_CREDENTIALS_VERSION; n.dwFlags = flags; n.cTlsParameters = 1; n.pTlsParameters = &p; s = AcquireCredentialsHandleW(nullptr, (LPWSTR)UNISP_NAME_W, SECPKG_CRED_OUTBOUND, nullptr, &n, nullptr, nullptr, &c, nullptr); }
  if (s != SEC_E_OK) { SCHANNEL_CRED n{}; n.dwVersion = SCHANNEL_CRED_VERSION; n.grbitEnabledProtocols = SP_PROT_TLS1_2_CLIENT; n.dwFlags = v.major > 6 || (v.major == 6 && v.minor >= 2) ? flags : SCH_CRED_NO_DEFAULT_CREDS | SCH_CRED_MANUAL_CRED_VALIDATION; s = AcquireCredentialsHandleW(nullptr, (LPWSTR)UNISP_NAME_W, SECPKG_CRED_OUTBOUND, nullptr, &n, nullptr, nullptr, &c, nullptr); }
  if (s != SEC_E_OK) { problem = fmt("TLS 0x%08X", (unsigned)s); return nullptr; } have = true; return &c;
}

bool nameFits(PCCERT_CHAIN_CONTEXT chain, const string& host, DWORD ignore, DWORD& error) {
  auto name = wide(host); SSL_EXTRA_CERT_CHAIN_POLICY_PARA x{}; x.cbSize = sizeof x; x.dwAuthType = AUTHTYPE_SERVER; x.pwszServerName = &name[0]; x.fdwChecks = ignore; CERT_CHAIN_POLICY_PARA p{sizeof p}; p.pvExtraPolicyPara = &x; CERT_CHAIN_POLICY_STATUS st{sizeof st};
  if (!CertVerifyCertificateChainPolicy(CERT_CHAIN_POLICY_SSL, chain, &p, &st)) { error = GetLastError(); return false; } error = st.dwError; return st.dwError == 0;
}
// quick: without asking Windows Update for a root it does not know, which
// takes 15 s on a PC that cannot reach it.
PCCERT_CHAIN_CONTEXT chainOf(PCCERT_CONTEXT cert, HCERTSTORE more, bool quick) {
  LPSTR use[] = {(LPSTR)szOID_PKIX_KP_SERVER_AUTH}; CERT_CHAIN_PARA p{}; p.cbSize = sizeof p; p.RequestedUsage.dwType = USAGE_MATCH_TYPE_OR; p.RequestedUsage.Usage.cUsageIdentifier = 1; p.RequestedUsage.Usage.rgpszUsageIdentifier = use; PCCERT_CHAIN_CONTEXT c = nullptr;
  CertGetCertificateChain(nullptr, cert, nullptr, more, &p, quick ? CERT_CHAIN_CACHE_ONLY_URL_RETRIEVAL | CERT_CHAIN_DISABLE_AUTH_ROOT_AUTO_UPDATE : 0, nullptr, &c); return c;
}
bool trusted(PCCERT_CONTEXT cert, const string& host, string& problem) {
  DWORD error = 0; PCCERT_CHAIN_CONTEXT c = nullptr; bool ok = false; auto system = [&](bool quick) { auto* s = chainOf(cert, cert->hCertStore, quick); bool good = s && nameFits(s, host, 0, error); if (s) CertFreeCertificateChain(s); return good; }; if (!onlyOwnRoots && system(true)) return true;
  if (error == (DWORD)CERT_E_UNTRUSTEDROOT || error == (DWORD)CERT_E_CHAINING || !error) { // does it end in one of ours?
    static std::mutex lock; static HCERTSTORE ours = nullptr; HCERTSTORE all = CertOpenStore(CERT_STORE_PROV_COLLECTION, 0, 0, 0, nullptr);
    { std::lock_guard<std::mutex> g(lock); if (!ours) { ours = CertOpenStore(CERT_STORE_PROV_MEMORY, 0, 0, 0, nullptr); for (auto& r : ownRoots()) CertAddEncodedCertificateToStore(ours, X509_ASN_ENCODING, r.data(), (DWORD)r.size(), CERT_STORE_ADD_ALWAYS, nullptr); } }
    CertAddStoreToCollection(all, cert->hCertStore, 0, 1); CertAddStoreToCollection(all, ours, 0, 0); c = chainOf(cert, all, true);
    if (c && c->cChain && c->rgpChain[0]->cElement) {
      auto* chain = c->rgpChain[0]; auto* root = chain->rgpElement[chain->cElement - 1]->pCertContext; bool known = false; for (auto& r : ownRoots()) if (r.size() == root->cbCertEncoded && !memcmp(r.data(), root->pbCertEncoded, r.size())) known = true;
      DWORD wrong = c->TrustStatus.dwErrorStatus & ~(CERT_TRUST_IS_UNTRUSTED_ROOT | CERT_TRUST_REVOCATION_STATUS_UNKNOWN | CERT_TRUST_IS_OFFLINE_REVOCATION); ok = known && !wrong && nameFits(c, host, 0x100 /* SECURITY_FLAG_IGNORE_UNKNOWN_CA */, error);
    }
    if (c) CertFreeCertificateChain(c); CertCloseStore(all, 0); if (ok) return true; if (!onlyOwnRoots && system(false)) return true;
  }
  if (!error) error = (DWORD)CERT_E_UNTRUSTEDROOT; problem = error == (DWORD)CERT_E_CN_NO_MATCH ? "CERT_WRONG_NAME" : error == (DWORD)CERT_E_EXPIRED ? "CERT_HAS_EXPIRED" : error == (DWORD)CERT_E_UNTRUSTEDROOT || error == (DWORD)CERT_E_CHAINING ? "CERT_UNTRUSTED" : fmt("CERT 0x%08X", (unsigned)error); return false;
}

struct Tls : Pipe {
  std::unique_ptr<Pipe> tcp; CtxtHandle ctx{}; bool have = false; SecPkgContext_StreamSizes sizes{}; Bytes in; size_t got = 0; Bytes plain; size_t at = 0; bool over = false, served = false; string host;
  ~Tls() override { if (have) DeleteSecurityContext(&ctx); }
  bool quiet() override { return !over && got == 0 && at >= plain.size() && tcp->quiet(); }
  bool more(double until) { tcp->stop = stop; if (in.size() < got + 16384) in.resize(got + 32768); int n = tcp->read(in.data() + got, in.size() - got, until); if (n <= 0) { problem = n < 0 ? tcp->problem : ""; return false; } got += n; return true; }
  bool send(SecBuffer& b, double until) { bool ok = true; if (b.pvBuffer && b.cbBuffer) { tcp->stop = stop; ok = tcp->write((const u8*)b.pvBuffer, b.cbBuffer, until); if (!ok) problem = tcp->problem; } if (b.pvBuffer) FreeContextBuffer(b.pvBuffer); b.pvBuffer = nullptr; b.cbBuffer = 0; return ok; }
  bool shake(double until, bool again) {
    auto* cred = credentials(problem); if (!cred) return false; auto name = wide(host); DWORD want = ISC_REQ_SEQUENCE_DETECT | ISC_REQ_REPLAY_DETECT | ISC_REQ_CONFIDENTIALITY | ISC_REQ_ALLOCATE_MEMORY | ISC_REQ_STREAM | ISC_REQ_MANUAL_CRED_VALIDATION, is = 0; bool read = again;
    for (;;) {
      if (have && !got && !again && !more(until)) { if (problem.empty()) problem = "ECONNRESET"; return false; }
      SecBuffer ib[2] = {{(ULONG)got, SECBUFFER_TOKEN, in.data()}, {0, SECBUFFER_EMPTY, nullptr}}, ob[2] = {{0, SECBUFFER_TOKEN, nullptr}, {0, SECBUFFER_ALERT, nullptr}}; SecBufferDesc id{SECBUFFER_VERSION, 2, ib}, od{SECBUFFER_VERSION, 2, ob};
      SECURITY_STATUS s = InitializeSecurityContextW(cred, have ? &ctx : nullptr, &name[0], want, 0, 0, have ? &id : nullptr, 0, &ctx, &od, &is, nullptr); bool first = !have; have = true; again = false;
      if (s == SEC_E_INCOMPLETE_MESSAGE) { if (!more(until)) { if (problem.empty()) problem = "ECONNRESET"; return false; } continue; }
      if (ob[1].pvBuffer) FreeContextBuffer(ob[1].pvBuffer); if (!send(ob[0], until)) return false;
      if (s == SEC_I_INCOMPLETE_CREDENTIALS) continue; // it asks for a certificate of ours: none
      if (s != SEC_E_OK && s != SEC_I_CONTINUE_NEEDED) { problem = s == SEC_E_ALGORITHM_MISMATCH || s == SEC_E_ILLEGAL_MESSAGE ? "TLS: no common cipher" : fmt("TLS 0x%08X", (unsigned)s); return false; }
      if (!first) { if (ib[1].BufferType == SECBUFFER_EXTRA && ib[1].cbBuffer) { memmove(in.data(), in.data() + (got - ib[1].cbBuffer), ib[1].cbBuffer); got = ib[1].cbBuffer; } else got = 0; }
      if (s == SEC_E_OK) break;
    }
    (void)read; QueryContextAttributesW(&ctx, SECPKG_ATTR_STREAM_SIZES, &sizes); return true;
  }
  // The same from the other end. Only for programs on this PC, so old ones may
  // use TLS 1.0 (Studio on Windows 7 does).
  bool answer(CredHandle* cred, double until) {
    DWORD want = ASC_REQ_SEQUENCE_DETECT | ASC_REQ_REPLAY_DETECT | ASC_REQ_CONFIDENTIALITY | ASC_REQ_ALLOCATE_MEMORY | ASC_REQ_STREAM, is = 0; served = true;
    for (;;) {
      if (!got && !more(until)) { if (problem.empty()) problem = "ECONNRESET"; return false; }
      SecBuffer ib[2] = {{(ULONG)got, SECBUFFER_TOKEN, in.data()}, {0, SECBUFFER_EMPTY, nullptr}}, ob[1] = {{0, SECBUFFER_TOKEN, nullptr}}; SecBufferDesc id{SECBUFFER_VERSION, 2, ib}, od{SECBUFFER_VERSION, 1, ob};
      SECURITY_STATUS s = AcceptSecurityContext(cred, have ? &ctx : nullptr, &id, want, 0, &ctx, &od, &is, nullptr); if (s == SEC_E_INCOMPLETE_MESSAGE) { if (!more(until)) { if (problem.empty()) problem = "ECONNRESET"; return false; } continue; } have = true;
      if (!send(ob[0], until)) return false; if (s != SEC_E_OK && s != SEC_I_CONTINUE_NEEDED) { problem = fmt("TLS 0x%08X", (unsigned)s); return false; }
      if (ib[1].BufferType == SECBUFFER_EXTRA && ib[1].cbBuffer) { memmove(in.data(), in.data() + (got - ib[1].cbBuffer), ib[1].cbBuffer); got = ib[1].cbBuffer; } else got = 0; if (s == SEC_E_OK) break;
    }
    QueryContextAttributesW(&ctx, SECPKG_ATTR_STREAM_SIZES, &sizes); return true;
  }
  int read(u8* to, size_t size, double until) override {
    for (;;) {
      if (at < plain.size()) { size_t n = std::min(size, plain.size() - at); memcpy(to, plain.data() + at, n); at += n; return (int)n; } if (over) return 0;
      if (got) {
        SecBuffer b[4] = {{(ULONG)got, SECBUFFER_DATA, in.data()}, {0, SECBUFFER_EMPTY, nullptr}, {0, SECBUFFER_EMPTY, nullptr}, {0, SECBUFFER_EMPTY, nullptr}}; SecBufferDesc d{SECBUFFER_VERSION, 4, b}; SECURITY_STATUS s = DecryptMessage(&ctx, &d, 0, nullptr);
        if (s == SEC_E_OK || s == SEC_I_RENEGOTIATE || s == SEC_I_CONTEXT_EXPIRED) {
          plain.clear(); at = 0; SecBuffer* extra = nullptr; for (auto& x : b) { if (x.BufferType == SECBUFFER_DATA && x.cbBuffer) plain.assign((u8*)x.pvBuffer, (u8*)x.pvBuffer + x.cbBuffer); if (x.BufferType == SECBUFFER_EXTRA) extra = &x; }
          if (extra && extra->cbBuffer) { memmove(in.data(), extra->pvBuffer, extra->cbBuffer); got = extra->cbBuffer; } else got = 0;
          if (s == SEC_I_CONTEXT_EXPIRED) { over = true; continue; } if (s == SEC_I_RENEGOTIATE && (served || !shake(until, true))) return -1; continue; // TLS 1.3 sends tickets this way
        }
        if (s != SEC_E_INCOMPLETE_MESSAGE) { problem = fmt("TLS 0x%08X", (unsigned)s); return -1; }
      }
      if (!more(until)) { if (!problem.empty()) return -1; over = true; return 0; }
    }
  }
  bool write(const u8* from, size_t size, double until) override {
    Bytes b(sizes.cbHeader + sizes.cbMaximumMessage + sizes.cbTrailer);
    while (size) { size_t n = std::min<size_t>(size, sizes.cbMaximumMessage); memcpy(b.data() + sizes.cbHeader, from, n); SecBuffer x[4] = {{sizes.cbHeader, SECBUFFER_STREAM_HEADER, b.data()}, {(ULONG)n, SECBUFFER_DATA, b.data() + sizes.cbHeader}, {sizes.cbTrailer, SECBUFFER_STREAM_TRAILER, b.data() + sizes.cbHeader + n}, {0, SECBUFFER_EMPTY, nullptr}}; SecBufferDesc d{SECBUFFER_VERSION, 4, x};
      SECURITY_STATUS s = EncryptMessage(&ctx, 0, &d, 0); if (s != SEC_E_OK) { problem = fmt("TLS 0x%08X", (unsigned)s); return false; } tcp->stop = stop; if (!tcp->write(b.data(), x[0].cbBuffer + x[1].cbBuffer + x[2].cbBuffer, until)) { problem = tcp->problem; return false; } from += n; size -= n; }
    return true;
  }
};
}

std::unique_ptr<Pipe> tlsOver(std::unique_ptr<Pipe> tcp, const string& host, double until, string& problem) {
  auto t = std::make_unique<Tls>(); t->stop = tcp->stop; t->host = host; t->tcp = std::move(tcp); if (!t->shake(until, false)) { problem = t->problem; return nullptr; }
  PCCERT_CONTEXT cert = nullptr; if (QueryContextAttributesW(&t->ctx, SECPKG_ATTR_REMOTE_CERT_CONTEXT, &cert) != SEC_E_OK || !cert) { problem = "CERT_MISSING"; return nullptr; } bool ok = trusted(cert, host, problem); CertFreeCertificateContext(cert); if (!ok) return nullptr; return t;
}

// A key and a certificate nobody has to trust: Studio takes any. SChannel
// wants the key in a container with a name; it goes when Studio closes.
static std::mutex servedLock; static CredHandle servedCred; static bool servedHave = false; static const wchar_t SERVED[] = L"Radon Studio link";
void forgetServedKey() { std::lock_guard<std::mutex> g(servedLock); if (servedHave) FreeCredentialsHandle(&servedCred); servedHave = false; HCRYPTPROV p; CryptAcquireContextW(&p, SERVED, MS_ENH_RSA_AES_PROV_W, PROV_RSA_AES, CRYPT_DELETEKEYSET | CRYPT_SILENT); }
static CredHandle* servedCredentials(string& problem) {
  forgetServedKey(); std::lock_guard<std::mutex> g(servedLock); HCRYPTPROV p = 0; HCRYPTKEY key = 0; auto failed = [&](const char* what) { problem = fmt("%s 0x%08X", what, (unsigned)GetLastError()); if (key) CryptDestroyKey(key); if (p) CryptReleaseContext(p, 0); return (CredHandle*)nullptr; };
  if (!CryptAcquireContextW(&p, SERVED, MS_ENH_RSA_AES_PROV_W, PROV_RSA_AES, CRYPT_NEWKEYSET | CRYPT_SILENT) || !CryptGenKey(p, AT_KEYEXCHANGE, 2048u << 16, &key)) return failed("key");
  BYTE name[128]; DWORD size = sizeof name; if (!CertStrToNameW(X509_ASN_ENCODING, L"CN=localhost", CERT_X500_NAME_STR, nullptr, name, &size, nullptr)) return failed("name"); CERT_NAME_BLOB subject{size, name};
  CRYPT_KEY_PROV_INFO info{}; info.pwszContainerName = (LPWSTR)SERVED; info.pwszProvName = (LPWSTR)MS_ENH_RSA_AES_PROV_W; info.dwProvType = PROV_RSA_AES; info.dwKeySpec = AT_KEYEXCHANGE; CRYPT_ALGORITHM_IDENTIFIER sign{}; sign.pszObjId = (LPSTR)szOID_RSA_SHA256RSA; SYSTEMTIME from, to; GetSystemTime(&from); from.wYear--; if (from.wMonth == 2 && from.wDay == 29) from.wDay = 28; to = from; to.wYear += 10; if (to.wMonth == 2 && to.wDay == 29) to.wDay = 28;
  PCCERT_CONTEXT cert = CertCreateSelfSignCertificate(p, &subject, 0, &info, &sign, &from, &to, nullptr); if (!cert) return failed("certificate"); CryptDestroyKey(key); key = 0; CryptReleaseContext(p, 0); p = 0;
  SCHANNEL_CRED n{}; n.dwVersion = SCHANNEL_CRED_VERSION; n.cCreds = 1; n.paCred = &cert; n.grbitEnabledProtocols = SP_PROT_TLS1_0_SERVER | SP_PROT_TLS1_1_SERVER | SP_PROT_TLS1_2_SERVER; n.dwFlags = SCH_CRED_NO_SYSTEM_MAPPER; SECURITY_STATUS s = AcquireCredentialsHandleW(nullptr, (LPWSTR)UNISP_NAME_W, SECPKG_CRED_INBOUND, nullptr, &n, nullptr, nullptr, &servedCred, nullptr); CertFreeCertificateContext(cert);
  if (s != SEC_E_OK) { problem = fmt("TLS 0x%08X", (unsigned)s); return nullptr; } servedHave = true; return &servedCred;
}
std::unique_ptr<Pipe> tlsServed(std::unique_ptr<Pipe> tcp, double until, string& problem) {
  CredHandle* cred; { static std::mutex once; std::lock_guard<std::mutex> g(once); cred = servedHave ? &servedCred : servedCredentials(problem); } if (!cred) return nullptr;
  auto t = std::make_unique<Tls>(); t->stop = tcp->stop; t->tcp = std::move(tcp); if (!t->answer(cred, until)) { problem = t->problem; return nullptr; } return t;
}
