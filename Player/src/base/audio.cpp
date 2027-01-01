#include "base/audio.h"
#include <array>

namespace audio {
std::unique_ptr<Source> open(const string& file) {
  Bytes head; { files::File f; if (!f.openRead(file)) return nullptr; head.resize(12); head.resize(f.read(head.data(), 12)); } string_view h((const char*)head.data(), head.size());
  return starts(h, "OggS") ? vorbis(file) : starts(h, "RIFF") ? wav(file) : system(file);
}

// --- WAV ---------------------------------------------------------------------------------------------

struct Wav : Source {
  files::File f; i64 from = 0, size = 0, at = 0; int bits = 16; bool real = false; Bytes buf;
  bool open(const string& file) {
    if (!f.openRead(file)) return false; u8 h[12]; if (f.read(h, 12) != 12 || memcmp(h + 8, "WAVE", 4)) return false; bool known = false; i64 pos = 12;
    for (;;) {
      if (!f.seek(pos) || f.read(h, 8) != 8) return false; u32 n = h[4] | h[5] << 8 | h[6] << 16 | (u32)h[7] << 24;
      if (!memcmp(h, "fmt ", 4)) { u8 d[40] = {0}; f.read(d, std::min<size_t>(n, 40)); int kind = d[0] | d[1] << 8; if (kind == 0xFFFE) kind = d[24] | d[25] << 8; channels = d[2] | d[3] << 8; rate = d[4] | d[5] << 8 | d[6] << 16 | d[7] << 24; bits = d[14] | d[15] << 8; real = kind == 3; known = (kind == 1 && (bits == 8 || bits == 16 || bits == 24 || bits == 32)) || (real && bits == 32); }
      if (!memcmp(h, "data", 4)) { from = pos + 8; size = std::min<i64>(n, f.size() - from); break; } pos += 8 + (i64)n + (n & 1);
    }
    return known && channels >= 1 && channels <= 8 && rate >= 4000 && rate <= 200000 && rewind();
  }
  bool rewind() override { at = 0; return f.seek(from); }
  size_t read(int16_t* out, size_t frames) override {
    size_t one = bits / 8 * channels; i64 left = (size - at) / (i64)one; frames = (size_t)std::min<i64>((i64)frames, left); if (!frames) return 0; buf.resize(frames * one); frames = f.read(buf.data(), buf.size()) / one; at += frames * one; const u8* p = buf.data();
    for (size_t i = 0; i < frames * channels; i++, p += bits / 8) if (real) { float v; memcpy(&v, p, 4); out[i] = (int16_t)(std::max(-1.f, std::min(1.f, v)) * 32767); } else out[i] = bits == 8 ? (int16_t)((p[0] - 128) << 8) : (int16_t)(p[bits / 8 - 2] | p[bits / 8 - 1] << 8);
    return frames;
  }
};
std::unique_ptr<Source> wav(const string& file) { auto w = std::make_unique<Wav>(); if (!w->open(file)) return nullptr; return w; }

// --- Vorbis --------------------------------------------------------------------------------------------

// y[t] = sum of x[k] cos(pi / m (t + 1/2 + m/2)(k + 1/2)), m = n / 2: a DCT-IV, made with an FFT of m / 2.
void imdct(const float* x, float* y, int n) {
  struct Plan { vector<float> turn, pre; vector<int> order; }; static thread_local std::map<int, Plan> plans; int m = n / 2, q = m / 2; Plan& p = plans[n]; const double PI = 3.14159265358979323846;
  if (p.turn.empty()) { int bits = 0; while (1 << bits < q) bits++; for (int i = 0; i < q; i++) { int r = 0; for (int b = 0; b < bits; b++) if (i >> b & 1) r |= 1 << (bits - 1 - b); p.order.push_back(r); double a = -2 * PI * i / q, c = -PI * (8 * i + 1) / (8 * m); p.turn.push_back((float)cos(a)); p.turn.push_back((float)sin(a)); p.pre.push_back((float)cos(c)); p.pre.push_back((float)sin(c)); } }
  static thread_local vector<float> z, u; z.resize(q * 2); u.resize(m);
  for (int i = 0; i < q; i++) { float a = x[2 * i], b = x[m - 1 - 2 * i], c = p.pre[2 * i], s = p.pre[2 * i + 1]; int o = p.order[i] * 2; z[o] = a * c - b * s; z[o + 1] = a * s + b * c; }
  for (int len = 2; len <= q; len *= 2) { int half = len / 2, step = q / len; for (int i = 0; i < q; i += len) for (int j = 0; j < half; j++) { float c = p.turn[2 * j * step], s = p.turn[2 * j * step + 1]; float* a = &z[2 * (i + j)]; float* b = a + len; float r = b[0] * c - b[1] * s, t = b[0] * s + b[1] * c; b[0] = a[0] - r; b[1] = a[1] - t; a[0] += r; a[1] += t; } }
  for (int i = 0; i < q; i++) { float a = z[2 * i], b = z[2 * i + 1], c = p.pre[2 * i], s = p.pre[2 * i + 1]; u[2 * i] = a * c - b * s; u[m - 1 - 2 * i] = -(a * s + b * c); }
  for (int t = 0; t < m / 2; t++) y[t] = u[t + m / 2]; for (int t = m / 2; t < 3 * m / 2; t++) y[t] = -u[3 * m / 2 - 1 - t]; for (int t = 3 * m / 2; t < 2 * m; t++) y[t] = -u[t - 3 * m / 2];
}

struct Bits { // of a packet, the lowest first
  const u8* d = nullptr; size_t n = 0, at = 0; bool over = false;
  u32 get(int count) { u32 v = 0; for (int i = 0; i < count;) { if (at >= n * 8) { over = true; return 0; } int have = 8 - (int)(at & 7), take = std::min(have, count - i); v |= (u32)((d[at >> 3] >> (at & 7)) & ((1 << take) - 1)) << i; i += take; at += take; } return v; }
  bool one() { return get(1) != 0; }
};
static int bitsOf(u32 v) { int n = 0; while (v) { n++; v >>= 1; } return n; }

struct Vorbis : Source {
  struct Book { int dims = 0, entries = 0, kind = 0; vector<std::pair<int, int>> tree; vector<float> values; int count = 0; bool running = false; }; // tree: where 0 and 1 lead, ~entry at the ends
  struct Floor { vector<int> classOf; struct Class { int dims, subs, master, books[8]; }; vector<Class> classes; int times, range; vector<int> x, sorted, low, high; };
  struct Residue { int kind; u32 begin, end, part; int classes, book; vector<std::array<int, 8>> books; };
  struct Mapping { vector<std::pair<int, int>> steps; vector<int> mux; vector<std::pair<int, int>> subs; }; struct Mode { bool big; int mapping; };
  files::File f; vector<u8> page, packet; int segAt = 0, segCount = 0; u8 segs[255]; size_t pageAt = 0; vector<size_t> rest;
  int small = 0, big = 0; vector<Book> books; vector<Floor> floors; vector<Residue> residues; vector<Mapping> mappings; vector<Mode> modes; i64 musicAt = 0; vector<float> windows[2];
  vector<vector<float>> tail; int tailSize = 0; vector<int16_t> ready; size_t readyAt = 0; float loud[256]; bool broken = false;

