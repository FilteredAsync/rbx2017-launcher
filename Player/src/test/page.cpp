// A page of the old launcher, saved as a tree with every node's place and a
// picture (the lab's dump.js), built again here: radon-test page <json> <fonts> <out folder>
// Says which nodes stand elsewhere and how many pixels differ.
#include "base/base.h"
#include "base/pack.h"
#include "base/assets.h"
#include "ui/doc.h"
#include "ui/text.h"
#include <cstdio>

static std::unordered_map<Node*, const Json*> from;

static N build(const Json& j) {
  N n = el(j["t"].s());
  for (auto& a : j["a"].entries()) {
    const string &k = a.first, v = a.second.s();
    if (k == "class") n->cls(v); else if (k == "id") n->setId(v); else if (k == "style") { for (auto& d : split(v, ";")) { size_t c = d.find(':'); if (c != string::npos) n->css(trim(d.substr(0, c)), trim(d.substr(c + 1))); } } else if (k == "src") n->src(v); else if (k == "disabled") n->setDisabled(true); else n->attr(k, v);
  }
  if (j["icon"].isText()) n->attr("icon-name", j["icon"].s());
  for (size_t i = 0; i < j["k"].size(); i++) { const Json& c = j["k"][i]; if (c.isText()) n->append(words(c.s())); else n->append(build(c)); }
  if (j.has("v")) { n->setValue(j["v"].s()); n->setChecked(j["c"].b()); }
  from[n.get()] = &j;
  return n;
}
static string nameOf(Node* n) { string s = wordOf(n->tag); if (n->id) s += "#" + wordOf(n->id); for (Atom c : n->classes) s += "." + wordOf(c); return s; }
static string pathOf(Node* n) { string s = nameOf(n); int k = 0; for (Node* p = n->parent; p && k < 2; p = p->parent, k++) s = nameOf(p) + " > " + s; return s; }

