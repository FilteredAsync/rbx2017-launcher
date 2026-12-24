'use strict';

// The text filter for everything players write: in-game chat (routes.js
// filtertext), launcher and phone chat, messages, forums, groups, profiles,
// names. Bad words and links come out as "#", one per character:
// "What the fuck" -> "What the ####".
//
//   filter(text, options) -> { text, changed, severity, hits: [{ category, severity, match }] }
//
// Severity: 1 only censored (swearing, plain links); 2 worth an admin's look
// (sexual talk, invites to other places); 3 and 4 severe (slurs, threats,
// telling people to hurt themselves; sexual requests, scams that steal
// accounts). lib/moderation.js turns 2 and up into flags and strikes.
//
// How it reads a message:
//   - letters are folded first: capitals, accents, look-alikes (Cyrillic,
//     Greek, full-width), 1337 (f4gg0t), zero-width characters, stretched
//     letters (fuuuuck)
//   - then each word is checked, single letters spelled out ("f u c k",
//     "f.u.c.k") are joined up, and so are neighbouring short pieces ("fu ck")
//   - links: with or without http, "dot com", spaces or commas around the
//     dot, invite codes, IP addresses, e-mail addresses
// Words that only contain a bad one (Scunthorpe, class, assassin, grape) stay:
// most stems must be the whole word, with its usual endings.
//
// The server's own additions and exceptions, and the sites that may be
// linked, are set on /manage (Moderation) and kept by lib/moderation.js.

// --- folding ------------------------------------------------------------------------------

const LOOKALIKES = {
  ф: 'f', а: 'a', в: 'b', с: 'c', ԁ: 'd', е: 'e', ё: 'e', һ: 'h', і: 'i', ї: 'i', ј: 'j', к: 'k', ӏ: 'l', м: 'm', н: 'h', о: 'o', р: 'p', ԛ: 'q', г: 'r', ѕ: 's', т: 't', у: 'y', ѵ: 'v', х: 'x', ѡ: 'w', ц: 'u', и: 'n',
  α: 'a', β: 'b', ε: 'e', η: 'n', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', ω: 'w', σ: 'o', γ: 'y',
  ø: 'o', ð: 'd', þ: 'p', ł: 'l', đ: 'd', ħ: 'h', ı: 'i', ß: 'b', æ: 'ae', œ: 'oe', ƒ: 'f', ʀ: 'r', ɢ: 'g', ɴ: 'n', ɪ: 'i', ʏ: 'y', ᴀ: 'a', ᴄ: 'c', ᴅ: 'd', ᴇ: 'e', ᴊ: 'j', ᴋ: 'k', ᴍ: 'm', ᴏ: 'o', ᴘ: 'p', ᴛ: 't', ᴜ: 'u', ᴠ: 'v', ᴡ: 'w', ᴢ: 'z', ꜰ: 'f', ʜ: 'h', ʟ: 'l', ʙ: 'b', ꜱ: 's',
  '¢': 'c', '€': 'e', '£': 'l', '¥': 'y', '©': 'c', '®': 'r',
};
// Digits and signs that stand for letters inside a word.
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g', '@': 'a', $: 's', '!': 'i', '|': 'i', '+': 't', '(': 'c', '<': 'c' };
const INVISIBLE = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]|\udb40[\udc00-\udfff]/;

// One plain lower-case character (or a few) per original character, or ''.
function foldChar(ch) {
  if (INVISIBLE.test(ch)) return '';
  const plain = ch.normalize('NFKD').replace(/[\u0300-\u036f\u0489\u20d0-\u20ff]/g, '').toLowerCase();
  let out = '';
  for (const c of plain) out += LOOKALIKES[c] !== undefined ? LOOKALIKES[c] : c;
  return out.slice(0, 4); // one sign can unfold into a whole sentence
}

