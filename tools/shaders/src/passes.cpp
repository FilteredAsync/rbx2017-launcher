// Our picture, in the middle of the game's frame: after the world, before what
// is see-through, names over heads and the interface. All of it is compute
// shaders over the finished world (hlsl/), one after the other in draw().
#include "radonfx.h"
#include <math.h>
#include <string.h>
#include "shaders.inc"

bool Tex::make(UINT width, UINT height, DXGI_FORMAT format, UINT bind, UINT samples, UINT more) {
  free();
  D3D11_TEXTURE2D_DESC desc = {};
  desc.Width = w = std::max(width, 1u);
  desc.Height = h = std::max(height, 1u);
  desc.MipLevels = desc.ArraySize = 1;
  desc.Format = format;
  desc.SampleDesc.Count = samples;
  desc.BindFlags = bind;
  desc.MiscFlags = more;
  return SUCCEEDED(gDevice->CreateTexture2D(&desc, nullptr, &t))
    && (!(bind & D3D11_BIND_SHADER_RESOURCE) || SUCCEEDED(gDevice->CreateShaderResourceView(t, nullptr, &s)))
    && (!(bind & D3D11_BIND_UNORDERED_ACCESS) || SUCCEEDED(gDevice->CreateUnorderedAccessView(t, nullptr, &u)))
    && (!(bind & D3D11_BIND_RENDER_TARGET) || SUCCEEDED(gDevice->CreateRenderTargetView(t, nullptr, &r)));
}
void Tex::free() { drop(s); drop(u); drop(r); drop(t); w = h = 0; }

static Tex tPicture, tLit, tChange, tOut, tSpare, tDepth, tNormal, tRound, tMask, tMarks; // the game's picture, ours, and what we know about it
static Tex tShade[2], tShadow[2], tAir[2], tMirror, tSharp, tWide, tSkyline[2], tBelow, tSunny, tGlow[5], tGlowUp[5];
static Tex tBounce[2], tBounceDepth[2], tEven[2];
static Tex tSeen, tSeenNormal; // tDepth and tNormal for players' effects
static ID3D11Texture2D* gUnder; // the depth before the water came
static ID3D11ShaderResourceView *gUnderView, *gDepthRead;
static ID3D11Resource* gDepthReadOf;
static bool gUnderNow;
bool gFlat;
static ID3D11Texture2D* gTold; // tSunny, for us to read
static bool gAsked;
static int gAnswers;
static UINT gWidth, gHeight, gSamples;
static int gMadeFor;

static ID3D11Buffer *gBlock, *gFacts;
static float gSeconds; // since the first frame
static ID3D11SamplerState* gSampler[4];
static ID3D11BlendState *gNoBlend, *gOver, *gColorsOnly;
static ID3D11DepthStencilState* gNoDepth;
static ID3D11RasterizerState* gPlain;
static std::unordered_map<const void*, ID3D11DeviceChild*> gShaders;

static int gTurn;            // which of the two bounce pictures is the old one
static bool gHasLast, gDrew;
static float gLastView[16];
static unsigned gCount;

static ID3D11Buffer* gMoveFacts;           // hlsl/motion.hlsl's
static ID3D11InputLayout* gTwoPlaces;      // hlsl/moved.hlsl's
static GameBlock gBefore;                  // the last frame DLSS had

template <class T> static T* shader(const void* code, size_t size) {
  ID3D11DeviceChild*& made = gShaders[code];
  if (!made) {
    if constexpr (std::is_same_v<T, ID3D11ComputeShader>) gDevice->CreateComputeShader(code, size, nullptr, (T**)&made);
    else if constexpr (std::is_same_v<T, ID3D11PixelShader>) gDevice->CreatePixelShader(code, size, nullptr, (T**)&made);
    else gDevice->CreateVertexShader(code, size, nullptr, (T**)&made);
    if (!made) gBroken = true;
  }
  return (T*)made;
}
#define COMPUTE(name) shader<ID3D11ComputeShader>(k##name, sizeof k##name)
#define PIXEL(name) shader<ID3D11PixelShader>(k##name, sizeof k##name)
#define BY_LEVEL(name) (gLevel == Low ? COMPUTE(name##1) : gLevel == Medium ? COMPUTE(name##2) : gLevel == High ? COMPUTE(name##3) : COMPUTE(name##4))

ID3D11PixelShader* markShader(Kind surface) {
  switch (surface) {
    case Mirror: return PIXEL(MarkMirror);
    case Metal: return PIXEL(MarkMetal);
    case Polished: return PIXEL(MarkPolished);
    default: return PIXEL(MarkPlastic);
  }
}

