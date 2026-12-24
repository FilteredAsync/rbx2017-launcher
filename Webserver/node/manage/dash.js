'use strict';

// Overview: players and servers now, players over time, what needs a look,
// and the always-on server's recent errors.

const dash = { range: 'day' };   // 'day' (24 h) or 'week'

function todoList(overview) {
  const todo = [];
  const add = (kind, tag, text, hash) => todo.push({ kind, tag, text, hash });
  for (const problem of overview.problems) {
    const found = problem.placeId ? placeById(problem.placeId) : null;
    const name = problem.name || (found && found.name) || '';
    add('bad', problem.kind === 'start' ? "Didn't start" : problem.kind === 'server' ? 'Server error' : 'Server', `${name}${name ? ': ' : ''}${problem.text}`,
      problem.placeId ? `games/${problem.placeId}/${problem.kind === 'server' ? 'servers' : 'log'}` : 'server');
  }
  if (openAppeals()) add('hot', 'Appeals', `${plural(openAppeals(), 'appeal')} to answer`, 'moderation/appeals');
  if (openFlags()) add('hot', 'Moderation', `${plural(openFlags(), 'flagged message')} to check`, 'moderation/flags');
  const reports = openReports();
  if (reports.length) add('hot', 'Reports', `${plural(reports.length, 'open report')}, newest ${ago(reports[0].at)}`, 'reports');
  for (const [placeId, report] of Object.entries(overview.convertReports)) {
    const found = placeById(placeId);
    if (!found || (!report.errors && report.loads !== false)) continue;
    add('bad', 'Converter', `${found.name}: ${report.loads === false ? "doesn't load" : plural(report.errors, 'error')}`, `games/${placeId}/report`);
  }
  if (reviewCount()) add('warn', 'Assets', `${plural(reviewCount(), 'copy', 'copies')} of missing assets to review`, 'assets/review');
  const info = data.serverInfo;
  if (info && info.staged.some((item) => !item.failed)) add('warn', 'Update', 'An update is ready to install', 'server');
  if (info && info.staged.some((item) => item.failed)) add('bad', 'Update', 'An update failed', 'server');
  return todo;
}

