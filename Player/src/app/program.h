// The program's life: one at a time, with the launcher's window or without
// one, links, the question when a game still runs, and its end.
#pragma once
#include "app/launcher.h"

namespace program {
int main(const vector<string>& words);
extern Fn started;       // for the test build
void showWindow();       // made on first need, or brought to the front
bool alone();            // installed without the launcher's window, and none is open
void quitWhenDone();     // without a window: ends once nothing is left to do
void startAgain(const string& open); // from the beginning, on this page of Settings
void gameFilesChanged(); // the fonts come with them
void page(const string& path);       // of the website, in the browser
void say(const string& title, const string& text); // a message of the system's, without a window to show it in
}
