'use strict';

// Robux (#robux[/7|30|90]): what players hold, what was made and spent, and
// how much each way to earn gives (lib/robux.js). An amount is saved when it
// is changed.

const money = { days: 30, data: null, error: null, asked: 0 };
const rs = (value) => `R$ ${number(value)}`;

// Each way to earn: its name in the ledger, and its amounts in a sentence.
const EARN_WAYS = [
  ['start', 'New account', ['R$', 'start']],
  ['daily', 'Visiting', ['R$', 'daily', 'a day']],
  ['streak', '7 days in a row', ['R$', 'streak']],
  ['play', 'Playing', ['R$', 'playAmount', 'every', 'playEvery', 'min, up to R$', 'playDailyMax', 'a day']],
  ['badge', 'Badges', ['R$', 'badge', 'each, in the same limit as playing']],
  ['friend', 'With a friend', ['R$', 'friend', 'a day after', 'friendMinutes', 'min']],
  ['visits', 'Players in their game', ['R$', 'visitAmount', 'every', 'visitEvery', 'min, a day up to R$', 'visitPlayerMax', 'per player and R$', 'visitDailyMax', 'in all']],
  ['invite', 'Inviting someone', ['R$', 'invite', 'to both after', 'inviteMinutes', 'min on', 'inviteDays', 'days,', 'inviteMax', 'a month']],
  ['store', 'Xbox store', ['R$', 'storeDaily', 'a day, 0 is off']],
  ['club', 'Builders Club', []],
  ['admin', 'From admins', []],
];
const CLUBS = [['BC', 'Builders Club'], ['TBC', 'Turbo'], ['OBC', 'Outrageous']];

async function loadMoney() {
  const asked = ++money.asked;
  try {
    const result = await getJson(`/api/manage/robux?days=${money.days}`);
    if (asked !== money.asked) return;
    Object.assign(money, { data: result, error: null });
  } catch (error) {
    if (asked !== money.asked) return;
    money.error = error.message;
  }
  renderMoney();
}

async function saveMoney(changes) {
  const saved = await act(() => change('POST', '/api/manage/robux', JSON.stringify({ rules: changes })), 'Saving', 'Saved');
  if (saved) money.data.rules = saved.rules;
  $('money-body').dataset.sig = '';
  renderMoney();
}

function amountInput(key, label) {
  const { rules, defaults } = money.data;
  return h('input', { type: 'number', min: 0, step: 1, value: rules[key], class: rules[key] === defaults[key] ? 'amount' : 'amount changed', 'aria-label': `${label}: ${key}`, title: `Default ${number(defaults[key])}`,
    onchange: (event) => saveMoney({ [key]: event.target.value === '' ? null : Number(event.target.value) }) });
}
const sentence = (parts, label) => h('div', { class: 'amount-line' }, parts.map((part) => (part in money.data.rules ? amountInput(part, label) : h('span', { text: part }))));

function renderMoney() {
  for (const button of document.querySelectorAll('#money-days button')) button.classList.toggle('active', Number(button.dataset.days) === money.days);
  const body = $('money-body');
  if (!money.data) { body.replaceChildren(h('p', { class: 'empty', text: money.error || 'Loading' })); return; }
  const { days, held, holders, rules, defaults, since } = money.data;
  const made = {};
  for (const day of days) for (const [kind, amount] of Object.entries(day.made)) made[kind] = (made[kind] || 0) + amount;
  const total = Object.values(made).reduce((sum, amount) => sum + amount, 0);
  const spent = days.reduce((sum, day) => sum + day.spent, 0);
  const tile = (label, value, note) => h('div', {}, h('span', { class: 'strip-label', text: label }), h('div', { class: 'strip-value', text: value }), h('div', { class: 'strip-note', text: note || '' }));
  const changed = Object.keys(defaults).filter((key) => rules[key] !== defaults[key]);
  const ways = EARN_WAYS.filter(([kind, , parts]) => parts.length || made[kind]);
  if (!paint(body, JSON.stringify([money.data, money.days]), () => [
    h('div', { class: 'strip' }, tile('Players hold', rs(held), plural(holders, 'account')), tile('Made', rs(total)), tile('Spent', rs(spent), 'Refunds and sales taken off'),
      tile('Change', `${total - spent < 0 ? '-' : '+'}${rs(Math.abs(total - spent))}`)),
    h('div', { class: 'card' },
      h('div', { class: 'an-chart-head' }, h('span', { class: 'line-key', text: 'Made' }), h('span', { class: 'line-key before', text: 'Spent' }), h('span', { class: 'grow' }),
        since && since > days[0].day ? h('span', { class: 'muted', text: `Counted since ${since}` }) : null),
      h('div', { class: 'chart', id: 'money-chart' })),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table money-ways' },
      h('thead', {}, h('tr', {}, h('th', { text: 'Way to earn' }), h('th', { text: 'Gives' }), h('th', { class: 'num', text: 'Made' }))),
      h('tbody', {}, ways.map(([kind, label, parts]) => h('tr', {}, h('td', { text: label }), h('td', {}, parts.length ? sentence(parts, label) : null), h('td', { class: 'num', text: made[kind] ? rs(made[kind]) : '' })))))),
    h('h2', { class: 'money-head', text: 'Builders Club' }),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table money-ways' },
      h('thead', {}, h('tr', {}, h('th', { text: 'Club' }), h('th', { text: '30 days cost' }), h('th', { text: 'Gives a day' }), h('th', { class: 'num', text: 'Back in 30 days' }))),
      h('tbody', {}, CLUBS.map(([key, label]) => {
        const back = rules[`${key}Daily`] * 30;
        return h('tr', {}, h('td', { text: label }), h('td', {}, sentence(['R$', `${key}Price`], label)), h('td', {}, sentence(['R$', `${key}Daily`], label)),
          h('td', { class: `num${back > rules[`${key}Price`] ? ' bad' : ''}`, text: rs(back) }));
      })))),
    changed.length ? h('div', { class: 'money-reset' }, btn('Use the defaults', 'quiet', async () => {
      if (await ask('Go back to the default amounts?', `${plural(changed.length, 'amount')} will change.`, 'Use the defaults')) saveMoney(Object.fromEntries(changed.map((key) => [key, null])));
    })) : null,
  ])) return;
  const points = days.map((day) => ({ t: Date.parse(`${day.day}T12:00:00`), v: Object.values(day.made).reduce((sum, amount) => sum + amount, 0) }));
  const dayText = (t) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
  timeChart($('money-chart'), {
    points, before: days.map((day) => Math.max(0, day.spent)), name: 'Robux made', unit: (value) => `${rs(value)} made`, height: 220,
    time: (t) => new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }), tick: dayText,
    extra: (i) => [h('div', { class: 'tip-before', text: `${rs(Math.max(0, days[i].spent))} spent` })],
  });
}

views.robux = {
  title: 'Robux',
  show(args) {
    money.days = [7, 30, 90].includes(Number(args[0])) ? Number(args[0]) : 30;
    renderMoney();
    loadMoney();
  },
};
document.addEventListener('DOMContentLoaded', () => {
  for (const button of document.querySelectorAll('#money-days button')) button.addEventListener('click', () => { location.hash = `#robux/${button.dataset.days}`; });
});
