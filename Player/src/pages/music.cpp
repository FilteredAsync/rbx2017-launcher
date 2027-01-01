// The menu's music and its part of Settings > Theme: the server's, or the
// player's own files, those on shuffle.
#include "app/music.h"
#include "pages/settings.h"
#include "plat/sys.h"
using namespace ui;

static Json ownTrack; static bool covering; static N volumeBar, volumeWord, source, nowWord, list; static Part listPart;
double musicVolume() { if (store::has("musicVolume")) return std::max(0., std::min(100., toNumber(store::get("musicVolume")))); return store::get("music") == "off" ? 0 : 45; } // 0 is off. Launchers before 1.10 kept only on and off
static void setVolume(double v) { v = std::max(0., std::min(100., floor(v + .5))); store::set("musicVolume", str(v)); if (v > 0) store::set("musicVolumeLast", str(v)); updateMusic(); }
void toggleMusic() { double last = toNumber(store::get("musicVolumeLast")); setVolume(musicVolume() > 0 ? 0 : store::get("musicVolume") == "0" && last > 0 ? last : 45); } // M, Y on a controller and the bar's menu
static Json nextTrack(const Json& files, const Json& before) { vector<Json> can; for (auto& f : files.items()) if (files.size() < 2 || f["id"] != before["id"]) can.push_back(f); return can.empty() ? Json() : can[randomNumber() % can.size()]; }
static Json mine() { const Json& m = state["menuMusic"]; return m["files"].isList() ? m : with({{"source", "server"}, {"files", Json::list()}}); }

static void drawSound(const Json& m, bool own, bool have) {
  if (!volumeBar) return; double v = musicVolume(); if (!volumeBar->focused() || toNumber(volumeBar->value()) != v) volumeBar->setValue(str(v)); volumeWord->text(v ? str(v) + "%" : T("Off")); if (!source->focused()) source->setValue(own ? "own" : "server");
  nowWord->text(!have ? T("No music yet") : !v ? T("Off") : own && ownTrack ? ownTrack["name"].s() : T("The server’s music")); Json ids = Json::list({ownTrack["id"]}); for (auto& f : m["files"].items()) ids.push(f["id"]); listPart.box = list;
  listPart.draw(ids, [m](N box) { for (auto& f : m["files"].items()) { string id = f["id"].s(); N row = settingLine(box.get(), f["name"].s(), words(megabytes(f["size"].n())), button(T("Remove"), "btn-secondary btn-xs", [id] { Json left = music::remove(id); loop::post([left] { state.set("menuMusic", left); updateMusic(); setStatus("music-status", ""); }); })); row->addClass("music-file"); if (ownTrack["id"].s() == id) row->addClass("on"); row->tip(f["name"].s()); } });
}
void updateMusic() {
  double v = musicVolume(); Json m = mine(); bool own = m["source"].s() == "own" && m["files"].size(), have = own; string file; music::volume((float)(v / 100));
  if (own) { bool there = false; for (auto& f : m["files"].items()) there |= f["id"] == ownTrack["id"]; if (!there) ownTrack = nextTrack(m["files"], Json()); file = music::fileOf(ownTrack["id"].s()); } else { ownTrack = Json(); have = state["hasMusic"].b(); file = music::fileOf(""); }
  drawSound(m, own, have); if (!have || v <= 0 || state["play"]["active"].b() || covered()) { music::pause(); return; }
  music::play(file, !own || m["files"].size() == 1, [] { Json m = mine(); if (m["source"].s() == "own") { ownTrack = nextTrack(m["files"], ownTrack); updateMusic(); } });
}
static void take(const Json& m) { state.set("menuMusic", m); updateMusic(); }
static void addMusic() {
  setStatus("music-status", ""); auto picked = sys::pickFiles(launcher::mainWindow, "Add menu music", {{"Music", {"mp3", "ogg", "wav", "m4a"}}}, true); if (picked.empty()) { updateMusic(); return; }
  sys::work([picked] { Json r = music::add(picked); loop::post([r] {
    take(r["music"]); vector<string> skipped; for (auto& s : r["skipped"].items()) { string why = s["reason"].s(); skipped.push_back(s["name"].s() + " (" + (why == "type" ? T("not MP3, OGG, WAV or M4A") : why == "empty" ? T("empty") : why == "big" ? T("over 50 MB") : why == "full" ? T("you have 50 files") : why) + ")"); } if (!skipped.empty()) setStatus("music-status", T("Skipped {0}.", join(skipped, ", ")), "error"); }); });
}
void musicPages() {
  N box = settingsPart(themePanel.get(), T("Music")); volumeBar = el("input", "volume"); volumeBar->attr("type", "range")->attr("min", "0")->attr("max", "100")->attr("step", "5"); volumeBar->label(T("Music volume")); volumeBar->on(Ev::Input, [](Event&) { setVolume(toNumber(volumeBar->value())); }); volumeWord = el("span", "volume-value"); settingLine(box.get(), T("Volume"), volumeBar, volumeWord);
  source = select({{"server", T("The server’s")}, {"own", T("My own files")}}, "server", T("Menu music"), [](const string& v) { setStatus("music-status", ""); source->blur(); if (v == "own" && !mine()["files"].size()) loop::post(addMusic); else take(music::use(v)); }); settingLine(box.get(), T("Plays"), source, N()); // "My own" with nothing added yet: files first
  nowWord = el("span", "text-secondary"); settingLine(box.get(), T("Now"), nowWord, N()); N files = settingsPart(themePanel.get(), T("My Music")); list = el("div"); add(files, list, add(el("div", "button-row"), button(T("Add Music"), "btn-secondary btn-sm", addMusic), el("span", "text-secondary", T("MP3, OGG, WAV or M4A, up to 50 MB each")), statusText("music-status")));
}
