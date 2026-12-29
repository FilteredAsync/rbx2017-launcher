'use strict';

// The pictures of shirts, pants and T-shirts made here: a plain grey figure
// wearing the item, drawn on this server from the item's own picture (no
// graphics card, no packages), so what the shop shows is what it looks like
// and a maker cannot send another picture along.
//
//   clothpicture.draw('shirt'|'pants'|'tshirt', { width, height, data }, size) -> PNG bytes

const { encode } = require('./pictures');

// Where each side of a body part is on the 585x559 template: x, y, width,
// height. F front, B back, R/L the figure's own right and left, U top, D bottom.
const RECTS = {
  torso: { F: [231, 74, 128, 128], B: [427, 74, 128, 128], R: [165, 74, 64, 128], L: [361, 74, 64, 128], U: [231, 8, 128, 64], D: [231, 204, 128, 64] },
  right: { L: [19, 355, 64, 128], B: [85, 355, 64, 128], R: [151, 355, 64, 128], F: [217, 355, 64, 128], U: [217, 289, 64, 64], D: [217, 485, 64, 64] },
  left: { F: [308, 355, 64, 128], L: [374, 355, 64, 128], B: [440, 355, 64, 128], R: [506, 355, 64, 128], U: [308, 289, 64, 64], D: [308, 485, 64, 64] },
};
const PARTS = [
  { size: [2, 2, 1], at: [0, 0, 0], rects: RECTS.torso, wears: ['shirt', 'pants', 'tshirt'] },
  { size: [1, 2, 1], at: [-1.5, 0, 0], rects: RECTS.left, wears: ['shirt'] },
  { size: [1, 2, 1], at: [1.5, 0, 0], rects: RECTS.right, wears: ['shirt'] },
  { size: [1, 2, 1], at: [-0.5, -2, 0], rects: RECTS.left, wears: ['pants'] },
  { size: [1, 2, 1], at: [0.5, -2, 0], rects: RECTS.right, wears: ['pants'] },
];
const BODY = [205, 206, 208];
const TURN = 0.45; // the figure looks a little to the side, as avatars do
const LIGHT = [0.42, 0.72, -0.62];

// A part's six sides: corners as seen from outside (top left, top right,
// bottom right, bottom left) and the side's direction.
function sides([sx, sy, sz]) {
  const [x, y, z] = [sx / 2, sy / 2, sz / 2];
  return {
    F: [[[x, y, -z], [-x, y, -z], [-x, -y, -z], [x, -y, -z]], [0, 0, -1]], B: [[[-x, y, z], [x, y, z], [x, -y, z], [-x, -y, z]], [0, 0, 1]],
    R: [[[x, y, z], [x, y, -z], [x, -y, -z], [x, -y, z]], [1, 0, 0]], L: [[[-x, y, -z], [-x, y, z], [-x, -y, z], [-x, -y, -z]], [-1, 0, 0]],
    U: [[[x, y, z], [-x, y, z], [-x, y, -z], [x, y, -z]], [0, 1, 0]], D: [[[x, -y, -z], [-x, -y, -z], [-x, -y, z], [x, -y, z]], [0, -1, 0]],
  };
}

