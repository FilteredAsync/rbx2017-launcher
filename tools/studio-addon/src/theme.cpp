#include "theme.h"
#include "hook.h"
#include "pages.h"
#include "rows.h"
#include "settings.h"
#include "texts.h"

#include <windows.h>

// ---- colors ----------------------------------------------------------------

const QVector<ColorName>& colorNames() {
    static const QVector<ColorName> all = {
        {"window", "Window", "Window"}, {"text", "Text", "Window"}, {"ribbon", "Ribbon", "Window"}, {"tabs", "Tabs and titles", "Window"},
        {"line", "Lines", "Window"}, {"accent", "Accent", "Window"},
        {"field", "Rows", "Explorer and Properties"}, {"other", "Every other row", "Explorer and Properties"}, {"fieldtext", "Text", "Explorer and Properties"},
        {"selection", "Selection", "Explorer and Properties"}, {"selectiontext", "Selected text", "Explorer and Properties"},
        {"editor", "Background", "Script editor"}, {"editortext", "Text", "Script editor"}, {"editorline", "Line numbers", "Script editor"},
        {"editorselection", "Selection", "Script editor"}, {"editorselectiontext", "Selected text", "Script editor"},
        {"keyword", "Keywords", "Script editor"}, {"builtin", "Built-in names", "Script editor"}, {"function", "Functions", "Script editor"}, {"string", "Strings", "Script editor"},
        {"number", "Numbers", "Script editor"}, {"operator", "Operators", "Script editor"}, {"comment", "Comments", "Script editor"},
        {"output", "Background", "Output"}, {"print", "Text", "Output"}, {"info", "Information", "Output"}, {"warning", "Warnings", "Output"}, {"error", "Errors", "Output"},
    };
    return all;
}

struct Preset { const char* name; bool dark; const char* colors[28]; }; // in the order of colorNames()
static const Preset kPresets[] = {
    {"Dark", true, {
        "#2e2e2e", "#dcdcdc", "#353535", "#262626", "#454545", "#00a2ff",
        "#262626", "#2b2b2b", "#dcdcdc", "#0b5a87", "#ffffff",
        "#252525", "#cccccc", "#7a7a7a", "#264f78", "#ffffff",
        "#f86d7c", "#84d6f7", "#fdfbac", "#adf195", "#ffc600", "#cccccc", "#7d8590",
        "#262626", "#dcdcdc", "#6cb6ff", "#ffa94d", "#ff6b6b"}},
    {"Light", false, {
        "#f3f3f3", "#1f1f1f", "#ffffff", "#dddddd", "#c8c8c8", "#0078d4",
        "#ffffff", "#f7f7f7", "#1f1f1f", "#5a93e0", "#ffffff",
        "#ffffff", "#1f1f1f", "#8a8a8a", "#add6ff", "#000000",
        "#0000a0", "#7a3e9d", "#795e26", "#a31515", "#098658", "#555555", "#008000",
        "#ffffff", "#1f1f1f", "#0055cc", "#b35900", "#d1242f"}},
    {"Midnight", true, {
        "#1b2233", "#d5dcec", "#202940", "#151b2a", "#33405c", "#7aa2f7",
        "#161c2b", "#1a2132", "#d5dcec", "#33508f", "#ffffff",
        "#141a28", "#c3cee6", "#56648a", "#2d4270", "#ffffff",
        "#bb9af7", "#7dcfff", "#7aa2f7", "#9ece6a", "#ff9e64", "#89ddff", "#5d6b91",
        "#141a28", "#d5dcec", "#7dcfff", "#e0af68", "#f7768e"}},
    {"Forest", true, {
        "#2b332d", "#dfe6da", "#313b33", "#232a25", "#465349", "#8fcf7a",
        "#242b26", "#28302a", "#dfe6da", "#47724a", "#ffffff",
        "#222923", "#d3dccd", "#718273", "#3f5b42", "#ffffff",
        "#e69875", "#7fd1b9", "#a7d27c", "#dbbc7f", "#d699b6", "#d3dccd", "#7f9181",
        "#222923", "#dfe6da", "#7fbbb3", "#dbbc7f", "#e67e80"}},
    {"Paper", false, {
        "#eee6d6", "#3f3a32", "#f6efe1", "#e0d6c2", "#cdbfa5", "#b5651d",
        "#fbf6ea", "#f5eede", "#3f3a32", "#d7a86e", "#2b2620",
        "#fbf6ea", "#46403a", "#a3967f", "#ead9b5", "#2b2620",
        "#a0522d", "#2a7f8e", "#6f5aa8", "#5f7a1f", "#b0417a", "#6b6255", "#9a8e78",
        "#fbf6ea", "#3f3a32", "#2a6f97", "#b06a00", "#b3341f"}},
    {"High contrast", true, {
        "#000000", "#ffffff", "#000000", "#101010", "#8a8a8a", "#ffd800",
        "#000000", "#0c0c0c", "#ffffff", "#0050c8", "#ffffff",
        "#000000", "#ffffff", "#b0b0b0", "#0050c8", "#ffffff",
        "#ff8bd0", "#66e0ff", "#ffee66", "#7dff7d", "#ffc04d", "#ffffff", "#a8c0a8",
        "#000000", "#ffffff", "#66ccff", "#ffd800", "#ff7070"}},
};

