#include "game/keeper.h"
#include "game/win_guard.h"
#include "game/win_place.h"
#include "base/pack.h"
#include "net/net.h"
#include "plat/sys.h"
#include <sddl.h>
#include <condition_variable>
#include <set>
#include <thread>

namespace {
constexpr int HOTKEY_F11 = 1, HOTKEY_F8 = 2;
constexpr double LOOK_MS = 4000, BEAT_MS = 20000, WORKING_MS = 45000, OWN_MS = 12000;

// The time the PC was awake: sleeping is no reason to be late.
double awakeMs() { static auto ask = (BOOL(WINAPI*)(PULONGLONG))GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "QueryUnbiasedInterruptTime"); ULONGLONG t = 0; return ask && ask(&t) ? t / 10000. : ticksMs(); }

// --- lines out -----------------------------------------------------------------------------
std::mutex sayLock;
void say(const Json& j) { string s = j.dump() + "\n"; std::lock_guard<std::mutex> g(sayLock); DWORD n; WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), s.data(), (DWORD)s.size(), &n, nullptr); }
void note(const string& s) { say(Json::object({{"log", s}})); }

// --- the game --------------------------------------------------------------------------------
HANDLE game = nullptr; DWORD gameId = 0; HANDLE job = nullptr; string gameExe; std::atomic<HWND> gameWindow{nullptr}; std::atomic<bool> closing{false}, leaving{false};
HANDLE launcher = nullptr; DWORD launcherId = 0;
HWND outer = nullptr, frame = nullptr, helper = nullptr; std::atomic<bool> inside{false}; LONG savedStyle = 0, savedEx = 0; DWORD mainThread = 0; std::atomic<bool> wantF8{false};
enum { WM_MAKE = WM_APP + 1, WM_DROP, WM_KEYS, WM_LEAVE };

// The program's main window: visible, not owned by another window, the biggest.
HWND findWindow() {
  struct Best { HWND h = nullptr; i64 area = 0; } b; if (gameWindow && IsWindow(gameWindow)) return gameWindow;
  EnumWindows([](HWND h, LPARAM l) -> BOOL { auto& b = *(Best*)l; DWORD owner; GetWindowThreadProcessId(h, &owner); if (owner != gameId || !IsWindowVisible(h) || GetWindow(h, GW_OWNER)) return TRUE; RECT r; GetWindowRect(h, &r); i64 area = (i64)(r.right - r.left) * (r.bottom - r.top); if (area > b.area && r.right - r.left >= 200) { b.h = h; b.area = area; } return TRUE; }, (LPARAM)&b); return b.h;
}
// Asks the game to close, as its X does: the window inside the launcher
// (EnumWindows leaves child windows out), and its own windows with a title bar,
// shown or not. How many were asked.
int askToClose() {
  struct Asked { HWND child; int n = 0; } a{inside ? gameWindow.load() : nullptr}; if (a.child && PostMessageW(a.child, WM_CLOSE, 0, 0)) a.n++;
  EnumWindows([](HWND h, LPARAM l) -> BOOL { auto& a = *(Asked*)l; DWORD of; GetWindowThreadProcessId(h, &of); if (of != gameId || h == a.child || GetWindow(h, GW_OWNER)) return TRUE; if (!IsWindowVisible(h) && (GetWindowLongW(h, GWL_STYLE) & WS_CAPTION) != WS_CAPTION) return TRUE; if (PostMessageW(h, WM_CLOSE, 0, 0)) a.n++; return TRUE; }, (LPARAM)&a); return a.n;
}
// The game writes the player's settings (mouse, volume, graphics) only while it
// closes normally, so its window is asked first.
void closeGame(double graceMs) {
  bool no = false; if (!game || !closing.compare_exchange_strong(no, true)) return; HANDLE h = nullptr; DuplicateHandle(GetCurrentProcess(), game, GetCurrentProcess(), &h, 0, FALSE, DUPLICATE_SAME_ACCESS);
  std::thread([h, graceMs] { if (!askToClose() || WaitForSingleObject(h, (DWORD)graceMs) != WAIT_OBJECT_0) TerminateProcess(h, 1); CloseHandle(h); }).detach();
}

