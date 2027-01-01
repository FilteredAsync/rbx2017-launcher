// Home, Games and a game's own page; starting a game and the loading screen;
// links that open games; Studio and place files.
#include "pages/core.h"
#include "plat/sys.h"
using namespace ui;

// --- the game list ---------------------------------------------------------------------

static double rating(const Json& g) { auto v = votes.find(g["placeId"].text()); return v != votes.end() && v->second.up + v->second.down ? (double)v->second.up / (v->second.up + v->second.down) : -1; }
static int totalVotes(const Json& g) { auto v = votes.find(g["placeId"].text()); return v == votes.end() ? 0 : v->second.up + v->second.down; }
static int byName(const Json& x, const Json& y) { string a = lower(upperText(plainName(x["name"].s()))), b = lower(upperText(plainName(y["name"].s()))); return a < b ? -1 : a > b ? 1 : 0; }
static int cmp(double a, double b) { return a > b ? -1 : a < b ? 1 : 0; } // the larger one first
static int popular(const Json& x, const Json& y) { int c = cmp(x["playing"].n(), y["playing"].n()); if (!c) c = cmp(rating(x), rating(y)); return c ? c : byName(x, y); }
static int compare(const string& sort, const Json& x, const Json& y) {
  if (sort == "recent") return cmp(x["placeId"].n(), y["placeId"].n()); if (sort == "az") return byName(x, y);
  if (sort == "top-rated") { int c = cmp(rating(x), rating(y)); if (!c) c = cmp(totalVotes(x), totalVotes(y)); return c ? c : byName(x, y); } return popular(x, y);
}
struct Sort { const char *key, *title; };
static const Sort SORTS[] = {{"popular", "Popular"}, {"top-rated", "Top Rated"}, {"recent", "Recently Added"}, {"az", "A to Z"}};
static string sortTitle(const string& key) { for (auto& s : SORTS) if (key == s.key) return T(s.title); return T("Games"); }
static vector<Json> sorted(vector<Json> games, const string& sort) { std::stable_sort(games.begin(), games.end(), [&](const Json& x, const Json& y) { return compare(sort, x, y) < 0; }); return games; }
static vector<Json> firstOf(vector<Json> v, size_t n) { if (v.size() > n) v.resize(n); return v; }

static bool finding = false, gamesLoaded = false; static vector<Fn> afterFound; static string gamesError; static vector<string> favoriteGames; // place IDs, newest first

// Players in a game, all its servers together: the server's count, or who it says is in that game (older servers).
static int playersIn(const Json& g) { if (g["playing"].isNumber()) return g["playing"].i(); int n = 0; for (auto& p : onlinePlayers.items()) if (p["placeId"].text() == g["placeId"].text()) n++; return n; }

void findGames(Fn then) { // asks the server for its games; the page showing hears of it (update)
  if (then) afterFound.push_back(std::move(then)); if (finding) return;
  auto told = [] { auto all = std::move(afterFound); afterFound.clear(); for (auto& f : all) f(); };
  if (serverAddress().empty()) { gamesError = T("Set your server address first (Settings, Account Info)."); told(); return; }
  finding = true;
  launcher::games([told](const Reply& r) {
    finding = false; gamesLoaded = true; lastGames = Json::list(); gamesError = r.ok ? "" : r.say();
    if (r.ok) for (auto g : r.data.items()) { g.set("playing", playersIn(g)); lastGames.push(g); }
    paintPlayers(lastGames); updatePage(); told(); vector<string> ids; for (auto& g : lastGames.items()) ids.push_back(g["placeId"].text()); if (ids.empty()) return;
    launcher::gameVotes(ids, [](const Reply& r) { if (!r.ok) return; for (auto& e : r.data.entries()) votes[e.first] = {e.second["up"].i(), e.second["down"].i()}; paintBars(); updatePage(); });
  });
}
static vector<Json> listWhere(bool privateOnes) { vector<Json> o; for (auto& g : lastGames.items()) if (g["private"].b() == privateOnes) o.push_back(g); return o; }
static vector<Json> publicGames() { return listWhere(false); } // your own private games are in the list too, but not among everyone's
static bool mustBuy(const Json& g) { return g["price"].n() > 0 && !g["owned"]; }
Json gameById(const string& id) { if (!id.empty()) for (auto& g : lastGames.items()) if (g["placeId"].text() == id) return g; return Json(); }
static bool listed(const Json& g) { return g["placeId"] && !gameById(g["placeId"].text()).isNull(); }
bool playable(const Json& g) { Json now = gameById(g["placeId"].text()); return now.isObject() && (now["servers"].size() > 0 || now["canStart"]); } // a server runs, or one can start
Json onlineMatch(const Json& entry) { Json g = gameById(entry["placeId"].text()); if (g.isNull()) for (auto& x : lastGames.items()) if (x["name"] == entry["name"]) return x; return g; }
static Json recentList() { Json l = Json::parse(store::get("recent")); return l.isList() ? l : Json::list(); }
static void rememberPlayed(const Json& g) {
  Json list = Json::list({with({{"name", g["name"]}, {"placeId", g["placeId"]}, {"creator", g["creator"].s()}, {"thumbnail", g["thumbnail"]}, {"when", (double)nowMs()}})});
  for (auto& e : recentList().items()) if (list.size() < 12 && !(e["placeId"] ? e["placeId"].text() == g["placeId"].text() : e["name"] == g["name"])) list.push(e);
  store::set("recent", list.dump());
}

void Part::draw(const Json& now, const std::function<void(N box)>& fill) {
  string s = now.dump(); if (s == about || !box) return; about = s; auto can = box->qa("a, button"); int focused = -1; for (size_t i = 0; i < can.size(); i++) if (can[i]->focused()) focused = (int)i;
  vector<float> at; for (auto& t : box->qa(".game-row-track")) at.push_back(t->scrollX);
  box->clear(); fill(box); auto tracks = box->qa(".game-row-track"); bool any = false; for (size_t i = 0; i < tracks.size() && i < at.size(); i++) if (at[i]) any = true;
  if (any) { D->update(); for (size_t i = 0; i < tracks.size() && i < at.size(); i++) if (at[i]) tracks[i]->scrollTo(at[i], 0); }
  if (focused >= 0) { auto again = box->qa("a, button"); if (focused < (int)again.size()) D->setFocus(again[focused].get(), navByKeys()); }
}
static Json cardFacts(const vector<Json>& games) { Json l = Json::list(); for (auto& g : games) l.push(Json::list({g["placeId"], g["name"], g["thumbnail"], g["price"]})); return l; }

