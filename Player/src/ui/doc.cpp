#include "ui/doc.h"
#include "ui/text.h"

void paintTree(Document& d, Surface s, const IRect& part);
std::function<PictureRef(const string& url)> Document::loadPicture;
static Document* ofNode(const Node* n) { return n ? n->document() : nullptr; }

Document::Document() {
  root = el("html"); body = el("body"); root->doc = this; root->append(body);
}
Document::~Document() { if (tipTimer_) loop::cancel(tipTimer_); root->drop(); root->doc = nullptr; }

int nodeState(const Node* n) {
  Document* d = ofNode(n); if (!d) return 0;
  int s = 0;
  if (d->hover && n->contains(d->hover.get())) s |= 1;
  if (d->active && n->contains(d->active.get())) s |= 2;
  if (d->focus.get() == n) { s |= 4; if (d->byKeys || edit::isText(n)) s |= 8; }
  return s;
}

void Document::wake() { if (!needs_) { needs_ = true; if (host) host->needFrame(); } }
void Document::invalidate() { all_ = true; wake(); }
static void everyStyle(Node* n) { n->styleDirty = n->kidsStyleDirty = true; n->shapedFor = nullptr; for (auto& k : n->kids) everyStyle(k.get()); }
void Document::restyle() { styler.forget(); everyStyle(root.get()); root->changedLayout(); invalidate(); }

static void everyLayout(Node* n) { n->dirty = true; n->leastW = n->mostW = -1; for (auto& t : n->tried) t.ask = Node::Ask(); for (auto& k : n->kids) everyLayout(k.get()); if (n->before) everyLayout(n->before.get()); if (n->after) everyLayout(n->after.get()); }
void Document::resize(int pw, int ph, float s) {
  float nw = pw / s, nh = ph / s;
  if (nw == w && nh == h && s == scale) return;
  bool grown = s != scale; w = nw; h = nh; scale = s;
  bool other = styler.windowChanged(w, h);
  if (other || grown) everyStyle(root.get());
  else { std::function<void(Node*)> mark = [&](Node* n) { if (n->style && n->style->usesWindow) n->changedStyle(); for (auto& k : n->kids) mark(k.get()); }; styler.forget(); mark(root.get()); }
  if (grown) { text::forgetImages(); everyLayout(root.get()); }
  root->changedLayout(); invalidate();
}

// Is the layout another one with the other style?
static bool sameLayout(const Style& a, const Style& b) {
  auto len4 = [](const Len* x, const Len* y) { for (int i = 0; i < 4; i++) if (!(x[i] == y[i])) return false; return true; };
  if (a.family != b.family || a.weight != b.weight || a.size != b.size || a.lineHeight != b.lineHeight || a.spacing != b.spacing || a.align != b.align || a.white != b.white || a.anywhere != b.anywhere || a.upper != b.upper) return false;
  if (a.display != b.display || a.position != b.position || a.ox != b.ox || a.oy != b.oy || a.floatRight != b.floatRight || a.ellipsis != b.ellipsis || a.clamp != b.clamp || a.middle != b.middle) return false;
  if (!len4(a.margin, b.margin) || !len4(a.padding, b.padding) || !len4(a.inset, b.inset)) return false;
  for (int i = 0; i < 4; i++) if (a.border[i] != b.border[i]) return false;
  if (!(a.w == b.w && a.h == b.h && a.minW == b.minW && a.minH == b.minH && a.maxW == b.maxW && a.maxH == b.maxH && a.basis == b.basis)) return false;
  if (a.column != b.column || a.wrap != b.wrap || a.grow != b.grow || a.shrink != b.shrink || a.items != b.items || a.self != b.self || a.content != b.content || a.justify != b.justify || a.justifyItems != b.justifyItems || a.rowGap != b.rowGap || a.colGap != b.colGap) return false;
  if (a.colStart != b.colStart || a.colEnd != b.colEnd || a.colSpan != b.colSpan || a.rowStart != b.rowStart || a.rowSpan != b.rowSpan || a.aspect != b.aspect || a.outline != b.outline) return false;
  if ((alphaOf(a.background) != 0) != (alphaOf(b.background) != 0) && a.display == Display::Inline) return false;
  size_t ca = a.rare ? a.rare->columns.size() : 0, cb = b.rare ? b.rare->columns.size() : 0;
  if (ca != cb || (ca && !(*a.rare == *b.rare))) return false;
  size_t sa = a.rare ? a.rare->shadows.size() : 0, sb = b.rare ? b.rare->shadows.size() : 0;
  return sa == sb || (sa && sb); // the painter's reach
}

static void synthetic(Document& d, Node* n, N& slot, Atom which) {
  Style* s = n->style && n->style->display != Display::None && n->tag != W_img && n->tag != W_input && n->tag != W_svg ? d.styler.of(n, n->style, which) : nullptr;
  size_t at = 0; bool there = (bool)slot;
  if (!s || s->display == Display::None) { if (there) { for (; at < n->kids.size(); at++) if (n->kids[at] == slot) { n->kids.erase(n->kids.begin() + at); break; } slot->parent = nullptr; slot = nullptr; n->changedLayout(); } if (s && --s->refs == 0) delete s; return; }
  if (!there) { slot = N(new Node(W_pseudo)); slot->parent = n; slot->styleDirty = slot->kidsStyleDirty = false; if (which == W_before) n->kids.insert(n->kids.begin(), slot); else n->kids.push_back(slot); n->changedLayout(); }
  else { // a page may have put its own before or behind it
    auto& k = n->kids; size_t want = which == W_before ? 0 : k.size() - 1; if (k.empty() || k[want] != slot) { k.erase(std::find(k.begin(), k.end(), slot)); if (which == W_before) k.insert(k.begin(), slot); else k.push_back(slot); n->changedLayout(); }
  }
  if (slot->style && slot->style != s && !sameLayout(*slot->style, *s)) slot->changedLayout();
  if (slot->style != s) {
    if (slot->style && s->rare && !s->rare->transitions.empty() && (slot->style->moveX != s->moveX || slot->style->moveY != s->moveY) && !d.styler.calm) { slot->moving.reset(new Node::Moving()); auto& m = *slot->moving; m.from = d.now; m.x0 = slot->style->moveX; m.y0 = slot->style->moveY; m.opacity0 = 1; m.bg0 = 0; m.opacity = m.bg = m.shadow = false; m.move = true; }
    const string& words = s->rare ? s->rare->content : string();
    if (words.empty() ? !slot->kids.empty() : slot->textContent() != words) slot->text(words);
    for (auto& k : slot->kids) k->shapedFor = nullptr;
    keepStyle(slot->style, s); slot->repaint = true;
  }
  if (--s->refs == 0) delete s;
}

