#include "ui/image.h"
#include "base/pack.h"

static const size_t MOST_PIXELS = 40u << 20;

static BitmapRef newBitmap(size_t w, size_t h) {
  if (!w || !h || w > 16384 || h > 16384 || w * h > MOST_PIXELS) return nullptr;
  auto b = std::make_shared<Bitmap>();
  b->w = (int)w; b->h = (int)h; b->px.assign(w * h, 0);
  return b;
}
static void seal(Bitmap& b) { b.solid = true; for (u32 p : b.px) if (p >> 24 != 255) { b.solid = false; break; } }

// --- PNG -------------------------------------------------------------------------------

static u32 be32(const u8* p) { return (u32)p[0] << 24 | p[1] << 16 | p[2] << 8 | p[3]; }

static BitmapRef readPng(const Bytes& d, string& problem) {
  auto bad = [&](const char* why) { problem = why; return BitmapRef(); };
  size_t at = 8;
  u32 w = 0, h = 0; int depth = 0, kind = 0, lace = 0;
  u32 palette[256]; int colors = 0;
  for (u32& c : palette) c = 0xFF000000;
  bool keyed = false; int key[3] = {0, 0, 0};
  Bytes packed;
  while (at + 12 <= d.size()) {
    u32 n = be32(&d[at]); const u8* name = &d[at + 4]; const u8* p = name + 4;
    if (n > d.size() || at + 12 + n > d.size()) break;
    if (!memcmp(name, "IHDR", 4) && n >= 13) { w = be32(p); h = be32(p + 4); depth = p[8]; kind = p[9]; lace = p[12]; }
    else if (!memcmp(name, "PLTE", 4)) { colors = std::min<int>(256, n / 3); for (int i = 0; i < colors; i++) palette[i] = (palette[i] & 0xFF000000) | p[i * 3] << 16 | p[i * 3 + 1] << 8 | p[i * 3 + 2]; }
    else if (!memcmp(name, "tRNS", 4)) {
      if (kind == 3) for (u32 i = 0; i < n && i < 256; i++) palette[i] = (palette[i] & 0xFFFFFF) | (u32)p[i] << 24;
      else if (kind == 0 && n >= 2) { keyed = true; key[0] = key[1] = key[2] = p[0] << 8 | p[1]; }
      else if (kind == 2 && n >= 6) { keyed = true; for (int i = 0; i < 3; i++) key[i] = p[i * 2] << 8 | p[i * 2 + 1]; }
    }
    else if (!memcmp(name, "IDAT", 4)) packed.insert(packed.end(), p, p + n);
    else if (!memcmp(name, "IEND", 4)) break;
    at += 12 + n;
  }
  int parts = kind == 0 || kind == 3 ? 1 : kind == 2 ? 3 : kind == 4 ? 2 : kind == 6 ? 4 : 0;
  if (!parts || !(depth == 8 || (depth == 16 && kind != 3) || ((depth == 1 || depth == 2 || depth == 4) && parts == 1)) || lace > 1) return bad("unknown kind of PNG");
  auto out = newBitmap(w, h);
  if (!out) return bad("too large");
  int bpp = parts * depth;
  struct Pass { int x, y, dx, dy; };
  static const Pass ADAM[7] = {{0, 0, 8, 8}, {4, 0, 8, 8}, {0, 4, 4, 8}, {2, 0, 4, 4}, {0, 2, 2, 4}, {1, 0, 2, 2}, {0, 1, 1, 2}};
  static const Pass WHOLE = {0, 0, 1, 1};
  size_t need = 0;
  for (int i = 0; i < (lace ? 7 : 1); i++) { const Pass& q = lace ? ADAM[i] : WHOLE; size_t pw = (w - q.x + q.dx - 1) / q.dx, ph = (h - q.y + q.dy - 1) / q.dy; if ((u32)q.x >= w || (u32)q.y >= h) continue; if (pw && ph) need += ((pw * bpp + 7) / 8 + 1) * ph; }
  Bytes raw;
  if (!pack::inflate(packed.data(), packed.size(), raw, pack::Kind::Zlib, need + 65536) && raw.size() < need) return bad("broken PNG");
  raw.resize(std::max(raw.size(), need));
  Bytes().swap(packed);
  size_t from = 0, step = std::max(1, bpp / 8);
  for (int i = 0; i < (lace ? 7 : 1); i++) {
    const Pass& q = lace ? ADAM[i] : WHOLE;
    if ((u32)q.x >= w || (u32)q.y >= h) continue;
    size_t pw = (w - q.x + q.dx - 1) / q.dx, ph = (h - q.y + q.dy - 1) / q.dy, line = (pw * bpp + 7) / 8;
    const u8* up = nullptr;
    for (size_t y = 0; y < ph; y++) {
      int filter = raw[from]; u8* r = &raw[from + 1]; from += line + 1;
      switch (filter) {
        case 0: break;
        case 1: for (size_t x = step; x < line; x++) r[x] += r[x - step]; break;
        case 2: if (up) for (size_t x = 0; x < line; x++) r[x] += up[x]; break;
        case 3: for (size_t x = 0; x < line; x++) r[x] += u8(((x >= step ? r[x - step] : 0) + (up ? up[x] : 0)) >> 1); break;
        case 4: for (size_t x = 0; x < line; x++) { int a = x >= step ? r[x - step] : 0, b = up ? up[x] : 0, c = up && x >= step ? up[x - step] : 0, p = a + b - c, pa = abs(p - a), pb = abs(p - b), pc = abs(p - c); r[x] += u8(pa <= pb && pa <= pc ? a : pb <= pc ? b : c); } break;
        default: return bad("broken PNG");
      }
      up = r;
      u32* to = &out->px[(q.y + y * q.dy) * w + q.x];
      for (size_t x = 0; x < pw; x++, to += q.dx) {
        u32 a = 255, R, G, B;
        if (depth < 8) {
          int v = r[x * depth / 8] >> (8 - depth - x * depth % 8) & ((1 << depth) - 1);
          if (kind == 3) { *to = premultiplied(palette[v]); continue; }
          if (keyed && v == key[0]) a = 0;
          R = G = B = v * 255 / ((1 << depth) - 1);
        } else {
          int b2 = depth / 8; const u8* p = r + x * parts * b2;
          auto full = [&](int k) { return depth == 8 ? p[k] : p[k * 2] << 8 | p[k * 2 + 1]; };
          if (kind == 3) { *to = premultiplied(palette[p[0]]); continue; }
          if (parts < 3) { R = G = B = p[0]; if (parts == 2) a = p[b2]; else if (keyed && full(0) == key[0]) a = 0; }
          else { R = p[0]; G = p[b2]; B = p[b2 * 2]; if (parts == 4) a = p[b2 * 3]; else if (keyed && full(0) == key[0] && full(1) == key[1] && full(2) == key[2]) a = 0; }
        }
        *to = premultiplied(a << 24 | R << 16 | G << 8 | B);
      }
    }
  }
  seal(*out);
  return out;
}

