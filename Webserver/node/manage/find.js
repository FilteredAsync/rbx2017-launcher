'use strict';

// The top bar's search: pages, games (name, creator or place ID) and players
// (name, old names or user ID). Ctrl+K opens it, the arrows move, Enter goes.

const finder = { items: [], at: 0 };
const FIND_PAGES = [
  ['Home', 'home', 'overview dashboard start'],
  ['Analytics', 'analytics', 'statistics new users countries map retention platforms'],
  ['Games', 'games', 'library places'],
  ['Converter', 'games/converter', 'conversion steps rules'],
  ['Missing assets', 'assets', 'sounds images animations replace'],
  ['Found copies of assets', 'assets/review', 'review approve'],
  ['Accounts', 'players', 'users players admins robux'],
  ['Inbox', 'inbox', 'reports flags flagged messages moderation chat filter queue appeals waiting'],
  ['Decided', 'inbox/done', 'log history moderation upheld dismissed'],
  ['Warnings and bans', 'inbox/bans', 'moderation banned sanctions'],
  ['Samples', 'inbox/samples', 'anti-cheat executor exploit dll file found protection'],
  ['Rules', 'inbox/rules', 'moderation settings filter blocked words allowed links strikes ladder anti-cheat'],
  ['Announcements', 'news', 'messages post'],
  ['Ads', 'ads', 'banners advertising'],
  ['Server', 'server', 'status updates restart install version website key'],
  ['Robux', 'robux', 'economy money earn builders club daily'],
  ['Performance', 'performance', 'cpu gpu ram temperature network'],
  ['Logs', 'logs', 'errors requests studio'],
  ['Player logs', 'playerlogs', 'launcher client crash game log'],
  ['Sign-in', 'signin', 'discord roblox oauth client'],
];

// 0: starts with it, 1: a word starts with it, 2: contains it, -1: no.
function matchRank(text, asked) {
  const at = String(text || '').toLowerCase().indexOf(asked);
  if (at < 0) return -1;
  return at === 0 ? 0 : /[^a-z0-9]/.test(String(text).toLowerCase()[at - 1]) ? 1 : 2;
}

function findAll(typed) {
  const asked = typed.trim().toLowerCase();
  const best = (list, limit) => list.filter((item) => item.rank >= 0).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name)).slice(0, limit);
  const rankOf = (...texts) => texts.reduce((low, [text, extra]) => { const rank = matchRank(text, asked); return rank < 0 ? low : low < 0 ? rank + extra : Math.min(low, rank + extra); }, -1);
  const pages = best(FIND_PAGES.map(([name, hash, words]) => ({ name, hash, group: 'Pages', picture: () => icon('page'), rank: asked ? rankOf([name, 0], [words, 3]) : -1 })), 5);
  if (!asked) {
    // Nothing typed yet: the busiest games.
    const busiest = data.places.filter((place) => playersIn(place)).sort((a, b) => playersIn(b) - playersIn(a)).slice(0, 5);
    return busiest.map((place) => ({ name: place.name, hash: `games/${place.placeId}`, group: 'Playing now', note: plural(playersIn(place), 'player'), picture: () => thumb(place) }));
  }
  const games = best(data.places.map((place) => ({
    name: place.name, hash: `games/${place.placeId}`, group: 'Games', note: place.placeId, picture: () => thumb(place),
    rank: rankOf([place.name, 0], [place.placeId, 1], [place.creator && place.creator.name, 4]),
  })), 8);
  const accounts = best(data.accounts.map((account) => {
    const names = account.previousNames || [];
    const old = names.find((name) => matchRank(name, asked) >= 0);
    const own = rankOf([account.name, 0], [String(account.userId), 1]);
    return {
      name: account.name, hash: playerHash(account.name), group: 'Players', note: own < 0 && old ? `Was ${old}` : `User ${account.userId}`, picture: () => facePic(account.name),
      rank: own >= 0 ? own : old ? 5 : -1,
    };
  }), 8);
  // The group with the best match comes first.
  return [pages, games, accounts].filter((group) => group.length).sort((a, b) => a[0].rank - b[0].rank).flat();
}

function paintFinder() {
  const list = $('find-list');
  const typed = $('find-box').value;
  finder.items = findAll(typed);
  finder.at = Math.min(finder.at, Math.max(0, finder.items.length - 1));
  const rows = [];
  let group = null;
  finder.items.forEach((item, i) => {
    if (item.group !== group) { group = item.group; rows.push(h('div', { class: 'find-group', text: group })); }
    rows.push(h('a', {
      class: `find-item${i === finder.at ? ' on' : ''}`, id: `find-${i}`, href: `#${item.hash}`, role: 'option', tabIndex: -1, 'aria-selected': String(i === finder.at),
      onpointermove: () => { if (finder.at !== i) { finder.at = i; lightFinder(); } },
      onclick: (event) => { event.preventDefault(); goFound(item); },
    }, item.picture(), h('span', { class: 'name', text: item.name }), item.note && h('span', { class: 'note', text: item.note })));
  });
  if (!rows.length) rows.push(h('div', { class: 'find-none', text: typed.trim() ? `Nothing found for "${typed.trim()}".` : 'Type a name or an ID.' }));
  list.replaceChildren(...rows);
  lightFinder();
}
function lightFinder() {
  for (const row of $('find-list').querySelectorAll('.find-item')) {
    const on = row.id === `find-${finder.at}`;
    row.classList.toggle('on', on);
    row.setAttribute('aria-selected', String(on));
    if (on) row.scrollIntoView({ block: 'nearest' });
  }
  if (finder.items.length) $('find-box').setAttribute('aria-activedescendant', `find-${finder.at}`);
  else $('find-box').removeAttribute('aria-activedescendant');
}
function openFinder() {
  finder.at = 0;
  $('find-list').hidden = false;
  $('find-box').setAttribute('aria-expanded', 'true');
  paintFinder();
}
function closeFinder() {
  $('find-list').hidden = true;
  $('find-box').setAttribute('aria-expanded', 'false');
}
function goFound(item) {
  if (!item) return;
  $('find-box').value = '';
  $('find-box').blur();
  closeFinder();
  location.hash = item.hash;
}

document.addEventListener('DOMContentLoaded', () => {
  const box = $('find-box');
  box.addEventListener('focus', openFinder);
  box.addEventListener('input', () => { finder.at = 0; if ($('find-list').hidden) openFinder(); else paintFinder(); });
  box.addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && finder.items.length) {
      event.preventDefault();
      if ($('find-list').hidden) { openFinder(); return; }
      finder.at = (finder.at + step + finder.items.length) % finder.items.length;
      lightFinder();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      goFound(finder.items[finder.at]);
    } else if (event.key === 'Escape') {
      event.stopPropagation();
      if (box.value) { box.value = ''; paintFinder(); } else box.blur();
    }
  });
  document.addEventListener('pointerdown', (event) => { if (!$('find').contains(event.target)) closeFinder(); });
  box.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== box) closeFinder(); }, 120));
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k' && unlocked && !document.querySelector('dialog[open]')) {
      event.preventDefault();
      box.focus();
      box.select();
    }
  });
});