// --- its window in the launcher's ------------------------------------------------------------
// The game goes into a window of ours, and that one into the launcher's: a
// window hands the mouse moving over it, or a click, to the window around it
// first and waits for the answer. Straight inside the launcher's, the game
// stood still for as long as the launcher was busy.
int front = -1;
bool inFront() { HWND fg = GetForegroundWindow(); if (!fg && keeperOpen) return inside; /* a test on a desktop nobody sees */ return fg && inside && (fg == gameWindow || fg == outer); }
void keys() {
  bool on = front == 1; static bool f11 = false, f8 = false; bool want8 = on && wantF8;
  if (on != f11) { if (on) f11 = RegisterHotKey(helper, HOTKEY_F11, MOD_NOREPEAT, VK_F11) != FALSE; else { UnregisterHotKey(helper, HOTKEY_F11); f11 = false; } }
  if (want8 != f8) { if (want8) f8 = RegisterHotKey(helper, HOTKEY_F8, MOD_NOREPEAT, VK_F8) != FALSE; else { UnregisterHotKey(helper, HOTKEY_F8); f8 = false; } }
}
void lookFront() { int now = inFront() ? 1 : 0; if (now == front) return; front = now; say(Json::object({{"front", now == 1}})); keys(); }
void CALLBACK frontChanged(HWINEVENTHOOK, DWORD, HWND, LONG, LONG, DWORD, DWORD) { if (inside) lookFront(); }

LRESULT CALLBACK frameProc(HWND h, UINT m, WPARAM w, LPARAM l) {
  if (m == WM_SETCURSOR || m == WM_MOUSEACTIVATE) return 0; // as the game likes
  if (m == WM_ERASEBKGND) return 1; return DefWindowProcW(h, m, w, l);
}
bool tellEnd(const char* detail, double timeoutMs);
LRESULT CALLBACK helperProc(HWND h, UINT m, WPARAM w, LPARAM l) {
  switch (m) {
    case WM_MAKE: outer = (HWND)w; frame = CreateWindowExW(WS_EX_NOPARENTNOTIFY, L"RadonGame", L"", WS_CHILD | WS_CLIPSIBLINGS | WS_CLIPCHILDREN, 0, 0, 1, 1, outer, nullptr, GetModuleHandleW(nullptr), nullptr); return (LRESULT)frame;
    case WM_DROP: if (frame) DestroyWindow(frame); frame = nullptr; return 0;
    case WM_KEYS: keys(); return 0;
    case WM_TIMER: if (inside) lookFront(); return 0;
    case WM_HOTKEY: if (inFront()) say(Json::object({{"key", w == HOTKEY_F8 ? "F8" : "F11"}})); return 0;
    case WM_POWERBROADCAST: if (w == PBT_APMSUSPEND) tellEnd("the PC goes to sleep", 1500); return TRUE; // not silence: the server would take it for one
    case WM_QUERYENDSESSION: return TRUE;
    case WM_ENDSESSION: if (w) tellEnd("the PC shuts down", 1500); return 0;
    case WM_LEAVE: PostQuitMessage(0); return 0;
  }
  return DefWindowProcW(h, m, w, l);
}
void place(int x, int y, int w, int h) { w = std::max(1, w); h = std::max(1, h); if (frame) { SetWindowPos(frame, nullptr, x, y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_NOZORDER); x = y = 0; } SetWindowPos(gameWindow, nullptr, x, y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_NOZORDER); }

// The game reads the keyboard and mouse as raw input, which Windows sends only
// to the program that owns the active window. A child window cannot normally be
// that, so when the launcher's window is activated the launcher gets the input
// and the game none. This makes the game's window the active one again: for a
// moment it is not marked as a child, which SetActiveWindow needs. Only while
// the launcher's window is in front (it is never taken from another program),
// and not during a move, a menu or a button press on the frame.
enum class Active { Yes, Background, Busy, Failed };
Active activate() {
  HWND child = gameWindow, fg = GetForegroundWindow(); if (fg != outer && fg != child) return Active::Background; DWORD pid; DWORD thread = GetWindowThreadProcessId(child, &pid); GUITHREADINFO g{sizeof g};
  if (fg == outer && GetGUIThreadInfo(GetWindowThreadProcessId(outer, &pid), &g) && ((g.flags & (GUI_INMOVESIZE | GUI_INMENUMODE | GUI_POPUPMENUMODE)) || g.hwndCapture)) return Active::Busy;
  DWORD mine = GetCurrentThreadId(); AttachThreadInput(mine, thread, TRUE); if (fg != child) { LONG style = GetWindowLongW(child, GWL_STYLE); SetWindowLongW(child, GWL_STYLE, style & ~WS_CHILD); SetActiveWindow(child); SetWindowLongW(child, GWL_STYLE, style); } SetFocus(child); AttachThreadInput(mine, thread, FALSE);
  return GetForegroundWindow() == child ? Active::Yes : Active::Failed;
}
void focus() { double until = ticksMs() + 20000; while (inside && ticksMs() < until && activate() == Active::Busy) Sleep(150); }

