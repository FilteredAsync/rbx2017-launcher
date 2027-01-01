// Shader packs: whole passes of ours in one signed file (pack.js makes them,
// Launcher/shaderpack.js has the format). A pack builds on a level: its passes
// take the place of the level's or come after one of them, and can have
// pictures of their own to draw into.
//
// Only what is signed with our key is looked at, and there is nothing in it but
// numbers, names and compiled compute shaders, which this only hands to the
// graphics card. Loading happens on a thread of its own. Whatever goes wrong,
// the level it builds on is drawn instead and the status file says why.
#include "radonfx.h"
#include <atomic>
#include <bcrypt.h>
#include <memory>
#include <stdlib.h>
#include <string.h>
#include "packkey.inc"

extern "C" __declspec(dllexport) const char kPacksMark[] = "RADON PACK 1"; // for the launcher: this DLL knows them

static const char MAGIC[] = "RADONFX1";
static const int API = 1; // what a pack finds here: the block in common.hlsli, the names in passes.cpp
static const size_t MOST_FILE = 4 << 20, MOST_HEAD = 16 << 10, MOST_CODE = 512 << 10, MOST_PASSES = 64, MOST_TARGETS = 12, SIGNED = 8 + 64;
static const DWORD LOAD_TIME = 10000;
static const double SLOW = 100; // milliseconds on the card, the level and the pack: no game is playable like that

struct Target { std::string name; UINT part = 1, w = 0, h = 0; DXGI_FORMAT format = DXGI_FORMAT_UNKNOWN; bool keep = false; };
struct Use { int named = -1, target = -1; bool last = false; }; // a picture of the level's, or one of the pack's
struct Pass { bool instead = false, once = false; int step = 0, code = 0; std::vector<Use> in, out; };
struct Pack {
  std::string name;
  int level = 0;
  std::vector<Target> targets;
  std::vector<Pass> passes;
  std::vector<ID3D11ComputeShader*> codes;
  ~Pack() { for (auto* code : codes) if (code) code->Release(); }
};

// --- the file --------------------------------------------------------------------------------

static bool isOurs(const std::vector<uint8_t>& file) {
  struct { BCRYPT_ECCKEY_BLOB head; uint8_t point[64]; } blob = { { BCRYPT_ECDSA_PUBLIC_P256_MAGIC, 32 } };
  memcpy(blob.point, kPackKey, 64);
  BCRYPT_ALG_HANDLE sha = nullptr, ecdsa = nullptr;
  BCRYPT_HASH_HANDLE hash = nullptr;
  BCRYPT_KEY_HANDLE key = nullptr;
  std::vector<uint8_t> room;
  uint8_t digest[32];
  DWORD size = 0, got = 0;
  bool ok = kHavePackKey && BCryptOpenAlgorithmProvider(&sha, BCRYPT_SHA256_ALGORITHM, nullptr, 0) >= 0
    && BCryptGetProperty(sha, BCRYPT_OBJECT_LENGTH, (PUCHAR)&size, sizeof size, &got, 0) >= 0;
  if (ok) {
    room.resize(size);
    ok = BCryptCreateHash(sha, &hash, room.data(), size, nullptr, 0, 0) >= 0 && BCryptHashData(hash, (PUCHAR)file.data(), 8, 0) >= 0
      && BCryptHashData(hash, (PUCHAR)file.data() + SIGNED, (ULONG)(file.size() - SIGNED), 0) >= 0 && BCryptFinishHash(hash, digest, sizeof digest, 0) >= 0
      && BCryptOpenAlgorithmProvider(&ecdsa, BCRYPT_ECDSA_P256_ALGORITHM, nullptr, 0) >= 0
      && BCryptImportKeyPair(ecdsa, nullptr, BCRYPT_ECCPUBLIC_BLOB, &key, (PUCHAR)&blob, sizeof blob, 0) >= 0
      && BCryptVerifySignature(key, nullptr, digest, sizeof digest, (PUCHAR)file.data() + 8, 64, 0) == 0;
  }
  if (hash) BCryptDestroyHash(hash);
  if (key) BCryptDestroyKey(key);
  if (ecdsa) BCryptCloseAlgorithmProvider(ecdsa, 0);
  if (sha) BCryptCloseAlgorithmProvider(sha, 0);
  return ok;
}

static std::vector<std::string> split(const std::string& text, char at) {
  std::vector<std::string> out;
  if (text.empty()) return out;
  for (size_t from = 0;;) {
    size_t end = text.find(at, from);
    out.push_back(text.substr(from, end - from));
    if (end == std::string::npos) return out;
    from = end + 1;
  }
}

