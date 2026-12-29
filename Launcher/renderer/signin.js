'use strict';

// Logging in, its second step, signing up and logging out. The window shows
// this on its own page; "Play as a guest" goes on without an account.

let signInMode = 'signin'; // signin | signup
let approving = null; // waiting for a yes on Discord or Roblox

function openSignIn(mode) {
  UI.closeDialog();
  UI.closePopover();
  showScreen('account');
  signInForm(mode === 'signup' ? 'signup' : 'signin');
}

// Back to the pages, when there is one to go back to.
function leaveSignIn() {
  if (!current) return;
  clearTimeout(approving);
  showScreen('shell');
  if (navByKeys()) focusPage();
}

function signInCard(title, ...children) {
  $('account-root').replaceChildren(add(el('div', 'auth-card'), el('h1', null, title), ...children));
}

function signInForm(mode, startError) {
  clearTimeout(approving);
  signInMode = mode;
  const signup = mode === 'signup';
  const form = el('form', 'form auth-form');
  form.noValidate = true;
  const text = (label, type, autocomplete, max) => form.appendChild(UI.input({ type, max, placeholder: label, label, autocomplete }));
  const name = text(signup ? 'Username (don’t use your real name)' : 'Username', 'text', 'username', 20);
  const password = text(signup ? `Password (at least ${MIN_PASSWORD} characters)` : 'Password', 'password', signup ? 'new-password' : 'current-password', 200);
  const again = signup ? text('Password again', 'password', 'new-password', 200) : null;
  const by = signup ? text('Invited by (optional)', 'text', 'off', 21) : null;
  name.value = signup ? '' : storage('lastName') || '';
  const error = form.appendChild(UI.errorLine());
  const send = button(signup ? 'Sign Up' : 'Log In', `btn-block ${signup ? 'btn-green' : 'btn-primary'}`);
  send.type = 'submit';
  form.append(send);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (send.disabled) return;
    error.say('');
    const who = name.value.trim();
    if (!NAME_RULE.test(who)) { error.say(NAME_HELP, name); return; }
    if (!password.value) { error.say('Type your password.', password); return; }
    if (signup && password.value.length < MIN_PASSWORD) { error.say(`Pick a password of at least ${MIN_PASSWORD} characters.`, password); return; }
    if (signup && again.value !== password.value) { error.say('The passwords don’t match.', again); return; }
    if (!serverAddress()) { error.say('Set your server address first (Change server).'); return; }
    send.disabled = true;
    send.textContent = signup ? 'Signing up…' : 'Logging in…';
    const got = await ask(api.signIn({ name: who, password: password.value, mode, invitedBy: by ? by.value.trim() : '' }));
    send.disabled = false;
    send.textContent = signup ? 'Sign Up' : 'Log In';
    if (!got.ok) { error.say(got.error); return; }
    if (got.data.twoStep) secondStep(got.data);
    else signedIn({ account: got.data.account, offline: false }, got.data.created);
  });

  const others = add(el('p', 'auth-other'), signup ? 'Have an account? ' : 'New here? ', textButton(signup ? 'Log in' : 'Sign up', () => signInForm(signup ? 'signin' : 'signup')));
  const server = state && state.fixedServer ? null : add(el('p', 'auth-server'), el('span', null, serverAddress() || 'No server yet'), ' ', textButton('Change server', () => {
    if (!me) playAsGuest(['settings', { panel: 'account' }]);
    else go('settings', { panel: 'account' });
  }));
  signInCard(signup ? 'Sign Up' : 'Log In', form, others, add(el('div', 'auth-guest'), button('Play as a Guest', 'btn-secondary btn-block', () => playAsGuest())), server);
  if (startError) error.say(startError);
  (name.value ? password : name).focus();
}

// --- the second step ------------------------------------------------------------------------------

