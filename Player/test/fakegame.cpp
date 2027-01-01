// A stand-in for the game in tests: a window, its words and sizes in a log, and
// a file of things to do (fake.do beside it, one at a time).
#include <windows.h>
#include <string>
#include <cstdio>
#include <cstdlib>
static wchar_t folder[MAX_PATH]; static HWND window; static DWORD last; static volatile int number = 1;
static std::wstring at(const wchar_t* name) { return std::wstring(folder) + name; }
static void say(const char* format, ...) { char b[4000]; va_list a; va_start(a, format); int n = vsnprintf(b, sizeof b - 2, format, a); va_end(a); if (n < 0) n = sizeof b - 3; b[n++] = '\n'; HANDLE f = CreateFileW(at(L"fake.log").c_str(), FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_ALWAYS, 0, nullptr); DWORD w; WriteFile(f, b, n, &w, nullptr); CloseHandle(f); }
__declspec(noinline) static int counted(int a) { number += a; return number * 3; } // what "patch" changes
static void act(char* line) {
  say("do %s", line); char* rest = strchr(line, ' '); if (rest) *rest++ = 0; else rest = line + strlen(line);
  if (!strcmp(line, "stall")) Sleep(atoi(rest));
  else if (!strcmp(line, "load")) { HMODULE m = LoadLibraryA(rest); say("loaded %p (%lu)", m, m ? 0 : GetLastError()); }
  else if (!strcmp(line, "patch")) { DWORD old; BYTE* p = (BYTE*)&counted; if (*p == 0xE9) p += 5 + *(int*)(p + 1); VirtualProtect(p, 16, PAGE_EXECUTE_READWRITE, &old); for (int i = 0; i < 12; i++) p[i] ^= 0x55; VirtualProtect(p, 16, old, &old); say("patched"); }
  else if (!strcmp(line, "block")) { BYTE* p = (BYTE*)VirtualAlloc(nullptr, 1 << 20, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE); for (int i = 0; i < 1 << 20; i++) p[i] = (BYTE)(i * 7 + 1); p[0] = 0xC3; say("block %p", p); }
  else if (!strcmp(line, "thread")) { BYTE* p = (BYTE*)VirtualAlloc(nullptr, atoi(rest) * 1024, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE); p[0] = 0xEB; p[1] = 0xFE; HANDLE t = CreateThread(nullptr, 0, (LPTHREAD_START_ROUTINE)p, nullptr, 0, nullptr); SetThreadPriority(t, THREAD_PRIORITY_IDLE); say("thread at %p", p); }
  else if (!strcmp(line, "exit")) ExitProcess(strtoul(rest, nullptr, 0)); else if (!strcmp(line, "crash")) *(volatile int*)0 = 1;
}
static LRESULT CALLBACK proc(HWND h, UINT m, WPARAM w, LPARAM l) {
  switch (m) {
    case WM_TIMER: { DWORD now = GetTickCount(); if (now - last > 250) say("gap %lu", now - last); last = now; SendMessageW(h, WM_SETCURSOR, (WPARAM)h, MAKELPARAM(HTCLIENT, WM_MOUSEMOVE));
      HANDLE f = CreateFileW(at(L"fake.do").c_str(), GENERIC_READ, 0, nullptr, OPEN_EXISTING, 0, nullptr); if (f != INVALID_HANDLE_VALUE) { char b[1000]; DWORD n = 0; ReadFile(f, b, sizeof b - 1, &n, nullptr); CloseHandle(f); b[n] = 0; while (n && (b[n - 1] == '\n' || b[n - 1] == '\r')) b[--n] = 0; DeleteFileW(at(L"fake.do").c_str()); if (n) act(b); last = GetTickCount(); } return 0; }
    case WM_SIZE: say("size %d x %d", LOWORD(l), HIWORD(l)); return 0;
    case WM_SETFOCUS: say("focus"); return 0; case WM_KILLFOCUS: say("no focus"); return 0; case WM_KEYDOWN: say("key %d", (int)w); return 0;
    case WM_CLOSE: say("asked to close"); DestroyWindow(h); return 0; case WM_DESTROY: PostQuitMessage(0); return 0;
    case WM_PAINT: { PAINTSTRUCT p; HDC dc = BeginPaint(h, &p); RECT r; GetClientRect(h, &r); HBRUSH b = CreateSolidBrush(RGB(20, 90, 40)); FillRect(dc, &r, b); DeleteObject(b); SetBkMode(dc, TRANSPARENT); SetTextColor(dc, RGB(255, 255, 255)); TextOutW(dc, 20, 20, L"Stand-in for the game", 21); EndPaint(h, &p); return 0; }
  } return DefWindowProcW(h, m, w, l);
}
int WINAPI wWinMain(HINSTANCE me, HINSTANCE, PWSTR words, int) {
  GetModuleFileNameW(nullptr, folder, MAX_PATH); wcsrchr(folder, L'\\')[1] = 0; if (wcsstr(words, L"--quiet")) { while (1) Sleep(1000); } say("started at %p, process %lu: %ls", GetModuleHandleW(nullptr), GetCurrentProcessId(), words); wchar_t v[600] = L""; for (auto n : {L"USERPROFILE", L"TEMP", L"RADON_SHADERS_FILE"}) { v[0] = 0; GetEnvironmentVariableW(n, v, 600); say("%ls=%ls", n, v); }
  if (GetFileAttributesW(at(L"fake.early").c_str()) != INVALID_FILE_ATTRIBUTES) return 3; counted(1); Sleep(400);
  WNDCLASSW c{}; c.hInstance = me; c.lpfnWndProc = proc; c.lpszClassName = L"FakeGame"; c.hCursor = LoadCursorW(nullptr, IDC_ARROW); RegisterClassW(&c); last = GetTickCount(); window = CreateWindowExW(0, L"FakeGame", L"Fake game", WS_OVERLAPPEDWINDOW | WS_VISIBLE, 100, 100, 800, 600, nullptr, nullptr, me, nullptr); SetTimer(window, 1, 50, nullptr);
  MSG m; while (GetMessageW(&m, nullptr, 0, 0) > 0) { TranslateMessage(&m); DispatchMessageW(&m); } say("over"); return 0;
}
