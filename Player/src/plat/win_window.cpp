// Our windows on Windows: everything is painted into memory and the parts that
// changed are copied to the window.
#include "plat/win.h"
#include "plat/sys.h"
#include "plat/win_access.h"
#include <shellapi.h>
#include <shobjidl.h>
#include <imm.h>
#include <windowsx.h>

#ifndef WM_DPICHANGED
#define WM_DPICHANGED 0x02E0
#endif
namespace {
constexpr UINT WM_LOOP = WM_APP + 1, WM_BALLOON = WM_APP + 2;
struct WinWindow;
vector<WinWindow*> windows;
bool ending = false; int endCode = 0; DWORD mainThread = 0;
HWND messenger = nullptr; // takes loop::wake also while Windows runs a loop of its own
bool inModal = false;

UINT dpiOf(HWND w) {
  static UINT own = sys::environment("RADON_TEST_DATA").empty() ? 0 : (UINT)(toNumber(sys::environment("RADON_SCALE")) * 96); if (own) return own; // a test's
  static auto get = dllFunction<UINT(WINAPI*)(HWND)>("user32.dll", "GetDpiForWindow");
  if (get && w) return get(w);
  HDC d = GetDC(nullptr); UINT v = GetDeviceCaps(d, LOGPIXELSX); ReleaseDC(nullptr, d); return v ? v : 96;
}
void framed(RECT& r, DWORD style, DWORD ex, UINT dpi) {
  static auto adjust = dllFunction<BOOL(WINAPI*)(LPRECT, DWORD, BOOL, DWORD, UINT)>("user32.dll", "AdjustWindowRectExForDpi");
  if (adjust) adjust(&r, style, FALSE, ex, dpi); else AdjustWindowRectEx(&r, style, FALSE, ex);
}
string keyName(WPARAM vk, LPARAM) {
  switch (vk) {
    case VK_RETURN: return "Enter"; case VK_ESCAPE: return "Escape"; case VK_TAB: return "Tab"; case VK_BACK: return "Backspace"; case VK_DELETE: return "Delete"; case VK_INSERT: return "Insert"; case VK_SPACE: return " ";
    case VK_LEFT: return "ArrowLeft"; case VK_RIGHT: return "ArrowRight"; case VK_UP: return "ArrowUp"; case VK_DOWN: return "ArrowDown"; case VK_HOME: return "Home"; case VK_END: return "End"; case VK_PRIOR: return "PageUp"; case VK_NEXT: return "PageDown";
    case VK_SHIFT: return "Shift"; case VK_CONTROL: return "Control"; case VK_MENU: return "Alt"; case VK_APPS: return "ContextMenu"; case VK_LWIN: case VK_RWIN: return "Meta";
  }
  if (vk >= VK_F1 && vk <= VK_F24) return "F" + str((int)(vk - VK_F1 + 1));
  if ((vk >= 'A' && vk <= 'Z') || (vk >= '0' && vk <= '9')) return string(1, (char)(vk >= 'A' ? vk + 32 : vk));
  UINT c = MapVirtualKeyW((UINT)vk, 2 /* MAPVK_VK_TO_CHAR */) & 0x7FFF; if (c >= 32) { string s; putLetter(s, c); return lower(s); }
  return "";
}
Mods mods() { Mods m; m.ctrl = GetKeyState(VK_CONTROL) < 0; m.shift = GetKeyState(VK_SHIFT) < 0; m.alt = GetKeyState(VK_MENU) < 0; return m; }

struct WinWindow : Window {
  HWND h = nullptr;
  HDC mem = nullptr; HBITMAP dib = nullptr; HGDIOBJ oldBitmap = nullptr; u32* pixels = nullptr; int bw = 0, bh = 0;
  int cw = 0, ch = 0; UINT dpi = 96; float minW = 0, minH = 0; bool drag = false;
  bool needs = true, tracking = false, full = false, closing = false, resizable = true; Color back;
  HCURSOR cursor = LoadCursor(nullptr, IDC_ARROW);
  WINDOWPLACEMENT before{sizeof(WINDOWPLACEMENT)}; LONG_PTR styleBefore = 0;
  HICON ownIcon = nullptr, otherIcon = nullptr;
  ITaskbarList3* taskbar = nullptr; UINT taskbarMade = 0;
  DWORD lastClick = 0; POINT lastPoint{-99, -99}; int clicks = 0, lastButton = -1;
  u16 highHalf = 0;

