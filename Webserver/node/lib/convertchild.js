'use strict';

// Converting a big game needs gigabytes and up to a minute of one CPU: done
// in a process of its own, so the web server goes on answering, and all that
// memory is free again when the process ends (a worker thread's is not).
//
//   const { convert, convertModel } = require('./convertchild')({ assetBytes });
//   await convert(bytes, options)      a place: the answer of placeconvert.convert
//   await convertModel(bytes)          a model: the answer of modelconvert.convert
//   await tryRule(bytes, rule, options)   placeconvert.tryRule (/manage, "Try it")
//   await restoreValues(bytes, original)   restorevalues.restoreValues
//   await runningCopy(bytes, { whole, look })     scriptmodes.translatePlace
//   await scripts(list, { whole, classes })       scriptmodes.translate for each text
//
// bytes: the file's, or its path, which saves the web server a copy or two of
// a big one. One place and one model at a time, whoever asks; what comes
// meanwhile waits. A model does not wait for Roblox longer than "assets"
// seconds: unions whose mesh has not come by then keep a plain shape.
// Where no second process can be started, the work is done here, as before.
// When the web server ends, a conversion ends with it and nothing is stored.

const { fork } = require('child_process');
const fs = require('fs');
const os = require('os');

const LIMITS = {
  place: { memory: 6144, seconds: 30 * 60, waiting: 100 },
  model: { memory: 2048, seconds: 60, assets: 35, waiting: 8 },
  scripts: { memory: 512, seconds: 20, waiting: 20 },
};
const queues = Object.fromEntries(Object.keys(LIMITS).map((line) => [line, { last: Promise.resolve(), length: 0 }]));
const running = new Set();
const stopAll = () => { for (const child of running) child.kill('SIGKILL'); };

const WORK = {
  place: (bytes, options, assetBytes) => require('./placeconvert')({ assetBytes }).convert(bytes, options),
  model: (bytes, options, assetBytes) => require('./modelconvert').convert(bytes, (xml) => require('./placeconvert')({ assetBytes }).unionShapes(xml)),
  rule: (bytes, options, assetBytes) => require('./placeconvert')({ assetBytes }).tryRule(bytes, options.rule, options),
  values: (bytes, options) => require('./restorevalues').restoreValues(bytes, Buffer.from(options.original)),
  running: (bytes, options) => require('./scriptmodes').translatePlace(bytes, options),
  scripts: (bytes, options) => JSON.parse(bytes.toString('latin1')).map((text) => require('./scriptmodes').translate(text, options)),
};
const work = (kind, bytes, options, assetBytes) => WORK[kind](typeof bytes === 'string' ? fs.readFileSync(bytes) : Buffer.from(bytes), options, assetBytes);

// The flags this process was started with (the Windows 7 launcher's Node needs
// some; not the code of "node -e", which would start itself again and again),
// and room for a big game: a 32-bit Node keeps its own limit.
function nodeFlags(memory) {
  const own = process.execArgv.filter((flag) => /^--/.test(flag) && !/^--(?:inspect|max-old-space-size|eval|print)/.test(flag));
  return process.arch === 'ia32' ? own : [...own, `--max-old-space-size=${memory}`];
}

