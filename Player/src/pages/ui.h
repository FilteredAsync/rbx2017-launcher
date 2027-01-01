// The parts every page is made of, the same ones as the website's: icons,
// buttons, forms, dialogs, tabs, pagers, menus, game and item cards, people's
// pictures and ad slots. (The old launcher's ui.js; same names.)
#pragma once
#include "app/lang.h"
#include "app/launcher.h"
#include "app/pictures.h"
#include <deque>

namespace ui {
extern Document* D; // the window's
inline Node* body() { return D->body.get(); }
N byId(string_view id);
extern const string NET; // launcher-net://server/

// Where something leads: a page with what it is about, or anything else.
struct Go {
  string page; Json params = Json::object(); Fn fn;
  Go() {}
  Go(const char* p) : page(p) {}
  Go(const char* p, Json with) : page(p), params(std::move(with)) {}
  Go(const string& p, Json with) : page(p), params(std::move(with)) {}
  Go(Fn f) : fn(std::move(f)) {}
  template <class F, class = decltype(std::declval<F>()())> Go(F f) : fn(Fn(f)) {}
  explicit operator bool() const { return fn || !page.empty(); }
  void run() const;
};
inline Json with(std::initializer_list<Json::Entry> e) { return Json::object(e); }
inline Json gameParams(const Json& game) { return Json::object({{"game", game}}); }

N link(Go to, string_view cls = "", string_view text = {}); // a()
N icon(const string& name, string_view cls = "");
bool hasIcon(const string& name);
N button(string_view label, string_view cls, Fn click = nullptr);
N textButton(string_view label, Fn click, string_view cls = "");
N iconButton(const string& icon, string_view label, string_view cls, Fn click = nullptr);

// words and numbers
inline string number(double n) { return lang::number(n); }
string plural(double n, const char* one, const char* many);
string shortNumber(double n);          // 12K+
string whenText(const string& iso, bool longer = false); // the time today, else the day
string dayText(const string& iso, bool longMonth = false);
string megabytes(double bytes);
string mbText(double bytes);
string plainName(const string& name);  // without "[UPDATE]"
string tooOldText(const string& error);

// what the page says back
template <class... C> N emptyState(string_view text, const C&... more) { return add(el("div", "empty-state", text), more...); }
N loadingState();
void feedback(const string& text, bool good = false, double ms = 0); // the bar under the header; "": away
inline void feedback(const Reply& r) { feedback(r.say()); }

// dialogs
struct Dialog { N node, title, body, back; Fn onClose; bool locked = false; void close(); bool open() const; };
using DialogRef = std::shared_ptr<Dialog>;
struct DialogWant { string title; N body; vector<N> buttons; N foot; string cls; N focus; Fn onClose; bool locked = false; };
DialogRef openDialog(DialogWant want);
void closeDialog();
bool dismissDialog();   // Escape: -> one is open
Dialog* dialogOpen();
struct ConfirmWant { string title, text; N body; string yes, no, cls; N foot; bool wide = false; };
void confirmBox(ConfirmWant want, std::function<void(bool)> answer);
struct PromptWant { string title, label, value, yes, cls, type = "text", note, placeholder; int max = 100; bool longer = false; };
void promptBox(PromptWant want, std::function<void(bool given, const string& text)> answer);

// forms
N field(string_view label, N control, string_view note = {});
struct InputWant { string type = "text", value, placeholder, label, cls; int max = 0, rows = 0; };
N input(const InputWant& want = {});
struct Check { N wrap, box; };
Check checkLine(string_view label, bool checked);
N toggle(string_view label, bool on, std::function<void(bool on, Got)> save); // goes back when saving fails
void setToggle(Node* t, bool on);
bool toggled(Node* t);
N select(const vector<std::pair<string, string>>& options, const string& value, string_view label, std::function<void(const string&)> change = nullptr);
struct ErrorLine { N node; void say(const string& text, Node* box = nullptr, bool good = false) const; };
ErrorLine errorLine();

// games
N coverFor(const Json& game);
string thumbUrl(const Json& game, int size = 0);
N gameThumb(const Json& game, string_view cls = "");
struct Vote { int up = 0, down = 0; };
extern std::unordered_map<string, Vote> votes;
N voteBar(const string& placeId);
void paintBar(Node* bar);
void paintBars();
N gameCard(const Json& game, string_view line = {}); // line: instead of "12 Playing"
void paintPlayers(const Json& games);
N skeletonCards(int n);
N sectionHead(string_view title, Go more = {}, string_view moreText = {});
N scroller(const vector<N>& nodes, string_view cls = "");
N gameRow(string_view title, const vector<Json>& games, Go seeAll = {});
N gameGrid(const vector<Json>& games);

// tabs, side menus, pages
struct Entry { string key, label; double count = 0; bool heading = false; };
struct Tabs { N bar; std::map<string, N> panels, buttons; vector<string> keys; string current; std::function<void(const string&, N)> onShow; void select(const string& key); };
using TabsRef = std::shared_ptr<Tabs>;
TabsRef pageTabs(const vector<Entry>& entries, std::function<void(const string&, N)> onShow);
void sideMenu(Node* nav, const vector<Entry>& entries, const string& current, std::function<void(const string&)> pick);
N pager(int page, int pages, std::function<void(int)> go);

// menus under buttons
struct Row { string label; Go go; string cls; bool gone = false; };
N popover(N opener, std::function<void(N list)> fill, string_view cls = "");
bool closePopover();
Node* popoverOpen();
void menuRows(Node* list, const vector<Row>& rows);
N moreMenu(const vector<Row>& rows, string_view label = {});

// people
string presenceOf(const Json& person);
string presenceWord(const Json& person);
string avatarUrl(const Json& userId, int size = 150, bool head = false);
void newAvatar(const Json& userId); // their picture changed
int sizeFrom(const vector<int>& sizes, double pixels);
void whenSized(Node* box, std::function<void(double pixels)> choose);
N avatarPicture(const Json& userId, const string& name, string_view cls = "", bool whole = false);
N personPicture(const Json& person, string_view cls = "", bool whole = false);
string bcName(const string& tier);
N bcTag(const string& tier, bool little = false); // null without one; little: the sign alone
N clubSign(const string& key); // bc, tbc, obc: the helmet
N adminTag();
double scale(); // pixels per point

// R$
N rbxBadge(string_view size = "");
N badgePicture(const string& key);
N priceNode(const Json& price, string_view cls = "");
N robuxNode(double amount, string_view cls = "");
void findArt();

N adSlot(const string& size); // leaderboard, skyscraper, rectangle

// A game inside the window covers all of it: what is due on a clock waits
// until the game is gone, and is done then.
bool covered();
void cover(bool on);
int every(double ms, Fn work);

void dropped(const string& line); // a mistake in a page: in the log
}
