// Looking into the running game for code that does not belong there, and at our
// own programs for changes. Only looking: what follows from a finding is
// decided in win_keeper.cpp. It only ever opens the game it was given.
#pragma once
#include "plat/win.h"
#include <map>

namespace guard {
// What was found. act: it ends the game; else it is only told to the server.
struct Finding {
  string kind;    // dll, hidden, executor, code, debugger
  string detail;
  string file;    // the DLL, when it is one
  bool act = false;
  u32 at = 0, size = 0; // or where it is in the game's memory
};
string reason(const Finding& f); // what the player reads

// Who may do what with a process of ours. Windows itself (antivirus programs,
// too): everything. This user: read it, see it, wait for it, end it, which is
// enough for Task Manager and overlays that only read; not write into it or
// start code in it. Administrators: close and ask. Its owner can't widen it.
string lockList();
string threadList(); // the same for a thread                              // as SDDL text, "" when it can't be made
bool lockProcess(HANDLE process, string& problem);
int lockState(HANDLE process);                  // 1: still ours, 0: somebody changed it, -1: can't tell

// The first section of a program in memory against its file.
class Code {
 public:
  bool learn(const string& exe, u32 base);      // false: the file could not be read
  bool known() const { return !sums_.empty(); }
  int changed(HANDLE process, string& where);   // bytes that differ; -1: could not be read
 private:
  string exe_; u32 base_ = 0, at_ = 0; u64 seed_ = 0; vector<u64> sums_; std::map<u32, Bytes> parts_; // parts that differed once: what is right there
  size_t size_ = 0;
  bool own(Bytes& out);
  u64 sum(const u8* p, size_t n) const;
};

struct Signed { enum { Valid, None, Untrusted, Bad } state = None; string by; u32 code = 0; };
Signed signatureOf(const string& file);

// A game being watched.
class Look {
 public:
  Look(HANDLE process, const string& exe, const string& shaders); // shaders: the sha256 of our d3d11.dll, or ""
  enum Result { Fine, Gone, Failed };
  Result look(vector<Finding>& found, string& problem);
  std::function<void(const string&)> log; string knows; // knows: a DLL that is fine, in tests
 private:
  HANDLE process_; string exe_, shaders_; Code code_; string base_; bool baseSet_ = false;
  struct Block { u32 size = 0; int looks = 0; };
  std::map<u32, string> images_; std::map<u32, Block> blocks_; std::map<u32, u32> threads_;
  void image(const string& file, vector<Finding>& out);
};

// Apart, for the checks.
bool windowsOwn(const string& file, const string& windows);
struct Lines { int words = 0; bool program = false; u32 whole = 0; };
bool judgeBlock(const Lines& b, Finding& f);
Finding judgeThread(u32 blockSize);              // 0: in no block
bool judgeCode(int changed, const string& where, string& base, bool& baseSet, Finding& f);
bool judgeSigned(const string& file, const Signed& s, bool oldWindows, Finding& f);
string drivePath(const string& device);         // \Device\HarddiskVolume3\... -> C:\...

// Threads of a process as Windows has them: how many, and how many of them somebody stopped.
bool threadsOf(u32 pid, int& all, int& stopped);
}
