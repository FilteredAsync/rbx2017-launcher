#include "base.h"
#include <cstdarg>
#include <cstdio>
#include <cstdlib>
#include <ctime>

// --- text ------------------------------------------------------------------------------

string fmt(const char* format, ...) {
  va_list args, again;
  va_start(args, format);
  va_copy(again, args);
  int n = vsnprintf(nullptr, 0, format, args);
  va_end(args);
  string out(n > 0 ? n : 0, 0);
  if (n > 0) vsnprintf(&out[0], n + 1, format, again);
  va_end(again);
  return out;
}

string lower(string_view s) { string o(s); for (char& c : o) if (c >= 'A' && c <= 'Z') c += 32; return o; }
string upper(string_view s) { string o(s); for (char& c : o) if (c >= 'a' && c <= 'z') c -= 32; return o; }

string upperText(string_view s) {
  string out;
  for (size_t at = 0; at < s.size();) {
    u32 c = nextLetter(s, at);
    if (c >= 'a' && c <= 'z') c -= 32;
    else if (c == 0xFF) c = 0x178;
    else if (c >= 0xE0 && c < 0xFF && c != 0xF7) c -= 32;
    else if (c >= 0x100 && c < 0x180 && c != 0x131 && c != 0x138 && c != 0x149 && c != 0x17F) {
      bool odd = (c >= 0x139 && c <= 0x148) || (c >= 0x179 && c <= 0x17E);
      if (odd ? !(c & 1) : (c & 1)) c -= 1;
    } else if (c == 0x131) c = 'I';
    else if (c >= 0x430 && c < 0x450) c -= 32;
    else if (c >= 0x450 && c < 0x460) c -= 80;
    putLetter(out, c);
  }
  return out;
}

string trim(string_view s) {
  size_t a = 0, b = s.size();
  while (a < b && (u8)s[a] <= 32) a++;
  while (b > a && (u8)s[b - 1] <= 32) b--;
  return string(s.substr(a, b - a));
}

bool starts(string_view s, string_view w) { return s.size() >= w.size() && memcmp(s.data(), w.data(), w.size()) == 0; }
bool ends(string_view s, string_view w) { return s.size() >= w.size() && memcmp(s.data() + s.size() - w.size(), w.data(), w.size()) == 0; }
bool has(string_view s, string_view part) { return s.find(part) != string_view::npos; }
bool sameNoCase(string_view a, string_view b) {
  if (a.size() != b.size()) return false;
  for (size_t i = 0; i < a.size(); i++) {
    char x = a[i], y = b[i];
    if (x >= 'A' && x <= 'Z') x += 32;
    if (y >= 'A' && y <= 'Z') y += 32;
    if (x != y) return false;
  }
  return true;
}

string replaced(string s, string_view from, string_view to) {
  if (from.empty()) return s;
  for (size_t at = 0; (at = s.find(from, at)) != string::npos; at += to.size()) s.replace(at, from.size(), to);
  return s;
}

vector<string> split(string_view s, string_view by) {
  vector<string> out;
  size_t at = 0;
  for (;;) {
    size_t next = by.empty() ? string_view::npos : s.find(by, at);
    out.emplace_back(s.substr(at, next == string_view::npos ? string_view::npos : next - at));
    if (next == string_view::npos) return out;
    at = next + by.size();
  }
}

string join(const vector<string>& parts, string_view by) {
  string out;
  for (size_t i = 0; i < parts.size(); i++) { if (i) out += by; out += parts[i]; }
  return out;
}

string hex(const void* data, size_t size) {
  static const char* d = "0123456789abcdef";
  const u8* p = (const u8*)data;
  string out(size * 2, 0);
  for (size_t i = 0; i < size; i++) { out[i * 2] = d[p[i] >> 4]; out[i * 2 + 1] = d[p[i] & 15]; }
  return out;
}
string hex(const Bytes& b) { return hex(b.data(), b.size()); }

static int hexDigit(char c) { return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1; }

