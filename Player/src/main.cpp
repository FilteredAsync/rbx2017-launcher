// One program for everything: the launcher's window, the game's protection,
// the window in between, the installer. What it is this time is in its words.
#include "app/program.h"
#include "plat/sys.h"
#include "setup/setup.h"
#ifdef _WIN32
#include "game/keeper.h"
#endif

#ifdef RADON_TESTING
void startDrive();
#endif
static int start(const vector<string>& words) {
  int code; if (setup::main(words, code)) return code;
#ifdef RADON_TESTING
  program::started = startDrive;
#endif
  return program::main(words);
}

#ifdef _WIN32
#include "plat/win.h"
#include <shellapi.h>
int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
  SetDllDirectoryW(L""); // nothing from the folder it was started in
  vector<string> words; int n = 0; if (LPWSTR* all = CommandLineToArgvW(GetCommandLineW(), &n)) { for (int i = 1; i < n; i++) words.push_back(narrow(all[i])); LocalFree(all); }
#ifdef RADON_TESTING
  keeperOpen = !sys::environment("RADON_TEST_OPEN").empty(); keeperKnows = sys::environment("RADON_TEST_DLL");
#endif
  if (!words.empty() && words[0] == KEEPER) return keeperMain(words);
  if (words.size() == 3 && words[0] == CHECK_EFFECT) return checkEffectMain(words[1], words[2]);
  if (words.size() == 1 && words[0] == CHECK_GRAPHICS) return checkGraphicsMain();
  if (!words.empty() && starts(words[0], "--check-")) return 2; // one this version does not know
  return start(words);
}
#else
#include <malloc.h>
int main(int n, char** all) { mallopt(M_ARENA_MAX, 2); mallopt(M_MMAP_THRESHOLD, 128 << 10); mallopt(M_TRIM_THRESHOLD, 256 << 10); return start(vector<string>(all + 1, all + n)); }
#endif
