'use strict';

// 2-step verification: after the password, a sign-in also needs one of
//   - a 6-digit code from an authenticator app (Authy, Google Authenticator...:
//     RFC 6238, SHA-1, 30 seconds)
//   - a yes from a linked Discord or Roblox account (lib/links.js)
//   - a backup code (10 are given, each works once)
// Kept on the account in data/accounts.json:
//   twoStep: { totp: { secret (encrypted), step (last one used), at } | null,
//              discord: bool, roblox: bool, backup: [sha256] }
//
// Signing in: accounts.login answers { status: 401, twoStep: true, challenge,
// methods } and the sign-in goes on with that challenge here, in memory for
// ten minutes. Sign-in forms that know nothing of this (Studio, the phone and
// Xbox apps, older launchers) can send the code right behind the password.

const crypto = require('crypto');

const STEP_SECONDS = 30;
const CHALLENGE_MS = 10 * 60 * 1000;
const MAX_TRIES = 5;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BACKUP_COUNT = 10;
// No letters or digits that look like each other.
const BACKUP_LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// --- codes ----------------------------------------------------------------------------------

function toBase32(bytes) {
  let bits = '';
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0');
  return (bits.match(/.{1,5}/g) || []).map((five) => BASE32[parseInt(five.padEnd(5, '0'), 2)]).join('');
}

function fromBase32(text) {
  let bits = '';
  for (const letter of String(text).toUpperCase().replace(/[^A-Z2-7]/g, '')) bits += BASE32.indexOf(letter).toString(2).padStart(5, '0');
  return Buffer.from((bits.match(/.{8}/g) || []).map((eight) => parseInt(eight, 2)));
}

function codeAt(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = crypto.createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const offset = hash[19] & 15;
  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
}

// The step a code is right for (a step early or late counts: clocks differ),
// if it is newer than the last one used; else null.
function stepOf(secret, code, lastStep = 0) {
  const digits = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(digits)) return null;
  const current = Math.floor(Date.now() / 1000 / STEP_SECONDS);
  for (const step of [current, current - 1, current + 1]) {
    if (step > lastStep && same(codeAt(secret, step), digits)) return step;
  }
  return null;
}

const newSecret = () => toBase32(crypto.randomBytes(20));

function uri(name, secret) {
  return `otpauth://totp/rbx2017:${encodeURIComponent(name)}?secret=${secret}&issuer=rbx2017`;
}

// Secrets are encrypted with the server's own secret, so accounts.json alone
// (a backup, say) gives nobody working codes.
const keyOf = (serverSecret) => crypto.createHash('sha256').update('two-step').update(serverSecret).digest();

function seal(secret, serverSecret) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyOf(serverSecret), iv);
  const body = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

function open(sealed, serverSecret) {
  try {
    const bytes = Buffer.from(String(sealed), 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyOf(serverSecret), bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
  } catch (error) {
    return null; // another server's file: backup codes still work
  }
}

function newBackupCodes() {
  const code = () => Array.from({ length: 10 }, () => BACKUP_LETTERS[crypto.randomInt(BACKUP_LETTERS.length)]).join('').replace(/^.{5}/, '$&-');
  const codes = Array.from({ length: BACKUP_COUNT }, code);
  return { codes, hashes: codes.map((text) => sha256(text.replace('-', ''))) };
}

const backupHash = (code) => sha256(String(code || '').toLowerCase().replace(/[^a-z0-9]/g, ''));

// --- what an account needs --------------------------------------------------------------------

function methodsOf(account) {
  const two = account.twoStep;
  if (!two) return [];
  const links = account.links || {};
  const methods = [];
  if (two.totp) methods.push('totp');
  if (two.discord && links.discord) methods.push('discord');
  if (two.roblox && links.roblox) methods.push('roblox');
  if (methods.length && Array.isArray(two.backup) && two.backup.length) methods.push('backup');
  return methods;
}

// Checks a code from an app or a backup code, and uses it up on the account
// (the caller saves). method: 'totp', 'backup' or null (either).
function useCode(account, code, method, serverSecret) {
  const two = account.twoStep;
  if (!two || !code) return false;
  if (two.totp && method !== 'backup') {
    const secret = open(two.totp.secret, serverSecret);
    const step = secret ? stepOf(secret, code, two.totp.step || 0) : null;
    if (step !== null) {
      two.totp.step = step;
      return true;
    }
  }
  if (method !== 'totp' && Array.isArray(two.backup)) {
    const index = two.backup.indexOf(backupHash(code));
    if (index !== -1) {
      two.backup.splice(index, 1);
      return true;
    }
  }
  return false;
}

// "password123456" or "password abcde-fghjk" -> [password, code] pairs to try.
function splitPassword(text) {
  const pairs = [];
  const digits = /^([\s\S]+?)\s?(\d{3}\s?\d{3})$/.exec(text);
  if (digits) pairs.push([digits[1], digits[2]]);
  const backup = /^([\s\S]+?)\s?([a-z0-9]{5}-[a-z0-9]{5})$/i.exec(text);
  if (backup) pairs.push([backup[1], backup[2]]);
  return pairs;
}

// --- sign-ins half done ------------------------------------------------------------------------

const challenges = new Map(); // id -> { userId, expires, tries, approved }

function prune() {
  const now = Date.now();
  for (const [id, entry] of challenges) if (entry.expires < now) challenges.delete(id);
}

function startChallenge(userId) {
  prune();
  const id = crypto.randomBytes(16).toString('hex');
  challenges.set(id, { userId: Number(userId), expires: Date.now() + CHALLENGE_MS, tries: 0, approved: false });
  return id;
}

function challenge(id) {
  prune();
  return /^[0-9a-f]{32}$/.test(String(id || '')) ? challenges.get(String(id)) || null : null;
}

// Counts a wrong code; the challenge ends after a few.
function wrong(id) {
  const entry = challenge(id);
  if (entry && ++entry.tries >= MAX_TRIES) challenges.delete(String(id));
  return challenges.has(String(id));
}

const finish = (id) => challenges.delete(String(id));

module.exports = {
  newSecret, uri, stepOf, codeAt, seal, open, newBackupCodes, methodsOf, useCode, splitPassword,
  startChallenge, challenge, wrong, finish,
};
