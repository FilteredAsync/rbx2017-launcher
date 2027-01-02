'use strict';

// The open item of the inbox: what was reported or caught with the reason and
// the buttons under it, an appeal, an ad or an upload, and the player beside
// it. The evidence is drawn the same way under Done and on a player's Record.

const UPLOAD_ICONS = { 3: 'sound', 5: 'page', 10: 'box', 38: 'box', 24: 'people' };
const WORN = [2, 11, 12];   // T-shirt, shirt, pants

function renderCase(main, item) {
  const build = { player: playerCase, appeal: appealCase, ad: adCase, upload: uploadCase }[item.kind];
  const body = main.querySelector('.in-body');
  const top = body && main.dataset.key === item.key ? body.scrollTop : 0;
  main.dataset.key = item.key;
  const about = (item.reports || []).map(reportedUpload);
  keepFocus(main, () => {
    if (!paint(main, JSON.stringify([item, about, accountGone(item.userId), data.accounts.length, data.places.length, isPhone.matches]), () => [isPhone.matches ? h('a', { class: 'back', href: '#inbox' }, icon('left'), 'Inbox') : null, ...build(item)])) return;
    if (top) main.querySelector('.in-body').scrollTop = top;
  });
}

// --- what players made ----------------------------------------------------------------------------------

// The picture itself, or an icon for what has none. Its address carries a key
// of its own (lib/uploadsapi.js).
const uploadTile = (upload) => h('span', { class: 'in-pic' }, upload.picture ? h('img', { alt: '', loading: 'lazy', src: upload.picture }) : icon(UPLOAD_ICONS[upload.type] || 'image'));
const uploadBy = (upload) => { const who = upload.reviewedBy && accountById(upload.reviewedBy); return who ? who.name : upload.reviewedAt ? 'Host' : 'Trusted'; };

const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
// One button, a line and the time. Stops when the item is left.
let playing = null;
function soundBox(url) {
  const audio = new Audio(url);
  audio.preload = 'metadata';
  const bar = h('i');
  const time = h('span', { class: 'sound-time' });
  const show = () => {
    const length = Number.isFinite(audio.duration) ? audio.duration : 0;
    bar.style.width = `${length ? (audio.currentTime / length) * 100 : 0}%`;
    time.textContent = length ? `${clock(audio.currentTime)} / ${clock(length)}` : '';
  };
  const button = h('button', { type: 'button', class: 'sound-play', 'aria-label': 'Play', title: 'Play (P)', dataset: { key: 'p' },
    onclick: () => { if (audio.paused) audio.play().catch(() => toast("This sound doesn't play.", 'error')); else audio.pause(); } }, icon('play'));
  const track = h('div', { class: 'sound-track', onclick: (event) => {
    const spot = track.getBoundingClientRect();
    if (Number.isFinite(audio.duration)) audio.currentTime = ((event.clientX - spot.left) / spot.width) * audio.duration;
  } }, bar);
  for (const type of ['timeupdate', 'loadedmetadata', 'ended']) audio.addEventListener(type, show);
  for (const type of ['play', 'pause', 'ended']) audio.addEventListener(type, () => {
    if (!audio.paused && playing && playing !== audio) playing.pause();
    playing = audio.paused ? null : audio;
    button.replaceChildren(icon(audio.paused ? 'play' : 'pause'));
    button.setAttribute('aria-label', audio.paused ? 'Play' : 'Pause');
  });
  return h('div', { class: 'sound' }, button, track, time);
}
window.addEventListener('hashchange', () => { if (playing) playing.pause(); });

// --- reports and messages about a player ---------------------------------------------------------------

