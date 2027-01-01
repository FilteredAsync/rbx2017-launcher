// The installer and its end, shortcuts, links and the taskbar's list on
// Windows. The registry keys and the words an update is started with are the
// ones of the installers before 3.2 (electron-builder's), so either kind finds
// and replaces the other.
#include "setup/setup.h"
#include "app/lang.h"
#include "app/launcher.h"
#include "app/updates.h"
#include "base/assets.h"
#include "base/pack.h"
#include "game/files.h"
#include "game/profile.h"
#include "pages/ui.h"
#include "plat/sys.h"
#include "plat/win.h"
#include "version.h"
#include <shellapi.h>
#include <shlobj.h>
#include <propkey.h>
#include <psapi.h>
#include <propvarutil.h>
#include <array>
#include <thread>

namespace updates { string folder() { static string dir = [] { PWSTR s = nullptr; string out; if (app::test) return files::joinPath(app::data(), "updates"); if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &s)) && s) out = files::joinPath(narrow(s), "robloxclient-launcher-updater"); CoTaskMemFree(s); return out; }(); return dir; } }

namespace setup {
static const char* const EXE = "RobloxClient Launcher.exe"; static const char* const GUID_ = "e05d9421-7519-50a5-ae49-f0996f145c4c"; // electron-builder's, made of com.rbx2017.launcher
static const char* const ABOUT = "Play on the 2017 client."; static const char* const STUDIO_ABOUT = "Make games with the 2017 Studio.";
static void log(const string& s) { app::log("launcher", s); }

// --- the registry -------------------------------------------------------------------------------------------

struct Place { HKEY root = HKEY_CURRENT_USER; REGSAM view = 0; string folder; bool all() const { return root == HKEY_LOCAL_MACHINE; } };
static string installKey() { return app::test ? "Software\\RadonTest\\Install" : string("Software\\") + GUID_; }
static string uninstallKey() { return app::test ? "Software\\RadonTest\\Uninstall" : string("Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\") + GUID_; }
static string regRead(HKEY root, const string& key, const char* name, REGSAM view = 0) { HKEY k; string out; if (RegOpenKeyExW(root, wide(key).c_str(), 0, KEY_READ | view, &k)) return out; wchar_t b[2048]; DWORD n = sizeof b - 2, type = 0; if (!RegQueryValueExW(k, name ? wide(name).c_str() : nullptr, nullptr, &type, (BYTE*)b, &n) && (type == REG_SZ || type == REG_EXPAND_SZ)) { b[n / 2] = 0; out = narrow(b); } RegCloseKey(k); return out; }
struct Writer { HKEY k = nullptr; Writer(HKEY root, const string& key, REGSAM view = 0) { RegCreateKeyExW(root, wide(key).c_str(), 0, nullptr, 0, KEY_WRITE | view, nullptr, &k, nullptr); } ~Writer() { if (k) RegCloseKey(k); } void text(const char* name, const string& v) { auto w = wide(v); if (k) RegSetValueExW(k, name ? wide(name).c_str() : nullptr, 0, REG_SZ, (const BYTE*)w.c_str(), (DWORD)(w.size() + 1) * 2); } void number(const char* name, DWORD v) { if (k) RegSetValueExW(k, wide(name).c_str(), 0, REG_DWORD, (const BYTE*)&v, 4); } };
static Place before() { // where it is installed now
  Place p; p.folder = regRead(HKEY_CURRENT_USER, installKey(), "InstallLocation"); if (!p.folder.empty() || app::test) return p; for (REGSAM view : {KEY_WOW64_64KEY, KEY_WOW64_32KEY}) { string f = regRead(HKEY_LOCAL_MACHINE, installKey(), "InstallLocation", view); if (!f.empty()) { p.root = HKEY_LOCAL_MACHINE; p.view = view; p.folder = f; return p; } } return p;
}
bool installed() { string f = before().folder; while (!f.empty() && f.back() == '\\') f.pop_back(); return !f.empty() && lower(f) == lower(files::folderOf(sys::programFile())); }

// --- shortcuts -------------------------------------------------------------------------------------------------

template <class T> struct Com { T* p = nullptr; ~Com() { if (p) p->Release(); } T** operator&() { return &p; } T* operator->() { return p; } explicit operator bool() const { return p != nullptr; } };
static string known(const KNOWNFOLDERID& id) { PWSTR s = nullptr; string out; if (SUCCEEDED(SHGetKnownFolderPath(id, 0, nullptr, &s)) && s) out = narrow(s); CoTaskMemFree(s); return out; }
static string startMenu(bool all) { if (app::test) { string d = files::joinPath(app::data(), "start-menu"); files::makeFolder(d); return d; } return known(all ? FOLDERID_CommonPrograms : FOLDERID_Programs); }
static string desktop(bool all) { if (app::test) { string d = files::joinPath(app::data(), "desktop"); files::makeFolder(d); return d; } return known(all ? FOLDERID_PublicDesktop : FOLDERID_Desktop); }
static void appId(IShellLinkW* l, const wchar_t* title) { Com<IPropertyStore> store; if (FAILED(l->QueryInterface(IID_PPV_ARGS(&store)))) return; PROPVARIANT v; if (!title && SUCCEEDED(InitPropVariantFromString(wide(app::appId()).c_str(), &v))) { store->SetValue(PKEY_AppUserModel_ID, v); PropVariantClear(&v); } if (title && SUCCEEDED(InitPropVariantFromString(title, &v))) { store->SetValue(PKEY_Title, v); PropVariantClear(&v); } store->Commit(); }
static bool link(const string& file, const string& exe, const string& words, int icon, const string& about) {
  CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED); Com<IShellLinkW> l; if (FAILED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&l)))) return false; l->SetPath(wide(exe).c_str()); l->SetArguments(wide(words).c_str()); l->SetWorkingDirectory(wide(files::folderOf(exe)).c_str()); l->SetIconLocation(wide(exe).c_str(), icon); l->SetDescription(wide(about).c_str()); appId(l.p, nullptr);
  Com<IPersistFile> f; if (FAILED(l->QueryInterface(IID_PPV_ARGS(&f))) || FAILED(f->Save(wide(file).c_str(), TRUE))) { log("Could not write the shortcut " + files::nameOf(file) + "."); return false; } SHChangeNotify(SHCNE_CREATE, SHCNF_PATHW, wide(file).c_str(), nullptr); return true;
}
struct Links { bool player = true, studio = true, desk = false; }; // which are made when they are not there
static void links(const string& exe, bool standalone, bool all, const Links& w) {
  string player = files::joinPath(startMenu(all), "Radon Player.lnk"), studio = files::joinPath(startMenu(all), "Radon Studio.lnk"), desk = files::joinPath(desktop(all), "Radon Player.lnk"), words = standalone ? "--player" : "";
  if (w.player || files::exists(player)) link(player, exe, words, 0, ABOUT); if (w.desk || files::exists(desk)) link(desk, exe, words, 0, ABOUT); if (w.studio || files::exists(studio)) link(studio, exe, "--studio", 1, STUDIO_ABOUT);
}
void shortcuts(bool standalone) { if (installed()) links(sys::programFile(), standalone, before().all(), Links{true, true, false}); }

