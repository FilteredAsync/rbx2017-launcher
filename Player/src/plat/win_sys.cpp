// Questions, files to pick, notifications and other programs, on Windows.
#include "plat/win.h"
#include <tlhelp32.h>
#include "plat/sys.h"
#include <shellapi.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <commctrl.h>
#include <psapi.h>
#include <condition_variable>
#include <thread>

namespace sys {
static HWND ownerOf(Window* w) { return w && !w->minimized() && w->visible() ? (HWND)w->handle() : nullptr; }

int ask(Window* owner, Sign sign, const string& message, const string& detail, const vector<string>& buttons, int preset, int cancel) {
  HWND h = ownerOf(owner); vector<std::wstring> names; for (auto& b : buttons) names.push_back(wide(b));
  vector<TASKDIALOG_BUTTON> bs; for (size_t i = 0; i < names.size(); i++) bs.push_back({100 + (int)i, names[i].c_str()});
  auto m = wide(message), d = wide(detail); TASKDIALOGCONFIG c{}; c.cbSize = sizeof c; c.hwndParent = h; c.hInstance = GetModuleHandleW(nullptr); c.dwFlags = TDF_ALLOW_DIALOG_CANCELLATION | TDF_POSITION_RELATIVE_TO_WINDOW | TDF_SIZE_TO_CONTENT;
  c.pszWindowTitle = L"Radon Player"; c.pszMainIcon = sign == Sign::Error ? TD_ERROR_ICON : sign == Sign::Warning ? TD_WARNING_ICON : sign == Sign::None ? nullptr : TD_INFORMATION_ICON;
  if (d.empty()) c.pszContent = m.c_str(); else { c.pszMainInstruction = m.c_str(); c.pszContent = d.c_str(); }
  c.cButtons = (UINT)bs.size(); c.pButtons = bs.data(); c.nDefaultButton = 100 + preset;
  static auto show = dllFunction<HRESULT(WINAPI*)(const TASKDIALOGCONFIG*, int*, int*, BOOL*)>("comctl32.dll", "TaskDialogIndirect"); int got = 0;
  if (show && SUCCEEDED(show(&c, &got, nullptr, nullptr))) return got >= 100 && got < 100 + (int)buttons.size() ? got - 100 : cancel;
  auto all = detail.empty() ? m : m + L"\n\n" + d; UINT kind = buttons.size() > 1 ? MB_OKCANCEL : MB_OK; int r = MessageBoxW(h, all.c_str(), L"Radon Player", kind | (sign == Sign::Error ? MB_ICONERROR : sign == Sign::Warning ? MB_ICONWARNING : MB_ICONINFORMATION) | MB_SETFOREGROUND);
  if (buttons.size() == 1) return 0; return r == IDOK ? (cancel == 0 ? 1 : 0) : cancel;
}

template <class T> struct Com { T* p = nullptr; ~Com() { if (p) p->Release(); } T** operator&() { return &p; } T* operator->() { return p; } explicit operator bool() const { return p; } };
static string pathOf(IShellItem* i) { PWSTR s = nullptr; string out; if (i && SUCCEEDED(i->GetDisplayName(SIGDN_FILESYSPATH, &s)) && s) { out = narrow(s); CoTaskMemFree(s); } return out; }
static void kindsOf(IFileDialog* d, const vector<FileKind>& kinds, vector<std::wstring>& hold) {
  vector<COMDLG_FILTERSPEC> specs; hold.reserve(kinds.size() * 2); for (auto& k : kinds) { string p; for (auto& e : k.endings) p += (p.empty() ? "*." : ";*.") + e; hold.push_back(wide(k.name)); hold.push_back(wide(p)); specs.push_back({hold[hold.size() - 2].c_str(), hold[hold.size() - 1].c_str()}); }
  if (!specs.empty()) d->SetFileTypes((UINT)specs.size(), specs.data()); if (!kinds.empty() && !kinds[0].endings.empty() && kinds[0].endings[0] != "*") { hold.push_back(wide(kinds[0].endings[0])); d->SetDefaultExtension(hold.back().c_str()); }
}
static string testPick() { return environment("RADON_TEST_DATA").empty() ? string() : environment("RADON_TEST_PICK"); } // what a test picks, without a window
vector<string> pickFiles(Window* owner, const string& title, const vector<FileKind>& kinds, bool many) { if (!testPick().empty()) return split(testPick(), "|");
  Com<IFileOpenDialog> d; vector<string> out; vector<std::wstring> hold; if (FAILED(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&d)))) return out;
  DWORD o = 0; d->GetOptions(&o); d->SetOptions(o | FOS_FORCEFILESYSTEM | FOS_FILEMUSTEXIST | (many ? FOS_ALLOWMULTISELECT : 0)); d->SetTitle(wide(title).c_str()); kindsOf(d.p, kinds, hold);
  if (FAILED(d->Show(ownerOf(owner)))) return out; Com<IShellItemArray> a; if (FAILED(d->GetResults(&a))) return out; DWORD n = 0; a->GetCount(&n); for (DWORD i = 0; i < n; i++) { Com<IShellItem> it; if (SUCCEEDED(a->GetItemAt(i, &it))) { string p = pathOf(it.p); if (!p.empty()) out.push_back(p); } }
  return out;
}
string pickFolder(Window* owner, const string& title) { if (!testPick().empty()) return testPick();
  Com<IFileOpenDialog> d; if (FAILED(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&d)))) return "";
  DWORD o = 0; d->GetOptions(&o); d->SetOptions(o | FOS_FORCEFILESYSTEM | FOS_PICKFOLDERS); d->SetTitle(wide(title).c_str()); if (FAILED(d->Show(ownerOf(owner)))) return ""; Com<IShellItem> i; d->GetResult(&i); return pathOf(i.p);
}
string pickSave(Window* owner, const string& title, const string& name, const vector<FileKind>& kinds) { if (!testPick().empty()) return testPick();
  Com<IFileSaveDialog> d; vector<std::wstring> hold; if (FAILED(CoCreateInstance(CLSID_FileSaveDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&d)))) return "";
  DWORD o = 0; d->GetOptions(&o); d->SetOptions(o | FOS_FORCEFILESYSTEM | FOS_OVERWRITEPROMPT); d->SetTitle(wide(title).c_str()); kindsOf(d.p, kinds, hold); d->SetFileName(wide(files::nameOf(name)).c_str());
  string folder = files::folderOf(name); if (folder.empty() || folder == ".") folder = documents(); Com<IShellItem> at; if (SUCCEEDED(SHCreateItemFromParsingName(wide(folder).c_str(), nullptr, IID_PPV_ARGS(&at)))) d->SetDefaultFolder(at.p);
  if (FAILED(d->Show(ownerOf(owner)))) return ""; Com<IShellItem> i; d->GetResult(&i); return pathOf(i.p);
}

