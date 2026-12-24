'use strict';

// Settings: a menu down the left, one panel at a time, as on the website.
// This file has the page and the account's panels (Account Info, Security);
// themes.js and system.js add theirs with settingsPanel().

// key -> { label, node, when(), show() }, in the menu's order. A panel is made
// once and stays, so what was typed in it is still there when you come back.
const settingsPanels = {};
let settingsKey = '';
const settingsNav = el('nav', 'side-menu');
settingsNav.setAttribute('aria-label', 'Settings');
const settingsMain = el('div', 'side-main');
$('page-settings').append(add(el('div', 'side-layout'), settingsNav, settingsMain));

// when: false hides it from the menu. show: runs each time it is opened.
function settingsPanel(key, label, options = {}) {
  const node = el('div', 'settings-panel hidden');
  settingsPanels[key] = Object.assign({ label, node, when: () => true, show: () => {} }, options);
  settingsMain.append(node);
  return node;
}

definePage('settings', {
  tab: null,
  show(root, params) {
    const keys = Object.keys(settingsPanels).filter((key) => settingsPanels[key].when());
    settingsKey = keys.includes(params.panel) ? params.panel : keys.includes(settingsKey) ? settingsKey : keys[0];
    UI.sideMenu(settingsNav, keys.map((key) => [key, settingsPanels[key].label]), settingsKey, (key) => {
      setParams({ panel: key });
      this.show(root, { panel: key });
      const link = [...settingsNav.children].find((node) => node.dataset.key === key);
      if (link) link.focus({ preventScroll: true });
      $('pages').scrollTop = 0;
    });
    for (const key of Object.keys(settingsPanels)) settingsPanels[key].node.classList.toggle('hidden', key !== settingsKey);
    settingsPanels[settingsKey].show(params);
  },
});
const settingsShows = (key) => showing('settings') && settingsKey === key;

// A title over a white card -> the card.
function settingsPart(panel, title, ...head) {
  const box = el('div', 'section-content');
  const heading = el('h2', null, title);
  panel.append(add(el('section', 'section'), head.length ? add(el('div', 'container-header'), heading, ...head) : heading, box));
  return box;
}

// A name, its value and what you can do about it.
function settingLine(box, name, value, action) {
  const row = add(el('div', 'setting-row'), el('span', 'setting-name', name), add(el('span', 'setting-value'), value), add(el('span', 'setting-action'), action));
  box.append(row);
  return row;
}
const greyText = (text) => el('span', 'text-secondary', text);

// --- a form in a dialog that stays open until the server says yes -----------------------------

const passwordInput = () => UI.input({ type: 'password', autocomplete: 'current-password', max: 200 });

// fields: [{ label, input, note }], send(proof) -> a promise, or the text of
// what is wrong. secure: also asks for the password, and for a code once the
// server wants one (2-step verification is on); send gets { password, code? }.
function formDialog(options) {
  const form = el('form', 'form');
  form.noValidate = true;
  add(form, options.intro, ...(options.fields || []).map((entry) => UI.field(entry.label, entry.input, entry.note)));
  let password = null;
  let code = null;
  if (options.secure) {
    password = passwordInput();
    form.append(UI.field('Password', password));
  }
  const error = form.appendChild(UI.errorLine());
  const askCode = () => {
    if (code) { code.select(); return; }
    code = UI.input({ max: 20, autocomplete: 'one-time-code' });
    form.insertBefore(UI.field('Code from your app, or a backup code', code), error);
    code.focus();
  };
  const submit = async (event) => {
    if (event) event.preventDefault();
    if (yes.disabled) return;
    if (password && !password.value) { error.say('Type your password.', password); return; }
    if (code && !code.value.trim()) { error.say('Type a code.', code); return; }
    const proof = password ? { password: password.value } : {};
    if (code) proof.code = code.value.trim();
    const asked = options.send(proof);
    if (typeof asked === 'string') { error.say(asked); return; }
    yes.disabled = true;
    const result = await ask(asked);
    yes.disabled = false;
    if (result.ok && result.data && result.data.needCode) {
      // The first time the new field says it all.
      error.say(code ? result.data.error : '');
      askCode();
      return;
    }
    if (!result.ok) { error.say(result.error); return; }
    dialog.close();
    options.done(result.data);
  };
  const yes = button(options.yes, options.className || 'btn-primary', submit);
  form.addEventListener('submit', submit);
  // Enter in the form sends it: the button one sees is outside.
  const hidden = form.appendChild(el('button', 'sr-only', options.yes));
  hidden.type = 'submit';
  hidden.tabIndex = -1;
  const dialog = UI.openDialog({ title: options.title, body: form, buttons: [yes, button('Cancel', 'btn-secondary', UI.closeDialog)], foot: options.foot });
  return dialog;
}