void registerLinks() {
  if (app::test || !installed()) return; string exe = sys::programFile(), command = "\"" + exe + "\" \"%1\"", key = "Software\\Classes\\rbx2017"; if (regRead(HKEY_CURRENT_USER, key + "\\shell\\open\\command", nullptr) == command) return;
  Writer a(HKEY_CURRENT_USER, key); a.text(nullptr, "URL:rbx2017"); a.text("URL Protocol", ""); Writer b(HKEY_CURRENT_USER, key + "\\DefaultIcon"); b.text(nullptr, "\"" + exe + "\",0"); Writer c(HKEY_CURRENT_USER, key + "\\shell\\open\\command"); c.text(nullptr, command); if (!c.k) log("Could not register rbx2017:// links (share links will not open the launcher).");
}

void tasks(bool on) {
  CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED); Com<ICustomDestinationList> list; if (FAILED(CoCreateInstance(CLSID_DestinationList, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&list)))) return; list->SetAppID(wide(app::appId()).c_str()); if (!on) { list->DeleteList(wide(app::appId()).c_str()); return; }
  UINT slots; Com<IObjectArray> gone; if (FAILED(list->BeginList(&slots, IID_PPV_ARGS(&gone)))) return; Com<IObjectCollection> all; if (FAILED(CoCreateInstance(CLSID_EnumerableObjectCollection, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&all)))) return; string exe = sys::programFile();
  for (auto& t : {std::array<const char*, 3>{"--player", "Games", "Open the website"}, {"--studio", "Radon Studio", "Make games"}, {"--settings", "Settings", "Graphics, downloads and logs"}}) { Com<IShellLinkW> l; if (FAILED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&l)))) return; l->SetPath(wide(exe).c_str()); l->SetArguments(wide(t[0]).c_str()); l->SetIconLocation(wide(exe).c_str(), strcmp(t[0], "--studio") ? 0 : 1); l->SetDescription(wide(T(t[2])).c_str()); appId(l.p, wide(T(t[1])).c_str()); all->AddObject(l.p); }
  Com<IObjectArray> array; if (SUCCEEDED(all->QueryInterface(IID_PPV_ARGS(&array)))) { list->AddUserTasks(array.p); list->CommitList(); }
}

