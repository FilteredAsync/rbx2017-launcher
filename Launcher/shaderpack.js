'use strict';

// Shader packs (.radonfx): whole shaders of ours for the game graphics, in one
// file for the people we give it to. Made and signed by tools/shaders/pack.js.
//
//   RADONFX1 | signature, 64 bytes | length of the head, 4 bytes | head | shaders | picture
//
// The signature (ECDSA, P-256, SHA-256) is over everything but itself. The DLL
// in the game checks it too (tools/shaders/src/pack.cpp) and is what counts;
// here it is for a clear answer when a pack is imported. The key to check with is
// in effects/pack-key.txt; without that file there are no packs.
//
//   const { read, ownKey } = require('./shaderpack');
//   read(bytes, key) -> { id, name, author, version, about, base, sliders, picture } or an error to read

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAGIC = Buffer.from('RADONFX1');
const API = 1; // of what a pack finds in the DLL; both know the same number
const LIMITS = { file: 4 * 1024 * 1024, head: 16 * 1024, picture: 512 * 1024, sliders: 8 };
const BASES = ['low', 'medium', 'high', 'rays'];
const KEY_FILE = path.join(__dirname, 'effects', 'pack-key.txt');

const line = (text, most) => String(text || '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, most);

// 128 hex digits, a point of the curve -> a key, null: there is none.
function keyFrom(text) {
  const hex = String(text || '').trim();
  if (!/^[0-9a-f]{128}$/i.test(hex)) return null;
  const part = (from) => Buffer.from(hex.slice(from, from + 64), 'hex').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  try {
    return crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: part(0), y: part(64) }, format: 'jwk' });
  } catch (error) { return null; }
}
function ownKey() {
  try { return keyFrom(fs.readFileSync(KEY_FILE, 'utf8')); } catch (error) { return null; }
}

// What is signed: all but the signature.
const signedPart = (bytes) => Buffer.concat([bytes.subarray(0, MAGIC.length), bytes.subarray(MAGIC.length + 64)]);

const pictureType = (bytes) => (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])) ? 'image/png' : bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg' : null);

function read(bytes, key) {
  if (!key) throw new Error('This launcher has no shader packs yet.');
  if (bytes.length > LIMITS.file) throw new Error('That file is too big for a shader pack.');
  const from = MAGIC.length + 64 + 4;
  if (bytes.length < from || !bytes.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('That is not a shader pack.');
  const signature = bytes.subarray(MAGIC.length, MAGIC.length + 64);
  if (!crypto.verify('sha256', signedPart(bytes), { key, dsaEncoding: 'ieee-p1363' }, signature)) throw new Error('This shader pack is damaged or not one of ours.');
  const length = bytes.readUInt32LE(from - 4);
  const broken = () => new Error('This shader pack is broken.');
  if (length > LIMITS.head || from + length > bytes.length) throw broken();
  const pack = { id: '', name: '', author: '', version: '', about: '', base: '', sliders: [], picture: null };
  let [api, at, picture] = [0, from + length, 0];
  for (const row of bytes.subarray(from, from + length).toString('utf8').split('\n')) {
    const equals = row.indexOf('=');
    if (equals < 0) continue;
    const [name, value] = [row.slice(0, equals), row.slice(equals + 1)];
    if (name === 'api') api = Number(value);
    else if (name === 'code') at += Number(value);
    else if (name === 'picture') picture = Number(value);
    else if (name === 'slider') {
      const [label, min, max, start] = value.split('|').map((part, i) => (i ? Number(part) : line(part, 24)));
      if (!label || !(min < max) || !(start >= min && start <= max) || pack.sliders.length === LIMITS.sliders) throw broken();
      pack.sliders.push({ name: label, min, max, value: start });
    } else if (['id', 'name', 'author', 'version', 'base'].includes(name)) pack[name] = line(value, 40);
    else if (name === 'about') pack.about = line(value, 300);
  }
  if (api > API) throw new Error('This shader pack needs a newer launcher.');
  if (api < 1 || !/^[a-z0-9-]{1,32}$/.test(pack.id) || !pack.name || !BASES.includes(pack.base)) throw broken();
  if (picture > 0 && picture <= LIMITS.picture && at + picture <= bytes.length) {
    const data = bytes.subarray(at, at + picture);
    if (pictureType(data)) pack.picture = `data:${pictureType(data)};base64,${data.toString('base64')}`;
  }
  return pack;
}

module.exports = { MAGIC, API, LIMITS, BASES, KEY_FILE, keyFrom, ownKey, signedPart, pictureType, read };