static const Preset* preset(const QString& name) {
    for (const Preset& one : kPresets)
        if (name == latin(one.name)) return &one;
    return nullptr;
}
QStringList themeNames() {
    QStringList out;
    for (const Preset& one : kPresets) out << latin(one.name);
    return out;
}
QColor presetColor(const QString& theme, const QString& key) {
    const Preset* one = preset(theme);
    if (one)
        for (int i = 0; i < colorNames().size(); ++i)
            if (key == latin(colorNames()[i].key)) return QColor(latin(one->colors[i]));
    return QColor();
}

static QHash<QByteArray, QColor> gColors; // of the theme that is on; empty: none
bool themeOn() { return !gColors.isEmpty(); }
QColor themeColor(const char* key) { return gColors.value(key); }
bool themeDark() { return themeOn() && themeColor("window").lightness() < 128; }
QColor blend(const QColor& from, const QColor& to, double part) {
    auto mix = [&](int a, int b) { return qRound(a + (b - a) * part); };
    return QColor(mix(from.red(), to.red()), mix(from.green(), to.green()), mix(from.blue(), to.blue()), from.alpha());
}

// Studio's own greys run from black text to white rows; ours take the same
// place between text and rows. Real colors (red, green, blue) stay, as bright
// as the background allows.
QColor adapted(const QColor& studios) {
    if (!themeOn() || !studios.isValid()) return studios;
    const int top = qMax(studios.red(), qMax(studios.green(), studios.blue())), bottom = qMin(studios.red(), qMin(studios.green(), studios.blue()));
    const double light = (top + bottom) / 510.0;
    QColor out;
    if (top - bottom < 20) out = blend(themeColor("fieldtext"), themeColor("field"), light);
    else if (light > 0.85) out = blend(themeColor("field"), themeColor("accent"), 0.22); // the pale blue under the mouse
    else if (themeDark() && light < 0.45) out = studios.lighter(170);
    else out = studios;
    out.setAlpha(studios.alpha());
    return out;
}

// ---- the ribbon library ----------------------------------------------------

typedef void*(__fastcall* SettingsMaker)(void*, void*, const QString&, int, QObject*);
static SettingsMaker gSettingsMaker;
static QString gThemeFile; // set while a theme of ours is on

// The library reads a theme's colors from an ini inside itself; with ours on it gets our file.
static void* __fastcall makeSettings(void* self, void* edx, const QString& file, int format, QObject* parent) {
    if (!gThemeFile.isEmpty() && file.endsWith(QLatin1String("/OfficeTheme.ini"))) return gSettingsMaker(self, edx, gThemeFile, format, parent);
    return gSettingsMaker(self, edx, file, format, parent);
}

static QObject* ribbonStyle() {
    static QPointer<QObject> style;
    if (!style) {
        for (QObject* one : qApp->findChildren<QObject*>())
            if (isClass(one, "Qtitan::OfficeStyle")) style = one;
        for (QObject* one = qApp->style(); one && !style; one = one->parent())
            if (isClass(one, "Qtitan::OfficeStyle")) style = one;
    }
    return style;
}

static QString numbers(const QColor& color) { return QStringLiteral("%1 %2 %3").arg(color.red()).arg(color.green()).arg(color.blue()); }

