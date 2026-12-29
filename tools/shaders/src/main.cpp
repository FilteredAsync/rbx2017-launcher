// The DLL itself. The client loads "d3d11.dll" by name, so one next to it is
// taken before Windows' own. Everything it asks for is Windows' own all the
// same; only the game's first device is listened to (calls.cpp), and only
// when the launcher asked for it (settings.cpp).
#include "radonfx.h"
#include <intrin.h>

static HMODULE gReal;
static void loadReal();

// Windows' own functions, for whoever finds this DLL under that name. Windows'
// DLL is loaded with the first of them, not while this one is still loading.
#define PASS_ON(name)                       \
  static FARPROC p##name;                   \
  extern "C" __declspec(naked) void on##name() { \
    __asm { cmp dword ptr [p##name], 0 }    \
    __asm { jne go }                        \
    __asm { call loadReal }                 \
    __asm { go: jmp dword ptr [p##name] }   \
  }
#define PASSED_ON(X)                                                                                                       \
  X(CreateDirect3D11DeviceFromDXGIDevice) X(CreateDirect3D11SurfaceFromDXGISurface) X(D3D11CoreCreateDevice)               \
  X(D3D11CoreCreateLayeredDevice) X(D3D11CoreGetLayeredDeviceSize) X(D3D11CoreRegisterLayers) X(D3D11CreateDeviceAndSwapChain) \
  X(D3D11On12CreateDevice) X(D3DPerformance_BeginEvent) X(D3DPerformance_EndEvent) X(D3DPerformance_GetStatus)             \
  X(D3DPerformance_SetMarker) X(EnableFeatureLevelUpgrade) X(OpenAdapter10) X(OpenAdapter10_2)
PASSED_ON(PASS_ON)

static void loadReal() {
  if (gReal) return;
  wchar_t path[MAX_PATH + 16];
  UINT length = GetSystemDirectoryW(path, MAX_PATH);
  if (!length || length > MAX_PATH) return;
  wcscat_s(path, L"\\d3d11.dll");
  HMODULE real = LoadLibraryW(path);
  if (!real) return;
#define FIND(name) p##name = GetProcAddress(real, #name);
  PASSED_ON(FIND)
  gReal = real;
}

extern "C" HRESULT WINAPI onD3D11CreateDevice(IDXGIAdapter* adapter, D3D_DRIVER_TYPE type, HMODULE software, UINT flags, const D3D_FEATURE_LEVEL* levels, UINT count, UINT version,
                                              ID3D11Device** device, D3D_FEATURE_LEVEL* level, ID3D11DeviceContext** context) {
  loadReal();
  const auto create = gReal ? (PFN_D3D11_CREATE_DEVICE)GetProcAddress(gReal, "D3D11CreateDevice") : nullptr;
  if (!create) return E_FAIL;
#ifdef RADONFX_TESTS
  if (IDXGIAdapter* card = testCard()) { adapter = card; type = D3D_DRIVER_TYPE_UNKNOWN; }
#endif
  HRESULT result = create(adapter, type, software, flags, levels, count, version, device, level, context);
  if (FAILED(result) || !device || !*device || !context || !*context) return result;
  static const bool wanted = settingsStart();
  // Windows' software drawing is what the client tries out first or last: never worth it.
  if (!wanted || type == D3D_DRIVER_TYPE_WARP || type == D3D_DRIVER_TYPE_REFERENCE) return result;
  // Some other part of the process may ask for a device too: only the game's counts.
  HMODULE caller = nullptr;
  GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, (LPCSTR)_ReturnAddress(), &caller);
  if (caller != GetModuleHandleA(nullptr)) return result;
  if ((*device)->GetFeatureLevel() < D3D_FEATURE_LEVEL_11_0) settingsCard(*device, "card");
  else hook(*device, *context);
  return result;
}

BOOL WINAPI DllMain(HINSTANCE self, DWORD why, void*) {
  if (why != DLL_PROCESS_ATTACH) return TRUE;
  DisableThreadLibraryCalls(self);
#ifdef RADONFX_TESTS
  testStart();
#endif
  return TRUE;
}