void freePictures() {
  for (Tex* t : { &tPicture, &tLit, &tChange, &tOut, &tSpare, &tDepth, &tNormal, &tRound, &tMask, &tMarks, &tMirror, &tSharp, &tWide, &tBelow, &tSunny, &tSeen, &tSeenNormal }) t->free();
  for (Tex* pair : { tShade, tShadow, tAir, tSkyline, tBounce, tBounceDepth, tEven }) { pair[0].free(); pair[1].free(); }
  for (int i = 0; i < 5; i++) { tGlow[i].free(); tGlowUp[i].free(); }
  drop(gUnderView);
  drop(gUnder);
  drop(gDepthRead);
  drop(gTold);
  gAsked = gFlat = false;
  gAnswers = 0;
  gDepthReadOf = nullptr;
  gWidth = gHeight = 0;
  gHasLast = gUnderNow = false;
}

void forgetDevice() {
  freePictures();
  sunFree();
  effectsFree();
  toastFree();
  movesFree(true);
  dlssForgetDevice();
  drop(gMoveFacts);
  drop(gTwoPlaces);
  drop(gColorsOnly);
  for (auto& made : gShaders) if (made.second) made.second->Release();
  gShaders.clear();
  drop(gBlock);
  drop(gFacts);
  for (auto*& sampler : gSampler) drop(sampler);
  drop(gNoBlend);
  drop(gOver);
  drop(gNoDepth);
  drop(gPlain);
}

static bool tools() {
  if (gBlock) return true;
  D3D11_BUFFER_DESC buffer = { 1024, D3D11_USAGE_DYNAMIC, D3D11_BIND_CONSTANT_BUFFER, D3D11_CPU_ACCESS_WRITE, 0, 0 };
  D3D11_SAMPLER_DESC sampler = {};
  sampler.MaxLOD = D3D11_FLOAT32_MAX;
  sampler.ComparisonFunc = D3D11_COMPARISON_NEVER;
  sampler.AddressU = sampler.AddressV = sampler.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
  sampler.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
  gDevice->CreateSamplerState(&sampler, &gSampler[0]);
  sampler.Filter = D3D11_FILTER_MIN_MAG_MIP_POINT;
  gDevice->CreateSamplerState(&sampler, &gSampler[1]);
  sampler.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
  sampler.AddressU = sampler.AddressV = sampler.AddressW = D3D11_TEXTURE_ADDRESS_WRAP;
  gDevice->CreateSamplerState(&sampler, &gSampler[2]);
  sampler.AddressU = sampler.AddressV = sampler.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
  sampler.Filter = D3D11_FILTER_COMPARISON_MIN_MAG_LINEAR_MIP_POINT;
  sampler.ComparisonFunc = D3D11_COMPARISON_LESS_EQUAL;
  gDevice->CreateSamplerState(&sampler, &gSampler[3]);
  D3D11_BLEND_DESC blend = {};
  blend.RenderTarget[0].RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
  gDevice->CreateBlendState(&blend, &gNoBlend);
  blend.RenderTarget[0].BlendEnable = TRUE;
  blend.RenderTarget[0].SrcBlend = blend.RenderTarget[0].SrcBlendAlpha = D3D11_BLEND_ONE;
  blend.RenderTarget[0].DestBlend = blend.RenderTarget[0].DestBlendAlpha = D3D11_BLEND_INV_SRC_ALPHA;
  blend.RenderTarget[0].BlendOp = blend.RenderTarget[0].BlendOpAlpha = D3D11_BLEND_OP_ADD;
  gDevice->CreateBlendState(&blend, &gOver);
  blend.RenderTarget[0].BlendEnable = FALSE;
  blend.RenderTarget[0].RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_RED | D3D11_COLOR_WRITE_ENABLE_GREEN | D3D11_COLOR_WRITE_ENABLE_BLUE;
  gDevice->CreateBlendState(&blend, &gColorsOnly);
  D3D11_DEPTH_STENCIL_DESC depth = {};
  gDevice->CreateDepthStencilState(&depth, &gNoDepth);
  D3D11_RASTERIZER_DESC raster = {};
  raster.FillMode = D3D11_FILL_SOLID;
  raster.CullMode = D3D11_CULL_NONE;
  raster.DepthClipEnable = TRUE;
  gDevice->CreateRasterizerState(&raster, &gPlain);
  return SUCCEEDED(gDevice->CreateBuffer(&buffer, nullptr, &gBlock));
}