// --- JPEG: baseline and progressive ------------------------------------------------------

namespace {
struct Jpeg {
  const Bytes& d; size_t at = 2; string problem;
  explicit Jpeg(const Bytes& data) : d(data) {}
  struct Table { bool there = false; u8 bits[17] = {}; u8 value[256] = {}; u16 fast[512]; int first[18], index[17]; };
  Table dc[4], ac[4];
  u16 quant[4][64] = {};
  struct Part { int id, h, v, q, td = 0, ta = 0, w, hgt, bw, bh, pred = 0; vector<int16_t> c; Bytes px; };
  vector<Part> parts;
  int w = 0, h = 0, hmax = 1, vmax = 1, mcusX = 0, mcusY = 0, restart = 0, adobe = -1;
  bool progressive = false;
  u32 hold = 0; int have = 0; bool marker = false; int eobrun = 0;

  static const u8* zigzag() {
    static const u8 Z[64 + 16] = {0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63};
    return Z;
  }
  void fill() {
    while (have <= 24) {
      u32 b = 0;
      if (!marker && at < d.size()) {
        b = d[at];
        if (b == 0xFF) { if (at + 1 < d.size() && d[at + 1] == 0) at += 2; else { marker = true; b = 0; } } else at++;
      }
      hold |= b << (24 - have); have += 8;
    }
  }
  int bits(int n) { if (!n) return 0; if (have < n) fill(); int v = hold >> (32 - n); hold <<= n; have -= n; return v; }
  static int extend(int v, int n) { return n && v < 1 << (n - 1) ? v - (1 << n) + 1 : v; }
  int symbol(const Table& t) {
    if (have < 16) fill();
    u16 f = t.fast[hold >> 23];
    if (f) { int l = f >> 8; hold <<= l; have -= l; return f & 255; }
    for (int l = 10; l <= 16; l++) { int c = hold >> (32 - l); if (t.bits[l] && c >= t.first[l] && c - t.first[l] < t.bits[l]) { hold <<= l; have -= l; return t.value[(t.index[l] + c - t.first[l]) & 255]; } }
    return -1;
  }
  bool huffman(size_t end) {
    while (at + 17 <= end) {
      int k = d[at] >> 4, id = d[at] & 15; if (k > 1 || id > 3) return false;
      Table& t = k ? ac[id] : dc[id];
      int n = 0; t.bits[0] = 0;
      for (int i = 1; i <= 16; i++) n += t.bits[i] = d[at + i];
      if (n > 256 || at + 17 + n > end) return false;
      memcpy(t.value, &d[at + 17], n); at += 17 + n;
      memset(t.fast, 0, sizeof t.fast);
      int code = 0, idx = 0;
      for (int l = 1; l <= 16; l++) {
        t.first[l] = code; t.index[l] = idx;
        for (int i = 0; i < t.bits[l]; i++, code++, idx++) if (l <= 9) { int s = code << (9 - l); for (int j = 0; j < 1 << (9 - l) && s + j < 512; j++) t.fast[s + j] = u16(l << 8 | t.value[idx]); }
        if (code > 1 << l) return false;
        code <<= 1;
      }
      t.first[17] = 1 << 30; t.there = true;
    }
    return true;
  }

