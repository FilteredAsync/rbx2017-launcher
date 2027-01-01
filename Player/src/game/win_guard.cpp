#include "game/win_guard.h"
#include "base/pack.h"
#include <softpub.h>
#include <wintrust.h>
#include <mscat.h>
#include <sddl.h>
#include <aclapi.h>
#include <psapi.h>
#include <array>
#include <map>
#include <set>

namespace guard {
constexpr u32 PART = 0x40000, BIG_BLOCK = 64 * 1024, END = 0xFFFE0000u;
constexpr int OWN_CHANGES = 8; // bytes of its own code the 2017 game fills in when it starts (it is 4)
template <class F> static F ntdll(const char* name) { return (F)(void*)GetProcAddress(GetModuleHandleW(L"ntdll.dll"), name); }

string reason(const Finding& f) {
  if (f.kind == "dll") return "The game closed because another program was inside it: " + (f.file.empty() ? string("an unknown DLL") : files::nameOf(f.file)) + ". Close that program and play again.";
  if (f.kind == "debugger") return "The game closed because a debugger was attached to it.";
  return "The game closed because a program was changing it. Close any cheats and play again.";
}

// --- who may open it -----------------------------------------------------------------------
string lockList() {
  Handle token; HANDLE t = nullptr; if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &t)) return ""; token = Handle(t); u8 buffer[256]; DWORD n = 0; if (!GetTokenInformation(t, TokenUser, buffer, sizeof buffer, &n)) return "";
  LPWSTR s = nullptr; if (!ConvertSidToStringSidW(((TOKEN_USER*)buffer)->User.Sid, &s)) return ""; string me = narrow(s); LocalFree(s);
  return "D:P(A;;0x1FFFFF;;;SY)(A;;0x101001;;;BA)(A;;0x101411;;;" + me + ")(A;;0x1000;;;OW)";
}
string threadList() {
  string l = lockList(); size_t a = l.rfind(";;;S-"); if (a == string::npos) return ""; string me = l.substr(a + 3, l.find(')', a) - a - 3); return "D:P(A;;0x1FFFFF;;;SY)(A;;0x100840;;;BA)(A;;0x100840;;;" + me + ")(A;;0x800;;;OW)"; // looked at, never stopped
}
bool lockProcess(HANDLE process, string& problem) {
  PSECURITY_DESCRIPTOR sd = nullptr; string list = lockList(); if (list.empty() || !ConvertStringSecurityDescriptorToSecurityDescriptorW(wide(list).c_str(), SDDL_REVISION_1, &sd, nullptr)) { problem = "list " + str((long long)GetLastError()); return false; }
  bool ok = SetKernelObjectSecurity(process, DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION, sd) != FALSE; if (!ok) problem = "lock " + str((long long)GetLastError()); LocalFree(sd); return ok;
}
int lockState(HANDLE process) {
  u8 buffer[2048]; DWORD n = 0; if (!GetKernelObjectSecurity(process, DACL_SECURITY_INFORMATION, buffer, sizeof buffer, &n)) return -1; BOOL there = FALSE, preset = FALSE; PACL acl = nullptr; if (!GetSecurityDescriptorDacl(buffer, &there, &acl, &preset)) return -1; if (!there || !acl) return 0;
  PSID me = nullptr; u8 token[256]; HANDLE t = nullptr; if (OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &t)) { DWORD k; if (GetTokenInformation(t, TokenUser, token, sizeof token, &k)) me = ((TOKEN_USER*)token)->User.Sid; CloseHandle(t); } if (!me) return -1;
  for (DWORD i = 0; i < acl->AceCount; i++) { ACE_HEADER* h; if (!GetAce(acl, i, (void**)&h)) return -1; if (h->AceType != ACCESS_ALLOWED_ACE_TYPE) continue; auto* a = (ACCESS_ALLOWED_ACE*)h; PSID who = &a->SidStart; if (IsWellKnownSid(who, WinLocalSystemSid)) continue; if (a->Mask & (PROCESS_VM_WRITE | PROCESS_VM_OPERATION | PROCESS_CREATE_THREAD | PROCESS_DUP_HANDLE | WRITE_DAC | WRITE_OWNER)) return 0; }
  return 1;
}

