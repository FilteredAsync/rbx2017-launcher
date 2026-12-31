// Stamps the stylesheet and script links in public/**/*.html with a hash of
// their contents (?v=...). Cloudflare lets browsers keep those files for
// 4 hours; a new address after each change makes them fetch the new one at
// once. The pages themselves are never kept, so they always name the
// current files.
//
//   node site/stamp.mjs        (before pushing to site-live)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, 'public');
// The avatar page draws with the launcher's own code: copied here first.
for (const [from, to] of [['avatar3d.js', 'avatar3d.js'], ['vendor/three.min.js', 'three-min.js']]) {
  fs.copyFileSync(path.join(HERE, '..', 'Launcher', 'renderer', from), path.join(PUBLIC, 'js', to));
}
// Every script and stylesheet, so a new one can't be forgotten here.
const ASSETS = ['css', 'js'].flatMap((folder) => fs.readdirSync(path.join(PUBLIC, folder)).filter((file) => /\.(?:css|js)$/.test(file)).sort().map((file) => `${folder}/${file}`));

const versions = Object.fromEntries(ASSETS.map((asset) => [
  asset, crypto.createHash('sha256').update(fs.readFileSync(path.join(PUBLIC, asset))).digest('hex').slice(0, 10),
]));

// The languages (js/lang) are asked for by js/i18n.js, with one mark for all of them.
const LANG = path.join(PUBLIC, 'js', 'lang');
const words = crypto.createHash('sha256');
if (fs.existsSync(LANG)) for (const file of fs.readdirSync(LANG).sort()) words.update(fs.readFileSync(path.join(LANG, file)));
const lang = words.digest('hex').slice(0, 10);

let changed = 0;
// Every page, subfolders too (public/my/account.html).
const pages = fs.readdirSync(PUBLIC, { recursive: true }).filter((file) => String(file).endsWith('.html'));
for (const name of pages) {
  const file = path.join(PUBLIC, name);
  const before = fs.readFileSync(file, 'utf8');
  let after = before;
  for (const [asset, version] of Object.entries(versions)) {
    const escaped = asset.replace(/[.]/g, '\\.');
    after = after.replace(new RegExp(`"/${escaped}(?:\\?v=[0-9a-f]+)?"`, 'g'), `"/${asset}?v=${version}"`);
  }
  after = after.replace(/ data-lang="[^"]*"/, ` data-lang="${lang}"`);
  if (after !== before) {
    fs.writeFileSync(file, after);
    changed++;
  }
}
console.log(`${ASSETS.map((asset) => `${asset}?v=${versions[asset]}`).join(', ')}; ${changed} page(s) updated`);
