#include "engine.h"

#include <windows.h>

namespace {

// Where things are in an object of this Studio's engine. Found from the rows
// of the Explorer, whose texts have to match; the first values are 0.299's.
struct Layout { int row = 36, name = 40, kind = 12, kindName = 4, children = 44, parent = 52; };
Layout gLayout;
bool gChecked, gGood;

bool peek(quintptr at, void* to, size_t size) {
    if (at < 0x10000) return false;
    __try {
        memcpy(to, reinterpret_cast<const void*>(at), size);
        return true;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return false;
    }
}
quintptr word(quintptr at) {
    quintptr out = 0;
    return peek(at, &out, sizeof(out)) ? out : 0;
}
// A std::string as Visual C++ keeps it.
bool text(quintptr at, QByteArray* out, quint32 most) {
    struct { char start[16]; quint32 size, room; } raw;
    if (!peek(at, &raw, sizeof(raw)) || raw.size > raw.room || raw.size > most || raw.room < 15) return false;
    if (raw.room == 15) { *out = QByteArray(raw.start, int(raw.size)); return true; }
    quintptr outside;
    memcpy(&outside, raw.start, sizeof(outside));
    out->resize(int(raw.size));
    return peek(outside, out->data(), raw.size);
}

// Each open place has a tree, and so has one that plays; the others are put away.
QTreeWidget* explorer() {
    static QPointer<QTreeWidget> tree;
    auto current = [](QTreeWidget* one) { return one && one->topLevelItemCount() && !one->isHidden() && isClass(one->parentWidget(), "RobloxExplorerWidget"); };
    if (current(tree)) return tree;
    QTreeWidget* other = nullptr;
    for (QWidget* one : QApplication::allWidgets()) {
        if (!isClass(one, "RobloxExplorerTreeWidget")) continue;
        auto* now = static_cast<QTreeWidget*>(one);
        if (current(now)) { tree = now; return now; }
        if (now->topLevelItemCount()) other = now;
    }
    return other;
}

bool fits(const Layout& layout, const QList<QTreeWidgetItem*>& rows) {
    const QByteArray services = " Workspace Players Lighting ReplicatedFirst ReplicatedStorage ServerScriptService ServerStorage StarterGui StarterPack StarterPlayer SoundService Chat ";
    quintptr parent = 0;
    int named = 0;
    for (QTreeWidgetItem* row : rows) {
        const quintptr node = word(quintptr(row) + layout.row);
        QByteArray name, kind;
        if (!node || !text(word(node + layout.name), &name, 1000) || QString::fromUtf8(name) != row->text(0)) return false;
        const quintptr above = word(node + layout.parent);
        if (!above || (parent && above != parent)) return false;
        parent = above;
        if (services.contains(' ' + name + ' ')) {
            if (!text(word(word(node + layout.kind) + layout.kindName), &kind, 100) || kind != name) return false;
            ++named;
        }
    }
    if (named < 4) return false;
    const quintptr list = word(parent + layout.children), first = word(list), end = word(list + 4);
    if (!first || end <= first || (end - first) % 8 || (end - first) / 8 < quintptr(rows.size())) return false;
    for (quintptr at = first; at < end; at += 8)
        if (word(at) == word(quintptr(rows[0]) + layout.row)) return true;
    return false;
}

bool check() {
    QTreeWidget* tree = explorer();
    if (!tree) return false; // no place is open yet
    QList<QTreeWidgetItem*> rows;
    for (int i = 0; i < tree->topLevelItemCount(); ++i) rows << tree->topLevelItem(i);
    if (rows.size() < 5) return false;
    gChecked = true;
    if (fits(gLayout, rows)) return true;
    // Another build of Studio: look for each place on its own.
    QByteArray found;
    Layout layout;
    const QByteArray wanted = rows[0]->text(0).toUtf8();
    for (layout.row = 8; layout.row < 160; layout.row += 4) {
        const quintptr node = word(quintptr(rows[0]) + layout.row);
        if (!node) continue;
        for (layout.name = 4; layout.name < 200; layout.name += 4) {
            if (!text(word(node + layout.name), &found, 1000) || found != wanted) continue;
            for (layout.kind = 4; layout.kind < 40; layout.kind += 4)
                for (layout.kindName = 0; layout.kindName < 40; layout.kindName += 4) {
                    if (!text(word(word(node + layout.kind) + layout.kindName), &found, 100) || found != wanted) continue;
                    for (layout.parent = 4; layout.parent < 200; layout.parent += 4)
                        for (layout.children = 4; layout.children < 200; layout.children += 4)
                            if (fits(layout, rows)) { gLayout = layout; return true; }
                }
        }
    }
    logLine(QStringLiteral("this Studio keeps its objects in another way: completion knows no names of the place"));
    return false;
}

} // namespace

