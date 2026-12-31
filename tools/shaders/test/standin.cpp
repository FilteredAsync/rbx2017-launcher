// A stand-in for the client: draws one small scene the way the client does,
// through the d3d11.dll next to it, and saves the last picture. For what is
// hard to try with the client itself: Wine, old graphics cards, a graphics
// card that is lost and comes back, many sizes.
//
//   standin.exe OUT.raw [samples=1|2|4] [frames=40] [old] [twice] [sizes] [size=W,H] [sync] [pace=MS] [dark] [fog=STUDS] [sky=FILE]
//
//   old     only asks for what cards before Direct3D 11 can do
//   twice   everything again on a second device, as after a lost card
//   sizes   another size every ten frames
//   sync    waits for the card after each frame; the time is the last 1000 frames'
//   pace    and this long after it
//   dark    no light at all
//   fog     where it ends
//   sky     the client's own sky shader (kinds.py --sky), for the DLL that
//           ships; a test build of the DLL knows the one of the stand-in
//
// OUT.raw: a line "RAW width height", then RGBA bytes.
#define NOMINMAX
#include <windows.h>
#include <d3d11.h>
#include <math.h>
#include <stdio.h>
#include <string.h>
#include <algorithm>
#include <vector>
#include "standin.inc"

#define CHECK(call) { HRESULT result = (call); if (FAILED(result)) { printf("line %d: %08lx\n", __LINE__, (unsigned long)result); return 1; } }

static int gSamples = 1, gFrames = 40;
static bool gOld, gTwice, gSizes, gDark, gSync;
static int gPace;
static UINT gSize[2] = { 960, 540 };
static float gFog = 100000; // as in most games
static std::vector<unsigned char> gSky(kSky, kSky + sizeof kSky);

// The client's block of 24 float4 (GameBlock in src/radonfx.h), for a camera
// a bit above the scene.
static void fill(float* block) {
  const float camera[3] = { 0, 5, 14 }, tilt = 0.25f;
  const float back[3] = { 0, sinf(tilt), cosf(tilt) }, up[3] = { 0, cosf(tilt), -sinf(tilt) }, right[3] = { 1, 0, 0 };
  memset(block, 0, 96 * sizeof(float));
  auto row = [&](int at, float scale, const float* side) {
    for (int i = 0; i < 3; i++) block[at * 4 + i] = side[i] * scale;
    block[at * 4 + 3] = -scale * (side[0] * camera[0] + side[1] * camera[1] + side[2] * camera[2]);
  };
  row(0, 1 / 1.25f, right);
  row(1, 1 / 0.7f, up);
  block[11] = 0.1f;
  row(3, -1, back);
  for (int i = 0; i < 3; i++) {
    block[16 + i] = right[i];
    block[20 + i] = up[i];
    block[24 + i] = back[i];
    block[28 + i] = camera[i];
    block[32 + i] = gDark ? 0 : 0.35f;
    block[36 + i] = gDark ? 0 : 0.6f;
    block[52 + i] = 0.7f;
    block[60 + i] = 1 / 256.f;
  }
  block[40] = 0.55f; block[41] = -0.7f; block[42] = -0.45f; // the sun shines this way
  block[50] = gFog; block[51] = 1 / gFog;
  block[59] = 1;
  for (int i = 64; i < 76; i++) block[i] = 0.5f;
}

