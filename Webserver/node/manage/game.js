'use strict';

// One game (#games/<id>/<tab>): overview, servers, converter report, log,
// settings and its file (replace, previous versions, icon, delete).

const TABS = ['overview', 'settings', 'files', 'assets', 'log'];
const OLD_TABS = { servers: 'overview', report: 'files' };   // older links
const AVATARS = { R6: 'R6', R15: 'R15', choice: 'Player choice' }; // lib/places.js AVATAR_TYPES
const CHAT_STYLES = { ClassicAndBubble: 'Window and bubbles', Classic: 'Window only', Bubble: 'Bubbles only' }; // lib/places.js CHAT_STYLES
const game = {
  id: null,
  tab: 'overview',
  dirty: false,          // the Settings tab has unsaved changes
  report: { placeId: null, value: undefined, loading: false },
  log: { placeId: null, lines: null, errorsOnly: false, text: '' },
  reportFilter: 'all',
  reportText: '',
};

function renderGame(full) {
  const place = placeById(game.id);
  if (!place) {
    $('game-head').replaceChildren(h('div', { class: 'empty', text: data.places.length ? 'This game is gone.' : 'Loading' }));
    return;
  }
  const state = gameState(place);
  const parent = gameOf(place);
  const meta = h('div', { class: 'meta' }, h('span', { text: `Place ${place.placeId}` }), h('span', { text: `Version ${place.version}` }),
    !parent && place.access === 'private' && h('span', { text: 'Private' }), !parent && place.price > 0 && h('span', { text: `R$ ${place.price.toLocaleString('en-US')}` }),
    parent ? h('span', {}, 'In ', link(parent.name, `games/${parent.placeId}`)) : place.creator && h('span', {}, 'By ', accountByName(place.creator.name) ? link(place.creator.name, playerHash(place.creator.name)) : place.creator.name));
  paint($('game-head'), JSON.stringify([data.accounts.length, place.name, place.placeId, place.version, place.thumbnail, place.enabled, place.offByAdmin, place.access, place.price, state, liveLine(place), place.creator, parent && parent.name]), () => [
    h('button', { type: 'button', class: 'thumb-edit', title: 'Change the icon', onclick: () => pick('thumb-file', place) }, thumb(place, true)),
    h('div', { class: 'head-text' }, h('h1', { text: place.name }), meta,
      h('div', { class: 'online' },
        state.kind !== 'off' && h('span', { class: `state ${state.kind}`, text: state.text, title: state.title || null }),
        liveLine(place) && h('span', { class: 'muted', text: liveLine(place) }),
        !place.enabled && place.offByAdmin && h('span', { class: 'muted', text: 'Turned off by an admin' }))),
    h('div', { class: 'head-actions' },
      h('label', { class: 'power' }, onlineSwitch(place), place.enabled ? 'Online' : 'Offline'),
      btn('Restart', '', () => restartGame(place), { disabled: !(place.servers || []).length }),
      btn('Replace file', '', () => pick('replace-file', place)),
      iconBtn('more', 'More', (event) => openMenu(event.currentTarget, [
        { label: 'Convert again', run: () => reconvert(place) },
        { label: 'Change icon', run: () => pick('thumb-file', place) },
        { label: 'Fix zeroed numbers', run: () => pick('restore-file', place) },
        !parent && { label: 'Add a subplace', run: () => openUpload(place.placeId) },
        { label: 'Copy place ID', run: () => copyText(place.placeId, 'Place ID copied') },
        { label: 'Delete game', danger: true, run: () => deleteGame(place) },
      ]), { 'aria-haspopup': 'menu' })),
  ]);
  for (const tab of document.querySelectorAll('#game-tabs a')) {
    tab.href = `#games/${place.placeId}/${tab.dataset.tab}`;
    tab.classList.toggle('active', tab.dataset.tab === game.tab);
    const report = reportOf(place.placeId);
    const counts = { files: report ? report.errors : 0, assets: data.missing.filter((asset) => !asset.replaced && (asset.usedBy || []).some((use) => use.placeId === place.placeId)).length };
    badge(tab, counts[tab.dataset.tab] || '', tab.dataset.tab === 'files' ? 'bad' : null);
  }
  for (const pane of document.querySelectorAll('section[data-view="game"] .pane')) pane.hidden = pane.dataset.pane !== game.tab;
  if (game.tab === 'overview') paintOverview(place);
  if (game.tab === 'assets') paint($('pane-assets'), JSON.stringify([place.placeId, data.missing, data.search && Object.values(data.search.assets).map((entry) => entry.state)]), () => gameAssets(place));
  if (game.tab === 'log') paintLog(place);
  if (game.tab === 'files') {
    paintFile(place);
    paintReport(place);
    paintGameSteps(place);
    if (versionsKey !== `${place.placeId}:${place.version}`) loadVersions(place);
  }
  if (game.tab === 'settings' && (full || !$('pane-settings').firstChild || $('pane-settings').dataset.id !== place.placeId)) {
    $('pane-settings').replaceChildren(settingsForm(place));
    $('pane-settings').dataset.id = place.placeId;
  }
}

