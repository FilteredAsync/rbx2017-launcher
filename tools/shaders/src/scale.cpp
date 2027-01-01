// Resolution: the world is drawn smaller than the window and enlarged before
// the interface comes, which stays sharp. For cards the window has too many
// pixels for.
//
// The game draws the world into pictures of its own as large as the window
// (color and depth, often with 4 samples, copies for the water, ...), puts them
// together in one draw onto the window's picture, and then draws its interface
// there. Each of these pictures gets a small twin here, which is used in its
// place until that one draw: shaders, the game's and ours, only know parts of a
// whole and do not notice. enlarge() (passes.cpp) then fills the window's picture.
//
// When the game does something else than that, it gets its own pictures back
// until the setting changes, and the status file says so.
#include "radonfx.h"
#include <atomic>
#include <math.h>
#include <string.h>

extern "C" __declspec(dllexport) const char kScaleMark[] = "RADON SCALE 1"; // for the launcher: this DLL knows it

struct Twin {
  ID3D11Resource* theirs; // held: no other one gets its address meanwhile
  ID3D11ShaderResourceView *theirView, *held, *view; // held: theirView, once the game used it
  ID3D11Texture2D* t;
  ID3D11RenderTargetView* color;
  ID3D11DepthStencilView* depth;
};
static std::vector<Twin> gTwins;
static Tex gWindow; // the twin of the window's picture, which is not held: Windows wants it back when the size changes
static DXGI_FORMAT gWindowFormat;

static int gWish = 100;
static const char* gWrong;      // why it does not work
static bool gReady;             // the next world is a new frame's, not the rest of one
static bool gSmall, gLast;      // the world is being drawn, small; the next draw is the one onto the window's picture
static UINT gW, gH, gw, gh;     // the window's size and the world's
static std::atomic<bool> gStale; // the game made itself new pictures of that size
static int gLost;               // frames in a row that began, without that last draw
static UINT gCount;             // of small ones that are drawn on now
static ID3D11RenderTargetView *gTheirs[8], *gOurs[8];
static ID3D11DepthStencilView *gTheirDepth, *gOurDepth;
static D3D11_VIEWPORT gPort;    // as the game set it

static bool wrong(const char* problem) {
  gWrong = problem;
  scaleFree();
  note("scale: %s", problem);
  settingsChanged();
  return false;
}

// --- what the game makes, on several threads ---------------------------------------------------

// Which view shaders have of a picture is noted down on the picture itself.
struct Seen { ID3D11ShaderResourceView* view; D3D11_SHADER_RESOURCE_VIEW_DESC desc; };
static const GUID kSeen = { 0x5c1d6a3e, 0x2f0b, 0x4a55, { 0x9e, 0x31, 0x7d, 0x4b, 0x10, 0xc6, 0x82, 0xaf } };

void scaleMade(const D3D11_TEXTURE2D_DESC& desc) {
  if ((desc.BindFlags & (D3D11_BIND_RENDER_TARGET | D3D11_BIND_DEPTH_STENCIL)) && desc.Width == gW && desc.Height == gH) gStale = true;
}
void scaleSaw(ID3D11ShaderResourceView* view, ID3D11Texture2D* of) {
  D3D11_TEXTURE2D_DESC desc;
  of->GetDesc(&desc);
  if (!(desc.BindFlags & (D3D11_BIND_RENDER_TARGET | D3D11_BIND_DEPTH_STENCIL))) return;
  Seen seen = { view };
  view->GetDesc(&seen.desc);
  of->SetPrivateData(kSeen, sizeof seen, &seen);
  scaleMade(desc);
}

// --- the twins ---------------------------------------------------------------------------------

// The game sets a picture for its shaders once and then takes it for granted.
static void swapSeen(Twin& twin, bool ours) {
  ID3D11ShaderResourceView* now[16] = {};
  gContext->PSGetShaderResources(0, 16, now);
  for (UINT i = 0; i < 16; i++) if (now[i]) {
    if (ours && now[i] == twin.theirView) {
      if (!twin.held) (twin.held = now[i])->AddRef();
      gContext->PSSetShaderResources(i, 1, &twin.view);
    } else if (!ours && now[i] == twin.view) gContext->PSSetShaderResources(i, 1, &twin.held);
    now[i]->Release();
  }
}
static void freeTwin(Twin& twin) {
  if (twin.view) swapSeen(twin, false);
  drop(twin.view);
  drop(twin.held);
  drop(twin.color);
  drop(twin.depth);
  drop(twin.t);
  drop(twin.theirs);
}
void scaleFree() {
  for (Twin& twin : gTwins) freeTwin(twin);
  gTwins.clear();
  gWindow.free();
  gSmall = gLast = false;
  gCount = 0;
}

