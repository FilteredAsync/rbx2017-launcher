// Groups: yours, popular ones and a search; making one costs R$; a group's
// page with its shout, games, members, wall and what its admins can change
// (the server's lib/groupapi.js through /api/launcher/groups).
#include "pages/core.h"
#include "plat/sys.h"
#include <set>
using namespace ui;

static N groupEmblem(const Json& group, string_view cls = "") {
  string first = upper(cutText(group["name"] ? group["name"].s() : "?", 1));
  N box = add(el("span", cls.empty() ? "group-emblem" : "group-emblem " + string(cls)), el("span", "avatar-letter", first));
  if (group["emblem"]) { N img = el("img"); Node *b = box.get(), *i = img.get(); img->on(Ev::Load, [b](Event&) { b->addClass("has-picture"); }); img->on(Ev::Error, [i](Event&) { N keep(i); loop::post([keep] { if (keep->parent) keep->remove(); }); }); img->src(NET + group["emblem"].s()); box->append(img); } return box;
}
N groupCard(const Json& group, const string& line) { N name = el("span", "group-card-name", group["name"].s()); name->tip(group["name"].s()); return add(link({"group", with({{"id", group["id"].text()}})}, "group-card"), groupEmblem(group), name, el("span", "group-card-line", line.empty() ? plural(group["memberCount"].n(), "member", "members") : line)); }

static void createGroup(double cost) {
  InputWant w; w.max = 50; N name = input(w); w = {}; w.rows = 5; w.max = 1000; N about = input(w); Check open = checkLine(T("Anyone can join"), true); ErrorLine error = errorLine(); N form = add(el("form", "form"), field(T("Name"), name), field(T("Description"), about), open.wrap, error.node); Node *n = name.get(), *d = about.get(), *o = open.box.get();
  N make = button(T("Create for R$ {0}", number(cost)), "btn-green"); Node* m = make.get(); auto act = [=] { if (m->disabled) return; m->setDisabled(true); N keep(m); launcher::groups("POST", "groups", with({{"name", n->value()}, {"description", d->value()}, {"public", o->checked}}), [=](const Reply& r) { keep->setDisabled(false); if (!r.ok) { if (keep->connected()) error.say(r.say(), n); return; } closeDialog(); setBalance(r.data["balance"]); go("group", with({{"id", r.data["group"]["id"].text()}})); }); };
  make->click(act); form->on(Ev::Submit, [act](Event& e) { e.prevent(); act(); }); DialogWant q; q.title = T("Create Group"); q.body = form; q.buttons = {make, button(T("Cancel"), "btn-secondary", closeDialog)}; openDialog(std::move(q));
}
struct Section { N node, grid, heading; };
static Section section(const string& title) { Section s; s.grid = add(el("div", "group-grid"), loadingState()); s.heading = el("h2", "", title); s.node = add(el("section", "section"), s.heading, s.grid); return s; }
static void fillGroups(N grid, const Reply& r, const string& empty, bool roles = false) { vector<N> cards; for (auto& g : r.data["groups"].items()) if (cards.size() < 48) cards.push_back(groupCard(g, roles ? g["mine"]["role"].s() : "")); if (cards.empty()) cards.push_back(emptyState(r.ok ? empty : r.say())); grid->replace(cards); }
static void groupsShow(N root, const Json& params) {
  int at = visit; string q = params["q"].s(); InputWant w; w.type = "search"; w.max = 50; w.value = q; w.placeholder = w.label = T("Find groups"); N box = input(w), form = add(el("form", "input-group"), box, el("button", "btn btn-secondary btn-sm", T("Search")));
  form->on(Ev::Submit, [b = box.get()](Event& e) { e.prevent(); string t = trim(b->value()); go("groups", t.empty() ? Json::object() : with({{"q", t}})); }); auto cost = std::make_shared<double>(100);
  root->replace({add(el("div", "page-head"), el("h1", "", T("Groups")), form, me ? button(T("Create Group"), "btn-secondary btn-sm", [cost] { createGroup(*cost); }) : N())});
  if (!q.empty()) { Section s = section(T("Results")); root->append(s.node); string clean; for (char c : q) if (isalnum((u8)c) || strchr("_ '.&!-", c)) clean += c; launcher::groups("GET", "groups?search=" + urlPart(cutText(clean, 50)), Json(), [=](const Reply& r) { if (at == visit) fillGroups(s.grid, r, T("No groups found.")); }); }
  if (me) { Section s = section(T("My Groups")); root->append(s.node); launcher::groups("GET", "groups/mine", Json(), [=](const Reply& r) { if (at != visit) return; fillGroups(s.grid, r, T("You are not in any groups yet."), true); if (r.ok) s.heading->text(T("My Groups ({0})", (int)r.data["groups"].size())); if (r.data["cost"]) *cost = r.data["cost"].n(); }); }
  Section s = section(T("Popular")); root->append(s.node); launcher::groups("GET", "groups", Json(), [=](const Reply& r) { if (at == visit) fillGroups(s.grid, r, T("No groups yet.")); });
}