// The message as folded characters, each knowing where it came from:
// { text, at: [start in the original], end: [end in the original] }.
function fold(original) {
  let text = '';
  const at = [];
  const end = [];
  let i = 0;
  for (const ch of original) {
    const folded = foldChar(ch);
    for (const c of folded) {
      text += c;
      at.push(i);
      end.push(i + ch.length);
    }
    i += ch.length;
  }
  return { text, at, end };
}

// --- words --------------------------------------------------------------------------------

// [stem, category, severity, mode]. Modes:
//   'word'  the whole word, with the usual endings (s, ed, er, ing, y...)
//   'in'    anywhere inside a word: only stems no ordinary word contains
//   'exact' the whole word as it is
// Stems are written folded, with doubled letters as one ("niger" would be the
// country: slurs whose single-letter form is a word are listed as patterns).
const WORDS = [
  // Swearing: censored, nothing more.
  ['fuck', 'swearing', 1, 'in'], ['fuk', 'swearing', 1, 'word'], ['fuq', 'swearing', 1, 'word'], ['fck', 'swearing', 1, 'word'], ['fcuk', 'swearing', 1, 'word'], ['phuck', 'swearing', 1, 'in'], ['phuk', 'swearing', 1, 'word'],
  ['wtf', 'swearing', 1, 'exact'], ['stfu', 'swearing', 1, 'exact'], ['gtfo', 'swearing', 1, 'exact'], ['lmfao', 'swearing', 1, 'exact'], ['milf', 'sexual', 1, 'word'],
  ['shit', 'swearing', 1, 'in'], ['shyt', 'swearing', 1, 'word'], ['sht', 'swearing', 1, 'exact'], ['bitch', 'swearing', 1, 'in'], ['biatch', 'swearing', 1, 'word'], ['btch', 'swearing', 1, 'word'],
  ['ass', 'swearing', 1, 'exact'], ['asses', 'swearing', 1, 'exact'], ['asshole', 'swearing', 1, 'in'], ['ashole', 'swearing', 1, 'word'], ['arsehole', 'swearing', 1, 'in'], ['arse', 'swearing', 1, 'exact'], ['dumbass', 'swearing', 1, 'in'], ['dumbas', 'swearing', 1, 'word'], ['jackass', 'swearing', 1, 'word'], ['badass', 'swearing', 1, 'word'], ['fatass', 'swearing', 1, 'word'],
  ['bastard', 'swearing', 1, 'word'], ['damn', 'swearing', 1, 'word'], ['goddamn', 'swearing', 1, 'in'], ['crap', 'swearing', 1, 'word'], ['piss', 'swearing', 1, 'word'],
  ['dick', 'swearing', 1, 'word'], ['dickhead', 'swearing', 1, 'word'], ['cock', 'swearing', 1, 'exact'], ['cocks', 'swearing', 1, 'exact'], ['cocksuck', 'sexual', 2, 'in'], ['prick', 'swearing', 1, 'exact'], ['twat', 'swearing', 1, 'word'], ['wank', 'swearing', 1, 'word'], ['cunt', 'swearing', 1, 'word'], ['bollocks', 'swearing', 1, 'exact'],
  ['slut', 'swearing', 1, 'word'], ['whore', 'swearing', 1, 'word'], ['hoe', 'swearing', 1, 'exact'], ['thot', 'swearing', 1, 'word'], ['skank', 'swearing', 1, 'word'], ['douche', 'swearing', 1, 'word'], ['douchebag', 'swearing', 1, 'word'],
  ['puta', 'swearing', 1, 'exact'], ['puto', 'swearing', 1, 'exact'], ['mierda', 'swearing', 1, 'exact'], ['pendejo', 'swearing', 1, 'word'], ['cabron', 'swearing', 1, 'exact'], ['merde', 'swearing', 1, 'exact'], ['putain', 'swearing', 1, 'exact'], ['scheisse', 'swearing', 1, 'exact'], ['kurwa', 'swearing', 1, 'word'],
  ['blyat', 'swearing', 1, 'word'], ['suka', 'swearing', 1, 'exact'], ['pizdec', 'swearing', 1, 'word'],

  // Sexual words. The clearly sexual ones are shown to admins.
  ['penis', 'sexual', 1, 'word'], ['vagina', 'sexual', 1, 'word'], ['pussy', 'sexual', 1, 'exact'], ['pussies', 'sexual', 1, 'exact'], ['boob', 'sexual', 1, 'word'], ['tits', 'sexual', 1, 'exact'], ['titties', 'sexual', 1, 'exact'], ['tities', 'sexual', 1, 'exact'], ['nipple', 'sexual', 1, 'word'], ['boner', 'sexual', 1, 'word'], ['dildo', 'sexual', 1, 'word'],
  ['sex', 'sexual', 1, 'exact'], ['sexy', 'sexual', 1, 'exact'], ['sexting', 'sexual', 2, 'exact'], ['porn', 'sexual', 2, 'in'], ['pron', 'sexual', 1, 'exact'], ['hentai', 'sexual', 2, 'word'], ['blowjob', 'sexual', 2, 'word'], ['handjob', 'sexual', 2, 'word'], ['masturbat', 'sexual', 2, 'in'], ['jerkoff', 'sexual', 2, 'in'], ['orgasm', 'sexual', 2, 'word'], ['ejaculat', 'sexual', 2, 'in'], ['cum', 'sexual', 1, 'exact'], ['cumming', 'sexual', 2, 'exact'], ['cuming', 'sexual', 2, 'exact'], ['deepthroat', 'sexual', 2, 'in'], ['creampie', 'sexual', 2, 'word'], ['gangbang', 'sexual', 2, 'in'], ['bdsm', 'sexual', 2, 'exact'], ['horny', 'sexual', 1, 'exact'], ['nudes', 'sexual', 2, 'exact'], ['onlyfans', 'sexual', 2, 'in'], ['erp', 'sexual', 2, 'exact'],
  ['rape', 'severe', 3, 'exact'], ['raped', 'severe', 3, 'exact'], ['rapes', 'severe', 3, 'exact'], ['raping', 'severe', 3, 'exact'], ['rapist', 'severe', 3, 'word'],
  ['pedo', 'severe', 2, 'word'], ['pedophile', 'severe', 2, 'word'], ['paedo', 'severe', 2, 'word'], ['loli', 'severe', 3, 'exact'], ['lolicon', 'severe', 4, 'word'], ['childporn', 'severe', 4, 'in'],

  // Slurs.
  ['faggot', 'slur', 3, 'in'], ['fagot', 'slur', 3, 'word'], ['fag', 'slur', 3, 'word'], ['tranny', 'slur', 3, 'word'], ['trannies', 'slur', 3, 'exact'], ['dyke', 'slur', 3, 'word'], ['kike', 'slur', 3, 'word'], ['spic', 'slur', 3, 'exact'], ['spics', 'slur', 3, 'exact'], ['chink', 'slur', 3, 'word'], ['gook', 'slur', 3, 'word'], ['wetback', 'slur', 3, 'word'], ['beaner', 'slur', 3, 'word'], ['paki', 'slur', 3, 'exact'], ['towelhead', 'slur', 3, 'word'], ['raghead', 'slur', 3, 'word'], ['sandniger', 'slur', 3, 'in'], ['coon', 'slur', 3, 'exact'], ['coons', 'slur', 3, 'exact'],
  ['retard', 'slur', 2, 'word'], ['tard', 'slur', 1, 'word'],

  // Telling someone to hurt themselves.
  ['kys', 'self-harm', 3, 'exact'], ['kysnow', 'self-harm', 3, 'exact'], ['killyourself', 'self-harm', 3, 'in'], ['killurself', 'self-harm', 3, 'in'],
];