bool unhex(string_view s, Bytes& out) {
  out.clear();
  if (s.size() % 2) return false;
  for (size_t i = 0; i < s.size(); i += 2) {
    int a = hexDigit(s[i]), b = hexDigit(s[i + 1]);
    if (a < 0 || b < 0) return false;
    out.push_back(u8(a << 4 | b));
  }
  return true;
}

string base64(const void* data, size_t size) {
  static const char* d = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const u8* p = (const u8*)data;
  string out;
  out.reserve((size + 2) / 3 * 4);
  for (size_t i = 0; i < size; i += 3) {
    u32 v = p[i] << 16 | (i + 1 < size ? p[i + 1] << 8 : 0) | (i + 2 < size ? p[i + 2] : 0);
    out += d[v >> 18]; out += d[v >> 12 & 63];
    out += i + 1 < size ? d[v >> 6 & 63] : '='; out += i + 2 < size ? d[v & 63] : '=';
  }
  return out;
}

bool unbase64(string_view s, Bytes& out) {
  out.clear();
  u32 v = 0; int bits = 0;
  for (char c : s) {
    int d = c >= 'A' && c <= 'Z' ? c - 'A' : c >= 'a' && c <= 'z' ? c - 'a' + 26 : c >= '0' && c <= '9' ? c - '0' + 52 : c == '+' || c == '-' ? 62 : c == '/' || c == '_' ? 63 : -1;
    if (d < 0) { if (c == '=' || (u8)c <= 32) continue; return false; }
    v = v << 6 | d; bits += 6;
    if (bits >= 8) { bits -= 8; out.push_back(u8(v >> bits)); v &= (1u << bits) - 1; }
  }
  return true;
}

string urlPart(string_view s) {
  string out;
  for (char c : s) {
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || strchr("-_.!~*'()", c)) { if (c) { out += c; continue; } }
    out += fmt("%%%02X", (u8)c);
  }
  return out;
}

string urlDecode(string_view s) {
  string out;
  for (size_t i = 0; i < s.size(); i++) {
    if (s[i] == '%' && i + 2 < s.size() && hexDigit(s[i + 1]) >= 0 && hexDigit(s[i + 2]) >= 0) { out += char(hexDigit(s[i + 1]) << 4 | hexDigit(s[i + 2])); i += 2; }
    else out += s[i];
  }
  return out;
}

string squeeze(string_view s) {
  string out;
  for (char c : s) {
    bool space = c == ' ' || c == '\n' || c == '\t' || c == '\r' || c == '\f';
    if (!space) out += c;
    else if (out.empty() || out.back() != ' ') out += ' ';
  }
  return out;
}

double toNumber(string_view s, double otherwise) {
  string t = trim(s);
  if (t.empty()) return otherwise;
  // By hand: strtod listens to the system's language.
  size_t i = 0;
  double sign = 1, v = 0;
  if (t[i] == '-') { sign = -1; i++; } else if (t[i] == '+') i++;
  bool any = false;
  for (; i < t.size() && t[i] >= '0' && t[i] <= '9'; i++) { v = v * 10 + (t[i] - '0'); any = true; }
  if (i < t.size() && t[i] == '.') {
    double place = 0.1; int n = 0; double part = 0, scale = 1;
    for (i++; i < t.size() && t[i] >= '0' && t[i] <= '9'; i++) { if (n++ < 17) { part = part * 10 + (t[i] - '0'); scale *= 10; } any = true; }
    (void)place;
    v += part / scale;
  }
  if (!any) return otherwise;
  if (i < t.size() && (t[i] == 'e' || t[i] == 'E')) {
    size_t k = i + 1; int es = 1, e = 0; bool digits = false;
    if (k < t.size() && (t[k] == '-' || t[k] == '+')) es = t[k++] == '-' ? -1 : 1;
    for (; k < t.size() && t[k] >= '0' && t[k] <= '9'; k++) { if (e < 400) e = e * 10 + (t[k] - '0'); digits = true; }
    if (digits) { v *= pow(10.0, es * e); i = k; }
  }
  return i == t.size() ? sign * v : otherwise;
}