bool embed(HWND parent, int x, int y, int w, int h, string& problem) {
  HWND child = gameWindow; if (!IsWindow(parent)) { problem = "no window"; return false; } SendMessageW(helper, WM_DROP, 0, 0); SendMessageW(helper, WM_MAKE, (WPARAM)parent, 0); if (!frame) { problem = "no frame"; return false; }
  savedStyle = GetWindowLongW(child, GWL_STYLE); savedEx = GetWindowLongW(child, GWL_EXSTYLE);
  SetWindowLongW(child, GWL_STYLE, (savedStyle & ~(WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX)) | WS_CHILD | WS_CLIPSIBLINGS); SetWindowLongW(child, GWL_EXSTYLE, (savedEx & ~(WS_EX_APPWINDOW | WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE | WS_EX_DLGMODALFRAME)) | WS_EX_NOPARENTNOTIFY);
  SetLastError(0); if (!SetParent(child, frame) && GetLastError()) { problem = "SetParent failed (" + str((long long)GetLastError()) + ")"; SetWindowLongW(child, GWL_STYLE, savedStyle); SetWindowLongW(child, GWL_EXSTYLE, savedEx); SendMessageW(helper, WM_DROP, 0, 0); return false; }
  SetWindowPos(child, nullptr, 0, 0, std::max(1, w), std::max(1, h), SWP_FRAMECHANGED | SWP_SHOWWINDOW | SWP_NOZORDER); inside = true; place(x, y, w, h); return true;
}
// Asks the game's window for a sign of life each second.
void pulse() { while (inside && IsWindow(gameWindow) && !leaving) { DWORD_PTR answer; double t = ticksMs(); SendMessageTimeoutW(gameWindow, WM_NULL, 0, 0, SMTO_NORMAL, 30000, &answer); double took = ticksMs() - t; if (took > 700 && inside && !closing) say(Json::object({{"still", took}})); for (int i = 0; i < 10 && inside; i++) Sleep(100); } }

// --- the server ------------------------------------------------------------------------------
struct Guarding { string server, client, pass, shaders; bool required = false, on = false; } guarding;
std::mutex postLock; std::condition_variable postBell; vector<Json> posts; std::atomic<bool> over{false}; std::atomic<double> lastLook{0}; std::atomic<bool> ended{false}; HANDLE beatThread = nullptr, lookThread = nullptr; std::atomic<bool> beatDone{false}, lookDone{false};

http::Answer post(const Json& body, double timeoutMs) { http::Ask a; a.method = "POST"; a.url = guarding.server + "/api/launcher/guard"; a.timeoutMs = timeoutMs; a.headers = {{"Content-Type", "application/json"}, {"X-Radon-Client", guarding.client}}; Json b = body; b.set("pass", guarding.pass); a.body = asBytes(b.dump()); return http::run(a); }
// The game ends, and the player reads why. body: what the server hears.
void finish(const string& text, const Json& body) {
  bool no = false; if (!ended.compare_exchange_strong(no, true)) return; say(Json::object({{"ends", text}})); if (!body.isNull()) { std::lock_guard<std::mutex> g(postLock); posts.push_back(body); postBell.notify_all(); } closeGame(1000);
}
void answered(const http::Answer& r) {
  static long long revision = -1; Json j = r.json(); if (r.status == 423) { string why = j["error"].s("Your account is locked."); say(Json::object({{"locked", why}})); finish(why, Json()); return; } if (r.ok() && j["settings"].isNumber() && j["settings"].l() != revision) { say(Json::object({{"settings", j["settings"]}})); revision = j["settings"].l(); }
}
bool tellEnd(const char* detail, double timeoutMs) { if (!guarding.on || guarding.pass.empty() || ended) return false; return post(Json::object({{"state", "end"}, {"detail", detail}}), timeoutMs).ok(); }

