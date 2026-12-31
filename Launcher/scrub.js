'use strict';

// Takes personal things out of a log before it is sent (logsender.js): the
// name of the Windows or Linux user and of the PC, e-mail addresses, IP
// addresses, and everything that lets somebody in: tickets, tokens, cookies,
// passwords, access keys, share codes. Better one harmless word too many than
// one of those left in.
//
//   const scrub = require('./scrub')({ names: ['jane', 'JANES-PC'], home: 'D:\\People\\jane' });
//   scrub(text) -> text

// Words whose value is a secret, as name=value, "name":"value" or name: value.
const SECRET = '[a-z0-9_.-]*(?:ticket|token|cookie|passw(?:or)?d|passphrase|secret|signature|roblosecurity|authorization|credential|api[_-]?key|access[_-]?(?:key|code)|private[_-]?key|host[_-]?key|join[_-]?key|link[_-]?code|private[_-]?server[_-]?(?:id|link[_-]?code)|launch[_-]?data|session[_-]?id|invite[_-]?code|share[_-]?code|webhook)[a-z0-9_]*';
// Short names that only count in an address: ?t=..., &sig=..., &code=...
const SHORT = 'sig|sign|t|k|key|code|c|invite|share|pass|pw|auth|session|sid';
// How = & " and : look in an address inside another address.
const EQUALS = '(?:=|%3D|%253D)';
const NOT_END = '(?:(?!%26|%2526|%22)[^&\\s"\'<>\\\\,;)}\\]])';

const RULES = [
  // Roblox's own cookie warns about itself.
  [/_\|WARNING:-DO-NOT-SHARE[^\s"';]*/gi, '<removed>'],
  [/^(.*?\b(?:set-)?cookie\s*:).*$/gim, '$1 <removed>'],
  [/\b(authorization\s*[:=]\s*"?)(?:(?:bearer|basic)\s+)?[^\s"',;]+/gi, '$1<removed>'],
  [/\b(bearer|basic)\s+[A-Za-z0-9+/_.=-]{12,}/gi, '$1 <removed>'],
  [new RegExp(`(\\b${SECRET}${EQUALS})${NOT_END}+`, 'gi'), '$1<removed>'],
  [new RegExp(`((?:[?&]|%3F|%26|%253F|%2526)(?:${SHORT})${EQUALS})${NOT_END}+`, 'gi'), '$1<removed>'],
  [new RegExp(`((?:\\\\?["'])${SECRET}\\\\?["']\\s*:\\s*\\\\?["'])[^"'\\\\]*`, 'gi'), '$1<removed>'],
  [new RegExp(`(\\b${SECRET}\\s*(?::|=)\\s*)(?!<removed>|["'\\\\])[^\\s"',;&)}\\]]{4,}`, 'gi'), '$1<removed>'],
  [/(\bapi\/webhooks\/)[^\s"'<>]+/gi, '$1<removed>'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g, '<removed>'],
  // Long random letters are keys, whatever stands before them.
  [/(?<![A-Za-z0-9])[0-9a-f]{32,}(?![A-Za-z0-9])/gi, '<key>'],
  [/(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{40,}(?![A-Za-z0-9_-])/g, '<key>'],
  // Folders of people, also inside addresses (C%3A%5CUsers%5Cjane%5C...).
  [/((?:\\{1,4}|\/)(?:Users|Documents and Settings)(?:\\{1,4}|\/))(?!Public\b|Default\b)[^\\/:*?"<>|\r\n]+/gi, '$1<user>'],
  [/((?:%5C|%2F|%255C|%252F)Users(?:%5C|%2F|%255C|%252F))(?:(?!%5C|%2F|%255C|%252F)[^&\s"'\\/<>])+/gi, '$1<user>'],
  [/((?:^|[^A-Za-z0-9])\/home\/)[^/\s"':]+/gim, '$1<user>'],
  // Addresses of people and machines.
  [/[A-Za-z0-9._%+-]+(?:@|%40)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, '<e-mail>'],
  [/(?<![\d.])(\d{1,3}(?:[.-]\d{1,3}){3})(?=\.(?:sslip|nip)\.io)/g, '<address>'],
  [/(?<![\d.])(?!(?:127\.0\.0\.\d{1,3}|0\.0\.0\.0)(?!\d))(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.]*\d)/g, '<address>'],
  [/(?<![0-9a-f:.])(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}(?![0-9a-f:-])/gi, '<address>'],
  [/(?<![0-9a-z:.])(?!::1(?![0-9a-f:]))(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){2,6}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?|(?:[0-9a-f]{1,4}:){1,6}(?::[0-9a-f]{1,4}){1,6}|fe80::?[0-9a-f:]+|::(?:ffff:)?(?=[0-9a-f:]*\d)[0-9a-f:]+)(?![0-9a-z:])/gi, '<address>'],
];

const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

module.exports = function scrubber({ names = [], home = '' } = {}) {
  const own = [];
  // A home folder that is not under \Users.
  if (home && home.length > 4) {
    const parts = home.split(/[\\/]+/).filter(Boolean).map(literal);
    own.push([new RegExp(parts.join('(?:\\\\{1,4}|/|%5C|%2F)').replace(/^([A-Za-z]):/, '$1(?::|%3A)'), 'gi'), '<home>']);
  }
  for (const name of new Set(names.map((one) => String(one || '').trim()).filter((one) => one.length >= 3))) {
    own.push([new RegExp(`(?<![A-Za-z0-9])${literal(name)}(?![A-Za-z0-9])`, 'gi'), '<user>']);
    const encoded = encodeURIComponent(name);
    if (encoded !== name) own.push([new RegExp(literal(encoded), 'gi'), '<user>']);
  }
  return (text) => [...RULES, ...own].reduce((now, [find, put]) => now.replace(find, put), String(text));
};