  ~WinWindow() override { if (h) { access::gone(h); HWND w = h; h = nullptr; SetWindowLongPtrW(w, GWLP_USERDATA, 0); DestroyWindow(w); } drop(); windows.erase(std::remove(windows.begin(), windows.end(), this), windows.end()); if (taskbar) taskbar->Release(); if (otherIcon) DestroyIcon(otherIcon); }
  void drop() { if (mem) { SelectObject(mem, oldBitmap); DeleteObject(dib); DeleteDC(mem); mem = nullptr; dib = nullptr; pixels = nullptr; bw = bh = 0; } }

  bool buffer(int w, int hh) {
    if (pixels && bw >= w && bh >= hh && bw <= w + 200 && bh <= hh + 200) return true;
    drop(); BITMAPINFO b{}; b.bmiHeader.biSize = sizeof b.bmiHeader; b.bmiHeader.biWidth = w; b.bmiHeader.biHeight = -hh; b.bmiHeader.biPlanes = 1; b.bmiHeader.biBitCount = 32;
    HDC screen = GetDC(nullptr); mem = CreateCompatibleDC(screen); dib = CreateDIBSection(screen, &b, DIB_RGB_COLORS, (void**)&pixels, nullptr, 0); ReleaseDC(nullptr, screen);
    if (!dib || !pixels) { if (mem) DeleteDC(mem); mem = nullptr; pixels = nullptr; return false; }
    oldBitmap = SelectObject(mem, dib); bw = w; bh = hh; return true;
  }

  // --- Host ---
  void needFrame() override { needs = true; if (GetCurrentThreadId() == mainThread && inModal) PostMessageW(messenger, WM_LOOP, 0, 0); }
  void setCursor(Cursor c) override {
    LPCWSTR id = c == Cursor::Pointer ? IDC_HAND : c == Cursor::Text ? IDC_IBEAM : c == Cursor::Grab || c == Cursor::Grabbing ? IDC_SIZEALL : IDC_ARROW;
    HCURSOR n = LoadCursor(nullptr, id); if (n != cursor) { cursor = n; POINT p; GetCursorPos(&p); if (WindowFromPoint(p) == h) SetCursor(n); }
  }
  string clipboard() override {
    string out; if (!OpenClipboard(h)) return out;
    if (HANDLE d = GetClipboardData(CF_UNICODETEXT)) if (auto* t = (const wchar_t*)GlobalLock(d)) { size_t most = GlobalSize(d) / 2, n = 0; while (n < most && t[n]) n++; out = narrow(t, n); GlobalUnlock(d); }
    CloseClipboard(); return replaced(out, "\r\n", "\n");
  }
  void setClipboard(const string& s) override {
    if (!OpenClipboard(h)) return; EmptyClipboard(); auto w = wide(replaced(s, "\n", "\r\n"));
    if (HGLOBAL g = GlobalAlloc(GMEM_MOVEABLE, (w.size() + 1) * 2)) { memcpy(GlobalLock(g), w.c_str(), (w.size() + 1) * 2); GlobalUnlock(g); if (!SetClipboardData(CF_UNICODETEXT, g)) GlobalFree(g); }
    CloseClipboard();
  }
  void caretAt(Rect r) override {
    if (HIMC c = ImmGetContext(h)) { COMPOSITIONFORM f{}; f.dwStyle = CFS_POINT; f.ptCurrentPos = {(LONG)(r.x * doc.scale), (LONG)(r.y * doc.scale)}; ImmSetCompositionWindow(c, &f);
      CANDIDATEFORM q{}; q.dwStyle = CFS_EXCLUDE; q.ptCurrentPos = {(LONG)(r.x * doc.scale), (LONG)((r.y + r.h) * doc.scale)}; q.rcArea = {(LONG)(r.x * doc.scale), (LONG)(r.y * doc.scale), (LONG)(r.x * doc.scale) + 2, (LONG)((r.y + r.h) * doc.scale)}; ImmSetCandidateWindow(c, &q); ImmReleaseContext(h, c); }
  }
  bool focused() override { return GetFocus() == h; }

