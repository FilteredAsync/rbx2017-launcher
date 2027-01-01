// The look of Studio: ready themes, the maker's own colors, and what paints with them.
#pragma once

#include "common.h"

struct ColorName { const char* key; const char* label; const char* group; };
const QVector<ColorName>& colorNames(); // everything that can be changed, in the order of the window
QStringList themeNames();
bool themeOn();
bool themeDark();
QColor themeColor(const char* key);                       // of the theme that is on
QColor presetColor(const QString& theme, const QString& key); // without the maker's own colors
QColor blend(const QColor& from, const QColor& to, double part);
QString themeSheet(const QString& sheet);                   // with <name> and <name1:name2:percent> filled in
QColor adapted(const QColor& studios); // what a color of Studio's own light look becomes

void startTheme();
