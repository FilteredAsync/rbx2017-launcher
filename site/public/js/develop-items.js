// The Develop page's dialogs for game passes and developer products: making
// and changing one (with its picture), and the script that sells it.
// window.DevelopItems, used by js/develop.js.
(function () {
  'use strict';

  var R = window.Rbx;
  var el = R.el;
  var add = R.add;

  var WORDS = {
    pass: { one: 'pass', title: T('Create a pass'), example: 'VIP' },
    product: { one: T('developer product'), title: T('Create a developer product'), example: T('100 coins') },
  };
  var MAX_PRICE = 1000000;
  var MAX_FILE = 25 * 1024 * 1024; // what may be picked; what is sent is cut down to a square of at most 420 px
  var MAX_SENT = 1024 * 1024;
  var SMALLEST = 150;
  var LARGEST = 420;

  // ---- copying ----
  function copy(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    var box = el('textarea');
    box.value = text;
    box.className = 'sr-only';
    document.body.appendChild(box);
    box.select();
    var done = document.execCommand('copy');
    box.remove();
    return done ? Promise.resolve() : Promise.reject(new Error('no clipboard'));
  }

  // A button that copies text() and says so for a moment.
  function copyButton(text, label, className) {
    var node = el('button', className || 'btn btn-secondary btn-xs', label || T('Copy'));
    var timer = null;
    node.type = 'button';
    node.addEventListener('click', function (event) {
      event.stopPropagation();
      copy(typeof text === 'function' ? text() : String(text)).then(function () { node.textContent = T('Copied'); }, function () { node.textContent = T('Press Ctrl+C'); });
      clearTimeout(timer);
      timer = setTimeout(function () { node.textContent = label || T('Copy'); }, 1500);
    });
    return node;
  }

  // The same as a small picture of two sheets, for table rows.
  function copyIcon(text, label) {
    var node = el('button', 'c-copy');
    var timer = null;
    node.type = 'button';
    node.title = label;
    node.setAttribute('aria-label', label);
    function draw(d) {
      var svg = window.DevelopCharts.svgNode('svg', 'c-icon', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
      svg.appendChild(window.DevelopCharts.svgNode('path', null, { d: d }));
      node.textContent = '';
      node.appendChild(svg);
    }
    var sheets = 'M9 9h11v11H9zM15.5 9V4H4v11.5h5';
    draw(sheets);
    node.addEventListener('click', function () {
      copy(String(text)).then(function () {
        draw('M5 12.5l4.5 4.5L19.5 7');
        node.classList.add('done');
        node.setAttribute('aria-label', T('Copied'));
      }, function () { R.promptBox({ title: label, label: T('Press Ctrl+C'), value: String(text) }); });
      clearTimeout(timer);
      timer = setTimeout(function () { draw(sheets); node.classList.remove('done'); node.setAttribute('aria-label', label); }, 1500);
    });
    return node;
  }

  // ---- the picture: a square cut out of any PNG or JPG ----
  function pictureField(current) {
    var wrap = el('div', 'ci-picture');
    var frame = el('div', 'ci-frame');
    var canvas = el('canvas');
    var file = el('input', 'sr-only');
    var say = el('p', 'ci-say');
    var pick = R.button(current ? T('Change picture') : T('Choose picture'), 'btn-secondary btn-sm', function () { file.click(); });
    var chosen = null; // { bitmap, type, side, x, y }: the square's corner in the picture
    file.type = 'file';
    file.accept = 'image/png,image/jpeg';
    file.tabIndex = -1;
    file.setAttribute('aria-label', T('Picture'));
    say.setAttribute('role', 'status');
    canvas.className = 'hidden';
    if (current) {
      var img = el('img');
      img.alt = '';
      img.src = current;
      frame.appendChild(img);
    } else {
      frame.appendChild(el('span', 'ci-none', T('PNG or JPG')));
    }
    frame.appendChild(canvas);
    add(wrap, frame, pick, file, say);

    function paint() {
      canvas.width = canvas.height = Math.max(SMALLEST, Math.min(LARGEST, Math.round(chosen.side)));
      var brush = canvas.getContext('2d');
      brush.imageSmoothingQuality = 'high';
      if (chosen.type === 'image/jpeg') { brush.fillStyle = '#fff'; brush.fillRect(0, 0, canvas.width, canvas.height); }
      brush.drawImage(chosen.bitmap, chosen.x, chosen.y, chosen.side, chosen.side, 0, 0, canvas.width, canvas.height);
    }

    function take(picked) {
      say.textContent = '';
      if (!picked) return;
      if (!/^image\/(?:png|jpeg)$/.test(picked.type)) { say.textContent = T('Use a PNG or JPG picture.'); return; }
      if (picked.size > MAX_FILE) { say.textContent = T('That picture is too big.'); return; }
      createImageBitmap(picked).then(function (bitmap) {
        var side = Math.min(bitmap.width, bitmap.height);
        chosen = { bitmap: bitmap, type: picked.type, side: side, x: (bitmap.width - side) / 2, y: (bitmap.height - side) / 2 };
        paint();
        [].forEach.call(frame.querySelectorAll('img, .ci-none'), function (node) { node.remove(); });
        canvas.classList.remove('hidden');
        pick.textContent = T('Change picture');
        var loose = bitmap.width !== bitmap.height;
        frame.classList.toggle('loose', loose);
        if (loose) say.textContent = T('Drag to move it.');
      }, function () { say.textContent = T('That picture can\'t be opened.'); });
    }

    file.addEventListener('change', function () { take(file.files[0]); file.value = ''; });
    frame.addEventListener('dragover', function (event) { event.preventDefault(); frame.classList.add('over'); });
    frame.addEventListener('dragleave', function () { frame.classList.remove('over'); });
    frame.addEventListener('drop', function (event) {
      event.preventDefault();
      frame.classList.remove('over');
      take(event.dataTransfer.files[0]);
    });
    // A picture that isn't square: drag it under the frame.
    var from = null;
    canvas.addEventListener('pointerdown', function (event) {
      if (!chosen) return;
      from = { px: event.clientX, py: event.clientY, x: chosen.x, y: chosen.y };
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', function (event) {
      if (!from) return;
      var scale = chosen.side / canvas.clientWidth;
      chosen.x = Math.max(0, Math.min(chosen.bitmap.width - chosen.side, from.x - (event.clientX - from.px) * scale));
      chosen.y = Math.max(0, Math.min(chosen.bitmap.height - chosen.side, from.y - (event.clientY - from.py) * scale));
      paint();
    });
    ['pointerup', 'pointercancel'].forEach(function (name) { canvas.addEventListener(name, function () { from = null; }); });

    return {
      node: wrap,
      // The new picture as base64, or null when none was chosen.
      data: function () {
        if (!chosen) return null;
        var data = canvas.toDataURL(chosen.type, 0.92).split(',')[1];
        return data.length * 0.75 <= MAX_SENT ? data : canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
      },
    };
  }

  // ---- making or changing one ----
  // open({gameId, kind, item: null | the item, share, onSaved(item, isNew)})
  function open(options) {
    var item = options.item || null;
    var words = WORDS[options.kind];
    var picture = pictureField(item && item.icon);
    var form = el('form', 'form ci-form');
    form.noValidate = true;
    var name = R.input({ max: 50, value: item ? item.name : '', placeholder: words.example, autocomplete: 'off' });
    var about = R.input({ rows: 3, max: 1000, value: item ? item.description : '' });
    var price = R.input({ type: 'number', value: item ? item.price : '' });
    price.min = 1;
    price.max = MAX_PRICE;
    price.step = 1;
    price.inputMode = 'numeric';
    var money = el('span', 'ci-money');
    add(money, el('span', null, 'R$'), price);
    var priceField = R.field(T('Price'), money);
    var gets = el('span', 'ci-gets');
    priceField.appendChild(gets);
    var selling = R.checkLine(T('On sale'), item ? item.forSale : true);
    var error = el('p', 'form-error hidden');
    error.setAttribute('role', 'alert');
    var fields = el('div', 'ci-fields');
    add(fields, R.field(T('Name'), name), R.field(T('Description'), about), priceField, selling, error);
    var submit = el('button', 'sr-only', T('Save'));
    submit.type = 'submit';
    submit.tabIndex = -1;
    add(form, picture.node, fields, submit);

    function priceNow() {
      var value = Number(price.value);
      return price.value.trim() && Number.isInteger(value) && value >= 1 && value <= MAX_PRICE ? value : null;
    }
    function showShare() {
      var value = priceNow();
      gets.textContent = value === null ? T('You get {0}% of each sale', Math.round(options.share * 100))
        : T('You get R$ {0} for each sale', R.number(Math.floor(value * options.share)));
    }
    price.addEventListener('input', showShare);
    showShare();

    function problem(text, input) {
      error.textContent = text;
      error.classList.remove('hidden');
      if (input) input.focus();
    }

    var busy = false;
    function save() {
      if (busy) return;
      error.classList.add('hidden');
      if (!name.value.trim()) return problem(T('Give it a name.'), name);
      if (priceNow() === null) return problem(T('Prices are whole numbers from R$ 1 to {0}.', R.number(MAX_PRICE)), price);
      var body = { name: name.value.trim(), description: about.value.trim(), price: priceNow(), forSale: selling.box.checked };
      var icon = picture.data();
      if (icon) body.icon = icon;
      if (!item) body.kind = options.kind;
      busy = true;
      yes.disabled = true;
      yes.textContent = item ? T('Saving…') : T('Creating…');
      R.post(item ? 'creator/products/' + item.id : 'creator/games/' + options.gameId + '/products', body).then(function (result) {
        busy = false;
        yes.disabled = false;
        yes.textContent = item ? T('Save') : T('Create');
        if (!result.ok || !result.data.product) return problem(result.data.error || T('That did not work. Try again.'));
        var saved = result.data.product;
        var filtered = saved.name !== body.name || (saved.description || '') !== body.description;
        box.close();
        options.onSaved(saved, !item);
        if (!item) script(saved, true);
        else R.feedback(filtered ? T('Saved. Some words were filtered out.') : T('Saved.'), true);
      });
    }
    form.addEventListener('input', function () { error.classList.add('hidden'); });
    form.addEventListener('submit', function (event) { event.preventDefault(); save(); });
    var yes = R.button(item ? T('Save') : T('Create'), 'btn-primary', save);
    var box = R.openDialog({
      title: item ? T('Edit {0}', item.name) : words.title, body: form, className: 'wide ci-dialog', focus: name,
      buttons: [yes, R.button(T('Cancel'), 'btn-secondary', R.closeDialog)],
    });
  }

  // ---- the script that sells it (2017's API: no PromptGamePassPurchase) ----
  function scriptsFor(item) {
    var id = item.id;
    if (item.kind === 'pass') {
      return [
        [T('Ask a player to buy it'), 'local MarketplaceService = game:GetService("MarketplaceService")\nMarketplaceService:PromptPurchase(player, ' + id + ')'],
        [T('Check who has it, in a server script'), 'local GamePassService = game:GetService("GamePassService")\nif GamePassService:PlayerHasPass(player, ' + id + ') then print("has it") end'],
      ];
    }
    return [
      [T('Ask a player to buy it'), 'local MarketplaceService = game:GetService("MarketplaceService")\nMarketplaceService:PromptProductPurchase(player, ' + id + ')'],
      [T('Hand it over, in a server script'), 'local MarketplaceService = game:GetService("MarketplaceService")\nMarketplaceService.ProcessReceipt = function(receipt)\n'
        + '\tlocal player = game:GetService("Players"):GetPlayerByUserId(receipt.PlayerId)\n\tif not player then return Enum.ProductPurchaseDecision.NotProcessedYet end\n'
        + '\tif receipt.ProductId == ' + id + ' then\n\t\t-- give it to the player here\n\tend\n\treturn Enum.ProductPurchaseDecision.PurchaseGranted\nend'],
    ];
  }

  function script(item, isNew) {
    var body = el('div', 'ci-script');
    var id = el('div', 'ci-id');
    add(id, el('span', null, 'ID'), el('b', null, item.id), copyButton(item.id));
    body.appendChild(id);
    scriptsFor(item).forEach(function (entry) {
      var head = el('div', 'ci-code-head');
      add(head, el('h3', null, entry[0]), copyButton(entry[1].replace(/\t/g, '    ')));
      var code = el('pre', 'ci-code', entry[1].replace(/\t/g, '    '));
      code.tabIndex = 0;
      add(body, head, code);
    });
    var done = R.button(T('Done'), 'btn-primary', R.closeDialog);
    R.openDialog({ title: isNew ? T('{0} is ready', item.name) : item.name, body: body, className: 'wide ci-dialog', buttons: [done], focus: done });
  }

  window.DevelopItems = { open: open, script: script, copy: copy, copyButton: copyButton, copyIcon: copyIcon, WORDS: WORDS };
})();
