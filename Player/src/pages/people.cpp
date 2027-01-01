// People: who is online, friends, finding players, joining them, and profiles.
#include "pages/core.h"
using namespace ui;

static bool refreshing = false;
// Who is in a game, and your friends and requests; every 15 s and after anything that changes them.
void refreshPeople(bool quiet) {
  if (refreshing || serverAddress().empty()) return; refreshing = true; auto left = std::make_shared<int>(me ? 2 : 1);
  auto done = [left] { if (--*left) return; refreshing = false; showCounts(Json::object()); updatePage(); };
  launcher::onlinePlayers([done, quiet](const Reply& r) { if (r.ok) onlinePlayers = r.data["players"].isList() ? r.data["players"] : Json::list(); else if (!quiet) feedback(r); done(); });
  if (me) launcher::friends([done](const Reply& r) { if (!me) friendData = Json(); else if (r.ok) friendData = r.data; done(); }); else friendData = Json();
}
static Json gameIdOf(const Json& p) { return p["gameId"] ? p["gameId"] : p["online"].isObject() ? p["online"]["gameId"] : Json(); }
Json onlineGame(const Json& p) { // the game someone is playing, from the game list
  Json id = gameIdOf(p); if (id) for (auto& g : lastGames.items()) for (auto& s : g["servers"].items()) if (s["id"] == id) return g; return gameById((p["online"].isObject() ? p["online"] : p)["placeId"].text());
}
static void joinNow(const Json& p) {
  Json g = onlineGame(p), id = gameIdOf(p); if (g.isNull() || !id) { feedback(T("{0}’s game is not in the game list right now.", p["name"].s())); return; } Json address; for (auto& s : g["servers"].items()) if (s["id"] == id) address = s["address"]; startPlay(g, with({{"gameId", id}, {"address", address}}));
}
void joinPerson(const Json& p) { if (onlineGame(p).isNull()) findGames([p] { joinNow(p); }); else joinNow(p); } // the very server they are in (a private one only if you may)
static N joinButton(const Json& p, string_view cls = "btn-green btn-sm", string label = "") { if (presenceOf(p) != "game" || !gameIdOf(p) || p["self"]) return N(); return button(label.empty() ? T("Join") : label, cls, [p] { joinPerson(p); }); }
bool isMe(const Json& p) { return me && p["userId"].l() == me.userId; }

// Someone in a grid of three: round picture, name, where they are, buttons under it.
N personCard(const Json& p, const vector<N>& buttons, const string& line) {
  N text = add(el("span", "person-words"), el("span", "person-name", p["name"].s()), line.empty() ? N() : el("span", "text-secondary", line), el("span", presenceOf(p) == "game" ? "person-where in-game" : "person-where", presenceWord(p)));
  N to = p["userId"].n() > 0 ? link({"profile", with({{"id", p["userId"].text()}})}, "person-link") : el("span", "person-link"); N card = add(el("div", "person-card"), add(to, personPicture(p, "", true), text)); // guests have no profile
  N row = add(el("div", "person-buttons"), buttons); if (!row->kids.empty()) card->append(row); return card;
}
// verb: request | accept | decline | cancel | remove
static void friendAction(const string& verb, const Json& p, Fn then = nullptr) {
  string name = p["name"].s();
  auto act = [verb, name, then] {
    launcher::friendAction(verb, with({{"name", name}}), [verb, then](const Reply& r) {
      string n = r.data["name"].s(); if (!r.ok) { feedback(r); return; }
      feedback(verb == "accept" || (verb == "request" && r.data["became"].s() == "friends") ? T("You and {0} are friends now.", n) : verb == "request" ? T("Friend request sent to {0}.", n) : verb == "decline" ? T("Ignored {0}’s request.", n) : verb == "cancel" ? T("Request to {0} taken back.", n) : T("{0} is no longer your friend.", n), true);
      friendData = r.data; showCounts(Json::object()); updatePage(); chatDock::friendsChanged(); if (then) then();
    });
  };
  if (verb != "remove") { act(); return; } ConfirmWant w; w.title = T("Unfriend"); w.text = T("Remove {0} from your friends?", name); w.yes = T("Unfriend"); w.cls = "btn-primary"; confirmBox(w, [act](bool yes) { if (yes) act(); });
}
static void follow(const Json& p, bool on, Fn then) { string name = p["name"].s(); launcher::setFollow(p["userId"].text(), on, [=](const Reply& r) { feedback(!r.ok ? r.say() : on ? T("You follow {0} now.", name) : T("You no longer follow {0}.", name), r.ok); if (r.ok && then) then(); }); }

