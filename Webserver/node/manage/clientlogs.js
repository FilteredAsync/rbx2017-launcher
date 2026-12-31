'use strict';

// Player logs (#playerlogs[/<id>]): what launchers sent after a game or a
// failure (lib/clientlogs.js). The server deletes each after 2 hours.

const playerLogs = { list: null, error: '', open: null, entry: null, part: 'game' };
const LOG_KINDS = { game: 'Game', join: 'Joining', launcher: 'Launcher', page: 'Launcher window' };
const LOG_ENDS = { closed: 'closed', crashed: 'crashed', failed: 'failed' };
const howItEnded = (entry) => (entry.kind === 'game' && entry.end === 'closed' ? 'Closed' : `${LOG_KINDS[entry.kind]} ${LOG_ENDS[entry.end]}`);

async function loadPlayerLogs() {
  try {
    playerLogs.list = (await getJson('/api/manage/client-logs')).logs;
    playerLogs.error = '';
  } catch (error) {
    playerLogs.error = error.message;
  }
  if (view === 'playerlogs' && !playerLogs.open) renderPlayerLogs();
}

async function openPlayerLog(id) {
  playerLogs.open = id;
  playerLogs.entry = null;
  renderPlayerLogs();
  try {
    const entry = await getJson(`/api/manage/client-logs/${id}`);
    if (playerLogs.open !== id) return;
    playerLogs.entry = entry;
    playerLogs.part = entry.gameLog ? 'game' : 'launcher';
  } catch (error) {
    if (playerLogs.open !== id) return;
    toast(error.message, 'error');
    location.hash = 'playerlogs';
    return;
  }
  renderPlayerLogs();
}

async function savePlayerLog(entry) {
  try {
    const response = await fetch(`/api/manage/client-logs/${entry.id}/file`, { headers: authHeaders(), cache: 'no-store' });
    if (!response.ok) throw answerError(response.status, await response.json().catch(() => ({})));
    const name = (/filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') || '') || [])[1] || 'log.txt';
    const url = URL.createObjectURL(await response.blob());
    h('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } catch (error) {
    toast(error.message, 'error');
  }
}

const logPlayer = (entry) => (entry.userId ? playerLink(entry.userId, entry.name) : h('span', { text: entry.name }));

function renderPlayerLogs() {
  const body = $('playerlogs-body');
  if (playerLogs.open) { renderPlayerLog(body); return; }
  const list = playerLogs.list || [];
  paint(body, JSON.stringify([playerLogs.error, playerLogs.list && list.map((entry) => [entry.id, ago(entry.at)])]), () => h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
    h('thead', {}, h('tr', {}, ['Player', 'Time', 'Game', 'End', 'Version', 'Size', ''].map((name) => h('th', { text: name, class: name === 'Size' ? 'num' : null })))),
    h('tbody', {}, list.length ? list.map((entry) => h('tr', {},
      h('td', {}, logPlayer(entry)),
      h('td', { text: ago(entry.at), title: when(entry.at) }),
      h('td', {}, entry.game ? entry.game.name || `Place ${entry.game.placeId}` : ''),
      h('td', {}, h('span', { class: `sub ${entry.end === 'closed' ? '' : 'bad'}`, text: howItEnded(entry) }), entry.problem ? h('div', { class: 'sub', text: entry.problem }) : null),
      h('td', { text: entry.version, title: entry.system }),
      h('td', { class: 'num', text: size(entry.size) }),
      h('td', { class: 'actions' }, h('a', { class: 'btn small', href: `#playerlogs/${entry.id}` }, 'Open'), btn('Download', 'small', () => savePlayerLog(entry))))) : h('tr', {}, h('td', { class: 'empty-cell', colspan: 7, text: playerLogs.error || (playerLogs.list ? 'No logs in the last 2 hours.' : 'Loading') }))))));
}

function renderPlayerLog(body) {
  const { entry, part } = playerLogs;
  const parts = [['game', 'Game log'], ['launcher', 'Launcher log']];
  paint(body, JSON.stringify([playerLogs.open, Boolean(entry), part]), () => (entry ? [
    h('div', { class: 'toolbar' }, h('a', { class: 'btn', href: '#playerlogs' }, 'Back'), segment(parts, part, (picked) => { playerLogs.part = picked; renderPlayerLogs(); }),
      h('span', { class: 'grow' }), btn('Copy', '', () => copyText(part === 'game' ? entry.gameLog : entry.launcherLog, 'Log copied')), btn('Download', '', () => savePlayerLog(entry))),
    facts([['Player', logPlayer(entry)], ['Time', when(entry.at)], ['Game', entry.game ? entry.game.name : null], ['End', `${howItEnded(entry)}${entry.code === null || entry.code === undefined ? '' : ` (exit code ${entry.code})`}`],
      ['Problem', entry.problem || null], ['Launcher', [entry.version, entry.system].filter(Boolean).join(', ')]]),
    h('pre', { class: 'log tall', tabindex: '0', text: (part === 'game' ? entry.gameLog : entry.launcherLog) || 'Nothing in it.' }),
  ] : h('p', { class: 'empty', text: 'Loading' })));
}

views.playerlogs = {
  title: 'Player logs',
  show(args) {
    if (/^[0-9a-f]{16}$/.test(args[0] || '')) { if (playerLogs.open !== args[0] || !playerLogs.entry) openPlayerLog(args[0]); return; }
    playerLogs.open = null;
    playerLogs.entry = null;
    renderPlayerLogs();
    loadPlayerLogs();
  },
  tick(current) { if (current === 'playerlogs' && !playerLogs.open) loadPlayerLogs(); },
};