// Overview: its servers and who is on them, what is wrong, the facts.
function paintOverview(place) {
  const report = reportOf(place.placeId);
  const missing = data.missing.filter((asset) => !asset.replaced && (asset.usedBy || []).some((use) => use.placeId === place.placeId));
  const cases = waiting().filter((item) => item.kind === 'player' && [...item.reports, ...item.flags].some((entry) => String(entry.placeId) === place.placeId));
  const about = data.reports.filter((report) => String(report.placeId) === place.placeId);
  const reports = [about.filter((report) => report.status === 'open').length, about.filter((report) => report.status !== 'open').length];
  const errors = data.overview ? data.overview.errors.filter((line) => line.placeId === place.placeId) : [];
  const root = gameOf(place) || place;
  const family = [root, ...subplacesOf(root)];
  const signature = JSON.stringify([place, report, missing.length, cases.map((item) => item.key), errors.slice(0, 5), reports, data.runner.running, data.accounts.length, family.map((member) => [member.placeId, member.name, playersIn(member)])]);
  paint($('pane-overview'), signature, () => {
    const fact = (label, value) => [h('dt', { text: label }), h('dd', {}, value)];
    const line = (kind, title, sub, label, hash) => h('div', { class: `todo-line ${kind}` }, h('div', { class: 'grow' }, title, sub ? h('small', { text: sub, title: sub }) : null), link(label, hash));
    const look = [
      report && report.loads === false ? line('bad', "Doesn't load", null, 'Report', `games/${place.placeId}/files`) : null,
      report && report.errors ? line('bad', plural(report.errors, 'converter error'), null, 'Report', `games/${place.placeId}/files`) : null,
      errors.length ? line('bad', plural(errors.length, 'logged error'), errors[0].text, 'Log', `games/${place.placeId}/log`) : null,
      cases.length ? line('warn', `${cases.length} to decide`, cases.map((item) => (item.userId === null ? 'The game itself' : item.name)).join(', '), 'Inbox', `inbox/game/${place.placeId}`) : null,
      missing.length ? line('', plural(missing.length, 'missing asset'), missing.slice(0, 3).map((asset) => asset.name || asset.id).join(', '), 'Show', `games/${place.placeId}/assets`) : null,
    ].filter(Boolean);
    return h('div', { class: 'game-cols' },
      h('div', {}, serversPane(place)),
      h('div', { class: 'game-side' },
        look.length ? h('div', {}, h('h2', { text: 'To look at' }), look) : null,
        family.length > 1 ? h('div', {}, h('h2', { text: 'Places' }), h('ul', { class: 'mini-list' }, family.map((member) => h('li', {},
          h('span', {}, member.placeId === place.placeId ? member.name : link(member.name, `games/${member.placeId}`)), h('small', { text: member === root ? 'Start' : playersIn(member) ? plural(playersIn(member), 'player') : 'Empty' }))))) : null,
        h('div', {}, h('h2', { text: 'About' }), place.description ? h('p', { class: 'about-text', text: place.description }) : null, h('dl', { class: 'facts' },
          fact('Players per server', String(place.maxPlayers)), fact('Avatars', AVATARS[place.avatarType] || 'R6'), fact('Added', day(place.createdAt)), fact('Changed', ago(place.updatedAt)), fact('Reports', h('span', { class: 'spaced' }, reports[0] ? link(`${reports[0]} waiting`, `inbox/game/${place.placeId}`) : null, reports[1] ? link(`${reports[1]} decided`, `inbox/done/game/${place.placeId}`) : null, reports[0] + reports[1] ? null : 'None'))))));
  });
}

// Report: the converter's checks and issues.
async function loadReport(place) {
  if (game.report.loading) return;
  game.report.loading = true;
  try {
    const result = await getJson(`/api/manage/games/${place.placeId}/report`);
    game.report = { placeId: place.placeId, value: result.report, loading: false };
  } catch (error) {
    game.report = { placeId: place.placeId, value: undefined, error: error.message, loading: false };
  }
  if (game.id === place.placeId && game.tab === 'files') paintReport(place);
}