// Patterns over a folded word whose doubled letters are kept, for stems where
// the single letter is an ordinary word (Niger, snigger, night).
const WORD_PATTERNS = [
  [/^(?:sand)?n+[i1]+g{2,}(?:[ae]+r?|[ue]r|uh|let|y|z|ro|ress)*s*z*$/, 'slur', 3],
  [/^n+i+g+e+r+s+$/, 'slur', 3],
  [/^n+[i]*g+a+[hsz]*$/, 'slur', 3],
  [/^n+i+g+s*$/, 'slur', 3],
];

// Phrases, matched on the folded text with single spaces between words.
const PHRASES = [
  [/\b(?:kill|hang|shoot|cut|neck|end)\s+(?:yo?u?r?|ur|yr|thy)\s*(?:self|life)\b/g, 'self-harm', 3],
  [/\b(?:go|just|pls|please)\s+(?:die|commit\s+(?:suicide|die))\b/g, 'self-harm', 3],
  [/\bcommit\s+suicide\b/g, 'self-harm', 3],
  [/\bi(?:ll|m\s+(?:gonna|going\s+to)|\s+(?:will|wil|gonna))\s+(?:kill|murder|stab|shoot|swat|dox+|find\s+and\s+kill)\s+(?:you|u|ur?\s+(?:family|mom|mum|dad))\s+(?:irl|in\s+real\s+life|at\s+your)\b/g, 'threat', 3],
  [/\bi\s+(?:know|have|got|found)\s+(?:where\s+(?:you|u)\s+live|(?:your|ur)\s+(?:ip|address|home\s*address))\b/g, 'threat', 3],
  [/\b(?:swat+(?:ing|ed)?|dox+(?:ing|ed|xed)?)\s+(?:you|u|your|ur)\b/g, 'threat', 3],
  [/\bsend\s+(?:me\s+)?(?:nudes?|naked|(?:a\s+)?(?:pics?|photos?|pictures?)\s+of\s+(?:your|ur)\s+(?:body|boobs?|feet|chest))\b/g, 'grooming', 4],
  [/\b(?:show|send)\s+me\s+(?:your|ur)\s+(?:body|boobs?|chest|privates?|underwear)\b/g, 'grooming', 4],
  [/\b(?:child|kid|cp|preteen)\s+porn\b/g, 'severe', 4],
  [/\b(?:gas|kill|hang|lynch)\s+(?:all\s+)?(?:the\s+)?(?:jews?|blacks?|gays?|muslims?|trans)\b/g, 'hate', 4],
  [/\b(?:heil|sieg)\s+(?:hitler|heil)\b/g, 'hate', 3],
  [/\bwhite\s+power\b/g, 'hate', 3],
  [/\b(?:give|send|tell|dm)\s+(?:me|us)\s+(?:your|ur)\s+(?:password|pass\s*word|cookie|roblosecurity|2fa|login\s+code|backup\s+codes?)\b/g, 'scam', 4],
  [/\bfree\s+(?:robux|r\$)\s+(?:at|on|from|generator|gen|link)\b/g, 'scam', 2],
];