// --- a program's code ----------------------------------------------------------------------
u64 Code::sum(const u8* p, size_t n) const { u64 s = seed_, v; size_t i = 0; for (; i + 8 <= n; i += 8) { memcpy(&v, p + i, 8); s = (s ^ v) * 0x9E3779B97F4A7C15ull; s ^= s >> 29; } if (i < n) { v = 0; memcpy(&v, p + i, n - i); s = (s ^ v) * 0x9E3779B97F4A7C15ull; s ^= s >> 29; } return s; }
// The code section from the file, moved to where Windows put the program.
bool Code::own(Bytes& out) {
  Bytes f; if (!files::read(exe_, f) || f.size() < 0x200) return false; auto u16at = [&](size_t i) { return i + 2 <= f.size() ? (u32)f[i] | (u32)f[i + 1] << 8 : 0; }; auto u32at = [&](size_t i) { return i + 4 <= f.size() ? u16at(i) | u16at(i + 2) << 16 : 0; };
  size_t pe = u32at(0x3c); if (u32at(pe) != 0x4550 || u16at(pe + 24) != 0x10b) return false; u32 sections = u16at(pe + 6); size_t table = pe + 24 + u16at(pe + 20); u32 moved = base_ - u32at(pe + 24 + 28), first = u32at(table + 12); size_t size = std::min(u32at(table + 8), u32at(table + 16)), raw = u32at(table + 20); if (raw + size > f.size()) return false;
  out.assign(f.begin() + raw, f.begin() + raw + size); at_ = base_ + first; u32 reloc = u32at(pe + 24 + 136); i64 left = u32at(pe + 24 + 140); size_t from = 0;
  for (u32 i = 0; i < sections; i++) { u32 start = u32at(table + i * 40 + 12); if (reloc >= start && reloc < start + u32at(table + i * 40 + 16)) from = reloc - start + u32at(table + i * 40 + 20); }
  while (from && left > 8) { u32 page = u32at(from), length = u32at(from + 4); if (length < 8 || from + length > f.size()) break; for (u32 i = 8; i + 2 <= length; i += 2) { u32 e = u16at(from + i); i64 where = (i64)page + (e & 0xfff) - first; if (e >> 12 != 3 || where < 0 || where + 4 > (i64)size) continue; u32 v; memcpy(&v, &out[(size_t)where], 4); v += moved; memcpy(&out[(size_t)where], &v, 4); } from += length; left -= length; }
  return true;
}
bool Code::learn(const string& exe, u32 base) {
  exe_ = exe; base_ = base; sums_.clear(); parts_.clear(); if (!seed_) seed_ = randomNumber() | 1; Bytes code; if (!own(code) || code.empty()) return false; size_ = code.size(); for (size_t at = 0; at < size_; at += PART) sums_.push_back(sum(&code[at], std::min<size_t>(PART, size_ - at))); return true;
}
int Code::changed(HANDLE process, string& where) {
  int count = 0; where = ""; Bytes now(PART), all;
  for (u32 at = 0; at < size_; at += PART) {
    size_t n = std::min<size_t>(PART, size_ - at); SIZE_T got = 0; if (!ReadProcessMemory(process, (void*)(uintptr_t)(at_ + at), now.data(), n, &got) || got != n) return -1;
    if (sum(now.data(), n) == sums_[at / PART]) continue;
    auto right = parts_.find(at); if (right == parts_.end()) { if (all.empty() && !own(all)) return -1; if (all.size() != size_) return -1; right = parts_.emplace(at, Bytes(all.begin() + at, all.begin() + at + n)).first; }
    for (size_t i = 0; i < n; i++) if (now[i] != right->second[i]) { if (++count <= 8) where += (where.empty() ? "" : " ") + fmt("%X", at_ - base_ + at + (u32)i); }
  }
  return count;
}

