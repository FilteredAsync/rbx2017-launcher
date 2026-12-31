'use strict';

// Warnings and bans. The main process hears of them with its presence reports
// and tells the window ('moderation'); the window also asks now and then, and
// after a game refused you. A warning is a dialog to say yes to; a ban takes
// the whole window: what happened, until when, and how to appeal.

const MODERATION_MS = 5 * 60 * 1000;
let moderation = null; // the one showing

// "3 days", "5 hours": how long a ban was given for, or has left.
function banLength(ms) {
  const hours = Math.max(1, Math.round(ms / 3600000));
  return hours < 36 ? plural(hours, 'hour', 'hours') : plural(Math.round(hours / 24), 'day', 'days');
}
const banIsOver = (ban) => ban.active === false || Boolean(ban.until && Date.parse(ban.until) <= Date.now());

async function checkModeration() {
  if (!me || me.offline) return;
  const now = await api.currentAccount().catch(() => null);
  if (now && now.account && !now.offline) showModeration(now.moderation || null);
}

function showModeration(next) {
  const before = JSON.stringify(moderation);
  moderation = me ? next || null : null;
  if (JSON.stringify(moderation) === before) return;
  if (!moderation) {
    hideBan();
    if (warningDialog) warningDialog.close();
    return;
  }
  if (moderation.type === 'ban') drawBan();
  else warn();
}
api.onModeration(showModeration);
setInterval(checkModeration, MODERATION_MS);

function moderationFacts(ban) {
  const facts = el('dl', 'notice-facts');
  const fact = (name, value, className) => { if (value) facts.append(add(el('div'), el('dt', null, name), el('dd', className, value))); };
  fact(T('Reviewed'), UI.whenText(ban.at, true));
  fact(T('Reason'), ban.reason);
  fact(T('Moderator note'), ban.note);
  fact(T('Offending item'), ban.text, 'notice-item');
  if (ban.type === 'ban') {
    fact(T('Ends'), !ban.until ? T('Never') : banIsOver(ban) ? UI.dayText(ban.until, 'long') : T('{0} ({1} left)', UI.dayText(ban.until, 'long'), banLength(Date.parse(ban.until) - Date.now())));
  }
  return facts;
}

// "I will follow the rules", then the button that says so to the server.
function agreement(label) {
  const line = UI.checkLine(T('I will follow the rules'), false);
  const yes = button(label, 'btn-green', async () => {
    yes.disabled = true;
    const done = await ask(api.acknowledge());
    if (!done.ok) { yes.disabled = false; feedback(done.error); return; }
    showModeration(done.data.moderation || null);
    if (!moderation) redraw();
  });
  yes.disabled = true;
  line.box.addEventListener('change', () => { yes.disabled = !line.box.checked; });
  return { line, yes };
}

// --- a warning --------------------------------------------------------------------------------

let warningDialog = null;
function warn() {
  hideBan();
  const { line, yes } = agreement(T('Continue'));
  const about = moderation;
  const appeal = el('div');
  if (about.appeal) appeal.append(appealBox(about));
  else if (about.canAppeal) appeal.append(textButton(T('Appeal this warning'), () => { appeal.replaceChildren(appealBox(about)); appeal.querySelector('textarea').focus(); }));
  warningDialog = UI.openDialog({
    title: T('Warning'),
    className: 'wide',
    locked: true,
    body: add(el('div'), el('p', null, T('Something on your account broke the rules, {0}.', me.account.name)), moderationFacts(about), line, appeal),
    buttons: [yes],
    focus: line.box,
    onClose: () => { warningDialog = null; },
  });
}

// --- a ban ----------------------------------------------------------------------------------------

function hideBan() {
  $('ban').classList.add('hidden');
  $('ban').replaceChildren();
}

function drawBan() {
  UI.closeDialog();
  UI.closePopover();
  const ban = moderation;
  const over = banIsOver(ban);
  const card = add(el('section', 'section-content notice'),
    el('h1', null, ban.until ? T('Banned for {0}', banLength(Date.parse(ban.until) - Date.parse(ban.at))) : T('Banned')),
    el('p', null, T('Your account broke the rules, {0}.', me.account.name)), moderationFacts(ban));
  if (over) {
    const { line, yes } = agreement(T('Reactivate My Account'));
    add(card, line, yes);
  }
  const brand = add(el('div', 'brand'), el('span', 'brand-logo'), el('span', 'brand-name', 'Radon'));
  $('ban').replaceChildren(add(el('div', 'notice-page'), brand, card, appealBox(ban), add(el('p', 'notice-out'), button(T('Log Out'), 'btn-secondary btn-sm', () => signOut()))));
  $('ban').classList.remove('hidden');
  const first = focusables($('ban'))[0];
  if (first) first.focus({ preventScroll: true });
}

const APPEAL_WORDS = { open: T('Waiting for an answer'), accepted: T('Accepted'), denied: T('Denied') };
function appealBox(ban) {
  const box = add(el('section', `form notice-appeal${ban.type === 'ban' ? ' section-content' : ''}`), el('h2', null, T('Appeal')));
  const past = ban.appeal;
  if (past) {
    add(box, add(el('div', 'appeal-head'), el('b', null, APPEAL_WORDS[past.status] || past.status), el('span', 'text-secondary', UI.whenText(past.at, true))),
      el('p', 'about-text', past.text), past.answer ? add(el('blockquote', 'appeal-answer'), el('b', null, T('Answer')), el('p', 'about-text', past.answer)) : null);
  }
  if (ban.canAppeal) {
    const text = UI.input({ rows: 5, max: 1000 });
    const send = button(T('Send Appeal'), 'btn-primary', async () => {
      if (text.value.trim().length < 10) { feedback(T('Write a little more first.')); text.focus(); return; }
      send.disabled = true;
      const sent = await ask(api.appeal({ id: ban.id, text: text.value }));
      send.disabled = false;
      if (!sent.ok) { feedback(sent.error); return; }
      feedback(T('Appeal sent.'), true);
      if (sent.data.moderation) showModeration(sent.data.moderation);
      else checkModeration();
    });
    add(box, UI.field(T('Why should this change?'), text), add(el('div', 'form-buttons'), send));
  }
  if (ban.discord) box.append(add(el('p', 'appeal-discord'), button(T('Appeal on Discord'), 'btn-secondary btn-sm', () => ask(api.openPage(ban.discord)).then((opened) => { if (!opened.ok) feedback(opened.error); }))));
  return box;
}
