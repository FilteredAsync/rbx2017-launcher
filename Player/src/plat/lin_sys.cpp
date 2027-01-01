// Questions, files to pick, notifications and other programs, on Linux.
// Questions are windows of our own; files are picked with what the desktop has
// for it: its portal (over D-Bus), zenity or kdialog.
#include "plat/lin.h"
#include "base/assets.h"
#include "app/app.h"
#include <condition_variable>
#include <dirent.h>
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/input.h>
#include <linux/joystick.h>
#include <malloc.h>
#include <poll.h>
#include <pwd.h>
#include <signal.h>
#include <stddef.h>
#include <sys/ioctl.h>
#include <sys/prctl.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <sys/utsname.h>
#include <sys/wait.h>
#include <thread>
#include <time.h>
#include <unistd.h>
extern char** environ;

namespace sys {
// --- a question --------------------------------------------------------------------------------
int ask(Window* owner, Sign sign, const string& message, const string& detail, const vector<string>& buttons, int preset, int cancel) {
  if (!display()) { fprintf(stderr, "%s\n%s\n", message.c_str(), detail.c_str()); return cancel; }
  auto picked = std::make_shared<int>(-2); Window::Want w; w.title = "Radon Player"; w.w = 440; w.h = 150; w.resizable = w.shown = false; w.dark = false; w.back = 0xFFFFFFFF; auto win = Window::open(w, owner && owner->visible() && !owner->minimized() ? owner : nullptr); if (!win) return cancel; Document& d = win->doc; static std::shared_ptr<Sheet> sheet = [] { auto s = std::make_shared<Sheet>(); s->parse(assetText("small.css")); return s; }(); d.styler.setSheets({sheet});
  auto make = [](const char* tag, const string& cls, const string& text) { return el(tag, cls, text); }; d.body->cls("question"); N box = make("div", "say", ""), row = make("div", "row", ""); box->append(make("h1", "", message)); if (!detail.empty()) box->append(make("p", "", detail)); vector<N> made;
  for (size_t i = 0; i < buttons.size(); i++) { N b = make("button", (int)i == preset ? "main" : "", buttons[i]); int n = (int)i; b->click([picked, n] { *picked = n; }); row->append(b); made.push_back(b); } d.body->replace({box, row}); d.keyBefore = [picked, cancel](const string& k, Mods) { if (k != "Escape") return false; *picked = cancel; return true; }; win->onClose = [picked, cancel] { *picked = cancel; return false; }; (void)sign;
  d.update(); float h = box->box().h + row->box().h; win->setSize(440, std::min(560.f, std::max(110.f, h))); if (preset >= 0 && preset < (int)made.size()) d.setFocus(made[preset].get(), true); win->show(); pump([picked] { return *picked != -2 || quitting(); }); int r = *picked == -2 ? cancel : *picked; win->onGone = nullptr; win->close(); return r;
}

// --- D-Bus, as far as we need it ---------------------------------------------------------------
namespace {
struct Iter { alignas(8) char b[160]; }; struct BusError { const char* name; const char* message; unsigned bits; void* pad; void* more[2]; };
struct Bus {
  void* d = nullptr; bool ok = false;
  int (*threads)(); void (*errorInit)(BusError*); void (*errorFree)(BusError*); void* (*open)(int, BusError*); void (*stay)(void*, unsigned); const char* (*name)(void*); void (*match)(void*, const char*, BusError*); void* (*call)(const char*, const char*, const char*, const char*); void* (*ask)(void*, void*, int, BusError*); void (*unref)(void*); unsigned (*turn)(void*, int); void* (*pop)(void*); unsigned (*isSignal)(void*, const char*, const char*); const char* (*pathOf)(void*); void (*flush)(void*); void (*close)(void*); void (*drop)(void*); unsigned (*send)(void*, void*, unsigned*);
  void (*toAppend)(void*, Iter*); unsigned (*basic)(Iter*, int, const void*); unsigned (*begin)(Iter*, int, const char*, Iter*); unsigned (*end)(Iter*, Iter*); unsigned (*toRead)(void*, Iter*); int (*kind)(Iter*); void (*get)(Iter*, void*); unsigned (*next)(Iter*); void (*into)(Iter*, Iter*);
};
const Bus& bus() {
  static Bus b = [] { Bus x; x.d = dlopen("libdbus-1.so.3", RTLD_NOW | RTLD_LOCAL); if (!x.d) return x; bool all = true; auto f = [&](const char* n, auto& to) { to = (typename std::remove_reference<decltype(to)>::type)dlsym(x.d, n); if (!to) all = false; };
    f("dbus_threads_init_default", x.threads); f("dbus_error_init", x.errorInit); f("dbus_error_free", x.errorFree); f("dbus_bus_get_private", x.open); f("dbus_connection_set_exit_on_disconnect", x.stay); f("dbus_bus_get_unique_name", x.name); f("dbus_bus_add_match", x.match); f("dbus_message_new_method_call", x.call); f("dbus_connection_send_with_reply_and_block", x.ask); f("dbus_message_unref", x.unref); f("dbus_connection_read_write", x.turn); f("dbus_connection_pop_message", x.pop); f("dbus_message_is_signal", x.isSignal); f("dbus_message_get_path", x.pathOf); f("dbus_connection_flush", x.flush); f("dbus_connection_close", x.close); f("dbus_connection_unref", x.drop); f("dbus_connection_send", x.send);
    f("dbus_message_iter_init_append", x.toAppend); f("dbus_message_iter_append_basic", x.basic); f("dbus_message_iter_open_container", x.begin); f("dbus_message_iter_close_container", x.end); f("dbus_message_iter_init", x.toRead); f("dbus_message_iter_get_arg_type", x.kind); f("dbus_message_iter_get_basic", x.get); f("dbus_message_iter_next", x.next); f("dbus_message_iter_recurse", x.into); x.ok = all && x.threads(); return x; }(); return b;
}
struct Line { // one connection, for one errand
  void* c = nullptr; explicit Line(bool system = false) { auto& b = bus(); if (!b.ok) return; if (!system && environment("DBUS_SESSION_BUS_ADDRESS").empty() && !files::exists("/run/user/" + str((int)getuid()) + "/bus")) return; BusError e; b.errorInit(&e); c = b.open(system ? 1 : 0, &e); b.errorFree(&e); if (c) b.stay(c, 0); }
  ~Line() { if (c) { bus().close(c); bus().drop(c); } } explicit operator bool() const { return c != nullptr; }
  void* ask(void* m, int ms) { auto& b = bus(); BusError e; b.errorInit(&e); void* r = b.ask(c, m, ms, &e); b.errorFree(&e); b.unref(m); return r; }
  void match(const string& rule) { bus().match(c, rule.c_str(), nullptr); bus().flush(c); }
};
void text(Iter* i, const string& s) { const char* p = s.c_str(); bus().basic(i, 's', &p); }
struct Options { // a{sv}
  Iter all, one, value; Iter* up; explicit Options(Iter* u) : up(u) { bus().begin(up, 'a', "{sv}", &all); } void done() { bus().end(up, &all); }
  void open(const string& k, const char* type) { bus().begin(&all, 'e', nullptr, &one); text(&one, k); bus().begin(&one, 'v', type, &value); } void close() { bus().end(&one, &value); bus().end(&all, &one); }
  void put(const string& k, const string& v) { open(k, "s"); text(&value, v); close(); } void put(const string& k, bool v) { open(k, "b"); u32 n = v; bus().basic(&value, 'b', &n); close(); }
};
string fromUrl(const string& u) { string s = starts(u, "file://") ? u.substr(7) : u; size_t at = s.find('/'); return at == string::npos ? "" : urlDecode(s.substr(at)); }

enum class Pick { Open, Many, Folder, Save };
// -> 1: picked, 0: closed, -1: no portal here
int portal(unsigned long parent, Pick how, const string& title, const string& name, const string& folder, const vector<FileKind>& kinds, vector<string>& out) {
  Line l; if (!l) return -1; auto& b = bus(); string token = "radon" + randomHex(6), me = replaced(string(b.name(l.c)).substr(1), ".", "_"), path = "/org/freedesktop/portal/desktop/request/" + me + "/" + token; l.match("type='signal',interface='org.freedesktop.portal.Request',member='Response'");
  void* m = b.call("org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop", "org.freedesktop.portal.FileChooser", how == Pick::Save ? "SaveFile" : "OpenFile"); Iter i; b.toAppend(m, &i); text(&i, parent ? fmt("x11:%lx", parent) : string()); text(&i, title); Options o(&i); o.put("handle_token", token); o.put("modal", true); if (how == Pick::Many) o.put("multiple", true); if (how == Pick::Folder) o.put("directory", true); if (how == Pick::Save) o.put("current_name", name);
  if (!folder.empty()) { o.open("current_folder", "ay"); Iter a; b.begin(&o.value, 'a', "y", &a); for (size_t k = 0; k <= folder.size(); k++) { u8 c = k < folder.size() ? (u8)folder[k] : 0; b.basic(&a, 'y', &c); } b.end(&o.value, &a); o.close(); }
  if (!kinds.empty()) { o.open("filters", "a(sa(us))"); Iter all; b.begin(&o.value, 'a', "(sa(us))", &all); for (auto& k : kinds) { Iter one, list; b.begin(&all, 'r', nullptr, &one); text(&one, k.name); b.begin(&one, 'a', "(us)", &list); for (auto& e : k.endings) for (auto& g : vector<string>{"*." + e, "*." + upper(e)}) { Iter p; b.begin(&list, 'r', nullptr, &p); u32 zero = 0; b.basic(&p, 'u', &zero); text(&p, e == "*" ? string("*") : g); b.end(&list, &p); if (e == "*") break; } b.end(&one, &list); b.end(&all, &one); } b.end(&o.value, &all); o.close(); }
  o.done(); void* r = l.ask(m, 10000); if (!r) return -1; Iter got; if (b.toRead(r, &got) && b.kind(&got) == 'o') { const char* p; b.get(&got, &p); path = p; } b.unref(r);
  for (;;) {
    void* s; while ((s = b.pop(l.c))) {
      const char* p = b.pathOf(s); if (!b.isSignal(s, "org.freedesktop.portal.Request", "Response") || !p || path != p) { b.unref(s); continue; } u32 code = 2; Iter a; if (b.toRead(s, &a) && b.kind(&a) == 'u') { b.get(&a, &code); b.next(&a); Iter dict; if (!code && b.kind(&a) == 'a') for (b.into(&a, &dict); b.kind(&dict) == 'e'; b.next(&dict)) { Iter e, v, l2; b.into(&dict, &e); const char* key = ""; b.get(&e, &key); b.next(&e); if (strcmp(key, "uris")) continue; b.into(&e, &v); if (b.kind(&v) != 'a') continue; for (b.into(&v, &l2); b.kind(&l2) == 's'; b.next(&l2)) { const char* u; b.get(&l2, &u); string f = fromUrl(u); if (!f.empty()) out.push_back(f); } } } b.unref(s); return code == 0 && !out.empty() ? 1 : 0;
    } if (!b.turn(l.c, 500)) return 0;
  }
}
string inPath(const string& name) { if (has(name, "/")) return access(name.c_str(), X_OK) ? "" : name; string p = environment("PATH"); if (p.empty()) p = "/usr/local/bin:/usr/bin:/bin"; for (auto& d : split(p, ":")) { string f = files::joinPath(d, name); if (!d.empty() && !access(f.c_str(), X_OK) && !files::isFolder(f)) return f; } return ""; }
int pickWithProgram(unsigned long parent, Pick how, const string& title, const string& start, const vector<FileKind>& kinds, vector<string>& out) {
  Start s; if (!inPath("zenity").empty()) { s.file = "zenity"; s.args = {"--file-selection", "--title=" + title}; if (how == Pick::Many) { s.args.push_back("--multiple"); s.args.push_back("--separator=\n"); } if (how == Pick::Folder) s.args.push_back("--directory"); if (how == Pick::Save) { s.args.push_back("--save"); s.args.push_back("--confirm-overwrite"); } if (!start.empty()) s.args.push_back("--filename=" + start); for (auto& k : kinds) { string f = k.name + " |"; for (auto& e : k.endings) f += e == "*" ? " *" : " *." + e + " *." + upper(e); s.args.push_back("--file-filter=" + f); } }
  else if (!inPath("kdialog").empty()) { s.file = "kdialog"; s.args = {"--title", title}; if (parent) { s.args.push_back("--attach"); s.args.push_back(str((long long)parent)); } if (how == Pick::Many) { s.args.push_back("--multiple"); s.args.push_back("--separate-output"); } s.args.push_back(how == Pick::Folder ? "--getexistingdirectory" : how == Pick::Save ? "--getsavefilename" : "--getopenfilename"); s.args.push_back(start.empty() ? home() : start); if (!kinds.empty() && how != Pick::Folder) { string f; for (auto& k : kinds) { if (!f.empty()) f += "\n"; for (auto& e : k.endings) f += e == "*" ? "* " : "*." + e + " "; f += "|" + k.name; } s.args.push_back(f); } } else return -1;
  string text; int code = runAndRead(s, text, 3600000); if (code) return 0; for (auto& l : split(text, "\n")) if (starts(l, "/")) out.push_back(l); return out.empty() ? 0 : 1;
}
vector<string> pick(Window* owner, Pick how, const string& title, const string& name, const string& folder, const vector<FileKind>& kinds) {
  if (!environment("RADON_TEST_DATA").empty() && !environment("RADON_TEST_PICK").empty()) return split(environment("RADON_TEST_PICK"), "|"); auto out = std::make_shared<vector<string>>(); auto state = std::make_shared<std::atomic<int>>(-2); unsigned long parent = owner ? (unsigned long)(uintptr_t)owner->handle() : 0;
  std::thread([=] { int r = portal(parent, how, title, name, folder, kinds, *out); if (r < 0) r = pickWithProgram(parent, how, title, how == Pick::Save ? files::joinPath(folder, name) : folder, kinds, *out); *state = r; loop::post([] {}); }).detach(); pump([state] { return *state != -2 || quitting(); });
  if (*state == -1) ask(owner, Sign::Error, "No window to pick files with.", "Install zenity or kdialog, then try again.", {"OK"}); return *state == 1 ? *out : vector<string>();
}
string markup(const string& s) { return replaced(replaced(replaced(s, "&", "&amp;"), "<", "&lt;"), ">", "&gt;"); }
}

vector<string> pickFiles(Window* owner, const string& title, const vector<FileKind>& kinds, bool many) { return pick(owner, many ? Pick::Many : Pick::Open, title, "", "", kinds); }
string pickFolder(Window* owner, const string& title) { auto v = pick(owner, Pick::Folder, title, "", "", {}); return v.empty() ? "" : v[0]; }
string pickSave(Window* owner, const string& title, const string& name, const vector<FileKind>& kinds) {
  string folder = files::folderOf(name); if (folder.empty() || folder == ".") folder = documents(); auto v = pick(owner, Pick::Save, title, files::nameOf(name), folder, kinds); if (v.empty()) return ""; string f = v[0]; if (files::extensionOf(f).empty() && !kinds.empty() && !kinds[0].endings.empty() && kinds[0].endings[0] != "*") f += "." + kinds[0].endings[0]; return f;
}

void notify(const string& title, const string& body, Fn clicked) {
  auto done = std::make_shared<Fn>(std::move(clicked)); static std::atomic<int> going{0}; if (going >= 5) return; going++;
  std::thread([=] {
    Defer less{[] { going--; }}; Line l; auto& b = bus(); if (!l) { if (!inPath("notify-send").empty()) { Start s; s.file = "notify-send"; s.args = {"-a", "Radon Player", cutText(title, 60), cutText(body, 250)}; string none; runAndRead(s, none, 5000); } return; }
    l.match("type='signal',interface='org.freedesktop.Notifications'"); void* m = b.call("org.freedesktop.Notifications", "/org/freedesktop/Notifications", "org.freedesktop.Notifications", "Notify"); Iter i, a; b.toAppend(m, &i); u32 zero = 0; int wait = -1; text(&i, "Radon Player"); b.basic(&i, 'u', &zero); text(&i, files::joinPath(app::root(), "launcher-icon.png")); text(&i, cutText(title, 60)); text(&i, markup(cutText(body, 250))); b.begin(&i, 'a', "s", &a); text(&a, "default"); text(&a, "Open"); b.end(&i, &a); Options o(&i); o.put("desktop-entry", string("rbx2017-launcher")); o.done(); b.basic(&i, 'i', &wait); void* r = l.ask(m, 5000); if (!r) return; u32 id = 0; Iter g; if (b.toRead(r, &g) && b.kind(&g) == 'u') b.get(&g, &id); b.unref(r);
    for (double until = ticksMs() + 60000; ticksMs() < until && !quitting();) { if (!b.turn(l.c, 500)) return; while (void* s = b.pop(l.c)) { u32 n = 0; Iter x; bool hit = b.isSignal(s, "org.freedesktop.Notifications", "ActionInvoked"), shut = b.isSignal(s, "org.freedesktop.Notifications", "NotificationClosed"); if ((hit || shut) && b.toRead(s, &x) && b.kind(&x) == 'u') b.get(&x, &n); b.unref(s); if (n != id) continue; if (hit) loop::post([done] { if (*done) (*done)(); }); if (hit || shut) return; } }
  }).detach();
}

static void opened(const string& what) { Start s; s.file = "xdg-open"; s.args = {what}; string problem; auto p = start(s, problem); if (!p) { logs::say("launcher", "Could not open " + what + ": " + problem); return; } p->forget(); }
void openUrl(const string& url) { if (!starts(url, "https://") && !starts(url, "http://")) return; if (!environment("RADON_TEST_DATA").empty()) { logs::say("launcher", "Would open " + url); return; } opened(url); }
void openFolder(const string& path) { if (!environment("RADON_TEST_DATA").empty()) { logs::say("launcher", "Would open " + path); return; } opened(path); }
void showFile(const string& path) {
  if (!environment("RADON_TEST_DATA").empty()) { logs::say("launcher", "Would show " + path); return; }
  std::thread([path] { Line l; auto& b = bus(); if (l) { void* m = b.call("org.freedesktop.FileManager1", "/org/freedesktop/FileManager1", "org.freedesktop.FileManager1", "ShowItems"); Iter i, a; b.toAppend(m, &i); b.begin(&i, 'a', "s", &a); string u = "file://"; for (auto& p : split(path, "/")) if (!p.empty()) u += "/" + urlPart(p); text(&a, u); b.end(&i, &a); text(&i, ""); if (void* r = l.ask(m, 5000)) { b.unref(r); return; } } string folder = files::folderOf(path); loop::post([folder] { opened(folder); }); }).detach();
}

// --- about this PC -------------------------------------------------------------------------------
string environment(const char* name) { const char* v = getenv(name); return v ? v : ""; }
void setEnvironment(const char* name, const string& value) { if (value.empty()) unsetenv(name); else setenv(name, value.c_str(), 1); }
vector<string> languages() { vector<string> out; auto add = [&](string s) { s = s.substr(0, s.find_first_of(".@")); if (s.empty()) return; if (s == "C" || s == "POSIX") s = "en"; out.push_back(replaced(s, "_", "-")); }; string set; for (auto n : {"LC_ALL", "LC_MESSAGES", "LANG"}) { set = environment(n); if (!set.empty()) break; } if (set != "C" && set != "POSIX") for (auto& l : split(environment("LANGUAGE"), ":")) add(l); add(set); return out; }
int processors() { return (int)sysconf(_SC_NPROCESSORS_ONLN); }
string systemName() { utsname u{}; uname(&u); return string("Linux ") + u.release; }
bool calm() { return calmDesktop(); }
string programFile() { string b(4096, 0); ssize_t n = readlink("/proc/self/exe", &b[0], b.size()); b.resize(n > 0 ? (size_t)n : 0); if (ends(b, " (deleted)")) b.resize(b.size() - 10); return b; }
string home() { string h = environment("HOME"); if (!h.empty()) return h; passwd* p = getpwuid(getuid()); return p && p->pw_dir ? p->pw_dir : "/"; }
string dataHome() { string e = environment("XDG_CONFIG_HOME"); return starts(e, "/") ? e : files::joinPath(home(), ".config"); }
string userName() { passwd* p = getpwuid(getuid()); return p && p->pw_name ? p->pw_name : environment("USER"); }
string hostName() { char b[256] = ""; gethostname(b, 255); return b; }
double upMs() { timespec t; clock_gettime(CLOCK_BOOTTIME, &t); return t.tv_sec * 1000.0 + t.tv_nsec / 1e6; }
string documents() { for (auto& l : split(files::readText(files::joinPath(dataHome(), "user-dirs.dirs"), 65536), "\n")) if (starts(trim(l), "XDG_DOCUMENTS_DIR=")) { string v = trim(l).substr(18); if (v.size() > 1 && v[0] == '"') v = v.substr(1, v.size() - 2); v = replaced(v, "$HOME", home()); if (files::isFolder(v)) return v; } string d = files::joinPath(home(), "Documents"); return files::isFolder(d) ? d : home(); }
string tempFolder() { string t = environment("TMPDIR"); while (t.size() > 1 && t.back() == '/') t.pop_back(); return starts(t, "/") && files::isFolder(t) ? t : "/tmp"; }

// --- one of us at a time ---------------------------------------------------------------------------
static int address(const string& name, sockaddr_un& a) { a = {}; a.sun_family = AF_UNIX; string n = "radon-" + str((int)getuid()) + "-" + name; if (n.size() > sizeof a.sun_path - 2) n = n.substr(0, sizeof a.sun_path - 2); memcpy(a.sun_path + 1, n.data(), n.size()); return (int)(offsetof(sockaddr_un, sun_path) + 1 + n.size()); } // in no folder: it goes with the program
bool first(const string& name, std::function<void(vector<string>)> onOther, const vector<string>& words) {
  sockaddr_un a; int len = address(name, a), s = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0); if (s < 0) return true;
  for (int i = 0; i < 20; i++) {
    if (bind(s, (sockaddr*)&a, (socklen_t)len) == 0 && listen(s, 8) == 0) {
      std::thread([s, onOther] { for (;;) { int c = accept4(s, nullptr, nullptr, SOCK_CLOEXEC); if (c < 0) { if (errno == EINTR || errno == ECONNABORTED) continue; return; } timeval t{3, 0}; setsockopt(c, SOL_SOCKET, SO_RCVTIMEO, &t, sizeof t); ucred who{}; socklen_t n = sizeof who; getsockopt(c, SOL_SOCKET, SO_PEERCRED, &who, &n); string got; char b[4096]; ssize_t k; while (got.size() < 65536 && (k = recv(c, b, sizeof b, 0)) > 0) got.append(b, (size_t)k); close(c); if (who.uid != getuid()) continue; bool ok; Json j = Json::parse(got, &ok); if (!ok) continue; vector<string> w; for (auto& x : j.items()) w.push_back(x.s()); loop::post([w, onOther] { if (onOther) onOther(w); }); } }).detach(); return true;
    }
    int c = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0); if (connect(c, (sockaddr*)&a, (socklen_t)len) == 0) { string t = Json::of(words).dump(); (void)!::send(c, t.data(), t.size(), MSG_NOSIGNAL); close(c); close(s); return false; } close(c); usleep(100000);
  } close(s); return true;
}