// --- signatures ----------------------------------------------------------------------------
static string signerOf(HANDLE state) {
  auto* data = WTHelperProvDataFromStateData(state); auto* signer = data ? WTHelperGetProvSignerFromChain(data, 0, FALSE, 0) : nullptr; auto* cert = signer ? WTHelperGetProvCertFromChain(signer, 0) : nullptr; if (!cert || !cert->pCert) return ""; wchar_t name[256];
  return CertGetNameStringW(cert->pCert, CERT_NAME_SIMPLE_DISPLAY_TYPE, 0, nullptr, name, 256) > 1 ? narrow(name) : "";
}
static Signed verify(WINTRUST_DATA& d) {
  d.cbStruct = sizeof d; d.dwUIChoice = WTD_UI_NONE; d.fdwRevocationChecks = WTD_REVOKE_NONE; d.dwStateAction = WTD_STATEACTION_VERIFY; d.dwProvFlags = WTD_CACHE_ONLY_URL_RETRIEVAL | WTD_REVOCATION_CHECK_NONE; GUID what = WINTRUST_ACTION_GENERIC_VERIFY_V2;
  Signed s; LONG r = WinVerifyTrust((HWND)INVALID_HANDLE_VALUE, &what, &d); s.code = (u32)r; if (r != TRUST_E_NOSIGNATURE) s.by = signerOf(d.hWVTStateData); s.state = r == 0 ? Signed::Valid : r == (LONG)TRUST_E_NOSIGNATURE || r == (LONG)TRUST_E_SUBJECT_FORM_UNKNOWN || r == (LONG)TRUST_E_PROVIDER_UNKNOWN ? Signed::None : r == (LONG)CERT_E_UNTRUSTEDROOT || r == (LONG)CERT_E_CHAINING || r == (LONG)CERT_E_UNTRUSTEDCA ? Signed::Untrusted : Signed::Bad;
  d.dwStateAction = WTD_STATEACTION_CLOSE; WinVerifyTrust((HWND)INVALID_HANDLE_VALUE, &what, &d); return s;
}
struct Catalog : WINTRUST_CATALOG_INFO { HCATADMIN admin; }; // as Windows 8 has it
Signed signatureOf(const string& file) {
  auto w = longPath(file); WINTRUST_FILE_INFO f{sizeof f}; f.pcwszFilePath = w.c_str(); WINTRUST_DATA d{}; d.dwUnionChoice = WTD_CHOICE_FILE; d.pFile = &f; Signed s = verify(d); if (s.state != Signed::None) return s;
  // Windows' own files and many drivers are signed in a list apart.
  HANDLE h = CreateFileW(w.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0, nullptr); if (h == INVALID_HANDLE_VALUE) return s; Handle hold(h);
  static auto open2 = (BOOL(WINAPI*)(HCATADMIN*, const GUID*, PCWSTR, PCCERT_STRONG_SIGN_PARA, DWORD))GetProcAddress(LoadLibraryW(L"wintrust.dll"), "CryptCATAdminAcquireContext2"); static auto hash2 = (BOOL(WINAPI*)(HCATADMIN, HANDLE, DWORD*, BYTE*, DWORD))GetProcAddress(GetModuleHandleW(L"wintrust.dll"), "CryptCATAdminCalcHashFromFileHandle2");
  for (int sha256 = open2 && hash2 ? 1 : 0; sha256 >= 0; sha256--) {
    HCATADMIN admin = nullptr; if (!(open2 && hash2 ? open2(&admin, nullptr, sha256 ? L"SHA256" : L"SHA1", nullptr, 0) : CryptCATAdminAcquireContext(&admin, nullptr, 0))) continue; BYTE hash[64]; DWORD n = sizeof hash; SetFilePointer(h, 0, nullptr, FILE_BEGIN); bool got = (open2 && hash2 ? hash2(admin, h, &n, hash, 0) : CryptCATAdminCalcHashFromFileHandle(h, &n, hash, 0)) != FALSE; HCATINFO cat = got ? CryptCATAdminEnumCatalogFromHash(admin, hash, n, 0, nullptr) : nullptr;
    if (cat) { CATALOG_INFO info{sizeof info}; if (CryptCATCatalogInfoFromContext(cat, &info, 0)) { auto tag = wide(upper(hex(hash, n))); Catalog c{}; c.cbStruct = open2 ? sizeof(Catalog) : sizeof(WINTRUST_CATALOG_INFO); c.pcwszCatalogFilePath = info.wszCatalogFile; c.pcwszMemberTag = tag.c_str(); c.pcwszMemberFilePath = w.c_str(); c.hMemberFile = h; c.pbCalculatedFileHash = hash; c.cbCalculatedFileHash = n; c.admin = admin; WINTRUST_DATA e{}; e.dwUnionChoice = WTD_CHOICE_CATALOG; e.pCatalog = &c; s = verify(e); } CryptCATAdminReleaseCatalogContext(admin, cat, 0); }
    CryptCATAdminReleaseContext(admin, 0); if (s.state == Signed::Valid) break;
  }
  return s;
}

