'use strict';

// Home: who plays now and over the day, what is broken with the button that
// fixes it, what waits in the inbox, and the games being played.

const dash = { range: 'day' };   // 'day' (24 h) or 'week'

// What is broken: { kind, picture, title, text, at, acts }.
function troubles() {
  const overview = data.overview;
  const info = data.serverInfo;
  const out = [];
  if (!data.runner.running) out.push({ id: 'off', kind: 'bad', icon: 'server', title: "The game server isn't running", text: 'Start it on the server PC.', acts: [['Log', 'logs']] });
  for (const item of info ? info.staged : []) {
    if (item.failed) out.push({ id: `u${item.build}`, kind: 'bad', icon: 'server', title: 'An update failed', text: item.failed, acts: [['Open', 'server']] });
    else out.push({ id: `u${item.build}`, kind: 'warn', icon: 'server', title: `Update ${item.label} is ready`, text: 'Installs when nobody has played for 3 minutes.', acts: [['Install now', () => $('srv-install').click()]] });
  }
  for (const problem of overview.problems) {
    const place = problem.placeId ? placeById(problem.placeId) : null;
    if (!place) { out.push({ id: problem.text, kind: 'bad', icon: 'alert', title: problem.name || 'Server', text: problem.text, acts: [['Log', 'logs']] }); continue; }
    out.push({ id: `p${place.placeId}`, kind: 'bad', place, title: problem.kind === 'start' ? "Doesn't start" : 'Server error', text: problem.text,
      acts: [['Log', `games/${place.placeId}/log`], ['Restart', () => act(() => change('POST', `/api/places/${place.placeId}/restart`, '{}'), `Restarting ${place.name}`, 'Restarting')]] });
  }
  for (const [placeId, report] of Object.entries(overview.convertReports)) {
    const place = placeById(placeId);
    if (!place || (!report.errors && report.loads !== false)) continue;
    out.push({ id: `c${placeId}`, kind: 'bad', place, title: report.loads === false ? "Doesn't load" : plural(report.errors, 'script error').replace('script', 'converter'), text: `Converted ${ago(report.convertedAt)}`, acts: [['Report', `games/${placeId}/files`]] });
  }
  // Errors of the last day, one line per game.
  const byGame = new Map();
  for (const line of overview.errors) {
    if (!line.placeId || !placeById(line.placeId) || Date.now() - Date.parse(String(line.at).replace(' ', 'T')) > 86400000) continue;
    if (!byGame.has(line.placeId)) byGame.set(line.placeId, []);
    byGame.get(line.placeId).push(line);
  }
  for (const [placeId, lines] of byGame) {
    if (out.some((item) => item.id === `p${placeId}`)) continue;
    out.push({ id: `e${placeId}`, kind: '', place: placeById(placeId), title: plural(lines.length, 'logged error'), text: lines[0].text, mono: true, acts: [['Log', `games/${placeId}/log`]] });
  }
  const own = overview.errors.filter((line) => !line.placeId && Date.now() - Date.parse(String(line.at).replace(' ', 'T')) < 86400000);
  if (own.length) out.push({ id: 'own', kind: '', icon: 'server', title: `Server: ${plural(own.length, 'logged error')}`, text: own[0].text, mono: true, acts: [['Log', 'logs']] });
  // One line per game.
  for (let i = out.length - 1; i > 0; i--) {
    const first = out[i].place && out.findIndex((item) => item.place === out[i].place);
    if (!out[i].place || first === i) continue;
    const [extra] = out.splice(i, 1);
    if (!out[first].title.includes(extra.title)) out[first].title += `, ${extra.title.charAt(0).toLowerCase()}${extra.title.slice(1)}`;
    for (const item of extra.acts) if (!out[first].acts.some(([label]) => label === item[0])) out[first].acts.unshift(item);
  }
  if (reviewCount()) out.push({ id: 'review', kind: '', icon: 'image', title: `${plural(reviewCount(), 'copy', 'copies')} of missing assets found`, text: 'Look or listen, then approve.', acts: [['Review', 'assets/review']] });
  return out;
}

