// A running game, as the launcher has it. On Windows the keeper (keeper.h)
// starts it and looks after it; on Linux Wine runs it.
#pragma once
#include "app/api.h"
#include "plat/sys.h"

struct GameSession : std::enable_shared_from_this<GameSession> {
  struct Want {
    string exe, folder; vector<string> args; vector<std::pair<string, string>> env;
    // what the protection goes by; no pass: none (offline play, an older server)
    string server, pass, shaders; bool guarded = false, required = false;
  };
  string name, placeId; bool local = false;
  u32 pid = 0; string base; i64 startedAt = 0; bool stopped = false, inside = false, shown = false, front = false, over = false;
  string endedFor, sent; // why the protection closed it, and the file the server got

  // all on the window's thread
  std::function<void(const string& problem)> onStarted; // "": it runs
  Fn onShown, onInside, onFront;
  std::function<void(const string& key)> onKey;
  std::function<void(double ms)> onStill;
  std::function<void(long long revision)> onSettings;
  std::function<void(u32 code)> onExit;

  void start(const Want& w);
  void stop(double graceMs = 6000); // asks it to close, then ends it
  void embed(void* window, IRect where);
  void place(IRect where);
  void focus();
  void wantF8(bool on);
 private:
  Want want_; string ran_; std::shared_ptr<sys::Process> keeper_, game_; string lines_; void* handle_ = nullptr; int watch_ = 0, held_ = 0; bool going_ = false;
  void word(const Json& j);
  void send(const Json& j);
  void keeperGone(int code);
  void exited(u32 code);
  void run(const string& file);
  void watchKeeper();
 public:
  ~GameSession();
  static void warmUp(); // the keeper's file is read before it is needed
  static bool ready(const std::function<void(const string&)>& log, string& problem); // waits: Wine, on Linux
  static bool canEmbed();
};
void windowsProgram(sys::Start& s); // on Linux: Wine runs it, with its own words behind
bool localPorts(const std::function<void(const string&)>& log, string& problem); // waits: what a game server on this PC needs from the system, on Linux
string startProblem(u32 code, const string& text); // a start that failed, for the player
