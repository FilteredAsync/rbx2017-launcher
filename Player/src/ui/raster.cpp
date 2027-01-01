#include "ui/raster.h"

static inline float clamp01(float v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

Color mixColors(Color a, Color b, float t) {
  if (t <= 0) return a;
  if (t >= 1) return b;
  float aa = float(a >> 24), ba = float(b >> 24), al = aa + (ba - aa) * t;
  if (al <= 0) return 0;
  u32 out = (u32)(al + .5f) << 24;
  for (int s = 0; s <= 16; s += 8) { // mixed with their alpha, as browsers do
    float v = ((a >> s & 255) * aa * (1 - t) + (b >> s & 255) * ba * t) / al;
    out |= (u32)(std::min(255.f, v) + .5f) << s;
  }
  return out;
}

// --- paths -----------------------------------------------------------------------------

void Path::cubic(float x1, float y1, float x2, float y2, float x3, float y3) {
  Point p = at();
  if (lines.empty()) move(0, 0);
  float len = std::hypot(x1 - p.x, y1 - p.y) + std::hypot(x2 - x1, y2 - y1) + std::hypot(x3 - x2, y3 - y2);
  int n = std::max(2, std::min(64, (int)(std::sqrt(len * detail) * 1.6f) + 1));
  auto& l = lines.back();
  for (int i = 1; i <= n; i++) {
    float t = (float)i / n, u = 1 - t;
    float a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    l.push_back({a * p.x + b * x1 + c * x2 + d * x3, a * p.y + b * y1 + c * y2 + d * y3});
  }
}
void Path::quad(float x1, float y1, float x2, float y2) {
  Point p = at();
  cubic(p.x + (x1 - p.x) * 2 / 3, p.y + (y1 - p.y) * 2 / 3, x2 + (x1 - x2) * 2 / 3, y2 + (y1 - y2) * 2 / 3, x2, y2);
}
void Path::arc(float rx, float ry, float turn, bool large, bool sweep, float x, float y) {
  Point p = at();
  rx = std::fabs(rx); ry = std::fabs(ry);
  if (rx < 1e-6f || ry < 1e-6f || (p.x == x && p.y == y)) { line(x, y); return; }
  double phi = turn * 3.14159265358979 / 180, cs = cos(phi), sn = sin(phi);
  double dx = (p.x - x) / 2, dy = (p.y - y) / 2, x1 = cs * dx + sn * dy, y1 = -sn * dx + cs * dy;
  double L = x1 * x1 / (rx * rx) + y1 * y1 / (ry * ry), Rx = rx, Ry = ry;
  if (L > 1) { Rx *= sqrt(L); Ry *= sqrt(L); }
  double num = Rx * Rx * Ry * Ry - Rx * Rx * y1 * y1 - Ry * Ry * x1 * x1, den = Rx * Rx * y1 * y1 + Ry * Ry * x1 * x1;
  double k = (large == sweep ? -1 : 1) * sqrt(std::max(0.0, num / std::max(1e-12, den)));
  double cx1 = k * Rx * y1 / Ry, cy1 = -k * Ry * x1 / Rx;
  double cx = cs * cx1 - sn * cy1 + (p.x + x) / 2, cy = sn * cx1 + cs * cy1 + (p.y + y) / 2;
  double a0 = atan2((y1 - cy1) / Ry, (x1 - cx1) / Rx), a1 = atan2((-y1 - cy1) / Ry, (-x1 - cx1) / Rx), da = a1 - a0;
  if (sweep && da < 0) da += 2 * 3.14159265358979;
  if (!sweep && da > 0) da -= 2 * 3.14159265358979;
  int n = std::max(3, std::min(96, (int)(fabs(da) * sqrt(std::max(Rx, Ry) * detail) * 1.5) + 1));
  auto& l = lines.back();
  for (int i = 1; i <= n; i++) {
    double a = a0 + da * i / n, ex = Rx * cos(a), ey = Ry * sin(a);
    l.push_back(i == n ? Point{x, y} : Point{float(cs * ex - sn * ey + cx), float(sn * ex + cs * ey + cy)});
  }
}
void Path::close() {
  if (lines.empty()) return;
  closed.back() = 1;
  Point p = lines.back().front();
  lines.push_back({p}); // the next piece starts where this one did
  closed.push_back(0);
}
void Path::ellipse(float cx, float cy, float rx, float ry) {
  move(cx + rx, cy);
  arc(rx, ry, 0, false, true, cx - rx, cy);
  arc(rx, ry, 0, false, true, cx + rx, cy);
  close();
}
void Path::rect(float x, float y, float w, float h, float r) {
  r = std::min(r, std::min(w, h) / 2);
  if (r <= 0) { move(x, y); line(x + w, y); line(x + w, y + h); line(x, y + h); close(); return; }
  move(x + r, y); line(x + w - r, y); arc(r, r, 0, false, true, x + w, y + r);
  line(x + w, y + h - r); arc(r, r, 0, false, true, x + w - r, y + h);
  line(x + r, y + h); arc(r, r, 0, false, true, x, y + h - r);
  line(x, y + r); arc(r, r, 0, false, true, x + r, y); close();
}
Path Path::turned(const Affine& m) const {
  Path o = *this;
  for (auto& l : o.lines) for (auto& p : l) p = m.of(p.x, p.y);
  return o;
}

bool readPath(string_view d, Path& out) {
  size_t i = 0;
  auto skip = [&] { while (i < d.size() && (d[i] == ' ' || d[i] == ',' || d[i] == '\n' || d[i] == '\t' || d[i] == '\r')) i++; };
  auto more = [&] { skip(); return i < d.size() && ((d[i] >= '0' && d[i] <= '9') || d[i] == '-' || d[i] == '+' || d[i] == '.'); };
  auto num = [&]() -> float {
    skip();
    size_t from = i;
    if (i < d.size() && (d[i] == '-' || d[i] == '+')) i++;
    while (i < d.size() && d[i] >= '0' && d[i] <= '9') i++;
    if (i < d.size() && d[i] == '.') { i++; while (i < d.size() && d[i] >= '0' && d[i] <= '9') i++; }
    if (i < d.size() && (d[i] == 'e' || d[i] == 'E')) { i++; if (i < d.size() && (d[i] == '-' || d[i] == '+')) i++; while (i < d.size() && d[i] >= '0' && d[i] <= '9') i++; }
    return (float)toNumber(d.substr(from, i - from));
  };
  auto flag = [&]() { skip(); return i < d.size() && d[i++] == '1'; };
  char cmd = 0, before = 0;
  float cx = 0, cy = 0; // the last curve's second handle
  for (;;) {
    skip();
    if (i >= d.size()) break;
    size_t from = i;
    if ((d[i] >= 'a' && d[i] <= 'z') || (d[i] >= 'A' && d[i] <= 'Z')) cmd = d[i++];
    else if (!cmd) return false;
    else if (cmd == 'M') cmd = 'L';
    else if (cmd == 'm') cmd = 'l';
    if (cmd == 'z' || cmd == 'Z') { out.close(); before = 'z'; cmd = 0; continue; }
    if (!more()) return false;
    Point p = out.at();
    bool rel = cmd >= 'a';
    float ox = rel ? p.x : 0, oy = rel ? p.y : 0;
    switch (cmd & ~32) {
      case 'M': { float x = num() + ox, y = num() + oy; if (!out.lines.empty() && out.lines.back().size() == 1) { out.lines.pop_back(); out.closed.pop_back(); } out.move(x, y); break; }
      case 'L': { float x = num() + ox, y = num() + oy; out.line(x, y); break; }
      case 'H': out.line(num() + ox, p.y); break;
      case 'V': out.line(p.x, num() + oy); break;
      case 'C': { float a = num() + ox, b = num() + oy; cx = num() + ox; cy = num() + oy; float x = num() + ox, y = num() + oy; out.cubic(a, b, cx, cy, x, y); break; }
      case 'S': { bool c = before == 'C' || before == 'S'; float a = c ? 2 * p.x - cx : p.x, b = c ? 2 * p.y - cy : p.y; cx = num() + ox; cy = num() + oy; float x = num() + ox, y = num() + oy; out.cubic(a, b, cx, cy, x, y); break; }
      case 'Q': { cx = num() + ox; cy = num() + oy; float x = num() + ox, y = num() + oy; out.quad(cx, cy, x, y); break; }
      case 'T': { bool c = before == 'Q' || before == 'T'; cx = c ? 2 * p.x - cx : p.x; cy = c ? 2 * p.y - cy : p.y; float x = num() + ox, y = num() + oy; out.quad(cx, cy, x, y); break; }
      case 'A': { float rx = num(), ry = num(), t = num(); bool l = flag(), s = flag(); float x = num() + ox, y = num() + oy; out.arc(rx, ry, t, l, s, x, y); break; }
      default: return false;
    }
    before = cmd & ~32;
    if (i == from) return false;
  }
  return true;
}

static bool bounds(const Path& p, float grow, int& x0, int& y0, int& w, int& h) {
  float a = 1e9f, b = 1e9f, c = -1e9f, d = -1e9f;
  for (auto& l : p.lines) for (auto& q : l) { a = std::min(a, q.x); b = std::min(b, q.y); c = std::max(c, q.x); d = std::max(d, q.y); }
  if (!(c >= a) || c - a > 8000 || d - b > 8000 || a < -20000 || b < -20000 || c > 20000 || d > 20000) return false;
  x0 = (int)floor(a - grow); y0 = (int)floor(b - grow);
  w = (int)ceil(c + grow) - x0 + 1; h = (int)ceil(d + grow) - y0 + 1;
  return true;
}

// Areas: each edge leaves its signed share in the cells it crosses, a sum
// along the row makes the coverage (as font rasterizers do).
Mask fillMask(const Path& p, bool evenOdd) {
  Mask m;
  if (!bounds(p, 0, m.x, m.y, m.w, m.h)) return m;
  vector<float> acc((size_t)(m.w + 2) * m.h, 0.f);
  int W = m.w + 2;
  auto edge = [&](Point a, Point b) {
    a.x -= m.x; b.x -= m.x; a.y -= m.y; b.y -= m.y;
    if (a.y == b.y) return;
    float dir = 1;
    if (a.y > b.y) { std::swap(a, b); dir = -1; }
    float dxdy = (b.x - a.x) / (b.y - a.y), x = a.x;
    for (int y = std::max(0, (int)a.y); y < std::min(m.h, (int)ceil(b.y)); y++) {
      float* row = &acc[(size_t)y * W];
      float dy = std::min(float(y + 1), b.y) - std::max((float)y, a.y);
      if (dy <= 0) continue;
      float xn = x + dxdy * dy, d = dy * dir;
      float lo = std::max(0.f, std::min(x, xn)), hi = std::min((float)m.w, std::max(x, xn));
      float lof = floor(lo); int li = (int)lof; float hic = ceil(hi); int hn = (int)hic;
      if (hn <= li + 1) {
        float mid = .5f * (x + xn) - lof;
        row[li] += d - d * mid; row[li + 1] += d * mid;
      } else {
        float s = 1 / (hi - lo), x0f = lo - lof, a0 = .5f * s * (1 - x0f) * (1 - x0f), x1f = hi - hic + 1, am = .5f * s * x1f * x1f;
        row[li] += d * a0;
        if (hn == li + 2) row[li + 1] += d * (1 - a0 - am);
        else {
          float a1 = s * (1.5f - x0f);
          row[li + 1] += d * (a1 - a0);
          for (int i = li + 2; i < hn - 1; i++) row[i] += d * s;
          float a2 = a1 + (hn - li - 3) * s;
          row[hn - 1] += d * (1 - a2 - am);
        }
        row[hn] += d * am;
      }
      x = xn;
    }
  };
  for (auto& l : p.lines) {
    for (size_t i = 1; i < l.size(); i++) edge(l[i - 1], l[i]);
    if (l.size() > 2) edge(l.back(), l.front());
  }
  m.a.resize((size_t)m.w * m.h);
  for (int y = 0; y < m.h; y++) {
    float sum = 0;
    for (int x = 0; x < m.w; x++) {
      sum += acc[(size_t)y * W + x];
      float v = std::fabs(sum);
      if (evenOdd) { v = fmod(v, 2.f); if (v > 1) v = 2 - v; }
      m.a[(size_t)y * m.w + x] = (u8)(std::min(1.f, v) * 255 + .5f);
    }
  }
  return m;
}

// Lines: how far each pixel is from the nearest piece. Ends and corners are round.
Mask strokeMask(const Path& p, float width, bool) {
  Mask m;
  float half = std::max(.25f, width / 2);
  if (!bounds(p, half + 1, m.x, m.y, m.w, m.h)) return m;
  vector<float> near2((size_t)m.w * m.h, 1e9f);
  auto piece = [&](Point a, Point b) {
    a.x -= m.x; a.y -= m.y; b.x -= m.x; b.y -= m.y;
    float g = half + 1, dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
    int x0 = std::max(0, (int)(std::min(a.x, b.x) - g)), x1 = std::min(m.w - 1, (int)(std::max(a.x, b.x) + g));
    int y0 = std::max(0, (int)(std::min(a.y, b.y) - g)), y1 = std::min(m.h - 1, (int)(std::max(a.y, b.y) + g));
    for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) {
      float px = x + .5f - a.x, py = y + .5f - a.y, t = len > 0 ? clamp01((px * dx + py * dy) / len) : 0;
      px -= t * dx; py -= t * dy;
      float d = px * px + py * py;
      float& n = near2[(size_t)y * m.w + x];
      if (d < n) n = d;
    }
  };
  for (size_t k = 0; k < p.lines.size(); k++) {
    auto& l = p.lines[k];
    if (l.size() == 1) { if (!(k > 0 && p.closed[k - 1]) && p.closed[k]) piece(l[0], l[0]); continue; }
    for (size_t i = 1; i < l.size(); i++) piece(l[i - 1], l[i]);
    if (p.closed[k]) piece(l.back(), l.front());
  }
  m.a.resize(near2.size());
  for (size_t i = 0; i < near2.size(); i++) m.a[i] = near2[i] > 1e8f ? 0 : (u8)(clamp01(half + .5f - sqrtf(near2[i])) * 255 + .5f);
  return m;
}

