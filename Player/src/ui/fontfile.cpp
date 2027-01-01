#include "ui/fontfile.h"
#include "base/pack.h"

namespace {
u16 u16at(const Bytes& b, size_t at) { return at + 2 <= b.size() ? u16(b[at] << 8 | b[at + 1]) : 0; }
int16_t s16at(const Bytes& b, size_t at) { return (int16_t)u16at(b, at); }
u32 u32at(const Bytes& b, size_t at) { return (u32)u16at(b, at) << 16 | u16at(b, at + 2); }
const size_t MOST = 16u << 20; // all tables together
}

static bool wanted(const string& tag) { static const char* const all[] = {"head", "hhea", "hmtx", "maxp", "cmap", "OS/2", "GPOS", "kern", "loca", "glyf", "CFF "}; for (auto* w : all) if (tag == w) return true; return false; }

// .ttf, .otf and .woff: a list of tables, each where it says.
bool FontFile::unpack(const Bytes& f, u32& kind) {
  bool woff = kind == 0x774F4646; if (woff) kind = u32at(f, 4); int n = u16at(f, woff ? 12 : 4); if (!n || n > 64) return false; size_t sum = 0;
  for (int i = 0; i < n; i++) {
    size_t r = woff ? 44 + (size_t)i * 20 : 12 + (size_t)i * 16; if (r + (woff ? 20 : 16) > f.size()) return false;
    string tag((const char*)&f[r], 4); size_t at = u32at(f, r + (woff ? 4 : 8)), packed = u32at(f, r + (woff ? 8 : 12)), size = woff ? u32at(f, r + 12) : packed;
    if (at > f.size() || packed > f.size() - at || size > MOST || (sum += size) > MOST) return false; if (!wanted(tag)) continue;
    Bytes t; if (packed < size) { if (!pack::inflate(&f[at], packed, t, pack::Kind::Zlib, size) || t.size() != size) return false; } else t.assign(f.begin() + at, f.begin() + at + size);
    tables_[tag] = std::move(t);
  }
  return true;
}

