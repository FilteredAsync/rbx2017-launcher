'use strict';

// Shader packs: whole shaders of ours in one signed file, for the people we
// give it to. README.md, "Shader packs", has what a pack can do.
//
//   node tools/shaders/pack.js key               once: makes config/shader-pack-key.pem (keep it, never share it)
//                                                and the public half, Launcher/effects/pack-key.txt (commit it,
//                                                then build.py: the DLL and the launcher only take packs of this key)
//   node tools/shaders/pack.js build FOLDER      FOLDER/pack.json and its shaders -> share/shader-packs/ID-VERSION.radonfx
//        [--out FILE] [--key FILE]
//        "picture" in pack.json: a PNG or JPEG for the launcher
//   node tools/shaders/pack.js show FILE         what is in one, and whether it is ours
//
// build needs a Windows SDK for fxc.exe.

const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { promisify } = require('util');
const shaderpack = require('../../Launcher/shaderpack.js');

const ROOT = path.join(__dirname, '..', '..');
const KEY = path.join(ROOT, 'config', 'shader-pack-key.pem');
const HLSL = path.join(__dirname, 'hlsl');

// The pictures a pass can read, as src/passes.cpp has them.
const PICTURES = {
  Picture: 'Texture2D<float4>', Depth: 'Texture2D<float>', HalfDepth: 'Texture2D<float>', Normal: 'Texture2D<float4>', Faces: 'Texture2D<float4>', Mask: 'Texture2D<float2>',
  ShadeRaw: 'Texture2D<float2>', Shade: 'Texture2D<float2>', ShadowRaw: 'Texture2D<float2>', Shadow: 'Texture2D<float2>', AirRaw: 'Texture2D<float4>', Air: 'Texture2D<float4>',
  Lit: 'Texture2D<float4>', Change: 'Texture2D<float4>', Skyline: 'Texture2D<float4>', SkylineLast: 'Texture2D<float4>', Mirror: 'Texture2D<float4>', MirrorSharp: 'Texture2D<float4>', Wide: 'Texture2D<float>',
  Bounce: 'Texture2D<float4>', BounceDepth: 'Texture2D<float>', BounceLast: 'Texture2D<float4>', BounceDepthLast: 'Texture2D<float>', Glow: 'Texture2D<float4>', Below: 'Texture2D<float4>',
  Light: 'Texture3D<float4>', SunMap: 'Texture2DArray<float>', Sunny: 'Texture2D<float>', Now: 'Texture2D<float4>',
};
const FORMATS = { r8: 'float', rg8: 'float2', rgba8: 'float4', r16f: 'float', rg16f: 'float2', rgba16f: 'float4', rg11b10f: 'float3', r32f: 'float' };
const LEVELS = ['low', 'medium', 'high', 'rays'];
// The passes of a level, in their order: from which level on, what they read
// (a pack's own pass gets the same unless it says something else) and write.
// Without "out" there is only an "after".
const STEPS = {
  start: {}, depth: {},
  normal: { in: 'Depth', out: ['float4'] },
  round: { from: 1, in: 'Depth,Normal', out: ['float4'] },
  shade: { in: 'Depth,Normal,HalfDepth', out: ['float2'] },
  shadeblur: { in: 'ShadeRaw', out: ['float2'] },
  shadow: { from: 1, in: 'Depth,Normal,Light,SunMap,Sunny', out: ['float2'] },
  shadowblur: { from: 2, in: 'ShadowRaw,Depth,Normal', out: ['float2'] },
  air: { from: 1, in: 'Depth,Light,SunMap,Sunny', out: ['float4'] },
  airblur: { from: 1, in: 'AirRaw', out: ['float4'] },
  light: { in: 'Picture,Depth,Faces,Shade,Light,Shadow,Mask,Below', out: ['float4', 'float4'] },
  skyline: { from: 2, in: 'Depth,Picture,SkylineLast', out: ['float4'] },
  mirror: { from: 1, in: 'Depth,Faces,Lit,Mask,Skyline,Light', out: ['float4', 'float'] },
  mirrorblur: { from: 2, in: 'Mirror,Wide,Depth,Faces', out: ['float4'] },
  mirrorblur2: { from: 2, in: 'MirrorSharp,Wide,Depth,Faces', out: ['float4'] },
  bounce: { from: 3, in: 'Depth,Normal,Lit,Mask,BounceLast,BounceDepthLast', out: ['float4', 'float'] },
  glowin: { in: 'Lit,Mask,Depth', out: ['float4'] }, glow: {},
  final: { in: 'Picture,Lit,Depth,Faces,Glow,Mask,Air,Mirror,Bounce,BounceDepth,Light', out: ['float4'] },
};

const oneLine = (text, most) => String(text === undefined ? '' : text).replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, most);

