// Reading the style sheets, finding what applies to a node, and working out
// its style. The notation is the website's; what our sheets never use is left out.
#include "ui/node.h"
#include "ui/image.h"

// --- words as numbers --------------------------------------------------------------------

namespace {
struct Words {
  std::unordered_map<string, Atom> at;
  vector<const string*> all;
  Words() {
    add("");
#define X(w) add(#w);
    WORDS(X)
#undef X
  }
  Atom add(string_view w) {
    auto r = at.emplace(string(w), (Atom)all.size());
    if (r.second) all.push_back(&r.first->first);
    return r.first->second;
  }
};
Words& table() { static Words w; return w; }
}
Atom atom(string_view w) { return table().add(w); }
const string& wordOf(Atom a) { return *table().all[a]; }

static bool space(char c) { return c == ' ' || c == '\n' || c == '\t' || c == '\r' || c == '\f'; }

// Cut at `by`, but not inside brackets and quotes. by ' ': at white space.
static vector<string_view> pieces(string_view s, char by) {
  vector<string_view> out;
  int depth = 0; char quote = 0; size_t from = 0;
  auto push = [&](size_t to) { string_view p = s.substr(from, to - from); while (!p.empty() && space(p.front())) p.remove_prefix(1); while (!p.empty() && space(p.back())) p.remove_suffix(1); if (!p.empty() || by != ' ') out.push_back(p); };
  for (size_t i = 0; i < s.size(); i++) {
    char c = s[i];
    if (quote) { if (c == '\\') i++; else if (c == quote) quote = 0; continue; }
    if (c == '"' || c == '\'') quote = c;
    else if (c == '(' || c == '[') depth++;
    else if (c == ')' || c == ']') depth--;
    else if (!depth && (by == ' ' ? space(c) : c == by)) { push(i); from = i + 1; }
  }
  push(s.size());
  return out;
}

static string unquoted(string_view s) {
  string t = trim(s);
  if (t.size() >= 2 && (t[0] == '"' || t[0] == '\'') && t.back() == t[0]) t = t.substr(1, t.size() - 2);
  string out;
  for (size_t i = 0; i < t.size(); i++) {
    if (t[i] != '\\') { out += t[i]; continue; }
    u32 v = 0; int n = 0; size_t k = i + 1;
    for (; k < t.size() && n < 6 && isxdigit((u8)t[k]); k++, n++) v = v * 16 + (t[k] <= '9' ? t[k] - '0' : (t[k] | 32) - 'a' + 10);
    if (n) { putLetter(out, v); i = k < t.size() && t[k] == ' ' ? k : k - 1; }
    else if (k < t.size()) { out += t[k]; i = k; }
  }
  return out;
}
static string urlIn(string_view v) { return starts(v, "url(") ? unquoted(v.substr(4, v.size() - 5)) : string(); }

// --- selectors ----------------------------------------------------------------------------

static size_t closing(string_view s, size_t open) {
  int depth = 0; char quote = 0;
  for (size_t i = open; i < s.size(); i++) {
    char c = s[i];
    if (quote) { if (c == quote) quote = 0; continue; }
    if (c == '"' || c == '\'') quote = c;
    else if (c == '(') depth++;
    else if (c == ')' && --depth == 0) return i;
  }
  return string_view::npos;
}

static u32 heaviest(const vector<Selector>& in) { u32 w = 0; for (auto& s : in) w = std::max(w, s.weight); return w; }

static bool parseSelector(string_view s, Selector& out) {
  size_t i = 0;
  auto name = [&] { size_t a = i; while (i < s.size() && (isalnum((u8)s[i]) || s[i] == '-' || s[i] == '_' || (u8)s[i] > 127)) i++; return s.substr(a, i - a); };
  char link = 0;
  for (;;) {
    bool gap = false;
    while (i < s.size() && space(s[i])) { i++; gap = true; }
    if (i >= s.size()) break;
    if (s[i] == '>' || s[i] == '+' || s[i] == '~') { link = s[i++]; while (i < s.size() && space(s[i])) i++; }
    else if (gap && !out.parts.empty() && !link) link = ' ';
    else if (!out.parts.empty() && !link) return false;
    Compound c; c.link = link; link = 0;
    size_t from = i;
    while (i < s.size() && !space(s[i]) && s[i] != '>' && s[i] != '+' && s[i] != '~') {
      char k = s[i];
      if (k == '*') { i++; }
      else if (k == '.') { i++; c.classes.push_back(atom(name())); out.weight += 1 << 8; }
      else if (k == '#') { i++; c.id = atom(name()); out.weight += 1 << 16; }
      else if (k == '[') {
        size_t e = s.find(']', i); if (e == string_view::npos) return false;
        string_view b = s.substr(i + 1, e - i - 1); i = e + 1;
        size_t q = b.find('=');
        Compound::Attr a{0, true, "", '='};
        if (q == string_view::npos) a.name = atom(trim(b));
        else { a.any = false; a.value = unquoted(b.substr(q + 1)); string n = trim(b.substr(0, q)); if (!n.empty() && strchr("^$*~|", n.back())) { a.how = n.back(); n.pop_back(); } a.name = atom(n); }
        c.attrs.push_back(a); out.weight += 1 << 8;
      } else if (k == ':') {
        bool two = i + 1 < s.size() && s[i + 1] == ':';
        i += two ? 2 : 1;
        string n = lower(name());
        string_view arg;
        if (i < s.size() && s[i] == '(') { size_t e = closing(s, i); if (e == string_view::npos) return false; arg = s.substr(i + 1, e - i - 1); i = e + 1; }
        if (two || n == "before" || n == "after") { out.pseudo = atom(n); out.weight += 1; continue; }
        Simple t{Simple::Never};
        if (n == "hover") t.kind = Simple::Hover;
        else if (n == "active") t.kind = Simple::Active;
        else if (n == "focus") t.kind = Simple::Focus;
        else if (n == "focus-visible") t.kind = Simple::FocusKeys;
        else if (n == "first-child") t.kind = Simple::First;
        else if (n == "last-child") t.kind = Simple::Last;
        else if (n == "empty") t.kind = Simple::Empty;
        else if (n == "root") t.kind = Simple::Root;
        else if (n == "disabled") { c.attrs.push_back({W_disabled, true, "", '='}); out.weight += 1 << 8; continue; }
        else if (n == "nth-child") {
          t.kind = Simple::Nth;
          string a = replaced(lower(arg), " ", "");
          if (a == "odd") { t.a = 2; t.b = 1; } else if (a == "even") { t.a = 2; t.b = 0; }
          else { size_t q = a.find('n'); if (q == string::npos) t.b = (int)toInt(a); else { string f = a.substr(0, q); t.a = f.empty() || f == "+" ? 1 : f == "-" ? -1 : (int)toInt(f); t.b = q + 1 < a.size() ? (int)toInt(a.substr(q + 1)) : 0; } }
        }
        else if (n == "not" || n == "is" || n == "where" || n == "matches") { t.kind = n == "not" ? Simple::Not : Simple::Is; t.in = parseSelectors(arg); if (n != "where") out.weight += heaviest(t.in); c.tests.push_back(t); continue; }
        else if (n == "has") {
          t.kind = Simple::Has; string a = trim(arg);
          if (!a.empty() && (a[0] == '>' || a[0] == '+' || a[0] == '~')) { t.link = a[0]; a = trim(string_view(a).substr(1)); }
          t.in = parseSelectors(a); out.weight += heaviest(t.in); c.tests.push_back(t); continue;
        }
        c.tests.push_back(t); out.weight += 1 << 8;
      } else { string_view n = name(); if (n.empty()) return false; c.tag = atom(lower(n)); out.weight += 1; }
    }
    if (i == from) return false;
    out.parts.push_back(std::move(c));
  }
  return !out.parts.empty();
}