void Document::styles(Node* n, Style* up, bool all) {
  if (n->tag == W_text || n->tag == W_pseudo) return;
  bool mine = all || n->styleDirty; bool inherits = false;
  if (mine) {
    n->styleDirty = false; n->stateTested = 0; n->siblingTested = false; n->hasTested = false;
    Style* s = styler.of(n, up); Style* old = n->style;
    if (s != old) {
      bool first = !old;
      if (first || !sameLayout(*old, *s)) n->changedLayout();
      if (!first && old->display != s->display && n->parent) n->parent->changedLayout();
      if (!first && s->rare && !s->rare->transitions.empty() && !styler.calm && old->display != Display::None) {
        bool o = old->opacity != s->opacity, m = old->moveX != s->moveX || old->moveY != s->moveY || old->moveYp != s->moveYp || old->moveXp != s->moveXp, b = old->background != s->background; static const vector<Shadow> none; const auto& s0 = old->rare ? old->rare->shadows : none; bool sh = s0.size() != s->rare->shadows.size() || (!s0.empty() && (s0[0].color != s->rare->shadows[0].color || s0[0].blur != s->rare->shadows[0].blur));
        if (o || m || b || sh) { auto q = std::make_unique<Node::Moving>(); q->from = now; q->opacity0 = old->opacity; q->x0 = old->moveX + old->moveXp * n->w; q->y0 = old->moveY + old->moveYp * n->h; q->bg0 = old->background; q->opacity = o; q->move = m; q->bg = b; q->shadow = sh; if (sh) q->shadow0 = s0; n->moving = std::move(q); }
      }
      keepStyle(n->style, s); n->repaint = true; inherits = true;
      if (s->rare && !s->rare->anim.name) n->animFrom = 0;
      if (n->tag == W_svg || s->display != Display::None) {}
    }
    if (--s->refs == 0) delete s;
    synthetic(*this, n, n->before, W_before); synthetic(*this, n, n->after, W_after);
  }
  if (n->style && n->style->display == Display::None && !n->kidsStyleDirty && !inherits) return;
  if (mine || inherits || n->kidsStyleDirty) {
    bool kidsAll = all || inherits; n->kidsStyleDirty = false;
    if (n->style && n->style->display == Display::None) { n->kidsStyleDirty = true; return; } // when it shows
    for (size_t i = 0; i < n->kids.size(); i++) { Node* k = n->kids[i].get(); if (k->tag == W_text) { if (inherits) k->repaint = true; continue; } if (kidsAll || k->styleDirty || k->kidsStyleDirty) styles(k, n->style, kidsAll); }
  }
}

struct SizeWatch { Node* n; float w, h; };
extern vector<SizeWatch> sizeWatches;
void Document::update() {
  for (int i = 0; i < 4; i++) { if (!root->styleDirty && !root->kidsStyleDirty) break; styles(root.get(), nullptr, root->styleDirty); }
  if (root->dirty) layoutTree(*this);
  // Those that watch their own size: what they change is laid out as well.
  if (telling_ || sizeWatches.empty()) return;
  telling_ = true;
  for (int round = 0; round < 3; round++) {
    vector<N> tell;
    for (auto& s : sizeWatches) if ((s.w != s.n->w || s.h != s.n->h) && s.n->document() == this) { s.w = s.n->w; s.h = s.n->h; tell.push_back(N(s.n)); }
    if (tell.empty()) break;
    for (auto& n : tell) { Event e{Ev::Resize}; fire(n.get(), e, false); }
    update();
  }
  telling_ = false;
}

// What moved, grew or looks different since it was painted.
extern float stickyPush(const Node* n);

static void add(vector<IRect>& out, IRect r, const IRect& all) {
  r = r.cut(all); if (r.empty()) return;
  for (auto& o : out) { if (o.holds(r)) return; IRect u = o.with(r); double a = (double)u.w() * u.h(), b = (double)o.w() * o.h() + (double)r.w() * r.h(); if (a <= b * 1.3 + 4000) { o = u; return; } }
  if (out.size() >= 6) { for (auto& o : out) { o = o.with(r); } IRect u = out[0]; for (auto& o : out) u = u.with(o); out = {u}; return; }
  out.push_back(r);
}