static std::function<void(const string&)> watcher;
void openUrl(const string& url) {
  if (!starts(url, "https://") && !starts(url, "http://")) return;
  if (!environment("RADON_TEST_DATA").empty()) { logs::say("launcher", "Would open " + url); return; }
  ShellExecuteW(nullptr, L"open", wide(url).c_str(), nullptr, nullptr, SW_SHOWNORMAL);
}
void openFolder(const string& path) { ShellExecuteW(nullptr, L"open", wide(path).c_str(), nullptr, nullptr, SW_SHOWNORMAL); }
void showFile(const string& path) {
  PIDLIST_ABSOLUTE p = ILCreateFromPathW(wide(path).c_str()); if (p) { SHOpenFolderAndSelectItems(p, 0, nullptr, 0); ILFree(p); } else openFolder(files::folderOf(path));
}

vector<string> languages() {
  if (!environment("RADON_TEST_DATA").empty() && !environment("RADON_TEST_LANG").empty()) return {environment("RADON_TEST_LANG")};
  vector<string> out; static auto get = dllFunction<BOOL(WINAPI*)(DWORD, PULONG, PZZWSTR, PULONG)>("kernel32.dll", "GetUserPreferredUILanguages"); ULONG n = 0, size = 0;
  if (get && get(8 /* MUI_LANGUAGE_NAME */, &n, nullptr, &size) && size) { std::wstring w(size, 0); if (get(8, &n, &w[0], &size)) for (const wchar_t* p = w.c_str(); *p; p += wcslen(p) + 1) out.push_back(narrow(p)); }
  return out;
}
int processors() { SYSTEM_INFO i; GetSystemInfo(&i); return (int)i.dwNumberOfProcessors; }
string systemName() { auto& v = windowsVersion(); return fmt("Windows %d.%d.%d", v.major, v.minor, v.build); }
bool calm() { BOOL on = TRUE; SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, &on, 0); return !on; }
string programFile() { std::wstring w(32768, 0); DWORD n = GetModuleFileNameW(nullptr, &w[0], (DWORD)w.size()); w.resize(n); return narrow(w); }
static string known(const KNOWNFOLDERID& id) { PWSTR s = nullptr; string out; if (SUCCEEDED(SHGetKnownFolderPath(id, 0, nullptr, &s)) && s) out = narrow(s); CoTaskMemFree(s); return out; }
string dataHome() { string e = environment("APPDATA"); return e.empty() ? known(FOLDERID_RoamingAppData) : e; }
string userName() { wchar_t b[260]; DWORD n = 260; return GetUserNameW(b, &n) ? narrow(b) : environment("USERNAME"); }
string hostName() { wchar_t b[260]; DWORD n = 260; return GetComputerNameW(b, &n) ? narrow(b) : ""; }
double upMs() { return (double)GetTickCount64(); }
string home() { string e = environment("USERPROFILE"); return e.empty() ? known(FOLDERID_Profile) : e; }
string documents() { return known(FOLDERID_Documents); }
string tempFolder() { wchar_t w[MAX_PATH + 2]; DWORD n = GetTempPathW(MAX_PATH + 1, w); string s = narrow(w, n); while (!s.empty() && s.back() == '\\') s.pop_back(); return s; }
string environment(const char* name) { std::wstring k = wide(name), v(32767, 0); DWORD n = GetEnvironmentVariableW(k.c_str(), &v[0], (DWORD)v.size()); v.resize(n); return narrow(v); }
void setEnvironment(const char* name, const string& value) { SetEnvironmentVariableW(wide(name).c_str(), value.empty() ? nullptr : wide(value).c_str()); }