// --- what a finding means ------------------------------------------------------------------
// Windows' own folders with DLLs (its drivers' too), which only Windows and
// administrators can write to. The few open to everybody are left out: a DLL
// there has to be signed.
bool windowsOwn(const string& file, const string& windows) {
  string low = lower(file), root = lower(windows) + "\\"; if (!starts(low, root)) return false; string in = low.substr(root.size()); bool ok = false; for (auto f : {"system32\\", "syswow64\\", "winsxs\\", "systemapps\\", "assembly\\", "microsoft.net\\", "apppatch\\"}) ok |= starts(in, f); if (!ok) return false;
  for (auto s : {"system32\\", "syswow64\\"}) if (starts(in, s)) { string rest = in.substr(strlen(s)); for (auto open : {"tasks\\", "spool\\", "fxstmp\\", "com\\dmp\\", "microsoft\\crypto\\"}) if (starts(rest, open)) return false; } return true;
}
static bool adminFolder(const string& file) { string low = lower(file); return low.size() > 3 && low[1] == ':' && (starts(string_view(low).substr(2), "\\program files\\") || starts(string_view(low).substr(2), "\\program files (x86)\\")); }
bool judgeBlock(const Lines& b, Finding& f) {
  f.size = b.whole; if (b.words >= 3) { f.kind = "executor"; f.detail = "executor functions in memory (" + str(b.words) + ")"; f.act = true; return true; }
  if (b.program) { f.kind = "hidden"; f.detail = "a hidden DLL"; f.act = true; return true; }
  if (b.whole >= 8 * BIG_BLOCK) { f.kind = "hidden"; f.detail = "code outside any DLL (" + str((long long)llround(b.whole / 1024.)) + " KB)"; f.act = false; return true; } return false; // some graphics drivers write code of their own
}
// Antivirus programs run a few bytes of their own; an executor is bigger.
Finding judgeThread(u32 size) { Finding f; f.kind = "hidden"; f.detail = "code outside any DLL runs" + (size ? " (" + str((long long)llround(size / 1024.)) + " KB)" : string()); f.act = size >= BIG_BLOCK; f.size = size; return f; }
// The first look may come before the game has made its own changes.
bool judgeCode(int changed, const string& where, string& base, bool& baseSet, Finding& f) {
  string line = str(changed) + " " + where; if (baseSet && line == base) return false; if ((!baseSet || starts(base, "0 ")) && changed <= OWN_CHANGES) { base = line; baseSet = true; return false; }
  f.kind = "code"; f.detail = "the game's code was changed (" + str(changed) + " bytes)"; f.act = true; return true;
}
// An unsigned one in Program Files (overlays, tools an administrator put there) is
// only told, and so is one whose certificate an old Windows does not know.
bool judgeSigned(const string& file, const Signed& s, bool oldWindows, Finding& f) {
  if (s.state == Signed::Valid) return false; f.kind = "dll"; f.file = file; f.detail = files::nameOf(file) + (s.state == Signed::None ? " is not signed" : s.state == Signed::Untrusted ? " is signed by somebody Windows does not know" : " has a broken signature"); f.act = !adminFolder(file) && !(oldWindows && s.state == Signed::Untrusted); return true;
}
string drivePath(const string& full) {
  wchar_t drives[256]; DWORD n = GetLogicalDriveStringsW(255, drives); for (DWORD i = 0; i < n && drives[i]; i += (DWORD)wcslen(drives + i) + 1) { wchar_t letter[3] = {drives[i], L':', 0}, target[512]; if (!QueryDosDeviceW(letter, target, 512)) continue; string t = narrow(target) + "\\"; if (full.size() > t.size() && sameNoCase(string_view(full).substr(0, t.size()), t)) return narrow(letter) + full.substr(t.size() - 1); } return full;
}

