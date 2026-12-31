// Real shadows of the sun. While the game draws the world, every solid shape
// it draws is written down (which buffers, which part of them). Afterwards the
// same draws are done again with the game's own vertex shaders, only with the
// sun's view in place of the camera's, into two or three depth pictures: near,
// middle and far.
//
// The game does not draw what is behind the camera, but its shadow may still
// be in the picture. Shapes that stand still are therefore remembered for a
// while after they were last seen, as long as the game keeps their buffers and
// does not write into them.
//
// The same list also makes the mask of what shines or glows (sunMark).
#include "radonfx.h"
#include <math.h>
#include <string.h>

SunBlock gSun;
ID3D11ShaderResourceView* gSunMap;

struct Cast {
  ID3D11VertexShader* shader;
  ID3D11InputLayout* layout;
  ID3D11Buffer *corners, *index, *table;
  UINT stride, offset, indexOffset;
  DXGI_FORMAT indexFormat;
  D3D11_PRIMITIVE_TOPOLOGY topology;
  UINT count, start;
  INT base;
  Kind shape, surface;
  int constants, bytes; // where its own constants are in gConstantData, -1: none
  ID3D11Buffer* own;    // the same in a buffer of ours
  unsigned seen, version;
};
static std::vector<Cast> gCasts; // this frame's, except the ones that stand still

// Buffers of shapes that stand still. This holds them once, so "nobody else
// does" means the game is done with them.
struct Held { unsigned seen, version, needed; };
static std::unordered_map<ID3D11Buffer*, Held> gHeld;
struct Key {
  ID3D11Buffer *corners, *index;
  UINT start, count;
  bool operator==(const Key& o) const { return corners == o.corners && index == o.index && start == o.start && count == o.count; }
};
struct KeyHash {
  size_t operator()(const Key& k) const { return ((size_t)k.corners * 31 + (size_t)k.index) * 31 + k.start * 7 + k.count; }
};
static std::unordered_map<Key, Cast, KeyHash> gStill;
static const size_t MOST_STILL = 6000;
static const unsigned KEEP_FRAMES = 3600;

static unsigned gNow = 1;
static bool gShines;

// What the game last wrote into its constant buffers.
struct Constants { std::vector<uint8_t> data; };
static std::unordered_map<ID3D11Buffer*, Constants> gConstants;
static std::vector<uint8_t> gConstantData;
static const UINT MOST_CONSTANTS = 4096;

void sunConstants(ID3D11Buffer* buffer, const void* data, UINT bytes) {
  if ((gLevel < Medium && !dlssWanted()) || bytes > MOST_CONSTANTS) return;
  if (gConstants.size() > 512) gConstants.clear();
  gConstants[buffer].data.assign((const uint8_t*)data, (const uint8_t*)data + bytes);
}

const std::vector<uint8_t>* sunConstantsOf(ID3D11Buffer* buffer) {
  auto found = gConstants.find(buffer);
  return found == gConstants.end() ? nullptr : &found->second.data;
}

void sunWrote(ID3D11Resource* resource) {
  auto held = gHeld.find((ID3D11Buffer*)resource);
  if (held != gHeld.end()) held->second.version++;
}

static void release(Cast& cast) {
  drop(cast.shader);
  drop(cast.layout);
  drop(cast.corners);
  drop(cast.index);
  drop(cast.table);
}

void sunNewFrame() {
  for (Cast& cast : gCasts) release(cast);
  gCasts.clear();
  gConstantData.clear();
  gNow++;
}

static Held& hold(ID3D11Buffer* buffer) {
  auto found = gHeld.find(buffer);
  if (found == gHeld.end()) {
    buffer->AddRef();
    found = gHeld.emplace(buffer, Held{ gNow, 0, 0 }).first;
  }
  found->second.seen = gNow;
  return found->second;
}