// --- one of us at a time ---
static std::function<void(vector<string>)> onOtherStart;
static LRESULT CALLBACK otherProc(HWND w, UINT m, WPARAM a, LPARAM b) {
  if (m == WM_COPYDATA) { auto* d = (COPYDATASTRUCT*)b; if (d && d->dwData == 0x5241444F && d->cbData < 65536) { bool ok; Json j = Json::parse(string_view((const char*)d->lpData, d->cbData), &ok); vector<string> words; for (auto& i : j.items()) words.push_back(i.s()); if (ok && onOtherStart) loop::post([words] { onOtherStart(words); }); } return TRUE; }
  return DefWindowProcW(w, m, a, b);
}
bool first(const string& name, std::function<void(vector<string>)> onOther, const vector<string>& words) {
  auto cls = wide("Radon-" + name); static HANDLE mutex = CreateMutexW(nullptr, FALSE, (L"Local\\" + cls).c_str()); bool there = GetLastError() == ERROR_ALREADY_EXISTS || !mutex;
  if (there) {
    HWND h = nullptr; for (int i = 0; i < 50 && !h; i++) { h = FindWindowExW(HWND_MESSAGE, nullptr, cls.c_str(), nullptr); if (!h) Sleep(100); }
    if (h) { DWORD pid = 0; GetWindowThreadProcessId(h, &pid); AllowSetForegroundWindow(pid); string s = Json::of(words).dump(); COPYDATASTRUCT d{0x5241444F, (DWORD)s.size(), (void*)s.data()}; DWORD_PTR r; SendMessageTimeoutW(h, WM_COPYDATA, 0, (LPARAM)&d, SMTO_ABORTIFHUNG, 5000, &r); return false; }
    return false;
  }
  onOtherStart = std::move(onOther); WNDCLASSEXW c{sizeof c}; c.lpfnWndProc = otherProc; c.hInstance = GetModuleHandleW(nullptr); c.lpszClassName = cls.c_str(); RegisterClassExW(&c);
  CreateWindowExW(0, cls.c_str(), L"", 0, 0, 0, 0, 0, HWND_MESSAGE, nullptr, c.hInstance, nullptr); return true;
}

