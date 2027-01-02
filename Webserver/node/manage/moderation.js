'use strict';

// Bans and warnings (#inbox/bans), what the protection found in players' games
// (#inbox/samples, lib/samples.js) and the rules (#inbox/rules): strikes, the
// filter, makers who are trusted and the anti-cheat (lib/moderation.js). The
// dialog that warns or bans a player is used by a player's page too. What
// waits for a decision is in inbox.js.

const MOD_TABS = ['bans', 'samples', 'settings'];
const mod = {
  tab: 'bans',
  text: '',
  who: 'active',        // sanctions shown: active | warn | ban | ''
  draft: null,          // changed settings not saved yet
  dirty: false,
  answers: new Map(),   // appeal ID -> the answer being typed, so polling can't lose it
  tested: null,         // the last answer of "Try the filter"
  testText: '',
  open: new Set(),      // samples unfolded
};

const CATEGORIES = {
  swearing: 'Swearing', sexual: 'Sexual content', slur: 'Slur', hate: 'Hate speech', severe: 'Severe', 'self-harm': 'Self-harm', threat: 'Threat',
  grooming: 'Grooming', scam: 'Scam', invite: 'Invite link', link: 'Link', custom: 'Blocked word', cheating: 'Exploiting', evading: 'Ban evasion',
};
const SOURCES = {
  game: 'Game chat', chat: 'Chat', message: 'Message', forum: 'Forum', group: 'Group', profile: 'Profile', name: 'Username', 'game page': 'Game page', 'anti-cheat': 'Anti-cheat', 'ban evasion': 'Accounts',
};
const categoryName = (key) => CATEGORIES[key] || String(key || 'Other');
const sourceName = (key) => SOURCES[key] || String(key || '');

// "Warning", "3 day ban", "Permanent ban"
function sanctionName(item) {
  if (item.type !== 'ban') return 'Warning';
  if (item.lock) return 'Locked';
  if (item.flowers) return 'Flowers Ban';
  if (!item.until) return 'Permanent ban';
  const hours = (Date.parse(item.until) - Date.parse(item.at)) / 3600000;
  return hours < 23 ? `${Math.max(1, Math.round(hours))} hour ban` : `${Math.round(hours / 24)} day ban`;
}
const evadingText = (item) => (item.flowers && item.flowers.evading && item.flowers.evading.text) || null;
// How far a Flowers Ban is, or null (lib/flowers.js). Until it has happened the player can still play.
function flowersState(item) {
  if (!item.flowers || !item.active) return null;
  const { phase, played } = item.flowers;
  if (phase === 'showing') return 'Happening now';
  return phase === 'waiting' ? `Waiting, ${Math.min(5, Math.floor(played / 60))} of 5 min played` : null;
}
// A guest has a negative ID and no page.
const playerLink = (userId, name, tab) => (accountById(userId) ? link(name, playerHash(accountById(userId).name, tab), 'plain strong') : h('span', { class: 'strong', text: name }));

// Changes that also change the counts and the lists.
async function modChange(path, body, busyText, done) {
  return act(async () => {
    const result = await change('POST', `/api/manage/moderation/${path}`, JSON.stringify(body));
    await loadModeration();
    return result;
  }, busyText, done);
}
const userAction = (account, body, busyText, done) => modChange(`users/${account.userId}`, body, busyText, done);

async function liftBan(account) {
  if (!await ask(`Lift ${account.name}'s ban?`, 'They can play and write again right away.', 'Lift ban')) return;
  userAction(account, { action: 'unban' }, 'Lifting the ban', `${account.name} is no longer banned`);
}

// --- warn or ban --------------------------------------------------------------------------------

