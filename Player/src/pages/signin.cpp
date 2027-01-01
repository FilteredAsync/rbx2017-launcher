// Logging in, its second step, signing up and logging out. The window shows
// this on its own page; "Play as a guest" goes on without an account.
#include "pages/core.h"
using namespace ui;

static int approving = 0; // waiting for a yes on Discord or Roblox
static void stopApproving() { loop::cancel(approving); approving = 0; }
const char* providerName(const string& k) { return k == "discord" ? "Discord" : k == "roblox" ? "Roblox" : ""; }

static void signInForm(bool signup, const string& startError = "");
template <class... C> static void signInCard(const string& title, const C&... children) { byId("account-root")->replace({add(el("div", "auth-card"), el("h1", "", title), children...)}); }

void openSignIn(const string& mode) { closeDialog(); closePopover(); showScreen("account"); signInForm(mode == "signup"); }
void leaveSignIn() { if (!current.ok()) return; stopApproving(); showScreen("shell"); } // back to the pages, when there is one to go back to

// --- the second step: a code from the app, a backup code, or a yes from the linked account ---
struct Step { string challenge; vector<string> methods; };
static void showStep(const Step& step, const string& method);

static N codeForm(const Step& step, const string& method) {
  bool app = method != "backup"; N form = el("form", "form auth-form");
  InputWant w; w.max = app ? 7 : 20; w.label = app ? T("Code") : T("Backup code"); w.placeholder = app ? "000000" : ""; w.cls = app ? "code-input" : "code-input wide"; N box = input(w);
  ErrorLine error = errorLine(); N send = button(T("Verify"), "btn-green btn-block"); send->attr("type", "submit");
  add(form, el("p", "step-text", app ? T("Type the 6-digit code from your authenticator app.") : T("Type one of your backup codes. Each works once.")), box, error.node, send);
  Node *f = form.get(), *b = box.get(), *s = send.get(); string challenge = step.challenge;
  form->on(Ev::Submit, [=](Event& e) {
    e.prevent(); string code = trim(b->value()); if (code.empty()) { error.say(T("Type the code."), b); return; } if (s->disabled) return; s->setDisabled(true); N keep(f);
    launcher::verifySignIn(challenge, !app, code, [=](const Reply& r) {
      if (!keep->connected()) return; s->setDisabled(false);
      if (!r.ok) { b->select(); error.say(r.say(), b); return; }
      if (r.data["gone"]) signInForm(false, lang::server(r.data["error"].s())); else signedIn(with({{"account", r.data["account"]}}));
    });
  });
  // Six digits are the whole code: no need to press the button too.
  if (app) box->on(Ev::Input, [f, b](Event&) { string v = replaced(b->value(), " ", ""); if (v.size() == 6 && allDigits(v)) D->fire(f, Ev::Submit); });
  return form;
}
static N approval(const Step& step, const string& provider) {
  string label = providerName(provider), challenge = step.challenge; N box = el("div", "form auth-form"), said = el("p", "step-text", T("Say yes with the {0} account you linked.", label)); ErrorLine error = errorLine(); N open = button(T("Continue with {0}", label), "btn-primary btn-block");
  Node *b = box.get(), *o = open.get(), *t = said.get();
  auto poll = std::make_shared<std::function<void(int)>>(); std::weak_ptr<std::function<void(int)>> weak = poll;
  *poll = [b, challenge, weak](int tries) {
    auto again = weak.lock(); if (!again) return; N keep(b);
    approving = loop::after(2000, [keep, challenge, tries, again] {
      launcher::pollSignIn(challenge, [keep, tries, again](const Reply& r) {
        if (!keep->connected()) return;
        if (r.ok && r.data["account"]) signedIn(with({{"account", r.data["account"]}}));
        else if ((r.ok && r.data["gone"]) || tries > 300) signInForm(false, r.data["error"] ? lang::server(r.data["error"].s()) : T("That took too long. Log in again."));
        else (*again)(tries + 1);
      });
    });
  };
  open->click([=] {
    error.say(""); o->setDisabled(true); N keep(b);
    launcher::approveSignIn(challenge, provider, [=](const Reply& r) {
      if (!keep->connected()) return; o->setDisabled(false); if (!r.ok) { error.say(r.say()); return; } if (r.data["gone"]) { signInForm(false, lang::server(r.data["error"].s())); return; }
      t->text(T("Waiting for your answer on {0}, in your browser.", label)); o->text(T("Open {0} again", label)); if (!b->q(".loading-dots")) b->prepend(loadingState()); stopApproving(); (*poll)(0);
    });
  });
  return add(box, said, error.node, open);
}
static void showStep(const Step& step, const string& method) {
  stopApproving(); N others = el("ul", "step-others");
  for (auto& m : step.methods) if (m != method) others->append(add(el("li"), textButton(m == "totp" ? T("Use my authenticator app") : m == "backup" ? T("Use a backup code") : T("Use my {0} account", *providerName(m) ? string(providerName(m)) : m), [step, m] { showStep(step, m); })));
  others->append(add(el("li"), textButton(T("Log in as someone else"), [] { signInForm(false); })));
  signInCard(T("2-Step Verification"), *providerName(method) ? approval(step, method) : codeForm(step, method), others);
  N first = byId("account-root")->q("input"); if (!first) first = byId("account-root")->q(".btn"); if (first) first->focus();
}

