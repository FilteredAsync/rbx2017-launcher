#include "app/standalone.h"
#include "app/lang.h"
#include "base/assets.h"
#include "game/shaders.h"
#include "pages/ui.h"
#include "plat/sys.h"

namespace alone {
using namespace ui;
static std::unique_ptr<Window> window; static N graphics, rate, cache, logs, mode, said;
bool busy() { return window != nullptr; }
void closeSettings() { if (window) window->close(); }
static void draw(const Json& now, const string& note) {
  if (!window) return; Json o = app::options(); graphics->setValue(now["level"].s()); rate->setValue(now["rate"].text()); rate->parent->hide(!now["rate"].isNumber()); cache->setValue(o["cacheGB"].text()); logs->setChecked(o["sendLogs"].b()); mode->setValue(app::standalone() ? "standalone" : "launcher"); said->text(lang::server(note));
}
static void look(const string& note = "") { sys::work([note] { Json now = shaders::info(); loop::post([=] { draw(now, note); }); }); }
static void option(const Json& change) { string p; app::setOptions(change, p); launcher::gameSettingPicked(change); look(p); }
static void game(const Json& change) { string url = app::server(); launcher::gameSettingPicked(change); sys::work([=] { string p; shaders::set(change, url, p); loop::post([p] { look(p); }); }); }
void settings() {
  if (window) { if (window->minimized()) window->restore(); window->show(); window->front(); return; }
  Window::Want w; w.title = "Radon Settings"; w.w = 460; w.h = 376; w.resizable = false; w.shown = false; w.dark = false; w.back = 0xFFFFFFFF; window = Window::open(w); if (!window) return; Document& d = window->doc; static std::shared_ptr<Sheet> sheet = [] { auto s = std::make_shared<Sheet>(); s->parse(assetText("small.css")); return s; }(); d.styler.setSheets({sheet});
  N lines = el("div", "lines"); auto line = [&](const string& label, N control) { lines->append(add(el("label", "line"), el("span", "", label), control)); return control; }; vector<std::pair<string, string>> levels = {{"off", T("Off")}, {"low", T("Low")}, {"medium", T("Medium")}, {"high", T("High")}, {"rays", T("Ray tracing")}};
  graphics = line(T("Game graphics"), select(levels, "off", T("Game graphics"), [](const string& v) { game(Json::object({{"level", v}})); })); rate = line(T("Frame Rate Limit"), select({{"60", "60"}, {"120", "120"}, {"144", "144"}, {"240", "240"}, {"0", T("Unlimited")}}, "60", T("Frame Rate Limit"), [](const string& v) { game(Json::object({{"rate", atoi(v.c_str())}})); }));
  cache = line(T("Game downloads"), select({{"auto", T("Automatic")}, {"1", "1 GB"}, {"2", "2 GB"}, {"5", "5 GB"}, {"10", "10 GB"}, {"none", T("No limit")}}, "auto", T("Game downloads"), [](const string& v) { option(Json::object({{"cacheGB", allDigits(v) ? Json(atoi(v.c_str())) : Json(v)}})); }));
  logs = el("input"); logs->attr("type", "checkbox"); logs->on(Ev::Change, [](Event&) { option(Json::object({{"sendLogs", logs->checked}})); }); line(T("Send logs"), logs); lines->append(el("p", "", T("Radon's logs go to the server after a game. They are deleted after 2 hours.")));
  mode = line(T("Installed as"), select({{"standalone", T("Standalone")}, {"launcher", T("Launcher")}}, "standalone", T("Installed as"), [](const string& v) { launcher::setInstallMode(v, [v](const Reply& r) { look(r.ok ? "" : r.error); if (r.ok && v == "launcher") loop::after(300, [] { launcher::showLauncher(); closeSettings(); }); }); }));
  said = el("p", "said"); said->attr("role", "status"); N log = button(T("Open Log"), "", launcher::openLauncherLog); d.body->replace({lines, said, add(el("div", "foot"), el("span", "", "Radon Player " + app::version()), log)});
  d.keyBefore = [](const string& key, Mods) { if (key != "Escape") return false; loop::post(closeSettings); return true; }; window->onGone = [] { loop::post([] { window = nullptr; }); }; window->show(); look();
}
}
