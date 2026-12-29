// What the launcher wants, and what became of it. RADON_SHADERS_FILE names a
// small text file, looked at twice a second, so it can change while the game
// runs:
//   level=off|low|medium|high|rays
//   strength=0..1
//   effect=C:\...\comic.hlsl      a player's effect, in their order,
//   slider=1.5                    and after it its sliders
// Next to it goes the same name with .status: the graphics card, the level
// really in use, what is wrong with it, and per effect the name of its file
// with "ok", "wait" or its problem.
#include "radonfx.h"
#include <math.h>
#include <stdlib.h>
#include <string.h>

const char* const kLevels[5] = { "off", "low", "medium", "high", "rays" };
const char* const kNames[5] = { "Off", "Low", "Medium", "High", "Ray tracing" };
int gLevel = Off;
float gStrength = 1;

static std::wstring gFile;
static int gAsked = Off;
static std::string gCard, gProblem;
static bool gUntold; // the launcher was just reading the status
static bool gStarted; // the first look is not a change

std::wstring wide(const std::string& text) {
  int length = MultiByteToWideChar(CP_UTF8, 0, text.data(), (int)text.size(), nullptr, 0);
  std::wstring out(length, 0);
  if (length) MultiByteToWideChar(CP_UTF8, 0, text.data(), (int)text.size(), &out[0], length);
  return out;
}

static void read() {
  static FILETIME last;
  WIN32_FILE_ATTRIBUTE_DATA data;
  if (!GetFileAttributesExW(gFile.c_str(), GetFileExInfoStandard, &data) || !CompareFileTime(&data.ftLastWriteTime, &last)) return;
  HANDLE file = CreateFileW(gFile.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0, nullptr);
  if (file == INVALID_HANDLE_VALUE) return;
  std::string text(16384, 0);
  DWORD got = 0;
  BOOL ok = ReadFile(file, &text[0], (DWORD)text.size(), &got, nullptr);
  CloseHandle(file);
  if (!ok) return;
  text.resize(got);
  last = data.ftLastWriteTime;

  int asked = Off, slider = 0;
  float strength = 1;
  std::vector<EffectWish> effects;
  for (size_t at = 0; at < text.size();) {
    size_t end = std::min(text.find('\n', at), text.size());
    std::string line = text.substr(at, end - at);
    at = end + 1;
    if (!line.empty() && line.back() == '\r') line.pop_back();
    size_t equals = line.find('=');
    if (equals == std::string::npos) continue;
    std::string name = line.substr(0, equals), value = line.substr(equals + 1);
    float number = (float)atof(value.c_str());
    if (!isfinite(number)) number = 0;
    if (name == "level") { for (int i = 0; i < 5; i++) if (value == kLevels[i]) asked = i; }
    else if (name == "strength") strength = std::min(1.f, std::max(0.f, number));
    else if (name == "effect") { effects.push_back({ value, {} }); slider = 0; }
    else if (name == "slider" && !effects.empty() && slider < 8) effects.back().sliders[slider++] = number;
  }
  gStrength = strength;
  if (asked != gAsked) {
    if (gStarted) toast(asked == Off ? "Turned off" : gAsked == Off ? std::string("Turned on, ") + kNames[asked] : std::string(asked > gAsked ? "Increased to " : "Decreased to ") + kNames[asked]);
    gAsked = gLevel = asked;
    gBroken = false;
    if (asked == Off) { freePictures(); sunFree(); }
    note("level %s", kLevels[asked]);
  }
  gStarted = true;
  effectsSet(effects);
  settingsChanged();
}

bool settingsStart() {
  wchar_t path[1024];
  DWORD length = GetEnvironmentVariableW(L"RADON_SHADERS_FILE", path, 1024);
  if (length && length < 1024) gFile = path;
#ifdef RADONFX_TESTS
  if (testWanted()) return true;
#endif
  return !gFile.empty();
}

void settingsCard(ID3D11Device* device, const char* problem) {
  IDXGIDevice* made = nullptr;
  IDXGIAdapter* adapter = nullptr;
  DXGI_ADAPTER_DESC desc = {};
  if (SUCCEEDED(device->QueryInterface(__uuidof(IDXGIDevice), (void**)&made)) && SUCCEEDED(made->GetAdapter(&adapter))) adapter->GetDesc(&desc);
  drop(adapter);
  drop(made);
  char name[512] = "";
  WideCharToMultiByte(CP_UTF8, 0, desc.Description, -1, name, sizeof name, nullptr, nullptr);
  gCard = name;
  gProblem = problem;
  if (!gFile.empty()) { if (gProblem.empty()) read(); settingsChanged(); }
}

void settingsLook() {
  static DWORD last;
  DWORD now = GetTickCount();
  if (gFile.empty() || now - last < 500) return;
  last = now;
  read();
  if (gUntold) settingsChanged();
}

void settingsChanged() {
  if (gFile.empty()) return;
  std::string text = "card=" + gCard + "\nlevel=" + (gBroken ? "off" : kLevels[gLevel]) + "\n";
  if (!gProblem.empty()) text += "problem=" + gProblem + "\n";
  else if (gBroken) text += "problem=broken\n";
  else if (gLevel != gAsked) text += "problem=memory\n";
  effectsStatus(text);
  static std::string last;
  if (text == last) return;
  gUntold = true;
  std::wstring name = gFile + L".status", next = name + L".new";
  HANDLE file = CreateFileW(next.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, 0, nullptr);
  if (file == INVALID_HANDLE_VALUE) return;
  DWORD wrote;
  WriteFile(file, text.data(), (DWORD)text.size(), &wrote, nullptr);
  CloseHandle(file);
  if (!MoveFileExW(next.c_str(), name.c_str(), MOVEFILE_REPLACE_EXISTING)) return;
  last = text;
  gUntold = false;
}