long long toInt(string_view s, long long otherwise) {
  size_t i = 0;
  while (i < s.size() && (u8)s[i] <= 32) i++;
  bool minus = i < s.size() && s[i] == '-';
  if (i < s.size() && (s[i] == '-' || s[i] == '+')) i++;
  if (i >= s.size() || s[i] < '0' || s[i] > '9') return otherwise;
  unsigned long long v = 0;
  for (; i < s.size() && s[i] >= '0' && s[i] <= '9'; i++) { if (v > 922337203685477579ull) return otherwise; v = v * 10 + (s[i] - '0'); }
  return minus ? -(long long)v : (long long)v;
}

bool allDigits(string_view s) { for (char c : s) if (c < '0' || c > '9') return false; return !s.empty(); }

string str(double n) {
  if (n != n) return "NaN";
  if (n == floor(n) && fabs(n) < 9e15) return fmt("%lld", (long long)n);
  for (int digits = 6; digits <= 17; digits++) {
    string t = fmt("%.*g", digits, n);
    for (char& c : t) if (c == ',') c = '.';
    if (digits == 17 || toNumber(t) == n) return t;
  }
  return "0";
}

u32 nextLetter(string_view s, size_t& at) {
  if (at >= s.size()) return 0;
  u8 c = (u8)s[at++];
  if (c < 0x80) return c;
  int more = c >= 0xF0 && c < 0xF8 ? 3 : c >= 0xE0 ? 2 : c >= 0xC2 && c < 0xE0 ? 1 : -1;
  if (more < 0 || c >= 0xF8) return 0xFFFD;
  u32 v = c & (0x3F >> more);
  for (int i = 0; i < more; i++) {
    if (at >= s.size() || ((u8)s[at] & 0xC0) != 0x80) return 0xFFFD;
    v = v << 6 | ((u8)s[at++] & 0x3F);
  }
  if (v > 0x10FFFF || (v >= 0xD800 && v < 0xE000) || (more == 2 && v < 0x800) || (more == 3 && v < 0x10000)) return 0xFFFD;
  return v;
}

size_t letterBefore(string_view s, size_t at) {
  if (at == 0) return 0;
  at--;
  while (at > 0 && ((u8)s[at] & 0xC0) == 0x80) at--;
  return at;
}

void putLetter(string& o, u32 c) {
  if (c < 0x80) o += (char)c;
  else if (c < 0x800) { o += char(0xC0 | c >> 6); o += char(0x80 | (c & 63)); }
  else if (c < 0x10000) { o += char(0xE0 | c >> 12); o += char(0x80 | (c >> 6 & 63)); o += char(0x80 | (c & 63)); }
  else { o += char(0xF0 | c >> 18); o += char(0x80 | (c >> 12 & 63)); o += char(0x80 | (c >> 6 & 63)); o += char(0x80 | (c & 63)); }
}

std::u16string toUtf16(string_view s) {
  std::u16string out;
  for (size_t at = 0; at < s.size();) {
    u32 c = nextLetter(s, at);
    if (c < 0x10000) out += (char16_t)c;
    else { c -= 0x10000; out += char16_t(0xD800 + (c >> 10)); out += char16_t(0xDC00 + (c & 1023)); }
  }
  return out;
}

string fromUtf16(const char16_t* s, size_t n) {
  string out;
  for (size_t i = 0; i < n; i++) {
    u32 c = s[i];
    if (c >= 0xD800 && c < 0xDC00 && i + 1 < n && s[i + 1] >= 0xDC00 && s[i + 1] < 0xE000) c = 0x10000 + ((c - 0xD800) << 10) + (s[++i] - 0xDC00);
    else if (c >= 0xD800 && c < 0xE000) c = 0xFFFD;
    putLetter(out, c);
  }
  return out;
}

string validText(string_view s) {
  string out;
  for (size_t at = 0; at < s.size();) putLetter(out, nextLetter(s, at));
  return out;
}