// Only what the protection itself found goes to the server, and only when it
// asks for it. Memory is copied before the game is closed.
struct Sample { string kind, name, file; Bytes raw; }; constexpr u32 SAMPLE_MOST = 16u << 20;
std::mutex sampleLock; vector<Sample> samples;
void keepSample(const guard::Finding& f) {
  Sample s; if (!f.file.empty()) { s.kind = "dll"; s.name = files::nameOf(f.file); s.file = f.file; } else if (f.size && f.at && f.size <= SAMPLE_MOST) { s.kind = "code"; s.name = "memory.bin"; s.raw.resize(f.size); for (size_t got = 0; got < s.raw.size(); got += 4096) { SIZE_T n = 0; ReadProcessMemory(game, (void*)(uintptr_t)(f.at + got), &s.raw[got], std::min<size_t>(4096, s.raw.size() - got), &n); } } else return;
  std::lock_guard<std::mutex> g(sampleLock); samples.push_back(std::move(s));
}
void sendSample(Sample& s) {
  if (!s.file.empty() && !files::read(s.file, s.raw, SAMPLE_MOST)) return; if (s.raw.empty()) return;
  string where = guarding.server + "/api/launcher/guard/sample?pass=" + urlPart(guarding.pass) + "&sha256=" + sha256(s.raw); http::Ask a; a.url = where; a.timeoutMs = 8000; a.headers = {{"X-Radon-Client", guarding.client}}; http::Answer r = http::run(a); if (!r.ok() || !r.json()["wanted"].b()) return;
  a.method = "POST"; a.url = where + "&kind=" + s.kind + "&name=" + urlPart(s.name); a.headers.push_back({"Content-Type", "application/octet-stream"}); a.body = pack::deflate(s.raw.data(), s.raw.size(), pack::Kind::Gzip); a.timeoutMs = 60000; r = http::run(a); if (r.ok()) { note("Protection: " + s.name + " was sent to the server."); say(Json::object({{"sent", s.name}})); }
}

// Every 20 seconds while the looking goes on, and at once what was found.
void beats() {
  double next = ticksMs() + BEAT_MS; bool reported = false;
  for (;;) {
    vector<Json> mine; { std::unique_lock<std::mutex> g(postLock); postBell.wait_for(g, std::chrono::milliseconds((int)std::max(1.0, std::min(1000.0, next - ticksMs()))), [] { return !posts.empty() || over; }); mine.swap(posts); }
    for (auto& b : mine) { answered(post(b, 10000)); if (b["state"].s() == "found") reported = true; } vector<Sample> found; if (reported) { std::lock_guard<std::mutex> g(sampleLock); found.swap(samples); } for (auto& f : found) sendSample(f); // the server takes one only after it heard of it
    if (over) { std::lock_guard<std::mutex> g(postLock); if (posts.empty()) break; else continue; } if (lookThread && !lookDone && WaitForSingleObject(lookThread, 0) == WAIT_OBJECT_0 && !lookDone) { finish("The game closed because its protection was stopped.", Json::object({{"state", "tampered"}, {"finding", Json::object({{"kind", "tampered"}, {"detail", "the looking thread was ended"}})}})); continue; }
    if (ticksMs() < next) continue; next = ticksMs() + BEAT_MS; if (ended) continue; if (awakeMs() - lastLook < WORKING_MS) answered(post(Json::object({{"state", "on"}}), 10000)); else note("Protection: no look at the game for " + str((long long)llround((awakeMs() - lastLook) / 1000)) + " s.");
  }
  if (!ended && guarding.on) post(Json::object({{"state", "end"}}), 5000);
  beatDone = true;
}
// Queues a word for the server; the beats send it.
void tell(const Json& body) { std::lock_guard<std::mutex> g(postLock); posts.push_back(body); postBell.notify_all(); }

