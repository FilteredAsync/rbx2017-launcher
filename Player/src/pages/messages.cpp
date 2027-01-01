// Messages: Inbox, Sent, News and Archive, reading one and writing one.
#include "pages/core.h"
using namespace ui;

static N mailRoot; static string folder; static int pageNo = 1;
static void listMail();
static void writeMail(const string& to = "", const string& subject = "", const Json& replyTo = Json()) {
  auto box = [](int max, const string& value, int rows = 0) { InputWant w; w.max = max; w.value = value; w.rows = rows; return input(w); }; N toBox = box(20, to), subjectBox = box(64, subject), bodyBox = box(1000, "", 9), send = el("button", "btn btn-primary", T("Send")); Node *t = toBox.get(), *s = subjectBox.get(), *b = bodyBox.get(), *go_ = send.get();
  N form = add(el("form", "section-content form message-write"), el("h2", "", replyTo ? T("Reply") : T("New Message")), field(T("To"), toBox), field(T("Subject"), subjectBox), field(T("Message"), bodyBox), add(el("div", "form-buttons"), button(T("Cancel"), "btn-secondary", [] { if (!(current.params.has("to") && back())) listMail(); }), send));
  form->on(Ev::Submit, [=](Event& e) { e.prevent(); if (go_->disabled) return; go_->setDisabled(true); N keep(go_); launcher::talk("POST", "messages", with({{"to", trim(t->value())}, {"subject", s->value()}, {"body", b->value()}, {"replyTo", replyTo}}), [keep](const Reply& r) { keep->setDisabled(false); if (!r.ok) { feedback(r); return; } feedback(T("Message sent."), true); How h; h.replace = true; if (showing("messages")) go("messages", with({{"folder", "sent"}}), h); }); });
  mailRoot->replace({form}); (to.empty() ? toBox : bodyBox)->focus();
}
static void openMail(const Json& id) {
  int at = visit; mailRoot->replace({loadingState()});
  launcher::talk("GET", "messages/" + id.text(), Json(), [at](const Reply& r) {
    if (at != visit) return; if (!r.ok) { feedback(r); listMail(); return; } if (r.data["counts"]) showCounts(r.data["counts"]); Json m = r.data["message"]; bool mine = m["mine"].b(), archived = m["archived"].b(); Json other = mine ? m["to"] : m["from"]; string name = other["name"].s();
    auto list = [] { How h; h.replace = true; go("messages", with({{"folder", folder}}), h); }; N tools = add(el("div", "message-tools"), button(T("Go Back"), "btn-secondary btn-sm", list));
    if (!mine) {
      string about = m["subject"].s(); if (!starts(about, "RE: ")) about = "RE: " + about; Json id = m["id"]; if (other["userId"].n()) tools->append(button(T("Reply"), "btn-secondary btn-sm", [=] { writeMail(name, about, id); }));
      tools->append(button(archived ? T("Move to Inbox") : T("Archive"), "btn-secondary btn-sm", [=] { launcher::talk("POST", "messages/" + id.text() + "/archive", with({{"archived", !archived}}), [list](const Reply& r) { if (r.ok) list(); else feedback(r); }); }));
    }
    N who = other["userId"].n() ? link({"profile", with({{"id", other["userId"].text()}})}, "text-link", name) : el("b", "", name);
    mailRoot->replace({add(el("article", "section-content message-full"), tools, el("h2", "", m["subject"].s()), add(el("div", "message-from"), avatarPicture(other["userId"], name), add(el("div"), fill(mine ? T("To {0}") : "{0}", {who}), el("div", "text-secondary", whenText(m["at"].s(), true)))), el("div", "message-body", m["body"].s()))});
  });
}
static void listMail() {
  int at = visit; mailRoot->replace({loadingState()});
  if (folder == "news") { launcher::announcements([at](const Reply& r) { if (at != visit) return; const Json& all = r.data["announcements"]; if (!all.size()) { mailRoot->replace({emptyState(r.ok ? T("No news.") : r.say())}); return; } N box = el("div", "section-content"); for (auto& i : all.items()) box->append(newsArticle(i)); mailRoot->replace({box}); }); return; }
  launcher::talk("GET", "messages?folder=" + folder + "&page=" + str(pageNo), Json(), [at](const Reply& r) {
    if (at != visit) return; if (!r.ok) { mailRoot->replace({emptyState(r.say())}); return; } if (r.data["counts"]) showCounts(r.data["counts"]); const Json& all = r.data["messages"];
    if (!all.size()) { mailRoot->replace({emptyState(folder == "sent" ? T("Nothing sent yet.") : folder == "archive" ? T("Nothing archived.") : T("No messages."))}); return; }
    N table = el("div", "section-content message-list"); struct Picked { vector<std::pair<N, string>> boxes; N move; void look() { bool any = false; for (auto& b : boxes) any |= b.first->checked; move->setDisabled(!any); } }; auto p = std::make_shared<Picked>(); std::weak_ptr<Picked> weak = p; bool can = folder != "sent";
    if (can) {
      bool archived = folder != "archive"; p->move = button(archived ? T("Archive") : T("Move to Inbox"), "btn-secondary btn-xs"); p->move->setDisabled(true);
      p->move->click([p, archived] { auto left = std::make_shared<int>(0); for (auto& b : p->boxes) if (b.first->checked) ++*left; for (auto& b : p->boxes) if (b.first->checked) launcher::talk("POST", "messages/" + b.second + "/archive", with({{"archived", archived}}), [left](const Reply& r) { if (!r.ok) feedback(r); if (!--*left && showing("messages")) listMail(); }); });
      Check all = checkLine("", false); all.box->label(T("Choose all")); all.box->on(Ev::Change, [weak, b = all.box.get()](Event&) { if (auto p = weak.lock()) { for (auto& x : p->boxes) x.first->setChecked(b->checked); p->look(); } }); table->append(add(el("div", "message-tools"), all.wrap, p->move));
    }
    for (auto& m : all.items()) {
      bool mine = m["mine"].b(); const Json& other = mine ? m["to"] : m["from"]; N row = el("div", m["read"] ? "message-row" : "message-row unread"); string id = m["id"].text();
      if (can) { Check tick = checkLine("", false); tick.box->label(T("Choose “{0}”", m["subject"].s())); tick.box->on(Ev::Change, [weak](Event&) { if (auto p = weak.lock()) p->look(); }); p->boxes.push_back({tick.box, id}); row->append(tick.wrap); }
      N opener = el("button", "message-open"); opener->attr("type", "button"); Json mid = m["id"]; opener->click([mid] { go("messages", with({{"folder", folder}, {"read", mid}})); });
      add(opener, avatarPicture(other["userId"], other["name"].s()), add(el("span", "message-words"), el("span", "message-who", mine ? T("To {0}", other["name"].s()) : other["name"].s()), add(el("span", "message-line"), el("b", "", m["subject"].s()), el("span", "message-preview", " " + cutText(m["body"].s(), 160)))), el("span", "message-when", whenText(m["at"].s()))); table->append(add(row, opener));
    }
    mailRoot->replace({table}); int last = r.data["pages"].i(1); if (last > 1) mailRoot->append(pager(r.data["page"].i(1), last, [](int to) { How h; h.replace = true; go("messages", with({{"folder", folder}, {"page", to}}), h); }));
  });
}
void messagesPages() {
  Page p; p.tab = ""; p.needsAccount = "Sign up to send and get messages.";
  p.show = [](N root, const Json& q) {
    folder = q["folder"].s("inbox"); pageNo = q["page"].i(1); N tabs = el("nav", "rbx-tabs"); struct F { const char *key, *label; };
    for (auto& f : {F{"inbox", "Inbox"}, F{"sent", "Sent"}, F{"news", "News"}, F{"archive", "Archive"}}) { string key = f.key; N t = button(T(f.label), "rbx-tab", [key] { go("messages", with({{"folder", key}})); }); t->removeClass("btn"); t->attr("aria-selected", key == folder && !q["to"] ? "true" : "false"); tabs->append(t); }
    mailRoot = el("div"); root->replace({add(el("div", "page-head"), el("h1", "", T("Messages")), button(T("Compose"), "btn-primary btn-sm", [] { writeMail(); })), tabs, mailRoot}); if (q.has("to")) writeMail(q["to"].s()); else if (q["read"]) openMail(q["read"]); else listMail();
  };
  definePage("messages", p);
}
