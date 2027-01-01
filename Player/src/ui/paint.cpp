// Painting the tree, back to front.
#include "ui/doc.h"
#include "ui/text.h"
#include "base/assets.h"

extern float stickyPush(const Node* n);

// --- icons: 28 x 28, lines two wide -------------------------------------------------------

namespace {
struct Icon { Path lines, shape; bool turn = false; };
const Icon* iconNamed(Atom name) {
  static std::unordered_map<Atom, Icon> icons;
  if (icons.empty()) {
    Json all = Json::parse(assetText("icons.json"));
    for (auto& e : all.entries()) { Icon i; i.lines.detail = i.shape.detail = 2; if (e.second["s"]) readPath(e.second["s"].s(), i.lines); if (e.second["f"]) readPath(e.second["f"].s(), i.shape); i.turn = e.second["turn"].b(); icons[atom(e.first)] = std::move(i); }
  }
  auto at = icons.find(name); return at == icons.end() ? nullptr : &at->second;
}
struct IconKey { Atom name; int w, sub, line; bool operator==(const IconKey& o) const { return name == o.name && w == o.w && sub == o.sub && line == o.line; } };
struct IconHash { size_t operator()(const IconKey& k) const { return k.name * 131u + k.w * 7u + k.sub * 3u + k.line; } };
std::unordered_map<IconKey, std::pair<Mask, Mask>, IconHash> iconMasks;
}

void drawIcon(Canvas& c, Node* n, Rect r, float scale, const Style& s) {
  static const Atom ICON = atom("icon-name");
  auto* name = n->attrOf(ICON); if (!name) return;
  Atom a = atom(*name); const Icon* i = iconNamed(a); if (!i) return;
  r.x = roundf(r.x); r.y = roundf(r.y); int x = (int)r.x, y = (int)r.y, sub = 0;
  float line = s.svgWidth;
  IconKey key{a, (int)(r.w * 16), sub, (int)(line * 16)};
  auto at = iconMasks.find(key);
  if (at == iconMasks.end()) {
    if (iconMasks.size() > 600) iconMasks.clear();
    float k = std::min(r.w, r.h) / 28; Affine m{k, 0, 0, k, r.x - x + (r.w - 28 * k) / 2, r.y - y + (r.h - 28 * k) / 2};
    if (i->turn) m = Affine{-1, 0, 0, -1, 28, 28}.then(m);
    std::pair<Mask, Mask> made; if (!i->lines.lines.empty()) made.first = strokeMask(i->lines.turned(m), line * k); if (!i->shape.lines.empty()) made.second = fillMask(i->shape.turned(m));
    at = iconMasks.emplace(key, std::move(made)).first;
  }
  (void)scale;
  Color stroke = s.svgStrokeCurrent ? s.color : s.svgStroke, fill = s.color;
  if ((s.svgFillCurrent || alphaOf(s.svgFill)) && !i->lines.lines.empty()) { float k = std::min(r.w, r.h) / 28; Affine m{k, 0, 0, k, (r.w - 28 * k) / 2, (r.h - 28 * k) / 2}; if (i->turn) m = Affine{-1, 0, 0, -1, 28, 28}.then(m); c.mask(fillMask(i->lines.turned(m)), x, y, s.svgFillCurrent ? s.color : s.svgFill); }
  if (at->second.first.w) c.mask(at->second.first, x, y, stroke);
  if (at->second.second.w) c.mask(at->second.second, x, y, fill);
}

// --- what moves ---------------------------------------------------------------------------------