// --- Home -----------------------------------------------------------------------------------

static struct { Part friends, recent, favorites, rows, halves, host; } home;

static void homeFriends(Node* box) {
  const Json& friends = friendData["friends"]; N row = el("div", "section-content friends-row");
  box->append(add(el("section", "section"), sectionHead(friendData ? T("Friends ({0})", (int)friends.size()) : T("Friends"), "friends"), row)); if (!friendData) { row->append(loadingState()); return; }
  if (!friends.size()) { add(row, el("p", "", T("No friends yet.")), link({"friends", extras() ? with({{"q", ""}}) : Json::object()}, "btn btn-secondary btn-sm", T("Find Players"))); row->addClass("empty"); return; }
  for (size_t i = 0; i < friends.size() && i < 18; i++) { // whoever is around comes first; two rows of nine, as in 2017
    Json f = friends[i]; string where = presenceOf(f), word = presenceWord(f);
    N card = add(el("div", "friend"), add(link({"profile", with({{"id", f["userId"].text()}})}, "friend-link"), personPicture(f, "", true), el("span", "friend-name", f["name"].s())));
    if (where != "offline") card->append(el("span", "friend-status", word)); if (where == "game" && onlineGame(f)) card->append(button(T("Join"), "btn-green btn-xs", [f] { joinPerson(f); })); card->tip(f["name"].s() + ", " + word); row->append(card);
  }
}
// Today's ways to earn ROBUX, each with how far you are. big: a card for each.
N earnList(const Json& data, bool big) {
  const Json& e = data["earn"]; N list = el("ul", big ? "earn-rows" : "earn-list");
  auto row = [&](const string& what, const Json& amount, const string& text, bool done) {
    N how = add(el("span", "earn-state"), done ? icon("check") : N(), text);
    list->append(big ? add(el("li", done ? "section-content done" : "section-content"), priceNode(amount, "big"), add(el("div"), el("span", "earn-what", what), how)) : add(el("li", done ? "done" : ""), el("span", "earn-what", what), priceNode(amount), how));
  };
  bool full = e["playToday"].n() >= e["playMax"].n(); string ofDay = T("{0} of {1} today", number(e["playToday"].n()), number(e["playMax"].n()));
  if (e["daily"]) row(T("Visit every day"), e["daily"], e["dailyDone"] ? T("Done today") : T("Not yet"), e["dailyDone"].b());
  if (e["streak"]) row(T("Visit {0} days in a row", e["streakDays"].i()), e["streak"], T("Day {0} of {1}", e["streakDay"].i(), e["streakDays"].i()), e["streakDay"] == e["streakDays"]);
  if (e["playAmount"]) row(T("Play for {0} minutes", e["playEvery"].i()), e["playAmount"], ofDay, full);
  if (e["badge"]) row(T("Win a badge"), e["badge"], e.has("streak") ? ofDay : T("Each"), e.has("streak") && full); // older servers count badges on their own
  if (e["friend"]) { bool done = e["friendToday"].n() >= e["friendMinutes"].n(); row(T("Play {0} minutes with a friend", e["friendMinutes"].i()), e["friend"], done ? T("Done today") : T("{0} of {1} min", number(e["friendToday"].n()), number(e["friendMinutes"].n())), done); }
  if (e["visitAmount"]) row(T("Someone plays your game for {0} minutes", e["visitEvery"].i()), e["visitAmount"], T("{0} of {1} today", number(e["visitToday"].n()), number(e["visitMax"].n())), e["visitToday"].n() >= e["visitMax"].n());
  return list;
}

static void homeUpdate() {
  Json about = Json::list({bool(me), friendData.isNull()}); for (size_t i = 0; i < friendData["friends"].size() && i < 18; i++) { const Json& f = friendData["friends"][i]; about.push(Json::list({f["userId"], f["name"], presenceOf(f), presenceWord(f), bool(onlineGame(f))})); }
  home.friends.draw(about, [](N box) { if (me) homeFriends(box.get()); });

  Json played = recentList(); bool noFiles = state["needsFiles"] && !downloadingFiles(); about = Json::list({noFiles, gamesLoaded}); for (auto& e : played.items()) about.push(Json::list({e["placeId"], e["thumbnail"], !onlineMatch(e).isNull()}));
  home.recent.draw(about, [&](N box) {
    if (noFiles) box->append(add(el("div", "alert"), T("The game files aren’t on this PC yet."), " ", button(T("Download"), "btn-secondary btn-sm", [] { if (!getFirstFiles()) go("settings", with({{"panel", "storage"}})); })));
    if (!played.size()) return; vector<N> cards; for (auto& e : played.items()) { Json on = onlineMatch(e); cards.push_back(gameCard(on.isNull() ? e : on, !on.isNull() || !gamesLoaded ? "" : T("Offline"))); }
    box->append(add(el("section", "section"), sectionHead(T("Recently Played")), scroller(cards)));
  });

  auto games = publicGames(); vector<Json> liked; for (auto& id : favoriteGames) for (auto& g : games) if (g["placeId"].text() == id && liked.size() < 18) liked.push_back(g);
  home.favorites.draw(cardFacts(liked), [&](N box) { if (!liked.empty()) box->append(gameRow(T("My Favorites"), liked)); });

  auto top = firstOf(sorted(games, "popular"), 18);
  home.rows.draw(gamesLoaded ? Json::list({gamesError, cardFacts(top), (int)games.size()}) : Json::list({"loading"}), [&](N box) {
    if (!gamesLoaded) box->append(skeletonCards(6)); else if (!gamesError.empty()) box->append(emptyState(gamesError)); else if (games.empty()) box->append(emptyState(T("No games are online right now.")));
    else { box->append(gameRow(T("Popular"), top, {"games", with({{"sort", "popular"}})})); if (games.size() > 5) box->append(gameRow(T("Recently Added"), firstOf(sorted(games, "recent"), 18), {"games", with({{"sort", "recent"}})})); }
  });

  auto news = shownNews(); Json earn = extras() ? robux : Json(); about = Json::list(); for (auto& n : news) about.push(n["id"]); about.push(earn["balance"]); about.push(earn["earn"]); // 2017's Home had no such list
  home.halves.draw(about, [&](N box) {
    if (news.empty() && !earn) return; N halves = el("div", earn ? "halves" : ""), list = el("div", "section-content"); box->append(halves); if (news.empty()) list->append(el("p", "text-secondary", T("No news.")));
    for (size_t i = 0; i < news.size() && i < 5; i++) { Json n = news[i]; list->append(add(el("article", n["level"].s() == "important" ? "news-item important" : "news-item"), el("h3", "", n["title"] ? n["title"].s() : n["text"].s()), n["title"] ? el("p", "", n["text"].s()) : N(), el("time", "text-secondary", dayText(n["postedAt"].s())), iconButton("close", T("Dismiss"), "news-dismiss", [n] { dismissNews(n); }))); }
    halves->append(add(el("section", "section"), sectionHead(T("News")), list));
    if (earn) halves->append(add(el("section", "section radon-only"), sectionHead(T("Earn ROBUX"), {"robux", with({{"tab", "robux"}})}, T("See More")), add(el("div", "section-content"), earnList(earn))));
  });

  const Json& web = state["web"]; bool host = state["canHost"] && web.isObject(); // the host's own machine at a glance
  home.host.draw(host ? Json::list({web["running"], web["tailscaleUrl"], (int)onlinePlayers.size()}) : Json::list(), [&](N box) {
    if (!host) return; N stats = el("dl", "section-content stat-row"); auto line = [&](const string& a, const string& b) { stats->append(add(el("div"), el("dt", "", a), el("dd", "", b))); };
    line(T("Web server"), web["running"] ? T("Running") : T("Stopped")); line("Tailscale", web["tailscaleUrl"] ? hostOf(web["tailscaleUrl"].s()) : T("Not connected")); line(T("Players in games"), number((double)onlinePlayers.size()));
    box->append(add(el("section", "section"), sectionHead(T("Your Server"), {"settings", with({{"panel", "server"}})}, T("Manage")), stats));
  });
}
static void homeShow(N root, const Json&) {
  N picture = me ? link("avatar", "hello-picture") : link([] { openSignIn("signup"); }, "hello-picture"); picture->tip(me ? T("Edit your avatar") : T("Sign up")); picture->append(avatarPicture(me ? Json(me.id()) : Json(0), me ? me.name : T("Guest"), "huge"));
  for (Part* p : {&home.friends, &home.recent, &home.favorites, &home.rows, &home.halves, &home.host}) { p->box = el("div"); p->about = "-"; }
  root->replace({add(el("section", "hello"), picture, el("h1", "", me ? T("Hello, {0}!", me.name) : T("Hello, Guest!"))), home.friends.box, home.recent.box, home.favorites.box, adSlot("leaderboard"), home.rows.box, home.halves.box, home.host.box});
  homeUpdate(); findGames(); refreshPeople(true); refreshRobux(); if (!me || me.offline) { favoriteGames.clear(); return; }
  launcher::homeGames([](const Reply& r) { if (!r.ok || !r.data["favorites"].isList()) return; favoriteGames.clear(); for (auto& f : r.data["favorites"].items()) favoriteGames.push_back(f.text()); if (showing("home")) homeUpdate(); });
}

