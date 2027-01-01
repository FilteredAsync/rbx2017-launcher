// The avatar page: a 3D preview beside Wearing, Clothing, Body and Outfits. A
// category shows what you own in it, or the server's catalog to buy from;
// picking an item wears it. Every change shows at once and is saved a moment
// later; the server checks it again. The preview's pictures are what other
// players and the games' menus show, so it also draws while the page is closed.
#include "pages/core.h"
#include "avatar/character.h"
#include "plat/sys.h"
using namespace ui;

namespace {
struct Ed {
  N layout, left, right, canvas, note, copy, types, bar, subs, panel;
  Json account, avatar;        // avatar: { avatarType, bodyColors, assets: [{ id, typeId, name }] }
  int loads = 0, edits = 0, asked = 0, drawn = 0; // each goes up; answers to an older one don't count
  int saveTimer = 0, bestTimer = 0; bool saving = false, saveAgain = false;
  string tab = "wearing", clothing = "hats", body = "colors", keyword, part = "all"; bool shop = false;
  std::map<string, vector<Json>> bundles; // package -> its body parts
  character::Ref shown; float turn = -.45f; BitmapRef bits; bool fine = false; double took = 0; float held = -1;
  vector<std::function<void(bool)>> waiting; bool ready = false, bare = false, guest = false; // for what is worn
} e;
struct Kind { const char *key, *name; }; struct Tab { const char *key, *name; vector<Kind> kinds; };
const vector<Tab> TABS = {{"wearing", "Wearing", {}}, {"clothing", "Clothing", {{"hats", "Hats"}, {"hair", "Hair"}, {"face", "Face"}, {"neck", "Neck"}, {"shoulder", "Shoulder"}, {"front", "Front"}, {"back", "Back"}, {"waist", "Waist"}, {"shirts", "Shirts"}, {"pants", "Pants"}, {"tshirts", "T-Shirts"}, {"gear", "Gear"}, {"limiteds", "Limiteds"}}},
  {"body", "Body", {{"colors", "Skin Tone"}, {"faces", "Faces"}, {"heads", "Heads"}, {"packages", "Packages"}, {"torsos", "Torsos"}, {"leftarms", "Left Arms"}, {"rightarms", "Right Arms"}, {"leftlegs", "Left Legs"}, {"rightlegs", "Right Legs"}}}, {"outfits", "Outfits", {}}};
const Kind PARTS[] = {{"HeadColor", "Head"}, {"TorsoColor", "Torso"}, {"RightArmColor", "Right Arm"}, {"LeftArmColor", "Left Arm"}, {"RightLegColor", "Right Leg"}, {"LeftLegColor", "Left Leg"}};
constexpr int HAT = 8, GEAR = 19, MOST = 10;
bool oneOnly(int t) { return t == 2 || t == 11 || t == 12 || t == 17 || t == 18 || (t >= 27 && t <= 31); }
bool accessory(int t) { return t == HAT || (t >= 41 && t <= 47); }
bool bodyPart(int t) { return t == 17 || (t >= 27 && t <= 31); }
bool wearable(int t) { return oneOnly(t) || accessory(t) || t == GEAR; }
void show(); void changed(); void refreshPictures(bool upload, bool asGuest);
Json lookOf(const Json& d) { return with({{"avatarType", d["avatarType"].s() == "R15" ? "R15" : "R6"}, {"bodyColors", d["bodyColors"]}, {"assets", d["assets"].isList() ? d["assets"] : Json::list()}}); }
void say(const string& text, const string& kind = "") { e.note->text(text); e.note->cls("avatar-note" + (kind.empty() ? "" : " " + kind)); }

// --- the preview ------------------------------------------------------------------------------

void redrawn(bool quick) { // quick: it moves
  double k = scale(); int w = (int)std::lround(e.canvas->w * k), h = (int)std::lround(e.canvas->h * k); if (!e.shown || w < 2 || h < 2) { e.bits = nullptr; e.canvas->changedPaint(); return; } bool fine = !quick || e.took < 25; double from = ticksMs(); e.bits = character::preview(*e.shown, e.turn, w, h, fine); if (fine) e.took = ticksMs() - from; e.fine = fine; e.canvas->changedPaint();
  if (!fine) { loop::cancel(e.bestTimer); e.bestTimer = loop::after(160, [] { redrawn(false); }); }
}
void rotate(float by) { e.turn += by; if (e.canvas->visible()) redrawn(true); }
character::Look lookFor(const Json& a) { character::Look l; l.r15 = a["avatarType"].s() == "R15"; for (auto& c : a["bodyColors"].entries()) l.colors[c.first] = c.second.i(); for (auto& x : a["assets"].items()) l.assets.push_back({x["id"].text(), x["typeId"].i()}); return l; }
void preview(std::function<void(character::Ref)> then = nullptr) { // then also runs when a newer one took over
  if (!e.avatar) { if (then) then(nullptr); return; } int mine = ++e.drawn; character::Look look = lookFor(e.avatar); sys::work([=] { character::Ref c = character::build(look); loop::post([=] { if (mine == e.drawn) { e.shown = c; redrawn(false); } if (then) then(c); }); });
}
void markType() { for (auto& k : e.types->kids) k->attr("aria-pressed", e.avatar && e.avatar["avatarType"].s() == k->textContent() ? "true" : "false"); }

// --- changing and saving -------------------------------------------------------------------------

bool isWorn(const string& id) { for (auto& a : e.avatar["assets"].items()) if (a["id"].text() == id) return true; return false; }
template <class F> void keepOnly(F f) { Json out = Json::list(); for (auto& a : e.avatar["assets"].items()) if (f(a)) out.push(a); e.avatar.set("assets", out); }
void markWorn() { for (auto& c : e.panel->qa(".wear-card")) { Event v{Ev::Change}; D->fire(c.get(), v, false); } }
void save();
void take(const Json& from, int sent, std::function<void(bool)> then) { // the server's look, unless it changed here since
  if (e.edits != sent || e.saveAgain || e.saveTimer) { then(false); return; } e.avatar = lookOf(from); markType(); preview([then](character::Ref) { markWorn(); then(true); });
}
void saved() { e.saving = false; if (e.saveAgain) { e.saveAgain = false; save(); } }
void save() {
  if (e.saving) { e.saveAgain = true; return; } e.saving = true; int sent = e.edits; Json ids = Json::list(); for (auto& a : e.avatar["assets"].items()) ids.push(with({{"id", a["id"]}}));
  launcher::saveAvatar(with({{"avatarType", e.avatar["avatarType"]}, {"bodyColors", e.avatar["bodyColors"]}, {"assets", ids}}), [sent](const Reply& r) {
    if (r.ok) { take(r.data, sent, [](bool took) { if (took) { say(T("Saved"), "good"); refreshPictures(true, false); } saved(); }); return; } say(r.say(), "error"); launcher::getAvatar([sent](const Reply& old) { if (old.ok) take(old.data, sent, [](bool) { saved(); }); else saved(); }); // it kept the one it had: an item that isn't owned, say
  });
}
void changed() { e.edits++; preview(); markWorn(); if (!e.account) return; say(T("Saving…")); loop::cancel(e.saveTimer); e.saveTimer = loop::after(700, [] { e.saveTimer = 0; save(); }); }
void settle(Fn then) { if (e.saveTimer) { loop::cancel(e.saveTimer); e.saveTimer = 0; save(); } if (!e.saving) { then(); return; } loop::after(100, [then] { settle(then); }); } // the last change is saved first
// One of each kind, three hats, three gear, ten accessories in all: the oldest makes room.
void wear(const Json& item) {
  string id = item["id"].text(); int type = item["typeId"].i(); if (isWorn(id)) { keepOnly([&](const Json& a) { return a["id"].text() != id; }); changed(); return; }
  if (type == HAT || type == GEAR) { int same = 0; string first; for (auto& a : e.avatar["assets"].items()) if (a["typeId"].i() == type) { if (!same++) first = a["id"].text(); } if (same >= 3) keepOnly([&](const Json& a) { return a["id"].text() != first; }); } else keepOnly([&](const Json& a) { return a["typeId"].i() != type; });
  if (accessory(type)) { int n = 0; string first; for (auto& a : e.avatar["assets"].items()) if (accessory(a["typeId"].i())) { if (!n++) first = a["id"].text(); } if (n >= MOST) keepOnly([&](const Json& a) { return a["id"].text() != first; }); }
  e.avatar.at("assets").push(with({{"id", id}, {"typeId", type}, {"name", item["name"].s()}})); changed();
}
bool packageWorn(const string& id) { auto i = e.bundles.find(id); if (i == e.bundles.end() || i->second.empty()) return false; for (auto& p : i->second) if (!isWorn(p["id"].text())) return false; return true; }
void wearPackage(const Json& bundle, Fn then) {
  string id = bundle["id"].text(), name = bundle["name"].s(); auto i = e.bundles.find(id); if (i == e.bundles.end()) { launcher::bundle(id, [=](const Reply& r) { if (!r.ok) { feedback(r); then(); return; } vector<Json> parts; for (auto& p : r.data["items"].items()) if (bodyPart(p["typeId"].i())) parts.push_back(p); e.bundles[id] = parts; wearPackage(bundle, then); }); return; }
  vector<Json> parts = i->second; if (parts.empty()) { feedback(T("“{0}” has no body parts this client can wear.", name)); then(); return; } if (!e.avatar) { then(); return; } bool on = packageWorn(id); keepOnly([&](const Json& a) { for (auto& p : parts) if (on ? p["id"].text() == a["id"].text() : p["typeId"].i() == a["typeId"].i()) return false; return true; }); if (!on) for (auto& p : parts) e.avatar.at("assets").push(with({{"id", p["id"].text()}, {"typeId", p["typeId"]}, {"name", p["name"]}})); changed(); then();
}

// --- cards ------------------------------------------------------------------------------------------

bool wornNow(const Json& item) { return item["kind"].s() == "bundle" ? packageWorn(item["id"].text()) : isWorn(item["id"].text()); }
bool notOwned(const Json& item) { return item["owned"].isBool() && !item["owned"].b(); }
void buyThenWear(std::shared_ptr<Json> item, Fn then = nullptr) {
  Json buying = purchaseOf(*item); const Json& stock = (*item)["limitedInfo"]; if (buying["price"].isNull()) { feedback(T("“{0}” is off sale.", buying["name"].s())); if (then) then(); return; }
  buying.set("note", (*item)["packageId"] ? T("This part comes with the whole package.") : !stock ? "" : stock["from"].s() == "stock" ? T("Limited, {0} of {1} left", number(stock["remaining"].n()), number(stock["stock"].n())) : T("Limited, from the cheapest seller"));
  buyItem(buying, [item, buying, then] { item->set("owned", true); feedback(T("You own “{0}” now.", buying["name"].s()), true); if ((*item)["kind"].s() == "bundle") wearPackage(*item, [then] { if (then) then(); }); else { wear(*item); if (then) then(); } }, true);
}
N wearCard(const Json& from, bool asList) {
  auto item = std::make_shared<Json>(from); N card = el("button", "item-card wear-card"); card->attr("type", "button"); card->tip(from["name"].s()); N thumb = itemPicture(from); if (from["limited"]) thumb->append(el("span", "item-tag", T("Limited"))); add(card, thumb, el("span", "item-card-name", from["name"] ? from["name"].s() : T("Item {0}", from["id"].text()))); const Json& stock = from["limitedInfo"]; if (stock && stock["from"].s() == "stock") card->append(el("span", "item-card-label", T("Remaining: {0}", number(stock["remaining"].n()))));
  Node* c = card.get(); auto price = std::make_shared<N>(); auto mark = [c, item, price] { c->attr("aria-pressed", wornNow(*item) ? "true" : "false"); if (*price) (*price)->remove(); *price = notOwned(*item) && !wornNow(*item) ? priceNode(purchaseOf(*item)["price"]) : N(); if (*price) c->append(*price); }; mark(); card->on(Ev::Change, [mark](Event&) { mark(); });
  card->click([c, item, asList] { if (!e.avatar) return; if (notOwned(*item) && !wornNow(*item)) { buyThenWear(item); return; } if ((*item)["kind"].s() == "bundle") { c->addClass("busy"); N keep(c); wearPackage(*item, [keep, asList] { keep->removeClass("busy"); if (asList) loop::post(show); }); } else { wear(*item); if (asList) loop::post(show); } }); // Wearing: it leaves the list
  return card;
}

// --- the tabs -------------------------------------------------------------------------------------------

void wearById(const string& id, Fn then = nullptr) {
  launcher::item(id, [id, then](const Reply& r) {
    if (!r.ok) { feedback(r); return; } Json d = r.data; string name = d["name"].s(); int type = d["typeId"].i(); if (!e.avatar) return; if (!wearable(type)) { feedback(T("“{0}” is not something this client can wear.", name)); return; } bool off = isWorn(id);
    auto put = [=] { if (off || d["item"]) feedback(off ? T("Took off “{0}”.", name) : T("Wearing “{0}”.", name), true); else feedback(T("“{0}” could not be read; it may be too new for this client.", name)); wear(with({{"id", id}, {"typeId", type}, {"name", name}})); show(); }; if (off || !e.account) { put(); return; }
    launcher::itemInfo(id, [=](const Reply& info) { if (info.ok && notOwned(info.data)) { Json one = with({{"kind", "asset"}}); one.merge(info.data); one.set("id", id); one.set("typeId", type); buyThenWear(std::make_shared<Json>(one), show); } else put(); });
  });
}
void wearing() {
  InputWant w; w.max = 19; w.placeholder = T("Item ID"); w.label = T("Wear an item by its ID"); N id = input(w), go_ = el("button", "btn btn-secondary btn-sm", T("Wear")), form = add(el("form", "input-group"), id, go_); Node* i = id.get(); form->on(Ev::Submit, [i](Event& ev) { ev.prevent(); string v = trim(i->value()); if (!allDigits(v) || v.size() > 19) { feedback(T("Item IDs are numbers, like 1365767.")); return; } wearById(v); });
  e.panel->append(add(el("div", "avatar-tools"), form)); N cards = el("div", "item-cards"); for (auto& a : e.avatar["assets"].items()) cards->append(wearCard(with({{"id", a["id"]}, {"kind", "asset"}, {"name", a["name"]}, {"typeId", a["typeId"]}}), true)); e.panel->append(cards->kids.empty() ? emptyState(T("You are wearing nothing.")) : cards);
}
void items(const string& category) {
  bool limited = category == "limiteds", fromShop = e.shop || limited; InputWant w; w.type = "search"; w.max = 50; w.value = e.keyword; w.placeholder = T("Search"); w.label = T("Search"); N search = input(w), form = add(el("form", "input-group"), search, el("button", "btn btn-secondary btn-sm", T("Search"))); Node* s = search.get(); form->on(Ev::Submit, [s](Event& ev) { ev.prevent(); e.keyword = trim(s->value()); if (!e.keyword.empty()) e.shop = true; loop::post(show); }); // only the catalog knows limiteds
  auto source = [](const string& label, bool on) { N b = button(label, "btn-secondary btn-sm", [on] { e.shop = on; if (!on) e.keyword = ""; loop::post(show); }); b->attr("aria-pressed", e.shop == on ? "true" : "false"); return b; }; N grid = add(el("div", "item-cards"), loadingState()), more = button(T("Load More"), "btn-secondary hidden"); e.panel->append(add(el("div", "avatar-tools"), limited ? N() : add(el("div", "button-group"), source(T("Owned"), false), source(T("Catalog"), true)), form)); add(e.panel, grid, add(el("div", "more-row"), more));
  int mine = e.asked; Node* m = more.get(); string keyword = e.keyword; auto cursor = std::make_shared<Json>(); auto load = std::make_shared<std::function<void(const Json&)>>();
  *load = [=](const Json& from) {
    N g(grid), b(m); b->setDisabled(true); bool next = bool(from); Got got = [=](const Reply& r) {
      if (mine != e.asked) return; b->setDisabled(false); if (!next) g->clear(); if (!r.ok) { if (next) feedback(r); else g->append(emptyState(r.say())); return; } for (auto& i : r.data["items"].items()) if (i["kind"].s() == "bundle" || wearable(i["typeId"].i())) { Json item = i; if (!fromShop) item.set("owned", true); g->append(wearCard(item, false)); }
      if (g->kids.empty()) g->append(fromShop ? emptyState(keyword.empty() ? T("Nothing here right now.") : T("Nothing found.")) : emptyState(T("You own none of these."), button(T("See the Catalog"), "btn-secondary btn-sm", [] { e.shop = true; loop::post(show); }))); *cursor = fromShop ? r.data["nextCursor"] : Json(); b->hide(!*cursor);
    }; if (fromShop) launcher::catalog(with({{"category", category}, {"keyword", keyword}, {"cursor", from}}), got); else launcher::inventory(e.account["userId"].text(), category, got);
  }; more->click([load, cursor] { (*load)(*cursor); }); (*load)(Json());
}
void colors() {
  N picks = el("div", "part-picks"), swatches = el("div", "swatches"); auto keys = [] { vector<string> k; if (e.part == "all") for (auto& p : PARTS) k.push_back(p.key); else k.push_back(e.part); return k; }; Node *p = picks.get(), *s = swatches.get(); static Fn mark; mark = nullptr;
  auto draw = [p, s, keys] { for (size_t i = 0; i < p->kids.size(); i++) p->kids[i]->attr("aria-pressed", (i ? PARTS[i - 1].key : "all") == e.part ? "true" : "false"); for (int i = 0; i < character::BRICK_COUNT; i++) { bool on = true; for (auto& k : keys()) if (e.avatar["bodyColors"][k].i() != character::BRICKS[i].id) on = false; s->kids[i]->attr("aria-pressed", on ? "true" : "false"); } };
  for (int i = -1; i < 6; i++) { string key = i < 0 ? "all" : PARTS[i].key; picks->append(button(i < 0 ? T("All") : T(PARTS[i].name), "btn-secondary btn-sm", [key, draw] { e.part = key; draw(); })); } for (int i = 0; i < character::BRICK_COUNT; i++) { auto& b = character::BRICKS[i]; N dot = el("button", "swatch"); dot->attr("type", "button"); dot->tip(b.name)->label(b.name); dot->css("background", fmt("#%06x", b.hex)); int id = b.id; dot->click([id, keys, draw] { if (!e.avatar) return; for (auto& k : keys()) e.avatar.at("bodyColors").set(k, id); draw(); changed(); }); swatches->append(dot); } draw(); e.panel->append(add(el("div", "section-content skin-box"), picks, swatches));
}

// --- outfits: saved looks, with the picture drawn when they were saved --------------------------------------

void withPictures(std::function<void(Bytes full, Bytes head)> then) { if (!e.avatar) { then({}, {}); return; } preview([then](character::Ref c) { if (!c) { then({}, {}); return; } if (c->bare) { e.bare = true; then({}, {}); return; } sys::work([=] { Bytes a = character::snapshot(*c, false, 420), b = character::snapshot(*c, true, 420); loop::post([=] { then(a, b); }); }); }); }
void drawOutfits(const Json& list, int max);
void saveOutfit(size_t have) {
  PromptWant w; w.title = T("Create New Outfit"); w.label = T("Name"); w.value = T("Outfit {0}", str((int)have + 1)); w.max = 40; w.yes = T("Create"); string plain = w.value;
  promptBox(w, [plain](bool given, const string& text) { if (!given) return; string name = trim(text).empty() ? plain : trim(text); settle([name] { withPictures([name](Bytes full, Bytes) { launcher::saveOutfit(with({{"name", name}, {"image", base64(full.data(), full.size())}}), [](const Reply& r) { if (r.ok) feedback(T("Outfit saved."), true); else feedback(r); if (r.ok && e.tab == "outfits") show(); }); }); }); });
}
void wearOutfit(const string& id, const string& name) { settle([=] { launcher::outfitAction(id, "wear", Json::object(), [name](const Reply& r) { if (!r.ok) { feedback(r); return; } e.avatar = lookOf(r.data); markType(); preview([name](character::Ref) { say(T("Wearing “{0}”.", name), "good"); refreshPictures(true, false); }); }); }); }
void drawOutfits(const Json& list, int max) {
  size_t n = list.size(); N create = button(T("Create New Outfit"), "btn-secondary btn-sm", [n] { saveOutfit(n); }); create->setDisabled((int)n >= max); e.panel->replace({add(el("div", "container-header"), el("p", "text-secondary", T("{0} of {1}", str((int)n), str(max))), create)}); if (!n) { e.panel->append(emptyState(T("No outfits yet. Create one from what you wear now."))); return; }
  auto change = [max](const string& id, const string& verb, Json body) { launcher::outfitAction(id, verb, body, [max](const Reply& r) { if (!r.ok) { feedback(r); return; } if (e.tab == "outfits") drawOutfits(r.data["outfits"], max); }); }; N cards = el("div", "item-cards");
  for (auto& o : list.items()) {
    string id = o["id"].text(), name = o["name"].s(); N use = el("button", "outfit-use"), thumb = el("span", "item-card-thumb"); use->attr("type", "button"); use->tip(T("Wear “{0}”", name)); if (o["hasImage"] && e.account) { N img = el("img"); Node* i = img.get(); img->on(Ev::Error, [i](Event&) { N keep(i); loop::post([keep] { if (keep->parent) keep->remove(); }); }); img->src(NET + "api/launcher/outfit-image/" + urlPart(e.account["userId"].text()) + "/" + id); thumb->append(img); } use->click([id, name] { wearOutfit(id, name); });
    Fn rename = [=] { PromptWant w; w.title = T("Rename Outfit"); w.label = T("Name"); w.value = name; w.max = 40; w.yes = T("Save"); promptBox(w, [=](bool given, const string& t) { if (given && !trim(t).empty()) change(id, "rename", with({{"name", trim(t)}})); }); }; Fn away = [=] { ConfirmWant w; w.title = T("Delete Outfit"); w.text = T("Delete “{0}”?", name); w.yes = T("Delete"); w.cls = "btn-primary"; confirmBox(w, [=](bool yes) { if (yes) change(id, "delete", Json::object()); }); };
    vector<Row> rows; rows.push_back({T("Rename"), Go(rename)}); rows.push_back({T("Delete"), Go(away)}); cards->append(add(el("div", "item-card outfit-card"), add(use, thumb, el("span", "item-card-name", name)), moreMenu(rows, T("Outfit options"))));
  } e.panel->append(cards);
}
void outfits() { int mine = e.asked; e.panel->append(loadingState()); launcher::outfits([mine](const Reply& r) { if (mine != e.asked) return; if (!r.ok) { e.panel->replace({emptyState(r.say())}); return; } drawOutfits(r.data["outfits"], r.data["max"].i(30) ? r.data["max"].i(30) : 30); }); }

void show() {
  e.asked++; e.bar->clear(); const Tab* now = &TABS[0];
  for (auto& t : TABS) { string key = t.key; if (key == e.tab) now = &t; N b = el("button", "rbx-tab", T(t.name)); b->attr("type", "button"); b->attr("aria-selected", key == e.tab ? "true" : "false"); b->click([key] { e.tab = key; e.keyword = ""; loop::post([] { show(); for (size_t i = 0; i < TABS.size(); i++) if (e.tab == TABS[i].key) e.bar->kids[i]->focus(); }); }); e.bar->append(b); }
  e.subs->clear(); e.subs->hide(now->kinds.empty()); string& kind = e.tab == "body" ? e.body : e.clothing; for (size_t i = 0; i < now->kinds.size(); i++) { string key = now->kinds[i].key; N b = textButton(T(now->kinds[i].name), [key, i] { (e.tab == "body" ? e.body : e.clothing) = key; e.keyword = ""; loop::post([i] { show(); if (i < e.subs->kids.size()) e.subs->kids[i]->focus(); }); }); if (kind == key) b->attr("aria-current", "true"); e.subs->append(b); }
  e.panel->clear(); if (!e.avatar) { e.panel->append(loadingState()); return; } if (e.tab == "wearing") wearing(); else if (e.tab == "outfits") outfits(); else if (kind == "colors") colors(); else items(kind);
}
void copyRoblox() {
  if (!e.account) return; ConfirmWant w; w.title = T("Copy Roblox Avatar"); w.text = T("Replace your avatar with the one of {0} on Roblox?", e.account["name"].s()); w.yes = T("Copy"); w.cls = "btn-primary"; confirmBox(w, [](bool yes) { if (!yes) return; say(T("Copying from Roblox…")); settle([] { launcher::copyAvatar([](const Reply& r) { if (!r.ok) { say(r.say(), "error"); return; } e.avatar = lookOf(r.data); markType(); preview([](character::Ref) { show(); say(T("Copied from Roblox."), "good"); refreshPictures(true, false); }); }); }); });
}

// --- pictures for the server ----------------------------------------------------------------------------------

// They go there when it has none, or the avatar changed: games' menus and other
// players see them from there.
void refreshPictures(bool upload, bool asGuest) {
  if (!upload) return; static int better = 0; withPictures([asGuest](Bytes full, Bytes head) {
    if (full.empty()) return; launcher::uploadAvatarImage(full, asGuest, false, [=](const Reply& r) {
      if (!r.ok) return; bool knows = r.data.has("soon"), later = r.data["soon"].b(); Fn then = [=] { if (!me || asGuest) return; string id = me.id(); auto fresh = [id] { if (me && me.id() == id) newAvatar(me.userId); }; fresh(); loop::cancel(better); if (later) better = loop::after(11000, [fresh] { fresh(); better = loop::after(15000, fresh); }); }; // the server is drawing a better one
      if (knows) launcher::uploadAvatarImage(head, asGuest, true, [then](const Reply&) { then(); }); else then(); // servers before 2.4.0 would take the head for the whole avatar
    });
  });
}
void frame() {
  e.canvas = el("canvas", "avatar-canvas"); e.note = el("p", "avatar-note"); e.note->attr("role", "status"); e.canvas->attr("role", "img"); e.canvas->label(T("Avatar")); e.canvas->paint = [](Canvas& c, Rect r, float) { if (!e.shown) return; if (!e.bits || e.bits->w != (int)std::lround(r.w) || e.bits->h != (int)std::lround(r.h)) { e.bits = character::preview(*e.shown, e.turn, (int)std::lround(r.w), (int)std::lround(r.h), e.took < 60); } c.image(*e.bits, (int)std::lround(r.x), (int)std::lround(r.y)); };
  e.canvas->on(Ev::MouseDown, [](Event& ev) { if (!ev.button) e.held = ev.x; }); e.canvas->on(Ev::MouseMove, [](Event& ev) { if (e.held < 0) return; rotate((ev.x - e.held) * .012f); e.held = ev.x; }); e.canvas->on(Ev::MouseUp, [](Event&) { e.held = -1; });
  e.types = el("div", "button-group avatar-types hidden"); e.types->tip(T("Some games choose for you")); for (auto t : {"R6", "R15"}) { string type = t; e.types->append(button(type, "btn-secondary btn-sm", [type] { if (!e.avatar || e.avatar["avatarType"].s() == type) return; e.avatar.set("avatarType", type); markType(); changed(); })); } e.copy = button(T("Copy My Roblox Avatar"), "btn-secondary btn-sm", copyRoblox);
  e.left = add(el("div", "avatar-left"), add(el("div", "section-content avatar-picture"), e.canvas, iconButton("turnLeft", T("Turn left"), "icon-button avatar-turn left", [] { rotate(-.6f); }), iconButton("turnRight", T("Turn right"), "icon-button avatar-turn right", [] { rotate(.6f); }), e.note), e.types, e.copy); e.bar = el("nav", "rbx-tabs"); e.subs = el("nav", "avatar-subs"); e.panel = el("div", "avatar-panel"); e.right = add(el("div", "avatar-right"), e.bar, e.subs, e.panel); e.layout = add(el("div", "avatar-layout"), e.left, e.right);
}
}

