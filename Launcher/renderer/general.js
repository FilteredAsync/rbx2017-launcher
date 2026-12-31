'use strict';

// Settings: Privacy, Notifications and Billing, which the server keeps with
// the account (hidden on a server without them), and General, the launcher's
// own switches (options.js in the main process).

let accountPrefs = null; // { privacy, notices, language }, null: signed out, or a server without them
let prefsOf = null; // whose they are

async function loadAccountPrefs() {
  const userId = me && !me.offline ? me.account.userId : null;
  if (!userId) { accountPrefs = null; prefsOf = null; return; }
  const got = await ask(api.accountSettings());
  if (!me || me.account.userId !== userId) return;
  if (!got.ok) return; // no connection: as it was
  const had = Boolean(accountPrefs);
  accountPrefs = got.data;
  prefsOf = userId;
  useAccountLanguage();
  if (had !== Boolean(accountPrefs) && showing('settings')) pages.settings.show(null, {});
}

// The language picked on the website, or on another PC, counts here too.
function useAccountLanguage() {
  const code = accountPrefs && accountPrefs.language;
  if (!code || !(Lang.LANGUAGES || {})[code] || code === Lang.chosen) return;
  storage(Lang.KEY, code);
  if (storage(Lang.KEY) === code) location.reload();
}
const hasPrefs = () => Boolean(me && !me.offline && accountPrefs && prefsOf === me.account.userId);

async function savePrefs(change) {
  accountPrefs = await api.accountSettings(change);
  return accountPrefs;
}

// --- Privacy ------------------------------------------------------------------------------------

// Only friends chat.
const WHO = [['everyone', T('Everyone')], ['friends', T('Friends')], ['nobody', T('No one')]];
const PRIVACY_PARTS = [
  [T('Contact Settings'), [['message', T('Who can message me?')], ['chat', T('Who can chat with me?')]]],
  [T('Other Settings'), [['join', T('Who can follow me into games?')], ['trade', T('Who can trade with me?')], ['inventory', T('Who can see my inventory?')]]],
];

const privacyPanel = settingsPanel('privacy', T('Privacy'), { when: hasPrefs, show: () => { drawPrivacy(); loadAccountPrefs().then(drawPrivacy); } });
const privacyPicks = {};
for (const [title, lines] of PRIVACY_PARTS) {
  const box = settingsPart(privacyPanel, title);
  for (const [key, question] of lines) {
    const pick = UI.select(key === 'chat' ? WHO.slice(1) : WHO, 'friends', question, async (value) => {
      const saved = await ask(savePrefs({ privacy: { [key]: value } }));
      if (!saved.ok) feedback(saved.error);
      drawPrivacy();
    });
    privacyPicks[key] = pick;
    settingLine(box, question, null, pick).classList.add('wide');
  }
}
function drawPrivacy() {
  for (const [key, pick] of Object.entries(privacyPicks)) {
    const value = accountPrefs && accountPrefs.privacy && accountPrefs.privacy[key];
    pick.parentNode.parentNode.classList.toggle('hidden', !value);
    if (value && document.activeElement !== pick) pick.value = value;
  }
}

// --- Notifications -----------------------------------------------------------------------------------

const NOTICE_LINES = [['messages', T('Messages and chat')], ['friends', T('Friend requests')], ['trades', T('Trades')], ['groups', T('Groups')]];
const noticePanel = settingsPanel('notifications', T('Notifications'), { when: hasPrefs, show: () => { drawNotices(); loadAccountPrefs().then(drawNotices); } });
const noticeBox = settingsPart(noticePanel, T('Notify me about'));
const noticeSwitches = {};
for (const [key, label] of NOTICE_LINES) {
  noticeSwitches[key] = UI.toggle(label, true, (on) => savePrefs({ notices: { [key]: on } }));
  settingLine(noticeBox, label, null, noticeSwitches[key]).classList.add('wide');
}
function drawNotices() {
  for (const [key, node] of Object.entries(noticeSwitches)) {
    const value = accountPrefs && accountPrefs.notices && accountPrefs.notices[key];
    node.parentNode.parentNode.classList.toggle('hidden', typeof value !== 'boolean');
    node.set(value);
  }
}

// --- Billing ----------------------------------------------------------------------------------------------

