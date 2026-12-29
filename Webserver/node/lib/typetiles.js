'use strict';

// Pictures for things that have none of their own (models, animations, sounds,
// meshes, plugins, scripts, unions): a plain tile with a drawing of what it is,
// for the Toolbox, Studio's pages and the lists on the website.
//
//   typetiles.tile(type)   PNG bytes, or null for a type that has its own pictures
//
// Drawn here from the shapes below, 100 x 100 each, so there is no picture file
// to ship. Greys that stand out on a light and on a dark page.

const pictures = require('./pictures');

const SIZE = 420;
const SCALE = 3; // drawn bigger, then averaged
const BACK = [235, 237, 239];
const [LIGHT, MIDDLE, DARK] = [[178, 187, 195], [138, 149, 159], [99, 110, 120]];

const circle = (x, y, r, steps = 48) => Array.from({ length: steps }, (unused, i) => [x + r * Math.cos((i * 2 * Math.PI) / steps), y + r * Math.sin((i * 2 * Math.PI) / steps)]);
// A thick line with round ends, as shapes.
function line(color, width, ...points) {
  const shapes = points.map(([x, y]) => [color, circle(x, y, width / 2, 24)]);
  for (let i = 1; i < points.length; i++) {
    const [[x0, y0], [x1, y1]] = [points[i - 1], points[i]];
    const length = Math.hypot(x1 - x0, y1 - y0) || 1;
    const [dx, dy] = [((y1 - y0) / length) * (width / 2), (-(x1 - x0) / length) * (width / 2)];
    shapes.push([color, [[x0 + dx, y0 + dy], [x1 + dx, y1 + dy], [x1 - dx, y1 - dy], [x0 - dx, y0 - dy]]]);
  }
  return shapes;
}

const cube = [
  [LIGHT, [[50, 20], [77, 34], [50, 48], [23, 34]]],
  [MIDDLE, [[23, 34], [50, 48], [50, 80], [23, 66]]],
  [DARK, [[77, 34], [50, 48], [50, 80], [77, 66]]],
];
const figure = [
  ...line(LIGHT, 3.5, [14, 40], [26, 40]), ...line(LIGHT, 3.5, [10, 52], [25, 52]), ...line(LIGHT, 3.5, [14, 64], [26, 64]),
  ...line(MIDDLE, 7, [56, 39], [43, 43], [37, 54]), ...line(MIDDLE, 8, [51, 58], [40, 68], [31, 80]),
  ...line(DARK, 10, [57, 38], [51, 57]),
  ...line(DARK, 7, [58, 39], [66, 50], [78, 47]), ...line(DARK, 8, [52, 58], [65, 65], [62, 81]),
  [DARK, circle(62, 24, 8.5)],
];
const note = [
  [DARK, [[37, 28], [75, 20], [75, 33], [37, 41]]], [DARK, [[37, 30], [42.5, 30], [42.5, 71], [37, 71]]], [DARK, [[69.5, 24], [75, 24], [75, 63], [69.5, 63]]],
  [DARK, circle(33, 71, 9.5)], [DARK, circle(65.5, 63, 9.5)],
];
// A ball of flat triangles.
const ball = (() => {
  const ring = (r, turn) => Array.from({ length: 6 }, (unused, i) => [50 + r * Math.sin(((i + turn) * Math.PI) / 3), 50 - r * Math.cos(((i + turn) * Math.PI) / 3)]);
  const [outer, inner] = [ring(31, 0), ring(17, 0.5)];
  const tones = [[190, 198, 205], [172, 181, 189], [128, 139, 149], [106, 117, 127], [99, 110, 120], [146, 156, 165]];
  const shapes = [];
  for (let i = 0; i < 6; i++) {
    const next = (i + 1) % 6;
    const dim = (by) => tones[i].map((value) => Math.max(0, value - by));
    shapes.push([tones[i], [outer[i], outer[next], inner[i]]], [dim(12), [outer[next], inner[i], inner[next]]], [dim(-10), [inner[i], inner[next], [50, 50]]]);
  }
  return shapes;
})();
const plug = [
  ...line(MIDDLE, 6, [50, 66], [50, 78], [50, 84]),
  [DARK, [[37, 18], [44, 18], [44, 36], [37, 36]]], [DARK, [[56, 18], [63, 18], [63, 36], [56, 36]]],
  [MIDDLE, [[27, 34], [73, 34], [73, 42], [27, 42]]],
  [DARK, [[31, 42], [69, 42], [69, 52], [62, 64], [56, 68], [44, 68], [38, 64], [31, 52]]],
];
const page = [
  [LIGHT, [[28, 17], [60, 17], [73, 30], [73, 83], [28, 83]]], [DARK, [[60, 17], [73, 30], [60, 30]]],
  ...[[42, 62], [51, 52], [60, 62], [69, 48]].flatMap(([y, to], i) => line(DARK, 4, [i === 1 || i === 2 ? 42 : 36, y], [to, y])),
];
const both = circle(59, 41, 19, 96).filter(([x, y]) => x < 60 && y > 40); // from the bottom around to the left
const union = [
  [MIDDLE, [[24, 40], [60, 40], [60, 76], [24, 76]]], [DARK, circle(59, 41, 19)],
  [LIGHT, [[60, 40], [60, 59.97], ...both, [40.03, 40]]],
];
const SHAPES = { 3: note, 4: ball, 5: page, 10: cube, 24: figure, 38: plug, 39: union, 40: ball };

// One shape: every pixel whose middle is inside.
function fill({ width, height, data }, points, [r, g, b]) {
  const zoom = width / 100;
  const at = points.map(([x, y]) => [x * zoom, y * zoom]);
  const ys = at.map(([, y]) => y);
  for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(height, Math.ceil(Math.max(...ys))); y++) {
    const cuts = [];
    for (let i = 0; i < at.length; i++) {
      const [[x0, y0], [x1, y1]] = [at[i], at[(i + 1) % at.length]];
      if ((y0 <= y + 0.5) !== (y1 <= y + 0.5)) cuts.push(x0 + ((y + 0.5 - y0) / (y1 - y0)) * (x1 - x0));
    }
    cuts.sort((a, c) => a - c);
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      for (let x = Math.max(0, Math.ceil(cuts[i] - 0.5)); x < Math.min(width, cuts[i + 1] - 0.5); x++) {
        const to = (y * width + x) * 4;
        data[to] = r; data[to + 1] = g; data[to + 2] = b; data[to + 3] = 255;
      }
    }
  }
}

const made = new Map();
function tile(type) {
  const shapes = SHAPES[Number(type)];
  if (!shapes) return null;
  if (!made.has(shapes)) {
    const edge = SIZE * SCALE;
    const canvas = { width: edge, height: edge, data: Buffer.alloc(edge * edge * 4) };
    for (let i = 0; i < canvas.data.length; i += 4) { canvas.data[i] = BACK[0]; canvas.data[i + 1] = BACK[1]; canvas.data[i + 2] = BACK[2]; canvas.data[i + 3] = 255; }
    for (const [color, points] of shapes) fill(canvas, points, color);
    made.set(shapes, pictures.encode(pictures.shrink(canvas, SIZE)));
  }
  return made.get(shapes);
}

module.exports = { tile };
