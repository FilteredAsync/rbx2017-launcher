#include "window.h"
#include "icons.h"
#include "rows.h"
#include "settings.h"
#include "theme.h"

#include <cmath>

namespace {

// 0 is Studio's own speed, each end five times slower or faster.
int percent(int step) { return qAbs(step) < 4 ? 100 : qRound(100 * std::pow(5.0, step / 100.0)); }
int step(int percent) { return qRound(100 * std::log(percent / 100.0) / std::log(5.0)); }

QLabel* heading(const QString& text) {
    auto* out = new QLabel(text);
    QFont font = out->font();
    font.setBold(true);
    out->setFont(font);
    out->setContentsMargins(0, 8, 0, 2);
    return out;
}

QIcon sliders(const QColor& ink, const QColor& accent) {
    QPixmap picture(32, 32);
    picture.fill(Qt::transparent);
    QPainter painter(&picture);
    painter.setRenderHint(QPainter::Antialiasing);
    const int knobs[] = {21, 11, 17};
    for (int i = 0; i < 3; ++i) {
        const int y = 7 + 9 * i;
        painter.setPen(QPen(ink, 2.5, Qt::SolidLine, Qt::RoundCap));
        painter.drawLine(4, y, 28, y);
        painter.setPen(QPen(ink, 2));
        painter.setBrush(accent);
        painter.drawEllipse(QPointF(knobs[i], y), 3.6, 3.6);
    }
    return QIcon(picture);
}

class Swatch : public QPushButton { // a color of the theme
public:
    Swatch(const ColorName& name) : name_(name) {
        setFixedSize(58, 20);
        setCursor(Qt::PointingHandCursor);
        connect(this, &QPushButton::clicked, this, [this] {
            const QColor picked = QColorDialog::getColor(shown(), window(), latin(name_.group) + QStringLiteral(": ") + latin(name_.label));
            const QString key = latin(name_.key);
            if (picked.isValid()) change([&](Settings& all) { if (picked == presetColor(all.theme, key)) all.colors.remove(key); else all.colors.insert(key, picked.name()); });
        });
    }
    QString key() const { return latin(name_.key); }
    QColor shown() const {
        const QString own = settings().colors.value(key());
        return own.isEmpty() ? presetColor(settings().theme, key()) : QColor(own);
    }
protected:
    void paintEvent(QPaintEvent*) override {
        QPainter painter(this);
        const QColor color = isEnabled() ? shown() : QColor();
        painter.setPen(underMouse() || hasFocus() ? palette().color(QPalette::Highlight) : palette().color(QPalette::Mid));
        painter.setBrush(color.isValid() ? QBrush(color) : QBrush(Qt::NoBrush));
        painter.drawRect(rect().adjusted(0, 0, -1, -1));
    }
private:
    const ColorName name_;
};

class Preview : public QWidget { // an icon in its own size and four times as big
public:
    QPixmap picture;
    Preview() { setFixedSize(iconSize().width() * 5 + 22, iconSize().height() * 4 + 12); }
protected:
    void paintEvent(QPaintEvent*) override {
        QPainter painter(this);
        const QSize size = iconSize();
        painter.fillRect(rect(), palette().color(QPalette::Base));
        painter.setPen(palette().color(QPalette::Mid));
        painter.drawRect(rect().adjusted(0, 0, -1, -1));
        if (picture.isNull()) return;
        painter.drawPixmap(QRect(6, 6, size.width() * 4, size.height() * 4), picture);
        painter.drawPixmap(size.width() * 4 + 14, 6 + (size.height() * 3) / 2, picture);
    }
};

class Window : public QDialog {
public:
    explicit Window(QWidget* parent) : QDialog(parent, Qt::Dialog | Qt::WindowTitleHint | Qt::WindowSystemMenuHint | Qt::WindowCloseButtonHint) {
        setObjectName(QStringLiteral("RadonOnly"));
        setProperty("_radon", true);
        setWindowTitle(QStringLiteral("Radon Only"));
        auto* all = new QVBoxLayout(this);
        off_ = new QWidget;
        auto* offRow = new QHBoxLayout(off_);
        offRow->setContentsMargins(0, 0, 0, 0);
        auto* why = new QLabel(QStringLiteral("Studio closed right after its start, so all of this is off."));
        auto* on = new QPushButton(QStringLiteral("Turn on again"));
        offRow->addWidget(why, 1);
        offRow->addWidget(on);
        connect(on, &QPushButton::clicked, this, [this] { leaveSafeMode(); show_(); });
        all->addWidget(off_);
        auto* middle = new QHBoxLayout;
        all->addLayout(middle, 1);
        list_ = new QListWidget;
        list_->setFixedWidth(120);
        middle->addWidget(list_);
        pages_ = new QStackedWidget;
        middle->addWidget(pages_, 1);
        add(QStringLiteral("General"), general());
        add(QStringLiteral("Theme"), theme());
        add(QStringLiteral("Icons"), icons());
        connect(list_, &QListWidget::currentRowChanged, pages_, &QStackedWidget::setCurrentIndex);
        auto* close = new QPushButton(QStringLiteral("Close"));
        close->setDefault(true);
        connect(close, &QPushButton::clicked, this, &QDialog::accept);
        auto* last = new QHBoxLayout;
        last->addStretch(1);
        last->addWidget(close);
        all->addLayout(last);
        resize(640, 520);
    }
    void page(int index) { list_->setCurrentRow(index); }
    void show_() { // what is set now
        busy_ = true;
        off_->setVisible(safeMode());
        pages_->setEnabled(!safeMode());
        const Settings& now = settings();
        if (percent(camera_->value()) != now.camera) camera_->setValue(step(now.camera));
        cameraText_->setText(QStringLiteral("%1%").arg(now.camera));
        cameraReset_->setEnabled(now.camera != 100);
        complete_->setChecked(now.complete);
        lint_->setChecked(now.lint);
        command_->setChecked(now.command);
        const bool themed = !now.theme.isEmpty();
        themes_->setCurrentIndex(qMax(0, themes_->findData(now.theme)));
        colors_->setEnabled(themed);
        colorReset_->setEnabled(themed && !now.colors.isEmpty());
        for (auto one = ownColors_.begin(); one != ownColors_.end(); ++one) {
            one.key()->update();
            one.value()->setVisible(themed && now.colors.contains(one.key()->key()));
        }
        showIcon();
        busy_ = false;
    }

private:
    void add(const QString& name, QWidget* page) {
        auto* item = new QListWidgetItem(name, list_);
        item->setSizeHint(QSize(0, 26));
        page->layout()->setContentsMargins(12, 0, 4, 0);
        pages_->addWidget(page);
    }