// --- one look ------------------------------------------------------------------------------
static const char* const WORDS[] = {"getrawmetatable", "hookfunction", "getgenv", "getsenv", "newcclosure", "checkcaller", "getnamecallmethod", "setreadonly", "firetouchinterest", "fireclickdetector", "getconnections", "gethiddenproperty", "readfile", "writefile", "loadstring"};
// What an executor adds to Lua, by name, in a block of memory.
static int wordsIn(HANDLE process, u32 at, u32 size) {
  static const auto first = [] { std::array<u16, 256> t{}; for (int i = 0; i < 15; i++) t[(u8)WORDS[i][0]] |= 1 << i; return t; }(); u32 found = 0; Bytes b(0x100040);
  for (u32 done = 0; done < size && done < 0x4000000; done += 0x100000) { SIZE_T got = 0; ReadProcessMemory(process, (void*)(uintptr_t)(at + done), b.data(), std::min<u32>(0x100040, size - done), &got); for (size_t i = 0; i + 7 <= got; i++) { u16 may = first[b[i]] & ~found; while (may) { int w = 0; while (!(may >> w & 1)) w++; may &= may - 1; size_t n = strlen(WORDS[w]); if (i + n <= got && !memcmp(&b[i], WORDS[w], n)) found |= 1u << w; } } }
  int count = 0; while (found) { count++; found &= found - 1; } return count;
}
static string windowsFolder() { wchar_t w[MAX_PATH]; UINT n = GetSystemWindowsDirectoryW(w, MAX_PATH); return narrow(w, n); }

Look::Look(HANDLE process, const string& exe, const string& shaders) : process_(process), exe_(exe), shaders_(shaders) {
  Handle f(CreateFileW(longPath(exe).c_str(), 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0, nullptr)); wchar_t w[2048]; DWORD n = f ? GetFinalPathNameByHandleW(f, w, 2048, 0) : 0; if (n && n < 2048) { string real = narrow(w, n); exe_ = starts(real, "\\\\?\\") ? real.substr(4) : real; } // Windows names the file as it really is, not through a link to its folder
}
void Look::image(const string& file, vector<Finding>& out) {
  Finding f; f.kind = "dll"; f.act = true; if (file.empty()) { f.detail = "a DLL without a file"; out.push_back(f); return; } static const string windows = windowsFolder(); if (sameNoCase(file, exe_) || windowsOwn(file, windows) || (!knows.empty() && sameNoCase(file, knows))) return;
  string folder = files::folderOf(exe_); if (sameNoCase(file, files::joinPath(folder, "fmod.dll"))) return; // the server compares this one with its own copy
  if (!shaders_.empty() && sameNoCase(file, files::joinPath(folder, "d3d11.dll"))) { if (sha256File(file) == shaders_) return; f.detail = "d3d11.dll is not the one from the server"; f.file = file; out.push_back(f); return; }
  Signed s = signatureOf(file); DWORD v = GetVersion(); bool old = LOBYTE(LOWORD(v)) == 6 && HIBYTE(LOWORD(v)) <= 1; if (log) log("Protection: " + files::nameOf(file) + " in the game: " + (s.state == Signed::Valid ? "signed by " + (s.by.empty() ? "somebody" : s.by) : fmt("not signed (%08X), ", s.code) + file)); Finding g; if (judgeSigned(file, s, old, g)) out.push_back(g);
}
Look::Result Look::look(vector<Finding>& out, string& problem) {
  struct Range { u32 from, to; }; vector<Range> ranges; std::map<u32, u32> running, whole; std::set<u32> here; int looked = 0; u32 at = 0; MEMORY_BASIC_INFORMATION r;
  while (looked < 400000 && VirtualQueryEx(process_, (void*)(uintptr_t)at, &r, sizeof r)) {
    looked++; u32 start = (u32)(uintptr_t)r.BaseAddress, length = (u32)r.RegionSize, block = (u32)(uintptr_t)r.AllocationBase; if (!length) break;
    if (r.State == MEM_COMMIT) {
      if (r.Type == MEM_IMAGE) { ranges.push_back({start, start + length}); if (here.insert(block).second) { wchar_t w[1024]; DWORD n = GetMappedFileNameW(process_, (void*)(uintptr_t)block, w, 1024); string name = narrow(w, n); auto before = images_.find(block); if (before == images_.end() || before->second != name) { images_[block] = name; string file = drivePath(name); if (!code_.known() && sameNoCase(file, exe_)) code_.learn(exe_, block); image(file, out); } } }
      else { whole[block] += length; if (r.Protect & 0xF0) running[block] += length; }
    }
    at = start + length; if (at < start || at >= END) break;
  }
  if (!looked) { DWORD e = GetLastError(); if (WaitForSingleObject(process_, 0) == WAIT_OBJECT_0) return Gone; problem = "look " + str((long long)e); return Failed; }
  for (auto& item : running) { // a new block may still be filled: looked at five times, then now and again
    Block& b = blocks_[item.first]; u32 size = whole[item.first]; if (b.size != size) { b.size = size; b.looks = 0; } if (++b.looks > 5 && b.looks % 10) continue; u8 head[2]{}; SIZE_T got = 0; ReadProcessMemory(process_, (void*)(uintptr_t)item.first, head, 2, &got); Lines l; l.program = got == 2 && head[0] == 'M' && head[1] == 'Z'; l.whole = size; l.words = wordsIn(process_, item.first, size); Finding f; if (judgeBlock(l, f)) { f.at = item.first; out.push_back(f); }
  }
  // The game's own threads one by one: a list of every thread on the PC takes much longer.
  static auto next = ntdll<LONG(NTAPI*)(HANDLE, HANDLE, ACCESS_MASK, ULONG, ULONG, HANDLE*)>("NtGetNextThread"); static auto ask = ntdll<LONG(NTAPI*)(HANDLE, int, void*, ULONG, ULONG*)>("NtQueryInformationThread"); HANDLE thread = nullptr, n = nullptr;
  for (int i = 0; next && ask && i < 10000 && next(process_, thread, 0x40, 0, 0, &n) == 0; i++) {
    if (thread) CloseHandle(thread); thread = n; u32 first = 0; if (ask(thread, 9, &first, 4, nullptr) != 0) continue; u32 id = GetThreadId(thread); auto before = threads_.find(id); if (before != threads_.end() && before->second == first) continue; threads_[id] = first; bool ours = !first || first >= END; for (auto& g : ranges) ours |= first >= g.from && first < g.to; if (ours) continue;
    u32 size = 0, from = 0; for (auto& b : whole) if (first >= b.first && first - b.first < b.second) { size = b.second; from = b.first; } Finding f = judgeThread(size); f.at = from; out.push_back(f);
  }
  if (thread) CloseHandle(thread);
  if (code_.known()) { string where; int changed = code_.changed(process_, where); Finding f; if (changed >= 0 && judgeCode(changed, where, base_, baseSet_, f)) out.push_back(f); }
  BOOL debugged = FALSE; if (CheckRemoteDebuggerPresent(process_, &debugged) && debugged) { Finding f; f.kind = "debugger"; f.detail = "a debugger is attached to the game"; f.act = true; out.push_back(f); }
  if (WaitForSingleObject(process_, 0) == WAIT_OBJECT_0) { out.clear(); return Gone; } return Fine;
}

