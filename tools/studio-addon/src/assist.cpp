#include "assist.h"
#include "engine.h"
#include "lua_complete.h"
#include "scripts.h"
#include "settings.h"
#include "theme.h"

namespace {

std::map<std::string, int> gPicked; // how often each name was chosen since Studio started

struct Look { QColor back, text, soft, selection, selected, border; };
Look look() {
    if (themeOn()) return {blend(themeColor("editor"), themeColor("editortext"), 0.06), themeColor("editortext"), blend(themeColor("editortext"), themeColor("editor"), 0.42), themeColor("selection"), themeColor("selectiontext"), themeColor("line")};
    return {QColor(255, 255, 255), QColor(0, 0, 0), QColor(120, 120, 120), QColor(203, 226, 248), QColor(0, 0, 0), QColor(170, 170, 170)};
}
QColor kindColor(int kind) {
    const char* const themed[] = {"editortext", "editortext", "function", "builtin", "warning", "number", "number", "builtin", "string", "keyword", "string", "builtin"};
    const char* const plain[] = {"#444444", "#444444", "#7a5af0", "#1a7fc4", "#c77700", "#2f8f46", "#2f8f46", "#1a7fc4", "#a0522d", "#00007f", "#a0522d", "#1a7fc4"};
    return themeOn() ? themeColor(themed[kind]) : QColor(latin(plain[kind]));
}
const char kLetters[] = "vaFpEocLeKtT"; // in front of each row: function, property, Event...

// A window that never takes the keyboard from what is being written.
class Tip : public QWidget {
public:
    explicit Tip(QWidget* parent) : QWidget(parent, Qt::ToolTip | Qt::FramelessWindowHint) {
        setProperty("_radon", true);
        setAttribute(Qt::WA_ShowWithoutActivating);
        setFocusPolicy(Qt::NoFocus);
    }
};

class List : public Tip {
public:
    std::function<void()> picked;

