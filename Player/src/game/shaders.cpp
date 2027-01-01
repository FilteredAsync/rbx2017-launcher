#include "game/shaders.h"
#include "game/shaderfiles.h"
#include "app/launcher.h"
#include "base/assets.h"
#include "base/pack.h"
#include "plat/sys.h"
#include <thread>
using namespace shaderfiles;

#ifdef _WIN32
#include "plat/win.h"
#include <winreg.h>
// An RTX card in a 64-bit Windows 10 or later (two programs drawing together need 1703).
static bool rtxCard() {
  BOOL wow = FALSE; IsWow64Process(GetCurrentProcess(), &wow); if ((!wow && sizeof(void*) == 4)) return false; string n = sys::systemName(); auto p = split(n.substr(8), "."); if (p.size() < 3 || toInt(p[0]) < 10 || toInt(p[2]) < 15063) return false;
  HKEY all; if (RegOpenKeyExW(HKEY_LOCAL_MACHINE, L"SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}", 0, KEY_READ | KEY_WOW64_64KEY, &all)) return false; bool found = false; wchar_t name[256];
  for (DWORD i = 0;; i++) { DWORD size = 256; if (RegEnumKeyExW(all, i, name, &size, nullptr, nullptr, nullptr, nullptr)) break; wchar_t text[512]; DWORD bytes = sizeof text; if (!RegGetValueW(all, name, L"DriverDesc", RRF_RT_REG_SZ, nullptr, text, &bytes)) { string d = upper(narrow(text)); size_t a = d.find("NVIDIA"); if (a != string::npos && d.find("RTX", a) != string::npos) found = true; } } RegCloseKey(all); return found;
}
#else
static bool rtxCard() { return false; }
#endif

