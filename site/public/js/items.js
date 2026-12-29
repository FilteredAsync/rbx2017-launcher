// Avatar items on every page that shows them (catalog, item pages,
// inventories, profiles, the avatar page, trades): their cards, their
// pictures and buying one. The result is Rbx.items.
(function () {
  'use strict';
  var R = window.Rbx;
  var el = R.el, add = R.add, a = R.a, button = R.button, number = R.number;

  var CATEGORIES = [
    ['hats', 'Hats'], ['hair', 'Hair'], ['faces', 'Faces'], ['heads', 'Heads'], ['shirts', 'Shirts'], ['pants', 'Pants'],
    ['tshirts', 'T-Shirts'], ['packages', 'Packages'], ['face', 'Face Accessories'], ['neck', 'Neck'], ['shoulder', 'Shoulder'],
    ['front', 'Front'], ['back', 'Back'], ['waist', 'Waist'], ['torsos', 'Torsos'], ['rightarms', 'Right Arms'],
    ['leftarms', 'Left Arms'], ['rightlegs', 'Right Legs'], ['leftlegs', 'Left Legs'], ['gear', 'Gear'],
  ];

  function pictureUrl(item) {
    return '/api/' + (item.kind === 'bundle' ? 'bundle' : 'asset') + '-thumb/' + encodeURIComponent(item.id);
  }

  function picture(item, className) {
    var box = el('span', className || 'item-card-thumb');
    var img = el('img');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.src = pictureUrl(item);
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
    if (item.packageId) return { kind: 'bundle', id: item.packageId, price: item.packagePrice, name: item.packageName || 'its package', from: item.creator };
    return { kind: 'asset', id: item.id, price: item.price, name: item.name, from: item.creator };
  }

  // To the avatar page with something you own: js/avatar.js puts it on.
  function wearLink(item, className) {
    var link = a('/my/avatar', className, 'Wear It');
    link.addEventListener('click', function () { try { sessionStorage.setItem('rbx2017.wear', item.id); } catch (error) { /* it opens all the same */ } });
    return link;
  }

  // Roblox's makers; those here have a profile.
  function creatorUrl(name) { return '/catalog?category=all&creator=' + encodeURIComponent(name) + '&era=any'; }

  // A 2017 catalog card: the picture (Limited on it), the name, who made it
  // or how many are left, and the price. tag: "li" in a list.
  function card(item, signedIn, tag) {
    var link = pageUrl(item);
    var node = el(tag || 'div', 'item-card');
    var main = link ? a(link) : el('div');
    var thumb = picture(item);
    if (item.limited) thumb.appendChild(el('span', 'item-tag', 'Limited'));
    var name = el('div', 'item-card-name', item.name || 'Item ' + item.id);
    name.title = item.name || '';
    add(main, thumb, name);
    node.appendChild(main);
    var stock = item.limitedInfo;
    if (stock && stock.from === 'stock' && stock.remaining > 0) {
      node.appendChild(el('div', 'item-card-label', 'Remaining: ' + number(stock.remaining)));
    } else if (item.creator) {
      node.appendChild(add(el('div', 'item-card-label'), 'By ', a(item.creatorId ? R.profileUrl(item.creatorId) : creatorUrl(item.creator), null, item.creator)));
    } else if (item.typeName) {
      node.appendChild(el('div', 'item-card-label', item.typeName));
    }
    var buying = purchaseOf(item);
    var priceEl = null;
    if (item.owned === true && !item.limited) node.appendChild(el('div', 'item-owned', 'Owned'));
    else if (item.price !== undefined || item.packageId) priceEl = node.appendChild(R.priceNode(buying.price));
    if (item.packageId) node.title = (item.name || '') + ' (from ' + buying.name + ')';
    if (signedIn && (item.owned === false || item.limited) && buying.price !== null && buying.price !== undefined && !link) {
      var buyButton = button(buying.price === 0 ? 'Get' : 'Buy', 'btn-buy btn-xs', function () {
        buy(buying).then(function (bought) {
          if (!bought) return;
          item.owned = true;
          if (priceEl) priceEl.replaceWith(el('div', 'item-owned', 'Owned'));
          buyButton.remove();
        });
      });
      node.appendChild(buyButton);
    }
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
          title: 'Not Enough R$',
          body: add(el('p'), 'You need ', R.priceNode(buying.price - balance, 'inline'), ' more to buy this.'),
          buttons: [a('/robux', 'btn btn-green', 'Get R$'), button('Cancel', 'btn-secondary', R.closeDialog)],
        });
        return false;
      }
      var words = add(el('p', 'buy-words'), free ? 'Get ' : 'Would you like to buy ', el('b', null, buying.name), buying.from ? ' from ' + buying.from : '', free ? ' for free?' : ' for ');
      if (!free) add(words, R.priceNode(buying.price, 'inline'), '?');
      return R.confirmBox({
        title: free ? 'Get Item' : 'Buy Item',
        body: add(el('div', 'buy-box'), words, picture(buying, 'buy-picture')),
        yes: free ? 'Get Now' : 'Buy Now',
        foot: free || balance === null ? null : el('p', 'modal-foot', 'Your balance after this will be R$ ' + number(balance - buying.price) + '.'),
      }).then(function (yes) {
        if (!yes) return false;
        return R.post('buy', { kind: buying.kind, id: buying.id, price: buying.price }).then(function (result) {
          // Another price by now: ask again with that one.
          if (result.status === 409 && Number.isInteger(result.data.price) && result.data.price !== buying.price) return buy(Object.assign({}, buying, { price: result.data.price }));
          if (!result.ok) { R.feedback(result.data.error || 'That did not work.'); return false; }
          R.refreshMe();
          return new Promise(function (resolve) {
            R.openDialog({
              title: free ? 'You Got It' : 'Purchase Completed',
              body: add(el('div', 'buy-box'), add(el('p', 'buy-words'), 'You own ', el('b', null, buying.name), ' now.'), picture(buying, 'buy-picture')),
              buttons: [buying.kind === 'bundle' ? a('/my/avatar', 'btn btn-primary', 'Edit Avatar') : wearLink(buying, 'btn btn-primary'), button('Continue', 'btn-secondary', R.closeDialog)],
              onClose: function () { resolve(true); },
            });
          });
        });
      });
    });
  }

  R.items = { CATEGORIES: CATEGORIES, card: card, picture: picture, pictureUrl: pictureUrl, pageUrl: pageUrl, purchaseOf: purchaseOf, creatorUrl: creatorUrl, wearLink: wearLink, buy: buy };
})();
