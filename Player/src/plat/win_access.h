// What screen readers and other help programs learn about our windows (UI Automation).
#pragma once
#include "plat/win.h"
#include "ui/doc.h"

namespace access {
LRESULT answer(HWND w, Document* d, WPARAM a, LPARAM b); // to WM_GETOBJECT; the first one loads the rest
void gone(HWND w);
}
