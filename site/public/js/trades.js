// Trades of limited items.
(function () {
  'use strict';
  var R = window.Rbx;
  var $ = R.$, el = R.el, add = R.add, a = R.a, button = R.button, number = R.number;
  var KINDS = [['inbound', 'Inbound'], ['outbound', 'Outbound'], ['completed', 'Completed'], ['inactive', 'Inactive']];
  var WORDS = { open: 'Open', accepted: 'Completed', completed: 'Completed', declined: 'Declined', cancelled: 'Cancelled', canceled: 'Cancelled', expired: 'Expired', invalid: 'Expired' };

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
          el('span', 'text-secondary', '#' + item.serial + (item.stock ? ' of ' + item.stock : '')), R.robuxNode(item.rap || 0));
      }

      function value(items) { return items.reduce(function (sum, item) { return sum + (item.rap || 0); }, 0); }

      function side(title, offer) {
        var grid = el('div', 'trade-grid');
        offer.items.forEach(function (item) { grid.appendChild(tile(item)); });
        var box = add(el('section', 'trade-side'), el('h3', null, title), grid);
        if (offer.robux) box.appendChild(add(el('p', 'trade-line'), el('span', null, 'R$ added'), R.priceNode(offer.robux)));
        return add(box, add(el('p', 'trade-line total'), el('span', null, 'Value'), R.robuxNode(value(offer.items) + (offer.robux || 0))));
      }

      function list() {
        kinds();
        root.textContent = '';
        root.appendChild(R.loadingState());
        R.call('GET', 'trades?kind=' + kind).then(function (result) {
          root.textContent = '';
          if (!result.ok) { root.appendChild(R.emptyState(result.data.error || 'Could not load trades.')); return; }
          if (!result.data.membership) {
            root.appendChild(add(el('div', 'section-content need-club'), el('span', null, 'You need Builders Club to trade.'), a('/membership', 'btn btn-primary btn-sm', 'Join')));
          }
          if (!result.data.trades.length) { root.appendChild(R.emptyState(kind === 'inbound' ? 'No trades waiting for you.' : 'Nothing here.')); return; }
          var table = el('div', 'data-table trade-table');
          table.appendChild(add(el('div', 'data-row data-head'), el('span', null, 'Date'), el('span', null, 'Partner'), el('span', null, 'Items'), el('span', null, 'Status')));
          result.data.trades.forEach(function (trade) {
            var other = trade.mine === 'sent' ? trade.to : trade.from;
            var row = button('', '', function () { view(trade); });
            row.className = 'data-row';
            table.appendChild(add(row, el('span', null, R.whenText(trade.updated)), add(el('span', 'person-cell'), R.avatarPicture(other.userId, other.name), el('span', null, other.name)),
              el('span', null, trade.offer.items.length + ' for ' + trade.request.items.length), el('span', null, WORDS[trade.status] || trade.status)));
          });
          root.appendChild(table);
        });
      }

      function view(trade) {
        root.textContent = '';
        var other = trade.mine === 'sent' ? trade.to : trade.from;
        var box = el('section', 'section-content');
        add(box, add(el('h2'), 'Trade with ', a(R.profileUrl(other.userId), null, other.name)),
          el('p', 'text-secondary', (WORDS[trade.status] || trade.status) + ', ' + R.whenText(trade.created, true)),
          add(el('div', 'trade-sides'), side('You give', trade.mine === 'sent' ? trade.offer : trade.request), side('You get', trade.mine === 'sent' ? trade.request : trade.offer)));
        if (trade.offer.robux || trade.request.robux) box.appendChild(el('p', 'text-secondary', 'R$ in a trade arrive minus 30%.'));
        var actions = add(el('div', 'form-buttons'), button('Back', 'btn-secondary', list));
        if (trade.status === 'open' && trade.mine === 'received') {
          add(actions, button('Decline', 'btn-secondary', function () { answer(trade, 'decline'); }), button('Accept', 'btn-green', function () {
            R.confirmBox({ title: 'Accept Trade', text: 'The items and R$ change hands right away.', yes: 'Accept' }).then(function (yes) { if (yes) answer(trade, 'accept'); });
          }));
        } else if (trade.status === 'open') add(actions, button('Cancel Trade', 'btn-secondary', function () { answer(trade, 'decline'); }));
        box.appendChild(actions);
        root.appendChild(box);
      }

      function answer(trade, verb) {
        R.call('POST', 'trades/' + trade.id + '/' + verb, {}).then(function (result) {
          if (!result.ok) { R.feedback(result.data.error || 'That did not work.'); return; }
          R.refreshMe();
          R.feedback(verb === 'accept' ? 'Trade completed.' : 'Trade closed.', true);
          view(result.data.trade);
        });
      }

      function compose(userId) {
        root.textContent = '';
        root.appendChild(R.loadingState());
        Promise.all([R.call('GET', 'limiteds/of/' + me.account.userId), R.call('GET', 'limiteds/of/' + userId), R.call('GET', 'profile/' + userId)]).then(function (all) {
          root.textContent = '';
          if (!all[2].ok) { root.appendChild(R.emptyState(all[2].data.error || 'No such player.')); return; }
          var person = all[2].data;
          var parts = [{ title: 'You give', items: all[0].data.items || [], picked: {} }, { title: 'You get', items: all[1].data.items || [], picked: {} }];
          var sides = el('div', 'trade-sides');
          parts.forEach(function (part) {
            var grid = el('div', 'trade-grid');
            var total = el('span');
            function draw() {
              grid.textContent = '';
              if (!part.items.length) grid.appendChild(el('p', 'text-secondary', 'No limited items.'));
              part.items.forEach(function (item) {
                grid.appendChild(tile(item, part.picked[item.uaid], function () {
                  if (part.picked[item.uaid]) delete part.picked[item.uaid];
                  else if (Object.keys(part.picked).length < 4) part.picked[item.uaid] = true;
                  else R.feedback('Up to 4 items a side.');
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
            sides.appendChild(add(el('section', 'trade-side'), el('h3', null, part.title), grid, R.field('Add R$', part.robux), add(el('p', 'trade-line total'), el('span', null, 'Value'), total)));
          });
          var send = button('Send Trade', 'btn-green', function () {
            function half(part) { return { uaids: Object.keys(part.picked).map(Number), robux: Number(part.robux.value) || 0 }; }
            send.disabled = true;
            R.call('POST', 'trades', { userId: Number(userId), offer: half(parts[0]), request: half(parts[1]) }).then(function (result) {
              send.disabled = false;
              if (!result.ok) { R.feedback(result.data.error || 'That did not work.'); return; }
              kind = 'outbound';
              history.replaceState(null, '', '/my/trades?kind=outbound');
              list();
              R.feedback('Trade sent to ' + person.name + '.', true);
            });
          });
          root.appendChild(add(el('section', 'section-content'), add(el('h2'), 'Trade with ', a(R.profileUrl(person.userId), null, person.name)),
            el('p', 'text-secondary', 'Up to 4 items a side, and R$ up to half of their value.'), sides,
            add(el('div', 'form-buttons'), button('Cancel', 'btn-secondary', list), send)));
        });
      }

      if (/^\d{1,15}$/.test(params.get('with') || '')) { kinds(); compose(params.get('with')); }
      else list();
    });
  }

  R.pages({ trades: tradesPage });
})();
