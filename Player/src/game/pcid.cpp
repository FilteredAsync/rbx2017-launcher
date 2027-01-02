#include "game/pcid.h"
#include "base/pack.h"
#include "plat/sys.h"
#ifdef _WIN32
#include "plat/win.h"
#endif

// The same number with the same words in front gives the same hash everywhere,
// and a hash that no other program would come to.
static string marked(const char* kind, const string& value) { string s = string("Radon ") + kind + "\n" + value; return sha256(s.data(), s.size()); }

#ifdef _WIN32
// The number of the mainboard in the firmware's own list (SMBIOS, entry 1).
// Some makers leave it out or give all their boards the same: those count as none.
static string board() {
  DWORD size = GetSystemFirmwareTable('RSMB', 0, nullptr, 0); if (size < 16 || size > (1u << 20)) return "";
  Bytes b(size); if (GetSystemFirmwareTable('RSMB', 0, b.data(), size) != size) return "";
  for (size_t at = 8; at + 4 <= b.size();) {
    u8 type = b[at], length = b[at + 1]; if (length < 4 || at + length > b.size()) return "";
    if (type == 1 && length >= 24) {
      string id; int kinds = 0; bool seen[256] = {};
      for (int i = 0; i < 16; i++) { u8 v = b[at + 8 + i]; id += fmt("%02x", v); if (!seen[v]) { seen[v] = true; kinds++; } }
      static const char* const SHARED[] = {"00020003000400050006000700080009", "03000200040005000006000700080009", "12345678123412341234123456789abc"};
      for (auto s : SHARED) if (id == s) return "";
      return kinds < 5 ? "" : id;
    }
    at += length; while (at + 1 < b.size() && (b[at] || b[at + 1])) at++; at += 2; // its texts, up to an empty one
  }
  return "";
}
static string installed() {
  HKEY k; if (RegOpenKeyExW(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Microsoft\\Cryptography", 0, KEY_READ | KEY_WOW64_64KEY, &k)) return "";
  wchar_t text[80] = L""; DWORD size = sizeof text - 2, type = 0; bool ok = !RegQueryValueExW(k, L"MachineGuid", nullptr, &type, (BYTE*)text, &size) && type == REG_SZ; RegCloseKey(k);
  return ok ? lower(trim(narrow(text))) : "";
}
#else
static string board() { return ""; } // only root may read it
static string installed() { string s = trim(files::readText("/etc/machine-id", 100)); return s.size() == 32 ? lower(s) : ""; }
#endif

Json pcMarks() {
  Json j = Json::object(); string b = board(), w = installed();
  if (!b.empty()) j.set("board", marked("mainboard", b));
  if (w.size() >= 32) j.set("windows", marked("system", w));
  return j;
}