// --- looking ----------------------------------------------------------------------------------
// The protection's own program and the launcher, against their file. More than
// one byte and the same twice in a row: no antivirus program or overlay writes
// into another program's own code, and a memory fault changes a bit.
struct Ours { const char* name; HANDLE process; guard::Code code; string before; bool given = false; };
void looks() {
  guard::Look look(game, gameExe, guarding.shaders); look.log = note; look.knows = keeperKnows; std::set<string> told; string problem; Ours ours[2] = {{"the protection", GetCurrentProcess()}, {"the launcher", launcher}}; string self = sys::programFile(); double ownAt = 0; int relocked = 0;
  for (auto& o : ours) { u32 base = o.process ? place::baseOf(o.process) : 0; if (!base || !o.code.learn(self, base)) o.process = nullptr; }
  while (!over && !ended) {
    double began = awakeMs(); vector<guard::Finding> found; auto r = look.look(found, problem); if (r == guard::Look::Gone || over) break;
    if (r == guard::Look::Failed) { note("Protection stopped: " + problem); finish("The game closed because its protection was stopped.", Json::object({{"state", "lost"}, {"detail", problem}})); break; }
    lastLook = awakeMs();
    for (auto& f : found) {
      if (ended) break; if (!told.insert(f.detail).second) continue; note("Protection: " + f.detail + (f.file.empty() ? "" : " (" + f.file + ")") + (f.act ? "" : " [only noted]")); Json finding = Json::object({{"kind", f.kind}, {"detail", f.detail}, {"act", f.act}});
      if (!f.act) { tell(Json::object({{"state", "on"}, {"finding", finding}})); continue; } if (f.kind != "debugger") keepSample(f); finish(guard::reason(f), Json::object({{"state", "found"}, {"finding", finding}}));
    }
    if (ended) break;
    if (awakeMs() - ownAt > OWN_MS) {
      ownAt = awakeMs(); for (auto& o : ours) { if (!o.process) continue; string where; int n = o.code.changed(o.process, where); string now = n > 1 ? str(n) + " " + where : ""; if (!now.empty() && now == o.before && !o.given) { o.given = true; note(string("Protection: the code of ") + o.name + " was changed (" + now + ")."); finish("The game closed because its protection was changed.", Json::object({{"state", "tampered"}, {"finding", Json::object({{"kind", "tampered"}, {"detail", string("the code of ") + o.name + " was changed (" + str(n) + " bytes at " + where + ")"}})}})); } o.before = now; }
      if (beatThread && !beatDone && WaitForSingleObject(beatThread, 0) == WAIT_OBJECT_0 && !beatDone && !over) { http::Answer r = post(Json::object({{"state", "tampered"}, {"finding", Json::object({{"kind", "tampered"}, {"detail", "the reporting thread was ended"}})}}), 10000); finish("The game closed because its protection was stopped.", Json()); }
      // Another program with an administrator's rights opened the game up again: shut once more, twice at most.
      if (guard::lockState(game) == 0) { string p; relocked++; guard::lockProcess(game, p); if (relocked == 1) { note("Protection: another program had unlocked the game."); tell(Json::object({{"state", "on"}, {"finding", Json::object({{"kind", "unlocked"}, {"detail", "another program had unlocked the game"}, {"act", false}})}})); } }
    }
    double took = awakeMs() - began, wait = std::max(LOOK_MS, took * 20); // a slow PC looks less often: a twentieth of its time at most
    for (double until = ticksMs() + wait; ticksMs() < until && !over && !ended;) Sleep((DWORD)std::min(200.0, std::max(1.0, until - ticksMs())));
  }
  lookDone = true;
}

