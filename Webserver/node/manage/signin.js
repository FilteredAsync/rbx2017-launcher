'use strict';

// Sign-in (#signin, lib/links.js): the Discord and Roblox apps players link
// their accounts through. A secret is only ever sent, never shown again.

const signin = { settings: null, error: null };
const SIGNIN_APPS = [
  { key: 'discord', name: 'Discord', portal: 'https://discord.com/developers/applications', off: 'Off: players see no Discord button.' },
  { key: 'roblox', name: 'Roblox', portal: 'https://create.roblox.com/dashboard/credentials', off: 'Off: players link by putting a phrase in their Roblox profile.' },
];

async function loadSignin() {
  try {
    signin.settings = (await getJson('/api/manage/signin')).settings;
    signin.error = null;
  } catch (error) {
    signin.error = error.message;
  }
  renderSignin();
}

function renderSignin() {
  const body = $('signin-body');
  // Not while something is being typed.
  if (body.contains(document.activeElement) && document.activeElement.matches('input')) return;
  paint(body, JSON.stringify([signin.settings, signin.error]), () => {
    if (!signin.settings) return h('p', { class: 'empty', text: signin.error || 'Loading' });
    return h('div', { class: 'stack' }, SIGNIN_APPS.map((app) => signinCard(app, signin.settings[app.key])));
  });
}

function signinCard(app, now) {
  const on = Boolean(now.clientId && now.set);
  const id = h('input', { value: now.clientId, spellcheck: false, autocomplete: 'off', placeholder: 'Empty turns it off' });
  const secret = h('input', { type: 'password', autocomplete: 'new-password', spellcheck: false, placeholder: now.set ? 'Saved. Type a new one to replace it' : 'From the app\'s page' });
  const save = h('button', { type: 'submit', class: 'btn primary', text: 'Save', disabled: true });
  const field = (label, control) => h('label', { class: 'field' }, h('span', { text: label }), control);
  const form = h('form', { class: 'card signin', autocomplete: 'off', oninput: () => { save.disabled = false; } },
    h('div', { class: 'signin-side' }, h('h2', { text: app.name }),
      h('span', { class: `state ${on ? 'live' : 'off'}`, text: on ? 'On' : 'Off' }),
      on ? null : h('p', { class: 'muted small', text: app.off.replace(/^Off: (.)/, (all, first) => first.toUpperCase()) }),
      h('a', { class: 'out', href: app.portal, target: '_blank', rel: 'noopener noreferrer' }, `${app.name} apps`, icon('external', 's'))),
    h('div', { class: 'signin-main' },
      h('div', { class: 'field' }, h('span', { text: 'Redirect address' }),
        h('div', { class: 'with-button' }, h('code', { class: 'secret', text: now.callback }), btn('Copy', '', () => copyText(now.callback, 'Address copied')))),
      h('div', { class: 'pair' }, field('Client ID', id), field('Client secret', secret)),
      h('div', { class: 'btn-row' }, save)));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!id.value.trim() && now.clientId && !await ask(`Turn off ${app.name}?`, 'Players can no longer link it or use it as a second step.', 'Turn off', true)) return;
    if (id.value.trim() && !secret.value.trim() && !now.set) { toast('Type the client secret too.', 'error'); return; }
    act(async () => {
      const result = await change('POST', '/api/manage/signin', JSON.stringify({ [app.key]: { clientId: id.value.trim(), clientSecret: secret.value.trim() } }));
      document.activeElement.blur();
      signin.settings = result.settings;
      $('signin-body').dataset.sig = '';
      renderSignin();
    }, 'Saving', `${app.name} saved`);
  });
  return form;
}

views.signin = {
  title: 'Sign-in',
  show() { $('signin-body').dataset.sig = ''; renderSignin(); loadSignin(); },
};