static float ease(float t) { // the usual "ease"
  float lo = 0, hi = 1, u = t;
  auto bez = [](float a, float b, float q) { return 3 * a * q * (1 - q) * (1 - q) + 3 * b * q * q * (1 - q) + q * q * q; };
  for (int i = 0; i < 14; i++) { u = (lo + hi) / 2; (bez(.25f, .25f, u) < t ? lo : hi) = u; }
  return bez(.1f, 1, u);
}
struct Now { float opacity, mx, my, scaleY; Color bg; const vector<Shadow>* shadows; vector<Shadow> mixed; };
static void nowOf(Node* n, Document& d, Now& o) {
  const Style& s = *n->style; static const vector<Shadow> none;
  o.opacity = s.opacity; o.mx = s.moveX + s.moveXp * n->w; o.my = s.moveY + s.moveYp * n->h; o.scaleY = s.scaleY; o.bg = s.background; o.shadows = s.rare ? &s.rare->shadows : &none;
  if (n->moving && s.rare) {
    Node::Moving& m = *n->moving; bool more = false;
    for (auto& t : s.rare->transitions) {
      const string& w = wordOf(t.what); bool all = w == "all";
      float at = t.seconds > 0 ? (float)((d.now - m.from) / 1000 - t.delay) / t.seconds : 1;
      if (at >= 1) continue;
      more = true; float k = at <= 0 ? 0 : ease(at);
      if (m.opacity && (all || w == "opacity")) o.opacity = m.opacity0 + (o.opacity - m.opacity0) * k;
      if (m.move && (all || w == "transform")) { o.mx = m.x0 + (o.mx - m.x0) * k; o.my = m.y0 + (o.my - m.y0) * k; }
      if (m.bg && (all || w == "background-color" || w == "background")) o.bg = mixColors(m.bg0, s.background, k);
      if (m.shadow && (all || w == "box-shadow")) {
        size_t c = std::max(m.shadow0.size(), s.rare->shadows.size()); o.mixed.clear();
        for (size_t i = 0; i < c; i++) { Shadow a = i < m.shadow0.size() ? m.shadow0[i] : s.rare->shadows[i], b = i < s.rare->shadows.size() ? s.rare->shadows[i] : a; if (i >= m.shadow0.size()) { a.color &= 0xFFFFFF; a.x = a.y = a.blur = a.spread = 0; } if (i >= s.rare->shadows.size()) { b.color &= 0xFFFFFF; b.x = b.y = b.blur = b.spread = 0; } o.mixed.push_back({a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.blur + (b.blur - a.blur) * k, a.spread + (b.spread - a.spread) * k, mixColors(a.color, b.color, k), b.inset, false}); }
        o.shadows = &o.mixed;
      }
    }
    if (more) d.animating = true; else n->moving.reset();
  }
  if (s.rare && s.rare->anim.name && s.rare->anim.seconds > .05f && !d.styler.calm) {
    if (const Keyframes* k = d.styler.keyframes(s.rare->anim.name)) {
      if (!n->animFrom) n->animFrom = d.now;
      d.animating = true;
      double t = (d.now - n->animFrom) / 1000 - s.rare->anim.delay; float at = 0;
      if (t > 0) { double turns = t / s.rare->anim.seconds; at = (float)(turns - floor(turns)); if (s.rare->anim.alternate && ((long long)turns & 1)) at = 1 - at; }
      // the two keys around now; where a key says nothing its own look counts
      float a0 = 0, a1 = 1; const Block *b0 = nullptr, *b1 = nullptr;
      for (auto& q : k->keys) { if (q.at <= at) { a0 = q.at; b0 = &q.block; } else { a1 = q.at; b1 = &q.block; break; } }
      float mix = a1 > a0 ? ease((at - a0) / (a1 - a0)) : 0;
      auto val = [&](const Block* b, float own, const char* fn, bool opacity) { if (b) for (auto& e : b->decls) { if (opacity && e.value.find('(') == string::npos && toNumber(e.value, -1) >= 0) return (float)toNumber(e.value); size_t p = opacity ? string::npos : e.value.find(fn); if (p != string::npos) return (float)toNumber(e.value.substr(p + strlen(fn), e.value.find(')', p) - p - strlen(fn)), own); } return own; };
      o.opacity = val(b0, o.opacity, "", true) * (1 - mix) + val(b1, o.opacity, "", true) * mix;
      o.scaleY = val(b0, o.scaleY, "scaleY(", false) * (1 - mix) + val(b1, o.scaleY, "scaleY(", false) * mix;
      auto col = [&](const Block* b) { Color c = s.background; if (b) for (auto& e : b->decls) { string v = e.value; if (starts(v, "var(")) v = d.styler.var(n->style, trim(string_view(v).substr(4, v.size() - 5))); Color q; if (v.find("scale") == string::npos && toNumber(v, -1) < 0 && readColor(v, q)) c = q; } return c; };
      o.bg = mixColors(col(b0), col(b1), mix);
    }
  }
}

// --- the painter ----------------------------------------------------------------------------------

Rect barOf(const Node* n, bool across, Rect* track) {
  Rect b = n->box(); const Style& s = *n->style;
  Rect t = across ? Rect{b.x + s.border[3], b.y + b.h - s.border[2] - BAR, b.w - s.border[1] - s.border[3] - (n->barY ? BAR : 0), BAR} : Rect{b.x + b.w - s.border[1] - BAR, b.y + s.border[0], BAR, b.h - s.border[0] - s.border[2] - (n->barX ? BAR : 0)};
  if (track) *track = t;
  float all = across ? n->fullW : n->fullH, view = across ? n->viewW() : n->viewH(), at = across ? n->scrollX : n->scrollY, len = across ? t.w : t.h, arrows = BAR_END, room = len - 2 * arrows;
  if (all <= view || room <= 0) return {0, 0, 0, 0};
  float size = std::max(17.f, room * view / all), pos = arrows + (room - size) * at / (all - view);
  return across ? Rect{t.x + pos, t.y, size, BAR} : Rect{t.x, t.y + pos, BAR, size};
}

// A style's picture is kept with the style.
static PictureRef pictureOf(const Layer& l) { if (!l.picture) l.picture = Document::loadPicture ? Document::loadPicture(l.url) : nullptr; return l.picture; }

struct Painter {
  Document& d; Canvas& c; float k;
  struct Late { Node* n; float x, y; Canvas::State clip; float ax, ay; Canvas::State aclip; int z; };
  struct Abs { float x, y; Canvas::State clip; }; // the last one absolutes count from

  IRect px(Rect r) const { int x0 = (int)floorf(r.x * k + .5f), y0 = (int)floorf(r.y * k + .5f); return {x0, y0, std::max(x0, (int)floorf((r.x + r.w) * k + .5f)), std::max(y0, (int)floorf((r.y + r.h) * k + .5f))}; }
  static Rect whole(IRect r) { return {(float)r.x0, (float)r.y0, (float)r.w(), (float)r.h()}; }
  int line(float w) const { return w <= 0 ? 0 : std::max(1, (int)floorf(w * k + .01f)); }
  Corners corners(const Style& s, IRect r) const {
    Corners q; float w = (float)r.w(), h = (float)r.h(), f = 1;
    for (int i = 0; i < 4; i++) q.r[i] = s.radius[i].px * k + s.radius[i].pct * std::min(w, h);
    for (int i = 0; i < 4; i++) { float side = i & 1 ? h : w, sum = q.r[i] + q.r[(i + 1) & 3]; if (sum > side && sum > 0) f = std::min(f, side / sum); }
    for (float& v : q.r) v *= f;
    return q;
  }
  static Corners inner(Corners q, const int* b) { Corners o = q; o.r[0] = std::max(0.f, q.r[0] - std::max(b[0], b[3])); o.r[1] = std::max(0.f, q.r[1] - std::max(b[0], b[1])); o.r[2] = std::max(0.f, q.r[2] - std::max(b[2], b[1])); o.r[3] = std::max(0.f, q.r[3] - std::max(b[2], b[3])); return o; }

