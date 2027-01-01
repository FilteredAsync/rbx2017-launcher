// A font that came with a theme. The file was made by somebody we don't know,
// so the system never gets it: its tables and outlines are read here, with
// every place checked. As .ttf, .otf, .woff or .woff2, with TrueType or
// PostScript outlines (CFF). What can't be read is left out, and the next font
// in the theme's list is used.
#pragma once
#include "ui/raster.h"
#include "ui/text.h"
#include <map>

class FontFile {
 public:
  bool read(const Bytes& file);
  Bytes table(const char* tag) const { auto at = tables_.find(tag); return at == tables_.end() ? Bytes() : at->second; }
  bool outline(u16 glyph, Path& out, const Affine& how) const; // in the font's own units, y upwards, moved by `how`
  bool raster(u16 glyph, float size, float shift, bool lcd, text::Image& out) const;
 private:
  struct Span { size_t at = 0, size = 0; };
  struct Subrs { vector<Span> all; }; // small programs the letters share
  std::map<string, Bytes> tables_; Bytes loca_, glyf_, cff_; int em_ = 0, count_ = 0; bool longs_ = false;
  vector<Span> letters_; Subrs shared_; vector<Subrs> own_; vector<u8> group_; // CFF: a letter's program, and whose own subroutines it uses
  bool unpack(const Bytes& file, u32& kind); bool unpack2(const Bytes& file, u32& kind); bool readCff();
  bool letter(u16 glyph, Path& out, const Affine& how) const;
  bool part(u16 glyph, Path& out, const Affine& how, int deep, int& budget) const;
};
