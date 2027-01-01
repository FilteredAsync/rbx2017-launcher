// The little pictures of the classes in the Explorer, and the maker's own ones.
#pragma once

#include "common.h"

QStringList iconClasses();                 // every class that has a picture, sorted
QImage studioIcon(const QString& kind);    // Studio's own
QSize iconSize();                          // of all of them
QPixmap ownIcon(const QString& kind);      // null: the maker has not changed it
QString setOwnIcon(const QString& kind, const QString& file); // empty, or why it does not work
void resetIcon(const QString& kind);       // empty: all of them
QString pictureFilter();                   // for the window that asks for a file
