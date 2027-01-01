// Only in test builds: does what the lines of in.txt in RADON_TEST_DIR say and
// answers in out.txt. Never ships (build.py --tests).
#include "engine.h"
#include "icons.h"
#include "settings.h"
#include "trust.h"

#include <windows.h>

namespace {

QString gFolder;

QList<QWidget*> everything() {
    QList<QWidget*> all = QApplication::allWidgets();
    return all;
}

QString path(QWidget* widget) { return QString::fromLatin1(widget->metaObject()->className()) + (widget->objectName().isEmpty() ? QString() : QLatin1Char('#') + widget->objectName()); }

// Class, Class%2, #name, Class#name, @hex (address); visible ones first.
QWidget* find(const QString& what) {
    if (what.startsWith(QLatin1Char('@'))) {
        auto* wanted = reinterpret_cast<QWidget*>(what.mid(1).toULongLong(nullptr, 16));
        return everything().contains(wanted) ? wanted : nullptr;
    }
    if (what == QLatin1String("focus")) return QApplication::focusWidget();
    int index = what.section(QLatin1Char('%'), 1).toInt();
    const QString name = what.section(QLatin1Char('%'), 0, 0), kind = name.section(QLatin1Char('#'), 0, 0), own = name.section(QLatin1Char('#'), 1);
    for (int round = 0; round < 2; ++round)
        for (QWidget* one : everything()) {
            if (one->isVisible() != (round == 0)) continue;
            if ((!kind.isEmpty() && !isClass(one, kind.toLatin1())) || (!own.isEmpty() && one->objectName() != own)) continue;
            if (index-- == 0) return one;
        }
    return nullptr;
}

void tree(QWidget* widget, int depth, QStringList& out, bool hidden) {
    if (!hidden && !widget->isVisible()) return;
    const QRect at = widget->geometry();
    QString line = QString(depth * 2, QLatin1Char(' ')) + path(widget) + QStringLiteral(" @%1 %2,%3 %4x%5%6").arg(quintptr(widget), 0, 16).arg(at.x()).arg(at.y()).arg(at.width()).arg(at.height()).arg(widget->isVisible() ? QString() : QStringLiteral(" hidden"));
    for (const char* name : {"text", "windowTitle", "title", "placeholderText"}) {
        const QString text = widget->property(name).toString();
        if (!text.isEmpty()) line += QStringLiteral(" %1=\"%2\"").arg(latin(name)).arg(text.left(60).replace(QLatin1Char('\n'), QLatin1Char('|')));
    }
    if (!widget->styleSheet().isEmpty()) line += QStringLiteral(" css=\"%1\"").arg(widget->styleSheet().simplified().left(200));
    out << line;
    for (QObject* child : widget->children())
        if (child->isWidgetType()) tree(static_cast<QWidget*>(child), depth + 1, out, hidden);
}

void sendKey(QWidget* to, int key, Qt::KeyboardModifiers with, const QString& text) {
    QKeyEvent down(QEvent::KeyPress, key, with, text), up(QEvent::KeyRelease, key, with, text);
    QApplication::sendEvent(to, &down);
    QApplication::sendEvent(to, &up);
}

QString run(const QStringList& in) {
    const QString what = in.value(0);
    if (what == QLatin1String("tops")) {
        QStringList out;
        for (QWidget* one : QApplication::topLevelWidgets())
            if (one->isVisible() || in.size() > 1) out << latin(typeid(*one).name()) + QLatin1Char(' ') + path(one) + QStringLiteral(" @%1 %2x%3 %4 \"%5\"").arg(quintptr(one), 0, 16).arg(one->width()).arg(one->height()).arg(one->isVisible() ? QStringLiteral("visible") : QStringLiteral("hidden")).arg(one->windowTitle());
        return out.join(QLatin1Char('\n'));
    }
    if (what == QLatin1String("files")) { // files :/PATH
        QStringList out;
        QDirIterator all(in.value(1), QDirIterator::Subdirectories);
        while (all.hasNext()) out << all.next();
        return out.join(QLatin1Char('\n'));
    }
    if (what == QLatin1String("copy")) { // copy :/FILE FILE
        QFile::remove(in.value(2));
        return QFile::copy(in.value(1), in.value(2)) ? QStringLiteral("ok") : QStringLiteral("not copied");
    }
    if (what == QLatin1String("icon")) return in.value(2).isEmpty() ? (resetIcon(in.value(1)), QStringLiteral("ok")) : setOwnIcon(in.value(1), in.value(2)); // icon CLASS [FILE]
    if (what == QLatin1String("set")) { // set JSON: the settings, whole or some of them
        const QJsonObject some = QJsonDocument::fromJson(in.value(1).toUtf8()).object();
        change([&](Settings& all) {
            QJsonObject now = QJsonDocument::fromJson(all.toJson()).object();
            for (auto one = some.begin(); one != some.end(); ++one) now.insert(one.key(), one.value());
            all = Settings::fromJson(QJsonDocument(now).toJson());
        });
        return QString::fromUtf8(settings().toJson());
    }
    if (what == QLatin1String("place")) { // place [DEPTH]: the objects as the add-on reads them
        QStringList out(engineReady() ? QStringLiteral("ready") : QStringLiteral("not ready"));
        std::function<void(Node, int)> walk = [&](Node node, int depth) {
            QString source;
            out << QString(depth * 2, QLatin1Char(' ')) + nodeName(node) + QStringLiteral(" : ") + nodeClass(node) + (nodeClass(node).endsWith(QLatin1String("Script")) && nodeSource(node, &source) ? QStringLiteral(" %1 characters").arg(source.size()) : QString());
            if (depth < in.value(1).toInt()) for (Node child : nodeChildren(node)) walk(child, depth + 1);
        };
        walk(placeRoot(), 0);
        for (QWidget* one : everything()) if (isClass(one, "ScriptTextEditor")) out << QStringLiteral("editor of ") + nodeName(editorNode(one));
        return out.join(QLatin1Char('\n'));
    }
    if (what == QLatin1String("sheets")) {
        QStringList out(QStringLiteral("app: ") + qApp->styleSheet());
        for (QWidget* one : everything()) if (!one->styleSheet().isEmpty()) out << path(one) + QStringLiteral(": ") + one->styleSheet();
        return out.join(QLatin1Char('\n'));
    }
    if (what == QLatin1String("objects")) { // objects PART-OF-CLASS
        QStringList out;
        for (QObject* one : qApp->findChildren<QObject*>())
            if (QString::fromLatin1(one->metaObject()->className()).contains(in.value(1))) out << QString::fromLatin1(one->metaObject()->className()) + QLatin1Char('#') + one->objectName();
        return out.join(QLatin1Char('\n'));
    }
    if (what == QLatin1String("style")) { // style [PROPERTY VALUE]
        for (QObject* one : qApp->findChildren<QObject*>()) {
            if (!isClass(one, "Qtitan::RibbonStyle")) continue;
            if (in.size() > 2) one->setProperty(in[1].toLatin1(), in[2].toInt());
            QStringList out;
            for (int i = 0; i < one->metaObject()->propertyCount(); ++i) out << latin(one->metaObject()->property(i).name()) + QLatin1Char('=') + one->metaObject()->property(i).read(one).toString();
            for (int i = 0; i < one->metaObject()->enumeratorCount(); ++i)
                for (int j = 0; j < one->metaObject()->enumerator(i).keyCount(); ++j) out << latin(one->metaObject()->enumerator(i).name()) + QLatin1Char(':') + latin(one->metaObject()->enumerator(i).key(j)) + QLatin1Char('=') + QString::number(one->metaObject()->enumerator(i).value(j));
            return out.join(QLatin1Char('\n'));
        }
        return QStringLiteral("no style");
    }
    if (what == QLatin1String("trust")) { // trust URL [URL...]: what Studio says to it, for HttpService and for itself
        QStringList out;
        for (const QString& one : in.mid(1)) out << QStringLiteral("%1 %2 ").arg(int(trustCheck(one.toUtf8(), true))).arg(int(trustCheck(one.toUtf8(), false))) + one;
        return out.join(QLatin1Char('\n'));
    }
    QWidget* widget = in.size() > 1 ? find(in[1]) : nullptr;
    if (!widget) return QStringLiteral("no widget ") + in.value(1);
    if (what == QLatin1String("tree")) {
        QStringList out;
        tree(widget, 0, out, in.value(2) == QLatin1String("all"));
        return out.join(QLatin1Char('\n'));
    }
    if (what == QLatin1String("item")) { // item TREE A/B/C [select|open|expand]
        auto* tree = qobject_cast<QTreeView*>(widget);
        if (!tree) return QStringLiteral("no tree");
        QModelIndex at;
        for (const QString& name : pieces(in.value(2), QLatin1Char('/'))) {
            QModelIndex found;
            if (at.isValid()) tree->expand(at);
            for (int i = 0; i < tree->model()->rowCount(at); ++i)
                if (tree->model()->index(i, 0, at).data().toString() == name) found = tree->model()->index(i, 0, at);
            if (!found.isValid()) return QStringLiteral("no ") + name;
            at = found;
        }
        tree->scrollTo(at);
        const QPoint spot = tree->visualRect(at).center();
        auto send = [&](QEvent::Type type, Qt::MouseButtons all) {
            QMouseEvent event(type, spot, tree->viewport()->mapToGlobal(spot), Qt::LeftButton, all, Qt::NoModifier);
            QApplication::sendEvent(tree->viewport(), &event);
        };
        if (in.value(3) == QLatin1String("expand")) tree->expand(at);
        else { send(QEvent::MouseButtonPress, Qt::LeftButton); send(QEvent::MouseButtonRelease, Qt::NoButton); }
        if (in.value(3) == QLatin1String("open")) { send(QEvent::MouseButtonDblClick, Qt::LeftButton); send(QEvent::MouseButtonRelease, Qt::NoButton); }
        return QStringLiteral("ok");
    }
    if (what == QLatin1String("brushes")) { // brushes TREE: colors of the first rows
        auto* view = qobject_cast<QTreeView*>(widget);
        QStringList out;
        if (!view) return QStringLiteral("no tree");
        out << QStringLiteral("delegate ") + latin(view->itemDelegate()->metaObject()->className());
        std::function<void(const QModelIndex&, int)> walk = [&](const QModelIndex& in, int depth) {
            for (int i = 0; i < view->model()->rowCount(in) && out.size() < 60; ++i) {
                const QModelIndex at = view->model()->index(i, 0, in);
                const QVariant fore = at.data(Qt::ForegroundRole), back = at.data(Qt::BackgroundRole);
                out << QString(depth * 2, QLatin1Char(' ')) + at.data().toString() + QLatin1Char(' ') + (fore.isValid() ? fore.value<QBrush>().color().name() : QStringLiteral("-")) + QLatin1Char(' ') + (back.isValid() ? back.value<QBrush>().color().name() : QStringLiteral("-")) + (at.data(Qt::DecorationRole).isValid() ? QStringLiteral(" icon ") + latin(at.data(Qt::DecorationRole).typeName()) : QString());
                walk(at, depth + 1);
            }
        };
        walk(QModelIndex(), 0);
        return out.join(QLatin1Char('\n'));
    }
    if (what == QLatin1String("addresses")) { // addresses TREE: text and address of each QTreeWidgetItem
        auto* view = qobject_cast<QTreeWidget*>(widget);
        QStringList out;
        std::function<void(QTreeWidgetItem*, int)> walk = [&](QTreeWidgetItem* item, int depth) {
            out << QStringLiteral("%1 %2 %3").arg(quintptr(item), 0, 16).arg(depth).arg(item->text(0));
            for (int i = 0; i < item->childCount(); ++i) walk(item->child(i), depth + 1);
        };
        if (view) for (int i = 0; i < view->topLevelItemCount(); ++i) walk(view->topLevelItem(i), 0);
        return out.join(QLatin1Char('\n'));
    }
    if (what == QLatin1String("icons")) { // icons TREE [FILE]: the pictures of its cells
        QStringList out;
        std::function<void(QTreeWidgetItem*, const QString&)> walk = [&](QTreeWidgetItem* item, const QString& above) {
            for (int i = 0; i < item->columnCount(); ++i) {
                const QIcon icon = item->icon(i);
                if (icon.isNull()) continue;
                const QSize size = icon.availableSizes().value(0, QSize(16, 16));
                const QImage image = icon.pixmap(size).toImage().convertToFormat(QImage::Format_ARGB32);
                QStringList middle;
                for (int x = 0; x < image.width(); ++x) middle << QString::number(image.pixel(x, image.height() / 2), 16);
                out << QStringLiteral("%1 [%2] key %3 %4x%5: ").arg(above + item->text(0)).arg(i).arg(icon.cacheKey()).arg(image.width()).arg(image.height()) + middle.join(QLatin1Char(' '));
                if (in.size() > 2) image.save(in[2] + QString::number(out.size()) + QStringLiteral(".png"));
            }
            for (int i = 0; i < item->childCount(); ++i) walk(item->child(i), above + item->text(0) + QLatin1Char('/'));
        };
        if (auto* view = qobject_cast<QTreeWidget*>(widget)) for (int i = 0; i < view->topLevelItemCount(); ++i) walk(view->topLevelItem(i), QString());
        return out.join(QLatin1Char('\n'));
    }
    if (what == QLatin1String("rows")) { // rows VIEW [PARENT ROW]
        auto* view = qobject_cast<QAbstractItemView*>(widget);
        QStringList out;
        if (view && view->model())
            for (int i = 0; i < view->model()->rowCount(); ++i) {
                QStringList cells;
                for (int j = 0; j < view->model()->columnCount(); ++j) cells << view->model()->index(i, j).data().toString();
                out << cells.join(QStringLiteral(" | "));
            }
        return out.join(QLatin1Char('\n'));
    }
    if (what == QLatin1String("text")) { // text EDITOR [NEW TEXT]
        auto* edit = qobject_cast<QPlainTextEdit*>(widget);
        if (!edit) return QStringLiteral("no editor");
        if (in.size() > 2) edit->setPlainText(in[2]);
        return edit->toPlainText();
    }
    if (what == QLatin1String("cursor")) { // cursor EDITOR LINE COLUMN (from 1)
        auto* edit = qobject_cast<QPlainTextEdit*>(widget);
        if (!edit) return QStringLiteral("no editor");
        QTextCursor cursor(edit->document()->findBlockByNumber(in.value(2).toInt() - 1));
        cursor.movePosition(QTextCursor::Right, QTextCursor::MoveAnchor, in.value(3).toInt() - 1);
        edit->setTextCursor(cursor);
        return QStringLiteral("ok");
    }
    if (what == QLatin1String("marks")) { // the marked places of an editor
        auto* edit = qobject_cast<QPlainTextEdit*>(widget);
        QStringList out;
        if (edit)
            for (const QTextEdit::ExtraSelection& one : edit->extraSelections())
                out << QStringLiteral("%1:%2 \"%3\" underline %4 %5 back %6 tip %7").arg(one.cursor.block().blockNumber() + 1).arg(one.cursor.selectionStart() - one.cursor.block().position() + 1).arg(one.cursor.selectedText())
                    .arg(int(one.format.underlineStyle())).arg(one.format.underlineColor().name()).arg(one.format.background().style() ? one.format.background().color().name() : QString()).arg(one.format.toolTip());
        return out.join(QLatin1Char('\n'));
    }
    if (what == QLatin1String("shot")) return widget->grab().save(in.value(2)) ? QStringLiteral("ok") : QStringLiteral("not saved");
    if (what == QLatin1String("type")) {
        for (const QChar c : in.value(2)) sendKey(widget, c == QLatin1Char('\n') ? int(Qt::Key_Return) : c.toUpper().unicode(), c.isUpper() ? Qt::ShiftModifier : Qt::NoModifier, c == QLatin1Char('\n') ? QStringLiteral("\r") : QString(c));
        return QStringLiteral("ok");
    }
    if (what == QLatin1String("key")) { // key WIDGET Ctrl+Space
        const QKeySequence keys(in.value(2));
        const int code = keys[0];
        sendKey(widget, code & ~int(Qt::KeyboardModifierMask), Qt::KeyboardModifiers(code & int(Qt::KeyboardModifierMask)), QString());
        return QStringLiteral("ok");
    }
    if (what == QLatin1String("mouse")) { // mouse WIDGET press|release|move|click|double X Y [left|right]
        if (auto* area = qobject_cast<QAbstractScrollArea*>(widget)) widget = area->viewport();
        const QPoint at(in.value(3).toInt(), in.value(4).toInt());
        if (in.value(2) == QLatin1String("press-later")) { // for what opens a window that waits
            QPointer<QWidget> still(widget);
            later(0, qApp, [=] {
                for (QEvent::Type type : {QEvent::MouseButtonPress, QEvent::MouseButtonRelease}) {
                    if (!still) return;
                    QMouseEvent event(type, at, still->mapToGlobal(at), Qt::LeftButton, type == QEvent::MouseButtonPress ? Qt::LeftButton : Qt::NoButton, Qt::NoModifier);
                    QApplication::sendEvent(still, &event);
                }
            });
            return QStringLiteral("ok");
        }
        const Qt::MouseButton button = in.value(5) == QLatin1String("right") ? Qt::RightButton : in.value(5) == QLatin1String("middle") ? Qt::MiddleButton : Qt::LeftButton;
        auto send = [&](QEvent::Type type, Qt::MouseButton one, Qt::MouseButtons all) {
            QMouseEvent event(type, at, widget->mapToGlobal(at), one, all, Qt::NoModifier);
            QApplication::sendEvent(widget, &event);
        };
        const QString kind = in.value(2);
        if (kind == QLatin1String("press") || kind == QLatin1String("click")) send(QEvent::MouseButtonPress, button, button);
        if (kind == QLatin1String("double")) send(QEvent::MouseButtonDblClick, button, button);
        if (kind == QLatin1String("move")) send(QEvent::MouseMove, Qt::NoButton, in.value(5).isEmpty() ? Qt::MouseButtons() : Qt::MouseButtons(button));
        if (kind == QLatin1String("release") || kind == QLatin1String("click")) send(QEvent::MouseButtonRelease, button, Qt::NoButton);
        return QStringLiteral("ok");
    }
    if (what == QLatin1String("prop")) {
        if (in.size() > 3) widget->setProperty(in[2].toLatin1(), in[3]);
        return widget->property(in.value(2).toLatin1()).toString();
    }
    if (what == QLatin1String("methods")) { // its own signals and slots, and the objects in it that are no widgets
        QStringList out;
        const QMetaObject* meta = widget->metaObject();
        for (int i = QPlainTextEdit::staticMetaObject.methodCount(); i < meta->methodCount(); ++i) out << QString::fromLatin1(meta->method(i).methodSignature());
        for (QObject* one : widget->findChildren<QObject*>()) if (!one->isWidgetType() && !isClass(one, "QAction")) out << QStringLiteral("  in it: ") + latin(one->metaObject()->className()) + QLatin1Char('#') + one->objectName() + (isClass(one, "QTimer") ? QStringLiteral(" %1 ms %2").arg(static_cast<QTimer*>(one)->interval()).arg(static_cast<QTimer*>(one)->isActive()) : QString());
        return out.join(QLatin1Char('\n'));
    }
    if (what == QLatin1String("props")) {
        QStringList out;
        const QMetaObject* meta = widget->metaObject();
        for (const QMetaObject* m = meta; m; m = m->superClass()) out << QStringLiteral(": ") + QLatin1String(m->className());
        for (int i = 0; i < meta->propertyCount(); ++i) out << QLatin1String(meta->property(i).name()) + QStringLiteral(" = ") + meta->property(i).read(widget).toString();
        for (int i = 0; i < meta->methodCount(); ++i) out << QStringLiteral("method ") + QString::fromLatin1(meta->method(i).methodSignature());
        return out.join(QLatin1Char('\n'));
    }
    if (what == QLatin1String("actions")) {
        QStringList out;
        for (QAction* one : widget->findChildren<QAction*>()) out << one->objectName() + QLatin1Char('|') + one->text() + QLatin1Char('|') + one->shortcut().toString() + (one->isEnabled() ? QString() : QStringLiteral("|off"));
        return out.join(QLatin1Char('\n'));
    }
    if (what == QLatin1String("action")) {
        for (QAction* one : widget->findChildren<QAction*>())
            if (one->objectName() == in.value(2) || one->text() == in.value(2)) { later(0, one, [one] { one->trigger(); }); return QStringLiteral("ok"); }
        return QStringLiteral("no action");
    }
    if (what == QLatin1String("pal")) {
        QStringList out;
        for (int role = 0; role < QPalette::NColorRoles; ++role) out << QStringLiteral("%1 %2 %3").arg(role).arg(widget->palette().color(QPalette::ColorRole(role)).name()).arg((widget->palette().resolve() >> role) & 1);
        return out.join(QStringLiteral(", "));
    }
    if (what == QLatin1String("css")) { widget->setStyleSheet(in.value(2)); return QStringLiteral("ok"); }
    if (what == QLatin1String("tip")) { // tip WIDGET X Y: the mouse rests there
        if (auto* area = qobject_cast<QAbstractScrollArea*>(widget)) widget = area->viewport();
        const QPoint at(in.value(2).toInt(), in.value(3).toInt());
        QHelpEvent event(QEvent::ToolTip, at, widget->mapToGlobal(at));
        QApplication::sendEvent(widget, &event);
        return QToolTip::text();
    }
    if (what == QLatin1String("menu")) { // menu WIDGET X Y: its context menu, which waits
        if (auto* area = qobject_cast<QAbstractScrollArea*>(widget)) widget = area->viewport();
        QPointer<QWidget> still(widget);
        const QPoint at(in.value(2).toInt(), in.value(3).toInt());
        later(0, qApp, [=] { if (still) { QContextMenuEvent event(QContextMenuEvent::Mouse, at, still->mapToGlobal(at)); QApplication::sendEvent(still, &event); } });
        return QStringLiteral("ok");
    }
    if (what == QLatin1String("tab")) { static_cast<QTabWidget*>(widget)->setCurrentIndex(in.value(2).toInt()); return QStringLiteral("ok"); }
    if (what == QLatin1String("close")) { widget->close(); return QStringLiteral("ok"); }
    if (what == QLatin1String("focus")) { widget->activateWindow(); widget->setFocus(); return QStringLiteral("ok"); }
    if (what == QLatin1String("resize")) { widget->resize(in.value(2).toInt(), in.value(3).toInt()); return QStringLiteral("ok"); }
    return QStringLiteral("what?");
}

void look() {
    QFile file(gFolder + QStringLiteral("/in.txt"));
    if (!file.exists() || !file.open(QIODevice::ReadOnly)) return;
    const QStringList lines = pieces(QString::fromUtf8(file.readAll()).remove(QLatin1Char('\r')), QLatin1Char('\n'));
    file.close();
    if (!file.remove()) return;
    QStringList out;
    for (const QString& line : lines) {
        if (line.isEmpty()) continue;
        QStringList parts = pieces(line, QLatin1Char('\t'));
        for (QString& part : parts) part.replace(QStringLiteral("\\n"), QStringLiteral("\n")).replace(QStringLiteral("\\t"), QStringLiteral("\t"));
        QString answer;
        if (!guarded("tests", [&] { answer = run(parts); })) answer = QStringLiteral("fault");
        out << answer;
    }
    QFile result(gFolder + QStringLiteral("/out.new"));
    if (result.open(QIODevice::WriteOnly | QIODevice::Truncate)) result.write(out.join(QLatin1Char('\n')).toUtf8());
    result.close();
    QFile::remove(gFolder + QStringLiteral("/out.txt"));
    result.rename(gFolder + QStringLiteral("/out.txt"));
}

} // namespace

void startTests() {
    gFolder = QString::fromLocal8Bit(qgetenv("RADON_TEST_DIR"));
    if (gFolder.isEmpty()) return;
    auto* timer = new QTimer(qApp);
    QObject::connect(timer, &QTimer::timeout, look);
    timer->start(40);
}
