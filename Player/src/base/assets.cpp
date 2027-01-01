#include "base/assets.h"
#include "base/pack.h"
Bytes asset(string_view name) {
  for (const Asset* a = ASSETS; a->name; a++) {
    if (name != a->name) continue;
    const u8* p = (const u8*)a->data;
    if (!a->packed) return Bytes(p, p + a->size);
    Bytes out; out.reserve(a->full);
    pack::inflate(p, a->size, out, pack::Kind::Raw);
    return out;
  }
  return {};
}
