// radondlss.exe: runs NVIDIA's DLSS for the game. DLSS exists for 64-bit
// programs only and the 2017 client is a 32-bit one, so the game's side
// (src/dlss.cpp) starts this one, which has no window, and hands it each
// frame's pictures. It ends with the game.
//
//   radondlss.exe SHARE ASK ANSWER FENCE GAME    handles, see share.h
//   radondlss.exe --check                        can a card of this PC do it?
//        -> "able=NAME" for each one that can (exit code 0), or "problem=..." (1)
//
// nvngx_dlss.dll has to be next to it. It is NVIDIA's and does not belong to
// this repository.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <d3d11_4.h>
#include <dxgi1_4.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "ngx.h"
#include "share.h"

template <class T> static void drop(T*& p) { if (p) { p->Release(); p = nullptr; } }

static ID3D11Device* gDevice;
static ID3D11DeviceContext* gContext;
static IDXGIAdapter3* gCard;
static wchar_t gFolder[MAX_PATH];

static bool open(IDXGIAdapter1* adapter) {
  const D3D_FEATURE_LEVEL level = D3D_FEATURE_LEVEL_11_0;
  return SUCCEEDED(D3D11CreateDevice(adapter, D3D_DRIVER_TYPE_UNKNOWN, nullptr, 0, &level, 1, D3D11_SDK_VERSION, &gDevice, nullptr, &gContext));
}
static void folder() {
  GetModuleFileNameW(nullptr, gFolder, MAX_PATH);
  if (wchar_t* end = wcsrchr(gFolder, L'\\')) *end = 0;
}
static bool haveFile() {
  std::wstring file = std::wstring(gFolder) + L"\\nvngx_dlss.dll";
  return GetFileAttributesW(file.c_str()) != INVALID_FILE_ATTRIBUTES;
}

static int check() {
  if (!haveFile()) { puts("problem=file"); return 1; }
  IDXGIFactory1* factory = nullptr;
  if (FAILED(CreateDXGIFactory1(__uuidof(IDXGIFactory1), (void**)&factory))) return 1;
  std::string problem = "card";
  bool able = false;
  IDXGIAdapter1* adapter = nullptr;
  for (UINT i = 0; !able && factory->EnumAdapters1(i, &adapter) == S_OK; i++) {
    DXGI_ADAPTER_DESC1 desc;
    adapter->GetDesc1(&desc);
    if (desc.VendorId == 0x10de && open(adapter)) {
      static Ngx ngx;
      if (ngx.start(gDevice, gFolder, gFolder)) {
        able = true;
        char name[512] = "";
        WideCharToMultiByte(CP_UTF8, 0, desc.Description, -1, name, sizeof name, nullptr, nullptr);
        printf("able=%s\n", name);
      } else problem = ngx.problem;
    }
    drop(adapter);
  }
  if (!able) printf("problem=%s\n", problem.c_str());
  return able ? 0 : 1;
}

// --- with a game --------------------------------------------------------------------------------

static DlssShare* gShare;
static HANDLE gAnswer;
static int fail(const char* problem, unsigned code = 0) {
  strncpy_s(gShare->problem, problem, _TRUNCATE);
  gShare->code = code;
  MemoryBarrier();
  gShare->state = DlssFailed;
  SetEvent(gAnswer);
  return 1;
}

static ID3D11Texture2D* gPicture[DLSS_PICTURES];
static bool openPictures() {
  for (int i = 0; i < DLSS_PICTURES; i++) {
    drop(gPicture[i]);
    if (gShare->picture[i] && FAILED(gDevice->OpenSharedResource((HANDLE)(UINT_PTR)gShare->picture[i], __uuidof(ID3D11Texture2D), (void**)&gPicture[i]))) return false;
  }
  return gPicture[DlssColor] && gPicture[DlssDepth] && gPicture[DlssMotion] && gPicture[DlssOut];
}