void Document::damage(vector<IRect>& out) {
  IRect whole{0, 0, (int)roundf(w * scale), (int)roundf(h * scale)};
  std::function<void(Node*, float, float, float, float, IRect, IRect, bool)> walk = [&](Node* n, float x, float y, float ax, float ay, IRect clip, IRect aclip, bool gone) {
    const Style* s = n->style; if (!s) return;
    if (s->moves() && !n->moving) { x += s->moveX + s->moveXp * n->w; y += s->moveY + s->moveYp * n->h; }
    bool line = s->display == Display::Inline && !n->decorated && !n->picture && n->tag != W_svg;
    IRect now{0, 0, 0, 0};
    if (!gone && !line) {
      float x0 = 0, y0 = 0, x1 = n->w, y1 = n->h;
      if (s->rare) for (auto& q : s->rare->shadows) if (!q.inset) { float r = q.blur + q.spread; x0 = std::min(x0, q.x - r); y0 = std::min(y0, q.y - r); x1 = std::max(x1, n->w + q.x + r); y1 = std::max(y1, n->h + q.y + r); }
      if (s->outline > 0) { float r = s->outline + s->outlineOffset; x0 = std::min(x0, -r); y0 = std::min(y0, -r); x1 = std::max(x1, n->w + r); y1 = std::max(y1, n->h + r); }
      for (auto& f : n->frags) if (f.node->tag == W_text) { float z = f.node->parent && f.node->parent->style ? f.node->parent->style->size : 16; x0 = std::min(x0, f.x - 2); x1 = std::max(x1, f.x + f.w + 18); y0 = std::min(y0, f.y - z * 1.2f); y1 = std::max(y1, f.y + z * .5f); }
      now = IRect{(int)floorf((x + x0) * scale) - 1, (int)floorf((y + y0) * scale) - 1, (int)ceilf((x + x1) * scale) + 1, (int)ceilf((y + y1) * scale) + 1}.cut(clip);
      if (n->moving || (s->rare && s->rare->anim.name)) n->repaint = true;
    }
    bool other = n->repaint || n->look != n->seenLook || x != n->seenX || y != n->seenY || now.x0 != n->seen.x0 || now.y0 != n->seen.y0 || now.x1 != n->seen.x1 || now.y1 != n->seen.y1;
    if (gone && n->seen.empty() && !n->shown) return;
    if (other) {
      IRect a = n->seen, b = now;
      if (n->moving && !gone) { IRect m{(int)floorf((x + std::min(0.f, std::min(n->moving->x0, 0.f) - 2)) * scale) - 2, (int)floorf((y + std::min(n->moving->y0, 0.f)) * scale) - 2, (int)ceilf((x + n->w + std::max(0.f, n->moving->x0)) * scale) + 2, (int)ceilf((y + n->h + std::max(0.f, n->moving->y0)) * scale) + 2}; b = b.with(m.cut(whole)); if (s->opacity < 1 || n->moving->opacity || n->moving->move) { IRect ink{(int)floorf((x + std::max(-4000.f, n->inkX0)) * scale) - 2, (int)floorf((y + std::max(-4000.f, n->inkY0)) * scale) - 2, (int)ceilf((x + std::min(4000.f, n->inkX1)) * scale) + 2, (int)ceilf((y + std::min(4000.f, n->inkY1)) * scale) + 2}; b = b.with(ink.cut(whole)); } }
      else if (s->opacity < 1 && !gone) { IRect ink{(int)floorf((x + std::max(-4000.f, n->inkX0)) * scale), (int)floorf((y + std::max(-4000.f, n->inkY0)) * scale), (int)ceilf((x + std::min(4000.f, n->inkX1)) * scale), (int)ceilf((y + std::min(4000.f, n->inkY1)) * scale)}; b = b.with(ink.cut(clip)); }
      add(out, a, whole); add(out, b, whole);
      n->seen = now; n->seenLook = n->look; n->seenX = x; n->seenY = y; n->repaint = false;
    }
    if (!gone && (n->barX || n->barY || n->seenBars)) { // what is inside grew: the handles are others
      u32 bars = 0; if (n->barX || n->barY) { float f[] = {n->scrollX, n->scrollY, n->fullW, n->fullH, n->w, n->h, float(n->barX + 2 * n->barY)}; bars = 2166136261u; for (u8* p = (u8*)f; p < (u8*)(f + 7); p++) bars = (bars ^ *p) * 16777619u; bars |= 1; }
      if (bars != n->seenBars) { n->seenBars = bars; add(out, IRect{(int)floorf((x + n->w - BAR - 2) * scale), now.y0, now.x1, now.y1}.cut(now), whole); add(out, IRect{now.x0, (int)floorf((y + n->h - BAR - 2) * scale), now.x1, now.y1}.cut(now), whole); }
    }
    n->shown = !gone;
    IRect in = clip; if (s->clips()) in = clip.cut(IRect{(int)floorf(x * scale), (int)floorf(y * scale), (int)ceilf((x + n->w) * scale), (int)ceilf((y + n->h) * scale)});
    float sx = x - n->scrollX, sy = y - n->scrollY; IRect ac = aclip; if (s->positioned() || s->moves() || !n->parent) { ax = sx; ay = sy; ac = in; }
    for (auto& kp : n->kids) {
      Node* k = kp.get();
      if (k->tag == W_text) { if (k->repaint) { k->repaint = false; if (!k->frags.empty() || k->parent) { Node* b = k->parent; while (b && b->parent && b->style && b->style->display == Display::Inline && !b->decorated) b = b->parent; if (b) { IRect r{(int)floorf((x - 2) * scale), (int)floorf((y - 2) * scale), (int)ceilf((x + n->w + 2) * scale), (int)ceilf((y + n->h + 2) * scale)}; if (!gone) add(out, b == n ? r.cut(clip) : b->seen, whole); } } } else if (k->look != k->seenLook || (!k->frags.empty() && (sx + k->x != k->seenX || sy + k->y != k->seenY))) { IRect r = IRect{(int)floorf((sx + k->x - 2) * scale), (int)floorf((sy + k->y - 2) * scale), (int)ceilf((sx + k->x + k->w + 18) * scale), (int)ceilf((sy + k->y + k->h + 2) * scale)}.cut(in); add(out, k->seen, whole); add(out, r, whole); k->seen = r; k->seenLook = k->look; k->seenX = sx + k->x; k->seenY = sy + k->y; } continue; }
      if (!k->style) continue;
      bool off = gone || k->style->display == Display::None;
      if (k->style->position == Position::Fixed) walk(k, k->x, k->y, ax, ay, whole, whole, off);
      else if (k->style->position == Position::Absolute) walk(k, ax + k->x, ay + k->y, ax, ay, ac, ac, off);
      else walk(k, sx + k->x, sy + k->y + stickyPush(k), ax, ay, in, ac, off);
    }
  };
  walk(root.get(), 0, 0, 0, 0, whole, whole, false);
}


vector<IRect> Document::frame(Surface s) {
  now = ticksMs(); animating = false; needs_ = false;
  update();
  vector<IRect> out;
  IRect whole{0, 0, std::min(s.w, (int)roundf(w * scale)), std::min(s.h, (int)roundf(h * scale))};
  if (all_) { lost_.clear(); vector<IRect> skip; damage(skip); out = {whole}; all_ = false; }
  else { for (auto& r : lost_) add(out, r, whole); lost_.clear(); damage(out); }
  for (auto& r : out) paintTree(*this, s, r);
  Node* f = focus.get();
  if (f && !f->style) { N keep(f); setFocus(nullptr, false); } // what is not shown any more does not have the keyboard
  else if (f && edit::isText(f) && host && host->focused()) host->caretAt(caret(f));
  return out;
}
void Document::paintAll(Surface s) { now = ticksMs(); update(); vector<IRect> skip; damage(skip); paintTree(*this, s, {0, 0, s.w, s.h}); all_ = false; }

void Document::forget(Node* n) {
  if (!n->seen.empty()) lost_.push_back(n->seen);
  n->seen = IRect(); n->shown = false; n->repaint = true;
  if (lost_.size() > 200) { IRect u; for (auto& r : lost_) u = u.with(r); lost_ = {u}; }
  if (hover && hover.get() == n) hover = n->parent && !n->parent->gone ? N(n->parent) : N();
  if (active.get() == n) active = nullptr;
  if (focus.get() == n) { focus = nullptr; composed.clear(); }
  if (mark.block == n) mark = Mark();
  if (dragScroll_ == n) dragScroll_ = nullptr;
  if (popupOwner.get() == n) closePopup();
}
void Document::pictureReady(const PictureRef& p) {
  auto mine = [&](Node* n) { if (n->style && n->style->rare) for (auto* list : {&n->style->rare->layers, &n->style->rare->mask}) for (auto& l : *list) if (l.picture == p) n->repaint = true; };
  std::function<void(Node*)> walk = [&](Node* n) {
    if (n->picture == p) { n->changedLayout(); n->repaint = true; Event e{p->failed ? Ev::Error : Ev::Load}; N keep(n); fire(n, e, false); }
    for (N* q : {&n->before, &n->after}) if (*q) mine(q->get());
    mine(n);
    for (size_t i = 0; i < n->kids.size(); i++) walk(n->kids[i].get());
  };
  walk(root.get());
  wake();
}

