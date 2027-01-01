// Settings: the page itself and the account's panels (Account Info, Security).
#include "pages/settings.h"
#include "plat/sys.h"
using namespace ui;

struct Panel { string label; N node; PanelWant want; };
static std::map<string, Panel> panels; static string shown; static N nav, main_;
// 2017's own first, then ours under a heading.
static const char* const MENU[] = {"account", "security", "privacy", "notifications", "billing", "", "general", "theme", "storage", "about"};

N settingsPanel(const string& key, const string& label, PanelWant want) { N node = el("div", "settings-panel hidden"); panels[key] = {label, node, std::move(want)}; main_->append(node); return node; }
bool settingsShows(const string& key) { return showing("settings") && shown == key; }
void showSettings(const Json& params) {
  vector<Entry> entries; bool had = false, asked = false; string first;
  for (string key : MENU) {
    if (key.empty()) { Entry e; e.label = T("Radon Settings"); e.heading = true; entries.push_back(e); continue; }
    auto p = panels.find(key); if (p == panels.end() || (p->second.want.when && !p->second.want.when())) continue;
    Entry e; e.key = key; e.label = p->second.label; entries.push_back(e); if (first.empty()) first = key; had |= key == shown; asked |= key == params["panel"].s();
  }
  shown = asked ? params["panel"].s() : had ? shown : first;
  sideMenu(nav.get(), entries, shown, [](const string& key) { setParams(with({{"panel", key}})); loop::post([key] { showSettings(with({{"panel", key}})); if (N l = nav->q("[data-key=\"" + key + "\"]")) D->setFocus(l.get(), navByKeys()); byId("pages")->scrollTo(0, 0); }); });
  for (auto& p : panels) p.second.node->hide(p.first != shown);
  if (auto& show = panels[shown].want.show) show(params);
}
N settingsPart(Node* panel, const string& title, N head) { N box = el("div", "section-content"), h = el("h2", "", title); panel->append(add(el("section", "section"), head ? add(el("div", "container-header"), h, head) : h, box)); return box; }
N settingLine(Node* box, const string& name, N value, N action) { N row = add(el("div", "setting-row"), el("span", "setting-name", name), add(el("span", "setting-value"), value), add(el("span", "setting-action"), action)); box->append(row); return row; }
N greyText(const string& text) { return el("span", "text-secondary", text); }
N statusText(const string& id, const char* tag) { N n = el(tag, "status"); n->setId(id); n->attr("role", "status"); return n; }
N segments(const string& label, const vector<std::pair<string, string>>& picks, std::function<void(const string&)> pick) {
  N row = el("div", "segments"); row->attr("role", "group")->label(label); for (auto& p : picks) { N b = button(p.second, "segment", [pick, key = p.first] { pick(key); }); b->attr("data-key", p.first); row->append(b); } return row;
}
void pressed(Node* row, const string& key) { for (auto& b : row->kids) b->attr("aria-pressed", b->get("data-key") == key ? "true" : "false"); }
N slider(double min, double max, double step, const string& label, std::function<void(double)> change) {
  N n = el("input", "volume"); n->attr("type", "range")->attr("min", str(min))->attr("max", str(max))->attr("step", str(step)); n->label(label); auto timer = std::make_shared<int>(0);
  n->on(Ev::Input, [n = n.get(), timer, change](Event&) { if (*timer) return; N keep(n); *timer = loop::after(100, [keep, timer, change] { *timer = 0; change(toNumber(keep->value())); }); }); return n;
}

// --- a form in a dialog that stays open until the server says yes ---------------------------------

