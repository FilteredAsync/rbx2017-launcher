// ROBUX: what you have and how to earn more (/robux), where it went
// (/my/transactions) and Builders Club (/membership). Rbx.earnList is on the
// home page too.
(function () {
  'use strict';
  var R = window.Rbx;
  var $ = R.$, el = R.el, add = R.add, a = R.a, button = R.button, number = R.number;

  // Today's ways to earn, each with how far you are.
  function earnList(robux, big) {
    var earn = robux.earn || {};
    var list = el('ul', big ? 'earn-rows' : 'earn-list');
    function row(what, amount, state, done) {
      var how = add(el('span', 'earn-state'), done ? R.icon('check') : null, state);
      list.appendChild(big ? add(el('li', 'section-content' + (done ? ' done' : '')), R.priceNode(amount, 'big'), add(el('div'), el('span', 'earn-what', what), how))
        : add(el('li', done ? 'done' : null), el('span', 'earn-what', what), R.priceNode(amount), how));
    }
    var full = earn.playToday >= earn.playMax;
    var ofDay = T('{0} of {1} today', number(earn.playToday), number(earn.playMax));
    if (earn.daily) row(T('Visit every day'), earn.daily, earn.dailyDone ? T('Done today') : T('Not yet'), earn.dailyDone);
    if (earn.streak) row(T('Visit {0} days in a row', earn.streakDays), earn.streak, T('Day {0} of {1}', earn.streakDay, earn.streakDays), earn.streakDay === earn.streakDays);
    if (earn.playAmount) row(T('Play for {0} minutes', earn.playEvery), earn.playAmount, ofDay, full);
    // Older servers count badges on their own.
    if (earn.badge) row(T('Win a badge'), earn.badge, 'streak' in earn ? ofDay : T('Each'), 'streak' in earn && full);
    if (earn.friend) {
      var together = earn.friendToday >= earn.friendMinutes;
      row(T('Play {0} minutes with a friend', earn.friendMinutes), earn.friend, together ? T('Done today') : T('{0} of {1} min', number(earn.friendToday), number(earn.friendMinutes)), together);
    }
    if (earn.visitAmount) row(T('Someone plays your game for {0} minutes', earn.visitEvery), earn.visitAmount, T('{0} of {1} today', number(earn.visitToday), number(earn.visitMax)), earn.visitToday >= earn.visitMax);
    return list;
  }

  // Invite people: the link to send, and how far each one is.
  function inviteSection(data, name) {
    var earn = data.earn || {};
    if (!earn.invite) return null;
    var box = R.input({ value: location.origin + '/signup?by=' + encodeURIComponent(name), label: T('Your invite link') });
    box.readOnly = true;
    box.className = 'text-input';
    box.addEventListener('focus', function () { box.select(); });
    var copy = button(T('Copy'), 'btn-secondary', function () {
      Promise.resolve(navigator.clipboard ? navigator.clipboard.writeText(box.value) : Promise.reject()).then(function () { copy.textContent = T('Copied'); }, function () { box.select(); copy.textContent = T('Press Ctrl+C'); });
    });
    var hours = earn.inviteMinutes % 60 === 0 ? R.plural(earn.inviteMinutes / 60, 'hour', 'hours') : T('{0} minutes', earn.inviteMinutes);
    var content = add(el('div', 'section-content'), el('p', null, T('You both get R$ {0} once they have played {1} on {2}.', number(earn.invite), hours, R.plural(earn.inviteDays, 'day', 'days'))), add(el('div', 'invite-link'), box, copy));
    if (data.invites && data.invites.length) {
      var list = el('ul', 'earn-list invite-list');
      data.invites.forEach(function (one) {
        list.appendChild(add(el('li', one.done ? 'done' : null), a('/users/' + one.userId + '/profile', null, one.name), add(el('span', 'earn-state'), one.done ? R.icon('check') : null,
          one.done ? T('Done') : T('{0} of {1} min, day {2} of {3}', number(Math.min(one.minutes, earn.inviteMinutes)), number(earn.inviteMinutes), Math.min(one.days, earn.inviteDays), earn.inviteDays))));
      });
      content.appendChild(list);
    }
    return add(el('section', 'section'), el('h2', null, T('Invite a friend')), content);
  }

  // ---- ROBUX ----
  function robuxPage() {
    var root = $('robux-root');
    R.signedInOnly(root).then(function (me) {
      if (!me) return;
      R.call('GET', 'my/robux').then(function (result) {
        root.textContent = '';
        if (!result.ok) { root.appendChild(R.emptyState(result.data.error || T('Couldn\'t load your ROBUX.'))); return; }
        var data = result.data;
        root.appendChild(el('h1', 'page-title', T('Earn ROBUX')));
        var side = add(el('div', 'robux-side'), add(el('div', 'robux-card'), R.rbxBadge('white'), el('b', null, number(data.balance)), el('span', null, T('My ROBUX')),
          el('p', null, T('Spend it on items for your avatar and on special abilities in games.'))), a('/my/transactions', 'robux-more', T('My transactions')));
        var main = add(el('div', 'robux-main'), add(el('section', 'section'), el('h2', null, T('Every Day')), earnList(data, true)), inviteSection(data, me.account.name),
          add(el('section', 'section club-ad'), el('h2', null, T('Builders Club')), add(el('div', 'section-content'), el('p', null, T('Members get ROBUX every day, trade limiteds and join more groups.')), a('/membership', 'btn btn-green', T('Join Builders Club')))),
          add(el('section', 'section'), R.sectionHead(T('Recent'), '/my/transactions'), historyTable((data.history || []).slice(0, 8))));
        root.appendChild(add(el('div', 'robux-page'), side, main));
      });
    });
  }

  function historyTable(list) {
    if (!list.length) return R.emptyState(T('Nothing yet.'));
    var table = el('div', 'data-table money-table');
    table.appendChild(add(el('div', 'data-row data-head'), el('span', null, T('Date')), el('span', null, T('Description')), el('span', null, T('Amount'))));
    list.forEach(function (entry) {
      table.appendChild(add(el('div', 'data-row'), el('span', null, R.whenText(entry.at)), el('span', null, T.server(entry.reason)),
        el('span', 'amount ' + (entry.amount < 0 ? 'out' : 'in'), (entry.amount < 0 ? '-' : '+') + number(Math.abs(entry.amount)))));
    });
    return table;
  }

  // ---- transactions: everything, what came in, what went out, sales ----
  function transactionsPage() {
    var root = $('transactions-root');
    var KINDS = [['all', T('All')], ['in', T('Received')], ['out', T('Spent')], ['sales', T('Sales')]];
    var kind = KINDS.some(function (k) { return k[0] === location.hash.slice(1); }) ? location.hash.slice(1) : 'all';
    R.signedInOnly(root).then(function (me) {
      if (!me) return;
      var history = null;
      var nav = el('nav', 'side-menu');
      nav.setAttribute('aria-label', T('Transactions'));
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
          if (!result.ok) { main.appendChild(R.emptyState(result.data.error || T('Could not load your sales.'))); return; }
          var data = result.data;
          var stats = el('dl', 'section-content stat-row');
          [[T('Pending'), data.pending], [T('Earned, 30 days'), data.earned]].forEach(function (pair) {
            stats.appendChild(add(el('div'), el('dt', null, pair[0]), add(el('dd'), R.robuxNode(pair[1] || 0))));
          });
          if (data.nextPayout) stats.appendChild(add(el('div'), el('dt', null, T('Next payout')), el('dd', null, R.dayText(data.nextPayout.at))));
          main.appendChild(stats);
          if (!data.transactions.length) { main.appendChild(R.emptyState(T('No sales in the last 30 days.'))); return; }
          var table = el('div', 'data-table sales-table');
          table.appendChild(add(el('div', 'data-row data-head'), el('span', null, T('Date')), el('span', null, T('Item')), el('span', null, T('Price')), el('span', null, T('You get')), el('span', null, T('Status'))));
          var WORD = { pending: T('Pending'), held: T('New buyer'), paid: T('Paid'), dropped: T('Not paid'), refunded: T('Refunded') };
          data.transactions.forEach(function (sale) {
            table.appendChild(add(el('div', 'data-row'), el('span', null, R.whenText(sale.at)), add(el('span', 'two-lines'), el('span', null, sale.item), el('span', 'text-secondary', sale.gameName)),
              el('span', null, number(sale.price)), el('span', 'amount in', '+' + number(sale.net)), el('span', 'status-' + sale.status, WORD[sale.status] || sale.status)));
          });
          main.appendChild(table);
          main.appendChild(el('p', 'text-secondary', T('You get {0}% of each sale, {1} days after it.{2}', Math.round((data.share || 0.7) * 100), data.pendingDays, R.buyerRule(data.buyer))));
        });
      }

      draw();
      R.call('GET', 'my/robux').then(function (result) {
        if (!result.ok) { main.textContent = ''; main.appendChild(R.emptyState(result.data.error || T('Could not load this.'))); return; }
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
      if (!result.ok) { root.appendChild(R.emptyState(result.data.error || T('Could not load Builders Club.'))); return; }
      var data = result.data;
      if (data.tier) {
        var renew = R.checkLine(T('Renew every 30 days with ROBUX'), data.autoRenew);
        renew.box.addEventListener('change', function () {
          R.post('membership/renew', { on: renew.box.checked }).then(function (r) {
            R.feedback(r.ok ? (renew.box.checked ? T('It renews by itself while you have the ROBUX.') : T('It ends when the time runs out.')) : (r.data.error || T('That did not work.')), r.ok);
          });
        });
        root.appendChild(add(el('section', 'section-content club-mine'), R.bcTag(data.tier), add(el('div'), el('b', null, data.name), el('div', 'text-secondary', T('Until {0}', R.dayText(data.until)))), renew));
      }
      var table = el('div', 'club-table section-content');
      // free: what everybody has.
      function row(className, name, free, values) {
        var line = add(el('div', 'club-row ' + className), el('span', 'club-label', name), add(el('span', 'club-cell' + (data.tier ? '' : ' current')), free));
        values.forEach(function (value, index) {
          var cell = el('span', 'club-cell' + (data.tiers[index].key === data.tier ? ' current' : ''));
          line.appendChild(add(cell, value));
        });
        table.appendChild(line);
      }
      function name(key, words, hat) { return add(el('span', 'club-name club-' + key), add(el('b'), R.icon(hat)), el('span', null, words)); }
      row('club-head', '', name('free', T('Free'), 'bc'), data.tiers.map(function (tier) { return name(tier.key.toLowerCase(), { BC: T('Classic'), TBC: T('Turbo'), OBC: T('Outrageous') }[tier.key] || tier.name, tier.key.toLowerCase()); }));
      row('', T('Daily ROBUX'), T('No'), data.tiers.map(function (tier) { return R.priceNode(tier.daily, 'inline'); }));
      if (data.groups) row('', T('Join Groups'), number(data.groups.none), data.tiers.map(function (tier) { return number(data.groups[tier.key]); }));
      row('', T('Trade System'), T('No'), data.tiers.map(function () { return R.icon('check'); }));
      row('', T('Badge on your profile'), T('No'), data.tiers.map(function () { return R.icon('check'); }));
      row('club-buy', data.tiers[0] ? T('{0} Days', data.tiers[0].days) : '', '', data.tiers.map(function (tier) {
        return add(el('span', 'club-price'), R.priceNode(tier.price, 'inline'), button(data.tier === tier.key ? T('Add 30 Days') : T('Buy'), (data.tier === tier.key ? 'btn-secondary' : 'btn-green') + ' btn-sm', function () { join(tier, data); }));
      }));
      root.appendChild(table);
    });

    function join(tier, data) {
      if (data.balance < tier.price) { R.feedback(T('You need R$ {0} more for {1}.', number(tier.price - data.balance), tier.name)); return; }
      R.confirmBox({
        title: tier.name, yes: T('Buy Now'),
        body: add(el('p'), Lang.fill(T('{0} days for {1}?', tier.days), R.priceNode(tier.price, 'inline'))),
        foot: el('p', 'modal-foot', T('Your balance after this will be R$ {0}.', number(data.balance - tier.price))),
      }).then(function (yes) {
        if (!yes) return;
        R.post('membership/buy', { tier: tier.key }).then(function (r) {
          if (!r.ok) { R.feedback(r.data.error || T('That did not work.')); return; }
          R.feedback(T('Welcome to {0}!', r.data.name), true);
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
