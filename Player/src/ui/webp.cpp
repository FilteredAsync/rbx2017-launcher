// WebP pictures: the lossy kind (one VP8 key frame, RFC 6386), the lossless
// kind, see-through parts, and the first frame of a moving one.
#include "ui/image.h"
#include "ui/webp_tables.h"
#include <array>

namespace webp {
namespace {
u32 le24(const u8* p) { return p[0] | p[1] << 8 | p[2] << 16; }
u32 le32(const u8* p) { return le24(p) | (u32)p[3] << 24; }
int clamp8(int v) { return v < 0 ? 0 : v > 255 ? 255 : v; }

// --- lossless ---------------------------------------------------------------------------------

struct Code { // one Huffman code
  vector<u16> sorted; u16 count[16] = {0}; vector<u32> quick; int bits = 0; int only = -1; // quick: length << 16 | symbol
  bool make(const vector<u8>& len) {
    int n = 0, last = 0, longest = 0; for (auto& c : count) c = 0;
    for (size_t i = 0; i < len.size(); i++) if (len[i]) { n++; last = (int)i; count[len[i]]++; longest = std::max<int>(longest, len[i]); }
    if (!n) { only = 0; return true; }
    if (n == 1) { only = last; return true; }
    int left = 1; for (int l = 1; l <= 15; l++) { left = left * 2 - count[l]; if (left < 0) return false; } if (left) return false;
    u32 at[16] = {0}, first[16] = {0}, code = 0, sum = 0; for (int l = 1; l <= 15; l++) { code = (code + count[l - 1]) << 1; first[l] = code; at[l] = sum; sum += count[l]; }
    sorted.assign(n, 0); bits = std::min(longest, 8); quick.assign((size_t)1 << bits, 0);
    for (size_t i = 0; i < len.size(); i++) if (int l = len[i]) {
      u32 c = first[l]++; sorted[at[l]++] = (u16)i; if (l > bits) continue;
      u32 back = 0; for (int k = 0; k < l; k++) back |= (c >> k & 1) << (l - 1 - k);
      for (u32 k = back; k < quick.size(); k += 1u << l) quick[k] = (u32)l << 16 | (u32)i;
    }
    return true;
  }
  size_t weight() const { return quick.size() * 4 + sorted.size() * 2 + 120; }
};

struct Lossless {
  const u8 *p, *end; u64 hold = 0; int have = 0, past = 0; bool over = false; size_t room = 0;
  Lossless(const u8* a, const u8* e) : p(a), end(e) {}
  void fill() { while (have <= 48) { if (p < end) hold |= (u64)*p++ << have; else past++; have += 8; } if (past * 8 > have) over = true; }
  u32 read(int n) { if (!n) return 0; if (have < n) fill(); u32 v = (u32)(hold & ((1ull << n) - 1)); hold >>= n; have -= n; return v; }
  int symbol(const Code& c) {
    if (c.only >= 0) return c.only;
    if (have < 15) fill();
    u32 e = c.quick[hold & (c.quick.size() - 1)]; if (e) { hold >>= e >> 16; have -= e >> 16; return e & 0xFFFF; }
    u32 code = 0, first = 0, at = 0;
    for (int l = 1; l <= 15; l++) { code |= (u32)(hold >> (l - 1) & 1); u32 n = c.count[l]; if (code < first + n) { hold >>= l; have -= l; return c.sorted[at + code - first]; } at += n; first = (first + n) << 1; code <<= 1; }
    over = true; return 0;
  }
  bool readCode(int size, Code& out) {
    vector<u8> len(size, 0);
    if (read(1)) {
      int two = read(1), a = read(read(1) ? 8 : 1); if (a >= size) return false; len[a] = 1; if (two) { int b = read(8); if (b >= size) return false; len[b] = 1; }
      return out.make(len);
    }
    static const u8 ORDER[19] = {17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15};
    vector<u8> small(19, 0); int n = read(4) + 4; for (int i = 0; i < n; i++) small[ORDER[i]] = (u8)read(3);
    Code c; if (!c.make(small)) return false;
    int most = size; if (read(1)) { int b = 2 + 2 * read(3); most = 2 + read(b); if (most > size) return false; }
    int before = 8;
    for (int i = 0; i < size && !over;) {
      if (!most--) break; int s = symbol(c);
      if (s < 16) { len[i++] = (u8)s; if (s) before = s; continue; }
      int times = s == 16 ? 3 + read(2) : s == 17 ? 3 + read(3) : 11 + read(7); if (i + times > size) return false; while (times--) len[i++] = s == 16 ? (u8)before : 0;
    }
    return !over && out.make(len);
  }
  int lengthOf(int s) { if (s < 4) return s + 1; int more = (s - 2) >> 1; return ((2 + (s & 1)) << more) + (int)read(more) + 1; }
  static int parts(int n, int bits) { return (n + (1 << bits) - 1) >> bits; }

