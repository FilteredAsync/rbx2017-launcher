#include "app/migrate.h"
#include "app/app.h"
#include <functional>
#include <map>

namespace migrate {

// --- LevelDB, as far as reading goes ------------------------------------------------------------------------
// Its tables and logs hold changes with rising numbers; the highest one of
// every key is what counts.

struct Entry { u64 at = 0; bool gone = false; string value; };
using Keys = std::map<string, Entry>;

struct Reader {
  const u8* p; size_t n, i = 0; bool ok = true;
  Reader(const u8* a, size_t b) : p(a), n(b) {}
  u64 number() { u64 v = 0; for (int s = 0; s < 64; s += 7) { if (i >= n) { ok = false; return 0; } u8 c = p[i++]; v |= (u64)(c & 127) << s; if (!(c & 128)) return v; } ok = false; return 0; }
  u64 fixed(int bytes) { u64 v = 0; if (n - i < (size_t)bytes) { ok = false; return 0; } for (int k = 0; k < bytes; k++) v |= (u64)p[i++] << (8 * k); return v; }
  string text(u64 size) { if (size > n - i) { ok = false; return ""; } string s((const char*)p + i, (size_t)size); i += (size_t)size; return s; }
};
static void take(Keys& all, string key, u64 at, bool gone, string value) { auto& e = all[std::move(key)]; if (at >= e.at) { e.at = at; e.gone = gone; e.value = std::move(value); } }

static void changes(const Bytes& b, Keys& all) { // one record of a log: first number, how many, then each
  Reader r(b.data(), b.size()); u64 at = r.fixed(8), count = r.fixed(4);
  for (u64 k = 0; k < count && r.ok; k++) { u64 kind = r.fixed(1); string key = r.text(r.number()), value; if (kind == 1) value = r.text(r.number()); if (r.ok && kind < 2) take(all, std::move(key), at + k, kind == 0, std::move(value)); }
}
static void log(const Bytes& b, Keys& all) { // blocks of 32 KB with pieces: check sum, length, kind (whole, first, middle, last)
  Bytes whole; for (size_t at = 0; at + 7 <= b.size();) {
    size_t left = 32768 - at % 32768; if (left < 7) { at += left; continue; } size_t size = b[at + 4] | b[at + 5] << 8; int kind = b[at + 6]; if (kind < 1 || kind > 4 || size > left - 7 || at + 7 + size > b.size()) { at += left; whole.clear(); continue; }
    if (kind < 3) whole.clear(); whole.insert(whole.end(), b.begin() + at + 7, b.begin() + at + 7 + size); if (kind == 1 || kind == 4) { changes(whole, all); whole.clear(); } at += 7 + size;
  }
}
static bool unsnappy(const u8* p, size_t n, Bytes& out) {
  Reader r(p, n); u64 size = r.number(); if (!r.ok || size > (64u << 20)) return false; out.clear(); out.reserve((size_t)size);
  while (r.i < n && r.ok) {
    u8 tag = p[r.i++]; size_t length, back;
    if (!(tag & 3)) { length = tag >> 2; if (length > 59) length = (size_t)r.fixed((int)length - 59); length++; if (!r.ok || length > n - r.i) return false; out.insert(out.end(), p + r.i, p + r.i + length); r.i += length; continue; }
    if ((tag & 3) == 1) { length = 4 + ((tag >> 2) & 7); back = (size_t)(tag >> 5) << 8 | (size_t)r.fixed(1); } else { length = 1 + (tag >> 2); back = (size_t)r.fixed((tag & 3) == 2 ? 2 : 4); }
    if (!r.ok || !back || back > out.size() || out.size() + length > size) return false; for (size_t from = out.size() - back; length--; from++) out.push_back(out[from]);
  } return out.size() == size;
}
static bool block(const Bytes& file, u64 at, u64 size, Bytes& out) { if (at > file.size() || size + 5 > file.size() - at) return false; const u8* p = file.data() + at; if (p[size] == 1) return unsnappy(p, (size_t)size, out); if (p[size]) return false; out.assign(p, p + size); return true; }
static void entries(const Bytes& b, const std::function<void(const string&, const string&)>& each) { // keys share their beginning with the one before
  if (b.size() < 4) return; Reader tail(b.data() + b.size() - 4, 4); u64 marks = tail.fixed(4); if (marks > b.size() / 4 - 1) return; Reader r(b.data(), b.size() - 4 - (size_t)marks * 4); string key;
  while (r.i < r.n && r.ok) { u64 same = r.number(), more = r.number(), size = r.number(); if (!r.ok || same > key.size()) return; key = key.substr(0, (size_t)same) + r.text(more); string value = r.text(size); if (r.ok) each(key, value); }
}
static void table(const Bytes& b, Keys& all) { // the footer names the index, the index the blocks
  if (b.size() < 48) return; Reader foot(b.data() + b.size() - 48, 40); foot.number(); foot.number(); u64 at = foot.number(), size = foot.number(); Bytes index, data; if (!foot.ok || !block(b, at, size, index)) return;
  entries(index, [&](const string&, const string& where) { Reader w((const u8*)where.data(), where.size()); u64 from = w.number(), much = w.number(); if (!w.ok || !block(b, from, much, data)) return; entries(data, [&](const string& key, const string& value) { if (key.size() < 8) return; Reader t((const u8*)key.data() + key.size() - 8, 8); u64 mark = t.fixed(8); take(all, key.substr(0, key.size() - 8), mark >> 8, !(mark & 255), value); }); });
}

static string textOf(const string& s) { // first byte: 0 for UTF-16, 1 for Latin-1
  if (s.empty()) return ""; if (s[0] == 0) { std::u16string u; for (size_t i = 1; i + 1 < s.size(); i += 2) u += (char16_t)((u8)s[i] | (u8)s[i + 1] << 8); return fromUtf16(u.data(), u.size()); }
  std::u16string u; for (size_t i = 1; i < s.size(); i++) u += (char16_t)(u8)s[i]; return fromUtf16(u.data(), u.size());
}
Json storage(const string& folder) {
  Keys all; for (auto& e : files::list(folder)) { if (e.folder) continue; string n = lower(e.name); Bytes b; if (ends(n, ".log")) { if (files::read(files::joinPath(folder, e.name), b, 64u << 20)) log(b, all); } else if (ends(n, ".ldb") || ends(n, ".sst")) { if (files::read(files::joinPath(folder, e.name), b, 64u << 20)) table(b, all); } }
  Json out = Json::object(); for (const char* origin : {"_file://", "_radon-ui://app"}) { string start = string(origin) + '\0'; for (auto& k : all) if (!k.second.gone && starts(k.first, start)) out.set(textOf(k.first.substr(start.size())), textOf(k.second.value)); } // the second since 3.0; before that the pages were files
  return out;
}

static const char* const LEFT[] = {"Cache", "Code Cache", "GPUCache", "DawnCache", "DawnGraphiteCache", "DawnWebGPUCache", "GrShaderCache", "ShaderCache", "GraphiteDawnCache", "blob_storage", "Session Storage", "Shared Dictionary", "SharedStorage", "Network", "Service Worker", "VideoDecodeStats", "WebStorage", "databases", "IndexedDB", "Crashpad", "Partitions", "ui", "DIPS", "DIPS-wal", "Local State", "Preferences", "lockfile", "storage-moved", "Trust Tokens", "Trust Tokens-journal"};
void once() {
  string chromium = files::joinPath(app::data(), "Local Storage"); if (store::has("moved") || !files::isFolder(chromium)) return;
  Json old = storage(files::joinPath(chromium, "leveldb")); int count = 0; for (auto& k : old.entries()) if (!store::has(k.first)) { store::set(k.first, k.second.s()); count++; } store::set("moved", "1"); store::save();
  for (auto n : LEFT) { string f = files::joinPath(app::data(), n); if (files::isFolder(f)) files::removeTree(f); else if (files::exists(f)) files::removeFile(f); }
  app::log("launcher", "Took over " + str(count) + " settings of the launcher before.");
}
}
