'use strict';

// Converting a game's place file for the 2017 engine (lib/placefile.js), and
// the report on it (lib/convertreport.js, shown on /manage). Once the
// converted file is stored, a throwaway game server checks it in the
// background (lib/convertcheck.js: scripts
// compile, the place loads and runs) and the report gets the results; one
// check at a time, none when config/host.json has "convertCheck": false.
// lib/routes.js uses it for uploads and "Convert again", with the steps
// /manage turned on or off for the game (lib/convertsettings.js) and the
// host's own rules before and after them (lib/converterrules.js).

const dgram = require('dgram');
const fs = require('fs');
const net = require('net');
const path = require('path');
const core = require('./core');
const placefile = require('./placefile');
const rbxbinary = require('./rbxbinary');
const unionshapes = require('./unionshapes');
const convertreport = require('./convertreport');
const convertcheck = require('./convertcheck');
const convertsettings = require('./convertsettings');
const gamepatches = require('./gamepatches');
const converterrules = require('./converterrules');

const CHECK_SECONDS = 15;
const ENGINE = '2017';

function checksOn() {
  const config = core.readJsonFile(core.rootPath('config', 'host.json')) || {};
  return config.convertCheck !== false;
}

// A free TCP port (SOAP) and a free UDP port (the check's game server).
function freeTcpPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function freeUdpPort() {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    socket.once('error', reject);
    socket.bind(0, () => {
      const { port } = socket.address();
      socket.close(() => resolve(port));
    });
  });
}