// --- other programs ------------------------------------------------------------------------------------
static pid_t launch(const Start& s, int in, int out, string& problem) {
  string file = inPath(s.file); if (file.empty()) { problem = s.file + " is not installed"; errno = ENOENT; return -1; } vector<string> hold{s.file}, env; for (auto& a : s.args) hold.push_back(a); for (char** e = environ; *e; e++) { string one = *e; size_t eq = one.find('='); bool ours = false; for (auto& k : s.env) if (one.substr(0, eq) == k.first) ours = true; if (!ours) env.push_back(one); } for (auto& k : s.env) if (!k.second.empty()) env.push_back(k.first + "=" + k.second);
  vector<char*> av, ev; for (auto& x : hold) av.push_back(&x[0]); av.push_back(nullptr); for (auto& x : env) ev.push_back(&x[0]); ev.push_back(nullptr); int report[2]; if (pipe2(report, O_CLOEXEC)) { problem = strerror(errno); return -1; }
  pid_t pid = fork(); if (pid == 0) { // only calls that are safe here
    if (s.dies) prctl(PR_SET_PDEATHSIG, SIGKILL); else setsid(); signal(SIGPIPE, SIG_DFL); sigset_t none; sigemptyset(&none); sigprocmask(SIG_SETMASK, &none, nullptr); int null = open("/dev/null", O_RDWR); dup2(in >= 0 ? in : null, 0); if (out >= 0) { dup2(out, 1); dup2(out, 2); } else if (s.hidden) { dup2(null, 1); dup2(null, 2); }
    for (int i = 3; i < 1024; i++) if (i != report[1]) close(i); int e = 0; if (!s.folder.empty() && chdir(s.folder.c_str())) e = errno; else { execve(file.c_str(), av.data(), ev.data()); e = errno; } (void)!write(report[1], &e, sizeof e); _exit(127);
  }
  close(report[1]); int e = 0; if (pid < 0) { problem = strerror(errno); close(report[0]); return -1; } while (read(report[0], &e, sizeof e) < 0 && errno == EINTR) {} close(report[0]); if (e) { waitpid(pid, nullptr, 0); problem = strerror(e); errno = e; return -1; } return pid;
}
// A child that has to end with us is tied to the thread that started it, so
// one thread that never ends starts all of those.
static pid_t launchOn(const Start& s, int in, int out, string& problem) {
  if (!s.dies) return launch(s, in, out, problem); static std::mutex lock; static std::condition_variable* bell = new std::condition_variable(); static Fn* job = new Fn(); static bool up = false; std::unique_lock<std::mutex> g(lock); pid_t pid = -1; int error = 0; bool done = false; if (!up) { up = true; std::thread([] { std::unique_lock<std::mutex> g(lock); for (;;) { bell->wait(g, [] { return (bool)*job; }); Fn f = std::move(*job); *job = nullptr; f(); bell->notify_all(); } }).detach(); }
  bell->wait(g, [] { return !*job; }); *job = [&] { pid = launch(s, in, out, problem); error = errno; done = true; }; bell->notify_all(); bell->wait(g, [&] { return done; }); errno = error; return pid;
}
static int fdOf(void* p) { return (int)(intptr_t)p - 1; }
Process::~Process() { *alive = false; if (input) close(fdOf(input)); }
bool Process::running() { return id && exitCode == -1 && kill((pid_t)id, 0) == 0; }
void Process::end() { if (running()) kill((pid_t)id, SIGKILL); }
void Process::forget() { onExit = nullptr; onOutput = nullptr; }
void Process::write(const string& s) { if (input) { size_t at = 0; while (at < s.size()) { ssize_t n = ::write(fdOf(input), s.data() + at, s.size() - at); if (n <= 0) break; at += (size_t)n; } } }
std::shared_ptr<Process> start(const Start& s, string& problem) {
  signal(SIGPIPE, SIG_IGN); int in[2] = {-1, -1}, out[2] = {-1, -1}; if (s.output && (pipe2(in, O_CLOEXEC) || pipe2(out, O_CLOEXEC))) { problem = strerror(errno); return nullptr; } pid_t pid = launchOn(s, in[0], out[1], problem); int e = errno; if (in[0] >= 0) close(in[0]); if (out[1] >= 0) close(out[1]); if (pid < 0) { if (in[1] >= 0) close(in[1]); if (out[0] >= 0) close(out[0]); errno = e; return nullptr; }
  auto p = std::make_shared<Process>(); p->id = (u32)pid; if (in[1] >= 0) p->input = (void*)(intptr_t)(in[1] + 1); std::weak_ptr<Process> weak = p; int from = out[0];
  std::thread([pid, from, weak] {
    if (from >= 0) { char b[4096]; ssize_t n; while ((n = read(from, b, sizeof b)) > 0 || (n < 0 && errno == EINTR)) { if (n < 0) continue; string some(b, (size_t)n); loop::post([weak, some] { if (auto q = weak.lock()) if (q->onOutput) q->onOutput(some); }); } close(from); }
    int st = 0; while (waitpid(pid, &st, 0) < 0 && errno == EINTR) {} int code = WIFEXITED(st) ? WEXITSTATUS(st) : 128 + WTERMSIG(st); loop::post([weak, code] { if (auto q = weak.lock()) { q->exitCode = code; auto f = q->onExit; if (f) f(code); } });
  }).detach(); return p;
}
int runAndRead(const Start& s, string& text, double timeoutMs) {
  int out[2]; if (pipe2(out, O_CLOEXEC)) return -1; string problem; pid_t pid = launchOn(s, -1, out[1], problem); close(out[1]); if (pid < 0) { close(out[0]); return -1; } double until = ticksMs() + timeoutMs; char b[4096]; int st = 0; bool gone = false;
  for (;;) { double left = until - ticksMs(); if (left <= 0) break; pollfd p{out[0], POLLIN, 0}; int n = poll(&p, 1, (int)std::min(left, 250.)); if (n > 0) { ssize_t k = read(out[0], b, sizeof b); if (k > 0) { text.append(b, (size_t)k); continue; } break; } if (waitpid(pid, &st, WNOHANG) == pid) { gone = true; while (poll(&p, 1, 0) > 0) { ssize_t k = read(out[0], b, sizeof b); if (k <= 0) break; text.append(b, (size_t)k); } break; } } // one of its own children may keep the pipe open
  close(out[0]); while (!gone) { if (waitpid(pid, &st, WNOHANG) == pid) break; if (ticksMs() > until) { kill(pid, SIGKILL); waitpid(pid, &st, 0); return -1; } usleep(5000); } return WIFEXITED(st) ? WEXITSTATUS(st) : -1;
}