string cutText(string_view s, size_t letters) {
  size_t at = 0;
  while (letters-- && at < s.size()) nextLetter(s, at);
  return string(s.substr(0, at));
}

// One piece of a pattern: a set or a letter, and how often.
static bool inSet(const char*& p, char c) {
  bool found = false;
  if (*p == '[') {
    p++;
    bool no = *p == '^';
    if (no) p++;
    while (*p && *p != ']') {
      char a = *p++;
      if (a == '\\' && *p) { a = *p++; if (a == 'd') { if (c >= '0' && c <= '9') found = true; continue; } }
      if (*p == '-' && p[1] && p[1] != ']') { char b = p[1]; p += 2; if (c >= a && c <= b) found = true; }
      else if (c == a) found = true;
    }
    if (*p) p++;
    return found != no;
  }
  if (*p == '.') { p++; return true; }
  if (*p == '\\') { p++; char a = *p++; return a == 'd' ? c >= '0' && c <= '9' : a == c; }
  return *p++ == c;
}

static bool matchFrom(string_view s, const char* p) {
  if (!*p) return s.empty();
  const char* after = p;
  inSet(after, 0);
  size_t least = 1, most = 1;
  const char* rest = after;
  if (*rest == '?') { least = 0; rest++; }
  else if (*rest == '*') { least = 0; most = SIZE_MAX; rest++; }
  else if (*rest == '+') { most = SIZE_MAX; rest++; }
  else if (*rest == '{') {
    rest++;
    least = 0;
    while (*rest >= '0' && *rest <= '9') least = least * 10 + (*rest++ - '0');
    most = least;
    if (*rest == ',') { rest++; if (*rest == '}') most = SIZE_MAX; else { most = 0; while (*rest >= '0' && *rest <= '9') most = most * 10 + (*rest++ - '0'); } }
    if (*rest == '}') rest++;
  }
  size_t n = 0;
  while (n < most && n < s.size()) { const char* q = p; if (!inSet(q, s[n])) break; n++; }
  for (;; n--) {
    if (n < least) return false;
    if (matchFrom(s.substr(n), rest)) return true;
    if (n == 0) return false;
  }
}
bool matches(string_view s, const char* pattern) { return matchFrom(s, pattern); }

// --- JSON ------------------------------------------------------------------------------

static const Json NOTHING;
static const string NO_TEXT;

const string& Json::s() const & { return type_ == Text ? text_ : NO_TEXT; }
int Json::i(int o) const { double v = n(o); return v > 2147483647.0 ? 2147483647 : v < -2147483648.0 ? INT32_MIN : v != v ? o : (int)v; }
long long Json::l(long long o) const { double v = n((double)o); return v != v || fabs(v) > 9.2e18 ? o : (long long)v; }

string Json::text() const {
  switch (type_) {
    case Text: return text_;
    case Number: return str(number_);
    case Bool: return number_ ? "true" : "false";
    case Null: return "";
    default: return dump();
  }
}

const Json& Json::operator[](string_view key) const & {
  for (auto& e : entries_) if (e.first == key) return e.second;
  return NOTHING;
}
const Json& Json::operator[](size_t at) const & { return at < list_.size() ? list_[at] : NOTHING; }
bool Json::has(string_view key) const { for (auto& e : entries_) if (e.first == key) return true; return false; }
Json& Json::at(string_view key) {
  if (type_ != Object) { *this = object(); }
  for (auto& e : entries_) if (e.first == key) return e.second;
  entries_.emplace_back(string(key), Json());
  return entries_.back().second;
}
Json& Json::merge(const Json& more) { for (auto& e : more.entries_) set(e.first, e.second); return *this; }
void Json::remove(string_view key) {
  for (size_t i = 0; i < entries_.size(); i++) if (entries_[i].first == key) { entries_.erase(entries_.begin() + i); return; }
}