  // pages and packets
  bool nextPage() {
    for (;;) { u8 h[27]; if (f.read(h, 27) != 27) return false; if (memcmp(h, "OggS", 4)) return false; segCount = h[26]; segAt = 0; if ((int)f.read(segs, segCount) != segCount) return false; size_t n = 0; for (int i = 0; i < segCount; i++) n += segs[i]; page.resize(n); if (f.read(page.data(), n) != n) return false; pageAt = 0; if (segCount) return true; }
  }
  bool nextPacket() { packet.clear(); for (;;) { if (segAt >= segCount && !nextPage()) return false; int n = segs[segAt++]; packet.insert(packet.end(), page.begin() + pageAt, page.begin() + pageAt + n); pageAt += n; if (n < 255) return true; if (packet.size() > (16u << 20)) return false; } }

  // the three headers
  static float real(u32 v) { double m = v & 0x1FFFFF; if (v & 0x80000000) m = -m; return (float)ldexp(m, (int)(v >> 21 & 0x3FF) - 788); }
  static bool grow(Book& b, const vector<u8>& lengths) {
    b.tree.assign(1, {0, 0}); u32 open[33] = {0}; bool first = true;
    for (int i = 0; i < b.entries; i++) {
      int n = lengths[i]; if (!n) continue; u32 code = 0; if (first) { for (int z = 1; z <= n; z++) open[z] = 1u << (32 - z); first = false; } else { int z = n; while (z > 0 && !open[z]) z--; if (!z) return false; code = open[z]; open[z] = 0; for (int y = n; y > z; y--) open[y] = code + (1u << (32 - y)); }
      int at = 0; for (int k = 0; k < n; k++) { bool bit = code >> (31 - k) & 1; int to = bit ? b.tree[at].second : b.tree[at].first; if (k == n - 1) { (bit ? b.tree[at].second : b.tree[at].first) = ~i; break; } if (to < 0) return false; if (!to) { to = (int)b.tree.size(); (bit ? b.tree[at].second : b.tree[at].first) = to; b.tree.push_back({0, 0}); } at = to; }
    }
    return !first;
  }
  bool readBook(Bits& r, Book& b) {
    if (r.get(24) != 0x564342) return false; b.dims = r.get(16); b.entries = r.get(24); if (b.entries > (1 << 20)) return false; vector<u8> len(b.entries); bool any = false;
    if (r.one()) { int now = r.get(5) + 1; for (int i = 0; i < b.entries;) { int n = r.get(bitsOf(b.entries - i)); if (i + n > b.entries || now > 32 || r.over) return false; for (int k = 0; k < n; k++) len[i++] = (u8)now; now++; any = true; } }
    else { bool sparse = r.one(); for (int i = 0; i < b.entries; i++) { if (sparse && !r.one()) continue; len[i] = (u8)(r.get(5) + 1); any = true; } }
    if (r.over) return false; if (any && !grow(b, len)) return false; b.kind = r.get(4); if (b.kind > 2) return false; if (!b.kind) return true; if (!b.dims) return false; float least = real(r.get(32)), step = real(r.get(32)); int bits = r.get(4) + 1; b.running = r.one();
    if (b.kind == 1) { int n = (int)floor(pow((double)b.entries, 1. / b.dims)); auto fits = [&](int v) { double p = 1; for (int i = 0; i < b.dims; i++) p *= v; return p <= b.entries; }; while (fits(n + 1)) n++; while (n > 0 && !fits(n)) n--; b.count = n; } else b.count = b.entries * b.dims; if (b.count > (1 << 22)) return false; for (int i = 0; i < b.count; i++) b.values.push_back(r.get(bits) * step + least); return !r.over;
  }
  bool readFloor(Bits& r, Floor& o) {
    if (r.get(16) != 1) return false; int parts = r.get(5), most = -1; for (int i = 0; i < parts; i++) { o.classOf.push_back(r.get(4)); most = std::max(most, o.classOf.back()); }
    for (int i = 0; i <= most; i++) { Floor::Class c; c.dims = r.get(3) + 1; c.subs = r.get(2); c.master = c.subs ? r.get(8) : 0; if (c.subs && c.master >= (int)books.size()) return false; for (int j = 0; j < 1 << c.subs; j++) { c.books[j] = (int)r.get(8) - 1; if (c.books[j] >= (int)books.size()) return false; } o.classes.push_back(c); }
    o.times = r.get(2) + 1; int bits = r.get(4); o.range = 1 << bits; o.x = {0, 1 << bits}; for (int c : o.classOf) for (int j = 0; j < o.classes[c].dims; j++) o.x.push_back(r.get(bits)); if (o.x.size() > 256 || r.over) return false; int n = (int)o.x.size(); for (int i = 0; i < n; i++) o.sorted.push_back(i); std::stable_sort(o.sorted.begin(), o.sorted.end(), [&](int a, int b) { return o.x[a] < o.x[b]; });
    o.low.assign(n, 0); o.high.assign(n, 1); for (int i = 2; i < n; i++) { int lo = -1, hi = 1 << 30; for (int j = 0; j < i; j++) { if (o.x[j] < o.x[i] && o.x[j] > lo) { lo = o.x[j]; o.low[i] = j; } if (o.x[j] > o.x[i] && o.x[j] < hi) { hi = o.x[j]; o.high[i] = j; } } } return true;
  }
  bool headers() {
    if (!nextPacket() || packet.size() < 30 || memcmp(packet.data(), "\1vorbis", 7)) return false; Bits r{packet.data() + 7, packet.size() - 7}; if (r.get(32)) return false; channels = r.get(8); rate = r.get(32); r.get(32); r.get(32); r.get(32); small = 1 << r.get(4); big = 1 << r.get(4); if (channels < 1 || channels > 8 || rate < 4000 || rate > 200000 || small < 64 || small > big || big > 8192) return false;
    if (!nextPacket() || packet.size() < 7 || packet[0] != 3 || !nextPacket() || packet.size() < 8 || memcmp(packet.data(), "\5vorbis", 7)) return false; r = Bits{packet.data() + 7, packet.size() - 7};
    for (int i = (int)r.get(8) + 1; i--;) { books.emplace_back(); if (!readBook(r, books.back())) return false; } for (int i = (int)r.get(6) + 1; i--;) if (r.get(16)) return false; for (int i = (int)r.get(6) + 1; i--;) { floors.emplace_back(); if (!readFloor(r, floors.back())) return false; }
    for (int i = (int)r.get(6) + 1; i--;) { Residue e; e.kind = r.get(16); if (e.kind > 2) return false; e.begin = r.get(24); e.end = r.get(24); e.part = r.get(24) + 1; e.classes = r.get(6) + 1; e.book = r.get(8); if (e.book >= (int)books.size() || !books[e.book].dims) return false; vector<int> kinds; for (int j = 0; j < e.classes; j++) { int lo = r.get(3), hi = r.one() ? r.get(5) : 0; kinds.push_back(hi * 8 + lo); }
      for (int k : kinds) { std::array<int, 8> b; for (int j = 0; j < 8; j++) { b[j] = k >> j & 1 ? (int)r.get(8) : -1; if (b[j] >= (int)books.size() || (b[j] >= 0 && !books[b[j]].kind)) return false; } e.books.push_back(b); } residues.push_back(e); }
    for (int i = (int)r.get(6) + 1; i--;) { Mapping m; if (r.get(16)) return false; int subs = r.one() ? r.get(4) + 1 : 1; if (r.one()) for (int k = (int)r.get(8) + 1; k--;) { int a = r.get(bitsOf(channels - 1)), b = r.get(bitsOf(channels - 1)); if (a == b || a >= channels || b >= channels) return false; m.steps.push_back({a, b}); } if (r.get(2)) return false; for (int c = 0; c < channels; c++) { m.mux.push_back(subs > 1 ? r.get(4) : 0); if (m.mux.back() >= subs) return false; } for (int k = 0; k < subs; k++) { r.get(8); int a = r.get(8), b = r.get(8); if (a >= (int)floors.size() || b >= (int)residues.size()) return false; m.subs.push_back({a, b}); } mappings.push_back(m); }
    for (int i = (int)r.get(6) + 1; i--;) { Mode m; m.big = r.one(); if (r.get(16) || r.get(16)) return false; m.mapping = r.get(8); if (m.mapping >= (int)mappings.size()) return false; modes.push_back(m); } return !r.over;
  }
  bool open(const string& file) {
    if (!f.openRead(file) || !headers()) return false; for (int i = 0; i < 256; i++) loud[i] = (float)pow(10., (i - 255) * 139.453 / 255 / 20); for (int k = 0; k < 2; k++) { int n = (k ? big : small) / 2; for (int i = 0; i < n; i++) { double s = sin((i + .5) / n * 1.57079632679489662); windows[k].push_back((float)sin(1.57079632679489662 * s * s)); } } tail.assign(channels, {}); return true;
  }
  bool rewind() override { if (!f.seek(0)) return false; segAt = segCount = 0; tailSize = 0; ready.clear(); readyAt = 0; broken = false; for (int i = 0; i < 3; i++) if (!nextPacket()) return false; return true; }