vector<Selector> parseSelectors(string_view text) {
  vector<Selector> out;
  for (auto p : pieces(text, ',')) { Selector s; if (parseSelector(p, s)) out.push_back(std::move(s)); }
  return out;
}

static int placeOf(const Node* n) {
  int k = 0;
  for (auto& c : n->parent->kids) { if (c->tag != W_text) k++; if (c.p == n) return k; }
  return 0;
}

static bool matchCompound(Node* n, const Compound& c, bool note);
static bool matchParts(Node* n, const Selector& s, size_t at, bool note) {
  const Compound& c = s.parts[at];
  if (!matchCompound(n, c, note)) return false;
  if (at == 0) return true;
  switch (c.link) {
    case '>': return n->parent && matchParts(n->parent, s, at - 1, note);
    case ' ': for (Node* p = n->parent; p; p = p->parent) if (matchParts(p, s, at - 1, note)) return true; return false;
    case '+': case '~': {
      if (!n->parent) return false;
      if (note) n->parent->placeTested = true;
      Node* before = nullptr; vector<Node*> all;
      for (auto& k : n->parent->kids) { if (k.p == n) break; if (k->tag != W_text) { before = k.p; if (c.link == '~') all.push_back(k.p); } }
      if (c.link == '+') { if (!before) return false; if (note) before->siblingTested = true; return matchParts(before, s, at - 1, note); }
      for (Node* k : all) { if (note) k->siblingTested = true; if (matchParts(k, s, at - 1, note)) return true; }
      return false;
    }
  }
  return false;
}
static bool anyInside(Node* n, const Selector& s, bool deep) {
  for (auto& k : n->kids) { if (k->tag == W_text) continue; if (matchesSelector(k.p, s, true)) return true; if (deep && anyInside(k.p, s, true)) return true; }
  return false;
}

static bool matchCompound(Node* n, const Compound& c, bool note) {
  if (c.tag && c.tag != n->tag) return false;
  if (c.id && c.id != n->id) return false;
  for (Atom k : c.classes) if (!n->hasClass(k)) return false;
  for (auto& a : c.attrs) {
    if (a.name == W_disabled && a.any) { if (!n->disabled) return false; continue; }
    const string* v = n->attrOf(a.name);
    if (!v) { if (a.name == W_type && !a.any && n->tag == W_input && a.value == "text") continue; return false; }
    if (a.any) continue;
    bool ok = a.how == '=' ? *v == a.value : a.how == '^' ? starts(*v, a.value) : a.how == '$' ? ends(*v, a.value) : a.how == '*' ? has(*v, a.value) : has(" " + *v + " ", " " + a.value + " ");
    if (!ok) return false;
  }
  for (auto& t : c.tests) {
    bool ok = false;
    switch (t.kind) {
      case Simple::Hover: case Simple::Active: case Simple::Focus: case Simple::FocusKeys: {
        int bit = t.kind == Simple::Hover ? 1 : t.kind == Simple::Active ? 2 : t.kind == Simple::Focus ? 4 : 8;
        if (note) n->stateTested |= (u8)bit;
        extern int nodeState(const Node*);
        ok = nodeState(n) & bit;
        break;
      }
      case Simple::First: if (note && n->parent) n->parent->placeTested = true; ok = n->parent && placeOf(n) == 1; break;
      case Simple::Last: {
        if (!n->parent) break;
        if (note) n->parent->placeTested = true;
        auto& k = n->parent->kids; size_t i = k.size(); while (i && k[i - 1]->tag == W_text) i--; ok = i && k[i - 1].p == n; break;
      }
      case Simple::Nth: {
        if (!n->parent) break;
        if (note) n->parent->placeTested = true;
        int at = placeOf(n) - t.b; ok = t.a ? at % t.a == 0 && at / t.a >= 0 : at == 0; break;
      }
      case Simple::Empty: if (note) n->placeTested = true; ok = true; for (auto& k : n->kids) if (k->tag != W_text || !k->words.empty()) { ok = false; break; } break;
      case Simple::Root: ok = !n->parent; break;
      case Simple::Not: ok = true; for (auto& s : t.in) if (matchesSelector(n, s, note)) { ok = false; break; } break;
      case Simple::Is: for (auto& s : t.in) if (matchesSelector(n, s, note)) { ok = true; break; } break;
      case Simple::Has: {
        if (note) n->hasTested = true;
        for (auto& s : t.in) {
          if (t.link == '+' || t.link == '~') { N k = n->next(); while (k && !ok) { if (matchesSelector(k.p, s, note)) ok = true; k = t.link == '+' ? N() : k->next(); } }
          else ok = anyInside(n, s, t.link == ' ');
          if (ok) break;
        }
        break;
      }
      case Simple::Never: break;
    }
    if (!ok) return false;
  }
  return true;
}
bool matchesSelector(Node* n, const Selector& s, bool note) { return n->tag != W_text && matchParts(n, s, s.parts.size() - 1, note); }

// --- the sheet ------------------------------------------------------------------------------

#define PROPS(X) X(color) X(font) X(font_family) X(font_size) X(font_weight) X(line_height) X(letter_spacing) X(text_align) X(white_space) X(overflow_wrap) X(word_break) X(text_transform) \
  X(cursor) X(visibility) X(user_select) X(list_style) X(fill) X(stroke) X(stroke_width) X(display) X(position) X(float_) X(overflow) X(overflow_x) X(overflow_y) X(text_overflow) X(text_decoration) \
  X(pointer_events) X(scrollbar_width) X(scrollbar_gutter) X(vertical_align) X(line_clamp) X(margin) X(margin_top) X(margin_right) X(margin_bottom) X(margin_left) X(padding) X(padding_top) X(padding_right) \
  X(padding_bottom) X(padding_left) X(border) X(border_top) X(border_right) X(border_bottom) X(border_left) X(border_color) X(border_top_color) X(border_right_color) X(border_bottom_color) X(border_left_color) \
  X(border_width) X(border_style) X(border_radius) X(border_top_left_radius) X(border_top_right_radius) X(border_bottom_right_radius) X(border_bottom_left_radius) X(width) X(height) X(min_width) X(min_height) X(max_width) X(max_height) \
  X(inset) X(top) X(right) X(bottom) X(left) X(z_index) X(flex) X(flex_basis) X(flex_grow) X(flex_shrink) X(flex_direction) X(flex_wrap) X(align_items) X(align_self) X(align_content) X(justify_content) X(justify_items) X(place_items) \
  X(gap) X(grid_template_columns) X(grid_column) X(grid_row) X(aspect_ratio) X(background) X(background_color) X(background_image) X(background_position) X(background_size) X(background_repeat) X(mask) X(mask_image) \
  X(box_shadow) X(outline) X(outline_offset) X(opacity) X(transform) X(object_fit) X(object_position) X(transition) X(animation) X(animation_delay) X(content) X(filter) X(color_scheme)
enum Prop : u16 { P_custom,
#define X(p) P_##p,
  PROPS(X)
#undef X
};
static u16 propOf(const string& name) {
  static std::unordered_map<string, u16> all = [] {
    std::unordered_map<string, u16> m;
#define X(p) { string n = replaced(#p, "_", "-"); if (n == "float-") n = "float"; m[n] = P_##p; }
    PROPS(X)
#undef X
    for (const char* n : {"user-select", "mask", "mask-image", "line-clamp"}) m[string("-webkit-") + n] = m[n];
    m["word-wrap"] = P_overflow_wrap;
    return m;
  }();
  auto at = all.find(name);
  return at == all.end() ? 0xFFFF : at->second;
}

static void parseDecls(string_view body, Block& out) {
  for (auto d : pieces(body, ';')) {
    size_t c = d.find(':');
    if (c == string_view::npos) continue;
    string name = trim(d.substr(0, c)), value = trim(d.substr(c + 1));
    Decl e{P_custom, false, 0, ""};
    if (starts(name, "--")) e.custom = atom(name);
    else { e.prop = propOf(lower(name)); if (e.prop == 0xFFFF) continue; }
    size_t bang = value.rfind('!');
    if (bang != string::npos && trim(string_view(value).substr(bang + 1)) == "important") { e.important = true; value = trim(string_view(value).substr(0, bang)); }
    e.value = value;
    out.decls.push_back(std::move(e));
  }
}

