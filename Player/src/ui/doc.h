// A window's contents: the tree, its styles and layout, painting, and what the
// mouse and the keys do to it. The window itself is plat/'s (Host).
#pragma once
#include "ui/node.h"

struct Host {
  virtual ~Host() {}
  virtual void needFrame() = 0; // call Document::frame soon
  virtual void setCursor(Cursor c) = 0;
  virtual string clipboard() = 0;
  virtual void setClipboard(const string& s) = 0;
  virtual void caretAt(Rect r) = 0; // for the system's input windows
  virtual bool focused() = 0;
};

struct Mods { bool ctrl = false, shift = false, alt = false; };

struct Document {
  Document();
  ~Document();
  N root, body;
  Styler styler;
  Host* host = nullptr;
  float w = 0, h = 0, scale = 1; // w, h without the scale
  bool covered = false;          // a game is over it: nothing is painted
  bool lcdText = false;    // gray edges, as the pages always had

  // once a frame
  bool dirty() const { return needs_; }
  void resize(int pixelsW, int pixelsH, float scale);
  void update();                 // styles and places
  // Paints what changed into the surface (as large as the window); -> which parts.
  vector<IRect> frame(Surface s);
  void paintAll(Surface s);      // everything, for pictures
  void invalidate();             // everything again
  void restyle();                // other sheets or the theme changed
  void wake();

  // the mouse and the keys
  N hover, active, focus;
  bool byKeys = false;           // the focus shows
  void mouseMove(float x, float y, Mods m = {});
  void mouseLeave();
  void mouseDown(float x, float y, int button, int clicks, Mods m = {});
  void mouseUp(float x, float y, int button, Mods m = {});
  void wheel(float x, float y, float dx, float dy, Mods m = {});
  bool key(const string& name, Mods m); // -> used
  void type(string_view text);
  void composing(const string& text);   // of an input method, not yet decided
  string composed;
  Event* current = nullptr;
  std::function<bool(const string& key, Mods m)> keyBefore; // the program's own keys; true: done
  std::function<void()> onPointer, onKeys;                  // which of the two is in use
  void setFocus(Node* n, bool keys);
  std::function<void(Node*)> onFocus; // told of every change
  bool moveFocus(bool back);
  vector<Node*> focusable(Node* in);
  void windowFocus(bool on);
  Node* hit(float x, float y);
  bool fire(Node* n, Event& e, bool bubbles = true); // -> not prevented
  bool fire(Node* n, Ev type);
  void clickOn(Node* n);

  void pictureReady(const PictureRef& p); // another size: layout again
  Rect caret(Node* n); // on the window
  void closePopup();   // an open list of a <select>, a menu
  bool popupOpen() const { return (bool)popup_; }
  N popupOwner;
  void forget(Node* n); // it left the tree
  string selectedText();
  static std::function<PictureRef(const string& url)> loadPicture; // from a style sheet or an <img>

  // for the painter
  double now = 0, blinkFrom = 0;
  bool animating = false; // one more frame, please
  struct Mark { Node* block = nullptr; size_t from = 0, to = 0; } mark; // selected plain text

 private:
  friend struct Painter;
  bool needs_ = true, all_ = true, telling_ = false;
  vector<IRect> lost_; // where nodes stood that are gone
  N popup_, tip_;
  int tipTimer_ = 0;
  float mx_ = -1, my_ = -1;
  int clickCount_ = 0;
  Node* dragScroll_ = nullptr; bool dragAcross_ = false; float dragFrom_ = 0, dragAt_ = 0;
  bool selecting_ = false;
  void styles(Node* n, Style* up, bool all);
  void over(Node* n);
  void openSelect(Node* n);
  void openColors(Node* n); // for <input type=color>
  void placePopup(const Rect& by); // under it, or above where there is no room
  void editMenu(Node* n, float x, float y);
  void tipFor(Node* n);
  void damage(vector<IRect>& out);
  bool editKey(Node* n, const string& key, Mods m);
  size_t editAt(Node* n, float x, float y);
  void sliderTo(Node* n, float x, bool done);
  bool barAt(Node* n, float x, float y, bool& across, Rect& thumb, Rect& track);
};

int nodeState(const Node* n); // 1 hover, 2 active, 4 focus, 8 focus by keys
void layoutTree(Document& d);
Node* holderOf(const Node* n);   // what its place counts from
Rect barOf(const Node* n, bool across, Rect* track = nullptr); // a scroll bar's handle, on the window
constexpr float BAR = 15, BAR_END = 18; // how wide a scroll bar is, and the arrow at its ends
void shapeNode(Node* textNode);
void drawIcon(Canvas& c, Node* n, Rect r, float scale, const Style& s);

// Typing (edit.cpp).
namespace edit {
void insert(Node* n, string_view text);
void changed(Node* n); // tells the handlers
void moveTo(Node* n, size_t at, bool keepMark);
string selected(Node* n);
float placed(const Glyph* g, size_t n, size_t byte); // where the caret stands before that byte of the value
bool multiline(const Node* n);
bool isText(const Node* n); // one types in it
void rows(Node* n); // of a textarea
string shownText(const Node* n); // dots for a password
void reveal(Node* n); // scrolls to the caret
}

// Things that happen later, on the window's thread.
namespace loop {
void post(Fn f);                  // from any thread
int after(double ms, Fn f);
int every(double ms, Fn f);
void cancel(int id);
double due();                     // ms until the next one, < 0: none
void run();                       // what is due now
extern std::function<void()> wake; // the platform's
}