  // A picture in the size it is shown in; null while it is being made.
  BitmapRef cut(Picture& p, int w, int h, Color current = 0) {
    if (w <= 0 || h <= 0 || w > 8192 || h > 8192) return nullptr;
    for (auto& q : p.cuts) if (q.w == w && q.h == h) { q.used = d.now; return q.b; }
    BitmapRef b;
    if (p.svg) b = p.svg->draw(w, h, current); else if (p.bits) b = p.bits->w == w && p.bits->h == h ? p.bits : resized(*p.bits, w, h);
    else if (!p.file.empty()) { string why; p.bits = readImage(p.file, why); if (p.bits) b = resized(*p.bits, w, h); }
    if (!b) return nullptr;
    if (p.cuts.size() >= 4) { size_t old = 0; for (size_t i = 1; i < p.cuts.size(); i++) if (p.cuts[i].used < p.cuts[old].used) old = i; p.cuts.erase(p.cuts.begin() + old); }
    p.cuts.push_back({w, h, b, d.now});
    return b;
  }

  void layer(const Layer& l, IRect r, Node* n, const Style& s, float alpha) {
    (void)s;
    if (l.kind == Layer::Gradient) {
      vector<Stop> stops; double a = l.angle * 3.14159265 / 180; float len = (float)(fabs(r.w() * sin(a)) + fabs(r.h() * cos(a))) / k; if (len <= 0) return;
      for (auto& q : l.stops) stops.push_back({q.hasAt ? q.at.of(len) / len : -1, q.color});
      if (stops.empty()) return;
      if (stops[0].at < 0) stops[0].at = 0;
      if (stops.back().at < 0) stops.back().at = 1;
      for (size_t i = 1; i < stops.size(); i++) if (stops[i].at < 0) { size_t j = i; while (stops[j].at < 0) j++; for (size_t m = i; m < j; m++) stops[m].at = stops[i - 1].at + (stops[j].at - stops[i - 1].at) * (m - i + 1) / (j - i + 1); }
      for (size_t i = 1; i < stops.size(); i++) stops[i].at = std::max(stops[i].at, stops[i - 1].at);
      if (l.repeating && stops.back().at < 1 && stops.back().at > 0) { vector<Stop> one = stops; float step = one.back().at; for (int t = 1; stops.back().at < 1 && t < 200; t++) for (auto q : one) { q.at += step * t; stops.push_back(q); } }
      if (alpha < 1) for (auto& q : stops) q.color = withAlpha(q.color, alpha);
      if (l.repeating && l.angle == 90) { for (size_t i = 0; i + 1 < stops.size(); i++) if (stops[i].color == stops[i + 1].color) c.fill({r.x0 + (int)roundf(stops[i].at * r.w()), r.y0, r.x0 + (int)roundf(std::min(1.f, stops[i + 1].at) * r.w()), r.y1}, stops[i].color); return; }
      c.gradient(r, whole(r), l.angle, stops);
      return;
    }
    if (l.kind != Layer::Url) return;
    PictureRef p = pictureOf(l);
    if (!p || !p->have()) return;
    IRect in = l.fixed ? IRect{0, 0, (int)roundf(d.w * k), (int)roundf(d.h * k)} : r;
    float W = (float)in.w(), H = (float)in.h(), w = p->w() * k, h = p->h() * k;
    if (l.size == Layer::Cover || l.size == Layer::Contain) { float f = l.size == Layer::Cover ? std::max(W / w, H / h) : std::min(W / w, H / h); w *= f; h *= f; }
    else if (l.size == Layer::Given) { float r0 = w / h; bool aw = l.w.isAuto(), ah = l.h.isAuto(); float nw = aw ? 0 : l.w.px * k + l.w.pct * W, nh = ah ? 0 : l.h.px * k + l.h.pct * H; w = aw ? nh * r0 : nw; h = ah ? w / r0 : nh; }
    int iw = std::max(1, (int)roundf(w)), ih = std::max(1, (int)roundf(h));
    int x = in.x0 + (int)roundf(l.x.px * k + l.x.pct * (W - iw)), y = in.y0 + (int)roundf(l.y.px * k + l.y.pct * (H - ih));
    BitmapRef b;
    if (n->style->rare && n->style->rare->blur > 0) { // small, soft, large again: the same to the eye
      int sw = std::max(8, iw / 6), sh = std::max(8, ih / 6);
      for (auto& q : p->cuts) if (q.w == -iw && q.h == -ih) { q.used = d.now; b = q.b; }
      if (!b) { BitmapRef small = cut(*p, sw, sh); if (small) { b = resized(*blurred(*small, n->style->rare->blur * k / 6, n->style->rare->brightness), iw, ih); if (p->cuts.size() > 3) p->cuts.erase(p->cuts.begin()); p->cuts.push_back({-iw, -ih, b, d.now}); } }
    } else b = cut(*p, iw, ih, n->style->color);
    if (!b) return;
    Canvas::Saved keep = c.save(); c.clipTo(r);
    if (!l.repeat) c.image(*b, x, y, alpha);
    else { while (x > r.x0) x -= iw; while (y > r.y0) y -= ih; for (int yy = y; yy < r.y1; yy += ih) for (int xx = x; xx < r.x1; xx += iw) c.image(*b, xx, yy, alpha); }
    c.restore(keep);
  }