function renderDash() {
  const overview = data.overview;
  $('dash-sub').textContent = data.overviewError || '';
  if (!overview) return;
  const now = overview.now;
  const missing = data.missing.filter((asset) => !asset.replaced).length;
  const online = data.places.filter((place) => place.enabled && !gameOf(place)).length;
  const fresh = data.accounts.filter((account) => Date.now() - Date.parse(account.createdAt) < 7 * 86400000).length;
  const cell = (label, value, note, hash, kind) => h('a', { href: `#${hash}` },
    h('div', { class: 'strip-label', text: label }), h('div', { class: `strip-value ${kind || ''}`, text: value }), h('div', { class: 'strip-note', text: note || '' }));
  paint($('dash-tiles'), JSON.stringify([now, missing, reviewCount(), online, fresh, data.accounts.length, data.places.length]), () => [
    cell('Playing now', number(now.players), now.up ? `on ${plural(now.servers, 'server')}` : 'Server not running', 'games', now.up ? '' : 'bad'),
    cell('Games running', number(now.games), `${online} online`, 'games'),
    cell('Accounts', number(data.accounts.length), `${fresh} new this week`, 'players'),
    cell('Missing assets', number(missing), reviewCount() ? `${reviewCount()} found to review` : 'Nothing to review', reviewCount() ? 'assets/review' : 'assets'),
  ]);

  paintDashChart(overview);

  const todo = todoList(overview);
  paint($('dash-todo'), JSON.stringify(todo), () => (todo.length
    ? todo.map((item) => h('a', { class: 'todo', href: `#${item.hash}` }, h('span', { class: `todo-tag ${item.kind}`, text: item.tag }), h('span', { class: 'todo-text', text: item.text, title: item.text })))
    : h('p', { class: 'muted pad', text: 'Nothing needs a look.' })));

  const busiest = data.places.filter((place) => playersIn(place) > 0).sort((a, b) => playersIn(b) - playersIn(a)).slice(0, 8);
  paint($('dash-busy'), JSON.stringify(busiest.map((place) => [place.placeId, place.name, playersIn(place), place.thumbnail])), () => (busiest.length
    ? busiest.map((place) => h('a', { class: 'busy-row', href: `#games/${place.placeId}` }, thumb(place), h('span', { class: 'busy-name', text: place.name }), h('span', { class: 'busy-count', text: playersIn(place) })))
    : h('p', { class: 'muted pad', text: 'Nobody is playing.' })));

  paint($('dash-errors'), JSON.stringify([overview.errors.slice(0, 10), data.places.length]), () => (overview.errors.length
    ? overview.errors.slice(0, 10).map((line) => {
      const found = line.placeId ? placeById(line.placeId) : null;
      return h('div', { class: 'err-row' },
        h('span', { class: 'at', text: ago(line.at), title: line.at }),
        found ? link(found.name, `games/${found.placeId}/log`, 'err-game') : h('span', { class: 'err-game muted', text: line.scope.replace(/\s#[0-9a-f]+$/, '') || 'server' }),
        h('span', { class: 'err-text', text: line.text, title: line.text }));
    })
    : h('p', { class: 'muted pad', text: 'No errors logged.' })));
}

// Players over the last day or week: one point per 10 minutes, or per hour (its busiest).
function paintDashChart(overview) {
  for (const button of document.querySelectorAll('#dash-range button')) button.classList.toggle('active', button.dataset.range === dash.range);
  const week = dash.range === 'week';
  const step = overview.bucketMinutes * 60000;
  const end = Math.floor(Date.now() / step) * step;
  const start = end - (week ? 7 : 1) * 86400000;
  const byTime = new Map(overview.history.map((bucket) => [bucket.t, bucket]));
  const group = week ? 6 : 1;
  const points = [];
  for (let t = start + step; t <= end; t += step * group) {
    let players = null;      // null: the server was off
    for (let i = 0; i < group; i++) {
      const bucket = byTime.get(t + i * step);
      if (bucket) players = Math.max(players || 0, bucket.players || 0);
    }
    points.push({ t, v: players });
  }
  const signature = JSON.stringify([dash.range, points]);
  const box = $('dash-chart');
  if (box.dataset.sig === signature) return;
  box.dataset.sig = signature;
  $('dash-peak').textContent = `Peak ${Math.max(0, ...points.map((point) => point.v || 0))}`;
  timeChart(box, {
    points, name: 'Players', empty: 'Server off', height: 'fill',
    unit: (value) => plural(value, 'player'),
    time: (t) => new Date(t).toLocaleString([], week ? { weekday: 'short', hour: 'numeric' } : { hour: 'numeric', minute: '2-digit' }),
    // Week: each day at its first point. Day: every other hour, on the hour.
    tick: (t, i) => {
      const date = new Date(t);
      if (week) return i > 0 && new Date(points[i - 1].t).getDate() !== date.getDate() ? `${date.toLocaleDateString([], { weekday: 'short' })} ${date.getDate()}` : null;
      return date.getMinutes() === 0 && date.getHours() % 2 === 0 ? date.toLocaleTimeString([], { hour: 'numeric' }) : null;
    },
  });
}

views.dashboard = {
  title: 'Overview',
  show() { renderDash(); },
  render(what) { if (['overview', 'places', 'missing', 'search', 'reports', 'serverInfo', 'accounts', 'moderation'].includes(what)) renderDash(); },
};

document.addEventListener('DOMContentLoaded', () => {
  for (const button of document.querySelectorAll('#dash-range button')) {
    button.addEventListener('click', () => { dash.range = button.dataset.range; if (data.overview) paintDashChart(data.overview); });
  }
});
