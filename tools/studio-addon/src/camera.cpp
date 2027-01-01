#include "camera.h"
#include "common.h"
#include "hook.h"
#include "settings.h"

namespace {

// While it turns, Studio takes the distance to where the pointer was and puts
// the pointer back there. Where it puts it is the start of the next distance.
typedef void(__cdecl* SetPos)(const QPoint&);
SetPos gSetPos;
QPoint gPut;
bool gWasPut;
void __cdecl setPos(const QPoint& at) {
    gPut = at;
    gWasPut = true;
    gSetPos(at);
}

bool on() { return settings().camera != 100 && !safeMode() && !broken("camera"); }

class View : public QObject {
public:
    explicit View(QWidget* view) : QObject(view), view_(view) { view->installEventFilter(this); }
    bool eventFilter(QObject*, QEvent* event) override {
        if (sending_) return false;
        if (event->type() == QEvent::MouseButtonPress) {
            real_ = told_ = static_cast<QMouseEvent*>(event)->pos();
            rest_ = QPointF();
            return false;
        }
        if (event->type() != QEvent::MouseMove || !on()) return false;
        auto* move = static_cast<QMouseEvent*>(event);
        if (!(move->buttons() & (Qt::RightButton | Qt::MiddleButton))) return false;
        bool sent = false;
        sending_ = true;
        guarded("camera", [&] { sent = true; turn(*move); });
        sending_ = false;
        return sent;
    }

private:
    void turn(const QMouseEvent& move) {
        const QPointF way = QPointF(move.pos() - real_) * (settings().camera / 100.0) + rest_;
        const QPoint step(int(way.x()), int(way.y()));
        rest_ = way - step;
        real_ = move.pos();
        if (step.isNull()) return;
        told_ += step;
        gWasPut = false;
        QMouseEvent scaled(QEvent::MouseMove, told_, view_->mapToGlobal(told_), move.button(), move.buttons(), move.modifiers());
        QApplication::sendEvent(view_, &scaled);
        if (gWasPut) real_ = told_ = view_->mapFromGlobal(gPut);
    }
    QWidget* const view_;
    QPoint real_, told_; // where the pointer is, and where Studio thinks it is
    QPointF rest_;
    bool sending_ = false;
};

void take(QWidget* widget) {
    if (isClass(widget, "QOgreWidget") && !widget->property("_radonCamera").toBool()) {
        widget->setProperty("_radonCamera", true);
        new View(widget);
    }
}

} // namespace

void startCamera() {
    onChange([] {
        static bool watching = false;
        if (watching || !on()) return;
        watching = true;
        gSetPos = reinterpret_cast<SetPos>(replaceImport(nullptr, "?setPos@QCursor@@SAXABVQPoint@@@Z", reinterpret_cast<void*>(setPos)));
        if (!gSetPos) { logLine(QStringLiteral("this Studio moves the pointer in another way: the camera stays as it is")); return; }
        onShow("camera", take);
    });
}
