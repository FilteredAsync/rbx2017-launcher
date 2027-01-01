#include "pages/core.h"
#include "app/tailscale.h"
#include "app/theme.h"
#include "plat/sys.h"

using namespace ui;

Json state; Me me; bool guest = false; string screen = "start";
Json robux, lastGames = Json::list(), onlinePlayers = Json::list(), friendData;
static std::map<string, int> counts;
const string NAME_HELP = "Usernames are 3 to 20 letters, digits or underscores.";
const string SITE = "https://www.rbx2017.com";

bool nameFits(const string& n) { return matches(n, "[A-Za-z0-9_]{3,20}"); }
bool extras() { return D->root->hasAttr("data-extras"); }
string hostOf(const string& url) { Url u(has(url, "://") ? url : "http://" + url); return u.ok ? lower(u.host) : ""; }
string serverAddress() { return state["clientConfig"]["centralUrl"].s(app::server()); }
void openSite(const string& path) { if (!launcher::openPage(SITE + path)) feedback("That link cannot be opened."); }
void setStatus(const string& id, const string& text, const string& kind) { if (N n = byId(id)) { n->text(text); n->cls(kind.empty() ? "status" : "status " + kind); } }

// --- pages ----------------------------------------------------------------------------------

static std::map<string, Page> pages;
Place current; int visit = 0;
static vector<Place> trail; // the places before this one, for Back

void definePage(const string& name, Page p) { if (p.tab == "?") p.tab = name; if (p.left == "?") p.left = name; pages[name] = std::move(p); }
bool hasPage(const string& name) { return pages.count(name) > 0; }
N pageRoot(const string& name) { return byId("page-" + name); }
bool showing(const string& name) { return screen == "shell" && current.name == name; }

// A whole game in the params (from a card) counts as its place ID.
static Json plainParams(const Json& p) { Json out = p.isObject() ? p : Json::object(); if (out["game"].isObject()) { string id = out["game"]["placeId"].text(); out.remove("game"); out.set("id", id); } return out; }
static void mark(Node* link, bool on) { if (on) link->attr("aria-current", "page"); else link->unattr("aria-current"); }
static void markPlace() { // the header's tab and the column's entry for the page showing
  if (!current.ok()) return; const Page& p = pages[current.name];
  bool own = me && current.name == "profile" && current.params["id"].text() == me.id(); string left = own ? "profile" : p.left;
  for (auto& n : byId("header")->qa(".header-nav a")) mark(n.get(), n->get("data-page") == p.tab && !p.tab.empty());
  for (auto& n : byId("left-col")->qa("[data-page]")) mark(n.get(), n->get("data-page") == left && (left != "profile" || own));
  byId("header-back")->setDisabled(trail.empty());
}
void go(const string& name, Json params, How how) {
  if (!hasPage(name)) return;
  bool same = current.ok() && current.name == name && plainParams(current.params) == plainParams(params);
  if (current.ok() && !same && !how.replace) { Place p = current; p.scroll = byId("pages")->scrollY; trail.push_back(p); if (trail.size() > 60) trail.erase(trail.begin()); }
  openPlace({name, std::move(params)}, how);
}
static vector<Node*> focusables(Node* root) { return root ? D->focusable(root) : vector<Node*>(); }
static void focusEl(Node* n) { if (!n) return; D->setFocus(n, true); n->scrollIntoView(); }
static void focusPage() { N r = pageRoot(current.name); if (r && !r->contains(D->focus.get())) { auto all = focusables(r.get()); if (!all.empty()) focusEl(all[0]); } }