  void borders(const Style& s, IRect r, const Corners& q) {
    int b[4]; bool any = false, same = true;
    for (int i = 0; i < 4; i++) { b[i] = line(s.border[i]); any |= b[i] > 0; if (b[i] != b[0] || s.borderColor[i] != s.borderColor[0]) same = false; }
    if (!any) return;
    IRect in{r.x0 + b[3], r.y0 + b[0], r.x1 - b[1], r.y1 - b[2]};
    if (same || q.any()) {
      if (!same) { // round with other colors: each side cut out of the frame
        for (int i = 0; i < 4; i++) { if (!b[i] || !alphaOf(s.borderColor[i])) continue; Canvas::Saved keep = c.save(); IRect part = r; if (i == 0) part.y1 = in.y0; if (i == 2) part.y0 = in.y1; if (i == 1) part.x0 = in.x1; if (i == 3) part.x1 = in.x0; c.clipTo(part); c.frame(whole(r), q, whole(in), inner(q, b), s.borderColor[i]); c.restore(keep); }
        return;
      }
      c.frame(whole(r), q, whole(in), inner(q, b), s.borderColor[0]); return;
    }
    bool triangle = r.w() - b[1] - b[3] <= 0 || r.h() - b[0] - b[2] <= 0;
    for (int i = 0; i < 4; i++) {
      if (!b[i] || !alphaOf(s.borderColor[i])) continue;
      if (triangle) {
        float x0 = (float)r.x0, y0 = (float)r.y0, x1 = (float)r.x1, y1 = (float)r.y1, a = (float)in.x0, e = (float)in.y0, f = (float)std::max(in.x1, in.x0), g = (float)std::max(in.y1, in.y0);
        Path p; Point t[4][4] = {{{x0, y0}, {x1, y0}, {f, e}, {a, e}}, {{x1, y0}, {x1, y1}, {f, g}, {f, e}}, {{x1, y1}, {x0, y1}, {a, g}, {f, g}}, {{x0, y1}, {x0, y0}, {a, e}, {a, g}}};
        p.move(t[i][0].x, t[i][0].y); for (int j = 1; j < 4; j++) p.line(t[i][j].x, t[i][j].y); p.close(); c.fillPath(p, s.borderColor[i]); continue;
      }
      IRect part = r; if (i == 0) part.y1 = in.y0; else if (i == 2) part.y0 = in.y1; else { part.y0 = in.y0; part.y1 = in.y1; if (i == 1) part.x0 = in.x1; else part.x1 = in.x0; }
      c.fill(part, s.borderColor[i]);
    }
  }

  void glyphs(const Node* t, u32 from, u32 to, float x, float base, const Style& s, Color color) { if (to > from) text::draw(c, &t->glyphs[from], to - from, x * k, base * k, s.size * k, k, s.spacing, color, d.lcdText); }

  void lines(Node* n, float x, float y) {
    bool picked = d.mark.block == n && d.mark.from != d.mark.to; size_t at = 0, a = std::min(d.mark.from, d.mark.to), b = std::max(d.mark.from, d.mark.to);
    for (auto& f : n->frags) {
      if (f.node->tag != W_text) { at++; continue; }
      const Style& s = *f.node->parent->style; float fx = x + f.x, by = y + f.y;
      size_t start = at; at += f.to - f.from;
      if (s.hidden) continue;
      if ((by + s.size) * k < c.clip().y0 || (by - s.size * 1.3f) * k > c.clip().y1) continue;
      Color col = s.color; float alpha = 1; bool under = false;
      for (const Node* p = f.node->parent; p && p != n; p = p->parent) { if (!p->style || p->decorated || p->style->display != Display::Inline) break; alpha *= p->style->opacity; under |= p->style->underline; }
      if (f.node != n && n->style && n->tag != W_text) under |= n->style->underline; else if (f.node == n && n->parent && n->parent->style) under |= n->parent->style->underline;
      if (alpha < 1) col = withAlpha(col, alpha);
      if (picked && b > start && a < at) {
        const text::Metrics& m = text::metrics(s.family, s.weight); text::covered(f.node->glyphs.data() + f.from, f.to - f.from, a > start ? a - start : 0, b - start, [&](float x0, float x1) { c.fill(px({fx + x0, by - m.up * s.size, x1 - x0, (m.up + m.down) * s.size}), selection()); });
      }
      glyphs(f.node, f.from, f.to, fx, by, s, col);
      if (f.dots) { int face = text::face(s.family, s.weight, 0x2026); u16 g = text::glyphOf(face, 0x2026); Glyph dot{0x2026, 0, text::advance(face, g) * s.size, g, (u8)face, 0}; float e = fx + f.w; text::draw(c, &dot, 1, e * k, by * k, s.size * k, k, 0, col, d.lcdText); }
      if (under) { float th = std::max(1.f, roundf(s.size * k / 18)); int yy = (int)roundf((by + s.size * .11f) * k); c.fill({(int)roundf(fx * k), yy, (int)roundf((fx + f.w) * k), yy + (int)th}, col); }
    }
  }
  Color selection() const { return 0x993390FF; }
  Color accent(const Node* n) { string v = d.styler.var(n->style, "--accent"); Color a = 0xFF00A2FF; readColor(v, a); return a; }

