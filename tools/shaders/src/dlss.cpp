// NVIDIA's DLSS at full size (DLAA) in place of our own smooth edges. DLSS is
// for 64-bit programs only, so a helper (../dlss/helper.cpp) runs it, and the
// two share the pictures on the graphics card.
//
// DLSS puts many frames together, so for it the game draws the world a part of
// a pixel to the side, elsewhere each frame (dlssShake), and is told where
// every point was the frame before (hlsl/motion.hlsl, moves.cpp).
//
// The helper only ever gets pictures. When it is slow, hangs or ends, the game
// goes on without it.
#include "radonfx.h"
#include <d3d11_4.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <wincrypt.h>
#include "helper.inc"

static const DWORD SLOW_MS = 40;   // a frame is not waited for any longer
static const DWORD HANGS_MS = 3000;
static const DWORD NEWS_MS = 15000; // the first start reads 70 MB and starts the card's part

static std::wstring gHelper; // "" when it is not wanted
static uint32_t gModel;
static const char* gWrong;   // why it does not work, "" when it does
static char gSaid[16];
static int gStarts;

static HANDLE gProcess, gMemory, gAsk, gAnswer, gFenceHandle;
static DlssShare* gShare;
static ID3D11Fence* gFence;
static ID3D11DeviceContext4* gQueue;
static DWORD gSince;      // when it was asked for what it has not answered yet
static bool gSetReady, gGood, gLate;
static DlssPictures gPictures;
static UINT gFrames;      // of the game, with it
static UINT gSentAt;
static float gShakeNow[2]; // in pixels
#ifdef RADONFX_TESTS
static LARGE_INTEGER gTestAsked;
#endif

static void wrong(const char* problem) {
  strncpy_s(gSaid, problem, _TRUNCATE);
  gWrong = gSaid;
  note("dlss: %s (%08x)", problem, gShare ? gShare->code : 0);
  settingsChanged();
}

static void shut(HANDLE& handle) { if (handle) CloseHandle(handle); handle = nullptr; }
static void freeSet() {
  for (Tex* t : { &gPictures.color, &gPictures.depth, &gPictures.motion, &gPictures.fresh, &gPictures.out }) t->free();
  gSetReady = gGood = false;
}
static void stop(bool now) {
  if (gProcess) {
    if (now) TerminateProcess(gProcess, 1);
    else if (gShare) { gShare->end = 1; SetEvent(gAsk); }
  }
  freeSet();
  if (gShare) UnmapViewOfFile(gShare);
  gShare = nullptr;
  drop(gFence);
  drop(gQueue);
  for (HANDLE* handle : { &gProcess, &gMemory, &gAsk, &gAnswer, &gFenceHandle }) shut(*handle);
  gLate = false;
}

// Only the helper this DLL was built with (build.py), and nobody changes the
// file between the look and the start: file stays open.
static bool ours(HANDLE file) {
  HCRYPTPROV provider = 0;
  HCRYPTHASH hash = 0;
  BYTE out[32] = {}, part[65536];
  DWORD size = sizeof out, got = 0;
  bool ok = CryptAcquireContextW(&provider, nullptr, nullptr, PROV_RSA_AES, CRYPT_VERIFYCONTEXT) && CryptCreateHash(provider, CALG_SHA_256, 0, 0, &hash);
  while (ok && ReadFile(file, part, sizeof part, &got, nullptr) && got) ok = CryptHashData(hash, part, got, 0) != FALSE;
  ok = ok && CryptGetHashParam(hash, HP_HASHVAL, out, &size, 0) && !memcmp(out, kHelper, sizeof out);
  if (hash) CryptDestroyHash(hash);
  if (provider) CryptReleaseContext(provider, 0);
  return ok;
}

static bool launch(HANDLE game) {
  HANDLE give[5] = { gMemory, gAsk, gAnswer, gFenceHandle, game };
  std::wstring line = L"\"" + gHelper + L"\"";
  for (HANDLE handle : give) line += L" " + std::to_wstring((int)(INT_PTR)handle);
  SIZE_T size = 0;
  InitializeProcThreadAttributeList(nullptr, 1, 0, &size);
  std::vector<char> room(size);
  STARTUPINFOEXW start = {};
  start.StartupInfo.cb = sizeof start;
  start.lpAttributeList = (LPPROC_THREAD_ATTRIBUTE_LIST)room.data();
  PROCESS_INFORMATION made = {};
  if (!InitializeProcThreadAttributeList(start.lpAttributeList, 1, 0, &size)) return false;
  // Just these: the game may have others that a new program would get.
  bool ok = UpdateProcThreadAttribute(start.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, give, sizeof give, nullptr, nullptr)
    && CreateProcessW(gHelper.c_str(), &line[0], nullptr, nullptr, TRUE, EXTENDED_STARTUPINFO_PRESENT, nullptr, gHelper.substr(0, gHelper.find_last_of(L'\\')).c_str(), &start.StartupInfo, &made);
  DeleteProcThreadAttributeList(start.lpAttributeList);
  for (HANDLE handle : { gMemory, gAsk, gAnswer, gFenceHandle }) SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0);
  if (ok) { CloseHandle(made.hThread); gProcess = made.hProcess; }
  return ok;
}