// Back to where it was scrolled, as soon as the page is long enough for it.
static void scrollBack(float y, int at, int tries) {
  N p = byId("pages"); if (at != visit || !p) return; D->update(); p->scrollTo(0, y);
  if (p->scrollY < y - 1 && tries > 0) loop::after(60, [y, at, tries] { scrollBack(y, at, tries - 1); });
}
void openPlace(Place place, How how) {
  if (!hasPage(place.name)) return;
  if (screen != "shell") showScreen("shell");
  if (current.ok() && pages[current.name].leave) pages[current.name].leave();
  N before = current.ok() && current.name != place.name && !pages[current.name].keeps ? pageRoot(current.name) : N();
  current = place; int at = ++visit; closePopover();
  for (auto& m : D->body->qa(".container-main")) m->hide(m != pageRoot(place.name));
  if (before) before->clear(); // what does not show needs no memory
  N main = pageRoot(place.name); markPlace(); byId("pages")->scrollTo(0, 0);
  Page& p = pages[place.name];
  if (!p.needsAccount.empty() && !me) accountNeeded(main.get(), T(p.needsAccount)); else p.show(main, place.params);
  if (at != visit) return;
  if (how.scroll > 0) scrollBack(how.scroll, at, 40);
  if (how.focus && navByKeys()) loop::post([at] { if (at == visit) { D->update(); focusPage(); } });
}
void redraw() { if (!current.ok()) return; How h; h.scroll = byId("pages")->scrollY; h.focus = false; openPlace(current, h); }
bool back() {
  bool any = !trail.empty(); if (any) { Place p = trail.back(); trail.pop_back(); How h; h.scroll = p.scroll; openPlace(p, h); }
  byId("header-back")->setDisabled(trail.empty()); return any;
}
void forgetPlaces() { trail.clear(); current = Place(); ++visit; }
// Into the pages, from the start or the log in screen.
void enterShell(Place place) {
  if (!place.ok()) { if (current.ok() && pages[current.name].needsAccount.empty()) place = current; else place = {"home", Json::object()}; }
  trail.clear(); updateIdentity(); openPlace(place); findGames(); refreshPeople(true); refreshCounts(); openLink(); afterEntering();
}
void setParams(Json params) { current.params = std::move(params); markPlace(); }
void updatePage() { if (screen == "shell" && current.ok() && pages[current.name].update && (pages[current.name].needsAccount.empty() || me)) pages[current.name].update(); }
void accountNeeded(Node* root, const string& text) {
  root->replace({add(el("div", "section-content need-account"), el("p", "", text), add(el("div", "button-row"), button(T("Sign Up"), "btn-green", [] { openSignIn("signup"); }), button(T("Log In"), "btn-secondary", [] { openSignIn("signin"); })))});
}
void showScreen(const string& name) {
  screen = name; byId("screen-start")->hide(name != "start"); byId("screen-account")->hide(name != "account"); byId("shell")->hide(name != "shell"); D->body->toggle("on-account", name == "account");
}

// --- who you are ------------------------------------------------------------------------------

void updateIdentity() {
  renderHeaderAccount(); renderLeftCol();
  if (!me || !robux || robux["userId"].l() != me.userId) robux = Json();
  showRobux(robux); refreshRobux(); renderAccountSettings(); loadAccountPrefs(); chatDock::identity();
}
double counted(const string& what) { return counts[what]; }
void showCounts(const Json& next) {
  for (auto& e : next.entries()) counts[e.first] = e.second.i(); if (!me) counts.clear();
  int requests = me && friendData ? (int)friendData["incoming"].size() : 0;
  auto set = [](const char* id, int n) { if (N b = byId(id)) { b->text(n > 99 ? "99+" : str(n)); b->hide(!n); } };
  set("bell-count", counts["chat"] + counts["messages"] + requests); set("nav-friends", requests); set("nav-messages", counts["messages"]); set("nav-chat", counts["chat"]); set("nav-trade", counts["trades"]);
}
struct Left { const char *page, *icon, *label, *count; };
static const Left LEFT[] = {{"home", "home", "Home", ""}, {"profile", "person", "Profile", ""}, {"messages", "mail", "Messages", "nav-messages"}, {"friends", "people", "Friends", "nav-friends"}, {"avatar", "avatar", "Avatar", ""}, {"inventory", "bag", "Inventory", ""}, {"trade", "trade", "Trade", "nav-trade"}, {"groups", "groups", "Groups", ""}};

void renderLeftCol() {
  N col = byId("left-col"); string name = me ? me.name : T("Guest");
  N user = add(me ? link({"profile", with({{"id", me.id()}})}, "left-col-user") : link([] { openSignIn("signin"); }, "left-col-user"), el("span", "left-col-name", name)), list = el("ul");
  auto entry = [&](N l, const char* count) { if (*count) { N b = el("span", "menu-count hidden"); b->setId(count); l->append(b); } N li = add(el("li"), l); list->append(li); return li; };
  for (auto& p : LEFT) {
    string page = p.page; N l = add(link([page] { go(page, page == "profile" && me ? with({{"id", me.id()}}) : Json::object()); }), icon(p.icon), el("span", "", T(p.label)));
    l->attr("data-page", page); entry(l, p.count)->cls(string("nav-") + p.icon);
  }
  entry(add(link([] { openSite("/forum"); }), icon("forum"), el("span", "", T("Forum"))), "");
  col->replace({user, list});
  if (me && !me.offline) {
    N club = link({"robux", with({{"tab", "club"}})}, "btn btn-primary left-col-bc", T("Upgrade Now")); col->append(club);
    launcher::economy("GET", "membership", Json(), [club](const Reply& r) { if (r.ok && r.data["tier"]) club->text(T("Builders Club")); });
  }
  markPlace(); showCounts(Json::object());
}

