// NVIDIA's DLSS, as far as the helper needs it. The names and numbers are the
// ones of NVIDIA's public interface; the text is ours, nothing is copied.
//
// The graphics driver brings the part that starts DLSS (_nvngx.dll) and checks
// that nvngx_dlss.dll is really NVIDIA's. We never look for either anywhere
// else than where we are told.
#pragma once
#include <windows.h>
#include <d3d11.h>
#include <string>

typedef unsigned NgxResult;
static const NgxResult NGX_OK = 1;

struct ID3D12Resource;
struct NgxValues { // the order matters: it is the table of functions
  virtual void Set(const char* name, unsigned long long value) = 0;
  virtual void Set(const char* name, float value) = 0;
  virtual void Set(const char* name, double value) = 0;
  virtual void Set(const char* name, unsigned value) = 0;
  virtual void Set(const char* name, int value) = 0;
  virtual void Set(const char* name, ID3D11Resource* value) = 0;
  virtual void Set(const char* name, ID3D12Resource* value) = 0;
  virtual void Set(const char* name, void* value) = 0;
  virtual NgxResult Get(const char* name, unsigned long long* value) const = 0;
  virtual NgxResult Get(const char* name, float* value) const = 0;
  virtual NgxResult Get(const char* name, double* value) const = 0;
  virtual NgxResult Get(const char* name, unsigned* value) const = 0;
  virtual NgxResult Get(const char* name, int* value) const = 0;
  virtual NgxResult Get(const char* name, ID3D11Resource** value) const = 0;
  virtual NgxResult Get(const char* name, ID3D12Resource** value) const = 0;
  virtual NgxResult Get(const char* name, void** value) const = 0;
  virtual void Reset() = 0;
};

struct NgxPlaces { const wchar_t* const* path; unsigned count; };
typedef void(__cdecl* NgxLog)(const char* text, int level, int part);
struct NgxCommon {
  NgxPlaces places;
  void* internal;
  struct { NgxLog log; int least; bool only; } logging;
};
struct NgxHandle;

// How the picture is made of what we give (DLSS.Feature.Create.Flags).
enum NgxFlags { NgxMotionLowRes = 2, NgxMotionJittered = 4, NgxDepthInverted = 8, NgxAutoExposure = 64 };
enum NgxQuality { NgxPerformance = 0, NgxBalanced = 1, NgxQualityMode = 2, NgxUltraPerformance = 3, NgxDlaa = 5 };

class Ngx {
  HMODULE core = nullptr;
  ID3D11Device* device = nullptr;
  NgxValues* values = nullptr;
  NgxHandle* feature = nullptr;
  template <class F> F find(const char* name) { return core ? (F)GetProcAddress(core, name) : nullptr; }

public:
  std::string problem;
  NgxResult last = NGX_OK;