function renderHome() {
  const overview = data.overview;
  if (!overview) return;
  const { now } = overview;
  const fresh = data.accounts.filter((account) => Date.now() - Date.parse(account.createdAt) < 7 * 86400000).length;
  paint($('home-numbers'), JSON.stringify([now, fresh, data.accounts.length]), () => [
    h('div', { class: 'now-big', text: number(now.players) }),
    h('div', { class: 'now-label', text: now.players === 1 ? 'player now' : 'players now' }),
    h('dl', {}, h('dt', { text: 'Games' }), h('dd', { text: now.games }), h('dt', { text: 'Servers' }), h('dd', { text: now.servers }),
      h('dt', { text: 'New accounts' }), h('dd', {}, String(fresh), h('span', { text: ' this week' }))),
  ]);
  paintDashChart(overview);

  const broken = troubles();
  paint($('home-trouble'), JSON.stringify(broken.map((item) => [item.id, item.title, item.text])), () => (broken.length ? [
    h('div', { class: 'home-head' }, h('h2', { text: 'Problems' })),
    h('div', { class: 'card rows trouble' }, broken.map((item) => h('div', { class: 'trouble-row' },
      item.place ? h('a', { href: `#games/${item.place.placeId}`, tabIndex: -1 }, thumb(item.place)) : h('span', { class: 'thumb' }, icon(item.icon)),
      h('div', { class: 'trouble-text' }, h('div', {}, item.place ? link(item.place.name, `games/${item.place.placeId}`, 'plain') : null, h('b', { class: item.kind, text: item.title })), h('div', { class: `sub${item.mono ? ' mono' : ''}`, text: item.text, title: item.text })),
      h('div', { class: 'btn-row' }, item.acts.map(([label, run]) => (typeof run === 'string' ? link(label, run, 'btn small') : btn(label, 'small primary', run))))))),
  ] : null));

  const all = waiting();
  paint($('home-inbox'), JSON.stringify(all.slice(0, 6).map((item) => [item.key, caseWhat(item), caseSays(item), ago(item.at)])), () => (all.length ? [
    ...all.slice(0, 6).map((item) => h('a', { class: 'in-item', href: `#inbox/${item.key}` }, casePicture(item), h('span', { class: 'in-text' },
      h('span', { class: 'in-top' }, h('b', { text: caseTitle(item) }), h('span', { class: 'in-what', text: caseWhat(item) }), h('time', { text: ago(item.at).replace(' ago', '') })),
      h('span', { class: 'in-says', text: caseSays(item) })))),
    all.length > 6 ? h('a', { class: 'home-rest', href: '#inbox', text: `${all.length - 6} more` }) : null,
  ] : h('p', { class: 'muted pad', text: 'Nothing is waiting.' })));

  const busiest = data.places.filter((place) => playersIn(place) > 0).sort((a, b) => playersIn(b) - playersIn(a)).slice(0, 8);
  const namesIn = (place) => (place.servers || []).flatMap((server) => (Array.isArray(server.players) ? server.players : []));
  paint($('home-games'), JSON.stringify(busiest.map((place) => [place.placeId, place.name, namesIn(place), place.thumbnail, data.accounts.length])), () => (busiest.length
    ? busiest.map((place) => {
      const names = namesIn(place);
      return h('a', { class: 'live-game', href: `#games/${place.placeId}` }, thumb(place, true), h('div', { class: 'live-text' },
        h('b', { text: place.name }), h('div', { class: 'faces', title: names.join(', ') }, names.slice(0, 7).map((name) => facePic(name)), names.length > 7 ? h('span', { class: 'muted', text: `+${names.length - 7}` }) : null)),
      h('span', { class: 'live-count', text: names.length }));
    }) : h('p', { class: 'muted', text: 'Nobody is playing.' })));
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

views.home = {
  title: 'Home',
  show() { renderHome(); },
  render(what) { if (['overview', 'places', 'missing', 'search', 'reports', 'serverInfo', 'accounts', 'moderation', 'ads', 'uploads'].includes(what)) renderHome(); },
};

document.addEventListener('DOMContentLoaded', () => {
  for (const button of document.querySelectorAll('#dash-range button')) {
    button.addEventListener('click', () => { dash.range = button.dataset.range; if (data.overview) paintDashChart(data.overview); });
  }
});