  // --- painting ---
  void paintNow() override {
    if (!h || doc.covered || cw <= 0 || ch <= 0 || !IsWindowVisible(h) || IsIconic(h)) { needs = false; return; }
    if (!buffer(cw, ch)) { needs = false; return; }
    needs = false; Surface s{cw, ch, bw, pixels}; auto parts = doc.frame(s);
    if (!parts.empty()) { HDC d = GetDC(h); GdiFlush(); for (auto& r : parts) BitBlt(d, r.x0, r.y0, r.w(), r.h(), mem, r.x0, r.y0, SRCCOPY); ReleaseDC(h, d); }
    if (doc.animating) needs = true;
  }
  void sized() {
    RECT r; GetClientRect(h, &r); if (IsIconic(h)) return; int w = r.right, hh = r.bottom; if (w == cw && hh == ch && dpi == dpiOf(h)) return;
    cw = w; ch = hh; dpi = dpiOf(h); if (w > 0 && hh > 0) { if (pixels && (bw < w || bh < hh)) drop(); if (buffer(w, hh)) doc.invalidate(); doc.resize(w, hh, dpi / 96.f); doc.invalidate(); paintNow(); }
  }

  // --- what the program does with it ---
  void show(bool activate) override { ShowWindow(h, activate ? SW_SHOW : SW_SHOWNOACTIVATE); sized(); paintNow(); if (activate) SetForegroundWindow(h); }
  void hide() override { ShowWindow(h, SW_HIDE); }
  void minimize() override { ShowWindow(h, SW_SHOWMINNOACTIVE); }
  void restore() override { ShowWindow(h, SW_RESTORE); }
  bool minimized() const override { return IsIconic(h); }
  bool visible() const override { return IsWindowVisible(h) != FALSE; }
  bool active() const override { return GetForegroundWindow() == h; }
  void front() override {
    if (IsIconic(h)) ShowWindow(h, SW_RESTORE); else ShowWindow(h, SW_SHOW);
    // Only the program in use may bring itself forward; on top for a moment always works.
    SetWindowPos(h, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE); SetWindowPos(h, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
    SetForegroundWindow(h);
  }
  void close() override { closing = true; if (h) DestroyWindow(h); }
  void setTitle(const string& s) override { SetWindowTextW(h, wide(s).c_str()); }
  void setDark(bool on) override { // the title bar, Windows 10 and later
    static auto set = dllFunction<HRESULT(WINAPI*)(HWND, DWORD, LPCVOID, DWORD)>("dwmapi.dll", "DwmSetWindowAttribute");
    BOOL v = on; if (set && windowsVersion().major >= 10 && FAILED(set(h, 20, &v, sizeof v))) set(h, 19, &v, sizeof v);
  }
  void setIconOf(const string& program) override {
    HICON big = nullptr, little = nullptr;
    if (!program.empty()) ExtractIconExW(wide(program).c_str(), 0, &big, &little, 1);
    SendMessageW(h, WM_SETICON, ICON_BIG, (LPARAM)(big ? big : ownIcon)); SendMessageW(h, WM_SETICON, ICON_SMALL, (LPARAM)(little ? little : ownIcon));
    if (otherIcon) DestroyIcon(otherIcon); otherIcon = big; if (little && little != big) { static HICON last = nullptr; if (last) DestroyIcon(last); last = little; }
  }
  void fullScreen(bool on) override {
    if (on == full) return; full = on;
    if (on) {
      GetWindowPlacement(h, &before); styleBefore = GetWindowLongPtrW(h, GWL_STYLE); MONITORINFO m{sizeof m}; GetMonitorInfoW(MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST), &m);
      SetWindowLongPtrW(h, GWL_STYLE, styleBefore & ~(WS_OVERLAPPEDWINDOW)); SetWindowPos(h, HWND_TOP, m.rcMonitor.left, m.rcMonitor.top, m.rcMonitor.right - m.rcMonitor.left, m.rcMonitor.bottom - m.rcMonitor.top, SWP_NOOWNERZORDER | SWP_FRAMECHANGED);
    } else { SetWindowLongPtrW(h, GWL_STYLE, styleBefore); SetWindowPlacement(h, &before); SetWindowPos(h, nullptr, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_FRAMECHANGED); }
  }
  bool isFullScreen() const override { return full; }
  void setSize(float w, float hh) override { RECT r{0, 0, (LONG)(w * dpi / 96 + .5f), (LONG)(hh * dpi / 96 + .5f)}; framed(r, (DWORD)GetWindowLongPtrW(h, GWL_STYLE), (DWORD)GetWindowLongPtrW(h, GWL_EXSTYLE), dpi); SetWindowPos(h, nullptr, 0, 0, r.right - r.left, r.bottom - r.top, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE); }
  void progress(float v) override {
    if (!taskbar) { if (v < 0) return; CoCreateInstance(CLSID_TaskbarList, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&taskbar)); if (taskbar) taskbar->HrInit(); }
    if (!taskbar) return; if (v < 0) taskbar->SetProgressState(h, TBPF_NOPROGRESS); else { taskbar->SetProgressState(h, TBPF_NORMAL); taskbar->SetProgressValue(h, (ULONGLONG)(v * 1000), 1000); }
  }
  void attention() override { FLASHWINFO f{sizeof f, h, FLASHW_TRAY | FLASHW_TIMERNOFG, 3, 0}; FlashWindowEx(&f); }
  void* handle() const override { return h; }
  IRect inside() const override { RECT r{}; GetClientRect(h, &r); return {0, 0, (int)r.right, (int)r.bottom}; }

