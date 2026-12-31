// The Develop page's dialogs for User Ads: making one (a banner for a game,
// catalog item or group) and running it with a daily Robux bid. The file, its
// ids and its classes say "promo", not "ad", because ad blockers stop files
// and requests called "ad"-something. window.DevelopPromos, used by js/develop.js.
(function () {
  'use strict';

  var R = window.Rbx;
  var el = R.el;
  var add = R.add;
  var money = function (value) { return 'R$ ' + R.number(value); };

  var MAX_FILE = 1024 * 1024; // the server keeps pictures to 1 MB
  var KINDS = [['game', T('Game'), T('The place ID of your game')], ['item', T('Catalog item'), T('The item\'s ID')], ['group', T('Group'), T('The group\'s ID')]];
  var SIZE_WORDS = { leaderboard: T('Leaderboard'), skyscraper: T('Skyscraper'), rectangle: T('Rectangle') };

  // ---- the picture: a banner at the exact size the server wants ----
  // Unlike item icons, ads are not re-drawn on a canvas: that would drop a
  // GIF's animation. The raw file is sent and must already be the right size.
  function bannerField(sizes, onSize) {
    var wrap = el('div', 'cp-picture');
    var frame = el('div', 'cp-frame');
    var file = el('input', 'sr-only');
    var say = el('p', 'cp-say');
    var pick = R.button(T('Choose picture'), 'btn-secondary btn-sm', function () { file.click(); });
    var data = null; // base64 (no data: prefix) of the chosen file
    var sizeName = null; // which size the chosen picture is
    file.type = 'file';
    file.accept = 'image/png,image/jpeg,image/gif';
    file.tabIndex = -1;
    file.setAttribute('aria-label', T('Picture'));
    say.setAttribute('role', 'status');
    frame.appendChild(el('span', 'cp-none', T('PNG, JPG or GIF')));
    add(wrap, frame, pick, file, say);

    // Which of the ad sizes these pixels are, or null.
    function sizeOf(width, height) {
      for (var name in sizes) {
        if (!sizes.hasOwnProperty(name)) continue;
        var want = sizes[name];
        if (Math.abs(width / height - want[0] / want[1]) <= (want[0] / want[1]) * 0.03 && width >= want[0]) return name;
      }
      return null;
    }

    function take(picked) {
      say.textContent = '';
      data = null;
      sizeName = null;
      if (onSize) onSize(null);
      if (!picked) return;
      if (!/^image\/(?:png|jpeg|gif)$/.test(picked.type)) { say.textContent = T('Use a PNG, JPG or GIF picture.'); return; }
      if (picked.size > MAX_FILE) { say.textContent = T('Pictures can be up to 1 MB.'); return; }
      var reader = new FileReader();
      reader.onload = function () {
        var url = String(reader.result);
        var img = el('img');
        img.onload = function () {
          var found = sizeOf(img.naturalWidth, img.naturalHeight);
          if (!found) {
            say.textContent = T('That picture is {0} x {1}. Use one of the ad sizes.', img.naturalWidth, img.naturalHeight);
            frame.textContent = '';
            frame.appendChild(el('span', 'cp-none', T('PNG, JPG or GIF')));
            return;
          }
          data = url.split(',')[1];
          sizeName = found;
          frame.textContent = '';
          frame.className = 'cp-frame cp-' + found;
          var shown = el('img');
          shown.alt = '';
          shown.src = url;
          frame.appendChild(shown);
          pick.textContent = T('Change picture');
          say.textContent = SIZE_WORDS[found] + ' (' + img.naturalWidth + ' x ' + img.naturalHeight + ')';
          if (onSize) onSize(found);
        };
        img.onerror = function () { say.textContent = T('That picture can\'t be opened.'); };
        img.src = url;
      };
      reader.onerror = function () { say.textContent = T('That picture can\'t be read.'); };
      reader.readAsDataURL(picked);
    }

    file.addEventListener('change', function () { take(file.files[0]); file.value = ''; });
    frame.addEventListener('dragover', function (event) { event.preventDefault(); frame.classList.add('over'); });
    frame.addEventListener('dragleave', function () { frame.classList.remove('over'); });
    frame.addEventListener('drop', function (event) { event.preventDefault(); frame.classList.remove('over'); take(event.dataTransfer.files[0]); });

    return {
      node: wrap,
      data: function () { return data; },
      size: function () { return sizeName; },
    };
  }

  // ---- making an ad ----
  // open({ games: [{placeId, name}], sizes, target, onSaved(ad) }); target is
  // what it is for when that is known: { kind, id }.
  function open(options) {
    var form = el('form', 'form cp-form');
    form.noValidate = true;

    var title = R.input({ max: 80, value: '', placeholder: T('Come play my game!'), autocomplete: 'off' });

    // What it points to: a game, a catalog item or a group.
    var kind = el('select', 'cp-select');
    KINDS.forEach(function (entry) { add(kind, new Option(entry[1], entry[0])); });
    var id = R.input({ type: 'number', value: '', placeholder: 'ID', autocomplete: 'off' });
    id.min = 1;
    id.step = 1;
    id.inputMode = 'numeric';
    var idNote = el('p', 'field-note', KINDS[0][2]);
    // A shortcut for your own games: pick one and its ID fills in.
    var mine = null;
    if (options.games && options.games.length) {
      mine = el('select', 'cp-select');
      add(mine, new Option(T('Pick one of your games…'), ''));
      options.games.forEach(function (game) { add(mine, new Option(game.name, game.placeId)); });
      mine.addEventListener('change', function () { if (mine.value) id.value = mine.value; });
    }
    function kindChanged() {
      var entry = KINDS.filter(function (e) { return e[0] === kind.value; })[0];
      idNote.textContent = entry[2];
      if (mine) mine.parentNode.classList.toggle('hidden', kind.value !== 'game');
    }
    kind.addEventListener('change', kindChanged);
    if (options.target) {
      kind.value = options.target.kind;
      id.value = options.target.id;
      if (mine && kind.value === 'game') mine.value = options.target.id;
    }

    var picture = bannerField(options.sizes);

    var error = el('p', 'form-error hidden');
    error.setAttribute('role', 'alert');

    var fields = el('div', 'cp-fields');
    var target = el('div', 'cp-target');
    add(target, R.field(T('Advertises'), kind));
    if (mine) { var mineField = R.field(T('Your games'), mine); add(target, mineField); }
    var idField = R.field('ID', id);
    idField.appendChild(idNote);
    target.appendChild(idField);
    add(fields, R.field(T('Title'), title), target, error);
    kindChanged();

    var submit = el('button', 'sr-only', T('Create'));
    submit.type = 'submit';
    submit.tabIndex = -1;
    add(form, picture.node, fields, submit);

    function problem(text, input) {
      error.textContent = text;
      error.classList.remove('hidden');
      if (input) input.focus();
    }

    var busy = false;
    function create() {
      if (busy) return;
      error.classList.add('hidden');
      if (!title.value.trim()) return problem(T('Give the ad a title.'), title);
      if (!/^\d{1,15}$/.test(id.value.trim())) return problem(T('Type the ID of what it advertises.'), id);
      if (!picture.data()) return problem(T('Add a picture in one of the ad sizes.'));
      var body = { title: title.value.trim(), size: picture.size(), target: { kind: kind.value, id: id.value.trim() }, image: picture.data() };
      busy = true;
      yes.disabled = true;
      yes.textContent = T('Creating…');
      R.post('promos', body).then(function (result) {
        busy = false;
        yes.disabled = false;
        yes.textContent = T('Create');
        if (!result.ok || !result.data.ad) return problem(result.data.error || T('That did not work. Try again.'));
        box.close();
        options.onSaved(result.data.ad);
        R.feedback(T('Ad made. An admin will look at it before it can run.'), true);
      });
    }
    form.addEventListener('input', function () { error.classList.add('hidden'); });
    form.addEventListener('submit', function (event) { event.preventDefault(); create(); });
    var yes = R.button(T('Create'), 'btn-primary', create);
    var box = R.openDialog({
      title: T('Make an ad'), body: form, className: 'wide cp-dialog', focus: title,
      buttons: [yes, R.button(T('Cancel'), 'btn-secondary', R.closeDialog)],
    });
  }

  // ---- running an ad ----
  // run({ ad, limits: {minBid, maxBid, maxDays}, balance, onRan(ad, balance) })
  function run(options) {
    var ad = options.ad;
    var limits = options.limits;
    var form = el('form', 'form cp-run');
    form.noValidate = true;
    var amount = R.input({ type: 'number', value: String(limits.minBid), autocomplete: 'off' });
    amount.min = limits.minBid;
    amount.max = limits.maxBid;
    amount.step = 1;
    amount.inputMode = 'numeric';
    var days = R.input({ type: 'number', value: '1', autocomplete: 'off' });
    days.min = 1;
    days.max = limits.maxDays;
    days.step = 1;
    days.inputMode = 'numeric';
    var cost = el('p', 'cp-cost');
    var error = el('p', 'form-error hidden');
    error.setAttribute('role', 'alert');

    var note = el('p', 'field-note', T('Ads of a size take turns by the day’s bid, so a bigger bid is shown more. You have {0}.', money(options.balance)));
    add(form, R.field(T('Robux a day'), amount), R.field(T('How many days'), days), note, cost, error);

    function nums() {
      var a = Math.floor(Number(amount.value));
      var d = Math.floor(Number(days.value));
      return { a: a, d: d, ok: a >= limits.minBid && a <= limits.maxBid && d >= 1 && d <= limits.maxDays };
    }
    function showCost() {
      var n = nums();
      cost.textContent = n.ok ? T('Total: {0}{1}', money(n.a * n.d), n.d > 1 ? ' ' + T('({0} x {1} days)', money(n.a), n.d) : '') : '';
    }
    amount.addEventListener('input', showCost);
    days.addEventListener('input', showCost);
    showCost();

    function problem(text, input) { error.textContent = text; error.classList.remove('hidden'); if (input) input.focus(); }

    var busy = false;
    function go() {
      if (busy) return;
      error.classList.add('hidden');
      var n = nums();
      if (!n.ok) return problem(T('Bid R$ {0} to {1} a day, for 1 to {2} days.', limits.minBid, R.number(limits.maxBid), limits.maxDays), amount);
      busy = true;
      yes.disabled = true;
      yes.textContent = T('Paying…');
      R.post('promos/' + ad.id + '/run', { amount: n.a, days: n.d }).then(function (result) {
        busy = false;
        yes.disabled = false;
        yes.textContent = T('Run');
        if (!result.ok || !result.data.ad) return problem(result.data.error || T('That did not work. Try again.'));
        box.close();
        options.onRan(result.data.ad, result.data.balance);
        R.feedback(T('Running. {0} left.', money(result.data.balance)), true);
      });
    }
    form.addEventListener('submit', function (event) { event.preventDefault(); go(); });
    var yes = R.button(T('Run'), 'btn-primary', go);
    var box = R.openDialog({
      title: T('Run “{0}”', ad.title), body: form, className: 'cp-dialog', focus: amount,
      buttons: [yes, R.button(T('Cancel'), 'btn-secondary', R.closeDialog)],
    });
  }

  window.DevelopPromos = { open: open, run: run };
})();
