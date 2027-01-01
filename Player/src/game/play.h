// Playing: from the press on Play to the closed game. What the pages ask for is
// in app/launcher.h; this is the same for links and the form without a window.
#pragma once
#include "game/boot.h"
#include "game/session.h"

namespace play {
using boot::TalkRef;
struct Ticket { string ticket, name; Json game; explicit operator bool() const { return !ticket.empty(); } }; // made elsewhere: the website's Play
struct Local { string url, exe; Fn done; };             // offline play: the server on this PC, its own copy of the game
struct Options {
  Json request, game; bool guest = false;
  bool embed = false, fromPage = false;                 // inside the launcher's window; asked for on a page
  bool link = false;                                    // from the website: the launcher comes to the front afterwards
  Ticket preset; std::shared_ptr<Local> local;
  Json save() const; static Options of(const Json& j);  // over a restart for an update
};
void start(Options o, Got done);      // on the window's thread, as all of these. -> { name, guest }
void cancel();                        // the game, or the start of it
bool starting();
GameSession* running();
Json presence();                      // { state: "game", placeId } while one runs, null
// What looks after itself on a clock waits until the game is over.
void unlessPlaying(const string& name, Fn work);
extern std::function<bool(const TalkRef&, const Options&)> updateFirst; // a newer launcher is ready. On a worker; true: this program ends
extern std::function<void(bool cancelled)> linkDone;                    // a game from a link is over
string closeText(u32 code, double seconds, bool stopped);               // what to tell when it closed soon after it started
string exitCode(u32 code);
}
namespace offline { void stop(); } // the server of a game from a file