    explicit List(QWidget* parent) : Tip(parent) { setObjectName(QStringLiteral("RadonList")); setMouseTracking(true); }
    void show_(const std::vector<lua::Choice>& choices, const QFont& font, const QRect& word, bool keep) {
        const QString before = keep && isVisible() && row_ >= 0 && moved_ && row_ < int(choices_.size()) ? qtText(choices_[row_].name) : QString();
        choices_ = choices;
        row_ = top_ = 0;
        moved_ = false;
        if (!before.isEmpty())
            for (size_t i = 0; i < choices_.size(); ++i) if (qtText(choices_[i].name) == before) { row_ = int(i); moved_ = true; }
        setFont(font);
        const QFontMetrics metrics(font);
        height_ = metrics.height() + 4;
        rows_ = qMin(9, int(choices_.size()));
        int wide = 0, name = 0;
        for (size_t i = 0; i < choices_.size() && i < 60; ++i) {
            name = qMax(name, metrics.width(qtText(choices_[i].name)));
            wide = qMax(wide, metrics.width(short_(choices_[i].detail)));
        }
        name_ = qMin(name, 340);
        const int width = qBound(180, 26 + name_ + (wide ? 18 + wide : 0) + 16, 620);
        about_ = false;
        for (const lua::Choice& one : choices_) about_ |= !one.about.empty();
        const int height = rows_ * height_ + 2 + (about_ ? height_ + 2 : 0);
        const QRect screen = QApplication::desktop()->availableGeometry(word.center());
        int y = word.bottom() + 3;
        if (y + height > screen.bottom()) y = word.top() - 3 - height;
        const int x = qMin(word.left() - 24, screen.right() - width);
        setGeometry(qMax(screen.left(), x), y, width, height);
        scrollTo();
        update();
        if (!isVisible()) show();
        raise();
    }
    bool chosen() const { return moved_; }
    const lua::Choice* now() const { return row_ >= 0 && row_ < int(choices_.size()) ? &choices_[row_] : nullptr; }
    void move(int by) {
        moved_ = true;
        const int count = int(choices_.size());
        if (qAbs(by) == 1) row_ = (row_ + by + count) % count;
        else row_ = qBound(0, row_ + by, count - 1);
        scrollTo();
        update();
    }
    int page() const { return rows_; }

protected:
    void paintEvent(QPaintEvent*) override {
        QPainter painter(this);
        const Look colors = look();
        painter.fillRect(rect(), colors.back);
        const QFontMetrics metrics(font());
        const bool bar = rows_ < int(choices_.size());
        for (int i = 0; i < rows_; ++i) {
            const int index = top_ + i;
            if (index >= int(choices_.size())) break;
            const lua::Choice& one = choices_[index];
            const QRect line(1, 1 + i * height_, width() - 2 - (bar ? 8 : 0), height_);
            const bool now = index == row_;
            if (now) painter.fillRect(line, colors.selection);
            const QRect text = line.adjusted(24, 0, -6, 0);
            painter.setPen(now && themeOn() ? colors.selected : kindColor(one.kind));
            painter.drawText(QRect(line.left(), line.top(), 22, height_), Qt::AlignCenter, QString(QLatin1Char(kLetters[one.kind])));
            painter.setPen(now ? colors.selected : colors.text);
            const QString name = metrics.elidedText(qtText(one.name), Qt::ElideRight, qMax(name_, 60));
            painter.drawText(text, Qt::AlignLeft | Qt::AlignVCenter, name);
            const int left = text.width() - metrics.width(name) - 14;
            if (left > 20 && !one.detail.empty()) {
                painter.setPen(now ? blend(colors.selected, colors.selection, 0.25) : colors.soft);
                painter.drawText(text, Qt::AlignRight | Qt::AlignVCenter, metrics.elidedText(short_(one.detail), Qt::ElideRight, left));
            }
        }
        if (bar) {
            const int all = rows_ * height_, size = qMax(14, all * rows_ / int(choices_.size()));
            const int at = (all - size) * top_ / qMax(1, int(choices_.size()) - rows_);
            painter.fillRect(QRect(width() - 7, 1 + at, 5, size), blend(colors.back, colors.text, 0.35));
        }
        if (about_) {
            const int y = 1 + rows_ * height_;
            painter.setPen(colors.border);
            painter.drawLine(1, y, width() - 2, y);
            painter.setPen(colors.soft);
            if (now()) painter.drawText(QRect(8, y + 1, width() - 14, height_), Qt::AlignLeft | Qt::AlignVCenter, metrics.elidedText(qtText(now()->about), Qt::ElideRight, width() - 14));
        }
        painter.setPen(colors.border);
        painter.drawRect(rect().adjusted(0, 0, -1, -1));
    }
    void mousePressEvent(QMouseEvent* event) override {
        const int row = top_ + (event->pos().y() - 1) / height_;
        if (event->pos().y() > rows_ * height_ || row >= int(choices_.size())) return;
        row_ = row;
        if (picked) picked();
    }
    void wheelEvent(QWheelEvent* event) override {
        top_ = qBound(0, top_ - event->delta() / 40, qMax(0, int(choices_.size()) - rows_));
        update();
        event->accept();
    }

private:
    static QString short_(const std::string& detail) { return qtText(detail); }
    void scrollTo() { if (row_ < top_) top_ = row_; if (row_ >= top_ + rows_) top_ = row_ - rows_ + 1; }
    std::vector<lua::Choice> choices_;
    int row_ = 0, top_ = 0, rows_ = 0, height_ = 16, name_ = 0;
    bool moved_ = false, about_ = false;
};

class HintTip : public Tip { // WaitForChild(name, timeout) with what is being written in bold
public:
    explicit HintTip(QWidget* parent) : Tip(parent) { setObjectName(QStringLiteral("RadonHint")); }
    void show_(const lua::Hint& hint, const QFont& font, const QRect& line) {
        const QString text = qtText(hint.text);
        const int from = qtText(hint.text.substr(0, hint.from)).size(), to = qtText(hint.text.substr(0, hint.to)).size();
        setFont(font);
        QFont bold(font);
        bold.setBold(true);
        parts_[0] = text.left(from); parts_[1] = to > from ? text.mid(from, to - from) : QString(); parts_[2] = text.mid(qMax(from, to));
        about_ = qtText(hint.about);
        const int width = QFontMetrics(font).width(parts_[0]) + QFontMetrics(bold).width(parts_[1]) + QFontMetrics(font).width(parts_[2]) + 14;
        const int height = (QFontMetrics(font).height() + 2) * (about_.isEmpty() ? 1 : 2) + 4;
        const QRect screen = QApplication::desktop()->availableGeometry(line.center());
        const int wide = qMin(screen.width(), qMax(width, qMin(560, QFontMetrics(font).width(about_) + 14)));
        setGeometry(qBound(screen.left(), line.left(), qMax(screen.left(), screen.right() - wide)), line.top() - 3 - height, wide, height);
        update();
        if (!isVisible()) show();
    }
protected:
    void paintEvent(QPaintEvent*) override {
        QPainter painter(this);
        const Look colors = look();
        painter.fillRect(rect(), colors.back);
        painter.setPen(colors.border);
        painter.drawRect(rect().adjusted(0, 0, -1, -1));
        int x = 7;
        const int height = QFontMetrics(font()).height() + 2;
        for (int i = 0; i < 3; ++i) {
            QFont own(font());
            own.setBold(i == 1);
            painter.setFont(own);
            painter.setPen(i == 1 ? kindColor(2) : colors.text);
            painter.drawText(QRect(x, 2, width(), height), Qt::AlignLeft | Qt::AlignVCenter, parts_[i]);
            x += QFontMetrics(own).width(parts_[i]);
        }
        if (about_.isEmpty()) return;
        painter.setFont(font());
        painter.setPen(colors.soft);
        painter.drawText(QRect(7, 2 + height, width() - 14, height), Qt::AlignLeft | Qt::AlignVCenter, QFontMetrics(font()).elidedText(about_, Qt::ElideRight, width() - 14));
    }
private:
    QString parts_[3], about_;
};

// Watches one editor, or the command bar.
class Helper : public QObject {
public:
    Helper(QPlainTextEdit* edit) : QObject(edit), widget_(edit), edit_(edit), line_(nullptr) { begin(); }
    Helper(QLineEdit* line) : QObject(line), widget_(line), edit_(nullptr), line_(line) { begin(); }
    ~Helper() { delete list_; delete hint_; }