function paintReport(place) {
  const pane = $('game-report');
  if (!pane) return;
  if (game.report.placeId !== place.placeId) {
    pane.dataset.sig = '';
    pane.replaceChildren(h('p', { class: 'empty', text: 'Loading' }));
    loadReport(place);
    return;
  }
  const report = game.report.value;
  keepFocus(pane, () => paint(pane, JSON.stringify([report, game.report.error, game.reportFilter, game.reportText]), () => {
    if (game.report.error) return h('p', { class: 'empty', text: game.report.error });
    if (!report) {
      return h('div', { class: 'empty-start padded' }, h('div', { text: 'No report yet.' }),
        btn('Convert again', '', () => reconvert(place)));
    }
    const checks = report.checks || {};
    const issues = report.issues || [];
    const count = (severity) => issues.filter((issue) => issue.severity === severity).length;
    const text = game.reportText.trim().toLowerCase();
    const shown = issues.filter((issue) => (game.reportFilter === 'all' || issue.severity === game.reportFilter)
      && (!text || `${issue.kind} ${issue.path} ${issue.message}`.toLowerCase().includes(text)));
    const order = { error: 0, warning: 1, info: 2 };
    shown.sort((a, b) => (order[a.severity] ?? 3) - (order[b.severity] ?? 3));
    const seg = h('div', { class: 'seg' }, [['all', 'All', issues.length], ['error', 'Errors', count('error')], ['warning', 'Warnings', count('warning')], ['info', 'Info', count('info')]]
      .map(([key, label, n]) => h('button', { type: 'button', class: game.reportFilter === key ? 'active' : '', onclick: () => { game.reportFilter = key; paintReport(place); } }, label, h('span', { class: 'n', text: n || '' }))));
    const search = findBox('Find an issue', game.reportText, (value) => { game.reportText = value; paintReport(place); });
    return [
      h('div', { class: 'card report-top' },
        h('div', { class: 'checks' },
          h('span', { class: `check-chip ${checks.loads === false ? 'bad' : checks.loads ? 'good' : ''}`, text: checks.loads === false ? "Doesn't load" : checks.loads ? 'Loads' : 'Not loaded yet' }),
          checks.scripts !== undefined && h('span', { class: 'check-chip', text: plural(Number(checks.scripts) || 0, 'script') }),
          h('span', { class: `check-chip ${checks.scriptsFailed ? 'bad' : ''}`, text: `${Number(checks.scriptsFailed) || 0} don't compile` }),
          h('span', { class: `check-chip ${checks.runErrors ? 'bad' : ''}`, text: plural(Number(checks.runErrors) || 0, 'run error') })),
        h('div', { class: 'muted small' }, `Converted ${whenIn(report.convertedAt)}`, report.converterVersion ? `, converter ${report.converterVersion}` : '')),
      h('div', { class: 'toolbar' }, seg, h('span', { class: 'grow' }), search),
      shown.length
        ? h('div', { class: 'table-wrap' }, h('table', { class: 'table issues' },
          h('thead', {}, h('tr', {}, h('th', { text: '' }), h('th', { text: 'Kind' }), h('th', { text: 'Where' }), h('th', { text: 'What' }))),
          h('tbody', {}, shown.slice(0, 1000).map((issue) => h('tr', {},
            h('td', {}, h('span', { class: `sev ${issue.severity}`, title: issue.severity })),
            h('td', { class: 'sub', text: issue.kind || '' }),
            h('td', { class: 'mono path', text: issue.path || '' }),
            h('td', { text: issue.message || '' }))))))
        : h('p', { class: 'empty', text: issues.length ? 'Nothing matches.' : 'No issues.' }),
    ];
  }));
}

async function reconvert(place) {
  if (!await ask(`Convert ${place.name} again?`, 'It uses the current converter and settings. Running servers restart on the new version, and the old file is kept.', 'Convert')) return;
  await act(() => change('POST', `/api/places/${place.placeId}/reconvert`, '{}'), `Converting ${place.name}`, 'Converted');
  game.report.placeId = null;
  loadOverview();
}

// Log: the always-on server's lines about this game.
async function loadGameLog(place) {
  try {
    const result = await getJson(`/api/manage/games/${place.placeId}/log?lines=600`);
    game.log.placeId = place.placeId;
    game.log.lines = result.lines || [];
  } catch (error) {
    game.log.placeId = place.placeId;
    game.log.lines = [error.message];
  }
  if (game.id === place.placeId && game.tab === 'log') paintLog(place);
}

const ERROR_WORDS = /\b(error|errors|failed|failure|crash(?:ed)?|could not|couldn't|not responding|timed out|refused|stopped by itself|exit code)\b/i;
function paintLog(place) {
  const pane = $('pane-log');
  if (!pane.firstChild) {
    const errorsOnly = h('input', { type: 'checkbox', id: 'log-errors' });
    errorsOnly.addEventListener('change', () => { game.log.errorsOnly = errorsOnly.checked; paintLog(placeById(game.id)); });
    const search = h('input', { type: 'search', class: 'search', placeholder: 'Find', 'aria-label': 'Find in the log' });
    search.addEventListener('input', () => { game.log.text = search.value; paintLog(placeById(game.id)); });
    pane.append(
      h('div', { class: 'toolbar' }, h('label', { class: 'inline check' }, errorsOnly, 'Errors only'), h('span', { class: 'grow' }), search,
        btn('Copy', '', () => copyText($('game-log').innerText, 'Log copied'))),
      h('div', { class: 'log rich', id: 'game-log' }));
  }
  if (game.log.placeId !== place.placeId) {
    game.log.lines = null;
    $('game-log').textContent = 'Loading';
    loadGameLog(place);
    return;
  }
  const out = $('game-log');
  const text = game.log.text.trim().toLowerCase();
  const lines = (game.log.lines || []).filter((line) => (!game.log.errorsOnly || (ERROR_WORDS.test(line) && !/script timeout \d+ s/.test(line))) && (!text || line.toLowerCase().includes(text)));
  const signature = JSON.stringify([lines.length, lines[lines.length - 1], text, game.log.errorsOnly]);
  if (out.dataset.sig === signature) return;
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed && out.contains(selection.anchorNode)) return;
  const follow = !out.dataset.sig || out.scrollHeight - out.scrollTop - out.clientHeight < 30;
  out.dataset.sig = signature;
  out.replaceChildren(...(lines.length ? lines.map((line) => {
    const match = /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\s+(.*)$/.exec(line);
    const bad = ERROR_WORDS.test(line) && !/script timeout \d+ s/.test(line);
    return h('div', { class: `log-line${bad ? ' bad' : ''}` }, match ? [h('span', { class: 'at', text: match[1].slice(5, 16) }), h('span', { text: match[2] })] : line);
  }) : [h('div', { class: 'muted', text: game.log.lines && game.log.lines.length ? 'Nothing matches.' : 'Nothing logged for this game yet.' })]));
  if (follow) out.scrollTop = out.scrollHeight;
}