static void begin() {
  gStarts++;
  IDXGIDevice* made = nullptr;
  IDXGIAdapter* adapter = nullptr;
  DXGI_ADAPTER_DESC card = {};
  if (SUCCEEDED(gDevice->QueryInterface(&made)) && SUCCEEDED(made->GetAdapter(&adapter))) adapter->GetDesc(&card);
  drop(adapter);
  drop(made);
  if (card.VendorId != 0x10de) return wrong("card");
  HANDLE file = CreateFileW(gHelper.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, 0, nullptr);
  if (file == INVALID_HANDLE_VALUE) return wrong("file");
  if (!ours(file)) { CloseHandle(file); return wrong("file"); }

  SECURITY_ATTRIBUTES given = { sizeof given, nullptr, TRUE };
  ID3D11Device5* device = nullptr;
  gMemory = CreateFileMappingW(INVALID_HANDLE_VALUE, &given, PAGE_READWRITE, 0, sizeof(DlssShare), nullptr);
  gAsk = CreateEventW(&given, FALSE, FALSE, nullptr);
  gAnswer = CreateEventW(&given, FALSE, FALSE, nullptr);
  gShare = gMemory ? (DlssShare*)MapViewOfFile(gMemory, FILE_MAP_ALL_ACCESS, 0, 0, sizeof(DlssShare)) : nullptr;
  HANDLE game = nullptr;
  bool ok = gShare && gAsk && gAnswer
    && DuplicateHandle(GetCurrentProcess(), GetCurrentProcess(), GetCurrentProcess(), &game, SYNCHRONIZE, TRUE, 0)
    && SUCCEEDED(gDevice->QueryInterface(&device)) && SUCCEEDED(gContext->QueryInterface(&gQueue))
    && SUCCEEDED(device->CreateFence(0, D3D11_FENCE_FLAG_SHARED, __uuidof(ID3D11Fence), (void**)&gFence))
    && SUCCEEDED(gFence->CreateSharedHandle(&given, GENERIC_ALL, nullptr, &gFenceHandle));
  drop(device);
  if (ok) {
    gShare->version = DLSS_SHARE;
    gShare->cardLow = card.AdapterLuid.LowPart;
    gShare->cardHigh = card.AdapterLuid.HighPart;
    ok = launch(game);
  }
  shut(game);
  CloseHandle(file);
  gSince = GetTickCount();
  if (!ok) { stop(true); wrong("start"); }
}

void dlssSet(const std::string& helper, bool newer) {
  std::wstring next = wide(helper);
  const uint32_t model = newer ? 13 : 11; // NVIDIA's letters M (DLSS 4.5) and K (DLSS 4), its choice for full size
  if (next == gHelper && model == gModel) return;
  gHelper = next;
  gModel = model;
  gStarts = 0;
  gWrong = nullptr;
  gInside = true;
  stop(false);
  gInside = false;
}
bool dlssWanted() { return !gHelper.empty(); }
bool dlssOn() { return gGood; }
void dlssStatus(std::string& out) {
  if (gHelper.empty()) return;
  out += std::string("dlss=") + (gWrong ? gWrong : gSetReady ? "ok" : "wait") + "\n";
}
void dlssForgetDevice() { stop(true); gStarts = 0; }

// Textures both programs can open.
static bool sharedTex(Tex& tex, uint32_t& handle, DXGI_FORMAT format) {
  IDXGIResource* resource = nullptr;
  HANDLE out = nullptr;
  bool ok = tex.make(gFrame.width, gFrame.height, format, D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_UNORDERED_ACCESS, 1, D3D11_RESOURCE_MISC_SHARED)
    && SUCCEEDED(tex.t->QueryInterface(&resource)) && SUCCEEDED(resource->GetSharedHandle(&out));
  drop(resource);
  handle = (uint32_t)(UINT_PTR)out;
  return ok;
}
static void newSet() {
  freeSet();
  bool ok = sharedTex(gPictures.color, gShare->picture[DlssColor], DXGI_FORMAT_R8G8B8A8_UNORM) && sharedTex(gPictures.depth, gShare->picture[DlssDepth], DXGI_FORMAT_R32_FLOAT)
    && sharedTex(gPictures.motion, gShare->picture[DlssMotion], DXGI_FORMAT_R16G16_FLOAT) && sharedTex(gPictures.fresh, gShare->picture[DlssFresh], DXGI_FORMAT_R8_UNORM)
    && sharedTex(gPictures.out, gShare->picture[DlssOut], DXGI_FORMAT_R8G8B8A8_UNORM);
  if (!ok) { stop(false); return wrong("memory"); }
  gContext->Flush();
  gShare->width = gFrame.width;
  gShare->height = gFrame.height;
  gShare->preset = gModel;
#ifdef RADONFX_TESTS
  if (const char* preset = getenv("RADONFX_PRESET")) gShare->preset = atoi(preset);
#endif
  MemoryBarrier();
  gShare->set++;
  gSince = GetTickCount();
  SetEvent(gAsk);
}

