// The pictures pages ask for by address: from the server, the game's files,
// the program itself or a theme. They are fetched and read beside the window.
#pragma once
#include "ui/doc.h"
#include "ui/text.h"

namespace pictures {
void init();                      // the program's own, in windows that never ask the server
void start(Document* d);          // this window hears when one is ready
void stop(Document* d);
void fromTheme(const Json& files); // "sky.jpg": "data:image/..."
bool file(const string& url, Bytes& out); // a theme's file: "asset:..." or "data:..."
void giveBack();                  // a game runs: memory back
void again(const string& url);    // it changed on the server: the next one who asks gets it new
void preset(const string& url, const Bytes& file); // known already
}