// --- putting it there ------------------------------------------------------------------------------------------

// What the launchers up to 3.1 had beside the .exe, and nothing else: whatever
// somebody keeps in the folder stays.
static const char* const OLD[] = {"chrome_100_percent.pak", "chrome_200_percent.pak", "d3dcompiler_47.dll", "dxcompiler.dll", "dxil.dll", "electron_wer.dll", "ffmpeg.dll", "icudtl.dat", "libEGL.dll", "libGLESv2.dll", "locales", "resources", "resources.pak", "snapshot_blob.bin", "v8_context_snapshot.bin", "version", "vk_swiftshader.dll", "vk_swiftshader_icd.json", "vulkan-1.dll", "LICENSE.electron.txt", "LICENSES.chromium.html", "LICENSES.chromium.zip", "Uninstall Radon Player.exe", "Uninstall RobloxClient Launcher.exe", "uninstallerIcon.ico", "studio.ico", "Webserver"};
static const char* const OWN[] = {"Client", "Studio", "Offline", "offline-data", "profile", "config", "cache", "downloads"};

static vector<DWORD> running(const string& exe) { vector<DWORD> out; DWORD all[4096], n = 0; if (!K32EnumProcesses(all, sizeof all, &n)) return out; string want = lower(exe); for (DWORD i = 0; i < n / 4; i++) { if (!all[i] || all[i] == GetCurrentProcessId()) continue; Handle p(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, all[i])); wchar_t b[2048]; DWORD size = 2048; if (p && QueryFullProcessImageNameW(p, 0, b, &size) && lower(narrow(b, size)) == want) out.push_back(all[i]); } return out; }
static bool waitGone(const string& exe, double ms) { for (double from = ticksMs(); !running(exe).empty();) { if (ticksMs() - from > ms) return false; std::this_thread::sleep_for(std::chrono::milliseconds(200)); } return true; }
static void endThem(const string& exe) { for (DWORD id : running(exe)) { Handle p(OpenProcess(PROCESS_TERMINATE | SYNCHRONIZE, FALSE, id)); if (p) { TerminateProcess(p, 0); WaitForSingleObject(p, 3000); } } }