static N passwordInput(const string& label = "") { InputWant w; w.type = "password"; w.max = 200; w.label = label; return input(w); }
static N textInput(int max, const string& placeholder = "") { InputWant w; w.max = max; w.placeholder = placeholder; return input(w); }
struct FormField { string label; N input; };
struct FormWant {
  string title, yes, cls = "btn-primary"; vector<N> intro; vector<FormField> fields; N foot;
  bool secure = false; // also asks for the password, and for a code once the server wants one (2-step verification is on)
  std::function<string(const Json& proof, Got)> send; // -> what is wrong with it, "" when it was sent
  std::function<void(const Json&)> done;
};
static void formDialog(FormWant w) {
  struct Form { FormWant w; N password, code, yes, form; ErrorLine error; DialogRef dialog; }; auto f = std::make_shared<Form>(); f->form = el("form", "form"); for (auto& n : w.intro) f->form->append(n); for (auto& e : w.fields) f->form->append(field(e.label, e.input));
  if (w.secure) { f->password = passwordInput(); f->form->append(field(T("Password"), f->password)); } f->error = errorLine(); f->form->append(f->error.node); f->w = std::move(w); std::weak_ptr<Form> weak = f;
  Fn submit = [weak] {
    auto f = weak.lock(); if (!f || f->yes->disabled) return; Json proof = Json::object();
    if (f->password) { if (f->password->value().empty()) { f->error.say(T("Type your password."), f->password.get()); return; } proof.set("password", f->password->value()); }
    if (f->code) { string c = trim(f->code->value()); if (c.empty()) { f->error.say(T("Type a code."), f->code.get()); return; } proof.set("code", c); }
    f->yes->setDisabled(true);
    string wrong = f->w.send(proof, [f](const Reply& r) {
      f->yes->setDisabled(false); if (!f->dialog || !f->dialog->open()) return;
      if (r.ok && r.data["needCode"]) { // the first time the new field says it all
        f->error.say(f->code ? lang::server(r.data["error"].s()) : ""); if (f->code) { f->code->select(); return; }
        f->code = textInput(20); f->form->insertBefore(field(T("Code from your app, or a backup code"), f->code), f->error.node.get()); D->setFocus(f->code.get(), navByKeys()); return;
      }
      if (!r.ok) { f->error.say(r.say()); return; } auto done = f->w.done; Json data = r.data; closeDialog(); if (done) done(data);
    });
    if (!wrong.empty()) { f->yes->setDisabled(false); f->error.say(wrong); }
  };
  f->yes = button(f->w.yes, f->w.cls, submit); f->form->on(Ev::Submit, [submit](Event& e) { e.prevent(); submit(); });
  DialogWant d; d.title = f->w.title; d.body = f->form; d.buttons = {f->yes, button(T("Cancel"), "btn-secondary", closeDialog)}; d.foot = f->w.foot; d.onClose = [f] { loop::post([f] { f->dialog = nullptr; }); }; // f lives as long as its dialog
  f->dialog = openDialog(std::move(d));
}
static void copyWith(N node, const string& text) { launcher::copy(text); string label = node->textContent(); node->text(T("Copied")); loop::after(1500, [node, label] { node->text(label); }); }

// --- Account Info -------------------------------------------------------------------------------

static const char* const HIDDEN = "••••••••"; static N accountBox, securityPanel, serverSection, serverBox; static int asked;
static void drawAccount(Node* root, const Json& data); static void drawSecurity(Node* root, const Json& data);
static void renderAccount(const Json& fresh);
static vector<N> lineOf(const string& text) { return {el("p", "", text)}; }

static void saveServer() { // another server has its own accounts
  launcher::setServer(trim(serverBox->value()), [](const Reply& r) {
    if (!r.ok) { setStatus("server-status", r.say(), "error"); return; } serverBox->setValue(r.data.s()); refreshState(); setStatus("server-status", T("Saved."), "good"); findGames(); if (!me) return;
    launcher::currentAccount([](const Reply& now) { if (now.ok && !now.data.isNull()) return; me = Me(); updateIdentity(); setStatus("server-status", T("Saved. Log in to your account on this server."), "good"); });
  });
}
void renderAccountSettings() { renderAccount(Json()); }
static void renderAccount(const Json& fresh) { // when one of the two opens and when you sign in or out
  if (!accountBox) return; serverSection->hide(state["fixedServer"].b()); if (!settingsShows("account") && !settingsShows("security")) return; int mine = ++asked;
  if (!me || me.offline) {
    if (shown == "security") { showSettings(); return; } // gone from the menu
    if (!me) { accountBox->replace({add(el("section", "section"), el("h2", "", T("Account Info")), add(el("div", "section-content need-account"), el("p", "", T("You are playing as a guest.")), add(el("div", "button-row"), button(T("Sign Up"), "btn-green", [] { openSignIn("signup"); }), button(T("Log In"), "btn-secondary", [] { openSignIn("signin"); }))))}); return; }
    accountBox->clear(); settingLine(settingsPart(accountBox.get(), T("Account Info")).get(), T("Username"), words(me.name), button(T("Log Out"), "btn-secondary btn-sm", signOutHere)); accountBox->append(emptyState(T("The server can’t be reached right now."))); return;
  }
  N box = shown == "security" ? securityPanel : accountBox; if (box->kids.empty()) box->append(loadingState());
  auto draw = [mine, box](const Reply& r) {
    if (mine != asked || !me) return; box->clear();
    if (box == securityPanel) { if (r.ok && !r.data.isNull()) drawSecurity(box.get(), r.data); else box->append(emptyState(r.ok ? T("Your server doesn’t have this yet.") : r.say())); } else drawAccount(box.get(), r.ok ? r.data : Json());
  };
  if (!fresh.isNull()) draw(Reply::good(fresh)); else launcher::security(draw);
}

