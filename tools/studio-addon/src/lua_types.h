// What a value in a script is, as far as that can be told without running it.
#pragma once

#include "lua_names.h"
#include "lua_syntax.h"

namespace lua {

// The place that is open. A Node of 0 is no object.
struct Place {
    typedef uintptr_t Node;
    virtual ~Place() {}
    virtual Node root() = 0; // game
    virtual std::string name(Node node) = 0;
    virtual std::string kind(Node node) = 0; // its class
    virtual Node parent(Node node) = 0;
    virtual std::vector<Node> children(Node node) = 0;
    virtual bool source(Node node, Text* text) = 0;
};

class Script;

struct Type {
    enum Kind { Unknown, Nil, Boolean, Number, String, Function, Table, List, Object, Value, Library, Enums, Enum, EnumItem, Pairs };
    Kind kind = Unknown;
    std::string name;              // of a class, a kind of value, a library, an enum
    Place::Node node = 0;          // the very object in the place
    bool sure = false;             // that class and no other; else it may be one made from it, or a guess
    const Member* member = nullptr; // the function or event of Roblox's it is
    std::string owner;             // the class that has it
    std::shared_ptr<Type> element; // of a List or Pairs; the object a function belongs to
    const Script* of = nullptr;    // where the next ones are from
    const Expr* table = nullptr;
    const Local* local = nullptr;
    const lua::Function* function = nullptr;
    const Note* note = nullptr;
    std::shared_ptr<Type> meta;    // of a table with setmetatable

    explicit operator bool() const { return kind != Unknown; }
    std::string shown() const;     // "Part", "number"
};

struct Entry { std::string name; Type type; const Member* member = nullptr; int uses = 0; }; // a member of a value

class Script {
public:
    Script(const Text& source, const Names& names, Place* place, Place::Node self);
    ~Script();
    const Chunk& chunk() const { return *chunk_; }
    const Names& names() const { return names_; }
    Place* place() const { return place_; }
    Place::Node self() const { return self_; }

    Type typeOf(const Expr* e) const;
    Type typeOf(const Local* local) const;
    Type member(const Type& type, const std::string& name) const; // type.name, Unknown when there is none
    std::vector<Entry> members(const Type& type) const;           // all of them, own ones first
    Type named(const std::string& type) const;                    // "Vector3", "list of Player", "Enum.Material"
    Type child(const Type& type, const std::string& name) const;  // an object in it
    Type resultOf(const Expr* call) const;
    static const Expr* bare(const Expr* e) { while (e && e->kind == Expr::Paren) e = e->a; return e; }

private:
    Type compute(const Expr* e) const;
    Type computeLocal(const Local* local) const;
    Type noted(const Note* note, int depth = 0) const;
    Type object(Place::Node node, bool sure = true) const;
    Type global(const std::string& name) const;
    Type argumentType(const lua::Function* f, int index) const; // of a parameter, by where the function goes
    Type itemOf(const Type& list, int index) const; // for a, b in list
    Type module(Place::Node node) const;
    void tableFields(const Type& type, std::vector<std::pair<std::string, const Field*>>* out) const;
    Type fieldType(const Field& field) const;

    std::unique_ptr<Chunk> chunk_;
    const Names& names_;
    Place* place_;
    Place::Node self_;
    mutable std::map<const Expr*, Type> known_;
    mutable std::map<const Local*, Type> knownLocals_;
    mutable std::set<const void*> busy_;
    mutable std::map<Place::Node, std::unique_ptr<Script>> modules_;
    const Script* user_ = nullptr; // the script that requires this one
};

} // namespace lua
