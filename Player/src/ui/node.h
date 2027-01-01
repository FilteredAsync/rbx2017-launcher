// The tree of a window: every page is made of these nodes, with classes that
// the style sheets know. A node is kept by whoever holds a Ref to it; one that
// was taken out of the tree for good loses its handlers, so nothing stays by accident.
#pragma once
#include "ui/image.h"
#include "ui/style.h"

struct Document;
struct Node;
struct Glyph { u32 letter; u32 at; float adv; u16 id; u8 face; u8 kind; }; // kind: 1 space, 2 line end, 4 may break after

template <class T> struct Ref {
  T* p = nullptr;
  Ref() {}
  Ref(std::nullptr_t) {}
  Ref(T* x) : p(x) { if (p) p->refs++; }
  Ref(const Ref& o) : Ref(o.p) {}
  Ref(Ref&& o) noexcept : p(o.p) { o.p = nullptr; }
  Ref& operator=(Ref o) noexcept { std::swap(p, o.p); return *this; }
  ~Ref() { if (p && --p->refs == 0) delete p; }
  T* operator->() const { return p; }
  T& operator*() const { return *p; }
  T* get() const { return p; }
  explicit operator bool() const { return p != nullptr; }
  bool operator==(const Ref& o) const { return p == o.p; }
  bool operator!=(const Ref& o) const { return p != o.p; }
};
using N = Ref<Node>;

// Words known from the start, as numbers that can be compared and switched on.
#define WORDS(X) X(text) X(html) X(body) X(div) X(span) X(p) X(a) X(b) X(i) X(button) X(input) X(textarea) X(select) X(option) X(label) X(form) X(img) X(svg) X(path) X(h1) X(h2) X(h3) X(h4) X(ul) X(ol) X(li) X(dl) X(dt) X(dd) X(section) X(main) X(nav) X(header) X(aside) X(figure) X(br) X(code) X(pre) X(strong) X(em) X(s) X(time) X(canvas) X(progress) X(details) X(summary) X(pseudo) X(id) X(type) X(hidden) X(disabled) X(before) X(after) X(placeholder) X(title) X(value) X(open) X(role) X(src) X(max) X(min) X(step) X(list) X(article) X(footer) X(fieldset) X(figcaption) X(blockquote)
enum Word : Atom { W_none = 0,
#define X(w) W_##w,
  WORDS(X)
#undef X
  W_count };

enum class Ev : u8 { Click, MouseDown, MouseUp, MouseMove, Enter, Leave, Wheel, KeyDown, Input, Change, Submit, Focus, Blur, Scroll, Load, Error, Resize, Menu, Drag };

struct Event {
  Ev type;
  Node* target = nullptr; // where it happened
  Node* at = nullptr;     // whose handler is running
  float x = 0, y = 0;     // in the window
  float dx = 0, dy = 0;
  int button = 0, clicks = 1;
  string key;             // "Enter", "ArrowLeft", "a"
  bool ctrl = false, shift = false, alt = false;
  bool stopped = false, prevented = false;
  void stop() { stopped = true; }
  void prevent() { prevented = true; }
};
using Handler = std::function<void(Event&)>;

// A piece of text on a line, or a box standing in it.
struct Frag { Node* node; u32 from, to; float x, y, w; bool dots; }; // y: the baseline

// What typing needs.
struct Edit {
  string value, before; // before: when it was focused (change)
  size_t caret = 0, mark = 0; // selection between the two
  float scrollX = 0;
  struct Step { string value; size_t caret; };
  vector<Step> undo, redo;
  bool merging = false;
  vector<Glyph> glyphs;
  struct Row { u32 from, to; float y; }; // glyphs, of a textarea
  vector<Row> rows;
};

struct Picture { // an <img> or a background
  string url;
  Bytes file;     // packed, to make another size from
  BitmapRef bits; // only until the sizes shown are made
  SvgRef svg;
  bool failed = false, busy = false, solid = false;
  float width = 0, height = 0;
  struct Cut { int w, h; BitmapRef b; double used; };
  vector<Cut> cuts; // copies of the sizes shown
  bool have() const { return width > 0; }
  float w() const { return width; }
  float h() const { return height; }
};
using PictureRef = std::shared_ptr<Picture>;

struct Node {
  Node(Atom t) : tag(t) {}
  ~Node();
  Node(const Node&) = delete;
  int refs = 0;
  Atom tag, id = 0;
  vector<Atom> classes;
  vector<std::pair<Atom, string>> attrs;
  string words; // a text node's text
  Node* parent = nullptr;
  vector<N> kids;
  Document* doc = nullptr; // on <html> only
  vector<std::pair<Ev, std::shared_ptr<Handler>>> handlers;
  string inlineStyle;