static void changeName(const Json& data) {
  double price = data["username"]["price"].n(), balance = data["username"]["balance"].n();
  if (balance < price) { DialogWant d; d.title = T("Change Username"); d.body = add(el("p"), fill(T("A new username costs {0}. You have {1}."), {priceNode(price, "inline"), priceNode(balance, "inline")})); d.buttons = {button(T("Get ROBUX"), "btn-green", [] { closeDialog(); go("robux", with({{"tab", "robux"}})); }), button(T("Cancel"), "btn-secondary", closeDialog)}; openDialog(std::move(d)); return; }
  N name = textInput(20), password = passwordInput(); FormWant f; f.title = T("Change Username"); f.yes = T("Buy"); f.cls = "btn-green"; f.intro = {add(el("p"), fill(T("A new username costs {0}."), {priceNode(price, "inline")}))}; f.fields = {{T("New username"), name}, {T("Password"), password}}; f.foot = el("p", "modal-foot", T("Your balance after this will be R$ {0}.", number(balance - price)));
  f.send = [name, password](const Json&, Got g) { string n = trim(name->value()); if (!nameFits(n)) return T(NAME_HELP); if (password->value().empty()) return T("Type your password."); launcher::changeUsername(n, password->value(), g); return string(); };
  f.done = [](const Json&) { launcher::currentAccount([](const Reply& r) { if (r.ok && r.data["account"].isObject()) me.name = r.data["account"]["name"].s(); store::set("lastName", me.name); feedback(T("You are {0} now.", me.name), true); updateIdentity(); }); }; formDialog(std::move(f));
}
static void changePassword() {
  N now = passwordInput(), next = passwordInput(), again = passwordInput(); FormWant f; f.title = T("Change Password"); f.yes = T("Update"); f.fields = {{T("Current password"), now}, {T("New password"), next}, {T("New password again"), again}};
  f.send = [=](const Json&, Got g) { if (now->value().empty() || next->value().empty()) return T("Type your current and new password."); if ((int)toUtf16(next->value()).size() < MIN_PASSWORD) return T("Pick a new password of at least {0} characters.", MIN_PASSWORD); if (next->value() != again->value()) return T("The new passwords don’t match."); launcher::changePassword(now->value(), next->value(), g); return string(); };
  f.done = [](const Json&) { feedback(T("Password changed. You were logged out everywhere else."), true); }; formDialog(std::move(f));
}

// --- linking Discord and Roblox ---------------------------------------------------------------------