// --- Games ------------------------------------------------------------------------------------

static Part gamesPart;
static void gamesUpdate() {
  string q = current.params["q"].s(), sort = current.params["sort"].s(); auto games = publicGames(), own = listWhere(true); Json rated = Json::list(); for (auto& g : sorted(games, "top-rated")) rated.push(g["placeId"]);
  gamesPart.draw(gamesLoaded ? Json::list({gamesError, cardFacts(sorted(games, sort.empty() ? "popular" : sort)), rated, cardFacts(own)}) : Json::list({"loading"}), [&](N box) {
    if (!gamesLoaded) { N grid = el("div", "game-grid"), cards = skeletonCards(12); for (auto c : vector<N>(cards->kids)) grid->append(c->take()); box->append(grid); return; }
    if (!gamesError.empty()) { box->append(add(emptyState(gamesError), button(T("Try Again"), "btn-secondary btn-sm", [] { findGames(); }))); return; }
    if (!q.empty()) {
      string needle = lower(q); auto rank = [&](const Json& g) { return has(lower(g["name"].s()), needle) ? 0 : 1; }; vector<Json> found; for (auto& g : games) if (has(lower(g["name"].s() + " " + g["creator"].s() + " " + g["description"].s()), needle)) found.push_back(g);
      std::stable_sort(found.begin(), found.end(), [&](const Json& x, const Json& y) { int a = rank(x), b = rank(y); return a != b ? a < b : popular(x, y) < 0; });
      box->append(add(el("p", "result-line"), plural((double)found.size(), "game", "games") + " ", link("games", "", T("Show all games")))); if (!found.empty()) { box->append(gameGrid(found)); return; }
      box->append(emptyState(T("No games match that."))); box->append(gameRow(T("Popular"), firstOf(sorted(games, "popular"), 18), {"games", with({{"sort", "popular"}})})); return;
    }
    if (sort.empty() && !own.empty()) box->append(gameRow(T("Your Private Games"), own)); if (games.empty()) { box->append(emptyState(T("No games are online right now."))); return; }
    if (!sort.empty()) { box->append(gameGrid(sorted(games, sort))); return; }
    if (games.size() < 8) { box->append(gameGrid(sorted(games, "popular"))); return; } // few games: all of them at once, not the same ones three times
    for (auto* key : {"popular", "top-rated", "recent"}) box->append(gameRow(sortTitle(key), sorted(games, key), {"games", with({{"sort", key}})}));
  });
}
static void gamesShow(N root, const Json& params) {
  string q = params["q"].s(), sort = params["sort"].s(); N heading = el("h1", string("games-heading") + (q.empty() && sort.empty() ? " sr-only" : ""), !q.empty() ? T("Results for “{0}”", q) : sortTitle(sort));
  vector<std::pair<string, string>> orders = {{"", T("Default")}}; for (auto& s : SORTS) orders.push_back({s.key, T(s.title)}); N order = ui::select(orders, sort, T("Sort games"), [](const string& v) { go("games", v.empty() ? Json::object() : with({{"sort", v}})); }); order->setDisabled(!q.empty());
  N reload = iconButton("refresh", T("Refresh"), "icon-button"); reload->click([r = reload.get()] { r->setDisabled(true); N keep(r); findGames([keep] { keep->setDisabled(false); }); });
  gamesPart = Part{el("div")}; root->replace({adSlot("leaderboard"), add(el("div", "games-filters"), order, reload, button(T("Play a File"), "btn-secondary btn-sm radon-only", [] { playFile(); }), button(T("Studio"), "btn-secondary btn-sm games-studio", [] { openStudio(); })), heading, gamesPart.box}); gamesUpdate(); findGames();
}

