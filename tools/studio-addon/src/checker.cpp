// The script checks and the completion as a program, for tools/studio-tests.js:
//   checker APIDUMP
// then on its input, each followed by that many bytes of UTF-8:
//   place N      lines "<depth> <class> <name>"
//   source N PATH   the script of an object: Workspace/Door/Main
//   self PATH    which script the next ones are
//   lint N       -> "<line> <from>-<to> <kind> <text>"
//   complete N   the cursor is where the first ¦ stands -> "<kind> <name>\t<insert>\t<detail>"
//   hint N       -> text, from-to
//   color N      -> per line "<from>-<to><kind letter>"
//   time N       -> milliseconds of a check
// Every answer ends with a line that is only a dot.
#include "lua_complete.h"
#include "lua_lint.h"

#include <chrono>
#include <cstdio>
#include <fstream>
#include <iostream>
#include <iterator>
#include <sstream>

#include <fcntl.h>
#include <io.h>

static const unsigned char kNames2017[] = {
#include "names-2017.inc"
};
static const unsigned char kNamesNewer[] = {
#include "names-newer.inc"
};

namespace {
struct Test : lua::Place {
    struct One { std::string name, kind; Node parent = 0; std::vector<Node> children; std::string source; bool script = false; };
    std::vector<One> all{One()};
    Node root() override { return all.size() > 1 ? 1 : 0; }
    std::string name(Node n) override { return all[n].name; }
    std::string kind(Node n) override { return all[n].kind; }
    Node parent(Node n) override { return all[n].parent; }
    std::vector<Node> children(Node n) override { return all[n].children; }
    bool source(Node n, lua::Text* text) override { if (all[n].script) *text = lua::wide(all[n].source); return all[n].script; }
    Node find(const std::string& path) {
        Node at = root();
        std::stringstream parts(path);
        for (std::string part; at && std::getline(parts, part, '/');) {
            Node next = 0;
            for (const Node one : all[at].children) if (!next && all[one].name == part) next = one;
            at = next;
        }
        return at;
    }
    void read(const std::string& text) {
        all.assign(1, One());
        std::vector<Node> above{0};
        std::stringstream lines(text);
        for (std::string line; std::getline(lines, line);) {
            std::stringstream words(line);
            size_t depth;
            One one;
            words >> depth >> one.kind;
            std::getline(words >> std::ws, one.name);
            above.resize(depth + 1);
            one.parent = above[depth];
            all.push_back(one);
            const Node node = all.size() - 1;
            if (one.parent) all[one.parent].children.push_back(node);
            above.push_back(node);
        }
    }
};
} // namespace

int main(int count, char** words) {
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
    lua::Names names;
    std::ifstream file(count > 1 ? words[1] : "", std::ios::binary);
    if (!file) { std::cerr << "checker APIDUMP\n"; return 1; }
    names.addDump(std::string(std::istreambuf_iterator<char>(file), {}));
    names.addNames(std::string(reinterpret_cast<const char*>(kNames2017), sizeof kNames2017), false);
    names.addNames(std::string(reinterpret_cast<const char*>(kNamesNewer), sizeof kNamesNewer), true);
    names.finish();
    Test place;
    lua::Place::Node self = 0;
    for (std::string line; std::getline(std::cin, line);) {
        std::stringstream head(line);
        std::string command, path;
        size_t size = 0;
        head >> command;
        if (command == "self") { std::getline(head >> std::ws, path); self = place.find(path); continue; }
        head >> size;
        std::getline(head >> std::ws, path);
        std::string text(size, '\0');
        std::cin.read(&text[0], std::streamsize(size));
        if (command == "place") { place.read(text); self = 0; continue; }
        if (command == "source") { const auto node = place.find(path); if (node) { place.all[node].source = text; place.all[node].script = true; } continue; }
        lua::Text source = lua::wide(text);
        if (command == "lint") {
            const lua::Script script(source, names, &place, self);
            static const char* const kinds[] = {"error", "unknown", "unused", "hidden", "never", "old", "member", "other"};
            for (const lua::Remark& one : lua::check(script)) std::cout << one.line << ' ' << one.at << '-' << one.end << ' ' << kinds[one.kind] << ' ' << one.text << '\n';
        } else if (command == "complete" || command == "command") {
            lua::Wish wish;
            wish.cursor = int(source.find(u'\u00a6'));
            source.erase(wish.cursor, 1);
            wish.command = command == "command";
            static const char* const kinds[] = {"local", "param", "function", "property", "event", "object", "class", "library", "enum", "keyword", "text", "type"};
            for (const lua::Choice& one : lua::complete(source, wish, names, &place, self).choices) std::cout << kinds[one.kind] << ' ' << one.name << '\t' << one.insert << '\t' << one.detail << '\n';
        } else if (command == "hint") {
            const int cursor = int(source.find(u'\u00a6'));
            source.erase(cursor, 1);
            const lua::Hint one = lua::hint(source, cursor, names, &place, self);
            std::cout << one.text << '\n' << (one.text.empty() ? std::string() : one.text.substr(one.from, one.to - one.from)) << '\n';
        } else if (command == "color") {
            int before = 0;
            for (size_t at = 0; at <= source.size();) {
                const size_t end = std::min(source.find(u'\n', at), source.size());
                int after = 0;
                for (const auto& one : lua::colorLine(source.substr(at, end - at), before, &after, lua::modeOf(source) != lua::Mode::Old)) std::cout << one.at << '-' << one.end << "kbfsnoc"[one.kind] << ' ';
                std::cout << '\n';
                before = after;
                at = end + 1;
            }
        } else if (command == "time") {
            const auto start = std::chrono::steady_clock::now();
            const lua::Script script(source, names, &place, self);
            const size_t found = lua::check(script).size();
            std::cout << std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count() << ' ' << found << '\n';
        }
        std::cout << ".\n" << std::flush;
    }
    return 0;
}