    bool on() const { return (line_ ? settings().command : settings().complete) && !safeMode() && !broken("assist"); }
    void close() { if (list_) list_->hide(); if (hint_) hint_->hide(); }
    // The bar's own completion writes the rest of an old command behind the cursor.
    void turned() {
        if (!on()) close();
        if (!line_ || on() == !line_->completer()) return;
        if (on()) {
            studios_ = line_->completer();
            if (studios_) { studios_->setParent(line_->parentWidget()); line_->setCompleter(nullptr); }
        } else if (studios_) { line_->setCompleter(studios_); studios_->setParent(line_); }
    }

    bool eventFilter(QObject* object, QEvent* event) override {
        switch (event->type()) {
        case QEvent::KeyPress: {
            if (object != widget_ || !on()) return false;
            bool eaten = false;
            guarded("assist", [&] { eaten = key(static_cast<QKeyEvent*>(event)); });
            return eaten;
        }
        case QEvent::ShortcutOverride: // Esc and Tab are ours while the list is there
            if (object == widget_ && on() && list_ && list_->isVisible()) {
                const int key = static_cast<QKeyEvent*>(event)->key();
                if (key == Qt::Key_Escape || key == Qt::Key_Tab || key == Qt::Key_Up || key == Qt::Key_Down) { event->accept(); return true; }
            }
            return false;
        case QEvent::FocusOut:
        case QEvent::MouseButtonPress:
        case QEvent::Wheel:
        case QEvent::Hide:
            if (list_ || hint_) guarded("assist", [this] { close(); });
            return false;
        default: return false;
        }
    }

private:
    void begin() {
        widget_->installEventFilter(this);
        if (edit_) edit_->viewport()->installEventFilter(this);
        turned();
    }
    QString text() const { return line_ ? line_->text() : edit_->toPlainText(); }
    int cursor() const { return line_ ? line_->cursorPosition() : edit_->textCursor().position(); }
    bool selected() const { return line_ ? line_->hasSelectedText() : edit_->textCursor().hasSelection(); }