void Sheet::parse(string_view text) {
  string clean;
  clean.reserve(text.size());
  for (size_t i = 0; i < text.size();) {
    if (text[i] == '/' && i + 1 < text.size() && text[i + 1] == '*') { size_t e = text.find("*/", i + 2); if (e == string_view::npos) break; i = e + 2; clean += ' '; }
    else clean += text[i++];
  }
  string_view s = clean;
  // The bracket that closes the one at `open`.
  auto end = [&](size_t open) { int d = 0; char q = 0; for (size_t i = open; i < s.size(); i++) { char c = s[i]; if (q) { if (c == q) q = 0; continue; } if (c == '"' || c == '\'') q = c; else if (c == '{') d++; else if (c == '}' && --d == 0) return i; } return s.size(); };
  std::function<void(size_t, size_t, int)> read = [&](size_t at, size_t to, int mediaAt) {
    while (at < to) {
      while (at < to && (space(s[at]) || s[at] == ';' || s[at] == '}')) at++;
      size_t open = s.find('{', at);
      if (open == string_view::npos || open >= to) return;
      size_t close = end(open);
      string head = trim(s.substr(at, open - at));
      string_view body = s.substr(open + 1, close - open - 1);
      if (starts(head, "@media")) {
        Media m{Media::Never, 0};
        auto num = [&](const char* k) { size_t p = head.find(k); return p == string::npos ? -1.f : (float)toInt(string_view(head).substr(p + strlen(k))); };
        float v;
        if ((v = num("max-width:")) >= 0) m = {Media::MaxW, v};
        else if ((v = num("min-width:")) >= 0) m = {Media::MinW, v};
        else if ((v = num("max-height:")) >= 0) m = {Media::MaxH, v};
        else if ((v = num("min-height:")) >= 0) m = {Media::MinH, v};
        else if (has(head, "reduced-motion")) m = {Media::Calm, 0};
        media.push_back(m);
        read(open + 1, close, (int)media.size() - 1);
      } else if (starts(head, "@keyframes")) {
        Keyframes k; k.name = atom(trim(string_view(head).substr(10)));
        size_t p = 0;
        while (p < body.size()) {
          size_t o = body.find('{', p); if (o == string_view::npos) break;
          size_t e = body.find('}', o); if (e == string_view::npos) break;
          Block b; parseDecls(body.substr(o + 1, e - o - 1), b);
          for (auto w : pieces(body.substr(p, o - p), ',')) { string t = trim(w); k.keys.push_back({t == "from" ? 0.f : t == "to" ? 1.f : (float)toNumber(t.substr(0, t.size() - 1)) / 100, b}); }
          p = e + 1;
        }
        std::stable_sort(k.keys.begin(), k.keys.end(), [](auto& a, auto& b) { return a.at < b.at; });
        keyframes.push_back(std::move(k));
      } else if (head == "@font-face") {
        FontRule f; bool slanted = false; auto bare = [](string_view v) { string t = trim(v); return t.size() > 1 && (t[0] == '"' || t[0] == '\'') && t.back() == t[0] ? t.substr(1, t.size() - 2) : t; };
        auto weight = [](const string& v) { return v == "normal" ? 400 : v == "bold" ? 700 : std::max(1, std::min(1000, (int)toInt(v))); };
        for (auto d : pieces(body, ';')) {
          size_t colon = d.find(':'); if (colon == string_view::npos) continue; string what = lower(trim(d.substr(0, colon))); string_view v = d.substr(colon + 1);
          if (what == "font-family") f.family = bare(v); else if (what == "font-style") slanted = lower(trim(v)) != "normal";
          else if (what == "font-weight") { string w = lower(trim(v)); size_t gap = w.find(' '); f.lightest = weight(w.substr(0, gap)); f.boldest = gap == string::npos ? f.lightest : std::max(f.lightest, weight(trim(string_view(w).substr(gap)))); }
          else if (what == "src") for (auto one : pieces(v, ',')) { string u = trim(one); if (!starts(lower(u.substr(0, 4)), "url(")) continue; size_t to = u.find(')'); if (u.size() > 5 && (u[4] == '"' || u[4] == '\'')) to = u.find(u[4], 5); if (to != string::npos) f.from.push_back(bare(string_view(u).substr(4, to - 4 + (u[to] == ')' ? 0 : 1)))); }
        }
        if (!f.family.empty() && !f.from.empty() && !slanted) fonts.push_back(std::move(f)); // the launcher shows no slanted letters
      } else if (head.empty() || head[0] == '@') {
      } else {
        auto b = std::make_shared<Block>();
        parseDecls(body, *b);
        if (!b->decls.empty()) for (auto& sel : parseSelectors(head)) rules.push_back({std::move(sel), b, (u32)rules.size(), mediaAt});
      }
      at = close + 1;
    }
  };
  read(0, s.size(), -1);
}

// --- lengths ----------------------------------------------------------------------------------

namespace {
struct Calc {
  string_view s; size_t i = 0; float em, vw, vh; bool window = false, bad = false;
  struct V { float px = 0, pct = 0; bool plain = false; };
  void skip() { while (i < s.size() && space(s[i])) i++; }
  V one() {
    skip();
    if (i >= s.size()) { bad = true; return {}; }
    if (s[i] == '(') { i++; V v = sum(); skip(); if (i < s.size() && s[i] == ')') i++; else bad = true; return v; }
    if (isalpha((u8)s[i])) {
      size_t a = i; while (i < s.size() && (isalnum((u8)s[i]) || s[i] == '-')) i++;
      string_view name = s.substr(a, i - a);
      if (i >= s.size() || s[i] != '(') { bad = true; return {}; }
      i++;
      if (name == "calc") { V v = sum(); skip(); if (i < s.size() && s[i] == ')') i++; else bad = true; return v; }
      if (name == "min" || name == "max" || name == "clamp") {
        vector<V> all;
        for (;;) { all.push_back(sum()); skip(); if (i < s.size() && s[i] == ',') { i++; continue; } if (i < s.size() && s[i] == ')') { i++; break; } bad = true; return {}; }
        if (name == "clamp" && all.size() == 3) { V v = all[1]; if (v.px < all[0].px) v = all[0]; if (v.px > all[2].px) v = all[2]; return v; }
        V v = all[0];
        for (auto& x : all) if (name == "min" ? x.px + x.pct * vw < v.px + v.pct * vw : x.px + x.pct * vw > v.px + v.pct * vw) v = x;
        return v;
      }
      bad = true; return {};
    }
    size_t a = i;
    if (s[i] == '-' || s[i] == '+') i++;
    while (i < s.size() && (isdigit((u8)s[i]) || s[i] == '.')) i++;
    if (a == i) { bad = true; return {}; }
    float n = (float)toNumber(s.substr(a, i - a), NAN);
    if (n != n) { bad = true; return {}; }
    size_t u = i; while (i < s.size() && (isalpha((u8)s[i]) || s[i] == '%')) i++;
    string_view unit = s.substr(u, i - u);
    V v;
    if (unit.empty()) { v.px = n; v.plain = true; }
    else if (unit == "px") v.px = n;
    else if (unit == "%") v.pct = n / 100;
    else if (unit == "em") v.px = n * em;
    else if (unit == "rem") v.px = n * 16;
    else if (unit == "vh") { v.px = n * vh / 100; window = true; }
    else if (unit == "vw") { v.px = n * vw / 100; window = true; }
    else if (unit == "ch") v.px = n * em * .5f;
    else if (unit == "pt") v.px = n * 4 / 3;
    else bad = true;
    return v;
  }
  V product() {
    V v = one();
    for (;;) {
      skip();
      if (bad || i >= s.size() || (s[i] != '*' && s[i] != '/')) return v;
      char op = s[i++]; V w = one();
      if (op == '/') { if (w.px == 0) { bad = true; return v; } v.px /= w.px; v.pct /= w.px; }
      else if (v.plain) { float k = v.px; v = w; v.px *= k; v.pct *= k; }
      else { v.px *= w.px; v.pct *= w.px; }
    }
  }
  V sum() {
    V v = product();
    for (;;) {
      skip();
      if (bad || i >= s.size() || (s[i] != '+' && s[i] != '-')) return v;
      char op = s[i++]; V w = product(); float k = op == '+' ? 1.f : -1.f;
      v.px += k * w.px; v.pct += k * w.pct; v.plain = v.plain && w.plain;
    }
  }
};
}

