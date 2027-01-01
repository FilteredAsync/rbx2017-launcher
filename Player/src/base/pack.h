// Packing and unpacking: deflate (gzip, zlib, PNG, zip) and zstd, sums, SHA.
#pragma once
#include "base/base.h"

namespace pack {
enum class Kind { Raw, Zlib, Gzip };
bool inflate(const u8* in, size_t size, Bytes& out, Kind kind, size_t most = 512u << 20, size_t* used = nullptr);
bool unbrotli(const u8* in, size_t size, Bytes& out, size_t most);
Bytes deflate(const u8* in, size_t size, Kind kind);
u32 crc32(const void* data, size_t size, u32 before = 0);
u32 adler32(const void* data, size_t size);

// zstd in pieces: read(buffer, size) -> how much it got, write(data, size) -> go on?
using ReadFn = std::function<size_t(u8*, size_t)>;
using WriteFn = std::function<bool(const u8*, size_t)>;
bool unzstd(const ReadFn& read, const WriteFn& write, string& problem);

// A tar file on its way through: each file's name and then its pieces.
class Untar {
 public:
  std::function<bool(const string& name, i64 size)> onFile; // false: stop
  std::function<bool(const u8* data, size_t size)> onData;
  std::function<bool()> onEnd;
  bool feed(const u8* data, size_t size);
  string problem;
 private:
  u8 head_[512];
  size_t got_ = 0;
  i64 left_ = 0, pad_ = 0;
  int kind_ = 0; // 0 nothing, 1 file, 2 long name, 3 pax, 4 skipped
  string longName_, extra_;
  bool header();
};
} // namespace pack

class Sha256 {
 public:
  Sha256();
  void add(const void* data, size_t size);
  void done(u8 out[32]);
  string hex();
 private:
  u32 h_[8]; u8 buf_[64]; u64 all_ = 0; size_t n_ = 0;
  void block(const u8* p);
};
class Sha512 {
 public:
  Sha512();
  void add(const void* data, size_t size);
  void done(u8 out[64]);
 private:
  u64 h_[8]; u8 buf_[128]; u64 all_ = 0; size_t n_ = 0;
  void block(const u8* p);
};
string sha1(const void* data, size_t size); // raw 20 bytes
string sha256(const void* data, size_t size); // hex
inline string sha256(const Bytes& b) { return sha256(b.data(), b.size()); }
string sha256File(const string& path, const std::function<bool(i64)>& progress = nullptr); // hex, "" when it can't be read
string sha512File(const string& path); // raw 64 bytes
bool ecdsaP256(const u8 key[64], const u8 hash[32], const u8 signature[64]); // key: x and y, signature: r and s
