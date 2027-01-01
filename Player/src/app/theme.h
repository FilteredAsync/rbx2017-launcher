// The look: Dark (the default) or Light, and a player's theme pack on top.
#pragma once
#include "ui/doc.h"

namespace theme {
struct Look { const char* id; const char* name; bool dark; };
const vector<Look>& looks();          // the two built in
const Look* find(const string& id);   // also for the names older launchers had; null: none
const Look& under(const Json& pack);  // the built-in one it stands on
// choice: a look's id, or a checked pack { id, base, dark, vars, css, assets }.
void apply(Document& d, const Json& choice);
void applyAll(const Json& choice);    // every window we have
Json saved();                         // the player's choice
void keep(const Json& choice);        // for the next start
bool dark();                          // the one in use
Color background();
void dress(Document& d);              // a new window: the sheets and the choice
}
