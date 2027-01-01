#include "ui/doc.h"

// Nodes that want to hear when they got another size.
struct SizeWatch { Node* n; float w, h; };
vector<SizeWatch> sizeWatches;
static void unwatch(Node* n) { for (size_t i = 0; i < sizeWatches.size(); i++) if (sizeWatches[i].n == n) { sizeWatches.erase(sizeWatches.begin() + i); return; } }
Node::~Node() {
  if (watched) unwatch(this);
  for (auto& k : kids) k->parent = nullptr;
  keepStyle(style, nullptr);
}

N el(string_view tag, string_view classes, string_view s) {
  N n(new Node(atom(tag)));
  if (!classes.empty()) n->cls(classes);
  if (!s.empty()) n->text(s);
  if (edit::isText(n.get())) n->edit.reset(new Edit());
  return n;
}
N words(string_view s) { N n(new Node(W_text)); n->words = string(s); return n; }

void Node::wake() { if (Document* d = document()) d->wake(); }
void Node::changedStyle() {
  styleDirty = true;
  for (Node* p = parent; p && !p->kidsStyleDirty; p = p->parent) p->kidsStyleDirty = true;
  wake();
}
void Node::changedLayout() {
  for (Node* p = this; p; p = p->parent) { if (p != this && p->dirty && p->mostW < 0 && p->leastW < 0 && p->tried[0].ask.cw == -9) break; p->dirty = true; p->leastW = p->mostW = -1; for (auto& t : p->tried) t.ask = Ask(); }
  wake();
}
static void restyleAll(Node* n) { n->styleDirty = n->kidsStyleDirty = true; for (auto& k : n->kids) restyleAll(k.get()); }

// Other children: what looks at places (first, last, has) looks again.
static void kidsChanged(Node* p) {
  for (Node* q = p; q; q = q->parent) if (q->hasTested) q->changedStyle();
  if (p->placeTested) { p->changedStyle(); for (auto& k : p->kids) if (k->tag != W_text) k->changedStyle(); }
  p->changedLayout();
}

void Node::insert(N c, size_t at) {
  if (!c) return;
  if (c->parent) { if (c->parent == this) for (size_t i = 0; i < kids.size(); i++) if (kids[i] == c && i < at) { at--; break; } c->take(); }
  c->parent = this; c->gone = false;
  kids.insert(kids.begin() + std::min(at, kids.size()), c);
  c->styleDirty = true; c->dirty = true;
  if (!c->kidsStyleDirty) c->kidsStyleDirty = true;
  for (Node* p = this; p && !p->kidsStyleDirty; p = p->parent) p->kidsStyleDirty = true;
  kidsChanged(this);
  if (tag == W_select && edit && c->tag == W_option && (kids.size() == 1 || c->attrOf(W_open))) edit->value = c->get("value");
}
void Node::insertBefore(N c, Node* before) { for (size_t i = 0; i < kids.size(); i++) if (kids[i].get() == before) { insert(c, i); return; } append(c); }

static void left(Node* n, Document* d) { if (d) d->forget(n); for (auto& k : n->kids) left(k.get(), d); }
void Node::drop() {
  handlers.clear(); paint = nullptr; gone = true; if (watched) { unwatch(this); watched = false; }
  for (auto& k : kids) k->drop();
}
N Node::take() {
  N me(this);
  if (!parent) return me;
  Node* p = parent; Document* d = document();
  if (d) { left(this, d); d->wake(); }
  for (size_t i = 0; i < p->kids.size(); i++) if (p->kids[i].get() == this) { p->kids.erase(p->kids.begin() + i); break; }
  parent = nullptr;
  kidsChanged(p);
  return me;
}
void Node::remove() { N me = take(); me->drop(); }
void Node::clear() {
  if (kids.empty()) return;
  Document* d = document();
  vector<N> old; old.swap(kids);
  for (auto& k : old) { if (d) left(k.get(), d); k->parent = nullptr; }
  for (auto& k : old) k->drop();
  kidsChanged(this);
}
void Node::replaceWith(N other) { if (!parent) return; Node* p = parent; for (size_t i = 0; i < p->kids.size(); i++) if (p->kids[i].get() == this) { N me(this); p->insert(other, i); me->remove(); return; } }

