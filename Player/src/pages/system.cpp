// Settings about this PC: Storage (game files, what games downloaded, what can
// be freed, and Setup) and About with the launcher's updates.
#include "pages/settings.h"
#include "plat/sys.h"
using namespace ui;

static N logBox(const string& id, const string& title) { // what a part of the launcher is doing, the newest line at the bottom
  N log = el("pre", "log"); log->setId("log-" + id); return add(el("details", "log-box"), el("summary", "", title), log);
}
static void logLine(const string& area, const string& line) {
  N n = byId("log-" + area); if (!n) return; Clock c = localClock(nowMs()); bool bottom = n->scrollY + n->viewH() >= n->fullH - 4; string t = n->textContent() + fmt("%02d:%02d:%02d  ", c.hour, c.minute, c.second) + line + "\n";
  size_t lines = std::count(t.begin(), t.end(), '\n'), at = 0; while (lines-- > 400) at = t.find('\n', at) + 1; n->text(t.substr(at)); if (bottom) loop::post([n] { n->scrollTo(0, 1e9f); });
}

// --- Storage: the game files -----------------------------------------------------------------------

N storagePanel; static N filesSection, filesLead, filesServer, filesField, filesButton, filesBar; static bool wanted, downloading; static int again; // wanted: Setup found newer ones on the server
bool downloadingFiles() { return downloading; }
static void download();
void showFiles() { // only while there is something to download
  if (!filesSection || downloading) return; bool needed = state["needsFiles"].b(); filesSection->hide(!needed && !wanted); filesField->hide(state["fixedServer"].b()); if (filesServer->value().empty()) filesServer->setValue(serverAddress());
  filesLead->text(needed ? T("The game files are about 75 MB.") : T("Your server has a newer version of the game files."));
}
// The first run: they come by themselves, whatever page is open, and go on when a Play that was getting them was cancelled.
bool getFirstFiles() { if (!state["needsFiles"].b() || app::server().empty()) return false; filesServer->setValue(app::server()); download(); return true; }
static void download() {
  if (downloading) return; bool first = state["needsFiles"].b(); string address = trim(filesServer->value()); loop::cancel(again); again = 0; downloading = true; if (first) { TaskWant w; w.bar = true; task("files", T("Getting the game…"), w); }
  filesButton->setDisabled(true); filesBar->hide(false); filesBar->unattr("value");
  auto done = [first](const Reply& r) {
    filesBar->hide(); filesButton->setDisabled(false);
    if (!r.ok) { downloading = false; setStatus("files-status", r.say(), "error"); if (first) { TaskWant w; w.bad = true; w.action = T("Try Again"); w.act = [] { loop::post(download); }; task("files", T("The game did not download. {0}", r.say()), w); again = loop::after(30000, [] { getFirstFiles(); }); } return; }
    setStatus("files-status", T("The game files are ready."), "good"); if (first) { TaskWant w; w.done = true; task("files", T("The game is ready."), w); } refreshState();
    loop::after(1500, [] { downloading = wanted = false; setStatus("files-status", ""); showFiles(); if (screen == "shell" && !me && !guest) openSignIn("signup"); }); // the first run: on to an account
  };
  if (state["fixedServer"].b() || address == app::server()) launcher::downloadFiles(done); else launcher::setServer(address, [done](const Reply& r) { if (!r.ok) done(r); else launcher::downloadFiles(done); });
}
static void filesProgress(const Json& p) { // the first download shows on every page; the loading screen has its own
  bool first = state["needsFiles"].b(); string phase = p["phase"].s(), done = mbText(p["received"].n()), total = mbText(p["total"].n());
  auto say = [&](const string& text, double share) { setStatus("files-status", text); if (share < 0) filesBar->unattr("value"); else filesBar->attr("value", str(share)); if (!first) return; TaskWant w; w.bar = true; w.share = share; task("files", share < 0 ? T("Getting the game: {0}", text) : T("Getting the game, {0}", text), w); };
  if (phase == "checking") say(T("Contacting the server…"), -1); if (phase == "download") say(T("{0} of {1} MB", done, total), p["total"].n() ? p["received"].n() / p["total"].n() : 0); if (phase == "retry") say(T("The connection dropped. Continuing from {0} MB (try {1})…", done, p["attempt"].text()), -1);
  if (phase == "unpack") say(T("Unpacking…"), -1); if (phase == "done" && first) { TaskWant w; w.done = true; task("files", T("The game is ready."), w); refreshState(); }
}

// --- Storage: what games downloaded, and what can be deleted ------------------------------------------