  // --- what happens to it ---
  void moved(LPARAM l) { doc.mouseMove(GET_X_LPARAM(l) / doc.scale, GET_Y_LPARAM(l) / doc.scale, mods()); }
  void down(int button, LPARAM l) {
    POINT p{GET_X_LPARAM(l), GET_Y_LPARAM(l)}; DWORD t = GetMessageTime();
    clicks = button == lastButton && t - lastClick <= GetDoubleClickTime() && abs(p.x - lastPoint.x) <= GetSystemMetrics(SM_CXDOUBLECLK) / 2 && abs(p.y - lastPoint.y) <= GetSystemMetrics(SM_CYDOUBLECLK) / 2 ? clicks + 1 : 1;
    if (clicks > 3) clicks = 1; lastClick = t; lastPoint = p; lastButton = button; if (GetFocus() != h) SetFocus(h); SetCapture(h);
    doc.mouseDown(p.x / doc.scale, p.y / doc.scale, button, clicks, mods());
  }
  void up(int button, LPARAM l) { if (!(GetKeyState(VK_LBUTTON) < 0 || GetKeyState(VK_RBUTTON) < 0 || GetKeyState(VK_MBUTTON) < 0)) ReleaseCapture(); doc.mouseUp(GET_X_LPARAM(l) / doc.scale, GET_Y_LPARAM(l) / doc.scale, button, mods()); }
  string imeText(DWORD which) { string s; if (HIMC c = ImmGetContext(h)) { LONG n = ImmGetCompositionStringW(c, which, nullptr, 0); if (n > 0) { std::wstring w(n / 2, 0); ImmGetCompositionStringW(c, which, &w[0], n); s = narrow(w); } ImmReleaseContext(h, c); } return s; }