static int scene(PFN_D3D11_CREATE_DEVICE create, const char* out) {
  ID3D11Device* device;
  ID3D11DeviceContext* context;
  const D3D_FEATURE_LEVEL levels[] = { D3D_FEATURE_LEVEL_11_0, D3D_FEATURE_LEVEL_10_1, D3D_FEATURE_LEVEL_10_0 };
  D3D_FEATURE_LEVEL got;
  CHECK(create(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, 0, levels + (gOld ? 2 : 0), gOld ? 1 : 3, D3D11_SDK_VERSION, &device, &got, &context));
  printf("feature level %x\n", got);

  ID3D11VertexShader* corners;
  ID3D11PixelShader *solid, *sky;
  if (gOld) {
    // Nothing to draw with here (the shaders are for Direct3D 11): the DLL only has to stay out of it.
    float nothing[4] = {};
    D3D11_TEXTURE2D_DESC tiny = { 64, 64, 1, 1, DXGI_FORMAT_R8G8B8A8_UNORM, { 1, 0 }, D3D11_USAGE_DEFAULT, D3D11_BIND_RENDER_TARGET, 0, 0 };
    ID3D11Texture2D* texture;
    ID3D11RenderTargetView* target;
    CHECK(device->CreateTexture2D(&tiny, nullptr, &texture));
    CHECK(device->CreateRenderTargetView(texture, nullptr, &target));
    context->ClearRenderTargetView(target, nothing);
    context->Flush();
    target->Release();
    texture->Release();
    context->Release();
    device->Release();
    return 0;
  }
  CHECK(device->CreateVertexShader(kCorners, sizeof kCorners, nullptr, &corners));
  CHECK(device->CreatePixelShader(kSolid, sizeof kSolid, nullptr, &solid));
  CHECK(device->CreatePixelShader(gSky.data(), gSky.size(), nullptr, &sky));

  std::vector<unsigned> dark(64 * 64 * 64, 0xff000000u);
  D3D11_TEXTURE3D_DESC grid = { 64, 64, 64, 1, DXGI_FORMAT_R8G8B8A8_UNORM, D3D11_USAGE_DEFAULT, D3D11_BIND_SHADER_RESOURCE, 0, 0 };
  D3D11_SUBRESOURCE_DATA gridData = { dark.data(), 256, 256 * 64 };
  ID3D11Texture3D* light;
  ID3D11ShaderResourceView* lightView;
  CHECK(device->CreateTexture3D(&grid, &gridData, &light));
  CHECK(device->CreateShaderResourceView(light, nullptr, &lightView));

  float block[96];
  fill(block);
  D3D11_BUFFER_DESC desc = { sizeof block, D3D11_USAGE_DEFAULT, D3D11_BIND_CONSTANT_BUFFER, 0, 0, 0 };
  ID3D11Buffer *constants, *index;
  CHECK(device->CreateBuffer(&desc, nullptr, &constants));
  const unsigned short three[4] = { 0, 1, 2, 0 };
  D3D11_SUBRESOURCE_DATA threeData = { three, 0, 0 };
  desc.ByteWidth = sizeof three;
  desc.BindFlags = D3D11_BIND_INDEX_BUFFER;
  CHECK(device->CreateBuffer(&desc, &threeData, &index));

  D3D11_DEPTH_STENCIL_DESC nearest = {};
  nearest.DepthEnable = TRUE;
  nearest.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ALL;
  nearest.DepthFunc = D3D11_COMPARISON_GREATER_EQUAL;
  ID3D11DepthStencilState* depthState;
  CHECK(device->CreateDepthStencilState(&nearest, &depthState));
  D3D11_RASTERIZER_DESC sides = {};
  sides.FillMode = D3D11_FILL_SOLID;
  sides.CullMode = D3D11_CULL_NONE;
  sides.DepthClipEnable = TRUE;
  ID3D11RasterizerState* raster;
  CHECK(device->CreateRasterizerState(&sides, &raster));

  ID3D11Texture2D *color = nullptr, *depth = nullptr, *flat = nullptr;
  ID3D11RenderTargetView* colorView = nullptr;
  ID3D11DepthStencilView* depthView = nullptr;
  UINT width = 0, height = 0;
  LARGE_INTEGER second, from, to;
  QueryPerformanceFrequency(&second);
  QueryPerformanceCounter(&from);
  const int timed = gSync ? std::min(gFrames, 1000) : gFrames;
  for (int frame = 0; frame < gFrames; frame++) {
    if (frame == gFrames - timed) QueryPerformanceCounter(&from);
    const UINT sizes[][2] = { { gSize[0], gSize[1] }, { 801, 601 }, { 1283, 717 }, { 320, 200 }, { 1920, 1080 } };
    const UINT* size = sizes[gSizes ? frame / 10 % 5 : 0];
    if (size[0] != width || size[1] != height) {
      if (color) { colorView->Release(); depthView->Release(); color->Release(); depth->Release(); flat->Release(); }
      width = size[0];
      height = size[1];
      D3D11_TEXTURE2D_DESC picture = { width, height, 1, 1, DXGI_FORMAT_R8G8B8A8_UNORM, { (UINT)gSamples, 0 }, D3D11_USAGE_DEFAULT, D3D11_BIND_RENDER_TARGET, 0, 0 };
      if (gSamples == 1) picture.BindFlags |= D3D11_BIND_SHADER_RESOURCE;
      CHECK(device->CreateTexture2D(&picture, nullptr, &color));
      CHECK(device->CreateRenderTargetView(color, nullptr, &colorView));
      picture.Format = DXGI_FORMAT_R32_TYPELESS;
      picture.BindFlags = D3D11_BIND_DEPTH_STENCIL;
      CHECK(device->CreateTexture2D(&picture, nullptr, &depth));
      D3D11_DEPTH_STENCIL_VIEW_DESC as = { DXGI_FORMAT_D32_FLOAT, gSamples > 1 ? D3D11_DSV_DIMENSION_TEXTURE2DMS : D3D11_DSV_DIMENSION_TEXTURE2D };
      CHECK(device->CreateDepthStencilView(depth, &as, &depthView));
      picture.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
      picture.SampleDesc.Count = 1;
      picture.BindFlags = D3D11_BIND_SHADER_RESOURCE;
      CHECK(device->CreateTexture2D(&picture, nullptr, &flat));
    }
    const float nothing[4] = {};
    const D3D11_VIEWPORT port = { 0, 0, (float)width, (float)height, 0, 1 };
    context->OMSetRenderTargets(1, &colorView, depthView);
    context->ClearRenderTargetView(colorView, nothing);
    context->ClearDepthStencilView(depthView, D3D11_CLEAR_DEPTH, 0, 0);
    context->UpdateSubresource(constants, 0, nullptr, block, 0, 0);
    context->VSSetConstantBuffers(0, 1, &constants);
    context->PSSetConstantBuffers(0, 1, &constants);
    context->RSSetViewports(1, &port);
    context->RSSetState(raster);
    context->OMSetDepthStencilState(depthState, 0);
    context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    context->IASetIndexBuffer(index, DXGI_FORMAT_R16_UINT, 0);
    context->VSSetShader(corners, nullptr, 0);
    context->PSSetShader(solid, nullptr, 0);
    context->DrawIndexed(3, 0, 0);
    context->PSSetShader(sky, nullptr, 0);
    context->DrawIndexed(0, 0, 0);
    context->OMSetRenderTargets(0, nullptr, nullptr);
    if (gSamples > 1) context->ResolveSubresource(flat, 0, color, 0, DXGI_FORMAT_R8G8B8A8_UNORM);
    else context->CopyResource(flat, color);
    context->Flush();
    if (gSync) {
      ID3D11Query* done;
      const D3D11_QUERY_DESC wish = { D3D11_QUERY_EVENT, 0 };
      CHECK(device->CreateQuery(&wish, &done));
      context->End(done);
      while (context->GetData(done, nullptr, 0, 0) != S_OK) Sleep(0);
      done->Release();
    }
    if (gPace) Sleep(gPace);
  }

  D3D11_TEXTURE2D_DESC read;
  flat->GetDesc(&read);
  read.BindFlags = 0;
  read.Usage = D3D11_USAGE_STAGING;
  read.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  ID3D11Texture2D* copy;
  CHECK(device->CreateTexture2D(&read, nullptr, &copy));
  context->CopyResource(copy, flat);
  D3D11_MAPPED_SUBRESOURCE rows;
  CHECK(context->Map(copy, 0, D3D11_MAP_READ, 0, &rows));
  QueryPerformanceCounter(&to);
  if (FILE* file = fopen(out, "wb")) {
    fprintf(file, "RAW %u %u\n", width, height);
    for (UINT y = 0; y < height; y++) fwrite((const char*)rows.pData + y * rows.RowPitch, 4, width, file);
    fclose(file);
  }
  context->Unmap(copy, 0);
  printf("%d frames, %.2f ms each\n", gFrames, (to.QuadPart - from.QuadPart) * 1000.0 / second.QuadPart / timed);

  context->ClearState();
  for (IUnknown* thing : std::initializer_list<IUnknown*>{ copy, colorView, depthView, color, depth, flat, raster, depthState, index, constants, lightView, light, corners, solid, sky }) thing->Release();
  context->Release();
  device->Release();
  return 0;
}