// --- one group ---------------------------------------------------------------------------------

static struct { N root; string id, section; int role = 0, page = 1; } gr;
using Made = std::function<string(const Json&)>; static void groupDraw(const Json& group);
static void act(const string& route, const Json& body, Made done = nullptr, Fn after = nullptr) { // everything that changes the group answers with it as it is now
  int at = visit; launcher::groups("POST", "groups/" + gr.id + "/" + route, body, [=](const Reply& r) { if (after) after(); if (!r.ok) { feedback(r); return; } if (done) feedback(done(r.data), true); if (at != visit) return; if (r.data["group"]) groupDraw(r.data["group"]); else { How h; h.replace = true; go("groups", Json::object(), h); } });
}
static Made says(const string& t) { return [t](const Json&) { return t; }; }
static void sure(const string& title, const string& text, const string& yes, Fn then) { ConfirmWant w; w.title = title; w.text = text; w.yes = yes; w.cls = "btn-primary"; confirmBox(w, [then](bool y) { if (y) then(); }); }
static Go profileGo(const Json& p) { return {"profile", with({{"id", p["userId"].text()}})}; }

static void aboutPanel(N panel, const Json& g) {
  string text = g["description"].s(); panel->append(add(el("section", "section"), el("h2", "", T("Description")), add(el("div", "section-content"), el("p", text.empty() ? "about-text text-secondary" : "about-text", text.empty() ? T("No description.") : text), g["imported"] ? N() : el("p", "text-secondary", T("Made {0}", dayText(g["created"].s()))))));
  if (!g["games"].size()) return; vector<Json> games; for (auto& x : g["games"].items()) { Json l = gameById(x["placeId"].text()); games.push_back(l.isNull() ? x : l); } panel->append(add(el("section", "section"), el("h2", "", T("Games")), gameGrid(games)));
}
static N memberCard(const Json& g, const Json& m, double myRank) {
  string role = m["role"].s(), name = m["name"].s(), id = m["userId"].text(); if (!g["canManage"] || !me || isMe(m) || m["rank"].n() >= myRank || m["userId"] == g["owner"]["userId"]) return personCard(m, {}, role);
  vector<std::pair<string, string>> o; for (auto& r : g["roles"].items()) if (r["rank"].n() < std::min(myRank, 255.)) o.push_back({r["id"].text(), r["name"].s()}); auto names = std::make_shared<std::map<string, string>>(); for (auto& x : o) (*names)[x.first] = x.second;
  N pick = ui::select(o, m["roleId"].text(), T("{0}’s rank", name), [=](const string& v) { act("members/" + id + "/rank", with({{"roleId", atof(v.c_str())}}), says(T("{0} is now {1}.", name, (*names)[v]))); }); pick->addClass("rank-pick"); string group = g["name"].s();
  return personCard(m, {pick, button(T("Remove"), "btn-secondary btn-sm", [=] { sure(T("Remove Member"), T("Remove {0} from {1}?", name, group), T("Remove"), [=] { act("members/" + id + "/kick", Json::object(), says(T("Removed {0}.", name))); }); })}, role);
}
static void membersLoad(N grid, N pages, Json g) {
  grid->replace({loadingState()}); pages->clear(); launcher::groups("GET", "groups/" + gr.id + "/members?role=" + str(gr.role) + "&page=" + str(gr.page), Json(), [=](const Reply& r) {
    if (!grid->connected()) return; const Json& list = r.data["members"]; if (!list.size()) { grid->replace({emptyState(r.ok ? T("Nobody here.") : r.say())}); return; } double rank = g["canOwn"] ? 256 : g["mine"]["rank"].n(); vector<N> cards; for (auto& m : list.items()) cards.push_back(memberCard(g, m, rank)); grid->replace(cards);
    if (r.data["pages"].n() > 1) pages->append(pager(r.data["page"].i(gr.page), r.data["pages"].i(1), [=](int to) { gr.page = to; loop::post([=] { membersLoad(grid, pages, g); }); }));
  });
}
static void membersPanel(N panel, const Json& g) {
  vector<std::pair<string, string>> o = {{"0", T("All members ({0})", g["memberCount"].text())}}; auto& roles = g["roles"].items(); for (size_t i = roles.size(); i-- > 0;) o.push_back({roles[i]["id"].text(), roles[i]["name"].s() + " (" + roles[i]["count"].text() + ")"}); N grid = el("div", "person-grid"), pages = el("div"); Json keep = g;
  N filter = ui::select(o, str(gr.role), T("Rank"), [=](const string& v) { gr.role = atoi(v.c_str()); gr.page = 1; membersLoad(grid, pages, keep); }); add(panel, add(el("div", "container-header"), el("h2", "", T("Members")), add(el("div", "member-filter"), filter)), grid, pages); membersLoad(grid, pages, g);
}
static void wallPanel(N panel, const Json& g) {
  if (g["mine"]) {
    InputWant w; w.rows = 3; w.max = 500; w.placeholder = w.label = T("Say something"); N text = input(w), post = el("button", "btn btn-secondary btn-sm", T("Post")), form = add(el("form", "section-content form wall-form"), text, add(el("div", "form-buttons"), post)); Node *t = text.get(), *p = post.get();
    form->on(Ev::Submit, [t, p](Event& e) { e.prevent(); if (trim(t->value()).empty() || p->disabled) return; p->setDisabled(true); N keep(p); act("wall", with({{"text", t->value()}}), nullptr, [keep] { keep->setDisabled(false); }); }); panel->append(form);
  }
  N list = add(el("ul", "stack-list"), loadingState()); panel->append(list); launcher::groups("GET", "groups/" + gr.id + "/wall", Json(), [=](const Reply& r) {
    if (!list->connected()) return; list->clear(); for (auto& p : r.data["posts"].items()) { const Json& f = p["from"]; string id = p["id"].text(); list->append(add(el("li", "wall-post"), avatarPicture(f["userId"], f["name"].s()), add(el("div", "post-words"), link(profileGo(f), "text-link", f["name"].s()), el("p", "about-text", p["text"].s()), el("span", "text-secondary", whenText(p["at"].s(), true))), p["canDelete"] ? moreMenu({{T("Delete"), [id] { act("wall/" + id + "/delete", Json::object(), says(T("Post deleted."))); }}}) : N())); }
    if (list->kids.empty()) panel->append(emptyState(r.ok ? T("No posts yet.") : r.say()));
  });
}
static void upload() {
  auto picked = sys::pickFiles(launcher::mainWindow, T("Upload Picture"), {{"PNG, JPEG", {"png", "jpg", "jpeg"}}}); if (picked.empty()) return; Bytes b; if (files::sizeOf(picked[0]) > 1024 * 1024 || !files::read(picked[0], b)) { feedback(T("Pictures can be up to 1 MB.")); return; } int at = visit;
  launcher::groupEmblem(gr.id, b, [at](const Reply& r) { feedback(r.ok ? T("Picture changed.") : r.say(), r.ok); if (r.ok && at == visit) groupDraw(r.data["group"]); });
}
struct Rank { Json id; N name, level, line; }; using Ranks = std::shared_ptr<vector<std::shared_ptr<Rank>>>;
static void rankRow(N list, Ranks rows, const Json& role) {
  auto r = std::make_shared<Rank>(); r->id = role["id"] ? role["id"] : Json(0); InputWant w; w.max = 50; w.placeholder = w.label = T("Rank name"); w.value = role["name"].s(); r->name = input(w); w = {}; w.type = "number"; w.placeholder = "1-254"; w.label = T("Rank number"); if (role["rank"]) w.value = role["rank"].text(); r->level = input(w); r->level->attr("min", "1")->attr("max", "254"); std::weak_ptr<Rank> weak = r; std::weak_ptr<vector<std::shared_ptr<Rank>>> all = rows;
  r->line = add(el("div", "rank-row"), r->name, r->level, button(T("Remove"), "btn-secondary btn-sm", [weak, all] { auto r = weak.lock(); auto rows = all.lock(); if (!r || !rows) return; rows->erase(std::find(rows->begin(), rows->end(), r)); loop::post([r] { r->line->remove(); }); })); rows->push_back(r); list->append(r->line);
}
static void ranksPart(N box, const Json& g) {
  auto rows = std::make_shared<vector<std::shared_ptr<Rank>>>(); N list = el("div", "rank-list"); for (auto& r : g["roles"].items()) if (r["rank"].n() < 255) rankRow(list, rows, r);
  add(box, list, add(el("div", "form-buttons"), button(T("Add Rank"), "btn-secondary btn-sm", [=] { rankRow(list, rows, Json::object()); }), button(T("Save"), "btn-secondary btn-sm", [=] { Json l = Json::list(); for (auto& r : *rows) l.push(with({{"id", r->id}, {"name", r->name->value()}, {"rank", atof(r->level->value().c_str())}})); act("roles", with({{"roles", l}}), says(T("Ranks saved."))); })));
}
static void giveAway(const string& group, const string& typed, int page = 1) { // the member by that name, page by page
  if (typed.empty()) return; launcher::groups("GET", "groups/" + gr.id + "/members?page=" + str(page), Json(), [=](const Reply& r) {
    if (!r.ok) { feedback(r); return; } for (auto& m : r.data["members"].items()) if (lower(m["name"].s()) == lower(typed)) { string name = m["name"].s(); Json id = m["userId"]; sure(T("Give Group Away"), T("Give {0} to {1}? You can’t undo this yourself.", group, name), T("Give Away"), [=] { act("transfer", with({{"userId", id}}), says(T("{0} owns {1} now.", name, group))); }); return; }
    if (page < r.data["pages"].i(1)) giveAway(group, typed, page + 1); else feedback(T("{0} is not in the group.", typed));
  });
}
static void managePanel(N panel, const Json& g) {
  auto part = [&](const string& title) { N box = el("div", "section-content form"); panel->append(add(el("section", "section"), el("h2", "", title), box)); return box; }; string name = g["name"].s(); auto noPicture = [] { act("emblem/remove", Json::object(), says(T("Picture removed."))); };
  if (g["canManage"]) {
    InputWant w; w.max = 255; w.value = g["shout"]["text"].s(); w.label = T("Shout"); N shout = input(w), form = add(el("form", "input-group"), shout, el("button", "btn btn-secondary", T("Group Shout"))); form->on(Ev::Submit, [s = shout.get()](Event& e) { e.prevent(); act("shout", with({{"text", s->value()}}), says(T("Shout updated."))); }); part(T("Shout"))->append(form);
    if (!g["public"] || g["requestCount"]) {
      N grid = add(el("div", "person-grid halves"), loadingState()); panel->append(add(el("section", "section"), el("h2", "", T("Requests")), grid)); launcher::groups("GET", "groups/" + gr.id + "/requests", Json(), [grid](const Reply& r) {
        vector<N> cards; for (auto& p : r.data["requests"].items()) { string id = p["userId"].text(), name = p["name"].s(); cards.push_back(personCard(p, {button(T("Decline"), "btn-secondary btn-sm", [id] { act("requests/" + id + "/decline", Json::object(), says(T("Declined."))); }), button(T("Accept"), "btn-primary btn-sm", [id, name] { act("requests/" + id + "/accept", Json::object(), says(T("{0} joined.", name))); })})); } if (cards.empty()) cards.push_back(emptyState(r.ok ? T("Nobody is waiting.") : r.say())); grid->replace(cards);
      });
    }
  }
  bool owner = bool(g["owner"]["userId"]);
  if (g["canOwn"]) {
    InputWant w; w.rows = 5; w.max = 1000; w.value = g["description"].s(); N about = input(w); Check open = checkLine(T("Anyone can join"), g["public"].b()); Node *a = about.get(), *o = open.box.get(); add(part(T("Settings")), field(T("Description"), about), open.wrap, add(el("div", "form-buttons"), button(T("Save"), "btn-secondary btn-sm", [a, o] { act("settings", with({{"description", a->value()}, {"public", o->checked}}), says(T("Saved."))); })));
    add(part(T("Picture")), add(el("div", "button-row"), groupEmblem(g), button(T("Upload Picture"), "btn-secondary btn-sm", upload), g["emblem"] ? button(T("Remove Picture"), "btn-secondary btn-sm", noPicture) : N())); ranksPart(part(T("Ranks")), g);
    if (owner) { InputWant w; w.max = 20; w.placeholder = w.label = T("Member name"); N who = input(w); add(part(T("Owner")), add(el("div", "input-group"), who, button(T("Give Group Away"), "btn-secondary", [name, t = who.get()] { giveAway(name, trim(t->value())); }))); }
  }
  if (g["isAdmin"] && !g["canOwn"] && g["emblem"]) add(part(T("Server Admin")), add(el("div", "button-row"), button(T("Remove Picture"), "btn-secondary btn-sm", noPicture)));
  if (g["isAdmin"] || (g["canOwn"] && owner && g["memberCount"].n() == 1)) panel->append(button(T("Delete Group"), "btn-secondary btn-sm danger", [name] { sure(T("Delete Group"), T("Delete {0} for good? Its members, wall and ranks go with it.", name), T("Delete"), [] { act("delete", Json::object(), says(T("Group deleted."))); }); }));
}
static void groupDraw(const Json& g) {
  N stats = add(el("ul", "profile-stats"), add(el("li"), el("span", "stat-label", T("Members")), el("span", "stat-count", shortNumber(g["memberCount"].n()))), g["mine"] ? add(el("li"), el("span", "stat-label", T("Rank")), el("span", "stat-count", g["mine"]["role"].s())) : N()); const Json& own = g["owner"]; string name = g["name"].s(); bool open = g["public"].b();
  N words = add(el("div", "group-words"), el("h1", "", name), add(el("p", "group-by"), fill(T("By {0}"), {own["userId"] ? link(profileGo(own), "", own["name"].s()) : el("span", "", own["name"].s())})), stats), acts = el("div", "profile-actions"); string join = open ? T("Join Group") : T("Ask to Join");
  if (!me) acts->append(button(join, "btn-green", [] { openSignIn("signup"); })); else if (g["mine"]) { if (!(g["canOwn"] && own["userId"])) acts->append(button(T("Leave Group"), "btn-secondary", [name] { sure(T("Leave Group"), T("Leave {0}?", name), T("Leave"), [name] { act("leave", Json::object(), says(T("You left {0}.", name))); }); })); }
  else if (g["requested"]) acts->append(button(T("Cancel Request"), "btn-secondary", [] { act("leave", Json::object(), says(T("Request taken back."))); })); else acts->append(button(join, "btn-green", [name] { act("join", Json::object(), [name](const Json& d) { return d["requested"] ? T("Asked to join.") : T("You joined {0}.", name); }); }));
  N card = add(el("section", "section-content group-head"), groupEmblem(g, "big"), words, acts); const Json& s = g["shout"]; if (s) card->append(add(el("div", "group-shout"), avatarPicture(s["by"]["userId"], s["by"]["name"].s()), add(el("div"), el("p", "", s["text"].s()), el("span", "text-secondary", s["by"]["name"].s() + ", " + whenText(s["at"].s(), true)))));
  vector<Entry> entries = {{"about", T("About")}, {"members", T("Members")}, {"wall", T("Wall")}}; if (g["canManage"] || g["isAdmin"]) entries.push_back({"manage", T("Manage"), g["requestCount"].n()}); auto drawn = std::make_shared<std::set<string>>();
  auto tabs = pageTabs(entries, [g, drawn](const string& k, N panel) { gr.section = k; if (!drawn->insert(k).second) return; if (k == "about") aboutPanel(panel, g); else if (k == "members") membersPanel(panel, g); else if (k == "wall") wallPanel(panel, g); else managePanel(panel, g); });
  vector<N> all = {card, tabs->bar}; for (auto& k : tabs->keys) all.push_back(tabs->panels[k]); gr.root->replace(all); tabs->select(tabs->panels.count(gr.section) ? gr.section : "about");
}
void groupsPages() {
  Page p; p.tab = ""; p.show = groupsShow; definePage("groups", p); p = Page(); p.tab = ""; p.left = "groups"; p.leave = [] { gr = {}; };
  p.show = [](N root, const Json& q) { int at = visit; gr = {}; gr.root = root; gr.id = q["id"].text(); gr.section = q["tab"].s("about"); root->replace({loadingState()}); launcher::groups("GET", "groups/" + gr.id, Json(), [at](const Reply& r) { if (at != visit) return; if (r.ok) groupDraw(r.data["group"]); else gr.root->replace({emptyState(r.say())}); }); }; definePage("group", p);
}