static DXGI_FORMAT formatNamed(const std::string& name) {
  static const struct { const char* name; DXGI_FORMAT format; } all[] = {
    { "r8", DXGI_FORMAT_R8_UNORM }, { "rg8", DXGI_FORMAT_R8G8_UNORM }, { "rgba8", DXGI_FORMAT_R8G8B8A8_UNORM }, { "r16f", DXGI_FORMAT_R16_FLOAT },
    { "rg16f", DXGI_FORMAT_R16G16_FLOAT }, { "rgba16f", DXGI_FORMAT_R16G16B16A16_FLOAT }, { "rg11b10f", DXGI_FORMAT_R11G11B10_FLOAT }, { "r32f", DXGI_FORMAT_R32_FLOAT },
  };
  for (auto& one : all) if (name == one.name) return one.format;
  return DXGI_FORMAT_UNKNOWN;
}

static bool uses(const Pack& pack, const std::string& list, bool out, std::vector<Use>& to) {
  for (std::string name : split(list, ',')) {
    Use use;
    use.last = name.size() > 5 && !name.compare(name.size() - 5, 5, ".last");
    if (use.last) name.resize(name.size() - 5);
    for (size_t i = 0; i < pack.targets.size(); i++) if (pack.targets[i].name == name) use.target = (int)i;
    if (use.target < 0) use.named = pictureNamed(name.c_str());
    if (use.target < 0 && use.named < 0) return false;
    // Into the level's own pictures only their pass draws, but for the finished one.
    if (use.last && (out || use.target < 0 || !pack.targets[use.target].keep)) return false;
    if (out && use.target < 0 && name != "Now") return false;
    to.push_back(use);
  }
  return to.size() <= (out ? 2u : 12u);
}

// Empty: it worked.
static std::string load(const std::wstring& name, ID3D11Device* device, Pack& pack) {
  const std::string broken = "The file is broken.";
  std::vector<uint8_t> file;
  HANDLE handle = CreateFileW(name.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0, nullptr);
  if (handle == INVALID_HANDLE_VALUE) return "The file cannot be read.";
  LARGE_INTEGER size = {};
  DWORD got = 0;
  GetFileSizeEx(handle, &size);
  bool ok = size.QuadPart > (LONGLONG)SIGNED + 4 && size.QuadPart <= (LONGLONG)MOST_FILE;
  if (ok) {
    file.resize((size_t)size.QuadPart);
    ok = ReadFile(handle, file.data(), (DWORD)file.size(), &got, nullptr) && got == file.size();
  }
  CloseHandle(handle);
  if (!ok || memcmp(file.data(), MAGIC, 8)) return broken;
  // From here on it is the copy in memory that was checked.
  if (!isOurs(file)) return "It is damaged or not one of ours.";

  uint32_t length;
  memcpy(&length, &file[SIGNED], 4);
  size_t at = SIGNED + 4;
  if (length > MOST_HEAD || length > file.size() - at) return broken;
  const std::string head((const char*)&file[at], length);
  at += length;
  int api = 0;
  for (const std::string& row : split(head, '\n')) {
    size_t equals = row.find('=');
    if (equals == std::string::npos) continue;
    const std::string key = row.substr(0, equals), value = row.substr(equals + 1);
    const std::vector<std::string> part = split(value, '|');
    if (key == "api") {
      api = atoi(value.c_str());
      if (api > API) return "It needs newer game graphics than this server has.";
    } else if (key == "name") pack.name = value.substr(0, 40);
    else if (key == "base") { for (int i = 1; i < 5; i++) if (value == kLevels[i]) pack.level = i; }
    else if (key == "target") { // Clouds|1/4|rgba16f|keep, or 512x512 for one of its own size
      Target target;
      if (part.size() < 3 || pack.targets.size() == MOST_TARGETS) return broken;
      target.name = part[0];
      target.format = formatNamed(part[2]);
      target.keep = part.size() > 3 && part[3] == "keep";
      if (sscanf(part[1].c_str(), "1/%u", &target.part) != 1 && sscanf(part[1].c_str(), "%ux%u", &target.w, &target.h) != 2) return broken;
      if (target.name.empty() || !target.format || target.part < 1 || target.part > 32 || target.w > 2048 || target.h > 2048 || !target.w != !target.h) return broken;
      pack.targets.push_back(target);
    } else if (key == "pass") { // instead|light||0|Picture,Depth|   after|normal|once|1|Depth|Clouds
      Pass pass;
      if (part.size() < 6 || pack.passes.size() == MOST_PASSES) return broken;
      pass.instead = part[0] == "instead";
      pass.step = stepNamed(part[1].c_str());
      pass.once = part[2] == "once";
      pass.code = atoi(part[3].c_str());
      if (pass.step < 0 || pass.code < 0 || !uses(pack, part[4], false, pass.in) || !uses(pack, part[5], true, pass.out) || pass.instead != pass.out.empty()) return broken;
      pack.passes.push_back(pass);
    } else if (key == "code") {
      const size_t bytes = (size_t)strtoul(value.c_str(), nullptr, 10);
      if (bytes < 32 || bytes > MOST_CODE || bytes > file.size() - at || pack.codes.size() == MOST_PASSES || memcmp(&file[at], "DXBC", 4)) return broken;
      ID3D11ComputeShader* code = nullptr;
      if (FAILED(device->CreateComputeShader(&file[at], bytes, nullptr, &code))) return "This graphics card cannot run it.";
      pack.codes.push_back(code);
      at += bytes;
    }
  }
  if (api < 1 || !pack.level) return broken;
  for (const Pass& pass : pack.passes) if (pass.code >= (int)pack.codes.size()) return broken;
  return "";
}

