// A player's character: how it is put together, and pictures of it.
#pragma once
#include "avatar/solid.h"

namespace character {
struct Look { bool r15 = false; std::map<string, int> colors; struct Item { string id; int type; }; vector<Item> assets; };
struct Character { vector<solid::Solid> all; vector<size_t> worn; solid::Vec head; float top = 2.6f, wide = 2; bool bare = false; }; // bare: the game files it is made from are not here yet
using Ref = std::shared_ptr<Character>;
Ref build(const Look& look); // waits for the server; not on the window's thread
BitmapRef preview(const Character& c, float turn, int w, int h, bool fine);
Bytes snapshot(const Character& c, bool head, int size); // PNG, see-through around it

struct Brick { int id, hex; const char* name; };
extern const Brick BRICKS[]; // the colors a body can have
extern const int BRICK_COUNT;
}
