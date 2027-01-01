#include "lua_complete.h"

#include <algorithm>
#include <cstring>

namespace lua {

namespace {
std::string lower(std::string text) { for (char& c : text) c = char(tolower((unsigned char)c)); return text; }
bool letter(char16_t c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' || (c >= '0' && c <= '9'); }

Choice::Kind kindOf(const Entry& one) {
    if (one.member && one.member->kind == Member::Child) return Choice::Object;
    if (one.member && one.member->kind == Member::Event) return Choice::Event;
    if (one.type.kind == Type::Function) return Choice::Function;
    if (one.type.kind == Type::Enum || one.type.kind == Type::EnumItem) return one.member ? Choice::Property : Choice::Enum;
    if (!one.member && one.type.kind == Type::Object) return Choice::Object;
    return Choice::Property;
}
std::string parameters(const Function* f) {
    std::string out;
    for (const Local* one : f->params) if (one->kind != Local::Self) out += (out.empty() ? "" : ", ") + one->name;
    if (f->vararg) out += out.empty() ? "..." : ", ...";
    return "(" + out + ")";
}
std::string detailOf(const Type& type, const Member* member) {
    if (member && member->kind == Member::Event) return "event(" + member->args + ")";
    if (member && (member->kind == Member::Function || member->kind == Member::Callback)) return "(" + member->args + ")" + (member->type.empty() || member->type == "void" ? "" : " -> " + member->type);
    if (type.kind == Type::Function && type.function) return parameters(type.function);
    return type.shown();
}
} // namespace

bool isName(const std::string& text) {
    if (text.empty() || isdigit((unsigned char)text[0]) || isKeyword(text)) return false;
    for (const char c : text) if (c < 0 || !letter(char16_t(c))) return false;
    return true;
}

int fits(const std::string& name, const std::string& typed) {
    if (typed.empty() || name.compare(0, typed.size(), typed) == 0) return 0;
    const std::string low = lower(name), want = lower(typed);
    if (low.compare(0, want.size(), want) == 0) return 1;
    // The start of each word, or more letters of it: waitch, wfc.
    if (want.size() > 1) {
        size_t k = 0;
        bool start = true, running = false;
        for (size_t i = 0; i < name.size() && k < want.size(); ++i) {
            start = i == 0 || (isupper((unsigned char)name[i]) && !isupper((unsigned char)name[i - 1])) || name[i - 1] == '_' || (isdigit((unsigned char)name[i]) && !isdigit((unsigned char)name[i - 1]));
            if (low[i] == want[k] && (start || running)) { ++k; running = true; } else running = false;
        }
        if (k == want.size()) return 2;
    }
    return want.size() > 1 && low.find(want) != std::string::npos ? 3 : -1;
}

namespace {

struct Collector {
    const Names& names;
    const Wish& wish;
    const std::string typed;
    std::map<std::string, int> used; // in this script
    Completion out;
    std::set<std::string> seen;

