'use strict';

// Analytics (#analytics[/1d|7d|30d|90d] or #analytics/<from>/<to>): new and
// active users, sessions, play time and Robux over time against the period
// before, the countries users are from, platforms, retention and the most
// played games (lib/analytics.js). Days are UTC days; hours show in local time.

const an = {
  range: '7d',            // or 'custom' with from and to (YYYY-MM-DD)
  from: '',
  to: '',
  metric: 'newUsers',
  before: stored('manageCompare') !== 'off',   // draw the period before too
  table: false,
  data: null,
  previous: null,         // the period before: [{ t, ... }] like data.series
  error: null,
  asked: 0,               // the newest request; answers to older ones are dropped
  loading: false,
  sort: 'playMinutes',
  allGames: false,
  allCountries: false,
};
const AN_RANGES = { '1d': 'day', '7d': '7 days', '30d': '30 days', '90d': '90 days' };
const robuxText = (value) => `R$ ${number(value)}`;
const playTime = (minutes) => (minutes < 60 ? `${number(minutes)} min` : `${number(minutes / 60)} h`);
// total: its key in the answer's totals; the series key is its own.
const AN_METRICS = [
  { key: 'newUsers', total: 'newUsers', label: 'New users', unit: (value) => plural(value, 'new user') },
  { key: 'activeUsers', total: 'activeUsers', label: 'Active users', unit: (value) => plural(value, 'user') },
  { key: 'sessions', total: 'sessions', label: 'Sessions', unit: (value) => plural(value, 'session') },
  { key: 'playMinutes', total: 'playMinutes', label: 'Play time', show: playTime, unit: playTime, axis: (value) => (value ? playTime(value) : '0') },
  { key: 'ccu', total: 'peakCcu', label: 'Peak players', unit: (value) => plural(value, 'player') },
  { key: 'robux', total: 'robuxSpent', label: 'Robux spent', show: robuxText, unit: robuxText },
];

const utcDay = (time, options) => new Date(time).toLocaleDateString([], Object.assign({ timeZone: 'UTC', month: 'short', day: 'numeric' }, options || {}));
const isoDay = (time) => new Date(time).toISOString().slice(0, 10);
const hourly = () => an.data.range.bucket === 'hour';
const pointTime = (t) => (hourly() ? new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : utcDay(t, { weekday: 'short' }));
const periodName = () => (an.range === 'custom' ? 'the days before' : an.range === '1d' ? 'the day before' : `the ${AN_RANGES[an.range]} before`);

async function loadAnalytics() {
  const asked = ++an.asked;
  an.loading = true;
  paintAnalyticsFrame();
  const query = an.range === 'custom' ? `from=${an.from}&to=${an.to}` : `range=${an.range}`;
  try {
    const result = await getJson(`/api/manage/trends?${query}`);
    // The same stretch of time before it, for the second line.
    const from = Date.parse(result.range.from);
    const length = Date.parse(result.range.to) - from;
    let previous = null;
    try {
      const older = await getJson(`/api/manage/trends?from=${isoDay(from - length)}&to=${isoDay(from - 1)}`);
      previous = older.range.bucket === result.range.bucket ? older.series.filter((item) => Date.parse(item.t) >= from - length && Date.parse(item.t) < from) : null;
    } catch (error) { /* the page works without it */ }
    if (asked !== an.asked) return;
    Object.assign(an, { data: result, previous, error: null });
  } catch (error) {
    if (asked !== an.asked) return;
    an.error = error.message;
  }
  an.loading = false;
  renderAnalytics();
}

function paintAnalyticsFrame() {
  for (const button of document.querySelectorAll('#an-range button')) button.classList.toggle('active', button.dataset.range === an.range);
  $('an-custom').hidden = an.range !== 'custom';
  $('an-from').value = an.from;
  $('an-to').value = an.to;
  $('an-body').classList.toggle('loading', an.loading);
  if (!an.data) return;
  const { from, to } = an.data.range;
  $('an-span').textContent = hourly() ? `${when(Date.parse(from))} to ${whenIn(Date.parse(to))}` : `${utcDay(from)} to ${utcDay(Date.parse(to) - 1)}, UTC days`;
}

