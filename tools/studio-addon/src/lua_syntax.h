// Reads Lua 5.1 and Luau into a tree. It never gives up: what does not fit is
// noted and the rest is still read, so half written scripts can be looked at.
// No Qt here and in the other lua_ files: tools/studio-tests.js runs them too.
#pragma once

#include <deque>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace lua {

typedef std::u16string Text; // places in it are the editor's own

std::string narrow(const Text& text); // UTF-8
Text wide(const std::string& utf8);

struct Token {
    enum Kind { End, Name, Keyword, Number, String, Piece, Op, Comment, Bad };
    Kind kind;
    int at, end, line; // line counts from 1
    std::string word;  // of a Name, Keyword or Op
    bool more = false; // a Piece (of `text {value}`) with a value after it; an unfinished String or Comment
};

// --!lua51 at the top: nothing newer than Lua 5.1 is understood.
enum class Mode { Unmarked, Luau, Backports, Old };
Mode modeOf(const Text& source);

std::vector<Token> lex(const Text& source, bool luau, std::vector<Token>* comments = nullptr);

struct Problem { int at, end, line; std::string text; };

struct Expr;
struct Function;
struct Note;

struct Local {
    enum Kind { Variable, Constant, Func, Param, Loop, Self };
    Kind kind;
    std::string name;
    int at, end, line;
    int from = 0, until = 0; // where in the text it can be used
    Expr* value = nullptr;   // what it is set to first
    int index = 0;           // which result of that
    Note* note = nullptr;    // : Type
    Function* owner = nullptr; // the function it is a parameter of
    Local* hides = nullptr;  // another one of the same name that is still there
    int reads = 0, writes = 0;
    bool loopPairs = false;  // the names of "for a, b in ..."
};

struct Note { // a type as it is written
    enum Kind { Named, Table, List, Func, Other };
    Kind kind = Other;
    std::string name;
    int at = 0, end = 0;
    std::vector<std::pair<std::string, Note*>> fields;
    Note* element = nullptr;
    std::vector<Note*> args; // of Name<...>
};

struct Block;

struct Expr {
    enum Kind { Bad, Nil, True, False, Number, String, Interp, Vararg, Func, Name, Index, Key, Call, Method, Table, Binary, Unary, Paren, Cast, Choice };
    Kind kind;
    int at, end, line;
    std::string name;            // of a Name, Index, Method; the text of a String; the operator
    int nameAt = 0, nameEnd = 0;
    char dot = 0;                // . or : before the name
    Expr *a = nullptr, *b = nullptr, *c = nullptr;
    std::vector<Expr*> list, keys; // arguments; values and keys of a table (key nullptr: by place)
    Function* function = nullptr;
    Local* local = nullptr;      // of a Name; nullptr: a global
    Note* note = nullptr;
    int bracketAt = 0;           // of a call: where ( is
};

struct Stat {
    enum Kind { Bad, Local, Assign, Compound, Call, Do, While, Repeat, If, Count, Each, Func, LocalFunc, Return, Break, Continue, Type };
    Kind kind;
    int at, end, line;
    std::vector<lua::Local*> locals;
    std::vector<Expr*> targets, values;
    std::vector<Block*> blocks;
    std::vector<Expr*> conditions;
    Function* function = nullptr;
};

struct Block { int at = 0, end = 0; std::vector<Stat*> stats; };

struct Function {
    int at = 0, end = 0;
    std::vector<Local*> params;
    bool vararg = false;
    Block* body = nullptr;
    std::vector<std::vector<Expr*>> returns;
    Note* returnNote = nullptr;
    Expr* self = nullptr;     // Thing of "function Thing:Name()"
    Expr* call = nullptr;     // the call it is an argument of, and where
    int argument = 0;
    Expr* target = nullptr;   // what it is assigned to
    Function* outer = nullptr;
};

struct Field { std::string name; Expr* value; Function* function; int at; }; // thing.name = value

struct Chunk {
    Text source;
    Mode mode;
    Function* main = nullptr;
    std::vector<Token> tokens, comments;
    std::vector<Problem> errors;
    std::vector<Local*> locals;       // in the order of the text
    std::vector<Expr*> names;         // every Name
    std::vector<Expr*> members;       // every Index and Method
    std::vector<Expr*> calls;
    std::map<const Local*, std::vector<Field>> fields;   // thing.name = value on a local
    std::map<std::string, std::vector<Field>> globalFields;
    std::map<std::string, Expr*> globals;  // set in this script: name -> first value (may be nullptr)
    std::map<std::string, Note*> types;    // type Name = ...
    Note* cursorNote = nullptr;       // set when the word kCursor is a type

    std::deque<Expr> exprs; // the memory of all this
    std::deque<Stat> stats;
    std::deque<Block> blocks;
    std::deque<Function> functions;
    std::deque<Local> localStore;
    std::deque<Note> notes;
};

extern const char* const kCursor; // the word completion puts where the cursor is

std::unique_ptr<Chunk> parse(const Text& source);

// For colors: one line, and what the line before left open (0: nothing).
struct Span { int at, end; enum Kind { Keyword, Builtin, Function, String, Number, Operator, Comment } kind; };
std::vector<Span> colorLine(const Text& line, int before, int* after, bool luau);

bool isKeyword(const std::string& word);

} // namespace lua
