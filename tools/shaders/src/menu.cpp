// The two rows in the game's own menu, Esc > Settings: the frame rate and the
// level (tools/client-menu puts them into the client). The client keeps three
// numbers for them in its data, which its rows and this DLL read and write. A
// client without the rows has no mark, and then nothing happens here.
#include "radonfx.h"
#include <math.h>
#include <string.h>

// tools/patch-client-menu.py: its mark, and right behind it where the numbers are.
static const DWORD MARK_AT = 0xe41e80;
static const char MARK[] = "RADON MENU 1";
static const DWORD MARK_SIZE = sizeof MARK - 1;

struct Link {
  volatile double pace;  // minus the seconds from one frame to the next; 0: not set yet
  volatile LONG wish;    // a level picked in the menu, 1 to 5; 0: none
  LONG unused;
  volatile double state; // for the rows: 1 to 5 the level, 9 this card cannot do it; and 10 times the rate from the launcher
};
static Link* gLink;
static double gPace;

const int kRates[5] = { 60, 120, 144, 240, 0 }; // 0: as fast as it goes
static double paceOf(int rate) { return kRates[rate] ? -1.0 / kRates[rate] : -0.0001; }

static bool readable(const BYTE* at, size_t size, bool writable) {
  MEMORY_BASIC_INFORMATION about;
  if (!VirtualQuery(at, &about, sizeof about) || about.State != MEM_COMMIT || (about.Protect & (PAGE_GUARD | PAGE_NOACCESS))) return false;
  if (writable && !(about.Protect & (PAGE_READWRITE | PAGE_WRITECOPY))) return false;
  return at + size <= (const BYTE*)about.BaseAddress + about.RegionSize;
}

void menuStart() {
  if (gLink) return;
  BYTE* exe = (BYTE*)GetModuleHandleA(nullptr);
  const IMAGE_NT_HEADERS* head = (const IMAGE_NT_HEADERS*)(exe + ((const IMAGE_DOS_HEADER*)exe)->e_lfanew);
  const DWORD size = head->OptionalHeader.SizeOfImage;
  if (size < MARK_AT + MARK_SIZE + 4 || !readable(exe + MARK_AT, MARK_SIZE + 4, false) || memcmp(exe + MARK_AT, MARK, MARK_SIZE)) return;
  const DWORD at = *(const DWORD*)(exe + MARK_AT + MARK_SIZE);
  if (at % 8 || at > size - sizeof(Link) || !readable(exe + at, sizeof(Link), true)) return;
  gLink = (Link*)(exe + at);
  gPace = gLink->pace;
}

// level: 0 to 4, or 8 for a card that cannot do it. rate: an index of kRates, -1: the rows know it already.
void menuShow(int level, int rate) {
  if (gLink) gLink->state = level + 1 + 10 * (rate + 1);
}

void menuPace(int rate) {
  if (gLink) gLink->pace = gPace = paceOf(rate);
}

// Did somebody pick something? -> true, with the level or the rate that was picked, the other one is -1.
bool menuPicked(int& level, int& rate) {
  level = rate = -1;
  if (!gLink) return false;
  if (gLink->wish) {
    const LONG wish = InterlockedExchange(&gLink->wish, 0);
    if (wish >= 1 && wish <= 5) level = wish - 1;
  }
  const double pace = gLink->pace;
  if (pace != gPace) {
    gPace = pace;
    for (int i = 0; i < 5; i++) if (fabs(pace - paceOf(i)) < 1e-5) rate = i;
  }
  return level >= 0 || rate >= 0;
}
