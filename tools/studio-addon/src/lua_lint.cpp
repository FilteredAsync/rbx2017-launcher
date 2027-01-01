#include "lua_lint.h"
#include "lua_complete.h"

#include <algorithm>
#include <cstring>

namespace lua {

namespace {

std::string lower(std::string text) { for (char& c : text) c = char(tolower((unsigned char)c)); return text; }

// How many letters are wrong, missing, too many or the wrong way round.
int apart(const std::string& a, const std::string& b, int most) {
    if (std::abs(int(a.size()) - int(b.size())) > most) return most + 1;
    std::vector<int> before2, before(b.size() + 1), now(b.size() + 1);
    for (size_t k = 0; k <= b.size(); ++k) before[k] = int(k);
    for (size_t i = 1; i <= a.size(); ++i) {
        now[0] = int(i);
        for (size_t k = 1; k <= b.size(); ++k) {
            now[k] = std::min({before[k] + 1, now[k - 1] + 1, before[k - 1] + (a[i - 1] == b[k - 1] ? 0 : 1)});
            if (i > 1 && k > 1 && a[i - 1] == b[k - 2] && a[i - 2] == b[k - 1]) now[k] = std::min(now[k], before2[k - 2] + 1);
        }
        before2 = before;
        before = now;
    }
    return before[b.size()];
}

struct Nearest { // the name somebody meant
    const std::string wrong, low;
    int most, best;
    std::string name;
    explicit Nearest(const std::string& word) : wrong(word), low(lower(word)), most(word.size() < 3 ? 0 : word.size() < 4 ? 1 : word.size() < 8 ? 2 : 3), best(most + 1) {}
    void look(const std::string& one) {
        if (one == wrong) return;
        const std::string other = lower(one);
        const int off = other == low ? 0 : apart(low, other, best - 1);
        if (off < best) { best = off; name = one; }
    }
};

struct Checker {
    const Script& script;
    const Chunk& chunk;
    const Names& names;
    const bool command;
    std::vector<Remark> out;
    std::set<std::string> spoken; // words in texts: names that objects may get while the game runs

    void add(Remark::Kind kind, int at, int end, int line, const std::string& text) { out.push_back(Remark{kind, at, end, line, text}); }
    bool old() const { return chunk.mode == Mode::Old; }

    static std::string meant(const Nearest& near1) { return near1.name.empty() ? std::string() : " Did you mean '" + near1.name + "'?"; }

    void globals() {
        std::set<std::string> free;
        for (const Token& one : chunk.tokens) if (one.kind == Token::Name && (one.word == "setfenv" || one.word == "getfenv" || one.word == "LoadLibrary")) return; // names can come from anywhere
        for (const Expr* one : chunk.names) {
            if (one->local || one->name == kCursor || chunk.globals.count(one->name)) continue;
            if (names.knows(one->name)) {
                const Thing* thing = names.libraries.count(one->name) ? &names.libraries.at(one->name) : names.values.count(one->name) ? &names.values.at(one->name) : nullptr;
                const Member* member = names.global.own(one->name);
                if (old() && ((thing && thing->newer) || (member && member->newer))) add(Remark::Unknown, one->at, one->nameEnd, one->line, "'" + one->name + "' is newer than Lua 5.1. Take out --!lua51 to use it.");
                else if (member && member->old) { Nearest near1(one->name); for (const Member& m : names.global.members) if (!m.old && lower(m.name) == near1.low) near1.look(m.name); add(Remark::Old, one->at, one->nameEnd, one->line, "'" + one->name + "' is outdated." + (near1.name.empty() ? "" : " Use '" + near1.name + "'.")); }
                continue;
            }
            Nearest near1(one->name);
            const Thing* service = names.kind(one->name);
            if (service && service->service) { add(Remark::Unknown, one->at, one->nameEnd, one->line, "'" + one->name + "' is not set. Get it with game:GetService(\"" + one->name + "\")."); continue; }
            for (const Local* local : chunk.locals) if (local->from <= one->at && local->until >= one->at) near1.look(local->name);
            for (const auto& global : chunk.globals) near1.look(global.first);
            for (const Member& member : names.global.members) if (!member.old) near1.look(member.name);
            for (const auto& library : names.libraries) near1.look(library.first);
            for (const auto& value : names.values) if (names.knows(value.first)) near1.look(value.first);
            add(Remark::Unknown, one->at, one->nameEnd, one->line, "'" + one->name + "' is not set anywhere." + meant(near1));
        }
    }

