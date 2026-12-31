// Trades of limited items.
(function () {
  'use strict';
  var R = window.Rbx;
  var $ = R.$, el = R.el, add = R.add, a = R.a, button = R.button, number = R.number;
  var KINDS = [['inbound', T('Inbound')], ['outbound', T('Outbound')], ['completed', T('Completed')], ['inactive', T('Inactive')]];
  var WORDS = { open: T('Pending'), accepted: T('Completed'), completed: T('Completed'), declined: T('Declined'), cancelled: T('Cancelled'), canceled: T('Cancelled'), expired: T('Expired'), invalid: T('Expired') };

  function tradesPage() {
    var root = $('trades-main');
    var params = new URLSearchParams(location.search);
    var kind = KINDS.some(function (k) { return k[0] === params.get('kind'); }) ? params.get('kind') : 'inbound';
    R.signedInOnly(root).then(function (me) {
      if (!me) return;

      function kinds() {
        R.sideMenu($('trade-kinds'), KINDS, kind, function (key) { return '/my/trades?kind=' + key; }, function (key) {
          kind = key;
          history.replaceState(null, '', '/my/trades?kind=' + kind);
          list();
        });
      }

      function tile(item, chosen, onClick) {
        var node = el(onClick ? 'button' : 'div', 'trade-item');
        if (onClick) { node.type = 'button'; node.setAttribute('aria-pressed', chosen ? 'true' : 'false'); node.addEventListener('click', onClick); }
        return add(node, R.items.picture({ kind: 'asset', id: item.assetId }), el('span', 'trade-item-name', item.name),
          el('span', 'text-secondary', '#' + item.serial + (item.stock ? ' ' + T('of {0}', item.stock) : '')), R.robuxNode(item.rap || 0));
      }

      function value(items) { return items.reduce(function (sum, item) { return sum + (item.rap || 0); }, 0); }

      function side(title, offer) {
        var grid = el('div', 'trade-grid');
        offer.items.forEach(function (item) { grid.appendChild(tile(item)); });
        var box = add(el('section', 'trade-side'), el('h3', null, title), grid);
        if (offer.robux) box.appendChild(add(el('p', 'trade-line'), el('span', null, T('ROBUX added')), R.priceNode(offer.robux)));
        return add(box, add(el('p', 'trade-line total'), el('span', null, T('Value')), R.robuxNode(value(offer.items) + (offer.robux || 0))));
      }

      function list() {
        kinds();
        root.textContent = '';
        root.appendChild(R.loadingState());
        R.call('GET', 'trades?kind=' + kind).then(function (result) {
          root.textContent = '';
          if (!result.ok) { root.appendChild(R.emptyState(result.data.error || T('Could not load trades.'))); return; }
          if (!result.data.membership) {
            root.appendChild(add(el('div', 'section-content need-club'), el('span', null, T('You need Builders Club to trade.')), a('/membership', 'btn btn-primary btn-sm', T('Join'))));
          }
          if (!result.data.trades.length) { root.appendChild(R.emptyState(kind === 'inbound' ? T('No trades waiting for you.') : T('Nothing here.'))); return; }
          var table = el('div', 'data-table trade-table');
          table.appendChild(add(el('div', 'data-row data-head'), el('span', null, T('Date')), el('span', null, T('Partner')), el('span', null, T('Items')), el('span', null, T('Status'))));
          result.data.trades.forEach(function (trade) {
            var other = trade.mine === 'sent' ? trade.to : trade.from;
            var row = button('', '', function () { view(trade); });
            row.className = 'data-row';
            table.appendChild(add(row, el('span', null, R.whenText(trade.updated)), add(el('span', 'person-cell'), R.avatarPicture(other.userId, other.name), el('span', null, other.name)),
              el('span', null, T('{0} for {1}', trade.offer.items.length, trade.request.items.length)), el('span', null, WORDS[trade.status] || trade.status)));
          });
          root.appendChild(table);
        });
      }

      function view(trade) {
        root.textContent = '';
        var other = trade.mine === 'sent' ? trade.to : trade.from;
        var box = el('section', 'section-content');
        add(box, add(el('h2'), Lang.fill(T('Trade with {0}'), a(R.profileUrl(other.userId), null, other.name))),
          el('p', 'text-secondary', (WORDS[trade.status] || trade.status) + ', ' + R.whenText(trade.created, true)),
          add(el('div', 'trade-sides'), side(T('You give'), trade.mine === 'sent' ? trade.offer : trade.request), side(T('You get'), trade.mine === 'sent' ? trade.request : trade.offer)));
        if (trade.offer.robux || trade.request.robux) box.appendChild(el('p', 'text-secondary', T('ROBUX in a trade arrive minus 30%.')));
        var actions = add(el('div', 'form-buttons'), button(T('Go Back'), 'btn-secondary', list));
        if (trade.status === 'open' && trade.mine === 'received') {
          add(actions, button(T('Decline'), 'btn-secondary', function () { answer(trade, 'decline'); }), button(T('Accept'), 'btn-green', function () {
            R.confirmBox({ title: T('Accept Trade'), text: T('The items and ROBUX change hands right away.'), yes: T('Accept') }).then(function (yes) { if (yes) answer(trade, 'accept'); });
          }));
        } else if (trade.status === 'open') add(actions, button(T('Cancel Trade'), 'btn-secondary', function () { answer(trade, 'decline'); }));
        box.appendChild(actions);
        root.appendChild(box);
      }

      function answer(trade, verb) {
        R.call('POST', 'trades/' + trade.id + '/' + verb, {}).then(function (result) {
          if (!result.ok) { R.feedback(result.data.error || T('That did not work.')); return; }
          R.refreshMe();
          R.feedback(verb === 'accept' ? T('Trade completed.') : T('Trade closed.'), true);
          view(result.data.trade);
        });
      }

      function compose(userId) {
        root.textContent = '';
        root.appendChild(R.loadingState());
        Promise.all([R.call('GET', 'limiteds/of/' + me.account.userId), R.call('GET', 'limiteds/of/' + userId), R.call('GET', 'profile/' + userId)]).then(function (all) {
          root.textContent = '';
          if (!all[2].ok) { root.appendChild(R.emptyState(all[2].data.error || T('No such player.'))); return; }
          var person = all[2].data;
          var parts = [{ title: T('You give'), items: all[0].data.items || [], picked: {} }, { title: T('You get'), items: all[1].data.items || [], picked: {} }];
          var sides = el('div', 'trade-sides');
          parts.forEach(function (part) {
            var grid = el('div', 'trade-grid');
            var total = el('span');
            function draw() {
              grid.textContent = '';
              if (!part.items.length) grid.appendChild(el('p', 'text-secondary', T('No limited items.')));
              part.items.forEach(function (item) {
                grid.appendChild(tile(item, part.picked[item.uaid], function () {
                  if (part.picked[item.uaid]) delete part.picked[item.uaid];
                  else if (Object.keys(part.picked).length < 4) part.picked[item.uaid] = true;
                  else R.feedback(T('Up to 4 items a side.'));
                  draw();
                }));
              });
              total.textContent = 'R$ ' + number(value(part.items.filter(function (item) { return part.picked[item.uaid]; })) + (Number(part.robux.value) || 0));
            }
            part.robux = R.input({ type: 'number', placeholder: '0' });
            part.robux.min = '0';
            part.robux.className = 'text-input';
            part.robux.addEventListener('input', draw);
            draw();
            sides.appendChild(add(el('section', 'trade-side'), el('h3', null, part.title), grid, R.field(T('Add ROBUX'), part.robux), add(el('p', 'trade-line total'), el('span', null, T('Value')), total)));
          });
          var send = button(T('Send Trade'), 'btn-green', function () {
            function half(part) { return { uaids: Object.keys(part.picked).map(Number), robux: Number(part.robux.value) || 0 }; }
            send.disabled = true;
            R.call('POST', 'trades', { userId: Number(userId), offer: half(parts[0]), request: half(parts[1]) }).then(function (result) {
              send.disabled = false;
              if (!result.ok) { R.feedback(result.data.error || T('That did not work.')); return; }
              kind = 'outbound';
              history.replaceState(null, '', '/my/trades?kind=outbound');
              list();
              R.feedback(T('Trade sent to {0}.', person.name), true);
            });
          });
          root.appendChild(add(el('section', 'section-content'), add(el('h2'), Lang.fill(T('Trade with {0}'), a(R.profileUrl(person.userId), null, person.name))),
            el('p', 'text-secondary', T('Up to 4 items a side, and ROBUX up to half of their value.')), sides,
            add(el('div', 'form-buttons'), button(T('Cancel'), 'btn-secondary', list), send)));
        });
      }

      if (/^\d{1,15}$/.test(params.get('with') || '')) { kinds(); compose(params.get('with')); }
      else list();
    });
  }

  R.pages({ trades: tradesPage });
})();