  LRESULT message(UINT m, WPARAM w, LPARAM l) {
    if (taskbarMade && m == taskbarMade) return 0;
    switch (m) {
      case WM_ERASEBKGND: return 1;
      case WM_GETOBJECT: if ((LONG)l == -25 /* UiaRootObjectId */) return access::answer(h, &doc, w, l); break;
      case WM_NCHITTEST: if (drag) { POINT p{GET_X_LPARAM(l), GET_Y_LPARAM(l)}; ScreenToClient(h, &p); for (Node* n = doc.hit(p.x / doc.scale, p.y / doc.scale); n; n = n->parent) if (n->tag == W_button || n->tag == W_input || n->tag == W_select) return HTCLIENT; return HTCAPTION; } break;
      case WM_PAINT: { PAINTSTRUCT p; HDC d = BeginPaint(h, &p); RECT r = p.rcPaint; if (doc.covered) FillRect(d, &r, (HBRUSH)GetStockObject(BLACK_BRUSH)); else if (pixels && !needsFirst) BitBlt(d, r.left, r.top, r.right - r.left, r.bottom - r.top, mem, r.left, r.top, SRCCOPY); else { HBRUSH b = CreateSolidBrush(RGB(back >> 16 & 255, back >> 8 & 255, back & 255)); FillRect(d, &r, b); DeleteObject(b); } EndPaint(h, &p); return 0; }
      case WM_SIZE: if (w != SIZE_MINIMIZED) { needsFirst = false; sized(); if (onPlaced) onPlaced(); } return 0;
      case WM_MOVE: if (onPlaced && !IsIconic(h)) onPlaced(); return 0;
      case WM_GETMINMAXINFO: if (minW > 0) { RECT r{0, 0, (LONG)(minW * dpi / 96), (LONG)(minH * dpi / 96)}; framed(r, (DWORD)GetWindowLongPtrW(h, GWL_STYLE), (DWORD)GetWindowLongPtrW(h, GWL_EXSTYLE), dpi); auto* i = (MINMAXINFO*)l; i->ptMinTrackSize = {r.right - r.left, r.bottom - r.top}; } return 0;
      case WM_DPICHANGED: { auto* r = (RECT*)l; SetWindowPos(h, nullptr, r->left, r->top, r->right - r->left, r->bottom - r->top, SWP_NOZORDER | SWP_NOACTIVATE); sized(); return 0; }
      case WM_ENTERSIZEMOVE: case WM_ENTERMENULOOP: inModal = true; SetTimer(h, 1, 15, nullptr); return 0;
      case WM_EXITSIZEMOVE: case WM_EXITMENULOOP: inModal = false; KillTimer(h, 1); if (onPlaced) onPlaced(); if (onActivated && GetForegroundWindow() == h) onActivated(); return 0;
      case WM_TIMER: if (w == 1) { loop::run(); if (needs || doc.dirty()) paintNow(); } return 0;
      case WM_MOUSEMOVE: if (!tracking) { TRACKMOUSEEVENT t{sizeof t, TME_LEAVE, h, 0}; TrackMouseEvent(&t); tracking = true; } moved(l); return 0;
      case WM_MOUSELEAVE: tracking = false; doc.mouseLeave(); return 0;
      case WM_LBUTTONDOWN: down(0, l); return 0; case WM_RBUTTONDOWN: down(2, l); return 0; case WM_MBUTTONDOWN: down(1, l); return 0;
      case WM_LBUTTONUP: up(0, l); return 0; case WM_RBUTTONUP: up(2, l); return 0; case WM_MBUTTONUP: up(1, l); return 0;
      case WM_XBUTTONUP: if (onMouseBack) onMouseBack(HIWORD(w) == XBUTTON2); return TRUE;
      case WM_MOUSEWHEEL: case WM_MOUSEHWHEEL: {
        POINT p{GET_X_LPARAM(l), GET_Y_LPARAM(l)}; ScreenToClient(h, &p); UINT lines = 3; SystemParametersInfoW(m == WM_MOUSEWHEEL ? SPI_GETWHEELSCROLLLINES : SPI_GETWHEELSCROLLCHARS, 0, &lines, 0);
        float d = GET_WHEEL_DELTA_WPARAM(w) / 120.f * (lines == WHEEL_PAGESCROLL ? doc.h * .875f : lines * 100 / 3.f); if (m == WM_MOUSEWHEEL) doc.wheel(p.x / doc.scale, p.y / doc.scale, 0, -d, mods()); else doc.wheel(p.x / doc.scale, p.y / doc.scale, d, 0, mods()); return 0; }
      case WM_GESTURE: { // a finger that moves the page
        GESTUREINFO g{sizeof g}; static POINTS last; static auto get = dllFunction<BOOL(WINAPI*)(HGESTUREINFO, PGESTUREINFO)>("user32.dll", "GetGestureInfo"); static auto shut = dllFunction<BOOL(WINAPI*)(HGESTUREINFO)>("user32.dll", "CloseGestureInfoHandle");
        if (get && get((HGESTUREINFO)l, &g) && g.dwID == GID_PAN) { if (!(g.dwFlags & GF_BEGIN)) { POINT p{g.ptsLocation.x, g.ptsLocation.y}; ScreenToClient(h, &p); doc.wheel(p.x / doc.scale, p.y / doc.scale, (last.x - g.ptsLocation.x) / doc.scale, (last.y - g.ptsLocation.y) / doc.scale); } last = g.ptsLocation; shut((HGESTUREINFO)l); return 0; }
        break; }
      case WM_SETCURSOR: if (LOWORD(l) == HTCLIENT && (HWND)w == h) { SetCursor(cursor); return TRUE; } break;
      case WM_KEYDOWN: case WM_SYSKEYDOWN: {
        if (w == VK_PROCESSKEY) break; string k = keyName(w, l); Mods q = mods(); q.alt = m == WM_SYSKEYDOWN && (HIWORD(l) & KF_ALTDOWN);
        if (k == "ContextMenu" || (k == "F10" && q.shift)) { Node* f = doc.focus ? doc.focus.get() : doc.hover.get(); if (f) { Rect b = f->box(); doc.mouseUp(b.x + std::min(b.w / 2, 40.f), b.y + b.h / 2, 2, q); } return 0; }
        bool used = !k.empty() && doc.key(k, q); if (used && m == WM_SYSKEYDOWN) { swallow = true; return 0; } if (m == WM_SYSKEYDOWN) break; if (used && k.size() > 1) swallow = false; return 0; }
      case WM_SYSCHAR: if (swallow) { swallow = false; return 0; } break;
      case WM_CHAR: {
        u16 c = (u16)w; if (c < 32 || c == 127) return 0; if (GetKeyState(VK_CONTROL) < 0 && !(GetKeyState(VK_MENU) < 0)) return 0;
        u32 letter = c; if (c >= 0xD800 && c < 0xDC00) { highHalf = c; return 0; } if (c >= 0xDC00 && c < 0xE000) { if (!highHalf) return 0; letter = 0x10000 + ((u32)(highHalf - 0xD800) << 10) + (c - 0xDC00); highHalf = 0; }
        string s; putLetter(s, letter); if (!(c == ' ' && spaceUsed())) doc.type(s); return 0; }
      case WM_IME_SETCONTEXT: l &= ~ISC_SHOWUICOMPOSITIONWINDOW; break;
      case WM_IME_STARTCOMPOSITION: if (doc.focus && edit::isText(doc.focus.get())) caretAt(doc.caret(doc.focus.get())); return 0;
      case WM_IME_COMPOSITION: if (l & GCS_RESULTSTR) { string s = imeText(GCS_RESULTSTR); doc.composing(""); doc.type(s); } if (l & GCS_COMPSTR) doc.composing(imeText(GCS_COMPSTR)); else if (!(l & GCS_RESULTSTR)) doc.composing(""); return 0;
      case WM_IME_ENDCOMPOSITION: doc.composing(""); return 0;
      case WM_IME_CHAR: return 0;
      case WM_SETFOCUS: doc.windowFocus(true); return 0;
      case WM_KILLFOCUS: doc.windowFocus(false); return 0;
      case WM_ACTIVATE: if (LOWORD(w) != WA_INACTIVE) { if (!doc.covered) SetFocus(h); if (onActivated) onActivated(); } else doc.closePopup(); return 0;
      case WM_SETTINGCHANGE: doc.styler.calm = sys::calm(); break;
      case WM_DROPFILES: { auto d = (HDROP)w; vector<string> f; UINT n = DragQueryFileW(d, 0xFFFFFFFF, nullptr, 0); for (UINT i = 0; i < n && i < 100; i++) { wchar_t p[1024]; if (DragQueryFileW(d, i, p, 1024)) f.push_back(narrow(p)); } DragFinish(d); if (onFiles) onFiles(f); return 0; }
      case WM_QUERYENDSESSION: return TRUE;
      case WM_ENDSESSION: if (w && onSystemEnds) onSystemEnds(); return 0;
      case WM_CLOSE: if (!closing && onClose && !onClose()) return 0; closing = true; DestroyWindow(h); return 0;
      case WM_DESTROY: { access::gone(h); HWND was = h; h = nullptr; SetWindowLongPtrW(was, GWLP_USERDATA, 0); drop(); auto f = onGone; if (f) loop::post(f); return 0; }
    }
    return DefWindowProcW(h, m, w, l);
  }
  bool needsFirst = true, swallow = false;
  bool spaceUsed() { return doc.focus && !edit::isText(doc.focus.get()); }
};