const BAN_LENGTHS = [['1', '1 day'], ['3', '3 days'], ['7', '7 days'], ['14', '14 days'], ['30', '30 days'], ['', 'Permanent'], ['custom', 'Other']];
const FLOWERS_HINT = 'For good, with a minute of horror first: at once if they are in a game, or after they have played 5 more minutes. They can play until then. It also follows them to new accounts.';
function sanction(account, type) {
  const reasons = ((data.moderation && data.moderation.reasons) || []).filter((text) => text !== 'Other');
  const reason = h('input', { required: true, maxLength: 100, placeholder: `${account.name} reads it`, autocomplete: 'off' });
  const more = iconBtn('down', 'Common reasons', () => openMenu(more, reasons.map((text) => ({ label: text, run: () => { reason.value = text; reason.focus(); } }))));
  const note = h('textarea', { rows: 3, maxLength: 500, placeholder: 'Anything to add for the player' });
  let length = '1';
  const custom = h('input', { type: 'number', min: 1, max: 3650, 'aria-label': 'Days', placeholder: 'Days', hidden: true });
  const lengths = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'How long' }, BAN_LENGTHS.map(([value, text]) => h('button', {
    type: 'button', role: 'radio', 'aria-checked': String(value === length), class: value === length ? 'active' : '', text,
    onclick: (event) => {
      length = value;
      for (const item of lengths.children) { item.classList.toggle('active', item === event.currentTarget); item.setAttribute('aria-checked', String(item === event.currentTarget)); }
      custom.hidden = value !== 'custom';
      if (value === 'custom') custom.focus();
    },
  })));
  const fields = [h('div', { class: 'field' }, h('span', { text: 'Reason' }), h('div', { class: 'reason' }, reason, more))];
  const howLong = h('div', { class: 'field' }, h('span', { text: 'How long' }), lengths, custom);
  const hint = h('small', { hidden: true, text: FLOWERS_HINT });
  const flowers = h('input', { type: 'checkbox', class: 'switch', onchange: () => { howLong.hidden = flowers.checked; hint.hidden = !flowers.checked; } });
  if (type === 'ban') fields.push(howLong, h('label', { class: 'switch-row' }, h('div', {}, h('b', { text: 'Flowers Ban' }), hint), flowers));
  fields.push(h('label', { class: 'field' }, h('span', {}, 'Note ', h('em', { text: 'optional' })), note));
  if (type === 'ban' && account.admin) fields.unshift(h('p', { class: 'form-error', text: 'Take away admin first: admins can\'t be banned.' }));
  return openForm({
    title: type === 'ban' ? `Ban ${account.name}` : `Warn ${account.name}`,
    ok: type === 'ban' ? 'Ban' : 'Warn',
    danger: type === 'ban',
    body: fields,
    save: async () => {
      if (!reason.value.trim()) throw new Error('Type a reason.');
      const planted = flowers.checked;
      const days = length === 'custom' ? Number(custom.value) : length && !planted ? Number(length) : null;
      if (type === 'ban' && !planted && length === 'custom' && !(days >= 1 && days <= 3650)) throw new Error('Type how many days.');
      const result = await change('POST', `/api/manage/moderation/users/${account.userId}`, JSON.stringify({ action: type, reason: reason.value.trim(), note: note.value.trim(), days: type === 'ban' ? days : undefined, flowers: type === 'ban' && planted ? true : undefined }));
      toast(type === 'ban' ? (planted ? `${account.name} has a Flowers Ban` : `${account.name} is banned`) : `${account.name} is warned`, 'good');
      loadModeration();
      return result;
    },
  });
}

// --- a caught message ----------------------------------------------------------------------------

// The message with the censored parts marked: the filter keeps the length, so
// a "#" that wasn't one before is a caught letter.
function markedText(flag) {
  const { text, filtered } = flag;
  if (!filtered || filtered === text) return [text];
  if (filtered.length !== text.length) {
    // An older or shortened version: mark what lies between the parts they share.
    let from = 0;
    while (from < text.length && text[from] === filtered[from]) from++;
    let end = 0;
    while (end < text.length - from && end < filtered.length - from && text[text.length - 1 - end] === filtered[filtered.length - 1 - end]) end++;
    return [text.slice(0, from), h('mark', { text: text.slice(from, text.length - end) }), text.slice(text.length - end)];
  }
  const out = [];
  let start = 0;
  const caught = (i) => filtered[i] !== text[i];
  for (let i = 1; i <= text.length; i++) {
    if (i < text.length && caught(i) === caught(start)) continue;
    const part = text.slice(start, i);
    out.push(caught(start) ? h('mark', { text: part }) : part);
    start = i;
  }
  return out;
}