static int serve(HANDLE ask, HANDLE fenceHandle, HANDLE game) {
  LUID luid = { gShare->cardLow, gShare->cardHigh };
  IDXGIFactory4* factory = nullptr;
  IDXGIAdapter1* adapter = nullptr;
  if (!haveFile()) return fail("file");
  if (FAILED(CreateDXGIFactory1(__uuidof(IDXGIFactory4), (void**)&factory)) || FAILED(factory->EnumAdapterByLuid(luid, __uuidof(IDXGIAdapter1), (void**)&adapter)) || !open(adapter)) return fail("card");
  adapter->QueryInterface(&gCard);
  ID3D11Device5* device = nullptr;
  ID3D11DeviceContext4* context = nullptr;
  ID3D11Fence* fence = nullptr;
  if (FAILED(gDevice->QueryInterface(&device)) || FAILED(gContext->QueryInterface(&context)) || FAILED(device->OpenSharedFence(fenceHandle, __uuidof(ID3D11Fence), (void**)&fence))) return fail("card");
  IDXGIDevice* turns = nullptr;
  if (SUCCEEDED(gDevice->QueryInterface(&turns))) turns->SetGPUThreadPriority(7); // the game waits for us
  drop(turns);
  Ngx ngx;
  if (!ngx.start(gDevice, gFolder, gFolder)) return fail(ngx.problem.c_str(), ngx.last);
  gShare->state = DlssReady;

  const HANDLE either[2] = { ask, game };
  uint32_t set = 0, frame = 0;
  bool fresh = true;
  while (WaitForMultipleObjects(2, either, FALSE, INFINITE) == WAIT_OBJECT_0) {
    MemoryBarrier();
    if (gShare->end) break;
    if (gShare->set != set) {
      const uint32_t next = gShare->set;
      ngx.release();
      gContext->Flush();
      if (!openPictures()) return fail("memory");
      if (!ngx.create(gContext, gShare->width, gShare->height, gShare->width, gShare->height, NgxDlaa, gShare->preset, NgxDepthInverted | NgxMotionLowRes)) return fail("memory", ngx.last);
      gContext->Flush();
      set = next;
      fresh = true;
      MemoryBarrier();
      gShare->made = set;
    }
    if (gShare->frame == frame) continue;
    frame = gShare->frame;
    const UINT64 value = (UINT64)frame * 2;
    Ngx::Frame f = { gPicture[DlssColor], gPicture[DlssDepth], gPicture[DlssMotion], gPicture[DlssOut], gPicture[DlssFresh], gShare->width, gShare->height,
                     { gShare->jitter[0], gShare->jitter[1] }, { 1, 1 }, fresh || gShare->reset != 0, gShare->ms };
    context->Wait(fence, value);
    const bool ok = ngx.run(gContext, f);
    context->Signal(fence, value + 1);
    gContext->Flush();
    if (!ok || gDevice->GetDeviceRemovedReason() != S_OK) return fail("run", ngx.last);
    fresh = false;
    if (frame % 64 == 0 && gCard) { // the model takes its room with the first pictures
      DXGI_QUERY_VIDEO_MEMORY_INFO info = {};
      gCard->QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &info);
      gShare->memory = (uint32_t)(info.CurrentUsage >> 20);
    }
    MemoryBarrier();
    gShare->answer = frame;
    SetEvent(gAnswer);
  }
  return 0;
}

static int work(int count, wchar_t** word) {
  folder();
  if (count == 2 && !wcscmp(word[1], L"--check")) return check();
  if (count != 6) return 2;
  HANDLE handle[5];
  for (int i = 0; i < 5; i++) handle[i] = (HANDLE)(INT_PTR)_wtoi(word[i + 1]);
  gShare = (DlssShare*)MapViewOfFile(handle[0], FILE_MAP_ALL_ACCESS, 0, 0, sizeof(DlssShare));
  if (!gShare || gShare->version != DLSS_SHARE) return 2;
  SetPriorityClass(GetCurrentProcess(), ABOVE_NORMAL_PRIORITY_CLASS);
  gAnswer = handle[2];
  return serve(handle[1], handle[3], handle[4]);
}

int wmain(int count, wchar_t** word) {
  const int code = work(count, word);
  fflush(stdout);
  // Windows cleans up. Closing NVIDIA's part ourselves sometimes crashed (driver 621.40).
  TerminateProcess(GetCurrentProcess(), code);
  return code;
}
