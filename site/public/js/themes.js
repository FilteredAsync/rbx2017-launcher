// Settings > Theme: Dark and Light, your own packs and the editor.
// Rbx.themeSettings(node) draws it.
(function () {
  'use strict';
  var R = window.Rbx;
  var el = R.el;

  // ---- themes: Dark and Light, your own packs (this browser only) and an editor ----
  // Packs are checked by js/themepack.js (CSS and pictures only: nothing that
  // runs or loads from elsewhere), kept in IndexedDB and never uploaded.
  var MAX_PACKS = 30;
  var EDITOR_COLORS = [
    ['--hdr', T('Header')], ['--hdr-text', T('Header text')], ['--page', T('Page')], ['--card', T('Cards')],
    ['--text', T('Text')], ['--muted', T('Second text')], ['--link', T('Links')], ['--accent', T('Blue buttons')],
    ['--play', T('Green buttons')], ['--side', T('Left column')], ['--side-text', T('Left column text')], ['--side-on-line', T('Chosen line')],
  ];
  var EDITOR_FONTS = [
    ['Source Sans', '"Source Sans Pro", "Source Sans 3", "Segoe UI", Arial, sans-serif'],
    ['Arial', 'Arial, Helvetica, sans-serif'],
    ['Helvetica', '"Helvetica Neue", Helvetica, Arial, sans-serif'],
    ['Segoe UI', '"Segoe UI", Tahoma, sans-serif'],
    ['Verdana', 'Verdana, Geneva, sans-serif'],
    ['Tahoma', 'Tahoma, Verdana, sans-serif'],
    ['Trebuchet', '"Trebuchet MS", Helvetica, sans-serif'],
    ['Georgia', 'Georgia, "Times New Roman", serif'],
    ['Comic Sans', '"Comic Sans MS", "Comic Sans", cursive'],
    ['Courier', '"Courier New", Courier, monospace'],
  ];

  function packStore(mode, work) {
    return new Promise(function (resolve, reject) {
      if (!window.SiteThemes || !window.indexedDB) { reject(new Error(T('This browser can’t keep themes.'))); return; }
      window.SiteThemes.openStore(function (db) {
        var tx = db.transaction('packs', mode);
        var out = work(tx.objectStore('packs'));
        tx.oncomplete = function () { resolve(out && 'result' in out ? out.result : out); };
        tx.onerror = function () { reject(tx.error || new Error(T('This browser can’t keep themes.'))); };
      }, function () { reject(new Error(T('This browser can’t keep themes.'))); });
    });
  }
  function listPacks() {
    return packStore('readonly', function (store) { return store.getAll(); }).then(function (list) {
      return (list || []).sort(function (a, b) { return (b.added || 0) - (a.added || 0); });
    }, function () { return []; });
  }

  function themeFileName(name) {
    return String(name || 'theme').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) + '.radontheme.json';
  }
  function downloadPack(pack) {
    var clean = {};
    ['rbx2017Theme', 'name', 'year', 'author', 'description', 'targets', 'base', 'dark', 'vars', 'css', 'assets', 'preview'].forEach(function (key) {
      if (pack[key] !== undefined) clean[key] = pack[key];
    });
    var url = URL.createObjectURL(new Blob([JSON.stringify(clean, null, 2)], { type: 'application/json' }));
    var link = el('a');
    link.href = url;
    link.download = themeFileName(pack.name);
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  // A small picture of a look, drawn from its own colors.
  function themePreview(base, nav, vars, picture) {
    var reset = el('span', 'theme-preview-wrap');
    reset.dataset.theme = 'web2017';
    var box = el('span', 'theme-preview');
    box.dataset.theme = base;
    box.dataset.nav = nav;
    Object.keys(vars || {}).forEach(function (name) { box.style.setProperty(name, vars[name]); });
    if (picture) {
      var img = el('img');
      img.alt = '';
      img.src = picture;
      box.appendChild(img);
    } else {
      var hdr = el('span', 'tp-hdr');
      hdr.appendChild(el('i'));
      hdr.appendChild(el('i'));
      hdr.appendChild(el('i'));
      box.appendChild(hdr);
      var side = el('span', 'tp-side');
      for (var i = 0; i < 4; i++) side.appendChild(el('i'));
      box.appendChild(side);
      var main = el('span', 'tp-main');
      main.appendChild(el('span', 'tp-title'));
      var cards = el('span', 'tp-cards');
      for (var j = 0; j < 3; j++) {
        var card = el('span', 'tp-card');
        card.appendChild(el('b'));
        card.appendChild(el('i'));
        card.appendChild(el('s'));
        cards.appendChild(card);
      }
      main.appendChild(cards);
      box.appendChild(main);
    }
    reset.appendChild(box);
    return reset;
  }

  // A color a fifth of the way to white (hover shades).
  function lighter(hex) {
    var n = parseInt(hex.slice(1), 16);
    return '#' + [16, 8, 0].map(function (shift) {
      var c = (n >> shift) & 255;
      return ('0' + Math.round(c + (255 - c) * 0.2).toString(16)).slice(-2);
    }).join('');
  }

  function themeSettings(root) {
    var Themes = window.SiteThemes;
    var section = el('div', 'theme-section');
    var builtins = el('div', 'theme-grid');
    section.appendChild(builtins);
    var mineTitle = el('h2', 'hidden', T('Your themes'));
    section.appendChild(mineTitle);
    var mine = el('div', 'theme-grid');
    section.appendChild(mine);
    var tools = el('div', 'theme-tools');
    var file = el('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.className = 'hidden';
    var importButton = el('button', 'btn btn-secondary btn-sm', T('Import a Theme'));
    importButton.type = 'button';
    importButton.addEventListener('click', function () { file.click(); });
    var makeButton = el('button', 'btn btn-secondary btn-sm', T('Make Your Own'));
    makeButton.type = 'button';
    var line = el('span', 'status-line');
    tools.appendChild(importButton);
    tools.appendChild(makeButton);
    tools.appendChild(file);
    tools.appendChild(line);
    section.appendChild(tools);
    var editorBox = el('div', 'section-content hidden');
    root.appendChild(section);
    root.appendChild(editorBox);
    if (!Themes) { line.textContent = T('Themes need a newer browser.'); return; }

    function say(text, kind) {
      line.textContent = text;
      line.className = 'status-line' + (kind ? ' ' + kind : '');
    }

    function card(name, note, preview, active, onUse, actions) {
      var node = el('div', 'theme-card');
      node.setAttribute('role', 'button');
      node.tabIndex = 0;
      node.setAttribute('aria-pressed', active ? 'true' : 'false');
      node.appendChild(preview);
      node.appendChild(el('span', 'theme-card-name', name));
      if (note) node.appendChild(el('span', 'theme-card-note', note));
      if (actions && actions.length) {
        var row = el('span', 'theme-card-actions');
        actions.forEach(function (action) {
          var button = el('button', 'btn btn-secondary btn-xs', action[0]);
          button.type = 'button';
          button.addEventListener('click', function (event) { event.stopPropagation(); action[1](); });
          row.appendChild(button);
        });
        node.appendChild(row);
      }
      node.addEventListener('click', onUse);
      node.addEventListener('keydown', function (event) {
        if (event.target === node && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onUse(); }
      });
      return node;
    }

    function draw() {
      var current = Themes.current();
      builtins.textContent = '';
      Themes.BUILTIN.forEach(function (theme) {
        builtins.appendChild(card(T(theme.name), theme.id === Themes.DEFAULT ? T('Default') : '',
          themePreview(theme.id, theme.nav, null, null), current === theme.id, function () {
            Themes.choose(theme.id);
            draw();
          }));
      });
      listPacks().then(function (packs) {
        mine.textContent = '';
        mineTitle.classList.toggle('hidden', !packs.length);
        packs.forEach(function (record) {
          var pack = record.pack;
          var base = Themes.find(pack.base) || Themes.find(Themes.DEFAULT);
          var picture = pack.preview && pack.assets ? pack.assets[pack.preview] : null;
          mine.appendChild(card(pack.name, pack.author ? T('By {0}', pack.author) : T('From {0}', base.name),
            themePreview(base.id, base.nav, record.compiled.vars, picture), current === Themes.CUSTOM + record.id, function () {
              Themes.choose(record.compiled);
              draw();
            }, [
              [T('Edit'), function () { openEditor(record); }],
              [T('Export'), function () { downloadPack(pack); }],
              [T('Remove'), function () {
                R.confirmBox({ title: T('Remove Theme'), text: T('Remove “{0}” from this browser?', pack.name), yes: T('Remove'), className: 'btn-primary' }).then(function (yes) {
                  if (!yes) return;
                  packStore('readwrite', function (store) { store.delete(record.id); }).then(function () {
                    if (Themes.current() === Themes.CUSTOM + record.id) Themes.choose(Themes.DEFAULT);
                    say(T('Removed.'));
                    draw();
                  });
                });
              }],
            ]));
        });
      });
    }

    // Checks, keeps and uses a pack (its JSON text or an object).
    function keep(input, replacing) {
      if (!window.ThemePack) return Promise.reject(new Error(T('The theme checker did not load. Reload the page.')));
      var checked;
      try {
        checked = window.ThemePack.check(input, { target: 'site', bases: Themes.BUILTIN.map(function (theme) { return theme.id; }) });
      } catch (error) {
        return Promise.reject(new Error(T.server(String(error.message || error).replace('a newer launcher', 'a newer version of the site'))));
      }
      var compiled = window.ThemePack.compile(checked);
      return listPacks().then(function (packs) {
        var others = packs.filter(function (record) { return record.id !== checked.id && record.id !== replacing; });
        if (others.length >= MAX_PACKS) throw new Error(T('You can keep {0} themes. Remove one first.', MAX_PACKS));
        return packStore('readwrite', function (store) {
          if (replacing && replacing !== checked.id) store.delete(replacing);
          store.put({ id: checked.id, pack: checked, compiled: compiled, added: Date.now() });
        });
      }).then(function () {
        Themes.choose(compiled);
        return checked;
      });
    }

    file.addEventListener('change', function () {
      var chosen = file.files && file.files[0];
      file.value = '';
      if (!chosen) return;
      if (chosen.size > 8 * 1024 * 1024) { say(T('That file is too big for a theme (8 MB at most).'), 'error'); return; }
      say(T('Checking…'));
      chosen.text().then(function (text) { return keep(text); }).then(function (pack) {
        say(T('"{0}" is on.', pack.name), 'good');
        draw();
      }, function (error) { say(T.server(error.message) || T('That file is not a theme pack.'), 'error'); });
    });

    // The editor: colors, font, corners and dark, shown on the page as you go.
    function openEditor(record) {
      var start = record ? record.pack : null;
      var probe = el('span');
      probe.style.display = 'none';
      document.body.appendChild(probe);
      function hex(value) {
        probe.style.color = '';
        probe.style.color = value;
        var rgb = /(\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(probe).color);
        return rgb ? '#' + [rgb[1], rgb[2], rgb[3]].map(function (n) { return ('0' + Number(n).toString(16)).slice(-2); }).join('') : '#000000';
      }
      function baseValues(base) {
        var holder = el('span');
        holder.dataset.theme = 'web2017';
        var inner = el('span');
        inner.dataset.theme = base;
        holder.appendChild(inner);
        holder.style.display = 'none';
        document.body.appendChild(holder);
        var style = getComputedStyle(inner);
        var out = {};
        EDITOR_COLORS.forEach(function (pair) { out[pair[0]] = hex(style.getPropertyValue(pair[0]).trim()); });
        out['--font'] = style.getPropertyValue('--font').trim();
        out['--r'] = parseInt(style.getPropertyValue('--r'), 10) || 0;
        holder.remove();
        return out;
      }
      var values = { base: start ? start.base : (Themes.find(Themes.current()) ? Themes.current() : Themes.DEFAULT), name: start ? start.name : T('My theme'), vars: {} };
      var theme = Themes.find(values.base) || Themes.find(Themes.DEFAULT);
      values.dark = start && typeof start.dark === 'boolean' ? start.dark : Boolean(theme.dark);
      var defaults = baseValues(values.base);
      EDITOR_COLORS.forEach(function (pair) {
        values.vars[pair[0]] = start && start.vars && start.vars[pair[0]] ? hex(start.vars[pair[0]]) : defaults[pair[0]];
      });
      values.font = start && start.vars && start.vars['--font'] ? start.vars['--font'] : defaults['--font'];
      values.radius = start && start.vars && start.vars['--r'] ? parseInt(start.vars['--r'], 10) || 0 : defaults['--r'];

      editorBox.textContent = '';
      editorBox.classList.remove('hidden');
      editorBox.appendChild(el('h2', null, start ? T('Edit “{0}”', start.name) : T('Make Your Own')));
      var form = el('div', 'theme-editor');
      function row(labelText, control, wide) {
        var label = el('label', wide ? 'wide' : null);
        label.appendChild(el('span', null, labelText));
        label.appendChild(control);
        form.appendChild(label);
        return control;
      }
      var name = el('input');
      name.type = 'text';
      name.maxLength = 40;
      name.value = values.name;
      row(T('Name'), name, true);
      var baseSelect = el('select');
      Themes.BUILTIN.forEach(function (option) {
        var node = el('option', null, T(option.name));
        node.value = option.id;
        baseSelect.appendChild(node);
      });
      baseSelect.value = values.base;
      row(T('Starts from'), baseSelect);
      var font = el('select');
      var fontKnown = false;
      EDITOR_FONTS.forEach(function (pair) {
        var node = el('option', null, pair[0]);
        node.value = pair[1];
        if (pair[1] === values.font) fontKnown = true;
        font.appendChild(node);
      });
      if (!fontKnown) {
        var theirs = el('option', null, T('The theme’s own'));
        theirs.value = values.font;
        font.insertBefore(theirs, font.firstChild);
      }
      font.value = values.font;
      row(T('Font'), font);
      var inputs = {};
      EDITOR_COLORS.forEach(function (pair) {
        var input = el('input');
        input.type = 'color';
        input.value = values.vars[pair[0]];
        inputs[pair[0]] = input;
        row(pair[1], input);
      });
      var radius = el('input');
      radius.type = 'range';
      radius.min = '0';
      radius.max = '12';
      radius.value = String(values.radius);
      row(T('Corners'), radius);
      var dark = el('input');
      dark.type = 'checkbox';
      dark.checked = values.dark;
      row(T('Dark'), dark);
      editorBox.appendChild(form);

      function pack() {
        var vars = {};
        EDITOR_COLORS.forEach(function (pair) { vars[pair[0]] = inputs[pair[0]].value; });
        vars['--hdr-img'] = 'none';
        vars['--font'] = font.value;
        vars['--r'] = radius.value + 'px';
        vars['--r-btn'] = radius.value + 'px';
        vars['--r-btn-big'] = radius.value + 'px';
        vars['--accent-hover'] = lighter(inputs['--accent'].value);
        vars['--play-hover'] = lighter(inputs['--play'].value);
        vars['--side-on-icon'] = inputs['--side-on-line'].value;
        vars['--select'] = inputs['--accent'].value;
        vars['--rbx-text'] = inputs['--play'].value;
        var out = {
          rbx2017Theme: 1, name: name.value.trim() || T('My theme'), base: baseSelect.value, dark: dark.checked,
          targets: ['launcher', 'site'], vars: vars,
        };
        if (start) {
          Object.keys(start.vars || {}).forEach(function (key) { if (!(key in vars)) vars[key] = start.vars[key]; });
          ['css', 'assets', 'preview', 'author', 'description', 'year'].forEach(function (key) { if (start[key]) out[key] = start[key]; });
        }
        return out;
      }
      function preview() {
        var draft = pack();
        Themes.apply({ id: 'editing', base: draft.base, dark: draft.dark, vars: draft.vars, css: start && record ? record.compiled.css : '' });
      }
      form.addEventListener('input', preview);
      baseSelect.addEventListener('change', function () {
        var fresh = baseValues(baseSelect.value);
        EDITOR_COLORS.forEach(function (pair) { inputs[pair[0]].value = fresh[pair[0]]; });
        dark.checked = Boolean((Themes.find(baseSelect.value) || {}).dark);
        preview();
      });
      preview();

      var buttons = el('div', 'theme-tools');
      var save = el('button', 'btn btn-primary btn-sm', T('Save'));
      save.type = 'button';
      var exportButton = el('button', 'btn btn-secondary btn-sm', T('Export'));
      exportButton.type = 'button';
      var cancel = el('button', 'btn btn-secondary btn-sm', T('Cancel'));
      cancel.type = 'button';
      var note = el('span', 'status-line');
      buttons.appendChild(save);
      buttons.appendChild(exportButton);
      buttons.appendChild(cancel);
      buttons.appendChild(note);
      editorBox.appendChild(buttons);
      function close() {
        probe.remove();
        editorBox.classList.add('hidden');
        editorBox.textContent = '';
      }
      cancel.addEventListener('click', function () {
        Themes.apply(Themes.saved());
        close();
      });
      exportButton.addEventListener('click', function () {
        try {
          downloadPack(window.ThemePack.check(pack(), { target: 'site' }));
        } catch (error) {
          note.textContent = T.server(error.message);
          note.className = 'status-line error';
        }
      });
      save.addEventListener('click', function () {
        save.disabled = true;
        keep(pack(), record ? record.id : null).then(function (kept) {
          close();
          say(T('"{0}" is on.', kept.name), 'good');
          draw();
        }, function (error) {
          save.disabled = false;
          note.textContent = T.server(error.message);
          note.className = 'status-line error';
        });
      });
      editorBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    makeButton.addEventListener('click', function () { openEditor(null); });
    draw();
  }

  R.themeSettings = themeSettings;
})();
