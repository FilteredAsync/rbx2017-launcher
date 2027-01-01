// How Studio loads this: it lies in Plugins/Qt5/imageformats, where Qt looks
// for picture formats, and is asked for one when Studio loads its first
// picture. It knows none; it only uses the moment to start.
#include "common.h"

#include <windows.h>

#pragma section(".qtmetad", read, shared)
__declspec(allocate(".qtmetad")) static const unsigned char kMetadata[] = {
#include "metadata.inc"
};

void startAddon();

namespace {

class Plugin : public QImageIOPlugin {
public:
    Capabilities capabilities(QIODevice*, const QByteArray&) const override { return Capabilities(); }
    QImageIOHandler* create(QIODevice*, const QByteArray&) const override { return nullptr; }
};

// Pictures are also loaded by other threads: the start waits for the main one.
class Starter : public QObject {
public:
    bool event(QEvent* event) override {
        if (event->type() != QEvent::User) return QObject::event(event);
        startAddon();
        deleteLater();
        return true;
    }
};

void start() {
    static QBasicAtomicInt done = Q_BASIC_ATOMIC_INITIALIZER(0);
    if (!qApp || !done.testAndSetOrdered(0, 1)) return;
    auto* starter = new Starter;
    starter->moveToThread(qApp->thread());
    QCoreApplication::postEvent(starter, new QEvent(QEvent::User), Qt::HighEventPriority);
}

} // namespace

extern "C" __declspec(dllexport) const char* qt_plugin_query_metadata() { return reinterpret_cast<const char*>(kMetadata); }

extern "C" __declspec(dllexport) QObject* qt_plugin_instance() {
    static QPointer<QObject> instance;
    if (!instance) instance = new Plugin;
    start();
    return instance;
}
