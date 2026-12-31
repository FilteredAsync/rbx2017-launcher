'use strict';

// Trades of limited items, and your own copies of them for sale
// (the server's lib/trades.js and lib/limiteds.js through /api/launcher).

const TRADE_KINDS = [['inbound', T('Inbound')], ['outbound', T('Outbound')], ['completed', T('Completed')], ['inactive', T('Inactive')], ['mine', T('Your Limiteds')]];
const TRADE_WORDS = { open: T('Pending'), accepted: T('Completed'), completed: T('Completed'), declined: T('Declined'), cancelled: T('Cancelled'), canceled: T('Cancelled'), expired: T('Expired'), invalid: T('Expired') };
const TRADE_MAX = 4; // items a side

definePage('trade', {
  tab: null,
  needsAccount: T('Sign up to trade limited items.'),
  show(root, params) {
    this.kind = params.kind || 'inbound';
    const nav = el('nav', 'side-menu');
    this.root = el('div', 'side-main');
    root.replaceChildren(el('h1', 'page-title', T('Trade')), add(el('div', 'side-layout'), nav, this.root));
    UI.sideMenu(nav, TRADE_KINDS.map(([key, label]) => [key, label, key === 'inbound' ? counts.trades : 0]), params.with ? null : this.kind, (key) => go('trade', { kind: key }));
    if (params.with) this.compose(String(params.with), params.name);
    else if (this.kind === 'mine') this.mine();
    else this.list();
  },

  tile(item, chosen, onClick) {
    const node = el(onClick ? 'button' : 'div', 'trade-item');
    if (onClick) { node.type = 'button'; node.setAttribute('aria-pressed', String(Boolean(chosen))); node.addEventListener('click', onClick); }
    return add(node, itemPicture({ kind: 'asset', id: item.assetId }), el('span', 'trade-item-name', item.name), el('span', 'text-secondary', `#${item.serial}${item.stock ? ` ${T('of {0}', item.stock)}` : ''}`), UI.priceNode(item.rap || 0));
  },
  worth: (items) => items.reduce((sum, item) => sum + (item.rap || 0), 0),
  side(title, offer) {
    return add(el('section', 'trade-side'), el('h3', null, title), add(el('div', 'trade-grid'), ...offer.items.map((item) => this.tile(item))),
      offer.robux ? add(el('p', 'trade-line'), el('span', null, T('ROBUX added')), UI.priceNode(offer.robux)) : null,
      add(el('p', 'trade-line total'), el('span', null, T('Value')), UI.priceNode(this.worth(offer.items) + (offer.robux || 0))));
  },

  async list() {
    const at = visit;
    this.root.replaceChildren(UI.loadingState());
    const got = await ask(api.economy('GET', `trades?kind=${this.kind}`));
    if (at !== visit) return;
    this.root.replaceChildren();
    if (!got.ok) { this.root.append(UI.emptyState(got.error)); return; }
    showCounts({ trades: got.data.inbound || 0 });
    const trades = got.data.trades || [];
    if (!got.data.membership) this.root.append(add(el('div', 'section-content need-club'), el('span', null, T('You need Builders Club to trade.')), button(T('Join'), 'btn-primary btn-sm', () => go('robux', { tab: 'club' }))));
    if (!trades.length) { this.root.append(UI.emptyState(this.kind === 'inbound' ? T('No trades waiting for you.') : T('Nothing here.'))); return; }
    const table = add(el('div', 'data-table trade-table'), add(el('div', 'data-row data-head'), ...[T('Date'), T('Partner'), T('Items'), T('Status')].map((text) => el('span', null, text))));
    for (const trade of trades) {
      const other = trade.mine === 'sent' ? trade.to : trade.from;
      const row = el('button', 'data-row');
      row.type = 'button';
      row.addEventListener('click', () => this.view(trade));
      table.append(add(row, el('span', null, UI.whenText(trade.updated)), add(el('span', 'person-cell'), UI.avatarPicture(other.userId, other.name), el('span', null, other.name)),
        el('span', null, T('{0} for {1}', trade.offer.items.length, trade.request.items.length)), el('span', null, TRADE_WORDS[trade.status] || trade.status)));
    }
    this.root.append(table);
  },

  view(trade) {
    const other = trade.mine === 'sent' ? trade.to : trade.from;
    const sent = trade.mine === 'sent';
    const actions = add(el('div', 'form-buttons'), button(T('Go Back'), 'btn-secondary', () => this.list()));
    if (trade.status === 'open' && !sent) {
      add(actions, button(T('Decline'), 'btn-secondary', () => this.answer(trade, 'decline')), button(T('Accept'), 'btn-green', async () => {
        if (await UI.confirmBox({ title: T('Accept Trade'), text: T('The items and ROBUX change hands right away.'), yes: T('Accept') })) this.answer(trade, 'accept');
      }));
    } else if (trade.status === 'open') actions.append(button(T('Cancel Trade'), 'btn-secondary', () => this.answer(trade, 'decline')));
    this.root.replaceChildren(add(el('section', 'section-content'), add(el('h2'), Lang.fill(T('Trade with {0}'), a(['profile', { id: String(other.userId) }], null, other.name))),
      el('p', 'text-secondary', `${TRADE_WORDS[trade.status] || trade.status}, ${UI.whenText(trade.created, true)}`),
      add(el('div', 'trade-sides'), this.side(T('You give'), sent ? trade.offer : trade.request), this.side(T('You get'), sent ? trade.request : trade.offer)),
      trade.offer.robux || trade.request.robux ? el('p', 'text-secondary', T('ROBUX in a trade arrive minus 30%.')) : null, actions));
    $('pages').scrollTop = 0;
  },
  async answer(trade, verb) {
    const at = visit;
    const result = await ask(api.economy('POST', `trades/${trade.id}/${verb}`, {}));
    if (!result.ok) { feedback(result.error); return; }
    setBalance(result.data.balance);
    refreshCounts();
    feedback(verb === 'accept' ? T('Trade completed.') : T('Trade closed.'), true);
    if (at === visit) this.view(result.data.trade);
  },

  async compose(userId, name) {
    const at = visit;
    this.root.replaceChildren(UI.loadingState());
    const [mine, theirs, who] = await Promise.all([ask(api.economy('GET', `limiteds/of/${me.account.userId}`)), ask(api.economy('GET', `limiteds/of/${userId}`)), name ? { ok: true, data: { name } } : ask(api.profile(userId))]);
    if (at !== visit) return;
    const bad = [mine, theirs, who].find((got) => !got.ok);
    if (bad) { this.root.replaceChildren(UI.emptyState(bad.error)); return; }
    const person = who.data;
    const sides = el('div', 'trade-sides');
    const parts = [[T('You give'), mine], [T('You get'), theirs]].map(([title, got]) => {
      const part = { items: got.data.items || [], picked: new Set(), robux: UI.input({ type: 'number', placeholder: '0', className: 'text-input' }) };
      const grid = el('div', 'trade-grid');
      const total = el('span');
      const draw = () => {
        const focused = [...grid.children].indexOf(document.activeElement);
        grid.replaceChildren(...(part.items.length ? part.items.map((item) => this.tile(item, part.picked.has(item.uaid), () => {
          if (part.picked.has(item.uaid)) part.picked.delete(item.uaid);
          else if (part.picked.size < TRADE_MAX) part.picked.add(item.uaid);
          else feedback(T('Up to {0} items a side.', TRADE_MAX));
          draw();
        })) : [el('p', 'text-secondary', T('No limited items.'))]));
        if (focused >= 0) grid.children[focused].focus({ preventScroll: true });
        total.textContent = `R$ ${number(this.worth(part.items.filter((item) => part.picked.has(item.uaid))) + (Number(part.robux.value) || 0))}`;
      };
      part.robux.min = '0';
      part.robux.addEventListener('input', draw);
      draw();
      sides.append(add(el('section', 'trade-side'), el('h3', null, title), grid, UI.field(T('Add ROBUX'), part.robux), add(el('p', 'trade-line total'), el('span', null, T('Value')), total)));
      return part;
    });
    const half = (part) => ({ uaids: [...part.picked], robux: Number(part.robux.value) || 0 });
    const send = button(T('Send Trade'), 'btn-green', async () => {
      send.disabled = true;
      const result = await ask(api.economy('POST', 'trades', { userId: Number(userId), offer: half(parts[0]), request: half(parts[1]) }));
      send.disabled = false;
      feedback(result.ok ? T('Trade sent to {0}.', person.name) : result.error, result.ok);
      if (result.ok && showing('trade')) go('trade', { kind: 'outbound' }, { replace: true });
    });
    this.root.replaceChildren(add(el('section', 'section-content'), add(el('h2'), Lang.fill(T('Trade with {0}'), a(['profile', { id: userId }], null, person.name))),
      el('p', 'text-secondary', T('Up to {0} items a side, and ROBUX up to half of their value.', TRADE_MAX)), sides,
      add(el('div', 'form-buttons'), button(T('Cancel'), 'btn-secondary', () => { if (!back()) go('trade'); }), send)));
  },

  // Your copies: once an item's stock here has sold out you can sell them.
  async mine() {
    const at = visit;
    this.root.replaceChildren(UI.loadingState());
    const got = await ask(api.economy('GET', `limiteds/of/${me.account.userId}`));
    if (at !== visit) return;
    const items = got.data.items || [];
    if (!items.length) {
      this.root.replaceChildren(UI.emptyState(got.ok ? T('You have no limited items.') : got.error, got.ok ? add(el('div', 'button-row'), button(T('Collectibles'), 'btn-secondary btn-sm', () => go('catalog', { category: 'collectibles' }))) : null));
      return;
    }
    this.root.replaceChildren(add(el('ul', 'stack-list'), ...items.map((item) => copyRow(item, () => { if (at === visit) this.mine(); },
      add(el('span', 'copy-name'), itemPicture({ kind: 'asset', id: item.assetId }, 'copy-picture'), a(['item', { id: String(item.assetId) }], null, item.name))))));
  },
});