// One server of a game, from its page or the list on Server.
const serverUrl = (place, server) => `/api/places/${place.placeId}/servers/${server.jobId}`;
const shortJob = (server) => `#${server.jobId.slice(0, 6)}`;
const canRestart = (server) => !/^r/.test(server.privateId || '');
const restartServer = (place, server) => act(() => change('POST', `${serverUrl(place, server)}/restart`, '{}'), `Restarting ${shortJob(server)}`, `${shortJob(server)} is restarting`);
async function stopServer(place, server) {
  const players = Array.isArray(server.players) ? server.players.length : 0;
  if (players && !await ask(`Stop ${shortJob(server)}?`, `${plural(players, 'player')} will be saved and sent back to the launcher.`, 'Stop', true)) return;
  act(() => change('POST', `${serverUrl(place, server)}/stop`, '{}'), `Stopping ${shortJob(server)}`, `${shortJob(server)} stopped`);
}

function serversPane(place) {
  const servers = place.servers || [];
  const parts = [];
  parts.push(h('h2', { text: servers.length ? plural(servers.length, 'server') : 'Servers' }));
  if (!servers.length) {
    const text = !place.enabled ? 'The game is offline.'
      : !data.runner.running ? 'Waiting for the always-on server.'
        : place.keepRunning ? 'Starting one.' : 'None running. One starts when someone joins.';
    parts.push(h('div', { class: 'card' }, h('p', { class: 'empty', text })));
  }
  if (servers.length) parts.push(h('div', { class: 'card rows' }, servers.map((server) => {
    const players = Array.isArray(server.players) ? server.players : null;
    const running = server.state === 'running';
    return h('div', { class: 'srv-line' },
      h('div', { class: 'srv-meta' },
        h('b', { class: running ? null : 'state-word', text: running ? `${players ? players.length : '?'} of ${server.maxPlayers || place.maxPlayers}` : capital(server.state) }),
        server.privateId ? h('span', { class: 'tag', text: server.privateName || 'Private server' }) : null,
        running && server.startedAt ? h('span', { text: `Up ${duration(Date.now() - Date.parse(server.startedAt))}` }) : null,
        running && server.memoryMB ? h('span', { text: `${server.memoryMB} MB` }) : null,
        h('code', { text: shortJob(server), title: `Job ${server.jobId}` })),
      h('div', { class: 'btn-row' },
        canRestart(server) && btn('Restart', 'small', () => restartServer(place, server)),
        btn('Stop', 'small', () => stopServer(place, server))),
      server.state === 'error' ? h('div', { class: 'srv-error people', text: server.lastError || 'It did not start.' }) : null,
      running && players && players.length ? h('div', { class: 'people' }, players.map((name) => h('a', { class: 'person', href: `#${playerHash(name)}` }, facePic(name), name))) : null);
  })));

  if (place.teamCreate) {
    const edit = place.cloudEdit;
    const editors = edit && Array.isArray(edit.editors) ? edit.editors : [];
    parts.push(h('h2', { text: 'Team Create' }));
    parts.push(h('p', { class: 'muted', text: !edit ? 'Nobody is editing.' : edit.state !== 'running' ? edit.state : editors.length ? `Editing now: ${editors.join(', ')}` : 'Open, nobody editing.' }));
  }

  const privates = place.privateServers || [];
  if (privates.length) {
    parts.push(h('h2', { text: `Private servers (${privates.length})` }));
    parts.push(h('div', { class: 'card list' }, privates.map((item) => h('div', { class: 'list-row' },
      h('div', { class: 'text' }, h('b', { text: item.name }),
        h('small', { text: `${item.owner}, ${plural(item.members, 'member')}${item.friends ? ', friends can join' : ''}` })),
      btn('Delete', 'small danger', async () => {
        if (!await ask(`Delete "${item.name}"?`, `It belongs to ${item.owner}. Anyone in it is saved and sent back.`, 'Delete', true)) return;
        act(() => change('DELETE', `/api/private-servers/${item.id}`), `Deleting ${item.name}`, `${item.name} deleted`);
      })))));
  }
  return parts;
}

