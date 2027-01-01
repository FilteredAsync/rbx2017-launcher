#include "lua_types.h"

#include <algorithm>
#include <cstring>

namespace lua {

namespace {
Type simple(Type::Kind kind) { Type out; out.kind = kind; return out; }
Type value(const std::string& name) { Type out; out.kind = Type::Value; out.name = name; out.sure = true; return out; }
Type library(const std::string& name) { Type out; out.kind = Type::Library; out.name = name; out.sure = true; return out; }
Type listOf(const Type& element) { Type out; out.kind = Type::List; out.element = std::make_shared<Type>(element); return out; }
std::string lower(std::string text) { for (char& c : text) c = char(tolower(c)); return text; }

// The names people give things say what they are, where nothing else does.
const char* usual(const std::string& name) {
    static const std::map<std::string, const char*> all = {{"player", "Player"}, {"plr", "Player"}, {"character", "Model"}, {"char", "Model"}, {"humanoid", "Humanoid"}, {"hum", "Humanoid"}, {"mouse", "Mouse"}, {"tool", "Tool"}, {"camera", "Camera"}, {"part", "BasePart"}, {"hit", "BasePart"}, {"otherpart", "BasePart"}, {"rootpart", "BasePart"}, {"model", "Model"}};
    const auto found = all.find(lower(name));
    return found == all.end() ? nullptr : found->second;
}
// What is in every character and player, though not in the place before the game runs.
const char* running(const std::string& name) {
    static const std::map<std::string, const char*> all = {{"Humanoid", "Humanoid"}, {"HumanoidRootPart", "Part"}, {"Head", "Part"}, {"Torso", "Part"}, {"UpperTorso", "MeshPart"}, {"LowerTorso", "MeshPart"}, {"Left Arm", "Part"}, {"Right Arm", "Part"}, {"Left Leg", "Part"}, {"Right Leg", "Part"}, {"Animator", "Animator"}, {"PlayerGui", "PlayerGui"}, {"Backpack", "Backpack"}, {"PlayerScripts", "PlayerScripts"}, {"StarterGear", "StarterGear"}, {"Handle", "Part"}, {"leaderstats", "Folder"}};
    const auto found = all.find(name);
    return found == all.end() ? nullptr : found->second;
}
} // namespace

std::string Type::shown() const {
    switch (kind) {
    case Nil: return "nil";
    case Boolean: return "boolean";
    case Number: return "number";
    case String: return "string";
    case Function: return "function";
    case Table: return "table";
    case List: return element && *element ? "list of " + element->shown() : "list";
    case Enums: return "Enum";
    case Enum:
    case EnumItem: return "Enum." + name;
    case Object:
    case Value:
    case Library: return name;
    default: return std::string();
    }
}

Script::Script(const Text& source, const Names& names, Place* place, Place::Node self) : chunk_(parse(source)), names_(names), place_(place), self_(self) {}
Script::~Script() {}

Type Script::object(Place::Node node, bool sure) const {
    Type out;
    if (!node || !place_) return out;
    out.kind = Type::Object;
    out.name = place_->kind(node);
    out.node = node;
    out.sure = sure;
    return out;
}

Type Script::named(const std::string& given) const {
    std::string name = given.substr(0, given.find(','));
    if (name.empty() || name == "void" || name == "any" || name == "Variant" || name == "Tuple" || name == "value") return Type();
    if (name.back() == '?') name.pop_back();
    if (name == "bool" || name == "boolean") return simple(Type::Boolean);
    if (name == "int" || name == "float" || name == "double" || name == "int64" || name == "number") return simple(Type::Number);
    if (name == "string" || name == "text" || name == "Content" || name == "ProtectedString" || name == "BinaryString") return simple(Type::String);
    if (name == "nil") return simple(Type::Nil);
    if (name == "function" || name == "Function") return simple(Type::Function);
    if (name == "pairs") return simple(Type::Pairs);
    if (name == "table" || name == "Dictionary" || name == "Map") return simple(Type::Table);
    if (name == "list" || name == "Array") return listOf(Type());
    if (name == "connection") return value("RBXScriptConnection");
    if (name == "event" || name == "EventInstance") return value("RBXScriptSignal");
    if (name == "CoordinateFrame") return value("CFrame");
    if (name == "Objects") return listOf(named("Instance"));
    if (name == "Object" || name == "object") name = "Instance";
    if (name.compare(0, 8, "list of ") == 0) return listOf(named(name.substr(8)));
    Type out;
    const bool isEnum = name.compare(0, 5, "Enum.") == 0;
    if (!isEnum && names_.classes.count(name)) {
        out.kind = Type::Object;
        out.name = name;
        out.sure = name != "Instance" && name != "BasePart" && name != "Model" && name != "GuiObject";
        return out;
    }
    if (!isEnum && names_.values.count(name)) return value(name);
    const std::string plain = isEnum ? name.substr(5) : name;
    if (names_.enums.count(plain)) { out.kind = Type::EnumItem; out.name = plain; out.sure = true; }
    return out;
}

Type Script::noted(const Note* note, int depth) const {
    Type out;
    if (!note || depth > 12) return out;
    if (note->kind == Note::Named) {
        const auto own = chunk_->types.find(note->name);
        if (own != chunk_->types.end() && own->second != note) return noted(own->second, depth + 1);
        if ((note->name == "Array" || note->name == "List") && note->args.size() == 1) return listOf(noted(note->args[0], depth + 1));
        return named(note->name);
    }
    if (note->kind == Note::List) return listOf(noted(note->element, depth + 1));
    if (note->kind == Note::Func) return simple(Type::Function);
    if (note->kind == Note::Table) {
        if (note->fields.empty() && note->element) return listOf(noted(note->element, depth + 1));
        out.kind = Type::Table;
        out.note = note;
        out.of = this;
    }
    return out;
}

Type Script::global(const std::string& name) const {
    if (const Member* one = names_.global.own(name)) {
        if (one->kind == Member::Function) { Type out = simple(Type::Function); out.member = one; return out; }
        const Place::Node root = place_ ? place_->root() : 0;
        if (name == "script" && self_) return object(self_);
        if ((name == "game" || name == "Game") && root) return object(root);
        if (name == "workspace" || name == "Workspace") {
            if (root) for (Place::Node node : place_->children(root)) if (place_->kind(node) == "Workspace") return object(node);
        }
        Type out = named(one->type);
        if (name == "script") out.sure = false;
        return out;
    }
    if (name == "Enum") return simple(Type::Enums);
    if (names_.libraries.count(name)) return library(name);
    if (names_.values.count(name) && names_.knows(name)) return library(name);
    return Type();
}

Type Script::child(const Type& type, const std::string& name) const {
    if (type.kind != Type::Object) return Type();
    if (type.node && place_) {
        if (name == "Parent") return object(place_->parent(type.node));
        for (Place::Node node : place_->children(type.node)) if (place_->name(node) == name) return object(node);
    }
    // While the game runs, a player has copies of what is in StarterGui and so on.
    const Place::Node root = place_ ? place_->root() : 0;
    const char* const from = type.name == "PlayerGui" ? "StarterGui" : type.name == "Backpack" ? "StarterPack" : type.name == "PlayerScripts" ? "StarterPlayer" : nullptr;
    if (from && root) {
        for (Place::Node node : place_->children(root)) {
            if (place_->kind(node) != from) continue;
            if (type.name == "PlayerScripts") {
                for (Place::Node inner : place_->children(node)) if (place_->kind(inner) == "StarterPlayerScripts") return child(object(inner), name);
                return Type();
            }
            return child(object(node), name);
        }
    }
    return Type();
}

// The fields a table gets: where it is made, and later by name.
void Script::tableFields(const Type& type, std::vector<std::pair<std::string, const Field*>>* out) const {
    const Script& in = type.of ? *type.of : *this;
    auto add = [&](const std::vector<Field>& fields) { for (const Field& one : fields) out->emplace_back(one.name, &one); };
    if (!type.local) return;
    const auto own = in.chunk_->fields.find(type.local);
    if (own != in.chunk_->fields.end()) add(own->second);
    if (type.local->kind == Local::Self) return;
    // Thing.new() puts fields on a self that is a Thing; Thing:Name() on its own self.
    for (const auto& one : in.chunk_->fields) {
        const Local* self = one.first;
        if (self == type.local) continue;
        const Expr* of = self->kind == Local::Self && self->owner && self->owner->self ? self->owner->self : nullptr;
        const Expr* made = bare(self->value);
        if (!of && made && made->kind == Expr::Call && made->a->kind == Expr::Name && made->a->name == "setmetatable" && made->list.size() > 1) of = bare(made->list[1]);
        if (of && of->kind == Expr::Name && of->local == type.local) add(one.second);
    }
}
Type Script::fieldType(const Field& field) const {
    if (field.value) return typeOf(field.value);
    if (field.function) { Type out = simple(Type::Function); out.function = field.function; out.of = this; return out; }
    return Type();
}

Type Script::member(const Type& type, const std::string& name) const {
    Type out;
    switch (type.kind) {
    case Type::Object: {
        if (name == "Parent" && type.node && place_) return object(place_->parent(type.node));
        if (const Member* one = names_.member(type.name, name)) {
            out = one->kind == Member::Function || one->kind == Member::Callback ? simple(Type::Function) : one->kind == Member::Event ? value("RBXScriptSignal") : named(one->type);
            if (type.name == "DataModel" && one->kind == Member::Property) { const Type there = child(type, name); if (there) out = there; }
            out.member = one;
            out.owner = type.name;
            out.element = one->kind == Member::Property ? out.element : std::make_shared<Type>(type);
            return out;
        }
        out = child(type, name);
        if (!out && type.name == "DataModel" && names_.kind(name) && names_.kind(name)->service) return named(name);
        if (!out && (type.name == "Player" || type.name == "Model" || type.name == "Tool" || type.name == "Instance" || type.name == "Humanoid")) if (const char* one = running(name)) { out = named(one); out.sure = false; }
        return out;
    }
    case Type::Value:
    case Type::EnumItem:
    case Type::Library: {
        const std::string key = type.kind == Type::EnumItem ? "EnumItem" : type.name;
        const auto lib = names_.libraries.find(key);
        const auto val = names_.values.find(key);
        const Member* one = nullptr;
        if (type.kind == Type::Library && lib != names_.libraries.end()) one = lib->second.own(name);
        if (!one && val != names_.values.end()) { one = val->second.own(name); if (one && one->of == (type.kind == Type::Library)) one = nullptr; }
        if (!one) return out;
        out = one->kind == Member::Function ? simple(Type::Function) : one->kind == Member::Event ? value("RBXScriptSignal") : named(one->type);
        out.member = one;
        out.owner = key;
        if (one->kind != Member::Property) out.element = std::make_shared<Type>(type);
        return out;
    }
    case Type::String: {
        Type of = library("string");
        return member(of, name);
    }
    case Type::Enums:
        if (names_.enums.count(name)) { out.kind = Type::Enum; out.name = name; out.sure = true; }
        else if (const Member* one = names_.values.count("Enums") ? names_.values.at("Enums").own(name) : nullptr) { out = simple(Type::Function); out.member = one; }
        return out;
    case Type::Enum: {
        const auto& items = names_.enums.at(type.name);
        if (std::find(items.begin(), items.end(), name) != items.end()) { out.kind = Type::EnumItem; out.name = type.name; out.sure = true; }
        else if (const Member* one = names_.values.count("Enum") ? names_.values.at("Enum").own(name) : nullptr) { out = simple(Type::Function); out.member = one; }
        return out;
    }
    case Type::Table: {
        const Script& in = type.of ? *type.of : *this;
        if (type.table)
            for (size_t i = 0; i < type.table->keys.size(); ++i)
                if (type.table->keys[i] && type.table->keys[i]->kind == Expr::String && type.table->keys[i]->name == name) return in.typeOf(type.table->list[i]);
        if (type.note) for (const auto& one : type.note->fields) if (one.first == name) return in.noted(one.second);
        std::vector<std::pair<std::string, const Field*>> fields;
        tableFields(type, &fields);
        for (const auto& one : fields)
            if (one.first == name) { const Type found = in.fieldType(*one.second); if (found) return found; out = found; }
        if (!out && type.meta && type.meta->kind == Type::Table) return member(*type.meta, name);
        return out;
    }
    default: return out;
    }
}

std::vector<Entry> Script::members(const Type& type) const {
    std::vector<Entry> out;
    std::set<std::string> seen;
    auto add = [&](const std::string& name, const Type& kind, const Member* member) {
        if (name.empty() || name == kCursor || !seen.insert(name).second) return;
        Entry one;
        one.name = name;
        one.type = kind;
        one.member = member;
        out.push_back(one);
    };
    switch (type.kind) {
    case Type::Object: {
        std::vector<Place::Node> inside;
        if (place_ && type.node) inside = place_->children(type.node);
        else if (type.name == "PlayerGui" || type.name == "Backpack") {
            const Place::Node root = place_ ? place_->root() : 0;
            if (root) for (Place::Node node : place_->children(root)) if (place_->kind(node) == (type.name == "PlayerGui" ? "StarterGui" : "StarterPack")) inside = place_->children(node);
        }
        if (type.name != "DataModel")
            for (Place::Node node : inside) {
                if (out.size() > 2000) break;
                static const Member kChild = [] { Member m; m.kind = Member::Child; return m; }();
                const std::string name = place_->name(node);
                if (!names_.member(type.name, name)) add(name, object(node), &kChild);
            }
        for (const Member* one : names_.all(type.name)) add(one->name, one->kind == Member::Function || one->kind == Member::Callback ? simple(Type::Function) : one->kind == Member::Event ? value("RBXScriptSignal") : named(one->type), one);
        if (type.name == "DataModel") for (const auto& one : names_.classes) if (one.second.service && !one.second.hidden) add(one.first, named(one.first), nullptr);
        break;
    }
    case Type::Value:
    case Type::EnumItem:
    case Type::Library: {
        const std::string key = type.kind == Type::EnumItem ? "EnumItem" : type.name;
        const auto lib = names_.libraries.find(key);
        const auto val = names_.values.find(key);
        if (type.kind == Type::Library && lib != names_.libraries.end()) for (const Member& one : lib->second.members) add(one.name, one.kind == Member::Function ? simple(Type::Function) : named(one.type), &one);
        if (val != names_.values.end()) for (const Member& one : val->second.members) if (one.of != (type.kind == Type::Library)) add(one.name, one.kind == Member::Function ? simple(Type::Function) : one.kind == Member::Event ? value("RBXScriptSignal") : named(one.type), &one);
        break;
    }
    case Type::String: return members(library("string"));
    case Type::Enums: for (const auto& one : names_.enums) { Type kind; kind.kind = Type::Enum; kind.name = one.first; add(one.first, kind, nullptr); } break;
    case Type::Enum: for (const std::string& one : names_.enums.at(type.name)) { Type kind; kind.kind = Type::EnumItem; kind.name = type.name; add(one, kind, nullptr); } break;
    case Type::Table: {
        const Script& in = type.of ? *type.of : *this;
        if (type.table) for (size_t i = 0; i < type.table->keys.size(); ++i) if (type.table->keys[i] && type.table->keys[i]->kind == Expr::String) add(type.table->keys[i]->name, in.typeOf(type.table->list[i]), nullptr);
        if (type.note) for (const auto& one : type.note->fields) add(one.first, in.noted(one.second), nullptr);
        std::vector<std::pair<std::string, const Field*>> fields;
        tableFields(type, &fields);
        for (const auto& one : fields) add(one.first, in.fieldType(*one.second), nullptr);
        if (type.meta && type.meta->kind == Type::Table) for (const Entry& one : members(*type.meta)) add(one.name, one.type, one.member);
        break;
    }
    default: break;
    }
    return out;
}

Type Script::itemOf(const Type& list, int index) const {
    if (list.kind == Type::Pairs) return list.element ? itemOf(*list.element, index) : Type();
    if (list.kind == Type::List) return index == 0 ? simple(Type::Number) : index == 1 && list.element ? *list.element : Type();
    if (list.kind == Type::Table) {
        const Script& in = list.of ? *list.of : *this;
        if (!list.table || list.table->list.empty()) return Type();
        const Expr* key = list.table->keys[0];
        if (index == 0) return simple(key ? Type::String : Type::Number);
        if (index == 1) return in.typeOf(list.table->list[0]);
    }
    return Type();
}

// A function given to an event gets what the event says.
Type Script::argumentType(const lua::Function* f, int index) const {
    const Member* from = nullptr;
    if (f->call) {
        const Expr* callee = f->call->a;
        const Type called = typeOf(callee);
        if (called.element && called.element->member && called.element->member->kind == Member::Event) from = called.element->member;
        else if (callee->kind == Expr::Method || callee->kind == Expr::Index) {
            const Type of = typeOf(callee->a);
            if (of.member && of.member->kind == Member::Event) from = of.member;
            // BindToRenderStep and the like give nothing worth knowing.
        }
    } else if (f->target && f->target->kind == Expr::Index) {
        const Type of = typeOf(f->target->a);
        if (of.kind == Type::Object) { const Member* one = names_.member(of.name, f->target->name); if (one && one->kind == Member::Callback) from = one; }
    }
    if (!from) return Type();
    int at = 0;
    for (size_t start = 0; start < from->args.size(); ++at) {
        size_t end = from->args.find(", ", start);
        if (end == std::string::npos) end = from->args.size();
        if (at == index) {
            const std::string one = from->args.substr(start, end - start);
            const size_t colon = one.find(": ");
            if (colon == std::string::npos) { const char* guess = usual(one); return guess ? named(guess) : Type(); }
            const std::string name = one.substr(0, colon);
            Type out = named(one.substr(colon + 2));
            if (out.kind == Type::Object && out.name == "Instance") if (const char* guess = usual(name)) { out = named(guess); out.sure = false; }
            return out;
        }
        start = end + 2;
    }
    return Type();
}

Type Script::typeOf(const Local* local) const {
    if (!local) return Type();
    const auto found = knownLocals_.find(local);
    if (found != knownLocals_.end()) return found->second;
    if (busy_.size() > 200 || !busy_.insert(local).second) return Type();
    const Type out = computeLocal(local);
    busy_.erase(local);
    return knownLocals_[local] = out;
}

Type Script::computeLocal(const Local* local) const {
    if (local->note) { const Type out = noted(local->note); if (out) return out; }
    if (local->kind == Local::Self) {
        if (local->owner && local->owner->self) {
            Type out = typeOf(local->owner->self);
            return out;
        }
        return Type();
    }
    if (local->kind == Local::Param) {
        if (local->owner) {
            int index = -1;
            for (size_t i = 0; i < local->owner->params.size(); ++i) if (local->owner->params[i] == local) index = int(i);
            const Type out = argumentType(local->owner, index);
            if (out) return out;
        }
        Type out;
        if (const char* guess = usual(local->name)) out = named(guess);
        out.sure = false;
        return out;
    }
    if (local->kind == Local::Loop) {
        if (!local->loopPairs) return simple(Type::Number);
        return local->value ? itemOf(typeOf(local->value), local->index) : Type();
    }
    if (!local->value) return Type();
    if (local->index > 0) { // a later result of a call
        const Expr* call = bare(local->value);
        if (call->kind != Expr::Call) return Type();
        const Type called = typeOf(call->a);
        if (called.member && called.member->name.compare(0, 14, "FindPartOnRay") >= 0 && called.member->name.compare(0, 13, "FindPartOnRay") == 0) return local->index < 3 ? value("Vector3") : named("Enum.Material");
        if (called.function && called.of) for (const auto& one : called.function->returns) if (int(one.size()) > local->index) { const Type out = called.of->typeOf(one[local->index]); if (out) return out; }
        return Type();
    }
    Type out = typeOf(local->value);
    if (out.kind == Type::Table && !out.of) out.of = this;
    if (out.kind == Type::Table && out.of == this && !out.local) out.local = local;
    if (!out && local->value) if (const char* guess = usual(local->name)) { out = named(guess); out.sure = false; }
    return out;
}

Type Script::typeOf(const Expr* e) const {
    if (!e) return Type();
    const auto found = known_.find(e);
    if (found != known_.end()) return found->second;
    if (busy_.size() > 200 || !busy_.insert(e).second) return Type();
    const Type out = compute(e);
    busy_.erase(e);
    return known_[e] = out;
}

Type Script::compute(const Expr* e) const {
    switch (e->kind) {
    case Expr::Nil: return simple(Type::Nil);
    case Expr::True:
    case Expr::False: return simple(Type::Boolean);
    case Expr::Number: return simple(Type::Number);
    case Expr::String:
    case Expr::Interp: return simple(Type::String);
    case Expr::Func: { Type out = simple(Type::Function); out.function = e->function; out.of = this; return out; }
    case Expr::Table: { Type out = simple(Type::Table); out.table = e; out.of = this; return out; }
    case Expr::Paren: return typeOf(e->a);
    case Expr::Cast: { const Type out = noted(e->note); return out ? out : typeOf(e->a); }
    case Expr::Choice: { const Type out = typeOf(e->a); return out ? out : typeOf(e->b); }
    case Expr::Name: {
        if (e->local) return typeOf(e->local);
        const auto own = chunk_->globals.find(e->name);
        if (own != chunk_->globals.end() && own->second) return typeOf(own->second);
        return global(e->name);
    }
    case Expr::Index:
    case Expr::Method: return member(typeOf(e->a), e->name);
    case Expr::Key: {
        const Type of = typeOf(e->a);
        const Expr* key = bare(e->b);
        if (key && key->kind == Expr::String) return member(of, key->name);
        return itemOf(of, 1);
    }
    case Expr::Unary: return e->name == "not" ? simple(Type::Boolean) : e->name == "#" ? simple(Type::Number) : typeOf(e->a);
    case Expr::Binary: {
        const std::string& op = e->name;
        if (op == "..") return simple(Type::String);
        if (op == "==" || op == "~=" || op == "<" || op == ">" || op == "<=" || op == ">=") return simple(Type::Boolean);
        const Type a = typeOf(e->a), b = typeOf(e->b);
        if (op == "and") return b;
        if (op == "or") return a && a.kind != Type::Nil && a.kind != Type::Boolean ? a : b;
        const auto is = [](const Type& t, const char* name) { return t.kind == Type::Value && t.name == name; };
        if (is(a, "CFrame")) return op == "*" && is(b, "Vector3") ? b : a;
        if (is(a, "Vector3") || is(a, "Vector2") || is(a, "UDim2") || is(a, "UDim")) return a;
        if (is(b, "Vector3") || is(b, "Vector2")) return b;
        if (a.kind == Type::Number || b.kind == Type::Number || (!a && !b)) return simple(Type::Number);
        return Type();
    }
    case Expr::Call: return resultOf(e);
    default: return Type();
    }
}

Type Script::module(Place::Node node) const {
    if (!node || !place_) return Type();
    int depth = 0;
    for (const Script* one = this; one; one = one->user_, ++depth) if (one->self_ == node) return Type(); // in a circle
    if (depth > 5) return Type();
    auto found = modules_.find(node);
    if (found == modules_.end()) {
        Text source;
        if (!place_->source(node, &source) || source.size() > 400000) return Type();
        std::unique_ptr<Script> one(new Script(source, names_, place_, node));
        one->user_ = this;
        found = modules_.emplace(node, std::move(one)).first;
    }
    const auto& returns = found->second->chunk_->main->returns;
    return returns.empty() || returns.back().empty() ? Type() : found->second->typeOf(returns.back()[0]);
}

Type Script::resultOf(const Expr* call) const {
    const Expr* callee = bare(call->a);
    const Expr* first = call->list.empty() ? nullptr : bare(call->list[0]);
    const std::string word = first && first->kind == Expr::String ? first->name : std::string();
    if (callee->kind == Expr::Name && !callee->local) {
        if (callee->name == "setmetatable" && call->list.size() > 1) {
            Type out = typeOf(call->list[0]);
            if (!out) out = simple(Type::Table);
            const Type meta = typeOf(call->list[1]);
            if (meta.kind == Type::Table) {
                // setmetatable(t, {__index = Thing}) or a Thing with Thing.__index = Thing
                const Type index = member(meta, "__index");
                out.meta = std::make_shared<Type>(index.kind == Type::Table ? index : meta);
            }
            return out;
        }
        if (callee->name == "require" && first) {
            const Type of = typeOf(first);
            if (of.kind == Type::Object && of.name == "ModuleScript") return of.node ? module(of.node) : Type();
            return Type();
        }
        if ((callee->name == "pairs" || callee->name == "ipairs") && first) {
            Type out = simple(Type::Pairs);
            out.element = std::make_shared<Type>(typeOf(first));
            return out;
        }
        if (callee->name == "assert" && first) return typeOf(first);
        if (callee->name == "unpack" && first) return itemOf(typeOf(first), 1);
    }
    if (callee->kind == Expr::Index || callee->kind == Expr::Method) {
        const Type of = typeOf(callee->a);
        const std::string& name = callee->name;
        if (of.kind == Type::Library && of.name == "Instance" && name == "new") {
            Type out = named(word);
            if (out.kind != Type::Object) out = named("Instance");
            else out.sure = true;
            return out;
        }
        if (of.kind == Type::Object) {
            if ((name == "GetService" || name == "getService" || name == "service" || name == "FindService") && of.name == "DataModel") {
                if (word == "SpecialService") return named("SpecialService");
                if (of.node && place_) for (Place::Node node : place_->children(of.node)) if (place_->kind(node) == word) return object(node);
                const Type out = named(word);
                return out ? out : named("Instance");
            }
            if (name == "FindFirstChild" || name == "WaitForChild" || name == "findFirstChild") {
                Type out = child(of, word);
                if (!out && call->list.size() > 1 && name != "WaitForChild" && of.node && place_ && call->list[1]->kind == Expr::True) {
                    std::vector<Place::Node> all = place_->children(of.node);
                    for (size_t i = 0; i < all.size() && i < 20000 && !out; ++i) {
                        if (place_->name(all[i]) == word) out = object(all[i]);
                        for (Place::Node node : place_->children(all[i])) all.push_back(node);
                    }
                }
                if (!out) if (const char* one = running(word)) { out = named(one); out.sure = false; }
                return out ? out : named("Instance");
            }
            if (name.compare(0, 9, "FindFirst") == 0 && name != "FindFirstAncestor") { // ...ChildOfClass, ...ChildWhichIsA, ...AncestorOfClass
                if (of.node && place_ && name.compare(0, 14, "FindFirstChild") == 0) for (Place::Node node : place_->children(of.node)) if (names_.isA(place_->kind(node), word)) return object(node);
                const Type out = named(word);
                return out ? out : named("Instance");
            }
            if (name == "Clone" || name == "clone") return of;
            if (name == "GetChildren" || name == "getChildren" || name == "GetDescendants" || name == "children") {
                Type element = named("Instance");
                if (of.node && place_ && name != "GetDescendants") {
                    const std::vector<Place::Node> all = place_->children(of.node);
                    std::string kind;
                    for (Place::Node node : all) { const std::string one = place_->kind(node); if (kind.empty()) kind = one; else if (kind != one) { kind.clear(); break; } }
                    if (!kind.empty()) { element = named(kind); element.node = all[0]; element.sure = false; }
                }
                return listOf(element);
            }
            if (name == "GetPlayers" || name == "getPlayers") return listOf(named("Player"));
        }
        if (of.kind == Type::Enum && name == "GetEnumItems") { Type item; item.kind = Type::EnumItem; item.name = of.name; return listOf(item); }
        if (of.member && of.member->kind == Member::Event && (name == "Wait" || name == "wait")) {
            const std::string& args = of.member->args;
            const size_t colon = args.find(": ");
            Type out = colon == std::string::npos ? Type() : named(args.substr(colon + 2, args.find(", ") == std::string::npos ? std::string::npos : args.find(", ") - colon - 2));
            if (out.kind == Type::Object && out.name == "Instance") if (const char* guess = usual(args.substr(0, colon))) out = named(guess);
            out.sure = false;
            return out;
        }
    }
    const Type called = typeOf(call->a);
    if (called.kind != Type::Function) return Type();
    if (called.member) return named(called.member->type);
    if (called.function && called.of) {
        if (called.function->returnNote) { const Type out = called.of->noted(called.function->returnNote); if (out) return out; }
        for (const auto& one : called.function->returns)
            if (!one.empty()) { const Type out = called.of->typeOf(one[0]); if (out && out.kind != Type::Nil) return out; }
    }
    return Type();
}

} // namespace lua