struct Job { string folder; bool standalone = false, update = false, desk = true; Place place; };
static bool put(const Job& j, string& problem) { // the program, the keys and the shortcuts
  string self = sys::programFile(), exe = files::joinPath(j.folder, EXE), fresh = exe + ".new"; Mark m = mark(self); if (!files::makeFolder(j.folder)) { problem = files::lastError(); return false; }
  { files::File in, out; Bytes b(1 << 20); i64 left = m ? m.program : files::sizeOf(self); bool ok = in.openRead(self) && out.openWrite(fresh); while (ok && left > 0) { size_t n = in.read(b.data(), (size_t)std::min<i64>(left, (i64)b.size())); ok = n > 0 && out.write(b.data(), n); left -= n; } out.close(); if (!ok || left) { problem = files::lastError(); files::removeFile(fresh); return false; } }
  if (m && m.about["program"] && sha256File(fresh) != m.about["program"].s()) { files::removeFile(fresh); problem = "This installer is damaged. Download it again."; return false; }
  bool first = !files::exists(exe); for (int i = 0; !files::move(fresh, exe); i++) { if (i == 3) files::move(exe, exe + ".old-" + str((long long)nowMs())); if (i > 12) { problem = files::lastError(); files::removeFile(fresh); return false; } std::this_thread::sleep_for(std::chrono::milliseconds(500)); } // somebody still reads the old one
  for (auto n : OLD) { string f = files::joinPath(j.folder, n); if (files::isFolder(f)) files::removeTree(f); else if (files::exists(f)) files::removeFile(f); } for (auto& e : files::list(j.folder)) if (!e.folder && starts(e.name, string(EXE) + ".old-")) files::removeFile(files::joinPath(j.folder, e.name));
  app::useRoot(j.folder); bool links_ = first || !j.update; if (!j.update) app::setStandalone(j.standalone); string state = app::inRoot("config/installed.json"); bool studioBefore = files::readJson(state)["studioLink"].b(); // updates leave the shortcuts as they are, but Studio's is new for the form with the launcher
  links(exe, j.update ? app::standalone() : j.standalone, j.place.all(), Links{links_, links_ || !studioBefore, links_ && j.desk}); files::writeJson(state, Json::object({{"version", RADON_VERSION}, {"studioLink", true}}));
  Writer a(j.place.root, installKey(), j.place.view); a.text("InstallLocation", j.folder); a.text("KeepShortcuts", "true"); a.text("ShortcutName", "Radon Player"); Writer b(j.place.root, uninstallKey(), j.place.view); string quoted = "\"" + exe + "\" --uninstall"; b.text("DisplayName", string("Radon Player ") + RADON_VERSION); b.text("UninstallString", quoted); b.text("QuietUninstallString", quoted + " /S"); b.text("DisplayVersion", RADON_VERSION); b.text("DisplayIcon", exe + ",0"); b.text("Publisher", "Radon"); b.text("Comments", ABOUT); b.text("InstallLocation", j.folder); b.number("NoModify", 1); b.number("NoRepair", 1); b.number("EstimatedSize", 90000); if (!a.k || !b.k) { problem = "Windows would not write this down."; return false; }
  log(string(j.update ? "Updated to " : "Installed ") + RADON_VERSION + " in " + j.folder + "."); return true;
}
static Reply packed(const std::function<void(const Json&)>& say) { // the game files inside the installer
  string self = sys::programFile(); Mark m = mark(self); if (!m || !m.pack) return Reply::good(); const Json& want = m.about["manifest"]; if (gameFiles().intact() && gameFiles().installed()["version"] == want["version"]) return Reply::good(); string part = app::inRoot("downloads/game-files.tar.zst"); files::makeFolder(files::folderOf(part)); say(Json::object({{"phase", "unpack"}}));
  { files::File in, out; Bytes b(1 << 20); i64 left = m.pack; if (!in.openRead(self) || !in.seek(m.program) || !out.openWrite(part)) return Reply::bad(files::lastError()); while (left > 0) { size_t n = in.read(b.data(), (size_t)std::min<i64>(left, (i64)b.size())); if (!n || !out.write(b.data(), n)) return Reply::bad(files::lastError()); left -= n; } }
  Reply r = sha256File(part) == want["package"]["sha256"].s() ? gameFiles().place(part, want) : Reply::bad("This installer is damaged. Download it again."); files::removeFile(part); return r;
}

