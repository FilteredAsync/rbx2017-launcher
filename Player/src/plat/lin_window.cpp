// Our windows on Linux: plain X11 (on Wayland through XWayland, where the game
// is, too). Everything is painted into memory and what changed is sent over.
#include "plat/lin.h"
#include "base/assets.h"
#include "ui/image.h"
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <locale.h>
#include <malloc.h>
#include <poll.h>
#include <signal.h>
#include <unistd.h>

using XWin = XWindowId;
namespace {
struct LinWindow;
vector<LinWindow*> windows;
XDisplay* X = nullptr; int screen = 0; XWin messenger = 0; XIM im = nullptr; XIMStyle style = 0; int bell[2] = {-1, -1}; bool ending = false; int endCode = 0; volatile sig_atomic_t asked = 0;
std::atomic<bool> rung{false}; double systemScale = 1; bool still = false; XWin settingsOwner = 0; string clipText; bool clipOurs = false; Time lastTime = CurrentTime;

XAtomId atom(const char* name) { static std::map<string, XAtomId> all; auto i = all.find(name); if (i != all.end()) return i->second; return all[name] = XInternAtom(X, name, False); }
Bytes property(XWin w, const char* name, XAtomId type, int* format = nullptr, XAtomId* is = nullptr) {
  XAtomId t = 0; int f = 0; unsigned long n = 0, left = 0; unsigned char* d = nullptr; Bytes out; if (XGetWindowProperty(X, w, atom(name), 0, 1 << 22, False, type, &t, &f, &n, &left, &d) || !d) return out;
  out.assign(d, d + n * (f == 32 ? sizeof(long) : f / 8)); XFree(d); if (format) *format = f; if (is) *is = t; return out;
}
vector<unsigned long> numbers(XWin w, const char* name, XAtomId type) { int f = 0; Bytes b = property(w, name, type, &f); vector<unsigned long> out; if (f != 32) return out; out.resize(b.size() / sizeof(long)); memcpy(out.data(), b.data(), out.size() * sizeof(long)); return out; }
void tellRoot(XWin w, const char* what, long a = 0, long b = 0, long c = 0, long d = 0, long e = 0) { XEvent x{}; x.xclient.type = ClientMessage; x.xclient.window = w; x.xclient.message_type = atom(what); x.xclient.format = 32; x.xclient.data.l[0] = a; x.xclient.data.l[1] = b; x.xclient.data.l[2] = c; x.xclient.data.l[3] = d; x.xclient.data.l[4] = e; XSendEvent(X, DefaultRootWindow(X), False, SubstructureRedirectMask | SubstructureNotifyMask, &x); }
bool managed() { static bool is = [] { auto n = numbers(DefaultRootWindow(X), "_NET_SUPPORTING_WM_CHECK", XA_WINDOW); return !n.empty() && n[0]; }(); return is; }

// --- what the desktop says: its scale, and whether things may move -----------------------
void readSettings() {
  double scale = 0; still = false; settingsOwner = XGetSelectionOwner(X, atom(("_XSETTINGS_S" + str(screen)).c_str()));
  if (settingsOwner) {
    XSelectInput(X, settingsOwner, PropertyChangeMask | StructureNotifyMask); Bytes b = property(settingsOwner, "_XSETTINGS_SETTINGS", AnyPropertyType); bool big = !b.empty() && b[0] == 1; size_t at = 12; auto u32At = [&](size_t i) -> u32 { if (i + 4 > b.size()) return 0; return big ? (u32)b[i] << 24 | b[i + 1] << 16 | b[i + 2] << 8 | b[i + 3] : (u32)b[i + 3] << 24 | b[i + 2] << 16 | b[i + 1] << 8 | b[i]; };
    std::map<string, int> values; u32 n = u32At(8); for (u32 i = 0; i < n && at + 4 <= b.size(); i++) { int kind = b[at]; size_t len = big ? b[at + 2] << 8 | b[at + 3] : b[at + 3] << 8 | b[at + 2]; if (at + 4 + len > b.size()) break; string name((char*)&b[at + 4], len); at += 4 + (len + 3) / 4 * 4 + 4; if (kind == 0) { values[name] = (int)u32At(at); at += 4; } else if (kind == 1) at += 4 + (u32At(at) + 3) / 4 * 4; else at += 8; }
    int factor = values.count("Gdk/WindowScalingFactor") ? values["Gdk/WindowScalingFactor"] : 1, plain = values.count("Gdk/UnscaledDPI") ? values["Gdk/UnscaledDPI"] : 0; if (plain > 0) scale = factor * plain / 1024. / 96; else if (values.count("Xft/DPI") && values["Xft/DPI"] > 0) scale = values["Xft/DPI"] / 1024. / 96; still = values.count("Gtk/EnableAnimations") && !values["Gtk/EnableAnimations"];
  }
  if (!(scale > 0)) { XrmInitialize(); int f = 0; Bytes b = property(DefaultRootWindow(X), "RESOURCE_MANAGER", XA_STRING, &f); string all = asText(b); if (XrmDatabase db = XrmGetStringDatabase(all.c_str())) { char* kind = nullptr; XrmValue v; if (XrmGetResource(db, "Xft.dpi", "Xft.Dpi", &kind, &v) && v.addr) scale = toNumber(string(v.addr)) / 96; XrmDestroyDatabase(db); } }
  string own = sys::environment("RADON_SCALE"); if (!own.empty()) scale = toNumber(own); if (!(scale >= 1)) scale = 1; if (scale > 4) scale = 4; systemScale = round(scale * 20) / 20;
}
IRect screenArea() { // of the first monitor, without the panels
  struct Monitor { XAtomId name; Bool primary, automatic; int outputs, x, y, w, h, mw, mh; unsigned long* o; }; static void* d = dlopen("libXrandr.so.2", RTLD_NOW); static auto get = d ? (Monitor * (*)(XDisplay*, XWin, Bool, int*)) dlsym(d, "XRRGetMonitors") : nullptr; static auto gone = d ? (void (*)(Monitor*))dlsym(d, "XRRFreeMonitors") : nullptr;
  IRect r{0, 0, DisplayWidth(X, screen), DisplayHeight(X, screen)}; int n = 0; if (Monitor* m = get && gone ? get(X, DefaultRootWindow(X), True, &n) : nullptr) { for (int i = 0; i < n; i++) if (!i || m[i].primary) r = {m[i].x, m[i].y, m[i].x + m[i].w, m[i].y + m[i].h}; gone(m); }
  auto w = numbers(DefaultRootWindow(X), "_NET_WORKAREA", XA_CARDINAL); if (w.size() >= 4) { IRect a{std::max(r.x0, (int)w[0]), std::max(r.y0, (int)w[1]), std::min(r.x1, (int)(w[0] + w[2])), std::min(r.y1, (int)(w[1] + w[3]))}; if (a.w() > 200 && a.h() > 200) r = a; } return r;
}

string keyName(KeySym k) {
  switch (k) {
    case XK_Return: case XK_KP_Enter: return "Enter"; case XK_Escape: return "Escape"; case XK_Tab: case XK_ISO_Left_Tab: return "Tab"; case XK_BackSpace: return "Backspace"; case XK_Delete: case XK_KP_Delete: return "Delete"; case XK_Insert: case XK_KP_Insert: return "Insert"; case XK_space: case XK_KP_Space: return " ";
    case XK_Left: case XK_KP_Left: return "ArrowLeft"; case XK_Right: case XK_KP_Right: return "ArrowRight"; case XK_Up: case XK_KP_Up: return "ArrowUp"; case XK_Down: case XK_KP_Down: return "ArrowDown"; case XK_Home: case XK_KP_Home: return "Home"; case XK_End: case XK_KP_End: return "End"; case XK_Prior: case XK_KP_Prior: return "PageUp"; case XK_Next: case XK_KP_Next: return "PageDown";
    case XK_Shift_L: case XK_Shift_R: return "Shift"; case XK_Control_L: case XK_Control_R: return "Control"; case XK_Alt_L: case XK_Alt_R: return "Alt"; case XK_Menu: return "ContextMenu"; case XK_Super_L: case XK_Super_R: return "Meta";
  }
  if (k >= XK_F1 && k <= XK_F24) return "F" + str((int)(k - XK_F1 + 1)); if (k >= 0x20 && k < 0x7F) return lower(string(1, (char)k)); if (k >= 0xA0 && k < 0x100) { string s; putLetter(s, (u32)k); return lower(s); } return "";
}
Mods mods(unsigned s) { Mods m; m.ctrl = s & ControlMask; m.shift = s & ShiftMask; m.alt = s & Mod1Mask; return m; }

// --- the clipboard -------------------------------------------------------------------------
void answerClip(const XSelectionRequestEvent& q) {
  XEvent r{}; r.xselection.type = SelectionNotify; r.xselection.requestor = q.requestor; r.xselection.selection = q.selection; r.xselection.target = q.target; r.xselection.time = q.time; r.xselection.property = 0; XAtomId to = q.property ? q.property : q.target, text = atom("UTF8_STRING");
  if (clipOurs) { if (q.target == atom("TARGETS")) { XAtomId all[] = {atom("TARGETS"), text, atom("text/plain;charset=utf-8"), atom("text/plain"), XA_STRING}; XChangeProperty(X, q.requestor, to, XA_ATOM, 32, PropModeReplace, (u8*)all, 5); r.xselection.property = to; } else if (q.target == text || q.target == XA_STRING || q.target == atom("text/plain") || q.target == atom("text/plain;charset=utf-8")) { XChangeProperty(X, q.requestor, to, q.target, 8, PropModeReplace, (const u8*)clipText.data(), (int)std::min<size_t>(clipText.size(), 1 << 20)); r.xselection.property = to; } }
  XSendEvent(X, q.requestor, False, 0, &r);
}
bool waitEvent(int type, XEvent& e, double ms) { // one for the messenger; the others stay in their row
  double until = ticksMs() + ms; while (!XCheckTypedWindowEvent(X, messenger, type, &e)) { XEvent q; while (XCheckTypedWindowEvent(X, messenger, SelectionRequest, &q)) answerClip(q.xselectionrequest); double left = until - ticksMs(); if (left <= 0) return false; pollfd p{ConnectionNumber(X), POLLIN, 0}; XFlush(X); poll(&p, 1, (int)std::min(left, 50.)); } return true;
}
string ask(XAtomId selection, XAtomId target, double ms = 1000) {
  const char* to = "RADON_CLIP"; XDeleteProperty(X, messenger, atom(to)); XConvertSelection(X, selection, target, atom(to), messenger, lastTime); XEvent e; if (!waitEvent(SelectionNotify, e, ms) || !e.xselection.property) return "";
  XAtomId is = 0; Bytes b = property(messenger, to, AnyPropertyType, nullptr, &is); if (is != atom("INCR")) { XDeleteProperty(X, messenger, atom(to)); return asText(b); }
  string all; while (XCheckTypedWindowEvent(X, messenger, PropertyNotify, &e)) {} XDeleteProperty(X, messenger, atom(to)); // a large one comes in pieces
  for (;;) { if (!waitEvent(PropertyNotify, e, 2000)) break; if (e.xproperty.atom != atom(to) || e.xproperty.state != PropertyNewValue) continue; b = property(messenger, to, AnyPropertyType); XDeleteProperty(X, messenger, atom(to)); if (b.empty() || all.size() > (64u << 20)) break; all += asText(b); } return all;
}

struct LinWindow : Window {
  XWin h = 0; GC gc = nullptr; XIC ic = nullptr; XImage* image = nullptr; vector<u32> pixels; int bw = 0, bh = 0, cw = 0, ch = 0; float scale = 1, minW = 0, minH = 0; bool drag = false, resizable = true, framed = true, needs = true, mapped = false, full = false, closing = false, focusIn = false, hidden = false, painted = false, moved = false; Color back = 0;
  int shape = -1; double lastClick = 0; int lastX = -99, lastY = -99, clicks = 0, lastButton = -1; vector<wchar_t> typing; XIMCallback calls[4]; XWin dragFrom = 0; bool dragFiles = false; IRect was;