bool engineReady() {
    if (!gChecked) gGood = check();
    return gGood;
}

QString nodeName(Node node) {
    QByteArray out;
    return engineReady() && text(word(node + gLayout.name), &out, 1000) ? QString::fromUtf8(out) : QString();
}
QString nodeClass(Node node) {
    QByteArray out;
    return engineReady() && text(word(word(node + gLayout.kind) + gLayout.kindName), &out, 100) ? QString::fromLatin1(out) : QString();
}
Node nodeParent(Node node) { return engineReady() ? word(node + gLayout.parent) : 0; }
QVector<Node> nodeChildren(Node node) {
    QVector<Node> out;
    if (!engineReady() || !node) return out;
    const quintptr list = word(node + gLayout.children), first = word(list), end = word(list + 4);
    if (!first || end <= first || (end - first) % 8 || end - first > 8 * 200000) return out;
    for (quintptr at = first; at < end; at += 8)
        if (const quintptr child = word(at)) out << child;
    return out;
}

Node rowNode(const QModelIndex& row) {
    return engineReady() && row.isValid() ? word(quintptr(row.internalPointer()) + gLayout.row) : 0;
}
Node placeRoot() {
    if (!engineReady() || !explorer()) return 0;
    const Node first = word(quintptr(explorer()->topLevelItem(0)) + gLayout.row);
    return nodeParent(first);
}

// The editor knows its document, and that the script. Both are found by the
// script's class, and the name on the tab.
Node editorNode(QWidget* editor) {
    static int gDocument = 40, gScript = 40;
    if (!engineReady() || !editor) return 0;
    auto isScript = [](Node node) {
        const QString kind = nodeClass(node);
        return kind == QLatin1String("Script") || kind == QLatin1String("LocalScript") || kind == QLatin1String("ModuleScript");
    };
    const Node known = word(word(quintptr(editor) + gDocument) + gScript);
    if (known && isScript(known)) return known;
    for (int a = 0; a < 400; a += 4) {
        const quintptr document = word(quintptr(editor) + a);
        if (!document) continue;
        for (int b = 0; b < 200; b += 4) {
            const Node node = word(document + b);
            if (node && isScript(node)) { gDocument = a; gScript = b; return node; }
        }
    }
    return 0;
}

bool nodeSource(Node node, QString* source) {
    // Beside a script's source is its MD5, which shows which text it is.
    static QHash<QString, int> places; // class -> offset, negative: of a pointer to it
    const QString kind = nodeClass(node);
    QByteArray out;
    auto read = [&](int place) { return place >= 0 ? text(node + place, &out, 4000000) : text(word(node - place), &out, 4000000); };
    if (!places.contains(kind)) {
        QSet<QByteArray> sums;
        QVector<int> maybe;
        for (int at = 60; at < 500; at += 4)
            for (int place : {at, -at})
                if (read(place) && !out.isEmpty()) {
                    if (out.size() == 32) sums << out;
                    maybe << place;
                }
        for (int place : maybe)
            if (read(place) && sums.contains(QCryptographicHash::hash(out, QCryptographicHash::Md5).toHex())) { places.insert(kind, place); break; }
        if (!places.contains(kind)) return false;
    }
    if (!read(places.value(kind))) return false;
    *source = QString::fromUtf8(out);
    return true;
}
