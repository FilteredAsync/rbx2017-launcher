'use strict';

// Reports players send about each other and about games: one list, or grouped
// by player or by game, with several changed at once.

const reportView = { status: 'open', group: 'none', text: '', game: '', selected: new Set() };
const openChats = new Set();   // reports whose chat is unfolded

function reportMatches(report) {
  if (reportView.status && report.status !== reportView.status) return false;
  if (reportView.game && report.placeId !== reportView.game) return false;
  const text = reportView.text.trim().toLowerCase();
  if (text && !`${report.reportedName || ''} ${report.reporterName || ''} ${report.reason || ''} ${report.text || ''} ${report.gameName || ''}`.toLowerCase().includes(text)) return false;
  return true;
}

function reportCard(report, options) {
  const compact = options && options.compact;
  const open = report.status === 'open';
  const who = report.reportedId === null || report.reportedId === undefined ? 'The game' : (report.reportedName || `User ${report.reportedId}`);
  const game = report.gameName || (report.placeId ? `Place ${report.placeId}` : null);
  const messages = report.messages || [];
  const pick = !compact && h('input', {
    type: 'checkbox', checked: reportView.selected.has(report.id), 'aria-label': 'Select this report',
    onchange: (event) => { if (event.target.checked) reportView.selected.add(report.id); else reportView.selected.delete(report.id); renderReports(true); },
  });
  return h('div', { class: `report-item${open ? '' : ' resolved'}` },
    pick,
    h('div', { class: 'body' },
      h('div', { class: 'head' },
        // On a player's page the name is already at the top.
        compact ? null : report.reportedId !== null && report.reportedId !== undefined
          ? link(who, `players/${encodeURIComponent(report.reportedName || '')}`, 'who') : h('span', { class: 'who', text: who }),
        report.reason ? h('span', { class: 'reason', text: report.reason }) : null),
      report.text ? h('div', { class: 'text', text: report.text }) : null,
      h('div', { class: 'meta' },
        h('span', { text: report.reporterName ? `By ${report.reporterName}` : 'Reporter unknown' }),
        game ? (report.placeId && placeById(report.placeId) ? link(game, `games/${report.placeId}`) : h('span', { text: game })) : null,
        report.source === 'launcher' ? h('span', { text: 'From the launcher' }) : null,
        h('span', { text: when(report.at) }),
        open ? null : h('span', { text: `Resolved${report.resolvedBy ? ` by ${report.resolvedBy}` : ''}` })),
      messages.length ? h('details', {
        class: 'notes', open: openChats.has(report.id),
        ontoggle: (event) => { if (event.target.open) openChats.add(report.id); else openChats.delete(report.id); },
      }, h('summary', { text: `Chat (${messages.length})` }), h('pre', { text: messages.join('\n') })) : null),
    h('div', { class: 'actions' },
      open ? btn('Resolve', 'small', () => act(async () => {
        await change('POST', `/api/reports/${report.id}/resolve`, '{}');
        await loadReports();
      }, 'Resolving', 'Resolved')) : null,
      btn('Delete', 'small quiet danger', async () => {
        if (!await ask('Delete this report?', '', 'Delete', true)) return;
        act(async () => {
          await change('DELETE', `/api/reports/${report.id}`);
          await loadReports();
        }, 'Deleting', 'Deleted');
      })));
}

