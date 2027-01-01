'use strict';

// The Android app's catalog, inventory and account pages: the More tab opens
// these as web pages on m.<domain> (lib/mobile.js). Plain HTML and forms (no
// script), with the app's own session cookie. Buying works as in the launcher
// and on the website (lib/catalog.js through launcher.shop).
//
//   GET  catalog/?category=&Keyword=&cursor=   items of a category, or a search
//   GET  catalog/<id>[/<name>]                 an item's page
//   POST catalog/buy                           kind, id, price, back -> back to that page
//   GET  users/<id>/inventory?category=        what a player owns (All first)
//   GET  users/inventory                       yours (the app's link for guests)
//   GET  my/account                            settings: change the password
//   POST my/account/password                   current, password, again

const accounts = require('./accounts');
const robux = require('./robux');
const mobileIds = require('./mobileids');
const look = require('./mobilelook');

const { escapeHtml, escapeOwn, number } = look;

module.exports = function mobileShop({ page, send, launcher, q, redirect, sameSite, form, backTo }) {
  const priceHtml = (price) => (price === null || price === undefined
    ? '<span class="price off">Off Sale</span>'
    : `<span class="price">${price === 0 ? 'Free' : look.robux(price)}</span>`);
  const picture = (item) => (item.kind === 'bundle'
    ? `/bundle-thumbnail/image?bundleId=${encodeURIComponent(item.id)}&amp;width=420&amp;height=420`
    : `/asset-thumbnail/image?assetId=${encodeURIComponent(item.id)}&amp;width=420&amp;height=420`);

  // What a card's button buys: the item, or the package a body part comes in.
  function purchaseOf(item) {
    if (item.kind === 'bundle') return { kind: 'bundle', id: item.id, price: item.price, name: item.name };
    if (item.packageId) return { kind: 'bundle', id: item.packageId, price: item.packagePrice, name: item.packageName || 'its package' };
    return { kind: 'asset', id: item.id, price: item.price, name: item.name };
  }

  function buyForm(buying, back, size = 'xs') {
    if (buying.price === null || buying.price === undefined) return '';
    return `<form method="post" action="/catalog/buy"><input type="hidden" name="kind" value="${buying.kind}">`
      + `<input type="hidden" name="id" value="${escapeHtml(buying.id)}"><input type="hidden" name="price" value="${buying.price}">`
      + `<input type="hidden" name="back" value="${escapeHtml(back)}"><button class="b green ${size}">${buying.price === 0 ? 'Get' : 'Buy'}</button></form>`;
  }

  function card(item, who, back) {
    const buying = purchaseOf(item);
    const link = item.kind === 'asset' && !item.packageId ? `/catalog/${encodeURIComponent(item.id)}` : null;
    const inner = `<span class="pic fit"><img src="${picture(item)}" alt="" loading="lazy"></span><span class="n">${escapeHtml(item.name || `Item ${item.id}`)}</span>`
      + (item.owned === true ? '<span class="owned">Owned</span>' : (item.price !== undefined || item.packageId ? priceHtml(buying.price) : ''));
    if (link) return `<a class="thing" href="${link}">${inner}</a>`;
    return `<div class="thing">${inner}${who && item.owned === false ? buyForm(buying, back) : ''}</div>`;
  }

  const categoryTabs = (list, current, hrefFor) => look.tabs(list.map((entry) => ({ key: entry.key, label: entry.label, href: hrefFor(entry.key) })), current);

  async function catalogPage(ctx) {
    const who = accounts.fromRequest(ctx.req);
    const categories = launcher.shop.categories();
    const keyword = q(ctx, 'Keyword').trim().slice(0, 50);
    const category = categories.some((entry) => entry.key === q(ctx, 'category')) ? q(ctx, 'category') : 'hats';
    const cursor = q(ctx, 'cursor').slice(0, 500);
    const result = await launcher.shop.search(category, keyword, cursor, who);
    const search = keyword ? `&Keyword=${encodeURIComponent(keyword)}` : '';
    const back = `/catalog/?category=${category}${search}`;
    let body = `<h1>Catalog</h1>${look.note(ctx)}${look.search('/catalog/', 'Search', keyword, { name: 'Keyword', hidden: `<input type="hidden" name="category" value="${category}">` })}`
      + categoryTabs(categories, category, (key) => `/catalog/?category=${key}${search}`);
    if (result.error) body += look.empty(escapeOwn(result.error));
    else if (!result.items.length) body += look.empty(keyword ? 'Nothing found.' : 'Nothing here right now.');
    else {
      body += `<div class="grid">${result.items.map((item) => card(item, who, back)).join('')}</div>`;
      if (result.nextCursor) body += `<p class="after"><a class="b grey" style="display:block" href="${escapeHtml(back)}&amp;cursor=${encodeURIComponent(result.nextCursor)}">See More</a></p>`;
    }
    if (!who) body += '<p class="sub after">Sign in to the app to buy items.</p>';
    page(ctx, 'Catalog', body);
  }

  async function itemPage(ctx, match) {
    const who = accounts.fromRequest(ctx.req);
    // The avatar editor's "View details" may name an item by its stand-in.
    const info = await launcher.shop.itemInfo(mobileIds.real(match[1]), who);
    if (!info || !info.typeName) return page(ctx, 'Catalog', look.empty(`${info ? 'This is not a catalog item.' : 'Could not look this item up. Try again in a minute.'}<br><br><a href="/catalog/">Catalog</a>`));
    const owned = who ? launcher.shop.owns(who.userId, info.id) : false;
    const price = info.limited ? null : info.price;
    let buy = '';
    if (owned) buy = '<p class="owned after">You own this item</p>';
    else if (!who) buy = '<p class="sub after">Sign in to the app to buy items.</p>';
    else if (info.limited) buy = '<p class="sub after">Limited items can\'t be bought yet.</p>';
    else if (price !== null) buy = `<div class="after">${buyForm({ kind: 'asset', id: info.id, price }, `/catalog/${info.id}`, 'wide')}</div><p class="sub after">You have R$ ${number(robux.balance(who.userId))}.</p>`;
    return page(ctx, info.name, `${look.note(ctx)}<div class="card"><span class="pic fit" style="padding-top:75%;border:0"><img src="/asset-thumbnail/image?assetId=${encodeURIComponent(info.id)}&amp;width=420&amp;height=420" alt=""></span>`
      + `<h1 style="margin-bottom:0">${escapeHtml(info.name)}</h1><p class="by">By ${escapeHtml(info.creator)}</p>${owned ? '' : `<div style="font-size:21px">${priceHtml(price)}</div>`}${buy}</div>`
      + `<div class="card"><p class="sub">Type</p><p>${escapeOwn(info.typeName)}</p>${info.description ? `<p class="sub after">Description</p><p class="text">${escapeHtml(info.description)}</p>` : ''}</div>`);
  }

  async function buy(ctx) {
    if (!sameSite(ctx)) return send(ctx, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Buy from the app.');
    const fields = await form(ctx);
    const backField = fields.get('back') || '/catalog/';
    const back = /^\/catalog\/[A-Za-z0-9/?=&%._-]*$/.test(backField) ? backField : '/catalog/';
    const who = accounts.fromRequest(ctx.req);
    if (!who) return redirect(ctx, backTo(back, 'Sign in to the app to buy items.'));
    const priceText = fields.get('price');
    const result = await launcher.shop.buy(who, {
      kind: fields.get('kind') === 'bundle' ? 'bundle' : 'asset',
      id: String(fields.get('id') || ''),
      price: priceText === null || priceText === '' ? null : Number(priceText),
    });
    if (result.error) return redirect(ctx, backTo(back, result.error));
    return redirect(ctx, backTo(back, result.already ? 'You already own it.' : 'Bought! Wear it from the Avatar tab.', true));
  }

  async function inventoryPage(ctx, match) {
    const owner = accounts.byUserId(match[1]);
    if (!owner) return page(ctx, 'Inventory', look.empty('No such player.'));
    const categories = [{ key: 'all', label: 'All' }].concat(launcher.shop.categories(), [{ key: 'gear', label: 'Gear' }]);
    const category = categories.some((entry) => entry.key === q(ctx, 'category')) ? q(ctx, 'category') : 'all';
    const who = accounts.fromRequest(ctx.req);
    const items = await launcher.shop.inventory(owner.userId, category, who);
    return page(ctx, 'Inventory', `<h1>${who && who.userId === owner.userId ? 'My Inventory' : `${escapeHtml(owner.name)}’s Inventory`}</h1>`
      + categoryTabs(categories, category, (key) => `/users/${owner.userId}/inventory?category=${key}`)
      + (items.length ? `<div class="grid">${items.map((item) => card(item, null, '')).join('')}</div>` : look.empty('Nothing here yet.')));
  }

  // More > Inventory opens users/inventory when the app has no user ID (guests).
  function ownInventory(ctx) {
    const who = accounts.fromRequest(ctx.req);
    if (who) return redirect(ctx, `/users/${who.userId}/inventory`);
    return page(ctx, 'Inventory', look.empty('Guests don\'t have an inventory. Sign up to get one.'));
  }

  function accountPage(ctx) {
    const who = accounts.fromRequest(ctx.req);
    if (!who) return page(ctx, 'Settings', look.empty('Sign in to the app first.'));
    return page(ctx, 'Settings', `<h1>My Settings</h1>${look.note(ctx)}${look.head('Account Info')}<div class="card">Username: <b>${escapeHtml(who.name)}</b></div>`
      + `${look.head('Change Password')}<form class="form card" method="post" action="/my/account/password">`
      + '<label>Current password<input type="password" name="current" autocomplete="current-password" maxlength="200"></label>'
      + `<label>New password (at least ${accounts.MIN_PASSWORD} characters)<input type="password" name="password" autocomplete="new-password" maxlength="200"></label>`
      + '<label>New password again<input type="password" name="again" autocomplete="new-password" maxlength="200"></label>'
      + '<button class="b">Change Password</button></form>');
  }

  async function changePassword(ctx) {
    if (!sameSite(ctx)) return send(ctx, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Change it from the app.');
    const fields = await form(ctx);
    const back = (text, ok) => redirect(ctx, backTo('/my/account', text, ok));
    if ((fields.get('password') || '') !== (fields.get('again') || '')) return back('The new passwords don\'t match.');
    const result = accounts.changePassword(accounts.cookieToken(ctx.req.headers.cookie), fields.get('current'), fields.get('password'), ctx.remote);
    if (result.error) return back(result.error);
    return back('Password changed. You were signed out everywhere else.', true);
  }

  const methodIs = (method, handler) => (ctx, match) => (ctx.method === method ? handler(ctx, match) : send(ctx, 405, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Method Not Allowed'));

  return {
    pageRoutes: [
      [/^catalog\/?$/i, methodIs('GET', catalogPage)],
      [/^catalog\/buy\/?$/i, methodIs('POST', buy)],
      [/^catalog\/(\d{1,15})(?:\/[^/]*)?\/?$/i, methodIs('GET', itemPage)],
      [/^users\/(\d{1,15})\/inventory\/?$/i, methodIs('GET', inventoryPage)],
      [/^users\/inventory\/?$/i, methodIs('GET', ownInventory)],
      [/^my\/account\/?$/i, methodIs('GET', accountPage)],
      [/^my\/account\/password\/?$/i, methodIs('POST', changePassword)],
    ],
  };
};