// --- the canvas ------------------------------------------------------------------------

static inline u32 over(u32 from, u32 to) { // both multiplied
  u32 ia = 255 - (from >> 24);
  u32 rb = (to & 0xFF00FF) * ia + 0x800080, ag = (to >> 8 & 0xFF00FF) * ia + 0x800080;
  rb = (rb + (rb >> 8 & 0xFF00FF)) >> 8 & 0xFF00FF;
  ag = (ag + (ag >> 8 & 0xFF00FF)) & 0xFF00FF00;
  return from + (rb | ag);
}
static inline u32 faded(u32 c, u32 a) { // c * a / 255
  u32 rb = (c & 0xFF00FF) * a + 0x800080, ag = (c >> 8 & 0xFF00FF) * a + 0x800080;
  rb = (rb + (rb >> 8 & 0xFF00FF)) >> 8 & 0xFF00FF;
  ag = (ag + (ag >> 8 & 0xFF00FF)) & 0xFF00FF00;
  return rb | ag;
}

// How much of the pixel in column x of row y is inside a rounded rectangle.
static float roundCover(const Rect& r, const Corners& c, float px, float py) {
  float x1 = r.x + r.w, y1 = r.y + r.h;
  float cover = clamp01(px + .5f - r.x) * clamp01(x1 - px + .5f) * clamp01(py + .5f - r.y) * clamp01(y1 - py + .5f);
  if (cover <= 0) return 0;
  int k = px < r.x + r.w / 2 ? (py < r.y + r.h / 2 ? 0 : 3) : (py < r.y + r.h / 2 ? 1 : 2);
  float rad = c.r[k];
  if (rad <= 0) return cover;
  float cx = k == 0 || k == 3 ? r.x + rad : x1 - rad, cy = k < 2 ? r.y + rad : y1 - rad;
  float dx = k == 0 || k == 3 ? cx - px : px - cx, dy = k < 2 ? cy - py : py - cy;
  if (dx <= 0 || dy <= 0) return cover;
  return std::min(cover, clamp01(rad + .5f - sqrtf(dx * dx + dy * dy)));
}

