#include "app/pictures.h"
#include "app/api.h"
#include "base/assets.h"
#include "plat/sys.h"
#include <deque>

namespace pictures {
static vector<Document*> docs_;
static std::unordered_map<string, std::weak_ptr<Picture>> known_;
static std::deque<std::pair<double, PictureRef>> recent_; // the last ones stay for a while
static std::deque<std::weak_ptr<Picture>> waiting_;
static int running_ = 0, sweep_ = 0;
static Json theme_;
static size_t mostRecent() { static size_t n = sys::memoryOf() > 0 && sys::memoryOf() < 1.6e9 ? 40 : 160; return n; }

static void tell(const PictureRef& p) { for (size_t i = 0; i < docs_.size(); i++) docs_[i]->pictureReady(p); }

// On a worker: what the file is, and its picture.
struct Read { BitmapRef bits; SvgRef svg; float w = 0, h = 0; };
static Read readFile(const Bytes& b) {
  Read r; string why;
  if (looksLikeSvg(b)) { r.svg = Svg::read(asText(b)); if (r.svg) { r.w = r.svg->w; r.h = r.svg->h; } }
  else { r.bits = readImage(b, why); if (r.bits) { r.w = r.bits->w; r.h = r.bits->h; } }
  return r;
}
static void take(const PictureRef& p, Read& r, Bytes&& file) {
  p->busy = false; p->bits = r.bits; p->svg = r.svg; p->width = r.w; p->height = r.h; p->failed = !(r.w > 0 && r.h > 0); if (!p->svg && !p->failed) p->file = std::move(file); p->solid = r.bits && r.bits->solid;
}
static bool dataFile(const string& url, Bytes& out) { // data:image/png;base64,... or data:image/svg+xml,%3Csvg
  size_t c = url.find(','); if (c == string::npos) return false; string head = lower(url.substr(0, c));
  if (ends(head, ";base64")) return unbase64(url.substr(c + 1), out);
  out = asBytes(urlDecode(url.substr(c + 1))); return true;
}

// The whole picture is only needed until the sizes shown are made from it.
static void sweep() {
  sweep_ = 0; double now = ticksMs();
  for (auto i = known_.begin(); i != known_.end();) { PictureRef p = i->second.lock(); if (!p) { i = known_.erase(i); continue; } if (p->bits && !p->cuts.empty() && !p->file.empty()) p->bits = nullptr; ++i; }
  while (!recent_.empty() && (recent_.size() > mostRecent() || now - recent_.front().first > 300000)) recent_.pop_front();
  if (!recent_.empty()) sweep_ = loop::after(20000, sweep);
}
static void keep(const PictureRef& p) { recent_.push_back({ticksMs(), p}); if (sweep_) loop::cancel(sweep_); sweep_ = loop::after(2500, sweep); }

static void next() {
  while (running_ < 4 && !waiting_.empty()) {
    PictureRef p = waiting_.front().lock(); waiting_.pop_front(); if (!p) continue;
    running_++; string url = p->url; std::weak_ptr<Picture> weak = p; p = nullptr;
    sys::work([url, weak] {
      auto file = std::make_shared<Bytes>(); auto r = std::make_shared<Read>();
      if (!weak.expired()) { api::NetFile f = api::fetchNet(url); if (f.ok) { *r = readFile(f.bytes); *file = std::move(f.bytes); } }
      loop::post([weak, r, file] { running_--; if (PictureRef p = weak.lock()) { take(p, *r, std::move(*file)); tell(p); keep(p); } next(); });
    });
  }
}

static PictureRef load(const string& url) {
  auto k = known_.find(url); if (k != known_.end()) if (PictureRef p = k->second.lock()) { if (!(p->failed && !p->busy)) return p; }
  auto p = std::make_shared<Picture>(); p->url = url; known_[url] = p;
  if (starts(url, "launcher-net://")) { p->busy = true; waiting_.push_back(p); next(); return p; }
  Bytes b;
  if (starts(url, "data:")) dataFile(url, b);
  else if (starts(url, "asset:")) dataFile(theme_[url.substr(6)].s(), b);
  else if (starts(url, "file:")) files::read(url.substr(5), b, 32u << 20);
  else b = asset(url);
  Read r = readFile(b); take(p, r, std::move(b)); keep(p); return p;
}

void init() { Document::loadPicture = load; }
void start(Document* d) { docs_.push_back(d); init(); }
void stop(Document* d) { docs_.erase(std::remove(docs_.begin(), docs_.end(), d), docs_.end()); }
void fromTheme(const Json& f) { theme_ = f; for (auto i = known_.begin(); i != known_.end();) if (starts(i->first, "asset:")) i = known_.erase(i); else ++i; }
bool file(const string& url, Bytes& out) { return starts(url, "data:") ? dataFile(url, out) : starts(url, "asset:") && dataFile(theme_[url.substr(6)].s(), out); }
void giveBack() { recent_.clear(); for (auto& k : known_) if (PictureRef p = k.second.lock()) { if (!p->file.empty()) p->bits = nullptr; if (!p->file.empty() || p->svg) p->cuts.clear(); } text::forgetImages(); }
void again(const string& url) { known_.erase(url); }
void preset(const string& url, const Bytes& file) { auto p = std::make_shared<Picture>(); p->url = url; Bytes b = file; Read r = readFile(b); take(p, r, std::move(b)); known_[url] = p; keep(p); tell(p); }
}
