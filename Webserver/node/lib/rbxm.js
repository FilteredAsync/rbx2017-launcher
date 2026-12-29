'use strict';

// Minimal reader for binary Roblox model files (.rbxm, "<roblox!"), enough to
// pull the R6 CharacterMesh out of a body part asset.
//
// Today's body part files carry the CharacterMesh IDs as 64-bit numbers
// (property format 27) next to R15 folders full of newer classes; the 2017
// engine rejects the whole file ("Unexpected format 27 (expected 3)"). The
// web server rewrites them into a small XML model with only the
// CharacterMesh, which the 2017 engine reads.

function lz4Block(src, size) {
  const out = Buffer.alloc(size);
  let i = 0;
  let o = 0;
  while (i < src.length) {
    const token = src[i++];
    let literal = token >> 4;
    if (literal === 15) {
      let b;
      do { b = src[i++]; literal += b; } while (b === 255);
    }
    src.copy(out, o, i, i + literal);
    i += literal;
    o += literal;
    if (i >= src.length) break;
    const offset = src[i] | (src[i + 1] << 8);
    i += 2;
    let match = token & 15;
    if (match === 15) {
      let b;
      do { b = src[i++]; match += b; } while (b === 255);
    }
    match += 4;
    for (let k = 0; k < match; k++) {
      out[o] = out[o - offset];
      o++;
    }
  }
  return out.subarray(0, o);
}

// Interleaved, big-endian, zigzag-encoded integers (formats 3 and 27).
function readInterleaved(data, count, width) {
  const values = [];
  for (let n = 0; n < count; n++) {
    let value = 0n;
    for (let b = 0; b < width; b++) value = (value << 8n) | BigInt(data[b * count + n]);
    values.push((value >> 1n) ^ -(value & 1n));
  }
  return values;
}

function readUnsignedInterleaved(data, count) {
  const values = [];
  for (let n = 0; n < count; n++) {
    values.push(((data[n] << 24) | (data[count + n] << 16) | (data[2 * count + n] << 8) | data[3 * count + n]) >>> 0);
  }
  return values;
}

function readStrings(data, count) {
  const values = [];
  let p = 0;
  for (let n = 0; n < count && p + 4 <= data.length; n++) {
    const length = data.readUInt32LE(p);
    values.push(data.toString('utf8', p + 4, p + 4 + length));
    p += 4 + length;
  }
  return values;
}

// Returns [{ name, bodyPart, meshId, baseTextureId, overlayTextureId }] for
// each CharacterMesh in a binary model, or null if it is not one.
function characterMeshes(buffer) {
  if (buffer.length < 32 || buffer.toString('latin1', 0, 8) !== '<roblox!') return null;
  const classes = new Map();
  const meshes = new Map();
  let pos = 32;
  while (pos + 16 <= buffer.length) {
    const name = buffer.toString('latin1', pos, pos + 4);
    const compressed = buffer.readUInt32LE(pos + 4);
    const size = buffer.readUInt32LE(pos + 8);
    const body = pos + 16;
    let chunk;
    if (compressed === 0) {
      chunk = buffer.subarray(body, body + size);
      pos = body + size;
    } else {
      const data = buffer.subarray(body, body + compressed);
      if (data.length >= 4 && data.readUInt32BE(0) === 0x28b52ffd) return null; // zstd: not handled
      chunk = lz4Block(data, size);
      pos = body + compressed;
    }
    if (name === 'INST') {
      const classId = chunk.readUInt32LE(0);
      const length = chunk.readUInt32LE(4);
      const className = chunk.toString('latin1', 8, 8 + length);
      const count = chunk.readUInt32LE(9 + length);
      classes.set(classId, { className, count });
      if (className === 'CharacterMesh') {
        const list = [];
        for (let n = 0; n < count; n++) list.push({ name: 'CharacterMesh', bodyPart: 0, meshId: 0n, baseTextureId: 0n, overlayTextureId: 0n });
        meshes.set(classId, list);
      }
    } else if (name === 'PROP') {
      const classId = chunk.readUInt32LE(0);
      const list = meshes.get(classId);
      if (list) {
        const length = chunk.readUInt32LE(4);
        const property = chunk.toString('latin1', 8, 8 + length);
        const type = chunk[8 + length];
        const data = chunk.subarray(9 + length);
        const count = list.length;
        const target = { MeshId: 'meshId', BaseTextureId: 'baseTextureId', OverlayTextureId: 'overlayTextureId' }[property];
        if (target && (type === 0x1b || type === 0x03)) {
          readInterleaved(data, count, type === 0x1b ? 8 : 4).forEach((value, n) => { list[n][target] = value; });
        } else if (property === 'BodyPart' && type === 0x12) {
          readUnsignedInterleaved(data, count).forEach((value, n) => { list[n].bodyPart = value; });
        } else if (property === 'Name' && type === 0x01) {
          readStrings(data, count).forEach((value, n) => { list[n].name = value; });
        }
      }
    } else if (name === 'END\0') {
      break;
    }
  }
  return [...meshes.values()].flat();
}