    bool key(QKeyEvent* event) {
        const int key = event->key();
        const Qt::KeyboardModifiers with = event->modifiers() & ~Qt::KeypadModifier;
        const bool open = list_ && list_->isVisible();
        if (key == Qt::Key_Space && with == Qt::ControlModifier) { look(true); return true; }
        if (open && !with) {
            const lua::Choice* now = list_->now();
            switch (key) {
            case Qt::Key_Down: list_->move(1); return true;
            case Qt::Key_Up: list_->move(-1); return true;
            case Qt::Key_PageDown: list_->move(list_->page()); return true;
            case Qt::Key_PageUp: list_->move(-list_->page()); return true;
            case Qt::Key_Escape: close(); return true;
            case Qt::Key_Tab: take(); return true;
            case Qt::Key_Return:
            case Qt::Key_Enter:
                // Enter also ends a line: a word that is whole stays as it is, and
                // a command runs unless something was chosen on purpose.
                if (now && (list_->chosen() || (!line_ && typed_ > 0 && text().mid(cursor() - typed_, typed_) != qtText(now->name)))) { take(); return true; }
                close();
                break;
            default: break;
            }
        }
        if (line_ && !with && (key == Qt::Key_Up || key == Qt::Key_Down)) return history(key == Qt::Key_Up ? 1 : -1);
        if (line_ && (key == Qt::Key_Return || key == Qt::Key_Enter)) { remember(line_->text()); return false; }
        if (key == Qt::Key_Shift || key == Qt::Key_Control || key == Qt::Key_Alt) return false;
        const QString typed = event->text();
        const QChar one = typed.isEmpty() ? QChar() : typed.at(0);
        const bool word = one.isLetterOrNumber() || one == QLatin1Char('_');
        const bool starts = one == QLatin1Char('.') || one == QLatin1Char(':') || one == QLatin1Char('"') || one == QLatin1Char('\'') || one == QLatin1Char('!');
        const bool value = key == Qt::Key_Space && !with; // material = |
        const bool erase = key == Qt::Key_Backspace && open;
        if ((with & (Qt::ControlModifier | Qt::AltModifier)) && !typed.isEmpty() && one.unicode() < 32) { close(); return false; }
        if (word || starts || erase || value) wait(true);
        else { if (list_) list_->hide(); wait(false); }
        at_ = -1;
        return false;
    }

    // After the letter has arrived; long scripts are only looked at in a pause.
    void wait(bool list) {
        wanted_ = list;
        const int number = ++waits_;
        later(slow_ > 40 ? qMin(600, slow_ * 2) : 0, this, [this, number] {
            if (number != waits_ || !on()) return;
            guarded("assist", [this] { if (wanted_) look(false); else showHint(); });
        });
    }

    void look(bool asked) {
        const lua::Names* names = scriptNames();
        if (!names || selected() || (edit_ && edit_->isReadOnly())) return;
        QElapsedTimer clock;
        clock.start();
        const QString all = text();
        OpenPlace place;
        lua::Wish wish;
        wish.cursor = cursor();
        wish.command = line_ != nullptr;
        wish.picked = &gPicked;
        lua::Completion found = lua::complete(luaText(all), wish, *names, &place, edit_ ? editorNode(edit_) : 0);
        typed_ = wish.cursor - found.at;
        if (line_ && wish.cursor == all.size() && all.trimmed().size() > 1) earlier(all, &found);
        slow_ = int(clock.elapsed());
        if (found.choices.empty() || (!asked && !found.asked && typed_ < 1)) { if (list_) list_->hide(); showHint(); return; }
        if (!list_) {
            list_ = new List(widget_->window());
            list_->picked = [this] { guarded("assist", [this] { take(); }); };
        }
        list_->show_(found.choices, widget_->font(), wordRect(found.at), !asked);
        if (hint_ && line_) hint_->hide(); else showHint();
    }
    // Commands of before that start the same way.
    void earlier(const QString& typed, lua::Completion* found) {
        int count = 0;
        const QStringList& all = settings().history;
        for (int i = all.size(); i-- > 0 && count < 3;) {
            if (!all[i].startsWith(typed, Qt::CaseInsensitive) || all[i] == typed) continue;
            lua::Choice one;
            one.kind = lua::Choice::Text;
            const QByteArray line = all[i].toUtf8();
            one.name = one.insert = std::string(line.constData(), size_t(line.size()));
            one.detail = "earlier";
            one.at = 0;
            found->choices.push_back(one);
            ++count;
        }
    }
    QRect wordRect(int at) const {
        if (line_) {
            const int x = line_->fontMetrics().width(line_->text().mid(at, cursor() - at));
            const QRect spot = static_cast<const Open*>(line_)->cursorRect();
            return QRect(line_->mapToGlobal(QPoint(spot.center().x() - x, 0)), QSize(2, line_->height()));
        }
        QTextCursor word = edit_->textCursor();
        word.setPosition(qMin(at, word.position()));
        const QRect spot = edit_->cursorRect(word);
        return QRect(edit_->viewport()->mapToGlobal(spot.topLeft()), spot.size());
    }
    struct Open : QLineEdit { using QLineEdit::cursorRect; };

