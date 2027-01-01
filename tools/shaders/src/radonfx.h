// Radon's game graphics: shared by all parts of the DLL. README.md says how it works.
#pragma once
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <d3d11.h>
#include <stdint.h>
#include <stdio.h>
#include <algorithm>
#include <array>
#include <initializer_list>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>
#include "../dlss/share.h"

enum Level { Off, Low, Medium, High, Rays };
extern const char* const kLevels[5]; // their names in the settings file
extern const char* const kNames[5];  // and for players

// What the game draws with a shader (kinds.txt knows them by checksum).
enum Kind : uint8_t {
  Other, Sky, Water, Sign, Interface, Shade, Blob, // pixel shaders: Shade is the game's own corner shade, Blob its shadows under players
  Neon, Mirror, Metal, Polished, Plastic,     // surfaces that glow or shine
  Still, Moving, Ground,                      // vertex shaders: parts that stand still, parts with their own places, terrain
};

template <class T> void drop(T*& p) { if (p) { p->Release(); p = nullptr; } }

// --- calls.cpp: the game's device and what it is drawing now
extern ID3D11Device* gDevice;
extern ID3D11DeviceContext* gContext;
extern bool gInside;  // our own calls: not to be looked at
extern bool gBroken;  // something does not work on this card: leave the picture alone until the level changes

// The game's constants for the whole picture, as its shaders have them.
struct GameBlock {
  float view[4][4];
  float right[4], up[4], back[4], camera[4], ambient[4], sun[4], sunDirection[4], backLight[4];
  float fog[4], fogColor[4], lightBorder[4], lightMap[4][4], fade[4], outline[4], blob[3][4];
};
static_assert(sizeof(GameBlock) == 384, "the size of the game's block");

struct Frame {
  GameBlock game;
  ID3D11Resource *color, *depth;
  UINT width, height, samples;
  ID3D11ShaderResourceView* light; // the game's light around the camera (3D)
  GameBlock drawn;                 // game as it was drawn: to the side when DLSS is on
};
extern Frame gFrame;
void hook(ID3D11Device* device, ID3D11DeviceContext* context);

// --- passes.cpp: our picture
struct Tex {
  ID3D11Texture2D* t = nullptr;
  ID3D11ShaderResourceView* s = nullptr;
  ID3D11UnorderedAccessView* u = nullptr;
  ID3D11RenderTargetView* r = nullptr;
  UINT w = 0, h = 0;
  bool make(UINT width, UINT height, DXGI_FORMAT format, UINT bind, UINT samples = 1, UINT more = 0);
  void free();
};
bool prepare();     // textures for this level and size; false when there is nothing to draw with
void draw();        // everything, between the world and what is see-through
void beforeWater(); // keeps what lies under water
ID3D11PixelShader* signShader(); // for signs after draw(); nullptr: draw() did nothing
void signsDone();
bool effectSight(); // before the first one of a frame
void runEffect(ID3D11ComputeShader* code, Tex& in, Tex& out);
ID3D11Buffer* effectFacts(); // all an effect gets to know besides the pictures
void card(ID3D11ShaderResourceView* picture, int width, int height, float left, float up); // onto what the game draws on now, that far from its bottom right corner
bool enlarge(ID3D11ShaderResourceView* world, ID3D11RenderTargetView* window, const D3D11_VIEWPORT& port); // and from then on the game draws there
void freePictures();
void forgetDevice(); // the game made itself a new one

// --- sun.cpp: shadows. The game's own draws once more, seen from the sun
struct SunBlock {
  float row[3][3][4]; // for each of the pictures: the world to its u, v and depth
  float info[3][4];   // one pixel in studs, its whole depth in studs, half its size in studs, 1 when it is there
};
extern bool gFlat; // this game has no shadows (hlsl/sunny.hlsl): it gets none from us
extern SunBlock gSun;
extern ID3D11ShaderResourceView* gSunMap;
void sunNewFrame();
void sunSaw(ID3D11VertexShader* shader, Kind shape, Kind surface, UINT count, UINT start, INT base); // one of the game's draws
void sunConstants(ID3D11Buffer* buffer, const void* data, UINT bytes); // the game fills a constant buffer
const std::vector<uint8_t>* sunConstantsOf(ID3D11Buffer* buffer);
void sunWrote(ID3D11Resource* resource);                               // the game changes something
void sunDraw();
bool sunShines(); // there were shadows in the last frame
bool sunMark(ID3D11RenderTargetView* mask, ID3D11DepthStencilView* depth); // what shines or glows
void sunFree();

// --- effects.cpp: players' own effects
void effectsRun(Tex*& picture, Tex*& other);
void effectsFree();
struct EffectWish { std::string file; float sliders[8]; };
void effectsSet(const std::vector<EffectWish>& wishes); // from the settings file
void effectsStatus(std::string& out);