bool threadsOf(u32 pid, int& all, int& stopped) {
  struct Thread { LARGE_INTEGER times[3]; ULONG wait; void* start; struct { HANDLE p, t; } id; LONG priority, base; ULONG switches, state, reason; }; struct Process { ULONG next, threads; LARGE_INTEGER spare[3]; LARGE_INTEGER times[3]; USHORT length, most; void* name; LONG priority; HANDLE id, parent; };
  static auto ask = ntdll<LONG(NTAPI*)(int, void*, ULONG, ULONG*)>("NtQuerySystemInformation"); static auto from = (size_t)0xB8; if (!ask || sizeof(void*) != 4) return false; Bytes b(512 * 1024); LONG s = 0; for (int i = 0; i < 6; i++) { ULONG n = 0; s = ask(5, b.data(), (ULONG)b.size(), &n); if (s != (LONG)0xC0000004) break; b.resize(std::max<size_t>(n + 65536, b.size() * 2)); } if (s < 0) return false;
  for (size_t at = 0;;) { auto* p = (Process*)&b[at]; if ((u32)(uintptr_t)p->id == pid) { all = (int)p->threads; stopped = 0; auto* t = (Thread*)&b[at + from]; for (int i = 0; i < all; i++) if (t[i].state == 5 && t[i].reason == 5) stopped++; return true; } if (!p->next) return false; at += p->next; }
}
}