// --- a game's page --------------------------------------------------------------------------------

constexpr float SIDE_AD_MIN = 1360; // the window's width with room for a skyscraper beside the page
struct Shown { // of the page showing
  Json game, page; string tab; TabsRef tabs; N favorite, star, stars, badges, store, privates, bar, thumbs[2], counts[2]; Part stats, servers; bool canVote = false, isFavorite = false; int up = 0, down = 0, mine = 0;
  string id() const { return game["placeId"].text(); }
};
static std::unique_ptr<Shown> shown;
bool gameOpen() { return state["play"]["active"].b(); }

static void setFavorite(const Json& d) {
  shown->isFavorite = d["favorite"].b(); shown->favorite->hide(false); shown->star->replace({icon(shown->isFavorite ? "starred" : "star")}); shown->stars->text(shortNumber(d["favorites"].n()));
  string say = shown->isFavorite ? T("Remove from Favorites") : T("Add to Favorites"); shown->favorite->tip(say); shown->favorite->label(say);
}
static N favoriteBox() { // the star and how many have it; hidden on a server without favorites
  shown->star = el("span"); shown->star->css("display", "contents"); shown->stars = el("span"); N n = el("button", "favorite-button hidden"); n->attr("type", "button"); add(n, shown->star, shown->stars); shown->star->append(icon("star")); string id = shown->id();
  n->click([id] {
    if (!me) { feedback(T("Log in to add favorites.")); return; }
    launcher::favorite(id, !shown->isFavorite, [id](const Reply& r) { if (!r.ok) { feedback(r); return; } favoriteGames.erase(std::remove(favoriteGames.begin(), favoriteGames.end(), id), favoriteGames.end()); if (r.data["favorite"]) favoriteGames.insert(favoriteGames.begin(), id); if (shown && shown->id() == id) setFavorite(r.data); });
  });
  return shown->favorite = n;
}
static void drawVotes(int up, int down, int mine) {
  shown->up = up; shown->down = down; shown->mine = mine; votes[shown->id()] = {up, down};
  for (int i = 0; i < 2; i++) { shown->counts[i]->text(shortNumber(i ? down : up)); shown->thumbs[i]->toggle("on", mine == (i ? -1 : 1)); shown->thumbs[i]->attr("aria-pressed", mine == (i ? -1 : 1) ? "true" : "false"); } paintBar(shown->bar.get());
}
static void castVote(int value) {
  if (!me) { feedback(T("Log in to vote on games.")); return; } if (!shown->canVote) { feedback(T("You can’t vote on this game.")); return; }
  int up = shown->up, down = shown->down, was = shown->mine, mine = was == value ? 0 : value; string id = shown->id();
  drawVotes(up - (was == 1) + (mine == 1), down - (was == -1) + (mine == -1), mine); // at once on screen; the server's count follows
  launcher::vote(id, mine, [=](const Reply& r) { if (!r.ok) feedback(r); if (!shown || shown->id() != id) return; const Json& v = r.data["votes"]; if (r.ok && v) drawVotes(v["up"].i(), v["down"].i(), v["mine"].i()); else drawVotes(up, down, was); });
}
static N voteBox() { // thumbs with their counts and the bar between them
  shown->bar = voteBar(shown->id()); for (int i = 0; i < 2; i++) { string name = i ? "down" : "up"; shown->thumbs[i] = iconButton(name, i ? T("I don’t like this game") : T("I like this game"), "vote-button " + name, [i] { castVote(i ? -1 : 1); }); shown->counts[i] = el("span", "vote-count " + name); }
  auto v = votes[shown->id()]; drawVotes(v.up, v.down, 0); return add(el("div", "game-votes"), shown->thumbs[0], add(el("div", "vote-middle"), shown->bar, add(el("div", "vote-counts"), shown->counts[0], shown->counts[1])), shown->thumbs[1]);
}