// Every part of a pixel gets its turn.
static float part(unsigned i, unsigned base) {
  float f = 1, out = 0;
  for (; i; i /= base) { f /= base; out += f * (i % base); }
  return out;
}

// The game starts a new picture of the world: is DLSS there for it?
void dlssNewFrame() {
  gGood = false;
  if (gHelper.empty() || gWrong) return;
  if (!gProcess) {
    begin();
    return;
  }
  const DWORD waited = GetTickCount() - gSince;
  const bool ended = WaitForSingleObject(gProcess, 0) == WAIT_OBJECT_0;
  if (gShare->state == DlssFailed) {
    char problem[16];
    strncpy_s(problem, (const char*)gShare->problem, _TRUNCATE);
    stop(false);
    return wrong(problem);
  }
  const bool asked = gShare->made != gShare->set || gLate;
  if (ended || (asked && gShare->state == DlssReady && waited > HANGS_MS) || (gShare->state == DlssStarting && waited > NEWS_MS)) {
    note("dlss: the helper %s", ended ? "ended" : "hangs");
    stop(true);
    if (gStarts > 2) wrong("run");
    return;
  }
  if (gShare->state != DlssReady) return;
  if (gLate) {
    if (gShare->answer != gShare->frame) return;
    ResetEvent(gAnswer);
    gLate = false;
  }
  if (gShare->made != gShare->set) return;
  if (!gPictures.color.t || gPictures.color.w != gFrame.width || gPictures.color.h != gFrame.height) return newSet();
  if (!gSetReady) {
    gSetReady = true;
    note("dlss: ready at %ux%u", gFrame.width, gFrame.height);
    settingsChanged();
  }
  gGood = true;
  gFrames++;
  const unsigned turn = gFrames % 32 + 1;
  gShakeNow[0] = part(turn, 2) - 0.5f;
  gShakeNow[1] = part(turn, 3) - 0.5f;
}

DlssPictures& dlssPictures() { return gPictures; }
const float* dlssShaken() { return gShakeNow; }
void dlssShake(GameBlock& block) {
  if (!gGood) return;
  const float x = 2 * gShakeNow[0] / gFrame.width, y = -2 * gShakeNow[1] / gFrame.height;
  for (int i = 0; i < 4; i++) {
    block.view[0][i] += x * block.view[3][i];
    block.view[1][i] += y * block.view[3][i];
  }
}

#ifdef RADONFX_TESTS
// How long the game stood still for the answer.
static void testWait() {
  static std::vector<float> times;
  static DWORD said;
  LARGE_INTEGER now, rate;
  QueryPerformanceCounter(&now);
  QueryPerformanceFrequency(&rate);
  times.push_back((now.QuadPart - gTestAsked.QuadPart) * 1000.f / rate.QuadPart);
  if (times.size() < 300 || GetTickCount() - said < 1000) return;
  said = GetTickCount();
  std::sort(times.begin(), times.end());
  note("dlss: %u frames, %u MB on the card, waited %.3f ms (99%%: %.3f, most %.3f)", (unsigned)times.size(), gShare->memory, times[times.size() / 2], times[times.size() * 99 / 100], times.back());
  times.clear();
}
#endif

// The pictures are filled in: over to the helper and back. false: not this time.
bool dlssRun(bool cut) {
  static LARGE_INTEGER last, rate;
  LARGE_INTEGER now;
  QueryPerformanceCounter(&now);
  if (!rate.QuadPart) QueryPerformanceFrequency(&rate);
  gShare->ms = std::min(100.f, (now.QuadPart - last.QuadPart) * 1000.f / rate.QuadPart);
  last = now;
  gShare->jitter[0] = gShakeNow[0];
  gShare->jitter[1] = gShakeNow[1];
  gShare->reset = cut || gSentAt + 1 != gFrames;
  gSentAt = gFrames;
  const uint32_t frame = gShare->frame + 1;
  gQueue->Signal(gFence, (UINT64)frame * 2);
  gContext->Flush();
  MemoryBarrier();
  gShare->frame = frame;
  gSince = GetTickCount();
#ifdef RADONFX_TESTS
  QueryPerformanceCounter(&gTestAsked);
#endif
  SetEvent(gAsk);
  const HANDLE either[2] = { gAnswer, gProcess };
#ifdef RADONFX_TESTS
  struct Watch { ~Watch() { testWait(); } } watch;
#endif
  if (WaitForMultipleObjects(2, either, FALSE, SLOW_MS) != WAIT_OBJECT_0 || gShare->answer != frame) {
    note("dlss: no answer for frame %u", frame);
    gLate = true;
    gGood = false;
    return false;
  }
  gQueue->Wait(gFence, (UINT64)frame * 2 + 1);
  return true;
}