// --- Friends ---------------------------------------------------------------------------------

static struct { Part content; string key; Json follows, found; } fr;
static void friendsUpdate();
static void loadFollows() { int at = visit; launcher::following([at](const Reply& r) { if (at != visit || !r.ok) return; fr.follows = with({{"following", r.data["following"]}, {"followers", r.data["followers"]}}); friendsUpdate(); }); }
static void findPeople(const string& q) {
  int at = visit; if (fr.found.isNull()) fr.content.box->replace({loadingState()});
  launcher::people(q, [at](const Reply& r) { if (at != visit) return; if (!r.ok) { fr.content.about = "-"; fr.content.box->replace({emptyState(r.say())}); return; } fr.found = Json::list(); for (auto& p : r.data["people"].items()) if (fr.found.size() < 120) fr.found.push(p); friendsUpdate(); });
}
static N askButton(const Json& p) {
  if (!me || isMe(p)) return N(); string s = p["friendStatus"].s(); auto act = [p](const char* verb) { string v = verb; return [p, v] { friendAction(v, p, [] { if (showing("friends")) findPeople(current.params["q"].s()); }); }; };
  return s == "FriendRequestReceived" ? button(T("Accept"), "btn-green btn-sm", act("accept")) : s == "FriendRequestSent" ? button(T("Request Sent"), "btn-secondary btn-sm", act("cancel")) : s == "NotFriend" ? button(T("Add Friend"), "btn-green btn-sm", act("request")) : N();
}
static Json peopleFacts(const Json& l) { Json o = Json::list(); for (auto& p : l.items()) o.push(Json::list({p["userId"], p["name"], presenceOf(p), presenceWord(p), p["friendStatus"], p["following"]})); return o; }
static void friendsUpdate() {
  if (current.params.has("q")) {
    if (fr.found.isNull()) return; const Json& all = fr.found;
    fr.content.draw(peopleFacts(all), [&](N box) {
      if (!all.size()) { box->append(emptyState(T("Nobody found."))); return; } int online = 0; N grid = el("div", "person-grid");
      for (auto& p : all.items()) { if (presenceOf(p) != "offline") online++; grid->append(personCard(p, {joinButton(p), askButton(p)}, isMe(p) ? T("You") : p["friendStatus"].s() == "Friend" ? T("Friend") : "")); }
      add(box, el("p", "result-line", plural((double)all.size(), "player", "players") + (online ? T(", {0} online", online) : "")), grid);
    });
    return;
  }
  if (!me || !friendData) return; const Json &friends = friendData["friends"], &in = friendData["incoming"], &out = friendData["outgoing"], &following = fr.follows["following"], &followers = fr.follows["followers"];
  fr.content.draw(Json::list({peopleFacts(friends), peopleFacts(in), peopleFacts(out), peopleFacts(following), peopleFacts(followers), bool(fr.follows)}), [&](N box) {
    auto tabs = pageTabs({{"friends", T("Friends"), (double)friends.size()}, {"following", T("Following"), (double)following.size()}, {"followers", T("Followers"), (double)followers.size()}, {"requests", T("Requests"), (double)in.size()}}, [](const string& k, N) { fr.key = k; });
    box->append(tabs->bar); for (auto& k : tabs->keys) box->append(tabs->panels[k]);
    auto fillIn = [&](const char* key, const Json& list, const string& none, std::function<vector<N>(const Json&)> buttons, const char* cls = "person-grid") { N panel = tabs->panels[key]; if (!list.size()) { panel->append(emptyState(none)); return; } N grid = el("div", cls); for (auto& p : list.items()) grid->append(personCard(p, buttons(p))); panel->append(grid); };
    fillIn("friends", friends, T("No friends yet. Find players with the search above."), [](const Json& p) { string name = p["name"].s(); return vector<N>{joinButton(p), button(T("Chat"), "btn-secondary btn-sm", [p] { chatDock::startWith(p["userId"]); }), moreMenu({{T("Send Message"), {"messages", with({{"to", name}})}}, {T("Unfriend"), [p] { friendAction("remove", p); }}}, T("More for {0}", name))}; });
    auto unfollow = [](const Json& p, bool on) { return button(on ? T("Follow") : T("Unfollow"), "btn-secondary btn-sm", [p, on] { follow(p, on, [] { if (showing("friends")) loadFollows(); }); }); }; auto none = [&](const string& t) { return fr.follows ? t : T("Loading…"); };
    fillIn("following", following, none(T("You don’t follow anyone.")), [&](const Json& p) { return vector<N>{joinButton(p), unfollow(p, false)}; });
    fillIn("followers", followers, none(T("Nobody follows you yet.")), [&](const Json& p) { return vector<N>{p["following"] ? N() : unfollow(p, true)}; });
    fillIn("requests", in, T("No friend requests."), [](const Json& p) { return vector<N>{button(T("Ignore"), "btn-secondary btn-sm", [p] { friendAction("decline", p); }), button(T("Accept"), "btn-primary btn-sm", [p] { friendAction("accept", p); })}; }, "person-grid halves");
    if (out.size()) { N grid = el("div", "person-grid"); for (auto& p : out.items()) grid->append(personCard(p, {button(T("Take Back"), "btn-secondary btn-sm", [p] { friendAction("cancel", p); })})); add(tabs->panels["requests"], el("h2", "", T("Requests You Sent")), grid); }
    tabs->select(fr.key);
  });
}
static void friendsShow(N root, const Json& params) {
  bool finding = params.has("q"); string q = params["q"].s(); InputWant w; w.max = 20; w.value = q; w.placeholder = w.label = T("Find players"); N box = input(w), form = add(el("form", "input-group"), box, el("button", "btn btn-secondary btn-sm", T("Search")));
  form->on(Ev::Submit, [b = box.get()](Event& e) { e.prevent(); string s = trim(b->value()); if (!s.empty() && !matches(s, "[A-Za-z0-9_]{1,20}")) { feedback(T("Names have letters, digits and _ only.")); return; } go("friends", with({{"q", s}})); });
  fr.content = Part{el("div")}; fr.key = params["tab"].s("friends"); fr.follows = fr.found = Json();
  root->replace({add(el("div", "page-head"), el("h1", "", !finding ? T("My Friends") : !q.empty() ? T("Search Results") : T("Everyone")), finding && me ? button(T("My Friends"), "btn-secondary btn-sm", [] { go("friends"); }) : N(), !finding || !q.empty() ? button(T("Everyone"), "btn-secondary btn-sm radon-only", [] { go("friends", with({{"q", ""}})); }) : N(), form), fr.content.box});
  if (finding) findPeople(q); else if (!me) accountNeeded(fr.content.box.get(), T("Sign up to add friends, see where they are playing and join them.")); else { if (friendData) friendsUpdate(); else fr.content.box->append(loadingState()); refreshPeople(false); loadFollows(); }
}

