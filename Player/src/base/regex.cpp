#include "base/regex.h"

int Regex::set(const Letters& l) { Letters x = l; if (fold_) for (int c = 'a'; c <= 'z'; c++) if (l.has((u8)c) || l.has((u8)(c - 32))) { x.add((u8)c); x.add((u8)(c - 32)); } sets_.push_back(x); return (int)sets_.size() - 1; }
int Regex::put(Op op, int a, int b) { code_.push_back({op, a, b}); return (int)code_.size() - 1; }
static void range(u32* bits, int a, int b) { for (int c = a; c <= b; c++) bits[c >> 5] |= 1u << (c & 31); }
// One letter's worth: a class, an escape, a dot or the letter itself.
Regex::Letters Regex::read() {
  Letters l; auto escape = [&](Letters& to) -> int { // -> the one letter it stands for, -1: a whole class
    char c = i_ < p_.size() ? p_[i_++] : '\\'; Letters k; bool neg = false; switch (c) { case 'D': neg = true; case 'd': range(k.bits, '0', '9'); break; case 'W': neg = true; case 'w': range(k.bits, '0', '9'); range(k.bits, 'a', 'z'); range(k.bits, 'A', 'Z'); k.add('_'); break; case 'S': neg = true; case 's': range(k.bits, 9, 13); k.add(' '); break; case 'n': return '\n'; case 'r': return '\r'; case 't': return '\t'; case 'x': { Bytes b; if (i_ + 2 <= p_.size() && unhex(string_view(p_).substr(i_, 2), b)) { i_ += 2; return b[0]; } return 'x'; } default: return (u8)c; } for (int n = 0; n < 8; n++) to.bits[n] |= neg ? ~k.bits[n] : k.bits[n]; return -1; };
  char c = p_[i_++]; if (c == '\\') { int one = escape(l); if (one >= 0) l.add((u8)one); return l; } if (c == '.') { range(l.bits, 0, 255); l.bits[0] &= ~(1u << 10 | 1u << 13); return l; } if (c != '[') { l.add((u8)c); return l; }
  bool neg = i_ < p_.size() && p_[i_] == '^'; if (neg) i_++; while (i_ < p_.size() && p_[i_] != ']') { int a; if (p_[i_] == '\\') { i_++; a = escape(l); if (a < 0) continue; } else a = (u8)p_[i_++]; int b = a; if (i_ + 1 < p_.size() && p_[i_] == '-' && p_[i_ + 1] != ']') { i_++; if (p_[i_] == '\\') { i_++; b = escape(l); } else b = (u8)p_[i_++]; } range(l.bits, a, std::max(a, b)); } i_++; if (fold_) for (int x = 'a'; x <= 'z'; x++) if (l.has((u8)x) || l.has((u8)(x - 32))) { l.add((u8)x); l.add((u8)(x - 32)); } if (neg) for (auto& n : l.bits) n = ~n; return l;
}
void Regex::one() {
  size_t from = i_; int start = (int)code_.size(), group = groups_; char c = p_[i_];
  if (c == '(') {
    i_++; auto at = [&](const char* w) { size_t n = strlen(w); if (p_.compare(i_, n, w)) return false; i_ += n; return true; };
    if (at("?:")) { either(); } else if (at("?<!") || at("?<=")) { bool no = p_[i_ - 1] == '!'; put(no ? NotBehind : Behind, set(read())); } else if (at("?=") || at("?!")) { bool no = p_[i_ - 1] == '!'; int k = put(no ? NotAhead : Ahead); either(); put(Done); code_[k].a = (int)code_.size(); } else { int g = groups_++; put(Save, g * 2); either(); put(Save, g * 2 + 1); }
    if (i_ < p_.size() && p_[i_] == ')') i_++; else ok_ = false;
  } else if (c == '^') { i_++; put(Start); } else if (c == '$') { i_++; put(End); } else if (c == '\\' && i_ + 1 < p_.size() && (p_[i_ + 1] == 'b' || p_[i_ + 1] == 'B')) { put(p_[i_ + 1] == 'b' ? WordEdge : NotEdge); i_ += 2; } else put(Set, set(read()));
  if (i_ >= p_.size()) return; int least = 1, most = 1; c = p_[i_]; size_t until = i_; // how often
  if (c == '*') { least = 0; most = -1; i_++; } else if (c == '+') { most = -1; i_++; } else if (c == '?') { least = 0; i_++; } else if (c == '{' && i_ + 1 < p_.size() && isdigit((u8)p_[i_ + 1])) { i_++; auto num = [&] { int n = 0; while (i_ < p_.size() && isdigit((u8)p_[i_])) n = n * 10 + p_[i_++] - '0'; return n; }; least = most = num(); if (p_[i_] == ',') { i_++; most = isdigit((u8)p_[i_]) ? num() : -1; } i_++; } else return;
  bool lazy = i_ < p_.size() && p_[i_] == '?'; if (lazy) i_++; size_t after = i_; (void)until; int last = groups_; code_.resize(start);
  auto again = [&] { i_ = from; groups_ = group; if (p_[from] == '(') { size_t keep = p_.size(); (void)keep; string whole = p_; p_ = whole.substr(0, until); one(); p_ = whole; } else put(Set, set(read())); };
  auto split = [&](int& k) { k = put(Split); }; auto close = [&](int k, int there) { if (lazy) { code_[k].a = there; code_[k].b = k + 1; } else { code_[k].a = k + 1; code_[k].b = there; } };
  for (int n = 0; n < least; n++) again(); if (most < 0) { int k; split(k); again(); put(Jump, k); close(k, (int)code_.size()); } else { vector<int> open; for (int n = least; n < most; n++) { int k; split(k); open.push_back(k); again(); } for (int k : open) close(k, (int)code_.size()); } i_ = after; groups_ = last;
}
void Regex::row() { while (i_ < p_.size() && p_[i_] != '|' && p_[i_] != ')') one(); }
void Regex::either() {
  int start = (int)code_.size(); row(); if (i_ >= p_.size() || p_[i_] != '|') return; i_++; // a|rest: split a, jump over the rest. What was written moves down by one.
  vector<Code> left(code_.begin() + start, code_.end()); code_.resize(start); put(Split, start + 1); for (auto c : left) { if (c.op == Split) { c.a++; c.b++; } else if (c.op == Jump || c.op == Ahead || c.op == NotAhead) c.a++; code_.push_back(c); } int over = put(Jump); code_[start].b = (int)code_.size(); either(); code_[over].a = (int)code_.size();
}
void Regex::firsts(int pc, vector<u8>& seen, bool& all) {
  for (;;) { if (pc >= (int)code_.size() || seen[pc]) return; seen[pc] = 1; const Code& c = code_[pc]; switch (c.op) { case Set: for (int n = 0; n < 8; n++) first_.bits[n] |= sets_[c.a].bits[n]; return; case Split: firsts(c.a, seen, all); pc = c.b; continue; case Jump: case Ahead: case NotAhead: pc = c.a; continue; case Done: all = true; return; default: pc++; } }
}
Regex::Regex(string_view pattern, const char* flags) : p_(pattern) { fold_ = strchr(flags, 'i'); lines_ = strchr(flags, 'm'); either(); if (i_ < p_.size()) ok_ = false; put(Done); vector<u8> seen(code_.size()); bool all = false; firsts(0, seen, all); if (all) for (auto& n : first_.bits) n = ~0u; }