static bool canWrite(const string& folder) { string at = folder; while (!files::isFolder(at)) { string up = files::folderOf(at); if (up == at || up.size() < 2) return false; at = up; } string t = files::joinPath(at, "radon-" + randomHex(4) + ".tmp"); bool ok = files::write(t, string_view("x", 1)); files::removeFile(t); return ok; }
static int elevated(const string& words) { std::wstring self = wide(sys::programFile()), w = wide(words); SHELLEXECUTEINFOW s = {sizeof s}; s.fMask = SEE_MASK_NOCLOSEPROCESS; s.lpVerb = L"runas"; s.lpFile = self.c_str(); s.lpParameters = w.c_str(); s.nShow = SW_SHOWNORMAL; if (!ShellExecuteExW(&s) || !s.hProcess) return 1; WaitForSingleObject(s.hProcess, INFINITE); DWORD code = 1; GetExitCodeProcess(s.hProcess, &code); CloseHandle(s.hProcess); return (int)code; }
static string folderWord() { string line = narrow(GetCommandLineW()); size_t at = line.find("/D="); if (at == string::npos) return ""; string f = trim(line.substr(at + 3)); while (!f.empty() && (f.back() == '"' || f.back() == '\\')) f.pop_back(); return f; } // NSIS: the last word, without quotes
static void startIt(const string& folder, const vector<string>& words) { sys::Start s; s.file = files::joinPath(folder, EXE); s.folder = folder; s.args = words; s.hidden = false; string problem; auto p = sys::start(s, problem); if (p) p->forget(); else log("Could not start the program: " + problem); }

static int silent(const vector<string>& words) {
  auto has = [&](const char* w) { return std::find(words.begin(), words.end(), w) != words.end(); }; Job j; j.place = before(); string d = folderWord(); j.folder = !d.empty() ? d : !j.place.folder.empty() ? j.place.folder : files::joinPath(known(FOLDERID_LocalAppData), "Programs", "Radon Player"); j.update = has("--updated") || files::exists(files::joinPath(j.folder, EXE)); bool inner = has("--elevated");
  if (!inner && (j.place.all() || !canWrite(j.folder))) { int code = elevated("--updated /S --elevated /D=" + j.folder); if (!code && has("--force-run")) startIt(j.folder, {"--updated"}); return code; }
  string exe = files::joinPath(j.folder, EXE), problem; if (!waitGone(exe, 20000)) endThem(exe); bool ok = put(j, problem); if (!ok) log("The update did not work: " + problem); else if (!packed([](const Json&) {}).ok) log("The game files of the installer could not be used."); if (has("--force-run") && files::exists(exe)) startIt(j.folder, {"--updated"}); return ok ? 0 : 2;
}

// --- its window ---------------------------------------------------------------------------------------------------

