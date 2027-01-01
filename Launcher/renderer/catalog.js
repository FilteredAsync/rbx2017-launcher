'use strict';

// Items: their cards and pictures, buying one, the catalog (2017's: a tree of
// categories, filters, sorts and pages), an item's page, and inventories.
// The avatar page and trades use the cards and the purchase dialog too.

const thumbOf = (item, size) => (item.kind === 'bundle'
  ? `${UI.NET}bundle-thumbnail/image?bundleId=${encodeURIComponent(item.id)}&width=${size}&height=${size}`
  : `${UI.NET}asset-thumbnail/image?assetId=${encodeURIComponent(item.id)}&width=${size}&height=${size}`);

function itemPicture(item, className) {
  const img = el('img');
  img.alt = '';
  img.loading = 'lazy';
  img.decoding = 'async';
  img.addEventListener('error', () => img.remove());
  const box = add(el('span', className || 'item-card-thumb'), img);
  UI.whenSized(box, (pixels) => { img.src = thumbOf(item, UI.sizeFrom([150, 250, 420], pixels)); });
  return box;
}

// What buying a card's item means: the item, or the package a body part is from.
function purchaseOf(item) {
  if (item.kind === 'bundle') return { kind: 'bundle', id: item.id, price: item.price, name: item.name, from: item.creator };
  if (item.packageId) return { kind: 'bundle', id: item.packageId, price: item.packagePrice, name: item.packageName || T('its package'), from: item.creator };
  return { kind: 'asset', id: item.id, price: item.price, name: item.name || T('Item {0}', item.id), from: item.creator };
}

// Packages and body parts (sold in their package) have no page of their own.
const hasItemPage = (item) => item.kind !== 'bundle' && !item.packageId;

function openItem(item) {
  if (hasItemPage(item)) { go('item', { id: String(item.id) }); return; }
  const buying = purchaseOf(item);
  UI.openDialog({ title: item.name || buying.name, body: add(el('div', 'buy-box'), itemPicture(buying, 'buy-picture'), UI.priceNode(buying.price)), buttons: [button(T('Close'), 'btn-secondary', UI.closeDialog)] });
}

// A 2017 catalog card: the picture (Limited on it), the name, who made it or
// how many are left, and the price.
function itemCard(item) {
  const main = hasItemPage(item) ? a(() => openItem(item)) : el('div');
  const thumb = itemPicture(item);
  if (item.limited) thumb.append(el('span', 'item-tag', T('Limited')));
  const name = el('div', 'item-card-name', item.name || T('Item {0}', item.id));
  name.title = item.name || '';
  const card = add(el('div', 'item-card'), add(main, thumb, name));
  const stock = item.limitedInfo;
  if (stock && stock.from === 'stock' && stock.remaining > 0) card.append(el('div', 'item-card-label', T('Remaining: {0}', number(stock.remaining))));
  else if (item.creator) card.append(add(el('div', 'item-card-label'), Lang.fill(T('By {0}'), a(item.creatorId ? ['profile', { id: String(item.creatorId) }] : ['catalog', { category: 'all', creator: item.creator, era: 'any' }], null, item.creator))));
  else if (item.typeName) card.append(el('div', 'item-card-label', item.typeName));
  const buying = purchaseOf(item);
  let price = null;
  if (item.owned === true && !item.limited) card.append(el('div', 'item-owned', T('Owned')));
  else if (item.price !== undefined || item.packageId) { price = UI.priceNode(buying.price); card.append(price); }
  if (item.packageId) card.title = T('{0} (from {1})', item.name || '', buying.name);
  if (me && item.owned === false && buying.price !== null && buying.price !== undefined && !hasItemPage(item)) {
    const buy = button(buying.price === 0 ? T('Get') : T('Buy'), 'btn-buy btn-xs', async () => {
      if (!await buyItem(buying)) return;
      item.owned = true;
      if (price) price.replaceWith(el('div', 'item-owned', T('Owned')));
      buy.remove();
    });
    card.append(buy);
  }
  return card;
}

