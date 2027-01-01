// Settings: Privacy, Notifications and Billing, which the server keeps with the
// account (hidden on a server without them), and General, the launcher's own switches.
#include "app/program.h"
#include "pages/settings.h"
using namespace ui;

static Json prefs; static string prefsOf; // { privacy, notices, language } and whose; null: signed out, or a server without them
static bool hasPrefs() { return me && !me.offline && !prefs.isNull() && prefsOf == me.id(); }
static void useLanguage(const string& code) { if (code == lang::chosen()) return; if (code.empty()) store::remove("rbx2017.language"); else store::set("rbx2017.language", code); string problem; app::setOptions(with({{"language", code}}), problem); program::startAgain("general"); }
static void readPrefs(Fn then) {
  string id = me && !me.offline ? me.id() : ""; if (id.empty()) { prefs = Json(); prefsOf = ""; return; }
  launcher::accountSettings(Json(), [id, then](const Reply& r) {
    if (!me || me.id() != id || !r.ok) return; bool had = !prefs.isNull(); prefs = r.data; prefsOf = id;
    string code = prefs["language"].s(); if (!code.empty() && code != lang::chosen()) for (auto& l : lang::all()) if (code == l.code) { useLanguage(code); return; } // picked on the website, or on another PC
    if (had != !prefs.isNull() && showing("settings")) showSettings(); if (then) then();
  });
}
void loadAccountPrefs() { readPrefs(nullptr); }
static void savePrefs(const Json& change, Got g) { launcher::accountSettings(change, [g](const Reply& r) { if (r.ok) prefs = r.data; g(r); }); }

// --- Privacy, Notifications ---------------------------------------------------------------------------

static std::map<string, N> privacyPicks, noticeSwitches;
static void drawPrivacy() { for (auto& p : privacyPicks) { string v = prefs["privacy"][p.first].s(); p.second->closest(".setting-row")->hide(v.empty()); if (!v.empty() && !p.second->focused()) p.second->setValue(v); } }
static void drawNotices() { for (auto& p : noticeSwitches) { const Json& v = prefs["notices"][p.first]; p.second->closest(".setting-row")->hide(!v.isBool()); setToggle(p.second.get(), v.b()); } }
static void accountPanels() {
  N panel = settingsPanel("privacy", T("Privacy"), {hasPrefs, [](const Json&) { drawPrivacy(); readPrefs(drawPrivacy); }});
  struct Line { const char* key; const char* question; }; struct Group { const char* title; vector<Line> lines; }; // only friends chat
  for (auto& g : {Group{"Contact Settings", {{"message", "Who can message me?"}, {"chat", "Who can chat with me?"}}}, Group{"Other Settings", {{"join", "Who can follow me into games?"}, {"trade", "Who can trade with me?"}, {"inventory", "Who can see my inventory?"}}}}) {
    N box = settingsPart(panel.get(), T(g.title)); for (auto& l : g.lines) {
      string key = l.key; vector<std::pair<string, string>> who = {{"everyone", T("Everyone")}, {"friends", T("Friends")}, {"nobody", T("No one")}}; if (key == "chat") who.erase(who.begin());
      N pick = select(who, "friends", T(l.question), [key](const string& v) { savePrefs(with({{"privacy", with({{key, v}})}}), [](const Reply& r) { if (!r.ok) feedback(r); drawPrivacy(); }); }); privacyPicks[key] = pick; settingLine(box.get(), T(l.question), N(), pick)->addClass("wide");
    }
  }
  N notices = settingsPanel("notifications", T("Notifications"), {hasPrefs, [](const Json&) { drawNotices(); readPrefs(drawNotices); }}), box = settingsPart(notices.get(), T("Notify me about"));
  for (auto& l : {Line{"messages", "Messages and chat"}, Line{"friends", "Friend requests"}, Line{"trades", "Trades"}, Line{"groups", "Groups"}}) { string key = l.key; N t = toggle(T(l.question), true, [key](bool on, Got g) { savePrefs(with({{"notices", with({{key, on}})}}), g); }); noticeSwitches[key] = t; settingLine(box.get(), T(l.question), N(), t)->addClass("wide"); }
}

// --- Billing --------------------------------------------------------------------------------------------

