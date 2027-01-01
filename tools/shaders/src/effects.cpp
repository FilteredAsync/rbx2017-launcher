// Players' own effects: HLSL text with one function,
//   float3 effect(float2 uv)
// that gives the new color of a point. Around it goes effecthead.hlsl: what it
// can ask for is the picture, how far away things are and which way they face
// (not in the fog or the dark, hide.hlsl), the time and its own sliders. Nothing
// else is bound, and it cannot include other files.
//
// Compiling happens on a thread of its own, so the game goes on meanwhile. One
// that does not compile, takes too long to or is too slow is left out, and the
// status file says why.
#include "radonfx.h"
#include <atomic>
#include <d3dcompiler.h>
#include <memory>
#include <string.h>
#include "effecthead.inc"

static const size_t MOST_TEXT = 64 << 10, MOST_EFFECTS = 8;
static const DWORD COMPILE_TIME = 10000;
static const double SLOW = 20; // milliseconds on the card

static pD3DCompile compiler() {
  static pD3DCompile found;
  static bool looked;
  if (looked) return found;
  looked = true;
  for (const wchar_t* name : { L"\\d3dcompiler_47.dll", L"\\d3dcompiler_43.dll" }) {
    wchar_t path[MAX_PATH + 32];
    UINT length = GetSystemDirectoryW(path, MAX_PATH);
    if (!length || length > MAX_PATH) continue;
    wcscat_s(path, name);
    if (HMODULE library = LoadLibraryW(path)) if ((found = (pD3DCompile)GetProcAddress(library, "D3DCompile"))) break;
  }
  return found;
}

static bool readText(const wchar_t* file, std::string& out, size_t most) {
  HANDLE handle = CreateFileW(file, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0, nullptr);
  if (handle == INVALID_HANDLE_VALUE) return false;
  LARGE_INTEGER size = {};
  GetFileSizeEx(handle, &size);
  DWORD got = 0;
  bool ok = size.QuadPart <= (LONGLONG)most;
  if (ok) {
    out.resize((size_t)size.QuadPart);
    ok = out.empty() || (ReadFile(handle, &out[0], (DWORD)out.size(), &got, nullptr) && got == out.size());
  }
  CloseHandle(handle);
  if (ok && out.compare(0, 3, "\xEF\xBB\xBF") == 0) out.erase(0, 3);
  return ok;
}

// Empty: it worked.
static std::string compile(const std::string& text, std::vector<uint8_t>& code) {
  pD3DCompile compile = compiler();
  if (!compile) return "This PC has no shader compiler (d3dcompiler_47.dll).";
  std::string all = std::string(kEffectHead) + "\n#line 1\n" + text;
  ID3DBlob *made = nullptr, *errors = nullptr;
  HRESULT result = compile(all.data(), all.size(), "effect", nullptr, nullptr /* no includes */, "RadonMain", "cs_5_0", D3DCOMPILE_OPTIMIZATION_LEVEL2, 0, &made, &errors);
  std::string problem;
  if (SUCCEEDED(result) && made) code.assign((uint8_t*)made->GetBufferPointer(), (uint8_t*)made->GetBufferPointer() + made->GetBufferSize());
  else {
    problem = errors ? std::string((const char*)errors->GetBufferPointer(), errors->GetBufferSize()) : "It does not compile.";
    problem = problem.c_str(); // up to its end mark
    // The first complaint is the one that helps.
    size_t at = problem.find("error");
    if (at != std::string::npos) {
      size_t line = problem.rfind('\n', at);
      problem.erase(0, line == std::string::npos ? 0 : line + 1);
      problem.erase(std::min(problem.find('\n'), problem.size()));
    }
    // "...\effect(12,5-9): error X3004: ..."
    size_t name = problem.find("effect(");
    if (name != std::string::npos) problem.erase(0, name + 6);
    if (problem.size() > 300) problem.resize(300);
    for (char& c : problem) if ((unsigned char)c < 32) c = ' ';
  }
  drop(made);
  drop(errors);
  return problem;
}

