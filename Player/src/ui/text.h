// Fonts and letters. Which glyph stands for a letter, how wide it is and which
// pairs move closer is read from the font's own tables, the same on both
// systems; the system only makes the small pictures of the letters.
#pragma once
#include "ui/node.h"

namespace text {
struct Metrics { float up, down, gap; }; // share of the size

void gameFonts(const string& folder); // Source Sans Pro comes with the game's files
// Fonts a theme brings, for its own family names.
struct Brought { string family; int lightest = 400, boldest = 400; Bytes file; };
void themeFonts(const vector<Brought>& all);
int face(u16 family, u16 weight, u32 letter = 0); // one that has the letter
u16 glyphOf(int face, u32 letter);
float advance(int face, u16 glyph);          // share of the size
float kern(int face, u16 left, u16 right);
const Metrics& metrics(u16 family, u16 weight);
float lineHeight(const Style& s);

struct Image { int x = 0, y = 0, w = 0, h = 0; vector<u8> a; }; // x, y from the pen; three values a pixel with lcd
const Image& image(int face, u16 glyph, float size, int quarter, bool lcd);
// A letter in several colors (emoji): its layers, empty when it has none.
struct ColorLayer { u16 glyph; Color color; bool current; };
const vector<ColorLayer>& layers(int face, u16 glyph);
void forgetImages();
extern float contrast, gamma; // of small letters

// keep: spaces and line ends stay as they are. lastSpace: a space came before.
void shape(const Style& s, string_view words, bool keep, bool& lastSpace, vector<Glyph>& out);
float width(const Style& s, string_view words); // on one line
// Arabic and Hebrew run from right to left. Places in a line of n letters, from its left end:
float placeOf(const Glyph* g, size_t n, size_t i);  // where the caret stands before letter i
size_t letterAt(const Glyph* g, size_t n, float x); // the letter a click at x goes before
void covered(const Glyph* g, size_t n, size_t a, size_t b, const std::function<void(float, float)>& part); // what the letters from a to b cover
// Draws glyphs from a pen position in device pixels.
void draw(Canvas& c, const Glyph* g, size_t n, float x, float baseline, float size, float scale, float spacing, Color color, bool lcd);
}

// What the system does (plat/*_font.cpp).
namespace fonts {
int open(const string& file);                          // -1: no font
int installed(const string& family, int weight);       // -1: not there
Bytes table(int font, const char* tag);
bool raster(int font, u16 glyph, float size, float shift, bool lcd, text::Image& out);
bool synthetic(int font, int weight);                  // no bold of its own
const vector<string>& others();                        // families to look for strange letters in
string genericName(const string& css);                 // "sans-serif" -> a family
}