static N billing;
static void drawBilling() {
  if (billing->kids.empty()) billing->append(loadingState());
  launcher::economy("GET", "membership", Json(), [](const Reply& r) {
    if (!settingsShows("billing")) return; billing->clear(); N club = settingsPart(billing.get(), T("Membership"));
    if (r.ok) {
      string tier = r.data["tier"].s(); settingLine(club.get(), T("Current membership"), words(tier.empty() ? T("None") : bcName(tier)), link({"robux", with({{"tab", "club"}})}, "btn btn-secondary btn-sm", tier.empty() ? T("See Plans") : T("Change")));
      if (!tier.empty()) { bool on = r.data["autoRenew"].b(); settingLine(club.get(), on ? T("Renews on") : T("Ends on"), words(dayText(r.data["until"].s())), N()); settingLine(club.get(), T("Renew every 30 days"), N(), toggle(T("Renew every 30 days"), on, [](bool on, Got g) { launcher::economy("POST", "membership/renew", with({{"on", on}}), [g](const Reply& r) { g(r); if (r.ok) drawBilling(); }); }))->addClass("wide"); }
    } else club->append(emptyState(r.say()));
    settingLine(settingsPart(billing.get(), T("Balance")).get(), T("My balance"), robux.isNull() ? greyText("-") : priceNode(robux["balance"], "inline"), link({"robux", with({{"tab", "transactions"}})}, "btn btn-secondary btn-sm", T("Transactions")));
  });
}

// --- General ----------------------------------------------------------------------------------------------

N generalPanel; static std::map<string, N> optionNodes;
static void drawGeneral() {
  const Json& o = state["options"]; if (!o.isObject()) return;
  for (auto& p : optionNodes) if (p.second->hasClass("toggle")) setToggle(p.second.get(), o[p.first].b()); else if (!p.second->focused()) p.second->setValue(o[p.first].text());
}
static void setOption(const string& name, const Json& value, Got g) { launcher::setOptions(with({{name, value}}), [g](const Reply& r) { if (r.ok) { state.set("options", r.data); optionsChanged(); } if (g) g(r); drawGeneral(); }); }
struct Choice { Json value; string label; };
static void optionLine(Node* box, const string& name, const string& label, const string& note = "", const vector<Choice>& choices = {}) {
  N node; if (choices.empty()) node = toggle(label, false, [name](bool on, Got g) { setOption(name, on, g); });
  else { vector<std::pair<string, string>> list; for (auto& c : choices) list.push_back({c.value.text(), c.label}); node = select(list, "", label, [name, choices](const string& v) { for (auto& c : choices) if (c.value.text() == v) setOption(name, c.value, [](const Reply& r) { if (!r.ok) feedback(r); }); }); }
  optionNodes[name] = node; settingLine(box, label, note.empty() ? N() : greyText(note), node)->addClass("wide");
}
void optionsChanged() { if (!D) return; if (state["options"]["extras"].b()) D->root->attr("data-extras"); else D->root->unattr("data-extras"); } // Radon tabs show or hide by themselves (style.css, .radon-only)
void generalPages() {
  accountPanels(); billing = settingsPanel("billing", T("Billing"), {hasPrefs, [](const Json&) { drawBilling(); }});
  generalPanel = settingsPanel("general", T("General"), {nullptr, [](const Json&) { drawGeneral(); }}); N box = settingsPart(generalPanel.get(), T("General"));
  optionLine(box.get(), "extras", T("Radon tabs"), T("Pages and tabs Roblox did not have in 2017, in purple.")); optionLine(box.get(), "messageNotices", T("Message notifications"));
  vector<std::pair<string, string>> languages = {{"", T("Same as this PC")}}; for (auto& l : lang::all()) languages.push_back({l.code, l.name}); // the account remembers the choice too
  settingLine(box.get(), T("Language"), N(), select(languages, lang::chosen(), T("Language"), [](const string& code) { if (!hasPrefs()) { useLanguage(code); return; } savePrefs(with({{"language", code}}), [code](const Reply&) { useLanguage(code); }); }))->addClass("wide");
  optionLine(box.get(), "loadingWindow", T("Loading window"), "", {{"launcher", T("In the launcher")}, {"window", T("Separate window")}});
  optionLine(box.get(), "cacheGB", T("Game downloads"), "", {{"auto", T("Automatic")}, {1, "1 GB"}, {2, "2 GB"}, {5, "5 GB"}, {10, "10 GB"}, {"none", T("No limit")}});
  optionLine(box.get(), "sendLogs", T("Send logs"), T("Launcher and game logs go to the server after a game. They are deleted after 2 hours."));
}
