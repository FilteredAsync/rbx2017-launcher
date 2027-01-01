// ECDSA over P-256: only checking, of things everybody may see, so nothing here
// hides how long it takes.
#include "base/pack.h"

namespace {
struct Num { u32 v[8]; };
bool zero(const Num& a) { u32 x = 0; for (u32 i : a.v) x |= i; return !x; }
int compare(const Num& a, const Num& b) { for (int i = 7; i >= 0; i--) if (a.v[i] != b.v[i]) return a.v[i] < b.v[i] ? -1 : 1; return 0; }
u32 add(Num& r, const Num& a, const Num& b) { u64 c = 0; for (int i = 0; i < 8; i++) { c += (u64)a.v[i] + b.v[i]; r.v[i] = (u32)c; c >>= 32; } return (u32)c; }
u32 sub(Num& r, const Num& a, const Num& b) { i64 c = 0; for (int i = 0; i < 8; i++) { c += (i64)a.v[i] - b.v[i]; r.v[i] = (u32)c; c >>= 32; } return (u32)-c; }
Num from(const u8* p) { Num n; for (int i = 0; i < 8; i++) n.v[7 - i] = (u32)p[i * 4] << 24 | (u32)p[i * 4 + 1] << 16 | (u32)p[i * 4 + 2] << 8 | p[i * 4 + 3]; return n; }
Num from(const char* hexText) { Bytes b; unhex(hexText, b); return from(b.data()); }

// Numbers modulo m, as Montgomery has them (times 2^256).
struct Mod {
  Num m, one, square; u32 inverse;
  explicit Mod(const Num& n) : m(n) {
    u32 x = 1; for (int i = 0; i < 5; i++) x *= 2 - m.v[0] * x; inverse = 0u - x; Num r{}; r.v[0] = 1; for (int i = 0; i < 512; i++) { r = plus(r, r); if (i == 255) one = r; } square = r;
  }
  Num plus(const Num& a, const Num& b) const { Num r; if (add(r, a, b) || compare(r, m) >= 0) sub(r, r, m); return r; }
  Num minus(const Num& a, const Num& b) const { Num r; if (sub(r, a, b)) add(r, r, m); return r; }
  Num times(const Num& a, const Num& b) const {
    u32 t[10] = {0}; for (int i = 0; i < 8; i++) { u64 c = 0; for (int j = 0; j < 8; j++) { c += (u64)a.v[i] * b.v[j] + t[j]; t[j] = (u32)c; c >>= 32; } c += t[8]; t[8] = (u32)c; t[9] = (u32)(c >> 32); u32 k = t[0] * inverse; c = ((u64)k * m.v[0] + t[0]) >> 32; for (int j = 1; j < 8; j++) { c += (u64)k * m.v[j] + t[j]; t[j - 1] = (u32)c; c >>= 32; } c += t[8]; t[7] = (u32)c; t[8] = t[9] + (u32)(c >> 32); }
    Num r; memcpy(r.v, t, 32); if (t[8] || compare(r, m) >= 0) sub(r, r, m); return r;
  }
  Num in(const Num& a) const { return times(a, square); }
  Num out(const Num& a) const { Num n{}; n.v[0] = 1; return times(a, n); }
  Num inverted(const Num& a) const { Num e, two{}; two.v[0] = 2; sub(e, m, two); Num r = one; for (int i = 255; i >= 0; i--) { r = times(r, r); if (e.v[i / 32] >> (i % 32) & 1) r = times(r, a); } return r; }
};
struct Point { Num x, y, z; }; // z 0: none
Point twice(const Mod& p, const Point& a) {
  if (zero(a.z)) return a; Num d = p.times(a.z, a.z), g = p.times(a.y, a.y), b = p.times(a.x, g), s = p.times(p.minus(a.x, d), p.plus(a.x, d)); s = p.plus(s, p.plus(s, s)); Num b4 = p.plus(b, b); b4 = p.plus(b4, b4); Point r; r.x = p.minus(p.times(s, s), p.plus(b4, b4)); Num yz = p.plus(a.y, a.z); r.z = p.minus(p.minus(p.times(yz, yz), g), d); Num g2 = p.times(g, g); g2 = p.plus(g2, g2); g2 = p.plus(g2, g2); g2 = p.plus(g2, g2); r.y = p.minus(p.times(s, p.minus(b4, r.x)), g2); return r;
}
Point sum(const Mod& p, const Point& a, const Point& b) {
  if (zero(a.z)) return b; if (zero(b.z)) return a; Num za = p.times(a.z, a.z), zb = p.times(b.z, b.z), ua = p.times(a.x, zb), ub = p.times(b.x, za), sa = p.times(a.y, p.times(b.z, zb)), sb = p.times(b.y, p.times(a.z, za)), h = p.minus(ub, ua), r = p.minus(sb, sa); if (zero(h)) { if (zero(r)) return twice(p, a); return {p.one, p.one, Num{}}; }
  Num hh = p.times(h, h), hhh = p.times(h, hh), v = p.times(ua, hh); Point o; o.x = p.minus(p.minus(p.times(r, r), hhh), p.plus(v, v)); o.y = p.minus(p.times(r, p.minus(v, o.x)), p.times(sa, hhh)); o.z = p.times(h, p.times(a.z, b.z)); return o;
}
}

bool ecdsaP256(const u8 key[64], const u8 hash[32], const u8 signature[64]) {
  static const Mod p(from("ffffffff00000001000000000000000000000000ffffffffffffffffffffffff")), n(from("ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551")); static const Num b = from("5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b"), gx = from("6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296"), gy = from("4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5");
  Num x = from(key), y = from(key + 32), r = from(signature), s = from(signature + 32), e = from(hash); if (zero(r) || zero(s) || compare(r, n.m) >= 0 || compare(s, n.m) >= 0 || compare(x, p.m) >= 0 || compare(y, p.m) >= 0) return false;
  Num mx = p.in(x), my = p.in(y), right = p.plus(p.minus(p.times(mx, p.times(mx, mx)), p.plus(mx, p.plus(mx, mx))), p.in(b)); if (compare(p.times(my, my), right)) return false; // not on the curve
  if (compare(e, n.m) >= 0) sub(e, e, n.m); Num w = n.inverted(n.in(s)), u1 = n.out(n.times(n.in(e), w)), u2 = n.out(n.times(n.in(r), w)); Point g{p.in(gx), p.in(gy), p.one}, q{mx, my, p.one}, both = sum(p, g, q), at{p.one, p.one, Num{}};
  for (int i = 255; i >= 0; i--) { at = twice(p, at); bool a = u1.v[i / 32] >> (i % 32) & 1, c = u2.v[i / 32] >> (i % 32) & 1; if (a || c) at = sum(p, at, a && c ? both : a ? g : q); } if (zero(at.z)) return false;
  Num z = p.inverted(at.z), found = p.out(p.times(at.x, p.times(z, z))); if (compare(found, n.m) >= 0) sub(found, found, n.m); return !compare(found, r);
}