// Requests answered right here, unread messages and unread chats.
static void fillNotifications(N list) {
  N body = add(el("div", "notifications-body"), loadingState()); add(list, el("div", "notifications-head", T("Notifications")), body);
  struct Three { Reply friends, mail, chats; int left = 3; }; auto t = std::make_shared<Three>();
  auto done = [t, body] {
    if (--t->left) return; body->clear();
    auto row = [&](const Json& person, const string& text, Go to, const string& when) {
      N words = add(link(to, "notification-text"), el("b", "", person["name"].s()), " " + text, when.empty() ? N() : el("span", "notification-when", whenText(when))); words->click([] { closePopover(); });
      N line = add(el("div", "notification"), avatarPicture(person["userId"], person["name"].s()), words); body->append(line); return line;
    };
    int n = 0;
    for (auto& p : t->friends.data["incoming"].items()) {
      if (n++ >= 10) break; N buttons = el("div", "notification-buttons"); string name = p["name"].s();
      auto answer = [buttons, name](const char* verb) { string v = verb; return [buttons, name, v] { launcher::friendAction(v, with({{"name", name}}), [buttons, v](const Reply& r) { buttons->replace({el("span", "text-secondary", r.ok ? (v == "accept" ? T("You are friends now.") : T("Ignored.")) : r.say())}); refreshPeople(true); chatDock::friendsChanged(); }); }; };
      row(p, T("wants to be your friend."), {"profile", with({{"id", p["userId"].text()}})}, "")->append(add(buttons, button(T("Accept"), "btn-primary btn-xs", answer("accept")), button(T("Ignore"), "btn-secondary btn-xs", answer("decline"))));
    }
    n = 0; for (auto& m : t->mail.data["messages"].items()) { if (m["read"] || m["mine"]) continue; if (n++ >= 5) break; row(m["from"], T("sent you a message: {0}", m["subject"].s()), {"messages", with({{"read", m["id"]}})}, m["at"].s()); }
    n = 0; for (auto& c : t->chats.data["conversations"].items()) { if (!c["unread"] || !c["last"]) continue; if (n++ >= 5) break; Json id = c["id"]; row(with({{"userId", c["last"]["from"]}, {"name", c["last"]["name"]}}), T("in chat: {0}", c["last"]["text"].s()), [id] { chatDock::open(id); }, c["last"]["at"].s()); }
    if (body->kids.empty()) body->append(el("p", "notifications-none", t->friends.ok ? T("Nothing new.") : t->friends.say()));
  };
  launcher::friends([t, done](const Reply& r) { t->friends = r; done(); });
  launcher::talk("GET", "messages?folder=inbox&page=1", Json(), [t, done](const Reply& r) { t->mail = r; done(); });
  launcher::talk("GET", "chat", Json(), [t, done](const Reply& r) { t->chats = r; done(); });
}

// The bar's right side: your name, notifications, R$ and the menu.
void renderHeaderAccount() {
  N box = byId("header-account"); closePopover(); box->clear();
  if (!me) {
    N in = button(T("Log In"), "header-link", [] { openSignIn("signin"); }), up = button(T("Sign Up"), "header-link green", [] { openSignIn("signup"); }); in->removeClass("btn"); up->removeClass("btn"); add(box, in, up);
  } else {
    N name = link({"profile", with({{"id", me.id()}})}, "header-name", me.name); if (me.offline) name->tip(T("The server can’t be reached"));
    N bell = iconButton("bell", T("Notifications"), "header-icon"); bell->setId("header-bell"); N bc = el("span", "header-count hidden"); bc->setId("bell-count"); bell->append(bc);
    N money = add(el("button", "header-robux hidden"), rbxBadge("white"), el("span")); money->attr("type", "button"); money->setId("header-robux");
    add(box, name, add(el("div", "header-item"), bell, popover(bell, fillNotifications, "notifications")), add(el("div", "header-item"), money, popover(money, [](N l) { menuRows(l.get(), {{T("Earn ROBUX"), {"robux", with({{"tab", "robux"}})}}, {T("Transactions"), {"robux", with({{"tab", "transactions"}})}}, {T("Builders Club"), {"robux", with({{"tab", "club"}})}}}); }, "menu-list")));
  }
  N gear = iconButton("cog", T("Menu"), "header-icon"); gear->setId("header-gear");
  add(box, add(el("div", "header-item"), gear, popover(gear, [](N l) {
    menuRows(l.get(), {{T("Settings"), {"settings"}}, {T("Open Studio"), [] { openStudio(); }}, {T("Play a File"), [] { playFile(); }, "radon-only"}, {musicVolume() > 0 ? T("Mute Music") : T("Play Music"), [] { toggleMusic(); }}, {T("Log Out"), [] { signOutHere(); }, "", !me}});
  }, "menu-list")));
}

// --- R$ -----------------------------------------------------------------------------------------

