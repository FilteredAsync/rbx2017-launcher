// The page a warned or banned account sees instead of the site: what
// happened, when it ends, and how to appeal.
(function () {
  'use strict';
  var R = window.Rbx;
  var $ = R.$, el = R.el, add = R.add, a = R.a, button = R.button;

  // "3 days", "5 hours": how long a ban was given for, or has left.
  function span(ms) {
    var hours = Math.max(1, Math.round(ms / 3600000));
    return hours < 36 ? R.plural(hours, 'hour', 'hours') : R.plural(Math.round(hours / 24), 'day', 'days');
  }

  function page() {
    var root = $('moderation-root');
    R.loadMe(true).then(function (me) {
      if (me.offline) { root.appendChild(R.emptyState(T('The game server isn\'t answering. Try again in a minute.'))); return; }
      if (!me.account || !me.moderation) { location.replace(me.account ? '/home' : '/login'); return; }
      draw(me.moderation, me.account);
    });

    function draw(state, account) {
      root.textContent = '';
      if (!state) { location.replace('/home'); return; }
      var warning = state.type === 'warn';
      var length = state.until ? new Date(state.until) - new Date(state.at) : 0;
      var title = warning ? T('Warning') : state.locked ? T('Your account is locked') : state.until ? T('Banned for {0}', span(length)) : T('Banned');
      document.title = Lang.title(title + ' - Radon');
      var card = el('section', 'section-content notice');
      card.appendChild(el('h1', null, title));
      card.appendChild(el('p', null, warning ? T('Something on your account broke the rules, {0}.', account.name)
        : state.locked ? T('An admin has to unlock it before you can play again, {0}.', account.name) : T('Your account broke the rules, {0}.', account.name)));
      var facts = el('dl', 'notice-facts');
      function fact(name, value, className) { if (value) add(facts, add(el('div'), el('dt', null, name), el('dd', className || null, value))); }
      fact(T('Reviewed'), R.whenText(state.at, true));
      fact(T('Reason'), state.locked ? T.server(state.reason) : state.reason);
      fact(T('Moderator note'), state.note);
      if (!state.locked) fact(T('Offending item'), state.text, 'notice-item');
      if (!warning && !state.locked) fact(T('Ends'), state.until ? R.dayText(state.until, 'long') + (state.over ? '' : ' ' + T('({0} left)', span(new Date(state.until) - Date.now()))) : T('Never'));
      card.appendChild(facts);

      if (warning || state.over) {
        var agree = R.checkLine(T('I will follow the rules'), false);
        var go = button(warning ? T('Continue') : T('Reactivate My Account'), 'btn-green', function () {
          go.disabled = true;
          R.post('moderation/acknowledge').then(function (result) {
            if (!result.ok) { go.disabled = false; R.feedback(result.data.error || T('That did not work.')); return; }
            R.storeMe(null);
            location.replace(result.data.moderation ? '/not-approved' : '/home');
          });
        });
        go.disabled = true;
        agree.box.addEventListener('change', function () { go.disabled = !agree.box.checked; });
        add(card, agree, go);
      }
      root.appendChild(card);
      root.appendChild(appeal(state, account));
      root.appendChild(add(el('p', 'notice-out'), button(T('Log Out'), 'btn-secondary btn-sm', R.logOut)));
    }

    function appeal(state, account) {
      var box = el('section', 'section-content form notice-appeal');
      box.appendChild(el('h2', null, T('Appeal')));
      var past = state.appeal;
      if (past) {
        var WORD = { open: T('Waiting for an answer'), accepted: T('Accepted'), denied: T('Denied') };
        add(box, add(el('div', 'appeal-sent'), add(el('div', 'appeal-head'), el('b', null, WORD[past.status] || past.status), el('span', 'text-secondary', R.whenText(past.at, true))), el('p', 'about-text', past.text),
          past.answer ? add(el('blockquote', 'appeal-answer'), el('b', null, T('Answer')), el('p', 'about-text', past.answer)) : null));
      }
      if (state.canAppeal) {
        var text = R.input({ rows: 5, max: 1000 });
        var send = button(T('Send Appeal'), 'btn-primary', function () {
          if (text.value.trim().length < 10) { R.feedback(T('Write a little more first.')); text.focus(); return; }
          send.disabled = true;
          R.post('moderation/appeal', { id: state.id, text: text.value }).then(function (result) {
            send.disabled = false;
            if (!result.ok) { R.feedback(result.data.error || T('That did not work.')); return; }
            R.storeMe(null);
            R.feedback(T('Appeal sent.'), true);
            draw(result.data.moderation, account);
          });
        });
        add(box, R.field(T('Why should this change?'), text), add(el('div', 'form-buttons'), send));
      }
      var discord = a(R.DISCORD, 'btn btn-secondary btn-sm', T('Appeal on Discord'));
      discord.target = '_blank';
      discord.rel = 'noopener noreferrer';
      box.appendChild(add(el('p', 'appeal-discord'), discord));
      return box;
    }
  }

  R.pages({ 'not-approved': page });
})();