    // near: 0 what is closest to the cursor, larger: further away.
    void add(Choice::Kind kind, const std::string& name, const std::string& detail, const std::string& about, int near, bool last = false) {
        const int fit = fits(name, typed);
        if (fit < 0 || name == kCursor || !seen.insert(name).second) return;
        Choice one;
        one.kind = kind;
        one.name = one.insert = name;
        one.detail = detail;
        one.about = about;
        one.at = out.at;
        const auto common = names.common.find(name);
        const auto here = used.find(name);
        int often = here == used.end() ? 0 : std::min(here->second, 40);
        if (wish.picked) { const auto found = wish.picked->find(name); if (found != wish.picked->end()) often += std::min(found->second * 3, 60); }
        const long rare = common == names.common.end() ? 400 : std::min(common->second, 399);
        one.rank = long(fit > 1 ? fit : 0) * 100000 + (last ? 50000 : 0) + near * 1000 + rare - often * 25 + (fit == 1 ? 15 : 0);
        out.choices.push_back(one);
    }
    void entry(const Entry& one, bool call, int near, bool old = false) {
        const Member* member = one.member;
        if (member && member->hidden) return;
        if (member && member->security > (wish.command ? 1 : 0)) return;
        if (member && member->old != old) return;
        if (!member && old) return;
        const Choice::Kind kind = kindOf(one);
        if (call && one.type.kind != Type::Function) return;
        if (call && kind == Choice::Object) return;
        add(kind, one.name, detailOf(one.type, member), member ? member->about : std::string(), near, false);
    }
    Completion finish() {
        std::sort(out.choices.begin(), out.choices.end(), [](const Choice& a, const Choice& b) {
            if (a.rank != b.rank) return a.rank < b.rank;
            const std::string x = lower(a.name), y = lower(b.name);
            return x != y ? x < y : a.name < b.name;
        });
        if (out.choices.size() > 400) out.choices.resize(400);
        if (out.choices.size() == 1 && out.choices[0].name == typed) out.choices.clear();
        return out;
    }
};

// Where the cursor is in a text of the script: the call it is given to.
void inText(const Script& script, const Expr* text, Collector* to) {
    const Expr* call = nullptr;
    int index = -1;
    for (const Expr* one : script.chunk().calls)
        for (size_t i = 0; i < one->list.size(); ++i) if (Script::bare(one->list[i]) == text) { call = one; index = int(i); }
    const Names& names = script.names();
    if (!call) {
        // thing["..."], or thing.ClassName == "..."
        for (const Expr& one : script.chunk().exprs) {
            if (one.kind == Expr::Key && one.b == text) for (const Entry& entry : script.members(script.typeOf(one.a))) to->entry(entry, false, 1);
            if (one.kind == Expr::Binary && (one.name == "==" || one.name == "~=") && one.b == text && one.a->kind == Expr::Index && one.a->name == "ClassName")
                for (const auto& kind : names.classes) if (!kind.second.hidden && !kind.second.old) to->add(Choice::Class, kind.first, "", "", 1);
        }
        return;
    }
    const Expr* callee = Script::bare(call->a);
    if (callee->kind != Expr::Method && callee->kind != Expr::Index) return;
    const std::string& name = callee->name;
    const Type of = script.typeOf(callee->a);
    if (name == "new" && of.kind == Type::Library && of.name == "Instance" && index == 0) {
        for (const auto& one : names.classes) if (one.second.made && !one.second.hidden && !one.second.old && !one.second.service) to->add(Choice::Class, one.first, "", "", 1);
    } else if (name == "new" && of.kind == Type::Library && of.name == "BrickColor") {
        for (const char* color : {"White", "Really black", "Medium stone grey", "Dark stone grey", "Bright red", "Really red", "Bright blue", "Really blue", "Bright yellow", "New Yeller", "Bright green", "Lime green", "Dark green", "Bright orange", "Neon orange", "Bright violet", "Royal purple", "Hot pink", "Reddish brown", "Brown", "Brick yellow", "Nougat", "Cyan", "Teal", "Toothpaste", "Black", "Institutional white", "Light stone grey", "Sand blue", "Sand green"}) to->add(Choice::Text, color, "", "", 1);
    } else if (name == "GetService" || name == "getService" || name == "FindService" || name == "service") {
        for (const auto& one : names.classes) if (one.second.service && !one.second.hidden && !one.second.old) to->add(Choice::Object, one.first, "", "", 1);
        to->add(Choice::Object, "SpecialService", "", "", 1);
    } else if (name == "IsA" || name == "isA" || name.find("OfClass") != std::string::npos || name.find("WhichIsA") != std::string::npos) {
        for (const auto& one : names.classes) if (!one.second.hidden && !one.second.old && !one.second.service) to->add(Choice::Class, one.first, "", "", 1);
    } else if ((name == "FindFirstChild" || name == "WaitForChild" || name == "findFirstChild") && index == 0) {
        for (const Entry& one : script.members(of)) if (one.member && one.member->kind == Member::Child) to->entry(one, false, 0);
        if (of.name == "Model" || of.name == "Instance") for (const char* one : {"Humanoid", "HumanoidRootPart", "Head", "Torso"}) to->add(Choice::Object, one, "", "", 1);
    } else if (name == "GetPropertyChangedSignal") {
        for (const Member* one : names.all(of.name)) if (one->kind == Member::Property && !one->hidden && !one->old && !one->security) to->add(Choice::Property, one->name, one->type, one->about, 0);
    }
}

} // namespace

Completion complete(const Text& source, const Wish& wish, const Names& names, Place* place, Place::Node self) {
    Completion none;
    const int cursor = std::min(std::max(wish.cursor, 0), int(source.size()));
    const bool luau = modeOf(source) != Mode::Old;
    std::vector<Token> comments;
    const std::vector<Token> tokens = lex(source, luau, &comments);

    int from = cursor;
    while (from > 0 && letter(source[from - 1])) --from;
    for (const Token& one : comments) {
        if (cursor <= one.at || cursor > one.end || (cursor == one.end && one.end < int(source.size()) && one.end - one.at > 3 && source[one.at + 2] == '[')) continue;
        // --!lu
        if (source.compare(one.at, 3, u"--!") != 0 || from != one.at + 3) return none;
        Collector to{names, wish, narrow(source.substr(from, cursor - from))};
        to.out.at = from;
        to.out.asked = true;
        const char* const all[][2] = {{"luau", "Luau, the language of today's Studio"}, {"strict", "The same as luau here"}, {"backports", "Luau and what Roblox added after 2017"}, {"lua51", "Nothing newer than Lua 5.1"}};
        int k = 0;
        for (const auto& mode : all) to.add(Choice::Keyword, mode[0], "", mode[1], k++);
        return to.finish();
    }

    const Token* in = nullptr; // the text the cursor is in
    const Token* last = nullptr; // what stands before the word
    for (const Token& one : tokens) {
        if ((one.kind == Token::String || one.kind == Token::Piece || one.kind == Token::Bad) && cursor > one.at && (cursor < one.end || (cursor == one.end && one.more && one.kind == Token::String))) in = &one;
        if (one.end <= from && one.kind != Token::End) last = &one;
    }
    if (in) {
        if (in->kind != Token::String || source[in->at] == '[') return none;
        // The whole text up to the cursor is one name: "Left Arm".
        const int start = in->at + 1;
        const Text typed = source.substr(start, cursor - start);
        if (typed.find(u'\\') != Text::npos || typed.size() > 60) return none;
        const Script script(source, names, place, self);
        const Expr* text = nullptr;
        for (const Expr& one : script.chunk().exprs) if (one.kind == Expr::String && one.at == in->at) text = &one;
        if (!text) return none;
        Collector to{names, wish, narrow(typed)};
        to.out.at = start;
        to.out.asked = true;
        inText(script, text, &to);
        if (in->more) for (Choice& one : to.out.choices) one.insert += narrow(Text(1, source[in->at]));
        return to.finish();
    }
    const bool member = last && last->kind == Token::Op && (last->word == "." || last->word == ":");
    if (from < cursor && source[from] >= '0' && source[from] <= '9') return none; // 16
    if (last && !member) {
        // A new name is being thought of here.
        if (last->kind == Token::Keyword && (last->word == "local" || last->word == "function" || last->word == "for")) {
            if (last->word == "local" && from < cursor) { // local function
                Collector to{names, wish, narrow(source.substr(from, cursor - from))};
                to.out.at = from;
                if (fits("function", to.typed) == 0 && to.typed != "function") to.add(Choice::Keyword, "function", "", "", 0);
                return to.finish();
            }
            return none;
        }
        const size_t index = last - tokens.data();
        if (last->kind == Token::Op && last->word == ",") { // local a, b / for i, v
            size_t k = index;
            while (k > 1 && tokens[k].word == "," && tokens[k - 1].kind == Token::Name && tokens[k - 2].kind == Token::Op && tokens[k - 2].word == ",") k -= 2;
            if (k > 1 && tokens[k - 1].kind == Token::Name && (tokens[k - 2].word == "local" || tokens[k - 2].word == "for")) return none;
        }
        if (last->word == ")" || last->word == "]" || last->kind == Token::Name || last->kind == Token::Number || last->kind == Token::String) {
            // A new statement, or then / do / and.
        }
    }

    const Text word = source.substr(from, cursor - from);
    Text text = source.substr(0, from) + wide(kCursor);
    // `door.` with the next line right behind it must not run into that.
    size_t rest = cursor;
    while (rest < source.size() && letter(source[rest])) ++rest;
    text += source.substr(rest);
    const Script script(text, names, place, self);
    const Chunk& chunk = script.chunk();
    Collector to{names, wish, narrow(word)};
    to.out.at = from;
    for (const Token& one : chunk.tokens) if (one.kind == Token::Name) ++to.used[one.word];

    if (chunk.cursorNote) { // a type
        for (const auto& one : chunk.types) to.add(Choice::Type, one.first, "", "", 0);
        for (const char* one : {"number", "string", "boolean", "any", "nil", "thread", "typeof"}) to.add(Choice::Type, one, "", "", 1);
        for (const auto& one : names.values) if (!one.second.hidden && one.first != "Enums" && one.first != "EnumItem") to.add(Choice::Type, one.first, "", "", 2);
        for (const auto& one : names.classes) if (!one.second.hidden && !one.second.old) to.add(Choice::Class, one.first, "", "", 3);
        return to.finish();
    }

    const Expr* at = nullptr;
    for (const Expr* one : chunk.members) if (one->name == kCursor) at = one;
    if (member && !at) return none;
    if (at) {
        to.out.asked = true;
        const Type of = script.typeOf(at->a);
        const bool call = at->dot == ':';
        const std::vector<Entry> all = script.members(of);
        const bool object = of.kind == Type::Object || of.kind == Type::Value || of.kind == Type::EnumItem;
        const Thing* own = of.kind == Type::Object ? names.kind(of.name) : nullptr;
        for (const bool old : {false, true}) {
            if (old && !to.out.choices.empty()) break; // the old ones only when nothing else fits
            for (const Entry& one : all) {
                if (!call && object && one.type.kind == Type::Function && !(one.member && one.member->kind == Member::Callback)) continue;
                const bool child = one.member && one.member->kind == Member::Child;
                // what is there for everybody (Archivable...) after what makes this one special
                const bool special = names.common.count(one.name) || !own || own->own(one.name);
                const bool method = !call || of.kind != Type::Table || (one.type.function && !one.type.function->params.empty() && one.type.function->params[0]->kind == Local::Self);
                to.entry(one, call, one.name.compare(0, 2, "__") == 0 ? 4 : child ? 0 : special && method ? 1 : 2, old);
            }
        }
        for (Choice& one : to.out.choices) {
            if (isName(one.name)) continue;
            one.at = at->nameAt - 1; // workspace["Old Door"]
            std::string quoted;
            for (const char c : one.name) { if (c == '"' || c == '\\') quoted += '\\'; quoted += c; }
            one.insert = "[\"" + quoted + "\"]";
        }
        // Nothing is known about it: what the script itself takes from it elsewhere.
        if (!of || of.kind == Type::Table || (of.kind == Type::Object && !of.sure)) {
            const Text thing = text.substr(at->a->at, at->a->end - at->a->at);
            for (const Expr* one : chunk.members)
                if (one != at && !one->name.empty() && (one->dot == ':') == call && chunk.source.compare(one->a->at, one->a->end - one->a->at, thing) == 0)
                    to.add(call ? Choice::Function : Choice::Property, one->name, "", "", 1);
        }
        return to.finish();
    }

    for (const Expr* one : chunk.names) if (one->name == kCursor) at = one;
    if (!at) return none;

    // material = , color == : the values that fit
    const Expr* against = nullptr;
    for (const Stat& one : chunk.stats) if (one.kind == Stat::Assign) for (size_t i = 0; i < one.targets.size() && i < one.values.size(); ++i) if (Script::bare(one.values[i]) == at) against = one.targets[i];
    for (const Expr& one : chunk.exprs) if (one.kind == Expr::Binary && (one.name == "==" || one.name == "~=") && one.b == at) against = one.a;
    if (against) {
        const Type wanted = script.typeOf(against);
        if (wanted.kind == Type::EnumItem && names.enums.count(wanted.name)) {
            int k = 0;
            for (const std::string& one : names.enums.at(wanted.name)) {
                const std::string whole = "Enum." + wanted.name + "." + one;
                const int fit = std::min(fits(one, to.typed) < 0 ? 9 : fits(one, to.typed), fits(whole, to.typed) < 0 ? 9 : fits(whole, to.typed));
                if (fit > 3 || !to.seen.insert(whole).second) continue;
                Choice choice;
                choice.kind = Choice::Enum;
                choice.name = choice.insert = whole;
                choice.at = from;
                choice.rank = fit * 100000L - 5000 + std::min(k++, 900);
                to.out.choices.push_back(choice);
            }
            to.out.asked = true;
        }
        if (wanted.kind == Type::Boolean) { to.out.asked = true; for (const char* one : {"true", "false"}) to.add(Choice::Keyword, one, "", "", 0); }
        if (to.out.asked && to.typed.empty()) return to.finish();
    }
    // TweenService:Create(part, info, {Transp
    for (const Expr* call : chunk.calls) {
        const Expr* callee = Script::bare(call->a);
        if (callee->kind != Expr::Method || callee->name != "Create" || call->list.size() < 3 || call->list[2]->kind != Expr::Table) continue;
        for (const Expr* one : call->list[2]->list) {
            if (one != at) continue;
            const Type of = script.typeOf(call->list[0]);
            if (of.kind == Type::Object) for (const Member* m : names.all(of.name)) if (m->kind == Member::Property && !m->hidden && !m->old && !m->security && !m->readonly) to.add(Choice::Property, m->name, script.named(m->type).shown(), m->about, 0);
            return to.finish();
        }
    }

    // Is it the first word of a statement?
    bool first = false;
    for (const Stat& one : chunk.stats) if (one.kind == Stat::Call && !one.values.empty() && one.values[0] == at) first = true;
    int depth = 0;
    for (size_t i = chunk.locals.size(); i-- > 0;) {
        const Local* one = chunk.locals[i];
        if (one->from > at->at || one->until < at->at || one->name.empty()) continue;
        const Type type = script.typeOf(one);
        to.add(type.kind == Type::Function ? Choice::Function : one->kind == Local::Param || one->kind == Local::Self ? Choice::Param : type.kind == Type::Object ? Choice::Object : Choice::Local, one->name,
               type.function ? parameters(type.function) : type.shown(), "", 0 - (depth < 5 ? 1 : 0));
        ++depth;
    }
    for (const auto& one : chunk.globals) {
        const Type type = script.typeOf(one.second);
        to.add(type.kind == Type::Function ? Choice::Function : Choice::Local, one.first, type.function ? parameters(type.function) : type.shown(), "", 1);
    }
    if (!to.typed.empty()) {
        static const char* const statements[] = {"local", "function", "if", "for", "while", "repeat", "return", "break", "do", "end", "else", "elseif", "until"};
        static const char* const values[] = {"function", "nil", "true", "false", "not", "and", "or", "then", "do", "in", "end"};
        if (first) for (const char* one : statements) to.add(Choice::Keyword, one, "", "", 0);
        else for (const char* one : values) to.add(Choice::Keyword, one, "", "", 0);
        if (first && luau) to.add(Choice::Keyword, "continue", "", "", 1);
        if (luau && !first) to.add(Choice::Keyword, "if", "", "", 1);
    }
    for (const Member& one : names.global.members) {
        if (one.old || (one.newer && !luau) || (one.name == "plugin" && !wish.command)) continue;
        Entry entry;
        entry.name = one.name;
        entry.member = &one;
        entry.type = script.named(one.type);
        if (one.kind == Member::Function) entry.type.kind = Type::Function;
        to.add(one.kind == Member::Function ? Choice::Function : one.type.size() && names.classes.count(one.type) ? Choice::Object : Choice::Library, one.name, detailOf(entry.type, &one), one.about, 1);
    }
    for (const auto& one : names.libraries) if (luau || !one.second.newer) to.add(Choice::Library, one.first, "", "", 1);
    for (const auto& one : names.values) if (names.knows(one.first) && (luau || !one.second.newer)) to.add(Choice::Library, one.first, "", "", 1);
    to.add(Choice::Library, "Enum", "", "", 1);
    // Players, without having asked for it before: game:GetService("Players")
    for (const auto& one : names.classes) {
        if (!one.second.service || one.second.hidden || one.second.old || one.first == "Workspace" || !names.common.count(one.first) || to.typed.size() < 2 || fits(one.first, to.typed) > 1 || fits(one.first, to.typed) < 0 || to.seen.count(one.first)) continue;
        to.add(Choice::Object, one.first, "game:GetService", "", 3);
        to.out.choices.back().insert = "game:GetService(\"" + one.first + "\")";
    }
    return to.finish();
}

Hint hint(const Text& source, int cursor, const Names& names, Place* place, Place::Node self) {
    Hint out;
    const std::vector<Token> tokens = lex(source, modeOf(source) != Mode::Old);
    // The innermost ( before the cursor that is still open there.
    std::vector<size_t> open;
    for (size_t i = 0; i < tokens.size() && tokens[i].at < cursor; ++i) {
        const Token& one = tokens[i];
        if (one.kind == Token::Keyword && (one.word == "function" || one.word == "local")) { if (one.word == "local") open.clear(); else open.push_back(i); }
        if (one.kind == Token::Keyword && one.word == "end" && !open.empty()) { while (!open.empty() && tokens[open.back()].word != "function") open.pop_back(); if (!open.empty()) open.pop_back(); }
        if (one.kind != Token::Op || one.end > cursor) continue;
        if (one.word == "(" || one.word == "{" || one.word == "[") open.push_back(i);
        if ((one.word == ")" || one.word == "}" || one.word == "]") && !open.empty()) open.pop_back();
    }
    if (open.empty() || tokens[open.back()].word != "(" || !open.back()) return out;
    const Token& before = tokens[open.back() - 1];
    if (before.kind != Token::Name || (open.back() > 1 && tokens[open.back() - 2].word == "function")) return out;
    int index = 0, depth = 0;
    for (size_t i = open.back() + 1; i < tokens.size() && tokens[i].at < cursor; ++i) {
        const std::string& w = tokens[i].word;
        if (tokens[i].kind != Token::Op) continue;
        if (w == "(" || w == "{" || w == "[") ++depth;
        if (w == ")" || w == "}" || w == "]") --depth;
        if (w == "," && !depth) ++index;
    }
    const int bracket = tokens[open.back()].at;
    const Script script(source, names, place, self);
    const Expr* call = nullptr;
    for (const Expr* one : script.chunk().calls) if (one->bracketAt == bracket) call = one;
    if (!call) return out;
    const Type of = script.typeOf(call->a);
    std::string args;
    if (of.member && of.member->kind == Member::Function) { args = of.member->args; out.about = of.member->about; }
    else if (of.function) { args = parameters(of.function); args = args.substr(1, args.size() - 2); }
    else return Hint();
    out.bracketAt = bracket;
    out.text = before.word + "(" + args + ")";
    size_t from = before.word.size() + 1;
    for (int k = 0;; ++k) {
        size_t end = out.text.find(", ", from);
        const bool more = end != std::string::npos;
        if (!more) end = out.text.size() - 1;
        const bool rest = out.text.compare(from, 3, "...") == 0;
        if (k == index || rest) { out.from = int(from); out.to = int(end); break; }
        if (!more) break;
        from = end + 2;
    }
    return out;
}

} // namespace lua
