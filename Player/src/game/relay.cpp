#include "game/relay.h"
#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
using Sock = SOCKET;
static void shut(Sock s) { closesocket(s); }
#else
#include <arpa/inet.h>
#include <netdb.h>
#include <netinet/in.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <unistd.h>
using Sock = int;
constexpr Sock INVALID_SOCKET = -1;
static void shut(Sock s) { ::close(s); }
#endif
#include <thread>

bool Relay::start(const string& address, string& problem) {
  size_t at = address.rfind(':'); int port = at == string::npos ? 0 : (int)toInt(string_view(address).substr(at + 1)); string host = at == string::npos ? "" : address.substr(0, at); if (host.size() > 2 && host[0] == '[') host = host.substr(1, host.size() - 2); if (host.empty() || port < 1 || port > 65535) { problem = "not a host:port address: " + address; return false; }
#ifdef _WIN32
  WSADATA d; WSAStartup(MAKEWORD(2, 2), &d);
#endif
  addrinfo want{}, *found = nullptr; want.ai_family = AF_INET; want.ai_socktype = SOCK_DGRAM; if (getaddrinfo(host.c_str(), nullptr, &want, &found) || !found) { problem = "no such address"; return false; } sockaddr_in server = *(sockaddr_in*)found->ai_addr; freeaddrinfo(found); server.sin_port = htons((u16)port);
  auto open = [](u32 on) { Sock s = socket(AF_INET, SOCK_DGRAM, 0); sockaddr_in a{}; a.sin_family = AF_INET; a.sin_addr.s_addr = htonl(on); if (s != INVALID_SOCKET && bind(s, (sockaddr*)&a, sizeof a)) { shut(s); return (Sock)INVALID_SOCKET; } int big = 1 << 20; setsockopt(s, SOL_SOCKET, SO_RCVBUF, (const char*)&big, sizeof big); return s; };
  Sock front = open(0x7F000001), back = open(0); if (front == INVALID_SOCKET || back == INVALID_SOCKET) { if (front != INVALID_SOCKET) shut(front); if (back != INVALID_SOCKET) shut(back); problem = "no free port"; return false; }
  sockaddr_in mine{}; socklen_t n = sizeof mine; getsockname(front, (sockaddr*)&mine, &n); port_ = ntohs(mine.sin_port); char text[64] = ""; inet_ntop(AF_INET, &server.sin_addr, text, sizeof text); target_ = string(text) + ":" + str(port); over_ = std::make_shared<std::atomic<bool>>(false); auto over = over_;
  std::thread([front, back, server, over] { // the game talks to the front one, the other one to the server
    sockaddr_in game{}; bool known = false; vector<char> b(65536);
    while (!*over) {
      fd_set set; FD_ZERO(&set); FD_SET(front, &set); FD_SET(back, &set); timeval t{0, 500000}; if (select((int)std::max(front, back) + 1, &set, nullptr, nullptr, &t) <= 0) continue;
      if (FD_ISSET(front, &set)) { sockaddr_in from{}; socklen_t k = sizeof from; int got = (int)recvfrom(front, b.data(), (int)b.size(), 0, (sockaddr*)&from, &k); if (got >= 0) { game = from; known = true; sendto(back, b.data(), got, 0, (const sockaddr*)&server, sizeof server); } }
      if (FD_ISSET(back, &set)) { int got = (int)recvfrom(back, b.data(), (int)b.size(), 0, nullptr, nullptr); if (got >= 0 && known) sendto(front, b.data(), got, 0, (sockaddr*)&game, sizeof game); }
    }
    shut(front); shut(back);
  }).detach();
  return true;
}
void Relay::close() { if (over_) *over_ = true; over_ = nullptr; }
