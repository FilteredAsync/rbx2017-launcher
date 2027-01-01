#include "hook.h"

#include <windows.h>
#include <string.h>

void* replaceImport(const wchar_t* module, const char* name, void* with) {
    auto* base = reinterpret_cast<BYTE*>(GetModuleHandleW(module)); // nullptr: the exe
    if (!base) return nullptr;
    auto* nt = reinterpret_cast<IMAGE_NT_HEADERS*>(base + reinterpret_cast<IMAGE_DOS_HEADER*>(base)->e_lfanew);
    const DWORD at = nt->OptionalHeader.DataDirectory[IMAGE_DIRECTORY_ENTRY_IMPORT].VirtualAddress;
    if (!at) return nullptr;
    for (auto* dll = reinterpret_cast<IMAGE_IMPORT_DESCRIPTOR*>(base + at); dll->Name; ++dll) {
        if (!dll->OriginalFirstThunk) continue;
        auto* names = reinterpret_cast<IMAGE_THUNK_DATA*>(base + dll->OriginalFirstThunk);
        auto* slots = reinterpret_cast<IMAGE_THUNK_DATA*>(base + dll->FirstThunk);
        for (; names->u1.AddressOfData; ++names, ++slots) {
            if (IMAGE_SNAP_BY_ORDINAL(names->u1.Ordinal)) continue;
            if (strcmp(reinterpret_cast<IMAGE_IMPORT_BY_NAME*>(base + names->u1.AddressOfData)->Name, name)) continue;
            void* before = reinterpret_cast<void*>(slots->u1.Function);
            DWORD access;
            if (!VirtualProtect(&slots->u1.Function, sizeof(void*), PAGE_READWRITE, &access)) return nullptr;
            slots->u1.Function = reinterpret_cast<ULONG_PTR>(with);
            VirtualProtect(&slots->u1.Function, sizeof(void*), access, &access);
            return before;
        }
    }
    return nullptr;
}