float readLength(string_view t, float em, float winW, float winH, Len& out) {
  if (t == "auto") { out = Len::autoLen(); return 1; }
  if (t == "none") { out = Len::none(); return 1; }
  if (t == "min-content" || t == "max-content" || t == "fit-content") { out = Len(); out.kind = t[0] == 'f' ? Len::FitContent : t[1] == 'i' ? Len::MinContent : Len::MaxContent; return 1; }
  Calc c{t, 0, em, winW, winH};
  auto v = c.sum(); c.skip();
  if (c.bad || c.i != t.size()) return 0;
  out = Len(); out.px = v.px; out.pct = v.pct;
  return c.window ? 2.f : 1.f;
}

// --- fonts ------------------------------------------------------------------------------------

static vector<std::pair<string, vector<string>>>& families() { static vector<std::pair<string, vector<string>>> f{{"", {"sans-serif"}}}; return f; }
u16 fontFamily(string_view list) {
  string key(list);
  auto& f = families();
  for (size_t i = 0; i < f.size(); i++) if (f[i].first == key) return (u16)i;
  vector<string> names; for (auto p : pieces(list, ',')) names.push_back(unquoted(p));
  f.push_back({key, names});
  return u16(f.size() - 1);
}
const vector<string>& familyNames(u16 n) { return families()[n].second; }

// --- from declarations to a style ----------------------------------------------------------------

bool Rare::operator==(const Rare& o) const {
  auto sameLayer = [](const Layer& a, const Layer& b) {
    if (a.kind != b.kind || a.url != b.url || a.angle != b.angle || a.size != b.size || !(a.w == b.w) || !(a.h == b.h) || !(a.x == b.x) || !(a.y == b.y) || a.repeat != b.repeat || a.stops.size() != b.stops.size()) return false;
    for (size_t i = 0; i < a.stops.size(); i++) if (a.stops[i].color != b.stops[i].color || !(a.stops[i].at == b.stops[i].at)) return false;
    return true;
  };
  if (shadows.size() != o.shadows.size() || layers.size() != o.layers.size() || mask.size() != o.mask.size() || columns.size() != o.columns.size() || fill != o.fill || blur != o.blur || content != o.content || hasContent != o.hasContent || anim.name != o.anim.name) return false;
  for (size_t i = 0; i < shadows.size(); i++) { auto &a = shadows[i], &b = o.shadows[i]; if (a.x != b.x || a.y != b.y || a.blur != b.blur || a.spread != b.spread || a.color != b.color || a.inset != b.inset) return false; }
  for (size_t i = 0; i < layers.size(); i++) if (!sameLayer(layers[i], o.layers[i])) return false;
  for (size_t i = 0; i < mask.size(); i++) if (!sameLayer(mask[i], o.mask[i])) return false;
  for (size_t i = 0; i < columns.size(); i++) { auto &a = columns[i], &b = o.columns[i]; if (a.kind != b.kind || a.px != b.px || a.fr != b.fr || a.pct != b.pct || a.max != b.max) return false; }
  return true;
}

static Rare& rareOf(Style& s) { s.rare = s.rare ? std::make_shared<Rare>(*s.rare) : std::make_shared<Rare>(); return *s.rare; }

static bool seconds(string_view t, float& out) {
  if (ends(t, "ms")) { out = (float)toNumber(t.substr(0, t.size() - 2), NAN) / 1000; return out == out; }
  if (ends(t, "s")) { out = (float)toNumber(t.substr(0, t.size() - 1), NAN); return out == out; }
  return false;
}

static Align alignOf(string_view v) {
  return v == "center" ? Align::Center : v == "flex-start" || v == "start" || v == "left" ? Align::Start : v == "flex-end" || v == "end" || v == "right" ? Align::End : v == "space-between" ? Align::Between : v == "space-around" || v == "space-evenly" ? Align::Around : v == "baseline" ? Align::Baseline : v == "stretch" ? Align::Stretch : v == "auto" ? Align::Auto : Align::Normal;
}

static bool readGradient(string_view v, Layer& l, const std::function<bool(string_view, Len&)>& len, Color current) {
  bool rep = starts(v, "repeating-linear-gradient(");
  if (!rep && !starts(v, "linear-gradient(")) return false;
  l.kind = Layer::Gradient; l.repeating = rep;
  size_t open = v.find('(');
  auto parts = pieces(v.substr(open + 1, v.size() - open - 2), ',');
  size_t i = 0;
  if (!parts.empty() && ends(parts[0], "deg")) { l.angle = (float)toNumber(parts[0].substr(0, parts[0].size() - 3)); i = 1; }
  else if (!parts.empty() && starts(parts[0], "to ")) { bool t = has(parts[0], "top"), b = has(parts[0], "bottom"), le = has(parts[0], "left"), r = has(parts[0], "right"); l.angle = t ? (r ? 45.f : le ? 315.f : 0.f) : b ? (r ? 135.f : le ? 225.f : 180.f) : r ? 90.f : 270.f; i = 1; }
  for (; i < parts.size(); i++) {
    auto w = pieces(parts[i], ' ');
    if (w.empty()) return false;
    Layer::S s{0, false, {}};
    bool cur = false; if (!readColor(w[0], s.color, &cur)) return false; if (cur) s.color = current;
    if (w.size() > 1) s.hasAt = len(w[1], s.at);
    l.stops.push_back(s);
    if (w.size() > 2) { s.hasAt = len(w[2], s.at); l.stops.push_back(s); }
  }
  return !l.stops.empty();
}

