// The parts every page shares: the head's icons, fonts and scripts, the blue
// bar, the left column's place and the footer. This writes them into each
// public/**/*.html, between the page's own title and its own content, so
// they are changed here once:
//
//   node site/shell.mjs        (then node site/stamp.mjs)
//
// A page says who it is with <body data-page="...">, and what it needs with
//   data-js="games people"   its scripts (js/games.js, js/people.js)
//   data-css="develop"       a stylesheet of its own (css/develop.css)
//   data-ads="leaderboard skyscraper"  where ads may go (js/site.js fills them)
// Everything else in the file is left as it is.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');

// The tab a page belongs under.
const TAB_OF = {
  games: 'games', game: 'games',
  catalog: 'catalog', item: 'catalog',
  develop: 'develop', configure: 'develop', library: 'develop', 'library-item': 'develop', scripting: 'develop',
  robux: 'robux',
};
const TABS = [['games', '/games', 'Games'], ['catalog', '/catalog', 'Catalog'], ['develop', '/develop', 'Develop'], ['robux', '/robux', 'ROBUX']];

// The bar is in the page itself, so it is there before any script: two icons of js/icons.js.
const drawn = {};
new Function('window', fs.readFileSync(path.join(PUBLIC, 'js', 'icons.js'), 'utf8'))(drawn);
const line = (name) => `<svg class="icon" viewBox="0 0 28 28" aria-hidden="true"><path d="${drawn.RadonIcons[name].s}"/></svg>`;
const MENU = line('menu');
const SEARCH = line('search');

const HEAD = `<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">
<link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Source+Sans+Pro:wght@300;400;600;700&amp;display=swap">`;

function head(js, css) {
  return [HEAD, '<script src="/js/theme.js"></script>', '<script src="/js/i18n.js" data-lang=""></script>', '<link rel="stylesheet" href="/css/site.css">',
    ...css.map((name) => `<link rel="stylesheet" href="/css/${name}.css">`),
    '<script src="/js/icons.js" defer></script>', '<script src="/js/site.js" defer></script>', '<script src="/js/dock.js" defer></script>',
    ...js.map((name) => `<script src="/js/${name}.js" defer></script>`)].join('\n');
}

function header(page) {
  const tabs = TABS.map(([key, href, label]) => `      <a href="${href}"${TAB_OF[page] === key ? ' aria-current="page"' : ''}>${label}</a>`).join('\n');
  return `<header class="rbx-header" id="header">
  <div class="header-row">
    <button class="nav-toggle" id="nav-toggle" type="button" aria-label="Menu" aria-controls="left-col" aria-expanded="false">${MENU}</button>
    <a class="brand" href="/" aria-label="Radon home"><span class="brand-logo" aria-hidden="true"></span><span class="brand-name">Radon</span></a>
    <nav class="header-nav" aria-label="Main">
${tabs}
    </nav>
    <form class="header-search" id="header-search" action="/games" method="get" role="search">
      <input type="search" name="q" placeholder="Search" aria-label="Search" autocomplete="off" maxlength="60" role="combobox" aria-expanded="false" aria-controls="search-menu" aria-autocomplete="list">
      <button type="submit" aria-label="Search">${SEARCH}</button>
      <ul class="search-menu hidden" id="search-menu" role="listbox" aria-label="Search in"></ul>
    </form>
    <div class="header-right"><button class="header-icon search-open" id="search-open" type="button" aria-label="Search">${SEARCH}</button><div class="header-account" id="header-account"></div></div>
  </div>
</header>`;
}

const LEFT = '<nav class="left-col" id="left-col" aria-label="Your pages"></nav>';

const FOOTER = `<footer class="site-footer">
  <nav class="footer-links" aria-label="Footer">
    <a href="/forum">Forum</a>
    <a href="/badges">Badges</a>
    <a href="/download">Download</a>
    <a href="/help">Help</a>
    <a class="privacy" href="/help#privacy">Privacy</a>
    <a href="https://github.com/FilteredAsync/rbx2017-launcher">GitHub</a>
  </nav>
  <p class="footer-note">Radon is a fan project. It is not affiliated with or endorsed by Roblox Corporation.</p>
</footer>`;

const words = (tag, name) => ((new RegExp(`\\b${name}="([^"]*)"`).exec(tag) || [])[1] || '').split(/\s+/).filter((word) => /^[a-z0-9-]+$/.test(word));

function build(html, name) {
  const body = /<body\b[^>]*>/.exec(html);
  if (!body) throw new Error(`${name}: no <body>`);
  const page = (/\bdata-page="([^"]+)"/.exec(body[0]) || [])[1] || '';
  let out = html;
  // The head's shared lines: everything from the icon to </head>.
  const at = out.search(/<link rel="icon"|<!--shell-->/);
  if (at < 0) throw new Error(`${name}: no <!--shell--> in <head>`);
  out = `${out.slice(0, at)}${head(words(body[0], 'data-js'), words(body[0], 'data-css'))}\n${out.slice(out.indexOf('</head>'))}`;
  const rest = out.slice(out.indexOf(body[0]) + body[0].length)
    .replace(/<header class="rbx-header"[\s\S]*?<\/header>\s*/, '')
    .replace(/<nav class="left-col"[\s\S]*?<\/nav>\s*/, '')
    .replace(/<footer class="site-footer"[\s\S]*?<\/footer>\s*/, '')
    .replace(/^\s+/, '');
  const end = rest.indexOf('</body>');
  const footer = /\bdata-footer="none"/.test(body[0]) ? '' : `\n${FOOTER}\n`;
  return `${out.slice(0, out.indexOf(body[0]))}${body[0]}\n${header(page)}\n${LEFT}\n\n${rest.slice(0, end).trimEnd()}\n${footer}</body>\n</html>\n`;
}

let changed = 0;
const pages = fs.readdirSync(PUBLIC, { recursive: true }).map(String).filter((file) => file.endsWith('.html'));
for (const name of pages) {
  const file = path.join(PUBLIC, name);
  const before = fs.readFileSync(file, 'utf8');
  const after = build(before, name);
  if (after === before) continue;
  fs.writeFileSync(file, after);
  changed++;
}
console.log(`${pages.length} pages, ${changed} changed`);
