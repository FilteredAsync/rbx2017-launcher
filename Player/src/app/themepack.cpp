#include "app/themepack.h"
#include "app/app.h"
#include "base/regex.h"

namespace themepack {
constexpr size_t CSS_MOST = 400 * 1024, ASSET_MOST = 4 << 20, VAR_MOST = 2000; constexpr int ASSETS_MOST = 40, VARS_MOST = 300;
static size_t letters(const string& s) { return toUtf16(s).size(); }

static bool dataUri(string_view v) {
  static const char* const KINDS[] = {"image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml", "image/avif", "font/woff2", "font/woff", "font/ttf", "font/otf", "application/font-woff2", "application/font-woff", "application/x-font-ttf", "application/x-font-otf", "application/font-sfnt", "application/vnd.ms-opentype", "application/octet-stream"};
  if (!starts(v, "data:")) return false; size_t comma = v.find(','); if (comma == string::npos || comma + 1 >= v.size() || !ends(v.substr(0, comma), ";base64")) return false; string_view kind = v.substr(5, comma - 5 - 7); bool known = false; for (auto k : KINDS) known |= kind == k; if (!known) return false;
  for (char c : v.substr(comma + 1)) if (!isalnum((u8)c) && c != '+' && c != '/' && c != '=' && !isspace((u8)c)) return false; return true;
}
static string noSpace(string_view s) { string o; o.reserve(s.size()); for (char c : s) if (!isspace((u8)c)) o += c; return o; }
static bool assetName(const string& s) { return matches(s, "[A-Za-z0-9_][A-Za-z0-9_. -]{0,63}"); }
static string cleanText(const Json& v, size_t most) { if (!v.isText()) return ""; string o; for (char c : v.s()) o += (u8)c < 0x20 || c == 0x7f || c == '<' || c == '>' ? ' ' : c; o = trim(squeeze(o)); auto u = toUtf16(o); return u.size() > most ? fromUtf16(u.data(), most) : o; }

// What a url(...) may point at: one of the pack's pictures, by its name, or a
// picture or font right in the CSS. Anything else is dropped.
static string urlTarget(string_view raw, const Json& assets) {
  string v = trim(raw); if (v.size() > 1 && (v[0] == '"' || v[0] == '\'') && v.back() == v[0]) v = v.substr(1, v.size() - 2); v = trim(v); if (starts(lower(v.substr(0, 6)), "asset:")) v = v.substr(6);
  if (assets.has(v) && assetName(v)) return "url(\"asset:" + v + "\")"; v = noSpace(v); return dataUri(v) ? "url(\"" + v + "\")" : "none";
}
static bool cleanCss(string_view css, const Json& assets, string& out) {
  string t; t.reserve(css.size());
  for (size_t i = 0; i < css.size();) if (css[i] == '/' && i + 1 < css.size() && css[i + 1] == '*') { size_t e = css.find("*/", i + 2); t += ' '; i = e == string::npos ? css.size() : e + 2; } else t += css[i++];
  // Escapes could spell "url" in ways the lines below miss (u\72l): they are spelled out, and no backslash is left.
  string u; u.reserve(t.size());
  for (size_t i = 0; i < t.size(); i++) {
    if (t[i] != '\\') { u += t[i] == '<' ? ' ' : t[i]; continue; } size_t e = i + 1; while (e < t.size() && e < i + 7 && isxdigit((u8)t[e])) e++;
    if (e == i + 1) continue; u32 code = (u32)strtoul(t.substr(i + 1, e - i - 1).c_str(), nullptr, 16); if (code == '<') code = ' '; if (code == '\\') code = 0; if (code && code <= 0x10FFFF && (code < 0xD800 || code > 0xDFFF)) putLetter(u, code); if (e < t.size() && strchr(" \t\n\r\f", t[e])) e++; i = e - 1;
  }
  static const Regex loads("@(?:-[a-z]+-)?(?:import|charset|namespace)\\b[^;{}]*;?", "i"), pictures("(?:-webkit-)?(?:image-set|cross-fade|image)\\s*\\(|(?<![-\\w])src\\s*\\(", "i"), scripts("expression\\s*\\(|javascript:|vbscript:|-moz-binding|behavior\\s*:", "i");
  u = loads.replace(u, " "); string low = lower(u); t.clear();
  for (size_t i = 0;;) {
    size_t at = low.find("url(", i); if (at == string::npos) { t += u.substr(i); break; } t += u.substr(i, at - i); size_t a = at + 4, e; while (a < u.size() && isspace((u8)u[a])) a++; bool whole = false;
    if (a < u.size() && (u[a] == '"' || u[a] == '\'')) { e = u.find(u[a], a + 1); if (e != string::npos) { size_t z = e + 1; while (z < u.size() && isspace((u8)u[z])) z++; if (z < u.size() && u[z] == ')') { t += urlTarget(string_view(u).substr(a, e + 1 - a), assets); i = z + 1; whole = true; } } }
    if (whole) continue; e = u.find(')', a); if (e == string::npos) { t += "none"; break; } t += urlTarget(string_view(u).substr(a, e - a), assets); i = e + 1;
  }
  out = scripts.replace(pictures.replace(t, "invalid("), "invalid("); return out.size() <= CSS_MOST || letters(out) <= CSS_MOST;
}
static bool cleanValue(const string& v, const Json& assets, string& out) {
  static const Regex important("!\\s*important", "i"); if (!cleanCss(v, assets, out)) return false; for (char& c : out) if (c == ';' || c == '{' || c == '}') c = ' '; out = trim(important.replace(out, " ")); if (out.size() > VAR_MOST && letters(out) > VAR_MOST) { auto u = toUtf16(out); out = fromUtf16(u.data(), VAR_MOST); } return true;
}
static string fingerprint(const string& s) { u32 h = 0x811c9dc5; for (char16_t c : toUtf16(s)) { h ^= c; h *= 0x01000193; } return fmt("%08x", h); } // FNV-1a
static string slug(const string& s, size_t most, const char* other) { string o; for (char c : lower(s)) if (isalnum((u8)c) && (u8)c < 128) o += c; else if (!o.empty() && o.back() != '-') o += '-'; while (!o.empty() && o.back() == '-') o.pop_back(); o = o.substr(0, most); return o.empty() ? other : o; }

Json check(const string& file, string& problem) {
  if (file.size() > FILE_MOST) { problem = "That file is too big for a theme (8 MB at most)."; return Json(); } bool ok; Json j = Json::parse(starts(file, "\xEF\xBB\xBF") ? file.substr(3) : file, &ok); if (!ok) { problem = "That file is not a theme pack."; return Json(); } return check(j, problem);
}
Json check(const Json& p, string& problem) {
  auto no = [&](const string& why) { problem = why; return Json(); };
  if (!p.isObject() || !p["rbx2017Theme"].isNumber() || p["rbx2017Theme"].n() != 1) return no(p["rbx2017Theme"].n() > 1 ? "That theme needs a newer launcher." : "That file is not a theme pack.");
  string name = cleanText(p["name"], 40); if (name.empty()) return no("The theme has no name."); Json targets = Json::list(); bool ours = false;
  if (p["targets"].isList()) { for (auto& t : p["targets"].items()) if (isOneOf(t.s(), {"launcher", "site"})) { targets.push(t); ours |= t.s() == "launcher"; } } else { targets = Json::list({"launcher", "site"}); ours = true; }
  if (!ours) return no("That theme is only for the website."); string base = p["base"].s(); if (base == "xbox" || base == "xbox2016") return no("That theme is built on the Xbox look, which the launcher no longer has.");
  Json assets = Json::object(), vars = Json::object(); size_t sum = 0; if ((int)p["assets"].entries().size() > ASSETS_MOST) return no("A theme can have " + str(ASSETS_MOST) + " pictures and fonts at most.");
  for (auto& a : p["assets"].entries()) { string v = noSpace(a.second.s()); if (!assetName(a.first) || !dataUri(v)) continue; if (v.size() > ASSET_MOST) return no("\"" + cleanText(a.first, 64) + "\" is too big (4 MB at most)."); sum += v.size(); assets.set(a.first, v); } if (sum > FILE_MOST) return no("Its pictures are too big together (8 MB at most).");
  int n = 0; for (auto& v : p["vars"].entries()) { if (n++ >= VARS_MOST) break; if (!matches(v.first, "--[A-Za-z0-9_-]{1,60}") || (!v.second.isText() && !v.second.isNumber())) continue; string out; if (!cleanValue(v.second.text(), assets, out)) return no("Its CSS is too big."); if (!out.empty()) vars.set(v.first, out); }
  const Json& sheet = p["css"].isObject() ? p["css"]["launcher"] : p["css"]; string css; if (sheet.isText() && !cleanCss(sheet.s(), assets, css)) return no("Its CSS is too big."); if (!matches(base, "[a-z0-9-]{1,32}")) base = "web2017";
  Json out = Json::object({{"rbx2017Theme", 1}, {"name", name}, {"base", base}, {"targets", targets}, {"vars", vars}, {"css", css}, {"assets", assets}}); double year = p["year"].n(-1); if (year == floor(year) && year >= 2004 && year <= 2040) out.set("year", year); if (p["dark"].isBool()) out.set("dark", p["dark"]);
  for (auto& w : {std::make_pair("author", 40), std::make_pair("description", 200)}) { string t = cleanText(p[w.first], w.second); if (!t.empty()) out.set(w.first, t); } if (starts(assets[p["preview"].s()].s(), "data:image/")) out.set("preview", p["preview"]);
  vector<string> names; for (auto& a : assets.entries()) names.push_back(a.first); std::sort(names.begin(), names.end()); out.set("id", slug(name, 32, "theme") + "-" + fingerprint(Json::list({name, base, vars, css, Json::of(names)}).dump())); return out;
}

static string folder() { return files::joinPath(app::data(), "themes"); }
static bool idOk(const string& id) { return matches(id, "[a-z0-9-]{1,48}"); }
static string fileOf(const string& id) { return files::joinPath(folder(), id + ".json"); }
Json find(const string& id) { if (!idOk(id)) return Json(); string text = files::readText(fileOf(id)), problem; if (text.empty()) return Json(); Json p = check(text, problem); if (p) p.set("id", id); return p; }
vector<Json> kept() {
  auto all = files::list(folder()); std::stable_sort(all.begin(), all.end(), [](auto& a, auto& b) { return a.modified < b.modified; }); vector<Json> out;
  for (auto& f : all) if (!f.folder && ends(f.name, ".json")) if (Json p = find(f.name.substr(0, f.name.size() - 5))) out.push_back(std::move(p)); return out; // one that no longer passes is left out
}
Json keep(const Json& p, const string& replacing, string& problem) {
  string id = p["id"].s(), old = idOk(replacing) && replacing != id ? replacing : ""; files::makeFolder(folder()); if (!files::exists(fileOf(id)) && old.empty() && (int)kept().size() >= KEPT_MOST) { problem = "You have " + str(KEPT_MOST) + " themes. Remove one first."; return Json(); }
  if (!files::write(fileOf(id), p.dump())) { problem = files::lastError(); return Json(); } if (!old.empty()) files::removeFile(fileOf(old)); return p;
}
void remove(const string& id) { if (idOk(id)) files::removeFile(fileOf(id)); }
string fileName(const Json& p) { return slug(p["name"].s(), 40, "theme") + ".radontheme.json"; }
string fileText(const Json& p) { Json out = Json::object(); for (auto k : {"rbx2017Theme", "name", "year", "author", "description", "targets", "base", "dark", "vars", "css", "assets", "preview"}) if (p.has(k) && !(p[k].isText() && p[k].s().empty())) out.set(k, p[k]); return out.dump(2); }
}
