// Where everything goes: blocks, lines of text, flexible rows and grids, by the
// website's rules. Sizes are in pixels without the display's scale.
// Every node remembers what its layout was made for; only what changed, and
// what holds it, is worked out again.
#include "ui/doc.h"
#include "ui/text.h"

extern float stickyPush(const Node* n);

namespace {
using Ask = Node::Ask;
Document* doc;

bool isSpace(const Node* n) { for (char c : n->words) if (c != ' ' && c != '\n' && c != '\t' && c != '\r') return false; return true; }
bool gone(const Node* n) { return n->tag != W_text && (!n->style || n->style->display == Display::None); }
const Style& styleOf(const Node* n) { return n->style ? *n->style : *n->parent->style; }
bool isReplaced(const Node* n) { return n->tag == W_img || n->tag == W_svg || n->tag == W_input || n->tag == W_textarea || n->tag == W_select || n->tag == W_canvas || n->tag == W_progress; }
// A piece of a line that is laid out by itself.
bool isBoxInLine(const Node* n) { return isReplaced(n) || n->decorated || n->style->display != Display::Inline; }
bool inlineLevel(const Node* n) { return n->tag == W_text || (n->style->isInline() && !n->style->outOfFlow() && !n->style->floatRight); }
bool decoration(const Node* n) {
  const Style& s = *n->style;
  if (s.display != Display::Inline || n->tag == W_br) return false;
  for (int i = 0; i < 4; i++) if (s.border[i] > 0 || s.padding[i].px > 0 || (i & 1 && s.margin[i].set() && s.margin[i].px != 0)) return true;
  return alphaOf(s.background) || (s.rare && !s.rare->layers.empty());
}

struct Inner { float w; float h; }; // the contents' room; h < 0: as high as they are
float extra(const Node* n, bool across) { const Style& s = *n->style; return across ? n->pad[1] + n->pad[3] + s.border[1] + s.border[3] : n->pad[0] + n->pad[2] + s.border[0] + s.border[2]; }
void edges(Node* n, float cw) {
  const Style& s = *n->style;
  for (int i = 0; i < 4; i++) { n->pad[i] = std::max(0.f, s.padding[i].of(std::max(0.f, cw))); n->mar[i] = s.margin[i].set() ? s.margin[i].of(std::max(0.f, cw)) : 0; }
}

// --- how wide the contents are by themselves ---------------------------------------------

struct Wide { float least = 0, most = 0; };
Wide wideOf(Node* n);

struct InlineWide {
  Wide out; float line = 0, word = 0; bool space = true;
  void endWord() { out.least = std::max(out.least, word); word = 0; }
  void endLine() { endWord(); out.most = std::max(out.most, line); line = 0; space = true; }
  void add(Node* n) {
    if (n->tag == W_text) {
      const Style& s = styleOf(n); bool keep = s.white == White::Pre || s.white == White::PreWrap;
      if (n->shapedFor != &s || n->shapedAfterSpace != space) { n->glyphs.clear(); bool sp = space; text::shape(s, n->words, keep, sp, n->glyphs); n->shapedFor = &s; n->shapedAfterSpace = space; n->endsWithSpace = sp; }
      bool noWrap = s.white == White::Nowrap || s.white == White::Pre;
      for (auto& g : n->glyphs) {
        if (g.kind == 2) { endLine(); continue; }
        line += g.adv;
        if (g.kind == 1 && !noWrap) { endWord(); continue; }
        word += g.adv;
        if ((g.kind == 4 || s.anywhere) && !noWrap) endWord();
      }
      if (!n->glyphs.empty()) space = n->endsWithSpace;
      return;
    }
    if (gone(n) || n->style->outOfFlow()) return;
    if (n->tag == W_br) { endLine(); return; }
    n->decorated = decoration(n);
    if (isBoxInLine(n)) { Wide w = wideOf(n); float m = 0; for (int i = 1; i < 4; i += 2) if (n->style->margin[i].set()) m += n->style->margin[i].px; bool noWrap = n->parent->style->white == White::Nowrap; if (!noWrap) endWord(); word += w.least + m; if (!noWrap) endWord(); line += w.most + m; space = false; return; }
    for (auto& k : n->kids) add(k.get());
  }
};

Wide contentWide(Node* n) {
  const Style& s = *n->style; Wide out;
  if (s.isFlex()) {
    int items = 0; float l = 0, m = 0;
    for (auto& k : n->kids) {
      if (k->tag == W_text ? isSpace(k.get()) : gone(k.get()) || k->style->outOfFlow()) continue;
      Wide w; float mar = 0;
      if (k->tag == W_text) { InlineWide i; i.add(k.get()); i.endLine(); w = i.out; }
      else {
        w = wideOf(k.get()); const Style& q = *k->style;
        for (int i = 1; i < 4; i += 2) if (q.margin[i].set()) mar += q.margin[i].px;
        if (!s.column && q.basis.set() && q.basis.px > 0 && !q.grow) { w.most = std::max(q.basis.px, q.shrink ? 0.f : w.least); if (!q.shrink) w.least = w.most; }
        if (!s.column && q.basis.set() && q.basis.px > 0 && q.grow) w.most = std::max(w.most, q.basis.px);
        if (!s.column && q.shrink == 0) w.least = std::max(w.least, q.w.set() && q.w.pct == 0 ? q.w.px : w.most);
      }
      items++;
      if (s.column) { out.least = std::max(out.least, w.least + mar); out.most = std::max(out.most, w.most + mar); }
      else { l = s.wrap ? std::max(l, w.least + mar) : l + w.least + mar; m += w.most + mar; }
    }
    if (!s.column) { float g = s.colGap * std::max(0, items - 1); out.least = l + (s.wrap ? 0 : g); out.most = m + g; }
    return out;
  }
  if (s.isGrid()) {
    const vector<Track> none(1); const auto& cols = s.rare && !s.rare->columns.empty() ? s.rare->columns : none;
    vector<Wide> c(cols.size()); size_t at = 0;
    for (auto& k : n->kids) {
      if (k->tag == W_text ? isSpace(k.get()) : gone(k.get()) || k->style->outOfFlow()) continue;
      Wide w; int span = 1; float mar = 0;
      if (k->tag == W_text) { InlineWide i; i.add(k.get()); i.endLine(); w = i.out; } else { w = wideOf(k.get()); span = k->style->colSpan; if (k->style->colStart) at = k->style->colStart - 1; for (int i = 1; i < 4; i += 2) if (k->style->margin[i].set()) mar += k->style->margin[i].px; }
      if (span == 1) { Wide& q = c[at % c.size()]; q.least = std::max(q.least, w.least + mar); q.most = std::max(q.most, w.most + mar); }
      at += span;
    }
    for (size_t i = 0; i < cols.size(); i++) {
      const Track& t = cols[i];
      if (t.kind == Track::Px) { out.least += t.px; out.most += t.px; }
      else if (t.kind == Track::MinMax) { out.least += t.px; out.most += t.max >= 0 ? t.max : std::max(t.px, c[i].most); }
      else { out.least += c[i].least; out.most += c[i].most; }
    }
    float g = s.colGap * (cols.size() - 1); out.least += g; out.most += g;
    return out;
  }
  InlineWide lines; float right = 0;
  for (auto& k : n->kids) {
    if (k->tag != W_text && (gone(k.get()) || k->style->outOfFlow())) continue;
    if (inlineLevel(k.get())) { lines.add(k.get()); continue; }
    Wide w = wideOf(k.get()); float mar = 0;
    for (int i = 1; i < 4; i += 2) if (k->style->margin[i].set()) mar += k->style->margin[i].px;
    if (k->style->floatRight) { right += w.most + mar; out.least = std::max(out.least, w.least + mar); continue; }
    lines.endLine();
    out.least = std::max(out.least, w.least + mar); out.most = std::max(out.most, w.most + mar);
  }
  lines.endLine();
  out.least = std::max(out.least, lines.out.least); out.most = std::max(out.most, lines.out.most) + right;
  return out;
}

// The size of pictures, buttons to type in and the like.
struct Own { float w, h; float ratio; };
Own ownSize(Node* n) {
  const Style& s = *n->style;
  auto attr = [&](const char* name) { return (float)toNumber(n->get(name), 0); };
  float line = text::lineHeight(s);
  if (n->tag == W_img) { if (n->picture && n->picture->have()) { float w = n->picture->w(), h = n->picture->h(); return {w, h, h > 0 ? w / h : 0}; } return {0, 0, 0}; }
  if (n->tag == W_svg) { float w = attr("width"), h = attr("height"); return {w ? w : 18, h ? h : 18, 1}; }
  if (n->tag == W_canvas) { float w = attr("width"), h = attr("height"); return {w ? w : 300, h ? h : 150, h ? w / h : 2}; }
  if (n->tag == W_progress) return {s.size * 10, s.size, 0};
  float px = n->pad[1] + n->pad[3] + s.border[1] + s.border[3], py = n->pad[0] + n->pad[2] + s.border[0] + s.border[2];
  if (n->tag == W_select) { float w = 0; for (auto& o : n->kids) w = std::max(w, text::width(s, o->textContent())); return {w + px + 4, std::max(line, 18.f) + py, 0}; }
  if (n->tag == W_textarea) { float cols = attr("cols"), rows = attr("rows"); return {(cols ? cols : 20) * s.size * .5f + BAR + px, (rows ? rows : 2) * line + py, 0}; }
  string type = n->get("type");
  if (type == "checkbox" || type == "radio") return {13, 13, 0};
  if (type == "range") return {129, 16, 0};
  if (type == "color") return {50, 27, 0};
  return {ceilf(s.size * (s.weight < 400 ? 9.6f : s.weight < 500 ? 9.87f : s.weight < 700 ? 10.8f : 12.4f)) + px, line + py, 0}; // twenty letters
}

float clampW(const Node* n, float w, float cw) {
  const Style& s = *n->style;
  if (s.maxW.set() && (cw >= 0 || s.maxW.pct == 0)) w = std::min(w, s.maxW.of(std::max(0.f, cw)));
  if (s.minW.set() && (cw >= 0 || s.minW.pct == 0)) w = std::max(w, s.minW.of(std::max(0.f, cw)));
  return w;
}
float clampH(const Node* n, float h, float ch) {
  const Style& s = *n->style;
  if (s.maxH.set() && (ch >= 0 || s.maxH.pct == 0)) h = std::min(h, s.maxH.of(std::max(0.f, ch)));
  if (s.minH.set() && (ch >= 0 || s.minH.pct == 0)) h = std::max(h, s.minH.of(std::max(0.f, ch)));
  return h;
}

Wide wideOf(Node* n) { // of the whole box, without margins
  if (n->mostW >= 0 && n->leastW >= 0) return {n->leastW, n->mostW};
  const Style& s = *n->style; edges(n, 0);
  Wide w; float e = extra(n, true);
  if (s.w.set() && s.w.pct == 0) w.least = w.most = s.w.px;
  else if (isReplaced(n)) {
    Own o = ownSize(n); w.most = o.w;
    if (o.ratio > 0 && s.h.set() && s.h.pct == 0) w.most = (s.h.px) * o.ratio;
    w.least = s.w.pct || (s.maxW.set() && s.maxW.pct) ? 0 : w.most;
  }
  else {
    Wide c = contentWide(n); w.least = c.least + e; w.most = c.most + e;
    if (s.aspect > 0 && s.h.set() && s.h.pct == 0) w.least = w.most = s.h.px * s.aspect;
    if (s.w.set() && s.w.pct) w.least = e; // a share of the room, can be small
  }
  w.least = clampW(n, w.least, -1); w.most = std::max(clampW(n, w.most, -1), w.least);
  n->leastW = w.least; n->mostW = w.most;
  return w;
}

// --- lines of text -----------------------------------------------------------------------

void box(Node* n, const Ask& a);
void measure(Node* n, const Ask& a);

struct Lines {
  Node* block; const Style& s; float x0, width, y; float total; // y grows
  float floatW = 0, floatEnd = 0;                                // what floats on the right
  struct Item { Node* n; u32 from, to; float x, w; bool box; };  // on the current line
  vector<Item> line; float x = 0; bool any = false, space = true;
  // the last place where the line may end
  size_t breakItem = 0; u32 breakGlyph = 0; float breakX = 0; bool canBreak = false;
  int count = 0; bool stopped = false; float lastBase = -1, firstBase = -1;
  float cw, ch;

