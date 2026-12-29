'use strict';

// Work on pictures (lib/pictures.js) in a thread of its own: reading and
// writing one takes up to half a second, and the web server has players waiting.
//
//   await cut(bytes, sizes, { margin, most })
//       a PNG without its empty border, square, once per size -> [PNG bytes]
//       most: how many times bigger the thing on it may get at most
//   await small(bytes, sizes)            the whole picture, once per size
//   await copies(bytes, sizes)           the same, not made square: JPEG, or PNG
//       when something shows through it
//   await finish(bytes, sizes, view)     a drawing of the 2017 engine (lib/painter.js)
//       -> { touches, pictures }; view: { keep, margin, fit, fixed, most, whole }
// Each answers null when the bytes are no picture it can read.

const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const jpeg = require('./jpeg');
const pictures = require('./pictures');

const NAME = 'rbx2017-pictures';
const IDLE_MS = 30000;
const LIMIT_MS = 60000; // for one picture

const middle = (box) => [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2];
const longest = (box) => Math.max(box.x1 - box.x0, box.y1 - box.y0);

const TASKS = {
  cut(picture, sizes, { margin = 0.04, most = 2 }) {
    const whole = Math.max(picture.width, picture.height);
    const box = pictures.used(picture);
    let edge = whole;
    let [x, y] = [picture.width / 2, picture.height / 2];
    if (box) {
      edge = Math.min(whole, Math.max(whole / most, longest(box) * (1 + 2 * margin)));
      if (edge < whole) [x, y] = middle(box);
    }
    return sizes.map((size) => pictures.encode(pictures.shrink(picture, size, { left: x - edge / 2, top: y - edge / 2, edge })));
  },

  small(picture, sizes) {
    const edge = Math.max(picture.width, picture.height);
    const at = { left: (picture.width - edge) / 2, top: (picture.height - edge) / 2, edge };
    return sizes.map((size) => pictures.encode(pictures.shrink(picture, size, at)));
  },

  copies(picture, sizes) {
    const { width, height, data } = picture;
    let through = false;
    for (let i = 3; i < data.length && !through; i += 4) through = data[i] < 250;
    const edge = Math.max(width, height);
    return sizes.map((wanted) => {
      const size = Math.min(wanted, edge);
      const square = pictures.shrink(picture, size, { edge });
      const [w, h] = [width, height].map((n) => Math.max(1, Math.round((n * size) / edge)));
      const copy = { width: w, height: h, data: Buffer.concat(Array.from({ length: h }, (_, y) => square.data.subarray(y * size * 4, (y * size + w) * 4))) };
      return through ? pictures.encode(copy) : jpeg.encode(copy, 86);
    });
  },

  // keep: the middle part (0..1) shown when everything fits in it. More than
  // that (wings, tall hats) gets a bigger square, moved no further than needed
  // and at most `most` times as big. fit: around what is there. fixed: as drawn.
  // whole: only when nothing is cut off at the edge.
  finish(picture, sizes, { keep = 1, margin = 0.02, fit = false, fixed = false, most = 1, whole = false }) {
    const W = picture.width;
    const box = pictures.used(picture);
    if (!box) return null; // nothing was drawn
    const touches = box.x0 === 0 || box.y0 === 0 || box.x1 === W || box.y1 === picture.height;
    if (touches && whole) return { touches, pictures: null };
    let edge = W * keep;
    let [x, y] = [W / 2, W / 2];
    if (fit) {
      edge = longest(box) * (1 + 2 * margin);
      [x, y] = middle(box);
    } else if (!fixed) {
      edge = Math.min(W, Math.max(edge, Math.min(longest(box) * (1 + 2 * margin), edge * most)));
      const half = edge / 2;
      const space = edge * margin;
      const place = (from, to) => {
        const [low, high] = [from - space + half, to + space - half];
        return high > low ? Math.min(high, Math.max(low, W / 2)) : Math.min(low, Math.max(high, W / 2));
      };
      [x, y] = [place(box.x0, box.x1), place(box.y0, box.y1)];
    }
    const at = { left: x - edge / 2, top: y - edge / 2, edge, multiplied: true };
    return { touches, pictures: sizes.map((size) => pictures.encode(pictures.shrink(picture, size, at))) };
  },
};

function work({ task, bytes, sizes, options }) {
  const picture = pictures.decode(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  return picture ? TASKS[task](picture, sizes, options || {}) : null;
}

if (!isMainThread && workerData === NAME) {
  parentPort.on('message', (message) => {
    let result = null;
    try { result = work(message); } catch (error) { result = null; }
    parentPort.postMessage(result);
  });
}

// --- the web server's side -------------------------------------------------------

let worker = null;
let answer = null; // takes the result of the picture being worked on
let idle = null;
let chain = Promise.resolve();

function stop() {
  clearTimeout(idle);
  if (worker) worker.terminate();
  worker = null;
}

function start() {
  const mine = new Worker(__filename, { workerData: NAME });
  const gone = () => {
    if (worker !== mine) return;
    worker = null;
    if (answer) answer(null);
  };
  mine.on('message', (result) => { if (worker === mine && answer) answer(result); });
  mine.on('error', gone);
  mine.on('exit', gone);
  mine.unref();
  worker = mine;
}

// One at a time.
function run(task, bytes, sizes, options) {
  const mine = chain.then(() => new Promise((resolve) => {
    clearTimeout(idle);
    if (!worker) start();
    const limit = setTimeout(() => { stop(); answer(null); }, LIMIT_MS);
    answer = (result) => {
      clearTimeout(limit);
      answer = null;
      idle = setTimeout(stop, IDLE_MS);
      idle.unref();
      resolve(result);
    };
    worker.postMessage({ task, bytes, sizes, options });
  }));
  chain = mine;
  return mine;
}

const buffers = (list) => (list ? list.map((bytes) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)) : null);

module.exports = {
  cut: async (bytes, sizes, options) => buffers(await run('cut', bytes, sizes, options)),
  small: async (bytes, sizes) => buffers(await run('small', bytes, sizes)),
  copies: async (bytes, sizes) => buffers(await run('copies', bytes, sizes)),
  finish: async (bytes, sizes, view) => {
    const result = await run('finish', bytes, sizes, view);
    return result && { touches: result.touches, pictures: buffers(result.pictures) };
  },
  stop,
};
