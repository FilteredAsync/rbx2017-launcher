// What the rows of Studio's Explorer and Properties look like: the colors of a
// theme of ours, and the maker's own icons.
#pragma once

#include "common.h"

bool startRows();  // false: Studio draws its rows in another way than expected
void updateRows(); // draw them again
QPixmap tinted(const QPixmap& picture, const QColor& color); // the same shape in one color