static void paintPlay() {
  N play = byId("game-play"); if (!shown || !play) return; const Json& g = shown->game; bool can = playable(g), buying = mustBuy(g); play->setDisabled(!can || gameOpen()); play->toggle("game-buy", buying); play->text(buying ? T("Buy for R$ {0}", number(g["price"].n())) : T("Play")); play->label((buying ? T("Buy") : T("Play")) + " " + g["name"].s());
  play->next()->text(!can ? T("This game is offline right now.") : gameOpen() ? T("A game is already open.") : g["private"] ? T("Private") : me || buying ? "" : T("You join as a guest."));
}
static void drawGameStats() {
  const Json &g = shown->game, &p = shown->page; Json facts = Json::list(); auto fact = [&](const string& name, const string& v) { facts.push(Json::list({name, v})); };
  fact(T("Playing"), number(listed(g) ? g["playing"].n() : 0)); if (p["visits"].isNumber()) fact(T("Visits"), shortNumber(p["visits"].n())); if (g["maxPlayers"]) fact(T("Max Players"), number(g["maxPlayers"].n())); fact(T("Servers"), number((double)g["servers"].size()));
  if (p["badges"].isList()) fact(T("Badges"), number((double)p["badges"].size())); if (p["passes"].isList()) fact(T("Passes"), number((double)p["passes"].size()));
  shown->stats.draw(facts, [&](N box) { for (auto& f : facts.items()) box->append(add(el("div"), el("dt", "", f[0].s()), el("dd", "", f[1].s()))); });
}
// A badge's or pass's picture: the asset, or for a pass made on Develop the server's own copy (its icon is the pass itself).
static N itemIcon(const Json& item) {
  if (!item["icon"]) return el("span", "icon-blank"); N img = el("img"); Node* i = img.get(); img->on(Ev::Error, [i](Event&) { N keep(i); loop::post([keep] { if (keep->parent) keep->replaceWith(el("span", "icon-blank")); }); });
  string id = urlPart(item["icon"].text()); img->src(item["icon"].text() == item["id"].text() ? NET + "api/launcher/creator/product-icon/" + id : NET + "asset/?id=" + id); return img;
}
static void drawBadges(const Json& badges) {
  if (!badges.size()) return; int earned = 0; N list = el("ul", "stack-list");
  for (auto& b : badges.items()) { bool own = b["owned"].b(); earned += own; list->append(add(el("li", own ? "badge-row owned" : "badge-row"), itemIcon(b), add(el("div", "badge-words"), el("h3", "", b["name"].s()), b["description"] ? el("p", "", b["description"].s()) : N()), own ? el("span", "own-mark", T("You have this")) : N())); }
  shown->badges->replace({add(el("section", "section"), add(el("div", "container-header"), el("h2", "", T("Game Badges")), me ? el("span", "text-secondary", T("{0} of {1} won", earned, (int)badges.size())) : N()), list)});
}
static void drawPasses(const Json& passes) {
  if (!passes.size()) { shown->store->replace({emptyState(T("This game has no passes."))}); return; } N grid = el("div", "pass-grid");
  for (auto& p : passes.items()) {
    bool own = p["owned"].b(); N card = el("button", own ? "pass-card owned" : "pass-card"); card->attr("type", "button"); Json pass = p;
    card->click([pass] { DialogWant d; d.title = pass["name"].s(); d.body = add(el("div", "pass-detail"), itemIcon(pass), add(el("div"), pass["description"] ? el("p", "about-text", pass["description"].s()) : N(), priceNode(pass["price"]), el("p", "text-secondary", pass["owned"] ? T("You own this.") : T("Passes are bought inside the game.")))); d.buttons = {button(T("Close"), "btn-secondary", closeDialog)}; openDialog(std::move(d)); });
    if (p["description"]) card->tip(p["description"].s()); grid->append(add(card, itemIcon(p), el("span", "pass-name", p["name"].s()), own ? el("span", "own-mark", T("Owned")) : priceNode(p["price"])));
  }
  shown->store->replace({add(el("section", "section"), el("h2", "", T("Passes for this game")), grid)});
}
static void loadGamePage(int at, int attempt = 0) { // votes, visits, badges and passes (the server's game/<placeId>)
  launcher::gamePage(shown->id(), [at, attempt](const Reply& r) {
    if (at != visit || !shown) return; Json p = r.ok ? r.data : with({{"badges", Json::list()}, {"passes", Json::list()}}); shown->page = p; // an older server has no game pages
    if (p["votes"]) { shown->canVote = p["canVote"].b(); drawVotes(p["votes"]["up"].i(), p["votes"]["down"].i(), p["votes"]["mine"].i()); } if (p["favorites"].isNumber()) setFavorite(p);
    if (r.ok && p["price"].isNumber()) { shown->game.set("price", p["price"]); shown->game.set("owned", p["owned"].b()); paintPlay(); } drawGameStats(); if (p["badges"].isList()) drawBadges(p["badges"]); if (p["passes"].isList()) drawPasses(p["passes"]);
    if (!p["badges"].isNull() && !p["passes"].isNull()) return; // else the server is still looking these up: ask again shortly
    if (attempt < 3) loop::after(2500, [at, attempt] { if (at == visit && shown) loadGamePage(at, attempt + 1); }); else if (p["passes"].isNull()) shown->store->replace({emptyState(T("Passes are still loading. Check back in a minute."))});
  });
}

// --- servers ---------------------------------------------------------------------------------------

static string namesOf(const Json& players) { vector<string> n; for (auto& p : players.items()) n.push_back(p.text()); return join(n, ", "); }
static void drawServers() {
  const Json& g = shown->game; const Json& servers = g["servers"]; bool canJoin = playable(g) && !gameOpen(); Json about = Json::list({canJoin}); for (auto& s : servers.items()) about.push(Json::list({s["id"], s["playing"], s["players"], s["maxPlayers"]}));
  shown->servers.draw(about, [&](N box) {
    N section = add(el("section", "section"), el("h2", "", T("Servers"))); box->append(section); if (!servers.size()) { section->append(emptyState(canJoin ? T("Nobody is playing right now. Press Play to start a server.") : T("No servers are running."))); return; }
    N list = el("ul", "stack-list"); section->append(list);
    for (auto& s : servers.items()) {
      int max = s["maxPlayers"].i(g["maxPlayers"].i()), playing = s["playing"].i(); if (!max) max = g["maxPlayers"].i(); bool full = s["maxPlayers"] && playing >= s["maxPlayers"].i(); N info = add(el("div", "server-info"), el("p", "", max ? T("{0} of {1} players max", number(playing), number(max)) : plural(playing, "player", "players")));
      if (max) { N seats = el("span", "server-seats"); for (int i = 0; i < std::min(max, 40); i++) seats->append(el("i", i < playing ? "on" : "")); info->append(seats); } // one square per place, taken ones filled
      if (s["players"].size()) info->append(el("p", "text-secondary server-names", namesOf(s["players"]))); string id = s["id"].text(); Json request = with({{"gameId", s["id"]}, {"address", s["address"]}});
      N in = button(full ? T("Full") : T("Join"), "btn-secondary btn-sm", [request] { if (shown) startPlay(shown->game, request); }); in->setDisabled(full || !canJoin); list->append(add(el("li", "server-row"), info, iconButton("share", T("Copy a link to this server"), "icon-button", [id] { if (shown) copyShareLink(shown->game, id); }), in));
    }
  });
}
static void loadPrivate();
static void deletePrivate(const Json& s) {
  ConfirmWant w; w.title = T("Delete Private Server"); w.text = T("Delete “{0}”? Anyone in it goes back to the launcher.", s["name"].s()); w.yes = T("Delete"); w.cls = "btn-primary";
  confirmBox(w, [s](bool yes) { if (yes) launcher::privateServerAction(s["id"].text(), "delete", Json(), [s](const Reply& r) { feedback(r.ok ? T("Deleted {0}.", s["name"].s()) : r.say(), r.ok); if (shown) loadPrivate(); }); });
}
static void createPrivate() {
  string id = shown->id(), usual = T("{0}'s server", me.name); PromptWant w; w.title = T("Create Private Server"); w.label = T("Name"); w.value = cutText(usual, 40); w.max = 40; w.yes = T("Create"); w.cls = "btn-green";
  promptBox(w, [id, usual](bool given, const string& text) { if (!given) return; string name = trim(text); launcher::createPrivateServer(id, name.empty() ? usual : name, [](const Reply& r) { feedback(r.ok ? T("Made {0}. Friends can join; anyone else needs the code {1}.", r.data["server"]["name"].s(), r.data["server"]["code"].text()) : r.say(), r.ok, 9000); if (shown) loadPrivate(); }); });
}
static void enterCode() {
  string id = shown->id(); PromptWant w; w.title = T("Enter Code"); w.label = T("Invite code"); w.max = 12; w.yes = T("Add");
  promptBox(w, [id](bool given, const string& text) { string code = trim(text); if (!given || code.empty()) return; launcher::redeemPrivateCode(code, [id](const Reply& r) {
    if (!r.ok) { feedback(r); return; } const Json& s = r.data["server"]; if (s["placeId"].text() == id) { feedback(T("Added {0}.", s["name"].s()), true); if (shown) loadPrivate(); return; }
    feedback(T("That code is for {0} in {1}.", s["name"].s(), s["gameName"].s()), true); go("game", with({{"id", s["placeId"].text()}, {"tab", "servers"}}));
  }); });
}
static void loadPrivate() { // private servers: yours and the ones you may join
  int at = visit; const Json& g = shown->game; if (!me || me.offline || g["legacy"] || !listed(g) || !g["canStart"]) return;
  N section = add(el("section", "section"), add(el("div", "container-header"), el("h2", "", T("Private Servers")), add(el("div", "button-row"), button(T("Enter Code"), "btn-secondary btn-xs", enterCode), button(T("Create"), "btn-secondary btn-xs", createPrivate))), loadingState()); if (shown->privates->kids.empty()) shown->privates->append(section);
  launcher::privateServers(shown->id(), [at, section](const Reply& r) {
    if (at != visit || !shown) return; section->last()->remove(); N me_ = section; if (!section->parent) shown->privates->clear(), shown->privates->append(section);
    const Json& servers = r.data["servers"]; if (!servers.size()) { section->append(emptyState(r.ok ? T("No private servers yet.") : r.say())); return; } N list = el("ul", "stack-list"); section->append(list);
    for (auto& s : servers.items()) {
      bool mine = s["mine"].b(); N info = add(el("div", "server-info"), el("p", "", s["name"].s()), el("p", "text-secondary", (mine ? T("Yours") : T("By {0}", s["owner"]["name"].s())) + (s["playing"] ? T(", {0} playing", number(s["playing"].n())) : ""))); if (s["players"].size()) info->append(el("p", "text-secondary server-names", namesOf(s["players"])));
      Json one = s, request = with({{"privateId", s["id"]}}); N in = button(T("Join"), "btn-green btn-sm", [request] { if (shown) startPlay(shown->game, request); }); in->setDisabled(gameOpen()); string code = s["code"].text();
      list->append(add(el("li", "server-row"), info, mine ? add(el("span", "server-code"), fill(T("Code {0}"), {el("code", "", code)})) : N(), in, mine ? moreMenu({{T("Copy Code"), [code] { launcher::copy(code); feedback(T("Code copied."), true); }}, {T("Delete"), [one] { deletePrivate(one); }}}, T("Server options")) : N()));
    }
  });
}

