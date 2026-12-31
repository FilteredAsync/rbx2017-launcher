'use strict';

// Starts the window and keeps it current: the state from the main process,
// what is read every few seconds, news, updates, and what the launcher tells
// or asks once. The pages are in the other files; see core.js for how they
// fit together.

// --- the state (main.js state:get) ---------------------------------------------------------------

async function refreshState() {
  const got = await ask(api.state());
  if (!got.ok) return;
  const before = state;
  state = got.data;
  if (!before) {
    $('play-server').value = (state.clientConfig && state.clientConfig.centralUrl) || 'http://127.0.0.1';
    $('start-foot').textContent = T('Launcher {0}', state.version);
  }
  optionsChanged();
  showUpdate(state.update);
  paintGameRunning();
  paintHosting();
  showFiles();
  updateMusic();
  updatePage();
  if (before && state.needsFiles && !state.gettingFiles && !downloadingFiles && !filesAgain) getFirstFiles();
}
api.onStatusChanged(() => refreshState());

// The game while it is open, bottom right, with a way to close it.
function paintGameRunning() {
  const open = gameOpen();
  // It closed (or failed) before its window took over.
  if (loading && loading.started && !loading.failed && !open) hideLoading();
  task('game', !open || loading ? '' : lastPlayGame ? T('{0} is open.', lastPlayGame.name) : T('The game is open.'), { action: [T('Close'), () => ask(api.stopClient()).then(refreshState)] });
  if (gameShown) { paintPlay(); drawServers(); }
}

// Unread chats and messages, trades that wait for you.
async function refreshCounts() {
  if (!me || me.offline) { showCounts({ chat: 0, messages: 0, trades: 0 }); return; }
  const [talk, trades] = await Promise.all([ask(api.talk('GET', 'counts')), ask(api.economy('GET', 'trades?kind=inbound'))]);
  if (talk.ok) showCounts({ chat: talk.data.chat || 0, messages: talk.data.messages || 0 });
  if (trades.ok) showCounts({ trades: (trades.data.trades || []).length });
}
api.onTalkNews((news) => { if (news) showCounts({ chat: news.chat || 0, messages: news.messages || 0 }); });

// --- news ------------------------------------------------------------------------------------------------
// From the host (their server's /manage page) and from the project. Checked
// every two minutes; dismissed ones stay hidden on this PC. An important one
// also drops down from the bar the first time.

let newsList = [];

function storedIds(key) {
  try { return new Set(JSON.parse(storage(key) || '[]')); } catch (error) { return new Set(); }
}
const storeIds = (key, ids) => storage(key, JSON.stringify([...ids].slice(-200)));

const shownNews = () => { const gone = storedIds('newsDismissed'); return newsList.filter((item) => !gone.has(item.id)); };

function dismissNews(item) {
  storeIds('newsDismissed', storedIds('newsDismissed').add(item.id));
  updatePage();
}

function newsArticle(item) {
  return add(el('article', 'news-item'), item.title ? el('h3', null, item.title) : null, el('p', 'about-text', item.text),
    el('time', 'text-secondary', item.source === 'project' ? T('From Radon, {0}', UI.dayText(item.postedAt, 'long')) : UI.dayText(item.postedAt, 'long')));
}

async function loadNews() {
  const got = await ask(api.announcements());
  if (!got.ok) return;
  // Server not reached: keep showing its last ones rather than clearing them.
  const kept = got.data.serverReached ? [] : newsList.filter((item) => item.source === 'server');
  newsList = [...got.data.announcements, ...kept];
  updatePage();
  popNews();
}

function popNews() {
  if (screen !== 'shell') return;
  const seen = storedIds('newsSeen');
  const fresh = newsList.filter((item) => !seen.has(item.id));
  if (!fresh.length) return;
  storeIds('newsSeen', fresh.reduce((ids, item) => ids.add(item.id), seen));
  const gone = storedIds('newsDismissed');
  const loud = fresh.find((item) => item.level === 'important' && !gone.has(item.id));
  if (loud) feedback(`${loud.title ? `${loud.title}: ` : ''}${loud.text}`, true, 15000);
}

