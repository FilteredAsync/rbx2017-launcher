// The game's files (and Studio's, and the local game server's): fetched from
// the server's /download/, the changed ones alone when it has such a package,
// and put in place of the old folder in one step. The files and folders are
// the old launcher's (gamefiles.js): downloads/, config/<kind>-files.json.
// Everything here waits for the network: never on the window's thread.
#pragma once
#include "app/api.h"
#include <mutex>

class Files {
 public:
  enum Kind { Client, Studio, Offline };
  explicit Files(Kind k) : kind_(k) {}
  std::function<void(bool over)> around; // before and after a download, on the worker
  std::function<void(const Json&)> onProgress; // { phase: checking|download|retry|unpack|done, received, total, attempt }, on the worker
  Json installed() const;  // { version, ... }, null
  bool intact() const;     // whole, at a quick look, and not from before 3.1.0
  struct Found { string state = "unknown", installed, available, error; double size = 0; bool intact = false; }; // current, outdated, damaged, unknown: the server could not be asked
  Found check(const string& url, const Halt& stop, int tries = 2, double timeoutMs = 5000);
  Reply download(const string& url); // -> { version, via }
  Reply place(const string& file, const Json& manifest);
  Json update(const string& url);    // a newer version: { installed, available, size }, or null
  void cancel();           // the part that is there stays for the next time
  bool busy() const { return busy_; }
  void finish(const Halt& stop); // waits for the download that runs
  string folder() const;
  const char* name() const;
 private:
  struct Entry { string file, sha256; double size = 0; bool ok = false; };
  struct Plan { bool delta = false; Entry entry; };
  Kind kind_; std::atomic<bool> busy_{false}; std::mutex lock_; Halt stop_;
  string stateFile() const;
  bool whole() const;
  Json manifest(const string& url, double timeoutMs, const Halt& stop, string& problem, int& status);
  Entry entryOf(const Json& j) const;
  Plan planFor(const Json& manifest, const Json& current) const;
  bool stopped() { Halt s; { std::lock_guard<std::mutex> g(lock_); s = stop_; } return s && *s; }
  void tell(const char* phase, double received = -1, double total = -1, int attempt = 0);
  string fetch(const string& url, const Entry& e, string& problem); // -> the file
  bool unpack(const string& file, const string& to, string& problem);
  bool applyDelta(const string& base, const string& from, const string& to, string& problem);
  bool install(const std::function<bool(const string& to, string& problem)>& fill, const std::function<bool(string& problem)>& over, string& problem);
  Reply run(const string& url);
  void written(const string& version, const string& sha256, const string& url, const string& via);
};
Files& gameFiles();
Files& studioFiles();
Files& offlineFiles();