static void drawGame(N root) {
  const Json& g = shown->game; N media = el("div", "game-media"); string src = thumbUrl(g);
  if (!src.empty()) { N behind = el("div", "game-media-backdrop"); behind->css("background-image", "url(\"" + src + "\")"); N img = el("img"); Json small = with({{"name", g["name"]}, {"placeId", g["placeId"]}}); img->on(Ev::Error, [m = media.get(), small](Event&) { N keep(m); loop::post([keep, small] { keep->replace({coverFor(small)}); }); }); img->src(src); add(media, behind, img); } else media->append(coverFor(g));
  N play = button("", "btn-green game-play", [] { if (shown) playGame(shown->game); }); play->setId("game-play"); N stars = favoriteBox(), thumbs = voteBox();
  N calls = add(el("div", "game-calls"), iconButton("share", T("Copy a link to this game"), "icon-button game-share", [] { if (shown) copyShareLink(shown->game); }), el("h1", "game-name", g["name"].s()), g["creator"] ? add(el("p", "game-creator"), fill(T("By {0}"), {el("span", "", g["creator"].s())})) : N(), add(el("div", "game-play-area"), play, el("p", "game-play-note")), add(el("div", "game-likes"), stars, thumbs));
  auto tabs = pageTabs({{"about", T("About")}, {"store", T("Store")}, {"servers", T("Servers")}}, [](const string& key, N) { if (shown) shown->tab = key; }); shown->tabs = tabs; root->replace({add(el("section", "game-main section-content"), media, calls), tabs->bar, tabs->panels["about"], tabs->panels["store"], tabs->panels["servers"]});
  // About: what it is, its numbers, badges, more games.
  string about = g["description"].s(); N text = el("p", "about-text game-description", about.empty() ? T("No description.") : about), card = add(el("div", "section-content"), text);
  if (toUtf16(about).size() > 600 || std::count(about.begin(), about.end(), '\n') >= 10) { text->addClass("collapsed"); N more = textButton(T("Read More"), nullptr); more->click([m = more.get(), t = text.get()] { bool closed = !t->hasClass("collapsed"); t->toggle("collapsed", closed); m->text(closed ? T("Read More") : T("Show Less")); }); card->append(more); }
  shown->stats = Part{el("dl", "game-stats")}; card->append(shown->stats.box); shown->badges = el("div"); vector<Json> others; for (auto& o : sorted(publicGames(), "popular")) if (o["placeId"].text() != shown->id() && others.size() < 14) others.push_back(o);
  add(tabs->panels["about"], add(el("div", "about-row"), add(el("section", "section game-about"), el("h2", "", T("Description")), card), adSlot("rectangle")), shown->badges, others.empty() ? N() : gameRow(T("Recommended Games"), others));
  shown->store = add(el("div"), loadingState()); tabs->panels["store"]->append(shown->store); shown->servers = Part{el("div")}; shown->privates = el("div"); add(tabs->panels["servers"], shown->servers.box, shown->privates); tabs->select(shown->tab); paintPlay(); drawGameStats(); drawServers(); loadPrivate();
}
static void gameShow(N root, const Json& params) {
  int at = visit; string id = params["game"].isObject() ? params["game"]["placeId"].text() : params["id"].text(); Json given = params["game"]; string tab = params["tab"].s("about");
  auto draw = [=] {
    if (at != visit) return; Json g = gameById(id); if (g.isNull() && given["name"]) g = given;
    if (g.isNull()) { root->replace({add(emptyState(T("That game isn’t on this server.")), link("games", "btn btn-secondary btn-sm", T("Browse Games")))}); return; }
    shown = std::make_unique<Shown>(); shown->game = g; shown->tab = tab; drawGame(root); if (D->w >= SIDE_AD_MIN) byId("page-side")->replace({adSlot("skyscraper")}); loadGamePage(at);
    if (playable(g) && !gameOpen()) launcher::warmGame(id); // starts a server now if none runs, so it is ready (or nearly) by Play
    findGames();
  };
  if (gameById(id).isNull() && (given.isNull() || !gamesLoaded)) { root->replace({loadingState()}); findGames(draw); } else draw();
}
static void gameUpdate() { if (!shown) return; Json g = gameById(shown->id()); if (!g.isNull()) { for (auto* k : {"price", "owned"}) if (!g.has(k) && shown->game.has(k)) g.set(k, shown->game[k]); shown->game = g; } paintPlay(); drawGameStats(); drawServers(); } // who's playing and the servers, every 15 s
void updateGameViews() { if (shown) { paintPlay(); drawServers(); } }

