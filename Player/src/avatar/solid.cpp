#include "avatar/solid.h"

namespace solid {
struct Tables { u16 in[256]; u8 out[4097]; Tables() { for (int i = 0; i < 256; i++) { double c = i / 255.; in[i] = (u16)(65535 * (c <= .04045 ? c / 12.92 : std::pow((c + .055) / 1.055, 2.4)) + .5); } for (int i = 0; i <= 4096; i++) { double c = i / 4096.; out[i] = (u8)(255 * (c <= .0031308 ? c * 12.92 : 1.055 * std::pow(c, 1 / 2.4) - .055) + .5); } } };
static const Tables& tables() { static const Tables t; return t; }
float light(int v) { return tables().in[v & 255] / 65535.f; }

Mat Mat::operator*(const Mat& o) const { Mat m; for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) m.r[i * 3 + j] = r[i * 3] * o.r[j] + r[i * 3 + 1] * o.r[3 + j] + r[i * 3 + 2] * o.r[6 + j]; m.p = of(o.p); return m; }
Mat Mat::inverse() const {
  const float* a = r; float c0 = a[4] * a[8] - a[5] * a[7], c1 = a[5] * a[6] - a[3] * a[8], c2 = a[3] * a[7] - a[4] * a[6], d = a[0] * c0 + a[1] * c1 + a[2] * c2; Mat m; if (std::fabs(d) < 1e-12f) return m; d = 1 / d;
  m.r[0] = c0 * d; m.r[1] = (a[2] * a[7] - a[1] * a[8]) * d; m.r[2] = (a[1] * a[5] - a[2] * a[4]) * d; m.r[3] = c1 * d; m.r[4] = (a[0] * a[8] - a[2] * a[6]) * d; m.r[5] = (a[2] * a[3] - a[0] * a[5]) * d; m.r[6] = c2 * d; m.r[7] = (a[1] * a[6] - a[0] * a[7]) * d; m.r[8] = (a[0] * a[4] - a[1] * a[3]) * d; m.p = m.turn(p) * -1; return m;
}
Mat Mat::aroundX(float a) { Mat m; float c = std::cos(a), s = std::sin(a); m.r[4] = c; m.r[5] = -s; m.r[7] = s; m.r[8] = c; return m; }
Mat Mat::aroundY(float a) { Mat m; float c = std::cos(a), s = std::sin(a); m.r[0] = c; m.r[2] = s; m.r[6] = -s; m.r[8] = c; return m; }

TextureRef texture(const Bitmap& from, int most) {
  auto t = std::make_shared<Texture>(); if (from.w < 1 || from.h < 1) return nullptr; const Bitmap* b = &from; BitmapRef little; if (from.w > most || from.h > most) { float k = (float)most / std::max(from.w, from.h); little = resized(from, std::max(1, (int)(from.w * k)), std::max(1, (int)(from.h * k))); b = little.get(); }
  Texture::Level l{b->w, b->h, b->px}; for (u32& p : l.px) { u32 a = p >> 24; if (a == 255) continue; t->clear = true; if (!a) { p = 0; continue; } auto un = [a](u32 c) { return std::min(255u, (c * 255 + a / 2) / a); }; p = a << 24 | un(p >> 16 & 255) << 16 | un(p >> 8 & 255) << 8 | un(p & 255); }
  t->levels.push_back(std::move(l)); const Tables& T = tables();
  while (t->levels.back().w > 4 && t->levels.back().h > 4) { // each half as large, mixed as light
    const Texture::Level& f = t->levels.back(); Texture::Level n{f.w / 2, f.h / 2, {}}; n.px.resize((size_t)n.w * n.h);
    for (int y = 0; y < n.h; y++) for (int x = 0; x < n.w; x++) { u32 a = 0; u64 r = 0, g = 0, bl = 0; for (int i = 0; i < 4; i++) { u32 p = f.px[(size_t)(y * 2 + (i >> 1)) * f.w + x * 2 + (i & 1)], pa = p >> 24; a += pa; r += (u64)T.in[p >> 16 & 255] * pa; g += (u64)T.in[p >> 8 & 255] * pa; bl += (u64)T.in[p & 255] * pa; } n.px[(size_t)y * n.w + x] = a ? (a + 2) / 4 << 24 | T.out[r / a >> 4] << 16 | T.out[g / a >> 4] << 8 | T.out[bl / a >> 4] : 0; }
    t->levels.push_back(std::move(n));
  } return t;
}
void normalsOf(Mesh& m) {
  m.normal.assign(m.at.size(), Vec()); auto one = [&](u32 a, u32 b, u32 c) { Vec n = cross(m.at[c] - m.at[b], m.at[a] - m.at[b]); for (u32 i : {a, b, c}) m.normal[i] = m.normal[i] + n; };
  if (m.index.empty()) for (u32 i = 0; i + 2 < m.at.size(); i += 3) one(i, i + 1, i + 2); else for (size_t i = 0; i + 2 < m.index.size(); i += 3) one(m.index[i], m.index[i + 1], m.index[i + 2]); for (Vec& n : m.normal) n = unit(n);
}
Eye look(Vec from, Vec at, float mx, float my, float hw, float hh) { // the eye looks along -z
  Vec z = unit(from - at), x = unit(cross({0, 1, 0}, z)), y = cross(z, x); Mat m; float r[9] = {x.x, x.y, x.z, y.x, y.y, y.z, z.x, z.y, z.z}; std::copy(r, r + 9, m.r); m.p = m.turn(from) * -1; return {m, mx - hw, mx + hw, my - hh, my + hh};
}