LRESULT CALLBACK windowProc(HWND w, UINT m, WPARAM a, LPARAM b) {
  if (m == WM_NCCREATE) { auto* s = (WinWindow*)((CREATESTRUCTW*)b)->lpCreateParams; s->h = w; SetWindowLongPtrW(w, GWLP_USERDATA, (LONG_PTR)s); s->dpi = dpiOf(w); }
  auto* s = (WinWindow*)GetWindowLongPtrW(w, GWLP_USERDATA);
  return s ? s->message(m, a, b) : DefWindowProcW(w, m, a, b);
}

Fn balloonClicked; bool balloonUp = false;
void balloonGone() { if (!balloonUp) return; balloonUp = false; NOTIFYICONDATAW n{}; n.cbSize = sizeof n; n.hWnd = messenger; n.uID = 1; Shell_NotifyIconW(NIM_DELETE, &n); }
LRESULT CALLBACK messengerProc(HWND w, UINT m, WPARAM a, LPARAM b) {
  if (m == WM_LOOP) { loop::run(); if (inModal) for (auto* x : windows) if (x->needs || x->doc.dirty()) x->paintNow(); return 0; }
  if (m == WM_BALLOON) { UINT e = LOWORD(b); if (e == NIN_BALLOONUSERCLICK || e == WM_LBUTTONUP) { auto f = balloonClicked; balloonGone(); if (f) f(); } else if (e == NIN_BALLOONTIMEOUT || e == NIN_BALLOONHIDE) balloonGone(); return 0; }
  return DefWindowProcW(w, m, a, b);
}

