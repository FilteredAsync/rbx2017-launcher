#include "app/app.h"
#include "game/proxy.h"
#include "ui/fontfile.h"
#include <map>
#include <set>
// Checks of the parts that need no window: radon-test [what ...]
#include "base/base.h"
#include "app/app.h"
#include "app/reports.h"
#include "avatar/character.h"
#include "app/themepack.h"
#include "base/audio.h"
#include "base/pack.h"
#include "game/pcid.h"
#include "base/assets.h"
#include "ui/text.h"
#include "ui/image.h"
#include "game/relay.h"
#include "ui/node.h"
#include "net/net.h"
#include <thread>
#include <cstdio>

int pageTest(const string& file, const string& fontFolder, const string& out);
static int bad = 0, good = 0;
#define CHECK(x) do { if (x) good++; else { bad++; printf("FAILED %s:%d  %s\n", __FILE__, __LINE__, #x); } } while (0)

static void base() {
  bool ok = false;
  Json j = Json::parse("{\"a\":[1,2.5,-3e2,\"x\\n\\u00e9\\ud83d\\ude00\"],\"b\":{\"c\":true,\"d\":null}}", &ok);
  CHECK(ok); CHECK(j["a"][0].i() == 1); CHECK(j["a"][1].n() == 2.5); CHECK(j["a"][2].n() == -300); CHECK(j["a"][3].s() == "x\n\xC3\xA9\xF0\x9F\x98\x80"); CHECK(j["b"]["c"].b()); CHECK(j["b"]["d"].isNull()); CHECK(j["nothing"]["at all"].isNull());
  CHECK(Json::parse(j.dump()) == j); CHECK(Json::parse(j.dump(2)) == j);
  Json::parse("{\"a\":", &ok); CHECK(!ok);
  Json::parse(string(5000, '['), &ok); CHECK(!ok);
  CHECK(str(1.5) == "1.5"); CHECK(str(3.0) == "3"); CHECK(str(0.1) == "0.1");
  CHECK(matches("rbx-123", "[a-z]+-\\d+")); CHECK(!matches("rbx-", "[a-z]+-\\d+")); CHECK(matches("abcdef0123456789.mp3", "[0-9a-f]{16}\\.mp3"));
  CHECK(files::joinPath("C:\\a", "b") == (files::SEP == '\\' ? "C:\\a\\b" : "C:\\a/b"));
  CHECK(files::nameOf("a/b\\c.txt") == (files::SEP == '\\' ? "c.txt" : "b\\c.txt")); CHECK(files::extensionOf("x/Y.PNG") == ".png");
  CHECK(urlPart("a b&c/\xC3\xA9") == "a%20b%26c%2F%C3%A9"); CHECK(urlDecode("a%20b%26") == "a b&");
  CHECK(base64("hello", 5) == "aGVsbG8="); Bytes b; CHECK(unbase64("aGVsbG8=", b) && asText(b) == "hello");
  CHECK(parseIso("2026-12-31T23:59:58.123Z") == 1798761598123LL); CHECK(isoTime(1798761598123LL) == "2026-12-31T23:59:58.123Z");
  CHECK(sha256("abc", 3) == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  CHECK(hex(sha1("abc", 3).data(), 20) == "a9993e364706816aba3e25717850c26c9cd0d89d");
  Sha512 s; s.add("abc", 3); u8 o[64]; s.done(o); CHECK(starts(hex(o, 64), "ddaf35a193617abacc417349ae204131"));
  CHECK(toUtf16("a\xC3\xA9").size() == 2);
}

static void packing() {
  Bytes data; for (int i = 0; i < 300000; i++) data.push_back(u8(i * i >> 7 ^ (i % 977 < 400 ? i % 13 : randomNumber() & 15)));
  for (auto k : {pack::Kind::Raw, pack::Kind::Zlib, pack::Kind::Gzip}) { Bytes p = pack::deflate(data.data(), data.size(), k), q; CHECK(pack::inflate(p.data(), p.size(), q, k) && q == data); p.resize(p.size() / 2); q.clear(); CHECK(!pack::inflate(p.data(), p.size(), q, k)); }
  for (const Asset* a = ASSETS; a->name; a++) CHECK(asset(a->name).size() == a->full);
}

static void zstd(const string& file, const string& size) {
  files::File f; CHECK(f.openRead(file));
  Sha256 sum; i64 n = 0; int names = 0; string problem; pack::Untar tar;
  tar.onFile = [&](const string&, i64) { names++; return true; }; tar.onData = [&](const u8*, size_t) { return true; }; tar.onEnd = [] { return true; };
  double t = ticksMs();
  bool ok = pack::unzstd([&](u8* p, size_t k) { return f.read(p, k); }, [&](const u8* p, size_t k) { sum.add(p, k); n += k; return tar.feed(p, k); }, problem);
  printf("zstd %s: %d, %lld bytes, %d files, %.0f ms, %s %s\n", files::nameOf(file).c_str(), ok, (long long)n, names, ticksMs() - t, sum.hex().c_str(), (problem + tar.problem).c_str());
  CHECK(ok); if (!size.empty()) CHECK(str((long long)n) == size);
}

static void picture(const string& from, const string& to, int w, int h) {
  Bytes d; CHECK(files::read(from, d));
  string problem; BitmapRef b;
  if (looksLikeSvg(d)) { auto s = Svg::read(asText(d)); CHECK(s != nullptr); if (!s) return; b = s->draw(w ? w : (int)s->w, h ? h : (int)s->h, 0xFF223344); }
  else { b = readImage(d, problem); if (b && w) b = resized(*b, w, h); }
  CHECK(b != nullptr); if (!b) { printf("%s: %s\n", from.c_str(), problem.c_str()); return; }
  CHECK(files::write(to, writePng(b->surface())));
  Bytes again; files::read(to, again); auto c = readImage(again, problem); CHECK(c && c->px == b->px);
}

// Lines that run from right to left: where the caret stands and what a click meets.
static void lines() {
  Style st; st.size = 16; st.family = fontFamily("Arial, sans-serif"); vector<Glyph> g; bool sp = false; float all = 0;
  text::shape(st, "ab \xD7\x90\xD7\x91\xD7\x92 12", true, sp, g); for (auto& k : g) all += k.adv; float three = g[3].adv + g[4].adv + g[5].adv, nums = g[6].adv + g[7].adv + g[8].adv, lead = g[0].adv + g[1].adv + g[2].adv; auto near_ = [](float a, float b) { return std::fabs(a - b) < .01f; };
  CHECK(near_(text::placeOf(g.data(), g.size(), 3), lead + nums + three)); CHECK(near_(text::placeOf(g.data(), g.size(), 7), lead)); CHECK(near_(text::placeOf(g.data(), g.size(), g.size()), all));
  CHECK(text::letterAt(g.data(), g.size(), lead + nums + three - 1) == 3 && text::letterAt(g.data(), g.size(), 0) == 0); int parts = 0; text::covered(g.data(), g.size(), 1, 4, [&](float, float) { parts++; }); CHECK(parts == 2);
  g.clear(); sp = false; text::shape(st, "\xD9\x84\xD8\xA7", true, sp, g); CHECK(g.size() == 2 && g[1].adv == 0 && g[0].adv > 0);
}
static void styles() {
  auto sheet = std::make_shared<Sheet>();
  double t = ticksMs();
  for (const char* n : {"style.css", "views.css", "theme-web.css"}) sheet->parse(assetText(n));
  printf("%zu rules, %zu media, %zu keyframes, %.1f ms\n", sheet->rules.size(), sheet->media.size(), sheet->keyframes.size(), ticksMs() - t);
  CHECK(sheet->rules.size() > 1000);
}

static void net(const string& url, int times) {
  double t = ticksMs(); std::atomic<int> right{0}; std::atomic<i64> size{0}; vector<std::thread> all; http::Answer one = http::run({"GET", url}); double first = ticksMs() - t;
  for (int k = 0; k < 4 && times > 1; k++) all.emplace_back([&, k] { for (int i = k; i < times; i += 4) { http::Ask a; a.url = url; auto r = http::run(a); if (r.ok()) right++; size += r.body.size(); } });
  for (auto& x : all) x.join();
  printf("%-60s %d %s  %zu bytes, %.0f ms", url.c_str(), one.status, one.problem.c_str(), one.body.size(), first); if (times > 1) printf(";  %d of %d right, %.1f ms each", right.load(), times, (ticksMs() - t - first) / times); printf("\n");
}

#ifdef _WIN32
#include "game/win_place.h"
#include "game/win_guard.h"
// place <exe> <times> <none|forget|copy> [keep]: where the program would start, each time; it never runs
static void placing(const string& exe, int times, const string& how, bool keep) {
  std::set<u32> seen; u32 before = 0; int same = 0; double ms = 0; vector<HANDLE> kept;
  for (int i = 0; i < times; i++) {
    string file = exe; double t = ticksMs(); if (how == "forget") { if (!place::forget(exe)) printf("could not: %s\n", systemError(GetLastError()).c_str()); } else if (how == "copy") { file = exe + "." + str(i) + ".exe"; files::copy(exe, file); }
    STARTUPINFOW si{sizeof si}; PROCESS_INFORMATION pi{}; if (!CreateProcessW(wide(file).c_str(), nullptr, nullptr, nullptr, FALSE, CREATE_SUSPENDED, nullptr, nullptr, &si, &pi)) { printf("start: %s\n", systemError(GetLastError()).c_str()); return; }
    ms += ticksMs() - t; u32 at = place::baseOf(pi.hProcess); if (at == before) same++; before = at; seen.insert(at); if (i < 12) printf("%08X ", at); CloseHandle(pi.hThread);
    if (keep && !i) { kept.push_back(pi.hProcess); continue; } TerminateProcess(pi.hProcess, 0); WaitForSingleObject(pi.hProcess, 2000); CloseHandle(pi.hProcess); if (how == "copy") DeleteFileW(wide(file).c_str());
  }
  for (HANDLE h : kept) { TerminateProcess(h, 0); CloseHandle(h); } printf("\n%s: %d starts, %d addresses, %d times the same as before, %.1f ms a start\n", how.c_str(), times, (int)seen.size(), same, ms / times);
}
#endif
#include "app/migrate.h"
#include "game/files.h"
// files <server> <check|get|stop:ms>...: the game files of RADON_TEST_ROOT
static void fileTest(const string& server, const vector<string>& todo) {
  string problem; if (!app::find(problem)) { printf("%s\n", problem.c_str()); return; }
  Files& f = gameFiles(); std::map<string, int> phases; f.onProgress = [&](const Json& j) { phases[j["phase"].s()]++; };
  for (auto& what : todo) {
    double t = ticksMs();
    if (what == "check") { auto r = f.check(server, nullptr); printf("check %s installed=%s available=%s size=%.0f intact=%d %s\n", r.state.c_str(), r.installed.c_str(), r.available.c_str(), r.size, r.intact, r.error.c_str()); continue; }
    if (starts(what, "stop:")) { double ms = toNumber(what.substr(5)); std::thread([&f, ms] { std::this_thread::sleep_for(std::chrono::milliseconds((int)ms)); f.cancel(); }).detach(); }
    Reply r = f.download(server); string seen; for (auto& p : phases) seen += p.first + "=" + str(p.second) + " "; phases.clear();
    printf("get %s %s | %s| %.0f ms\n", r.ok ? "ok" : r.cancelled ? "cancelled" : "failed", r.ok ? r.data.dump().c_str() : r.error.c_str(), seen.c_str(), ticksMs() - t);
  }
}
#ifdef _WIN32
// What another program could do to ours: stop it, or write into the filling
// between its functions (bytes 0: put it right again).
static void suspend(DWORD id) { HANDLE h = OpenProcess(PROCESS_SUSPEND_RESUME, FALSE, id); auto f = (LONG(NTAPI*)(HANDLE))GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "NtSuspendProcess"); printf("%s\n", h && f(h) >= 0 ? "stopped" : ("not stopped: " + systemError(GetLastError())).c_str()); }
static void poke(DWORD id, int bytes) {
  HANDLE h = OpenProcess(PROCESS_VM_OPERATION | PROCESS_VM_READ | PROCESS_VM_WRITE | PROCESS_QUERY_INFORMATION, FALSE, id); u32 base = h ? place::baseOf(h) : 0; if (!base) { printf("could not open it\n"); return; } vector<u8> b(0x1000); SIZE_T got; ReadProcessMemory(h, (void*)(uintptr_t)base, b.data(), b.size(), &got); auto* nt = (IMAGE_NT_HEADERS32*)&b[((IMAGE_DOS_HEADER*)b.data())->e_lfanew]; auto* s = IMAGE_FIRST_SECTION(nt); vector<u8> t(s->Misc.VirtualSize); ReadProcessMemory(h, (void*)(uintptr_t)(base + s->VirtualAddress), t.data(), t.size(), &got);
  for (size_t i = t.size() / 2; i + 9 < t.size(); i++) { int k = 0; while (k < 9 && (t[i + k] == 0xCC || t[i + k] == 0x90)) k++; if (k < 9) continue; u32 at = base + s->VirtualAddress + (u32)i; u8 with[8]; memset(with, bytes ? 0x90 : 0xCC, 8); DWORD old; VirtualProtectEx(h, (void*)(uintptr_t)at, 8, PAGE_EXECUTE_READWRITE, &old); BOOL ok = WriteProcessMemory(h, (void*)(uintptr_t)at, with, bytes ? bytes : 8, &got); VirtualProtectEx(h, (void*)(uintptr_t)at, 8, old, &old); printf("%s at %08X\n", ok ? "written" : "not written", at); return; }
}
#endif
// A theme's font: every letter drawn, then again with the file broken in places.
static void fontTest(const string& file, int times) {
  Bytes whole; files::read(file, whole, 64u << 20); int read = 0, drawn = 0; u32 seed = 7; auto next = [&] { seed = seed * 1103515245 + 12345; return seed >> 8; };
  for (int i = 0; i <= times; i++) {
    Bytes b = whole; if (i) { int n = 1 + next() % 12; for (int k = 0; k < n; k++) b[i % 3 ? next() % std::min<size_t>(b.size(), 2000) : next() % b.size()] = (u8)next(); if (i % 5 == 0) b.resize(next() % b.size()); }
    FontFile f; if (!f.read(b)) continue; read++; text::Image im; for (int g = 0; g < 400; g++) if (f.raster((u16)g, 8.f + i % 40, .25f * (g & 3), g & 1, im)) drawn++;
  }
  printf("%d files read of %d, %d letters drawn\n", read, times + 1, drawn);
}