static bool pictures() {
  const UINT READ = D3D11_BIND_SHADER_RESOURCE, WRITE = D3D11_BIND_UNORDERED_ACCESS, DRAW = D3D11_BIND_RENDER_TARGET;
  const DXGI_FORMAT PLAIN = DXGI_FORMAT_R8G8B8A8_UNORM, LIGHT = DXGI_FORMAT_R11G11B10_FLOAT, WIDE = DXGI_FORMAT_R16G16B16A16_FLOAT, ONE = DXGI_FORMAT_R32_FLOAT, TWO = DXGI_FORMAT_R16G16_FLOAT;
  UINT w = gFrame.width, h = gFrame.height;
  bool ok = tPicture.make(w, h, PLAIN, READ) && tOut.make(w, h, PLAIN, READ | WRITE) && tSpare.make(w, h, PLAIN, READ | WRITE)
    && tLit.make(w, h, LIGHT, READ | WRITE) && tChange.make(w, h, LIGHT, READ | WRITE) && tDepth.make(w, h, ONE, READ | WRITE)
    && tNormal.make(w, h, DXGI_FORMAT_R10G10B10A2_UNORM, READ | WRITE) && tMask.make(w, h, DXGI_FORMAT_R8G8_UNORM, READ | WRITE);
  for (Tex& t : tShade) ok = ok && t.make(w / 2, h / 2, TWO, READ | WRITE);
  if (gLevel >= Medium) {
    for (Tex& t : tShadow) ok = ok && t.make(w, h, DXGI_FORMAT_R8G8_UNORM, READ | WRITE);
    for (Tex& t : tAir) ok = ok && t.make(w / 4, h / 4, WIDE, READ | WRITE);
    ok = ok && tMirror.make(w / 2, h / 2, WIDE, READ | WRITE) && tRound.make(w, h, DXGI_FORMAT_R10G10B10A2_UNORM, READ | WRITE) && tSunny.make(1, 1, ONE, READ | WRITE);
    const float none[4] = {};
    if (ok) gContext->ClearUnorderedAccessViewFloat(tSunny.u, none);
  }
  if (gLevel >= High) {
    ok = ok && tMarks.make(w, h, DXGI_FORMAT_R8_UNORM, READ | DRAW, gFrame.samples) && tSharp.make(w / 2, h / 2, WIDE, READ | WRITE) && tWide.make(w / 2, h / 2, DXGI_FORMAT_R8_UNORM, READ | WRITE);
    const float none[4] = {};
    for (Tex& t : tSkyline) {
      ok = ok && t.make(16, 1, WIDE, READ | WRITE);
      if (ok) gContext->ClearUnorderedAccessViewFloat(t.u, none);
    }
  }
  if (gLevel == Rays) for (int i = 0; i < 2; i++) ok = ok && tBounce[i].make(w / 2, h / 2, WIDE, READ | WRITE) && tBounceDepth[i].make(w / 2, h / 2, ONE, READ | WRITE) && tEven[i].make(w / 2, h / 2, WIDE, READ | WRITE);
  for (int i = 0; i < 5; i++) ok = ok && tGlow[i].make(w >> (i + 2), h >> (i + 2), LIGHT, READ | WRITE) && (i == 4 || tGlowUp[i].make(w >> (i + 2), h >> (i + 2), LIGHT, READ | WRITE));
  return ok;
}

bool prepare() {
  if (!tools()) { gBroken = true; settingsChanged(); return false; }
  if (gWidth == gFrame.width && gHeight == gFrame.height && gSamples == gFrame.samples && gMadeFor == gLevel) return true;
  // The card may have no room for this level at this size: then a lower one does.
  const int asked = gLevel;
  for (; gLevel > Off; gLevel--) {
    freePictures();
    if (pictures()) {
      gWidth = gFrame.width;
      gHeight = gFrame.height;
      gSamples = gFrame.samples;
      gMadeFor = gLevel;
      if (gLevel < asked) toast(std::string("Decreased to ") + kNames[gLevel] + ". The graphics card has no room for more.");
      note("ready: %ux%u, %u samples, level %d", gWidth, gHeight, gSamples, gLevel);
      settingsChanged();
      return true;
    }
    note("no room for level %d at %ux%u", gLevel, gFrame.width, gFrame.height);
  }
  freePictures();
  settingsChanged();
  return false;
}

static bool readable(ID3D11Resource* depth, ID3D11ShaderResourceView** out) {
  D3D11_SHADER_RESOURCE_VIEW_DESC desc = {};
  desc.Format = DXGI_FORMAT_R32_FLOAT;
  if (gFrame.samples > 1) desc.ViewDimension = D3D11_SRV_DIMENSION_TEXTURE2DMS;
  else { desc.ViewDimension = D3D11_SRV_DIMENSION_TEXTURE2D; desc.Texture2D.MipLevels = 1; }
  return SUCCEEDED(gDevice->CreateShaderResourceView(depth, &desc, out));
}

static void copyPicture(Tex& to) {
  if (gFrame.samples > 1) gContext->ResolveSubresource(to.t, 0, gFrame.color, 0, DXGI_FORMAT_R8G8B8A8_UNORM);
  else gContext->CopyResource(to.t, gFrame.color);
}