void setup() {
  static bool made = false; if (made) return; made = true; mainThread = GetCurrentThreadId();
  typedef BOOL(WINAPI * Ctx)(HANDLE); auto aware = dllFunction<Ctx>("user32.dll", "SetProcessDpiAwarenessContext"); if (!aware || !aware((HANDLE)-4)) { if (!aware || !aware((HANDLE)-3)) SetProcessDPIAware(); }
  OleInitialize(nullptr);
  WNDCLASSEXW c{sizeof c}; c.lpfnWndProc = windowProc; c.hInstance = GetModuleHandleW(nullptr); c.lpszClassName = L"RadonWindow"; c.hCursor = nullptr; c.hIcon = LoadIconW(c.hInstance, MAKEINTRESOURCEW(1)); RegisterClassExW(&c);
  WNDCLASSEXW q{sizeof q}; q.lpfnWndProc = messengerProc; q.hInstance = c.hInstance; q.lpszClassName = L"RadonMessages"; RegisterClassExW(&q);
  messenger = CreateWindowExW(0, L"RadonMessages", L"", 0, 0, 0, 0, 0, HWND_MESSAGE, nullptr, c.hInstance, nullptr);
  loop::wake = [] { PostMessageW(messenger, WM_LOOP, 0, 0); };
}
}

