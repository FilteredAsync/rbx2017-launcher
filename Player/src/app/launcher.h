// What the pages ask the program for. The names are the ones the old
// launcher's pages had (preload.js), so a page reads the same in both.
// Every Got is called later, on the window's thread.
#pragma once
#include "app/api.h"
class Window;

namespace launcher {
Json state();   // root, version, play, options, installMode, musicStamp, update, ...

// who you are
void currentAccount(Got);   // null, or { account, offline, moderation }
void signIn(const Json& options, Got);
void verifySignIn(const string& challenge, bool backup, const string& code, Got);
void approveSignIn(const string& challenge, const string& provider, Got);
void pollSignIn(const string& challenge, Got);
void signOut(Got);
void changePassword(const string& current, const string& password, Got);
void security(Got);
void changeSecurity(const string& route, const Json& body, Got);
void changeUsername(const string& name, const string& password, Got);
void saveCodes(const Json& codes, Got);
void accountSettings(const Json& change, Got); // null: only reads
// The game settings the website can change, too: the newest change counts.
void gameSettingsChanged(long long revision);  // somebody changed them: the server said so; -1: look
void gameSettingPicked(const Json& change);    // here, or in the game's own menu
void accountGame(const Json& change, Got);
bool openPage(const string& address);          // https, in the browser

// games
void games(Got);            // -> a list
void gamePage(const string& placeId, Got);
void buyGame(const string& placeId, double price, Got);
void vote(const string& placeId, int vote, Got);
void favorite(const string& placeId, bool on, Got);
void homeGames(Got);
void gameVotes(const vector<string>& placeIds, Got);
void myGames(Got);
void showGames(const vector<string>& placeIds, Got);
void warmGame(const string& placeId);
void privateServers(const string& placeId, Got);
void createPrivateServer(const string& placeId, const string& name, Got);
void redeemPrivateCode(const string& code, Got);
void privateServerAction(const string& id, const string& verb, const Json& body, Got);

// things and R$
void robux(Got);
void economy(const string& method, const string& route, const Json& body, Got);
void browseCatalog(const Json& wanted, Got);
void itemInfo(const string& id, Got);
void catalog(const Json& options, Got);
void bundle(const string& id, Got);
void item(const string& id, Got);
void buy(const Json& options, Got);
void inventory(const string& userId, const string& category, Got);
void getAvatar(Got);
void saveAvatar(const Json& body, Got);
void copyAvatar(Got);
void guestAvatar(Got);
void uploadAvatarImage(const Bytes& png, bool guest, bool head, Got);
void outfits(Got);
void saveOutfit(const Json& body, Got);
void outfitAction(const string& id, const string& verb, const Json& body, Got);

// people
void onlinePlayers(Got);
void friends(Got);
void friendAction(const string& verb, const Json& body, Got);
void people(const string& search, Got);
void profile(const string& userId, Got);
void saveBio(const string& bio, Got);
void following(Got);
void setFollow(const string& userId, bool on, Got);
void reportPlayer(const Json& body, Got);
void setBlock(const string& userId, bool on, Got);
void talk(const string& method, const string& route, const Json& body, Got);
void groups(const string& method, const string& route, const Json& body, Got);
void groupEmblem(const string& groupId, const Bytes& picture, Got);
void acknowledge(Got);
void appeal(const string& id, const string& text, Got);
void announcements(Got);    // { announcements, serverReached }
void ad(const string& size, Got);
void adSeen(const string& id);
void adClicked(const string& id);

Json changelog();

// playing (src/game)
void join(const Json& want, Got);   // { request: { placeId | gameId, address | privateId }, game: { name, placeId }, guest }
void stopClient();                  // ends the game, or the wait for one
void pickPlay(const string& id);    // an answer to the view's question
void playOffline(Got);              // a place file, on a server on this PC
void openStudio(Got);
Json takeLink();                    // a share link the program was opened with; once
void checkServerMoved(Got);
void openLauncherLog();
void copy(const string& text);
void showLauncher();                // its window, also where it was installed without one
bool gameRuns();
string gameTitle();                 // the one that runs
extern Signal<const Json&> playProgress; // { text }
extern Signal<const Json&> playView;     // { text, detail, value, buttons: [{ id, label }] }
extern Signal<const Json&> playFailed;   // { text, game }
extern Signal<bool> playEmbed;           // the game fills the window, or has left it
extern Signal<const Json&> studioProgress; // { phase, label, received, total, attempt }
extern Signal<const Json&> filesProgress;  // the same
extern Signal<const Json&> updateStatus;
extern Signal<const Json&> talkNews;
extern Signal<const Json&> serverMoved;
extern Signal<const string&> openView;     // from the taskbar's list: "settings", ...
extern Signal<> linkWaits;
extern Signal<const string&> shadersNote;

// files, updates, settings
void downloadFiles(Got);            // the game's
Json updateNow();                   // { state: off|checking|current|downloading|ready|error, version, percent, message }
void checkForUpdates();
string installUpdate();             // -> what is in the way, ""
void setupChecks(Got);              // [{ id, label, ok, detail, action }]
void openFolder(const string& which); // root, config, logs
void setServer(const string& url, Got);
void setOptions(const Json& change, Got);
void setInstallMode(const string& mode, Got);
void storageSizes(Got);             // kind -> { bytes, files }, null: not here
void cleanStorage(const string& kind, Got); // logs, updates, leftovers, studio -> { bytes, files, skipped }
void assetCache(Got);
void clearAssetCache(Got);

// Which of the system's notices the player wants, as the account says.
struct Known { string url; double at = -1e12; Json notices; void keep(const Json& d); bool wants(const string& kind) const; void look(); };
extern Known known;
extern Window* mainWindow; // null while there is none
}