// A row of choices with their counts, and a search box that keeps its focus
// when the list under it is drawn again.
const segment = (items, active, pick) => h('div', { class: 'seg' }, items.map(([key, label, n]) => h('button', { type: 'button', class: key === active ? 'active' : '', onclick: () => pick(key) }, label, h('span', { class: 'n', text: n || '' }))));
function findBox(placeholder, value, type) {
  const box = h('input', { type: 'search', class: 'search', placeholder, 'aria-label': placeholder, value, dataset: { keep: placeholder } });
  box.addEventListener('input', () => type(box.value));
  return box;
}
function keepFocus(container, build) {
  const old = document.activeElement;
  const key = old && container.contains(old) ? old.dataset.keep : null;
  const at = key ? old.selectionStart : 0;
  build();
  const box = key && container.querySelector(`[data-keep="${key}"]`);
  if (box) { box.focus(); try { box.setSelectionRange(at, at); } catch (error) { /* a number box */ } }
}

// --- warnings and bans ---------------------------------------------------------------------------------

function paintSanctions() {
  const all = data.moderation.sanctions;
  const kinds = { active: (item) => item.active && item.type === 'ban', ban: (item) => item.type === 'ban', warn: (item) => item.type !== 'ban', '': () => true };
  const text = mod.text.trim().toLowerCase();
  const shown = all.filter(kinds[mod.who]).filter((item) => !text || `${item.name} ${item.reason} ${item.by}`.toLowerCase().includes(text))
    .sort((a, b) => (b.active && b.type === 'ban') - (a.active && a.type === 'ban') || String(b.at).localeCompare(String(a.at)));
  const state = (item) => (item.liftedAt ? ['off', `Lifted${item.liftedBy ? ` by ${item.liftedBy}` : ''}`] : item.type !== 'ban' ? ['off', item.acknowledged ? 'Seen' : 'Not seen yet']
    : flowersState(item) ? ['busy', flowersState(item)] : item.active ? ['error', item.until ? `${duration(Date.parse(item.until) - Date.now())} left` : item.lock ? 'Until lifted' : 'For good'] : ['off', 'Ended']);
  // How much of a running ban is over.
  const served = (item) => (item.active && item.type === 'ban' && item.until
    ? h('span', { class: 'served', title: `Until ${whenIn(item.until)}` }, h('i', { style: `width: ${Math.min(100, ((Date.now() - Date.parse(item.at)) / (Date.parse(item.until) - Date.parse(item.at))) * 100)}%` })) : null);
  return [
    h('div', { class: 'toolbar' }, segment([['active', 'Active bans'], ['ban', 'All bans'], ['warn', 'Warnings'], ['', 'All']].map(([key, label]) => [key, label, all.filter(kinds[key]).length]), mod.who, (key) => { mod.who = key; renderModeration(); }),
      h('span', { class: 'grow' }), findBox('Name or reason', mod.text, (value) => { mod.text = value; renderModeration(); })),
    shown.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table bans' },
      h('thead', {}, h('tr', {}, ['Player', 'What', 'Reason', 'Status', 'Given', 'By', ''].map((label, i) => h('th', { class: i === 5 ? 'hide-md' : i === 4 ? 'hide-sm' : null, text: label })))),
      h('tbody', {}, shown.map((item) => {
        const account = accountById(item.userId);
        const [kind, status] = state(item);
        return h('tr', {},
          h('td', {}, h('div', { class: 'who-cell' }, facePic(item.name, item.userId), playerLink(item.userId, item.name, 'record'))),
          h('td', { class: 'nowrap' }, h('span', { class: `did ${item.type === 'ban' ? 'bad' : 'warn'}`, text: sanctionName(item) })),
          h('td', {}, item.reason, item.text ? h('div', { class: 'sub clip', text: item.text, title: item.text }) : null, item.note ? h('div', { class: 'sub', text: item.note }) : null, evadingText(item) ? h('div', { class: 'sub', text: evadingText(item) }) : null),
          h('td', { class: 'nowrap', title: flowersState(item) ? `${whenIn(item.flowers.until)} at the latest` : null }, h('span', { class: `state ${kind}`, text: status }), served(item)),
          h('td', { class: 'sub hide-sm nowrap', text: when(item.at) }),
          h('td', { class: 'sub hide-md', text: item.by !== 'Automatic' ? item.by : item.lock ? 'Protection' : item.flowers ? 'Ban evasion' : 'Filter' }),
          h('td', { class: 'actions' }, item.active && item.type === 'ban' && account ? btn('Lift', 'small', () => liftBan(account)) : null));
      })))) : h('p', { class: 'empty', text: mod.who === 'active' && !text ? 'Nobody is banned.' : 'None here.' }),
  ];
}