static N installSection, installPick, assetsClear; static bool cleaning; struct CleanRow { const char* kind; const char* label; const char* verb; N size, remove, row; };
static CleanRow rows[] = {{"logs", "Game logs and crash reports", "Delete"}, {"updates", "Launcher update files", "Delete"}, {"leftovers", "Unfinished downloads", "Delete"}, {"studio", "Studio", "Remove"}};
static void showAssets() { launcher::assetCache([](const Reply& r) { if (!r.ok) { setStatus("assets-status", r.say(), "error"); return; } setStatus("assets-status", r.data["files"].n() ? megabytes(r.data["bytes"].n()) : T("None")); assetsClear->setDisabled(!r.data["files"].n()); }); }
static void showStorage() { launcher::storageSizes([](const Reply& r) { if (!r.ok) { feedback(r); return; } for (auto& c : rows) { const Json& p = r.data[c.kind]; c.row->hide(p.isNull()); if (p.isNull()) continue; c.size->text(p["files"].n() ? megabytes(p["bytes"].n()) : T("None")); c.remove->setDisabled(cleaning || !p["files"].n()); } }); }
static void clean(const string& kind) {
  if (cleaning) return; cleaning = true; for (auto& c : rows) c.remove->setDisabled(true);
  launcher::cleanStorage(kind, [](const Reply& r) { cleaning = false; if (!r.ok) feedback(r); else feedback(T("Freed {0}.", megabytes(r.data["bytes"].n())) + (r.data["skipped"] ? " " + T("Files still in use: {0}.", number(r.data["skipped"].n())) : ""), true); showStorage(); });
}

// --- Setup: what this PC needs --------------------------------------------------------------------------

static N checks;
static void refreshChecks() {
  if (checks->kids.empty()) checks->append(loadingState());
  launcher::setupChecks([](const Reply& r) {
    checks->clear(); if (!r.ok) { checks->append(emptyState(r.say())); return; }
    for (auto& c : r.data.items()) { bool ok = c["ok"].b(); checks->append(add(el("div", ok ? "check-row ok" : "check-row"), icon(ok ? "check" : "warn"), add(el("div", "check-words"), el("div", "", lang::server(c["label"].s())), el("div", "text-secondary selectable", lang::server(c["detail"].s()))), c["action"] ? button(T("Download"), "btn-secondary btn-sm", [] { wanted = true; showFiles(); byId("pages")->scrollTo(0, 0); }) : N())); }
  });
}

// --- About and updates --------------------------------------------------------------------------------------

static N aboutVersion, aboutFiles, aboutFilesRow, aboutUpdate, updateCheck, updateRestart; static Json latest; static i64 checkedAt;
static void drawAbout() {
  if (!aboutVersion) return; aboutVersion->text(state["version"].s()); string files = state["filesVersion"].s(); aboutFilesRow->hide(files.empty()); aboutFiles->text(files.empty() ? "" : T("Version {0}", files)); string s = latest["state"].s(), v = latest["version"].s();
  aboutUpdate->text(s == "checking" ? T("Checking…") : s == "current" ? (checkedAt ? T("Up to date, checked at {0}", whenText(isoTime(checkedAt))) : T("Up to date")) : s == "downloading" ? T("Downloading {0}, {1}%", v, latest["percent"].i()) : s == "ready" ? T("Version {0} is ready", v) : s == "error" ? T("Could not check: {0}", lang::server(latest["message"].s())) : s == "off" ? T("Off for this copy") : "");
  updateCheck->hide(s == "off" || s == "ready"); updateCheck->setDisabled(s == "checking" || s == "downloading"); updateRestart->hide(s != "ready");
}
void showUpdate(const Json& u) { // the green button in the bar: an update coming in, then ready
  if (u.isObject()) latest = u; N pill = byId("update-pill"); if (!pill) return; string s = latest["state"].s(); pill->hide(s != "downloading" && s != "ready"); pill->setDisabled(s == "downloading"); if (s == "downloading") pill->text(T("Updating {0}%", latest["percent"].i())); if (s == "ready") pill->text(T("Restart to Update")); pill->tip(latest["version"] ? T("Launcher {0}", latest["version"].s()) : ""); drawAbout();
}
static void restartToUpdate() { string wrong = launcher::installUpdate(); if (!wrong.empty()) feedback(lang::server(wrong)); }
void showWhatsNew(const string& version) { // all of it, or the new version once after an update
  N body = el("div", "changelog"); for (auto& e : launcher::changelog().items()) { if (!version.empty() && e["version"].s() != version) continue; N list = el("ul"); for (auto& i : e["items"].items()) list->append(el("li", "", i.s())); body->append(add(el("section", "changelog-entry"), version.empty() ? add(el("h3"), el("span", "", e["version"].s()), e["date"] ? el("time", "text-secondary", dayText(e["date"].s() + "T12:00:00", true)) : N()) : N(), e["title"] ? el("b", "", e["title"].s()) : N(), list)); }
  if (body->kids.empty()) return; DialogWant d; d.title = version.empty() ? T("Update Log") : T("What’s New in {0}", version); d.cls = "wide"; d.body = body; d.buttons = {button(T("Close"), "btn-secondary", closeDialog)}; openDialog(std::move(d));
}
void paintHosting() {}

