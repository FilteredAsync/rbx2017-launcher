#include "lua_names.h"

#include <algorithm>
#include <cstring>

namespace lua {

Member& Thing::add(const Member& member) {
    const auto found = index.find(member.name);
    if (found == index.end()) {
        index[member.name] = members.size();
        members.push_back(member);
        return members.back();
    }
    // The hand written lists say more about a result than Studio's.
    Member& there = members[found->second];
    if (!member.type.empty()) there.type = member.type;
    if (!member.args.empty()) there.args = member.args;
    if (!member.about.empty()) there.about = member.about;
    there.kind = member.kind;
    there.of = member.of;
    there.old |= member.old;
    return there;
}
const Member* Thing::own(const std::string& name) const {
    const auto found = index.find(name);
    return found == index.end() ? nullptr : &members[found->second];
}

static std::vector<std::string> lines(const std::string& text) {
    std::vector<std::string> out;
    for (size_t at = 0; at < text.size();) {
        size_t end = text.find('\n', at);
        if (end == std::string::npos) end = text.size();
        out.push_back(text.substr(at, end - at - (end > at && text[end - 1] == '\r')));
        at = end + 1;
    }
    return out;
}
static std::vector<std::string> words(const std::string& text) {
    std::vector<std::string> out;
    for (size_t at = 0; at < text.size();) {
        const size_t end = std::min(text.find(' ', at), text.size());
        if (end > at) out.push_back(text.substr(at, end - at));
        at = end + 1;
    }
    return out;
}
static bool starts(const std::string& text, const char* with) { return text.compare(0, strlen(with), with) == 0; }

// "string name, bool recursive = false" -> "name: string, recursive: bool"
static std::string turned(const std::string& args) {
    std::string out;
    for (size_t at = 0; at < args.size();) {
        size_t end = args.find(", ", at);
        if (end == std::string::npos) end = args.size();
        std::string one = args.substr(at, end - at);
        one = one.substr(0, one.find(" = "));
        const size_t gap = one.find(' ');
        if (!out.empty()) out += ", ";
        out += gap == std::string::npos ? one : one.substr(gap + 1) + ": " + one.substr(0, gap);
        at = end + 2;
    }
    return out;
}

void Names::addDump(const std::string& text) {
    Thing* now = nullptr;
    for (const std::string& line : lines(text)) {
        const size_t tags = line.find(" [");
        const std::string head = line.substr(0, tags), rest = tags == std::string::npos ? std::string() : line.substr(tags);
        const bool old = rest.find("[deprecated]") != std::string::npos, hidden = rest.find("[hidden]") != std::string::npos || rest.find("[notbrowsable]") != std::string::npos;
        if (starts(head, "Class ")) {
            const size_t colon = head.find(" : ");
            const std::string name = head.substr(6, colon == std::string::npos ? std::string::npos : colon - 6);
            now = &classes[name];
            now->name = name;
            now->base = colon == std::string::npos ? std::string() : head.substr(colon + 3);
            now->old = old;
            now->hidden = rest.find("[notbrowsable]") != std::string::npos;
            now->made = rest.find("[notCreatable]") == std::string::npos;
            continue;
        }
        if (starts(head, "Enum ")) { enums[head.substr(5)]; continue; }
        if (starts(head, "\tEnumItem ")) {
            const size_t dot = head.find('.'), end = head.find(" : ");
            if (dot != std::string::npos && !old) enums[head.substr(10, dot - 10)].push_back(head.substr(dot + 1, end - dot - 1));
            else if (dot != std::string::npos) oldItems.insert(head.substr(10, end - 10));
            continue;
        }
        if (!now || head.empty() || head[0] != '\t') continue;
        Member one;
        one.old = old;
        one.hidden = hidden;
        one.readonly = rest.find("[readonly]") != std::string::npos;
        if (rest.find("[PluginSecurity]") != std::string::npos || rest.find("[LocalUserSecurity]") != std::string::npos) one.security = 1;
        if (rest.find("[RobloxScriptSecurity]") != std::string::npos || rest.find("[RobloxSecurity]") != std::string::npos || rest.find("[RobloxPlaceSecurity]") != std::string::npos || rest.find("[NotAccessibleSecurity]") != std::string::npos) one.security = 2;
        const size_t open = head.find('('), close = head.rfind(')');
        const std::string front = head.substr(1, open == std::string::npos ? std::string::npos : open - 1);
        if (open != std::string::npos && close != std::string::npos && close > open) one.args = turned(head.substr(open + 1, close - open - 1));
        const size_t point = front.find_last_of(".:");
        if (point == std::string::npos) continue;
        one.name = front.substr(point + 1);
        const std::vector<std::string> parts = words(front.substr(0, point));
        if (parts.empty()) continue;
        if (parts[0] == "Property") one.kind = Member::Property;
        else if (parts[0] == "Event") one.kind = Member::Event;
        else if (parts[0] == "Callback") one.kind = Member::Callback;
        else one.kind = Member::Function; // YieldFunction too
        if (parts.size() > 2 && one.kind != Member::Event) one.type = parts[1];
        now->add(one);
    }
}

void Names::addNames(const std::string& text, bool newer) {
    Thing* now = nullptr;
    bool members = true;
    for (std::string line : lines(text)) {
        if (line.empty() || line[0] == '#') continue;
        if (starts(line, "common: ")) {
            for (const std::string& word : words(line.substr(8))) common.emplace(word, int(common.size()));
            continue;
        }
        if (starts(line, "newer: ")) { for (const std::string& word : words(line.substr(7))) this->newer.insert(word); continue; }
        if (starts(line, "newer items ")) {
            const size_t colon = line.find(':');
            for (const std::string& word : words(line.substr(colon + 1))) newerItems.insert(line.substr(12, colon - 12) + "." + word);
            continue;
        }
        if (starts(line, "enum ")) {
            const size_t colon = line.find(':');
            enums[line.substr(5, colon - 5)] = words(line.substr(colon + 1));
            continue;
        }
        if (line == "global") { now = &global; members = false; continue; }
        const char* const heads[] = {"class ", "data ", "object ", "library "};
        const char* head = nullptr;
        for (const char* one : heads) if (starts(line, one)) head = one;
        if (head) {
            const std::vector<std::string> parts = words(line.substr(strlen(head)));
            const char kind = head[0];
            auto& list = kind == 'c' ? classes : kind == 'l' ? libraries : values;
            const bool there = list.count(parts[0]) > 0;
            now = &list[parts[0]];
            now->name = parts[0];
            if (!there) now->newer = newer;
            if (parts.size() > 2) now->base = parts[2];
            if (kind == 'c' && !there && now->base.empty() && parts[0] != "Instance") now->base = "Instance";
            if (std::find(parts.begin(), parts.end(), "service") != parts.end()) { now->service = true; now->made = false; }
            members = kind != 'l';
            continue;
        }
        if (!now) continue;
        Member one;
        one.newer = newer;
        const size_t about = line.find(" -- ");
        if (about != std::string::npos) { one.about = line.substr(about + 4); line.resize(about); }
        if (starts(line, "old ")) { one.old = true; line = line.substr(4); }
        if (starts(line, "event ")) { one.kind = Member::Event; line = line.substr(6); }
        else if (starts(line, "callback ")) { one.kind = Member::Callback; line = line.substr(9); }
        else if (line[0] == '.' || line[0] == ':') {
            one.of = line[0] == ':';
            line = line.substr(1);
            if (line.find('(') != std::string::npos) one.kind = Member::Function;
        } else {
            one.of = members;
        }
        const size_t open = line.find('('), arrow = line.find(" -> "), colon = line.find(": ");
        if (open != std::string::npos && (colon == std::string::npos || open < colon)) {
            one.name = line.substr(0, open);
            const size_t close = arrow == std::string::npos ? line.rfind(')') : line.rfind(')', arrow);
            if (close != std::string::npos && close > open) one.args = line.substr(open + 1, close - open - 1);
            if (arrow != std::string::npos) one.type = line.substr(arrow + 4);
        } else if (colon != std::string::npos) {
            one.name = line.substr(0, colon);
            one.type = line.substr(colon + 2);
        } else {
            continue;
        }
        now->add(one);
    }
}

void Names::addSummaries(const std::string& xml) {
    // <Item class="..."> <Properties> <string name="Name">Part</string> <string name="summary">...</string>
    std::string kind, name;
    bool inKind = false;
    Thing* now = nullptr;
    for (size_t at = 0; (at = xml.find('<', at)) != std::string::npos; ++at) {
        if (xml.compare(at, 13, "<Item class=\"") == 0) {
            const size_t end = xml.find('"', at + 13);
            if (end == std::string::npos) return;
            kind = xml.substr(at + 13, end - at - 13);
            if (kind == "ReflectionMetadataEnums") return; // enums come last
            inKind = kind == "ReflectionMetadataClass";
            name.clear();
        } else if (xml.compare(at, 14, "<string name=\"") == 0) {
            const size_t end = xml.find('"', at + 14), close = xml.find("</string>", at);
            if (close == std::string::npos || end > close) return;
            const std::string key = xml.substr(at + 14, end - at - 14);
            std::string value = xml.substr(end + 2, close - end - 2);
            if (key == "Name") {
                name = value;
                if (inKind) { const auto found = classes.find(name); now = found == classes.end() ? nullptr : &found->second; }
            } else if (key == "summary" && now && !inKind && kind == "ReflectionMetadataMember") {
                const auto found = now->index.find(name);
                if (found == now->index.end() || !now->members[found->second].about.empty()) continue;
                std::string text;
                bool gap = false;
                for (const char c : value) { if (c == '\n' || c == '\r' || c == '\t' || c == ' ') { gap = !text.empty(); continue; } if (gap) text += ' '; gap = false; text += c; }
                for (const auto& one : {std::make_pair("&lt;", "<"), std::make_pair("&gt;", ">"), std::make_pair("&quot;", "\""), std::make_pair("&apos;", "'"), std::make_pair("&amp;", "&")})
                    for (size_t k = 0; (k = text.find(one.first, k)) != std::string::npos; ++k) text.replace(k, strlen(one.first), one.second);
                now->members[found->second].about = text;
            }
        }
    }
}

void Names::finish() {
    static const std::set<std::string> services = {"Workspace", "Players", "Lighting", "ReplicatedStorage", "ReplicatedFirst", "ServerStorage", "StarterGui", "StarterPack", "StarterPlayer", "Chat", "Teams", "Debris", "Selection", "ContentProvider", "Stats", "LogService", "Geometry"};
    for (auto& one : classes) {
        const std::string& name = one.first;
        if (services.count(name) || (name.size() > 7 && name.compare(name.size() - 7, 7, "Service") == 0)) one.second.service = true;
        if (one.second.service) one.second.made = false;
        for (const Member& member : one.second.members) everywhere.insert(member.name);
    }
    if (classes.count("Instance")) classes["Instance"].made = false;
}

const Thing* Names::kind(const std::string& name) const {
    const auto found = classes.find(name);
    return found == classes.end() ? nullptr : &found->second;
}
const Member* Names::member(const std::string& kindName, const std::string& name) const {
    int depth = 0;
    for (const Thing* one = kind(kindName); one && depth < 30; one = kind(one->base), ++depth)
        if (const Member* found = one->own(name)) return found;
    return nullptr;
}
bool Names::isA(const std::string& kindName, const std::string& base) const {
    int depth = 0;
    for (const Thing* one = kind(kindName); one && depth < 30; one = kind(one->base), ++depth)
        if (one->name == base) return true;
    return false;
}
std::vector<const Member*> Names::all(const std::string& kindName) const {
    std::vector<const Member*> out;
    std::set<std::string> seen;
    int depth = 0;
    for (const Thing* one = kind(kindName); one && depth < 30; one = kind(one->base), ++depth)
        for (const Member& member : one->members)
            if (seen.insert(member.name).second) out.push_back(&member);
    return out;
}
bool Names::knows(const std::string& name) const {
    if (global.own(name) || libraries.count(name) || name == "Enum") return true;
    const auto found = values.find(name);
    if (found == values.end()) return false;
    for (const Member& one : found->second.members) if (!one.of) return true;
    return false;
}

} // namespace lua