// --- share links -------------------------------------------------------------------------------------
// https links (chat apps make them clickable) to the server's /play page,
// which opens the launcher through rbx2017:// to join the game.

void copyShareLink(const Json& g, const string& server) {
  string at = serverAddress(); if (!g["placeId"] || at.empty()) return; while (ends(at, "/")) at.pop_back(); launcher::copy(at + "/play/" + urlPart(g["placeId"].text()) + (server.empty() ? "" : "?server=" + urlPart(server)));
  feedback(!server.empty() ? T("Link copied. Friends who open it join this server.") : T("Link copied. Friends who open it play {0}.", g["name"].s()), true);
}
static string ownHost() { Url u(serverAddress()); return u.ok ? lower(u.hostPort()) : ""; }
static void openShared(const Json& l, bool moved) { // a share link the launcher was opened with (or sent while open)
  if (!l["placeId"]) return; if (ownHost().empty()) { feedback(T("Set your server first (Settings), then open the link again.")); return; } string host = l["host"].s();
  // A server that moved to a new address hands out links for it: switch first (the launcher only checks a while after starting).
  if (!host.empty() && host != ownHost() && !moved) { launcher::checkServerMoved([l](const Reply& r) { if (r.ok && r.data) refreshState(); openShared(l, true); }); return; }
  if (!host.empty() && host != ownHost()) { feedback(T("That link is for another server ({0}). This launcher uses {1}.", host, ownHost())); return; }
  string id = l["placeId"].text(); auto then = [l, id] {
    Json g = gameById(id); if (g.isNull()) { feedback(T("That game is not on this server right now.")); return; } go("game", gameParams(g)); if (!playable(g)) return; // the page says it is offline
    if (gameOpen()) { feedback(T("A game is already open. Leave it first, then open the link again.")); return; }
    if (l["server"]) { for (auto& s : g["servers"].items()) if (lower(s["id"].text()) == l["server"].s()) { startPlay(g, with({{"gameId", s["id"]}, {"address", s["address"]}})); return; } feedback(T("That server has closed. Joining another one."), true); } playGame(g);
  };
  if (gameById(id).isNull()) findGames(then); else then();
}
void openLink() { if (screen != "shell") return; Json l = launcher::takeLink(); if (l) openShared(l, false); } // else taken on entering

// --- playing ------------------------------------------------------------------------------------------
// The loading screen: from Play until the game's own window takes over: the
// game, its creator and what is happening.

struct Loading { Json game; bool quiet = false, cancelled = false, started = false, failed = false; }; // quiet: the small window shows it instead
static std::shared_ptr<Loading> loading; static Json lastPlayGame; static vector<N> loadingPicks; static bool offlineBusy = false, studioBusy = false;
bool loadingShown() { return loading && !loading->quiet; }
bool loadingStarted() { return loading && loading->started && !loading->failed; }
string lastPlayName() { return lastPlayGame["name"].s(); }
static void setLoadingStatus(const string& text, bool bad = false) { N n = byId("loading-status"); n->text(text); n->toggle("bad", bad); }
static void setLoadingBar(double share) { N n = byId("loading-bar"); n->hide(share < 0); if (share >= 0) n->attr("value", str(std::min(1., share))); }
static void showLoadingQuestion(const Json& view) { // the bootstrapper's questions (an update that did not work, a new launcher)
  const Json& buttons = view["buttons"]; bool asking = buttons.size() > 0; byId("loading-screen")->toggle("asking", asking); N detail = byId("loading-detail"); detail->text(lang::server(view["detail"].s())); detail->hide(!view["detail"]);
  for (auto& p : loadingPicks) p->remove(); loadingPicks.clear(); N row = byId("loading-buttons");
  for (size_t i = 0; i < buttons.size(); i++) { string id = buttons[i]["id"].s(); N b = button(lang::server(buttons[i]["label"].s()), i ? "btn-secondary" : "btn-primary", [id] { launcher::pickPlay(id); }); row->insert(b, i); loadingPicks.push_back(b); } if (asking) loadingPicks[0]->focus();
}
static void showLoading(const Json& g, bool quiet) {
  closeDialog(); closePopover(); loading = std::make_shared<Loading>(); loading->game = g; loading->quiet = quiet; if (quiet) return;
  byId("loading-cover")->replace({gameThumb(g, "loading-thumb")}); byId("loading-name")->text(g["name"].s(T("Game"))); byId("loading-by")->text(g["creator"] ? T("By {0}", g["creator"].s()) : ""); N s = byId("loading-screen"); s->hide(false); s->removeClass("failed"); byId("loading-log")->hide(); byId("loading-cancel")->text(T("Cancel"));
  setLoadingStatus(T("Getting ready…")); setLoadingBar(-1); showLoadingQuestion(Json()); byId("loading-cancel")->focus();
}
void hideLoading() { loading = nullptr; showLoadingQuestion(Json()); byId("loading-screen")->hide(); if (shown) paintPlay(); }