void sunSaw(ID3D11VertexShader* shader, Kind shape, Kind surface, UINT count, UINT start, INT base) {
  Cast cast = {};
  gInside = true;
  gContext->IAGetVertexBuffers(0, 1, &cast.corners, &cast.stride, &cast.offset);
  gContext->IAGetIndexBuffer(&cast.index, &cast.indexFormat, &cast.indexOffset);
  gInside = false;
  if (!cast.corners || !cast.index) { release(cast); return; }
  cast.count = count;
  cast.start = start;
  cast.base = base;
  cast.shape = shape;
  cast.surface = surface;
  cast.constants = -1;
  cast.seen = gNow;
  Key key = { cast.corners, cast.index, start, count };
  if (shape == Still) {
    Held& corners = hold(cast.corners);
    Held& index = hold(cast.index);
    unsigned version = corners.version + index.version;
    auto old = gStill.find(key);
    if (old != gStill.end() && old->second.shader == shader) {
      old->second.seen = gNow;
      old->second.version = version;
      old->second.surface = surface;
      old->second.base = base;
      release(cast);
      return;
    }
    cast.version = version;
  }
  gInside = true;
  gContext->IAGetInputLayout(&cast.layout);
  gContext->IAGetPrimitiveTopology(&cast.topology);
  shader->AddRef();
  cast.shader = shader;
  if (shape != Still) {
    ID3D11Buffer* bound[2] = {};
    gContext->VSGetConstantBuffers(1, 2, bound);
    auto constants = bound[0] ? gConstants.find(bound[0]) : gConstants.end();
    if (constants != gConstants.end()) {
      cast.constants = (int)gConstantData.size();
      cast.bytes = (int)constants->second.data.size();
      gConstantData.insert(gConstantData.end(), constants->second.data.begin(), constants->second.data.end());
    }
    drop(bound[0]);
    if (shape == Ground) cast.table = bound[1];
    else drop(bound[1]);
  }
  gInside = false;
  if (shape != Still) {
    if (cast.constants < 0) release(cast); // its place is not known
    else gCasts.push_back(cast);
    return;
  }
  // gHeld keeps its buffers.
  cast.corners->Release();
  cast.index->Release();
  auto old = gStill.find(key);
  if (old != gStill.end()) {
    drop(old->second.shader);
    drop(old->second.layout);
    old->second = cast;
  } else if (gStill.size() < MOST_STILL) gStill.emplace(key, cast);
  else { drop(cast.shader); drop(cast.layout); }
}

// Lets go of what the game no longer has.
static void tidy() {
  auto gone = [](ID3D11Buffer* buffer) { buffer->AddRef(); return buffer->Release() == 1; };
  for (auto at = gStill.begin(); at != gStill.end();) {
    Cast& cast = at->second;
    if (cast.seen != gNow) {
      Held &corners = gHeld[cast.corners], &index = gHeld[cast.index];
      // Its buffer was drawn without it: it has changed since.
      if (corners.seen == gNow || corners.version + index.version != cast.version || gNow - cast.seen > KEEP_FRAMES || gone(cast.corners) || gone(cast.index)) {
        drop(cast.shader);
        drop(cast.layout);
        at = gStill.erase(at);
        continue;
      }
    }
    ++at;
  }
  static unsigned last;
  if (gNow - last < 60) return;
  last = gNow;
  for (auto& still : gStill) gHeld[still.first.corners].needed = gHeld[still.first.index].needed = gNow;
  for (auto at = gHeld.begin(); at != gHeld.end();) {
    if (at->second.seen == gNow || at->second.needed == gNow) { ++at; continue; }
    at->first->Release();
    at = gHeld.erase(at);
  }
}

// --- drawing the list again -----------------------------------------------------------------

static ID3D11Buffer* gView;              // the game's block with another view in it
static ID3D11RasterizerState* gBothSides;
static ID3D11DepthStencilState *gNearest, *gVisible;
static ID3D11Texture2D* gMap;
static ID3D11DepthStencilView* gMapView[3];
static UINT gMapSize, gMaps;
static const UINT CLASSES[3] = { 256, 1024, MOST_CONSTANTS };
static std::vector<ID3D11Buffer*> gOwn[3];
static size_t gOwnUsed[3];
static unsigned gUploaded;