Node* Node::text(string_view s) {
  if (tag == W_text) { if (words != s) { words = string(s); shapedFor = nullptr; changedLayout(); } return this; }
  if (kids.size() == 1 && kids[0]->tag == W_text && !s.empty()) { kids[0]->text(s); return this; }
  clear();
  if (!s.empty()) append(::words(s));
  return this;
}
string Node::textContent() const { if (tag == W_text) return words; string out; for (auto& k : kids) out += k->textContent(); return out; }

static void classChanged(Node* n) {
  n->changedStyle();
  if (n->siblingTested && n->parent) { bool after = false; for (auto& k : n->parent->kids) { if (after && k->tag != W_text) k->changedStyle(); if (k.get() == n) after = true; } }
  for (Node* p = n->parent; p; p = p->parent) if (p->hasTested) p->changedStyle();
}
// A class or attribute can count for everything inside.
static void insideToo(Node* n) { for (auto& k : n->kids) if (k->tag != W_text) { k->styleDirty = true; k->kidsStyleDirty = true; n->kidsStyleDirty = true; insideToo(k.get()); } }

Node* Node::cls(string_view all) {
  vector<Atom> c; for (auto& w : split(all, " ")) if (!w.empty()) c.push_back(atom(w));
  if (c == classes) return this;
  classes = c; classChanged(this); insideToo(this);
  return this;
}
string Node::className() const { string s; for (Atom a : classes) { if (!s.empty()) s += ' '; s += wordOf(a); } return s; }
bool Node::hasClass(string_view c) const { return hasClass(atom(c)); }
Node* Node::toggle(string_view all, bool on) {
  bool other = false;
  for (auto& w : split(all, " ")) {
    if (w.empty()) continue;
    Atom a = atom(w); auto at = std::find(classes.begin(), classes.end(), a);
    if (on && at == classes.end()) { classes.push_back(a); other = true; } else if (!on && at != classes.end()) { classes.erase(at); other = true; }
  }
  if (other) { classChanged(this); insideToo(this); }
  return this;
}
Node* Node::attr(string_view name, string_view v) {
  Atom a = atom(name);
  if (a == W_id) return setId(v);
  if (a == W_disabled) return setDisabled(true);
  if (a == W_value) return setValue(v);
  for (auto& x : attrs) if (x.first == a) { if (x.second == v) return this; x.second = string(v); goto changed; }
  attrs.push_back({a, string(v)});
changed:
  if (a == W_title) return this;
  if (a == W_src) return src(v);
  if (a == W_type && tag == W_input) { if (edit::isText(this)) { if (!edit) edit.reset(new Edit()); } }
  classChanged(this); insideToo(this); changedLayout();
  return this;
}
Node* Node::unattr(string_view name) {
  Atom a = atom(name);
  if (a == W_disabled) return setDisabled(false);
  for (size_t i = 0; i < attrs.size(); i++) if (attrs[i].first == a) { attrs.erase(attrs.begin() + i); classChanged(this); insideToo(this); break; }
  return this;
}
Node* Node::setId(string_view s) { id = atom(s); classChanged(this); return this; }
Node* Node::css(string_view name, string_view value) {
  string out; bool same = false;
  for (auto& d : split(inlineStyle, ";")) { size_t c = d.find(':'); if (c == string::npos) continue; if (trim(string_view(d).substr(0, c)) == name) { same = trim(string_view(d).substr(c + 1)) == value; continue; } out += d + ";"; }
  if (same) return this;
  if (!value.empty()) out += string(name) + ":" + string(value) + ";";
  if (out != inlineStyle) { inlineStyle = out; changedStyle(); if (starts(name, "--")) insideToo(this); }
  return this;
}
Node* Node::on(Ev e, Handler h) { if (e == Ev::Resize && !watched) { watched = true; sizeWatches.push_back({this, 0, 0}); } handlers.push_back({e, std::make_shared<Handler>(std::move(h))}); return this; }