// --- other programs ---
static std::wstring quoted(const string& a) { // as CommandLineToArgvW reads it
  std::wstring w = wide(a); if (!w.empty() && w.find_first_of(L" \t\n\v\"") == std::wstring::npos) return w;
  std::wstring o = L"\""; for (size_t i = 0;; i++) { size_t n = 0; while (i < w.size() && w[i] == L'\\') { i++; n++; } if (i == w.size()) { o.append(n * 2, L'\\'); break; } if (w[i] == L'"') o.append(n * 2 + 1, L'\\'); else o.append(n, L'\\'); o += w[i]; } return o + L"\"";
}
static HANDLE ourJob() { static HANDLE j = [] { HANDLE h = CreateJobObjectW(nullptr, nullptr); JOBOBJECT_EXTENDED_LIMIT_INFORMATION i{}; i.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK; SetInformationJobObject(h, JobObjectExtendedLimitInformation, &i, sizeof i); return h; }(); return j; }
static wchar_t* environmentWith(const Start& s, std::wstring& hold) {
  if (s.env.empty()) return nullptr; vector<std::wstring> all; LPWCH e = GetEnvironmentStringsW(); for (LPWCH p = e; *p; p += wcslen(p) + 1) { std::wstring one = p; size_t eq = one.find(L'=', 1); bool ours = false; for (auto& k : s.env) { auto n = wide(k.first); if (eq == n.size() && !_wcsnicmp(one.c_str(), n.c_str(), eq)) ours = true; } if (!ours) all.push_back(one); } FreeEnvironmentStringsW(e);
  for (auto& k : s.env) if (!k.second.empty()) all.push_back(wide(k.first) + L"=" + wide(k.second)); std::sort(all.begin(), all.end(), [](auto& a, auto& b) { return _wcsicmp(a.c_str(), b.c_str()) < 0; }); for (auto& a : all) { hold += a; hold += L'\0'; } hold += L'\0'; return &hold[0];
}
static bool launch(const Start& s, PROCESS_INFORMATION& pi, HANDLE in, HANDLE out, string& problem) {
  std::wstring line = quoted(s.file); for (auto& a : s.args) line += L" " + quoted(a); std::wstring env; wchar_t* e = environmentWith(s, env); auto file = wide(s.file), folder = wide(s.folder);
  STARTUPINFOEXW si{}; si.StartupInfo.cb = sizeof(STARTUPINFOW); bool inherit = in || out; vector<u8> list; if (s.hidden) { si.StartupInfo.dwFlags |= STARTF_USESHOWWINDOW; si.StartupInfo.wShowWindow = SW_HIDE; }
  DWORD flags = CREATE_UNICODE_ENVIRONMENT | (s.hidden ? CREATE_NO_WINDOW : 0) | (s.suspended || s.dies ? CREATE_SUSPENDED : 0); HANDLE pass[2]; int n = 0;
  if (inherit) { // only these two go to it
    si.StartupInfo.dwFlags |= STARTF_USESTDHANDLES; si.StartupInfo.hStdInput = in; si.StartupInfo.hStdOutput = si.StartupInfo.hStdError = out; if (in) pass[n++] = in; if (out) pass[n++] = out;
    SIZE_T size = 0; InitializeProcThreadAttributeList(nullptr, 1, 0, &size); list.resize(size); si.lpAttributeList = (LPPROC_THREAD_ATTRIBUTE_LIST)list.data(); if (InitializeProcThreadAttributeList(si.lpAttributeList, 1, 0, &size)) { UpdateProcThreadAttribute(si.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, pass, n * sizeof(HANDLE), nullptr, nullptr); si.StartupInfo.cb = sizeof si; flags |= EXTENDED_STARTUPINFO_PRESENT; }
  }
  bool ok = CreateProcessW(has(s.file, "\\") ? file.c_str() : nullptr, &line[0], nullptr, nullptr, inherit, flags, e, s.folder.empty() ? nullptr : folder.c_str(), &si.StartupInfo, &pi) != FALSE; if (!ok) problem = systemError(GetLastError());
  if (si.lpAttributeList && !list.empty()) DeleteProcThreadAttributeList(si.lpAttributeList);
  if (ok && s.dies) { AssignProcessToJobObject(ourJob(), pi.hProcess); if (!s.suspended) ResumeThread(pi.hThread); }
  return ok;
}
static bool pipe(HANDLE& ours, HANDLE& theirs, bool weRead) { SECURITY_ATTRIBUTES a{sizeof a, nullptr, TRUE}; HANDLE r, w; if (!CreatePipe(&r, &w, &a, 65536)) return false; ours = weRead ? r : w; theirs = weRead ? w : r; SetHandleInformation(ours, HANDLE_FLAG_INHERIT, 0); return true; }