  ~LinWindow() override { gone(); windows.erase(std::remove(windows.begin(), windows.end(), this), windows.end()); }
  void gone() { if (!h) return; if (ic) XDestroyIC(ic); ic = nullptr; if (image) { image->data = nullptr; XDestroyImage(image); image = nullptr; } if (gc) XFreeGC(X, gc); gc = nullptr; XWin w = h; h = 0; XDestroyWindow(X, w); XFlush(X); pixels = vector<u32>(); bw = bh = 0; }
  bool buffer(int w, int hh) {
    if (image && bw >= w && bh >= hh && bw <= w + 200 && bh <= hh + 200) return true; if (image) { image->data = nullptr; XDestroyImage(image); } pixels.assign((size_t)w * hh, 0); bw = w; bh = hh;
    image = XCreateImage(X, DefaultVisual(X, screen), (unsigned)DefaultDepth(X, screen), ZPixmap, 0, (char*)pixels.data(), (unsigned)w, (unsigned)hh, 32, w * 4); if (image && image->bits_per_pixel != 32) { image->data = nullptr; XDestroyImage(image); image = nullptr; } return image != nullptr;
  }

  // --- Host ---
  void needFrame() override { needs = true; }
  void setCursor(Cursor c) override { int s = c == Cursor::Pointer ? XC_hand2 : c == Cursor::Text ? XC_xterm : c == Cursor::Grab || c == Cursor::Grabbing ? XC_fleur : XC_left_ptr; if (s == shape || !h) return; shape = s; static std::map<int, XCursorId> made; auto& m = made[s]; if (!m) m = XCreateFontCursor(X, (unsigned)s); XDefineCursor(X, h, m); }
  string clipboard() override { if (clipOurs) return clipText; return replaced(ask(atom("CLIPBOARD"), atom("UTF8_STRING")), "\r\n", "\n"); }
  void setClipboard(const string& s) override { clipText = s; XSetSelectionOwner(X, atom("CLIPBOARD"), messenger, lastTime); clipOurs = XGetSelectionOwner(X, atom("CLIPBOARD")) == messenger; }
  void caretAt(Rect r) override { if (!ic) return; XPoint p{(short)(r.x * doc.scale), (short)((r.y + r.h) * doc.scale)}; XVaNestedList a = XVaCreateNestedList(0, XNSpotLocation, &p, nullptr); XSetICValues(ic, XNPreeditAttributes, a, nullptr); XFree(a); }
  bool focused() override { return focusIn; }