// --- .woff2: all tables in one Brotli stream, the outlines taken apart ------------------------------------
namespace {
struct Reader {
  const Bytes& b; size_t at, end; bool bad = false;
  Reader(const Bytes& all, size_t from, size_t size) : b(all), at(from), end(from + size) { if (from > all.size() || size > all.size() - from) { at = end = 0; bad = true; } }
  int u8_() { if (at >= end) { bad = true; return 0; } return b[at++]; }
  int u16_() { int h = u8_(); return h << 8 | u8_(); }
  u32 u32_() { u32 h = (u32)u16_(); return h << 16 | (u32)u16_(); }
  int packed16() { int c = u8_(); return c == 253 ? u16_() : c == 255 ? 253 + u8_() : c == 254 ? 506 + u8_() : c; }
  u32 packed32() { u32 v = 0; for (int i = 0; i < 5; i++) { int c = u8_(); if ((!i && c == 0x80) || v >> 25) break; v = v << 7 | (c & 127); if (!(c & 128)) return v; } bad = true; return 0; }
};
void put16(Bytes& b, int v) { b.push_back((u8)(v >> 8)); b.push_back((u8)v); }
void put32(Bytes& b, u32 v) { put16(b, (int)(v >> 16)); put16(b, (int)(v & 0xFFFF)); }

// Back to a plain glyf and loca, without the hints nobody reads here.
bool outlines(const Bytes& t, Bytes& glyf, Bytes& loca) {
  Reader head(t, 0, t.size()); head.u16_(); head.u16_(); int count = head.u16_(); head.u16_(); size_t sizes[7], at = 36; for (auto& s : sizes) s = head.u32_(); if (head.bad) return false; vector<Reader> part; for (auto& s : sizes) { if (at > t.size() || s > t.size() - at) return false; part.emplace_back(t, at, s); at += s; }
  Reader &rings = part[0], &points = part[1], &flags = part[2], &places = part[3], &made = part[4];
  for (int g = 0; g < count; g++) {
    while (glyf.size() & 3) glyf.push_back(0); put32(loca, (u32)glyf.size()); int n = (int16_t)rings.u16_(); if (rings.bad || glyf.size() > MOST) return false; if (!n) continue; put16(glyf, n); for (int i = 0; i < 4; i++) put16(glyf, 0); if (n < -1) return false;
    if (n < 0) { int f; bool hints = false; do { f = made.u16_(); int more = 2 + (f & 1 ? 4 : 2) + (f & 8 ? 2 : f & 0x40 ? 4 : f & 0x80 ? 8 : 0); put16(glyf, f & ~0x100); for (int i = 0; i < more; i++) glyf.push_back((u8)made.u8_()); if (f & 0x100) hints = true; } while ((f & 0x20) && !made.bad); if (hints) places.packed16(); if (made.bad || places.bad) return false; continue; }
    int all = 0; for (int i = 0; i < n; i++) { all += points.packed16(); if (points.bad || all < 1 || all > 20000) return false; put16(glyf, all - 1); } put16(glyf, 0); vector<int> x, y; x.reserve(all); y.reserve(all);
    for (int i = 0; i < all; i++) {
      int f = flags.u8_(); glyf.push_back(f & 0x80 ? 0 : 1); f &= 127; auto sign = [](int bit, int v) { return bit & 1 ? v : -v; }; int dx = 0, dy = 0, a = places.u8_();
      if (f < 10) dy = sign(f, ((f & 14) << 7) + a); else if (f < 20) dx = sign(f, (((f - 10) & 14) << 7) + a); else if (f < 84) { int k = f - 20; dx = sign(f, 1 + (k & 0x30) + (a >> 4)); dy = sign(f >> 1, 1 + ((k & 0x0C) << 2) + (a & 15)); }
      else if (f < 120) { int k = f - 84, b = places.u8_(); dx = sign(f, 1 + (k / 12 << 8) + a); dy = sign(f >> 1, 1 + (k % 12 >> 2 << 8) + b); } else if (f < 124) { int b = places.u8_(), c = places.u8_(); dx = sign(f, (a << 4) + (b >> 4)); dy = sign(f >> 1, ((b & 15) << 8) + c); } else { int b = places.u8_(), c = places.u8_(), d = places.u8_(); dx = sign(f, (a << 8) + b); dy = sign(f >> 1, (c << 8) + d); }
      x.push_back(dx); y.push_back(dy);
    }
    places.packed16(); if (flags.bad || places.bad) return false; for (int v : x) put16(glyf, v); for (int v : y) put16(glyf, v); // the number that was read: how long its hints are
  }
  while (glyf.size() & 3) glyf.push_back(0); put32(loca, (u32)glyf.size()); if (glyf.empty()) glyf.push_back(0); return true;
}
}

bool FontFile::unpack2(const Bytes& f, u32& kind) {
  static const char TAGS[] = "cmapheadhheahmtxmaxpnameOS/2postcvt fpgmglyflocaprepCFF VORGEBDTEBLCgasphdmxkernLTSHPCLTVDMXvheavmtxBASEGDEFGPOSGSUBEBSCJSTFMATHCBDTCBLCCOLRCPALSVG sbixacntavarbdatblocbslncvarfdscfeatfmtxfvargvarhstyjustlcarmortmorxopbdproptrakZapfSilfGlatGlocFeatSill";
  kind = u32at(f, 4); int n = u16at(f, 12); size_t packed = u32at(f, 20); if (!n || n > 64) return false; struct Entry { string tag; size_t size; int way; }; vector<Entry> all; Reader r(f, 48, f.size() < 48 ? 0 : f.size() - 48); size_t sum = 0;
  for (int i = 0; i < n; i++) { Entry e; int flags = r.u8_(); if ((flags & 63) == 63) for (int k = 0; k < 4; k++) e.tag += (char)r.u8_(); else e.tag = string(TAGS + (flags & 63) * 4, 4); e.way = flags >> 6; e.size = r.packed32(); bool outline = e.tag == "glyf" || e.tag == "loca"; if (outline ? e.way == 0 : e.way != 0) e.size = r.packed32(); if (outline) e.way = e.way == 0 ? 1 : e.way == 3 ? 0 : 2; if (r.bad || e.way > 1 || e.size > MOST || (sum += e.size) > MOST) return false; all.push_back(e); }
  if (packed > f.size() - r.at) return false; Bytes t; if (!pack::unbrotli(&f[r.at], packed, t, MOST) || t.size() < sum) return false; size_t at = 0; bool widths = false;
  for (auto& e : all) { if (wanted(e.tag)) { Bytes b(t.begin() + at, t.begin() + at + e.size); if (e.way && e.tag == "glyf") { Bytes glyf, loca; if (!outlines(b, glyf, loca)) return false; tables_["glyf"] = std::move(glyf); tables_["loca"] = std::move(loca); longs_ = true; } else if (e.way && e.tag == "hmtx") { widths = true; tables_["hmtx"] = std::move(b); } else if (!(e.way && e.tag == "loca")) tables_[e.tag] = std::move(b); } at += e.size; }
  if (widths) { // the advances alone: the other half says where a letter starts, which its outline says too
    Bytes &h = tables_["hmtx"], out; int many = u16at(tables_["hhea"], 34), glyphs = u16at(tables_["maxp"], 4); if (!many || h.size() < 1 + (size_t)many * 2) return false; for (int i = 0; i < many; i++) { out.push_back(h[1 + i * 2]); out.push_back(h[2 + i * 2]); put16(out, 0); } for (int i = many; i < glyphs; i++) put16(out, 0); h = std::move(out);
  }
  return true;
}

