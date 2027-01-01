#include "app/tailscale.h"
#include "plat/sys.h"
#include "plat/win.h"
#include <shellapi.h>

namespace tailscale {
// A test copy never looks at the one of this PC: its folder and its uninstaller are made up.
static string folder() { return app::test ? sys::environment("RADON_TEST_TAILSCALE") : files::joinPath(sys::environment("ProgramW6432").empty() ? sys::environment("ProgramFiles") : sys::environment("ProgramW6432"), "Tailscale"); }
bool installed() { string f = folder(); return !f.empty() && files::exists(files::joinPath(f, "tailscale.exe")); }

// From Windows' list of apps; its setup.exe (which takes the MSI inside along) before the bare MSI.
static string command() {
  if (app::test) return "\"" + files::joinPath(folder(), "remove.cmd") + "\" /uninstall"; vector<string> all; const wchar_t* const LIST = L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall";
  for (REGSAM view : {KEY_WOW64_64KEY, KEY_WOW64_32KEY}) {
    HKEY list; if (RegOpenKeyExW(HKEY_LOCAL_MACHINE, LIST, 0, KEY_READ | view, &list)) continue; wchar_t name[260]; DWORD size = 260;
    for (DWORD i = 0; !RegEnumKeyExW(list, i, name, &size, nullptr, nullptr, nullptr, nullptr); i++, size = 260) {
      auto text = [&](const wchar_t* what) { wchar_t b[1024]; DWORD n = sizeof b - 2, type = 0; HKEY k; string out; if (RegOpenKeyExW(list, name, 0, KEY_READ | view, &k)) return out; if (!RegQueryValueExW(k, what, nullptr, &type, (BYTE*)b, &n) && type == REG_SZ) { b[n / 2] = 0; out = narrow(b); } RegCloseKey(k); return out; };
      if (starts(text(L"DisplayName"), "Tailscale")) { string c = trim(text(L"UninstallString")); if (!c.empty()) all.push_back(c); }
    } RegCloseKey(list);
  }
  for (auto& c : all) if (!has(lower(c), "msiexec") && has(lower(c), "/uninstall")) return c; for (auto& c : all) if (has(lower(c), "msiexec")) return c; return all.empty() ? "" : all[0];
}
Reply uninstall() {
  if (!installed()) return Reply::good(Json::object({{"removed", true}})); string c = command(), low = lower(c), file, words; size_t brace = c.find('{'), end = c.find('}');
  if (has(low, "msiexec") && brace != string::npos && end != string::npos && end > brace) { file = "msiexec.exe"; words = "/x " + c.substr(brace, end - brace + 1); }
  else if (!c.empty() && c[0] == '"') { size_t q = c.find('"', 1); if (q != string::npos) { file = c.substr(1, q - 1); words = trim(c.substr(q + 1)); } }
  else { size_t dot = low.find(".exe"); if (dot != string::npos) { file = c.substr(0, dot + 4); words = trim(c.substr(dot + 4)); } }
  if (file.empty()) return Reply::bad("Could not find Tailscale's uninstaller. Remove it in Windows Settings > Apps."); app::log("launcher", "Removing Tailscale (the server no longer needs it)."); auto f = wide(file), w = wide(words); SHELLEXECUTEINFOW s = {sizeof s}; s.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_FLAG_NO_UI; s.lpFile = f.c_str(); s.lpParameters = w.c_str(); s.nShow = app::test ? SW_HIDE : SW_SHOWNORMAL;
  DWORD code = (DWORD)-1; if (ShellExecuteExW(&s) && s.hProcess) { WaitForSingleObject(s.hProcess, INFINITE); GetExitCodeProcess(s.hProcess, &code); CloseHandle(s.hProcess); } bool gone = !installed(); app::log("launcher", gone ? "Tailscale removed." : "Tailscale is still installed (uninstaller exit code " + str((int)code) + ")."); return Reply::good(Json::object({{"removed", gone}}));
}
}