// The purchase dialog -> true when bought. buying: { kind, id, price, name, from }
// quiet: no "Purchase Completed" afterwards (the avatar page puts it on).
async function buyItem(buying, quiet) {
  if (!me) { openSignIn('signup'); return false; }
  const free = buying.price === 0;
  const balance = robux ? robux.balance : null;
  if (!free && balance !== null && balance < buying.price) {
    UI.openDialog({
      title: T('Not Enough ROBUX'),
      body: add(el('p'), Lang.fill(T('You need {0} more to buy this.'), UI.priceNode(buying.price - balance, 'inline'))),
      buttons: [button(T('Get ROBUX'), 'btn-green', () => { UI.closeDialog(); go('robux', { tab: 'robux' }); }), button(T('Cancel'), 'btn-secondary', UI.closeDialog)],
    });
    return false;
  }
  const name = el('b', null, buying.name);
  const cost = free ? null : UI.priceNode(buying.price, 'inline');
  const words = add(el('p', 'buy-words'), buying.from
    ? Lang.fill(free ? T('Get {0} from {1} for free?') : T('Would you like to buy {0} from {1} for {2}?'), name, buying.from, cost)
    : Lang.fill(free ? T('Get {0} for free?') : T('Would you like to buy {0} for {2}?'), name, null, cost));
  const yes = await UI.confirmBox({
    title: free ? T('Get Item') : T('Buy Item'),
    body: add(el('div', 'buy-box'), words, itemPicture(buying, 'buy-picture'), buying.note ? el('p', 'text-secondary', buying.note) : null),
    yes: free ? T('Get Now') : T('Buy Now'),
    foot: free || balance === null ? null : el('p', 'modal-foot', T('Your balance after this will be R$ {0}.', number(balance - buying.price))),
  });
  if (!yes) return false;
  const result = await ask(api.buy({ kind: buying.kind, id: buying.id, price: buying.price }));
  if (!result.ok) { feedback(result.error); return false; }
  setBalance(result.data && result.data.balance);
  if (quiet) return true;
  await new Promise((resolve) => {
    UI.openDialog({
      title: free ? T('You Got It') : T('Purchase Completed'),
      body: add(el('div', 'buy-box'), add(el('p', 'buy-words'), Lang.fill(T('You own {0} now.'), el('b', null, buying.name))), itemPicture(buying, 'buy-picture')),
      buttons: [button(T('Wear It'), 'btn-primary', () => { UI.closeDialog(); go('avatar'); editor.wearBought(buying); }), button(T('Continue'), 'btn-secondary', UI.closeDialog)],
      onClose: resolve,
    });
  });
  return true;
}

// --- the catalog ---------------------------------------------------------------------------------
// Answers come from the server's /api/catalog/search, the website's own.

