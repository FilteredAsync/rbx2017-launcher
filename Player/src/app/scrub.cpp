// Takes personal things out of a log before it is sent: the name of the user
// and of the PC, e-mail addresses, IP addresses, and everything that lets
// somebody in: tickets, tokens, cookies, passwords, keys, share codes. Better
// one harmless word too many than one of those left in.
#include "app/reports.h"
#include "base/regex.h"
#include "plat/sys.h"

static string literal(const string& s) { string o; for (char c : s) { if (strchr(".*+?^${}()|[]\\/", c) && c) o += '\\'; o += c; } return o; }
static vector<std::pair<Regex, string>> rules(const vector<string>& names, const string& home) {
  // Words whose value is a secret, as name=value, "name":"value" or name: value.
  const string SECRET = R"([a-z0-9_.-]*(?:ticket|token|cookie|passw(?:or)?d|passphrase|secret|signature|roblosecurity|authorization|credential|api[_-]?key|access[_-]?(?:key|code)|private[_-]?key|host[_-]?key|join[_-]?key|link[_-]?code|private[_-]?server[_-]?(?:id|link[_-]?code)|launch[_-]?data|session[_-]?id|invite[_-]?code|share[_-]?code|webhook)[a-z0-9_]*)";
  const string SHORT = "sig|sign|t|k|key|code|c|invite|share|pass|pw|auth|session|sid"; // these only count in an address
  const string EQUALS = "(?:=|%3D|%253D)", NOT_END = R"((?:(?!%26|%2526|%22)[^&\s"'<>\\,;)}\]]))"; // how = & " and : look in an address inside another address
  vector<std::pair<Regex, string>> r; auto add = [&](const string& p, const char* flags, const char* with) { r.push_back({Regex(p, flags), with}); };
  add(R"(_\|WARNING:-DO-NOT-SHARE[^\s"';]*)", "i", "<removed>"); // Roblox's own cookie warns about itself
  add(R"(^(.*?\b(?:set-)?cookie\s*:).*$)", "im", "$1 <removed>");
  add(R"re(\b(authorization\s*[:=]\s*"?)(?:(?:bearer|basic)\s+)?[^\s"',;]+)re", "i", "$1<removed>");
  add(R"(\b(bearer|basic)\s+[A-Za-z0-9+/_.=-]{12,})", "i", "$1 <removed>");
  add("(\\b" + SECRET + EQUALS + ")" + NOT_END + "+", "i", "$1<removed>");
  add("((?:[?&]|%3F|%26|%253F|%2526)(?:" + SHORT + ")" + EQUALS + ")" + NOT_END + "+", "i", "$1<removed>");
  add(R"re(((?:\\?["']))re" + SECRET + R"re(\\?["']\s*:\s*\\?["'])[^"'\\]*)re", "i", "$1<removed>");
  add("(\\b" + SECRET + R"re(\s*(?::|=)\s*)(?!<removed>|["'\\])[^\s"',;&)}\]]{4,})re", "i", "$1<removed>");
  add(R"((\bapi\/webhooks\/)[^\s"'<>]+)", "i", "$1<removed>");
  add(R"(\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?)", "", "<removed>");
  add(R"((?<![A-Za-z0-9])[0-9a-f]{32,}(?![A-Za-z0-9]))", "i", "<key>"); // long random letters are keys, whatever stands before them
  add(R"((?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{40,}(?![A-Za-z0-9_-]))", "", "<key>");
  // Folders of people, also inside addresses.
  add(R"re(((?:\\{1,4}|\/)(?:Users|Documents and Settings)(?:\\{1,4}|\/))(?!Public\b|Default\b)[^\\/:*?"<>|\r\n]+)re", "i", "$1<user>");
  add(R"re(((?:%5C|%2F|%255C|%252F)Users(?:%5C|%2F|%255C|%252F))(?:(?!%5C|%2F|%255C|%252F)[^&\s"'\\/<>])+)re", "i", "$1<user>");
  add(R"re(((?:^|[^A-Za-z0-9])\/home\/)[^/\s"':]+)re", "im", "$1<user>");
  // Addresses of people and machines.
  add(R"([A-Za-z0-9._%+-]+(?:@|%40)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})", "", "<e-mail>");
  add(R"((?<![\d.])(\d{1,3}(?:[.-]\d{1,3}){3})(?=\.(?:sslip|nip)\.io))", "", "<address>");
  add(R"((?<![\d.])(?!(?:127\.0\.0\.\d{1,3}|0\.0\.0\.0)(?!\d))(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.]*\d))", "", "<address>");
  add(R"((?<![0-9a-f:.])(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}(?![0-9a-f:-]))", "i", "<address>");
  add(R"((?<![0-9a-z:.])(?!::1(?![0-9a-f:]))(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){2,6}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?|(?:[0-9a-f]{1,4}:){1,6}(?::[0-9a-f]{1,4}){1,6}|fe80::?[0-9a-f:]+|::(?:ffff:)?(?=[0-9a-f:]*\d)[0-9a-f:]+)(?![0-9a-z:]))", "i", "<address>");
  if (home.size() > 4) { string p; for (auto& part : split(replaced(home, "\\", "/"), "/")) { if (part.empty()) continue; string l = literal(part); if (p.empty() && l.size() == 2 && l[1] == ':') l = l.substr(0, 1) + "(?::|%3A)"; p += (p.empty() ? "" : R"((?:\\{1,4}|\/|%5C|%2F))") + l; } add(p, "i", "<home>"); } // one that is not under \Users
  for (auto& n : names) { string name = trim(n); if (name.size() < 3) continue; add("(?<![A-Za-z0-9])" + literal(name) + "(?![A-Za-z0-9])", "i", "<user>"); string e = urlPart(name); if (e != name) add(literal(e), "i", "<user>"); }
  return r;
}
string scrubbed(const string& text, const vector<string>& names, const string& home) { string t = text; for (auto& r : rules(names, home)) t = r.first.replace(t, r.second); return t; }
string scrubbed(const string& text) { static const auto all = rules({sys::userName(), sys::hostName()}, sys::home()); string t = text; for (auto& r : all) t = r.first.replace(t, r.second); return t; }
