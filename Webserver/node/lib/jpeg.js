'use strict';

// Writes a JPEG (baseline, color at half size), without packages:
//   encode({ width, height, data: RGBA }, quality) -> bytes
// For small copies of game pictures (lib/gamethumbs.js), which are about a
// tenth of the PNG that was uploaded.

const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];

// The tables of the JPEG standard (Annex K), in reading order.
const LUMA = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const CHROMA = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
  ...new Array(32).fill(99)];

// How many codes there are of 1 to 16 bits, and what they stand for.
const DC_LUMA = { counts: [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], values: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] };
const DC_CHROMA = { counts: [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0], values: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] };
const hex = (text) => [...Buffer.from(text, 'hex')];
const AC_LUMA = {
  counts: [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125],
  values: hex('01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a'
    + '535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5'
    + 'c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa'),
};
const AC_CHROMA = {
  counts: [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 119],
  values: hex('000102031104052131061241510761711322328108144291a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a'
    + '535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4'
    + 'c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9fa'),
};

// value -> [code, bits]
function codes({ counts, values }) {
  const table = [];
  let [code, at] = [0, 0];
  counts.forEach((count, n) => {
    for (let i = 0; i < count; i++) table[values[at++]] = [code++, n + 1];
    code <<= 1;
  });
  return table;
}

const COS = Array.from({ length: 8 }, (_, u) => Array.from({ length: 8 }, (__, x) => Math.cos(((2 * x + 1) * u * Math.PI) / 16) * (u ? 0.5 : Math.SQRT1_2 / 2)));

function encode({ width, height, data }, quality = 85) {
  const scale = quality < 50 ? 5000 / quality : 200 - quality * 2;
  const scaled = (table) => table.map((n) => Math.min(255, Math.max(1, Math.floor((n * scale + 50) / 100))));
  const tables = [scaled(LUMA), scaled(CHROMA)];
  const huffman = [[codes(DC_LUMA), codes(AC_LUMA)], [codes(DC_CHROMA), codes(AC_CHROMA)]];

  const out = [];
  const segment = (marker, body) => out.push(0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body);
  out.push(0xff, 0xd8);
  segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  tables.forEach((table, n) => segment(0xdb, [n, ...ZIGZAG.map((i) => table[i])]));
  segment(0xc0, [8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  [[0x00, DC_LUMA], [0x10, AC_LUMA], [0x01, DC_CHROMA], [0x11, AC_CHROMA]].forEach(([id, table]) => segment(0xc4, [id, ...table.counts, ...table.values]));
  segment(0xda, [3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0]);

  let [held, bits] = [0, 0];
  const write = (value, length) => {
    held = (held << length) | value;
    bits += length;
    while (bits >= 8) {
      const byte = (held >> (bits - 8)) & 255;
      out.push(byte);
      if (byte === 0xff) out.push(0);
      bits -= 8;
    }
    held &= (1 << bits) - 1;
  };
  const number = (n) => {
    const size = 32 - Math.clz32(Math.abs(n));
    return [size, n < 0 ? n + (1 << size) - 1 : n];
  };

  const rows = new Float64Array(64);
  const last = [0, 0, 0];
  function block(samples, part) {
    const kind = part ? 1 : 0;
    const [dc, ac] = huffman[kind];
    for (let y = 0; y < 8; y++) {
      for (let u = 0; u < 8; u++) {
        let sum = 0;
        for (let x = 0; x < 8; x++) sum += samples[y * 8 + x] * COS[u][x];
        rows[y * 8 + u] = sum;
      }
    }
    let empty = 0;
    for (let n = 0; n < 64; n++) {
      const at = ZIGZAG[n];
      const [u, v] = [at & 7, at >> 3];
      let sum = 0;
      for (let y = 0; y < 8; y++) sum += rows[y * 8 + u] * COS[v][y];
      let value = Math.round(sum / tables[kind][at]);
      if (n === 0) {
        [value, last[part]] = [value - last[part], value];
        const [size, rest] = number(value);
        write(...dc[size]);
        if (size) write(rest, size);
      } else if (value === 0) {
        empty++;
      } else {
        for (; empty > 15; empty -= 16) write(...ac[0xf0]);
        const [size, rest] = number(value);
        write(...ac[(empty << 4) | size]);
        write(rest, size);
        empty = 0;
      }
    }
    if (empty) write(...ac[0]);
  }

  // Squares of 16: four of brightness, one of each color. What is empty is white.
  const light = [0, 1, 2, 3].map(() => new Float64Array(64));
  const [blue, red] = [new Float64Array(64), new Float64Array(64)];
  for (let top = 0; top < height; top += 16) {
    for (let left = 0; left < width; left += 16) {
      blue.fill(0);
      red.fill(0);
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          const i = (Math.min(height - 1, top + y) * width + Math.min(width - 1, left + x)) * 4;
          const alpha = data[i + 3] / 255;
          const [r, g, b] = [0, 1, 2].map((n) => data[i + n] * alpha + 255 * (1 - alpha));
          light[(y >> 3) * 2 + (x >> 3)][(y & 7) * 8 + (x & 7)] = 0.299 * r + 0.587 * g + 0.114 * b - 128;
          const at = (y >> 1) * 8 + (x >> 1);
          blue[at] += (-0.168736 * r - 0.331264 * g + 0.5 * b) / 4;
          red[at] += (0.5 * r - 0.418688 * g - 0.081312 * b) / 4;
        }
      }
      light.forEach((samples) => block(samples, 0));
      block(blue, 1);
      block(red, 2);
    }
  }
  if (bits) write((1 << (8 - bits)) - 1, 8 - bits);
  out.push(0xff, 0xd9);
  return Buffer.from(out);
}

module.exports = { encode };