// --- PostScript outlines -----------------------------------------------------------------------------------
namespace {
using Values = std::map<int, vector<double>>; // a CFF dictionary: 12 xx is 1200 + xx
bool dictionary(const Bytes& b, size_t at, size_t size, Values& out) {
  Reader r(b, at, size); vector<double> v; if (r.bad) return false;
  while (r.at < r.end) {
    int c = r.u8_(); if (c <= 21) { if (c == 12) c = 1200 + r.u8_(); out[c] = v; v.clear(); continue; } if (v.size() > 48) return false;
    if (c == 28) v.push_back((int16_t)r.u16_()); else if (c == 29) v.push_back((int32_t)r.u32_()); else if (c == 30) { string s; for (bool on = true; on && !r.bad && s.size() < 40;) { int d = r.u8_(); for (int k : {d >> 4, d & 15}) { if (k == 15) { on = false; break; } if (k < 10) s += (char)('0' + k); else if (k == 10) s += '.'; else if (k == 11) s += 'e'; else if (k == 12) s += "e-"; else if (k == 14) s += '-'; } } v.push_back(atof(s.c_str())); }
    else if (c >= 32 && c <= 246) v.push_back(c - 139); else if (c >= 247 && c <= 250) v.push_back((c - 247) * 256 + r.u8_() + 108); else if (c >= 251 && c <= 254) v.push_back(-(c - 251) * 256 - r.u8_() - 108); else return false;
  }
  return !r.bad;
}
size_t offset(const Values& v, int key, size_t i = 0) { auto f = v.find(key); if (f == v.end() || f->second.size() <= i) return 0; double d = f->second[i]; return d > 0 && d < 1e9 ? (size_t)d : 0; }
}
template <class T> static bool indexOf(const Bytes& b, size_t& at, vector<T>& out) { // a list of pieces; `at` goes past it
  Reader r(b, at, at > b.size() ? 0 : b.size() - at); int n = r.u16_(); out.clear(); if (r.bad) return false; if (!n) { at += 2; return true; } int wide = r.u8_(); if (wide < 1 || wide > 4) return false; auto one = [&] { size_t v = 0; for (int i = 0; i < wide; i++) v = v << 8 | (size_t)r.u8_(); return v; }; size_t data = at + 3 + (size_t)(n + 1) * wide - 1, from = one(); if (from != 1) return false;
  out.reserve(n); for (int i = 0; i < n; i++) { size_t to = one(); if (r.bad || to < from || to > b.size() || data + to > b.size()) return false; out.push_back(T{data + from, to - from}); from = to; } at = data + from; return true;
}