u32 ownId() { return (u32)getpid(); }
bool waitFor(u32 id, double ms) { double until = ticksMs() + ms; while (kill((pid_t)id, 0) == 0) { if (ticksMs() > until) return false; usleep(30000); } return true; }
vector<string> programs(const string& name) { // Windows programs under Wine: their path stands in their words, as Z:\home\... or as it was given
  vector<string> out; string want = lower(name); for (auto& e : files::list("/proc")) { if (!allDigits(e.name)) continue; Bytes b; files::File f; if (!f.openRead("/proc/" + e.name + "/cmdline")) continue; b.resize(16384); b.resize(f.read(b.data(), b.size())); for (auto& a : split(asText(b), string(1, '\0'))) { string l = lower(replaced(a, "\\", "/")); if (l != want && !ends(l, "/" + want)) continue; string p = replaced(a, "\\", "/"); if (p.size() > 2 && p[1] == ':') p = lower(p.substr(0, 2)) == "z:" ? p.substr(2) : ""; else if (!starts(p, "/")) { string at(4096, 0); ssize_t n = readlink(("/proc/" + e.name + "/cwd").c_str(), &at[0], at.size()); p = n > 0 ? files::joinPath(at.substr(0, (size_t)n), p) : ""; } out.push_back(p); break; } } return out;
}

