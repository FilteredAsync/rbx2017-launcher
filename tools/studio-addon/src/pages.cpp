#include "pages.h"
#include "common.h"
#include "theme.h"

#include <windows.h>

// The names in Webserver/node/studio/studio.css and lib/toolbox.js. The web view
// is of 2013: no variables, and a style from here only wins with !important.
static const char kPages[] = R"(
html, body { background: <field> !important; color: <fieldtext> !important; }
a { color: <accent:fieldtext:15> !important; }
input, textarea, select, .find button, .file button { background: <field:fieldtext:6> !important; color: <fieldtext> !important; border-color: <line:fieldtext:15> !important; }
input:focus, textarea:focus, select:focus { border-color: <accent> !important; }
.btn { background: <window:text:10> !important; color: <text> !important; border-color: <line:text:20> !important; }
.btn:hover, .file button:hover { background: <window:accent:25> !important; border-color: <accent> !important; }
.btn:disabled { color: <window:text:45> !important; }
.btn.blue { background: <accent> !important; color: #fff !important; border-color: <accent> !important; }
.btn.blue:disabled { background: <accent:window:55> !important; }
.status, .none, .hint, .note, .login p, .head .server, .tile .sub, .tby, .row .text span, .links .n { color: <fieldtext:field:35> !important; }
.status.bad, .bad { color: <error> !important; }
.status.good, .row .text .live { color: <text:accent:40> !important; }
.head, form#f, .file { background: <window> !important; }
.file, .side, .rows, .row, .person, .dialog h3, .status { border-color: <line> !important; }
.notice { background: <window:warning:18> !important; border-color: <line> !important; color: <text> !important; }
.side .go, .side .recent b, .tile, .tile b, .tname, .links a.on { color: <fieldtext> !important; }
.side .go:hover { background: <field:accent:14> !important; }
.side .go.on { background: <field:accent:25> !important; }
.grid .tile:hover { background: <field:accent:18> !important; border-color: <accent> !important; }
.pic.add { background: <field:fieldtext:6> !important; border-color: <line:text:30> !important; }
.pic.add i { background: <fieldtext:field:40> !important; }
.dialog, .dialog h3, #status.status { background: <window> !important; color: <text> !important; border-color: <line> !important; }
.publish pre { background: <editor> !important; color: <editortext> !important; border-color: <line> !important; }
.toast { background: <window:text:22> !important; color: <text> !important; }
::-webkit-scrollbar { width: 13px; height: 13px; background: <window>; }
::-webkit-scrollbar-thumb { background: <window:text:28>; border: 2px solid <window>; }
::-webkit-scrollbar-thumb:hover { background: <window:text:42>; }
::-webkit-scrollbar-corner { background: <window>; }
)";

void updatePages() {
    typedef void*(__cdecl* Settings)();
    typedef void(__fastcall* SetSheet)(void*, void*, const QUrl&);
    const HMODULE web = GetModuleHandleW(L"Qt5WebKit.dll");
    if (!web) return;
    const auto all = reinterpret_cast<Settings>(GetProcAddress(web, "?globalSettings@QWebSettings@@SAPAV1@XZ"));
    const auto set = reinterpret_cast<SetSheet>(GetProcAddress(web, "?setUserStyleSheetUrl@QWebSettings@@QAEXABVQUrl@@@Z"));
    if (!all || !set || !all()) { logLine(QStringLiteral("the web pages keep their own colors")); return; }
    // Pages that are open keep the scroll bars they were given: without any for
    // a moment, they get new ones.
    static const QString start = QStringLiteral("data:text/css;charset=utf-8;base64,");
    const QByteArray own = themeOn() ? themeSheet(latin(kPages)).toUtf8() : QByteArray();
    static int number = 0;
    const int now = ++number;
    set(all(), nullptr, QUrl(start + latin((own + "html, body { overflow: hidden !important; }").toBase64())));
    later(60, qApp, [=] { if (now == number) set(all(), nullptr, own.isEmpty() ? QUrl() : QUrl(start + latin(own.toBase64()))); });
}