// How long something takes on the card, known a few frames later.
struct CardTimer {
  ID3D11Query *whole = nullptr, *from = nullptr, *to = nullptr;
  int of = -1; // what it measures, -1: free
  bool start(int what);
  void stop();
  int ready(double& ms); // -> of what, -1: not yet, or it is of no use
  void free();
};

// --- pack.cpp: whole passes of ours from a signed file
void packSet(const std::string& file, const float* sliders); // from the settings file
bool packBegin();                                   // the frame's constants are set, its passes start; false: without one
bool packInstead(int step, Tex& out, Tex* second);  // drew its own for this pass of the level
void packAfter(int step);                           // draws what comes after it
void packEnd();
void packDrop(); // its pictures
void packFree(); // everything of this device
void packStatus(std::string& out);
// passes.cpp's side of it:
int stepNamed(const char* name);
int pictureNamed(const char* name);
ID3D11ShaderResourceView* pictureAt(int named);
Tex* nextPicture(); // what comes after the finished picture goes in here, and then it is the finished one
void turnPicture();
void runPack(ID3D11ComputeShader* code, ID3D11ShaderResourceView* const* in, size_t count, Tex& out, Tex* second);

// --- dlss.cpp: NVIDIA's smooth edges, in a program of its own
struct DlssPictures { Tex color, depth, motion, fresh, out; };
void dlssSet(const std::string& helper, bool newer); // where the helper is ("": not wanted), DLSS 4.5 instead of 4
bool dlssWanted();
void dlssNewFrame();
bool dlssOn();                 // for the picture the game draws now
void dlssShake(GameBlock& block);
const float* dlssShaken();     // in pixels
DlssPictures& dlssPictures();
bool dlssRun(bool cut);        // color, depth and motion are there -> out is
void dlssStatus(std::string& out);
void dlssForgetDevice();

// --- moves.cpp: for DLSS, what moves by itself
struct MoveDraw { ID3D11VertexShader* vertex; ID3D11PixelShader* pixel; ID3D11InputLayout* layout; ID3D11BlendState* plain; };
void movesShader(ID3D11VertexShader* shader, const void* code, size_t size);
void movesNewFrame();
void movesSaw(ID3D11VertexShader* shader, UINT count, UINT start, INT base);
ID3D11ShaderResourceView* movesDraw(const GameBlock& now, const GameBlock& before, ID3D11DepthStencilView* depth, ID3D11Buffer* facts, const MoveDraw& with);
void movesFree(bool device);

// --- scale.cpp: the world smaller than the window
void scaleSet(int percent); // from the settings file
bool scaleOn();             // the calls below are needed
void scaleMade(const D3D11_TEXTURE2D_DESC& desc);                   // the game made one like this,
void scaleSaw(ID3D11ShaderResourceView* view, ID3D11Texture2D* of); // and this, on any thread
bool scaleTargets(bool world, UINT count, ID3D11RenderTargetView* const* theirs, ID3D11DepthStencilView*& depth, ID3D11RenderTargetView** ours);
ID3D11RenderTargetView* scaleColor(ID3D11RenderTargetView* theirs); // what is in its place, or itself
ID3D11DepthStencilView* scaleClear(ID3D11DepthStencilView* theirs);
ID3D11ShaderResourceView* scaleView(ID3D11ShaderResourceView* theirs);
void scalePort(D3D11_VIEWPORT& port);
const void* scaleConstants(ID3D11Resource* buffer, const void* data);
void scaleCopy(ID3D11Resource*& to, ID3D11Resource*& from, bool whole);
bool scaleLast();    // the world is now drawn onto the window's picture
void scaleEnlarge(); // that has happened
void scaleFree();
void scaleStatus(std::string& out);

// --- toast.cpp: a word when the level changes
void toast(const std::string& text);
void toastDraw(); // the game is about to draw its interface
void toastNewFrame();
void toastFree();

// --- menu.cpp: the rows in the game's own menu
extern const int kRates[5];
void menuStart();
void menuShow(int level, int rate); // what the rows should say; level 8: this card cannot do it, rate -1: no news
void menuPace(int rate);
bool menuPicked(int& level, int& rate);

// --- settings.cpp
extern int gLevel;
extern float gStrength;
bool settingsStart(); // false: nobody asked for us, stay out of the way
void settingsCard(ID3D11Device* device, const char* problem); // "card": too old for all this
void settingsLook();  // now and then: did the file change?
void settingsChanged(); // write the status file again
std::wstring wide(const std::string& text);

// --- small things
#ifdef RADONFX_TESTS
void testStart();
bool testWanted();
void testDevice();
void note(const char* format, ...);
void tick(const char* name);
void testFrameStart();
void testFrameEnd();
IDXGIAdapter* testCard();
void testBlock(GameBlock& block);
bool testFull(UINT pixels);
#else
inline void note(const char*, ...) {}
inline void tick(const char*) {}
inline void testFrameStart() {}
inline void testFrameEnd() {}
#endif