void rotateAvatar(float by) { rotate(by); }
void redrawAvatar() { if (!e.avatar) return; if (std::exchange(e.bare, false)) refreshPictures(true, e.guest); else if (e.shown && e.shown->bare) preview(); } // the game files have come
// For the account that is signed in, or the guest look.
void loadEditor(bool asGuest) {
  e.account = asGuest ? Json() : me.account; e.avatar = Json(); e.tab = "wearing"; e.ready = false; int mine = ++e.loads; say(T("Loading your avatar…")); e.right->hide(asGuest); e.copy->hide(asGuest); e.types->hide(); show();
  Got got = [mine, asGuest](const Reply& r) {
    if (mine != e.loads) return; if (!r.ok) { say(r.say(), "error"); e.panel->clear(); for (auto& w : std::exchange(e.waiting, {})) w(false); return; } Json d = r.data; e.avatar = lookOf(d); e.guest = asGuest; e.types->hide(asGuest || !d["avatarType"]); markType(); // servers before 2.3.0 have R6 only
    preview([=](character::Ref) { if (mine != e.loads) return; say(d["source"].s() == "roblox-copy" ? T("Copied from the Roblox account with your name.") : ""); show(); e.ready = true; for (auto& w : std::exchange(e.waiting, {})) w(true); refreshPictures(!d["hasImage"] || (d["hasHead"].isBool() && !d["hasHead"].b()), asGuest); });
  }; if (asGuest) launcher::guestAvatar(got); else launcher::getAvatar(got);
}
static void lookAgain() { // the website may have changed it since
  if (!e.ready || e.guest || !e.account || e.saving || e.saveTimer) return; int sent = e.edits, mine = e.loads;
  launcher::getAvatar([=](const Reply& r) { if (mine != e.loads || !r.ok || e.saving || !e.avatar || lookOf(r.data) == e.avatar) return; take(r.data, sent, [](bool took) { if (took) show(); }); });
}
namespace editor {
void wearBought(const Json& buying) { // straight from buying it: puts it on, unless it is already
  auto put = [buying](bool ok) { if (!ok || !e.avatar || !e.account) return; string id = buying["id"].text(); if (buying["kind"].s() == "bundle") { if (!packageWorn(id)) { wearPackage(buying, show); return; } } else if (!isWorn(id)) { wearById(id, show); return; } show(); }; if (e.ready) put(true); else e.waiting.push_back(put);
}
}
void avatarPages() {
  frame(); Page p; p.keeps = true; p.leave = [] { e.bits = nullptr; }; p.show = [](N page, const Json&) { for (auto& old : page->qa(".need-account")) old->remove(); if (!me) { N box = el("div"); accountNeeded(box.get(), T("Guests wear the guest look. Sign up to dress your own avatar.")); if (N first = box->first()) e.layout->append(first->take()); } else { show(); lookAgain(); } }; definePage("avatar", p); add(pageRoot("avatar"), el("h1", "page-title", T("Avatar")), e.layout);
}
