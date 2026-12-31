// For DLSS: how far things that move by themselves (players, loose parts) went
// since the last frame. The game draws them with vertex shaders that get every
// part's place in a constant buffer. Those draws are done twice more with the
// game's own shaders, once with this frame's places and camera and once with
// the last frame's; the card writes down where every corner ends up both times
// (stream output), and the difference goes into a picture.
//
// What did not move is left out: there the camera's way is enough (hlsl/motion.hlsl).
#include "radonfx.h"
#include <d3d11_1.h>
#include <string.h>

struct MoveKey {
  ID3D11Buffer *corners, *index;
  UINT start, count, turn; // turn: the same shape drawn again
  bool operator==(const MoveKey& o) const { return !memcmp(this, &o, sizeof o); }
};
struct MoveHash {
  size_t operator()(const MoveKey& k) const { return (((size_t)k.corners * 31 + (size_t)k.index) * 31 + k.start * 7 + k.count) * 31 + k.turn; }
};
struct Place { size_t at; UINT bytes; };
struct Move {
  MoveKey key;
  ID3D11VertexShader* shader;
  ID3D11InputLayout* layout;
  UINT stride, offset, indexOffset;
  DXGI_FORMAT indexFormat;
  INT base;
  Place now;
};
static std::vector<Move> gMoves;
static std::unordered_map<MoveKey, Place, MoveHash> gPlaces, gPlacesBefore;
static std::vector<uint8_t> gData, gDataBefore;

static const UINT MOST_CORNERS = 600000, MOST_DRAWS = 3000;
static std::unordered_map<ID3D11VertexShader*, std::vector<uint8_t>> gCode;
static std::unordered_map<ID3D11VertexShader*, ID3D11GeometryShader*> gWriters;
static ID3D11Buffer *gPlaceBuffer, *gViews[2], *gCorners[2];
static UINT gPlaceSize, gCornerCount;
static ID3D11RasterizerState* gAnySide;
static ID3D11DepthStencilState *gSeen, *gIgnore;
static Tex gMoved;
static UINT gMovedSamples;

// The game makes a vertex shader for things with their own places.
void movesShader(ID3D11VertexShader* shader, const void* code, size_t size) {
  gCode[shader].assign((const uint8_t*)code, (const uint8_t*)code + size);
  auto old = gWriters.find(shader); // the address may have been another one's
  if (old != gWriters.end()) { drop(old->second); gWriters.erase(old); }
}

static void release(Move& move) {
  drop(move.shader);
  drop(move.layout);
  drop(move.key.corners);
  drop(move.key.index);
}
void movesNewFrame() {
  for (Move& move : gMoves) release(move);
  gMoves.clear();
  std::swap(gPlaces, gPlacesBefore);
  std::swap(gData, gDataBefore);
  gPlaces.clear();
  gData.clear();
}

void movesSaw(ID3D11VertexShader* shader, UINT count, UINT start, INT base) {
  if (gMoves.size() >= MOST_DRAWS) return;
  Move move = {};
  D3D11_PRIMITIVE_TOPOLOGY topology;
  ID3D11Buffer* bound = nullptr;
  gInside = true;
  gContext->IAGetPrimitiveTopology(&topology);
  gContext->VSGetConstantBuffers(1, 1, &bound);
  const std::vector<uint8_t>* places = bound ? sunConstantsOf(bound) : nullptr;
  drop(bound);
  if (places && topology == D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST) {
    gContext->IAGetVertexBuffers(0, 1, &move.key.corners, &move.stride, &move.offset);
    gContext->IAGetIndexBuffer(&move.key.index, &move.indexFormat, &move.indexOffset);
    gContext->IAGetInputLayout(&move.layout);
    shader->AddRef();
    move.shader = shader;
  }
  gInside = false;
  if (!move.key.corners || !move.key.index) return release(move);
  move.key.start = start;
  move.key.count = count;
  move.base = base;
  move.now = { gData.size(), (UINT)places->size() };
  while (!gPlaces.emplace(move.key, move.now).second) move.key.turn++;
  gData.insert(gData.end(), places->begin(), places->end());
  gMoves.push_back(move);
}

