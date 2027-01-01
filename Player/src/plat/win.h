// Windows.h with what we use of it, and the small helpers of every Windows file.
#pragma once
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <winsock2.h>
#include <windows.h>
#include "base/base.h"

inline std::wstring wide(string_view s) { auto u = toUtf16(s); return std::wstring((const wchar_t*)u.data(), u.size()); }
inline string narrow(const wchar_t* s, size_t n) { return fromUtf16((const char16_t*)s, n); }
inline string narrow(const wchar_t* s) { return s ? narrow(s, wcslen(s)) : string(); }
inline string narrow(const std::wstring& s) { return narrow(s.data(), s.size()); }
std::wstring longPath(const string& path); // for the file functions, past 260 letters
string systemError(DWORD code);            // the words Windows has for it

struct Handle {
  HANDLE h = nullptr;
  Handle() {}
  explicit Handle(HANDLE x) : h(x == INVALID_HANDLE_VALUE ? nullptr : x) {}
  Handle(const Handle&) = delete;
  Handle& operator=(const Handle&) = delete;
  Handle(Handle&& o) noexcept : h(o.h) { o.h = nullptr; }
  Handle& operator=(Handle&& o) noexcept { std::swap(h, o.h); return *this; }
  ~Handle() { if (h) CloseHandle(h); }
  explicit operator bool() const { return h != nullptr; }
  operator HANDLE() const { return h; }
};

// Windows' own version, 6.1 for Windows 7 (not what it tells programs without a manifest).
struct WindowsVersion { int major, minor, build; };
const WindowsVersion& windowsVersion();
bool is64BitWindows();

template <class T> T dllFunction(const char* dll, const char* name) {
  HMODULE m = GetModuleHandleA(dll);
  if (!m) m = LoadLibraryExA(dll, nullptr, 0x800 /* LOAD_LIBRARY_SEARCH_SYSTEM32 */);
  if (!m) { // Windows 7 without KB2533623
    char path[MAX_PATH + 64]; UINT n = GetSystemDirectoryA(path, MAX_PATH);
    if (n) { path[n] = '\\'; strcpy_s(path + n + 1, 60, dll); m = LoadLibraryA(path); }
  }
  return m ? (T)(void*)GetProcAddress(m, name) : nullptr;
}
