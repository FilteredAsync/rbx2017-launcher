// Settings > Theme: Game Graphics and Your Effects (game/shaders.cpp keeps
// them); a change shows at once in the game. The level and the frame rate limit
// are also in the game's own menu. The resolution is the world's, the interface
// keeps the window's. DLSS is only there with a card for it. A shader pack is
// one more to pick next to the levels, for those who got one from us.
#include "game/shaders.h"
#include "pages/settings.h"
#include "plat/sys.h"
using namespace ui;

static const struct { const char* id; const char* name; const char* about; } LEVELS[] = {{"off", "Off", ""}, {"low", "Low", "Shade in corners, glow and smooth edges."}, {"medium", "Medium", "Also sun shadows, light in the air and water that mirrors."}, {"high", "High", "Also soft shadows and shine on smooth things."}, {"rays", "Ray tracing", "Light and reflections from what is on the screen. Needs a fast graphics card."}};
static const char* const DLSS_LICENSE = "https://github.com/NVIDIA/DLSS/blob/v310.5.0/LICENSE.txt";
static Json graphics; static N levelRow, note, packsList, strength, strengthWord, strengthLine, rateRow, rateNote, rateLine, scaleRow, scaleNote, scaleLine, dlssRow, dlssNote, dlssLine, effectsList, packButton; static Part packsPart, effectsPart, dlssPart;
static string levelName(const string& id) { for (auto& l : LEVELS) if (id == l.id) return T(l.name); return ""; }
static void drawGraphics();
static void apply(const Json& info) { if (info.isObject()) { graphics = info; drawGraphics(); } }
// These may wait for the server: beside the window.
static void ask(std::function<Json(string& problem)> work, std::function<void(const Json& data, const string& problem)> then) { sys::work([work, then] { string problem; Json r = work(problem), now = shaders::info(); loop::post([=] { apply(now); then(r, problem); }); }); }
void showGraphics() { sys::work([] { Json now = shaders::info(); loop::post([now] { apply(now); }); }); }
static void changeGraphics(const Json& change) { string url = app::server(); ask([=](string& p) { return shaders::set(change, url, p); }, [](const Json&, const string& p) { if (!p.empty()) feedback(lang::server(p)); }); launcher::gameSettingPicked(change); }
static void status(const string& p) { setStatus("effects-status", p.empty() ? "" : lang::server(p), "error"); }
static void changeEffect(const string& id, const Json& change) { ask([=](string& p) { shaders::setEffect(id, change, p); return Json(); }, [](const Json&, const string& p) { status(p); }); }
static void changePack(const string& id, const Json& change) { string url = app::server(); ask([=](string& p) { shaders::setPack(id, change, url, p); return Json(); }, [](const Json&, const string& p) { status(p); }); }

