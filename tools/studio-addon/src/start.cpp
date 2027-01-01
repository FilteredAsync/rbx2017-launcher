#include "assist.h"
#include "camera.h"
#include "marks.h"
#include "rows.h"
#include "settings.h"
#include "theme.h"
#include "trust.h"
#include "window.h"

#include <windows.h>

// Overrides that the headers have and Studio's Qt does not: what they override.
#pragma comment(linker, "/alternatename:?setSelectionModel@QListWidget@@UAEXPAVQItemSelectionModel@@@Z=?setSelectionModel@QAbstractItemView@@UAEXPAVQItemSelectionModel@@@Z")
#pragma comment(linker, "/alternatename:?eventFilter@QAbstractItemView@@MAE_NPAVQObject@@PAVQEvent@@@Z=?eventFilter@QObject@@UAE_NPAV1@PAVQEvent@@@Z")
#pragma comment(linker, "/alternatename:?verticalScrollbarValueChanged@QTreeView@@MAEXH@Z=?verticalScrollbarValueChanged@QAbstractItemView@@MAEXH@Z")
#pragma comment(linker, "/alternatename:?hitButton@QPushButton@@MBE_NABVQPoint@@@Z=?hitButton@QAbstractButton@@MBE_NABVQPoint@@@Z")

static QMutex gLogMutex;
static QSet<QByteArray> gBroken;

QString dataFolder() {
    static const QString folder = [] {
        const wchar_t* local = _wgetenv(L"LOCALAPPDATA");
        return (local && *local ? QDir::fromNativeSeparators(QString::fromWCharArray(local)) : QDir::homePath() + QStringLiteral("/AppData/Local"))
            + QLatin1Char('/') + QCoreApplication::organizationName() + QStringLiteral("/Radon");
    }();
    return folder;
}

void logLine(const QString& text) {
    QMutexLocker lock(&gLogMutex);
    QFile file(dataFolder() + QStringLiteral("/studio.log"));
    if (!file.open(QIODevice::WriteOnly | (file.size() > 200000 ? QIODevice::Truncate : QIODevice::Append))) return;
    file.write((QDateTime::currentDateTime().toString(QStringLiteral("yyyy-MM-dd hh:mm:ss ")) + text + QLatin1Char('\n')).toUtf8());
}

QStringList pieces(const QString& text, QChar between) {
    QStringList out;
    int from = 0;
    for (int at; (at = text.indexOf(between, from)) >= 0; from = at + 1) out << text.mid(from, at - from);
    return out << text.mid(from);
}

bool broken(const char* part) { return gBroken.contains(part); }

static DWORD gFault;
static void* gFaultAt;
static int noteFault(EXCEPTION_POINTERS* info) {
    gFault = info->ExceptionRecord->ExceptionCode;
    gFaultAt = info->ExceptionRecord->ExceptionAddress;
    // C++ exceptions and faults both end here; a debugger's do not.
    return gFault == EXCEPTION_BREAKPOINT || gFault == EXCEPTION_SINGLE_STEP ? EXCEPTION_CONTINUE_SEARCH : EXCEPTION_EXECUTE_HANDLER;
}
static bool guardedRun(const std::function<void()>* work) {
    __try {
        (*work)();
        return true;
    } __except (noteFault(GetExceptionInformation())) {
        return false;
    }
}

bool guarded(const char* part, const std::function<void()>& work) {
    if (guardedRun(&work)) return true;
    HMODULE module = nullptr;
    wchar_t name[MAX_PATH] = L"?";
    GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, static_cast<LPCWSTR>(gFaultAt), &module);
    if (module) GetModuleFileNameW(module, name, MAX_PATH);
    logLine(QStringLiteral("%1 is off until Studio starts again: fault %2 in %3+%4").arg(latin(part)).arg(gFault, 0, 16)
        .arg(QFileInfo(QString::fromWCharArray(name)).fileName()).arg(quintptr(gFaultAt) - quintptr(module), 0, 16));
    gBroken.insert(part);
    return false;
}

bool isClass(const QObject* object, const char* name) {
    for (const QMetaObject* meta = object ? object->metaObject() : nullptr; meta; meta = meta->superClass())
        if (!qstrcmp(meta->className(), name)) return true;
    return false;
}

QWidget* mainWindow() {
    static QPointer<QWidget> window;
    if (!window) {
        for (QWidget* one : QApplication::topLevelWidgets())
            if (isClass(one, "RobloxMainWindow")) window = one;
    }
    return window;
}

namespace {
struct Shown : QObject {
    QVector<QPair<QByteArray, std::function<void(QWidget*)>>> all;
    bool eventFilter(QObject* object, QEvent* event) override {
        if (event->type() != QEvent::Show || !object->isWidgetType()) return false;
        for (const auto& one : all) if (!broken(one.first)) guarded(one.first, [&] { one.second(static_cast<QWidget*>(object)); });
        return false;
    }
};
} // namespace
void onShow(const char* part, const std::function<void(QWidget*)>& work) {
    static Shown* shown = nullptr;
    if (!shown) qApp->installEventFilter(shown = new Shown);
    shown->all.append({QByteArray(part), work});
    for (QWidget* one : QApplication::allWidgets()) if (!broken(part)) guarded(part, [&] { work(one); });
}

static void startParts() {
    loadSettings();
    guarded("theme", startTheme);
    guarded("rows", [] { onChange([] { if (!settings().icons.isEmpty()) updateRows(); }); });
    guarded("window", startWindow);
    guarded("camera", startCamera);
    guarded("assist", startAssist);
    guarded("marks", startMarks);
}

// Studio builds its window while the splash is there; it is whole once it shows.
static void waitForWindow() {
    if (mainWindow() && mainWindow()->isVisible()) startParts();
    else later(30, qApp, waitForWindow);
}

void startAddon() {
    if (!qEnvironmentVariableIsEmpty("RADON_STUDIO_OFF") || QFile::exists(dataFolder() + QStringLiteral("/off"))) return;
    QDir().mkpath(dataFolder());
    logLine(QStringLiteral("started with Qt %1").arg(latin(qVersion())));
    guarded("translate", startTrust);
    waitForWindow();
#ifdef RADON_TESTS
    startTests();
#endif
}