    void locals() {
        for (const Local* one : chunk.locals) {
            if (one->name.empty() || one->name[0] == '_' || one->kind == Local::Self) continue;
            if (!one->reads && (one->kind == Local::Variable || one->kind == Local::Func || one->kind == Local::Constant))
                add(Remark::Unused, one->at, one->end, one->line, one->kind == Local::Func ? "The function '" + one->name + "' is never used." : one->writes ? "'" + one->name + "' is set but never used." : "'" + one->name + "' is never used.");
            const Local* other = one->hides;
            if (!other || one->kind == Local::Param || other->kind == Local::Self) continue;
            if (one->value && Script::bare(one->value)->kind == Expr::Name && Script::bare(one->value)->local == other) continue; // local x = x
            if (other->kind != Local::Param && other->until == one->until) continue; // local ok, err = ... a second time
            add(Remark::Hidden, one->at, one->end, one->line, "'" + one->name + "' hides the one of line " + std::to_string(other->line) + ".");
        }
    }

    // ---- code that is never reached
    static bool breaks(const Block* block) { // a break of this loop
        for (const Stat* one : block->stats) {
            if (one->kind == Stat::Break) return true;
            if (one->kind == Stat::While || one->kind == Stat::Repeat || one->kind == Stat::Count || one->kind == Stat::Each || one->kind == Stat::Func || one->kind == Stat::LocalFunc) continue;
            for (const Block* inner : one->blocks) if (breaks(inner)) return true;
        }
        return false;
    }
    bool leaves(const Stat* one) const {
        switch (one->kind) {
        case Stat::Return:
        case Stat::Break:
        case Stat::Continue: return true;
        case Stat::Do: return !one->blocks[0]->stats.empty() && leaves(one->blocks[0]);
        case Stat::If:
            if (one->blocks.size() != one->conditions.size() + 1) return false; // no else
            for (const Block* block : one->blocks) if (!leaves(block)) return false;
            return true;
        case Stat::While: return Script::bare(one->conditions[0])->kind == Expr::True && !breaks(one->blocks[0]);
        case Stat::Call: {
            const Expr* call = Script::bare(one->values[0]);
            return call->kind == Expr::Call && call->a->kind == Expr::Name && !call->a->local && call->a->name == "error" && !chunk.globals.count("error");
        }
        default: return false;
        }
    }
    bool leaves(const Block* block) const { for (const Stat* one : block->stats) if (leaves(one)) return true; return false; }
    void never() {
        for (const Block& block : chunk.blocks)
            for (size_t i = 0; i + 1 < block.stats.size(); ++i) {
                if (!leaves(block.stats[i])) continue;
                const Stat* next = block.stats[i + 1];
                int end = next->end;
                const size_t line = chunk.source.find(u'\n', next->at);
                if (line != Text::npos && int(line) < end) end = int(line);
                add(Remark::Never, next->at, end, next->line, "This is never reached.");
                break;
            }
    }