static bool writeThemeFile(const QString& base) {
    QFile from(QStringLiteral(":/res/") + base + QStringLiteral("/OfficeTheme.ini"));
    if (!from.open(QIODevice::ReadOnly)) return false;
    const QColor window = themeColor("window"), text = themeColor("text"), ribbon = themeColor("ribbon"), line = themeColor("line"), accent = themeColor("accent"),
        field = themeColor("field"), fieldText = themeColor("fieldtext"), tabs = themeColor("tabs"), under = themeDark() ? blend(ribbon, accent, 0.25) : ribbon; // the light one fills the whole ribbon with it
    const QHash<QString, QColor> own = {
        {QStringLiteral("BarFace"), ribbon}, {QStringLiteral("BarText"), text}, {QStringLiteral("BarShadow"), line}, {QStringLiteral("BarHilite"), blend(ribbon, text, 0.07)}, {QStringLiteral("BarDkShadow"), blend(text, ribbon, 0.42)}, {QStringLiteral("BarLight"), under},
        {QStringLiteral("RibbonFace"), tabs}, {QStringLiteral("RibbonText"), text}, {QStringLiteral("RibbonTabBarBackground"), tabs}, {QStringLiteral("RibbonInactiveFace"), tabs}, {QStringLiteral("RibbonSeparator"), line}, {QStringLiteral("RibbonLight"), ribbon},
        {QStringLiteral("MenuPopupText"), text}, {QStringLiteral("RecentFileListBackground"), ribbon}, {QStringLiteral("MenuPopupSeparator"), line}, {QStringLiteral("MenuPopupRect"), ribbon},
        {QStringLiteral("RecentFileListEdgeHighLight"), line}, {QStringLiteral("RecentFileListEdgeShadow"), line}, {QStringLiteral("GroupClientText"), text}, {QStringLiteral("SysPopupRight"), ribbon},
        {QStringLiteral("MainWindow/Background"), window}, {QStringLiteral("ToolbarSeparator"), line}, {QStringLiteral("ControlGalleryBk"), ribbon}, {QStringLiteral("MenuBarText"), text},
        {QStringLiteral("ActiveCaptionDark"), tabs}, {QStringLiteral("ActiveCaptionLight"), tabs}, {QStringLiteral("NormalCaptionDark"), tabs}, {QStringLiteral("NormalCaptionLight"), tabs}, {QStringLiteral("SplitterDark"), window}, {QStringLiteral("SplitterLight"), window},
        {QStringLiteral("AccessHeader"), window}, {QStringLiteral("NormalText"), fieldText}, {QStringLiteral("TabManager/NormalText"), text}, {QStringLiteral("GroupBoxFrame"), line},
        {QStringLiteral("Background"), field}, {QStringLiteral("ActiveHighlight"), themeColor("selection")}, {QStringLiteral("InactiveHighlight"), blend(field, themeColor("selection"), 0.6)}, {QStringLiteral("AlternateBase"), themeColor("other")},
        {QStringLiteral("ToolBox/Background"), window}, {QStringLiteral("ButtonText"), text}, {QStringLiteral("Light"), line}, {QStringLiteral("Dialog/Background"), window}, {QStringLiteral("Dialog/Foreground"), text},
    };
    QString out, group;
    QStringList seen;
    for (QString one : pieces(QString::fromLatin1(from.readAll()), QLatin1Char('\n'))) {
        one = one.trimmed();
        const QString key = one.section(QLatin1Char('='), 0, 0).trimmed();
        if (one.startsWith(QLatin1Char('['))) group = one.mid(1, one.size() - 2);
        else if (own.contains(group + QLatin1Char('/') + key)) one = key + QStringLiteral(" = ") + numbers(own.value(group + QLatin1Char('/') + key));
        else if (own.contains(key)) one = key + QStringLiteral(" = ") + numbers(own.value(key));
        out += one + QLatin1Char('\n');
    }
    QSaveFile to(dataFolder() + QStringLiteral("/theme.ini"));
    return to.open(QIODevice::WriteOnly) && to.write(out.toLatin1()) > 0 && to.commit();
}

// ---- what Studio paints with fixed colors ------------------------------------

typedef void(__fastcall* RectFiller)(QPainter*, void*, const QRect&, const QColor&);
typedef void(__fastcall* AreaFiller)(QPainter*, void*, int, int, int, int, const QColor&);
static RectFiller gFillRect;
static AreaFiller gFillArea;