function makeKey() {
  const publicFile = shaderpack.KEY_FILE;
  if (!fs.existsSync(KEY)) {
    if (fs.existsSync(publicFile)) throw new Error(`${path.relative(ROOT, publicFile)} is there, but not its private half, config/shader-pack-key.pem. Copy that one here. Only when it is lost for good: delete the .txt and run this again. Packs made before then stop working.`);
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    fs.mkdirSync(path.dirname(KEY), { recursive: true });
    fs.writeFileSync(KEY, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
    console.log(`Made ${path.relative(ROOT, KEY)}. Keep a copy somewhere safe and never share it.`);
  }
  fs.writeFileSync(publicFile, `${publicHalf(fs.readFileSync(KEY))}\n`);
  console.log(`Wrote ${path.relative(ROOT, publicFile)}. Now: python tools/shaders/build.py`);
}
function publicHalf(pem) {
  const { x, y } = crypto.createPublicKey(pem).export({ format: 'jwk' });
  return Buffer.concat([Buffer.from(x, 'base64'), Buffer.from(y, 'base64')]).toString('hex');
}

function findFxc() {
  const bin = path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Windows Kits', '10', 'bin');
  const versions = fs.existsSync(bin) ? fs.readdirSync(bin).filter((name) => /^10\./.test(name)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })) : [];
  const found = versions.map((name) => path.join(bin, name, 'x86', 'fxc.exe')).filter((file) => fs.existsSync(file)).pop();
  if (!found) throw new Error('fxc.exe is missing: install a Windows SDK.');
  return found;
}

// pack.json -> what goes into the head, and per pass the HLSL in front of its file.
function plan(folder) {
  const info = JSON.parse(fs.readFileSync(path.join(folder, 'pack.json'), 'utf8'));
  const bad = (what) => { throw new Error(`pack.json: ${what}`); };
  const level = LEVELS.indexOf(info.base);
  if (!/^[a-z0-9-]{1,32}$/.test(info.id || '')) bad('id has to be small letters, digits and "-"');
  for (const key of ['name', 'author', 'version']) if (!oneLine(info[key], 40)) bad(`${key} is missing`);
  if (!/^[0-9A-Za-z.-]{1,20}$/.test(info.version)) bad('version should look like 1.0');
  if (level < 0) bad(`base has to be one of ${LEVELS.join(', ')}`);
  const rows = [`api=${shaderpack.API}`, `id=${info.id}`, `name=${oneLine(info.name, 40)}`, `author=${oneLine(info.author, 40)}`, `version=${info.version}`, `about=${oneLine(info.about, 300)}`, `base=${info.base}`];

  let words = '';
  const sliders = info.sliders || [];
  if (sliders.length > shaderpack.LIMITS.sliders) bad(`${shaderpack.LIMITS.sliders} sliders at most`);
  sliders.forEach((slider, i) => {
    const { name, use, min, max, value } = slider;
    if (!oneLine(name, 24) || /\|/.test(name) || !/^[A-Z]\w{0,30}$/.test(use || '') || ![min, max, value].every(Number.isFinite) || !(min < max && value >= min && value <= max)) bad(`slider ${i + 1} is not right: { "name", "use", "min", "max", "value" }`);
    rows.push(`slider=${oneLine(name, 24)}|${min}|${max}|${value}`);
    words += `#define ${use} (PackSliders[${i >> 2}].${'xyzw'[i & 3]})\n`;
  });

  const targets = info.targets || {};
  for (const [name, { size, format, keep }] of Object.entries(targets)) {
    if (!/^[A-Z][A-Za-z0-9]{0,23}$/.test(name) || PICTURES[name]) bad(`target ${name}: another name, please`);
    if (!/^(?:1\/(?:1|2|4|8|16|32)|\d{1,4}x\d{1,4})$/.test(size || '')) bad(`target ${name}: size is "1/4" of the picture, or "512x512"`);
    if (!FORMATS[format]) bad(`target ${name}: format is one of ${Object.keys(FORMATS).join(', ')}`);
    rows.push(`target=${name}|${size}|${format}|${keep ? 'keep' : ''}`);
  }

  const read = (name) => {
    const target = targets[name.replace(/\.last$/, '')];
    if (target && name.endsWith('.last') && !target.keep) bad(`${name}: the target needs "keep": true`);
    const type = target ? `Texture2D<${FORMATS[target.format]}>` : PICTURES[name];
    if (!type) bad(`there is no picture ${name}`);
    return type;
  };
  const steps = Object.keys(STEPS);
  const shaders = (info.passes || []).map((pass, i) => {
    const step = pass.instead || pass.after;
    const known = STEPS[step];
    if (!known || !pass.file || Boolean(pass.instead) === Boolean(pass.after)) bad(`pass ${i + 1}: "file" and one of "instead" and "after" (${steps.join(', ')})`);
    if (level < (known.from || 0)) bad(`pass ${i + 1}: ${info.base} has no ${step}`);
    if (pass.instead && !known.out) bad(`pass ${i + 1}: ${step} can only have something after it`);
    const reads = pass.in || (pass.instead ? known.in.split(',') : []);
    const writes = pass.instead ? [] : pass.out || [];
    if (reads.length > 12 || (!pass.instead && (writes.length < 1 || writes.length > 2))) bad(`pass ${i + 1}: 12 pictures "in" and one or two "out"`);
    for (const name of writes) if (!targets[name] && !(name === 'Now' && steps.indexOf(step) >= steps.indexOf('final') && writes[0] === 'Now')) bad(`pass ${i + 1}: it can only draw into the pack's own targets, and after final into Now`);
    const types = pass.instead ? known.out : writes.map((name) => (name === 'Now' ? 'float4' : FORMATS[targets[name].format]));
    let head = `#define Q ${level + 1}\n#include "common.hlsli"\ncbuffer Pack : register(b1) { float4 PackSliders[2]; float4 PackState; };\n#define HISTORY PackState.x // 0: the pictures of the last frame are empty\n${words}`;
    reads.forEach((name, at) => { head += `${read(name)} ${name.replace('.last', 'Last')} : register(t${at});\n`; });
    types.forEach((type, at) => { head += `RWTexture2D<${type}> Out${at ? at + 1 : ''} : register(u${at});\n`; });
    rows.push(`pass=${pass.instead ? 'instead' : 'after'}|${step}|${pass.once ? 'once' : ''}|${i}|${reads.join(',')}|${writes.join(',')}`);
    return { file: pass.file, head };
  });
  if (!shaders.length) bad('there are no passes');
  return { info, rows, shaders };
}

