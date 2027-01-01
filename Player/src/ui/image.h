// Pictures: PNG, JPEG, WebP, GIF (the first frame of moving ones) and SVG, read
// by our own code.
// Every size and count in a file is checked: pictures come from other players.
#pragma once
#include "ui/raster.h"

BitmapRef readImage(const Bytes& data, string& problem); // not SVG
BitmapRef readWebp(const Bytes& data, string& problem);
bool looksLikeSvg(const Bytes& data);
Bytes writePng(const Surface& s); // alpha taken back out

// A drawing that is made at the size it is shown at.
class Svg {
 public:
  static std::shared_ptr<Svg> read(string_view text);
  float w = 0, h = 0; // its own size, from width/height or the viewBox
  // current: what currentColor is.
  BitmapRef draw(int w, int h, Color current = 0xFF000000) const;
 private:
  struct Shape { Path path; Color fill, stroke; bool fillCurrent, strokeCurrent, evenOdd; float width, alpha; };
  vector<Shape> shapes_;
  float vx_ = 0, vy_ = 0, vw_ = 0, vh_ = 0;
  friend struct SvgReader;
};
using SvgRef = std::shared_ptr<Svg>;
bool readColor(string_view text, Color& out, bool* current = nullptr); // CSS colors
