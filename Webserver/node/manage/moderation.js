'use strict';

// Moderation (#moderation/<tab>, lib/moderation.js): messages the filter
// flagged, appeals, warnings and bans, and the settings. The dialog that warns
// or bans a player and the tables here are used by a player's page too.

const MOD_TABS = ['flags', 'appeals', 'bans', 'settings'];
const mod = {
  tab: 'flags',
  status: 'open',       // flags shown: open | upheld | dismissed | ''
  text: '',
  category: '',
  selected: new Set(),
  who: 'active',        // sanctions shown: active | warn | ban | ''
  draft: null,          // changed settings not saved yet
  dirty: false,
  answers: new Map(),   // appeal ID -> the answer being typed, so polling can't lose it
  tested: null,         // the last answer of "Try the filter"
  testText: '',
};

const CATEGORIES = {
  swearing: 'Swearing', sexual: 'Sexual content', slur: 'Slur', hate: 'Hate speech', severe: 'Severe', 'self-harm': 'Self-harm', threat: 'Threat',
  grooming: 'Grooming', scam: 'Scam', invite: 'Invite link', link: 'Link', custom: 'Blocked word', cheating: 'Exploiting',
};
const SOURCES = {
  game: 'Game chat', chat: 'Chat', message: 'Message', forum: 'Forum', group: 'Group', profile: 'Profile', name: 'Username', 'game page': 'Game page', 'anti-cheat': 'Anti-cheat',
};
const categoryName = (key) => CATEGORIES[key] || String(key || 'Other');
const sourceName = (key) => SOURCES[key] || String(key || '');