static std::unique_ptr<Window> window; static std::shared_ptr<Job> job; static bool working = false; static int result = 1;
static void dress(Window& w) { static std::shared_ptr<Sheet> sheet = [] { auto s = std::make_shared<Sheet>(); s->parse(assetText("small.css")); return s; }(); w.doc.styler.setSheets({sheet}); w.doc.body->addClass("setup"); }
static N head(const string& text) { N logo = el("img"); logo->attr("src", "boot-logo.png"); return add(el("div", "head"), logo, el("h1", "", text)); }
static void finished() {
  result = 0; working = false; N run = ui::button(T("Open Radon"), "main", [] { startIt(job->folder, {}); window->close(); }); window->doc.body->replace({head(T("Radon is installed.")), el("p", "", job->standalone ? T("Play on the website. Radon Player and Radon Studio are in the Start menu.") : T("Radon Player and Radon Studio are in the Start menu.")), add(el("div", "foot"), ui::button(T("Close"), "", [] { window->close(); }), run)}); window->doc.setFocus(run.get(), false);
}
static void wrong(const string& text, Fn again) { working = false; window->doc.body->replace({head(T("That did not work.")), el("p", "", lang::server(text)), add(el("div", "foot"), ui::button(T("Close"), "", [] { window->close(); }), ui::button(T("Try Again"), "main", again))}); }
static void go() {
  working = true; N text = el("p", "", T("Installing…")), fill = el("i"), bar = add(el("div", "bar"), fill); window->doc.body->replace({head(T("Installing Radon")), bar, text}); auto show = [text, fill](const string& s, double share) { loop::post([=] { if (!window) return; text->text(s); fill->css("width", share < 0 ? "0" : fmt("%.1f%%", share * 100)); window->progress((float)share); }); };
  auto say = [show](const Json& i) { string phase = i["phase"].s(); double all = i["total"].n(), got = i["received"].n(); if (phase == "download" && all > 0) show(T("Getting the game, {0}", T("{0} of {1} MB", str((long long)llround(got / 1048576)), str((long long)llround(all / 1048576)))), got / all); if (phase == "unpack") show(T("Unpacking…"), 1); if (phase == "checking") show(T("Contacting the server…"), -1); };
  auto j = job; sys::work([=] {
    string exe = files::joinPath(j->folder, EXE), problem; if (!running(exe).empty()) endThem(exe); if (!put(*j, problem)) { string p = problem; loop::post([p] { if (window) wrong(p, go); }); return; } Json c = app::config(); string server = app::fixedServer(); if (!server.empty() && !c["movedFrom"] && c["centralUrl"].s() != server) { c.set("centralUrl", server); app::saveConfig(c); }
    Reply r = packed(say); string url = app::server(); if (r.ok && !gameFiles().intact() && !url.empty()) { gameFiles().onProgress = say; r = gameFiles().download(url); if (!r.ok) { log("The game did not come with the installer: " + r.error); r = Reply::good(); } } // the launcher gets it when it opens
    loop::post([r] { if (!window) return; window->progress(-1); if (r.ok) finished(); else wrong(r.error, go); });
  });
}
static void ask() {
  string now = files::readText(files::joinPath(job->folder, "config", "install.ini")); bool alone = has(replaced(lower(now), " ", ""), "mode=standalone"); auto pick = [&](const char* name, const char* about, bool on, bool value) { N i = el("input"); i->attr("type", "radio")->attr("name", "kind"); i->setChecked(on); i->on(Ev::Change, [value](Event&) { job->standalone = value; }); return add(el("label", "pick"), i, add(el("div"), el("div", "", T(name)), el("p", "", T(about)))); }; job->standalone = alone;
  ui::InputWant w; w.value = job->folder; w.cls = "text-input"; N where = ui::input(w); where->label(T("Folder")); N desk = el("input"); desk->attr("type", "checkbox"); desk->setChecked(true); desk->on(Ev::Change, [d = desk.get()](Event&) { job->desk = d->checked; });
  N start = ui::button(T("Install"), "main", [where] {
    string f = trim(where->value()); while (f.size() > 3 && f.back() == '\\') f.pop_back(); if (f.size() < 4 || f[1] != ':') { sys::ask(window.get(), sys::Sign::Error, T("Pick a folder first."), "", {"OK"}); return; } if (lower(f) != lower(job->place.folder) && !files::exists(files::joinPath(f, EXE)) && !files::list(f).empty()) f = files::joinPath(f, "Radon Player"); job->folder = f; // never among somebody else's files
    if (!canWrite(f)) { sys::ask(window.get(), sys::Sign::Error, T("Windows does not let you write to that folder."), T("Pick another one, or start the installer as administrator."), {"OK"}); return; } string exe = files::joinPath(f, EXE); if (!running(exe).empty() && sys::ask(window.get(), sys::Sign::Question, T("Radon Player is open."), T("It closes now, and a game in it, too."), {T("Close it"), T("Cancel")}, 0, 1) != 0) return; loop::post(go);
  });
  window->doc.body->replace({head("Radon Player"), pick("Launcher", "Games, friends, chat and your avatar in a window of its own.", !alone, false), pick("Standalone", "Radon Player and Radon Studio in the Start menu. You play from the website.", alone, true), add(el("div", "where"), where, ui::button(T("Change…"), "", [where] { string f = sys::pickFolder(window.get(), T("Where to install")); if (!f.empty()) where->setValue(f); })), add(el("label", "pick"), desk, el("div", "", T("Shortcut on the desktop"))), add(el("div", "foot"), ui::button(T("Cancel"), "", [] { window->close(); }), start)}); window->doc.setFocus(start.get(), false);
}
static int withWindow() {
  job = std::make_shared<Job>(); job->place = before(); string d = folderWord(); job->folder = !d.empty() ? d : !job->place.folder.empty() ? job->place.folder : files::joinPath(known(FOLDERID_LocalAppData), "Programs", "Radon Player"); job->update = false;
  Window::Want w; w.title = "Radon Player"; w.w = 520; w.h = 348; w.resizable = false; w.shown = false; w.dark = false; w.back = 0xFFFFFFFF; window = Window::open(w); if (!window) return 1; dress(*window); window->onClose = [] { return !working || sys::ask(window.get(), sys::Sign::Question, T("Stop installing?"), "", {T("Stop"), T("Go on")}, 1, 1) == 0; }; window->onGone = [] { gameFiles().cancel(); loop::post([] { window = nullptr; sys::quit(result); }); }; ask(); window->show(); return sys::run();
}