static std::mutex workLock; static std::condition_variable* workBell = new std::condition_variable(); static vector<Fn> workList; static int workers = 0, idle = 0;
void work(Fn f) {
  { std::lock_guard<std::mutex> g(workLock); workList.push_back(std::move(f)); if (idle < (int)workList.size() && workers < 8) { workers++; std::thread([] { std::unique_lock<std::mutex> g(workLock); for (;;) { idle++; bool got = workBell->wait_for(g, std::chrono::seconds(20), [] { return !workList.empty(); }); idle--; if (!got) { workers--; return; } Fn f = std::move(workList.front()); workList.erase(workList.begin()); g.unlock(); f(); f = nullptr; g.lock(); } }).detach(); } } workBell->notify_one();
}
static double numberIn(const char* file, const char* name) { string t = files::readText(file, 65536); size_t at = t.find(string(name) + ":"); return at == string::npos ? 0 : toNumber(trim(t.substr(at + strlen(name) + 1, 30).substr(0, t.substr(at + strlen(name) + 1, 30).find("kB")))) * 1024; }
double memoryUse() { return numberIn("/proc/self/status", "RssAnon"); }
double memoryOf() { return (double)sysconf(_SC_PHYS_PAGES) * sysconf(_SC_PAGESIZE); }
double memoryFree() { return numberIn("/proc/meminfo", "MemAvailable"); }
void trimMemory() { malloc_trim(0); }