bool FontFile::readCff() {
  const Bytes& b = cff_; if (b.size() < 4 || b[0] != 1) return false; size_t at = b[2]; vector<Span> skip, tops; if (!indexOf(b, at, skip) || !indexOf(b, at, tops) || tops.size() != 1 || !indexOf(b, at, skip) || !indexOf(b, at, shared_.all)) return false; Values top; if (!dictionary(b, tops[0].at, tops[0].size, top) || (top.count(1206) && offset(top, 1206) != 2)) return false;
  at = offset(top, 17); if (!at || !indexOf(b, at, letters_) || letters_.size() != (size_t)count_) return false;
  auto own = [&](const Values& d) { Subrs s; size_t size = offset(d, 18), from = offset(d, 18, 1); Values p; if (size && from && dictionary(b, from, size, p)) if (size_t local = offset(p, 19)) { size_t where = from + local; if (!indexOf(b, where, s.all)) s.all.clear(); } own_.push_back(std::move(s)); };
  if (!top.count(1230)) { own(top); return true; } // one set for all letters, or (fonts with a great many) a few sets
  at = offset(top, 1236); vector<Span> sets; if (!at || !indexOf(b, at, sets) || sets.empty() || sets.size() > 256) return false; for (auto& s : sets) { Values d; if (!dictionary(b, s.at, s.size, d)) return false; own(d); }
  at = offset(top, 1237); if (!at) return false; Reader r(b, at, at > b.size() ? 0 : b.size() - at); int form = r.u8_(); group_.assign(count_, 0); if (form == 0) { for (auto& g : group_) g = (u8)r.u8_(); } else if (form == 3) { int n = r.u16_(), from = r.u16_(); for (int i = 0; i < n; i++) { int set = r.u8_(), to = r.u16_(); if (to < from || to > count_) return false; for (; from < to; from++) group_[from] = (u8)set; } } else return false;
  for (u8 g : group_) if (g >= own_.size()) return false; return !r.bad;
}