const CATALOG = [
  ['all', T('All Categories'), [['all', T('All Categories')]]],
  ['featured', T('Featured'), [['all', T('All Featured Items')], ['accessories', T('Featured Accessories')], ['faces', T('Featured Faces')], ['gear', T('Featured Gear')], ['packages', T('Featured Packages')]]],
  ['collectibles', T('Collectibles'), [['all', T('All Collectibles')], ['accessories', T('Collectible Accessories')], ['faces', T('Collectible Faces')], ['gear', T('Collectible Gear')]]],
  ['clothing', T('Clothing'), [['all', T('All Clothing')], ['shirts', T('Shirts')], ['tshirts', T('T-Shirts')], ['pants', T('Pants')], ['packages', T('Packages')]]],
  ['bodyparts', T('Body Parts'), [['all', T('All Body Parts')], ['heads', T('Heads')], ['faces', T('Faces')], ['packages', T('Packages')]]],
  ['gear', T('Gear'), [['all', T('All Gear')], ['building', T('Building')], ['explosive', T('Explosive')], ['melee', T('Melee')], ['musical', T('Musical')], ['navigation', T('Navigation')], ['powerup', T('Power Up')], ['ranged', T('Ranged')], ['social', T('Social')], ['transport', T('Transport')]]],
  ['accessories', T('Accessories'), [['all', T('All Accessories')], ['hats', T('Hats')], ['hair', T('Hair')], ['face', T('Face')], ['neck', T('Neck')], ['shoulder', T('Shoulder')], ['front', T('Front')], ['back', T('Back')], ['waist', T('Waist')]]],
];
const CATALOG_SORTS = [['relevance', T('Relevance')], ['favorited', T('Most Favorited')], ['bestselling', T('Bestselling')], ['updated', T('Recently Updated')], ['price-asc', T('Price (Low to High)')], ['price-desc', T('Price (High to Low)')]];
// An item's place in the tree, by asset type (the item page's crumbs).
const TYPE_PLACE = {
  8: ['accessories', 'hats'], 41: ['accessories', 'hair'], 42: ['accessories', 'face'], 43: ['accessories', 'neck'], 44: ['accessories', 'shoulder'],
  45: ['accessories', 'front'], 46: ['accessories', 'back'], 47: ['accessories', 'waist'], 17: ['bodyparts', 'heads'], 18: ['bodyparts', 'faces'],
  11: ['clothing', 'shirts'], 2: ['clothing', 'tshirts'], 12: ['clothing', 'pants'], 19: ['gear', 'all'], 32: ['bodyparts', 'packages'],
};
const CATALOG_START = { category: 'featured', sub: 'all', keyword: '', creator: '', min: '', max: '', free: false, sort: '', era: 'classic', unavailable: false, page: 1 };

const catalogCategory = (key) => CATALOG.find((entry) => entry[0] === key);
const catalogSubName = (category, sub) => ((catalogCategory(category)[2].find((pair) => pair[0] === sub)) || [])[1] || '';