  // state
  bool disabled = false, checked = false, gone = false, watched = false;
  std::unique_ptr<Edit> edit;
  PictureRef picture;
  std::function<void(Canvas&, Rect, float)> paint; // a canvas of its own
  double animFrom = 0;
  struct Moving { double from; float opacity0, x0, y0; Color bg0; bool opacity, move, bg, shadow; vector<Shadow> shadow0; };
  std::unique_ptr<Moving> moving;

  // style
  Style* style = nullptr;
  N before, after;
  bool styleDirty = true, kidsStyleDirty = true;
  u8 stateTested = 0; // 1 hover, 2 active, 4 focus, 8 focus by keys
  bool siblingTested = false, placeTested = false, hasTested = false;

  // layout: the border box, from the corner of the parent's
  float x = 0, y = 0, w = 0, h = 0;
  float pad[4] = {0, 0, 0, 0}, mar[4] = {0, 0, 0, 0};
  float scrollX = 0, scrollY = 0, fullW = 0, fullH = 0; // fullW/H: the contents
  float baseline = -1; // from the top, < 0: none
  float leastW = -1, mostW = -1;
  struct Ask { float cw = -9, ch = -9, fw = -9, fh = -9; bool shrink = false; bool operator==(const Ask& o) const { return cw == o.cw && ch == o.ch && fw == o.fw && fh == o.fh && shrink == o.shrink; } };
  struct Measured { Ask ask; float w = 0, h = 0, base = -1, top = 0, bot = 0; };
  Measured laid, tried[3]; u8 triedAt = 0; // what its layout was made for, and sizes found before
  float inkX0 = 0, inkY0 = 0, inkX1 = 0, inkY1 = 0; // how far it paints
  float stillX = 0, stillY = 0; // where an absolute one would stand by itself
  float topOut = 0, botOut = 0; // margins that reach out of it
  bool dirty = true, shown = false, barX = false, barY = false;
  bool repaint = true, decorated = false; // decorated: a drawn inline box
  vector<Frag> frags;
  vector<Glyph> glyphs; const Style* shapedFor = nullptr; bool shapedAfterSpace = false, endsWithSpace = false;
  u32 look = 0, seenLook = 0, seenBars = 0; // of its lines; of its scroll bars
  IRect seen; const Style* seenStyle = nullptr; // where and how it was painted last
  float seenX = 0, seenY = 0;

  // --- what pages use ---
  Node* append(N child) { insert(child, kids.size()); return this; }
  void prepend(N child) { insert(child, 0); }
  void insert(N child, size_t at);
  void insertBefore(N child, Node* before);
  void clear();
  void remove();             // for good
  N take();                  // out of the tree, to go in again elsewhere
  void replaceWith(N other);
  void replace(std::initializer_list<N> children) { clear(); for (auto& c : children) if (c) append(c); }
  void replace(const vector<N>& children) { clear(); for (auto& c : children) if (c) append(c); }

  Node* text(string_view s);  // instead of everything inside
  string textContent() const;
  Node* cls(string_view all); // instead of all classes
  string className() const;
  bool hasClass(string_view c) const;
  bool hasClass(Atom c) const { for (Atom a : classes) if (a == c) return true; return false; }
  Node* addClass(string_view c) { return toggle(c, true); }
  Node* removeClass(string_view c) { return toggle(c, false); }
  Node* toggle(string_view c, bool on);
  Node* hide(bool on = true) { return toggle("hidden", on); }
  bool isHidden() const { return hasClass("hidden"); }
  Node* attr(string_view name, string_view value = "");
  Node* unattr(string_view name);
  const string* attrOf(Atom name) const { for (auto& a : attrs) if (a.first == name) return &a.second; return nullptr; }
  string get(string_view name) const { auto* v = attrOf(atom(name)); return v ? *v : ""; }
  bool hasAttr(string_view name) const { return attrOf(atom(name)) != nullptr; }
  Node* setId(string_view s);
  Node* tip(string_view s) { return attr("title", s); }
  Node* label(string_view s) { return attr("aria-label", s); }
  Node* css(string_view name, string_view value); // "" takes it away

  Node* on(Ev e, Handler h);
  Node* click(Handler h) { return on(Ev::Click, std::move(h)); }
  Node* click(Fn h) { return on(Ev::Click, [h = std::move(h)](Event&) { h(); }); }
  bool handles(Ev e) const { for (auto& h : handlers) if (h.first == e) return true; return false; }

