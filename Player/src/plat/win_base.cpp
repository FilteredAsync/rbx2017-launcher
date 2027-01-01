// Files, time and chance on Windows.
#include "plat/win.h"
#include <shellapi.h>

std::wstring longPath(const string& path) {
  std::wstring w = wide(path);
  for (auto& c : w) if (c == L'/') c = L'\\';
  if (w.size() < 240 || (w[0] == L'\\' && w[1] == L'\\' && w[2] == L'?')) return w;
  return w[0] == L'\\' && w[1] == L'\\' ? L"\\\\?\\UNC\\" + w.substr(2) : L"\\\\?\\" + w;
}

string systemError(DWORD code) {
  wchar_t* text = nullptr;
  DWORD n = FormatMessageW(FORMAT_MESSAGE_ALLOCATE_BUFFER | FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS, nullptr, code, 0, (LPWSTR)&text, 0, nullptr);
  string out = n ? trim(narrow(text, n)) : fmt("error %lu", code);
  if (text) LocalFree(text);
  return out;
}

const WindowsVersion& windowsVersion() {
  static WindowsVersion v = [] {
    OSVERSIONINFOW i{sizeof i};
    auto get = dllFunction<LONG(WINAPI*)(OSVERSIONINFOW*)>("ntdll.dll", "RtlGetVersion");
    if (get) get(&i);
    return WindowsVersion{(int)i.dwMajorVersion, (int)i.dwMinorVersion, (int)i.dwBuildNumber};
  }();
  return v;
}

bool is64BitWindows() { SYSTEM_INFO i; GetNativeSystemInfo(&i); return i.wProcessorArchitecture != PROCESSOR_ARCHITECTURE_INTEL; }

static i64 fromFileTime(FILETIME t) { return i64(((u64)t.dwHighDateTime << 32 | t.dwLowDateTime) / 10000) - 11644473600000LL; }

i64 nowMs() { FILETIME t; GetSystemTimeAsFileTime(&t); return fromFileTime(t); }
double ticksMs() {
  static LARGE_INTEGER f = [] { LARGE_INTEGER x; QueryPerformanceFrequency(&x); return x; }();
  LARGE_INTEGER c; QueryPerformanceCounter(&c);
  return c.QuadPart * 1000.0 / f.QuadPart;
}
Clock localClock(i64 ms) {
  u64 t = u64(ms + 11644473600000LL) * 10000;
  FILETIME f{(DWORD)t, DWORD(t >> 32)};
  SYSTEMTIME u{}, l{};
  FileTimeToSystemTime(&f, &u);
  if (!SystemTimeToTzSpecificLocalTime(nullptr, &u, &l)) l = u;
  return {l.wYear, l.wMonth, l.wDay, l.wHour, l.wMinute, l.wSecond, l.wDayOfWeek};
}

void randomBytes(void* out, size_t size) {
  static auto gen = dllFunction<BOOLEAN(WINAPI*)(PVOID, ULONG)>("advapi32.dll", "SystemFunction036"); // RtlGenRandom
  if (!gen || !gen(out, (ULONG)size)) abort();
}