static Json proofWith(Json more, const Json& proof) { more.merge(proof); return more; }
static void unlinkAccount(const string& provider, const string& username) {
  FormWant f; f.title = T("Unlink {0}", providerName(provider)); f.yes = T("Unlink"); f.secure = true; f.intro = lineOf(T("{0} will no longer be linked.", username));
  f.send = [provider](const Json& proof, Got g) { launcher::changeSecurity("account/unlink", proofWith(with({{"provider", provider}}), proof), g); return string(); }; f.done = [](const Json& fresh) { renderAccount(fresh); }; formDialog(std::move(f));
}
// Discord's or Roblox's page opened in the browser and ends with a question
// there. This looks now and then whether it was answered.
static void waitForLink(const string& provider) {
  string name = providerName(provider); auto timer = std::make_shared<int>(0); auto dialog = std::make_shared<std::weak_ptr<Dialog>>();
  Fn look = [=] { launcher::security([=](const Reply& r) { auto d = dialog->lock(); if (!d || !d->open() || !r.ok || !r.data["links"][provider]) return; closeDialog(); feedback(T("{0} is linked.", name), true); renderAccount(r.data); }); };
  DialogWant d; d.title = T("Link {0}", name); d.body = el("p", "", T("Say yes on {0}’s page in your browser, then come back.", name)); d.buttons = {button(T("Check"), "btn-primary", look), button(T("Cancel"), "btn-secondary", closeDialog)}; d.onClose = [timer] { loop::cancel(*timer); }; *dialog = openDialog(std::move(d));
  *timer = every(5000, [look] { if (launcher::mainWindow && !launcher::mainWindow->minimized()) look(); });
}
// Without Roblox's own sign-in: six words in your Roblox profile's About show that it is yours.
static void linkByProfile() {
  N name = textInput(20); FormWant f; f.title = T("Link Roblox"); f.yes = T("Next"); f.secure = true; f.fields = {{T("Your Roblox username"), name}};
  f.send = [name](const Json& proof, Got g) { string n = trim(name->value()); if (n.empty()) return T("Type your Roblox username."); launcher::changeSecurity("account/link", proofWith(with({{"provider", "roblox"}, {"username", n}}), proof), g); return string(); };
  f.done = [](const Json& step) {
    string page = starts(step["profileUrl"].s(), "https://www.roblox.com/") ? step["profileUrl"].s() : "https://www.roblox.com/", phrase = step["phrase"].s(); ErrorLine error = errorLine(); N check = button(T("Check"), "btn-primary"), copy = button(T("Copy"), "btn-secondary"); Node *c = check.get(), *k = copy.get();
    check->click([c, error] { c->setDisabled(true); N keep(c); launcher::changeSecurity("account/link/check", with({{"provider", "roblox"}}), [keep, error](const Reply& r) { keep->setDisabled(false); if (!keep->connected()) return; if (!r.ok) { error.say(r.say()); return; } closeDialog(); feedback(T("Roblox is linked. You can take the words out again."), true); renderAccount(r.data); }); });
    copy->click([k, phrase] { copyWith(N(k), phrase); }); DialogWant d; d.title = T("Link Roblox"); d.buttons = {check, copy};
    d.body = add(el("div"), add(el("p"), fill(T("Put these words in the About of {0} on Roblox, then come back."), {link([page] { launcher::openPage(page); }, "", step["username"].s())})), el("p", "link-phrase selectable", phrase), error.node); openDialog(std::move(d));
  }; formDialog(std::move(f));
}
static void linkAccount(const string& provider, const Json& data) {
  if (provider == "roblox" && !data["providers"]["roblox"]) { linkByProfile(); return; } FormWant f; f.title = T("Link {0}", providerName(provider)); f.yes = T("Next"); f.secure = true;
  f.send = [provider](const Json& proof, Got g) { launcher::changeSecurity("account/link", proofWith(with({{"provider", provider}}), proof), g); return string(); }; f.done = [provider](const Json&) { waitForLink(provider); }; formDialog(std::move(f));
}

static void drawAccount(Node* root, const Json& data) { // null from a server that doesn't have it yet
  N info = settingsPart(root, T("Account Info")); settingLine(info.get(), T("Username"), words(me.name), data.isNull() ? N() : iconButton("pencil", T("Change username"), "edit-button", [data] { changeName(data); }));
  settingLine(info.get(), T("Password"), words(HIDDEN), iconButton("pencil", T("Change password"), "edit-button", changePassword));
  if (data["username"]["previous"].size()) { vector<string> names; for (auto& n : data["username"]["previous"].items()) names.push_back(n.s()); settingLine(info.get(), T("Past usernames"), words(join(names, ", ")), N()); }
  if (!(panels.count("billing") && panels["billing"].want.when())) { N club = settingLine(info.get(), T("Builders Club"), greyText(T("None")), link({"robux", with({{"tab", "club"}})}, "btn btn-secondary btn-sm", T("See Plans"))); launcher::economy("GET", "membership", Json(), [club](const Reply& r) { if (!club->parent) return; if (!r.ok) club->remove(); else if (r.data["tier"]) club->q(".setting-value")->text(bcName(r.data["tier"].s())); }); }
  N personal = settingsPart(root, T("Personal")); InputWant w; w.rows = 4; w.max = 200; w.label = T("About you"); w.placeholder = T("Say something about yourself"); w.cls = "text-input"; N bio = input(w); bio->setDisabled(true);
  launcher::profile(me.id(), [bio](const Reply& r) { bio->setValue(r.ok ? r.data["bio"].s() : ""); bio->setDisabled(!r.ok); });
  add(personal, bio, add(el("div", "form-buttons"), button(T("Save"), "btn-secondary btn-sm", [b = bio.get()] { launcher::saveBio(b->value(), [](const Reply& r) { feedback(r.ok ? T("Saved.") : r.say(), r.ok); }); })));
  if (!data.isNull()) {
    N links = settingsPart(root, T("Linked Accounts"));
    for (string provider : {"discord", "roblox"}) {
      const Json& linked = data["links"][provider]; if (provider == "discord" && !linked && !data["providers"]["discord"]) { settingLine(links.get(), "Discord", greyText(T("Not available yet")), N()); continue; } string username = linked["username"].s();
      settingLine(links.get(), providerName(provider), linked ? words(username) : greyText(T("Not linked")), linked ? button(T("Unlink"), "btn-secondary btn-sm", [provider, username] { unlinkAccount(provider, username); }) : button(T("Link"), "btn-secondary btn-sm", [provider, data] { linkAccount(provider, data); }));
    }
  }
  root->append(add(el("p", "settings-out"), button(T("Log Out"), "btn-secondary", signOutHere)));
}

