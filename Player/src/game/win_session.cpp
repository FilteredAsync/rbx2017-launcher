#include "game/session.h"
#include "game/keeper.h"
#include "game/win_guard.h"
#include "app/launcher.h"

void windowsProgram(sys::Start&) {}
bool localPorts(const std::function<void(const string&)>&, string&) { return true; }
string startProblem(u32 code, const string& text) {
  if (code == ERROR_FILE_NOT_FOUND || code == ERROR_PATH_NOT_FOUND) return "RobloxPlayerBeta.exe is missing from the game files. If your antivirus removed it, restore it, or download the game files again (Settings > Storage).";
  const char* name = code == ERROR_ACCESS_DENIED || code == ERROR_VIRUS_INFECTED || code == ERROR_VIRUS_DELETED ? "EACCES" : code == ERROR_SHARING_VIOLATION ? "EBUSY" : code == ERROR_BAD_EXE_FORMAT || code == ERROR_ACCESS_DISABLED_BY_POLICY ? "UNKNOWN" : nullptr;
  if (name) return string("Windows or your antivirus did not let RobloxPlayerBeta.exe start (") + name + "). Check your antivirus's quarantine and allow it."; return "could not start the client: " + text;
}

void GameSession::send(const Json& j) { if (keeper_) keeper_->write(j.dump() + "\n"); }
void GameSession::start(const Want& w) {
  want_ = w; going_ = true; sys::Start s; s.file = sys::programFile(); s.args = {KEEPER, str((long long)GetCurrentProcessId())}; s.output = true; string problem; keeper_ = sys::start(s, problem); if (!keeper_) { if (onStarted) onStarted("The game's protection could not start on this PC (" + problem + ")."); return; }
  AllowSetForegroundWindow(keeper_->id); std::weak_ptr<GameSession> weak = shared_from_this(); keeper_->onOutput = [weak](const string& some) { auto me = weak.lock(); if (!me) return; me->lines_ += some; size_t at; while ((at = me->lines_.find('\n')) != string::npos) { string line = me->lines_.substr(0, at); me->lines_.erase(0, at + 1); bool ok; Json j = Json::parse(line, &ok); if (ok) me->word(j); } }; keeper_->onExit = [weak](int code) { if (auto me = weak.lock()) me->keeperGone(code); };
  Json env = Json::object(), guard; for (auto& e : w.env) env.set(e.first, e.second.empty() ? Json() : Json(e.second)); if (w.guarded) guard = Json::object({{"server", w.server}, {"client", api::clientHeader()}, {"pass", w.pass}, {"required", w.required}, {"shaders", w.shaders}}); startedAt = nowMs(); send(Json::object({{"do", "start"}, {"exe", w.exe}, {"args", Json::of(w.args)}, {"env", env}, {"folder", w.folder}, {"guard", guard}}));
}
void GameSession::word(const Json& j) {
  auto hold = shared_from_this();
  if (j.has("log")) app::log("play", j["log"].s());
  else if (j.has("started")) { pid = (u32)j["started"].l(); base = j["base"].s(); handle_ = OpenProcess(PROCESS_TERMINATE | SYNCHRONIZE, FALSE, pid); startedAt = nowMs(); if (stopped) send(Json::object({{"do", "close"}, {"grace", 1000}})); if (want_.guarded) watch_ = loop::every(10000, [this] { watchKeeper(); }); if (onStarted) { auto f = onStarted; onStarted = nullptr; f(""); } }
  else if (j.has("failed")) { string why = startProblem((u32)j["failed"].l(), j["text"].s()); app::log("play", why + " [" + j["text"].s() + ", " + j["failed"].text() + "]"); going_ = false; if (onStarted) { auto f = onStarted; onStarted = nullptr; f(why); } }
  else if (j.has("shown")) { shown = true; if (onShown) onShown(); }
  else if (j.has("inside")) { inside = j["inside"].b(); if (!inside && !j["text"].s().empty()) app::log("play", "Could not put the game window inside the launcher (" + j["text"].s() + "); it stays a window of its own."); if (onInside) onInside(); }
  else if (j.has("front")) { front = j["front"].b(); if (onFront) onFront(); }
  else if (j.has("key")) { if (onKey) onKey(j["key"].s()); }
  else if (j.has("still")) { if (onStill) onStill(j["still"].n()); }
  else if (j.has("settings")) { if (onSettings) onSettings(j["settings"].l()); }
  else if (j.has("ends")) { endedFor = j["ends"].s(); app::log("play", endedFor); }
  else if (j.has("locked")) { app::log("play", j["locked"].s()); launcher::currentAccount([](const Reply&) {}); } // the account says itself that it is locked
  else if (j.has("sent")) sent = j["sent"].s();
  else if (j.has("exit")) exited((u32)j["exit"].l());
}
void GameSession::exited(u32 code) { if (over) return; over = true; inside = front = false; if (watch_) loop::cancel(watch_); watch_ = 0; if (handle_) CloseHandle((HANDLE)handle_); handle_ = nullptr; if (onExit) { auto f = onExit; onExit = nullptr; f(code); } }
// The keeper ends by itself once the game is gone. Before that somebody ended
// it, or it broke: no game goes on without it. That alone is no proof of a
// cheat (antivirus programs and the Task Manager end programs, too).
void GameSession::keeperGone(int code) {
  auto hold = shared_from_this(); if (over || !going_) return; if (!pid) { going_ = false; if (onStarted) { auto f = onStarted; onStarted = nullptr; f("The game's protection could not start on this PC (" + str(code) + ")."); } return; }
  app::log("play", "The game's keeper ended (" + fmt("%08X", code) + ")."); if (want_.guarded) { endedFor = "The game closed because its protection was stopped."; api::Call c = api::post("guard", Json::object({{"pass", want_.pass}, {"state", "lost"}, {"detail", fmt("the keeper ended (%08X)", code)}}), 10000, api::As::Nobody); api::go(c, [](const Reply&) {}); }
  if (handle_) { TerminateProcess((HANDLE)handle_, 1); WaitForSingleObject((HANDLE)handle_, 2000); } exited(1);
}
// Some programs stop others for a while (game boosters do, and so do cheats):
// the protection goes on at once, and the third time the game closes.
void GameSession::watchKeeper() {
  int all = 0, still = 0; if (!keeper_ || over || !keeper_->running() || !guard::threadsOf(keeper_->id, all, still) || !all || still * 2 < all) return; static auto go = (LONG(NTAPI*)(HANDLE))GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "NtResumeProcess"); if (go) go((HANDLE)keeper_->handle);
  app::log("play", "Another program had stopped the game's protection; it goes on."); if (++held_ < 3) return; endedFor = "The game closed because another program kept stopping its protection. Close that program and play again."; api::go(api::post("guard", Json::object({{"pass", want_.pass}, {"state", "lost"}, {"detail", "the keeper was stopped three times"}}), 10000, api::As::Nobody), [](const Reply&) {}); stop(1000);
}
void GameSession::stop(double graceMs) { if (stopped || over) return; stopped = true; if (pid) send(Json::object({{"do", "close"}, {"grace", graceMs}})); }
static Json rect(const char* what, IRect r) { return Json::object({{"do", what}, {"x", r.x0}, {"y", r.y0}, {"w", r.w()}, {"h", r.h()}}); }
void GameSession::embed(void* window, IRect r) { Json j = rect("embed", r); j.set("parent", (double)(uintptr_t)window); send(j); }
void GameSession::place(IRect r) { if (inside) send(rect("place", r)); }
void GameSession::focus() { if (inside) send(Json::object({{"do", "focus"}})); }
void GameSession::wantF8(bool on) { send(Json::object({{"do", "keys"}, {"f8", on}})); }
GameSession::~GameSession() { if (watch_) loop::cancel(watch_); if (handle_) CloseHandle((HANDLE)handle_); if (keeper_) keeper_->forget(); }
void GameSession::warmUp() { sys::work([] { Bytes b; files::read(sys::programFile(), b); }); }
bool GameSession::ready(const std::function<void(const string&)>&, string&) { return true; }
bool GameSession::canEmbed() { return true; }
