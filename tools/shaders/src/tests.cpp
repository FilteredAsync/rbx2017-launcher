// Only in test builds (build.py --tests). RADONFX_DIR names a folder:
//   cmd.txt   one command, gone once it was taken:
//     level NAME             off, low, medium, high, rays
//     shot FILE              the finished picture ("RAW width height" and RGBA)
//     sweep NAME             every level from the same view: NAME_level.raw and times
//     show NAME              a picture in between instead (passes.cpp), show off
//     film NAME N            N pictures in a row, NAME_1.raw and so on
//     size W H               another window size
//     window max|min|KEY     largest, small for three seconds, or a key (its number)
//     time, times NAME       measures; writes a line into times.txt
//     room N                 no room on the card for a new picture of more than N pixels; 0: again
//     block                  the client's numbers for detail and outlines, into fx.log
//     try N VALUE            another one of those eight; try -1: as they are
//   fx.log    what happened
// RADONFX_CARD=10de|1002|8086 takes the graphics card of that maker.
#include "radonfx.h"
#include <dxgi1_4.h>
#include <psapi.h>
#include <stdarg.h>
#include <stdlib.h>
#include <string.h>

static char gDir[512];
static bool gTiming;
std::string gTestShow;
static UINT gRoom;
bool testFull(UINT pixels) { return gRoom && pixels > gRoom; }

void note(const char* format, ...) {
  if (!gDir[0]) return;
  char path[600];
  sprintf(path, "%s\\fx.log", gDir);
  if (FILE* file = fopen(path, "a")) {
    va_list args;
    va_start(args, format);
    vfprintf(file, format, args);
    va_end(args);
    fputc('\n', file);
    fclose(file);
  }
}

void testStart() { GetEnvironmentVariableA("RADONFX_DIR", gDir, sizeof gDir); }
bool testWanted() { return gDir[0] != 0; }

IDXGIAdapter* testCard() {
  char wish[16];
  if (!GetEnvironmentVariableA("RADONFX_CARD", wish, sizeof wish)) return nullptr;
  IDXGIFactory1* factory = nullptr;
  IDXGIAdapter1* adapter = nullptr;
  if (FAILED(CreateDXGIFactory1(__uuidof(IDXGIFactory1), (void**)&factory))) return nullptr;
  for (UINT i = 0; factory->EnumAdapters1(i, &adapter) == S_OK; i++) {
    DXGI_ADAPTER_DESC1 desc;
    adapter->GetDesc1(&desc);
    if (desc.VendorId == strtoul(wish, nullptr, 16)) break;
    drop(adapter);
  }
  factory->Release();
  return adapter;
}

// --- times on the card ---------------------------------------------------------------------------

struct Timing { ID3D11Query *whole = nullptr, *at[40] = {}; const char* name[40]; int n = 0; bool wait = false; };
static Timing gTimings[6], *gNowTiming;
static int gTurnTiming, gParts, gFrames;
static double gSum[40];
static const char* gPart[40];
static std::vector<float> gGaps;

void tick(const char* name) {
  if (!gNowTiming || gNowTiming->n >= 40) return;
  ID3D11Query*& query = gNowTiming->at[gNowTiming->n];
  if (!query) { D3D11_QUERY_DESC desc = { D3D11_QUERY_TIMESTAMP, 0 }; gDevice->CreateQuery(&desc, &query); }
  gNowTiming->name[gNowTiming->n++] = name;
  gContext->End(query);
}