// For the launcher, when an effect is brought in (Launcher/shaders.js): 0 is good.
extern "C" int __stdcall CheckEffect(const wchar_t* file, char* message, int size) {
  std::string text, problem;
  std::vector<uint8_t> code;
  problem = readText(file, text, MOST_TEXT) ? compile(text, code) : "The file cannot be read.";
  if (message && size > 0) strncpy_s(message, size, problem.c_str(), _TRUNCATE);
  return problem.empty() ? 0 : 1;
}

struct Job {
  std::string text, problem;
  std::vector<uint8_t> code;
  std::atomic<bool> done{ false };
};
static DWORD WINAPI work(void* data) {
  std::unique_ptr<std::shared_ptr<Job>> job((std::shared_ptr<Job>*)data);
  (*job)->problem = compile((*job)->text, (*job)->code);
  (*job)->done = true;
  return 0;
}

struct Own {
  EffectWish wish;
  FILETIME changed = {};
  std::string problem;
  bool waiting = false;
  DWORD since = 0;
  std::shared_ptr<Job> job;
  std::vector<uint8_t> bytes;
  ID3D11ComputeShader* code = nullptr;
  double sum = 0;
  int timed = 0;
};
static std::vector<Own> gOwn;

bool CardTimer::start(int what) {
  if (!whole) {
    D3D11_QUERY_DESC query = { D3D11_QUERY_TIMESTAMP_DISJOINT, 0 };
    gDevice->CreateQuery(&query, &whole);
    query.Query = D3D11_QUERY_TIMESTAMP;
    gDevice->CreateQuery(&query, &from);
    gDevice->CreateQuery(&query, &to);
  }
  if (!(whole && from && to)) return false;
  gContext->Begin(whole);
  gContext->End(from);
  of = what;
  return true;
}
void CardTimer::stop() { gContext->End(to); gContext->End(whole); }
int CardTimer::ready(double& ms) {
  D3D11_QUERY_DATA_TIMESTAMP_DISJOINT all;
  UINT64 first, last;
  // On AMD's cards each of them can be there before the others.
  auto there = [](ID3D11Query* query, void* data, UINT size) { return gContext->GetData(query, data, size, D3D11_ASYNC_GETDATA_DONOTFLUSH) == S_OK; };
  if (of < 0 || !there(to, &last, 8) || !there(from, &first, 8) || !there(whole, &all, sizeof all)) return -1;
  const int what = of;
  of = -1;
  if (all.Disjoint || last < first) return -1;
  ms = (last - first) * 1000.0 / all.Frequency;
  return what;
}
void CardTimer::free() { drop(whole); drop(from); drop(to); of = -1; }
static CardTimer gTimers[4];
static ID3D11Buffer* gSliders;
static unsigned gNext;

static FILETIME changedAt(const std::string& file) {
  WIN32_FILE_ATTRIBUTE_DATA data = {};
  GetFileAttributesExW(wide(file).c_str(), GetFileExInfoStandard, &data);
  return data.ftLastWriteTime;
}

void effectsSet(const std::vector<EffectWish>& wishes) {
  std::vector<Own> next;
  for (const EffectWish& wish : wishes) {
    if (next.size() == MOST_EFFECTS) break;
    FILETIME changed = changedAt(wish.file);
    Own own;
    for (Own& old : gOwn) if (old.wish.file == wish.file && !CompareFileTime(&old.changed, &changed)) {
      own = std::move(old);
      old = Own();
      own.sum = own.timed = 0;
      break;
    }
    if (own.wish.file.empty()) {
      own.job = std::make_shared<Job>();
      if (!readText(wide(wish.file).c_str(), own.job->text, MOST_TEXT)) own.problem = "The file cannot be read.";
      else {
        own.waiting = true;
        own.since = GetTickCount();
        auto* data = new std::shared_ptr<Job>(own.job);
        HANDLE thread = CreateThread(nullptr, 8 << 20, work, data, 0, nullptr);
        if (thread) { SetThreadPriority(thread, THREAD_PRIORITY_BELOW_NORMAL); CloseHandle(thread); }
        else { delete data; own.waiting = false; own.problem = "It could not be compiled."; }
      }
    }
    own.wish = wish;
    own.changed = changed;
    next.push_back(std::move(own));
  }
  for (Own& old : gOwn) drop(old.code);
  for (CardTimer& timer : gTimers) timer.of = -1;
  gOwn = std::move(next);
}