async function copyWith(node, text) {
  const copied = await ask(api.copy(text));
  if (!copied.ok) return;
  const label = node.textContent;
  node.textContent = 'Copied';
  setTimeout(() => { node.textContent = label; }, 1500);
}

// --- Account Info -------------------------------------------------------------------------------

const PROVIDER_NAMES = { discord: 'Discord', roblox: 'Roblox' };
const HIDDEN_PASSWORD = '••••••••';

const accountPanel = settingsPanel('account', 'Account Info', { show: () => renderAccountSettings() });
const accountBox = accountPanel.appendChild(el('div'));
const securityPanel = settingsPanel('security', 'Security', { when: () => Boolean(me && !me.offline), show: () => renderAccountSettings() });

// The server this launcher plays on; accounts belong to a server. Releases
// have theirs built in, so there is nothing to choose.
const serverPart = settingsPart(accountPanel, 'Server');
const serverForm = serverPart.appendChild(el('form', 'form'));
{
  const box = UI.input({ placeholder: 'https://play.example.com', label: 'Server address' });
  box.id = 'play-server';
  const save = button('Save', 'btn-secondary');
  save.type = 'submit';
  const status = el('p', 'status');
  status.id = 'server-status';
  add(serverForm, UI.field('Address', add(el('div', 'input-group'), box, save)), status);
  serverForm.addEventListener('submit', (event) => { event.preventDefault(); saveServer(); });
}

async function saveServer() {
  const saved = await ask(api.setServer($('play-server').value.trim()));
  if (!saved.ok) { setStatus('server-status', saved.error, 'error'); return; }
  $('play-server').value = saved.data;
  await refreshState();
  setStatus('server-status', 'Saved.', 'good');
  findGames();
  if (!me) return;
  // Another server has its own accounts.
  if (!await api.currentAccount().catch(() => null)) {
    me = null;
    updateIdentity();
    setStatus('server-status', 'Saved. Log in to your account on this server.', 'good');
  }
}

let accountAsked = 0;

// Runs when one of the two panels opens and when you sign in or out.
async function renderAccountSettings(fresh) {
  serverPart.parentNode.classList.toggle('hidden', Boolean(state && state.fixedServer));
  if (!settingsShows('account') && !settingsShows('security')) return;
  const mine = accountAsked += 1;
  if (!me || me.offline) {
    if (settingsKey === 'security') { pages.settings.show(null, {}); return; } // gone from the menu
    accountBox.replaceChildren(me ? offlineAccount() : guestAccount());
    return;
  }
  const box = settingsKey === 'security' ? securityPanel : accountBox;
  if (!box.firstChild) box.append(UI.loadingState());
  const got = fresh ? { ok: true, data: fresh } : await ask(api.security());
  if (mine !== accountAsked || !me) return;
  box.replaceChildren();
  if (settingsKey === 'security') {
    if (got.ok && got.data) drawSecurity(box, got.data);
    else box.append(UI.emptyState(got.error || 'Your server doesn’t have this yet.'));
  } else drawAccount(box, got.ok ? got.data : null);
}

function guestAccount() {
  return add(el('section', 'section'), el('h2', null, 'Account Info'), add(el('div', 'section-content need-account'), el('p', null, 'You are playing as a guest.'),
    add(el('div', 'button-row'), button('Sign Up', 'btn-green', () => openSignIn('signup')), button('Log In', 'btn-secondary', () => openSignIn('signin')))));
}

function offlineAccount() {
  const box = el('div');
  settingLine(settingsPart(box, 'Account Info'), 'Username', me.account.name, button('Log Out', 'btn-secondary btn-sm', () => signOut()));
  box.append(UI.emptyState('The server can’t be reached right now.'));
  return box;
}

