'use strict';

// The Radon Android app: the 2017 Roblox app (2.299), rebuilt by
// tools/build-android-apk.py to use this server. Its names, all this server
// through the VPS (tools/vps/setup-vps.sh --android):
//   m.<domain>    its pages (the Home and Games tabs are web pages) and the
//                 game engine's base address (join.php, assets)
//   api.<domain>  its API calls
//   assetgame.<domain>, clientsettings.api.<domain>, ephemeralcounters.api.<domain>
//                 the game engine's own: PlaceLauncher, its settings, counters
// This answers what only the app asks, its pages, and its game joins.
//
//   const mobile = require('./mobile')({ send, sendUtf8, sendJson, launcher });
//   mobile.routes             the app's API calls (any host)
//   mobile.pageRoutes         its pages, tried first for the m. host
//   mobile.isMobile(ctx)      the request came to m.<domain>
//   mobile.baseUrl(ctx)       "https://m.<domain>/" (join scripts)
//   mobile.directBase(ctx)    "<scheme>://m.<domain>/" on the request's own scheme
//                             (the PC client set up for these names)
//   await mobile.placeLauncher(ctx)
//   mobile.notHerePage(ctx)   any other page the app opens

const net = require('net');
const core = require('./core');
const accounts = require('./accounts');
const publicnet = require('./publicnet');
const robux = require('./robux');
const look = require('./mobilelook');
const languages = require('./languages');
const accountSettings = require('./accountsettings');

// The app's settings (com.roblox.client.b): Roblox's analytics, reporting
// and ads off. Realtime (SignalR) is on: the Chat tab loads nothing until it
// is connected (lib/mobilechat.js; SignalRUrl is added per host below).
const APP_SETTINGS = {
  EnableRbxAnalytics: false,
  EnableRbxReportingManager: false,
  InfluxThrottleRate: 0,
  EnablePrerollAds: false,
  EnableVideoAdPreCache: false,
  EnableSignalR: true,
  EnableNativeSignalRv3: false,
  // lib/chat.js MAX_MEMBERS, less yourself.
  NumParticipantsInGroupChat: 9,
  NativeSignalRPercentageRollout: 0,
  EnableNotificationStream: false,
  // Its game engine's crash dumps come here (Error/Dmp.ashx, kept in logs/captures).
  EnableBreakpadUploadCrashDump: true,
  AppRatingsEnabled: false,
};

// Its game engine's own switches (Setting/QuietGet/AndroidAppSettings, on top
// of the PC client's ClientAppSettings, lib/routes.js).
const ENGINE_SETTINGS = {
  // The avatar editor saves nothing until all you wear has loaded. Without it,
  // opening the editor saved the avatar without the items still on their way.
  FFlagAvatarEditorWaitsForInitialLoad: true,
};

// A route handler's answer meaning "not mine, try the next route" (server.js).
const NEXT = Symbol('next route');