// What was typed or picked for an item; until then the reason is a guess from what is still open.
const draftOf = (item) => Object.assign({ reason: likelyReason(item), note: '', noteOpen: false }, inbox.drafts.get(item.key));
const keepDraft = (item, fields) => inbox.drafts.set(item.key, Object.assign({}, inbox.drafts.get(item.key), fields));
// What it is about, from the worst message (the player reads that one: lib/inbox.js), else from a report.
function likelyReason(item) {
  if (item.kind !== 'player') return '';
  const worst = item.flags.slice().sort((a, b) => b.severity - a.severity)[0];
  const known = data.moderation && data.moderation.reasonOf;
  if (worst) return (known && known[worst.category]) || categoryName(worst.category);
  const report = item.reports.find((one) => one.reason && one.reason !== 'Other');
  return report ? { Bullying: 'Harassment', 'Cheating/Exploiting': 'Exploiting' }[report.reason] || report.reason : '';
}

const whereText = (item) => (item.placeId && placeById(item.placeId) ? link(item.gameName || placeById(item.placeId).name, `games/${item.placeId}`, 'plain') : item.gameName || null);
const severityDots = (flag) => h('span', { class: `severity s${flag.severity}`, title: `Severity ${flag.severity} of 4` }, h('i'), h('i'), h('i'), h('i'));

// lines: [name, text, class]
const chatBox = (lines, them) => h('div', { class: 'chat' }, lines.map(([name, text, kind]) => h('div', { class: [name === them ? 'them' : '', kind || ''].join(' ').trim() || null }, h('span', { class: 'chat-name', text: name, title: name }), h('span', {}, text))));

const SITE = 'https://www.rbx2017.com';
// The upload a report is about, as Done has it: asked for once, null until it is here.
const reported = new Map(); // asset ID -> upload or null
function reportedUpload(report) {
  if (!report.target || report.target.kind !== 'upload') return null;
  const { id } = report.target;
  const known = [...data.uploads, ...data.uploaded].find((upload) => upload.id === id) || reported.get(id);
  if (known === undefined && data.hasUploads) {
    reported.set(id, null);
    getJson(`/api/manage/uploads?state=done&search=${id}`).then(({ items }) => {
      reported.set(id, items.find((upload) => upload.id === id) || null);
      if (view === 'inbox') renderInbox();
    }, () => reported.delete(id));
  }
  return known || null;
}
// The upload itself under the report, with the button that takes it down.
function reportedShow(item, report) {
  const upload = reportedUpload(report);
  if (!upload) return null;
  const said = String(upload.description || '').trim() === report.words; // it stands above already
  return h('div', { class: 'ev-made' }, uploadShow(said ? Object.assign({}, upload, { description: '' }) : upload), h('div', { class: 'btn-row' }, upload.down || upload.removed ? h('span', { class: 'muted', text: upload.down ? 'Taken down' : 'Its maker deleted it' })
    : btn('Take down', 'small danger', () => takeDown(upload, draftOf(item).reason.trim()))));
}

function reportEvidence(report) {
  const page = report.target && { item: `/catalog/${report.target.id}`, group: `/groups/${report.target.id}` }[report.target.kind];
  const lines = (report.messages || []).map((line) => { const match = /^([^:]{1,24}): ?(.*)$/s.exec(line); return match ? [match[1], match[2]] : ['', line]; });
  return [
    h('div', { class: 'ev-head' }, h('b', { text: report.reason || 'Report' }), h('span', { class: 'ev-meta' }, h('span', {}, 'Report by ', report.reporterName && accountById(report.reporterId) ? link(report.reporterName, playerHash(report.reporterName), 'plain') : report.reporterName || 'someone'),
      whereText(report) ? h('span', {}, whereText(report)) : report.source === 'launcher' ? h('span', { text: 'From the launcher' }) : null, h('span', { text: ago(report.at), title: when(report.at) }))),
    // What was reported, as this server has it, and what the reporter says about it (lib/abuse.js). Older reports have both in one text.
    report.title ? h('p', { class: 'ev-text' }, report.target && report.target.kind === 'ad' ? link(report.title, 'ads') : page ? h('a', { href: `${SITE}${page}`, target: '_blank', rel: 'noopener', text: report.title }) : report.title) : null,
    report.words ? h('blockquote', { class: 'says' }, h('p', { text: report.words }), report.reportedName ? h('footer', { text: report.reportedName }) : null) : null,
    report.text ? h('p', { class: 'ev-text' }, report.title === undefined ? null : h('span', { class: 'muted', text: `${report.reporterName || 'Someone'} says: ` }), report.text) : null,
    lines.length ? chatBox(lines, report.reportedName) : null,
  ];
}

