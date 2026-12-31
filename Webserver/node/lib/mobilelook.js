'use strict';

// The look of the phone app's pages (lib/mobile*.js): the 2017 phone site's
// sizes and colors, written from scratch, and the pieces the pages share.
// Plain HTML without script. The app runs on Android 4.1 and later, where the
// web view can be years old: no flex gap, aspect-ratio or inset here.
// The texts are English here; the finished page gets the player's language
// (lib/languages.js), which leaves what went through escapeHtml() alone.

const art = require('./art');
const { mark, gap } = require('./languages');

// For our own texts; escapeHtml for what players wrote.
const escapeOwn = (text) => String(text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const escapeHtml = (text) => mark(escapeOwn(text));
const number = (value) => Number(value || 0).toLocaleString('en-US');
const short = (value) => {
  const n = Number(value || 0);
  for (const [size, letter] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) if (n >= size) return `${(n / size).toFixed(n < size * 10 ? 1 : 0).replace(/\.0$/, '')}${letter}+`;
  return number(n);
};

const FONTS = [['Light', 300], ['Regular', 400], ['Semibold', 600]]
  .map(([name, weight]) => `@font-face{font-family:"Source Sans Pro";font-weight:${weight};font-display:swap;src:url(/content/fonts/SourceSansPro-${name}.ttf)}`).join('');

const STYLE = `${FONTS}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;font-family:"Source Sans Pro",Roboto,Arial,sans-serif;font-size:16px;font-weight:300;line-height:1.4;background:#e3e3e3;color:#191919;word-wrap:break-word;overflow-wrap:break-word}
main{padding:12px 12px 24px;max-width:720px;margin:0 auto}
h1,h2,h3,p{margin:0}h1{font-size:28px;font-weight:300;line-height:1.2;margin-bottom:12px}h2{font-size:22px;font-weight:300;line-height:1.3}h3{font-size:16px;font-weight:400}
b{font-weight:400}a{color:#00a2ff;text-decoration:none}form{margin:0}img{border:0}
svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linejoin:round;stroke-linecap:round;vertical-align:middle}
.sub{font-size:14px;color:#757575}.text{white-space:pre-wrap}.after{margin-top:12px}
.head{display:flex;align-items:center;justify-content:space-between;margin:18px 0 6px}.head:first-child{margin-top:0}
.card{background:#fff;box-shadow:0 1px 4px 0 rgba(25,25,25,.3);padding:12px;margin-bottom:12px}
.empty{padding:18px 12px;text-align:center;color:#757575}
.msg{padding:9px 12px;margin-bottom:12px;background:#02b757;color:#fff;text-align:center;font-weight:400}.msg.bad{background:#d86868}
.b{display:inline-block;padding:8px 14px;border:1px solid #00a2ff;border-radius:3px;background:#00a2ff;color:#fff;font-family:inherit;font-size:16px;font-weight:400;line-height:20px;text-align:center;-webkit-appearance:none}
.b.green{background:#02b757;border-color:#02b757}.b.grey{background:#fff;border-color:#b8b8b8;color:#191919}
.b.xs{padding:3px 9px;font-size:14px}.b.wide{display:block;width:100%;padding:12px;font-size:21px;line-height:26px}.b.wide svg{width:22px;height:22px;fill:currentColor;margin-top:-4px}
.btns{display:flex;flex-wrap:wrap;margin:6px -3px -3px}.btns>*{margin:3px}.btns.even>*{flex:1 1 auto}.btns.even .b{padding-left:8px;padding-right:8px;white-space:nowrap}.btns.even form .b{width:100%}
.tabs{display:flex;background:#fff;box-shadow:0 1px 4px 0 rgba(25,25,25,.3);margin-bottom:12px;overflow-x:auto;-webkit-overflow-scrolling:touch}
.tabs::-webkit-scrollbar{display:none}.tabs a{flex:1 0 auto;padding:10px 12px;color:#191919;font-weight:400;text-align:center;white-space:nowrap}.tabs a.on{box-shadow:inset 0 -4px 0 #00a2ff}
.search{margin-bottom:12px}input[type=text],input[type=search],input[type=password],input[type=number],textarea{display:block;width:100%;padding:8px 12px;border:1px solid #b8b8b8;border-radius:3px;background:#fff;color:#191919;font-family:inherit;font-size:16px;font-weight:300;line-height:20px;-webkit-appearance:none}
input:focus,textarea:focus{border-color:#00a2ff;outline:0}::-webkit-input-placeholder{color:#b8b8b8}
.copy{padding:8px 12px;border:1px solid #b8b8b8;border-radius:3px;line-height:20px;-webkit-user-select:all;user-select:all}
.form label{display:block;margin-bottom:12px;color:#757575;font-size:14px}.form label input,.form label textarea{margin-top:3px}
.list{background:#fff;box-shadow:0 1px 4px 0 rgba(25,25,25,.3);margin-bottom:12px}
.line{display:flex;align-items:center;padding:9px 12px;color:#191919;border-top:1px solid #e3e3e3}.line:first-child{border-top:0}
.line .t{flex:1;min-width:0}.line b,.line .cut{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.line .t>a{color:#191919}
.line>img,.line>.ph{width:48px;height:48px;margin-right:12px;flex:none;object-fit:cover;background:#f2f2f2}.line .side{flex:none;display:flex;margin-left:9px}.line .side>*{margin-left:6px}
.line.big>img,.line.big>.ph{width:96px;height:96px}
.line.unread b,.line.unread .cut{font-weight:600}.line.whole{display:block}
.face{position:relative;display:block;flex:none;border:1px solid #b8b8b8;border-radius:50%;background:#fff}.face img{display:block;width:100%;height:100%;border-radius:50%;object-fit:cover}
.line .face{width:48px;height:48px;margin-right:12px}
.face i{position:absolute;right:4%;bottom:4%;width:24%;height:24%;min-width:12px;min-height:12px;border:2px solid #fff;border-radius:50%;background:#00a2ff}.face i.at-game{background:#02b757}.face i.at-studio{background:#f68802}
.where.at-game{color:#02b757}.where.at-online{color:#00a2ff}.where.at-studio{color:#f68802}
.scroll{display:flex;overflow-x:auto;margin:0 -12px;padding:2px 12px 6px;-webkit-overflow-scrolling:touch}.scroll::-webkit-scrollbar{display:none}.scroll:after{content:"";flex:none;width:3px}
.scroll .game{flex:none;width:120px;margin-right:9px}
.friend{flex:none;width:72px;margin-right:9px;color:#191919;font-size:14px;text-align:center}.friend .face{width:66px;height:66px;margin:0 auto 3px}.friend>span:last-child{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(102px,1fr));grid-gap:9px}
.game,.thing{display:block;background:#fff;box-shadow:0 1px 4px 0 rgba(25,25,25,.3);color:#191919;min-width:0;padding-bottom:6px}
.pic{position:relative;display:block;padding-top:100%;overflow:hidden;background:#f2f2f2}.pic img{position:absolute;top:0;left:0;width:100%;height:100%;object-fit:cover}.pic.fit{background:#fff;border-bottom:1px solid #e3e3e3}.pic.fit img{object-fit:contain}.pic.wide{padding-top:56.25%}
.letter{position:absolute;top:50%;left:0;width:100%;margin-top:-30px;color:#b8b8b8;font-size:48px;font-style:normal;line-height:60px;text-align:center}
.game .n,.thing .n{display:block;padding:6px 6px 0;font-weight:400;line-height:1.25;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.game .p,.thing .p{display:block;padding:0 6px;font-size:12px;color:#757575;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.thing .price,.thing .owned{display:block;padding:0 6px;font-size:14px}.thing form,.thing label{display:block;padding:6px 6px 0}
.rs{width:1.1em;height:1.1em;margin-right:.25em;vertical-align:-.18em}.price{color:#02b757;font-weight:400}.price.off{color:#757575;font-weight:300}.owned{color:#00a2ff;font-weight:400}
.votes{display:flex;align-items:center;padding:3px 6px 0;color:#b8b8b8}.votes svg{width:14px;height:14px;flex:none}
.bar{flex:1;display:block;height:4px;margin:0 5px;background:#e27676;overflow:hidden}.bar i{display:block;height:4px;background:#52a846}.bar.none{background:#b8b8b8}
.vote{display:flex;align-items:center;margin-top:12px}.vote .bar,.vote .bar i{height:6px}.vote .bar{margin:0 12px}
.vote button{padding:3px;border:0;background:none;color:#757575;font-family:inherit;font-size:14px;font-weight:400}.vote button svg{width:26px;height:26px}.vote .up.on{color:#02b757}.vote .down.on{color:#e27676}
.stats{display:flex;margin:12px 0 0;padding:12px 0 0;border-top:1px solid #e3e3e3}.stats div{flex:1;min-width:0;text-align:center}.stats dt{color:#757575;font-size:14px}.stats dd{margin:0;font-size:18px;font-weight:400}
.hello{display:flex;align-items:center;margin-bottom:6px}.hello .face{width:84px;height:84px;margin-right:15px;background:#fff}.hello h1{margin:0;min-width:0}
.pages{display:flex;justify-content:space-between;align-items:center;margin:12px 0;color:#757575}
.by{color:#757575;margin-bottom:12px}`;

// Our own icons on a 24 x 24 grid (the website's, site/public/js/site.js).
const THUMB = 'M3.5 10.5h4V20h-4zM7.5 11l3.4-7.2c1.6 0 2.5 1.1 2.3 2.6l-.5 3.1h5.6c1.2 0 2 1.1 1.8 2.2l-1.3 6.6c-.2 1-1 1.7-2 1.7H7.5';
const ICONS = {
  up: `<svg viewBox="0 0 24 24"><path d="${THUMB}"/></svg>`,
  down: `<svg viewBox="0 0 24 24"><path transform="rotate(180 12 12)" d="${THUMB}"/></svg>`,
  play: '<svg viewBox="0 0 24 24"><path stroke="none" d="M7 4.2v15.6L20 12z"/></svg>',
  check: '<svg viewBox="0 0 24 24" style="margin:-3px 4px 0 0;color:#02b757;stroke-width:3"><path d="M4.5 12.5l5 5 10-11"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><path d="M5.5 10.5h13V20h-13zM8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5M12 14v2.5"/></svg>',
};

const facePicture = (userId) => `/headshot-thumbnail/image?userId=${encodeURIComponent(userId)}&amp;width=150&amp;height=150&amp;format=png`;
// A round picture; the dot says where they are (offline: no dot).
const face = (userId, presence = 'offline') => `<span class="face"><img src="${facePicture(userId)}" alt="" loading="lazy">${presence === 'offline' ? '' : `<i class="at-${presence}"></i>`}</span>`;

// title is HTML.
const head = (title, href = '', label = 'See All') => `<div class="head"><h2>${title}</h2>${href ? `<a class="b grey xs" href="${href}">${label}</a>` : ''}</div>`;
// entries: { key, label, href }
const tabs = (entries, current) => `<nav class="tabs">${entries.map((entry) => `<a${entry.key === current ? ' class="on"' : ''} href="${escapeHtml(entry.href)}">${escapeOwn(entry.label)}</a>`).join('')}</nav>`;
const empty = (html) => `<div class="card empty">${html}</div>`;
const search = (action, placeholder, value = '', { name = 'keyword', max = 50, hidden = '' } = {}) => `<form class="search" method="get" action="${action}">${hidden}`
  + `<input type="search" name="${name}" value="${escapeHtml(value)}" placeholder="${escapeOwn(placeholder)}" maxlength="${max}"></form>`;
const stats = (pairs) => `<dl class="stats">${pairs.map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join('')}</dl>`;

// What a form's answer said (?msg=, and ok=1 when it worked).
function note(ctx) {
  const text = String(ctx.queryLower.msg ?? '').slice(0, 200);
  return text ? `<div class="msg${ctx.queryLower.ok === '1' ? '' : ' bad'}">${escapeOwn(text)}</div>` : '';
}

// A price with the Robux sign of 2017, where this server has it (lib/art.js).
const robux = (n) => (art.has('robux.svg') ? `<img class="rs" src="/api/launcher/art/robux.svg" alt="R$">${number(n)}` : `R$ ${number(n)}`);
// A game's picture, or its first letter when it has none.
const gamePicture = (game) => (game.thumbnail ? `<img src="/api/thumbnails/${encodeURIComponent(game.placeId)}?v=${encodeURIComponent(game.thumbnail)}" alt="" loading="lazy">`
  : `<i class="letter">${escapeHtml((/[A-Za-z0-9]/.exec(game.name) || ['?'])[0].toUpperCase())}</i>`);
function voteBar({ up, down }) {
  const total = up + down;
  return `<span class="bar${total ? '' : ' none'}"><i style="width:${total ? Math.round((up / total) * 100) : 0}%"></i></span>`;
}
// game: an entry of launcher.gameList; votes: { up, down }.
function gameCard(game, votes) {
  const price = game.price > 0 && !game.owned ? ` · <span class="price">${robux(game.price)}</span>` : '';
  return `<a class="game" href="/games/${encodeURIComponent(game.placeId)}"><span class="pic">${gamePicture(game)}</span>`
    + `<span class="n">${escapeHtml(game.name)}</span><span class="p">${game.private ? 'Private' : `${number(game.playing)} Playing`}${price}</span>`
    + `<span class="votes">${ICONS.up}${voteBar(votes)}${ICONS.down}</span></a>`;
}

module.exports = { STYLE, ICONS, escapeHtml, escapeOwn, gap, number, short, robux, face, facePicture, head, tabs, empty, search, stats, note, gamePicture, voteBar, gameCard };