  float room() const { return width - (y < floatEnd ? floatW : 0); }

  void commit(size_t items, bool last) { // the first `items` of the line, then a new one
    (void)last;
    if (stopped) { line.erase(line.begin(), line.begin() + items); return; }
    float used = 0;
    // trailing spaces do not count
    for (size_t i = items; i-- > 0;) {
      Item& it = line[i]; bool cutAll = true;
      if (!it.box && styleOf(it.n).white != White::Pre) { while (it.to > it.from && it.n->glyphs[it.to - 1].kind == 1) { it.w -= it.n->glyphs[it.to - 1].adv; it.to--; } cutAll = it.to == it.from; }
      if (it.box || !cutAll) { used = it.x + it.w; break; }
    }
    count++;
    bool dots = false; size_t shown = items; float limit = room();
    bool clampHere = s.clamp && count == s.clamp && hasMore(items);
    if ((s.ellipsis && s.ox != Overflow::Visible && used > limit + .5f) || clampHere) {
      // Cut it where "…" still fits.
      float dw = text::advance(text::face(s.family, s.weight, 0x2026), text::glyphOf(text::face(s.family, s.weight, 0x2026), 0x2026)) * s.size;
      for (size_t i = 0; i < items; i++) {
        Item& it = line[i];
        if (it.x + it.w + dw <= limit && !(clampHere && i + 1 == items)) continue;
        if (it.box) { if (it.x + it.w + dw > limit) { shown = i; } break; }
        float at = it.x; u32 g = it.from; while (g < it.to && at + it.n->glyphs[g].adv + dw <= limit) at += it.n->glyphs[g++].adv;
        while (g > it.from && it.n->glyphs[g - 1].kind == 1) at -= it.n->glyphs[--g].adv;
        it.to = g; it.w = at - it.x; shown = i + 1; dots = true; used = at + dw; break;
      }
    }
    // how high: the block's own line, then everything on it
    const text::Metrics& m = text::metrics(s.family, s.weight);
    float lh = text::lineHeight(s), asc = roundf(m.up * s.size), desc = roundf(m.down * s.size), up = asc + floorf((lh - asc - desc) / 2), down = lh - up;
    for (size_t i = 0; i < shown; i++) {
      Item& it = line[i];
      if (!it.box) {
        const Style& q = styleOf(it.n); if (&q == &s) continue;
        const text::Metrics& k = text::metrics(q.family, q.weight); float l = text::lineHeight(q), a = roundf(k.up * q.size), d = roundf(k.down * q.size), u = a + floorf((l - a - d) / 2);
        up = std::max(up, u); down = std::max(down, l - u); continue;
      }
      float hh = it.n->h + it.n->mar[0] + it.n->mar[2];
      if (it.n->style->middle) { float mid = s.size * .24f; up = std::max(up, mid + hh / 2); down = std::max(down, hh / 2 - mid); }
      else { float b = it.n->baseline >= 0 ? it.n->mar[0] + it.n->baseline : hh; up = std::max(up, b); down = std::max(down, hh - b); }
    }
    float base = y + up, off = s.align == TextAlign::Center ? (limit - used) / 2 : s.align == TextAlign::End ? limit - used : 0;
    off = std::max(0.f, off);
    for (size_t i = 0; i < shown; i++) {
      Item& it = line[i];
      if (it.box) {
        float hh = it.n->h + it.n->mar[0] + it.n->mar[2], top = it.n->style->middle ? base - s.size * .24f - hh / 2 : base - (it.n->baseline >= 0 ? it.n->mar[0] + it.n->baseline : hh);
        it.n->x = x0 + off + it.x + it.n->mar[3]; it.n->y = top + it.n->mar[0];
        block->frags.push_back({it.n, 0, 0, x0 + off + it.x, base, it.w, false});
      }
      else if (it.to > it.from || dots) block->frags.push_back({it.n, it.from, it.to, x0 + off + it.x, base, it.w, dots && i + 1 == shown});
    }
    if (firstBase < 0) firstBase = base;
    lastBase = base; y += up + down; total = std::max(total, used);
    if (s.clamp && count >= s.clamp) stopped = true;
    line.erase(line.begin(), line.begin() + items);
    x = 0; canBreak = false; any = !line.empty();
    for (auto& it : line) { it.x = x; x += it.w; }
  }
  bool pending = false; // more comes after this line
  bool hasMore(size_t items) const { return pending || items < line.size(); }