  // one packet of sound
  int decode(Bits& r, const Book& b) { if (b.tree.empty()) { r.over = true; return 0; } int at = 0; for (;;) { int to = r.one() ? b.tree[at].second : b.tree[at].first; if (r.over) return 0; if (to < 0) return ~to; if (!to) { r.over = true; return 0; } at = to; } }
  void addVector(Bits& r, const Book& b, float* to, int step, int room) { // room: how many values may be written
    int e = decode(r, b); if (r.over) return; float last = 0; int by = 1; for (int i = 0; i < b.dims; i++) { float v; if (b.kind == 1) { v = b.values[(e / by) % b.count] + last; by *= b.count; if (by <= 0) by = 1 << 30; } else v = b.values[e * b.dims + i] + last; if (b.running) last = v; if (i < room) to[i * step] += v; }
  }
  bool floorOf(Bits& r, const Floor& o, vector<int>& y) {
    if (!r.one()) return false; static const int RANGE[] = {256, 128, 86, 64}; int range = RANGE[o.times - 1]; y = {(int)r.get(bitsOf(range - 1)), (int)r.get(bitsOf(range - 1))};
    for (int c : o.classOf) { auto& k = o.classes[c]; int v = k.subs ? decode(r, books[k.master]) : 0; for (int j = 0; j < k.dims; j++) { int b = k.books[v & ((1 << k.subs) - 1)]; v >>= k.subs; y.push_back(b >= 0 ? decode(r, books[b]) : 0); } } if (r.over) return false;
    vector<u8> used(y.size(), 1); for (size_t i = 2; i < y.size(); i++) {
      int a = o.low[i], b = o.high[i], dx = o.x[b] - o.x[a], dy = y[b] - y[a], off = std::abs(dy) * (o.x[i] - o.x[a]) / dx, guess = dy < 0 ? y[a] - off : y[a] + off, v = y[i], up = range - guess, down = guess; if (!v) { used[i] = 0; y[i] = guess; continue; } used[a] = used[b] = 1;
      y[i] = v >= 2 * std::min(up, down) ? (up > down ? v - down + guess : guess - v + up - 1) : v & 1 ? guess - (v + 1) / 2 : guess + v / 2;
    }
    for (size_t i = 0; i < y.size(); i++) y[i] = used[i] ? std::max(0, std::min(range - 1, y[i])) * o.times : -1; return true;
  }
  void drawFloor(const Floor& o, const vector<int>& y, float* d, int n) {
    int lx = 0, ly = y[o.sorted[0]]; for (size_t i = 1; i <= o.sorted.size(); i++) {
      int hx, hy; if (i == o.sorted.size()) { hx = n; hy = ly; if (lx >= n) break; } else { int k = o.sorted[i]; if (y[k] < 0) continue; hx = o.x[k]; hy = y[k]; } int dx = hx - lx, dy = hy - ly; if (dx <= 0) continue;
      int base = dy / dx, left = std::abs(dy) - std::abs(base) * dx, way = dy < 0 ? base - 1 : base + 1, v = ly, err = 0; for (int x = lx; x < hx && x < n; x++) { if (x > lx) { err += left; if (err >= dx) { err -= dx; v += way; } else v += base; } d[x] *= loud[std::min(255, std::max(0, v))]; } lx = hx; ly = hy;
    }
  }
  void residue(Bits& r, const Residue& e, vector<float*>& to, const vector<bool>& quiet, int n) {
    vector<float*> lines; vector<float> mixed; int size = n, chans = (int)to.size(); if (!chans) return; if (e.kind == 2) { bool any = false; for (int i = 0; i < chans; i++) any |= !quiet[i]; if (!any) return; size = n * chans; mixed.assign(size, 0); lines = {mixed.data()}; } else for (int i = 0; i < chans; i++) if (!quiet[i]) lines.push_back(to[i]);
    u32 begin = std::min<u32>(e.begin, size), end = std::min<u32>(e.end, size); if (end <= begin || lines.empty()) return; int parts = (end - begin) / e.part, words = books[e.book].dims; vector<vector<int>> kinds(lines.size(), vector<int>(parts + words));
    for (int pass = 0; pass < 8 && !r.over; pass++) for (int p = 0; p < parts && !r.over;) {
      if (!pass) for (auto& k : kinds) { int t = decode(r, books[e.book]); if (r.over) break; for (int i = words - 1; i >= 0; i--) { k[p + i] = t % e.classes; t /= e.classes; } }
      for (int i = 0; i < words && p < parts && !r.over; i++, p++) for (size_t l = 0; l < lines.size() && !r.over; l++) {
        int b = e.books[kinds[l][p]][pass]; if (b < 0) continue; const Book& k = books[b]; float* d = lines[l] + begin + p * e.part; if (e.kind == 0) { int step = e.part / k.dims; for (int j = 0; j < step && !r.over; j++) addVector(r, k, d + j, step, k.dims); } else for (int j = 0; j < (int)e.part && !r.over; j += k.dims) addVector(r, k, d + j, 1, e.part - j);
      }
    }
    if (e.kind == 2) for (int i = 0; i < size; i++) to[i % chans][i / chans] += mixed[i];
  }
  bool sound() { // fills ready
    Bits r{packet.data(), packet.size()}; if (packet.empty() || r.one()) return true; int k = r.get(bitsOf((u32)modes.size() - 1)); if (k >= (int)modes.size() || r.over) return true; const Mode& m = modes[k]; const Mapping& map = mappings[m.mapping]; int n = m.big ? big : small, half = n / 2; bool before = true, after = true; if (m.big) { before = r.one(); after = r.one(); }
    vector<vector<float>> d(channels, vector<float>(half)); vector<vector<int>> ys(channels); vector<bool> none(channels); for (int c = 0; c < channels; c++) none[c] = !floorOf(r, floors[map.subs[map.mux[c]].first], ys[c]); vector<bool> quiet = none; for (auto& s : map.steps) if (!quiet[s.first] || !quiet[s.second]) quiet[s.first] = quiet[s.second] = false; r.over = false;
    for (size_t s = 0; s < map.subs.size(); s++) { vector<float*> to; vector<bool> q; for (int c = 0; c < channels; c++) if (map.mux[c] == (int)s) { to.push_back(d[c].data()); q.push_back(quiet[c]); } residue(r, residues[map.subs[s].second], to, q, half); }
    for (size_t s = map.steps.size(); s--;) { float *a = d[map.steps[s].first].data(), *b = d[map.steps[s].second].data(); for (int i = 0; i < half; i++) { float x = a[i], y = b[i]; if (x > 0) { if (y > 0) b[i] = x - y; else { b[i] = x; a[i] = x + y; } } else if (y > 0) b[i] = x + y; else { b[i] = x; a[i] = x - y; } } }
    // Each block overlaps the one before; a short neighbour has a short edge.
    int le = m.big && !before ? small / 2 : half, re = m.big && !after ? small / 2 : half, ls = half / 2 - le / 2, rs = half + half / 2 - re / 2; const vector<float>&lw = windows[le == big / 2], &rw = windows[re == big / 2]; vector<vector<float>> out(channels, vector<float>(n));
    for (int c = 0; c < channels; c++) { if (!none[c]) drawFloor(floors[map.subs[map.mux[c]].first], ys[c], d[c].data(), half); else std::fill(d[c].begin(), d[c].end(), 0.f); imdct(d[c].data(), out[c].data(), n); float* o = out[c].data(); for (int i = 0; i < ls; i++) o[i] = 0; for (int i = 0; i < le; i++) o[ls + i] *= lw[i]; for (int i = 0; i < re; i++) o[rs + i] *= rw[re - 1 - i]; for (int i = rs + re; i < n; i++) o[i] = 0; }
    if (tailSize) { int was = tailSize / 2, count = tailSize / 4 + n / 4; // from the middle of the block before to the middle of this one
      ready.resize((size_t)count * channels); for (int c = 0; c < channels; c++) for (int i = 0; i < count; i++) { int b = i - tailSize / 4 + n / 4; float v = (i < was ? tail[c][i] : 0) + (b >= 0 ? out[c][b] : 0); ready[(size_t)i * channels + c] = (int16_t)std::max(-32768.f, std::min(32767.f, v * 32767.f)); } readyAt = 0; }
    for (int c = 0; c < channels; c++) tail[c].assign(out[c].begin() + half, out[c].end()); tailSize = n; return true;
  }
  size_t read(int16_t* out, size_t frames) override {
    size_t done = 0; while (done < frames) { size_t have = (ready.size() - readyAt) / channels; if (!have) { ready.clear(); readyAt = 0; if (broken || !nextPacket() || !sound()) { broken = true; break; } continue; } size_t n = std::min(have, frames - done); memcpy(out + done * channels, &ready[readyAt], n * channels * 2); readyAt += n * channels; done += n; } return done;
  }
};
std::unique_ptr<Source> vorbis(const string& file) { auto v = std::make_unique<Vorbis>(); if (!v->open(file)) return nullptr; return v; }
}
