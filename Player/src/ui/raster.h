// Drawing into memory: everything the window shows is painted here, without a
// graphics card. Pixels are 0xAARRGGBB with the color already multiplied by
// the alpha; colors in styles (Color) are not multiplied.
#pragma once
#include "base/base.h"

using Color = u32; // 0xAARRGGBB, not multiplied
inline u32 alphaOf(Color c) { return c >> 24; }
inline Color rgb(int r, int g, int b) { return 0xFF000000u | r << 16 | g << 8 | b; }
inline Color withAlpha(Color c, float a) { return (c & 0xFFFFFF) | (u32)(alphaOf(c) * std::min(1.f, std::max(0.f, a)) + .5f) << 24; }
inline u32 mul255(u32 a, u32 b) { u32 t = a * b + 128; return (t + (t >> 8)) >> 8; }
inline u32 premultiplied(Color c) { u32 a = c >> 24; return a == 255 ? c : a << 24 | mul255(c >> 16 & 255, a) << 16 | mul255(c >> 8 & 255, a) << 8 | mul255(c & 255, a); }
Color mixColors(Color a, Color b, float t);

struct IRect {
  int x0 = 0, y0 = 0, x1 = 0, y1 = 0;
  bool empty() const { return x1 <= x0 || y1 <= y0; }
  int w() const { return x1 - x0; }
  int h() const { return y1 - y0; }
  IRect cut(const IRect& o) const { return {std::max(x0, o.x0), std::max(y0, o.y0), std::min(x1, o.x1), std::min(y1, o.y1)}; }
  IRect with(const IRect& o) const { if (empty()) return o; if (o.empty()) return *this; return {std::min(x0, o.x0), std::min(y0, o.y0), std::max(x1, o.x1), std::max(y1, o.y1)}; }
  bool hits(const IRect& o) const { return !cut(o).empty(); }
  bool holds(const IRect& o) const { return o.x0 >= x0 && o.y0 >= y0 && o.x1 <= x1 && o.y1 <= y1; }
};
struct Rect {
  float x = 0, y = 0, w = 0, h = 0;
  bool has(float px, float py) const { return px >= x && py >= y && px < x + w && py < y + h; }
};
struct Point { float x, y; };

struct Surface {
  int w = 0, h = 0, stride = 0; // stride in pixels
  u32* px = nullptr;
  u32* row(int y) const { return px + (size_t)y * stride; }
};

// A picture in memory, ready to draw.
struct Bitmap {
  int w = 0, h = 0;
  bool solid = false; // no see-through pixel
  vector<u32> px;
  Surface surface() { return {w, h, w, px.data()}; }
};
using BitmapRef = std::shared_ptr<Bitmap>;

// How much of each pixel a shape covers.
struct Mask { int x = 0, y = 0, w = 0, h = 0; vector<u8> a; };

struct Affine { // x' = a x + c y + e, y' = b x + d y + f
  float a = 1, b = 0, c = 0, d = 1, e = 0, f = 0;
  Point of(float x, float y) const { return {a * x + c * y + e, b * x + d * y + f}; }
  Affine then(const Affine& o) const { return {o.a * a + o.c * b, o.b * a + o.d * b, o.a * c + o.c * d, o.b * c + o.d * d, o.a * e + o.c * f + o.e, o.b * e + o.d * f + o.f}; }
  float scale() const { return std::sqrt(std::fabs(a * d - b * c)); }
};

// Lines and curves flattened to points.
struct Path {
  vector<vector<Point>> lines; // each one open or closed
  vector<char> closed;
  void move(float x, float y) { lines.push_back({{x, y}}); closed.push_back(0); }
  void line(float x, float y) { if (lines.empty()) move(0, 0); lines.back().push_back({x, y}); }
  void cubic(float x1, float y1, float x2, float y2, float x3, float y3);
  void quad(float x1, float y1, float x2, float y2);
  void arc(float rx, float ry, float turn, bool large, bool sweep, float x, float y);
  void close();
  void ellipse(float cx, float cy, float rx, float ry);
  void rect(float x, float y, float w, float h, float r = 0);
  Point at() const { return lines.empty() || lines.back().empty() ? Point{0, 0} : lines.back().back(); }
  Path turned(const Affine& m) const;
  float detail = 1; // pixels per unit, how finely curves are cut
};
bool readPath(string_view d, Path& out); // an SVG path's d
Mask fillMask(const Path& p, bool evenOdd = false);
Mask strokeMask(const Path& p, float width, bool roundEnds = true);

struct Corners { float r[4] = {0, 0, 0, 0}; bool any() const { return r[0] > 0 || r[1] > 0 || r[2] > 0 || r[3] > 0; } }; // tl tr br bl
struct Stop { float at; Color color; };

class Canvas {
 public:
  Surface s;
  explicit Canvas(Surface target) : s(target), clip_{0, 0, target.w, target.h}, whole_(clip_) {}

  const IRect& clip() const { return clip_; }
  void limit(const IRect& r) { whole_ = r; } // what there is to paint at all
  const IRect& whole() const { return whole_; }
  struct Saved { IRect clip; size_t rounds; };
  Saved save() const { return {clip_, rounds_.size()}; }
  void restore(const Saved& b) { clip_ = b.clip; rounds_.resize(b.rounds); }
  struct Round { Rect r; Corners c; };
  struct State { IRect clip; vector<Round> rounds; };
  State state() const { return {clip_, rounds_}; }
  void setState(const State& st) { clip_ = st.clip; rounds_ = st.rounds; }
  void clipTo(const IRect& r) { clip_ = clip_.cut(r); }
  void clipRound(Rect r, Corners c);

  void clear(const IRect& r, u32 premul);
  void fill(const IRect& r, Color c);
  void fillSoft(Rect r, Color c); // edges between pixels are soft
  void fillRound(Rect r, Corners c, Color color);
  // The frame between a rectangle and a smaller one inside it.
  void frame(Rect outer, Corners co, Rect inner, Corners ci, Color color);
  void fillPath(const Path& p, Color c, bool evenOdd = false) { mask(fillMask(p, evenOdd), 0, 0, c); }
  void mask(const Mask& m, int dx, int dy, Color c);
  void maskLcd(int x, int y, int w, int h, const u8* rgb, Color c);
  void maskGray(int x, int y, int w, int h, const u8* a, Color c);
  void shadow(Rect box, float blur, Color c, const IRect& notIn); // around a box, not under it
  void insetShadow(Rect box, Corners cr, float dx, float dy, float blur, float spread, Color c);
  void gradient(const IRect& r, Rect of, float angle, const vector<Stop>& stops);
  void image(const Bitmap& b, int x, int y, float alpha = 1); // as large as it is
  void surface(const Surface& b, int x, int y, float alpha = 1);
  bool solidBelow = true; // text may use the screen's color stripes

 private:
  IRect clip_, whole_;
  vector<Round> rounds_;
  vector<u8> cov_;
  void span(int y, int x0, int x1, u32 premul, const u8* cov); // cov from x0
  void pixels(int y, int x0, int x1, const u32* from, u32 alpha);
  const u8* rounded(int y, int x0, int x1, const u8* cov);
};

// A copy of another size, soft when it gets smaller.
BitmapRef resized(const Bitmap& b, int w, int h);
BitmapRef blurred(const Bitmap& b, float radius, float brightness);
