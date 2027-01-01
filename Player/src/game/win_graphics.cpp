// Whether the game can draw on this PC. Without a driver for the graphics card
// it only says that the drivers are too old, and where to get none.
#include "game/keeper.h"
#include "plat/win.h"
#include <d3d11.h>
#include <d3d9.h>

int checkGraphicsMain() {
  auto say = [](const char* s) { DWORD n; WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), s, (DWORD)strlen(s), &n, nullptr); ExitProcess(0); };
  SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX); wchar_t folder[MAX_PATH]; GetSystemDirectoryW(folder, MAX_PATH); auto from = [&](const wchar_t* name) { return LoadLibraryW((std::wstring(folder) + L"\\" + name).c_str()); };
  if (HMODULE m = from(L"d3d11.dll")) if (auto make = (PFN_D3D11_CREATE_DEVICE)GetProcAddress(m, "D3D11CreateDevice")) {
    static const D3D_FEATURE_LEVEL LEVELS[] = {D3D_FEATURE_LEVEL_11_0, D3D_FEATURE_LEVEL_10_1, D3D_FEATURE_LEVEL_10_0, D3D_FEATURE_LEVEL_9_3, D3D_FEATURE_LEVEL_9_2, D3D_FEATURE_LEVEL_9_1};
    if (SUCCEEDED(make(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, 0, LEVELS, 6, D3D11_SDK_VERSION, nullptr, nullptr, nullptr))) say("ok 11");
  }
  if (HMODULE m = from(L"d3d9.dll")) if (auto make = (IDirect3D9*(WINAPI*)(UINT))GetProcAddress(m, "Direct3DCreate9")) if (IDirect3D9* d = make(D3D_SDK_VERSION)) { D3DCAPS9 caps; if (SUCCEEDED(d->GetDeviceCaps(D3DADAPTER_DEFAULT, D3DDEVTYPE_HAL, &caps))) say("ok 9"); }
  say("none"); return 0;
}
string graphicsDriver() {
  string out; DISPLAY_DEVICEW d{sizeof d}; for (DWORD i = 0; EnumDisplayDevicesW(nullptr, i, &d, 0); i++) if (d.StateFlags & DISPLAY_DEVICE_ATTACHED_TO_DESKTOP) {
    std::wstring key = d.DeviceKey; const wchar_t* root = L"\\Registry\\Machine\\"; wchar_t version[80] = L""; DWORD size = sizeof version - 2; HKEY k; if (!_wcsnicmp(key.c_str(), root, 18) && !RegOpenKeyExW(HKEY_LOCAL_MACHINE, key.c_str() + 18, 0, KEY_READ, &k)) { RegQueryValueExW(k, L"DriverVersion", nullptr, nullptr, (BYTE*)version, &size); RegCloseKey(k); }
    out += narrow(d.DeviceID) + " " + narrow(version) + ";"; } return out;
}
