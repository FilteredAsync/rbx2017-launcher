// A 2017 R6 or R15 character of body colors, clothes, a face, hats, gear and
// packages. What each item is made of comes from the server, which reads it
// out of the item's model file (/api/launcher/item/<id>); meshes and pictures
// come from there or from the game's own files. (The old launcher's
// avatar3d.js, which drew with a graphics card.) Roblox's coordinates are used
// as they are: y up, the character faces -z, and one looks at its front.
#include "avatar/character.h"
#include "app/api.h"
#include "ui/image.h"
#include <array>
#include <atomic>
#include <thread>

namespace character {
using namespace solid;
const Brick BRICKS[] = {
  {361, 0x564236, "Dirt brown"}, {192, 0x694028, "Reddish brown"}, {217, 0x7C5C46, "Brown"}, {153, 0x957977, "Sand red"}, {359, 0xAF9483, "Linen"}, {352, 0xC7AC78, "Burlap"},
  {5, 0xD7C59A, "Brick yellow"}, {101, 0xDA867A, "Medium red"}, {1007, 0xA34B4B, "Dusty Rose"}, {1014, 0xAA5500, "CGA brown"}, {38, 0xA05F35, "Dark orange"}, {18, 0xCC8E69, "Nougat"},
  {125, 0xEAB892, "Light orange"}, {1030, 0xFFCC99, "Pastel brown"}, {133, 0xD5733D, "Neon orange"}, {106, 0xDA8541, "Bright orange"}, {105, 0xE29B40, "Br. yellowish orange"},
  {1017, 0xFFAF00, "Deep orange"}, {24, 0xF5CD30, "Bright yellow"}, {334, 0xF8D96D, "Daisy orange"}, {226, 0xFDEA8D, "Cool yellow"}, {141, 0x27462D, "Earth green"}, {1021, 0x3A7D15, "Camo"},
  {28, 0x287F47, "Dark green"}, {37, 0x4B974B, "Bright green"}, {310, 0x5B9A4C, "Shamrock"}, {317, 0x7C9C6B, "Moss"}, {119, 0xA4BD47, "Br. yellowish green"}, {1011, 0x002060, "Navy blue"},
  {1012, 0x2154B9, "Deep blue"}, {1010, 0x0000FF, "Really blue"}, {23, 0x0D69AC, "Bright blue"}, {305, 0x527CAE, "Steel blue"}, {102, 0x6E99CA, "Medium blue"}, {45, 0xB4D2E4, "Light blue"},
  {107, 0x008F9C, "Bright bluish green"}, {1018, 0x12EED4, "Teal"}, {1027, 0x9FF3E9, "Pastel blue-green"}, {1019, 0x00FFFF, "Toothpaste"}, {1013, 0x04AFEC, "Cyan"}, {11, 0x80BBDC, "Pastel Blue"},
  {1024, 0xAFDDFF, "Pastel light blue"}, {104, 0x6B327C, "Bright violet"}, {1023, 0x8C5B9F, "Lavender"}, {321, 0xA75E9B, "Lilac"}, {1015, 0xAA00AA, "Magenta"}, {1031, 0x6225D1, "Royal purple"},
  {1006, 0xB480FF, "Alder"}, {1026, 0xB1A7FF, "Pastel violet"}, {21, 0xC4281C, "Bright red"}, {1004, 0xFF0000, "Really red"}, {1032, 0xFF00BF, "Hot pink"}, {1016, 0xFF66CC, "Pink"},
  {330, 0xFF98DC, "Carnation pink"}, {9, 0xE8BAC8, "Light reddish violet"}, {1025, 0xFFC9C9, "Pastel orange"}, {364, 0x5A4C42, "Dark taupe"}, {351, 0xBC9B5D, "Cork"}, {1008, 0xC1BE42, "Olive"},
  {29, 0xA1C48C, "Medium green"}, {1022, 0x7F8E64, "Grime"}, {151, 0x789082, "Sand green"}, {135, 0x74869D, "Sand blue"}, {1020, 0x00FF00, "Lime green"}, {1028, 0xCCFFCC, "Pastel green"},
  {1009, 0xFFFF00, "New Yeller"}, {1029, 0xFFFFCC, "Pastel yellow"}, {1003, 0x111111, "Really black"}, {26, 0x1B2A35, "Black"}, {199, 0x635F62, "Dark stone grey"},
  {194, 0xA3A2A5, "Medium stone grey"}, {1002, 0xCDCDCD, "Mid gray"}, {208, 0xE5E4DF, "Light stone grey"}, {1, 0xF2F3F3, "White"}, {1001, 0xF8F8F8, "Institutional white"}};
const int BRICK_COUNT = sizeof BRICKS / sizeof *BRICKS;
static const struct { int id, hex; } OLDER[] = {{2, 0xA1A5A2}, {3, 0xF9E999}, {12, 0xCB8442}, {25, 0x624732}, {27, 0x6D6E6C}, {36, 0xF3CF9B}, {40, 0xECECEC}, {47, 0xD9856C}, {50, 0xECE8DE}, {100, 0xEEC4B6}, {128, 0xAE7A59}, {138, 0x958A73}, {180, 0xD7A94B}, {193, 0xCF6024}, {212, 0x9FC3E9}, {221, 0xCD6298}, {222, 0xE4ADC8}, {1005, 0xFFB000}}; // outside the palette

static int hexOf(int id) { for (auto& b : BRICKS) if (b.id == id) return b.hex; for (auto& b : OLDER) if (b.id == id) return b.hex; return 0xA3A2A5; }
template <class T> static void paintIt(T& s, int hex) { s.color[0] = light(hex >> 16); s.color[1] = light(hex >> 8); s.color[2] = light(hex); }

// --- what it is made of ---------------------------------------------------------------------

// Kept as long as the last characters use them.
template <class T> class Kept {
 public:
  std::shared_ptr<T> of(const string& key, const std::function<std::shared_ptr<T>()>& load) { { std::lock_guard<std::mutex> g(lock_); auto i = all_.find(key); if (i != all_.end()) { i->second.used = round; return i->second.it; } } auto it = load(); std::lock_guard<std::mutex> g(lock_); all_[key] = {it, round}; return it; }
  void tidy() { std::lock_guard<std::mutex> g(lock_); for (auto i = all_.begin(); i != all_.end();) if (!i->second.it || round - i->second.used > 2) i = all_.erase(i); else ++i; }
  static std::atomic<int> round;
 private:
  struct One { std::shared_ptr<T> it; int used; }; std::map<string, One> all_; std::mutex lock_;
};
template <class T> std::atomic<int> Kept<T>::round{0};
static Kept<Json> items; static Kept<Mesh> meshes; static Kept<Texture> pictures;

static string own(const char* name) { return string("launcher-net://client/") + name; }
static string asset(const string& id) { return id.empty() ? "" : "launcher-net://server/asset/?id=" + urlPart(id); }
static MeshRef readMesh(const Bytes& b) { // version 1.00, 1.01 (text) and 2.00; the server makes 2.00 of newer ones
  auto m = std::make_shared<Mesh>(); string_view t((const char*)b.data(), b.size()); if (starts(t, "version 1.0")) {
    float k = starts(t, "version 1.00") ? .5f : 1; const char *p = t.data(), *end = p + t.size(); vector<std::array<float, 3>> groups; while (p < end) { p = (const char*)memchr(p, '[', end - p); if (!p) break; p++; std::array<float, 3> g{0, 0, 0}; const char* stop = (const char*)memchr(p, ']', end - p); if (!stop) break; for (int i = 0; i < 3 && p < stop; i++) { const char* c = (const char*)memchr(p, ',', stop - p); if (!c) c = stop; g[i] = (float)toNumber(trim(string_view(p, c - p))); p = c + 1; } groups.push_back(g); p = stop + 1; if (groups.size() > 1500000) return nullptr; }
    for (size_t i = 0; i + 2 < groups.size(); i += 3) { auto &a = groups[i], &n = groups[i + 1], &u = groups[i + 2]; m->at.push_back({a[0] * k, a[1] * k, a[2] * k}); m->normal.push_back({n[0], n[1], n[2]}); m->uv.push_back(u[0]); m->uv.push_back(u[1]); } return m->at.empty() ? nullptr : m; // this one counts v from the bottom already
  }
  if (!starts(t, "version 2.00")) return nullptr; size_t p = t.find('\n') + 1; if (p < 2 || p + 12 > b.size()) return nullptr; auto u32At = [&](size_t i) { u32 v; memcpy(&v, &b[i], 4); return v; }; auto f = [&](size_t i) { float v; memcpy(&v, &b[i], 4); return v == v && std::fabs(v) < 1e6f ? v : 0; }; size_t head = b[p] | b[p + 1] << 8, each = b[p + 2], vertices = u32At(p + 4), faces = u32At(p + 8); p += head;
  if (each < 32 || vertices > 500000 || faces > 1000000 || p + vertices * each + faces * 12 > b.size() || !vertices) return nullptr; for (size_t i = 0; i < vertices; i++, p += each) { m->at.push_back({f(p), f(p + 4), f(p + 8)}); m->normal.push_back({f(p + 12), f(p + 16), f(p + 20)}); m->uv.push_back(f(p + 24)); m->uv.push_back(1 - f(p + 28)); }
  for (size_t i = 0; i < faces * 3; i++, p += 4) { u32 v = u32At(p); if (v >= vertices) return nullptr; m->index.push_back(v); } return m;
}
static MeshRef mesh(const string& url) { return url.empty() ? nullptr : meshes.of(url, [&]() -> MeshRef { auto f = api::fetchNet(url); return f.ok ? readMesh(f.bytes) : nullptr; }); }
static TextureRef picture(const string& url, int most = 512) { return url.empty() ? nullptr : pictures.of(url, [&]() -> TextureRef { auto f = api::fetchNet(url); string problem; BitmapRef b = f.ok ? readImage(f.bytes, problem) : nullptr; return b ? texture(*b, most) : nullptr; }); }
static Json item(const string& id) { auto j = items.of(id, [&]() -> std::shared_ptr<Json> { auto f = api::fetchNet("launcher-net://server/api/launcher/item/" + urlPart(id)); Json d = f.ok ? Json::parse(asText(f.bytes)) : Json(); return d["item"] ? std::make_shared<Json>(d["item"]) : nullptr; }); return j ? *j : Json(); }
// Several things at once, as most of the time goes to waiting for the server.
static void together(const vector<Fn>& all) { std::atomic<size_t> next{0}; auto work = [&] { for (size_t i; (i = next++) < all.size();) all[i](); }; vector<std::thread> more; for (size_t i = 1; i < std::min<size_t>(6, all.size()); i++) more.emplace_back(work); work(); for (auto& t : more) t.join(); }

template <class F> static MeshRef moved(const Mesh& from, F f) { auto m = std::make_shared<Mesh>(from); for (Vec& v : m->at) v = f(v); return m; }
struct Box { Vec low{1e9f, 1e9f, 1e9f}, high{-1e9f, -1e9f, -1e9f}; void with(Vec v) { low = {std::min(low.x, v.x), std::min(low.y, v.y), std::min(low.z, v.z)}; high = {std::max(high.x, v.x), std::max(high.y, v.y), std::max(high.z, v.z)}; } Vec size() const { return high - low; } Vec middle() const { return (low + high) * .5f; } };
static MeshRef stretched(const Mesh& from, Vec to) { Box b; for (Vec v : from.at) b.with(v); Vec s = b.size(), c = b.middle(); auto k = [](float a, float b2) { return b2 > 1e-6f ? a / b2 : 1; }; float x = k(to.x, s.x), y = k(to.y, s.y), z = k(to.z, s.z); return moved(from, [=](Vec v) { return Vec{(v.x - c.x) * x, (v.y - c.y) * y, (v.z - c.z) * z}; }); }
static Vec vec(const Json& j, float otherwise) { return j ? Vec{(float)j["x"].n(otherwise), (float)j["y"].n(otherwise), (float)j["z"].n(otherwise)} : Vec{otherwise, otherwise, otherwise}; }
static Vec vecOfList(const Json& j) { return {(float)j[0].n(), (float)j[1].n(), (float)j[2].n()}; }
static Mat frame(const Json& j) { Mat m; if (!j) return m; for (int i = 0; i < 9; i++) m.r[i] = (float)j["r"][i].n(); m.p = vecOfList(j["p"]); return m; }

// --- the body's parts -----------------------------------------------------------------------

struct Area { float x, y, w, h; }; struct Template { Area f, b, r, l, u, d; }; // where a part's sides are on the classic 585x559 template
static const Template TORSO{{231, 74, 128, 128}, {427, 74, 128, 128}, {165, 74, 64, 128}, {361, 74, 64, 128}, {231, 8, 128, 64}, {231, 204, 128, 64}}, RIGHT{{217, 355, 64, 128}, {85, 355, 64, 128}, {151, 355, 64, 128}, {19, 355, 64, 128}, {217, 289, 64, 64}, {217, 485, 64, 64}}, LEFT{{308, 355, 64, 128}, {440, 355, 64, 128}, {506, 355, 64, 128}, {374, 355, 64, 128}, {308, 289, 64, 64}, {308, 485, 64, 64}};
struct Part { const char *name, *color, *file; Vec size, at; const Template& area; bool shirt, pants; };
static const Part PARTS[] = {{"Torso", "TorsoColor", "torso", {2, 2, 1}, {0, 0, 0}, TORSO, true, true}, {"LeftArm", "LeftArmColor", "leftarm", {1, 2, 1}, {-1.5f, 0, 0}, LEFT, true, false}, {"RightArm", "RightArmColor", "rightarm", {1, 2, 1}, {1.5f, 0, 0}, RIGHT, true, false}, {"LeftLeg", "LeftLegColor", "leftleg", {1, 2, 1}, {-.5f, -2, 0}, LEFT, false, true}, {"RightLeg", "RightLegColor", "rightleg", {1, 2, 1}, {.5f, -2, 0}, RIGHT, false, true}};
constexpr int TW = 585, TH = 559, AW = 1024, AH = 512;

struct State { std::map<string, int> colors; TextureRef shirt, pants, tshirt, face; Json head; int color(const char* name) const { auto i = colors.find(name); return hexOf(i == colors.end() ? 194 : i->second); } };
struct Body { vector<Solid> parts; Vec head, shoulder; vector<size_t> arm; std::function<bool(const string& attachment, Vec& at)> point; };

static MeshRef sheet(float x, float y, float w, float h) { auto m = std::make_shared<Mesh>(); m->at = {{x, y, 0}, {x + w, y, 0}, {x + w, y + h, 0}, {x, y + h, 0}}; m->normal.assign(4, {0, 0, 1}); m->uv = {0, 0, 1, 0, 1, 1, 0, 1}; m->index = {0, 1, 2, 0, 2, 3}; return m; }
static Flat flat(float x, float y, float w, float h, const TextureRef& t) { Flat f; f.mesh = sheet(x, y, w, h); f.map = t; return f; }
static Flat colored(MeshRef m, int hex) { Flat f; f.mesh = m; paintIt(f, hex); return f; }

// The game paints body colors and clothes into one picture with its
// Composit*.mesh files (positions are pixels in it, texture coordinates point
// into the template): colors, a package's picture, pants, shirt, t-shirt, a
// package's upper picture.
struct Package { MeshRef mesh; TextureRef base, over; };
static MeshRef byPlace(const Mesh& m) { auto o = std::make_shared<Mesh>(m); for (size_t i = 0; i < o->at.size(); i++) { o->uv[i * 2] = o->at[i].x / AW; o->uv[i * 2 + 1] = o->at[i].y / AH; } return o; }
static TextureRef wrapping(const State& s, const std::map<string, Package>& packages) {
  MeshRef shirt = mesh(own("fonts/CompositShirtTemplate.mesh")), pants = mesh(own("fonts/CompositPantsTemplate.mesh")), tshirt = mesh(own("fonts/CompositTShirt.mesh")); vector<Flat> all, bases, overs; for (auto& p : PARTS) { MeshRef m = mesh(own(("fonts/Composit" + string(p.name) + "Base.mesh").c_str())); if (!m) return nullptr; all.push_back(colored(m, s.color(p.color))); auto i = packages.find(p.name); if (i == packages.end()) continue; if (i->second.base) bases.push_back({byPlace(*m), i->second.base}); if (i->second.over) overs.push_back({byPlace(*m), i->second.over}); }
  all.insert(all.end(), bases.begin(), bases.end()); if (s.pants && pants) all.push_back({pants, s.pants}); if (s.shirt && shirt) all.push_back({shirt, s.shirt}); if (s.tshirt && tshirt) all.push_back({tshirt, s.tshirt}); all.insert(all.end(), overs.begin(), overs.end()); return layers(all, AW, AH);
}
// Without the game's files: boxes with the template laid on.
static MeshRef box(Vec size, const Template* t) {
  auto m = std::make_shared<Mesh>(); float x = size.x / 2, y = size.y / 2, z = size.z / 2; struct Side { Vec c[4], n; const Area* a; }; static const Area whole{0, 0, TW, TH}; const Side sides[] = {{{{x, y, -z}, {-x, y, -z}, {-x, -y, -z}, {x, -y, -z}}, {0, 0, -1}, t ? &t->f : &whole}, {{{-x, y, z}, {x, y, z}, {x, -y, z}, {-x, -y, z}}, {0, 0, 1}, t ? &t->b : &whole}, {{{x, y, z}, {x, y, -z}, {x, -y, -z}, {x, -y, z}}, {1, 0, 0}, t ? &t->r : &whole}, {{{-x, y, -z}, {-x, y, z}, {-x, -y, z}, {-x, -y, -z}}, {-1, 0, 0}, t ? &t->l : &whole}, {{{x, y, z}, {-x, y, z}, {-x, y, -z}, {x, y, -z}}, {0, 1, 0}, t ? &t->u : &whole}, {{{x, -y, -z}, {-x, -y, -z}, {-x, -y, z}, {x, -y, z}}, {0, -1, 0}, t ? &t->d : &whole}};
  for (auto& s : sides) { u32 from = (u32)m->at.size(); float u0 = (s.a->x + .5f) / TW, u1 = (s.a->x + s.a->w - .5f) / TW, v0 = 1 - (s.a->y + .5f) / TH, v1 = 1 - (s.a->y + s.a->h - .5f) / TH; for (Vec c : s.c) { m->at.push_back(c); m->normal.push_back(s.n); } for (float f : {u0, v0, u1, v0, u1, v1, u0, v1}) m->uv.push_back(f); for (u32 i : {0u, 2u, 1u, 0u, 3u, 2u}) m->index.push_back(from + i); } return m;
}
static TextureRef partPicture(const Part& p, const State& s, const Package* own_) {
  vector<Flat> all; all.push_back(colored(sheet(0, 0, TW, TH), s.color(p.color))); auto put = [&all](const TextureRef& t) { if (t) all.push_back(flat(0, 0, TW, TH, t)); }; if (own_) put(own_->base); if (p.pants) put(s.pants); if (p.shirt) put(s.shirt); if (&p == PARTS && s.tshirt) { const Area& a = TORSO.f; all.push_back(flat(a.x, TH - a.y - a.h, a.w, a.h, s.tshirt)); } if (own_) put(own_->over); return layers(all, TW, TH);
}
static bool r6Point(const string& name, Vec& at) {
  static const struct { const char* name; Vec at; } ALL[] = {{"Hat", {0, 2.1f, 0}}, {"Hair", {0, 2.1f, 0}}, {"FaceFront", {0, 1.5f, -.6f}}, {"FaceCenter", {0, 1.5f, 0}}, {"Neck", {0, 1, 0}}, {"BodyFront", {0, 0, -.5f}}, {"BodyBack", {0, 0, .5f}}, {"LeftCollar", {-1, 1, 0}}, {"RightCollar", {1, 1, 0}}, {"WaistFront", {0, -1, -.5f}}, {"WaistCenter", {0, -1, 0}}, {"WaistBack", {0, -1, .5f}}, {"LeftShoulder", {-1.5f, 1, 0}}, {"RightShoulder", {1.5f, 1, 0}}, {"LeftGrip", {-1.5f, -1, 0}}, {"RightGrip", {1.5f, -1, 0}}, {"LeftFoot", {-.5f, -3, 0}}, {"RightFoot", {.5f, -3, 0}}};
  for (auto& a : ALL) if (name == string(a.name) + "Attachment") { at = a.at; return true; } return false;
}
static Body bodyR6(const State& s, const vector<Json>& bundles) { // a package's parts come with meshes of their own
  std::map<string, Package> packages; for (auto& b : bundles) for (auto& p : b["parts"].items()) { string name = p["bodyPart"].s(); Package k; k.mesh = mesh(asset(p["meshId"].text())); if (!k.mesh) continue; k.base = picture(asset(p["baseTextureId"].text())); k.over = picture(asset(p["overlayTextureId"].text())); packages[name] = k; }
  TextureRef all = wrapping(s, packages); Body b; for (auto& p : PARTS) { auto i = packages.find(p.name); const Package* k = i == packages.end() ? nullptr : &i->second; MeshRef m = k ? k->mesh : mesh(own(("fonts/" + string(p.file) + ".mesh").c_str())); Solid o; if (all && m) { o.mesh = m; o.map = all; } else { o.mesh = box(p.size, &p.area); o.map = partPicture(p, s, k); } o.place = Mat::move(p.at); if (string(p.name) == "RightArm") b.arm.push_back(b.parts.size()); b.parts.push_back(o); }
  b.head = {0, 1.5f, 0}; b.shoulder = {1, .5f, 0}; b.point = r6Point; return b;
}

// The 2017 game's own R15 rig: each part's mesh, size and joints; a package brings its own.
struct Point15 { const char* name; Vec at; }; struct Part15 { const char *name, *mesh; Vec size; int limb; vector<Point15> points; }; // limb: of PARTS
static const vector<Part15>& rig() { static const vector<Part15> all = {
  {"LowerTorso", "532220036", {2, .4f, 1}, 0, {{"WaistRig", {0, .55f, 0}}, {"LeftHipRig", {-.5f, -.2f, 0}}, {"RightHipRig", {.5f, -.2f, 0}}, {"WaistCenter", {0, -.2f, 0}}, {"WaistFront", {0, -.2f, -.5f}}, {"WaistBack", {0, -.2f, .5f}}}},
  {"UpperTorso", "532220007", {2, 1.6f, 1}, 0, {{"WaistRig", {0, -.45f, 0}}, {"NeckRig", {0, .8f, 0}}, {"LeftShoulderRig", {-1.25f, .55f, 0}}, {"RightShoulderRig", {1.25f, .55f, 0}}, {"BodyFront", {0, -.2f, -.5f}}, {"BodyBack", {0, -.2f, .5f}}, {"LeftCollar", {-1, .8f, 0}}, {"RightCollar", {1, .8f, 0}}, {"Neck", {0, .8f, 0}}}},
  {"LeftUpperArm", "532219996", {1, 1.4f, 1}, 1, {{"LeftShoulderRig", {.25f, .45f, 0}}, {"LeftElbowRig", {0, -.2f, 0}}, {"LeftShoulder", {0, .7f, 0}}}}, {"LeftLowerArm", "532219991", {1, 1.2f, 1}, 1, {{"LeftElbowRig", {0, .25f, 0}}, {"LeftWristRig", {0, -.55f, 0}}}}, {"LeftHand", "532219986", {1, .3f, 1}, 1, {{"LeftWristRig", {0, .15f, 0}}, {"LeftGrip", {0, -.15f, 0}}}},
  {"RightUpperArm", "532220004", {1, 1.4f, 1}, 2, {{"RightShoulderRig", {-.25f, .45f, 0}}, {"RightElbowRig", {0, -.2f, 0}}, {"RightShoulder", {0, .7f, 0}}}}, {"RightLowerArm", "532219999", {1, 1.2f, 1}, 2, {{"RightElbowRig", {0, .25f, 0}}, {"RightWristRig", {0, -.55f, 0}}}}, {"RightHand", "532219997", {1, .3f, 1}, 2, {{"RightWristRig", {0, .15f, 0}}, {"RightGrip", {0, -.15f, 0}}}},
  {"LeftUpperLeg", "532220018", {1, 1.5f, 1}, 3, {{"LeftHipRig", {0, .5f, 0}}, {"LeftKneeRig", {0, -.3f, 0}}}}, {"LeftLowerLeg", "532220017", {1, 1.5f, 1}, 3, {{"LeftKneeRig", {0, .25f, 0}}, {"LeftAnkleRig", {0, -.75f, 0}}}}, {"LeftFoot", "532220012", {1, .3f, 1}, 3, {{"LeftAnkleRig", {0, .05f, 0}}, {"LeftFoot", {0, -.15f, 0}}}},
  {"RightUpperLeg", "532220031", {1, 1.5f, 1}, 4, {{"RightHipRig", {0, .5f, 0}}, {"RightKneeRig", {0, -.3f, 0}}}}, {"RightLowerLeg", "532220027", {1, 1.5f, 1}, 4, {{"RightKneeRig", {0, .25f, 0}}, {"RightAnkleRig", {0, -.75f, 0}}}}, {"RightFoot", "532220020", {1, .3f, 1}, 4, {{"RightAnkleRig", {0, .05f, 0}}, {"RightFoot", {0, -.15f, 0}}}}}; return all; }
static const char* const JOINTS[][3] = {{"LowerTorso", "UpperTorso", "Waist"}, {"UpperTorso", "Head", "Neck"}, {"UpperTorso", "LeftUpperArm", "LeftShoulder"}, {"LeftUpperArm", "LeftLowerArm", "LeftElbow"}, {"LeftLowerArm", "LeftHand", "LeftWrist"}, {"UpperTorso", "RightUpperArm", "RightShoulder"}, {"RightUpperArm", "RightLowerArm", "RightElbow"}, {"RightLowerArm", "RightHand", "RightWrist"}, {"LowerTorso", "LeftUpperLeg", "LeftHip"}, {"LeftUpperLeg", "LeftLowerLeg", "LeftKnee"}, {"LeftLowerLeg", "LeftFoot", "LeftAnkle"}, {"LowerTorso", "RightUpperLeg", "RightHip"}, {"RightUpperLeg", "RightLowerLeg", "RightKnee"}, {"RightLowerLeg", "RightFoot", "RightAnkle"}}; // from the hips outward
static TextureRef limbPicture(int limb, const State& s, const TextureRef& base) {
  static const char* const FILES[] = {"Torso", "LeftArm", "RightArm", "LeftArm", "RightArm"}; int w = limb ? 264 : 388, h = limb ? 284 : 272; const Part& p = PARTS[limb]; MeshRef m = mesh(own(("fonts/R15Composit" + string(FILES[limb]) + "Base.mesh").c_str())); vector<Flat> all; all.push_back(colored(sheet(0, 0, (float)w, (float)h), s.color(p.color))); if (base) all.push_back(flat(0, 0, (float)w, (float)h, base)); if (p.pants && s.pants && m) all.push_back({m, s.pants}); if (p.shirt && s.shirt && m) all.push_back({m, s.shirt}); if (!limb && s.tshirt) all.push_back(flat(2, 70, 128, 128, s.tshirt)); return layers(all, w, h);
}
static Body bodyR15(const State& s, const vector<Json>& bundles) {
  struct One { string mesh; Vec size; int limb; std::map<string, Vec> points; string picture; }; auto parts = std::make_shared<std::map<string, One>>(); for (auto& p : rig()) { One o{p.mesh, p.size, p.limb, {}, ""}; for (auto& q : p.points) o.points[q.name] = q.at; (*parts)[p.name] = o; } static const Point15 HEAD[] = {{"NeckRig", {0, -.5f, 0}}, {"Hat", {0, .6f, 0}}, {"Hair", {0, .6f, 0}}, {"FaceFront", {0, 0, -.6f}}, {"FaceCenter", {0, 0, 0}}}; for (auto& p : HEAD) (*parts)["Head"].points[p.name] = p.at;
  for (auto& b : bundles) for (auto& o : b["r15"].items()) { auto i = parts->find(o["name"].s()); if (i == parts->end() || i->first == "Head" || !o["size"]) continue; i->second.mesh = o["meshId"].text(); i->second.size = vec(o["size"], 1); i->second.picture = o["textureId"].text(); for (auto& a : o["attachments"].entries()) { string n = a.first; if (ends(n, "Attachment")) n = n.substr(0, n.size() - 10); i->second.points[n] = vecOfList(a.second); } }
  auto at = std::make_shared<std::map<string, Vec>>(); (*at)["LowerTorso"] = Vec(); for (auto& j : JOINTS) { string rigName = string(j[2]) + "Rig"; (*at)[j[1]] = (*at)[j[0]] + (*parts)[j[0]].points[rigName] - (*parts)[j[1]].points[rigName]; } float floor = 1e9f; for (auto n : {"LeftFoot", "RightFoot"}) floor = std::min(floor, (*at)[n].y - (*parts)[n].size.y / 2); for (auto& p : *at) p.second.y -= floor + 3; // the feet where an R6 character has them
  TextureRef pictures_[5]; vector<Fn> jobs; for (int l = 0; l < 5; l++) { string t; for (auto& p : rig()) { auto& o = (*parts)[p.name]; if (o.limb == l && !o.picture.empty()) { t = o.picture; break; } } jobs.push_back([&, l, t] { pictures_[l] = limbPicture(l, s, picture(asset(t))); }); } for (auto& p : rig()) { string id = (*parts)[p.name].mesh; jobs.push_back([id] { mesh(asset(id)); }); } together(jobs);
  Body b; for (auto& p : rig()) { auto& o = (*parts)[p.name]; MeshRef m = mesh(asset(o.mesh)); Solid one; one.mesh = m ? stretched(*m, o.size) : box(o.size, nullptr); one.map = pictures_[o.limb]; one.place = Mat::move((*at)[p.name]); if (o.limb == 2) b.arm.push_back(b.parts.size()); b.parts.push_back(one); }
  b.head = (*at)["Head"]; b.shoulder = (*at)["RightUpperArm"] + (*parts)["RightUpperArm"].points["RightShoulderRig"]; b.point = [parts, at](const string& name, Vec& out) { string n = ends(name, "Attachment") ? name.substr(0, name.size() - 10) : name; for (auto& p : *parts) { auto i = p.second.points.find(n); if (i != p.second.points.end()) { out = (*at)[p.first] + i->second; return true; } } return false; }; return b;
}

// --- what it wears ----------------------------------------------------------------------------

static bool thing(const Json& d, Solid& out) {
  const Json &h = d["handle"], &m = h["mesh"], &p = h["meshPart"]; string pictureId; if (m["meshId"] && m["meshType"].i() == 5) { MeshRef g = mesh(asset(m["meshId"].text())); if (!g) return false; Vec s = vec(m["scale"], 1), o = vec(m["offset"], 0); out.mesh = moved(*g, [=](Vec v) { return Vec{v.x * s.x + o.x, v.y * s.y + o.y, v.z * s.z + o.z}; }); pictureId = m["textureId"].text(); if (m["vertexColor"]) { Vec c = vec(m["vertexColor"], 1); out.color[0] = c.x; out.color[1] = c.y; out.color[2] = c.z; } } else if (p["meshId"]) { MeshRef g = mesh(asset(p["meshId"].text())); if (!g) return false; out.mesh = stretched(*g, vec(p["size"] ? p["size"] : h["size"], 1)); pictureId = p["textureId"].text(); } else return false; // a MeshPart's mesh is as large as the part
  out.map = picture(asset(pictureId)); if (out.map) { out.blend = out.map->clear; out.least = .05f; } else if (!m["vertexColor"]) for (float& c : out.color) c = 0xA3 / 255.f; return true;
}
static void head(const State& s, Vec at, vector<Solid>& out) {
  MeshRef m; const Json& h = s.head; if (h["meshType"].i() == 5 && h["meshId"]) { m = mesh(asset(h["meshId"].text())); if (m) { Vec k = vec(h["scale"], 1); m = moved(*m, [k](Vec v) { return Vec{v.x * k.x, v.y * k.y, v.z * k.z}; }); } }
  if (!m) { m = mesh(own("avatar/heads/head.mesh")); if (m) { Vec k = h && h["meshType"].i(-1) == 0 && h["scale"] ? vec(h["scale"], 1.25f) * .8f : Vec{1, 1, 1}; m = moved(*m, [k](Vec v) { return Vec{v.x * k.x, v.y * k.y, v.z * k.z}; }); } else { m = std::make_shared<Mesh>(); for (int i = 0; i < 24; i++) { float a = i * 6.2831853f / 24, b = (i + 1) * 6.2831853f / 24; Vec p[4] = {{.6f * std::sin(a), .6f, .6f * std::cos(a)}, {.6f * std::sin(b), .6f, .6f * std::cos(b)}, {.6f * std::sin(b), -.6f, .6f * std::cos(b)}, {.6f * std::sin(a), -.6f, .6f * std::cos(a)}}; for (int j : {0, 3, 1, 1, 3, 2}) { m->at.push_back(p[j]); m->normal.push_back(unit({p[j].x, 0, p[j].z})); } for (float y : {.6f, -.6f}) for (int j : {0, 1, 2}) { Vec c = y > 0 ? (j == 0 ? Vec{0, y, 0} : p[j - 1]) : (j == 0 ? Vec{0, y, 0} : p[4 - j]); m->at.push_back(c); m->normal.push_back({0, y > 0 ? 1.f : -1.f, 0}); } } m->uv.assign(m->at.size() * 2, 0); } }
  Solid o; o.mesh = m; paintIt(o, s.color("HeadColor")); o.place = Mat::move(at); out.push_back(o); if (!s.face) return;
  auto f = std::make_shared<Mesh>(); for (int y = 0; y < 2; y++) for (int i = 0; i <= 16; i++) { float x = -(i * 1.16f / 16 - .58f); f->at.push_back({x, .58f - y * 1.16f, -std::sqrt(std::max(0.f, .36f - x * x)) - .006f}); f->uv.push_back(i / 16.f); f->uv.push_back(1.f - y); } for (u32 i = 0; i < 16; i++) for (u32 j : {i, i + 17, i + 1, i + 17, i + 18, i + 1}) f->index.push_back(j); normalsOf(*f); // the face, bent around the head's front
  Solid d; d.mesh = f; d.map = s.face; d.place = o.place; d.blend = true; d.least = .02f; d.keepsDepth = false; d.order = 2; out.push_back(d);
}

Ref build(const Look& look) {
  Kept<Json>::round++; Kept<Mesh>::round++; Kept<Texture>::round++; vector<Json> what(look.assets.size()); vector<Fn> jobs; for (size_t i = 0; i < look.assets.size(); i++) jobs.push_back([&, i] { what[i] = item(look.assets[i].id); }); together(jobs); auto first = [&](const char* kind) { for (auto& w : what) if (w["kind"].s() == kind) return w; return Json(); };
  Json shirt = first("shirt"), pants = first("pants"), tshirt = first("tshirt"), face = first("face"), gear = first("gear"); State s; s.colors = look.colors; s.head = first("head"); vector<Json> bundles; for (auto& w : what) if (w["kind"].s() == "bodypart") bundles.push_back(w); struct Worn { Solid s; bool ok = false; }; vector<Worn> worn(what.size()); Worn tool;
  jobs = {[&] { s.shirt = picture(asset(shirt["templateId"].text()), 1024); }, [&] { s.pants = picture(asset(pants["templateId"].text()), 1024); }, [&] { s.tshirt = picture(asset(tshirt["graphicId"].text())); }, [&] { s.face = face ? picture(asset(face["textureId"].text())) : picture(own("textures/face.png")); }, [&] { if (gear) tool.ok = thing(gear, tool.s); }}; for (size_t i = 0; i < what.size(); i++) { int t = look.assets[i].type ? look.assets[i].type : 8; if (what[i]["kind"].s() == "accessory" && (t == 8 || (t >= 41 && t <= 47))) jobs.push_back([&, i] { worn[i].ok = thing(what[i], worn[i].s); }); }
  for (auto& b : bundles) for (auto& p : b[look.r15 ? "r15" : "parts"].items()) jobs.push_back([&] { mesh(asset(p["meshId"].text())); for (auto k : {"baseTextureId", "overlayTextureId", "textureId"}) if (p[k]) picture(asset(p[k].text())); }); together(jobs);
  Body b = look.r15 ? bodyR15(s, bundles) : bodyR6(s, bundles); auto c = std::make_shared<Character>(); c->head = b.head; c->bare = !mesh(own("avatar/heads/head.mesh")); c->all = std::move(b.parts); head(s, b.head, c->all); vector<size_t> turned = b.arm;
  for (size_t i = 0; i < worn.size(); i++) { if (!worn[i].ok) continue; Vec at; string point = what[i]["attachment"].s(); worn[i].s.place = !point.empty() && what[i]["attachmentCFrame"] && b.point(point, at) ? Mat::move(at) * frame(what[i]["attachmentCFrame"]).inverse() : Mat::move(b.head + Vec{0, .5f, 0}) * frame(what[i]["legacyPoint"]).inverse(); if (point == "RightShoulderAttachment" || point == "RightGripAttachment") turned.push_back(c->all.size()); c->worn.push_back(c->all.size()); c->all.push_back(worn[i].s); } // an older hat's own point meets the top of the head
  Vec grip; if (tool.ok && b.point("RightGripAttachment", grip)) { const float right = 1.5707963f; tool.s.place = Mat::move(grip) * Mat::aroundX(-right) * frame(gear["grip"]).inverse(); turned.push_back(c->all.size()); c->all.push_back(tool.s); Mat up = Mat::move(b.shoulder) * Mat::aroundX(right) * Mat::move(b.shoulder * -1); for (size_t i : turned) c->all[i].place = up * c->all[i].place; } // in the right hand, that arm up, as in a game
  for (auto& o : c->all) for (Vec v : o.mesh->at) { v = o.place.of(v); c->top = std::max(c->top, v.y); c->wide = std::max(c->wide, std::sqrt(v.x * v.x + v.z * v.z)); } items.tidy(); meshes.tidy(); pictures.tidy(); return c;
}

// --- pictures of it ------------------------------------------------------------------------------

static float tangent(float degrees) { return std::tan(degrees * 3.14159265f / 360); }
constexpr float FLOOR = -3; // where its feet are
static vector<const Solid*> list(const Character& c) { vector<const Solid*> out; for (auto& s : c.all) out.push_back(&s); return out; }

// From the front, as near as it all fits in; big wings may leave the picture a little.
BitmapRef preview(const Character& c, float turn, int w, int h, bool fine) {
  auto b = std::make_shared<Bitmap>(); b->w = std::max(1, w); b->h = std::max(1, h); float middle = (c.top + FLOOR) / 2, tall = (c.top - FLOOR) / 2 * 1.1f, t = tangent(26), aspect = (float)b->w / b->h; Vec from{0, middle + .4f, -std::max(tall, std::min(c.wide / aspect, tall * 1.6f)) / t - 1}; paint(list(c), Mat::aroundY(turn), look(from, {0, middle, 0}, 0, 0, t * aspect, t), *b, fine); return b;
}
// The whole of it, from the left and above, 7 studs away, as Roblox's own
// pictures; the server draws them from there, too.
static Eye fullEye(const Character& c, float away = 7) {
  float middle = (c.head.y + .6f + FLOOR) / 2; Vec dir = unit({-.406f, .406f, -.819f}) * away; Eye e = look({dir.x, middle + dir.y, dir.z}, {0, middle, 0}, 0, 0, 1, 1); float low[2] = {0, 0}, high[2] = {0, 0}; bool near_ = false;
  for (auto& s : c.all) for (Vec v : s.mesh->at) { v = e.view.of(s.place.of(v)); if (v.z > -1) { near_ = true; continue; } float p[2] = {v.x / -v.z, v.y / -v.z}; for (int k = 0; k < 2; k++) { low[k] = std::min(low[k], p[k]); high[k] = std::max(high[k], p[k]); } }
  if (away == 7 && (near_ || std::max({-low[0], -low[1], high[0], high[1]}) > 1.9f)) return fullEye(c, 24); float usual = .7f * tangent(65) * 7 / away, half = std::max(usual, std::min(usual * 3, std::max(high[0] - low[0], high[1] - low[1]) * .52f)), space = half * .04f, m[2]; // usually the middle; more for wings and tall hats
  for (int k = 0; k < 2; k++) { float from = low[k] - space + half, to = high[k] + space - half; m[k] = to > from ? std::min(to, std::max(from, 0.f)) : std::min(from, std::max(to, 0.f)); } e.x0 = m[0] - half; e.x1 = m[0] + half; e.y0 = m[1] - half; e.y1 = m[1] + half; return e;
}
// From the shoulders to the top of the hat; a tall one gets at most twice the usual room.
static Eye headEye(const Character& c) {
  float low = c.head.y - 1, top = c.head.y + .85f; for (size_t i : c.worn) { Box in, b; for (Vec v : c.all[i].mesh->at) in.with(v); for (int k = 0; k < 8; k++) b.with(c.all[i].place.of({k & 1 ? in.high.x : in.low.x, k & 2 ? in.high.y : in.low.y, k & 4 ? in.high.z : in.low.z})); Vec s = b.size(), d = b.middle() - c.head; if (std::sqrt(dot(s, s)) < 7 && std::sqrt(dot(d, d)) < 3) top = std::max(top, b.high.y + .1f); } float tall = std::min((top - low) * 1.06f, 3.4f), turn = 14 * 3.14159265f / 180; Vec at{c.head.x, low + tall / 2, c.head.z}; return look(at + unit({-std::sin(turn), .1f, -std::cos(turn)}) * 6, at, 0, 0, tall / 12, tall / 12);
}
Bytes snapshot(const Character& c, bool head, int size) { Bitmap b; b.w = b.h = size; paint(list(c), Mat(), head ? headEye(c) : fullEye(c), b, true); return writePng(b.surface()); }
}
