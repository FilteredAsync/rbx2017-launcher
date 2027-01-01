// Items: their cards and pictures, buying one, the catalog (2017's: a tree of
// categories, filters, sorts and pages), an item's page, and inventories.
// The avatar page and trades use the cards and the purchase dialog too.
#include "pages/core.h"
#include <cmath>
using namespace ui;

static string thumbOf(const Json& item, int size) { string s = str(size); return item["kind"].s() == "bundle" ? NET + "bundle-thumbnail/image?bundleId=" + urlPart(item["id"].text()) + "&width=" + s + "&height=" + s : NET + "asset-thumbnail/image?assetId=" + urlPart(item["id"].text()) + "&width=" + s + "&height=" + s; }
N itemPicture(const Json& item, string_view cls) {
  N img = el("img"), box = add(el("span", cls.empty() ? "item-card-thumb" : cls), img); Node* i = img.get(); img->on(Ev::Error, [i](Event&) { N keep(i); loop::post([keep] { if (keep->parent) keep->remove(); }); });
  Json what = with({{"kind", item["kind"]}, {"id", item["id"]}}); whenSized(box.get(), [i, what](double pixels) { i->src(thumbOf(what, sizeFrom({150, 250, 420}, pixels))); }); return box;
}
// What buying a card's item means: the item, or the package a body part is from.
Json purchaseOf(const Json& item) {
  if (item["kind"].s() == "bundle") return with({{"kind", "bundle"}, {"id", item["id"]}, {"price", item["price"]}, {"name", item["name"]}, {"from", item["creator"]}});
  if (item["packageId"]) return with({{"kind", "bundle"}, {"id", item["packageId"]}, {"price", item["packagePrice"]}, {"name", item["packageName"] ? item["packageName"] : Json(T("its package"))}, {"from", item["creator"]}});
  return with({{"kind", "asset"}, {"id", item["id"]}, {"price", item["price"]}, {"name", item["name"] ? item["name"] : Json(T("Item {0}", item["id"].text()))}, {"from", item["creator"]}});
}
static bool hasItemPage(const Json& item) { return item["kind"].s() != "bundle" && !item["packageId"]; } // packages and body parts (sold in their package) have no page of their own
static Go creatorGo(const Json& item) { return item["creatorId"] ? Go("profile", with({{"id", item["creatorId"].text()}})) : Go("catalog", with({{"category", "all"}, {"creator", item["creator"]}, {"era", "any"}})); }
void openItem(const Json& item) {
  if (hasItemPage(item)) { go("item", with({{"id", item["id"].text()}})); return; } Json buying = purchaseOf(item);
  DialogWant d; d.title = item["name"] ? item["name"].s() : buying["name"].s(); d.body = add(el("div", "buy-box"), itemPicture(buying, "buy-picture"), priceNode(buying["price"])); d.buttons = {button(T("Close"), "btn-secondary", closeDialog)}; openDialog(std::move(d));
}
// A 2017 catalog card: the picture (Limited on it), the name, who made it or how many are left, and the price.
N itemCard(const Json& item) {
  N main = hasItemPage(item) ? link([item] { openItem(item); }) : el("div"), thumb = itemPicture(item); if (item["limited"]) thumb->append(el("span", "item-tag", T("Limited")));
  N name = el("div", "item-card-name", item["name"] ? item["name"].s() : T("Item {0}", item["id"].text())); name->tip(item["name"].s()); N card = add(el("div", "item-card"), add(main, thumb, name)); const Json& stock = item["limitedInfo"];
  if (stock && stock["from"].s() == "stock" && stock["remaining"].n() > 0) card->append(el("div", "item-card-label", T("Remaining: {0}", number(stock["remaining"].n())))); else if (item["creator"]) card->append(add(el("div", "item-card-label"), fill(T("By {0}"), {link(creatorGo(item), "", item["creator"].s())}))); else if (item["typeName"]) card->append(el("div", "item-card-label", item["typeName"].s()));
  Json buying = purchaseOf(item); N price; bool owned = item["owned"].isBool() && item["owned"].b(), notOwned = item["owned"].isBool() && !item["owned"].b();
  if (owned && !item["limited"]) card->append(el("div", "item-owned", T("Owned"))); else if (item.has("price") || item["packageId"]) card->append(price = priceNode(buying["price"]));
  if (item["packageId"]) card->tip(T("{0} (from {1})", item["name"].s(), buying["name"].s()));
  if (me && notOwned && !buying["price"].isNull() && !hasItemPage(item)) { N buy = button(buying["price"].n() == 0 ? T("Get") : T("Buy"), "btn-buy btn-xs"); Node *b = buy.get(), *p = price.get(); buy->click([b, p, buying] { N keep(b), old(p); buyItem(buying, [keep, old] { if (old && old->parent) old->replaceWith(el("div", "item-owned", T("Owned"))); if (keep->parent) keep->remove(); }); }); card->append(buy); }
  return card;
}
// The purchase dialog. buying: { kind, id, price, name, from, note }; quiet: no
// "Purchase Completed" afterwards (the avatar page puts it on).
void buyItem(const Json& buying, Fn bought, bool quiet) {
  if (!me) { openSignIn("signup"); return; } bool free = buying["price"].n() == 0, known = robux["balance"].isNumber(); double balance = robux["balance"].n(), price = buying["price"].n();
  if (!free && known && balance < price) { DialogWant d; d.title = T("Not Enough ROBUX"); d.body = add(el("p"), fill(T("You need {0} more to buy this."), {priceNode(price - balance, "inline")})); d.buttons = {button(T("Get ROBUX"), "btn-green", [] { closeDialog(); go("robux", with({{"tab", "robux"}})); }), button(T("Cancel"), "btn-secondary", closeDialog)}; openDialog(std::move(d)); return; }
  N name = el("b", "", buying["name"].s()), cost = free ? N() : priceNode(buying["price"], "inline"), from = el("span", "", buying["from"].s()); bool someone = bool(buying["from"]);
  N words = add(el("p", "buy-words"), someone ? fill(free ? T("Get {0} from {1} for free?") : T("Would you like to buy {0} from {1} for {2}?"), {name, from, cost}) : fill(free ? T("Get {0} for free?") : T("Would you like to buy {0} for {2}?"), {name, N(), cost}));
  ConfirmWant w; w.title = free ? T("Get Item") : T("Buy Item"); w.body = add(el("div", "buy-box"), words, itemPicture(buying, "buy-picture"), buying["note"] ? el("p", "text-secondary", buying["note"].s()) : N()); w.yes = free ? T("Get Now") : T("Buy Now"); if (!free && known) w.foot = el("p", "modal-foot", T("Your balance after this will be R$ {0}.", number(balance - price)));
  confirmBox(w, [=](bool yes) {
    if (!yes) return; launcher::buy(with({{"kind", buying["kind"]}, {"id", buying["id"]}, {"price", buying["price"]}}), [=](const Reply& r) {
      if (!r.ok) { feedback(r); return; } setBalance(r.data["balance"]); if (quiet) { if (bought) bought(); return; }
      DialogWant d; d.title = free ? T("You Got It") : T("Purchase Completed"); d.body = add(el("div", "buy-box"), add(el("p", "buy-words"), fill(T("You own {0} now."), {el("b", "", buying["name"].s())})), itemPicture(buying, "buy-picture"));
      d.buttons = {button(T("Wear It"), "btn-primary", [buying] { closeDialog(); go("avatar"); editor::wearBought(buying); }), button(T("Continue"), "btn-secondary", closeDialog)}; d.onClose = bought; openDialog(std::move(d));
    });
  });
}