// --- who is under the mouse --------------------------------------------------------------------------

Node* Document::hit(float X, float Y) {
  struct Late { Node* n; float x, y, ax, ay; bool clip, aclip; int z; };
  Node* best = nullptr;
  // In the order of painting; the last one that is there counts.
  std::function<void(Node*, float, float, float, float, bool, bool, vector<Late>&)> walk;
  std::function<void(vector<Late>&)> lates = [&](vector<Late>& l) {
    std::stable_sort(l.begin(), l.end(), [](auto& a, auto& b) { return a.z < b.z; });
    for (size_t i = 0; i < l.size(); i++) {
      Late t = l[i]; vector<Late> more; walk(t.n, t.x, t.y, t.ax, t.ay, t.clip, t.aclip, more);
      if (more.empty()) continue;
      const Style& s = *t.n->style; if (!s.zAuto || s.opacity < 1 || s.position == Position::Fixed || s.position == Position::Sticky || s.moves()) { lates(more); continue; }
      size_t at = i + 1; for (auto& m : more) { if (m.z <= 0) l.insert(l.begin() + at++, m); else { size_t j = at; while (j < l.size() && l[j].z <= m.z) j++; l.insert(l.begin() + j, m); } }
    }
  };
  walk = [&](Node* n, float x, float y, float ax, float ay, bool in, bool ain, vector<Late>& l) {
    const Style& s = *n->style;
    if (s.moves()) { x += s.moveX + s.moveXp * n->w; y += s.moveY + s.moveYp * n->h; }
    if (X < x + n->inkX0 || Y < y + n->inkY0 || X > x + n->inkX1 || Y > y + n->inkY1) return;
    bool here = X >= x && Y >= y && X < x + n->w && Y < y + n->h, can = !s.noPointer && !s.hidden;
    bool line = s.display == Display::Inline && !n->decorated && !n->picture && n->tag != W_svg;
    if (in && here && can && !line) best = n;
    bool kin = in && (!s.clips() || here);
    if (s.clips() && here && ((n->barY && X >= x + n->w - s.border[1] - BAR) || (n->barX && Y >= y + n->h - s.border[2] - BAR))) return; // on its scroll bar
    float sx = x - n->scrollX, sy = y - n->scrollY; if (s.positioned() || s.moves() || !n->parent) { ax = sx; ay = sy; ain = kin; }
    if (kin && !n->frags.empty()) for (auto& f : n->frags) if (f.node->tag == W_text && f.node->parent && f.node->parent != n && f.node->parent->style) { float z = f.node->parent->style->size; if (X >= sx + f.x && X < sx + f.x + f.w && Y >= sy + f.y - z * 1.05f && Y < sy + f.y + z * .35f && !f.node->parent->style->noPointer) best = f.node->parent; }
    for (auto& kp : n->kids) {
      Node* k = kp.get(); if (k->tag == W_text || !k->style || k->style->display == Display::None) continue;
      const Style& t = *k->style; int z = t.zAuto ? 0 : t.z;
      if (t.position == Position::Fixed) l.push_back({k, k->x, k->y, ax, ay, true, true, z});
      else if (t.position == Position::Absolute) l.push_back({k, ax + k->x, ay + k->y, ax, ay, ain, ain, z});
      else { float cx = sx + k->x, cy = sy + k->y + stickyPush(k); if (t.positioned() || t.opacity < 1 || t.moves()) l.push_back({k, cx, cy, ax, ay, kin, ain, z}); else walk(k, cx, cy, ax, ay, kin, ain, l); }
    }
  };
  if (!root->style) return nullptr;
  vector<Late> l; walk(root.get(), 0, 0, 0, 0, true, true, l); lates(l);
  while (best && best->tag == W_pseudo) best = best->parent;
  return best;
}

bool Document::fire(Node* n, Event& e, bool bubbles) {
  if (!n) return true;
  e.target = n; vector<N> path; for (Node* p = n; p; p = bubbles ? p->parent : nullptr) path.push_back(N(p));
  for (auto& p : path) {
    if (p->disabled && (e.type == Ev::Click || e.type == Ev::MouseDown || e.type == Ev::MouseUp)) { e.stopped = true; break; }
    vector<std::shared_ptr<Handler>> run; for (auto& h : p->handlers) if (h.first == e.type) run.push_back(h.second);
    e.at = p.get();
    for (auto& h : run) { (*h)(e); }
    if (e.stopped) break;
  }
  return !e.prevented;
}
bool Document::fire(Node* n, Ev type) { Event e{type}; return fire(n, e, type != Ev::Enter && type != Ev::Leave && type != Ev::Focus && type != Ev::Blur && type != Ev::Scroll); }

static void hoverStyles(Node* from, Node* until, int bit) { for (Node* n = from; n && n != until; n = n->parent) if (n->stateTested & bit) { n->changedStyle(); n->kidsStyleDirty = true; for (auto& k : n->kids) { std::function<void(Node*)> all = [&](Node* m) { if (m->tag == W_text) return; m->styleDirty = true; m->kidsStyleDirty = true; for (auto& q : m->kids) all(q.get()); }; all(k.get()); } } }
static Node* common(Node* a, Node* b) { for (; a; a = a->parent) if (a->contains(b)) return a; return nullptr; }

void Document::over(Node* n) {
  Node* old = hover.get(); if (old == n) return;
  N was = hover, is(n); Node* shared = old && n ? common(old, n) : nullptr;
  hover = is;
  hoverStyles(old, shared, 1); hoverStyles(n, shared, 1);
  vector<N> leave, enter; for (Node* p = old; p && p != shared; p = p->parent) leave.push_back(N(p)); for (Node* p = n; p && p != shared; p = p->parent) enter.push_back(N(p));
  for (auto& p : leave) if (p->handles(Ev::Leave)) { Event e{Ev::Leave}; fire(p.get(), e, false); }
  for (auto i = enter.rbegin(); i != enter.rend(); ++i) if ((*i)->handles(Ev::Enter)) { Event e{Ev::Enter}; fire(i->get(), e, false); }
  // the small text that explains a button
  if (tip_) { tip_->remove(); tip_ = nullptr; }
  if (tipTimer_) { loop::cancel(tipTimer_); tipTimer_ = 0; }
  for (Node* p = n; p; p = p->parent) if (auto* t = p->attrOf(W_title)) { if (!t->empty()) { N at(p); tipTimer_ = loop::after(500, [this, at] { tipTimer_ = 0; tipFor(at.get()); }); } break; }
}
void Document::tipFor(Node* n) {
  if (!hover || !n->contains(hover.get()) || popup_) return;
  tip_ = el("div", "native-tip", n->get("title")); body->append(tip_); update();
  float x = std::min(mx_ + 1, w - tip_->w - 2), y = my_ + 20; if (y + tip_->h > h) y = my_ - tip_->h - 4;
  tip_->css("left", fmt("%.0fpx", std::max(0.f, x))); tip_->css("top", fmt("%.0fpx", y));
}