// The kernel's joysticks; which button is which comes with them.
bool gamepad(Pad& p) {
  static struct Stick { int fd = -1; u16 buttons[KEY_MAX - BTN_MISC + 1] = {}; u8 axes[ABS_CNT] = {}; bool down[KEY_MAX - BTN_MISC + 1] = {}; float at[ABS_CNT] = {}; } s; static double looked = -99999;
  if (s.fd < 0) { if (ticksMs() - looked < 3000) return false; looked = ticksMs(); for (int i = 0; i < 4 && s.fd < 0; i++) { int f = open(("/dev/input/js" + str(i)).c_str(), O_RDONLY | O_NONBLOCK | O_CLOEXEC); if (f < 0) continue; s = Stick(); if (ioctl(f, JSIOCGBTNMAP, s.buttons) < 0 || ioctl(f, JSIOCGAXMAP, s.axes) < 0) { close(f); continue; } bool pad = false; for (auto b : s.buttons) if (b == BTN_SOUTH) pad = true; if (!pad) { close(f); continue; } s.fd = f; for (int k : {ABS_Z, ABS_RZ}) s.at[k] = -1; } if (s.fd < 0) return false; }
  js_event e; ssize_t n; while ((n = read(s.fd, &e, sizeof e)) == sizeof e) { int kind = e.type & ~JS_EVENT_INIT; if (kind == JS_EVENT_BUTTON && e.number < sizeof s.down) s.down[e.number] = e.value; else if (kind == JS_EVENT_AXIS && e.number < ABS_CNT && s.axes[e.number] < ABS_CNT) s.at[s.axes[e.number]] = e.value / 32767.f; } if (n < 0 && errno != EAGAIN && errno != EINTR) { close(s.fd); s.fd = -1; return false; }
  auto on = [&](int code) { for (size_t i = 0; i < sizeof s.down; i++) if (s.down[i] && s.buttons[i] == code) return true; return false; }; p.a = on(BTN_SOUTH); p.b = on(BTN_EAST); p.x = on(BTN_WEST); p.y = on(BTN_NORTH); p.lb = on(BTN_TL); p.rb = on(BTN_TR); p.lx = s.at[ABS_X]; p.ly = s.at[ABS_Y]; p.rx = s.at[ABS_RX]; p.lt = (s.at[ABS_Z] + 1) / 2; p.rt = (s.at[ABS_RZ] + 1) / 2;
  p.dx = s.at[ABS_HAT0X] > .5f || on(BTN_DPAD_RIGHT) ? 1 : s.at[ABS_HAT0X] < -.5f || on(BTN_DPAD_LEFT) ? -1 : 0; p.dy = s.at[ABS_HAT0Y] > .5f || on(BTN_DPAD_DOWN) ? 1 : s.at[ABS_HAT0Y] < -.5f || on(BTN_DPAD_UP) ? -1 : 0; return true;
}
}

