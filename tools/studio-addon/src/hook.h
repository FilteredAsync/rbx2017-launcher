// Puts a function of ours in place of one that a program file imports.
#pragma once

// Returns the function that was there, or nullptr when `module` does not
// import it (and then nothing changed). The name is the decorated one.
void* replaceImport(const wchar_t* module, const char* name, void* with);
