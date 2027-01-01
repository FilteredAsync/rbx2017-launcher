#include "scripts.h"

static const unsigned char kNames2017[] = {
#include "names-2017.inc"
};
static const unsigned char kNamesNewer[] = {
#include "names-newer.inc"
};

const lua::Names* scriptNames() {
    static const lua::Names* names = []() -> const lua::Names* {
        const QString here = QCoreApplication::applicationDirPath();
        for (const char* place : {"/apidump.txt", "/../Client/apidump.txt", "/../Server/apidump.txt"}) {
            QFile file(here + latin(place));
            if (!file.open(QIODevice::ReadOnly)) continue;
            const QByteArray text = file.readAll();
            auto* out = new lua::Names;
            out->addDump(std::string(text.constData(), size_t(text.size())));
            if (out->classes.size() < 100) { delete out; continue; }
            out->addNames(std::string(reinterpret_cast<const char*>(kNames2017), sizeof kNames2017), false);
            out->addNames(std::string(reinterpret_cast<const char*>(kNamesNewer), sizeof kNamesNewer), true);
            QFile about(here + QStringLiteral("/ReflectionMetadata.xml"));
            if (about.open(QIODevice::ReadOnly)) { const QByteArray xml = about.readAll(); out->addSummaries(std::string(xml.constData(), size_t(xml.size()))); }
            out->finish();
            return out;
        }
        logLine(QStringLiteral("no apidump.txt: completion and checks stay off"));
        return nullptr;
    }();
    return names;
}

static std::string plain(const QString& text) { const QByteArray bytes = text.toUtf8(); return std::string(bytes.constData(), size_t(bytes.size())); }

lua::Place::Node OpenPlace::root() {
    if (!asked_) { asked_ = true; root_ = placeRoot(); }
    return root_;
}
std::string OpenPlace::name(Node node) {
    const auto found = names_.constFind(node);
    return found != names_.constEnd() ? *found : names_[node] = plain(nodeName(node));
}
std::string OpenPlace::kind(Node node) {
    const auto found = kinds_.constFind(node);
    return found != kinds_.constEnd() ? *found : kinds_[node] = plain(nodeClass(node));
}
std::vector<lua::Place::Node> OpenPlace::children(Node node) {
    const auto found = children_.constFind(node);
    if (found != children_.constEnd()) return *found;
    const QVector<::Node> all = nodeChildren(node);
    return children_[node] = std::vector<Node>(all.begin(), all.end());
}
bool OpenPlace::source(Node node, lua::Text* text) {
    QString source;
    if (!nodeSource(node, &source)) return false;
    *text = luaText(source);
    return true;
}

QList<QPlainTextEdit*> scriptEditors() {
    QList<QPlainTextEdit*> out;
    for (QWidget* one : QApplication::allWidgets()) if (isClass(one, "ScriptTextEditor") && isClass(one, "QPlainTextEdit")) out << static_cast<QPlainTextEdit*>(one);
    return out;
}
