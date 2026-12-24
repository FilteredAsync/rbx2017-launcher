// Settings: Account Info, Security, Builders Club and Theme, down the left
// as in 2017. Theme works signed out too.
(function () {
  'use strict';
  var R = window.Rbx;
  var $ = R.$, el = R.el, add = R.add, a = R.a, button = R.button, number = R.number;
  var MIN_PASSWORD = 6;
  var PROVIDER = { discord: 'Discord', roblox: 'Roblox' };

  function settingsPage() {
    var root = $('settings-root');
    root.appendChild(R.loadingState());
    R.loadMe(true).then(function (me) {
      var signedIn = Boolean(me && me.account);
      var TABS = signedIn ? [['account', 'Account Info'], ['security', 'Security'], ['bc', 'Builders Club'], ['theme', 'Theme']] : [['theme', 'Theme']];
      var nav = el('nav', 'side-menu');
      nav.setAttribute('aria-label', 'Settings');
      var panel = el('div', 'side-main');
      root.textContent = '';
      root.appendChild(add(el('div', 'side-layout'), nav, panel));
      function show(key) {
        if (!TABS.some(function (tab) { return tab[0] === key; })) key = TABS[0][0];
        R.sideMenu(nav, TABS, key, function (tab) { return '#' + tab; });
        panel.textContent = '';
        if (key === 'theme') {
          if (!signedIn) panel.appendChild(add(el('p'), a('/login?next=' + encodeURIComponent('/my/account'), null, 'Log in'), ' for your account settings.'));
          R.themeSettings(panel);
        } else if (key === 'bc') {
          R.club(panel.appendChild(el('div')));
        } else {
          panel.appendChild(R.loadingState());
          R.call('GET', 'account/security').then(function (result) {
            panel.textContent = '';
            if (!result.ok) { panel.appendChild(R.emptyState(result.data.error || 'Could not load your settings.')); return; }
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
    var row = add(el('div', 'setting-row'), el('span', 'setting-name', name), typeof value === 'string' ? el('span', 'setting-value', value) : add(el('span', 'setting-value'), value), add(el('span', 'setting-action'), action));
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
      form.appendChild(R.field('Password', password));
    }
    function askCode() {
      if (code) { code.select(); return; }
      code = R.input({ max: 20, autocomplete: 'one-time-code' });
      form.insertBefore(R.field('Code from your app, or a backup code', code), error);
      code.focus();
    }
    var error = form.appendChild(el('p', 'form-error hidden'));
    error.setAttribute('role', 'alert');
    function say(text) { error.textContent = text; error.classList.remove('hidden'); }
    function submit(event) {
      if (event) event.preventDefault();
      if (password && !password.value) { say('Type your password.'); return; }
      if (code && !code.value.trim()) { say('Type a code.'); return; }
      var proof = password ? { password: password.value } : {};
      if (code) proof.code = code.value.trim();
      var asked = options.send(proof);
      if (typeof asked === 'string') { say(asked); return; }
      go.disabled = true;
      asked.then(function (result) {
        go.disabled = false;
        if (!result.ok) {
          // The first time the new field says it all.
          if (result.data.needCode && !code) error.classList.add('hidden'); else say(result.data.error || 'That did not work.');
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
    return R.openDialog({ title: options.title, body: form, buttons: [go, button('Cancel', 'btn-secondary', R.closeDialog)], foot: options.foot });
  }

  function passwordInput() { return R.input({ type: 'password', autocomplete: 'current-password', max: 200 }); }

  // ---- account info ----
  function account(panel, me, data) {
    function redraw(fresh) { panel.textContent = ''; account(panel, me, fresh); }
    var info = part(panel, 'Account Info');
    line(info, 'Username', me.account.name, editButton('Change username', function () { changeName(me, data, panel); }));
    line(info, 'Password', '••••••••', editButton('Change password', changePassword));
    if (data.username.previous.length) line(info, 'Past usernames', data.username.previous.join(', '));

    var personal = part(panel, 'Personal');
    var bio = R.input({ rows: 4, max: 200, label: 'About you', placeholder: 'Say something about yourself' });
    bio.className = 'text-input';
    bio.disabled = true;
    R.call('GET', 'profile/' + me.account.userId).then(function (result) { bio.value = result.ok ? result.data.bio || '' : ''; bio.disabled = !result.ok; });
    add(personal, bio, add(el('div', 'form-buttons'), button('Save', 'btn-secondary btn-sm', function () {
      R.post('profile', { bio: bio.value }).then(function (result) { R.feedback(result.ok ? 'Saved.' : (result.data.error || 'That did not work.'), result.ok); });
    })));

    var links = part(panel, 'Linked Accounts');
    ['discord', 'roblox'].forEach(function (provider) {
      var linked = data.links[provider];
      if (provider === 'discord' && !linked && !data.providers.discord) { line(links, 'Discord', el('span', 'text-secondary', 'Not available yet')); return; }
      line(links, PROVIDER[provider], linked ? linked.username : el('span', 'text-secondary', 'Not linked'),
        linked ? button('Unlink', 'btn-secondary btn-sm', function () { unlink(provider, linked, redraw); }) : button('Link', 'btn-secondary btn-sm', function () { link(provider, data, redraw); }));
    });
  }

  function changeName(me, data, panel) {
    if (data.username.balance < data.username.price) {
      R.openDialog({
        title: 'Change Username',
        body: add(el('p'), 'A new username costs ', R.priceNode(data.username.price, 'inline'), '. You have ', R.robuxNode(data.username.balance || 0, 'inline'), '.'),
        buttons: [a('/robux', 'btn btn-green', 'Get R$'), button('Cancel', 'btn-secondary', R.closeDialog)],
      });
      return;
    }
    var name = R.input({ max: 20, autocomplete: 'off' });
    name.spellcheck = false;
    var password = passwordInput();
    formDialog({
      title: 'Change Username', yes: 'Buy', className: 'btn-green',
      intro: add(el('p'), 'A new username costs ', R.priceNode(data.username.price, 'inline'), '.'),
      fields: [{ label: 'New username', input: name }, { label: 'Password', input: password }],
      foot: el('p', 'modal-foot', 'Your balance after this will be R$ ' + number(data.username.balance - data.username.price) + '.'),
      send: function () {
        if (!/^[A-Za-z0-9_]{3,20}$/.test(name.value.trim())) return 'Usernames are 3 to 20 letters, digits or underscores.';
        if (!password.value) return 'Type your password.';
        return R.post('account/username', { name: name.value.trim(), password: password.value });
      },
      done: function (result) {
        R.feedback('You are ' + result.account.name + ' now.', true);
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
      title: 'Change Password', yes: 'Update',
      fields: [{ label: 'Current password', input: current }, { label: 'New password', input: next }, { label: 'New password again', input: again }],
      send: function () {
        if (!current.value || !next.value) return 'Type your current and new password.';
        if (next.value.length < MIN_PASSWORD) return 'Pick a new password of at least ' + MIN_PASSWORD + ' characters.';
        if (next.value !== again.value) return 'The new passwords don’t match.';
        return R.post('password', { current: current.value, password: next.value });
      },
      done: function () { R.feedback('Password changed. You were logged out everywhere else.', true); },
    });
  }

  // ---- linking Discord and Roblox ----
  function unlink(provider, linked, redraw) {
    formDialog({
      title: 'Unlink ' + PROVIDER[provider], yes: 'Unlink', secure: true,
      intro: el('p', null, linked.username + ' will no longer be linked.'),
      send: function (proof) { return R.post('account/unlink', Object.assign({ provider: provider }, proof)); },
      done: redraw,
    });
  }

  function link(provider, data, redraw) {
    if (provider === 'roblox' && !data.providers.roblox) { linkByProfile(redraw); return; }
    formDialog({
      title: 'Link ' + PROVIDER[provider], yes: 'Next', secure: true,
      send: function (proof) { return R.post('account/link', Object.assign({ provider: provider }, proof)); },
      done: function (step) { waitForLink(provider, step.url, redraw); },
    });
  }

  // Discord's or Roblox's page opens beside this one and ends with a question
  // there. This looks again when you come back, and now and then.
  function waitForLink(provider, url, redraw) {
    var open = a(url, 'btn btn-primary', 'Open ' + PROVIDER[provider]);
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    var timer = null;
    function look() {
      R.call('GET', 'account/security').then(function (fresh) {
        if (timer === null || !fresh.ok || !fresh.data.links[provider]) return;
        R.closeDialog();
        R.feedback(PROVIDER[provider] + ' is linked.', true);
        redraw(fresh.data);
      });
    }
    R.openDialog({
      title: 'Link ' + PROVIDER[provider],
      body: el('p', null, 'Say yes on ' + PROVIDER[provider] + '’s page, then come back.'),
      buttons: [open, button('Cancel', 'btn-secondary', R.closeDialog)],
      onClose: function () { clearInterval(timer); timer = null; window.removeEventListener('focus', look); },
    });
    timer = setInterval(function () { if (!document.hidden) look(); }, 6000);
    window.addEventListener('focus', look);
  }

  // Without Roblox sign-in: six words in your Roblox profile's About show it is yours.
  function linkByProfile(redraw) {
    var name = R.input({ max: 20, autocomplete: 'off' });
    formDialog({
      title: 'Link Roblox', yes: 'Next', secure: true,
      fields: [{ label: 'Your Roblox username', input: name }],
      send: function (proof) { return name.value.trim() ? R.post('account/link', Object.assign({ provider: 'roblox', username: name.value.trim() }, proof)) : 'Type your Roblox username.'; },
      done: function (step) {
        var phrase = el('p', 'link-phrase', step.phrase);
        var profile = a(/^https:\/\/www\.roblox\.com\//.test(step.profileUrl) ? step.profileUrl : 'https://www.roblox.com/', null, step.username + '’s profile');
        profile.target = '_blank';
        profile.rel = 'noopener noreferrer';
        var body = add(el('div'), add(el('p'), 'Put these words in the About of ', profile, ' on Roblox, then come back.'), phrase, el('p', 'form-error hidden'));
        var check = button('Check', 'btn-primary', function () {
          check.disabled = true;
          R.post('account/link/check', { provider: 'roblox' }).then(function (result) {
            check.disabled = false;
            if (result.ok) { R.closeDialog(); R.feedback('Roblox is linked. You can take the words out again.', true); redraw(result.data); return; }
            body.lastChild.textContent = result.data.error || 'That did not work.';
            body.lastChild.classList.remove('hidden');
          });
        });
        var copy = button('Copy', 'btn-secondary', function () { copyText(step.phrase, copy); });
        R.openDialog({ title: 'Link Roblox', body: body, buttons: [check, copy] });
      },
    });
  }

  function copyText(text, node) {
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(text).then(function () { node.textContent = 'Copied'; }, function () {});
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
    var box = part(panel, '2-Step Verification');
    box.appendChild(add(el('div', 'step-state' + (two.enabled ? ' on' : '')), R.icon('shield'), add(el('div'), el('b', null, two.enabled ? 'On' : 'Off'),
      el('p', 'text-secondary', two.enabled ? 'Logging in takes your password and a second step. In Studio, on phones and on Xbox, type a code right after your password.' : 'Protect your account with a second step when you log in.'))));
    line(box, 'Authenticator app', el('span', 'text-secondary', two.totp ? 'On' : 'Authy, Google Authenticator or similar'),
      two.totp ? button('Turn Off', 'btn-secondary btn-sm', turnOff) : button('Set Up', 'btn-primary btn-sm', setUp));
    ['discord', 'roblox'].forEach(function (provider) {
      var linked = data.links[provider];
      // Only while the provider's own sign-in works here: that is what answers.
      if (!data.providers[provider] && !two[provider]) return;
      line(box, PROVIDER[provider], el('span', 'text-secondary', two[provider] ? 'On, ' + (linked ? linked.username : '') : linked ? linked.username : 'Not linked'),
        linked || two[provider] ? button(two[provider] ? 'Turn Off' : 'Turn On', 'btn-secondary btn-sm', function () { useProvider(provider, !two[provider]); })
          : a('#account', 'btn btn-secondary btn-sm', 'Link'));
    });
    if (two.enabled) line(box, 'Backup codes', el('span', 'text-secondary', two.backupLeft + ' left'), button('New Codes', 'btn-secondary btn-sm', newCodes));

    var pass = part(panel, 'Password');
    line(pass, 'Password', '••••••••', button('Change', 'btn-secondary btn-sm', changePassword));

    function setUp() {
      formDialog({
        title: 'Set Up Authenticator', yes: 'Next', secure: true,
        send: function (proof) { return R.post('account/2fa/start', proof); },
        done: scan,
      });
    }

    function scan(start) {
      var qr = el('img', 'qr');
      qr.alt = 'QR code';
      qr.src = 'data:image/svg+xml,' + encodeURIComponent(start.qr);
      var key = el('code', 'setup-key', String(start.secret).replace(/(.{4})(?=.)/g, '$1 '));
      var code = R.input({ max: 7, autocomplete: 'one-time-code', placeholder: '000000' });
      code.inputMode = 'numeric';
      formDialog({
        title: 'Set Up Authenticator', yes: 'Verify',
        intro: add(el('div', 'setup-box'), el('p', null, 'Scan this with your authenticator app.'), qr, add(el('p', 'text-secondary'), 'Or type this key: ', key)),
        fields: [{ label: 'Code from the app', input: code }],
        send: function () { return /^\d{6}$/.test(code.value.replace(/\s/g, '')) ? R.post('account/2fa/enable', { code: code.value.replace(/\s/g, '') }) : 'Type the 6 digits.'; },
        done: function (result) { reload(result.backupCodes); },
      });
    }

    function turnOff() {
      var password = passwordInput();
      var code = R.input({ max: 20, autocomplete: 'one-time-code' });
      formDialog({
        title: 'Turn Off Authenticator', yes: 'Turn Off', fields: [{ label: 'Password', input: password }, { label: 'Code from the app, or a backup code', input: code }],
        send: function () { return password.value && code.value.trim() ? R.post('account/2fa/disable', { password: password.value, code: code.value.trim() }) : 'Type your password and a code.'; },
        done: function () { reload(); },
      });
    }

    function useProvider(provider, on) {
      formDialog({
        title: on ? 'Use ' + PROVIDER[provider] : 'Turn Off ' + PROVIDER[provider], yes: on ? 'Turn On' : 'Turn Off', secure: true,
        send: function (proof) { return R.post('account/2fa/provider', Object.assign({ provider: provider, on: on }, proof)); },
        done: redraw,
      });
    }

    function newCodes() {
      formDialog({
        title: 'New Backup Codes', yes: 'Make Codes', secure: true, intro: el('p', null, 'Your old codes stop working.'),
        send: function (proof) { return R.post('account/2fa/backup', proof); },
        done: function (result) { reload(result.backupCodes); },
      });
    }
  }

  function showCodes(codes) {
    var list = el('ul', 'backup-codes');
    codes.forEach(function (code) { list.appendChild(el('li', null, code)); });
    var copy = button('Copy', 'btn-secondary', function () { copyText(codes.join('\n'), copy); });
    R.openDialog({
      title: 'Backup Codes', body: add(el('div'), el('p', null, 'Keep these somewhere safe. Each one lets you in once if you lose your phone.'), list),
      buttons: [button('Done', 'btn-primary', R.closeDialog), copy],
    });
  }

  R.pages({ settings: settingsPage });
})();