// A letter is a small program: numbers, and words that draw with them.
bool FontFile::letter(u16 g, Path& out, const Affine& how) const {
  if (g >= letters_.size()) return false; const Subrs& own = own_[group_.empty() ? 0 : group_[g]]; struct Place { size_t at, end; }; vector<Place> back; Place now{letters_[g].at, letters_[g].at + letters_[g].size}; float s[48], x = 0, y = 0, keep[32] = {}; int n = 0, stems = 0, steps = 0; bool wide = false, open = false; const Bytes& b = cff_;
  auto move = [&](float dx, float dy) { if (open) out.close(); x += dx; y += dy; Point p = how.of(x, y); out.move(p.x, p.y); open = true; };
  auto line = [&](float dx, float dy) { x += dx; y += dy; Point p = how.of(x, y); out.line(p.x, p.y); };
  auto curve = [&](float a, float c, float d, float e, float f, float h) { float x1 = x + a, y1 = y + c, x2 = x1 + d, y2 = y1 + e; x = x2 + f; y = y2 + h; Point p = how.of(x1, y1), q = how.of(x2, y2), r = how.of(x, y); out.cubic(p.x, p.y, q.x, q.y, r.x, r.y); };
  auto width = [&](bool odd) { if (!wide && odd && n > 0) { memmove(s, s + 1, sizeof(float) * (n - 1)); n--; } wide = true; }; // the first number may be the letter's width
  while (true) {
    if (++steps > 200000) return false; if (now.at >= now.end) { if (back.empty()) { if (open) out.close(); return true; } now = back.back(); back.pop_back(); continue; } int c = b[now.at++]; auto byte = [&] { return now.at < now.end ? (int)b[now.at++] : 0; };
    if (c >= 32 || c == 28) { float v; if (c == 28) { int h = byte(); v = (int16_t)(h << 8 | byte()); } else if (c < 247) v = (float)(c - 139); else if (c < 251) v = (float)((c - 247) * 256 + byte() + 108); else if (c < 255) v = (float)(-(c - 251) * 256 - byte() - 108); else { u32 w = 0; for (int i = 0; i < 4; i++) w = w << 8 | (u32)byte(); v = (int32_t)w / 65536.f; } if (n >= 48) return false; s[n++] = v; continue; }
    int i = 0; switch (c) {
      case 1: case 3: case 18: case 23: width(n & 1); stems += n / 2; n = 0; break;
      case 19: case 20: width(n & 1); stems += n / 2; n = 0; now.at += (stems + 7) / 8; if (now.at > now.end) return false; break;
      case 21: width(n > 2); if (n < 2) return false; move(s[0], s[1]); n = 0; break;
      case 22: width(n > 1); if (n < 1) return false; move(s[0], 0); n = 0; break;
      case 4: width(n > 1); if (n < 1) return false; move(0, s[0]); n = 0; break;
      case 5: for (; i + 2 <= n; i += 2) line(s[i], s[i + 1]); n = 0; break;
      case 6: case 7: for (bool flat = c == 6; i < n; i++, flat = !flat) flat ? line(s[i], 0) : line(0, s[i]); n = 0; break;
      case 8: for (; i + 6 <= n; i += 6) curve(s[i], s[i + 1], s[i + 2], s[i + 3], s[i + 4], s[i + 5]); n = 0; break;
      case 24: for (; i + 8 <= n; i += 6) curve(s[i], s[i + 1], s[i + 2], s[i + 3], s[i + 4], s[i + 5]); if (i + 2 <= n) line(s[i], s[i + 1]); n = 0; break;
      case 25: for (; i + 8 <= n; i += 2) line(s[i], s[i + 1]); if (i + 6 <= n) curve(s[i], s[i + 1], s[i + 2], s[i + 3], s[i + 4], s[i + 5]); n = 0; break;
      case 26: { float d = 0; if (n & 1) d = s[i++]; for (; i + 4 <= n; i += 4, d = 0) curve(d, s[i], s[i + 1], s[i + 2], 0, s[i + 3]); n = 0; break; }
      case 27: { float d = 0; if (n & 1) d = s[i++]; for (; i + 4 <= n; i += 4, d = 0) curve(s[i], d, s[i + 1], s[i + 2], s[i + 3], 0); n = 0; break; }
      case 30: case 31: for (bool flat = c == 31; i + 4 <= n; i += 4, flat = !flat) { float last = n - i == 5 ? s[i + 4] : 0; flat ? curve(s[i], 0, s[i + 1], s[i + 2], last, s[i + 3]) : curve(0, s[i], s[i + 1], s[i + 2], s[i + 3], last); } n = 0; break;
      case 10: case 29: { auto& list = c == 10 ? own.all : shared_.all; if (n < 1 || back.size() >= 10) return false; int k = (int)s[--n] + (list.size() < 1240 ? 107 : list.size() < 33900 ? 1131 : 32768); if (k < 0 || (size_t)k >= list.size()) return false; back.push_back(now); now = {list[k].at, list[k].at + list[k].size}; break; }
      case 11: if (back.empty()) return false; now = back.back(); back.pop_back(); break;
      case 14: if (open) out.close(); return true;
      case 12: {
        int w = byte(); auto flex = [&](float a, float d, float e, float f, float h, float k, float l, float m, float o, float p, float q, float r) { curve(a, d, e, f, h, k); curve(l, m, o, p, q, r); };
        if (w == 35 && n >= 12) { flex(s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7], s[8], s[9], s[10], s[11]); n = 0; } else if (w == 34 && n >= 7) { flex(s[0], 0, s[1], s[2], s[3], 0, s[4], 0, s[5], -s[2], s[6], 0); n = 0; } else if (w == 36 && n >= 9) { flex(s[0], s[1], s[2], s[3], s[4], 0, s[5], 0, s[6], s[7], s[8], -(s[1] + s[3] + s[7])); n = 0; }
        else if (w == 37 && n >= 11) { float dx = s[0] + s[2] + s[4] + s[6] + s[8], dy = s[1] + s[3] + s[5] + s[7] + s[9]; bool flat = fabsf(dx) > fabsf(dy); flex(s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7], s[8], s[9], flat ? s[10] : -dx, flat ? -dy : s[10]); n = 0; }
        else if (w == 9 && n >= 1) s[n - 1] = fabsf(s[n - 1]); else if (w == 10 && n >= 2) { n--; s[n - 1] += s[n]; } else if (w == 11 && n >= 2) { n--; s[n - 1] -= s[n]; } else if (w == 12 && n >= 2 && s[n - 1] != 0) { n--; s[n - 1] /= s[n]; } else if (w == 14 && n >= 1) s[n - 1] = -s[n - 1]; else if (w == 18 && n >= 1) n--; else if (w == 24 && n >= 2) { n--; s[n - 1] *= s[n]; } else if (w == 27 && n >= 1 && n < 48) { s[n] = s[n - 1]; n++; } else if (w == 28 && n >= 2) std::swap(s[n - 1], s[n - 2]);
        else if (w == 20 && n >= 2 && s[n - 1] >= 0 && s[n - 1] < 32) { keep[(int)s[n - 1]] = s[n - 2]; n -= 2; } else if (w == 21 && n >= 1 && s[n - 1] >= 0 && s[n - 1] < 32) s[n - 1] = keep[(int)s[n - 1]]; else return false; break;
      }
      default: return false;
    }
  }
}