  bool blockBase(Part& p, int16_t* c) {
    int t = symbol(dc[p.td]); if (t < 0 || t > 15) return false;
    p.pred += extend(bits(t), t); c[0] = (int16_t)p.pred;
    for (int k = 1; k < 64;) {
      int rs = symbol(ac[p.ta]); if (rs < 0) return false;
      int r = rs >> 4, s = rs & 15;
      if (!s) { if (r < 15) break; k += 16; continue; }
      k += r; c[zigzag()[k]] = (int16_t)extend(bits(s), s); k++;
      if (k > 64) return false;
    }
    return true;
  }
  bool blockProg(Part& p, int16_t* c, int ss, int se, int ah, int al) {
    if (ss == 0) {
      if (!ah) { int t = symbol(dc[p.td]); if (t < 0 || t > 15) return false; p.pred += extend(bits(t), t); c[0] = (int16_t)(p.pred * (1 << al)); }
      else if (bits(1)) c[0] |= (int16_t)(1 << al);
      return true;
    }
    const Table& t = ac[p.ta];
    if (!ah) {
      if (eobrun) { eobrun--; return true; }
      for (int k = ss; k <= se;) {
        int rs = symbol(t); if (rs < 0) return false;
        int r = rs >> 4, s = rs & 15;
        if (!s) { if (r < 15) { eobrun = (1 << r) - 1; if (r) eobrun += bits(r); break; } k += 16; continue; }
        k += r; if (k > 63) return false;
        c[zigzag()[k++]] = (int16_t)(extend(bits(s), s) * (1 << al));
      }
      return true;
    }
    int bit = 1 << al, k = ss;
    auto refine = [&](int16_t& v) { if (bits(1) && !(v & bit)) v += (int16_t)(v > 0 ? bit : -bit); };
    if (!eobrun) for (; k <= se;) {
      int rs = symbol(t); if (rs < 0) return false;
      int r = rs >> 4, s = rs & 15, v = 0;
      if (!s) { if (r < 15) { eobrun = 1 << r; if (r) eobrun += bits(r); break; } }
      else { if (s != 1) return false; v = bits(1) ? bit : -bit; }
      while (k <= se) { int16_t& q = c[zigzag()[k++]]; if (q) refine(q); else { if (!r) { if (v) q = (int16_t)v; break; } r--; } }
    }
    if (eobrun) { for (; k <= se; k++) { int16_t& q = c[zigzag()[k]]; if (q) refine(q); } eobrun--; }
    return true;
  }

  bool scan() {
    size_t n = d[at] << 8 | d[at + 1], end = at + n; if (end > d.size() || n < 6) return false;
    int count = d[at + 2]; if (count < 1 || count > 4 || n < (size_t)6 + count * 2) return false;
    vector<Part*> in;
    for (int i = 0; i < count; i++) { int id = d[at + 3 + i * 2], t = d[at + 4 + i * 2]; for (auto& p : parts) if (p.id == id) { p.td = t >> 4 & 3; p.ta = t & 3; in.push_back(&p); break; } }
    if ((int)in.size() != count) return false;
    int ss = d[at + 3 + count * 2], se = d[at + 4 + count * 2], ah = d[at + 5 + count * 2] >> 4, al = d[at + 5 + count * 2] & 15;
    if (!progressive) { ss = 0; se = 63; ah = al = 0; } else if (ss > se || se > 63 || al > 13 || (ss && count != 1)) return false;
    at = end; hold = 0; have = 0; marker = false; eobrun = 0;
    for (auto& p : parts) p.pred = 0;
    int across = mcusX, down = mcusY;
    if (count == 1) { across = (in[0]->w + 7) / 8; down = (in[0]->hgt + 7) / 8; }
    int left = restart;
    for (int my = 0; my < down; my++) for (int mx = 0; mx < across; mx++) {
      for (auto* p : in) {
        int bx = count == 1 ? 1 : p->h, by = count == 1 ? 1 : p->v;
        for (int y = 0; y < by; y++) for (int x = 0; x < bx; x++) {
          int16_t* c = &p->c[((size_t)(my * by + y) * p->bw + mx * bx + x) * 64];
          if (!(progressive ? blockProg(*p, c, ss, se, ah, al) : blockBase(*p, c))) return true; // cut off: what is there is shown
        }
      }
      if (restart && --left == 0) {
        left = restart; hold = 0; have = 0; eobrun = 0; marker = false;
        while (at + 1 < d.size() && !(d[at] == 0xFF && d[at + 1] != 0 && d[at + 1] != 0xFF)) at++;
        if (at + 1 >= d.size() || d[at + 1] < 0xD0 || d[at + 1] > 0xD7) return true;
        at += 2;
        for (auto& p : parts) p.pred = 0;
      }
    }
    return true;
  }

