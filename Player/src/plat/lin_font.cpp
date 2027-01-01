// Letters on Linux: fontconfig finds the fonts, FreeType makes the small pictures.
#include "ui/text.h"
#include <ft2build.h>
#include FT_FREETYPE_H
#include FT_TRUETYPE_TABLES_H
#include FT_OUTLINE_H
#include FT_LCD_FILTER_H
#include <fontconfig/fontconfig.h>

namespace {
FT_Library lib() { static FT_Library l = [] { FT_Library x = nullptr; FT_Init_FreeType(&x); return x; }(); return l; }
struct One { FT_Face face; int weight; };
vector<One> all;
int add(const char* file, int index, int weight) { FT_Face f; if (FT_New_Face(lib(), file, index, &f)) return -1; all.push_back({f, weight}); return (int)all.size() - 1; }
}
namespace fonts {
int open(const string& file) { return add(file.c_str(), 0, 0); }
int installed(const string& family, int weight) {
  static FcConfig* config = FcInitLoadConfigAndFonts();
  FcPattern* p = FcPatternCreate();
  FcPatternAddString(p, FC_FAMILY, (const FcChar8*)family.c_str());
  FcPatternAddInteger(p, FC_WEIGHT, weight >= 700 ? FC_WEIGHT_BOLD : weight >= 600 ? FC_WEIGHT_DEMIBOLD : weight >= 400 ? FC_WEIGHT_REGULAR : FC_WEIGHT_LIGHT);
  FcPatternAddBool(p, FC_SCALABLE, FcTrue);
  FcConfigSubstitute(config, p, FcMatchPattern); FcDefaultSubstitute(p);
  FcResult r; FcPattern* m = FcFontMatch(config, p, &r);
  FcPatternDestroy(p);
  if (!m) return -1;
  FcChar8 *file = nullptr, *name = nullptr; int index = 0, w = FC_WEIGHT_REGULAR, out = -1;
  FcPatternGetString(m, FC_FILE, 0, &file); FcPatternGetString(m, FC_FAMILY, 0, &name); FcPatternGetInteger(m, FC_INDEX, 0, &index); FcPatternGetInteger(m, FC_WEIGHT, 0, &w);
  // fontconfig always has an answer; only the font's own family counts, or the system's for a general name
  bool general = family == "sans-serif" || family == "serif" || family == "monospace";
  if (file && (general || (name && sameNoCase((const char*)name, family)))) out = add((const char*)file, index, w >= FC_WEIGHT_DEMIBOLD ? 700 : 400);
  FcPatternDestroy(m);
  return out;
}
Bytes table(int font, const char* tag) {
  FT_ULong size = 0, t = (FT_ULong)(u8)tag[0] << 24 | (u8)tag[1] << 16 | (u8)tag[2] << 8 | (u8)tag[3]; Bytes out;
  if (FT_Load_Sfnt_Table(all[font].face, t, 0, nullptr, &size) || !size) return out;
  out.resize(size);
  if (FT_Load_Sfnt_Table(all[font].face, t, 0, out.data(), &size)) out.clear();
  return out;
}
bool synthetic(int font, int weight) { return all[font].weight && all[font].weight < 600 && weight >= 600; }
bool raster(int font, u16 glyph, float size, float shift, bool lcd, text::Image& out) {
  FT_Face f = all[font].face;
  if (FT_Set_Char_Size(f, 0, (FT_F26Dot6)(size * 64 + .5f), 72, 72)) return false;
  if (FT_Load_Glyph(f, glyph, FT_LOAD_NO_HINTING | FT_LOAD_NO_BITMAP)) return false;
  if (f->glyph->format != FT_GLYPH_FORMAT_OUTLINE) return false;
  FT_Outline_Translate(&f->glyph->outline, (FT_Pos)(shift * 64), 0);
  // Three times as wide, then mixed with the neighbours: works without FreeType's own filter.
  FT_Matrix wide3{3 * 65536, 0, 0, 65536}; FT_Outline_Transform(&f->glyph->outline, &wide3);
  if (FT_Render_Glyph(f->glyph, FT_RENDER_MODE_NORMAL)) return false;
  const FT_Bitmap& b = f->glyph->bitmap;
  if (!b.width || !b.rows) return false;
  int left = f->glyph->bitmap_left, x0 = (int)floor((left - 2) / 3.0), x1 = (int)ceil((left + (int)b.width + 2) / 3.0);
  out.x = x0; out.y = -f->glyph->bitmap_top; out.w = x1 - x0; out.h = (int)b.rows;
  out.a.assign((size_t)out.w * out.h * (lcd ? 3 : 1), 0);
  for (int y = 0; y < out.h; y++) {
    const u8* from = b.buffer + y * b.pitch;
    auto at = [&](int i) { i -= left; return i < 0 || i >= (int)b.width ? 0 : (int)from[i]; };
    for (int x = 0; x < out.w; x++) {
      int i = (x0 + x) * 3;
      if (!lcd) { out.a[(size_t)y * out.w + x] = u8((at(i) + at(i + 1) + at(i + 2)) / 3); continue; }
      for (int k = 0; k < 3; k++) { int j = i + k; out.a[((size_t)y * out.w + x) * 3 + k] = u8((at(j - 2) + at(j + 2) + 2 * (at(j - 1) + at(j + 1)) + 3 * at(j)) / 9); }
    }
  }
  return true;
}
const vector<string>& others() { static const vector<string> o{"sans-serif", "DejaVu Sans", "Noto Sans", "Noto Sans CJK JP", "Noto Sans CJK SC", "WenQuanYi Zen Hei", "Droid Sans Fallback", "Noto Sans Symbols", "Noto Sans Symbols2", "Symbola", "FreeSans", "Unifont"}; return o; }
string genericName(const string& css) { string n = lower(css); return n == "arial" || n == "segoe ui" || n == "tahoma" || n == "helvetica" ? "sans-serif" : n == "consolas" || n == "courier new" ? "monospace" : n == "system-ui" ? "sans-serif" : css; }
}
