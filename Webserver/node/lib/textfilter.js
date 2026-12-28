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
//   - bad words are looked for with their usual misspellings (dik, fvck, sh1t,
//     bich, niqqa), written into other letters (edick, bigdick69), backwards
//     (kcuf), with l for i (dlck) and with signs for letters (d*ck, f**k)
//   - links: with or without http, "dot com", spaces or commas around the
//     dot, invite codes, IP addresses, e-mail addresses
// Words that only contain a bad one (Scunthorpe, class, assassin, grape) stay:
// the short stems must be the whole word, with its usual endings or a short
// beginning (mydick, theass), and real words around the others are in
// SAFE_PARTS. tools/filter-tests.js checks both sides.
//
// The server's own additions and exceptions, and the sites that may be
// linked, are set on /manage (Moderation) and kept by lib/moderation.js.

// --- folding ------------------------------------------------------------------------------

const LOOKALIKES = {
  ф: 'f', а: 'a', в: 'b', с: 'c', ԁ: 'd', е: 'e', ё: 'e', һ: 'h', і: 'i', ї: 'i', ј: 'j', к: 'k', ӏ: 'l', м: 'm', н: 'h', о: 'o', р: 'p', ԛ: 'q', г: 'r', ѕ: 's', т: 't', у: 'y', ѵ: 'v', х: 'x', ѡ: 'w', ц: 'u', и: 'n',
  α: 'a', β: 'b', ε: 'e', η: 'n', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', ω: 'w', σ: 'o', γ: 'y',
  п: 'p', б: 'b', д: 'd', л: 'l', з: 'z', ь: 'b', ɑ: 'a', ɡ: 'g', ɛ: 'e', ɔ: 'o', ʋ: 'v', ɩ: 'i', ɗ: 'd', ƙ: 'k', ƈ: 'c', ʂ: 's', ս: 'u', ո: 'n', օ: 'o', հ: 'h',
  ø: 'o', ð: 'd', þ: 'p', ł: 'l', đ: 'd', ħ: 'h', ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe', ƒ: 'f', ʀ: 'r', ɢ: 'g', ɴ: 'n', ɪ: 'i', ʏ: 'y', ᴀ: 'a', ᴄ: 'c', ᴅ: 'd', ᴇ: 'e', ᴊ: 'j', ᴋ: 'k', ᴍ: 'm', ᴏ: 'o', ᴘ: 'p', ᴛ: 't', ᴜ: 'u', ᴠ: 'v', ᴡ: 'w', ᴢ: 'z', ꜰ: 'f', ʜ: 'h', ʟ: 'l', ʙ: 'b', ꜱ: 's',
  '¢': 'c', '€': 'e', '£': 'l', '¥': 'y', '©': 'c', '®': 'r',
};
// Digits and signs that stand for letters inside a word.
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g', '@': 'a', $: 's', '!': 'i', '|': 'i', '+': 't', '(': 'c', '<': 'c' };
const INVISIBLE = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]|\udb40[\udc00-\udfff]/;

// Letters drawn as signs that Unicode does not unfold itself: in circles, in
// squares, and the ones flags are made of.
const LETTER_SIGNS = [0x1f130, 0x1f150, 0x1f170, 0x1f1e6];

