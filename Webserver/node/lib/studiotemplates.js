'use strict';

// The game templates on Studio's start page (studio/start.html): Roblox's own
// public template places, in the order the 2017 page had them. Nothing of them
// ships with this server: the place and its picture are downloaded the first
// time somebody asks, and kept in the asset cache (templates/).
//
// Roblox has saved most of them again since 2017, so they go through the
// converter once. That takes seconds, so it runs in a worker thread: the
// server keeps answering its games.
//
// Baseplate is this server's own (studio.js editScriptFor): Roblox's has the
// look of a later year.

const fs = require('fs');
const path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');

const TEMPLATES = [
  { id: 0, name: 'Baseplate', type: 'generic' },
  { id: 95206192, name: 'Flat Terrain', type: 'generic' },
  { id: 520390648, name: 'Village', type: 'theme' },
  { id: 203810088, name: 'Castle', type: 'theme' },
  { id: 366130569, name: 'Suburban', type: 'theme' },
  { id: 215383192, name: 'Racing', type: 'gameplay' },
  { id: 264719325, name: 'Pirate Island', type: 'theme' },
  { id: 366120910, name: 'Western', type: 'theme' },
  { id: 203783329, name: 'City', type: 'theme' },
  { id: 203812057, name: 'Obby', type: 'gameplay' },
  { id: 379736082, name: 'Starting Place', type: 'theme' },
  { id: 301530843, name: 'Line Runner', type: 'gameplay' },
  { id: 92721754, name: 'Capture The Flag', type: 'gameplay' },
  { id: 203885589, name: 'Combat', type: 'gameplay' },
];
const CONVERT_MS = 3 * 60 * 1000;
const PICTURE_AGAIN_MS = 10 * 60 * 1000;

if (!isMainThread && workerData && workerData.template) {
  // The worker: converts one file. The files its unions need come from the
  // main thread, which has the asset cache and its queue.
  const waiting = new Map();
  let next = 1;
  parentPort.on('message', ({ id, bytes }) => { waiting.get(id)(bytes ? Buffer.from(bytes) : null); waiting.delete(id); });
  const assetBytes = (assetId) => new Promise((resolve) => {
    waiting.set(next, resolve);
    parentPort.postMessage({ id: next++, assetId });
  });
  require('./placeconvert')({ assetBytes }).convert(Buffer.from(workerData.template), { ownRules: false })
    .then(({ bytes }) => parentPort.postMessage({ bytes }), (error) => parentPort.postMessage({ error: error.message }));
}

module.exports = function studiotemplates({ assetBytes, httpGet, log = () => {} }) {
  const core = require('./core');
  const find = (id) => TEMPLATES.find((template) => template.id === Number(id)) || null;
  const fileOf = (id, extension) => path.join(core.cacheDir('templates'), `${id}.${extension}`);

  function convert(bytes) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(__filename, { workerData: { template: bytes } });
      const timer = setTimeout(() => finish(reject, new Error('it took too long')), CONVERT_MS);
      function finish(settle, value) {
        clearTimeout(timer);
        settle(value);
        worker.terminate();
      }
      worker.on('message', async (message) => {
        if (message.assetId !== undefined) {
          const asset = await Promise.resolve(assetBytes(message.assetId)).catch(() => null);
          worker.postMessage({ id: message.id, bytes: asset });
        } else if (message.error) finish(reject, new Error(message.error));
        else finish(resolve, Buffer.from(message.bytes));
      });
      worker.on('error', (error) => finish(reject, error));
      worker.on('exit', () => finish(reject, new Error('the converter stopped')));
    });
  }

  // One download or conversion at a time per file, whoever asks.
  const busy = new Map();
  function once(key, work) {
    if (!busy.has(key)) busy.set(key, work().finally(() => busy.delete(key)));
    return busy.get(key);
  }

  // The template ready for 2017 -> its file, or an Error. Made again after a
  // server update (which may bring a better converter).
  function place(id) {
    const file = fileOf(id, 'rbxl');
    if (core.mtimeMs(file) > core.mtimeMs(path.join(__dirname, 'placefile.js'))) return Promise.resolve(file);
    return once(`place ${id}`, async () => {
      const started = Date.now();
      const original = await assetBytes(id);
      if (!original) {
        if (core.isFile(file)) return file; // the one from before the update
        throw new Error('it could not be downloaded');
      }
      if (!core.writeFileAtomic(file, await convert(original))) throw new Error('it could not be saved');
      log(`template ${find(id).name} converted in ${((Date.now() - started) / 1000).toFixed(1)} s`);
      return file;
    });
  }

  // Its picture -> a file, or null (the page then draws a plain tile).
  let noPicturesUntil = 0;
  function picture(id) {
    const file = fileOf(id, 'png');
    if (core.isFile(file)) return Promise.resolve(file);
    if (Date.now() < noPicturesUntil) return Promise.resolve(null);
    return once('pictures', async () => {
      const missing = TEMPLATES.filter((template) => template.id > 0 && !core.isFile(fileOf(template.id, 'png'))).map((template) => template.id);
      const list = await httpGet(`https://thumbnails.roblox.com/v1/assets?assetIds=${missing.join(',')}&size=384x216&format=Png&returnPolicy=PlaceHolder`, {}, 15000);
      const ready = JSON.parse(list.body.toString('utf8')).data.filter((entry) => entry.state === 'Completed' && /^https:\/\/[a-z0-9.-]+\.rbxcdn\.com\//.test(entry.imageUrl));
      await Promise.all(ready.map(async (entry) => {
        const image = await httpGet(entry.imageUrl, {}, 15000);
        if (image.status === 200 && image.body.length > 100 && image.body.toString('latin1', 1, 4) === 'PNG') core.writeFileAtomic(fileOf(entry.targetId, 'png'), image.body);
      }));
    }).catch((error) => log(`template pictures: ${error.message}`)).then(() => {
      if (core.isFile(file)) return file;
      noPicturesUntil = Date.now() + PICTURE_AGAIN_MS;
      return null;
    });
  }

  return { list: () => TEMPLATES.map((template) => ({ ...template })), find, place, picture };
};
