// "Shaders: Increased to High", at the bottom right for two seconds, like the
// client's own message when the graphics quality changes: the same size, place,
// letters and way of coming in. Drawn right before the game's interface.
#include "radonfx.h"
#include <math.h>

static const int WIDTH = 200, HEIGHT = 64, GAP = 4;
static const float MOVE = 0.35f, STAY = 2;

static Tex gCard;
static std::string gText;    // wanted, not drawn yet
static ULONGLONG gSince;     // when it came, 0: none
static bool gDrawn;          // in this frame

static HFONT font(const char* file, int height, int weight) {
  wchar_t path[MAX_PATH + 64];
  DWORD length = GetModuleFileNameW(nullptr, path, MAX_PATH);
  while (length && path[length - 1] != L'\\') length--;
  wcscpy_s(path + length, _countof(path) - length, (L"content\\fonts\\" + wide(file)).c_str());
  AddFontResourceExW(path, FR_PRIVATE, nullptr); // the game's own; Windows takes another one when it is not there
  return CreateFontW(height, 0, 0, 0, weight, FALSE, FALSE, FALSE, DEFAULT_CHARSET, OUT_TT_PRECIS, CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY, DEFAULT_PITCH, L"Source Sans Pro");
}

// White letters on black at 30%.
static bool make(const std::string& text) {
  BITMAPINFO info = {};
  info.bmiHeader = { sizeof info.bmiHeader, WIDTH, -HEIGHT, 1, 32, BI_RGB };
  void* bits = nullptr;
  HDC dc = CreateCompatibleDC(nullptr);
  HBITMAP bitmap = dc ? CreateDIBSection(dc, &info, DIB_RGB_COLORS, &bits, nullptr, 0) : nullptr;
  if (!bitmap || !bits) { if (dc) DeleteDC(dc); return false; }
  HGDIOBJ oldBitmap = SelectObject(dc, bitmap);
  memset(bits, 0, WIDTH * HEIGHT * 4);
  SetTextColor(dc, 0xffffff);
  SetBkMode(dc, TRANSPARENT);
  static HFONT title = font("SourceSansPro-Bold.ttf", 18, FW_BOLD), line = font("SourceSansPro-Regular.ttf", 14, FW_NORMAL);
  RECT top = { 0, 11, WIDTH, 29 }, below = { 10, 33, WIDTH - 10, 61 };
  HGDIOBJ oldFont = SelectObject(dc, title);
  DrawTextW(dc, L"Shaders", -1, &top, DT_CENTER | DT_SINGLELINE | DT_NOPREFIX);
  SelectObject(dc, line);
  DrawTextW(dc, wide(text).c_str(), -1, &below, DT_CENTER | DT_WORDBREAK | DT_NOPREFIX);
  GdiFlush();
  std::vector<uint8_t> pixels(WIDTH * HEIGHT * 4);
  for (int i = 0; i < WIDTH * HEIGHT; i++) {
    uint8_t letter = ((uint8_t*)bits)[i * 4 + 1];
    pixels[i * 4] = pixels[i * 4 + 1] = pixels[i * 4 + 2] = letter;
    pixels[i * 4 + 3] = (uint8_t)(letter + (255 - letter) * 3 / 10);
  }
  SelectObject(dc, oldFont);
  SelectObject(dc, oldBitmap);
  DeleteObject(bitmap);
  DeleteDC(dc);
  if (!gCard.t && !gCard.make(WIDTH, HEIGHT, DXGI_FORMAT_R8G8B8A8_UNORM, D3D11_BIND_SHADER_RESOURCE)) return false;
  gContext->UpdateSubresource(gCard.t, 0, nullptr, pixels.data(), WIDTH * 4, 0);
  return true;
}

void toast(const std::string& text) { gText = text; }

void toastNewFrame() { gDrawn = false; }

static float ease(float t) { return t <= 0 ? 0 : t >= 1 ? 1 : 0.5f - 0.5f * cosf(t * 3.14159265f); }

void toastDraw() {
  if (gDrawn || (!gSince && gText.empty())) return;
  gDrawn = true;
  ULONGLONG now = GetTickCount64();
  if (!gText.empty()) {
    // One that is still there only changes its words.
    float shown = (now - gSince) / 1000.f;
    if (!make(gText)) { gText.clear(); gSince = 0; return; }
    gText.clear();
    gSince = gSince && shown > MOVE && shown < MOVE + STAY ? now - (ULONGLONG)(MOVE * 1000) : now;
  }
  float at = (now - gSince) / 1000.f, in = ease(at / MOVE) - ease((at - MOVE - STAY) / MOVE);
  if (at > STAY + MOVE * 2) { gSince = 0; return; }
  card(gCard.s, WIDTH, HEIGHT, (WIDTH + GAP) * in, HEIGHT + GAP);
}

void toastFree() { gCard.free(); gSince = 0; }
