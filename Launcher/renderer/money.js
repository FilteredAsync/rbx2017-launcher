'use strict';

// R$: what you have and how to earn more, where it went, and Builders Club.
// (earnList, today's ways to earn, is in games.js: Home shows it too.)

function historyTable(list) {
  if (!list.length) return UI.emptyState('Nothing yet.');
  return add(el('div', 'data-table money-table'), add(el('div', 'data-row data-head'), el('span', null, 'Date'), el('span', null, 'Description'), el('span', null, 'Amount')),
    ...list.map((entry) => add(el('div', 'data-row'), el('span', null, UI.whenText(entry.at)), el('span', null, entry.reason),
      el('span', `amount ${entry.amount < 0 ? 'out' : 'in'}`, `${entry.amount < 0 ? '-' : '+'}${number(Math.abs(entry.amount))}`))));
}

// Invite people: the link to send, and how far each one is.
function inviteSection(data) {
  const { earn = {}, invites = [] } = data;
  if (!earn.invite) return null;
  const link = `${SITE}/signup?by=${encodeURIComponent(me.account.name)}`;
  const box = UI.input({ value: link, label: 'Your invite link' });
  box.readOnly = true;
  box.className = 'text-input';
  const copy = button('Copy', 'btn-secondary', async () => { const copied = await ask(api.copy(link)); feedback(copied.ok ? 'Copied.' : copied.error, copied.ok); });
  const hours = earn.inviteMinutes % 60 === 0 ? plural(earn.inviteMinutes / 60, 'hour', 'hours') : `${earn.inviteMinutes} minutes`;
  const content = add(el('div', 'section-content'), el('p', null, `You both get R$ ${number(earn.invite)} once they have played ${hours} on ${plural(earn.inviteDays, 'day', 'days')}.`), add(el('div', 'invite-link'), box, copy));
  if (invites.length) {
    const list = el('ul', 'earn-list invite-list');
    for (const one of invites) {
      list.append(add(el('li', one.done ? 'done' : null), a(['profile', { id: String(one.userId) }], 'text-link', one.name),
        add(el('span', 'earn-state'), one.done ? icon('check') : null, one.done ? 'Done' : `${number(Math.min(one.minutes, earn.inviteMinutes))} of ${number(earn.inviteMinutes)} min, day ${Math.min(one.days, earn.inviteDays)} of ${earn.inviteDays}`)));
    }
    content.append(list);
  }
  return add(el('section', 'section'), el('h2', null, 'Invite a friend'), content);
}