int main(int n, char** v) {
  string what = n > 1 ? v[1] : "all";
  if (what == "zstd") zstd(v[2], n > 3 ? v[3] : "");
  else if (what == "picture") picture(v[2], v[3], n > 4 ? atoi(v[4]) : 0, n > 5 ? atoi(v[5]) : 0);
  else if (what == "net") { onlyOwnRoots = getenv("OWNROOTS") != nullptr; int times = atoi(v[2]); for (int i = 3; i < n; i++) net(v[i], times); return 0; }
  else if (what == "page") { for (int i = 4; i < n; i++) pageTest(v[i], v[2], v[3]); return 0; }
#ifdef _WIN32
  else if (what == "threads") { int all = 0, still = 0; bool ok = guard::threadsOf(atoi(v[2]), all, still); printf("%d: %d of %d stand still\n", ok, still, all); return 0; }
  else if (what == "suspend") { suspend(atoi(v[2])); return 0; }
  else if (what == "poke") { poke(atoi(v[2]), atoi(v[3])); return 0; }
  else if (what == "place") { placing(v[2], atoi(v[3]), v[4], n > 5); return 0; }
#endif
  else if (what == "ecdsa") { // lines of key, hash, signature (hex), then 1 or 0: what has to come out
    int right = 0, wrong = 0; char line[1024]; double t = ticksMs(); while (fgets(line, sizeof line, stdin)) { auto w = split(trim(line), " "); if (w.size() < 4) continue; Bytes b[3]; for (int i = 0; i < 3; i++) for (size_t k = 0; k + 1 < w[i].size(); k += 2) b[i].push_back((u8)strtol(w[i].substr(k, 2).c_str(), nullptr, 16)); (ecdsaP256(b[0].data(), b[1].data(), b[2].data()) == (w[3] == "1") ? right : wrong)++; }
    printf("%d right, %d wrong, %.1f ms each\n", right, wrong, (ticksMs() - t) / (right + wrong)); return 0;
  }
  else if (what == "relay") { Relay r; string problem; if (!r.start(v[2], problem)) { printf("%s\n", problem.c_str()); return 1; } printf("%d %s\n", r.port(), r.target().c_str()); fflush(stdout); std::this_thread::sleep_for(std::chrono::seconds(atoi(v[3]))); return 0; }
#ifdef _WIN32
  else if (what == "studio") { // studio <root>: its addresses to this PC; studio <root> back; with RADON_TEST_PROXY set
    app::test = true; app::useRoot(v[2]); string why; bool ok = studio::point(n > 3, why); printf("%s %s, direct: %d\n", ok ? "right" : "WRONG", why.c_str(), studio::direct()); return ok ? 0 : 1;
  }
  else if (what == "carry") { // carry <server> <seconds>: passes on what this PC asks, as for Studio
    app::test = true; string why; if (!proxy::hold(v[2], why)) { printf("WRONG %s\n", why.c_str()); return 1; } std::this_thread::sleep_for(std::chrono::seconds(atoi(v[3]))); proxy::release(); return 0;
  }
#endif
  else if (what == "unbrotli") { // a file of many: each one's size in 4 bytes and then itself
    Bytes in, out; files::read(v[2], in); for (size_t at = 0; at + 4 <= in.size();) { u32 size; memcpy(&size, &in[at], 4); at += 4; if (size > in.size() - at) break; Bytes one(in.begin() + at, in.begin() + at + size); at += size; bool ok = pack::unbrotli(one.data(), one.size(), out, 32u << 20); printf("%s %zu %s\n", ok ? "right" : "broken", ok ? out.size() : 0, ok ? sha256(out).c_str() : ""); } return 0;
  }
  else if (what == "letters") { // every outline of a font: its box and its area, in the font's units
    Bytes b; files::read(v[2], b); FontFile f; if (!f.read(b)) { printf("not read\n"); return 1; } int count = f.table("maxp")[4] << 8 | f.table("maxp")[5];
    for (int g = 0; g < count; g++) { Path p; p.detail = 1; bool ok = f.outline((u16)g, p, Affine{1, 0, 0, 1, 0, 0}); double area = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (auto& l : p.lines) for (size_t i = 0; i < l.size(); i++) { auto& a = l[i]; auto& c = l[(i + 1) % l.size()]; area += (double)a.x * c.y - (double)c.x * a.y; if (l.size() > 1) { x0 = std::min<double>(x0, a.x); x1 = std::max<double>(x1, a.x); y0 = std::min<double>(y0, a.y); y1 = std::max<double>(y1, a.y); } } printf("%d %d %.0f %.0f %.0f %.0f %.0f\n", g, ok, x0, y0, x1, y1, area / 2); } return 0;
  }
  else if (what == "font") { fontTest(v[2], atoi(v[3])); return 0; }
  else if (what == "storage") { printf("%s\n", migrate::storage(v[2]).dump(1).c_str()); return 0; }
  else if (what == "theme") { string problem; Json p = themepack::check(files::readText(v[2]), problem); printf("%s\n", p ? p.dump().c_str() : problem.c_str()); return 0; }
  else if (what == "audio") { // a sound file as 16 bit samples, and how the fast transform does against the plain one
    double worst = 0; for (int n : {64, 256, 2048}) { vector<float> x(n / 2), y(n); for (auto& v : x) v = (float)((int)(randomNumber() % 2001) - 1000) / 1000; audio::imdct(x.data(), y.data(), n); for (int t = 0; t < n; t += 7) { double z = 0; for (int k = 0; k < n / 2; k++) z += x[k] * cos(3.14159265358979 / (n / 2) * (t + .5 + n / 4.) * (k + .5)); worst = std::max(worst, fabs(z - y[t])); } }
    auto s = audio::open(v[2]); if (!s) { printf("it can't be played\n"); return 1; } files::File f; f.openWrite(v[3]); vector<int16_t> b(4410 * s->channels); double t = ticksMs(); size_t all = 0; while (size_t n = s->read(b.data(), 4410)) { f.write(b.data(), n * 2 * s->channels); all += n; } printf("{\"rate\":%d,\"channels\":%d,\"frames\":%d,\"ms\":%.1f,\"worst\":%g}\n", s->rate, s->channels, (int)all, ticksMs() - t, worst); return 0;
  }
  else if (what == "avatar") { // <look> <out> [turn]: a character as the avatar page shows it, and its two pictures; -> how long each took
    string problem; if (!app::find(problem)) { printf("%s\n", problem.c_str()); return 1; } Json j = Json::parse(files::readText(v[2])); character::Look l; l.r15 = j["avatarType"].s() == "R15"; for (auto& c : j["bodyColors"].entries()) l.colors[c.first] = c.second.i(); for (auto& a : j["assets"].items()) l.assets.push_back({a["id"].text(), a["typeId"].i()}); float turn = n > 4 ? (float)toNumber(v[4]) : -.45f; string out = v[3];
    double t = ticksMs(); auto c = character::build(l); double built = ticksMs() - t; size_t corners = 0; for (auto& s : c->all) corners += s.mesh->at.size(); t = ticksMs(); auto quick = character::preview(*c, turn, 300, 400, false); double fast = ticksMs() - t; t = ticksMs(); auto fine = character::preview(*c, turn, 300, 400, true); double slow = ticksMs() - t; files::write(out + "-view.png", asText(writePng(fine->surface()))); files::write(out + "-full.png", asText(character::snapshot(*c, false, 420))); files::write(out + "-head.png", asText(character::snapshot(*c, true, 420)));
    printf("built in %.0f ms, %d things, %d corners; drawn in %.1f ms, with soft edges %.1f ms\n", built, (int)c->all.size(), (int)corners, fast, slow); return 0;
  }
  else if (what == "pc") { string a = pcMarks().dump(); printf("%s %s\n", a.c_str(), a == pcMarks().dump() ? "the same twice" : "WRONG"); return 0; }
  else if (what == "scrub") { string t = scrubbed(files::readText(v[2]), vector<string>(v + 4, v + n), v[3]); fwrite(t.data(), 1, t.size(), stdout); return 0; }
  else if (what == "files") { fileTest(v[2], vector<string>(v + 3, v + n)); return 0; }
  else { base(); packing(); styles(); lines(); }
  printf("%d right, %d wrong\n", good, bad);
  return bad ? 1 : 0;
}
