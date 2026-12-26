'use strict';

// Which object of a game uses each missing asset, for /manage:
//
//   142376088, Epic Minigames, Workspace.Lobby.Radio.Sound (SoundId)
//
// The game's place file is searched for the asset's ID: in every text
// (sounds, textures, animations, StringValues), in IntValues and
// NumberValues, and in the scripts, with the line. A place takes well under a
// second, in a worker thread, and the answers are kept until its file changes.

const fs = require('fs');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');

const KEEP = 8;           // objects kept per asset; the rest are counted
const SEARCH_MS = 60 * 1000;
const WAIT_MS = 8 * 1000; // how long a page waits for a search

// --- searching one file ----------------------------------------------------------------------

// The IDs in a text -> [[id, where it starts]]. A short one counts only in an
// asset address: scripts are full of small numbers.
function idsIn(text, wanted) {
  const found = [];
  const pattern = /\d{3,15}/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const id = match[0].replace(/^0+/, '');
    if (!wanted.has(id)) continue;
    if (id.length < 6 && !/(?:id=|:\/\/)$/i.test(text.slice(Math.max(0, match.index - 16), match.index))) continue;
    found.push([id, match.index]);
  }
  return found;
}

const lineAt = (text, index) => {
  let line = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) line++;
  return line;
};

// A binary place or model -> Map(asset ID -> { count, objects }).
function search(bytes, wanted) {
  const binary = require('./rbxbinary');
  const { T } = binary;
  const { chunks, chunkData, refs, readValues } = binary.reader;
  const classes = new Map(); // class ID -> { name, refs }
  const names = new Map();   // referent -> Name
  const parents = new Map();
  const hits = [];           // { id, ref, className, property, line }

  for (const chunk of chunks(bytes)) {
    if (!['INST', 'PROP', 'PRNT'].includes(chunk.name)) continue;
    const data = chunkData(bytes, chunk);
    if (chunk.name === 'PRNT') {
      const count = data.readUInt32LE(1);
      const children = refs(data, 5, count);
      const above = refs(data, 5 + 4 * count, count);
      for (let i = 0; i < count; i++) parents.set(children[i], above[i]);
      continue;
    }
    const classId = data.readUInt32LE(0);
    const length = data.readUInt32LE(4);
    const text = data.toString('utf8', 8, 8 + length);
    if (chunk.name === 'INST') {
      const count = data.readUInt32LE(9 + length);
      classes.set(classId, { name: text, refs: refs(data, 13 + length, count) });
      continue;
    }
    const cls = classes.get(classId);
    if (!cls) continue;
    const type = data[8 + length];
    const note = (i, id, line) => hits.push({ id, ref: cls.refs[i], className: cls.name, property: text, line });
    if (type === T.String || type === T.ProtectedString) {
      let p = 9 + length;
      for (let i = 0; i < cls.refs.length && p + 4 <= data.length; i++) {
        const size = data.readUInt32LE(p);
        const value = data.toString('utf8', p + 4, p + 4 + size);
        p += 4 + size;
        if (text === 'Name') { names.set(cls.refs[i], value); continue; }
        if (size < 3) continue;
        const seen = new Set();
        for (const [id, at] of idsIn(value, wanted)) {
          if (seen.has(id)) continue;
          seen.add(id);
          note(i, id, text === 'Source' ? lineAt(value, at) : undefined);
        }
      }
    } else if (text === 'Value' && (cls.name === 'IntValue' || cls.name === 'NumberValue') && [T.Int32, T.Int64, T.Float64, T.Float32].includes(type)) {
      const values = readValues(type, data, 9 + length, cls.refs.length).col.v;
      for (let i = 0; i < cls.refs.length; i++) if (wanted.has(String(values[i]))) note(i, String(values[i]));
    }
  }

  const classOf = new Map();
  for (const cls of classes.values()) for (const ref of cls.refs) classOf.set(ref, cls.name);
  const pathOf = (ref) => {
    const parts = [];
    for (let at = ref; at !== undefined && at !== -1 && parts.length < 60; at = parents.get(at)) parts.unshift(names.get(at) || classOf.get(at) || '?');
    return parts.join('.');
  };
  // An object that is made of the asset says more than a script naming it.
  const rank = (hit) => (hit.line === undefined ? 0 : 1);
  const found = new Map();
  for (const hit of hits.sort((a, b) => rank(a) - rank(b))) {
    const entry = found.get(hit.id) || { count: 0, objects: [] };
    found.set(hit.id, entry);
    entry.count++;
    if (entry.objects.length >= KEEP) continue;
    entry.objects.push(Object.assign({ path: pathOf(hit.ref), className: hit.className, property: hit.property }, hit.line === undefined ? {} : { line: hit.line }));
  }
  return found;
}

function searchFile(file, wanted) {
  const binary = require('./rbxbinary');
  let bytes = fs.readFileSync(file);
  if (!binary.isBinary(bytes)) {
    if (!/^\s*<roblox[\s>]/.test(bytes.toString('latin1', 0, 64))) return new Map();
    bytes = binary.fromXml(bytes).bytes;
  }
  return search(bytes, wanted);
}

if (!isMainThread && workerData && workerData.assetObjects) {
  // The worker: jobs [{ file, ids }] -> one message each.
  for (const { file, ids } of workerData.assetObjects) {
    let found = [];
    try { found = [...searchFile(file, new Set(ids))]; } catch (error) { /* gone, or damaged */ }
    parentPort.postMessage(found);
  }
}

// --- the answers kept ------------------------------------------------------------------------

const kept = new Map(); // place ID -> { stamp, assets: Map(asset ID -> { count, objects }) }
let running = null;     // the search under way

function run(jobs) {
  return new Promise((resolve) => {
    const worker = new Worker(__filename, { workerData: { assetObjects: jobs.map(({ file, ids }) => ({ file, ids })) } });
    const timer = setTimeout(() => worker.terminate(), SEARCH_MS);
    let next = 0;
    worker.on('message', (found) => {
      const { entry, ids } = jobs[next++];
      const byId = new Map(found);
      for (const id of ids) entry.assets.set(id, byId.get(id) || { count: 0, objects: [] });
    });
    worker.on('error', () => {});
    worker.on('exit', () => { clearTimeout(timer); resolve(); });
  });
}

// Searches the places for the assets they asked for and were not searched
// for yet. wanted: Map(place ID -> [asset IDs]); fileOf(place ID) -> its file.
async function lookUp(wanted, fileOf) {
  if (running) await running;
  const jobs = [];
  for (const [placeId, assetIds] of wanted) {
    const file = fileOf(placeId);
    let stamp;
    try { stamp = file && `${file} ${fs.statSync(file).mtimeMs}`; } catch (error) { stamp = null; }
    if (!stamp) { kept.delete(placeId); continue; }
    let entry = kept.get(placeId);
    if (!entry || entry.stamp !== stamp) kept.set(placeId, entry = { stamp, assets: new Map() });
    const ids = assetIds.filter((id) => !entry.assets.has(id));
    if (ids.length) jobs.push({ file, ids, entry });
  }
  if (!jobs.length) return;
  running = run(jobs).finally(() => { running = null; });
  let timer;
  await Promise.race([running, new Promise((resolve) => { timer = setTimeout(resolve, WAIT_MS); })]);
  clearTimeout(timer);
}

// -> { count, objects }, or null while it was not searched for.
function of(placeId, assetId) {
  const entry = kept.get(String(placeId));
  return (entry && entry.assets.get(String(assetId))) || null;
}

module.exports = { search, searchFile, lookUp, of };
