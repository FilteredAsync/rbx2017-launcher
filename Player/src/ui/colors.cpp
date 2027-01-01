// Picking a color: a square of how strong and how light, a strip of hues, and
// its number to type.
#include "ui/doc.h"
#include "ui/image.h"
#include <cmath>

namespace {
struct Hue { float h = 0, s = 0, v = 0; }; // all from 0 to 1
Hue hueOf(Color c) {
  float r = ((c >> 16) & 255) / 255.f, g = ((c >> 8) & 255) / 255.f, b = (c & 255) / 255.f, top = std::max({r, g, b}), d = top - std::min({r, g, b}); Hue o; o.v = top; o.s = top > 0 ? d / top : 0;
  if (d > 0) { o.h = top == r ? (g - b) / d : top == g ? 2 + (b - r) / d : 4 + (r - g) / d; o.h /= 6; if (o.h < 0) o.h += 1; } return o;
}
Color colorOf(Hue x) {
  float at = (x.h - std::floor(x.h)) * 6, c = x.v * x.s, m = x.v - c, k = c * (1 - std::fabs(std::fmod(at, 2.f) - 1)), r = 0, g = 0, b = 0; switch ((int)at) { case 0: r = c; g = k; break; case 1: r = k; g = c; break; case 2: g = c; b = k; break; case 3: g = k; b = c; break; case 4: r = k; b = c; break; default: r = c; b = k; }
  auto p = [m](float v) { return (Color)std::lround(std::min(1.f, std::max(0.f, v + m)) * 255); }; return 0xFF000000 | p(r) << 16 | p(g) << 8 | p(b);
}
string number(Color c) { return fmt("#%06x", (unsigned)(c & 0xFFFFFF)); }
void knob(Canvas& c, float x, float y, float k, Color fill) { float r = 6 * k; auto round = [&](float q, Color color) { Corners all; for (float& v : all.r) v = q; c.fillRound({x - q, y - q, q * 2, q * 2}, all, color); }; round(r, 0xFF000000); round(r - k, 0xFFFFFFFF); round(r - 2.5f * k, fill); }
}

void Document::openColors(Node* n) {
  if (n->disabled) return; closePopup(); N owner(n); auto now = std::make_shared<Hue>(); Color c = 0xFF000000; readColor(n->value(), c); *now = hueOf(c);
  popup_ = el("div", "native-list native-colors"); popupOwner = owner; N square = el("canvas", "native-shades"), strip = el("canvas", "native-hues"), box = el("input", "text-input"); box->attr("maxlength", "7"); box->setValue(number(c)); box->label(n->get("aria-label")); popup_->append(square); popup_->append(strip); popup_->append(box);
  square->paint = [now](Canvas& c, Rect r, float k) { IRect in{(int)r.x, (int)r.y, (int)(r.x + r.w), (int)(r.y + r.h)}; c.fill(in, colorOf({now->h, 1, 1})); c.gradient(in, r, 90, {{0, 0xFFFFFFFF}, {1, 0x00FFFFFF}}); c.gradient(in, r, 180, {{0, 0x00000000}, {1, 0xFF000000}}); knob(c, r.x + now->s * r.w, r.y + (1 - now->v) * r.h, k, colorOf(*now)); };
  strip->paint = [now](Canvas& c, Rect r, float k) { vector<Stop> all; for (int i = 0; i <= 6; i++) all.push_back({i / 6.f, colorOf({i / 6.f, 1, 1})}); c.gradient({(int)r.x, (int)r.y, (int)(r.x + r.w), (int)(r.y + r.h)}, r, 90, all); knob(c, r.x + now->h * r.w, r.y + r.h / 2, k, colorOf({now->h, 1, 1})); };
  Node *q = square.get(), *t = strip.get(), *b = box.get();
  auto tell = [this, owner](const string& v, bool done) { if (owner->value() != v) { owner->setValue(v); owner->changedPaint(); Event a{Ev::Input}; fire(owner.get(), a); } if (done) { Event e{Ev::Change}; fire(owner.get(), e); } };
  auto shown = [=](bool done) { q->changedPaint(); t->changedPaint(); string v = number(colorOf(*now)); b->setValue(v); tell(v, done); }; auto held = std::make_shared<int>(0); auto unit = [](float v) { return std::min(1.f, std::max(0.f, v)); };
  auto onSquare = [=](Event& e) { Rect r = q->box(); now->s = unit((e.x - r.x) / r.w); now->v = 1 - unit((e.y - r.y) / r.h); }; auto onStrip = [=](Event& e) { Rect r = t->box(); now->h = std::min(.9999f, unit((e.x - r.x) / r.w)); };
  square->on(Ev::MouseDown, [=](Event& e) { if (e.button) return; *held = 1; onSquare(e); shown(false); e.prevent(); }); square->on(Ev::MouseMove, [=](Event& e) { if (*held == 1) { onSquare(e); shown(false); } }); square->on(Ev::MouseUp, [=](Event&) { if (*held == 1) { *held = 0; shown(true); } });
  strip->on(Ev::MouseDown, [=](Event& e) { if (e.button) return; *held = 2; onStrip(e); shown(false); e.prevent(); }); strip->on(Ev::MouseMove, [=](Event& e) { if (*held == 2) { onStrip(e); shown(false); } }); strip->on(Ev::MouseUp, [=](Event&) { if (*held == 2) { *held = 0; shown(true); } });
  box->on(Ev::Input, [=](Event&) { string v = trim(b->value()); if (!v.empty() && v[0] != '#') v = "#" + v; if (!matches(v, "#[0-9a-fA-F]{6}")) return; Color c; if (!readColor(v, c)) return; float h = now->h; *now = hueOf(c); if (!now->s) now->h = h; q->changedPaint(); t->changedPaint(); tell(number(c), true); });
  placePopup(n->box()); setFocus(b, false); b->select();
}
