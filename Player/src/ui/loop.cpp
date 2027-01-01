#include "ui/doc.h"
#include <atomic>

namespace loop {
std::function<void()> wake;
namespace {
std::mutex lock; vector<Fn> posted;
struct Timer { int id; double at, every; Fn run; };
vector<Timer> timers; int next = 1;
}
void post(Fn f) { { std::lock_guard<std::mutex> g(lock); posted.push_back(std::move(f)); } if (wake) wake(); }
int after(double ms, Fn f) { timers.push_back({next, ticksMs() + ms, 0, std::move(f)}); return next++; }
int every(double ms, Fn f) { timers.push_back({next, ticksMs() + ms, std::max(1.0, ms), std::move(f)}); return next++; }
void cancel(int id) { for (size_t i = 0; i < timers.size(); i++) if (timers[i].id == id) { timers.erase(timers.begin() + i); return; } }
double due() {
  { std::lock_guard<std::mutex> g(lock); if (!posted.empty()) return 0; }
  double best = -1, now = ticksMs(); for (auto& t : timers) { double d = std::max(0.0, t.at - now); if (best < 0 || d < best) best = d; } return best;
}
void run() {
  vector<Fn> mine; { std::lock_guard<std::mutex> g(lock); mine.swap(posted); }
  for (auto& f : mine) f();
  double now = ticksMs(); vector<int> ready; for (auto& t : timers) if (t.at <= now) ready.push_back(t.id);
  for (int id : ready) for (size_t i = 0; i < timers.size(); i++) if (timers[i].id == id) { Fn f = timers[i].run; if (timers[i].every > 0) timers[i].at = ticksMs() + timers[i].every; else timers.erase(timers.begin() + i); f(); break; }
}
}