static Cursor cursorFor(Node* n) {
  for (Node* p = n; p; p = p->parent) if (p->style) { if (p->disabled) return Cursor::Default; return p->style->cursor != Cursor::Auto ? p->style->cursor : Cursor::Auto; }
  return Cursor::Auto;
}

bool Document::barAt(Node* n, float x, float y, bool& across, Rect& thumb, Rect& track) {
  for (int a = 0; a < 2; a++) { if (!(a ? n->barX : n->barY)) continue; thumb = barOf(n, a == 1, &track); if (track.has(x, y)) { across = a == 1; return true; } }
  return false;
}
// The words of a block in one row, as the painter counts them.
static size_t wordAt(Node* b, float x, float y) {
  Rect r = b->box(); x -= r.x - b->scrollX; y -= r.y - b->scrollY; size_t at = 0, best = 0; float off = 1e9f;
  for (auto& f : b->frags) { if (f.node->tag != W_text) { at++; continue; } float z = f.node->parent->style->size, dy = y < f.y - z * 1.1f ? f.y - z * 1.1f - y : y > f.y + z * .4f ? y - f.y - z * .4f : 0; if (dy * 1000 < off) { size_t k = f.from + text::letterAt(f.node->glyphs.data() + f.from, f.to - f.from, x - f.x); off = dy * 1000; best = at + (k - f.from); } at += f.to - f.from; }
  return best;
}
string Document::selectedText() {
  if (focus && focus->edit && focus->edit->caret != focus->edit->mark) return edit::selected(focus.get());
  if (!mark.block || mark.from == mark.to) return "";
  string out; size_t at = 0, a = std::min(mark.from, mark.to), b = std::max(mark.from, mark.to); float line = -1; Node* last = nullptr;
  for (auto& f : mark.block->frags) {
    if (f.node->tag != W_text) { at++; continue; }
    for (u32 k = f.from; k < f.to; k++, at++) if (at >= a && at < b && f.node->glyphs[k].letter) { if (line >= 0 && line != f.y && !out.empty() && out.back() != ' ') out += last == f.node && k && f.node->glyphs[k - 1].kind == 2 ? '\n' : ' '; line = f.y; last = f.node; putLetter(out, f.node->glyphs[k].letter); }
  }
  return trim(out);
}

void Document::mouseMove(float x, float y, Mods m) {
  mx_ = x; my_ = y; if (dirty()) update();
  if (onPointer) onPointer();
  if (dragScroll_) { Node* n = dragScroll_; Rect t; Rect h = barOf(n, dragAcross_, &t); float room = (dragAcross_ ? t.w - h.w : t.h - h.h) - 2 * BAR_END, all = dragAcross_ ? n->fullW - n->viewW() : n->fullH - n->viewH(), move = (dragAcross_ ? x : y) - dragFrom_; if (room > 0) { float to = dragAt_ + move * all / room; n->scrollTo(dragAcross_ ? to : n->scrollX, dragAcross_ ? n->scrollY : to); } return; }
  if (active && active->tag == W_input && active->get("type") == "range") { sliderTo(active.get(), x, false); return; }
  if (selecting_ && focus && focus->edit) { edit::moveTo(focus.get(), editAt(focus.get(), x, y), true); return; }
  if (selecting_ && mark.block) { mark.to = wordAt(mark.block, x, y); mark.block->changedPaint(); return; }
  Node* n = hit(x, y); N keep(n); over(n);
  Event e{Ev::MouseMove}; e.x = x; e.y = y; e.ctrl = m.ctrl; e.shift = m.shift; e.alt = m.alt; fire(active ? active.get() : n, e);
  if (host) { bool a; Rect r, t; Node* sc = n; while (sc && !(sc->barX || sc->barY)) sc = sc->parent; Cursor c = sc && barAt(sc, x, y, a, r, t) ? Cursor::Default : cursorFor(active ? active.get() : hover.get()); if (c == Cursor::Auto) { c = Cursor::Default; if (n && !n->frags.empty() && n->style && n->style->selectable) c = Cursor::Text; } host->setCursor(c); }
}
void Document::mouseLeave() { mx_ = my_ = -1; if (!active) over(nullptr); }