int main(int count, char** words) {
  if (count < 2) { printf("standin.exe OUT.raw [samples=1|2|4] [frames=40] [old] [twice] [sizes] [size=W,H] [sync] [pace=MS] [dark] [fog=STUDS] [sky=FILE]\n"); return 1; }
  for (int i = 2; i < count; i++) {
    const char* word = words[i];
    if (!strncmp(word, "samples=", 8)) gSamples = atoi(word + 8);
    else if (!strncmp(word, "frames=", 7)) gFrames = atoi(word + 7);
    else if (!strcmp(word, "old")) gOld = true;
    else if (!strcmp(word, "twice")) gTwice = true;
    else if (!strcmp(word, "sizes")) gSizes = true;
    else if (!strcmp(word, "dark")) gDark = true;
    else if (!strcmp(word, "sync")) gSync = true;
    else if (!strncmp(word, "pace=", 5)) gPace = atoi(word + 5);
    else if (!strncmp(word, "size=", 5)) sscanf_s(word + 5, "%u,%u", &gSize[0], &gSize[1]);
    else if (!strncmp(word, "fog=", 4)) gFog = (float)atof(word + 4);
    else if (!strncmp(word, "sky=", 4)) {
      FILE* file = fopen(word + 4, "rb");
      if (!file) { printf("no %s\n", word + 4); return 1; }
      gSky.resize(1 << 20);
      gSky.resize(fread(gSky.data(), 1, gSky.size(), file));
      fclose(file);
    } else { printf("what is %s?\n", word); return 1; }
  }
  HMODULE library = LoadLibraryA("d3d11.dll");
  char path[MAX_PATH] = "";
  GetModuleFileNameA(library, path, MAX_PATH);
  printf("d3d11 from %s\n", path);
  const auto create = (PFN_D3D11_CREATE_DEVICE)GetProcAddress(library, "D3D11CreateDevice");
  if (!create) return 1;
  int result = scene(create, words[1]);
  if (!result && gTwice) result = scene(create, words[1]);
  return result;
}