static ID3D11Texture2D* textureOf(ID3D11Resource* resource) {
  D3D11_RESOURCE_DIMENSION shape;
  resource->GetType(&shape);
  return shape == D3D11_RESOURCE_DIMENSION_TEXTURE2D ? (ID3D11Texture2D*)resource : nullptr;
}
static ID3D11Texture2D* textureOf(ID3D11View* view) {
  ID3D11Resource* resource;
  view->GetResource(&resource);
  resource->Release(); // the view holds it
  return textureOf(resource);
}
static bool windowSized(const D3D11_TEXTURE2D_DESC& desc) { return desc.Width == gW && desc.Height == gH && desc.MipLevels == 1 && desc.ArraySize == 1; }

static Twin* find(ID3D11Resource* theirs) {
  for (Twin& twin : gTwins) if (twin.theirs == theirs) return &twin;
  return nullptr;
}
static Twin* twinOf(ID3D11Texture2D* theirs) {
  if (Twin* twin = find(theirs)) return twin;
  D3D11_TEXTURE2D_DESC desc;
  theirs->GetDesc(&desc);
  if (!windowSized(desc) || desc.Usage != D3D11_USAGE_DEFAULT) { wrong("other"); return nullptr; }
  desc.Width = gw;
  desc.Height = gh;
  Twin twin = { theirs };
  theirs->AddRef();
  Seen seen = {};
  UINT size = sizeof seen;
  if (FAILED(theirs->GetPrivateData(kSeen, &size, &seen))) seen.view = nullptr;
  twin.theirView = seen.view;
  if (FAILED(gDevice->CreateTexture2D(&desc, nullptr, &twin.t)) || (seen.view && FAILED(gDevice->CreateShaderResourceView(twin.t, &seen.desc, &twin.view)))) {
    freeTwin(twin);
    wrong("memory");
    return nullptr;
  }
  if (twin.view) swapSeen(twin, true);
  gTwins.push_back(twin);
  return &gTwins.back();
}

// --- the frame ---------------------------------------------------------------------------------

// The world's first picture. -> does it get smaller?
static bool begin(const D3D11_TEXTURE2D_DESC& desc) {
  // Not smaller than what is still taken for the world (calls.cpp).
  const float part = gWrong ? 1.f : std::min(1.f, std::max({ gWish / 100.f, 320.f / desc.Width, 200.f / desc.Height }));
  const UINT w = (UINT)lroundf(desc.Width * part), h = (UINT)lroundf(desc.Height * part);
  if (gStale.exchange(false) || gW != desc.Width || gH != desc.Height || gw != w || gh != h) {
    scaleFree();
    gW = desc.Width;
    gH = desc.Height;
    gw = w;
    gh = h;
    note("scale: %ux%u for %ux%u", gw, gh, gW, gH);
  }
  return part < 1;
}

// What the game draws on from now on. true: ours and depth are the small ones.
bool scaleTargets(bool world, UINT count, ID3D11RenderTargetView* const* theirs, ID3D11DepthStencilView*& depth, ID3D11RenderTargetView** ours) {
  gCount = 0;
  gTheirDepth = gOurDepth = nullptr;
  gLast = false;
  ID3D11Texture2D* first = count && count <= 8 && theirs && theirs[0] ? textureOf(theirs[0]) : nullptr;
  if (!first) return false;
  D3D11_TEXTURE2D_DESC desc;
  first->GetDesc(&desc);
  const bool window = !(desc.BindFlags & D3D11_BIND_SHADER_RESOURCE);
  if (world && gReady) { gReady = false; gSmall = begin(desc); }
  if (!gSmall) { gReady = gReady || window; return false; }
  if (!windowSized(desc)) return false; // one of the game's own small ones, for what glows
  if (window) {
    if (count > 1 || depth) return wrong("other");
    if ((!gWindow.t || gWindowFormat != desc.Format) && !gWindow.make(gw, gh, gWindowFormat = desc.Format, D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE)) return wrong("memory");
    gLast = true;
    ours[0] = gWindow.r;
  } else for (UINT i = 0; i < count; i++) {
    ours[i] = nullptr;
    ID3D11Texture2D* texture = theirs[i] ? textureOf(theirs[i]) : nullptr;
    if (!texture) continue;
    Twin* twin = twinOf(texture);
    if (!twin) return false;
    if (!twin->color) {
      D3D11_RENDER_TARGET_VIEW_DESC view;
      theirs[i]->GetDesc(&view);
      if (FAILED(gDevice->CreateRenderTargetView(twin->t, &view, &twin->color))) return wrong("memory");
    }
    ours[i] = twin->color;
  }
  if (depth) {
    ID3D11Texture2D* texture = textureOf(depth);
    Twin* twin = texture ? twinOf(texture) : nullptr;
    if (!twin) return false;
    if (!twin->depth) {
      D3D11_DEPTH_STENCIL_VIEW_DESC view;
      depth->GetDesc(&view);
      if (FAILED(gDevice->CreateDepthStencilView(twin->t, &view, &twin->depth))) return wrong("memory");
    }
    gTheirDepth = depth;
    gOurDepth = depth = twin->depth;
  }
  for (UINT i = 0; i < count; i++) { gTheirs[i] = theirs[i]; gOurs[i] = ours[i]; }
  gCount = count;
  return true;
}

