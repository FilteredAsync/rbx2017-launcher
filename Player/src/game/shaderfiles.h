// What the files of the game graphics say: effects (.hlsl), shader packs
// (.radonfx) and what the DLL wrote beside its settings.
#pragma once
#include "base/base.h"

namespace shaderfiles {
struct Slider { string name; double min = 0, max = 1, value = 0; };
struct Effect { string name, author; vector<Slider> sliders; };
bool readEffect(const string& text, const string& fallback, Effect& out, string& problem);
string effectId(const Effect& e); // the same effect brought in again takes the old one's place

constexpr size_t PACK_MOST = 4 << 20;
struct Pack { string id, name, author, version, about, base, picture; vector<Slider> sliders; }; // picture: data:...
bool readPack(const Bytes& b, const string& key, Pack& out, string& problem); // key: 128 hex digits

struct Status { string card, level, problem, asked, dlss, scale, pack, packProblem; int rate = -1, picks = 0; vector<std::pair<string, string>> effects; };
Status readStatus(const string& text);
string plain(const string& problem); // "(2,35-44): error X3004: undeclared ..." for people
string line(string_view text, size_t most);
double within(const Slider& s, const Json& value);
}