// The headings in Properties and the numbers beside a script. Everywhere else a
// color may be a real one (a swatch, a team), so nothing else is touched.
static bool fixedColors(QPainter* painter) {
    if (!themeOn() || !painter->device() || painter->device()->devType() != QInternal::Widget) return false;
    auto* widget = static_cast<QWidget*>(painter->device());
    return isClass(widget, "ScriptSideWidget") || (widget->parentWidget() && isClass(widget->parentWidget(), "RobloxPropertiesTreeWidget"));
}
static QColor area(QPainter* painter, const QColor& studios) {
    if (!isClass(static_cast<QWidget*>(painter->device()), "ScriptSideWidget")) return blend(themeColor("window"), themeColor("text"), 0.08);
    return blend(themeColor("editor"), themeColor("editortext"), studios.lightness() < 225 ? 0.10 : studios.lightness() < 240 ? 0.07 : 0.03);
}
static void __fastcall fillRect(QPainter* self, void* edx, const QRect& where, const QColor& color) {
    if (!fixedColors(self)) return gFillRect(self, edx, where, color);
    const QColor ours = area(self, color);
    gFillRect(self, edx, where, ours);
}
static void __fastcall fillArea(QPainter* self, void* edx, int x, int y, int width, int height, const QColor& color) {
    if (!fixedColors(self)) return gFillArea(self, edx, x, y, width, height, color);
    const QColor ours = area(self, color);
    gFillArea(self, edx, x, y, width, height, ours);
}

// Every other heading is painted once more, with the color of every other row.
typedef void(__fastcall* RowDrawer)(QTreeView*, void*, QPainter*, const QStyleOptionViewItem&, const QModelIndex&);
static RowDrawer gDrawRow;
static void __fastcall drawRow(QTreeView* self, void* edx, QPainter* painter, const QStyleOptionViewItem& option, const QModelIndex& index) {
    if (!themeOn() || index.parent().isValid() || !isClass(self, "RobloxPropertiesTreeWidget")) return gDrawRow(self, edx, painter, option, index);
    QStyleOptionViewItem ours(option);
    ours.palette.setColor(QPalette::AlternateBase, blend(themeColor("window"), themeColor("text"), 0.08));
    gDrawRow(self, edx, painter, ours, index);
}

// The arrows beside the numbers, which fold a part of a script, are black.
// Breakpoints and the like have colors of their own.
static const QPixmap& sidePicture(QPainter* painter, const QPixmap& studios) {
    static QHash<QString, QPixmap> all;
    if (!fixedColors(painter) || !isClass(static_cast<QWidget*>(painter->device()), "ScriptSideWidget") || studios.width() > 64) return studios;
    const QColor to = themeColor("editorline");
    QPixmap& ours = all[QStringLiteral("%1 %2").arg(studios.cacheKey()).arg(to.name())];
    if (ours.isNull()) {
        const QImage image = studios.toImage().convertToFormat(QImage::Format_ARGB32);
        bool grey = true;
        for (int y = 0; y < image.height(); ++y)
            for (int x = 0; x < image.width(); ++x) {
                const QRgb one = image.pixel(x, y);
                if (qAlpha(one) > 40 && qMax(qRed(one), qMax(qGreen(one), qBlue(one))) - qMin(qRed(one), qMin(qGreen(one), qBlue(one))) > 24) grey = false;
            }
        ours = grey ? tinted(studios, to) : studios;
    }
    return ours;
}
typedef void(__fastcall* PixmapAt)(QPainter*, void*, int, int, const QPixmap&);
typedef void(__fastcall* PixmapIn)(QPainter*, void*, const QRect&, const QPixmap&);
typedef void(__fastcall* PixmapPoint)(QPainter*, void*, const QPoint&, const QPixmap&);
typedef void(__fastcall* PixmapArea)(QPainter*, void*, int, int, int, int, const QPixmap&);
static PixmapAt gPixmapAt;
static PixmapIn gPixmapIn;
static PixmapPoint gPixmapPoint;
static PixmapArea gPixmapArea;
static void __fastcall pixmapAt(QPainter* self, void* edx, int x, int y, const QPixmap& one) { gPixmapAt(self, edx, x, y, sidePicture(self, one)); }
static void __fastcall pixmapIn(QPainter* self, void* edx, const QRect& where, const QPixmap& one) { gPixmapIn(self, edx, where, sidePicture(self, one)); }
static void __fastcall pixmapPoint(QPainter* self, void* edx, const QPoint& where, const QPixmap& one) { gPixmapPoint(self, edx, where, sidePicture(self, one)); }
static void __fastcall pixmapArea(QPainter* self, void* edx, int x, int y, int width, int height, const QPixmap& one) { gPixmapArea(self, edx, x, y, width, height, sidePicture(self, one)); }

// ---- Qt's own palette and style sheets --------------------------------------

static bool gKept, gRows;
static QPalette gOwnPalette;

