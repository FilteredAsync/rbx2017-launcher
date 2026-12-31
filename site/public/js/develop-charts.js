// The Develop page's charts: hand-drawn SVG with axes and a read-out under the
// mouse, a finger or the arrow keys. Colors come from css/develop.css, so they
// follow the theme. window.DevelopCharts, used by js/develop.js.
(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var HOUR = 3600 * 1000;
  var DAY = 24 * HOUR;

  function svgNode(tag, className, attributes) {
    var node = document.createElementNS(NS, tag);
    if (className) node.setAttribute('class', className);
    Object.keys(attributes || {}).forEach(function (name) { node.setAttribute(name, attributes[name]); });
    return node;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  // ---- dates: days are UTC days (the game server counts them so), hours are the visitor's ----
  function when(t, bucket, long) {
    var date = new Date(t);
    if (bucket === 'hour') {
      var hour = date.toLocaleTimeString(Lang.locale, { hour: 'numeric' });
      return long ? date.toLocaleDateString(Lang.locale, { weekday: 'short', month: 'short', day: 'numeric' }) + ', ' + hour : hour;
    }
    return date.toLocaleDateString(Lang.locale, long
      ? { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }
      : { month: 'short', day: 'numeric', timeZone: 'UTC' });
  }

  // A day where the visitor is: "Dec 22", with its year when that is another one.
  function dayHere(iso) {
    var date = new Date(iso);
    return date.toLocaleDateString(Lang.locale, { month: 'short', day: 'numeric', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  }

  // Round steps for an axis from 0: [0, step, ...] with the last one at or above max.
  function ticksFor(max, integer) {
    var raw = Math.max(max, integer ? 1 : 0.1) / 3;
    var size = Math.pow(10, Math.floor(Math.log10(raw)));
    var step = [1, 2, 2.5, 5, 10].map(function (n) { return n * size; }).filter(function (n) { return n >= raw && (!integer || n === Math.round(n)); })[0] || 1;
    if (integer) step = Math.max(1, Math.round(step));
    var ticks = [0];
    while (ticks[ticks.length - 1] < max || ticks.length < 2) ticks.push(Math.round((ticks.length) * step * 1000) / 1000);
    return ticks;
  }

  function compact(value) {
    if (value >= 1000000) return Math.round(value / 100000) / 10 + 'M';
    if (value >= 10000) return Math.round(value / 100) / 10 + 'K';
    return value.toLocaleString(Lang.locale);
  }

  // Every nth label, counted back from the newest one so that is always named.
  function labelEvery(count, room, bucket) {
    var steps = bucket === 'hour' ? [1, 2, 3, 4, 6, 8, 12, 24, 48] : [1, 2, 3, 5, 7, 10, 14, 21, 30, 60, 90, 120];
    var least = 62 / room;
    for (var i = 0; i < steps.length; i++) if (steps[i] >= least) return steps[i];
    return Math.ceil(least);
  }

  // A column with its top corners rounded.
  function column(x, y, width, bottom) {
    var r = Math.min(3, width / 2, Math.max(0, bottom - y));
    return 'M' + x + ' ' + bottom + 'V' + (y + r) + 'Q' + x + ' ' + y + ' ' + (x + r) + ' ' + y + 'H' + (x + width - r)
      + 'Q' + (x + width) + ' ' + y + ' ' + (x + width) + ' ' + (y + r) + 'V' + bottom + 'z';
  }

  // chart({points: [{t, v}], kind: 'columns'|'line', tone: 'people'|'money', bucket: 'hour'|'day',
  //        format(v), label, height, integer, empty}) -> node
  // v null: nothing to show there (a gap in the line). The newest bucket is
  // still filling up: it is drawn lighter and its read-out says so.
  function chart(options) {
    var points = options.points;
    var bucket = options.bucket;
    var step = bucket === 'hour' ? HOUR : DAY;
    var height = options.height || 220;
    var box = el('div', 'cc cc-' + (options.tone || 'people'));
    box.style.height = height + 'px';
    var values = points.map(function (point) { return point.v || 0; });
    var max = Math.max.apply(null, values.concat([0]));
    var last = points.length - 1;
    var open = last >= 0 && Date.parse(points[last].t) + step > Date.now();
    var ticks = ticksFor(max, options.integer !== false);
    var top = ticks[ticks.length - 1];
    var tip = el('div', 'cc-tip');
    var tipValue = el('b');
    var tipWhen = el('span');
    tip.appendChild(tipValue);
    tip.appendChild(tipWhen);
    tip.setAttribute('role', 'status');
    var chosen = -1;
    var place = null; // set by draw(): shows point i
    var width = 0;

    function said() {
      var best = values.indexOf(max);
      return T('{0}, {1} to {2}.', options.label, when(points[0].t, bucket, true), when(points[last].t, bucket, true)) + ' ' + (max > 0 ? T('Highest: {0} on {1}.', options.format(max), when(points[best].t, bucket, true)) : T('Nothing yet.'));
    }

    function draw() {
      var old = box.querySelector('svg');
      if (old) old.remove();
      if (width < 40 || !points.length) return;
      var axis = ticks.map(options.axis || compact);
      var left = Math.max.apply(null, axis.map(function (text) { return String(text).length; })) * 7 + 12;
      var right = 6;
      var head = 10;
      var bottom = height - 24;
      var room = (width - left - right) / points.length;
      var x = function (i) { return left + room * (i + 0.5); };
      var y = function (v) { return Math.round((bottom - (v / top) * (bottom - head)) * 10) / 10; };
      var svg = svgNode('svg', null, { width: width, height: height, viewBox: '0 0 ' + width + ' ' + height, role: 'img', tabindex: '0', 'aria-label': said() });

      ticks.forEach(function (tick, i) {
        svg.appendChild(svgNode('line', i ? 'cc-grid' : 'cc-base', { x1: left, x2: width - right, y1: Math.round(y(tick)) + 0.5, y2: Math.round(y(tick)) + 0.5 }));
        var text = svgNode('text', 'cc-axis', { x: left - 8, y: y(tick) + 4, 'text-anchor': 'end' });
        text.textContent = axis[i];
        svg.appendChild(text);
      });
      var every = labelEvery(points.length, room, bucket);
      for (var i = last; i >= 0; i -= every) {
        var name = when(points[i].t, bucket);
        var half = name.length * 3.4;
        var at = x(i);
        var anchor = 'middle';
        if (at + half > width - 2) { at = width - 2; anchor = 'end'; } else if (at - half < left - 6) { if (i !== last && at < left) continue; at = Math.max(at, left - 6 + half); }
        var label = svgNode('text', 'cc-axis', { x: at, y: height - 6, 'text-anchor': anchor });
        label.textContent = name;
        svg.appendChild(label);
      }

      var mark = svgNode('g', 'cc-mark');
      var cross = null;
      var dot = null;
      if (options.kind === 'columns') {
        // Narrow columns still keep some air between them.
        var wide = Math.max(1, Math.min(24, room - Math.max(1, Math.min(room * 0.34, 14))));
        points.forEach(function (point, i) {
          if (!point.v) return;
          mark.appendChild(svgNode('path', 'cc-column' + (open && i === last ? ' open' : ''), { d: column(x(i) - wide / 2, y(point.v), wide, bottom), 'data-i': i }));
        });
        svg.appendChild(mark);
      } else {
        cross = svgNode('line', 'cc-cross', { y1: head, y2: bottom });
        svg.appendChild(cross);
        // Runs of days with a value; one on its own is a dot.
        var runs = [];
        points.forEach(function (point, i) {
          if (point.v === null) return;
          if (i && points[i - 1].v !== null && runs.length) runs[runs.length - 1].push(i);
          else runs.push([i]);
        });
        runs.forEach(function (run) {
          var d = function (list) { return list.map(function (i, n) { return (n ? 'L' : 'M') + x(i) + ' ' + y(points[i].v); }).join(''); };
          if (run.length === 1) { mark.appendChild(svgNode('circle', 'cc-dot', { cx: x(run[0]), cy: y(points[run[0]].v), r: 2.5 })); return; }
          mark.appendChild(svgNode('path', 'cc-area', { d: d(run) + 'L' + x(run[run.length - 1]) + ' ' + bottom + 'L' + x(run[0]) + ' ' + bottom + 'z' }));
          var filling = open && run[run.length - 1] === last;
          mark.appendChild(svgNode('path', 'cc-line', { d: d(filling ? run.slice(0, -1) : run) }));
          if (filling) mark.appendChild(svgNode('path', 'cc-line open', { d: d(run.slice(-2)) }));
        });
        svg.appendChild(mark);
        dot = svgNode('circle', 'cc-dot cc-here', { r: 4.5 });
        svg.appendChild(dot);
      }

      if (max === 0) {
        var none = svgNode('text', 'cc-none', { x: left + (width - left - right) / 2, y: (head + bottom) / 2 + 5, 'text-anchor': 'middle' });
        none.textContent = options.empty || T('Nothing in this time');
        svg.appendChild(none);
      }

      place = function (i) {
        chosen = i;
        box.classList.toggle('on', i >= 0);
        var lit = svg.querySelector('.cc-column.lit');
        if (lit) lit.classList.remove('lit');
        if (i < 0) return;
        var point = points[i];
        var py = y(point.v || 0);
        if (cross) { cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); }
        if (dot) {
          dot.setAttribute('cx', x(i));
          dot.setAttribute('cy', py);
          dot.style.display = point.v === null ? 'none' : '';
        }
        var over = svg.querySelector('.cc-column[data-i="' + i + '"]');
        if (over) over.classList.add('lit');
        tipValue.textContent = point.v === null ? (options.gap || T('Nobody played')) : options.format(point.v);
        tipWhen.textContent = when(point.t, bucket, true) + (open && i === last ? T(', so far') : '');
        var half = tip.offsetWidth / 2;
        tip.style.left = Math.max(half, Math.min(width - half, x(i))) + 'px';
        // Over the mark, or under its top when there is no room.
        var up = py - tip.offsetHeight - 10;
        tip.style.top = (up < -6 ? Math.min(py + 14, height - tip.offsetHeight) : up) + 'px';
      };

      var find = function (event) {
        var bounds = svg.getBoundingClientRect();
        var i = Math.floor((event.clientX - bounds.left - left) / room);
        place(Math.max(0, Math.min(last, i)));
      };
      svg.addEventListener('pointermove', find);
      svg.addEventListener('pointerdown', find);
      svg.addEventListener('pointerleave', function () { place(-1); });
      svg.addEventListener('blur', function () { place(-1); });
      svg.addEventListener('keydown', function (event) {
        var to = { ArrowLeft: (chosen < 0 ? last : chosen - 1), ArrowRight: chosen + 1, Home: 0, End: last }[event.key];
        if (to === undefined) return;
        event.preventDefault();
        place(Math.max(0, Math.min(last, to)));
      });
      box.insertBefore(svg, tip);
    }

    box.appendChild(tip);
    var watch = new ResizeObserver(function (entries) {
      var next = Math.floor(entries[0].contentRect.width);
      if (next === width) return;
      width = next;
      draw();
      if (place) place(-1);
    });
    watch.observe(box);
    return box;
  }

  // A small line without axes, for a number's own row. It stretches to its box.
  function spark(values, tone) {
    var svg = svgNode('svg', 'cc-spark cc-' + (tone || 'people'), { viewBox: '0 0 100 30', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    var max = Math.max.apply(null, values.map(function (v) { return v || 0; }).concat([0]));
    if (values.length < 2 || !max) {
      svg.appendChild(svgNode('path', 'cc-flat', { d: 'M0 28.5H100' }));
      return svg;
    }
    var d = values.map(function (v, i) {
      return (i ? 'L' : 'M') + Math.round((i / (values.length - 1)) * 10000) / 100 + ' ' + Math.round((28.5 - ((v || 0) / max) * 26) * 10) / 10;
    }).join('');
    svg.appendChild(svgNode('path', 'cc-area', { d: d + 'L100 30L0 30z' }));
    svg.appendChild(svgNode('path', 'cc-line', { d: d }));
    return svg;
  }

  window.DevelopCharts = { chart: chart, spark: spark, when: when, dayHere: dayHere, svgNode: svgNode };
})();