// --- starting ---------------------------------------------------------------------------------
std::wstring quotedWord(const string& a) { std::wstring w = wide(a); if (!w.empty() && w.find_first_of(L" \t\"") == std::wstring::npos) return w; std::wstring o = L"\""; size_t slashes = 0; for (wchar_t c : w) { if (c == L'\\') { slashes++; continue; } o.append(c == L'"' ? slashes * 2 + 1 : slashes, L'\\'); slashes = 0; o += c; } o.append(slashes * 2, L'\\'); return o + L"\""; }
void started() { // on a thread of its own: waits for the window, then for the end
  for (bool seen = false; !seen;) { if (WaitForSingleObject(game, 150) == WAIT_OBJECT_0) break; if (HWND h = findWindow()) { gameWindow = h; seen = true; say(Json::object({{"shown", 1}})); } }
}
void watchEnd() {
  WaitForSingleObject(game, INFINITE); DWORD code = 0; GetExitCodeProcess(game, &code); inside = false; over = true; postBell.notify_all(); say(Json::object({{"exit", (double)code}})); SendMessageW(helper, WM_DROP, 0, 0);
  if (beatThread) WaitForSingleObject(beatThread, 75000); PostMessageW(helper, WM_LEAVE, 0, 0);
}
void start(const Json& j) {
  string exe = j["exe"].s(); gameExe = exe; for (int i = 0; i < 5 && !place::forget(exe); i++) Sleep(60); // another address than the last time; an antivirus program may still be reading the file
  std::wstring line = quotedWord(exe); for (auto& a : j["args"].items()) line += L" " + quotedWord(a.s()); for (auto& e : j["env"].entries()) SetEnvironmentVariableW(wide(e.first).c_str(), e.second.isNull() ? nullptr : wide(e.second.s()).c_str()); // this process only lives for the game
  SECURITY_ATTRIBUTES sa{sizeof sa, nullptr, FALSE}; const Json& g = j["guard"]; if (g.isObject()) { guarding.on = !g["pass"].s().empty(); guarding.server = g["server"].s(); guarding.client = g["client"].s(); guarding.pass = g["pass"].s(); guarding.shaders = g["shaders"].s(); guarding.required = g["required"].b(); ConvertStringSecurityDescriptorToSecurityDescriptorW(wide(guard::lockList()).c_str(), SDDL_REVISION_1, &sa.lpSecurityDescriptor, nullptr); }
  SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX); // the game takes this on: one that crashes is gone at once, and Windows does not hold its window for a report first
  STARTUPINFOW si{sizeof si}; PROCESS_INFORMATION pi{}; auto file = wide(exe), folder = wide(j["folder"].s()); BOOL ok = CreateProcessW(file.c_str(), &line[0], sa.lpSecurityDescriptor ? &sa : nullptr, nullptr, FALSE, CREATE_SUSPENDED, nullptr, folder.empty() ? nullptr : folder.c_str(), &si, &pi); DWORD error = ok ? 0 : GetLastError(); if (sa.lpSecurityDescriptor) LocalFree(sa.lpSecurityDescriptor);
  if (!ok) { say(Json::object({{"failed", (double)error}, {"text", systemError(error)}})); PostMessageW(helper, WM_LEAVE, 0, 0); return; }
  game = pi.hProcess; gameId = pi.dwProcessId; AllowSetForegroundWindow(gameId); job = CreateJobObjectW(nullptr, nullptr); JOBOBJECT_EXTENDED_LIMIT_INFORMATION limit{}; limit.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK; SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limit, sizeof limit); AssignProcessToJobObject(job, game); // without us, no game
  string base = fmt("%08X", place::baseOf(game)); lastLook = awakeMs(); ResumeThread(pi.hThread); CloseHandle(pi.hThread); say(Json::object({{"started", (double)gameId}, {"base", base}}));
  if (guarding.on) { SECURITY_ATTRIBUTES ta{sizeof ta, nullptr, FALSE}; ConvertStringSecurityDescriptorToSecurityDescriptorW(wide(guard::threadList()).c_str(), SDDL_REVISION_1, &ta.lpSecurityDescriptor, nullptr); auto* with = ta.lpSecurityDescriptor ? &ta : nullptr; beatThread = CreateThread(with, 0, [](void*) -> DWORD { beats(); return 0; }, nullptr, 0, nullptr); SetThreadPriority(beatThread, THREAD_PRIORITY_ABOVE_NORMAL); lookThread = CreateThread(with, 0, [](void*) -> DWORD { looks(); return 0; }, nullptr, 0, nullptr); if (ta.lpSecurityDescriptor) LocalFree(ta.lpSecurityDescriptor); }
  std::thread([] { started(); }).detach(); std::thread([] { watchEnd(); }).detach();
}

