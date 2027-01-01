// Files, time and chance on Linux.
#include "base/base.h"
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <time.h>
#include <unistd.h>

i64 nowMs() { timespec t; clock_gettime(CLOCK_REALTIME, &t); return (i64)t.tv_sec * 1000 + t.tv_nsec / 1000000; }
double ticksMs() { timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1000.0 + t.tv_nsec / 1e6; }
Clock localClock(i64 ms) {
  time_t s = (time_t)(ms >= 0 ? ms / 1000 : (ms - 999) / 1000); tm t{}; localtime_r(&s, &t);
  return {t.tm_year + 1900, t.tm_mon + 1, t.tm_mday, t.tm_hour, t.tm_min, t.tm_sec, t.tm_wday};
}
void randomBytes(void* out, size_t size) {
  static int f = open("/dev/urandom", O_RDONLY | O_CLOEXEC); u8* p = (u8*)out;
  while (size) { ssize_t n = f < 0 ? -1 : read(f, p, size); if (n <= 0) { if (n < 0 && errno == EINTR) continue; abort(); } p += n; size -= (size_t)n; }
}

namespace files {
static thread_local int last = 0;
static bool note(bool ok) { if (!ok) last = errno; return ok; }
string lastError() { char b[200] = ""; return strerror_r(last, b, sizeof b) ? string(strerror(last)) : string(strerror(last)); }

static i64 msOf(const timespec& t) { return (i64)t.tv_sec * 1000 + t.tv_nsec / 1000000; }
bool exists(const string& p) { struct stat s; return !p.empty() && stat(p.c_str(), &s) == 0; }
bool isFolder(const string& p) { struct stat s; return stat(p.c_str(), &s) == 0 && S_ISDIR(s.st_mode); }
i64 sizeOf(const string& p) { struct stat s; return stat(p.c_str(), &s) == 0 && !S_ISDIR(s.st_mode) ? (i64)s.st_size : -1; }
i64 modifiedMs(const string& p) { struct stat s; return stat(p.c_str(), &s) == 0 ? msOf(s.st_mtim) : 0; }
bool makeFolder(const string& p) {
  if (p.empty() || isFolder(p)) return true; string up = folderOf(p); if (!up.empty() && up != p && !isFolder(up)) makeFolder(up);
  return mkdir(p.c_str(), 0755) == 0 || note(errno == EEXIST);
}
bool copy(const string& a, const string& b) {
  File in, out; struct stat s; if (stat(a.c_str(), &s) || !in.openRead(a)) return note(false); string part = b + ".part"; if (!out.openWrite(part)) return false; vector<u8> some(1 << 20); size_t n; bool ok = true;
  while (ok && (n = in.read(some.data(), some.size()))) ok = out.write(some.data(), n); out.close(); if (ok) chmod(part.c_str(), s.st_mode & 0777); if (!ok || rename(part.c_str(), b.c_str())) { note(false); unlink(part.c_str()); return false; } return true;
}
bool move(const string& a, const string& b) {
  if (rename(a.c_str(), b.c_str()) == 0) return true; if (errno != EXDEV) return note(false);
  if (isFolder(a)) { if (!makeFolder(b)) return false; for (auto& e : list(a)) if (!move(joinPath(a, e.name), joinPath(b, e.name))) return false; return note(rmdir(a.c_str()) == 0); }
  return copy(a, b) && note(unlink(a.c_str()) == 0);
}
bool removeFile(const string& p) { struct stat s; if (lstat(p.c_str(), &s)) return note(false); return note((S_ISDIR(s.st_mode) ? rmdir(p.c_str()) : unlink(p.c_str())) == 0); }
vector<Entry> list(const string& folder) {
  vector<Entry> out; DIR* d = opendir(folder.c_str()); if (!d) { note(false); return out; }
  while (dirent* e = readdir(d)) {
    if (!strcmp(e->d_name, ".") || !strcmp(e->d_name, "..")) continue; struct stat s, l; int at = dirfd(d); if (fstatat(at, e->d_name, &l, AT_SYMLINK_NOFOLLOW)) continue; if (!S_ISLNK(l.st_mode) || fstatat(at, e->d_name, &s, 0)) s = l;
    out.push_back({e->d_name, S_ISDIR(s.st_mode) && !S_ISLNK(l.st_mode), (i64)s.st_size, msOf(s.st_mtim), msOf(s.st_ctim), msOf(s.st_atim)}); // a link to a folder is not followed
  }
  closedir(d); return out;
}
i64 freeSpace(const string& p) { string at = p; while (!at.empty() && !isFolder(at) && folderOf(at) != at) at = folderOf(at); struct statvfs v; return statvfs(at.empty() ? "." : at.c_str(), &v) ? -1 : (i64)v.f_bavail * (i64)v.f_frsize; }

bool File::openRead(const string& p) { close(); handle_ = ::open(p.c_str(), O_RDONLY | O_CLOEXEC); struct stat s; if (isOpen() && !fstat((int)handle_, &s) && S_ISDIR(s.st_mode)) { close(); errno = EISDIR; return note(false); } return note(isOpen()); }
bool File::openWrite(const string& p, bool more) { close(); handle_ = ::open(p.c_str(), O_WRONLY | O_CREAT | O_CLOEXEC | (more ? O_APPEND : O_TRUNC), 0644); return note(isOpen()); }
size_t File::read(void* to, size_t size) { size_t all = 0; while (all < size) { ssize_t n = ::read((int)handle_, (u8*)to + all, size - all); if (n < 0 && errno == EINTR) continue; if (n <= 0) break; all += (size_t)n; } return all; }
bool File::write(const void* from, size_t size) { size_t all = 0; while (all < size) { ssize_t n = ::write((int)handle_, (const u8*)from + all, size - all); if (n < 0 && errno == EINTR) continue; if (n <= 0) return note(false); all += (size_t)n; } return true; }
bool File::seek(i64 at) { return note(lseek((int)handle_, at, SEEK_SET) == at); }
i64 File::size() { struct stat s; return fstat((int)handle_, &s) ? -1 : (i64)s.st_size; }
void File::close() { if (isOpen()) ::close((int)handle_); handle_ = (intptr_t)-1; }
}