static bool anyOf(Node* n, const vector<Selector>& all) { for (auto& s : all) if (matchesSelector(n, s)) return true; return false; }
static const vector<Selector>& parsed(string_view s) { static std::unordered_map<string, vector<Selector>> kept; string k(s); auto at = kept.find(k); if (at != kept.end()) return at->second; return kept[k] = parseSelectors(s); }
static void collect(Node* n, const vector<Selector>& s, vector<N>& out, bool one) { for (auto& k : n->kids) { if (k->tag == W_text) continue; if (anyOf(k.get(), s)) { out.push_back(k); if (one) return; } collect(k.get(), s, out, one); if (one && !out.empty()) return; } }
N Node::q(string_view s) { vector<N> out; collect(this, parsed(s), out, true); return out.empty() ? N() : out[0]; }
vector<N> Node::qa(string_view s) { vector<N> out; collect(this, parsed(s), out, false); return out; }
N Node::closest(string_view s) { auto& p = parsed(s); for (Node* n = this; n; n = n->parent) if (n->tag != W_text && anyOf(n, p)) return N(n); return N(); }
bool Node::is(string_view s) { return tag != W_text && anyOf(this, parsed(s)); }
N Node::next() const { if (!parent) return N(); bool after = false; for (auto& k : parent->kids) { if (after && k->tag != W_text) return k; if (k.get() == this) after = true; } return N(); }
N Node::prev() const { N last; if (parent) for (auto& k : parent->kids) { if (k.get() == this) return last; if (k->tag != W_text) last = k; } return N(); }

const string& Node::value() const { static const string none; if (edit) return edit->value; auto* v = attrOf(W_value); return v ? *v : none; }
Node* Node::setValue(string_view v, bool keepUndo) {
  if (!edit) { for (auto& a : attrs) if (a.first == W_value) { if (a.second == v) return this; a.second = string(v); changedPaint(); changedStyle(); return this; } attrs.push_back({W_value, string(v)}); changedStyle(); changedPaint(); return this; }
  if (edit->value == v) return this;
  edit->value = string(v); edit->caret = edit->mark = edit->value.size(); edit->scrollX = 0;
  if (!keepUndo) { edit->undo.clear(); edit->redo.clear(); edit->merging = false; }
  changedPaint(); if (tag == W_textarea) changedLayout();
  return this;
}
Node* Node::setChecked(bool on) { if (checked != on) { checked = on; changedPaint(); changedStyle(); } return this; }
Node* Node::setDisabled(bool on) {
  if (disabled == on) return this;
  disabled = on; classChanged(this); insideToo(this); changedPaint();
  if (on) if (Document* d = document()) if (d->focus.get() == this) d->setFocus(nullptr, false);
  return this;
}
Node* Node::src(string_view url) {
  string u(url);
  bool there = false; for (auto& a : attrs) if (a.first == W_src) { a.second = u; there = true; }
  if (!there) attrs.push_back({W_src, u});
  PictureRef p = u.empty() || !Document::loadPicture ? nullptr : Document::loadPicture(u);
  if (p != picture) { picture = p; changedLayout(); changedPaint(); }
  if (p && !p->busy) { N me(this); loop::post([me, p] { if (me->picture != p || me->gone) return; Event e{p->failed ? Ev::Error : Ev::Load}; if (Document* d = me->document()) d->fire(me.get(), e, false); }); } // it was there already
  return this;
}
void Node::focus() { if (Document* d = document()) d->setFocus(this, d->byKeys); }
void Node::blur() { if (Document* d = document()) if (d->focus.get() == this) d->setFocus(nullptr, false); }
void Node::select() { if (edit) { edit->mark = 0; edit->caret = edit->value.size(); changedPaint(); } }
bool Node::focused() const { Document* d = document(); return d && d->focus.get() == this; }

Node* holderOf(const Node* n) {
  if (!n->style || n->style->position == Position::Fixed) return nullptr;
  if (n->style->position != Position::Absolute) return n->parent;
  for (Node* p = n->parent; p; p = p->parent) if (!p->parent || (p->style && (p->style->positioned() || p->style->moves()))) return p;
  return nullptr;
}
bool Node::visible() const { for (const Node* p = this; p; p = p->parent) if (!p->style || p->style->display == Display::None) return !p->style && tag == W_text ? parent && parent->visible() : false; return true; }