static QPalette palette() {
    const QColor window = themeColor("window"), text = themeColor("text"), field = themeColor("field"), fieldText = themeColor("fieldtext"), line = themeColor("line");
    QPalette out(gOwnPalette);
    const bool dark = themeDark();
    out.setColor(QPalette::Window, window);
    out.setColor(QPalette::WindowText, text);
    out.setColor(QPalette::Base, field);
    out.setColor(QPalette::AlternateBase, themeColor("other"));
    out.setColor(QPalette::Text, fieldText);
    out.setColor(QPalette::Button, themeColor("ribbon"));
    out.setColor(QPalette::ButtonText, text);
    out.setColor(QPalette::BrightText, dark ? QColor(Qt::white) : QColor(Qt::black));
    out.setColor(QPalette::Light, blend(window, Qt::white, dark ? 0.2 : 0.8));
    out.setColor(QPalette::Midlight, blend(window, Qt::white, dark ? 0.1 : 0.4));
    out.setColor(QPalette::Mid, line);
    out.setColor(QPalette::Dark, blend(line, Qt::black, 0.2));
    out.setColor(QPalette::Shadow, blend(window, Qt::black, 0.6));
    out.setColor(QPalette::Highlight, themeColor("selection"));
    out.setColor(QPalette::HighlightedText, themeColor("selectiontext"));
    out.setColor(QPalette::Link, themeColor("accent"));
    out.setColor(QPalette::LinkVisited, blend(themeColor("accent"), text, 0.3));
    out.setColor(QPalette::ToolTipBase, themeColor("ribbon"));
    out.setColor(QPalette::ToolTipText, text);
    for (QPalette::ColorRole role : {QPalette::WindowText, QPalette::ButtonText}) out.setColor(QPalette::Disabled, role, blend(text, window, 0.55));
    out.setColor(QPalette::Disabled, QPalette::Text, blend(fieldText, field, 0.55));
    return out;
}

QString themeSheet(const QString& sheet) {
    QString out;
    int from = 0;
    for (int at; (at = sheet.indexOf(QLatin1Char('<'), from)) >= 0;) {
        const int end = sheet.indexOf(QLatin1Char('>'), at);
        const QStringList parts = pieces(sheet.mid(at + 1, end - at - 1), QLatin1Char(':'));
        const QColor first = themeColor(parts[0].toLatin1());
        out += sheet.mid(from, at - from) + (parts.size() == 3 ? blend(first, themeColor(parts[1].toLatin1()), parts[2].toInt() / 100.0) : first).name();
        from = end + 1;
    }
    return out + sheet.mid(from);
}

// The same rules as Studio's own sheet, plus what the ribbon library paints white.
static const char kSheet[] = R"(
QAbstractItemView { border: 1px solid <line>; background: <field>; color: <fieldtext>; selection-color: <selectiontext>; selection-background-color: transparent; alternate-background-color: <other>; }
QAbstractItemView::item { border: 1px solid transparent; }
QAbstractItemView::item:hover { border: 1px solid <field:accent:45>; background: <field:accent:18>; }
QAbstractItemView::item:selected { border: 1px solid <selection:accent:35>; }
QAbstractItemView::item:selected:active { background: <selection>; color: <selectiontext>; }
QAbstractItemView::item:selected:!active { background: <selection:field:25>; color: <selectiontext>; }
QComboBox QAbstractItemView { selection-background-color: <selection>; }
QHeaderView, QHeaderView::section { background: <window>; color: <text>; border: 0; border-right: 1px solid <line>; border-bottom: 1px solid <line>; }
QHeaderView::section { padding: 3px; }
QTabBar QToolButton { background: <window>; }
QTabBar { background: <tabs>; }
QDockWidget { color: <text>; }
QDockWidget::title { background: <tabs>; text-align: center; }
QTabBar::tab { background: <window:tabs:50>; color: <text>; border: 1px solid <line>; min-width: 8ex; padding: 1px; padding-left: 6px; padding-right: 8px; }
QTabBar::tab:selected, QTabBar::tab:hover { background: <window:accent:12>; border: 1px solid <line>; }
QTabBar::tab:selected { background: <window>; border: 1px solid <window>; }
QLineEdit { background: <field>; color: <fieldtext>; border: 1px solid <line>; selection-color: <selectiontext>; selection-background-color: <selection>; }
QPushButton:disabled, QToolButton:disabled { color: <text:window:55>; }
QStatusBar { background: <window>; color: <text>; }
QMainWindow::separator { background: <window>; }
QToolTip { background: <ribbon>; color: <text>; border: 1px solid <line>; }
)";
static const char kBarSheet[] = R"(
QScrollBar { background: <window>; border: 0; }
QScrollBar:vertical { width: 15px; margin: 0; }
QScrollBar:horizontal { height: 15px; margin: 0; }
QScrollBar::handle { background: <window:text:28>; margin: 2px; }
QScrollBar::handle:hover { background: <window:text:42>; }
QScrollBar::handle:vertical { min-height: 24px; }
QScrollBar::handle:horizontal { min-width: 24px; }
QScrollBar::add-line, QScrollBar::sub-line { width: 0; height: 0; }
QScrollBar::add-page, QScrollBar::sub-page { background: transparent; }
)";

