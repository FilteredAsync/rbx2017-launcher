#include "base/pack.h"

namespace pack {

// --- sums ------------------------------------------------------------------------------

u32 crc32(const void* data, size_t size, u32 before) {
  static u32 table[256];
  static std::once_flag once;
  std::call_once(once, [] { for (u32 i = 0; i < 256; i++) { u32 c = i; for (int k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320u ^ c >> 1 : c >> 1; table[i] = c; } });
  u32 c = ~before;
  for (const u8* p = (const u8*)data; size--; p++) c = table[(c ^ *p) & 255] ^ c >> 8;
  return ~c;
}
u32 adler32(const void* data, size_t size) {
  u32 a = 1, b = 0;
  const u8* p = (const u8*)data;
  while (size) { size_t n = std::min<size_t>(size, 5552); size -= n; while (n--) { a += *p++; b += a; } a %= 65521; b %= 65521; }
  return b << 16 | a;
}

// --- inflate -----------------------------------------------------------------------------

namespace {
struct Huff {
  u16 fast[512];      // length << 9 | symbol for codes of up to 9 bits
  u16 count[16], first[16], index[16], sorted[320];
  bool make(const u8* lengths, int n) {
    memset(count, 0, sizeof count); memset(fast, 0, sizeof fast);
    for (int i = 0; i < n; i++) count[lengths[i]]++;
    count[0] = 0;
    int code = 0, at = 0;
    int left = 1;
    for (int l = 1; l < 16; l++) { left = (left << 1) - count[l]; if (left < 0) return false; }
    for (int l = 1; l < 16; l++) { code = (code + count[l - 1]) << 1; first[l] = (u16)code; index[l] = (u16)at; at += count[l]; }
    u16 next[16];
    for (int l = 1; l < 16; l++) next[l] = first[l];
    for (int i = 0; i < n; i++) {
      int l = lengths[i];
      if (!l) continue;
      int c = next[l]++;
      sorted[index[l] + c - first[l]] = (u16)i;
      if (l <= 9) { int r = 0; for (int b = 0; b < l; b++) r |= (c >> b & 1) << (l - 1 - b); for (; r < 512; r += 1 << l) fast[r] = u16(l << 9 | i); }
    }
    return true;
  }
};
struct Bits {
  const u8* p; const u8* end;
  u64 hold = 0; int n = 0; bool over = false;
  void fill() { while (n <= 48) { if (p < end) hold |= (u64)*p++ << n; else if (n <= 0) { over = true; return; } else if (p >= end) { n += 8; pad += 8; continue; } n += 8; } }
  int pad = 0;
  u32 get(int k) { if (n < k) fill(); u32 v = (u32)(hold & ((1ull << k) - 1)); hold >>= k; n -= k; return v; }
  int symbol(const Huff& h) {
    if (n < 16) fill();
    u16 f = h.fast[hold & 511];
    if (f) { int l = f >> 9; hold >>= l; n -= l; return f & 511; }
    int code = 0;
    for (int l = 1; l < 16; l++) {
      code = code << 1 | (int)(hold >> (l - 1) & 1);
      if (h.count[l] && code - h.first[l] < h.count[l] && code >= h.first[l]) { hold >>= l; n -= l; return h.sorted[h.index[l] + code - h.first[l]]; }
    }
    return -1;
  }
  bool past() const { return over || n < pad; }
};
}

static bool inflateRaw(const u8* in, size_t size, Bytes& out, size_t most, size_t& used) {
  static const u16 LB[] = {3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258};
  static const u8 LE[] = {0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0};
  static const u16 DB[] = {1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577};
  static const u8 DE[] = {0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13};
  Bits b{in, in + size};
  Huff lit, dist;
  for (bool last = false; !last;) {
    last = b.get(1);
    int kind = b.get(2);
    if (b.past()) return false;
    if (kind == 0) {
      b.get(b.n & 7);
      u32 len = b.get(16), inv = b.get(16);
      if (b.past() || (len ^ 0xFFFF) != inv || out.size() + len > most) return false;
      while (len && b.n >= 8 && b.n > b.pad) { out.push_back((u8)b.get(8)); len--; }
      if ((size_t)(b.end - b.p) < len) return false;
      out.insert(out.end(), b.p, b.p + len); b.p += len;
      continue;
    }
    if (kind == 3) return false;
    u8 l[320];
    if (kind == 1) {
      for (int i = 0; i < 288; i++) l[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
      lit.make(l, 288);
      for (int i = 0; i < 30; i++) l[i] = 5;
      dist.make(l, 30);
    } else {
      static const u8 ORDER[] = {16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15};
      int hl = b.get(5) + 257, hd = b.get(5) + 1, hc = b.get(4) + 4;
      if (hl > 286 || hd > 30) return false;
      u8 cl[19] = {};
      for (int i = 0; i < hc; i++) cl[ORDER[i]] = (u8)b.get(3);
      Huff ch;
      if (!ch.make(cl, 19)) return false;
      for (int i = 0; i < hl + hd;) {
        int s = b.symbol(ch);
        if (s < 0 || b.past()) return false;
        if (s < 16) { l[i++] = (u8)s; continue; }
        int prev = 0, rep;
        if (s == 16) { if (!i) return false; prev = l[i - 1]; rep = 3 + b.get(2); } else rep = s == 17 ? 3 + b.get(3) : 11 + b.get(7);
        if (i + rep > hl + hd) return false;
        while (rep--) l[i++] = (u8)prev;
      }
      if (!lit.make(l, hl) || !dist.make(l + hl, hd)) return false;
    }
    for (;;) {
      int s = b.symbol(lit);
      if (s < 0 || b.past()) return false;
      if (s < 256) { if (out.size() >= most) return false; out.push_back((u8)s); continue; }
      if (s == 256) break;
      s -= 257;
      if (s >= 29) return false;
      size_t len = LB[s] + b.get(LE[s]);
      int d = b.symbol(dist);
      if (d < 0 || d >= 30) return false;
      size_t back = DB[d] + b.get(DE[d]);
      if (back > out.size() || out.size() + len > most || b.past()) return false;
      size_t at = out.size();
      out.resize(at + len);
      u8* to = &out[at]; const u8* from = to - back;
      while (len--) *to++ = *from++;
    }
  }
  used = (b.p - in) - std::max(0, (b.n - b.pad) / 8);
  return true;
}

bool inflate(const u8* in, size_t size, Bytes& out, Kind kind, size_t most, size_t* used) {
  out.clear();
  size_t at = 0, n = 0;
  if (kind == Kind::Zlib) { if (size < 2 || (in[0] & 15) != 8 || (in[0] << 8 | in[1]) % 31 || (in[1] & 32)) return false; at = 2; }
  if (kind == Kind::Gzip) {
    if (size < 18 || in[0] != 0x1F || in[1] != 0x8B || in[2] != 8) return false;
    int flags = in[3];
    at = 10;
    if (flags & 4) { if (at + 2 > size) return false; at += 2 + (in[at] | in[at + 1] << 8); }
    for (int f = 8; f <= 16; f <<= 1) if (flags & f) { while (at < size && in[at]) at++; at++; }
    if (flags & 2) at += 2;
    if (at >= size) return false;
    // The length at the end saves growing the buffer again and again.
    u32 whole; memcpy(&whole, in + size - 4, 4);
    if (whole <= most && whole < size * 1100ull) out.reserve(whole);
  }
  if (!inflateRaw(in + at, size - at, out, most, n)) return false;
  at += n;
  if (kind == Kind::Gzip) { if (at + 8 > size) return false; u32 c; memcpy(&c, in + at, 4); if (c != crc32(out.data(), out.size())) return false; at += 8; }
  if (used) *used = at;
  return true;
}

// --- deflate: matches found over chains, one set of codes made for each piece ------------------

namespace {
struct Put {
  Bytes& out; u64 hold = 0; int n = 0;
  void bits(u32 v, int k) { hold |= (u64)v << n; n += k; while (n >= 8) { out.push_back((u8)hold); hold >>= 8; n -= 8; } }
  void flush() { if (n > 0) { out.push_back((u8)hold); hold = 0; n = 0; } }
};
void codeLengths(const u32* freq, int n, int most, u8* len) {
  // Huffman's tree by repeated joining; too long codes are shortened by flattening the counts.
  vector<u32> f(freq, freq + n);
  for (;;) {
    vector<std::pair<u64, int>> heap;
    vector<int> up((size_t)n * 2, -1);
    for (int i = 0; i < n; i++) if (f[i]) heap.push_back({f[i], i});
    memset(len, 0, n);
    if (heap.empty()) return;
    if (heap.size() == 1) { len[heap[0].second] = 1; return; }
    auto more = [](auto& a, auto& b) { return a > b; };
    std::make_heap(heap.begin(), heap.end(), more);
    int next = n;
    while (heap.size() > 1) {
      std::pop_heap(heap.begin(), heap.end(), more); auto a = heap.back(); heap.pop_back();
      std::pop_heap(heap.begin(), heap.end(), more); auto b = heap.back(); heap.pop_back();
      up[a.second] = up[b.second] = next;
      heap.push_back({a.first + b.first, next++}); std::push_heap(heap.begin(), heap.end(), more);
    }
    int longest = 0;
    for (int i = 0; i < n; i++) if (f[i]) { int l = 0; for (int k = i; up[k] >= 0; k = up[k]) l++; len[i] = (u8)l; longest = std::max(longest, l); }
    if (longest <= most) return;
    for (auto& v : f) if (v) v = v / 4 + 1;
  }
}
void codesFor(const u8* len, int n, u16* code) {
  int count[16] = {}, next[16] = {};
  for (int i = 0; i < n; i++) count[len[i]]++;
  count[0] = 0;
  for (int l = 1, c = 0; l < 16; l++) { c = (c + count[l - 1]) << 1; next[l] = c; }
  for (int i = 0; i < n; i++) if (len[i]) { int c = next[len[i]]++, r = 0; for (int b = 0; b < len[i]; b++) r |= (c >> b & 1) << (len[i] - 1 - b); code[i] = (u16)r; }
}
}

Bytes deflate(const u8* in, size_t size, Kind kind) {
  Bytes out;
  out.reserve(size / 3 + 64);
  if (kind == Kind::Gzip) { const u8 h[] = {0x1F, 0x8B, 8, 0, 0, 0, 0, 0, 0, 0xFF}; out.insert(out.end(), h, h + 10); }
  if (kind == Kind::Zlib) { out.push_back(0x78); out.push_back(0x9C); }
  Put put{out};
  vector<int> head(1 << 15, -1), prev(1 << 15, -1);
  struct Token { u16 len, back; }; // back 0: a byte
  vector<Token> tokens;
  auto lenCode = [](int l, int& extra, int& bits) { static const u16 B[] = {3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258}; static const u8 E[] = {0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0}; int c = 28; while (B[c] > l) c--; extra = l - B[c]; bits = E[c]; return 257 + c; };
  auto backCode = [](int d, int& extra, int& bits) { d--; if (d < 4) { extra = bits = 0; return d; } int h = 31; while (!(d >> h & 1)) h--; bits = h - 1; extra = d & ((1 << bits) - 1); return h * 2 + (d >> (h - 1) & 1); };
  size_t at = 0;
  do {
    tokens.clear();
    while (at < size && tokens.size() < 32000) {
      int best = 0, back = 0;
      if (at + 3 < size) {
        u32 h = (in[at] | in[at + 1] << 8 | in[at + 2] << 16) * 0x9E3779B1u >> 17;
        int k = head[h], tries = 24;
        int most = (int)std::min<size_t>(258, size - at);
        while (k >= 0 && (size_t)k + 32768 > at && tries--) {
          if (in[k + best] == in[at + best]) { int l = 0; while (l < most && in[k + l] == in[at + l]) l++; if (l > best) { best = l; back = (int)(at - k); if (l == most) break; } }
          int p = prev[k & 32767];
          if (p >= k) break;
          k = p;
        }
      }
      if (best < 4) best = 1;
      tokens.push_back({(u16)(best == 1 ? in[at] : best), (u16)(best == 1 ? 0 : back)});
      for (int i = 0; i < best; i++, at++) if (at + 3 < size) { u32 h = (in[at] | in[at + 1] << 8 | in[at + 2] << 16) * 0x9E3779B1u >> 17; prev[at & 32767] = head[h]; head[h] = (int)at; }
    }
    u32 lf[286] = {}, df[30] = {};
    int e, b;
    for (auto& t : tokens) { if (!t.back) lf[t.len]++; else { lf[lenCode(t.len, e, b)]++; df[backCode(t.back, e, b)]++; } }
    lf[256] = 1;
    u8 ll[286], dl[30]; u16 lc[286], dc[30];
    codeLengths(lf, 286, 15, ll); codeLengths(df, 30, 15, dl);
    bool anyBack = false; for (u8 l : dl) anyBack |= l > 0;
    if (!anyBack) dl[0] = 1;
    codesFor(ll, 286, lc); codesFor(dl, 30, dc);
    put.bits(at >= size, 1); put.bits(2, 2);
    put.bits(286 - 257, 5); put.bits(29, 5); put.bits(15, 4);
    // The lengths are written one by one: each takes 4 or 5 bits.
    static const u8 ORDER[] = {16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15};
    u32 cf[19] = {}; u8 cl[19]; u16 cc[19];
    for (u8 l : ll) cf[l]++;
    for (u8 l : dl) cf[l]++;
    codeLengths(cf, 19, 7, cl); codesFor(cl, 19, cc);
    for (u8 o : ORDER) put.bits(cl[o], 3);
    for (u8 l : ll) put.bits(cc[l], cl[l]);
    for (u8 l : dl) put.bits(cc[l], cl[l]);
    for (auto& t : tokens) {
      if (!t.back) { put.bits(lc[t.len], ll[t.len]); continue; }
      int c = lenCode(t.len, e, b); put.bits(lc[c], ll[c]); put.bits(e, b);
      c = backCode(t.back, e, b); put.bits(dc[c], dl[c]); put.bits(e, b);
    }
    put.bits(lc[256], ll[256]);
  } while (at < size);
  put.flush();
  auto le = [&](u32 v) { for (int i = 0; i < 4; i++) out.push_back(u8(v >> (i * 8))); };
  if (kind == Kind::Gzip) { le(crc32(in, size)); le((u32)size); }
  if (kind == Kind::Zlib) { u32 a = adler32(in, size); for (int i = 3; i >= 0; i--) out.push_back(u8(a >> (i * 8))); }
  return out;
}

// --- zstd (RFC 8878) -----------------------------------------------------------------------

namespace {
int topBit(u32 v) { int n = -1; while (v) { v >>= 1; n++; } return n; }

struct Back { // bits read from the end to the start
  const u8* p; i64 at; bool bad = false;
  Back(const u8* data, size_t size) : p(data), at(0) {
    if (!size || !data[size - 1]) { bad = true; return; }
    at = (i64)size * 8 - 8 + topBit(data[size - 1]);
  }
  // The next k bits, zeros once there are no more.
  u32 peek(int k) const {
    i64 from = at - k;
    u64 v = 0;
    i64 byte = from >> 3; int shift = (int)(from & 7);
    for (int i = 0; i < 5; i++) { i64 b = byte + i; if (b >= 0 && b * 8 < at) v |= (u64)p[b] << (i * 8); }
    return (u32)(v >> shift & ((1ull << k) - 1));
  }
  u32 get(int k) { if (!k) return 0; u32 v = k > 25 ? 0 : peek(k); if (k > 25) { u32 hi = peek(k - 16); at -= k - 16; u32 lo = peek(16); at -= 16; return hi << 16 | lo; } at -= k; return v; }
};

struct Fse {
  int log = 0; bool ready = false;
  struct Cell { u8 symbol, bits; u16 base; };
  vector<Cell> t;
  void single(u8 s) { log = 0; t.assign(1, {s, 0, 0}); ready = true; }
  bool make(const int16_t* prob, int n, int lg) {
    log = lg; int size = 1 << lg, high = size;
    t.assign(size, {0, 0, 0});
    u16 next[64] = {};
    for (int s = 0; s < n; s++) if (prob[s] == -1) { if (high <= 0) return false; t[--high].symbol = (u8)s; next[s] = 1; }
    int step = (size >> 1) + (size >> 3) + 3, pos = 0;
    for (int s = 0; s < n; s++) if (prob[s] > 0) { next[s] = prob[s]; for (int i = 0; i < prob[s]; i++) { t[pos].symbol = (u8)s; do pos = (pos + step) & (size - 1); while (pos >= high); } }
    if (pos) return false;
    for (auto& c : t) { int v = next[c.symbol]++; c.bits = u8(lg - topBit(v)); c.base = u16((v << c.bits) - size); }
    return ready = true;
  }
  // -> how many bytes the description took, 0 when it is broken
  size_t read(const u8* p, size_t size, int mostLog, int mostSymbols) {
    size_t bit = 0;
    auto peek = [&](int k) { u32 v = 0; for (int i = 0; i < k; i++) { size_t b = bit + i; if (b / 8 < size) v |= (p[b / 8] >> (b % 8) & 1) << i; } return v; };
    int lg = peek(4) + 5; bit = 4;
    if (lg > mostLog) return 0;
    int left = 1 << lg, n = 0; int16_t prob[64] = {};
    while (left > 0 && n < mostSymbols) {
      int k = topBit(left + 1) + 1; int v = peek(k);
      int low = (1 << (k - 1)) - 1, edge = (1 << k) - 1 - (left + 1);
      if ((v & low) < edge) { bit += k - 1; v &= low; } else { bit += k; if (v > low) v -= edge; }
      int pr = v - 1;
      left -= pr < 0 ? -pr : pr;
      prob[n++] = (int16_t)pr;
      if (!pr) for (;;) { int r = peek(2); bit += 2; for (int i = 0; i < r && n < mostSymbols; i++) prob[n++] = 0; if (r != 3) break; }
    }
    if (left || bit > size * 8 || !make(prob, n, lg)) return 0;
    return (bit + 7) / 8;
  }
};

const u32 LL_BASE[36] = {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536};
const u8 LL_BITS[36] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16};
const u32 ML_BASE[53] = {3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051, 4099, 8195, 16387, 32771, 65539};
const u8 ML_BITS[53] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16};
const int16_t LL_USUAL[36] = {4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1};
const int16_t ML_USUAL[53] = {1, 4, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1};
const int16_t OF_USUAL[29] = {1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1};

class Zstd {
 public:
  Zstd(const ReadFn& r, const WriteFn& w) : read_(r), write_(w) {}
  string problem;
  bool run() {
    u8 b[4];
    bool any = false;
    for (;;) {
      size_t n = read_(b, 4);
      if (n == 0) { if (!any) problem = "empty"; return any; }
      if (n != 4) return fail("cut off");
      u32 magic = b[0] | b[1] << 8 | b[2] << 16 | (u32)b[3] << 24;
      if ((magic & 0xFFFFFFF0) == 0x184D2A50) { // something else in between
        if (!need(b, 4)) return false;
        u32 size = b[0] | b[1] << 8 | b[2] << 16 | (u32)b[3] << 24;
        Bytes skip(65536);
        while (size) { u32 k = std::min<u32>(size, 65536); if (!need(skip.data(), k)) return false; size -= k; }
        continue;
      }
      if (magic != 0xFD2FB528) return fail("not a zstd file");
      if (!frame()) return false;
      any = true;
    }
  }
 private:
  const ReadFn& read_; const WriteFn& write_;
  Bytes win_; size_t at_ = 0, sent_ = 0, window_ = 0;
  Bytes in_, lit_;
  Fse ll_, of_, ml_;
  struct Cell { u8 symbol, bits; };
  vector<Cell> huff_; int huffBits_ = 0;
  u32 rep_[3];

  bool fail(const char* why) { if (problem.empty()) problem = why; return false; }
  bool need(u8* to, size_t n) { return read_(to, n) == n || fail("cut off"); }

  bool frame() {
    u8 b[14];
    if (!need(b, 1)) return false;
    int d = b[0], fcs = d >> 6; bool single = d & 32, sum = d & 4; int dict = d & 3;
    if (d & 8) return fail("unknown header");
    u64 window = 0;
    if (!single) { if (!need(b, 1)) return false; u64 base = 1ull << (10 + (b[0] >> 3)); window = base + base / 8 * (b[0] & 7); }
    int dn = dict == 3 ? 4 : dict;
    if (!need(b, dn)) return false;
    for (int i = 0; i < dn; i++) if (b[i]) return fail("needs a dictionary");
    int fn = fcs == 0 ? (single ? 1 : 0) : 1 << fcs;
    if (!need(b, fn)) return false;
    u64 size = 0;
    for (int i = 0; i < fn; i++) size |= (u64)b[i] << (i * 8);
    if (fn == 2) size += 256;
    if (single) window = size;
    if (window > (256u << 20)) return fail("window too large");
    window_ = std::max<size_t>((size_t)window, 1024);
    win_.resize(window_ + std::max<size_t>(window_ / 2, 1u << 20) + 131072);
    at_ = sent_ = 0;
    rep_[0] = 1; rep_[1] = 4; rep_[2] = 8;
    ll_.ready = of_.ready = ml_.ready = false; huffBits_ = 0;
    for (bool last = false; !last;) {
      if (!need(b, 3)) return false;
      u32 h = b[0] | b[1] << 8 | b[2] << 16; last = h & 1; int kind = h >> 1 & 3; u32 n = h >> 3;
      if (at_ + 131072 > win_.size()) { // make room: what the window still needs moves to the front
        if (!flush()) return false;
        size_t keep = std::min(at_, window_);
        memmove(win_.data(), win_.data() + at_ - keep, keep);
        at_ = sent_ = keep;
      }
      if (kind == 3 || (kind != 1 && n > 131072) || n > 131072) return fail("broken block");
      if (kind == 0) { if (!need(&win_[at_], n)) return false; at_ += n; }
      else if (kind == 1) { if (!need(b, 1)) return false; memset(&win_[at_], b[0], n); at_ += n; }
      else { in_.resize(n); if (!need(in_.data(), n)) return false; if (!block(in_.data(), n)) return fail("broken block"); }
    }
    if (sum && !need(b, 4)) return false;
    return flush();
  }
  bool flush() { bool ok = at_ == sent_ || write_(win_.data() + sent_, at_ - sent_); sent_ = at_; return ok || fail("could not be written"); }

  bool tree(const u8*& p, const u8* end) {
    if (p >= end) return false;
    int h = *p++; u8 w[256] = {}; int n = 0;
    if (h >= 128) {
      n = h - 127;
      if (end - p < (n + 1) / 2) return false;
      for (int i = 0; i < n; i++) w[i] = i & 1 ? p[i / 2] & 15 : p[i / 2] >> 4;
      p += (n + 1) / 2;
    } else {
      if (end - p < h) return false;
      Fse f; size_t took = f.read(p, h, 6, 16);
      if (!took || took >= (size_t)h) return false;
      Back b(p + took, h - took);
      if (b.bad) return false;
      u32 s[2] = {b.get(f.log), b.get(f.log)};
      for (int k = 0;; k ^= 1) {
        if (n >= 255) return false;
        auto& c = f.t[s[k]]; w[n++] = c.symbol;
        if (b.at < c.bits) { if (n >= 255) return false; w[n++] = f.t[s[k ^ 1]].symbol; break; }
        s[k] = c.base + b.get(c.bits);
      }
      p += h;
    }
    u32 sum = 0;
    for (int i = 0; i < n; i++) { if (w[i] > 12) return false; if (w[i]) sum += 1u << (w[i] - 1); }
    if (!sum) return false;
    int bits = topBit(sum) + 1; u32 rest = (1u << bits) - sum;
    if (bits > 12 || (rest & (rest - 1))) return false;
    w[n++] = (u8)(topBit(rest) + 1);
    huffBits_ = bits; huff_.assign((size_t)1 << bits, {0, 0});
    u32 at = 0;
    for (int k = 1; k <= bits; k++) for (int i = 0; i < n; i++) if (w[i] == k) { u32 len = 1u << (k - 1); if (at + len > huff_.size()) return false; for (u32 j = 0; j < len; j++) huff_[at + j] = {(u8)i, (u8)(bits + 1 - k)}; at += len; }
    return at == huff_.size();
  }
  bool stream(const u8* p, size_t size, u8* to, size_t n) {
    Back b(p, size);
    if (b.bad) return false;
    // 64 bits at a time while there are enough of them.
    while (n) {
      if (b.at >= 64) {
        i64 from = b.at - 57; u64 v; memcpy(&v, p + (from >> 3), 8); v >>= from & 7; int have = 57;
        while (n && have >= huffBits_) { auto& c = huff_[(size_t)(v >> (have - huffBits_)) & (((size_t)1 << huffBits_) - 1)]; *to++ = c.symbol; have -= c.bits; b.at -= c.bits; n--; }
        continue;
      }
      auto& c = huff_[b.peek(huffBits_)];
      *to++ = c.symbol; b.at -= c.bits; n--;
      if (b.at < 0) return false;
    }
    return b.at == 0;
  }

  bool table(Fse& f, int mode, const u8*& p, const u8* end, const int16_t* usual, int usualN, int usualLog, int mostLog, int most) {
    if (mode == 0) return f.make(usual, usualN, usualLog);
    if (mode == 1) { if (p >= end || *p >= most) return false; f.single(*p++); return true; }
    if (mode == 2) { size_t n = f.read(p, end - p, mostLog, most); p += n; return n > 0; }
    return f.ready;
  }

  bool block(const u8* p, size_t size) {
    const u8* end = p + size;
    if (size < 2) return false;
    int kind = p[0] & 3, sf = p[0] >> 2 & 3;
    size_t n = 0, packed = 0; int streams = 1;
    if (kind < 2) {
      if (!(sf & 1)) { n = p[0] >> 3; p += 1; }
      else if (sf == 1) { n = (p[0] | p[1] << 8) >> 4; p += 2; }
      else { if (size < 3) return false; n = (p[0] | p[1] << 8 | p[2] << 16) >> 4; p += 3; }
      if (n > 131072) return false;
      lit_.resize(n);
      if (kind == 0) { if ((size_t)(end - p) < n) return false; if (n) memcpy(lit_.data(), p, n); p += n; }
      else { if (p >= end) return false; if (n) memset(lit_.data(), *p, n); p++; }
    } else {
      int bytes = sf < 2 ? 3 : sf == 2 ? 4 : 5, bits = sf < 2 ? 10 : sf == 2 ? 14 : 18;
      if (size < (size_t)bytes) return false;
      u64 v = 0; for (int i = 0; i < bytes; i++) v |= (u64)p[i] << (i * 8);
      n = v >> 4 & ((1u << bits) - 1); packed = v >> (4 + bits) & ((1u << bits) - 1);
      streams = sf ? 4 : 1; p += bytes;
      if (n > 131072 || (size_t)(end - p) < packed) return false;
      const u8* q = p; const u8* stop = p + packed; p += packed;
      if (kind == 2) { if (!tree(q, stop)) return false; } else if (!huffBits_) return false;
      lit_.resize(n);
      if (streams == 1) { if (!stream(q, stop - q, lit_.data(), n)) return false; }
      else {
        if (stop - q < 6) return false;
        size_t a = q[0] | q[1] << 8, b = q[2] | q[3] << 8, c = q[4] | q[5] << 8, each = (n + 3) / 4; q += 6;
        if ((size_t)(stop - q) < a + b + c || each * 3 > n) return false;
        size_t d = stop - q - a - b - c; u8* to = lit_.data();
        if (!stream(q, a, to, each) || !stream(q + a, b, to + each, each) || !stream(q + a + b, c, to + each * 2, each) || !stream(q + a + b + c, d, to + each * 3, n - each * 3)) return false;
      }
    }
    if (p >= end) return false;
    size_t count = *p++;
    if (count >= 128) { if (count < 255) { if (p >= end) return false; count = ((count - 128) << 8) + *p++; } else { if (end - p < 2) return false; count = p[0] + (p[1] << 8) + 0x7F00; p += 2; } }
    const u8* lit = lit_.data(); const u8* litEnd = lit + lit_.size();
    size_t limit = at_ + 131072;
    if (count) {
      if (p >= end) return false;
      int modes = *p++;
      if (modes & 3) return false;
      if (!table(ll_, modes >> 6, p, end, LL_USUAL, 36, 6, 9, 36) || !table(of_, modes >> 4 & 3, p, end, OF_USUAL, 29, 5, 8, 32) || !table(ml_, modes >> 2 & 3, p, end, ML_USUAL, 53, 6, 9, 53)) return false;
      Back b(p, end - p);
      if (b.bad) return false;
      u32 sl = b.get(ll_.log), so = b.get(of_.log), sm = b.get(ml_.log);
      for (size_t i = 0; i < count; i++) {
        if (b.at < 0) return false;
        auto& cl = ll_.t[sl]; auto& co = of_.t[so]; auto& cm = ml_.t[sm];
        u32 v = (1u << co.symbol) + b.get(co.symbol);
        size_t mlen = ML_BASE[cm.symbol] + b.get(ML_BITS[cm.symbol]), llen = LL_BASE[cl.symbol] + b.get(LL_BITS[cl.symbol]);
        size_t back;
        if (v > 3) { back = v - 3; rep_[2] = rep_[1]; rep_[1] = rep_[0]; rep_[0] = (u32)back; }
        else {
          int k = v + (llen == 0);
          if (k == 1) back = rep_[0];
          else { back = k == 2 ? rep_[1] : k == 3 ? rep_[2] : rep_[0] - 1; if (!back) return false; if (k > 2) rep_[2] = rep_[1]; rep_[1] = rep_[0]; rep_[0] = (u32)back; }
        }
        if (i + 1 < count) { sl = cl.base + b.get(cl.bits); sm = cm.base + b.get(cm.bits); so = co.base + b.get(co.bits); }
        if (llen > (size_t)(litEnd - lit) || at_ + llen + mlen > limit || back > at_ + llen) return false;
        u8* to = &win_[at_];
        memcpy(to, lit, llen); lit += llen; to += llen;
        const u8* from = to - back;
        if (back >= mlen) memcpy(to, from, mlen); else for (size_t k = 0; k < mlen; k++) to[k] = from[k];
        at_ += llen + mlen;
      }
      if (b.at != 0) return false;
    }
    size_t rest = litEnd - lit;
    if (at_ + rest > limit) return false;
    if (rest) memcpy(&win_[at_], lit, rest);
    at_ += rest;
    return true;
  }
};
}

bool unzstd(const ReadFn& read, const WriteFn& write, string& problem) { Zstd z(read, write); bool ok = z.run(); problem = z.problem; return ok; }

// --- tar -------------------------------------------------------------------------------

bool Untar::header() {
  bool zero = true;
  for (u8 b : head_) if (b) { zero = false; break; }
  if (zero) { kind_ = 0; left_ = pad_ = 0; return true; }
  u32 sum = 0, want = 0;
  for (int i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : head_[i];
  for (int i = 148; i < 156; i++) if (head_[i] >= '0' && head_[i] <= '7') want = want * 8 + (head_[i] - '0');
  if (sum != want) { problem = "broken archive"; return false; }
  i64 size = 0;
  if (head_[124] & 0x80) { for (int i = 125; i < 136; i++) size = size << 8 | head_[i]; }
  else for (int i = 124; i < 136; i++) if (head_[i] >= '0' && head_[i] <= '7') size = size * 8 + (head_[i] - '0');
  auto field = [&](int at, int n) { const char* p = (const char*)head_ + at; return string(p, strnlen(p, n)); };
  string name = field(0, 100), prefix = memcmp(head_ + 257, "ustar\0", 6) == 0 ? field(345, 155) : "";
  if (!prefix.empty()) name = prefix + "/" + name;
  char type = (char)head_[156];
  left_ = size; pad_ = (512 - size % 512) % 512;
  if (type == 'L' || type == 'x') { kind_ = type == 'L' ? 2 : 3; extra_.clear(); if (size > 1 << 20) { problem = "broken archive"; return false; } return true; }
  if (!longName_.empty()) { name = longName_; longName_.clear(); }
  if (type == '0' || type == 0 || type == '7') { kind_ = 1; if (onFile && !onFile(name, size)) return false; if (!size && onEnd && !onEnd()) return false; return true; }
  kind_ = 4;
  return true;
}
bool Untar::feed(const u8* p, size_t n) {
  while (n) {
    if (left_ > 0) {
      size_t k = (size_t)std::min<i64>(left_, n);
      if (kind_ == 1 && onData && !onData(p, k)) return false;
      if (kind_ == 2 || kind_ == 3) extra_.append((const char*)p, k);
      left_ -= k; p += k; n -= k;
      if (!left_) {
        if (kind_ == 1 && onEnd && !onEnd()) return false;
        if (kind_ == 2) longName_ = extra_.c_str();
        if (kind_ == 3) { // "27 path=...\n"
          size_t at = 0;
          while (at < extra_.size()) {
            size_t sp = extra_.find(' ', at); if (sp == string::npos) break;
            long long len = toInt(string_view(extra_).substr(at, sp - at)); if (len <= 0 || at + len > extra_.size()) break;
            string line = extra_.substr(sp + 1, at + (size_t)len - sp - 2);
            if (starts(line, "path=")) longName_ = line.substr(5);
            at += (size_t)len;
          }
        }
      }
      continue;
    }
    if (pad_ > 0) { size_t k = (size_t)std::min<i64>(pad_, n); pad_ -= k; p += k; n -= k; continue; }
    size_t k = std::min(n, 512 - got_);
    memcpy(head_ + got_, p, k); got_ += k; p += k; n -= k;
    if (got_ == 512) { got_ = 0; if (!header()) { if (problem.empty()) problem = "stopped"; return false; } }
  }
  return true;
}
} // namespace pack

// --- SHA -------------------------------------------------------------------------------

static inline u32 ror(u32 v, int n) { return v >> n | v << (32 - n); }
static inline u64 ror64(u64 v, int n) { return v >> n | v << (64 - n); }

Sha256::Sha256() { static const u32 H[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19}; memcpy(h_, H, sizeof H); }
static const u32 K256[64] = {
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};
void Sha256::block(const u8* p) {
  u32 w[64];
  for (int i = 0; i < 16; i++) w[i] = (u32)p[i * 4] << 24 | p[i * 4 + 1] << 16 | p[i * 4 + 2] << 8 | p[i * 4 + 3];
  for (int i = 16; i < 64; i++) w[i] = w[i - 16] + (ror(w[i - 15], 7) ^ ror(w[i - 15], 18) ^ w[i - 15] >> 3) + w[i - 7] + (ror(w[i - 2], 17) ^ ror(w[i - 2], 19) ^ w[i - 2] >> 10);
  u32 a = h_[0], b = h_[1], c = h_[2], d = h_[3], e = h_[4], f = h_[5], g = h_[6], h = h_[7];
  for (int i = 0; i < 64; i++) {
    u32 t1 = h + (ror(e, 6) ^ ror(e, 11) ^ ror(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i];
    u32 t2 = (ror(a, 2) ^ ror(a, 13) ^ ror(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
    h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
  }
  h_[0] += a; h_[1] += b; h_[2] += c; h_[3] += d; h_[4] += e; h_[5] += f; h_[6] += g; h_[7] += h;
}
void Sha256::add(const void* data, size_t size) {
  const u8* p = (const u8*)data; all_ += size;
  if (n_) { size_t k = std::min(size, 64 - n_); memcpy(buf_ + n_, p, k); n_ += k; p += k; size -= k; if (n_ == 64) { block(buf_); n_ = 0; } }
  while (size >= 64) { block(p); p += 64; size -= 64; }
  if (size) { memcpy(buf_ + n_, p, size); n_ += size; }
}
void Sha256::done(u8 out[32]) {
  u64 bits = all_ * 8; u8 pad[72] = {0x80}; size_t k = (n_ < 56 ? 56 : 120) - n_;
  for (int i = 0; i < 8; i++) pad[k + i] = u8(bits >> (56 - i * 8));
  add(pad, k + 8);
  for (int i = 0; i < 32; i++) out[i] = u8(h_[i / 4] >> (24 - i % 4 * 8));
}
string Sha256::hex() { u8 o[32]; done(o); return ::hex(o, 32); }

static const u64 K512[80] = {
  0x428a2f98d728ae22ull, 0x7137449123ef65cdull, 0xb5c0fbcfec4d3b2full, 0xe9b5dba58189dbbcull, 0x3956c25bf348b538ull, 0x59f111f1b605d019ull, 0x923f82a4af194f9bull, 0xab1c5ed5da6d8118ull, 0xd807aa98a3030242ull, 0x12835b0145706fbeull, 0x243185be4ee4b28cull, 0x550c7dc3d5ffb4e2ull, 0x72be5d74f27b896full, 0x80deb1fe3b1696b1ull, 0x9bdc06a725c71235ull, 0xc19bf174cf692694ull,
  0xe49b69c19ef14ad2ull, 0xefbe4786384f25e3ull, 0x0fc19dc68b8cd5b5ull, 0x240ca1cc77ac9c65ull, 0x2de92c6f592b0275ull, 0x4a7484aa6ea6e483ull, 0x5cb0a9dcbd41fbd4ull, 0x76f988da831153b5ull, 0x983e5152ee66dfabull, 0xa831c66d2db43210ull, 0xb00327c898fb213full, 0xbf597fc7beef0ee4ull, 0xc6e00bf33da88fc2ull, 0xd5a79147930aa725ull, 0x06ca6351e003826full, 0x142929670a0e6e70ull,
  0x27b70a8546d22ffcull, 0x2e1b21385c26c926ull, 0x4d2c6dfc5ac42aedull, 0x53380d139d95b3dfull, 0x650a73548baf63deull, 0x766a0abb3c77b2a8ull, 0x81c2c92e47edaee6ull, 0x92722c851482353bull, 0xa2bfe8a14cf10364ull, 0xa81a664bbc423001ull, 0xc24b8b70d0f89791ull, 0xc76c51a30654be30ull, 0xd192e819d6ef5218ull, 0xd69906245565a910ull, 0xf40e35855771202aull, 0x106aa07032bbd1b8ull,
  0x19a4c116b8d2d0c8ull, 0x1e376c085141ab53ull, 0x2748774cdf8eeb99ull, 0x34b0bcb5e19b48a8ull, 0x391c0cb3c5c95a63ull, 0x4ed8aa4ae3418acbull, 0x5b9cca4f7763e373ull, 0x682e6ff3d6b2b8a3ull, 0x748f82ee5defb2fcull, 0x78a5636f43172f60ull, 0x84c87814a1f0ab72ull, 0x8cc702081a6439ecull, 0x90befffa23631e28ull, 0xa4506cebde82bde9ull, 0xbef9a3f7b2c67915ull, 0xc67178f2e372532bull,
  0xca273eceea26619cull, 0xd186b8c721c0c207ull, 0xeada7dd6cde0eb1eull, 0xf57d4f7fee6ed178ull, 0x06f067aa72176fbaull, 0x0a637dc5a2c898a6ull, 0x113f9804bef90daeull, 0x1b710b35131c471bull, 0x28db77f523047d84ull, 0x32caab7b40c72493ull, 0x3c9ebe0a15c9bebcull, 0x431d67c49c100d4cull, 0x4cc5d4becb3e42b6ull, 0x597f299cfc657e2aull, 0x5fcb6fab3ad6faecull, 0x6c44198c4a475817ull};
Sha512::Sha512() { static const u64 H[8] = {0x6a09e667f3bcc908ull, 0xbb67ae8584caa73bull, 0x3c6ef372fe94f82bull, 0xa54ff53a5f1d36f1ull, 0x510e527fade682d1ull, 0x9b05688c2b3e6c1full, 0x1f83d9abfb41bd6bull, 0x5be0cd19137e2179ull}; memcpy(h_, H, sizeof H); }
void Sha512::block(const u8* p) {
  u64 w[80];
  for (int i = 0; i < 16; i++) { w[i] = 0; for (int k = 0; k < 8; k++) w[i] = w[i] << 8 | p[i * 8 + k]; }
  for (int i = 16; i < 80; i++) w[i] = w[i - 16] + (ror64(w[i - 15], 1) ^ ror64(w[i - 15], 8) ^ w[i - 15] >> 7) + w[i - 7] + (ror64(w[i - 2], 19) ^ ror64(w[i - 2], 61) ^ w[i - 2] >> 6);
  u64 a = h_[0], b = h_[1], c = h_[2], d = h_[3], e = h_[4], f = h_[5], g = h_[6], h = h_[7];
  for (int i = 0; i < 80; i++) {
    u64 t1 = h + (ror64(e, 14) ^ ror64(e, 18) ^ ror64(e, 41)) + ((e & f) ^ (~e & g)) + K512[i] + w[i];
    u64 t2 = (ror64(a, 28) ^ ror64(a, 34) ^ ror64(a, 39)) + ((a & b) ^ (a & c) ^ (b & c));
    h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
  }
  h_[0] += a; h_[1] += b; h_[2] += c; h_[3] += d; h_[4] += e; h_[5] += f; h_[6] += g; h_[7] += h;
}
void Sha512::add(const void* data, size_t size) {
  const u8* p = (const u8*)data; all_ += size;
  while (size) { size_t k = std::min(size, 128 - n_); memcpy(buf_ + n_, p, k); n_ += k; p += k; size -= k; if (n_ == 128) { block(buf_); n_ = 0; } }
}
void Sha512::done(u8 out[64]) {
  u64 bits = all_ * 8; u8 pad[144] = {0x80}; size_t k = (n_ < 112 ? 112 : 240) - n_;
  for (int i = 0; i < 8; i++) pad[k + 8 + i] = u8(bits >> (56 - i * 8));
  add(pad, k + 16);
  for (int i = 0; i < 64; i++) out[i] = u8(h_[i / 8] >> (56 - i % 8 * 8));
}

string sha1(const void* data, size_t size) {
  u32 h[5] = {0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0};
  Bytes m((const u8*)data, (const u8*)data + size);
  m.push_back(0x80);
  while (m.size() % 64 != 56) m.push_back(0);
  for (int i = 7; i >= 0; i--) m.push_back(u8((u64)size * 8 >> (i * 8)));
  for (size_t at = 0; at < m.size(); at += 64) {
    u32 w[80];
    for (int i = 0; i < 16; i++) w[i] = (u32)m[at + i * 4] << 24 | m[at + i * 4 + 1] << 16 | m[at + i * 4 + 2] << 8 | m[at + i * 4 + 3];
    for (int i = 16; i < 80; i++) { u32 v = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = v << 1 | v >> 31; }
    u32 a = h[0], b = h[1], c = h[2], d = h[3], e = h[4];
    for (int i = 0; i < 80; i++) {
      u32 f = i < 20 ? (b & c) | (~b & d) : i < 40 || i >= 60 ? b ^ c ^ d : (b & c) | (b & d) | (c & d), k = i < 20 ? 0x5A827999 : i < 40 ? 0x6ED9EBA1 : i < 60 ? 0x8F1BBCDC : 0xCA62C1D6;
      u32 t = (a << 5 | a >> 27) + f + e + k + w[i]; e = d; d = c; c = b << 30 | b >> 2; b = a; a = t;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e;
  }
  string out(20, 0);
  for (int i = 0; i < 20; i++) out[i] = char(h[i / 4] >> (24 - i % 4 * 8));
  return out;
}
string sha256(const void* data, size_t size) { Sha256 s; s.add(data, size); return s.hex(); }

string sha256File(const string& path, const std::function<bool(i64)>& progress) {
  files::File f;
  if (!f.openRead(path)) return "";
  i64 size = f.size(), all = 0;
  Sha256 s; Bytes b(1 << 18);
  for (;;) { size_t n = f.read(b.data(), b.size()); if (!n) break; s.add(b.data(), n); all += n; if (progress && !progress(all)) return ""; }
  return all == size ? s.hex() : "";
}
string sha512File(const string& path) {
  files::File f;
  if (!f.openRead(path)) return "";
  i64 size = f.size(), all = 0;
  Sha512 s; Bytes b(1 << 18);
  for (;;) { size_t n = f.read(b.data(), b.size()); if (!n) break; s.add(b.data(), n); all += n; }
  string out(64, 0); s.done((u8*)&out[0]);
  return all == size ? out : "";
}