    QWidget* general() {
        auto* page = new QWidget;
        auto* all = new QVBoxLayout(page);
        all->addWidget(heading(QStringLiteral("Camera sensitivity")));
        auto* row = new QHBoxLayout;
        camera_ = new QSlider(Qt::Horizontal);
        camera_->setObjectName(QStringLiteral("camera"));
        camera_->setRange(-100, 100);
        cameraText_ = new QLabel;
        cameraText_->setMinimumWidth(40);
        cameraText_->setAlignment(Qt::AlignRight | Qt::AlignVCenter);
        cameraReset_ = new QPushButton(QStringLiteral("Reset"));
        row->addWidget(camera_, 1);
        row->addWidget(cameraText_);
        row->addWidget(cameraReset_);
        all->addLayout(row);
        connect(camera_, &QSlider::valueChanged, this, [this](int value) { if (!busy_) change([=](Settings& now) { now.camera = percent(value); }); });
        connect(cameraReset_, &QPushButton::clicked, this, [this] { camera_->setValue(0); change([](Settings& now) { now.camera = 100; }); });
        all->addSpacing(8);
        all->addWidget(heading(QStringLiteral("Scripts")));
        complete_ = toggle(QStringLiteral("Better auto complete"), all, [](Settings& now, bool on) { now.complete = on; });
        lint_ = toggle(QStringLiteral("Improved code linting"), all, [](Settings& now, bool on) { now.lint = on; });
        command_ = toggle(QStringLiteral("Improved command line"), all, [](Settings& now, bool on) { now.command = on; });
        all->addStretch(1);
        return page;
    }
    QCheckBox* toggle(const QString& text, QBoxLayout* to, const std::function<void(Settings&, bool)>& set) {
        auto* out = new QCheckBox(text);
        to->addWidget(out);
        connect(out, &QCheckBox::toggled, this, [=](bool on) { if (!busy_) change([&](Settings& now) { set(now, on); }); });
        return out;
    }

