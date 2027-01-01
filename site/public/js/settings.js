// Settings: 2017's own tabs down the left, then Radon's (General, Theme and
// About), which work signed out too.
(function () {
  'use strict';
  var R = window.Rbx;
  var $ = R.$, el = R.el, add = R.add, a = R.a, button = R.button, number = R.number;
  var MIN_PASSWORD = 6;
  var PROVIDER = { discord: T('Discord'), roblox: T('Roblox') };

  function settingsPage() {
    var root = $('settings-root');
    root.appendChild(R.loadingState());
    R.loadMe(true).then(function (me) {
      var signedIn = Boolean(me && me.account);
      var TABS = (signedIn ? [['account', T('Account Info')], ['security', T('Security')], ['privacy', T('Privacy')], ['billing', T('Billing')], ['notifications', T('Notifications')]] : [])
        .concat([[null, T('Radon Settings')], ['general', T('General')]], signedIn ? [['game', T('Game')]] : [], [['theme', T('Theme')], ['about', T('About')]]);
      var nav = el('nav', 'side-menu');
      nav.setAttribute('aria-label', T('Settings'));
      var panel = el('div', 'side-main');
      root.textContent = '';
      root.appendChild(add(el('div', 'side-layout'), nav, panel));
      function show(key) {
        if (key === 'bc') key = 'billing'; // where it was before
        if (!key || !TABS.some(function (tab) { return tab[0] === key; })) key = signedIn ? 'account' : 'general';
        R.sideMenu(nav, TABS, key, function (tab) { return '#' + tab; });
        panel.textContent = '';
        if (key === 'theme') {
          if (!signedIn) panel.appendChild(add(el('p'), a('/login?next=' + encodeURIComponent('/my/account'), null, T('Log in for your account settings.'))));
          R.themeSettings(panel);
        } else if (key === 'billing') {
          billing(panel, me);
        } else if (key === 'about') {
          about(panel);
        } else if (key === 'game') {
          game(panel);
        } else if (key === 'general' && !signedIn) {
          general(panel, null);
        } else if (key === 'general' || key === 'privacy' || key === 'notifications') {
          panel.appendChild(R.loadingState());
          R.call('GET', 'account/settings').then(function (result) {
            panel.textContent = '';
            if (!result.ok) { panel.appendChild(R.emptyState(result.data.error || T('Could not load your settings.'))); return; }
            ({ general: general, privacy: privacy, notifications: notifications })[key](panel, result.data);
          });
        } else {
          panel.appendChild(R.loadingState());
          R.call('GET', 'account/security').then(function (result) {
            panel.textContent = '';
            if (!result.ok) { panel.appendChild(R.emptyState(result.data.error || T('Could not load your settings.'))); return; }
            if (key === 'security') security(panel, result.data); else account(panel, me, result.data);
          });
        }
      }
      window.addEventListener('hashchange', function () { show(location.hash.slice(1)); });
      show(location.hash.slice(1));
    });
  }

  function part(panel, title) {
    var box = el('div', 'section-content');
    panel.appendChild(add(el('section', 'section'), el('h2', null, title), box));
    return box;
  }

  // ---- privacy, notifications ----
  var WHO = [['everyone', T('Everyone')], ['friends', T('Friends')], ['nobody', T('No one')]];

  function pick(label, options, value, save) {
    var select = el('select', 'select-input');
    select.setAttribute('aria-label', label);
    options.forEach(function (option) { var node = el('option', null, option[1]); node.value = option[0]; select.appendChild(node); });
    select.value = value;
    select.addEventListener('change', function () {
      save(select.value).then(function (result) {
        if (!result || result.ok) { value = select.value; return; }
        select.value = value;
        R.feedback(result.data.error || T('That did not work. Try again.'));
      });
    });
    return select;
  }

  function change(part, key, value) {
    var body = {};
    body[part] = {};
    body[part][key] = value;
    return R.post('account/settings', body);
  }

  function privacy(panel, data) {
    var contact = part(panel, T('Contact Settings'));
    var other = part(panel, T('Other Settings'));
    [[contact, 'message', T('Who can message me?')], [contact, 'chat', T('Who can chat with me?')], [other, 'join', T('Who can follow me into games?')],
      [other, 'trade', T('Who can trade with me?')], [other, 'inventory', T('Who can see my inventory?')]].forEach(function (entry) {
      var options = entry[1] === 'chat' ? WHO.slice(1) : WHO; // only friends chat
      line(entry[0], entry[2], null, pick(entry[2], options, data.privacy[entry[1]], function (value) { return change('privacy', entry[1], value); }));
    });
  }

  function noticeLine(box, name, key, data) {
    line(box, name, null, R.toggle(name, data.notices[key], function (on) { return change('notices', key, on); }));
  }

  function notifications(panel, data) {
    var box = part(panel, T('Notify me about'));
    [[T('Messages and chat'), 'messages'], [T('Friend requests'), 'friends'], [T('Trades'), 'trades']].forEach(function (entry) { noticeLine(box, entry[0], entry[1], data); });
  }

  // ---- billing: Robux and Builders Club ----
  function billing(panel, me) {
    var box = part(panel, T('My Balance'));
    line(box, 'ROBUX', me.robux ? R.robuxNode(me.robux.balance, 'inline') : '-', a('/my/transactions', 'btn btn-secondary btn-sm', T('Transactions')));
    var club = panel.appendChild(el('section', 'section'));
    club.appendChild(el('h2', null, T('Builders Club')));
    R.club(club.appendChild(el('div')));
  }

  // ---- Radon Settings ----
  function general(panel, data) {
    var box = part(panel, T('General'));
    var languages = [['', T('Same as this browser')]].concat(Object.keys(window.Lang.LANGUAGES).map(function (code) { return [code, window.Lang.LANGUAGES[code][0]]; }));
    line(box, T('Language'), null, pick(T('Language'), languages, window.Lang.chosen, function (code) {
      try { if (code) localStorage.setItem(window.Lang.KEY, code); else localStorage.removeItem(window.Lang.KEY); } catch (error) { /* this page only */ }
      // The account remembers it too, for the launcher.
      return Promise.resolve(data ? R.post('account/settings', { language: code }) : null).then(function () { location.reload(); });
    }));
    line(box, T('Radon tabs'), el('span', 'text-secondary', T('Pages and tabs Roblox did not have in 2017, in purple.')), R.toggle(T('Radon tabs'), 'extras' in document.documentElement.dataset, function (on) {
      if (on) document.documentElement.dataset.extras = ''; else delete document.documentElement.dataset.extras;
      try { if (on) localStorage.setItem('rbx2017.extras', '1'); else localStorage.removeItem('rbx2017.extras'); } catch (error) { /* this page only */ }
      return { ok: true };
    }));
    if (data) noticeLine(box, T('Message notifications'), 'messages', data);
  }

  // ---- the game's own settings, kept with the account ----
  // The same names, words and order as in Radon Player. A value the account
  // does not have is the program's own: then nothing is marked here.
  var LEVELS = [
    ['off', T('Off'), ''],
    ['low', T('Low'), T('Shade in corners, glow and smooth edges.')],
    ['medium', T('Medium'), T('Also sun shadows, light in the air and water that mirrors.')],
    ['high', T('High'), T('Also soft shadows and shine on smooth things.')],
    ['rays', T('Ray tracing'), T('Light and reflections from what is on the screen. Needs a fast graphics card.')],
  ];
  var RATES = [[60, '60'], [120, '120'], [144, '144'], [240, '240'], [0, T('Unlimited')]];
  var SCALES = [[100, '100%'], [75, '75%'], [50, '50%']];
  var DLSS = [['off', T('Off')], ['4', 'DLSS 4'], ['4.5', 'DLSS 4.5']];
  var CACHE = [['auto', T('Automatic')], [1, '1 GB'], [2, '2 GB'], [5, '5 GB'], [10, '10 GB'], ['none', T('No limit')]];

  // One of a few, side by side. choose(value) -> Promise of whether it was kept.
  function segments(label, options, choose) {
    var box = el('div', 'segments');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', label);
    options.forEach(function (option) {
      var node = el('button', 'segment', option[1]);
      node.type = 'button';
      node.addEventListener('click', function () { if (node.getAttribute('aria-pressed') !== 'true') choose(option[0]); });
      box.appendChild(node);
    });
    box.show = function (value) {
      options.forEach(function (option, i) { box.children[i].setAttribute('aria-pressed', String(option[0] === value)); });
    };
    return box;
  }

  function game(panel) {
    panel.appendChild(R.loadingState());
    R.call('GET', 'account/game').then(function (result) {
      panel.textContent = '';
      if (!result.ok || !result.data.game) { panel.appendChild(R.emptyState(result.data.error || T('Could not load your settings.'))); return; }
      var now = result.data.game;
      var asked = 0;

      // Shown at once, taken back when the server says no.
      function save(change) {
        var before = now;
        var turn = ++asked;
        now = Object.assign({}, now, change);
        draw();
        return R.post('account/game', change).then(function (saved) {
          if (saved.ok && saved.data.game) { if (turn === asked) { now = saved.data.game; draw(); } return saved; }
          now = before;
          draw();
          R.feedback(saved.data.error || T('That did not work. Try again.'));
          return saved;
        });
      }

      panel.appendChild(el('p', 'game-when', T('Changes count from your next game, or at once while you play.')));
      var box = part(panel, T('Game Graphics'));
      var level = box.appendChild(segments(T('Game Graphics'), LEVELS, function (value) { save({ level: value }); }));
      var about = box.appendChild(el('p', 'text-secondary segments-note'));

      var strength = el('input', 'strength');
      strength.type = 'range';
      strength.min = '0';
      strength.max = '100';
      strength.step = '5';
      strength.setAttribute('aria-label', T('Strength'));
      var percent = el('span', 'strength-value');
      strength.addEventListener('input', function () { percent.textContent = strength.value + '%'; });
      strength.addEventListener('change', function () { save({ strength: Number(strength.value) / 100 }); });
      var strengthRow = line(box, T('Strength'), strength, percent);

      function choice(name, label, options) {
        var node = segments(label, options, function (value) { var change = {}; change[name] = value; save(change); });
        var note = el('p', 'text-secondary segments-note');
        line(box, label, add(el('div'), node, note), null).classList.add('wide');
        return { node: node, note: note };
      }
      var rate = choice('rate', T('Frame Rate Limit'), RATES);
      var scale = choice('scale', T('Resolution'), SCALES);
      var dlss = choice('dlss', 'DLSS', DLSS);

      var files = part(panel, T('Files'));
      var cacheOptions = [['', T('As in Radon Player')]].concat(CACHE);
      line(files, T('Game downloads'), null, pick(T('Game downloads'), cacheOptions, 'cacheGB' in now ? String(now.cacheGB) : '', function (value) {
        return save({ cacheGB: !value ? null : /^\d+$/.test(value) ? Number(value) : value });
      }));
      line(files, T('Send logs'), el('span', 'text-secondary', T('Launcher and game logs go to the server after a game. They are deleted after 2 hours.')),
        R.toggle(T('Send logs'), now.sendLogs !== false, function (on) { return save({ sendLogs: on }); }));

      var studio = part(panel, T('Studio'));
      line(studio, T('Studio'), el('span', 'text-secondary', T('Installed with Radon Player. You find it in the Start menu.')), a('/download', 'btn btn-secondary btn-sm', T('Download')));

      function draw() {
        level.show(now.level);
        about.textContent = (LEVELS.filter(function (one) { return one[0] === now.level; })[0] || ['', '', ''])[2];
        about.classList.toggle('hidden', !about.textContent);
        strengthRow.classList.toggle('hidden', !now.level || now.level === 'off');
        if (document.activeElement !== strength) strength.value = String(Math.round((typeof now.strength === 'number' ? now.strength : 1) * 100));
        percent.textContent = strength.value + '%';
        rate.node.show(now.rate);
        rate.note.classList.add('hidden');
        var dlssOn = Boolean(now.dlss) && now.dlss !== 'off';
        scale.node.show(dlssOn ? 100 : now.scale);
        Array.prototype.forEach.call(scale.node.children, function (node) { node.disabled = dlssOn; });
        scale.note.textContent = dlssOn ? T('Not together with DLSS.') : T('Lower is faster. At 50%, small text on signs gets harder to read.');
        dlss.node.show(now.dlss);
        dlss.note.textContent = (now.dlss === '4.5' ? T('Smoother edges, also in motion. Needs a faster card.') : T('Smoother edges.')) + ' ' + T('Needs a GeForce RTX card.');
      }
      draw();
    });
  }

  function about(panel) {
    var box = part(panel, T('About Radon'));
    line(box, T('Radon Player'), el('span', 'text-secondary', T('Windows, Linux')), a('/download', 'btn btn-secondary btn-sm', T('Download')));
    line(box, T('Help'), null, a('/help', 'btn btn-secondary btn-sm', T('Open')));
    line(box, T('Source code'), null, a('https://github.com/FilteredAsync/rbx2017-launcher', 'btn btn-secondary btn-sm', T('GitHub')));
    box.appendChild(el('p', 'text-secondary about-note', T('Radon is a fan project. It is not affiliated with or endorsed by Roblox Corporation.')));
  }

  function editButton(label, onClick) {
    var node = el('button', 'edit-button');
    node.type = 'button';
    node.setAttribute('aria-label', label);
    node.title = label;
    node.appendChild(R.icon('pencil'));
    node.addEventListener('click', onClick);
    return node;
  }

  // Name on the left, value, and what you can do on the right.
  function line(box, name, value, action) {
    var row = add(el('div', 'setting-row'), el('span', 'setting-name', name), value === null ? null : typeof value === 'string' ? el('span', 'setting-value', value) : add(el('span', 'setting-value'), value), add(el('span', 'setting-action'), action));
    box.appendChild(row);
    return row;
  }

  // A dialog with a form that stays open until the server says yes.
  // fields: [{label, input, note}], send(proof) -> Promise of a result, or text that is wrong.
  // secure: also asks for the password, and for a code once the server wants
  // one (2-step verification is on); send gets them as {password, code?}.
  function formDialog(options) {
    var form = el('form', 'form');
    form.noValidate = true;
    if (options.intro) form.appendChild(options.intro);
    (options.fields || []).forEach(function (f) { form.appendChild(R.field(f.label, f.input, f.note)); });
    var password = null;
    var code = null;
    if (options.secure) {
      password = passwordInput();
      form.appendChild(R.field(T('Password'), password));
    }
    function askCode() {
      if (code) { code.select(); return; }
      code = R.input({ max: 20, autocomplete: 'one-time-code' });
      form.insertBefore(R.field(T('Code from your app, or a backup code'), code), error);
      code.focus();
    }
    var error = form.appendChild(el('p', 'form-error hidden'));
    error.setAttribute('role', 'alert');
    function say(text) { error.textContent = text; error.classList.remove('hidden'); }
    function submit(event) {
      if (event) event.preventDefault();
      if (password && !password.value) { say(T('Type your password.')); return; }
      if (code && !code.value.trim()) { say(T('Type a code.')); return; }
      var proof = password ? { password: password.value } : {};
      if (code) proof.code = code.value.trim();
      var asked = options.send(proof);
      if (typeof asked === 'string') { say(asked); return; }
      go.disabled = true;
      asked.then(function (result) {
        go.disabled = false;
        if (!result.ok) {
          // The first time the new field says it all.
          if (result.data.needCode && !code) error.classList.add('hidden'); else say(result.data.error || T('That did not work.'));
          if (result.data.needCode) askCode();
          return;
        }
        R.closeDialog();
        options.done(result.data);
      });
    }
    var go = button(options.yes, options.className || 'btn-primary', submit);
    form.addEventListener('submit', submit);
    // Enter in the form's one field sends it: the real button is outside.
    var hidden = form.appendChild(el('button', 'sr-only', options.yes));
    hidden.type = 'submit';
    hidden.tabIndex = -1;
    return R.openDialog({ title: options.title, body: form, buttons: [go, button(T('Cancel'), 'btn-secondary', R.closeDialog)], foot: options.foot });
  }

  function passwordInput() { return R.input({ type: 'password', autocomplete: 'current-password', max: 200 }); }

  // ---- account info ----
  function account(panel, me, data) {
    function redraw(fresh) { panel.textContent = ''; account(panel, me, fresh); }
    var info = part(panel, T('Account Info'));
    line(info, T('Username'), me.account.name, editButton(T('Change username'), function () { changeName(me, data, panel); }));
    line(info, T('Password'), '••••••••', editButton(T('Change password'), changePassword));
    if (data.username.previous.length) line(info, T('Past usernames'), data.username.previous.join(', '));

    var personal = part(panel, T('Personal'));
    var bio = R.input({ rows: 4, max: 200, label: T('About you'), placeholder: T('Say something about yourself') });
    bio.className = 'text-input';
    bio.disabled = true;
    R.call('GET', 'profile/' + me.account.userId).then(function (result) { bio.value = result.ok ? result.data.bio || '' : ''; bio.disabled = !result.ok; });
    add(personal, bio, add(el('div', 'form-buttons'), button(T('Save'), 'btn-secondary btn-sm', function () {
      R.post('profile', { bio: bio.value }).then(function (result) { R.feedback(result.ok ? T('Saved.') : (result.data.error || T('That did not work.')), result.ok); });
    })));

    var links = part(panel, T('Linked Accounts'));
    ['discord', 'roblox'].forEach(function (provider) {
      var linked = data.links[provider];
      if (provider === 'discord' && !linked && !data.providers.discord) { line(links, T('Discord'), el('span', 'text-secondary', T('Not available yet'))); return; }
      line(links, PROVIDER[provider], linked ? linked.username : el('span', 'text-secondary', T('Not linked')),
        linked ? button(T('Unlink'), 'btn-secondary btn-sm', function () { unlink(provider, linked, redraw); }) : button(T('Link'), 'btn-secondary btn-sm', function () { link(provider, data, redraw); }));
    });
  }

  function changeName(me, data, panel) {
    if (data.username.balance < data.username.price) {
      R.openDialog({
        title: T('Change Username'),
        body: add(el('p'), Lang.fill(T('A new username costs {0}. You have {1}.'), R.priceNode(data.username.price, 'inline'), R.robuxNode(data.username.balance || 0, 'inline'))),
        buttons: [a('/robux', 'btn btn-green', T('Get ROBUX')), button(T('Cancel'), 'btn-secondary', R.closeDialog)],
      });
      return;
    }
    var name = R.input({ max: 20, autocomplete: 'off' });
    name.spellcheck = false;
    var password = passwordInput();
    formDialog({
      title: T('Change Username'), yes: T('Buy'), className: 'btn-green',
      intro: add(el('p'), Lang.fill(T('A new username costs {0}.'), R.priceNode(data.username.price, 'inline'))),
      fields: [{ label: T('New username'), input: name }, { label: T('Password'), input: password }],
      foot: el('p', 'modal-foot', T('Your balance after this will be R$ {0}.', number(data.username.balance - data.username.price))),
      send: function () {
        if (!/^[A-Za-z0-9_]{3,20}$/.test(name.value.trim())) return T('Usernames are 3 to 20 letters, digits or underscores.');
        if (!password.value) return T('Type your password.');
        return R.post('account/username', { name: name.value.trim(), password: password.value });
      },
      done: function (result) {
        R.feedback(T('You are {0} now.', result.account.name), true);
        R.refreshMe().then(function (fresh) {
          R.call('GET', 'account/security').then(function (next) { if (next.ok && fresh.account) { panel.textContent = ''; account(panel, fresh, next.data); } });
        });
      },
    });
  }

  function changePassword() {
    var current = passwordInput();
    var next = R.input({ type: 'password', autocomplete: 'new-password', max: 200 });
    var again = R.input({ type: 'password', autocomplete: 'new-password', max: 200 });
    formDialog({
      title: T('Change Password'), yes: T('Update'),
      fields: [{ label: T('Current password'), input: current }, { label: T('New password'), input: next }, { label: T('New password again'), input: again }],
      send: function () {
        if (!current.value || !next.value) return T('Type your current and new password.');
        if (next.value.length < MIN_PASSWORD) return T('Pick a new password of at least {0} characters.', MIN_PASSWORD);
        if (next.value !== again.value) return T('The new passwords don’t match.');
        return R.post('password', { current: current.value, password: next.value });
      },
      done: function () { R.feedback(T('Password changed. You were logged out everywhere else.'), true); },
    });
  }

  // ---- linking Discord and Roblox ----
  function unlink(provider, linked, redraw) {
    formDialog({
      title: T('Unlink {0}', PROVIDER[provider]), yes: T('Unlink'), secure: true,
      intro: el('p', null, T('{0} will no longer be linked.', linked.username)),
      send: function (proof) { return R.post('account/unlink', Object.assign({ provider: provider }, proof)); },
      done: redraw,
    });
  }

  function link(provider, data, redraw) {
    if (provider === 'roblox' && !data.providers.roblox) { linkByProfile(redraw); return; }
    formDialog({
      title: T('Link {0}', PROVIDER[provider]), yes: T('Next'), secure: true,
      send: function (proof) { return R.post('account/link', Object.assign({ provider: provider }, proof)); },
      done: function (step) { waitForLink(provider, step.url, redraw); },
    });
  }

  // Discord's or Roblox's page opens beside this one and ends with a question
  // there. This looks again when you come back, and now and then.
  function waitForLink(provider, url, redraw) {
    var open = a(url, 'btn btn-primary', T('Open {0}', PROVIDER[provider]));
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    var timer = null;
    function look() {
      R.call('GET', 'account/security').then(function (fresh) {
        if (timer === null || !fresh.ok || !fresh.data.links[provider]) return;
        R.closeDialog();
        R.feedback(T('{0} is linked.', PROVIDER[provider]), true);
        redraw(fresh.data);
      });
    }
    R.openDialog({
      title: T('Link {0}', PROVIDER[provider]),
      body: el('p', null, T('Say yes on {0}’s page, then come back.', PROVIDER[provider])),
      buttons: [open, button(T('Cancel'), 'btn-secondary', R.closeDialog)],
      onClose: function () { clearInterval(timer); timer = null; window.removeEventListener('focus', look); },
    });
    timer = setInterval(function () { if (!document.hidden) look(); }, 6000);
    window.addEventListener('focus', look);
  }

  // Without Roblox sign-in: six words in your Roblox profile's About show it is yours.
  function linkByProfile(redraw) {
    var name = R.input({ max: 20, autocomplete: 'off' });
    formDialog({
      title: T('Link Roblox'), yes: T('Next'), secure: true,
      fields: [{ label: T('Your Roblox username'), input: name }],
      send: function (proof) { return name.value.trim() ? R.post('account/link', Object.assign({ provider: 'roblox', username: name.value.trim() }, proof)) : T('Type your Roblox username.'); },
      done: function (step) {
        var phrase = el('p', 'link-phrase', step.phrase);
        var profile = a(/^https:\/\/www\.roblox\.com\//.test(step.profileUrl) ? step.profileUrl : 'https://www.roblox.com/', null, T('{0}’s profile', step.username));
        profile.target = '_blank';
        profile.rel = 'noopener noreferrer';
        var body = add(el('div'), add(el('p'), Lang.fill(T('Put these words in the About of {0} on Roblox, then come back.'), profile)), phrase, el('p', 'form-error hidden'));
        var check = button(T('Check'), 'btn-primary', function () {
          check.disabled = true;
          R.post('account/link/check', { provider: 'roblox' }).then(function (result) {
            check.disabled = false;
            if (result.ok) { R.closeDialog(); R.feedback(T('Roblox is linked. You can take the words out again.'), true); redraw(result.data); return; }
            body.lastChild.textContent = result.data.error || T('That did not work.');
            body.lastChild.classList.remove('hidden');
          });
        });
        var copy = button(T('Copy'), 'btn-secondary', function () { copyText(step.phrase, copy); });
        R.openDialog({ title: T('Link Roblox'), body: body, buttons: [check, copy] });
      },
    });
  }

  function copyText(text, node) {
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(text).then(function () { node.textContent = T('Copied'); }, function () {});
  }

  // ---- security: two-step verification ----
  function security(panel, data) {
    function redraw(fresh) {
      panel.textContent = '';
      security(panel, fresh);
      if (fresh.backupCodes && fresh.backupCodes.length) showCodes(fresh.backupCodes);
    }
    function reload(codes) {
      R.call('GET', 'account/security').then(function (result) { if (result.ok) redraw(Object.assign({}, result.data, { backupCodes: codes || null })); });
    }
    var two = data.twoStep;
    var box = part(panel, T('2-Step Verification'));
    box.appendChild(add(el('div', 'step-state' + (two.enabled ? ' on' : '')), R.icon('shield'), add(el('div'), el('b', null, two.enabled ? T('On') : T('Off')),
      el('p', 'text-secondary', two.enabled ? T('Logging in takes your password and a second step. In Studio, on phones and on Xbox, type a code right after your password.') : T('Protect your account with a second step when you log in.')))));
    line(box, T('Authenticator app'), el('span', 'text-secondary', two.totp ? T('On') : T('Authy, Google Authenticator or similar')),
      two.totp ? button(T('Turn Off'), 'btn-secondary btn-sm', turnOff) : button(T('Set Up'), 'btn-primary btn-sm', setUp));
    ['discord', 'roblox'].forEach(function (provider) {
      var linked = data.links[provider];
      // Only while the provider's own sign-in works here: that is what answers.
      if (!data.providers[provider] && !two[provider]) return;
      line(box, PROVIDER[provider], el('span', 'text-secondary', two[provider] ? [T('On'), linked && linked.username].filter(Boolean).join(', ') : linked ? linked.username : T('Not linked')),
        linked || two[provider] ? button(two[provider] ? T('Turn Off') : T('Turn On'), 'btn-secondary btn-sm', function () { useProvider(provider, !two[provider]); })
          : a('#account', 'btn btn-secondary btn-sm', T('Link')));
    });
    if (two.enabled) line(box, T('Backup codes'), el('span', 'text-secondary', T('{0} left', two.backupLeft)), button(T('New Codes'), 'btn-secondary btn-sm', newCodes));

    var pass = part(panel, T('Password'));
    line(pass, T('Password'), '••••••••', button(T('Change'), 'btn-secondary btn-sm', changePassword));

    function setUp() {
      formDialog({
        title: T('Set Up Authenticator'), yes: T('Next'), secure: true,
        send: function (proof) { return R.post('account/2fa/start', proof); },
        done: scan,
      });
    }

    function scan(start) {
      var qr = el('img', 'qr');
      qr.alt = T('QR code');
      qr.src = 'data:image/svg+xml,' + encodeURIComponent(start.qr);
      var key = el('code', 'setup-key', String(start.secret).replace(/(.{4})(?=.)/g, '$1 '));
      var code = R.input({ max: 7, autocomplete: 'one-time-code', placeholder: '000000' });
      code.inputMode = 'numeric';
      formDialog({
        title: T('Set Up Authenticator'), yes: T('Verify'),
        intro: add(el('div', 'setup-box'), el('p', null, T('Scan this with your authenticator app.')), qr, add(el('p', 'text-secondary'), T('Or type this key:') + ' ', key)),
        fields: [{ label: T('Code from the app'), input: code }],
        send: function () { return /^\d{6}$/.test(code.value.replace(/\s/g, '')) ? R.post('account/2fa/enable', { code: code.value.replace(/\s/g, '') }) : T('Type the 6 digits.'); },
        done: function (result) { reload(result.backupCodes); },
      });
    }

    function turnOff() {
      var password = passwordInput();
      var code = R.input({ max: 20, autocomplete: 'one-time-code' });
      formDialog({
        title: T('Turn Off Authenticator'), yes: T('Turn Off'), fields: [{ label: T('Password'), input: password }, { label: T('Code from the app, or a backup code'), input: code }],
        send: function () { return password.value && code.value.trim() ? R.post('account/2fa/disable', { password: password.value, code: code.value.trim() }) : T('Type your password and a code.'); },
        done: function () { reload(); },
      });
    }

    function useProvider(provider, on) {
      formDialog({
        title: on ? T('Use {0}', PROVIDER[provider]) : T('Turn Off {0}', PROVIDER[provider]), yes: on ? T('Turn On') : T('Turn Off'), secure: true,
        send: function (proof) { return R.post('account/2fa/provider', Object.assign({ provider: provider, on: on }, proof)); },
        done: redraw,
      });
    }

    function newCodes() {
      formDialog({
        title: T('New Backup Codes'), yes: T('Make Codes'), secure: true, intro: el('p', null, T('Your old codes stop working.')),
        send: function (proof) { return R.post('account/2fa/backup', proof); },
        done: function (result) { reload(result.backupCodes); },
      });
    }
  }

  function showCodes(codes) {
    var list = el('ul', 'backup-codes');
    codes.forEach(function (code) { list.appendChild(el('li', null, code)); });
    var copy = button(T('Copy'), 'btn-secondary', function () { copyText(codes.join('\n'), copy); });
    R.openDialog({
      title: T('Backup Codes'), body: add(el('div'), el('p', null, T('Keep these somewhere safe. Each one lets you in once if you lose your phone.')), list),
      buttons: [button(T('Done'), 'btn-primary', R.closeDialog), copy],
    });
  }

  R.pages({ settings: settingsPage });
})();
