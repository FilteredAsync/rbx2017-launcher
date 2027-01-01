#include "game/boot.h"
#include "app/theme.h"
#include "pages/ui.h"
#include "base/assets.h"

namespace boot {
namespace words { const char* const CONNECT = "Connecting to Radon..."; const char* const UPDATE = "Getting the latest Radon..."; const char* const CONFIGURE = "Configuring Radon..."; const char* const START = "Starting Radon..."; const char* const LAUNCHER = "Updating the launcher..."; }

void Talk::push() { auto me = shared_from_this(); loop::post([me] { me->paint(); }); }
void Talk::show(const string& text, double value) { { std::lock_guard<std::mutex> g(lock_); view_.text = text; view_.detail = ""; view_.buttons.clear(); view_.value = value; } push(); }
string Talk::ask(const string& text, const string& detail, vector<Button> buttons) {
  std::unique_lock<std::mutex> g(lock_); if (*halt || closed_) return "cancel"; view_.text = text; view_.detail = detail; view_.buttons = std::move(buttons); view_.value = -1; asking_ = true; answer_ = ""; push(); bell_.wait(g, [this] { return !answer_.empty() || closed_; });
  asking_ = false; string a = answer_.empty() ? "cancel" : answer_; view_.buttons.clear(); view_.detail = ""; push(); return a;
}
void Talk::lock(bool on) { { std::lock_guard<std::mutex> g(lock_); view_.cancel = !on; } push(); }
void Talk::close() { { std::lock_guard<std::mutex> g(lock_); if (closed_) return; closed_ = true; bell_.notify_all(); } auto me = shared_from_this(); loop::post([me] { if (me->window_) { me->window_->onGone = nullptr; me->window_->close(); loop::post([me] { me->window_ = nullptr; }); } }); }
void Talk::cancel() { { std::lock_guard<std::mutex> g(lock_); if (*halt || closed_) return; *halt = true; if (asking_) answer_ = "cancel"; bell_.notify_all(); } if (onCancel) onCancel(); }
void Talk::picked(const string& id) {
  if (id == "cancel") { bool may; { std::lock_guard<std::mutex> g(lock_); may = view_.cancel; } if (may) cancel(); return; }
  std::lock_guard<std::mutex> g(lock_); if (asking_) for (auto& b : view_.buttons) if (b.id == id) { answer_ = id; bell_.notify_all(); }
}

void Talk::paint() {
  View v; { std::lock_guard<std::mutex> g(lock_); if (closed_) return; v = view_; }
  if (!own_) { Json list = Json::list(); for (auto& b : v.buttons) list.push(Json::object({{"id", b.id}, {"label", b.label}})); Json j = Json::object({{"text", v.text}, {"detail", v.detail}, {"buttons", list}, {"cancel", v.cancel}}); if (v.value >= 0) j.set("value", v.value); launcher::playView(j); return; }
  if (!window_) return; Document& d = window_->doc; auto find = [&](const char* id) { return d.root->q("#" + string(id)).get(); }; find("text")->text(lang::server(v.text)); find("detail")->text(v.detail.empty() ? "" : lang::server(v.detail)); Node* bar = find("bar"); bool asking = !v.buttons.empty(); bar->cls(asking ? "gone" : v.value < 0 ? "waiting" : "counting"); bar->kids[0]->css("width", v.value < 0 ? "" : str(std::round(v.value * 1000) / 10) + "%");
  string key = v.cancel ? "1" : "0"; for (auto& b : v.buttons) key += "|" + b.id + b.label; if (key == shownButtons_) return; shownButtons_ = key; Node* row = find("buttons"); row->clear(); std::weak_ptr<Talk> weak = shared_from_this(); // made again only when they change, so the focus stays put
  auto button = [&](const string& id, const string& label, bool main) { N b = el("button", main ? "main" : "", label); b->click([weak, id] { loop::post([weak, id] { if (auto t = weak.lock()) t->picked(id); }); }); row->append(b); }; for (size_t i = 0; i < v.buttons.size(); i++) button(v.buttons[i].id, lang::server(v.buttons[i].label), !i); if (v.cancel) button("cancel", T("Cancel"), false);
  if (asking && !row->kids.empty()) d.setFocus(row->kids[0].get(), false);
}

void Talk::build(Window* owner, Fn shown) {
  Window::Want w; w.title = "Radon"; w.w = 500; w.h = 320; w.frame = w.resizable = w.shown = false; w.drag = true; w.dark = false; w.back = 0xFFFFFFFF; window_ = Window::open(w, owner); if (!window_) return; Document& d = window_->doc; static std::shared_ptr<Sheet> sheet = [] { auto s = std::make_shared<Sheet>(); s->parse(assetText("boot.css")); return s; }(); d.styler.setSheets({sheet});
  N logo = el("img", "logo"), text = el("p"), detail = el("p"), bar = el("div"), row = el("div"); logo->attr("src", "boot-logo.png"); text->setId("text"); detail->setId("detail"); bar->setId("bar"); row->setId("buttons"); bar->append(el("i")); bar->attr("aria-label", T("Progress")); d.body->replace({logo, el("div", "mark", "Radon"), text, detail, bar, row}); std::weak_ptr<Talk> weak = shared_from_this();
  d.keyBefore = [weak](const string& key, Mods) { if (key != "Escape") return false; if (auto t = weak.lock()) t->picked("cancel"); return true; }; window_->onGone = [weak] { if (auto t = weak.lock()) { t->cancel(); t->close(); } }; // closed by the player: Alt+F4, the taskbar
  paint(); window_->show(); if (shown) shown();
}
TalkRef Talk::inside() { auto t = std::make_shared<Talk>(); return t; }
TalkRef Talk::open(Window* owner, Fn shown) { auto t = std::make_shared<Talk>(); t->own_ = true; t->build(owner, std::move(shown)); return t; }

void progress(Talk& t, const Json& info, const Texts& texts) {
  string phase = info["phase"].s(); double total = info["total"].n(), value = total > 0 ? std::max(0., std::min(1., info["received"].n() / total)) : -1;
  if (phase == "checking") t.show(words::CONNECT); else if (phase == "download" || phase == "retry") t.show(texts.update, value); else if (phase == "unpack") t.show(words::CONFIGURE); else if (phase == "done") t.show(texts.start);
}

Current bringUpToDate(Files& f, const string& url, Talk& t, const std::function<void(const string&)>& log, const Texts& texts) {
  string what = texts.what; for (;;) {
    if (f.busy()) { log("The " + what + " files are downloading already; waiting for that."); t.show(texts.update); f.finish(t.halt); } // Settings or the first start is at it: the same files
    if (t.cancelled()) return Current::Cancelled; t.show(words::CONNECT); auto found = f.check(url, t.halt); if (t.cancelled()) return Current::Cancelled; if (found.state == "current") return Current::Yes; string text, detail;
    if (found.state == "unknown") { text = "Could not check for updates"; detail = found.error; log("Could not check the " + what + " files: " + found.error); }
    else {
      log((found.state != "damaged" ? "Updating the " + what + " files to" : !found.installed.empty() ? "The " + what + " files are damaged. Getting" : "Getting the " + what + " files,") + " version " + found.available + " (" + str((long long)llround(found.size / 1e6)) + " MB)..."); t.show(texts.update);
      std::atomic<bool> done{false}; std::thread stopper([&] { while (!done) { if (t.cancelled()) { f.cancel(); break; } std::this_thread::sleep_for(std::chrono::milliseconds(50)); } }); Reply r = f.download(url); done = true; stopper.join();
      if (r.ok) { log("The " + what + " files are now version " + found.available + "."); return Current::Updated; } if (r.cancelled || t.cancelled()) return Current::Cancelled; log("Could not update the " + what + " files: " + r.error); text = "The update did not work"; detail = r.error; found.intact = f.intact(); // it may have stopped half way through replacing them
    }
    vector<Button> buttons = {{"again", "Try again"}}; if (found.intact) buttons.push_back({"anyway", texts.anyway}); string pick = t.ask(text, detail, buttons); if (pick == "cancel") return Current::Cancelled; if (pick == "anyway") { log("Going on with version " + (found.installed.empty() ? string("unknown") : found.installed) + " of the " + what + " files."); return Current::Anyway; }
  }
}

static string resumeFile() { return app::inRoot("config/resume-play.json"); }
void saveResume(const Json& options, const string& version) { files::writeJson(resumeFile(), Json::object({{"version", version}, {"options", options}, {"at", (double)nowMs()}})); }
Json takeResume() {
  Json j = files::readJson(resumeFile()); files::removeFile(resumeFile()); double age = nowMs() - j["at"].n(); if (!j["options"].isObject() || !(age >= 0 && age < 10 * 60 * 1000)) return Json(); if (age > TICKET_MS) { Json o = j["options"]; o.remove("preset"); j.set("options", o); } return j;
}
}
