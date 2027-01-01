// The ground everything stands on: text, numbers, JSON, files, time, the log.
// Text is UTF-8 in std::string everywhere; plat/ turns it into what Windows wants.
#pragma once
#include <cstdint>
#include <cstddef>
#include <cstring>
#include <cmath>
#include <string>
#include <string_view>
#include <vector>
#include <map>
#include <unordered_map>
#include <functional>
#include <memory>
#include <mutex>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <thread>
#include <algorithm>
#include <utility>

using std::string;
using std::string_view;
using std::vector;
using u8 = uint8_t;
using u16 = uint16_t;
using u32 = uint32_t;
using u64 = unsigned long long;
using i64 = long long;
using Bytes = std::vector<u8>;
using Fn = std::function<void()>;

// --- text ------------------------------------------------------------------------------

string fmt(const char* format, ...);
string lower(string_view s); // A-Z only
string upper(string_view s);
string upperText(string_view s); // letters of the languages we have, too
string trim(string_view s);
bool starts(string_view s, string_view with);
bool ends(string_view s, string_view with);
bool has(string_view s, string_view part);
bool sameNoCase(string_view a, string_view b);
string replaced(string s, string_view from, string_view to);
vector<string> split(string_view s, string_view by);
string join(const vector<string>& parts, string_view by);
string hex(const void* data, size_t size);
string hex(const Bytes& b);
bool unhex(string_view s, Bytes& out);
string base64(const void* data, size_t size);
bool unbase64(string_view s, Bytes& out);
string urlPart(string_view s); // encodeURIComponent
string urlDecode(string_view s);
string squeeze(string_view s); // runs of white space become one space
double toNumber(string_view s, double otherwise = 0);
long long toInt(string_view s, long long otherwise = 0);
bool allDigits(string_view s);
inline string str(long long n) { return std::to_string(n); }
inline string str(int n) { return std::to_string(n); }
string str(double n); // as JavaScript writes it: 1, 1.5
inline string asText(const Bytes& b) { return string((const char*)b.data(), b.size()); }
inline Bytes asBytes(string_view s) { return Bytes(s.begin(), s.end()); }
inline string cut(string_view s, size_t n) { return string(s.substr(0, n)); }
string cutText(string_view s, size_t letters); // whole letters

// UTF-8 <-> code points. next() moves `at` on and never reads past the end.
u32 nextLetter(string_view s, size_t& at);
size_t letterBefore(string_view s, size_t at); // where the letter before `at` starts
void putLetter(string& out, u32 letter);
std::u16string toUtf16(string_view s);
string fromUtf16(const char16_t* s, size_t n);
string validText(string_view s); // broken UTF-8 repaired

// A tiny pattern check instead of <regex>: does all of s match? Sets: [a-z0-9_], \d, . ;
// then ?, *, +, {n}, {n,m}; | and groups are not in it.
bool matches(string_view s, const char* pattern);
inline bool isOneOf(string_view s, std::initializer_list<string_view> of) { for (auto& x : of) if (s == x) return true; return false; }

// --- JSON ------------------------------------------------------------------------------

class Json {
 public:
  enum Type : u8 { Null, Bool, Number, Text, List, Object };
  using Entry = std::pair<string, Json>;

  Json() {}
  Json(std::nullptr_t) {}
  Json(bool v) : type_(Bool), number_(v ? 1 : 0) {}
  Json(int v) : type_(Number), number_(v) {}
  Json(unsigned v) : type_(Number), number_(v) {}
  Json(long v) : type_(Number), number_((double)v) {}
  Json(long long v) : type_(Number), number_((double)v) {}
  Json(unsigned long long v) : type_(Number), number_((double)v) {}
  Json(double v) : type_(Number), number_(v) {}
  Json(const char* v) : type_(Text), text_(v) {}
  Json(string v) : type_(Text), text_(std::move(v)) {}
  Json(string_view v) : type_(Text), text_(v) {}

  static Json list() { Json j; j.type_ = List; return j; }
  static Json list(std::initializer_list<Json> items) { Json j; j.type_ = List; j.list_ = items; return j; }
  static Json object() { Json j; j.type_ = Object; return j; }
  static Json object(std::initializer_list<Entry> items) { Json j; j.type_ = Object; j.entries_ = items; return j; }
  static Json of(const vector<string>& items) { Json j; j.type_ = List; for (auto& i : items) j.list_.push_back(i); return j; }

  Type type() const { return type_; }
  bool isNull() const { return type_ == Null; }
  bool isText() const { return type_ == Text; }
  bool isNumber() const { return type_ == Number; }
  bool isBool() const { return type_ == Bool; }
  bool isList() const { return type_ == List; }
  bool isObject() const { return type_ == Object; }
  // JavaScript's idea of true: not null, false, 0 or "".
  explicit operator bool() const { return type_ == Text ? !text_.empty() : type_ == List || type_ == Object ? true : type_ != Null && number_ != 0 && number_ == number_; }