std::unique_ptr<Window> Window::open(const Want& want, Window* owner) {
  setup();
  auto s = std::make_unique<WinWindow>(); s->back = want.back; s->minW = want.minW; s->minH = want.minH; s->drag = want.drag; s->resizable = want.resizable; s->doc.host = s.get(); s->doc.styler.calm = sys::calm();
  DWORD style = want.frame ? (want.resizable ? WS_OVERLAPPEDWINDOW : WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX) : WS_POPUP | WS_SYSMENU | WS_MINIMIZEBOX; style |= WS_CLIPCHILDREN;
  HWND over = owner ? (HWND)owner->handle() : nullptr; POINT at{0, 0}; GetCursorPos(&at); MONITORINFO m{sizeof m}; GetMonitorInfoW(over ? MonitorFromWindow(over, MONITOR_DEFAULTTONEAREST) : MonitorFromPoint(at, MONITOR_DEFAULTTOPRIMARY), &m);
  HWND h = CreateWindowExW(WS_EX_APPWINDOW, L"RadonWindow", wide(want.title).c_str(), style, m.rcWork.left + 10, m.rcWork.top + 10, 200, 200, want.frame ? nullptr : over, nullptr, GetModuleHandleW(nullptr), s.get());
  if (!h) return nullptr;
  s->dpi = dpiOf(h); RECT r{0, 0, (LONG)(want.w * s->dpi / 96 + .5f), (LONG)(want.h * s->dpi / 96 + .5f)}; framed(r, style, WS_EX_APPWINDOW, s->dpi);
  int w = std::min<int>(r.right - r.left, m.rcWork.right - m.rcWork.left), hh = std::min<int>(r.bottom - r.top, m.rcWork.bottom - m.rcWork.top), x = (m.rcWork.left + m.rcWork.right - w) / 2, y = (m.rcWork.top + m.rcWork.bottom - hh) / 2;
  windows.push_back(s.get()); s->ownIcon = LoadIconW(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(1));
  if (!want.frame) { static auto set = dllFunction<HRESULT(WINAPI*)(HWND, DWORD, LPCVOID, DWORD)>("dwmapi.dll", "DwmSetWindowAttribute"); int corners = 1; if (set && windowsVersion().build >= 22000) set(h, 33, &corners, sizeof corners); }
  s->setDark(want.dark); SetWindowPos(h, nullptr, x, y, w, hh, SWP_NOZORDER | SWP_NOACTIVATE); s->sized();
  if (want.shown) s->show(true);
  return s;
}

namespace sys {
int run() {
  setup(); MSG msg;
  static auto flush = dllFunction<HRESULT(WINAPI*)()>("dwmapi.dll", "DwmFlush"); static auto on = dllFunction<HRESULT(WINAPI*)(BOOL*)>("dwmapi.dll", "DwmIsCompositionEnabled");
  double lastFrame = 0;
  while (!ending) {
    loop::run();
    bool moving = false, painted = false;
    for (size_t i = 0; i < windows.size(); i++) { auto* w = windows[i]; if (w->needs || w->doc.dirty()) { w->paintNow(); painted = true; } moving |= w->needs; }
    if (ending) break;
    double wait = loop::due();
    if (moving) { BOOL comp = FALSE; if (painted && flush && on && SUCCEEDED(on(&comp)) && comp && ticksMs() - lastFrame < 12) flush(); double left = std::max(0.0, 15 - (ticksMs() - lastFrame)); wait = wait < 0 ? left : std::min(wait, left); }
    if (painted) lastFrame = ticksMs();
    if (wait != 0 || !moving) MsgWaitForMultipleObjectsEx(0, nullptr, wait < 0 ? INFINITE : (DWORD)ceil(wait), QS_ALLINPUT, MWMO_INPUTAVAILABLE);
    int n = 0; while (n++ < 50 && PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) { if (msg.message == WM_QUIT) { ending = true; endCode = (int)msg.wParam; break; } TranslateMessage(&msg); DispatchMessageW(&msg); }
  }
  balloonGone();
  return endCode;
}
void quit(int code) { ending = true; endCode = code; if (loop::wake) loop::wake(); }
bool quitting() { return ending; }

void notify(const string& title, const string& body, Fn clicked) {
  setup(); balloonGone(); NOTIFYICONDATAW n{}; n.cbSize = sizeof n; n.hWnd = messenger; n.uID = 1; n.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP | NIF_INFO; n.uCallbackMessage = WM_BALLOON; n.hIcon = LoadIconW(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(1));
  wcsncpy_s(n.szTip, L"Radon Player", _TRUNCATE); wcsncpy_s(n.szInfoTitle, wide(cutText(title, 60)).c_str(), _TRUNCATE); wcsncpy_s(n.szInfo, wide(cutText(body, 250)).c_str(), _TRUNCATE); n.dwInfoFlags = NIIF_USER | 0x20 /* NIIF_LARGE_ICON */; n.hBalloonIcon = LoadIconW(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(1)); 
  balloonClicked = std::move(clicked); balloonUp = Shell_NotifyIconW(NIM_ADD, &n) != FALSE;
  static int timer = 0; if (timer) loop::cancel(timer); timer = loop::after(15000, [] { timer = 0; balloonGone(); });
}
}
