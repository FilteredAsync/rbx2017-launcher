'use strict';

// ROBUX: what you have and how to earn more, where it went, and Builders Club.
// (earnList, today's ways to earn, is in games.js: Home shows it too.)

function historyTable(list) {
  if (!list.length) return UI.emptyState(T('Nothing yet.'));
  return add(el('div', 'data-table money-table'), add(el('div', 'data-row data-head'), el('span', null, T('Date')), el('span', null, T('Description')), el('span', null, T('Amount'))),
    ...list.map((entry) => add(el('div', 'data-row'), el('span', null, UI.whenText(entry.at)), el('span', null, T.server(entry.reason)),
      el('span', `amount ${entry.amount < 0 ? 'out' : 'in'}`, `${entry.amount < 0 ? '-' : '+'}${number(Math.abs(entry.amount))}`))));
}

// Invite people: the link to send, and how far each one is.
function inviteSection(data) {
  const { earn = {}, invites = [] } = data;
  if (!earn.invite) return null;
  const link = `${SITE}/signup?by=${encodeURIComponent(me.account.name)}`;
  const box = UI.input({ value: link, label: T('Your invite link') });
  box.readOnly = true;
  box.className = 'text-input';
  const copy = button(T('Copy'), 'btn-secondary', async () => { const copied = await ask(api.copy(link)); feedback(copied.ok ? T('Copied.') : copied.error, copied.ok); });
  const hours = earn.inviteMinutes % 60 === 0 ? plural(earn.inviteMinutes / 60, 'hour', 'hours') : T('{0} minutes', earn.inviteMinutes);
  const content = add(el('div', 'section-content'), el('p', null, T('You both get R$ {0} once they have played {1} on {2}.', number(earn.invite), hours, plural(earn.inviteDays, 'day', 'days'))), add(el('div', 'invite-link'), box, copy));
  if (invites.length) {
    const list = el('ul', 'earn-list invite-list');
    for (const one of invites) {
      list.append(add(el('li', one.done ? 'done' : null), a(['profile', { id: String(one.userId) }], 'text-link', one.name),
        add(el('span', 'earn-state'), one.done ? icon('check') : null, one.done ? T('Done') : T('{0} of {1} min, day {2} of {3}', number(Math.min(one.minutes, earn.inviteMinutes)), number(earn.inviteMinutes), Math.min(one.days, earn.inviteDays), earn.inviteDays))));
    }
    content.append(list);
  }
  return add(el('section', 'section'), el('h2', null, T('Invite a friend')), content);
}

