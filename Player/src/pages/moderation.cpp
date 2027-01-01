// Warnings, bans and locks. They come with the presence reports and the
// server's answers; the window also asks now and then, and after a game
// refused you. A warning is a dialog to say yes to; a ban takes the whole
// window: what happened, until when, and how to appeal.
#include "pages/core.h"
using namespace ui;

static Json moderation; static std::weak_ptr<Dialog> warning;
bool moderationShown() { return !moderation.isNull(); }
static string banLength(double ms) { double hours = std::max(1., round(ms / 3600000)); return hours < 36 ? plural(hours, "hour", "hours") : plural(round(hours / 24), "day", "days"); } // how long a ban was given for, or has left
static double untilOf(const Json& b) { return b["until"] ? (double)parseIso(b["until"].s()) : 0; }
static bool isOver(const Json& b) { return (b["active"].isBool() && !b["active"].b()) || (b["until"] && untilOf(b) <= (double)nowMs()); }
void checkModeration() { if (!me || me.offline) return; launcher::currentAccount([](const Reply& r) { if (r.ok && r.data["account"] && !r.data["offline"]) showModeration(r.data["moderation"]); }); }

static N facts(const Json& b) {
  N list = el("dl", "notice-facts"); auto fact = [&](const string& name, const string& v, const char* cls = "") { if (!v.empty()) list->append(add(el("div"), el("dt", "", name), el("dd", cls, v))); };
  fact(T("Reviewed"), whenText(b["at"].s(), true)); fact(T("Reason"), b["reason"].s()); fact(T("Moderator note"), b["note"].s()); fact(T("Offending item"), b["text"].s(), "notice-item");
  if (b["type"].s() == "ban" && !(b["locked"] && !b["until"])) fact(T("Ends"), !b["until"] ? T("Never") : isOver(b) ? dayText(b["until"].s(), true) : T("{0} ({1} left)", dayText(b["until"].s(), true), banLength(untilOf(b) - (double)nowMs()))); return list;
}
struct Agreement { Check line; N yes; };
static Agreement agreement(const string& label) { // "I will follow the rules", then the button that says so to the server
  Agreement a; a.line = checkLine(T("I will follow the rules"), false); a.yes = button(label, "btn-green"); a.yes->setDisabled(true); Node* y = a.yes.get(); a.line.box->on(Ev::Change, [y, b = a.line.box.get()](Event&) { y->setDisabled(!b->checked); });
  a.yes->click([y] { y->setDisabled(true); N keep(y); launcher::acknowledge([keep](const Reply& r) { if (!r.ok) { keep->setDisabled(false); feedback(r); return; } showModeration(r.data["moderation"]); if (moderation.isNull()) redraw(); }); }); return a;
}
static N appealBox(const Json& b) {
  N box = add(el("section", b["type"].s() == "ban" ? "form notice-appeal section-content" : "form notice-appeal"), el("h2", "", T("Appeal"))); const Json& past = b["appeal"]; string s = past["status"].s();
  if (past) add(box, add(el("div", "appeal-head"), el("b", "", s == "open" ? T("Waiting for an answer") : s == "accepted" ? T("Accepted") : s == "denied" ? T("Denied") : s), el("span", "text-secondary", whenText(past["at"].s(), true))), el("p", "about-text", past["text"].s()), past["answer"] ? add(el("blockquote", "appeal-answer"), el("b", "", T("Answer")), el("p", "about-text", past["answer"].s())) : N());
  if (b["canAppeal"]) {
    InputWant w; w.rows = 5; w.max = 1000; N text = input(w), send = button(T("Send Appeal"), "btn-primary"); string id = b["id"].text(); Node *t = text.get(), *y = send.get();
    send->click([=] { if (toUtf16(trim(t->value())).size() < 10) { feedback(T("Write a little more first.")); t->focus(); return; } y->setDisabled(true); N keep(y); launcher::appeal(id, t->value(), [keep](const Reply& r) { keep->setDisabled(false); if (!r.ok) { feedback(r); return; } feedback(T("Appeal sent."), true); if (r.data["moderation"]) showModeration(r.data["moderation"]); else checkModeration(); }); });
    add(box, field(T("Why should this change?"), text), add(el("div", "form-buttons"), send));
  }
  if (b["discord"]) { string to = b["discord"].s(); box->append(add(el("p", "appeal-discord"), button(T("Appeal on Discord"), "btn-secondary btn-sm", [to] { if (!launcher::openPage(to)) feedback("That link cannot be opened."); }))); } return box;
}
static void hideBan() { N b = byId("ban"); b->hide(); b->clear(); }
static void warn() {
  hideBan(); Agreement a = agreement(T("Continue")); Json b = moderation; N appeal = el("div"); if (b["appeal"]) appeal->append(appealBox(b)); else if (b["canAppeal"]) appeal->append(textButton(T("Appeal this warning"), [b, n = appeal.get()] { N keep(n); loop::post([b, keep] { keep->replace({appealBox(b)}); if (N t = keep->q("textarea")) t->focus(); }); }));
  DialogWant d; d.title = T("Warning"); d.cls = "wide"; d.locked = true; d.body = add(el("div"), el("p", "", T("Something on your account broke the rules, {0}.", me.name)), facts(b), a.line.wrap, appeal); d.buttons = {a.yes}; d.focus = a.line.box; warning = openDialog(std::move(d));
}
static void drawBan() {
  closeDialog(); closePopover(); const Json& b = moderation; bool locked = b["locked"].b();
  N card = add(el("section", "section-content notice"), el("h1", "", locked ? T("Your account is locked") : b["until"] ? T("Banned for {0}", banLength(untilOf(b) - (double)parseIso(b["at"].s()))) : T("Banned")), locked ? N() : el("p", "", T("Your account broke the rules, {0}.", me.name)), facts(b));
  if (isOver(b)) { Agreement a = agreement(T("Reactivate My Account")); add(card, a.line.wrap, a.yes); } N brand = add(el("div", "brand"), el("span", "brand-logo"), el("span", "brand-name", "Radon")), box = byId("ban");
  box->replace({add(el("div", "notice-page"), brand, card, appealBox(b), add(el("p", "notice-out"), button(T("Log Out"), "btn-secondary btn-sm", [] { signOutHere(); })))}); box->hide(false); auto can = D->focusable(box.get()); if (!can.empty()) D->setFocus(can[0], navByKeys());
}
void showModeration(const Json& next) {
  Json now = me && next.isObject() ? next : Json(); if (now == moderation) return; moderation = now; if (moderation.isNull()) { hideBan(); if (auto w = warning.lock()) w->close(); return; } if (moderation["type"].s() == "ban") drawBan(); else warn();
}
void moderationPages() { app::moderation.listen([](const Json& m) { showModeration(m); }); every(300000, checkModeration); }
