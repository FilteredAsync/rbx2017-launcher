'use strict';

// What waits for a decision on /manage (#inbox): caught messages, cheating and
// reports, decided with a reason typed there. Every decision can be undone for
// ten minutes, as long as the server runs. For admins (lib/manageapi.js checks).
//   POST /api/manage/inbox/decide  { userId (null: the game itself), flags: [id], reports: [id], action, days, reason, note }
//        everything picked about one player; action: "dismiss" | "uphold" | "warn" | "ban" (days: null for good; flowers: true: lib/flowers.js)
//        -> { undo }, or 409 { error } when any of it was decided meanwhile
//   POST /api/manage/inbox/many    { flags: [id], reports: [id], action: "dismiss" | "uphold" | "delete" (reports), reason }
//        whoever they are about -> { undo, done, missed (decided meanwhile) }
//   POST /api/manage/inbox/undo    { undo }
//   POST /api/manage/inbox/message { userId, subject, text }: a message signed Radon
// The lists themselves: GET /api/manage/moderation and /api/reports.

const crypto = require('crypto');
const moderation = require('./moderation');
const reports = require('./reports');
const messages = require('./messages');
const accounts = require('./accounts');

const KEEP = 10 * 60 * 1000;
const undos = new Map(); // token -> { at, changes, reports, given }

const oneLine = (text, max) => String(text === undefined || text === null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, max);
const idList = (value, max) => [...new Set((Array.isArray(value) ? value : []).slice(0, max).map(String))];
const same = (a, b) => (Number(a) || 0) === (Number(b) || 0);

const OUTCOMES = { dismiss: 'dismissed', uphold: 'upheld', warn: 'warned', ban: 'banned' };

// The open ones of what was asked for, and one that was decided already.
function pick(body) {
  const flagIds = idList(body.flags, 2000);
  const reportIds = idList(body.reports, 500);
  const allFlags = moderation.flagsById(flagIds);
  const wanted = new Set(reportIds);
  const allReports = reportIds.length ? reports.list().filter((report) => wanted.has(report.id)) : [];
  const flags = allFlags.filter((flag) => flag.status === 'open');
  const open = allReports.filter((report) => report.status === 'open');
  return {
    asked: flagIds.length + reportIds.length, flags, reports: open, allReports,
    decided: allFlags.find((flag) => flag.status !== 'open') || allReports.find((report) => report.status !== 'open') || null,
  };
}

function remember(token, item) {
  undos.set(token, Object.assign({ at: Date.now() }, item));
  for (const [key, old] of undos) if (Date.now() - old.at > KEEP) undos.delete(key);
  return token;
}

function decide(body, by) {
  const { action } = body;
  if (!OUTCOMES[action]) return { error: 'Unknown action.', status: 400 };
  const reason = oneLine(body.reason, 100);
  const punish = action === 'warn' || action === 'ban';
  if (punish && !reason) return { error: 'Type a reason.', status: 400 };
  const found = pick(body);
  if (!found.asked) return { error: 'Nothing was picked.', status: 400 };
  if (found.flags.length + found.reports.length < found.asked) {
    // Another admin was faster; the same decision twice would punish twice.
    const how = found.decided && OUTCOMES[found.decided.outcome || (found.decided.status === 'dismissed' ? 'dismiss' : 'uphold')];
    return { error: `Someone decided this already${how ? `: ${how}` : ''}.`, status: 409 };
  }
  if (found.flags.some((flag) => !same(flag.userId, body.userId)) || found.reports.some((report) => !same(report.reportedId, body.userId))) {
    return { error: 'That is about someone else.', status: 400 };
  }
  let given = null;
  if (punish) {
    // The message it is for goes on the record, and the player sees it: the worst, which the page's reason is about too.
    const [worst] = found.flags.slice().sort((a, b) => b.severity - a.severity);
    const text = worst && !['anti-cheat', 'ban evasion'].includes(worst.source) ? worst.text : '';
    const result = moderation.act(body.userId, { action, reason, days: body.days, note: body.note, text, flowers: body.flowers }, by);
    if (result.error) return result;
    given = { userId: Number(body.userId), id: result.sanctions[0].id };
  }
  return { undo: settle(found, action, reason, by, given) };
}

function settle(found, action, reason, by, given) {
  const token = crypto.randomBytes(9).toString('hex');
  const how = { outcome: action, reason, decision: token };
  const changes = found.flags.length ? moderation.decideFlags(found.flags.map((flag) => flag.id), action === 'dismiss' ? 'dismiss' : 'uphold', by, how).changes : [];
  const before = found.reports.length ? reports.resolveMany(found.reports.map((report) => report.id), by, how) : [];
  return remember(token, { changes, reports: before, given });
}

function many(body, by) {
  const { action } = body;
  const found = pick(body);
  if (!found.asked) return { error: 'Nothing was picked.', status: 400 };
  if (action === 'delete') {
    const gone = reports.removeMany(found.allReports.map((report) => report.id));
    if (!gone.length) return { error: 'Someone deleted them already.', status: 409 };
    return { undo: remember(crypto.randomBytes(9).toString('hex'), { changes: [], reports: gone, given: null }), done: gone.length, missed: found.asked - gone.length };
  }
  if (action !== 'dismiss' && action !== 'uphold') return { error: 'Unknown action.', status: 400 };
  const done = found.flags.length + found.reports.length;
  if (!done) return { error: 'Someone decided these already.', status: 409 };
  return { undo: settle(found, action, oneLine(body.reason, 100), by, null), done, missed: found.asked - done };
}

function undo(token) {
  const item = undos.get(String(token));
  if (!item || Date.now() - item.at > KEEP) return { error: 'Too late to undo.', status: 410 };
  undos.delete(String(token));
  if (item.changes.length || item.given) moderation.putBack(item.changes, item.given);
  if (item.reports.length) reports.putBack(item.reports);
  return { ok: true };
}

function message(body) {
  if (!accounts.byUserId(body.userId)) return { error: 'No such player.', status: 404 };
  const result = messages.sendFromServer(body.userId, body.subject, body.text);
  return result.error ? result : { ok: true };
}

// The call after /api/manage/inbox/ -> the answer, or null when there is no such call.
function call(name, body, by) {
  const calls = { decide: () => decide(body, by), many: () => many(body, by), undo: () => undo(body.undo), message: () => message(body) };
  return Object.prototype.hasOwnProperty.call(calls, name) ? calls[name]() : null;
}

module.exports = { call };