void refreshRobux() {
  if (!me || me.offline) { showRobux(Json()); return; }
  i64 id = me.userId;
  launcher::robux([id](const Reply& r) {
    if (!me || me.userId != id) return;
    if (r.ok) { if (r.data["balance"].isNumber()) { Json d = r.data; d.set("userId", (double)id); showRobux(d); } else showRobux(Json()); return; }
    if (!robux || r.status == 404) showRobux(Json()); // offline, or a server without R$: the count goes
  });
}
void showRobux(const Json& next) {
  robux = next; N n = byId("header-robux"); if (!n) return; n->hide(!next); if (!next) return;
  string t = "R$ " + number(next["balance"].n()); n->tip(t); n->label(t); n->last()->text(shortNumber(next["balance"].n()));
}
void setBalance(const Json& b) { if (robux && b.isNumber()) { Json r = robux; r.set("balance", b); showRobux(r); } else refreshRobux(); }

// --- search ---------------------------------------------------------------------------------------

static const char* SEARCH_IN[] = {"Games", "Catalog", "People", "Groups"};
static int searchChosen = 0;
static void searchFor(int where, const string& q) {
  if (where == 0) go("games", with({{"q", q}})); else if (where == 1) go("catalog", with({{"keyword", q}}));
  else if (where == 2) { string s; for (char c : q) if (isalnum((u8)c) || c == '_') s += c; go("friends", with({{"q", cut(s, 20)}})); } else go("groups", with({{"q", q}}));
}
static vector<int> searchOrder() {
  const string& p = current.name; int first = p == "catalog" || p == "item" || p == "inventory" ? 1 : p == "friends" || p == "profile" ? 2 : p == "groups" || p == "group" ? 3 : 0;
  vector<int> o = {first}; for (int i = 0; i < 4; i++) if (i != first) o.push_back(i); return o;
}
static void search(int i) { N box = byId("search-box"); string q = cutText(trim(box->value()), 50); if (q.empty()) return; int where = searchOrder()[i]; box->blur(); searchFor(where, q); }
static void drawSearch() {
  N box = byId("search-box"), menu = byId("search-menu"); string q = trim(box->value()); bool show = !q.empty() && box->focused(); menu->hide(!show); box->attr("aria-expanded", show ? "true" : "false"); menu->clear(); if (!show) return;
  auto order = searchOrder();
  for (int i = 0; i < 4; i++) { N o = add(el("li", i == searchChosen ? "selected" : ""), fill(T("Search “{0}” in {1}"), {el("b", "", q), words(T(SEARCH_IN[order[i]]))})); o->attr("role", "option"); o->on(Ev::MouseDown, [i](Event& e) { e.prevent(); e.stop(); loop::post([i] { search(i); }); }); menu->append(o); }
}

// --- what runs in the background, bottom right --------------------------------------------------------

void task(const string& id, const string& text, TaskWant w) {
  static std::map<string, int> timers; N row = D->body->q(".task[data-task=\"" + id + "\"]");
  if (text.empty()) { if (row) row->remove(); return; }
  if (!row) { row = el("div", "task"); row->attr("data-task", id)->attr("role", "status"); byId("tasks")->append(row); }
  if (row->get("data-text") == text && !w.bar) return; // nothing new: its button keeps the focus
  if (w.bar && row->get("data-text") == text) { if (N bar = row->q("progress")) { if (w.share >= 0) bar->attr("value", str(w.share)); else bar->unattr("value"); return; } }
  row->attr("data-text", text); row->cls(w.bad ? "task bad" : "task"); row->replace({el("span", "task-text", text)});
  if (!w.action.empty()) row->append(button(w.action, "btn-secondary btn-xs", w.act));
  if (w.bar) { N bar = el("progress"); bar->attr("max", "1"); if (w.share >= 0) bar->attr("value", str(w.share)); row->append(bar); }
  loop::cancel(timers[id]); if (w.done) timers[id] = loop::after(w.bad ? 12000 : 6000, [row] { row->remove(); });
  if (w.bad) row->append(iconButton("close", T("Close"), "task-close", [row = row.get()] { row->remove(); }));
}

// --- keys and controllers ------------------------------------------------------------------------------
// Arrow keys, Tab, the stick or d-pad move between what can be pressed.

