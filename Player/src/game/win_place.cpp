#include "game/win_place.h"

namespace place {
u32 baseOf(HANDLE process) {
  struct Basic { LONG status; void* peb; ULONG_PTR rest[4]; } b{}; using Ask = LONG(NTAPI*)(HANDLE, int, void*, ULONG, ULONG*); static Ask ask = (Ask)GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "NtQueryInformationProcess");
  u32 base = 0; SIZE_T got = 0; if (!ask || ask(process, 0, &b, sizeof b, nullptr) < 0 || !b.peb) return 0;
  return ReadProcessMemory(process, (u8*)b.peb + 8, &base, 4, &got) && got == 4 ? base : 0;
}
bool forget(const string& exe) {
  HANDLE f = CreateFileW(longPath(exe).c_str(), GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr); if (f == INVALID_HANDLE_VALUE) return false;
  CloseHandle(f); return true;
}
}
