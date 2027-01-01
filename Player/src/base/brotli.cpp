// Brotli (RFC 7932), to unpack only: .woff2 fonts that come with a theme. Its
// word list is public data (Brotli, MIT licence), packed by tools/assets.js.
#include "base/assets.h"
#include "base/pack.h"

namespace pack {
namespace {
struct Bits {
  const u8* p; const u8* end; u64 have = 0; int n = 0; int over = 0;
  void fill() { while (n <= 56) { if (p < end) have |= (u64)*p++ << n; else over += 8; n += 8; } }
  u32 peek(int k) { if (n < k) fill(); return (u32)(have & ((1ull << k) - 1)); }
  void drop(int k) { have >>= k; n -= k; }
  u32 take(int k) { if (!k) return 0; u32 v = peek(k); drop(k); return v; }
  bool past() const { return over > n; } // used more than there is
  bool align() { int k = n & 7; return !k || take(k) == 0; }
};

struct Code {
  enum { Fast = 9 }; int only = -1; u16 count[16] = {}; vector<u16> symbols, fast;
  bool make(const vector<u8>& lengths) {
    memset(count, 0, sizeof count); only = -1; int used = 0, last = 0; for (size_t i = 0; i < lengths.size(); i++) if (lengths[i]) { count[lengths[i]]++; used++; last = (int)i; }
    if (!used) return false; if (used == 1) { only = last; return true; } int left = 1; for (int l = 1; l < 16; l++) { left = left * 2 - count[l]; if (left < 0) return false; } if (left) return false;
    u16 at[17] = {}; for (int l = 1; l < 16; l++) at[l + 1] = at[l] + count[l]; symbols.assign(used, 0); for (size_t i = 0; i < lengths.size(); i++) if (lengths[i]) symbols[at[lengths[i]]++] = (u16)i;
    fast.assign(1 << Fast, 0); int code = 0, index = 0; for (int l = 1; l <= Fast; l++) { for (int k = 0; k < count[l]; k++, code++, index++) { int turned = 0; for (int b = 0; b < l; b++) if (code >> b & 1) turned |= 1 << (l - 1 - b); for (int f = turned; f < 1 << Fast; f += 1 << l) fast[f] = (u16)(symbols[index] << 4 | l); } code <<= 1; } return true;
  }
  int read(Bits& b) const {
    if (only >= 0) return only; u32 v = b.peek(15); if (u16 f = fast[v & ((1 << Fast) - 1)]) { b.drop(f & 15); return f >> 4; }
    int code = 0, first = 0, index = 0; for (int l = 1; l < 16; l++) { code |= v & 1; v >>= 1; int c = count[l]; if (code - c < first) { b.drop(l); return symbols[index + (code - first)]; } index += c; first = (first + c) << 1; code <<= 1; } return -1;
  }
};

bool readCode(Bits& b, int alphabet, Code& out) {
  vector<u8> lengths(alphabet, 0); u32 skip = b.take(2);
  if (skip == 1) {
    int width = 0; while ((1 << width) < alphabet) width++; int n = (int)b.take(2) + 1, s[4]; for (int i = 0; i < n; i++) { s[i] = (int)b.take(width); if (s[i] >= alphabet) return false; for (int k = 0; k < i; k++) if (s[k] == s[i]) return false; }
    static const u8 shapes[5][4] = {{1}, {1, 1}, {1, 2, 2}, {2, 2, 2, 2}, {1, 2, 3, 3}}; int shape = n == 4 && b.take(1) ? 4 : n - 1; for (int i = 0; i < n; i++) lengths[s[i]] = shapes[shape][i]; return !b.past() && out.make(lengths);
  }
  static const u8 order[18] = {1, 2, 3, 4, 0, 5, 17, 6, 16, 7, 8, 9, 10, 11, 12, 13, 14, 15}, many[16] = {2, 2, 2, 3, 2, 2, 2, 4, 2, 2, 2, 3, 2, 2, 2, 4}, value[16] = {0, 4, 3, 2, 0, 4, 3, 1, 0, 4, 3, 2, 0, 4, 3, 5};
  vector<u8> small(18, 0); int space = 32, codes = 0; for (int i = (int)skip; i < 18 && space > 0; i++) { u32 v = b.peek(4); b.drop(many[v]); int l = value[v]; small[order[i]] = (u8)l; if (l) { space -= 32 >> l; codes++; } } Code c; if ((space != 0 && codes != 1) || !c.make(small)) return false;
  int at = 0, left = 32768, before = 8, repeat = 0, what = 0;
  while (at < alphabet && left > 0) {
    int l = c.read(b); if (l < 0 || b.past()) return false; if (l < 16) { repeat = 0; lengths[at++] = (u8)l; if (l) { before = l; left -= 32768 >> l; } continue; }
    int extra = l - 14, now = l == 16 ? before : 0; if (what != now) { repeat = 0; what = now; } int old = repeat; if (repeat > 0) repeat = (repeat - 2) << extra; repeat += (int)b.take(extra) + 3; int more = repeat - old; if (at + more > alphabet) return false; for (int i = 0; i < more; i++) lengths[at++] = (u8)now; if (now) left -= more << (15 - now);
  }
  return left == 0 && out.make(lengths);
}
int few(Bits& b) { if (!b.take(1)) return 1; int n = (int)b.take(3); return 1 + (1 << n) + (int)b.take(n); } // 1 to 256

bool readMap(Bits& b, size_t size, int& trees, vector<u8>& map) {
  trees = few(b); map.assign(size, 0); if (trees < 2) return true; int runs = b.take(1) ? (int)b.take(4) + 1 : 0; Code c; if (!readCode(b, trees + runs, c)) return false;
  for (size_t i = 0; i < size;) { int s = c.read(b); if (s < 0 || b.past()) return false; if (!s) i++; else if (s <= runs) { size_t n = ((size_t)1 << s) + b.take(s); if (n > size - i) return false; i += n; } else map[i++] = (u8)(s - runs); }
  if (b.take(1)) { u8 front[256]; for (int i = 0; i < 256; i++) front[i] = (u8)i; for (auto& m : map) { u8 k = m, v = front[k]; m = v; for (; k; k--) front[k] = front[k - 1]; front[0] = v; } } return true;
}

struct Range { int base, extra; };
const Range COUNT[26] = {{1, 2}, {5, 2}, {9, 2}, {13, 2}, {17, 3}, {25, 3}, {33, 3}, {41, 3}, {49, 4}, {65, 4}, {81, 4}, {97, 4}, {113, 5}, {145, 5}, {177, 5}, {209, 5}, {241, 6}, {305, 6}, {369, 7}, {497, 8}, {753, 9}, {1265, 10}, {2289, 11}, {4337, 12}, {8433, 13}, {16625, 24}};
const Range INSERT[24] = {{0, 0}, {1, 0}, {2, 0}, {3, 0}, {4, 0}, {5, 0}, {6, 1}, {8, 1}, {10, 2}, {14, 2}, {18, 3}, {26, 3}, {34, 4}, {50, 4}, {66, 5}, {98, 5}, {130, 6}, {194, 7}, {322, 8}, {578, 9}, {1090, 10}, {2114, 12}, {6210, 14}, {22594, 24}};
const Range COPY[24] = {{2, 0}, {3, 0}, {4, 0}, {5, 0}, {6, 0}, {7, 0}, {8, 0}, {9, 0}, {10, 1}, {12, 1}, {14, 2}, {18, 2}, {22, 3}, {30, 3}, {38, 4}, {54, 4}, {70, 5}, {102, 5}, {134, 6}, {198, 7}, {326, 8}, {582, 9}, {1094, 10}, {2118, 24}};

// Which block of its kind we are in: literals, commands, distances.
struct Blocks {
  int kinds = 1, now = 0, before = 1; u32 left = 1u << 24; Code type, count;
  bool start(Bits& b) { kinds = few(b); now = 0; before = 1; left = 1u << 24; if (kinds < 2) return true; if (!readCode(b, kinds + 2, type) || !readCode(b, 26, count)) return false; return next(b); }
  bool next(Bits& b) { int c = count.read(b); if (c < 0) return false; left = COUNT[c].base + b.take(COUNT[c].extra); return true; }
  bool step(Bits& b) { if (left) { left--; return true; } if (kinds < 2) return false; int t = type.read(b); if (t < 0) return false; int k = t == 0 ? before : t == 1 ? now + 1 : t - 2; if (k >= kinds) k -= kinds; before = now; now = k; if (!next(b) || !left) return false; left--; return true; }
};

int utf8Of(u8 c) { // what a letter says about the one after it
  static const u8 t[128] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 4, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 12, 16, 12, 12, 20, 12, 16, 24, 28, 12, 12, 32, 12, 36, 12, 44, 44, 44, 44, 44, 44, 44, 44, 44, 44, 32, 32, 24, 40, 28, 12,
    12, 48, 52, 52, 52, 48, 52, 52, 52, 48, 52, 52, 52, 52, 52, 48, 52, 52, 52, 52, 52, 48, 52, 52, 52, 52, 52, 24, 12, 28, 12, 12, 12, 56, 60, 60, 60, 56, 60, 60, 60, 56, 60, 60, 60, 60, 60, 56, 60, 60, 60, 60, 60, 56, 60, 60, 60, 60, 60, 24, 12, 28, 12, 0};
  return c < 128 ? t[c] : c < 192 ? c & 1 : 2 + (c & 1);
}
int utf8Before(u8 c) { return c <= 32 || c == 127 ? 0 : c < 128 ? (c >= 'a' && c <= 'z' ? 3 : (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') ? 2 : 1) : c < 224 ? 0 : 2; }
int signedOf(u8 c) { return !c ? 0 : c < 16 ? 1 : c < 64 ? 2 : c < 128 ? 3 : c < 192 ? 4 : c < 240 ? 5 : c < 255 ? 6 : 7; }

// A word of the list, and what is done to it: something before, something after,
// letters left out or made big.
bool word(int length, u32 id, Bytes& out, size_t most, size_t& wrote) {
  static const u8 bits[25] = {0, 0, 0, 0, 10, 10, 11, 11, 10, 10, 10, 10, 10, 9, 9, 8, 7, 7, 8, 7, 7, 6, 6, 5, 5}; static const Bytes words = asset("brotli-words.bin"); if (length < 4 || length > 24 || words.size() != 122784) return false;
  static const char* const PARTS[50] = {" ", ", ", " of the ", " of ", "s ", ".", " and ", " in ", "\"", " to ", "\">", "\n", ". ", "]", " for ", " a ", " that ", "'", " with ", " from ", " by ", "(", ". The ", " on ", " as ", " is ", "ing ", "\n\t", ":", "ed ", "=\"", " at ", "ly ", ",", "='", ".com/", ". This ", " not ", "er ", "al ", "ful ", "ive ", "less ", "est ", "ize ", "\xC2\xA0", "ous ", " the ", "e ", ""};
  enum { First = 10, All = 11 }; // 1-9: that many off the end, 12-20: off the start
  static const u8 HOW[121][3] = {{49,0,49},{49,0,0},{0,0,0},{49,12,49},{49,10,0},{49,0,47},{0,0,49},{4,0,0},{49,0,3},{49,10,49},{49,0,6},{49,13,49},{49,1,49},{1,0,0},{49,0,1},{0,10,0},{49,0,7},{49,0,9},{48,0,0},{49,0,8},{49,0,5},{49,0,10},{49,0,11},{49,3,49},{49,0,13},{49,0,14},{49,14,49},{49,2,49},{49,0,15},{49,0,16},{0,10,49},{49,0,12},{5,0,49},{0,0,1},{49,15,49},{49,0,18},{49,0,17},{49,0,19},{49,0,20},{49,16,49},{49,17,49},{47,0,49},{49,4,49},{49,0,22},{49,11,49},{49,0,23},{49,0,24},{49,0,25},{49,7,49},{49,1,26},{49,0,27},{49,0,28},{0,0,12},{49,0,29},{49,20,49},{49,18,49},{49,6,49},{49,0,21},{49,10,1},{49,8,49},{49,0,31},{49,0,32},{47,0,3},{49,5,49},{49,9,49},{0,10,1},{49,10,8},{5,0,21},{49,11,0},{49,10,10},{49,0,30},{0,0,5},{35,0,49},{47,0,2},{49,10,17},{49,0,36},{49,0,33},{5,0,0},{49,10,21},{49,10,5},{49,0,37},{0,0,30},{49,0,38},{0,11,0},{49,0,39},{0,11,49},{49,0,34},{49,11,8},{49,10,12},{0,0,21},{49,0,40},{0,10,12},{49,0,41},{49,0,42},{49,11,17},{49,0,43},{0,10,5},{49,11,10},{0,0,34},{49,10,33},{49,0,44},{49,11,5},{45,0,49},{0,0,33},{49,10,30},{49,11,30},{49,0,46},{49,11,1},{49,10,34},{0,10,33},{0,11,30},{0,11,1},{49,11,33},{49,11,21},{49,11,12},{0,11,5},{49,11,34},{0,11,12},{0,10,30},{0,11,34},{0,10,34}};
  u32 which = id & ((1u << bits[length]) - 1), how = id >> bits[length]; if (how > 120) return false; size_t at = 0; for (int l = 4; l < length; l++) at += (size_t)l << bits[l]; at += (size_t)which * length;
  int kind = HOW[how][1], from = kind >= 12 ? kind - 11 : 0, n = length - (kind >= 1 && kind <= 9 ? kind : 0) - from; u8 w[32] = {}; if (n > 0) memcpy(w, &words[at + from], n); else n = 0;
  if (kind == First || kind == All) for (int i = 0; i < n;) { if (w[i] < 0xC0) { if (w[i] >= 'a' && w[i] <= 'z') w[i] ^= 32; i++; } else if (w[i] < 0xE0) { w[i + 1] ^= 32; i += 2; } else { w[i + 2] ^= 5; i += 3; } if (kind == First) break; }
  string before = PARTS[HOW[how][0]], after = PARTS[HOW[how][2]]; wrote = before.size() + n + after.size(); if (wrote > most - out.size()) return false; out.insert(out.end(), before.begin(), before.end()); out.insert(out.end(), w, w + n); out.insert(out.end(), after.begin(), after.end()); return true;
}
}

bool unbrotli(const u8* in, size_t size, Bytes& out, size_t most) {
  out.clear(); Bits b{in, in + size}; int window = 16; if (b.take(1)) { int n = (int)b.take(3); if (n) window = 17 + n; else { n = (int)b.take(3); if (n == 1) return false; window = n ? 8 + n : 17; } } const size_t far_ = ((size_t)1 << window) - 16; int last[4] = {4, 11, 15, 16}; // the newest first
  for (;;) {
    bool end = b.take(1); if (end && b.take(1)) break; int nibbles = (int)b.take(2) + 4; if (b.past()) return false;
    if (nibbles == 7) { if (end || b.take(1)) return false; int n = (int)b.take(2); size_t skip = n ? (size_t)b.take(n * 8) + 1 : 0; if ((n > 1 && skip - 1 < (size_t)1 << (n - 1) * 8) || !b.align()) return false; for (; skip; skip--) { b.take(8); if (b.past()) return false; } continue; }
    size_t left = 0; for (int i = 0; i < nibbles; i++) { u32 v = b.take(4); if (i == nibbles - 1 && i > 3 && !v) return false; left |= (size_t)v << i * 4; } left++; if (left > most - out.size()) return false;
    if (!end && b.take(1)) { if (!b.align()) return false; while (left && b.n >= 8) { out.push_back((u8)b.take(8)); left--; } if (b.past() || left > (size_t)(b.end - b.p)) return false; out.insert(out.end(), b.p, b.p + left); b.p += left; continue; }
    Blocks lit, cmd, dist; if (!lit.start(b) || !cmd.start(b) || !dist.start(b)) return false; int post = (int)b.take(2), direct = (int)b.take(4) << post; vector<u8> modes(lit.kinds); for (auto& m : modes) m = (u8)b.take(2);
    vector<u8> litMap, distMap; int litTrees, distTrees; if (!readMap(b, (size_t)lit.kinds * 64, litTrees, litMap) || !readMap(b, (size_t)dist.kinds * 4, distTrees, distMap)) return false; vector<Code> L(litTrees), I(cmd.kinds), D(distTrees);
    for (auto& c : L) if (!readCode(b, 256, c)) return false; for (auto& c : I) if (!readCode(b, 704, c)) return false; for (auto& c : D) if (!readCode(b, 16 + direct + (48 << post), c)) return false; out.reserve(out.size() + left);
    while (left) {
      if (!cmd.step(b)) return false; int s = I[cmd.now].read(b); if (s < 0 || b.past()) return false; static const u8 cells[11][2] = {{0, 0}, {0, 8}, {0, 0}, {0, 8}, {8, 0}, {8, 8}, {0, 16}, {16, 0}, {8, 16}, {16, 8}, {16, 16}}; auto& ins = INSERT[cells[s >> 6][0] + (s >> 3 & 7)]; auto& cop = COPY[cells[s >> 6][1] + (s & 7)];
      size_t n = (size_t)ins.base + b.take(ins.extra), copy = (size_t)cop.base + b.take(cop.extra); if (n > left) return false; left -= n;
      for (; n; n--) {
        if (!lit.step(b)) return false; size_t z = out.size(); u8 p1 = z ? out[z - 1] : 0, p2 = z > 1 ? out[z - 2] : 0; int mode = modes[lit.now], hint = mode == 0 ? p1 & 63 : mode == 1 ? p1 >> 2 : mode == 2 ? utf8Of(p1) | utf8Before(p2) : signedOf(p1) << 3 | signedOf(p2); int v = L[litMap[(size_t)lit.now * 64 + hint]].read(b); if (v < 0 || b.past()) return false; out.push_back((u8)v);
      }
      if (!left) break; int d = 0; if (s >= 128) { if (!dist.step(b)) return false; d = D[distMap[(size_t)dist.now * 4 + (copy > 4 ? 3 : copy - 2)]].read(b); if (d < 0) return false; } i64 way;
      if (d < 4) way = last[d]; else if (d < 16) { static const signed char move[12] = {-1, 1, -2, 2, -3, 3, -1, 1, -2, 2, -3, 3}; way = (i64)last[d < 10 ? 0 : 1] + move[d - 4]; if (way <= 0) return false; } else if (d < 16 + direct) way = d - 15;
      else { int x = d - direct - 16, extra = 1 + (x >> (post + 1)), high = x >> post; i64 base = (((i64)2 + (high & 1)) << extra) - 4; way = ((base + (i64)b.take(extra)) << post) + (x & ((1 << post) - 1)) + direct + 1; }
      if (b.past()) return false; size_t reach = std::min(far_, out.size());
      if (way > (i64)reach) { size_t wrote; if (way - (i64)reach - 1 > 0x7FFFFFFF || !word((int)std::min<size_t>(copy, 99), (u32)(way - (i64)reach - 1), out, most, wrote) || wrote > left) return false; left -= wrote; continue; }
      if (d) { last[3] = last[2]; last[2] = last[1]; last[1] = last[0]; last[0] = (int)way; } if (copy > left) return false; left -= copy; size_t from = out.size() - (size_t)way; for (; copy; copy--) out.push_back(out[from++]);
    }
    if (end) break;
  }
  return !b.past() && b.align();
}
}