  N q(string_view selector);
  vector<N> qa(string_view selector);
  N closest(string_view selector);
  bool is(string_view selector);
  bool contains(const Node* n) const { for (; n; n = n->parent) if (n == this) return true; return false; }
  N first() const { return kids.empty() ? N() : kids.front(); }
  N last() const { return kids.empty() ? N() : kids.back(); }
  N next() const;
  N prev() const;
  Document* document() const { const Node* n = this; while (n->parent) n = n->parent; return n->doc; }
  bool connected() const { return document() != nullptr; }

  const string& value() const; // of an input, textarea or select
  Node* setValue(string_view v, bool keepUndo = false);
  Node* setChecked(bool on);
  Node* setDisabled(bool on);
  Node* src(string_view url); // an <img>'s picture
  void focus();
  void blur();
  void select(); // all of its text
  bool focused() const;
  void scrollIntoView(bool center = false);
  void scrollTo(float x, float y, bool smooth = false);
  float viewW() const; // inside, without the scroll bar
  float viewH() const;
  Rect box() const; // on the window
  bool visible() const; // has a place in the layout

  // what changed
  void changedStyle();
  void changedLayout();
  void changedPaint() { repaint = true; wake(); }
  void wake();
  void drop(); // handlers of it and everything inside
};

N el(string_view tag, string_view classes = "", string_view text = {});
N words(string_view text);

inline void addOne(Node* n, std::nullptr_t) {}
inline void addOne(Node* n, const N& c) { if (c) n->append(c); }
inline void addOne(Node* n, Node* c) { if (c) n->append(c); }
inline void addOne(Node* n, const vector<N>& cs) { for (auto& c : cs) if (c) n->append(c); }
inline void addOne(Node* n, string_view s) { if (!s.empty()) n->append(words(s)); }
inline void addOne(Node* n, const char* s) { addOne(n, string_view(s)); }
inline void addOne(Node* n, const string& s) { addOne(n, string_view(s)); }
template <class... C> N add(N n, const C&... children) { (addOne(n.get(), children), ...); return n; }

// --- the sheets --------------------------------------------------------------------------

struct Decl { u16 prop; bool important; Atom custom; string value; };
struct Block { vector<Decl> decls; };
struct Simple;
struct Compound {
  Atom tag = 0, id = 0;
  vector<Atom> classes;
  struct Attr { Atom name; bool any; string value; char how; };
  vector<Attr> attrs;
  vector<Simple> tests;
  char link = 0; // how it hangs on the one to the left: ' ' '>' '+' '~'
};
struct Selector { vector<Compound> parts; u32 weight = 0; Atom pseudo = 0; }; // left to right
struct Simple { enum Kind : u8 { Hover, Active, Focus, FocusKeys, First, Last, Nth, Empty, Root, Not, Is, Has, Never } kind; int a = 0, b = 0; vector<Selector> in; char link = ' '; };
struct Rule { Selector sel; std::shared_ptr<Block> block; u32 order; int media; };
struct Media { enum Kind : u8 { MaxW, MinW, MaxH, MinH, Calm, Never } kind; float n; };
struct Keyframes { Atom name; struct K { float at; Block block; }; vector<K> keys; };

struct FontRule { string family; int lightest = 400, boldest = 400; vector<string> from; }; // @font-face; from: addresses, best first
struct Sheet {
  vector<Rule> rules; vector<FontRule> fonts;
  vector<Media> media;
  vector<Keyframes> keyframes;
  void parse(string_view css);
};
vector<Selector> parseSelectors(string_view text);
bool matchesSelector(Node* n, const Selector& s, bool note = false);

class Styler {
 public:
  void setSheets(vector<std::shared_ptr<Sheet>> sheets);
  Style* of(Node* n, Style* up, Atom pseudo = 0); // a reference for the caller
  float winW = 0, winH = 0;
  bool calm = false; // the user wants no movement
  bool windowChanged(float w, float h); // -> a @media rule turned on or off
  const Keyframes* keyframes(Atom name) const;
  void forget();
  string var(Style* s, string_view name);
 private:
  vector<std::shared_ptr<Sheet>> sheets_;
  struct Entry { const Rule* rule; const Sheet* sheet; };
  std::unordered_map<Atom, vector<Entry>> byClass_, byTag_, byId_;
  vector<Entry> others_;
  struct Kept { u64 key; Style* style; Style* up; vector<const Block*> blocks; string own; Atom tag; };
  std::unordered_multimap<u64, Kept> kept_;
  bool mediaOn(const Sheet& s, int at) const;
  void apply(Style& s, const Style* up, const Decl& d, int pass, string_view value);
};
void keepStyle(Style*& slot, Style* s); // counts the references
u16 fontFamily(string_view list); // a number for "Source Sans Pro, Arial"
const vector<string>& familyNames(u16 number);
float readLength(string_view text, float em, float winW, float winH, Len& out); // -> 0 when it is none
