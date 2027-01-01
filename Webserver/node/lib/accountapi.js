'use strict';

// Account settings and moderation for the launcher and the website (under
// /api/launcher/, from lib/launcherapi.js):
//
//   POST login/verify    {challenge, method: "totp"|"backup", code} -> {token, account}
//   POST login/external  {challenge, provider} -> {url}: the page that approves the sign-in
//   POST login/poll      {challenge} -> 202 {waiting: true} | {token, account}
//   GET  account/security                 2-step verification, linked accounts, the price of a new name
//     (below, code: needed once 2-step verification is on; 403 {needCode: true} without a right one)
//   POST account/2fa/start {password, code}  -> {secret, uri, qr: "<svg>"}
//   POST account/2fa/enable {code}        -> {ok, backupCodes}
//   POST account/2fa/disable {password, code}
//   POST account/2fa/backup {password, code} -> {backupCodes}
//   POST account/2fa/provider {provider, on, password, code} -> account/security (backupCodes the first time)
//   POST account/link    {provider, password, username?, code}
//        -> {url} (their sign-in page), or for Roblox without one {phrase, username, profileUrl}
//   POST account/link/check               Roblox: the phrase is in the profile -> account/security
//   POST account/unlink  {provider, password, code}
//   POST account/username {name, password} -> {account, balance}
//   GET  account/settings                 {privacy, notices, language} (lib/accountsettings.js)
//   POST account/settings {what changes}  -> the same
//   GET  account/game                     {game, revision} (lib/gamesettings.js)
//   POST account/game {what changes}      -> the same
//   POST moderation/acknowledge           a warning or a ban that ran out, read
//   POST moderation/appeal {id, text}
//
// And, in a browser: /api/link/<provider>/callback (lib/links.js).

const accounts = require('./accounts');
const accountsettings = require('./accountsettings');
const gamesettings = require('./gamesettings');
const links = require('./links');
const moderation = require('./moderation');
const qr = require('./qr');
const robux = require('./robux');

const NAME_PRICE = 500;
const FORM_LIMIT = 8 * 1024;

