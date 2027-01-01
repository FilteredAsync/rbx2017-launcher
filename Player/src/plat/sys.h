// What the program needs of the system: windows, questions, files to pick,
// other programs. plat/win_*.cpp and plat/lin_*.cpp do it.
#pragma once
#include "ui/doc.h"

class Window : public Host {
 public:
  struct Want {
    string title;
    float w = 1280, h = 760, minW = 0, minH = 0; // of the inside, without the scale
    bool frame = true, resizable = true, shown = true;
    bool drag = false; // without a frame: taken anywhere but on its buttons
    bool dark = true; // the title bar's color
    Color back = 0xFF121820;
  };
  static std::unique_ptr<Window> open(const Want& want, Window* owner = nullptr);
  virtual ~Window() {}
  Document doc;

  std::function<bool()> onClose;      // its X: false keeps it open
  std::function<void()> onGone;       // it closed
  std::function<void()> onPlaced;     // moved, resized, shown again
  std::function<void()> onActivated;  // it is the active window again
  std::function<void()> onSystemEnds; // Windows shuts down
  std::function<void(bool forward)> onMouseBack;
  std::function<void(const vector<string>&)> onFiles; // dropped on it

  virtual void show(bool activate = true) = 0;
  virtual void hide() = 0;
  virtual void minimize() = 0;
  virtual void restore() = 0;
  virtual bool minimized() const = 0;
  virtual bool visible() const = 0;
  virtual bool active() const = 0;
  virtual void front() = 0;             // before everything else
  virtual void close() = 0;             // without asking
  virtual void setTitle(const string& s) = 0;
  virtual void setDark(bool on) = 0;
  virtual void setIconOf(const string& program) = 0; // "": our own
  virtual void fullScreen(bool on) = 0;
  virtual bool isFullScreen() const = 0;
  virtual void setSize(float w, float h) = 0; // of the inside
  virtual void progress(float share) = 0; // on the taskbar; < 0: none
  virtual void attention() = 0;         // flashes on the taskbar
  virtual void* handle() const = 0;     // HWND, or the X11 window
  virtual IRect inside() const = 0;     // pixels
  virtual void paintNow() = 0;
};

namespace sys {
int run();               // until quit()
void quit(int code = 0);
bool quitting();

// A question of the system's own. -> which button; cancel when it was closed.
enum class Sign { None, Question, Info, Warning, Error };
int ask(Window* owner, Sign sign, const string& message, const string& detail, const vector<string>& buttons, int preset = 0, int cancel = -1);

struct FileKind { string name; vector<string> endings; }; // "png"
vector<string> pickFiles(Window* owner, const string& title, const vector<FileKind>& kinds, bool many = false);
string pickFolder(Window* owner, const string& title);
string pickSave(Window* owner, const string& title, const string& name, const vector<FileKind>& kinds);

void openUrl(const string& url);       // https only, in the browser
void openFolder(const string& path);
void showFile(const string& path);     // its folder, with it chosen
void notify(const string& title, const string& body, Fn clicked);

vector<string> languages();            // "pt-BR", the preferred one first
int processors();
string systemName();                   // "Windows 10.0.26300"
bool calm();                           // the user wants no movement
string programFile();
string dataHome();                     // %APPDATA%, ~/.config
string home();
string userName();
string hostName();
double upMs();                         // since the PC started
string documents();
string tempFolder();
string environment(const char* name);
void setEnvironment(const char* name, const string& value);

// One of us at a time. The second one hands its words over and ends.
bool first(const string& name, std::function<void(vector<string>)> onOther, const vector<string>& words);

// Another program.
struct Start {
  string file; vector<string> args; string folder;
  vector<std::pair<string, string>> env; // added; "" takes one away
  bool hidden = true, output = false, dies = false; // dies: with us
  bool suspended = false;
};
class Process {
 public:
  ~Process();
  Process() {}
  Process(const Process&) = delete;
  u32 id = 0;
  void* handle = nullptr; // Windows
  std::function<void(int code)> onExit;             // on the window's thread
  std::function<void(const string& some)> onOutput; // on the window's thread, when asked for
  bool running();
  int exitCode = -1;
  void end();     // by force
  void forget();  // it goes on alone
  void write(const string& s); // to its input
  void* input = nullptr;
  std::shared_ptr<bool> alive = std::make_shared<bool>(true);
};
std::shared_ptr<Process> start(const Start& s, string& problem);
// Runs it to the end, off the window's thread: -> code, what it wrote.
int runAndRead(const Start& s, string& out, double timeoutMs);

u32 ownId();
bool waitFor(u32 id, double ms); // until that program has ended
vector<string> programs(const string& name); // the files of the programs of that name that run; "" where the system won't say

void work(Fn f);   // on another thread
double memoryUse(); // private bytes
double memoryOf();  // of the PC
double memoryFree();
void trimMemory();  // what is not needed right now goes back to the system

// A game controller: what is pressed right now. false: none is there.
struct Pad { bool a = false, b = false, x = false, y = false, lb = false, rb = false; float lt = 0, rt = 0, lx = 0, ly = 0, rx = 0; int dx = 0, dy = 0; };
bool gamepad(Pad& p);
extern std::function<bool(Pad&)> testPad; // a test's, instead of a real one
}
