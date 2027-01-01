#include "settings.h"

static Settings gSettings;
static QList<std::function<void()>> gListeners;
static bool gSafe, gDirty;

static QString settingsFile() { return dataFolder() + QStringLiteral("/studio.json"); }
static QString markerFile() { return dataFolder() + QStringLiteral("/starting"); }

QByteArray Settings::toJson() const {
    QJsonObject own, pictures;
    for (auto one = colors.begin(); one != colors.end(); ++one) own.insert(one.key(), one.value());
    for (auto one = icons.begin(); one != icons.end(); ++one) pictures.insert(one.key(), one.value());
    QJsonObject all;
    all.insert(QStringLiteral("version"), 1);
    all.insert(QStringLiteral("camera"), camera);
    all.insert(QStringLiteral("complete"), complete);
    all.insert(QStringLiteral("lint"), lint);
    all.insert(QStringLiteral("command"), command);
    all.insert(QStringLiteral("theme"), theme);
    all.insert(QStringLiteral("colors"), own);
    all.insert(QStringLiteral("icons"), pictures);
    all.insert(QStringLiteral("history"), QJsonArray::fromStringList(history));
    return QJsonDocument(all).toJson();
}

Settings Settings::fromJson(const QByteArray& json) {
    Settings out;
    const QJsonObject all = QJsonDocument::fromJson(json).object();
    out.camera = qBound(20, all.value(QStringLiteral("camera")).toInt(100), 500);
    out.complete = all.value(QStringLiteral("complete")).toBool();
    out.lint = all.value(QStringLiteral("lint")).toBool();
    out.command = all.value(QStringLiteral("command")).toBool();
    out.theme = all.value(QStringLiteral("theme")).toString(QString()).left(40);
    const QJsonObject own = all.value(QStringLiteral("colors")).toObject(), pictures = all.value(QStringLiteral("icons")).toObject();
    for (auto one = own.begin(); one != own.end(); ++one)
        if (QColor(one.value().toString(QString())).isValid()) out.colors.insert(one.key(), QColor(one.value().toString(QString())).name());
    for (auto one = pictures.begin(); one != pictures.end(); ++one) {
        const QString file = one.value().toString(QString()); // a plain name: nothing outside our folder
        if (!file.isEmpty() && QFileInfo(file).fileName() == file) out.icons.insert(one.key(), file);
    }
    for (const QJsonValue& line : all.value(QStringLiteral("history")).toArray())
        if (line.isString() && out.history.size() < 200) out.history << line.toString(QString());
    return out;
}

const Settings& settings() { return gSettings; }

void change(const std::function<void(Settings&)>& edit) {
    edit(gSettings);
    if (!gDirty) {
        gDirty = true;
        later(400, qApp, [] { saveSettings(); });
    }
    for (const auto& one : gListeners) one();
}

void onChange(const std::function<void()>& work) {
    gListeners << work;
    work();
}

void saveSettings() {
    if (!gDirty) return;
    gDirty = false;
    QSaveFile file(settingsFile());
    if (!file.open(QIODevice::WriteOnly) || file.write(gSettings.toJson()) < 0 || !file.commit()) logLine(QStringLiteral("could not save studio.json: ") + file.errorString());
}

static int unfinishedStarts() {
    QFile file(markerFile());
    return file.open(QIODevice::ReadOnly) ? qMax(1, file.readAll().trimmed().toInt()) : 0;
}
static void noteStarts(int count) {
    QFile file(markerFile());
    if (file.open(QIODevice::WriteOnly | QIODevice::Truncate)) file.write(QByteArray::number(count));
}

bool safeMode() { return gSafe; }
void leaveSafeMode() {
    gSafe = false;
    QFile::remove(markerFile());
    for (const auto& one : gListeners) one();
}

void loadSettings() {
    QFile file(settingsFile());
    if (file.open(QIODevice::ReadOnly)) gSettings = Settings::fromJson(file.readAll());
    const int before = unfinishedStarts();
    gSafe = before >= 2;
    if (gSafe) {
        logLine(QStringLiteral("Studio closed %1 times right after its start: everything is off").arg(before));
    } else {
        noteStarts(before + 1);
        later(20000, qApp, [] { if (!gSafe) QFile::remove(markerFile()); });
    }
    QObject::connect(qApp, &QCoreApplication::aboutToQuit, [] {
        saveSettings();
        if (!gSafe) QFile::remove(markerFile());
    });
}
