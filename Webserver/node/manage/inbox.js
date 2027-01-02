'use strict';

// The inbox (#inbox): everything that waits for a decision. Reports and caught
// messages about one player are one item, so they are decided together;
// appeals, ads and uploads are one item each. This file is the list, the
// filters, deciding (one or many) and the keys; cases.js draws the open item
// and the player beside it, done.js what was decided.

const inbox = {
  kind: '',              // player | appeal | ad | upload, or ''
  only: '',              // report | said | cheat, or one of the filter's categories
  game: null,            // a place ID: only what happened there
  text: '',
  sort: 'new',           // new | old | worst
  key: null,             // the open item
  shown: 100,            // rows drawn
  picked: new Set(),     // keys ticked
  leaving: new Set(),    // keys decided; the server is still answering
  drafts: new Map(),     // key -> { reason, note, noteOpen }, only what was typed or picked (cases.js draftOf)
  records: new Map(),    // user ID -> { value: /api/manage/moderation/users/<id>, fresh }
  last: null,            // the last decision that can be undone: { token, key }
  listTop: 0,            // how far the list was scrolled on a phone
  decidedAt: 0,          // when a button was used last: the next item is under the same mouse
};
const IN_KINDS = [['', 'All'], ['player', 'Players'], ['appeal', 'Appeals'], ['ad', 'Ads'], ['upload', 'Uploads']];
const KIND_NAMES = { all: '', players: 'player', appeals: 'appeal', ads: 'ad', uploads: 'upload' };
const isPhone = window.matchMedia('(max-width: 860px)');

// --- what waits -----------------------------------------------------------------------------------

// only and game: the filters, see inbox above.
function gather(only, game) {
  const fits = (entry, isFlag) => (!game || String(entry.placeId) === game)
    && (!only || (only === 'report' ? !isFlag : isFlag && (only === 'cheat' ? entry.source === 'anti-cheat' : entry.source !== 'anti-cheat' && (only === 'said' || entry.category === only))));
  const cases = new Map();
  const about = (userId, name) => {
    const key = `p${userId}`;
    if (!cases.has(key)) cases.set(key, { key, kind: 'player', userId: Number(userId), name, reports: [], flags: [], at: '' });
    return cases.get(key);
  };
  const newest = (item, at) => { if (at > item.at) item.at = at; };
  for (const report of openReports()) {
    if (!fits(report, false)) continue;
    if (report.reportedId === null || report.reportedId === undefined) {
      cases.set(`g${report.id}`, { key: `g${report.id}`, kind: 'player', userId: null, name: report.gameName || 'A game', placeId: report.placeId, reports: [report], flags: [], at: report.at });
      continue;
    }
    const item = about(report.reportedId, report.reportedName || `User ${report.reportedId}`);
    item.reports.push(report);
    newest(item, report.at);
  }
  for (const flag of data.moderation ? data.moderation.flags : []) {
    if (flag.status !== 'open' || !fits(flag, true)) continue;
    const item = about(flag.userId, flag.name);
    item.flags.push(flag);
    newest(item, flag.lastAt || flag.at);
  }
  if (!only) {
    for (const appeal of data.moderation && !game ? data.moderation.appeals : []) {
      if (appeal.status === 'open') cases.set(`a${appeal.id}`, { key: `a${appeal.id}`, kind: 'appeal', userId: appeal.userId, name: appeal.name, appeal, at: appeal.at });
    }
    for (const ad of adView.list || []) {
      if (ad.status !== 'pending' || (game && !(ad.target && ad.target.kind === 'game' && String(ad.target.id) === game))) continue;
      cases.set(`d${ad.id}`, { key: `d${ad.id}`, kind: 'ad', userId: ad.userId, name: ad.by, title: ad.title || 'No title', ad, at: ad.createdAt || '' });
    }
    for (const item of game ? [] : data.uploads) if (item.status === 'pending') cases.set(`u${item.id}`, { key: `u${item.id}`, kind: 'upload', userId: item.userId, name: item.by, title: item.name || item.typeName, upload: item, at: item.at || '' });
  }
  return [...cases.values()].filter((item) => !inbox.leaving.has(item.key)).sort((a, b) => b.at.localeCompare(a.at));
}

