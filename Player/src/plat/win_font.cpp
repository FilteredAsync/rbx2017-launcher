// Letters on Windows: DirectWrite finds the fonts and makes the small pictures.
#include "plat/win.h"
#include "ui/text.h"
#include <dwrite.h>

namespace {
template <class T> struct Com { T* p = nullptr; ~Com() { if (p) p->Release(); } T* operator->() const { return p; } T** operator&() { return &p; } explicit operator bool() const { return p != nullptr; } T* take() { T* q = p; p = nullptr; return q; } };
IDWriteFactory* factory() {
  static IDWriteFactory* f = [] {
    IDWriteFactory* out = nullptr;
    using Create = HRESULT(WINAPI*)(DWRITE_FACTORY_TYPE, REFIID, IUnknown**);
    if (auto create = dllFunction<Create>("dwrite.dll", "DWriteCreateFactory")) create(DWRITE_FACTORY_TYPE_ISOLATED, __uuidof(IDWriteFactory), (IUnknown**)&out);
    return out;
  }();
  return f;
}
IDWriteFontCollection* collection() { static IDWriteFontCollection* c = [] { IDWriteFontCollection* out = nullptr; if (factory()) factory()->GetSystemFontCollection(&out, FALSE); return out; }(); return c; }
struct One { IDWriteFontFace* face; int weight; };
vector<One> all;
}

namespace fonts {
int open(const string& file) {
  if (!factory()) return -1;
  Com<IDWriteFontFile> f; IDWriteFontFile* list[1];
  if (FAILED(factory()->CreateFontFileReference(wide(file).c_str(), nullptr, &f))) return -1;
  BOOL ok = FALSE; DWRITE_FONT_FILE_TYPE type; DWRITE_FONT_FACE_TYPE kind; UINT32 n = 0;
  if (FAILED(f->Analyze(&ok, &type, &kind, &n)) || !ok || !n) return -1;
  list[0] = f.p; IDWriteFontFace* face = nullptr;
  if (FAILED(factory()->CreateFontFace(kind, 1, list, 0, DWRITE_FONT_SIMULATIONS_NONE, &face))) return -1;
  all.push_back({face, 0});
  return (int)all.size() - 1;
}
int installed(const string& family, int weight) {
  if (!collection()) return -1;
  UINT32 at = 0; BOOL there = FALSE;
  if (FAILED(collection()->FindFamilyName(wide(family).c_str(), &at, &there)) || !there) return -1;
  Com<IDWriteFontFamily> fam; Com<IDWriteFont> font; IDWriteFontFace* face = nullptr;
  if (FAILED(collection()->GetFontFamily(at, &fam)) || FAILED(fam->GetFirstMatchingFont((DWRITE_FONT_WEIGHT)weight, DWRITE_FONT_STRETCH_NORMAL, DWRITE_FONT_STYLE_NORMAL, &font)) || FAILED(font->CreateFontFace(&face))) return -1;
  int has = font->GetWeight();
  if (font->GetSimulations() & DWRITE_FONT_SIMULATIONS_BOLD) has = 400; // ours is the same on both systems
  all.push_back({face, has});
  return (int)all.size() - 1;
}
Bytes table(int font, const char* tag) {
  const void* data = nullptr; UINT32 size = 0; void* context = nullptr; BOOL there = FALSE; Bytes out;
  u32 t = (u8)tag[0] | (u8)tag[1] << 8 | (u8)tag[2] << 16 | (u32)(u8)tag[3] << 24;
  if (SUCCEEDED(all[font].face->TryGetFontTable(t, &data, &size, &context, &there)) && there) { out.assign((const u8*)data, (const u8*)data + size); all[font].face->ReleaseFontTable(context); }
  return out;
}
bool synthetic(int font, int weight) { return all[font].weight && all[font].weight < 550 && weight >= 600; }

bool raster(int font, u16 glyph, float size, float shift, bool lcd, text::Image& out) {
  FLOAT adv = 0; DWRITE_GLYPH_OFFSET off{0, 0}; UINT16 g = glyph;
  DWRITE_GLYPH_RUN run{all[font].face, size, 1, &g, &adv, &off, FALSE, 0};
  Com<IDWriteGlyphRunAnalysis> a;
  if (FAILED(factory()->CreateGlyphRunAnalysis(&run, 1, nullptr, DWRITE_RENDERING_MODE_CLEARTYPE_NATURAL_SYMMETRIC, DWRITE_MEASURING_MODE_NATURAL, shift, 0, &a))) return false;
  RECT r; if (FAILED(a->GetAlphaTextureBounds(DWRITE_TEXTURE_CLEARTYPE_3x1, &r)) || r.right <= r.left || r.bottom <= r.top || r.right - r.left > 4096 || r.bottom - r.top > 4096) return false;
  out.x = r.left; out.y = r.top; out.w = r.right - r.left; out.h = r.bottom - r.top;
  vector<u8> t((size_t)out.w * out.h * 3);
  if (FAILED(a->CreateAlphaTexture(DWRITE_TEXTURE_CLEARTYPE_3x1, &r, t.data(), (UINT32)t.size()))) { out.w = 0; return false; }
  if (lcd) out.a = std::move(t);
  else { out.a.resize((size_t)out.w * out.h); for (size_t i = 0; i < out.a.size(); i++) out.a[i] = u8((t[i * 3] + t[i * 3 + 1] + t[i * 3 + 2] + 1) / 3); }
  return true;
}
const vector<string>& others() { static const vector<string> o{"Segoe UI", "Segoe UI Symbol", "Segoe UI Emoji", "Microsoft YaHei", "Meiryo", "Yu Gothic", "Malgun Gothic", "MS Gothic", "SimSun", "Gulim", "Tahoma", "Nirmala UI", "Leelawadee UI", "Ebrima", "Gadugi", "Arial Unicode MS", "Lucida Sans Unicode", "MingLiU", "Cambria Math"}; return o; }
string genericName(const string& css) { string n = lower(css); return n == "sans-serif" ? "Arial" : n == "serif" ? "Times New Roman" : n == "monospace" ? "Consolas" : n == "system-ui" ? "Segoe UI" : css; }
}