static void signInForm(bool signup, const string& startError) {
  stopApproving(); N form = el("form", "form auth-form");
  auto text = [&](const string& label, const char* type, int max) { InputWant w; w.type = type; w.max = max; w.placeholder = w.label = label; N n = input(w); form->append(n); return n.get(); };
  Node* name = text(signup ? T("Username (don’t use your real name)") : T("Username"), "text", 20), *password = text(signup ? T("Password (at least {0} characters)", MIN_PASSWORD) : T("Password"), "password", 200);
  Node* again = signup ? text(T("Password again"), "password", 200) : nullptr; Node* by = signup ? text(T("Invited by (optional)"), "text", 21) : nullptr;
  if (!signup) name->setValue(store::get("lastName"));
  ErrorLine error = errorLine(); N send = button(signup ? T("Sign Up") : T("Log In"), signup ? "btn-block btn-green" : "btn-block btn-primary"); send->attr("type", "submit"); add(form, error.node, send);
  Node *s = send.get(), *f = form.get();
  form->on(Ev::Submit, [=](Event& e) {
    e.prevent(); if (s->disabled) return; error.say(""); string who = trim(name->value()), word = password->value();
    if (!nameFits(who)) { error.say(T(NAME_HELP), name); return; } if (word.empty()) { error.say(T("Type your password."), password); return; }
    if (signup && toUtf16(word).size() < MIN_PASSWORD) { error.say(T("Pick a password of at least {0} characters.", MIN_PASSWORD), password); return; }
    if (signup && again->value() != word) { error.say(T("The passwords don’t match."), again); return; }
    if (serverAddress().empty()) { error.say(T("Set your server address first (Change server).")); return; }
    s->setDisabled(true); s->text(signup ? T("Signing up…") : T("Logging in…")); N keep(f);
    launcher::signIn(with({{"name", who}, {"password", word}, {"mode", signup ? "signup" : "signin"}, {"invitedBy", by ? trim(by->value()) : ""}}), [=](const Reply& r) {
      if (!keep->connected()) return; s->setDisabled(false); s->text(signup ? T("Sign Up") : T("Log In")); if (!r.ok) { error.say(r.say()); return; }
      if (r.data["twoStep"]) { Step step; step.challenge = r.data["challenge"].s(); for (auto& m : r.data["methods"].items()) step.methods.push_back(m.s()); bool app = std::find(step.methods.begin(), step.methods.end(), "totp") != step.methods.end(); showStep(step, app || step.methods.empty() ? app ? "totp" : "backup" : step.methods[0]); return; }
      string made = r.data["created"] ? r.data["account"]["name"].s() : ""; signedIn(with({{"account", r.data["account"]}})); if (!made.empty()) feedback(T("Welcome, {0}!", made), true);
    });
  });
  N others = add(el("p", "auth-other"), signup ? T("Have an account?") : T("New here?"), " ", textButton(signup ? T("Log in") : T("Sign up"), [signup] { signInForm(!signup); }));
  N server = state["fixedServer"] ? N() : add(el("p", "auth-server"), el("span", "", serverAddress().empty() ? T("No server yet") : serverAddress()), " ", textButton(T("Change server"), [] { if (!me) { playAsGuest(); } go("settings", with({{"panel", "account"}})); }));
  signInCard(signup ? T("Sign Up") : T("Log In"), form, others, add(el("div", "auth-guest"), button(T("Play as a Guest"), "btn-secondary btn-block", [] { playAsGuest(); })), server);
  if (!startError.empty()) error.say(startError);
  (name->value().empty() ? name : password)->focus();
}

// --- in and out ---
// answer: { account, offline, moderation }
void signedIn(const Json& answer, Fn then) {
  stopApproving(); const Json& a = answer["account"]; me = Me{true, answer["offline"].b(), a["name"].s(), a["userId"].l(), a["admin"].b(), a}; guest = false; store::set("lastName", me.name); friendData = Json(); enterShell();
  if (answer.has("moderation")) showModeration(answer["moderation"]); else checkModeration();
  loadEditor(false); if (then) then();
}
void playAsGuest() { me = Me(); guest = true; friendData = Json(); enterShell(); loadEditor(true); }

void signOutHere() {
  launcher::signOut([](const Reply&) { me = Me(); guest = false; friendData = Json(); forgetPlaces(); showModeration(Json()); updateIdentity(); openSignIn("signin"); });
}
void signinPages() {}
