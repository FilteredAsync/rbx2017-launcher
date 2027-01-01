// Typing: where the caret is, what the keys do, undo.
#include "ui/doc.h"
#include "ui/text.h"

namespace edit {
bool multiline(const Node* n) { return n->tag == W_textarea; }
bool isText(const Node* n) {
  if (n->tag == W_textarea) return true;
  if (n->tag == W_select) return false;
  if (n->tag != W_input) return false;
  auto* t = n->attrOf(W_type); if (!t) return true;
  return !(*t == "checkbox" || *t == "radio" || *t == "range" || *t == "color" || *t == "file" || *t == "button" || *t == "submit");
}
string shownText(const Node* n) {
  if (!n->edit) return "";
  if (n->get("type") != "password") return n->edit->value;
  string out; size_t at = 0; while (at < n->edit->value.size()) { nextLetter(n->edit->value, at); out += "\xE2\x80\xA2"; } return out;
}
// A password's dots are longer than its letters.
static size_t shownAt(const Node* n, size_t at) { if (n->get("type") != "password") return at; size_t i = 0, k = 0; while (i < at) { nextLetter(n->edit->value, i); k += 3; } return k; }
static size_t valueAt(const Node* n, size_t shown) { if (n->get("type") != "password") return shown; size_t i = 0; for (size_t k = 0; k + 3 <= shown && i < n->edit->value.size(); k += 3) nextLetter(n->edit->value, i); return i; }

void rows(Node* n) {
  Edit& e = *n->edit; const Style& s = *n->style; e.glyphs.clear(); e.rows.clear(); bool sp = false; text::shape(s, e.value, true, sp, e.glyphs);
  float room = std::max(20.f, n->viewW() - n->pad[1] - n->pad[3] - 1), lh = text::lineHeight(s), x = 0, y = 0; u32 from = 0, brk = 0;
  for (u32 i = 0; i < e.glyphs.size(); i++) {
    Glyph& g = e.glyphs[i];
    if (g.kind == 2) { e.rows.push_back({from, i, y}); y += lh; from = brk = i + 1; x = 0; continue; }
    if (x + g.adv > room && g.kind != 1 && i > from) { u32 cut = brk > from ? brk : i; e.rows.push_back({from, cut, y}); y += lh; from = cut; brk = cut; x = 0; for (u32 k = cut; k < i; k++) x += e.glyphs[k].adv; }
    x += g.adv; if (g.kind == 1 || g.kind == 4) brk = i + 1;
  }
  e.rows.push_back({from, (u32)e.glyphs.size(), y}); n->fullH = y + lh + n->pad[0] + n->pad[2]; n->barY = n->fullH > n->viewH() + .5f && n->style->h.set();
}
static size_t endOf(const Edit& e, const Edit::Row& r) { return r.to < e.glyphs.size() ? e.glyphs[r.to].at : e.value.size(); }
static size_t rowOf(const Edit& e, size_t at) { for (size_t i = 0; i < e.rows.size(); i++) { size_t end = endOf(e, e.rows[i]); bool soft = e.rows[i].to < e.glyphs.size() && e.glyphs[e.rows[i].to].kind != 2; if (at < end || (at == end && !soft)) return i; } return e.rows.empty() ? 0 : e.rows.size() - 1; }

float placed(const Glyph* g, size_t n, size_t byte) { size_t i = 0; while (i < n && g[i].at < byte) i++; return text::placeOf(g, n, i); }
void reveal(Node* n) {
  Edit& e = *n->edit; const Style* s = n->style; if (!s) return;
  if (multiline(n)) { rows(n); float lh = text::lineHeight(*s), y = e.rows[rowOf(e, e.caret)].y, view = n->viewH() - n->pad[0] - n->pad[2]; if (y < n->scrollY) n->scrollY = y; else if (y + lh > n->scrollY + view) n->scrollY = y + lh - view; n->scrollY = std::max(0.f, std::min(n->scrollY, n->fullH - n->viewH())); return; }
  string shown = shownText(n); size_t at = shownAt(n, e.caret); vector<Glyph> g; bool sp = false; text::shape(*s, shown, true, sp, g);
  float x = placed(g.data(), g.size(), at), all = 0, room = n->w - s->border[1] - s->border[3] - n->pad[1] - n->pad[3] - 2; for (auto& k : g) all += k.adv;
  if (x < e.scrollX) e.scrollX = std::max(0.f, x - room / 4); else if (x > e.scrollX + room) e.scrollX = x - room * 3 / 4; e.scrollX = std::max(0.f, std::min(e.scrollX, all - room));
}
void changed(Node* n) { N keep(n); if (Document* d = n->document()) { Event e{Ev::Input}; d->fire(n, e); } }
string selected(Node* n) { if (!n->edit) return ""; Edit& e = *n->edit; size_t a = std::min(e.caret, e.mark), b = std::max(e.caret, e.mark); return e.value.substr(a, b - a); }
void moveTo(Node* n, size_t at, bool keep) { Edit& e = *n->edit; e.caret = std::min(at, e.value.size()); if (!keep) e.mark = e.caret; e.merging = false; if (Document* d = n->document()) { if (d->dirty()) d->update(); d->blinkFrom = ticksMs(); } reveal(n); n->changedPaint(); }

static void keepUndo(Edit& e, bool merge) { if (merge && e.merging && !e.undo.empty()) return; e.undo.push_back({e.value, e.caret}); if (e.undo.size() > 100) e.undo.erase(e.undo.begin()); e.redo.clear(); e.merging = merge; }
void insert(Node* n, string_view what) {
  Edit& e = *n->edit; if (n->disabled || n->hasAttr("readonly")) return;
  string t = validText(what), clean; bool many = multiline(n), number = n->get("type") == "number";
  for (char c : t) { if (c == '\r') continue; if (c == '\n' && !many) { clean += ' '; continue; } if ((u8)c < 32 && c != '\n' && c != '\t') continue; if (number && !(isdigit((u8)c) || c == '-' || c == '.')) continue; clean += c; }
  if (clean.empty() && e.caret == e.mark && !what.empty()) return;
  size_t a = std::min(e.caret, e.mark), b = std::max(e.caret, e.mark);
  if (auto* most = n->attrOf(atom("maxlength"))) { size_t have = toUtf16(e.value).size() - toUtf16(string_view(e.value).substr(a, b - a)).size(), lim = (size_t)toInt(*most, 1 << 30); while (!clean.empty() && have + toUtf16(clean).size() > lim) clean.erase(letterBefore(clean, clean.size())); if (clean.empty() && a == b) return; }
  keepUndo(e, clean.size() == 1 && a == b && clean[0] != ' ');
  e.value = e.value.substr(0, a) + clean + e.value.substr(b); e.caret = e.mark = a + clean.size();
  if (Document* d = n->document()) d->blinkFrom = ticksMs();
  reveal(n); n->changedPaint(); if (many && n->style && !n->style->h.set()) n->changedLayout(); changed(n);
}
static size_t wordLeft(const string& v, size_t at) { while (at > 0 && isspace((u8)v[at - 1])) at--; while (at > 0 && !isspace((u8)v[at - 1])) at--; return at; }
static size_t wordRight(const string& v, size_t at) { while (at < v.size() && !isspace((u8)v[at])) at++; while (at < v.size() && isspace((u8)v[at])) at++; return at; }
}