void testFrameStart() {
  gNowTiming = nullptr;
  if (!gTiming) return;
  Timing& t = gTimings[gTurnTiming];
  gTurnTiming = (gTurnTiming + 1) % 6;
  if (t.wait) {
    D3D11_QUERY_DATA_TIMESTAMP_DISJOINT whole;
    if (gContext->GetData(t.whole, &whole, sizeof whole, 0) == S_OK && !whole.Disjoint) {
      double value[40];
      bool ok = true;
      UINT64 a, b;
      for (int i = 0; i + 1 < t.n && ok; i++) {
        ok = gContext->GetData(t.at[i], &a, 8, 0) == S_OK && gContext->GetData(t.at[i + 1], &b, 8, 0) == S_OK;
        value[i] = (b - a) * 1000.0 / whole.Frequency;
      }
      if (ok) {
        if (gParts != t.n - 1) { gParts = t.n - 1; gFrames = 0; memset(gSum, 0, sizeof gSum); }
        for (int i = 0; i < gParts; i++) { gSum[i] += value[i]; gPart[i] = t.name[i + 1]; }
        gFrames++;
      }
    }
    t.wait = false;
  }
  if (!t.whole) { D3D11_QUERY_DESC desc = { D3D11_QUERY_TIMESTAMP_DISJOINT, 0 }; gDevice->CreateQuery(&desc, &t.whole); }
  t.n = 0;
  gNowTiming = &t;
  gContext->Begin(t.whole);
  tick("start");
}
void testFrameEnd() {
  if (!gNowTiming) return;
  gContext->End(gNowTiming->whole);
  gNowTiming->wait = true;
  gNowTiming = nullptr;
}

static void timesStart() {
  gTiming = true;
  gFrames = gParts = 0;
  memset(gSum, 0, sizeof gSum);
  gGaps.clear();
  for (Timing& t : gTimings) t.wait = false;
}
static unsigned cardMemory() {
  IDXGIDevice* device = nullptr;
  IDXGIAdapter* adapter = nullptr;
  IDXGIAdapter3* newer = nullptr;
  DXGI_QUERY_VIDEO_MEMORY_INFO info = {};
  if (gDevice && SUCCEEDED(gDevice->QueryInterface(&device)) && SUCCEEDED(device->GetAdapter(&adapter)) && SUCCEEDED(adapter->QueryInterface(&newer)))
    newer->QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &info);
  drop(newer);
  drop(adapter);
  drop(device);
  return (unsigned)(info.CurrentUsage >> 20);
}
static void timesLine(const char* name) {
  char path[600];
  sprintf(path, "%s\\times.txt", gDir);
  FILE* file = fopen(path, "a");
  if (!file) return;
  double whole = 0, gaps = 0;
  int frames = std::max(gFrames, 1);
  for (int i = 0; i < gParts; i++) whole += gSum[i] / frames;
  std::vector<float> sorted = gGaps;
  std::sort(sorted.begin(), sorted.end());
  for (float gap : sorted) gaps += gap;
  PROCESS_MEMORY_COUNTERS_EX memory = { sizeof memory };
  GetProcessMemoryInfo(GetCurrentProcess(), (PROCESS_MEMORY_COUNTERS*)&memory, sizeof memory);
  fprintf(file, "%s | %s%s, %ux%u ms%u, %d frames timed, ours %.3f ms on the card, a frame every %.2f ms (99%%: %.2f), %u MB, %u MB on the card |", name, kLevels[gLevel], dlssOn() ? " and dlss" : "", gFrame.width, gFrame.height, gFrame.samples, gFrames,
    gLevel || dlssOn() ? whole : 0.0, sorted.empty() ? 0 : gaps / sorted.size(), sorted.empty() ? 0 : sorted[sorted.size() * 99 / 100], (unsigned)(memory.PrivateUsage >> 20), cardMemory());
  if (gLevel || dlssOn()) for (int i = 0; i < gParts; i++) fprintf(file, " %s %.3f", gPart[i], gSum[i] / frames);
  fprintf(file, "\n");
  fclose(file);
  gTiming = false;
}

// The game's own values in its block: seen, and changed for a try.
static float gTry[8];
static int gTryAt = -1;
static bool gTell;
void testBlock(GameBlock& block) {
  float* all = block.fade; // fade and outline, one after the other
  if (gTell) { gTell = false; note("block: fade %g %g %g %g outline %g %g %g %g", all[0], all[1], all[2], all[3], all[4], all[5], all[6], all[7]); }
  if (gTryAt >= 0) all[gTryAt] = gTry[gTryAt];
}

// --- commands ------------------------------------------------------------------------------------