// --- taking it away --------------------------------------------------------------------------------------------------

static int takeAway(const string& folder, bool keep) { // keep: an older installer puts its own files there next
  string exe = files::joinPath(folder, EXE); if (!waitGone(exe, 8000)) endThem(exe); bool left = false; auto drop = [&](const string& f) { bool ok = true; if (files::isFolder(f)) ok = files::removeTree(f); else if (files::exists(f)) ok = files::removeFile(f); left |= !ok; };
  for (auto n : OLD) drop(files::joinPath(folder, n)); for (auto& e : files::list(folder)) if (!e.folder && starts(e.name, EXE)) drop(files::joinPath(folder, e.name)); if (keep) return left ? 2 : 0; Place p = before();
  for (bool all : {false, true}) { if (all && !p.all()) continue; for (auto n : {"Radon Player.lnk", "Radon Studio.lnk"}) files::removeFile(files::joinPath(startMenu(all), n)); files::removeFile(files::joinPath(desktop(all), "Radon Player.lnk")); } tasks(false);
  vector<string> logs = profile::logFolders(); app::useRoot(folder); for (auto n : OWN) drop(files::joinPath(folder, n)); RemoveDirectoryW(wide(folder).c_str()); if (!updates::folder().empty()) files::removeTree(updates::folder());
  for (auto& base : logs) for (auto& dir : {base, files::joinPath(base, "archive")}) for (auto& e : files::list(dir)) { string l = lower(e.name); if (!e.folder && starts(l, "log_") && (matches(l, "log_[0-9a-f]+_\\d+\\.txt") || ::has(l, " 0, 299, 0, ") || ::has(l, " 0, 300, 0, "))) files::removeFile(files::joinPath(dir, e.name)); } // the real Roblox writes there, too
  if (!app::test) { string command = regRead(HKEY_CURRENT_USER, "Software\\Classes\\rbx2017\\shell\\open\\command", nullptr); if (::has(lower(command), lower(exe))) RegDeleteTreeW(HKEY_CURRENT_USER, L"Software\\Classes\\rbx2017"); } RegDeleteKeyExW(p.root, wide(uninstallKey()).c_str(), p.view, 0); RegDeleteKeyExW(p.root, wide(installKey()).c_str(), p.view, 0); files::removeTree(app::data()); return left ? 2 : 0;
}
static int uninstall(const vector<string>& words) { // from a copy: no program can delete its own file
  auto has = [&](const char* w) { return std::find(words.begin(), words.end(), w) != words.end(); }; bool quiet = has("/S"), keep = has("--updated"); string folder = files::folderOf(sys::programFile());
  if (!quiet && sys::ask(nullptr, sys::Sign::Question, T("Remove Radon?"), T("The game, Studio, its settings and your games from files are deleted from this PC. Your account stays."), {T("Remove"), T("Cancel")}, 1, 1) != 0) return 1;
  if (!canWrite(folder)) return elevated(string("--uninstall /S") + (keep ? " --updated" : "")); string copy = files::joinPath(sys::tempFolder(), "radon-remove-" + randomHex(4) + ".exe"); if (!files::copy(sys::programFile(), copy)) return 1; sys::Start s; s.file = copy; s.folder = sys::tempFolder(); s.args = {"--remove", folder, keep ? "keep" : "all", quiet ? "quiet" : "say"}; string problem; auto p = sys::start(s, problem); if (!p) return 1; p->forget(); if (!quiet) return 0; WaitForSingleObject(p->handle, 60); return 0;
}

