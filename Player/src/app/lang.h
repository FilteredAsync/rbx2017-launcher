// The player's language. T("English text") gives it; the English text is the
// key, and one without a translation stays English.
#pragma once
#include "ui/node.h"

namespace lang {
struct Language { const char* code; const char* name; };
const vector<Language>& all();
const string& code();                // "pt-br"
string chosen();                     // "": the PC's own
void use(const string& code);        // "" : the PC's own
string wordsFor(const string& text); // "" when there is none
string put(string text, const vector<string>& values); // {0}, {1}
string count(double n, const string& shown, const char* one, const char* many); // "3 days"
string server(const string& text);   // what the server says, already put together
string number(double n);             // 12,345
string timeText(i64 ms);             // 9:07 PM
string dayText(i64 ms, bool year, bool longMonth = false);
}

string T(const string& text);
inline string asWord(const string& s) { return s; }
inline string asWord(const char* s) { return s; }
inline string asWord(int n) { return str(n); }
inline string asWord(long long n) { return str(n); }
inline string asWord(double n) { return str(n); }
template <class... A> string T(const string& text, const A&... values) { return lang::put(T(text), {asWord(values)...}); }
// A sentence with links or bold names in it: {0}, {1} become the nodes.
vector<N> fill(const string& text, const vector<N>& nodes);
