'use strict';

// The chat around a caught message, so whoever decides about it on /manage
// sees what it was said to. The last lines of each game server stay in memory
// for five minutes, as the other players read them (censored). When a line is
// caught, the eight before it and the four of the next minute go with the flag
// (lib/moderation.js keepLines), until it is decided or a week old. Only what
// was said to everybody is kept: the game server tells which lines were
// (lib/chatwatch.js). Whispers, team chat and commands never are.

const moderation = require('./moderation');

const KEEP = 5 * 60 * 1000;
const BEFORE = 8;
const AFTER = 4;
const AFTER_MS = 60 * 1000;

const rooms = new Map(); // game server id -> { lines: [{ at, userId, text }], open: [{ id, own, lines, after, until }] }

function sweep() {
  const oldest = Date.now() - KEEP;
  for (const [id, room] of rooms) {
    room.lines = room.lines.filter((line) => Date.parse(line.at) > oldest);
    room.open = room.open.filter((flag) => flag.until > Date.now());
    if (!room.lines.length && !room.open.length) rooms.delete(id);
  }
}
setInterval(() => { sweep(); moderation.dropOldLines(); }, 60 * 1000).unref();

function roomOf(game) {
  sweep();
  if (!rooms.has(game.id)) rooms.set(game.id, { lines: [], open: [] });
  return rooms.get(game.id);
}

const short = (text) => text.replace(/\s+/g, ' ').trim().slice(0, 200);
// The caught line itself comes as a public one too, before or after it was caught.
const isOwn = (flag, line) => line.userId === flag.own.userId && line.text === flag.own.text;

// What a player said in a game server, to whomever (routes.js gameChat).
// game: { id, placeId }. -> the text others see.
function said(game, userId, text) {
  let caught = null;
  const shown = moderation.say(userId, text, { source: 'game', placeId: game.placeId, caught: (flag) => { caught = flag; } });
  if (caught && !caught.lines) {
    const room = roomOf(game);
    const flag = { id: caught.id, own: { userId, text: short(shown) }, lines: [], after: 0, until: Date.now() + AFTER_MS };
    flag.lines = room.lines.filter((line) => !isOwn(flag, line)).slice(-BEFORE);
    room.open.push(flag);
    moderation.keepLines(flag.id, flag.lines);
  }
  return shown;
}

// A line everybody in the game server could read.
function heard(game, userId, text) {
  if (/^\s*[/%]/.test(text)) return; // a command: "/w name", "/t", "% " for the team
  const room = roomOf(game);
  const line = { at: new Date().toISOString(), userId, text: short(moderation.clean(text)) };
  for (const flag of room.open) {
    if (flag.after >= AFTER || isOwn(flag, line)) continue;
    flag.after += 1;
    flag.lines.push(Object.assign({ after: true }, line));
    moderation.keepLines(flag.id, flag.lines);
  }
  room.lines = [...room.lines, line].slice(-BEFORE - 1);
}

module.exports = { said, heard };
