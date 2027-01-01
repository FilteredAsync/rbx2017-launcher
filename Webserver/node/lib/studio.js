'use strict';

// Roblox Studio 2017 (Studio/RobloxStudioBeta.exe) against this server:
// logging in, its start page, opening library places, and publishing.
//
// What 2017 Studio asks for, and what answers it here:
//   /ide/welcome, /My/Places.aspx start page in Studio's web view  -> studio/start.html
//   /IDE/publishas, publishgameas "Publish to Roblox As..." dialog -> studio/publish.html
//   /game/GetCurrentUser.ashx     who is logged in (a user ID)
//   /login/RequestAuth.ashx       an address that logs Studio's web view in
//   /Login/Negotiate.ashx?suggest= sets the session cookie
//   /Game/edit.ashx?PlaceID=      signed Lua that loads a place for editing
//   /studio/place/<id>?t=         the place file itself
//   /studio/template/<id>.png     a game template's picture (lib/studiotemplates.js)
//   /Data/Upload.ashx?assetid=    Studio uploads the place here when publishing
//   /studio/api/...               what the two pages call (login, game list, publish)
// Everything Studio saves besides places is in lib/studioassets.js.
//
// The pages talk to Studio through window.external (Studio's RbxWorkspace
// object): StartGame(ticket, url, script) logs Studio's own HTTP side in with
// url?suggest=ticket and runs the script; SaveUrl(url) uploads the open place.
// Studio's web view is 2013 WebKit, so the pages use ES5 and XMLHttpRequest.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const core = require('./core');
const accounts = require('./accounts');
const admin = require('./admin');
const analytics = require('./analytics');
const games = require('./games');
const gamethumbs = require('./gamethumbs');
const places = require('./places');
const { xmlEscape } = require('./placefile');
const net = require('net');
const publicnet = require('./publicnet');
const robux = require('./robux');
const scriptmodes = require('./scriptmodes');
const sitebadges = require('./sitebadges');
const specialservice = require('./specialservice');

const PAGES = path.join(__dirname, '..', 'studio');
const PAGE_FILES = {
  'start.html': 'text/html; charset=utf-8',
  'publish.html': 'text/html; charset=utf-8',
  'studio.css': 'text/css; charset=utf-8',
  'studio.js': 'application/javascript; charset=utf-8',
  'baseplate.png': 'image/png',
};
// An empty place: what a newly published game holds until Studio's upload lands.
const EMPTY_PLACE = Buffer.from('<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">\n</roblox>\n');
const MAX_PLACE_BYTES = 1024 * 1024 * 1024;
// The Studio in Studio/ (RobloxStudioBeta.exe 0.299.0.136981, from
// version-963a1dfb081b4bff): what its Team Create version check expects.
const STUDIO_VERSION_NAME = 'version-963a1dfb081b4bff';
const STUDIO_FILE_VERSION = '0, 299, 0, 136981';