// --- the catalog ---------------------------------------------------------------------------------
// Answers come from the server's /api/catalog/search, the website's own.

struct Sub { const char *key, *name; }; struct Cat { const char *key, *name; vector<Sub> subs; };
static const vector<Cat> CATALOG = {
  {"all", "All Categories", {{"all", "All Categories"}}},
  {"featured", "Featured", {{"all", "All Featured Items"}, {"accessories", "Featured Accessories"}, {"faces", "Featured Faces"}, {"gear", "Featured Gear"}, {"packages", "Featured Packages"}}},
  {"collectibles", "Collectibles", {{"all", "All Collectibles"}, {"accessories", "Collectible Accessories"}, {"faces", "Collectible Faces"}, {"gear", "Collectible Gear"}}},
  {"clothing", "Clothing", {{"all", "All Clothing"}, {"shirts", "Shirts"}, {"tshirts", "T-Shirts"}, {"pants", "Pants"}, {"packages", "Packages"}}},
  {"bodyparts", "Body Parts", {{"all", "All Body Parts"}, {"heads", "Heads"}, {"faces", "Faces"}, {"packages", "Packages"}}},
  {"gear", "Gear", {{"all", "All Gear"}, {"building", "Building"}, {"explosive", "Explosive"}, {"melee", "Melee"}, {"musical", "Musical"}, {"navigation", "Navigation"}, {"powerup", "Power Up"}, {"ranged", "Ranged"}, {"social", "Social"}, {"transport", "Transport"}}},
  {"accessories", "Accessories", {{"all", "All Accessories"}, {"hats", "Hats"}, {"hair", "Hair"}, {"face", "Face"}, {"neck", "Neck"}, {"shoulder", "Shoulder"}, {"front", "Front"}, {"back", "Back"}, {"waist", "Waist"}}}};