const ENDINGS = '(?:s|es|z|ed|d|er|ers|ing|in|ings|y|ies|ish|head|heads|face|faces|hole|holes|ass|boy|boys|bag|bags|tard|tards|wit|wits)?';
// Whole words that contain an 'in' stem by accident.
const SAFE = new Set(['shitake', 'shiitake', 'mishit', 'matsushita', 'yoshitaka', 'cockpit', 'cocktail', 'peacock', 'hancock', 'dickens', 'dickson', 'scunthorpe', 'pornic', 'crappie', 'pissarro', 'chinks', 'kikes'].filter((word) => !['chinks', 'kikes'].includes(word)));

const squeeze = (word) => word.replace(/(.)\1+/g, '$1');
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function buildMatchers(list) {
  const exact = new Map();
  const word = [];
  const inside = [];
  for (const [stem, category, severity, mode] of list) {
    const tight = squeeze(stem);
    if (mode === 'exact') exact.set(stem, { category, severity });
    else if (mode === 'word') word.push([new RegExp(`^${escapeRe(tight)}${ENDINGS}$`), category, severity]);
    else inside.push([tight, category, severity]);
  }
  // One pattern that finds nothing in nearly every word: a quick no.
  const any = [];
  if (word.length) any.push(`^(?:${list.filter((item) => item[3] === 'word').map((item) => escapeRe(squeeze(item[0]))).join('|')})${ENDINGS}$`);
  if (inside.length) any.push(inside.map(([stem]) => escapeRe(stem)).join('|'));
  return { exact, word, inside, any: any.length ? new RegExp(any.join('|')) : null };
}
const BUILT_IN = buildMatchers(WORDS);