static ID3D11Buffer* constantBuffer(UINT bytes) {
  D3D11_BUFFER_DESC desc = { bytes, D3D11_USAGE_DYNAMIC, D3D11_BIND_CONSTANT_BUFFER, D3D11_CPU_ACCESS_WRITE, 0, 0 };
  ID3D11Buffer* buffer = nullptr;
  gDevice->CreateBuffer(&desc, nullptr, &buffer);
  return buffer;
}
static bool fill(ID3D11Buffer* buffer, const void* data, UINT bytes) {
  D3D11_MAPPED_SUBRESOURCE mapped;
  if (!buffer || FAILED(gContext->Map(buffer, 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped))) return false;
  memcpy(mapped.pData, data, bytes);
  gContext->Unmap(buffer, 0);
  return true;
}

// The places of moving shapes, once per frame for all the pictures.
static void upload() {
  if (gUploaded == gNow) return;
  gUploaded = gNow;
  for (size_t& used : gOwnUsed) used = 0;
  for (Cast& cast : gCasts) {
    int size = cast.bytes <= (int)CLASSES[0] ? 0 : cast.bytes <= (int)CLASSES[1] ? 1 : 2;
    auto& pool = gOwn[size];
    if (gOwnUsed[size] == pool.size()) pool.push_back(constantBuffer(CLASSES[size]));
    cast.own = pool[gOwnUsed[size]++];
    fill(cast.own, &gConstantData[cast.constants], cast.bytes);
  }
}

template <class Before> static void again(Before before) {
  const Cast* last = nullptr;
  auto one = [&](const Cast& cast) {
    if (!before(cast)) return;
    if (!last || last->layout != cast.layout) gContext->IASetInputLayout(cast.layout);
    if (!last || last->topology != cast.topology) gContext->IASetPrimitiveTopology(cast.topology);
    if (!last || last->corners != cast.corners || last->stride != cast.stride || last->offset != cast.offset) gContext->IASetVertexBuffers(0, 1, &cast.corners, &cast.stride, &cast.offset);
    if (!last || last->index != cast.index || last->indexFormat != cast.indexFormat || last->indexOffset != cast.indexOffset) gContext->IASetIndexBuffer(cast.index, cast.indexFormat, cast.indexOffset);
    if (!last || last->shader != cast.shader) gContext->VSSetShader(cast.shader, nullptr, 0);
    if (cast.shape != Still) gContext->VSSetConstantBuffers(1, 1, &cast.own);
    if (cast.table && (!last || last->table != cast.table)) gContext->VSSetConstantBuffers(2, 1, &cast.table);
    gContext->DrawIndexed(cast.count, cast.start, cast.base);
    last = &cast;
  };
  for (auto& still : gStill) one(still.second);
  for (Cast& cast : gCasts) one(cast);
}

