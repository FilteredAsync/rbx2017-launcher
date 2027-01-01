// Settings: a menu down the left, one panel at a time. Every file of settings
// pages puts its panels in with settingsPanel().
#pragma once
#include "pages/core.h"

struct PanelWant { std::function<bool()> when; std::function<void(const Json& params)> show; }; // when: false hides it from the menu
N settingsPanel(const string& key, const string& label, PanelWant want = {}); // made once: what was typed in it stays
bool settingsShows(const string& key);
void showSettings(const Json& params = Json::object()); // the page again
N settingsPart(Node* panel, const string& title, N head = N()); // a title over a card -> the card
N settingLine(Node* box, const string& name, N value, N action); // its name, its value and what can be done about it -> the row
N greyText(const string& text);
N statusText(const string& id, const char* tag = "span");
N segments(const string& label, const vector<std::pair<string, string>>& picks, std::function<void(const string&)> pick); // buttons of which one is on
void pressed(Node* segments, const string& key);
N slider(double min, double max, double step, const string& label, std::function<void(double)> change); // while it moves, ten times a second at most
extern N themePanel, generalPanel, storagePanel;