// data: account/security, or null from a server that doesn't have it yet.
function drawAccount(root, data) {
  const info = settingsPart(root, 'Account Info');
  settingLine(info, 'Username', me.account.name, data ? iconButton('pencil', 'Change username', 'edit-button', () => changeName(data)) : null);
  settingLine(info, 'Password', HIDDEN_PASSWORD, iconButton('pencil', 'Change password', 'edit-button', changePassword));
  if (data && data.username.previous.length) settingLine(info, 'Past usernames', data.username.previous.join(', '));
  const club = settingLine(info, 'Builders Club', greyText('None'), a(['robux', { tab: 'club' }], 'btn btn-secondary btn-sm', 'See Plans'));
  ask(api.economy('GET', 'membership')).then((got) => {
    if (!got.ok) { club.remove(); return; }
    if (got.data.tier) club.querySelector('.setting-value').textContent = UI.BC_NAMES[got.data.tier] || got.data.tier;
  });

  const personal = settingsPart(root, 'Personal');
  const bio = UI.input({ rows: 4, max: 200, label: 'About you', placeholder: 'Say something about yourself' });
  bio.className = 'text-input';
  bio.disabled = true;
  const saveBio = button('Save', 'btn-secondary btn-sm', async () => {
    const saved = await ask(api.saveBio(bio.value));
    feedback(saved.ok ? 'Saved.' : saved.error, saved.ok);
  });
  ask(api.profile(me.account.userId)).then((got) => { bio.value = got.ok ? got.data.bio || '' : ''; bio.disabled = !got.ok; });
  add(personal, bio, add(el('div', 'form-buttons'), saveBio));

  if (data) {
    const links = settingsPart(root, 'Linked Accounts');
    for (const provider of ['discord', 'roblox']) {
      const linked = data.links[provider];
      if (provider === 'discord' && !linked && !data.providers.discord) { settingLine(links, 'Discord', greyText('Not available yet')); continue; }
      settingLine(links, PROVIDER_NAMES[provider], linked ? linked.username : greyText('Not linked'),
        linked ? button('Unlink', 'btn-secondary btn-sm', () => unlinkAccount(provider, linked)) : button('Link', 'btn-secondary btn-sm', () => linkAccount(provider, data)));
    }
  }
  root.append(add(el('p', 'settings-out'), button('Log Out', 'btn-secondary', () => signOut())));
}

function changeName(data) {
  const { price, balance } = data.username;
  const cost = () => add(el('p'), 'A new username costs ', UI.priceNode(price, 'inline'), '.');
  if (balance < price) {
    UI.openDialog({
      title: 'Change Username',
      body: add(cost(), ' You have ', UI.priceNode(balance, 'inline'), '.'),
      buttons: [button('Get R$', 'btn-green', () => { UI.closeDialog(); go('robux', { tab: 'robux' }); }), button('Cancel', 'btn-secondary', UI.closeDialog)],
    });
    return;
  }
  const name = UI.input({ max: 20, autocomplete: 'off' });
  const password = passwordInput();
  formDialog({
    title: 'Change Username',
    yes: 'Buy',
    className: 'btn-green',
    intro: cost(),
    fields: [{ label: 'New username', input: name }, { label: 'Password', input: password }],
    foot: el('p', 'modal-foot', `Your balance after this will be R$ ${number(balance - price)}.`),
    send: () => {
      if (!NAME_RULE.test(name.value.trim())) return NAME_HELP;
      if (!password.value) return 'Type your password.';
      return api.changeUsername({ name: name.value.trim(), password: password.value });
    },
    done: async () => {
      const now = await api.currentAccount().catch(() => null);
      if (now && now.account) me = now;
      storage('lastName', me.account.name);
      feedback(`You are ${me.account.name} now.`, true);
      updateIdentity();
    },
  });
}

function changePassword() {
  const now = passwordInput();
  const next = UI.input({ type: 'password', autocomplete: 'new-password', max: 200 });
  const again = UI.input({ type: 'password', autocomplete: 'new-password', max: 200 });
  formDialog({
    title: 'Change Password',
    yes: 'Update',
    fields: [{ label: 'Current password', input: now }, { label: 'New password', input: next }, { label: 'New password again', input: again }],
    send: () => {
      if (!now.value || !next.value) return 'Type your current and new password.';
      if (next.value.length < MIN_PASSWORD) return `Pick a new password of at least ${MIN_PASSWORD} characters.`;
      if (next.value !== again.value) return 'The new passwords don’t match.';
      return api.changePassword({ current: now.value, password: next.value });
    },
    done: () => feedback('Password changed. You were logged out everywhere else.', true),
  });
}

// --- linking Discord and Roblox -------------------------------------------------------------------