const billingPanel = settingsPanel('billing', T('Billing'), { when: hasPrefs, show: () => drawBilling() });
async function drawBilling() {
  if (!billingPanel.firstChild) billingPanel.append(UI.loadingState());
  const got = await ask(api.economy('GET', 'membership'));
  if (!settingsShows('billing')) return;
  billingPanel.replaceChildren();
  const club = settingsPart(billingPanel, T('Membership'));
  if (got.ok) {
    const { data } = got;
    settingLine(club, T('Current membership'), data.tier ? UI.BC_NAMES[data.tier] || data.tier : T('None'),
      a(['robux', { tab: 'club' }], 'btn btn-secondary btn-sm', data.tier ? T('Change') : T('See Plans')));
    if (data.tier) {
      settingLine(club, data.autoRenew ? T('Renews on') : T('Ends on'), UI.dayText(data.until));
      settingLine(club, T('Renew every 30 days'), null, UI.toggle(T('Renew every 30 days'), data.autoRenew, async (on) => {
        await api.economy('POST', 'membership/renew', { on });
        drawBilling();
      })).classList.add('wide');
    }
  } else club.append(UI.emptyState(got.error));
  const money = settingsPart(billingPanel, T('Balance'));
  settingLine(money, T('My balance'), robux ? UI.priceNode(robux.balance, 'inline') : greyText('-'), a(['robux', { tab: 'transactions' }], 'btn btn-secondary btn-sm', T('Transactions')));
}

// --- General ------------------------------------------------------------------------------------------------

const generalPanel = settingsPanel('general', T('General'), { show: () => drawGeneral() });
const generalBox = settingsPart(generalPanel, T('General'));
const optionNodes = {};

async function setOption(change) {
  const options = await api.setOptions(change);
  if (state) state.options = options;
  optionsChanged();
  return options;
}

// A line with a switch or a choice for one of the launcher's settings.
function optionLine(name, label, note, choices) {
  const node = choices ? UI.select(choices, '', label, async (value) => {
    const picked = choices.find((entry) => String(entry[0]) === value)[0];
    const done = await ask(setOption({ [name]: picked }));
    if (!done.ok) feedback(done.error);
    drawGeneral();
  }) : UI.toggle(label, false, (on) => setOption({ [name]: on }));
  optionNodes[name] = node;
  const row = settingLine(generalBox, label, note ? greyText(note) : null, node);
  row.classList.add('wide');
  return row;
}

optionLine('extras', T('Radon tabs'), T('Pages and tabs Roblox did not have in 2017, in purple.'));
optionLine('messageNotices', T('Message notifications'));

// The languages i18n.js has words for; the account remembers the choice too.
const LANGUAGES = Object.entries(Lang.LANGUAGES || {});
const languagePick = UI.select([['', T('Same as this PC')], ...LANGUAGES.map(([code, [name]]) => [code, name])], Lang.chosen || '', T('Language'), async (code) => {
  try { if (code) localStorage.setItem(Lang.KEY, code); else localStorage.removeItem(Lang.KEY); } catch (error) { /* storage blocked */ }
  if (hasPrefs()) await ask(savePrefs({ language: code }));
  location.reload();
});
const languageRow = settingLine(generalBox, T('Language'), null, languagePick);
languageRow.classList.add('wide');
languageRow.classList.toggle('hidden', LANGUAGES.length < 2);

optionLine('loadingWindow', T('Loading window'), '', [['launcher', T('In the launcher')], ['window', T('Separate window')]]);
optionLine('cacheGB', T('Game downloads'), '', [['auto', T('Automatic')], [1, '1 GB'], [2, '2 GB'], [5, '5 GB'], [10, '10 GB'], ['none', T('No limit')]]);
optionLine('sendLogs', T('Send logs'), T('Launcher and game logs go to the server after a game. They are deleted after 2 hours.'));

function drawGeneral() {
  if (!state || !state.options) return;
  // The small windows (bootstrapper/) speak the same language.
  if ('language' in state.options && state.options.language !== (Lang.chosen || '')) { state.options.language = Lang.chosen || ''; ask(api.setOptions({ language: state.options.language })); }
  for (const [name, node] of Object.entries(optionNodes)) {
    if (node.set) node.set(state.options[name]);
    else node.value = String(state.options[name]);
  }
}

// Radon tabs show or hide by themselves (style.css, .radon-only).
function optionsChanged() {
  document.documentElement.toggleAttribute('data-extras', Boolean(state && state.options && state.options.extras));
}
