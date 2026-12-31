// node tools/language-tests.js: the languages of the website and the launcher (js/i18n.js, js/lang/<code>.js).
// Every text of the pages has to be in the language files; a new one is listed here until it is.
'use strict';
const assert = require('assert'); const fs = require('fs'); const path = require('path'); const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const SITE = path.join(ROOT, 'site', 'public', 'js'); const RENDERER = path.join(ROOT, 'Launcher', 'renderer');
const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');
let failed = 0; let passed = 0;
function test(name, run) {
  try { run(); passed += 1; } catch (error) { failed += 1; console.log(`FAILED ${name}\n  ${error.message}`); }
}

function load(code, language = 'en', launcher = undefined) {
  const store = { 'rbx2017.language': code };
  const context = {
    localStorage: { getItem: (key) => store[key] || null, setItem() {} }, navigator: { language, languages: [language] }, console,
    document: { write() {}, title: '', currentScript: null, documentElement: { lang: '' }, querySelector: () => null },
  };
  context.window = context;
  if (launcher) context.launcher = launcher;
  vm.createContext(context);
  vm.runInContext(read(SITE, 'i18n.js'), context);
  if (context.Lang.code !== 'en') vm.runInContext(read(SITE, 'lang', `${context.Lang.code}.js`), context);
  return context;
}
// The words of one file: { pages: Map, server: Map }.
function words(code) {
  const got = { pages: new Map(), server: new Map() };
  vm.runInNewContext(read(SITE, 'lang', `${code}.js`), { Lang: { words: (more, server) => { for (const [text, said] of Object.entries(more)) got[server ? 'server' : 'pages'].set(text, said); } } });
  return got;
}
const LANGUAGES = Object.keys(load('en').Lang.LANGUAGES);
const OTHERS = LANGUAGES.filter((code) => code !== 'en');
const all = new Map(OTHERS.map((code) => [code, words(code)]));

test('the launcher has the same files as the website', () => {
  assert.strictEqual(read(RENDERER, 'i18n.js'), read(SITE, 'i18n.js'));
  assert.deepStrictEqual(fs.readdirSync(path.join(SITE, 'lang')).sort(), OTHERS.map((code) => `${code}.js`).sort());
  for (const code of OTHERS) assert.strictEqual(read(RENDERER, 'lang', `${code}.js`), read(SITE, 'lang', `${code}.js`), code);
  const { VALUES } = require('../Launcher/options.js');
  if (VALUES) assert.deepStrictEqual([...VALUES.language].sort(), ['', ...LANGUAGES].sort());
});

test('gaps and tags are the same in every language', () => {
  const parts = (text) => [...new Set(text.match(/\{\d\}|<[^>]+>/g) || [])].sort().join(' ');
  const forms = { pl: 3, ru: 3, tr: 1, id: 1 };
  for (const [code, { pages, server }] of all) {
    for (const [text, said] of [...pages, ...server]) {
      if (Array.isArray(said)) assert.strictEqual(said.length, forms[code] || 2, `${code}: ${text}`);
      for (const one of [said].flat()) assert.strictEqual(parts(one), parts(text), `${code}: ${text}`);
    }
  }
});

