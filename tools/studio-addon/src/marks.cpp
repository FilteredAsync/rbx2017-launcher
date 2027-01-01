#include "marks.h"
#include "hook.h"
#include "lua_lint.h"
#include "scripts.h"
#include "settings.h"
#include "theme.h"

namespace {

typedef QList<QTextEdit::ExtraSelection> Selections;
typedef void(__fastcall* Selector)(QPlainTextEdit*, void*, const Selections&);
Selector gSelect;

bool on() { return settings().lint && !safeMode() && !broken("marks"); }
bool isError(const lua::Remark& one) { return one.kind == lua::Remark::Error; }
QColor markColor(bool error) { return themeOn() ? themeColor(error ? "error" : "warning") : error ? QColor(255, 0, 0) : QColor(224, 122, 0); }

class Marks;
QHash<QWidget*, QPointer<Marks>> gAll;
void listAll(); // the dock again

class Marks : public QObject {
public:
    explicit Marks(QPlainTextEdit* edit) : QObject(edit), edit_(edit) {
        studios_ = edit->extraSelections();
        connect(edit->document(), &QTextDocument::contentsChanged, this, [this] { wait(); });
        connect(edit, &QPlainTextEdit::cursorPositionChanged, this, [this] { if (on()) guarded("marks", [this] { say(); }); });
        edit->viewport()->installEventFilter(this);
        edit->installEventFilter(this);
        mute(true);
        wait();
    }

    // What Studio wants marked (the line of the cursor, what was searched for...), with ours on top.
    void select(const Selections& studios) {
        studios_ = studios;
        Selections all;
        for (const QTextEdit::ExtraSelection& one : studios)
            if (one.format.underlineStyle() == QTextCharFormat::NoUnderline) all << one;
        gSelect(edit_, nullptr, all + ours_);
    }

    void check() {
        const lua::Names* names = scriptNames();
        if (!names || !on()) return;
        QElapsedTimer clock;
        clock.start();
        OpenPlace place;
        const Node self = editorNode(edit_);
        const lua::Script script(luaText(edit_->toPlainText()), *names, &place, self);
        remarks_ = lua::check(script);
        ours_.clear();
        for (const lua::Remark& one : remarks_) {
            QTextEdit::ExtraSelection mark;
            mark.cursor = QTextCursor(edit_->document());
            mark.cursor.setPosition(one.at);
            mark.cursor.setPosition(qMin(one.end, edit_->document()->characterCount() - 1), QTextCursor::KeepAnchor);
            mark.format.setUnderlineStyle(isError(one) ? QTextCharFormat::SingleUnderline : QTextCharFormat::WaveUnderline);
            mark.format.setUnderlineColor(markColor(isError(one)));
            if (one.kind == lua::Remark::Unused || one.kind == lua::Remark::Never) mark.format.setForeground(blend(edit_->palette().color(QPalette::Text), edit_->palette().color(QPalette::Base), 0.45));
            ours_ << mark;
        }
        title_ = QString();
        for (Node node = self; node && node != placeRoot(); node = nodeParent(node)) title_ = nodeName(node) + (title_.isEmpty() ? QString() : QLatin1Char('.') + title_);
        slow_ = int(clock.elapsed());
        select(studios_);
        say();
        listAll();
    }
    void wait() {
        const int number = ++waits_;
        later(qBound(300, slow_ * 4, 3000), this, [this, number] { if (number == waits_ && on()) guarded("marks", [this] { check(); }); });
    }

    // Studio's own check knows only Lua 5.1 and marks good Luau: it pauses.
    void mute(bool quiet) {
        for (QObject* one : edit_->children())
            if (isClass(one, "CheckSyntaxThread") || (isClass(one, "QTimer") && static_cast<QTimer*>(one)->interval() == 500)) one->blockSignals(quiet);
    }
    void leave() {
        mute(false);
        gSelect(edit_, nullptr, studios_);
        status(QString());
        QMetaObject::invokeMethod(edit_, "checkSyntax");
    }

    const std::vector<lua::Remark>& remarks() const { return remarks_; }
    const QString& title() const { return title_; }
    QPlainTextEdit* edit() const { return edit_; }
    void goTo(int index) {
        for (QWidget* one = edit_; one->parentWidget(); one = one->parentWidget())
            if (auto* tabs = one->parentWidget()->parentWidget() ? qobject_cast<QTabWidget*>(one->parentWidget()->parentWidget()) : nullptr) tabs->setCurrentWidget(one);
        if (index >= 0 && index < ours_.size()) {
            QTextCursor cursor = ours_[index].cursor;
            cursor.setPosition(cursor.selectionStart());
            edit_->setTextCursor(cursor);
            edit_->centerCursor();
        }
        edit_->setFocus();
    }