    QWidget* theme() {
        auto* page = new QWidget;
        auto* all = new QVBoxLayout(page);
        auto* row = new QHBoxLayout;
        themes_ = new QComboBox;
        themes_->setObjectName(QStringLiteral("themes"));
        themes_->addItem(QStringLiteral("Studio's own"), QString());
        for (const QString& one : themeNames()) themes_->addItem(one, one);
        colorReset_ = new QPushButton(QStringLiteral("Reset colors"));
        row->addWidget(themes_, 1);
        row->addWidget(colorReset_);
        all->addLayout(row);
        connect(themes_, static_cast<void (QComboBox::*)(int)>(&QComboBox::activated), this, [this](int index) {
            change([&](Settings& now) { now.theme = themes_->itemData(index).toString(); });
        });
        connect(colorReset_, &QPushButton::clicked, this, [] { change([](Settings& now) { now.colors.clear(); }); });
        colors_ = new QWidget;
        auto* grid = new QGridLayout(colors_);
        grid->setColumnStretch(1, 1);
        grid->setVerticalSpacing(4);
        QString group;
        int line = 0;
        for (const ColorName& one : colorNames()) {
            if (group != latin(one.group)) { group = latin(one.group); grid->addWidget(heading(group), line++, 0, 1, 4); }
            auto* swatch = new Swatch(one);
            swatch->setObjectName(QStringLiteral("color-") + latin(one.key));
            auto* reset = new QToolButton;
            reset->setText(QStringLiteral("Reset"));
            reset->setAutoRaise(true);
            const QString key = latin(one.key);
            connect(reset, &QToolButton::clicked, this, [key] { change([&](Settings& now) { now.colors.remove(key); }); });
            grid->addWidget(new QLabel(latin(one.label)), line, 0);
            grid->addWidget(swatch, line, 2);
            grid->addWidget(reset, line, 3);
            grid->setRowMinimumHeight(line++, 22);
            ownColors_.insert(swatch, reset);
        }
        grid->setColumnMinimumWidth(3, 48);
        auto* scroll = new QScrollArea;
        scroll->setWidget(colors_);
        scroll->setWidgetResizable(true);
        scroll->setFrameShape(QFrame::NoFrame);
        all->addWidget(scroll, 1);
        return page;
    }

    QWidget* icons() {
        auto* page = new QWidget;
        auto* all = new QHBoxLayout(page);
        auto* left = new QVBoxLayout;
        search_ = new QLineEdit;
        search_->setPlaceholderText(QStringLiteral("Search"));
        kinds_ = new QListWidget;
        kinds_->setObjectName(QStringLiteral("kinds"));
        kinds_->setIconSize(iconSize());
        for (const QString& one : iconClasses()) new QListWidgetItem(one, kinds_);
        left->addWidget(search_);
        left->addWidget(kinds_, 1);
        all->addLayout(left, 1);
        auto* right = new QVBoxLayout;
        kindName_ = heading(QString());
        right->addWidget(kindName_);
        right->addWidget(new QLabel(QStringLiteral("Studio's icon")));
        right->addWidget(before_ = new Preview);
        right->addSpacing(6);
        right->addWidget(new QLabel(QStringLiteral("Your icon")));
        right->addWidget(after_ = new Preview);
        right->addWidget(new QLabel(QStringLiteral("%1 x %2 pixels").arg(iconSize().width()).arg(iconSize().height())));
        right->addSpacing(6);
        choose_ = new QPushButton(QStringLiteral("Choose picture..."));
        iconReset_ = new QPushButton(QStringLiteral("Reset"));
        iconResetAll_ = new QPushButton(QStringLiteral("Reset all"));
        problem_ = new QLabel;
        problem_->setWordWrap(true);
        for (QWidget* one : {static_cast<QWidget*>(choose_), static_cast<QWidget*>(iconReset_), static_cast<QWidget*>(iconResetAll_), static_cast<QWidget*>(problem_)}) right->addWidget(one);
        right->addStretch(1);
        all->addLayout(right);
        connect(search_, &QLineEdit::textChanged, this, [this](const QString& text) {
            for (int i = 0; i < kinds_->count(); ++i) kinds_->item(i)->setHidden(!kinds_->item(i)->text().contains(text.trimmed(), Qt::CaseInsensitive));
        });
        connect(kinds_, &QListWidget::currentRowChanged, this, [this] { problem_->clear(); showIcon(); });
        connect(choose_, &QPushButton::clicked, this, [this] {
            const QString file = QFileDialog::getOpenFileName(this, kind(), QString(), pictureFilter());
            if (!file.isEmpty()) problem_->setText(setOwnIcon(kind(), file));
        });
        connect(iconReset_, &QPushButton::clicked, this, [this] { resetIcon(kind()); });
        connect(iconResetAll_, &QPushButton::clicked, this, [] { resetIcon(QString()); });
        kinds_->setCurrentRow(qMax(0, iconClasses().indexOf(QStringLiteral("Part"))));
        return page;
    }
    QString kind() const { return kinds_->currentItem() ? kinds_->currentItem()->text() : QString(); }
    void showIcon() {
        const QString now = kind();
        const QPixmap own = ownIcon(now);
        kindName_->setText(now);
        before_->picture = QPixmap::fromImage(studioIcon(now));
        after_->picture = own;
        before_->update();
        after_->update();
        choose_->setEnabled(!now.isEmpty());
        iconReset_->setEnabled(!own.isNull());
        iconResetAll_->setEnabled(!settings().icons.isEmpty());
        for (int i = 0; i < kinds_->count(); ++i) {
            QListWidgetItem* row = kinds_->item(i);
            const QString file = settings().icons.value(row->text());
            if (!row->icon().isNull() && row->data(Qt::UserRole).toString() == file && row->text() != now) continue;
            const QPixmap picture = ownIcon(row->text());
            row->setIcon(QIcon(picture.isNull() ? QPixmap::fromImage(studioIcon(row->text())) : picture));
            row->setData(Qt::UserRole, file);
        }
    }

