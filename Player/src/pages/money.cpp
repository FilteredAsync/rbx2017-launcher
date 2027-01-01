// ROBUX: what you have and how to earn more, where it went, and Builders Club.
// (earnList, today's ways to earn, is in games.cpp: Home shows it too.)
#include "pages/core.h"
#include <set>
using namespace ui;

static N historyTable(const vector<Json>& list) {
  if (list.empty()) return emptyState(T("Nothing yet.")); N t = add(el("div", "data-table money-table"), add(el("div", "data-row data-head"), el("span", "", T("Date")), el("span", "", T("Description")), el("span", "", T("Amount"))));
  for (auto& e : list) { double a = e["amount"].n(); t->append(add(el("div", "data-row"), el("span", "", whenText(e["at"].s())), el("span", "", lang::server(e["reason"].s())), el("span", a < 0 ? "amount out" : "amount in", (a < 0 ? "-" : "+") + number(fabs(a))))); } return t;
}
static N inviteSection(const Json& data) { // invite people: the link to send, and how far each one is
  const Json &earn = data["earn"], &invites = data["invites"]; if (!earn["invite"]) return N(); string to = SITE + "/signup?by=" + urlPart(me.name); InputWant w; w.value = to; w.label = T("Your invite link"); w.cls = "text-input"; N box = input(w); box->attr("readonly");
  double minutes = earn["inviteMinutes"].n(); string hours = fmod(minutes, 60) == 0 ? plural(minutes / 60, "hour", "hours") : T("{0} minutes", number(minutes));
  N content = add(el("div", "section-content"), el("p", "", T("You both get R$ {0} once they have played {1} on {2}.", number(earn["invite"].n()), hours, plural(earn["inviteDays"].n(), "day", "days"))), add(el("div", "invite-link"), box, button(T("Copy"), "btn-secondary", [to] { launcher::copy(to); feedback(T("Copied."), true); })));
  if (invites.size()) { N list = el("ul", "earn-list invite-list"); for (auto& o : invites.items()) list->append(add(el("li", o["done"] ? "done" : ""), link({"profile", with({{"id", o["userId"].text()}})}, "text-link", o["name"].s()), add(el("span", "earn-state"), o["done"] ? icon("check") : N(), o["done"] ? T("Done") : T("{0} of {1} min, day {2} of {3}", number(std::min(o["minutes"].n(), minutes)), number(minutes), number(std::min(o["days"].n(), earn["inviteDays"].n())), number(earn["inviteDays"].n()))))); content->append(list); }
  return add(el("section", "section"), el("h2", "", T("Invite a friend")), content);
}
static struct { TabsRef tabs; std::set<string> drawn; Reply money; bool there = false; vector<Fn> waiting; } mn;
static void whenMoney(Fn then) { if (mn.there) then(); else mn.waiting.push_back(std::move(then)); }
static Go tab(const char* key) { string k = key; return Go([k] { How h; h.replace = true; go("robux", with({{"tab", k}}), h); }); }