// Everything that waits, whatever the filters say. Read by every page's number.
let gathered = null;
function waiting() {
  const from = [data.reports, data.moderation, adView.list, data.uploads, inbox.leaving.size];
  if (!gathered || gathered.from.some((value, i) => value !== from[i])) gathered = { from, list: gather('', null) };
  return gathered.list;
}

// What the filters let through, in the order asked for.
function inView() {
  const { kind, only, game } = inbox;
  const asked = inbox.text.trim().toLowerCase();
  const list = (only || game ? gather(only, game) : waiting()).filter((item) => (!kind || item.kind === kind) && (!asked || caseWords(item).includes(asked)));
  if (inbox.sort === 'old') return list.slice().sort((a, b) => a.at.localeCompare(b.at));
  if (inbox.sort === 'worst') return list.slice().sort((a, b) => caseWeight(b) - caseWeight(a));
  return list;
}
const caseWeight = (item) => (item.kind === 'player' ? Math.max(0, ...item.flags.map((flag) => flag.severity)) + item.reports.length * 1.5 + item.flags.length * 0.25 : 0);

// "2 reports, 1 message" and the newest words, for a list.
function caseWhat(item) {
  if (item.kind === 'appeal') return `Appeals a ${item.appeal.sanction ? sanctionName(item.appeal.sanction).toLowerCase() : 'ban'}`;
  if (item.kind === 'ad') return `Ad, ${(AD_SIZES[item.ad.size] || item.ad.size).toLowerCase()}`;
  if (item.kind === 'upload') return item.upload.typeName || 'Upload';
  const cheats = item.flags.filter((flag) => flag.source === 'anti-cheat').length;
  const evading = item.flags.some((flag) => flag.category === 'evading');
  const said = item.flags.filter((flag) => flag.source !== 'anti-cheat' && flag.category !== 'evading').length;
  return [evading && 'may be a banned player', item.reports.length && plural(item.reports.length, 'report'), said && plural(said, 'message'), cheats && `${cheats} from anti-cheat`].filter(Boolean).join(', ');
}
function caseSays(item) {
  if (item.kind === 'appeal') return item.appeal.text;
  if (item.kind === 'ad' || item.kind === 'upload') return `By ${item.name}`;
  const flag = item.flags[0];
  const report = item.reports[0];
  if (flag && (!report || (flag.lastAt || flag.at) >= report.at)) return flag.text;
  return reportSays(report);
}
// What it is about in a line; the reporter's own words only when there is nothing else.
const reportSays = (report) => [report.reason, [report.title, report.words].filter(Boolean).join(' ') || report.text].filter(Boolean).join(': ');
const caseTitle = (item) => item.title || item.name;
function caseWords(item) {
  const words = [item.name, item.title, caseWhat(item)];
  if (item.appeal) words.push(item.appeal.text);
  if (item.ad) words.push(item.ad.targetName);
  if (item.upload) words.push(item.upload.description);
  for (const report of item.reports || []) words.push(report.reason, report.title, report.words, report.text, report.reporterName, report.gameName);
  for (const flag of item.flags || []) words.push(flag.text, categoryName(flag.category), sourceName(flag.source), flag.gameName);
  return words.filter(Boolean).join('\n').toLowerCase();
}
function casePicture(item) {
  if (item.kind === 'ad') return h('span', { class: 'in-pic' }, h('img', { alt: '', src: item.ad.image }));
  if (item.kind === 'upload') return uploadTile(item.upload);
  if (item.userId === null) return thumb(placeById(item.placeId) || { name: item.name });
  return facePic(item.name, item.userId);
}

// --- the page -----------------------------------------------------------------------------------------