static vector<std::pair<string, string>> catalogSorts() { return {{"relevance", T("Relevance")}, {"favorited", T("Most Favorited")}, {"bestselling", T("Bestselling")}, {"updated", T("Recently Updated")}, {"price-asc", T("Price (Low to High)")}, {"price-desc", T("Price (High to Low)")}}; }
static std::pair<string, string> typePlace(int type) { // an item's place in the tree, by asset type (the item page's crumbs)
  switch (type) { case 8: return {"accessories", "hats"}; case 41: return {"accessories", "hair"}; case 42: return {"accessories", "face"}; case 43: return {"accessories", "neck"}; case 44: return {"accessories", "shoulder"}; case 45: return {"accessories", "front"}; case 46: return {"accessories", "back"}; case 47: return {"accessories", "waist"}; case 17: return {"bodyparts", "heads"}; case 18: return {"bodyparts", "faces"}; case 11: return {"clothing", "shirts"}; case 2: return {"clothing", "tshirts"}; case 12: return {"clothing", "pants"}; case 19: return {"gear", "all"}; case 32: return {"bodyparts", "packages"}; } return {};
}
static const Cat& catOf(const string& key) { for (auto& c : CATALOG) if (key == c.key) return c; return CATALOG[0]; }
static string subName(const string& cat, const string& sub) { for (auto& s : catOf(cat).subs) if (sub == s.key) return T(s.name); return ""; }