static void earnPanel(N panel) {
  panel->append(loadingState()); whenMoney([panel] {
    if (!mn.money.ok || !mn.money.data) { panel->replace({emptyState(!mn.money.ok ? mn.money.say() : T("Your server doesn’t have ROBUX yet."))}); return; } const Json& d = mn.money.data;
    N side = add(el("div", "robux-side"), add(el("div", "robux-card"), rbxBadge("white"), el("b", "", number(d["balance"].n())), el("span", "", T("My ROBUX")), el("p", "", T("Spend it on items for your avatar and on special abilities in games."))), link(tab("transactions"), "robux-more", T("My transactions")));
    vector<Json> recent; for (auto& e : d["history"].items()) if (recent.size() < 8) recent.push_back(e);
    N main = add(el("div", "robux-main"), add(el("section", "section"), el("h2", "", T("Every Day")), earnList(d, true)), inviteSection(d), add(el("section", "section club-ad"), el("h2", "", T("Builders Club")), add(el("div", "section-content"), el("p", "", T("Members get ROBUX every day, trade limiteds and join more groups.")), button(T("Join Builders Club"), "btn-green", tab("club").fn))), add(el("section", "section"), sectionHead(T("Recent"), tab("transactions")), historyTable(recent)));
    panel->replace({add(el("div", "robux-page"), side, main)});
  });
}
static void drawHistory(N nav, N main, const string& kind) {
  sideMenu(nav.get(), {{"all", T("All")}, {"in", T("Received")}, {"out", T("Spent")}}, kind, [nav, main](const string& k) { loop::post([=] { drawHistory(nav, main, k); }); });
  if (!mn.money.ok) { main->replace({emptyState(mn.money.say())}); return; } vector<Json> l; for (auto& e : mn.money.data["history"].items()) if (kind == "all" || (kind == "in") == (e["amount"].n() > 0)) l.push_back(e); main->replace({historyTable(l)});
}
static void historyPanel(N panel) { N nav = el("nav", "side-menu"), main = add(el("div", "side-main"), loadingState()); panel->append(add(el("div", "side-layout"), nav, main)); whenMoney([=] { drawHistory(nav, main, "all"); }); }
static void clubPanel(N panel);
static void joinClub(const Json& tier, double balance, N panel) {
  double price = tier["price"].n(); if (balance < price) { feedback(T("You need R$ {0} more for {1}.", number(price - balance), tier["name"].s())); return; } string key = tier["key"].s();
  ConfirmWant w; w.title = tier["name"].s(); w.yes = T("Buy Now"); w.body = add(el("p"), fill(T("{0} days for {1}?", tier["days"].i()), {N(), priceNode(tier["price"], "inline")})); w.foot = el("p", "modal-foot", T("Your balance after this will be R$ {0}.", number(balance - price)));
  confirmBox(w, [key, panel](bool yes) { if (yes) launcher::economy("POST", "membership/buy", with({{"tier", key}}), [panel](const Reply& r) { if (!r.ok) { feedback(r); return; } feedback(T("Welcome to {0}!", r.data["name"].s()), true); setBalance(r.data["balance"]); clubPanel(panel); }); });
}
static N clubButton(const Json& tier, bool same, double balance, N panel) { return button(same ? T("Add 30 Days") : T("Buy"), same ? "btn-secondary btn-sm" : "btn-green btn-sm", [tier, balance, panel] { joinClub(tier, balance, panel); }); }
static void clubPanel(N panel) { // what each club gives, beside what everybody has
  if (panel->kids.empty()) panel->append(loadingState());
  launcher::economy("GET", "membership", Json(), [panel](const Reply& r) {
    if (!r.ok) { panel->replace({emptyState(r.say())}); return; } const Json& d = r.data; panel->clear(); string mine = d["tier"].s();
    if (!mine.empty()) {
      Check renew = checkLine(T("Renew every 30 days with ROBUX"), d["autoRenew"].b()); Node* b = renew.box.get(); renew.box->on(Ev::Change, [b](Event&) { N keep(b); bool on = b->checked; launcher::economy("POST", "membership/renew", with({{"on", on}}), [keep, on](const Reply& r) { feedback(!r.ok ? r.say() : on ? T("It renews by itself while you have the ROBUX.") : T("It ends when the time runs out."), r.ok); if (!r.ok) keep->setChecked(!on); }); });
      panel->append(add(el("section", "section-content club-mine"), bcTag(mine), add(el("div"), el("b", "", d["name"].s()), el("div", "text-secondary", T("Until {0}", dayText(d["until"].s())))), renew.wrap));
    }
    const Json& tiers = d["tiers"]; N table = el("div", "club-table section-content"); double balance = d["balance"].n();
    auto row = [&](const char* cls, N name, N free, std::function<N(const Json&)> value) { N line = add(el("div", string("club-row") + cls), name, add(el("span", mine.empty() ? "club-cell current" : "club-cell"), free)); for (auto& t : tiers.items()) line->append(add(el("span", t["key"].s() == mine ? "club-cell current" : "club-cell"), value(t))); table->append(line); };
    auto named = [](const string& s) { return el("span", "club-label", s); }; auto word = [](const string& s) { return el("span", "", s); };
    auto head = [](const string& key, const string& words, const string& hat) { return add(el("span", "club-name club-" + key), add(el("b"), key == "free" ? icon(hat) : clubSign(hat)), el("span", "", words)); };
    row(" club-head", named(""), head("free", T("Free"), "bc"), [&](const Json& t) { string k = t["key"].s(); return head(lower(k), k == "BC" ? T("Classic") : k == "TBC" ? T("Turbo") : k == "OBC" ? T("Outrageous") : t["name"].s(), lower(k)); });
    row("", named(T("Daily ROBUX")), word(T("No")), [&](const Json& t) { return priceNode(t["daily"], "inline"); }); if (d["groups"]) row("", named(T("Join Groups")), word(number(d["groups"]["none"].n())), [&](const Json& t) { return word(number(d["groups"][t["key"].s()].n())); });
    for (auto& perk : {T("Trade System"), T("Badge on your profile")}) row("", named(perk), word(T("No")), [](const Json&) { return icon("check"); });
    row(" club-buy", named(tiers.size() ? T("{0} Days", tiers[0]["days"].i()) : ""), word(""), [&](const Json& t) { bool same = t["key"].s() == mine; Json tier = t; return add(el("span", "club-price"), priceNode(t["price"], "inline"), clubButton(tier, same, balance, panel)); }); panel->append(table);
  });
}
void moneyPages() {
  Page p; p.left = ""; p.needsAccount = "Sign up to earn ROBUX."; p.leave = [] { mn = {}; };
  p.show = [](N root, const Json& params) {
    int at = visit; mn = {}; mn.tabs = pageTabs({{"robux", T("Earn ROBUX")}, {"transactions", T("Transactions")}, {"club", T("Builders Club")}}, [](const string& k, N panel) { if (!mn.drawn.insert(k).second) return; if (k == "robux") earnPanel(panel); else if (k == "transactions") historyPanel(panel); else clubPanel(panel); });
    root->replace({add(el("div", "page-head"), el("h1", "", "ROBUX")), mn.tabs->bar, mn.tabs->panels["robux"], mn.tabs->panels["transactions"], mn.tabs->panels["club"]});
    launcher::robux([at](const Reply& r) { if (at != visit) return; mn.money = r; mn.there = true; auto w = std::move(mn.waiting); mn.waiting.clear(); for (auto& f : w) f(); if (r.ok && r.data) { Json d = r.data; if (!d.has("userId")) d.set("userId", me.userId); showRobux(d); } }); mn.tabs->select(params["tab"].s("robux"));
  }; definePage("robux", p);
}