function settingsForm(place) {
  const id = place.placeId;
  const ownedHere = Boolean(place.creator && place.creator.source === 'owner');
  const input = (props) => h('input', props);
  const name = input({ value: place.name, maxLength: 60, required: true });
  const description = h('textarea', { value: place.description || '', maxLength: 1000, rows: 3 });
  const maxPlayers = input({ type: 'number', min: 1, max: 50, value: String(place.maxPlayers) });
  const avatar = h('select', {}, Object.entries(AVATARS).map(([value, text]) => h('option', { value, text })));
  avatar.value = AVATARS[place.avatarType] ? place.avatarType : 'R6';
  const chat = h('select', {}, Object.entries(CHAT_STYLES).map(([value, text]) => h('option', { value, text })));
  chat.value = CHAT_STYLES[place.chatStyle] ? place.chatStyle : 'ClassicAndBubble';
  const keepRunning = input({ type: 'checkbox', class: 'switch', checked: place.keepRunning });
  const allowGear = input({ type: 'checkbox', class: 'switch', checked: place.allowGear });
  const special = input({ type: 'checkbox', class: 'switch', checked: place.specialOn });
  const teamCreate = input({ type: 'checkbox', class: 'switch', checked: place.teamCreate });
  const universe = input({ value: place.universeId || '', inputmode: 'numeric', placeholder: 'None' });
  const creator = input({
    maxLength: 60, disabled: ownedHere,
    value: ownedHere ? '' : place.credit || '',
    placeholder: ownedHere ? `${place.creator.name} (Studio owner)` : 'From the universe, or type a name',
  });
  const importer = input({ type: 'checkbox', class: 'switch', checked: place.importer });
  // The game it is part of: its own, or another game's start place.
  const hasPlaces = subplacesOf(place).length > 0;
  const parentPick = h('select', { disabled: hasPlaces }, h('option', { value: '', text: 'Its own game' }),
    data.places.filter((other) => !other.parentId && other.placeId !== id).sort((a, b) => a.name.localeCompare(b.name))
      .map((other) => h('option', { value: other.placeId, text: `${other.name} (${other.placeId})` })));
  parentPick.value = place.parentId || '';
  // Who may play, and the price: the whole game's, so set on its start place.
  const access = h('select', {}, h('option', { value: 'public', text: 'Public' }), h('option', { value: 'private', text: 'Private' }));
  access.value = place.access;
  const price = input({ type: 'number', min: 25, max: 1000, value: place.price ? String(place.price) : '', placeholder: 'Free' });
  const owner = input({ value: place.owner ? place.owner.name : '', placeholder: 'Admins only' });
  const editors = input({ value: (place.editors || []).map((editor) => editor.name).join(', '), placeholder: 'Names, separated by commas' });
  const field = (label, control, hint) => h('label', { class: 'field' }, h('span', { text: label }), control, hint && h('small', { text: hint }));
  const toggle = (title, hint, control) => h('label', { class: 'switch-row' }, h('div', {}, h('b', { text: title }), h('small', { text: hint })), control);

  const antiCheat = antiCheatFields(place);

  game.dirty = false;
  const save = h('button', { type: 'submit', class: 'btn primary', text: 'Save', disabled: true });
  const discard = btn('Discard', '', () => {
    game.dirty = false;
    $('pane-settings').replaceChildren(settingsForm(place));
  }, { hidden: true });
  const note = h('span', { class: 'save-note' });
  const markDirty = () => {
    if (game.dirty) return;
    game.dirty = true;
    save.disabled = false;
    discard.hidden = false;
    note.textContent = 'Unsaved changes';
  };
  const form = h('form', { class: 'settings card', autocomplete: 'off', oninput: markDirty, onchange: markDirty },
    field('Name', name),
    field('Description', description),
    field('Game', parentPick, hasPlaces ? 'It has subplaces of its own.' : 'Subplaces share their game\'s saves.'),
    place.parentId ? [] : h('div', { class: 'pair' }, field('Who can play', access, 'Private: its owner, editors and admins.'), field('Price in R$', price, '25 to 1,000, paid once.')),
    h('div', { class: 'pair' }, field('Players per server', maxPlayers), field('Avatars', avatar, 'Changes when players next spawn.')),
    h('div', { class: 'pair' }, field('Chat', chat, 'For games with a chat of their own. Joins after saving.')),
    h('div', { class: 'switches' },
      toggle('Keep a server running', 'Otherwise one starts on join and stops when empty.', keepRunning),
      toggle('Team Create', 'The owner and editors build it together in Studio.', teamCreate),
      toggle('Gear', 'Players bring the gear they equipped. Joins after saving.', allowGear),
      place.parentId ? [] : toggle('SpecialService', `Newer instances, functions and Luau.${place.needsSpecial ? ' This game uses some.' : ''} New servers.`, special)),
    antiCheat ? antiCheat.node : [],
    h('h3', { text: 'Studio access' }),
    h('div', { class: 'pair' }, field('Owner', owner), field('Editors', editors)),
    h('h3', { text: 'Credit' }),
    h('div', { class: 'pair' }, field('Roblox universe ID', universe, 'For its icon and creator.'), field('Creator', creator)),
    ownedHere ? [] : h('div', { class: 'switches' }, toggle('Under Importer', 'Players see Importer as its creator. So do games without one.', importer)),
    h('div', { class: 'save-bar' }, save, discard, note));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    act(async () => {
      const fields = {
        name: name.value, description: description.value, universeId: universe.value.trim(), teamCreate: teamCreate.checked,
        keepRunning: keepRunning.checked, maxPlayers: Number(maxPlayers.value) || undefined, avatarType: avatar.value,
        chatStyle: chat.value,
        allowGear: allowGear.checked,
      };
      if (!place.parentId) Object.assign(fields, { special: special.checked === place.specialOn ? undefined : special.checked, access: access.value, price: Number(price.value) || 0 });
      if (antiCheat) fields.anticheat = antiCheat.value();
      if (!ownedHere) Object.assign(fields, { creator: creator.value.trim(), importer: importer.checked });
      if (parentPick.value !== (place.parentId || '')) fields.parentId = parentPick.value;
      await change('POST', `/api/places/${id}`, JSON.stringify(fields));
      // Access only when it changed, so an owner whose account is gone doesn't block other saves.
      const names = editors.value.split(',').map((item) => item.trim()).filter(Boolean);
      const before = JSON.stringify([place.owner ? place.owner.name : '', (place.editors || []).map((editor) => editor.name)]);
      if (JSON.stringify([owner.value.trim(), names]) !== before) {
        await change('POST', `/api/places/${id}/access`, JSON.stringify({ owner: owner.value.trim(), editors: names }));
      }
      game.dirty = false;
      $('pane-settings').dataset.id = '';
    }, `Saving ${name.value}`, 'Saved');
  });
  return form;
}