  // --- boxes to type in and the like ---
  void control(Node* n, Rect r, IRect q, const Style& s) {
    const Atom t = n->tag;
    if (t == W_progress) {
      Color bar = 0xFF02B757; readColor(d.styler.var(n->style, "--play"), bar);
      string v = n->get("value"); if (v.empty()) { return; }
      float most = (float)toNumber(n->get("max"), 1), at = most > 0 ? std::min(1.f, std::max(0.f, (float)toNumber(v) / most)) : 0;
      Canvas::Saved keep = c.save(); c.clipRound(whole(q), corners(s, q)); c.fill({q.x0, q.y0, q.x0 + (int)roundf(q.w() * at), q.y1}, bar); c.restore(keep); return;
    }
    string type = t == W_input ? n->get("type") : "";
    if (type == "checkbox" || type == "radio") {
      Color a = accent(n); bool dark = s.dark; float w = std::min(r.w, r.h) * k; Rect b = whole(q);
      if (type == "radio") {
        Corners round; for (float& v : round.r) v = w / 2;
        float l = std::max(1.f, roundf(k)); Color edge = n->checked ? a : dark ? 0xFF858585 : 0xFF767676;
        c.fillRound(b, round, dark && !n->checked ? 0xFF3B3B3B : 0xFFFFFFFF); Corners in; for (float& v : in.r) v = w / 2 - l * (n->checked ? 1.5f : 1); float e = l * (n->checked ? 1.5f : 1);
        c.frame(b, round, {b.x + e, b.y + e, b.w - 2 * e, b.h - 2 * e}, in, edge);
        if (n->checked) { float g = w * .25f; Corners dot; for (float& v : dot.r) v = w / 2 - g; c.fillRound({b.x + g, b.y + g, b.w - 2 * g, b.h - 2 * g}, dot, a); }
        return;
      }
      Corners round; for (float& v : round.r) v = 2 * k;
      if (n->checked) { c.fillRound(b, round, a); Path p; float u = w / 13; p.move(b.x + 2.9f * u, b.y + 6.8f * u); p.line(b.x + 5.4f * u, b.y + 9.3f * u); p.line(b.x + 10.2f * u, b.y + 3.9f * u); Color on = 0xFFFFFFFF; int lum = ((a >> 16 & 255) * 2 + (a >> 8 & 255) * 5 + (a & 255)) / 8; if (lum > 190) on = 0xFF000000; c.mask(strokeMask(p, 1.9f * u, false), 0, 0, on); }
      else { c.fillRound(b, round, dark ? 0xFF3B3B3B : 0xFFFFFFFF); float l = std::max(1.f, roundf(k)); Corners in; for (float& v : in.r) v = std::max(0.f, 2 * k - l); c.frame(b, round, {b.x + l, b.y + l, b.w - 2 * l, b.h - 2 * l}, in, dark ? 0xFF858585 : 0xFF767676); }
      return;
    }
    if (type == "range") {
      float lo = (float)toNumber(n->get("min"), 0), hi = (float)toNumber(n->get("max"), 100), v = (float)toNumber(n->value(), (lo + hi) / 2), at = hi > lo ? std::min(1.f, std::max(0.f, (v - lo) / (hi - lo))) : 0;
      Color faint = 0xFFB8B8B8; readColor(d.styler.var(n->style, "--faint"), faint);
      Corners two; for (float& z : two.r) z = 2 * k; float mid = r.y + r.h / 2;
      c.fillRound({r.x * k, roundf((mid - 2) * k), r.w * k, 4 * k}, two, faint);
      Corners eight; for (float& z : eight.r) z = 8 * k; c.fillRound({(r.x + (r.w - 16) * at) * k, (mid - 8) * k, 16 * k, 16 * k}, eight, accent(n)); return;
    }
    if (type == "color") { Color v = 0xFF000000; readColor(n->value(), v); IRect in{q.x0 + line(4), q.y0 + line(4), q.x1 - line(4), q.y1 - line(4)}; c.fill(in, v); return; }
    if (type == "file") return;
    Canvas::Saved keep = c.save(); int b[4]; for (int i = 0; i < 4; i++) b[i] = line(s.border[i]);
    c.clipTo({q.x0 + b[3], q.y0 + b[0], q.x1 - b[1], q.y1 - b[2]});
    float left = r.x + s.border[3] + n->pad[3], room = r.w - s.border[1] - s.border[3] - n->pad[1] - n->pad[3];
    const text::Metrics& m = text::metrics(s.family, s.weight); float asc = roundf(m.up * s.size), desc = roundf(m.down * s.size), lead = floorf((text::lineHeight(s) - asc - desc) / 2); // as a line of its own, in the middle
    auto middle = [&](float top, float height) { return top + (height - text::lineHeight(s)) / 2 + lead + asc; };
    if (t == W_select) {
      string words; for (auto& o : n->kids) if (o->get("value") == n->value()) { words = o->textContent(); break; }
      vector<Glyph> g; bool sp = false; text::shape(s, words, true, sp, g); float x = left;
      if (!g.empty()) text::draw(c, g.data(), g.size(), x * k, middle(r.y, r.h) * k, s.size * k, k, s.spacing, s.color, d.lcdText);
      c.restore(keep); return;
    }
    if (!n->edit) { c.restore(keep); return; }
    Edit& e = *n->edit; bool mine = d.focus.get() == n; bool many = t == W_textarea; string shown = edit::shownText(n);
    bool on = mine && (!d.host || d.host->focused());
    Style faint = s; bool ghost = shown.empty() && d.composed.empty();
    if (ghost) { auto* ph = n->attrOf(W_placeholder); shown = ph ? *ph : ""; Color f = withAlpha(s.color, .5f); readColor(d.styler.var(n->style, "--faint"), f); faint.color = f; }
    if (!many) {
      vector<Glyph> g; bool sp = false; text::shape(s, shown, true, sp, g); float base = middle(r.y + s.border[0] + n->pad[0], r.h - s.border[0] - s.border[2] - n->pad[0] - n->pad[2]), all = 0; for (auto& q2 : g) all += q2.adv;
      c.clipTo(px({left - 1, r.y, room + 2, r.h})); float x = left - (ghost ? 0 : e.scrollX);
      if (s.align == TextAlign::Center && all < room) x = left + (room - all) / 2; else if (s.align == TextAlign::End && all < room) x = left + room - all;
      auto at = [&](size_t byte) { return x + edit::placed(g.data(), g.size(), byte); };
      if (!ghost && e.caret != e.mark && mine) { size_t a = 0, b2 = 0; for (auto& q2 : g) { a += q2.at < std::min(e.caret, e.mark); b2 += q2.at < std::max(e.caret, e.mark); } text::covered(g.data(), g.size(), a, b2, [&](float x0, float x1) { c.fill(px({x + x0, base - asc, x1 - x0, asc + desc}), selection()); }); }
      if (!g.empty()) text::draw(c, g.data(), g.size(), x * k, base * k, s.size * k, k, s.spacing, faint.color, d.lcdText);
      float cx = ghost ? x : at(e.caret);
      if (on && !d.composed.empty()) { vector<Glyph> cg; sp = false; text::shape(s, d.composed, true, sp, cg); float cw = 0; for (auto& q2 : cg) cw += q2.adv; text::draw(c, cg.data(), cg.size(), cx * k, base * k, s.size * k, k, s.spacing, s.color, d.lcdText); c.fill(px({cx, base + 2, cw, 1}), s.color); cx += cw; }
      if (on && e.caret == e.mark && blink()) { int X = (int)roundf(cx * k); c.fill({X, (int)roundf((base - asc) * k), X + std::max(1, (int)k), (int)roundf((base + desc) * k)}, s.color); }
    } else {
      edit::rows(n); float lh = text::lineHeight(s), y = r.y + s.border[0] + n->pad[0] - n->scrollY;
      vector<Glyph> ghostGlyphs; vector<Glyph>* g = &e.glyphs; vector<Edit::Row> rows = e.rows;
      if (ghost) { bool sp = false; text::shape(s, shown, true, sp, ghostGlyphs); g = &ghostGlyphs; rows = {{0, (u32)ghostGlyphs.size(), 0}}; }
      for (size_t i = 0; i < rows.size(); i++) {
        float top = y + rows[i].y, base = top + lead + asc;
        if ((top + lh) * k < c.clip().y0 || top * k > c.clip().y1) continue;
        if (!ghost && mine && e.caret != e.mark) { size_t a = std::min(e.caret, e.mark), b2 = std::max(e.caret, e.mark); const Glyph* q3 = g->data() + rows[i].from; size_t many2 = rows[i].to - rows[i].from, ga = 0, gb = 0; for (size_t j = 0; j < many2; j++) { ga += q3[j].at < a; gb += q3[j].at < b2; } text::covered(q3, many2, ga, gb, [&](float x0, float x1) { c.fill(px({left + x0, top, x1 - x0, lh}), selection()); }); }
        if (rows[i].to > rows[i].from) text::draw(c, &(*g)[rows[i].from], rows[i].to - rows[i].from, left * k, base * k, s.size * k, k, s.spacing, faint.color, d.lcdText);
      }
      if (on && e.caret == e.mark) { Rect cr = d.caret(n); if (!d.composed.empty()) { vector<Glyph> cg; bool sp = false; text::shape(s, d.composed, true, sp, cg); text::draw(c, cg.data(), cg.size(), cr.x * k, (cr.y + asc) * k, s.size * k, k, 0, s.color, d.lcdText); for (auto& q2 : cg) cr.x += q2.adv; } if (blink()) { int X = (int)roundf(cr.x * k); c.fill({X, (int)roundf(cr.y * k), X + std::max(1, (int)k), (int)roundf((cr.y + cr.h) * k)}, s.color); } }
    }
    c.restore(keep);
  }
  bool blink() const { return fmod(d.now - d.blinkFrom, 1060) < 530; }

