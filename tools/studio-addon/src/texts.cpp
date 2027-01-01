#include "texts.h"
#include "lua_syntax.h"
#include "theme.h"

// Studio's highlighter goes on working below ours: it keeps its own notes in
// the lines (what is folded, long comments). Ours only puts other colors over
// what it chose, and takes them away again when the theme goes off.
namespace {

const int kOurs = QTextFormat::UserProperty + 77;

struct Texts : QObject {
    QPlainTextEdit* edit;
    const bool output;
    QVector<int> after; // what each line leaves open
    int done = 0;       // lines that have their colors
    bool luau = true, working = false, waiting = false;
    QTextCharFormat formats[7], messages[4];

    Texts(QPlainTextEdit* to, bool isOutput) : QObject(to), edit(to), output(isOutput) {
        connect(edit->document(), &QTextDocument::contentsChange, this, [this](int at, int, int added) { guarded("texts", [&] { changed(at, added); }); });
        edit->viewport()->installEventFilter(this);
        start();
    }

    void start() {
        const char* const words[] = {"keyword", "builtin", "function", "string", "number", "operator", "comment"};
        for (int i = 0; i < 7; ++i) formats[i] = color(themeColor(words[i]));
        const char* const kinds[] = {"print", "info", "warning", "error"};
        for (int i = 0; i < 4; ++i) messages[i] = color(themeColor(kinds[i]));
        done = 0;
        after.clear();
        wait();
    }
    static QTextCharFormat color(const QColor& color) {
        QTextCharFormat out;
        out.setForeground(color);
        out.setProperty(kOurs, true);
        return out;
    }
    void wait() {
        if (waiting) return;
        waiting = true;
        later(0, this, [this] { waiting = false; guarded("texts", [this] { more(); }); });
    }
    bool on() const { return themeOn() && !broken("texts"); }

    // Whole scripts take their time: a part of them, then Studio goes on.
    void more() {
        if (!on()) return;
        if (!done && !output) luau = lua::modeOf(edit->document()->toPlainText().left(3000).toStdU16String()) != lua::Mode::Old;
        QElapsedTimer clock;
        clock.start();
        QTextBlock block = edit->document()->findBlockByNumber(done);
        while (block.isValid() && clock.elapsed() < 25) { paint(block); block = block.next(); }
        done = block.isValid() ? block.blockNumber() : edit->document()->blockCount();
        if (block.isValid()) wait();
    }

    void changed(int at, int added) {
        if (working || !on()) return;
        QTextBlock block = edit->document()->findBlock(at);
        if (!block.isValid()) return;
        const int first = block.blockNumber(), count = edit->document()->blockCount(), last = edit->document()->findBlock(at + added).blockNumber();
        if (output && first == 0) { done = 0; wait(); return; } // cleared, or the oldest lines went
        if (!output) {
            if (after.size() > count) after.remove(qMin(first, count), after.size() - count);
            else if (after.size() > first && after.size() < count && done >= after.size()) { after.insert(first, count - after.size(), -1); done = count; }
            if (first < 12) {
                const bool now = lua::modeOf(edit->document()->toPlainText().left(3000).toStdU16String()) != lua::Mode::Old;
                if (now != luau) { start(); return; }
            }
        }
        if (first > done) return;
        for (; block.isValid(); block = block.next()) {
            const int before = block.blockNumber() < after.size() ? after[block.blockNumber()] : -1;
            paint(block);
            if (!output && block.blockNumber() >= last && after.value(block.blockNumber(), -1) == before) break;
            if (output && block.blockNumber() >= last) break;
        }
        done = qMax(done, qMin(count, last + 1));
    }

    void paint(const QTextBlock& block) {
        QList<QTextLayout::FormatRange> ranges;
        auto add = [&](int from, int end, const QTextCharFormat& format) {
            QTextLayout::FormatRange one;
            one.start = from;
            one.length = end - from;
            one.format = format;
            ranges << one;
        };
        if (output) {
            for (auto one = block.begin(); !one.atEnd(); ++one) {
                const QTextFragment part = one.fragment();
                const QColor studios = part.charFormat().foreground().color();
                const int hue = studios.hsvHue();
                const int kind = studios.hsvSaturation() < 60 ? 0 : hue < 15 || hue > 330 ? 3 : hue < 70 ? 2 : 1;
                add(part.position() - block.position(), part.position() - block.position() + part.length(), messages[kind]);
            }
        } else {
            const int number = block.blockNumber();
            if (after.size() <= number) after.resize(number + 1);
            int open = 0;
            const int before = number ? qMax(0, after[number - 1]) : 0;
            for (const lua::Span& one : lua::colorLine(block.text().toStdU16String(), before, &open, luau)) add(one.at, one.end, formats[one.kind]);
            after[number] = open;
            if (ranges.isEmpty() && block.length() > 1) add(0, 0, formats[0]); // so that it is known as done
        }
        set(block, ranges);
    }
    void set(const QTextBlock& block, const QList<QTextLayout::FormatRange>& ranges) {
        QTextLayout* layout = block.layout();
        if (!layout->preeditAreaText().isEmpty()) return;
        working = true;
        layout->setAdditionalFormats(ranges);
        edit->document()->markContentsDirty(block.position(), block.length());
        working = false;
    }

    // Studio colored everything anew (its settings, a script it opened): ours again.
    bool eventFilter(QObject* object, QEvent* event) override {
        if (event->type() != QEvent::Paint || object != edit->viewport() || !on() || waiting) return false;
        guarded("texts", [this] {
            QTextBlock block = edit->cursorForPosition(QPoint(2, 2)).block();
            for (int i = 0; i < 80 && block.isValid() && block.blockNumber() < done; ++i, block = block.next()) {
                if (block.length() <= 1) continue;
                const auto ranges = block.layout()->additionalFormats();
                if (!ranges.isEmpty() && ranges[0].format.boolProperty(kOurs)) continue;
                done = 0;
                wait();
                return;
            }
        });
        return false;
    }

    void stop() {
        for (QObject* one : edit->document()->findChildren<QObject*>())
            if (isClass(one, "QSyntaxHighlighter")) { static_cast<QSyntaxHighlighter*>(one)->rehighlight(); return; }
        for (QTextBlock block = edit->document()->begin(); block.isValid(); block = block.next()) set(block, QList<QTextLayout::FormatRange>());
    }
};

QHash<QWidget*, QPointer<Texts>> gAll;

void take(QWidget* widget) {
    const bool output = isClass(widget, "RobloxOutputPlainTextEdit");
    if ((!output && !isClass(widget, "ScriptTextEditor")) || !isClass(widget, "QPlainTextEdit") || gAll.value(widget)) return;
    gAll.insert(widget, new Texts(static_cast<QPlainTextEdit*>(widget), output));
}

} // namespace

void updateTexts() {
    static bool watching = false;
    for (auto one = gAll.begin(); one != gAll.end();) {
        Texts* texts = one.value();
        if (!texts) { one = gAll.erase(one); continue; }
        if (themeOn()) { texts->start(); ++one; continue; }
        one = gAll.erase(one);
        texts->stop();
        delete texts;
    }
    if (!themeOn()) return;
    if (watching) for (QWidget* one : QApplication::allWidgets()) take(one);
    else onShow("texts", [](QWidget* one) { if (themeOn()) take(one); });
    watching = true;
}