// Every word the styles may use in `value`, var() already filled in.
// pass 0: what em and currentColor depend on; pass 1: the rest.
void Styler::apply(Style& s, const Style* up, const Decl& d, int pass, string_view v) {
  bool first = d.prop <= P_line_height;
  if (first != (pass == 0)) return;
  auto len = [&](string_view t, Len& out) { float r = readLength(t, s.size, winW, winH, out); if (r == 2) s.usesWindow = true; return r != 0; };
  auto px = [&](string_view t, float& out) { Len l; if (!len(t, l) || !l.set()) return false; out = l.px; return true; };
  auto color = [&](string_view t, Color& out) { bool cur = false; Color c; if (!readColor(t, c, &cur)) return false; out = cur ? s.color : c; return true; };
  auto four = [&](auto each) { auto p = pieces(v, ' '); if (p.empty() || p.size() > 4) return; static const int AT[5][4] = {{}, {0, 0, 0, 0}, {0, 1, 0, 1}, {0, 1, 2, 1}, {0, 1, 2, 3}}; for (int i = 0; i < 4; i++) each(i, p[AT[p.size()][i]]); };
  auto side = [&](int from, int to) {
    float w = 0; Color c = s.color; bool any = false, current = true;
    for (auto p : pieces(v, ' ')) { float n; Color k; if (p == "none" || p == "hidden") { w = 0; any = true; } else if (p == "solid" || p == "dashed" || p == "dotted") { if (!any) w = 3; any = true; } else if (px(p, n)) { w = n; any = true; } else if (color(p, k)) { c = k; current = p == "currentColor" || p == "currentcolor"; } }
    for (int i = from; i < to; i++) { s.border[i] = w; s.borderColor[i] = c; s.borderCurrent = u8(current ? s.borderCurrent | 1 << i : s.borderCurrent & ~(1 << i)); }
  };
  auto weight = [&](string_view t) { if (t == "bold") s.weight = 700; else if (t == "normal") s.weight = 400; else { long long n = toInt(t, 0); if (n >= 100 && n <= 1000) s.weight = (u16)n; } };
  auto lineHeight = [&](string_view t) { if (t == "normal") { s.lineHeight = -1; s.lineFactor = false; return; } Calc c{t, 0, s.size, winW, winH}; auto r = c.sum(); if (c.bad) return; if (r.plain) { s.lineHeight = r.px; s.lineFactor = true; } else { s.lineHeight = r.px + r.pct * s.size; s.lineFactor = false; } };
  auto layers = [&](vector<Layer>& out, bool mask) {
    out.clear();
    for (auto one : pieces(v, ',')) {
      Layer l; int spot = 0; bool sizing = false; int sizes = 0;
      vector<string_view> words;
      for (auto p : pieces(one, ' ')) { size_t cut = p.find('/'); if (has(p, "(") || cut == string_view::npos || p.size() == 1) { words.push_back(p); continue; } if (cut) words.push_back(p.substr(0, cut)); words.push_back("/"); if (cut + 1 < p.size()) words.push_back(p.substr(cut + 1)); }
      for (auto p : words) {
        if (p == "/") { sizing = true; continue; }
        if (starts(p, "url(")) { l.kind = Layer::Url; l.url = urlIn(p); continue; }
        if (readGradient(p, l, len, s.color)) continue;
        if (p == "none") continue;
        if (p == "no-repeat") { l.repeat = false; continue; }
        if (p == "repeat" || p == "scroll" || p == "local") continue;
        if (p == "fixed") { l.fixed = true; continue; }
        if (p == "cover") { l.size = Layer::Cover; continue; }
        if (p == "contain") { l.size = Layer::Contain; continue; }
        Len n;
        if (p == "center") { n.pct = .5f; if (spot == 0) { l.x = l.y = n; } else l.y = n; spot++; continue; }
        if (p == "left" || p == "top" || p == "right" || p == "bottom") {
          n.pct = p == "right" || p == "bottom" ? 1.f : 0.f;
          if (p == "left" || p == "right") { l.x = n; if (!spot) l.y.pct = .5f; } else { l.y = n; if (!spot) l.x.pct = .5f; }
          spot++; continue;
        }
        Color c;
        if (!mask && color(p, c)) { s.background = c; s.backgroundCurrent = p == "currentColor"; continue; }
        if (len(p, n)) {
          if (sizing) { l.size = Layer::Given; if (sizes++ == 0) { l.w = n; l.h = Len::autoLen(); } else l.h = n; }
          else if (spot++ == 0) l.x = n; else l.y = n;
        }
      }
      if (l.kind != Layer::NoneL) out.push_back(l);
    }
  };
  auto position = [&](Layer& l, string_view t) {
    // "center", "right 7px center"
    auto p = pieces(t, ' '); int spot = 0;
    for (size_t i = 0; i < p.size(); i++) {
      Len n;
      if (p[i] == "center") { n.pct = .5f; if (spot++ == 0) l.x = l.y = n; else l.y = n; continue; }
      bool side2 = p[i] == "right" || p[i] == "bottom";
      if (side2 || p[i] == "left" || p[i] == "top") { bool across = p[i] == "right" || p[i] == "left"; n.pct = side2 ? 1.f : 0.f; Len off; if (i + 1 < p.size() && p[i + 1] != "center" && len(p[i + 1], off)) { n.px = side2 ? -off.px : off.px; i++; } if (across) l.x = n; else l.y = n; spot++; continue; }
      if (len(p[i], n)) { if (spot++ == 0) l.x = n; else l.y = n; }
    }
  };
  bool inherit = v == "inherit";

  switch (d.prop) {
    case P_color: if (inherit) s.color = up ? up->color : s.color; else color(v, s.color); break;
    case P_font: {
      if (inherit) { if (up) { s.family = up->family; s.size = up->size; s.weight = up->weight; s.lineHeight = up->lineHeight; s.lineFactor = up->lineFactor; } break; }
      auto p = pieces(v, ' '); size_t i = 0; s.weight = 400;
      for (; i < p.size(); i++) { if (isdigit((u8)p[i][0]) && (has(p[i], "px") || has(p[i], "em"))) break; weight(p[i]); }
      if (i >= p.size()) break;
      size_t slash = p[i].find('/'); float em = up ? up->size : 16; Len l;
      if (readLength(p[i].substr(0, slash), em, winW, winH, l)) s.size = l.px + l.pct * em;
      if (slash != string_view::npos) lineHeight(p[i].substr(slash + 1)); else { s.lineHeight = -1; s.lineFactor = false; }
      if (i + 1 < p.size()) s.family = fontFamily(v.substr(p[i + 1].data() - v.data()));
      break;
    }
    case P_font_family: if (inherit) { if (up) s.family = up->family; } else s.family = fontFamily(v); break;
    case P_font_size: { Len l; float em = up ? up->size : 16; if (inherit) s.size = em; else { float r = readLength(v, em, winW, winH, l); if (r) { s.size = l.px + l.pct * em; if (r == 2) s.usesWindow = true; } } break; }
    case P_font_weight: if (inherit) { if (up) s.weight = up->weight; } else weight(v); break;
    case P_line_height: if (inherit) { if (up) { s.lineHeight = up->lineHeight; s.lineFactor = up->lineFactor; } } else lineHeight(v); break;

    case P_letter_spacing: if (v == "normal") s.spacing = 0; else px(v, s.spacing); break;
    case P_text_align: s.align = v == "center" ? TextAlign::Center : v == "right" || v == "end" ? TextAlign::End : TextAlign::Start; break;
    case P_white_space: s.white = v == "nowrap" ? White::Nowrap : v == "pre" ? White::Pre : v == "pre-wrap" || v == "pre-line" ? White::PreWrap : White::Normal; break;
    case P_overflow_wrap: s.anywhere = v == "anywhere" || v == "break-word"; break;
    case P_word_break: if (v == "break-word" || v == "break-all") s.anywhere = true; break;
    case P_text_transform: s.upper = v == "uppercase"; break;
    case P_cursor: s.cursor = v == "pointer" ? Cursor::Pointer : v == "text" ? Cursor::Text : v == "grab" ? Cursor::Grab : v == "grabbing" ? Cursor::Grabbing : v == "default" ? Cursor::Default : Cursor::Auto; break;
    case P_visibility: s.hidden = v == "hidden"; break;
    case P_user_select: s.selectable = v != "none"; s.selectAll = v == "all"; break;
    case P_list_style: s.disc = has(v, "disc"); break;
    case P_fill: { s.svgFillCurrent = v == "currentColor"; if (v == "none") s.svgFill = 0; else color(v, s.svgFill); break; }
    case P_stroke: { s.svgStrokeCurrent = v == "currentColor"; if (v == "none") s.svgStroke = 0; else color(v, s.svgStroke); break; }
    case P_stroke_width: px(v, s.svgWidth); break;
    case P_display:
      s.display = v == "none" ? Display::None : v == "block" || v == "-webkit-box" || v == "list-item" || v == "flow-root" ? Display::Block : v == "flex" ? Display::Flex : v == "inline-flex" ? Display::InlineFlex : v == "grid" ? Display::Grid : v == "inline-grid" ? Display::InlineGrid : v == "inline-block" ? Display::InlineBlock : Display::Inline; break;
    case P_position: s.position = v == "relative" ? Position::Relative : v == "absolute" ? Position::Absolute : v == "fixed" ? Position::Fixed : v == "sticky" ? Position::Sticky : Position::Static; break;
    case P_float_: s.floatRight = v == "right"; break;
    case P_overflow: case P_overflow_x: case P_overflow_y: {
      auto one = [](string_view t) { return t == "hidden" || t == "clip" ? Overflow::Hidden : t == "auto" || t == "scroll" ? Overflow::Auto : Overflow::Visible; };
      auto p = pieces(v, ' '); if (p.empty()) break;
      if (d.prop != P_overflow_y) s.ox = one(p[0]);
      if (d.prop != P_overflow_x) s.oy = one(p.back());
      if (s.ox != Overflow::Visible && s.oy == Overflow::Visible) s.oy = d.prop == P_overflow_x ? Overflow::Hidden : s.oy;
      if (s.oy != Overflow::Visible && s.ox == Overflow::Visible) s.ox = d.prop == P_overflow_y ? Overflow::Hidden : s.ox;
      break;
    }
    case P_text_overflow: s.ellipsis = v == "ellipsis"; break;
    case P_text_decoration: s.underline = has(v, "underline"); break;
    case P_pointer_events: s.noPointer = v == "none"; break;
    case P_scrollbar_width: s.noScrollbar = v == "none"; break;
    case P_scrollbar_gutter: s.stableGutter = has(v, "stable"); break;
    case P_vertical_align: s.middle = v == "middle"; break;
    case P_line_clamp: s.clamp = (u8)toInt(v, 0); break;
    case P_margin: four([&](int i, string_view t) { len(t, s.margin[i]); }); break;
    case P_margin_top: case P_margin_right: case P_margin_bottom: case P_margin_left: len(v, s.margin[d.prop - P_margin_top]); break;
    case P_padding: four([&](int i, string_view t) { len(t, s.padding[i]); }); break;
    case P_padding_top: case P_padding_right: case P_padding_bottom: case P_padding_left: len(v, s.padding[d.prop - P_padding_top]); break;
    case P_border: side(0, 4); break;
    case P_border_top: case P_border_right: case P_border_bottom: case P_border_left: side(d.prop - P_border_top, d.prop - P_border_top + 1); break;
    case P_border_color: four([&](int i, string_view t) { if (color(t, s.borderColor[i])) s.borderCurrent &= ~(1 << i); }); break;
    case P_border_top_color: case P_border_right_color: case P_border_bottom_color: case P_border_left_color: { int i = d.prop - P_border_top_color; if (color(v, s.borderColor[i])) s.borderCurrent &= ~(1 << i); break; }
    case P_border_width: four([&](int i, string_view t) { px(t, s.border[i]); }); break;
    case P_border_style: if (v == "none") for (float& b : s.border) b = 0; break;
    case P_border_radius: four([&](int i, string_view t) { len(t, s.radius[i]); }); break; // tl tr br bl, the same order
    case P_border_top_left_radius: len(v, s.radius[0]); break;
    case P_border_top_right_radius: len(v, s.radius[1]); break;
    case P_border_bottom_right_radius: len(v, s.radius[2]); break;
    case P_border_bottom_left_radius: len(v, s.radius[3]); break;
    case P_width: len(v, s.w); break;
    case P_height: len(v, s.h); break;
    case P_min_width: len(v, s.minW); break;
    case P_min_height: len(v, s.minH); break;
    case P_max_width: len(v, s.maxW); break;
    case P_max_height: len(v, s.maxH); break;
    case P_inset: four([&](int i, string_view t) { len(t, s.inset[i]); }); break;
    case P_top: case P_right: case P_bottom: case P_left: len(v, s.inset[d.prop - P_top]); break;
    case P_z_index: s.zAuto = v == "auto"; s.z = (int)toInt(v, 0); break;
    case P_flex: {
      auto p = pieces(v, ' ');
      if (v == "none") { s.grow = s.shrink = 0; s.basis = Len::autoLen(); break; }
      if (v == "auto") { s.grow = s.shrink = 1; s.basis = Len::autoLen(); break; }
      s.grow = (float)toNumber(p[0], 1); s.shrink = 1; s.basis = Len();
      if (p.size() == 2) { if (toNumber(p[1], -1) >= 0 && p[1] != "0") s.shrink = (float)toNumber(p[1]); else if (!len(p[1], s.basis)) s.basis = Len::autoLen(); }
      if (p.size() == 3) { s.shrink = (float)toNumber(p[1], 1); len(p[2], s.basis); }
      break;
    }
    case P_flex_basis: len(v, s.basis); break;
    case P_flex_grow: s.grow = (float)toNumber(v, 0); break;
    case P_flex_shrink: s.shrink = (float)toNumber(v, 1); break;
    case P_flex_direction: s.column = v == "column"; break;
    case P_flex_wrap: s.wrap = v == "wrap"; break;
    case P_align_items: s.items = alignOf(v); break;
    case P_align_self: s.self = alignOf(v); break;
    case P_align_content: s.content = alignOf(v); break;
    case P_justify_content: s.justify = alignOf(v); break;
    case P_justify_items: s.justifyItems = alignOf(v); break;
    case P_place_items: { auto p = pieces(v, ' '); s.items = alignOf(p[0]); s.justifyItems = alignOf(p.back()); break; }
    case P_gap: { auto p = pieces(v, ' '); if (p.empty()) break; px(p[0], s.rowGap); px(p.back(), s.colGap); break; }
    case P_grid_template_columns: {
      Rare& r = rareOf(s); r.columns.clear(); r.fill = 0;
      std::function<void(string_view)> tracks = [&](string_view t) {
        for (auto p : pieces(t, ' ')) {
          Track k;
          if (starts(p, "repeat(")) {
            auto a = pieces(p.substr(7, p.size() - 8), ','); if (a.size() < 2) continue;
            string_view inside = p.substr(a[1].data() - p.data(), p.size() - 1 - (a[1].data() - p.data()));
            size_t before = r.columns.size(); int n = (int)toInt(a[0], 0);
            tracks(inside);
            if (n > 0) { vector<Track> one(r.columns.begin() + before, r.columns.end()); for (int i = 1; i < n && i < 100; i++) r.columns.insert(r.columns.end(), one.begin(), one.end()); }
            else r.fill = int(r.columns.size() - before);
            continue;
          }
          if (starts(p, "minmax(")) {
            auto a = pieces(p.substr(7, p.size() - 8), ','); if (a.size() != 2) continue;
            k.kind = Track::MinMax; px(a[0], k.px); if (a[0] == "0") k.px = 0;
            if (ends(a[1], "fr")) k.fr = (float)toNumber(a[1].substr(0, a[1].size() - 2), 1); else px(a[1], k.max);
          }
          else if (ends(p, "fr")) { k.kind = Track::Fr; k.fr = (float)toNumber(p.substr(0, p.size() - 2), 1); }
          else if (p == "auto") k.kind = Track::AutoT;
          else { Len l; if (!len(p, l)) continue; k.kind = Track::Px; k.px = l.px; k.pct = l.pct; }
          r.columns.push_back(k);
        }
      };
      if (v != "none") tracks(v);
      break;
    }
    case P_grid_column: case P_grid_row: {
      size_t slash = v.find('/'); string a = trim(v.substr(0, slash)), b = slash == string_view::npos ? "" : trim(v.substr(slash + 1));
      int from = starts(a, "span") ? 0 : (int)toInt(a, 0), span = starts(a, "span") ? (int)toInt(string_view(a).substr(4), 1) : 1, end = 0;
      if (starts(b, "span")) span = (int)toInt(string_view(b).substr(4), 1); else if (!b.empty()) end = (int)toInt(b, 0);
      if (end > from && from > 0) { span = end - from; end = 0; }
      if (d.prop == P_grid_column) { s.colStart = from; s.colSpan = span; s.colEnd = end; } else { s.rowStart = from; s.rowSpan = span; }
      break;
    }
    case P_aspect_ratio: { auto p = pieces(v, '/'); if (v == "auto") { s.aspect = 0; break; } float a = (float)toNumber(p[0], 0), b = p.size() > 1 ? (float)toNumber(p[1], 1) : 1; s.aspect = b > 0 ? a / b : 0; break; }
    case P_background: s.background = 0; s.backgroundCurrent = false; { bool any = has(v, "url(") || has(v, "gradient("); if (any || (s.rare && !s.rare->layers.empty())) layers(rareOf(s).layers, false); else { vector<Layer> none; layers(none, false); } } break;
    case P_background_color: color(v, s.background); s.backgroundCurrent = v == "currentColor"; break;
    case P_background_image: { Rare& r = rareOf(s); auto before = r.layers.empty() ? Layer() : r.layers[0]; vector<Layer> got; Color keep = s.background; layers(got, true); s.background = keep; for (auto& l : got) { l.size = before.size; l.w = before.w; l.h = before.h; l.x = before.x; l.y = before.y; l.repeat = before.repeat; } r.layers = got; break; }
    case P_background_position: { Rare& r = rareOf(s); if (r.layers.empty()) r.layers.resize(1); for (auto& l : r.layers) position(l, v); break; }
    case P_background_size: { Rare& r = rareOf(s); if (r.layers.empty()) r.layers.resize(1); for (auto& l : r.layers) { if (v == "cover") l.size = Layer::Cover; else if (v == "contain") l.size = Layer::Contain; else { auto p = pieces(v, ' '); if (!p.empty() && len(p[0], l.w)) { l.size = Layer::Given; l.h = Len::autoLen(); if (p.size() > 1) len(p[1], l.h); } } } break; }
    case P_background_repeat: { Rare& r = rareOf(s); if (r.layers.empty()) r.layers.resize(1); for (auto& l : r.layers) l.repeat = v != "no-repeat"; break; }
    case P_mask: layers(rareOf(s).mask, true); break;
    case P_mask_image: { Rare& r = rareOf(s); auto old = r.mask; layers(r.mask, true); for (auto& l : r.mask) if (!old.empty()) { l.size = old[0].size; l.x = old[0].x; l.y = old[0].y; l.repeat = old[0].repeat; } break; }
    case P_box_shadow: {
      if (v == "none" && (!s.rare || s.rare->shadows.empty())) break;
      Rare& r = rareOf(s); r.shadows.clear();
      if (v == "none") break;
      for (auto one : pieces(v, ',')) {
        Shadow q{0, 0, 0, 0, s.color, false, false}; int n = 0; bool ok = true;
        for (auto p : pieces(one, ' ')) { float f; Color c; if (p == "inset") q.inset = true; else if (px(p, f)) { (n == 0 ? q.x : n == 1 ? q.y : n == 2 ? q.blur : q.spread) = f; n++; } else if (color(p, c)) q.color = c; else ok = false; }
        if (ok && n >= 2 && alphaOf(q.color)) r.shadows.push_back(q);
      }
      break;
    }
    case P_outline: { if (v == "none" || v == "0") { s.outline = 0; break; } s.outlineColor = s.color; for (auto p : pieces(v, ' ')) { float f; Color c; if (px(p, f)) s.outline = f; else if (color(p, c)) s.outlineColor = c; } break; }
    case P_outline_offset: px(v, s.outlineOffset); break;
    case P_opacity: s.opacity = std::min(1.f, std::max(0.f, (float)toNumber(v, 1))); break;
    case P_transform: {
      s.moveX = s.moveY = s.moveXp = s.moveYp = 0; s.scaleY = 1; s.half = false;
      for (auto p : pieces(v, ' ')) {
        size_t o = p.find('('); if (o == string_view::npos) continue;
        string_view n = p.substr(0, o), a = p.substr(o + 1, p.size() - o - 2); Len l;
        if (n == "translateX" && len(a, l)) { s.moveX = l.px; s.moveXp = l.pct; }
        else if (n == "translateY" && len(a, l)) { s.moveY = l.px; s.moveYp = l.pct; }
        else if (n == "translate") { auto q = pieces(a, ','); if (!q.empty() && len(q[0], l)) { s.moveX = l.px; s.moveXp = l.pct; } if (q.size() > 1 && len(q[1], l)) { s.moveY = l.px; s.moveYp = l.pct; } }
        else if (n == "scaleY" || n == "scale") s.scaleY = (float)toNumber(a, 1);
        else if (n == "rotate") s.half = a == "180deg";
      }
      break;
    }
    case P_object_fit: s.fit = v == "cover" ? Fit::Cover : v == "contain" ? Fit::Contain : Fit::Fill; break;
    case P_object_position: s.fitTop = v == "top"; break;
    case P_transition: {
      Rare& r = rareOf(s); r.transitions.clear();
      for (auto one : pieces(v, ',')) { Transition t{0, 0, 0}; int n = 0; for (auto p : pieces(one, ' ')) { float f; if (seconds(p, f)) (n++ ? t.delay : t.seconds) = f; else if (!t.what) t.what = atom(p); } if (t.what) r.transitions.push_back(t); }
      break;
    }
    case P_animation: { Rare& r = rareOf(s); r.anim = Anim(); int n = 0; for (auto p : pieces(v, ' ')) { float f; if (seconds(p, f)) (n++ ? r.anim.delay : r.anim.seconds) = f; else if (p == "alternate") r.anim.alternate = true; else if (p != "infinite" && p != "linear" && !starts(p, "ease") && p != "none" && !starts(p, "cubic")) r.anim.name = atom(p); } break; }
    case P_animation_delay: { float f; if (seconds(v, f)) rareOf(s).anim.delay = f; break; }
    case P_content: { Rare& r = rareOf(s); r.hasContent = v != "none" && v != "normal"; r.content = unquoted(v); break; }
    case P_filter: { Rare& r = rareOf(s); r.blur = 0; r.brightness = 1; for (auto p : pieces(v, ' ')) { if (starts(p, "blur(")) px(p.substr(5, p.size() - 6), r.blur); else if (starts(p, "brightness(")) r.brightness = (float)toNumber(p.substr(11, p.size() - 12), 1); } break; }
    case P_color_scheme: s.dark = has(v, "dark"); break;
  }
}