// --- Security: two-step verification --------------------------------------------------------------------

static void showCodes(const Json& codes) { // shown once, when they are made
  N list = el("ul", "backup-codes"); vector<string> all; for (auto& c : codes.items()) { all.push_back(c.s()); list->append(el("li", "selectable", c.s())); } N copy = button(T("Copy"), "btn-secondary"), save = button(T("Save"), "btn-secondary"); Node *c = copy.get(), *s = save.get();
  copy->click([c, all] { copyWith(N(c), join(all, "\n")); }); save->click([s, codes] { N keep(s); launcher::saveCodes(codes, [keep](const Reply& r) { if (!r.ok) feedback(r); else if (r.data["file"]) keep->text(T("Saved")); }); });
  DialogWant d; d.title = T("Backup Codes"); d.locked = true; d.body = add(el("div"), el("p", "", T("Keep these somewhere safe. Each one lets you in once if you lose your phone.")), list); d.buttons = {button(T("Done"), "btn-primary", closeDialog), copy, save}; openDialog(std::move(d)); // closed only by Done: they can't be seen again
}
static void redrawSecurity(const Json& fresh, const Json& codes) { renderAccount(fresh); if (codes.size()) showCodes(codes); }
static void reloadSecurity(const Json& codes) { launcher::security([codes](const Reply& r) { if (r.ok) redrawSecurity(r.data, codes); }); } // after a change that answers less than the whole state
static void scan(const Json& start) {
  N qr = el("img", "qr"); qr->attr("alt", T("QR code")); qr->src("data:image/svg+xml," + urlPart(start["qr"].s())); N code = textInput(7, "000000"); string secret = start["secret"].s(), spaced; for (size_t i = 0; i < secret.size(); i++) { if (i && i % 4 == 0) spaced += ' '; spaced += secret[i]; }
  FormWant f; f.title = T("Set Up Authenticator"); f.yes = T("Verify"); f.intro = {add(el("div", "setup-box"), el("p", "", T("Scan this with your authenticator app.")), qr, add(el("p", "text-secondary"), fill(T("Or type this key: {0}"), {el("code", "setup-key", spaced)})))}; f.fields = {{T("Code from the app"), code}};
  f.send = [code](const Json&, Got g) { string c = replaced(code->value(), " ", ""); if (c.size() != 6 || !allDigits(c)) return T("Type the 6 digits."); launcher::changeSecurity("account/2fa/enable", with({{"code", c}}), g); return string(); }; f.done = [](const Json& r) { reloadSecurity(r["backupCodes"]); }; formDialog(std::move(f));
}
static void setUpApp() { FormWant f; f.title = T("Set Up Authenticator"); f.yes = T("Next"); f.secure = true; f.send = [](const Json& proof, Got g) { launcher::changeSecurity("account/2fa/start", proof, g); return string(); }; f.done = scan; formDialog(std::move(f)); }
static void turnOffApp() {
  N password = passwordInput(), code = textInput(20); FormWant f; f.title = T("Turn Off Authenticator"); f.yes = T("Turn Off"); f.fields = {{T("Password"), password}, {T("Code from the app, or a backup code"), code}};
  f.send = [=](const Json&, Got g) { if (password->value().empty() || trim(code->value()).empty()) return T("Type your password and a code."); launcher::changeSecurity("account/2fa/disable", with({{"password", password->value()}, {"code", trim(code->value())}}), g); return string(); }; f.done = [](const Json&) { reloadSecurity(Json()); }; formDialog(std::move(f));
}
static void useProvider(const string& provider, bool on) {
  FormWant f; f.title = on ? T("Use {0}", providerName(provider)) : T("Turn Off {0}", providerName(provider)); f.yes = on ? T("Turn On") : T("Turn Off"); f.secure = true;
  f.send = [provider, on](const Json& proof, Got g) { launcher::changeSecurity("account/2fa/provider", proofWith(with({{"provider", provider}, {"on", on}}), proof), g); return string(); }; f.done = [](const Json& fresh) { redrawSecurity(fresh, fresh["backupCodes"]); }; formDialog(std::move(f));
}
static void newCodes() { FormWant f; f.title = T("New Backup Codes"); f.yes = T("Make Codes"); f.secure = true; f.intro = lineOf(T("Your old codes stop working.")); f.send = [](const Json& proof, Got g) { launcher::changeSecurity("account/2fa/backup", proof, g); return string(); }; f.done = [](const Json& r) { reloadSecurity(r["backupCodes"]); }; formDialog(std::move(f)); }
static void drawSecurity(Node* root, const Json& data) {
  const Json& two = data["twoStep"]; bool on = two["enabled"].b(); N box = settingsPart(root, T("2-Step Verification"));
  box->append(add(el("div", on ? "step-state on" : "step-state"), icon("shield"), add(el("div"), el("b", "", on ? T("On") : T("Off")), el("p", "text-secondary", on ? T("Logging in takes your password and a second step. In Studio, on phones and on Xbox, type a code right after your password.") : T("Protect your account with a second step when you log in.")))));
  settingLine(box.get(), T("Authenticator app"), greyText(two["totp"] ? T("On") : T("Authy, Google Authenticator or similar")), two["totp"] ? button(T("Turn Off"), "btn-secondary btn-sm", turnOffApp) : button(T("Set Up"), "btn-primary btn-sm", setUpApp));
  for (string provider : {"discord", "roblox"}) {
    const Json& linked = data["links"][provider]; bool used = two[provider].b(); if (!data["providers"][provider] && !used) continue; // only while the provider's own sign-in works here: that is what answers
    string what = used ? T("On") + (linked ? ", " + linked["username"].s() : "") : linked ? linked["username"].s() : T("Not linked");
    settingLine(box.get(), providerName(provider), greyText(what), linked || used ? button(used ? T("Turn Off") : T("Turn On"), "btn-secondary btn-sm", [provider, used] { useProvider(provider, !used); }) : link({"settings", with({{"panel", "account"}})}, "btn btn-secondary btn-sm", T("Link")));
  }
  if (on) settingLine(box.get(), T("Backup codes"), greyText(T("{0} left", two["backupLeft"].text())), button(T("New Codes"), "btn-secondary btn-sm", newCodes));
  settingLine(settingsPart(root, T("Password")).get(), T("Password"), words(HIDDEN), button(T("Change"), "btn-secondary btn-sm", changePassword));
}

