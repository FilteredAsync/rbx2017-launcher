// What the "Radon Only" window sets, kept in <dataFolder>/studio.json.
#pragma once

#include "common.h"

struct Settings {
    int camera = 100; // percent of Studio's own speed
    bool complete = false, lint = false, command = false;
    QString theme;                  // name of a ready theme, empty: Studio's own look
    QMap<QString, QString> colors;  // own colors on top of it: key -> #rrggbb
    QMap<QString, QString> icons;   // class -> PNG in <dataFolder>/icons
    QStringList history;            // the command bar's, oldest first

    QByteArray toJson() const;
    static Settings fromJson(const QByteArray& json); // values that make no sense are left at their default
};

const Settings& settings();
void change(const std::function<void(Settings&)>& edit); // saves (a moment later) and tells everybody
void onChange(const std::function<void()>& work);        // also runs work now
void loadSettings();
void saveSettings();

// Two starts in a row that did not get past their first seconds: everything
// stays off until the maker turns it on again.
bool safeMode();
void leaveSafeMode();
