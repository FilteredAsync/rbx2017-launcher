'use strict';

// What an uploaded sound is, from its own bytes:
//   read(bytes) -> { type: "mp3"|"ogg", seconds, bytes (without the title,
//   artist and cover picture notes of an MP3) } or null
// The 2017 engine plays MP3 and OGG Vorbis.

// kbit/s by the header's number: MPEG 1 layer 3, then MPEG 2 and 2.5 layer 3.
const RATES = [
  [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
];
const HERTZ = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

// An MP3 frame's header at this place -> { size, seconds } or null.
function frame(bytes, at) {
  if (at + 4 > bytes.length || bytes[at] !== 0xff || (bytes[at + 1] & 0xe6) !== 0xe2) return null; // layer 3 only
  const version = (bytes[at + 1] >> 3) & 3;
  const hertz = (HERTZ[version] || [])[(bytes[at + 2] >> 2) & 3];
  const rate = RATES[version === 3 ? 0 : 1][bytes[at + 2] >> 4];
  if (!hertz || !rate) return null;
  const samples = version === 3 ? 1152 : 576;
  return { size: Math.floor((samples / 8) * rate * 1000 / hertz) + ((bytes[at + 2] >> 1) & 1), seconds: samples / hertz };
}

function mp3(bytes) {
  let at = 0;
  if (bytes.toString('latin1', 0, 3) === 'ID3' && bytes.length > 10) {
    at = 10 + ((bytes[6] & 127) << 21 | (bytes[7] & 127) << 14 | (bytes[8] & 127) << 7 | (bytes[9] & 127));
  }
  // The first frame may stand a little further on; three in a row are no accident.
  const last = Math.min(bytes.length, at + 65536);
  for (; at < last; at++) {
    let next = at;
    let found = 0;
    for (; found < 3; found++) { const one = frame(bytes, next); if (!one) break; next += one.size; }
    if (found === 3) break;
  }
  if (at >= last) return null;
  let seconds = 0;
  let end = at;
  for (let one = frame(bytes, end); one; one = frame(bytes, end)) { seconds += one.seconds; end += one.size; }
  return { type: 'mp3', seconds, bytes: bytes.subarray(at, Math.min(end, bytes.length)) };
}

function ogg(bytes) {
  let rate = 0;
  let last = 0;
  let at = 0;
  while (at + 27 <= bytes.length && bytes.toString('latin1', at, at + 4) === 'OggS') {
    const segments = bytes[at + 26];
    const body = at + 27 + segments;
    if (body > bytes.length) return null;
    let size = 0;
    for (let i = 0; i < segments; i++) size += bytes[at + 27 + i];
    if (at === 0) {
      if (size < 16 || bytes.toString('latin1', body, body + 7) !== '\u0001vorbis') return null;
      rate = bytes.readUInt32LE(body + 12);
      if (!(rate >= 4000 && rate <= 192000)) return null;
    }
    const position = Number(bytes.readBigInt64LE(at + 6));
    if (position > last) last = position;
    at = body + size;
  }
  return rate && at <= bytes.length && last > 0 ? { type: 'ogg', seconds: last / rate, bytes: bytes.subarray(0, at) } : null;
}

const read = (bytes) => (bytes.length < 100 ? null : bytes.toString('latin1', 0, 4) === 'OggS' ? ogg(bytes) : mp3(bytes));

module.exports = { read };