  static void idct(const int16_t* c, const u16* q, u8* out, int stride) {
    static const float K[8] = {1.f, 1.387039845f, 1.306562965f, 1.175875602f, 1.f, 0.785694958f, 0.541196100f, 0.275899379f};
    float t[64];
    auto one = [](float* p, int s) {
      float a0 = p[0], a1 = p[2 * s], a2 = p[4 * s], a3 = p[6 * s];
      float b0 = a0 + a2, b1 = a0 - a2, b3 = a1 + a3, b2 = (a1 - a3) * 1.414213562f - b3;
      float e0 = b0 + b3, e3 = b0 - b3, e1 = b1 + b2, e2 = b1 - b2;
      float o4 = p[s], o5 = p[3 * s], o6 = p[5 * s], o7 = p[7 * s];
      float z13 = o6 + o5, z10 = o6 - o5, z11 = o4 + o7, z12 = o4 - o7;
      float r7 = z11 + z13, r11 = (z11 - z13) * 1.414213562f, z5 = (z10 + z12) * 1.847759065f;
      float r10 = z5 - z12 * 1.082392200f, r12 = z5 - z10 * 2.613125930f;
      float r6 = r12 - r7, r5 = r11 - r6, r4 = r10 - r5;
      p[0] = e0 + r7; p[7 * s] = e0 - r7; p[s] = e1 + r6; p[6 * s] = e1 - r6; p[2 * s] = e2 + r5; p[5 * s] = e2 - r5; p[3 * s] = e3 + r4; p[4 * s] = e3 - r4;
    };
    for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) t[y * 8 + x] = c[y * 8 + x] * q[y * 8 + x] * K[x] * K[y] * .125f;
    for (int i = 0; i < 8; i++) one(t + i, 8);
    for (int i = 0; i < 8; i++) one(t + i * 8, 1);
    for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) { float v = t[y * 8 + x] + 128.5f; out[y * stride + x] = v < 0 ? 0 : v > 255 ? 255 : (u8)v; }
  }

  BitmapRef run() {
    while (at + 4 <= d.size()) {
      if (d[at] != 0xFF) { at++; continue; }
      int m = d[at + 1]; at += 2;
      if (m == 0xFF) { at--; continue; }
      if (m == 0xD9) break;
      if (m == 0 || m == 1 || (m >= 0xD0 && m <= 0xD8)) continue;
      size_t n = d[at] << 8 | d[at + 1], end = at + n;
      if (n < 2 || end > d.size()) break;
      if (m == 0xDA) { if (parts.empty() || !scan()) { problem = "broken JPEG"; return nullptr; } continue; }
      at += 2;
      if (m == 0xC4) { if (!huffman(end)) { problem = "broken JPEG"; return nullptr; } }
      else if (m == 0xDB) { while (at < end) { int p = d[at] >> 4, id = d[at] & 15; at++; if (id > 3 || at + (p ? 128 : 64) > end) { problem = "broken JPEG"; return nullptr; } for (int i = 0; i < 64; i++) { quant[id][zigzag()[i]] = p ? d[at] << 8 | d[at + 1] : d[at]; at += p ? 2 : 1; } } }
      else if (m == 0xDD && n >= 4) restart = d[at] << 8 | d[at + 1];
      else if (m == 0xEE && n >= 14 && !memcmp(&d[at], "Adobe", 5)) adobe = d[at + 11];
      else if (m == 0xC0 || m == 0xC1 || m == 0xC2) {
        if (!parts.empty() || n < 11 || d[at] != 8) { problem = "unknown kind of JPEG"; return nullptr; }
        progressive = m == 0xC2; h = d[at + 1] << 8 | d[at + 2]; w = d[at + 3] << 8 | d[at + 4];
        int k = d[at + 5];
        if (!w || !h || (size_t)w * h > MOST_PIXELS || w > 16384 || h > 16384 || (k != 1 && k != 3) || n < (size_t)8 + k * 3) { problem = "unknown kind of JPEG"; return nullptr; }
        for (int i = 0; i < k; i++) { Part p; p.id = d[at + 6 + i * 3]; p.h = d[at + 7 + i * 3] >> 4; p.v = d[at + 7 + i * 3] & 15; p.q = d[at + 8 + i * 3] & 3; if (p.h < 1 || p.h > 4 || p.v < 1 || p.v > 4) { problem = "broken JPEG"; return nullptr; } hmax = std::max(hmax, p.h); vmax = std::max(vmax, p.v); parts.push_back(p); }
        mcusX = (w + 8 * hmax - 1) / (8 * hmax); mcusY = (h + 8 * vmax - 1) / (8 * vmax);
        for (auto& p : parts) { p.w = (w * p.h + hmax - 1) / hmax; p.hgt = (h * p.v + vmax - 1) / vmax; p.bw = mcusX * p.h; p.bh = mcusY * p.v; p.c.assign((size_t)p.bw * p.bh * 64, 0); }
      } else if (m >= 0xC3 && m <= 0xCF && m != 0xC8 && m != 0xCC) { problem = "unknown kind of JPEG"; return nullptr; }
      at = end;
    }
    if (parts.empty()) { problem = "broken JPEG"; return nullptr; }
    auto out = newBitmap(w, h);
    if (!out) { problem = "too large"; return nullptr; }
    for (auto& p : parts) {
      p.px.resize((size_t)p.bw * p.bh * 64);
      for (int y = 0; y < p.bh; y++) for (int x = 0; x < p.bw; x++) idct(&p.c[((size_t)y * p.bw + x) * 64], quant[p.q], &p.px[((size_t)y * p.bw * 8 + x) * 8], p.bw * 8);
      vector<int16_t>().swap(p.c);
    }
    out->solid = true;
    bool rgbAlready = adobe == 0 && parts.size() == 3;
    vector<u8> line[3];
    for (int y = 0; y < h; y++) {
      for (size_t k = 0; k < parts.size(); k++) { // each part made as wide as the picture, softly
        auto& p = parts[k]; auto& l = line[k]; l.resize(w);
        int stride = p.bw * 8;
        if (p.h == hmax && p.v == vmax) { memcpy(l.data(), &p.px[(size_t)y * stride], w); continue; }
        float sy = (y + .5f) * p.v / vmax - .5f; int y0 = std::max(0, (int)floor(sy)), y1 = std::min(p.hgt - 1, (int)floor(sy) + 1); int fy = (int)((sy - floor(sy)) * 256);
        const u8* a = &p.px[(size_t)y0 * stride]; const u8* b = &p.px[(size_t)y1 * stride];
        int stepx = p.h * 256 / hmax, sx = stepx / 2 - 128;
        for (int x = 0; x < w; x++, sx += stepx) { int i = sx >> 8, f = sx & 255, i0 = std::max(0, i), i1 = std::min(p.w - 1, i + 1); int t = a[i0] * (256 - f) + a[i1] * f, u = b[i0] * (256 - f) + b[i1] * f; l[x] = u8((t * (256 - fy) + u * fy + 32768) >> 16); }
      }
      u32* to = &out->px[(size_t)y * w];
      if (parts.size() == 1) { for (int x = 0; x < w; x++) to[x] = 0xFF000000 | line[0][x] * 0x10101u; continue; }
      for (int x = 0; x < w; x++) {
        int Y = line[0][x], cb = line[1][x], cr = line[2][x];
        if (rgbAlready) { to[x] = rgb(Y, cb, cr); continue; }
        cb -= 128; cr -= 128;
        int r = Y + ((91881 * cr + 32768) >> 16), g = Y - ((22554 * cb + 46802 * cr + 32768) >> 16), b = Y + ((116130 * cb + 32768) >> 16);
        to[x] = rgb(r < 0 ? 0 : r > 255 ? 255 : r, g < 0 ? 0 : g > 255 ? 255 : g, b < 0 ? 0 : b > 255 ? 255 : b);
      }
    }
    return out;
  }
};
}