void Document::mouseDown(float x, float y, int button, int clicks, Mods m) {
  if (dirty()) update();
  mx_ = x; my_ = y; if (onPointer) onPointer();
  if (tip_) { tip_->remove(); tip_ = nullptr; } if (tipTimer_) { loop::cancel(tipTimer_); tipTimer_ = 0; }
  Node* n = hit(x, y); N keep(n); over(n);
  if (popup_ && (!n || !popup_->contains(n))) { bool own = popupOwner && n && popupOwner->contains(n); closePopup(); if (own) return; if (dirty()) update(); n = hit(x, y); keep = N(n); }
  if (!n) return;
  for (Node* s = n; s; s = s->parent) { // a scroll bar
    if (!s->barX && !s->barY) continue; bool a; Rect th, tr;
    if (!barAt(s, x, y, a, th, tr)) { if (s->style->clips()) break; continue; }
    if (button != 0) return;
    float p = a ? x : y, from = a ? th.x : th.y, len = a ? th.w : th.h, t0 = a ? tr.x : tr.y, tl = a ? tr.w : tr.h, step = 40, page = (a ? s->viewW() : s->viewH()) * .875f, move = 0;
    if (p >= from && p < from + len) { dragScroll_ = s; dragAcross_ = a; dragFrom_ = p; dragAt_ = a ? s->scrollX : s->scrollY; active = N(s); s->changedPaint(); return; }
    if (p < t0 + BAR_END) move = -step; else if (p > t0 + tl - BAR_END) move = step; else move = p < from ? -page : page;
    s->scrollTo(s->scrollX + (a ? move : 0), s->scrollY + (a ? 0 : move)); return;
  }
  Node* old = active.get(); if (button == 0) { active = keep; hoverStyles(n, old, 2); }
  Event e{Ev::MouseDown}; e.x = x; e.y = y; e.button = button; e.clicks = clicks; e.ctrl = m.ctrl; e.shift = m.shift; e.alt = m.alt;
  bool go = fire(n, e);
  if (button != 0 || !go) return;
  // what it makes the focus
  Node* f = n; while (f && !(f->tag == W_input || f->tag == W_textarea || f->tag == W_select || f->tag == W_button || (f->tag == W_a) || f->attrOf(atom("tabindex")))) f = f->parent;
  if (f && f->disabled) f = nullptr;
  for (Node* l = n; l && !f; l = l->parent) if (l->tag == W_label) { f = nullptr; break; }
  setFocus(f, false);
  if (mark.block) { mark.block->changedPaint(); mark = Mark(); }
  if (f && f->edit && edit::isText(f)) {
    size_t at = editAt(f, x, y); blinkFrom = ticksMs();
    if (clicks == 2 || clicks == 3) { const string& v = f->edit->value; size_t a = at, b = at; if (clicks == 3 && !edit::multiline(f)) { a = 0; b = v.size(); } else { auto wordy = [&](size_t i) { u8 c = (u8)v[i]; return clicks == 3 ? c != '\n' : isalnum(c) || c == '_' || c > 127; }; while (a > 0 && wordy(a - 1)) a--; while (b < v.size() && wordy(b)) b++; } edit::moveTo(f, a, false); edit::moveTo(f, b, true); }
    else { edit::moveTo(f, at, m.shift); selecting_ = true; }
  } else if (f && f->tag == W_input && f->get("type") == "range") sliderTo(f, x, false);
  else if (f && f->tag == W_select) openSelect(f);
  else if (!f) { Node* b = n; while (b && b->frags.empty()) b = b->parent; if (b && b->style && b->style->selectable) { mark.block = b; mark.from = mark.to = wordAt(b, x, y); if (clicks >= 2 || b->style->selectAll) { mark.from = 0; mark.to = 0; for (auto& q : b->frags) mark.to += q.node->tag == W_text ? q.to - q.from : 1; } else selecting_ = true; b->changedPaint(); } }
}

static void unfold(Node* summary) { Node* d = summary->parent; if (!d || d->tag != W_details) return; if (d->attrOf(W_open)) d->unattr("open"); else d->attr("open"); }
void Document::mouseUp(float x, float y, int button, Mods m) {
  if (dirty()) update();
  if (dragScroll_) { dragScroll_->changedPaint(); dragScroll_ = nullptr; active = nullptr; return; }
  selecting_ = false;
  Node* n = hit(x, y); N keep(n), was = active;
  if (button == 0) { active = nullptr; if (was) hoverStyles(was.get(), nullptr, 2); if (was && was->tag == W_input && was->get("type") == "range") { sliderTo(was.get(), x, true); return; } }
  Event e{Ev::MouseUp}; e.x = x; e.y = y; e.button = button; e.ctrl = m.ctrl; e.shift = m.shift; e.alt = m.alt; fire(was ? was.get() : n, e);
  if (button == 2 && n) { Event q{Ev::Menu}; q.x = x; q.y = y; q.button = 2; if (fire(n, q)) { Node* f = n; while (f && !edit::isText(f) && !(f->style && f->style->selectable && !f->frags.empty())) f = f->parent; if (f) { if (edit::isText(f) && focus.get() != f) setFocus(f, false); editMenu(f, x, y); } } return; }
  if (button == 1 && n) { Event q{Ev::Click}; q.button = 1; q.x = x; q.y = y; q.ctrl = true; return; }
  if (button != 0 || !was || !n) return;
  Node* c = common(was.get(), n); if (!c) return;
  Event q{Ev::Click}; q.x = x; q.y = y; q.ctrl = m.ctrl; q.shift = m.shift; q.alt = m.alt;
  N at(c); bool go = fire(c, q);
  if (!go) return;
  // what a click does by itself
  for (Node* p = at.get(); p; p = p->parent) {
    if (p->disabled) return;
    if (p->tag == W_input) { string t = p->get("type"); if (t == "color") { openColors(p); return; } if (t == "checkbox") { p->setChecked(!p->checked); Event z{Ev::Change}; fire(p, z); } else if (t == "radio") { if (!p->checked) { string name = p->get("name"); Node* top = p; while (top->parent && top->tag != W_form) top = top->parent; for (auto& r : top->qa("input")) if (r.get() != p && r->get("type") == "radio" && r->get("name") == name) r->setChecked(false); p->setChecked(true); Event z{Ev::Change}; fire(p, z); } } return; }
    if (p->tag == W_label) { N in = p->q("input, select, textarea, button"); if (in && !in->contains(at.get()) && !in->disabled) { string t = in->get("type"); if (t == "checkbox" || t == "radio" || t == "color") clickOn(in.get()); else { setFocus(in.get(), false); } } return; }
    if (p->tag == W_button) { if (p->get("type") != "button") for (Node* f = p->parent; f; f = f->parent) if (f->tag == W_form) { Event z{Ev::Submit}; fire(f, z); break; } return; }
    if (p->tag == W_summary) { unfold(p); return; }
    if (p->tag == W_a) return;
  }
}
void Document::clickOn(Node* n) {
  N keep(n); if (n->disabled) return;
  Event e{Ev::Click}; Rect b = n->box(); e.x = b.x + b.w / 2; e.y = b.y + b.h / 2;
  if (!fire(n, e)) return;
  if (n->tag == W_input) { string t = n->get("type"); if (t == "color") { openColors(n); return; } if (t == "checkbox") { n->setChecked(!n->checked); Event z{Ev::Change}; fire(n, z); } else if (t == "radio" && !n->checked) { string name = n->get("name"); Node* top = n; while (top->parent && top->tag != W_form) top = top->parent; for (auto& r : top->qa("input")) if (r.get() != n && r->get("type") == "radio" && r->get("name") == name) r->setChecked(false); n->setChecked(true); Event z{Ev::Change}; fire(n, z); } }
  else if (n->tag == W_button && n->get("type") != "button") { for (Node* f = n->parent; f; f = f->parent) if (f->tag == W_form) { Event z{Ev::Submit}; fire(f, z); break; } }
  else if (n->tag == W_select) openSelect(n);
  else if (n->tag == W_summary) unfold(n);
}

