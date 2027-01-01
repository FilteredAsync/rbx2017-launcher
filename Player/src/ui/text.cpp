#include "ui/text.h"
#include "ui/fontfile.h"
#include "base/pack.h"

namespace text {
namespace {
struct Face {
  int font = -1; std::shared_ptr<FontFile> own; // a theme's
  float em = 1000;
  Metrics m{.9f, .3f, 0};
  Bytes cmap, hmtx, gpos, colr, cpal, kern;
  int kind = 0; size_t sub = 0; // cmap: 4 or 12, where
  int longs = 0;
  vector<size_t> pairs; // GPOS pair tables
  std::unordered_map<u32, float> kerns;
  std::unordered_map<u16, vector<ColorLayer>> colored;
  u16 ascii[128];
  bool bold = false;
};
vector<std::unique_ptr<Face>> faces;
string folder;
struct Key { u16 family, weight; bool operator==(const Key& o) const { return family == o.family && weight == o.weight; } };
struct KeyHash { size_t operator()(const Key& k) const { return k.family * 1009u + k.weight; } };
std::unordered_map<Key, vector<int>, KeyHash> lists; // the faces of a family list, first choice first
std::unordered_map<string, int> opened;
std::unordered_map<u64, int> strange; // (weight, letter) -> face
struct Theirs { string family, sum; int lightest, boldest; std::shared_ptr<FontFile> file; };
vector<Theirs> theirs;

u16 b16(const Bytes& b, size_t at) { return at + 2 <= b.size() ? u16(b[at] << 8 | b[at + 1]) : 0; }
u32 b32(const Bytes& b, size_t at) { return (u32)b16(b, at) << 16 | b16(b, at + 2); }
int16_t s16(const Bytes& b, size_t at) { return (int16_t)b16(b, at); }

u16 lookUp(const Face& f, u32 c) {
  const Bytes& b = f.cmap; size_t o = f.sub;
  if (f.kind == 12) {
    u32 n = b32(b, o + 12), lo = 0, hi = n;
    while (lo < hi) { u32 m = (lo + hi) / 2; size_t g = o + 16 + (size_t)m * 12; if (c > b32(b, g + 4)) lo = m + 1; else if (c < b32(b, g)) hi = m; else return u16(b32(b, g + 8) + c - b32(b, g)); }
    return 0;
  }
  if (f.kind == 4 && c < 0x10000) {
    int n = b16(b, o + 6) / 2, lo = 0, hi = n;
    size_t ends = o + 14, starts = ends + n * 2 + 2, deltas = starts + n * 2, ranges = deltas + n * 2;
    while (lo < hi) { int m = (lo + hi) / 2; if (c > b16(b, ends + m * 2)) lo = m + 1; else hi = m; }
    if (lo >= n || c < b16(b, starts + lo * 2)) return 0;
    u16 r = b16(b, ranges + lo * 2), d = b16(b, deltas + lo * 2);
    if (!r) return u16(c + d);
    u16 g = b16(b, ranges + lo * 2 + r + (c - b16(b, starts + lo * 2)) * 2);
    return g ? u16(g + d) : 0;
  }
  return 0;
}

void readPairs(Face& f) {
  const Bytes& b = f.gpos;
  if (b.size() < 10) return;
  size_t features = b16(b, 6), lookups = b16(b, 8);
  vector<int> wanted; int nf = b16(b, features);
  for (int i = 0; i < nf; i++) {
    size_t r = features + 2 + i * 6;
    if (r + 6 > b.size() || memcmp(&b[r], "kern", 4)) continue;
    size_t t = features + b16(b, r + 4); int n = b16(b, t + 2);
    for (int k = 0; k < n; k++) { int l = b16(b, t + 4 + k * 2); if (std::find(wanted.begin(), wanted.end(), l) == wanted.end()) wanted.push_back(l); }
  }
  for (int l : wanted) {
    if (l >= b16(b, lookups)) continue;
    size_t t = lookups + b16(b, lookups + 2 + l * 2); int kind = b16(b, t), n = b16(b, t + 4);
    for (int i = 0; i < n; i++) { size_t s = t + b16(b, t + 6 + i * 2); int k = kind; if (k == 9) { k = b16(b, s + 2); s += b32(b, s + 4); } if (k == 2 && s < b.size()) f.pairs.push_back(s); }
  }
}
int coverage(const Bytes& b, size_t t, u16 g) {
  int lo = 0, hi = b16(b, t + 2);
  if (b16(b, t) == 1) { while (lo < hi) { int m = (lo + hi) / 2; u16 v = b16(b, t + 4 + m * 2); if (g == v) return m; if (g > v) lo = m + 1; else hi = m; } return -1; }
  while (lo < hi) { int m = (lo + hi) / 2; size_t r = t + 4 + m * 6; if (g > b16(b, r + 2)) lo = m + 1; else if (g < b16(b, r)) hi = m; else return b16(b, r + 4) + g - b16(b, r); }
  return -1;
}
int classOf(const Bytes& b, size_t t, u16 g) {
  if (b16(b, t) == 1) { int first = b16(b, t + 2), n = b16(b, t + 4); return g >= first && g < first + n ? b16(b, t + 6 + (g - first) * 2) : 0; }
  int lo = 0, hi = b16(b, t + 2);
  while (lo < hi) { int m = (lo + hi) / 2; size_t r = t + 4 + m * 6; if (g > b16(b, r + 2)) lo = m + 1; else if (g < b16(b, r)) hi = m; else return b16(b, r + 4); }
  return 0;
}
int bitsIn(int v) { int n = 0; for (; v; v &= v - 1) n++; return n; }

int addFace(int font, int weight, std::shared_ptr<FontFile> own = nullptr) {
  auto f = std::make_unique<Face>();
  f->font = font; f->own = own; auto table = [&](const char* tag) { return own ? own->table(tag) : fonts::table(font, tag); };
  Bytes head = table("head"), hhea = table("hhea"), os2 = table("OS/2");
  f->em = std::max<float>(16, b16(head, 18));
  f->cmap = table("cmap"); f->hmtx = table("hmtx"); f->gpos = table("GPOS"); f->kern = table("kern");
  f->colr = table("COLR"); f->cpal = table("CPAL");
  f->longs = std::max<int>(1, b16(hhea, 34));
  float up = s16(hhea, 4), down = -s16(hhea, 6), gap = s16(hhea, 8);
  if (b16(os2, 62) & 0x80) { up = s16(os2, 68); down = -s16(os2, 70); gap = s16(os2, 72); }
  else if (up + down == 0) { up = b16(os2, 74); down = b16(os2, 76); gap = 0; }
  f->m = {up / f->em, down / f->em, gap / f->em};
  int n = b16(f->cmap, 2), best = 0;
  for (int i = 0; i < n; i++) {
    size_t r = 4 + i * 8, o = b32(f->cmap, r + 4); int p = b16(f->cmap, r), e = b16(f->cmap, r + 2), k = b16(f->cmap, o);
    int rank = k == 12 ? 3 : k == 4 && ((p == 3 && e == 1) || p == 0) ? 2 : k == 4 ? 1 : 0;
    if (rank > best) { best = rank; f->kind = k; f->sub = o; }
  }
  readPairs(*f); if (!f->pairs.empty()) f->kern.clear();
  f->bold = weight >= 600 && (own ? true : fonts::synthetic(font, weight));
  for (int c = 0; c < 128; c++) f->ascii[c] = c < 32 ? 0 : lookUp(*f, c);
  faces.push_back(std::move(f));
  return (int)faces.size() - 1;
}
int opening(const string& key, int font, int weight) { auto at = opened.find(key); if (at != opened.end()) return at->second; int f = font < 0 || faces.size() > 250 ? -1 : addFace(font, weight); opened[key] = f; return f; }

// A theme's font for this name and weight, the nearest one as CSS says; -1: none.
int brought(const string& name, int weight) {
  const Theirs* best = nullptr; int cost = 0;
  for (auto& t : theirs) if (sameNoCase(t.family, name)) {
    int c = 0; if (weight < t.lightest || weight > t.boldest) {
      int w = weight < t.lightest ? t.lightest : t.boldest;
      if (weight >= 400 && weight <= 500) c = w > weight && w <= 500 ? w - weight : w < weight ? 1000 + weight - w : 2000 + w - weight;
      else if (weight < 400) c = w < weight ? weight - w : 1000 + w - weight; else c = w > weight ? w - weight : 1000 + weight - w;
    }
    if (!best || c < cost) { best = &t; cost = c; }
  }
  if (!best) return -1; bool thick = weight >= 600 && best->boldest < 600; string key = "theme|" + best->sum + (thick ? "|bold" : ""); auto at = opened.find(key);
  return at != opened.end() ? at->second : opened[key] = faces.size() > 250 ? -1 : addFace(-1, thick ? 700 : 400, best->file);
}

const vector<int>& listOf(u16 family, u16 weight) {
  auto at = lists.find({family, weight});
  if (at != lists.end()) return at->second;
  vector<int> all;
  for (const string& name : familyNames(family)) {
    int f = theirs.empty() ? -1 : brought(name, weight);
    if (f >= 0) {
    } else if (sameNoCase(name, "Source Sans Pro")) {
      if (folder.empty()) continue;
      const char* file = weight < 350 ? "Light" : weight < 500 ? "Regular" : weight < 650 ? "Semibold" : "Bold";
      string path = files::joinPath(folder, string("SourceSansPro-") + file + ".ttf");
      if (!opened.count(path) && files::exists(path)) opening(path, fonts::open(path), weight);
      auto o = opened.find(path); f = o == opened.end() ? -1 : o->second;
    } else {
      string real = fonts::genericName(name);
      string key = lower(real) + "|" + str((int)weight);
      f = opened.count(key) ? opened[key] : opening(key, fonts::installed(real, weight), weight);
    }
    if (f >= 0 && std::find(all.begin(), all.end(), f) == all.end()) all.push_back(f);
  }
  if (all.empty()) { string real = fonts::genericName("sans-serif"), key = lower(real) + "|" + str((int)weight); int f = opened.count(key) ? opened[key] : opening(key, fonts::installed(real, weight), weight); if (f >= 0) all.push_back(f); }
  return lists[{family, weight}] = all;
}
struct ImageKey { u64 a; bool operator==(const ImageKey& o) const { return a == o.a; } };
std::unordered_map<u64, Image> images; size_t imageBytes = 0;
}

void gameFonts(const string& f) { if (f == folder) return; folder = f; lists.clear(); }
void themeFonts(const vector<Brought>& all) {
  if (all.empty() && theirs.empty()) return; theirs.clear(); lists.clear(); static std::map<string, std::shared_ptr<FontFile>> read; // kept: a face stays once it was made
  for (auto& b : all) { Sha256 h; h.add(b.file.data(), b.file.size()); string sum = h.hex(); auto& f = read[sum]; if (!f) { f = std::make_shared<FontFile>(); if (!f->read(b.file)) { read.erase(sum); continue; } } theirs.push_back({b.family, sum, b.lightest, b.boldest, f}); }
}

u16 glyphOf(int f, u32 c) { return f < 0 ? 0 : c < 128 ? faces[f]->ascii[c] : lookUp(*faces[f], c); }

int face(u16 family, u16 weight, u32 c) {
  const auto& all = listOf(family, weight);
  if (all.empty()) return -1;
  if (c <= 32) return all[0];
  for (int f : all) if (glyphOf(f, c)) return f;
  u64 key = (u64)weight << 32 | c;
  auto at = strange.find(key);
  if (at != strange.end()) return at->second < 0 ? all[0] : at->second;
  int found = -1;
  for (const string& name : fonts::others()) {
    string k = lower(name) + "|" + str((int)weight);
    int f = opened.count(k) ? opened[k] : opening(k, fonts::installed(name, weight), weight);
    if (f >= 0 && glyphOf(f, c)) { found = f; break; }
  }
  strange[key] = found;
  return found < 0 ? all[0] : found;
}

float advance(int f, u16 g) { if (f < 0) return .5f; const Face& x = *faces[f]; int i = std::min<int>(g, x.longs - 1); return b16(x.hmtx, i * 4) / x.em; }

float kern(int fi, u16 l, u16 r) {
  if (fi < 0) return 0;
  Face& f = *faces[fi];
  if (f.pairs.empty() && f.kern.empty()) return 0;
  u32 key = (u32)l << 16 | r;
  auto at = f.kerns.find(key);
  if (at != f.kerns.end()) return at->second;
  float out = 0; const Bytes& b = f.gpos;
  if (!f.kern.empty()) { // the older table
    const Bytes& k = f.kern; size_t t = 4; for (int i = 0, n = b16(k, 0) ? 0 : b16(k, 2); i < n && t + 14 <= k.size(); i++) {
      int how = b16(k, t + 4), lo = 0, hi = b16(k, t + 6); if ((how & 7) == 1 && !(how >> 8)) while (lo < hi) { int m = (lo + hi) / 2; u32 v = b32(k, t + 14 + (size_t)m * 6); if (key > v) lo = m + 1; else if (key < v) hi = m; else { out += s16(k, t + 18 + (size_t)m * 6) / f.em; break; } }
      t += std::max<int>(14, b16(k, t + 2));
    }
  }
  for (size_t t : f.pairs) {
    int c = coverage(b, t + b16(b, t + 2), l);
    if (c < 0) continue;
    int v1 = b16(b, t + 4), v2 = b16(b, t + 6), n1 = bitsIn(v1), n2 = bitsIn(v2);
    if (!(v1 & 4)) continue; // moves nothing forward
    int before = bitsIn(v1 & 3) * 2;
    if (b16(b, t) == 1) {
      if (c >= b16(b, t + 8)) continue;
      size_t set = t + b16(b, t + 10 + c * 2); int n = b16(b, set), size = 2 + (n1 + n2) * 2, lo = 0, hi = n; bool hit = false;
      while (lo < hi) { int m = (lo + hi) / 2; size_t p = set + 2 + (size_t)m * size; u16 g = b16(b, p); if (r > g) lo = m + 1; else if (r < g) hi = m; else { out = s16(b, p + 2 + before) / f.em; hit = true; break; } }
      if (hit) break;
    } else if (b16(b, t) == 2) {
      int k1 = classOf(b, t + b16(b, t + 8), l), k2 = classOf(b, t + b16(b, t + 10), r), c1 = b16(b, t + 12), c2 = b16(b, t + 14);
      if (k1 >= c1 || k2 >= c2) continue;
      out = s16(b, t + 16 + ((size_t)k1 * c2 + k2) * (n1 + n2) * 2 + before) / f.em;
      break;
    }
  }
  if (f.kerns.size() > 20000) f.kerns.clear();
  return f.kerns[key] = out;
}

const Metrics& metrics(u16 family, u16 weight) { static Metrics none{.9f, .3f, 0}; const auto& all = listOf(family, weight); return all.empty() ? none : faces[all[0]]->m; }
float lineHeight(const Style& s) {
  if (s.lineHeight >= 0) return floorf((s.lineFactor ? s.lineHeight * s.size : s.lineHeight) * 64 + .01f) / 64;
  const Metrics& m = metrics(s.family, s.weight);
  return roundf(m.up * s.size) + roundf(m.down * s.size) + m.gap * s.size;
}

const Image& image(int f, u16 g, float size, int quarter, bool lcd) {
  u32 sized = (u32)(size * 16 + .5f);
  u64 key = (u64)f << 48 | (u64)g << 32 | (u64)(sized & 0xFFFFF) << 8 | quarter << 1 | (lcd ? 1 : 0);
  auto at = images.find(key);
  if (at != images.end()) return at->second;
  if (imageBytes > 6u << 20) forgetImages();
  Image im;
  const Face& x = *faces[f];
  if (x.own) x.own->raster(g, size, quarter * .25f, lcd, im); else fonts::raster(x.font, g, size, quarter * .25f, lcd, im);
  if (x.bold && im.w) { // no bold of its own: a little wider
    int per = lcd ? 3 : 1, more = std::max(1, (int)(size / 24 + .5f)) * (lcd ? 2 : 1), px = lcd ? (more + 2) / 3 : more;
    Image w; w.x = im.x; w.y = im.y; w.w = im.w + px; w.h = im.h; w.a.assign((size_t)w.w * w.h * per, 0);
    for (int y = 0; y < w.h; y++) for (int i = 0; i < im.w * per; i++) for (int k = 0; k <= more; k++) { u8& to = w.a[(size_t)y * w.w * per + i + k]; to = std::max(to, im.a[(size_t)y * im.w * per + i]); }
    im = std::move(w);
  }
  imageBytes += im.a.size() + 64;
  return images[key] = std::move(im);
}
void forgetImages() { images.clear(); imageBytes = 0; }

const vector<ColorLayer>& layers(int fi, u16 g) {
  static const vector<ColorLayer> none;
  if (fi < 0) return none;
  Face& f = *faces[fi];
  if (f.colr.size() < 14 || f.cpal.size() < 12) return none;
  auto at = f.colored.find(g);
  if (at != f.colored.end()) return at->second;
  vector<ColorLayer> out; const Bytes& b = f.colr;
  int lo = 0, hi = b16(b, 2); size_t base = b32(b, 4), lay = b32(b, 8);
  while (lo < hi) {
    int m = (lo + hi) / 2; size_t r = base + m * 6; u16 v = b16(b, r);
    if (g > v) lo = m + 1; else if (g < v) hi = m;
    else {
      int first = b16(b, r + 2), n = b16(b, r + 4); size_t colors = b32(f.cpal, 8) + b16(f.cpal, 12) * 4;
      for (int i = 0; i < n && i < 64; i++) { size_t q = lay + (size_t)(first + i) * 4; u16 k = b16(b, q + 2); ColorLayer c{b16(b, q), 0xFF000000, k == 0xFFFF}; size_t p = colors + k * 4; if (!c.current && p + 4 <= f.cpal.size()) c.color = (u32)f.cpal[p + 3] << 24 | f.cpal[p + 2] << 16 | f.cpal[p + 1] << 8 | f.cpal[p]; out.push_back(c); }
      break;
    }
  }
  return f.colored[g] = out;
}

// --- letters that join, and lines that run from right to left --------------------------------

static const u16 NONE = 0xFFFF; // part of the letter before it: nothing to draw
static bool isMark(u32 c) { return (c >= 0x64B && c <= 0x65F) || c == 0x670 || (c >= 0x6D6 && c <= 0x6DC) || (c >= 0x6DF && c <= 0x6E4) || c == 0x6E7 || c == 0x6E8 || (c >= 0x6EA && c <= 0x6ED) || (c >= 0x591 && c <= 0x5C7 && c != 0x5BE && c != 0x5C0 && c != 0x5C3 && c != 0x5C6); }
static bool isBelow(u32 c) { return c == 0x64D || c == 0x650 || c == 0x655 || c == 0x656 || (c >= 0x591 && c < 0x5C1 && c != 0x5B9 && c != 0x5BA && c != 0x5BF); }
static bool isTone(u32 c) { return c >= 0xE48 && c <= 0xE4C; } // Thai
// How many shapes an Arabic letter has, and the first of them: alone, at the
// end, at the start, in the middle.
struct Joins { u16 first; u8 shapes; };
static Joins joinsOf(u32 c) {
  static const Joins plain[] = {{0xFE80, 1}, {0xFE81, 2}, {0xFE83, 2}, {0xFE85, 2}, {0xFE87, 2}, {0xFE89, 4}, {0xFE8D, 2}, {0xFE8F, 4}, {0xFE93, 2}, {0xFE95, 4}, {0xFE99, 4}, {0xFE9D, 4}, {0xFEA1, 4}, {0xFEA5, 4}, {0xFEA9, 2}, {0xFEAB, 2}, {0xFEAD, 2}, {0xFEAF, 2}, {0xFEB1, 4}, {0xFEB5, 4}, {0xFEB9, 4}, {0xFEBD, 4}, {0xFEC1, 4}, {0xFEC5, 4}, {0xFEC9, 4}, {0xFECD, 4}}; // from 621
  static const Joins more[] = {{0xFED1, 4}, {0xFED5, 4}, {0xFED9, 4}, {0xFEDD, 4}, {0xFEE1, 4}, {0xFEE5, 4}, {0xFEE9, 4}, {0xFEED, 2}, {0xFEEF, 2}, {0xFEF1, 4}}; // from 641
  static const std::unordered_map<u32, Joins> others = {{0x671, {0xFB50, 2}}, {0x679, {0xFB66, 4}}, {0x67A, {0xFB5E, 4}}, {0x67B, {0xFB52, 4}}, {0x67E, {0xFB56, 4}}, {0x67F, {0xFB62, 4}}, {0x680, {0xFB5A, 4}}, {0x683, {0xFB76, 4}}, {0x684, {0xFB72, 4}}, {0x686, {0xFB7A, 4}}, {0x687, {0xFB7E, 4}}, {0x688, {0xFB88, 2}}, {0x68C, {0xFB84, 2}}, {0x68D, {0xFB82, 2}}, {0x68E, {0xFB86, 2}}, {0x691, {0xFB8C, 2}}, {0x698, {0xFB8A, 2}}, {0x6A4, {0xFB6A, 4}}, {0x6A6, {0xFB6E, 4}}, {0x6A9, {0xFB8E, 4}}, {0x6AD, {0xFBD3, 4}}, {0x6AF, {0xFB92, 4}}, {0x6B1, {0xFB9A, 4}}, {0x6B3, {0xFB96, 4}}, {0x6BA, {0xFB9E, 2}}, {0x6BB, {0xFBA0, 4}}, {0x6BE, {0xFBAA, 4}}, {0x6C0, {0xFBA4, 2}}, {0x6C1, {0xFBA6, 4}}, {0x6C5, {0xFBE0, 2}}, {0x6C6, {0xFBD9, 2}}, {0x6C7, {0xFBD7, 2}}, {0x6C8, {0xFBDB, 2}}, {0x6C9, {0xFBE2, 2}}, {0x6CB, {0xFBDE, 2}}, {0x6CC, {0xFBFC, 4}}, {0x6D0, {0xFBE4, 4}}, {0x6D2, {0xFBAE, 2}}, {0x6D3, {0xFBB0, 2}}};
  if (c >= 0x621 && c <= 0x63A) return plain[c - 0x621]; if (c >= 0x641 && c <= 0x64A) return more[c - 0x641]; if (c == 0x640) return {0, 4}; // a stretched line: joins, looks the same
  if (c > 0x66E && c < 0x6D4) { auto i = others.find(c); if (i != others.end()) return i->second; } return {0, 0};
}
static void join(const Style& s, Glyph* g, size_t n) {
  auto next = [&](size_t i) { for (i++; i < n && isMark(g[i].letter); i++) {} return i; };
  bool before = false; // the letter before reaches out to this one
  for (size_t i = 0; i < n; i++) {
    u32 c = g[i].letter; if (isMark(c)) { g[i].adv = 0; continue; } Joins j = joinsOf(c); if (!j.shapes) { before = false; continue; }
    size_t k = next(i); u32 after = k < n ? g[k].letter : 0; bool left = j.shapes == 4 && joinsOf(after).shapes >= 2, right = before && j.shapes >= 2; before = j.shapes == 4; u16 id = 0;
    if (c == 0x644 && k < n && (after == 0x622 || after == 0x623 || after == 0x625 || after == 0x627) && (id = glyphOf(g[i].face, (after == 0x622 ? 0xFEF5 : after == 0x623 ? 0xFEF7 : after == 0x625 ? 0xFEF9 : 0xFEFB) + right))) { g[i].id = id; g[i].adv = advance(g[i].face, id) * s.size + s.spacing; g[k].id = NONE; g[k].adv = 0; before = false; i = k; continue; }
    if (j.first && (id = glyphOf(g[i].face, j.first + (left ? 2 : 0) + right))) { g[i].id = id; g[i].adv = advance(g[i].face, id) * s.size + s.spacing; }
  }
}

enum Way : u8 { LeftRight, RightLeft, Number, Neutral };
static bool runsBack(u32 c) { return c >= 0x590 && (c < 0x900 || (c >= 0xFB1D && c < 0xFE00) || (c >= 0xFE70 && c < 0xFEFF) || (c >= 0x10800 && c < 0x11000) || (c >= 0x1E800 && c < 0x1F000)); }
static bool backwards(const Glyph* g, size_t n) { for (size_t i = 0; i < n; i++) if (g[i].letter >= 0x590 && runsBack(g[i].letter)) return true; return false; }
static Way wayOf(u32 c) {
  if ((c >= '0' && c <= '9') || (c >= 0x660 && c <= 0x669) || (c >= 0x6F0 && c <= 0x6F9)) return Number; if (runsBack(c)) return c == 0x60C || c == 0x61B || c == 0x66A ? Neutral : RightLeft;
  return c < 'A' || (c > 'Z' && c < 'a') || (c > 'z' && c < 0xC0) || (c >= 0x2000 && c < 0x2C00) || (c >= 0x3000 && c < 0x3005) || c >= 0x1F000 ? Neutral : LeftRight;
}
static u32 mirrored(u32 c) { switch (c) { case '(': return ')'; case ')': return '('; case '[': return ']'; case ']': return '['; case '{': return '}'; case '}': return '{'; case '<': return '>'; case '>': return '<'; case 0xAB: return 0xBB; case 0xBB: return 0xAB; } return 0; }
// The letters of a line in the order they stand, each with its depth: odd ones
// run from right to left, numbers among them from left to right again.
static void stand(const Glyph* g, size_t n, vector<u32>& order, vector<u8>& deep) {
  vector<u8> way(n); Way strong = LeftRight;
  for (size_t i = 0; i < n; i++) { Way w = isMark(g[i].letter) && i ? (Way)way[i - 1] : wayOf(g[i].letter); if (w == Number && strong == LeftRight) w = LeftRight; else if (w == LeftRight || w == RightLeft) strong = w; way[i] = w; }
  for (size_t i = 1; i + 1 < n; i++) if (way[i] == Neutral && way[i - 1] == Number && way[i + 1] == Number && (g[i].letter == '.' || g[i].letter == ',' || g[i].letter == ':' || g[i].letter == '/')) way[i] = Number;
  // two brackets go with what is between them
  for (size_t i = 0; i < n; i++) { u32 open = g[i].letter; if (way[i] != Neutral || (open != '(' && open != '[' && open != '{')) continue; size_t e = i + 1; int in = 1; bool same = false, other = false; for (; e < n; e++) { if (g[e].letter == open) in++; else if (g[e].letter == mirrored(open) && !--in) break; if (way[e] == LeftRight) same = true; else if (way[e] != Neutral) other = true; } if (e >= n) continue; Way around = LeftRight; for (size_t b = i; b--;) if (way[b] != Neutral) { around = way[b] == LeftRight ? LeftRight : RightLeft; break; } if (same || other) way[i] = way[e] = !same && around == RightLeft ? RightLeft : LeftRight; }
  deep.assign(n, 0); order.resize(n); for (size_t i = 0; i < n; i++) { order[i] = (u32)i; if (way[i] == RightLeft) deep[i] = 1; else if (way[i] == Number) deep[i] = 2; }
  for (size_t i = 0; i < n;) { if (way[i] != Neutral) { i++; continue; } size_t e = i; while (e < n && way[e] == Neutral) e++; if (i && e < n && way[i - 1] != LeftRight && way[e] != LeftRight) for (size_t k = i; k < e; k++) deep[k] = 1; i = e; }
  for (u8 d = 2; d; d--) for (size_t i = 0; i < n;) { if (deep[order[i]] < d) { i++; continue; } size_t e = i; while (e < n && deep[order[e]] >= d) e++; std::reverse(order.begin() + i, order.begin() + e); i = e; }
}
float placeOf(const Glyph* g, size_t n, size_t i) {
  float x = 0; if (i >= n || !backwards(g, n)) { for (size_t k = 0; k < i && k < n; k++) x += g[k].adv; return x; }
  vector<u32> order; vector<u8> deep; stand(g, n, order, deep); for (u32 k : order) { if (k == i) break; x += g[k].adv; } return deep[i] & 1 ? x + g[i].adv : x;
}
size_t letterAt(const Glyph* g, size_t n, float x) {
  float at = 0; if (!backwards(g, n)) { size_t k = 0; for (; k < n && at + g[k].adv / 2 < x; k++) at += g[k].adv; return k; }
  vector<u32> order; vector<u8> deep; stand(g, n, order, deep); size_t best = 0; for (size_t v = 0; v < n; v++) { u32 k = order[v]; bool back = deep[k] & 1; if (v == 0) best = back ? k + 1 : k; if (at + g[k].adv / 2 >= x) return back ? k + 1 : k; best = back ? k : k + 1; at += g[k].adv; } return best;
}
void covered(const Glyph* g, size_t n, size_t a, size_t b, const std::function<void(float, float)>& part) {
  if (b > n) b = n; if (a >= b) return; if (!backwards(g, n)) { float x0 = 0, x1; size_t k = 0; for (; k < a; k++) x0 += g[k].adv; x1 = x0; for (; k < b; k++) x1 += g[k].adv; part(x0, x1); return; }
  vector<u32> order; vector<u8> deep; stand(g, n, order, deep); float x = 0, from = -1; for (u32 k : order) { bool in = k >= a && k < b; if (in && from < 0) from = x; if (!in && from >= 0) { part(from, x); from = -1; } x += g[k].adv; } if (from >= 0) part(from, x);
}

void shape(const Style& s, string_view w, bool keep, bool& lastSpace, vector<Glyph>& out) {
  size_t at = 0; int lastFace = -1; u16 last = 0;
  size_t started = out.size();
  bool arabic = false; string big; if (s.upper) { big = upperText(w); w = big; }
  while (at < w.size()) {
    u32 from = (u32)at; u32 c = nextLetter(w, at);
    Glyph g{c, from, 0, 0, 0, 0};
    if (c >= 0x590 && c < 0x700) arabic = true;
    if (c == '\r') continue;
    if (c == '\n' && keep) { g.kind = 2; out.push_back(g); lastFace = -1; lastSpace = false; continue; }
    if (c == '\t' && keep) { c = ' '; }
    if (!keep && (c == ' ' || c == '\n' || c == '\t')) { if (lastSpace) continue; c = ' '; }
    bool space = c == ' ';
    lastSpace = space;
    if (c == 0x200B || c == 0xFEFF || (c >= 0xFE00 && c <= 0xFE0F) || c == 0x200D || (c >= 0x1F3FB && c <= 0x1F3FF && out.size() > started)) { g.kind = c == 0x200B ? 4 : 0; g.face = 0; g.id = 0; g.letter = 0; out.push_back(g); continue; }
    int f = face(s.family, s.weight, c == 0xA0 ? ' ' : c);
    if (f < 0) { g.adv = s.size * .5f; out.push_back(g); continue; }
    g.face = (u8)f; g.id = glyphOf(f, c == 0xA0 ? ' ' : c);
    g.adv = advance(f, g.id) * s.size + s.spacing;
    if (c == '\t') g.adv *= 4;
    if (lastFace == f && !out.empty() && s.spacing == 0) out.back().adv += kern(f, last, g.id) * s.size;
    lastFace = f; last = g.id;
    if (space) g.kind = 1;
    else if (c == '-' || c == 0x2013 || c == 0x2014 || c == 0xAD || c == '?' || (c >= 0x2E80 && c < 0xA000) || (c >= 0xAC00 && c < 0xD7B0) || (c >= 0xF900 && c < 0xFB00) || (c >= 0xFF00 && c < 0xFFE0)) g.kind = 4;
    out.push_back(g);
  }
  if (arabic) join(s, out.data() + started, out.size() - started);
}

float width(const Style& s, string_view w) { vector<Glyph> g; bool sp = false; shape(s, w, true, sp, g); float x = 0; for (auto& k : g) x += k.adv; return x; }

// Thin letters stay readable: more contrast for dark ones, and mixed by light
// instead of by number, for a guessed background that is the opposite.
float contrast = .5f, gamma = 1.8f;
static const u8* corrected(Color c, int channel) {
  static u8 table[8][256]; static float made = 0;
  if (made != contrast * 100 + gamma) {
    made = contrast * 100 + gamma;
    for (int l = 0; l < 8; l++) for (int i = 0; i < 256; i++) {
      float src = (l << 5 | l << 2 | l >> 1) / 255.f, dst = 1 - src, linSrc = powf(src, gamma), linDst = powf(dst, gamma), k = contrast * linDst, a = i / 255.f;
      a = a + (1 - a) * k * a;
      if (fabsf(dst - src) >= 1 / 256.f) a = (powf(linSrc * a + linDst * (1 - a), 1 / gamma) - dst) / (src - dst);
      table[l][i] = u8(std::min(1.f, std::max(0.f, a)) * 255 + .5f);
    }
  }
  return table[(c >> (16 - channel * 8) & 255) >> 5];
}

void draw(Canvas& c, const Glyph* g, size_t n, float x, float baseline, float size, float scale, float spacing, Color color, bool lcd) {
  if (!alphaOf(color)) return;
  lcd = lcd && c.solidBelow;
  int y = (int)floorf(baseline + .5f);
  const u8* fix[3] = {corrected(color, 0), corrected(color, 1), corrected(color, 2)};
  Color gray = ((color >> 16 & 255) * 54 + (color >> 8 & 255) * 183 + (color & 255) * 19) >> 8;
  const u8* fixGray = corrected(gray << 16, 0);
  static vector<u8> a;
  const IRect& clip = c.clip(); bool back = backwards(g, n); vector<u32> order; vector<u8> deep; if (back) stand(g, n, order, deep);
  for (size_t i = 0; i < n; i++) {
    Glyph k = g[back ? order[i] : i];
    float at = x; x += k.adv * scale;
    if (k.kind & 3 || !k.letter || k.id == NONE) continue;
    if (back) { // brackets look the other way, and a mark stands over the middle of its letter
      size_t self = order[i]; if (deep[self] & 1) if (u32 m = mirrored(k.letter)) { u16 id = glyphOf(k.face, m); if (id) k.id = id; }
      if (isMark(k.letter)) { size_t b = self; while (b && (isMark(g[b].letter) || g[b].id == NONE)) b--; const Image& im = image(k.face, k.id, size, 0, lcd); at += (b != self ? g[b].adv * scale - im.w : 0) / 2 - im.x; if (!(deep[self] & 1)) at -= g[b].adv * scale; }
    }
    // Marks over one letter stand on top of each other.
    int up = 0; if (size_t self = back ? order[i] : i; !k.id) {} else if (isTone(k.letter) || (back && isMark(k.letter) && !isBelow(k.letter))) {
      const Image& im = image(k.face, k.id, size, 0, lcd); int foot = im.y + im.h; u32 near = self + 1 < n ? g[self + 1].letter : 0;
      if (isTone(k.letter) && near == 0xE33) up = foot - image(g[self + 1].face, g[self + 1].id, size, 0, lcd).y + 1;
      for (size_t b = self; b-- && (isMark(g[b].letter) || (g[b].letter >= 0xE31 && g[b].letter <= 0xE4E && g[b].letter != 0xE32 && g[b].letter != 0xE33 && g[b].letter < 0xE38));) if (!isBelow(g[b].letter)) { const Image& low = image(g[b].face, g[b].id, size, 0, lcd); up = std::max(up, foot - low.y + 1); }
      up = std::max(0, std::min(up, (int)(size * .5f)));
    }
    if (at > clip.x1 + size || at < clip.x0 - size * 3) continue;
    int q = (int)floorf(at * 4 + .5f), px = q >> 2; q &= 3;
    auto one = [&](u16 glyph, Color col) {
      const Image& im = image(k.face, glyph, size, q, lcd);
      if (!im.w) return;
      IRect r{px + im.x, y + im.y - up, px + im.x + im.w, y + im.y + im.h - up};
      if (!r.hits(clip)) return;
      a.resize(im.a.size());
      if (lcd) { for (size_t j = 0; j + 2 < im.a.size(); j += 3) { a[j] = fix[0][im.a[j]]; a[j + 1] = fix[1][im.a[j + 1]]; a[j + 2] = fix[2][im.a[j + 2]]; } c.maskLcd(r.x0, r.y0, im.w, im.h, a.data(), col); }
      else { for (size_t j = 0; j < im.a.size(); j++) a[j] = fixGray[im.a[j]]; c.maskGray(r.x0, r.y0, im.w, im.h, a.data(), col); }
    };
    auto& lay = layers(k.face, k.id);
    if (lay.empty()) one(k.id, color); else for (auto& l : lay) one(l.glyph, l.current ? color : l.color);
  }
}
}