Process::~Process() { *alive = false; if (handle) CloseHandle(handle); if (input) CloseHandle(input); }
bool Process::running() { return handle && WaitForSingleObject(handle, 0) == WAIT_TIMEOUT; }
void Process::end() { if (handle) TerminateProcess(handle, 1); }
void Process::forget() { onExit = nullptr; onOutput = nullptr; }
void Process::write(const string& s) { DWORD n; if (input) WriteFile(input, s.data(), (DWORD)s.size(), &n, nullptr); }
std::shared_ptr<Process> start(const Start& s, string& problem) {
  auto p = std::make_shared<Process>(); HANDLE in = nullptr, out = nullptr, read = nullptr, write = nullptr; if (s.output) { pipe(read, out, true); pipe(write, in, false); }
  PROCESS_INFORMATION pi{}; bool ok = launch(s, pi, in, out, problem); if (in) CloseHandle(in); if (out) CloseHandle(out); if (!ok) { if (read) CloseHandle(read); if (write) CloseHandle(write); return nullptr; }
  CloseHandle(pi.hThread); p->handle = pi.hProcess; p->id = pi.dwProcessId; p->input = write; HANDLE wait = nullptr; DuplicateHandle(GetCurrentProcess(), pi.hProcess, GetCurrentProcess(), &wait, 0, FALSE, DUPLICATE_SAME_ACCESS); std::weak_ptr<Process> weak = p;
  std::thread([wait, read, weak] {
    if (read) { char b[4096]; DWORD n; while (ReadFile(read, b, sizeof b, &n, nullptr) && n) { string some(b, n); loop::post([weak, some] { if (auto q = weak.lock()) if (q->onOutput) q->onOutput(some); }); } CloseHandle(read); }
    WaitForSingleObject(wait, INFINITE); DWORD code = 0; GetExitCodeProcess(wait, &code); CloseHandle(wait); loop::post([weak, code] { if (auto q = weak.lock()) { q->exitCode = (int)code; auto f = q->onExit; if (f) f((int)code); } });
  }).detach();
  return p;
}
int runAndRead(const Start& s, string& text, double timeoutMs) {
  HANDLE out = nullptr, read = nullptr; if (!pipe(read, out, true)) return -1; PROCESS_INFORMATION pi{}; string problem; bool ok = launch(s, pi, nullptr, out, problem); CloseHandle(out); if (!ok) { CloseHandle(read); return -1; } CloseHandle(pi.hThread);
  double until = ticksMs() + timeoutMs; char b[4096]; DWORD n; for (;;) { DWORD there = 0; if (!PeekNamedPipe(read, nullptr, 0, nullptr, &there, nullptr)) break; if (there) { if (!ReadFile(read, b, sizeof b, &n, nullptr) || !n) break; text.append(b, n); continue; } if (ticksMs() > until) { TerminateProcess(pi.hProcess, 1); break; } Sleep(5); }
  WaitForSingleObject(pi.hProcess, (DWORD)std::max(0.0, until - ticksMs())); DWORD code = 1; GetExitCodeProcess(pi.hProcess, &code); if (code == STILL_ACTIVE) { TerminateProcess(pi.hProcess, 1); code = (DWORD)-1; } CloseHandle(pi.hProcess); CloseHandle(read); return (int)code;
}