int pageTest(const string& file, const string& fontFolder, const string& out) {
  Bytes raw; if (!files::read(file, raw)) { printf("no %s\n", file.c_str()); return 1; }
  Json j = Json::parse(asText(raw)); string dir = files::folderOf(file), name = files::nameOf(file); name = name.substr(0, name.size() - 5);
  text::gameFonts(fontFolder); if (getenv("CONTRAST")) text::contrast = atof(getenv("CONTRAST")); if (getenv("GAMMA")) text::gamma = atof(getenv("GAMMA"));
  Document::loadPicture = [dir](const string& url) -> PictureRef {
    auto p = std::make_shared<Picture>(); p->url = url; Bytes b; string problem;
    if (starts(url, "radon-ui://app/") || !has(url, "://")) { string f = files::nameOf(url); b = asset(f); }
    else { string h = sha1(url.data(), url.size()); files::read(files::joinPath(dir, "pic", hex(h.data(), 20)), b); }
    if (b.empty()) { p->failed = true; return p; }
    if (looksLikeSvg(b)) { p->svg = Svg::read(asText(b)); if (p->svg) { p->width = p->svg->w; p->height = p->svg->h; } else p->failed = true; }
    else { p->bits = readImage(b, problem); if (p->bits) { p->width = p->bits->w; p->height = p->bits->h; } else { p->failed = true; printf("picture %s: %s\n", url.c_str(), problem.c_str()); } }
    return p;
  };
  auto sheet = [](const char* n) { auto s = std::make_shared<Sheet>(); s->parse(assetText(n)); return s; };
  Document d; d.styler.setSheets({sheet("theme-web.css"), sheet("style.css"), sheet("views.css"), sheet("native.css")}); d.styler.calm = true;
  const Json& t = j["tree"]; for (auto& a : t["a"].entries()) { if (a.first == "class") d.root->cls(a.second.s()); else if (a.first == "style") { for (auto& x : split(a.second.s(), ";")) { size_t c = x.find(':'); if (c != string::npos) d.root->css(trim(x.substr(0, c)), trim(x.substr(c + 1))); } } else d.root->attr(a.first, a.second.s()); }
  for (size_t i = 0; i < t["k"].size(); i++) if (t["k"][i]["t"].s() == "body") { N b = build(t["k"][i]); d.body->replaceWith(b); d.body = b; }
  int W = j["size"][0].i(), H = j["size"][1].i();
  double t0 = ticksMs(); d.resize(W, H, 1); d.update(); double t1 = ticksMs();
  for (auto& k : from) { float a = k.second->has("st") ? (*k.second)["st"].n() : 0, b = k.second->has("sl") ? (*k.second)["sl"].n() : 0; if (a || b) k.first->scrollTo(b, a); }
  Bitmap mine; mine.w = W; mine.h = H; mine.px.resize(W * H); d.paintAll(mine.surface()); double t2 = ticksMs(); d.invalidate(); d.frame(mine.surface()); double t3 = ticksMs();
  if (getenv("SHOW")) for (auto& n : d.body->qa(getenv("SHOW"))) { Rect b = n->box(); printf("%s disp %d %.0f,%.0f %.0fx%.0f bg %08x\n", nameOf(n.get()).c_str(), n->style ? (int)n->style->display : -1, b.x, b.y, b.w, b.h, n->style ? n->style->background : 0); if (n->style && n->style->rare) for (auto& l : n->style->rare->layers) printf("   layer %d %s size %d repeat %d\n", l.kind, l.url.c_str(), l.size, l.repeat); }
  int off = 0, all = 0;
  std::function<void(Node*)> check = [&](Node* n) {
    auto it = from.find(n); bool wrong = false;
    if (it != from.end()) { const Json& r = (*it->second)["r"]; Rect b = n->visible() ? n->box() : Rect{0, 0, 0, 0}; float x = r[0].n(), y = r[1].n(), w = r[2].n(), h = r[3].n(); all++;
      if (n->tag == W_option || n->tag == W_path) return; bool line = n->style && n->style->display == Display::Inline && !n->decorated && !n->picture && n->tag != W_svg;
      if (!line && (w > 0 || h > 0 || b.w > 0)) { if (fabsf(b.x - x) > .75f || fabsf(b.y - y) > .75f || fabsf(b.w - w) > .75f || fabsf(b.h - h) > .75f) { wrong = true; off++; if (off <= 25) printf("  %s\n      mine %.1f %.1f %.1fx%.1f  was %.1f %.1f %.1fx%.1f\n", pathOf(n).c_str(), b.x, b.y, b.w, b.h, x, y, w, h); } } }
    for (auto& k : n->kids) { if (wrong) { auto i2 = from.find(k.get()); if (i2 == from.end()) { continue; } const Json& r = (*i2->second)["r"]; Rect b = k->box(); if (fabsf(b.w - (float)r[2].n()) < .75f && fabsf(b.h - (float)r[3].n()) < .75f) continue; } check(k.get()); }
  };
  check(d.body.get());
  files::makeFolder(out); files::write(files::joinPath(out, name + ".png"), writePng(mine.surface()));
  Bytes ref; files::read(files::joinPath(dir, name + ".png"), ref); string problem; auto was = readImage(ref, problem); long many = 0, few = 0; double sum = 0;
  if (was && was->w == W && was->h == H) { Bitmap diff; diff.w = W; diff.h = H; diff.px.resize(W * H); for (int i = 0; i < W * H; i++) { u32 a = mine.px[i], b = was->px[i]; int m = 0; for (int s = 0; s < 24; s += 8) m = std::max(m, abs(int(a >> s & 255) - int(b >> s & 255))); sum += m * m; if (m > 48) many++; else if (m > 8) few++; u32 g = (a >> 16 & 255) * 3 / 10 + (a >> 8 & 255) * 6 / 10 + (a & 255) / 10; g = g / 4; diff.px[i] = m > 48 ? 0xFFFF3030 : m > 8 ? 0xFF308030 : 0xFF000000 | g * 0x10101; } files::write(files::joinPath(out, name + "-diff.png"), writePng(diff.surface())); }
  if (getenv("LINES") && was) { // is a line of text one pixel higher or lower?
    std::function<void(Node*)> lines = [&](Node* n) {
      if (n->style && !n->frags.empty() && n->visible()) { Rect r = n->tag == W_text ? Rect{} : n->box(); for (auto& f : n->frags) if (f.node->tag == W_text && f.w > 8 && n->tag != W_text) {
        float by = r.y - n->scrollY + f.y; float z = f.node->parent->style->size; int x0 = std::max(0, (int)(r.x + f.x)), x1 = std::min(W, (int)(r.x + f.x + f.w)), y0 = (int)(by - z), y1 = (int)(by + z * .3f); if (y0 < 45 || y1 >= H - 45 || x0 >= x1) continue;
        double e[3] = {0, 0, 0}; for (int dy = -1; dy <= 1; dy++) for (int y = y0; y < y1; y++) for (int x = x0; x < x1; x++) e[dy + 1] += abs(int(mine.px[(y - dy) * W + x] >> 8 & 255) - int(was->px[y * W + x] >> 8 & 255));
        int best = e[0] < e[1] && e[0] < e[2] ? -1 : e[2] < e[1] ? 1 : 0; const text::Metrics& m = text::metrics(f.node->parent->style->family, f.node->parent->style->weight); float asc = roundf(m.up * z); printf("  line %+d base %.3f top %.3f size %g lh %g  %s\n", best, by, by - asc, z, text::lineHeight(*f.node->parent->style), f.node->words.substr(0, 24).c_str()); } }
      for (auto& k : n->kids) lines(k.get()); };
    lines(d.body.get()); }
  printf("%s: %d of %d nodes elsewhere, pixels far off %.2f%%, a little %.2f%%, error %.0f; first layout %.1f ms, painted %.1f, again %.1f\n", name.c_str(), off, all, many * 100.0 / (W * H), few * 100.0 / (W * H), sum / 1000, t1 - t0, t2 - t1, t3 - t2);
  from.clear(); return 0;
}