static struct { N search, where, sort, cats, filters, count, crumbs, featured, grid, pages; Json wanted; } cg;
static void change(std::initializer_list<Json::Entry> patch) { Json p = cg.wanted; p.set("page", 1); for (auto& e : patch) p.set(e.first, e.second); go("catalog", p); }
static string want(const char* key) { return cg.wanted[key].s(); }
static void catalogFrame(N root) {
  InputWant w; w.type = "search"; w.max = 50; w.placeholder = T("Search"); w.label = T("Search the catalog"); cg.search = input(w); vector<std::pair<string, string>> o; for (auto& c : CATALOG) o.push_back({c.key, T(c.name)}); cg.where = ui::select(o, "all", T("Category")); cg.where->cls(""); N find = iconButton("search", T("Search"), ""); find->attr("type", "submit");
  N form = add(el("form", "catalog-search"), cg.search, cg.where, find); form->on(Ev::Submit, [](Event& e) { e.prevent(); string c = cg.where->value() == "featured" ? "all" : cg.where->value(); change({{"keyword", cutText(trim(squeeze(cg.search->value())), 50)}, {"category", c}, {"sub", c == want("category") ? want("sub") : "all"}, {"sort", ""}}); });
  cg.sort = ui::select(catalogSorts(), "favorited", T("Sort"), [](const string& v) { change({{"sort", v}}); }); cg.cats = el("ul", "cat-menu"); cg.filters = el("div", "filters"); cg.count = el("div", "num-results"); cg.crumbs = el("ul", "crumbs"); cg.featured = add(el("h2", "hidden"), fill(T("Featured Items on {0}"), {el("b", "", "Radon")})); cg.grid = el("div", "item-cards"); cg.pages = el("div");
  root->replace({add(el("div", "page-head"), el("h1", "", T("Catalog")), form, me ? button(T("Get ROBUX"), "btn-green btn-sm", [] { go("robux", with({{"tab", "robux"}})); }) : N()),
    add(el("div", "catalog-content"), add(el("aside", "search-options"), el("h2", "", T("Category")), cg.cats, el("h2", "", T("Filters")), cg.filters), add(el("div", "catalog-results"), add(el("div", "breadcrumbs"), cg.count, cg.crumbs, add(el("div", "sort-menu"), cg.sort)), cg.featured, cg.grid, cg.pages))});
}
static void mark(N& n, bool on) { if (on) n->attr("aria-current", "true"); }
static void catalogTree() {
  cg.cats->clear(); string cat = want("category"), sub = want("sub");
  for (auto& c : CATALOG) {
    string key = c.key; N l = link([key] { change({{"category", key}, {"sub", "all"}}); }, "", key == "all" ? T("View All Items") : T(c.name)); mark(l, cat == key); N head = add(el("div", "cat-head"), l), item = add(el("li"), head); cg.cats->append(item); if (c.subs.size() < 2) continue;
    bool open = cat == key; N subs = el("ul", open ? "cat-subs" : "cat-subs hidden"); for (auto& s : c.subs) { string k = s.key; N x = link([key, k] { change({{"category", key}, {"sub", k}}); }, "", T(s.name)); mark(x, open && sub == k); subs->append(add(el("li"), x)); }
    N plus = button(open ? "−" : "+", ""); plus->click([p = plus.get(), s = subs.get()] { bool opening = s->isHidden(); s->hide(!opening); p->text(opening ? "−" : "+"); }); plus->cls("cat-toggle"); plus->label(T("Show or hide {0}", T(c.name))); head->append(plus); item->append(subs);
  }
}
struct Radio { string key, label; N more; };
static N radios(const char* name, const vector<Radio>& options, const string& value, std::function<void(const string&)> pick) {
  N list = el("ul", "filter-list"); for (auto& o : options) { N r = el("input"); r->attr("type", "radio")->attr("name", name); r->setChecked(o.key == value); r->on(Ev::Change, [r = r.get(), pick, k = o.key](Event&) { if (r->checked) pick(k); }); list->append(add(el("li"), add(el("label"), r, o.label), o.more)); } return list;
}
static void byEnter(N& box, Fn then) { box->on(Ev::KeyDown, [then](Event& e) { if (e.key == "Enter") { e.prevent(); then(); } }); }
static void catalogFilters() {
  string by = want("creator"); bool fromRoblox = lower(by) == "roblox"; InputWant w; w.max = 20; w.placeholder = T("Username"); w.label = T("Creator name"); w.value = fromRoblox ? "" : by; N creator = input(w); Node* c = creator.get();
  auto pickCreator = [c] { string name; for (char x : trim(c->value())) if (isalnum((u8)x) || x == '_' || x == ' ') name += x; if (!name.empty()) change({{"creator", name}, {"era", "any"}}); }; byEnter(creator, pickCreator);
  InputWant lo; lo.type = "number"; lo.placeholder = T("Min"); lo.label = T("Lowest price"); lo.value = want("min"); InputWant hi = lo; hi.placeholder = T("Max"); hi.label = T("Highest price"); hi.value = want("max"); N min = input(lo), max = input(hi); Node *a = min.get(), *b = max.get();
  auto price = [](Node* box) { return matches(box->value(), "\\d{1,8}") ? box->value() : string(); }; auto pickPrice = [=] { change({{"min", price(a)}, {"max", price(b)}, {"free", false}}); }; for (N* x : {&min, &max}) { (*x)->attr("min", "0"); byEnter(*x, pickPrice); }
  bool free = cg.wanted["free"].b(), range = !want("min").empty() || !want("max").empty();
  cg.filters->replace({el("div", "filter-label", T("Creator")), radios("creator", {{"", T("All Creators"), N()}, {"roblox", "Roblox", N()}, {"custom", "", add(el("div", "filter-inline"), creator, button(T("Go"), "btn-secondary btn-xs", pickCreator))}}, by.empty() ? "" : fromRoblox ? "roblox" : "custom", [c](const string& v) { if (v == "custom") c->focus(); else change({{"creator", v == "roblox" ? "Roblox" : ""}}); }),
    el("div", "filter-label", T("Price")), radios("price", {{"any", T("Any Price"), N()}, {"free", T("Free"), N()}, {"range", "R$", add(el("div", "filter-inline"), min, el("span", "to", "to"), max, button(T("Go"), "btn-secondary btn-xs", pickPrice))}}, free ? "free" : range ? "range" : "any", [a](const string& v) { if (v == "range") a->focus(); else change({{"free", v == "free"}, {"min", ""}, {"max", ""}}); }),
    el("div", "filter-label", T("Made")), radios("era", {{"classic", T("Before 2018"), N()}, {"any", T("Any year"), N()}, {"here", T("On Radon"), N()}}, want("era"), [](const string& v) { if (v == "here" && !isOneOf(want("category"), {"all", "clothing"})) change({{"era", v}, {"category", "clothing"}, {"sub", "all"}}); else change({{"era", v}}); }), // only clothes are made here
    el("div", "filter-label", T("Unavailable Items")), radios("unavailable", {{"hide", T("Hide"), N()}, {"show", T("Show"), N()}}, cg.wanted["unavailable"].b() ? "show" : "hide", [](const string& v) { change({{"unavailable", v == "show"}}); })});
}
static string priced(const string& s) { return number(atof(s.c_str())); }
static void catalogCrumbs() {
  cg.crumbs->clear(); auto crumb = [](const string& text, bool filter, std::function<void()> act) { N n = el("button", filter ? "crumb-filter" : "", text); n->attr("type", "button"); if (filter) n->tip(T("Remove this filter")); n->click(act); cg.crumbs->append(add(el("li"), n)); };
  string cat = want("category"), sub = want("sub"), lo = want("min"), hi = want("max"), era = want("era"), q = want("keyword"); crumb(T(catOf(cat).name), false, [] { change({{"sub", "all"}}); }); if (sub != "all") crumb(subName(cat, sub), false, [] { change({}); }); if (!want("creator").empty()) crumb(want("creator"), true, [] { change({{"creator", ""}}); });
  if (cg.wanted["free"]) crumb(T("Free"), true, [] { change({{"free", false}}); }); else if (!lo.empty() || !hi.empty()) crumb(!lo.empty() && !hi.empty() ? "R$ " + priced(lo) + " - " + priced(hi) : !lo.empty() ? T("R$ {0} and up", priced(lo)) : T("R$ {0} and below", priced(hi)), true, [] { change({{"min", ""}, {"max", ""}}); });
  if (era != "classic") crumb(era == "here" ? T("Made on Radon") : T("Any year"), true, [] { change({{"era", "classic"}}); }); if (cg.wanted["unavailable"]) crumb(T("Unavailable shown"), true, [] { change({{"unavailable", false}}); }); if (!q.empty()) crumb("“" + q + "”", true, [] { change({{"keyword", ""}, {"sort", ""}}); });
}
static void catalogLoad() {
  int at = visit; cg.grid->addClass("loading"); if (cg.grid->kids.empty()) cg.grid->append(loadingState());
  launcher::browseCatalog(cg.wanted, [at](const Reply& r) {
    if (at != visit) return; cg.grid->removeClass("loading"); cg.grid->clear(); cg.count->clear(); cg.pages->clear(); if (!r.ok) { cg.grid->append(emptyState(r.say())); return; }
    const Json& items = r.data["items"]; for (auto& i : items.items()) cg.grid->append(itemCard(i)); if (!items.size()) { cg.grid->append(emptyState(!want("keyword").empty() ? T("No items found.") : T("Nothing here yet."))); return; }
    int page = r.data["page"].i(1), last = r.data["pages"].i(1); double per = r.data["perPage"].n((double)items.size()), first = (page - 1) * per + 1; add(cg.count, el("span", "", number(first) + " - " + number(first + (double)items.size() - 1)), el("span", "", T("of {0}", plural(r.data["total"].n(), "result", "results")))); if (last > 1) cg.pages->append(pager(page, last, [](int to) { Json p = cg.wanted; p.set("page", to); go("catalog", p); }));
  });
}
static void catalogShow(N root, const Json& params) {
  Json w = with({{"category", !params["category"] && (params["keyword"] || params["creator"]) ? "all" : "featured"}, {"sub", "all"}, {"keyword", ""}, {"creator", ""}, {"min", ""}, {"max", ""}, {"free", false}, {"sort", ""}, {"era", "classic"}, {"unavailable", false}, {"page", 1}}); for (auto& e : params.entries()) w.set(e.first, e.second); cg.wanted = w;
  if (!root->q(".catalog-content")) catalogFrame(root); cg.search->setValue(want("keyword")); cg.where->setValue(want("category")); cg.sort->setValue(!want("sort").empty() ? want("sort") : !want("keyword").empty() ? "relevance" : "favorited"); cg.featured->hide(!(want("category") == "featured" && want("sub") == "all" && want("keyword").empty() && w["page"].i(1) == 1)); catalogTree(); catalogFilters(); catalogCrumbs(); catalogLoad();
}