Mark mark(const string& file) {
  Mark m; files::File f; if (!f.openRead(file)) return m; i64 size = f.size(); u8 end[12]; if (size < 4096 || !f.seek(size - 12) || f.read(end, 12) != 12 || memcmp(end + 4, "RADONPKG", 8)) return m; u32 n = end[0] | end[1] << 8 | end[2] << 16 | (u32)end[3] << 24; if (!n || n > 8 << 20 || (i64)n + 12 > size) return m; string t(n, 0); f.seek(size - 12 - n); if (f.read(&t[0], n) != n) return m; m.about = Json::parse(t); m.pack = m.about["pack"].l(); i64 program = size - 12 - n - m.pack; if (!m.about.isObject() || m.pack < 0 || program < 4096) return Mark(); m.program = program; return m;
}
bool runUpdate(const string& file, bool again) { sys::Start s; s.file = file; s.folder = files::folderOf(file); s.args = {"--updated", "/S"}; if (again) s.args.push_back("--force-run"); s.hidden = false; string problem; auto p = sys::start(s, problem); if (!p) { log("The installer did not start: " + problem); return false; } p->forget(); return true; }
bool main(const vector<string>& words, int& code) {
  auto has = [&](const char* w) { return std::find(words.begin(), words.end(), w) != words.end(); }; bool ours = (bool)mark(sys::programFile()); if (!ours && !has("--uninstall") && !(words.size() == 4 && words[0] == "--remove")) return false; string problem; if (!app::find(problem, ours)) { code = 1; return true; } lang::use(app::languageOf(sys::languages())); pictures::init();
  if (words.size() == 4 && words[0] == "--remove") { code = takeAway(words[1], words[2] == "keep"); if (words[3] == "say") sys::ask(nullptr, sys::Sign::Info, code ? T("Radon is removed. A file that is in use stayed.") : T("Radon is removed."), "", {"OK"}); return true; }
  code = has("--uninstall") ? uninstall(words) : has("/S") ? silent(words) : withWindow();
  if (ours) { RemoveDirectoryW(wide(files::joinPath(app::data(), "logs")).c_str()); RemoveDirectoryW(wide(app::data()).c_str()); } return true; // nothing was installed: they are empty
}
}