bool navByKeys() { return D->root->hasAttr("data-keys"); }
static void byKeys(bool on) { if (on != navByKeys()) { if (on) D->root->attr("data-keys"); else D->root->unattr("data-keys"); } }
static vector<Node*> navPool() {
  auto of = [](const char* id) { N n = byId(id); return n && !n->isHidden() ? focusables(n.get()) : vector<Node*>(); };
  if (Dialog* d = dialogOpen()) return focusables(d->node.get());
  if (!byId("ban")->isHidden()) return of("ban");
  if (loadingShown()) return of("loading-screen");
  if (screen == "start") return {};
  vector<Node*> all; auto more = [&](vector<Node*> v) { all.insert(all.end(), v.begin(), v.end()); };
  if (screen == "account") { more(of("screen-account")); more(of("tasks")); return all; }
  if (Node* p = popoverOpen()) return focusables(p);
  for (auto* id : {"header", "left-col", "pages", "tasks", "chat-dock"}) more(of(id)); return all;
}
static void moveTo(int dx, int dy) { // the nearest one in that direction
  byKeys(true); auto pool = navPool(); if (pool.empty()) return; Node* from = nullptr; for (auto* n : pool) if (n == D->focus.get()) from = n;
  if (!from) { N p = byId("pages"); Node* to = pool[0]; for (auto* n : pool) if (p->contains(n)) { to = n; break; } focusEl(to); return; }
  Rect b = from->box(); float cx = b.x + b.w / 2, cy = b.y + b.h / 2, best = 1e9; Node* to = nullptr;
  for (auto* n : pool) {
    if (n == from) continue; Rect q = n->box();
    float x = (dx > 0 ? q.x : dx < 0 ? q.x + q.w : q.x + q.w / 2) - (dx > 0 ? b.x + b.w : dx < 0 ? b.x : cx), y = (dy > 0 ? q.y : dy < 0 ? q.y + q.h : q.y + q.h / 2) - (dy > 0 ? b.y + b.h : dy < 0 ? b.y : cy);
    float along = dx ? x * dx : y * dy; if (along < -2) continue; float across = dx ? std::fabs(q.y + q.h / 2 - cy) : std::fabs(q.x + q.w / 2 - cx), score = std::max(0.f, along) + across * 1.6f;
    if (score < best) { best = score; to = n; }
  }
  focusEl(to);
}
void goBack() { // Escape and the controller's B
  if (dismissDialog()) return; if (!byId("ban")->isHidden()) return; if (closePopover()) return; if (loadingShown()) return;
  if (screen == "account") { leaveSignIn(); return; } if (screen != "shell") return;
  N box = byId("search-box"); if (D->focus == box) { box->setValue(""); box->blur(); drawSearch(); return; }
  if (!back() && !showing("home")) go("home");
}
static void switchPage(int step) { // Page Up and Page Down, LB and RB
  if (loadingShown() || dialogOpen() || screen != "shell" || !byId("ban")->isHidden()) return; byKeys(true);
  vector<string> names = {"home", "games", "catalog"}; for (size_t i = 1; i < 8; i++) names.push_back(LEFT[i].page); names.push_back("settings");
  int at = 0; for (size_t i = 0; i < names.size(); i++) if (names[i] == current.name) at = (int)i; string n = names[(at + step + names.size()) % names.size()];
  go(n, n == "profile" && me ? with({{"id", me.id()}}) : Json::object());
}
static bool pageKey(const string& key, Mods m) {
  Node* t = D->focus.get(); string type = t ? t->get("type") : ""; bool typing = t && (t->tag == W_select || t->tag == W_textarea || (t->tag == W_input && type != "checkbox" && type != "radio"));
  if (D->popupOpen()) return false;
  if (key == "Tab") { byKeys(true); return false; }
  if (key == "Escape" || (m.alt && key == "ArrowLeft")) { goBack(); return true; }
  if (m.ctrl && m.shift && lower(key) == "t") { defaultTheme(); return true; }
  if (m.ctrl || m.alt) return false;
  if (key == "Enter" && t && t->tag == W_a) { D->clickOn(t); return true; }
  bool line = t && t->tag == W_input; bool paging = !typing || (line && type != "range" && type != "number"); // in a longer text they scroll
  if (key == "PageUp" && paging) { switchPage(-1); return true; } if (key == "PageDown" && paging) { switchPage(1); return true; }
  int dx = key == "ArrowLeft" ? -1 : key == "ArrowRight" ? 1 : 0, dy = key == "ArrowUp" ? -1 : key == "ArrowDown" ? 1 : 0;
  if (dx || dy) {
    if (t && t == byId("search-box").get() && dy && !byId("search-menu")->isHidden()) { searchChosen = (searchChosen + (dy > 0 ? 1 : 3)) % 4; drawSearch(); return true; }
    if (typing && (!line || type == "range" || type == "number" || dx)) return false;
    moveTo(dx, dy); return true;
  }
  if (!typing && (key == "m")) { toggleMusic(); return true; }
  return false;
}