bool FontFile::read(const Bytes& f) {
  tables_.clear(); letters_.clear(); shared_.all.clear(); own_.clear(); group_.clear(); longs_ = false; u32 kind = u32at(f, 0); bool two = kind == 0x774F4632; if (two ? !unpack2(f, kind) : !unpack(f, kind)) return false; bool post = kind == 0x4F54544F /* OTTO */; if (!post && kind != 0x00010000 && kind != 0x74727565 /* true */) return false;
  Bytes head = table("head"), maxp = table("maxp"); em_ = u16at(head, 18); longs_ = longs_ || u16at(head, 50) != 0; count_ = u16at(maxp, 4);
  loca_ = std::move(tables_["loca"]); glyf_ = std::move(tables_["glyf"]); cff_ = std::move(tables_["CFF "]); tables_.erase("loca"); tables_.erase("glyf"); tables_.erase("CFF ");
  if (em_ < 64 || em_ > 16384 || !count_ || table("cmap").empty() || table("hmtx").empty() || table("hhea").empty()) return false; if (post) return readCff(); return loca_.size() >= (size_t)(count_ + 1) * (longs_ ? 4 : 2) && !glyf_.empty();
}

bool FontFile::part(u16 g, Path& out, const Affine& how, int deep, int& budget) const {
  if (g >= count_ || deep > 5 || --budget < 0) return false;
  size_t at = longs_ ? u32at(loca_, (size_t)g * 4) : (size_t)u16at(loca_, (size_t)g * 2) * 2, to = longs_ ? u32at(loca_, (size_t)g * 4 + 4) : (size_t)u16at(loca_, (size_t)g * 2 + 2) * 2;
  if (at >= to) return true; // nothing to see: a space
  if (to > glyf_.size() || to - at < 10) return false;
  const Bytes& b = glyf_; int rings = s16at(b, at); size_t p = at + 10;
  if (rings < 0) { // made of other letters
    for (int flags = 0x20; flags & 0x20;) {
      if (p + 4 > to) return false; flags = u16at(b, p); u16 which = u16at(b, p + 2); p += 4; float dx, dy, m[4] = {1, 0, 0, 1};
      if (flags & 1) { dx = s16at(b, p); dy = s16at(b, p + 2); p += 4; } else { if (p + 2 > to) return false; dx = (signed char)b[p]; dy = (signed char)b[p + 1]; p += 2; }
      if (!(flags & 2)) dx = dy = 0; // placed by points: rare, and only in old fonts
      auto part14 = [&] { float v = s16at(b, p) / 16384.f; p += 2; return v; };
      if (flags & 8) m[0] = m[3] = part14(); else if (flags & 0x40) { m[0] = part14(); m[3] = part14(); } else if (flags & 0x80) { m[0] = part14(); m[1] = part14(); m[2] = part14(); m[3] = part14(); }
      Affine own{m[0], m[1], m[2], m[3], dx, dy}; if (p > to || !part(which, out, own.then(how), deep + 1, budget)) return false;
    }
    return true;
  }
  if (!rings) return true; if (p + (size_t)rings * 2 + 2 > to) return false;
  vector<int> ends; for (int i = 0; i < rings; i++) { int e = u16at(b, p + i * 2); if (!ends.empty() && e <= ends.back()) return false; ends.push_back(e); } p += (size_t)rings * 2;
  int n = ends.back() + 1; p += 2 + u16at(b, p); vector<u8> flags; flags.reserve(n); if (n > 20000) return false;
  while ((int)flags.size() < n) { if (p >= to) return false; u8 f = b[p++]; int times = 1; if (f & 8) { if (p >= to) return false; times += b[p++]; } while (times-- && (int)flags.size() < n) flags.push_back(f); }
  struct Dot { float x, y; bool on; }; vector<Dot> dots(n);
  for (int axis = 0; axis < 2; axis++) {
    int v = 0, small = axis ? 4 : 2, same = axis ? 32 : 16;
    for (int i = 0; i < n; i++) { u8 f = flags[i]; if (f & small) { if (p >= to) return false; int d = b[p++]; v += f & same ? d : -d; } else if (!(f & same)) { if (p + 2 > to) return false; v += s16at(b, p); p += 2; } (axis ? dots[i].y : dots[i].x) = (float)v; dots[i].on = f & 1; }
  }
  for (auto& d : dots) { Point q = how.of(d.x, d.y); d.x = q.x; d.y = q.y; }
  for (int r = 0, from = 0; r < rings; from = ends[r++] + 1) {
    int many = ends[r] + 1 - from; if (many < 2) continue; const Dot* d = &dots[from];
    auto mid = [](const Dot& a, const Dot& c) { return Dot{(a.x + c.x) / 2, (a.y + c.y) / 2, true}; };
    int first = 0; while (first < many && !d[first].on) first++; Dot start = first < many ? d[first] : mid(d[0], d[many - 1]); if (first == many) first = many - 1;
    out.move(start.x, start.y); Dot bend{}; bool bent = false;
    for (int k = 1; k <= many; k++) {
      const Dot& q = d[(first + k) % many];
      if (q.on) { if (bent) out.quad(bend.x, bend.y, q.x, q.y); else out.line(q.x, q.y); bent = false; }
      else { if (bent) { Dot m = mid(bend, q); out.quad(bend.x, bend.y, m.x, m.y); } bend = q; bent = true; }
    }
    if (bent) out.quad(bend.x, bend.y, start.x, start.y); out.close();
  }
  return true;
}
bool FontFile::outline(u16 g, Path& out, const Affine& how) const { if (!letters_.empty()) return letter(g, out, how); int budget = 64; return part(g, out, how, 0, budget); }