module.exports = function convertchild({ assetBytes, file = __filename }) {
  const here = async (kind, bytes, options) => work(kind, bytes, options, assetBytes);

  function run(kind, bytes, options, limit) {
    return new Promise((resolve, reject) => {
      let child;
      try {
        child = fork(file, ['--convert'], { serialization: 'advanced', execArgv: nodeFlags(limit.memory), windowsHide: true });
      } catch (error) {
        resolve(here(kind, bytes, options));
        return;
      }
      if (!process.listeners('exit').includes(stopAll)) process.on('exit', stopAll);
      running.add(child);
      let ready = false;
      let answer = null;
      const timer = setTimeout(() => { answer = answer || { error: 'Converting took too long.' }; child.kill('SIGKILL'); }, limit.seconds * 1000);
      let late = null;
      const tooLate = limit.assets ? new Promise((done) => { late = setTimeout(done, limit.assets * 1000, null); }) : null;
      const end = (code, signal) => {
        if (!running.delete(child)) return;
        clearTimeout(timer);
        clearTimeout(late);
        if (answer && answer.error) reject(new Error(answer.error));
        else if (answer) resolve(answer.result);
        else if (!ready) resolve(here(kind, bytes, options));
        else if (signal === 'SIGABRT' || code === 134) reject(new Error('This file is too big to convert: it needs more memory than there is.'));
        else reject(new Error(`The converter stopped (${signal || `exit code ${code}`}).`));
      };
      child.on('message', async (message) => {
        if (message.ready) { ready = true; bytes = null; return; }
        if (message.asset === undefined) { answer = message; return; }
        let asset = null;
        try { asset = await (tooLate ? Promise.race([assetBytes(message.asset), tooLate]) : assetBytes(message.asset)); } catch (error) { /* missing: the converter copes */ }
        if (child.connected) child.send({ asset: message.asset, bytes: asset }, () => {});
      });
      child.on('error', () => { if (child.pid === undefined) end(null, null); });
      child.on('close', end);
      child.send({ kind, bytes, options }, () => {});
    });
  }

  function inTurn(line, kind, bytes, options) {
    const queue = queues[line];
    if (queue.length >= LIMITS[line].waiting) return Promise.reject(new Error('Too many files are being converted. Try again in a minute.'));
    queue.length += 1;
    const next = queue.last.then(() => run(kind, bytes, options, LIMITS[line])).finally(() => { queue.length -= 1; });
    queue.last = next.then(() => {}, () => {}); // not the answer: it would stay in memory
    return next;
  }

  const back = (value) => (value && value.bytes ? Object.assign(value, { bytes: Buffer.from(value.bytes) }) : value);
  return {
    convert: (bytes, options) => inTurn('place', 'place', bytes, options).then(back),
    convertModel: (bytes) => inTurn('model', 'model', bytes, {}).then(back),
    tryRule: (bytes, rule, options) => inTurn('place', 'rule', bytes, Object.assign({}, options, { rule })),
    restoreValues: (bytes, original) => inTurn('place', 'values', bytes, { original }).then(back),
    runningCopy: (bytes, options) => inTurn('place', 'running', bytes, options).then(back),
    scripts: (list, options) => inTurn('scripts', 'scripts', Buffer.from(JSON.stringify(list), 'latin1'), options),
  };
};

// Ends this process when the web server is gone. The converter keeps the main
// thread busy for a minute at a time, so another thread looks.
const WATCH = `
  const parent = process.ppid;
  setInterval(() => {
    let there = process.ppid === parent;
    try { process.kill(parent, 0); } catch (error) { there = there && error.code === 'EPERM'; }
    if (!there) process.kill(process.pid, 'SIGKILL');
  }, 1000);`;

if (require.main === module && process.argv[2] === '--convert') {
  // The games go first: for the CPU, and when memory runs out.
  try { os.setPriority(10); } catch (error) { /* not allowed */ }
  try { fs.writeFileSync('/proc/self/oom_score_adj', '500'); } catch (error) { /* Windows */ }
  try { new (require('worker_threads').Worker)(WATCH, { eval: true }).unref(); } catch (error) { /* only 'disconnect' then */ }
  const waiting = new Map();
  const assetBytes = (asset) => new Promise((resolve) => {
    if (waiting.has(asset)) { waiting.get(asset).push(resolve); return; }
    waiting.set(asset, [resolve]);
    process.send({ asset });
  });
  const answer = (message) => process.send(message, () => process.disconnect());
  process.on('disconnect', () => process.exit(0)); // the web server is gone
  process.on('message', (message) => {
    if (message.asset !== undefined) {
      for (const done of waiting.get(message.asset) || []) done(message.bytes ? Buffer.from(message.bytes) : null);
      waiting.delete(message.asset);
      return;
    }
    Promise.resolve()
      .then(() => work(message.kind, message.bytes, message.options, assetBytes))
      .then((result) => answer({ result }), (error) => answer({ error: error.message }));
  });
  process.send({ ready: true });
}