struct Job {
  std::wstring file;
  ID3D11Device* device = nullptr;
  std::shared_ptr<Pack> pack = std::make_shared<Pack>();
  std::string problem;
  std::atomic<bool> done{ false };
  ~Job() { drop(device); }
};
static DWORD WINAPI work(void* data) {
  std::unique_ptr<std::shared_ptr<Job>> job((std::shared_ptr<Job>*)data);
  (*job)->problem = load((*job)->file, (*job)->device, *(*job)->pack);
  (*job)->done = true;
  return 0;
}

// --- in use ----------------------------------------------------------------------------------

static std::string gWish, gWrong; // the file, and why it is not on
static FILETIME gChanged;
static float gSliders[8];
static std::shared_ptr<Job> gJob;
static DWORD gSince;
static std::shared_ptr<Pack> gPack;
static std::vector<std::array<Tex, 2>> gPictures;
static UINT gWide, gHigh;
static int gTurn;
static bool gOn, gFresh, gLate; // gFresh: the pictures are new, gLate: the level it builds on has no room
static ID3D11Buffer* gBuffer;
static CardTimer gTimers[4], *gTimer;
static double gSum;
static int gTimed;

static void freeTargets() {
  for (auto& pair : gPictures) { pair[0].free(); pair[1].free(); }
  gPictures.clear();
  gWide = gHigh = 0;
}
void packDrop() { freeTargets(); }
static void letGo() {
  freeTargets();
  gJob.reset();
  gPack.reset();
  gOn = gLate = false;
  gSum = gTimed = 0;
  for (CardTimer& timer : gTimers) timer.of = -1;
}
static void wrong(const std::string& why) {
  letGo();
  gWrong = why;
  toast("The shader pack does not work here.");
  note("pack: %s", why.c_str());
  settingsChanged();
}

void packFree() {
  letGo();
  for (CardTimer& timer : gTimers) timer.free();
  drop(gBuffer);
}

void packSet(const std::string& file, const float* sliders) {
  memcpy(gSliders, sliders, sizeof gSliders);
  WIN32_FILE_ATTRIBUTE_DATA data = {};
  if (!file.empty()) GetFileAttributesExW(wide(file).c_str(), GetFileExInfoStandard, &data);
  if (file == gWish && !CompareFileTime(&data.ftLastWriteTime, &gChanged)) return;
  letGo();
  gWish = file;
  gChanged = data.ftLastWriteTime;
  gWrong.clear();
}

static bool makeTargets() {
  const UINT BOTH = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_UNORDERED_ACCESS;
  const float none[4] = {};
  freeTargets();
  gPictures.resize(gPack->targets.size());
  for (size_t i = 0; i < gPictures.size(); i++) {
    const Target& target = gPack->targets[i];
    for (int k = 0; k < (target.keep ? 2 : 1); k++) {
      if (!gPictures[i][k].make(target.w ? target.w : gFrame.width / target.part, target.h ? target.h : gFrame.height / target.part, target.format, BOTH)) return false;
      gContext->ClearUnorderedAccessViewFloat(gPictures[i][k].u, none);
    }
  }
  gWide = gFrame.width;
  gHigh = gFrame.height;
  return gFresh = true;
}

