'use strict';

// Charts, drawn as SVG at the box's own width so text is never stretched, and
// drawn again when the box changes size.
//
//   timeChart(box, { points: [{ t, v }], before, ... })   one line over time, with a tooltip
//   worldMap(box, { countries, ... })                      countries shaded by their share
//   shareBars(rows)                                        a ranked list with bars
//   sparkline(values)                                      a small line for a table cell

// Round steps for an axis up to `top`: 0, 5, 10, 15 ...
function axisSteps(peak, whole) {
  const most = Math.max(peak, whole ? 4 : 1e-9);
  const power = 10 ** Math.floor(Math.log10(most / 4));
  let step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => most / n <= 4.001);
  if (whole) step = Math.max(1, Math.ceil(step));
  const steps = [];
  for (let value = 0; value < most + step * 0.999; value += step) steps.push(Math.round(value * 1000) / 1000);
  return steps;
}
const shortNumber = (value) => (value >= 1e6 ? `${+(value / 1e6).toFixed(1)}M` : value >= 1e4 ? `${+(value / 1e3).toFixed(1)}K` : number(value));

const drawn = new WeakMap(); // box -> redraw()
const resized = new ResizeObserver((entries) => {
  for (const { target, contentRect } of entries) {
    const chart = drawn.get(target);
    if (chart && contentRect.width && (Math.abs(target.clientWidth - chart.width) > 1 || (chart.fill && Math.abs(target.clientHeight - chart.height) > 1))) chart.draw();
  }
});