definePage('catalog', {
  left: null,
  async show(root, params) {
    const wanted = Object.assign({}, CATALOG_START, !params.category && (params.keyword || params.creator) ? { category: 'all' } : null, params);
    this.wanted = wanted;
    if (!root.querySelector('.catalog-content')) this.frame(root);
    this.search.value = wanted.keyword;
    this.where.value = wanted.category;
    this.sort.value = wanted.sort || (wanted.keyword ? 'relevance' : 'favorited');
    this.featured.classList.toggle('hidden', !(wanted.category === 'featured' && wanted.sub === 'all' && !wanted.keyword && wanted.page === 1));
    this.tree();
    this.filters();
    this.crumbs();
    await this.load();
  },
  change(patch) { go('catalog', Object.assign({}, this.wanted, { page: 1 }, patch)); },

  frame(root) {
    this.search = UI.input({ type: 'search', max: 50, placeholder: T('Search'), label: T('Search the catalog'), autocomplete: 'off' });
    this.where = UI.select(CATALOG.map((entry) => [entry[0], entry[1]]), 'all', T('Category'));
    this.where.className = '';
    const find = iconButton('search', T('Search'), '');
    find.type = 'submit';
    const form = add(el('form', 'catalog-search'), this.search, this.where, find);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const category = this.where.value === 'featured' ? 'all' : this.where.value;
      this.change({ keyword: this.search.value.replace(/\s+/g, ' ').trim().slice(0, 50), category, sub: category === this.wanted.category ? this.wanted.sub : 'all', sort: '' });
    });
    this.sort = UI.select(CATALOG_SORTS, 'favorited', T('Sort'), (value) => this.change({ sort: value }));
    this.cats = el('ul', 'cat-menu');
    this.filterBox = el('div', 'filters');
    this.count = el('div', 'num-results');
    this.crumbList = el('ul', 'crumbs');
    this.featured = add(el('h2', 'hidden'), Lang.fill(T('Featured Items on {0}'), el('b', { translate: 'no' }, 'Radon')));
    this.grid = el('div', 'item-cards');
    this.pages = el('div');
    root.replaceChildren(
      add(el('div', 'page-head'), el('h1', null, T('Catalog')), form, me ? button(T('Get ROBUX'), 'btn-green btn-sm', () => go('robux', { tab: 'robux' })) : null),
      add(el('div', 'catalog-content'),
        add(el('aside', 'search-options'), el('h2', null, T('Category')), this.cats, el('h2', null, T('Filters')), this.filterBox),
        add(el('div', 'catalog-results'), add(el('div', 'breadcrumbs'), this.count, this.crumbList, add(el('div', 'sort-menu'), this.sort)), this.featured, this.grid, this.pages)));
  },

  tree() {
    const { wanted } = this;
    this.cats.replaceChildren(...CATALOG.map(([key, label, entries]) => {
      const link = a(() => this.change({ category: key, sub: 'all' }), null, key === 'all' ? T('View All Items') : label);
      mark(link, wanted.category === key);
      const head = add(el('div', 'cat-head'), link);
      const item = add(el('li'), head);
      if (entries.length < 2) return item;
      const open = wanted.category === key;
      const subs = add(el('ul', `cat-subs${open ? '' : ' hidden'}`), ...entries.map(([sub, name]) => {
        const subLink = a(() => this.change({ category: key, sub }), null, name);
        mark(subLink, open && wanted.sub === sub);
        return add(el('li'), subLink);
      }));
      const plus = button(open ? '−' : '+', '', () => {
        const opening = subs.classList.contains('hidden');
        subs.classList.toggle('hidden', !opening);
        plus.textContent = opening ? '−' : '+';
      });
      plus.className = 'cat-toggle';
      plus.setAttribute('aria-label', T('Show or hide {0}', label));
      head.append(plus);
      return add(item, subs);
    }));
  },

  filters() {
    const { wanted } = this;
    const radios = (name, options, value, pick) => add(el('ul', 'filter-list'), ...options.map(([key, label, more]) => {
      const radio = el('input');
      radio.type = 'radio';
      radio.name = name;
      radio.checked = key === value;
      radio.addEventListener('change', () => { if (radio.checked) pick(key); });
      return add(el('li'), add(el('label'), radio, label), more);
    }));
    const byEnter = (box, then) => box.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); then(); } });

    const fromRoblox = /^roblox$/i.test(wanted.creator);
    const creator = UI.input({ max: 20, placeholder: T('Username'), label: T('Creator name'), value: fromRoblox ? '' : wanted.creator });
    const pickCreator = () => { const name = creator.value.trim().replace(/[^A-Za-z0-9_ ]/g, ''); if (name) this.change({ creator: name, era: 'any' }); };
    byEnter(creator, pickCreator);

    const min = UI.input({ type: 'number', placeholder: T('Min'), label: T('Lowest price'), value: wanted.min });
    const max = UI.input({ type: 'number', placeholder: T('Max'), label: T('Highest price'), value: wanted.max });
    const price = (box) => (/^\d{1,8}$/.test(box.value) ? box.value : '');
    const pickPrice = () => this.change({ min: price(min), max: price(max), free: false });
    for (const box of [min, max]) { box.min = '0'; byEnter(box, pickPrice); }

    this.filterBox.replaceChildren(
      el('div', 'filter-label', T('Creator')),
      radios('creator', [['', T('All Creators')], ['roblox', 'Roblox'], ['custom', '', add(el('div', 'filter-inline'), creator, button(T('Go'), 'btn-secondary btn-xs', pickCreator))]], !wanted.creator ? '' : fromRoblox ? 'roblox' : 'custom',
        (value) => { if (value === 'custom') creator.focus(); else this.change({ creator: value === 'roblox' ? 'Roblox' : '' }); }),
      el('div', 'filter-label', T('Price')),
      radios('price', [['any', T('Any Price')], ['free', T('Free')], ['range', 'R$', add(el('div', 'filter-inline'), min, el('span', 'to', 'to'), max, button(T('Go'), 'btn-secondary btn-xs', pickPrice))]], wanted.free ? 'free' : wanted.min || wanted.max ? 'range' : 'any',
        (value) => { if (value === 'range') min.focus(); else this.change({ free: value === 'free', min: '', max: '' }); }),
      el('div', 'filter-label', T('Made')),
      // Only clothes are made here.
      radios('era', [['classic', T('Before 2018')], ['any', T('Any year')], ['here', T('On Radon')]], wanted.era,
        (value) => this.change(Object.assign({ era: value }, value === 'here' && !['all', 'clothing'].includes(wanted.category) ? { category: 'clothing', sub: 'all' } : null))),
      el('div', 'filter-label', T('Unavailable Items')),
      radios('unavailable', [['hide', T('Hide')], ['show', T('Show')]], wanted.unavailable ? 'show' : 'hide', (value) => this.change({ unavailable: value === 'show' })));
  },

  crumbs() {
    const { wanted } = this;
    const crumb = (text, patch, filter) => {
      const node = el('button', filter ? 'crumb-filter' : null, text);
      node.type = 'button';
      if (filter) node.title = T('Remove this filter');
      node.addEventListener('click', () => this.change(patch));
      return add(el('li'), node);
    };
    const range = wanted.min && wanted.max ? `R$ ${number(wanted.min)} - ${number(wanted.max)}` : wanted.min ? T('R$ {0} and up', number(wanted.min)) : T('R$ {0} and below', number(wanted.max));
    this.crumbList.replaceChildren(...[
      crumb(catalogCategory(wanted.category)[1], { sub: 'all' }),
      wanted.sub !== 'all' ? crumb(catalogSubName(wanted.category, wanted.sub), {}) : null,
      wanted.creator ? crumb(wanted.creator, { creator: '' }, true) : null,
      wanted.free ? crumb(T('Free'), { free: false }, true) : wanted.min || wanted.max ? crumb(range, { min: '', max: '' }, true) : null,
      wanted.era !== 'classic' ? crumb(wanted.era === 'here' ? T('Made on Radon') : T('Any year'), { era: 'classic' }, true) : null,
      wanted.unavailable ? crumb(T('Unavailable shown'), { unavailable: false }, true) : null,
      wanted.keyword ? crumb(`“${wanted.keyword}”`, { keyword: '', sort: '' }, true) : null,
    ].filter(Boolean));
  },

  async load() {
    const at = visit;
    this.grid.classList.add('loading');
    if (!this.grid.firstChild) this.grid.append(UI.loadingState());
    const { wanted } = this;
    const got = await ask(api.browseCatalog(wanted));
    if (at !== visit) return;
    this.grid.classList.remove('loading');
    this.grid.replaceChildren();
    this.count.replaceChildren();
    this.pages.replaceChildren();
    if (!got.ok) { this.grid.append(UI.emptyState(got.error)); return; }
    const { items = [], total = 0, page = 1, pages: last = 1, perPage = items.length } = got.data;
    this.grid.append(...items.map(itemCard));
    if (!items.length) { this.grid.append(UI.emptyState(wanted.keyword ? T('No items found.') : T('Nothing here yet.'))); return; }
    const first = (page - 1) * perPage + 1;
    add(this.count, el('span', null, `${number(first)} - ${number(first + items.length - 1)}`), el('span', null, T('of {0}', plural(total, 'result', 'results'))));
    if (last > 1) this.pages.append(UI.pager(page, last, (to) => go('catalog', Object.assign({}, wanted, { page: to }))));
  },
});