bool Json::operator==(const Json& o) const {
  if (type_ != o.type_) return false;
  switch (type_) {
    case Null: return true;
    case Bool: case Number: return number_ == o.number_;
    case Text: return text_ == o.text_;
    case List: return list_ == o.list_;
    case Object:
      if (entries_.size() != o.entries_.size()) return false;
      for (auto& e : entries_) if (!o.has(e.first) || !(o[e.first] == e.second)) return false;
      return true;
  }
  return false;
}

static void writeText(string& out, const string& s) {
  out += '"';
  for (char c : s) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default: if ((u8)c < 32) out += fmt("\\u%04x", (u8)c); else out += c;
    }
  }
  out += '"';
}

void Json::write(string& out, int indent, int depth) const {
  auto line = [&](int d) { if (indent) { out += '\n'; out.append((size_t)indent * d, ' '); } };
  switch (type_) {
    case Null: out += "null"; break;
    case Bool: out += number_ ? "true" : "false"; break;
    case Number: out += number_ != number_ || fabs(number_) > 1.7e308 ? "null" : str(number_); break;
    case Text: writeText(out, text_); break;
    case List:
      if (list_.empty()) { out += "[]"; break; }
      out += '[';
      for (size_t i = 0; i < list_.size(); i++) { if (i) out += ','; line(depth + 1); list_[i].write(out, indent, depth + 1); }
      line(depth); out += ']';
      break;
    case Object:
      if (entries_.empty()) { out += "{}"; break; }
      out += '{';
      for (size_t i = 0; i < entries_.size(); i++) {
        if (i) out += ',';
        line(depth + 1); writeText(out, entries_[i].first); out += indent ? ": " : ":"; entries_[i].second.write(out, indent, depth + 1);
      }
      line(depth); out += '}';
      break;
  }
}
string Json::dump(int indent) const { string out; write(out, indent, 0); return out; }

namespace {
struct Reader {
  string_view s;
  size_t at = 0;
  bool bad = false;
  void skip() { while (at < s.size() && (s[at] == ' ' || s[at] == '\n' || s[at] == '\r' || s[at] == '\t')) at++; }
  bool word(const char* w) { size_t n = strlen(w); if (s.substr(at, n) != w) return false; at += n; return true; }
  string text() {
    string out;
    at++;
    for (;;) {
      if (at >= s.size()) { bad = true; return out; }
      char c = s[at++];
      if (c == '"') return out;
      if (c != '\\') { out += c; continue; }
      if (at >= s.size()) { bad = true; return out; }
      c = s[at++];
      switch (c) {
        case 'n': out += '\n'; break;
        case 't': out += '\t'; break;
        case 'r': out += '\r'; break;
        case 'b': out += '\b'; break;
        case 'f': out += '\f'; break;
        case 'u': {
          auto four = [&]() { u32 v = 0; for (int i = 0; i < 4; i++) { int d = at < s.size() ? hexDigit(s[at]) : -1; if (d < 0) { bad = true; return v; } at++; v = v << 4 | d; } return v; };
          u32 v = four();
          if (v >= 0xD800 && v < 0xDC00 && at + 1 < s.size() && s[at] == '\\' && s[at + 1] == 'u') { at += 2; u32 w = four(); v = w >= 0xDC00 && w < 0xE000 ? 0x10000 + ((v - 0xD800) << 10) + (w - 0xDC00) : 0xFFFD; }
          else if (v >= 0xD800 && v < 0xE000) v = 0xFFFD;
          putLetter(out, v);
          break;
        }
        default: out += c;
      }
    }
  }
  Json value(int depth) {
    skip();
    if (at >= s.size() || depth > 200) { bad = true; return {}; }
    char c = s[at];
    if (c == '{') {
      Json out = Json::object();
      at++; skip();
      if (at < s.size() && s[at] == '}') { at++; return out; }
      while (!bad) {
        skip();
        if (at >= s.size() || s[at] != '"') { bad = true; break; }
        string key = text();
        skip();
        if (at >= s.size() || s[at] != ':') { bad = true; break; }
        at++;
        out.entries().emplace_back(std::move(key), value(depth + 1));
        skip();
        if (at < s.size() && s[at] == ',') { at++; continue; }
        if (at < s.size() && s[at] == '}') { at++; break; }
        bad = true;
      }
      return out;
    }
    if (c == '[') {
      Json out = Json::list();
      at++; skip();
      if (at < s.size() && s[at] == ']') { at++; return out; }
      while (!bad) {
        out.items().push_back(value(depth + 1));
        skip();
        if (at < s.size() && s[at] == ',') { at++; continue; }
        if (at < s.size() && s[at] == ']') { at++; break; }
        bad = true;
      }
      return out;
    }
    if (c == '"') return Json(text());
    if (word("true")) return Json(true);
    if (word("false")) return Json(false);
    if (word("null")) return Json();
    size_t from = at;
    while (at < s.size() && strchr("+-.eE0123456789", s[at]) && s[at]) at++;
    if (from == at) { bad = true; return {}; }
    double v = toNumber(s.substr(from, at - from), NAN);
    if (v != v) bad = true;
    return Json(v);
  }
};
}