namespace files {
static thread_local DWORD last = 0;
static bool note(bool ok) { if (!ok) last = GetLastError(); return ok; }
string lastError() { return systemError(last); }

bool exists(const string& p) { return !p.empty() && GetFileAttributesW(longPath(p).c_str()) != INVALID_FILE_ATTRIBUTES; }
bool isFolder(const string& p) { DWORD a = GetFileAttributesW(longPath(p).c_str()); return a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_DIRECTORY); }
i64 sizeOf(const string& p) { WIN32_FILE_ATTRIBUTE_DATA d; return GetFileAttributesExW(longPath(p).c_str(), GetFileExInfoStandard, &d) && !(d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) ? (i64)((u64)d.nFileSizeHigh << 32 | d.nFileSizeLow) : -1; }
i64 modifiedMs(const string& p) { WIN32_FILE_ATTRIBUTE_DATA d; return GetFileAttributesExW(longPath(p).c_str(), GetFileExInfoStandard, &d) ? fromFileTime(d.ftLastWriteTime) : 0; }
bool makeFolder(const string& p) {
  if (p.empty() || isFolder(p)) return true;
  string up = folderOf(p);
  if (!up.empty() && up != p && !isFolder(up)) makeFolder(up);
  return CreateDirectoryW(longPath(p).c_str(), nullptr) || note(GetLastError() == ERROR_ALREADY_EXISTS);
}
bool copy(const string& a, const string& b) { return note(CopyFileW(longPath(a).c_str(), longPath(b).c_str(), FALSE)); }
bool move(const string& a, const string& b) {
  // An antivirus program may still look at a file just written: a few tries.
  for (int i = 0;; i++) {
    if (MoveFileExW(longPath(a).c_str(), longPath(b).c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_COPY_ALLOWED)) return true;
    DWORD e = GetLastError();
    if (i >= 5 || (e != ERROR_ACCESS_DENIED && e != ERROR_SHARING_VIOLATION)) { last = e; return false; }
    Sleep(20 << i);
  }
}
bool removeFile(const string& p) {
  std::wstring w = longPath(p);
  DWORD a = GetFileAttributesW(w.c_str());
  if (a == INVALID_FILE_ATTRIBUTES) return note(false);
  if (a & FILE_ATTRIBUTE_READONLY) SetFileAttributesW(w.c_str(), a & ~FILE_ATTRIBUTE_READONLY);
  return note((a & FILE_ATTRIBUTE_DIRECTORY) ? RemoveDirectoryW(w.c_str()) : DeleteFileW(w.c_str()));
}
vector<Entry> list(const string& folder) {
  vector<Entry> out;
  WIN32_FIND_DATAW d;
  HANDLE h = FindFirstFileW(longPath(joinPath(folder, "*")).c_str(), &d);
  if (h == INVALID_HANDLE_VALUE) { note(false); return out; }
  do {
    if (!wcscmp(d.cFileName, L".") || !wcscmp(d.cFileName, L"..")) continue;
    // A link to a folder is not followed: removeTree() takes only the link away.
    bool dir = (d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) && !(d.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT);
    out.push_back({narrow(d.cFileName), dir, (i64)((u64)d.nFileSizeHigh << 32 | d.nFileSizeLow), fromFileTime(d.ftLastWriteTime), fromFileTime(d.ftCreationTime), fromFileTime(d.ftLastAccessTime)});
  } while (FindNextFileW(h, &d));
  FindClose(h);
  return out;
}
i64 freeSpace(const string& p) {
  string at = p;
  while (!at.empty() && !isFolder(at) && folderOf(at) != at) at = folderOf(at);
  ULARGE_INTEGER n;
  return GetDiskFreeSpaceExW(longPath(at).c_str(), &n, nullptr, nullptr) ? (i64)n.QuadPart : -1;
}

bool File::openRead(const string& p) {
  close();
  handle_ = (intptr_t)CreateFileW(longPath(p).c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, FILE_FLAG_SEQUENTIAL_SCAN, nullptr);
  return note(isOpen());
}
bool File::openWrite(const string& p, bool more) {
  close();
  handle_ = (intptr_t)CreateFileW(longPath(p).c_str(), GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_DELETE, nullptr, more ? OPEN_ALWAYS : CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (isOpen() && more) SetFilePointer((HANDLE)handle_, 0, nullptr, FILE_END);
  return note(isOpen());
}
size_t File::read(void* to, size_t size) {
  size_t all = 0;
  while (all < size) {
    DWORD n = 0;
    if (!ReadFile((HANDLE)handle_, (u8*)to + all, (DWORD)std::min<size_t>(size - all, 16u << 20), &n, nullptr) || !n) break;
    all += n;
  }
  return all;
}
bool File::write(const void* from, size_t size) {
  size_t all = 0;
  while (all < size) {
    DWORD n = 0;
    if (!WriteFile((HANDLE)handle_, (const u8*)from + all, (DWORD)std::min<size_t>(size - all, 16u << 20), &n, nullptr)) return note(false);
    all += n;
  }
  return true;
}
bool File::seek(i64 at) { LARGE_INTEGER l; l.QuadPart = at; return note(SetFilePointerEx((HANDLE)handle_, l, nullptr, FILE_BEGIN)); }
i64 File::size() { LARGE_INTEGER l; return GetFileSizeEx((HANDLE)handle_, &l) ? l.QuadPart : -1; }
void File::close() { if (isOpen()) CloseHandle((HANDLE)handle_); handle_ = (intptr_t)-1; }
} // namespace files