// --- triangles -----------------------------------------------------------------------------

struct Point { float x, y, w, u, v, l; }; // on the picture; w = 1 / how far; u, v, l: its picture and its light, times w
struct Ink { const Texture* map; float color[3]; bool blend, keeps; float least; };
struct Target { int w, h; u32* px; float* depth; };

// A picture's color at a place, as light and not multiplied -> its cover 0..1.
struct Seen { float r, g, b, a; };
static inline Seen sample(const Texture::Level& t, bool clear, float u, float v) {
  const Tables& T = tables(); float x = u * t.w - .5f, y = v * t.h - .5f; x = std::min(std::max(x, 0.f), (float)t.w - 1); y = std::min(std::max(y, 0.f), (float)t.h - 1); int x0 = (int)x, y0 = (int)y, x1 = std::min(x0 + 1, t.w - 1), y1 = std::min(y0 + 1, t.h - 1); float fx = x - x0, fy = y - y0; const u32 *p = &t.px[(size_t)y0 * t.w], *q = &t.px[(size_t)y1 * t.w]; const u32 c[4] = {p[x0], p[x1], q[x0], q[x1]}; float w[4] = {(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy}; Seen s{0, 0, 0, 1};
  if (clear) { s.a = 0; for (int i = 0; i < 4; i++) { w[i] *= (c[i] >> 24) * (1 / 255.f); s.a += w[i]; } if (s.a <= .001f) return {0, 0, 0, 0}; float k = 1 / s.a; for (float& one : w) one *= k; }
  for (int i = 0; i < 4; i++) { s.r += w[i] * T.in[c[i] >> 16 & 255]; s.g += w[i] * T.in[c[i] >> 8 & 255]; s.b += w[i] * T.in[c[i] & 255]; } const float k = 1 / 65535.f; s.r *= k; s.g *= k; s.b *= k; return s;
}
static inline u32 screen(float v) { int i = (int)(v * 4096 + .5f); return tables().out[i < 0 ? 0 : i > 4096 ? 4096 : i]; }

static void triangle(const Target& t, const Ink& ink, Point a, Point b, Point c) {
  float area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y); if (!(std::fabs(area) > 1e-6f)) return; int y0 = std::max(0, (int)std::ceil(std::min({a.y, b.y, c.y}) - .5f)), y1 = std::min(t.h - 1, (int)std::ceil(std::max({a.y, b.y, c.y}) - .5f) - 1); if (y0 > y1) return;
  const Texture::Level* level = nullptr; // the one with about a dot for a pixel
  if (ink.map) { auto at = [](const Point& p) { return std::pair<float, float>{p.u / p.w, p.v / p.w}; }; auto A = at(a), B = at(b), C = at(c); const auto& l0 = ink.map->levels[0]; float dots = std::fabs((B.first - A.first) * (C.second - A.second) - (C.first - A.first) * (B.second - A.second)) * l0.w * l0.h / std::fabs(area); int n = dots > 1 ? (int)(std::log2(dots) * .5f) : 0; level = &ink.map->levels[std::min((size_t)n, ink.map->levels.size() - 1)]; }
  float k = 1 / area; auto slope = [&](float fa, float fb, float fc, float& dx, float& dy) { dx = ((fb - fa) * (c.y - a.y) - (fc - fa) * (b.y - a.y)) * k; dy = ((fc - fa) * (b.x - a.x) - (fb - fa) * (c.x - a.x)) * k; }; float wx, wy, ux, uy, vx, vy, lx, ly; slope(a.w, b.w, c.w, wx, wy); slope(a.u, b.u, c.u, ux, uy); slope(a.v, b.v, c.v, vx, vy); slope(a.l, b.l, c.l, lx, ly); const Point* e[4] = {&a, &b, &c, &a};
  for (int y = y0; y <= y1; y++) {
    float cy = y + .5f, left = 1e9f, right = -1e9f; for (int i = 0; i < 3; i++) { const Point &p = *e[i], &q = *e[i + 1]; if ((p.y <= cy) == (q.y <= cy)) continue; float x = p.x + (cy - p.y) * (q.x - p.x) / (q.y - p.y); left = std::min(left, x); right = std::max(right, x); } if (left > right) continue; int x0 = std::max(0, (int)std::ceil(left - .5f)), x1 = std::min(t.w - 1, (int)std::ceil(right - .5f) - 1); if (x0 > x1) continue;
    float dx = x0 + .5f - a.x, dy = cy - a.y, w = a.w + dx * wx + dy * wy, u = a.u + dx * ux + dy * uy, v = a.v + dx * vx + dy * vy, l = a.l + dx * lx + dy * ly; u32* px = t.px + (size_t)y * t.w + x0; float* z = t.depth ? t.depth + (size_t)y * t.w + x0 : nullptr;
    for (int x = x0; x <= x1; x++, px++, w += wx, u += ux, v += vx, l += lx) {
      float* d = z ? z + (x - x0) : nullptr; if (d && w < *d) continue; float far = 1 / w, shine = l * far; Seen s{1, 1, 1, 1}; if (level) { s = sample(*level, ink.map->clear, u * far, 1 - v * far); if (s.a <= ink.least) continue; }
      u32 r = screen(s.r * ink.color[0] * shine), g = screen(s.g * ink.color[1] * shine), bl = screen(s.b * ink.color[2] * shine); if (ink.blend && s.a < .998f) { u32 al = (u32)(s.a * 255 + .5f), not_ = 255 - al, o = *px; *px = (al + mul255(o >> 24, not_)) << 24 | (mul255(r, al) + mul255(o >> 16 & 255, not_)) << 16 | (mul255(g, al) + mul255(o >> 8 & 255, not_)) << 8 | (mul255(bl, al) + mul255(o & 255, not_)); } else *px = 0xFF000000u | r << 16 | g << 8 | bl;
      if (d && ink.keeps) *d = w;
    }
  }
}