// --- an item's page: picture left, name, the grey labels, Buy on the right ----------------------------

definePage('item', {
  tab: 'catalog',
  left: null,
  async show(root, { id }) {
    const at = visit;
    root.replaceChildren(UI.loadingState());
    const got = await ask(api.itemInfo(id));
    if (at !== visit) return;
    if (!got.ok) { root.replaceChildren(UI.emptyState(got.error)); return; }
    this.draw(root, got.data);
  },
  draw(root, item) {
    root.replaceChildren();
    const place = TYPE_PLACE[item.typeId];
    if (place) {
      root.append(add(el('ul', 'crumbs item-crumbs'), ...[[T('Catalog'), {}], [catalogCategory(place[0])[1], { category: place[0] }], place[1] !== 'all' ? [catalogSubName(place[0], place[1]), { category: place[0], sub: place[1] }] : null]
        .filter(Boolean).map(([label, params]) => add(el('li'), a(['catalog', params], null, label)))));
    }
    const picture = itemPicture({ kind: 'asset', id: item.id }, 'item-picture');
    if (item.limited) picture.append(el('span', 'item-tag', T('Limited')));
    const stock = item.limitedInfo;
    const action = el('div', 'item-action');
    const said = (text) => action.append(el('span', 'item-owned', text));
    if (item.owned && !item.limited) add(action, button(T('Wear It'), 'btn-secondary btn-lg', () => { go('avatar'); editor.wearBought({ kind: 'asset', id: item.id }); }), el('span', 'item-owned', T('You own this item')));
    else if (item.limited && !item.classic) said(T('Only limiteds made before 2018 are sold here.'));
    else if (item.price !== null && item.price !== undefined) {
      action.append(button(item.price === 0 ? T('Get') : T('Buy'), 'btn-green btn-lg', async () => {
        if (await buyItem({ kind: 'asset', id: item.id, price: item.price, name: item.name, from: item.creator }) && showing('item')) redraw();
      }));
    } else if (item.limited) said(me ? T('Nobody is selling one right now.') : T('Not for sale right now.'));

    const facts = el('dl', 'item-facts');
    const fact = (name, value, className) => {
      if (value === null || value === undefined || value === '') return;
      facts.append(add(el('div'), el('dt', null, name), add(el('dd', className), value)));
    };
    if (item.limited && item.classic && stock) {
      fact(T('Left here'), stock.remaining > 0 ? T('{0} of {1}', number(stock.remaining), number(stock.stock)) : T('Sold out'));
      fact(T('Average price'), stock.rap ? UI.priceNode(stock.rap) : null);
    }
    fact(T('Type'), item.typeName);
    fact(T('Created'), item.created && UI.dayText(item.created));
    fact(T('Updated'), item.updated && UI.dayText(item.updated));
    fact(T('Description'), item.description, 'item-description about-text');
    const info = add(el('div', 'item-info'), el('h1', null, item.name), add(el('p', 'item-by'), Lang.fill(T('By {0}'), a(item.creatorId ? ['profile', { id: String(item.creatorId) }] : ['catalog', { category: 'all', creator: item.creator, era: 'any' }], null, item.creator))),
      add(el('div', 'item-buy'), add(el('dl', 'item-facts'), add(el('div'), el('dt', null, item.limited ? T('Best Price') : T('Price')), add(el('dd'), UI.priceNode(item.price)))), action), facts);
    // Made by a player here: the report is about them, with the item in it.
    if (me && item.creatorId && item.creatorId !== Number(me.account.userId)) {
      info.append(add(el('div', 'report-line'), textButton(T('Report'), () => reportPlayer({ userId: item.creatorId, name: item.name, about: `${item.typeName} ${item.id}, "${item.name}"` }), 'report-link')));
    }
    root.append(add(el('section', 'section-content item-page'), picture, info));
    if (item.limited && item.classic) this.resellers(root.appendChild(el('section', 'section')), item);
    this.moreFrom(root.appendChild(el('section', 'section')), item);
  },

  // A limited's sellers and your own copies (lib/limiteds.js on the server).
  async resellers(section, item) {
    const at = visit;
    const got = await ask(api.economy('GET', `limiteds/item/${item.id}`));
    if (at !== visit || !got.ok) return;
    const { listings = [], owned = [] } = got.data;
    if (owned.length) {
      const list = el('ul', 'stack-list');
      for (const copy of owned) list.append(copyRow(copy, () => redraw()));
      add(section, el('h2', null, T('Your Copies')), list);
    }
    section.append(el('h2', null, T('Resellers')));
    if (!listings.length) { section.append(UI.emptyState(T('Nobody is selling one right now.'))); return; }
    section.append(add(el('ul', 'stack-list'), ...listings.map((listing) => add(el('li', 'seller-row'), UI.avatarPicture(listing.seller.userId, listing.seller.name),
      add(el('span', 'seller-name'), a(['profile', { id: String(listing.seller.userId) }], null, listing.seller.name), el('span', 'text-secondary', T('Serial #{0}', listing.serial))), UI.priceNode(listing.price)))));
  },

  async moreFrom(section, item) {
    const at = visit;
    const wanted = { category: 'all', creator: item.creator, era: item.creatorId ? 'here' : 'any', sort: 'favorited' };
    const got = await ask(api.browseCatalog(wanted));
    const others = (got.data.items || []).filter((other) => String(other.id) !== String(item.id)).slice(0, 7);
    if (at !== visit || !others.length) return;
    add(section, UI.sectionHead(T('More from {0}', item.creator), ['catalog', wanted]), add(el('div', 'item-cards one-row'), ...others.map(itemCard)));
  },
});

