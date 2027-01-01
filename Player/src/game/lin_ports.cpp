// The game server of "Play a file" has port 80 of this PC and names like
// www.localhost. Linux wants to be asked for both, once, as root: pkexec shows
// the desktop's password box.
#include "game/play.h"
#include "game/session.h"
#include <arpa/inet.h>
#include <netdb.h>
#include <sys/socket.h>
#include <unistd.h>

static const char* const NAMES[] = {"localhost", "www.localhost", "api.localhost", "data.localhost", "assetgame.localhost", "versioncompatibility.api.localhost", "clientsettings.api.localhost", "ephemeralcounters.api.localhost", "gamepersistence.api.localhost", "setup.localhost", "chat.localhost", "avatar.localhost", "thumbnails.localhost", "gameinstances.api.localhost", "games.api.localhost", "search.localhost", "develop.localhost", "auth.localhost", "friends.localhost", "groups.localhost", "catalog.localhost", "textfilter.localhost", "locale.localhost"};
static bool portsOpen() { string t = trim(files::readText("/proc/sys/net/ipv4/ip_unprivileged_port_start")); return geteuid() == 0 || (!t.empty() && toInt(t) <= 80); }
static bool here(const string& name) { addrinfo want{}, *list = nullptr; want.ai_socktype = SOCK_STREAM; if (getaddrinfo(name.c_str(), nullptr, &want, &list) || !list) return false; bool all = true; for (addrinfo* a = list; a; a = a->ai_next) { if (a->ai_family == AF_INET) all &= ntohl(((sockaddr_in*)a->ai_addr)->sin_addr.s_addr) >> 24 == 127; else all &= a->ai_family == AF_INET6 && IN6_IS_ADDR_LOOPBACK(&((sockaddr_in6*)a->ai_addr)->sin6_addr); } freeaddrinfo(list); return all; }
static bool namesAnswered() { for (string n : NAMES) if (!here(n) || !here(n + ".")) return false; return true; } // with a dot at its end a name is another one for glibc

bool localPorts(const std::function<void(const string&)>& log, string& problem) {
  bool ports = portsOpen(), names = namesAnswered(); if (ports && names) return true;
  std::mutex lock; std::condition_variable bell; int answer = -1; loop::post([&] { int a = sys::ask(launcher::mainWindow, sys::Sign::Question, "Games from a file need a one-time setup.", string("They run on this computer, on ports 80 and 443") + (names ? "" : ", and need the *.localhost names in /etc/hosts") + ". Your system asks for your password next.", {"Continue", "Cancel"}, 0, 1); std::lock_guard<std::mutex> g(lock); answer = a; bell.notify_all(); });
  { std::unique_lock<std::mutex> g(lock); bell.wait(g, [&] { return answer >= 0; }); } if (answer) { problem = "The setup was not done."; return false; }
  string script = "set -e\n"; if (!ports) script += "printf '%s\\n' '# Radon Player: a game server on this PC needs port 80.' 'net.ipv4.ip_unprivileged_port_start=80' > /etc/sysctl.d/60-rbx2017-studio.conf\nsysctl -q -w net.ipv4.ip_unprivileged_port_start=80\n";
  if (!names) { script += "sed -i '/^# rbx2017 studio begin/,/^# rbx2017 studio end/d' /etc/hosts\n{\necho '# rbx2017 studio begin (Radon Player)'\nfor n in"; for (string n : NAMES) script += " " + n; script += "; do echo \"127.0.0.1 $n $n.\"; done\necho '# rbx2017 studio end'\n} >> /etc/hosts\n"; }
  string file = app::inRoot("local-games-setup.sh"); files::write(file, "#!/bin/sh\n# What games from a file need from this computer. Run it once as root.\n" + script); log(string("Setting up this computer for games from a file (") + (ports ? "names" : names ? "ports" : "ports, names") + ")..."); string out; sys::Start s; s.file = "pkexec"; s.args = {"/bin/sh", "-c", script}; int code = sys::runAndRead(s, out, 300000);
  if (!code && portsOpen() && namesAnswered()) return true; problem = (code == -1 ? "Games from a file need a one-time setup, and this system has no pkexec to ask for your password." : code == 126 || code == 127 ? "The setup was not done (the password was not given)." : "The setup did not work.") + string(" To do it in a terminal: sudo sh \"") + file + "\""; return false;
}