ID3D11RenderTargetView* scaleColor(ID3D11RenderTargetView* theirs) {
  for (UINT i = 0; i < gCount; i++) if (gTheirs[i] == theirs) return gOurs[i];
  return theirs;
}
ID3D11DepthStencilView* scaleClear(ID3D11DepthStencilView* theirs) {
  if (!gCount || !gOurDepth || theirs != gTheirDepth) return theirs;
  if (++gLost > 3) { wrong("other"); return theirs; } // the world starts over, and nobody saw the last one
  return gOurDepth;
}

void scalePort(D3D11_VIEWPORT& port) {
  gPort = port;
  if (!gCount) return;
  const float x = (float)gw / gW, y = (float)gh / gH;
  port.TopLeftX *= x;
  port.Width *= x;
  port.TopLeftY *= y;
  port.Height *= y;
}

ID3D11ShaderResourceView* scaleView(ID3D11ShaderResourceView* theirs) {
  for (Twin& twin : gTwins) if (twin.theirView == theirs) {
    if (!twin.held) (twin.held = theirs)->AddRef();
    return twin.view;
  }
  return theirs;
}

// What the game tells its shaders. For a draw over a whole picture it begins with
// that picture's size, by which some of them find the pixel they read: one with
// several samples has no other way.
const void* scaleConstants(ID3D11Resource* buffer, const void* data) {
  D3D11_RESOURCE_DIMENSION shape;
  if (!gCount || (buffer->GetType(&shape), shape != D3D11_RESOURCE_DIMENSION_BUFFER)) return data;
  D3D11_BUFFER_DESC desc;
  static float ours[64];
  ((ID3D11Buffer*)buffer)->GetDesc(&desc);
  if (!(desc.BindFlags & D3D11_BIND_CONSTANT_BUFFER) || desc.ByteWidth > sizeof ours) return data;
  const float* theirs = (const float*)data;
  if (theirs[0] != gW || theirs[1] != gH || fabsf(theirs[2] * gW - 1) > 1e-3f || fabsf(theirs[3] * gH - 1) > 1e-3f) return data;
  memcpy(ours, data, desc.ByteWidth);
  ours[0] = (float)gw;
  ours[1] = (float)gh;
  ours[2] = 1.f / gw;
  ours[3] = 1.f / gh;
  return ours;
}

// The game copies a picture; whole: all of it.
void scaleCopy(ID3D11Resource*& to, ID3D11Resource*& from, bool whole) {
  if (!gSmall) return;
  Twin *source = find(from), *target = find(to);
  if (!source && !target) return;
  if (!source || !whole) { wrong("other"); return; }
  ID3D11Texture2D *ours = source->t, *texture = textureOf(to);
  if (!target && texture) target = twinOf(texture); // this moves the others
  if (!target) { if (!gWrong) wrong("other"); return; }
  from = ours;
  to = target->t;
}

bool scaleLast() { return gLast; }
void scaleEnlarge() {
  if (!enlarge(gWindow.s, gTheirs[0], gPort)) { wrong("memory"); return; }
  gLast = gSmall = false;
  gReady = true;
  gCount = 0;
  gLost = 0;
}

bool scaleOn() { return (gWish < 100 && !gWrong) || !gTwins.empty(); }
void scaleSet(int percent) {
  if (percent == gWish) return;
  gWish = percent;
  gWrong = nullptr;
  gLost = 0;
  gReady = false;
}
void scaleStatus(std::string& out) {
  if (gWish < 100) out += "scale=" + std::to_string(gWish) + " " + (gWrong ? gWrong : "ok") + "\n";
}
