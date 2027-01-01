// Sounds for the menu's music. WAV and Ogg Vorbis are read here; MP3 and M4A by
// what the system has for it (plat/*_audio.cpp).
#pragma once
#include "base/base.h"

namespace audio {
struct Source {
  int rate = 44100, channels = 2;
  virtual ~Source() {}
  virtual size_t read(int16_t* out, size_t frames) = 0; // 0: the end
  virtual bool rewind() = 0;
};
std::unique_ptr<Source> open(const string& file); // null: it can't be played here
std::unique_ptr<Source> vorbis(const string& file);
std::unique_ptr<Source> wav(const string& file);
void imdct(const float* in, float* out, int n);   // n / 2 values to n

// plat/
std::unique_ptr<Source> system(const string& file);
struct Out { virtual ~Out() {} virtual bool write(const int16_t* data, size_t frames) = 0; }; // waits while enough is on its way
std::unique_ptr<Out> speakers(int rate, int channels);
}