// --- samples --------------------------------------------------------------------------------------------------

const SAMPLE_KINDS = { dll: 'Loaded into the game', program: 'Changed the game from outside', code: 'Changed code in the game' };
function paintSamples() {
  const list = data.moderation.samples;
  if (!list.length) return [h('p', { class: 'empty', text: 'Nothing was found in the last day.' })];
  const row = (label, value) => (value ? h('div', {}, h('dt', { text: label }), h('dd', {}, value)) : null);
  return [h('div', { class: 'card rows samples' }, list.map((item) => h('details', { dataset: { keep: `s${item.id}` }, open: mod.open.has(item.id), ontoggle: (event) => { mod.open[event.target.open ? 'add' : 'delete'](item.id); } },
    h('summary', {}, h('span', { class: 'sample-name' }, h('b', { text: item.file }), h('small', { text: `${SAMPLE_KINDS[item.kind] || item.kind}, ${ago(item.at)}` })),
      h('span', { class: 'who-cell' }, facePic(item.name, item.userId), playerLink(item.userId, item.name || `Player ${item.userId}`, 'record')),
      h('span', { class: 'sub hide-sm nowrap', text: `Deleted in ${duration(Math.max(0, Date.parse(item.until) - Date.now()))}` })),
    h('dl', { class: 'sample-about' },
      row('Kind', item.about.what), row('Size', size(item.size)), row('Built', item.about.built ? day(item.about.built) : ''),
      row('Parts', item.about.sections.join(', ')), row('Windows calls', item.about.calls.join(', ')),
      row('SHA-256', h('a', { class: 'mono', href: `https://www.virustotal.com/gui/file/${item.sha256}`, target: '_blank', rel: 'noreferrer', title: 'Look it up on VirusTotal', text: item.sha256 })),
      row('Texts in it', item.about.texts.length ? h('ul', { class: 'mono' }, item.about.texts.map((text) => h('li', { text }))) : '')),
    h('div', { class: 'sample-actions' }, btn('Delete now', 'small', () => act(async () => { await change('DELETE', `/api/manage/samples/${item.id}`); await loadModeration(); }, 'Deleting', 'Deleted'))))))];
}

// --- settings -----------------------------------------------------------------------------------------------

const STEP_CHOICES = [[0, 'Warning'], [1, '1 day ban'], [3, '3 day ban'], [7, '7 day ban'], [14, '14 day ban'], [30, '30 day ban'], [90, '90 day ban'], [365, '1 year ban']];

// Words as removable chips: type one and press Enter, or paste a list.
function chipsField(label, list, placeholder, changed) {
  const box = h('div', { class: 'chips-input' });
  const input = h('input', { placeholder, 'aria-label': `Add to ${label.toLowerCase()}`, spellcheck: false });
  const add = () => {
    const words = input.value.split(/[,\n]/).map((word) => word.trim().toLowerCase()).filter((word) => word && !list.includes(word));
    input.value = '';
    if (!words.length) return;
    list.push(...words);
    paintChips();
    changed();
  };
  const paintChips = () => {
    box.replaceChildren(...list.map((word) => h('span', { class: 'word-chip' }, word, h('button', {
      type: 'button', 'aria-label': `Remove ${word}`, onclick: () => { list.splice(list.indexOf(word), 1); paintChips(); changed(); input.focus(); },
    }, icon('close', 's')))), input);
  };
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); add(); }
    if (event.key === 'Backspace' && !input.value && list.length) { list.pop(); paintChips(); changed(); input.focus(); }
  });
  input.addEventListener('blur', add);
  input.addEventListener('input', (event) => { event.stopPropagation(); if (/[,\n]/.test(input.value)) { add(); input.focus(); } });
  box.addEventListener('click', (event) => { if (event.target === box) input.focus(); });
  paintChips();
  return h('div', { class: 'field' }, h('span', { text: label }), box);
}

