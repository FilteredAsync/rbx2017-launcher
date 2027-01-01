// The avatar page: your character in 3D (avatar3d.js, the launcher's own),
// what you wear, R6 or R15, body colors and outfits. Every change is saved
// and then drawn as your new picture. Browsers without WebGL show the last
// picture instead; the launcher draws the next one.
(function () {
  'use strict';
  var R = window.Rbx;
  var $ = R.$, el = R.el, add = R.add, a = R.a, button = R.button;

  // What goes together, the launcher's own rules (Launcher/renderer/avatareditor.js):
  // one of these, three hats, three gear, ten accessories in all.
  var SINGLE = [2, 11, 12, 17, 18, 27, 28, 29, 30, 31];
  var ACCESSORIES = [8, 41, 42, 43, 44, 45, 46, 47];
  var BODY = [17, 27, 28, 29, 30, 31];
  var GEAR = 19;
  function has(list, value) { return list.indexOf(value) !== -1; }

  // Each tab drops a menu, in groups: [key, name, [[group's name, [[key, name]]]]].
  var TABS = [
    ['recent', T('Recent'), [['', [['all', T('All Items')], ['wearing', T('Wearing')]]]]],
    ['clothing', T('Clothing'), [
      [T('Accessories'), [['hats', T('Hat')], ['hair', T('Hair')], ['face', T('Face')], ['neck', T('Neck')], ['shoulder', T('Shoulders')], ['front', T('Front')], ['back', T('Back')], ['waist', T('Waist')]]],
      [T('Clothes'), [['shirts', T('Shirts')], ['pants', T('Pants')], ['tshirts', T('T-Shirts')]]],
      [T('Gear'), [['gear', T('Gear')]]]]],
    ['body', T('Body'), [
      [T('Body'), [['colors', T('Skin Tone')], ['faces', T('Faces')], ['heads', T('Heads')]]],
      [T('Body Parts'), [['torsos', T('Torsos')], ['leftarms', T('Left Arms')], ['rightarms', T('Right Arms')], ['leftlegs', T('Left Legs')], ['rightlegs', T('Right Legs')]]],
      [T('Packages'), [['packages', T('Packages')]]]]],
    ['outfits', T('Costumes'), []],
  ];
  // Where the catalog has more of it.
  function catalogPlace(key) {
    if (has(['shirts', 'pants', 'tshirts'], key)) return 'category=clothing&sub=' + key;
    if (key === 'gear') return 'category=gear';
    if (has(['faces', 'heads'], key)) return 'category=bodyparts&sub=' + key;
    if (has(['packages', 'torsos', 'leftarms', 'rightarms', 'leftlegs', 'rightlegs'], key)) return 'category=bodyparts&sub=packages';
    return has(['all', 'wearing'], key) ? '' : 'category=accessories&sub=' + key;
  }
  var FIRST = 30; // tiles before See More
  // The 2017 client's palette: BrickColor number, color, name.
  var COLORS = [
    [361, '#564236', 'Dirt brown'], [192, '#694028', 'Reddish brown'], [217, '#7C5C46', 'Brown'], [153, '#957977', 'Sand red'], [359, '#AF9483', 'Linen'], [352, '#C7AC78', 'Burlap'],
    [5, '#D7C59A', 'Brick yellow'], [101, '#DA867A', 'Medium red'], [1007, '#A34B4B', 'Dusty Rose'], [1014, '#AA5500', 'CGA brown'], [38, '#A05F35', 'Dark orange'], [18, '#CC8E69', 'Nougat'],
    [125, '#EAB892', 'Light orange'], [1030, '#FFCC99', 'Pastel brown'], [133, '#D5733D', 'Neon orange'], [106, '#DA8541', 'Bright orange'], [105, '#E29B40', 'Br. yellowish orange'], [1017, '#FFAF00', 'Deep orange'],
    [24, '#F5CD30', 'Bright yellow'], [334, '#F8D96D', 'Daisy orange'], [226, '#FDEA8D', 'Cool yellow'], [141, '#27462D', 'Earth green'], [1021, '#3A7D15', 'Camo'], [28, '#287F47', 'Dark green'],
    [37, '#4B974B', 'Bright green'], [310, '#5B9A4C', 'Shamrock'], [317, '#7C9C6B', 'Moss'], [119, '#A4BD47', 'Br. yellowish green'], [1011, '#002060', 'Navy blue'], [1012, '#2154B9', 'Deep blue'],
    [1010, '#0000FF', 'Really blue'], [23, '#0D69AC', 'Bright blue'], [305, '#527CAE', 'Steel blue'], [102, '#6E99CA', 'Medium blue'], [45, '#B4D2E4', 'Light blue'], [107, '#008F9C', 'Bright bluish green'],
    [1018, '#12EED4', 'Teal'], [1027, '#9FF3E9', 'Pastel blue-green'], [1019, '#00FFFF', 'Toothpaste'], [1013, '#04AFEC', 'Cyan'], [11, '#80BBDC', 'Pastel Blue'], [1024, '#AFDDFF', 'Pastel light blue'],
    [104, '#6B327C', 'Bright violet'], [1023, '#8C5B9F', 'Lavender'], [321, '#A75E9B', 'Lilac'], [1015, '#AA00AA', 'Magenta'], [1031, '#6225D1', 'Royal purple'], [1006, '#B480FF', 'Alder'],
    [1026, '#B1A7FF', 'Pastel violet'], [21, '#C4281C', 'Bright red'], [1004, '#FF0000', 'Really red'], [1032, '#FF00BF', 'Hot pink'], [1016, '#FF66CC', 'Pink'], [330, '#FF98DC', 'Carnation pink'],
    [9, '#E8BAC8', 'Light reddish violet'], [1025, '#FFC9C9', 'Pastel orange'], [364, '#5A4C42', 'Dark taupe'], [351, '#BC9B5D', 'Cork'], [1008, '#C1BE42', 'Olive'], [29, '#A1C48C', 'Medium green'],
    [1022, '#7F8E64', 'Grime'], [151, '#789082', 'Sand green'], [135, '#74869D', 'Sand blue'], [1020, '#00FF00', 'Lime green'], [1028, '#CCFFCC', 'Pastel green'], [1009, '#FFFF00', 'New Yeller'],
    [1029, '#FFFFCC', 'Pastel yellow'], [1003, '#111111', 'Really black'], [26, '#1B2A35', 'Black'], [199, '#635F62', 'Dark stone grey'], [194, '#A3A2A5', 'Medium stone grey'], [1002, '#CDCDCD', 'Mid gray'],
    [208, '#E5E4DF', 'Light stone grey'], [1, '#F2F3F3', 'White'], [1001, '#F8F8F8', 'Institutional white'],
  ];
  // The thirty of the plain page, five to a row; Advanced has all of them, part by part.
  var BASIC = [364, 217, 359, 18, 125, 361, 192, 351, 352, 5, 153, 1007, 101, 1025, 330, 135, 305, 11, 1026, 321, 107, 310, 317, 29, 105, 24, 334, 199, 1002, 1001];
  var PARTS = [['HeadColor', T('Head'), 'p-head'], ['TorsoColor', T('Torso'), 'p-torso'], ['RightArmColor', T('Right Arm'), 'p-rarm'], ['LeftArmColor', T('Left Arm'), 'p-larm'], ['RightLegColor', T('Right Leg'), 'p-rleg'], ['LeftLegColor', T('Left Leg'), 'p-lleg']];
  function hexOf(id) {
    var found = COLORS.filter(function (c) { return c[0] === Number(id); })[0];
    return found ? found[1] : '#A3A2A5';
  }

  var LATER = T('Your picture updates when you open the launcher.');
  window.AVATAR3D_FROM = {
    item: function (id) { return '/api/look/item/' + id; },
    asset: function (id) { return '/api/look/asset/' + id; },
    client: function (name) { return '/api/look/client/' + name; },
  };

  function page() {
    var root = $('avatar-root');
    root.appendChild(R.loadingState());
    R.signedInOnly(root).then(function (me) {
      if (!me) return;
      Promise.all([R.call('GET', 'my/avatar'), R.call('GET', 'my/outfits')]).then(function (both) {
        root.textContent = '';
        if (!both[0].ok) { root.appendChild(R.emptyState(both[0].data.error || T('Could not load your avatar.'))); return; }
        draw(both[0].data, both[1].ok ? both[1].data : { outfits: [], max: 0 }, me);
      });
    });

    function draw(avatar, saved, me) {
      var userId = me.account.userId;
      var tab = 'recent';
      var part = { recent: 'all', clothing: 'hats', body: 'colors', outfits: '' };
      var chosenPart = 'all';
      var advanced = false; // every color, and the body's parts one by one
      var saveTimer = null;

      // Left: the picture and the body in its colors.
      var picture = el('div', 'avatar-picture section-content');
      var note = el('p', 'avatar-note');
      var view = null;
      var drawn = 0; // goes up with every redraw asked for, so only the last one is sent
      function say(text, kind) { note.textContent = text || ''; note.className = 'avatar-note' + (kind ? ' ' + kind : ''); }
      var figure = el('div', 'body-figure');
      figure.setAttribute('aria-hidden', 'true');
      PARTS.forEach(function (p) { figure.appendChild(el('i', p[2])); });
      var left = add(el('div', 'avatar-left'), picture);
      if (window.Avatar3D) {
        var canvas = el('canvas', 'avatar-canvas');
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', T('Your avatar'));
        picture.appendChild(canvas);
        view = window.Avatar3D.create(canvas);
        if (!view.works) { canvas.remove(); view = null; }
      }
      if (view) R.turnable(canvas, view);
      else {
        var img = el('img');
        img.alt = T('Your avatar');
        img.src = R.avatarUrl(userId);
        img.addEventListener('error', function () { img.classList.add('hidden'); say(LATER); });
        picture.appendChild(img);
      }
      picture.appendChild(note);
      // The hats you wear, over the picture: a click takes one off.
      var slots = picture.appendChild(el('div', 'worn-hats'));
      if (view) picture.appendChild(flatButton());
      var types = el('div', 'button-group avatar-types');
      types.title = T('Some games choose for you');
      ['R6', 'R15'].forEach(function (type) {
        types.appendChild(button(type, 'btn-secondary btn-sm', function () {
          if (avatar.avatarType === type) return;
          avatar.avatarType = type;
          save();
        }));
      });
      if (avatar.avatarType) picture.appendChild(types);
      if (view) left.appendChild(add(el('p', 'avatar-redraw text-secondary'), el('span', null, T('Avatar isn\'t loading correctly?')), button(T('Redraw'), 'btn-secondary btn-xs', function () { redraw(T('Redrawn.')); })));
      var bar = el('nav', 'rbx-tabs');
      bar.setAttribute('aria-label', T('Avatar'));
      var drop = el('div', 'avatar-drop hidden');
      var dropFor = null;
      var tabs = add(el('div', 'avatar-tabs'), bar, drop);
      var crumb = el('p', 'avatar-crumb');
      var panel = el('div', 'avatar-panel');
      root.appendChild(add(el('div', 'avatar-layout'), left, add(el('div', 'avatar-right'), tabs, crumb, panel)));
      var leaving = null;
      tabs.addEventListener('mouseleave', function () { leaving = setTimeout(closeDrop, 200); });
      tabs.addEventListener('mouseenter', function () { clearTimeout(leaving); });
      document.addEventListener('click', function (event) { if (!tabs.contains(event.target)) closeDrop(); });
      document.addEventListener('keydown', function (event) { if (event.key === 'Escape') closeDrop(); });

      // 3D or the flat picture others see.
      function flatButton() {
        var flat = null;
        var turn = button(T('2D'), 'btn-secondary view-3d', function () {
          if (!flat) {
            flat = el('img', 'hidden');
            flat.alt = T('Your avatar');
            picture.insertBefore(flat, canvas);
          }
          var showing = flat.classList.toggle('hidden') === false;
          if (showing) flat.src = R.avatarUrl(userId, 420);
          canvas.classList.toggle('hidden', showing);
          turn.textContent = showing ? T('3D') : T('2D');
        });
        return turn;
      }

      function closeDrop() {
        dropFor = null;
        drop.classList.add('hidden');
        Array.prototype.forEach.call(bar.children, function (one) { if (one.hasAttribute('aria-expanded')) one.setAttribute('aria-expanded', 'false'); });
      }
      function openDrop(entry, link) {
        if (dropFor === entry[0]) return;
        closeDrop();
        if (!entry[2].length) return;
        dropFor = entry[0];
        link.setAttribute('aria-expanded', 'true');
        drop.textContent = '';
        entry[2].forEach(function (group) {
          var row = add(el('div', 'drop-row'), group[0] ? el('span', 'drop-name', group[0]) : null);
          var list = el('div', 'drop-list');
          group[1].forEach(function (sub) {
            var pick = button(sub[1], '', function () { tab = entry[0]; part[tab] = sub[0]; closeDrop(); show(); });
            pick.className = 'drop-item';
            if (tab === entry[0] && part[tab] === sub[0]) pick.setAttribute('aria-current', 'true');
            list.appendChild(pick);
          });
          drop.appendChild(add(row, list));
        });
        drop.classList.remove('hidden');
      }

      function drawHats() {
        slots.textContent = '';
        var hats = avatar.assets.filter(function (asset) { return asset.typeId === 8; });
        for (var i = 0; i < 3; i++) {
          if (!hats[i]) { slots.appendChild(add(el('span', 'worn-hat empty'), R.icon('hat'))); continue; }
          slots.appendChild(hatButton(hats[i]));
        }
      }
      function hatButton(hat) {
        var node = add(el('button', 'worn-hat'), R.items.picture({ id: hat.id, kind: 'asset', name: hat.name, typeId: 8 }, 'worn-hat-picture'));
        node.type = 'button';
        node.title = T('Take off {0}', hat.name || T('Hat'));
        node.setAttribute('aria-label', node.title);
        node.addEventListener('click', function () { wear({ id: hat.id, typeId: 8, name: hat.name }); show(); });
        return node;
      }

      // What you wear now, on the page: the body's colors, R6 or R15, the character.
      function paint() {
        PARTS.forEach(function (p, index) { figure.children[index].style.background = hexOf(avatar.bodyColors[p[0]]); });
        drawHats();
        types.childNodes.forEach(function (one) { one.setAttribute('aria-pressed', one.textContent === avatar.avatarType ? 'true' : 'false'); });
        return view ? view.show(avatar) : Promise.resolve();
      }

      // Draws your picture again and sends it: games, friends and the launcher show it from the server.
      function redraw(done) {
        if (!view) { say(LATER); return Promise.resolve(); }
        var mine = ++drawn;
        say(T('Drawing…'));
        var send = function (blob, head) {
          return fetch('/api/my/avatar/image' + (head ? '?head=1' : ''), { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'image/png' }, body: blob })
            .then(function (response) { return response.ok ? response.json() : Promise.reject(new Error('not saved')); });
        };
        return view.show(avatar).then(function () { return Promise.all([view.snapshot('full', 420), view.snapshot('head', 420)]); }).then(function (shots) {
          if (mine !== drawn) return null;
          return send(shots[0], false).then(function (sent) {
            // Servers before 2.4.0 would take the head for the whole avatar.
            return sent.soon === undefined ? sent : send(shots[1], true);
          }).then(function (sent) {
            if (mine !== drawn) return;
            R.newAvatar(userId);
            say(done || T('Saved'), 'good');
            setTimeout(function () { if (mine === drawn) say(''); }, 2500);
            // The server is drawing a better one.
            if (sent.soon) [11000, 26000].forEach(function (after) { setTimeout(function () { if (mine === drawn) R.newAvatar(userId); }, after); });
          });
        }).catch(function () { if (mine === drawn) say(T('Your picture didn\'t save. Try Redraw.'), 'error'); });
      }

      function parts() { return { avatarType: avatar.avatarType, bodyColors: avatar.bodyColors, assets: avatar.assets }; }

      function worn(id) { return avatar.assets.some(function (asset) { return asset.id === String(id); }); }

      function save() {
        paint();
        drawn++;
        say(T('Saving…'));
        clearTimeout(saveTimer);
        saveTimer = setTimeout(function () {
          saveTimer = null;
          var mine = drawn;
          R.post('my/avatar', parts()).then(function (result) {
            if (mine !== drawn) return; // changed again since
            if (!result.ok) { say(result.data.error || T('Could not save your avatar.'), 'error'); return; }
            redraw();
          });
        }, 500);
      }

      function wear(item) {
        var id = String(item.id);
        if (worn(id)) { avatar.assets = avatar.assets.filter(function (asset) { return asset.id !== id; }); save(); return; }
        var list = avatar.assets.slice();
        function ofType(type) { return list.filter(function (asset) { return asset.typeId === type; }); }
        function without(gone) { list = list.filter(function (asset) { return gone.indexOf(asset) === -1; }); }
        if (item.typeId === 8 || item.typeId === GEAR) { if (ofType(item.typeId).length >= 3) without([ofType(item.typeId)[0]]); }
        else if (has(SINGLE, item.typeId) || has(ACCESSORIES, item.typeId)) without(ofType(item.typeId));
        if (has(ACCESSORIES, item.typeId)) {
          var all = list.filter(function (asset) { return has(ACCESSORIES, asset.typeId); });
          if (all.length >= 10) without([all[0]]);
        }
        list.push({ id: id, typeId: item.typeId, name: item.name || '' });
        avatar.assets = list;
        save();
      }

      // "Wear It" on an item's page (R.items.wearLink) brings its ID here.
      function wearChosen() {
        var id = null;
        try { id = sessionStorage.getItem('rbx2017.wear'); sessionStorage.removeItem('rbx2017.wear'); } catch (error) { /* nothing to wear */ }
        if (!/^\d{1,15}$/.test(id || '') || worn(id)) return;
        R.call('GET', 'item/' + id).then(function (result) {
          if (!result.ok || !result.data.owned || worn(id)) return;
          wear({ id: id, typeId: result.data.typeId, name: result.data.name });
          show();
        });
      }

      function wearPackage(item) {
        return R.call('GET', 'bundle/' + item.id).then(function (result) {
          var parts = (result.ok ? result.data.items : []).filter(function (p) { return has(BODY, p.typeId); });
          if (!parts.length) { R.feedback(result.data.error || T('This package has nothing to wear.')); return; }
          var on = parts.every(function (p) { return worn(p.id); });
          avatar.assets = avatar.assets.filter(function (asset) {
            return on ? !parts.some(function (p) { return p.id === asset.id; }) : !parts.some(function (p) { return p.typeId === asset.typeId; });
          }).concat(on ? [] : parts);
          save();
        });
      }

      function tile(item) {
        var node = el('button', 'item-card wear-card');
        node.type = 'button';
        node.title = item.name || '';
        function mark() { node.setAttribute('aria-pressed', item.kind !== 'bundle' && worn(item.id) ? 'true' : 'false'); }
        add(node, R.items.picture(item), el('span', 'item-card-name', item.name || T('Item {0}', item.id)));
        mark();
        node.addEventListener('click', function () {
          if (item.kind === 'bundle') { wearPackage(item); return; }
          wear(item);
          panel.querySelectorAll('.wear-card').forEach(function (other) { if (other.mark) other.mark(); });
          if (tab === 'recent' && part.recent === 'wearing') show();
        });
        node.mark = mark;
        return node;
      }

      function items(category) {
        var grid = el('div', 'item-cards');
        panel.appendChild(grid);
        function fill(list, empty) {
          grid.textContent = '';
          if (!list.length) { grid.appendChild(add(el('div', 'empty-state wide'), empty, category === 'wearing' ? null : add(el('p'), a('/catalog', 'btn btn-secondary btn-sm', T('Shop'))))); return; }
          function next(from, count) {
            list.slice(from, from + count).forEach(function (item) { grid.appendChild(tile(item)); });
            if (list.length <= from + count) return;
            var more = button(T('See More'), 'btn-secondary see-more', function () { more.remove(); next(from + count, 60); });
            panel.insertBefore(more, grid.nextSibling);
          }
          next(0, FIRST);
        }
        if (category === 'wearing') { fill(avatar.assets.map(function (asset) { return { id: asset.id, kind: 'asset', name: asset.name, typeId: asset.typeId }; }), T('You are wearing nothing.')); return; }
        grid.appendChild(R.loadingState());
        R.getJson('inventory/' + userId + '?category=' + category + '&mine=1').then(function (result) {
          if (!grid.isConnected) return;
          if (!result.ok || !result.data) { fill([], T('Could not load your items.')); return; }
          fill(result.data.items.filter(function (item) { return item.kind === 'bundle' || has(SINGLE, item.typeId) || has(ACCESSORIES, item.typeId) || item.typeId === GEAR; }).slice(0, 200), T('You own none of these.'));
        });
        recommended(category, grid);
      }

      // Five more of the kind from the catalog, ones you do not own.
      function recommended(category, grid) {
        var place = catalogPlace(category);
        if (!place) return;
        R.call('GET', 'catalog/search?' + place).then(function (result) {
          var others = (result.ok && Array.isArray(result.data.items) ? result.data.items : []).filter(function (item) { return item.owned !== true; }).slice(0, 5);
          if (!others.length || !grid.isConnected) return;
          var list = el('ul', 'item-cards');
          others.forEach(function (item) { list.appendChild(R.items.card(item, true, 'li')); });
          panel.appendChild(add(el('section', 'section recommended'), R.sectionHead(T('Recommended'), '/catalog?' + place), list));
        });
      }

      function colors() {
        var picks = el('div', 'part-picks');
        var swatches = el('div', 'swatches');
        [['all', T('All')]].concat(PARTS).forEach(function (p) {
          var pick = button(p[1], 'btn-secondary btn-sm', function () { chosenPart = p[0]; show(); });
          pick.setAttribute('aria-pressed', chosenPart === p[0] ? 'true' : 'false');
          picks.appendChild(pick);
        });
        COLORS.forEach(function (c) {
          var on = chosenPart === 'all' ? PARTS.every(function (p) { return Number(avatar.bodyColors[p[0]]) === c[0]; }) : Number(avatar.bodyColors[chosenPart]) === c[0];
          swatches.appendChild(swatch(c, on, function (dot) {
            (chosenPart === 'all' ? PARTS.map(function (p) { return p[0]; }) : [chosenPart]).forEach(function (key) { avatar.bodyColors[key] = c[0]; });
            save();
            swatches.querySelectorAll('.swatch').forEach(function (other) { other.setAttribute('aria-pressed', other === dot ? 'true' : 'false'); });
          }));
        });
        add(panel, add(el('div', 'section-content skin-box'), figure, add(el('div'), picks, swatches)),
          button(T('Basic Colors'), 'btn-secondary btn-sm skin-more', function () { advanced = false; chosenPart = 'all'; show(); }));
      }

      function swatch(c, on, choose) {
        var dot = el('button', 'swatch');
        dot.type = 'button';
        dot.title = c[2];
        dot.setAttribute('aria-label', c[2]);
        dot.setAttribute('aria-pressed', on ? 'true' : 'false');
        dot.style.background = c[1];
        dot.addEventListener('click', function () { choose(dot); });
        return dot;
      }

      // The plain page: one color for the whole body.
      function basicColors() {
        var box = el('div', 'section-content skin-tones');
        BASIC.forEach(function (id) {
          var c = COLORS.filter(function (one) { return one[0] === id; })[0];
          box.appendChild(swatch(c, PARTS.every(function (p) { return Number(avatar.bodyColors[p[0]]) === id; }), function (dot) {
            PARTS.forEach(function (p) { avatar.bodyColors[p[0]] = id; });
            save();
            box.querySelectorAll('.swatch').forEach(function (other) { other.setAttribute('aria-pressed', other === dot ? 'true' : 'false'); });
          }));
        });
        add(panel, box, button(T('Advanced'), 'btn-secondary btn-sm skin-more', function () { advanced = true; show(); }));
      }

      function outfits() {
        var head = add(el('div', 'container-header'), el('p', 'text-secondary', T('{0} of {1}', saved.outfits.length, saved.max)), button(T('Create New Outfit'), 'btn-secondary btn-sm', function () {
          R.promptBox({ title: T('Create New Outfit'), label: T('Name'), max: 40, yes: T('Create') }).then(function (name) {
            if (name === null || !name.trim()) return;
            shot().then(function (image) { done(R.post('my/outfits', { name: name.trim(), image: image }), T('Outfit saved.')); });
          });
        }));
        panel.appendChild(head);
        if (!saved.outfits.length) { panel.appendChild(R.emptyState(T('No outfits yet. Create one from what you wear now.'))); return; }
        var grid = panel.appendChild(el('div', 'item-cards'));
        saved.outfits.forEach(function (outfit) {
          var card = el('div', 'item-card outfit-card');
          var use = el('button', 'outfit-use');
          use.type = 'button';
          var frame = el('span', 'item-card-thumb');
          var face = el('img');
          face.alt = '';
          face.src = '/api/outfit-image/' + userId + '/' + outfit.id;
          face.addEventListener('error', function () { face.remove(); });
          frame.appendChild(face);
          add(use, frame, el('span', 'item-card-name', outfit.name));
          use.addEventListener('click', function () {
            R.confirmBox({ title: T('Wear Outfit'), text: T('Change into “{0}”?', outfit.name), yes: T('Wear') }).then(function (yes) {
              if (!yes) return;
              R.post('my/outfits/' + outfit.id + '/wear').then(function (result) {
                if (!result.ok) { R.feedback(result.data.error || T('That did not work.')); return; }
                R.call('GET', 'my/avatar').then(function (fresh) { if (fresh.ok) { avatar = fresh.data; paint(); show(); redraw(); } });
                R.feedback(T('You are wearing “{0}”.', outfit.name), true);
              });
            });
          });
          add(card, use, R.moreMenu([
            [T('Rename'), function () {
              R.promptBox({ title: T('Rename Outfit'), label: T('Name'), value: outfit.name, max: 40, yes: T('Save') }).then(function (name) {
                if (name !== null && name.trim()) done(R.post('my/outfits/' + outfit.id + '/rename', { name: name.trim() }));
              });
            }],
            [T('Delete'), function () {
              R.confirmBox({ title: T('Delete Outfit'), text: T('Delete “{0}”?', outfit.name), yes: T('Delete'), className: 'btn-primary' }).then(function (yes) { if (yes) done(R.post('my/outfits/' + outfit.id + '/delete')); });
            }],
          ], T('Outfit options')));
          grid.appendChild(card);
        });
        function done(request, text) {
          request.then(function (result) {
            if (!result.ok) { R.feedback(result.data.error || T('That did not work.')); return; }
            if (text) R.feedback(text, true);
            R.call('GET', 'my/outfits').then(function (fresh) { if (fresh.ok) saved = fresh.data; show(); });
          });
        }
      }

      function show() {
        Array.prototype.forEach.call(bar.children, function (link, i) { if (TABS[i][0] === tab) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current'); });
        var now = TABS.filter(function (entry) { return entry[0] === tab; })[0];
        crumb.textContent = now[1];
        now[2].forEach(function (group) {
          group[1].forEach(function (sub) { if (sub[0] === part[tab]) add(crumb, el('span', 'crumb-arrow'), sub[1]); });
        });
        panel.textContent = '';
        if (tab === 'outfits') outfits();
        else if (part[tab] === 'colors') { if (advanced) colors(); else basicColors(); }
        else items(part[tab]);
      }

      // Your character as an outfit's picture ('' without WebGL).
      function shot() {
        if (!view) return Promise.resolve('');
        return view.show(avatar).then(function () { return view.snapshot('full', 420); }).then(function (blob) {
          return new Promise(function (resolve) {
            var reader = new FileReader();
            reader.onload = function () { resolve(String(reader.result).replace(/^data:[^,]*,/, '')); };
            reader.onerror = function () { resolve(''); };
            reader.readAsDataURL(blob);
          });
        }).catch(function () { return ''; });
      }

      TABS.forEach(function (entry) {
        var link = button(entry[1], '', function () {
          var again = tab === entry[0];
          // A mouse has opened the menu already by being here.
          if (again && dropFor === entry[0] && !link.hovered) { closeDrop(); return; }
          if (!again) { tab = entry[0]; show(); }
          openDrop(entry, link);
        });
        link.className = 'rbx-tab';
        if (entry[2].length) {
          link.setAttribute('aria-haspopup', 'true');
          link.setAttribute('aria-expanded', 'false');
          link.classList.add('drops');
        }
        link.addEventListener('pointerenter', function (event) {
          if (event.pointerType !== 'mouse') return;
          link.hovered = true;
          if (entry[2].length) openDrop(entry, link); else closeDrop();
        });
        link.addEventListener('pointerleave', function () { link.hovered = false; });
        bar.appendChild(link);
      });
      if (view) view.resize(); // now that the canvas is on the page
      paint();
      if (!avatar.hasImage || avatar.hasHead === false) redraw(); // never drawn, or changed where nothing could draw it
      show();
      wearChosen();
      // Leaving within half a second of a change still saves it.
      window.addEventListener('pagehide', function () {
        if (!saveTimer) return;
        clearTimeout(saveTimer);
        saveTimer = null;
        fetch('/api/my/avatar', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(parts()) }).catch(function () {});
      });
    }
  }

  R.pages({ avatar: page });
})();