// --- told or asked once -----------------------------------------------------------------------------------

function afterEntering() {
  setTimeout(popNews, 400);
  // Once per version, the first time the pages open after an update.
  if (state && storage('seenVersion') !== state.version) {
    storage('seenVersion', state.version);
    setTimeout(() => { if (!UI.dialogOpen() && !moderation) showWhatsNew(state.version); }, 500);
  }
  setTimeout(offerTailscaleRemoval, 3000);
}

// The server no longer needs Tailscale: once it answers without it.
let tailscaleOffered = false;
async function offerTailscaleRemoval() {
  if (tailscaleOffered || screen !== 'shell') return;
  if (UI.dialogOpen() || loading) { setTimeout(offerTailscaleRemoval, 5000); return; } // after what is open
  const got = await ask(api.tailscaleOffer());
  if (!got.ok || !got.data.offer || tailscaleOffered || UI.dialogOpen()) return;
  tailscaleOffered = true;
  const status = el('p', 'status');
  const remove = button(T('Uninstall'), 'btn-primary', async () => {
    remove.disabled = true;
    status.textContent = T('Follow the Windows prompts to finish.');
    const done = await ask(api.tailscaleUninstall());
    remove.disabled = false;
    if (done.ok && done.data.removed) { dialog.close(); feedback(T('Tailscale is removed.'), true); return; }
    status.textContent = done.ok ? T('Tailscale is still installed. Remove it in Windows Settings, Apps.') : done.error;
  });
  const dialog = UI.openDialog({
    title: 'Tailscale',
    body: add(el('div'), el('p', null, T('The server works without Tailscale now. Remove it from this PC?')), status),
    buttons: [remove, button(T('Keep It'), 'btn-secondary', () => { ask(api.tailscaleKeep()); dialog.close(); })],
  });
}

// The host moved the server to another PC; the main process switched over.
api.onServerMoved(async (info) => {
  $('play-server').value = info.to;
  feedback(T('Your server moved to {0}. You are still logged in.', info.to), true, 12000);
  await refreshState();
  findGames();
  setTimeout(offerTailscaleRemoval, 4000);
});

// A notification or the tray asks for a page.
api.onOpenView((name) => {
  if (screen !== 'shell') return;
  if (name === 'chat') { chatDock.openList(); return; }
  const page = { players: 'friends', people: 'friends', trades: 'trade' }[name] || name;
  if (pages[page]) go(page);
});

// --- start -------------------------------------------------------------------------------------------------

// Straight in when already signed in, else the log in page. The first run
// after the small Setup.exe gets the game files meanwhile, and starts with a
// new account (without a server address: with the page that asks for it).
async function enter() {
  const first = Boolean(state && state.needsFiles);
  if (first && !getFirstFiles()) { enterShell(['settings', { panel: 'storage' }]); return; }
  $('start-status').textContent = T('Signing in…');
  const now = await api.currentAccount().catch(() => null);
  if (now && now.account) await signedIn(now);
  else if (placeBefore.place && placeBefore.place.guest) await playAsGuest();
  else openSignIn(first ? 'signup' : 'signin');
}

// Whatever shows is looked at again every 15 seconds.
setInterval(() => {
  if (screen !== 'shell' || document.hidden) return;
  findGames();
  refreshPeople(true);
  if (current && pages[current.name].refresh) pages[current.name].refresh();
}, 15000);
setInterval(refreshState, 5000);
setInterval(() => { if (screen === 'shell') refreshCounts(); }, 20000);
setTimeout(loadNews, 2500);
setInterval(loadNews, 2 * 60 * 1000);
requestAnimationFrame(pollGamepad);

Lang.page(document.body); // what index.html brings along
updateIdentity();
refreshState().then(() => { pagesReady(); return enter(); });