test('every text of the pages is translated', () => {
  // The same in every language, so in no file.
  const names = new Set(['Builders Club', 'Turbo Builders Club', 'Outrageous Builders Club', 'Discord', 'Roblox', 'Radon', 'ROBUX', 'Studio', 'GitHub', 'Tailscale', 'Turbo', 'Outrageous', 'Linux', 'Luau', 'Radon Player', 'Windows, Linux', 'ID']);
  const known = (text) => [...all.values()].some(({ pages }) => pages.has(text));
  const missing = [];
  for (const folder of [SITE, RENDERER, path.join(ROOT, 'Launcher', 'bootstrapper')]) {
    for (const file of fs.readdirSync(folder).filter((name) => name.endsWith('.js') && !/^(?:i18n|three)/.test(name))) {
      for (const [, text] of read(folder, file).matchAll(/\bT\(('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")/g)) {
        const plain = vm.runInNewContext(text);
        if (/[A-Za-z]{2}/.test(plain.replace(/\{\d\}|<[^>]+>/g, '')) && !names.has(plain) && !known(plain)) missing.push(`${file}: ${plain}`);
      }
    }
  }
  // What the pages say in their HTML: a text by itself, or a piece of a sentence with tags in it.
  const keys = [...new Set([...all.values()].flatMap(({ pages }) => [...pages.keys()]))].join('\n');
  const htmlFiles = (folder) => fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? htmlFiles(path.join(folder, entry.name)) : entry.name.endsWith('.html') ? [path.join(folder, entry.name)] : []));
  for (const file of [path.join(SITE, '..'), RENDERER, path.join(ROOT, 'Launcher', 'bootstrapper')].flatMap(htmlFiles)) {
    const tags = []; // the open ones, with whether they are left alone
    const body = fs.readFileSync(file, 'utf8').replace(/<!--[^]*?-->|<!doctype[^>]*>/gi, '').replace(/^[^]*?<body/, '<body');
    for (const [, closed, tag, rest, text] of body.matchAll(/<(\/?)([a-z][a-z0-9]*)([^>]*)>|([^<]+)/gi)) {
      if (tag && closed) tags.splice(tags.findLastIndex((one) => one.tag === tag.toLowerCase()));
      else if (tag) {
        if (!/^(?:input|br|img|hr|meta|link|path|source)$/i.test(tag) && !rest.endsWith('/')) tags.push({ tag: tag.toLowerCase(), alone: /^(?:script|style|svg|template|pre|code)$/i.test(tag) || / translate=/.test(rest) });
      } else if (!tags.some((one) => one.alone)) {
        const plain = text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&nbsp;/g, '\u00a0').replace(/&#39;/g, '\'').replace(/\s+/g, ' ').trim();
        if (/[A-Za-z]{2}/.test(plain) && !names.has(plain) && !keys.includes(plain) && !keys.includes(text.replace(/\s+/g, ' ').trim())) missing.push(`${path.basename(file)}: ${plain}`);
      }
    }
  }
  assert.strictEqual(missing.join('\n  '), '');
});

test('what the server says is put together again', () => {
  const { T, Lang } = load('de');
  assert.strictEqual(Lang.locale, 'de');
  assert.strictEqual(T('Friends'), 'Freunde');
  assert.strictEqual(T('No such text {0}', 5), 'No such text 5');
  assert.strictEqual(T.server('You can block up to 50 players.'), 'Du kannst bis zu 50 Spieler blockieren.');
  assert.match(T.server('Roblox closed right after starting (exit code 1). It crashed (access violation).'), /^Roblox hat .*\(Exit-Code 1\)\. Es ist abgestürzt/);
  assert.strictEqual(T.server('Something new.'), 'Something new.');
});

test('numbers take the right form', () => {
  const ru = load('ru').T; const pl = load('pl').T; const en = load('en').T;
  assert.deepStrictEqual([1, 2, 5, 21].map((n) => ru.count(n, String(n), 'day', 'days')), ['1 день', '2 дня', '5 дней', '21 день']);
  assert.deepStrictEqual([1, 2, 5, 21].map((n) => pl.count(n, String(n), 'day', 'days')), ['1 dzień', '2 dni', '5 dni', '21 dni']);
  assert.deepStrictEqual([1, 2].map((n) => en.count(n, String(n), 'day', 'days')), ['1 day', '2 days']);
});

test('the launcher goes by the PC\'s languages, its small windows too', () => {
  const { languageOf } = require('../Launcher/options');
  // navigator.languages begins with English there, whatever the PC speaks.
  for (const [list, code] of [[['de-DE', 'en-US'], 'de'], [['pt-PT'], 'pt-br'], [['ja', 'ru-RU'], 'ru'], [['ja'], 'en'], [['en-GB', 'fr'], 'en'], [['id-ID'], 'id']]) {
    assert.strictEqual(load('', 'en-US', { languages: list }).Lang.code, code, list.join());
    assert.strictEqual(languageOf(list), code, list.join());
  }
  assert.strictEqual(load('', 'fr', { languages: [] }).Lang.code, 'fr');
});
test('the browser\'s language is the first one', () => {
  assert.strictEqual(load('', 'pt-BR').Lang.code, 'pt-br');
  assert.strictEqual(load('', 'pl-PL').Lang.code, 'pl');
  assert.strictEqual(load('', 'ja').Lang.code, 'en');
  assert.strictEqual(load('en', 'de').Lang.code, 'en');
});

console.log(`${passed} passed${failed ? `, ${failed} failed` : ''}`);
process.exit(failed ? 1 : 0);