void Document::wheel(float x, float y, float dx, float dy, Mods m) {
  if (dirty()) update();
  Node* n = hit(x, y); N keep(n); if (!n) return;
  if (popup_ && !popup_->contains(n)) closePopup();
  Event e{Ev::Wheel}; e.x = x; e.y = y; e.dx = dx; e.dy = dy; e.ctrl = m.ctrl; e.shift = m.shift; if (!fire(n, e)) return;
  if (m.shift && !dx) { dx = dy; dy = 0; }
  for (Node* p = n; p; p = p->parent) {
    if (!p->style || p->tag == W_text) continue;
    bool canY = p->style->oy == Overflow::Auto || p->tag == W_textarea, canX = p->style->ox == Overflow::Auto;
    float my = p->fullH - p->viewH(), mx = p->fullW - p->viewW();
    if (dy && canY && my > .5f) { float to = std::max(0.f, std::min(my, p->scrollY + dy)); if (to != p->scrollY) { p->scrollTo(p->scrollX, to); mouseMove(x, y, m); return; } if (p->style->outOfFlow()) return; }
    if (dx && canX && mx > .5f) { float to = std::max(0.f, std::min(mx, p->scrollX + dx)); if (to != p->scrollX) { p->scrollTo(to, p->scrollY); mouseMove(x, y, m); return; } }
  }
}

void Document::sliderTo(Node* n, float x, bool done) {
  Rect b = n->box(); float lo = (float)toNumber(n->get("min"), 0), hi = (float)toNumber(n->get("max"), 100), step = (float)toNumber(n->get("step"), 1), at = b.w > 16 ? (x - b.x - 8) / (b.w - 16) : 0; at = std::max(0.f, std::min(1.f, at));
  double v = lo + at * (hi - lo); if (step > 0) v = lo + std::round((v - lo) / step) * step; v = std::min<double>(hi, std::max<double>(lo, v)); v = std::round(v * 10000) / 10000;
  string s = str(v); bool other = s != n->value(); N keep(n); n->setValue(s);
  if (other) { Event e{Ev::Input}; fire(n, e); } if (done) { Event e{Ev::Change}; fire(n, e); }
}

// --- the focus ------------------------------------------------------------------------------------------

void Document::setFocus(Node* n, bool keys) {
  if (focus.get() == n) { if (byKeys != keys) { byKeys = keys; if (n) n->changedStyle(); } return; }
  N was = focus, is(n); focus = is; byKeys = keys; composed.clear(); blinkFrom = ticksMs();
  for (Node* q : {was.get(), n}) if (q) { q->changedStyle(); q->changedPaint(); for (Node* p = q->parent; p; p = p->parent) if (p->hasTested) p->changedStyle(); }
  if (was) { if (was->edit && was->edit->value != was->edit->before && edit::isText(was.get())) { Event e{Ev::Change}; fire(was.get(), e); } Event e{Ev::Blur}; fire(was.get(), e, false); }
  if (is && focus == is) { if (is->edit) is->edit->before = is->edit->value; Event e{Ev::Focus}; fire(is.get(), e, false); }
  if (onFocus && focus) onFocus(focus.get());
}
void Document::windowFocus(bool) { if (focus) focus->changedPaint(); }

static bool canFocus(Node* n) {
  if (n->disabled || !n->style || n->style->display == Display::None || n->style->hidden) return false;
  auto* t = n->attrOf(atom("tabindex")); if (t) return toInt(*t) >= 0;
  return n->tag == W_button || n->tag == W_input || n->tag == W_select || n->tag == W_textarea || n->tag == W_a || n->tag == W_summary;
}
vector<Node*> Document::focusable(Node* in) {
  vector<Node*> out; std::function<void(Node*)> walk = [&](Node* n) { if (n->tag == W_text || !n->style || n->style->display == Display::None) return; if (canFocus(n)) out.push_back(n); for (auto& k : n->kids) walk(k.get()); };
  walk(in ? in : root.get()); return out;
}
bool Document::moveFocus(bool back) {
  if (dirty()) update();
  Node* in = nullptr; { vector<N> dialogs = body->qa(".modal-backdrop"); for (auto& q : dialogs) if (q->visible()) in = q.get(); }
  auto all = focusable(in); if (all.empty()) return false;
  auto at = std::find(all.begin(), all.end(), focus.get()); size_t i;
  if (at == all.end()) i = back ? all.size() - 1 : 0; else i = back ? (at == all.begin() ? all.size() - 1 : at - all.begin() - 1) : (at + 1 == all.end() ? 0 : at - all.begin() + 1);
  Node* n = all[i]; setFocus(n, true); n->scrollIntoView(); if (n->edit && !edit::multiline(n)) n->select();
  return true;
}

