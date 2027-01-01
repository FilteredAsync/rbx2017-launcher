'use strict';

// Players' themes (src/app/themepack.cpp) against the website's and the old
// launcher's themepack.js: the same clean copy and the same id.
//   node Player/test/themepack.js <radon-test program> [a pack of your own ...]
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ThemePack = require('../../Launcher/renderer/themepack.js');

const program = path.resolve(process.argv[2]);
const png = 'data:image/png;base64,iVBORw0KGgo=';
const good = { rbx2017Theme: 1, name: 'Sunset', base: 'web2017' };
const made = {
  plain: good,
  full: Object.assign({}, good, { name: '  Große <b>Nacht</b>\u0001 ✨', dark: true, year: 2016, author: 'Someone', description: 'Two\nlines', preview: 'sky.png', targets: ['site', 'launcher', 'moon'],
    vars: { '--accent': '#ff7a00', '--page-img': 'url("sky.png")', bad: 'x', '--r': 4, '--x': 'red; } body { color: blue !important', '--u': 'url(https://a.example/x.png)', '--empty': '  ' },
    css: { launcher: '/* hi */ .a > .b { background: url(sky.png) no-repeat, url("asset:sky.png"), url( \'https://x/y\' ) } @import url("evil.css"); .c { width: expression(alert(1)); background: image-set("a" 1x); src: u\\72l(x) } \\75 rl(https://q) </style>', site: '.x{}' },
    assets: { 'sky.png': png, '../up.png': png, 'page.html': 'data:text/html;base64,AAAA', 'two words.png': ` ${png}\n` } }),
  strings: Object.assign({}, good, { css: `.a{background:url("${png}");content:"\\201C"} .b::before{content:'\\0041 b\\\\'} @charset "x"; @media (max-width:5px){.z{color:red}} .k{background:url(data:text/html,x)} .l{mask:-webkit-image-set(url(sky.png) 1x)} .m{--src (x);behavior:url(a)}/* open` }),
  long: Object.assign({}, good, { name: 'N'.repeat(70), vars: { '--a': 'é'.repeat(2500) } }),
  base: Object.assign({}, good, { base: 'No Such' }), noname: Object.assign({}, good, { name: ' <> ' }), site: Object.assign({}, good, { targets: ['site'] }), xbox: Object.assign({}, good, { base: 'xbox' }), newer: { rbx2017Theme: 2, name: 'x' }, none: { name: 'x' }, list: [], big: Object.assign({}, good, { css: 'x'.repeat(500000) }),
  many: Object.assign({}, good, { assets: Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`a${i}.png`, png])) }),
};
const file = path.join(os.tmpdir(), `radon-theme-${process.pid}.json`);
let right = 0;
let wrong = 0;
const cases = Object.entries(made).map(([name, pack]) => [name, JSON.stringify(pack)]).concat(process.argv.slice(3).map((name) => [path.basename(name), fs.readFileSync(name, 'utf8')]), [['not json', '{']]);
for (const [name, text] of cases) {
  let want;
  try { want = JSON.stringify(ThemePack.check(text, {})); } catch (error) { want = error.message; }
  fs.writeFileSync(file, text);
  const got = spawnSync(program, ['theme', file], { maxBuffer: 1 << 28 }).stdout.toString('utf8').trim();
  let same = want === got;
  if (!same && want[0] === '{' && got[0] === '{') { const [a, b] = [JSON.parse(want), JSON.parse(got)]; same = Object.keys(Object.assign({}, a, b)).every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key])); }
  if (same) right += 1; else { wrong += 1; console.log(`${name}\n  want ${want.slice(0, 900)}\n  got  ${got.slice(0, 900)}`); }
}
fs.rmSync(file, { force: true });
console.log(`${right} right, ${wrong} wrong`);
process.exitCode = wrong ? 1 : 0;