static void playWentWrong(const Json& info) { // Roblox closed soon after starting, or could not start: the loading screen stays (or comes back) with the reason
  if (!loading || loading->quiet) showLoading(lastPlayGame ? lastPlayGame : info["game"] ? info["game"] : with({{"name", "Roblox"}}), false); loading->started = loading->failed = true; showLoadingQuestion(Json()); byId("loading-screen")->addClass("failed"); setLoadingBar(-1);
  setLoadingStatus(info["text"] ? lang::server(info["text"].s()) : T("Roblox closed right after starting."), true); byId("loading-log")->hide(false); byId("loading-cancel")->text(T("Close")); byId("loading-cancel")->focus();
}
// Any server of the game with room (the server starts one if none has). Older servers cannot pick: then the first listed server.
void playGame(const Json& g, const Json& request) {
  if (request) { startPlay(g, request); return; } if (!g["legacy"]) { startPlay(g, with({{"placeId", g["placeId"]}})); return; } const Json& first = g["servers"][0]; if (first) startPlay(g, with({{"gameId", first["id"]}, {"address", first["address"]}}));
}
static void buyGame(const Json& g) { // a paid game: once, for good
  if (!me) { openSignIn("signup"); return; } double price = g["price"].n(); bool known = robux.isObject(); double balance = robux["balance"].n(); string id = g["placeId"].text(), name = g["name"].s();
  if (known && balance < price) { DialogWant d; d.title = T("Not Enough ROBUX"); d.body = add(el("p"), fill(T("You need {0} more to play this."), {priceNode(price - balance, "inline")})); d.buttons = {button(T("Get ROBUX"), "btn-green", [] { closeDialog(); go("robux", with({{"tab", "robux"}})); }), button(T("Cancel"), "btn-secondary", closeDialog)}; openDialog(std::move(d)); return; }
  ConfirmWant w; w.title = T("Buy Access"); w.body = add(el("p"), fill(T("Buy {0} for {1}? You pay once."), {el("b", "", name), priceNode(price, "inline")})); w.yes = T("Buy Now"); if (known) w.foot = el("p", "modal-foot", T("Your balance after this will be R$ {0}.", number(balance - price)));
  confirmBox(w, [id, name, price](bool yes) { if (yes) launcher::buyGame(id, price, [id, name](const Reply& r) {
    if (!r.ok) { feedback(r); findGames(); return; } setBalance(r.data["balance"]); for (auto& x : lastGames.items()) if (x["placeId"].text() == id) x.set("owned", true); feedback(T("You can play {0} now.", name), true); if (shown) { if (shown->id() == id) shown->game.set("owned", true); paintPlay(); loadGamePage(visit); }
  }); });
}
void startPlay(const Json& g, const Json& request) {
  if (!g || loading) return; Json now = gameById(g["placeId"].text()); if (mustBuy(now.isNull() ? g : now)) { buyGame(now.isNull() ? g : now); return; }
  showLoading(g, state["options"]["loadingWindow"].s() == "window"); lastPlayGame = g; auto mine = loading; if (!mine->quiet) setLoadingStatus(request["privateId"] ? T("Joining the private server…") : T("Finding a server…"));
  launcher::join(with({{"request", request}, {"game", with({{"name", g["name"]}, {"placeId", g["placeId"]}})}, {"guest", !me}}), [mine, g](const Reply& r) {
    if (r.ok) {
      rememberPlayed(g); if (mine->cancelled) { launcher::stopClient(); return; } if (loading != mine) return; mine->started = true; if (!mine->quiet) { showLoadingQuestion(Json()); setLoadingBar(-1); setLoadingStatus(r.data["guest"] ? T("Starting Roblox as {0}…", r.data["name"].s()) : T("Starting Roblox…")); byId("loading-cancel")->text(T("Close Game")); }
      loop::after(25000, [mine] { if (loading == mine && !mine->failed) hideLoading(); }); return; // if the window never takes over (another window in front), stop waiting
    }
    if (has(lower(r.error), "sign in") && me) { me = Me(); updateIdentity(); } // the session ran out on the server
    if (loading != mine) return; hideLoading(); if (r.cancelled || starts(lower(r.error), "cancelled")) return; feedback(r); checkModeration(); // a ban is a reason too
  });
}

// --- Studio, place files -----------------------------------------------------------------------------------

void openStudio() { // downloaded from the server the first time, then started
  if (studioBusy) return; studioBusy = true; task("studio", T("Starting Studio…"));
  launcher::openStudio([](const Reply& r) { studioBusy = false; TaskWant w; w.done = true; w.bad = !r.ok; task("studio", ""); task("studio", r.ok ? (me ? T("Studio is open. Log in there as {0}.", me.name) : T("Studio is open. It needs an account, so sign up here first.")) : r.say(), w); });
}
void playFile() { // a place file played on a game server on this PC
  if (offlineBusy) return; offlineBusy = true; launcher::playOffline([](const Reply& r) { offlineBusy = false; task("offline", ""); if (!r.ok && !r.cancelled) { TaskWant w; w.done = w.bad = true; task("offline", r.say(), w); } });
}
static void studioNews(const Json& i) {
  string id = offlineBusy && !studioBusy ? "offline" : "studio", what = i["label"] ? lang::server(i["label"].s()) : T("Studio"), phase = i["phase"].s(); double got = i["received"].n(), all = i["total"].n(); // "the offline server" for Play a File
  if (phase == "checking") task(id, T("Contacting the server…")); if (phase == "download") { TaskWant w; w.bar = true; w.share = all ? got / all : 0; task(id, T("Downloading {0}, {1} of {2} MB", what, mbText(got), mbText(all)), w); }
  if (phase == "retry") task(id, T("The connection dropped. Continuing {0} from {1} MB (try {2})…", what, mbText(got), i["attempt"].i())); if (phase == "unpack") task(id, T("Unpacking {0}…", what));
}

void gamesPages() {
  Page p; p.tab = ""; p.show = homeShow; p.update = homeUpdate; definePage("home", p); p = Page(); p.left = ""; p.show = gamesShow; p.update = gamesUpdate; definePage("games", p);
  p = Page(); p.tab = "games"; p.left = ""; p.show = gameShow; p.update = gameUpdate; p.leave = [] { shown = nullptr; byId("page-side")->clear(); }; definePage("game", p);
  byId("loading-cancel")->click([] { if (!loading) { hideLoading(); return; } if (!loading->started) loading->cancelled = true; launcher::stopClient(); hideLoading(); }); // stops the client as soon as it starts, and the wait for a server
  byId("loading-log")->click([] { launcher::openLauncherLog(); });
  launcher::playView.listen([](const Json& v) { if (!loading || loading->quiet || loading->started || loading->failed) return; setLoadingStatus(lang::server(v["text"].s())); setLoadingBar(v["value"].isNumber() ? v["value"].n() : -1); showLoadingQuestion(v); });
  launcher::playProgress.listen([](const Json& i) { if (!i["text"]) return; if (loading && !loading->started) { if (!loading->quiet) setLoadingStatus(lang::server(i["text"].s())); } else if (offlineBusy) task("offline", lang::server(i["text"].s())); });
  launcher::playFailed.listen(playWentWrong); launcher::studioProgress.listen(studioNews); launcher::linkWaits.listen([] { openLink(); });
  // The game fills the launcher's window; nothing of the launcher shows until it closes.
  launcher::playEmbed.listen([](bool inside) { cover(inside); if (!inside) return; if (loading && !loading->failed) hideLoading(); updateMusic(); });
}
