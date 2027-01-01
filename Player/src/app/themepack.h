// Players' themes: one JSON file with colors, CSS and pictures, for the
// launcher and the website. CSS and pictures only, nothing is fetched from
// elsewhere. Kept in the launcher's folder (themes/<id>.json), never sent.
//   { "rbx2017Theme": 1, "name": "Sunset", "base": "web2017", "dark": false,
//     "vars": { "--accent": "#ff7a00" }, "css": "...",
//     "assets": { "sky.jpg": "data:image/jpeg;base64,..." }, "preview": "sky.jpg" }
#pragma once
#include "base/base.h"

namespace themepack {
constexpr size_t FILE_MOST = 8 << 20;
constexpr int KEPT_MOST = 30;
Json check(const Json& pack, string& problem);        // a clean copy with its id; null
Json check(const string& file, string& problem);      // the text of one
vector<Json> kept();                                  // oldest first
Json find(const string& id);                          // one of them, null
Json keep(const Json& checked, const string& replacing, string& problem); // replacing: the id of the one it takes the place of
void remove(const string& id);
string fileName(const Json& pack);                    // "sunset.radontheme.json"
string fileText(const Json& pack);                    // for others
}