void Canvas::clipRound(Rect r, Corners c) {
  clipTo({(int)floor(r.x + .01f), (int)floor(r.y + .01f), (int)ceil(r.x + r.w - .01f), (int)ceil(r.y + r.h - .01f)});
  if (c.any()) rounds_.push_back({r, c});
}

const u8* Canvas::rounded(int y, int x0, int x1, const u8* cov) {
  bool made = false;
  for (auto& q : rounds_) {
    float top = std::max(q.c.r[0], q.c.r[1]), low = std::max(q.c.r[2], q.c.r[3]);
    if (y >= q.r.y + top && y + 1 <= q.r.y + q.r.h - low) continue;
    if (!made) {
      if (cov_.size() < (size_t)(x1 - x0)) cov_.resize(x1 - x0);
      if (cov && cov != cov_.data()) memcpy(cov_.data(), cov, x1 - x0);
      else if (!cov) memset(cov_.data(), 255, x1 - x0);
      made = true;
    }
    float wide = std::max(std::max(q.c.r[0], q.c.r[1]), std::max(q.c.r[2], q.c.r[3])) + 1;
    for (int x = x0; x < x1; x++) {
      if (x > q.r.x + wide && x < q.r.x + q.r.w - wide) { x = std::min(x1, (int)ceilf(q.r.x + q.r.w - wide)) - 1; continue; } // never back: the edge can lie between two dots
      float v = roundCover(q.r, q.c, x + .5f, y + .5f);
      if (v < 1) cov_[x - x0] = (u8)(cov_[x - x0] * v + .5f);
    }
  }
  return made ? cov_.data() : cov;
}