void beforeWater() {
  if (!prepare() || gLevel < Medium) return;
  if (!tBelow.t && !tBelow.make(gWidth, gHeight, DXGI_FORMAT_R8G8B8A8_UNORM, D3D11_BIND_SHADER_RESOURCE)) return;
  if (!gUnder) {
    D3D11_TEXTURE2D_DESC desc;
    ((ID3D11Texture2D*)gFrame.depth)->GetDesc(&desc);
    if (FAILED(gDevice->CreateTexture2D(&desc, nullptr, &gUnder)) || !readable(gUnder, &gUnderView)) { drop(gUnder); return; }
  }
  gContext->CopyResource(gUnder, gFrame.depth);
  copyPicture(tBelow);
  gUnderNow = true;
}

// One pass over a picture of ours.
static void run(ID3D11ComputeShader* code, std::initializer_list<ID3D11ShaderResourceView*> in, Tex& out, Tex* second = nullptr) {
  ID3D11ShaderResourceView* views[12] = {};
  UINT n = 0;
  for (auto* view : in) views[n++] = view;
  ID3D11UnorderedAccessView *none[2] = {}, *outs[2] = { out.u, second ? second->u : nullptr };
  gContext->CSSetShaderResources(0, 12, views);
  gContext->CSSetUnorderedAccessViews(0, 2, outs, nullptr);
  gContext->CSSetShader(code, nullptr, 0);
  gContext->Dispatch((out.w + 7) / 8, (out.h + 7) / 8, 1);
  gContext->CSSetUnorderedAccessViews(0, 2, none, nullptr);
}
// Before a frame's first effect: what they get to know (hlsl/hide.hlsl).
bool effectSight() {
  const UINT BOTH = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_UNORDERED_ACCESS;
  if (!tSeenNormal.u && !(tSeen.make(gWidth, gHeight, DXGI_FORMAT_R32_FLOAT, BOTH) && tSeenNormal.make(gWidth, gHeight, DXGI_FORMAT_R10G10B10A2_UNORM, BOTH))) return false;
  run(COMPUTE(Hide), { tDepth.s, tNormal.s, tPicture.s }, tSeen, &tSeenNormal);
  return true;
}
void runEffect(ID3D11ComputeShader* code, Tex& in, Tex& out) { run(code, { in.s, tSeen.s, tSeenNormal.s }, out); }
ID3D11Buffer* effectFacts() {
  if (!gFacts) {
    D3D11_BUFFER_DESC desc = { 32, D3D11_USAGE_DEFAULT, D3D11_BIND_CONSTANT_BUFFER, 0, 0, 0 };
    if (FAILED(gDevice->CreateBuffer(&desc, nullptr, &gFacts))) return nullptr;
  }
  float facts[8] = { (float)gWidth, (float)gHeight, 1.f / gWidth, 1.f / gHeight, gSeconds };
  gContext->UpdateSubresource(gFacts, 0, nullptr, facts, 0, 0);
  return gFacts;
}

// Everything of the game's drawing that ours changes, and back.
struct Kept {
  ID3D11RenderTargetView* targets[8] = {};
  ID3D11DepthStencilView* depth = nullptr;
  ID3D11VertexShader* vertex = nullptr;
  ID3D11PixelShader* pixel = nullptr;
  ID3D11InputLayout* layout = nullptr;
  D3D11_PRIMITIVE_TOPOLOGY topology;
  ID3D11Buffer *corners = nullptr, *index = nullptr, *constants[3] = {};
  UINT stride, offset, indexOffset, mask, stencil, ports = D3D11_VIEWPORT_AND_SCISSORRECT_OBJECT_COUNT_PER_PIPELINE;
  DXGI_FORMAT indexFormat;
  ID3D11BlendState* blend = nullptr;
  float factor[4];
  ID3D11DepthStencilState* depthState = nullptr;
  ID3D11RasterizerState* raster = nullptr;
  D3D11_VIEWPORT port[D3D11_VIEWPORT_AND_SCISSORRECT_OBJECT_COUNT_PER_PIPELINE];
  ID3D11ShaderResourceView* picture = nullptr;
  Kept() {
    gContext->OMGetRenderTargets(8, targets, &depth);
    gContext->VSGetShader(&vertex, nullptr, nullptr);
    gContext->PSGetShader(&pixel, nullptr, nullptr);
    gContext->IAGetInputLayout(&layout);
    gContext->IAGetPrimitiveTopology(&topology);
    gContext->IAGetVertexBuffers(0, 1, &corners, &stride, &offset);
    gContext->IAGetIndexBuffer(&index, &indexFormat, &indexOffset);
    gContext->VSGetConstantBuffers(0, 3, constants);
    gContext->OMGetBlendState(&blend, factor, &mask);
    gContext->OMGetDepthStencilState(&depthState, &stencil);
    gContext->RSGetState(&raster);
    gContext->RSGetViewports(&ports, port);
    gContext->PSGetShaderResources(0, 1, &picture);
    gContext->OMSetRenderTargets(0, nullptr, nullptr);
  }
  ~Kept() {
    gContext->VSSetShader(vertex, nullptr, 0);
    gContext->PSSetShader(pixel, nullptr, 0);
    gContext->IASetInputLayout(layout);
    gContext->IASetPrimitiveTopology(topology);
    gContext->IASetVertexBuffers(0, 1, &corners, &stride, &offset);
    gContext->IASetIndexBuffer(index, indexFormat, indexOffset);
    gContext->VSSetConstantBuffers(0, 3, constants);
    gContext->OMSetBlendState(blend, factor, mask);
    gContext->OMSetDepthStencilState(depthState, stencil);
    gContext->RSSetState(raster);
    gContext->RSSetViewports(ports, port);
    gContext->PSSetShaderResources(0, 1, &picture);
    gContext->OMSetRenderTargets(8, targets, depth);
    for (auto*& target : targets) drop(target);
    for (auto*& buffer : constants) drop(buffer);
    drop(depth); drop(vertex); drop(pixel); drop(layout); drop(corners); drop(index);
    drop(blend); drop(depthState); drop(raster); drop(picture);
  }
};

