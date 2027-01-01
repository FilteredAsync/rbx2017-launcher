// Radon without the launcher's window: Radon Player opens the website, Radon
// Studio opens Studio, and what a player still needs of the settings is in a
// small window of its own.
#pragma once
#include "app/launcher.h"

namespace alone {
void settings();
void closeSettings();
bool busy();   // its window is open
}