function modSettings() {
  const saved = data.moderation.settings;
  if (!mod.draft) mod.draft = JSON.parse(JSON.stringify(saved));
  const draft = mod.draft;
  const save = btn('Save', 'primary', async () => {
    const result = await modChange('settings', draft, 'Saving', 'Saved');
    if (!result) return;
    Object.assign(mod, { draft: null, dirty: false });
    renderModeration(true);
  }, { disabled: !mod.dirty });
  const discard = btn('Discard', '', () => { Object.assign(mod, { draft: null, dirty: false }); renderModeration(true); }, { hidden: !mod.dirty });
  const changed = () => { mod.dirty = true; save.disabled = false; discard.hidden = false; };

  const ladder = h('tbody');
  const paintLadder = () => ladder.replaceChildren(...draft.ladder.map((step, i) => {
    const points = h('input', { type: 'number', min: 1, max: 1000, value: String(step.points), 'aria-label': `Points for step ${i + 1}` });
    points.addEventListener('input', () => { step.points = Number(points.value); changed(); });
    const days = h('select', { 'aria-label': `What happens at step ${i + 1}` }, STEP_CHOICES.map(([value, label]) => h('option', { value: String(value), text: label })),
      STEP_CHOICES.some(([value]) => value === step.days) ? null : h('option', { value: String(step.days), text: `${step.days} day ban` }));
    days.value = String(step.days);
    days.addEventListener('change', () => { step.days = Number(days.value); changed(); });
    return h('tr', {}, h('td', {}, points), h('td', {}, days),
      h('td', { class: 'actions' }, iconBtn('trash', 'Remove this step', () => { draft.ladder.splice(i, 1); paintLadder(); changed(); }, { disabled: draft.ladder.length < 2 })));
  }));
  paintLadder();
  const auto = h('input', { type: 'checkbox', class: 'switch', checked: draft.autoAction, onchange: (event) => { draft.autoAction = event.target.checked; changed(); } });
  const protection = h('input', { type: 'checkbox', class: 'switch', checked: draft.protection !== false, onchange: (event) => { draft.protection = event.target.checked; changed(); } });
  const tampering = h('select', { onchange: (event) => { draft.tampering = event.target.value; changed(); } }, [['lock', 'Lock the account'], ['flag', 'Only flag it']].map(([value, label]) => h('option', { value, text: label })));
  tampering.value = draft.tampering;
  const windowDays = h('input', { type: 'number', min: 1, max: 365, value: String(draft.windowDays) });
  windowDays.addEventListener('input', () => { draft.windowDays = Number(windowDays.value); changed(); });

  return [
    h('div', { class: 'settings-cols' },
      h('div', { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', { text: 'Strikes' })),
        h('div', { class: 'form-body' },
          h('label', { class: 'switch-row first' }, h('div', {}, h('b', { text: 'Warn and ban automatically' }), h('small', { text: 'Off: messages are still censored and flagged.' })), auto),
          h('label', { class: 'switch-row' }, h('div', {}, h('b', { text: 'Require the launcher protection' }), h('small', { text: 'Windows players whose launcher cannot keep executors out are not let into games. Phones, Xbox and Linux are exempt.' })), protection),
          h('label', { class: 'field short' }, h('span', { text: 'Protection changed or taken out' }), tampering),
          h('label', { class: 'field short' }, h('span', { text: 'Points count for' }), h('span', { class: 'with-unit' }, windowDays, 'days')),
          h('div', { class: 'field' }, h('span', { text: 'Steps' }),
            h('table', { class: 'table ladder' }, h('thead', {}, h('tr', {}, h('th', { text: 'Points' }), h('th', { text: 'Then' }), h('th', {}))), ladder),
            h('div', {}, btn('Add a step', 'small quiet', () => {
              const last = draft.ladder[draft.ladder.length - 1] || { points: 0, days: 0 };
              // The next longer ban, four points on.
              const next = STEP_CHOICES.find(([days]) => days > last.days) || STEP_CHOICES[STEP_CHOICES.length - 1];
              draft.ladder.push({ points: last.points + 4, days: next[0] });
              paintLadder();
              changed();
            }, { hidden: draft.ladder.length >= 10 }))))),
      h('div', { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', { text: 'Filter' })),
        h('div', { class: 'form-body' },
          chipsField('Allowed links', draft.allowedLinks, 'example.com', changed),
          chipsField('Blocked words', draft.blockedWords, 'Add a word', changed),
          chipsField('Allowed words', draft.allowedWords, 'Words the filter should leave alone', changed),
          filterTester()))),
    trustedCard(),
    antiCheatCard(),
    h('div', { class: 'save-bar' }, save, discard, h('span', { class: 'save-note' })),
  ];
}

// Makers whose uploads show without waiting (lib/userassets.js).
function trustedCard() {
  if (!data.hasUploads) return null;
  return h('div', { class: 'card rows trusted' },
    h('div', { class: 'card-head' }, h('h2', { text: 'Trusted makers' }), h('span', { class: 'card-note', text: 'Their uploads show without waiting.' })),
    data.trusted.length ? h('div', { class: 'trusted-list' }, data.trusted.map((maker) => h('div', {}, facePic(maker.name, maker.userId), playerLink(maker.userId, maker.name), trustSwitch(maker.userId, maker.name))))
      : h('p', { class: 'muted pad', text: 'Nobody yet. You can trust a maker when one of their uploads waits, or on their page.' }));
}

// Uses the saved settings, like the games do.
function filterTester() {
  const input = h('input', { maxLength: 500, placeholder: 'Type a message', 'aria-label': 'Message to try', value: mod.testText });
  const out = h('div', { class: 'test-out', role: 'status' });
  const show = () => {
    const result = mod.tested;
    out.replaceChildren(...(!result ? [] : [h('div', { class: 'test-text', text: result.text || '(empty)' }),
      result.hits.length ? h('div', { class: 'test-hits' }, result.hits.map((hit) => h('span', {}, h('span', { class: `severity s${hit.severity}`, title: `Severity ${hit.severity} of 4` }, h('i'), h('i'), h('i'), h('i')), `${categoryName(hit.category)}: `, h('code', { text: hit.match }))))
        : h('div', { class: 'muted', text: 'Nothing caught.' })]));
  };
  const run = async () => {
    mod.testText = input.value;
    try {
      mod.tested = await change('POST', '/api/manage/moderation/test', JSON.stringify({ text: input.value }));
      if (mod.dirty) toast('Tried with the saved settings. Save first to try yours.');
    } catch (error) {
      toast(error.message, 'error');
      return;
    }
    show();
  };
  // Not part of the settings: typing here changes nothing to save.
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); run(); } });
  show();
  return h('div', { class: 'field tester' }, h('span', { text: 'Try the filter' }), h('div', { class: 'with-button' }, input, btn('Try', '', run)), out);
}