// Has the game any shadows? The answer comes a frame or two after the question.
static void askSunny() {
  if (!gTold) {
    D3D11_TEXTURE2D_DESC desc;
    tSunny.t->GetDesc(&desc);
    desc.Usage = D3D11_USAGE_STAGING;
    desc.BindFlags = 0;
    desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    if (FAILED(gDevice->CreateTexture2D(&desc, nullptr, &gTold))) return;
  }
  D3D11_MAPPED_SUBRESOURCE mapped;
  if (gAsked) {
    if (FAILED(gContext->Map(gTold, 0, D3D11_MAP_READ, D3D11_MAP_FLAG_DO_NOT_WAIT, &mapped))) return;
    gFlat = ++gAnswers > 20 && *(const float*)mapped.pData <= 0;
    gContext->Unmap(gTold, 0);
  }
  gContext->CopyResource(gTold, tSunny.t);
  gAsked = true;
}

static float length3(const float* v) { return sqrtf(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]); }

struct Block { // common.hlsli
  GameBlock game;
  float last[16], size[4], lens[4], misc[4], far_[4];
  SunBlock sun;
};
static_assert(sizeof(Block) <= 1024, "the block's buffer");

static bool constants() {
  const GameBlock& game = gFrame.game;
  Block block;
  // The third row is the fourth times something small, and a number: depth = small + number / distance.
  const float *third = game.view[2], *ahead = game.view[3];
  float across = length3(game.view[0]), up = length3(game.view[1]);
  float small_ = third[0] * ahead[0] + third[1] * ahead[1] + third[2] * ahead[2], number = third[3] - small_ * ahead[3];
  if (!(number > 0 && number < 5) || fabsf(small_) > 0.1f || across < 1e-4f || up < 1e-4f) return false; // not a view we understand
  static LARGE_INTEGER start, rate;
  LARGE_INTEGER now;
  QueryPerformanceCounter(&now);
  if (!rate.QuadPart) { QueryPerformanceFrequency(&rate); start = now; }
  block.game = game;
  memcpy(block.last, gHasLast ? gLastView : &game.view[0][0], sizeof block.last);
  float size[4] = { (float)gWidth, (float)gHeight, 1.f / gWidth, 1.f / gHeight };
  float lens[4] = { number, 1 / across, 1 / up, gSeconds = (float)fmod((now.QuadPart - start.QuadPart) / (double)rate.QuadPart, 3600.0) };
  float misc[4] = { (float)(gCount % 4096), gHasLast ? 1.f : 0.f, gUnderNow ? 1.f : 0.f, gStrength }, far_[4] = { small_ };
  memcpy(block.size, size, sizeof size);
  memcpy(block.lens, lens, sizeof lens);
  memcpy(block.misc, misc, sizeof misc);
  memcpy(block.far_, far_, sizeof far_);
  block.sun = gSun;
  D3D11_MAPPED_SUBRESOURCE mapped;
  if (FAILED(gContext->Map(gBlock, 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped))) return false;
  memcpy(mapped.pData, &block, sizeof block);
  gContext->Unmap(gBlock, 0);
  gContext->CSSetConstantBuffers(0, 1, &gBlock);
  gContext->CSSetSamplers(0, 4, gSampler);
  return true;
}

