// An item's settings (/develop/configure?id=): its name and text, its price
// or whether it is in the Library, and deleting it.
(function () {
  'use strict';

  var R = window.Rbx;
  var S = window.DevelopStore;
  var el = R.el, add = R.add, a = R.a, number = R.number;

  function configurePage() {
    var root = R.$('configure-root');
    var id = new URLSearchParams(location.search).get('id') || '';
    if (!/^\d{10}$/.test(id)) { location.href = '/develop'; return; }
    R.signedInOnly(root).then(function (me) {
      if (!me || me.moderation) return;
      R.call('GET', 'user-assets/' + id).then(function (result) {
        root.textContent = '';
        if (!result.ok || !result.data.item.mine) { root.appendChild(R.emptyState(result.ok ? T('That is not yours.') : result.data.error || T('This item could not be found.'))); return; }
        draw(root, result.data.item, result.data.pay || { share: 0.7, pendingDays: 3 });
      });
    });
  }

  // pay: the part of the price the maker gets, and after how many days.
  function draw(root, item, pay) {
    var view = S.kindOf(item.type);
    var kind = S.KINDS[view] || { one: item.typeName, many: item.typeName };
    var clothes = kind.page === 'catalog';
    var back = '/develop?view=' + (view || 'games');
    root.textContent = '';
    document.title = Lang.title(T('Configure {0}', item.name) + ' - Radon');

    var crumbs = el('ul', 'crumbs');
    [[T('Develop'), '/develop'], [kind.many, back]].forEach(function (pair) { crumbs.appendChild(add(el('li'), a(pair[1], null, pair[0]))); });
    var form = el('form', 'form');
    var name = R.input({ max: clothes ? 50 : 100, value: item.name, autocomplete: 'off' });
    var description = R.input({ rows: 5, max: 1000, value: item.description });
    var error = el('p', 'form-error hidden');
    error.setAttribute('role', 'alert');
    form.noValidate = true;
    if (item.status !== 'approved') {
      form.appendChild(add(el('p', 'dv-state'), S.stateNode(item), item.status === 'pending' ? ' ' + T('An admin has to look at it first.') : item.reason ? ' ' + item.reason : null));
    }
    add(form, R.field(T('Name'), name), R.field(T('Description'), description));

    // The price of clothes. Turned down ones are never sold.
    var sale = null;
    if (clothes && item.status !== 'rejected') {
      sale = R.checkLine(T('Item for sale'), item.forSale);
      var price = R.input({ type: 'number', value: item.price || item.minPrice, label: T('Price') });
      var fee = el('dd');
      var get = el('dd');
      var parts = el('div');
      price.min = item.minPrice;
      price.max = item.maxPrice;
      price.step = 1;
      sale.price = price;
      add(parts, add(el('label', 'dv-price'), T('Price:'), R.rbxBadge('small'), price),
        add(el('dl'), add(el('div'), el('dt', null, T('Fee ({0}%)', Math.round((1 - pay.share) * 100))), fee), add(el('div'), el('dt', null, T('You get')), get)),
        el('p', 'field-note', T('R$ {0} to {1}. Paid after {2}.{3}', number(item.minPrice), number(item.maxPrice), R.plural(pay.pendingDays, 'day', 'days'), R.buyerRule(pay.buyer))));
      var count = function () {
        var value = Math.max(0, Math.floor(Number(price.value)) || 0);
        var net = Math.floor(value * pay.share + 1e-6); // as lib/creatorstore.js counts
        fee.textContent = number(value - net);
        get.textContent = number(net);
        parts.classList.toggle('hidden', !sale.box.checked);
      };
      price.addEventListener('input', count);
      sale.box.addEventListener('change', count);
      count();
      // Before an admin has looked at it there is nothing to sell yet.
      sale.box.disabled = item.status !== 'approved';
      add(form, add(el('fieldset', 'dv-sale'), el('legend', null, T('Sell this item')), sale, parts));
    }
    var share = kind.shares && item.status !== 'rejected' ? R.checkLine(T('Share it in the Library'), item.shared) : null;
    if (share) form.appendChild(share);

    var save = R.button(T('Save'), 'btn-green');
    save.type = 'submit';
    var remove = R.button(T('Delete'), 'btn-secondary', function () { S.remove(item).then(function (gone) { if (gone) location.href = back; }); });
    remove.classList.add('dv-delete');
    add(form, error, add(el('div', 'form-buttons'), remove, a(back, 'btn btn-secondary', T('Cancel')), save));

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var body = { name: name.value.trim(), description: description.value };
      if (sale && !sale.box.disabled) {
        body.forSale = sale.box.checked;
        if (body.forSale) body.price = Number(sale.price.value);
      }
      if (share) body.share = share.box.checked;
      error.classList.add('hidden');
      save.disabled = true;
      R.call('POST', 'user-assets/' + item.id, body).then(function (result) {
        save.disabled = false;
        if (!result.ok) {
          error.textContent = result.data.error || T('That did not work. Try again.');
          error.classList.remove('hidden');
          return;
        }
        R.feedback(T('Saved.'), true);
        draw(root, result.data.item, pay);
      });
    });

    var look = el('div', 'dv-look-side');
    var picture = S.picture(item, 'dv-pic big');
    var facts = el('dl', 'dv-facts');
    function fact(label, value) { facts.appendChild(add(el('div'), el('dt', null, label), el('dd', null, value))); }
    add(look, picture);
    if (item.type === 3 && item.file) look.appendChild(S.player(item.file, item.name, item.seconds));
    if (clothes) { fact(T('Sales'), number(item.sales)); fact(T('Earned'), 'R$ ' + number(item.revenue)); } else if (kind.shares) fact(T('Taken'), number(item.taken));
    fact('ID', item.id);
    if (item.type === 13 && item.image) fact(T('Picture ID'), item.image);
    look.appendChild(facts);
    if (S.pageOf(item) !== S.configureOf(item)) look.appendChild(a(S.pageOf(item), null, clothes ? T('See it in the Catalog') : T('See it in the Library')));
    add(root, crumbs, el('h1', 'dv-title', T('Configure {0}', kind.one)), add(el('div', 'dv-conf'), look, form));
  }

  R.pages({ configure: configurePage });
})();