static bool buffer(ID3D11Buffer*& out, UINT bytes, UINT bind, bool ours) {
  D3D11_BUFFER_DESC desc = { bytes, ours ? D3D11_USAGE_DYNAMIC : D3D11_USAGE_DEFAULT, bind, ours ? (UINT)D3D11_CPU_ACCESS_WRITE : 0u, 0, 0 };
  drop(out);
  return SUCCEEDED(gDevice->CreateBuffer(&desc, nullptr, &out));
}
static bool fill(ID3D11Buffer* to, const void* data, size_t bytes) {
  D3D11_MAPPED_SUBRESOURCE mapped;
  if (FAILED(gContext->Map(to, 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped))) return false;
  memcpy(mapped.pData, data, bytes);
  gContext->Unmap(to, 0);
  return true;
}
static ID3D11GeometryShader* writer(ID3D11VertexShader* shader) {
  auto made = gWriters.find(shader);
  if (made != gWriters.end()) return made->second;
  ID3D11GeometryShader* out = nullptr;
  auto code = gCode.find(shader);
  const D3D11_SO_DECLARATION_ENTRY place = { 0, "SV_Position", 0, 0, 4, 0 };
  const UINT stride = 16;
  if (code == gCode.end() || FAILED(gDevice->CreateGeometryShaderWithStreamOutput(code->second.data(), code->second.size(), &place, 1, &stride, 1, D3D11_SO_NO_RASTERIZED_STREAM, nullptr, &out))) out = nullptr;
  note("dlss: a shape's writer %s", out ? "made" : "NOT made");
  return gWriters[shader] = out;
}
static bool ready() {
  if (!gAnySide) {
    D3D11_RASTERIZER_DESC raster = {};
    raster.FillMode = D3D11_FILL_SOLID;
    raster.CullMode = D3D11_CULL_NONE;
    raster.SlopeScaledDepthBias = 1;
    raster.DepthClipEnable = TRUE;
    gDevice->CreateRasterizerState(&raster, &gAnySide);
    D3D11_DEPTH_STENCIL_DESC depth = {};
    gDevice->CreateDepthStencilState(&depth, &gIgnore);
    depth.DepthEnable = TRUE;
    depth.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ZERO;
    depth.DepthFunc = D3D11_COMPARISON_GREATER_EQUAL;
    gDevice->CreateDepthStencilState(&depth, &gSeen);
    buffer(gViews[0], sizeof(GameBlock), D3D11_BIND_CONSTANT_BUFFER, true);
    buffer(gViews[1], sizeof(GameBlock), D3D11_BIND_CONSTANT_BUFFER, true);
  }
  if (gMoved.w != gFrame.width || gMoved.h != gFrame.height || gMovedSamples != gFrame.samples) {
    gMovedSamples = gFrame.samples;
    if (!gMoved.make(gFrame.width, gFrame.height, DXGI_FORMAT_R16G16_FLOAT, D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET, gFrame.samples)) return false;
  }
  return gAnySide && gSeen && gIgnore && gViews[0] && gViews[1];
}

