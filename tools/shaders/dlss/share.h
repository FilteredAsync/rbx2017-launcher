// What the game's side (src/dlss.cpp, 32 bit) and the helper (helper.cpp,
// 64 bit) say to each other. The block is a piece of shared memory; it and two
// events, the fence and the game's process come to the helper as inherited
// handles, so nobody else can find them. The pictures are textures both have
// open on the same graphics card.
//
// The game never waits long: when no answer comes in time it goes on without.
#pragma once
#include <stdint.h>

static const uint32_t DLSS_SHARE = 0x31534c44; // "DLS1", changes with this file

enum DlssState : uint32_t { DlssStarting, DlssReady, DlssFailed };
enum DlssPicture { DlssColor, DlssDepth, DlssMotion, DlssFresh, DlssOut, DLSS_PICTURES };

struct DlssShare {
  uint32_t version;
  uint32_t cardLow; int32_t cardHigh; // the graphics card the game runs on (its LUID)
  // the game's
  uint32_t set;                       // counts up with every new set of pictures
  uint32_t width, height, preset;
  uint32_t picture[DLSS_PICTURES];    // shared handles
  uint32_t frame;                     // counts up: this one is asked for. Its pictures are done at fence 2 * frame
  float jitter[2], ms;
  uint32_t reset;
  uint32_t end;                       // 1: no longer needed
  // the helper's
  volatile uint32_t state;            // DlssState
  char problem[16];                   // card, driver, file, start, memory, run
  uint32_t code;                      // what NVIDIA's part said
  volatile uint32_t made;             // the set it is ready for
  volatile uint32_t answer;           // the frame that is on its way: done at fence 2 * frame + 1
  uint32_t memory;                    // on the card, in MB
};