module.exports = function placeconvert({ assetBytes, log = () => {} }) {
  // Collision shapes for a place's unions, made from their meshes
  // (lib/unionshapes.js); unions without one keep the converter's old rule.
  async function unionShapes(xml) {
    try {
      return await unionshapes.buildShapes(placefile.unionsNeedingShapes(xml), assetBytes);
    } catch (error) {
      return new Map();
    }
  }

  // The fixes of the game this is (lib/gamefixes/), looked up in the file as it
  // was uploaded: the host's own rules may change what it is recognised by.
  const ownFixes = (xml, steps) => (steps && steps.gamePatches === false ? { place: [], scripts: [] } : gamepatches.forPlace(xml));

  // A place file (XML, or binary read into XML: lib/rbxbinary.js) through the
  // converter -> { bytes, notes, engine, counts, scripts }; bytes are what the
  // server stores (binary when it can). steps: which steps run
  // (convertsettings.stepsFor), else all. placeId: whose own rules run too
  // (null: a new game, which gets the rules for every game). ownRules: false
  // for a file that belongs to no game (Studio's templates).
  async function convert(bytes, { universeId = null, steps = null, placeId = null, ownRules = true } = {}) {
    const input = rbxbinary.placeXml(bytes);
    const rules = ownRules ? converterrules.forPlace(placeId) : [];
    const game = ownFixes(input.xml, steps);
    const fixed = converterrules.apply(input.xml, game.place);
    const fixNote = fixed.results.map((fix) => (fix.error ? `Fix not made: ${fix.name}: ${fix.error}` : fix.hits > 0 ? `Fixed: ${fix.name}` : `Fix not needed: ${fix.name}`));
    const before = converterrules.apply(fixed.output, rules.filter((rule) => rule.when === 'before'));
    const shapes = steps && steps.unionShapes === false ? new Map() : await unionShapes(before.output);
    const result = placefile.convertPlace(before.output, { universeId, engine: ENGINE, unionShapes: shapes, steps, gameFixes: game.scripts });
    const after = converterrules.apply(result.output, rules.filter((rule) => rule.when === 'after'));
    result.output = after.output;
    result.counts.rules = [...before.results, ...after.results].map((entry) => Object.assign(entry, { own: rules.find((rule) => rule.id === entry.id).games.length > 0 }));
    const used = result.counts.rules.filter((rule) => rule.hits > 0);
    const ruleNote = used.length > 0 ? [`Own rules: ${used.map((rule) => `${rule.name} (${rule.hits})`).join(', ')}`] : [];
    const off = convertsettings.off(steps);
    const offNote = off.length > 0 ? [`Turned off: ${off.map(convertsettings.labelOf).join(', ')}`] : [];
    const stored = rbxbinary.placeToStore(result.output);
    let scripts = [];
    try {
      // Each with whether the converter changed it (the check tells errors
      // the original had apart).
      const originals = new Map();
      const seen = new Map();
      const key = (x) => { const n = (seen.get(x.path) || 0) + 1; seen.set(x.path, n); return `${x.path}#${n}`; };
      for (const x of placefile.scriptsOf(input.xml)) originals.set(key(x), x.source);
      seen.clear();
      scripts = placefile.scriptsOf(result.output).map((x) => {
        const original = originals.get(key(x));
        return Object.assign({ path: x.path, className: x.className, source: x.source }, original === undefined ? {} : original !== x.source ? { original } : { unchanged: true });
      });
    } catch (error) { /* no compile check then */ }
    return { bytes: stored.bytes, notes: [...input.notes, ...fixNote, ...result.summary, ...ruleNote, ...offNote, ...stored.notes], engine: ENGINE, counts: result.counts, scripts };
  }

  // What one rule would change in a game's file (/manage, "Try it"), after
  // the rules that run before it -> { hits, error, samples }.
  function tryRule(bytes, rule, { steps = null, placeId = null, universeId = null } = {}) {
    let { xml } = rbxbinary.placeXml(bytes);
    const game = ownFixes(xml, steps);
    xml = converterrules.apply(xml, game.place).output;
    const rules = converterrules.forPlace(placeId);
    const at = rules.findIndex((other) => other.id === rule.id);
    const earlier = (at < 0 ? rules : rules.slice(0, at)).filter((other) => other.when === rule.when);
    if (rule.when === 'after') {
      xml = converterrules.apply(xml, rules.filter((other) => other.when === 'before' && other.id !== rule.id)).output;
      xml = placefile.convertPlace(xml, { universeId, engine: ENGINE, steps, gameFixes: game.scripts }).output;
    }
    const [result] = converterrules.apply(converterrules.apply(xml, earlier).output, [rule], { samples: 25 }).results;
    return { hits: result.hits, error: result.error, samples: result.samples };
  }

  // A model (Studio's Toolbox inserts it) through the same converter, for
  // 2017 Studio -> its XML.
  async function convertModel(bytes) {
    const input = rbxbinary.placeXml(bytes);
    return placefile.convertPlace(input.xml, { unionShapes: await unionShapes(input.xml) }).output;
  }

  const queue = [];
  let checking = false;

  async function runChecks() {
    if (checking) return;
    checking = true;
    try {
      while (queue.length > 0) {
        const job = queue.shift();
        // A newer conversion of the same place is waiting: skip this one.
        if (queue.some((other) => other.placeId === job.placeId)) continue;
        const rccDir = core.rootPath('Server');
        if (!core.isFile(path.join(rccDir, 'RCCService.exe'))) continue;
        let place;
        try { place = fs.readFileSync(job.file); } catch (error) { continue; }
        const started = Date.now();
        let result;
        try {
          result = await convertcheck.check({
            rccDir, place, scripts: job.scripts, seconds: CHECK_SECONDS,
            soapPort: await freeTcpPort(), gamePort: await freeUdpPort(),
          });
        } catch (error) {
          log(`check of place ${job.placeId} failed: ${error.message}`);
          continue;
        }
        // Still the report of this conversion?
        const current = convertreport.read(job.placeId);
        if (!current || current.convertedAt !== job.report.convertedAt) continue;
        const report = convertreport.build({ placeId: job.placeId, engine: ENGINE, convertedAt: job.report.convertedAt, counts: job.counts, check: result });
        convertreport.write(job.placeId, report);
        log(`place ${job.placeId} checked in ${Math.round((Date.now() - started) / 1000)} s: `
          + `${result.loads ? 'loads' : 'does not load'}, ${result.scriptsFailed === null ? '?' : result.scriptsFailed} of ${result.scripts} scripts fail to compile, ${result.runErrors.length} script errors`);
      }
    } finally {
      checking = false;
    }
  }

  // After the converted file is stored as the place's current file: its
  // report now, and the check in the background.
  function stored(placeId, converted, file) {
    const report = convertreport.build({ placeId, engine: converted.engine, counts: converted.counts, check: null });
    convertreport.write(placeId, report);
    if (!file || !checksOn()) return report;
    queue.push({ placeId: String(placeId), engine: converted.engine, counts: converted.counts, scripts: converted.scripts, file, report });
    setImmediate(() => runChecks().catch((error) => log(`converter check: ${error.message}`)));
    return report;
  }

  return { convert, tryRule, convertModel, stored, unionShapes };
};
