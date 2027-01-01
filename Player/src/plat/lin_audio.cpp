// The way to the speakers on Linux, and MP3 through libmpg123, M4A and the
// rest through ffmpeg where they are installed; WAV and Ogg always play.
#include "base/audio.h"
#include "plat/sys.h"
#include <dlfcn.h>
#include <signal.h>
#include <sys/wait.h>
#include <unistd.h>

namespace audio {
struct Mp3 : Source {
  void* h = nullptr; struct Lib { int (*init)(); void* (*make)(const char*, int*); void (*gone)(void*); int (*open)(void*, const char*); int (*format)(void*, long*, int*, int*); int (*none)(void*); int (*only)(void*, long, int, int); int (*read)(void*, void*, size_t, size_t*); long (*seek)(void*, long, int); bool ok = false; };
  static const Lib& lib() {
    static Lib l = [] { Lib x; void* d = dlopen("libmpg123.so.0", RTLD_NOW | RTLD_LOCAL); if (!d) return x; bool all = true; auto get = [&](const char* n, auto& to) { to = (typename std::remove_reference<decltype(to)>::type)dlsym(d, n); if (!to) all = false; }; get("mpg123_init", x.init); get("mpg123_new", x.make); get("mpg123_delete", x.gone); get("mpg123_open", x.open); get("mpg123_getformat", x.format); get("mpg123_format_none", x.none); get("mpg123_format", x.only); get("mpg123_read", x.read); get("mpg123_seek", x.seek); x.ok = all && x.init() == 0; return x; }(); return l;
  }
  ~Mp3() override { if (h) lib().gone(h); }
  bool start(const string& f) { auto& l = lib(); if (!l.ok) return false; int e = 0; h = l.make(nullptr, &e); long r = 0; int c = 0, as = 0; if (!h || l.open(h, f.c_str()) || l.format(h, &r, &c, &as) || r < 4000 || c < 1 || c > 2) return false; l.none(h); if (l.only(h, r, c, 0xD0 /* signed 16 */)) return false; rate = (int)r; channels = c; return true; }
  size_t read(int16_t* out, size_t frames) override { size_t got = 0; lib().read(h, out, frames * channels * 2, &got); return got / 2 / channels; }
  bool rewind() override { return lib().seek(h, 0, 0) >= 0; }
};
// ffmpeg writes what it reads into a pipe.
struct Piped : Source {
  string file; int fd = -1; pid_t pid = 0;
  ~Piped() override { stop(); }
  void stop() { if (fd >= 0) close(fd); fd = -1; if (pid) { kill(pid, SIGKILL); waitpid(pid, nullptr, 0); } pid = 0; }
  bool go() {
    stop(); int p[2]; if (pipe(p)) return false; const char* words[] = {"ffmpeg", "-v", "quiet", "-nostdin", "-i", file.c_str(), "-vn", "-f", "s16le", "-ac", "2", "-ar", "44100", "-", nullptr};
    pid = fork(); if (pid == 0) { dup2(p[1], 1); for (int i = 3; i < 256; i++) close(i); execvp("ffmpeg", (char**)words); _exit(127); } close(p[1]); if (pid < 0) { pid = 0; close(p[0]); return false; } fd = p[0]; rate = 44100; channels = 2; return true;
  }
  size_t read(int16_t* out, size_t frames) override { size_t want = frames * 4, got = 0; while (got < want) { ssize_t n = ::read(fd, (char*)out + got, want - got); if (n <= 0) break; got += (size_t)n; } return got / 4; }
  bool rewind() override { return go(); }
};
std::unique_ptr<Source> system(const string& file) {
  if (files::extensionOf(file) == ".mp3") { auto m = std::make_unique<Mp3>(); if (m->start(file)) return m; }
  auto p = std::make_unique<Piped>(); p->file = file; int16_t some[2]; if (!p->go() || p->read(some, 1) != 1 || !p->go()) return nullptr; return p;
}

struct Pulse : Out {
  void* s = nullptr; size_t frame = 4; struct Spec { int format; uint32_t rate; uint8_t channels; }; struct Lib { void* (*make)(const char*, const char*, int, const char*, const char*, const Spec*, const void*, const void*, int*); void (*gone)(void*); int (*write)(void*, const void*, size_t, int*); bool ok = false; };
  static const Lib& lib() { static Lib l = [] { Lib x; void* d = dlopen("libpulse-simple.so.0", RTLD_NOW | RTLD_LOCAL); if (!d) return x; x.make = (decltype(x.make))dlsym(d, "pa_simple_new"); x.gone = (decltype(x.gone))dlsym(d, "pa_simple_free"); x.write = (decltype(x.write))dlsym(d, "pa_simple_write"); x.ok = x.make && x.gone && x.write; return x; }(); return l; }
  ~Pulse() override { if (s) lib().gone(s); }
  bool open(int rate, int c) { auto& l = lib(); if (!l.ok) return false; struct { uint32_t max, target, pre, min, frag; } a{(uint32_t)-1, (uint32_t)(rate * c * 2 / 4), (uint32_t)-1, (uint32_t)-1, (uint32_t)-1}; Spec f{3 /* S16LE */, (uint32_t)rate, (uint8_t)c}; int e = 0; s = l.make(nullptr, "Radon Player", 1 /* playback */, nullptr, "Music", &f, nullptr, &a, &e); frame = (size_t)c * 2; return s != nullptr; }
  bool write(const int16_t* d, size_t n) override { int e = 0; return lib().write(s, d, n * frame, &e) >= 0; }
};
static void silent(const char*, int, const char*, int, const char*, ...) {}
struct Alsa : Out {
  void* p = nullptr; struct Lib { int (*open)(void**, const char*, int, int); int (*set)(void*, int, int, unsigned, unsigned, int, unsigned); long (*write)(void*, const void*, unsigned long); int (*mend)(void*, int, int); int (*close)(void*); bool ok = false; };
  static const Lib& lib() { static Lib l = [] { Lib x; void* d = dlopen("libasound.so.2", RTLD_NOW | RTLD_LOCAL); if (!d) return x; x.open = (decltype(x.open))dlsym(d, "snd_pcm_open"); x.set = (decltype(x.set))dlsym(d, "snd_pcm_set_params"); x.write = (decltype(x.write))dlsym(d, "snd_pcm_writei"); x.mend = (decltype(x.mend))dlsym(d, "snd_pcm_recover"); x.close = (decltype(x.close))dlsym(d, "snd_pcm_close"); x.ok = x.open && x.set && x.write && x.mend && x.close; if (auto quiet = (int (*)(void*))dlsym(d, "snd_lib_error_set_handler")) quiet((void*)silent); return x; }(); return l; }
  ~Alsa() override { if (p) lib().close(p); }
  bool open(int rate, int c) { auto& l = lib(); return l.ok && l.open(&p, "default", 0, 0) >= 0 && l.set(p, 2 /* S16_LE */, 3 /* in turns */, (unsigned)c, (unsigned)rate, 1, 250000) >= 0; }
  int channels = 2;
  bool write(const int16_t* d, size_t n) override { while (n) { long k = lib().write(p, d, n); if (k < 0) { if (lib().mend(p, (int)k, 1) < 0) return false; continue; } d += k * channels; n -= (size_t)k; } return true; }
};
std::unique_ptr<Out> speakers(int rate, int channels) {
  { auto a = std::make_unique<Pulse>(); if (a->open(rate, channels)) return a; } auto b = std::make_unique<Alsa>(); b->channels = channels; if (b->open(rate, channels)) return b; return nullptr;
}
}