// The level's light and colors. -> the picture (other: one that is free), or
// nullptr when there is nothing to work with.
static Tex* lightUp(Kept& kept, Tex*& other) {
  copyPicture(tPicture);
  if (gLevel >= Medium) {
    sunDraw();
    tick("sun pictures");
  }
  if (gLevel >= High) {
    // With water in the picture the game's last draw was see-through: the mask must not be.
    gContext->OMSetBlendState(gNoBlend, nullptr, ~0u);
    sunMark(tMarks.r, kept.depth);
    tick("mask");
  }
  if (!constants()) return nullptr;

  run(gSamples > 1 ? COMPUTE(DepthSamples) : COMPUTE(Depth), { gDepthRead, gUnderView, tMarks.s, tPicture.s }, tDepth, &tMask);
  run(COMPUTE(Normal), { tDepth.s }, tNormal);
  Tex& faces = gLevel == Low ? tNormal : tRound;
  if (gLevel >= Medium) {
    run(COMPUTE(Round), { tDepth.s, tNormal.s }, tRound);
    run(COMPUTE(Sunny), { gFrame.light }, tSunny);
    askSunny();
  }
  tick("depth, normals");
  run(gLevel == Low ? COMPUTE(Shade1) : gLevel == Medium ? COMPUTE(Shade2) : COMPUTE(Shade3), { tDepth.s, tNormal.s }, tShade[1]);
  run(COMPUTE(ShadeBlur), { tShade[1].s }, tShade[0]);
  tick("shade");
  if (gLevel >= Medium) {
    Tex& first = gLevel == Medium ? tShadow[0] : tShadow[1];
    run(gLevel == Medium ? COMPUTE(Shadow2) : COMPUTE(Shadow3), { tDepth.s, tNormal.s, gFrame.light, gSunMap, tSunny.s }, first);
    if (gLevel > Medium) run(COMPUTE(ShadowBlur), { tShadow[1].s, tDepth.s, tNormal.s }, tShadow[0]);
    tick("shadows");
    run(gLevel == Medium ? COMPUTE(Air2) : COMPUTE(Air3), { tDepth.s, gFrame.light, gSunMap, tSunny.s }, tAir[1]);
    run(COMPUTE(AirBlur), { tAir[1].s }, tAir[0]);
    tick("air");
  }
  run(BY_LEVEL(Light), { tPicture.s, tDepth.s, faces.s, tShade[0].s, gFrame.light, tShadow[0].s, tMask.s, gUnderNow ? tBelow.s : nullptr }, tLit, &tChange);
  tick("light");
  if (gLevel >= Medium) {
    if (gLevel == Medium) run(COMPUTE(Mirror2), { tDepth.s, faces.s, tLit.s, tMask.s }, tMirror);
    else {
      std::swap(tSkyline[0], tSkyline[1]);
      run(COMPUTE(Skyline), { tDepth.s, tPicture.s, tSkyline[1].s }, tSkyline[0]);
      run(gLevel == High ? COMPUTE(Mirror3) : COMPUTE(Mirror4), { tDepth.s, faces.s, tLit.s, tMask.s, tSkyline[0].s, gFrame.light }, tMirror, &tWide);
      run(COMPUTE(MirrorBlur), { tMirror.s, tWide.s, tDepth.s, faces.s }, tSharp);
      run(COMPUTE(MirrorBlurAgain), { tSharp.s, tWide.s, tDepth.s, faces.s }, tMirror);
    }
    tick("mirrors");
  }
  if (gLevel == Rays) {
    int old = gTurn, now = gTurn = 1 - gTurn;
    run(COMPUTE(Bounce), { tDepth.s, tNormal.s, tLit.s, tMask.s, tBounce[old].s, tBounceDepth[old].s }, tBounce[now], &tBounceDepth[now]);
    tick("bounce");
    run(COMPUTE(Smooth1), { tBounce[now].s, tBounceDepth[now].s, tNormal.s }, tEven[1]);
    run(COMPUTE(Smooth2), { tEven[1].s, tBounceDepth[now].s, tNormal.s }, tEven[0]);
    run(COMPUTE(Smooth4), { tEven[0].s, tBounceDepth[now].s, tNormal.s }, tEven[1]);
    tick("smoothing");
  }
  run(gLevel == Low ? COMPUTE(GlowIn1) : COMPUTE(GlowIn2), { tLit.s, tMask.s, tDepth.s }, tGlow[0]);
  for (int i = 1; i < 5; i++) run(COMPUTE(GlowDown), { tGlow[i - 1].s }, tGlow[i]);
  for (int i = 3; i >= 0; i--) run(COMPUTE(GlowUp), { tGlow[i].s, i == 3 ? tGlow[4].s : tGlowUp[i + 1].s }, tGlowUp[i]);
  tick("glow");
  run(BY_LEVEL(Final), { tPicture.s, tLit.s, tDepth.s, faces.s, tGlowUp[0].s, tMask.s, tAir[0].s, tMirror.s, tEven[1].s, tBounceDepth[gTurn].s, gFrame.light }, tOut);
  tick("together");
  Tex* picture = &tOut;
  other = &tSpare;
  effectsRun(picture, other);
#ifdef RADONFX_TESTS
  extern std::string gTestShow;
  for (auto& one : { std::make_pair("shadow", &tShadow[0]), std::make_pair("shade", &tShade[0]), std::make_pair("change", &tChange), std::make_pair("lit", &tLit), std::make_pair("mask", &tMask),
                     std::make_pair("normal", &tNormal), std::make_pair("air", &tAir[0]), std::make_pair("mirror", &tMirror), std::make_pair("bounce", &tEven[1]), std::make_pair("glow", &tGlowUp[0]) })
    if (gTestShow == one.first && one.second->s) { run(COMPUTE(Show), { one.second->s }, *other); std::swap(picture, other); }
#endif
  return picture;
}

