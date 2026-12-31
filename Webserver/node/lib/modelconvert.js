'use strict';

// A model file of any age -> one the 2017 Studio and games can read. Newer
// files hold kinds of values the 2017 engine doesn't know (longer physics
// numbers, tags, ZSTD): it calls them corrupted. So a model goes through the
// place converter and is stored as binary, as places are. A file that would
// grow too much on the way (long animations) gets only the binary repairs.
//
//   await convert(bytes, shapesFor) -> { bytes, how: "converted"|"repaired", notes }
//
// shapesFor(xml): what players bump into for unions whose own shape the 2017
// engine can't read (lib/placeconvert.js unionShapes); without it players walk
// through those.
//
// This can take seconds and gigabytes: run it with lib/convertchild.js
// (convertModel), never in the web server itself.

const apidump = require('./apidump');
const placefile = require('./placefile');
const rbxbinary = require('./rbxbinary');

const MAX_XML = 60 * 1024 * 1024;
const isXml = (bytes) => /^\s*(?:\ufeff)?(?:<\?xml[^>]*>\s*)?<roblox[\s>]/i.test(bytes.subarray(0, 400).toString('utf8'));
const isModel = (bytes) => rbxbinary.isBinary(bytes) || isXml(bytes);

async function convert(bytes, shapesFor = null) {
  if (!isModel(bytes)) throw new Error('This is not a Roblox model (.rbxm or .rbxmx).');
  // Without the list of what the engine knows, values are stored as the wrong kind.
  if (!apidump.get()) throw new Error('The server is missing apidump.txt, so it can\u2019t convert models.');
  const binary = rbxbinary.isBinary(bytes);
  const input = rbxbinary.placeXml(bytes);
  if (binary && input.xml.length > MAX_XML) return { bytes: rbxbinary.modelFor2017(bytes), how: 'repaired', notes: null };
  try {
    const unionShapes = shapesFor && ['Union', 'Intersect'].some((kind) => input.xml.includes(`class="${kind}Operation"`)) ? await shapesFor(input.xml) : new Map();
    const result = placefile.convertPlace(input.xml, { unionShapes, model: true });
    return { bytes: rbxbinary.placeToStore(result.output).bytes, how: 'converted', notes: result.summary };
  } catch (error) {
    if (!binary) throw error;
    return { bytes: rbxbinary.modelFor2017(bytes), how: 'repaired', notes: null };
  }
}

module.exports = { convert, isModel };