void settingsPages() {
  nav = el("nav", "side-menu"); nav->label(T("Settings")); main_ = el("div", "side-main"); N layout = add(el("div", "side-layout"), nav, main_); Page p; p.keeps = true; p.show = [](N, const Json& params) { showSettings(params); }; definePage("settings", p); pageRoot("settings")->append(layout);
  N account = settingsPanel("account", T("Account Info"), {nullptr, [](const Json&) { renderAccountSettings(); }}); accountBox = el("div"); account->append(accountBox);
  securityPanel = settingsPanel("security", T("Security"), {[] { return me && !me.offline; }, [](const Json&) { renderAccountSettings(); }});
  // The server this launcher plays on; accounts belong to a server. Releases have theirs built in, so there is nothing to choose.
  N part = settingsPart(account.get(), T("Server")), form = el("form", "form"); serverSection = N(part->parent); InputWant w; w.placeholder = "https://play.example.com"; w.label = T("Server address"); serverBox = input(w); serverBox->setId("play-server"); N save = button(T("Save"), "btn-secondary"); save->attr("type", "submit");
  add(form, field(T("Address"), add(el("div", "input-group"), serverBox, save)), statusText("server-status", "p")); form->on(Ev::Submit, [](Event& e) { e.prevent(); saveServer(); }); part->append(form);
}