  // --- painting ---
  void put(const IRect& r) { if (image && h && r.w() > 0 && r.h() > 0) XPutImage(X, h, gc, image, r.x0, r.y0, r.x0, r.y0, (unsigned)r.w(), (unsigned)r.h()); }
  void paintNow() override {
    if (!h || doc.covered || cw <= 0 || ch <= 0 || !mapped || hidden) { needs = false; return; } if (!buffer(cw, ch)) { needs = false; return; }
    needs = false; Surface s{cw, ch, bw, pixels.data()}; auto parts = doc.frame(s); for (auto& r : parts) put(r); painted = true; if (doc.animating) needs = true;
  }
  void sized(int w, int hh) { if (w == cw && hh == ch && scale == (float)systemScale) return; cw = w; ch = hh; scale = (float)systemScale; if (w > 0 && hh > 0) { doc.resize(w, hh, scale); doc.invalidate(); paintNow(); } }
  void hints() { XSizeHints s{}; if (!resizable) { s.flags = PMinSize | PMaxSize; s.min_width = s.max_width = cw; s.min_height = s.max_height = ch; } else if (minW > 0) { s.flags = PMinSize; s.min_width = (int)(minW * scale); s.min_height = (int)(minH * scale); } s.flags |= PWinGravity; s.win_gravity = StaticGravity; XSetWMNormalHints(X, h, &s); }