  void bars(Node* n) {
    bool dark = n->style->dark, on = d.active.get() == n; Color track = dark ? 0xFF2C2C2C : 0xFFFCFCFC, still = dark ? 0xFF9F9F9F : 0xFF8B8B8B, thumb = on ? (dark ? 0xFFD1D1D1 : 0xFF636363) : still;
    for (int a = 0; a < 2; a++) {
      if (!(a ? n->barX : n->barY)) continue;
      Rect t; Rect h = barOf(n, a == 1, &t); c.fill(px(t), track);
      if (h.w <= 0) continue;
      Corners round; for (float& r : round.r) r = 4.5f * k;
      IRect q = px(a ? Rect{h.x, h.y + 3, h.w, 9} : Rect{h.x + 3, h.y, 9, h.h}); c.fillRound(whole(q), round, thumb);
      for (int e = 0; e < 2; e++) { // the arrows
        float ends = a ? t.w : t.h, tip = e ? ends - 4.6f : 4.6f, base = e ? ends - 12 : 12, m = BAR / 2; Path p;
        auto at = [&](float along, float across) { return a ? Point{(t.x + along) * k, (t.y + across) * k} : Point{(t.x + across) * k, (t.y + along) * k}; };
        Point p0 = at(tip, m - .7f), p1 = at(tip, m + .7f), p2 = at(base - (e ? -1 : 1), m + 4.4f), p3 = at(base, m + 3.7f), p4 = at(base, m - 3.7f), p5 = at(base - (e ? -1 : 1), m - 4.4f);
        p.move(p0.x, p0.y); for (Point z : {p1, p2, p3, p4, p5}) p.line(z.x, z.y); p.close(); c.fillPath(p, still);
      }
    }
    if (n->barX && n->barY) { Rect b = n->box(); const Style& s = *n->style; c.fill(px({b.x + b.w - s.border[1] - BAR, b.y + b.h - s.border[2] - BAR, BAR, BAR}), track); }
  }

  // --- a node with everything in it ---
  void late(vector<Late>& l, Node* n, float x, float y, const Abs& abs) { l.push_back({n, x, y, c.state(), abs.x, abs.y, abs.clip, n->style->zAuto ? 0 : n->style->z}); }