// The report and the steps are drawn by themselves, so searching or picking
// there goes on while the file above them changes.
function paintFile(place) {
  const pane = $('pane-files');
  if (pane.dataset.id !== place.placeId) {
    pane.dataset.id = place.placeId;
    pane.replaceChildren(h('div', { id: 'game-file' }),
      h('div', { class: 'game-part' }, h('div', { class: 'home-head' }, h('h2', { text: 'Converter' }), btn('Convert again', '', () => reconvert(place))), h('div', { id: 'game-report' })),
      h('details', { class: 'notes', open: stepsOpen, ontoggle: (event) => { stepsOpen = event.target.open; } }, h('summary', { id: 'game-steps-title' }), h('div', { id: 'game-steps' })));
  }
  $('game-steps-title').textContent = `Steps for this game${place.converter ? ` (${Object.keys(place.converter).length} of its own)` : ''}`;
  const job = replacing && replacing.placeId === place.placeId ? replacing : null;
  const fixed = restoreResult && restoreResult.placeId === place.placeId ? restoreResult : null;
  const signature = JSON.stringify([place.file, place.fileSize, place.version, place.versionSource, place.uploadedFrom, place.createdAt, place.updatedAt, place.notes, versions.placeId === place.placeId && versions,
    fixed && [fixed.file, fixed.restored, fixed.stillZero], job && [job.phase, job.file && [job.file.name, job.file.size], job.error, job.result, job.phase === 'ready' && [playersIn(place), (place.servers || []).length]]]);
  paint($('game-file'), signature, () => filePart(place));
}

function filePart(place) {
  const fact = (label, value) => [h('dt', { text: label }), h('dd', {}, value)];
  const parts = [h('div', { class: 'split wide-left file-split' },
    h('div', { class: 'stack' }, replaceCard(place), versionsList(place)),
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Current file' })), h('dl', { class: 'facts' },
      fact('File', h('code', { text: `Server\\content\\${String(place.file || '?').replace(/\//g, '\\')}` })),
      fact('Size', size(place.fileSize)),
      fact('Version', `${place.version}${place.versionSource ? ` (${place.versionSource})` : ''}`),
      place.uploadedFrom && place.uploadedFrom !== place.versionSource ? fact('Uploaded from', place.uploadedFrom) : [],
      fact('Added', when(place.createdAt)),
      fact('Changed', when(place.updatedAt))),
    ))];
  if (restoreResult && restoreResult.placeId === place.placeId) parts.push(restoreCard(restoreResult));
  if (place.notes && place.notes.length) {
    parts.push(h('details', { class: 'notes' }, h('summary', { text: `Conversion notes (${place.notes.length})` }), h('pre', { text: place.notes.join('\n') })));
  }
  return parts;
}

let stepsOpen = false;       // the converter steps on the File tab are unfolded

async function restartGame(place) {
  const players = playersIn(place);
  if (players && !await ask(`Restart ${place.name}?`, `${players === 1 ? '1 player is' : `${players} players are`} saved and can join again right away.`, 'Restart')) return;
  act(() => change('POST', `/api/places/${place.placeId}/restart`, '{}'), `Restarting ${place.name}`, 'Restarting');
}

async function deleteGame(place) {
  const subs = subplacesOf(place).length;
  const orphans = subs === 1 ? ' Its subplace becomes a game of its own, offline.' : subs ? ` Its ${subs} subplaces become games of their own, offline.` : '';
  if (!await ask(`Delete ${place.name}?`, `The file moves to places\\deleted. Saves and the icon stay, and place ${place.placeId} is never reused.${orphans}`, 'Delete', true)) return;
  const done = await act(() => change('DELETE', `/api/places/${place.placeId}`), `Deleting ${place.name}`, `${place.name} deleted`);
  if (done) location.hash = 'games';
}

let pendingPlace = null;     // which game the hidden file inputs are for
let restoreResult = null;    // the last "Fix zeroed numbers" answer, shown on that game's File tab
function pick(inputId, place) {
  pendingPlace = place;
  $(inputId).value = '';
  $(inputId).click();
}

// --- replacing a game's file (File tab) ----------------------------------------------------
// Picked or dropped file -> "ready" (asks in place) -> "upload" -> "convert" ->
// "done" or "error". Kept here, not in the page, so polling can redraw the pane.
let replacing = null;        // { placeId, phase, file, percent, convertStarted, result, error }
let versions = { placeId: null, version: null, list: null };
let versionsKey = '';
const PLACE_FILE = /\.rbxlx?$/i;
const uploading = () => Boolean(replacing && (replacing.phase === 'upload' || replacing.phase === 'convert'));

function chooseReplacement(place, file) {
  if (!file) return;
  if (uploading()) { toast('Wait for the current upload to finish.', 'error'); return; }
  replacing = PLACE_FILE.test(file.name)
    ? { placeId: place.placeId, phase: 'ready', file }
    : { placeId: place.placeId, phase: 'error', file: null, error: `${file.name} isn't a place file. Use a .rbxl or .rbxlx.` };
  paintReplace();
}

function clearReplace() {
  if (uploading()) return;
  replacing = null;
  paintReplace();
}

function paintReplace() {
  const place = placeById(game.id);
  const card = $('replace-card');
  if (place && card) card.replaceWith(replaceCard(place));
}