bool FontFile::raster(u16 g, float size, float shift, bool lcd, text::Image& out) const {
  // Three times as wide, then mixed with the neighbours, as lin_font.cpp does.
  float s = size / em_; Path p; if (!outline(g, p, Affine{s * 3, 0, 0, -s, shift * 3, 0})) return false;
  for (auto& l : p.lines) for (auto& q : l) if (!(fabsf(q.x) < size * 60 + 60) || !(fabsf(q.y) < size * 20 + 20)) return false;
  Mask m = fillMask(p); if (m.w <= 0 || m.h <= 0) return false;
  int x0 = (int)floorf((m.x - 2) / 3.f), x1 = (int)ceilf((m.x + m.w + 2) / 3.f); out.x = x0; out.y = m.y; out.w = x1 - x0; out.h = m.h; out.a.assign((size_t)out.w * out.h * (lcd ? 3 : 1), 0);
  for (int y = 0; y < m.h; y++) {
    const u8* from = &m.a[(size_t)y * m.w]; auto at = [&](int i) { i -= m.x; return i < 0 || i >= m.w ? 0 : (int)from[i]; };
    u8* to = &out.a[(size_t)y * out.w * (lcd ? 3 : 1)];
    for (int x = 0; x < out.w; x++) {
      int i = (x0 + x) * 3; if (!lcd) { to[x] = u8((at(i) + at(i + 1) + at(i + 2)) / 3); continue; }
      for (int k = 0; k < 3; k++) { int j = i + k; to[x * 3 + k] = u8((at(j - 2) + 2 * at(j - 1) + 3 * at(j) + 2 * at(j + 1) + at(j + 2)) / 9); }
    }
  }
  return true;
}