// A controller works too: stick or d-pad move, A select, B back, X settings, Y
// mutes the music, LB/RB the next page, LT/RT (or the right stick) turn the avatar.
std::function<bool(sys::Pad&)> sys::testPad;
static void gamepad() {
  static bool was[8] = {}, held = false; static double nextRepeat = 0; static int timer = 0, looks = 0;
  sys::Pad p; bool there = sys::testPad ? sys::testPad(p) : D->host && D->host->focused() && !covered() && sys::gamepad(p);
  double wait = there ? 16 : 3000; if (!there && ++looks > 1e6) looks = 0; timer = loop::after(wait, gamepad); if (!there) return;
  auto edge = [&](int i, bool down, auto act) { if (down && !was[i]) { byKeys(true); act(); } was[i] = down; };
  edge(0, p.a, [] { Node* n = D->focus.get(); if (n && !(n->tag == W_input && !isOneOf(n->get("type"), {"checkbox", "radio"}))) D->clickOn(n); });
  edge(1, p.b, [] { goBack(); }); edge(2, p.x, [] { if (screen == "shell" && !loadingShown() && !dialogOpen()) go("settings"); }); edge(3, p.y, [] { toggleMusic(); });
  edge(4, p.lb, [] { switchPage(-1); }); edge(5, p.rb, [] { switchPage(1); });
  if (showing("avatar")) { float turn = p.rt - p.lt + (std::fabs(p.rx) > .25f ? p.rx : 0); if (std::fabs(turn) > .05f) rotateAvatar(turn * .06f); }
  int x = p.dx ? p.dx : std::fabs(p.lx) > .6f ? (p.lx > 0 ? 1 : -1) : 0, y = p.dy ? p.dy : std::fabs(p.ly) > .6f ? (p.ly > 0 ? 1 : -1) : 0; double now = ticksMs();
  if (x || y) { if (now >= nextRepeat) { Node* n = D->focus.get(); if (x && !y && n && n->get("type") == "range") D->key(x > 0 ? "ArrowRight" : "ArrowLeft", {}); else moveTo(y ? 0 : x, y); nextRepeat = now + (held ? 150 : 380); held = true; } } else { held = false; nextRepeat = 0; }
}

// --- the page's frame (the old index.html) ------------------------------------------------------------------

static N withId(N n, const char* id) { n->setId(id); return n; }
static N brand(bool go_) { N b = go_ ? link({"home"}, "brand") : el("div", "brand"); return add(b, el("span", "brand-logo"), el("span", "brand-name", "Radon")); }
static void frame() {
  Node* b = D->body.get(); N dots = add(el("div", "loading-dots"), el("i"), el("i"), el("i"));
  add(N(b), withId(add(el("section"), brand(false), dots, withId(el("p"), "start-status"), withId(el("p"), "start-foot")), "screen-start"));
  add(N(b), withId(add(el("section", "hidden"), brand(false), withId(el("div"), "account-root")), "screen-account"));
  N backButton = withId(iconButton("prev", T("Back"), "header-icon header-back", [] { back(); }), "header-back"); backButton->setDisabled(true);
  N nav = el("nav", "header-nav"); nav->label(T("Pages"));
  struct Top { const char *page, *site, *label; };
  for (auto& t : {Top{"games", "", "Games"}, Top{"catalog", "", "Catalog"}, Top{"", "/develop", "Develop"}, Top{"robux", "", "ROBUX"}}) { string page = t.page, site = t.site; N l = link([page, site] { if (!site.empty()) openSite(site); else go(page); }, "", T(t.label)); if (!page.empty()) l->attr("data-page", page); nav->append(l); }
  N box = withId(input({"search", "", T("Search"), T("Search"), "", 50}), "search-box"), menu = withId(el("ul", "search-menu hidden"), "search-menu"); N send = add(el("button"), icon("search")); send->label(T("Search")); send->attr("tabindex", "-1"); N form = withId(add(el("form", "header-search"), box, send, menu), "header-search");
  box->on(Ev::Input, [](Event&) { searchChosen = 0; drawSearch(); }); box->on(Ev::Focus, [](Event&) { drawSearch(); }); box->on(Ev::Blur, [](Event&) { byId("search-menu")->hide(); }); form->on(Ev::Submit, [](Event& e) { e.prevent(); search(searchChosen); });
  N pill = withId(el("button", "update-pill hidden"), "update-pill"); pill->attr("type", "button");
  N header = withId(add(el("header", "rbx-header"), add(el("div", "header-row"), backButton, withId(brand(true), "brand"), nav, form, add(el("div", "header-right"), pill, withId(el("div", "header-account"), "header-account")))), "header");
  N row = el("div", "page-row"); for (auto* p : {"home", "games", "game", "catalog", "item", "inventory", "friends", "profile", "messages", "avatar", "trade", "groups", "group", "robux", "settings"}) { N m = el("main", "container-main hidden"); m->setId(string("page-") + p); row->append(m); }
  row->append(withId(el("aside"), "page-side"));
  add(N(b), withId(add(el("div", "hidden"), header, withId(el("nav", "left-col"), "left-col"), withId(add(el("div"), row), "pages"), withId(el("div", "hidden"), "chat-dock")), "shell"));
  add(N(b), withId(el("div"), "tasks"), withId(el("section", "hidden"), "ban"), withId(el("div", "feedback bad"), "feedback"));
  N bar = withId(el("progress", "hidden"), "loading-bar"); bar->attr("max", "1"); N cancel = withId(button(T("Cancel"), "btn-secondary"), "loading-cancel"), log = withId(button(T("Open Launcher Log"), "btn-secondary hidden"), "loading-log");
  add(N(b), withId(add(el("section", "hidden"), withId(el("div"), "loading-cover"), withId(el("h1"), "loading-name"), withId(el("p"), "loading-by"), add(el("div", "loading-dots"), el("i"), el("i"), el("i")), withId(el("p"), "loading-status"), withId(el("p", "hidden"), "loading-detail"), bar, withId(add(el("div", "button-row"), cancel, log), "loading-buttons")), "loading-screen"));
}