Json Json::parse(string_view text, bool* ok) {
  if (starts(text, "\xEF\xBB\xBF")) text.remove_prefix(3);
  Reader r{text};
  Json out = r.value(0);
  r.skip();
  bool good = !r.bad && r.at == text.size();
  if (ok) *ok = good;
  return good ? out : Json();
}

// --- time ------------------------------------------------------------------------------

static i64 daysFrom(int y, int m, int d) { // since 1970
  y -= m <= 2;
  i64 era = (y >= 0 ? y : y - 399) / 400;
  unsigned yoe = unsigned(y - era * 400), doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1, doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + (i64)doe - 719468;
}

i64 parseIso(string_view t) {
  auto num = [&](size_t at, size_t n) { int v = 0; for (size_t i = at; i < at + n; i++) { if (i >= t.size() || t[i] < '0' || t[i] > '9') return -1; v = v * 10 + (t[i] - '0'); } return v; };
  if (t.size() < 10 || t[4] != '-' || t[7] != '-') return -1;
  int y = num(0, 4), m = num(5, 2), d = num(8, 2);
  if (y < 0 || m < 1 || m > 12 || d < 1 || d > 31) return -1;
  i64 ms = daysFrom(y, m, d) * 86400000;
  if (t.size() < 16) return ms;
  int hh = num(11, 2), mm = num(14, 2), ss = t.size() >= 19 && t[16] == ':' ? num(17, 2) : 0;
  if (hh < 0 || mm < 0 || ss < 0) return -1;
  ms += ((hh * 60 + mm) * 60 + ss) * 1000LL;
  size_t at = t.size() >= 19 ? 19 : 16;
  if (at < t.size() && t[at] == '.') { int place = 100; for (at++; at < t.size() && t[at] >= '0' && t[at] <= '9'; at++) { ms += (t[at] - '0') * place; place /= 10; } }
  if (at < t.size() && (t[at] == '+' || t[at] == '-')) {
    int oh = num(at + 1, 2), om = num(at + (at + 3 < t.size() && t[at + 3] == ':' ? 4 : 3), 2);
    if (oh >= 0) ms -= (t[at] == '-' ? -1 : 1) * (oh * 60 + (om > 0 ? om : 0)) * 60000LL;
  }
  return ms;
}

string isoTime(i64 ms) {
  i64 days = ms / 86400000, rest = ms % 86400000;
  if (rest < 0) { rest += 86400000; days--; }
  i64 z = days + 719468, era = (z >= 0 ? z : z - 146096) / 146097;
  unsigned doe = unsigned(z - era * 146097), yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365, doy = doe - (365 * yoe + yoe / 4 - yoe / 100), mp = (5 * doy + 2) / 153;
  int d = doy - (153 * mp + 2) / 5 + 1, m = mp < 10 ? mp + 3 : mp - 9, y = int(yoe + era * 400) + (m <= 2);
  return fmt("%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", y, m, d, int(rest / 3600000), int(rest / 60000 % 60), int(rest / 1000 % 60), int(rest % 1000));
}

