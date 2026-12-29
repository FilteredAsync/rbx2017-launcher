// R$: what you have and how to earn more (/robux), where it went
// (/my/transactions) and Builders Club (/membership). Rbx.earnList is on the
// home page too.
(function () {
  'use strict';
  var R = window.Rbx;
  var $ = R.$, el = R.el, add = R.add, a = R.a, button = R.button, number = R.number;

  // Today's ways to earn, each with how far you are.
  function earnList(robux) {
    var earn = robux.earn || {};
    var list = el('ul', 'earn-list');
    function row(what, amount, state, done) {
      list.appendChild(add(el('li', done ? 'done' : null), el('span', 'earn-what', what), R.priceNode(amount), add(el('span', 'earn-state'), done ? R.icon('check') : null, state)));
    }
    var full = earn.playToday >= earn.playMax;
    var ofDay = number(earn.playToday) + ' of ' + number(earn.playMax) + ' today';
    if (earn.daily) row('Visit every day', earn.daily, earn.dailyDone ? 'Done today' : 'Not yet', earn.dailyDone);
    if (earn.streak) row('Visit ' + earn.streakDays + ' days in a row', earn.streak, 'Day ' + earn.streakDay + ' of ' + earn.streakDays, earn.streakDay === earn.streakDays);
    if (earn.playAmount) row('Play for ' + earn.playEvery + ' minutes', earn.playAmount, ofDay, full);
    // Older servers count badges on their own.
    if (earn.badge) row('Win a badge', earn.badge, 'streak' in earn ? ofDay : 'Each', 'streak' in earn && full);
    if (earn.friend) {
      var together = earn.friendToday >= earn.friendMinutes;
      row('Play ' + earn.friendMinutes + ' minutes with a friend', earn.friend, together ? 'Done today' : number(earn.friendToday) + ' of ' + number(earn.friendMinutes) + ' min', together);
    }
    if (earn.visitAmount) row('Someone plays your game for ' + earn.visitEvery + ' minutes', earn.visitAmount, number(earn.visitToday) + ' of ' + number(earn.visitMax) + ' today', earn.visitToday >= earn.visitMax);
    return list;
  }

  // Invite people: the link to send, and how far each one is.
  function inviteSection(data, name) {
    var earn = data.earn || {};
    if (!earn.invite) return null;
    var box = R.input({ value: location.origin + '/signup?by=' + encodeURIComponent(name), label: 'Your invite link' });
    box.readOnly = true;
    box.className = 'text-input';
    box.addEventListener('focus', function () { box.select(); });
    var copy = button('Copy', 'btn-secondary', function () {
      Promise.resolve(navigator.clipboard ? navigator.clipboard.writeText(box.value) : Promise.reject()).then(function () { copy.textContent = 'Copied'; }, function () { box.select(); copy.textContent = 'Press Ctrl+C'; });
    });
    var hours = earn.inviteMinutes % 60 === 0 ? R.plural(earn.inviteMinutes / 60, 'hour', 'hours') : earn.inviteMinutes + ' minutes';
    var content = add(el('div', 'section-content'), el('p', null, 'You both get R$ ' + number(earn.invite) + ' once they have played ' + hours + ' on ' + R.plural(earn.inviteDays, 'day', 'days') + '.'), add(el('div', 'invite-link'), box, copy));
    if (data.invites && data.invites.length) {
      var list = el('ul', 'earn-list invite-list');
      data.invites.forEach(function (one) {
        list.appendChild(add(el('li', one.done ? 'done' : null), a('/users/' + one.userId + '/profile', null, one.name), add(el('span', 'earn-state'), one.done ? R.icon('check') : null,
          one.done ? 'Done' : number(Math.min(one.minutes, earn.inviteMinutes)) + ' of ' + number(earn.inviteMinutes) + ' min, day ' + Math.min(one.days, earn.inviteDays) + ' of ' + earn.inviteDays)));
      });
      content.appendChild(list);
    }
    return add(el('section', 'section'), el('h2', null, 'Invite a friend'), content);
  }

  // ---- R$ ----
  function robuxPage() {
    var root = $('robux-root');
    R.signedInOnly(root).then(function (me) {
      if (!me) return;
      R.call('GET', 'my/robux').then(function (result) {
        root.textContent = '';
        if (!result.ok) { root.appendChild(R.emptyState(result.data.error || "Couldn't load your R$.")); return; }
        var data = result.data;
        root.appendChild(add(el('div', 'page-head'), el('h1', null, 'R$'), add(el('div', 'robux-now'), el('span', null, 'My balance'), R.robuxNode(data.balance, 'big'))));
        var halves = el('div', 'halves');
        add(halves, add(el('section', 'section'), el('h2', null, 'Earn R$'), add(el('div', 'section-content'), earnList(data))),
          add(el('div'), inviteSection(data, me.account.name), add(el('section', 'section club-ad'), el('h2', null, 'Get more every day'), add(el('div', 'section-content'), el('p', null, 'Builders Club members get R$ every day, trade limiteds and join more groups.'), a('/membership', 'btn btn-primary', 'See Builders Club')))));
        root.appendChild(halves);
        root.appendChild(R.sectionHead('Recent', '/my/transactions', 'See All'));
        root.appendChild(historyTable((data.history || []).slice(0, 8)));
      });
    });
  }

  function historyTable(list) {
    if (!list.length) return R.emptyState('Nothing yet.');
    var table = el('div', 'data-table money-table');
    table.appendChild(add(el('div', 'data-row data-head'), el('span', null, 'Date'), el('span', null, 'Description'), el('span', null, 'Amount')));
    list.forEach(function (entry) {
      table.appendChild(add(el('div', 'data-row'), el('span', null, R.whenText(entry.at)), el('span', null, entry.reason),
        el('span', 'amount ' + (entry.amount < 0 ? 'out' : 'in'), (entry.amount < 0 ? '-' : '+') + number(Math.abs(entry.amount)))));
    });
    return table;
  }

  // ---- transactions: everything, what came in, what went out, sales ----
  function transactionsPage() {
    var root = $('transactions-root');
    var KINDS = [['all', 'All'], ['in', 'Received'], ['out', 'Spent'], ['sales', 'Sales']];
    var kind = KINDS.some(function (k) { return k[0] === location.hash.slice(1); }) ? location.hash.slice(1) : 'all';
    R.signedInOnly(root).then(function (me) {
      if (!me) return;
      var history = null;
      var nav = el('nav', 'side-menu');
      nav.setAttribute('aria-label', 'Transactions');
      var main = el('div', 'side-main');
      root.textContent = '';
      root.appendChild(add(el('div', 'side-layout'), nav, main));

      function draw() {
        R.sideMenu(nav, KINDS, kind, function (key) { return '#' + key; }, function (key) {
          kind = key;
          window.history.replaceState(null, '', key === 'all' ? location.pathname : '#' + key);
          draw();
        });
        main.textContent = '';
        if (kind === 'sales') { sales(); return; }
        if (!history) { main.appendChild(R.loadingState()); return; }
        main.appendChild(historyTable(history.filter(function (entry) { return kind === 'all' || (kind === 'in') === (entry.amount > 0); })));
      }

      function sales() {
        main.appendChild(R.loadingState());
        R.call('GET', 'creator/revenue?range=30d').then(function (result) {
          if (kind !== 'sales') return;
          main.textContent = '';
          if (!result.ok) { main.appendChild(R.emptyState(result.data.error || 'Could not load your sales.')); return; }
          var data = result.data;
          var stats = el('dl', 'section-content stat-row');
          [['Pending', data.pending], ['Earned, 30 days', data.earned]].forEach(function (pair) {
            stats.appendChild(add(el('div'), el('dt', null, pair[0]), add(el('dd'), R.robuxNode(pair[1] || 0))));
          });
          if (data.nextPayout) stats.appendChild(add(el('div'), el('dt', null, 'Next payout'), el('dd', null, R.dayText(data.nextPayout.at))));
          main.appendChild(stats);
          if (!data.transactions.length) { main.appendChild(R.emptyState('No sales in the last 30 days.')); return; }
          var table = el('div', 'data-table sales-table');
          table.appendChild(add(el('div', 'data-row data-head'), el('span', null, 'Date'), el('span', null, 'Item'), el('span', null, 'Price'), el('span', null, 'You get'), el('span', null, 'Status')));
          var WORD = { pending: 'Pending', held: 'New buyer', paid: 'Paid', dropped: 'Not paid', refunded: 'Refunded' };
          data.transactions.forEach(function (sale) {
            table.appendChild(add(el('div', 'data-row'), el('span', null, R.whenText(sale.at)), add(el('span', 'two-lines'), el('span', null, sale.item), el('span', 'text-secondary', sale.gameName)),
              el('span', null, number(sale.price)), el('span', 'amount in', '+' + number(sale.net)), el('span', 'status-' + sale.status, WORD[sale.status] || sale.status)));
          });
          main.appendChild(table);
          main.appendChild(el('p', 'text-secondary', 'You get ' + Math.round((data.share || 0.7) * 100) + '% of each sale, ' + data.pendingDays + ' days after it.' + R.buyerRule(data.buyer)));
        });
      }

      draw();
      R.call('GET', 'my/robux').then(function (result) {
        if (!result.ok) { main.textContent = ''; main.appendChild(R.emptyState(result.data.error || 'Could not load this.')); return; }
        history = result.data.history || [];
        if (kind !== 'sales') draw();
      });
    });
  }

  // ---- Builders Club: three columns, a table of what each gives ----
  function membershipPage() {
    var root = $('membership-root');
    R.signedInOnly(root).then(function (me) { if (me) club(root); });
  }

  function club(root) {
    R.call('GET', 'membership').then(function (result) {
      root.textContent = '';
      if (!result.ok) { root.appendChild(R.emptyState(result.data.error || 'Could not load Builders Club.')); return; }
      var data = result.data;
      if (data.tier) {
        var renew = R.checkLine('Renew every 30 days with R$', data.autoRenew);
        renew.box.addEventListener('change', function () {
          R.post('membership/renew', { on: renew.box.checked }).then(function (r) {
            R.feedback(r.ok ? (renew.box.checked ? 'It renews by itself while you have the R$.' : 'It ends when the time runs out.') : (r.data.error || 'That did not work.'), r.ok);
          });
        });
        root.appendChild(add(el('section', 'section-content club-mine'), R.bcTag(data.tier), add(el('div'), el('b', null, data.name), el('div', 'text-secondary', 'Until ' + R.dayText(data.until))), renew));
      }
      var table = el('div', 'club-table section-content');
      function row(className, name, values) {
        var line = add(el('div', 'club-row ' + className), el('span', 'club-label', name));
        values.forEach(function (value, index) {
          var cell = el('span', 'club-cell' + (data.tiers[index].key === data.tier ? ' current' : ''));
          line.appendChild(add(cell, value));
        });
        table.appendChild(line);
      }
      row('club-head', '', data.tiers.map(function (tier) { return add(el('span', 'club-name club-' + tier.key.toLowerCase()), el('b', null, tier.key), el('span', null, tier.name)); }));
      row('', 'Daily R$', data.tiers.map(function (tier) { return R.priceNode(tier.daily, 'inline'); }));
      ['Trade limiteds', 'Join more groups'].forEach(function (perk) { row('', perk, data.tiers.map(function () { return R.icon('check'); })); });
      row('club-buy', data.tiers[0] ? data.tiers[0].days + ' days' : '', data.tiers.map(function (tier) {
        return add(el('span', 'club-price'), R.priceNode(tier.price, 'inline'), button(data.tier === tier.key ? 'Add 30 Days' : 'Join', (data.tier === tier.key ? 'btn-secondary' : 'btn-green') + ' btn-sm', function () { join(tier, data); }));
      }));
      root.appendChild(table);
    });

    function join(tier, data) {
      if (data.balance < tier.price) { R.feedback('You need R$ ' + number(tier.price - data.balance) + ' more for ' + tier.name + '.'); return; }
      R.confirmBox({
        title: tier.name, yes: 'Buy Now',
        body: add(el('p'), tier.days + ' days for ', R.priceNode(tier.price, 'inline'), '?'),
        foot: el('p', 'modal-foot', 'Your balance after this will be R$ ' + number(data.balance - tier.price) + '.'),
      }).then(function (yes) {
        if (!yes) return;
        R.post('membership/buy', { tier: tier.key }).then(function (r) {
          if (!r.ok) { R.feedback(r.data.error || 'That did not work.'); return; }
          R.feedback('Welcome to ' + r.data.name + '!', true);
          R.refreshMe();
          club(root);
        });
      });
    }
  }

  R.earnList = earnList;
  R.club = club;
  R.pages({ robux: robuxPage, transactions: transactionsPage, membership: membershipPage });
})();