bool packBegin() {
  gOn = false;
  if (gWish.empty() || !gWrong.empty()) return false;
  if (!gPack && !gJob) {
    gJob = std::make_shared<Job>();
    gJob->file = wide(gWish);
    (gJob->device = gDevice)->AddRef();
    gSince = GetTickCount();
    auto* data = new std::shared_ptr<Job>(gJob);
    HANDLE thread = CreateThread(nullptr, 1 << 20, work, data, 0, nullptr);
    if (!thread) { delete data; wrong("It could not be loaded."); return false; }
    SetThreadPriority(thread, THREAD_PRIORITY_BELOW_NORMAL);
    CloseHandle(thread);
    settingsChanged();
  }
  if (gJob) {
    if (!gJob->done) {
      if (GetTickCount() - gSince > LOAD_TIME) wrong("It takes too long to load.");
      return false;
    }
    if (!gJob->problem.empty()) { wrong(std::string(gJob->problem)); return false; }
    gPack = gJob->pack;
    gJob.reset();
    gSince = GetTickCount();
    toast(gPack->name);
    note("pack: %s, %u passes", gPack->name.c_str(), (unsigned)gPack->passes.size());
    settingsChanged();
  }
  for (CardTimer& timer : gTimers) {
    double ms;
    if (timer.ready(ms) < 0) continue;
    if (GetTickCount() - gSince < 3000) continue; // everything still loads
    gSum += ms;
    if (++gTimed < 60 && gSum < 60 * SLOW) continue;
    if (gSum > gTimed * SLOW) { wrong("It is too slow on this graphics card."); return false; }
    gSum = gTimed = 0;
  }
  // Another level: one with less, when the card has no room, or one picked in the game's menu.
  const bool late = gLevel != gPack->level;
  if (late != gLate) { gLate = late; settingsChanged(); }
  if (late) { freeTargets(); return false; }
  if ((gWide != gFrame.width || gHigh != gFrame.height) && !makeTargets()) { wrong("The graphics card has too little memory for it."); return false; }
  if (!gBuffer) {
    D3D11_BUFFER_DESC desc = { 48, D3D11_USAGE_DEFAULT, D3D11_BIND_CONSTANT_BUFFER, 0, 0, 0 };
    if (FAILED(gDevice->CreateBuffer(&desc, nullptr, &gBuffer))) return false;
  }
  float facts[12] = {};
  memcpy(facts, gSliders, sizeof gSliders);
  facts[8] = gFresh ? 0.f : 1.f;
  gContext->UpdateSubresource(gBuffer, 0, nullptr, facts, 0, 0);
  gContext->CSSetConstantBuffers(1, 1, &gBuffer);
  gTurn = 1 - gTurn;
  gTimer = nullptr;
  for (CardTimer& timer : gTimers) if (timer.of < 0) { if (timer.start(0)) gTimer = &timer; break; }
  return gOn = true;
}
void packEnd() {
  if (gTimer) gTimer->stop();
  gTimer = nullptr;
  if (gOn) gFresh = false;
}

static Tex& own(const Use& use) { return gPictures[use.target][gPack->targets[use.target].keep ? (use.last ? 1 - gTurn : gTurn) : 0]; }

static void runOne(const Pass& pass, Tex& out, Tex* second) {
  ID3D11ShaderResourceView* in[12];
  size_t count = 0;
  for (const Use& use : pass.in) in[count++] = use.target < 0 ? pictureAt(use.named) : own(use).s;
  runPack(gPack->codes[pass.code], in, count, out, second);
}

bool packInstead(int step, Tex& out, Tex* second) {
  if (!gOn) return false;
  for (const Pass& pass : gPack->passes) if (pass.instead && pass.step == step) { runOne(pass, out, second); return true; }
  return false;
}
void packAfter(int step) {
  if (!gOn) return;
  for (const Pass& pass : gPack->passes) {
    if (pass.instead || pass.step != step || (pass.once && !gFresh)) continue;
    if (pass.out[0].target < 0) { // the finished picture, once more
      runOne(pass, *nextPicture(), pass.out.size() > 1 ? &own(pass.out[1]) : nullptr);
      turnPicture();
    } else runOne(pass, own(pass.out[0]), pass.out.size() > 1 && pass.out[1].target >= 0 ? &own(pass.out[1]) : nullptr);
    tick("pack");
  }
}

void packStatus(std::string& out) {
  if (gWish.empty()) return;
  out += "pack=" + gWish.substr(gWish.find_last_of("\\/") + 1) + " ";
  out += (!gWrong.empty() ? gWrong : !gPack ? std::string("wait") : gLate ? std::string("off") : std::string("ok")) + "\n";
}