// options: points [{ t: ms, v: number | null }] (null: nothing known, the line breaks),
// before: the same number of values from the period before, or null; name: "New users";
// unit(v) for the tooltip, axis(v) for the scale, time(t) for the tooltip, tick(t, i) for
// the bottom labels (null: none there); empty: what null means; extra(i): more tooltip lines.
function timeChart(box, options) {
  const chart = { width: 0, draw: null, at: null, fill: options.height === 'fill' };
  const { points, before = null, name, unit = number, axis = shortNumber, time, tick, empty = 'Nothing known', extra = null, height = 240, whole = true } = options;
  const known = points.filter((point) => point.v !== null);
  const peak = Math.max(0, ...known.map((point) => point.v), ...(before || []).filter((value) => value !== null));
  const steps = axisSteps(peak, whole);
  const top = steps[steps.length - 1];
  const tip = h('div', { class: 'chart-tip', role: 'status', hidden: true });

  chart.draw = () => {
    const space = window.getComputedStyle(box);
    const W = Math.max(260, Math.round((box.clientWidth || 800) - parseFloat(space.paddingLeft) - parseFloat(space.paddingRight)));
    chart.width = box.clientWidth;
    // 'fill': as tall as the box (which the drawing doesn't stretch).
    const H = height === 'fill' ? Math.max(200, box.clientHeight) : height;
    chart.height = H;
    const left = Math.max(26, 10 + Math.max(...steps.map((value) => axis(value).length)) * 7);
    const right = 10;
    const bottom = 24;
    const plot = H - bottom - 8;
    const span = W - left - right;
    const x = (i) => left + (points.length < 2 ? span / 2 : (i / (points.length - 1)) * span);
    const y = (value) => 8 + plot - (value / top) * plot;
    const first = known[0];
    const last = known[known.length - 1];
    const drawing = svg('svg', {
      viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'chart-svg', role: 'img', tabindex: 0,
      'aria-label': known.length ? `${name}, ${time(first.t)} to ${time(last.t)}. Highest ${unit(Math.max(...known.map((point) => point.v)))}. Arrow keys read each point.` : `${name}: ${empty}`,
    });
    for (const value of steps) {
      drawing.append(svg('line', { x1: left, x2: W - right, y1: y(value), y2: y(value), class: value === 0 ? 'base' : 'grid' }),
        svg('text', { x: left - 8, y: y(value) + 4, class: 'axis', 'text-anchor': 'end' }, axis(value)));
    }
    // Labels along the bottom: as many of the wanted ones as fit.
    const wanted = points.map((point, i) => [i, tick(point.t, i)]).filter(([, text]) => text);
    const every = Math.max(1, Math.ceil(wanted.length / Math.max(2, Math.floor(span / 64))));
    wanted.filter((item, i) => i % every === 0).forEach(([i, text]) => {
      const at = x(i);
      drawing.append(svg('text', { x: at, y: H - 6, class: 'axis', 'text-anchor': at < left + 16 ? 'start' : at > W - right - 20 ? 'end' : 'middle' }, text));
    });

    const runs = (values) => {
      const out = [];
      let run = [];
      values.forEach((value, i) => {
        if (value === null) { if (run.length) out.push(run); run = []; } else run.push([x(i), y(value)]);
      });
      if (run.length) out.push(run);
      return out;
    };
    const path = (run) => run.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`).join('');
    if (before) for (const run of runs(before)) if (run.length > 1) drawing.append(svg('path', { d: path(run), class: 'line before' }));
    for (const run of runs(points.map((point) => point.v))) {
      if (run.length === 1) { drawing.append(svg('circle', { cx: run[0][0], cy: run[0][1], r: 3, class: 'spot' })); continue; }
      drawing.append(svg('path', { d: `${path(run)}L${run[run.length - 1][0].toFixed(1)} ${y(0)}L${run[0][0].toFixed(1)} ${y(0)}Z`, class: 'area' }),
        svg('path', { d: path(run), class: 'line' }));
    }
    const cross = svg('g', { visibility: 'hidden' });
    drawing.append(cross);

    const show = (i) => {
      chart.at = i;
      const { t, v } = points[i];
      const at = x(i);
      cross.setAttribute('visibility', 'visible');
      cross.replaceChildren(svg('line', { x1: at, x2: at, y1: 8, y2: 8 + plot, class: 'cross' }),
        ...[before && before[i] !== null && before[i] !== undefined && svg('circle', { cx: at, cy: y(before[i]), r: 4, class: 'spot before' }),
          v !== null && svg('circle', { cx: at, cy: y(v), r: 4.5, class: 'spot' })].filter(Boolean));
      tip.hidden = false;
      tip.replaceChildren(h('div', { class: 'tip-time', text: time(t) }), h('b', { text: v === null ? empty : unit(v) }), ...(extra ? extra(i).filter(Boolean) : []));
      const room = tip.offsetWidth + 14;
      tip.style.left = `${at + room > W ? Math.max(0, at - room) : at + 14}px`;
    };
    const hide = () => { chart.at = null; tip.hidden = true; cross.setAttribute('visibility', 'hidden'); };
    drawing.addEventListener('pointermove', (event) => {
      const px = event.clientX - drawing.getBoundingClientRect().left;
      show(Math.max(0, Math.min(points.length - 1, Math.round(((px - left) / span) * (points.length - 1)))));
    });
    drawing.addEventListener('pointerleave', hide);
    drawing.addEventListener('blur', hide);
    drawing.addEventListener('keydown', (event) => {
      const end = points.length - 1;
      const from = chart.at === null ? (event.key === 'ArrowLeft' ? end + 1 : -1) : chart.at;
      const to = { ArrowLeft: Math.max(0, from - 1), ArrowRight: Math.min(end, from + 1), Home: 0, End: end }[event.key];
      if (event.key === 'Escape') hide();
      if (to === undefined || !points.length) return;
      event.preventDefault();
      show(to);
    });
    box.replaceChildren(drawing, tip);
    if (chart.at !== null && chart.at < points.length) show(chart.at);
  };
  const old = drawn.get(box);
  if (old && old.at !== null && box.matches(':hover')) chart.at = old.at;
  drawn.set(box, chart);
  resized.observe(box);
  chart.draw();
}

// --- the country map ----------------------------------------------------------------------------

// The darkness steps of the map, by share of the users whose country is known.
const MAP_STEPS = [[0.02, 'Under 2%'], [0.05, '2 to 5%'], [0.1, '5 to 10%'], [0.25, '10 to 25%'], [Infinity, 'Over 25%']];
const mapStep = (part) => MAP_STEPS.findIndex(([limit]) => part < limit) + 1;

const regionNames = (() => { try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch (error) { return null; } })();
const countryName = (code) => { try { return (regionNames && regionNames.of(code)) || code; } catch (error) { return code; } };

// countries: [{ code, name, users, share }]; point(code | null): the pointer is on a
// country with users (the list beside the map lights up). -> { light(code | null) }
function worldMap(box, countries, point) {
  const byCode = new Map(countries.map((country) => [country.code, country]));
  const shapes = new Map();
  const map = svg('svg', { viewBox: `0 0 ${WORLD.width} ${WORLD.height}`, class: 'map-svg', role: 'img', 'aria-label': countries.length ? `World map of users. Most are in ${countries.slice(0, 3).map((country) => country.name).join(', ')}.` : 'World map of users' });
  const tip = h('div', { class: 'chart-tip map-tip', hidden: true });
  const add = (code, node) => {
    const country = byCode.get(code);
    node.setAttribute('class', `land${country ? ` m${mapStep(country.share)}` : ''}`);
    node.dataset.code = code;
    shapes.set(code, node);
    return node;
  };
  const land = svg('g', {});
  for (const [code, d] of Object.entries(WORLD.paths)) land.append(add(code, svg('path', { d })));
  // Small places get a dot, only when somebody is there.
  const dots = svg('g', { class: 'map-dots' });
  for (const [code, [x, y]] of Object.entries(WORLD.dots)) if (byCode.has(code)) dots.append(add(code, svg('circle', { cx: x, cy: y, r: 11 })));
  const outline = svg('g', { class: 'map-outline' });
  map.append(land, dots, outline);

  const light = (code) => {
    const shape = code && shapes.get(code);
    outline.replaceChildren();
    if (!shape) return;
    const copy = shape.cloneNode();
    copy.removeAttribute('data-code');
    copy.setAttribute('class', 'lit');
    outline.append(copy);
  };
  map.addEventListener('pointermove', (event) => {
    const shape = event.target instanceof Element ? event.target.closest('.land') : null;
    const code = shape ? shape.dataset.code : null;
    const country = byCode.get(code);
    light(code);
    if (point) point(country ? code : null);
    tip.hidden = !code;
    if (!code) return;
    tip.replaceChildren(h('b', { text: country ? country.name : countryName(code) }),
      h('div', { text: country ? `${share(country.share)}, ${plural(country.users, 'user')}` : 'No users' }));
    const area = box.getBoundingClientRect();
    const x = event.clientX - area.left;
    const y = event.clientY - area.top;
    tip.style.left = `${Math.min(area.width - tip.offsetWidth - 4, x + 16)}px`;
    tip.style.top = `${y + 18 + tip.offsetHeight > area.height ? y - tip.offsetHeight - 10 : y + 18}px`;
  });
  map.addEventListener('pointerleave', () => { tip.hidden = true; light(null); if (point) point(null); });
  box.replaceChildren(map, tip);
  return { light };
}
const mapLegend = () => h('div', { class: 'map-legend' },
  h('span', {}, h('i', { class: 'm0' }), 'None'), MAP_STEPS.map(([, text], i) => h('span', {}, h('i', { class: `m${i + 1}` }), text)));

// --- small ones ------------------------------------------------------------------------------------

// rows: [{ label, part (0..1), value, note, key }]: the bars are relative to the biggest part.
function shareBars(rows, props) {
  const most = Math.max(...rows.map((row) => row.part || 0), 1e-9);
  return h('ul', Object.assign({ class: 'bars' }, props || {}), rows.map((row) => h('li', { class: row.quiet ? 'quiet' : null, dataset: row.key ? { key: row.key } : {}, tabIndex: row.key ? 0 : null },
    h('span', { class: 'bar-label', text: row.label }),
    h('span', { class: 'bar-track' }, row.part > 0 && h('i', { style: `width: ${Math.max(1.5, (row.part / most) * 100)}%` })),
    h('span', { class: 'bar-value', text: row.value }),
    row.note !== undefined && h('span', { class: 'bar-note', text: row.note }))));
}

function sparkline(values, label) {
  const W = 96;
  const H = 24;
  const most = Math.max(...values, 1);
  const at = (value, i) => `${((i / Math.max(1, values.length - 1)) * (W - 4) + 2).toFixed(1)} ${(H - 3 - (value / most) * (H - 6)).toFixed(1)}`;
  return svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'spark', role: 'img', 'aria-label': label },
    svg('path', { d: values.map((value, i) => `${i ? 'L' : 'M'}${at(value, i)}`).join('') }));
}