static void tagDefaults(Style& s, Atom tag) {
  switch (tag) {
    case W_html: case W_body: case W_div: case W_p: case W_form: case W_h1: case W_h2: case W_h3: case W_h4: case W_ul: case W_ol: case W_li: case W_dl: case W_dt: case W_dd: case W_section: case W_main: case W_nav: case W_header: case W_aside: case W_figure: case W_pre: case W_details: case W_summary: case W_article: case W_footer: case W_fieldset: case W_figcaption: case W_blockquote: s.display = Display::Block; break;
    case W_button: s.display = Display::InlineBlock; s.align = TextAlign::Center; s.cursor = Cursor::Default; s.spacing = 0; s.upper = false; for (int i = 0; i < 4; i++) { s.padding[i].px = i & 1 ? 6.f : 1.f; s.border[i] = 2; } break;
    case W_input: case W_textarea: case W_select: case W_progress: case W_canvas: s.display = Display::InlineBlock; s.align = TextAlign::Start; s.spacing = 0; s.cursor = tag == W_input || tag == W_textarea ? Cursor::Text : Cursor::Default; if (tag == W_textarea) s.white = White::PreWrap; break;
    case W_b: case W_strong: s.weight = 700; break;
    case W_option: s.display = Display::None; break;
    default: break;
  }
  if (tag == W_h1 || tag == W_h2 || tag == W_h3 || tag == W_h4) s.weight = 700;
  if (tag == W_code || tag == W_pre) { s.family = fontFamily("Consolas, \"Courier New\", monospace"); s.size = 13; }
}