function renderInbox() {
  const all = waiting();
  const shown = inView();
  for (const key of [...inbox.picked]) if (!shown.some((item) => item.key === key)) inbox.picked.delete(key);
  // The first one opens by itself where there is room for it. Later ones that
  // arrive above it don't take its place.
  if (!isPhone.matches && (!inbox.key || (!shown.some((item) => item.key === inbox.key) && all.some((item) => item.key === inbox.key)))) inbox.key = shown.length ? shown[0].key : null;
  const open = shown.find((item) => item.key === inbox.key) || null;
  const reading = Boolean(inbox.key) && isPhone.matches;
  const picking = inbox.picked.size > 0 && !reading;
  $('in-wrap').classList.toggle('reading', reading);
  $('in-wrap').classList.toggle('picking', picking);
  $('in-wrap').classList.toggle('idle', Boolean(data.moderation) && !all.length && !reading);

  const allBox = $('in-all');
  allBox.checked = shown.length > 0 && shown.every((item) => inbox.picked.has(item.key));
  allBox.indeterminate = picking && !allBox.checked;
  allBox.disabled = !shown.length;
  if (document.activeElement !== $('in-find')) $('in-find').value = inbox.text;
  $('in-filter').classList.toggle('on', Boolean(inbox.only || inbox.sort !== 'new'));

  const count = (kind) => all.filter((item) => !kind || item.kind === kind).length;
  paint($('in-kinds'), JSON.stringify([inbox.kind, IN_KINDS.map(([kind]) => count(kind))]), () => IN_KINDS.map(([kind, label]) => {
    const n = count(kind);
    return n || !kind || kind === inbox.kind ? h('button', { type: 'button', class: kind === inbox.kind ? 'on' : null, 'aria-pressed': String(kind === inbox.kind), onclick: () => filterInbox({ kind }) }, label, kind && n ? h('span', { class: 'n', text: n }) : null) : null;
  }));
  const chip = (text, clear) => h('button', { type: 'button', class: 'chip', title: 'Show all again', onclick: () => filterInbox(clear) }, text, icon('close', 's'));
  const only = inbox.game && placeById(inbox.game);
  paint($('in-chips'), JSON.stringify([inbox.only, inbox.game, only && only.name, inbox.sort]), () => [
    inbox.game ? chip(only ? only.name : `Place ${inbox.game}`, { game: null }) : null,
    inbox.only ? chip(onlyName(inbox.only), { only: '' }) : null,
    inbox.sort !== 'new' ? chip({ old: 'Oldest first', worst: 'Worst first' }[inbox.sort], { sort: 'new' }) : null,
  ]);

  const rows = shown.slice(0, inbox.shown);
  const list = $('in-items');
  keepFocus(list, () => paint(list, JSON.stringify([open && open.key, shown.length, rows.map((item) => [item.key, caseTitle(item), caseWhat(item), caseSays(item), ago(item.at), inbox.picked.has(item.key)])]), () => [
    ...rows.map((item) => inboxRow(item, open)),
    shown.length > rows.length ? btn(`Show ${Math.min(100, shown.length - rows.length)} more`, 'quiet in-more', () => { inbox.shown += 100; renderInbox(); }) : null,
    !shown.length && all.length ? h('p', { class: 'in-none muted' }, 'Nothing matches. ', h('button', { type: 'button', class: 'linkish', text: 'Show all', onclick: () => filterInbox({ kind: '', only: '', game: null, text: '' }) })) : null,
  ]));

  const main = $('in-main');
  const who = $('in-who');
  const place = open && open.userId === null ? placeById(open.placeId) : null;
  who.hidden = picking || !open || (!place && (open.userId === null || open.userId === undefined));
  if (picking) { renderPicked(main, shown.filter((item) => inbox.picked.has(item.key))); return; }
  if (!open) { renderNothing(main, all); return; }
  renderCase(main, open);
  if (who.hidden) return;
  if (place) renderGameSide(who, place); else renderWho(who, open);
}

function inboxRow(item, open) {
  const on = Boolean(open && item.key === open.key);
  const picked = inbox.picked.has(item.key);
  return h('div', { class: `in-item${on ? ' on' : ''}${picked ? ' picked' : ''}` },
    h('label', { class: 'in-tick' }, h('input', { type: 'checkbox', checked: picked, 'aria-label': `Select ${caseTitle(item)}`, dataset: { keep: `t${item.key}` }, onchange: () => pickItem(item.key) })),
    h('a', { class: 'in-link', href: `#inbox/${item.key}`, 'aria-current': on ? 'true' : null, dataset: { keep: `l${item.key}`, key: item.key } }, casePicture(item), h('span', { class: 'in-text' },
      h('span', { class: 'in-top' }, h('b', { text: caseTitle(item) }), h('time', { text: ago(item.at).replace(' ago', '') })),
      h('span', { class: 'in-what', text: caseWhat(item) }),
      h('span', { class: 'in-says', text: caseSays(item) }))));
}
function pickItem(key) {
  if (inbox.picked.has(key)) inbox.picked.delete(key); else inbox.picked.add(key);
  renderInbox();
}