static bool ready() {
  UINT size = 2048, maps = gLevel == Medium ? 2 : 3;
  if (!gView) {
    gView = constantBuffer(sizeof(GameBlock));
    D3D11_RASTERIZER_DESC raster = {};
    raster.FillMode = D3D11_FILL_SOLID;
    raster.CullMode = D3D11_CULL_NONE;
    raster.SlopeScaledDepthBias = 1.5f;
    raster.DepthClipEnable = TRUE;
    gDevice->CreateRasterizerState(&raster, &gBothSides);
    D3D11_DEPTH_STENCIL_DESC depth = {};
    depth.DepthEnable = TRUE;
    depth.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ALL;
    depth.DepthFunc = D3D11_COMPARISON_LESS;
    gDevice->CreateDepthStencilState(&depth, &gNearest);
    depth.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ZERO;
    depth.DepthFunc = D3D11_COMPARISON_GREATER_EQUAL;
    gDevice->CreateDepthStencilState(&depth, &gVisible);
  }
  if (gMap && gMapSize == size && gMaps == maps) return true;
  for (auto*& view : gMapView) drop(view);
  drop(gSunMap);
  drop(gMap);
  D3D11_TEXTURE2D_DESC desc = {};
  desc.Width = desc.Height = size;
  desc.MipLevels = 1;
  desc.ArraySize = maps;
  desc.Format = DXGI_FORMAT_R16_TYPELESS;
  desc.SampleDesc.Count = 1;
  desc.BindFlags = D3D11_BIND_DEPTH_STENCIL | D3D11_BIND_SHADER_RESOURCE;
  if (FAILED(gDevice->CreateTexture2D(&desc, nullptr, &gMap))) return false;
  D3D11_SHADER_RESOURCE_VIEW_DESC read = {};
  read.Format = DXGI_FORMAT_R16_UNORM;
  read.ViewDimension = D3D11_SRV_DIMENSION_TEXTURE2DARRAY;
  read.Texture2DArray.MipLevels = 1;
  read.Texture2DArray.ArraySize = maps;
  if (FAILED(gDevice->CreateShaderResourceView(gMap, &read, &gSunMap))) return false;
  for (UINT i = 0; i < maps; i++) {
    D3D11_DEPTH_STENCIL_VIEW_DESC view = {};
    view.Format = DXGI_FORMAT_D16_UNORM;
    view.ViewDimension = D3D11_DSV_DIMENSION_TEXTURE2DARRAY;
    view.Texture2DArray.FirstArraySlice = i;
    view.Texture2DArray.ArraySize = 1;
    if (FAILED(gDevice->CreateDepthStencilView(gMap, &view, &gMapView[i]))) return false;
  }
  gMapSize = size;
  gMaps = maps;
  memset(&gSun, 0, sizeof gSun);
  return true;
}