// --- lines in ---------------------------------------------------------------------------------
void command(const Json& j) {
  string what = j["do"].s(); if (what == "start") { if (!game) start(j); return; } if (!game) return;
  if (what == "embed") {
    HWND parent = (HWND)(uintptr_t)j["parent"].l(); int x = j["x"].i(), y = j["y"].i(), w = j["w"].i(), h = j["h"].i(); if (!gameWindow || !IsWindow(gameWindow)) { say(Json::object({{"inside", false}, {"text", "the game has no window"}})); return; } string problem; bool ok = embed(parent, x, y, w, h, problem); say(Json::object({{"inside", ok}, {"text", problem}})); if (!ok) return; PostMessageW(helper, WM_TIMER, 0, 0); std::thread([] { pulse(); }).detach(); focus(); PostMessageW(helper, WM_TIMER, 0, 0);
  } else if (what == "place") { if (inside) place(j["x"].i(), j["y"].i(), j["w"].i(), j["h"].i()); }
  else if (what == "focus") { if (inside) focus(); }
  else if (what == "keys") { wantF8 = j["f8"].b(); PostMessageW(helper, WM_KEYS, 0, 0); }
  else if (what == "trim") SetProcessWorkingSetSize(GetCurrentProcess(), (SIZE_T)-1, (SIZE_T)-1);
  else if (what == "close") closeGame(j["grace"].n(6000));
}
void listen() {
  HANDLE in = GetStdHandle(STD_INPUT_HANDLE); string have; char b[4096]; DWORD n;
  while (ReadFile(in, b, sizeof b, &n, nullptr) && n) { have.append(b, n); size_t at; while ((at = have.find('\n')) != string::npos) { string line = have.substr(0, at); have.erase(0, at + 1); bool ok; Json j = Json::parse(line, &ok); if (ok) command(j); } }
  leaving = true; if (game) closeGame(6000); else PostMessageW(helper, WM_LEAVE, 0, 0); // the launcher is gone: so is the game
}
}

bool keeperOpen = false;
string keeperKnows;
int keeperMain(const vector<string>& words) {
  launcherId = words.size() > 1 ? (DWORD)toInt(words[1]) : 0; launcher = launcherId ? OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ | SYNCHRONIZE, FALSE, launcherId) : nullptr; mainThread = GetCurrentThreadId(); string p; if (!keeperOpen) guard::lockProcess(GetCurrentProcess(), p);
  using Aware = BOOL(WINAPI*)(HANDLE); if (auto f = (Aware)GetProcAddress(GetModuleHandleW(L"user32.dll"), "SetProcessDpiAwarenessContext")) f((HANDLE)-4); else SetProcessDPIAware();
  WNDCLASSW c{}; c.hInstance = GetModuleHandleW(nullptr); c.lpfnWndProc = frameProc; c.lpszClassName = L"RadonGame"; RegisterClassW(&c); c.lpfnWndProc = helperProc; c.lpszClassName = L"RadonKeeper"; RegisterClassW(&c);
  helper = CreateWindowExW(0, L"RadonKeeper", L"", WS_POPUP, 0, 0, 0, 0, nullptr, nullptr, c.hInstance, nullptr); if (!helper) return 1; SetProcessShutdownParameters(0x3FF, 0); // heard before the others end
  HWINEVENTHOOK hook = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, nullptr, frontChanged, 0, 0, WINEVENT_OUTOFCONTEXT); say(Json::object({{"ready", 1}})); std::thread([] { listen(); }).detach();
  MSG m; while (GetMessageW(&m, nullptr, 0, 0) > 0) { TranslateMessage(&m); DispatchMessageW(&m); } if (hook) UnhookWinEvent(hook); ExitProcess(0);
}
int checkEffectMain(const string& dll, const string& file) {
  auto say = [](const string& s) { DWORD n; WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), s.data(), (DWORD)s.size(), &n, nullptr); }; HMODULE m = LoadLibraryW(longPath(dll).c_str()); auto check = m ? (int(__stdcall*)(const wchar_t*, char*, int))GetProcAddress(m, "CheckEffect") : nullptr; if (!check) { say("none"); ExitProcess(0); } char text[1024] = ""; int bad = check(wide(file).c_str(), text, sizeof text); say(bad ? "bad " + string(text) : "ok"); ExitProcess(0);
}