module.exports = function studioRoutes({ send, sendUtf8, sendFile, sendJson, jsonBody, sign, assetBytes }) {
  const converter = require('./convertchild')({ assetBytes });
  const templates = require('./studiotemplates')({ assetBytes, httpGet: require('./assets').httpGet, log: logStudio });

  // --- helpers ------------------------------------------------------------------------

  // The address Studio used to reach us ("localhost." for local and proxied
  // players), so cookies and links stay on the host Studio already talks to.
  // On localhost. always plain http: Studio's web view loads the start page over
  // https and accepts any certificate, but its own downloads and uploads may not.
  // A Studio set up for the public name (tools/patch-2017-domain.js) keeps the
  // scheme it came with: https, unless somebody chose otherwise.
  // Studio trusts only its own domain, "localhost." with the dot (anything
  // else fails its "trust check"); WinINet drops the dot from Host, so it
  // goes back on here.
  // A player's launcher proxy forwards Studio's requests with Host set to
  // this server; the name Studio used comes along as X-Forwarded-Host.
  function requestHost(ctx) {
    return String(ctx.req.headers['x-forwarded-host'] || ctx.publicHost || ctx.req.headers.host || '');
  }

  function baseUrl(ctx) {
    let host = requestHost(ctx).replace(/[^A-Za-z0-9.:\-\[\]]/g, '') || 'localhost.';
    host = host.replace(/(^|\.)localhost(?=:\d+$|$)/i, '$1localhost.');
    const own = ctx.publicHost && !ctx.req.headers['x-forwarded-host'];
    const secure = own && String(ctx.req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https';
    return `${secure ? 'https' : 'http'}://${host}`;
  }

  // Like Roblox's own: for the whole domain (".localhost." covers the
  // web view's "localhost." and Studio's other hosts) and not HttpOnly, which
  // Studio could not copy into WinINet, where its own requests look for it.
  function sessionCookie(ctx, token, maxAgeSeconds) {
    const host = requestHost(ctx).replace(/:\d+$/, '').toLowerCase();
    const named = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.?$/.test(host) && !/^[\d.]+$/.test(host);
    // localhost. names (the launcher's proxy, Studio) keep their own. A public
    // name (the Android app signs in on api.<domain>, its pages are on
    // m.<domain>) shares the cookie with the whole domain.
    const local = /(^|\.)localhost\.?$/.test(host);
    const domain = !named ? '' : `; Domain=.${local ? host.replace(/^www\./, '') : host.replace(/\.$/, '').split('.').slice(-2).join('.')}`;
    const expires = new Date(Date.now() + maxAgeSeconds * 1000).toUTCString();
    return `.ROBLOSECURITY=${token}; Path=/; Max-Age=${maxAgeSeconds}; Expires=${expires}${domain}`;
  }

  function currentAccount(ctx) {
    return accounts.fromRequest(ctx.req);
  }

  // --- handing a web-view login to Studio's own side ------------------------------------
  // Studio's own requests (WinINet) never get the web view's cookie: WinINet
  // will not take a cookie for a one-word domain like "localhost.". Right
  // after a login in the web view, Studio asks "who am I" from its own side
  // (my/settings/json) from the same address; for a few seconds that answer
  // comes from the login just made, and sets WinINet's own session cookie.
  const HANDOFF_MS = 15000;
  const handoffs = new Map();

  function offerHandoff(ctx, token) {
    handoffs.set(ctx.remote, { token, expires: Date.now() + HANDOFF_MS });
  }

  function isWinInet(ctx) {
    return /WinInet/i.test(String(ctx.req.headers['user-agent'] || ''));
  }

  // -> { account, token } for a cookie-less WinINet request, or null.
  function takeHandoff(ctx) {
    if (!isWinInet(ctx)) return null;
    const offer = handoffs.get(ctx.remote);
    if (!offer || offer.expires < Date.now()) return null;
    const account = accounts.fromToken(offer.token);
    return account ? { account, token: offer.token } : null;
  }

  // The account of a request, from its cookie or a fresh handoff; sets
  // headers['Set-Cookie'] when it came from a handoff.
  function requestAccount(ctx, headers) {
    const account = currentAccount(ctx);
    if (account) return account;
    const handoff = takeHandoff(ctx);
    if (!handoff) return null;
    // WinINet keeps a cookie past the process (each place opens its own
    // Studio window) only with Expires; it ignores Max-Age.
    const expires = new Date(Date.now() + 30 * 24 * 3600 * 1000).toUTCString();
    headers['Set-Cookie'] = `.ROBLOSECURITY=${handoff.token}; Path=/; Expires=${expires}`;
    return handoff.account;
  }

  // Studio's own requests say "Roblox/WinInet", its web view is AppleWebKit.
  function isStudio(ctx) {
    return /RobloxStudio|WinInet|QtWebEngine|Qt\/|QtWebKit|AppleWebKit\/538/i.test(String(ctx.req.headers['user-agent'] || ''));
  }

  // The owner or one of the editors the owner chose (admins are neither,
  // unless named; they may still edit every game).
  function isMember(account, place) {
    if (!account || !place) return false;
    if (place.owner && place.owner.userId === account.userId) return true;
    return place.editors.some((editor) => editor.userId === account.userId);
  }

  function canEdit(account, place) {
    if (!account || !place) return false;
    return Boolean(account.admin) || isMember(account, place);
  }

  function runningGames() {
    const runner = places.runnerStatus();
    return runner && !runner.stale && runner.games ? runner.games : {};
  }

  function gameEntry(place, account, running) {
    const status = running[place.placeId] || null;
    const isOwner = Boolean(account && place.owner && place.owner.userId === account.userId);
    return {
      placeId: Number(place.placeId),
      name: place.name,
      description: place.description,
      online: place.enabled, // off: turned off on /manage
      access: place.access, // a subplace has its game's
      subplace: Boolean(place.parentId),
      running: Boolean(status && status.state === 'running'),
      players: status && Array.isArray(status.players) ? status.players.length : 0,
      owner: place.owner ? place.owner.name : null,
      editors: place.editors.map((editor) => editor.name),
      isOwner,
      // "owner", "editor", or "admin" (an admin who is neither).
      role: isOwner ? 'owner' : isMember(account, place) ? 'editor' : 'admin',
      canEdit: canEdit(account, place),
      teamCreate: place.teamCreate,
      thumbnail: gamethumbs.version(place.placeId),
      version: place.version,
      updatedAt: place.updatedAt,
    };
  }

  function editUrls(ctx, account, placeId) {
    const base = baseUrl(ctx);
    const token = accounts.editToken(account.userId, placeId);
    return {
      token,
      // universeId: Studio reads it from this address to check Team Create
      // (each place is its own universe here: universe ID = place ID).
      script: `${base}/Game/edit.ashx?PlaceID=${placeId}&upload=${placeId}&universeId=${placeId}&t=${encodeURIComponent(token)}`,
      // Studio's game:Load only takes asset addresses (/asset/?id=).
      placeUrl: `${base}/asset/?id=${placeId}&studioplace=1&t=${encodeURIComponent(token)}`,
      uploadUrl: `${base}/Data/Upload.ashx?assetid=${placeId}&t=${encodeURIComponent(token)}`,
    };
  }

  // The account allowed to work on placeId: from an edit token (t=) or the
  // session cookie. -> { account, place } or { status, error }
  function authorize(ctx, placeId) {
    const place = places.get(placeId);
    if (!place) return { status: 404, error: 'There is no game with that place ID on this server.' };
    let account = null;
    const token = ctx.queryLower.t;
    if (token) {
      const checked = accounts.checkEditToken(token);
      if (!checked || String(checked.placeId) !== String(place.placeId)) return { status: 403, error: 'This edit link is no longer valid. Open the game again from the start page.' };
      account = accounts.byUserId(checked.userId);
    } else {
      account = currentAccount(ctx);
    }
    if (!account) return { status: 403, error: 'Log in to Studio first.' };
    const ban = require('./moderation').activeBan(account.userId); // an edit link outlives the ban
    if (ban) return { status: 403, error: require('./moderation').banText(ban) };
    if (!canEdit(account, place)) return { status: 403, error: `${account.name} may not edit ${place.name}.` };
    return { account, place };
  }

  // --- pages -----------------------------------------------------------------------------

  function page(name) {
    return (ctx) => sendFile(ctx, path.join(PAGES, name), { 'Content-Type': PAGE_FILES[name], 'Cache-Control': 'no-cache' });
  }

  function pageAsset(ctx, match) {
    const name = match[1].toLowerCase();
    if (!PAGE_FILES[name]) return send(ctx, 404, { 'Content-Type': 'text/plain' }, 'Not found');
    return sendFile(ctx, path.join(PAGES, name), { 'Content-Type': PAGE_FILES[name], 'Cache-Control': 'no-cache' });
  }

  async function templatePicture(ctx, match) {
    const template = templates.find(match[1]);
    const file = template && template.id ? await templates.picture(template.id) : null;
    if (!file) return send(ctx, 404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, 'No picture');
    return sendFile(ctx, file, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
  }

  // --- login (Studio's own requests) ---------------------------------------------------

  // A user ID when logged in. Studio reads anything else as "not logged in";
  // the game client gets the old fixed answer it always had.
  function getCurrentUser(ctx) {
    const headers = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' };
    const account = requestAccount(ctx, headers);
    const body = account ? String(account.userId) : (isStudio(ctx) ? 'null' : '261');
    send(ctx, 200, headers, body);
  }

  function requestAuth(ctx) {
    const token = accounts.cookieToken(ctx.req.headers.cookie);
    if (!token || !accounts.fromToken(token)) {
      return send(ctx, 403, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, 'User is not authorized.');
    }
    send(ctx, 200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, `${baseUrl(ctx)}/Login/Negotiate.ashx?suggest=${token}`);
  }

  // Also what the game client calls with its own ticket: it only needs "true".
  function negotiate(ctx) {
    const suggest = String(ctx.query.suggest || ctx.queryLower.suggest || '');
    const headers = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' };
    if (accounts.fromToken(suggest)) {
      headers['Set-Cookie'] = sessionCookie(ctx, suggest, 30 * 24 * 3600);
      offerHandoff(ctx, suggest);
    }
    send(ctx, 200, headers, 'true');
  }

  // auth.roblox.com/v2/login, for Studio's built-in login screen, and the
  // Android app's login (it reads userId and message, the 2017 answer).
  async function v2Login(ctx) {
    if (ctx.method !== 'POST') return sendJson(ctx, 405, { errors: [{ code: 0, message: 'use POST' }] });
    const body = await jsonBody(ctx);
    const result = accounts.login(body.cvalue || body.username, body.password, ctx.remote);
    if (result.error) return sendJson(ctx, result.status === 429 ? 429 : 403, { errors: [{ code: result.status === 429 ? 7 : 1, message: result.error }] });
    sendUtf8(ctx, 200, {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'Set-Cookie': sessionCookie(ctx, result.token, 30 * 24 * 3600),
    }, JSON.stringify({
      userId: result.account.userId, message: 'Success',
      user: { id: result.account.userId, name: result.account.name, displayName: result.account.name }, isBanned: false,
    }));
  }

  // Studio clears its own (WinINet) side with this before it copies a login
  // from its web view over. The session itself stays valid: the web view
  // still uses it, and RequestAuth.ashx needs it next.
  function gameLogout(ctx) {
    send(ctx, 200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, 'OK');
  }

  // www.roblox.com/my/settings/json, which Studio reads once logged in.
  function mySettings(ctx) {
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
    const account = requestAccount(ctx, headers);
    if (!account) return sendJson(ctx, 401, { error: 'not logged in' });
    sendUtf8(ctx, 200, headers, JSON.stringify({
      UserId: account.userId, Name: account.name, DisplayName: account.name,
      IsAnyBuildersClubMember: false, IsAnyBC: false, IsPremium: false, IsAdmin: false,
      UserAbove13: true, IsEmailOnFile: true, IsEmailVerified: true, ChangeUsernameEnabled: false,
    }));
  }

  function signOut(ctx) {
    accounts.logout(accounts.cookieToken(ctx.req.headers.cookie));
    sendUtf8(ctx, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': sessionCookie(ctx, '', 0) }, '{}');
  }

  // --- the pages' API -------------------------------------------------------------------

  // Public or private, chosen in the publish dialog; applied when the upload lands.
  const pendingAccess = new Map();

  async function api(ctx, match) {
    const action = match[1].toLowerCase();
    const account = currentAccount(ctx);

    if (action === 'me') {
      // Setting the cookie again makes Studio sync its own side (see handoffs).
      const token = accounts.cookieToken(ctx.req.headers.cookie);
      if (!account || !token) return sendJson(ctx, 200, { account: null });
      offerHandoff(ctx, token);
      return sendUtf8(ctx, 200, {
        'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
        'Set-Cookie': sessionCookie(ctx, token, 30 * 24 * 3600),
      }, JSON.stringify({ account }));
    }

    if (action === 'login') {
      if (ctx.method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
      const body = await jsonBody(ctx);
      const result = accounts.login(body.name, body.password, ctx.remote);
      if (result.error) return sendJson(ctx, result.status, { error: result.error });
      offerHandoff(ctx, result.token);
      return sendUtf8(ctx, 200, {
        'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
        'Set-Cookie': sessionCookie(ctx, result.token, 30 * 24 * 3600),
      }, JSON.stringify({ account: result.account, created: result.created }));
    }

    if (action === 'logout') {
      accounts.logout(accounts.cookieToken(ctx.req.headers.cookie));
      return sendUtf8(ctx, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': sessionCookie(ctx, '', 0) }, '{"ok":true}');
    }

    if (!account) return sendJson(ctx, 401, { error: 'Log in first.' });

    if (action === 'games') {
      // Only the games this account owns or was made an editor of. Admins
      // may ask for every game with ?scope=all.
      const all = String(ctx.queryLower.scope || '').toLowerCase() === 'all' && account.admin;
      const running = runningGames();
      const games = places.list()
        .filter((place) => all || isMember(account, place))
        .map((place) => gameEntry(place, account, running));
      return sendJson(ctx, 200, { account, scope: all ? 'all' : 'mine', games });
    }

    if (action === 'templates') return sendJson(ctx, 200, { templates: templates.list() });

    if (action === 'open') {
      // -> what the page hands to window.external.StartGame(ticket, url, script).
      const body = await jsonBody(ctx);
      const placeId = Number(body.placeId) || 0;
      const template = Number(body.template) || 0;
      const base = baseUrl(ctx);
      const ticket = accounts.cookieToken(ctx.req.headers.cookie);
      const auth = { ticket, url: `${base}/Login/Negotiate.ashx` };
      // The place opens in a new Studio window, which asks who it is first.
      offerHandoff(ctx, ticket);
      if (template) {
        if (!templates.find(template)) return sendJson(ctx, 404, { error: 'There is no such template.' });
        try {
          await templates.place(template);
        } catch (error) {
          logStudio(`template ${templates.find(template).name}: ${error.message}`);
          return sendJson(ctx, 502, { error: `${templates.find(template).name} can't be opened right now: ${error.message}.` });
        }
        offerHandoff(ctx, ticket); // the first time takes longer than the offer lasts
      }
      if (placeId === 0) return sendJson(ctx, 200, Object.assign(auth, { script: `${base}/Game/edit.ashx?PlaceID=0&upload=0${template ? `&template=${template}` : ''}` }));
      const place = places.get(placeId);
      if (!place) return sendJson(ctx, 404, { error: 'There is no game with that place ID.' });
      if (!canEdit(account, place)) return sendJson(ctx, 403, { error: `You may not edit ${place.name}. Ask its owner to add you as an editor.` });
      return sendJson(ctx, 200, Object.assign(auth, { script: editUrls(ctx, account, place.placeId).script }));
    }

    if (action === 'publish') {
      // { placeId: 0 for a new game, name, description, access: "public"|"private" } -> { placeId, uploadUrl }
      if (ctx.method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
      const body = await jsonBody(ctx);
      // Censored, and written down when it is bad (lib/moderation.js).
      const said = (text) => require('./moderation').say(account.userId, String(text || ''), { source: 'game page', placeId: Number(body.placeId) || null });
      let place;
      if (!Number(body.placeId)) {
        const name = String(body.name || '').trim();
        if (!name) return sendJson(ctx, 400, { error: 'Give the game a name.' });
        place = places.create({
          name: said(name), description: said(body.description), enabled: true, access: 'private', bytes: EMPTY_PLACE,
          notes: [], from: `Studio (${account.name})`, owner: { userId: account.userId, name: account.name },
        });
      } else {
        place = places.get(body.placeId);
        if (!place) return sendJson(ctx, 404, { error: 'There is no game with that place ID.' });
        if (!canEdit(account, place)) return sendJson(ctx, 403, { error: `You may not publish over ${place.name}.` });
        if (body.name !== undefined || body.description !== undefined) {
          places.update(place.placeId, { name: body.name !== undefined ? said(body.name) : place.name, description: body.description !== undefined ? said(body.description) : place.description });
        }
      }
      // Applied once the upload arrives, so a failed upload changes nothing.
      // Without a choice an existing game stays as it is.
      if (body.access === 'private' || body.access === 'public' || !Number(body.placeId)) pendingAccess.set(String(place.placeId), body.access === 'private' ? 'private' : 'public');
      return sendJson(ctx, 200, { placeId: Number(place.placeId), name: places.get(place.placeId).name, uploadUrl: editUrls(ctx, account, place.placeId).uploadUrl });
    }

    if (action === 'editors') {
      // { placeId, editors: ["name", ...] } -> the owner (or an admin) picks who else may edit.
      if (ctx.method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
      const body = await jsonBody(ctx);
      const place = places.get(body.placeId);
      if (!place) return sendJson(ctx, 404, { error: 'There is no game with that place ID.' });
      const isOwner = place.owner && place.owner.userId === account.userId;
      if (!isOwner && !account.admin) return sendJson(ctx, 403, { error: 'Only the game\'s owner can choose its editors.' });
      const names = (Array.isArray(body.editors) ? body.editors : []).map((name) => String(name).trim()).filter(Boolean);
      const editors = [];
      for (const name of names) {
        const editor = accounts.byName(name);
        if (!editor) return sendJson(ctx, 400, { error: `There is no account called ${name}. They need to log in to Studio once first.` });
        editors.push({ userId: editor.userId, name: editor.name });
      }
      const updated = places.setAccess(place.placeId, { editors });
      return sendJson(ctx, 200, { editors: updated.editors.map((editor) => editor.name) });
    }

    return sendJson(ctx, 404, { error: 'unknown Studio API call' });
  }

  // --- editing ---------------------------------------------------------------------------

  function lua(value) {
    return JSON.stringify(String(value)).replace(/[\u2028\u2029]/g, '');
  }

  function editScriptFor(ctx, { placeId, universeId, userId, placeUrl, uploadUrl }) {
    const base = baseUrl(ctx);
    return `\r\n-- Opens a place from this server in Studio (Webserver/node/lib/studio.js).
local baseUrl = ${lua(base)}
local placeId = ${Number(placeId) || 0}
local universeId = ${Number(universeId) || 0}
local userId = ${Number(userId) || 0}
local placeUrl = ${lua(placeUrl || '')}
local uploadUrl = ${lua(uploadUrl || '')}

pcall(function() game:GetService("ContentProvider"):SetBaseUrl(baseUrl .. "/") end)
pcall(function() game:GetService("ScriptInformationProvider"):SetAssetUrl(baseUrl .. "/Asset/") end)
pcall(function() game:GetService("InsertService"):SetBaseSetsUrl(baseUrl .. "/Game/Tools/InsertAsset.ashx?nsets=10&type=base") end)
pcall(function() game:GetService("InsertService"):SetUserSetsUrl(baseUrl .. "/Game/Tools/InsertAsset.ashx?nsets=20&type=user&userid=%d") end)
pcall(function() game:GetService("InsertService"):SetCollectionUrl(baseUrl .. "/Game/Tools/InsertAsset.ashx?sid=%d") end)
pcall(function() game:GetService("InsertService"):SetAssetUrl(baseUrl .. "/Asset/?id=%d") end)
pcall(function() game:GetService("InsertService"):SetAssetVersionUrl(baseUrl .. "/Asset/?assetversionid=%d") end)
pcall(function() game:SetCreatorID(userId, Enum.CreatorType.User) end)

local history = game:GetService("ChangeHistoryService")
pcall(function() history:SetEnabled(false) end)

-- Before the load: the Game Explorer reads the place ID as soon as the place is there.
if placeId > 0 then
\tpcall(function() game:SetPlaceId(placeId, false) end)
\tif universeId > 0 then pcall(function() game:SetUniverseId(universeId) end) end
end

if placeUrl ~= "" then
\tgame:Load(placeUrl)
else
\t-- A new place: a baseplate and a spawn, like Studio's Baseplate template.
\tlocal baseplate = Instance.new("Part")
\tbaseplate.Name = "Baseplate"
\tbaseplate.Anchored = true
\tbaseplate.Locked = true
\tbaseplate.Size = Vector3.new(512, 20, 512)
\tbaseplate.CFrame = CFrame.new(0, -10, 0)
\tbaseplate.BrickColor = BrickColor.new("Dark stone grey")
\tbaseplate.TopSurface = Enum.SurfaceType.Studs
\tbaseplate.Parent = workspace
\tlocal spawn = Instance.new("SpawnLocation")
\tspawn.Anchored = true
\tspawn.Size = Vector3.new(12, 1, 12)
\tspawn.CFrame = CFrame.new(0, 0.5, 0)
\tspawn.TopSurface = Enum.SurfaceType.Smooth
\tlocal decal = Instance.new("Decal")
\tdecal.Face = Enum.NormalId.Top
\tdecal.Texture = "rbxasset://textures/SpawnLocation.png"
\tdecal.Parent = spawn
\tspawn.Parent = workspace
end

if placeId > 0 then
\tpcall(function() game:SetPlaceId(placeId, false) end)
\tif universeId > 0 then pcall(function() game:SetUniverseId(universeId) end) end
\tpcall(function() game:GetService("Visit"):SetUploadUrl(uploadUrl) end)
end
pcall(function() history:SetEnabled(true) end)
`;
  }

  // The place each Studio last opened here. Studio names the window of a
  // place it opened through edit.ashx from marketplace/productinfo?assetId=0
  // (it asks before the edit script sets the place ID), which answered
  // "Local Asset 0"; that answer is now the place it just opened.
  const OPENED_MS = 5 * 60 * 1000;
  const opened = new Map(); // "u<userId>" / "r<address>" -> { placeId, at }
  function rememberOpen(ctx, userId, placeId) {
    const now = Date.now();
    for (const [key, value] of opened) if (now - value.at > OPENED_MS) opened.delete(key);
    const entry = { placeId, at: now };
    if (userId) opened.set(`u${userId}`, entry);
    opened.set(`r${ctx.remote}`, entry);
  }
  // -> the place ID this request's Studio opened in the last minutes, or 0.
  function openedPlace(ctx) {
    const account = currentAccount(ctx);
    const entry = (account && opened.get(`u${account.userId}`)) || opened.get(`r${ctx.remote}`);
    return entry && Date.now() - entry.at < OPENED_MS ? entry.placeId : 0;
  }

  function editScript(ctx) {
    const placeId = Number(ctx.queryLower.placeid) || 0;
    const headers = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' };
    let script;
    if (placeId === 0) {
      const account = currentAccount(ctx);
      rememberOpen(ctx, account ? account.userId : 0, 0);
      const template = templates.find(Number(ctx.queryLower.template) || 0);
      script = editScriptFor(ctx, {
        placeId: 0, universeId: 0, userId: account ? account.userId : 0,
        placeUrl: template && template.id ? `${baseUrl(ctx)}/asset/?id=${template.id}&studiotemplate=1` : '',
      });
    } else {
      const allowed = authorize(ctx, placeId);
      if (allowed.error) {
        // Shown in Studio's Output window.
        script = `\r\nerror(${lua(allowed.error)})\r\n`;
      } else {
        const urls = editUrls(ctx, allowed.account, placeId);
        rememberOpen(ctx, allowed.account.userId, placeId);
        script = editScriptFor(ctx, {
          placeId, universeId: placeId, userId: allowed.account.userId,
          placeUrl: urls.placeUrl, uploadUrl: urls.uploadUrl,
        });
      }
    }
    const signed = sign(script);
    if (signed === null) return send(ctx, 500, headers, 'The server cannot sign scripts (Server/rbxsig_private.pem missing).');
    send(ctx, 200, headers, signed);
  }

  function placeDownload(ctx, match) {
    const allowed = authorize(ctx, match[1]);
    if (allowed.error) return send(ctx, allowed.status, { 'Content-Type': 'text/plain; charset=utf-8' }, allowed.error);
    sendFile(ctx, places.filePath(allowed.place), { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
  }

  // Studio posts the whole place (binary .rbxl, sometimes gzipped). Studio
  // shows a text answer's body after "Error while publishing:"; refusals are
  // also noted in the Studio log.
  async function upload(ctx) {
    const headers = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' };
    if (ctx.method !== 'POST') return send(ctx, 405, headers, 'use POST');
    const placeId = ctx.queryLower.assetid;
    const allowed = authorize(ctx, placeId);
    const what = allowed.place ? `${allowed.place.name} (place ${allowed.place.placeId})` : `place ${String(placeId || '?').slice(0, 20)}`;
    const note = (message) => logStudio(`could not publish ${what}${allowed.account ? ` for ${allowed.account.name}` : ''}: ${message}`);
    const refuse = (status, message) => {
      note(message);
      return send(ctx, status, headers, message);
    };
    if (allowed.error) return refuse(allowed.status, allowed.error);
    let bytes;
    try {
      bytes = await ctx.body(MAX_PLACE_BYTES);
    } catch (error) {
      note(error.message); // too large or cut off: server.js answers
      throw error;
    }
    const declared = Number(ctx.req.headers['content-length']);
    if (Number.isFinite(declared) && declared !== bytes.length) return refuse(413, 'The upload was cut short.');
    if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
      try { bytes = zlib.gunzipSync(bytes, { maxOutputLength: MAX_PLACE_BYTES }); } catch (error) { return refuse(400, 'The upload could not be unpacked.'); }
    }
    const head = bytes.subarray(0, 8).toString('latin1');
    if (!head.startsWith('<roblox')) return refuse(400, 'That is not a Roblox place.');
    let place;
    try {
      place = await places.replaceFile(allowed.place.placeId, { bytes, notes: [], from: `Studio (${allowed.account.name})` });
    } catch (error) {
      if (error.busy) return refuse(409, 'A server of this game is still loading the current version. Publish again in a minute.');
      note(`saving failed: ${error.message}`);
      return send(ctx, 500, headers, `The server could not save the place${error.code ? ` (${error.code})` : ''}.`);
    }
    if (!place) return refuse(404, 'This game was removed from the server.');
    const key = String(allowed.place.placeId);
    if (pendingAccess.has(key)) {
      places.update(key, { access: pendingAccess.get(key) });
      pendingAccess.delete(key);
    }
    logStudio(`${allowed.account.name} published ${place.name} (place ${key}, version ${place.version}, ${bytes.length} bytes)`);
    scriptmodes.soon(key, logStudio);
    send(ctx, 200, headers, String(place.version));
  }

  // --- Luau and newer functions (lib/scriptmodes.js) -------------------------------------

  // Studio's Radon plugin (tools/studio-plugin), which translates a game's
  // scripts for Play Solo as the server does for its players. No login: it
  // gives back what it was sent, and SpecialService is the same for everyone.
  //   GET  asset/?radon=special&placeId=[&all=1][&docs=1]   an rbxmx (Studio only fetches objects from an asset's address): the
  //                               game's switches (Luau, On: SpecialService), SpecialService's version and what to look for in scripts (JSON),
  //                               with all=1 also its two scripts, with docs=1 also the reference (JSON, specialservice/docs.js)
  //   POST studio/api/translate   { placeId, classes: [the newer classes the game uses], scripts: [text, ...] }
  //                               -> { scripts: [{ text (none: runs as it is), service, problems }] }
  const MAX_SCRIPTS_BYTES = 4 * 1024 * 1024;
  function specialAsset(ctx) {
    const place = places.get(ctx.queryLower.placeid);
    const item = (type, props, kids = '') => `<Item class="${type}"><Properties>${props}</Properties>${kids}</Item>`;
    const code = (type, name, text) => item(type, `<string name="Name">${name}</string><ProtectedString name="Source">${xmlEscape(text)}</ProtectedString>`);
    const parts = [
      item('BoolValue', `<string name="Name">Luau</string><bool name="Value">${Boolean(place && place.luau)}</bool>`),
      item('BoolValue', `<string name="Name">On</string><bool name="Value">${Boolean(place && scriptmodes.isOn(places.universeOf(place.placeId), places.get(places.universeOf(place.placeId)) || place))}</bool>`),
      item('StringValue', `<string name="Name">Version</string><string name="Value">${scriptmodes.VERSION}-${specialservice.version()}</string>`),
      item('StringValue', `<string name="Name">Signs</string><string name="Value">${xmlEscape(JSON.stringify(scriptmodes.studioSigns()))}</string>`),
    ];
    if (ctx.queryLower.all) parts.push(code('ModuleScript', specialservice.NAME, specialservice.source()), code('LocalScript', `${specialservice.NAME}Client`, specialservice.CLIENT));
    if (ctx.queryLower.docs) parts.push(item('StringValue', `<string name="Name">Docs</string><string name="Value">${xmlEscape(JSON.stringify(require('./specialservice/docs').groups()))}</string>`));
    return send(ctx, 200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-store' }, `<roblox version="4">${item('Model', '<string name="Name">Radon</string>', parts.join(''))}</roblox>`);
  }

  // One Studio asks at most once a second, and one request at a time.
  const asking = new Map(); // address -> { since, count, busy }
  function mayAsk(address) {
    const now = Date.now();
    if (asking.size > 1000) for (const [key, one] of asking) if (!one.busy && now - one.since > 60000) asking.delete(key);
    let one = asking.get(address);
    if (!one || (now - one.since > 60000 && !one.busy)) asking.set(address, one = { since: now, count: 0, busy: 0 });
    if (one.count >= 90 || one.busy >= 3) return null;
    one.count++;
    return one;
  }
  async function scriptsApi(ctx) {
    if (ctx.method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
    const asker = mayAsk(ctx.remote);
    if (!asker) return sendJson(ctx, 429, { error: 'Too many scripts at once. Wait a minute.' });
    asker.busy++;
    try { return await translateScripts(ctx); } finally { asker.busy--; }
  }
  async function translateScripts(ctx) {
    let body;
    try { body = JSON.parse((await ctx.body(MAX_SCRIPTS_BYTES)).toString('utf8')); } catch (error) { return sendJson(ctx, 400, { error: 'That could not be read.' }); }
    const texts = (Array.isArray(body && body.scripts) ? body.scripts : []).slice(0, 2000).map((text) => Buffer.from(String(text), 'utf8').toString('latin1'));
    const place = places.get(body && body.placeId);
    const whole = Boolean(place && place.luau);
    if (texts.length === 0) return sendJson(ctx, 200, { scripts: [] });
    const classes = Array.isArray(body.classes) ? body.classes.slice(0, 200).map(String) : null;
    try {
      const done = await converter.scripts(texts, { whole, classes });
      return sendJson(ctx, 200, { scripts: done.map((script) => ({
        text: script.changed ? Buffer.from(script.text, 'latin1').toString('utf8') : undefined, service: script.service, problems: script.problems,
      })) });
    } catch (error) {
      return sendJson(ctx, 503, { error: `The scripts could not be translated: ${error.message}` });
    }
  }

  // --- Team Create ----------------------------------------------------------------------
  // Each place is its own universe (universe ID = place ID). The owner (or an
  // admin) turns Team Create on; the owner, editors and admins can then join
  // its cloud edit server, which dedicated.js runs (CloudEditSlot).

  function universePlace(match) {
    return places.get(match[1]);
  }

  function isOwnerOrAdmin(account, place) {
    return Boolean(account && place && (account.admin || (place.owner && place.owner.userId === account.userId)));
  }

  function universeContainingPlace(ctx) {
    const place = places.get(ctx.queryLower.placeid);
    if (!place) return sendJson(ctx, 400, { errors: [{ code: 1, message: 'Invalid place' }] });
    sendJson(ctx, 200, { UniverseId: Number(place.placeId) });
  }

  // api.roblox.com/universes/get-info and friends: what Studio's Game
  // Explorer shows of the game. Its names and products: lib/studioassets.js.
  function universeInfo(ctx) {
    // Studio asks by universeId, and sometimes by placeId (the same number here).
    const place = places.get(ctx.queryLower.universeid || ctx.queryLower.placeid);
    if (!place) return sendJson(ctx, 404, { errors: [{ code: 1, message: 'Invalid universe' }] });
    const account = currentAccount(ctx);
    sendJson(ctx, 200, {
      Name: place.name, Description: place.description, RootPlace: Number(place.placeId),
      StudioAccessToApisAllowed: false, CurrentUserHasEditPermissions: canEdit(account, place), UniverseAvatarType: 'MorphToR6',
    });
  }

  function universePlaces(ctx) {
    const place = places.get(ctx.queryLower.universeid);
    if (!place) return sendJson(ctx, 404, { errors: [{ code: 1, message: 'Invalid universe' }] });
    // A game's editors see all its places, the start place first.
    const root = places.get(places.universeOf(place.placeId)) || place;
    const all = canEdit(currentAccount(ctx), place) ? [root, ...places.list().filter((one) => one.parentId === root.placeId)] : [place];
    const first = Number(ctx.queryLower.page || 1) <= 1;
    sendJson(ctx, 200, { FinalPage: true, RootPlace: Number(all[0].placeId), Places: first ? all.map((one) => ({ PlaceId: Number(one.placeId), Name: one.name })) : [], PageSize: 50 });
  }

  // www.roblox.com/places/<id>/settings, read by the Team Create panel.
  function placeSettings(ctx, match) {
    const place = places.get(match[1]);
    if (!place) return sendJson(ctx, 404, { errors: [{ code: 1, message: 'Invalid place' }] });
    const ownerId = place.owner ? place.owner.userId : 1;
    const ownerName = place.owner ? place.owner.name : 'Server';
    sendJson(ctx, 200, {
      Id: Number(place.placeId), PlaceId: Number(place.placeId), UniverseId: Number(place.placeId),
      Name: place.name, Description: place.description,
      Creator: { CreatorType: 'User', CreatorTargetId: ownerId, Id: ownerId, Name: ownerName },
      CreatorType: 'User', CreatorTargetId: ownerId, CreatorId: ownerId, CreatorName: ownerName,
      IsTeamCreateEnabled: place.teamCreate, IsCloudEditEnabled: place.teamCreate, IsCopyingAllowed: false,
      MaxPlayers: 30, IsPublic: true, Genre: 'All',
    });
  }

  function cloudEditEnabled(ctx, match) {
    const place = universePlace(match);
    sendJson(ctx, 200, { enabled: Boolean(place && place.teamCreate) });
  }

  function cloudEditToggle(on) {
    return (ctx, match) => {
      const headers = {};
      const account = requestAccount(ctx, headers);
      const place = universePlace(match);
      if (!place) return sendJson(ctx, 404, { error: 'no such game' });
      if (!isOwnerOrAdmin(account, place)) return sendJson(ctx, 403, { error: 'Only the game\'s owner can turn Team Create on or off.' });
      places.update(place.placeId, { teamCreate: on });
      logStudio(`${account.name} turned Team Create ${on ? 'on' : 'off'} for ${place.name} (place ${place.placeId})`);
      sendUtf8(ctx, 200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers), '{}');
    };
  }

  function userJson(account) {
    return { userId: account.userId, UserId: account.userId, Id: account.userId, name: account.name, Name: account.name, username: account.name, Username: account.name };
  }

  function listCloudEditors(ctx, match) {
    const place = universePlace(match);
    if (!place) return sendJson(ctx, 404, { error: 'no such game' });
    const users = [];
    if (place.owner) users.push(Object.assign(userJson(place.owner), { isAdmin: true }));
    for (const editor of place.editors) users.push(Object.assign(userJson(editor), { isAdmin: false }));
    sendJson(ctx, 200, { finalPage: true, users });
  }

  function cloudEditorChange(add) {
    return (ctx, match) => {
      const headers = {};
      const account = requestAccount(ctx, headers);
      const place = universePlace(match);
      if (!place) return sendJson(ctx, 404, { error: 'no such game' });
      if (!isOwnerOrAdmin(account, place)) return sendJson(ctx, 403, { error: 'Only the game\'s owner can change who may edit it.' });
      const target = accounts.byUserId(ctx.queryLower.userid);
      if (!target) return sendJson(ctx, 400, { error: 'There is no Studio account with that user ID.' });
      let editors = place.editors.filter((editor) => editor.userId !== target.userId);
      if (add && !(place.owner && place.owner.userId === target.userId)) editors = editors.concat({ userId: target.userId, name: target.name });
      places.setAccess(place.placeId, { editors });
      sendUtf8(ctx, 200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers), '{}');
    };
  }

  // api.roblox.com/users/get-by-username: Studio's Team Create "add user" box.
  function userByName(ctx) {
    const account = accounts.byName(ctx.query.username || ctx.queryLower.username);
    if (!account) return sendJson(ctx, 200, { success: false, errorMessage: 'User not found' });
    sendJson(ctx, 200, { Id: account.userId, Username: account.name, AvatarUri: null, AvatarFinal: false, IsOnline: false });
  }

  // api.roblox.com/users/<user>/canmanage/<place>: whether Studio may offer
  // to configure (and turn on Team Create for) the place.
  function canManage(ctx, match) {
    const account = accounts.byUserId(match[1]);
    const place = places.get(match[2]);
    sendJson(ctx, 200, { Success: true, CanManage: Boolean(account && place && canEdit(account, place)) });
  }

  function userById(ctx, match) {
    const account = accounts.byUserId(match[1]);
    if (!account) return sendJson(ctx, 404, { errors: [{ code: 0, message: 'User not found' }] });
    sendJson(ctx, 200, { Id: account.userId, Username: account.name, AvatarUri: null, AvatarFinal: false, IsOnline: false });
  }

  function logStudio(line) {
    core.appendLog(path.join(core.rootPath('Webserver', 'node', 'logs'), 'studio.log'), `${core.gmdate()}  ${line}`, 1024 * 1024);
  }

  // game/PlaceLauncher.ashx?request=CloudEdit&placeId=: Studio asks for the
  // place's Team Create server and retries while it says "loading" (status 1).
  // Called by the place launcher; true when it answered.
  const lastCloudRequest = new Map();
  function cloudEditLaunch(ctx) {
    if (String(ctx.queryLower.request || '').toLowerCase() !== 'cloudedit') return false;
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    const answer = (status, fields) => sendUtf8(ctx, 200, headers, JSON.stringify(Object.assign({
      jobId: null, status, joinScriptUrl: null, authenticationUrl: null, authenticationTicket: null, message: null,
    }, fields)));
    const account = requestAccount(ctx, headers);
    const place = places.get(ctx.queryLower.placeid);
    if (!account) { answer(12, { message: 'Log in to Studio first.' }); return true; }
    if (!place) { answer(4, { message: 'There is no game with that place ID on this server.' }); return true; }
    if (!place.teamCreate) { answer(4, { message: 'Team Create is off for this game.' }); return true; }
    if (!canEdit(account, place)) { answer(12, { message: `${account.name} may not edit ${place.name}.` }); return true; }
    const runner = places.runnerStatus();
    if (!runner || runner.stale) { answer(4, { message: 'The always-on server (startServer.bat) is not running, so Team Create cannot start.' }); return true; }
    const server = runner.cloudEdit && runner.cloudEdit[place.placeId];
    const jobId = cloudJobId(place.placeId, server && server.startedAt);
    if (!server || server.state !== 'running') {
      // Starting (or about to): ask once every few seconds while Studio waits.
      const last = lastCloudRequest.get(place.placeId) || 0;
      if (!server && Date.now() - last > 10000) {
        lastCloudRequest.set(place.placeId, Date.now());
        places.requestCloudEdit(place.placeId);
        logStudio(`${account.name} opened ${place.name} (place ${place.placeId}) in Team Create; starting its server`);
      }
      answer(1, { jobId, message: 'Starting the Team Create server...' });
      return true;
    }
    // Studio on this PC reaches it on loopback; others on the server's address.
    const loopback = /^(?:127\.|::1$|::ffff:127\.)/.test(String(ctx.remote));
    // Through the VPS relay (lib/publicnet.js): its name, which forwards the game ports.
    const host = loopback ? '127.0.0.1' : (ctx.publicHost || core.tailscaleIPv4() || String(server.address || '').split(':')[0] || '127.0.0.1');
    // The game's engine takes an address, not a name.
    Promise.resolve(net.isIP(host) ? host : publicnet.ipv4Of(host)).then((found) => {
      const address = found || host;
      const base = baseUrl(ctx);
      const joinScriptUrl = `${base}/game/join.php?placeid=${place.placeId}&ip=${encodeURIComponent(address)}&port=${server.gamePort}`
        + `&id=${account.userId}&user=${encodeURIComponent(account.name)}`;
      // joinScriptUrl gives the same details, signed (the game client's way).
      const gameId = cloudJobId(place.placeId, server.startedAt);
      const joinScript = {
        ClientPort: 0, MachineAddress: address, ServerPort: server.gamePort, PingUrl: '', PingInterval: 0,
        UserName: account.name, SeleniumTestMode: false, UserId: account.userId, SuperSafeChat: false,
        CharacterAppearance: `${base}/v1.1/avatar-fetch/?placeId=${place.placeId}&userId=${account.userId}`,
        ClientTicket: 'TeamCreate', GameId: gameId, PlaceId: Number(place.placeId), MeasurementUrl: '',
        WaitingForCharacterGuid: gameId, BaseUrl: `${base}/`, ChatStyle: 'ClassicAndBubble', VendorId: 0,
        ScreenShotInfo: '', VideoInfo: '', CreatorId: place.owner ? place.owner.userId : 1, CreatorTypeEnum: 'User',
        MembershipType: 'None', AccountAge: 365, CookieStoreFirstTimePlayKey: 'rbx_evt_ftp', CookieStoreFiveMinutePlayKey: 'rbx_evt_fmp',
        CookieStoreEnabled: false, IsRobloxPlace: false, GenerateTeleportJoin: false, IsUnknownOrUnder13: false,
        SessionId: '', DataCenterId: 0, UniverseId: Number(place.placeId), FollowUserId: 0, BrowserTrackerId: 0,
        CountryCode: 'US', GameChatType: 'AllUsers',
      };
      // Studio's Team Create code reads "status" and then the join details from
      // "settings" (MachineAddress, ServerPort, UserName, ClientTicket...); it
      // crashes when they are missing.
      answer(2, {
        jobId: gameId, joinScriptUrl, authenticationUrl: `${base}/Login/Negotiate.ashx`, authenticationTicket: 'TeamCreate',
        settings: joinScript,
      });
    });
    return true;
  }

  // A GUID-shaped ID for one run of a place's Team Create server.
  function cloudJobId(placeId, startedAt) {
    const hex = require('crypto').createHash('sha1').update(`teamcreate:${placeId}:${startedAt || ''}`).digest('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  }

  // RCC's Team Create autosave (and save on close): the whole place.
  const lastTeamCreateSave = new Map(); // placeId -> sha1 of the last saved bytes
  async function uploadFromCloudEdit(ctx) {
    const headers = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' };
    if (ctx.method !== 'POST') return send(ctx, 405, headers, 'use POST');
    const checked = accounts.checkEditToken(ctx.queryLower.t);
    const place = places.get(ctx.queryLower.placeid);
    if (!place) {
      logStudio(`dropped a Team Create save for place ${ctx.queryLower.placeid || '?'}: it is no longer in the library`);
      return send(ctx, 404, headers, 'no such place');
    }
    if (!checked || checked.userId !== 0 || String(checked.placeId) !== String(place.placeId)) {
      logStudio(`refused a Team Create save for place ${place.placeId} (bad or missing token)`);
      return send(ctx, 403, headers, 'not allowed');
    }
    let bytes = await ctx.body(MAX_PLACE_BYTES);
    if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
      try { bytes = zlib.gunzipSync(bytes, { maxOutputLength: MAX_PLACE_BYTES }); } catch (error) { return send(ctx, 400, headers, 'could not unpack'); }
    }
    if (!bytes.subarray(0, 8).toString('latin1').startsWith('<roblox')) {
      logStudio(`refused a Team Create save for ${place.name}: not a place (${bytes.length} bytes, starts ${JSON.stringify(bytes.subarray(0, 12).toString('latin1'))})`);
      return send(ctx, 400, headers, 'not a place');
    }
    // Autosaves come every 5 minutes while someone edits; one that changes
    // nothing since the last Team Create save makes no new version.
    const hash = require('crypto').createHash('sha1').update(bytes).digest('hex');
    if (lastTeamCreateSave.get(String(place.placeId)) === hash && place.versionSource === 'teamcreate') {
      return send(ctx, 200, headers, String(place.version));
    }
    let updated;
    try {
      updated = await places.replaceFile(place.placeId, { bytes, notes: [], from: 'Team Create', source: 'teamcreate' });
      lastTeamCreateSave.set(String(place.placeId), hash);
    } catch (error) {
      if (!error.busy) throw error;
      // The Team Create server saves again in a few minutes.
      logStudio(`Team Create could not save ${place.name} yet: a server of the game is still loading the current version`);
      return send(ctx, 409, headers, 'place file in use');
    }
    logStudio(`Team Create saved ${place.name} (place ${place.placeId}, version ${updated.version}, ${bytes.length} bytes)`);
    scriptmodes.soon(place.placeId, logStudio);
    send(ctx, 200, headers, String(updated.version));
  }

  // --- /manage (host key or an admin's manage token, lib/admin.js) ---------------------
  //   GET    /api/studio/accounts             every account
  //   POST   /api/studio/accounts/<name>      {admin: true|false}
  //   DELETE /api/studio/accounts/<name>      delete it (how a password is reset)
  //   POST   /api/studio/accounts/<name>/robux {amount: 100 | -50} gives or takes Robux
  //   POST   /api/studio/accounts/<name>/two-step   turns 2-step verification off (someone locked out)
  //   POST   /api/studio/accounts/<name>/badge {key, on}   the badges given by hand (lib/sitebadges.js)
  //   POST   /api/places/<id>/access          {owner: "name" | "", editors: ["name", ...]}

  async function manageAccounts(ctx, match) {
    if (!admin.allowed(ctx)) return sendJson(ctx, 403, admin.DENIED);
    const name = match[1] ? decodeURIComponent(match[1]) : null;
    if (name === null) {
      if (ctx.method !== 'GET') return sendJson(ctx, 405, { error: 'use GET' });
      // Accounts that never looked at their balance have the starting amount waiting.
      const balances = robux.balances();
      const start = robux.rules().start;
      const { since, players } = analytics.lastPlayed();
      return sendJson(ctx, 200, { playedSince: since, accounts: accounts.list().map((account) => {
        const [at, placeId] = players.get(String(account.userId)) || [];
        const place = placeId && places.get(placeId);
        return Object.assign(account, {
          modelMaker: sitebadges.has(account.userId, 'modelmaker'),
          robux: balances[account.userId] ?? start,
          lastPlayedAt: at ? new Date(at * 1000).toISOString() : null,
          lastPlayed: place ? { placeId: place.placeId, name: place.name } : null,
        });
      }) });
    }
    if (match[2]) {
      if (ctx.method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
      const account = accounts.byName(name);
      if (!account) return sendJson(ctx, 404, { error: 'no such account' });
      if (match[2].toLowerCase() === 'two-step') return sendJson(ctx, 200, { ok: accounts.resetTwoStep(account.name) });
      const body = await jsonBody(ctx);
      if (match[2].toLowerCase() === 'badge') {
        const given = sitebadges.give(accounts.profile(account.userId), String(body.key || ''), body.on === true);
        return given.error ? sendJson(ctx, 400, { error: given.error }) : sendJson(ctx, 200, given);
      }
      const result = robux.adjust(account.userId, body.amount, Number(body.amount) > 0 ? 'From an admin' : 'Taken by an admin');
      return result.error ? sendJson(ctx, 400, { error: result.error }) : sendJson(ctx, 200, { robux: result.balance });
    }
    if (ctx.method === 'DELETE') {
      return accounts.remove(name) ? sendJson(ctx, 200, { ok: true }) : sendJson(ctx, 404, { error: 'no such account' });
    }
    if (ctx.method !== 'POST') return sendJson(ctx, 405, { error: 'use POST or DELETE' });
    const body = await jsonBody(ctx);
    const account = accounts.setAdmin(name, Boolean(body.admin));
    return account ? sendJson(ctx, 200, { account }) : sendJson(ctx, 404, { error: 'no such account' });
  }

  async function manageAccess(ctx, match) {
    if (ctx.method !== 'POST') return sendJson(ctx, 405, { error: 'use POST' });
    if (!admin.allowed(ctx)) return sendJson(ctx, 403, admin.DENIED);
    const place = places.get(match[1]);
    if (!place) return sendJson(ctx, 404, { error: 'no such place' });
    const body = await jsonBody(ctx);
    const change = {};
    if (body.owner !== undefined) {
      const ownerName = String(body.owner || '').trim();
      if (!ownerName) change.owner = null;
      else {
        const owner = accounts.byName(ownerName);
        if (!owner) return sendJson(ctx, 400, { error: `There is no Studio account called ${ownerName}.` });
        change.owner = { userId: owner.userId, name: owner.name };
      }
    }
    if (body.editors !== undefined) {
      change.editors = [];
      for (const raw of Array.isArray(body.editors) ? body.editors : []) {
        const editorName = String(raw).trim();
        if (!editorName) continue;
        const editor = accounts.byName(editorName);
        if (!editor) return sendJson(ctx, 400, { error: `There is no Studio account called ${editorName}.` });
        change.editors.push({ userId: editor.userId, name: editor.name });
      }
    }
    return sendJson(ctx, 200, { place: places.setAccess(place.placeId, change) });
  }

  // /asset/?id=<place>&studioplace=1&t=<edit token>: the place file for
  // game:Load. Called by the asset endpoint; true when it answered.
  // studiotemplate=1: a game template, converted (lib/studiotemplates.js).
  function placeAsset(ctx) {
    const template = ctx.queryLower.studiotemplate !== undefined && templates.find(ctx.queryLower.id);
    if (template && template.id) {
      templates.place(template.id).then((file) => sendFile(ctx, file, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' }),
        (error) => send(ctx, 502, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, error.message));
      return true;
    }
    if (ctx.queryLower.studioplace === undefined) return false;
    placeDownload(ctx, [null, String(ctx.queryLower.id || '')]);
    return true;
  }

  // Who may have a place file from /asset/?id=<place> (the server is public
  // through the VPS relay): programs on this PC (RCC loads places from disk,
  // but tools may ask), the host key or an admin's manage token, and Studio
  // accounts that may edit the place (edit token t=, or the session cookie).
  // A place ID outside the library (the default place file): admins only.
  function mayHavePlaceFile(ctx, placeId) {
    if (publicnet.fromLoopback(ctx) || admin.allowed(ctx)) return true;
    if (places.get(placeId)) return !authorize(ctx, placeId).error;
    const account = currentAccount(ctx);
    return Boolean(account && account.admin);
  }

  const routes = [
    [/^(?:my\/places\.aspx|ide\/welcome)/i, page('start.html')],
    [/^studio\/template\/(\d{1,15})\.png$/i, templatePicture],
    [/^ide\/(?:publishas|publishgameas|upload\.aspx)\/?$/i, page('publish.html')],
    [/^studio\/(start\.html|publish\.html|studio\.css|studio\.js|baseplate\.png)$/i, pageAsset],
    [/^studio\/api\/(me|login|logout|games|templates|open|publish|editors)\/?$/i, api],
    [/^studio\/api\/translate\/?$/i, scriptsApi],
    [/^studio\/place\/(\d{1,15})\/?$/i, placeDownload],
    [/^game\/edit\.ashx\/?$/i, editScript],
    [/^game\/getcurrentuser\.ashx\/?$/i, getCurrentUser],
    [/^login\/requestauth\.ashx\/?$/i, requestAuth],
    [/^login\/negotiate\.ashx(?:\/index\.php)?\/?$/i, negotiate],
    [/^v2\/login\/?$/i, v2Login],
    [/^sign-out\/v1\/?$/i, signOut],
    [/^game\/logout\.aspx\/?$/i, gameLogout],
    [/^my\/settings\/json\/?$/i, mySettings],
    [/^api\/studio\/accounts(?:\/([A-Za-z0-9_]{3,20})(?:\/(robux|two-step|badge))?)?\/?$/i, manageAccounts],
    [/^api\/places\/(\d{1,15})\/access\/?$/i, manageAccess],
    // Team Create
    [/^universes\/get-universe-containing-place\/?$/i, universeContainingPlace],
    [/^universes\/get-info\/?$/i, universeInfo],
    [/^places\/(\d{1,15})\/settings\/?$/i, placeSettings],
    // Team Test (several Studios testing on a server) is not set up here.
    [/^teamtest\/(\d{1,15})\/runninggames\/?$/i, (ctx) => sendJson(ctx, 200, { games: [] })],
    [/^teamtest\/(\d{1,15})\/stopgame\/?$/i, (ctx) => sendJson(ctx, 200, {})],
    // Team Create's heads of the people in the place (150 px, square).
    [/^thumbnail\/avatar-headshot\/?$/i, (ctx) => {
      const id = core.decimal(String(ctx.queryLower.userid || ''));
      if (!id) return sendJson(ctx, 400, { Final: false, RetryUrl: '' });
      return sendJson(ctx, 200, { Url: `${baseUrl(ctx)}/headshot-thumbnail/image?userId=${id}&width=150&height=150&format=png`, Final: true, RetryUrl: '' });
    }],
    [/^badges\/list-badges-for-place\/json\/?$/i, (ctx) => sendJson(ctx, 200, { GameBadges: [], FinalPage: true })],
    // Team Create chat (Studio, on the localhost. names): off. The phone's
    // chat (chat.<domain>, lib/mobilechat.js) is on.
    [/^v2\/chat-settings\/?$/i, (ctx) => sendJson(ctx, 200, { chatEnabled: /^chat\.(?!localhost\.?$)[a-z0-9-]+\./i.test(String(ctx.req.headers['x-forwarded-host'] || ctx.publicHost || ctx.req.headers.host || '').replace(/:\d+$/, '')) })],
    [/^universes\/get-universe-places\/?$/i, universePlaces],
    [/^universes\/(\d{1,15})\/cloudeditenabled\/?$/i, cloudEditEnabled],
    [/^universes\/(\d{1,15})\/enablecloudedit\/?$/i, cloudEditToggle(true)],
    [/^universes\/(\d{1,15})\/disablecloudedit\/?$/i, cloudEditToggle(false)],
    [/^universes\/(\d{1,15})\/listcloudeditors\/?$/i, listCloudEditors],
    [/^universes\/(\d{1,15})\/addcloudeditor\/?$/i, cloudEditorChange(true)],
    [/^universes\/(\d{1,15})\/removecloudeditor\/?$/i, cloudEditorChange(false)],
    [/^users\/get-by-username\/?$/i, userByName],
    [/^(?:v1\/)?users?\/(\d{1,15})\/canmanage\/(\d{1,15})\/?$/i, canManage],
    [/^users\/(\d{1,15})\/?$/i, userById],
    [/^ide\/publish\/uploadfromcloudedit\/?$/i, uploadFromCloudEdit],
    // Before joining Team Create, Studio compares its version with the one
    // setup.roblox.com named (and crashes on anything it cannot split):
    // answer with this Studio's own, so it is never "out of date".
    [/^versionqtstudio\/?$/i, (ctx) => send(ctx, 200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }, STUDIO_VERSION_NAME)],
    [/^version-[0-9a-f]{16}-bootstrapperqtstudioversion\.txt$/i, (ctx) => send(ctx, 200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }, STUDIO_FILE_VERSION)],
    // Studio's usage statistics: nothing collects them here.
    [/^(?:game\/report-stats|analytics\/measurement\.ashx|game\/report-event)\/?$/i, (ctx) => send(ctx, 200, { 'Content-Type': 'text/plain' }, '')],
  ];

  return { routes, placeAsset, specialAsset, mayHavePlaceFile, cloudEditLaunch, openedPlace, sessionCookie, uploadPlace: upload };
};