// now: as the game drew this frame (shaken), before: the last one's, unshaken.
// -> the picture, 30000 where nothing moved by itself. Changes the pipeline:
// draw() puts it back (but for the second vertex buffer, which is put back here).
ID3D11ShaderResourceView* movesDraw(const GameBlock& now, const GameBlock& before, ID3D11DepthStencilView* depth, ID3D11Buffer* facts, const MoveDraw& with) {
  if (!ready()) return nullptr;
  const float nothing[4] = { 30000, 30000, 0, 0 };
  gContext->ClearRenderTargetView(gMoved.r, nothing);

  struct Pair { const Move* move; Place before; UINT at[2]; };
  static std::vector<Pair> pairs;
  static std::vector<uint8_t> places;
  pairs.clear();
  places.clear();
  UINT corners = 0;
  auto keep = [&](const uint8_t* data, UINT bytes) {
    const UINT at = (UINT)places.size();
    places.insert(places.end(), data, data + bytes);
    places.resize((places.size() + 255) & ~(size_t)255); // a piece starts at 16 constants
    return at;
  };
  for (const Move& move : gMoves) {
    auto old = gPlacesBefore.find(move.key);
    if (old == gPlacesBefore.end() || old->second.bytes != move.now.bytes || !memcmp(&gData[move.now.at], &gDataBefore[old->second.at], move.now.bytes)) continue;
    if (corners + move.key.count > MOST_CORNERS) break;
    if (!writer(move.shader)) continue;
    pairs.push_back({ &move, old->second, { keep(&gData[move.now.at], move.now.bytes), keep(&gDataBefore[old->second.at], move.now.bytes) } });
    corners += move.key.count;
  }
  if (pairs.empty()) return gMoved.s;
  if (corners > gCornerCount) {
    gCornerCount = corners * 3 / 2;
    if (!buffer(gCorners[0], gCornerCount * 16, D3D11_BIND_STREAM_OUTPUT | D3D11_BIND_VERTEX_BUFFER, false) || !buffer(gCorners[1], gCornerCount * 16, D3D11_BIND_STREAM_OUTPUT | D3D11_BIND_VERTEX_BUFFER, false)) { gCornerCount = 0; return gMoved.s; }
  }
  if (places.size() > gPlaceSize) {
    gPlaceSize = ((UINT)places.size() * 3 / 2 + 255) & ~255u;
    if (!buffer(gPlaceBuffer, gPlaceSize, D3D11_BIND_CONSTANT_BUFFER, true)) { gPlaceSize = 0; return gMoved.s; }
  }
  ID3D11DeviceContext1* context = nullptr;
  if (FAILED(gContext->QueryInterface(&context))) return gMoved.s;
  ID3D11Buffer *second = nullptr, *none = nullptr;
  UINT secondStride = 0, secondOffset = 0;
  context->IAGetVertexBuffers(1, 1, &second, &secondStride, &secondOffset);
  if (fill(gPlaceBuffer, places.data(), places.size()) && fill(gViews[0], &now, sizeof now) && fill(gViews[1], &before, sizeof before)) {
    context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    context->PSSetShader(nullptr, nullptr, 0);
    context->OMSetRenderTargets(0, nullptr, nullptr);
    context->OMSetDepthStencilState(gIgnore, 0);
    for (int side = 0; side < 2; side++) {
      const UINT start = 0;
      context->SOSetTargets(1, &gCorners[side], &start);
      context->VSSetConstantBuffers(0, 1, &gViews[side]);
      ID3D11VertexShader* last = nullptr;
      for (const Pair& pair : pairs) {
        const Move& move = *pair.move;
        const UINT from = pair.at[side] / 16, size = (move.now.bytes + 255) / 256 * 16;
        if (last != move.shader) {
          context->VSSetShader(last = move.shader, nullptr, 0);
          context->GSSetShader(writer(move.shader), nullptr, 0);
        }
        context->IASetInputLayout(move.layout);
        context->IASetVertexBuffers(0, 1, &move.key.corners, &move.stride, &move.offset);
        context->IASetIndexBuffer(move.key.index, move.indexFormat, move.indexOffset);
        context->VSSetConstantBuffers1(1, 1, &gPlaceBuffer, &from, &size);
        context->DrawIndexed(move.key.count, move.key.start, move.base);
      }
    }
    const UINT start = 0, strides[2] = { 16, 16 }, offsets[2] = { 0, 0 };
    context->SOSetTargets(1, &none, &start);
    context->GSSetShader(nullptr, nullptr, 0);
    const D3D11_VIEWPORT port = { 0, 0, (float)gFrame.width, (float)gFrame.height, 0, 1 };
    context->RSSetViewports(1, &port);
    context->RSSetState(gAnySide);
    context->OMSetDepthStencilState(gSeen, 0);
    context->OMSetBlendState(with.plain, nullptr, ~0u);
    context->OMSetRenderTargets(1, &gMoved.r, depth);
    context->IASetInputLayout(with.layout);
    context->IASetVertexBuffers(0, 2, gCorners, strides, offsets);
    context->VSSetShader(with.vertex, nullptr, 0);
    context->PSSetShader(with.pixel, nullptr, 0);
    ID3D11Buffer* old = nullptr;
    context->PSGetConstantBuffers(1, 1, &old);
    context->PSSetConstantBuffers(1, 1, &facts);
    context->Draw(corners, 0);
    context->PSSetConstantBuffers(1, 1, &old);
    drop(old);
    context->OMSetRenderTargets(0, nullptr, nullptr);
  }
  context->IASetVertexBuffers(1, 1, &second, &secondStride, &secondOffset);
  drop(second);
  context->Release();
  return gMoved.s;
}

void movesFree(bool device) {
  movesNewFrame();
  movesNewFrame();
  gMoved.free();
  for (int i = 0; i < 2; i++) { drop(gViews[i]); drop(gCorners[i]); }
  drop(gPlaceBuffer);
  gPlaceSize = gCornerCount = 0;
  drop(gAnySide);
  drop(gSeen);
  drop(gIgnore);
  if (!device) return;
  for (auto& made : gWriters) drop(made.second);
  gWriters.clear();
  gCode.clear();
}