definePage('robux', {
  left: null,
  needsAccount: 'Sign up to earn R$.',
  async show(root, { tab = 'robux' }) {
    const at = visit;
    const tabs = UI.pageTabs([['robux', 'R$'], ['transactions', 'Transactions'], ['club', 'Builders Club']], (key) => {
      if (drawn.has(key)) return;
      drawn.add(key);
      this[key](tabs.panels[key]);
    });
    const drawn = new Set();
    const balance = add(el('div', 'robux-now'), el('span', null, 'My balance'), UI.priceNode(robux ? robux.balance : 0, 'big'));
    balance.classList.toggle('hidden', !robux);
    root.replaceChildren(add(el('div', 'page-head'), el('h1', null, 'R$'), balance), tabs.bar, ...Object.values(tabs.panels));
    this.money = ask(api.robux());
    tabs.select(tab);
    const got = await this.money;
    if (at !== visit || !got.ok || !got.data) return;
    showRobux(Object.assign({ userId: me.account.userId }, got.data));
    balance.lastChild.replaceWith(UI.priceNode(got.data.balance, 'big'));
    balance.classList.remove('hidden');
  },

  async robux(panel) {
    panel.append(UI.loadingState());
    const got = await this.money;
    if (!got.ok || !got.data) { panel.replaceChildren(UI.emptyState(got.error || 'Your server doesn’t have R$ yet.')); return; }
    const all = () => go('robux', { tab: 'transactions' }, { replace: true });
    panel.replaceChildren(add(el('div', 'halves'), add(el('section', 'section'), el('h2', null, 'Earn R$'), add(el('div', 'section-content'), earnList(got.data))),
      add(el('div'), inviteSection(got.data), add(el('section', 'section club-ad'), el('h2', null, 'Get more every day'), add(el('div', 'section-content'), el('p', null, 'Builders Club members get R$ every day, trade limiteds and join more groups.'), button('See Builders Club', 'btn-primary', () => go('robux', { tab: 'club' }, { replace: true })))))),
    UI.sectionHead('Recent', all), historyTable((got.data.history || []).slice(0, 8)));
  },

  async transactions(panel) {
    const nav = el('nav', 'side-menu');
    const main = add(el('div', 'side-main'), UI.loadingState());
    panel.append(add(el('div', 'side-layout'), nav, main));
    const got = await this.money;
    const history = (got.data && got.data.history) || [];
    const draw = (kind) => {
      UI.sideMenu(nav, [['all', 'All'], ['in', 'Received'], ['out', 'Spent']], kind, draw);
      main.replaceChildren(got.ok ? historyTable(history.filter((entry) => kind === 'all' || (kind === 'in') === (entry.amount > 0))) : UI.emptyState(got.error));
    };
    draw('all');
  },

  // Three columns of what each club gives.
  async club(panel) {
    if (!panel.firstChild) panel.append(UI.loadingState());
    const got = await ask(api.economy('GET', 'membership'));
    if (!got.ok) { panel.replaceChildren(UI.emptyState(got.error)); return; }
    const { data } = got;
    panel.replaceChildren();
    if (data.tier) {
      const renew = UI.checkLine('Renew every 30 days with R$', data.autoRenew);
      renew.box.addEventListener('change', async () => {
        const result = await ask(api.economy('POST', 'membership/renew', { on: renew.box.checked }));
        feedback(!result.ok ? result.error : renew.box.checked ? 'It renews by itself while you have the R$.' : 'It ends when the time runs out.', result.ok);
        if (!result.ok) renew.box.checked = !renew.box.checked;
      });
      panel.append(add(el('section', 'section-content club-mine'), UI.bcTag(data.tier), add(el('div'), el('b', null, data.name), el('div', 'text-secondary', `Until ${UI.dayText(data.until)}`)), renew));
    }
    const { tiers } = data;
    const table = el('div', 'club-table section-content');
    const row = (className, name, values) => table.append(add(el('div', `club-row${className}`), el('span', 'club-label', name),
      ...values.map((value, i) => add(el('span', `club-cell${tiers[i].key === data.tier ? ' current' : ''}`), value))));
    row(' club-head', '', tiers.map((tier) => add(el('span', `club-name club-${tier.key.toLowerCase()}`), el('b', null, tier.key), el('span', null, tier.name))));
    row('', 'Daily R$', tiers.map((tier) => UI.priceNode(tier.daily, 'inline')));
    for (const perk of ['Trade limiteds', 'Join more groups']) row('', perk, tiers.map(() => icon('check')));
    row(' club-buy', tiers[0] ? `${tiers[0].days} days` : '', tiers.map((tier) => add(el('span', 'club-price'), UI.priceNode(tier.price, 'inline'),
      button(data.tier === tier.key ? 'Add 30 Days' : 'Join', `${data.tier === tier.key ? 'btn-secondary' : 'btn-green'} btn-sm`, () => this.join(tier, data, panel)))));
    panel.append(table);
  },
  async join(tier, data, panel) {
    if (data.balance < tier.price) { feedback(`You need R$ ${number(tier.price - data.balance)} more for ${tier.name}.`); return; }
    if (!await UI.confirmBox({ title: tier.name, yes: 'Buy Now', body: add(el('p'), `${tier.days} days for `, UI.priceNode(tier.price, 'inline'), '?'), foot: el('p', 'modal-foot', `Your balance after this will be R$ ${number(data.balance - tier.price)}.`) })) return;
    const result = await ask(api.economy('POST', 'membership/buy', { tier: tier.key }));
    if (!result.ok) { feedback(result.error); return; }
    feedback(`Welcome to ${result.data.name}!`, true);
    setBalance(result.data.balance);
    this.club(panel);
  },
});