  void node(Node* n, float x, float y, const Abs& abs, vector<Late>& l) {
    const Style& s = *n->style;
    IRect reach{(int)floorf((x + n->inkX0) * k) - 1, (int)floorf((y + n->inkY0) * k) - 1, (int)ceilf((x + n->inkX1) * k) + 1, (int)ceilf((y + n->inkY1) * k) + 1};
    Now now; 
    if (!n->moving && !s.moves() && !reach.hits(c.clip())) return;
    nowOf(n, d, now);
    x += now.mx; y += now.my;
    if (now.opacity <= 0) return;
    if (now.mx || now.my) { reach = {(int)floorf((x + n->inkX0) * k) - 1, (int)floorf((y + n->inkY0) * k) - 1, (int)ceilf((x + n->inkX1) * k) + 1, (int)ceilf((y + n->inkY1) * k) + 1}; if (!reach.hits(c.clip())) return; }
    bool maskIt = s.rare && !s.rare->mask.empty() && s.rare->mask[0].kind == Layer::Gradient;
    if ((now.opacity < 1 || maskIt) && !(n->kids.empty() && !maskIt && n->frags.empty() && n->tag != W_input)) { // apart, then laid on top as one
      IRect r = reach.cut(c.clip()); if (r.empty()) return;
      vector<u32> store((size_t)r.w() * r.h(), 0); Surface t{r.x1, r.y1, r.w(), nullptr}; t.px = (u32*)((uintptr_t)store.data() - ((uintptr_t)r.y0 * r.w() + r.x0) * 4);
      Canvas g(t); g.limit(r); Canvas::State st = c.state(); st.clip = r; g.setState(st); bool lcd = d.lcdText; d.lcdText = false;
      Painter p{d, g, k}; vector<Late> mine; Abs ab = abs; ab.clip.clip = ab.clip.clip.cut(r); p.inside(n, x, y, ab, mine, now, 1); p.lates(mine); d.lcdText = lcd;
      if (maskIt) { const Layer& m = s.rare->mask[0]; IRect q = px({x, y, n->w, n->h}); float a = m.stops[0].hasAt ? m.stops[0].at.pct : 0; for (int yy = r.y0; yy < r.y1; yy++) { float at = (yy + .5f - q.y0) / std::max(1, q.h()); float al = at <= a ? 1 : std::max(0.f, 1 - (at - a) / std::max(.001f, 1 - a)); if (al >= 1) continue; u32 f = (u32)(al * 255); u32* row = &store[(size_t)(yy - r.y0) * r.w()]; for (int i = 0; i < r.w(); i++) { u32 v = row[i]; row[i] = mul255(v >> 24, f) << 24 | mul255(v >> 16 & 255, f) << 16 | mul255(v >> 8 & 255, f) << 8 | mul255(v & 255, f); } } }
      Canvas::State keep = c.state(); Canvas::State plain{r, {}}; c.setState(plain); c.surface(Surface{r.w(), r.h(), r.w(), store.data()}, r.x0, r.y0, now.opacity); c.setState(keep);
      return;
    }
    inside(n, x, y, abs, l, now, now.opacity);
  }

