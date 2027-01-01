#include "rows.h"
#include "engine.h"
#include "hook.h"
#include "icons.h"
#include "settings.h"
#include "theme.h"

#include <windows.h>

typedef void(__fastcall* RowMaker)(const QStyledItemDelegate*, void*, QStyleOptionViewItem*, const QModelIndex&);
static RowMaker gRowMaker;

QPixmap tinted(const QPixmap& picture, const QColor& color) {
    QPixmap out(picture);
    QPainter painter(&out);
    painter.setCompositionMode(QPainter::CompositionMode_SourceIn);
    painter.fillRect(out.rect(), color);
    return out;
}

static void dressRow(QStyleOptionViewItem* option, const QModelIndex& index) {
    if (isClass(option->widget, "RobloxExplorerTreeWidget")) {
        const QVariant own = index.data(Qt::ForegroundRole);
        if (themeOn() && own.isValid()) option->palette.setColor(QPalette::Text, adapted(own.value<QBrush>().color()));
        if (settings().icons.isEmpty() || option->icon.isNull()) return;
        const QPixmap picture = ownIcon(nodeClass(rowNode(index)));
        if (!picture.isNull()) option->icon = QIcon(picture);
    } else if (isClass(option->widget, "InsertObjectListWidget")) { // "Advanced Objects"
        const QPixmap picture = settings().icons.isEmpty() ? QPixmap() : ownIcon(index.data().toString());
        if (!picture.isNull()) option->icon = QIcon(picture);
    } else if (themeOn() && isClass(option->widget, "RobloxPropertiesTreeWidget") && !index.parent().isValid() && !option->icon.isNull()) {
        static QHash<QString, QIcon> arrows; // the ones beside the headings are black
        QIcon& ours = arrows[QStringLiteral("%1 %2").arg(option->icon.cacheKey()).arg(themeColor("text").name())];
        if (ours.isNull())
            for (QIcon::State state : {QIcon::Off, QIcon::On}) ours.addPixmap(tinted(option->icon.pixmap(option->decorationSize, QIcon::Normal, state), themeColor("text")), QIcon::Normal, state);
        option->icon = ours;
    }
}

// Every kind of row that Studio's own delegates draw comes through here.
static void __fastcall makeRow(const QStyledItemDelegate* self, void* edx, QStyleOptionViewItem* option, const QModelIndex& index) {
    gRowMaker(self, edx, option, index);
    if (!broken("rows")) guarded("rows", [&] { dressRow(option, index); });
}

// The Explorer draws with Qt's own delegate; this is the same with our colors.
struct Rows : QStyledItemDelegate {
    explicit Rows(QObject* parent) : QStyledItemDelegate(parent) {}
    void initStyleOption(QStyleOptionViewItem* option, const QModelIndex& index) const override {
        QStyledItemDelegate::initStyleOption(option, index);
        if (!broken("rows")) guarded("rows", [&] { dressRow(option, index); });
    }
};
static QHash<QAbstractItemView*, QPair<QPointer<QAbstractItemDelegate>, QPointer<Rows>>> gDelegates; // Studio's, ours

static bool ofQt(const QObject* object) {
    HMODULE module = nullptr;
    const void* table = *reinterpret_cast<const void* const*>(object);
    return GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, static_cast<LPCWSTR>(table), &module)
        && module == GetModuleHandleW(L"Qt5Widgets.dll");
}

static void dressTree(QAbstractItemView* tree) {
    const bool wanted = themeOn() || !settings().icons.isEmpty();
    auto known = gDelegates.find(tree);
    if (known == gDelegates.end()) {
        QAbstractItemDelegate* own = tree->itemDelegate();
        if (!wanted || !own || !ofQt(own) || qstrcmp(own->metaObject()->className(), "QStyledItemDelegate")) return;
        known = gDelegates.insert(tree, {own, new Rows(tree)});
        QObject::connect(tree, &QObject::destroyed, [tree] { gDelegates.remove(tree); });
    }
    QAbstractItemDelegate* to = wanted ? static_cast<QAbstractItemDelegate*>(known->second) : known->first.data();
    if (to && tree->itemDelegate() != to) tree->setItemDelegate(to);
}

bool startRows() {
    if (!gRowMaker) gRowMaker = reinterpret_cast<RowMaker>(replaceImport(nullptr, "?initStyleOption@QStyledItemDelegate@@MBEXPAVQStyleOptionViewItem@@ABVQModelIndex@@@Z", reinterpret_cast<void*>(makeRow)));
    return gRowMaker != nullptr;
}

// "Insert Object" as a menu: one entry for each class, with its name.
static void dressMenu(QMenu* menu) {
    static const char kept[] = "_radonIcon";
    for (QAction* one : menu->actions()) {
        const QVariant studios = one->property(kept);
        const QPixmap picture = settings().icons.contains(one->text()) ? ownIcon(one->text()) : QPixmap();
        if (!picture.isNull() && !one->icon().isNull()) {
            if (!studios.isValid()) one->setProperty(kept, one->icon());
            one->setIcon(QIcon(picture));
        } else if (studios.isValid()) {
            one->setIcon(studios.value<QIcon>());
            one->setProperty(kept, QVariant());
        }
    }
}

static void update(QWidget* one) {
    const bool explorer = isClass(one, "RobloxExplorerTreeWidget") || isClass(one, "InsertObjectListWidget");
    if (auto* menu = qobject_cast<QMenu*>(one)) return dressMenu(menu);
    if (explorer) dressTree(static_cast<QAbstractItemView*>(one));
    if (explorer || isClass(one, "RobloxPropertiesTreeWidget")) static_cast<QAbstractItemView*>(one)->viewport()->update();
}

void updateRows() {
    static bool watching = false; // each place that is opened has a tree of its own
    if (watching) { for (QWidget* one : QApplication::allWidgets()) update(one); return; }
    if (!themeOn() && settings().icons.isEmpty()) return;
    watching = true;
    onShow("rows", update);
}