void Canvas::span(int y, int x0, int x1, u32 c, const u8* cov) {
  if (y < clip_.y0 || y >= clip_.y1) return;
  if (x0 < clip_.x0) { if (cov) cov += clip_.x0 - x0; x0 = clip_.x0; }
  if (x1 > clip_.x1) x1 = clip_.x1;
  if (x0 >= x1) return;
  if (!rounds_.empty()) cov = rounded(y, x0, x1, cov);
  u32* to = s.row(y) + x0;
  int n = x1 - x0;
  if (!cov) {
    if (c >> 24 == 255) std::fill(to, to + n, c);
    else if (c) for (int i = 0; i < n; i++) to[i] = over(c, to[i]);
    return;
  }
  for (int i = 0; i < n; i++) {
    u32 a = cov[i];
    if (a == 255) to[i] = c >> 24 == 255 ? c : over(c, to[i]);
    else if (a) to[i] = over(faded(c, a), to[i]);
  }
}

void Canvas::pixels(int y, int x0, int x1, const u32* from, u32 alpha) {
  if (y < clip_.y0 || y >= clip_.y1) return;
  if (x0 < clip_.x0) { from += clip_.x0 - x0; x0 = clip_.x0; }
  if (x1 > clip_.x1) x1 = clip_.x1;
  if (x0 >= x1) return;
  const u8* cov = rounds_.empty() ? nullptr : rounded(y, x0, x1, nullptr);
  u32* to = s.row(y) + x0;
  int n = x1 - x0;
  for (int i = 0; i < n; i++) {
    u32 a = cov ? mul255(cov[i], alpha) : alpha, c = from[i];
    if (a != 255) c = faded(c, a);
    to[i] = c >> 24 == 255 ? c : c ? over(c, to[i]) : to[i];
  }
}

