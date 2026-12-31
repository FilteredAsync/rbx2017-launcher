// My Creations on the Develop page: the list on the left, a kind's upload
// form and the rows of what you made, laid out as in 2017. Used by
// js/develop.js, which owns the addresses and the pages of one game.
// window.DevelopCreations
(function () {
  'use strict';

  var R = window.Rbx;
  var S = window.DevelopStore;
  var Items = window.DevelopItems;
  var el = R.el;
  var add = R.add;
  var number = R.number;

  // The list on the left. 2017's addresses name a kind by its number (?View=11).
  var LIST = [['games', T('Games'), 0], ['places', T('Places'), 9], ['models', T('Models'), 10], ['decals', T('Decals'), 13], ['badges', T('Badges'), 21], ['passes', T('Game Passes'), 34],
    ['audio', T('Audio'), 3], ['animations', T('Animations'), 24], ['meshes', T('Meshes'), 40], ['ads', T('User Ads')], ['shirts', T('Shirts'), 11], ['tshirts', T('T-Shirts'), 2], ['pants', T('Pants'), 12], ['plugins', T('Plugins'), 38]];
  function viewOf(text) {
    var found = LIST.filter(function (entry) { return entry[0] === text || String(entry[2]) === text; })[0];
    return found ? found[0] : null;
  }
  function addressOf(view) { return '/develop' + (view === 'games' ? '' : '?view=' + view); }

  // The tabs, the list and an empty place for the view -> that place
  function frame(root, view) {
    var body = el('div', 'dv-body');
    var side = el('aside', 'dv-side');
    var list = el('ul');
    var main = el('section', 'dv-main');
    LIST.forEach(function (entry) {
      var link = R.a(addressOf(entry[0]), null, entry[1]);
      if (entry[0] === view) link.setAttribute('aria-current', 'page');
      list.appendChild(add(el('li'), link));
    });
    var studio = el('div', 'dv-box');
    add(studio, el('b', null, T('Studio')), R.a('/download', null, T('Download')), R.a('/help', null, T('Help')), R.a('/forum', null, T('Forum')), R.a('/develop/scripting', 'radon-only', T('Scripting')));
    add(side, list, studio);
    root.textContent = '';
    add(root, S.top('creations'), add(body, side, main));
    var on = list.querySelector('[aria-current]');
    // On phones the list is one line to swipe: the open kind has to be in sight.
    if (on && list.scrollWidth > list.clientWidth) list.scrollLeft = on.offsetLeft - list.offsetLeft - 40;
    return main;
  }

  // ---- rows ----
  var SOME = 25;
  function rows(entries, draw, empty) {
    var box = el('div');
    if (!entries.length) return add(box, el('p', 'dv-empty', empty));
    var list = el('ul', 'dv-rows');
    var at = 0;
    var more = R.button(T('Show More'), 'btn-secondary btn-block', next);
    function next() {
      entries.slice(at, at + SOME).forEach(function (entry) { list.appendChild(draw(entry)); });
      at += SOME;
      more.classList.toggle('hidden', at >= entries.length);
    }
    next();
    return add(box, list, more);
  }

  // numbers: [[label, value]...]; menu: [[text, address or function]...]
  function row(options) {
    var node = el('li', 'dv-row');
    var words = el('div', 'dv-words');
    var under = el('span', 'dv-under');
    add(words, options.href ? R.a(options.href, 'dv-name', options.name) : el('b', 'dv-name', options.name), under);
    (options.under || []).forEach(function (part) { if (part) add(under, typeof part === 'string' ? el('span', null, part) : part); });
    var counts = el('dl');
    (options.numbers || []).forEach(function (entry) { counts.appendChild(add(el('div'), el('dt', null, entry[0]), el('dd', null, number(entry[1])))); });
    var actions = el('div', 'dv-do');
    (options.actions || []).forEach(function (part) { if (part) actions.appendChild(part); });
    if (options.menu && options.menu.length) actions.appendChild(gear(options.menu, options.name));
    return add(node, options.picture, words, counts, actions);
  }

  function gear(entries, name) {
    var wrap = el('div', 'more-menu');
    var open = R.button('', 'btn-secondary btn-xs dv-gear');
    open.setAttribute('aria-label', T('More for {0}', name));
    open.setAttribute('aria-haspopup', 'true');
    add(open, S.icon('gear'), R.icon('caret'));
    var list = R.popover(open, function (box) {
      entries.forEach(function (entry) {
        var link = typeof entry[1] === 'string';
        var one = link ? R.a(entry[1], null, entry[0]) : el('button', null, entry[0]);
        if (!link) { one.type = 'button'; one.addEventListener('click', entry[1]); }
        box.appendChild(one);
      });
    }, 'menu-list');
    // The last row's opens upwards when the window ends before it does.
    open.addEventListener('click', function () {
      list.classList.remove('up');
      var place = list.getBoundingClientRect();
      list.classList.toggle('up', place.bottom > window.innerHeight && open.getBoundingClientRect().top > place.height + 50);
    });
    return add(wrap, open, list);
  }

  function created(iso) { return T('Created {0}', R.dayText(iso)); }
  function plainPicture(src, kind) {
    var box = el('span', 'dv-pic');
    var none = function () { box.textContent = ''; box.classList.add('none'); box.appendChild(S.icon(kind)); };
    if (!src) { none(); return box; }
    var img = el('img');
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', none);
    img.src = src;
    return add(box, img);
  }
  function gamePicture(place) {
    var version = place.thumbnail;
    return plainPicture(version === null || version === undefined ? null : '/api/creator/game-icon/' + place.placeId + '?v=' + encodeURIComponent(version), 'games');
  }
  function gamePage(placeId, view) { return '/develop?game=' + placeId + (view ? '&view=' + view : ''); }
  function copied(text) {
    Items.copy(String(text)).then(function () { R.feedback(T('Copied.'), true); }, function () { R.feedback(String(text), true); });
  }

  // ---- games and places ----
  function gameRow(game, promote) {
    var open = game.enabled && game.access === 'public';
    var state = el('em', open ? 'dv-on' : null, !game.enabled ? T('Turned off') : open ? T('Public') : T('Private'));
    if (!game.enabled) state.title = T('Turned off by an admin');
    var playing = game.playing > 0 ? T('{0} playing', number(game.playing)) : null;
    return row({
      picture: add(R.a(gamePage(game.placeId), 'dv-pic-link'), gamePicture(game)),
      name: game.name,
      href: gamePage(game.placeId),
      under: [state, add(el('span'), T('Start Place:') + ' ', R.a(R.gameUrl(game), null, game.name)), playing],
      numbers: [[T('Total Visitors:'), game.visits], [T('Last 7 days:'), game.visits7]],
      actions: [R.a(gamePage(game.placeId, 'settings'), 'btn btn-secondary btn-xs', T('Edit'))],
      menu: [[T('Configure'), gamePage(game.placeId, 'settings')], [T('Game Stats'), gamePage(game.placeId, 'analytics')], [T('Game Passes'), gamePage(game.placeId, 'passes')],
        [T('Developer Products'), gamePage(game.placeId, 'products')], [T('Advertise'), function () { promote('game', game.placeId); }]],
    });
  }

  var publicOnly = false;
  function games(main, page) {
    var bar = el('div', 'dv-bar');
    var body = el('div');
    var only = R.checkLine(T('Show public games only'), publicOnly);
    add(main, add(bar, R.button(T('Create New Game'), 'btn-green', newGame), only), body);
    function draw(list) {
      only.classList.toggle('hidden', !list.length);
      body.textContent = '';
      if (!list.length) { body.appendChild(firstSteps()); return; }
      body.appendChild(rows(list.filter(function (game) { return !publicOnly || (game.enabled && game.access === 'public'); }), function (game) { return gameRow(game, page.promote); }, T('None of your games is public.')));
    }
    var last = null;
    only.box.addEventListener('change', function () { publicOnly = only.box.checked; if (last) draw(last); });
    page.games(body, function (data) { last = data.games; draw(last); });
  }

  // Every place of your games; a game's own places come right after it.
  function places(main, page) {
    var body = el('div');
    add(main, el('h2', null, T('Places')), body);
    page.games(body, function (data) {
      var all = [].concat.apply([], data.games.map(function (game) { return game.places.map(function (place) { return { place: place, game: game }; }); }));
      body.textContent = '';
      body.appendChild(rows(all, function (entry) {
        var place = entry.place;
        return row({
          picture: gamePicture(place),
          name: place.name,
          href: gamePage(entry.game.placeId),
          under: [place.start ? T('Start place') : add(el('span'), Lang.fill(T('In {0}'), R.a(gamePage(entry.game.placeId), null, entry.game.name))), T('Updated {0}', R.dayText(place.updatedAt))],
          // The settings are the game's; the start place has them.
          menu: (place.start ? [[T('Configure'), gamePage(place.placeId, 'settings')]] : []).concat([[T('Copy ID'), function () { copied(place.placeId); }]]),
        });
      }, T('You have no places.')));
    });
  }

  function steps() {
    var list = el('ol', 'dv-steps');
    [[T('Get the launcher'), T('Studio comes with it.')], [T('Open Studio'), T('Start from a template and build.')], [T('Publish'), T('File, then Publish to Roblox. Your game shows up here.')]].forEach(function (step) {
      list.appendChild(add(el('li'), el('b', null, step[0]), el('span', null, step[1])));
    });
    return list;
  }
  function firstSteps() { return add(el('div', 'dv-first'), el('h2', null, T('Make your first game')), steps(), R.a('/download', 'btn btn-secondary', T('Download the launcher'))); }
  function newGame() {
    R.openDialog({ title: T('Create New Game'), body: steps(), className: 'dv-new', buttons: [R.a('/download', 'btn btn-green', T('Download the launcher')), R.button(T('Close'), 'btn-secondary', R.closeDialog)] });
  }

  // ---- game passes and badges ----
  function passes(main, page) {
    var form = el('div', 'dv-form');
    var body = el('div');
    var share = 0.7;
    add(main, el('h2', null, T('Create a Game Pass')), form, el('h2', null, T('Game Passes')), body);
    page.games(form, function (data) {
      form.textContent = '';
      if (Number.isFinite(data.share)) share = data.share;
      if (!data.games.length) { form.appendChild(el('p', null, T('A pass belongs to a game. Make a game first.'))); return; }
      var game = el('select', 'select-input');
      data.games.forEach(function (one) { game.appendChild(new Option(one.name, one.placeId)); });
      add(form, line(T('Target Game:'), game), R.button(T('Create'), 'btn-green', function () {
        Items.open({ gameId: game.value, kind: 'pass', share: share, onSaved: list });
      }));
    });
    function list() {
      page.ask('creator/passes', body, function (data) {
        body.textContent = '';
        body.appendChild(rows(data.passes, function (pass) {
          return row({
            picture: plainPicture(pass.icon, 'passes'),
            name: pass.name,
            href: gamePage(pass.placeId, 'passes'),
            under: [created(pass.createdAt), R.a(gamePage(pass.placeId), null, pass.gameName)],
            numbers: [[T('Total Sales:'), pass.sales], [T('Last 7 days:'), pass.sales7]],
            actions: [pass.forSale ? R.robuxNode(pass.price) : notForSale()],
            menu: [[T('Configure'), function () { Items.open({ gameId: pass.placeId, kind: 'pass', item: pass, share: share, onSaved: list }); }], [T('Copy ID'), function () { copied(pass.id); }]],
          });
        }, T('You have no game passes.')));
      });
    }
    list();
  }

  function badges(main, page) {
    var body = el('div');
    add(main, el('h2', null, T('Badges')), body);
    page.ask('creator/badges', body, function (data) {
      body.textContent = '';
      body.appendChild(rows(data.badges, function (badge) {
        return row({
          picture: plainPicture(badge.icon ? '/api/icon/' + badge.placeId + '/' + badge.icon : null, 'badges'),
          name: badge.name,
          under: [R.a(gamePage(badge.placeId), null, badge.gameName), badge.enabled ? null : T('Can’t be won now')],
          menu: [[T('Copy ID'), function () { copied(badge.id); }]],
        });
      }, T('Your games have no badges.')));
    });
  }

  // ---- uploads ----
  // hint: under "Create ...". worn: what it is on a figure. prepare: looks at
  // the picked picture, and changes it where the game wants another size.
  var TEMPLATE = [585, 559];
  var FORMS = {
    models: { accept: '.rbxm,.rbxmx', find: T('Find your model:'), hint: T('In Studio: right-click it, then Save to File.') },
    decals: { accept: 'image/png,image/jpeg', find: T('Find your image:'), prepare: anyPicture },
    audio: { accept: '.mp3,.ogg', find: T('Find your sound:'), hint: T('MP3 or OGG, up to 7 minutes.') },
    animations: { accept: '.rbxm,.rbxmx', find: T('Find your animation:'), hint: T('In Studio: right-click the KeyframeSequence, then Save to File.') },
    meshes: { accept: '.mesh', find: T('Find your mesh:'), hint: T('A Roblox .mesh file.') },
    shirts: { accept: 'image/png', find: T('Find your image:'), worn: 'shirt', template: '/img/shirt-template.png', prepare: templatePicture },
    tshirts: { accept: 'image/png,image/jpeg', find: T('Find your image:'), worn: 'tshirt', prepare: squarePicture },
    pants: { accept: 'image/png', find: T('Find your image:'), worn: 'pants', template: '/img/pants-template.png', prepare: templatePicture },
    plugins: { accept: '.rbxm,.rbxmx', find: T('Find your plugin:') },
  };

  function line(label, input) { return add(el('label', 'dv-line'), el('span', null, label), input); }

  // A picked picture -> Promise<{ picture: canvas or img, width, height, data }>, data in base64
  function openPicture(file) {
    return S.base64(file).then(function (data) {
      return new Promise(function (resolve, reject) {
        var img = el('img');
        img.onload = function () { resolve({ picture: img, width: img.naturalWidth, height: img.naturalHeight, data: data }); };
        img.onerror = function () { reject(new Error(T('That picture can’t be opened.'))); };
        // The type comes from what is in the file, not from its name.
        img.src = 'data:image/' + (/^\/9j\//.test(data) ? 'jpeg' : 'png') + ';base64,' + data;
      });
    });
  }
  function anyPicture(file) { return openPicture(file); }
  function templatePicture(file) {
    return openPicture(file).then(function (opened) {
      if (opened.width === TEMPLATE[0] && opened.height === TEMPLATE[1]) return opened;
      throw new Error(T('That picture is {0} x {1}. The template is {2} x {3}.', opened.width, opened.height, TEMPLATE[0], TEMPLATE[1]));
    });
  }
  // T-shirts are square: the picture is fitted into 512 x 512.
  function squarePicture(file) {
    return openPicture(file).then(function (opened) {
      var side = 512;
      var canvas = el('canvas');
      var scale = Math.min(side / opened.width, side / opened.height);
      canvas.width = canvas.height = side;
      var width = opened.width * scale;
      var height = opened.height * scale;
      canvas.getContext('2d').drawImage(opened.picture, (side - width) / 2, (side - height) / 2, width, height);
      return { picture: canvas, width: side, height: side, data: canvas.toDataURL('image/png').split(',')[1] };
    });
  }

  function uploadForm(view, state, onDone) {
    var kind = S.KINDS[view];
    var rules = FORMS[view];
    var waits = kind.page === 'catalog' || view === 'decals' || view === 'audio';
    var form = el('form', 'dv-form');
    var file = el('input', 'dv-file');
    var name = R.input({ max: kind.page === 'catalog' ? 50 : 100, autocomplete: 'off' });
    var share = kind.shares ? R.checkLine(T('Share it in the Library')) : null;
    var error = el('p', 'form-error hidden');
    var note = el('p', 'dv-note');
    var left = el('p', 'dv-note hidden');
    var worn = rules.worn ? window.DevelopWorn.create(rules.worn) : null;
    var flat = el('div', 'dv-look hidden');
    var send = R.button(T('Upload'), 'btn-green');
    var ready = null; // { data, picture } of the chosen file
    var turn = 0; // a file chosen later wins
    var given = ''; // the name taken from the file's
    file.type = 'file';
    file.accept = rules.accept;
    name.className = 'text-input';
    send.type = 'submit';
    error.setAttribute('role', 'alert');

    if (rules.template) add(form, add(el('p'), T('Did you use the template?') + ' ', download(rules.template)));
    if (rules.hint) form.appendChild(el('p', 'dv-note', rules.hint));
    var bottom = el('div', 'dv-send');
    add(form, line(rules.find, file), line(T('{0} Name:', kind.one), name), share, worn ? worn.node : flat, error, add(bottom, send, add(el('div'), note, left)));

    function download(href) {
      var link = R.a(href, null, T('Download it'));
      link.download = '';
      return link;
    }
    function say(text) { error.textContent = text || ''; error.classList.toggle('hidden', !text); }
    function draw() {
      var limits = state.limits;
      var full = limits && (limits.left <= 0 ? T('You have made today’s {0} uploads. Come back tomorrow.', limits.perDay) : waits && !state.trusted && limits.waiting >= limits.maxWaiting ? T('An admin has to look at your last {0} uploads first.', limits.maxWaiting) : '');
      var asks = !state.trusted && (waits || (share && share.box.checked && view === 'models'));
      note.textContent = full || (asks ? T('Others see it after an admin has looked at it.') : '');
      left.textContent = limits && !full && limits.left <= 3 ? T('{0} left today', R.plural(limits.left, 'upload', 'uploads')) : '';
      left.classList.toggle('hidden', !left.textContent);
      send.disabled = Boolean(full) || state.sending;
    }
    draw();
    if (share) share.box.addEventListener('change', draw);

    function clear() {
      turn += 1;
      ready = null;
      if (worn) worn.clear();
      flat.classList.add('hidden');
      flat.textContent = '';
    }
    file.addEventListener('change', function () {
      var picked = file.files[0];
      clear();
      say('');
      if (!picked) return;
      var mine = turn;
      if (!name.value.trim() || name.value === given) name.value = given = picked.name.replace(/\.[^.]*$/, '').replace(/[_\s]+/g, ' ').trim().slice(0, name.maxLength);
      (rules.prepare ? rules.prepare(picked) : S.base64(picked).then(function (data) { return { data: data }; })).then(function (opened) {
        if (mine !== turn) return;
        ready = opened;
        if (worn) worn.show(opened.picture);
        else if (opened.picture) { flat.appendChild(opened.picture); flat.classList.remove('hidden'); }
      }).catch(function (failed) {
        if (mine !== turn) return;
        file.value = '';
        say(failed.message === 'unreadable' ? T('That file can’t be read.') : failed.message);
      });
    });

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (state.sending) return;
      say('');
      if (!ready) { say(T('Choose a file.')); file.focus(); return; }
      if (!name.value.trim()) { say(T('Give it a name.')); name.focus(); return; }
      state.sending = true;
      send.textContent = T('Uploading');
      draw();
      R.call('POST', 'user-assets', { type: kind.type, name: name.value.trim(), file: ready.data, share: Boolean(share && share.box.checked) }).then(function (result) {
        state.sending = false;
        send.textContent = T('Upload');
        if (!result.ok) { draw(); say(result.data.error || T('That did not work. Try again.')); return; }
        clear();
        form.reset();
        R.feedback(result.data.item.status === 'pending' ? T('Uploaded. An admin looks at it now.') : T('Uploaded.'), true);
        onDone(result.data.item);
        draw();
      });
    });
    form.redraw = draw;
    return form;
  }

  function notForSale() { return el('span', 'dv-off', T('Not for sale')); }

  function itemRow(item, page, removed) {
    var clothes = S.KINDS[S.kindOf(item.type)].page === 'catalog';
    var plugin = item.type === 38;
    var up = item.status === 'approved';
    var picture = S.picture(item);
    if (item.type === 3 && item.file) picture.appendChild(S.playButton(item.file, item.name));
    var menu = [[T('Configure'), S.configureOf(item)]];
    if (clothes && up && item.forSale) menu.push([T('Advertise'), function () { page.promote('item', item.id); }]);
    menu.push([T('Copy ID'), function () { copied(item.id); }]);
    if (item.type === 13 && item.image) menu.push([T('Copy picture ID'), function () { copied(item.image); }]);
    menu.push([T('Delete'), function () { S.remove(item).then(function (gone) { if (gone) removed(item); }); }]);
    var under = [S.stateNode(item)];
    if (item.status === 'rejected') under.push(item.reason || null);
    else {
      if (!clothes && !plugin && up) under.push(el('em', item.shared ? 'dv-on' : null, item.shared ? T('Shared') : T('Private')));
      under.push(created(item.at));
    }
    return row({
      picture: picture, name: item.name, href: S.pageOf(item), under: under, menu: menu,
      numbers: clothes ? [[T('Total Sales:'), item.sales], [T('Last 7 days:'), item.sales7]] : item.shared || item.taken ? [[T('Taken:'), item.taken]] : [],
      actions: [clothes && up ? (item.forSale ? R.priceNode(item.price) : notForSale()) : null],
    });
  }

  function uploads(main, page, view) {
    var kind = S.KINDS[view];
    var state = { limits: null, trusted: false, sending: false };
    var title = el('h2', null, T('Create {0}', kind.one));
    if (kind.page === 'catalog') title.appendChild(add(el('small'), T('Don’t know how?') + ' ', R.a('/help#clothes', null, T('Click here'))));
    var body = el('div');
    var items = [];
    var form = uploadForm(view, state, function (item) {
      items.unshift(item);
      if (state.limits) { state.limits.left -= 1; if (item.status === 'pending') state.limits.waiting += 1; }
      draw();
    });
    add(main, title, form, el('h2', null, kind.many), body);
    function draw() {
      form.redraw();
      body.textContent = '';
      body.appendChild(rows(items, function (item) { return itemRow(item, page, removed); }, T('Nothing here yet.')));
    }
    function removed(item) {
      items = items.filter(function (one) { return one !== item; });
      draw();
      load(true);
    }
    function load(fresh) {
      page.ask('user-assets?type=' + kind.type, body, function (data) {
        state.limits = data.limits;
        state.trusted = data.trusted;
        if (!kind.also) { items = data.items; draw(); return; }
        page.ask('user-assets?type=' + kind.also, body, function (more) {
          items = data.items.concat(more.items).sort(function (a, b) { return b.id - a.id; });
          draw();
        }, fresh);
      }, fresh);
    }
    load();
  }

  // show(root, view, page) with page:
  //   ask(path, body, draw, fresh)   asks the server and draws, or says in body what is wrong
  //   games(body, draw)              the same for creator/games
  //   ads(main)                      draws User Ads into main
  //   promote(kind, id)              the dialog for an ad, filled in
  function show(root, view, page) {
    var main = frame(root, view);
    if (S.KINDS[view]) uploads(main, page, view);
    else ({ games: games, places: places, passes: passes, badges: badges, ads: function () { page.ads(main); } })[view](main, page);
  }

  function groups(root) {
    root.textContent = '';
    add(root, S.top('groups'), add(el('div', 'dv-body'), add(el('section', 'dv-main'), el('p', 'dv-empty', T('Groups can’t own games or items here.')))));
  }

  window.DevelopCreations = { row: row, rows: rows, show: show, groups: groups, viewOf: viewOf, addressOf: addressOf };
})();