  void inside(Node* n, float x, float y, const Abs& abs, vector<Late>& l, const Now& now, float alpha) {
    const Style& s = *n->style; Rect r{x, y, n->w, n->h};
    if (now.scaleY != 1) { r.y += r.h * (1 - now.scaleY) / 2; r.h *= now.scaleY; }
    IRect q = px(r); bool plainInline = s.display == Display::Inline && !n->decorated && !n->picture && n->tag != W_svg && n->tag != W_img;
    Corners cr = corners(s, q); bool shown = !s.hidden && !plainInline;
    Color bg = alpha < 1 ? withAlpha(now.bg, alpha) : now.bg;
    if (shown) {
      for (auto i = now.shadows->rbegin(); i != now.shadows->rend(); ++i) if (!i->inset) { Rect b{(r.x + i->x - i->spread) * k, (r.y + i->y - i->spread) * k, (r.w + 2 * i->spread) * k, (r.h + 2 * i->spread) * k}; if (i->blur <= 0 && !i->x && !i->y) { Corners o = cr; for (float& v : o.r) if (v > 0) v += i->spread * k; c.frame(b, o, whole(q), cr, withAlpha(i->color, alpha)); } else c.shadow(b, i->blur * k, withAlpha(i->color, alpha), cr.any() ? IRect{q.x0 + (int)cr.r[0], q.y0 + (int)cr.r[0], q.x1 - (int)cr.r[0], q.y1 - (int)cr.r[0]} : q); }
      bool urlMask = s.rare && !s.rare->mask.empty() && s.rare->mask[0].kind == Layer::Url;
      if (urlMask) { PictureRef p = pictureOf(s.rare->mask[0]); if (p && p->have()) { float f = std::min(q.w() / p->w(), q.h() / p->h()); int w = (int)roundf(p->w() * f), h = (int)roundf(p->h() * f); BitmapRef b = cut(*p, w, h); if (b) { vector<u8> a(b->px.size()); for (size_t i = 0; i < a.size(); i++) a[i] = u8(b->px[i] >> 24); c.maskGray(q.x0 + (q.w() - w) / 2, q.y0 + (q.h() - h) / 2, w, h, a.data(), bg); } } }
      else {
        if (alphaOf(bg)) { if (cr.any()) c.fillRound(whole(q), cr, bg); else c.fill(q, bg); }
        if (s.rare && !s.rare->layers.empty()) { Canvas::Saved keep = c.save(); if (cr.any()) c.clipRound(whole(q), cr); for (auto i = s.rare->layers.rbegin(); i != s.rare->layers.rend(); ++i) layer(*i, q, n, s, alpha); c.restore(keep); }
      }
      for (auto& i : *now.shadows) if (i.inset) c.insetShadow(whole(q), cr, i.x * k, i.y * k, i.blur * k, i.spread * k, withAlpha(i.color, alpha));
      borders(s, q, cr);
      if (n->tag == W_img && n->picture && n->picture->have()) {
        float cw = r.w - s.border[1] - s.border[3] - n->pad[1] - n->pad[3], ch = r.h - s.border[0] - s.border[2] - n->pad[0] - n->pad[2], ix = r.x + s.border[3] + n->pad[3], iy = r.y + s.border[0] + n->pad[0], w = cw, h = ch, f = n->picture->w() / n->picture->h();
        if (s.fit == Fit::Contain) { if (cw / std::max(.01f, ch) > f) w = ch * f; else h = cw / f; } else if (s.fit == Fit::Cover) { if (cw / std::max(.01f, ch) > f) h = cw / f; else w = ch * f; }
        IRect room = px({ix, iy, cw, ch}); int iw = std::max(1, (int)roundf(w * k)), ih = std::max(1, (int)roundf(h * k));
        if (s.fit == Fit::Fill) { iw = room.w(); ih = room.h(); }
        BitmapRef b = cut(*n->picture, iw, ih, s.color);
        if (b) { Canvas::Saved keep = c.save(); if (cr.any()) c.clipRound(whole(q), cr); c.clipTo(room); c.image(*b, room.x0 + (room.w() - iw) / 2, s.fitTop ? room.y0 : room.y0 + (room.h() - ih) / 2, alpha); c.restore(keep); }
      }
      if (n->tag == W_svg) drawIcon(c, n, {r.x * k, r.y * k, r.w * k, r.h * k}, k, alpha < 1 ? faded(s, alpha) : s);
      if (n->paint) { Canvas::Saved keep = c.save(); c.clipTo(q); n->paint(c, whole(q), k); c.restore(keep); }
      if (n->tag == W_input || n->tag == W_textarea || n->tag == W_select || n->tag == W_progress) control(n, r, q, s);
    }
    Canvas::State before; bool clipped = s.clips() && (!n->kids.empty() || !n->frags.empty());
    if (clipped) { before = c.state(); int b[4]; for (int i = 0; i < 4; i++) b[i] = line(s.border[i]); IRect in{q.x0 + b[3], q.y0 + b[0], q.x1 - b[1], q.y1 - b[2]}; if (n->barY) in.x1 = std::max(in.x0, px({r.x + r.w - s.border[1] - BAR, 0, 0, 0}).x0); if (n->barX) in.y1 = std::max(in.y0, in.y1 - (int)roundf(BAR * k)); Corners ic = inner(cr, b); if (ic.any()) c.clipRound(whole(in), ic); c.clipTo(in); }
    if (!c.clip().empty()) {
      float sx = x - n->scrollX, sy = y - n->scrollY;
      Abs here; const Abs* ab = &abs; if (s.positioned() || s.moves() || !n->parent) { here = {sx, sy, c.state()}; ab = &here; }
      if (!n->frags.empty()) lines(n, sx, sy);
      for (auto& kp : n->kids) {
        Node* m = kp.get();
        if (m->tag == W_text) { if (!m->frags.empty()) lines(m, sx + m->x, sy + m->y); continue; }
        if (!m->style || m->style->display == Display::None) continue;
        const Style& t = *m->style;
        if (t.position == Position::Fixed) { Canvas::State st = c.state(); c.setState({c.whole(), {}}); late(l, m, m->x, m->y, *ab); c.setState(st); continue; }
        if (t.position == Position::Absolute) { Canvas::State st = c.state(); c.setState(ab->clip); late(l, m, ab->x + m->x, ab->y + m->y, *ab); c.setState(st); continue; }
        float cx = sx + m->x, cy = sy + m->y + stickyPush(m);
        if (t.positioned() || t.opacity < 1 || t.moves()) late(l, m, cx, cy, *ab); else node(m, cx, cy, *ab, l);
      }
    }
    if (clipped) c.setState(before);
    if (n->barX || n->barY) bars(n);
    if (shown && s.outline > 0 && alphaOf(s.outlineColor)) { float o = s.outlineOffset, w = s.outline; IRect a = px({r.x - o - w, r.y - o - w, r.w + 2 * (o + w), r.h + 2 * (o + w)}); int b[4]; for (int& v : b) v = line(w); Corners oc = cr; for (float& v : oc.r) if (v > 0) v += (o + w) * k; c.frame(whole(a), oc, {(float)a.x0 + b[0], (float)a.y0 + b[0], (float)a.w() - 2 * b[0], (float)a.h() - 2 * b[0]}, inner(oc, b), s.outlineColor); }
  }
  static Style faded(const Style& s, float a) { Style t = s; t.color = withAlpha(s.color, a); t.svgStroke = withAlpha(s.svgStroke, a); return t; }

  void lates(vector<Late>& l) {
    std::stable_sort(l.begin(), l.end(), [](const Late& a, const Late& b) { return a.z < b.z; });
    for (size_t i = 0; i < l.size(); i++) {
      Late t = l[i]; vector<Late> more; c.setState(t.clip); Abs ab{t.ax, t.ay, t.aclip};
      node(t.n, t.x, t.y, ab, more);
      if (more.empty()) continue;
      const Style& s = *t.n->style; bool own = !s.zAuto || s.opacity < 1 || s.position == Position::Fixed || s.position == Position::Sticky || s.moves();
      if (own) { lates(more); continue; }
      size_t at = i + 1; for (auto& m : more) { if (m.z <= 0) l.insert(l.begin() + at++, m); else { size_t j = at; while (j < l.size() && l[j].z <= m.z) j++; l.insert(l.begin() + j, m); } }
    }
  }
  void all() { vector<Late> l; Abs ab{0, 0, c.state()}; node(d.root.get(), 0, 0, ab, l); lates(l); }
};

void paintTree(Document& d, Surface s, const IRect& part) {
  Canvas c(s); c.limit(part); c.clipTo(part);
  Color under = d.root->style && alphaOf(d.root->style->background) ? d.root->style->background : 0xFFFFFFFF;
  c.clear(part, 0xFF000000 | (premultiplied(under) & 0xFFFFFF));
  Painter p{d, c, d.scale}; p.all();
}