void Canvas::clear(const IRect& r, u32 c) { IRect q = r.cut(clip_); for (int y = q.y0; y < q.y1; y++) std::fill(s.row(y) + q.x0, s.row(y) + q.x1, c); }
void Canvas::fill(const IRect& r, Color c) {
  if (!(c >> 24)) return;
  IRect q = r.cut(clip_);
  u32 p = premultiplied(c);
  for (int y = q.y0; y < q.y1; y++) span(y, q.x0, q.x1, p, nullptr);
}
void Canvas::fillSoft(Rect r, Color c) {
  float x1 = r.x + r.w, y1 = r.y + r.h;
  if (fabs(r.x - roundf(r.x)) < .02f && fabs(r.y - roundf(r.y)) < .02f && fabs(x1 - roundf(x1)) < .02f && fabs(y1 - roundf(y1)) < .02f) { fill({(int)roundf(r.x), (int)roundf(r.y), (int)roundf(x1), (int)roundf(y1)}, c); return; }
  fillRound(r, {}, c);
}

void Canvas::fillRound(Rect r, Corners c, Color color) {
  if (!(color >> 24) || r.w <= 0 || r.h <= 0) return;
  IRect q = IRect{(int)floor(r.x), (int)floor(r.y), (int)ceil(r.x + r.w), (int)ceil(r.y + r.h)}.cut(clip_);
  u32 p = premultiplied(color);
  vector<u8> cov(std::max(0, q.w()));
  for (int y = q.y0; y < q.y1; y++) {
    float py = y + .5f, top = std::max(c.r[0], c.r[1]), low = std::max(c.r[2], c.r[3]);
    bool edge = py < r.y + top + .5f || py > r.y + r.h - low - .5f || r.x != floorf(r.x) || r.w != floorf(r.w);
    if (!edge) { span(y, q.x0, q.x1, p, nullptr); continue; }
    for (int x = q.x0; x < q.x1; x++) cov[x - q.x0] = (u8)(roundCover(r, c, x + .5f, py) * 255 + .5f);
    span(y, q.x0, q.x1, p, cov.data());
  }
}