module.exports = function accountApi({ send, sendJson, jsonBody }) {
  const fail = (ctx, result) => sendJson(ctx, result.status || 400, Object.assign({ error: result.error }, result.needCode ? { needCode: true } : {}));

  function security(userId, extra = {}) {
    const found = accounts.security(userId);
    return Object.assign({
      twoStep: found.twoStep, links: found.links, providers: links.providers(),
      username: { price: NAME_PRICE, balance: robux.balance(userId), previous: found.previousNames },
    }, extra);
  }

  function handles(action) {
    return /^(?:login\/|account\/(?!password$)|moderation\/)/.test(action);
  }

  async function signInRoute(ctx, action) {
    const body = await jsonBody(ctx);
    if (action === 'login/verify') {
      const result = accounts.verifyLogin(body.challenge, body.method, body.code, ctx.remote);
      return result.error ? fail(ctx, result) : sendJson(ctx, 200, result);
    }
    if (action === 'login/external') {
      if (!links.NAMES[body.provider]) return sendJson(ctx, 400, { error: 'Discord or Roblox?' });
      const result = links.startApproval(body.provider, body.challenge);
      return result.error ? fail(ctx, result) : sendJson(ctx, 200, result);
    }
    if (action === 'login/poll') {
      const result = links.poll(body.challenge);
      if (result.error) return fail(ctx, result);
      return sendJson(ctx, result.waiting ? 202 : 200, result);
    }
    return sendJson(ctx, 404, { error: 'unknown sign-in request' });
  }

  async function route(ctx, who, action, method) {
    if (action === 'account/security' && method === 'GET') {
      return who ? sendJson(ctx, 200, security(who.userId)) : sendJson(ctx, 401, { error: 'Sign in first.' });
    }
    if (action === 'account/settings' && method === 'GET') {
      return who ? sendJson(ctx, 200, accountsettings.of(who.userId)) : sendJson(ctx, 401, { error: 'Sign in first.' });
    }
    if (action === 'account/game' && method === 'GET') {
      return who ? sendJson(ctx, 200, gamesettings.of(who.userId)) : sendJson(ctx, 401, { error: 'Sign in first.' });
    }
    if (method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
    // A form from another site can't send JSON, even with a session cookie.
    if (!/application\/json/i.test(String(ctx.req.headers['content-type'] || ''))) return sendJson(ctx, 415, { error: 'Send JSON.' });
    if (action.startsWith('login/')) return signInRoute(ctx, action);
    if (!who) return sendJson(ctx, 401, { error: 'Sign in first.' });
    const body = await jsonBody(ctx);
    const me = who.userId;
    const provider = links.NAMES[body.provider] ? body.provider : null;
    const badPassword = () => accounts.passwordProblem(me, body.password, ctx.remote);
    const badProof = () => badPassword() || accounts.codeProblem(me, body.code);

    if (action === 'account/settings') return sendJson(ctx, 200, accountsettings.change(me, body));
    if (action === 'account/game') {
      const result = gamesettings.change(me, body);
      return result.error ? fail(ctx, result) : sendJson(ctx, 200, result);
    }
    if (action === 'moderation/acknowledge') return sendJson(ctx, 200, { moderation: moderation.acknowledge(me) });
    if (action === 'moderation/appeal') {
      const result = moderation.appeal(me, body.id, body.text);
      return result.error ? fail(ctx, result) : sendJson(ctx, 200, result);
    }
    if (action === 'account/2fa/start') {
      const problem = badProof();
      if (problem) return fail(ctx, problem);
      const made = accounts.startTotp(me);
      return sendJson(ctx, 200, Object.assign(made, { qr: qr.svg(made.uri) }));
    }
    if (action === 'account/2fa/enable') {
      const result = accounts.enableTotp(me, body.code);
      return result.error ? fail(ctx, result) : sendJson(ctx, 200, result);
    }
    if (action === 'account/2fa/disable') {
      const problem = badPassword();
      if (problem) return fail(ctx, problem);
      const result = accounts.disableTotp(me, body.code);
      return result.error ? fail(ctx, result) : sendJson(ctx, 200, result);
    }
    if (action === 'account/2fa/backup') {
      const problem = badProof();
      if (problem) return fail(ctx, problem);
      const result = accounts.newBackupCodes(me);
      return result.error ? fail(ctx, result) : sendJson(ctx, 200, result);
    }
    if (action === 'account/2fa/provider') {
      if (!provider) return sendJson(ctx, 400, { error: 'Discord or Roblox?' });
      if (body.on && !links.providers()[provider]) return sendJson(ctx, 503, { error: `${links.NAMES[provider]} sign-in is not set up on this server.` });
      const problem = badProof();
      if (problem) return fail(ctx, problem);
      const result = accounts.setProviderStep(me, provider, Boolean(body.on));
      return result.error ? fail(ctx, result) : sendJson(ctx, 200, security(me, result.backupCodes ? { backupCodes: result.backupCodes } : {}));
    }
    if (action === 'account/link') {
      if (!provider) return sendJson(ctx, 400, { error: 'Discord or Roblox?' });
      const problem = accounts.stepOn(me, provider) ? badProof() : badPassword();
      if (problem) return fail(ctx, problem);
      const phrase = provider === 'roblox' && !links.providers().roblox;
      const result = phrase ? await links.startPhrase(me, body.username) : links.startLink(provider, me);
      return result.error ? fail(ctx, result) : sendJson(ctx, 200, result);
    }
    if (action === 'account/link/check') {
      const result = await links.checkPhrase(me);
      return result.error ? fail(ctx, result) : sendJson(ctx, 200, security(me));
    }
    if (action === 'account/unlink') {
      if (!provider) return sendJson(ctx, 400, { error: 'Discord or Roblox?' });
      const problem = accounts.stepOn(me, provider) ? badProof() : badPassword();
      if (problem) return fail(ctx, problem);
      const result = accounts.setLink(me, provider, null);
      return result.error ? fail(ctx, result) : sendJson(ctx, 200, security(me));
    }
    if (action === 'account/username') {
      const name = String(body.name || '').trim();
      const problem = badPassword() || accounts.nameProblem(me, name);
      if (problem) return fail(ctx, problem);
      const paid = robux.charge(me, NAME_PRICE, `New username: ${name}`);
      if (!paid.ok) return sendJson(ctx, 402, { error: `A new username costs R$ ${NAME_PRICE}. You have R$ ${paid.balance}.` });
      let result;
      try { result = accounts.rename(me, name); } catch (error) { result = { status: 500, error: 'Could not save the new name.' }; }
      if (result.error) {
        robux.credit(me, NAME_PRICE, 'Refund: username');
        return fail(ctx, result);
      }
      return sendJson(ctx, 200, { account: result.account, balance: robux.balance(me) });
    }
    return sendJson(ctx, 404, { error: 'unknown account request' });
  }

  async function callback(ctx, match) {
    const fields = ctx.method === 'POST' ? Object.fromEntries(new URLSearchParams((await ctx.body(FORM_LIMIT)).toString('utf8'))) : ctx.query;
    const result = await links.callback(match[1].toLowerCase(), ctx.method, fields);
    send(ctx, result.status, {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
    }, result.html);
  }

  return { handles, route, routes: [[/^api\/link\/(discord|roblox)\/callback\/?$/i, callback]] };
};