static u64 mixKey(u64 h, u64 v) { h ^= v + 0x9E3779B97F4A7C15ull + (h << 6) + (h >> 2); return h; }

void keepStyle(Style*& slot, Style* s) { if (s) s->refs++; if (slot && --slot->refs == 0) delete slot; slot = s; }

bool Styler::mediaOn(const Sheet& s, int at) const {
  if (at < 0) return true;
  const Media& m = s.media[at];
  switch (m.kind) { case Media::MaxW: return winW <= m.n; case Media::MinW: return winW >= m.n; case Media::MaxH: return winH <= m.n; case Media::MinH: return winH >= m.n; case Media::Calm: return calm; default: return false; }
}

void Styler::setSheets(vector<std::shared_ptr<Sheet>> sheets) {
  sheets_ = std::move(sheets);
  byClass_.clear(); byTag_.clear(); byId_.clear(); others_.clear();
  for (auto& sh : sheets_) for (auto& r : sh->rules) {
    const Compound& c = r.sel.parts.back();
    Entry e{&r, sh.get()};
    if (c.id) byId_[c.id].push_back(e); else if (!c.classes.empty()) byClass_[c.classes.back()].push_back(e); else if (c.tag) byTag_[c.tag].push_back(e); else others_.push_back(e);
  }
  forget();
}
void Styler::forget() { for (auto& k : kept_) { Style* s = k.second.style; keepStyle(s, nullptr); Style* u = k.second.up; keepStyle(u, nullptr); } kept_.clear(); }

