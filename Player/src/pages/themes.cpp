// Settings > Theme: the gallery and the maker. Dark and Light are
// theme-web.css; themes that were imported or made here are app/themepack.cpp's.
#include "app/theme.h"
#include "app/themepack.h"
#include "pages/settings.h"
#include "plat/sys.h"
using namespace ui;

N themePanel; static N grid, maker; static vector<Json> own; static string current_; // "web2017-dark" or "custom:<id>"
static const string CUSTOM = "custom:";
static string themeKey() { string id = D->root->get("data-custom"); return id.empty() ? D->root->get("data-theme") : CUSTOM + id; }
static void wear(const Json& choice) { theme::applyAll(choice); if (launcher::mainWindow) launcher::mainWindow->setDark(theme::dark()); }
static void showTheme() { string on = themeKey(); for (auto& p : grid->qa(".theme-pick")) p->attr("aria-pressed", p->get("data-key") == on ? "true" : "false"); }
static void setTheme(const string& key) {
  Json choice = theme::looks()[0].id; if (starts(key, CUSTOM)) { for (auto& p : own) if (CUSTOM + p["id"].s() == key) choice = p; } else if (auto* l = theme::find(key)) choice = l->id;
  wear(choice); theme::keep(choice); showTheme();
}

// --- the gallery -----------------------------------------------------------------------------------

static N preview(const theme::Look& base, const Json& pack) { // a small picture of a look, in its own colors
  N box = el("span", "theme-preview"); box->attr("aria-hidden", "true")->attr("data-family", "web")->attr("data-theme", base.id);
  if (pack["preview"]) { N img = el("img"); img->src(pack["assets"][pack["preview"].s()].s()); return add(box, img); }
  for (auto& v : pack["vars"].entries()) box->css(v.first, v.second.text()); N cards = el("span", "tp-cards"); for (int i = 0; i < 3; i++) cards->append(add(el("span", "tp-card"), el("b"), el("i"), el("s")));
  return add(box, add(el("span", "tp-hdr"), el("i"), el("i"), el("i")), add(el("span", "tp-side"), el("i"), el("i"), el("i"), el("i")), add(el("span", "tp-main"), el("span", "tp-title"), cards));
}
static void openEditor(const Json& start); static void closeEditor(bool restore); static void exportTheme(const Json& pack, const string& status); static void removeTheme(const Json& pack); static void renderThemes();
static N themeCard(const string& key, const string& name, const string& note, N picture, N actions) {
  N pick = add(el("button", "theme-pick"), picture, el("span", "theme-card-name", name), note.empty() ? N() : el("span", "theme-card-note", note)); pick->attr("type", "button")->attr("data-key", key); pick->click([key] { setTheme(key); }); return add(el("div", "theme-card"), pick, actions);
}
static void renderThemes() {
  string focused = D->focus && D->focus->hasClass("theme-pick") ? D->focus->get("data-key") : ""; grid->clear(); auto& looks = theme::looks();
  for (auto& l : looks) grid->append(themeCard(l.id, T(l.name), &l == &looks[0] ? T("Default") : "", preview(l, Json()), N()));
  for (auto& p : own) grid->append(themeCard(CUSTOM + p["id"].s(), p["name"].s(), p["author"] ? T("By {0}", p["author"].s()) : "", preview(theme::under(p), p), add(el("div", "theme-card-actions"),
    button(T("Edit"), "btn-secondary btn-xs", [p] { openEditor(p); }), button(T("Export"), "btn-secondary btn-xs", [p] { exportTheme(p, "theme-status"); }), button(T("Remove"), "btn-secondary btn-xs", [p] { removeTheme(p); }))));
  showTheme(); if (!focused.empty()) if (N again = grid->q("[data-key=\"" + focused + "\"]")) D->setFocus(again.get(), navByKeys());
}
static void put(const Json& pack, const string& instead) { vector<Json> next; for (auto& p : own) if (p["id"] != pack["id"] && p["id"].s() != instead) next.push_back(p); next.push_back(pack); own = next; }
static void removeTheme(const Json& pack) {
  ConfirmWant w; w.title = T("Remove Theme"); w.text = T("Remove “{0}” from this PC?", pack["name"].s()); w.yes = T("Remove"); w.cls = "btn-primary";
  confirmBox(w, [pack](bool yes) {
    if (!yes) return; string id = pack["id"].s(); closeEditor(true); themepack::remove(id); bool wasOn = themeKey() == CUSTOM + id; vector<Json> next; for (auto& p : own) if (p["id"].s() != id) next.push_back(p); own = next; if (wasOn) setTheme(theme::looks()[0].id); renderThemes(); setStatus("theme-status", T("Removed {0}.", pack["name"].s()));
  });
}
static void exportTheme(const Json& pack, const string& status) {
  setStatus(status, ""); string problem; Json clean = themepack::check(pack, problem); if (!clean) { setStatus(status, lang::server(problem), "error"); return; }
  string file = sys::pickSave(launcher::mainWindow, "Export a theme", files::joinPath(sys::documents(), themepack::fileName(clean)), {{"Theme pack", {"json"}}}); if (file.empty()) return;
  if (files::write(file, themepack::fileText(clean))) setStatus(status, T("Saved {0}.", files::nameOf(file)), "good"); else setStatus(status, files::lastError(), "error");
}
static void importTheme() {
  setStatus("theme-status", ""); auto picked = sys::pickFiles(launcher::mainWindow, "Import a theme", {{"Theme pack", {"json"}}}); if (picked.empty()) return; string problem; Json pack;
  if (files::sizeOf(picked[0]) > (i64)themepack::FILE_MOST) problem = "That file is too big for a theme (8 MB at most)."; else pack = themepack::check(files::readText(picked[0]), problem); if (pack) pack = themepack::keep(pack, "", problem); if (!pack) { setStatus("theme-status", lang::server(problem), "error"); return; }
  app::log("launcher", "Theme imported: " + pack["name"].s() + " (" + pack["id"].s() + ")."); closeEditor(true); put(pack, ""); setTheme(CUSTOM + pack["id"].s()); renderThemes(); setStatus("theme-status", T("{0} is on.", pack["name"].s()), "good");
}