// Nothing open: all done, or this one was decided while it was on screen.
function renderNothing(main, all) {
  const gone = inbox.key && data.moderation && !inbox.leaving.has(inbox.key);
  const next = inView()[0];
  paint(main, JSON.stringify(['none', all.length, gone && inbox.key, next && next.key, data.moderationError, Boolean(data.moderation)]), () => {
    if (!data.moderation) return h('div', { class: 'in-empty' }, h('b', { text: data.moderationError || 'Loading' }));
    if (gone) {
      return h('div', { class: 'in-empty' }, icon('check'), h('b', { text: 'This was decided already' }), h('div', { class: 'btn-row' },
        link('See how', 'inbox/done', 'btn'), isPhone.matches ? link('Back', 'inbox', 'btn primary') : next ? btn('Next', 'primary', () => openItem(next.key)) : null));
    }
    return h('div', { class: 'in-empty' }, icon('check'), h('b', { text: all.length ? 'Nothing matches' : 'Nothing is waiting' }), link('What was decided', inbox.game ? `inbox/done/game/${inbox.game}` : 'inbox/done'));
  });
}

function filterInbox(fields) {
  Object.assign(inbox, fields, { shown: 100 });
  inbox.picked.clear();
  if (isPhone.matches) inbox.key = null;
  // The address says which game, so it can be sent to someone and reloaded.
  history.replaceState(null, '', inbox.game ? `#inbox/game/${inbox.game}` : '#inbox');
  shownHash = location.hash;
  renderInbox();
}
const onlyName = (only) => ({ report: 'Reports', said: 'Caught messages', cheat: 'Anti-cheat' })[only] || categoryName(only);
function filterMenu() {
  const flags = data.moderation ? data.moderation.flags.filter((flag) => flag.status === 'open') : [];
  const said = flags.filter((flag) => flag.source !== 'anti-cheat');
  const kinds = new Map();
  for (const flag of said) kinds.set(flag.category, (kinds.get(flag.category) || 0) + 1);
  const sort = (key, label) => ({ label, ticked: inbox.sort === key, run: () => filterInbox({ sort: key }) });
  const only = (key, label, n) => (n || inbox.only === key ? { label, note: n, ticked: inbox.only === key, run: () => filterInbox({ only: key, kind: '' }) } : null);
  openMenu($('in-filter'), [sort('new', 'Newest first'), sort('old', 'Oldest first'), sort('worst', 'Worst first'), { line: true },
    { label: 'Everything', ticked: !inbox.only, run: () => filterInbox({ only: '' }) },
    only('report', 'Reports', openReports().length), only('said', 'Caught messages', said.length), only('cheat', 'Anti-cheat', flags.length - said.length),
    kinds.size > 1 ? { line: true } : null,
    ...(kinds.size > 1 ? [...kinds].sort((a, b) => b[1] - a[1]).map(([key, n]) => only(key, categoryName(key), n)) : [])]);
}

// --- moving through the list ------------------------------------------------------------------------------

function openItem(key) {
  inbox.key = key;
  history.replaceState(null, '', key ? `#inbox/${key}` : '#inbox');
  shownHash = location.hash;
  renderInbox();
  if (isPhone.matches && !key) window.scrollTo(0, inbox.listTop);
  showRow();
}
function showRow() {
  const row = document.querySelector('#in-items .in-item.on');
  if (row && !isPhone.matches) row.scrollIntoView({ block: 'nearest' });
}
// The item after the ones that go, or the one before when they were the last.
function openNext(gone) {
  if (!gone.includes(inbox.key)) return;
  const list = inView();
  const at = list.findIndex((item) => item.key === inbox.key);
  const left = (item) => !gone.includes(item.key);
  const next = list.slice(at + 1).find(left) || list.slice(0, Math.max(0, at)).reverse().find(left);
  openItem(next && !isPhone.matches ? next.key : null);
}

// --- deciding ------------------------------------------------------------------------------------------------

// Sends a decision. Its items leave the list at once and come back when the
// server says no. One after another, so the next one can be decided meanwhile.
let sending = Promise.resolve();
function settle(keys, work, done) {
  inbox.decidedAt = Date.now();
  openNext(keys);
  for (const key of keys) { inbox.leaving.add(key); inbox.picked.delete(key); }
  if (view === 'inbox') renderInbox();
  renderNav();
  sending = sending.then(async () => {
    let result = null;
    try { result = await work(); } catch (error) { toast(error.message, 'error'); }
    forgetRecords();
    await Promise.all([loadModeration(), loadReports(), keys.some((key) => key[0] === 'd') && loadAds(), keys.some((key) => key[0] === 'u') && loadUploads()]);
    for (const key of keys) { inbox.leaving.delete(key); if (result) inbox.drafts.delete(key); }
    if (view === 'inbox') renderInbox();
    renderNav();
    if (result) done(result);
  });
  return sending;
}