// --- GIF: the first frame ------------------------------------------------------------------

static BitmapRef readGif(const Bytes& d, string& problem) {
  auto bad = [&] { problem = "broken GIF"; return BitmapRef(); };
  if (d.size() < 14) return bad();
  auto le = [&](size_t i) { return d[i] | d[i + 1] << 8; };
  auto out = newBitmap(le(6), le(8));
  if (!out) return bad();
  const u8* global = nullptr; int globalN = 0; size_t at = 13;
  if (d[10] & 0x80) { globalN = 2 << (d[10] & 7); global = &d[13]; at += (size_t)globalN * 3; }
  int clear = -1;
  while (at + 10 < d.size()) {
    if (d[at] == 0x21) {
      if (d[at + 1] == 0xF9 && d[at + 3] & 1) clear = d[at + 6];
      at += 2; while (at < d.size() && d[at]) at += d[at] + 1; at++;
      continue;
    }
    if (d[at] != 0x2C) return bad();
    int fx = le(at + 1), fy = le(at + 3), fw = le(at + 5), fh = le(at + 7), flags = d[at + 9];
    at += 10;
    const u8* pal = global; int n = globalN;
    if (flags & 0x80) { n = 2 << (flags & 7); pal = &d[at]; at += (size_t)n * 3; }
    if (at >= d.size() || !pal || pal + n * 3 > d.data() + d.size()) return bad();
    int least = d[at++]; if (least < 2 || least > 8) return bad();
    Bytes data; while (at < d.size() && d[at]) { size_t k = std::min<size_t>(d[at], d.size() - at - 1); data.insert(data.end(), &d[at] + 1, &d[at] + 1 + k); at += d[at] + 1; }
    vector<u16> prefix(4096); vector<u8> last(4096), stack(4097);
    int clearCode = 1 << least, end = clearCode + 1, next = end + 1, size = least + 1, old = -1, first = 0;
    u32 hold = 0; int have = 0; size_t k = 0, pos = 0, all = (size_t)fw * fh;
    for (int i = 0; i < clearCode; i++) last[i] = (u8)i;
    auto put = [&](int v) {
      size_t x = pos % fw, y = pos / fw; pos++;
      if (flags & 0x40) { size_t a = (fh + 7) / 8, b = a + (fh + 3) / 8, c = b + (fh + 1) / 4; y = y < a ? y * 8 : y < b ? (y - a) * 8 + 4 : y < c ? (y - b) * 4 + 2 : (y - c) * 2 + 1; }
      x += fx; y += fy;
      if (v == clear || v >= n || x >= (size_t)out->w || y >= (size_t)out->h) return;
      out->px[y * out->w + x] = rgb(pal[v * 3], pal[v * 3 + 1], pal[v * 3 + 2]);
    };
    while (pos < all) {
      while (have < size && k < data.size()) { hold |= (u32)data[k++] << have; have += 8; }
      if (have < size) break;
      int code = hold & ((1 << size) - 1); hold >>= size; have -= size;
      if (code == clearCode) { size = least + 1; next = end + 1; old = -1; continue; }
      if (code == end) break;
      int in = code, sp = 0;
      if (old < 0) { if (code >= clearCode) return bad(); put(first = code); old = code; continue; }
      if (code >= next) { if (code > next) return bad(); stack[sp++] = (u8)first; code = old; }
      while (code >= clearCode) { if (sp >= 4096 || code < end) return bad(); stack[sp++] = last[code]; code = prefix[code]; }
      stack[sp++] = (u8)(first = last[code]);
      while (sp && pos < all) put(stack[--sp]);
      if (next < 4096) { prefix[next] = (u16)old; last[next] = (u8)first; if (++next == 1 << size && size < 12) size++; }
      old = in;
    }
    seal(*out);
    return out;
  }
  return bad();
}

BitmapRef readImage(const Bytes& d, string& problem) {
  problem.clear();
  if (d.size() > 24 && !memcmp(d.data(), "\x89PNG\r\n\x1A\n", 8)) return readPng(d, problem);
  if (d.size() > 20 && d[0] == 0xFF && d[1] == 0xD8) { Jpeg j(d); auto b = j.run(); problem = j.problem; return b; }
  if (d.size() > 20 && !memcmp(d.data(), "GIF8", 4)) return readGif(d, problem);
  if (d.size() > 30 && !memcmp(d.data(), "RIFF", 4) && !memcmp(&d[8], "WEBP", 4)) return readWebp(d, problem);
  problem = "not a picture we know";
  return nullptr;
}