bool Document::key(const string& k, Mods m) {
  if (dirty()) update();
  if (onKeys && !(k == "Control" || k == "Shift" || k == "Alt")) onKeys();
  if (popup_) {
    if (k == "Escape" || k == "Tab") { closePopup(); return true; }
    if (focus && popup_->contains(focus.get())) { if (k == "Enter") { closePopup(); return true; } return editKey(focus.get(), k, m); }
    auto items = popup_->qa(".native-item"); int at = -1; for (size_t i = 0; i < items.size(); i++) if (items[i]->hasClass("on")) at = (int)i;
    if (k == "ArrowDown" || k == "ArrowUp" || k == "Home" || k == "End") { int n = (int)items.size(); if (!n) return true; int to = k == "Home" ? 0 : k == "End" ? n - 1 : at < 0 ? 0 : std::max(0, std::min(n - 1, at + (k == "ArrowDown" ? 1 : -1))); for (int i = 0; i < n; i++) items[i]->toggle("on", i == to); items[to]->scrollIntoView(); return true; }
    if (k == "Enter" || k == " ") { if (at >= 0) { N it = items[at]; clickOn(it.get()); } else closePopup(); return true; }
    return true;
  }
  if (keyBefore && keyBefore(k, m)) return true;
  N f = focus ? focus : body; Event e{Ev::KeyDown}; e.key = k; e.ctrl = m.ctrl; e.shift = m.shift; e.alt = m.alt;
  if (!fire(f.get(), e)) return true;
  if (k == "Tab") return moveFocus(m.shift);
  if (m.ctrl && !m.alt && lower(k) == "c" && !(focus && focus->edit && edit::isText(focus.get()))) { string s = selectedText(); if (!s.empty() && host) host->setClipboard(s); return true; }
  Node* n = focus.get(); if (!n) n = nullptr;
  if (n && n->edit && edit::isText(n)) return editKey(n, k, m);
  if (n && n->tag == W_select) { if (k == "Enter" || k == " " || (m.alt && k == "ArrowDown")) { openSelect(n); return true; } if (k == "ArrowDown" || k == "ArrowUp") { int at = 0, c = (int)n->kids.size(); for (int i = 0; i < c; i++) if (n->kids[i]->get("value") == n->value()) at = i; int to = std::max(0, std::min(c - 1, at + (k == "ArrowDown" ? 1 : -1))); if (c && to != at) { n->setValue(n->kids[to]->get("value")); Event z{Ev::Change}; fire(n, z); } return true; } }
  if (n && n->tag == W_input && n->get("type") == "range" && (k == "ArrowLeft" || k == "ArrowRight" || k == "ArrowUp" || k == "ArrowDown")) { double step = toNumber(n->get("step"), 1), v = toNumber(n->value()) + (k == "ArrowRight" || k == "ArrowUp" ? step : -step); v = std::min(toNumber(n->get("max"), 100), std::max(toNumber(n->get("min"), 0), std::round(v * 10000) / 10000)); n->setValue(str(v)); Event a{Ev::Input}; fire(n, a); Event b{Ev::Change}; fire(n, b); return true; }
  if (n && (k == "Enter" || k == " ") && (n->tag == W_button || n->tag == W_a || n->tag == W_input || n->tag == W_summary || n->attrOf(W_role))) { if (k == " " && n->tag == W_a) {} else { clickOn(n); return true; } }
  // scrolling with the keys
  Node* s = n ? n : hover ? hover.get() : body.get(); while (s && !(s->style && s->style->oy == Overflow::Auto && s->fullH > s->viewH() + .5f)) s = s->parent;
  if (!s) { std::function<Node*(Node*)> big = [&](Node* q) -> Node* { if (q->tag == W_text || !q->style || q->style->display == Display::None) return nullptr; if (q->style->oy == Overflow::Auto && q->fullH > q->viewH() + .5f && q->h > h * .5f) return q; for (auto i = q->kids.rbegin(); i != q->kids.rend(); ++i) if (Node* r = big(i->get())) return r; return nullptr; }; s = big(root.get()); }
  if (s) { float v = s->viewH() * .875f, to = s->scrollY; if (k == "PageDown" || (k == " " && !m.shift)) to += v; else if (k == "PageUp" || k == " ") to -= v; else if (k == "ArrowDown") to += 40; else if (k == "ArrowUp") to -= 40; else if (k == "Home") to = 0; else if (k == "End") to = s->fullH; else return false; s->scrollTo(s->scrollX, to); return true; }
  return false;
}
void Document::type(string_view t) {
  if (popup_ && !(focus && popup_->contains(focus.get()))) { string q = lower(t); for (auto& i : popup_->qa(".native-item")) if (starts(lower(i->textContent()), q)) { for (auto& o : popup_->qa(".native-item")) o->removeClass("on"); i->addClass("on"); i->scrollIntoView(); break; } return; }
  composed.clear();
  if (focus && edit::isText(focus.get()) && !focus->disabled) { N keep = focus; edit::insert(keep.get(), t); }
}
void Document::composing(const string& t) { composed = t; if (focus) focus->changedPaint(); }

// --- lists and menus over everything ------------------------------------------------------------------------

void Document::closePopup() { if (!popup_) return; N p = popup_; popup_ = nullptr; N o = popupOwner; popupOwner = nullptr; p->remove(); if (o) o->changedStyle(); wake(); }
void Document::placePopup(const Rect& b) {
  root->append(popup_); update();
  float under = h - b.y - b.h, room = std::max(under, b.y) - 4, height = std::min(popup_->h, std::max(60.f, room)); bool down = under >= popup_->h || under >= b.y;
  popup_->css("left", fmt("%.1fpx", std::max(0.f, std::min(b.x, w - popup_->w)))); popup_->css("top", fmt("%.1fpx", down ? b.y + b.h : b.y - height)); popup_->css("max-height", fmt("%.1fpx", height));
  update();
}
void Document::openSelect(Node* n) {
  closePopup(); N owner(n); Rect b = n->box();
  popup_ = el("div", "native-list"); popupOwner = owner;
  N on;
  for (auto& o : n->kids) {
    string v = o->get("value"); N i = el("div", "native-item", o->textContent()); if (v == n->value()) { i->addClass("on"); on = i; } if (o->disabled) i->addClass("off");
    i->on(Ev::Enter, [this, i](Event&) { if (popup_) for (auto& q : popup_->qa(".native-item")) q->toggle("on", q == i); });
    i->click([this, owner, v] { bool other = owner->value() != v; closePopup(); owner->setValue(v); setFocus(owner.get(), byKeys); if (other) { Event a{Ev::Input}; fire(owner.get(), a); Event e{Ev::Change}; fire(owner.get(), e); } });
    popup_->append(i);
  }
  popup_->css("min-width", fmt("%.1fpx", b.w)); popup_->css("font-size", fmt("%.1fpx", n->style->size));
  placePopup(b); if (on) on->scrollIntoView();
}
void Document::editMenu(Node* n, float x, float y) {
  closePopup(); N owner(n); bool box = edit::isText(n), ro = n->hasAttr("readonly"); string picked = box ? edit::selected(n) : selectedText();
  popup_ = el("div", "native-list native-menu"); popupOwner = owner;
  auto item = [&](const char* name, bool can, Fn run) { N i = el("div", "native-item", name); if (!can) i->addClass("off"); i->on(Ev::Enter, [this, i](Event&) { if (popup_) for (auto& q : popup_->qa(".native-item")) q->toggle("on", q == i); }); i->click([this, can, run] { if (!can) return; closePopup(); run(); }); popup_->append(i); };
  extern string (*menuWord)(const char*);
  auto T = [](const char* s) { return menuWord ? menuWord(s) : string(s); };
  string a = T("Cut"), b = T("Copy"), c = T("Paste"), d = T("Select all");
  bool secret = box && n->get("type") == "password";
  if (box) item(a.c_str(), !picked.empty() && !ro && !secret, [this, owner] { if (host) host->setClipboard(edit::selected(owner.get())); edit::insert(owner.get(), ""); });
  item(b.c_str(), !picked.empty() && !secret, [this, picked] { if (host) host->setClipboard(picked); });
  if (box) item(c.c_str(), !ro && host && !host->clipboard().empty(), [this, owner] { edit::insert(owner.get(), host->clipboard()); });
  item(d.c_str(), true, [this, owner, box] { if (box) owner->select(); else { mark.block = owner.get(); mark.from = mark.to = 0; for (auto& q : owner->frags) mark.to += q.node->tag == W_text ? q.to - q.from : 1; owner->changedPaint(); } });
  root->append(popup_); update();
  popup_->css("left", fmt("%.0fpx", std::min(x, w - popup_->w - 2))); popup_->css("top", fmt("%.0fpx", y + popup_->h > h ? y - popup_->h : y));
}
string (*menuWord)(const char*) = nullptr;
