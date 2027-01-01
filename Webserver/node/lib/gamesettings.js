'use strict';

// The game settings a player keeps with their account: the website and every
// player program show and change the same ones (account/game in lib/accountapi.js).
// A value that is missing is the program's own setting. Kept in
// data/game-settings.json: { "<userId>": { game: {...}, revision } }.

const path = require('path');
const core = require('./core');

const FILE = path.join(core.rootPath('Webserver', 'node', 'data'), 'game-settings.json');
const CHOICES = {
  level: ['off', 'low', 'medium', 'high', 'rays'],
  rate: [0, 60, 120, 144, 240],
  scale: [100, 75, 50],
  dlss: ['off', '4', '4.5'],
  cacheGB: ['auto', 1, 2, 5, 10, 'none'],
  sendLogs: [true, false],
};

let data = null;
function load() {
  if (data === null) {
    const read = core.readJsonFile(FILE);
    data = read && typeof read === 'object' && !Array.isArray(read) ? read : {};
  }
  return data;
}

function of(userId) {
  const mine = load()[String(Number(userId))];
  return mine ? { game: Object.assign({}, mine.game), revision: mine.revision } : { game: {}, revision: 0 };
}

// changes: { name: value }, null for the program's own setting again.
// -> what of() gives, or { error }.
function change(userId, changes) {
  const now = of(userId);
  const before = JSON.stringify(now.game);
  for (const [name, value] of Object.entries(changes && typeof changes === 'object' ? changes : {})) {
    if (value === null && (CHOICES[name] || name === 'strength')) delete now.game[name];
    else if (name === 'strength' && typeof value === 'number' && value >= 0 && value <= 1) now.game.strength = Math.round(value * 100) / 100;
    else if (CHOICES[name] && CHOICES[name].includes(value)) now.game[name] = value;
    else return { error: 'There is no such setting.', status: 400 };
  }
  if (JSON.stringify(now.game) === before) return of(userId);
  load()[String(Number(userId))] = { game: now.game, revision: now.revision + 1 };
  if (!core.writeFileAtomic(FILE, JSON.stringify(data))) return { error: 'Could not save that. Try again.', status: 500 };
  return of(userId);
}

// A deleted account (lib/accounts.js remove).
function forget(userId) {
  if (!load()[String(Number(userId))]) return;
  delete data[String(Number(userId))];
  core.writeFileAtomic(FILE, JSON.stringify(data));
}

module.exports = { of, change, forget };