  // folder: where nvngx_dlss.dll is; data: where the driver may write.
  bool start(ID3D11Device* on, const wchar_t* folder, const wchar_t* data, NgxLog log = nullptr) {
    wchar_t path[MAX_PATH + 32] = L"";
    DWORD size = MAX_PATH * sizeof(wchar_t);
    if (RegGetValueW(HKEY_LOCAL_MACHINE, L"SYSTEM\\CurrentControlSet\\Services\\nvlddmkm\\NGXCore", L"NGXPath", RRF_RT_REG_SZ, nullptr, path, &size)) { problem = "driver"; return false; }
    wcscat_s(path, L"\\_nvngx.dll");
    core = LoadLibraryExW(path, nullptr, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
    auto init = find<NgxResult(__cdecl*)(const char*, int, const char*, const wchar_t*, ID3D11Device*, int, const NgxCommon*)>("NVSDK_NGX_D3D11_Init_ProjectID");
    auto able = find<NgxResult(__cdecl*)(NgxValues**)>("NVSDK_NGX_D3D11_GetCapabilityParameters");
    if (!init || !able) { problem = "driver"; return false; }
    device = on;
    const wchar_t* places[] = { folder };
    NgxCommon common = { { places, 1 }, nullptr, { log, log ? 1 : 0, false } };
    // An ID of our own, for programs NVIDIA has not given a number.
    last = init("6c0f3f0e-3d0b-4c52-9a52-7261646f6e33", 0, "1.0", data, device, 0x15, &common);
    if (last != NGX_OK) { problem = "start"; return false; }
    last = able(&values);
    int can = 0;
    if (last != NGX_OK || !values || values->Get("SuperSampling.Available", &can) != NGX_OK || !can) {
      int old = 0;
      if (values) { values->Get("SuperSampling.NeedsUpdatedDriver", &old); values->Get("SuperSampling.FeatureInitResult", (int*)&last); }
      problem = old ? "driver" : "card";
      return false;
    }
    return true;
  }

  bool create(ID3D11DeviceContext* context, UINT width, UINT height, UINT outWidth, UINT outHeight, int quality, int preset, int flags) {
    release();
    auto make = find<NgxResult(__cdecl*)(ID3D11DeviceContext*, int, NgxValues*, NgxHandle**)>("NVSDK_NGX_D3D11_CreateFeature");
    if (!values || !make) return false;
    values->Set("Width", width);
    values->Set("Height", height);
    values->Set("OutWidth", outWidth);
    values->Set("OutHeight", outHeight);
    values->Set("PerfQualityValue", quality);
    values->Set("DLSS.Feature.Create.Flags", flags);
    values->Set("DLSS.Enable.Output.Subrects", 0);
    for (const char* name : { "DLSS.Hint.Render.Preset.DLAA", "DLSS.Hint.Render.Preset.Quality", "DLSS.Hint.Render.Preset.Balanced", "DLSS.Hint.Render.Preset.Performance", "DLSS.Hint.Render.Preset.UltraPerformance" })
      values->Set(name, (unsigned)preset);
    last = make(context, 1, values, &feature);
    if (last != NGX_OK) feature = nullptr;
    return feature != nullptr;
  }

  struct Frame {
    ID3D11Resource *color, *depth, *motion, *out, *fresh; // fresh: 1 where only the new picture counts, may be null
    UINT width, height;
    float jitter[2], scale[2];
    bool reset;
    float ms;
  };
  bool run(ID3D11DeviceContext* context, const Frame& f) {
    auto evaluate = find<NgxResult(__cdecl*)(ID3D11DeviceContext*, const NgxHandle*, const NgxValues*, void*)>("NVSDK_NGX_D3D11_EvaluateFeature");
    if (!feature || !evaluate) return false;
    values->Set("Color", f.color);
    values->Set("Output", f.out);
    values->Set("Depth", f.depth);
    values->Set("MotionVectors", f.motion);
    values->Set("DLSS.Input.Bias.Current.Color.Mask", f.fresh);
    values->Set("Jitter.Offset.X", f.jitter[0]);
    values->Set("Jitter.Offset.Y", f.jitter[1]);
    values->Set("MV.Scale.X", f.scale[0]);
    values->Set("MV.Scale.Y", f.scale[1]);
    values->Set("Reset", f.reset ? 1 : 0);
    values->Set("DLSS.Render.Subrect.Dimensions.Width", f.width);
    values->Set("DLSS.Render.Subrect.Dimensions.Height", f.height);
    values->Set("DLSS.Pre.Exposure", 1.f);
    values->Set("DLSS.Exposure.Scale", 1.f);
    values->Set("FrameTimeDeltaInMsec", f.ms);
    last = evaluate(context, feature, values, nullptr);
    return last == NGX_OK;
  }

  void release() {
    auto free = find<NgxResult(__cdecl*)(NgxHandle*)>("NVSDK_NGX_D3D11_ReleaseFeature");
    if (feature && free) free(feature);
    feature = nullptr;
  }
};