typedef HRESULT(STDMETHODCALLTYPE* PresentCall)(IDXGISwapChain*, UINT, UINT);
static PresentCall gPresent;
static int gPresents, gSweep = -1, gSweepAt;
static std::string gSweepName, gFilmName;
static int gFilm, gFilmAt;

static void setLevel(const char* name) {
  for (int i = 0; i < 5; i++) if (!strcmp(name, kLevels[i]) && gLevel != i) {
    gLevel = i;
    gBroken = false;
    if (!i) { freePictures(); sunFree(); }
    note("level %s", name);
  }
}

static void shot(IDXGISwapChain* chain, const char* path) {
  ID3D11Texture2D *back = nullptr, *copy = nullptr;
  chain->GetBuffer(0, __uuidof(ID3D11Texture2D), (void**)&back);
  if (!back) return;
  D3D11_TEXTURE2D_DESC desc;
  back->GetDesc(&desc);
  desc.Usage = D3D11_USAGE_STAGING;
  desc.BindFlags = desc.MiscFlags = 0;
  desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  gDevice->CreateTexture2D(&desc, nullptr, &copy);
  D3D11_MAPPED_SUBRESOURCE mapped;
  if (copy) {
    gContext->CopyResource(copy, back);
    if (SUCCEEDED(gContext->Map(copy, 0, D3D11_MAP_READ, 0, &mapped))) {
      if (FILE* file = fopen(path, "wb")) {
        fprintf(file, "RAW %u %u %d\n", desc.Width, desc.Height, desc.Format);
        for (UINT y = 0; y < desc.Height; y++) fwrite((char*)mapped.pData + y * mapped.RowPitch, 4, desc.Width, file);
        fclose(file);
      }
      gContext->Unmap(copy, 0);
    }
  }
  drop(copy);
  drop(back);
}

static void sweep(IDXGISwapChain* chain) {
  if (gSweep < 0) return;
  int at = gPresents - gSweepAt;
  if (at == 0) setLevel(kLevels[gSweep]);
  else if (at == 30) timesStart();
  else if (at == 90) {
    timesLine((gSweepName + " " + kLevels[gSweep]).c_str());
    shot(chain, (std::string(gDir) + "\\" + gSweepName + "_" + kLevels[gSweep] + ".raw").c_str());
    gSweepAt = gPresents + 1;
    if (++gSweep > 4) { gSweep = -1; setLevel("off"); note("sweep %s done", gSweepName.c_str()); }
  }
}

