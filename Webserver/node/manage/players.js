'use strict';

// The accounts the launcher, website, Studio and phone app share: the list
// (#players) and a page per player (#players/<name>/<tab>) with their games,
// strikes, bans and reports.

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

const people = { filter: 'all', sort: 'login', text: '' };
const DAY = 86400000;

function accountMatches(account, playing) {
  const text = people.text.trim().toLowerCase();
  if (text && !account.name.toLowerCase().includes(text) && !String(account.userId).includes(text)
    && !(account.previousNames || []).some((name) => name.toLowerCase().includes(text))) return false;
  if (people.filter === 'playing') return playing.has(account.name.toLowerCase());
  if (people.filter === 'admins') return account.admin;
  if (people.filter === 'new') return Date.now() - Date.parse(account.createdAt) < 7 * DAY;
  if (people.filter === 'banned') return Boolean(banOf(account.userId));
  if (people.filter === 'away') return !account.lastLoginAt || Date.now() - Date.parse(account.lastLoginAt) > 30 * DAY;
  return true;
}

function renderPlayers() {
  const playing = playingNow();
  const list = data.accounts;
  const admins = list.filter((account) => account.admin).length;
  const online = list.filter((account) => playing.has(account.name.toLowerCase())).length;
  $('players-sub').textContent = data.accountsError || (list.length ? `${plural(list.length, 'account')}, ${plural(admins, 'admin')}, ${online} playing` : '');
  for (const button of document.querySelectorAll('#players-filter button')) {
    button.classList.toggle('active', button.dataset.filter === people.filter);
    const saved = people.filter;
    people.filter = button.dataset.filter;
    const n = list.filter((account) => accountMatches(account, playing)).length;
    people.filter = saved;
    badge(button, button.dataset.filter === 'all' ? '' : n || '');
  }
  const sorters = {
    login: (a, b) => String(b.lastLoginAt || '').localeCompare(String(a.lastLoginAt || '')) || a.name.localeCompare(b.name),
    name: (a, b) => a.name.localeCompare(b.name),
    robux: (a, b) => (b.robux || 0) - (a.robux || 0),
    joined: (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')),
  };
  const shown = list.filter((account) => accountMatches(account, playing)).sort(sorters[people.sort] || sorters.login);
  const against = new Map();
  for (const report of data.reports) {
    if (report.status !== 'open' || report.reportedId === null || report.reportedId === undefined) continue;
    against.set(Number(report.reportedId), (against.get(Number(report.reportedId)) || 0) + 1);
  }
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
      h('td', { class: 'sub hide-sm nowrap', text: account.lastLoginAt ? ago(account.lastLoginAt) : 'Never', title: when(account.lastLoginAt) }),
      h('td', { class: 'sub hide-sm nowrap', text: day(account.createdAt) }),
      h('td', { class: 'num' }, h('button', {
        type: 'button', class: 'linkish', title: `Give or take ${account.name}'s Robux`, dataset: { kind: 'robux' },
        text: number(account.robux), onclick: (event) => { event.stopPropagation(); changeRobux(account); },
      })),
      h('td', { class: 'num hide-sm' }, reports ? h('span', { class: 'bad-count', text: reports, title: plural(reports, 'open report') }) : ''),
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

const PLAYER_TABS = ['overview', 'moderation', 'reports'];
const player = { name: '', tab: 'overview', record: null, recordFor: null, recordError: null };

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
  for (const tab of document.querySelectorAll('#player-tabs a')) {
    tab.href = `#${playerHash(player.name, tab.dataset.tab)}`;
    tab.classList.toggle('active', tab.dataset.tab === player.tab);
  }
  $('player-tabs').hidden = !account;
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
  const about = data.reports.filter((report) => Number(report.reportedId) === Number(account.userId));
  const open = about.filter((report) => report.status === 'open').length;
  for (const tab of document.querySelectorAll('#player-tabs a')) {
    if (tab.dataset.tab === 'reports') badge(tab, about.length || '', open ? 'bad' : null);
    if (tab.dataset.tab === 'moderation') badge(tab, player.record && player.record.user.points ? player.record.user.points : '', 'bad');
  }

  paint($('player-head'), JSON.stringify([account, where && where.placeId, ban]), () => [
    h('span', { class: 'face big', 'aria-hidden': 'true', text: account.name.charAt(0).toUpperCase() }),
    h('div', { class: 'head-text' },
      h('h1', {}, account.name, account.admin && h('span', { class: 'tag', text: 'Admin' }), ban && h('span', { class: 'tag bad', text: ban.until ? `Banned until ${whenIn(ban.until)}` : 'Banned for good' })),
      h('div', { class: 'meta' }, h('span', { text: `User ${account.userId}` }),
        (account.previousNames || []).length ? h('span', { text: `Was ${account.previousNames.join(', ')}` }) : null,
        where && h('span', { class: 'playing' }, 'Playing ', link(where.name, `games/${where.placeId}/servers`)))),
    h('div', { class: 'head-actions' },
      btn('Robux', '', () => changeRobux(account)),
      btn('Warn', '', () => sanction(account, 'warn')),
      ban ? btn('Lift ban', '', () => liftBan(account)) : btn('Ban', 'danger', () => sanction(account, 'ban')),
      iconBtn('more', 'More', (event) => openMenu(event.currentTarget, [
        account.twoStep && { label: 'Turn off 2-step', run: () => turnOffTwoStep(account) },
        { label: 'Copy user ID', icon: null, run: () => copyText(String(account.userId), 'User ID copied') },
        { label: 'Delete account', danger: true, run: () => deleteAccount(account) },
      ]), { 'aria-haspopup': 'menu' })),
  ]);

  if (player.tab === 'overview') paintPlayerOverview(body, account);
  if (player.tab === 'moderation') paintRecord(body, account);
  if (player.tab === 'reports') {
    paint(body, `reports${JSON.stringify(about)}`, () => (about.length
      ? h('div', { class: 'card rows' }, about.map((report) => reportCard(report, { compact: true })))
      : h('p', { class: 'empty', text: 'Nobody reported them.' })));
  }
}

function paintPlayerOverview(body, account) {
  const owns = data.places.filter((place) => place.owner && Number(place.owner.userId) === Number(account.userId));
  const edits = data.places.filter((place) => (place.editors || []).some((editor) => Number(editor.userId) === Number(account.userId)));
  const by = data.reports.filter((report) => Number(report.reporterId) === Number(account.userId));
  const fact = (label, value) => [h('dt', { text: label }), h('dd', {}, value)];
  const names = account.previousNames || [];
  paint(body, `overview${JSON.stringify([account, owns.map((place) => [place.placeId, place.name]), edits.map((place) => place.placeId), by.length])}`, () => h('div', { class: 'split even' },
    h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', { text: 'Account' })),
      h('dl', { class: 'facts' },
        fact('Joined', when(account.createdAt)),
        fact('Last login', account.lastLoginAt ? `${when(account.lastLoginAt)} (${ago(account.lastLoginAt)})` : 'Never'),
        fact('Robux', h('span', {}, `R$ ${number(account.robux)} `, h('button', { type: 'button', class: 'linkish', text: 'Change', onclick: () => changeRobux(account) }))),
        fact('Previous names', names.length ? names.join(', ') : 'None'),
        fact('2-step', account.twoStep ? h('span', {}, 'On ', h('button', { type: 'button', class: 'linkish', text: 'Turn off', onclick: () => turnOffTwoStep(account) })) : 'Off'),
        fact('Admin', h('label', { class: 'inline check' }, adminSwitch(account), account.admin ? 'Yes' : 'No')),
        fact('Reports sent', by.length ? String(by.length) : 'None')),
      h('div', { class: 'card-foot spread' }, h('span', { text: 'Forgotten password? Delete the account, and the next login with this name makes a new one.' }), btn('Delete account', 'danger', () => deleteAccount(account)))),
    h('div', { class: 'card rows' },
      h('div', { class: 'card-head' }, h('h2', { text: 'Games' })),
      h('div', { class: 'ruled' }, owns.length || edits.length ? [...owns.map((place) => [place, 'Owner']), ...edits.map((place) => [place, 'Editor'])].map(([place, role]) => h('a', { class: 'busy-row', href: `#games/${place.placeId}` },
        thumb(place), h('span', { class: 'busy-name', text: place.name }), h('span', { class: 'muted', text: role })))
        : h('p', { class: 'muted pad', text: 'They own and edit none.' })))));
}