// flag.lines: the chat around it (lib/chatlines.js), only while it waits.
function flagEvidence(flag, folded) {
  const cheat = flag.source === 'anti-cheat' || flag.source === 'ban evasion'; // our words, not the player's
  const lines = flag.lines || [];
  const around = lines.length ? [...lines.filter((line) => !line.after).map((line) => [line.name, line.text]), [flag.name, markedText(flag), 'caught'], ...lines.filter((line) => line.after).map((line) => [line.name, line.text])] : null;
  return [
    h('div', { class: 'ev-head' }, severityDots(flag), h('b', { text: categoryName(flag.category) }),
      h('span', { class: 'ev-meta' }, h('span', { text: sourceName(flag.source) }), whereText(flag) ? h('span', {}, whereText(flag)) : null, h('span', { text: ago(flag.lastAt || flag.at), title: when(flag.at) }), flag.count > 1 ? h('span', { text: `${flag.count} times` }) : null,
        flag.points ? h('span', { text: plural(flag.points, 'point') }) : null)),
    h('p', { class: `ev-said${cheat ? ' mono' : ''}` }, markedText(flag)),
    !cheat && flag.filtered && flag.filtered !== flag.text ? h('div', { class: 'ev-seen', text: `Others saw: ${flag.filtered}` }) : null,
    around ? h('details', { class: 'around', open: !folded }, h('summary', { text: 'Chat around it' }), chatBox(around, flag.name), h('small', { text: 'Kept until this is decided, 7 days at most.' })) : null,
  ];
}

