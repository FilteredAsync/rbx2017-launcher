// Only in the test build: another program looks at the window and uses it,
// over a line of JSON each way on 127.0.0.1:$RADON_DRIVE.
#include "app/launcher.h"
#include "pages/core.h"
#include "plat/sys.h"
#include "ui/image.h"
#ifdef _WIN32
#include "plat/win.h"
#include <winsock2.h>
#else
#include "plat/lin.h"
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>
#endif
#include <thread>

static string outline(Node* n, int depth, int most) {
  if (depth > most) return ""; if (n->tag == W_text) return string(depth, ' ') + "\"" + n->words + "\"\n"; if (!n->visible() && n->tag != W_html) return "";
  Rect b = n->box(); string s = string(depth, ' ') + wordOf(n->tag) + (n->className().empty() ? "" : "." + replaced(n->className(), " ", ".")) + (n->id ? "#" + wordOf(n->id) : "") + fmt(" %.0f,%.0f %.0fx%.0f", b.x, b.y, b.w, b.h) + (n->disabled ? " disabled" : "") + (n->focused() ? " focused" : "") + (n->edit ? " value=" + n->value() : "") + "\n"; for (auto& k : n->kids) s += outline(k.get(), depth + 1, most); return s;
}
static N find(const Json& c) {
  vector<N> all = ui::D->root->qa(c["q"].s()); string t = c["text"].s(); vector<N> fit; for (auto& n : all) if ((t.empty() || n->textContent() == t || n->get("aria-label") == t) && n->visible()) fit.push_back(n); int at = c["n"].i(); return at < (int)fit.size() ? fit[at] : N();
}
static Json act(const Json& c) {
  string d = c["do"].s(); Window* w = launcher::mainWindow; if (d == "memory") return with({{"private", sys::memoryUse()}}); if (d == "quit") { sys::quit(); return true; } if (!w) return with({{"error", "no window"}}); Document& doc = w->doc;
  if (d == "wait") return true; doc.update();
  if (d == "shot") { int W = (int)lround(doc.w * doc.scale), H = (int)lround(doc.h * doc.scale); Bitmap b; b.w = W; b.h = H; b.px.resize((size_t)W * H); doc.paintAll(b.surface()); return files::write(c["file"].s(), writePng(b.surface())); }
#ifdef _WIN32
  if (d == "screen" || d == "same") { // what the window itself shows; same: how far that is from painting all of it again
    HWND h = (HWND)w->handle(); RECT r; GetClientRect(h, &r); BITMAPINFO i{}; i.bmiHeader = {sizeof(BITMAPINFOHEADER), r.right, -r.bottom, 1, 32, BI_RGB}; void* bits; HDC dc = CreateCompatibleDC(nullptr); HBITMAP bm = CreateDIBSection(dc, &i, DIB_RGB_COLORS, &bits, nullptr, 0); HGDIOBJ old = SelectObject(dc, bm); PrintWindow(h, dc, c["game"].b() ? 3 : 1); GdiFlush();
    Bitmap b; b.w = r.right; b.h = r.bottom; b.px.assign((u32*)bits, (u32*)bits + (size_t)b.w * b.h); for (auto& p : b.px) p |= 0xFF000000; SelectObject(dc, old); DeleteObject(bm); DeleteDC(dc);
    if (d == "same") { Bitmap all; all.w = b.w; all.h = b.h; all.px.resize(b.px.size()); doc.paintAll(all.surface()); int n = 0, x0 = 9999, y0 = 9999, x1 = 0, y1 = 0; for (int i = 0; i < (int)b.px.size(); i++) if ((b.px[i] ^ all.px[i]) & 0xFCFCFC) { n++; x0 = std::min(x0, i % b.w); x1 = std::max(x1, i % b.w); y0 = std::min(y0, i / b.w); y1 = std::max(y1, i / b.w); } if (n && c["file"]) { for (int i = 0; i < (int)b.px.size(); i++) if (!((b.px[i] ^ all.px[i]) & 0xFCFCFC)) b.px[i] = 0xFF000000 | (b.px[i] >> 2 & 0x3F3F3F); files::write(c["file"].s(), writePng(b.surface())); } return n ? Json(fmt("%d px differ, %d,%d to %d,%d", n, x0, y0, x1, y1)) : Json("same"); }
    return files::write(c["file"].s(), writePng(b.surface()));
  }
#else
  if (d == "screen" || d == "same") {
    IRect r = w->inside(); if (c["root"].b()) r = {0, 0, DisplayWidth(display(), 0), DisplayHeight(display(), 0)}; XImage* m = XGetImage(display(), c["root"].b() ? DefaultRootWindow(display()) : (XWindowId)(uintptr_t)w->handle(), 0, 0, (unsigned)r.w(), (unsigned)r.h(), AllPlanes, ZPixmap); if (!m) return with({{"error", "no picture"}}); Bitmap b; b.w = r.w(); b.h = r.h(); b.px.resize((size_t)b.w * b.h); for (int y = 0; y < b.h; y++) for (int x = 0; x < b.w; x++) b.px[(size_t)y * b.w + x] = 0xFF000000 | ((u32*)(m->data + y * m->bytes_per_line))[x]; XDestroyImage(m);
    if (d == "same") { Bitmap all; all.w = b.w; all.h = b.h; all.px.resize(b.px.size()); doc.paintAll(all.surface()); int n = 0; for (size_t i = 0; i < b.px.size(); i++) if ((b.px[i] ^ all.px[i]) & 0xFCFCFC) n++; return n ? Json(fmt("%d px differ", n)) : Json("same"); }
    return files::write(c["file"].s(), writePng(b.surface()));
  }
#endif
  if (d == "env") { sys::setEnvironment(c["name"].s().c_str(), c["value"].s()); return true; }
  if (d == "size") { w->setSize(c["w"].n(), c["h"].n()); return true; }
  if (d == "tree") { N n = c["q"] ? find(c) : doc.body; return n ? Json(outline(n.get(), 0, c["depth"].i(40))) : Json(); }
  if (d == "text") { N n = find(c); return n ? Json(n->textContent()) : Json(); }
  if (d == "count") return (int)doc.root->qa(c["q"].s()).size();
  if (d == "click" || d == "right" || d == "over") { N n = find(c); if (!n) return with({{"error", "not there"}}); n->scrollIntoView(); doc.update(); Rect b = n->box(); if (b.y + b.h > doc.h - 60) { n->scrollIntoView(true); doc.update(); b = n->box(); } // the chat lies over the lower edge
    float x = b.x + b.w / 2, y = b.y + b.h / 2; int k = d == "right" ? 2 : 0; doc.mouseMove(x, y); if (d != "over") { doc.mouseDown(x, y, k, 1); doc.mouseUp(x, y, k); } return Json::list({x, y}); }
  if (d == "compose") { doc.composing(c["say"].s()); return true; }
  if (d == "pad") { // a controller: held for c.ms, then let go
    sys::Pad p; string b = c["button"].s(); p.a = b == "a"; p.b = b == "b"; p.x = b == "x"; p.y = b == "y"; p.lb = b == "lb"; p.rb = b == "rb"; p.lx = (float)c["lx"].n(); p.ly = (float)c["ly"].n(); p.rx = (float)c["rx"].n(); p.rt = (float)c["rt"].n(); p.dx = c["dx"].i(); p.dy = c["dy"].i();
    double until = ticksMs() + std::max(60., c["ms"].n()); sys::testPad = [p, until](sys::Pad& out) { if (ticksMs() < until) out = p; return true; }; return true;
  }
  if (d == "at") { string way; for (Node* n = doc.hit(c["x"].n(), c["y"].n()); n; n = n->parent) way = wordOf(n->tag) + (n->className().empty() ? "" : "." + n->className()) + (way.empty() ? "" : " > " + way); return way; } // what lies there
  if (d == "mouse") { doc.mouseMove(c["x"].n(), c["y"].n()); if (c["click"]) { doc.mouseDown(c["x"].n(), c["y"].n(), c["button"].i(), 1); doc.mouseUp(c["x"].n(), c["y"].n(), c["button"].i()); } return true; }
  if (d == "wheel") { N n = c["q"] ? find(c) : ui::byId("pages"); if (!n) return false; Rect b = n->box(); doc.wheel(b.x + b.w / 2, b.y + std::min(b.h, doc.h) / 2, c["dx"].n(), c["dy"].n()); return true; }
  if (d == "type") { if (c["q"]) { N n = find(c); if (!n) return with({{"error", "not there"}}); n->focus(); n->setValue(""); } doc.type(c["say"].s()); return true; }
  if (d == "choose") { N n = find(c); if (!n) return with({{"error", "not there"}}); n->setValue(c["value"].s()); Event v{Ev::Change}; doc.fire(n.get(), v); return true; }
  if (d == "key") { Mods m; m.ctrl = c["ctrl"].b(); m.shift = c["shift"].b(); m.alt = c["alt"].b(); return doc.key(c["key"].s(), m); }
  if (d == "go") { go(c["page"].s(), c["params"].isObject() ? c["params"] : Json::object()); return true; }
  if (d == "state") return with({{"screen", screen}, {"page", current.name}, {"params", current.params}, {"me", me.name}, {"myId", me.id()}, {"focus", doc.focus ? wordOf(doc.focus->tag) + "." + doc.focus->className() : ""}, {"clip", w->clipboard()}});
  return with({{"error", "what is " + d}});
}
#ifndef _WIN32
using SOCKET = int; constexpr int INVALID_SOCKET = -1; static void closesocket(int s) { close(s); }
#endif
void startDrive() {
  int port = (int)toInt(sys::environment("RADON_DRIVE")); if (!port) return;
  std::thread([port] {
#ifdef _WIN32
    WSADATA wsa; WSAStartup(0x202, &wsa);
#endif
    SOCKET l = socket(AF_INET, SOCK_STREAM, 0); int on = 1; setsockopt(l, SOL_SOCKET, SO_REUSEADDR, (const char*)&on, sizeof on); sockaddr_in a{}; a.sin_family = AF_INET; a.sin_port = htons((u16)port); a.sin_addr.s_addr = htonl(INADDR_LOOPBACK); if (bind(l, (sockaddr*)&a, sizeof a) || listen(l, 4)) return;
    for (;;) { SOCKET s = accept(l, nullptr, nullptr); if (s == INVALID_SOCKET) return; string got; char b[4096]; int n;
      while ((n = (int)recv(s, b, sizeof b, 0)) > 0) { got.append(b, n); size_t e; while ((e = got.find('\n')) != string::npos) {
        Json c = Json::parse(got.substr(0, e)); got.erase(0, e + 1); struct Answer { string text; bool done = false; std::mutex lock; std::condition_variable bell; }; auto out = std::make_shared<Answer>(); double wait = c["ms"].n(); if (wait) std::this_thread::sleep_for(std::chrono::milliseconds((int)wait));
        loop::post([c, out] { string t = act(c).dump(); std::lock_guard<std::mutex> g(out->lock); out->text = t; out->done = true; out->bell.notify_all(); }); string line; { std::unique_lock<std::mutex> g(out->lock); out->bell.wait_for(g, std::chrono::seconds(20), [&] { return out->done; }); line = out->text + "\n"; } send(s, line.data(), (int)line.size(), 0); } }
      closesocket(s); }
  }).detach();
}