// What takes a point of this picture (x, y, depth, 1) to the last one's. With
// more digits than the game has: far from the middle of the world they count.
static bool toLast(const float (*now)[4], const float (*before)[4], float* out) {
  double a[4][8];
  for (int y = 0; y < 4; y++) for (int x = 0; x < 8; x++) a[y][x] = x < 4 ? now[y][x] : x - 4 == y;
  for (int i = 0; i < 4; i++) {
    int best = i;
    for (int y = i + 1; y < 4; y++) if (fabs(a[y][i]) > fabs(a[best][i])) best = y;
    if (fabs(a[best][i]) < 1e-12) return false;
    for (int x = 0; x < 8; x++) std::swap(a[i][x], a[best][x]);
    for (int x = 7; x >= i; x--) a[i][x] /= a[i][i];
    for (int y = 0; y < 4; y++) if (y != i) for (int x = 7; x >= i; x--) a[y][x] -= a[y][i] * a[i][x];
  }
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    double sum = 0;
    for (int i = 0; i < 4; i++) sum += before[y][i] * a[i][x + 4];
    out[y * 4 + x] = (float)sum;
  }
  return true;
}

// Smooth edges by DLSS (dlss.cpp): from this picture, the game's when null.
// false: it did not come in time.
struct MoveFacts { float toLast[16], size[4], shake[4]; };
static bool dlssPass(Tex* picture, ID3D11DepthStencilView* depth) {
  DlssPictures& p = dlssPictures();
  if (picture) gContext->CopyResource(p.color.t, picture->t);
  else copyPicture(p.color);
  const GameBlock& game = gFrame.game;
  // A jump of the camera (another place, a cut in a film): what was before does not help.
  float away = 0, turned = 0;
  for (int i = 0; i < 3; i++) {
    away += (game.camera[i] - gBefore.camera[i]) * (game.camera[i] - gBefore.camera[i]);
    turned += game.back[i] * gBefore.back[i];
  }
  const bool cut = !gHasLast || away > 900 || turned < 0.5f;
  if (cut) gBefore = game;
  MoveFacts facts;
  if (!toLast(game.view, gBefore.view, facts.toLast)) return false;
  const float w = (float)gFrame.width, h = (float)gFrame.height, size[4] = { w, h, 1 / w, 1 / h };
  const float shake[4] = { 2 * dlssShaken()[0] / w, -2 * dlssShaken()[1] / h };
  memcpy(facts.size, size, sizeof size);
  memcpy(facts.shake, shake, sizeof shake);
  if (!gMoveFacts) {
    D3D11_BUFFER_DESC desc = { sizeof facts, D3D11_USAGE_DEFAULT, D3D11_BIND_CONSTANT_BUFFER, 0, 0, 0 };
    const D3D11_INPUT_ELEMENT_DESC two[2] = { { "NOW", 0, DXGI_FORMAT_R32G32B32A32_FLOAT, 0, 0, D3D11_INPUT_PER_VERTEX_DATA, 0 }, { "BEFORE", 0, DXGI_FORMAT_R32G32B32A32_FLOAT, 1, 0, D3D11_INPUT_PER_VERTEX_DATA, 0 } };
    if (FAILED(gDevice->CreateBuffer(&desc, nullptr, &gMoveFacts)) || FAILED(gDevice->CreateInputLayout(two, 2, kMovedVS, sizeof kMovedVS, &gTwoPlaces))) return false;
  }
  gContext->UpdateSubresource(gMoveFacts, 0, nullptr, &facts, 0, 0);
  ID3D11ShaderResourceView* moved = movesDraw(gFrame.drawn, gBefore, depth, gMoveFacts, { shader<ID3D11VertexShader>(kMovedVS, sizeof kMovedVS), PIXEL(MovedPS), gTwoPlaces, gNoBlend });
  if (!moved) return false;
  tick("moves");
  gContext->CSSetConstantBuffers(1, 1, &gMoveFacts);
  run(gFrame.samples > 1 ? COMPUTE(MotionSamples) : COMPUTE(Motion), { gDepthRead, moved }, p.depth, &p.motion);
  tick("motion");
  gBefore = game;
  const bool done = dlssRun(cut);
  tick("dlss");
  return done;
}

