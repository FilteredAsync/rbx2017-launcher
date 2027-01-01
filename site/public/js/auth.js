// The front page (signed out), logging in with its second step, signing up
// and the download page.
(function () {
  'use strict';
  var R = window.Rbx;
  var $ = R.$, el = R.el, add = R.add, a = R.a, button = R.button, post = R.post;
  var NAME_RULE = /^[A-Za-z0-9_]{3,20}$/;
  var MIN_PASSWORD = 6;

  // Cloudflare Turnstile, only when the site has keys for it.
  var turnstileLoading = null;
  function loadTurnstile() {
    if (!turnstileLoading) {
      turnstileLoading = new Promise(function (resolve, reject) {
        var script = document.createElement('script');
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.onload = function () { if (window.turnstile) resolve(window.turnstile); else reject(new Error('no turnstile')); };
        script.onerror = function () { reject(new Error('no turnstile')); };
        document.head.appendChild(script);
      });
    }
    return turnstileLoading;
  }

  function errorLine() {
    var line = el('p', 'form-error hidden');
    line.setAttribute('role', 'alert');
    line.say = function (text, input) {
      line.textContent = text || '';
      line.classList.toggle('hidden', !text);
      if (text && input) input.focus();
    };
    return line;
  }

  function done() {
    R.storeMe(null);
    location.href = R.safeNext() || '/home';
  }

  // The log in or sign up form, into container.
  function authForm(container, mode, me, startError) {
    var signup = mode === 'signup';
    var form = el('form', 'form auth-form');
    form.noValidate = true;
    function text(label, type, autocomplete, maxLength) {
      var box = R.input({ type: type, max: maxLength, placeholder: label, label: label, autocomplete: autocomplete });
      if (type === 'text') { box.spellcheck = false; box.autocapitalize = 'off'; }
      form.appendChild(box);
      return box;
    }
    var name = text(signup ? T('Username (don\'t use your real name)') : T('Username'), 'text', 'username', 20);
    var password = text(signup ? T('Password (at least {0} characters)', MIN_PASSWORD) : T('Password'), 'password', signup ? 'new-password' : 'current-password', 200);
    var again = signup ? text(T('Password again'), 'password', 'new-password', 200) : null;
    var by = signup ? text(T('Invited by (optional)'), 'text', 'off', 21) : null;
    if (by) by.value = (new URLSearchParams(location.search).get('by') || '').slice(0, 21); // an invite link

    var check = null;
    var checkId = null;
    var checkToken = '';
    if (signup && me && me.turnstile) {
      check = form.appendChild(el('div', 'turnstile'));
      loadTurnstile().then(function (turnstile) {
        checkId = turnstile.render(check, {
          sitekey: me.turnstile,
          theme: document.documentElement.hasAttribute('data-dark') ? 'dark' : 'light',
          callback: function (token) { checkToken = token; },
          'expired-callback': function () { checkToken = ''; },
          'error-callback': function () { checkToken = ''; },
        });
      }, function () {
        check.textContent = T('The human check didn\'t load. Turn off blockers for this site and reload.');
      });
    }

    var error = form.appendChild(errorLine());
    var submit = el('button', 'btn btn-block ' + (signup ? 'btn-green' : 'btn-secondary'), signup ? T('Sign Up') : T('Log In'));
    submit.type = 'submit';
    form.appendChild(submit);

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      error.say('');
      var who = name.value.trim();
      if (!NAME_RULE.test(who)) return error.say(T('Usernames are 3 to 20 letters, digits or underscores.'), name);
      if (!password.value) return error.say(T('Type your password.'), password);
      if (signup && password.value.length < MIN_PASSWORD) return error.say(T('Pick a password of at least {0} characters.', MIN_PASSWORD), password);
      if (signup && again.value !== password.value) return error.say(T('The passwords don\'t match.'), again);
      if (check && !checkToken) return error.say(T('Finish the human check first.'));
      submit.disabled = true;
      submit.textContent = signup ? T('Signing up…') : T('Logging in…');
      post(signup ? 'signup' : 'login', { name: who, password: password.value, turnstile: checkToken || undefined, invitedBy: by && by.value.trim() ? by.value.trim() : undefined }).then(function (result) {
        if (result.ok) { done(); return; }
        if (result.data.twoStep) { twoStep(container, result.data, me); return; }
        submit.disabled = false;
        submit.textContent = signup ? T('Sign Up') : T('Log In');
        if (check && window.turnstile && checkId !== null) { window.turnstile.reset(checkId); checkToken = ''; }
        error.say(result.data.error || T('That did not work. Try again.'));
      });
    });

    container.textContent = '';
    container.appendChild(form);
    if (startError) error.say(startError);
    if (!('ontouchstart' in window) && container.closest('.auth-card')) name.focus();
  }

  // ---- the second step ----
  var PROVIDER = { discord: T('Discord'), roblox: T('Roblox') };

  // state: {challenge, methods}. A code from the app, a backup code, or a yes
  // from the linked Discord or Roblox account.
  function twoStep(container, state, me) {
    var heading = document.querySelector('.auth-card h1');
    var other = $('auth-other');
    if (heading) heading.textContent = T('2-Step Verification');
    if (other) other.classList.add('hidden');
    var polling = null;

    function back(text) {
      clearTimeout(polling);
      if (heading) heading.textContent = T('Log In');
      if (other) other.classList.remove('hidden');
      authForm(container, 'signin', me, text);
    }

    function show(method) {
      clearTimeout(polling);
      container.textContent = '';
      if (PROVIDER[method]) external(method); else code(method);
      var others = state.methods.filter(function (name) { return name !== method; });
      var list = el('ul', 'step-others');
      others.forEach(function (name) {
        var label = name === 'totp' ? T('Use my authenticator app') : name === 'backup' ? T('Use a backup code') : T('Use my {0} account', PROVIDER[name]);
        var choose = button(label, 'link-button', function () { show(name); });
        choose.classList.remove('btn');
        list.appendChild(add(el('li'), choose));
      });
      var cancel = button(T('Log in as someone else'), 'link-button', function () { back(''); });
      cancel.classList.remove('btn');
      list.appendChild(add(el('li'), cancel));
      container.appendChild(list);
    }

    function code(method) {
      var app = method !== 'backup';
      var form = el('form', 'form auth-form');
      form.noValidate = true;
      form.appendChild(el('p', 'step-text', app ? T('Type the 6-digit code from your authenticator app.') : T('Type one of your backup codes. Each works once.')));
      var box = R.input({ max: app ? 7 : 20, label: app ? T('Code') : T('Backup code'), autocomplete: 'one-time-code' });
      box.className = 'code-input' + (app ? '' : ' wide');
      box.spellcheck = false;
      box.autocapitalize = 'off';
      if (app) { box.inputMode = 'numeric'; box.placeholder = '000000'; }
      var error = errorLine();
      var submit = el('button', 'btn btn-green btn-block', T('Verify'));
      submit.type = 'submit';
      add(form, box, error, submit);
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        var typed = box.value.trim();
        if (!typed) { error.say(T('Type the code.'), box); return; }
        submit.disabled = true;
        post('login/verify', { challenge: state.challenge, method: app ? 'totp' : 'backup', code: typed }).then(function (result) {
          if (result.ok) { done(); return; }
          if (result.status === 410) { back(result.data.error); return; }
          submit.disabled = false;
          box.select();
          error.say(result.data.error || T('That code did not work.'), box);
        });
      });
      container.appendChild(form);
      box.focus();
      // Six digits are the whole code: no need to press the button too.
      if (app) box.addEventListener('input', function () { if (/^\d{6}$/.test(box.value.replace(/\s/g, '')) && !submit.disabled) form.requestSubmit(); });
    }

    function external(provider) {
      var label = PROVIDER[provider];
      var box = el('div', 'form auth-form');
      var text = el('p', 'step-text', T('Say yes with the {0} account you linked.', label));
      var error = errorLine();
      var open = button(T('Continue with {0}', label), 'btn-primary btn-block', function () {
        // Opened by the click itself, so pop-up blockers let it through.
        var page = window.open('about:blank', '_blank');
        if (page) page.opener = null;
        error.say('');
        open.disabled = true;
        post('login/external', { challenge: state.challenge, provider: provider }).then(function (result) {
          open.disabled = false;
          if (!result.ok) {
            if (page) page.close();
            if (result.status === 410) { back(result.data.error); return; }
            error.say(result.data.error || T('That did not work. Try again.'));
            return;
          }
          if (page) page.location.replace(result.data.url);
          else {
            // Blocked: a plain link instead, since this page has to stay open.
            var link = a(result.data.url, 'btn btn-primary btn-block', T('Open {0}', label));
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            open.replaceWith(link);
          }
          text.textContent = T('Waiting for your answer on {0}.', label);
          if (!box.querySelector('.loading-dots')) box.insertBefore(R.loadingState(), text);
          open.textContent = T('Open {0} again', label);
          clearTimeout(polling);
          poll(0);
        });
      });
      function poll(tries) {
        polling = setTimeout(function () {
          post('login/poll', { challenge: state.challenge }).then(function (result) {
            if (result.ok && result.data.account) { done(); return; }
            if (result.status === 410 || tries > 300) { back(result.data.error || T('That took too long. Log in again.')); return; }
            poll(tries + 1);
          });
        }, 2000);
      }
      add(box, text, error, open);
      container.appendChild(box);
    }

    show(state.methods.indexOf('totp') !== -1 ? 'totp' : state.methods[0] || 'backup');
  }

  function authPage(mode) {
    return function () {
      R.loadMe(true).then(function (me) {
        if (me.account) { location.replace(R.safeNext() || '/home'); return; }
        var link = $('auth-other') && $('auth-other').querySelector('a');
        var next = R.safeNext();
        if (link && next) link.href += '?next=' + encodeURIComponent(next);
        var step = null;
        if (mode === 'signin') {
          // Came from the fields in the front page's bar: only the second step is left.
          try { step = JSON.parse(sessionStorage.getItem('login-step')); sessionStorage.removeItem('login-step'); } catch (error) { /* no storage */ }
        }
        if (step && step.challenge && Array.isArray(step.methods)) twoStep($('auth-form'), step, me);
        else authForm($('auth-form'), mode, me);
      });
    };
  }

  // ---- the front page ----
  function landingPage() {
    R.loadMe().then(function (me) {
      if (me.account && !me.moderation) { location.replace('/home'); return; }
      authForm($('auth-form'), 'signup', me);
    });
    // The bar is see-through over the picture until the page scrolls.
    var bar = $('header');
    function paint() { bar.classList.toggle('clear', window.scrollY < 40); }
    paint();
    window.addEventListener('scroll', paint, { passive: true });

    var rows = $('home-rows');
    R.skeletonCards(rows.appendChild(el('div', 'game-row-track')), 6);
    R.gamesWithVotes().then(function (result) {
      rows.textContent = '';
      R.offlineAlert(result, rows);
      if (!result.games) return;
      if (!result.stale) {
        var playing = result.games.reduce(function (sum, game) { return sum + game.playing; }, 0);
        if (playing) $('online-count').textContent = T('{0} online now', R.plural(playing, 'player', 'players'));
      }
      if (!result.games.length) { rows.appendChild(R.emptyState(T('No games yet.'))); return; }
      rows.appendChild(R.gameRow(T('Popular'), R.sorted(result.games, 'popular').slice(0, 18), '/games?sort=popular'));
      rows.appendChild(R.gameRow(T('Recently Added'), R.sorted(result.games, 'recent').slice(0, 18), '/games?sort=recent'));
      mosaic(result.games);
    });
  }

  function mosaic(games) {
    var box = $('hero-mosaic');
    var pictures = R.sorted(games, 'popular').filter(R.thumbUrl);
    if (!box || !pictures.length) return;
    for (var i = 0; i < 60; i++) {
      var img = el('img');
      img.src = R.thumbUrl(pictures[(i * 7) % pictures.length]);
      img.alt = '';
      img.decoding = 'async';
      box.appendChild(img);
    }
  }

  // ---- download ----
  function downloadPage() {
    R.getJson('release').then(function (result) {
      var info = result.ok && result.data;
      var list = $('release-info');
      if (!info || !list) return;
      function row(label, value) { add(list, add(el('div'), el('dt', null, label), el('dd', null, value))); }
      row(T('Version'), info.version);
      if (info.size) row(T('Size'), Math.round(info.size / 1048576) + ' MB');
      if (info.date) row(T('Updated'), R.dayText(info.date));
    });
  }

  R.pages({ home: landingPage, login: authPage('signin'), signup: authPage('signup'), download: downloadPage });
})();