size_t Document::editAt(Node* n, float x, float y) {
  Edit& e = *n->edit; const Style& s = *n->style; Rect b = n->box(); float left = b.x + s.border[3] + n->pad[3];
  if (edit::multiline(n)) {
    edit::rows(n); float yy = y - b.y - s.border[0] - n->pad[0] + n->scrollY, lh = text::lineHeight(s); size_t r = std::min(e.rows.size() - 1, (size_t)std::max(0.f, yy / lh)); u32 k = e.rows[r].from; k += (u32)text::letterAt(e.glyphs.data() + k, e.rows[r].to - k, x - left);
    if (k == e.rows[r].to && k > e.rows[r].from && k < e.glyphs.size() && e.glyphs[k].kind != 2 && e.glyphs[k - 1].kind == 1) k--;
    return k < e.glyphs.size() ? e.glyphs[k].at : e.value.size();
  }
  string shown = edit::shownText(n); vector<Glyph> g; bool sp = false; text::shape(s, shown, true, sp, g); float px = left - e.scrollX, all = 0; for (auto& k : g) all += k.adv;
  float room = b.w - s.border[1] - s.border[3] - n->pad[1] - n->pad[3]; if (s.align == TextAlign::Center && all < room) px = left + (room - all) / 2;
  size_t k = text::letterAt(g.data(), g.size(), x - px);
  return edit::valueAt(n, k < g.size() ? g[k].at : shown.size());
}
Rect Document::caret(Node* n) {
  Edit& e = *n->edit; const Style& s = *n->style; Rect b = n->box(); const text::Metrics& m = text::metrics(s.family, s.weight); float asc = roundf(m.up * s.size), desc = roundf(m.down * s.size), left = b.x + s.border[3] + n->pad[3];
  if (edit::multiline(n)) { if (e.rows.empty()) edit::rows(n); size_t r = edit::rowOf(e, e.caret); float lh = text::lineHeight(s), x = left + edit::placed(e.glyphs.data() + e.rows[r].from, e.rows[r].to - e.rows[r].from, e.caret); return {x, b.y + s.border[0] + n->pad[0] - n->scrollY + e.rows[r].y + floorf((lh - asc - desc) / 2), 1, asc + desc}; }
  string shown = edit::shownText(n); size_t at = edit::shownAt(n, e.caret); vector<Glyph> g; bool sp = false; text::shape(s, shown, true, sp, g); float x = left - e.scrollX + edit::placed(g.data(), g.size(), at);
  return {x, b.y + b.h / 2 - (asc + desc) / 2, 1, asc + desc};
}