function playerCase(item) {
  const list = [
    ...item.reports.map((report) => ({ at: report.at, report })),
    ...item.flags.map((flag) => ({ at: flag.lastAt || flag.at, flag })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const first = list.find((entry) => entry.flag && entry.flag.lines);
  const more = list.length > 1;
  // The filters may hide some of what waits about them.
  const whole = waiting().find((other) => other.key === item.key);
  const hidden = whole ? whole.reports.length + whole.flags.length - list.length : 0;
  return [
    h('div', { class: 'in-body' },
      h('h2', { class: 'in-title' }, item.userId === null && item.placeId ? link(item.name, `games/${item.placeId}`, 'plain') : item.name, h('span', { text: caseWhat(item) }),
        hidden > 0 ? h('button', { type: 'button', class: 'linkish', text: `${hidden} more`, onclick: () => { const { key } = inbox; filterInbox({ only: '', game: null }); openItem(key); } }) : null),
      list.map((entry) => h('div', { class: 'ev' }, entry.report ? [reportEvidence(entry.report), reportedShow(item, entry.report)] : flagEvidence(entry.flag, entry !== first),
        h('div', { class: 'ev-acts' },
          entry.report ? iconBtn('trash', 'Delete this report', () => deleteReports([entry.report.id], more ? [] : [item.key], item.key)) : null,
          more ? iconBtn('close', 'Dismiss only this', () => decideCase(item, 'dismiss', null, entry.report ? { reports: [entry.report.id] } : { flags: [entry.flag.id] })) : null)))),
    decisionBar(item),
  ];
}

// The reason is typed here or picked; the player reads it.
function reasonBox(item, placeholder) {
  const draft = draftOf(item);
  const input = h('input', { value: draft.reason, maxLength: item.kind === 'player' ? 100 : 200, placeholder, 'aria-label': 'Reason', autocomplete: 'off', dataset: { keep: 'reason' } });
  input.addEventListener('input', () => keepDraft(item, { reason: input.value }));
  const known = (data.moderation && data.moderation.reasons || []).filter((text) => text !== 'Other');
  const more = item.kind === 'player' ? iconBtn('down', 'Common reasons', () => openMenu(more, known.map((text) => ({ label: text, ticked: text === input.value, run: () => { keepDraft(item, { reason: text }); input.value = text; input.focus(); } })))) : null;
  return h('div', { class: 'reason' }, input, more);
}

const SUSPEND_DAYS = [[1, '1 day'], [3, '3 days'], [7, '7 days'], [14, '14 days'], [30, '30 days'], [90, '90 days']];
function decisionBar(item) {
  const draft = draftOf(item);
  const account = item.userId === null ? null : accountById(item.userId);
  const points = item.flags.reduce((sum, flag) => sum + (flag.points || 0), 0);
  const warned = data.moderation && data.moderation.sanctions.some((entry) => Number(entry.userId) === Number(item.userId) && !entry.liftedAt);
  const note = h('textarea', { rows: 2, maxLength: 500, value: draft.note, hidden: !draft.noteOpen, placeholder: 'Anything to add for the player', 'aria-label': 'Note', dataset: { keep: 'note' } });
  note.addEventListener('input', () => keepDraft(item, { note: note.value }));
  const suspend = h('button', { type: 'button', class: `btn${warned ? ' primary' : ''}`, 'aria-haspopup': 'menu', title: account && account.admin ? 'Take away admin first' : 'Suspend (S)', disabled: Boolean(account && account.admin), dataset: { key: 's' },
    onclick: () => openMenu(suspend, [...SUSPEND_DAYS.map(([days, label]) => ({ label, run: () => decideCase(item, 'ban', days) })), { label: 'Other length', run: () => otherLength(item) }]) }, 'Suspend', icon('down', 's'));
  return h('div', { class: 'decide' },
    account ? h('div', { class: 'decide-why' }, reasonBox(item, `Reason, ${item.name} reads it`),
      btn('Add a note', 'quiet', (event) => { keepDraft(item, { noteOpen: true }); note.hidden = false; event.currentTarget.hidden = true; note.focus(); }, { hidden: draft.noteOpen })) : null,
    account ? note : null,
    h('div', { class: 'decide-row' },
      btn('Dismiss', '', () => decideCase(item, 'dismiss'), { title: 'Dismiss (D). Takes back the points and what the filter gave for it.', dataset: { key: 'd' } }),
      item.flags.some((flag) => flag.category !== 'evading') ? btn(points ? `Uphold, ${plural(points, 'point')}` : 'Uphold', '', () => decideCase(item, 'uphold'), { title: 'Uphold (U). The filter was right: the points stay, nothing else happens.', dataset: { key: 'u' } }) : null,
      h('span', { class: 'grow' }),
      account ? [
        btn('Warn', warned ? '' : 'primary', () => decideCase(item, 'warn'), { title: 'Warn (W)', dataset: { key: 'w' } }),
        suspend,
        item.flags.some((flag) => flag.category === 'evading') ? btn('Flowers Ban', 'danger', () => decideCase(item, 'ban', null, null, true), { disabled: account.admin }) : null,
        btn('Ban', 'danger', () => decideCase(item, 'ban', null), { disabled: account.admin, title: account.admin ? 'Take away admin first' : 'Ban for good (B)', dataset: { key: 'b' } }),
      ] : h('span', { class: 'muted small', text: item.userId === null ? null : item.userId < 0 ? 'A guest: there is no account to warn.' : accountGone(item.userId) ? 'This account is gone.' : 'Loading' })));
}

// --- appeals, ads, uploads ---------------------------------------------------------------------------------

function appealCase(item) {
  const { appeal } = item;
  const punished = appeal.sanction;
  const answer = h('textarea', { rows: 3, maxLength: 500, value: mod.answers.get(appeal.id) || '', placeholder: `Answer, ${item.name} reads it`, 'aria-label': 'Answer', dataset: { keep: 'answer' } });
  answer.addEventListener('input', () => mod.answers.set(appeal.id, answer.value));
  const decide = (action) => {
    const text = answer.value.trim();
    settle([item.key], () => change('POST', `/api/manage/moderation/appeals/${appeal.id}`, JSON.stringify({ action, answer: text })),
      () => { mod.answers.delete(appeal.id); toast(action === 'accept' ? `${item.name}'s punishment is lifted` : 'Denied', 'good'); });
  };
  return [
    h('div', { class: 'in-body' },
      h('h2', { class: 'in-title' }, item.name, h('span', { text: caseWhat(item) })),
      h('blockquote', { class: 'says' }, h('p', { text: appeal.text }), h('footer', { text: ago(appeal.at), title: when(appeal.at) })),
      h('div', { class: 'ev' }, punished ? [
        h('div', { class: 'ev-head' }, h('b', { text: `${sanctionName(punished)}: ${punished.reason}` }), h('span', { class: 'ev-meta' }, h('span', { text: capital(byWho(punished.by)) }), h('span', { text: when(punished.at) }), punished.until ? h('span', { text: `Ends ${whenIn(punished.until)}` }) : null)),
        punished.text ? h('p', { class: 'ev-said', text: punished.text }) : null,
        punished.note ? h('p', { class: 'ev-text', text: punished.note }) : null] : h('p', { class: 'muted', text: 'The punishment is no longer on the record.' }))),
    h('div', { class: 'decide' }, answer, h('div', { class: 'decide-row' }, btn('Deny', '', () => decide('deny'), { title: 'Deny (T)', dataset: { key: 't' } }), h('span', { class: 'grow' }),
      btn(punished && punished.type === 'ban' ? 'Accept and lift the ban' : 'Accept', 'primary', () => decide('accept'), { title: 'Accept (A)', dataset: { key: 'a' } }))),
  ];
}

function yesNo(item) {
  return h('div', { class: 'decide' }, h('div', { class: 'decide-why' }, reasonBox(item, `Reason if you turn it down, ${item.name} reads it`)),
    h('div', { class: 'decide-row' }, btn('Turn down', '', () => reviewItems([item], false, draftOf(item).reason.trim()), { title: 'Turn down (T)', dataset: { key: 't' } }), h('span', { class: 'grow' }),
      btn('Approve', 'primary', () => reviewItems([item], true, ''), { title: 'Approve (A)', dataset: { key: 'a' } })));
}
const facts = (rows) => h('dl', { class: 'in-facts' }, rows.filter(([, value]) => value).flatMap(([label, value]) => [h('dt', { text: label }), h('dd', {}, value)]));

function adCase(item) {
  const { ad } = item;
  const [w, high] = adView.sizes[ad.size] || [0, 0];
  return [
    h('div', { class: 'in-body' },
      h('h2', { class: 'in-title' }, item.title, h('span', { text: 'Ad' })),
      h('div', { class: 'show-pic' }, h('img', { alt: `The ad ${item.title}`, src: ad.image })),
      facts([['For', ad.target && ad.target.kind === 'game' && placeById(ad.target.id) ? link(ad.targetName, `games/${ad.target.id}`, 'plain') : ad.targetName], ['Size', `${AD_SIZES[ad.size] || ad.size}, ${w} x ${high}`], ['Sent', when(item.at)]])),
    yesNo(item),
  ];
}

// Pictures, sound and scripts of one upload, for the inbox and for Done.
function uploadShow(upload) {
  const { picture, worn, sound } = upload;
  const name = upload.name || upload.typeName;
  return [
    worn || picture ? h('div', { class: `show-pic checker${worn && picture ? ' two' : ''}` },
      worn ? h('figure', { class: 'worn' }, h('img', { alt: `${name} on a figure`, src: worn })) : null,
      picture ? h('figure', {}, h('img', { alt: `The picture of ${name}`, src: picture })) : null) : null,
    sound ? soundBox(sound) : null,
    !worn && !picture && !sound ? h('div', { class: 'show-pic none' }, icon(UPLOAD_ICONS[upload.type] || 'image')) : null,
    upload.description ? h('p', { class: 'ev-text', text: upload.description }) : null,
    upload.scripts ? scriptsOf(upload) : null,
  ];
}
// The scripts in a shared model, read when they are opened.
function scriptsOf(upload) {
  const list = h('div', { class: 'scripts' });
  const box = h('details', { class: 'around' }, h('summary', { text: plural(upload.scripts, 'script') }), list);
  box.addEventListener('toggle', async () => {
    if (!box.open || list.childNodes.length) return;
    list.replaceChildren(h('p', { class: 'muted', text: 'Loading' }));
    try {
      const { scripts } = await getJson(`/api/manage/uploads/${upload.id}/scripts`);
      list.replaceChildren(...scripts.map((script) => h('section', {}, h('h3', {}, script.name, h('span', { class: 'muted', text: script.type })), h('pre', { class: 'log', text: script.source || 'Empty' }), script.cut ? h('p', { class: 'muted small', text: 'It goes on; this is the beginning.' }) : null)));
    } catch (error) { list.replaceChildren(h('p', { class: 'muted', text: error.message })); }
  });
  return box;
}
const uploadFacts = (upload) => [['Price', upload.price ? `R$ ${number(upload.price)}` : WORN.includes(upload.type) ? 'Not for sale' : null], ['Length', upload.seconds ? clock(upload.seconds) : null], ['Version', upload.version > 1 ? upload.version : null],
  ['Picture', upload.width && upload.height ? `${upload.width} x ${upload.height}` : null], ['File', upload.size ? size(upload.size) : null], ['Sent', when(upload.at)]];
function uploadCase(item) {
  const { upload } = item;
  return [
    h('div', { class: 'in-body' }, h('h2', { class: 'in-title' }, item.title, h('span', { text: upload.typeName })), uploadShow(upload), facts(uploadFacts(upload))),
    yesNo(item),
  ];
}

// What a trusted maker uploads is shown right away.
function trustSwitch(userId, name) {
  const box = h('input', { type: 'checkbox', class: 'switch', checked: data.trusted.some((maker) => Number(maker.userId) === Number(userId)), 'aria-label': `Trust ${name}` });
  box.addEventListener('change', async () => {
    const trusted = box.checked;
    const done = await act(async () => { const result = await change('POST', '/api/manage/uploads/trusted', JSON.stringify({ userId: Number(userId), trusted })); await loadUploads(); return result; },
      'Saving', trusted ? `${name}'s uploads don't wait anymore` : `${name}'s uploads wait again`);
    if (!done) box.checked = !trusted;
  });
  return box;
}

// --- the player beside it -----------------------------------------------------------------------------------

// Somebody may be newer than the page's list: only gone when the server, asked again, doesn't have them either.
const gone = new Map(); // user ID -> true, or false while it asks
function accountGone(userId) {
  if (!(userId > 0) || accountById(userId)) return false;
  if (!gone.has(userId)) {
    gone.set(userId, false);
    loadAccounts().then(() => {
      if (data.accountsError) { gone.delete(userId); return; }
      gone.set(userId, true);
      if (view === 'inbox') renderInbox();
    });
  }
  return gone.get(userId);
}

// The old answer stays on screen until the new one is there.
async function loadWho(userId) {
  const known = inbox.records.get(userId) || { value: null, fresh: false };
  if (known.fresh) return;
  known.fresh = true;
  inbox.records.set(userId, known);
  try { known.value = await getJson(`/api/manage/moderation/users/${userId}`); } catch (error) { known.value = known.value || { error: error.message }; }
  if (view === 'inbox') renderInbox();
}
const forgetRecords = () => { for (const known of inbox.records.values()) known.fresh = false; };

// Their points on the way to the next step of the ladder.
function pointsMeter(points, ladder) {
  const steps = (ladder || []).slice().sort((a, b) => a.points - b.points);
  if (!steps.length) return null;
  const next = steps.find((step) => step.points > points);
  const top = steps[steps.length - 1].points;
  const reached = steps.filter((step) => step.points <= points);
  const kind = !reached.length ? '' : reached.some((step) => step.days) ? ' bad' : ' warn';
  const name = (step) => (step.days ? `${plural(step.days, 'day')} ban` : 'warning');
  return h('div', { class: `meter${kind}` },
    h('div', { class: 'meter-track', role: 'img', 'aria-label': `${plural(points, 'point')} of ${top}` }, h('i', { style: `width: ${Math.min(100, (points / top) * 100)}%` }),
      steps.map((step) => h('span', { class: step.points <= points ? 'reached' : null, style: `left: ${(step.points / top) * 100}%`, title: `${step.points}: ${name(step)}` }))),
    h('div', { class: 'meter-text' }, h('b', { text: plural(points, 'point') }), next ? h('span', { text: `${name(next)} at ${next.points}` }) : null));
}

const dots = (kind, text, why, at, off) => h('div', { class: `past ${kind}` }, h('b', { text }), off ? h('span', { class: 'muted', text: ` ${off}` }) : null, h('time', { text: ago(at).replace(' ago', '') }), h('span', { class: 'past-why', text: why, title: why }));

function renderWho(box, item) {
  const account = accountById(item.userId);
  if (account) loadWho(item.userId);
  const record = (inbox.records.get(item.userId) || {}).value;
  const where = playingNow().get(String(item.name).toLowerCase());
  const settings = data.moderation && data.moderation.settings;
  const ban = banOf(item.userId);
  const made = item.kind === 'ad' ? (adView.list || []).filter((ad) => Number(ad.userId) === Number(item.userId) && ad.status !== 'pending')
    : item.kind === 'upload' ? data.uploaded.filter((upload) => Number(upload.userId) === Number(item.userId)) : null;
  const away = accountGone(item.userId);
  paint(box, JSON.stringify([item.kind, item.userId, account, away, record, where && where.placeId, ban, data.trusted, made && made.map((entry) => [entry.id, entry.status])]), () => {
    if (!account) return [h('div', { class: 'who-top' }, facePic(item.name, null, 'huge'), h('b', { text: item.name }), h('span', { class: 'muted', text: item.userId < 0 ? 'Guest, no account' : away ? 'The account is gone' : 'Loading' }))];
    const past = !record || record.error ? [] : [
      ...record.sanctions.map((entry) => [entry.at, entry.type === 'ban' ? 'bad' : 'warn', sanctionName(entry), entry.reason, entry.liftedAt ? 'lifted' : entry.active && entry.type === 'ban' ? 'active' : '']),
      ...record.flags.filter((flag) => flag.status === 'dismissed').map((flag) => [flag.decidedAt || flag.at, '', 'Dismissed', flag.text]),
      ...record.appeals.filter((appeal) => appeal.status !== 'open').map((appeal) => [appeal.answeredAt || appeal.at, '', `Appeal ${appeal.status}`, appeal.text]),
    ].sort((a, b) => b[0].localeCompare(a[0]));
    const about = data.reports.filter((report) => Number(report.reportedId) === Number(item.userId)).length;
    const yes = made ? made.filter((entry) => entry.status === 'approved').length : 0;
    return [
      h('div', { class: 'who-top' }, facePic(account.name, account.userId, 'huge'),
        h('a', { class: 'who-name', href: `#${playerHash(account.name)}`, text: account.name }),
        account.admin ? h('span', { class: 'tag', text: 'Admin' }) : null,
        ban ? h('span', { class: 'tag bad', text: ban.until ? `Banned until ${whenIn(ban.until)}` : 'Banned' }) : null,
        where ? h('span', { class: 'playing' }, 'Playing ', link(where.name, `games/${where.placeId}`, 'plain')) : h('span', { class: 'muted', text: lastHere(account) ? `Here ${ago(lastHere(account))}` : 'Never logged in' })),
      made ? h('div', { class: 'who-made' }, h('h3', { text: item.kind === 'ad' ? 'Earlier ads' : 'Earlier uploads' }),
        made.length ? [h('p', {}, h('b', { class: 'good', text: `${yes} approved` }), made.length > yes ? h('b', { class: 'bad', text: `${made.length - yes} turned down` }) : null),
          h('div', { class: 'made-row' }, made.slice(0, 6).map((entry) => h('span', { class: entry.status === 'approved' ? null : 'no', title: [entry.title || entry.name, entry.reason].filter(Boolean).join(': ') }, item.kind === 'ad' ? h('span', { class: 'in-pic' }, h('img', { alt: '', src: entry.image })) : uploadTile(entry))))]
          : h('p', { class: 'muted', text: 'This is the first.' }),
        item.kind === 'upload' && !account.admin ? h('label', { class: 'trust' }, h('span', {}, 'Trust this maker', h('small', { text: 'Uploads show without waiting' })), trustSwitch(account.userId, account.name)) : null) : null,
      record && record.user && settings ? pointsMeter(record.user.points, settings.ladder) : null,
      h('dl', { class: 'who-facts' }, h('dt', { text: 'Joined' }), h('dd', { text: day(account.createdAt) }), h('dt', { text: 'Reports' }), h('dd', { text: about || 'None' })),
      h('div', { class: 'who-past' }, h('h3', { text: 'Before' }), !record ? h('p', { class: 'muted', text: 'Loading' }) : past.length ? past.slice(0, 6).map(([at, kind, text, why, off]) => dots(kind, text, why, at, off)) : h('p', { class: 'muted', text: 'Nothing.' }),
        past.length > 6 ? link(`${past.length - 6} more`, playerHash(account.name, 'record')) : null),
      h('div', { class: 'who-acts' }, h('a', { class: 'btn', href: `#${playerHash(account.name)}`, title: 'Open the player (O)', dataset: { key: 'o' }, text: 'Open account' }), btn('Message', '', () => writeTo(account))),
    ];
  });
}

// A report about a game: the game, with its switch.
function renderGameSide(box, place) {
  const state = gameState(place);
  const all = data.reports.filter((report) => String(report.placeId) === place.placeId);
  paint(box, JSON.stringify(['game', place, state, all.length]), () => [
    h('div', { class: 'who-top' }, thumb(place, true), h('a', { class: 'who-name', href: `#games/${place.placeId}`, text: place.name }), h('span', { class: `state ${state.kind}`, text: state.text }),
      playersIn(place) ? h('span', { class: 'playing', text: `${playersIn(place)} playing` }) : null),
    h('dl', { class: 'who-facts' }, h('dt', { text: 'By' }), h('dd', {}, !place.creator ? 'Unknown' : accountByName(place.creator.name) ? link(place.creator.name, playerHash(place.creator.name), 'plain') : place.creator.name), h('dt', { text: 'Reports' }), h('dd', { text: all.length })),
    place.parentId ? null : h('label', { class: 'trust' }, 'Online', onlineSwitch(place)),
    h('div', { class: 'who-acts' }, h('a', { class: 'btn', href: `#games/${place.placeId}`, title: 'Open the game (O)', dataset: { key: 'o' }, text: 'Open game' })),
  ]);
}

// A message from the server's people into the player's inbox.
function writeTo(account) {
  const subject = h('input', { maxLength: 60, value: 'About your account', required: true });
  const text = h('textarea', { rows: 5, maxLength: 1000, required: true });
  openForm({
    title: `Message ${account.name}`, ok: 'Send',
    body: [h('label', { class: 'field' }, h('span', { text: 'Subject' }), subject), h('label', { class: 'field' }, h('span', { text: 'Message' }), text)],
    save: async () => {
      const result = await change('POST', '/api/manage/inbox/message', JSON.stringify({ userId: account.userId, subject: subject.value, text: text.value }));
      toast('Sent', 'good');
      return result;
    },
  });
}
