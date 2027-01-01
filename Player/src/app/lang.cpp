#include "app/lang.h"
#include "app/app.h"
#include "base/assets.h"
#include "plat/sys.h"

namespace lang {
static std::unordered_map<string, Json> words_;
struct Said { vector<string> parts; string key; }; // the server's texts with gaps, cut at the gaps
static vector<Said> said_;
static string code_ = "en";
static Json locale_;

const vector<Language>& all() {
  static const vector<Language> l = {{"en", "English"}, {"es", "Español"}, {"pt-br", "Português (Brasil)"}, {"fr", "Français"}, {"de", "Deutsch"}, {"pl", "Polski"}, {"ru", "Русский"}, {"tr", "Türkçe"}, {"id", "Bahasa Indonesia"}};
  return l;
}
const string& code() { return code_; }
string chosen() { string c = store::get("rbx2017.language"); for (auto& l : all()) if (c == l.code) return c; return ""; }

static vector<string> cutAtGaps(const string& key) {
  vector<string> parts; string now;
  for (size_t i = 0; i < key.size(); i++) if (key[i] == '{' && i + 2 < key.size() && key[i + 1] >= '0' && key[i + 1] <= '9' && key[i + 2] == '}') { parts.push_back(now); now.clear(); i += 2; } else now += key[i];
  parts.push_back(now); return parts;
}
void use(const string& wanted) {
  code_ = wanted.empty() ? app::languageOf(sys::languages()) : wanted; words_.clear(); said_.clear();
  Json locales = Json::parse(assetText("locales.json")); locale_ = locales[code_]; if (!locale_.isObject()) locale_ = locales["en"];
  if (code_ == "en") return;
  Json table = Json::parse(assetText("lang/" + code_ + ".json"));
  for (auto& e : table["words"].entries()) words_[e.first] = e.second;
  for (auto& k : table["server"].items()) said_.push_back({cutAtGaps(k.s()), k.s()});
  std::stable_sort(said_.begin(), said_.end(), [](auto& a, auto& b) { return a.key.size() > b.key.size(); }); // the most exact one first
}
string wordsFor(const string& text) { auto i = words_.find(text); return i != words_.end() && i->second.isText() ? i->second.s() : ""; }
string put(string text, const vector<string>& values) {
  string out;
  for (size_t i = 0; i < text.size(); i++) {
    if (text[i] == '{' && i + 2 < text.size() && text[i + 2] == '}' && text[i + 1] >= '0' && text[i + 1] <= '9' && (size_t)(text[i + 1] - '0') < values.size()) { out += values[text[i + 1] - '0']; i += 2; }
    else out += text[i];
  }
  return out;
}

// one, few or other, by the language's own rules
static int formOf(double n) {
  bool whole = n == floor(n); long long i = (long long)fabs(n); int t = i % 10, h = i % 100;
  if (code_ == "ru") { if (!whole) return 2; if (t == 1 && h != 11) return 0; return t >= 2 && t <= 4 && !(h >= 12 && h <= 14) ? 1 : 2; }
  if (code_ == "pl") { if (!whole) return 2; if (i == 1) return 0; return t >= 2 && t <= 4 && !(h >= 12 && h <= 14) ? 1 : 2; }
  if (code_ == "fr" || code_ == "pt-br") return i < 2 ? 0 : 2;
  if (code_ == "id") return 2;
  return n == 1 ? 0 : 2;
}
string count(double n, const string& shown, const char* one, const char* many) {
  auto i = words_.find(string("{0} ") + many);
  if (i == words_.end()) return shown + " " + (n == 1 ? one : many);
  const Json& f = i->second; string form = f.s();
  if (f.isList()) { int k = formOf(n); form = f[k == 0 ? 0 : k == 1 ? 1 : (int)f.size() - 1].s(); }
  return replaced(form, "{0}", shown);
}

// Lazy gaps, as (.*?) between ^ and $.
static bool fits(const vector<string>& parts, size_t at, const string& text, size_t from, vector<string>& found) {
  const string& next = parts[at]; bool last = at + 1 == parts.size();
  for (size_t p = from;; p++) {
    p = text.find(next, p); if (p == string::npos) return false;
    if (last) { p = text.size() - next.size(); if (p < from || text.compare(p, string::npos, next) != 0) return false; found.push_back(text.substr(from, p - from)); return true; }
    found.push_back(text.substr(from, p - from));
    if (fits(parts, at + 1, text, p + next.size(), found)) return true;
    found.pop_back();
  }
}
static bool sentences(const string& s) { for (size_t i = 0; i + 2 < s.size(); i++) if (s[i] == '.' && s[i + 1] == ' ' && s[i + 2] >= 'A' && s[i + 2] <= 'Z') return true; return false; }
string server(const string& text) {
  if (code_ == "en" || text.empty()) return text;
  auto known = words_.find(text); if (known != words_.end() && known->second.isText()) return known->second.s();
  auto putIn = [&](const Said& s, vector<string>& found) { vector<string> v; for (auto& f : found) v.push_back(has(f, " ") ? server(f) : f); return put(T(s.key), v); };
  const Said* wide = nullptr; vector<string> wideFound;
  for (auto& s : said_) {
    if (!starts(text, s.parts[0])) continue;
    vector<string> found; if (!fits(s.parts, 1, text, s.parts[0].size(), found)) continue;
    bool whole = false; for (auto& f : found) if (sentences(f)) whole = true;
    if (!whole) return putIn(s, found);
    if (!wide) { wide = &s; wideFound = found; }
  }
  vector<string> one; size_t from = 0;
  for (size_t i = 0; i + 2 < text.size(); i++) if (text[i] == '.' && text[i + 1] == ' ' && text[i + 2] >= 'A' && text[i + 2] <= 'Z') { one.push_back(text.substr(from, i + 1 - from)); from = i + 2; }
  one.push_back(text.substr(from));
  auto all = [&] { vector<string> o; for (auto& s : one) o.push_back(server(s)); return join(o, " "); };
  if (one.size() > 1 && server(one[0]) != one[0]) return all();
  return wide ? putIn(*wide, wideFound) : one.size() > 1 ? all() : text;
}

string number(double n) {
  string s = str((long long)fabs(round(n))); int from = locale_["from"].i(4); const string& group = locale_["group"].s();
  if ((int)s.size() >= from) for (int i = (int)s.size() - 3; i > 0; i -= 3) s.insert(i, group);
  return n < 0 ? "-" + s : s;
}
static string written(const Json& shape, const Clock& c) {
  string out;
  for (auto& p : shape["parts"].items()) {
    const string& k = p[0].s();
    if (k.empty()) out += p[1].s();
    else if (k == "M") out += shape["months"][c.month - 1].s();
    else if (k == "D") out += str(c.day);
    else if (k == "Y") out += str(c.year);
    else if (k == "H") out += str(c.hour);
    else if (k == "K") out += fmt("%02d", c.hour);
    else if (k == "h") out += str(c.hour % 12 ? c.hour % 12 : 12);
    else if (k == "m") out += fmt("%02d", c.minute);
    else if (k == "p") out += c.hour < 12 ? "AM" : "PM";
  }
  return out;
}
string timeText(i64 ms) { return written(locale_["time"], localClock(ms)); }
string dayText(i64 ms, bool year, bool longMonth) { return written(locale_[longMonth ? "dayLong" : year ? "dayYear" : "day"], localClock(ms)); }
} // namespace lang

string T(const string& text) { string w = lang::wordsFor(text); return w.empty() ? text : w; }
vector<N> fill(const string& text, const vector<N>& nodes) {
  vector<N> out; string now; auto flush = [&] { if (!now.empty()) out.push_back(words(now)); now.clear(); };
  for (size_t i = 0; i < text.size(); i++) {
    if (text[i] == '{' && i + 2 < text.size() && text[i + 2] == '}' && text[i + 1] >= '0' && text[i + 1] <= '9') { flush(); size_t k = text[i + 1] - '0'; if (k < nodes.size() && nodes[k]) out.push_back(nodes[k]); i += 2; }
    else now += text[i];
  }
  flush(); return out;
}
