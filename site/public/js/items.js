// Avatar items on every page that shows them (catalog, item pages,
// inventories, profiles, the avatar page, trades): their cards, their
// pictures and buying one. The result is Rbx.items.
(function () {
  'use strict';
  var R = window.Rbx;
  var el = R.el, add = R.add, a = R.a, button = R.button, number = R.number;

  var CATEGORIES = [
    ['hats', T('Hats')], ['hair', T('Hair')], ['faces', T('Faces')], ['heads', T('Heads')], ['shirts', T('Shirts')], ['pants', T('Pants')],
    ['tshirts', T('T-Shirts')], ['packages', T('Packages')], ['face', T('Face Accessories')], ['neck', T('Neck')], ['shoulder', T('Shoulder')],
    ['front', T('Front')], ['back', T('Back')], ['waist', T('Waist')], ['torsos', T('Torsos')], ['rightarms', T('Right Arms')],
    ['leftarms', T('Left Arms')], ['rightlegs', T('Right Legs')], ['leftlegs', T('Left Legs')], ['gear', T('Gear')],
  ];

  function pictureUrl(item, pixels) {
    var size = R.sizeFrom([150, 250, 420], pixels);
    return '/api/' + (item.kind === 'bundle' ? 'bundle' : 'asset') + '-thumb/' + encodeURIComponent(item.id) + (size === 420 ? '' : '/' + size);
  }

  function picture(item, className) {
    var box = el('span', className || 'item-card-thumb');
    var img = el('img');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    R.whenSized(box, function (pixels) { img.src = pictureUrl(item, pixels); });
    img.addEventListener('error', function () { img.remove(); });
    box.appendChild(img);
    return box;
  }

  // Packages and body parts (sold in their package) are bought from their card.
  function pageUrl(item) {
    return item.kind === 'bundle' || item.packageId ? null : '/catalog/' + item.id + '/' + R.slug(item.name);
  }

  // What a card's Buy button buys: the item, or the package a body part comes in.
  function purchaseOf(item) {
    if (item.kind === 'bundle') return { kind: 'bundle', id: item.id, price: item.price, name: item.name, from: item.creator };
    if (item.packageId) return { kind: 'bundle', id: item.packageId, price: item.packagePrice, name: item.packageName || T('its package'), from: item.creator };
    return { kind: 'asset', id: item.id, price: item.price, name: item.name, from: item.creator };
  }

  // To the avatar page with something you own: js/avatar.js puts it on.
  function wearLink(item, className) {
    var link = a('/my/avatar', className, T('Wear It'));
    link.addEventListener('click', function () { try { sessionStorage.setItem('rbx2017.wear', item.id); } catch (error) { /* it opens all the same */ } });
    return link;
  }

  // Roblox's makers; those here have a profile.
  function creatorUrl(name) { return '/catalog?category=all&creator=' + encodeURIComponent(name) + '&era=any'; }

  // A 2017 catalog card: the picture (Limited on it), the name, who made it,
  // how many are left, and the price at the foot. tag: "li" in a list.
  function card(item, signedIn, tag) {
    var link = pageUrl(item);
    var node = el(tag || 'div', 'item-card');
    var main = link ? a(link) : el('div');
    var thumb = picture(item);
    if (item.limited) thumb.appendChild(el('span', 'item-tag', T('Limited')));
    var name = el('div', 'item-card-name', item.name || T('Item {0}', item.id));
    name.title = item.name || '';
    add(main, thumb, name);
    node.appendChild(main);
    var stock = item.limitedInfo;
    if (item.creator) {
      node.appendChild(add(el('div', 'item-card-by'), Lang.fill(T('By {0}'), a(item.creatorId ? R.profileUrl(item.creatorId) : creatorUrl(item.creator), null, item.creator))));
    } else if (item.typeName) {
      node.appendChild(el('div', 'item-card-by', item.typeName));
    }
    if (stock && stock.from === 'stock' && stock.remaining > 0) node.appendChild(el('div', 'item-card-label', T('Remaining: {0}', number(stock.remaining))));
    var buying = purchaseOf(item);
    var priceEl = null;
    var foot = el('div', 'item-card-foot');
    if (item.owned === true && !item.limited) foot.appendChild(el('div', 'item-owned', T('Owned')));
    else if (item.price !== undefined || item.packageId) priceEl = foot.appendChild(R.priceNode(buying.price));
    if (item.packageId) node.title = T('{0} (from {1})', item.name || '', buying.name);
    if (signedIn && (item.owned === false || item.limited) && buying.price !== null && buying.price !== undefined && !link) {
      var buyButton = button(buying.price === 0 ? T('Get') : T('Buy'), 'btn-buy btn-xs', function () {
        buy(buying).then(function (bought) {
          if (!bought) return;
          item.owned = true;
          if (priceEl) priceEl.replaceWith(el('div', 'item-owned', T('Owned')));
          buyButton.remove();
        });
      });
      foot.appendChild(buyButton);
    }
    if (foot.firstChild) node.appendChild(foot);
    return node;
  }

  // The purchase dialog -> Promise of true when bought.
  // buying: {kind, id, price, name, from?}
  function buy(buying) {
    return R.loadMe().then(function (me) {
      if (!me || !me.account) { location.href = R.loginUrl(); return false; }
      var free = buying.price === 0;
      var balance = me.robux ? me.robux.balance : null;
      if (!free && balance !== null && balance < buying.price) {
        R.openDialog({
          title: T('Not Enough ROBUX'),
          body: add(el('p'), Lang.fill(T('You need {0} more to buy this.'), R.priceNode(buying.price - balance, 'inline'))),
          buttons: [a('/robux', 'btn btn-green', T('Get ROBUX')), button(T('Cancel'), 'btn-secondary', R.closeDialog)],
        });
        return false;
      }
      var words = add(el('p', 'buy-words'), Lang.fill(buying.from ? (free ? T('Get {0} from {1} for free?') : T('Would you like to buy {0} from {1} for {2}?')) : free ? T('Get {0} for free?') : T('Would you like to buy {0} for {2}?'),
        el('b', null, buying.name), buying.from, free ? null : R.priceNode(buying.price, 'inline')));
      return R.confirmBox({
        title: free ? T('Get Item') : T('Buy Item'),
        body: add(el('div', 'buy-box'), words, picture(buying, 'buy-picture')),
        yes: free ? T('Get Now') : T('Buy Now'),
        foot: free || balance === null ? null : el('p', 'modal-foot', T('Your balance after this will be R$ {0}.', number(balance - buying.price))),
      }).then(function (yes) {
        if (!yes) return false;
        return R.post('buy', { kind: buying.kind, id: buying.id, price: buying.price }).then(function (result) {
          // Another price by now: ask again with that one.
          if (result.status === 409 && Number.isInteger(result.data.price) && result.data.price !== buying.price) return buy(Object.assign({}, buying, { price: result.data.price }));
          if (!result.ok) { R.feedback(result.data.error || T('That did not work.')); return false; }
          R.refreshMe();
          return new Promise(function (resolve) {
            R.openDialog({
              title: free ? T('You Got It') : T('Purchase Completed'),
              body: add(el('div', 'buy-box'), add(el('p', 'buy-words'), Lang.fill(T('You own {0} now.'), el('b', null, buying.name))), picture(buying, 'buy-picture')),
              buttons: [buying.kind === 'bundle' ? a('/my/avatar', 'btn btn-primary', T('Edit Avatar')) : wearLink(buying, 'btn btn-primary'), button(T('Continue'), 'btn-secondary', R.closeDialog)],
              onClose: function () { resolve(true); },
            });
          });
        });
      });
    });
  }

  R.items = { CATEGORIES: CATEGORIES, card: card, picture: picture, pictureUrl: pictureUrl, pageUrl: pageUrl, purchaseOf: purchaseOf, creatorUrl: creatorUrl, wearLink: wearLink, buy: buy };
})();