void effectsFree() {
  for (Own& own : gOwn) drop(own.code);
  for (CardTimer& timer : gTimers) timer.free();
  drop(gSliders);
}

static void look() {
  for (Own& own : gOwn) {
    if (own.waiting) {
      if (own.job->done) {
        own.waiting = false;
        own.problem = own.job->problem;
        own.bytes = std::move(own.job->code);
        own.job.reset();
        settingsChanged();
      } else if (GetTickCount() - own.since > COMPILE_TIME) {
        own.waiting = false; // its thread ends when it ends
        own.job.reset();
        own.problem = "It takes too long to compile.";
        settingsChanged();
      }
    }
    if (!own.code && own.problem.empty() && !own.bytes.empty() && FAILED(gDevice->CreateComputeShader(own.bytes.data(), own.bytes.size(), nullptr, &own.code))) {
      own.problem = "This graphics card cannot run it.";
      settingsChanged();
    }
  }
  for (CardTimer& timer : gTimers) {
    double ms;
    const int of = timer.ready(ms);
    if (of < 0 || of >= (int)gOwn.size()) continue;
    Own& own = gOwn[of];
    own.sum += ms;
    if (++own.timed < 40) continue;
    if (own.sum / own.timed > SLOW) {
      drop(own.code);
      own.problem = "It is too slow on this graphics card.";
      settingsChanged();
    }
    own.sum = own.timed = 0;
  }
}

void effectsRun(Tex*& picture, Tex*& other) {
  if (gOwn.empty()) return;
  look();
  if (std::none_of(gOwn.begin(), gOwn.end(), [](const Own& own) { return own.code; }) || !effectSight()) return;
  if (!gSliders) {
    D3D11_BUFFER_DESC desc = { 32, D3D11_USAGE_DEFAULT, D3D11_BIND_CONSTANT_BUFFER, 0, 0, 0 };
    if (FAILED(gDevice->CreateBuffer(&desc, nullptr, &gSliders))) return;
  }
  ID3D11Buffer* block = nullptr;
  gContext->CSGetConstantBuffers(0, 1, &block);
  ID3D11Buffer* facts = effectFacts();
  int timing = (int)(gNext++ % gOwn.size()), index = -1;
  for (Own& own : gOwn) {
    index++;
    if (!own.code || !facts) continue;
    gContext->UpdateSubresource(gSliders, 0, nullptr, own.wish.sliders, 0, 0);
    ID3D11Buffer* buffers[2] = { facts, gSliders };
    gContext->CSSetConstantBuffers(0, 2, buffers);
    CardTimer* timer = nullptr;
    if (index == timing) for (CardTimer& free : gTimers) if (free.of < 0) { if (free.start(index)) timer = &free; break; }
    runEffect(own.code, *picture, *other);
    if (timer) timer->stop();
    std::swap(picture, other);
    tick("own effect");
  }
  gContext->CSSetConstantBuffers(0, 1, &block);
  drop(block);
}

void effectsStatus(std::string& out) {
  for (Own& own : gOwn) {
    out += "effect=" + own.wish.file.substr(own.wish.file.find_last_of("\\/") + 1) + " ";
    out += (own.waiting ? std::string("wait") : own.problem.empty() ? std::string("ok") : own.problem) + "\n";
  }
}