    void take() {
        const lua::Choice* now = list_->now();
        if (!now) return;
        const lua::Choice one = *now;
        list_->hide();
        const QString insert = qtText(one.insert);
        ++gPicked[one.name];
        if (line_) {
            line_->setSelection(one.at, cursor() - one.at);
            line_->insert(insert);
        } else {
            QTextCursor cursor = edit_->textCursor();
            const int end = cursor.position();
            cursor.setPosition(qMin(one.at, end));
            cursor.setPosition(end, QTextCursor::KeepAnchor);
            cursor.insertText(insert);
            edit_->setTextCursor(cursor);
        }
        showHint();
    }

    void showHint() {
        const lua::Names* names = scriptNames();
        lua::Hint hint;
        const QString all = text();
        // Only where a ( is open before the cursor is there anything to say.
        const int at = cursor(), from = qMax(0, at - 400);
        if (names && all.midRef(from, at - from).contains(QLatin1Char('('))) {
            OpenPlace place;
            hint = lua::hint(luaText(all), at, *names, &place, edit_ ? editorNode(edit_) : 0);
        }
        if (hint.bracketAt < 0 || hint.text.empty() || (line_ && list_ && list_->isVisible())) { if (hint_) hint_->hide(); return; }
        if (!hint_) hint_ = new HintTip(widget_->window());
        hint_->show_(hint, widget_->font(), wordRect(hint.bracketAt));
    }

    // ---- the command bar's own
    bool history(int by) {
        const QStringList& all = settings().history;
        if (at_ < 0) { // the command that just ran is still there: from it, all of them
            at_ = all.size();
            start_ = line_->text() == ran_ ? QString() : line_->text();
            if (!all.isEmpty() && all.last() == line_->text()) --at_;
        }
        int next = at_;
        do next -= by; while (next >= 0 && next < all.size() && !all[next].startsWith(start_));
        if (next < 0) return true;
        at_ = qMin(next, all.size());
        line_->setText(at_ < all.size() ? all[at_] : start_);
        return true;
    }
    void remember(const QString& command) {
        close();
        at_ = -1;
        const QString line = command.trimmed();
        ran_ = command;
        if (line.isEmpty() || line.size() > 4000 || (!settings().history.isEmpty() && settings().history.last() == line)) return;
        change([&](Settings& all) {
            all.history.removeAll(line);
            all.history << line;
            while (all.history.size() > 200) all.history.removeFirst();
        });
    }

    QWidget* const widget_;
    QPlainTextEdit* const edit_;
    QLineEdit* const line_;
    QPointer<List> list_;
    QPointer<HintTip> hint_;
    QPointer<QCompleter> studios_;
    int typed_ = 0, slow_ = 0, waits_ = 0, at_ = -1;
    bool wanted_ = false;
    QString start_, ran_;
};

QHash<QWidget*, QPointer<Helper>> gHelpers;

// Studio's own list: a bare frame with nothing but a list in it.
bool isStudios(QWidget* widget) {
    if (isClass(widget, "Studio::IntellesenseTooltip")) return true;
    if (!widget->isWindow() || widget->metaObject() != &QFrame::staticMetaObject || widget->layout()) return false;
    const QObjectList inside = widget->children();
    return inside.size() == 1 && isClass(inside[0], "QListWidget");
}

void take(QWidget* widget) {
    if (isStudios(widget)) { // makes room for ours
        const bool off = settings().complete && !safeMode();
        widget->setAttribute(Qt::WA_DontShowOnScreen, off);
        if (off) later(0, widget, [widget] { widget->hide(); });
        return;
    }
    if (gHelpers.value(widget)) return;
    if (settings().complete && isClass(widget, "ScriptTextEditor") && isClass(widget, "QPlainTextEdit")) gHelpers.insert(widget, new Helper(static_cast<QPlainTextEdit*>(widget)));
    else if (settings().command && widget->objectName() == QLatin1String("scriptComboBoxLineEdit") && isClass(widget, "QLineEdit")) gHelpers.insert(widget, new Helper(static_cast<QLineEdit*>(widget)));
}

} // namespace

void startAssist() {
    onChange([] {
        static bool watching = false;
        static bool complete = false, command = false;
        const Settings& now = settings();
        if (watching && complete == now.complete && command == now.command) return;
        complete = now.complete;
        command = now.command;
        for (const QPointer<Helper>& one : gHelpers) if (one) one->turned();
        if (safeMode() || (!complete && !command) || !scriptNames()) return;
        if (watching) { for (QWidget* one : QApplication::allWidgets()) take(one); return; }
        watching = true;
        onShow("assist", take);
    });
}