function renderReports(force) {
  const list = data.reports;
  for (const id of [...reportView.selected]) if (!list.some((report) => report.id === id)) reportView.selected.delete(id);
  for (const button of document.querySelectorAll('#reports-filter button')) {
    button.classList.toggle('active', button.dataset.filter === reportView.status);
    badge(button, list.filter((report) => !button.dataset.filter || report.status === button.dataset.filter).length || '');
  }
  $('reports-group').value = reportView.group;
  const gameIds = [...new Set(list.map((report) => report.placeId).filter(Boolean))];
  paint($('reports-game'), JSON.stringify(gameIds), () => [h('option', { value: '', text: 'Every game' }),
    ...gameIds.map((id) => h('option', { value: id, text: (placeById(id) || {}).name || list.find((report) => report.placeId === id).gameName || `Place ${id}` }))]);
  $('reports-game').value = reportView.game;

  const shown = list.filter(reportMatches);
  // Bulk bar
  const picked = shown.filter((report) => reportView.selected.has(report.id));
  const bar = $('reports-bulk');
  bar.hidden = !picked.length;
  // What is picked and shown when a button is clicked (the bar outlives polling).
  const pickedNow = () => data.reports.filter(reportMatches).filter((report) => reportView.selected.has(report.id));
  paint(bar, JSON.stringify(picked.map((report) => [report.id, report.status])), () => [
    h('b', { text: `${picked.length} selected` }),
    picked.some((report) => report.status === 'open') && btn('Resolve', 'small', () => bulkReports(pickedNow().filter((report) => report.status === 'open'), 'resolve')),
    btn('Delete', 'small danger', () => bulkReports(pickedNow(), 'delete')),
    h('span', { class: 'grow' }),
    btn('Select all', 'small quiet', () => { for (const report of data.reports.filter(reportMatches)) reportView.selected.add(report.id); renderReports(true); }),
    btn('Clear', 'small quiet', () => { reportView.selected.clear(); renderReports(true); }),
  ]);

  const box = $('report-list');
  const signature = JSON.stringify([shown, reportView.group, [...reportView.selected], data.places.map((place) => place.placeId)]);
  if (!force && box.dataset.sig === signature) return;
  box.dataset.sig = signature;
  if (!shown.length) {
    box.replaceChildren(h('p', { class: 'empty', text: data.reportsError || (reportView.status === 'open' && !reportView.text && !reportView.game ? 'No open reports.' : 'No reports here.') }));
    return;
  }
  if (reportView.group === 'none') {
    box.replaceChildren(h('div', { class: 'card rows' }, shown.map((report) => reportCard(report))));
    return;
  }
  // Grouped by the reported player, or by game.
  const keyOf = reportView.group === 'player'
    ? (report) => (report.reportedId === null || report.reportedId === undefined ? 'The game' : report.reportedName || `User ${report.reportedId}`)
    : (report) => (report.placeId ? (placeById(report.placeId) || {}).name || report.gameName || `Place ${report.placeId}` : 'No game');
  const groups = new Map();
  for (const report of shown) {
    const key = keyOf(report);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(report);
  }
  const sorted = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  box.replaceChildren(...sorted.map(([key, items]) => {
    const openOnes = items.filter((report) => report.status === 'open');
    return h('div', { class: 'report-group' },
      h('div', { class: 'group-head' }, h('b', { text: key }), h('span', { class: 'muted', text: openOnes.length ? `${openOnes.length} open` : plural(items.length, 'report') }),
        h('span', { class: 'grow' }),
        openOnes.length > 1 && btn('Resolve all', 'small quiet', () => bulkReports(openOnes, 'resolve'))),
      h('div', { class: 'card rows' }, items.map((report) => reportCard(report))));
  }));
}

async function bulkReports(list, what) {
  if (what === 'delete' && !await ask(`Delete ${plural(list.length, 'report')}?`, '', 'Delete', true)) return;
  await actEach(list, (report) => (what === 'resolve' ? change('POST', `/api/reports/${report.id}/resolve`, '{}') : change('DELETE', `/api/reports/${report.id}`)),
    (i, n) => `${what === 'resolve' ? 'Resolving' : 'Deleting'} ${i} of ${n}`, (n) => `${plural(n, 'report')} ${what === 'resolve' ? 'resolved' : 'deleted'}`);
  reportView.selected.clear();
  await loadReports();
}

views.reports = {
  title: 'Reports',
  // #reports[/game/<placeId>]
  show(args) {
    if (args[0] === 'game' && args[1]) { reportView.game = args[1]; reportView.status = ''; }
    renderReports(true);
  },
  render(what) { if (['reports', 'places'].includes(what)) renderReports(false); },
};

document.addEventListener('DOMContentLoaded', () => {
  for (const button of document.querySelectorAll('#reports-filter button')) {
    button.addEventListener('click', () => { reportView.status = button.dataset.filter; renderReports(true); });
  }
  $('reports-group').addEventListener('change', () => { reportView.group = $('reports-group').value; renderReports(true); });
  $('reports-game').addEventListener('change', () => { reportView.game = $('reports-game').value; renderReports(true); });
  $('reports-search').addEventListener('input', () => { reportView.text = $('reports-search').value; renderReports(true); });
});