// --- files: what is the same on both systems ---------------------------------------------

namespace files {
string joinPath(string_view a, string_view b) {
  if (a.empty()) return string(b);
  if (b.empty()) return string(a);
  string out(a);
  if (out.back() != SEP && out.back() != '/') out += SEP;
  for (char c : b) out += c == '/' ? SEP : c;
  return out;
}
static size_t lastSep(string_view p) { size_t at = p.find_last_of(SEP == '\\' ? "\\/" : "/"); return at; }
string nameOf(string_view p) { size_t at = lastSep(p); return string(at == string_view::npos ? p : p.substr(at + 1)); }
string folderOf(string_view p) {
  size_t at = lastSep(p);
  if (at == string_view::npos) return "";
  if (at == 0 || (at == 2 && p[1] == ':')) return string(p.substr(0, at + 1));
  return string(p.substr(0, at));
}
string extensionOf(string_view p) { string n = nameOf(p); size_t at = n.find_last_of('.'); return at == string::npos || at == 0 ? "" : lower(n.substr(at)); }

bool read(const string& path, Bytes& out, size_t most) {
  out.clear();
  File f;
  if (!f.openRead(path)) return false;
  i64 size = f.size();
  if (size < 0 || (u64)size > most) return false;
  out.resize((size_t)size);
  size_t n = size ? f.read(out.data(), out.size()) : 0;
  out.resize(n);
  if (!size) { // what Linux tells about itself has no size beforehand
    u8 some[4096]; size_t k; while ((k = f.read(some, sizeof some)) > 0) { if (out.size() + k > most) return false; out.insert(out.end(), some, some + k); } return true;
  }
  return (i64)n == size;
}
string readText(const string& path, size_t most) { Bytes b; return read(path, b, most) ? asText(b) : ""; }
bool write(const string& path, const void* data, size_t size) {
  string part = path + ".new";
  { File f; if (!f.openWrite(part) && (exists(folderOf(path)) || !makeFolder(folderOf(path)) || !f.openWrite(part))) return false; if (!f.write(data, size)) return false; } // the first file of a folder makes it
  if (move(part, path)) return true;
  removeFile(part);
  return false;
}
bool append(const string& path, string_view s) { File f; return f.openWrite(path, true) && f.write(s.data(), s.size()); }
Json readJson(const string& path) { return Json::parse(readText(path)); }
bool writeJson(const string& path, const Json& v, int indent) { makeFolder(folderOf(path)); return write(path, v.dump(indent) + "\n"); }
bool removeTree(const string& path) {
  if (!isFolder(path)) return removeFile(path) || !exists(path);
  bool ok = true;
  for (auto& e : list(path)) ok = removeTree(joinPath(path, e.name)) && ok;
  return removeFile(path) && ok;
}
} // namespace files

// --- the log ---------------------------------------------------------------------------

namespace logs {
static string path_;
static std::mutex lock_;
static i64 size_ = -1;
void open(const string& f) { std::lock_guard<std::mutex> g(lock_); path_ = f; size_ = -1; files::makeFolder(files::folderOf(f)); }
const string& file() { return path_; }
void say(const char* area, const string& line) {
  Clock c = localClock(nowMs());
  string out = fmt("%04d-%02d-%02d %02d:%02d:%02d  %-8s %s\n", c.year, c.month, c.day, c.hour, c.minute, c.second, area, line.c_str());
  std::lock_guard<std::mutex> g(lock_);
  if (path_.empty()) return;
  if (size_ < 0) size_ = std::max<i64>(0, files::sizeOf(path_));
  if (size_ > 1048576) { files::move(path_, files::joinPath(files::folderOf(path_), "launcher.old.log")); size_ = 0; }
  files::append(path_, out);
  size_ += out.size();
}
}

u64 randomNumber() { u64 v; randomBytes(&v, sizeof v); return v; }
string randomHex(int bytes) { Bytes b(bytes); randomBytes(b.data(), b.size()); return hex(b); }