// Whether the period before can be compared: the server started counting on
// some day, and the days before that are not real zeros. New users come from
// the accounts, so theirs always can.
const comparable = (key) => key === 'newUsers' || an.data.range.compare !== false;

// "12%" up or down against the period before.
function changeFrom(now, before) {
  if (before === undefined || before === null) return null;
  if (!before) return h('span', { class: 'delta', text: now ? 'Was 0' : 'No change' });
  const part = (now - before) / before;
  const kind = Math.abs(part) < 0.005 ? '' : part > 0 ? 'up' : 'down';
  return h('span', { class: `delta ${kind}` }, kind && icon(kind === 'up' ? 'up' : 'fall', 's'), kind ? `${Math.round(Math.abs(part) * 100)}%` : 'No change');
}

function renderAnalytics() {
  paintAnalyticsFrame();
  const body = $('an-body');
  if (an.error || !an.data) {
    body.dataset.sig = '';
    body.replaceChildren(h('p', { class: 'empty', text: an.error || 'Loading' }));
    return;
  }
  const result = an.data;
  // The chart is drawn once its box is on the page, so it knows its width.
  if (paint(body, JSON.stringify([result, an.previous, an.metric, an.before, an.table, an.sort, an.allGames, an.allCountries, data.places.length]), () => [
    h('div', { class: 'card an-main' }, metricTabs(result), chartHead(), an.table ? seriesTable(result) : h('div', { class: 'chart', id: 'an-chart' })),
    countriesCard(result),
    h('div', { class: 'split wide-left' }, gamesCard(result),
      h('div', { class: 'stack' }, platformsCard(result), retentionCard(result))),
  ])) {
    if (!an.table) drawMetric(result);
    linkMap(result);
  }
}

// The totals, each of them the switch for the chart under it.
function metricTabs(result) {
  const { totals, series } = result;
  return h('div', { class: 'metric-tabs', role: 'tablist', 'aria-label': 'What the chart shows' }, AN_METRICS.map((metric) => {
    const value = totals[metric.total];
    const before = comparable(metric.key) ? totals[`${metric.total}Prev`] : null;
    const inside = [h('span', { class: 'strip-label', text: metric.label }),
      h('span', { class: 'strip-value', text: (metric.show || number)(value) }),
      h('span', { class: 'strip-note' }, changeFrom(value, before), before ? h('span', { text: `from ${(metric.show || number)(before)}` }) : null)];
    // Older servers don't send every number over time: that one is only a total.
    if (!series.length || !(metric.key in series[0])) return h('div', {}, inside);
    return h('button', {
      type: 'button', role: 'tab', 'aria-selected': String(an.metric === metric.key), class: an.metric === metric.key ? 'active' : null,
      onclick: () => { an.metric = metric.key; renderAnalytics(); },
    }, inside);
  }));
}

function chartHead() {
  const compare = h('input', { type: 'checkbox', checked: an.before, onchange: (event) => { an.before = event.target.checked; store('manageCompare', an.before ? '' : 'off'); renderAnalytics(); } });
  return h('div', { class: 'an-chart-head' },
    an.table ? h('span', { class: 'grow' }) : [
      h('span', { class: 'line-key' }, AN_METRICS.find((metric) => metric.key === an.metric).label),
      an.previous && comparable(an.metric) ? h('label', { class: 'inline check line-key before' }, compare, `Compare with ${periodName()}`) : null,
      h('span', { class: 'grow' })],
    btn(an.table ? 'Chart' : 'Table', 'small quiet', () => { an.table = !an.table; renderAnalytics(); }, { 'aria-pressed': String(an.table) }));
}

