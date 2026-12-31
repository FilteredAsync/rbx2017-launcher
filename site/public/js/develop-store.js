// What the pages about things players make share (js/develop-creations.js,
// js/develop-configure.js, js/develop-library.js): the kinds of things, the
// tabs over the pages, pictures, the sound button, states and files.
// window.DevelopStore. The data is lib/store.js's /api/user-assets and
// /api/library.
(function () {
  'use strict';

  var R = window.Rbx;
  var el = R.el;
  var add = R.add;

  // The kinds by the name in the address. type: Roblox's number for it (also:
  // one more it lists), one: what one is called, page: where it is shown.
  var KINDS = {
    models: { type: 10, one: T('Model'), many: T('Models'), page: 'library', shares: true },
    decals: { type: 13, one: T('Decal'), many: T('Decals'), page: 'library', shares: true },
    audio: { type: 3, one: T('Audio'), many: T('Audio'), page: 'library', shares: true },
    animations: { type: 24, one: T('Animation'), many: T('Animations'), page: 'library', shares: true },
    meshes: { type: 4, also: 40, one: T('Mesh'), many: T('Meshes'), page: 'library', shares: true },
    shirts: { type: 11, one: T('Shirt'), many: T('Shirts'), page: 'catalog' },
    tshirts: { type: 2, one: T('T-Shirt'), many: T('T-Shirts'), page: 'catalog' },
    pants: { type: 12, one: T('Pants'), many: T('Pants'), page: 'catalog' },
    plugins: { type: 38, one: T('Plugin'), many: T('Plugins'), page: null },
  };
  function kindOf(type) {
    return Object.keys(KINDS).filter(function (key) { return KINDS[key].type === type || KINDS[key].also === type; })[0] || null;
  }

  // Our own line drawings for things without a picture, 24 x 24.
  var ICONS = {
    games: 'M4 5h16v14H4zM4 9h16M10 12.5v4l3.5-2z',
    models: 'M12 3.5l7.5 4.2v8.6L12 20.5l-7.5-4.2V7.7zM4.5 7.7L12 12l7.5-4.3M12 12v8.5',
    decals: 'M4 5h16v14H4zM4 16l5-5 4 4 2.5-2.5L20 17M15.5 8.2a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z',
    audio: 'M9 17.5V6l10-2v11.5M6.5 15a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM16.5 13a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
    animations: 'M13.5 3.5a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6zM5 11l4-2.5 4 1-2 5 3.5 2.5.5 4M11 14.5L8.5 18 5 18.5M13 9.5l2 2.5 3.5.5',
    meshes: 'M12 3.5l8 6-3 10H7l-3-10zM4 9.5h16M12 3.5L8.5 9.5l3.5 10 3.5-10z',
    shirts: 'M8 4l-5 3 2 4 2-1v10h10V10l2 1 2-4-5-3a4 4 0 0 1-8 0z',
    tshirts: 'M8 4l-5 3 2 4 2-1v10h10V10l2 1 2-4-5-3a4 4 0 0 1-8 0zM9.5 12h5v4h-5z',
    pants: 'M7 4h10l1.5 16h-5L12 10l-1.5 10h-5zM7 7h10',
    plugins: 'M9 4v4M15 4v4M6 8h12v4a6 6 0 0 1-12 0zM12 18v3',
    passes: 'M3.5 7h17v3.2a1.9 1.9 0 0 0 0 3.6V17h-17v-3.2a1.9 1.9 0 0 0 0-3.6zM14.5 7v2M14.5 11v2M14.5 15v2',
    badges: 'M12 3.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM9 14.7L7.5 21l4.5-2.3 4.5 2.3-1.5-6.3',
    pause: 'M8.5 5v14M15.5 5v14',
    gear: 'M10.2 3.5h3.6l.5 2.4 1.7.9 2.3-.8 1.8 3.1-1.8 1.6v2l1.8 1.6-1.8 3.1-2.3-.8-1.7.9-.5 2.4h-3.6l-.5-2.4-1.7-.9-2.3.8-1.8-3.1 1.8-1.6v-2L3.9 9.1 5.7 6l2.3.8 1.7-.9zM12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z',
  };
  function icon(name) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'dv-icon');
    svg.setAttribute('aria-hidden', 'true');
    var path = document.createElementNS(ns, 'path');
    path.setAttribute('d', ICONS[name] || ICONS.models);
    svg.appendChild(path);
    return svg;
  }

  // "Develop" and its tabs. Only the pages of develop.html change places
  // without loading again (js/develop.js).
  var TABS = [['creations', T('My Creations'), '/develop'], ['groups', T('Group Creations'), '/develop?view=groups'], ['library', T('Library'), '/develop/library'], ['revenue', T('Revenue'), '/develop?view=revenue', 'radon-only']];
  function top(current) {
    var box = document.createDocumentFragment();
    var nav = el('nav', 'dv-tabs');
    nav.setAttribute('aria-label', T('Develop'));
    TABS.forEach(function (entry) {
      var link = R.a(entry[2], entry[3] || null, entry[1]);
      if (entry[0] === current) link.setAttribute('aria-current', 'page');
      nav.appendChild(link);
    });
    box.appendChild(el('h1', 'dv-title', T('Develop')));
    box.appendChild(nav);
    return box;
  }

  // Where an item is shown: the catalog, the Library, or its settings while
  // there is no page to see yet.
  function pageOf(item) {
    var kind = KINDS[kindOf(item.type)] || {};
    var open = kind.page === 'catalog' ? item.status === 'approved' : kind.page === 'library' && item.shared && item.status !== 'rejected';
    return open ? '/' + kind.page + '/' + item.id + '/' + R.slug(item.name) : configureOf(item);
  }
  function configureOf(item) { return '/develop/configure?id=' + item.id; }

  // An item's picture, or the drawing of its kind. A sound gets a button that
  // plays it; nothing plays by itself.
  function picture(item, className) {
    var box = el('span', className || 'dv-pic');
    var kind = kindOf(item.type);
    var none = function () { box.classList.add('none'); box.insertBefore(icon(kind), box.firstChild); };
    if (item.thumb) {
      var img = el('img');
      img.alt = '';
      img.loading = 'lazy';
      img.addEventListener('error', function () { img.remove(); none(); });
      img.src = item.thumb;
      box.appendChild(img);
    } else none();
    return box;
  }

  // ---- sounds: one at a time ----
  var audio = null; // the one <audio> of the page
  var playing = null; // { url, changed(state, at, length) }
  function stopSound() {
    if (!playing) return;
    var was = playing;
    playing = null;
    audio.pause();
    audio.removeAttribute('src');
    was.changed('stopped', 0, 0);
  }
  function startSound(url, changed) {
    stopSound();
    if (!audio) {
      audio = new Audio();
      audio.preload = 'none';
      audio.volume = 0.5;
      audio.addEventListener('timeupdate', function () { if (playing) playing.changed('playing', audio.currentTime, audio.duration || 0); });
      audio.addEventListener('playing', function () { if (playing) playing.changed('playing', audio.currentTime, audio.duration || 0); });
      audio.addEventListener('ended', stopSound);
      audio.addEventListener('error', function () { if (playing) { stopSound(); R.feedback(T('This sound can’t be played.')); } });
    }
    playing = { url: url, changed: changed };
    changed('loading', 0, 0);
    audio.src = url;
    var started = audio.play();
    if (started) started.catch(function () { /* stopped again, or the error above */ });
  }
  function clock(seconds) {
    var whole = Math.max(0, Math.round(seconds || 0));
    return Math.floor(whole / 60) + ':' + ('0' + whole % 60).slice(-2);
  }

  // The round button over a sound's picture.
  function playButton(url, name) {
    var node = el('button', 'dv-play');
    node.type = 'button';
    function draw(state) {
      node.textContent = '';
      node.classList.toggle('on', state !== 'stopped');
      node.setAttribute('aria-label', state === 'stopped' ? T('Play {0}', name) : T('Stop {0}', name));
      node.appendChild(state === 'stopped' ? R.icon('play') : icon('pause'));
    }
    draw('stopped');
    node.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (playing && playing.owner === node) { stopSound(); return; }
      startSound(url, function (state) { if (node.now !== state) { node.now = state; draw(state); } });
      playing.owner = node;
    });
    return node;
  }

  // The bar on a sound's own page: the button, where it is, and its length.
  function player(url, name, seconds) {
    var box = el('div', 'dv-player');
    var play = el('button', 'dv-play');
    var line = el('input');
    var time = el('span', 'dv-time');
    play.type = 'button';
    line.type = 'range';
    line.min = 0;
    line.max = 1000;
    line.value = 0;
    line.disabled = true;
    line.setAttribute('aria-label', T('Position'));
    var length = seconds || 0;
    var held = false;
    function draw(state, at, all) {
      var on = state !== 'stopped';
      if (all > 0 && isFinite(all)) length = all;
      if (box.now !== state) {
        box.now = state;
        play.textContent = '';
        play.setAttribute('aria-label', on ? T('Stop {0}', name) : T('Play {0}', name));
        play.appendChild(on ? icon('pause') : R.icon('play'));
      }
      line.disabled = !on;
      if (!held) line.value = length ? at / length * 1000 : 0;
      time.textContent = clock(at) + ' / ' + (length ? clock(length) : '-');
    }
    draw('stopped', 0, 0);
    play.addEventListener('click', function () {
      if (playing && playing.owner === box) { stopSound(); return; }
      startSound(url, draw);
      playing.owner = box;
    });
    line.addEventListener('input', function () { held = true; });
    line.addEventListener('change', function () {
      held = false;
      if (playing && playing.owner === box && length) audio.currentTime = line.value / 1000 * length;
    });
    return add(box, play, line, time);
  }

  // ---- states ----
  // Pending, Turned down with why, or null for what is up.
  function stateNode(item) {
    if (item.status === 'pending') return el('em', 'dv-wait', T('Pending'));
    if (item.status === 'rejected') return el('em', 'dv-no', T('Turned down'));
    return null;
  }

  // Asks, then deletes. -> Promise<true when it is gone>
  function remove(item) {
    var kind = KINDS[kindOf(item.type)] || { one: 'item' };
    var text = item.sales || item.taken ? (kind.page === 'catalog' ? T('It leaves the Catalog. Players who have it keep it.') : T('It leaves the Library. Players who have it keep it.')) : T('This can’t be undone.');
    return R.confirmBox({ title: T('Delete {0}?', item.name), text: text, yes: T('Delete'), no: T('Cancel'), className: 'btn-primary' }).then(function (yes) {
      if (!yes) return false;
      return R.call('DELETE', 'user-assets/' + item.id).then(function (result) {
        R.feedback(result.ok ? T('Deleted.') : result.data.error || T('That did not work. Try again.'), result.ok);
        return result.ok;
      });
    });
  }

  // A file's bytes as base64.
  function base64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result).replace(/^data:[^,]*,/, '')); };
      reader.onerror = function () { reject(new Error('unreadable')); };
      reader.readAsDataURL(file);
    });
  }

  window.addEventListener('pagehide', stopSound);
  window.DevelopStore = {
    KINDS: KINDS, kindOf: kindOf, icon: icon, top: top, pageOf: pageOf, configureOf: configureOf, picture: picture,
    playButton: playButton, player: player, stopSound: stopSound, clock: clock, stateNode: stateNode, remove: remove, base64: base64,
  };
})();
