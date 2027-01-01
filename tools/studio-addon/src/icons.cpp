#include "icons.h"
#include "settings.h"

// Studio keeps all of them in one strip; ReflectionMetadata.xml beside it says
// which place in it a class has.
static const QImage& strip() {
    static const QImage picture = QImage(QStringLiteral(":/images/ClassImages.PNG")).convertToFormat(QImage::Format_ARGB32);
    return picture;
}
static const QMap<QString, int>& places() {
    static const QMap<QString, int> all = [] {
        QMap<QString, int> out;
        QFile file(QCoreApplication::applicationDirPath() + QStringLiteral("/ReflectionMetadata.xml"));
        if (!file.open(QIODevice::ReadOnly)) return out;
        const QString text = QString::fromUtf8(file.readAll());
        // The first index after a class and before the next Item is its own.
        static const QRegularExpression one(QStringLiteral("<Item class=\"ReflectionMetadataClass\">\\s*<Properties>(.*?)</Properties>"), QRegularExpression::DotMatchesEverythingOption);
        static const QRegularExpression name(QStringLiteral("<string name=\"Name\">(\\w+)</string>")), index(QStringLiteral("<string name=\"ExplorerImageIndex\">\\s*(\\d+)\\s*</string>"));
        for (auto found = one.globalMatch(text); found.hasNext();) {
            const QString body = found.next().captured(1);
            const auto a = name.match(body), b = index.match(body);
            if (a.hasMatch() && b.hasMatch() && (b.captured(1).toInt() + 1) * iconSize().width() <= strip().width()) out.insert(a.captured(1), b.captured(1).toInt());
        }
        return out;
    }();
    return all;
}

QSize iconSize() { return strip().isNull() ? QSize(16, 16) : QSize(strip().height(), strip().height()); }
QStringList iconClasses() { return places().keys(); }
QImage studioIcon(const QString& kind) { return places().contains(kind) ? strip().copy(places().value(kind) * iconSize().width(), 0, iconSize().width(), iconSize().height()) : QImage(); }

static QHash<QString, QPixmap> gOwn; // class -> picture, of the files read so far
static QString folder() { return dataFolder() + QStringLiteral("/icons"); }

QPixmap ownIcon(const QString& kind) {
    const QString file = settings().icons.value(kind);
    if (file.isEmpty() || safeMode()) return QPixmap();
    const auto found = gOwn.constFind(kind);
    if (found != gOwn.constEnd()) return *found;
    QImage picture(folder() + QLatin1Char('/') + file);
    if (!picture.isNull() && picture.size() != iconSize()) picture = picture.scaled(iconSize(), Qt::KeepAspectRatio, Qt::SmoothTransformation);
    return gOwn[kind] = QPixmap::fromImage(picture);
}

// Any size becomes that of Studio's own picture: whole, in the middle.
static QImage fitted(QImage picture) {
    const QSize size = iconSize();
    picture = picture.convertToFormat(QImage::Format_ARGB32_Premultiplied);
    // Halved until it is near, so that thin lines of a big picture survive.
    while (picture.width() >= size.width() * 4 && picture.height() >= size.height() * 4)
        picture = picture.scaled((picture.width() + 1) / 2, (picture.height() + 1) / 2, Qt::IgnoreAspectRatio, Qt::SmoothTransformation);
    if (picture.width() > size.width() || picture.height() > size.height()) picture = picture.scaled(size, Qt::KeepAspectRatio, Qt::SmoothTransformation);
    QImage out(size, QImage::Format_ARGB32_Premultiplied);
    out.fill(Qt::transparent);
    QPainter painter(&out);
    painter.drawImage((size.width() - picture.width()) / 2, (size.height() - picture.height()) / 2, picture);
    painter.end();
    return out;
}

QString setOwnIcon(const QString& kind, const QString& path) {
    if (QFileInfo(path).size() > 32 * 1024 * 1024) return QStringLiteral("That file is too big.");
    QImageReader reader(path);
    reader.setDecideFormatFromContent(true);
    const QSize size = reader.size();
    if (size.isValid() && (size.width() > 8192 || size.height() > 8192)) return QStringLiteral("That picture is too big.");
    const QImage picture = reader.read();
    if (picture.isNull()) return QStringLiteral("That file is not a picture Studio can read.");
    QDir().mkpath(folder());
    const QString file = kind + QStringLiteral(".png");
    if (!fitted(picture).save(folder() + QLatin1Char('/') + file, "PNG")) return QStringLiteral("The icon could not be saved.");
    gOwn.remove(kind);
    change([&](Settings& all) { all.icons.insert(kind, file); });
    return QString();
}

void resetIcon(const QString& kind) {
    const QStringList kinds = kind.isEmpty() ? settings().icons.keys() : QStringList(kind);
    for (const QString& one : kinds) {
        const QString file = settings().icons.value(one);
        if (!file.isEmpty()) QFile::remove(folder() + QLatin1Char('/') + file);
        gOwn.remove(one);
    }
    change([&](Settings& all) { for (const QString& one : kinds) all.icons.remove(one); });
}

QString pictureFilter() {
    QString all;
    for (const QByteArray& one : QImageReader::supportedImageFormats()) all += QStringLiteral(" *.") + QString::fromLatin1(one);
    return QStringLiteral("Pictures (") + all.trimmed() + QLatin1Char(')');
}