static const char kKept[] = "_radonSheet"; // Studio's own sheet of a widget, while ours is on it
static const char kOurs[] = "_radonOurs";

static QString recolored(const QString& sheet) {
    static const QRegularExpression color(QStringLiteral("#[0-9a-fA-F]{6}\\b|#[0-9a-fA-F]{3}\\b|rgb\\(\\s*\\d+\\s*,\\s*\\d+\\s*,\\s*\\d+\\s*\\)|\\b(white|black|grey|gray|lightgr[ae]y|darkgr[ae]y)\\b"));
    QString out;
    int from = 0;
    for (auto all = color.globalMatch(sheet); all.hasNext();) {
        const auto one = all.next();
        const QString word = one.captured();
        QColor before(word);
        if (word.startsWith(QLatin1String("rgb"))) {
            const QStringList parts = pieces(word.mid(4, word.size() - 5), QLatin1Char(','));
            before = QColor(parts[0].toInt(), parts[1].toInt(), parts[2].toInt());
        }
        out += sheet.mid(from, one.capturedStart() - from) + adapted(before).name();
        from = one.capturedEnd();
    }
    return out + sheet.mid(from);
}

// The sheet Studio gave a widget, in our colors.
static void dress(QWidget* widget) {
    const QString now = widget->styleSheet();
    if (now.isEmpty() || widget == mainWindow() || widget->property("_radon").toBool()) return;
    if (widget->property(kOurs).isValid() && widget->property(kOurs).toString() == now) return;
    const QString own = isClass(widget, "ScriptTextEditor")
        ? themeSheet(QStringLiteral("QPlainTextEdit { color: <editortext>; background: <editor>; selection-color: <editorselectiontext>; selection-background-color: <editorselection>; }"))
        : recolored(now);
    widget->setProperty(kKept, now);
    widget->setProperty(kOurs, own);
    if (own != now) widget->setStyleSheet(own);
}
// Studio's own sheet of a widget, which goes off for a moment (see apply).
static QString undress(QWidget* widget) {
    const QVariant own = widget->property(kKept);
    const bool ours = own.isValid() && widget->styleSheet() == widget->property(kOurs).toString();
    const QString studios = ours ? own.toString() : widget->styleSheet();
    widget->setProperty(kKept, QVariant());
    widget->setProperty(kOurs, QVariant());
    widget->setStyleSheet(QString());
    return studios;
}

