// What Roblox of 2017 knows: classes, kinds of values, libraries, enums.
#pragma once

#include <map>
#include <set>
#include <string>
#include <vector>

namespace lua {

struct Member {
    enum Kind { Property, Function, Event, Callback, Child };
    Kind kind = Property;
    std::string name, type, args, about;
    bool of = true;           // of one of them (part.Size); false: of the thing itself (Vector3.new)
    bool old = false, hidden = false, newer = false, readonly = false;
    int security = 0;         // 0: every script, 1: plugins and the command bar, 2: only Roblox's own
};

struct Thing {
    std::string name, base;
    std::vector<Member> members;
    std::map<std::string, size_t> index;
    bool old = false, hidden = false, newer = false, made = true, service = false; // made: Instance.new makes it
    Member& add(const Member& member); // or changes the one that is there
    const Member* own(const std::string& name) const;
};

struct Names {
    std::map<std::string, Thing> classes, values, libraries; // values: Vector3, RBXScriptSignal...
    std::map<std::string, std::vector<std::string>> enums;
    std::set<std::string> oldItems;           // "Material.Air": still there, no longer offered
    std::set<std::string> newer, newerItems;  // understood, but not offered
    std::set<std::string> everywhere;         // every member of any class
    std::map<std::string, int> common;        // name -> place in the list of the most used
    Thing global;

    void addDump(const std::string& text);              // Studio's API list
    void addNames(const std::string& text, bool newer); // names-2017.txt, names-newer.txt
    void addSummaries(const std::string& xml);          // the sentences of Studio's ReflectionMetadata.xml
    void finish();

    const Thing* kind(const std::string& name) const;   // a class
    const Member* member(const std::string& kind, const std::string& name) const; // of a class, with those it is made from
    bool isA(const std::string& kind, const std::string& base) const;
    std::vector<const Member*> all(const std::string& kind) const;
    bool knows(const std::string& global) const;        // a name every script has
};

} // namespace lua