module.exports = function mobileApi({ send, sendUtf8, sendJson, launcher, sessionCookie }) {
  function hostOf(ctx) {
    return String(ctx.req.headers['x-forwarded-host'] || ctx.publicHost || ctx.req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
  }

  // m.<domain>, and assetgame.<domain>, where the game engine asks for a
  // server (Game/PlaceLauncher.ashx), and www.m.<domain>, where the avatar
  // editor opens item pages. Never the PC client's localhost. names.
  const MOBILE_HOST = /^(?:(?:www\.)?m|assetgame)\.((?!localhost$)[a-z0-9-]+(?:\.[a-z0-9-]+)+)$/;
  const isMobile = (ctx) => MOBILE_HOST.test(hostOf(ctx));
  const baseUrl = (ctx) => {
    const match = MOBILE_HOST.exec(hostOf(ctx));
    return `https://m.${match ? match[1] : hostOf(ctx)}/`;
  };
  // The same base on the scheme the request came in on: the PC game client
  // set up for these names (tools/patch-0300-client.py --domain) may use
  // plain HTTP (the VPS serves both; its Caddy says which in
  // X-Forwarded-Proto), and its join script must keep that scheme.
  const directBase = (ctx) => {
    const match = MOBILE_HOST.exec(hostOf(ctx));
    const forwarded = ctx.publicHost ? String(ctx.req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() : '';
    const scheme = forwarded === 'http' || forwarded === 'https' ? forwarded : (ctx.req.socket.encrypted ? 'https' : 'http');
    return `${scheme}://m.${match ? match[1] : hostOf(ctx)}/`;
  };
  const json = (value) => (ctx) => sendJson(ctx, 200, value);
  // https://m.<domain>/ from any of the app's names (api., chat., m. ...): the
  // app reads its settings from api.<domain>.
  const APP_PREFIX = /^(?:clientsettings\.api|ephemeralcounters\.api|api|chat|www\.m|avatar\.m|inventory\.m|m|assetgame)\.(?=[a-z0-9-]+\.)/;
  const appBase = (ctx) => `https://m.${hostOf(ctx).replace(APP_PREFIX, '')}/`;

  // When a game starts, the app hands the game engine its cookies for the
  // domain (RobloxSettings.updateNativeSettings). A guest has none, and the
  // engine crashes on the missing value, so every app gets this one (signing
  // out removes only .ROBLOSECURITY). Sent with its settings and its pages.
  const APP_COOKIE = 'rbxapp';
  function keepAppCookie(ctx) {
    if (/(?:^|;\s*)rbxapp=/.test(String(ctx.req.headers.cookie || ''))) return;
    const host = hostOf(ctx);
    if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) || /^[\d.]+$/.test(host) || /(?:^|\.)localhost$/.test(host)) return;
    ctx.res.setHeader('Set-Cookie', `${APP_COOKIE}=1; Path=/; Max-Age=315360000; Domain=.${host.split('.').slice(-2).join('.')}`);
  }

  function appSettings(ctx) {
    keepAppCookie(ctx);
    sendJson(ctx, 200, Object.assign({}, APP_SETTINGS, { SignalRUrl: `${appBase(ctx)}notifications` }));
  }

  // --- the app's API calls --------------------------------------------------------------

  function accountInfo(ctx) {
    const who = accounts.fromRequest(ctx.req);
    if (!who) return sendJson(ctx, 401, { errors: [{ code: 0, message: 'Authorization has been denied for this request.' }] });
    // AgeBracket 0: 13 or over (1 shows "<13" and locks chat).
    sendJson(ctx, 200, { UserId: who.userId, Username: who.name, AgeBracket: 0, Email: { Value: '', IsVerified: true }, RobuxBalance: robux.balance(who.userId) });
  }

  function balance(ctx) {
    const who = accounts.fromRequest(ctx.req);
    if (!who) return sendJson(ctx, 401, { errors: [{ code: 0, message: 'Authorization has been denied for this request.' }] });
    // Opening the app counts as visiting: the daily R$, once a day.
    robux.checkIn(who.userId);
    sendJson(ctx, 200, { robux: robux.balance(who.userId), tickets: 0 });
  }

  // Its analytics beacon (ecsv2 pe.png, sent to m. by the APK): nothing kept.
  function beacon(ctx) {
    send(ctx, 200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }, Buffer.alloc(0));
  }

  // --- signing up -------------------------------------------------------------------------
  // The app's Sign Up screen checks the name and password while they are typed
  // (signup/is-*-valid: IsValid, and an ErrorMessage the app shows; "already in
  // use" in it means taken), then posts the account to signup/v1 and carries on
  // signed in with the session cookie from that answer. Same rules as the
  // launcher's sign-up (lib/accounts.js).
  const queryText = (ctx, name) => String(ctx.query[name] || '');

  function nameProblem(name) {
    if (!accounts.NAME_RE.test(name)) return 'Usernames are 3 to 20 letters, numbers or underscores.';
    if (accounts.byName(name)) return 'This username is already in use.';
    return '';
  }

  function passwordProblem(name, password) {
    if (password.length < accounts.MIN_PASSWORD) return `Passwords are at least ${accounts.MIN_PASSWORD} characters.`;
    if (name && password.toLowerCase() === name.toLowerCase()) return "Your password can't be your username.";
    return '';
  }

  function usernameValid(ctx) {
    const problem = nameProblem(queryText(ctx, 'username').trim());
    sendJson(ctx, 200, { IsValid: !problem, ErrorMessage: problem });
  }

  function passwordValid(ctx) {
    const problem = passwordProblem(queryText(ctx, 'username').trim(), queryText(ctx, 'password'));
    sendJson(ctx, 200, { IsValid: !problem, ErrorMessage: problem });
  }

  // Sent as JSON or as a form: username, password, gender, birthday (and
  // perhaps email and deviceHandle, not kept). 200 { userId }, or 403 with the
  // app's reasons (UsernameTaken, UsernameInvalid, PasswordInvalid), or 429.
  async function signUp(ctx) {
    if (ctx.method !== 'POST') return sendJson(ctx, 405, { reasons: [] });
    const text = (await ctx.body(16 * 1024)).toString('utf8');
    let fields = {};
    if (/json/i.test(String(ctx.req.headers['content-type'] || ''))) {
      try { fields = JSON.parse(text || '{}') || {}; } catch (error) { fields = {}; }
    } else {
      fields = Object.fromEntries(new URLSearchParams(text));
    }
    const name = String(fields.username || '').trim();
    const password = String(fields.password || '');
    const reasons = [];
    const badName = nameProblem(name);
    if (badName) reasons.push(/in use/.test(badName) ? 'UsernameTaken' : 'UsernameInvalid');
    if (passwordProblem(name, password)) reasons.push('PasswordInvalid');
    if (reasons.length) return sendJson(ctx, 403, { reasons });
    const result = accounts.login(name, password, ctx.remote, 'signup');
    if (result.status === 429) return sendJson(ctx, 429, { reasons: [] });
    if (result.error) return sendJson(ctx, 403, { reasons: [result.status === 409 ? 'UsernameTaken' : 'UsernameInvalid'] });
    sendUtf8(ctx, 200, {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'Set-Cookie': sessionCookie(ctx, result.token, 30 * 24 * 3600),
    }, JSON.stringify({ userId: result.account.userId }));
  }

  // --- joining a game -----------------------------------------------------------------------

  // Game/PlaceLauncher.ashx from the app's game engine, and teleports
  // (TeleportService) of the PC client set up for the public names, which ask
  // assetgame.<domain>. The player is the signed-in account (its cookie),
  // else the player the play cookie names (launcher.clientJoin), else a
  // guest. There is no local relay (as for the PC launcher's 2017 games): the
  // engine connects straight to the game server's public address (the VPS
  // forwards the game ports).
  async function placeLauncher(ctx) {
    const q = ctx.queryLower;
    let cookie = null;
    const reply = (fields) => send(ctx, 200, Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, cookie ? { 'Set-Cookie': cookie } : {}),
      core.phpJson(Object.assign({ jobId: '', status: 4, joinScriptUrl: null, authenticationUrl: null, authenticationTicket: null, message: null }, fields)));
    const request = String(q.request || '').toLowerCase();
    // To a reserved server: always a teleport, though it comes without isTeleport.
    const accessCode = request === 'requestprivategame' ? String(q.accesscode || '') : null;
    const body = request === 'requestgamejob' && q.gameid ? { gameId: String(q.gameid) } : { placeId: q.placeid };
    const teleport = accessCode !== null || String(q.isteleport || '').toLowerCase() === 'true';
    const result = launcher.clientJoin(ctx, body, { teleport, accessCode });
    // Status 0: waiting for a server (the engine asks again); 6: full; 4: an error.
    if (result.starting) return reply({ status: 0, message: 'Starting a server…' });
    if (result.error) return reply({ status: result.status === 409 ? 6 : 4, message: result.error });
    const { game, identity } = result;
    cookie = result.cookie;
    const match = /^\[?([^\]\s]+?)\]?:(\d{1,5})$/.exec(publicnet.publicAddress(ctx, String(game.address || '')));
    if (!match) return reply({ jobId: game.id, status: 4, message: 'The game server has no address.' });
    let ip = match[1];
    if (net.isIP(ip) === 0) {
      ip = await publicnet.ipv4Of(match[1]);
      if (!ip) return reply({ jobId: game.id, status: 4, message: `Could not look up ${match[1]}.` });
    }
    // A teleport keeps the scheme it came in on: the PC client's base address
    // is plain http://m.<domain>/ (Windows 7 and 8 have no working TLS).
    const base = teleport ? directBase(ctx) : baseUrl(ctx);
    const placeId = String(game.placeId);
    const userId = String(identity.userId);
    const app = `${base}v1.1/avatar-fetch/?placeId=${encodeURIComponent(placeId)}&userId=${encodeURIComponent(userId)}`;
    const joinUrl = `${base}game/join.php`
      + `?placeid=${encodeURIComponent(placeId)}`
      + `&ip=${encodeURIComponent(ip)}`
      + `&port=${encodeURIComponent(match[2])}`
      + `&id=${encodeURIComponent(userId)}`
      + `&user=${encodeURIComponent(identity.name)}`
      + `&app=${encodeURIComponent(app)}`
      + `&sig=${launcher.joinSignature(userId, identity.name, placeId)}`;
    reply({ jobId: game.id, status: 2, joinScriptUrl: joinUrl, authenticationUrl: `${base}Login/Negotiate.ashx`, authenticationTicket: 'Test' });
  }

  // --- pages ------------------------------------------------------------------------------------

  function page(ctx, title, body) {
    keepAppCookie(ctx);
    const who = accounts.fromRequest(ctx.req);
    const language = languages.pick(who ? accountSettings.of(who.userId).language : '', ctx.req.headers['accept-language']);
    sendUtf8(ctx, 200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }, languages.html(`<!doctype html>
<html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${look.escapeOwn(title)}</title><style>${look.STYLE}</style></head><body><main>${body}</main></body></html>`, language));
  }

  // What the page modules share.
  const FORM_LIMIT = 48 * 1024; // the longest forum post, encoded
  const kit = {
    page, send, launcher, NEXT,
    q: (ctx, name) => String(ctx.queryLower[name.toLowerCase()] ?? ''),
    redirect: (ctx, location) => send(ctx, 303, { Location: location, 'Cache-Control': 'no-store' }, ''),
    wantsHtml: (ctx) => /text\/html/i.test(String(ctx.req.headers.accept || '')),
    form: async (ctx) => new URLSearchParams((await ctx.body(FORM_LIMIT)).toString('utf8')),
    // A form posted from this host's own pages (the cookie is the app's session).
    sameSite: (ctx) => {
      try {
        return new URL(String(ctx.req.headers.origin || ctx.req.headers.referer || '')).hostname.toLowerCase() === hostOf(ctx);
      } catch (error) {
        return false;
      }
    },
    // The website, on the same domain.
    siteUrl: (ctx) => baseUrl(ctx).replace('://m.', '://www.'),
    // Back to a page with the answer to show there (mobilelook.js note).
    backTo: (path, text, ok) => `${path}${path.includes('?') ? '&' : '?'}${ok ? 'ok=1&' : ''}msg=${encodeURIComponent(text)}`,
  };

  // Home and Games (lib/mobilegames.js), the More tab's catalog, inventory and
  // settings pages (lib/mobileshop.js), and the avatar editor's API
  // (lib/mobileavatar.js).
  const gamePages = require('./mobilegames')(kit);
  const shop = require('./mobileshop')(kit);
  const avatarEditor = require('./mobileavatar')({ send, sendJson, launcher });
  // A JSON body (the chat API's), or {} when it isn't one.
  async function mobileJson(ctx) {
    try {
      const data = JSON.parse((await ctx.body(16 * 1024)).toString('utf8') || '{}');
      return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    } catch (error) {
      return {};
    }
  }

  // Friends, profiles, search and Messages pages (lib/mobilesocial.js), and the
  // native Chat tab's API and realtime connection (lib/mobilechat.js).
  const social = require('./mobilesocial')(kit);
  const groupPages = require('./mobilegroups')(kit);
  const economyPages = require('./mobileeconomy')(kit);
  const forumPages = require('./mobileforum')(kit);
  const chatApi = require('./mobilechat')({ sendJson, jsonBody: mobileJson, launcher, baseUrl: appBase });

  // Tabs and links this server has no phone page for (groups, messages,
  // profile...).
  function notHerePage(ctx) {
    page(ctx, 'Not here yet', look.empty('This part isn\'t on the phone yet. Use the launcher on a PC for it.<br><br><a href="/games">Games</a>'));
  }

  return {
    NEXT,
    upgrade: chatApi.upgrade,
    isMobile,
    baseUrl,
    directBase,
    placeLauncher,
    notHerePage,
    routes: [
      [/^setting\/get\/androidappsettings\/?$/i, appSettings],
      [/^setting\/quietget\/androidappsettings\/?$/i, json(ENGINE_SETTINGS)],
      [/^mobileapi\/check-app-version\/?$/i, json({ data: { UpgradeAction: 'None' } })],
      [/^ab\/v1\/(?:get-enrollments|enroll)\/?$/i, json({ data: [] })],
      [/^sponsoredpage\/list-json\/?$/i, json([])],
      [/^users\/account-info\/?$/i, accountInfo],
      [/^my\/balance\/?$/i, balance],
      [/^notifications\/account\/?$/i, json({})],
      [/^v2\/push-notifications\/[a-z-]+\/?$/i, json({ statusMessage: 'Success' })],
      [/^v2\/stream-notifications\/[a-z-]+\/?$/i, json({ unreadNotifications: 0 })],
      [/^v1\.1\/counters\/increment\/?$/i, json({})],
      [/^pe\.png$/i, beacon],
      [/^signup\/is-username-valid\/?$/i, usernameValid],
      [/^signup\/is-password-valid\/?$/i, passwordValid],
      [/^signup\/v1\/?$/i, signUp],
      [/^v1\/validators\/username\/?$/i, (ctx) => sendJson(ctx, 200, { didGenerateNewUsername: false, suggestedUsername: queryText(ctx, 'username') })],
      [/^v1\/validators\/email\/?$/i, json({ isEmailValid: true })],
      // The game engine's report after a crash (the dump itself goes to
      // Error/Dmp.ashx), and its join statistics: nothing kept.
      [/^game\/(?:sessions\/report|joinrate\.ashx)\/?$/i, (ctx) => send(ctx, 200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }, 'OK')],
      ...avatarEditor.routes,
      ...chatApi.routes,
    ],
    pageRoutes: [
      ...gamePages.pageRoutes,
      ...shop.pageRoutes,
      ...social.pageRoutes,
      ...groupPages.pageRoutes,
      ...economyPages.pageRoutes,
      ...forumPages.pageRoutes,
    ],
  };
};