const SAID = { dismiss: 'Dismissed', uphold: 'Upheld' };

// only: { flags } or { reports }, some of what the item holds.
async function decideCase(item, action, days, only, flowers) {
  const draft = draftOf(item);
  const reason = draft.reason.trim();
  const punish = action === 'warn' || action === 'ban';
  if (punish && !reason) { toast('Type a reason first.', 'error'); focusReason(); return; }
  if (action === 'ban' && days === null && !await ask(flowers ? `Give ${item.name} a Flowers Ban?` : `Ban ${item.name} for good?`, flowers ? FLOWERS_HINT : `Reason: ${reason}`, 'Ban', true)) return;
  const body = Object.assign({ userId: item.userId, action, days, flowers, reason: punish ? reason : '', note: punish ? draft.note.trim() : '' }, only || { reports: item.reports.map((report) => report.id), flags: item.flags.map((flag) => flag.id) });
  const text = SAID[action] || (action === 'warn' ? `${item.name} is warned` : days ? `${item.name} is suspended for ${plural(days, 'day')}` : flowers ? `${item.name} has a Flowers Ban` : `${item.name} is banned`);
  settle(only ? [] : [item.key], () => change('POST', '/api/manage/inbox/decide', JSON.stringify(body)), (result) => undoToast(text, result.undo, item.key));
}

async function otherLength(item) {
  const days = h('input', { type: 'number', min: 1, max: 3650, required: true });
  const picked = await openForm({ title: `Suspend ${item.name}`, ok: 'Suspend', danger: true, size: 'small', body: [h('label', { class: 'field' }, h('span', { text: 'Days' }), days)],
    save: async () => { if (!(Number(days.value) >= 1 && Number(days.value) <= 3650)) throw new Error('Type how many days.'); return Math.round(Number(days.value)); } });
  if (picked) decideCase(item, 'ban', picked);
}

const deleteReports = (reports, keys, key) => settle(keys, () => change('POST', '/api/manage/inbox/many', JSON.stringify({ action: 'delete', reports })),
  (result) => undoToast(reports.length > 1 ? `${plural(result.done, 'report')} deleted` : 'Report deleted', result.undo, key));

// Ads and uploads: approve, or turn down with a reason their maker reads.
const reviewOf = (item) => (item.kind === 'ad'
  ? (approve, reason) => change('POST', `/api/manage/posters/${item.ad.id}`, JSON.stringify({ approve, reason, was: 'pending' }))
  : (approve, reason) => change('POST', `/api/manage/uploads/${item.upload.id}`, JSON.stringify({ approve, reason, was: 'pending', version: item.upload.version })));
function reviewItems(items, approve, reason) {
  if (!approve && !reason && items.some((item) => item.kind === 'upload')) { toast('Type a reason first.', 'error'); focusReason(); return; }
  settle(items.map((item) => item.key), async () => {
    let worked = 0;
    let failed = null;
    for (const item of items) {
      try { await reviewOf(item)(approve, reason); worked++; } catch (error) { failed = failed || error; }
    }
    if (failed && !worked) throw failed;
    if (failed) toast(`${items.length - worked} of ${items.length} failed: ${failed.message}`, 'error');
    return { worked };
  }, ({ worked }) => toast(`${items.length > 1 ? `${worked} ` : ''}${approve ? 'approved' : 'turned down'}`.replace(/^[a-z]/, (letter) => letter.toUpperCase()), 'good'));
}

// The last decision keeps its Undo until the next one; Done has the others.
let undoNote = null;
function undoToast(text, token, key) {
  if (undoNote) undoNote.close();
  inbox.last = { token, key };
  const note = toast(text, 'good', true);
  undoNote = note;
  const timer = setTimeout(note.close, 8000);
  note.append(btn('Undo', 'small', () => { clearTimeout(timer); note.close(); undoDecision(token, key); }));
}
async function undoDecision(token, key) {
  if (inbox.last && inbox.last.token === token) inbox.last = null;
  if (undoNote) undoNote.close();
  if (await act(() => change('POST', '/api/manage/inbox/undo', JSON.stringify({ undo: token })), 'Undoing', 'Undone') === null) return;
  forgetRecords();
  await Promise.all([loadModeration(), loadReports()]);
  if (key && view === 'inbox' && !isPhone.matches) openItem(key);
}