static void command(IDXGISwapChain* chain) {
  char path[600], line[600] = "";
  sprintf(path, "%s\\cmd.txt", gDir);
  FILE* file = fopen(path, "r");
  if (!file) return;
  fgets(line, sizeof line, file);
  fclose(file);
  DeleteFileA(path);
  line[strcspn(line, "\r\n")] = 0;
  if (!strncmp(line, "shot ", 5)) shot(chain, line + 5);
  else if (!strncmp(line, "level ", 6)) setLevel(line + 6);
  else if (!strncmp(line, "sweep ", 6)) { gSweep = 0; gSweepAt = gPresents + 1; gSweepName = line + 6; }
  else if (!strncmp(line, "show ", 5)) gTestShow = line + 5;
  else if (!strncmp(line, "film ", 5)) {
    char name[200] = "";
    sscanf(line + 5, "%199s %d", name, &gFilm);
    gFilmName = name;
    gFilmAt = 0;
  }
  else if (!strncmp(line, "room ", 5)) gRoom = atoi(line + 5);
  else if (!strcmp(line, "block")) gTell = true;
  else if (!strncmp(line, "try ", 4)) { // try -1, or try 5 0.5
    gTryAt = atoi(line + 4);
    if (gTryAt >= 0 && gTryAt < 8) gTry[gTryAt] = (float)atof(line + 6);
  }
  else if (!strcmp(line, "time")) timesStart();
  else if (!strncmp(line, "times ", 6)) timesLine(line + 6);
  else if (!strncmp(line, "size ", 5)) {
    int w = 0, h = 0;
    sscanf(line + 5, "%d %d", &w, &h);
    DXGI_SWAP_CHAIN_DESC desc;
    chain->GetDesc(&desc);
    SetWindowPos(GetAncestor(desc.OutputWindow, GA_ROOT), nullptr, 0, 0, w, h, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
  }
  else if (!strncmp(line, "window ", 7)) {
    DXGI_SWAP_CHAIN_DESC desc;
    chain->GetDesc(&desc);
    HWND window = GetAncestor(desc.OutputWindow, GA_ROOT);
    if (!strcmp(line + 7, "max")) ShowWindowAsync(window, SW_MAXIMIZE);
    else if (!strcmp(line + 7, "min")) {
      ShowWindowAsync(window, SW_MINIMIZE);
      CloseHandle(CreateThread(nullptr, 0, [](void* at) -> DWORD { Sleep(3000); ShowWindowAsync((HWND)at, SW_RESTORE); return 0; }, window, 0, nullptr));
    } else {
      PostMessageA(window, WM_KEYDOWN, atoi(line + 7), 1);
      PostMessageA(window, WM_KEYUP, atoi(line + 7), 0xc0000001);
    }
    note("window %s", line + 7);
  }
}

static HRESULT STDMETHODCALLTYPE onPresent(IDXGISwapChain* chain, UINT interval, UINT flags) {
  bool was = gInside;
  gInside = true;
  static LARGE_INTEGER last, rate;
  LARGE_INTEGER now;
  if (!rate.QuadPart) QueryPerformanceFrequency(&rate);
  QueryPerformanceCounter(&now);
  gGaps.push_back((float)((now.QuadPart - last.QuadPart) * 1000.0 / rate.QuadPart));
  if (gGaps.size() > 4000) gGaps.clear();
  last = now;
  gPresents++;
  sweep(chain);
  if (gFilm) {
    shot(chain, (std::string(gDir) + "\\" + gFilmName + "_" + std::to_string(++gFilmAt) + ".raw").c_str());
    if (gFilmAt == gFilm) { gFilm = 0; note("film %s done", gFilmName.c_str()); }
  }
  static DWORD looked;
  if (GetTickCount() - looked > 150) { looked = GetTickCount(); command(chain); }
  gInside = was;
  return gPresent(chain, interval, flags);
}

// Another swap chain of the same kind shows where Present is.
void testDevice() {
  if (gPresent || !gDir[0]) return;
  HWND window = CreateWindowA("STATIC", "", WS_POPUP, 0, 0, 8, 8, nullptr, nullptr, nullptr, nullptr);
  DXGI_SWAP_CHAIN_DESC desc = {};
  desc.BufferCount = 1;
  desc.BufferDesc.Width = desc.BufferDesc.Height = 8;
  desc.BufferDesc.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
  desc.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
  desc.OutputWindow = window;
  desc.SampleDesc.Count = 1;
  desc.Windowed = TRUE;
  IDXGIDevice* made = nullptr;
  IDXGIAdapter* adapter = nullptr;
  IDXGIFactory* factory = nullptr;
  IDXGISwapChain* chain = nullptr;
  gDevice->QueryInterface(__uuidof(IDXGIDevice), (void**)&made);
  if (made) made->GetAdapter(&adapter);
  if (adapter) {
    DXGI_ADAPTER_DESC card;
    adapter->GetDesc(&card);
    note("card: %ls", card.Description);
    adapter->GetParent(__uuidof(IDXGIFactory), (void**)&factory);
  }
  if (factory) factory->CreateSwapChain(gDevice, &desc, &chain);
  if (chain) {
    void** table = *(void***)chain;
    DWORD old;
    VirtualProtect(&table[8], sizeof(void*), PAGE_READWRITE, &old);
    gPresent = (PresentCall)table[8];
    table[8] = (void*)onPresent;
    VirtualProtect(&table[8], sizeof(void*), old, &old);
  }
  drop(chain);
  drop(factory);
  drop(adapter);
  drop(made);
  DestroyWindow(window);
}