function unlinkAccount(provider, linked) {
  formDialog({
    title: `Unlink ${PROVIDER_NAMES[provider]}`,
    yes: 'Unlink',
    secure: true,
    intro: el('p', null, `${linked.username} will no longer be linked.`),
    send: (proof) => api.changeSecurity('account/unlink', Object.assign({ provider }, proof)),
    done: (fresh) => renderAccountSettings(fresh),
  });
}

function linkAccount(provider, data) {
  if (provider === 'roblox' && !data.providers.roblox) { linkByProfile(); return; }
  formDialog({
    title: `Link ${PROVIDER_NAMES[provider]}`,
    yes: 'Next',
    secure: true,
    send: (proof) => api.changeSecurity('account/link', Object.assign({ provider }, proof)),
    done: () => waitForLink(provider),
  });
}

// Discord's or Roblox's page opened in the browser and ends with a question
// there. This looks again when you come back, and now and then.
function waitForLink(provider) {
  const name = PROVIDER_NAMES[provider];
  let timer = null;
  const look = async () => {
    const fresh = await ask(api.security());
    if (timer === null || !fresh.ok || !fresh.data.links[provider]) return;
    dialog.close();
    feedback(`${name} is linked.`, true);
    renderAccountSettings(fresh.data);
  };
  const dialog = UI.openDialog({
    title: `Link ${name}`,
    body: el('p', null, `Say yes on ${name}’s page in your browser, then come back.`),
    buttons: [button('Check', 'btn-primary', look), button('Cancel', 'btn-secondary', UI.closeDialog)],
    onClose: () => { clearInterval(timer); timer = null; window.removeEventListener('focus', look); },
  });
  timer = setInterval(() => { if (!document.hidden) look(); }, 6000);
  window.addEventListener('focus', look);
}

// Without Roblox's own sign-in: six words in your Roblox profile's About show
// that it is yours.
function linkByProfile() {
  const name = UI.input({ max: 20, autocomplete: 'off' });
  formDialog({
    title: 'Link Roblox',
    yes: 'Next',
    secure: true,
    fields: [{ label: 'Your Roblox username', input: name }],
    send: (proof) => (name.value.trim() ? api.changeSecurity('account/link', Object.assign({ provider: 'roblox', username: name.value.trim() }, proof)) : 'Type your Roblox username.'),
    done: (step) => {
      const page = /^https:\/\/www\.roblox\.com\//.test(step.profileUrl) ? step.profileUrl : 'https://www.roblox.com/';
      const error = UI.errorLine();
      const check = button('Check', 'btn-primary', async () => {
        check.disabled = true;
        const result = await ask(api.changeSecurity('account/link/check', { provider: 'roblox' }));
        check.disabled = false;
        if (!result.ok) { error.say(result.error); return; }
        dialog.close();
        feedback('Roblox is linked. You can take the words out again.', true);
        renderAccountSettings(result.data);
      });
      const copy = button('Copy', 'btn-secondary', () => copyWith(copy, step.phrase));
      const dialog = UI.openDialog({
        title: 'Link Roblox',
        body: add(el('div'), add(el('p'), 'Put these words in the About of ', a(() => api.openPage(page), null, `${step.username}’s profile`), ' on Roblox, then come back.'),
          el('p', 'link-phrase selectable', step.phrase), error),
        buttons: [check, copy],
      });
    },
  });
}

// --- Security: two-step verification ------------------------------------------------------------------