function drawMetric(result) {
  const metric = AN_METRICS.find((item) => item.key === an.metric);
  const points = result.series.map((item) => ({ t: Date.parse(item.t), v: item[metric.key] }));
  const before = an.before && comparable(metric.key) && an.previous && an.previous.length === points.length ? an.previous.map((item) => item[metric.key]) : null;
  const unitName = hourly() ? 'hour' : 'day';
  const last = points.length - 1;
  timeChart($('an-chart'), {
    points, before, name: metric.label, unit: metric.unit, axis: metric.axis, height: 280,
    time: (t) => `${pointTime(t)}${t === points[last].t && Date.parse(result.range.to) > Date.now() ? ', so far' : ''}`,
    tick: (t) => (hourly() ? (new Date(t).getHours() % 2 === 0 ? new Date(t).toLocaleTimeString([], { hour: 'numeric' }) : null) : utcDay(t)),
    // The point before it, then the same point a period earlier.
    extra: (i) => {
      const out = [];
      if (i > 0) {
        const step = points[i].v - points[i - 1].v;
        const much = (metric.show || number)(Math.abs(step));
        out.push(h('div', { text: step === 0 ? `Same as the ${unitName} before` : `${much} ${step > 0 ? 'more' : 'less'} than the ${unitName} before` }));
      }
      if (before) out.push(h('div', { class: 'tip-before' }, `${(metric.show || number)(before[i])} on ${pointTime(an.previous[i].t)}`));
      return out;
    },
  });
}

function seriesTable(result) {
  const metrics = AN_METRICS.filter((metric) => result.series.length && metric.key in result.series[0]);
  return h('div', { class: 'series-table', tabIndex: 0 }, h('table', { class: 'table' },
    h('thead', {}, h('tr', {}, h('th', { text: hourly() ? 'Hour' : 'Day' }), metrics.map((metric) => h('th', { class: 'num', text: metric.label })))),
    h('tbody', {}, result.series.slice().reverse().map((item) => h('tr', {}, h('td', { text: pointTime(Date.parse(item.t)) }), metrics.map((metric) => h('td', { class: 'num', text: (metric.show || number)(item[metric.key]) })))))));
}

// --- countries ---------------------------------------------------------------------------------

function countriesCard(result) {
  const { countries, unknownCountry } = result;
  const shown = an.allCountries ? countries : countries.slice(0, 10);
  const rows = shown.map((country) => ({ key: country.code, label: country.name, part: country.share, value: share(country.share), note: number(country.users) }));
  const known = countries.reduce((sum, country) => sum + country.users, 0);
  return h('div', { class: 'card countries' },
    h('div', { class: 'card-head' }, h('h2', { text: 'Countries' }), h('span', { class: 'card-note', text: known ? `${plural(known, 'active user')} in ${plural(countries.length, 'country', 'countries')}` : '' })),
    h('div', { class: 'countries-body' },
      h('div', { class: 'map-side' }, h('div', { class: 'map', id: 'an-map' }), mapLegend()),
      h('div', { class: 'list-side' },
        rows.length ? shareBars(rows, { id: 'an-countries' }) : h('p', { class: 'muted', text: 'No countries known for these days.' }),
        countries.length > 10 ? btn(an.allCountries ? 'Show fewer' : `Show all ${countries.length}`, 'small quiet more-rows', () => { an.allCountries = !an.allCountries; renderAnalytics(); }) : null,
        unknownCountry ? h('p', { class: 'unknown' }, h('span', { text: 'Unknown country' }), h('span', { text: plural(unknownCountry, 'user') })) : null)));
}

// Pointing at a country lights it up in the list, and the other way round.
function linkMap(result) {
  const list = $('an-countries');
  const rowOf = (code) => (list && code ? list.querySelector(`[data-key="${code}"]`) : null);
  const map = worldMap($('an-map'), result.countries, (code) => {
    for (const row of list ? list.children : []) row.classList.toggle('lit', row.dataset.key === code);
  });
  if (!list) return;
  for (const row of list.children) {
    const code = row.dataset.key;
    for (const type of ['pointerenter', 'focus']) row.addEventListener(type, () => { map.light(code); if (rowOf(code)) rowOf(code).classList.add('lit'); });
    for (const type of ['pointerleave', 'blur']) row.addEventListener(type, () => { map.light(null); row.classList.remove('lit'); });
  }
}

// --- the smaller cards ----------------------------------------------------------------------------

function platformsCard({ platforms }) {
  const all = platforms.reduce((sum, item) => sum + item.users, 0);
  return h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Platforms' })),
    h('div', { class: 'card-body' }, platforms.length
      ? shareBars(platforms.map((item) => ({ label: item.name, part: item.users / all, value: share(item.users / all), note: number(item.users) })))
      : h('p', { class: 'muted', text: 'Nothing known for these days.' })));
}

