// What the launcher wants, and what became of it. RADON_SHADERS_FILE names a
// small text file, looked at twice a second, so it can change while the game
// runs:
//   level=off|low|medium|high|rays
//   rate=60|120|144|240|0       frames a second, 0: as many as it can
//   strength=0..1
//   scale=100|75|50             how large the world is drawn, in percent of the window (scale.cpp)
//   pack=C:\...\name.radonfx    a shader pack (pack.cpp) instead of the level it builds on,
//   slider=1.5                    and after it its sliders
//   effect=C:\...\comic.hlsl      a player's effect, in their order,
//   slider=1.5                    and theirs
//   dlss=C:\...\radondlss.exe     NVIDIA's DLSS for the edges, by this helper
//   model=4.5                     of DLSS, 4 without it
// Next to it goes the same name with .status: the graphics card, the level
// really in use, what is wrong with it, for the pack and each effect the name of
// its file with "ok", "wait" or its problem, and the same for dlss (card, driver,
// file, ...). scale has "ok" or its problem behind it as well.
// What was picked in the game's own menu (menu.cpp) is there as asked= and
// rate=, with picks= counting how often.
#include "radonfx.h"
#include <math.h>
#include <stdlib.h>
#include <string.h>

const char* const kLevels[5] = { "off", "low", "medium", "high", "rays" };
const char* const kNames[5] = { "Off", "Low", "Medium", "High", "Ray tracing" };
int gLevel = Off;
float gStrength = 1;

static std::wstring gFile;
static int gAsked = Off, gPicks;
static int gRate = -1, gRateNews = -1; // an index of kRates; -1: nobody said, the menu's rows know it
static std::string gCard, gProblem;
static bool gUntold; // the launcher was just reading the status
static bool gStarted; // the first look is not a change

std::wstring wide(const std::string& text) {
  int length = MultiByteToWideChar(CP_UTF8, 0, text.data(), (int)text.size(), nullptr, 0);
  std::wstring out(length, 0);
  if (length) MultiByteToWideChar(CP_UTF8, 0, text.data(), (int)text.size(), &out[0], length);
  return out;
}

static void use(int level) {
  gAsked = gLevel = level;
  gBroken = false;
  if (level == Off) { freePictures(); sunFree(); }
  menuShow(level, gRateNews);
  note("level %s", kLevels[level]);
}

// What was picked in the game's menu holds until the launcher says something new.
static void picked() {
  int level, rate;
  if (!menuPicked(level, rate)) return;
  const bool known = gRate >= 0;
  if (level >= 0 && level != gAsked) { use(level); gPicks++; }
  if (rate >= 0 && rate != gRate) {
    gRate = rate;
    gRateNews = -1;
    menuShow(gAsked, gRateNews);
    if (known) gPicks++; // not the first time: that is only what was kept from the last game
  }
  settingsChanged();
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

  int asked = Off, slider = 0, rate = -1, scale = 100;
  float strength = 1;
  std::vector<EffectWish> effects;
  std::string dlss, pack;
  float knobs[8] = {};
  bool newer = false;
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
    else if (name == "rate") { for (int i = 0; i < 5; i++) if (value == std::to_string(kRates[i])) rate = i; }
    else if (name == "scale") scale = number >= 25 && number <= 100 ? (int)number : 100;
    else if (name == "strength") strength = std::min(1.f, std::max(0.f, number));
    else if (name == "effect") { effects.push_back({ value, {} }); slider = 0; }
    else if (name == "pack") { pack = value; slider = 0; }
    else if (name == "dlss") dlss = value;
    else if (name == "model") newer = value == "4.5";
    else if (name == "slider" && slider < 8) (effects.empty() ? knobs : effects.back().sliders)[slider++] = number;
  }
  gStrength = strength;
  static bool hadPack;
  if (asked != gAsked) {
    if (gStarted && pack.empty()) toast(asked == Off ? "Turned off" : gAsked == Off ? std::string("Turned on, ") + kNames[asked] : std::string(asked > gAsked ? "Increased to " : "Decreased to ") + kNames[asked]);
    use(asked);
  } else if (gStarted && hadPack && pack.empty() && asked) toast(std::string("Changed to ") + kNames[asked]);
  hadPack = !pack.empty();
  if (rate >= 0 && rate != gRate) {
    gRate = gRateNews = rate;
    menuPace(rate);
    menuShow(gAsked, gRateNews);
  }
  gStarted = true;
  packSet(pack, knobs);
  dlssSet(dlss, newer);
  scaleSet(dlss.empty() ? scale : 100); // DLSS smooths edges at the window's size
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
  menuStart();
  menuShow(gProblem.empty() ? gAsked : 8, gRateNews);
  if (!gFile.empty()) { if (gProblem.empty()) read(); settingsChanged(); }
}

void settingsLook() {
  static DWORD last;
  DWORD now = GetTickCount();
  if (gFile.empty()) return;
  picked();
  if (now - last < 500) return;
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
  packStatus(text);
  effectsStatus(text);
  dlssStatus(text);
  scaleStatus(text);
  text += std::string("asked=") + kLevels[gAsked] + "\n";
  if (gRate >= 0) text += "rate=" + std::to_string(kRates[gRate]) + "\n";
  text += "picks=" + std::to_string(gPicks) + "\n";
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