function xmlEscape(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const INT32_MAX = 2147483647n;

// XML model with just the CharacterMeshes whose IDs fit the 2017 engine's
// 32-bit properties. One of only zeros is of a package made for R15 alone: the
// engine would paint some other texture over the body, so it goes too.
// Returns { xml, kept, skipped }.
function characterMeshXml(meshes) {
  let xml = '<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"'
    + ' xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">\n'
    + '\t<External>null</External>\n\t<External>nil</External>\n';
  let kept = 0;
  let skipped = 0;
  meshes.forEach((mesh) => {
    const ids = [mesh.meshId, mesh.baseTextureId, mesh.overlayTextureId];
    if (ids.every((id) => id === 0n)) return;
    if (ids.some((id) => id < 0n || id > INT32_MAX)) {
      skipped++;
      return;
    }
    xml += `\t<Item class="CharacterMesh" referent="RBX${kept}">\n\t\t<Properties>\n`
      + `\t\t\t<int name="BaseTextureId">${mesh.baseTextureId}</int>\n`
      + `\t\t\t<token name="BodyPart">${mesh.bodyPart}</token>\n`
      + `\t\t\t<int name="MeshId">${mesh.meshId}</int>\n`
      + `\t\t\t<string name="Name">${xmlEscape(mesh.name)}</string>\n`
      + `\t\t\t<int name="OverlayTextureId">${mesh.overlayTextureId}</int>\n`
      + '\t\t</Properties>\n\t</Item>\n';
    kept++;
  });
  return { xml: `${xml}</roblox>\n`, kept, skipped };
}

// The same for the engine's own avatar loading, which takes the "R6" or the
// "R15" folder of a body part file, whichever the character is: both, with
// what the 2017 engine reads. The R15 MeshParts keep their mesh, texture,
// size and attachments (the joints are built from those); newer classes in
// them (WrapTarget, SurfaceAppearance) go. null: not a body part.
function bodyPartXml(buffer) {
  const { read, contentId, r15Parts } = require('./modelreader');
  const model = read(buffer);
  if (!model) return null;
  let next = 0;
  const number = (value) => (Number.isFinite(value) ? String(value) : '0');
  const vector = (name, v) => `<Vector3 name="${name}"><X>${number(v.x)}</X><Y>${number(v.y)}</Y><Z>${number(v.z)}</Z></Vector3>`;
  const frame = (c) => {
    const { p, r } = c && c.p && c.r ? c : { p: [0, 0, 0], r: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
    return `<CoordinateFrame name="CFrame"><X>${number(p[0])}</X><Y>${number(p[1])}</Y><Z>${number(p[2])}</Z>`
      + r.map((value, n) => `<R${Math.floor(n / 3)}${n % 3}>${number(value)}</R${Math.floor(n / 3)}${n % 3}>`).join('') + '</CoordinateFrame>';
  };
  const item = (className, properties, children = '') => `<Item class="${className}" referent="RBX${next++}"><Properties>${properties}</Properties>${children}</Item>\n`;
  const text = (name, value) => `<string name="${name}">${xmlEscape(value)}</string>`;
  const content = (name, value) => {
    const id = contentId(value);
    return typeof id === 'string' ? `<Content name="${name}"><url>http://www.roblox.com/asset/?id=${id}</url></Content>` : `<Content name="${name}"><null></null></Content>`;
  };

  const meshes = model.filter((one) => one.className === 'CharacterMesh').slice(0, 1).map((one) => {
    const ids = ['MeshId', 'BaseTextureId', 'OverlayTextureId'].map((name) => [name, String(one.props[name] || 0)]);
    if (ids.some(([, id]) => !/^\d+$/.test(id) || BigInt(id) > INT32_MAX) || ids.every(([, id]) => Number(id) === 0)) return '';
    return item('CharacterMesh', `${text('Name', one.name)}<token name="BodyPart">${Number(one.props.BodyPart) || 0}</token>`
      + ids.map(([name, id]) => `<int name="${name}">${id}</int>`).join(''));
  }).join('');
  const parts = r15Parts(model).map((one) => {
    const { props } = one;
    const points = one.children.filter((child) => child.className === 'Attachment' && child.props.CFrame)
      .map((child) => item('Attachment', text('Name', child.name) + frame(child.props.CFrame))).join('');
    return item('MeshPart', text('Name', one.name) + content('MeshID', props.MeshID || props.MeshId) + content('TextureID', props.TextureID)
      + vector('size', props.size) + vector('InitialSize', props.InitialSize || props.size) + frame(null)
      + '<bool name="Anchored">false</bool><bool name="CanCollide">false</bool><token name="Material">256</token>'
      + ['Top', 'Bottom', 'Left', 'Right', 'Front', 'Back'].map((side) => `<token name="${side}Surface">0</token>`).join(''), points);
  }).join('');
  if (!meshes && !parts) return null;
  return '<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"'
    + ' xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">\n<External>null</External><External>nil</External>\n'
    + (meshes ? item('Folder', text('Name', 'R6'), meshes) : '') + (parts ? item('Folder', text('Name', 'R15'), parts) : '') + '</roblox>\n';
}

module.exports = { characterMeshes, characterMeshXml, bodyPartXml, lz4Block };
