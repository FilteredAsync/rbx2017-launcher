// A small regular expression, for taking private things out of logs (scrub.cpp)
// and for players' themes: what of JavaScript's they use. Letters, classes,
// groups, |, * + ? {n,m} (and lazy ones), ^ $ with lines, \b, (?= ) (?! ) and a
// look back over one letter, (?<![a-z]). Works on bytes.
#pragma once
#include "base/base.h"

class Regex {
 public:
  explicit Regex(string_view pattern, const char* flags = ""); // i: small letters are big ones, m: lines
  struct Found { size_t at = string::npos, end = 0; string_view groups[10]; };
  bool find(string_view text, size_t from, Found& out) const;
  string replace(string_view text, string_view with) const; // all of them; $1 in it
  bool ok() const { return ok_; }
 private:
  enum Op : u8 { Set, Split, Jump, Save, WordEdge, NotEdge, Start, End, Ahead, NotAhead, Behind, NotBehind, Done };
  struct Code { Op op; int a = 0, b = 0; };
  struct Letters { u32 bits[8] = {0}; bool has(u8 c) const { return bits[c >> 5] >> (c & 31) & 1; } void add(u8 c) { bits[c >> 5] |= 1u << (c & 31); } };
  vector<Code> code_; vector<Letters> sets_; Letters first_; string p_; size_t i_ = 0; bool fold_ = false, lines_ = false, ok_ = true; int groups_ = 1;
  int set(const Letters& l); int put(Op op, int a = 0, int b = 0); Letters read(); void either(); void row(); void one();
  bool run(string_view s, size_t at, int pc, size_t* saved, size_t& end) const; void firsts(int pc, vector<u8>& seen, bool& all);
};