static bool word(string_view s, size_t at) { return at < s.size() && (isalnum((u8)s[at]) || s[at] == '_') && (u8)s[at] < 128; }
bool Regex::run(string_view s, size_t at, int pc, size_t* saved, size_t& end) const {
  struct Back { int pc; size_t at; int slot; size_t was; }; static thread_local vector<Back> back; size_t floor = back.size();
  for (;;) {
    const Code& c = code_[pc]; bool good = true;
    switch (c.op) {
      case Set: if (at < s.size() && sets_[c.a].has((u8)s[at])) { at++; pc++; } else good = false; break;
      case Split: back.push_back({c.b, at, -1, 0}); pc = c.a; break; case Jump: if (code_[c.a].op == Split && c.a < pc) { // a round of a loop that read nothing ends it
        for (size_t n = back.size(); n-- > floor;) if (back[n].slot < 0) { if (back[n].pc == code_[c.a].b && back[n].at == at) good = false; break; } } pc = c.a; break;
      case Save: back.push_back({0, 0, c.a, saved[c.a]}); saved[c.a] = at; pc++; break;
      case WordEdge: case NotEdge: good = (word(s, at) != (at && word(s, at - 1))) == (c.op == WordEdge); pc++; break;
      case Start: good = !at || (lines_ && s[at - 1] == '\n'); pc++; break; case End: good = at == s.size() || (lines_ && (s[at] == '\n' || s[at] == '\r')); pc++; break;
      case Behind: case NotBehind: good = (at && sets_[c.a].has((u8)s[at - 1])) == (c.op == Behind); pc++; break;
      case Ahead: case NotAhead: { size_t e; good = run(s, at, pc + 1, saved, e) == (c.op == Ahead); pc = code_[pc].a; break; }
      case Done: end = at; back.resize(floor); return true;
    }
    if (good) continue; for (;;) { if (back.size() == floor) return false; Back b = back.back(); back.pop_back(); if (b.slot >= 0) { saved[b.slot] = b.was; continue; } pc = b.pc; at = b.at; break; }
  }
}
bool Regex::find(string_view s, size_t from, Found& out) const {
  size_t saved[20]; for (size_t at = from; at <= s.size(); at++) { if (at < s.size() ? !first_.has((u8)s[at]) : !(first_.bits[0] == ~0u && first_.bits[7] == ~0u)) continue; for (auto& x : saved) x = string::npos; size_t end; if (!run(s, at, 0, saved, end)) continue; out.at = at; out.end = end; for (int g = 0; g < 10; g++) out.groups[g] = g && saved[g * 2] != string::npos && saved[g * 2 + 1] != string::npos ? s.substr(saved[g * 2], saved[g * 2 + 1] - saved[g * 2]) : string_view(); out.groups[0] = s.substr(at, end - at); return true; } return false;
}
string Regex::replace(string_view s, string_view with) const {
  string o; size_t at = 0; Found f; while (at <= s.size() && find(s, at, f)) { o.append(s.substr(at, f.at - at)); for (size_t i = 0; i < with.size(); i++) { if (with[i] == '$' && i + 1 < with.size() && isdigit((u8)with[i + 1])) o.append(f.groups[with[++i] - '0']); else o += with[i]; } if (f.end == f.at) { if (f.at < s.size()) o += s[f.at]; at = f.at + 1; } else at = f.end; } if (at < s.size()) o.append(s.substr(at)); return o;
}