  // --- what the program does with it ---
  void show(bool activate) override { if (!h) return; mapped = true; XMapWindow(X, h); if (!managed()) { XSync(X, False); if (activate) XSetInputFocus(X, h, RevertToPointerRoot, CurrentTime); } doc.invalidate(); paintNow(); if (activate && managed()) tellRoot(h, "_NET_ACTIVE_WINDOW", 1, (long)lastTime); XFlush(X); }
  void hide() override { if (!h) return; mapped = false; XWithdrawWindow(X, h, screen); XFlush(X); }
  void minimize() override { if (h) { XIconifyWindow(X, h, screen); XFlush(X); } }
  void restore() override { if (h) { mapped = true; XMapWindow(X, h); tellRoot(h, "_NET_ACTIVE_WINDOW", 2, (long)lastTime); XFlush(X); } }
  bool minimized() const override { return mapped && hidden; }
  bool visible() const override { return h && mapped; }
  bool active() const override { return focusIn; }
  void front() override { if (!h) return; mapped = true; XMapRaised(X, h); if (managed()) tellRoot(h, "_NET_ACTIVE_WINDOW", 2, (long)lastTime); else { XSync(X, False); XSetInputFocus(X, h, RevertToPointerRoot, CurrentTime); } XFlush(X); needs = true; }
  void close() override { closing = true; destroyed(); }
  void destroyed() { if (!h) return; mapped = false; gone(); auto f = onGone; if (f) loop::post(f); }
  void setTitle(const string& s) override { if (!h) return; XChangeProperty(X, h, atom("_NET_WM_NAME"), atom("UTF8_STRING"), 8, PropModeReplace, (const u8*)s.data(), (int)s.size()); XStoreName(X, h, s.c_str()); }
  void setDark(bool on) override { if (!h) return; const char* t = on ? "dark" : "light"; XChangeProperty(X, h, atom("_GTK_THEME_VARIANT"), atom("UTF8_STRING"), 8, PropModeReplace, (const u8*)t, (int)strlen(t)); }
  void setIconOf(const string& program) override { setIcon(program); }
  void setIcon(const string& program);
  void state(bool on, const char* a) { tellRoot(h, "_NET_WM_STATE", on ? 1 : 0, (long)atom(a), 0, 1); }
  void fullScreen(bool on) override {
    if (on == full || !h) return; full = on; if (managed()) { if (!mapped) { XAtomId a = atom("_NET_WM_STATE_FULLSCREEN"); XChangeProperty(X, h, atom("_NET_WM_STATE"), XA_ATOM, 32, PropModeReplace, (u8*)&a, on ? 1 : 0); } else state(on, "_NET_WM_STATE_FULLSCREEN"); XFlush(X); return; }
    if (on) { XWindowAttributes a; XGetWindowAttributes(X, h, &a); was = {a.x, a.y, a.x + a.width, a.y + a.height}; XMoveResizeWindow(X, h, 0, 0, (unsigned)DisplayWidth(X, screen), (unsigned)DisplayHeight(X, screen)); XRaiseWindow(X, h); } else XMoveResizeWindow(X, h, was.x0, was.y0, (unsigned)was.w(), (unsigned)was.h()); XFlush(X);
  }
  bool isFullScreen() const override { return full; }
  void setSize(float w, float hh) override { if (!h) return; int a = (int)(w * scale + .5f), b = (int)(hh * scale + .5f); if (!resizable) { XSizeHints s{}; s.flags = PMinSize | PMaxSize; s.min_width = s.max_width = a; s.min_height = s.max_height = b; XSetWMNormalHints(X, h, &s); } XResizeWindow(X, h, (unsigned)a, (unsigned)b); sized(a, b); XFlush(X); }
  void progress(float) override {} // no desktop agrees on one
  void attention() override { if (!h) return; XWMHints* w = XGetWMHints(X, h); if (!w) w = XAllocWMHints(); w->flags |= XUrgencyHint; XSetWMHints(X, h, w); XFree(w); state(true, "_NET_WM_STATE_DEMANDS_ATTENTION"); XFlush(X); }
  void* handle() const override { return (void*)(uintptr_t)h; }
  IRect inside() const override { return {0, 0, cw, ch}; }

