// Listening to the game. A COM object starts with a pointer to its table of
// functions; ours gets a table of its own with a few entries of ours in it,
// and every other entry jumps to Windows' function of that number. The game's
// code stays as it is.
//
// One frame of the 2017 client, as far as it matters here:
//   the world into its picture (RGBA8) and depth (32-bit float, near = 1),
//   the sky, terrain water, then what is see-through, signs and names over
//   heads, and last the interface.
// draw() (passes.cpp) comes in after the water.
#include "radonfx.h"

ID3D11Device* gDevice;
ID3D11DeviceContext* gContext;
bool gInside, gBroken;
Frame gFrame;

static void **gDeviceReal, **gContextReal; // Windows' tables
static void *gDeviceTable[100], *gContextTable[200];

#define JUMP(which, n) \
  static __declspec(naked) void which##Jump##n() { __asm { mov eax, g##which##Real } __asm { jmp dword ptr [eax + n * 4] } }
#define TEN(X, which, tens) X(which, tens##0) X(which, tens##1) X(which, tens##2) X(which, tens##3) X(which, tens##4) \
  X(which, tens##5) X(which, tens##6) X(which, tens##7) X(which, tens##8) X(which, tens##9)
#define HUNDRED(X, which, hundreds) TEN(X, which, hundreds##1) TEN(X, which, hundreds##2) TEN(X, which, hundreds##3) \
  TEN(X, which, hundreds##4) TEN(X, which, hundreds##5) TEN(X, which, hundreds##6) TEN(X, which, hundreds##7)        \
  TEN(X, which, hundreds##8) TEN(X, which, hundreds##9)
TEN(JUMP, Device, )
HUNDRED(JUMP, Device, )
TEN(JUMP, Context, )
HUNDRED(JUMP, Context, )
TEN(JUMP, Context, 10)
HUNDRED(JUMP, Context, 1)
#define ENTRY(which, n) g##which##Table[n] = (void*)which##Jump##n;
static void fillTables() {
  TEN(ENTRY, Device, )
  HUNDRED(ENTRY, Device, )
  TEN(ENTRY, Context, )
  HUNDRED(ENTRY, Context, )
  TEN(ENTRY, Context, 10)
  HUNDRED(ENTRY, Context, 1)
}

// Where the functions are in those tables (d3d11.h's order).
enum DeviceSlot { CreateBufferSlot = 3, CreateTexture2DSlot = 5, CreateViewSlot = 7, CreateVertexShaderSlot = 12, CreatePixelShaderSlot = 15, CheckSamplesSlot = 30 };
enum ContextSlot {
  SetViewsSlot = 8, SetPixelShaderSlot = 9, SetVertexShaderSlot = 11, DrawIndexedSlot = 12, DrawSlot = 13, MapSlot = 14,
  DrawInstancedSlot = 20, SetTargetsSlot = 33, SetDepthStateSlot = 36,
  SetPortsSlot = 44, CopyPartSlot = 46, CopySlot = 47, UpdateSlot = 48, ClearColorSlot = 50, ClearDepthSlot = 53, ResolveSlot = 57,
};
template <class... A> static HRESULT device(int slot, A... a) {
  return ((HRESULT(STDMETHODCALLTYPE*)(A...))gDeviceReal[slot])(a...);
}
template <class... A> static void context(int slot, A... a) {
  ((void(STDMETHODCALLTYPE*)(A...))gContextReal[slot])(a...);
}

// --- what the game's shaders are -------------------------------------------------------------

struct Known { uint8_t key[16]; Kind kind; };
static const Known kKnown[] = {
#include "kinds.inc"
};
static std::mutex gLock; // the game makes things on several threads
static std::unordered_map<void*, Kind> gKinds;

static Kind kindOf(const void* code, SIZE_T size) {
  if (size > 20) for (auto& known : kKnown) if (!memcmp(known.key, (const char*)code + 4, 16)) return known.kind;
  return Other;
}
static void remember(void* shader, Kind kind) {
  std::lock_guard<std::mutex> lock(gLock);
  gKinds[shader] = kind; // Other too: the address may have been another one's before
}
static Kind recall(void* shader) {
  std::lock_guard<std::mutex> lock(gLock);
  auto found = gKinds.find(shader);
  return found == gKinds.end() ? Other : found->second;
}

static HRESULT STDMETHODCALLTYPE onCreateVertexShader(ID3D11Device* d, const void* code, SIZE_T size, ID3D11ClassLinkage* linkage, ID3D11VertexShader** out) {
  HRESULT result = device(CreateVertexShaderSlot, d, code, size, linkage, out);
  if (SUCCEEDED(result) && out && *out && !gInside) {
    const Kind kind = kindOf(code, size);
    remember(*out, kind);
    if (kind == Moving) {
      std::lock_guard<std::mutex> lock(gLock);
      movesShader(*out, code, size);
    }
  }
  return result;
}
static HRESULT STDMETHODCALLTYPE onCreatePixelShader(ID3D11Device* d, const void* code, SIZE_T size, ID3D11ClassLinkage* linkage, ID3D11PixelShader** out) {
  HRESULT result = device(CreatePixelShaderSlot, d, code, size, linkage, out);
  if (SUCCEEDED(result) && out && *out && !gInside) remember(*out, kindOf(code, size));
  return result;
}

// --- what the game makes -----------------------------------------------------------------------

// The world's depth has to be readable for us, and its picture when it has more than one sample (hlsl/seams.hlsl).
static HRESULT STDMETHODCALLTYPE onCreateTexture2D(ID3D11Device* d, const D3D11_TEXTURE2D_DESC* wish, const D3D11_SUBRESOURCE_DATA* data, ID3D11Texture2D** out) {
  if (wish && !gInside) scaleMade(*wish);
  if (wish && !gInside && wish->Usage == D3D11_USAGE_DEFAULT && ((wish->Format == DXGI_FORMAT_R32_TYPELESS && wish->BindFlags == D3D11_BIND_DEPTH_STENCIL)
      || (wish->SampleDesc.Count > 1 && wish->Format == DXGI_FORMAT_R8G8B8A8_UNORM && wish->BindFlags == D3D11_BIND_RENDER_TARGET))) {
    D3D11_TEXTURE2D_DESC readable = *wish;
    readable.BindFlags |= D3D11_BIND_SHADER_RESOURCE;
    HRESULT result = device(CreateTexture2DSlot, d, (const D3D11_TEXTURE2D_DESC*)&readable, data, out);
    if (SUCCEEDED(result)) return result;
  }
  return device(CreateTexture2DSlot, d, wish, data, out);
}

// With DLSS the game's own smooth edges only cost time: it is told the card has none.
static HRESULT STDMETHODCALLTYPE onCheckSamples(ID3D11Device* d, DXGI_FORMAT format, UINT count, UINT* levels) {
  HRESULT result = device(CheckSamplesSlot, d, format, count, levels);
  if (!gInside && count > 1 && levels && dlssWanted()) *levels = 0;
  return result;
}

static ID3D11ShaderResourceView* gLight;
static HRESULT STDMETHODCALLTYPE onCreateView(ID3D11Device* d, ID3D11Resource* resource, const D3D11_SHADER_RESOURCE_VIEW_DESC* wish, ID3D11ShaderResourceView** out) {
  HRESULT result = device(CreateViewSlot, d, resource, wish, out);
  if (FAILED(result) || !out || !*out || !resource || gInside) return result;
  D3D11_RESOURCE_DIMENSION shape;
  resource->GetType(&shape);
  if (shape == D3D11_RESOURCE_DIMENSION_TEXTURE2D) scaleSaw(*out, (ID3D11Texture2D*)resource);
  if (shape == D3D11_RESOURCE_DIMENSION_TEXTURE3D) {
    D3D11_TEXTURE3D_DESC desc;
    ((ID3D11Texture3D*)resource)->GetDesc(&desc);
    if (desc.Format == DXGI_FORMAT_R8G8B8A8_UNORM && desc.Width >= 32) {
      std::lock_guard<std::mutex> lock(gLock);
      (*out)->AddRef();
      drop(gLight);
      gLight = *out;
    }
  }
  return result;
}

// --- the frame ------------------------------------------------------------------------------------

static bool gWorld, gHaveBlock, gSawSky, gSawWater, gDone; // the picture being drawn is the world; what came so far
static ID3D11RenderTargetView* gColorView;
static ID3D11DepthStencilView* gDepthView;
static ID3D11Buffer* gBlockBuffer;
static ID3D11PixelShader* gPixelShader;
static ID3D11VertexShader* gVertexShader;
static ID3D11DepthStencilState* gDepthState;
static bool gSolid; // what is drawn now also writes the depth
static Kind gSurface = Other, gShape = Other;
static bool gScaled; // scale.cpp is asked

static bool busy() { return gLevel || dlssWanted(); }

static void drawNow() {
  gDone = true;
  if (!gHaveBlock || !busy()) return;
  const bool aside = dlssOn();
  {
    std::lock_guard<std::mutex> lock(gLock);
    if ((gFrame.light = gLight)) gLight->AddRef();
  }
  gInside = true;
  draw();
  gInside = false;
  drop(gFrame.light);
  // What comes now is drawn where it is.
  if (aside) context(UpdateSlot, gContext, (ID3D11Resource*)gBlockBuffer, 0u, (const D3D11_BOX*)nullptr, (const void*)&gFrame.game, 0u, 0u);
}

// Signs come after us: from then on they are drawn with our shader for them.
static bool gOurSign;
static void ourSign() {
  gInside = true;
  if (ID3D11PixelShader* sign = signShader()) {
    context(SetPixelShaderSlot, gContext, sign, (ID3D11ClassInstance* const*)nullptr, 0u);
    gOurSign = true;
  }
  gInside = false;
}

static void STDMETHODCALLTYPE onSetPixelShader(ID3D11DeviceContext* c, ID3D11PixelShader* shader, ID3D11ClassInstance* const* instances, UINT count) {
  if (!gInside && shader != gPixelShader) { gPixelShader = shader; gSurface = shader ? recall(shader) : Other; }
  if (!gInside) gOurSign = false;
  context(SetPixelShaderSlot, c, shader, instances, count);
}
static void STDMETHODCALLTYPE onSetVertexShader(ID3D11DeviceContext* c, ID3D11VertexShader* shader, ID3D11ClassInstance* const* instances, UINT count) {
  if (!gInside && shader != gVertexShader) { gVertexShader = shader; gShape = shader ? recall(shader) : Other; }
  context(SetVertexShaderSlot, c, shader, instances, count);
}
static void STDMETHODCALLTYPE onSetDepthState(ID3D11DeviceContext* c, ID3D11DepthStencilState* state, UINT stencil) {
  if (!gInside && state != gDepthState) {
    gDepthState = state;
    D3D11_DEPTH_STENCIL_DESC desc = {};
    if (state) state->GetDesc(&desc);
    gSolid = !state || (desc.DepthEnable && desc.DepthWriteMask == D3D11_DEPTH_WRITE_MASK_ALL);
  }
  context(SetDepthStateSlot, c, state, stencil);
}

static bool isWorld(ID3D11RenderTargetView* color, ID3D11DepthStencilView* depth) {
  ID3D11Resource *c = nullptr, *d = nullptr;
  color->GetResource(&c);
  depth->GetResource(&d);
  D3D11_TEXTURE2D_DESC a = {}, b = {};
  D3D11_RESOURCE_DIMENSION shape;
  c->GetType(&shape);
  if (shape == D3D11_RESOURCE_DIMENSION_TEXTURE2D) {
    ((ID3D11Texture2D*)c)->GetDesc(&a);
    ((ID3D11Texture2D*)d)->GetDesc(&b);
  }
  bool yes = b.Format == DXGI_FORMAT_R32_TYPELESS && (b.BindFlags & D3D11_BIND_SHADER_RESOURCE) && a.Format == DXGI_FORMAT_R8G8B8A8_UNORM
    && a.ArraySize == 1 && a.Width == b.Width && a.Height == b.Height && a.Width > 200 && a.Height > 150;
  if (yes) {
    gFrame.color = c;
    gFrame.depth = d;
    gFrame.width = a.Width;
    gFrame.height = a.Height;
    gFrame.samples = a.SampleDesc.Count;
  }
  c->Release(); // the views hold them for as long as they are used
  d->Release();
  return yes;
}

static void STDMETHODCALLTYPE onSetTargets(ID3D11DeviceContext* c, UINT count, ID3D11RenderTargetView* const* views, ID3D11DepthStencilView* depth) {
  ID3D11RenderTargetView* ours[8];
  if (!gInside && (busy() || gScaled)) {
    if (gWorld && gSawSky && !gDone) drawNow();
    if (gWorld && gDone) {
      gInside = true;
      if (gOurSign) context(SetPixelShaderSlot, c, gPixelShader, (ID3D11ClassInstance* const*)nullptr, 0u);
      gOurSign = false;
      signsDone();
      gInside = false;
    }
    ID3D11RenderTargetView* color = count && views ? views[0] : nullptr;
    gWorld = color && depth && isWorld(color, depth);
    if (gScaled) {
      gInside = true;
      if (scaleTargets(gWorld, count, views, depth, ours)) {
        views = ours;
        color = ours[0];
        if (gWorld) isWorld(color, depth);
      }
      gInside = false;
    }
    if (gWorld) { gColorView = color; gDepthView = depth; }
  }
  context(SetTargetsSlot, c, count, views, depth);
}

// With the world smaller than the window (scale.cpp) the calls below are for the small pictures.
static void STDMETHODCALLTYPE onSetViews(ID3D11DeviceContext* c, UINT start, UINT count, ID3D11ShaderResourceView* const* views) {
  ID3D11ShaderResourceView* ours[16];
  if (!gInside && views && count <= 16) {
    for (UINT i = 0; i < count; i++) ours[i] = views[i] ? scaleView(views[i]) : nullptr;
    views = ours;
  }
  context(SetViewsSlot, c, start, count, views);
}
static void STDMETHODCALLTYPE onSetPorts(ID3D11DeviceContext* c, UINT count, const D3D11_VIEWPORT* ports) {
  D3D11_VIEWPORT port;
  if (!gInside && count == 1) { scalePort(port = *ports); ports = &port; }
  context(SetPortsSlot, c, count, ports);
}
static void STDMETHODCALLTYPE onClearColor(ID3D11DeviceContext* c, ID3D11RenderTargetView* view, const FLOAT* color) {
  context(ClearColorSlot, c, gInside ? view : scaleColor(view), color);
}
static void STDMETHODCALLTYPE onCopy(ID3D11DeviceContext* c, ID3D11Resource* to, ID3D11Resource* from) {
  if (!gInside) { gInside = true; scaleCopy(to, from, true); gInside = false; }
  context(CopySlot, c, to, from);
}
static void STDMETHODCALLTYPE onCopyPart(ID3D11DeviceContext* c, ID3D11Resource* to, UINT part, UINT x, UINT y, UINT z, ID3D11Resource* from, UINT fromPart, const D3D11_BOX* box) {
  if (!gInside) { gInside = true; scaleCopy(to, from, false); gInside = false; }
  context(CopyPartSlot, c, to, part, x, y, z, from, fromPart, box);
}
static void STDMETHODCALLTYPE onResolve(ID3D11DeviceContext* c, ID3D11Resource* to, UINT part, ID3D11Resource* from, UINT fromPart, DXGI_FORMAT format) {
  if (!gInside) { gInside = true; scaleCopy(to, from, true); gInside = false; }
  context(ResolveSlot, c, to, part, from, fromPart, format);
}
static void scaleHooks() {
  static struct { ContextSlot at; void* other; } entries[] = { { SetViewsSlot, (void*)onSetViews }, { SetPortsSlot, (void*)onSetPorts }, { ClearColorSlot, (void*)onClearColor },
                                                               { CopySlot, (void*)onCopy }, { CopyPartSlot, (void*)onCopyPart }, { ResolveSlot, (void*)onResolve } };
  if (gScaled == scaleOn()) return;
  gScaled = !gScaled;
  for (auto& entry : entries) std::swap(gContextTable[entry.at], entry.other);
}

static void STDMETHODCALLTYPE onClearDepth(ID3D11DeviceContext* c, ID3D11DepthStencilView* view, UINT flags, FLOAT depth, UINT8 stencil) {
  if (!gInside) {
    gInside = true;
    settingsLook();
    scaleHooks();
    if (gScaled) view = scaleClear(view);
    toastNewFrame();
    gInside = false;
    if (!busy()) gWorld = false; // switched off: from here on nobody looks at what the game draws on
    if (gWorld && view == gDepthView) {
      gHaveBlock = gSawSky = gSawWater = gDone = false;
      sunNewFrame();
      movesNewFrame();
      gInside = true;
      dlssNewFrame();
      gInside = false;
    }
  }
  context(ClearDepthSlot, c, view, flags, depth, stencil);
}

static void STDMETHODCALLTYPE onUpdate(ID3D11DeviceContext* c, ID3D11Resource* resource, UINT part, const D3D11_BOX* box, const void* data, UINT row, UINT slice) {
  if (!gInside && busy() && data) {
    if (!box) {
      if (resource != gBlockBuffer) {
        D3D11_RESOURCE_DIMENSION shape;
        resource->GetType(&shape);
        if (shape == D3D11_RESOURCE_DIMENSION_BUFFER) {
          D3D11_BUFFER_DESC desc;
          ((ID3D11Buffer*)resource)->GetDesc(&desc);
          if (desc.BindFlags & D3D11_BIND_CONSTANT_BUFFER) {
            if (desc.ByteWidth == sizeof(GameBlock)) gBlockBuffer = (ID3D11Buffer*)resource;
            else sunConstants((ID3D11Buffer*)resource, data, desc.ByteWidth);
          }
        }
      }
      // Only a view with perspective is the world's.
      if (resource == gBlockBuffer && gWorld) {
        const GameBlock* block = (const GameBlock*)data;
        if (block->view[3][0] || block->view[3][1] || block->view[3][2]) {
          gFrame.game = *block;
          if (gLevel && !gBroken) { // no dark lines along the edges of parts: what Lighting.Outlines = false does
            gFrame.game.outline[0] = 0;
            gFrame.game.outline[1] = 1;
          }
          gFrame.drawn = gFrame.game;
          data = &gFrame.drawn;
          gHaveBlock = true;
#ifdef RADONFX_TESTS
          testBlock(gFrame.drawn);
#endif
          if (!gDone && dlssOn()) dlssShake(gFrame.drawn);
        }
      }
    }
    sunWrote(resource);
  }
  if (gScaled && !gInside && data && !box) data = scaleConstants(resource, data);
  context(UpdateSlot, c, resource, part, box, data, row, slice);
}

static HRESULT STDMETHODCALLTYPE onMap(ID3D11DeviceContext* c, ID3D11Resource* resource, UINT part, D3D11_MAP how, UINT flags, D3D11_MAPPED_SUBRESOURCE* out) {
  if (!gInside && gLevel && how != D3D11_MAP_READ) sunWrote(resource);
  return ((HRESULT(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11Resource*, UINT, D3D11_MAP, UINT, D3D11_MAPPED_SUBRESOURCE*))gContextReal[MapSlot])(c, resource, part, how, flags, out);
}

// Before one of the game's draws: false when it should not happen.
static bool before() {
  if (gInside) return true;
  if (gSurface == Interface) {
    gInside = true;
    toastDraw();
    gInside = false;
  }
  if (!busy()) return true;
  // The soft spots under players: the real shadows are in their place.
  if (gSurface == Blob) return gLevel < Medium || gBroken || !sunShines();
  if (!gWorld) return true;
  if (gSurface == Sky) gSawSky = true;
  else if (gSawSky && !gDone) {
    if (gSurface == Water) {
      if (!gSawWater && gLevel >= Medium && !gBroken) {
        gSawWater = true;
        gInside = true;
        beforeWater();
        gInside = false;
      }
    } else drawNow();
  }
  if (gSurface == Sign && gDone && !gOurSign) ourSign();
  // Our own shade is on: not twice.
  return gSurface != Shade || gBroken || !gLevel;
}

static void after() {
  if (gInside || !gScaled || !scaleLast()) return;
  gInside = true;
  scaleEnlarge();
  gInside = false;
}

static void STDMETHODCALLTYPE onDrawIndexed(ID3D11DeviceContext* c, UINT count, UINT start, INT base) {
  if (before()) context(DrawIndexedSlot, c, count, start, base);
  after();
  if (gInside || !gWorld || !gSolid || gSawSky || gShape < Still) return;
  if (gLevel >= Medium) sunSaw(gVertexShader, gShape, gSurface, count, start, base);
  if (gShape == Moving && dlssOn()) movesSaw(gVertexShader, count, start, base);
}
static void STDMETHODCALLTYPE onDraw(ID3D11DeviceContext* c, UINT count, UINT start) {
  if (before()) context(DrawSlot, c, count, start);
  after();
}
static void STDMETHODCALLTYPE onDrawInstanced(ID3D11DeviceContext* c, UINT count, UINT instances, UINT start, INT base, UINT first) {
  if (before()) context(DrawInstancedSlot, c, count, instances, start, base, first);
  after();
}

void hook(ID3D11Device* d, ID3D11DeviceContext* c) {
  if (gDevice) {
    if (gDevice == d) return;
    // The game lost its graphics card for a moment and starts over.
    gInside = true;
    forgetDevice();
    *(void***)gDevice = gDeviceReal;
    *(void***)gContext = gContextReal;
    gContext->Release();
    gDevice->Release();
    gInside = false;
    drop(gLight);
    gKinds.clear();
    gWorld = gHaveBlock = gSawSky = gDone = false;
    gBlockBuffer = nullptr;
    gPixelShader = nullptr;
    gVertexShader = nullptr;
    gDepthState = nullptr;
    gSurface = gShape = Other;
    gBroken = false;
  }
  gDevice = d;
  gContext = c;
  d->AddRef();
  c->AddRef();
  gDeviceReal = *(void***)d;
  gContextReal = *(void***)c;
  static bool filled;
  if (!filled) {
    filled = true;
    fillTables();
    gDeviceTable[CreateTexture2DSlot] = (void*)onCreateTexture2D;
    gDeviceTable[CreateViewSlot] = (void*)onCreateView;
    gDeviceTable[CreateVertexShaderSlot] = (void*)onCreateVertexShader;
    gDeviceTable[CreatePixelShaderSlot] = (void*)onCreatePixelShader;
    gDeviceTable[CheckSamplesSlot] = (void*)onCheckSamples;
    gContextTable[SetPixelShaderSlot] = (void*)onSetPixelShader;
    gContextTable[SetVertexShaderSlot] = (void*)onSetVertexShader;
    gContextTable[DrawIndexedSlot] = (void*)onDrawIndexed;
    gContextTable[DrawSlot] = (void*)onDraw;
    gContextTable[MapSlot] = (void*)onMap;
    gContextTable[DrawInstancedSlot] = (void*)onDrawInstanced;
    gContextTable[SetTargetsSlot] = (void*)onSetTargets;
    gContextTable[SetDepthStateSlot] = (void*)onSetDepthState;
    gContextTable[UpdateSlot] = (void*)onUpdate;
    gContextTable[ClearDepthSlot] = (void*)onClearDepth;
  }
  *(void***)d = gDeviceTable;
  *(void***)c = gContextTable;
  gInside = true;
  settingsCard(d, "");
#ifdef RADONFX_TESTS
  testDevice();
#endif
  gInside = false;
}