bool Styler::windowChanged(float w, float h) {
  vector<bool> before;
  for (auto& s : sheets_) for (size_t i = 0; i < s->media.size(); i++) before.push_back(mediaOn(*s, (int)i));
  winW = w; winH = h;
  size_t k = 0; bool other = false;
  for (auto& s : sheets_) for (size_t i = 0; i < s->media.size(); i++) if (mediaOn(*s, (int)i) != before[k++]) other = true;
  return other;
}
const Keyframes* Styler::keyframes(Atom name) const { const Keyframes* f = nullptr; for (auto& s : sheets_) for (auto& k : s->keyframes) if (k.name == name) f = &k; return f; }

static string filled(string_view v, const VarScope* scope, int depth = 0) {
  string out;
  size_t at = 0;
  for (;;) {
    size_t p = v.find("var(", at);
    if (p == string_view::npos || depth > 12) { out += v.substr(at); return out; }
    out += v.substr(at, p - at);
    size_t e = closing(v, p + 3);
    if (e == string_view::npos) return out;
    string_view in = v.substr(p + 4, e - p - 4);
    size_t comma = in.find(',');
    const string* got = scope ? scope->find(atom(trim(in.substr(0, comma)))) : nullptr;
    if (got) out += filled(*got, scope, depth + 1); else if (comma != string_view::npos) out += filled(in.substr(comma + 1), scope, depth + 1);
    at = e + 1;
  }
}
string Styler::var(Style* s, string_view name) { const string* v = s && s->scope ? s->scope->find(atom(name)) : nullptr; return v ? filled(*v, s->scope.get()) : string(); }

Style* Styler::of(Node* n, Style* up, Atom pseudo) {
  struct Hit { const Rule* r; u32 sheet; };
  vector<Hit> hits;
  auto look = [&](const vector<Entry>& list) {
    for (auto& e : list) {
      if (e.rule->sel.pseudo != pseudo || !mediaOn(*e.sheet, e.rule->media)) continue;
      if (!matchParts(n, e.rule->sel, e.rule->sel.parts.size() - 1, true)) continue;
      u32 at = 0; while (sheets_[at].get() != e.sheet) at++;
      hits.push_back({e.rule, at});
    }
  };
  if (n->id) { auto f = byId_.find(n->id); if (f != byId_.end()) look(f->second); }
  for (Atom c : n->classes) { auto f = byClass_.find(c); if (f != byClass_.end()) look(f->second); }
  { auto f = byTag_.find(n->tag); if (f != byTag_.end()) look(f->second); }
  look(others_);
  if (pseudo) { bool content = false; for (auto& h : hits) for (auto& d : h.r->block->decls) if (d.prop == P_content) content = true; if (!content) return nullptr; }
  std::sort(hits.begin(), hits.end(), [](const Hit& a, const Hit& b) { return a.r->sel.weight != b.r->sel.weight ? a.r->sel.weight < b.r->sel.weight : a.sheet != b.sheet ? a.sheet < b.sheet : a.r->order < b.r->order; });

  Atom tag = pseudo ? W_pseudo : n->tag;
  u64 key = mixKey((u64)(size_t)up, tag);
  for (auto& h : hits) key = mixKey(key, (u64)(size_t)h.r->block.get());
  const string& own = pseudo ? *table().all[0] : n->inlineStyle;
  for (char c : own) key = mixKey(key, (u8)c);
  auto range = kept_.equal_range(key);
  for (auto i = range.first; i != range.second; ++i) {
    Kept& k = i->second;
    if (k.up != up || k.tag != tag || k.own != own || k.blocks.size() != hits.size()) continue;
    bool same = true;
    for (size_t j = 0; j < hits.size() && same; j++) same = k.blocks[j] == hits[j].r->block.get();
    if (same) { k.style->refs++; return k.style; }
  }

  auto* s = new Style();
  if (up) {
    s->color = up->color; s->family = up->family; s->weight = up->weight; s->size = up->size; s->lineHeight = up->lineHeight; s->lineFactor = up->lineFactor; s->spacing = up->spacing;
    s->align = up->align; s->white = up->white; s->anywhere = up->anywhere; s->upper = up->upper; s->hidden = up->hidden; s->selectable = up->selectable; s->disc = up->disc; s->cursor = up->cursor;
    s->svgFill = up->svgFill; s->svgStroke = up->svgStroke; s->svgFillCurrent = up->svgFillCurrent; s->svgStrokeCurrent = up->svgStrokeCurrent; s->svgWidth = up->svgWidth; s->scope = up->scope; s->dark = up->dark;
  } else s->selectable = true;
  s->borderCurrent = 15;
  tagDefaults(*s, tag);

  Block mine;
  if (!own.empty()) parseDecls(own, mine);
  vector<const Decl*> plain, strong;
  for (auto& h : hits) for (auto& d : h.r->block->decls) (d.important ? strong : plain).push_back(&d);
  for (auto& d : mine.decls) (d.important ? strong : plain).push_back(&d);
  plain.insert(plain.end(), strong.begin(), strong.end());
  std::shared_ptr<VarScope> scope;
  for (auto* d : plain) if (d->prop == P_custom) { if (!scope) { scope = std::make_shared<VarScope>(); scope->up = s->scope; } scope->vars.insert(scope->vars.begin(), {d->custom, d->value}); }
  if (scope) s->scope = scope;
  vector<string> values(plain.size());
  for (size_t i = 0; i < plain.size(); i++) if (plain[i]->prop != P_custom && plain[i]->value.find("var(") != string::npos) values[i] = trim(filled(plain[i]->value, s->scope.get()));
  for (int pass = 0; pass < 2; pass++) for (size_t i = 0; i < plain.size(); i++) if (plain[i]->prop != P_custom) { string_view v = values[i].empty() ? string_view(plain[i]->value) : string_view(values[i]); if (!v.empty()) apply(*s, up, *plain[i], pass, v); }
  for (int i = 0; i < 4; i++) if (s->borderCurrent >> i & 1) s->borderColor[i] = s->color;
  if (s->backgroundCurrent) s->background = s->color;
  if (s->outOfFlow() || s->floatRight || (up && (up->isFlex() || up->isGrid()))) { // they are boxes of their own
    if (s->display == Display::Inline || s->display == Display::InlineBlock) s->display = Display::Block;
    else if (s->display == Display::InlineFlex) s->display = Display::Flex;
    else if (s->display == Display::InlineGrid) s->display = Display::Grid;
  }
  Kept k{key, s, up, {}, own, tag};
  for (auto& h : hits) k.blocks.push_back(h.r->block.get());
  s->refs = 2; // one for the caller, one kept here
  if (up) up->refs++;
  kept_.emplace(key, std::move(k));
  return s;
}