  bool pixels(int w, int h, bool outer, vector<u32>& out) {
    int cacheBits = 0; vector<u32> cache; if (read(1)) { cacheBits = read(4); if (cacheBits < 1 || cacheBits > 11) return false; cache.assign((size_t)1 << cacheBits, 0); }
    int groups = 1, tile = 0, across = 0; vector<u32> which;
    if (outer && read(1)) { tile = read(3) + 2; across = parts(w, tile); if (!pixels(across, parts(h, tile), false, which)) return false; for (u32& v : which) { v = v >> 8 & 0xFFFF; groups = std::max<int>(groups, v + 1); } }
    vector<std::array<Code, 5>> codes(groups); const int sizes[5] = {256 + 24 + (cacheBits ? 1 << cacheBits : 0), 256, 256, 256, 40};
    for (auto& g : codes) for (int i = 0; i < 5; i++) { if (over || !readCode(sizes[i], g[i])) return false; room += g[i].weight(); if (room > 64u << 20) return false; }
    size_t all = (size_t)w * h, at = 0; out.assign(all, 0); int x = 0, y = 0; const std::array<Code, 5>* g = &codes[0];
    auto keep = [&](u32 c) { if (cacheBits) cache[0x1E35A7BDu * c >> (32 - cacheBits)] = c; };
    while (at < all) {
      if (over) return false;
      if (tile && (!(x & ((1 << tile) - 1)) || g == nullptr)) g = &codes[which[(size_t)(y >> tile) * across + (x >> tile)]];
      int s = symbol((*g)[0]);
      if (s < 256) { u32 r = symbol((*g)[1]), b = symbol((*g)[2]), a = symbol((*g)[3]); u32 c = a << 24 | r << 16 | (u32)s << 8 | b; out[at++] = c; keep(c); if (++x == w) x = 0, y++; continue; }
      if (s >= 280) { u32 c = cache[s - 280]; out[at++] = c; keep(c); if (++x == w) x = 0, y++; continue; }
      size_t n = lengthOf(s - 256); i64 far = lengthOf(symbol((*g)[4])); if (far <= 120) { int c = NEAR[far - 1]; far = std::max<i64>(1, (i64)(c >> 4) * w + 8 - (c & 15)); } else far -= 120;
      if ((size_t)far > at || n > all - at) return false;
      for (size_t i = 0; i < n; i++, at++) { out[at] = out[at - (size_t)far]; keep(out[at]); }
      x += (int)n; while (x >= w) x -= w, y++; if (tile) g = nullptr;
    }
    return !over;
  }

  static u32 add(u32 a, u32 b) { return (((a & 0xFF00FF00) + (b & 0xFF00FF00)) & 0xFF00FF00) | (((a & 0x00FF00FF) + (b & 0x00FF00FF)) & 0x00FF00FF); }
  static u32 mid(u32 a, u32 b) { return (((a ^ b) & 0xFEFEFEFEu) >> 1) + (a & b); }
  template <class F> static u32 each(F f) { u32 v = 0; for (int s = 0; s < 32; s += 8) v |= (u32)clamp8(f(s)) << s; return v; }
  static u32 guess(int mode, const u32* p, int w) {
    u32 L = p[-1], T = p[-w], TR = p[1 - w], TL = p[-w - 1]; auto of = [](u32 c, int s) { return int(c >> s & 255); };
    switch (mode) {
      case 1: return L; case 2: return T; case 3: return TR; case 4: return TL; case 5: return mid(mid(L, TR), T); case 6: return mid(L, TL); case 7: return mid(L, T);
      case 8: return mid(TL, T); case 9: return mid(T, TR); case 10: return mid(mid(L, TL), mid(T, TR));
      case 11: { int d = 0; for (int s = 0; s < 32; s += 8) d += std::abs(of(L, s) - of(TL, s)) - std::abs(of(T, s) - of(TL, s)); return d <= 0 ? T : L; }
      case 12: return each([&](int s) { return of(L, s) + of(T, s) - of(TL, s); });
      case 13: { u32 m = mid(L, T); return each([&](int s) { return of(m, s) + (of(m, s) - of(TL, s)) / 2; }); }
    }
    return 0xFF000000;
  }