    // ---- members
    static int likely(const std::string& name) { return name.size() < 4 ? 0 : name.size() < 6 ? 1 : 2; } // wrong letters, not another word
    std::string article(const std::string& name) const {
        const Thing* thing = names.kind(name);
        if ((thing && thing->service) || name == "DataModel") return name == "DataModel" ? "game" : name;
        return (strchr("AEIOU", name[0]) && name.compare(0, 2, "UD") != 0 && name.compare(0, 2, "UI") != 0 ? "An " : "A ") + name;
    }
    static std::string insteadOf(const std::string& name) {
        static const std::map<std::string, std::string> all = {{"children", "GetChildren"}, {"remove", "Destroy"}, {"Remove", "Destroy"}, {"className", "ClassName"}, {"getChildren", "GetChildren"}, {"service", "GetService"}, {"getService", "GetService"}, {"numPlayers", "NumPlayers"}, {"playerFromCharacter", "GetPlayerFromCharacter"}, {"magnitude", "Magnitude"}, {"unit", "Unit"}};
        const auto found = all.find(name);
        return found == all.end() ? std::string() : found->second;
    }
    void outdated(const Expr* e, const Type& of, const Member* member) {
        std::string better = insteadOf(e->name);
        if (better.empty() && of.kind == Type::Object) for (const Member* one : names.all(of.name)) if (!one->old && lower(one->name) == lower(e->name)) better = one->name;
        if (better.empty() && of.kind != Type::Object) {
            const auto found = names.values.find(of.kind == Type::EnumItem ? "EnumItem" : of.name);
            if (found != names.values.end()) for (const Member& one : found->second.members) if (!one.old && one.of == member->of && lower(one.name) == lower(e->name)) better = one.name;
        }
        add(Remark::Old, e->nameAt, e->nameEnd, e->line, "'" + e->name + "' is outdated." + (better.empty() ? "" : " Use '" + better + "'."));
    }
    void members() {
        std::set<const Expr*> set;
        for (const Stat& one : chunk.stats) if (one.kind == Stat::Assign || one.kind == Stat::Compound || one.kind == Stat::Func) for (const Expr* target : one.targets) set.insert(target);
        for (const Expr* e : chunk.members) {
            if (e->name.empty() || e->name == kCursor) continue;
            const Type of = script.typeOf(e->a);
            const bool assigned = set.count(e) > 0;
            if (of.kind == Type::Object) {
                const Member* member = names.member(of.name, e->name);
                if (names.newer.count(e->name)) { if (old()) add(Remark::Unknown, e->nameAt, e->nameEnd, e->line, "'" + e->name + "' is newer than 2017. Take out --!lua51 to use it."); continue; }
                if (member) {
                    if (member->old) outdated(e, of, member);
                    if (old() && member->newer) add(Remark::Unknown, e->nameAt, e->nameEnd, e->line, "'" + e->name + "' is newer than 2017. Take out --!lua51 to use it.");
                    if (e->dot == '.' && assigned && member->kind == Member::Property && member->readonly && of.sure) add(Remark::Member, e->nameAt, e->nameEnd, e->line, "'" + e->name + "' can't be changed.");
                    if (member->security > (command ? 1 : 0) && !assigned) add(Remark::Member, e->nameAt, e->nameEnd, e->line, "Scripts of a game can't use '" + e->name + "'.");
                    if (e->dot == ':' && member->kind == Member::Property && of.sure) add(Remark::Member, e->nameAt, e->nameEnd, e->line, "'" + e->name + "' is not a function.");
                    continue;
                }
                if (script.child(of, e->name)) continue;
                const Thing* thing = names.kind(of.name);
                if (!thing) continue;
                if (of.name == "DataModel" && names.kind(e->name)) continue;
                Nearest near1(e->name);
                for (const Member* one : names.all(of.name)) if (!one->hidden && !one->old && !one->security && (e->dot != ':' || one->kind == Member::Function)) near1.look(one->name);
                const std::string say = article(of.name) + " has no " + (e->dot == ':' ? "function " : "") + "'" + e->name + "'." + meant(near1);
                const bool sure = of.sure && names.values.count(of.name) == 0;
                if (e->dot == ':') {
                    if (sure || !names.everywhere.count(e->name)) add(Remark::Member, e->nameAt, e->nameEnd, e->line, say);
                } else if (assigned ? sure || !names.everywhere.count(e->name) : !near1.name.empty() && near1.best <= likely(e->name) && !spoken.count(e->name) && !names.everywhere.count(e->name)) {
                    add(Remark::Member, e->nameAt, e->nameEnd, e->line, say);
                }
                continue;
            }
            if (of.kind == Type::Value || of.kind == Type::Library || of.kind == Type::EnumItem || of.kind == Type::Enum || of.kind == Type::Enums) {
                const Type found = script.member(of, e->name);
                if (found.member && found.member->old) { outdated(e, of, found.member); continue; }
                if (found.member && found.member->newer && old()) { add(Remark::Unknown, e->nameAt, e->nameEnd, e->line, "'" + e->name + "' is newer than Lua 5.1. Take out --!lua51 to use it."); continue; }
                if (found || found.member) continue;
                if (of.kind == Type::Library && (assigned || chunk.globalFields.count(of.name))) continue; // the script adds its own
                if (of.kind == Type::Enum && names.oldItems.count(of.name + "." + e->name)) { add(Remark::Old, e->nameAt, e->nameEnd, e->line, "'" + e->name + "' is outdated."); continue; }
                Nearest near1(e->name);
                std::string what;
                for (const Entry& one : script.members(of)) if (!one.member || !one.member->old) near1.look(one.name);
                what = of.kind == Type::Enum ? "Enum." + of.name : of.kind == Type::Library || of.kind == Type::Enums ? of.shown() : of.kind == Type::EnumItem ? "An item of Enum." + of.name : of.name;
                const bool a = of.kind == Type::Value;
                if ((of.kind == Type::Enum || of.kind == Type::Enums) && !old() && (near1.best > 2 || names.newerItems.count(of.name + "." + e->name))) continue; // may be a newer one
                add(Remark::Member, e->nameAt, e->nameEnd, e->line, (a ? article(what) : what) + " has no '" + e->name + "'." + meant(near1));
                continue;
            }
            if (of.kind == Type::Table && !assigned && !of.meta && (of.table || of.note)) {
                if (script.member(of, e->name) || (e->a->kind == Expr::Name && e->a->name == "self") || script.member(of, "__index")) continue; // a class gets its fields anywhere
                Nearest near1(e->name);
                bool there = false;
                for (const Entry& one : script.members(of)) { near1.look(one.name); there |= one.name == e->name; }
                if (!there && !near1.name.empty() && near1.best <= likely(e->name) && !spoken.count(e->name)) add(Remark::Member, e->nameAt, e->nameEnd, e->line, "There is no '" + e->name + "' in it." + meant(near1));
            }
        }
    }