// The rows of the head, the compiled shaders and the picture -> the signed file.
function seal(rows, codes, picture, pem) {
  const sizes = [...codes.map((code) => `code=${code.length}`), ...(picture ? [`picture=${picture.length}`] : [])];
  const text = Buffer.from(`${[...rows, ...sizes].join('\n')}\n`);
  if (text.length > shaderpack.LIMITS.head) throw new Error('pack.json is too long.');
  const length = Buffer.alloc(4);
  length.writeUInt32LE(text.length);
  const rest = Buffer.concat([length, text, ...codes, ...(picture ? [picture] : [])]);
  const signature = crypto.sign('sha256', Buffer.concat([shaderpack.MAGIC, rest]), { key: pem, dsaEncoding: 'ieee-p1363' });
  return Buffer.concat([shaderpack.MAGIC, signature, rest]);
}

async function build(folder, { out = null, key = KEY } = {}) {
  const { info, rows, shaders } = plan(folder);
  if (!fs.existsSync(key)) throw new Error(`There is no key (${key}): node tools/shaders/pack.js key`);
  const fxc = findFxc();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'radonpack-'));
  try {
    const codes = await Promise.all(shaders.map(async ({ file, head }, i) => {
      const [source, made] = [path.join(work, `${i}.hlsl`), path.join(work, `${i}.cso`)];
      fs.writeFileSync(source, `${head}#line 1 "${file}"\n${fs.readFileSync(path.join(folder, file), 'utf8')}`);
      const args = ['/nologo', '/O3', '/Qstrip_debug', '/Qstrip_reflect', '/T', 'cs_5_0', '/E', 'main', '/I', HLSL, '/I', path.resolve(folder), '/Fo', made, source];
      await promisify(execFile)(fxc, args, { windowsHide: true }).catch((error) => { throw new Error(`${file}:\n${`${error.stdout}${error.stderr}`.trim()}`); });
      return fs.readFileSync(made);
    }));
    const picture = info.picture ? fs.readFileSync(path.join(folder, info.picture)) : null;
    if (picture && (!shaderpack.pictureType(picture) || picture.length > shaderpack.LIMITS.picture)) throw new Error('The picture has to be a PNG or JPEG of 512 KB at most.');
    const pem = fs.readFileSync(key);
    const bytes = seal(rows, codes, picture, pem);
    shaderpack.read(bytes, shaderpack.keyFrom(publicHalf(pem))); // it can be read again, or this throws
    const target = path.resolve(out || path.join(ROOT, 'share', 'shader-packs', `${info.id}-${info.version}.radonfx`));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
    return { file: target, bytes: bytes.length, passes: shaders.length };
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}

module.exports = { build, plan, seal, publicHalf, findFxc, STEPS, PICTURES };

if (require.main === module) {
  const [what, file, ...rest] = process.argv.slice(2);
  const option = (name) => { const at = rest.indexOf(name); return at < 0 ? undefined : rest[at + 1]; };
  (async () => {
    if (what === 'key') makeKey();
    else if (what === 'build' && file) {
      const key = option('--key');
      const made = await build(file, { out: option('--out'), key });
      console.log(`${made.file}, ${made.passes} passes, ${Math.ceil(made.bytes / 1024)} KB`);
      const ours = fs.existsSync(shaderpack.KEY_FILE) ? fs.readFileSync(shaderpack.KEY_FILE, 'utf8').trim() : '';
      if (ours !== publicHalf(fs.readFileSync(key || KEY))) console.log('Launchers built from here do not take it: its key is not the one in Launcher/effects/pack-key.txt.');
    } else if (what === 'show' && file) {
      const { picture, ...pack } = shaderpack.read(fs.readFileSync(file), shaderpack.ownKey());
      console.log(Object.assign(pack, { picture: Boolean(picture) }));
    } else throw new Error('node tools/shaders/pack.js key | build FOLDER [--out FILE] [--key FILE] | show FILE');
  })().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