  // The pixels as they were given in, not multiplied with the alpha.
  bool picture(int w, int h, vector<u32>& out) {
    struct Step { int kind, bits, w; vector<u32> data; }; vector<Step> steps; int now = w, seen = 0;
    while (read(1)) {
      int k = read(2); if (seen & 1 << k || over) return false; seen |= 1 << k; Step s{k, 0, now, {}};
      if (k < 2) { s.bits = read(3) + 2; if (!pixels(parts(now, s.bits), parts(h, s.bits), false, s.data)) return false; }
      if (k == 3) { int n = read(8) + 1; if (!pixels(n, 1, false, s.data)) return false; for (int i = 1; i < n; i++) s.data[i] = add(s.data[i], s.data[i - 1]); s.bits = n > 16 ? 0 : n > 4 ? 1 : n > 2 ? 2 : 3; now = parts(now, s.bits); }
      steps.push_back(std::move(s));
    }
    if (!pixels(now, h, true, out)) return false;
    for (size_t i = steps.size(); i--;) {
      Step& s = steps[i]; int across = parts(s.w, s.bits);
      if (s.kind == 2) for (u32& c : out) { u32 g = c >> 8 & 255; c = (c & 0xFF00FF00) | (((c & 0xFF00FF) + (g << 16 | g)) & 0xFF00FF); }
      else if (s.kind == 1) { for (int y = 0; y < h; y++) for (int x = 0; x < s.w; x++) {
        u32 m = s.data[(size_t)(y >> s.bits) * across + (x >> s.bits)], &c = out[(size_t)y * s.w + x]; int g = (signed char)(c >> 8), r = c >> 16 & 255, b = c & 255;
        r = (r + ((signed char)m * g >> 5)) & 255; b = (b + ((signed char)(m >> 8) * g >> 5) + ((signed char)(m >> 16) * (signed char)r >> 5)) & 255; c = (c & 0xFF00FF00) | r << 16 | b; } }
      else if (s.kind == 0) { u32* p = out.data(); for (int y = 0; y < h; y++) for (int x = 0; x < s.w; x++, p++) *p = add(*p, !y ? (x ? p[-1] : 0xFF000000) : !x ? p[-s.w] : guess(s.data[(size_t)(y >> s.bits) * across + (x >> s.bits)] >> 8 & 15, p, s.w)); }
      else { int per = 1 << s.bits, each = 8 >> s.bits; vector<u32> wide((size_t)s.w * h); for (int y = 0; y < h; y++) for (int x = 0; x < s.w; x++) { u32 k = out[(size_t)y * across + (x >> s.bits)] >> 8 & 255; k = k >> (x & (per - 1)) * each & ((1 << each) - 1); wide[(size_t)y * s.w + x] = k < s.data.size() ? s.data[k] : 0; } out.swap(wide); }
    }
    return true;
  }
};

// --- lossy ------------------------------------------------------------------------------------

struct Bits { // the range coder
  const u8 *p = nullptr, *end = nullptr; u32 v = 0, range = 255; int have = 0, past = 0;
  void open(const u8* a, const u8* e) { p = a; end = e; v = 0; range = 255; have = 0; }
  void fill() { while (have <= 24) { u8 b = 0; if (p < end) b = *p++; else past++; v = v << 8 | b; have += 8; } }
  int get(int odds) {
    if (have < 16) fill();
    u32 split = 1 + ((range - 1) * odds >> 8), big = split << (have - 8); int bit = v >= big;
    if (bit) { v -= big; range -= split; } else range = split;
    while (range < 128) { range <<= 1; have--; }
    return bit;
  }
  int num(int n) { int x = 0; while (n--) x = x << 1 | get(128); return x; }
  int signedNum(int n) { int x = num(n); return get(128) ? -x : x; }
  int maybe(int n) { return get(128) ? signedNum(n) : 0; }
};

enum { DC, TM, VE, HE, RD, VR, LD, VL, HD, HU };
struct Lossy {
  const u8 *d, *end; int w = 0, h = 0, mw = 0, mh = 0, sy = 0, sc = 0; vector<u8> Y, U, V;
  Lossy(const u8* a, const u8* e) : d(a), end(e) {}
  struct Steps { int y[2], dc[2], uv[2]; };
  struct Trim { u8 limit = 0, inner = 0, hev = 0; bool in = false; };
  u8 odds[1056];