    void calls() {
        for (const Expr* call : chunk.calls) {
            const Expr* callee = Script::bare(call->a);
            const Expr* first = call->list.empty() ? nullptr : Script::bare(call->list[0]);
            if ((callee->kind != Expr::Index && callee->kind != Expr::Method) || !first || first->kind != Expr::String) continue;
            const Type of = script.typeOf(callee->a);
            const bool makes = of.kind == Type::Library && of.name == "Instance" && callee->name == "new";
            const bool service = of.kind == Type::Object && of.name == "DataModel" && callee->name == "GetService";
            const bool asks = of.kind == Type::Object && callee->name == "IsA";
            if (!makes && !service && !asks) continue;
            const Thing* thing = names.kind(first->name);
            if (thing && old() && thing->newer) { add(Remark::Unknown, first->at, first->end, first->line, "'" + first->name + "' is newer than 2017. Take out --!lua51 to use it."); continue; }
            if (thing && (asks || (makes ? thing->made : true))) continue;
            if (service && first->name == "SpecialService") continue;
            Nearest near1(first->name);
            for (const auto& one : names.classes) if (!one.second.hidden && !one.second.old && (makes ? one.second.made : service ? one.second.service : true)) near1.look(one.first);
            add(Remark::Member, first->at, first->end, first->line, thing ? "Scripts can't make a '" + first->name + "'." : "There is no " + std::string(service ? "service" : "class") + " '" + first->name + "'." + meant(near1));
        }
        for (const Expr& one : chunk.exprs) {
            if (one.kind == Expr::Binary && (one.name == "==" || one.name == "~=") && one.a->kind == Expr::Unary && one.a->name == "not" && !(one.b->kind == Expr::True || one.b->kind == Expr::False || (one.b->kind == Expr::Unary && one.b->name == "not")))
                add(Remark::Other, one.a->at, one.end, one.a->line, "'not' only belongs to what stands before '" + one.name + "'. Use '" + (one.name == "==" ? "~=" : "==") + "'.");
        }
    }
};

} // namespace

std::vector<Remark> check(const Script& script, bool command) {
    const Chunk& chunk = script.chunk();
    Checker checker{script, chunk, script.names(), command};
    for (const Expr& one : chunk.exprs) if (one.kind == Expr::String) checker.spoken.insert(one.name);
    if (!chunk.errors.empty()) {
        const Problem& one = chunk.errors[0];
        checker.add(Remark::Error, one.at, one.end, one.line, one.text);
    }
    const bool whole = chunk.errors.empty();
    if (whole) checker.never();
    checker.globals();
    if (whole) checker.locals(); // half a script says nothing about what is used
    checker.members();
    checker.calls();
    std::vector<Remark>& out = checker.out;
    std::stable_sort(out.begin(), out.end(), [](const Remark& a, const Remark& b) { return a.at < b.at; });
    if (!whole) {
        const Remark error = *std::find_if(out.begin(), out.end(), [](const Remark& one) { return one.kind == Remark::Error; });
        // what comes after it may only look wrong because of it
        out.erase(std::remove_if(out.begin(), out.end(), [&](const Remark& one) { return one.kind != Remark::Error && one.end > error.at; }), out.end());
    }
    if (out.size() > 300) out.resize(300);
    return out;
}

} // namespace lua