// --- the maker ---------------------------------------------------------------------------------------
// Colors, font, corners and dark, shown on the whole launcher as you go. It
// saves a theme like any other, so it can be exported and used on the website.
// Leaving Settings keeps the draft on, to see it on other pages.

static const struct { const char* name; const char* label; } COLORS[] = {{"--hdr", "Header"}, {"--hdr-text", "Header text"}, {"--page", "Page"}, {"--card", "Cards"}, {"--text", "Text"}, {"--muted", "Second text"}, {"--link", "Links"}, {"--accent", "Blue buttons"}, {"--play", "Green buttons"}, {"--side", "Left column"}, {"--side-text", "Left column text"}, {"--side-on-line", "Chosen line"}};
static const std::pair<const char*, const char*> FONTS[] = {{"Arial", "Arial, Helvetica, sans-serif"}, {"Helvetica", "\"Helvetica Neue\", Helvetica, Arial, sans-serif"}, {"Segoe UI", "\"Segoe UI\", Tahoma, sans-serif"}, {"Verdana", "Verdana, Geneva, sans-serif"}, {"Tahoma", "Tahoma, Verdana, sans-serif"}, {"Trebuchet", "\"Trebuchet MS\", Helvetica, sans-serif"}, {"Georgia", "Georgia, \"Times New Roman\", serif"}, {"Comic Sans", "\"Comic Sans MS\", \"Comic Sans\", cursive"}, {"Courier", "\"Courier New\", Courier, monospace"}};
struct Editor { Json start, startVars; string before; N name, from, font, radius, dark; std::map<string, N> colors; Json base; }; // before: the look to go back to
static std::shared_ptr<Editor> editor_;

