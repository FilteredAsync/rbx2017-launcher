// MP3 and M4A by Media Foundation (there since Windows 7, but not in every
// edition: then only WAV and Ogg play), and the way to the speakers.
#include "base/audio.h"
#include "plat/win.h"
#include <mmsystem.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#pragma comment(lib, "mfuuid.lib")

namespace audio {
template <class T> struct Com { T* p = nullptr; ~Com() { if (p) p->Release(); } T** operator&() { return &p; } T* operator->() { return p; } operator T*() const { return p; } };
struct Media : Source {
  Com<IMFSourceReader> reader; vector<int16_t> rest; size_t at = 0; bool ended = false;
  bool open(const string& file) {
    CoInitializeEx(nullptr, COINIT_MULTITHREADED); HMODULE plat = LoadLibraryExW(L"mfplat.dll", nullptr, LOAD_LIBRARY_AS_DATAFILE) ? LoadLibraryW(L"mfplat.dll") : nullptr, rw = plat ? LoadLibraryW(L"mfreadwrite.dll") : nullptr; if (!plat || !rw) return false;
    auto start = (HRESULT(WINAPI*)(ULONG, DWORD))GetProcAddress(plat, "MFStartup"); auto type = (HRESULT(WINAPI*)(IMFMediaType**))GetProcAddress(plat, "MFCreateMediaType"); auto make = (HRESULT(WINAPI*)(LPCWSTR, IMFAttributes*, IMFSourceReader**))GetProcAddress(rw, "MFCreateSourceReaderFromURL"); if (!start || !type || !make) return false;
    static bool started = SUCCEEDED(start(MF_SDK_VERSION << 16 | MF_API_VERSION, MFSTARTUP_LITE)); if (!started || FAILED(make(wide(file).c_str(), nullptr, &reader))) return false; const DWORD SOUND = (DWORD)MF_SOURCE_READER_FIRST_AUDIO_STREAM; reader->SetStreamSelection((DWORD)MF_SOURCE_READER_ALL_STREAMS, FALSE); reader->SetStreamSelection(SOUND, TRUE);
    Com<IMFMediaType> want, got; if (FAILED(type(&want))) return false; want->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Audio); want->SetGUID(MF_MT_SUBTYPE, MFAudioFormat_PCM); want->SetUINT32(MF_MT_AUDIO_BITS_PER_SAMPLE, 16); if (FAILED(reader->SetCurrentMediaType(SOUND, nullptr, want)) || FAILED(reader->GetCurrentMediaType(SOUND, &got))) return false;
    UINT32 r = 0, c = 0; got->GetUINT32(MF_MT_AUDIO_SAMPLES_PER_SECOND, &r); got->GetUINT32(MF_MT_AUDIO_NUM_CHANNELS, &c); rate = (int)r; channels = (int)c; return r >= 4000 && c >= 1 && c <= 8;
  }
  bool rewind() override { PROPVARIANT v; PropVariantInit(&v); v.vt = VT_I8; rest.clear(); at = 0; ended = false; return SUCCEEDED(reader->SetCurrentPosition(GUID_NULL, v)); }
  size_t read(int16_t* out, size_t frames) override {
    size_t want = frames * channels, done = 0;
    while (done < want) {
      if (at >= rest.size()) {
        rest.clear(); at = 0; if (ended) break; DWORD flags = 0; Com<IMFSample> s; if (FAILED(reader->ReadSample((DWORD)MF_SOURCE_READER_FIRST_AUDIO_STREAM, 0, nullptr, &flags, nullptr, &s)) || flags & (MF_SOURCE_READERF_ENDOFSTREAM | MF_SOURCE_READERF_ERROR)) ended = true; if (!s) continue;
        Com<IMFMediaBuffer> b; BYTE* d; DWORD n; if (FAILED(s->ConvertToContiguousBuffer(&b)) || FAILED(b->Lock(&d, nullptr, &n))) continue; rest.assign((int16_t*)d, (int16_t*)(d + n / 2 * 2)); b->Unlock(); continue;
      }
      size_t n = std::min(want - done, rest.size() - at); memcpy(out + done, &rest[at], n * 2); at += n; done += n;
    }
    return done / channels;
  }
};
std::unique_ptr<Source> system(const string& file) { auto m = std::make_unique<Media>(); if (!m->open(file)) return nullptr; return m; }

struct Wave : Out {
  HWAVEOUT out = nullptr; HANDLE bell = nullptr; int channels = 2; struct Part { WAVEHDR h = {}; vector<int16_t> d; }; Part parts[4]; int next = 0;
  ~Wave() { if (out) { waveOutReset(out); for (auto& p : parts) if (p.h.dwFlags & WHDR_PREPARED) waveOutUnprepareHeader(out, &p.h, sizeof p.h); waveOutClose(out); } if (bell) CloseHandle(bell); }
  bool open(int rate, int c) { channels = c; bell = CreateEventW(nullptr, FALSE, FALSE, nullptr); WAVEFORMATEX f = {WAVE_FORMAT_PCM, (WORD)c, (DWORD)rate, (DWORD)(rate * c * 2), (WORD)(c * 2), 16, 0}; return waveOutOpen(&out, WAVE_MAPPER, &f, (DWORD_PTR)bell, 0, CALLBACK_EVENT) == MMSYSERR_NOERROR; }
  bool write(const int16_t* d, size_t frames) override {
    Part& p = parts[next]; next = (next + 1) % 4; double from = ticksMs(); while (p.h.dwFlags & WHDR_INQUEUE) { WaitForSingleObject(bell, 200); if (ticksMs() - from > 3000) return false; } if (p.h.dwFlags & WHDR_PREPARED) waveOutUnprepareHeader(out, &p.h, sizeof p.h);
    p.d.assign(d, d + frames * channels); p.h = {}; p.h.lpData = (LPSTR)p.d.data(); p.h.dwBufferLength = (DWORD)(p.d.size() * 2); return waveOutPrepareHeader(out, &p.h, sizeof p.h) == MMSYSERR_NOERROR && waveOutWrite(out, &p.h, sizeof p.h) == MMSYSERR_NOERROR;
  }
};
std::unique_ptr<Out> speakers(int rate, int channels) { auto w = std::make_unique<Wave>(); if (!w->open(rate, channels)) return nullptr; return w; }
}