  // --- what happens to it ---
  void key(XKeyEvent& e) {
    char some[256] = ""; string text; KeySym sym = 0; lastTime = e.time; int n; if (ic) { int st = 0; n = Xutf8LookupString(ic, &e, some, sizeof some - 1, &sym, &st); if (st == XBufferOverflow) { text.resize((size_t)n); n = Xutf8LookupString(ic, &e, &text[0], n, &sym, &st); } else text.assign(some, (size_t)std::max(0, n)); if (st == XLookupChars) sym = 0; else if (st == XLookupKeySym) text.clear(); else if (st == XLookupNone) return; }
    else { n = XLookupString(&e, some, sizeof some - 1, &sym, nullptr); for (int i = 0; i < n; i++) putLetter(text, (u8)some[i]); }
    Mods m = mods(e.state); string k; if (e.keycode) { KeySym plain = XLookupKeysym(&e, 0); k = keyName(sym); if (k.empty() || m.ctrl || (sym >= 0x20 && sym < 0x7F)) { string p = keyName(plain); if (!p.empty()) k = p; } if (sym >= XK_KP_0 && sym <= XK_KP_9) k = string(1, (char)('0' + (sym - XK_KP_0))); }
    if (k == "ContextMenu" || (k == "F10" && m.shift)) { Node* f = doc.focus ? doc.focus.get() : doc.hover.get(); if (f) { Rect b = f->box(); doc.mouseUp(b.x + std::min(b.w / 2, 40.f), b.y + b.h / 2, 2, m); } return; }
    if (!k.empty() && doc.key(k, m) && k.size() > 1) return; if (text.empty() || (u8)text[0] < 32 || text[0] == 127 || (m.ctrl && !(e.state & Mod5Mask)) || (m.alt && e.keycode)) return; if (text == " " && doc.focus && !edit::isText(doc.focus.get())) return; doc.type(text);
  }
  void button(XButtonEvent& e, bool down) {
    lastTime = e.time; float x = e.x / doc.scale, y = e.y / doc.scale; Mods m = mods(e.state); if (e.button >= 4 && e.button <= 7) { if (down) { float d = 53; doc.wheel(x, y, e.button == 6 ? -d : e.button == 7 ? d : 0, e.button == 4 ? -d : e.button == 5 ? d : 0, m); } return; }
    if (e.button == 8 || e.button == 9) { if (!down && onMouseBack) onMouseBack(e.button == 9); return; } if (e.button < 1 || e.button > 3) return; int b = e.button == 1 ? 0 : e.button == 2 ? 1 : 2; if (!down) { doc.mouseUp(x, y, b, m); return; }
    if (drag && b == 0) { bool on = false; for (Node* n = doc.hit(x, y); n; n = n->parent) if (n->tag == W_button || n->tag == W_input || n->tag == W_select) on = true; if (!on) { XUngrabPointer(X, e.time); tellRoot(h, "_NET_WM_MOVERESIZE", e.x_root, e.y_root, 8, 1, 1); return; } }
    double t = (double)e.time; clicks = b == lastButton && t - lastClick <= 400 && abs(e.x - lastX) <= 4 && abs(e.y - lastY) <= 4 ? clicks + 1 : 1; if (clicks > 3) clicks = 1; lastClick = t; lastX = e.x; lastY = e.y; lastButton = b; if (!managed() && !focusIn) XSetInputFocus(X, h, RevertToPointerRoot, CurrentTime); doc.mouseDown(x, y, b, clicks, m);
  }
  void dropped(XClientMessageEvent& e) { // files dragged onto it (XDND)
    auto reply = [&](const char* what, long b, long c) { XEvent x{}; x.xclient.type = ClientMessage; x.xclient.window = dragFrom; x.xclient.message_type = atom(what); x.xclient.format = 32; x.xclient.data.l[0] = (long)h; x.xclient.data.l[1] = b; x.xclient.data.l[4] = c; XSendEvent(X, dragFrom, False, 0, &x); };
    if (e.message_type == atom("XdndEnter")) { dragFrom = (XWin)e.data.l[0]; dragFiles = false; vector<unsigned long> kinds; if (e.data.l[1] & 1) kinds = numbers(dragFrom, "XdndTypeList", XA_ATOM); else for (int i = 2; i < 5; i++) kinds.push_back((unsigned long)e.data.l[i]); for (auto k : kinds) if (k == atom("text/uri-list")) dragFiles = true; }
    else if (e.message_type == atom("XdndPosition")) reply("XdndStatus", dragFiles && onFiles ? 1 : 0, dragFiles && onFiles ? (long)atom("XdndActionCopy") : 0);
    else if (e.message_type == atom("XdndDrop")) { vector<string> f; if (dragFiles && onFiles) { lastTime = (Time)e.data.l[2]; for (auto& l : split(replaced(ask(atom("XdndSelection"), atom("text/uri-list")), "\r", ""), "\n")) { if (!starts(l, "file://")) continue; string p = l.substr(7); size_t s = p.find('/'); if (s != string::npos) f.push_back(urlDecode(p.substr(s))); } } reply("XdndFinished", f.empty() ? 0 : 1, f.empty() ? 0 : (long)atom("XdndActionCopy")); if (!f.empty()) onFiles(f); }
  }
  void event(XEvent& e) {
    switch (e.type) {
      case Expose: if (doc.covered || !painted) { XSetForeground(X, gc, doc.covered ? 0 : back & 0xFFFFFF); XFillRectangle(X, h, gc, e.xexpose.x, e.xexpose.y, (unsigned)e.xexpose.width, (unsigned)e.xexpose.height); } else { IRect r{e.xexpose.x, e.xexpose.y, std::min(cw, e.xexpose.x + e.xexpose.width), std::min(ch, e.xexpose.y + e.xexpose.height)}; put(r); } break;
      case ConfigureNotify: { if (e.xconfigure.window != h) break; XEvent n; while (XCheckTypedWindowEvent(X, h, ConfigureNotify, &n)) e = n; sized(e.xconfigure.width, e.xconfigure.height); if (onPlaced) onPlaced(); break; }
      case MapNotify: if (e.xmap.window == h) { hidden = false; needs = true; } break;
      case PropertyNotify: if (e.xproperty.atom == atom("_NET_WM_STATE") || e.xproperty.atom == atom("WM_STATE")) { bool was = hidden; hidden = false; bool f = false; for (auto a : numbers(h, "_NET_WM_STATE", XA_ATOM)) { if (a == atom("_NET_WM_STATE_HIDDEN")) hidden = true; if (a == atom("_NET_WM_STATE_FULLSCREEN")) f = true; } auto s = numbers(h, "WM_STATE", AnyPropertyType); if (!s.empty() && s[0] == 3) hidden = true; if (managed() && mapped) full = f; if (was && !hidden) { doc.invalidate(); needs = true; if (onPlaced) onPlaced(); } } break;
      case FocusIn: if (e.xfocus.detail == NotifyPointer || e.xfocus.mode == NotifyGrab) break; focusIn = true; if (ic) XSetICFocus(ic); if (!doc.covered) doc.windowFocus(true); if (onActivated) onActivated(); break;
      case FocusOut: if (e.xfocus.detail == NotifyPointer || e.xfocus.mode == NotifyGrab || e.xfocus.detail == NotifyInferior) break; focusIn = false; if (ic) XUnsetICFocus(ic); doc.windowFocus(false); doc.closePopup(); break;
      case KeyPress: key(e.xkey); break;
      case ButtonPress: button(e.xbutton, true); break; case ButtonRelease: button(e.xbutton, false); break;
      case MotionNotify: { XEvent n; while (XCheckTypedWindowEvent(X, h, MotionNotify, &n)) e = n; lastTime = e.xmotion.time; doc.mouseMove(e.xmotion.x / doc.scale, e.xmotion.y / doc.scale, mods(e.xmotion.state)); break; }
      case LeaveNotify: if (e.xcrossing.mode == NotifyNormal && !(e.xcrossing.state & (Button1Mask | Button2Mask | Button3Mask))) doc.mouseLeave(); break;
      case EnterNotify: doc.mouseMove(e.xcrossing.x / doc.scale, e.xcrossing.y / doc.scale, mods(e.xcrossing.state)); break;
      case ClientMessage: if (e.xclient.message_type == atom("WM_PROTOCOLS")) { if ((XAtomId)e.xclient.data.l[0] == atom("WM_DELETE_WINDOW")) { if (!closing && onClose && !onClose()) break; closing = true; destroyed(); } else if ((XAtomId)e.xclient.data.l[0] == atom("_NET_WM_PING")) { e.xclient.window = DefaultRootWindow(X); XSendEvent(X, DefaultRootWindow(X), False, SubstructureRedirectMask | SubstructureNotifyMask, &e); } } else dropped(e.xclient); break;
      case DestroyNotify: if (e.xdestroywindow.window == h) { h = 0; } break;
    }
  }
  // what an input method has in the making
  void showTyping() { string s; for (wchar_t c : typing) putLetter(s, (u32)c); doc.composing(s); }
  static int begin(XIC, XPointer me, XPointer) { ((LinWindow*)me)->typing.clear(); return -1; }
  static void done(XIC, XPointer me, XPointer) { auto* w = (LinWindow*)me; w->typing.clear(); w->showTyping(); }
  static void draw(XIC, XPointer me, XPointer data) {
    auto* w = (LinWindow*)me; auto* d = (XIMPreeditDrawCallbackStruct*)data; if (!d) return; auto& t = w->typing; size_t a = std::min<size_t>((size_t)std::max(0, d->chg_first), t.size()), b = std::min<size_t>(a + (size_t)std::max(0, d->chg_length), t.size()); t.erase(t.begin() + (long)a, t.begin() + (long)b);
    if (d->text && d->text->length) { vector<wchar_t> n; if (d->text->encoding_is_wchar && d->text->string.wide_char) n.assign(d->text->string.wide_char, d->text->string.wide_char + d->text->length); else if (!d->text->encoding_is_wchar && d->text->string.multi_byte) { const char* p = d->text->string.multi_byte; mbstate_t st{}; for (int i = 0; i < d->text->length; i++) { wchar_t c; size_t k = mbrtowc(&c, p, 16, &st); if (!k || k > 16) break; n.push_back(c); p += k; } } t.insert(t.begin() + (long)a, n.begin(), n.end()); } w->showTyping();
  }
  static void caret(XIC, XPointer, XPointer) {}
  void input() {
    if (!im) return; if (style & XIMPreeditCallbacks) { calls[0] = {(XPointer)this, (XIMProc)(void*)begin}; calls[1] = {(XPointer)this, (XIMProc)(void*)done}; calls[2] = {(XPointer)this, (XIMProc)(void*)draw}; calls[3] = {(XPointer)this, (XIMProc)(void*)caret}; XPoint p{0, 0}; XVaNestedList a = XVaCreateNestedList(0, XNSpotLocation, &p, XNPreeditStartCallback, &calls[0], XNPreeditDoneCallback, &calls[1], XNPreeditDrawCallback, &calls[2], XNPreeditCaretCallback, &calls[3], nullptr); ic = XCreateIC(im, XNInputStyle, style, XNClientWindow, h, XNFocusWindow, h, XNPreeditAttributes, a, nullptr); XFree(a); }
    if (!ic) ic = XCreateIC(im, XNInputStyle, XIMPreeditNothing | XIMStatusNothing, XNClientWindow, h, XNFocusWindow, h, nullptr);
  }
};

void ring() { if (bell[1] >= 0 && !rung.exchange(true)) { char c = 1; (void)!write(bell[1], &c, 1); } }
void onSignal(int) { asked = 1; char c = 1; (void)!write(bell[1], &c, 1); }
int onError(XDisplay* d, XErrorEvent* e) { char t[200] = ""; XGetErrorText(d, e->error_code, t, sizeof t); static int said = 0; if (said++ < 20) logs::say("launcher", string("X11: ") + t + " (request " + str(e->request_code) + ")"); return 0; }
int onLost(XDisplay*) { logs::say("launcher", "The display is gone."); for (auto* w : windows) if (w->onSystemEnds) w->onSystemEnds(); _exit(0); }

bool setup() {
  static int state = 0; if (state) return state > 0; if (pipe(bell)) { state = -1; return false; } for (int f : bell) { fcntl(f, F_SETFL, O_NONBLOCK); fcntl(f, F_SETFD, FD_CLOEXEC); } loop::wake = ring; setlocale(LC_CTYPE, ""); X = XOpenDisplay(nullptr); if (!X) { state = -1; return false; } state = 1; fcntl(ConnectionNumber(X), F_SETFD, FD_CLOEXEC); screen = DefaultScreen(X);
  XSetErrorHandler(onError); XSetIOErrorHandler(onLost); struct sigaction a{}; a.sa_handler = onSignal; for (int s : {SIGTERM, SIGINT, SIGHUP}) sigaction(s, &a, nullptr); signal(SIGPIPE, SIG_IGN);
  messenger = XCreateSimpleWindow(X, DefaultRootWindow(X), -10, -10, 1, 1, 0, 0, 0); XSelectInput(X, messenger, PropertyChangeMask); readSettings(); XSetLocaleModifiers(""); im = XOpenIM(X, nullptr, nullptr, nullptr); if (!im) { XSetLocaleModifiers("@im=none"); im = XOpenIM(X, nullptr, nullptr, nullptr); }
  if (im) { XIMStyles* all = nullptr; XGetIMValues(im, XNQueryInputStyle, &all, nullptr); if (all) { for (int i = 0; i < all->count_styles; i++) { XIMStyle s = all->supported_styles[i]; if (s == (XIMPreeditCallbacks | XIMStatusNothing)) style = s; else if (!style && s == (XIMPreeditNothing | XIMStatusNothing)) style = s; } XFree(all); } } return true;
}
void LinWindow::setIcon(const string& program) {
  if (!h) return; static vector<unsigned long> own; static string from; static vector<unsigned long> other; auto add = [](vector<unsigned long>& to, const Bytes& file) { Bitmap b; string bad; BitmapRef r = readImage(file, bad); if (!r || r->w <= 0) return; b = *r; to.push_back((unsigned long)b.w); to.push_back((unsigned long)b.h); for (u32 p : b.px) { u32 a = p >> 24; if (a && a < 255) { u32 r = std::min(255u, (p >> 16 & 255) * 255 / a), g = std::min(255u, (p >> 8 & 255) * 255 / a), c = std::min(255u, (p & 255) * 255 / a); p = a << 24 | r << 16 | g << 8 | c; } to.push_back(p); } };
  if (own.empty()) add(own, asset("boot-logo.png")); if (!program.empty() && program != from) { from = program; other.clear(); for (auto& b : iconsOf(program)) add(other, b); } auto& use = program.empty() || other.empty() ? own : other; if (!use.empty()) XChangeProperty(X, h, atom("_NET_WM_ICON"), XA_CARDINAL, 32, PropModeReplace, (u8*)use.data(), (int)use.size()); XFlush(X);
}
void deliver(XEvent& e) {
  if (XFilterEvent(&e, 0)) return; if (e.type == SelectionRequest) { answerClip(e.xselectionrequest); return; } if (e.type == SelectionClear && e.xselectionclear.selection == atom("CLIPBOARD")) { clipOurs = false; clipText.clear(); return; } if (e.type == MappingNotify) { XRefreshKeyboardMapping(&e.xmapping); return; }
  if (settingsOwner && e.xany.window == settingsOwner) { double s = systemScale; readSettings(); for (auto* w : windows) { w->doc.styler.calm = still; if (s != systemScale) w->setSize((float)(w->cw / s), (float)(w->ch / s)); } return; }
  for (size_t i = 0; i < windows.size(); i++) if (windows[i]->h && windows[i]->h == e.xany.window) { windows[i]->event(e); return; }
}
}