static float dot(const float* a, const float* b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
static void cross(const float* a, const float* b, float* out) {
  out[0] = a[1] * b[2] - a[2] * b[1];
  out[1] = a[2] * b[0] - a[0] * b[2];
  out[2] = a[0] * b[1] - a[1] * b[0];
}
static void unit(float* a) {
  float length = sqrtf(dot(a, a));
  if (length > 0) for (int i = 0; i < 3; i++) a[i] /= length;
}

bool sunShines() { return gShines; }

// Leaves the vertex side of the pipeline as it was not: draw() puts it back.
void sunDraw() {
  tidy();
  const GameBlock& game = gFrame.game;
  float down[3] = { game.sunDirection[0], game.sunDirection[1], game.sunDirection[2] };
  unit(down);
  // Below the edge of the world, or no light in it.
  bool shines = !gFlat && down[1] < -0.03f && std::max({ game.sun[0], game.sun[1], game.sun[2] }) > 0.03f;
  if (!shines || !ready()) {
    gShines = false;
    for (auto& info : gSun.info) info[3] = 0;
    return;
  }
  bool fresh = !gShines;
  gShines = true;
  upload();
  static const float HALF[2][3] = { { 60, 320, 0 }, { 36, 130, 480 } }; // studs
  const float* half = HALF[gLevel == Medium ? 0 : 1];
  float across[3], along[3], north[3] = { 0, 0, 1 }, east[3] = { 1, 0, 0 };
  cross(fabsf(down[2]) < 0.9f ? north : east, down, across);
  unit(across);
  cross(down, across, along);

  D3D11_VIEWPORT port = { 0, 0, (float)gMapSize, (float)gMapSize, 0, 1 };
  gContext->RSSetViewports(1, &port);
  gContext->RSSetState(gBothSides);
  gContext->OMSetDepthStencilState(gNearest, 0);
  gContext->PSSetShader(nullptr, nullptr, 0);
  gContext->VSSetConstantBuffers(0, 1, &gView);
  for (UINT i = 0; i < gMaps; i++) {
    // The far picture changes little: every third frame is enough.
    if (i && i == gMaps - 1 && !fresh && gSun.info[i][3] && gNow % 3) continue;
    float pixel = half[i] * 2 / gMapSize, deep = std::max(half[i] * 1.6f, 300.f), middle[3]; // what is higher throws no shadow
    for (int k = 0; k < 3; k++) middle[k] = game.camera[k] - game.back[k] * half[i] * 0.6f;
    // Whole pixels only, so edges do not crawl while the camera moves.
    float x = floorf(dot(across, middle) / pixel) * pixel, y = floorf(dot(along, middle) / pixel) * pixel, z = dot(down, middle) - deep;
    GameBlock block = game;
    memset(block.view, 0, sizeof block.view);
    for (int k = 0; k < 3; k++) {
      block.view[0][k] = across[k] / half[i];
      block.view[1][k] = along[k] / half[i];
      block.view[2][k] = down[k] / (deep * 2);
    }
    block.view[0][3] = -x / half[i];
    block.view[1][3] = -y / half[i];
    block.view[2][3] = -z / (deep * 2);
    block.view[3][3] = 1;
    for (int k = 0; k < 4; k++) {
      gSun.row[i][0][k] = block.view[0][k] * 0.5f + (k == 3 ? 0.5f : 0);
      gSun.row[i][1][k] = block.view[1][k] * -0.5f + (k == 3 ? 0.5f : 0);
      gSun.row[i][2][k] = block.view[2][k];
    }
    gSun.info[i][0] = pixel;
    gSun.info[i][1] = deep * 2;
    gSun.info[i][2] = half[i];
    gSun.info[i][3] = 1;
    if (!fill(gView, &block, sizeof block)) continue;
    gContext->ClearDepthStencilView(gMapView[i], D3D11_CLEAR_DEPTH, 1, 0);
    gContext->OMSetRenderTargets(0, nullptr, gMapView[i]);
    again([](const Cast&) { return true; });
  }
  gContext->OMSetRenderTargets(0, nullptr, nullptr);
}

ID3D11PixelShader* markShader(Kind surface); // passes.cpp

bool sunMark(ID3D11RenderTargetView* mask, ID3D11DepthStencilView* depth) {
  if (!ready() || !fill(gView, &gFrame.drawn, sizeof(GameBlock))) return false;
  upload();
  float nothing[4] = {};
  gContext->ClearRenderTargetView(mask, nothing);
  D3D11_VIEWPORT port = { 0, 0, (float)gFrame.width, (float)gFrame.height, 0, 1 };
  gContext->RSSetViewports(1, &port);
  gContext->RSSetState(gBothSides);
  gContext->OMSetDepthStencilState(gVisible, 0);
  gContext->VSSetConstantBuffers(0, 1, &gView);
  gContext->OMSetRenderTargets(1, &mask, depth);
  Kind last = Other;
  again([&](const Cast& cast) {
    if (cast.seen != gNow || cast.surface <= Neon || cast.surface > Plastic) return false;
    if (cast.surface != last) gContext->PSSetShader(markShader(last = cast.surface), nullptr, 0);
    return true;
  });
  gContext->OMSetRenderTargets(0, nullptr, nullptr);
  return true;
}

void sunFree() {
  sunNewFrame();
  for (auto& still : gStill) { drop(still.second.shader); drop(still.second.layout); }
  gStill.clear();
  for (auto& held : gHeld) held.first->Release();
  gHeld.clear();
  gConstants.clear();
  for (auto& pool : gOwn) { for (auto*& buffer : pool) drop(buffer); pool.clear(); }
  for (auto*& view : gMapView) drop(view);
  drop(gSunMap);
  drop(gMap);
  drop(gView);
  drop(gBothSides);
  drop(gNearest);
  drop(gVisible);
  memset(&gSun, 0, sizeof gSun);
  gShines = false;
}
