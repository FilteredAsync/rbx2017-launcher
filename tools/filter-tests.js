'use strict';

// Tests of the text filter (Webserver/node/lib/textfilter.js):
//   node tools/filter-tests.js
// What has to be censored, however it is written, and what has to stay.

const assert = require('assert');
const { filter } = require('../Webserver/node/lib/textfilter');

let passed = 0;
let failed = 0;
function test(name, run) {
  try {
    run();
    passed++;
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}\n  ${error.message}`);
  }
}
const list = (text) => text.split('|').map((item) => item.trim());
const through = (texts) => texts.filter((text) => !filter(text).changed);
const censored = (texts) => texts.filter((text) => filter(text).changed);

test('bad words, plain and in other words', () => {
  assert.deepStrictEqual(through(list("you love this edick don't you|idick|mydick lol|bigdick69|xdickx|epenis|epussy|eslut|motherfucker|dumbass|theass|fatass|blowjob|blow job|onlyfans|rule 34|buttsex")), []);
});
test('misspelled, with digits, signs and look-alikes', () => {
  assert.deepStrictEqual(through(list('dicc|dikk|dik|dikc|d1ck|d!ck|DlCK|dyck|fvck|fxck|fucc|fuk|fcku|fkc|phuck|sh1t|$hit|shlt|bich|b1tch|biatch|beetch|c0ck|cocc|kock|pen1s|penus|pusy|pu$$y|b00bs|titz|s3x|seggs|secks|a$$|azz|a55|kunt|cvnt|s1ut|n1gga|niqqa|nibba|nlgger|phaggot|r3tard|kysss|k1ll y0urself|r4pe|raype|p0rn|pawrn|cumm|jizz|w4nk|\u{1d4ed}\u{1d4f2}\u{1d4ec}\u{1d4f4}|\u{1f173}\u{1f178}\u{1f172}\u{1f17a}|d\u0456ck|d\u200bick')), []);
});
test('pulled apart, hidden behind signs, backwards', () => {
  assert.deepStrictEqual(through(list('d i c k|d.i.c.k|d/i/c/k|(d)(i)(c)(k)|di ck|d ick|dic k|d-ick|f u ck|fuc k|s hit|b i tch|puss y|c u nt|ni gga|k y s|s e x|d*ck|d#ck|d_ck|f*ck|f**k|f__k|sh*t|b*tch|n*gger|p*nis|p*rn|kcuf|reggin|tihs')), []);
});
test('ordinary words stay', () => {
  assert.deepStrictEqual(censored(list("Bob and Bobby|a bobbin|tardy|poorness|who're you|Dickens|Dickinson|Scunthorpe|cocktail|cockpit|cockroach|peacock|Hancock|Hitchcock|class|assassin|assess|grape|grapesoda|skyscraper|therapist|document|cucumber|circumstance|Essex|Sussex|title|titan|Niger is a country|snigger|night|shitake|Matsushita|country|count|prawn|popcorn|raccoon|mustard|custard|retardant|puzzle|cook|look|disk|duck|kick|shift|sheet|shelter|blotch|Fukuoka|booth|noobs|booby trap|segments|seconds")), []);
});
test('ordinary sentences stay', () => {
  assert.deepStrictEqual(censored(list("as soon as you can|the pen is blue|this hit me|it's hit points|it s here|push it in|is he in it? yes|as it is, he can|dash it|see ex above|that is hitting hard|look at its hat|version 8.0.0282|it is 4.5 studs|patch 7.1.275|I have 455 studs|1337|a4 paper|5 hit combo|yes/no|him/her|a.b.c|x = y * 2|what?!|***wow***|- first - second|can someone send a ss of the map|shh its me|i cant see x|that ss hit hard|halo angga|çok iyi")), []);
});
test('only the bad part goes', () => {
  assert.strictEqual(filter("you love this edick don't you").text, "you love this ##### don't you");
  assert.strictEqual(filter('Bob said f**k this').text, 'Bob said #### this');
});
test("the server's own words", () => {
  assert.strictEqual(filter('hello bananas', { blockedWords: ['banana'] }).text, 'hello #######');
  assert.strictEqual(filter('b a n a n a', { blockedWords: ['banana'] }).changed, true);
  assert.strictEqual(filter('Van Dyck', { allowedWords: ['dyck'] }).changed, false);
});
test('links', () => {
  assert.strictEqual(filter('see www.rbx2017.com').changed, false);
  assert.strictEqual(filter('join discord.gg/abc').severity, 2);
});
test('text made to be slow', () => {
  const start = Date.now();
  for (const piece of ['a', 'a ', 'd.', 'f*', 'niiiii', 'ssssss', 'my', 'a-_', 'fuck ']) filter(piece.repeat(Math.ceil(4000 / piece.length)));
  assert.ok(Date.now() - start < 3000, `${Date.now() - start} ms`);
});

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