  void splitAtBreak() {
    // what stands after the break goes to the next line
    size_t i = breakItem; u32 g = breakGlyph;
    if (i < line.size() && !line[i].box && g > line[i].from && g < line[i].to) {
      Item rest = line[i]; rest.from = g; rest.w = 0; for (u32 k = g; k < rest.to; k++) rest.w += rest.n->glyphs[k].adv;
      line[i].to = g; line[i].w -= rest.w; line.insert(line.begin() + i + 1, rest); i++;
    } else if (i < line.size() && !line[i].box && g >= line[i].to) i++;
    pending = true; commit(i, false); pending = false;
  }
  void mark(size_t item, u32 glyph) { breakItem = item; breakGlyph = glyph; breakX = x; canBreak = true; }

  void text(Node* n) {
    const Style& q = styleOf(n); bool keep = q.white == White::Pre || q.white == White::PreWrap, noWrap = q.white == White::Nowrap || q.white == White::Pre;
    if (n->shapedFor != &q || n->shapedAfterSpace != space) { n->glyphs.clear(); bool sp = space; text::shape(q, n->words, keep, sp, n->glyphs); n->shapedFor = &q; n->shapedAfterSpace = space; n->endsWithSpace = sp; }
    if (!n->glyphs.empty()) space = n->endsWithSpace;
    u32 from = 0; float w0 = x;
    auto flush = [&](u32 to) { if (to > from) { line.push_back({n, from, to, w0, x - w0, false}); any = true; } from = to; w0 = x; };
    for (u32 i = 0; i < n->glyphs.size(); i++) {
      const Glyph& g = n->glyphs[i];
      if (g.kind == 2) { flush(i); from = i + 1; if (line.empty()) line.push_back({n, i, i, 0, 0, false}); pending = i + 1 < n->glyphs.size(); commit(line.size(), false); pending = false; w0 = x = 0; any = false; continue; }
      if (g.kind == 1 && !keep && line.empty() && x == 0 && i == from) { from = i + 1; continue; } // none at the start
      if (!noWrap && g.kind != 1 && x + g.adv > room() + .01f && (any || i > from)) {
        if (canBreak && (breakItem < line.size() || breakGlyph > 0)) {
          bool here = breakItem >= line.size(); // in this very text
          u32 at = breakGlyph;
          flush(i);
          if (here) { breakItem = line.size() - 1; breakGlyph = at; if (from == i && line.back().from >= at) breakGlyph = line.back().from; }
          splitAtBreak();
          w0 = x; from = i;
          while (false) {}
        } else if (q.anywhere || g.kind == 4) { flush(i); pending = true; commit(line.size(), false); pending = false; w0 = x = 0; from = i; }
      }
      x += g.adv;
      if (!noWrap && (g.kind == 1 || g.kind == 4)) mark(line.size(), i + 1);
      else if (!noWrap && i + 1 < n->glyphs.size() && n->glyphs[i + 1].kind == 4 && n->glyphs[i + 1].letter >= 0x2E80) mark(line.size(), i + 1);
    }
    flush((u32)n->glyphs.size());
  }
  void item(Node* n) {
    if (n->tag == W_text) { text(n); return; }
    if (gone(n)) return;
    if (n->style->outOfFlow()) { n->stillX = x0 + x; n->stillY = y; return; }
    if (n->tag == W_br) { if (line.empty()) { float lh = text::lineHeight(s); y += lh; count++; } else commit(line.size(), false); x = 0; any = false; space = true; return; }
    n->decorated = decoration(n);
    if (!isBoxInLine(n)) { n->x = n->y = n->w = n->h = 0; n->dirty = false; for (auto& k : n->kids) item(k.get()); return; }
    box(n, {cw, ch, -1, -1, true});
    float w = n->w + n->mar[1] + n->mar[3]; bool noWrap = s.white == White::Nowrap;
    if (!noWrap && any && x + w > room() + .01f) { // onto the next line
      mark(line.size(), 0); pending = true; commit(line.size(), false); pending = false;
    }
    else if (!noWrap) mark(line.size(), 0);
    line.push_back({n, 0, 0, x, w, true}); x += w; any = true; space = false;
    if (!noWrap) mark(line.size(), 0);
  }
};

u32 lookOf(const vector<Frag>& f) { u32 h = 2166136261u; auto add = [&](u32 v) { h = (h ^ v) * 16777619u; }; for (auto& k : f) { add((u32)(size_t)k.node); add(k.from); add(k.to); add((u32)(int)(k.x * 16)); add((u32)(int)(k.y * 16)); add((u32)(int)(k.w * 16)); add(k.dots); if (k.node->tag == W_text) for (u32 g = k.from; g < k.to && g < k.node->glyphs.size(); g++) add(k.node->glyphs[g].id); } return h; }

// --- blocks ------------------------------------------------------------------------------

bool ownContext(const Node* n) { const Style& s = *n->style; return !n->parent || s.clips() || s.display != Display::Block || s.outOfFlow() || s.floatRight || (n->parent->style && (n->parent->style->isFlex() || n->parent->style->isGrid())) || n->tag == W_button; }
float together(float a, float b) { return a >= 0 && b >= 0 ? std::max(a, b) : a < 0 && b < 0 ? std::min(a, b) : a + b; }

struct Done { float h = 0, w = 0, base = -1; }; // the contents, without padding

Done blocks(Node* n, Inner in) {
  const Style& s = *n->style; float X = s.border[3] + n->pad[3], Y = s.border[0] + n->pad[0];
  bool topOpen = !ownContext(n) && n->pad[0] == 0 && s.border[0] == 0, bottomOpen = !ownContext(n) && n->pad[2] == 0 && s.border[2] == 0 && in.h < 0 && s.minH.px == 0;
  float y = 0, margin = 0, base = -1, wide = 0, floatW = 0, floatEnd = 0; bool started = false;
  n->topOut = n->mar[0]; n->botOut = n->mar[2];
  Node* const* dummy = nullptr; (void)dummy;
  size_t i = 0;
  auto shift = [&] { if (!started && topOpen) { n->topOut = together(n->topOut, margin); } else y += margin; margin = 0; started = true; };
  while (i < n->kids.size()) {
    Node* k = n->kids[i].get();
    if (k->tag != W_text && (gone(k) || k->style->outOfFlow())) { if (!gone(k)) { k->stillX = X; k->stillY = Y + y + margin; } i++; continue; }
    if (inlineLevel(k)) {
      // All that stands in lines together.
      size_t j = i; bool real = false;
      for (; j < n->kids.size(); j++) { Node* q = n->kids[j].get(); if (q->tag == W_text) { if (!isSpace(q) || s.white == White::PreWrap || s.white == White::Pre) real = true; continue; } if (gone(q) || q->style->outOfFlow()) continue; if (!inlineLevel(q)) break; real = true; }
      if (!real) { for (; i < j; i++) { Node* q = n->kids[i].get(); if (q->tag != W_text && !gone(q)) { q->stillX = X; q->stillY = Y + y + margin; } } continue; }
      shift();
      Lines l{n, s, X, in.w, Y + y, 0}; l.cw = in.w; l.ch = in.h; l.floatW = floatW; l.floatEnd = floatEnd ? Y + floatEnd : 0;
      for (; i < j; i++) l.item(n->kids[i].get());
      if (!l.line.empty()) l.commit(l.line.size(), true);
      y = l.y - Y; wide = std::max(wide, l.total); if (l.lastBase >= 0) base = l.lastBase;
      continue;
    }
    if (k->style->floatRight) { box(k, {in.w, in.h, -1, -1, true}); k->x = X + in.w - k->w - k->mar[1] - floatW; k->y = Y + y + k->mar[0]; floatW += k->w + k->mar[1] + k->mar[3]; floatEnd = std::max(floatEnd, y + k->h + k->mar[0] + k->mar[2]); i++; continue; }
    box(k, {in.w, in.h, -1, -1, false});
    float top = k->topOut, bottom = k->botOut;
    if (k->h == 0 && !ownContext(k) && !k->barY) { margin = together(margin, together(top, bottom)); k->x = X + k->mar[3]; k->y = Y + y; i++; continue; }
    margin = together(margin, top);
    shift();
    const Style& q = *k->style; float x = k->mar[3], free = in.w - k->w - k->mar[1] - k->mar[3];
    if (q.margin[3].isAuto() && q.margin[1].isAuto()) x = std::max(0.f, free / 2); else if (q.margin[3].isAuto()) x = std::max(0.f, free);
    k->x = X + x; k->y = Y + y; y += k->h; margin = bottom; wide = std::max(wide, x + k->w + k->mar[1]);
    if (k->baseline >= 0) base = k->y + k->baseline;
    i++;
  }
  if (bottomOpen) n->botOut = together(n->botOut, margin); else y += margin;
  if (!started && !bottomOpen && topOpen) { }
  return {std::max(y, floatEnd && ownContext(n) ? floatEnd : 0.f), wide, base};
}

// Text right inside a flexible row is an item of its own.
void textItem(Node* t, float width) {
  const Style& s = *t->parent->style;
  t->frags.clear();
  Lines l{t, s, 0, width, 0, 0}; l.cw = width; l.ch = -1;
  l.item(t);
  if (!l.line.empty()) l.commit(l.line.size(), true);
  t->w = s.ellipsis ? std::min(width, l.total) : l.total; t->h = l.y; t->baseline = l.lastBase; t->look = lookOf(t->frags);
  for (float& m : t->mar) m = 0;
}

// --- flexible rows and columns -------------------------------------------------------------

Align alignFor(const Style& box, const Node* k) { Align a = k->tag == W_text || k->style->self == Align::Auto ? box.items : k->style->self; return a == Align::Normal || a == Align::Auto ? Align::Stretch : a; }

Done flex(Node* n, Inner in) {
  const Style& s = *n->style; float X = s.border[3] + n->pad[3], Y = s.border[0] + n->pad[0];
  struct Item { Node* n; float base, least, most, main, cross, mar, crossMar; bool frozen; };
  vector<Item> items; bool col = s.column; float mainRoom = col ? in.h : in.w, gap = col ? s.rowGap : s.colGap;
  for (auto& kp : n->kids) {
    Node* k = kp.get();
    if (k->tag == W_text) { if (isSpace(k)) continue; InlineWide w; w.space = true; w.add(k); w.endLine(); Item it{k, w.out.most, w.out.least, 1e9f, 0, 0, 0, 0, false}; if (s.ellipsis || s.white == White::Nowrap) it.least = s.ellipsis ? 0 : w.out.most; if (col) { textItem(k, in.w); it.base = it.least = k->h; } items.push_back(it); continue; }
    if (gone(k) || k->style->outOfFlow()) continue;
    const Style& q = *k->style; edges(k, in.w);
    Item it{k, 0, 0, 1e9f, 0, 0, 0, 0, false};
    it.mar = col ? k->mar[0] + k->mar[2] : k->mar[1] + k->mar[3]; it.crossMar = col ? k->mar[1] + k->mar[3] : k->mar[0] + k->mar[2];
    float e = extra(k, !col);
    if (!col) {
      Wide w{-1, -1};
      if (q.basis.set()) it.base = q.basis.of(in.w);
      else if (q.w.set()) it.base = q.w.of(in.w);
      else if (q.aspect > 0 && q.h.set() && (q.h.pct == 0 || in.h >= 0)) it.base = q.h.of(in.h) * q.aspect;
      else if (q.aspect > 0 && in.h >= 0 && !s.wrap && alignFor(s, k) == Align::Stretch && !isReplaced(k)) it.base = (in.h - it.crossMar) * q.aspect;
      else { w = wideOf(k); it.base = w.most; }
      if (q.minW.set()) it.least = q.minW.of(in.w);
      else if (q.ox == Overflow::Visible) { if (w.least < 0) w = wideOf(k); it.least = w.least; if (q.w.set()) it.least = std::min(it.least, q.w.of(in.w)); }
      if (q.maxW.set()) it.most = q.maxW.of(in.w);
      it.base = std::max(it.base, e); it.least = std::max(it.least, e);
    } else {
      bool fill = alignFor(s, k) == Align::Stretch && !q.margin[1].isAuto() && !q.margin[3].isAuto();
      if (q.basis.set() && (q.basis.pct == 0 || in.h >= 0)) it.base = q.basis.of(in.h);
      else if (q.h.set() && (q.h.pct == 0 || in.h >= 0)) it.base = q.h.of(in.h);
      else { measure(k, {in.w, in.h, -1, -1, !fill}); it.base = k->h; }
      if (q.minH.set()) it.least = q.minH.of(std::max(0.f, in.h));
      else if (q.oy == Overflow::Visible && in.h >= 0) { if (q.basis.set()) { measure(k, {in.w, in.h, -1, -1, !fill}); it.least = k->h; if (q.h.set() && q.h.pct == 0) it.least = std::min(it.least, q.h.px); } else it.least = it.base; }
      if (q.maxH.set() && (q.maxH.pct == 0 || in.h >= 0)) it.most = q.maxH.of(in.h);
      it.base = std::max(it.base, e); it.least = std::max(it.least, e);
    }
    items.push_back(it);
  }
  // into rows
  vector<std::pair<size_t, size_t>> rows;
  for (size_t i = 0; i < items.size();) {
    size_t j = i; float used = 0;
    while (j < items.size()) { float w = std::min(std::max(items[j].base, items[j].least), items[j].most) + items[j].mar; if (s.wrap && mainRoom >= 0 && j > i && used + gap + w > mainRoom + .01f) break; used += (j > i ? gap : 0) + w; j++; }
    rows.push_back({i, j}); i = j;
  }
  Done out; float crossAt = 0, crossRoom = col ? in.w : in.h, crossGap = col ? s.colGap : s.rowGap;
  vector<float> lineCross, lineBase;
  for (auto& r : rows) {
    // give out what is left over, or take what is missing
    float sum = gap * (r.second - r.first - 1);
    for (size_t i = r.first; i < r.second; i++) { Item& it = items[i]; it.main = std::min(std::max(it.base, it.least), it.most); sum += it.base + it.mar; it.frozen = false; }
    float free = mainRoom < 0 ? 0 : mainRoom - sum;
    if (mainRoom >= 0 && fabsf(free) > .001f) {
      bool grow = free > 0;
      for (int pass = 0; pass < 20; pass++) {
        float left = mainRoom - gap * (r.second - r.first - 1), parts = 0;
        for (size_t i = r.first; i < r.second; i++) { Item& it = items[i]; const Style* q = it.n->tag == W_text ? nullptr : it.n->style; float f = grow ? (q ? q->grow : 0) : (q ? q->shrink : 1) * it.base; if (!it.frozen && f == 0) { it.frozen = true; } left -= it.mar + (it.frozen ? it.main : it.base); if (!it.frozen) parts += f; }
        if (parts <= 0) break;
        if (grow && parts < 1) left *= parts;
        float wrongUp = 0, wrongDown = 0;
        for (size_t i = r.first; i < r.second; i++) { Item& it = items[i]; if (it.frozen) continue; const Style* q = it.n->tag == W_text ? nullptr : it.n->style; float f = grow ? (q ? q->grow : 0) : (q ? q->shrink : 1) * it.base; float want = it.base + left * f / parts; it.main = std::min(std::max(want, it.least), it.most); if (it.main > want) wrongUp += it.main - want; else wrongDown += want - it.main; }
        if (wrongUp == 0 && wrongDown == 0) break;
        bool up = wrongUp > wrongDown, none = true;
        for (size_t i = r.first; i < r.second; i++) { Item& it = items[i]; if (it.frozen) continue; const Style* q = it.n->tag == W_text ? nullptr : it.n->style; float f = grow ? (q ? q->grow : 0) : (q ? q->shrink : 1) * it.base; float want = it.base + left * f / parts; if (wrongUp == wrongDown || (up ? it.main > want : it.main < want)) { it.frozen = true; none = false; } }
        if (none) break;
      }
    }
    float cross = 0, baseUp = 0, baseDown = 0;
    for (size_t i = r.first; i < r.second; i++) {
      Item& it = items[i]; Node* k = it.n;
      if (k->tag == W_text) { if (!col) textItem(k, it.main + .05f); it.cross = col ? k->w : k->h; }
      else if (!col) { measure(k, {in.w, in.h, it.main, -1, false}); it.cross = k->h; }
      else { const Style& q = *k->style; bool fill = alignFor(s, k) == Align::Stretch && !q.margin[1].isAuto() && !q.margin[3].isAuto() && !q.w.set(); box(k, {in.w, in.h, -1, it.main, !fill}); it.cross = k->w; }
      if (!col && alignFor(s, k) == Align::Baseline) { float b = k->baseline >= 0 ? k->baseline + k->mar[0] : it.cross + it.crossMar; baseUp = std::max(baseUp, b); baseDown = std::max(baseDown, it.cross + it.crossMar - b); }
      cross = std::max(cross, it.cross + it.crossMar);
    }
    cross = std::max(cross, baseUp + baseDown);
    if (rows.size() == 1 && !s.wrap && crossRoom >= 0) cross = crossRoom;
    lineCross.push_back(cross); lineBase.push_back(baseUp);
  }
  if (s.wrap && crossRoom >= 0 && !rows.empty()) { // rows share the height
    float all = crossGap * (rows.size() - 1); for (float c : lineCross) all += c;
    float free = crossRoom - all;
    if (free > 0 && (s.content == Align::Normal || s.content == Align::Stretch)) for (float& c : lineCross) c += free / rows.size();
    else if (free > 0 && s.content == Align::Center) crossAt = free / 2; else if (free > 0 && s.content == Align::End) crossAt = free;
  }
  float mainMost = 0;
  for (size_t ri = 0; ri < rows.size(); ri++) {
    auto& r = rows[ri]; float used = gap * (r.second - r.first - 1); int autos = 0;
    for (size_t i = r.first; i < r.second; i++) { Item& it = items[i]; used += it.main + it.mar; if (it.n->tag != W_text) { const Style& q = *it.n->style; autos += q.margin[col ? 0 : 3].isAuto() + q.margin[col ? 2 : 1].isAuto(); } }
    float free = mainRoom < 0 ? 0 : mainRoom - used, at = 0, between = gap, each = 0; int count = int(r.second - r.first);
    if (free > 0 && autos) each = free / autos;
    else if (s.justify == Align::Center) at = free / 2;
    else if (s.justify == Align::End) at = free;
    else if (s.justify == Align::Between && count > 1 && free > 0) between += free / (count - 1);
    else if (s.justify == Align::Around && free > 0) { between += free / count; at = free / count / 2; }
    for (size_t i = r.first; i < r.second; i++) {
      Item& it = items[i]; Node* k = it.n; Align a = alignFor(s, k); const Style* q = k->tag == W_text ? nullptr : k->style;
      float before = k->mar[col ? 0 : 3], after = k->mar[col ? 2 : 1], cb = k->mar[col ? 3 : 0], room = lineCross[ri] - it.cross - it.crossMar, c = 0;
      if (q && q->margin[col ? 0 : 3].isAuto()) before += each;
      if (q && q->margin[col ? 2 : 1].isAuto()) after += each;
      bool autoA = q && q->margin[col ? 3 : 0].isAuto(), autoB = q && q->margin[col ? 1 : 2].isAuto();
      if (autoA || autoB) c = autoA && autoB ? room / 2 : autoA ? room : 0;
      else if (a == Align::Center) c = room / 2;
      else if (a == Align::End) c = room;
      else if (a == Align::Baseline && !col) c = lineBase[ri] - (k->baseline >= 0 ? k->baseline + k->mar[0] : it.cross + it.crossMar);
      else if (a == Align::Stretch && q && !col && !q->h.set() && fabsf(room) > .01f && !(isReplaced(k) && k->tag != W_textarea && k->tag != W_select && k->tag != W_input)) { float hh = clampH(k, lineCross[ri] - it.crossMar, in.h); box(k, {in.w, in.h, it.main, hh, false}); q = nullptr; }
      if (q && !col) box(k, {in.w, in.h, it.main, -1, false});
      at += before;
      (col ? k->y : k->x) = (col ? Y : X) + at; (col ? k->x : k->y) = (col ? X : Y) + crossAt + cb + c;
      if (out.base < 0 && k->baseline >= 0) out.base = k->y + k->baseline;
      at += it.main + after + (i + 1 < r.second ? between : 0);
    }
    mainMost = std::max(mainMost, std::max(at, used)); crossAt += lineCross[ri] + (ri + 1 < rows.size() ? crossGap : 0);
  }
  if (col) { out.h = mainMost; out.w = crossAt; } else { out.h = crossAt; out.w = mainMost; }
  for (auto& k : n->kids) if (k->tag != W_text && !gone(k.get()) && k->style->outOfFlow()) { // alone in the middle, if that is the rule
    edges(k.get(), in.w); k->stillX = X; k->stillY = Y;
    Align a = alignFor(s, k.get()); float hh = in.h >= 0 ? in.h : out.h;
    if (k->style->inset[0].isAuto() && k->style->inset[2].isAuto() && a == Align::Center) { box(k.get(), {in.w, hh, -1, -1, true}); k->stillY = Y + (hh - k->h) / 2; }
    if (k->style->inset[3].isAuto() && k->style->inset[1].isAuto() && s.justify == Align::Center) { box(k.get(), {in.w, hh, -1, -1, true}); k->stillX = X + (in.w - k->w) / 2; }
  }
  return out;
}

// --- grids ------------------------------------------------------------------------------------

Done grid(Node* n, Inner in) {
  const Style& s = *n->style; float X = s.border[3] + n->pad[3], Y = s.border[0] + n->pad[0];
  vector<Track> cols; if (s.rare) cols = s.rare->columns;
  if (cols.empty()) cols.push_back(Track());
  if (s.rare && s.rare->fill && (size_t)s.rare->fill <= cols.size()) {
    size_t k = s.rare->fill; vector<Track> one(cols.end() - k, cols.end()); cols.resize(cols.size() - k);
    float w = 0, fixed = 0; for (auto& t : one) w += (t.kind == Track::MinMax || t.kind == Track::Px ? t.px : 0) + s.colGap;
    for (auto& t : cols) fixed += t.px + s.colGap;
    int times = std::max(1, std::min(200, w > 0 ? (int)((in.w - fixed + s.colGap + .01f) / w) : 1));
    for (int i = 0; i < times; i++) cols.insert(cols.end(), one.begin(), one.end());
  }
  struct Item { Node* n; int c, r, cs, rs; };
  vector<Item> items; vector<vector<char>> taken; int C = (int)cols.size(), ac = 0, ar = 0, rowsN = 0;
  auto isFree = [&](int r, int c, int rs, int cs) { for (int y = r; y < r + rs; y++) for (int x = c; x < c + cs; x++) if (y < (int)taken.size() && taken[y][x]) return false; return true; };
  for (auto& kp : n->kids) {
    Node* k = kp.get();
    if (k->tag == W_text ? isSpace(k) : gone(k) || k->style->outOfFlow()) continue;
    Item it{k, 0, 0, 1, 1};
    if (k->tag != W_text) {
      const Style& q = *k->style; it.cs = std::min(C, std::max(1, q.colSpan)); it.rs = std::max(1, q.rowSpan);
      if (q.colStart > 0) { it.c = std::min(q.colStart - 1, C - 1); if (q.colEnd < 0) it.cs = C + q.colEnd + 1 - it.c; it.cs = std::max(1, std::min(it.cs, C - it.c)); }
      if (q.colStart > 0 || q.rowStart > 0) {
        int r = q.rowStart > 0 ? q.rowStart - 1 : ar;
        if (q.rowStart > 0 && q.colStart <= 0) { it.c = 0; while (it.c + it.cs < C && !isFree(r, it.c, it.rs, it.cs)) it.c++; }
        else if (q.rowStart <= 0) { if (it.c < ac) r++; while (!isFree(r, it.c, it.rs, it.cs)) r++; ar = r; ac = it.c + it.cs; }
        it.r = r; goto placed;
      }
    }
    for (;; ac++) { if (ac + it.cs > C) { ac = 0; ar++; } if (isFree(ar, ac, it.rs, it.cs)) break; }
    it.c = ac; it.r = ar; ac += it.cs;
  placed:
    while ((int)taken.size() < it.r + it.rs) taken.push_back(vector<char>(C, 0));
    for (int y = it.r; y < it.r + it.rs; y++) for (int x = it.c; x < it.c + it.cs; x++) taken[y][x] = 1;
    rowsN = std::max(rowsN, it.r + it.rs); items.push_back(it);
  }
  // how wide each column is
  vector<float> w(C, 0), least(C, 0), most(C, 0); float frs = 0, used = s.colGap * (C - 1);
  for (auto& it : items) if (it.cs == 1 && cols[it.c].kind != Track::Px) {
    Wide q; float m = 0;
    if (it.n->tag == W_text) { InlineWide i; i.add(it.n); i.endLine(); q = i.out; } else { q = wideOf(it.n); edges(it.n, in.w); m = it.n->mar[1] + it.n->mar[3]; if ((it.n->style->minW.set() && it.n->style->minW.px == 0) || (!it.n->style->minW.set() && it.n->style->ox != Overflow::Visible)) q.least = 0; }
    least[it.c] = std::max(least[it.c], q.least + m); most[it.c] = std::max(most[it.c], q.most + m);
  }
  int autos = 0;
  for (int i = 0; i < C; i++) {
    const Track& t = cols[i];
    if (t.kind == Track::Px) w[i] = t.px + t.pct * in.w;
    else if (t.kind == Track::AutoT) { w[i] = most[i]; autos++; }
    else if (t.kind == Track::MinMax) { w[i] = t.px; if (t.fr <= 0 && t.max > t.px) w[i] = t.max; }
    if (t.fr > 0) frs += t.fr; else used += w[i];
  }
  float left = in.w - used;
  if (frs > 0) {
    vector<char> fixed(C, 0);
    for (int pass = 0; pass < C + 1; pass++) {
      bool again = false; float one = std::max(0.f, left) / std::max(frs, 1e-6f);
      for (int i = 0; i < C; i++) { const Track& t = cols[i]; if (t.fr <= 0 || fixed[i]) continue; float low = t.kind == Track::MinMax ? t.px : least[i]; if (one * t.fr < low - .01f) { w[i] = low; fixed[i] = 1; frs -= t.fr; left -= low; again = true; break; } w[i] = one * t.fr; }
      if (!again) break;
    }
  } else if (left > 0 && autos && (s.justify == Align::Normal || s.justify == Align::Stretch)) { for (int i = 0; i < C; i++) if (cols[i].kind == Track::AutoT) w[i] += left / autos; }
  else if (left < 0 && autos) { float can = 0; for (int i = 0; i < C; i++) if (cols[i].kind == Track::AutoT) can += w[i] - std::min(w[i], least[i]); float take = std::min(can, -left); if (can > 0) for (int i = 0; i < C; i++) if (cols[i].kind == Track::AutoT) w[i] -= take * (w[i] - std::min(w[i], least[i])) / can; }
  vector<float> cx(C + 1, 0); float allW = s.colGap * (C - 1); for (float q : w) allW += q;
  float startX = s.justify == Align::Center ? std::max(0.f, (in.w - allW) / 2) : s.justify == Align::End ? std::max(0.f, in.w - allW) : 0;
  for (int i = 0; i < C; i++) cx[i + 1] = cx[i] + w[i] + s.colGap;
  // how high each row is
  vector<float> h(rowsN, 0);
  auto across = [&](const Item& it) { return cx[it.c + it.cs] - cx[it.c] - s.colGap; };
  auto justifyOf = [&](const Item&) { return s.justifyItems == Align::Normal ? Align::Stretch : s.justifyItems; };
  for (int pass = 0; pass < 2; pass++) for (auto& it : items) {
    if ((it.rs > 1) != (pass == 1)) continue;
    float cw = across(it), hh;
    if (it.n->tag == W_text) { textItem(it.n, cw); hh = it.n->h; }
    else { measure(it.n, {cw, -1, -1, -1, justifyOf(it) != Align::Stretch}); hh = it.n->h + it.n->mar[0] + it.n->mar[2]; }
    if (it.rs == 1) h[it.r] = std::max(h[it.r], hh);
    else { float have = s.rowGap * (it.rs - 1); for (int i = 0; i < it.rs; i++) have += h[it.r + i]; if (hh > have) h[it.r + it.rs - 1] += hh - have; }
  }
  float allH = s.rowGap * std::max(0, rowsN - 1); for (float q : h) allH += q;
  float startY = 0;
  if (in.h >= 0 && in.h > allH && rowsN) { if (s.content == Align::Normal || s.content == Align::Stretch) { for (float& q : h) q += (in.h - allH) / rowsN; allH = in.h; } else if (s.content == Align::Center) startY = (in.h - allH) / 2; }
  vector<float> ry(rowsN + 1, 0); for (int i = 0; i < rowsN; i++) ry[i + 1] = ry[i] + h[i] + s.rowGap;
  Done out; out.h = allH; out.w = allW;
  for (auto& it : items) {
    Node* k = it.n; float cw = across(it), rh = ry[it.r + it.rs] - ry[it.r] - s.rowGap;
    Align a = k->tag != W_text && k->style->self != Align::Auto ? k->style->self : s.items; if (a == Align::Normal) a = Align::Stretch;
    if (k->tag != W_text) measure(k, {cw, -1, -1, -1, justifyOf(it) != Align::Stretch});
    if (k->tag != W_text && a == Align::Stretch && !k->style->h.set() && !(k->style->aspect > 0) && !isReplaced(k)) { float hh = clampH(k, rh - k->mar[0] - k->mar[2], rh); box(k, {cw, -1, -1, fabsf(hh - k->h) > .01f ? hh : -1, justifyOf(it) != Align::Stretch}); }
    else if (k->tag != W_text && (k->style->h.pct || k->style->maxH.pct)) box(k, {cw, rh, -1, -1, justifyOf(it) != Align::Stretch});
    else if (k->tag != W_text) box(k, {cw, -1, -1, -1, justifyOf(it) != Align::Stretch});
    float freeX = cw - k->w - k->mar[1] - k->mar[3], freeY = rh - k->h - k->mar[0] - k->mar[2], x = 0, y = 0; Align j = justifyOf(it);
    bool l = k->tag != W_text && k->style->margin[3].isAuto(), r = k->tag != W_text && k->style->margin[1].isAuto();
    if (l && r) x = freeX / 2; else if (l) x = freeX; else if (j == Align::Center) x = freeX / 2; else if (j == Align::End) x = freeX; else if (k->tag == W_text) x = s.align == TextAlign::Center ? freeX / 2 : 0;
    if (a == Align::Center) y = freeY / 2; else if (a == Align::End) y = freeY;
    k->x = X + startX + cx[it.c] + k->mar[3] + x; k->y = Y + startY + ry[it.r] + k->mar[0] + y;
    if (out.base < 0 && k->baseline >= 0) out.base = k->y + k->baseline;
  }
  for (auto& k : n->kids) if (k->tag != W_text && !gone(k.get()) && k->style->outOfFlow()) {
    k->stillX = X; k->stillY = Y; float hh = in.h >= 0 ? in.h : allH;
    if (s.items == Align::Center) { box(k.get(), {in.w, hh, -1, -1, true}); k->stillY = Y + (hh - k->h) / 2; }
    if (s.justifyItems == Align::Center) { box(k.get(), {in.w, hh, -1, -1, true}); k->stillX = X + (in.w - k->w) / 2; }
  }
  return out;
}

// --- one box ------------------------------------------------------------------------------------

bool needsHeight(const Style& s) { return s.h.pct || s.minH.pct || s.maxH.pct || s.basis.pct; }

void box(Node* n, const Ask& asked) {
  Ask a = asked; const Style& s = *n->style;
  if (a.ch >= 0 && !needsHeight(s)) a.ch = -1;
  if (!n->dirty && n->laid.ask == a) { const auto& t = n->laid; n->w = t.w; n->h = t.h; n->baseline = t.base; n->topOut = t.top; n->botOut = t.bot; return; }
  edges(n, a.cw);
  float ew = extra(n, true), eh = extra(n, false), W, H = -1;
  // how high, if that is said
  if (a.fh >= 0) H = a.fh; else if (s.h.set() && (s.h.pct == 0 || a.ch >= 0)) H = clampH(n, s.h.of(a.ch), a.ch);
  Own own{0, 0, 0}; bool rep = isReplaced(n);
  if (rep) own = ownSize(n);
  float ratio = s.aspect > 0 ? s.aspect : own.ratio;
  if (a.fw >= 0) W = a.fw;
  else if (s.w.set()) W = clampW(n, s.w.of(a.cw), a.cw);
  else if (rep) { W = ratio > 0 && H >= 0 ? H * ratio : own.w; W = clampW(n, W, a.cw); }
  else if (ratio > 0 && H >= 0) W = clampW(n, H * ratio, a.cw);
  else if (a.shrink || s.w.kind == Len::FitContent || s.w.kind == Len::MaxContent || s.w.kind == Len::MinContent) { Wide w = wideOf(n); edges(n, a.cw); float room = a.cw - n->mar[1] - n->mar[3]; W = s.w.kind == Len::MaxContent ? w.most : s.w.kind == Len::MinContent ? w.least : std::min(w.most, std::max(w.least, room)); W = clampW(n, W, a.cw); }
  else W = clampW(n, a.cw - n->mar[1] - n->mar[3], a.cw);
  W = std::max(W, rep && !s.border[0] ? 0 : ew);
  if (H < 0 && ratio > 0 && !(rep && n->tag != W_img && n->tag != W_svg && n->tag != W_canvas && s.aspect <= 0)) H = clampH(n, W / ratio, a.ch);
  n->barX = n->barY = false; n->topOut = n->mar[0]; n->botOut = n->mar[2];
  n->frags.clear();
  if (rep) {
    if (H < 0) H = clampH(n, own.h, a.ch);
    n->w = W; n->h = H; n->fullW = W; n->fullH = H;
    n->baseline = -1;
    if (n->tag == W_input || n->tag == W_select) { string t = n->get("type"); if (t != "checkbox" && t != "radio" && t != "range" && t != "color") { const text::Metrics& m = text::metrics(s.family, s.weight); float asc = m.up * s.size, desc = m.down * s.size; n->baseline = H / 2 + (asc - desc) / 2; } }
  } else {
    bool gutter = s.oy == Overflow::Auto && !s.noScrollbar && s.stableGutter; Done d;
    for (int pass = 0; pass < 2; pass++) {
      bool bar = gutter || n->barY;
      Inner in{std::max(0.f, W - ew - (bar ? BAR : 0)), H >= 0 ? std::max(0.f, H - eh) : -1};
      auto inside = [&](Inner i) { n->frags.clear(); return s.isFlex() ? flex(n, i) : s.isGrid() ? grid(n, i) : blocks(n, i); };
      d = inside(in);
      float full = d.h + eh, hh = H >= 0 ? H : clampH(n, full, a.ch);
      if (H < 0 && (s.isFlex() || s.isGrid()) && fabsf(hh - full) > .01f) d = inside({in.w, std::max(0.f, hh - eh)});
      n->h = hh; n->baseline = d.base;
      float shift = 0;
      if (n->tag == W_button && !s.isFlex() && !s.isGrid() && hh > full + .01f) { // a button's words stand in its middle
        shift = (hh - full) / 2; for (auto& f : n->frags) f.y += shift; for (auto& k : n->kids) if (k->tag != W_text && k->style && !k->style->outOfFlow()) k->y += shift;
        if (n->baseline >= 0) n->baseline += shift;
      }
      n->fullW = std::max(d.w + n->pad[1] + n->pad[3], W - s.border[1] - s.border[3] - (bar ? BAR : 0)); n->fullH = std::max(d.h + n->pad[0] + n->pad[2], hh - s.border[0] - s.border[2]);
      if (s.oy == Overflow::Auto && !s.noScrollbar && !n->barY && d.h + n->pad[0] + n->pad[2] > hh - s.border[0] - s.border[2] + .5f) { n->barY = true; if (!gutter) continue; }
      break;
    }
    n->w = W;
    if (s.ox == Overflow::Auto && !s.noScrollbar && d.w + n->pad[1] + n->pad[3] > n->viewW() + .5f) { n->barX = true; if (H < 0) n->h += BAR; }
    if (s.clips()) n->baseline = s.display == Display::InlineBlock ? -1 : n->baseline;
  }
  n->look = lookOf(n->frags);
  n->dirty = false; n->laid = {a, n->w, n->h, n->baseline, n->topOut, n->botOut};
  n->tried[n->triedAt++ % 3] = n->laid;
  if (s.clips()) { float mx = std::max(0.f, n->fullW - n->viewW()), my = std::max(0.f, n->fullH - n->viewH()); n->scrollX = std::min(n->scrollX, mx); n->scrollY = std::min(n->scrollY, my); }
}

// Only its size, which may be known; its insides are put right when box() comes.
void measure(Node* n, const Ask& asked) {
  Ask a = asked; if (a.ch >= 0 && !needsHeight(*n->style)) a.ch = -1;
  if (!n->dirty) for (auto& t : n->tried) if (t.ask == a) { edges(n, a.cw); n->w = t.w; n->h = t.h; n->baseline = t.base; n->topOut = t.top; n->botOut = t.bot; return; }
  box(n, asked);
}

// Those with a place of their own, from the outside in.
void absolutes(Node* n) {
  for (auto& kp : n->kids) {
    Node* k = kp.get();
    if (k->tag == W_text) { k->inkX0 = k->inkY0 = 0; k->inkX1 = k->w; k->inkY1 = k->h; continue; }
    if (gone(k)) { k->inkX0 = k->inkX1 = k->inkY0 = k->inkY1 = 0; continue; }
    const Style& s = *k->style;
    if (s.outOfFlow()) {
      Node* h = holderOf(k); float cw = doc->w, ch = doc->h, bx = 0, by = 0;
      if (h) { cw = h->w - h->style->border[1] - h->style->border[3]; ch = h->h - h->style->border[0] - h->style->border[2]; bx = h->style->border[3]; by = h->style->border[0]; }
      const Len &T = s.inset[0], &R = s.inset[1], &B = s.inset[2], &L = s.inset[3];
      edges(k, cw);
      float fw = -1, fh = -1;
      if (!s.w.set() && L.set() && R.set() && !isReplaced(k)) fw = clampW(k, std::max(0.f, cw - L.of(cw) - R.of(cw) - k->mar[1] - k->mar[3]), cw);
      if (!s.h.set() && T.set() && B.set() && !isReplaced(k) && s.aspect <= 0) fh = clampH(k, std::max(0.f, ch - T.of(ch) - B.of(ch) - k->mar[0] - k->mar[2]), ch);
      float room = cw - (L.set() ? L.of(cw) : 0) - (R.set() ? R.of(cw) : 0);
      Ask a{cw, ch, fw, fh, true};
      if (fw < 0 && !s.w.set() && !isReplaced(k) && room < cw) { Wide w = wideOf(k); edges(k, cw); a.fw = clampW(k, std::min(w.most, std::max(w.least, room - k->mar[1] - k->mar[3])), cw); }
      box(k, a);
      float x, y;
      // Where it would stand by itself counts from its parent; take it to its holder.
      float px = 0, py = 0; if ((!L.set() && !R.set()) || (!T.set() && !B.set())) { for (Node* p = k->parent; p && p != h; p = p->style && p->style->outOfFlow() ? holderOf(p) : p->parent) { px += p->x; py += p->y; } }
      if (L.set() && R.set() && s.margin[1].isAuto() && s.margin[3].isAuto()) x = bx + L.of(cw) + (cw - L.of(cw) - R.of(cw) - k->w) / 2;
      else if (L.set()) x = bx + L.of(cw) + k->mar[3]; else if (R.set()) x = bx + cw - R.of(cw) - k->w - k->mar[1]; else x = px + k->stillX + k->mar[3];
      if (T.set() && B.set() && s.margin[0].isAuto() && s.margin[2].isAuto()) y = by + T.of(ch) + (ch - T.of(ch) - B.of(ch) - k->h) / 2;
      else if (T.set()) y = by + T.of(ch) + k->mar[0]; else if (B.set()) y = by + ch - B.of(ch) - k->h - k->mar[2]; else y = py + k->stillY + k->mar[0];
      k->x = x; k->y = y;
    }
    absolutes(k);
  }
}

// How far it and what hangs on it reach, for the painter: what is not near the
// place to paint is passed over with everything inside.
void inks(Node* n) {
  const Style& s = *n->style; float x0 = 0, y0 = 0, x1 = n->w, y1 = n->h;
  if (s.rare) for (auto& q : s.rare->shadows) if (!q.inset) { float r = q.blur + q.spread; x0 = std::min(x0, q.x - r); y0 = std::min(y0, q.y - r); x1 = std::max(x1, n->w + q.x + r); y1 = std::max(y1, n->h + q.y + r); }
  if (s.outline > 0) { float r = s.outline + s.outlineOffset; x0 = std::min(x0, -r); y0 = std::min(y0, -r); x1 = std::max(x1, n->w + r); y1 = std::max(y1, n->h + r); }
  if (!s.clips() && !isReplaced(n)) { x1 = std::max(x1, n->fullW + s.border[3]); y1 = std::max(y1, n->fullH + s.border[0]); }
  if (s.display == Display::Inline && !n->decorated) { x0 = y0 = -1e6f; x1 = y1 = 1e6f; }
  for (auto& f : n->frags) if (f.node->tag == W_text) { float size = styleOf(f.node).size; y0 = std::min(y0, f.y - size * 1.2f); y1 = std::max(y1, f.y + size * .5f); }
  for (auto& kp : n->kids) {
    Node* k = kp.get(); if (k->tag == W_text || gone(k)) continue;
    inks(k);
    bool free = k->style->outOfFlow();
    if (k->style->position == Position::Fixed) { x0 = y0 = -1e6f; x1 = y1 = 1e6f; continue; }
    if (s.clips() && !(free && !s.positioned())) continue;
    float kx = k->x, ky = k->y; if (free) { Rect a = k->box(), b = n->box(); kx = a.x - b.x; ky = a.y - b.y; }
    if (k->style->position == Position::Sticky) y1 = std::max(y1, n->h);
    x0 = std::min(x0, kx + k->inkX0); y0 = std::min(y0, ky + k->inkY0); x1 = std::max(x1, kx + k->inkX1); y1 = std::max(y1, ky + k->inkY1);
  }
  n->inkX0 = x0 - 1; n->inkY0 = y0 - 1; n->inkX1 = x1 + 1; n->inkY1 = y1 + 1;
}
}

void shapeNode(Node* n) { InlineWide w; w.add(n); }

void layoutTree(Document& d) {
  doc = &d; Node* r = d.root.get();
  if (r->dirty || r->w != d.w || r->h != d.h) box(r, {d.w, d.h, d.w, d.h, false});
  r->x = r->y = 0;
  absolutes(r);
  inks(r);
}