  int coeffs(Bits& b, int kind, int ctx, const int* q, int n, int16_t* out) {
    static const u8 BAND[17] = {0, 1, 2, 3, 6, 4, 5, 6, 6, 6, 6, 6, 6, 6, 6, 7, 0}, ZIG[16] = {0, 1, 4, 8, 5, 2, 3, 6, 9, 12, 13, 10, 7, 11, 14, 15};
    static const u8 C3[] = {173, 148, 140, 0}, C4[] = {176, 155, 140, 135, 0}, C5[] = {180, 157, 141, 134, 130, 0}, C6[] = {254, 254, 243, 230, 196, 177, 153, 140, 133, 130, 129, 0}; static const u8* const MORE[] = {C3, C4, C5, C6};
    const u8* base = odds + kind * 264; const u8* p = base + BAND[n] * 33 + ctx * 11;
    for (; n < 16; n++) {
      if (!b.get(p[0])) return n;
      while (!b.get(p[1])) { p = base + BAND[++n] * 33; if (n == 16) return 16; }
      const u8* next = base + BAND[n + 1] * 33; int v;
      if (!b.get(p[2])) { v = 1; p = next + 11; }
      else {
        if (!b.get(p[3])) v = !b.get(p[4]) ? 2 : 3 + b.get(p[5]);
        else if (!b.get(p[6])) { if (!b.get(p[7])) v = 5 + b.get(159); else { v = 7 + 2 * b.get(165); v += b.get(145); } }
        else { int hi = b.get(p[8]), k = 2 * hi + b.get(p[9 + hi]); v = 0; for (const u8* t = MORE[k]; *t; t++) v += v + b.get(*t); v += 3 + (8 << k); }
        p = next + 22;
      }
      if (b.get(128)) v = -v; out[ZIG[n]] = (int16_t)(v * q[n > 0]);
    }
    return 16;
  }
  static void spread(const int16_t* in, int16_t* out) { // the 16 middles of a block
    int t[16]; for (int i = 0; i < 4; i++) { int a = in[i] + in[12 + i], b = in[4 + i] + in[8 + i], c = in[4 + i] - in[8 + i], e = in[i] - in[12 + i]; t[i] = a + b; t[8 + i] = a - b; t[4 + i] = e + c; t[12 + i] = e - c; }
    for (int i = 0; i < 4; i++) { int* r = t + i * 4; int m = r[0] + 3, a = m + r[3], b = r[1] + r[2], c = r[1] - r[2], e = m - r[3]; out[i * 64] = int16_t((a + b) >> 3); out[i * 64 + 16] = int16_t((e + c) >> 3); out[i * 64 + 32] = int16_t((a - b) >> 3); out[i * 64 + 48] = int16_t((e - c) >> 3); }
  }
  static void addBlock(const int16_t* in, u8* to, int s) {
    auto one = [](int a) { return (a * 20091 >> 16) + a; }; auto two = [](int a) { return a * 35468 >> 16; }; int t[16], *k = t;
    for (int i = 0; i < 4; i++, in++, k += 4) { int a = in[0] + in[8], b = in[0] - in[8], c = two(in[4]) - one(in[12]), e = one(in[4]) + two(in[12]); k[0] = a + e; k[1] = b + c; k[2] = b - c; k[3] = a - e; }
    k = t; for (int i = 0; i < 4; i++, k++, to += s) { int m = k[0] + 4, a = m + k[8], b = m - k[8], c = two(k[4]) - one(k[12]), e = one(k[4]) + two(k[12]); to[0] = (u8)clamp8(to[0] + ((a + e) >> 3)); to[1] = (u8)clamp8(to[1] + ((b + c) >> 3)); to[2] = (u8)clamp8(to[2] + ((b - c) >> 3)); to[3] = (u8)clamp8(to[3] + ((a - e) >> 3)); }
  }
  // A whole block from what is above and left of it. All planes have one more
  // row and column, filled as the format wants it.
  static void whole(int mode, u8* p, int s, int n, bool top, bool left) {
    if (mode == DC) { int sum = 0, k = 0; if (top) { for (int i = 0; i < n; i++) sum += p[i - s]; k += n; } if (left) { for (int i = 0; i < n; i++) sum += p[i * s - 1]; k += n; } int v = k ? (sum + k / 2) / k : 128; for (int y = 0; y < n; y++) memset(p + y * s, v, n); }
    else if (mode == VE) for (int y = 0; y < n; y++) memcpy(p + y * s, p - s, n);
    else if (mode == HE) for (int y = 0; y < n; y++) memset(p + y * s, p[y * s - 1], n);
    else for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) p[y * s + x] = (u8)clamp8(p[y * s - 1] + p[x - s] - p[-s - 1]);
  }
  static void small(int mode, u8* p, int s, const u8* tr) {
    int X = p[-s - 1], A = p[-s], B = p[1 - s], C = p[2 - s], D = p[3 - s], E = tr[0], F = tr[1], G = tr[2], H = tr[3], I = p[-1], J = p[s - 1], K = p[2 * s - 1], L = p[3 * s - 1];
    auto a3 = [](int a, int b, int c) { return (u8)((a + 2 * b + c + 2) >> 2); }; auto a2 = [](int a, int b) { return (u8)((a + b + 1) >> 1); };
    auto at = [&](int x, int y) -> u8& { return p[y * s + x]; };
    switch (mode) {
      case DC: { int v = (A + B + C + D + I + J + K + L + 4) >> 3; for (int y = 0; y < 4; y++) memset(p + y * s, v, 4); break; }
      case TM: whole(TM, p, s, 4, true, true); break;
      case VE: { u8 v[4] = {a3(X, A, B), a3(A, B, C), a3(B, C, D), a3(C, D, E)}; for (int y = 0; y < 4; y++) memcpy(p + y * s, v, 4); break; }
      case HE: { u8 v[4] = {a3(X, I, J), a3(I, J, K), a3(J, K, L), a3(K, L, L)}; for (int y = 0; y < 4; y++) memset(p + y * s, v[y], 4); break; }
      case RD: { u8 v[7] = {a3(J, K, L), a3(I, J, K), a3(X, I, J), a3(A, X, I), a3(B, A, X), a3(C, B, A), a3(D, C, B)}; for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) at(x, y) = v[3 - y + x]; break; }
      case LD: { u8 v[7] = {a3(A, B, C), a3(B, C, D), a3(C, D, E), a3(D, E, F), a3(E, F, G), a3(F, G, H), a3(G, H, H)}; for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) at(x, y) = v[x + y]; break; }
      case VR: at(0, 0) = at(1, 2) = a2(X, A); at(1, 0) = at(2, 2) = a2(A, B); at(2, 0) = at(3, 2) = a2(B, C); at(3, 0) = a2(C, D); at(0, 3) = a3(K, J, I); at(0, 2) = a3(J, I, X); at(0, 1) = at(1, 3) = a3(I, X, A); at(1, 1) = at(2, 3) = a3(X, A, B); at(2, 1) = at(3, 3) = a3(A, B, C); at(3, 1) = a3(B, C, D); break;
      case VL: at(0, 0) = a2(A, B); at(1, 0) = at(0, 2) = a2(B, C); at(2, 0) = at(1, 2) = a2(C, D); at(3, 0) = at(2, 2) = a2(D, E); at(0, 1) = a3(A, B, C); at(1, 1) = at(0, 3) = a3(B, C, D); at(2, 1) = at(1, 3) = a3(C, D, E); at(3, 1) = at(2, 3) = a3(D, E, F); at(3, 2) = a3(E, F, G); at(3, 3) = a3(F, G, H); break;
      case HU: at(0, 0) = a2(I, J); at(2, 0) = at(0, 1) = a2(J, K); at(2, 1) = at(0, 2) = a2(K, L); at(1, 0) = a3(I, J, K); at(3, 0) = at(1, 1) = a3(J, K, L); at(3, 1) = at(1, 2) = a3(K, L, L); at(3, 2) = at(2, 2) = at(0, 3) = at(1, 3) = at(2, 3) = at(3, 3) = (u8)L; break;
      case HD: at(0, 0) = at(2, 1) = a2(I, X); at(0, 1) = at(2, 2) = a2(J, I); at(0, 2) = at(2, 3) = a2(K, J); at(0, 3) = a2(L, K); at(3, 0) = a3(A, B, C); at(2, 0) = a3(X, A, B); at(1, 0) = at(3, 1) = a3(I, X, A); at(1, 1) = at(3, 2) = a3(J, I, X); at(1, 2) = at(3, 3) = a3(K, J, I); at(1, 3) = a3(L, K, J); break;
    }
  }

  // --- the edges between the blocks made soft
  static int s1(int v) { return v < -128 ? -128 : v > 127 ? 127 : v; }
  static int s2(int v) { return v < -16 ? -16 : v > 15 ? 15 : v; }
  static void edge(u8* p, int a, int b, int n, int limit, int inner, int hev, int kind) { // a: across the edge, b: along it; kind 0 simple, 1 outer, 2 inner
    limit = 2 * limit + 1;
    for (int i = 0; i < n; i++, p += b) {
      int p1 = p[-2 * a], p0 = p[-a], q0 = p[0], q1 = p[a]; if (4 * std::abs(p0 - q0) + std::abs(p1 - q1) > limit) continue;
      int p2 = 0, q2 = 0;
      if (kind) { int p3 = p[-4 * a], q3 = p[3 * a]; p2 = p[-3 * a]; q2 = p[2 * a]; if (std::abs(p3 - p2) > inner || std::abs(p2 - p1) > inner || std::abs(p1 - p0) > inner || std::abs(q3 - q2) > inner || std::abs(q2 - q1) > inner || std::abs(q1 - q0) > inner) continue; }
      if (!kind || std::abs(p1 - p0) > hev || std::abs(q1 - q0) > hev) { int v = 3 * (q0 - p0) + s1(p1 - q1); p[-a] = (u8)clamp8(p0 + s2((v + 3) >> 3)); p[0] = (u8)clamp8(q0 - s2((v + 4) >> 3)); }
      else if (kind == 1) { int v = s1(3 * (q0 - p0) + s1(p1 - q1)), x = (27 * v + 63) >> 7, y = (18 * v + 63) >> 7, z = (9 * v + 63) >> 7; p[-3 * a] = (u8)clamp8(p2 + z); p[-2 * a] = (u8)clamp8(p1 + y); p[-a] = (u8)clamp8(p0 + x); p[0] = (u8)clamp8(q0 - x); p[a] = (u8)clamp8(q1 - y); p[2 * a] = (u8)clamp8(q2 - z); }
      else { int v = 3 * (q0 - p0), x = s2((v + 4) >> 3), y = s2((v + 3) >> 3), z = (x + 1) >> 1; p[-2 * a] = (u8)clamp8(p1 + z); p[-a] = (u8)clamp8(p0 + y); p[0] = (u8)clamp8(q0 - x); p[a] = (u8)clamp8(q1 - z); }
    }
  }

  bool run() {
    if (end - d < 10 || d[0] & 1 || d[3] != 0x9D || d[4] != 1 || d[5] != 0x2A) return false;
    size_t first = le24(d) >> 5; w = (d[6] | d[7] << 8) & 0x3FFF; h = (d[8] | d[9] << 8) & 0x3FFF; const u8* at = d + 10; if (!w || !h || first > (size_t)(end - at)) return false;
    mw = (w + 15) >> 4; mh = (h + 15) >> 4; if ((size_t)mw * mh > 40000000 / 256) return false;
    Bits b; b.open(at, at + first); at += first; b.num(2);
    bool parts = b.get(128), map = false, absolute = false; int segQ[4] = {0}, segF[4] = {0}, segOdds[3] = {255, 255, 255};
    if (parts) { map = b.get(128); if (b.get(128)) { absolute = b.get(128); for (int& q : segQ) q = b.maybe(7); for (int& f : segF) f = b.maybe(6); } if (map) for (int& o : segOdds) o = b.get(128) ? b.num(8) : 255; }
    bool simple = b.get(128); int level = b.num(6), sharp = b.num(3), refLevel = 0, smallLevel = 0;
    bool deltas = b.get(128); if (deltas && b.get(128)) { for (int i = 0; i < 4; i++) if (b.get(128)) { int v = b.signedNum(6); if (!i) refLevel = v; } for (int i = 0; i < 4; i++) if (b.get(128)) { int v = b.signedNum(6); if (!i) smallLevel = v; } }
    int lanes = 1 << b.num(2); vector<Bits> data(lanes); if (end - at < 3 * (lanes - 1)) return false;
    const u8* sizes = at; at += 3 * (lanes - 1); for (int i = 0; i < lanes; i++) { size_t n = i == lanes - 1 ? end - at : std::min<size_t>(le24(sizes + 3 * i), end - at); data[i].open(at, at + n); at += n; }
    int q = b.num(7), y1 = b.maybe(4), y2d = b.maybe(4), y2a = b.maybe(4), ud = b.maybe(4), ua = b.maybe(4); Steps steps[4]; auto lim = [](int v, int m = 127) { return v < 0 ? 0 : v > m ? m : v; };
    for (int i = 0; i < 4; i++) { int k = parts ? segQ[i] + (absolute ? 0 : q) : q; steps[i] = {{DC_STEPS[lim(k + y1)], AC_STEPS[lim(k)]}, {DC_STEPS[lim(k + y2d)] * 2, std::max(8, AC_STEPS[lim(k + y2a)] * 155 / 100)}, {DC_STEPS[lim(k + ud, 117)], AC_STEPS[lim(k + ua)]}}; }
    b.get(128); memcpy(odds, FIRST_ODDS, 1056); for (int i = 0; i < 1056; i++) if (b.get(CHANGE_ODDS[i])) odds[i] = (u8)b.num(8);
    bool skips = b.get(128); int skipOdds = skips ? b.num(8) : 0;

    sy = mw * 16 + 1; sc = mw * 8 + 1; Y.assign((size_t)sy * (mh * 16 + 1), 0); U.assign((size_t)sc * (mh * 8 + 1), 0); V = U;
    for (auto p : {&Y, &U, &V}) { int s = p == &Y ? sy : sc; memset(p->data(), 127, s); for (size_t i = s; i < p->size(); i += s) (*p)[i] = 129; }
    vector<u8> aboveMode(mw * 4, DC), aboveNz(mw * 9, 0), flat((size_t)mw * mh); vector<Trim> trims((size_t)mw * mh);
    for (int my = 0; my < mh; my++) {
      Bits& c = data[my & (lanes - 1)]; u8 leftMode[4] = {0}, leftNz[9] = {0};
      if (b.past > 64 || c.past > 64) break; // the file ends early: what there is
      for (int mx = 0; mx < mw; mx++) {
        int seg = 0; if (map) seg = !b.get(segOdds[0]) ? b.get(segOdds[1]) : 2 + b.get(segOdds[2]);
        bool skip = skips && b.get(skipOdds), four = !b.get(145); u8 modes[16]; int mode = 0; u8* am = &aboveMode[mx * 4];
        if (!four) { mode = b.get(156) ? (b.get(128) ? TM : HE) : (b.get(163) ? VE : DC); memset(am, mode, 4); memset(leftMode, mode, 4); }
        else for (int i = 0; i < 16; i++) { const u8* o = SMALL_ODDS + am[i & 3] * 90 + leftMode[i >> 2] * 9;
          int m = !b.get(o[0]) ? DC : !b.get(o[1]) ? TM : !b.get(o[2]) ? VE : !b.get(o[3]) ? (!b.get(o[4]) ? HE : !b.get(o[5]) ? RD : VR) : !b.get(o[6]) ? LD : !b.get(o[7]) ? VL : !b.get(o[8]) ? HD : HU; modes[i] = am[i & 3] = leftMode[i >> 2] = (u8)m; }
        int uv = !b.get(142) ? DC : !b.get(114) ? VE : b.get(183) ? TM : HE;

        int16_t k[25 * 16]; memset(k, 0, sizeof k); bool any = false; u8* an = &aboveNz[mx * 9]; const Steps& st = steps[seg]; bool filled[24] = {false};
        if (skip) { memset(an, 0, 8); memset(leftNz, 0, 8); if (!four) an[8] = leftNz[8] = 0; }
        else {
          int kind = 3, from = 0; if (!four) { int16_t m[16] = {0}; int n = coeffs(c, 1, an[8] + leftNz[8], st.dc, 0, m); an[8] = leftNz[8] = n > 0; spread(m, k); kind = 0; from = 1; }
          for (int i = 0; i < 16; i++) { int n = coeffs(c, kind, an[i & 3] + leftNz[i >> 2], st.y, from, k + i * 16); an[i & 3] = leftNz[i >> 2] = n > from; filled[i] = n > 1 || k[i * 16]; any |= filled[i]; }
          for (int i = 0; i < 8; i++) { int x = 4 + (i >> 2) * 2 + (i & 1), y = 4 + (i >> 2) * 2 + (i >> 1 & 1); int n = coeffs(c, 2, an[x] + leftNz[y], st.uv, 0, k + (16 + i) * 16); an[x] = leftNz[y] = n > 0; filled[16 + i] = n > 0; any |= n > 1 || k[(16 + i) * 16]; }
        }

        u8* y = &Y[(size_t)sy * (my * 16 + 1) + mx * 16 + 1];
        if (four) {
          u8 tr[4]; if (!my) memset(tr, 127, 4); else if (mx == mw - 1) memset(tr, y[15 - sy], 4); else memcpy(tr, y + 16 - sy, 4);
          for (int i = 0; i < 16; i++) { u8* p = y + (i >> 2) * 4 * sy + (i & 3) * 4; small(modes[i], p, sy, (i & 3) == 3 ? tr : p + 4 - sy); if (filled[i]) addBlock(k + i * 16, p, sy); }
        } else { whole(mode, y, sy, 16, my > 0, mx > 0); for (int i = 0; i < 16; i++) if (filled[i]) addBlock(k + i * 16, y + (i >> 2) * 4 * sy + (i & 3) * 4, sy); }
        for (int pl = 0; pl < 2; pl++) { u8* p = &(pl ? V : U)[(size_t)sc * (my * 8 + 1) + mx * 8 + 1]; whole(uv, p, sc, 8, my > 0, mx > 0); for (int i = 0; i < 4; i++) if (filled[16 + pl * 4 + i]) addBlock(k + (16 + pl * 4 + i) * 16, p + (i >> 1) * 4 * sc + (i & 1) * 4, sc); }

        int l = parts ? segF[seg] + (absolute ? 0 : level) : level; if (deltas) { l += refLevel; if (four) l += smallLevel; } l = lim(l, 63);
        Trim& t = trims[(size_t)my * mw + mx]; if (level && l) { int in = l; if (sharp) { in >>= sharp > 4 ? 2 : 1; in = std::min(in, 9 - sharp); } in = std::max(in, 1); t.inner = (u8)in; t.limit = (u8)(2 * l + in); t.hev = l >= 40 ? 2 : l >= 15 ? 1 : 0; t.in = four || any; }
      }
    }
    for (int my = 0; my < mh; my++) for (int mx = 0; mx < mw; mx++) {
      const Trim& t = trims[(size_t)my * mw + mx]; if (!t.limit) continue; u8* y = &Y[(size_t)sy * (my * 16 + 1) + mx * 16 + 1]; u8* uv[2] = {&U[(size_t)sc * (my * 8 + 1) + mx * 8 + 1], &V[(size_t)sc * (my * 8 + 1) + mx * 8 + 1]};
      int out = simple ? 0 : 1, in = simple ? 0 : 2;
      if (mx) { edge(y, 1, sy, 16, t.limit + 4, t.inner, t.hev, out); if (!simple) for (u8* p : uv) edge(p, 1, sc, 8, t.limit + 4, t.inner, t.hev, 1); }
      if (t.in) { for (int i = 4; i < 16; i += 4) edge(y + i, 1, sy, 16, t.limit, t.inner, t.hev, in); if (!simple) for (u8* p : uv) edge(p + 4, 1, sc, 8, t.limit, t.inner, t.hev, 2); }
      if (my) { edge(y, sy, 1, 16, t.limit + 4, t.inner, t.hev, out); if (!simple) for (u8* p : uv) edge(p, sc, 1, 8, t.limit + 4, t.inner, t.hev, 1); }
      if (t.in) { for (int i = 4; i < 16; i += 4) edge(y + i * sy, sy, 1, 16, t.limit, t.inner, t.hev, in); if (!simple) for (u8* p : uv) edge(p + 4 * sc, sc, 1, 8, t.limit, t.inner, t.hev, 2); }
    }
    return true;
  }
  static u32 color(int y, int u, int v) {
    auto hi = [](int a, int k) { return a * k >> 8; }; auto cut = [](int a) { return a < 0 ? 0 : a > 16383 ? 255 : a >> 6; };
    return rgb(cut(hi(y, 19077) + hi(v, 26149) - 14234), cut(hi(y, 19077) - hi(u, 6419) - hi(v, 13320) + 8708), cut(hi(y, 19077) + hi(u, 33050) - 17685));
  }
  void paint(vector<u32>& out) { // the half-size colors are made soft
    out.resize((size_t)w * h); int cw = (w + 1) / 2, ch = (h + 1) / 2;
    for (int y = 0; y < h; y++) {
      int near_ = y >> 1, far = std::min(ch - 1, std::max(0, y & 1 ? near_ + 1 : near_ - 1)); const u8 *l = &Y[(size_t)sy * (y + 1) + 1];
      const u8 *u0 = &U[(size_t)sc * (near_ + 1) + 1], *u1 = &U[(size_t)sc * (far + 1) + 1], *v0 = &V[(size_t)sc * (near_ + 1) + 1], *v1 = &V[(size_t)sc * (far + 1) + 1];
      for (int x = 0; x < w; x++) {
        int a = x >> 1, b = std::min(cw - 1, std::max(0, x & 1 ? a + 1 : a - 1)); bool rim = !x || (x == w - 1 && !(w & 1));
        auto soft = [&](const u8* n, const u8* f) { if (rim) return (3 * n[a] + f[a] + 2) >> 2; int diag = (n[a] + f[a] + n[b] + f[b] + 8 + 2 * (n[b] + f[a])) >> 3; return (diag + n[a]) >> 1; };
        out[(size_t)y * w + x] = color(l[x], soft(u0, u1), soft(v0, v1));
      }
    }
  }
};

