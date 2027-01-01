// What every part of radonstudio.dll shares.
#pragma once

#include <QtCore/QtCore>
#include <QtGui/QFontDatabase>
#include <QtGui/QImageIOHandler>
#include <QtGui/QImageReader>
#include <QtGui/QPainter>
#include <QtGui/QPixmap>
#include <QtGui/QPixmapCache>
#include <QtGui/QScreen>
#include <QtGui/QTextBlock>
#include <QtGui/QSyntaxHighlighter>
#include <QtGui/QTextDocument>
#include <QtGui/QTextLayout>
#include <QtGui/QtEvents>
#include <QtWidgets/QAction>
#include <QtWidgets/QApplication>
#include <QtWidgets/QCheckBox>
#include <QtWidgets/QColorDialog>
#include <QtWidgets/QComboBox>
#include <QtWidgets/QCompleter>
#include <QtWidgets/QDesktopWidget>
#include <QtWidgets/QDialog>
#include <QtWidgets/QFileDialog>
#include <QtWidgets/QGridLayout>
#include <QtWidgets/QHeaderView>
#include <QtWidgets/QLabel>
#include <QtWidgets/QLayout>
#include <QtWidgets/QLineEdit>
#include <QtWidgets/QListWidget>
#include <QtWidgets/QMainWindow>
#include <QtWidgets/QMenu>
#include <QtWidgets/QPlainTextEdit>
#include <QtWidgets/QPushButton>
#include <QtWidgets/QScrollArea>
#include <QtWidgets/QScrollBar>
#include <QtWidgets/QSlider>
#include <QtWidgets/QStackedWidget>
#include <QtWidgets/QStatusBar>
#include <QtWidgets/QStyle>
#include <QtWidgets/QStyledItemDelegate>
#include <QtWidgets/QStyleOption>
#include <QtWidgets/QTabWidget>
#include <QtWidgets/QToolBar>
#include <QtWidgets/QToolButton>
#include <QtWidgets/QToolTip>
#include <QtWidgets/QTreeWidget>

#include <functional>

// The headers may be of a later Qt 5 than Studio's 5.6.1: what that lacks does
// not link. These stand in for the ones that would be missed most.
inline QString latin(const char* text) { return QString::fromLatin1(text); }
inline void later(int milliseconds, QObject* context, const std::function<void()>& work) {
    auto* timer = new QTimer(context);
    timer->setSingleShot(true);
    QObject::connect(timer, &QTimer::timeout, context, [=] { timer->deleteLater(); work(); });
    timer->start(milliseconds);
}
QStringList pieces(const QString& text, QChar between);

void logLine(const QString& text);

// Runs something of ours. A fault in it (memory of Studio's that is not as
// expected) is logged and switches off what `part` names, instead of closing Studio.
bool guarded(const char* part, const std::function<void()>& work);
bool broken(const char* part);

QString dataFolder(); // AppData/Local/<Studio's name>/Radon
QWidget* mainWindow();
bool isClass(const QObject* object, const char* name); // that class or one made from it
// work(widget) for every widget there is, and from now on for each that shows.
void onShow(const char* part, const std::function<void(QWidget*)>& work);

#ifdef RADON_TESTS
void startTests();
#endif
