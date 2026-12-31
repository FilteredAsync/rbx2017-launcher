'use strict';

// The website's languages for pages this server makes itself (the phone app's,
// lib/mobile*.js). They are written in English; html() swaps the texts of a
// finished page for the player's language, from the launcher's word files
// (Launcher/renderer/lang/<code>.js, which every server has in its bundle of
// launcher pages). What players wrote is marked by the pages (mark()) and
// never looked up.

const vm = require('vm');
const launcherUi = require('./launcherui');

const OPEN = '\uE000';
const CLOSE = '\uE001';
const mark = (text) => OPEN + String(text).replace(/[\uE000-\uE004]/g, '') + CLOSE;
// A piece of the page inside a sentence, tags and all: `By ${gap('<a ...>Name</a>')}` is "By {0}".
const gap = (part) => `\uE002${part}\uE003`;
const plain = (text) => String(text).replace(/[\uE000-\uE004]/g, '');

const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

// code -> { T, Lang, words } made by the pages' own i18n.js; null: no such language here.
let held = { build: null, codes: new Map() };
function load(code) {
  const ui = launcherUi.current();
  if (!ui) return null;
  if (held.build !== ui.sha256) held = { build: ui.sha256, codes: new Map() };
  if (!held.codes.has(code)) {
    let made = null;
    try {
      const files = launcherUi.read(ui.bytes, ['i18n.js', `lang/${code}.js`]);
      if (files.get('i18n.js') && files.get(`lang/${code}.js`)) {
        const page = { localStorage: { getItem: () => code }, navigator: { language: 'en' }, document: { documentElement: {}, currentScript: null, write() {} }, console };
        page.window = page;
        vm.createContext(page);
        vm.runInContext(files.get('i18n.js').toString('utf8'), page, { timeout: 2000 });
        const words = {};
        const add = page.Lang.words;
        page.Lang.words = (more, server) => { Object.assign(words, more); add(more, server); };
        vm.runInContext(files.get(`lang/${code}.js`).toString('utf8'), page, { timeout: 2000 });
        if (page.Lang.code === code) made = { T: page.T, locale: page.Lang.locale, words };
      }
    } catch (error) {
      console.error(`Language ${code}: ${error.message}`);
    }
    held.codes.set(code, made);
  }
  return held.codes.get(code);
}

const CODES = ['es', 'pt-br', 'fr', 'de', 'pl', 'ru', 'tr', 'id'];
// The account's own choice, or else what the phone asks for (Accept-Language).
function pick(chosen, header) {
  if (chosen) return chosen === 'en' || CODES.includes(chosen) ? chosen : 'en';
  for (const part of String(header || '').toLowerCase().split(',')) {
    const tag = part.split(';')[0].trim();
    const code = CODES.find((one) => one === tag || one.slice(0, 2) === tag.slice(0, 2));
    if (code || tag.startsWith('en')) return code || 'en';
  }
  return 'en';
}

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const decode = (text) => text.replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity]);
const encode = (text) => text.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*';
const DATE = new RegExp(`\\b${MONTH} \\d{1,2}(?:, \\d{4})?(?:, \\d{1,2}:\\d{2}\\s[AP]M)?`, 'g');
// 5,603 -> 5.603
const BIG = /(\uE000[^\uE001]*\uE001)|\b\d{1,3}(?:,\d{3})+\b/g;
const SHORT_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const GAP = /\uE000[^\uE001]*\uE001|\d+(?:[.,]\d+)*/g;

// One text of a page (HTML, without tags) -> the same in the language.
function say(language, raw) {
  const [, before, middle, after] = /^(\s*)([^]*?)(\s*)$/.exec(raw);
  const numbers = (text) => text.replace(BIG, (number, player) => player || Number(number.replace(/,/g, '')).toLocaleString(language.locale));
  if (SHORT_DATE.test(middle)) return before + new Date(middle).toLocaleDateString(language.locale) + after;
  if (!/[A-Za-z]{2}/.test(middle.replace(/\uE000[^\uE001]*\uE001/g, ''))) return numbers(raw);
  // "3 replies · 20 views", "Friends (9)"
  if (/ ?· ?/.test(middle)) return before + middle.split(/( ?· ?)(?![^\uE000]*\uE001)/).map((part, at) => (at % 2 ? part : say(language, part))).join('') + after;
  const counted = /^(.*\S)( \([^()]*\d\))$/.exec(middle);
  if (counted) return before + say(language, counted[1]) + counted[2] + after;
  if (/[a-z]:$/.test(middle)) return `${before}${say(language, middle.slice(0, -1))}:${after}`;
  const { words, T, locale } = language;
  const text = middle.replace(DATE, (date) => {
    const at = new Date(/\d{4}/.test(date) ? date : `${date}, 2000`);
    if (Number.isNaN(at.getTime())) return date;
    const parts = { month: 'short', day: 'numeric' };
    if (/\d{4}/.test(date)) parts.year = 'numeric';
    if (/:/.test(date)) Object.assign(parts, { hour: 'numeric', minute: '2-digit' });
    return mark(at.toLocaleString(locale, parts));
  });
  const look = (pattern) => {
    const gaps = [];
    const key = decode(text.replace(/\s+/g, ' ').replace(pattern, (gap) => `{${gaps.push(gap) - 1}}`));
    const found = [key, `${key}s`].find((one) => own(words, one));
    if (!found || !gaps.length) return found ? encode([words[found]].flat()[0]) : null;
    // "1 post" is under "{0} posts", one text where a language has no plurals.
    if (!Array.isArray(words[found]) && found !== key && !/^\{0\} [A-Za-z]+$/.test(key)) return null;
    const out = Array.isArray(words[found]) ? T.count(Number(plain(gaps[0]).replace(/\D/g, '')), '{0}', '', found.slice(4)) : words[found];
    return encode(out).replace(/\{(\d)\}/g, (gap, n) => gaps[Number(n)] ?? gap);
  };
  // As it is, with the players' own words as gaps, with numbers as gaps too, or a sentence of the server's.
  let out = look(/$^/g) ?? look(/\uE000[^\uE001]*\uE001/g) ?? look(GAP);
  if (out === null) {
    const said = decode(plain(text));
    const translated = T.server(said);
    out = translated === said ? text : encode(translated);
  }
  return before + numbers(out) + after;
}

function html(source, code) {
  const language = code && code !== 'en' ? load(code) : null;
  if (!language) return plain(source);
  const pieces = (part) => part.replace(/(<style[^]*?<\/style>)|(<[^>]*>)|([^<]+)/g, (all, style, tag, text) => {
    if (style) return style;
    if (tag) return tag.replace(/\b(placeholder|title|aria-label|alt)="([^"]+)"/g, (attribute, name, value) => `${name}="${say(language, value)}"`);
    return say(language, text);
  });
  // The gaps wait outside, each as one mark, and come back translated themselves.
  const gaps = [];
  const whole = source.replace(/\uE002([^\uE003]*)\uE003/g, (all, part) => `${OPEN}\uE004${gaps.push(part) - 1}${CLOSE}`);
  return plain(pieces(whole).replace(/\uE000\uE004(\d+)\uE001/g, (all, n) => pieces(gaps[Number(n)])));
}

module.exports = { mark, gap, plain, pick, html, CODES };
