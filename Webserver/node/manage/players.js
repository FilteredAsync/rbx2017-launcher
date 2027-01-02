'use strict';

// The accounts the launcher, website, Studio and phone app share: the list
// (#players) and a page per player (#players/<name>) with their account, their
// games and everything on their record.

// Who is in which game now: name (lower case) -> place.
function playingNow() {
  const out = new Map();
  for (const place of data.places) {
    for (const server of place.servers || []) {
      for (const name of Array.isArray(server.players) ? server.players : []) out.set(String(name).toLowerCase(), place);
    }
  }
  return out;
}

const accountByName = (name) => data.accounts.find((item) => item.name.toLowerCase() === String(name).toLowerCase()) || null;
const accountById = (id) => data.accounts.find((item) => Number(item.userId) === Number(id)) || null;
// Their running ban, if there is one.
const banOf = (userId) => (data.moderation ? data.moderation.sanctions.find((item) => item.type === 'ban' && item.active && Number(item.userId) === Number(userId)) : null) || null;

// --- the list -----------------------------------------------------------------------------------

const people = { filter: 'all', sort: 'played', text: '' };
const DAY = 86400000;

// Playing counts as being here: a login lasts for weeks.
const lastHere = (account) => (String(account.lastPlayedAt || '') > String(account.lastLoginAt || '') ? account.lastPlayedAt : account.lastLoginAt);
// "2 h ago". Older than the numbers (data.playedSince) is not the same as never.
const lastPlayed = (account) => (account.lastPlayedAt ? ago(account.lastPlayedAt)
  : data.playedSince && String(account.createdAt).slice(0, 10) < data.playedSince ? `Before ${day(`${data.playedSince}T12:00:00`)}` : 'Never');

function accountMatches(account, playing) {
  const text = people.text.trim().toLowerCase();
  if (text && !account.name.toLowerCase().includes(text) && !String(account.userId).includes(text)
    && !(account.previousNames || []).some((name) => name.toLowerCase().includes(text))) return false;
  if (people.filter === 'playing') return playing.has(account.name.toLowerCase());
  if (people.filter === 'admins') return account.admin;
  if (people.filter === 'new') return Date.now() - Date.parse(account.createdAt) < 7 * DAY;
  if (people.filter === 'banned') return Boolean(banOf(account.userId));
  if (people.filter === 'away') return !lastHere(account) || Date.now() - Date.parse(lastHere(account)) > 30 * DAY;
  return true;
}

// When the accounts were last here, and how many are new each week.
const LAST_HERE = [[1, 'Today'], [7, 'This week'], [30, 'This month'], [Infinity, 'Longer ago']];
const WEEKS = 12;
function paintBand(list, playing) {
  const age = (iso) => (Date.now() - Date.parse(iso || 0)) / DAY;
  const here = LAST_HERE.map(([days, label], i) => ({ label, n: list.filter((account) => { const old = age(lastHere(account)); return old < days && (!i || old >= LAST_HERE[i - 1][0]); }).length }));
  const weeks = Array.from({ length: WEEKS }, (_, i) => ({ from: Date.now() - (WEEKS - i) * 7 * DAY, n: list.filter((account) => { const old = age(account.createdAt) / 7; return old >= WEEKS - 1 - i && old < WEEKS - i; }).length }));
  const most = Math.max(1, ...weeks.map((week) => week.n));
  const faces = list.filter((account) => playing.has(account.name.toLowerCase()));
  $('players-band').hidden = !list.length;
  paint($('players-band'), JSON.stringify([here, weeks.map((week) => week.n), faces.map((account) => account.name)]), () => [
    h('div', { class: 'band-part' }, h('h2', { text: 'Playing now' }),
      faces.length ? h('div', { class: 'band-faces' }, faces.slice(0, 24).map((account) => h('a', { href: `#${playerHash(account.name)}`, title: `${account.name}, ${playing.get(account.name.toLowerCase()).name}` }, facePic(account.name, account.userId))), faces.length > 24 ? h('span', { class: 'muted', text: `+${faces.length - 24}` }) : null)
        : h('p', { class: 'muted', text: 'Nobody.' })),
    h('div', { class: 'band-part' }, h('h2', { text: 'Last here' }),
      h('div', { class: 'here-bar', role: 'img', 'aria-label': here.map((part) => `${part.label} ${part.n}`).join(', ') }, here.map((part, i) => (part.n ? h('i', { class: `h${i}`, style: `flex-grow: ${part.n}`, title: `${part.label}: ${part.n}` }) : null))),
      h('div', { class: 'here-legend' }, here.map((part, i) => h('span', {}, h('i', { class: `h${i}` }), part.label, h('b', { text: part.n }))))),
    h('div', { class: 'band-part' }, h('h2', {}, 'New accounts', h('span', { class: 'muted', text: `${weeks[WEEKS - 1].n} this week` })),
      h('div', { class: 'week-bars', role: 'img', 'aria-label': `New accounts in each of the last ${WEEKS} weeks: ${weeks.map((week) => week.n).join(', ')}` },
        weeks.map((week) => h('span', { title: `Week from ${day(week.from)}: ${week.n}` }, h('i', { style: `height: ${(week.n / most) * 100}%` })))),
      h('div', { class: 'week-ends' }, h('span', { text: day(weeks[0].from) }), h('span', { text: 'Now' }))),
  ]);
}

