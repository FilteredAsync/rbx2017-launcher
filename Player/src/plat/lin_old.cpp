// So that a program built on a new Linux runs on older ones, too (glibc 2.18,
// from 2013). What only newer glibcs have is here; for what both have,
// tools/oldglibc.js asks for the old version after linking.
#ifndef RADON_CHECKED
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <link.h>
#include <pthread.h>
#include <stdarg.h>
#include <sys/syscall.h>
#include <time.h>
#include <unistd.h>

#define OWN extern "C" __attribute__((visibility("hidden"), used))
struct stat;
OWN int stat(const char* p, struct stat* s) noexcept { return (int)syscall(SYS_newfstatat, AT_FDCWD, p, s, 0); }
OWN int lstat(const char* p, struct stat* s) noexcept { return (int)syscall(SYS_newfstatat, AT_FDCWD, p, s, AT_SYMLINK_NOFOLLOW); }
OWN int fstat(int f, struct stat* s) noexcept { return (int)syscall(SYS_fstat, f, s); }
OWN int fstatat(int d, const char* p, struct stat* s, int flags) noexcept { return (int)syscall(SYS_newfstatat, d, p, s, flags); }

extern "C" long oldStrtol(const char*, char**, int) asm("strtol"); extern "C" unsigned long oldStrtoul(const char*, char**, int) asm("strtoul"); extern "C" int oldVsscanf(const char*, const char*, va_list) asm("vsscanf");
OWN long __isoc23_strtol(const char* s, char** e, int b) noexcept { return oldStrtol(s, e, b); }
OWN unsigned long __isoc23_strtoul(const char* s, char** e, int b) noexcept { return oldStrtoul(s, e, b); }
OWN long long __isoc23_strtoll(const char* s, char** e, int b) noexcept { return oldStrtol(s, e, b); }
OWN unsigned long long __isoc23_strtoull(const char* s, char** e, int b) noexcept { return oldStrtoul(s, e, b); }
OWN int __isoc23_sscanf(const char* s, const char* f, ...) noexcept { va_list a; va_start(a, f); int n = oldVsscanf(s, f, a); va_end(a); return n; }

OWN char __libc_single_threaded; char __libc_single_threaded = 0;
OWN int pthread_cond_clockwait(pthread_cond_t* c, pthread_mutex_t* m, clockid_t clock, const timespec* until) { // glibc's own where it has one (2.30)
  using Wait = int (*)(pthread_cond_t*, pthread_mutex_t*, clockid_t, const timespec*); static Wait real = (Wait)dlsym(RTLD_NEXT, "pthread_cond_clockwait"); if (real) return real(c, m, clock, until);
  timespec now, wall; clock_gettime(clock, &now); clock_gettime(CLOCK_REALTIME, &wall); long long left = (until->tv_sec - now.tv_sec) * 1000000000ll + until->tv_nsec - now.tv_nsec; if (left < 0) left = 0; left += wall.tv_nsec; wall.tv_sec += left / 1000000000; wall.tv_nsec = left % 1000000000; return pthread_cond_timedwait(c, m, &wall);
}

// Where an address' unwinding tables are, for exceptions (glibc 2.35 has it).
struct Found { unsigned long long flags; void *start, *end; struct link_map* map; void* frames; unsigned long long more[7]; };
struct Search { char* at; Found* to; };
OWN int findObject(void*, Found*) asm("_dl_find_object"); // the header calls it something else
int findObject(void* at, Found* to) {
  Search s{(char*)at, to}; return dl_iterate_phdr([](dl_phdr_info* i, size_t, void* v) {
    auto* s = (Search*)v; const ElfW(Phdr)* frames = nullptr; bool in = false; char *a = nullptr, *b = nullptr; for (int k = 0; k < i->dlpi_phnum; k++) { auto& p = i->dlpi_phdr[k]; if (p.p_type == PT_GNU_EH_FRAME) frames = &p; if (p.p_type != PT_LOAD) continue; char *x = (char*)i->dlpi_addr + p.p_vaddr, *y = x + p.p_memsz; if (!a || x < a) a = x; if (y > b) b = y; if (s->at >= x && s->at < y) in = true; }
    if (!in) return 0;
    *s->to = Found(); s->to->start = a; s->to->end = b; s->to->frames = frames ? (char*)i->dlpi_addr + frames->p_vaddr : nullptr; return 1; }, &s) == 1 ? 0 : -1;
}

// Older ones leave a program's own start-up work to the program.
using Main = int (*)(int, char**, char**); using Init = void (*)(int, char**, char**); extern "C" { extern Init __preinit_array_start[] __attribute__((visibility("hidden"))); extern Init __preinit_array_end[] __attribute__((visibility("hidden"))); extern Init __init_array_start[] __attribute__((visibility("hidden"))); extern Init __init_array_end[] __attribute__((visibility("hidden"))); void _init(); int __real___libc_start_main(Main, int, char**, Init, void (*)(), void (*)(), void*); }
static void begin(int n, char** words, char** env) { for (Init* f = __preinit_array_start; f < __preinit_array_end; f++) (*f)(n, words, env); _init(); for (Init* f = __init_array_start; f < __init_array_end; f++) (*f)(n, words, env); }
OWN int __wrap___libc_start_main(Main main, int n, char** words, Init, void (*)(), void (*after)(), void* stack) { return __real___libc_start_main(main, n, words, begin, nullptr, after, stack); }
#endif
