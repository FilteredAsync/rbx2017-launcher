#include "trust.h"
#include "common.h"

#include <windows.h>

// HttpService refuses Studio's own site. Radon's plugin (tools/studio-plugin)
// sends scripts there to have them translated for Play Solo: that one address
// may pass, letter by letter, and all others are refused as before. With the
// site on localhost. the plugin takes another way, and nothing is changed.

namespace {

typedef bool(__cdecl* External)(const char* url);
External gExternal;    // Studio's: whether an address is outside its own site
char gAllowed[2][300]; // written before Studio's check leads here, then only read

bool __cdecl external(const char* url) { // on any thread
    if (url && (!strcmp(url, gAllowed[0]) || !strcmp(url, gAllowed[1]))) return true;
    return gExternal(url);
}

// In Studio's trust check, what is for HttpService:
//   cmp byte [ebp+12], 0; mov dword [ebp-16], 0; je over; push [ebp+8]; call external;
//   add esp, 4; mov ecx, [ebp-12]; mov fs:[0], ecx; mov esp, ebp; pop ebp; ret;
//   over: push ebx; push esi; push "about:blank"
const int kCode[] = {0x80, 0x7d, 0x0c, 0x00, 0xc7, 0x45, 0xf0, 0, 0, 0, 0, 0x74, 0x19, 0xff, 0x75, 0x08, 0xe8, -1, -1, -1, -1,
    0x83, 0xc4, 0x04, 0x8b, 0x4d, 0xf4, 0x64, 0x89, 0x0d, 0, 0, 0, 0, 0x8b, 0xe5, 0x5d, 0xc3, 0x53, 0x56, 0x68};
const int kSize = sizeof(kCode) / sizeof(kCode[0]), kCall = 17; // where the call says how far

BYTE* findCheck() {
    auto* base = reinterpret_cast<BYTE*>(GetModuleHandleW(nullptr));
    auto* nt = reinterpret_cast<IMAGE_NT_HEADERS*>(base + reinterpret_cast<IMAGE_DOS_HEADER*>(base)->e_lfanew);
    BYTE* const imageEnd = base + nt->OptionalHeader.SizeOfImage;
    auto* section = IMAGE_FIRST_SECTION(nt);
    BYTE* found = nullptr;
    for (int i = 0; i < nt->FileHeader.NumberOfSections; ++i, ++section) {
        if (!(section->Characteristics & IMAGE_SCN_MEM_EXECUTE) || section->Misc.VirtualSize < 1000) continue;
        BYTE *from = base + section->VirtualAddress, *end = from + section->Misc.VirtualSize;
        for (BYTE* at = from; (at = static_cast<BYTE*>(memchr(at, kCode[0], end - at - kSize - 4))) != nullptr; ++at) {
            int same = 1;
            while (same < kSize && (kCode[same] < 0 || at[same] == kCode[same])) ++same;
            if (same < kSize) continue;
            const char blank[] = "about:blank";
            const BYTE* text = *reinterpret_cast<BYTE**>(at + kSize);
            const BYTE* called = at + kCall + 4 + *reinterpret_cast<LONG*>(at + kCall);
            if (text < base || text + sizeof(blank) > imageEnd || memcmp(text, blank, sizeof(blank))) continue;
            if (called < from || called + 3 > end || memcmp(called, "\x55\x8b\xec", 3)) continue;
            if (found) return nullptr; // which one?
            found = at;
        }
    }
    return found;
}

QByteArray ownSite() { // m.rbx2017.com
    QFile file(QCoreApplication::applicationDirPath() + QStringLiteral("/AppSettings.xml"));
    if (!file.open(QIODevice::ReadOnly)) return QByteArray();
    static const QRegularExpression base(QStringLiteral("<BaseUrl>\\s*https?://([A-Za-z0-9.:-]{1,200})/?\\s*</BaseUrl>"));
    return base.match(QString::fromLatin1(file.read(64 * 1024))).captured(1).toLatin1();
}

} // namespace

#ifdef RADON_TESTS
static BYTE* gCheck;
bool trustCheck(const char* url, bool external) {
    BYTE* at = gCheck ? gCheck : findCheck();
    return at && reinterpret_cast<bool(__cdecl*)(const char*, bool)>(at - 0x1e)(url, external);
}
#endif

void startTrust() {
    const QByteArray site = ownSite();
    if (site.isEmpty() || site == "localhost" || site == "localhost." || site.startsWith("127.")) return;
    BYTE* const at = findCheck();
    if (!at) { logLine(QStringLiteral("this Studio checks addresses in another way: scripts are not translated")); return; }
#ifdef RADON_TESTS
    gCheck = at;
#endif
    auto* const distance = reinterpret_cast<LONG*>(at + kCall);
    gExternal = reinterpret_cast<External>(at + kCall + 4 + *distance);
    for (int i = 0; i < 2; ++i) qstrncpy(gAllowed[i], (i ? "https://" : "http://") + site + "/studio/api/translate", sizeof(gAllowed[i]));
    DWORD access;
    if (!VirtualProtect(distance, sizeof(*distance), PAGE_EXECUTE_READWRITE, &access)) { logLine(QStringLiteral("scripts are not translated: Studio's check could not be reached")); return; }
    InterlockedExchange(distance, LONG(reinterpret_cast<BYTE*>(external) - (at + kCall + 4)));
    VirtualProtect(distance, sizeof(*distance), access, &access);
    FlushInstructionCache(GetCurrentProcess(), distance, sizeof(*distance));
}