function draw(kind, picture, size = 420) {
  const scale = 3; // drawn three times as big, then averaged
  const n = size * scale;
  const color = new Float32Array(n * n * 4);
  const depth = new Float32Array(n * n).fill(Infinity);
  const [sin, cos] = [Math.sin(-TURN), Math.cos(-TURN)];
  const turn = ([x, y, z]) => [x * cos + z * sin, y, -x * sin + z * cos];
  const lens = n / 2 / Math.tan((26 * Math.PI) / 360);
  // The camera is in front of the figure (which looks to -Z), 15 studs away.
  const see = (point) => { const [x, y, z] = turn(point); const away = z + 15; return [n / 2 - (x / away) * lens, n / 2 - ((y + 0.35 - 0.0) / away) * lens, 1 / away]; };
  const shade = (normal) => { const [x, y, z] = turn(normal); const l = Math.hypot(...LIGHT); return Math.min(1, 0.62 + 0.42 * Math.max(0, (x * LIGHT[0] + y * LIGHT[1] + z * LIGHT[2]) / l)); };

  // corners: [point, u, v, light] each; look(u, v) -> [r, g, b, a] or null.
  function triangle(corners, look) {
    const p = corners.map(([point]) => see(point));
    const area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
    if (Math.abs(area) < 1e-6) return;
    const [x0, x1] = [Math.max(0, Math.floor(Math.min(p[0][0], p[1][0], p[2][0]))), Math.min(n - 1, Math.ceil(Math.max(p[0][0], p[1][0], p[2][0])))];
    const [y0, y1] = [Math.max(0, Math.floor(Math.min(p[0][1], p[1][1], p[2][1]))), Math.min(n - 1, Math.ceil(Math.max(p[0][1], p[1][1], p[2][1])))];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const [px, py] = [x + 0.5, y + 0.5];
      const b = ((px - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (py - p[0][1])) / area;
      const c = ((p[1][0] - p[0][0]) * (py - p[0][1]) - (px - p[0][0]) * (p[1][1] - p[0][1])) / area;
      const a = 1 - b - c;
      if (a < 0 || b < 0 || c < 0) continue;
      const w = a * p[0][2] + b * p[1][2] + c * p[2][2];
      const at = y * n + x;
      if (1 / w >= depth[at]) continue;
      const mix = (k) => (a * p[0][2] * corners[0][k] + b * p[1][2] * corners[1][k] + c * p[2][2] * corners[2][k]) / w;
      const light = mix(3);
      const over = look ? look(mix(1), mix(2)) : null;
      const cover = over ? over[3] / 255 : 0;
      depth[at] = 1 / w;
      for (let k = 0; k < 3; k++) color[at * 4 + k] = (BODY[k] * (1 - cover) + (over ? over[k] : 0) * cover) * light;
      color[at * 4 + 3] = 255;
    }
  }

  // The item's picture between its pixels, staying inside one side's part of it.
  function sampler([rx, ry, rw, rh]) {
    return (u, v) => {
      const x = Math.min(Math.max(rx + u * rw - 0.5, rx), rx + rw - 1);
      const y = Math.min(Math.max(ry + v * rh - 0.5, ry), ry + rh - 1);
      const [x0, y0] = [Math.floor(x), Math.floor(y)];
      const [x1, y1] = [Math.min(x0 + 1, rx + rw - 1), Math.min(y0 + 1, ry + rh - 1)];
      const [fx, fy] = [x - x0, y - y0];
      const out = [0, 0, 0, 0];
      for (const [sx, sy, part] of [[x0, y0, (1 - fx) * (1 - fy)], [x1, y0, fx * (1 - fy)], [x0, y1, (1 - fx) * fy], [x1, y1, fx * fy]]) {
        const at = (sy * picture.width + sx) * 4;
        const alpha = picture.data[at + 3] * part;
        for (let k = 0; k < 3; k++) out[k] += picture.data[at + k] * alpha;
        out[3] += alpha;
      }
      if (out[3] > 0) for (let k = 0; k < 3; k++) out[k] /= out[3];
      return out;
    };
  }

  for (const part of PARTS) {
    const worn = part.wears.includes(kind);
    for (const [side, [corners, normal]] of Object.entries(sides(part.size))) {
      let look = null;
      if (worn && kind !== 'tshirt') look = sampler(part.rects[side]);
      else if (worn && side === 'F') { // a T-shirt: its picture on the chest, as big as fits
        const most = Math.max(picture.width, picture.height);
        const [w, h] = [picture.width / most, picture.height / most];
        const inside = sampler([0, 0, picture.width, picture.height]);
        look = (u, v) => { const x = (u - (1 - w) / 2) / w; const y = (v - (1 - h) / 2) / h; return x < 0 || y < 0 || x > 1 || y > 1 ? null : inside(x, y); };
      }
      const light = shade(normal);
      const points = corners.map((corner, i) => [corner.map((value, k) => value + part.at[k]), [0, 1, 1, 0][i], [0, 0, 1, 1][i], light]);
      triangle([points[0], points[1], points[2]], look);
      triangle([points[0], points[2], points[3]], look);
    }
  }
  // The head: a rounded cylinder.
  const profile = [[0, 0.6], [0.34, 0.6], [0.5, 0.55], [0.58, 0.44], [0.61, 0.3], [0.61, -0.3], [0.58, -0.44], [0.5, -0.55], [0.34, -0.6], [0, -0.6]];
  const round = 40;
  const spot = (i, j) => {
    const angle = (j / round) * Math.PI * 2;
    const [r, y] = profile[i];
    const [before, after] = [profile[Math.max(0, i - 1)], profile[Math.min(profile.length - 1, i + 1)]];
    const slope = [before[1] - after[1], after[0] - before[0]];
    const long = Math.hypot(...slope) || 1;
    const normal = i === 0 ? [0, 1, 0] : i === profile.length - 1 ? [0, -1, 0] : [Math.cos(angle) * slope[0] / long, slope[1] / long, Math.sin(angle) * slope[0] / long];
    return [[Math.cos(angle) * r, 1.6 + y, Math.sin(angle) * r], 0, 0, shade(normal)];
  };
  for (let i = 0; i + 1 < profile.length; i++) for (let j = 0; j < round; j++) {
    triangle([spot(i, j), spot(i, j + 1), spot(i + 1, j + 1)], null);
    triangle([spot(i, j), spot(i + 1, j + 1), spot(i + 1, j)], null);
  }

  const data = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const sum = [0, 0, 0, 0];
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
      const at = ((y * scale + dy) * n + x * scale + dx) * 4;
      for (let k = 0; k < 4; k++) sum[k] += color[at + k];
    }
    const at = (y * size + x) * 4;
    for (let k = 0; k < 3; k++) data[at + k] = sum[3] ? Math.round((sum[k] / sum[3]) * 255) : 0;
    data[at + 3] = Math.round(sum[3] / (scale * scale));
  }
  return encode({ width: size, height: size, data });
}

module.exports = { draw, RECTS };