// A folded word (letters only) -> { category, severity } or null.
function checkWord(word, extra) {
  if (word.length < 2) return null;
  if (extra && extra.allowed.has(word)) return null;
  if (SAFE.has(word)) return null;
  for (const [pattern, category, severity] of WORD_PATTERNS) if (pattern.test(word)) return { category, severity };
  let best = null;
  const consider = (found) => { if (found && (!best || found.severity > best.severity)) best = { category: found.category, severity: found.severity }; };
  // "asss", "wtfff": a stretched letter counts as one, a doubled one may be the word's own.
  const stretched = word.replace(/(.)\1{2,}/g, '$1');
  const forms = stretched === word ? [word] : [word, word.replace(/(.)\1{2,}/g, '$1$1'), stretched];
  const tight = squeeze(word);
  for (const lists of extra ? [BUILT_IN, extra.blocked] : [BUILT_IN]) {
    for (const form of forms) consider(lists.exact.get(form));
    if (!lists.any || !lists.any.test(tight)) continue;
    for (const [pattern, category, severity] of lists.word) if (pattern.test(tight)) consider({ category, severity });
    for (const [stem, category, severity] of lists.inside) if (tight.includes(stem)) consider({ category, severity });
  }
  return best;
}

// --- links --------------------------------------------------------------------------------

// Endings that are not words people type after a full stop without a space.
const TLDS = 'com|net|org|gg|io|co|xyz|ru|su|info|biz|tv|dev|app|site|online|store|shop|club|link|live|fun|pro|top|vip|win|icu|cc|ws|tk|ml|ga|cf|gq|uk|de|fr|es|it|pl|nl|br|ca|au|jp|kr|cn|in|eu|us|ua|se|cz|mx|ar|cl|gov|edu|mobi|name|page|cloud|tech|space|website|world|games|game|zone|life|lol|gay|xxx|porn|sex|onion|moe|sh|gd|lc|ly|la|im|vg|st|pw|sbs|cfd|click|rest|bio|chat|codes|network|social|studio|to|me|be|is|am|fm|ai|so';
// Of these, the ones that are words: only a link with something after it (t.me/x) or www in front.
const WORDY = new Set(['to', 'me', 'be', 'is', 'am', 'in', 'it', 'us', 'so', 'win', 'fun', 'top', 'live', 'game', 'games', 'life', 'name', 'page', 'link', 'shop', 'store', 'club', 'lol', 'world', 'zone', 'space', 'rest', 'chat', 'sex', 'gay', 'porn', 'click', 'bio', 'site', 'pro', 'la', 'es', 'de', 'app', 'online', 'co', 'gg', 'tech', 'studio', 'social', 'cloud', 'st', 'sh', 'im', 'ca', 'ai', 'ar']);
const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';

