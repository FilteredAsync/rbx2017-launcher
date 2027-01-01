'use strict';
// Packs what the program carries with it into one C++ file:
//   node assets.js <out.cpp> [the server's address, in a file]
// The texts, style sheets and icons are the launcher's own files, so there is
// one copy of each in the repo.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const tls = require('tls');
const crypto = require('crypto');

const out = process.argv[2];
const ROOT = path.join(__dirname, '..');
const LAUNCHER = path.join(ROOT, '..', 'Launcher');
const RENDERER = path.join(LAUNCHER, 'renderer');
const read = (...p) => fs.readFileSync(path.join(...p));
const files = [];
const put = (name, data) => files.push([name, Buffer.isBuffer(data) ? data : Buffer.from(data)]);

// lang/<code>.js calls Lang.words(table, fromServer) -> { words, server }
const OWN = require('../assets/words.js'); // texts only this program has
const LANGS = process.env.RADON_LANGS || path.join(RENDERER, 'lang'); // newer texts than this folder's
for (const file of fs.readdirSync(LANGS).sort()) {
  const all = { words: {}, server: [] };
  const Lang = { words(more, fromServer) { Object.assign(all.words, more); if (fromServer) for (const key of Object.keys(more)) if (key.includes('{0}')) all.server.push(key); } };
  vm.runInNewContext(read(LANGS, file).toString('utf8'), { Lang, window: {} });
  const code = file.replace(/\.js$/, ''), at = OWN.ORDER.indexOf(code);
  if (at >= 0) for (const [text, words] of Object.entries(OWN.WORDS)) if (!(text in all.words)) { all.words[text] = words[at]; if (text.includes('{0}')) all.server.push(text); }
  put('lang/' + code + '.json', JSON.stringify(all));
}

// Dates and numbers as each language writes them: what Chromium's Intl made.
// A pattern is a list of [what, literal]; M: the month's name, h: 1-12 with p.
const LOCALES = { en: 'en-US', es: 'es', 'pt-br': 'pt-BR', fr: 'fr', de: 'de', pl: 'pl', ru: 'ru', tr: 'tr', id: 'id' };
const locales = {};
for (const [code, name] of Object.entries(LOCALES)) {
  const shape = (options, months) => {
    const f = new Intl.DateTimeFormat(name, options);
    const of = (date) => f.formatToParts(date);
    const letter = { month: 'M', day: 'D', year: 'Y', hour: of(new Date(2020, 0, 5, 13, 7)).some((p) => p.type === 'dayPeriod') ? 'h' : 'H', minute: 'm', dayPeriod: 'p' };
    const text = of(new Date(2020, 0, 5, 9, 7)).map((p) => (p.type === 'literal' ? p.value : p.type === 'hour' && p.value.length === 2 ? 'K' : letter[p.type])).map((v, i, all) => v);
    const parts = of(new Date(2020, 0, 5, 9, 7)).map((p, i) => [p.type === 'literal' ? '' : text[i], p.type === 'literal' ? p.value : '']);
    return months ? { parts, months: Array.from({ length: 12 }, (_, m) => of(new Date(2020, m, 5)).find((p) => p.type === 'month').value) } : { parts };
  };
  const n = new Intl.NumberFormat(name);
  const group = (n.formatToParts(1234567).find((p) => p.type === 'group') || {}).value || '';
  locales[code] = {
    group, from: n.format(1234).length > 4 ? 4 : 5,
    time: shape({ hour: 'numeric', minute: '2-digit' }),
    day: shape({ month: 'short', day: 'numeric' }, true), dayYear: shape({ month: 'short', day: 'numeric', year: 'numeric' }, true), dayLong: shape({ month: 'long', day: 'numeric', year: 'numeric' }, true),
  };
}
put('locales.json', JSON.stringify(locales));