XDisplay* display() { setup(); return X; }
bool calmDesktop() { return setup() && still; }

std::unique_ptr<Window> Window::open(const Want& want, Window* owner) {
  if (!setup()) { fprintf(stderr, "Radon Player needs a desktop (no X11 display).\n"); return nullptr; }
  auto s = std::make_unique<LinWindow>(); s->back = want.back; s->minW = want.minW; s->minH = want.minH; s->drag = want.drag; s->resizable = want.resizable; s->framed = want.frame; s->scale = (float)systemScale; s->doc.host = s.get(); s->doc.styler.calm = still; IRect a = screenArea(); int w = std::min((int)(want.w * systemScale + .5), a.w()), hh = std::min((int)(want.h * systemScale + .5), a.h()), x = (a.x0 + a.x1 - w) / 2, y = (a.y0 + a.y1 - hh) / 2;
  XSetWindowAttributes at{}; at.background_pixel = want.back & 0xFFFFFF; at.bit_gravity = NorthWestGravity; at.event_mask = ExposureMask | StructureNotifyMask | PropertyChangeMask | FocusChangeMask | KeyPressMask | KeyReleaseMask | ButtonPressMask | ButtonReleaseMask | PointerMotionMask | EnterWindowMask | LeaveWindowMask; XWin h = XCreateWindow(X, DefaultRootWindow(X), x, y, (unsigned)w, (unsigned)hh, 0, CopyFromParent, InputOutput, CopyFromParent, CWBackPixel | CWBitGravity | CWEventMask, &at); if (!h) return nullptr;
  s->h = h; s->gc = XCreateGC(X, h, 0, nullptr); windows.push_back(s.get()); XAtomId p[] = {atom("WM_DELETE_WINDOW"), atom("_NET_WM_PING")}; XSetWMProtocols(X, h, p, 2); char name[] = "radon-player", kind[] = "Radon Player"; XClassHint c{name, kind}; XSetClassHint(X, h, &c); XWMHints wh{}; wh.flags = InputHint | StateHint; wh.input = True; wh.initial_state = NormalState; XSetWMHints(X, h, &wh); char host[256] = ""; gethostname(host, 255); char* hp = host; XTextProperty tp; if (XStringListToTextProperty(&hp, 1, &tp)) { XSetWMClientMachine(X, h, &tp); XFree(tp.value); } unsigned long pid = (unsigned long)getpid(); XChangeProperty(X, h, atom("_NET_WM_PID"), XA_CARDINAL, 32, PropModeReplace, (u8*)&pid, 1);
  unsigned long five = 5; XChangeProperty(X, h, atom("XdndAware"), XA_ATOM, 32, PropModeReplace, (u8*)&five, 1); XAtomId type = atom(want.frame ? "_NET_WM_WINDOW_TYPE_NORMAL" : "_NET_WM_WINDOW_TYPE_DIALOG"); XChangeProperty(X, h, atom("_NET_WM_WINDOW_TYPE"), XA_ATOM, 32, PropModeReplace, (u8*)&type, 1); if (!want.frame) { unsigned long m[5] = {2, 0, 0, 0, 0}; XChangeProperty(X, h, atom("_MOTIF_WM_HINTS"), atom("_MOTIF_WM_HINTS"), 32, PropModeReplace, (u8*)m, 5); } if (owner) XSetTransientForHint(X, h, (XWin)(uintptr_t)owner->handle());
  s->setTitle(want.title); s->setDark(want.dark); s->setIcon(""); s->input(); s->cw = w; s->ch = hh; s->hints(); s->setCursor(Cursor::Default); s->doc.resize(w, hh, s->scale); if (want.shown) s->show(true); return s;
}