namespace shaders {
Signal<> picked;
static const char* const LEVELS[] = {"off", "low", "medium", "high", "rays"}; static const char* const NAMES[] = {"Off", "Low", "Medium", "High", "Ray tracing"};
static const string REMOVED = "Your antivirus may have removed them."; static const char* const EXAMPLE = "comic";
constexpr double EARLY = 60; // seconds: a game that closes sooner may have closed because of the DLL
constexpr int OWN_MOST = 20, ON_MOST = 8, PACKS_MOST = 20; constexpr size_t DLL_MOST = 8 << 20;
static bool level(const string& s) { for (auto l : LEVELS) if (s == l) return true; return false; }
static bool rateOk(double r) { return r == 60 || r == 120 || r == 144 || r == 240 || r == 0; }
static bool scaleOk(double r) { return r == 100 || r == 75 || r == 50; }
static bool modelOk(const string& s) { return isOneOf(s, {"off", "4", "4.5"}); }
static bool isHash(const string& s) { return matches(s, "[0-9a-f]{64}"); }
static bool effectName(const string& s) { return matches(s, "[a-f0-9]{16}"); }
static bool packName(const string& s) { return matches(s, "[a-z0-9-]{1,32}"); }

static string at(const string& name) { return files::joinPath(app::data(), "shaders", name); }
static string gameFile() { return at("game.txt"); }
static string keptDll() { return at("radonfx.dll"); }
static string effectFile(const string& id) { return files::joinPath(at("effects"), id + ".hlsl"); }
static string packFile(const string& id) { return files::joinPath(at("packs"), id + ".radonfx"); }
static string hostDll() { return app::inRoot("Webserver/node/shaders/radonfx.dll"); } // on a host's PC
#ifdef _WIN32
static string forGame(const string& f) { return f; }
#else
static string forGame(const string& f) { return "Z:" + replaced(f, "/", "\\"); } // under Wine, this PC's folders are drive Z
#endif
static void log(const string& s) { app::log("play", s); }

// --- what is kept: settings.json -------------------------------------------------------------
static std::recursive_mutex lock; using Lock = std::lock_guard<std::recursive_mutex>;
struct Kept { string level = "off", dlss = "off", pack, noIdle, note; double strength = 1; int rate = 60, scale = 100, crashes = 0; vector<string> own, placed; Json effects = Json::object(), packs = Json::object(); bool skip = false; };
static Kept& kept() {
  static Kept k; static bool read = false; if (read) return k; read = true; Json j = files::readJson(at("settings.json")); if (level(j["level"].s())) k.level = j["level"].s(); if (j["strength"].isNumber()) k.strength = std::min(1., std::max(0., j["strength"].n())); if (j["rate"].isNumber() && rateOk(j["rate"].n())) k.rate = j["rate"].i(); if (j["scale"].isNumber() && scaleOk(j["scale"].n())) k.scale = j["scale"].i(); if (modelOk(j["dlss"].s())) k.dlss = j["dlss"].s();
  for (auto& i : j["own"].items()) if (effectName(i.s()) && k.own.size() < OWN_MOST) k.own.push_back(i.s()); if (j["effects"].isObject()) k.effects = j["effects"]; k.pack = j["pack"].s(); if (j["packs"].isObject()) k.packs = j["packs"]; for (auto& i : j["placed"].items()) if (isHash(i.s())) k.placed.push_back(i.s()); k.crashes = j["crashes"].i(); k.skip = j["skip"].isBool() && j["skip"].b(); if (isHash(j["noIdle"].s())) k.noIdle = j["noIdle"].s(); k.note = line(j["note"].s(), 200); return k;
}
static void save() { Kept& k = kept(); files::writeJson(at("settings.json"), Json::object({{"level", k.level}, {"strength", k.strength}, {"rate", k.rate}, {"scale", k.scale}, {"dlss", k.dlss}, {"own", Json::of(k.own)}, {"effects", k.effects}, {"pack", k.pack}, {"packs", k.packs}, {"placed", Json::of(k.placed)}, {"crashes", k.crashes}, {"skip", k.skip}, {"noIdle", k.noIdle}, {"note", k.note}})); }

// --- DLSS: NVIDIA's smooth edges. Its file is for 64-bit programs, so the DLL starts a small
// one of ours for it; that one comes from the server, NVIDIA's own only ever from NVIDIA. -----
namespace dlss {
static const char* const ADDRESS = "https://raw.githubusercontent.com/NVIDIA/DLSS/v310.5.0/lib/Windows_x86_64/rel/nvngx_dlss.dll"; constexpr double SIZE = 54778992; static const char* const ID = "220fd1b9e522a279e9fcf11e0b03e8abd91cf58d"; // what git calls the file
static int able = -1, loading = -1; static string problem; static bool getting = false;
static string helperFile() { return files::joinPath(at("dlss"), "radondlss.exe"); } static string file() { return files::joinPath(at("dlss"), "nvngx_dlss.dll"); }
static bool haveFile() { return files::sizeOf(file()) == (i64)SIZE; }
static bool look() { { Lock g(lock); if (able >= 0) return able == 1; } bool a = rtxCard(); Lock g(lock); able = a; return a; }
static string helper() { Lock g(lock); return able == 1 && problem.empty() && loading < 0 && haveFile() && files::exists(helperFile()) ? helperFile() : ""; }
static void wrong(const string& s) { Lock g(lock); problem = s; }
static Json about() { Lock g(lock); return able == 1 ? Json::object({{"file", haveFile()}, {"loading", loading < 0 ? Json() : Json(loading)}, {"problem", problem}}) : Json(); }
}
static string helperOn() { Lock g(lock); return kept().dlss == "off" ? "" : dlss::helper(); }
static bool wanted() { Lock g(lock); return kept().level != "off" || kept().scale < 100 || !helperOn().empty(); }

// --- effects and packs -----------------------------------------------------------------------
string exampleText() { return assetText("comic.hlsl"); }
static string effectText(const string& id) { if (id != EXAMPLE) return files::readText(effectFile(id)); string t = exampleText(); if (files::readText(effectFile(id)) != t) files::write(effectFile(id), t); return t; } // the game can't read inside this program
static Json sliderList(const vector<Slider>& all, const Json& values) { Json l = Json::list(); for (size_t i = 0; i < all.size(); i++) l.push(Json::object({{"name", all[i].name}, {"min", all[i].min}, {"max", all[i].max}, {"value", within(all[i], values[i])}})); return l; }
static Json effects() {
  Kept& k = kept(); Json out = Json::list(); vector<string> ids = {EXAMPLE}; ids.insert(ids.end(), k.own.begin(), k.own.end()); for (auto& id : ids) { Effect e; string problem; if (!readEffect(effectText(id), "Effect", e, problem)) continue; const Json& s = k.effects[id]; out.push(Json::object({{"name", e.name}, {"author", e.author}, {"id", id}, {"example", id == EXAMPLE}, {"on", s["on"].isBool() && s["on"].b()}, {"problem", line(s["problem"].s(), 300)}, {"sliders", sliderList(e.sliders, s["values"])}})); } return out;
}
static const string& packKey() { static string k = trim(assetText("pack-key.txt")); return k; }
struct Seen { string key, problem; Pack pack; }; static std::map<string, Seen> seenPacks; // reading one checks its signature
static const Seen* readPackOf(const string& id) { string f = packFile(id); i64 size = files::sizeOf(f); if (size < 0) return nullptr; string key = str((long long)size) + " " + str((long long)files::modifiedMs(f)); auto& s = seenPacks[id]; if (s.key != key) { s = Seen(); s.key = key; Bytes b; files::read(f, b, PACK_MOST + 1); readPack(b, packKey(), s.pack, s.problem); } return &s; }
static Json packs() {
  Kept& k = kept(); Json out = Json::list(); for (auto& e : k.packs.entries()) { if (!packName(e.first) || out.size() >= PACKS_MOST) continue; const Seen* s = readPackOf(e.first);
    if (!s || !s->problem.empty()) { out.push(Json::object({{"id", e.first}, {"name", e.first}, {"author", ""}, {"version", ""}, {"about", ""}, {"base", ""}, {"sliders", Json::list()}, {"picture", Json()}, {"on", false}, {"problem", s ? s->problem : "Its file is gone. Import it again."}})); continue; }
    const Pack& p = s->pack; out.push(Json::object({{"id", e.first}, {"name", p.name}, {"author", p.author}, {"version", p.version}, {"about", p.about}, {"base", p.base}, {"picture", p.picture.empty() ? Json() : Json(s->key)}, {"on", e.first == k.pack}, {"problem", line(e.second["problem"].s(), 200)}, {"sliders", sliderList(p.sliders, e.second["values"])}})); } return out;
}
static Json packOn() { Json all = packs(); for (auto& p : all.items()) if (p["on"].b()) return p; return Json(); }
string packPicture(const string& id) { Lock g(lock); const Seen* s = kept().packs.has(id) && packName(id) ? readPackOf(id) : nullptr; return s && s->problem.empty() ? s->pack.picture : ""; }

// Without a limit the game would take the whole processor of a PC that has only one.
static int gameRate(int rate) { static const bool one = sys::processors() == 1; return rate || !one ? rate : 240; }
// What the DLL reads (tools/shaders/src/settings.cpp).
static void writeGameFile() {
  Kept& k = kept(); string t = "level=" + k.level + "\nrate=" + str(gameRate(k.rate)) + "\nstrength=" + fmt("%.2f", k.strength) + "\n"; if (k.scale < 100) t += "scale=" + str(k.scale) + "\n"; auto sliders = [&](const Json& l) { for (auto& s : l.items()) t += "slider=" + str(s["value"].n()) + "\n"; };
  if (k.level != "off") { Json p = packOn(); if (p) { t += "pack=" + forGame(packFile(p["id"].s())) + "\n"; sliders(p["sliders"]); } Json all = effects(); for (auto& e : all.items()) if (e["on"].b()) { t += "effect=" + forGame(effectFile(e["id"].s())) + "\n"; sliders(e["sliders"]); } } string h = helperOn(); if (!h.empty()) t += "dlss=" + forGame(h) + "\nmodel=" + k.dlss + "\n"; files::write(gameFile(), t);
}

// --- the DLL ---------------------------------------------------------------------------------
static string currentDll() { for (auto& f : {keptDll(), hostDll()}) if (files::exists(f)) return f; return ""; }
static bool knows(const char* mark) { static string key; static Bytes b; string f = currentDll(); if (f.empty()) return false; string k = f + str((long long)files::sizeOf(f)) + " " + str((long long)files::modifiedMs(f)); static std::map<string, bool> said; if (k != key) { said.clear(); key = k; } auto i = said.find(mark); if (i != said.end()) return i->second; files::read(f, b); bool there = has(string_view((const char*)b.data(), b.size()), mark); b.clear(); b.shrink_to_fit(); return said[mark] = there; }
static Json server; static string problemNow; // what the server said about its DLL; why it cannot be used at the moment
static http::Answer fetch(const string& url, double ms) { http::Ask a; a.url = url; a.timeoutMs = ms; a.most = DLL_MOST + 1; a.headers.push_back({"X-Radon-Client", api::clientHeader()}); return http::run(a); }
static string addressOf(const string& base, const string& path) { return starts(path, "http://") || starts(path, "https://") ? path : base + (starts(path, "/") ? "" : "/") + path; }
static string why(const http::Answer& r) { return r.status ? "HTTP " + str(r.status) : r.problem; }

// The one this server has, downloaded when it is not here yet. url "" (offline
// play): the one there is. idle: for a game with the level off. -> its sha256;
// "" without a problem: this server wants none there
static string getDll(const string& url, bool idle, string& problem) {
  if (url.empty()) { string have = currentDll(); if (have.empty()) { problem = "Go online once to download the game graphics."; return ""; } if (have != keptDll()) { files::makeFolder(at("")); files::copy(have, keptDll()); } return sha256File(keptDll()); }
  http::Answer r = fetch(url + "/api/launcher/shaders", idle ? 3000 : 8000); if (!r.status) { problem = "Could not reach the server for the game graphics."; return ""; } Json about = r.ok() ? r.json() : Json(); string want = about["sha256"].s(); if (!isHash(want) || !(about["size"].n() > 0 && about["size"].n() <= DLL_MOST)) { problem = "Your server does not have the game graphics yet."; return ""; }
  { Lock g(lock); server = about; if (idle && (!about["idle"].isBool() || !about["idle"].b() || kept().noIdle == want)) return ""; } if (sha256File(keptDll()) == want) return want; Bytes b; if (sha256File(hostDll()) == want) files::read(hostDll(), b);
  else { r = fetch(addressOf(url, about["url"].s()), 60000); if (!r.ok()) { problem = "Could not download the game graphics (" + why(r) + ")."; return ""; } b = std::move(r.body); if (sha256(b) != want) { problem = "The game graphics did not download right. Try again."; return ""; } log("Downloaded the game graphics (" + str((long long)llround(b.size() / 1024.)) + " KB)."); }
  files::makeFolder(files::folderOf(keptDll())); if (!files::write(keptDll(), b)) { problem = "Could not keep the game graphics (" + files::lastError() + ")."; return ""; } return want;
}
static void getHelper(const Json& about, const string& url) { // the small program for DLSS; url "": the one there is
  if (url.empty()) { if (!files::exists(dlss::helperFile())) dlss::wrong("Go online once to download DLSS."); return; } string want = about["sha256"].s(); if (!isHash(want) || !(about["size"].n() > 0 && about["size"].n() <= DLL_MOST)) { dlss::wrong("Your server does not have DLSS yet."); return; } if (sha256File(dlss::helperFile()) == want) return;
  http::Answer r = fetch(addressOf(url, about["url"].s()), 60000); if (!r.ok()) { dlss::wrong("Could not download DLSS (" + why(r) + ")."); return; } if (sha256(r.body) != want) { dlss::wrong("DLSS did not download right. Try again."); return; } files::makeFolder(at("dlss")); files::write(dlss::helperFile(), r.body);
}
// In every version of our DLL, and in nobody else's: how a leftover is known when settings.json got lost.
static bool ours(const string& file, const string& hash) { Lock g(lock); for (auto& h : kept().placed) if (h == hash) return true; Bytes b; files::read(file, b, DLL_MOST * 4); string mark; for (char c : string("RADON_SHADERS_FILE")) { mark += c; mark += '\0'; } return has(string_view((const char*)b.data(), b.size()), mark); }
// Ours next to the game goes again; somebody else's stays (the protection ends
// the game for it). -> the sha256 of ours when it could not be removed
static string takeAway(const string& target) { string hash = sha256File(target); if (hash.empty() || !ours(target, hash)) return ""; files::removeFile(target); return files::exists(target) ? hash : ""; }
static bool place(const string& target, const string& hash, string& problem) {
  string there = sha256File(target); if (there == hash) return true; if (!there.empty() && !ours(target, there)) { problem = "Another program put its own d3d11.dll into the game's folder."; return false; }
  { Lock g(lock); auto& p = kept().placed; if (std::find(p.begin(), p.end(), hash) == p.end()) { p.push_back(hash); if (p.size() > 20) p.erase(p.begin()); save(); } } Bytes b; files::read(keptDll(), b); files::write(target, b); if (sha256File(target) != hash) { problem = REMOVED; return false; } return true;
}

// --- a game ----------------------------------------------------------------------------------
struct Running { string target, sha256; bool used = false, level = false; int picks = 0; }; static std::shared_ptr<Running> running; static bool sentThere = false, playing = false; static gamemenu::Rows sent; static int sentFor = 60; static int timer = 0; // sentFor: the rate picked here then
static Json learn();
static string targetOf(const string& exe) { return files::joinPath(files::folderOf(exe), "d3d11.dll"); }
static gamemenu::Rows rows() { Kept& k = kept(); sent = gamemenu::Rows(); sent.rate = gameRate(k.rate); sentFor = k.rate; sent.level = k.level; sent.ok = true; sentThere = true; playing = true; return sent; }
Ready without(const string& exe) { Lock g(lock); running = nullptr; Ready r; r.sha256 = takeAway(targetOf(exe)); r.rows = rows(); return r; }
static Ready failed(const string& exe, const string& why) { bool asked = wanted(); if (!asked) log("Without the game graphics. " + why); Ready r = without(exe); if (asked) { Lock g(lock); problemNow = why; r.note = "This game runs without the game graphics. " + why; log(r.note); } return r; } // nobody asked for it: an extra
Ready lost(const string& exe) { return failed(exe, REMOVED); }
Ready prepare(const string& url, const string& exe) {
  string target = targetOf(exe), problem; { Lock g(lock); running = nullptr; } bool model; { Lock g(lock); model = kept().dlss != "off"; } if (model) dlss::look(); bool idle = !wanted();
#ifdef _WIN32
  if (idle && !gamemenu::has(exe)) return without(exe);
#else
  if (idle) return without(exe);
#endif
  { Lock g(lock); Kept& k = kept(); if (k.skip && !idle) { k.skip = false; k.note = ""; save(); Ready r = without(exe); r.note = "The last game closed right away, so this one runs without the game graphics."; log(r.note); return r; } }
  string hash = getDll(url, idle, problem); if (hash.empty()) return problem.empty() ? without(exe) : failed(exe, problem); { Lock g(lock); if (idle && !knows("RADON MENU 1")) return without(exe); } if (!helperOn().empty()) { Json about; { Lock g(lock); about = server["dlss"]; } getHelper(about, url); } if (!place(target, hash, problem)) return failed(exe, problem);
  Lock g(lock); Kept& k = kept(); writeGameFile(); files::removeFile(gameFile() + ".status"); running = std::make_shared<Running>(); running->target = target; running->sha256 = hash; running->used = !idle; running->level = k.level != "off"; loop::post([] { if (timer) loop::cancel(timer); timer = loop::every(1000, [] { Lock g(lock); learn(); }); }); problemNow = ""; if (!idle) k.note = ""; Json p = packOn(); log("Game graphics: " + (p ? p["name"].s() + " on " : string()) + k.level + (!helperOn().empty() ? ", DLSS " + k.dlss : k.scale < 100 ? ", resolution " + str(k.scale) + "%" : "") + ".");
  Ready r; r.sha256 = hash; r.env.push_back({"RADON_SHADERS_FILE", forGame(gameFile())}); r.rows = rows(); return r;
}
static void changeLevel(const string& l) { Kept& k = kept(); k.level = l; k.pack = ""; k.crashes = 0; k.skip = false; k.noIdle = k.note = ""; if (running && l != "off") running->used = running->level = true; }
static void take(const string& l, int rate) { // picked in the game's menu
  Kept& k = kept(); string before = k.level; int beforeRate = k.rate; if (level(l) && l != k.level) changeLevel(l); if (rate >= 0 && rateOk(rate)) k.rate = rate; if (before == k.level && beforeRate == k.rate) return; save(); writeGameFile(); log("From the game's menu: shaders " + k.level + ", frame rate limit " + (k.rate ? str(k.rate) : string("none")) + "."); Json told = Json::object(); if (before != k.level) told.set("level", k.level); if (beforeRate != k.rate) told.set("rate", k.rate); loop::post([told] { picked(); launcher::gameSettingPicked(told); }); // the account has it, too
}
// Reads what the DLL says, and keeps what is wrong with an effect. -> null when it says nothing
static Json learn() {
  if (!running) return Json(); string t = files::readText(gameFile() + ".status"); if (t.empty()) return Json(); Status s = readStatus(t); Kept& k = kept(); bool changed = false; for (auto& e : s.effects) { Json now = k.effects[e.first]; if (!now.isObject() || now["problem"].s() == e.second) continue; now.set("problem", e.second); k.effects.set(e.first, now); changed = true; }
  if (!s.pack.empty() && k.packs[s.pack].isObject() && k.packs[s.pack]["problem"].s() != s.packProblem) { Json now = k.packs[s.pack]; now.set("problem", s.packProblem); k.packs.set(s.pack, now); changed = true; } if (changed) save(); if (s.picks != running->picks) { running->picks = s.picks; take(s.asked, s.rate); }
  return Json::object({{"card", s.card}, {"level", s.level}, {"problem", s.problem}, {"dlss", s.dlss}, {"scale", s.scale}});
}
string ended(const Ended* how) {
  Lock g(lock); Json status = learn(); Kept& k = kept(); playing = false; if (timer) { int t = timer; timer = 0; loop::post([t] { loop::cancel(t); }); }
  if (how && how->rows.ok && sentThere) take(how->rows.level != sent.level && k.level == sent.level ? how->rows.level : "", how->rows.rate != sent.rate && k.rate == sentFor ? how->rows.rate : -1); sentThere = false; // what the game kept, unless it was changed here meanwhile
  if (!running) return ""; auto r = running; running = nullptr; takeAway(r->target); if (!how || how->stopped || how->code == 0 || how->seconds >= EARLY) { if (how && how->seconds >= EARLY && k.crashes) { k.crashes = 0; save(); } return ""; }
  if (!r->used) { log("The game closed early with the game graphics off."); k.noIdle = r->sha256; save(); return ""; } // it did nothing, so only this one: no more of it until it is wanted, or there is another one
  k.crashes++; log("The game closed early with the game graphics on (" + (k.pack.empty() ? "" : k.pack + " on ") + k.level + ", DLSS " + k.dlss + ", resolution " + str(k.scale) + "%, " + (status["card"] ? status["card"].s() : "no graphics card seen") + ").");
  if (k.crashes >= 2) { k.level = k.dlss = "off"; k.pack = ""; k.scale = 100; k.crashes = 0; k.skip = false; k.note = "Turned off, because two games closed right away with it."; save(); return "The game graphics are off now, because two games closed right away with them."; }
  k.skip = true; k.note = "The last game closed right away, so the next one runs without."; save(); return "The next game runs without the game graphics.";
}
bool active() { Lock g(lock); return running && running->level; }

// --- the settings page -----------------------------------------------------------------------
Json info() {
  dlss::look(); Lock g(lock); Json status = learn(); Kept& k = kept(); string exe = app::clientExe(); bool hasRate = !files::exists(exe) || gamemenu::has(exe); Json model = dlss::about(); if (model) model.set("model", k.dlss); string scale = !helperOn().empty() ? "dlss" : k.scale == 100 ? "" : !currentDll().empty() && !knows("RADON SCALE 1") ? "old" : status["scale"].s();
#ifdef _WIN32
  Json key = "F8";
#else
  Json key;
#endif
  return Json::object({{"level", k.level}, {"strength", k.strength}, {"scale", k.scale}, {"note", k.note}, {"problem", problemNow}, {"rate", hasRate ? Json(k.rate) : Json()}, {"rateWaits", !running && playing && sentThere && sentFor != k.rate}, {"playing", status}, {"waits", !running && playing && wanted()}, {"scaleProblem", scale}, {"dlss", model}, {"key", key}, {"effects", effects()}, {"packs", packKey().empty() ? Json() : packs()}, {"packsWait", !k.pack.empty() && !currentDll().empty() && !knows("RADON PACK 1")}});
}
Json set(const Json& c, const string& url, string& problem) {
  bool fetchDll = false; { Lock g(lock); learn(); Kept& k = kept(); // something may have been picked in the game just now
    if (c.has("level")) { if (!level(c["level"].s())) { problem = "Unknown level."; return Json(); } if (c["level"].s() != k.level || !k.pack.empty()) changeLevel(c["level"].s()); } if (c.has("rate")) { if (!c["rate"].isNumber() || !rateOk(c["rate"].n())) { problem = "Unknown frame rate."; return Json(); } k.rate = c["rate"].i(); }
    if (c.has("scale")) { if (!c["scale"].isNumber() || !scaleOk(c["scale"].n())) { problem = "Unknown resolution."; return Json(); } k.scale = c["scale"].i(); k.crashes = 0; k.skip = false; k.noIdle = k.note = ""; if (running && k.scale < 100) running->used = true; } if (c["strength"].isNumber()) k.strength = std::min(1., std::max(0., c["strength"].n())); if (c.has("dlss") && !modelOk(c["dlss"].s())) { problem = "Unknown kind of DLSS."; return Json(); } }
  if (c.has("dlss")) { string m = c["dlss"].s(), p; { Lock g(lock); Kept& k = kept(); k.dlss = m; k.crashes = 0; k.skip = false; save(); } dlss::wrong(""); if (m != "off" && dlss::look()) { getDll(url, false, p); if (!p.empty()) dlss::wrong(p); else { Json about; { Lock g(lock); about = server["dlss"]; } getHelper(about, url); } } Lock g(lock); if (running && !helperOn().empty()) running->used = true; }
  { Lock g(lock); save(); writeGameFile(); if (c.has("level") || c.has("scale")) { problemNow = ""; fetchDll = (kept().level != "off" || kept().scale < 100) && !running; } } if (fetchDll) { string p; getDll(url, false, p); Lock g(lock); problemNow = p; } return info();
}
// Asks the DLL whether an effect compiles, in a process of its own that can be ended. "": fine, or it could not be asked
static string checkEffect(const string& file) {
#ifdef _WIN32
  string dll = currentDll(), out; if (dll.empty()) return ""; sys::Start s; s.file = sys::programFile(); s.args = {"--check-effect", dll, file}; int code = sys::runAndRead(s, out, 20000); if (code == (int)0xFFFFFFFF || (code == 1 && out.empty())) return "It takes too long to compile."; if (starts(out, "ok") || !starts(out, "bad")) return ""; string p = plain(trim(out.substr(3))); return p.empty() ? "It does not compile." : p;
#else
  return "";
#endif
}
static int effectsOn() { int n = 0; Json all = effects(); for (auto& e : all.items()) n += e["on"].b(); return n; }
Json importEffect(const string& file, const string& url, string& problem) {
  if (files::sizeOf(file) > 64 * 1024) { problem = "That file is too big for an effect (64 KB at most)."; return Json(); } string t = files::readText(file); if (starts(t, "\xEF\xBB\xBF")) t = t.substr(3); string base = files::nameOf(file); base = base.substr(0, base.rfind('.')); Effect e; if (!readEffect(t, base, e, problem)) return Json(); string id = effectId(e);
  { Lock g(lock); auto& own = kept().own; if (std::find(own.begin(), own.end(), id) == own.end() && own.size() >= OWN_MOST) { problem = "You have " + str(OWN_MOST) + " effects. Remove one first."; return Json(); } } Effect named; string p; readEffect(t, "", named, p); if (named.name == "Effect" && e.name != "Effect") t += "\n// name: " + e.name + "\n"; if (currentDll().empty()) getDll(url, false, p); files::write(effectFile(id), t); string wrong = checkEffect(effectFile(id)); // one without a name of its own gets the file's, so it is found again
  Lock g(lock); Kept& k = kept(); if (std::find(k.own.begin(), k.own.end(), id) == k.own.end()) k.own.push_back(id); const Json& before = k.effects[id]; bool on = wrong.empty() && !(before["on"].isBool() && !before["on"].b()); k.effects.set(id, Json::object({{"on", on}, {"values", before["values"].isList() ? before["values"] : Json::list()}, {"problem", wrong}})); if (on && effectsOn() > ON_MOST) { Json s = k.effects[id]; s.set("on", false); k.effects.set(id, s); } save(); writeGameFile(); log("Effect imported: " + e.name + (wrong.empty() ? "" : " (" + wrong + ")") + "."); return Json::object({{"name", e.name}, {"problem", wrong}});
}
static Json numbers(const Json& sliders, const Json& values) { Json l = Json::list(); for (size_t i = 0; i < sliders.size(); i++) { Slider s; s.min = sliders[i]["min"].n(); s.max = sliders[i]["max"].n(); s.value = sliders[i]["value"].n(); l.push(within(s, values[i])); } return l; }
bool setEffect(const string& id, const Json& c, string& problem) {
  Lock g(lock); Kept& k = kept(); Json all = effects(), e; for (auto& x : all.items()) if (x["id"].s() == id) e = x; if (!e) { problem = "That effect is gone."; return false; } Json s = Json::object({{"on", false}, {"values", Json::list()}, {"problem", ""}}); for (auto& x : k.effects[id].entries()) s.set(x.first, x.second);
  if (c["on"].isBool()) { if (c["on"].b() && !e["on"].b() && effectsOn() >= ON_MOST) { problem = str(ON_MOST) + " effects at a time."; return false; } s.set("on", c["on"]); if (c["on"].b()) s.set("problem", ""); } if (c["values"].isList()) s.set("values", numbers(e["sliders"], c["values"])); k.effects.set(id, s); save(); writeGameFile(); return true;
}
void removeEffect(const string& id) { Lock g(lock); Kept& k = kept(); auto i = std::find(k.own.begin(), k.own.end(), id); if (i == k.own.end()) return; k.own.erase(i); k.effects.remove(id); save(); writeGameFile(); files::removeFile(effectFile(id)); }
static void fetched(const string& url) { { Lock g(lock); if (running) return; } string p; getDll(url, false, p); Lock g(lock); problemNow = p; } // so that the player hears what is wrong before the next game
Json importPack(const string& file, const string& url, string& problem) {
  if (files::sizeOf(file) > (i64)PACK_MOST) { problem = "That file is too big for a shader pack."; return Json(); } Bytes b; if (!files::read(file, b)) { problem = files::lastError(); return Json(); } Pack p; if (!readPack(b, packKey(), p, problem)) return Json();
  { Lock g(lock); Kept& k = kept(); if (!k.packs.has(p.id) && k.packs.size() >= PACKS_MOST) { problem = "You have " + str(PACKS_MOST) + " shader packs. Remove one first."; return Json(); } files::write(packFile(p.id), b); const Json& before = k.packs[p.id]; k.packs.set(p.id, Json::object({{"values", before["values"].isList() ? before["values"] : Json::list()}, {"problem", ""}})); save(); log("Shader pack imported: " + p.name + " " + p.version + "."); } if (!setPack(p.id, Json::object({{"on", true}}), url, problem)) return Json(); return Json::object({{"name", p.name}});
}
bool setPack(const string& id, const Json& c, const string& url, string& problem) {
  { Lock g(lock); Kept& k = kept(); Json all = packs(), p; for (auto& x : all.items()) if (x["id"].s() == id) p = x; if (!p || p["base"].s().empty()) { problem = "That shader pack is gone."; return false; } Json s = k.packs[id]; if (!s.isObject()) s = Json::object(); if (c["values"].isList()) s.set("values", numbers(p["sliders"], c["values"])); bool on = c["on"].isBool() && c["on"].b(); if (on) { changeLevel(p["base"].s()); k.pack = id; s.set("problem", ""); } else if (c["on"].isBool() && k.pack == id) k.pack = ""; k.packs.set(id, s); save(); writeGameFile(); if (!on) return true; } fetched(url); return true;
}
void removePack(const string& id) { Lock g(lock); Kept& k = kept(); if (!k.packs.has(id)) return; k.packs.remove(id); if (k.pack == id) k.pack = ""; seenPacks.erase(id); save(); writeGameFile(); files::removeFile(packFile(id)); }
// NVIDIA's file, from NVIDIA. Then our program tries whether it all works.
void getDlssFile() {
  using namespace dlss; { Lock g(lock); if (getting) return; getting = true; problem = ""; } string wrong;
  if (!haveFile()) { { Lock g(lock); loading = 0; } Bytes b; http::Ask a; a.url = ADDRESS; a.timeoutMs = 60000; a.packed = false; a.onData = [&](const u8* d, size_t n) { b.insert(b.end(), d, d + n); if (b.size() > SIZE) return false; Lock g(lock); loading = (int)(100 * b.size() / SIZE); return true; }; http::Answer r = http::run(a); string head = "blob " + str((long long)b.size()) + '\0', all; if (!r.ok() && b.size() <= SIZE) wrong = "Could not download the file from NVIDIA (" + why(r) + ")."; else { all = head; all.append((const char*)b.data(), b.size()); string id = sha1(all.data(), all.size()); if (b.size() != SIZE || hex(id.data(), id.size()) != ID) wrong = "The file from NVIDIA did not download right. Try again."; else { files::makeFolder(at("dlss")); files::write(file(), b); log("Downloaded NVIDIA's DLSS (" + str((long long)llround(b.size() / 1048576.)) + " MB)."); } } }
  if (wrong.empty() && files::exists(helperFile())) { sys::Start s; s.file = helperFile(); s.args = {"--check"}; string out; sys::runAndRead(s, out, 30000); if (!has("\n" + out, "\nable=")) { size_t i = ("\n" + out).find("\nproblem="); string k = i == string::npos ? "" : trim(split(("\n" + out).substr(i + 9), "\n")[0]); wrong = k == "card" ? "Your graphics card or its driver cannot do DLSS. A newer driver may help." : k == "driver" ? "DLSS needs a newer NVIDIA driver." : k == "file" ? "The file from NVIDIA is missing." : "DLSS does not start on this PC."; log("DLSS: " + wrong); } }
  Lock g(lock); problem = wrong; loading = -1; getting = false; if (running && !helperOn().empty()) running->used = true; writeGameFile();
}
string next() {
  string name; int l = 0; string pack; { Lock g(lock); learn(); Json own = Json::list(), all = packs(); int now = -1; for (auto& p : all.items()) if (!p["base"].s().empty()) { if (p["on"].b()) now = (int)own.size(); own.push(p); } for (int i = 0; i < 5; i++) if (kept().level == LEVELS[i]) l = i; int at = ((now < 0 ? l : 5 + now) + 1) % (5 + (int)own.size()); if (at >= 5) { pack = own[at - 5]["id"].s(); name = own[at - 5]["name"].s(); } else { l = at; name = NAMES[at]; } }
  string p; if (!pack.empty()) setPack(pack, Json::object({{"on", true}}), app::server(), p); else { Json now = Json::object({{"level", LEVELS[l]}}); set(now, app::server(), p); loop::post([now] { launcher::gameSettingPicked(now); }); } return name;
}
}
