#include "game/shaderfiles.h"
#include "base/pack.h"
#include <cmath>

namespace shaderfiles {
string line(string_view text, size_t most) { string o; bool was = false; for (char c : text) { if ((u8)c < 32 || c == 127) { if (!was) o += ' '; was = true; } else { o += c; was = false; } } return cutText(trim(o), most); }
double within(const Slider& s, const Json& v) { if (!v.isNumber()) return s.value; double n = v.n(); return n == n ? std::min(s.max, std::max(s.min, n)) : s.value; }
static bool numberOf(string_view t, double& out) { string s = trim(t); if (s.empty()) return false; char* end = nullptr; out = strtod(s.c_str(), &end); return end == s.c_str() + s.size() && std::isfinite(out); }

// The head of an effect, in comments:
//   // name: Comic
//   // author: Somebody
//   // slider: Lines | 0 | 3 | 1.5        its name, from, to, at first
bool readEffect(const string& text, const string& fallback, Effect& out, string& problem) {
  if (text.size() > 64 * 1024) { problem = "That file is too big for an effect (64 KB at most)."; return false; }
  auto calls = [&] { for (size_t at = text.find("float3"); at != string::npos; at = text.find("float3", at + 6)) { size_t i = at + 6, from = i; while (i < text.size() && isspace((u8)text[i])) i++; if (i == from || text.compare(i, 6, "effect")) continue; i += 6; while (i < text.size() && isspace((u8)text[i])) i++; if (i < text.size() && text[i] == '(' && (!at || !(isalnum((u8)text[at - 1]) || text[at - 1] == '_'))) return true; } return false; };
  if (text.find('\0') != string::npos || !calls()) { problem = "That is not an effect: it needs \"float3 effect(float2 uv)\"."; return false; }
  for (auto& raw : split(text, "\n")) {
    string l = trim(raw); if (starts(l, "#") && starts(trim(string_view(l).substr(1)), "include")) { problem = "An effect is one file, so it cannot use #include."; return false; } if (!starts(l, "//")) continue; l = trim(string_view(l).substr(2)); size_t colon = l.find(':'); if (colon == string::npos) continue; string key = lower(l.substr(0, colon)), value = trim(string_view(l).substr(colon + 1)); if (value.empty()) continue;
    if (key == "name") { if (out.name.empty()) out.name = line(value, 40); } else if (key == "author") { if (out.author.empty()) out.author = line(value, 40); }
    else if (key == "slider") { auto p = split(value, "|"); Slider s; if (p.size() != 4 || trim(p[0]).empty() || !numberOf(p[1], s.min) || !numberOf(p[2], s.max) || !numberOf(p[3], s.value) || fabs(s.min) > 1e6 || fabs(s.max) > 1e6 || fabs(s.value) > 1e6 || s.min >= s.max) { problem = "This slider is not written right: " + line(value, 60) + ". It should look like \"Lines | 0 | 3 | 1.5\"."; return false; } if (out.sliders.size() == 8) { problem = "An effect can have 8 sliders."; return false; } s.name = line(trim(p[0]), 24); s.value = std::min(s.max, std::max(s.min, s.value)); out.sliders.push_back(s); }
  }
  if (out.name.empty()) out.name = line(fallback, 40); if (out.name.empty()) out.name = "Effect"; return true;
}
string effectId(const Effect& e) { string s = lower(e.name) + "\n" + lower(e.author); return sha256(s.data(), s.size()).substr(0, 16); }

// RADONFX1 | signature, 64 bytes | length of the head, 4 bytes | head | shaders | picture
bool readPack(const Bytes& b, const string& key, Pack& out, string& problem) {
  Bytes k; if (!unhex(trim(key), k) || k.size() != 64) { problem = "This launcher has no shader packs yet."; return false; } if (b.size() > PACK_MOST) { problem = "That file is too big for a shader pack."; return false; } size_t from = 8 + 64 + 4; if (b.size() < from || memcmp(b.data(), "RADONFX1", 8)) { problem = "That is not a shader pack."; return false; }
  Sha256 sum; u8 hash[32]; sum.add(b.data(), 8); sum.add(&b[72], b.size() - 72); sum.done(hash); if (!ecdsaP256(k.data(), hash, &b[8])) { problem = "This shader pack is damaged or not one of ours."; return false; }
  u32 length; memcpy(&length, &b[72], 4); problem = "This shader pack is broken."; if (length > 16 * 1024 || from + length > b.size()) return false; double api = 0; size_t at = from + length, picture = 0;
  for (auto& row : split(string_view((const char*)&b[0] + from, length), "\n")) {
    size_t eq = row.find('='); if (eq == string::npos) continue; string name = row.substr(0, eq), value = row.substr(eq + 1); if (name == "api") api = toNumber(value); else if (name == "code") at += (size_t)std::max(0ll, toInt(value)); else if (name == "picture") picture = (size_t)std::max(0ll, toInt(value));
    else if (name == "slider") { auto p = split(value, "|"); Slider s; if (p.size() < 4) return false; s.name = line(p[0], 24); s.min = toNumber(p[1]); s.max = toNumber(p[2]); s.value = toNumber(p[3]); if (s.name.empty() || !(s.min < s.max) || !(s.value >= s.min && s.value <= s.max) || out.sliders.size() == 8) return false; out.sliders.push_back(s); }
    else if (name == "id") out.id = line(value, 40); else if (name == "name") out.name = line(value, 40); else if (name == "author") out.author = line(value, 40); else if (name == "version") out.version = line(value, 40); else if (name == "base") out.base = line(value, 40); else if (name == "about") out.about = line(value, 300);
  }
  if (api > 1) { problem = "This shader pack needs a newer launcher."; return false; } if (api < 1 || out.id.size() > 32 || !matches(out.id, "[a-z0-9-]+") || out.name.empty() || !isOneOf(out.base, {"low", "medium", "high", "rays"})) return false;
  if (picture > 0 && picture <= 512 * 1024 && at + picture <= b.size()) { const u8* p = &b[at]; static const u8 png[8] = {0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10}; const char* type = picture > 8 && !memcmp(p, png, 8) ? "image/png" : p[0] == 0xff && p[1] == 0xd8 ? "image/jpeg" : nullptr; if (type) out.picture = string("data:") + type + ";base64," + base64(p, picture); }
  problem = ""; return true;
}

string plain(const string& text) {
  string t = line(text, 300); if (t.empty() || t[0] != '(') return t; size_t comma = t.find(','), close = t.find("): error "); if (comma == string::npos || close == string::npos || comma > close || !allDigits(t.substr(1, comma - 1))) return t; size_t i = close + 9; while (i < t.size() && isupper((u8)t[i])) i++; size_t digits = i; while (i < t.size() && isdigit((u8)t[i])) i++; if (i == digits || t.compare(i, 2, ": ")) return t; return "Line " + t.substr(1, comma - 1) + ": " + t.substr(i + 2);
}
//   card=...  level=...  problem=card|broken|memory  effect=<file> ok|wait|<problem>
//   asked=<level>  rate=<rate>  picks=<how often something was picked in the game's menu>
//   dlss=ok|wait|<problem>  pack=<file> ok|wait|off|<problem>  scale=<percent> ok|memory|other
Status readStatus(const string& text) {
  Status s; for (auto& raw : split(replaced(text, "\r\n", "\n"), "\n")) {
    size_t eq = raw.find('='); if (eq == string::npos) continue; string key = raw.substr(0, eq), value = raw.substr(eq + 1); size_t space = value.find(' '); string first = value.substr(0, space), rest = space == string::npos ? "" : value.substr(space + 1);
    if (key == "effect" && ends(first, ".hlsl") && !rest.empty()) s.effects.push_back({first.substr(0, first.size() - 5), rest == "ok" || rest == "wait" ? "" : plain(rest)}); else if (key == "pack" && ends(first, ".radonfx") && !rest.empty()) { s.pack = first.substr(0, first.size() - 8); s.packProblem = isOneOf(rest, {"ok", "wait", "off"}) ? "" : line(rest, 200); }
    else if (key == "scale") s.scale = line(rest == "ok" ? "" : rest, 40); else if (key == "card") s.card = line(value, 120); else if (key == "level") s.level = line(value, 120); else if (key == "problem") s.problem = line(value, 120); else if (key == "asked") s.asked = line(value, 120); else if (key == "dlss") s.dlss = line(value, 120); else if (key == "rate") s.rate = (int)toInt(value); else if (key == "picks") s.picks = (int)toInt(value);
  } return s;
}
}
