#include "app/theme.h"
#include "app/app.h"
#include "app/pictures.h"
#include "app/themepack.h"
#include "base/assets.h"
#include "ui/fontfile.h"

namespace theme {
static vector<Document*> docs_; static Json now_; static bool dark_ = true;
const vector<Look>& looks() { static const vector<Look> l = {{"web2017-dark", "Dark", true}, {"web2017", "Light", false}}; return l; }
// Looks older launchers had get the one of ours they were closer to. The Xbox
// looks are not here: packs built on them aren't used.
const Look* find(const string& id) {
  static const char* light[] = {"web2017", "site", "web2014", "web2015", "web2016", "web2018", "web2019", "studio-light", "light"};
  static const char* dark[] = {"web2017-dark", "web2018-dark", "web2019-dark", "studio-dark", "bc", "midnight", "contrast"};
  for (auto* n : dark) if (id == n) return &looks()[0];
  for (auto* n : light) if (id == n) return &looks()[1];
  return nullptr;
}
const Look& under(const Json& pack) {
  if (pack["dark"].isBool()) return looks()[pack["dark"].b() ? 0 : 1];
  const Look* l = find(pack["base"].s()); return l ? *l : looks()[0];
}
static std::shared_ptr<Sheet> sheet(const char* name) { static std::map<string, std::shared_ptr<Sheet>> all; auto& s = all[name]; if (!s) { s = std::make_shared<Sheet>(); s->parse(assetText(name)); } return s; }

void apply(Document& d, const Json& choice) {
  Json pack = choice.isObject() && find(choice["base"].s()) ? choice : Json(); const Look& l = pack.isNull() ? (find(choice.s()) ? *find(choice.s()) : looks()[0]) : under(pack);
  bool dark = pack["dark"].isBool() ? pack["dark"].b() : l.dark; dark_ = dark;
  Node* r = d.root.get(); r->inlineStyle.clear(); r->changedStyle();
  r->attr("data-theme", l.id); r->attr("data-family", "web"); r->attr("data-nav", "side"); if (dark) r->attr("data-dark"); else r->unattr("data-dark");
  vector<text::Brought> fonts; vector<std::shared_ptr<Sheet>> sheets = {sheet("theme-web.css"), sheet("style.css"), sheet("views.css"), sheet("native.css")};
  if (pack.isNull()) r->unattr("data-custom");
  else {
    r->attr("data-custom", pack["id"].s()); pictures::fromTheme(pack["assets"]);
    for (auto& v : pack["vars"].entries()) r->css(v.first, v.second.text());
    r->css("color-scheme", dark ? "dark" : "light");
    if (!pack["css"].s().empty()) { auto s = std::make_shared<Sheet>(); s->parse(pack["css"].s()); sheets.push_back(s);
      for (auto& f : s->fonts) for (auto& from : f.from) { text::Brought b{f.family, f.lightest, f.boldest}; if (pictures::file(from, b.file) && FontFile().read(b.file)) { fonts.push_back(std::move(b)); break; } } }
  }
  text::themeFonts(fonts);
  d.styler.setSheets(sheets); d.restyle();
}
void applyAll(const Json& choice) { now_ = choice; for (auto* d : docs_) apply(*d, choice); }
void dress(Document& d) { if (now_.isNull()) now_ = saved(); docs_.push_back(&d); apply(d, now_); }
Json saved() {
  string v = store::get("theme");
  if (starts(v, "custom:")) { Json p = themepack::find(v.substr(7)); return p && find(p["base"].s()) ? p : Json(looks()[0].id); }
  const Look* l = find(v); return l ? l->id : looks()[0].id;
}
void keep(const Json& c) {
  store::set("theme", c.isObject() ? "custom:" + c["id"].s() : c.s()); store::remove("themePack"); // older launchers kept the pack there, too
}
bool dark() { return dark_; }
Color background() { return dark_ ? 0xFF1B1B1B : 0xFFE3E3E3; }
}