// --- the state --------------------------------------------------------------------------------------------

static void paintGameRunning() { // the game while it is open, bottom right, with a way to close it
  bool open = gameOpen(); if (loadingShown() && loadingStarted() && !open) hideLoading(); // it closed before its window took over
  string name = lastPlayName(); TaskWant w; w.action = T("Close"); w.act = [] { launcher::stopClient(); };
  task("game", !open || loadingShown() ? "" : name.empty() ? T("The game is open.") : T("{0} is open.", name), w); updateGameViews();
}
void refreshState() {
  bool first = state.isNull(); state = launcher::state();
  if (first) byId("start-foot")->text(T("Launcher {0}", state["version"].s()));
  optionsChanged(); showUpdate(state["update"]); paintGameRunning(); paintHosting(); showFiles(); updateMusic(); updatePage();
}
void refreshCounts() {
  if (!me || me.offline) { showCounts(with({{"chat", 0}, {"messages", 0}, {"trades", 0}})); return; }
  launcher::talk("GET", "counts", Json(), [](const Reply& r) { if (r.ok) showCounts(with({{"chat", r.data["chat"].i()}, {"messages", r.data["messages"].i()}})); });
  launcher::economy("GET", "trades?kind=inbound", Json(), [](const Reply& r) { if (r.ok) showCounts(with({{"trades", (int)r.data["trades"].size()}})); });
}

// --- news ---------------------------------------------------------------------------------------------------
// From the host and from the project; dismissed ones stay hidden on this PC.

static vector<Json> newsList;
vector<string> storedIds(const string& key) { vector<string> o; for (auto& i : Json::parse(store::get(key)).items()) o.push_back(i.text()); return o; }
void storeIds(const string& key, vector<string> ids) { if (ids.size() > 200) ids.erase(ids.begin(), ids.end() - 200); store::set(key, Json::of(ids).dump()); }
static bool in(const vector<string>& v, const string& s) { return std::find(v.begin(), v.end(), s) != v.end(); }
vector<Json> shownNews() { auto gone = storedIds("newsDismissed"); vector<Json> o; for (auto& n : newsList) if (!in(gone, n["id"].s())) o.push_back(n); return o; }
void dismissNews(const Json& item) { auto v = storedIds("newsDismissed"); v.push_back(item["id"].s()); storeIds("newsDismissed", v); updatePage(); }
N newsArticle(const Json& i) { string day = dayText(i["postedAt"].s(), true); return add(el("article", "news-item"), i["title"] ? el("h3", "", i["title"].s()) : N(), el("p", "about-text", i["text"].s()), el("time", "text-secondary", i["source"].s() == "project" ? T("From Radon, {0}", day) : day)); }
static void popNews() {
  if (screen != "shell") return; auto seen = storedIds("newsSeen"), gone = storedIds("newsDismissed"); Json loud; bool fresh = false;
  for (auto& n : newsList) if (!in(seen, n["id"].s())) { fresh = true; if (loud.isNull() && n["level"].s() == "important" && !in(gone, n["id"].s())) loud = n; }
  if (!fresh) return; for (auto& n : newsList) if (!in(seen, n["id"].s())) seen.push_back(n["id"].s()); storeIds("newsSeen", seen);
  if (loud) feedback((loud["title"] ? loud["title"].s() + ": " : "") + loud["text"].s(), true, 15000);
}
void loadNews() {
  launcher::announcements([](const Reply& r) {
    vector<Json> next = r.data["announcements"].items(); if (!r.data["serverReached"].b()) for (auto& n : newsList) if (n["source"].s() == "server") next.push_back(n); // not reached: its last ones stay
    newsList = next; updatePage(); popNews();
  });
}

