'use strict';

// Checks lib/robux.js: every way to earn Robux, its limits, invites, and the
// numbers /manage shows. Uses a folder of its own and a clock it can move.
//   node tools/robux-tests.js

const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-robux-'));
process.env.RBX2017_ROOT = root;
fs.mkdirSync(path.join(root, 'config'), { recursive: true });
fs.mkdirSync(path.join(root, 'Webserver', 'node', 'data'), { recursive: true });

// The clock: noon today, moved by whole days.
const RealDate = Date;
const noon = new RealDate();
noon.setHours(12, 0, 0, 0);
let now = noon.getTime();
global.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
};
const nextDay = (days = 1) => { const date = new RealDate(now); date.setDate(date.getDate() + days); now = date.getTime(); };

const lib = path.join(__dirname, '..', 'Webserver', 'node', 'lib');
const robux = require(path.join(lib, 'robux.js'));
const accounts = require(path.join(lib, 'accounts.js'));
const membership = require(path.join(lib, 'membership.js'));

let passed = 0;
let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
}
let made = 0;
const person = () => { made += 1; return accounts.login(`Tester${made}`, 'test-password', '127.0.0.1', 'signup').account.userId; };
const play = (minutes, players, options) => { for (let i = 0; i < minutes; i++) robux.playMinute(players, options); };
const at = (userId, gameId = 'a', placeId = '1') => ({ userId, gameId, placeId });
const gained = (userId, run) => { const before = robux.balance(userId); run(); return robux.balance(userId) - before; };

// Playing and badges share one limit.
const ann = person();
check('welcome bonus', robux.balance(ann), 200);
check('9 minutes', gained(ann, () => play(9, [at(ann)])), 0);
check('the 10th', gained(ann, () => play(1, [at(ann)])), 5);
check('a badge', gained(ann, () => robux.badgeEarned(ann, 'First')), 10);
check('100 badges stop at the limit', gained(ann, () => { for (let i = 0; i < 100; i++) robux.badgeEarned(ann, `Badge ${i}`); }), 45);
check('then playing gives nothing', gained(ann, () => play(300, [at(ann)])), 0);
check('one line for playing', robux.summary(ann).history.filter((line) => line.reason === 'Playing games').length, 1);
nextDay();
check('a new day, a new limit', gained(ann, () => play(300, [at(ann)])), 60);
check('badges after it', gained(ann, () => robux.badgeEarned(ann, 'Late')), 0);

// Days in a row.
const ben = person();
const week = [];
for (let i = 0; i < 8; i++) { week.push(robux.checkIn(ben)); robux.checkIn(ben); nextDay(); }
check('a week in a row', week, [25, 25, 25, 25, 25, 25, 75, 25]);
nextDay(2);
robux.checkIn(ben);
check('a missed day starts again', robux.summary(ben).earn.streakDay, 1);

// Friends in the same server.
const [cat, dan, eve] = [person(), person(), person()];
const areFriends = (a, b) => [a, b].map(Number).sort().join() === [cat, dan].sort().join();
const paidFor = (userId, reason) => robux.summary(userId).history.filter((line) => line.reason === reason).reduce((sum, line) => sum + line.amount, 0);
play(60, [at(cat, 'x'), at(dan, 'y'), at(eve, 'x')], { areFriends });
check('friends in two servers', [paidFor(cat, 'Playing with a friend'), paidFor(dan, 'Playing with a friend')], [0, 0]);
play(29, [at(cat, 'x'), at(dan, 'x'), at(eve, 'x')], { areFriends });
check('29 minutes together', robux.summary(cat).earn.friendToday, 29);
play(90, [at(cat, 'x'), at(dan, 'x'), at(eve, 'x')], { areFriends });
check('once a day, friends only', [cat, dan, eve].map((id) => paidFor(id, 'Playing with a friend')), [20, 20, 0]);

// A creator's visitors.
const maker = person();
const crowd = Array.from({ length: 40 }, person);
const creatorOf = (placeId) => (placeId === '7' ? maker : null);
play(120, [at(maker, 'm', '7'), at(crowd[0], 'm', '7')], { creatorOf });
check('one player, at most 6 a day', paidFor(maker, 'Players in your games'), 6);
play(120, [at(crowd[1], 'n', '8')], { creatorOf });
check('a game that pays nobody', paidFor(maker, 'Players in your games'), 6);
play(120, crowd.map((id) => at(id, 'm', '7')), { creatorOf });
check('at most 200 a day', paidFor(maker, 'Players in your games'), 200);

// Invites.
const [host, guest] = [person(), person()];
check('invited', robux.invited(guest, host), true);
check('only once', robux.invited(guest, ann), false);
check('not by yourself', robux.invited(person(), made && host) && robux.invited(host, host), false);
play(200, [at(guest)]);
check('one long day is not enough', robux.summary(host).invites.map((one) => [one.minutes, one.days, one.done]).slice(-1), [[200, 1, false]]);
nextDay(); play(1, [at(guest)]); nextDay();
check('both get it on the 3rd day', [gained(host, () => play(1, [at(guest)])), paidFor(guest, `Invited by ${accounts.byUserId(host).name}`)], [100, 100]);
check('not twice', gained(host, () => play(100, [at(guest)])), 0);
const many = Array.from({ length: 7 }, person);
for (const id of many) robux.invited(id, host);
check('5 a month', gained(host, () => { for (let i = 0; i < 3; i++) { play(60, many.map((id) => at(id))); nextDay(); } }), 400);

// The Xbox store, Builders Club and the amounts.
check('the Xbox store is off', robux.storePack(ann, 400, '400 ROBUX').left, 0);
robux.adjust(ann, 5000);
check('Builders Club costs more than it pays back', membership.status(ann).tiers.map((tier) => [tier.price, tier.daily * tier.days < tier.price]), [[600, true], [1400, true], [2400, true]]);
check('Builders Club', [membership.buy(ann, 'OBC').status.tier, robux.summary(ann).history[0].amount], ['OBC', 60]);
check('no made-up club', membership.buy(ann, 'constructor').error, 'No such membership.');
robux.setRules({ OBCDaily: 40, OBCPrice: 1200, badge: 3, nonsense: 5 });
check('changed on /manage', [membership.status(ann).tiers[2].price, membership.status(ann).tiers[2].daily, robux.rules().badge, robux.rules().nonsense], [1200, 40, 3, undefined]);
check('back to the default', robux.setRules({ badge: null }).badge, 10);
for (const bad of [-1, 1.5, '5', 1e9]) {
  let message = '';
  try { robux.setRules({ badge: bad }); } catch (error) { message = error.message; }
  check(`refuses ${JSON.stringify(bad)}`, message, 'Type a whole number from 0 to 1,000,000.');
}

// The books: everything made minus everything spent is what players hold.
robux.charge(ben, 100, 'A hat');
robux.credit(ben, 100, 'Refund: a hat');
robux.charge(ben, 50, 'A pass');
robux.credit(maker, 35, 'Sold a pass');
const books = robux.books(60);
const total = books.days.reduce((sum, day) => sum + Object.values(day.made).reduce((a, b) => a + b, 0) - day.spent, 0);
check('the books add up', total, books.held);
check('the last day', books.days[books.days.length - 1].spent, 2400 + 15);

fs.rmSync(root, { recursive: true, force: true });
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