  // Of a value that goes away at the end of the line, a copy: for (auto& x : ask().items()).
  const string& s() const &;
  string s() && { return ((const Json&)*this).s(); }
  string s(string_view otherwise) const { return type_ == Text ? text_ : string(otherwise); }
  double n(double otherwise = 0) const { return type_ == Number || type_ == Bool ? number_ : type_ == Text ? toNumber(text_, otherwise) : otherwise; }
  int i(int otherwise = 0) const;
  long long l(long long otherwise = 0) const;
  bool b(bool otherwise = false) const { return type_ == Null ? otherwise : bool(*this); }
  string text() const; // as String(value) writes it; "" for null

  size_t size() const { return type_ == List ? list_.size() : type_ == Object ? entries_.size() : 0; }
  bool empty() const { return size() == 0; }
  const Json& operator[](string_view key) const &;
  const Json& operator[](const char* key) const & { return (*this)[string_view(key)]; }
  const Json& operator[](size_t at) const &;
  const Json& operator[](int at) const & { return (*this)[(size_t)at]; }
  Json operator[](string_view key) && { return ((const Json&)*this)[key]; }
  Json operator[](const char* key) && { return ((const Json&)*this)[string_view(key)]; }
  Json operator[](size_t at) && { return ((const Json&)*this)[at]; }
  Json operator[](int at) && { return ((const Json&)*this)[(size_t)at]; }
  bool has(string_view key) const;
  Json& at(string_view key); // made when it is not there
  Json& set(string_view key, Json value) { at(key) = std::move(value); return *this; }
  Json& merge(const Json& more);
  void remove(string_view key);
  void push(Json value) { if (type_ != List) { *this = list(); } list_.push_back(std::move(value)); }
  const vector<Json>& items() const & { return list_; }
  vector<Json>& items() & { return list_; }
  vector<Json> items() && { return std::move(list_); }
  const vector<Entry>& entries() const & { return entries_; }
  vector<Entry>& entries() & { return entries_; }
  vector<Entry> entries() && { return std::move(entries_); }

  bool operator==(const Json& o) const;
  bool operator!=(const Json& o) const { return !(*this == o); }

  string dump(int indent = 0) const;
  static Json parse(string_view text, bool* ok = nullptr);

 private:
  Type type_ = Null;
  double number_ = 0;
  string text_;
  vector<Json> list_;
  vector<Entry> entries_;
  void write(string& out, int indent, int depth) const;
};

// --- time ------------------------------------------------------------------------------

i64 nowMs();      // since 1970
double ticksMs(); // never goes back
struct Clock { int year, month, day, hour, minute, second, weekday; }; // month 1-12, weekday 0 = Sunday
Clock localClock(i64 ms);
i64 parseIso(string_view iso); // -1 when it is none
string isoTime(i64 ms);

// --- files -----------------------------------------------------------------------------

namespace files {
#ifdef _WIN32
constexpr char SEP = '\\';
#else
constexpr char SEP = '/';
#endif
string joinPath(string_view a, string_view b);
template <class... More> string joinPath(string_view a, string_view b, More... more) { return joinPath(joinPath(a, b), more...); }
string nameOf(string_view path);
string folderOf(string_view path);
string extensionOf(string_view path); // ".png", small letters
bool exists(const string& path);
bool isFolder(const string& path);
i64 sizeOf(const string& path); // -1 when there is none
i64 modifiedMs(const string& path);
bool makeFolder(const string& path); // and the ones above
bool read(const string& path, Bytes& out, size_t most = SIZE_MAX);
string readText(const string& path, size_t most = 64u << 20); // "" when there is none
bool write(const string& path, const void* data, size_t size); // in place of the old one in one step
inline bool write(const string& path, const Bytes& b) { return write(path, b.data(), b.size()); }
inline bool write(const string& path, string_view s) { return write(path, s.data(), s.size()); }
bool append(const string& path, string_view s);
bool copy(const string& from, const string& to);
bool move(const string& from, const string& to); // replaces a file
bool removeFile(const string& path);
bool removeTree(const string& path);
struct Entry { string name; bool folder; i64 size; i64 modified, created, used; };
vector<Entry> list(const string& folder); // without . and ..
Json readJson(const string& path);
bool writeJson(const string& path, const Json& value, int indent = 2);
i64 freeSpace(const string& path); // bytes, -1 unknown
string lastError(); // why the last one of these failed, for people

// A file read or written in pieces.
class File {
 public:
  File() {}
  ~File() { close(); }
  File(const File&) = delete;
  File& operator=(const File&) = delete;
  bool openRead(const string& path);
  bool openWrite(const string& path, bool append = false);
  size_t read(void* to, size_t size);
  bool write(const void* from, size_t size);
  bool seek(i64 at);
  i64 size();
  bool isOpen() const { return handle_ != (intptr_t)-1; }
  void close();
 private:
  intptr_t handle_ = (intptr_t)-1;
};
} // namespace files

// --- the log ---------------------------------------------------------------------------

namespace logs {
void open(const string& file); // the launcher's own; grows to 1 MB, then starts over beside launcher.old.log
void say(const char* area, const string& line);
const string& file();
}

u64 randomNumber();
string randomHex(int bytes);
void randomBytes(void* out, size_t size); // from the system, for keys

struct Defer { Fn run; ~Defer() { if (run) run(); } };