static std::pair<string, string> graphicsProblem() {
  const Json& now = graphics["playing"]; string wrong = now["problem"].s(); if (graphics["problem"]) return {lang::server(graphics["problem"].s()), "error"}; if (wrong == "card") return {T("Your graphics card cannot do this."), "error"}; if (wrong == "broken") return {T("It stopped working in this game. Start the game again."), "error"};
  if (wrong == "memory") return {T("Your graphics card has too little memory for this, so {0} is on.", levelName(now["level"].s())), "error"}; if (graphics["note"]) return {lang::server(graphics["note"].s()), "error"}; if (graphics["waits"].b()) return {T("On from your next game."), ""}; return {"", ""};
}
static void drawDlss() { // what is missing, what is wrong, or what it is good for
  const Json& d = graphics["dlss"]; dlssLine->hide(!d); if (!d) return; pressed(dlssRow.get(), d["model"].s()); string now = graphics["playing"]["dlss"].s();
  string wrong = d["problem"] ? lang::server(d["problem"].s()) : now == "card" ? T("This game runs on another graphics card, without DLSS.") : now == "memory" ? T("Your graphics card has too little memory for DLSS.") : !now.empty() && now != "ok" && now != "wait" ? T("DLSS stopped in this game. Start the game again.") : "";
  dlssPart.box = dlssNote; dlssPart.draw(Json::list({d, wrong}), [d, wrong](N box) {
    string model = d["model"].s(); if (model == "off") { addOne(box.get(), T("Smoother edges.")); return; } if (!wrong.empty()) box->append(el("p", "dlss-problem", wrong)); if (!d["loading"].isNull()) { addOne(box.get(), T("Downloading... {0}%", d["loading"].text())); return; }
    if (!d["file"].b()) add(box, el("p", "", T("Needs a file from NVIDIA (52 MB). Downloading it means you accept NVIDIA's license.")), add(el("div", "button-row"), button(T("Download"), "btn-secondary btn-sm", [] { sys::work([] { shaders::getDlssFile(); loop::post(showGraphics); }); loop::after(300, showGraphics); }), textButton(T("License"), [] { launcher::openPage(DLSS_LICENSE); })));
    else if (wrong.empty()) addOne(box.get(), model == "4.5" ? T("Smoother edges, also in motion. Needs a faster card.") : T("Smoother edges."));
  });
}
static N sliderRows(const Json& owner, std::function<void(const Json& values)> send) {
  auto values = std::make_shared<Json>(Json::list()); N rows = el("div", "effect-sliders"); for (auto& s : owner["sliders"].items()) values->push(s["value"]); int i = 0;
  for (auto& s : owner["sliders"].items()) { double a = s["min"].n(), b = s["max"].n(); N bar = slider(a, b, (b - a) / 100, owner["name"].s() + ": " + s["name"].s(), [values, i, send](double v) { values->items()[i] = v; send(*values); }); bar->setValue(s["value"].text()); rows->append(add(el("label"), el("span", "", s["name"].s()), bar)); i++; } return rows;
}
static void dropOne(const string& name, std::function<void()> drop) { ConfirmWant w; w.title = T("Remove {0}?", name); w.yes = T("Remove"); w.body = el("p"); confirmBox(w, [drop](bool yes) { if (yes) ask([drop](string&) { drop(); return Json(); }, [](const Json&, const string&) { status(""); }); }); }
static N headOf(const Json& one, N pick, const string& by, bool removable, std::function<void()> drop) { string name = one["name"].s(); return add(el("div", "effect-head"), add(el("label", "effect-name"), pick, add(el("span", "", name), by.empty() ? N() : el("span", "text-secondary", " " + by))), removable ? button(T("Remove"), "btn-secondary btn-xs", [name, drop] { dropOne(name, drop); }) : N()); }
static N packRow(const Json& p) {
  string id = p["id"].s(); N on = el("input"); on->attr("type", "radio")->attr("name", "shader-pack"); on->setChecked(p["on"].b()); on->setDisabled(!p["base"]); on->on(Ev::Change, [id](Event&) { changePack(id, with({{"on", true}})); }); // its file is gone or was changed
  string by = p["version"].s() + (p["author"] ? string(p["version"] ? " " : "") + T("by {0}", p["author"].s()) : ""); N row = add(el("div", "effect"), headOf(p, on, by, true, [id] { shaders::removePack(id); }));
  string wrong = p["problem"] ? lang::server(p["problem"].s()) : p["on"].b() && graphics["packsWait"].b() ? T("Your server does not know shader packs yet, so {0} is on.", levelName(p["base"].s())) : ""; if (!wrong.empty()) row->append(el("p", "effect-problem", wrong)); if (!p["on"].b()) return row;
  if (p["picture"]) { N img = el("img", "pack-picture"); row->append(img); string url = shaders::packPicture(id); if (url.empty()) img->hide(); else img->src(url); } if (p["sliders"].size()) row->append(sliderRows(p, [id](const Json& v) { changePack(id, with({{"values", v}})); })); return row;
}
static N effectRow(const Json& e) {
  string id = e["id"].s(); N on = el("input"); on->attr("type", "checkbox"); on->setChecked(e["on"].b()); on->on(Ev::Change, [id, o = on.get()](Event&) { changeEffect(id, with({{"on", o->checked}})); }); N row = add(el("div", "effect"), headOf(e, on, e["author"] ? T("by {0}", e["author"].s()) : "", !e["example"].b(), [id] { shaders::removeEffect(id); }));
  if (e["problem"]) row->append(el("p", "effect-problem", lang::server(e["problem"].s()))); if (e["on"].b() && e["sliders"].size()) row->append(sliderRows(e, [id](const Json& v) { changeEffect(id, with({{"values", v}})); })); return row;
}
static void drawGraphics() {
  if (!levelRow) return; string level = graphics["level"].s(), about; Json pack; for (auto& p : graphics["packs"].items()) if (p["on"].b()) pack = p; pressed(levelRow.get(), pack ? "" : level); for (auto& l : LEVELS) if (level == l.id && *l.about) about = T(l.about); if (pack) about = pack["about"].s();
  if (level != "off" && graphics["key"]) about = trim(about + " " + T("{0} changes it in a game.", graphics["key"].s())); note->text(about); note->hide(about.empty()); strengthLine->hide(level == "off"); if (!strength->focused()) strength->setValue(str((int)lround(graphics["strength"].n() * 100))); strengthWord->text(strength->value() + "%");
  auto wrong = graphicsProblem(); setStatus("graphics-status", wrong.first, wrong.second); drawDlss(); string held = graphics["scaleProblem"].s(); pressed(scaleRow.get(), held == "dlss" ? "100" : graphics["scale"].text()); for (auto& b : scaleRow->kids) b->setDisabled(held == "dlss");
  scaleNote->text(held == "dlss" ? T("Not together with DLSS.") : held == "memory" ? T("Your graphics card has too little memory for this, so {0} is on.", "100%") : !held.empty() ? T("It does not work here, so {0} is on.", "100%") : T("Lower is faster. At 50%, small text on signs gets harder to read."));
  rateLine->hide(!graphics["rate"].isNumber()); pressed(rateRow.get(), graphics["rate"].text()); rateNote->text(graphics["rateWaits"].b() ? T("From your next game.") : ""); rateNote->hide(!graphics["rateWaits"].b());
  // Not again for its values: a slider may be in use.
  auto facts = [](const Json& all) { Json l = Json::list(); for (auto& e : all.items()) { Json one = Json::list({e["id"], e["name"], e["author"], e["version"], e["base"], e["on"], e["problem"], e["picture"]}); for (auto& s : e["sliders"].items()) one.push(Json::list({s["name"], s["min"], s["max"]})); l.push(one); } return l; };
  Json packs = graphics["packs"], effects = graphics["effects"]; packButton->hide(packs.isNull()); packsList->hide(!packs.size()); packsPart.box = packsList; effectsPart.box = effectsList; packsPart.draw(Json::list({facts(packs), graphics["packsWait"]}), [packs](N box) { for (auto& p : packs.items()) box->append(packRow(p)); });
  effectsPart.draw(Json::list({level == "off", facts(effects)}), [=](N box) { bool any = false; for (auto& e : effects.items()) any |= e["on"].b(); if (level == "off" && any) box->append(el("p", "text-secondary", T("They need a level above."))); for (auto& e : effects.items()) box->append(effectRow(e)); });
}
static void bringIn(const char* title, const sys::FileKind& kind, Json (*take)(const string&, const string&, string&)) {
  status(""); auto picked = sys::pickFiles(launcher::mainWindow, title, {kind}); if (picked.empty()) return; string file = picked[0], url = app::server();
  ask([=](string& p) { return take(file, url, p); }, [](const Json& r, const string& p) { status(p.empty() ? r["problem"].s() : p); if (p.empty() && !r["problem"]) setStatus("effects-status", T("{0} is on.", r["name"].s()), "good"); });
}
static void saveExample() {
  status(""); string file = sys::pickSave(launcher::mainWindow, "Save the example", files::joinPath(sys::documents(), "My effect.hlsl"), {{"Effect", {"hlsl"}}}); if (file.empty()) return;
  if (!files::write(file, shaders::exampleText())) status(files::lastError()); else setStatus("effects-status", T("Saved as {0}. Change it, then import it.", files::nameOf(file)), "good");
}
void graphicsPages() {
  N box = settingsPart(themePanel.get(), T("Game Graphics")); vector<std::pair<string, string>> levels; for (auto& l : LEVELS) levels.push_back({l.id, T(l.name)}); levelRow = segments(T("Game Graphics"), levels, [](const string& k) { changeGraphics(with({{"level", k}})); }); note = el("p", "graphics-note text-secondary"); packsList = el("div", "packs"); packsList->attr("role", "radiogroup")->label(T("Shader Packs")); add(box, levelRow, note, packsList);
  auto word = [] { strengthWord->text(strength->value() + "%"); }; strengthWord = el("span", "volume-value"); strength = slider(0, 100, 5, T("Strength"), [](double v) { changeGraphics(with({{"strength", v / 100}})); }); strength->on(Ev::Input, [word](Event&) { word(); }); strengthLine = settingLine(box.get(), T("Strength"), strength, strengthWord);
  rateRow = segments(T("Frame Rate Limit"), {{"60", "60"}, {"120", "120"}, {"144", "144"}, {"240", "240"}, {"0", T("Unlimited")}}, [](const string& k) { changeGraphics(with({{"rate", atoi(k.c_str())}})); }); rateNote = el("p", "graphics-note text-secondary"); rateLine = settingLine(box.get(), T("Frame Rate Limit"), add(el("div", "frame-rate"), rateRow, rateNote), N());
  scaleRow = segments(T("Resolution"), {{"100", "100%"}, {"75", "75%"}, {"50", "50%"}}, [](const string& k) { changeGraphics(with({{"scale", atoi(k.c_str())}})); }); scaleNote = el("p", "graphics-note text-secondary"); scaleLine = settingLine(box.get(), T("Resolution"), add(el("div", "frame-rate"), scaleRow, scaleNote), N());
  dlssRow = segments("DLSS", {{"off", T("Off")}, {"4", "DLSS 4"}, {"4.5", "DLSS 4.5"}}, [](const string& k) { changeGraphics(with({{"dlss", k}})); }); dlssNote = el("div", "graphics-note text-secondary"); dlssLine = settingLine(box.get(), "DLSS", add(el("div", "frame-rate"), dlssRow, dlssNote), N()); dlssLine->hide(); box->append(statusText("graphics-status", "p"));
  N own = settingsPart(themePanel.get(), T("Your Effects")); effectsList = el("div"); packButton = button(T("Import a Shader Pack"), "btn-secondary btn-sm", [] { bringIn("Import a shader pack", {"Shader pack", {"radonfx"}}, shaders::importPack); });
  add(own, effectsList, add(el("div", "button-row"), button(T("Import an Effect"), "btn-secondary btn-sm", [] { bringIn("Import an effect", {"Effect", {"hlsl"}}, shaders::importEffect); }), button(T("Save the Example"), "btn-secondary btn-sm", saveExample), packButton, statusText("effects-status")));
  every(2000, [] { if (settingsShows("theme") && !launcher::mainWindow->minimized()) showGraphics(); }); // what the game that runs says about it
  launcher::shadersNote.listen([](const string& text) { feedback(text); }); shaders::picked.listen(showGraphics);
}