void systemPages() {
  storagePanel = settingsPanel("storage", T("Storage"), {nullptr, [](const Json&) { bool choice = state["installMode"].isText(); installSection->hide(!choice); if (choice) installPick->setValue(state["installMode"].s()); showFiles(); showAssets(); showStorage(); refreshChecks(); }});
  N files = settingsPart(storagePanel.get(), T("Game Files")); filesSection = N(files->parent); filesLead = el("p"); InputWant w; w.placeholder = "https://play.example.com"; w.cls = "text-input"; filesServer = input(w); filesField = field(T("Server address"), filesServer); filesButton = button(T("Download"), "btn-green", download); filesBar = el("progress", "hidden"); filesBar->attr("max", "1"); add(files, filesLead, filesField, add(el("div", "button-row"), filesButton, statusText("files-status")), filesBar);
  N install = settingsPart(storagePanel.get(), T("Installed as")); installSection = N(install->parent); // only an installed launcher that plays on its server has the choice
  installPick = select({{"launcher", T("Launcher")}, {"standalone", T("Standalone")}}, "launcher", T("Installed as"), [](const string& mode) { launcher::setInstallMode(mode, [mode](const Reply& r) { if (!r.ok) { feedback(r); return; } state.set("installMode", mode); feedback(mode == "standalone" ? T("The next time Radon Player opens the website, and Play there starts the game.") : T("Radon Player opens this window again."), true); }); });
  settingLine(install.get(), T("Launcher or standalone"), greyText(T("Standalone has no launcher window. You play from the website.")), installPick)->addClass("wide");
  assetsClear = button(T("Clear"), "btn-secondary btn-sm", [] { assetsClear->setDisabled(true); launcher::clearAssetCache([](const Reply& r) { if (!r.ok) feedback(r); showAssets(); }); }); settingLine(settingsPart(storagePanel.get(), T("Game Downloads")).get(), T("On this PC"), statusText("assets-status"), add(el("span", "button-row"), link({"settings", with({{"panel", "general"}})}, "btn btn-secondary btn-sm", T("Limit")), assetsClear));
  N free = settingsPart(storagePanel.get(), T("Free Up Space")); for (auto& c : rows) { string kind = c.kind; c.size = el("span", "text-secondary"); c.remove = button(T(c.verb), "btn-secondary btn-sm", [kind] { if (kind != "studio") { clean(kind); return; } ConfirmWant w; w.title = T("Remove Studio"); w.text = T("It downloads again the next time you open it."); w.yes = T("Remove"); w.cls = "btn-primary"; confirmBox(w, [kind](bool yes) { if (yes) clean(kind); }); }); c.row = settingLine(free.get(), T(c.label), c.size, c.remove); }
  checks = settingsPart(storagePanel.get(), T("Setup"), button(T("Check Again"), "btn-secondary btn-xs", refreshChecks));

  N panel = settingsPanel("about", T("About"), {nullptr, [](const Json&) { drawAbout(); }}), about = settingsPart(panel.get(), T("About")); aboutVersion = el("span", "selectable"); aboutFiles = el("span", "selectable"); aboutUpdate = el("span", "text-secondary"); settingLine(about.get(), T("Launcher"), aboutVersion, button(T("Update Log"), "btn-secondary btn-sm", [] { showWhatsNew(""); })); aboutFilesRow = settingLine(about.get(), T("Game files"), aboutFiles, N());
  updateCheck = button(T("Check for Updates"), "btn-secondary btn-sm", [] { checkedAt = nowMs(); launcher::checkForUpdates(); }); updateRestart = button(T("Restart to Update"), "btn-green btn-sm hidden", restartToUpdate); settingLine(about.get(), T("Updates"), aboutUpdate, add(el("span", "button-row"), updateCheck, updateRestart));
  settingLine(about.get(), T("Launcher log"), greyText(T("Send it to your host when a game won’t start")), button(T("Open"), "btn-secondary btn-sm", launcher::openLauncherLog)); N folders = el("span", "button-row"); for (auto& f : {std::make_pair("root", "Launcher"), std::make_pair("config", "Config"), std::make_pair("logs", "Logs")}) { string which = f.first; folders->append(button(T(f.second), "btn-secondary btn-sm", [which] { launcher::openFolder(which); })); } settingLine(about.get(), T("Folders"), N(), folders); panel->append(logBox("play", T("Game Log")));
  byId("update-pill")->click([] { if (latest["state"].s() == "ready") { restartToUpdate(); return; } go("settings", with({{"panel", "about"}})); if (!updateCheck->disabled) { checkedAt = nowMs(); launcher::checkForUpdates(); } });
  app::logged.listen([](const string& area, const string& line) { logLine(area, line); }); launcher::filesProgress.listen(filesProgress); launcher::updateStatus.listen([](const Json& u) { if (u["state"].s() == "current" && !checkedAt) checkedAt = nowMs(); showUpdate(u); });
}