bool Document::editKey(Node* n, const string& k, Mods m) {
  N keep(n); Edit& e = *n->edit; const string& v = e.value; bool many = edit::multiline(n), ro = n->hasAttr("readonly"), secret = n->get("type") == "password"; string low = lower(k);
  if (m.ctrl && !m.alt) {
    if (low == "a") { n->select(); return true; }
    if (low == "c" || low == "x" || k == "Insert") { if (e.caret != e.mark && !secret && host) { host->setClipboard(edit::selected(n)); if (low == "x" && !ro) edit::insert(n, ""); } return true; }
    if (low == "v") { if (host) { string c = host->clipboard(); if (!c.empty()) edit::insert(n, c); } return true; }
    if (low == "z" || low == "y") { auto &from = (low == "z" && !m.shift) ? e.undo : e.redo, &to = (low == "z" && !m.shift) ? e.redo : e.undo; if (!from.empty()) { to.push_back({e.value, e.caret}); e.value = from.back().value; e.caret = e.mark = std::min(from.back().caret, e.value.size()); from.pop_back(); e.merging = false; edit::reveal(n); n->changedPaint(); edit::changed(n); } return true; }
  }
  if (m.shift && k == "Insert") { if (host) edit::insert(n, host->clipboard()); return true; }
  auto to = [&](size_t at) { edit::moveTo(n, at, m.shift); return true; };
  if (k == "ArrowLeft") return to(!m.shift && e.caret != e.mark ? std::min(e.caret, e.mark) : m.ctrl ? edit::wordLeft(v, e.caret) : letterBefore(v, e.caret));
  if (k == "ArrowRight") { size_t at = e.caret; if (at < v.size()) nextLetter(v, at); return to(!m.shift && e.caret != e.mark ? std::max(e.caret, e.mark) : m.ctrl ? edit::wordRight(v, e.caret) : at); }
  if (many && (k == "ArrowUp" || k == "ArrowDown" || k == "Home" || k == "End") && !m.ctrl) {
    edit::rows(n); size_t r = edit::rowOf(e, e.caret); auto& row = e.rows[r];
    if (k == "Home") return to(row.from < e.glyphs.size() ? e.glyphs[row.from].at : v.size());
    if (k == "End") { size_t at = edit::endOf(e, row); if (row.to < e.glyphs.size() && e.glyphs[row.to].kind != 2) at = letterBefore(v, at); return to(at); }
    if (k == "ArrowUp" && r == 0) return to(0); if (k == "ArrowDown" && r + 1 == e.rows.size()) return to(v.size());
    Rect c = caret(n); return to(editAt(n, c.x, c.y + c.h / 2 + (k == "ArrowUp" ? -1 : 1) * text::lineHeight(*n->style)));
  }
  if (k == "Home") return to(0); if (k == "End") return to(v.size());
  if (k == "Backspace" || k == "Delete") {
    if (ro) return true;
    if (e.caret == e.mark) { size_t at = e.caret; if (k == "Backspace") at = m.ctrl ? edit::wordLeft(v, at) : letterBefore(v, at); else if (m.ctrl) at = edit::wordRight(v, at); else if (at < v.size()) nextLetter(v, at); if (at == e.caret) return true; e.mark = at; }
    edit::insert(n, ""); return true;
  }
  if (k == "Enter") {
    if (many) { edit::insert(n, "\n"); return true; }
    for (Node* f = n->parent; f; f = f->parent) if (f->tag == W_form) { if (e.value != e.before) { e.before = e.value; Event c{Ev::Change}; fire(n, c); } Event z{Ev::Submit}; fire(f, z); return true; }
    if (e.value != e.before) { e.before = e.value; Event c{Ev::Change}; fire(n, c); }
    return true;
  }
  return !m.ctrl && !m.alt && k.size() == 1;
}