// From above white, from below gray, a lamp in front on the left and a weak one on the right.
static float lit(Vec n) { static const Vec front = unit({-2, 7, -7}), side = unit({7, 3, -2}); float up = .5f * n.y + .5f; return .5f * (.604f + .396f * up) + .8f * std::max(0.f, dot(n, front)) + .15f * std::max(0.f, dot(n, side)); }

void paint(const vector<const Solid*>& all, const Mat& turned, const Eye& eye, Bitmap& out, bool fine) {
  int k = fine ? 2 : 1, W = out.w * k, H = out.h * k; vector<u32> big; out.solid = false; out.px.assign((size_t)out.w * out.h, 0); if (fine) big.assign((size_t)W * H, 0); vector<float> depth((size_t)W * H, 0.f); Target t{W, H, fine ? big.data() : out.px.data(), depth.data()}; constexpr float NEAR_ = .1f; float sx = W / (eye.x1 - eye.x0), sy = H / (eye.y1 - eye.y0);
  vector<std::pair<const Solid*, float>> order; for (auto s : all) order.push_back({s, (eye.view * (turned * s->place)).p.z}); std::stable_sort(order.begin(), order.end(), [](const auto& a, const auto& b) { if (a.first->blend != b.first->blend) return b.first->blend; if (!a.first->blend) return a.second > b.second; return a.first->order != b.first->order ? a.first->order < b.first->order : a.second < b.second; }); // solid ones from the front, the others from the back
  struct Corner { Vec at; float front, back; }; vector<Corner> cs;
  for (auto& one : order) {
    const Solid& s = *one.first; const Mesh& m = *s.mesh; if (!m.at.size()) continue; Mat world = turned * s.place, view = eye.view * world; cs.resize(m.at.size()); for (size_t i = 0; i < m.at.size(); i++) { Vec n = unit(world.turn(m.normal[i])); cs[i] = {view.of(m.at[i]), lit(n), lit(n * -1)}; }
    Ink ink{s.map.get(), {s.color[0], s.color[1], s.color[2]}, s.blend, s.keepsDepth, s.least}; size_t count = m.index.empty() ? m.at.size() : m.index.size();
    for (size_t i = 0; i + 2 < count; i += 3) {
      u32 id[3]; for (int j = 0; j < 3; j++) id[j] = m.index.empty() ? (u32)(i + j) : m.index[i + j]; struct Cut { Vec p; float u, v, f, b; } c[4]; int n = 0; Cut in[3]; for (int j = 0; j < 3; j++) { const Corner& q = cs[id[j]]; in[j] = {q.at, m.uv[id[j] * 2], m.uv[id[j] * 2 + 1], q.front, q.back}; }
      for (int j = 0; j < 3; j++) { const Cut &p = in[j], &q = in[(j + 1) % 3]; bool a = p.p.z < -NEAR_, b = q.p.z < -NEAR_; if (a) c[n++] = p; if (a != b) { float f = (-NEAR_ - p.p.z) / (q.p.z - p.p.z); c[n++] = {p.p + (q.p - p.p) * f, p.u + (q.u - p.u) * f, p.v + (q.v - p.v) * f, p.f + (q.f - p.f) * f, p.b + (q.b - p.b) * f}; } } if (n < 3) continue;
      Point o[4]; for (int j = 0; j < n; j++) { float w = -1 / c[j].p.z; o[j] = {(c[j].p.x * w - eye.x0) * sx, (eye.y1 - c[j].p.y * w) * sy, w, c[j].u * w, c[j].v * w, 0}; } bool front = (o[1].x - o[0].x) * (o[2].y - o[0].y) - (o[2].x - o[0].x) * (o[1].y - o[0].y) < 0; for (int j = 0; j < n; j++) o[j].l = (front ? c[j].f : c[j].b) * o[j].w; // against the clock is the front
      for (int j = 2; j < n; j++) triangle(t, ink, o[0], o[j - 1], o[j]);
    }
  }
  if (fine) for (int y = 0; y < out.h; y++) { const u32 *a = &big[(size_t)y * 2 * W], *b = a + W; u32* to = &out.px[(size_t)y * out.w]; for (int x = 0; x < out.w; x++, a += 2, b += 2) { u32 lo = 0x00020002, hi = 0x00020002; for (u32 p : {a[0], a[1], b[0], b[1]}) { lo += p & 0xFF00FF; hi += p >> 8 & 0xFF00FF; } to[x] = (lo >> 2 & 0xFF00FF) | (hi >> 2 & 0xFF00FF) << 8; } }
}

TextureRef layers(const vector<Flat>& all, int w, int h) {
  Bitmap b; b.w = w; b.h = h; b.px.assign((size_t)w * h, 0xFF808080); Target t{w, h, b.px.data(), nullptr};
  for (auto& f : all) { if (!f.mesh) continue; const Mesh& m = *f.mesh; Ink ink{f.map.get(), {f.color[0], f.color[1], f.color[2]}, true, false, 0}; size_t count = m.index.empty() ? m.at.size() : m.index.size(); auto at = [&](size_t i) { u32 id = m.index.empty() ? (u32)i : m.index[i]; return Point{m.at[id].x, h - m.at[id].y, 1, m.uv[id * 2], m.uv[id * 2 + 1], 1}; }; for (size_t i = 0; i + 2 < count; i += 3) triangle(t, ink, at(i), at(i + 1), at(i + 2)); }
  return texture(b);
}
}