// --- a profile: the header card, then About | Creations ------------------------------------------

void reportPlayer(const Json& p) {
  vector<std::pair<string, string>> reasons = {{"", T("Pick a reason")}}; for (auto* r : {"Swearing", "Harassment", "Sexual content", "Scamming", "Exploiting", "Inappropriate name", "Other"}) reasons.push_back({r, lang::server(r)});
  N why = ui::select(reasons, "", ""); InputWant w; w.rows = 4; w.max = 1000; N text = input(w), form = add(el("form", "form"), field(T("What is wrong?"), why), field(T("Tell us more"), text)); ConfirmWant c; c.title = T("Report {0}", p["name"].s()); c.body = form; c.yes = T("Send"); c.cls = "btn-primary"; string about = p["about"].s(); Json id = p["userId"];
  confirmBox(c, [why, text, about, id](bool yes) { if (!yes) return; if (why->value().empty()) { feedback(T("Not sent: pick a reason.")); return; } string t = trim(text->value()); launcher::reportPlayer(with({{"userId", id}, {"reason", why->value()}, {"text", about + (about.empty() || t.empty() ? "" : "\n") + t}}), [](const Reply& r) { feedback(r.ok ? T("Reported. Thanks.") : r.say(), r.ok); }); });
}

static struct { N root, header; string key; Json person; } pr;
static void profileLoad();
static void blockPerson(const Json& p, bool on) {
  string name = p["name"].s(); auto act = [p, on, name] { launcher::setBlock(p["userId"].text(), on, [on, name](const Reply& r) { feedback(r.ok ? on ? T("{0} is blocked.", name) : T("{0} is unblocked.", name) : r.say(), r.ok); if (r.ok) { if (showing("profile")) profileLoad(); refreshPeople(true); } }); };
  if (!on) { act(); return; } ConfirmWant w; w.title = T("Block {0}", name); w.text = T("They can’t message, chat or trade with you, and you stop being friends."); w.yes = T("Block"); w.cls = "btn-primary"; confirmBox(w, [act](bool yes) { if (yes) act(); });
}
static N profileHeader(const Json& p) {
  string where = presenceOf(p), name = p["name"].s(); N text = add(el("div", "profile-words"), add(el("h1", "profile-name"), name, bcTag(p["membership"].s()), p["admin"] ? adminTag() : N())), at = el("p", "profile-where p-" + where); Json g = where == "game" ? onlineGame(p) : Json();
  if (!g.isNull()) { add(at, fill(T("Playing {0}"), {link({"game", gameParams(g)}, "", g["name"].s())}), p["online"].isObject() && p["online"]["privateServer"] ? " " + T("(private server)") : ""); } else at->text(isMe(p) && where == "offline" ? "" : presenceWord(p));
  N stats = el("ul", "profile-stats"); struct S { string label; const Json& count; const char* tab; }; bool self = p["self"].b();
  for (auto& s : {S{T("Friends"), p["friendCount"], "friends"}, S{T("Followers"), p["followerCount"], "followers"}, S{T("Following"), p["followingCount"], "following"}}) if (s.count.isNumber()) stats->append(add(el("li"), el("span", "stat-label", s.label), self ? link({"friends", with({{"tab", s.tab}})}, "stat-count", shortNumber(s.count.n())) : el("span", "stat-count", shortNumber(s.count.n()))));
  add(text, at, stats, p["followsYou"] && !self ? el("span", "text-secondary", T("Follows you")) : N()); N card = add(el("section", "section-content profile-header"), personPicture(p, "huge"), text), acts = el("div", "profile-actions");
  auto again = [p](const char* verb) { string v = verb; return [p, v] { friendAction(v, p, [] { if (showing("profile")) profileLoad(); }); }; };
  if (self) acts->append(button(T("Edit Avatar"), "btn-secondary", [] { go("avatar"); })); else if (!me) acts->append(button(T("Add Friend"), "btn-secondary", [] { openSignIn("signup"); })); else if (p["blocked"]) acts->append(button(T("Unblock"), "btn-secondary", [p] { blockPerson(p, false); }));
  else {
    string s = p["friendStatus"].s(); acts->append(button(T("Message"), "btn-secondary", [name] { go("messages", with({{"to", name}})); }));
    if (s == "Friend") acts->append(button(T("Chat"), "btn-secondary", [p] { chatDock::startWith(p["userId"]); })); else if (s == "FriendRequestSent") acts->append(button(T("Request Sent"), "btn-secondary", again("cancel")));
    else if (s == "FriendRequestReceived") add(acts, button(T("Accept"), "btn-primary", again("accept")), button(T("Ignore"), "btn-secondary", again("decline"))); else acts->append(button(T("Add Friend"), "btn-secondary", again("request")));
    add(acts, joinButton(p, "btn-green", T("Join Game"))); bool follows = p["following"].b();
    card->append(moreMenu({{follows ? T("Unfollow") : T("Follow"), [p, follows] { follow(p, !follows, [] { if (showing("profile")) profileLoad(); }); }, "", !p.has("following")}, {T("Trade Items"), {"trade", with({{"with", p["userId"].text()}, {"name", name}})}}, {T("Unfriend"), again("remove"), "", s != "Friend"},
      {T("Block"), [p] { blockPerson(p, true); }, "", !(p["blocked"].isBool() && !p["blocked"].b())}, {T("Report"), [p] { reportPlayer(p); }}}, T("More for {0}", name)));
  }
  card->append(acts); return card;
}
static void editBio(const Json& p) {
  PromptWant w; w.title = T("About"); w.label = T("Your description"); w.value = p["bio"].s(); w.longer = true; w.max = 200; w.yes = T("Save");
  promptBox(w, [](bool given, const string& t) { if (given) launcher::saveBio(t, [](const Reply& r) { feedback(r.ok ? T("Saved.") : r.say(), r.ok); if (r.ok && showing("profile")) profileLoad(); }); });
}
static N siteBadges(const Json& p) { // what the server gave them for playing, making friends and so on
  N head = add(el("div", "container-header"), el("h2", "", T("Radon Badges"))), list = el("ul", "section-content site-badges");
  for (auto& b : p["badges"].items()) { string key = b["key"].s(); N l = add(link([key] { openSite("/badges#" + key); }), badgePicture(key), el("span", "", lang::server(b["name"].s()))); l->tip(lang::server(b["text"].s())); list->append(add(el("li"), l)); }
  if (p["badges"].size() > 6) { list->addClass("short"); N more = button(T("See More"), "btn-secondary btn-xs btn-more"); more->click([m = more.get(), l = list.get()] { bool small = !l->hasClass("short"); l->toggle("short", small); m->text(small ? T("See More") : T("See Less")); }); head->append(more); }
  return add(el("section", "section"), head, list);
}
static void collection(N box, const Json& id, int at, size_t which, int shown) { // some of what they own
  static const char* kinds[] = {"hats", "hair", "faces", "shirts", "gear"}; if (which >= 5 || shown >= 8) { if (!shown) box->append(el("p", "text-secondary", T("No items yet."))); return; }
  launcher::inventory(id.text(), kinds[which], [=](const Reply& r) { if (at != visit) return; int n = shown; for (auto& i : r.data["items"].items()) { if (n >= 8) break; Json item = i; N l = add(link([item] { openItem(item); }), itemPicture(i, "profile-item")); l->tip(i["name"].s()); box->append(l); n++; } collection(box, id, at, which + 1, n); });
}
static N wearing(const Json& p) { // their picture on the left, some of what they own on the right
  N picture = el("div", "profile-avatar-picture"), img = el("img"), items = el("div", "profile-items"); img->on(Ev::Error, [i = img.get()](Event&) { N keep(i); loop::post([keep] { if (keep->parent) keep->replaceWith(el("span", "text-secondary", T("No picture yet"))); }); }); img->src(avatarUrl(p["userId"], 420)); picture->append(img); collection(items, p["userId"], visit, 0, 0);
  return add(el("section", "section"), sectionHead(T("Currently Wearing"), {"inventory", p["self"] ? Json::object() : with({{"id", p["userId"].text()}, {"name", p["name"]}})}, T("Inventory")), add(el("div", "section-content profile-avatar"), picture, items));
}
static void profileAbout(N panel, const Json& p) {
  bool self = p["self"].b(); string bio = p["bio"].s(); N head = add(el("div", "container-header"), el("h2", "", T("About")), self ? button(T("Edit"), "btn-secondary btn-xs btn-more", [p] { editBio(p); }) : N());
  N box = add(el("div", "section-content profile-about"), el("p", bio.empty() ? "about-text text-secondary" : "about-text", !bio.empty() ? bio : self ? T("Say something about yourself.") : T("{0} has no description.", p["name"].s()))), foot = el("div", "profile-about-foot");
  if (p["previousNames"].size()) { vector<string> n; for (auto& x : p["previousNames"].items()) n.push_back(x.s()); foot->append(el("span", "text-secondary", T("Past usernames: {0}", join(n, ", ")))); } if (me && !self) foot->append(textButton(T("Report"), [p] { reportPlayer(p); }, "report-link")); if (!foot->kids.empty()) box->append(foot);
  add(panel, add(el("section", "section"), head, box), wearing(p));
  if (self && friendData["friends"].size()) { N row = el("div", "section-content friends-row"); const Json& f = friendData["friends"]; for (size_t i = 0; i < f.size() && i < 9; i++) row->append(add(el("div", "friend"), add(link({"profile", with({{"id", f[i]["userId"].text()}})}, "friend-link"), personPicture(f[i], "", true), el("span", "friend-name", f[i]["name"].s())))); panel->append(add(el("section", "section"), sectionHead(T("Friends ({0})", (int)f.size()), "friends"), row)); }
  if (p["badges"].size()) panel->append(siteBadges(p));
  N groups = el("div"); panel->append(groups); int at = visit;
  launcher::groups("GET", "groups/of/" + p["userId"].text(), Json(), [groups, at](const Reply& r) { const Json& all = r.data["groups"]; if (at != visit || !all.size()) return; groups->cls("section"); vector<N> cards; for (auto& g : all.items()) if (cards.size() < 40) cards.push_back(groupCard(g, g["role"].s())); add(groups, el("h2", "", T("Groups ({0})", (int)all.size())), scroller(cards)); });
  double visits = 0; for (auto& g : p["games"].items()) visits += g["visits"].n();
  panel->append(add(el("section", "section"), el("h2", "", T("Statistics")), add(el("dl", "section-content stat-row"), add(el("div"), el("dt", "", T("Join Date")), el("dd", "", p["joinedAt"] ? dayText(p["joinedAt"].s()) : "-")), add(el("div"), el("dt", "", T("Place Visits")), el("dd", "", number(visits))))));
}
static void chooseGames() {
  launcher::myGames([](const Reply& r) {
    if (!r.ok) { feedback(r); return; } size_t max = r.data["maxOnProfile"].i(10); const Json& mine = r.data["games"];
    if (!mine.size()) { DialogWant d; d.title = T("Games on Your Profile"); d.body = el("p", "", T("You have no games yet. Publish one from Studio first.")); d.buttons = {button(T("Open Studio"), "btn-primary", [] { closeDialog(); openStudio(); }), button(T("Close"), "btn-secondary", closeDialog)}; openDialog(std::move(d)); return; }
    auto boxes = std::make_shared<vector<std::pair<N, string>>>(); N all = el("div", "choose-games"); auto limit = [boxes, max] { size_t n = 0; for (auto& b : *boxes) n += b.first->checked; for (auto& b : *boxes) b.first->setDisabled(n >= max && !b.first->checked); };
    for (auto& g : mine.items()) { Check c = checkLine("", g["onProfile"].b()); c.wrap->addClass("choose-game"); boxes->push_back({c.box, g["placeId"].text()}); c.box->on(Ev::Change, [limit](Event&) { limit(); }); add(c.wrap, gameThumb(g, "choose-picture"), add(el("span"), g["name"].s(), g["enabled"] ? N() : el("span", "text-secondary", " " + T("(Private)")))); all->append(c.wrap); } limit();
    ConfirmWant w; w.title = T("Games on Your Profile"); w.body = all; w.yes = T("Save"); w.cls = "btn-primary"; confirmBox(w, [boxes](bool yes) { vector<string> ids; for (auto& b : *boxes) if (b.first->checked) ids.push_back(b.second); boxes->clear(); if (yes) launcher::showGames(ids, [](const Reply& r) { feedback(r.ok ? T("Saved.") : r.say(), r.ok); if (r.ok && showing("profile")) profileLoad(); }); });
  });
}
// Their games, as big slides or a grid; on your own profile you choose which.
struct Creations { N section; Json person; bool grid = false; size_t slide = 0; };
static void drawCreations(std::shared_ptr<Creations> c) {
  const Json& games = c->person["games"]; bool self = c->person["self"].b(); N tools = el("div", "button-row"); std::weak_ptr<Creations> weak = c; if (self) tools->append(button(T("Choose Games"), "btn-secondary btn-xs", chooseGames));
  if (games.size() > 1) for (bool grid : {false, true}) { N view = iconButton(grid ? "grid" : "slides", grid ? T("Grid") : T("Slides"), "btn btn-secondary btn-xs view-button", [c, grid] { c->grid = grid; loop::post([c] { drawCreations(c); }); }); view->attr("aria-pressed", c->grid == grid ? "true" : "false"); tools->append(view); }
  c->section->replace({add(el("div", "container-header"), el("h2", "", T("Games")), tools)}); if (!games.size()) { c->section->append(emptyState(self ? T("No games on your profile.") : T("{0} shows no games.", c->person["name"].s()))); return; }
  if (c->grid) { c->section->append(gameGrid(games.items())); return; } Json g = games[c->slide % games.size()], on = onlineMatch(g); N play = button(T("Play"), "btn-green", [g, on] { if (!on.isNull()) playGame(on); else go("game", gameParams(g)); }); play->setDisabled(!playable(on) || gameOpen());
  N text = add(el("div", "creation-words"), link({"game", gameParams(g)}, "creation-name", g["name"].s()), el("p", "about-text", g["description"] ? g["description"].s() : on["description"].s()), add(el("dl", "stat-row"), add(el("div"), el("dt", "", T("Playing")), el("dd", "", number(g["playing"].n()))), add(el("div"), el("dt", "", T("Visits")), el("dd", "", shortNumber(g["visits"].n())))), play);
  N box = add(el("div", "section-content creation-slide"), add(link({"game", gameParams(g)}), gameThumb(g, "creation-picture")), text);
  if (games.size() > 1) for (bool on_ : {false, true}) { string name = on_ ? "next" : "prev"; box->append(iconButton(name, on_ ? T("Next game") : T("Previous game"), "slide-arrow " + name, [c, on_] { size_t n = c->person["games"].size(); c->slide = (c->slide + (on_ ? 1 : n - 1)) % n; loop::post([c] { drawCreations(c); }); })); } c->section->append(box);
}
static void profileLoad() {
  int at = visit; launcher::profile(current.params["id"].text(), [at](const Reply& r) {
    if (at != visit) return; if (!r.ok) { pr.root->replace({emptyState(r.say())}); return; } pr.person = r.data; auto tabs = pageTabs({{"about", T("About")}, {"creations", T("Creations")}}, [](const string& k, N) { pr.key = k; }); pr.header = profileHeader(pr.person);
    pr.root->replace({pr.header, tabs->bar, tabs->panels["about"], tabs->panels["creations"]}); profileAbout(tabs->panels["about"], pr.person); auto c = std::make_shared<Creations>(); c->section = el("section", "section"); c->person = pr.person; tabs->panels["creations"]->append(c->section); drawCreations(c); tabs->select(pr.key);
  });
}
static void profileRefresh() { // where they are, kept current; the rest is only read when the page opens
  if (pr.person.isNull() || dialogOpen() || popoverOpen()) return; int at = visit;
  launcher::profile(current.params["id"].text(), [at](const Reply& r) { if (at != visit || !r.ok || pr.person.isNull()) return; auto facts = [](const Json& p) { return Json::list({presenceOf(p), presenceWord(p), gameIdOf(p), p["friendStatus"], p["following"], p["friendCount"], p["followerCount"], p["followingCount"]}); }; bool changed = facts(pr.person) != facts(r.data); pr.person = r.data; if (changed) { N next = profileHeader(r.data); pr.header->replaceWith(next); pr.header = next; } });
}
void peoplePages() {
  Page p; p.tab = ""; p.show = friendsShow; p.update = friendsUpdate; p.refresh = [] { if (current.params.has("q")) findPeople(current.params["q"].s()); else if (me) loadFollows(); }; definePage("friends", p);
  p = Page(); p.tab = ""; p.refresh = profileRefresh; p.leave = [] { pr = {}; }; p.show = [](N root, const Json& params) { pr = {}; pr.root = root; pr.key = params["tab"].s("about"); if (!params["id"]) { accountNeeded(root.get(), T("Sign up for a profile of your own.")); return; } root->replace({loadingState()}); profileLoad(); }; definePage("profile", p);
}