    bool eventFilter(QObject* object, QEvent* event) override {
        if (!on()) return false;
        if (event->type() == QEvent::Show && object == edit_) wait(); // the place may be another by now
        if (event->type() == QEvent::ToolTip) {
            bool shown = false;
            auto* help = static_cast<QHelpEvent*>(event);
            guarded("marks", [&] { shown = tip(edit_->viewport()->mapFromGlobal(help->globalPos()), help->globalPos()); });
            return shown;
        }
        return false;
    }

private:
    bool tip(const QPoint& at, const QPoint& global) {
        const int place = edit_->cursorForPosition(at).position();
        auto over = [&](const QTextCursor& one) { return place >= one.selectionStart() && place <= one.selectionEnd() && edit_->cursorRect(edit_->cursorForPosition(at)).adjusted(-12, 0, 12, 0).contains(at); };
        QString text;
        for (int i = 0; i < ours_.size(); ++i) if (over(ours_[i].cursor)) text += (text.isEmpty() ? QString() : QStringLiteral("\n")) + qtText(remarks_[size_t(i)].text);
        if (!text.isEmpty()) { QToolTip::showText(global, text, edit_->viewport()); return true; }
        for (const QTextEdit::ExtraSelection& one : studios_) if (one.format.underlineStyle() != QTextCharFormat::NoUnderline && over(one.cursor)) return true; // an old mark of Studio's
        return false;
    }
    // Below the window, as Studio does: about the line of the cursor, else the first error.
    void say() {
        if (!edit_->isVisible()) return;
        QString text;
        const int line = edit_->textCursor().blockNumber();
        for (int i = 0; i < ours_.size(); ++i) {
            const int its = edit_->document()->findBlock(ours_[i].cursor.selectionStart()).blockNumber();
            if (its == line) { text = qtText(remarks_[size_t(i)].text); break; }
            if (isError(remarks_[size_t(i)])) text = QStringLiteral("Line %1: ").arg(its + 1) + qtText(remarks_[size_t(i)].text);
        }
        status(text);
    }
    void status(const QString& text) {
        static QString last;
        auto* bar = mainWindow() ? mainWindow()->findChild<QStatusBar*>(QStringLiteral("statusbar")) : nullptr;
        if (!bar) return;
        bool studios = false; // an error it saw before its check was paused
        for (const QTextEdit::ExtraSelection& one : studios_) studios |= one.format.underlineStyle() != QTextCharFormat::NoUnderline;
        if (text.isEmpty() && bar->currentMessage() != last && !studios) return;
        if (text.isEmpty()) bar->clearMessage(); else bar->showMessage(text);
        last = text;
    }

