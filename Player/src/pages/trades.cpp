// Trades of limited items, and your own copies of them for sale
// (the server's lib/trades.js and lib/limiteds.js through /api/launcher).
#include "pages/core.h"
#include <set>
using namespace ui;

constexpr int TRADE_MAX = 4; // items a side
static N tradeRoot; static string tradeKind;
static string tradeWord(const string& s) { return s == "open" ? T("Pending") : s == "accepted" || s == "completed" ? T("Completed") : s == "declined" ? T("Declined") : s == "cancelled" || s == "canceled" ? T("Cancelled") : s == "expired" || s == "invalid" ? T("Expired") : s; }
static N tile(const Json& item, bool chosen = false, Fn pick = nullptr) {
  N n = el(pick ? "button" : "div", "trade-item"); if (pick) { n->attr("type", "button")->attr("aria-pressed", chosen ? "true" : "false"); n->click(pick); }
  return add(n, itemPicture(with({{"kind", "asset"}, {"id", item["assetId"]}})), el("span", "trade-item-name", item["name"].s()), el("span", "text-secondary", "#" + item["serial"].text() + (item["stock"] ? " " + T("of {0}", item["stock"].text()) : "")), priceNode(item["rap"].n()));
}
static double worth(const Json& items) { double n = 0; for (auto& i : items.items()) n += i["rap"].n(); return n; }
static N side(const string& title, const Json& offer) {
  N grid = el("div", "trade-grid"); for (auto& i : offer["items"].items()) grid->append(tile(i)); double extra = offer["robux"].n();
  return add(el("section", "trade-side"), el("h3", "", title), grid, extra ? add(el("p", "trade-line"), el("span", "", T("ROBUX added")), priceNode(extra)) : N(), add(el("p", "trade-line total"), el("span", "", T("Value")), priceNode(worth(offer["items"]) + extra)));
}
static void tradeView(const Json& trade);
static void tradeList() {
  int at = visit; tradeRoot->replace({loadingState()});
  launcher::economy("GET", "trades?kind=" + tradeKind, Json(), [at](const Reply& r) {
    if (at != visit) return; tradeRoot->clear(); if (!r.ok) { tradeRoot->append(emptyState(r.say())); return; } showCounts(with({{"trades", r.data["inbound"].n()}})); const Json& trades = r.data["trades"];
    if (!r.data["membership"]) tradeRoot->append(add(el("div", "section-content need-club"), el("span", "", T("You need Builders Club to trade.")), button(T("Join"), "btn-primary btn-sm", [] { go("robux", with({{"tab", "club"}})); }))); if (!trades.size()) { tradeRoot->append(emptyState(tradeKind == "inbound" ? T("No trades waiting for you.") : T("Nothing here."))); return; }
    N table = add(el("div", "data-table trade-table"), add(el("div", "data-row data-head"), el("span", "", T("Date")), el("span", "", T("Partner")), el("span", "", T("Items")), el("span", "", T("Status"))));
    for (auto& t : trades.items()) { const Json& other = t["mine"].s() == "sent" ? t["to"] : t["from"]; N row = el("button", "data-row"); row->attr("type", "button"); Json trade = t; row->click([trade] { loop::post([trade] { tradeView(trade); }); }); table->append(add(row, el("span", "", whenText(t["updated"].s())), add(el("span", "person-cell"), avatarPicture(other["userId"], other["name"].s()), el("span", "", other["name"].s())), el("span", "", T("{0} for {1}", (int)t["offer"]["items"].size(), (int)t["request"]["items"].size())), el("span", "", tradeWord(t["status"].s())))); }
    tradeRoot->append(table);
  });
}
static void answer(const Json& trade, const char* verb) {
  int at = visit; bool yes = string(verb) == "accept"; launcher::economy("POST", "trades/" + trade["id"].text() + "/" + verb, Json::object(), [at, yes](const Reply& r) { if (!r.ok) { feedback(r); return; } setBalance(r.data["balance"]); refreshCounts(); feedback(yes ? T("Trade completed.") : T("Trade closed."), true); if (at == visit) tradeView(r.data["trade"]); });
}
static void tradeView(const Json& trade) {
  bool sent = trade["mine"].s() == "sent", open = trade["status"].s() == "open"; const Json& other = sent ? trade["to"] : trade["from"]; N acts = add(el("div", "form-buttons"), button(T("Go Back"), "btn-secondary", tradeList));
  if (open && !sent) add(acts, button(T("Decline"), "btn-secondary", [trade] { answer(trade, "decline"); }), button(T("Accept"), "btn-green", [trade] { ConfirmWant w; w.title = T("Accept Trade"); w.text = T("The items and ROBUX change hands right away."); w.yes = T("Accept"); confirmBox(w, [trade](bool yes) { if (yes) answer(trade, "accept"); }); })); else if (open) acts->append(button(T("Cancel Trade"), "btn-secondary", [trade] { answer(trade, "decline"); }));
  tradeRoot->replace({add(el("section", "section-content"), add(el("h2"), fill(T("Trade with {0}"), {link({"profile", with({{"id", other["userId"].text()}})}, "", other["name"].s())})), el("p", "text-secondary", tradeWord(trade["status"].s()) + ", " + whenText(trade["created"].s(), true)),
    add(el("div", "trade-sides"), side(T("You give"), sent ? trade["offer"] : trade["request"]), side(T("You get"), sent ? trade["request"] : trade["offer"])), trade["offer"]["robux"] || trade["request"]["robux"] ? el("p", "text-secondary", T("ROBUX in a trade arrive minus 30%.")) : N(), acts)}); byId("pages")->scrollTo(0, 0);
}
struct Half { Json items; std::set<string> picked; N robux, grid, total; };
static void drawHalf(std::shared_ptr<Half> h) {
  int focused = -1; for (size_t i = 0; i < h->grid->kids.size(); i++) if (h->grid->kids[i]->focused()) focused = (int)i; h->grid->clear(); std::weak_ptr<Half> weak = h; double sum = 0;
  for (auto& i : h->items.items()) { string id = i["uaid"].text(); bool on = h->picked.count(id) > 0; if (on) sum += i["rap"].n(); h->grid->append(tile(i, on, [weak, id] { loop::post([weak, id] { auto h = weak.lock(); if (!h) return; if (h->picked.count(id)) h->picked.erase(id); else if ((int)h->picked.size() < TRADE_MAX) h->picked.insert(id); else feedback(T("Up to {0} items a side.", TRADE_MAX)); drawHalf(h); }); })); }
  if (h->grid->kids.empty()) h->grid->append(el("p", "text-secondary", T("No limited items."))); if (focused >= 0) D->setFocus(h->grid->kids[focused].get(), navByKeys()); h->total->text("R$ " + number(sum + atof(h->robux->value().c_str())));
}
static Json halfBody(const Half& h) { Json ids = Json::list(); for (auto& u : h.picked) ids.push(u); return with({{"uaids", ids}, {"robux", atof(h.robux->value().c_str())}}); }
static void compose(const string& userId, const string& name) {
  struct Got3 { Reply mine, theirs, who; int left = 3; }; auto g = std::make_shared<Got3>(); int at = visit; tradeRoot->replace({loadingState()});
  auto ready = [=] {
    if (--g->left || at != visit) return; for (Reply* r : {&g->mine, &g->theirs, &g->who}) if (!r->ok) { tradeRoot->replace({emptyState(r->say())}); return; } string person = g->who.data["name"].s(); N sides = el("div", "trade-sides"); vector<std::shared_ptr<Half>> parts;
    for (int n = 0; n < 2; n++) {
      auto h = std::make_shared<Half>(); h->items = (n ? g->theirs : g->mine).data["items"]; InputWant w; w.type = "number"; w.placeholder = "0"; w.cls = "text-input"; h->robux = input(w); h->robux->attr("min", "0"); h->grid = el("div", "trade-grid"); h->total = el("span"); std::weak_ptr<Half> weak = h; h->robux->on(Ev::Input, [weak](Event&) { if (auto h = weak.lock()) drawHalf(h); }); drawHalf(h);
      sides->append(add(el("section", "trade-side"), el("h3", "", n ? T("You get") : T("You give")), h->grid, field(T("Add ROBUX"), h->robux), add(el("p", "trade-line total"), el("span", "", T("Value")), h->total))); parts.push_back(h);
    }
    N send = button(T("Send Trade"), "btn-green"); Node* s = send.get(); send->click([=] { s->setDisabled(true); N keep(s); launcher::economy("POST", "trades", with({{"userId", atof(userId.c_str())}, {"offer", halfBody(*parts[0])}, {"request", halfBody(*parts[1])}}), [keep, person](const Reply& r) { keep->setDisabled(false); feedback(r.ok ? T("Trade sent to {0}.", person) : r.say(), r.ok); if (r.ok && showing("trade")) { How h; h.replace = true; go("trade", with({{"kind", "outbound"}}), h); } }); });
    tradeRoot->replace({add(el("section", "section-content"), add(el("h2"), fill(T("Trade with {0}"), {link({"profile", with({{"id", userId}})}, "", person)})), el("p", "text-secondary", T("Up to {0} items a side, and ROBUX up to half of their value.", TRADE_MAX)), sides, add(el("div", "form-buttons"), button(T("Cancel"), "btn-secondary", [] { if (!back()) go("trade"); }), send))});
  };
  launcher::economy("GET", "limiteds/of/" + me.id(), Json(), [=](const Reply& r) { g->mine = r; ready(); }); launcher::economy("GET", "limiteds/of/" + userId, Json(), [=](const Reply& r) { g->theirs = r; ready(); });
  if (!name.empty()) { g->who.ok = true; g->who.data = with({{"name", name}}); ready(); } else launcher::profile(userId, [=](const Reply& r) { g->who = r; ready(); });
}
static void myLimiteds() { // your copies: once an item's stock here has sold out you can sell them
  int at = visit; tradeRoot->replace({loadingState()}); launcher::economy("GET", "limiteds/of/" + me.id(), Json(), [at](const Reply& r) {
    if (at != visit) return; const Json& items = r.data["items"]; if (!items.size()) { tradeRoot->replace({emptyState(r.ok ? T("You have no limited items.") : r.say(), r.ok ? add(el("div", "button-row"), button(T("Collectibles"), "btn-secondary btn-sm", [] { go("catalog", with({{"category", "collectibles"}})); })) : N())}); return; }
    N list = el("ul", "stack-list"); for (auto& i : items.items()) list->append(copyRow(i, [at] { if (at == visit) myLimiteds(); }, add(el("span", "copy-name"), itemPicture(with({{"kind", "asset"}, {"id", i["assetId"]}}), "copy-picture"), link({"item", with({{"id", i["assetId"].text()}})}, "", i["name"].s())))); tradeRoot->replace({list});
  });
}
void tradesPages() {
  Page p; p.tab = ""; p.needsAccount = "Sign up to trade limited items."; p.show = [](N root, const Json& q) {
    tradeKind = q["kind"].s("inbound"); N nav = el("nav", "side-menu"); tradeRoot = el("div", "side-main"); root->replace({el("h1", "page-title", T("Trade")), add(el("div", "side-layout"), nav, tradeRoot)});
    sideMenu(nav.get(), {{"inbound", T("Inbound"), counted("trades")}, {"outbound", T("Outbound")}, {"completed", T("Completed")}, {"inactive", T("Inactive")}, {"mine", T("Your Limiteds")}}, q["with"] ? "" : tradeKind, [](const string& k) { go("trade", with({{"kind", k}})); });
    if (q["with"]) compose(q["with"].text(), q["name"].s()); else if (tradeKind == "mine") myLimiteds(); else tradeList();
  }; definePage("trade", p);
}
