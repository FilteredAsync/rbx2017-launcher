'use strict';

// What the launcher does not need of Electron, taken out after packing
// (electron-builder's afterPack; the other languages go by package.json's
// electronLanguages). Kept: vk_swiftshader.dll (avatars in 3D without a
// graphics card), d3dcompiler_47.dll (with one), ffmpeg.dll (Electron does
// not start without it).

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const NOT_NEEDED = [
  'dxcompiler.dll', 'dxil.dll', // Direct3D 12 shaders, for WebGPU only
  'resources/default_app.asar', // Electron's own welcome page
  'debug.log', // left in the folder by an Electron that ran there
];
const LICENSES = 'LICENSES.chromium.html';

// A .zip with this one file, which Windows opens by itself.
function zipOf(name, data) {
  const packed = zlib.deflateRawSync(data, { level: 9 });
  const title = Buffer.from(name);
  const common = Buffer.alloc(26);
  common.writeUInt16LE(20, 0); // version needed
  common.writeUInt16LE(8, 4); // deflate
  common.writeUInt16LE(0x21, 8); // 1 January 1980: the same build gives the same file
  common.writeUInt32LE(zlib.crc32(data), 10);
  common.writeUInt32LE(packed.length, 14);
  common.writeUInt32LE(data.length, 18);
  common.writeUInt16LE(title.length, 22);
  const head = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), common, title, packed]);
  const entry = Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, Buffer.alloc(14), title]);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(entry.length, 12);
  end.writeUInt32LE(head.length, 16);
  return Buffer.concat([head, entry, end]);
}

function trim(dir) {
  for (const name of NOT_NEEDED) fs.rmSync(path.join(dir, name), { force: true });
  const licenses = path.join(dir, LICENSES);
  if (fs.existsSync(licenses)) {
    fs.writeFileSync(path.join(dir, 'LICENSES.chromium.zip'), zipOf(LICENSES, fs.readFileSync(licenses)));
    fs.rmSync(licenses);
  }
}

const afterPack = async (context) => trim(context.appOutDir);

module.exports = { trim, zipOf, afterPack, default: afterPack };