// The icon inside a Windows program: its pictures that are PNG.
vector<Bytes> iconsOf(const string& program) {
  vector<Bytes> out; files::File f; Bytes h(4096), r; if (!f.openRead(program)) return out; h.resize(f.read(h.data(), h.size())); auto w16 = [](const Bytes& b, size_t i) -> u32 { return i + 2 <= b.size() ? b[i] | b[i + 1] << 8 : 0; }; auto w32 = [&](const Bytes& b, size_t i) -> u32 { return w16(b, i) | w16(b, i + 2) << 16; }; size_t pe = w32(h, 0x3c), opt = pe + 24, dirs = opt + (w16(h, opt) == 0x20b ? 112 : 96), sections = opt + w16(h, pe + 20); if (w16(h, 0) != 0x5a4d || w32(h, pe) != 0x4550) return out;
  u32 at = w32(h, dirs + 16), va = 0; for (u32 i = 0; i < w16(h, pe + 6); i++) { size_t s = sections + i * 40; u32 a = w32(h, s + 12), raw = w32(h, s + 16); if (at >= a && at < a + std::max(raw, w32(h, s + 8)) && raw < (64u << 20)) { va = a; r.resize(raw); if (!f.seek(w32(h, s + 20))) return out; r.resize(f.read(r.data(), raw)); } } if (r.empty() || at != va) return out;
  auto entries = [&](size_t d) { vector<std::pair<u32, u32>> v; u32 n = w16(r, d + 12) + w16(r, d + 14); for (u32 i = 0; i < n && i < 1000; i++) v.push_back({w32(r, d + 16 + i * 8), w32(r, d + 20 + i * 8) & 0x7fffffff}); return v; };
  for (auto& type : entries(0)) if (type.first == 3) for (auto& name : entries(type.second)) { auto l = entries(name.second); if (l.empty()) continue; u32 a = w32(r, l[0].second) - va, n = w32(r, l[0].second + 4); if (a < r.size() && n < r.size() && a + n <= r.size() && n > 8 && w32(r, a) == 0x474e5089) out.emplace_back(r.begin() + a, r.begin() + a + n); } return out;
}
