'use strict';

// Which game servers without players stop, and when. A server starts again in
// a few seconds when somebody wants to play, so an empty one is only worth its
// memory (100 to 800 MB) for a moment. dedicated.js asks this module.
//
//   next(slots, { kept, config, freeMB })   -> { slot, why } or null: the one to stop now
//   longestEmpty(slots, kept, ms)           -> the slot nobody has played on longest, or null
//   memoryShort(config, freeMB)             -> true when the PC has little left
//
// slots: dedicated.js GameSlots (idleFor(), state, failures, reserved).
// kept(slot): the server a "keep running" game always has; never stopped here.
// Reserved servers have their own, shorter time (lib/reservedservers.js).

const os = require('os');
const painterprocess = require('./painterprocess');
const reservedservers = require('./reservedservers');

const MINUTE = 60 * 1000;
const SHORT_IDLE_MS = MINUTE;      // memory is short: empty this long is enough
const ROOM_IDLE_MS = 20 * 1000;    // somebody waits for its place

// What the avatar painter takes counts as free: it ends by itself after a few
// minutes, and no game server should stop for a picture.
const freeMemoryMB = () => Math.round(os.freemem() / 1048576) + painterprocess.memoryMB();
const memoryShort = (config, freeMB = freeMemoryMB()) => Number(config.keepFreeMB) > 0 && freeMB < Number(config.keepFreeMB);

function longestEmpty(slots, kept, ms = ROOM_IDLE_MS) {
  return slots.filter((slot) => !kept(slot) && slot.idleFor() > ms).sort((a, b) => b.idleFor() - a.idleFor())[0] || null;
}

// One at a time: the next look, 10 seconds later, sees what that gave back.
function next(slots, { kept, config, freeMB = freeMemoryMB() }) {
  const idleMs = config.idleStopMinutes * MINUTE;
  for (const slot of slots) {
    if (kept(slot)) continue;
    if (slot.reserved) {
      if (slot.idleFor() > reservedservers.EMPTY_STOP_MS) return { slot, why: 'everybody left this reserved server' };
    } else if (idleMs > 0 && slot.idleFor() > idleMs) return { slot, why: `nobody has played for ${config.idleStopMinutes} minutes` };
    else if (slot.state === 'error' && slot.failures >= 3) return { slot, why: `it failed to start ${slot.failures} times` };
  }
  if (idleMs > 0 && memoryShort(config, freeMB)) {
    const slot = longestEmpty(slots.filter((other) => !other.reserved), kept, SHORT_IDLE_MS);
    if (slot) return { slot, why: `nobody plays and only ${freeMB} MB of memory are free` };
  }
  return null;
}

module.exports = { next, longestEmpty, memoryShort, freeMemoryMB, SHORT_IDLE_MS, ROOM_IDLE_MS };