// --- an item's page: picture left, name, the grey labels, Buy on the right ----------------------------

N copyRow(const Json& copy, Fn done, N name) { // one of your copies of a limited: its price, on or off sale. Also on Trade.
  InputWant w; w.type = "number"; w.placeholder = w.label = T("Price"); w.cls = "text-input short"; if (copy["listed"]) w.value = copy["listed"].text(); N price = input(w); price->attr("min", "1"); Node* p = price.get(); string id = copy["uaid"].text();
  auto sell = [id, done](double value) { launcher::economy("POST", "limiteds/" + id + "/sell", with({{"price", value > 0 ? Json(value) : Json()}}), [value, done](const Reply& r) { feedback(!r.ok ? r.say() : value > 0 ? T("On sale for R$ {0}. You get 70%.", number(value)) : T("Taken off sale."), r.ok); if (r.ok) done(); }); };
  return add(el("li", "seller-row"), name, el("b", "", "#" + copy["serial"].text()), el("span", "text-secondary grow", copy["listed"] ? T("On sale") : T("Not on sale")), price, button(copy["listed"] ? T("Change") : T("Sell"), "btn-secondary btn-sm", [p, sell] { double v = atof(p->value().c_str()); if (v > 0) sell(v); else p->focus(); }), copy["listed"] ? button(T("Take Off Sale"), "btn-secondary btn-sm", [sell] { sell(0); }) : N());
}
static void itemDraw(N root, const Json& item) {
  root->clear(); auto place = typePlace(item["typeId"].i()); bool limited = item["limited"].b(), classic = item["classic"].b();
  if (!place.first.empty()) { N crumbs = el("ul", "crumbs item-crumbs"); crumbs->append(add(el("li"), link("catalog", "", T("Catalog")))); crumbs->append(add(el("li"), link({"catalog", with({{"category", place.first}})}, "", T(catOf(place.first).name)))); if (place.second != "all") crumbs->append(add(el("li"), link({"catalog", with({{"category", place.first}, {"sub", place.second}})}, "", subName(place.first, place.second)))); root->append(crumbs); }
  N picture = itemPicture(with({{"kind", "asset"}, {"id", item["id"]}}), "item-picture"); if (limited) picture->append(el("span", "item-tag", T("Limited"))); const Json& stock = item["limitedInfo"]; N action = el("div", "item-action"); auto said = [&](const string& t) { action->append(el("span", "item-owned", t)); }; Json buying = with({{"kind", "asset"}, {"id", item["id"]}, {"price", item["price"]}, {"name", item["name"]}, {"from", item["creator"]}});
  if (item["owned"] && !limited) add(action, button(T("Wear It"), "btn-secondary btn-lg", [buying] { go("avatar"); editor::wearBought(buying); }), el("span", "item-owned", T("You own this item"))); else if (limited && !classic) said(T("Only limiteds made before 2018 are sold here."));
  else if (!item["price"].isNull()) action->append(button(item["price"].n() == 0 ? T("Get") : T("Buy"), "btn-green btn-lg", [buying] { buyItem(buying, [] { if (showing("item")) redraw(); }); })); else if (limited) said(me ? T("Nobody is selling one right now.") : T("Not for sale right now."));
  N facts = el("dl", "item-facts"); auto fact = [&](const string& name, N value, const string& text = "", const char* cls = "") { if (!value && text.empty()) return; facts->append(add(el("div"), el("dt", "", name), value ? add(el("dd", cls), value) : el("dd", cls, text))); };
  if (limited && classic && stock) { fact(T("Left here"), N(), stock["remaining"].n() > 0 ? T("{0} of {1}", number(stock["remaining"].n()), number(stock["stock"].n())) : T("Sold out")); fact(T("Average price"), stock["rap"] ? priceNode(stock["rap"]) : N()); }
  fact(T("Type"), N(), item["typeName"].s()); if (item["created"]) fact(T("Created"), N(), dayText(item["created"].s())); if (item["updated"]) fact(T("Updated"), N(), dayText(item["updated"].s())); fact(T("Description"), N(), item["description"].s(), "item-description about-text");
  N info = add(el("div", "item-info"), el("h1", "", item["name"].s()), add(el("p", "item-by"), fill(T("By {0}"), {link(creatorGo(item), "", item["creator"].s())})), add(el("div", "item-buy"), add(el("dl", "item-facts"), add(el("div"), el("dt", "", limited ? T("Best Price") : T("Price")), add(el("dd"), priceNode(item["price"])))), action), facts);
  if (me && item["creatorId"] && item["creatorId"].l() != me.userId) { Json who = with({{"userId", item["creatorId"]}, {"name", item["name"]}, {"about", item["typeName"].s() + " " + item["id"].text() + ", \"" + item["name"].s() + "\""}}); info->append(add(el("div", "report-line"), textButton(T("Report"), [who] { reportPlayer(who); }, "report-link"))); } // made by a player here: the report is about them, with the item in it
  root->append(add(el("section", "section-content item-page"), picture, info)); int at = visit;
  if (limited && classic) { // a limited's sellers and your own copies (lib/limiteds.js on the server)
    N section = el("section", "section"); root->append(section); launcher::economy("GET", "limiteds/item/" + item["id"].text(), Json(), [section, at](const Reply& r) {
      if (at != visit || !r.ok) return; const Json &listings = r.data["listings"], &owned = r.data["owned"]; if (owned.size()) { N list = el("ul", "stack-list"); for (auto& c : owned.items()) list->append(copyRow(c, redraw)); add(section, el("h2", "", T("Your Copies")), list); }
      section->append(el("h2", "", T("Resellers"))); if (!listings.size()) { section->append(emptyState(T("Nobody is selling one right now."))); return; } N list = el("ul", "stack-list");
      for (auto& l : listings.items()) { const Json& s = l["seller"]; list->append(add(el("li", "seller-row"), avatarPicture(s["userId"], s["name"].s()), add(el("span", "seller-name"), link({"profile", with({{"id", s["userId"].text()}})}, "", s["name"].s()), el("span", "text-secondary", T("Serial #{0}", l["serial"].text()))), priceNode(l["price"]))); } section->append(list);
    });
  }
  N more = el("section", "section"); root->append(more); Json wanted = with({{"category", "all"}, {"creator", item["creator"]}, {"era", item["creatorId"] ? "here" : "any"}, {"sort", "favorited"}}); string id = item["id"].text(), by = item["creator"].s();
  launcher::browseCatalog(wanted, [=](const Reply& r) { if (at != visit) return; N row = el("div", "item-cards one-row"); int n = 0; for (auto& o : r.data["items"].items()) if (o["id"].text() != id && n < 7) { row->append(itemCard(o)); n++; } if (n) add(more, sectionHead(T("More from {0}", by), {"catalog", wanted}), row); });
}