void draw() {
  gDrew = false;
  const bool dlss = dlssOn();
  if (gBroken && !dlss) return;
  const bool level = gLevel && !gBroken && gFrame.light && prepare();
  if (!level) gUnderNow = false;
  if (!level && (!dlss || !tools())) return;
  if (gDepthReadOf != gFrame.depth) {
    drop(gDepthRead);
    if (!readable(gFrame.depth, &gDepthRead)) { gBroken = true; settingsChanged(); return; }
    gDepthReadOf = gFrame.depth;
  }
  testFrameStart();
  Kept kept;
  Tex *other = nullptr, *picture = level ? lightUp(kept, other) : nullptr;
  gUnderNow = false;
  if (level && !picture) { testFrameEnd(); return; }
  ID3D11ShaderResourceView* done = dlss && dlssPass(picture, kept.depth) ? dlssPictures().out.s : nullptr;
  const bool colors = done != nullptr; // DLSS knows nothing of the alpha the game keeps there
  if (!done && picture && gFrame.samples == 1) {
    run(COMPUTE(Edges), { picture->s }, *other);
    std::swap(picture, other);
    tick("edges");
  }
  ID3D11ShaderResourceView* none[12] = {};
  gContext->CSSetShaderResources(0, 12, none);
  gContext->CSSetShader(nullptr, nullptr, 0);
  if (!done && picture) done = picture->s;

  if (done && !colors && gFrame.samples == 1) gContext->CopyResource(gFrame.color, picture->t);
  else if (done) {
    // Every sample gets the finished color; the game goes on drawing over it with its own depth.
    D3D11_VIEWPORT port = { 0, 0, (float)gFrame.width, (float)gFrame.height, 0, 1 };
    gContext->OMSetRenderTargets(1, kept.targets, nullptr);
    gContext->RSSetViewports(1, &port);
    gContext->VSSetShader(shader<ID3D11VertexShader>(kFullVS, sizeof kFullVS), nullptr, 0);
    gContext->PSSetShader(PIXEL(FullPS), nullptr, 0);
    gContext->IASetInputLayout(nullptr);
    gContext->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    gContext->OMSetBlendState(colors ? gColorsOnly : gNoBlend, nullptr, ~0u);
    gContext->OMSetDepthStencilState(gNoDepth, 0);
    gContext->RSSetState(gPlain);
    gContext->PSSetShaderResources(0, 1, &done);
    gContext->Draw(3, 0);
  }
  tick("back");
  testFrameEnd();
  memcpy(gLastView, gFrame.game.view, sizeof gLastView);
  gHasLast = true;
  gCount++;
  gDrew = level && !gBroken;
}

void card(ID3D11ShaderResourceView* picture, int width, int height, float left, float up) {
  if (!tools()) return;
  Kept kept;
  ID3D11Resource* on = nullptr;
  if (!kept.targets[0]) return;
  kept.targets[0]->GetResource(&on);
  D3D11_RESOURCE_DIMENSION shape;
  D3D11_TEXTURE2D_DESC desc = {};
  on->GetType(&shape);
  if (shape == D3D11_RESOURCE_DIMENSION_TEXTURE2D) ((ID3D11Texture2D*)on)->GetDesc(&desc);
  on->Release();
  if (desc.Width < 400 || desc.Height < 200) return;
  D3D11_VIEWPORT port = { floorf(desc.Width - left), floorf(desc.Height - up), (float)width, (float)height, 0, 1 };
  gContext->OMSetRenderTargets(1, kept.targets, nullptr);
  gContext->RSSetViewports(1, &port);
  gContext->VSSetShader(shader<ID3D11VertexShader>(kCardVS, sizeof kCardVS), nullptr, 0);
  gContext->PSSetShader(PIXEL(CardPS), nullptr, 0);
  gContext->IASetInputLayout(nullptr);
  gContext->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
  gContext->OMSetBlendState(gOver, nullptr, ~0u);
  gContext->OMSetDepthStencilState(gNoDepth, 0);
  gContext->RSSetState(gPlain);
  gContext->PSSetShaderResources(0, 1, &picture);
  gContext->Draw(3, 0);
}

// --- signs, which the game draws after us (hlsl/sign.hlsl) --------------------------------------

static const UINT CHANGE_SLOT = 100;

ID3D11PixelShader* signShader() {
  if (!gDrew) return nullptr;
  ID3D11ShaderResourceView* views[2] = { tChange.s, tDepth.s };
  gContext->PSSetShaderResources(CHANGE_SLOT, 2, views);
  return PIXEL(Sign);
}
void signsDone() {
  ID3D11ShaderResourceView* none[2] = {};
  gContext->PSSetShaderResources(CHANGE_SLOT, 2, none);
  gDrew = false;
}