async function startReplace() {
  const job = replacing;
  if (!job || !job.file || busy) return;
  const place = placeById(job.placeId);
  if (!place) return;
  busy = true;
  Object.assign(job, { phase: 'upload', percent: 0, error: null });
  paintReplace();
  try {
    const query = place.universeId ? `?universeId=${encodeURIComponent(place.universeId)}` : '';
    const result = await uploadFile(`/api/places/${place.placeId}/file${query}`, job.file, (percent) => {
      if (percent < 100) job.percent = percent;
      else if (job.phase === 'upload') Object.assign(job, { phase: 'convert', convertStarted: Date.now() });
      paintReplace();
    });
    Object.assign(job, { phase: 'done', result: { version: result.place.version, size: result.place.fileSize, notes: result.notes || [] } });
    if (game.id !== job.placeId || game.tab !== 'files') toast(`${place.name} updated`, 'good');
  } catch (error) {
    Object.assign(job, { phase: 'error', error: error.message });
    if (game.id !== job.placeId || game.tab !== 'files') toast(`${place.name}: ${error.message}`, 'error');
  } finally {
    busy = false;
    game.report.placeId = null;
    await loadPlaces();
  }
}

function replaceCard(place) {
  // A newer version since (restored, converted again): "Version 2 is live" is old news.
  if (replacing && replacing.placeId === place.placeId && replacing.phase === 'done' && place.version > replacing.result.version) replacing = null;
  const job = replacing && replacing.placeId === place.placeId ? replacing : null;
  const card = h('div', { class: 'card replace', id: 'replace-card' });
  if (!job) {
    card.append(h('label', { class: 'drop' },
      h('input', { type: 'file', accept: '.rbxl,.rbxlx', onchange: (event) => chooseReplacement(place, event.target.files[0]) }),
      h('span', { class: 'drop-main', text: 'Replace the place file' }),
      h('span', { class: 'drop-sub', text: 'Drop a .rbxl or .rbxlx here, or click to choose' })));
    return card;
  }
  const head = (mark, title, sub) => h('div', { class: 'replace-head' }, h('span', { class: 'file-icon' }, mark),
    h('div', { class: 'text' }, h('b', { text: title }), sub && h('small', { text: sub })));
  const file = job.file;
  const ext = file ? (file.name.split('.').pop() || '').toUpperCase().slice(0, 5) : '';

  if (job.phase === 'ready') {
    const players = playersIn(place);
    const servers = (place.servers || []).length;
    const restart = players ? `${plural(players, 'player')} online: they're saved, then the servers restart.`
      : servers ? 'Its servers restart on the new file.' : '';
    card.append(
      head(ext, file.name, `${size(file.size)}, now ${size(place.fileSize)}, version ${place.version}`),
      h('p', { class: 'replace-note', text: `${restart} The current file goes to Previous versions.`.trim() }),
      h('div', { class: 'btn-row' }, btn('Replace', 'primary', startReplace), btn('Cancel', '', clearReplace)));
  } else if (job.phase === 'upload' || job.phase === 'convert') {
    const converting = job.phase === 'convert';
    card.append(
      head(ext, file.name, size(file.size)),
      h('div', { class: `bar${converting ? ' working' : ''}` }, h('span', { style: converting ? '' : `width: ${job.percent}%` })),
      h('div', { class: 'replace-step', id: 'replace-step', text: replaceStep(job) }));
  } else if (job.phase === 'done') {
    card.classList.add('good');
    const notes = job.result.notes;
    const fresh = versions.placeId === place.placeId && versions.version === place.version && versions.list && versions.list.length;
    const undo = btn('Undo', '', () => restoreVersion(place, versions.list[0], true));
    undo.disabled = !fresh;
    card.append(
      head(icon('check'), `Version ${job.result.version} is live`, file.name),
      notes.length ? h('details', { class: 'notes' }, h('summary', { text: `Conversion notes (${notes.length})` }), h('pre', { text: notes.join('\n') })) : null,
      h('div', { class: 'btn-row' }, btn('Done', 'primary', clearReplace), undo));
  } else {
    card.classList.add('bad');
    card.append(
      head(icon('alert'), file ? "Couldn't replace the file" : 'Not a place file', job.error),
      h('div', { class: 'btn-row' },
        file && btn('Try again', 'primary', startReplace),
        btn(file ? 'Choose another' : 'Choose a file', '', () => pick('replace-file', place)),
        btn('Cancel', '', clearReplace)));
  }
  return card;
}