function renderPlayers() {
  const playing = playingNow();
  const list = data.accounts;
  $('players-sub').textContent = data.accountsError || '';
  paintBand(list, playing);
  for (const button of document.querySelectorAll('#players-filter button')) {
    button.classList.toggle('active', button.dataset.filter === people.filter);
    const saved = people.filter;
    people.filter = button.dataset.filter;
    const n = list.filter((account) => accountMatches(account, playing)).length;
    people.filter = saved;
    badge(button, button.dataset.filter === 'all' ? '' : n || '');
  }
  const sorters = {
    played: (a, b) => (playing.has(b.name.toLowerCase()) - playing.has(a.name.toLowerCase())) || String(b.lastPlayedAt || '').localeCompare(String(a.lastPlayedAt || ''))
      || sorters.login(a, b),
    login: (a, b) => String(b.lastLoginAt || '').localeCompare(String(a.lastLoginAt || '')) || a.name.localeCompare(b.name),
    name: (a, b) => a.name.localeCompare(b.name),
    robux: (a, b) => (b.robux || 0) - (a.robux || 0),
    joined: (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')),
  };
  const shown = list.filter((account) => accountMatches(account, playing)).sort(sorters[people.sort] || sorters.played);
  // What waits about each of them, in the inbox.
  const against = new Map();
  for (const item of waiting()) if (item.kind === 'player' && item.userId !== null) against.set(Number(item.userId), item.reports.length + item.flags.length);
  const rows = $('account-rows');
  const focused = rows.contains(document.activeElement) ? document.activeElement : null;
  const refocus = focused && focused.dataset.kind ? [focused.closest('tr').dataset.name, focused.dataset.kind] : null;
  const signature = JSON.stringify([shown, [...against], shown.map((account) => [banOf(account.userId), playing.has(account.name.toLowerCase()) && playing.get(account.name.toLowerCase()).placeId])]);
  const changed = paint(rows, signature, () => (shown.length ? shown.map((account) => {
    const where = playing.get(account.name.toLowerCase());
    const reports = against.get(Number(account.userId)) || 0;
    const names = account.previousNames || [];
    return h('tr', { dataset: { name: account.name }, class: 'clickable', tabIndex: 0, onclick: () => { location.hash = playerHash(account.name); } },
      h('td', {}, h('div', { class: 'who-cell' }, facePic(account.name), h('div', {},
        h('div', { class: 'game-name' }, h('span', { text: account.name }), account.admin && h('span', { class: 'tag', text: 'Admin' }), banOf(account.userId) && h('span', { class: 'tag bad', text: 'Banned' })),
        where ? h('div', { class: 'sub playing', text: `Playing ${where.name}` })
          : h('div', { class: 'sub', text: names.length ? `Was ${names.join(', ')}` : `ID ${account.userId}` })))),
      h('td', { class: 'sub hide-sm nowrap', text: where ? 'Now' : lastPlayed(account), title: [when(account.lastPlayedAt), account.lastPlayed && account.lastPlayed.name].filter(Boolean).join(', ') }),
      h('td', { class: 'sub hide-sm nowrap', text: day(account.createdAt) }),
      h('td', { class: 'num' }, h('button', {
        type: 'button', class: 'linkish', title: `Give or take ${account.name}'s Robux`, dataset: { kind: 'robux' },
        text: number(account.robux), onclick: (event) => { event.stopPropagation(); changeRobux(account); },
      })),
      h('td', { class: 'num hide-sm' }, reports ? h('a', { class: 'bad-count', href: `#inbox/p${account.userId}`, text: reports, title: `${reports} to decide`, onclick: (event) => event.stopPropagation() }) : ''),
      h('td', { class: 'sub hide-sm', text: account.twoStep ? 'On' : 'Off' }),
      h('td', { class: 'right' }, adminSwitch(account)));
  }) : h('tr', {}, h('td', { class: 'empty-cell', colSpan: 7, text: list.length ? 'No player matches.' : 'No accounts yet.' }))));
  if (changed && refocus) {
    const row = Array.from(rows.children).find((tr) => tr.dataset.name === refocus[0]);
    const control = row && row.querySelector(`[data-kind="${refocus[1]}"]`);
    if (control) control.focus();
  }
}

function adminSwitch(account) {
  return h('input', {
    type: 'checkbox', class: 'switch', checked: account.admin, 'aria-label': `${account.name} is an admin`, dataset: { kind: 'admin' },
    onclick: (event) => event.stopPropagation(),
    onchange: (event) => {
      const on = event.target.checked;
      act(async () => {
        await change('POST', `/api/studio/accounts/${encodeURIComponent(account.name)}`, JSON.stringify({ admin: on }));
        await loadAccounts();
      }, on ? `Making ${account.name} an admin` : `Removing ${account.name} as admin`, on ? `${account.name} is an admin` : `${account.name} is no longer an admin`);
    },
  });
}

// Gives or takes an account's Robux (lib/robux.js).
function changeRobux(account) {
  const dialog = $('robux-dialog');
  $('robux-title').textContent = `${account.name}'s Robux`;
  $('robux-now').textContent = `They have R$ ${number(account.robux)}.`;
  $('robux-amount').value = '';
  dialog.returnValue = '';
  dialog.onclose = () => {
    if (dialog.returnValue !== 'ok') return;
    const amount = Math.trunc(Number($('robux-amount').value.replace(/[,\s]/g, '')));
    if (!Number.isFinite(amount) || amount === 0) { toast('Type an amount, such as 100 or -50.', 'error'); return; }
    act(async () => {
      await change('POST', `/api/studio/accounts/${encodeURIComponent(account.name)}/robux`, JSON.stringify({ amount }));
      await loadAccounts();
    }, amount > 0 ? `Giving ${account.name} R$ ${number(amount)}` : `Taking R$ ${number(-amount)} from ${account.name}`, 'Robux changed');
  };
  dialog.showModal();
  $('robux-amount').focus();
}

// The one website badge that is given by hand (lib/sitebadges.js).
function giveModelMaker(account) {
  const on = !account.modelMaker;
  act(async () => {
    await change('POST', `/api/studio/accounts/${encodeURIComponent(account.name)}/badge`, JSON.stringify({ key: 'modelmaker', on }));
    await loadAccounts();
  }, on ? `Giving ${account.name} a badge` : `Taking ${account.name}'s badge`, on ? `${account.name} is an Official Model Maker` : 'Badge taken');
}

// For someone who lost their phone and backup codes.
async function turnOffTwoStep(account) {
  if (!await ask(`Turn off 2-step for ${account.name}?`, 'After this their password alone signs them in. Check that it is really them asking.', 'Turn off', true)) return;
  act(async () => {
    await change('POST', `/api/studio/accounts/${encodeURIComponent(account.name)}/two-step`, '{}');
    await loadAccounts();
  }, 'Turning off 2-step', `2-step is off for ${account.name}`);
}

async function deleteAccount(account) {
  if (!await ask(`Delete ${account.name}?`, 'This is how a password is reset. They are logged out, and the next login with this name makes a new account that gets the games this one owns, so only do this for its owner.', 'Delete', true)) return;
  const done = await act(async () => {
    await change('DELETE', `/api/studio/accounts/${encodeURIComponent(account.name)}`);
    await loadAccounts();
  }, `Deleting ${account.name}`, `${account.name} deleted`);
  if (done !== null && view === 'player') location.hash = 'players';
}

// --- one player -----------------------------------------------------------------------------------

const player = { name: '', kind: '', record: null, recordFor: null, recordError: null };
const RECORD_KINDS = [['', 'All'], ['sanction', 'Warnings and bans'], ['flag', 'Messages'], ['report', 'Reports'], ['appeal', 'Appeals']];

async function loadRecord(account) {
  try {
    const result = await getJson(`/api/manage/moderation/users/${account.userId}`);
    Object.assign(player, { record: result, recordFor: account.userId, recordError: null });
  } catch (error) {
    Object.assign(player, { record: null, recordFor: account.userId, recordError: error.message });
  }
  if (view === 'player') renderPlayer();
}

function renderPlayer() {
  const account = accountByName(player.name);
  const body = $('player-body');
  if (!account) {
    paint($('player-head'), `none:${player.name}`, () => h('div', { class: 'head-text' }, h('h1', { text: player.name }),
      h('div', { class: 'meta', text: data.accountsError || (data.accounts.length ? 'No account with this name.' : 'Loading') })));
    body.dataset.sig = '';
    body.replaceChildren();
    return;
  }
  titleTab(account.name);
  if (player.recordFor !== account.userId) {
    Object.assign(player, { record: null, recordFor: account.userId, recordError: null });
    loadRecord(account);
  }
  const where = playingNow().get(account.name.toLowerCase());
  const ban = banOf(account.userId);
  const todo = waiting().filter((item) => Number(item.userId) === Number(account.userId));

  paint($('player-head'), JSON.stringify([account, where && where.placeId, ban, todo.map((item) => item.key)]), () => [
    facePic(account.name, account.userId, 'big'),
    h('div', { class: 'head-text' },
      h('h1', {}, account.name, account.admin && h('span', { class: 'tag', text: 'Admin' }), ban && h('span', { class: 'tag bad', text: flowersState(ban) ? 'Flowers Ban' : ban.until ? `Banned until ${whenIn(ban.until)}` : 'Banned for good' })),
      h('div', { class: 'meta' }, h('span', { text: `User ${account.userId}` }),
        (account.previousNames || []).length ? h('span', { text: `Was ${account.previousNames.join(', ')}` }) : null,
        where ? h('span', { class: 'playing' }, 'Playing ', link(where.name, `games/${where.placeId}`)) : h('span', { text: lastHere(account) ? `Here ${ago(lastHere(account))}` : 'Never logged in' }))),
    h('div', { class: 'head-actions' },
      todo.length ? link(`${todo.length} to decide`, `inbox/${todo[0].key}`, 'btn primary') : null,
      btn('Message', '', () => writeTo(account)),
      btn('Warn', '', () => sanction(account, 'warn')),
      ban ? btn('Lift ban', '', () => liftBan(account)) : btn('Ban', 'danger', () => sanction(account, 'ban')),
      iconBtn('more', 'More', (event) => openMenu(event.currentTarget, [
        { label: 'Give or take Robux', run: () => changeRobux(account) },
        { label: account.modelMaker ? 'Take the Official Model Maker badge' : 'Give the Official Model Maker badge', run: () => giveModelMaker(account) },
        account.twoStep && { label: 'Turn off 2-step', run: () => turnOffTwoStep(account) },
        { label: 'Copy user ID', run: () => copyText(String(account.userId), 'User ID copied') },
        { label: 'Delete account', danger: true, run: () => deleteAccount(account) },
      ]), { 'aria-haspopup': 'menu' })),
  ]);

  const owns = data.places.filter((place) => place.owner && Number(place.owner.userId) === Number(account.userId));
  const edits = data.places.filter((place) => (place.editors || []).some((editor) => Number(editor.userId) === Number(account.userId)));
  const by = data.reports.filter((report) => Number(report.reporterId) === Number(account.userId)).length;
  const about = data.reports.filter((report) => Number(report.reportedId) === Number(account.userId));
  const games = [...owns.map((place) => [place, 'Owner']), ...edits.map((place) => [place, 'Editor'])];
  const settings = data.moderation && data.moderation.settings;
  const signature = JSON.stringify([account, games.map(([place, role]) => [place.placeId, place.name, place.thumbnail, role]), by, about, player.record, player.recordError, player.kind, settings, data.trusted, data.hasUploads]);
  keepFocus(body, () => paint(body, signature, () => h('div', { class: 'player-cols' },
    h('div', { class: 'player-side' }, accountFacts(account, by),
      games.length ? h('div', {}, h('h2', { text: 'Games' }), h('div', { class: 'player-games' }, games.map(([place, role]) => h('a', { href: `#games/${place.placeId}` }, thumb(place, true), h('b', { text: place.name }), h('small', { text: role }))))) : null),
    h('div', { id: 'player-record' }, recordPart(account, about, settings)))));
}

function accountFacts(account, sent) {
  const fact = (label, value) => [h('dt', { text: label }), h('dd', {}, value)];
  const linkish = (text, run) => h('button', { type: 'button', class: 'linkish', text, onclick: run });
  return h('dl', { class: 'facts' },
    fact('Robux', h('span', {}, `R$ ${number(account.robux)} `, linkish('Change', () => changeRobux(account)))),
    fact('Joined', when(account.createdAt)),
    fact('Last played', account.lastPlayedAt ? h('span', {}, `${when(account.lastPlayedAt)} `, account.lastPlayed ? link(account.lastPlayed.name, `games/${account.lastPlayed.placeId}`) : null) : lastPlayed(account)),
    fact('Last login', account.lastLoginAt ? when(account.lastLoginAt) : 'Never'),
    fact('2-step', account.twoStep ? h('span', {}, 'On ', linkish('Turn off', () => turnOffTwoStep(account))) : 'Off'),
    fact('Reports sent', String(sent || 'None')),
    fact('Admin', adminSwitch(account)),
    data.hasUploads && !account.admin ? fact('Trusted maker', trustSwitch(account.userId, account.name)) : null);
}

// Warnings, bans, caught messages, reports and appeals on one line of time.
function recordPart(account, about, settings) {
  const { record } = player;
  if (!record) return h('p', { class: 'empty', text: player.recordError || 'Loading' });
  const strikes = new Map(record.strikes.map((strike) => [strike.flagId, strike]));
  const waits = (item, key) => (item.status === 'open' ? link('Decide', `inbox/${key}`, 'more') : null);
  const own = `p${account.userId}`;
  const all = [
    ...record.sanctions.map((item) => ({ at: item.at, kind: 'sanction', tone: item.type === 'ban' ? 'bad' : 'warn', node: () => [
      h('div', { class: 'ev-head' }, h('b', { text: sanctionName(item) }), item.active && item.type === 'ban' ? h('span', { class: 'tag bad', text: 'Active' }) : null, item.liftedAt ? h('span', { class: 'tag', text: 'Lifted' }) : null,
        h('span', { class: 'ev-meta' }, h('span', { text: item.liftedAt ? `${capital(byWho(item.by))}, lifted ${whenIn(item.liftedAt)}${item.liftedBy ? ` by ${item.liftedBy}` : ''}` : capital(byWho(item.by)) }), item.until && item.active ? h('span', { text: `Until ${whenIn(item.until)}` }) : null, flowersState(item) ? h('span', { text: flowersState(item) }) : null)),
      h('p', { class: 'ev-text', text: item.reason }), item.note ? h('p', { class: 'ev-seen', text: item.note }) : null, evadingText(item) ? h('p', { class: 'ev-seen', text: evadingText(item) }) : null, item.text ? h('q', { text: item.text }) : null,
      item.active && item.type === 'ban' ? btn('Lift ban', 'small', () => liftBan(account)) : null] })),
    ...record.flags.map((flag) => ({ at: flag.lastAt || flag.at, kind: 'flag', tone: flag.status === 'dismissed' ? 'off' : '', node: () => [flagEvidence(flag, true),
      waits(flag, own) || h('div', { class: 'ev-seen', text: `${flag.status === 'upheld' ? 'Upheld' : 'Dismissed'}${flag.by ? ` by ${flag.by}` : ''}${strikes.has(flag.id) ? `, still counts ${plural(strikes.get(flag.id).points, 'point')}` : ''}` })] })),
    ...record.strikes.filter((strike) => !record.flags.some((flag) => flag.id === strike.flagId)).map((strike) => ({ at: strike.at, kind: 'flag', tone: '', node: () => h('div', { class: 'ev-head' }, h('b', { text: categoryName(strike.category) }), h('span', { class: 'ev-meta', text: `${plural(strike.points, 'point')}, the message is no longer kept` })) })),
    ...about.map((report) => ({ at: report.at, kind: 'report', tone: '', node: () => [reportEvidence(report),
      waits(report, own) || h('div', { class: 'ev-seen', text: `${{ dismiss: 'Dismissed', warn: 'Warned', ban: 'Banned' }[report.outcome] || 'Resolved'}${report.resolvedBy ? ` by ${report.resolvedBy}` : ''}` })] })),
    ...record.appeals.map((item) => ({ at: item.at, kind: 'appeal', tone: item.status === 'accepted' ? 'good' : '', node: () => [
      h('div', { class: 'ev-head' }, h('b', { text: item.status === 'open' ? 'Appeal' : `Appeal ${item.status}` }), h('span', { class: 'ev-meta', text: item.by ? capital(byWho(item.by)) : null })),
      h('q', { text: item.text }), item.answer ? h('p', { class: 'ev-text', text: item.answer }) : null, waits(item, `a${item.id}`)] })),
  ].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const shown = all.filter((entry) => !player.kind || entry.kind === player.kind);
  let last = '';
  return [
    h('div', { class: 'record-head' }, h('h2', { text: 'Record' }), pointsMeter(record.user.points, settings && settings.ladder),
      record.strikes.length ? btn('Clear points', 'small', async () => {
        if (!await ask(`Clear ${account.name}'s points?`, 'Warnings and bans they already got stay on the record.', 'Clear')) return;
        await userAction(account, { action: 'clear-strikes' }, 'Clearing', 'Points cleared');
      }) : null),
    all.length ? h('div', { class: 'toolbar' }, segment(RECORD_KINDS.filter(([kind]) => !kind || kind === player.kind || all.some((entry) => entry.kind === kind)).map(([kind, label]) => [kind, label, kind ? all.filter((entry) => entry.kind === kind).length : '']), player.kind, (kind) => { player.kind = kind; renderPlayer(); })) : null,
    all.length ? h('ol', { class: 'line' }, shown.map((entry) => {
      const date = day(entry.at);
      const first = date !== last;
      last = date;
      return h('li', { class: entry.tone || null }, h('time', { text: first ? date : '', title: when(entry.at) }), h('div', { class: 'line-body' }, entry.node()));
    })) : h('p', { class: 'muted', text: 'Nothing on it.' }),
  ];
}

views.players = {
  title: 'Accounts',
  show() {
    if (!data.accounts.length) loadAccounts();
    renderPlayers();
  },
  render(what) { if (['accounts', 'places', 'reports', 'moderation'].includes(what)) renderPlayers(); },
};

views.player = {
  title: 'Player',
  show(args) {
    if (player.name !== args[0]) Object.assign(player, { recordFor: null, kind: '' });
    player.name = args[0];
    $('player-body').dataset.sig = '';
    if (!data.accounts.length) loadAccounts();
    renderPlayer();
    // On a phone the record is far below the account.
    if (args[1] === 'record' && isPhone.matches && $('player-record')) $('player-record').scrollIntoView();
  },
  render(what) {
    if (what === 'moderation' && accountByName(player.name)) loadRecord(accountByName(player.name));
    if (['accounts', 'places', 'reports', 'moderation', 'uploads', 'ads'].includes(what)) renderPlayer();
  },
};

document.addEventListener('DOMContentLoaded', () => {
  $('accounts-filter').addEventListener('input', () => { people.text = $('accounts-filter').value; renderPlayers(); });
  for (const button of document.querySelectorAll('#players-filter button')) {
    button.addEventListener('click', () => { people.filter = button.dataset.filter; renderPlayers(); });
  }
  $('players-sort').addEventListener('change', () => { people.sort = $('players-sort').value; renderPlayers(); });
});