// Strikes, warnings and bans, flagged messages and appeals (lib/moderation.js).
function paintRecord(body, account) {
  const record = player.record;
  paint(body, `record${JSON.stringify([record, player.recordError, account.name, data.moderation && data.moderation.settings])}`, () => {
    if (!record) return h('p', { class: 'empty', text: player.recordError || 'Loading' });
    const settings = data.moderation ? data.moderation.settings : null;
    const points = record.user.points;
    const next = settings ? settings.ladder.find((step) => step.points > points) : null;
    const flagText = (id) => { const flag = record.flags.find((item) => item.id === id); return flag ? flag.text : ''; };
    return [
      h('div', { class: 'split even' },
        h('div', { class: 'card rows' },
          h('div', { class: 'card-head' }, h('h2', { text: 'Strikes' }), h('span', { class: 'card-note', text: settings ? `Last ${settings.windowDays} days` : '' }),
            record.strikes.length ? btn('Clear strikes', 'small', async () => {
              if (!await ask(`Clear ${account.name}'s strikes?`, 'Warnings and bans they already got stay on the record.', 'Clear')) return;
              await userAction(account, { action: 'clear-strikes' }, 'Clearing strikes', 'Strikes cleared');
            }) : null),
          h('div', { class: 'strike-total' }, h('b', { text: plural(points, 'point') }), next ? h('span', { text: `${next.days ? `${next.days} day ban` : 'Warning'} at ${next.points}` }) : null),
          h('div', { class: 'ruled' }, record.strikes.map((strike) => h('div', { class: 'strike-row' }, h('span', { class: 'points', text: `+${strike.points}` }),
            h('span', { class: 'strike-text' }, h('b', { text: categoryName(strike.category) }), flagText(strike.flagId) && h('span', { class: 'muted', text: flagText(strike.flagId) })),
            h('span', { class: 'muted nowrap', text: ago(strike.at), title: when(strike.at) }))))),
        h('div', { class: 'card rows' },
          h('div', { class: 'card-head' }, h('h2', { text: 'Warnings and bans' })),
          h('div', { class: 'ruled' }, record.sanctions.length ? record.sanctions.map((item) => h('div', { class: 'sanction-row' },
            h('div', {}, h('b', { text: sanctionName(item) }), item.active && item.type === 'ban' ? h('span', { class: 'tag bad', text: 'Active' }) : null,
              item.liftedAt ? h('span', { class: 'tag', text: 'Lifted' }) : null, h('span', { class: 'muted right-end', text: when(item.at) })),
            h('div', { text: item.reason }),
            item.note ? h('div', { class: 'muted', text: item.note }) : null,
            item.text ? h('q', { text: item.text }) : null,
            h('div', { class: 'muted small', text: item.liftedAt ? `${capital(byWho(item.by))}, lifted ${whenIn(item.liftedAt)}${item.liftedBy ? ` by ${item.liftedBy}` : ''}` : capital(byWho(item.by)) })))
            : h('p', { class: 'muted pad', text: 'None.' })))),
      record.appeals.length ? h('div', { class: 'stack' }, h('h2', { class: 'section-title', text: 'Appeals' }), record.appeals.map((item) => appealCard(item, true))) : null,
      record.flags.length ? h('div', { class: 'stack' }, h('h2', { class: 'section-title', text: 'Flagged messages' }), flagsTable(record.flags, { own: true })) : null,
    ];
  });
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
    if (player.name !== args[0]) player.recordFor = null;
    player.name = args[0];
    player.tab = PLAYER_TABS.includes(args[1]) ? args[1] : 'overview';
    $('player-body').dataset.sig = '';
    if (!data.accounts.length) loadAccounts();
    renderPlayer();
  },
  render(what) {
    if (what === 'moderation' && accountByName(player.name)) loadRecord(accountByName(player.name));
    if (['accounts', 'places', 'reports', 'moderation'].includes(what)) renderPlayer();
  },
};

document.addEventListener('DOMContentLoaded', () => {
  $('accounts-filter').addEventListener('input', () => { people.text = $('accounts-filter').value; renderPlayers(); });
  for (const button of document.querySelectorAll('#players-filter button')) {
    button.addEventListener('click', () => { people.filter = button.dataset.filter; renderPlayers(); });
  }
  $('players-sort').addEventListener('change', () => { people.sort = $('players-sort').value; renderPlayers(); });
});
