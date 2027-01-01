// How things look: the style sheets (the ones the launcher always had, the
// website's own notation) and what comes out of them for one node.
// Only what our sheets use is known here; css.cpp says what that is.
#pragma once
#include "ui/raster.h"

using Atom = u32; // a word as a number
Atom atom(string_view word);
const string& wordOf(Atom a);

struct Node;

// A length: pixels plus a share of the box around it, or one of the words.
struct Len {
  enum Kind : u8 { Set, Auto, None, MinContent, MaxContent, FitContent };
  float px = 0, pct = 0;
  Kind kind = Set;
  static Len autoLen() { Len l; l.kind = Auto; return l; }
  static Len none() { Len l; l.kind = None; return l; }
  bool isAuto() const { return kind == Auto; }
  bool set() const { return kind == Set; }
  float of(float whole) const { return px + pct * whole; }
  bool operator==(const Len& o) const { return px == o.px && pct == o.pct && kind == o.kind; }
};

enum class Display : u8 { None, Block, Inline, InlineBlock, Flex, InlineFlex, Grid, InlineGrid };
enum class Position : u8 { Static, Relative, Absolute, Fixed, Sticky };
enum class Overflow : u8 { Visible, Hidden, Auto };
enum class Align : u8 { Auto, Stretch, Start, Center, End, Baseline, Between, Around, Normal };
enum class TextAlign : u8 { Start, Center, End };
enum class White : u8 { Normal, Nowrap, Pre, PreWrap };
enum class Cursor : u8 { Auto, Default, Pointer, Text, Grab, Grabbing };
enum class Fit : u8 { Fill, Cover, Contain };

struct Shadow { float x, y, blur, spread; Color color; bool inset, current; };
struct Track { // one column of a grid
  enum Kind : u8 { Px, Fr, AutoT, MinMax } kind = AutoT;
  float px = 0, pct = 0, fr = 0; // MinMax: px is the least, fr or max the most
  float max = -1;
};
struct Picture;
struct Layer { // one background picture
  enum Kind : u8 { NoneL, Url, Gradient } kind = NoneL;
  string url;
  float angle = 180; bool repeating = false;
  struct S { Color color; bool hasAt; Len at; };
  vector<S> stops;
  enum Size : u8 { Natural, Cover, Contain, Given } size = Natural;
  Len w, h, x, y;
  bool repeat = true, fixed = false;
  mutable std::shared_ptr<Picture> picture; // once it was painted
};
struct Anim { Atom name = 0; float seconds = 0, delay = 0; bool alternate = false; };
struct Transition { Atom what; float seconds, delay; };

// What only few nodes have, apart so that the others stay small.
struct Rare {
  vector<Shadow> shadows;
  vector<Layer> layers, mask;
  vector<Track> columns; // of a grid
  int fill = 0;          // repeat(auto-fill, ...): how many tracks at the end repeat
  float blur = 0, brightness = 1;
  vector<Transition> transitions;
  Anim anim;
  string content;
  bool hasContent = false;
  bool operator==(const Rare&) const;
};

struct VarScope { // --names, those around it included
  std::shared_ptr<VarScope> up;
  vector<std::pair<Atom, string>> vars;
  const string* find(Atom a) const { for (auto* s = this; s; s = s->up.get()) for (auto& v : s->vars) if (v.first == a) return &v.second; return nullptr; }
};

struct Style {
  // handed down
  Color color = 0xFF000000;
  u16 family = 0; // fontFamily()
  u16 weight = 400;
  float size = 16, lineHeight = -1 /* -1: the font's own, < -1: never */, spacing = 0;
  bool lineFactor = false; // lineHeight is a number, not pixels
  TextAlign align = TextAlign::Start;
  White white = White::Normal;
  bool anywhere = false, upper = false, hidden = false, selectable = false, disc = false;
  Cursor cursor = Cursor::Auto;
  Color svgFill = 0, svgStroke = 0; bool svgFillCurrent = false, svgStrokeCurrent = false;
  float svgWidth = 1;
  std::shared_ptr<VarScope> scope;
  bool dark = false;

  // its own
  Display display = Display::Inline;
  Position position = Position::Static;
  Overflow ox = Overflow::Visible, oy = Overflow::Visible;
  bool floatRight = false, ellipsis = false, underline = false, noPointer = false, noScrollbar = false, stableGutter = false, middle = false, half = false /* rotate(180deg) */, selectAll = false;
  u8 clamp = 0; // -webkit-line-clamp
  Len margin[4], padding[4]; // top right bottom left
  float border[4] = {0, 0, 0, 0}; Color borderColor[4] = {0, 0, 0, 0}; u8 borderCurrent = 15;
  Len radius[4];
  Len w = Len::autoLen(), h = Len::autoLen(), minW = Len::autoLen(), minH = Len::autoLen(), maxW = Len::none(), maxH = Len::none();
  Len inset[4] = {Len::autoLen(), Len::autoLen(), Len::autoLen(), Len::autoLen()};
  int z = 0; bool zAuto = true;
  bool column = false, wrap = false;
  float grow = 0, shrink = 1; Len basis = Len::autoLen();
  Align items = Align::Normal, self = Align::Auto, content = Align::Normal, justify = Align::Normal, justifyItems = Align::Normal;
  float rowGap = 0, colGap = 0;
  int colStart = 0, colEnd = 0, rowStart = 0, rowSpan = 1, colSpan = 1;
  float aspect = 0;
  Color background = 0; bool backgroundCurrent = false;
  float outline = 0, outlineOffset = 0; Color outlineColor = 0;
  float opacity = 1, moveX = 0, moveY = 0, moveXp = 0, moveYp = 0, scaleY = 1;
  Fit fit = Fit::Fill; bool fitTop = false;
  bool usesWindow = false; // vh, vw: again when the window changes
  std::shared_ptr<Rare> rare;

  int refs = 0;
  bool isFlex() const { return display == Display::Flex || display == Display::InlineFlex; }
  bool isGrid() const { return display == Display::Grid || display == Display::InlineGrid; }
  bool isInline() const { return display == Display::Inline || display == Display::InlineBlock || display == Display::InlineFlex || display == Display::InlineGrid; }
  bool positioned() const { return position != Position::Static; }
  bool outOfFlow() const { return position == Position::Absolute || position == Position::Fixed; }
  bool clips() const { return ox != Overflow::Visible || oy != Overflow::Visible; }
  bool stacks() const { return (positioned() && !zAuto) || opacity < 1 || position == Position::Fixed || position == Position::Sticky || moves(); }
  bool moves() const { return moveX || moveY || moveXp || moveYp || scaleY != 1; }
};