definePage('robux', {
  left: null,
  needsAccount: T('Sign up to earn ROBUX.'),
  async show(root, { tab = 'robux' }) {
    const at = visit;
    const tabs = UI.pageTabs([['robux', T('Earn ROBUX')], ['transactions', T('Transactions')], ['club', T('Builders Club')]], (key) => {
      if (drawn.has(key)) return;
      drawn.add(key);
      this[key](tabs.panels[key]);
    });
    const drawn = new Set();
    root.replaceChildren(add(el('div', 'page-head'), el('h1', null, 'ROBUX')), tabs.bar, ...Object.values(tabs.panels));
    this.money = ask(api.robux());
    tabs.select(tab);
    const got = await this.money;
    if (at !== visit || !got.ok || !got.data) return;
    showRobux(Object.assign({ userId: me.account.userId }, got.data));
  },

  async robux(panel) {
    panel.append(UI.loadingState());
    const got = await this.money;
    if (!got.ok || !got.data) { panel.replaceChildren(UI.emptyState(got.error || T('Your server doesn’t have ROBUX yet.'))); return; }
    const { data } = got;
    const to = (tab) => () => go('robux', { tab }, { replace: true });
    const side = add(el('div', 'robux-side'), add(el('div', 'robux-card'), UI.rbxBadge('white'), el('b', null, number(data.balance)), el('span', null, T('My ROBUX')),
      el('p', null, T('Spend it on items for your avatar and on special abilities in games.'))), a(to('transactions'), 'robux-more', T('My transactions')));
    const main = add(el('div', 'robux-main'), add(el('section', 'section'), el('h2', null, T('Every Day')), earnList(data, true)), inviteSection(data),
      add(el('section', 'section club-ad'), el('h2', null, T('Builders Club')), add(el('div', 'section-content'), el('p', null, T('Members get ROBUX every day, trade limiteds and join more groups.')), button(T('Join Builders Club'), 'btn-green', to('club')))),
      add(el('section', 'section'), UI.sectionHead(T('Recent'), to('transactions')), historyTable((data.history || []).slice(0, 8))));
    panel.replaceChildren(add(el('div', 'robux-page'), side, main));
  },

  async transactions(panel) {
    const nav = el('nav', 'side-menu');
    const main = add(el('div', 'side-main'), UI.loadingState());
    panel.append(add(el('div', 'side-layout'), nav, main));
    const got = await this.money;
    const history = (got.data && got.data.history) || [];
    const draw = (kind) => {
      UI.sideMenu(nav, [['all', T('All')], ['in', T('Received')], ['out', T('Spent')]], kind, draw);
      main.replaceChildren(got.ok ? historyTable(history.filter((entry) => kind === 'all' || (kind === 'in') === (entry.amount > 0))) : UI.emptyState(got.error));
    };
    draw('all');
  },

  // What each club gives, beside what everybody has.
  async club(panel) {
    if (!panel.firstChild) panel.append(UI.loadingState());
    const got = await ask(api.economy('GET', 'membership'));
    if (!got.ok) { panel.replaceChildren(UI.emptyState(got.error)); return; }
    const { data } = got;
    panel.replaceChildren();
    if (data.tier) {
      const renew = UI.checkLine(T('Renew every 30 days with ROBUX'), data.autoRenew);
      renew.box.addEventListener('change', async () => {
        const result = await ask(api.economy('POST', 'membership/renew', { on: renew.box.checked }));
        feedback(!result.ok ? result.error : renew.box.checked ? T('It renews by itself while you have the ROBUX.') : T('It ends when the time runs out.'), result.ok);
        if (!result.ok) renew.box.checked = !renew.box.checked;
      });
      panel.append(add(el('section', 'section-content club-mine'), UI.bcTag(data.tier), add(el('div'), el('b', null, data.name), el('div', 'text-secondary', T('Until {0}', UI.dayText(data.until)))), renew));
    }
    const { tiers } = data;
    const table = el('div', 'club-table section-content');
    // free: what everybody has.
    const row = (className, name, free, values) => table.append(add(el('div', `club-row${className}`), el('span', 'club-label', name), add(el('span', `club-cell${data.tier ? '' : ' current'}`), free),
      ...values.map((value, i) => add(el('span', `club-cell${tiers[i].key === data.tier ? ' current' : ''}`), value))));
    const head = (key, words, hat) => add(el('span', `club-name club-${key}`), add(el('b'), icon(hat)), el('span', null, words));
    const SHORT = { BC: T('Classic'), TBC: T('Turbo'), OBC: T('Outrageous') };
    row(' club-head', '', head('free', T('Free'), 'bc'), tiers.map((tier) => head(tier.key.toLowerCase(), SHORT[tier.key] || tier.name, tier.key.toLowerCase())));
    row('', T('Daily ROBUX'), T('No'), tiers.map((tier) => UI.priceNode(tier.daily, 'inline')));
    if (data.groups) row('', T('Join Groups'), number(data.groups.none), tiers.map((tier) => number(data.groups[tier.key])));
    for (const perk of [T('Trade System'), T('Badge on your profile')]) row('', perk, T('No'), tiers.map(() => icon('check')));
    row(' club-buy', tiers[0] ? T('{0} Days', tiers[0].days) : '', '', tiers.map((tier) => add(el('span', 'club-price'), UI.priceNode(tier.price, 'inline'),
      button(data.tier === tier.key ? T('Add 30 Days') : T('Buy'), `${data.tier === tier.key ? 'btn-secondary' : 'btn-green'} btn-sm`, () => this.join(tier, data, panel)))));
    panel.append(table);
  },
  async join(tier, data, panel) {
    if (data.balance < tier.price) { feedback(T('You need R$ {0} more for {1}.', number(tier.price - data.balance), tier.name)); return; }
    if (!await UI.confirmBox({ title: tier.name, yes: T('Buy Now'), body: add(el('p'), Lang.fill(T('{0} days for {1}?', tier.days), UI.priceNode(tier.price, 'inline'))), foot: el('p', 'modal-foot', T('Your balance after this will be R$ {0}.', number(data.balance - tier.price))) })) return;
    const result = await ask(api.economy('POST', 'membership/buy', { tier: tier.key }));
    if (!result.ok) { feedback(result.error); return; }
    feedback(T('Welcome to {0}!', result.data.name), true);
    setBalance(result.data.balance);
    this.club(panel);
  },
});