// --- several at once ----------------------------------------------------------------------------------------

function renderPicked(main, items) {
  const people = items.filter((item) => item.kind === 'player');
  const flags = people.flatMap((item) => item.flags.map((flag) => flag.id));
  const reports = people.flatMap((item) => item.reports.map((report) => report.id));
  const pictures = items.filter((item) => item.kind === 'ad' || item.kind === 'upload');
  const appeals = items.length - people.length - pictures.length;
  const keys = people.map((item) => item.key);
  const many = (action) => settle(keys, () => change('POST', '/api/manage/inbox/many', JSON.stringify({ action, flags, reports })),
    (result) => { undoToast(`${result.done} ${SAID[action].toLowerCase()}`, result.undo, null); if (result.missed) toast(`${plural(result.missed, 'other')} had been decided already.`); });
  const why = h('input', { maxLength: 200, value: inbox.manyReason || '', placeholder: 'Reason if you turn them down', 'aria-label': 'Reason', dataset: { keep: 'many-why' } });
  why.addEventListener('input', () => { inbox.manyReason = why.value; });
  keepFocus(main, () => paint(main, JSON.stringify(['picked', items.map((item) => [item.key, caseWhat(item)])]), () => [
    h('div', { class: 'in-body' },
      h('h2', { class: 'in-title' }, `${items.length} selected`, h('button', { type: 'button', class: 'linkish', text: 'Clear', onclick: () => { inbox.picked.clear(); renderInbox(); } })),
      h('div', { class: 'picked-list' }, items.slice(0, 60).map((item) => h('div', { class: 'picked-item' }, casePicture(item), h('div', {}, h('b', { text: caseTitle(item) }), h('span', { text: item.kind === 'player' ? caseSays(item) : caseWhat(item) }))))),
      items.length > 60 ? h('p', { class: 'muted', text: `And ${items.length - 60} more.` }) : null),
    h('div', { class: 'decide' },
      people.length ? h('div', { class: 'decide-row' },
        pictures.length ? h('span', { class: 'decide-of', text: 'Players' }) : null,
        btn(`Dismiss ${flags.length + reports.length}`, '', () => many('dismiss'), { dataset: { key: 'd' } }),
        flags.length ? btn(`Uphold ${flags.length + reports.length}`, '', () => many('uphold'), { title: 'The filter was right. The points stay, nothing else happens.', dataset: { key: 'u' } }) : null,
        h('span', { class: 'grow' }),
        reports.length ? btn(`Delete ${plural(reports.length, 'report')}`, 'danger', () => deleteReports(reports, people.filter((item) => !item.flags.length).map((item) => item.key), null)) : null) : null,
      pictures.length ? [h('div', { class: 'decide-why' }, why), h('div', { class: 'decide-row' },
        people.length ? h('span', { class: 'decide-of', text: 'Ads and uploads' }) : null,
        btn(`Turn down ${pictures.length}`, '', () => reviewItems(pictures, false, why.value.trim())), h('span', { class: 'grow' }),
        btn(`Approve ${pictures.length}`, 'primary', () => reviewItems(pictures, true, '')))] : null,
      appeals ? h('p', { class: 'muted small', text: `${plural(appeals, 'appeal')} selected: answer those one by one.` }) : null),
  ]));
}

// --- keys ------------------------------------------------------------------------------------------------------

