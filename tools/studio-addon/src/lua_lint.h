// What is wrong, or looks wrong, in a script.
#pragma once

#include "lua_types.h"

namespace lua {

struct Remark {
    enum Kind { Error, Unknown, Unused, Hidden, Never, Old, Member, Other };
    Kind kind;
    int at, end, line;
    std::string text;
};

std::vector<Remark> check(const Script& script, bool command = false);

} // namespace lua