// One plain lower-case character (or a few) per original character, or ''.
function foldChar(ch) {
  if (INVISIBLE.test(ch)) return '';
  const code = ch.codePointAt(0);
  for (const start of LETTER_SIGNS) if (code >= start && code < start + 26) return String.fromCharCode(97 + code - start);
  const plain = ch.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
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
  ['fk', 'swearing', 1, 'exact'], ['fks', 'swearing', 1, 'exact'], ['fku', 'swearing', 1, 'exact'], ['mf', 'swearing', 1, 'exact'], ['mfs', 'swearing', 1, 'exact'], ['mfer', 'swearing', 1, 'exact'], ['mfers', 'swearing', 1, 'exact'], ['ngga', 'slur', 2, 'exact'], ['nggas', 'slur', 2, 'exact'], ['fkn', 'swearing', 1, 'exact'], ['fkin', 'swearing', 1, 'exact'], ['fking', 'swearing', 1, 'exact'],
  ['putas', 'swearing', 1, 'exact'], ['putos', 'swearing', 1, 'exact'], ['culo', 'swearing', 1, 'exact'], ['verga', 'swearing', 1, 'exact'], ['chingar', 'swearing', 1, 'exact'], ['chingada', 'swearing', 1, 'exact'], ['maricon', 'slur', 2, 'exact'], ['maricones', 'slur', 2, 'exact'], ['pute', 'swearing', 1, 'exact'], ['salope', 'swearing', 1, 'word'], ['connard', 'swearing', 1, 'word'], ['connasse', 'swearing', 1, 'word'], ['encule', 'swearing', 1, 'word'],
  ['arschloch', 'swearing', 1, 'in'], ['hurensohn', 'swearing', 1, 'in'], ['fotze', 'swearing', 1, 'exact'], ['wichser', 'swearing', 1, 'exact'], ['caralho', 'swearing', 1, 'exact'], ['porra', 'swearing', 1, 'exact'], ['buceta', 'sexual', 1, 'exact'], ['chuj', 'swearing', 1, 'exact'], ['jebac', 'swearing', 1, 'exact'], ['pierdol', 'swearing', 1, 'in'],
  ['blyat', 'swearing', 1, 'word'], ['suka', 'swearing', 1, 'exact'], ['pizdec', 'swearing', 1, 'word'],

  // Sexual words. The clearly sexual ones are shown to admins.
  ['penis', 'sexual', 1, 'word'], ['vagina', 'sexual', 1, 'word'], ['pussy', 'sexual', 1, 'exact'], ['pussies', 'sexual', 1, 'exact'], ['tits', 'sexual', 1, 'exact'], ['titties', 'sexual', 1, 'exact'], ['tities', 'sexual', 1, 'exact'], ['nipple', 'sexual', 1, 'word'], ['boner', 'sexual', 1, 'word'], ['dildo', 'sexual', 1, 'word'],
  ['sex', 'sexual', 1, 'exact'], ['sexy', 'sexual', 1, 'exact'], ['sexting', 'sexual', 2, 'exact'], ['porn', 'sexual', 2, 'in'], ['pron', 'sexual', 1, 'exact'], ['hentai', 'sexual', 2, 'word'], ['blowjob', 'sexual', 2, 'word'], ['handjob', 'sexual', 2, 'word'], ['masturbat', 'sexual', 2, 'in'], ['jerkoff', 'sexual', 2, 'in'], ['orgasm', 'sexual', 2, 'word'], ['ejaculat', 'sexual', 2, 'in'], ['cum', 'sexual', 1, 'exact'], ['cumming', 'sexual', 2, 'exact'], ['cuming', 'sexual', 2, 'exact'], ['deepthroat', 'sexual', 2, 'in'], ['creampie', 'sexual', 2, 'word'], ['gangbang', 'sexual', 2, 'in'], ['bdsm', 'sexual', 2, 'exact'], ['horny', 'sexual', 1, 'exact'], ['nudes', 'sexual', 2, 'exact'], ['onlyfans', 'sexual', 2, 'in'], ['erp', 'sexual', 2, 'exact'],
  ['rape', 'severe', 3, 'exact'], ['raped', 'severe', 3, 'exact'], ['rapes', 'severe', 3, 'exact'], ['raping', 'severe', 3, 'exact'], ['rapist', 'severe', 3, 'word'],
  ['pedo', 'severe', 2, 'word'], ['pedophile', 'severe', 2, 'word'], ['paedo', 'severe', 2, 'word'], ['loli', 'severe', 3, 'exact'], ['lolicon', 'severe', 4, 'word'], ['childporn', 'severe', 4, 'in'],

  // Slurs.
  ['faggot', 'slur', 3, 'in'], ['fagot', 'slur', 3, 'word'], ['fag', 'slur', 3, 'word'], ['tranny', 'slur', 3, 'word'], ['trannies', 'slur', 3, 'exact'], ['dyke', 'slur', 3, 'word'], ['kike', 'slur', 3, 'word'], ['spic', 'slur', 3, 'exact'], ['spics', 'slur', 3, 'exact'], ['chink', 'slur', 3, 'word'], ['gook', 'slur', 3, 'word'], ['wetback', 'slur', 3, 'word'], ['beaner', 'slur', 3, 'word'], ['paki', 'slur', 3, 'exact'], ['towelhead', 'slur', 3, 'word'], ['raghead', 'slur', 3, 'word'], ['sandniger', 'slur', 3, 'in'], ['coon', 'slur', 3, 'exact'], ['coons', 'slur', 3, 'exact'],
  ['retard', 'slur', 2, 'word'], ['tard', 'slur', 1, 'exact'], ['tards', 'slur', 1, 'exact'],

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

// The usual ways around the list above, over a folded word as it was typed
// (doubled letters kept). [pattern, category, severity, mode]:
//   'in'    anywhere in the word, once SAFE_PARTS is taken out of it
//   'word'  the whole word, with BEFORE in front and the usual endings
//   'only'  the same without the endings, but for a plural
const BEFORE = '(?:e|i|a|x+|my|mah|ur|u|your|yo|the|da|dat|this|his|big|lil|little|small|tiny|huge|fat|long|old|no|so|for|have|want|wanna|get|got|like|love|suck|lick|eat|show|hot|wet|gay|free)?';
const LOOSE = [
  ['f+(?:[uv]+h*(?:c+k|k+c|c{2,}|k|q)|[wx]+c*k)', 'swearing', 1, 'in'], ['f+c+k', 'swearing', 1, 'in'], ['f+(?:u+c+|k+c+|k+u+c+)', 'swearing', 1, 'word'], ['ph+[uv]+[ck]+', 'swearing', 1, 'word'], ['f+[ao]+c+k+', 'swearing', 1, 'word'],
  ['s+h+(?:[iy]+|ie+|ei+)t', 'swearing', 1, 'in'], ['s+h+[iy]+[td]+s?', 'swearing', 1, 'word'],
  ['b+(?:i+[ae]?|ee+|y+|e*yo+|io+)t+c+h', 'swearing', 1, 'in'], ['b+(?:ih+t*c|i+c|i+t+x)+h+', 'swearing', 1, 'only'], ['b+t+c+h', 'swearing', 1, 'in'],
  ['a+(?:s{2,}|z{2,}|sz+|zs+)(?:es)?', 'swearing', 1, 'only'], ['a+[sz]{2,}(?:h+[ao]+[lt]+e*|w+i+p+|c+l+o+w+n+|f+a+c+e+|c+r+a+c+k+)', 'swearing', 1, 'in'], ['(?:dumb?|smart|kiss|lazy|ugly|broke|punk|stupid|weird|lame|hard|cute|thicc?|phat|trash|crazy|goofy|bitch)a+[sz]{2,}', 'swearing', 1, 'word'],
  ['d+i+(?:c+k|k+c|c{2,}|k{2,})', 'swearing', 1, 'in'], ['d+[iy]+c*k+', 'swearing', 1, 'only'], ['d+i+c+', 'swearing', 1, 'exact'], ['d+i+[ck]+h+[ea]+d+', 'swearing', 1, 'in'],
  ['c+o+(?:c+k|k+c)', 'swearing', 1, 'in'], ['(?:c+o+c+c+|ko(?:c+k|kk+)|c+[ao]+w+k+|c+o+c+q+)', 'swearing', 1, 'exact'],
  ['c+[uv]+n+t', 'swearing', 1, 'in'], ['k+[uv]+n+t+', 'swearing', 1, 'word'],
  ['s+l+[uv]+t', 'swearing', 1, 'in'], ['w+h+o+r+(?:e|i|$)', 'swearing', 1, 'in'], ['h+o+e+', 'swearing', 1, 'exact'],
  ['p+[uv]+(?:s{2,}|z{2,}s*|s+)(?:y+|i+e*|e{2,})', 'sexual', 1, 'word'], ['p+u+s{2,}y', 'sexual', 1, 'in'],
  ['p+e+n+(?:i+|u+)[sz]', 'sexual', 1, 'in'], ['v+a+[gj]+[iye]+n+a', 'sexual', 1, 'in'], ['b+o{2,}b(?:s|z|ie|y|$)', 'sexual', 1, 'in'], ['t+i+t+(?:s+|z+|y+|ie+s*)', 'sexual', 1, 'word'],
  ['(?:s+e+x+(?:y+|i+|o+)?|se(?:gs+|gg+s*|c?k+s+(?:y+|i+)?))', 'sexual', 1, 'only'], ['(?:butt|anal|oral|cyber|phone|having|had|wants?|make|made)s+e+x+', 'sexual', 1, 'exact'], ['s+e+x+(?:bot|toy|doll|slave|god|gif|pic|vid|cam|tape|chat|talk|time|with)', 'sexual', 1, 'word'],
  ['c+[uv]+m+', 'sexual', 1, 'exact'], ['k+u+m+', 'sexual', 1, 'exact'], ['c+u+m+(?:shot|slut|dump|bucket|rag|guzzler|stain|sock)', 'sexual', 2, 'word'], ['j+i+z{2,}(?:e?d|ing)?', 'sexual', 1, 'word'],
  ['p+(?:o+|a+w+|r+o+)r+n', 'sexual', 2, 'in'], ['p+r+[o]+n+(?:hub|o)?', 'sexual', 1, 'exact'], ['gooning', 'sexual', 1, 'exact'], ['onlyfans|xvideos?|xnxx|xhamster', 'sexual', 1, 'in'], ['blowjob', 'sexual', 2, 'in'], ['dildo', 'sexual', 1, 'in'],
  ['r+a+y*p(?:e+(?:d+|s+|r+s*|y+)?|i+n+g*|i+s+t+)', 'severe', 3, 'only'], ['gangrape', 'severe', 3, 'in'],
  ['n+[iy]+(?:g{2,}|q{2,})(?:a+|e+r|u+h|e+t|let)', 'slur', 3, 'in'], ['n+[iy]+[gqb]{2,}(?:a+h*[sz]*|e+r+[sz]*|u+h+[sz]*)', 'slur', 3, 'word'], ['n+[iy]+j{2,}a+h*', 'slur', 2, 'only'], ['n+g{2,}(?:a+h*|e+r+|u+h+)', 'slur', 2, 'exact'], ['n+e+g{2,}(?:a+|e+r+)', 'slur', 2, 'only'],
  ['(?:f|ph)+a+[gq]{2,}(?:[oieau]t|y)', 'slur', 3, 'in'], ['ph+a+g+[oi]*t+', 'slur', 3, 'word'], ['f+a+g+(?:[oi]*t+)?', 'slur', 3, 'word'],
  ['r+e+t+a+r+[dt]+', 'slur', 2, 'in'], ['(?:lib|fuck|shit|fan|au)t+a+r+d+', 'slur', 1, 'word'],
  ['k+y+s+', 'self-harm', 3, 'exact'], ['kys+(?:lf|elf|now|pls|plz|nerd|noob|kid|bot|loser|retard)', 'self-harm', 3, 'in'],
];
// Backwards, and the words looked for behind signs ("f**k").
const REVERSED = new Map([['kcuf', 'fuck'], ['kcid', 'dick'], ['tihs', 'shit'], ['hctib', 'bitch'], ['tnuc', 'cunt'], ['kcoc', 'cock'], ['reggin', 'nigger'], ['aggin', 'nigga'], ['toggaf', 'faggot'], ['tuls', 'slut'], ['nrop', 'porn']]);
const PLAIN = ['fuck', 'fucks', 'fucked', 'fucker', 'fuckers', 'fuckin', 'fucking', 'shit', 'shits', 'shitty', 'bullshit', 'bitch', 'bitches', 'dick', 'dicks', 'dickhead', 'cock', 'cocks', 'cunt', 'cunts', 'pussy', 'pussies', 'penis', 'slut', 'sluts', 'whore', 'whores', 'nigger', 'niggers', 'nigga', 'niggas', 'faggot', 'faggots', 'fag', 'fags', 'retard', 'retards', 'retarded', 'porn', 'sex', 'sexy', 'cum', 'ass', 'asses', 'asshole', 'assholes', 'tits', 'boob', 'boobs', 'vagina', 'rape', 'raped', 'rapist', 'twat', 'bastard', 'motherfucker'];
// Russian words, which folding would spoil.
const CYRILLIC = /(?<!\p{L})(?:ху[йяеёи]|пизд|бля[тд]|блэт|[её]б[аеу]|за[её]б|вы[её]б|у[её]б|пидор|пидар|сук[аиу](?!\p{L})|мудак|гандон)\p{L}*/giu;

// Parts of real words that contain a stem looked for "in" words.
const SAFE_PARTS = /cock(?:ad|amam|apoo|at|boat|burn|chaf|crow|e[drty]|fight|i[eln]|l[ei]|ney|pit|roach|s(?:comb|h|ure)|tail|y)|(?:pea|han|hitch|bab|ball?|game|hay|lay|pet|poppy|shuttle|stop|water|weather|wil+|wood|al+|la|sea|moor|heath|glass|turn|storm|spatch|black|grou)cock|dick(?:e(?:ns|y|r)|ie|ins|son|stein|ybird)|(?:cad|quid|rid|rod|red|brad|crad|bene|me|zad)dick|benedick|medick|radicchi|fuku(?:o|shi|ya|da|i|r)|pussy(?:cat|foot|willow)|penistone|s?cunt(?:horpe|line)|vaginat|retarda[nt]|snig{2}er|nig{2}(?:ard|l)|shi+take|shiite|mishit|(?:matsu|yama|kino|take|mori|a)shita|booby(?:trap)?/;

// Phrases, matched on the folded text with single spaces between words.
const PHRASES = [
  [/\b(?:k+[il]+|hang|shoot|cut|neck|end|unalive|off|delete)\s+(?:yo?u?r?|ur|yr|thy)\s*(?:self|life|slf|slef|sefl)\b/g, 'self-harm', 3],
  [/\bblow\s+jobs?\b/g, 'sexual', 2],
  [/\brule\s*34\b/g, 'sexual', 1],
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
const SAFE = new Set(['shitake', 'shiitake', 'mishit', 'matsushita', 'yoshitaka', 'cockpit', 'cocktail', 'peacock', 'hancock', 'dickens', 'dickson', 'scunthorpe', 'pornic', 'crappie', 'pissarro', 'tardy', 'assess', 'therapist', 'therapists', 'essex', 'fagin', 'bonner', 'beanery', 'shiite', 'shiites', 'poorness']);

const ENDED = '(?:s|z|es|ez|ed|er|ers|ing|in|y|ies|ish|head|heads|face|hole|boy|boys|boi|bois|girl|lover|69|lol)*';
const LOOSE_IN = LOOSE.filter((item) => item[3] === 'in').map(([source, category, severity]) => ({ pattern: new RegExp(source), category, severity }));
const LOOSE_WORD = LOOSE.filter((item) => item[3] !== 'in').map(([source, category, severity, mode]) => ({ pattern: new RegExp(`^${mode === 'exact' ? '' : BEFORE}(?:${source})${mode === 'word' ? ENDED : '[sz]?'}$`), category, severity }));
// The 'in' ones from end to end, for guesses.
const LOOSE_WHOLE = LOOSE.filter((item) => item[3] === 'in').map(([source, category, severity]) => ({ pattern: new RegExp(`^${BEFORE}(?:${source})${ENDED}$`), category, severity }));
// The plain spellings, each letter as often as one likes, for pieces put together.
const SPLIT = new RegExp(`^(?:${PLAIN.concat(['hoe', 'fuk', 'fck', 'dik', 'dildo', 'kys', 'nigg', 'wank', 'jizz', 'hentai']).map((word) => word.replace(/./g, '$&+')).join('|')})$`);
// One pattern each that finds nothing in nearly every word: a quick no.
const LOOSE_IN_ANY = new RegExp(LOOSE_IN.map((item) => item.pattern.source).join('|'));
const LOOSE_WHOLE_ANY = new RegExp(LOOSE_WHOLE.map((item) => item.pattern.source).join('|'));
const LOOSE_WORD_ANY = new RegExp(LOOSE_WORD.map((item) => item.pattern.source).join('|'));

const strongest = (list, text, best = null) => list.reduce((top, item) => ((!top || item.severity > top.severity) && item.pattern.test(text) ? { category: item.category, severity: item.severity } : top), best);

// A folded word against LOOSE -> { category, severity } or null.
function checkLoose(word) {
  let best = LOOSE_WORD_ANY.test(word) ? strongest(LOOSE_WORD, word) : null;
  const rest = word.replace(SAFE_PARTS, '-');
  if (LOOSE_IN_ANY.test(rest)) best = strongest(LOOSE_IN, rest, best);
  return best || (REVERSED.has(word) ? checkWord(REVERSED.get(word)) : null);
}

// Only words that are the bad one from end to end.
function checkWhole(word) {
  return LOOSE_WHOLE_ANY.test(word) && word.replace(SAFE_PARTS, '-') === word ? strongest(LOOSE_WHOLE, word) : null;
}

// "f**k", "sh*t", "n-gger": signs in place of letters -> the word meant, or ''.
// A dash or a dot also sits between ordinary words, so those stand for one letter only.
function hiddenWord(piece) {
  if (/^[fsdc]__[kt]$/.test(piece)) return PLAIN.find((word) => word.length === 4 && word[0] === piece[0] && word[3] === piece[3]) || '';
  const match = /^([a-z0-9@$]+)([*#%?^~_.-]+)([a-z0-9@$]*)((?:[*#%?^~_.-]+[a-z0-9@$]+)*)$/.exec(piece);
  if (!match || piece.length < 3 || piece.length > 14) return '';
  if (/[_.-]/.test(piece) && (/[_.-]{2}/.test(piece) || (piece.match(/[_.-]/g).length > 1) || !match[3])) return '';
  const letters = [...piece].map((c) => (LEET[c] !== undefined ? LEET[c] : c)).join('');
  const shown = letters.replace(/[^a-z]/g, '').length;
  const real = piece.replace(/[^a-z]/g, '').length;
  if (real < (/[_.-]/.test(piece) ? 3 : 2) && !/^(?:a\*\*|[a-z][@$*]+[a-z]?)$/.test(piece)) return '';
  if (!match[3] && shown < 3 && piece !== 'a**') return ''; // "ab*"
  const pattern = new RegExp(`^${[...letters].map((c) => (isLetter(c) ? c : '[a-z]')).join('')}$`);
  return PLAIN.find((word) => pattern.test(word)) || '';
}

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
  const loose = checkLoose(word);
  for (const [pattern, category, severity] of WORD_PATTERNS) if (pattern.test(word)) return { category, severity };
  let best = loose;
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
    const parts = /[^/,.;:?"“”~=\\[\]{}*_\-&#%^()]+/g;
    let part;
    while ((part = parts.exec(piece))) {
      let s = start + part.index;
      let e = s + part[0].length;
      while (e > s && /[!|+(<']/.test(text[e - 1])) e--;
      while (s < e && /['(<!|+]/.test(text[s])) s++;
      if (s < e) out.push({ start: s, end: e, raw: text.slice(s, e) });
    }
    // The same piece with its separators dropped: "fu.ck", "sh*t" cannot be read, "f*uck" can.
    if (/[._\-*~'^(<]/.test(piece) && piece.length <= 24) out.push({ start, end, raw: piece.replace(CLITIC, '').replace(/[^a-z0-9@$!|+(<]/g, ''), joined: true });
  }
  return out;
}

const CLITIC = /['\u2019](?:s|re|ll|ve|d|m)$/;
function wordsOf(whole) {
  // "dick's" is dick, "who're" is who.
  const raw = whole.replace(CLITIC, '');
  const letters = [...raw].map(leet).filter(isLetter).join('');
  const plain = raw.replace(/[^a-z]/g, '');
  // A number is not a word in leet (455, 1337), and neither is "455 studs".
  if (!plain && !/[@$!]/.test(raw)) return [];
  // Mostly digits (1f469), or something long like a key: only its own letters.
  const guess = raw.length <= 24 && (plain.length + (raw.match(/[@$!]/g) || []).length) * 3 >= letters.length;
  if (!guess) return plain.length > 1 ? [plain] : [];
  const forms = letters === plain ? [letters] : [letters, plain];
  // 1 is also an l (s1ut).
  if (raw.includes('1')) forms.push([...raw].map((c) => (c === '1' ? 'l' : leet(c))).filter(isLetter).join(''));
  return forms;
}

// l and i look alike (dlck, sIut).
function lookalikes(raw) {
  const letters = [...raw].map(leet).filter(isLetter).join('');
  const out = [];
  if (/^(?:bl[eo]tch|shelt|whorl)/.test(letters)) return out;
  if (letters.includes('l')) out.push(letters.replace(/l/g, 'i'));
  if (letters.includes('i')) out.push(letters.replace(/i/g, 'l'));
  return out;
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
    if (token.joined) return checkSplit(wordsOf(token.raw)[0] || '', extra);
    for (const word of wordsOf(token.raw)) {
      const found = checkWord(word, extra);
      if (found) return found;
    }
    for (const word of lookalikes(token.raw)) {
      const found = !extra.allowed.has(word) && checkWhole(word);
      if (found) return found;
    }
    return null;
  };
  // "d*ck", "f**k"
  for (const match of text.matchAll(/[a-z0-9@$][a-z0-9@$*#%?^~_.-]*[*#%?^~_.-][a-z0-9@$*#%?^~_.-]*/g)) {
    if (covered[match.index]) continue;
    const word = hiddenWord(match[0].replace(/[?_.~-]+$/, ''));
    const found = word && !extra.allowed.has(word) && checkWord(word);
    if (found) mark(match.index, match.index + match[0].length, found.category, found.severity);
  }
  const caught = new Set();
  for (const token of list) {
    const found = testToken(token);
    if (found) {
      caught.add(token);
      mark(token.start, token.end, found.category, found.severity);
    }
  }

  // "f u c k", "fu ck", "d ick", "f/u/c/k": neighbouring short pieces that only
  // make sense joined. One of them has to be no word of its own ("as soon",
  // "pen is"), and the joined word a bad one from end to end.
  const pieces = list.filter((token) => !token.joined).map((token) => ({
    ...token,
    letters: [...token.raw].map(leet).filter(isLetter).join(''),
    signs: /[^a-z]/.test(token.raw),
    word: COMMON.has(token.raw),
  }));
  for (let i = 0; i < pieces.length; i++) {
    let joined = '';
    let odd = false;
    let signs = false;
    let words = 0;
    let best = null;
    for (let j = i; j < Math.min(pieces.length, i + 12); j++) {
      const piece = pieces[j];
      if (!piece.letters || caught.has(piece) || (j > i && !near(text, pieces[j - 1].end, piece.start))) break;
      joined += piece.letters;
      if (joined.length > 14) break;
      // "it s here"
      const cut = piece.raw === 's' && j > 0 && /^(?:it|he|she|that|what|let|there|who|where|here)$/.test(pieces[j - 1].raw);
      if (!piece.word && !cut) odd = true;
      if (piece.word && piece.raw.length > 1) words++;
      signs = signs || piece.signs;
      const count = j - i + 1;
      if (count < 2 || !odd) continue;
      if (count > 2 && words) continue;
      if (count === 2 && Math.min(pieces[i].raw.length, piece.raw.length) > 3) continue;
      if (count === 2 && words && joined.length < 4) continue; // "as s"
      if (signs && (text.slice(pieces[i].start, piece.end).match(/[a-z@$]/g) || []).length * 3 < joined.length) continue; // "8.0.0282"
      if (signs && (count === 2 || (joined.length < 4 && count < joined.length))) continue; // "a4 s5"
      const found = checkSplit(joined, extra);
      if (found) best = { end: piece.end, found, j };
    }
    if (!best) continue;
    mark(pieces[i].start, best.end, best.found.category, best.found.severity);
    i = best.j;
  }

  CYRILLIC.lastIndex = 0;
  for (const match of original.matchAll(CYRILLIC)) {
    bad.push([match.index, match.index + match[0].length]);
    hits.push({ category: 'swearing', severity: 1, match: match[0].slice(0, 80) });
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

// Only signs and spaces between two pieces, and not many.
const near = (text, from, to) => to - from <= 6 && !/[a-z0-9]/.test(text.slice(from, to));

// checkWord for pieces put together: a bad word in its plain spelling, all of it.
function checkSplit(word, extra) {
  if (word.length < 3 || SAFE.has(word) || extra.allowed.has(word)) return null;
  if (SPLIT.test(word)) return checkWord(word) || checkWord(squeeze(word));
  for (const [pattern, category, severity] of WORD_PATTERNS) if (word.length > 4 && pattern.test(word)) return { category, severity };
  return extra.blocked.exact.get(word) || null;
}

// Short words of their own, which are no half of a split-up bad word.
const COMMON = new Set(('a i u am an as at be by do go he hi if in is it me my no of oh ok on or so to up us we ya yo add all and any are ask bad big but bye can car cat day did dog end far few for fun get got gun had has her him his hit hits how its job key kid let lol lot low mad man map may men mom new nor not now off old omg one our out own pls put ran red rip run sad say see set she sit six sky sun ten the thx tho too top try two use van vip was way who why win yes yet you'
  + ' ss x sh shh shhh shhhh ssh ex git penn ace act age ago aid aim air ant ape arm art ate awe bag ban bar bat bed bee bet bid bit bow box boy bro bud bug bus buy cab cap cop cow cry cub cup cut dad dam den dig dim dip dot dry due dug ear eat egg ego elf era eve eye fan fat fed fee fit fix fly fog fox fur gap gas gem god guy ham hat hay hen hid hip hog hop hot hub hug hut ice icy ill ink jam jar jaw jet jog joy keg kit lab lag lap law lay led leg lid lie lip lit log mat max mid mix mob mod mop mud mug nap net nod nut oak odd oil orb ore owe owl pad pan pat paw pay pea pen pet pie pig pin pit pot pro pub pug pup rad rag ram rap rat raw ray rid rig rim rip rob rod rot row rub rug sat saw sea sip sir ski sly sob son spa spy sum tab tag tan tap tar tax tea tie tin tip toe ton toy tub tug van vet war wax web wed wet wig win wit wow zap zip zoo'
  + ' able also away back ball base bean been beer best bird blow blue boat body bomb book boss both bump burn call came card care cash cast cave chat city club coal coat code coin cold come cook cool copy corn cost crew cube cute dark date dead deal dear deep deer died does done door down draw drop drum duck each earn east easy else even ever exit face fact fail fair fall farm fast fear feel feet fell felt file fill find fine fire fish five flag flat flew food foot form four free from fuel full game gate gave gear gift girl give glad goal goes gold gone good grab gray grew grow hair half hall hand hang hard hate have head hear heat held hell help here hero hide high hill hold hole home hope host hour huge hunt hurt idea into iron item join joke jump just keep kept kick kill kind king knew know lady lake land last late lava lead left less life lift like line list live load lock logo long look lord lose loss lost lots loud love luck made mail main make many maps mark math mean meat meet menu mine miss mode moon more most move much must name near neck need nest news next nice nine noob none nope nose note once only open over pack page paid park part pass past path pick pink pipe plan play plot plus pool poor pull pump push race rain rank rare rate read real rest rich ride ring road rock role roll roof room rope rose rule rush safe said sale same sand save says seat seed seem seen self sell send sent shop shot show shut sick side sign size skin slow snow sock soft sold some song soon sort soul spot star stay step stop such suit sure swim take tale talk tall tank team tell test text than that them then they thin this time tiny told took tool town tree trip true tube turn type ugly unit upon used user vast very view vote wait wake walk wall want warm wash wave ways weak wear week well went were west what when will wind wine wing wire wise wish with wolf wood word wore work yard yeah year your zero zone uses hits puts sees gets lets kits bits').split(' '));

module.exports = { filter, DEFAULT_ALLOWED_LINKS };