// "Warning", "3 day ban", "Permanent ban"
function sanctionName(item) {
  if (item.type !== 'ban') return 'Warning';
  if (!item.until) return 'Permanent ban';
  const hours = (Date.parse(item.until) - Date.parse(item.at)) / 3600000;
  return hours < 23 ? `${Math.max(1, Math.round(hours))} hour ban` : `${Math.round(hours / 24)} day ban`;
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
function sanction(account, type) {
  const reasons = (data.moderation && data.moderation.reasons) || ['Other'];
  const reason = h('select', { required: true }, h('option', { value: '', text: 'Pick a reason' }), reasons.map((text) => h('option', { value: text, text })));
  const note = h('textarea', { rows: 3, maxLength: 500, placeholder: 'The player reads this' });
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
  const fields = [h('label', { class: 'field' }, h('span', { text: 'Reason' }), reason)];
  if (type === 'ban') fields.push(h('div', { class: 'field' }, h('span', { text: 'How long' }), lengths, custom));
  fields.push(h('label', { class: 'field' }, h('span', {}, 'Note ', h('em', { text: 'optional' })), note));
  if (type === 'ban' && account.admin) fields.unshift(h('p', { class: 'form-error', text: 'Take away admin first: admins can\'t be banned.' }));
  return openForm({
    title: type === 'ban' ? `Ban ${account.name}` : `Warn ${account.name}`,
    ok: type === 'ban' ? 'Ban' : 'Warn',
    danger: type === 'ban',
    body: fields,
    save: async () => {
      if (!reason.value) throw new Error('Pick a reason.');
      const days = length === 'custom' ? Number(custom.value) : length ? Number(length) : null;
      if (type === 'ban' && length === 'custom' && !(days >= 1 && days <= 3650)) throw new Error('Type how many days.');
      const result = await change('POST', `/api/manage/moderation/users/${account.userId}`, JSON.stringify({ action: type, reason: reason.value, note: note.value.trim(), days: type === 'ban' ? days : undefined }));
      toast(type === 'ban' ? `${account.name} is banned` : `${account.name} is warned`, 'good');
      loadModeration();
      return result;
    },
  });
}

// --- flags ----------------------------------------------------------------------------------------

function flagMatches(flag) {
  if (mod.status && flag.status !== mod.status) return false;
  if (mod.category && flag.category !== mod.category) return false;
  const text = mod.text.trim().toLowerCase();
  return !text || `${flag.name} ${flag.text} ${flag.gameName || ''}`.toLowerCase().includes(text);
}

const decideOne = (flag, action) => modChange(`flags/${flag.id}`, { action }, action === 'uphold' ? 'Upholding' : 'Dismissing', action === 'uphold' ? 'Upheld' : 'Dismissed');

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

// options.own: on a player's own page (no name column, nothing to pick).
function flagsTable(list, options) {
  const own = options && options.own;
  return h('div', { class: 'table-wrap' }, h('table', { class: 'table flags' },
    h('thead', {}, h('tr', {}, own ? null : h('th', { class: 'pick' }, pickAll(list)), own ? null : h('th', { text: 'Player' }), h('th', { text: 'Message' }), h('th', { class: 'hide-sm', text: 'Where' }), h('th', { text: 'For' }), h('th', { class: 'num hide-md', text: 'Points' }), h('th', { class: 'hide-sm', text: 'When' }), h('th', {}))),
    h('tbody', {}, list.map((flag) => h('tr', { class: mod.selected.has(flag.id) && !own ? 'picked' : null },
      own ? null : h('td', { class: 'pick' }, h('input', {
        type: 'checkbox', checked: mod.selected.has(flag.id), 'aria-label': `Select ${flag.name}'s message`,
        onchange: (event) => { if (event.target.checked) mod.selected.add(flag.id); else mod.selected.delete(flag.id); renderModeration(); },
      })),
      own ? null : h('td', { class: 'nowrap' }, playerLink(flag.userId, flag.name, 'moderation'), banOf(flag.userId) ? h('div', { class: 'sub bad', text: 'Banned' }) : flag.userId < 0 ? h('div', { class: 'sub', text: 'Guest' }) : null),
      h('td', { class: 'said' }, h('div', { class: 'said-text' }, markedText(flag)),
        flag.filtered && flag.filtered !== flag.text ? h('div', { class: 'sub', title: 'What others saw', text: flag.filtered }) : null),
      h('td', { class: 'where hide-sm' }, sourceName(flag.source), flag.gameName ? h('div', { class: 'sub' }, placeById(flag.placeId) ? link(flag.gameName, `games/${flag.placeId}`, 'plain') : flag.gameName) : null),
      h('td', { class: 'nowrap' }, h('span', { class: `severity s${flag.severity}`, title: `Severity ${flag.severity} of 4` }, h('i'), h('i'), h('i'), h('i')), categoryName(flag.category)),
      h('td', { class: 'num hide-md', text: flag.points || '' }),
      h('td', { class: 'sub hide-sm nowrap', title: when(flag.at) }, ago(flag.lastAt || flag.at), flag.count > 1 ? h('div', { class: 'sub', text: `${flag.count} times` }) : null),
      h('td', { class: 'actions' }, flag.status === 'open'
        ? [btn('Uphold', 'small', () => decideOne(flag, 'uphold'), { title: 'The filter was right: the points stay' }), btn('Dismiss', 'small quiet', () => decideOne(flag, 'dismiss'), { title: 'Not against the rules: takes the points back' })]
        : h('span', { class: 'sub', text: `${flag.status === 'upheld' ? 'Upheld' : 'Dismissed'}${flag.by ? ` by ${flag.by}` : ''}` })))))));
}

function pickAll(list) {
  const picked = list.filter((flag) => mod.selected.has(flag.id)).length;
  const box = h('input', {
    type: 'checkbox', checked: list.length > 0 && picked === list.length, 'aria-label': 'Select all shown',
    onchange: (event) => { for (const flag of list) { if (event.target.checked) mod.selected.add(flag.id); else mod.selected.delete(flag.id); } renderModeration(); },
  });
  box.indeterminate = picked > 0 && picked < list.length;
  return box;
}

async function decideMany(list, action) {
  await actEach(list, (flag) => change('POST', `/api/manage/moderation/flags/${flag.id}`, JSON.stringify({ action })),
    (i, n) => `${action === 'uphold' ? 'Upholding' : 'Dismissing'} ${i} of ${n}`, (n) => `${plural(n, 'flag')} ${action === 'uphold' ? 'upheld' : 'dismissed'}`);
  mod.selected.clear();
  await loadModeration();
}

function paintFlags(body) {
  const all = data.moderation.flags;
  const shown = all.filter(flagMatches);
  const seg = segment([['open', 'Open'], ['upheld', 'Upheld'], ['dismissed', 'Dismissed'], ['', 'All']].map(([key, label]) => [key, label, all.filter((flag) => !key || flag.status === key).length]),
    mod.status, (key) => { mod.status = key; mod.selected.clear(); renderModeration(); });
  const kinds = [...new Set(all.map((flag) => flag.category))].sort();
  const kind = h('select', { 'aria-label': 'Reason', onchange: (event) => { mod.category = event.target.value; renderModeration(); } },
    h('option', { value: '', text: 'Every reason' }), kinds.map((key) => h('option', { value: key, text: categoryName(key) })));
  kind.value = kinds.includes(mod.category) ? mod.category : '';
  return [
    h('div', { class: 'toolbar' }, seg, kind, h('span', { class: 'grow' }), findBox('Name or message', mod.text, (text) => { mod.text = text; renderModeration(); })),
    shown.length ? flagsTable(shown) : h('p', { class: 'empty', text: mod.status === 'open' && !mod.text && !mod.category ? 'Nothing to check.' : 'No messages here.' }),
  ];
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

// --- appeals ---------------------------------------------------------------------------------------

function appealCard(item, own) {
  const punished = item.sanction;
  const open = item.status === 'open';
  const answer = h('textarea', { rows: 2, maxLength: 500, placeholder: 'Answer (the player reads it)', 'aria-label': `Answer to ${item.name}`, value: mod.answers.get(item.id) || '', dataset: { keep: `answer-${item.id}` } });
  answer.addEventListener('input', () => mod.answers.set(item.id, answer.value));
  const decide = async (action) => {
    const result = await modChange(`appeals/${item.id}`, { action, answer: answer.value.trim() }, action === 'accept' ? 'Accepting' : 'Denying', action === 'accept' ? `Accepted: ${item.name}'s punishment is lifted` : 'Denied');
    if (result) mod.answers.delete(item.id);
  };
  return h('article', { class: `card appeal${open ? '' : ' closed'}` },
    h('div', { class: 'appeal-side' },
      h('div', { class: 'appeal-label', text: 'Punished for' }),
      punished ? [
        h('div', {}, h('b', { text: sanctionName(punished) }), h('span', { class: 'muted', text: ` for ${punished.reason.toLowerCase()}` })),
        punished.text ? h('q', { text: punished.text }) : null,
        punished.note ? h('div', { text: punished.note }) : null,
        h('div', { class: 'muted small', text: `${when(punished.at)}, ${byWho(punished.by)}${punished.until ? `, until ${whenIn(punished.until)}` : ''}` })]
        : h('div', { class: 'muted', text: 'No longer on the record.' })),
    h('div', { class: 'appeal-main' },
      h('div', { class: 'appeal-head' }, own ? h('b', { text: 'Appeal' }) : playerLink(item.userId, item.name, 'moderation'), h('span', { class: 'muted', text: ago(item.at), title: when(item.at) })),
      h('p', { class: 'appeal-text', text: item.text }),
      open ? [answer, h('div', { class: 'btn-row' }, btn('Accept', 'primary', () => decide('accept'), { title: 'Lifts the ban or warning' }), btn('Deny', '', () => decide('deny')))]
        : h('div', { class: 'appeal-answer' }, h('span', { class: `tag ${item.status === 'accepted' ? 'good' : 'bad'}`, text: item.status === 'accepted' ? 'Accepted' : 'Denied' }),
          h('span', { text: item.answer || 'No answer written.' }), h('span', { class: 'muted small', text: `${item.by ? `${item.by}, ` : ''}${when(item.answeredAt)}` }))));
}

function paintAppeals() {
  const list = data.moderation.appeals;
  const open = list.filter((item) => item.status === 'open');
  const done = list.filter((item) => item.status !== 'open');
  return [
    open.length ? h('div', { class: 'stack' }, open.map((item) => appealCard(item))) : h('p', { class: 'empty', text: 'No appeals to answer.' }),
    done.length ? h('div', { class: 'stack' }, h('h2', { class: 'section-title', text: 'Answered' }), done.map((item) => appealCard(item))) : null,
  ];
}

// --- warnings and bans ---------------------------------------------------------------------------------

function paintSanctions() {
  const all = data.moderation.sanctions;
  const kinds = { active: (item) => item.active && item.type === 'ban', ban: (item) => item.type === 'ban', warn: (item) => item.type !== 'ban', '': () => true };
  const text = mod.text.trim().toLowerCase();
  const shown = all.filter(kinds[mod.who]).filter((item) => !text || `${item.name} ${item.reason} ${item.by}`.toLowerCase().includes(text))
    .sort((a, b) => (b.active && b.type === 'ban') - (a.active && a.type === 'ban') || String(b.at).localeCompare(String(a.at)));
  const state = (item) => (item.liftedAt ? ['off', `Lifted${item.liftedBy ? ` by ${item.liftedBy}` : ''}`] : item.type !== 'ban' ? ['off', item.acknowledged ? 'Seen' : 'Not seen yet']
    : item.active ? ['error', item.until ? `Until ${whenIn(item.until)}` : 'Permanent'] : ['off', 'Ended']);
  return [
    h('div', { class: 'toolbar' }, segment([['active', 'Active bans'], ['ban', 'All bans'], ['warn', 'Warnings'], ['', 'All']].map(([key, label]) => [key, label, all.filter(kinds[key]).length]), mod.who, (key) => { mod.who = key; renderModeration(); }),
      h('span', { class: 'grow' }), findBox('Name or reason', mod.text, (value) => { mod.text = value; renderModeration(); })),
    shown.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('thead', {}, h('tr', {}, ['Player', 'What', 'Reason', 'Status', 'Given', 'By', ''].map((label, i) => h('th', { class: i === 5 ? 'hide-md' : i === 4 ? 'hide-sm' : null, text: label })))),
      h('tbody', {}, shown.map((item) => {
        const account = accountById(item.userId);
        const [kind, status] = state(item);
        return h('tr', {},
          h('td', {}, playerLink(item.userId, item.name, 'moderation')),
          h('td', { class: 'nowrap', text: sanctionName(item) }),
          h('td', {}, item.reason, item.text ? h('div', { class: 'sub clip', text: item.text, title: item.text }) : null, item.note ? h('div', { class: 'sub', text: item.note }) : null),
          h('td', {}, h('span', { class: `state ${kind}`, text: status })),
          h('td', { class: 'sub hide-sm nowrap', text: when(item.at) }),
          h('td', { class: 'sub hide-md', text: item.by }),
          h('td', { class: 'actions' }, item.active && item.type === 'ban' && account ? btn('Lift', 'small', () => liftBan(account)) : null));
      })))) : h('p', { class: 'empty', text: mod.who === 'active' && !text ? 'Nobody is banned.' : 'None here.' }),
  ];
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
  const windowDays = h('input', { type: 'number', min: 1, max: 365, value: String(draft.windowDays) });
  windowDays.addEventListener('input', () => { draft.windowDays = Number(windowDays.value); changed(); });

  return [
    h('div', { class: 'settings-cols' },
      h('div', { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', { text: 'Strikes' })),
        h('div', { class: 'form-body' },
          h('label', { class: 'switch-row first' }, h('div', {}, h('b', { text: 'Warn and ban automatically' }), h('small', { text: 'Off: messages are still censored and flagged.' })), auto),
          h('label', { class: 'switch-row' }, h('div', {}, h('b', { text: 'Require the launcher protection' }), h('small', { text: 'Windows players whose launcher cannot keep executors out are not let into games. Phones, Xbox and Linux are exempt.' })), protection),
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
    h('div', { class: 'save-bar' }, save, discard, h('span', { class: 'save-note' })),
    antiCheatCard(),
  ];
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

function renderModBulk() {
  const picked = data.moderation && mod.tab === 'flags' ? data.moderation.flags.filter((flag) => mod.selected.has(flag.id)) : [];
  const bar = $('mod-bulk');
  bar.hidden = !picked.length;
  // What is picked when a button is clicked (the bar outlives polling).
  const now = () => data.moderation.flags.filter((flag) => mod.selected.has(flag.id));
  paint(bar, JSON.stringify(picked.map((flag) => [flag.id, flag.status])), () => [
    h('b', { text: `${picked.length} selected` }),
    btn('Uphold', 'small', () => decideMany(now().filter((flag) => flag.status === 'open'), 'uphold')),
    btn('Dismiss', 'small', () => decideMany(now().filter((flag) => flag.status === 'open'), 'dismiss')),
    h('span', { class: 'grow' }),
    btn('Clear', 'small quiet', () => { mod.selected.clear(); renderModeration(); }),
  ]);
}

function renderModeration(force) {
  const body = $('mod-body');
  for (const tab of document.querySelectorAll('#mod-tabs a')) {
    tab.classList.toggle('active', tab.dataset.tab === mod.tab);
    if (tab.dataset.tab === 'flags') badge(tab, openFlags() || '', 'bad');
    if (tab.dataset.tab === 'appeals') badge(tab, openAppeals() || '', 'bad');
  }
  renderModBulk();
  if (!data.moderation) {
    body.dataset.sig = '';
    body.replaceChildren(h('p', { class: 'empty', text: data.moderationError || 'Loading' }));
    return;
  }
  // The settings are only drawn again when nothing in them is being changed.
  if (mod.tab === 'settings' && !force && body.dataset.tab === 'settings' && (mod.dirty || body.contains(document.activeElement))) return;
  body.dataset.tab = mod.tab;
  const build = { flags: () => paintFlags(body), appeals: paintAppeals, bans: paintSanctions, settings: modSettings }[mod.tab];
  const signature = JSON.stringify([mod.tab, data.moderation, mod.status, mod.text, mod.category, mod.who, [...mod.selected], data.accounts.length, data.places.map((place) => [place.placeId, place.name, place.anticheat])]);
  if (force) body.dataset.sig = '';
  keepFocus(body, () => paint(body, signature, build));
}

views.moderation = {
  title: 'Moderation',
  show(args) {
    const tab = MOD_TABS.includes(args[0]) ? args[0] : 'flags';
    if (tab !== mod.tab) { mod.text = ''; mod.selected.clear(); }
    mod.tab = tab;
    $('mod-body').dataset.sig = '';
    renderModeration(true);
    loadModeration();
  },
  render(what) { if (['moderation', 'places', 'accounts'].includes(what)) renderModeration(); },
  dirty: () => mod.dirty,
  async leave(next, args) {
    if (!mod.dirty || (next === 'moderation' && args[0] === 'settings')) return true;
    if (!await ask('Discard your changes?', "The moderation settings aren't saved.", 'Discard', true)) return false;
    Object.assign(mod, { draft: null, dirty: false });
    return true;
  },
};