const slim = (css) => css.toString('utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/ ?([{};,]) ?/g, '$1').trim();
for (const file of ['style.css', 'views.css', 'theme-web.css']) put(file, slim(read(RENDERER, file)));
for (const file of ['native.css', 'boot.css', 'small.css']) put(file, slim(read(ROOT, 'assets', file)));
for (const file of ['comic.hlsl', 'pack-key.txt']) put(file, read(LAUNCHER, 'effects', file));
put('boot-logo.png', read(LAUNCHER, 'bootstrapper', 'logo.png'));
put('offline.js', read(ROOT, 'offline', 'offline.js'));

// Where the server's name stands in Studio, and the two forms of each place:
// Windows 7 and 8 need the local one (game/addresses.cpp). [at, room, local, public, its lengths...]
const names = require(path.join(ROOT, '..', 'Webserver', 'node', 'lib', 'addresses.js')), studio = names.PROGRAMS.studio, room = (text) => (text.length + 4) & ~3;
const pick = (local, forms) => { const found = forms(names.DOMAIN).find((form) => form.length < room(local)); if (!found) throw new Error(`no room for the domain in "${local}"`); return found; };
put('studio-addresses.json', JSON.stringify({
  domain: names.DOMAIN, size: studio.size, webView: studio.webView,
  strings: [...studio.strings.map(([at, local, forms, ...lengths]) => [at, room(local), local, pick(local, forms), ...lengths]), [studio.picture.at, studio.picture.local.length, studio.picture.local, studio.picture.form(names.DOMAIN)]],
}));

const icons = { window: {} };
vm.runInNewContext(read(RENDERER, 'icons.js').toString('utf8'), icons);
put('icons.json', JSON.stringify(icons.window.RadonIcons));

for (const name of ['logo-letter.png', 'logo-letter-small.png', 'logo-rings.png', 'logo-rings-small.png']) put(name, read(RENDERER, name));
put('logo.png', read(LAUNCHER, 'build', 'logo.png'));
if (process.argv[3]) put('default-server.txt', read(process.argv[3]).toString('utf8').trim());
put('icon.ico', read(LAUNCHER, 'build', 'icon.ico'));
put('studio.ico', read(LAUNCHER, 'build', 'studio.ico'));
put('changelog.json', JSON.stringify(JSON.parse(read(LAUNCHER, 'changelog.json'))));
put('effects/comic.hlsl', read(LAUNCHER, 'effects', 'comic.hlsl'));
put('effects/pack-key.txt', read(LAUNCHER, 'effects', 'pack-key.txt'));

// The certificate authorities of the addresses we use, for PCs whose own list
// is too old (Windows 7 without updates). Public certificates, from Node's list.
const WANTED = [/ISRG Root X[12]/, /DigiCert Global Root (CA|G2|G3)/, /DigiCert High Assurance/, /DigiCert TLS .*Root G5/, /USERTrust (RSA|ECC)/, /COMODO (RSA|ECC)/, /Sectigo Public Server/, /GTS Root R[1-4]/, /GlobalSign/, /Amazon Root CA/, /Baltimore CyberTrust/, /Starfield Services Root/, /SSL\.com/];
const roots = [];
for (const pem of tls.rootCertificates) {
  const subject = new crypto.X509Certificate(pem).subject.replace(/\n/g, ' ');
  if (WANTED.some((w) => w.test(subject))) roots.push(pem);
}
put('roots.pem', roots.join('\n'));

// Brotli's word list (RFC 7932, appendix A), for .woff2 fonts in themes. Node brings it along.
{
  const node = fs.readFileSync(process.execPath), at = node.indexOf('timedownlifeleftbackcodedata'), words = node.subarray(at, at + 122784);
  if (at < 0 || crypto.createHash('sha256').update(words).digest('hex') !== '20e42eb1b511c21806d4d227d07e5dd06877d8ce7b3a817f378f313653f35c70') throw new Error('This Node has no Brotli word list in it: build with the one from nodejs.org.');
  put('brotli-words.bin', words);
}

const lines = ['// Made by tools/assets.js. Not in git.', '#include "base/assets.h"'];
const table = [];
files.forEach(([name, data], i) => {
  const packed = zlib.deflateRawSync(data, { level: 9 });
  const raw = packed.length >= data.length * 0.97;
  const use = raw ? data : packed;
  const padded = Buffer.concat([use, Buffer.alloc((4 - use.length % 4) % 4)]);
  const numbers = [];
  for (let at = 0; at < padded.length; at += 4) numbers.push('0x' + padded.readUInt32LE(at).toString(16));
  const rows = [];
  for (let at = 0; at < numbers.length; at += 24) rows.push(numbers.slice(at, at + 24).join(','));
  lines.push(`static const u32 a${i}[] = {\n${rows.join(',\n')}};`);
  table.push(`  {${JSON.stringify(name)}, a${i}, ${use.length}, ${data.length}, ${raw ? 'false' : 'true'}},`);
});
lines.push('const Asset ASSETS[] = {', ...table, '  {nullptr, nullptr, 0, 0, false}};', '');
fs.writeFileSync(out, lines.join('\n'));
console.log(`${files.length} files, ${roots.length} certificates`);