function replaceStep(job) {
  if (job.phase === 'upload') return `Uploading ${job.percent}%`;
  const seconds = Math.round((Date.now() - job.convertStarted) / 1000);
  return `Converting${seconds >= 2 ? `, ${seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`}` : ''}`;
}
setInterval(() => {
  if (replacing && replacing.phase === 'convert' && $('replace-step')) $('replace-step').textContent = replaceStep(replacing);
}, 1000);

// --- earlier versions of a game's file ----------------------------------------------------------

async function loadVersions(place) {
  const key = `${place.placeId}:${place.version}`;
  if (versionsKey === key) return;
  versionsKey = key;
  let list = [];
  try { list = (await getJson(`/api/places/${place.placeId}/versions`)).versions || []; } catch (error) { /* shown as none */ }
  if (versionsKey !== key) return;
  versions = { placeId: place.placeId, version: place.version, list };
  if (game.id === place.placeId && game.tab === 'files') renderGame(false);
}

function versionsList(place) {
  if (versions.placeId !== place.placeId || !versions.list || !versions.list.length) return null;
  return h('div', { class: 'versions' },
    h('h2', { text: 'Previous versions' }),
    h('div', { class: 'card list' }, versions.list.map((version) => h('div', { class: 'list-row' },
      h('div', { class: 'text' }, h('b', { text: when(version.savedAt) }), h('small', { text: size(version.size) })),
      btn('Restore', 'small', () => restoreVersion(placeById(place.placeId) || place, version))))));
}

async function restoreVersion(place, version, undo) {
  if (!undo) {
    const players = playersIn(place);
    const restart = players ? ` ${plural(players, 'player')} are saved, then the servers restart.` : '';
    if (!await ask(`Restore the file from ${whenIn(version.savedAt)}?`, `It becomes version ${place.version + 1}, and the current file goes to Previous versions.${restart}`, 'Restore')) return;
  }
  const result = await act(() => change('POST', `/api/places/${place.placeId}/versions/${encodeURIComponent(version.id)}/restore`, '{}'),
    undo ? 'Putting the old file back' : 'Restoring', undo ? 'Undone' : 'Restored');
  if (!result) return;
  if (undo) replacing = null;
  versionsKey = `${place.placeId}:${result.place.version}`;
  versions = { placeId: place.placeId, version: result.place.version, list: result.versions || [] };
  renderGame(false);
}

function restoreCard(result) {
  const shown = result.stillZero.slice(0, 1000).map((entry) => `${entry.path}  (${entry.reason})`);
  if (result.stillZero.length > shown.length) shown.push(`... and ${result.stillZero.length - shown.length} more`);
  return h('div', { class: 'card restore-result' },
    h('b', { text: result.restored.length ? `Restored ${plural(result.restored.length, 'value')} from ${result.file}` : `Nothing to fix from ${result.file}` }),
    result.stillZero.length ? h('details', { class: 'notes', open: result.open, ontoggle: (event) => { result.open = event.target.open; } },
      h('summary', { text: `Still 0 (${result.stillZero.length})` }), h('pre', { text: shown.join('\n') })) : null);
}

views.game = {
  title: 'Game',
  show(args) {
    const [id, tab] = args;
    const switched = game.id !== id;
    game.id = id;
    game.tab = TABS.includes(tab) ? tab : OLD_TABS[tab] || 'overview';
    if (switched) {
      $('pane-settings').dataset.id = '';
      $('pane-log').replaceChildren();
      game.log = { placeId: null, lines: null, errorsOnly: false, text: '' };
      game.reportFilter = 'all';
      game.reportText = '';
    }
    renderGame(switched);
  },
  render(what) {
    if (['places', 'overview', 'missing', 'reports', 'moderation'].includes(what)) renderGame(false);
  },
  tick(current) {
    if (current === 'game' && game.tab === 'log' && placeById(game.id)) loadGameLog(placeById(game.id));
  },
  dirty: () => game.dirty,
  // Leaving a game (or its Settings tab) with unsaved settings asks first.
  async leave(next, args) {
    if (!game.dirty) return true;
    if (next === 'game' && args[0] === game.id && args[1] === 'settings') return true;
    const place = placeById(game.id);
    if (!await ask('Discard your changes?', place ? `${place.name}'s settings aren't saved.` : '', 'Discard', true)) return false;
    game.dirty = false;
    return true;
  },
};

document.addEventListener('DOMContentLoaded', () => {
  // The game page's hidden inputs
  $('replace-file').addEventListener('change', () => { if (pendingPlace) chooseReplacement(pendingPlace, $('replace-file').files[0]); });
  $('restore-file').addEventListener('change', async () => {
    const file = $('restore-file').files[0];
    const place = pendingPlace;
    if (!file || !place) return;
    if (!await ask(`Fix zeroed numbers in ${place.name}?`, `IntValues that are 0 get their numbers from ${file.name}. Nothing else changes. Running servers restart, and the old version is kept.`, 'Fix')) return;
    act(async (note) => {
      const result = await uploadFile(`/api/places/${place.placeId}/restore-values?name=${encodeURIComponent(file.name)}`, file,
        (percent) => note.say(percent < 100 ? `Uploading ${percent}%` : 'Comparing'));
      const missingFirst = (entry) => (entry.reason === 'no counterpart' ? 0 : 1);
      restoreResult = { placeId: place.placeId, file: file.name, restored: result.restored, stillZero: result.stillZero.sort((a, b) => missingFirst(a) - missingFirst(b)) };
    }, `Uploading ${file.name}`, 'Done');
  });
  $('thumb-file').addEventListener('change', () => {
    const file = $('thumb-file').files[0];
    const place = pendingPlace;
    if (!file || !place) return;
    if (file.size > 4 * 1024 * 1024) { toast('Icons can be up to 4 MB.', 'error'); return; }
    act(() => change('POST', `/api/thumbnails/${place.placeId}`, file, 'application/octet-stream'), 'Uploading the icon', 'Icon changed');
  });

  // Drop a file anywhere on the File tab.
  const filesPane = $('pane-files');
  filesPane.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = uploading() ? 'none' : 'copy';
    filesPane.classList.add('dragging');
  });
  filesPane.addEventListener('dragleave', (event) => {
    if (!filesPane.contains(event.relatedTarget)) filesPane.classList.remove('dragging');
  });
  filesPane.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    filesPane.classList.remove('dragging');
    const place = placeById(game.id);
    if (place) chooseReplacement(place, event.dataTransfer.files[0]);
  });
});