// Windows' own title bar.
static void titleBar(QWidget* window) {
    typedef HRESULT(WINAPI* SetAttribute)(HWND, DWORD, LPCVOID, DWORD);
    static const auto set = [] {
        const HMODULE dwm = LoadLibraryW(L"dwmapi.dll");
        return dwm ? reinterpret_cast<SetAttribute>(GetProcAddress(dwm, "DwmSetWindowAttribute")) : nullptr;
    }();
    if (!set || !window->testAttribute(Qt::WA_WState_Created)) return;
    const BOOL dark = themeDark();
    if (window->property("_radonBar").toBool() == bool(dark)) return;
    window->setProperty("_radonBar", bool(dark));
    const HWND handle = reinterpret_cast<HWND>(window->winId());
    if (FAILED(set(handle, 20, &dark, sizeof(dark)))) set(handle, 19, &dark, sizeof(dark)); // before Windows 10 2004
    SetWindowPos(handle, nullptr, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
}

// FILE has a color of its own.
static void fileButton(QWidget* button) {
    static const char kept[] = "_radonText";
    if (!button->property(kept).isValid()) button->setProperty(kept, button->palette().color(QPalette::ButtonText));
    const QColor own = button->property(kept).value<QColor>();
    QPalette colors = button->palette();
    colors.setColor(QPalette::ButtonText, themeOn() ? themeColor("text") : own);
    button->setPalette(colors);
}

static bool gBusy; // while apply() changes everything

struct Watcher : QObject {
    bool eventFilter(QObject* object, QEvent* event) override {
        const QEvent::Type type = event->type();
        if (type != QEvent::StyleChange && type != QEvent::Show) return false;
        if (!object->isWidgetType() || gBusy || !themeOn() || broken("theme")) return false;
        auto* widget = static_cast<QWidget*>(object);
        guarded("theme", [=] {
            if (!widget->styleSheet().isEmpty()) {
                QPointer<QWidget> still(widget);
                later(0, qApp, [=] { if (still && themeOn()) guarded("theme", [=] { dress(still); }); });
            }
            if (type == QEvent::Show && widget->isWindow() && (widget->windowFlags() & Qt::WindowTitleHint)) titleBar(widget);
        });
        return false;
    }
};

// ---- on and off --------------------------------------------------------------

static QString gOwnSheet, gOwnAppSheet, gLast;
static int gOwnTheme;

// Each check box in Properties and Settings is a picture, drawn when its row was
// made. After a change they are drawn again: which is which, the old ones tell.
struct Boxes { QImage all[4]; };
static Boxes drawBoxes() {
    Boxes out;
    QStyle* style = qApp->style();
    for (int i = 0; i < 4; ++i) {
        QStyleOptionButton option;
        option.state = (i & 1 ? QStyle::State_On : QStyle::State_Off) | (i & 2 ? QStyle::State_None : QStyle::State_Enabled);
        option.rect = QRect(0, 0, style->pixelMetric(QStyle::PM_IndicatorWidth, &option), style->pixelMetric(QStyle::PM_IndicatorHeight, &option));
        QPixmap picture(option.rect.size());
        picture.fill(Qt::transparent);
        {
            QPainter painter(&picture);
            style->drawPrimitive(QStyle::PE_IndicatorCheckBox, &option, &painter);
        }
        out.all[i] = picture.toImage().convertToFormat(QImage::Format_ARGB32);
    }
    return out;
}
static void renewBoxes(const Boxes& before) {
    const Boxes now = drawBoxes();
    const QSize size = before.all[0].size();
    QIcon icons[4];
    for (int i = 0; i < 4; ++i) icons[i] = QIcon(QPixmap::fromImage(now.all[i]));
    for (QWidget* one : QApplication::allWidgets()) {
        if (!isClass(one, "RobloxPropertiesTreeWidget")) continue;
        auto* tree = static_cast<QTreeWidget*>(one);
        const bool blocked = tree->blockSignals(true); // Studio takes a changed row for a changed value
        for (QTreeWidgetItemIterator at(tree); *at; ++at) {
            const QIcon icon = (*at)->icon(1);
            if (icon.isNull() || icon.availableSizes().value(0) != size) continue;
            const QImage image = icon.pixmap(size).toImage().convertToFormat(QImage::Format_ARGB32);
            for (int i = 0; i < 4; ++i)
                if (image == before.all[i]) { (*at)->setIcon(1, icons[i]); break; }
        }
        tree->blockSignals(blocked);
    }
}

static void apply() {
    QWidget* window = mainWindow();
    QObject* style = ribbonStyle();
    if (!window || !style) return;
    const QString name = safeMode() || broken("theme") ? QString() : settings().theme;
    const Preset* base = preset(name);
    const QString now = base ? name + QString::fromUtf8(QJsonDocument(QJsonObject::fromVariantMap([] {
        QVariantMap own;
        for (auto one = settings().colors.begin(); one != settings().colors.end(); ++one) own.insert(one.key(), one.value());
        return own;
    }())).toJson(QJsonDocument::Compact)) : QString();
    if (now == gLast) return;
    gLast = now;
    if (!gKept && !base) return; // never touched
    if (!gKept) {
        gKept = true;
        gOwnPalette = QApplication::palette();
        gOwnSheet = window->styleSheet();
        gOwnAppSheet = qApp->styleSheet();
        gOwnTheme = style->property("theme").toInt();
        for (QWidget* one : QApplication::allWidgets()) if (isClass(one, "Qtitan::RibbonSystemButton")) fileButton(one);
        gSettingsMaker = reinterpret_cast<SettingsMaker>(replaceImport(L"qtnribbon4.dll", "??0QSettings@@QAE@ABVQString@@W4Format@0@PAVQObject@@@Z", reinterpret_cast<void*>(makeSettings)));
        gFillRect = reinterpret_cast<RectFiller>(replaceImport(nullptr, "?fillRect@QPainter@@QAEXABVQRect@@ABVQColor@@@Z", reinterpret_cast<void*>(fillRect)));
        gFillArea = reinterpret_cast<AreaFiller>(replaceImport(nullptr, "?fillRect@QPainter@@QAEXHHHHABVQColor@@@Z", reinterpret_cast<void*>(fillArea)));
        gPixmapAt = reinterpret_cast<PixmapAt>(replaceImport(nullptr, "?drawPixmap@QPainter@@QAEXHHABVQPixmap@@@Z", reinterpret_cast<void*>(pixmapAt)));
        gPixmapIn = reinterpret_cast<PixmapIn>(replaceImport(nullptr, "?drawPixmap@QPainter@@QAEXABVQRect@@ABVQPixmap@@@Z", reinterpret_cast<void*>(pixmapIn)));
        gPixmapPoint = reinterpret_cast<PixmapPoint>(replaceImport(nullptr, "?drawPixmap@QPainter@@QAEXABVQPoint@@ABVQPixmap@@@Z", reinterpret_cast<void*>(pixmapPoint)));
        gPixmapArea = reinterpret_cast<PixmapArea>(replaceImport(nullptr, "?drawPixmap@QPainter@@QAEXHHHHABVQPixmap@@@Z", reinterpret_cast<void*>(pixmapArea)));
        gDrawRow = reinterpret_cast<RowDrawer>(replaceImport(nullptr, "?drawRow@QTreeView@@MBEXPAVQPainter@@ABVQStyleOptionViewItem@@ABVQModelIndex@@@Z", reinterpret_cast<void*>(drawRow)));
        gRows = startRows();
        qApp->installEventFilter(new Watcher);
        if (!gSettingsMaker) logLine(QStringLiteral("the ribbon keeps its ready colors: its library is another one"));
    }
    gColors.clear();
    gThemeFile.clear();
    int number = gOwnTheme;
    if (base) {
        for (const ColorName& one : colorNames()) {
            const QString key = latin(one.key), own = settings().colors.value(key);
            gColors.insert(one.key, own.isEmpty() ? presetColor(name, key) : QColor(own));
        }
        number = themeDark() ? 14 : 8; // Office2016Black, Office2013White
        if (gSettingsMaker && writeThemeFile(themeDark() ? QStringLiteral("Office2016Black") : QStringLiteral("Office2013White"))) gThemeFile = dataFolder() + QStringLiteral("/theme.ini");
    }
    const Boxes boxes = drawBoxes();
    window->setUpdatesEnabled(false);
    gBusy = true;
    // A sheet keeps the palette its widget had before, and gives it back when it
    // goes: all of them go first, so that none brings back an old one.
    QVector<QPair<QPointer<QWidget>, QString>> sheets;
    for (QWidget* one : QApplication::allWidgets())
        if (one != window && !one->property("_radon").toBool() && !one->styleSheet().isEmpty()) sheets.append({one, undress(one)});
    window->setStyleSheet(QString());
    qApp->setStyleSheet(QString());
    QPixmapCache::clear(); // the library keeps its check boxes there under names without the theme
    style->setProperty("theme", number == 8 ? 9 : 8); // the library reads its colors again only when the theme changes
    style->setProperty("theme", number);
    QApplication::setPalette(themeOn() ? palette() : gOwnPalette);
    qApp->setStyleSheet(themeOn() ? gOwnAppSheet + themeSheet(latin(kBarSheet)) : gOwnAppSheet);
    window->setStyleSheet(themeOn() ? themeSheet(latin(kSheet) + (gRows ? QString() : QStringLiteral("RobloxExplorerTreeWidget::item { color: <fieldtext>; }"))) : gOwnSheet);
    for (const auto& one : sheets) {
        if (!one.first) continue;
        one.first->setStyleSheet(one.second);
        if (themeOn()) dress(one.first);
    }
    for (QWidget* one : QApplication::allWidgets()) {
        if (isClass(one, "Qtitan::RibbonSystemButton")) fileButton(one);
        if (one->isWindow() && one->isVisible()) titleBar(one);
    }
    updateRows();
    updateTexts();
    updatePages();
    renewBoxes(boxes);
    gBusy = false;
    window->setUpdatesEnabled(true);
}

void startTheme() {
    onChange([] { guarded("theme", apply); });
}