// A few threads that take whatever has to wait for something.
static std::mutex workLock; static std::condition_variable* workBell = new std::condition_variable(); static vector<Fn> workList; static int workers = 0, idle = 0;
u32 ownId() { return GetCurrentProcessId(); }
bool waitFor(u32 id, double ms) { Handle p(OpenProcess(SYNCHRONIZE, FALSE, id)); return !p || WaitForSingleObject(p, (DWORD)ms) == WAIT_OBJECT_0; }
vector<string> programs(const string& name) {
  vector<string> out; Handle all(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)); PROCESSENTRY32W e; e.dwSize = sizeof e; std::wstring want = wide(name); if (!all || !Process32FirstW(all, &e)) return out;
  do { if (_wcsicmp(e.szExeFile, want.c_str())) continue; Handle p(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, e.th32ProcessID)); std::wstring w(32768, 0); DWORD n = (DWORD)w.size(); out.push_back(p && QueryFullProcessImageNameW(p, 0, &w[0], &n) ? narrow(w.data(), n) : string()); } while (Process32NextW(all, &e)); return out;
}
void work(Fn f) {
  { std::lock_guard<std::mutex> g(workLock); workList.push_back(std::move(f)); if (idle < (int)workList.size() && workers < 8) { workers++; std::thread([] { std::unique_lock<std::mutex> g(workLock); for (;;) { idle++; bool got = workBell->wait_for(g, std::chrono::seconds(20), [] { return !workList.empty(); }); idle--; if (!got) { workers--; return; } Fn f = std::move(workList.front()); workList.erase(workList.begin()); g.unlock(); f(); f = nullptr; g.lock(); } }).detach(); } }
  workBell->notify_one();
}
double memoryUse() { PROCESS_MEMORY_COUNTERS_EX c{}; c.cb = sizeof c; GetProcessMemoryInfo(GetCurrentProcess(), (PROCESS_MEMORY_COUNTERS*)&c, sizeof c); return (double)c.PrivateUsage; }
double memoryOf() { MEMORYSTATUSEX m{sizeof m}; GlobalMemoryStatusEx(&m); return (double)m.ullTotalPhys; }
void trimMemory() { HeapCompact(GetProcessHeap(), 0); SetProcessWorkingSetSize(GetCurrentProcess(), (SIZE_T)-1, (SIZE_T)-1); }
double memoryFree() { MEMORYSTATUSEX m{sizeof m}; GlobalMemoryStatusEx(&m); return (double)m.ullAvailPhys; }

// XInput, whichever version this Windows has; the struct is the same in all.
bool gamepad(Pad& p) {
  struct Look { DWORD packet; WORD buttons; BYTE lt, rt; SHORT lx, ly, rx, ry; };
  typedef DWORD(WINAPI* Get)(DWORD, Look*);
  static Get get = []() -> Get { for (auto* n : {L"xinput1_4.dll", L"xinput1_3.dll", L"xinput9_1_0.dll"}) if (HMODULE m = LoadLibraryExW(n, nullptr, GetModuleHandleW(L"kernelbase.dll") && GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "AddDllDirectory") ? LOAD_LIBRARY_SEARCH_SYSTEM32 : 0)) return (Get)GetProcAddress(m, "XInputGetState"); return nullptr; }();
  if (!get) return false;
  for (DWORD i = 0; i < 4; i++) {
    Look s{}; if (get(i, &s)) continue; WORD b = s.buttons;
    p.a = b & 0x1000; p.b = b & 0x2000; p.x = b & 0x4000; p.y = b & 0x8000; p.lb = b & 0x100; p.rb = b & 0x200;
    p.lt = s.lt / 255.f; p.rt = s.rt / 255.f; p.lx = s.lx / 32768.f; p.ly = -s.ly / 32768.f; p.rx = s.rx / 32768.f; p.dx = (b & 8 ? 1 : 0) - (b & 4 ? 1 : 0); p.dy = (b & 2 ? 1 : 0) - (b & 1 ? 1 : 0); return true;
  }
  return false;
}
}
