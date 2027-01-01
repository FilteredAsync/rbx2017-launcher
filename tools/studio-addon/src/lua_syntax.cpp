#include "lua_syntax.h"

#include <algorithm>
#include <cstring>
#include <set>

namespace lua {

const char* const kCursor = "__cursor__";

std::string narrow(const Text& text) {
    std::string out;
    for (size_t i = 0; i < text.size(); ++i) {
        unsigned c = text[i];
        if (c >= 0xD800 && c < 0xDC00 && i + 1 < text.size() && text[i + 1] >= 0xDC00 && text[i + 1] < 0xE000) c = 0x10000 + ((c - 0xD800) << 10) + (text[++i] - 0xDC00);
        if (c < 0x80) out += char(c);
        else if (c < 0x800) { out += char(0xC0 | c >> 6); out += char(0x80 | (c & 63)); }
        else if (c < 0x10000) { out += char(0xE0 | c >> 12); out += char(0x80 | (c >> 6 & 63)); out += char(0x80 | (c & 63)); }
        else { out += char(0xF0 | c >> 18); out += char(0x80 | (c >> 12 & 63)); out += char(0x80 | (c >> 6 & 63)); out += char(0x80 | (c & 63)); }
    }
    return out;
}

Text wide(const std::string& s) {
    Text out;
    for (size_t i = 0; i < s.size();) {
        const unsigned char c = s[i];
        const int more = c < 0x80 ? 0 : c >= 0xF0 ? 3 : c >= 0xE0 ? 2 : c >= 0xC0 ? 1 : 0;
        unsigned value = more == 3 ? c & 7 : more == 2 ? c & 15 : more == 1 ? c & 31 : c;
        ++i;
        for (int k = 0; k < more && i < s.size() && (s[i] & 0xC0) == 0x80; ++k) value = value << 6 | (s[i++] & 63);
        if (value >= 0x10000) { value -= 0x10000; out += char16_t(0xD800 + (value >> 10)); out += char16_t(0xDC00 + (value & 0x3FF)); }
        else out += char16_t(value);
    }
    return out;
}

static bool isDigit(char16_t c) { return c >= '0' && c <= '9'; }
static bool isLetter(char16_t c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_'; }
static bool isSpace(char16_t c) { return c == ' ' || (c >= 9 && c <= 13) || c == 0xFEFF || c == 0x2029 || c == 0xA0; }

bool isKeyword(const std::string& word) {
    static const std::set<std::string> all = {"and", "break", "do", "else", "elseif", "end", "false", "for", "function", "if", "in", "local", "nil", "not", "or", "repeat", "return", "then", "true", "until", "while"};
    return all.count(word) > 0;
}

Mode modeOf(const Text& source) {
    size_t at = 0;
    while (at < source.size() && at < 2000) {
        size_t end = std::min(source.find(u'\n', at), source.size());
        const size_t next = end + 1;
        while (at < end && isSpace(source[at])) ++at;
        while (end > at && isSpace(source[end - 1])) --end;
        if (at < end) {
            if (source.compare(at, 2, u"--") != 0) return Mode::Unmarked;
            if (source.compare(at, 3, u"--!") == 0) {
                size_t from = at + 3;
                while (from < end && isSpace(source[from])) ++from;
                std::string word;
                while (from < end && (isLetter(source[from]) || isDigit(source[from]))) word += char(tolower(source[from++]));
                if (word == "lua51") return Mode::Old;
                if (word == "backports") return Mode::Backports;
                for (const char* one : {"luau", "strict", "nonstrict", "nocheck", "native", "optimize"}) if (word == one) return Mode::Luau;
            } else if (at + 2 < end && source[at + 2] == '[') {
                size_t k = at + 3;
                while (k < end && source[k] == '=') ++k;
                if (k < end && source[k] == '[') return Mode::Unmarked;
            }
        }
        at = next;
    }
    return Mode::Unmarked;
}

// [[ or [==[ at `at`: the number of =, else -1.
static int longBracket(const Text& s, size_t at) {
    if (at >= s.size() || s[at] != '[') return -1;
    size_t k = at + 1;
    while (k < s.size() && s[k] == '=') ++k;
    return k < s.size() && s[k] == '[' ? int(k - at - 1) : -1;
}
static size_t longEnd(const Text& s, size_t from, int level) { // after the closing one, npos: none
    const Text close = Text(1, u']') + Text(level, u'=') + u']';
    const size_t found = s.find(close, from);
    return found == Text::npos ? found : found + close.size();
}

std::vector<Token> lex(const Text& s, bool luau, std::vector<Token>* comments) {
    std::vector<Token> out;
    std::vector<int> braces; // open { inside each `value} being read
    const int size = int(s.size());
    int at = 0, line = 1;
    auto add = [&](Token::Kind kind, int from, int end, int first) -> Token& {
        out.push_back(Token{kind, from, end, first, std::string()});
        return out.back();
    };
    auto piece = [&](int from) { // from: ` or }
        int k = from + 1, first = line;
        while (k < size && s[k] != '`' && s[k] != '{') {
            if (s[k] == '\\') ++k;
            if (k < size && s[k] == '\n') ++line;
            ++k;
        }
        const bool more = k < size && s[k] == '{';
        Token& token = add(k < size ? Token::Piece : Token::Bad, from, std::min(k + 1, size), first);
        token.more = more;
        if (token.kind == Token::Bad) token.word = "Unfinished text";
        if (more) braces.push_back(0);
        at = std::min(k + 1, size);
    };
    while (at < size) {
        const char16_t c = s[at];
        if (c == '\n') { ++line; ++at; continue; }
        if (isSpace(c)) { ++at; continue; }
        const int from = at, first = line;
        if (c == '-' && at + 1 < size && s[at + 1] == '-') {
            const int level = longBracket(s, at + 2);
            bool open = false;
            if (level >= 0) {
                const size_t end = longEnd(s, at + 4 + level, level);
                open = end == Text::npos;
                at = open ? size : int(end);
            } else {
                while (at < size && s[at] != '\n') ++at;
            }
            line += int(std::count(s.begin() + from, s.begin() + at, u'\n'));
            if (comments) { comments->push_back(Token{Token::Comment, from, at, first, std::string()}); comments->back().more = open; }
            if (open) add(Token::Bad, from, std::min(from + 4 + level, size), first).word = "Unfinished comment";
            continue;
        }
        if (isLetter(c)) {
            std::string word;
            while (at < size && (isLetter(s[at]) || isDigit(s[at]))) word += char(s[at++]);
            Token& token = add(isKeyword(word) ? Token::Keyword : Token::Name, from, at, first);
            token.word = word;
            continue;
        }
        if (isDigit(c) || (c == '.' && at + 1 < size && isDigit(s[at + 1]))) {
            const bool hex = c == '0' && at + 1 < size && (s[at + 1] == 'x' || s[at + 1] == 'X'), bits = luau && c == '0' && at + 1 < size && (s[at + 1] == 'b' || s[at + 1] == 'B');
            while (at < size && (isDigit(s[at]) || isLetter(s[at]) || s[at] == '.')) {
                if (s[at] == '.' && at + 1 < size && s[at + 1] == '.') break;
                const bool power = !hex && (s[at] == 'e' || s[at] == 'E');
                ++at;
                if (power && at < size && (s[at] == '+' || s[at] == '-')) ++at;
            }
            std::string word;
            for (int k = from; k < at; ++k) if (s[k] != '_') word += s[k] < 128 ? char(s[k]) : '?';
            size_t good = 0;
            if (hex) good = word.size() > 2 && word.find_first_not_of("0123456789abcdefABCDEF", 2) == std::string::npos ? word.size() : 0;
            else if (bits) good = word.size() > 2 && word.find_first_not_of("01", 2) == std::string::npos ? word.size() : 0;
            else {
                size_t k = 0, digits = 0;
                while (k < word.size() && isDigit(word[k])) ++k, ++digits;
                if (k < word.size() && word[k] == '.') { ++k; while (k < word.size() && isDigit(word[k])) ++k, ++digits; }
                if (k < word.size() && (word[k] == 'e' || word[k] == 'E')) {
                    ++k;
                    if (k < word.size() && (word[k] == '+' || word[k] == '-')) ++k;
                    const size_t start = k;
                    while (k < word.size() && isDigit(word[k])) ++k;
                    if (k == start) digits = 0;
                }
                good = digits ? k : 0;
            }
            const bool fine = good == word.size() && (luau || word.size() == size_t(at - from));
            Token& token = add(fine ? Token::Number : Token::Bad, from, at, first);
            token.word = fine ? word : "This is not a number";
            continue;
        }
        if (c == '"' || c == '\'') {
            ++at;
            bool closed = false;
            while (at < size && s[at] != '\n') {
                if (s[at] == '\\') {
                    ++at;
                    if (at < size && s[at] == 'z' && luau) { ++at; while (at < size && isSpace(s[at])) { if (s[at] == '\n') ++line; ++at; } continue; }
                    if (at < size && s[at] == '\r') ++at;
                    if (at < size && s[at] == '\n') ++line;
                    if (at < size) ++at;
                    continue;
                }
                if (s[at++] == c) { closed = true; break; }
            }
            Token& token = add(Token::String, from, at, first);
            token.more = !closed;
            continue;
        }
        const int level = longBracket(s, at);
        if (level >= 0) {
            const size_t end = longEnd(s, at + 2 + level, level);
            at = end == Text::npos ? size : int(end);
            line += int(std::count(s.begin() + from, s.begin() + at, u'\n'));
            Token& token = add(Token::String, from, at, first);
            token.more = end == Text::npos;
            continue;
        }
        if (luau && c == '`') { piece(at); continue; }
        if (!braces.empty() && c == '}' && braces.back() == 0) { braces.pop_back(); piece(at); continue; }
        if (!braces.empty() && c == '{') ++braces.back();
        if (!braces.empty() && c == '}') --braces.back();
        static const char* const newer[] = {"..=", "//=", "+=", "-=", "*=", "/=", "%=", "^=", "//", "->", "::"};
        static const char* const old[] = {"...", "..", "==", "~=", "<=", ">="};
        std::string word;
        auto fits = [&](const char* op) { int k = 0; while (op[k] && at + k < size && s[at + k] == char16_t(op[k])) ++k; return !op[k]; };
        if (fits("...")) word = "...";
        if (word.empty() && luau) for (const char* op : newer) if (word.empty() && fits(op)) word = op;
        for (const char* op : old) if (word.empty() && fits(op)) word = op;
        if (word.empty() && c && c < 128 && strchr("+-*/%^#<>=(){}[];:,.", char(c))) word = std::string(1, char(c));
        if (word.empty() && luau && c && c < 128 && strchr("|&?@", char(c))) word = std::string(1, char(c));
        if (word.empty()) { ++at; add(Token::Bad, from, at, first).word = "This sign has no meaning here"; continue; }
        at += int(word.size());
        add(Token::Op, from, at, first).word = word;
    }
    out.push_back(Token{Token::End, size, size, line, std::string()});
    return out;
}

// ---- the parser ----------------------------------------------------------------

namespace {

struct Parser {
    Chunk& chunk;
    const std::vector<Token>& tokens;
    const bool luau;
    size_t at = 0;
    int depth = 0;
    Function* function = nullptr;
    std::vector<Local*> scope;            // what can be used here, the newest last
    std::vector<int> loops;               // whether break is allowed, per function
    Token none;

    explicit Parser(Chunk& c) : chunk(c), tokens(c.tokens), luau(c.mode != Mode::Old) {}

    const Token& now() const { return tokens[at]; }
    const Token& ahead(size_t k = 1) const { return tokens[std::min(at + k, tokens.size() - 1)]; }
    int before() const { return at ? tokens[at - 1].end : 0; } // where the last token ended
    bool is(const char* word) const { return (now().kind == Token::Op || now().kind == Token::Keyword) && now().word == word; }
    bool isName(const char* word) const { return now().kind == Token::Name && now().word == word; }
    void next() { if (now().kind != Token::End) ++at; }
    bool take(const char* word) { if (!is(word)) return false; next(); return true; }

    std::string shown(const Token& token) const {
        if (token.kind == Token::End) return "the end of the script";
        std::string text = narrow(chunk.source.substr(token.at, std::min(token.end - token.at, 30)));
        text = text.substr(0, text.find('\n'));
        return "'" + text + "'";
    }
    void fault(const Token& token, const std::string& text) {
        // One place, one message: what follows from it would only confuse.
        if (!chunk.errors.empty() && chunk.errors.back().at >= token.at) return;
        int from = token.at, end = token.end, line = token.line;
        if (token.kind == Token::End && at) { from = tokens[at - 1].at; end = tokens[at - 1].end; line = tokens[at - 1].line; }
        chunk.errors.push_back(Problem{from, std::max(end, from + 1), line, token.kind == Token::Bad ? token.word : text});
    }
    void expect(const char* word, const std::string& why) { if (!take(word)) fault(now(), "Expected '" + std::string(word) + "' " + why + ", got " + shown(now())); }
    // `end` and the like: says which line it belongs to.
    void close(const char* word, const Token& opener) {
        if (take(word)) return;
        fault(now(), "Expected '" + std::string(word) + "' for the '" + opener.word + "' in line " + std::to_string(opener.line) + ", got " + shown(now()));
    }

    Expr* expr(Expr::Kind kind, int from, int line) {
        chunk.exprs.push_back(Expr{kind, from, from, line});
        return &chunk.exprs.back();
    }
    Expr* done(Expr* e) { e->end = std::max(e->at, before()); return e; }
    Stat* stat(Stat::Kind kind) { chunk.stats.push_back(Stat{kind, now().at, now().end, now().line}); return &chunk.stats.back(); }
    Note* note(Note::Kind kind) { chunk.notes.emplace_back(); chunk.notes.back().kind = kind; chunk.notes.back().at = now().at; return &chunk.notes.back(); }

    Local* declare(Local::Kind kind, const std::string& name, const Token& where) {
        chunk.localStore.emplace_back();
        Local* one = &chunk.localStore.back();
        one->kind = kind; one->name = name; one->at = where.at; one->end = where.end; one->line = where.line;
        chunk.locals.push_back(one);
        return one;
    }
    void open(Local* one, int from) { // it can be used from here on
        one->from = from;
        one->until = int(chunk.source.size());
        for (size_t i = scope.size(); i-- > 0;) if (scope[i]->name == one->name) { one->hides = scope[i]; break; }
        scope.push_back(one);
    }
    void shut(size_t size, int until) { while (scope.size() > size) { scope.back()->until = until; scope.pop_back(); } }
    Local* find(const std::string& name) const {
        for (size_t i = scope.size(); i-- > 0;) if (scope[i]->name == name) return scope[i];
        return nullptr;
    }

    // ---- types: read, not checked
    Note* type() {
        Note* out = unionType();
        out->end = before();
        return out;
    }
    Note* unionType() {
        if (is("|") || is("&")) next();
        Note* first = simpleType();
        while (true) {
            if (is("?")) { next(); continue; }
            if (is("|") || is("&")) {
                next();
                Note* other = simpleType();
                if (first->kind == Note::Named && first->name == "nil") first = other; // nil | Part
                continue;
            }
            return first;
        }
    }
    Note* simpleType() {
        struct Deeper { int& d; explicit Deeper(int& v) : d(v) { ++d; } ~Deeper() { --d; } } deeper(depth);
        Note* out = note(Note::Other);
        if (depth > 180) { next(); return out; }
        if (now().kind == Token::Name || is("nil") || is("true") || is("false")) {
            out->kind = Note::Named;
            out->name = now().word;
            if (out->name == kCursor) chunk.cursorNote = out;
            next();
            if (out->name == "typeof" && is("(")) { next(); expression(); expect(")", "after typeof"); out->kind = Note::Other; return out; }
            while (is(".") && ahead().kind == Token::Name) { next(); out->name += "." + now().word; next(); }
            if (is("<")) {
                next();
                while (!is(">") && now().kind != Token::End) {
                    const size_t start = at;
                    if (is("...")) next();
                    out->args.push_back(unionType());
                    if (is("...")) next();
                    if (!take(",") && !is(">")) { if (at == start) next(); break; }
                }
                expect(">", "after the types");
            }
            if (is("...")) next(); // T...
            return out;
        }
        if (now().kind == Token::String) { next(); return out; }
        if (is("{")) {
            const Token opener = now();
            next();
            out->kind = Note::Table;
            while (!is("}") && now().kind != Token::End) {
                const size_t start = at;
                if ((isName("read") || isName("write")) && (ahead().kind == Token::Name || ahead().word == "[")) next();
                if (is("[")) { next(); unionType(); expect("]", "after the type of the keys"); expect(":", "before the type"); out->element = unionType(); }
                else if (now().kind == Token::Name && ahead().word == ":" && ahead().kind == Token::Op) { const std::string name = now().word; next(); next(); out->fields.emplace_back(name, unionType()); }
                else { out->kind = Note::List; out->element = unionType(); }
                if (!take(",") && !take(";") && !is("}")) { fault(now(), "Expected '}' after the type, got " + shown(now())); if (at == start) next(); break; }
            }
            close("}", opener);
            return out;
        }
        if (is("(") || is("<")) {
            if (is("<")) { while (!is(">") && now().kind != Token::End) next(); take(">"); }
            expect("(", "before the types");
            Note* first = nullptr;
            int count = 0;
            while (!is(")") && now().kind != Token::End) {
                const size_t start = at;
                if (is("...")) next();
                if (now().kind == Token::Name && ahead().kind == Token::Op && ahead().word == ":") { next(); next(); }
                if (!is(")")) { first = unionType(); ++count; }
                if (is("...")) next();
                if (!take(",") && !is(")")) { fault(now(), "Expected ')' after the types, got " + shown(now())); if (at == start) next(); break; }
            }
            take(")");
            if (take("->")) { out->kind = Note::Func; out->element = unionType(); return out; }
            return count == 1 && first ? first : out;
        }
        if (is("...")) { next(); return unionType(); }
        fault(now(), "Expected a type, got " + shown(now()));
        return out;
    }
    Note* maybeType() { return luau && take(":") ? type() : nullptr; }

    // ---- expressions
    Expr* bad() { Expr* e = expr(Expr::Bad, now().at, now().line); e->end = e->at; return e; }

    Function* functionBody(const Token& opener, Expr* self, bool method) {
        chunk.functions.emplace_back();
        Function* f = &chunk.functions.back();
        f->at = opener.at;
        f->outer = function;
        f->self = self;
        Function* const outer = function;
        const size_t outside = scope.size();
        if (luau && is("<")) { while (!is(">") && !is("(") && now().kind != Token::End) next(); take(">"); }
        const int from = now().at;
        expect("(", "after 'function'");
        if (method) { Local* one = declare(Local::Self, "self", opener); one->owner = f; f->params.push_back(one); }
        while (!is(")") && now().kind != Token::End) {
            if (is("...")) { next(); f->vararg = true; if (luau && take(":")) { type(); if (is("...")) next(); } break; }
            if (now().kind != Token::Name) { fault(now(), "Expected the name of a parameter, got " + shown(now())); break; }
            Local* one = declare(Local::Param, now().word, now());
            one->owner = f;
            next();
            one->note = maybeType();
            f->params.push_back(one);
            if (!take(",")) break;
        }
        expect(")", "after the parameters");
        if (luau && (take(":") || take("->"))) f->returnNote = type();
        for (Local* one : f->params) open(one, from);
        function = f;
        loops.push_back(0);
        f->body = block();
        loops.pop_back();
        function = outer;
        const int end = now().at;
        close("end", opener);
        shut(outside, end);
        f->end = before();
        return f;
    }

    Expr* table() {
        Expr* e = expr(Expr::Table, now().at, now().line);
        const Token opener = now();
        next();
        while (!is("}") && now().kind != Token::End) {
            const size_t start = at;
            Expr* key = nullptr;
            if (is("[")) {
                next();
                key = expression();
                expect("]", "after the key");
                expect("=", "after the key");
            } else if (now().kind == Token::Name && ahead().kind == Token::Op && ahead().word == "=") {
                key = expr(Expr::String, now().at, now().line);
                key->name = now().word;
                key->end = now().end;
                next(); next();
            }
            Expr* value = expression();
            if (value->kind == Expr::Func && key && key->kind == Expr::String) value->function->target = key;
            e->keys.push_back(key);
            e->list.push_back(value);
            if (take(",") || take(";")) continue;
            if (!is("}")) {
                if (now().kind != Token::End) fault(now(), "Expected ',' or '}' in the table of line " + std::to_string(opener.line) + ", got " + shown(now()));
                if (now().kind == Token::Keyword && !is("function") && !is("not") && !is("nil") && !is("true") && !is("false")) break; // the table was never closed
                if (at == start) next();
            }
        }
        close("}", opener);
        return done(e);
    }

    static std::string unquoted(const Text& source, const Token& token) {
        Text text = source.substr(token.at, token.end - token.at);
        if (!text.empty() && text[0] == '[') {
            const int level = longBracket(text, 0);
            text = text.substr(std::min(text.size(), size_t(level + 2)));
            if (!token.more && text.size() >= size_t(level + 2)) text.resize(text.size() - level - 2);
        } else {
            text = text.substr(1);
            if (!token.more && !text.empty()) text.pop_back();
        }
        return narrow(text);
    }
    Expr* string() {
        Expr* e = expr(Expr::String, now().at, now().line);
        e->name = unquoted(chunk.source, now());
        if (now().more) fault(now(), "This text has no end");
        next();
        return done(e);
    }

    void arguments(Expr* call) {
        call->bracketAt = now().at;
        if (now().kind == Token::String) call->list.push_back(string());
        else if (is("{")) call->list.push_back(table());
        else {
            const Token opener = now();
            next();
            while (!is(")") && now().kind != Token::End) {
                const size_t start = at;
                Expr* one = expression();
                if (one->kind == Expr::Func) { one->function->call = call; one->function->argument = int(call->list.size()); }
                call->list.push_back(one);
                if (take(",")) { if (is(")")) fault(now(), "Expected a value after ',', got ')'"); continue; }
                if (at == start) break;
                break;
            }
            if (!take(")")) fault(now(), "Expected ')' for the '(' in line " + std::to_string(opener.line) + ", got " + shown(now()));
        }
        done(call);
        chunk.calls.push_back(call);
    }

    Expr* primary() {
        Expr* e;
        if (now().kind == Token::Name) {
            e = expr(Expr::Name, now().at, now().line);
            e->name = now().word;
            e->nameAt = now().at; e->nameEnd = now().end;
            e->local = find(e->name);
            if (e->local) ++e->local->reads;
            chunk.names.push_back(e);
            next();
            done(e);
        } else if (is("(")) {
            const Token opener = now();
            e = expr(Expr::Paren, now().at, now().line);
            next();
            e->a = expression();
            if (!take(")")) fault(now(), "Expected ')' for the '(' in line " + std::to_string(opener.line) + ", got " + shown(now()));
            done(e);
        } else {
            fault(now(), "Expected a value, got " + shown(now()));
            return bad();
        }
        while (true) {
            if (is(".") || is(":")) {
                const char dot = now().word[0];
                if (dot == ':' && ahead().kind != Token::Name) {
                    next();
                    fault(now(), "Expected the name of a function after ':', got " + shown(now()));
                    return e;
                }
                next();
                Expr* index = expr(dot == ':' ? Expr::Method : Expr::Index, e->at, now().line);
                index->a = e;
                index->dot = dot;
                index->nameAt = now().at; index->nameEnd = now().end;
                // A keyword on another line starts something new: "door." is only half written.
                if (now().kind != Token::Name) {
                    fault(now(), "Expected a name after '.', got " + shown(now()));
                    index->nameEnd = index->nameAt = before();
                    return done(index);
                }
                index->name = now().word;
                next();
                done(index);
                chunk.members.push_back(index);
                e = index;
                if (dot == ':') {
                    if (is("(") || is("{") || now().kind == Token::String) {
                        Expr* call = expr(Expr::Call, e->at, e->line);
                        call->a = e;
                        arguments(call);
                        e = call;
                    } else {
                        fault(now(), "Expected '(' after the name of a function, got " + shown(now()));
                        return e;
                    }
                }
            } else if (is("[")) {
                next();
                Expr* key = expr(Expr::Key, e->at, e->line);
                key->a = e;
                key->b = expression();
                expect("]", "after the key");
                e = done(key);
            } else if (is("(") || is("{") || now().kind == Token::String) {
                // In Lua 5.1 a ( on the next line is an error; Luau takes it as the call.
                Expr* call = expr(Expr::Call, e->at, now().line);
                call->a = e;
                arguments(call);
                e = call;
            } else {
                return e;
            }
        }
    }

    Expr* simple() {
        const Token& t = now();
        if (t.kind == Token::Number) { Expr* e = expr(Expr::Number, t.at, t.line); e->name = t.word; next(); return done(e); }
        if (t.kind == Token::String) return string();
        if (t.kind == Token::Piece) {
            Expr* e = expr(Expr::Interp, t.at, t.line);
            while (now().kind == Token::Piece && now().more) {
                next();
                e->list.push_back(expression());
                if (now().kind != Token::Piece) { fault(now(), "Expected '}' in the text, got " + shown(now())); return done(e); }
            }
            next();
            return done(e);
        }
        for (auto one : {std::make_pair("nil", Expr::Nil), std::make_pair("true", Expr::True), std::make_pair("false", Expr::False)})
            if (is(one.first)) { Expr* e = expr(one.second, t.at, t.line); next(); return done(e); }
        if (is("...")) {
            Expr* e = expr(Expr::Vararg, t.at, t.line);
            if (function && !function->vararg) fault(t, "'...' only works in a function that has it as a parameter");
            next();
            return done(e);
        }
        if (is("{")) return table();
        if (is("function")) {
            Expr* e = expr(Expr::Func, t.at, t.line);
            const Token opener = t;
            next();
            e->function = functionBody(opener, nullptr, false);
            return done(e);
        }
        if (luau && is("if")) {
            Expr* e = expr(Expr::Choice, t.at, t.line);
            next();
            expression();
            expect("then", "after the condition");
            e->a = expression();
            while (is("elseif")) { next(); expression(); expect("then", "after the condition"); expression(); }
            expect("else", "in the value that starts with 'if'");
            e->b = expression();
            return done(e);
        }
        return primary();
    }

    static int left(const std::string& op) {
        static const std::map<std::string, int> all = {{"or", 1}, {"and", 2}, {"<", 3}, {">", 3}, {"<=", 3}, {">=", 3}, {"~=", 3}, {"==", 3}, {"..", 5}, {"+", 6}, {"-", 6}, {"*", 7}, {"/", 7}, {"//", 7}, {"%", 7}, {"^", 10}};
        const auto found = all.find(op);
        return found == all.end() ? 0 : found->second;
    }
    static int right(const std::string& op) { return op == ".." ? 4 : op == "^" ? 9 : left(op); }

    Expr* expression(int limit = 0) {
        struct Deeper { int& d; explicit Deeper(int& v) : d(v) { ++d; } ~Deeper() { --d; } } deeper(depth);
        if (depth > 180) { fault(now(), "This is nested too deeply"); next(); return bad(); }
        Expr* e;
        if (is("not") || is("-") || is("#")) {
            e = expr(Expr::Unary, now().at, now().line);
            e->name = now().word;
            next();
            e->a = expression(8);
            done(e);
        } else {
            e = simple();
        }
        while (luau && is("::")) {
            Expr* cast = expr(Expr::Cast, e->at, e->line);
            next();
            cast->a = e;
            cast->note = type();
            e = done(cast);
        }
        while ((now().kind == Token::Op || now().kind == Token::Keyword) && left(now().word) > limit) {
            Expr* two = expr(Expr::Binary, e->at, now().line);
            two->name = now().word;
            two->nameAt = now().at; two->nameEnd = now().end;
            next();
            two->a = e;
            two->b = expression(right(two->name));
            e = done(two);
        }
        return e;
    }
    std::vector<Expr*> expressions() {
        std::vector<Expr*> out;
        do out.push_back(expression()); while (take(","));
        return out;
    }

    // ---- statements
    bool blockEnds() const { return now().kind == Token::End || is("end") || is("else") || is("elseif") || is("until"); }

    void statements(Block* b) {
        while (!blockEnds()) {
            const size_t start = at;
            Stat* s = statement();
            if (s) { s->end = std::max(s->at, before()); b->stats.push_back(s); }
            while (take(";")) {}
            if (at != start) continue;
            // Nothing here fits: leave out this word.
            const bool text = is(":") && at && tokens[at - 1].kind == Token::String;
            fault(now(), text ? "A text needs ( ) around it before a ':'" : "This does not belong here: " + shown(now()));
            next();
        }
    }
    Block* block() {
        chunk.blocks.emplace_back();
        Block* b = &chunk.blocks.back();
        b->at = before();
        const size_t outside = scope.size();
        statements(b);
        b->end = now().at;
        shut(outside, now().at);
        return b;
    }
    Block* loop() {
        ++loops.back();
        Block* b = block();
        --loops.back();
        return b;
    }

    void assigned(Expr* target, Expr* value) {
        if (target->kind == Expr::Name) {
            if (target->local) { --target->local->reads; ++target->local->writes; }
            else if (!chunk.globals.count(target->name)) chunk.globals[target->name] = value;
        } else if (target->kind == Expr::Index && target->a->kind == Expr::Name) {
            const Field field{target->name, value, value && value->kind == Expr::Func ? value->function : nullptr, target->nameAt};
            if (target->a->local) chunk.fields[target->a->local].push_back(field);
            else chunk.globalFields[target->a->name].push_back(field);
        }
        if (value && value->kind == Expr::Func) value->function->target = target;
    }

    Stat* statement() {
        const Token opener = now();
        if (is("if")) {
            Stat* s = stat(Stat::If);
            next();
            s->conditions.push_back(expression());
            expect("then", "after the condition");
            s->blocks.push_back(block());
            while (is("elseif")) {
                next();
                s->conditions.push_back(expression());
                expect("then", "after the condition");
                s->blocks.push_back(block());
            }
            if (take("else")) s->blocks.push_back(block());
            close("end", opener);
            return s;
        }
        if (is("while")) {
            Stat* s = stat(Stat::While);
            next();
            s->conditions.push_back(expression());
            expect("do", "after the condition");
            s->blocks.push_back(loop());
            close("end", opener);
            return s;
        }
        if (is("do")) {
            Stat* s = stat(Stat::Do);
            next();
            s->blocks.push_back(block());
            close("end", opener);
            return s;
        }
        if (is("for")) {
            Stat* s = stat(Stat::Count);
            next();
            const size_t outside = scope.size();
            do {
                if (now().kind != Token::Name) { fault(now(), "Expected a name after 'for', got " + shown(now())); break; }
                Local* one = declare(Local::Loop, now().word, now());
                next();
                one->note = maybeType();
                s->locals.push_back(one);
            } while (take(","));
            if (s->locals.size() == 1 && take("=")) {
                s->values = expressions();
                if (s->values.size() < 2 || s->values.size() > 3) fault(now(), "'for' needs a first and a last number");
            } else {
                s->kind = Stat::Each;
                expect("in", "after the names");
                s->values = expressions();
                for (size_t i = 0; i < s->locals.size(); ++i) { s->locals[i]->loopPairs = true; s->locals[i]->value = s->values[0]; s->locals[i]->index = int(i); }
            }
            expect("do", "after the values");
            for (Local* one : s->locals) open(one, before());
            s->blocks.push_back(loop());
            const int end = now().at;
            close("end", opener);
            shut(outside, end);
            return s;
        }
        if (is("repeat")) {
            Stat* s = stat(Stat::Repeat);
            next();
            // The condition still sees the locals inside.
            chunk.blocks.emplace_back();
            Block* b = &chunk.blocks.back();
            b->at = before();
            const size_t outside = scope.size();
            ++loops.back();
            statements(b);
            --loops.back();
            b->end = now().at;
            s->blocks.push_back(b);
            close("until", opener);
            s->conditions.push_back(expression());
            shut(outside, before());
            return s;
        }
        if (is("function")) {
            Stat* s = stat(Stat::Func);
            next();
            if (now().kind != Token::Name) { fault(now(), "Expected the name of the function, got " + shown(now())); if (!is("(")) return s; }
            Expr* target = nullptr;
            bool method = false;
            if (now().kind == Token::Name) {
                target = expr(Expr::Name, now().at, now().line);
                target->name = now().word;
                target->nameAt = now().at; target->nameEnd = now().end;
                target->local = find(target->name);
                chunk.names.push_back(target);
                next();
                done(target);
                bool plain = true;
                while ((is(".") || is(":")) && !method) {
                    method = is(":");
                    if (plain && target->local) ++target->local->reads;
                    plain = false;
                    next();
                    Expr* index = expr(method ? Expr::Method : Expr::Index, target->at, now().line);
                    index->a = target;
                    index->dot = method ? ':' : '.';
                    index->nameAt = now().at; index->nameEnd = now().end;
                    if (now().kind == Token::Name) { index->name = now().word; next(); } else fault(now(), "Expected a name, got " + shown(now()));
                    target = done(index);
                }
                if (plain) {
                    if (target->local) ++target->local->writes;
                    else if (!chunk.globals.count(target->name)) chunk.globals[target->name] = nullptr;
                }
            }
            s->function = functionBody(opener, method ? target->a : nullptr, method);
            s->function->target = target;
            if (target) {
                s->targets.push_back(target);
                if (target->kind == Expr::Name && !target->local && !chunk.globals[target->name]) {
                    Expr* value = expr(Expr::Func, opener.at, opener.line);
                    value->function = s->function;
                    chunk.globals[target->name] = done(value);
                }
                if (target->kind != Expr::Name && target->a->kind == Expr::Name) {
                    const Field field{target->name, nullptr, s->function, target->nameAt};
                    if (target->a->local) chunk.fields[target->a->local].push_back(field);
                    else chunk.globalFields[target->a->name].push_back(field);
                }
            }
            return s;
        }
        if (is("local") || (luau && isName("const") && (ahead().kind == Token::Name || ahead().word == "function"))) {
            const bool constant = !is("local");
            next();
            if (is("function")) {
                Stat* s = stat(Stat::LocalFunc);
                s->at = opener.at; s->line = opener.line;
                const Token word = now();
                next();
                Local* one = nullptr;
                if (now().kind == Token::Name) {
                    one = declare(Local::Func, now().word, now());
                    open(one, now().end);
                    next();
                } else {
                    fault(now(), "Expected the name of the function, got " + shown(now()));
                }
                s->function = functionBody(word, nullptr, false);
                if (one) {
                    Expr* value = expr(Expr::Func, word.at, word.line);
                    value->function = s->function;
                    one->value = done(value);
                    s->locals.push_back(one);
                }
                return s;
            }
            Stat* s = stat(Stat::Local);
            s->at = opener.at; s->line = opener.line;
            do {
                if (now().kind != Token::Name) { fault(now(), "Expected a name after '" + opener.word + "', got " + shown(now())); break; }
                Local* one = declare(constant ? Local::Constant : Local::Variable, now().word, now());
                next();
                if (luau && is("<")) { next(); next(); expect(">", "after the attribute"); }
                one->note = maybeType();
                s->locals.push_back(one);
            } while (take(","));
            if (take("=")) {
                s->values = expressions();
                for (size_t i = 0; i < s->locals.size(); ++i) {
                    s->locals[i]->value = s->values[std::min(i, s->values.size() - 1)];
                    s->locals[i]->index = i < s->values.size() ? 0 : int(i - s->values.size() + 1);
                    if (i < s->values.size() && s->values[i]->kind == Expr::Func) s->values[i]->function->target = nullptr;
                }
            }
            for (Local* one : s->locals) open(one, before());
            return s;
        }
        if (is("return")) {
            Stat* s = stat(Stat::Return);
            next();
            if (!blockEnds() && !is(";")) s->values = expressions();
            if (function) function->returns.push_back(s->values);
            take(";");
            // Lua takes nothing after it in the same block; code there is told of as never reached.
            if (!blockEnds()) fault(now(), "'return' has to be the last thing before 'end'");
            return s;
        }
        if (is("break")) {
            Stat* s = stat(Stat::Break);
            if (!loops.back()) fault(now(), "'break' only works in a loop");
            next();
            return s;
        }
        if (luau && isName("continue") && !(ahead().kind == Token::Op && (ahead().word == "=" || ahead().word == "." || ahead().word == "(" || ahead().word == "[" || ahead().word == ":" || ahead().word == ",")) && ahead().kind != Token::String) {
            Stat* s = stat(Stat::Continue);
            if (!loops.back()) fault(now(), "'continue' only works in a loop");
            next();
            return s;
        }
        if (luau && ((isName("type") && (ahead().kind == Token::Name || ahead().word == "function")) || (isName("export") && ahead().word == "type"))) {
            Stat* s = stat(Stat::Type);
            if (isName("export")) next();
            next();
            if (is("function")) { next(); next(); functionBody(opener, nullptr, false); return s; }
            const std::string name = now().word;
            next();
            if (is("<")) { while (!is(">") && now().kind != Token::End) next(); take(">"); }
            expect("=", "after the name of the type");
            chunk.types[name] = type();
            return s;
        }
        if (luau && is("@")) { next(); if (now().kind == Token::Name) next(); return nullptr; }
        if (now().kind != Token::Name && !is("(")) return nullptr;

        Stat* s = stat(Stat::Call);
        Expr* first = primary();
        static const std::set<std::string> compound = {"+=", "-=", "*=", "/=", "//=", "%=", "^=", "..="};
        if (now().kind == Token::Op && compound.count(now().word)) {
            s->kind = Stat::Compound;
            if (first->kind == Expr::Call || first->kind == Expr::Paren) fault(now(), "Only a name or a part of a table can be changed");
            next();
            s->targets.push_back(first);
            s->values.push_back(expression());
            if (first->kind == Expr::Name && first->local) ++first->local->writes;
            return s;
        }
        if (is("=") || is(",")) {
            s->kind = Stat::Assign;
            s->targets.push_back(first);
            while (take(",")) s->targets.push_back(primary());
            for (Expr* one : s->targets) if (one->kind == Expr::Call || one->kind == Expr::Paren) { fault(now(), "Only a name or a part of a table can be set"); break; }
            expect("=", "after the names");
            s->values = expressions();
            for (size_t i = 0; i < s->targets.size(); ++i) assigned(s->targets[i], i < s->values.size() ? s->values[i] : nullptr);
            return s;
        }
        s->values.push_back(first);
        if (first->kind != Expr::Call && first->kind != Expr::Bad) {
            const Token& last = tokens[at ? at - 1 : 0];
            fault(Token{Token::Name, first->at, std::max(first->at + 1, last.end), opener.line, std::string()}, "This does nothing: call it or set it");
        }
        return s;
    }
};

} // namespace

std::unique_ptr<Chunk> parse(const Text& source) {
    std::unique_ptr<Chunk> chunk(new Chunk);
    chunk->source = source;
    chunk->mode = modeOf(source);
    chunk->tokens = lex(source, chunk->mode != Mode::Old, &chunk->comments);
    Parser parser(*chunk);
    chunk->functions.emplace_back();
    chunk->main = &chunk->functions.back();
    chunk->main->vararg = true;
    chunk->main->end = int(source.size());
    parser.function = chunk->main;
    parser.loops.push_back(0);
    chunk->main->body = parser.block();
    while (parser.now().kind != Token::End) { // an `end` too many
        parser.fault(parser.now(), "This " + parser.shown(parser.now()) + " belongs to nothing");
        parser.next();
        const Block* more = parser.block();
        chunk->main->body->stats.insert(chunk->main->body->stats.end(), more->stats.begin(), more->stats.end());
        chunk->main->body->end = more->end;
    }
    return chunk;
}

// ---- colors ---------------------------------------------------------------------

// What a line leaves open is a number: 1 + 2 * level of a comment, 2 + 2 * level of a text.
std::vector<Span> colorLine(const Text& line, int before, int* after, bool luau) {
    std::vector<Span> out;
    Text rest = line;
    int shift = 0;
    *after = 0;
    if (before) {
        const size_t end = longEnd(line, 0, (before - 1) / 2);
        const Span::Kind kind = before % 2 ? Span::Comment : Span::String;
        if (end == Text::npos) {
            *after = before;
            out.push_back(Span{0, int(line.size()), kind});
            return out;
        }
        out.push_back(Span{0, int(end), kind});
        shift = int(end);
        rest = line.substr(end);
    }
    static const std::set<std::string> builtin = {"game", "workspace", "script", "plugin", "shared", "_G", "_VERSION", "assert", "collectgarbage", "error", "getfenv", "getmetatable", "ipairs", "loadstring", "newproxy", "next", "pairs", "pcall", "print", "rawequal", "rawget", "rawset", "require", "select", "setfenv", "setmetatable", "tonumber", "tostring", "type", "typeof", "unpack", "xpcall", "warn", "wait", "delay", "spawn", "tick", "time", "elapsedTime", "settings", "math", "string", "table", "coroutine", "os", "debug", "utf8", "task", "bit32", "buffer", "Instance", "Enum", "Vector3", "Vector2", "CFrame", "UDim", "UDim2", "Color3", "BrickColor", "Ray", "Region3", "Rect", "Faces", "Axes", "NumberRange", "NumberSequence", "NumberSequenceKeypoint", "ColorSequence", "ColorSequenceKeypoint", "TweenInfo", "PhysicalProperties", "Random", "RaycastParams", "DateTime"};
    std::vector<Token> comments;
    const std::vector<Token> tokens = lex(rest, luau, &comments);
    for (size_t i = 0; i + 1 < tokens.size(); ++i) {
        const Token& t = tokens[i];
        Span::Kind kind;
        const std::string last = i ? tokens[i - 1].word : std::string(), next = tokens[i + 1].word;
        const bool member = last == "." || last == ":";
        switch (t.kind) {
        case Token::Keyword: kind = Span::Keyword; break;
        case Token::Name:
            if (luau && !member && ((t.word == "continue" && (i == 0 || last == "then" || last == "else" || last == ";") && (tokens[i + 1].kind == Token::End || next == "end" || next == ";"))
                || (t.word == "type" && tokens[i + 1].kind == Token::Name && (i == 0 || last == "export")) || (t.word == "export" && next == "type"))) kind = Span::Keyword;
            else if (!member && t.word == "self") kind = Span::Keyword;
            else if (!member && builtin.count(t.word)) kind = Span::Builtin;
            else if (next == "(" || last == "function" || (tokens[i + 1].kind == Token::String && member)) kind = Span::Function;
            else continue;
            break;
        case Token::Number: kind = Span::Number; break;
        case Token::String:
        case Token::Piece: kind = Span::String; break;
        case Token::Op: kind = Span::Operator; break;
        default:
            if (rest[t.at] == '-') continue; // an open comment is in the other list
            kind = rest[t.at] == '`' || rest[t.at] == '}' ? Span::String : Span::Number;
        }
        out.push_back(Span{t.at + shift, t.end + shift, kind});
        if (t.kind == Token::String && t.more && rest[t.at] == '[') *after = 2 + 2 * longBracket(rest, t.at);
    }
    for (const Token& t : comments) {
        out.push_back(Span{t.at + shift, t.end + shift, Span::Comment});
        if (t.more) *after = 1 + 2 * longBracket(rest, t.at + 2);
    }
    return out;
}

} // namespace lua
