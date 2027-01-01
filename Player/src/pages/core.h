// The window's frame, the 2017 website's: the bar on top (back, search,
// notifications, R$, menu), the column of pages on the left, and the page
// between them. (The old launcher's core.js and app.js; same names.)
//
// How a page is made: a .cpp of its own in pages/, with a function
// void xxxPages() that calls definePage() and is named in startPages().
#pragma once
#include "pages/ui.h"

using ui::Go; using ui::with; using ui::gameParams;

// --- what every page knows -----------------------------------------------------------------
extern Json state;            // launcher::state(), every 5 s
struct Me { bool in = false, offline = false; string name; i64 userId = 0; bool admin = false; Json account; explicit operator bool() const { return in; } string id() const { return str((long long)userId); } };
extern Me me;
extern bool guest;
extern string screen;         // start, account or shell
extern Json robux;            // { balance, earn, history }, null: signed out or an older server
extern Json lastGames;        // the server's games, each with its servers
extern Json onlinePlayers;    // everyone in a game
extern Json friendData;       // { friends, incoming, outgoing }, null: not there yet

extern const string NAME_HELP;
bool nameFits(const string& name);  // 3 to 20 letters, digits, _
constexpr int MIN_PASSWORD = 6;
bool extras();                // Settings > General, Radon tabs: pages 2017 did not have
extern const string SITE;     // https://www.rbx2017.com
void openSite(const string& path); // in the browser
string serverAddress();
string hostOf(const string& url);

// --- pages ----------------------------------------------------------------------------------
struct Page {
  std::function<void(N root, const Json& params)> show; // draws it into root
  Fn update;                  // the game list or the people changed (every 15 s)
  Fn refresh;                 // every 15 s while it shows
  Fn leave;                   // another page takes over
  bool keeps = false;         // what it shows is made once and stays; others are made anew each time
  string needsAccount;        // text for guests instead of the page
  string tab = "?", left = "?"; // the header's tab and the column's entry it belongs to; "?": its own name
};
void definePage(const string& name, Page page);
void defaultTheme(); // Ctrl+Shift+T, so that a theme that hides too much locks nobody out
bool hasPage(const string& name);
struct Place { string name; Json params; float scroll = 0; bool ok() const { return !name.empty(); } };
extern Place current;
extern int visit;             // goes up with every page shown: answers for an earlier one are dropped
N pageRoot(const string& name);
bool showing(const string& name);
struct How { bool replace = false; bool focus = true; float scroll = 0; };
void go(const string& name, Json params = Json::object(), How how = {});
void openPlace(Place place, How how = {});
void redraw();                // the page again where it is
bool back();
void forgetPlaces();          // nothing to go back to
void setParams(Json params);  // what the page is about, without a step back of its own
void updatePage();            // tells the page that something it shows changed
void showScreen(const string& name);
void accountNeeded(Node* root, const string& text);

// --- the frame --------------------------------------------------------------------------------
void updateIdentity();
void showCounts(const Json& next); // { chat, messages, trades }
double counted(const string& what);
void renderLeftCol();
void renderHeaderAccount();
void refreshRobux();
void showRobux(const Json& next);
void setBalance(const Json& balance);
struct TaskWant { string action; Fn act; bool bad = false, done = false; bool bar = false; double share = -1; };
void task(const string& id, const string& text, TaskWant want = {}); // bottom right; text "": away
bool navByKeys();
void goBack();
void setStatus(const string& id, const string& text, const string& kind = "");

void refreshState();
void refreshCounts();
void loadNews();
vector<Json> shownNews();
void dismissNews(const Json& item);
N newsArticle(const Json& item);
void afterEntering();
std::vector<string> storedIds(const string& key);
void storeIds(const string& key, std::vector<string> ids);

// --- what the pages have for each other -----------------------------------------------------------
// signin.cpp
void openSignIn(const string& mode = "signin");
void leaveSignIn();
void signedIn(const Json& answer, Fn then = nullptr);
void playAsGuest();
void signOutHere();
void enterShell(Place place = {});
const char* providerName(const string& key); // Discord, Roblox
// games.cpp
bool loadingShown();
bool loadingStarted();
void hideLoading();
void findGames(Fn then = nullptr);
void updateGameViews();
bool gameOpen();              // a game runs
string lastPlayName();
void openLink();              // a share link waits
void openStudio();
void playFile();
void playGame(const Json& game, const Json& request = Json()); // request: { placeId } or { gameId } or { privateId }
N earnList(const Json& robux, bool big = false);
void joinPerson(const Json& person);
Json onlineGame(const Json& person); // the game of the list they are in
void copyShareLink(const Json& game, const string& server = "");
void startPlay(const Json& game, const Json& request);
Json gameById(const string& placeId); // from lastGames, null
bool playable(const Json& game);
Json onlineMatch(const Json& entry);  // the list's entry for a remembered or linked game
// Draws a part of a page again only when what it shows changed: the focus and
// how far its rows are scrolled stay.
struct Part { N box; string about = "-"; void draw(const Json& now, const std::function<void(N box)>& fill); };
// people.cpp
void refreshPeople(bool quiet);
bool isMe(const Json& person);
N personCard(const Json& person, const vector<N>& buttons = {}, const string& line = "");
void reportPlayer(const Json& person); // { userId, name, about }
// chat.cpp
namespace chatDock { void identity(); void friendsChanged(); void open(const Json& conversation); void openList(); void startWith(const Json& userId); }
// money.cpp, catalog.cpp
void buyItem(const Json& buying, Fn bought, bool quiet = false); // buying: { kind, id, price, name, from, note }
Json purchaseOf(const Json& item);
N copyRow(const Json& copy, Fn done, N name = N()); // a limited of yours, with its price
N itemCard(const Json& item);
void openItem(const Json& item);
N itemPicture(const Json& item, string_view cls = "");
// groups.cpp
N groupCard(const Json& group, const string& line = "");
// settings.cpp, general.cpp
void renderAccountSettings();
void loadAccountPrefs();
void optionsChanged();
// system.cpp
void showUpdate(const Json& status);
void showFiles();
bool getFirstFiles();         // false: a server address is missing
bool downloadingFiles();
void showWhatsNew(const string& version = "");
void paintHosting();
// music.cpp
void updateMusic();
void toggleMusic();
double musicVolume();
// moderation.cpp
bool moderationShown();
void showModeration(const Json& info);
void checkModeration();
// avatareditor.cpp
namespace editor { void wearBought(const Json& buying); }
void loadEditor(bool asGuest); // what is worn, and its picture when the server has none
void redrawAvatar();             // the game files have come
void rotateAvatar(float by);

void startPages(Window* window, const string& panel = ""); // panel: of the settings, where it goes at once // builds the frame and starts
void stopPages();