// step: { challenge, methods }. A code from the app, a backup code, or a yes
// from the linked Discord or Roblox account.
function secondStep(step) {
  const startOver = (text) => signInForm('signin', text);
  const show = (method) => {
    clearTimeout(approving);
    const others = el('ul', 'step-others');
    for (const name of step.methods.filter((entry) => entry !== method)) {
      const label = name === 'totp' ? 'Use my authenticator app' : name === 'backup' ? 'Use a backup code' : `Use my ${PROVIDER_NAMES[name] || name} account`;
      others.append(add(el('li'), textButton(label, () => show(name))));
    }
    others.append(add(el('li'), textButton('Log in as someone else', () => startOver(''))));
    signInCard('2-Step Verification', PROVIDER_NAMES[method] ? approval(method) : codeForm(method), others);
    const first = $('account-root').querySelector('input, .btn');
    if (first) first.focus();
  };

  const codeForm = (method) => {
    const app = method !== 'backup';
    const form = el('form', 'form auth-form');
    form.noValidate = true;
    const box = UI.input({ max: app ? 7 : 20, label: app ? 'Code' : 'Backup code', autocomplete: 'one-time-code', placeholder: app ? '000000' : '' });
    box.className = `code-input${app ? '' : ' wide'}`;
    if (app) box.inputMode = 'numeric';
    const error = UI.errorLine();
    const send = button('Verify', 'btn-green btn-block');
    send.type = 'submit';
    add(form, el('p', 'step-text', app ? 'Type the 6-digit code from your authenticator app.' : 'Type one of your backup codes. Each works once.'), box, error, send);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const code = box.value.trim();
      if (!code) { error.say('Type the code.', box); return; }
      if (send.disabled) return;
      send.disabled = true;
      const got = await ask(api.verifySignIn({ challenge: step.challenge, method: app ? 'totp' : 'backup', code }));
      send.disabled = false;
      if (!form.isConnected) return;
      if (!got.ok) { box.select(); error.say(got.error, box); return; }
      if (got.data.gone) startOver(got.data.error);
      else signedIn({ account: got.data.account, offline: false });
    });
    // Six digits are the whole code: no need to press the button too.
    if (app) box.addEventListener('input', () => { if (/^\d{6}$/.test(box.value.replace(/\s/g, ''))) form.requestSubmit(); });
    return form;
  };

  const approval = (provider) => {
    const label = PROVIDER_NAMES[provider];
    const box = el('div', 'form auth-form');
    const text = el('p', 'step-text', `Say yes with the ${label} account you linked.`);
    const error = UI.errorLine();
    let dots = null;
    const open = button(`Continue with ${label}`, 'btn-primary btn-block', async () => {
      error.say('');
      open.disabled = true;
      const got = await ask(api.approveSignIn({ challenge: step.challenge, provider }));
      open.disabled = false;
      if (!got.ok) { error.say(got.error); return; }
      if (got.data.gone) { startOver(got.data.error); return; }
      text.textContent = `Waiting for your answer on ${label}, in your browser.`;
      open.textContent = `Open ${label} again`;
      if (!dots) { dots = UI.loadingState(); box.prepend(dots); }
      clearTimeout(approving);
      poll(0);
    });
    const poll = (tries) => {
      approving = setTimeout(async () => {
        const got = await ask(api.pollSignIn(step.challenge));
        if (!box.isConnected) return;
        if (got.ok && got.data.account) signedIn({ account: got.data.account, offline: false });
        else if ((got.ok && got.data.gone) || tries > 300) startOver((got.data && got.data.error) || 'That took too long. Log in again.');
        else poll(tries + 1);
      }, 2000);
    };
    return add(box, text, error, open);
  };

  show(step.methods.includes('totp') ? 'totp' : step.methods[0] || 'backup');
}

// --- in and out ---------------------------------------------------------------------------------------

// current: { account, offline, moderation? } from the main process.
async function signedIn(account, created) {
  clearTimeout(approving);
  me = account;
  guest = false;
  storage('lastName', account.account.name);
  friendData = null;
  counts = {};
  enterShell();
  if (created) feedback(`Welcome, ${account.account.name}!`, true);
  if (account.moderation !== undefined) showModeration(account.moderation);
  else checkModeration();
  const data = await editor.load(account.account);
  refreshPictures(Boolean(data && (!data.hasImage || data.hasHead === false)), false);
}

async function playAsGuest(place) {
  me = null;
  guest = true;
  friendData = null;
  enterShell(place);
  const data = await editor.load(null);
  refreshPictures(Boolean(data && (!data.hasImage || data.hasHead === false)), true);
}

// Into the pages, from the start or the log in screen.
function enterShell(place) {
  const [name, params] = place || (current && !pages[current.name].needsAccount ? [current.name, current.params] : ['home', {}]);
  trail.length = 0;
  updateIdentity();
  open({ name, params: params || {} });
  findGames();
  refreshPeople(true);
  refreshCounts();
  takeLink();
  afterEntering(); // app.js: news, what's new
}

async function signOut() {
  await api.signOut().catch(() => {});
  me = null;
  guest = false;
  friendData = null;
  current = null;
  trail.length = 0;
  showModeration(null);
  updateIdentity();
  openSignIn('signin');
}