void Canvas::frame(Rect o, Corners co, Rect i, Corners ci, Color color) {
  if (!(color >> 24)) return;
  IRect q = IRect{(int)floor(o.x), (int)floor(o.y), (int)ceil(o.x + o.w), (int)ceil(o.y + o.h)}.cut(clip_);
  u32 p = premultiplied(color);
  vector<u8> cov(std::max(0, q.w()));
  for (int y = q.y0; y < q.y1; y++) {
    float py = y + .5f;
    for (int x = q.x0; x < q.x1; x++) {
      float in = i.w > 0 && i.h > 0 ? roundCover(i, ci, x + .5f, py) : 0;
      cov[x - q.x0] = in >= 1 ? 0 : (u8)(std::max(0.f, roundCover(o, co, x + .5f, py) - in) * 255 + .5f);
    }
    span(y, q.x0, q.x1, p, cov.data());
  }
}

void Canvas::mask(const Mask& m, int dx, int dy, Color c) {
  if (m.a.empty()) return;
  u32 p = premultiplied(c);
  for (int y = 0; y < m.h; y++) span(m.y + dy + y, m.x + dx, m.x + dx + m.w, p, &m.a[(size_t)y * m.w]);
}
void Canvas::maskGray(int x, int y, int w, int h, const u8* a, Color c) {
  u32 p = premultiplied(c);
  for (int i = 0; i < h; i++) span(y + i, x, x + w, p, a + (size_t)i * w);
}

void Canvas::maskLcd(int x, int y, int w, int h, const u8* m, Color c) {
  IRect q = IRect{x, y, x + w, y + h}.cut(clip_);
  u32 ca = c >> 24;
  int cr = c >> 16 & 255, cg = c >> 8 & 255, cb = c & 255;
  for (int yy = q.y0; yy < q.y1; yy++) {
    const u8* from = m + ((size_t)(yy - y) * w + (q.x0 - x)) * 3;
    const u8* cov = rounds_.empty() ? nullptr : rounded(yy, q.x0, q.x1, nullptr);
    u32* to = s.row(yy) + q.x0;
    for (int i = 0; i < q.w(); i++, from += 3) {
      u32 r = from[0], g = from[1], b = from[2];
      if (!(r | g | b)) continue;
      u32 a = cov ? mul255(ca, cov[i]) : ca;
      if (a != 255) { r = mul255(r, a); g = mul255(g, a); b = mul255(b, a); }
      u32 t = to[i];
      int tr = t >> 16 & 255, tg = t >> 8 & 255, tb = t & 255;
      tr += ((cr - tr) * (int)r + 127) / 255; tg += ((cg - tg) * (int)g + 127) / 255; tb += ((cb - tb) * (int)b + 127) / 255;
      to[i] = (t & 0xFF000000) | tr << 16 | tg << 8 | tb;
    }
  }
}

// The soft edge of a blurred box: the two directions can be worked out by themselves.
static float soft(float d, float sigma) { // how much is left of an edge d pixels away
  if (sigma < .01f) return clamp01(d + .5f);
  return .5f * (1 + erff(d / (sigma * 1.41421356f)));
}
void Canvas::shadow(Rect b, float blur, Color c, const IRect& notIn) {
  if (!(c >> 24) || b.w <= 0 || b.h <= 0) return;
  float sigma = blur / 2;
  int g = (int)ceil(blur + 1);
  IRect q = IRect{(int)floor(b.x) - g, (int)floor(b.y) - g, (int)ceil(b.x + b.w) + g, (int)ceil(b.y + b.h) + g}.cut(clip_);
  if (q.empty()) return;
  vector<float> across(q.w());
  for (int x = q.x0; x < q.x1; x++) across[x - q.x0] = soft(x + .5f - b.x, sigma) * soft(b.x + b.w - x - .5f, sigma);
  vector<u8> cov(q.w());
  u32 p = premultiplied(c);
  for (int y = q.y0; y < q.y1; y++) {
    float down = soft(y + .5f - b.y, sigma) * soft(b.y + b.h - y - .5f, sigma);
    bool inside = y >= notIn.y0 && y < notIn.y1;
    for (int i = 0; i < q.w(); i++) cov[i] = (u8)(across[i] * down * 255 + .5f);
    if (!inside || notIn.empty()) { span(y, q.x0, q.x1, p, cov.data()); continue; }
    int a = std::max(q.x0, notIn.x0), e = std::min(q.x1, notIn.x1);
    if (a > q.x0) span(y, q.x0, a, p, cov.data());
    if (e < q.x1) span(y, std::max(e, q.x0), q.x1, p, cov.data() + (std::max(e, q.x0) - q.x0));
  }
}