const KEYS = [
  ['Everywhere', [['Ctrl K', 'Search'], ['/', 'Search on this page'], ['?', 'This list']]],
  ['Inbox', [['J', 'Next'], ['K', 'Previous'], ['X', 'Select'], ['R', 'Type a reason'], ['Esc', 'Leave the text box'], ['O', 'Open the player or game'], ['Z', 'Undo']]],
  ['A player', [['D', 'Dismiss'], ['U', 'Uphold'], ['W', 'Warn'], ['S', 'Suspend'], ['B', 'Ban']]],
  ['An appeal, ad or upload', [['A', 'Approve or accept'], ['T', 'Turn down or deny'], ['P', 'Play or stop a sound']]],
];
function showKeys() {
  const dialog = $('form-dialog');
  dialog.className = 'modal large';
  dialog.onclose = () => dialog.replaceChildren();
  dialog.replaceChildren(h('header', { class: 'modal-head' }, h('h2', { text: 'Keys' }), iconBtn('close', 'Close', () => dialog.close())),
    h('div', { class: 'modal-body keys' }, KEYS.map(([title, keys]) => h('section', {}, h('h3', { text: title }), h('dl', {}, keys.map(([key, text]) => [h('dt', {}, key.split(' ').map((part) => h('kbd', { text: part }))), h('dd', { text })]))))));
  dialog.showModal();
}
const focusReason = () => { const box = document.querySelector('#in-main .decide input, #in-main .decide textarea'); if (box) box.focus(); };

function inboxKey(event) {
  if (event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')) return;
  if (event.target instanceof Element && event.target.closest('input:not([type=checkbox]), textarea, select')) {
    if (event.key === 'Escape' && view === 'inbox') event.target.blur();
    return;
  }
  if (event.key === '?') { event.preventDefault(); showKeys(); return; }
  if (view !== 'inbox' || menuOpen) return;
  const key = event.key.toLowerCase();
  if (event.repeat && key !== 'j' && key !== 'k') return;
  if (key === 'j' || key === 'k') {
    const list = inView();
    const at = list.findIndex((item) => item.key === inbox.key);
    const next = list[at + (key === 'j' ? 1 : -1)];
    if (at + 1 >= inbox.shown) inbox.shown += 100;
    if (next) openItem(next.key);
  } else if (key === 'x' && inbox.key) pickItem(inbox.key);
  else if (key === 'r') focusReason();
  else if (key === 'z' && inbox.last) undoDecision(inbox.last.token, inbox.last.key);
  else {
    const button = document.querySelector(`#in-wrap [data-key="${/^[a-z]$/.test(key) ? key : ''}"]:not(:disabled)`);
    if (!button || !button.getClientRects().length) return;
    button.click();
  }
  event.preventDefault();
}

// --- views ------------------------------------------------------------------------------------------------------

views.inbox = {
  title: 'Inbox',
  show([what, id]) {
    const before = inbox.key;
    if (what in KIND_NAMES) Object.assign(inbox, { kind: KIND_NAMES[what], only: '', game: null, key: null });
    else if (what === 'game' && id) Object.assign(inbox, { game: id, kind: '', only: '', text: '', key: null });
    else inbox.key = /^(p-?\d|[gadu])/.test(what || '') ? what : isPhone.matches ? null : inbox.key;
    // Opened from another page: the filters may hide it.
    if (inbox.key && !inView().some((item) => item.key === inbox.key)) Object.assign(inbox, { kind: '', only: '', game: null, text: '' });
    // A phone shows the list or the item: each keeps its own place.
    if (isPhone.matches && !before && inbox.key) inbox.listTop = window.scrollY;
    renderInbox();
    if (isPhone.matches && Boolean(before) !== Boolean(inbox.key)) window.scrollTo(0, inbox.key ? 0 : inbox.listTop);
    showRow();
    loadUploads();
  },
  render(what) {
    if (what === 'moderation') forgetRecords();
    if (['moderation', 'reports', 'ads', 'uploads', 'accounts', 'places'].includes(what)) renderInbox();
  },
};

document.addEventListener('DOMContentLoaded', () => {
  $('in-find').addEventListener('input', () => { Object.assign(inbox, { text: $('in-find').value, shown: 100 }); renderInbox(); });
  $('in-all').addEventListener('change', () => {
    if ($('in-all').checked) for (const item of inView()) inbox.picked.add(item.key); else inbox.picked.clear();
    renderInbox();
  });
  $('in-filter').addEventListener('click', filterMenu);
  $('in-keys').addEventListener('click', showKeys);
  document.addEventListener('keydown', inboxKey);
  // The second click of a double-click would decide the next one, unseen.
  $('in-main').addEventListener('click', (event) => {
    if (Date.now() - inbox.decidedAt < 500 && event.target.closest('button')) { event.preventDefault(); event.stopPropagation(); }
  }, true);
  isPhone.addEventListener('change', () => { if (view === 'inbox') renderInbox(); });
});
