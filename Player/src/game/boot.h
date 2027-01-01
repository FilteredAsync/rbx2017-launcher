// Between Play and the game, as in 2017: what is being done, whether the game
// is current, a question when something does not work, and Cancel. It shows on
// the launcher's loading page or in a small window of its own, and the code
// that prepares the game waits for it on a thread of its own.
#pragma once
#include "app/launcher.h"
#include "game/files.h"
#include "plat/sys.h"
#include <condition_variable>

namespace boot {
namespace words { extern const char* const CONNECT; extern const char* const UPDATE; extern const char* const CONFIGURE; extern const char* const START; extern const char* const LAUNCHER; }

struct Button { string id, label; };
struct View { string text = words::CONNECT, detail; double value = -1; /* 0 to 1, < 0: nothing to count */ vector<Button> buttons; bool cancel = true; };

class Talk : public std::enable_shared_from_this<Talk> {
 public:
  Halt halt = makeHalt();               // Cancel was pressed: for whatever waits
  Fn onCancel;                          // on the window's thread
  // from any thread
  void show(const string& text, double value = -1);
  string ask(const string& text, const string& detail, vector<Button> buttons); // waits; "cancel" for Cancel. Not on the window's thread
  void lock(bool on = true);            // no Cancel any more
  bool cancelled() const { return *halt; }
  void close();
  // on the window's thread
  void picked(const string& id);
  void cancel();
  static std::shared_ptr<Talk> inside();                    // on the launcher's loading page
  static std::shared_ptr<Talk> open(Window* owner, Fn shown); // in its own window
  bool ownWindow() const { return own_; }
 private:
  std::mutex lock_; std::condition_variable bell_; View view_; string answer_; bool asking_ = false, closed_ = false, own_ = false; std::unique_ptr<Window> window_; string shownButtons_;
  void push();                          // draws it, on the window's thread
  void paint();
  void build(Window* owner, Fn shown);
};
using TalkRef = std::shared_ptr<Talk>;

struct Texts { const char* update = words::UPDATE; const char* start = words::START; const char* anyway = "Play anyway"; const char* what = "game"; };
// What a download tells, as this shows it.
void progress(Talk& t, const Json& info, const Texts& texts = {});
// The files as the server has them. Asks when something does not work;
// "anyway" is offered only while the installed ones are whole.
enum class Current { Yes, Updated, Anyway, Cancelled };
Current bringUpToDate(Files& f, const string& url, Talk& t, const std::function<void(const string&)>& log, const Texts& texts = {});

// "Update and play": what was being played, for the launcher that starts after
// the update. Good for ten minutes and once.
void saveResume(const Json& options, const string& version);
Json takeResume(); // { options, version }, null
constexpr double TICKET_MS = 4 * 60 * 1000; // the website's join tickets last five minutes
}