static string hexColor(const string& css) { Color c = 0xFF000000; readColor(css, c); return fmt("#%06x", c & 0xFFFFFF); }
static string lighter(const string& hex) { u32 n = (u32)strtoul(hex.c_str() + 1, nullptr, 16), o = 0; for (int shift : {16, 8, 0}) { u32 c = (n >> shift) & 255; o |= (u32)lround(c + (255 - c) * .2) << shift; } return fmt("#%06x", o); } // for hovering
static Json baseValues(const string& id) { // a built-in look's own, whatever is on now
  N probe = el("span"); probe->attr("data-family", "web")->attr("data-theme", id); probe->css("display", "none"); D->body->append(probe); D->update(); Json out = Json::object();
  for (auto& c : COLORS) out.set(c.name, hexColor(trim(D->styler.var(probe->style, c.name)))); out.set("--font", trim(D->styler.var(probe->style, "--font"))); out.set("--r", (double)atoi(D->styler.var(probe->style, "--r").c_str())); probe->remove(); return out;
}
static void closeEditor(bool restore) { if (!editor_) return; string before = editor_->before; editor_ = nullptr; maker->hide(); maker->clear(); if (restore) setTheme(before); }
static Json makerVars(const Editor& e) {
  Json v = Json::object(); for (auto& c : COLORS) v.set(c.name, e.colors.at(c.name)->value()); string r = e.radius->value() + "px", accent = e.colors.at("--accent")->value(), play = e.colors.at("--play")->value();
  return v.merge(with({{"--hdr-img", "none"}, {"--font", e.font->value()}, {"--r", r}, {"--r-btn", r}, {"--r-btn-big", r}, {"--accent-hover", lighter(accent)}, {"--play-hover", lighter(play)}, {"--side-on-icon", e.colors.at("--side-on-line")->value()}, {"--select", accent}, {"--rbx-text", play}}));
}
static Json draft(const Editor& e) {
  string name = trim(e.name->value()); Json vars = e.startVars.isObject() ? e.startVars : Json::object(); vars.merge(makerVars(e)); Json p = with({{"rbx2017Theme", 1}, {"name", name.empty() ? T("My theme") : name}, {"base", e.from->value()}, {"dark", e.dark->checked}, {"targets", Json::list({"launcher", "site"})}, {"vars", vars}});
  for (auto k : {"targets", "css", "assets", "preview", "author", "description", "year"}) if (e.start[k]) p.set(k, e.start[k]); return p;
}
static void showDraft() { if (!editor_) return; Json d = draft(*editor_); d.set("id", "editing"); wear(d); showTheme(); }
static void openEditor(const Json& start) {
  closeEditor(true); setStatus("theme-status", ""); auto e = std::make_shared<Editor>(); editor_ = e; e->start = start; e->startVars = start["vars"]; e->before = themeKey(); auto* now = theme::find(D->root->get("data-theme")); const theme::Look& base = start ? theme::under(start) : now ? *now : theme::looks()[0]; e->base = baseValues(base.id);
  N form = el("div", "theme-editor"); auto row = [&](const string& text, N control, const char* cls = "") { form->append(add(el("label", cls), el("span", "", text), control)); return control; };
  InputWant w; w.max = 40; w.value = start ? start["name"].s() : T("My theme"); e->name = row(T("Name"), input(w), "wide"); vector<std::pair<string, string>> bases; for (auto& l : theme::looks()) bases.push_back({l.id, T(l.name)}); e->from = row(T("Starts from"), select(bases, base.id, ""));
  string own_ = e->startVars["--font"].s(), normal = e->base["--font"].s(); vector<std::pair<string, string>> fonts = {{normal, T("Default")}}; bool known = own_.empty() || own_ == normal; for (auto& f : FONTS) { fonts.push_back({f.second, f.first}); known |= own_ == f.second; } if (!known) fonts.insert(fonts.begin(), {own_, T("The theme’s own")}); e->font = row(T("Font"), select(fonts, own_.empty() ? normal : own_, ""));
  for (auto& c : COLORS) { N i = el("input"); i->attr("type", "color"); i->setValue(e->startVars[c.name] ? hexColor(e->startVars[c.name].text()) : e->base[c.name].s()); e->colors[c.name] = row(T(c.label), i); }
  N r = el("input"); r->attr("type", "range")->attr("min", "0")->attr("max", "12"); r->setValue(e->startVars["--r"] ? str(atoi(e->startVars["--r"].text().c_str())) : e->base["--r"].text()); e->radius = row(T("Corners"), r);
  N dark = el("input"); dark->attr("type", "checkbox"); dark->setChecked(start["dark"].isBool() ? start["dark"].b() : base.dark); e->dark = row(T("Dark"), dark);
  e->from->on(Ev::Change, [](Event& ev) { ev.stop(); if (!editor_) return; auto& e = *editor_; e.base = baseValues(e.from->value()); for (auto& c : COLORS) e.colors[c.name]->setValue(e.base[c.name].s()); auto* l = theme::find(e.from->value()); e.dark->setChecked(l && l->dark); showDraft(); }); // another starting look: its colors and dark
  form->on(Ev::Input, [](Event&) { showDraft(); }); form->on(Ev::Change, [](Event&) { showDraft(); });
  N save = button(T("Save"), "btn-primary btn-sm", [] {
    if (!editor_) return; setStatus("theme-editor-status", ""); string problem, old = editor_->start["id"].s(); Json pack = themepack::check(draft(*editor_), problem); if (pack) pack = themepack::keep(pack, old, problem); if (!pack) { setStatus("theme-editor-status", lang::server(problem), "error"); return; }
    app::log("launcher", "Theme saved: " + pack["name"].s() + " (" + pack["id"].s() + ")."); loop::post([pack, old] { put(pack, old); closeEditor(false); setTheme(CUSTOM + pack["id"].s()); renderThemes(); setStatus("theme-status", T("{0} is on.", pack["name"].s()), "good"); });
  });
  maker->replace({el("h2", "", start ? T("Edit {0}", start["name"].s()) : T("Make Your Own")), add(el("div", "section-content"), form, add(el("div", "button-row"), save, button(T("Export"), "btn-secondary btn-sm", [] { if (editor_) exportTheme(draft(*editor_), "theme-editor-status"); }), button(T("Cancel"), "btn-secondary btn-sm", [] { loop::post([] { closeEditor(true); }); }), statusText("theme-editor-status")))});
  maker->hide(false); showDraft(); D->setFocus(e->name.get(), navByKeys()); D->update(); maker->scrollIntoView();
}

// Ctrl+Shift+T: the default look again, so that a theme that hides too much can't lock anyone out.
void defaultTheme() { closeEditor(false); setTheme(theme::looks()[0].id); feedback(T("The default theme is on."), true); }

void showGraphics();
void themesPages() {
  themePanel = settingsPanel("theme", T("Theme"), {nullptr, [](const Json&) { showTheme(); showGraphics(); }}); N box = settingsPart(themePanel.get(), T("Theme")); grid = el("div", "theme-grid"); grid->attr("role", "group")->label(T("Theme"));
  add(box, grid, add(el("div", "button-row"), button(T("Make Your Own"), "btn-primary btn-sm", [] { openEditor(Json()); }), button(T("Import a Theme"), "btn-secondary btn-sm", importTheme), statusText("theme-status"))); maker = el("section", "section hidden"); themePanel->append(maker);
  sys::work([] { auto all = themepack::kept(); loop::post([all] { own = all; if (grid) renderThemes(); }); }); renderThemes();
}