void Canvas::insetShadow(Rect b, Corners cr, float dx, float dy, float blur, float spread, Color c) {
  Rect in{b.x + dx + spread, b.y + dy + spread, b.w - 2 * spread, b.h - 2 * spread};
  Corners ci = cr;
  for (float& r : ci.r) r = std::max(0.f, r - spread);
  if (blur <= 0) { Saved k = save(); clipRound(b, cr); frame({b.x - 2 + std::min(0.f, dx), b.y - 2 + std::min(0.f, dy), b.w + 4 + fabs(dx), b.h + 4 + fabs(dy)}, {}, in, ci, c); restore(k); return; }
  Saved k = save();
  clipRound(b, cr);
  IRect q = IRect{(int)floor(b.x), (int)floor(b.y), (int)ceil(b.x + b.w), (int)ceil(b.y + b.h)}.cut(clip_);
  vector<u8> cov(std::max(0, q.w()));
  u32 p = premultiplied(c);
  for (int y = q.y0; y < q.y1; y++) {
    float down = soft(y + .5f - in.y, blur / 2) * soft(in.y + in.h - y - .5f, blur / 2);
    for (int x = q.x0; x < q.x1; x++) cov[x - q.x0] = (u8)((1 - down * soft(x + .5f - in.x, blur / 2) * soft(in.x + in.w - x - .5f, blur / 2)) * 255 + .5f);
    span(y, q.x0, q.x1, p, cov.data());
  }
  restore(k);
}

void Canvas::gradient(const IRect& r, Rect of, float angle, const vector<Stop>& stops) {
  if (stops.empty()) return;
  double a = angle * 3.14159265358979 / 180, sx = sin(a), sy = -cos(a);
  double len = fabs(of.w * sx) + fabs(of.h * sy);
  if (len <= 0) return;
  IRect q = r.cut(clip_);
  vector<u32> line(std::max(0, q.w()));
  u32 table[257];
  for (int i = 0; i <= 256; i++) {
    float t = i / 256.f; size_t k = 0;
    while (k < stops.size() && stops[k].at < t) k++;
    Color c = k == 0 ? stops[0].color : k == stops.size() ? stops.back().color : mixColors(stops[k - 1].color, stops[k].color, stops[k].at > stops[k - 1].at ? (t - stops[k - 1].at) / (stops[k].at - stops[k - 1].at) : 1);
    table[i] = premultiplied(c);
  }
  for (int y = q.y0; y < q.y1; y++) {
    for (int x = q.x0; x < q.x1; x++) {
      double t = ((x + .5 - of.x - of.w / 2) * sx + (y + .5 - of.y - of.h / 2) * sy) / len + .5;
      line[x - q.x0] = table[(int)(std::min(1.0, std::max(0.0, t)) * 256)];
    }
    pixels(y, q.x0, q.x1, line.data(), 255);
  }
}

void Canvas::image(const Bitmap& b, int x, int y, float alpha) {
  u32 a = (u32)(clamp01(alpha) * 255 + .5f);
  for (int i = std::max(0, clip_.y0 - y); i < std::min(b.h, clip_.y1 - y); i++) pixels(y + i, x, x + b.w, b.px.data() + (size_t)i * b.w, a);
}
void Canvas::surface(const Surface& b, int x, int y, float alpha) {
  u32 a = (u32)(clamp01(alpha) * 255 + .5f);
  for (int i = std::max(0, clip_.y0 - y); i < std::min(b.h, clip_.y1 - y); i++) pixels(y + i, x, x + b.w, b.row(i), a);
}

// --- pictures of another size --------------------------------------------------------------

// Each new pixel is the average of what it covers; between pixels when it grows.
struct Weights { vector<int> from; vector<int> count; vector<float> w; int most; };
static Weights weigh(int from, int to) {
  Weights o;
  double ratio = (double)from / to, reach = std::max(1.0, ratio);
  o.most = (int)ceil(reach) * 2 + 2;
  o.from.resize(to); o.count.resize(to); o.w.assign((size_t)to * o.most, 0);
  for (int i = 0; i < to; i++) {
    double at = (i + .5) * ratio - .5;
    int a = std::max(0, (int)ceil(at - reach)), b = std::min(from - 1, (int)floor(at + reach));
    if (b < a) a = b = std::min(from - 1, std::max(0, (int)(at + .5)));
    double sum = 0;
    for (int k = a; k <= b && k - a < o.most; k++) { double v = std::max(0.0, 1 - fabs(k - at) / reach); o.w[(size_t)i * o.most + k - a] = (float)v; sum += v; }
    o.from[i] = a; o.count[i] = std::min(o.most, b - a + 1);
    if (sum <= 0) { o.w[(size_t)i * o.most] = 1; sum = 1; }
    for (int k = 0; k < o.count[i]; k++) o.w[(size_t)i * o.most + k] /= (float)sum;
  }
  return o;
}