// One of your copies of a limited: its price, on or off sale. Also on Trade.
function copyRow(copy, done, name) {
  const price = UI.input({ type: 'number', placeholder: T('Price'), label: T('Price'), value: copy.listed || '', className: 'text-input short' });
  price.min = '1';
  const sell = async (value) => {
    const result = await ask(api.economy('POST', `limiteds/${copy.uaid}/sell`, { price: value }));
    feedback(!result.ok ? result.error : value ? T('On sale for R$ {0}. You get 70%.', number(value)) : T('Taken off sale.'), result.ok);
    if (result.ok) done();
  };
  return add(el('li', 'seller-row'), name || null, el('b', null, `#${copy.serial}`), el('span', 'text-secondary grow', copy.listed ? T('On sale') : T('Not on sale')), price,
    button(copy.listed ? T('Change') : T('Sell'), 'btn-secondary btn-sm', () => { if (Number(price.value) > 0) sell(Number(price.value)); else price.focus(); }), copy.listed ? button(T('Take Off Sale'), 'btn-secondary btn-sm', () => sell(null)) : null);
}

// --- what someone owns ----------------------------------------------------------------------------------

const INVENTORY = [
  ['hats', T('Hats')], ['hair', T('Hair')], ['faces', T('Faces')], ['heads', T('Heads')], ['shirts', T('Shirts')], ['pants', T('Pants')],
  ['tshirts', T('T-Shirts')], ['packages', T('Packages')], ['face', T('Face Accessories')], ['neck', T('Neck')], ['shoulder', T('Shoulder')],
  ['front', T('Front')], ['back', T('Back')], ['waist', T('Waist')], ['torsos', T('Torsos')], ['rightarms', T('Right Arms')],
  ['leftarms', T('Left Arms')], ['rightlegs', T('Right Legs')], ['leftlegs', T('Left Legs')], ['gear', T('Gear')],
];

definePage('inventory', {
  tab: null,
  async show(root, { id, name, category = 'hats' }) {
    if (!id && !me) { accountNeeded(root, T('Sign up to own items.')); return; }
    const at = visit;
    const nav = el('nav', 'side-menu');
    const grid = add(el('div', 'item-cards'), UI.loadingState());
    root.replaceChildren(el('h1', 'page-title', id && !(me && id === String(me.account.userId)) ? T('{0}’s Inventory', name || T('Player')) : T('My Inventory')), add(el('div', 'side-layout'), nav, add(el('div', 'side-main'), grid)));
    UI.sideMenu(nav, INVENTORY, category, (key) => go('inventory', Object.assign({}, current.params, { category: key }), { replace: true }));
    const got = await ask(api.inventory({ userId: id || me.account.userId, category }));
    if (at !== visit) return;
    const items = got.data.items || [];
    grid.replaceChildren(...(items.length ? items.map(itemCard) : [UI.emptyState(got.ok ? T('Nothing here yet.') : got.error)]));
  },
});