static void linesOf(const Node* block, const Node* inside, float& x0, float& y0, float& x1, float& y1) {
  for (auto& f : block->frags) if (inside->contains(f.node)) {
    float up = f.node->style || !f.node->parent || !f.node->parent->style ? 12 : f.node->parent->style->size;
    x0 = std::min(x0, f.x); x1 = std::max(x1, f.x + f.w); y0 = std::min(y0, f.y - up); y1 = std::max(y1, f.y + up * .3f);
  }
}
static float stuck(const Node* n) { // how far a sticky one was pushed down
  if (!n->style || n->style->position != Position::Sticky || n->style->inset[0].isAuto()) return 0;
  const Node* s = n->parent; float at = n->y;
  for (; s && !(s->style && s->style->clips()); s = s->parent) at += s->y;
  if (!s) return 0;
  float want = s->scrollY + n->style->inset[0].px - (at - 0), most = n->parent->h - n->y - n->h - n->mar[2];
  return std::max(0.f, std::min(want, most));
}
float stickyPush(const Node* n) { return stuck(n); }

Rect Node::box() const {
  const Node* n = this; float X = 0, Y = 0; Rect r{0, 0, w, h};
  // An inline piece of text has its place only in the lines of the block around it.
  if (tag == W_text ? frags.empty() : style && style->display == Display::Inline && !decorated && !picture && w == 0) {
    const Node* b = this; while (b && (b->tag == W_text || (b->style && b->style->display == Display::Inline && !b->decorated)) && b->parent) b = b->parent;
    float x0 = 1e9f, y0 = 1e9f, x1 = -1e9f, y1 = -1e9f; if (b) linesOf(b, this, x0, y0, x1, y1);
    if (x1 < x0) { r = {0, 0, 0, 0}; } else r = {x0, y0, x1 - x0, y1 - y0};
    X = r.x; Y = r.y; n = b ? b : this;
  }
  while (n) {
    X += n->x; Y += n->y + stuck(n);
    if (n->style && n->style->moves()) { X += n->style->moveX + n->style->moveXp * n->w; Y += n->style->moveY + n->style->moveYp * n->h; }
    const Node* p = n->tag == W_text ? n->parent : holderOf(n);
    if (p) { X -= p->scrollX; Y -= p->scrollY; }
    n = p;
  }
  return {X, Y, r.w, r.h};
}
float Node::viewW() const { return std::max(0.f, w - (style ? style->border[1] + style->border[3] : 0) - (barY ? BAR : 0)); }
float Node::viewH() const { return std::max(0.f, h - (style ? style->border[0] + style->border[2] : 0) - (barX ? BAR : 0)); }

void Node::scrollTo(float nx, float ny, bool) {
  if (Document* d = document()) if (d->dirty()) d->update();
  nx = std::max(0.f, std::min(nx, fullW - viewW())); ny = std::max(0.f, std::min(ny, fullH - viewH()));
  if (fabsf(nx - scrollX) < .01f && fabsf(ny - scrollY) < .01f) return;
  scrollX = nx; scrollY = ny; changedPaint();
  if (Document* d = document()) { Event e{Ev::Scroll}; d->fire(this, e, false); }
}
void Node::scrollIntoView(bool center) {
  if (Document* d = document()) if (d->dirty()) d->update();
  for (Node* p = parent; p; p = p->parent) {
    if (!p->style || !p->style->clips()) continue;
    Rect a = box(), b = p->box(); float vh = p->viewH(), vw = p->viewW(), dy = 0, dx = 0;
    b.x += p->style->border[3]; b.y += p->style->border[0];
    if (center) dy = a.y + a.h / 2 - b.y - vh / 2; else if (a.y < b.y) dy = a.y - b.y; else if (a.y + a.h > b.y + vh) dy = std::min(a.y - b.y, a.y + a.h - b.y - vh);
    if (a.x < b.x) dx = a.x - b.x; else if (a.x + a.w > b.x + vw) dx = std::min(a.x - b.x, a.x + a.w - b.x - vw);
    if (dx || dy) p->scrollTo(p->scrollX + dx, p->scrollY + dy);
  }
}
