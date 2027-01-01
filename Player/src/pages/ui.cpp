#include "pages/ui.h"
#include "app/theme.h"
#include "base/assets.h"
#include "pages/core.h"
#include "plat/sys.h"
#include <set>

namespace ui {
Document* D = nullptr;
const string NET = "launcher-net://server/";
N byId(string_view id) { return D->root->q("#" + string(id)); }
void Go::run() const { if (fn) { Fn f = fn; f(); } else if (!page.empty()) go(page, params); }

N link(Go to, string_view cls, string_view text) {
  N n = el("a", cls, text); n->attr("tabindex", "0")->attr("role", "link");
  n->on(Ev::Click, [to](Event& e) { e.prevent(); to.run(); }); return n;
}
static const Json& icons() { static Json all = Json::parse(assetText("icons.json")); return all; }
bool hasIcon(const string& name) { return icons().has(name); }
N icon(const string& name, string_view cls) { N n = el("svg", cls.empty() ? "icon" : "icon " + string(cls)); n->attr("icon-name", name); return n; }
N button(string_view label, string_view cls, Fn click) { N n = el("button", "btn " + string(cls.empty() ? "btn-secondary" : cls), label); n->attr("type", "button"); if (click) n->click(std::move(click)); return n; }
N textButton(string_view label, Fn click, string_view cls) { N n = el("button", cls.empty() ? "link-button" : "link-button " + string(cls), label); n->attr("type", "button"); if (click) n->click(std::move(click)); return n; }
N iconButton(const string& name, string_view label, string_view cls, Fn click) { N n = el("button", cls); n->attr("type", "button"); n->label(label); n->tip(label); n->append(icon(name)); if (click) n->click(std::move(click)); return n; }

// --- words and numbers ---------------------------------------------------------------------

string plural(double n, const char* one, const char* many) { return lang::count(n, number(n), one, many); }
string shortNumber(double n) { if (n < 10000) return number(n); if (n < 1e6) return str((long long)floor(n / 1e3)) + "K+"; if (n < 1e9) return str((long long)floor(n / 1e6)) + "M+"; return str((long long)floor(n / 1e9)) + "B+"; }
string whenText(const string& iso, bool longer) {
  i64 at = parseIso(iso); if (at < 0) return ""; Clock a = localClock(at), b = localClock(nowMs());
  string time = lang::timeText(at); if (a.year == b.year && a.month == b.month && a.day == b.day) return time;
  string day = lang::dayText(at, a.year != b.year); return longer ? day + ", " + time : day;
}
string dayText(const string& iso, bool longMonth) { i64 at = parseIso(iso); return at < 0 ? "" : lang::dayText(at, true, longMonth); }
string megabytes(double b) { return b >= 1073741824 ? fmt("%.1f GB", b / 1073741824) : str((long long)std::max(b > 0 ? 1. : 0., round(b / 1048576))) + " MB"; }
string mbText(double b) { return b < 1e7 ? fmt("%.1f", b / 1e6) : str((long long)round(b / 1e6)); }
string plainName(const string& name) {
  string s = name; size_t i = 0;
  for (;;) { size_t j = i; while (j < s.size() && (u8)s[j] <= 32) j++; if (j < s.size() && (s[j] == '[' || s[j] == '(')) { size_t e = s.find_first_of("])", j + 1); if (e == string::npos) break; i = e + 1; } else break; }
  s = s.substr(i); size_t k = 0; while (k < s.size() && !isalnum((u8)s[k])) k++; s = s.substr(k); return s.empty() ? name : s;
}

// --- what the page says back ----------------------------------------------------------------

N loadingState() { N box = el("div", "loading-dots"); box->attr("role", "status"); box->label(T("Loading")); return add(box, el("i"), el("i"), el("i")); }

static int feedbackTimer = 0;
void feedback(const string& text, bool good, double ms) {
  N bar = byId("feedback"); if (!bar) return; loop::cancel(feedbackTimer); feedbackTimer = 0;
  if (text.empty()) { bar->removeClass("on"); return; }
  bar->cls(good ? "feedback good" : "feedback bad");
  bar->replace({el("span", "", text), iconButton("close", T("Close"), "feedback-close")});
  bar->handlers.clear(); bar->click([bar] { bar->removeClass("on"); }); // it covers the top of the page
  loop::post([bar] { bar->addClass("on"); });
  feedbackTimer = loop::after(ms > 0 ? ms : good ? 3000 : 6000, [bar] { feedbackTimer = 0; bar->removeClass("on"); });
}

// --- dialogs (400 px, a title with a cross, buttons in the middle) ----------------------------

static DialogRef dialog;
void Dialog::close() { if (dialog.get() == this) closeDialog(); }
bool Dialog::open() const { return dialog.get() == this; }
Dialog* dialogOpen() { return dialog.get(); }
void closeDialog() {
  if (!dialog) return;
  DialogRef closing = dialog; dialog = nullptr; Fn then = closing->onClose; closing->onClose = nullptr;
  closing->node->remove();
  if (closing->back && closing->back->connected()) D->setFocus(closing->back.get(), false);
  if (then) then();
}
DialogRef openDialog(DialogWant w) {
  closeDialog();
  auto mine = std::make_shared<Dialog>(); mine->locked = w.locked; mine->onClose = w.onClose; mine->back = D->focus;
  N shade = el("div", "modal-backdrop"), box = el("div", w.cls.empty() ? "modal" : "modal " + w.cls); box->attr("role", "dialog")->attr("aria-modal", "true");
  mine->title = el("h2", "", w.title); mine->title->setId("dialog-title");
  N cross = w.locked ? N() : iconButton("close", T("Close"), "modal-close", closeDialog);
  mine->body = add(el("div", "modal-body"), w.body);
  add(box, add(el("div", "modal-head"), mine->title, cross), mine->body);
  if (!w.buttons.empty()) box->append(add(el("div", "modal-buttons"), w.buttons));
  if (w.foot) box->append(w.foot);
  shade->append(box); bool locked = w.locked;
  shade->on(Ev::MouseDown, [shade = shade.get(), locked](Event& e) { if (e.target == shade && !locked) closeDialog(); });
  mine->node = shade; dialog = mine; D->body->append(shade);
  N start = w.focus; if (!start) for (auto& n : box->qa(".modal-body input, .modal-body textarea")) if (n->get("type") != "checkbox") { start = n; break; }
  if (!start) start = box->q(".modal-buttons .btn"); if (!start) start = cross;
  if (start) D->setFocus(start.get(), navByKeys());
  return mine;
}
bool dismissDialog() { if (!dialog) return false; if (!dialog->locked) closeDialog(); return true; }

void confirmBox(ConfirmWant w, std::function<void(bool)> answer) {
  auto given = std::make_shared<bool>(false);
  auto say = [given, answer](bool yes) { if (*given) return; *given = true; closeDialog(); if (answer) answer(yes); };
  DialogWant d; d.title = w.title; d.body = w.body ? w.body : el("p", "", w.text); d.cls = w.wide ? "wide" : ""; d.foot = w.foot;
  d.buttons = {button(w.yes.empty() ? T("Yes") : w.yes, w.cls.empty() ? "btn-green" : w.cls, [say] { say(true); }), button(w.no.empty() ? T("Cancel") : w.no, "btn-secondary", [say] { say(false); })};
  d.onClose = [say] { say(false); }; openDialog(std::move(d));
}
void promptBox(PromptWant w, std::function<void(bool, const string&)> answer) {
  auto given = std::make_shared<bool>(false); N form = el("form", "form");
  InputWant i; i.rows = w.longer ? 4 : 0; i.type = w.type; i.max = w.max; i.value = w.value; i.placeholder = w.placeholder; N box = input(i);
  form->append(field(w.label, box, w.note));
  auto say = [given, answer](bool yes, string text) { if (*given) return; *given = true; closeDialog(); if (answer) answer(yes, text); };
  form->on(Ev::Submit, [say, box = box.get()](Event& e) { e.prevent(); say(true, box->value()); });
  DialogWant d; d.title = w.title; d.body = form;
  d.buttons = {button(w.yes.empty() ? "OK" : w.yes, w.cls.empty() ? "btn-primary" : w.cls, [say, box = box.get()] { say(true, box->value()); }), button(T("Cancel"), "btn-secondary", [say] { say(false, ""); })};
  d.onClose = [say] { say(false, ""); }; openDialog(std::move(d)); box->select();
}

// --- forms ------------------------------------------------------------------------------------

N field(string_view label, N control, string_view note) { return add(el("label", "field"), el("span", "field-label", label), control, note.empty() ? N() : el("span", "field-note", note)); }
N input(const InputWant& w) {
  N n = el(w.rows ? "textarea" : "input", w.cls);
  if (w.rows) n->attr("rows", str(w.rows)); else n->attr("type", w.type);
  if (w.max) n->attr("maxlength", str(w.max));
  if (!w.value.empty()) n->setValue(w.value);
  if (!w.placeholder.empty()) n->attr("placeholder", w.placeholder);
  if (!w.label.empty()) n->label(w.label);
  return n;
}
Check checkLine(string_view label, bool checked) { Check c; c.wrap = el("label", "check-line"); c.box = el("input"); c.box->attr("type", "checkbox"); c.box->setChecked(checked); add(c.wrap, c.box, label); return c; }
void setToggle(Node* t, bool on) { t->attr("aria-checked", on ? "true" : "false"); }
bool toggled(Node* t) { return t->get("aria-checked") == "true"; }
N toggle(string_view label, bool on, std::function<void(bool, Got)> save) {
  N n = el("button", "toggle"); n->attr("type", "button")->attr("role", "switch"); n->label(label); setToggle(n.get(), on);
  n->click([n = n.get(), save] { bool next = !toggled(n); setToggle(n, next); N keep(n); save(next, [keep, next](const Reply& r) { if (!r.ok) { setToggle(keep.get(), !next); feedback(r); } }); });
  return n;
}
N select(const vector<std::pair<string, string>>& options, const string& value, string_view label, std::function<void(const string&)> change) {
  N n = el("select", "select-input"); if (!label.empty()) n->label(label);
  for (auto& o : options) { N one = el("option", "", o.second); one->attr("value", o.first); n->append(one); }
  n->setValue(value); if (change) n->on(Ev::Change, [n = n.get(), change](Event&) { string v = n->value(); change(v); }); return n;
}
ErrorLine errorLine() { ErrorLine e; e.node = el("p", "form-error hidden"); e.node->attr("role", "alert"); return e; }
void ErrorLine::say(const string& text, Node* box, bool good) const { node->text(text); node->cls(string(good ? "form-good" : "form-error") + (text.empty() ? " hidden" : "")); if (!text.empty() && box) box->focus(); }

// --- games ------------------------------------------------------------------------------------

N coverFor(const Json& game) { // its name on a flat color of its own
  string name = game["name"].s(); if (name.empty()) name = game["placeId"].text(); int hash = 0;
  for (char16_t c : toUtf16(name)) { hash = (int)((u32)hash * 31u + c); }
  N cover = el("span", "cover", plainName(game["name"].s())); cover->css("background", "hsl(" + str((int)(std::abs((long long)hash) % 360)) + ", 38%, 38%)"); return cover;
}
string thumbUrl(const Json& g, int size) { if (!g["thumbnail"] || !g["placeId"]) return ""; return NET + "api/thumbnails/" + urlPart(g["placeId"].text()) + "?v=" + urlPart(g["thumbnail"].text()) + (size ? "&size=" + str(size) : ""); }
double scale() { return D ? D->scale : 1; }
N gameThumb(const Json& g, string_view cls) {
  N thumb = el("span", cls.empty() ? "game-card-thumb" : cls); string src = thumbUrl(g, scale() > 1.6 ? 512 : 256);
  if (src.empty()) return add(thumb, coverFor(g));
  N img = el("img"); Json small = with({{"name", g["name"]}, {"placeId", g["placeId"]}});
  img->on(Ev::Error, [thumb = thumb.get(), small](Event&) { thumb->replace({coverFor(small)}); }); img->src(src); return add(thumb, img);
}
std::unordered_map<string, Vote> votes;
N voteBar(const string& id) { N bar = el("span", "vote-bar empty"); bar->attr("data-place", id); bar->append(el("span", "vote-fill")); paintBar(bar.get()); return bar; }
void paintBar(Node* bar) {
  auto v = votes.find(bar->get("data-place")); int total = v == votes.end() ? 0 : v->second.up + v->second.down, share = total ? (int)round(v->second.up * 100. / total) : 0;
  bar->toggle("empty", total == 0); bar->kids[0]->css("width", str(share) + "%"); bar->attr("role", "img");
  string say = total ? T("{0}% liked, {1}", share, plural(total, "vote", "votes")) : T("No votes yet"); bar->tip(say); bar->label(say);
}
void paintBars() { for (auto& b : D->body->qa(".vote-bar[data-place]")) paintBar(b.get()); }
N gameCard(const Json& g, string_view line) {
  N card = link({"game", gameParams(g)}, "game-card"); string id = g["placeId"].text(); if (line.empty()) card->attr("data-place", id);
  N name = el("span", "game-card-name", g["name"].s()); name->tip(g["name"].s());
  return add(card, gameThumb(g), name, g["price"] && line.empty() ? priceNode(g["price"], "game-card-price") : N(), el("span", "game-card-players", line.empty() ? T("{0} Playing", number(g["playing"].n())) : string(line)),
    add(el("span", "game-card-vote"), icon("thumb"), voteBar(id), icon("thumb", "thumb-down")));
}
void paintPlayers(const Json& games) {
  for (auto& card : D->body->qa(".game-card[data-place]")) for (auto& g : games.items()) if (g["placeId"].text() == card->get("data-place")) { if (N n = card->q(".game-card-players")) { string t = T("{0} Playing", number(g["playing"].n())); if (n->textContent() != t) n->text(t); } break; }
}
N skeletonCards(int n) { N t = el("div", "game-row-track"); for (int i = 0; i < n; i++) t->append(add(el("span", "game-card skeleton"), el("span", "game-card-thumb"), el("span", "game-card-name"))); return t; }
N sectionHead(string_view title, Go more, string_view moreText) { return add(el("div", "container-header"), el("h2", "", title), more ? link(more, "btn btn-primary btn-xs btn-more", moreText.empty() ? T("See All") : string(moreText)) : N()); }
N scroller(const vector<N>& nodes, string_view cls) {
  N track = add(el("div", "game-row-track"), nodes); Node* t = track.get();
  auto by = [t](int sign) { return [t, sign] { t->scrollTo(t->scrollX + sign * (t->viewW() - 150), t->scrollY, true); }; };
  N prev = iconButton("prev", T("Scroll left"), "scroller prev", by(-1)), next = iconButton("next", T("Scroll right"), "scroller next", by(1));
  prev->attr("tabindex", "-1"); next->attr("tabindex", "-1"); // keys move along the cards instead
  auto update = [t, p = prev.get(), n = next.get()](Event&) { p->setDisabled(t->scrollX <= 2); n->setDisabled(t->scrollX + t->viewW() >= t->fullW - 2); };
  track->on(Ev::Scroll, update); track->on(Ev::Resize, update);
  return add(el("div", cls.empty() ? "game-row" : "game-row " + string(cls)), prev, track, next);
}
N gameRow(string_view title, const vector<Json>& games, Go all) { vector<N> cards; for (auto& g : games) cards.push_back(gameCard(g)); return add(el("section", "section"), sectionHead(title, all), scroller(cards)); }
N gameGrid(const vector<Json>& games) { N n = el("div", "game-grid"); for (auto& g : games) n->append(gameCard(g)); return n; }

// --- tabs, side menus, pages --------------------------------------------------------------------

void Tabs::select(const string& key) {
  current = panels.count(key) ? key : keys.empty() ? "" : keys[0];
  for (auto& k : keys) { panels[k]->hide(k != current); buttons[k]->attr("aria-selected", k == current ? "true" : "false"); }
  if (onShow) { auto f = onShow; f(current, panels[current]); }
}
TabsRef pageTabs(const vector<Entry>& entries, std::function<void(const string&, N)> onShow) {
  auto t = std::make_shared<Tabs>(); t->bar = el("div", "rbx-tabs"); t->bar->attr("role", "tablist"); t->onShow = std::move(onShow);
  for (auto& e : entries) {
    N tab = el("button", "rbx-tab"); tab->attr("type", "button")->attr("role", "tab"); add(tab, el("span", "", e.label), e.count ? el("span", "count", number(e.count)) : N());
    string key = e.key; tab->click([t, key] { t->select(key); }); t->bar->append(tab); t->buttons[key] = tab; t->panels[key] = el("div", "tab-panel"); t->panels[key]->attr("role", "tabpanel"); t->keys.push_back(key);
  }
  return t;
}
void sideMenu(Node* nav, const vector<Entry>& entries, const string& current, std::function<void(const string&)> pick) {
  vector<N> all;
  for (auto& e : entries) {
    if (e.heading) { all.push_back(el("h3", "side-heading", e.label)); continue; }
    N n = el("button", "side-tab", e.label); n->attr("type", "button")->attr("data-key", e.key); if (e.count) n->append(el("span", "menu-count", str(e.count)));
    if (e.key == current) n->attr("aria-current", "page"); string key = e.key; n->click([pick, key] { pick(key); }); all.push_back(n);
  }
  nav->replace(all);
}
N pager(int page, int pages, std::function<void(int)> go) {
  N nav = el("nav", "rbx-pager"); nav->label(T("Pages"));
  auto arrow = [&](const char* name, const string& label, int target, bool off) { N n = iconButton(name, label, "", [go, target] { go(target); }); n->setDisabled(off); return n; };
  InputWant w; w.type = "number"; w.value = str(page); w.label = T("Page"); N box = input(w); box->attr("min", "1")->attr("max", str(pages));
  box->on(Ev::KeyDown, [go, pages, box = box.get()](Event& e) { if (e.key == "Enter") go(std::min(pages, std::max(1, (int)toInt(box->value(), 1)))); });
  return add(nav, arrow("first", T("First page"), 1, page <= 1), arrow("prev", T("Previous page"), page - 1, page <= 1), el("span", "", T("Page")), box, el("span", "", T("of {0}", number(pages))), arrow("next", T("Next page"), page + 1, page >= pages), arrow("last", T("Last page"), pages, page >= pages));
}

// --- menus under buttons --------------------------------------------------------------------------

static N openList, openedBy;
Node* popoverOpen() { return openList.get(); }
bool closePopover() { if (!openList) return false; N l = openList, o = openedBy; openList = openedBy = nullptr; l->hide(); o->attr("aria-expanded", "false"); return true; }
N popover(N opener, std::function<void(N)> fill, string_view cls) {
  N list = el("div", cls.empty() ? "popover hidden" : "popover hidden " + string(cls)); opener->attr("aria-expanded", "false")->attr("aria-haspopup", "true"); Node* l = list.get(); Node* o = opener.get();
  opener->on(Ev::Click, [l, o, fill](Event& e) {
    e.stop(); bool opening = l->isHidden(); closePopover(); if (!opening) return;
    l->clear(); fill(N(l)); l->hide(false); o->attr("aria-expanded", "true"); openList = N(l); openedBy = N(o);
  });
  list->on(Ev::Click, [](Event& e) { if (e.target->closest("a, .menu-list button")) closePopover(); });
  return list;
}
void menuRows(Node* list, const vector<Row>& rows) {
  for (auto& r : rows) {
    if (r.gone) continue;
    if (!r.go.page.empty()) { list->append(link(r.go, r.cls, r.label)); continue; }
    N n = el("button", r.cls, r.label); n->attr("type", "button"); Go g = r.go; n->click([g] { g.run(); }); list->append(n);
  }
}
N moreMenu(const vector<Row>& rows, string_view label) { N opener = iconButton("more", label.empty() ? T("More") : string(label), "more-button"); N list = popover(opener, [rows](N l) { menuRows(l.get(), rows); }, "menu-list"); return add(el("div", "more-menu"), opener, list); }

// --- people ----------------------------------------------------------------------------------------

string presenceOf(const Json& p) { if (!p.isObject()) return "offline"; if (p["presence"]) return p["presence"].s(); return p["online"] || p["gameId"] ? "game" : "offline"; }
string presenceWord(const Json& p) {
  string w = presenceOf(p); if (w != "game") return w == "studio" ? T("In Studio") : w == "online" ? T("Online") : T("Offline");
  const Json& where = p["online"].isObject() && p["online"]["gameName"] ? p["online"] : p; string name = where["gameName"].s();
  return name.empty() ? T("In a game") : where["privateServer"] ? T("{0} (private server)", name) : name;
}
static std::unordered_map<string, string> avatarVersions;
string avatarUrl(const Json& id, int size, bool head) { string u = id.text(), s = str(size); auto v = avatarVersions.find(u); return NET + "avatar-thumbnail/image?userId=" + urlPart(u) + "&width=" + s + "&height=" + s + (head ? "&head=1" : "") + (v != avatarVersions.end() ? "&v=" + v->second : ""); }
void newAvatar(const Json& id) {
  string u = id.text(), v = str((long long)nowMs()), start = NET + "avatar-thumbnail/image?userId=" + u + "&"; avatarVersions[u] = v;
  for (auto& img : D->body->qa("img")) { string url = img->picture ? img->picture->url : ""; if (!starts(url, start)) continue; size_t at = url.rfind("&v="); if (at != string::npos) url.resize(at); img->src(url + "&v=" + v); }
}
int sizeFrom(const vector<int>& sizes, double px) { for (int s : sizes) if (s >= px * .95) return s; return sizes.back(); }
void whenSized(Node* box, std::function<void(double)> choose) { auto done = std::make_shared<bool>(false); box->on(Ev::Resize, [box, choose, done](Event&) { float w = box->w - box->pad[1] - box->pad[3]; if (*done || w <= 0) return; *done = true; choose(w * scale()); }); }
N avatarPicture(const Json& id, const string& name, string_view cls, bool whole) {
  string letter = "?"; if (!name.empty()) { size_t at = 0; nextLetter(name, at); letter = upperText(name.substr(0, at)); }
  N box = add(el("span", cls.empty() ? "headshot" : "headshot " + string(cls)), el("span", "avatar-letter", letter)); if (!(id.n() > 0)) return box; // guests
  N img = el("img"); Node *b = box.get(), *i = img.get();
  img->on(Ev::Load, [b](Event&) { b->addClass("has-picture"); }); img->on(Ev::Error, [i](Event&) { N keep(i); loop::post([keep] { keep->remove(); }); });
  whenSized(b, [i, id, whole](double px) { i->src(avatarUrl(id, sizeFrom({60, 100, 150, 250, 420}, px), !whole)); }); return add(box, img);
}
N personPicture(const Json& p, string_view cls, bool whole) { string where = presenceOf(p); return add(el("span", "picture-wrap p-" + where), avatarPicture(p["userId"], p["name"].s(), cls, whole), add(el("span", "presence-dot"), hasIcon("in-" + where) ? icon("in-" + where) : N())); }
string bcName(const string& t) { return t == "BC" ? T("Builders Club") : t == "TBC" ? T("Turbo Builders Club") : t == "OBC" ? T("Outrageous Builders Club") : ""; }
// The club's sign from the server; our own drawing where it has none.
static std::set<string> noClubArt;
N bcTag(const string& tier, bool little) {
  string name = bcName(tier); if (name.empty()) return N(); string low = lower(tier), file = low + (little ? "-sign" : "") + (theme::dark() ? "-light" : "");
  N tag = el("span", "bc-tag bc-" + low); tag->tip(name); tag->label(name); Node* t = tag.get();
  auto own = [t, low, tier, little] { t->clear(); t->append(icon(low)); if (!little) t->append(el("b", "", tier)); };
  if (noClubArt.count(file)) { own(); return tag; }
  N img = el("img", little ? "club-sign little" : "club-sign"); img->on(Ev::Error, [own, file](Event&) { noClubArt.insert(file); loop::post(own); });
  img->src(NET + "api/launcher/art/club/" + file + ".svg"); tag->addClass("art"); return add(tag, img);
}
N clubSign(const string& key) { return bcTag(upper(key), true); }
N adminTag() { return el("span", "admin-tag", T("Admin")); }

// --- ROBUX -----------------------------------------------------------------------------------------
// The Robux sign and the badge icons of 2017 are pictures only the server has;
// without them, "R$" in a ring.

static PictureRef artProbe; static int artTimer = 0;
void findArt() {
  auto show = [](bool yes) { if (yes) D->root->addClass("has-art"); else D->root->removeClass("has-art"); };
  show(!store::get("rbx2017.art").empty()); artProbe = Document::loadPicture(NET + "api/launcher/art/robux.svg"); loop::cancel(artTimer);
  artTimer = loop::every(250, [show] { if (!artProbe || artProbe->busy) return; bool yes = artProbe->have(); loop::cancel(artTimer); artTimer = 0; if (!yes) artProbe = nullptr; show(yes); store::set("rbx2017.art", yes ? "1" : ""); });
}
N badgePicture(const string& key) {
  N img = el("img", "site-badge"); Node* i = img.get();
  img->on(Ev::Error, [i](Event&) { N keep(i); loop::post([keep] { if (keep->parent) keep->replaceWith(add(el("span", "site-badge no-picture"), icon("trophy"))); }); });
  img->src(NET + "api/launcher/art/badges/" + urlPart(key) + ".svg"); return img;
}
N rbxBadge(string_view size) { N b = el("span", size.empty() ? "rbx-badge" : "rbx-badge " + string(size), "R$"); b->attr("aria-hidden", "true"); return b; }
N priceNode(const Json& price, string_view cls) {
  if (price) return robuxNode(price.n(), cls); bool free = price.isNumber();
  return el("span", string("item-price") + (cls.empty() ? "" : " " + string(cls)) + (free ? "" : " off-sale"), free ? T("Free") : T("Off Sale"));
}
N robuxNode(double amount, string_view cls) { N said = el("span", "", number(amount)); said->label(number(amount) + " ROBUX"); return add(el("span", string("item-price") + (cls.empty() ? "" : " " + string(cls))), rbxBadge("small"), said); }

// --- ads -------------------------------------------------------------------------------------------

static std::map<string, Json> lastAds;
static void showAd(Node* slot, const string& size, const Json& ad) {
  int w = size == "leaderboard" ? 728 : size == "skyscraper" ? 160 : 300, h = size == "leaderboard" ? 90 : size == "skyscraper" ? 600 : 250;
  N frame = link([ad] {
    launcher::adClicked(ad["id"].s()); const Json& l = ad["link"]; string kind = l["kind"].s();
    if (kind == "url") { if (!launcher::openPage(l["url"].s())) feedback("That link cannot be opened."); }
    else if (l["id"] && (kind == "game" || kind == "group" || kind == "item")) go(kind, with({{"id", l["id"].text()}}));
  }, "spot-link");
  N img = el("img"); img->attr("width", str(w))->attr("height", str(h)); img->attr("alt", ad["title"].s(T("Advertisement")));
  img->on(Ev::Error, [slot, size](Event&) { lastAds[size] = Json(); slot->hide(); });
  string path = ad["image"].s(); if (starts(path, "/")) path.erase(0, 1); img->src(NET + path);
  slot->replace({add(frame, img), el("span", "spot-note", T("Advertisement"))}); slot->hide(false);
}
N adSlot(const string& size) {
  N slot = el("aside", string("spot spot-") + (size == "leaderboard" ? "wide" : size == "skyscraper" ? "tall" : "box") + " hidden"); slot->label(T("Advertisement"));
  if (lastAds[size]) showAd(slot.get(), size, lastAds[size]); // holds the place, so the page doesn't jump
  launcher::ad(size, [slot, size](const Reply& r) {
    Json ad = r.data["ad"]; lastAds[size] = ad; if (!ad) { slot->hide(); return; }
    showAd(slot.get(), size, ad);
    // Counted once half of it has been on screen for a second, or when it is clicked before that.
    auto told = std::make_shared<bool>(false); string id = ad["id"].s(); auto report = [told, id] { if (*told) return; *told = true; launcher::adSeen(id); };
    slot->on(Ev::Click, [report](Event& e) { if (e.target->closest(".spot-link")) report(); });
    auto timer = std::make_shared<int>(0), seen = std::make_shared<int>(0);
    *timer = loop::every(500, [slot, report, timer, seen, told] {
      if (!slot->connected() || *told) { loop::cancel(*timer); return; }
      Rect b = slot->box(); float in = std::max(0.f, std::min(b.y + b.h, D->h) - std::max(b.y, 42.f)); bool there = slot->visible() && !covered() && D->host && b.h > 0 && in >= b.h / 2;
      *seen = there ? *seen + 1 : 0; if (*seen >= 3) { loop::cancel(*timer); report(); }
    });
  });
  return slot;
}

// --- clocks ------------------------------------------------------------------------------------------

static bool covered_ = false; static vector<std::pair<int, Fn>> due_;
bool covered() { return covered_; }
void cover(bool on) { if (covered_ == on) return; covered_ = on; D->covered = on; D->body->toggle("in-game", on); if (!on) { D->invalidate(); auto list = std::move(due_); due_.clear(); for (auto& w : list) w.second(); } }
int every(double ms, Fn work) { static int next = 0; int id = ++next; return loop::every(ms, [id, work] { if (!covered_) { work(); return; } for (auto& d : due_) if (d.first == id) return; due_.push_back({id, work}); }); }
void dropped(const string& line) { app::log("launcher", line); }

void init() { // once, for the window's document: a click beside an open menu closes it
  D->root->on(Ev::Click, [](Event& e) { if (openList && !openList->contains(e.target)) closePopover(); });
  findArt();
}
}