// --- anti-cheat -----------------------------------------------------------------------------------------------
// Per game (lib/anticheat.js). Shown once /api/places sends each game's
// settings as "anticheat"; saved with POST /api/places/<id> { anticheat }.

const CHEAT_MODES = [['on', 'On'], ['watch', 'Only report'], ['off', 'Off']];
const CHEAT_CHECKS = [['speed', 'Speed'], ['teleport', 'Teleporting'], ['body', 'Broken characters and flinging'], ['remotes', 'Remote floods'], ['fly', 'Flying'], ['noclip', 'Walking through walls']];
const hasAntiCheat = () => data.places.some((place) => place.anticheat);
const cheatSelect = (label, choices, value, pick) => {
  const select = h('select', { 'aria-label': label }, choices.map(([key, text]) => h('option', { value: key, text })));
  select.value = value;
  if (pick) select.addEventListener('change', () => pick(select.value));
  return select;
};
const saveAntiCheat = (place, fields) => act(() => change('POST', `/api/places/${place.placeId}`, JSON.stringify({ anticheat: Object.assign({}, place.anticheat, fields) })), 'Saving', 'Saved. New servers use it.');

function antiCheatCard() {
  if (!hasAntiCheat()) return null;
  const list = data.places.filter((place) => place.anticheat).sort((a, b) => a.name.localeCompare(b.name));
  const reports = data.moderation.flags.filter((flag) => flag.source === 'anti-cheat');
  return h('div', { class: 'card rows anticheat' },
    h('div', { class: 'card-head' }, h('h2', { text: 'Anti-cheat' }), h('span', { class: 'card-note', text: `${list.filter((place) => place.anticheat.mode === 'on').length} of ${plural(list.length, 'game')} on` }),
      btn('Turn on everywhere', 'small', async () => {
        const todo = list.filter((place) => place.anticheat.mode !== 'on');
        if (!todo.length) { toast('It is on in every game.'); return; }
        await actEach(todo, (place) => change('POST', `/api/places/${place.placeId}`, JSON.stringify({ anticheat: Object.assign({}, place.anticheat, { mode: 'on' }) })), (i, n) => `Turning on ${i} of ${n}`, (n) => `On in ${plural(n, 'more game', 'more games')}`);
        renderModeration(true);
      })),
    h('table', { class: 'table' }, h('thead', {}, h('tr', {}, h('th', { text: 'Game' }), h('th', { class: 'num', text: 'Flags' }), h('th', { text: 'Mode' }), h('th', { class: 'hide-sm', text: 'Strictness' }), h('th', {}))),
      h('tbody', {}, list.map((place) => h('tr', {}, h('td', {}, link(place.name, `games/${place.placeId}`, 'plain')),
        h('td', { class: 'num', text: reports.filter((flag) => flag.placeId === place.placeId).length || '' }),
        h('td', {}, cheatSelect(`Anti-cheat in ${place.name}`, CHEAT_MODES, place.anticheat.mode, (mode) => saveAntiCheat(place, { mode }))),
        h('td', { class: 'hide-sm', text: { low: 'Low', normal: 'Normal', high: 'High' }[place.anticheat.sensitivity] || '' }),
        h('td', { class: 'actions' }, link('Checks', `games/${place.placeId}/settings`, 'btn small quiet')))))));
}