Bytes writePng(const Surface& s) {
  Bytes raw;
  raw.reserve((size_t)s.h * (s.w * 4 + 1));
  for (int y = 0; y < s.h; y++) {
    raw.push_back(1); // each byte as the difference to the pixel before
    u8 before[4] = {0, 0, 0, 0};
    for (int x = 0; x < s.w; x++) {
      u32 p = s.row(y)[x], a = p >> 24;
      u8 now[4] = {0, 0, 0, (u8)a};
      if (a) for (int k = 0; k < 3; k++) now[k] = (u8)std::min<u32>(255, ((p >> (16 - k * 8) & 255) * 255 + a / 2) / a);
      for (int k = 0; k < 4; k++) { raw.push_back(u8(now[k] - before[k])); before[k] = now[k]; }
    }
  }
  Bytes out = {0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'};
  auto be = [&](u32 v) { for (int i = 3; i >= 0; i--) out.push_back(u8(v >> (i * 8))); };
  auto chunk = [&](const char* name, const Bytes& b) { be((u32)b.size()); size_t from = out.size(); out.insert(out.end(), name, name + 4); out.insert(out.end(), b.begin(), b.end()); be(pack::crc32(&out[from], out.size() - from)); };
  Bytes head(13, 0);
  for (int i = 0; i < 4; i++) { head[i] = u8(s.w >> (24 - i * 8)); head[4 + i] = u8(s.h >> (24 - i * 8)); }
  head[8] = 8; head[9] = 6;
  chunk("IHDR", head); chunk("IDAT", pack::deflate(raw.data(), raw.size(), pack::Kind::Zlib)); chunk("IEND", {});
  return out;
}

// --- colors ----------------------------------------------------------------------------

static Color fromHsl(float h, float s, float l, float a) {
  h = fmodf(h, 360); if (h < 0) h += 360;
  auto f = [&](float n) { float k = fmodf(n + h / 30, 12), m = s * std::min(l, 1 - l); return (int)((l - m * std::max(-1.f, std::min(std::min(k - 3, 9 - k), 1.f))) * 255 + .5f); };
  return withAlpha(rgb(f(0), f(8), f(4)), a);
}

bool readColor(string_view text, Color& out, bool* current) {
  string t = lower(trim(text));
  if (current) *current = false;
  if (t.empty()) return false;
  if (t[0] == '#') {
    u32 v[8]; size_t n = t.size() - 1;
    if (n != 3 && n != 4 && n != 6 && n != 8) return false;
    for (size_t i = 0; i < n; i++) { char c = t[i + 1]; v[i] = c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : 99; if (v[i] == 99) return false; }
    auto two = [&](int i) { return n <= 4 ? v[i] * 17 : v[i * 2] * 16 + v[i * 2 + 1]; };
    out = (n == 4 || n == 8 ? two(3) : 255) << 24 | two(0) << 16 | two(1) << 8 | two(2);
    return true;
  }
  size_t open = t.find('(');
  if (open != string::npos && t.back() == ')') {
    string name = t.substr(0, open), body = t.substr(open + 1, t.size() - open - 2);
    for (char& c : body) if (c == ',' || c == '/') c = ' ';
    vector<string> p;
    for (auto& s : split(body, " ")) if (!s.empty()) p.push_back(s);
    if (p.size() < 3) return false;
    auto num = [&](size_t i, float of) { bool pct = p[i].back() == '%'; float v = (float)toNumber(pct ? p[i].substr(0, p[i].size() - 1) : ends(p[i], "deg") ? p[i].substr(0, p[i].size() - 3) : p[i]); return pct ? v / 100 * of : v; };
    float a = p.size() > 3 ? num(3, 1) : 1;
    if (starts(name, "rgb")) { auto c = [&](int i) { return (int)std::min(255.f, std::max(0.f, num(i, 255)) + .5f); }; out = withAlpha(rgb(c(0), c(1), c(2)), a); return true; }
    if (starts(name, "hsl")) { out = fromHsl(num(0, 360), std::min(1.f, num(1, 1)), std::min(1.f, num(2, 1)), a); return true; }
    return false;
  }
  if (t == "currentcolor") { if (current) *current = true; out = 0xFF000000; return current != nullptr; }
  static const struct { const char* name; Color c; } NAMES[] = {{"transparent", 0}, {"black", 0xFF000000}, {"white", 0xFFFFFFFF}, {"red", 0xFFFF0000}, {"green", 0xFF008000}, {"blue", 0xFF0000FF}, {"gray", 0xFF808080}, {"grey", 0xFF808080}, {"yellow", 0xFFFFFF00}, {"orange", 0xFFFFA500}, {"purple", 0xFF800080}, {"silver", 0xFFC0C0C0}, {"navy", 0xFF000080}, {"gold", 0xFFFFD700}, {"pink", 0xFFFFC0CB}, {"cyan", 0xFF00FFFF}, {"magenta", 0xFFFF00FF}, {"lime", 0xFF00FF00}, {"maroon", 0xFF800000}, {"teal", 0xFF008080}, {"brown", 0xFFA52A2A}, {"olive", 0xFF808000}, {"aqua", 0xFF00FFFF}, {"fuchsia", 0xFFFF00FF}, {"crimson", 0xFFDC143C}, {"indigo", 0xFF4B0082}, {"violet", 0xFFEE82EE}, {"tomato", 0xFFFF6347}, {"lightgray", 0xFFD3D3D3}, {"lightgrey", 0xFFD3D3D3}, {"darkgray", 0xFFA9A9A9}, {"darkgrey", 0xFFA9A9A9}, {"whitesmoke", 0xFFF5F5F5}};
  for (auto& n : NAMES) if (t == n.name) { out = n.c; return true; }
  return false;
}

// --- SVG: shapes, groups, classes from a <style>, transforms. No text, scripts or links. --------

bool looksLikeSvg(const Bytes& d) { string_view s((const char*)d.data(), std::min<size_t>(d.size(), 2048)); return s.find("<svg") != string_view::npos; }

struct SvgReader {
  Svg& out;
  struct Look { Color fill = 0xFF000000, stroke = 0; bool fillCurrent = false, strokeCurrent = false, evenOdd = false, hidden = false; float width = 1, alpha = 1, fillAlpha = 1, strokeAlpha = 1; Affine m; };
  vector<std::pair<string, string>> classes;
  static Affine transform(string_view t) {
    Affine m;
    size_t at = 0;
    for (;;) {
      size_t open = t.find('(', at), end = open == string_view::npos ? open : t.find(')', open);
      if (end == string_view::npos) return m;
      string name = trim(t.substr(at, open - at)); string body(t.substr(open + 1, end - open - 1));
      while (!name.empty() && (name[0] == ',' || name[0] == ' ')) name.erase(0, 1);
      for (char& c : body) if (c == ',' || c == '\n' || c == '\t') c = ' ';
      vector<float> v; for (auto& s : split(body, " ")) if (!s.empty()) v.push_back((float)toNumber(s));
      v.resize(std::max<size_t>(v.size(), 1));
      Affine q; float a = v[0] * 3.14159265f / 180;
      if (name == "translate") { q.e = v[0]; q.f = v.size() > 1 ? v[1] : 0; }
      else if (name == "scale") { q.a = v[0]; q.d = v.size() > 1 ? v[1] : v[0]; }
      else if (name == "rotate") { q = {cosf(a), sinf(a), -sinf(a), cosf(a), 0, 0}; if (v.size() > 2) { Affine b, c; b.e = -v[1]; b.f = -v[2]; c.e = v[1]; c.f = v[2]; q = b.then(q).then(c); } }
      else if (name == "matrix" && v.size() >= 6) q = {v[0], v[1], v[2], v[3], v[4], v[5]};
      m = q.then(m);
      at = end + 1;
    }
  }
  static void set(Look& l, string_view key, string_view value) {
    string v = trim(value);
    if (key == "fill" || key == "stroke") {
      bool cur = false; Color c = 0;
      if (v == "none" || v == "transparent") c = 0;
      else if (!readColor(v, c, &cur)) c = starts(v, "url") ? 0xFF808080 : 0;
      (key == "fill" ? l.fill : l.stroke) = c; (key == "fill" ? l.fillCurrent : l.strokeCurrent) = cur;
    }
    else if (key == "stroke-width") l.width = (float)toNumber(ends(v, "px") ? v.substr(0, v.size() - 2) : v, 1);
    else if (key == "opacity") l.alpha *= (float)toNumber(v, 1);
    else if (key == "fill-opacity") l.fillAlpha = (float)toNumber(v, 1);
    else if (key == "stroke-opacity") l.strokeAlpha = (float)toNumber(v, 1);
    else if (key == "fill-rule" || key == "clip-rule") { if (key == "fill-rule") l.evenOdd = v == "evenodd"; }
    else if ((key == "display" && v == "none") || (key == "visibility" && v == "hidden")) l.hidden = true;
  }
  static void declare(Look& l, string_view text) { for (auto& d : split(text, ";")) { size_t c = d.find(':'); if (c != string::npos) set(l, trim(string_view(d).substr(0, c)), string_view(d).substr(c + 1)); } }
  void sheet(string_view t) {
    size_t at = 0;
    for (;;) {
      size_t open = t.find('{', at), end = open == string_view::npos ? open : t.find('}', open);
      if (end == string_view::npos) return;
      for (auto& s : split(t.substr(at, open - at), ",")) { string n = trim(s); if (n.size() > 1 && n[0] == '.') classes.push_back({n.substr(1), string(t.substr(open + 1, end - open - 1))}); }
      at = end + 1;
    }
  }
  bool read(string_view t) {
    vector<Look> stack{Look()};
    vector<string> names;
    size_t at = 0; int skipping = 0;
    while (at < t.size()) {
      size_t lt = t.find('<', at);
      if (lt == string_view::npos) break;
      if (t.substr(lt, 4) == "<!--") { size_t e = t.find("-->", lt); if (e == string_view::npos) break; at = e + 3; continue; }
      if (t[lt + 1] == '?' || t[lt + 1] == '!') { size_t e = t.find('>', lt); if (e == string_view::npos) break; at = e + 1; continue; }
      size_t gt = lt; char quote = 0;
      for (gt = lt + 1; gt < t.size(); gt++) { char c = t[gt]; if (quote) { if (c == quote) quote = 0; } else if (c == '"' || c == '\'') quote = c; else if (c == '>') break; }
      if (gt >= t.size()) break;
      string_view tag = t.substr(lt + 1, gt - lt - 1);
      at = gt + 1;
      if (!tag.empty() && tag[0] == '/') { if (names.size()) { if (names.back() == "defs" || names.back() == "clipPath" || names.back() == "mask" || names.back() == "symbol") skipping--; names.pop_back(); stack.pop_back(); } continue; }
      bool alone = !tag.empty() && tag.back() == '/';
      if (alone) tag.remove_suffix(1);
      size_t p = 0; while (p < tag.size() && (u8)tag[p] > 32) p++;
      string name(tag.substr(0, p));
      vector<std::pair<string, string>> a;
      while (p < tag.size()) {
        while (p < tag.size() && (u8)tag[p] <= 32) p++;
        size_t eq = tag.find('=', p); if (eq == string_view::npos) break;
        string key = trim(tag.substr(p, eq - p)); p = eq + 1;
        while (p < tag.size() && (u8)tag[p] <= 32) p++;
        if (p >= tag.size()) break;
        char q = tag[p]; if (q != '"' && q != '\'') break;
        size_t e = tag.find(q, p + 1); if (e == string_view::npos) break;
        a.push_back({key, string(tag.substr(p + 1, e - p - 1))}); p = e + 1;
      }
      auto get = [&](const char* k) -> string { for (auto& x : a) if (x.first == k) return x.second; return ""; };
      auto num = [&](const char* k, float o = 0) { string v = get(k); while (!v.empty() && (v.back() < '0' || v.back() > '9') && v.back() != '.') v.pop_back(); return (float)toNumber(v, o); };
      if (name == "style" && !alone) { size_t e = t.find("</style>", at); if (e == string_view::npos) break; string s(t.substr(at, e - at)); s = replaced(replaced(s, "<![CDATA[", ""), "]]>", ""); sheet(s); at = e + 8; continue; }
      Look l = stack.back();
      for (auto& x : a) set(l, x.first, x.second);
      for (auto& c : split(get("class"), " ")) for (auto& k : classes) if (k.first == c) declare(l, k.second);
      declare(l, get("style"));
      string tr = get("transform"); if (!tr.empty()) l.m = transform(tr).then(l.m);
      if (name == "svg" && names.empty()) {
        out.w = num("width"); out.h = num("height");
        string vb = get("viewBox"); for (char& c : vb) if (c == ',') c = ' ';
        vector<float> v; for (auto& s : split(vb, " ")) if (!s.empty()) v.push_back((float)toNumber(s));
        if (v.size() == 4) { out.vx_ = v[0]; out.vy_ = v[1]; out.vw_ = v[2]; out.vh_ = v[3]; } else { out.vw_ = out.w; out.vh_ = out.h; }
        if (out.w <= 0) out.w = out.vw_;
        if (out.h <= 0) out.h = out.vh_;
      }
      if (!alone) { names.push_back(name); stack.push_back(l); if (name == "defs" || name == "clipPath" || name == "mask" || name == "symbol") skipping++; if (names.size() > 200) return false; }
      if (skipping || l.hidden) continue;
      Svg::Shape s;
      s.path.detail = 4;
      if (name == "path") readPath(get("d"), s.path);
      else if (name == "rect") s.path.rect(num("x"), num("y"), num("width"), num("height"), std::max(num("rx"), num("ry")));
      else if (name == "circle") s.path.ellipse(num("cx"), num("cy"), num("r"), num("r"));
      else if (name == "ellipse") s.path.ellipse(num("cx"), num("cy"), num("rx"), num("ry"));
      else if (name == "line") { s.path.move(num("x1"), num("y1")); s.path.line(num("x2"), num("y2")); }
      else if (name == "polygon" || name == "polyline") {
        string ps = get("points"); for (char& c : ps) if (c == ',' || c == '\n' || c == '\t' || c == '\r') c = ' ';
        vector<float> v; for (auto& x : split(ps, " ")) if (!x.empty()) v.push_back((float)toNumber(x));
        for (size_t i = 0; i + 1 < v.size(); i += 2) i ? s.path.line(v[i], v[i + 1]) : s.path.move(v[i], v[i + 1]);
        if (name == "polygon") s.path.close();
      } else continue;
      if (s.path.lines.empty()) continue;
      s.path = s.path.turned(l.m);
      s.fill = withAlpha(l.fill, l.fillAlpha * l.alpha); s.stroke = withAlpha(l.stroke, l.strokeAlpha * l.alpha); s.fillCurrent = l.fillCurrent; s.strokeCurrent = l.strokeCurrent;
      s.evenOdd = l.evenOdd; s.width = l.width * l.m.scale(); s.alpha = l.alpha;
      out.shapes_.push_back(std::move(s));
      if (out.shapes_.size() > 20000) return false;
    }
    return out.vw_ > 0 && out.vh_ > 0;
  }
};

SvgRef Svg::read(string_view text) {
  auto s = std::make_shared<Svg>();
  SvgReader r{*s, {}};
  return r.read(text) ? s : nullptr;
}

BitmapRef Svg::draw(int W, int H, Color current) const {
  auto b = newBitmap(W, H);
  if (!b) return nullptr;
  float k = std::min(W / vw_, H / vh_);
  Affine m{k, 0, 0, k, (W - vw_ * k) / 2 - vx_ * k, (H - vh_ * k) / 2 - vy_ * k};
  Canvas c(b->surface());
  for (auto& s : shapes_) {
    Path p = s.path.turned(m);
    Color f = s.fillCurrent ? withAlpha(current, s.alpha) : s.fill, l = s.strokeCurrent ? withAlpha(current, s.alpha) : s.stroke;
    if (alphaOf(f)) c.mask(fillMask(p, s.evenOdd), 0, 0, f);
    if (alphaOf(l) && s.width > 0) c.mask(strokeMask(p, s.width * k), 0, 0, l);
  }
  return b;
}