function drawSecurity(root, data) {
  const two = data.twoStep;
  const redraw = (fresh) => {
    renderAccountSettings(fresh);
    if (fresh.backupCodes && fresh.backupCodes.length) showCodes(fresh.backupCodes);
  };
  // After a change that answers less than the whole state.
  const reload = async (codes) => {
    const fresh = await ask(api.security());
    if (fresh.ok) redraw(Object.assign({}, fresh.data, { backupCodes: codes || null }));
  };

  const box = settingsPart(root, '2-Step Verification');
  box.append(add(el('div', `step-state${two.enabled ? ' on' : ''}`), icon('shield'), add(el('div'), el('b', null, two.enabled ? 'On' : 'Off'),
    el('p', 'text-secondary', two.enabled ? 'Logging in takes your password and a second step. In Studio, on phones and on Xbox, type a code right after your password.' : 'Protect your account with a second step when you log in.'))));
  settingLine(box, 'Authenticator app', greyText(two.totp ? 'On' : 'Authy, Google Authenticator or similar'),
    two.totp ? button('Turn Off', 'btn-secondary btn-sm', turnOff) : button('Set Up', 'btn-primary btn-sm', setUp));
  for (const provider of ['discord', 'roblox']) {
    const linked = data.links[provider];
    // Only while the provider's own sign-in works here: that is what answers.
    if (!data.providers[provider] && !two[provider]) continue;
    settingLine(box, PROVIDER_NAMES[provider], greyText(two[provider] ? `On, ${linked ? linked.username : ''}` : linked ? linked.username : 'Not linked'),
      linked || two[provider] ? button(two[provider] ? 'Turn Off' : 'Turn On', 'btn-secondary btn-sm', () => useProvider(provider, !two[provider]))
        : a(['settings', { panel: 'account' }], 'btn btn-secondary btn-sm', 'Link'));
  }
  if (two.enabled) settingLine(box, 'Backup codes', greyText(`${two.backupLeft} left`), button('New Codes', 'btn-secondary btn-sm', newCodes));
  settingLine(settingsPart(root, 'Password'), 'Password', HIDDEN_PASSWORD, button('Change', 'btn-secondary btn-sm', changePassword));

  function setUp() {
    formDialog({ title: 'Set Up Authenticator', yes: 'Next', secure: true, send: (proof) => api.changeSecurity('account/2fa/start', proof), done: scan });
  }

  function scan(start) {
    const qr = el('img', 'qr');
    qr.alt = 'QR code';
    qr.src = `data:image/svg+xml,${encodeURIComponent(start.qr)}`;
    const code = UI.input({ max: 7, autocomplete: 'one-time-code', placeholder: '000000' });
    code.inputMode = 'numeric';
    const typed = () => code.value.replace(/\s/g, '');
    formDialog({
      title: 'Set Up Authenticator',
      yes: 'Verify',
      intro: add(el('div', 'setup-box'), el('p', null, 'Scan this with your authenticator app.'), qr,
        add(el('p', 'text-secondary'), 'Or type this key: ', el('code', 'setup-key', String(start.secret).replace(/(.{4})(?=.)/g, '$1 ')))),
      fields: [{ label: 'Code from the app', input: code }],
      send: () => (/^\d{6}$/.test(typed()) ? api.changeSecurity('account/2fa/enable', { code: typed() }) : 'Type the 6 digits.'),
      done: (result) => reload(result.backupCodes),
    });
  }

  function turnOff() {
    const password = passwordInput();
    const code = UI.input({ max: 20, autocomplete: 'one-time-code' });
    formDialog({
      title: 'Turn Off Authenticator',
      yes: 'Turn Off',
      fields: [{ label: 'Password', input: password }, { label: 'Code from the app, or a backup code', input: code }],
      send: () => (password.value && code.value.trim() ? api.changeSecurity('account/2fa/disable', { password: password.value, code: code.value.trim() }) : 'Type your password and a code.'),
      done: () => reload(),
    });
  }

  function useProvider(provider, on) {
    formDialog({
      title: on ? `Use ${PROVIDER_NAMES[provider]}` : `Turn Off ${PROVIDER_NAMES[provider]}`,
      yes: on ? 'Turn On' : 'Turn Off',
      secure: true,
      send: (proof) => api.changeSecurity('account/2fa/provider', Object.assign({ provider, on }, proof)),
      done: redraw,
    });
  }

  function newCodes() {
    formDialog({
      title: 'New Backup Codes',
      yes: 'Make Codes',
      secure: true,
      intro: el('p', null, 'Your old codes stop working.'),
      send: (proof) => api.changeSecurity('account/2fa/backup', proof),
      done: (result) => reload(result.backupCodes),
    });
  }
}

// Shown once, when they are made.
function showCodes(codes) {
  const list = add(el('ul', 'backup-codes'), ...codes.map((code) => el('li', 'selectable', code)));
  const copy = button('Copy', 'btn-secondary', () => copyWith(copy, codes.join('\n')));
  const save = button('Save', 'btn-secondary', async () => {
    const saved = await ask(api.saveCodes(codes));
    if (!saved.ok) feedback(saved.error);
    else if (saved.data.file) save.textContent = 'Saved';
  });
  UI.openDialog({
    title: 'Backup Codes',
    locked: true, // closed only by Done: they can't be seen again
    body: add(el('div'), el('p', null, 'Keep these somewhere safe. Each one lets you in once if you lose your phone.'), list),
    buttons: [button('Done', 'btn-primary', UI.closeDialog), copy, save],
  });
}