BitmapRef resized(const Bitmap& b, int w, int h) {
  auto out = std::make_shared<Bitmap>();
  out->w = w; out->h = h; out->solid = b.solid;
  out->px.resize((size_t)w * h);
  if (w <= 0 || h <= 0 || b.px.empty()) return out;
  if (w == b.w && h == b.h) { out->px = b.px; return out; }
  Weights wx = weigh(b.w, w), wy = weigh(b.h, h);
  // Rows first, each kept only as long as a later row needs it.
  vector<float> ring((size_t)wy.most * w * 4);
  vector<int> has(wy.most, -1);
  for (int y = 0; y < h; y++) {
    vector<float> sum((size_t)w * 4, 0.f);
    for (int k = 0; k < wy.count[y]; k++) {
      int sy = wy.from[y] + k, slot = sy % wy.most;
      float* line = &ring[(size_t)slot * w * 4];
      if (has[slot] != sy) {
        has[slot] = sy;
        const u32* from = b.px.data() + (size_t)sy * b.w;
        for (int x = 0; x < w; x++) {
          float c0 = 0, c1 = 0, c2 = 0, c3 = 0;
          const float* ws = &wx.w[(size_t)x * wx.most];
          for (int j = 0; j < wx.count[x]; j++) { u32 p = from[wx.from[x] + j]; float q = ws[j]; c0 += (p & 255) * q; c1 += (p >> 8 & 255) * q; c2 += (p >> 16 & 255) * q; c3 += (p >> 24) * q; }
          line[x * 4] = c0; line[x * 4 + 1] = c1; line[x * 4 + 2] = c2; line[x * 4 + 3] = c3;
        }
      }
      float q = wy.w[(size_t)y * wy.most + k];
      for (int i = 0; i < w * 4; i++) sum[i] += line[i] * q;
    }
    u32* to = &out->px[(size_t)y * w];
    for (int x = 0; x < w; x++) to[x] = (u32)(sum[x * 4 + 3] + .5f) << 24 | (u32)(sum[x * 4 + 2] + .5f) << 16 | (u32)(sum[x * 4 + 1] + .5f) << 8 | (u32)(sum[x * 4] + .5f);
    if (b.solid) for (int x = 0; x < w; x++) to[x] |= 0xFF000000;
  }
  return out;
}

BitmapRef blurred(const Bitmap& b, float radius, float brightness) {
  // Three box blurs look like a round one. Done small: what is blurred has no detail.
  int cut = std::max(1, (int)(radius / 3));
  auto small = resized(b, std::max(1, b.w / cut), std::max(1, b.h / cut));
  int r = std::max(1, (int)(radius / cut * .94f + .5f));
  auto pass = [&](bool down) {
    int n = down ? small->h : small->w, lines = down ? small->w : small->h, step = down ? small->w : 1, next = down ? 1 : small->w;
    vector<u32> tmp(n);
    for (int l = 0; l < lines; l++) {
      u32* p = small->px.data() + (size_t)l * next;
      for (int i = 0; i < n; i++) tmp[i] = p[(size_t)i * step];
      int s[4] = {0, 0, 0, 0}, width = 2 * r + 1;
      auto at = [&](int i) { return tmp[std::min(n - 1, std::max(0, i))]; };
      for (int i = -r; i <= r; i++) { u32 c = at(i); for (int k = 0; k < 4; k++) s[k] += c >> (k * 8) & 255; }
      for (int i = 0; i < n; i++) {
        p[(size_t)i * step] = u32(s[0] / width) | u32(s[1] / width) << 8 | u32(s[2] / width) << 16 | u32(s[3] / width) << 24;
        u32 add = at(i + r + 1), sub = at(i - r);
        for (int k = 0; k < 4; k++) s[k] += int(add >> (k * 8) & 255) - int(sub >> (k * 8) & 255);
      }
    }
  };
  for (int i = 0; i < 3; i++) { pass(false); pass(true); }
  for (u32& p : small->px) { u32 o = p & 0xFF000000; for (int k = 0; k < 24; k += 8) o |= (u32)std::min(255.f, (p >> k & 255) * brightness) << k; p = o; }
  return resized(*small, b.w, b.h);
}
