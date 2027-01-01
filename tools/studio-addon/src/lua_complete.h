// What could stand where the cursor is.
#pragma once

#include "lua_types.h"

namespace lua {

struct Choice {
    enum Kind { Local, Param, Function, Property, Event, Object, Class, Library, Enum, Keyword, Text, Type };
    Kind kind = Local;
    std::string name;   // what is shown
    std::string insert; // what is put in, from `at` on
    std::string detail; // "(name, timeout)", "BasePart"
    std::string about;
    int at = 0;
    long rank = 0;      // the smallest is the first
};

struct Completion {
    int at = 0;         // where the word starts; it ends at the cursor
    bool asked = false; // after . : or in a text: worth showing before anything is typed
    std::vector<Choice> choices;
};

struct Wish {
    int cursor = 0;
    bool command = false;                     // the command bar: also what only plugins may use
    const std::map<std::string, int>* picked = nullptr; // how often each name was chosen before
};

Completion complete(const Text& source, const Wish& wish, const Names& names, Place* place, Place::Node self);

// The function whose ( ) the cursor is in: "WaitForChild(name, timeout)", and
// which part of it is being written.
struct Hint { std::string text, about; int from = 0, to = 0, bracketAt = -1; };
Hint hint(const Text& source, int cursor, const Names& names, Place* place, Place::Node self);

// How well `typed` fits: 0 the same start, 1 other capitals, 2 the capitals of
// the words (wfc: WaitForChild), 3 somewhere in it, -1 not at all.
int fits(const std::string& name, const std::string& typed);

bool isName(const std::string& text); // can stand after a dot

} // namespace lua