    QPlainTextEdit* const edit_;
    Selections studios_, ours_;
    std::vector<lua::Remark> remarks_;
    QString title_;
    int slow_ = 0, waits_ = 0;
};

void __fastcall selectBoth(QPlainTextEdit* edit, void* edx, const Selections& all) {
    Marks* marks = on() ? gAll.value(edit).data() : nullptr;
    if (!marks || !guarded("marks", [&] { marks->select(all); })) gSelect(edit, edx, all);
}

// ---- the "Script Analysis" dock ---------------------------------------------

class Analysis : public QWidget { // lies over Studio's own list
public:
    explicit Analysis(QWidget* studios) : QWidget(studios) {
        setProperty("_radon", true);
        setAutoFillBackground(true);
        auto* all = new QVBoxLayout(this);
        all->setContentsMargins(0, 2, 0, 0);
        all->setSpacing(4);
        auto* row = new QHBoxLayout;
        row->setContentsMargins(2, 0, 2, 0);
        errors_ = button(row);
        warnings_ = button(row);
        row->addStretch(1);
        all->addLayout(row);
        tree_ = new QTreeWidget;
        tree_->setObjectName(QStringLiteral("RadonAnalysis"));
        tree_->setHeaderHidden(true);
        all->addWidget(tree_, 1);
        connect(tree_, &QTreeWidget::itemActivated, this, [](QTreeWidgetItem* item, int) { go(item); });
        connect(tree_, &QTreeWidget::itemClicked, this, [](QTreeWidgetItem* item, int) { if (item->parent()) go(item); });
        studios->installEventFilter(this);
        setGeometry(studios->rect());
        show();
        raise();
    }
    void fill() {
        tree_->clear();
        int errors = 0, warnings = 0;
        for (const QPointer<Marks>& marks : gAll) {
            if (!marks) continue;
            QTreeWidgetItem* top = nullptr;
            for (size_t i = 0; i < marks->remarks().size(); ++i) {
                const lua::Remark& one = marks->remarks()[i];
                ++(isError(one) ? errors : warnings);
                if (!(isError(one) ? errors_ : warnings_)->isChecked()) continue;
                if (!top) {
                    top = new QTreeWidgetItem(tree_, QStringList(marks->title()));
                    QFont bold(tree_->font());
                    bold.setBold(true);
                    top->setFont(0, bold);
                    top->setData(0, Qt::UserRole, QVariant::fromValue(static_cast<void*>(marks->edit())));
                    top->setData(0, Qt::UserRole + 1, -1);
                    top->setExpanded(true);
                }
                auto* row = new QTreeWidgetItem(top, QStringList(QStringLiteral("%1: (%2) %3").arg(isError(one) ? QStringLiteral("Error") : QStringLiteral("Warning")).arg(one.line).arg(qtText(one.text))));
                row->setForeground(0, markColor(isError(one)));
                row->setData(0, Qt::UserRole + 1, int(i));
            }
        }
        errors_->setText(QStringLiteral("Errors: %1").arg(errors));
        warnings_->setText(QStringLiteral("Warnings: %1").arg(warnings));
    }
    bool eventFilter(QObject* object, QEvent* event) override {
        if (object == parentWidget() && event->type() == QEvent::Resize) setGeometry(parentWidget()->rect());
        return false;
    }
private:
    QToolButton* button(QBoxLayout* to) {
        auto* out = new QToolButton;
        out->setCheckable(true);
        out->setChecked(true);
        to->addWidget(out);
        connect(out, &QToolButton::toggled, this, [this] { fill(); });
        return out;
    }
    static void go(QTreeWidgetItem* item) {
        const QTreeWidgetItem* top = item->parent() ? item->parent() : item;
        Marks* marks = gAll.value(static_cast<QWidget*>(top->data(0, Qt::UserRole).value<void*>())).data();
        if (marks) marks->goTo(item->data(0, Qt::UserRole + 1).toInt());
    }
    QTreeWidget* tree_;
    QToolButton *errors_, *warnings_;
};
QPointer<Analysis> gList;

void listAll() { if (gList) gList->fill(); }

void goToError() {
    for (const QPointer<Marks>& one : gAll) {
        if (!one || !one->edit()->isVisible()) continue;
        for (size_t i = 0; i < one->remarks().size(); ++i) if (isError(one->remarks()[i])) return one->goTo(int(i));
    }
}

void take(QWidget* widget) {
    if (!on()) return;
    if (isClass(widget, "ScriptTextEditor") && isClass(widget, "QPlainTextEdit") && !gAll.value(widget)) {
        auto* marks = new Marks(static_cast<QPlainTextEdit*>(widget));
        gAll.insert(widget, marks);
        QObject::connect(marks, &QObject::destroyed, qApp, [widget] { gAll.remove(widget); later(0, qApp, listAll); });
    } else if (isClass(widget, "ScriptAnalysisWidget") && !gList) {
        gList = new Analysis(widget);
        gList->fill();
    }
}

} // namespace

void startMarks() {
    onChange([] {
        static bool watching = false, was = false;
        static QString look;
        const QString now = settings().theme + settings().colors.value(QStringLiteral("error")) + settings().colors.value(QStringLiteral("warning"));
        if (was == on()) {
            if (was && look != now) for (const QPointer<Marks>& one : gAll) if (one) one->wait(); // in the new colors
            look = now;
            return;
        }
        look = now;
        if (!was && !scriptNames()) return;
        if (!gSelect) gSelect = reinterpret_cast<Selector>(replaceImport(nullptr, "?setExtraSelections@QPlainTextEdit@@QAEXABV?$QList@UExtraSelection@QTextEdit@@@@@Z", reinterpret_cast<void*>(selectBoth)));
        if (!gSelect) { logLine(QStringLiteral("this Studio marks its scripts in another way: linting stays off")); return; }
        was = on();
        if (!was) {
            const auto all = gAll;
            gAll.clear();
            for (const QPointer<Marks>& one : all) if (one) { one->leave(); QObject::disconnect(one, nullptr, qApp, nullptr); delete one; }
            delete gList;
        } else if (watching) {
            for (QWidget* one : QApplication::allWidgets()) take(one);
        } else {
            watching = true;
            onShow("marks", take);
            if (auto* studios = mainWindow() ? mainWindow()->findChild<QAction*>(QStringLiteral("goToScriptErrorAction")) : nullptr)
                QObject::connect(studios, &QAction::triggered, qApp, [] { later(0, qApp, [] { if (on()) guarded("marks", goToError); }); }); // after Studio, which only knows its own
        }
    });
}