const LINK_PATTERNS = [
  // http://..., rbx://..., anything://
  [/\b[a-z][a-z0-9+.-]{1,15}:\/\/[^\s]+/g, 'url'],
  [/\bwww\s?[.,]\s?[a-z0-9-]+[^\s]*/g, 'url'],
  // Discord invites, however they are spaced: discord.gg/abc, discord , gg / abc, dsc.gg/abc
  [/\bd[i1l]?s?[ck][o0]?r?d\s*(?:[.,/\\]|\(?\s*dot\s*\)?|\s)\s*(?:gg|com\s*[/\\]\s*invite)\b(?:\s*[/\\]\s*[a-z0-9-]+)?/g, 'invite'],
  [/\bdsc\s*[.,]\s*(?:gg|lol|wtf)\b(?:\s*[/\\]\s*[a-z0-9-]+)?/g, 'invite'],
  [/\b[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+\b/g, 'email'],
  // name.tld, with a path or not
  [new RegExp(`\\b(?:${LABEL}\\.)+(?:${TLDS})\\b(?::\\d{2,5})?(?:[/?#][^\\s]*)?`, 'g'), 'domain'],
  // name dot com, name (dot) com, name . com
  [new RegExp(`\\b${LABEL}\\s*(?:[([{<*_-]\\s*(?:dot|d0t|\\.|,)\\s*[)\\]}>*_-]|\\s(?:dot|d0t|punto|tochka)\\s)\\s*(?:com|net|org|gg|io|xyz|ru|tv|me|co|info|club|site|link|dev|app)\\b(?:\\s*(?:slash|[/\\\\])\\s*[^\\s]+)?`, 'g'), 'domain'],
  [new RegExp(`\\b${LABEL}\\s?[.,]\\s?(?:com|xyz)\\b(?:\\s?[/\\\\]\\s?[^\\s]+)?`, 'g'), 'domain'],
  [/\b(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?::\d{2,5})?\b/g, 'ip'],
];
// Sites that log addresses or steal accounts.
const BAD_SITES = /(?:grabify|iplogger|2no\.co|yip\.su|blasze|ps3cfw|bmwforum|leancoding|stopify|freegiftcards|robuxgen|free-?robux|rbx\.?(?:free|gen)|bloxflip|rblx\.|roblox\.com\.[a-z]|roblox-[a-z]+\.|robiox|roblx\.|rob1ox)/;

const hostOf = (link) => {
  const match = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^/@\s]*@)?([a-z0-9.-]+)/.exec(link);
  return match ? match[1].replace(/^www\./, '').replace(/\.$/, '') : '';
};

