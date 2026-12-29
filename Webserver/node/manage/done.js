'use strict';

// What was decided (#inbox/done[/game/<id>]): by whom, how and with which
// reason, newest first. A line opens to what it was about. A decision of the
// last ten minutes can be undone here too, an approved upload taken down.

const UNDO_MS = 10 * 60 * 1000;   // lib/inbox.js KEEP
const doneView = { kind: '', text: '', game: null, open: new Set(), shown: 100, found: [] };

// One line per decision about a player, however many messages it settled.
function decided() {
  const out = [];
  const byDecision = new Map();
  const add = (entry, decision) => {
    const known = decision && byDecision.get(decision);
    if (known) { known.reports.push(...entry.reports || []); known.flags.push(...entry.flags || []); return; }
    const line = Object.assign({ key: `${entry.kind}${out.length}`, at: '', tone: '', about: '', by: '', reason: '', reports: [], flags: [], undo: null }, entry);
    if (decision) { byDecision.set(decision, line); line.undo = decision.split(':')[0]; line.key = decision; }
    out.push(line);
  };
  const words = { dismiss: ['', 'Dismissed'], uphold: ['', 'Upheld'], warn: ['warn', 'Warned'], ban: ['bad', 'Banned'] };
  for (const report of data.reports) {
    if (report.status === 'open') continue;
    const [tone, did] = words[report.outcome] || ['', 'Resolved'];
    add({ kind: 'player', key: `r${report.id}`, at: report.resolvedAt || report.at, userId: report.reportedId, name: report.reportedName || report.gameName || 'A game', tone, did, about: reportSays(report), by: report.resolvedBy, reason: report.outcomeReason, reports: [report] }, report.decision);
  }
  for (const flag of data.moderation.flags) {
    if (flag.status === 'open') continue;
    const [tone, did] = words[flag.outcome] || words[flag.status === 'dismissed' ? 'dismiss' : 'uphold'];
    add({ kind: 'player', key: `f${flag.id}`, at: flag.decidedAt || flag.at, userId: flag.userId, name: flag.name, tone, did, about: flag.text, by: flag.by, reason: flag.reason, flags: [flag] }, flag.decision);
  }
  for (const entry of data.moderation.sanctions) if (entry.by === 'Automatic') add({ kind: 'player', key: `s${entry.id}`, at: entry.at, userId: entry.userId, name: entry.name, tone: entry.type === 'ban' ? 'bad' : 'warn', did: sanctionName(entry), about: entry.text, reason: entry.reason, by: 'Filter' });
  for (const appeal of data.moderation.appeals) {
    if (appeal.status === 'open') continue;
    const yes = appeal.status === 'accepted';
    add({ kind: 'appeal', key: `a${appeal.id}`, at: appeal.answeredAt || appeal.at, userId: appeal.userId, name: appeal.name, tone: yes ? 'good' : '', did: yes ? 'Appeal accepted' : 'Appeal denied', about: appeal.answer || appeal.text, by: appeal.by, appeal });
  }
  for (const ad of adView.list || []) {
    if (ad.status === 'pending') continue;
    const yes = ad.status === 'approved';
    add({ kind: 'ad', key: `d${ad.id}`, at: ad.reviewedAt || ad.createdAt, userId: ad.userId, name: ad.by, tone: yes ? 'good' : '', did: yes ? 'Ad approved' : 'Ad turned down', about: ad.title || 'No title', reason: ad.reason, by: 'Host', ad });
  }
  for (const upload of new Map([...doneView.found, ...data.uploaded].map((one) => [one.id, one])).values()) {
    if (upload.status === 'pending') continue;
    const yes = upload.status === 'approved';
    add({ kind: 'upload', key: `u${upload.id}`, at: upload.reviewedAt || upload.at, userId: upload.userId, name: upload.by, tone: yes ? 'good' : upload.down ? 'bad' : '', did: `${upload.typeName} ${yes ? 'approved' : upload.down ? 'taken down' : 'turned down'}`, about: upload.name, reason: yes ? '' : upload.reason, by: uploadBy(upload), upload });
  }
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

function doneMatches(entry) {
  const asked = doneView.text.trim().toLowerCase();
  const { game } = doneView;
  if (game && ![...entry.reports, ...entry.flags].some((item) => String(item.placeId) === game) && !(entry.ad && entry.ad.target && String(entry.ad.target.id) === game)) return false;
  if (!asked) return true;
  return [entry.name, entry.did, entry.upload && String(entry.upload.id), entry.about, entry.reason, entry.by, ...entry.reports.flatMap((report) => [report.reason, report.title, report.words, report.text, report.reporterName, report.gameName]), ...entry.flags.flatMap((flag) => [flag.text, categoryName(flag.category), flag.gameName])]
    .filter(Boolean).join('\n').toLowerCase().includes(asked);
}

function renderDone() {
  const body = $('done-body');
  if (!data.moderation) { paint(body, 'wait', () => h('p', { class: 'empty', text: data.moderationError || 'Loading' })); return; }
  const all = decided().filter(doneMatches);
  const shown = all.filter((entry) => !doneView.kind || entry.kind === doneView.kind);
  const place = doneView.game && placeById(doneView.game);
  // How many lines one Undo takes back; the first of them has the button.
  const together = new Map();
  for (const entry of all) if (entry.undo) together.set(entry.undo, (together.get(entry.undo) || 0) + 1);
  const firsts = new Map();
  for (const entry of shown) if (entry.undo && !firsts.has(entry.undo)) firsts.set(entry.undo, entry);
  const fresh = (entry) => firsts.get(entry.undo) === entry && Date.now() - Date.parse(entry.at) < UNDO_MS;
  const signature = JSON.stringify([doneView.kind, doneView.game, doneView.shown, [...doneView.open], shown.slice(0, doneView.shown).map((entry) => [entry, ago(entry.at), fresh(entry)]), shown.length, IN_KINDS.map(([kind]) => all.filter((entry) => entry.kind === kind).length), data.accounts.length]);
  keepFocus(body, () => paint(body, signature, () => [
    h('div', { class: 'toolbar' }, segment(IN_KINDS.filter(([kind]) => !kind || kind === doneView.kind || all.some((entry) => entry.kind === kind)).map(([kind, label]) => [kind, label, kind ? all.filter((entry) => entry.kind === kind).length : '']), doneView.kind, (kind) => { doneView.kind = kind; renderDone(); }),
      doneView.game ? h('a', { class: 'chip', href: '#inbox/done', title: 'Show all again' }, place ? place.name : `Place ${doneView.game}`, icon('close', 's')) : null,
      h('span', { class: 'grow' }), findBox('Name or words', doneView.text, (value) => { doneView.text = value; renderDone(); findUploads(); })),
    shown.length ? doneDays(shown.slice(0, doneView.shown)).map(([date, entries]) => h('section', { class: 'done-day' }, h('h2', { text: date }), h('div', { class: 'card done-list' }, entries.map((entry) => doneLine(entry, fresh(entry) ? together.get(entry.undo) : 0))))) : h('p', { class: 'empty', text: doneView.text || doneView.game ? 'Nothing matches.' : 'Nothing decided yet.' }),
    shown.length > doneView.shown ? h('div', { class: 'more-line' }, btn(`Show ${Math.min(100, shown.length - doneView.shown)} more`, 'quiet', () => { doneView.shown += 100; renderDone(); })) : null,
  ]));
}

// The page only has the uploads decided last; a search asks for the others too.
let findingUploads = null;
function findUploads() {
  clearTimeout(findingUploads);
  const asked = doneView.text.trim();
  if (!data.hasUploads || asked.length < 2) return;
  findingUploads = setTimeout(async () => {
    try {
      const { items } = await getJson(`/api/manage/uploads?state=done&search=${encodeURIComponent(asked)}`);
      if (doneView.text.trim() !== asked) return;
      doneView.found = items;
      if (view === 'done') renderDone();
    } catch (error) { /* the page still has the last ones */ }
  }, 300);
}

// [["Today", [...]], ["Yesterday", [...]], ["Dec 3", [...]]]
function doneDays(entries) {
  const names = new Map([[day(Date.now()), 'Today'], [day(Date.now() - DAY), 'Yesterday']]);
  const days = new Map();
  for (const entry of entries) {
    const date = entry.at ? day(entry.at) : 'Earlier';
    if (!days.has(date)) days.set(date, []);
    days.get(date).push(entry);
  }
  return [...days].map(([date, list]) => [names.get(date) || date, list]);
}

function doneLine(entry, undoes) {
  const open = doneView.open.has(entry.key);
  const more = entry.reports.length + entry.flags.length - 1;
  const about = h('div', { class: 'done-row' },
    entry.kind === 'ad' ? h('span', { class: 'in-pic' }, h('img', { alt: '', src: entry.ad.image })) : entry.kind === 'upload' ? uploadTile(entry.upload) : facePic(entry.name, entry.userId),
    h('span', { class: `did ${entry.tone}`, text: entry.did }),
    h('div', { class: 'done-text' }, h('div', {}, entry.userId ? playerLink(entry.userId, entry.name, 'record') : h('span', { class: 'strong', text: entry.name }), entry.reason ? h('span', { text: entry.reason }) : null),
      h('div', { class: 'sub', title: entry.about || '' }, entry.about, more > 0 ? h('span', { text: ` and ${more} more` }) : null)),
    undoes ? btn(undoes > 1 ? `Undo all ${undoes}` : 'Undo', 'small', (event) => { event.stopPropagation(); undoDecision(entry.undo, null); }) : null,
    h('span', { class: 'done-when', title: when(entry.at) }, h('span', { text: ago(entry.at) }), h('small', { text: entry.by || '' })),
    iconBtn('down', open ? 'Close' : 'Open', null, { 'aria-expanded': String(open), dataset: { keep: `o${entry.key}` } }));
  about.addEventListener('click', (event) => {
    if (event.target.closest('a, .btn')) return;
    if (open) doneView.open.delete(entry.key); else doneView.open.add(entry.key);
    renderDone();
  });
  return h('div', { class: open ? 'open' : null }, about, open ? h('div', { class: 'done-more' }, doneDetails(entry)) : null);
}

function doneDetails(entry) {
  if (entry.kind === 'appeal') {
    return [h('blockquote', { class: 'says' }, h('p', { text: entry.appeal.text }), h('footer', { text: when(entry.appeal.at) })),
      entry.appeal.sanction ? h('p', {}, `${sanctionName(entry.appeal.sanction)}: ${entry.appeal.sanction.reason}`) : null, h('p', { class: 'muted', text: entry.appeal.answer ? `Answer: ${entry.appeal.answer}` : 'No answer written.' })];
  }
  if (entry.kind === 'ad') return [h('div', { class: 'show-pic' }, h('img', { alt: '', src: entry.ad.image })), h('div', { class: 'btn-row' }, link('All ads', 'ads', 'btn small'))];
  if (entry.kind === 'upload') {
    const { upload } = entry;
    return [uploadShow(upload), facts([...uploadFacts(upload), ['Sold', upload.sales ? plural(upload.sales, 'time') : null]]),
      h('div', { class: 'btn-row' }, upload.status === 'approved' ? btn('Take down', 'small danger', () => takeDown(upload)) : btn('Approve', 'small', () => act(async () => { await change('POST', `/api/manage/uploads/${upload.id}`, JSON.stringify({ approve: true })); doneView.found = []; await loadUploads(); }, 'Approving', 'Approved')))];
  }
  if (!entry.reports.length && !entry.flags.length) return h('p', { class: 'ev-said', text: entry.about || 'The filter warned or banned by itself.' });
  const ids = entry.reports.map((report) => report.id);
  return [...entry.reports.map((report) => h('div', { class: 'ev' }, reportEvidence(report))), ...entry.flags.map((flag) => h('div', { class: 'ev' }, flagEvidence(flag, true))),
    ids.length ? h('div', { class: 'btn-row' }, btn(ids.length > 1 ? `Delete ${ids.length} reports` : 'Delete report', 'small danger', () => deleteReports(ids, [], null))) : null];
}

// It leaves the catalog; the maker reads why.
function takeDown(upload, reason = '') {
  const why = h('input', { value: reason, maxLength: 200, required: true, autocomplete: 'off', placeholder: `${upload.by} reads it` });
  openForm({
    title: `Take down ${upload.name || upload.typeName}?`, ok: 'Take down', danger: true, size: 'small',
    body: [h('label', { class: 'field' }, h('span', { text: 'Reason' }), why)],
    save: async () => {
      if (!why.value.trim()) throw new Error('Type a reason.');
      const result = await change('POST', `/api/manage/uploads/${upload.id}/takedown`, JSON.stringify({ reason: why.value.trim() }));
      toast(result.refunded ? `Taken down, ${plural(result.refunded, 'buyer')} got R$ ${number(result.robux)} back` : 'Taken down', 'good');
      doneView.found = [];
      reported.clear();
      loadUploads();
      return result;
    },
  });
}

views.done = {
  title: 'Done',
  show([what, id]) {
    doneView.game = what === 'game' && id ? id : null;
    renderDone();
    loadUploads();
  },
  render(what) { if (['moderation', 'reports', 'ads', 'uploads', 'accounts', 'places'].includes(what)) renderDone(); },
};
