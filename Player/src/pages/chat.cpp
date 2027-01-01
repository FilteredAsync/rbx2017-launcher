// Chat with friends, one to one and in groups. It is docked at the bottom
// right, over every page: a tab that opens the list, and a window for each
// open chat beside it. The list is read every 8 s while it or a window is
// open, a window's chat every 2.5 s. What is open is remembered per account.
#include "pages/core.h"
#include "plat/sys.h"
#include <set>
using namespace ui;

namespace chatDock {
struct Win { Json id, convo, shown = Json::list(); double lastSeq = 0, oldest = 0; bool hasOlder = false, closed = false, asking = false; string headFacts; N node, head, box, typing, foot, input; };
using WinRef = std::shared_ptr<Win>;
static N rootBox, list, tab, findBox; static Part listPart; static vector<WinRef> windows; // the newest first: it sits beside the list
static i64 owner = 0; static Json convos = Json::list(); static bool loaded = false, listOpen = false, restoring = false; static string listError; static int maxText = 200, askedLists = 0, shownList = 0;
static void openWin(const Json& id, bool focus = true, bool closed = false); static void refresh(WinRef w); static void drawList(); static void pick(WinRef w); static void loadList(Fn then = nullptr); static void drawHead(WinRef w); static void drawMessages(WinRef w, bool stick);

static bool there(const WinRef& w) { return std::find(windows.begin(), windows.end(), w) != windows.end(); }
static Json partner(const Json& c) { for (auto& m : c["members"].items()) if (!m["self"]) return m; return c["members"][0]; }
static bool sameDay(i64 a, i64 b) { Clock x = localClock(a), y = localClock(b); return x.year == y.year && x.month == y.month && x.day == y.day; }
static string dayShort(const string& iso) { i64 at = parseIso(iso); return sameDay(at, nowMs()) ? lang::timeText(at) : lang::dayText(at, false); }
static string key() { return "chatDock:" + str(owner); }
static void remember() { if (!owner || restoring) return; Json w = Json::list(); for (auto& x : windows) w.push(Json::list({x->id, x->closed})); store::set(key(), with({{"open", listOpen}, {"windows", w}}).dump()); }
static void fit() { // as many windows as fit beside the list; the ones opened first close
  float room = D->w - byId("left-col")->w - list->w - 36; size_t most = (size_t)std::max(1.f, floorf(room / 270)); while (windows.size() > most) { windows.back()->node->remove(); windows.pop_back(); } remember();
}
static void showList(bool open, bool focus = true) { listOpen = open; list->toggle("closed", !open); tab->attr("aria-expanded", open ? "true" : "false"); remember(); fit(); if (!open) return; drawList(); loadList(); if (focus) findBox->focus(); }

static void loadList(Fn then) {
  i64 mine = owner; if (!mine) return; int n = ++askedLists; // an answer that comes in after a newer one's is old
  launcher::talk("GET", "chat", Json(), [mine, n, then](const Reply& r) {
    if (owner != mine) return; if (n >= shownList) { shownList = n; listError = r.ok ? "" : r.say(); if (r.ok) { loaded = true; convos = r.data["conversations"]; maxText = r.data["maxText"].i(200); if (r.data["counts"]) showCounts(r.data["counts"]); for (auto& w : windows) if (w->closed) for (auto& c : convos.items()) if (c["id"] == w->id) { w->convo = c; drawHead(w); } } drawList(); } if (then) then();
  });
}
static N chatRow(const Json& person, const string& title, const string& line, Fn click) { N r = add(el("button", "chat-item"), personPicture(person), add(el("span", "chat-item-words"), el("b", "", title), el("span", "", line))); r->attr("type", "button"); r->click(std::move(click)); return r; }
static void drawList() { // your chats, every friend among them; with a name typed, only those with it
  if (!listOpen) return; string q = lower(trim(findBox->value())); auto fits = [&](const string& n) { return has(lower(n), q); }; vector<Json> shown; Json about = Json::list({q, loaded, listError});
  for (auto& c : convos.items()) { bool yes = q.empty() || fits(c["title"].s()); Json where = Json::list(); for (auto& m : c["members"].items()) { if (!m["self"] && fits(m["name"].s())) yes = true; where.push(presenceWord(m)); } if (yes) { shown.push_back(c); about.push(Json::list({c["id"], c["title"], c["unread"], c["last"], where})); } } for (auto& w : windows) about.push(w->id);
  listPart.draw(about, [&](N box) {
    for (auto& c : shown) {
      const Json& l = c["last"]; bool group = c["type"].s() == "group"; Json id = c["id"], other = partner(c); string line = l ? (l["mine"] ? T("You:") + " " : group ? l["name"].s() + ": " : "") + l["text"].s() : group ? T("No messages yet") : presenceWord(other);
      N row = chatRow(other, c["title"].s(), line, [id] { openWin(id); }); row->toggle("unread", c["unread"].b()); for (auto& w : windows) if (w->id == id) row->attr("aria-current", "true"); row->append(add(el("span", "chat-item-side"), l ? el("time", "", dayShort(l["at"].s())) : N(), c["unread"] ? el("span", "menu-count", c["unread"].text()) : N())); box->append(row);
    }
    if (box->kids.empty()) box->append(el("p", "chat-none", !listError.empty() ? listError : !loaded ? T("Loading…") : !q.empty() ? T("Nobody by that name.") : T("Add friends to chat with them.")));
  });
}

// --- a chat's window ----------------------------------------------------------------

static void shut(WinRef w) { if (!there(w)) return; windows.erase(std::find(windows.begin(), windows.end(), w)); w->node->remove(); remember(); drawList(); }
static void toEnd(WinRef w) { D->update(); w->box->scrollTo(0, 1e7f); }
static void fold(WinRef w, bool closed) { w->closed = closed; w->node->toggle("closed", closed); remember(); drawHead(w); if (closed) return; toEnd(w); refresh(w); if (w->input) w->input->focus(); } // down to its title at the bottom edge, and back up
static void change(WinRef w, const string& verb, const Json& body, Fn then) { launcher::talk("POST", "chat/" + w->id.text() + "/" + verb, body, [then](const Reply& r) { if (!r.ok) { feedback(r); return; } loadList(); if (then) then(); }); }
static void sure(const string& title, const string& text, const string& yes, Fn then) { ConfirmWant c; c.title = title; c.text = text; c.yes = yes; c.cls = "btn-primary"; confirmBox(c, [then](bool y) { if (y) then(); }); }

static void drawHead(WinRef w) {
  const Json& c = w->convo; if (c.isNull()) { w->head->replace({el("span", "dock-title", "…")}); return; } Json f = Json::list({w->closed, c["title"], c["unread"], c["isOwner"]}); for (auto& m : c["members"].items()) f.push(Json::list({m["userId"], m["name"], m["presence"]})); string facts = f.dump(); if (facts == w->headFacts) return; w->headFacts = facts;
  bool group = c["type"].s() == "group"; Json other = partner(c); string where = group ? plural((double)c["members"].size(), "person", "people") : presenceOf(other) == "offline" ? "" : presenceWord(other); std::weak_ptr<Win> weak = w;
  N title = add(el("button", "dock-title"), personPicture(other), add(el("span", "dock-words"), el("b", "", c["title"].s()), where.empty() ? N() : el("span", "", where)), w->closed && c["unread"] ? el("span", "menu-count", c["unread"].text()) : N()); title->attr("type", "button")->attr("aria-expanded", w->closed ? "false" : "true"); title->tip(w->closed ? T("Open") : T("Minimize")); title->click([weak] { if (auto w = weak.lock()) loop::post([w] { fold(w, !w->closed); }); });
  N gear = iconButton("cog", T("Options"), "dock-button"), more = w->closed ? N() : add(el("div", "more-menu"), gear, popover(gear, [weak](N box) {
    auto w = weak.lock(); if (!w) return; const Json& c = w->convo; bool group = c["type"].s() == "group"; vector<Row> rows;
    for (auto& m : c["members"].items()) if (!m["self"]) { rows.push_back({group ? m["name"].s() : T("View Profile"), {"profile", with({{"id", m["userId"].text()}})}}); if (!group) break; }
    if (group) {
      rows.push_back({T("Add Friends"), [w] { pick(w); }, "menu-line"});
      rows.push_back({T("Rename"), [w] { PromptWant p; p.title = T("Rename Group"); p.label = T("Name"); p.value = w->convo["customTitle"].s(); p.max = 50; p.yes = T("Save"); promptBox(p, [w](bool given, const string& t) { if (given) change(w, "rename", with({{"title", t}}), [w] { refresh(w); }); }); }});
      if (c["isOwner"]) for (auto& m : c["members"].items()) if (!m["self"]) { string name = m["name"].s(); Json id = m["userId"]; rows.push_back({T("Remove {0}", name), [w, name, id] { sure(T("Remove from Group"), T("Remove {0} from this group?", name), T("Remove"), [w, id] { change(w, "remove", with({{"userId", id}}), [w] { refresh(w); }); }); }}); }
      rows.push_back({T("Leave"), [w] { sure(T("Leave Group"), T("Leave “{0}”?", w->convo["title"].s()), T("Leave"), [w] { change(w, "leave", Json::object(), [w] { shut(w); }); }); }});
    }
    menuRows(box.get(), rows);
  }, "menu-list"));
  w->head->toggle("new", w->closed && c["unread"]); w->head->replace({title, more, iconButton("close", T("Close"), "dock-button", [weak] { if (auto w = weak.lock()) loop::post([w] { shut(w); }); })});
}
static void drawFoot(WinRef w) { // the box to type in, or why there is none; what is being typed stays
  if (!w->convo["canSend"]) { w->input = nullptr; w->foot->replace({el("p", "chat-closed", lang::server(w->convo["reason"].s()))}); return; } if (w->input) return;
  InputWant want; want.max = maxText; want.placeholder = T("Send a message"); want.label = T("Message {0}", w->convo["title"].s()); N box = input(want), form = add(el("form", "chat-form"), box); std::weak_ptr<Win> weak = w; auto typed = std::make_shared<double>(-1e9); auto sending = std::make_shared<bool>(false); Node* b = box.get();
  box->on(Ev::Input, [=](Event&) { auto w = weak.lock(); if (!w || trim(b->value()).empty() || ticksMs() - *typed < 3000) return; *typed = ticksMs(); launcher::talk("POST", "chat/" + w->id.text() + "/typing", with({{"on", true}}), [](const Reply&) {}); });
  form->on(Ev::Submit, [=](Event& e) {
    e.prevent(); string text = trim(b->value()); auto w = weak.lock(); if (!w || text.empty() || *sending) return; *sending = true; N keep(b);
    launcher::talk("POST", "chat/" + w->id.text() + "/send", with({{"text", text}}), [=](const Reply& r) { *sending = false; if (!r.ok) { feedback(r); return; } if (trim(keep->value()) == text) keep->setValue(""); *typed = -1e9; const Json& m = r.data["message"]; if (m && m["seq"].n() > w->lastSeq) { w->shown.push(m); w->lastSeq = m["seq"].n(); drawMessages(w, true); } loadList(); });
  });
  w->input = box; w->foot->replace({form});
}
static void drawMessages(WinRef w, bool stick) {
  const Json& all = w->shown; bool near = w->box->fullH - w->box->scrollY - w->box->viewH() < 80, group = w->convo["type"].s() == "group"; vector<N> nodes; std::weak_ptr<Win> weak = w;
  if (w->hasOlder) nodes.push_back(button(T("Older messages"), "btn-secondary btn-xs chat-older", [weak] {
    auto w = weak.lock(); if (!w) return; launcher::talk("GET", "chat/" + w->id.text() + "?before=" + str(w->oldest), Json(), [w](const Reply& r) { if (!there(w)) return; if (!r.ok) { feedback(r); return; } const Json& more = r.data["messages"]; w->hasOlder = more.size() >= 50; if (more.size()) { Json l = more; for (auto& m : w->shown.items()) l.push(m); w->shown = l; w->oldest = more[0]["seq"].n(); } float below = w->box->fullH - w->box->scrollY; drawMessages(w, false); D->update(); w->box->scrollTo(0, w->box->fullH - below); });
  }));
  if (!all.size()) nodes.push_back(el("p", "chat-none", T("Say hi!")));
  for (size_t i = 0; i < all.size(); i++) {
    const Json &m = all[i], &b = all[i ? i - 1 : 0]; i64 at = parseIso(m["at"].s()), was = parseIso(b["at"].s()); bool newDay = !i || !sameDay(was, at), mine = m["mine"].b(); if (newDay) nodes.push_back(el("p", "chat-day", (sameDay(at, nowMs()) ? T("Today") : lang::dayText(at, false)) + " | " + lang::timeText(at)));
    bool run = !newDay && b["from"] == m["from"] && at - was < 300000; N row = el("div", string("chat-msg ") + (mine ? "mine" : "theirs") + (run ? " run" : "")); if (!mine) row->append(run ? el("span", "chat-msg-gap") : avatarPicture(m["from"], m["name"].s())); // lines close together from one sender share a name and picture
    N bubble = el("span", "chat-msg-text", m["text"].s()); bubble->tip(whenText(m["at"].s(), true)); nodes.push_back(add(row, add(el("div", "chat-msg-words"), !run && !mine && group ? el("span", "chat-msg-name", m["name"].s()) : N(), bubble)));
  }
  w->box->replace(nodes); if (stick || near) toEnd(w);
}
static void showTyping(WinRef w, const Json& names) { vector<string> n; for (auto& x : names.items()) n.push_back(x.s()); w->typing->text(n.empty() ? "" : n.size() == 1 ? T("{0} is typing…", n[0]) : T("{0} are typing…", join(n, ", "))); }
static void markRead(WinRef w) { if (!w->convo["unread"] || w->closed || launcher::mainWindow->minimized()) return; w->convo.set("unread", 0); launcher::talk("POST", "chat/" + w->id.text() + "/read", Json::object(), [](const Reply&) { loadList(); }); }
static void openWin(const Json& id, bool focus, bool closed) { // opens a chat (or brings its window back), beside the list
  for (auto& w : windows) if (w->id == id) { if (w->closed) fold(w, false); if (focus && w->input) w->input->focus(); return; }
  auto w = std::make_shared<Win>(); w->id = id; w->closed = closed; for (auto& c : convos.items()) if (c["id"] == id) w->convo = c; w->head = el("header", "dock-head"); w->box = add(el("div", "chat-messages"), loadingState()); w->typing = el("div", "chat-typing"); w->foot = el("div", "dock-foot");
  w->node = add(el("section", closed ? "dock-panel dock-window closed" : "dock-panel dock-window"), w->head, w->box, w->typing, w->foot); windows.insert(windows.begin(), w); rootBox->insertBefore(w->node, list.get()); fit(); drawHead(w); i64 mine = owner;
  launcher::talk("GET", "chat/" + id.text(), Json(), [w, mine, focus](const Reply& r) {
    if (owner != mine || !there(w)) return; if (!r.ok) { shut(w); if (focus) feedback(r); return; } w->shown = r.data["messages"]; if (w->shown.size()) { w->lastSeq = w->shown[w->shown.size() - 1]["seq"].n(); w->oldest = w->shown[0]["seq"].n(); } w->hasOlder = w->shown.size() >= 50; w->convo = r.data["conversation"];
    drawHead(w); drawFoot(w); drawMessages(w, true); showTyping(w, r.data["typing"]); markRead(w); drawList(); if (focus && w->input) w->input->focus();
  });
}
static void refresh(WinRef w) {
  if (w->convo.isNull() || w->closed || w->asking) return; w->asking = true;
  launcher::talk("GET", "chat/" + w->id.text() + "?after=" + str(w->lastSeq), Json(), [w](const Reply& r) {
    w->asking = false; if (!there(w)) return; if (!r.ok) { if (has(lower(r.error), "no such chat")) { shut(w); loadList(); } return; } bool could = w->convo["canSend"].b(); w->convo = r.data["conversation"]; drawHead(w); if (could != w->convo["canSend"].b()) drawFoot(w);
    bool fresh = false; for (auto& m : r.data["messages"].items()) if (m["seq"].n() > w->lastSeq) { w->shown.push(m); w->lastSeq = m["seq"].n(); fresh = true; } if (fresh) drawMessages(w, false); showTyping(w, r.data["typing"]); markRead(w);
  });
}

// --- groups, and picking friends -----------------------------------------------------

static void pick(WinRef w) { // a new chat (one friend, or a group when more are picked), or more friends for a group's window
  auto chosen = std::make_shared<std::set<i64>>(); N grid = add(el("div", "picker-grid"), loadingState()); InputWant want; want.max = 50; N name = input(want), nameField = add(el("div", "hidden"), field(T("Group name"), name)); Node* nm = name.get();
  N startButton = button(w ? T("Add") : T("Chat"), "btn-primary", [=] {
    Json ids = Json::list(); for (i64 id : *chosen) ids.push((double)id); if (!ids.size()) { feedback(T("Pick a friend first.")); return; } if (!w && ids.size() == 1) { closeDialog(); startWith(ids[0]); return; }
    Got got = [w](const Reply& r) { if (!r.ok) { feedback(r); return; } closeDialog(); vector<string> no; for (auto& x : r.data["rejected"].items()) no.push_back(x.s()); if (!no.empty()) feedback(T("Couldn’t add {0}.", join(no, ", "))); Json id = r.data["conversation"]["id"]; loadList([w, id] { if (w) refresh(w); else openWin(id); }); };
    if (w) launcher::talk("POST", "chat/" + w->id.text() + "/add", with({{"userIds", ids}}), got); else launcher::talk("POST", "chat/group", with({{"userIds", ids}, {"title", nm->value()}}), got);
  });
  DialogWant d; d.title = w ? T("Add Friends") : T("New Chat"); d.body = add(el("div", "chat-picker form"), nameField, grid); d.buttons = {startButton, button(T("Cancel"), "btn-secondary", closeDialog)}; auto box = openDialog(std::move(d));
  launcher::friends([=](const Reply& r) {
    if (!box->open()) return; vector<N> chips; for (auto& f : r.data["friends"].items()) {
      bool in = false; if (w) for (auto& m : w->convo["members"].items()) if (m["userId"] == f["userId"]) in = true; if (in) continue; N chip = el("button", "picker-friend"); chip->attr("type", "button")->attr("aria-pressed", "false"); i64 id = f["userId"].l(); Node* c = chip.get();
      chip->click([=] { bool on = !chosen->count(id); if (on) chosen->insert(id); else chosen->erase(id); c->attr("aria-pressed", on ? "true" : "false"); nameField->hide(w || chosen->size() < 2); }); chips.push_back(add(chip, personPicture(f), el("span", "", f["name"].s())));
    }
    if (chips.empty()) chips.push_back(el("p", "chat-none", !r.ok ? r.say() : w ? T("All your friends are in it already.") : T("No friends yet."))); grid->replace(chips);
  });
}
void startWith(const Json& userId) { if (!owner) return; launcher::talk("POST", "chat/start", with({{"userId", userId.n()}}), [](const Reply& r) { if (!r.ok) { feedback(r); return; } findBox->setValue(""); Json id = r.data["conversation"]["id"]; loadList([id] { openWin(id); }); }); }

// --- whose it is, and keeping it current ------------------------------------------------

void open(const Json& id) { openWin(id); }
void openList() { if (owner) showList(true); }
void friendsChanged() { if (listOpen || !windows.empty()) loadList(); } // a friend more or less: the list and the open windows show it at once
void identity() {
  i64 next = me && !me.offline ? me.userId : 0; rootBox->hide(!next); if (next == owner) return; owner = next; for (auto& w : windows) w->node->remove(); windows.clear(); convos = Json::list(); loaded = false; findBox->setValue(""); listPart.about = "-"; if (!owner) return;
  Json saved = Json::parse(store::get(key())); restoring = true; showList(saved["open"].b(), false); const Json& w = saved["windows"]; for (size_t i = w.size(); i-- > 0;) if (w[i][0].n() > 0) openWin(w[i][0], false, w[i][1].b()); restoring = false; remember();
}
static void start() {
  rootBox = byId("chat-dock"); N count = el("span", "menu-count hidden"); count->setId("nav-chat"); tab = add(el("button", "dock-title"), icon("chat"), el("span", "", T("Chat")), count); tab->attr("type", "button"); tab->click([] { showList(!listOpen); });
  InputWant w; w.max = 30; w.placeholder = w.label = T("Search friends"); findBox = input(w); findBox->on(Ev::Input, [](Event&) { drawList(); }); listPart = Part{el("div", "chat-list")};
  list = add(el("section", "dock-panel dock-list closed"), add(el("header", "dock-head"), tab, iconButton("pencil", T("New Chat"), "dock-button", [] { pick(nullptr); })), add(el("div", "dock-find"), icon("search"), findBox), listPart.box); list->label(T("Chat")); rootBox->append(list);
  D->body->on(Ev::Resize, [](Event&) { if (owner) fit(); }); auto awake = [] { return owner && screen == "shell" && !launcher::mainWindow->minimized() && !covered(); };
  every(8000, [awake] { if (awake() && (listOpen || !windows.empty())) loadList(); }); every(2500, [awake] { if (awake()) for (auto& w : vector<WinRef>(windows)) refresh(w); });
}
}
void chatPages() { chatDock::start(); }