bool alphaOver(const u8* p, const u8* end, int w, int h, vector<u32>& px) {
  if (end - p < 2) return false; int how = *p & 3, filter = *p >> 2 & 3; p++; size_t all = (size_t)w * h; vector<u8> a(all);
  if (how == 1) { Lossless l(p, end); vector<u32> g; if (!l.picture(w, h, g)) return false; for (size_t i = 0; i < all; i++) a[i] = u8(g[i] >> 8); }
  else if (!how && (size_t)(end - p) >= all) memcpy(a.data(), p, all); else return false;
  if (filter) for (int y = 0; y < h; y++) { u8 *r = &a[(size_t)y * w], *up = y ? r - w : nullptr; int left = up ? up[0] : 0; for (int x = 0; x < w; x++) { int g = !up || filter == 1 ? left : filter == 2 ? up[x] : clamp8(left + up[x] - up[x ? x - 1 : 0]); r[x] = u8(r[x] + g); left = r[x]; } }
  for (size_t i = 0; i < all; i++) px[i] = (px[i] & 0xFFFFFF) | (u32)a[i] << 24;
  return true;
}

// The parts of one picture, from `p` on.
bool still(const u8* p, const u8* end, int& w, int& h, vector<u32>& px) {
  const u8 *alpha = nullptr, *alphaEnd = nullptr;
  while (end - p >= 8) {
    size_t n = std::min<size_t>(le32(p + 4), end - p - 8); const u8 *a = p + 8, *e = a + n;
    if (!memcmp(p, "ALPH", 4)) { alpha = a; alphaEnd = e; }
    else if (!memcmp(p, "VP8 ", 4)) { Lossy l(a, e); if (!l.run()) return false; w = l.w; h = l.h; l.paint(px); if (alpha) alphaOver(alpha, alphaEnd, w, h, px); return true; }
    else if (!memcmp(p, "VP8L", 4)) {
      if (n < 5 || a[0] != 0x2F) return false; u32 v = le32(a + 1); w = (v & 0x3FFF) + 1; h = (v >> 14 & 0x3FFF) + 1; if (v >> 29 || (size_t)w * h > 40000000) return false;
      Lossless l(a + 5, e); if (!l.picture(w, h, px)) return false; if (!(v >> 28 & 1)) for (u32& c : px) c |= 0xFF000000; return true;
    }
    if (n + (n & 1) >= (size_t)(end - a)) break; p = a + n + (n & 1);
  }
  return false;
}
}
}