void pump(const std::function<bool()>& done) {
  if (!setup()) return; double lastFrame = 0; static double tidyAt = 0, tidied = -1e9; // what a page took and gave back goes back to the system
  while (!done()) {
    loop::run(); if (asked) { asked = 0; for (auto* w : windows) if (w->onSystemEnds) w->onSystemEnds(); sys::quit(0); } bool moving = false; for (size_t i = 0; i < windows.size(); i++) { auto* w = windows[i]; if (w->needs || w->doc.dirty()) { double left = 15 - (ticksMs() - lastFrame); if (left > 1 && w->doc.animating) { moving = true; continue; } w->paintNow(); w->moved = true; } moving |= w->needs; } bool any = false; for (auto* w : windows) { any |= w->moved; w->moved = false; } if (any) { lastFrame = ticksMs(); if (!tidyAt) tidyAt = std::max(lastFrame + 3000, tidied + 20000); } if (tidyAt && ticksMs() >= tidyAt) { malloc_trim(0); tidied = ticksMs(); tidyAt = 0; }
    if (done()) break; XFlush(X); double wait = loop::due(); if (tidyAt) { double left = std::max(0., tidyAt - ticksMs()); wait = wait < 0 ? left : std::min(wait, left); } if (moving) { double left = std::max(0., 15 - (ticksMs() - lastFrame)); wait = wait < 0 ? left : std::min(wait, left); }
    if (!XEventsQueued(X, QueuedAfterFlush) && wait != 0) { pollfd p[2] = {{ConnectionNumber(X), POLLIN, 0}, {bell[0], POLLIN, 0}}; poll(p, 2, wait < 0 ? -1 : (int)ceil(wait)); } { char b[64]; rung = false; while (read(bell[0], b, sizeof b) > 0) {} }
    for (int n = 0; n < 50 && XPending(X); n++) { XEvent e; XNextEvent(X, &e); deliver(e); }
  }
}
namespace sys {
int run() { pump([] { return ending; }); return endCode; }
void quit(int code) { ending = true; endCode = code; if (loop::wake) loop::wake(); }
bool quitting() { return ending; }
}