function retentionCard({ retention, totals }) {
  const none = totals.newUsers ? 'Too early' : 'Nobody new';
  const row = (label, part) => h('li', { class: part === null ? 'quiet' : null }, h('span', { class: 'bar-label', text: label }),
    h('span', { class: 'bar-track full' }, part ? h('i', { style: `width: ${part * 100}%` }) : null),
    h('span', { class: 'bar-value', text: part === null ? none : share(part) }));
  return h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'New users who came back' })),
    h('div', { class: 'card-body' }, h('ul', { class: 'bars no-note' }, row('After 1 day', retention.d1), row('After 7 days', retention.d7), row('After 30 days', retention.d30))));
}

function gamesCard({ topGames }) {
  const columns = [['playMinutes', 'Play time', playTime], ['sessions', 'Sessions', number], ['players', 'Players', number], ['robux', 'Robux', number]];
  const list = topGames.slice().sort((a, b) => b[an.sort] - a[an.sort]);
  const shown = an.allGames ? list : list.slice(0, 8);
  const most = Math.max(1, ...topGames.map((item) => item.playMinutes));
  return h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', { text: 'Top games' }),
      list.length > 8 ? btn(an.allGames ? 'Show fewer' : `Show all ${list.length}`, 'small quiet', () => { an.allGames = !an.allGames; renderAnalytics(); }) : null),
    list.length ? h('div', { class: 'scroll-x' }, h('table', { class: 'table top-games' },
      h('thead', {}, h('tr', {}, h('th', { text: 'Game' }), h('th', { class: 'hide-md' }), columns.map(([key, label]) => h('th', { class: 'num', 'aria-sort': an.sort === key ? 'descending' : null },
        h('button', { type: 'button', class: `sort ${an.sort === key ? 'on' : ''}`, onclick: () => { an.sort = key; renderAnalytics(); } }, label, an.sort === key && icon('fall')))))),
      h('tbody', {}, shown.map((item) => {
        const place = placeById(item.placeId);
        return h('tr', {}, h('td', {}, h('div', { class: 'game-cell' }, thumb(place || item), place ? link(item.name, `games/${item.placeId}`, 'plain') : h('span', { class: 'muted', text: item.name }))),
          h('td', { class: 'hide-md bar-cell' }, h('span', { class: 'bar-track' }, h('i', { style: `width: ${(item.playMinutes / most) * 100}%` }))),
          columns.map(([key, , show]) => h('td', { class: 'num', text: show(item[key]) })));
      })))) : h('p', { class: 'empty', text: 'Nobody played in these days.' }));
}

views.analytics = {
  title: 'Analytics',
  show(args) {
    const isDay = (text) => /^\d{4}-\d\d-\d\d$/.test(text || '');
    if (isDay(args[0]) && isDay(args[1])) Object.assign(an, { range: 'custom', from: args[0], to: args[1] });
    else if (AN_RANGES[args[0]]) an.range = args[0];
    loadAnalytics();
  },
  render(what) { if (what === 'places' && an.data) renderAnalytics(); },
};

document.addEventListener('DOMContentLoaded', () => {
  for (const button of document.querySelectorAll('#an-range button')) {
    button.addEventListener('click', () => {
      if (button.dataset.range !== 'custom') { location.hash = `analytics/${button.dataset.range}`; if (an.range !== button.dataset.range) return; loadAnalytics(); return; }
      if (an.range === 'custom') return;
      // Starts from what is on screen.
      const range = an.data ? an.data.range : { from: Date.now() - 7 * 86400000, to: Date.now() };
      location.hash = `analytics/${isoDay(range.from)}/${isoDay(Math.min(Date.now(), new Date(range.to) - 1))}`;
    });
  }
  const custom = () => {
    const from = $('an-from').value;
    const to = $('an-to').value;
    if (!from || !to) return;
    location.hash = from <= to ? `analytics/${from}/${to}` : `analytics/${to}/${from}`;
  };
  $('an-from').addEventListener('change', custom);
  $('an-to').addEventListener('change', custom);
  $('an-from').max = $('an-to').max = isoDay(Date.now());
  // Fresh numbers while the page stays open.
  setInterval(() => { if (view === 'analytics' && unlocked && !document.hidden && !an.loading) loadAnalytics(); }, 5 * 60 * 1000);
});