BitmapRef readWebp(const Bytes& d, string& problem) {
  using namespace webp; const u8 *p = d.data() + 12, *end = d.data() + d.size(); int w = 0, h = 0, W = 0, H = 0, fx = 0, fy = 0; vector<u32> px; problem = "broken WebP";
  if (end - p < 20) return nullptr;
  if (!memcmp(p, "VP8X", 4)) {
    W = le24(p + 12) + 1; H = le24(p + 15) + 1; bool moves = p[8] & 2; if (W > 16384 || H > 16384 || (size_t)W * H > 40000000) return nullptr;
    if (moves) for (;;) { size_t n = le32(p + 4); if (!memcmp(p, "ANMF", 4)) { if (end - p < 32) return nullptr; fx = le24(p + 8) * 2; fy = le24(p + 11) * 2; end = p + 8 + std::min<size_t>(n, end - p - 8); p += 24; break; } n += n & 1; if (n + 16 > (size_t)(end - p)) return nullptr; p += 8 + n; }
  }
  if (!still(p, end, w, h, px)) return nullptr;
  auto out = std::make_shared<Bitmap>(); if (!W || (W == w && H == h)) { out->w = w; out->h = h; out->px = std::move(px); }
  else { out->w = W; out->h = H; out->px.assign((size_t)W * H, 0); for (int y = 0; y < h && y + fy < H; y++) for (int x = 0; x < w && x + fx < W; x++) out->px[(size_t)(y + fy) * W + x + fx] = px[(size_t)y * w + x]; }
  out->solid = true; for (u32& c : out->px) { if (c >> 24 != 255) out->solid = false; c = premultiplied(c); }
  problem.clear(); return out;
}