// The server no longer needs Tailscale: once it answers without it.
static bool tailscaleAddress(const string& url) { size_t at = url.find("://100."); if (at == string::npos) return false; int n = toInt(url.substr(at + 7)); return n >= 64 && n <= 127; }
void offerTailscaleRemoval() {
  static bool offered = false; if (offered || screen != "shell" || !tailscale::installed() || app::canHost() || app::config()["keepTailscale"].b()) return; if (dialogOpen() || loadingShown()) { loop::after(5000, offerTailscaleRemoval); return; } // after what is open
  string url = app::server(); if (url.empty() || tailscaleAddress(url)) return; http::Ask a; a.url = url + "/api/games"; a.timeoutMs = 8000;
  http::go(a, [](http::Answer& r) {
    if (!r.ok() || offered || dialogOpen()) return; offered = true; N status = el("p", "status"), remove = button(T("Uninstall"), "btn-primary"); auto box = std::make_shared<DialogRef>();
    remove->click([status, box, b = remove.get()] { b->setDisabled(true); status->text(T("Follow the Windows prompts to finish.")); N keep_(b); sys::work([status, box, keep_] { Reply r = tailscale::uninstall(); loop::post([=] { keep_->setDisabled(false); if (r.ok && r.data["removed"].b()) { if (*box) (*box)->close(); feedback(T("Tailscale is removed."), true); return; } status->text(r.ok ? T("Tailscale is still installed. Remove it in Windows Settings, Apps.") : lang::server(r.error)); }); }); });
    DialogWant d; d.title = "Tailscale"; d.body = add(el("div"), el("p", "", T("The server works without Tailscale now. Remove it from this PC?")), status); d.buttons = {remove, button(T("Keep It"), "btn-secondary", [] { Json c = app::config(); if (!c.isObject()) c = Json::object(); c.set("keepTailscale", true); app::saveConfig(c); closeDialog(); })}; *box = openDialog(std::move(d));
  });
}

void afterEntering() {
  loop::after(3000, offerTailscaleRemoval);
  loop::after(400, popNews); string v = state["version"].s();
  if (!v.empty() && store::get("seenVersion") != v) { store::set("seenVersion", v); loop::after(500, [v] { if (!dialogOpen() && !moderationShown()) showWhatsNew(v); }); } // once per version
}

// --- start ---------------------------------------------------------------------------------------------------

void signinPages(); void gamesPages(); void generalPages(); void peoplePages(); void catalogPages(); void chatPages(); void messagesPages(); void groupsPages(); void tradesPages(); void moneyPages(); void avatarPages(); void settingsPages(); void themesPages(); void graphicsPages(); void musicPages(); void systemPages(); void moderationPages();
namespace ui { void init(); }

static string openPanel;
static void enter() { // straight in when already signed in, else the log in page
  bool first = state["needsFiles"].b(); if (first && !getFirstFiles()) { enterShell({"settings", with({{"panel", "storage"}})}); return; }
  byId("start-status")->text(T("Signing in…"));
  launcher::currentAccount([first](const Reply& r) { bool in = r.ok && r.data["account"]; if (in) signedIn(r.data); else if (openPanel.empty()) openSignIn(first ? "signup" : "signin"); else playAsGuest(); if (!openPanel.empty()) go("settings", with({{"panel", std::exchange(openPanel, "")}})); });
}
void startPages(Window* w, const string& panel) {
  openPanel = panel; launcher::mainWindow = w; D = &w->doc; lang::use(lang::chosen()); pictures::start(D); frame(); ui::init();
  D->keyBefore = pageKey; D->onPointer = [] { byKeys(false); }; w->onMouseBack = [](bool forward) { if (!forward && screen == "shell" && !loadingShown() && !dialogOpen()) back(); };
  signinPages(); gamesPages(); peoplePages(); catalogPages(); chatPages(); messagesPages(); groupsPages(); tradesPages(); moneyPages(); avatarPages(); settingsPages(); generalPages(); themesPages(); graphicsPages(); musicPages(); systemPages(); moderationPages();
  app::statusChanged.listen([] { refreshState(); });
  launcher::serverMoved.listen([](const Json& info) { feedback(T("Your server moved to {0}. You are still logged in.", info["to"].s()), true, 12000); loop::post([] { findGames(); }); loop::after(4000, offerTailscaleRemoval); });
  every(30000, [] { if (screen == "shell") refreshRobux(); });
  every(15000, [] { if (screen != "shell" || launcher::mainWindow->minimized()) return; findGames(); refreshPeople(true); if (current.ok() && pages[current.name].refresh) pages[current.name].refresh(); });
  every(5000, refreshState); every(20000, [] { if (screen == "shell") refreshCounts(); });
  loop::after(2500, loadNews); every(120000, loadNews); loop::after(1500, gamepad);
  updateIdentity(); refreshState(); enter();
}
void stopPages() { if (!D) return; pictures::stop(D); store::save(); launcher::mainWindow = nullptr; }