    bool busy_ = false;
    QWidget* off_;
    QListWidget* list_;
    QStackedWidget* pages_;
    QSlider* camera_;
    QLabel* cameraText_;
    QPushButton* cameraReset_;
    QCheckBox *complete_, *lint_, *command_;
    QComboBox* themes_;
    QPushButton* colorReset_;
    QWidget* colors_;
    QHash<Swatch*, QToolButton*> ownColors_;
    QLineEdit* search_;
    QListWidget* kinds_;
    QLabel *kindName_, *problem_;
    Preview *before_, *after_;
    QPushButton *choose_, *iconReset_, *iconResetAll_;
};

QPointer<Window> gWindow;
QPointer<QAction> gMenu, gButton;

// Studio greys out what is on the Plugins tab while a script is open, and
// afterwards wakes only the buttons that it knows.
void opensWindow(QAction* action) {
    QObject::connect(action, &QAction::triggered, [] { openWindow(); });
    QObject::connect(action, &QAction::changed, action, [action] { if (!action->isEnabled()) action->setEnabled(true); });
}

void placeActions() {
    QWidget* main = mainWindow();
    if (!main) return;
    // File: below "Settings..."
    if (!gMenu) {
        if (auto* studios = main->findChild<QAction*>(QStringLiteral("settingsAction"))) {
            gMenu = new QAction(QStringLiteral("Radon Only..."), main);
            gMenu->setObjectName(QStringLiteral("radonOnlyAction"));
            opensWindow(gMenu);
            for (QWidget* one : studios->associatedWidgets()) {
                const QList<QAction*> all = one->actions();
                one->insertAction(all.value(all.indexOf(studios) + 1), gMenu);
            }
        }
    }
    // The ribbon: beside the buttons of our plugin, once it has made them, and
    // again when they were made anew.
    if (!gButton || gButton->associatedWidgets().isEmpty()) {
        for (QAction* one : main->findChildren<QAction*>()) {
            if (one->text() != QLatin1String("SpecialService")) continue;
            for (QWidget* group : one->associatedWidgets()) {
                if (!isClass(group, "Qtitan::RibbonGroup")) continue;
                if (!gButton) {
                    gButton = new QAction(sliders(QColor(128, 128, 128), QColor(155, 89, 220)), QStringLiteral("Radon Only"), main);
                    gButton->setObjectName(QStringLiteral("radonOnlyButton"));
                    gButton->setToolTip(QStringLiteral("Camera, scripts, theme and icons"));
                    opensWindow(gButton);
                }
                group->addAction(gButton);
                return;
            }
        }
    }
}

} // namespace

void openWindow(int page) {
    guarded("window", [=] {
        if (!gWindow) {
            gWindow = new Window(mainWindow());
            onChange([] { if (gWindow) gWindow->show_(); });
        }
        gWindow->show_();
        gWindow->page(page);
        gWindow->show();
        gWindow->raise();
        gWindow->activateWindow();
    });
}

void startWindow() {
    placeActions();
    // Plugins load with a place, a while after the window.
    auto* timer = new QTimer(qApp);
    QObject::connect(timer, &QTimer::timeout, [] { if (!gMenu || !gButton || gButton->associatedWidgets().isEmpty()) guarded("window", placeActions); });
    timer->start(1500);
}