// --- what someone owns ----------------------------------------------------------------------------------

static vector<Entry> inventoryKinds() { return {{"hats", T("Hats")}, {"hair", T("Hair")}, {"faces", T("Faces")}, {"heads", T("Heads")}, {"shirts", T("Shirts")}, {"pants", T("Pants")}, {"tshirts", T("T-Shirts")}, {"packages", T("Packages")}, {"face", T("Face Accessories")}, {"neck", T("Neck")}, {"shoulder", T("Shoulder")}, {"front", T("Front")}, {"back", T("Back")}, {"waist", T("Waist")}, {"torsos", T("Torsos")}, {"rightarms", T("Right Arms")}, {"leftarms", T("Left Arms")}, {"rightlegs", T("Right Legs")}, {"leftlegs", T("Left Legs")}, {"gear", T("Gear")}}; }
static void inventoryShow(N root, const Json& params) {
  string id = params["id"].text(), category = params["category"].s("hats"); if (id.empty() && !me) { accountNeeded(root.get(), T("Sign up to own items.")); return; } int at = visit; N nav = el("nav", "side-menu"), grid = add(el("div", "item-cards"), loadingState());
  root->replace({el("h1", "page-title", !id.empty() && !(me && id == me.id()) ? T("{0}’s Inventory", params["name"] ? params["name"].s() : T("Player")) : T("My Inventory")), add(el("div", "side-layout"), nav, add(el("div", "side-main"), grid))});
  sideMenu(nav.get(), inventoryKinds(), category, [](const string& key) { Json p = current.params; p.set("category", key); How h; h.replace = true; go("inventory", p, h); });
  launcher::inventory(id.empty() ? me.id() : id, category, [at, grid](const Reply& r) { if (at != visit) return; const Json& items = r.data["items"]; vector<N> cards; for (auto& i : items.items()) cards.push_back(itemCard(i)); if (cards.empty()) cards.push_back(emptyState(r.ok ? T("Nothing here yet.") : r.say())); grid->replace(cards); });
}
void catalogPages() {
  Page p; p.left = ""; p.show = catalogShow; definePage("catalog", p);
  p = Page(); p.tab = "catalog"; p.left = ""; p.show = [](N root, const Json& params) { int at = visit; root->replace({loadingState()}); launcher::itemInfo(params["id"].text(), [at, root](const Reply& r) { if (at != visit) return; if (!r.ok) root->replace({emptyState(r.say())}); else itemDraw(root, r.data); }); }; definePage("item", p);
  p = Page(); p.tab = ""; p.show = inventoryShow; definePage("inventory", p);
}