// The same settings in a game's Settings tab. -> { node, value() }
function antiCheatFields(place) {
  if (!place.anticheat) return null;
  const now = place.anticheat;
  const mode = cheatSelect('Anti-cheat', CHEAT_MODES, now.mode);
  const strict = cheatSelect('Strictness', [['low', 'Low'], ['normal', 'Normal'], ['high', 'High']], now.sensitivity);
  const checks = CHEAT_CHECKS.map(([key, label]) => [key, label, cheatSelect(label, [['true', 'Acts'], ['watch', 'Only reports'], ['false', 'Off']], String(now[key]))]);
  const table = h('div', { class: 'cheat-checks' }, checks.map(([, label, select]) => h('label', {}, h('span', { text: label }), select)));
  const sync = () => { table.hidden = mode.value === 'off'; strict.disabled = mode.value === 'off'; };
  mode.addEventListener('change', sync);
  sync();
  return {
    node: [h('h3', { text: 'Anti-cheat' }), h('div', { class: 'pair' }, h('label', { class: 'field' }, h('span', { text: 'Mode' }), mode), h('label', { class: 'field' }, h('span', { text: 'Strictness' }), strict)), table],
    value: () => Object.assign({ mode: mode.value, sensitivity: strict.value }, Object.fromEntries(checks.map(([key, , select]) => [key, select.value === 'watch' ? 'watch' : select.value === 'true']))),
  };
}

// --- the page ---------------------------------------------------------------------------------------------------

function renderModeration(force) {
  const body = $('mod-body');
  if (!data.moderation) {
    body.dataset.sig = '';
    body.replaceChildren(h('p', { class: 'empty', text: data.moderationError || 'Loading' }));
    return;
  }
  // The settings are only drawn again when nothing in them is being changed.
  if (mod.tab === 'settings' && !force && body.dataset.tab === 'settings' && (mod.dirty || body.contains(document.activeElement))) return;
  body.dataset.tab = mod.tab;
  const build = { bans: paintSanctions, samples: paintSamples, settings: modSettings }[mod.tab];
  const { flags, sanctions, settings } = data.moderation;
  const signature = JSON.stringify([mod.tab, mod.tab === 'bans' ? sanctions : mod.tab === 'samples' ? data.moderation.samples : [settings, flags.filter((flag) => flag.source === 'anti-cheat').length, data.trusted, data.hasUploads, data.places.map((place) => [place.placeId, place.name, place.anticheat])], mod.text, mod.who, data.accounts.length]);
  if (force) body.dataset.sig = '';
  keepFocus(body, () => paint(body, signature, build));
}

views.moderation = {
  title: 'Bans and rules',
  show(args) {
    const tab = MOD_TABS.includes(args[0]) ? args[0] : 'bans';
    if (tab !== mod.tab) mod.text = '';
    mod.tab = tab;
    $('mod-body').dataset.sig = '';
    renderModeration(true);
    loadModeration();
  },
  render(what) { if (['moderation', 'places', 'accounts', 'uploads'].includes(what)) renderModeration(); },
  dirty: () => mod.dirty,
  async leave(next, args) {
    if (!mod.dirty || (next === 'moderation' && args[0] === 'settings')) return true;
    if (!await ask('Discard your changes?', "The moderation settings aren't saved.", 'Discard', true)) return false;
    Object.assign(mod, { draft: null, dirty: false });
    return true;
  },
};
