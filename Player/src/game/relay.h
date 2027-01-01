// A way for the game's own connection through this program: the game talks to
// 127.0.0.1, and every packet goes on to the game server and back. Only for
// servers that do not let the game connect to them directly.
#pragma once
#include "base/base.h"
#include <atomic>

class Relay {
 public:
  ~Relay() { close(); }
  bool start(const string& address, string& problem); // "host:port"; waits for the name
  int port() const { return port_; }
  const string& target() const { return target_; }
  void close();
 private:
  std::shared_ptr<std::atomic<bool>> over_; int port_ = 0; string target_;
};