function allowedLink(link, allowed) {
  if (/@/.test(link.split(/[/?#]/)[link.includes('://') ? 2 : 0] || '')) return false; // user@host tricks
  const host = hostOf(link);
  return Boolean(host) && allowed.some((name) => host === name || host.endsWith(`.${name}`));
}

// --- the filter ---------------------------------------------------------------------------

const DEFAULT_ALLOWED_LINKS = ['rbx2017.com'];

// options: { allowedLinks: [host], blockedWords: [word], allowedWords: [word] }
let compiledFor = null;
let compiled = null;
function compile(options) {
  const key = JSON.stringify([options.allowedLinks, options.blockedWords, options.allowedWords]);
  if (compiledFor === key) return compiled;
  const plain = (word) => fold(String(word || '')).text.replace(/[^a-z0-9]/g, '');
  const blocked = (options.blockedWords || []).map(plain).filter((word) => word.length >= 2);
  compiled = {
    allowedLinks: (options.allowedLinks || DEFAULT_ALLOWED_LINKS).map((host) => String(host).toLowerCase().trim()).filter(Boolean),
    extra: {
      allowed: new Set((options.allowedWords || []).map(plain).filter(Boolean)),
      blocked: buildMatchers(blocked.map((word) => [word, 'custom', 1, 'word']).concat(blocked.map((word) => [word, 'custom', 1, 'exact']))),
    },
  };
  compiledFor = key;
  return compiled;
}

const isLetter = (c) => c >= 'a' && c <= 'z';
const leet = (c) => (LEET[c] !== undefined ? LEET[c] : c);

// The words of the folded text: { start, end (folded indexes), word (letters only) }.
// Signs that stand for letters count inside a word ("sh!t"), not at its end ("ship!").
function tokens(text) {
  const out = [];
  const pattern = /[^\s]+/g;
  let match;
  while ((match = pattern.exec(text))) {
    let start = match.index;
    let end = start + match[0].length;
    const edge = /[^a-z0-9@$]/;
    while (start < end && edge.test(text[start])) start++;
    while (end > start && edge.test(text[end - 1])) end--;
    if (start >= end) continue;
    // "hi/there", "a-b", "yes,no": pieces of their own, unless each is one letter (f-u-c-k).
    const piece = text.slice(start, end);
    if (/^[a-z0-9@$](?:[^a-z0-9@$\s]+[a-z0-9@$])+$/.test(piece)) {
      out.push({ start, end, raw: piece.replace(/[^a-z0-9@$]/g, ''), spelled: true });
      continue;
    }
    const parts = /[^/,.;:?"“”~=\\[\]{}*_\-&#%^)]+/g;
    let part;
    while ((part = parts.exec(piece))) {
      let s = start + part.index;
      let e = s + part[0].length;
      while (e > s && /[!|+(<']/.test(text[e - 1])) e--;
      while (s < e && /['(<!|+]/.test(text[s])) s++;
      if (s < e) out.push({ start: s, end: e, raw: text.slice(s, e) });
    }
    // The same piece with its separators dropped: "fu.ck", "sh*t" cannot be read, "f*uck" can.
    if (/[._\-*~'^]/.test(piece) && piece.length <= 24) out.push({ start, end, raw: piece.replace(/[^a-z0-9@$!|+(<]/g, ''), joined: true });
  }
  return out;
}

function wordsOf(raw) {
  const letters = [...raw].map(leet).filter(isLetter).join('');
  const plain = raw.replace(/[^a-z]/g, '');
  // A number is not a word in leet (455, 1337), and neither is "455 studs".
  if (!plain && !/[@$!]/.test(raw)) return [];
  const forms = letters === plain ? [letters] : [letters, plain];
  // 1 is also an l (s1ut).
  if (raw.includes('1')) forms.push([...raw].map((c) => (c === '1' ? 'l' : leet(c))).filter(isLetter).join(''));
  return forms;
}

// Long texts go through in pieces, cut at spaces: the work per piece can grow
// with its square on text made to be slow.
const PIECE = 1200;
function filter(input, options = {}) {
  const original = String(input === undefined || input === null ? '' : input);
  if (original.length <= PIECE) return filterPiece(original, options);
  const result = { text: '', changed: false, severity: 0, hits: [] };
  for (let start = 0; start < original.length;) {
    let end = Math.min(original.length, start + PIECE);
    if (end < original.length) {
      const space = original.slice(start, end).search(/\s\S*$/);
      if (space > PIECE / 2) end = start + space + 1;
      else if (/[\ud800-\udbff]/.test(original[end - 1])) end--; // not through a surrogate pair
    }
    const piece = filterPiece(original.slice(start, end), options);
    result.text += piece.text;
    result.changed = result.changed || piece.changed;
    result.severity = Math.max(result.severity, piece.severity);
    if (result.hits.length < 50) result.hits.push(...piece.hits);
    start = end;
  }
  return result;
}

function filterPiece(original, options) {
  const { allowedLinks, extra } = compile(options);
  const folded = fold(original);
  const { text } = folded;
  const hits = [];
  const bad = []; // [start, end) in folded indexes
  const mark = (start, end, category, severity) => {
    const from = folded.at[start];
    const to = folded.end[end - 1];
    if (from === undefined || to === undefined) return;
    bad.push([from, to]);
    const match = original.slice(from, to).slice(0, 80);
    if (!hits.some((hit) => hit.category === category && hit.match === match)) hits.push({ category, severity, match });
  };

  // Links first; their text is not looked at as words.
  const covered = new Array(text.length).fill(false);
  if (options.links !== false) {
    for (const [pattern, kind] of LINK_PATTERNS) {
      pattern.lastIndex = 0;
      let match;
      while ((match = pattern.exec(text))) {
        const start = match.index;
        const link = match[0].replace(/[)\]}>.,!?'"]+$/, '');
        const end = start + link.length;
        if (!link || covered[start]) continue;
        if (kind === 'domain') {
          const plain = /^(?:[a-z0-9-]+\.)+([a-z]+)(.*)$/.exec(link);
          if (plain && WORDY.has(plain[1]) && !/^(?::\d+)?[/?#]./.test(plain[2]) && !/^www\./.test(link)) continue;
          if (plain && /^\d+(?:\.\d+)*\.[a-z]+$/.test(link)) continue; // "3.to"
          if (/^(?:the|a|an|this|that|dot|and|or|of|in)\s/.test(link)) continue; // "the dot com bubble"
        }
        if (allowedLink(link, allowedLinks)) {
          for (let i = start; i < end; i++) covered[i] = true;
          continue;
        }
        const nasty = BAD_SITES.test(link.replace(/\s+/g, ''));
        mark(start, end, nasty ? 'scam' : kind === 'invite' ? 'invite' : 'link', nasty ? 3 : kind === 'invite' ? 2 : 1);
        for (let i = start; i < end; i++) covered[i] = true;
      }
    }
  }

  // Phrases, with 1337 read as letters (k1ll y0urself), character for character.
  const spoken = text.replace(/[a-z0-9@$!|]*[a-z][a-z0-9@$!|]*/g, (word) => [...word].map(leet).join(''));
  for (const [pattern, category, severity] of PHRASES) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(spoken))) mark(match.index, match.index + match[0].length, category, severity);
  }

  const list = tokens(text).filter((token) => !covered[token.start]);
  const testToken = (token) => {
    for (const word of wordsOf(token.raw)) {
      const found = checkWord(word, extra);
      if (found) return found;
    }
    return null;
  };
  const caught = new Set();
  for (const token of list) {
    const found = testToken(token);
    if (found) {
      caught.add(token);
      mark(token.start, token.end, found.category, found.severity);
    }
  }

  // "f u c k": single letters in a row, read together. "fu ck", "ni gger":
  // two neighbouring pieces, one of them short, that only make sense joined.
  const plainList = list.filter((token) => !token.joined);
  for (let i = 0; i < plainList.length; i++) {
    if (plainList[i].raw.length <= 1) {
      let j = i;
      while (j < plainList.length && plainList[j].raw.length <= 1) j++;
      if (j - i >= 3) {
        const run = plainList.slice(i, j);
        for (let a = 0; a < run.length; a++) {
          for (let b = Math.min(run.length, a + 12); b - a >= 3; b--) {
            const found = testToken({ raw: run.slice(a, b).map((token) => token.raw).join('') });
            if (!found) continue;
            mark(run[a].start, run[b - 1].end, found.category, found.severity);
            a = b - 1;
            break;
          }
        }
      }
      i = Math.max(i, j - 1);
    } else if (i + 1 < plainList.length) {
      const [one, two] = [plainList[i], plainList[i + 1]];
      if (caught.has(one) || caught.has(two) || Math.min(one.raw.length, two.raw.length) > 3 || one.raw.length + two.raw.length > 12) continue;
      if (COMMON.has(one.raw) || COMMON.has(two.raw)) continue;
      const found = testToken({ raw: one.raw + two.raw });
      if (found) mark(one.start, two.end, found.category, found.severity);
    }
  }

  if (!bad.length) return { text: original, changed: false, severity: 0, hits: [] };
  const hide = new Array(original.length).fill(false);
  for (const [from, to] of bad) for (let i = from; i < to; i++) hide[i] = true;
  let out = '';
  let i = 0;
  for (const ch of original) {
    if (!hide[i]) out += ch;
    else if (/\s/.test(ch)) out += ch;
    else if (!INVISIBLE.test(ch)) out += '#';
    i += ch.length;
  }
  return { text: out, changed: true, severity: hits.reduce((max, hit) => Math.max(max, hit.severity), 0), hits };
}

// Short everyday words that are never half of a split-up bad word.
const COMMON = new Set(('a i u r y n k am an as at be by do go he hi if in is it me my no of oh ok on or so to up us we ya yo add all and any are ask bad big but bye can car cat day did dog end far few for fun get got gun had has her him his hit how its job key kid let lol lot low mad man map may men mom new nor not now off old omg one our out own pls put ran red rip run sad say see set she sit six sky sun ten the thx tho too top try two use van vip was way who why win yes yet you').split(' '));

module.exports = { filter, DEFAULT_ALLOWED_LINKS };
