'use strict';

// Hosting a multiplayer game, shared by host.js (hostGame.bat) and the
// launcher:
//   1. Makes sure RCC can reach the central web server: on this PC directly,
//      or through a local proxy on port 80 when the web server is elsewhere.
//   2. Starts RCCService and submits the game job on a fixed UDP port.
//   3. Lists the game on the web server (with the host key) under its public
//      address and keeps it listed until hosting stops.
//
// startHosting(config, { log }) resolves once the game is listed and returns
// { gameId, publicAddress, players(), stop(reason), stopped }. stop() takes the
// game off the list and stops RCC; "stopped" resolves when hosting has ended
// (stop() called, or RCC exited by itself).

const { spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const dgram = require('dgram');
const dns = require('dns').promises;
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { chatWatchCall } = require('./chatwatch');
const { linkCall } = require('./gamelink');
const { friendJoinCall } = require('./friendjoins');
const sitebadges = require('./sitebadges');
const core = require('./core');
const platform = require('./platform');
const proxy = require('./proxy');

const CONFIG = core.rootPath('config', 'host.json');
const RCC_EXE = core.rootPath('Server', 'RCCService.exe');
// Place files live in the server's content folder (Server/content/places).
const CONTENT = core.rootPath('Server', 'content');
// RCC memory patches run after each start (the .exe on disk is untouched),
// each skipped by its host.json switch set to false:
// - patch-rcc-place-auth.ps1: once RCC has a web address it holds every
//   player as "not authenticated"; this changes that one check.
// - patch-rcc-http-urls.ps1: RCC sends its LuaWebService calls
//   (IsInGroup, GetRankInGroup, IsFriendsWith...) to https:// and then
//   refuses them in its own trust check ("LuaWebService error").
// - patch-rcc-signature.ps1: a 0.300.0.138971 game client (the same build as
//   RCC) reports its own broken code signature (every client here is
//   byte-patched) and RCC disconnects it right after joining; this makes RCC
//   ignore that one report.
const MEMORY_PATCHES = [
  { script: 'patch-rcc-place-auth.ps1', label: 'place-auth patch', skip: 'patchPlaceAuth', consequence: 'players may stay "not authenticated"' },
  { script: 'patch-rcc-http-urls.ps1', label: 'LuaWebService patch', skip: 'patchHttpUrls', consequence: 'group and friend checks in games will fail with "LuaWebService error"' },
  { script: 'patch-rcc-signature.ps1', label: 'signature-report patch', skip: 'patchSignatureCheck', consequence: '0.300 game clients will be disconnected right after joining' },
];
// Each game's RCC listens for SOAP on its own port ("soapPort"; the first
// game uses RCC's default). Several games can run on one PC side by side.
const SOAP_PORT = 64989;
// The name start-server.ps1 gives its job. Servers started here have a job ID
// of their own (startHosting), which game.JobId shows; RCC only answers calls
// that name it.
const STOCK_JOB = 'GameServer';
// The always-on server (dedicated.js) writes this while it runs.
const DEDICATED_PID = path.join(__dirname, '..', 'dedicated.pid');

// PID of the RCCService listening on a SOAP port, or null.
function rccOnPort(port) {
  return platform.listeningPid(port);
}

// Memory in use by a process in MB (its working set), or null.
function processMemoryMB(pid) {
  return platform.processMemoryMB(pid);
}

function processAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

// The always-on server's PID while it runs on this PC, else null.
function dedicatedServerPid() {
  const pid = Number((core.readText(DEDICATED_PID) || '').trim());
  return pid && pid !== process.pid && processAlive(pid) ? pid : null;
}

// "place.rbxlx" or "places/Other.rbxlx" under Server/content -> that path
// with forward slashes, or throws.
function placeFilePath(name) {
  const relative = String(name || 'place.rbxlx').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!/^[\w ()'.-]+(\/[\w ()'.-]+)*\.rbxlx?$/i.test(relative) || relative.split('/').includes('..')) {
    throw new Error(`placeFile "${name}" must be a .rbxlx (or .rbxl) file inside Server\\content`);
  }
  if (!core.isFile(path.join(CONTENT, ...relative.split('/')))) throw new Error(`place file not found: Server\\content\\${relative.replace(/\//g, '\\')}`);
  return relative;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function lanAddress() {
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses || []) {
      if (address.family === 'IPv4' && !address.internal && !/^100\./.test(address.address)) return address.address;
    }
  }
  return '127.0.0.1';
}

function localHostKey() {
  const text = core.readText(core.rootPath('config', 'host-key.txt'));
  if (text === null) return null;
  const line = text.split(/\r\n|\r|\n/).map((value) => value.trim()).find((value) => value !== '' && value[0] !== '#');
  return line || null;
}

function loadConfig() {
  return core.readJsonFile(CONFIG) || {};
}

function saveConfig(config) {
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  fs.writeFileSync(CONFIG, JSON.stringify(config, null, 4) + '\n');
}

function canConnect(port, host, timeoutMs) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

function udpPortFree(port) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    socket.once('error', () => resolve(false));
    socket.bind(port, () => socket.close(() => resolve(true)));
  });
}

async function api(centralUrl, route, body) {
  const response = await fetch(`${centralUrl}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  let data = {};
  try { data = await response.json(); } catch (error) { data = {}; }
  return { status: response.status, data };
}

function xmlEscape(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function xmlUnescape(text) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (all, hex, dec, name) => {
    if (name) return named[name.toLowerCase()];
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
  });
}

// SOAP call to RCC. The game job's Execute stays open while the game runs, so
// that caller does not wait for it; timeoutMs is for short calls.
function soap(action, envelope, timeoutMs, port = SOAP_PORT) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(envelope, 'utf8');
    const request = http.request({
      host: '127.0.0.1',
      port,
      method: 'POST',
      path: '/',
      headers: {
        SOAPAction: `"http://localhost./RCCServiceSoap/${action}"`,
        'Content-Type': 'text/xml; charset=utf-8',
        'Content-Length': body.length,
      },
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    if (timeoutMs) request.setTimeout(timeoutMs, () => request.destroy(new Error('RCC did not answer')));
    request.on('error', reject);
    request.end(body);
  });
}

function executeEnvelope(jobId, name, script) {
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns1="http://localhost./">'
    + `<SOAP-ENV:Body><ns1:Execute><ns1:jobID>${jobId}</ns1:jobID><ns1:script><ns1:name>${name}</ns1:name>`
    + `<ns1:script>${xmlEscape(script)}</ns1:script><ns1:arguments /></ns1:script></ns1:Execute></SOAP-ENV:Body></SOAP-ENV:Envelope>`;
}

function openJobEnvelope(jobId, name, script) {
  return '<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns1="http://localhost./">'
    + `<SOAP-ENV:Body><ns1:OpenJob><ns1:job><ns1:id>${jobId}</ns1:id><ns1:expirationInSeconds>360000</ns1:expirationInSeconds>`
    + `<ns1:category>0</ns1:category><ns1:cores>4</ns1:cores></ns1:job><ns1:script><ns1:name>${name}</ns1:name>`
    + `<ns1:script>${xmlEscape(script)}</ns1:script><ns1:arguments /></ns1:script></ns1:OpenJob></SOAP-ENV:Body></SOAP-ENV:Envelope>`;
}

// The start() call for gameserver.lua. Its 10th argument (baseUrl, a domain)
// and 23rd (protocol) set RCC's ContentProvider base URL, which RCC needs
// for every web request it makes (assets, saves, characters, chat); without
// them its requests have no host and fail RCC's trust check.
// domain null ("rccDomain": "none" in host.json) leaves both nil, as the
// stock launch did.
// The 7th argument is the script timeout (ScriptContext:SetTimeout): a game
// script that runs this many seconds without yielding is stopped, and its
// name logged, instead of freezing the whole server. Without it one stuck
// Lumber Tycoon 2 script hung RCC, so nobody could join (players timed out
// with ClientNetwork_ConnectFailed_Timeout). Roblox's own servers used about
// 10 seconds; "scriptTimeout" in host.json changes it (0 = no limit).
// Runs one of the RCC memory patch scripts (RobloxClient\patch-rcc-*.ps1)
// against the running RCC and logs its last line. On Linux (RCC under Wine)
// lib/rccpatch.js writes the same bytes itself.
function runMemoryPatch(script, pid, exe, label, consequence, log) {
  if (!platform.WINDOWS) {
    try {
      log(`${label}: ${require('./rccpatch').apply(pid, exe, script)}`);
    } catch (error) {
      log(`warning: ${label} failed, ${consequence}: ${error.message}`);
    }
    return;
  }
  const patch = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
    core.rootPath(script), '-ProcessId', String(pid)], { encoding: 'utf8', windowsHide: true });
  const output = `${patch.stdout || ''}\n${patch.stderr || ''}`.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const summary = output.length ? output[output.length - 1] : `exit code ${patch.status}`;
  if (patch.status === 0) log(`${label}: ${summary}`);
  else log(`warning: ${label} failed, ${consequence}: ${output.join(' | ').slice(0, 300)}`);
}

// cloudEdit: matchmakingContextId (20th argument) 3 makes gameserver.lua a
// Team Create server: ConfigureAsCloudEditServer, no game scripts or physics,
// and the place saved to the web server every 5 minutes and on close.
function startCall(placeId, port, domain, scriptTimeout, cloudEdit = false) {
  const args = new Array(23).fill('nil');
  args[0] = String(placeId);
  args[1] = String(port);
  if (scriptTimeout > 0) args[6] = String(scriptTimeout);
  if (cloudEdit) args[19] = '3';
  if (domain !== null) {
    args[9] = JSON.stringify(domain);
    args[22] = '"http://"';
  }
  return `start(${args.join(', ')})`;
}

// FriendService: gameserver.lua only creates it inside "if access ~= nil",
// and start() gets no access key here, so it never existed. Without it RCC
// never asks who is friends with whom (users/filter-friends and
// user/multiget-friend-requests on api.<domain>, answered by
// lib/launcherapi.js), and the player list shows no friend icons and offers
// friend requests to friends.
const FRIEND_SERVICE = 'pcall(function() game:GetService("FriendService") end)\r\n';

// Replication speed. RCC sends join data in steps, DataSendRate a second (30
// by default, 120 at most), and big games (Jailbreak) then load at about
// 54 KB/s once the first burst is through. 120 cut a Jailbreak join on this
// PC from 57 to 37 s. Most of the rest is terrain, which RCC caps at
// DFIntMaxClusterKBPerSecond (40 KB/s) from its settings (lib/routes.js).
const NETWORK_SETTINGS = 'pcall(function() settings().Network.DataSendRate = 120 end)\r\n';

// Downloaded asset files RCC keeps in memory beside what it made of them, in
// MB: 17 to 62 MB less in games with many. Asked again, a file comes from the
// web server on this PC.
const CONTENT_SETTINGS = 'pcall(function() game:GetService("ContentProvider"):SetCacheSize(8) end)\r\n';

// The admins' server console (lib/adminconsole.js); nothing when this PC has
// no accounts or library.
function adminConsoleCall(placeId) {
  try {
    return require('./adminconsole').script(placeId);
  } catch (error) {
    return '';
  }
}

// The anti-cheat (lib/anticheat.js), last: a problem in it must not stop
// anything else. Without a key the server cannot report or be told who to kick.
function antiCheatCall(placeId, domain, joinKey) {
  try {
    return require('./anticheat').script(placeId, domain, joinKey);
  } catch (error) {
    return 'print("[host] anticheat: not running, its script could not be made")';
  }
}

// GamePassService:PlayerHasPass asks this address (answered by
// lib/ownership.js: passes the player bought). gameserver.lua never sets
// it, so RCC had none and every PlayerHasPass failed ("LuaWebService error").
function gamePassCall(domain) {
  if (domain === null) return '';
  const url = `http://${domain}/Game/GamePass/GamePassHandler.ashx?Action=HasPass&UserID=%d&PassID=%d`;
  return `pcall(function() game:GetService("GamePassService"):SetPlayerHasPassUrl(${JSON.stringify(url)}) end)\r\n`;
}

// Developer products in a game that never sets MarketplaceService.ProcessReceipt:
// the engine approves every receipt itself, and the player has paid for
// nothing. This answer leaves the receipt open, and lib/marketplace.js gives
// the Robux back after an hour. It runs before start(): the game's own
// handler, whenever it is set, takes its place. After start() the scripts may
// have set theirs already, and this would undo it.
const RECEIPT_CALL = [
  'pcall(function()',
  '  game:GetService("MarketplaceService").ProcessReceipt = function(receipt)',
  '    print("[host] product " .. tostring(receipt.ProductId) .. " bought by " .. tostring(receipt.PlayerId) .. ": no script handles purchases yet, the receipt stays open")',
  '    return Enum.ProductPurchaseDecision.NotProcessedYet',
  '  end',
  'end)',
  '',
].join('\r\n');

// math.random is the C library's rand(), which starts at the same place in
// every process: a game that never calls math.randomseed got the same
// "random" map after each server start. The numbers belong to the thread that
// asks, and game scripts run on RCC's scheduler thread, not on the one that
// begins this script; wait() moves it there.
const randomCall = () => `wait() math.randomseed(${crypto.randomInt(1, 2 ** 31 - 1)})\r\n`;

// BadgeService's addresses (answered by lib/badges.js via routes.js).
// gameserver.lua sets them only "if access ~= nil" (start() gets no access
// key here) and empties IsBadgeLegal's, so UserHasBadge and AwardBadge failed
// (Clone Tycoon 2 stopped setting up players). Runs after start().
function badgeCall(domain) {
  if (domain === null) return '';
  const url = (call, query) => JSON.stringify(`http://${domain}/Game/Badge/${call}.ashx?${query}`);
  return 'pcall(function() local b = game:GetService("BadgeService")'
    + ` b:SetHasBadgeUrl(${url('HasBadge', 'UserID=%d&BadgeID=%d')})`
    + ` b:SetAwardBadgeUrl(${url('AwardBadge', 'UserID=%d&BadgeID=%d&PlaceID=%d')})`
    + ` b:SetIsBadgeDisabledUrl(${url('IsBadgeDisabled', 'BadgeID=%d&PlaceID=%d')})`
    + ` b:SetIsBadgeLegalUrl(${url('IsBadgeLegal', 'BadgeID=%d')}) end)\r\n`;
}

// "Player data" (Player:LoadNumber/SaveNumber, before DataStores): the engine
// loads and saves it only when the server's start script says where. Without
// this, Player:WaitForDataReady() never returns and games that wait for it
// hang (Flood Escape's points, Natural Disaster Survival's records).
// An answer that fails counts as "no data" for the engine, and the save on
// leaving would then wipe the real one: LoadData waits until the web server
// answers. Runs before start(): the engine calls the handler connected last
// first, so what a game saves in its own PlayerRemoving is still sent.
function playerDataCall(placeId, domain) {
  if (domain === null) return '';
  const url = JSON.stringify(`http://${domain}/persistence/player?placeId=${encodeURIComponent(placeId)}&userId=%d`);
  return [
    'pcall(function()',
    '  local players = game:GetService("Players")',
    `  players:SetLoadDataUrl(${url})`,
    `  players:SetSaveDataUrl(${url})`,
    `  local url = ${url}`,
    '  local function load(p)',
    '    while p.Parent do',
    '      if pcall(function() game:HttpGet(string.format(url, p.userId), true) end) then pcall(function() p:LoadData() end) return end',
    '      wait(2)',
    '    end',
    '  end',
    '  players.PlayerAdded:connect(load)',
    '  players.PlayerRemoving:connect(function(p) pcall(function() p:SaveData() end) end)',
    '  for _, p in pairs(players:GetPlayers()) do load(p) end',
    'end)',
    '',
  ].join('\r\n');
}

// Newer games (2018 on) put their menus in PlayerGui before the player has a
// character; the 2017 engine makes PlayerGui only with the first character.
// In games that spawn characters themselves (CharacterAutoLoads off, e.g.
// after a Play button in a menu) the menu then never shows and nobody can
// spawn. A character is loaded for a moment when such a player joins, which
// gives them a PlayerGui with the game's GUIs, then taken away again.
const PLAYERGUI_HOOK = [
  'pcall(function()',
  '  local players = game:GetService("Players")',
  '  players.PlayerAdded:connect(function(p)',
  '    if players.CharacterAutoLoads then return end',
  '    wait(1)',
  '    if p.Parent and not p.Character and not p:FindFirstChild("PlayerGui") then',
  '      pcall(function() p:LoadCharacter() end)',
  '      local c = p.Character',
  '      if c then c:Destroy() end',
  '    end',
  '  end)',
  'end)',
].join('\r\n');

// RCC lets in whoever connects: it never checks the join script's
// ClientTicket, and a player's user ID is the client's word, so a patched
// client could join as anyone. Each game server gets a random key, sent with
// its registration, and asks the web server with it whether each joining
// player was handed a join script for this server (lib/games.js checkJoin,
// /game/join-check); anyone else is kicked. A few tries in case the web
// server is slow to answer; no answer at all also kicks.
function joinCheckCall(domain, joinKey) {
  if (domain === null || !joinKey) return '';
  const url = JSON.stringify(`http://${domain}/game/join-check?key=${joinKey}&userId=`);
  return [
    'pcall(function()',
    '  local players = game:GetService("Players")',
    `  local url = ${url}`,
    '  local function check(p)',
    '    local answer = nil',
    '    for i = 1, 3 do',
    '      local ok, text = pcall(function() return game:HttpGet(url .. tostring(p.userId), true) end)',
    '      if ok and type(text) == "string" then answer = text break end',
    '      wait(1)',
    '    end',
    '    if answer == "ok" then return end',
    '    print("[host] join check: " .. p.Name .. " (" .. tostring(p.userId) .. ") got " .. tostring(answer or "no answer") .. ", kicked")',
    '    local why = answer == "banned" and "Your account is banned. Open the launcher or rbx2017.com to read why."',
    '      or answer and answer:match("^why (.+)") or "Join this game from the launcher or rbx2017.com."',
    '    pcall(function() p:Kick(why) end)',
    '  end',
    '  players.PlayerAdded:connect(check)',
    '  for _, p in pairs(players:GetPlayers()) do coroutine.wrap(check)(p) end',
    'end)',
  ].join('\r\n');
}

// game.CreatorId and CreatorType for a library place (places.creatorOf): its
// Studio owner, or the imported game's original Roblox creator, so scripts
// that check the creator (admin commands, "is this the real game") see the
// same one as the client (game/join.php). Nothing for other places.
function creatorCall(placeId) {
  let creator = null;
  try {
    const places = require('./places');
    if (places.exists()) creator = places.creatorOf(places.load().places[String(placeId)]);
  } catch (error) { /* no place library on this PC */ }
  if (!creator || !(creator.id > 0)) return '';
  return `pcall(function() game:SetCreatorID(${Math.floor(creator.id)}, Enum.CreatorType.${creator.type === 'Group' ? 'Group' : 'User'}) end)\r\n`;
}

// game.VIPServerId for a reserved server (lib/reservedservers.js), before the
// place's own scripts run. Its owner is 0: that is how games tell it from a
// player's private server.
function reservedCall(id) {
  return id ? `pcall(function() game:SetVIPServerId(${JSON.stringify(String(id))}) game:SetVIPServerOwnerId(0) end)\r\n` : '';
}

// Runs after start(). RCC dresses characters itself: it asks avatar-fetch
// (lib/routes.js) for each player's R6 or R15 body and what they wear, makes
// the character and fires Player.CharacterAppearanceLoaded. This
//   - marks each dressed character with a BoolValue __2017Dressed, which
//     scripts converted by lib/luacompat.js wait for (Jailbreak gives police
//     their items, and prisoners their clothes, once a player is dressed);
//   - dresses a character RCC left bare after 12 s, the way older servers did:
//     the legacy appearance list (game/characterappearance.ashx) applied with
//     LoadCharacterAppearance. That happens where RCC cannot reach
//     avatar-fetch ("Trust check failed"). Not in games that turn avatars off,
//     for good or only while they spawn a character, so it looks both when the
//     character appears and at the end;
//   - renames a player to "Name_" and back once: with the place-auth patch a
//     joining client gets its player object before RCC names it, and would go
//     on showing "Player". Both in the same moment, or the chat takes the
//     player in as "Name_" and loses what they type; and before any game
//     script runs on their client, as some anti-cheats kick for a new name.
//     (The client's own top bar can still say "Player": it reads the name
//     once, sometimes before the engine has set it. See JOIN_ANSWER_MS in
//     lib/routes.js; after a teleport it nearly always does.)
const APPEARANCE_HOOK = `pcall(function()
local usable = {
	Accessory = true, Hat = true, Shirt = true, Pants = true, ShirtGraphic = true,
	CharacterMesh = true, Decal = true, SpecialMesh = true, BodyColors = true,
}
local function mark(c)
	pcall(function()
		if c and not c:FindFirstChild("__2017Dressed") then
			local m = Instance.new("BoolValue") m.Name = "__2017Dressed" m.Value = true m.Parent = c
		end
	end)
end
local function dress(player, c)
	local ok, list = pcall(function()
		return game:HttpGet("http://localhost./game/characterappearance.ashx?userId=" .. tostring(player.userId), true)
	end)
	if not ok then
		print("[host] no appearance list for " .. player.Name .. ": " .. tostring(list))
		return
	end
	local applied, failed = 0, 0
	for url in string.gmatch(list, "[^;]+") do
		local loaded, objects = pcall(function() return game:GetObjects(url) end)
		if not loaded then failed = failed + 1 end
		for _, object in pairs(loaded and objects or {}) do
			if usable[object.ClassName] and player.Character == c then
				if pcall(function() player:LoadCharacterAppearance(object) end) then applied = applied + 1 else failed = failed + 1 end
			end
		end
	end
	print("[host] dressed " .. player.Name .. ": " .. applied .. " items, " .. failed .. " could not load")
end
local function bare(c)
	for _, x in pairs(c:GetChildren()) do
		if x.ClassName == "BodyColors" then return false end
	end
	return true
end
-- False in games that turn Roblox avatars off.
local function wanted(player)
	local on = true
	pcall(function() on = game:GetService("StarterPlayer").LoadCharacterAppearance and player.CanLoadCharacterAppearance end)
	return on
end
local function came(player, c, dressed)
	local t = 0
	while t < 12 do
		if c:FindFirstChild("__2017Dressed") then return end
		t = t + wait(0.25)
		if player.Character ~= c or not c.Parent then return end
	end
	if dressed and wanted(player) and bare(c) then dress(player, c) end
	mark(c)
end
local function refreshName(player)
	local name = player.Name
	for _ = 1, 60 do
		if name ~= "" and name ~= "Player" then break end
		wait()
		name = player.Name
	end
	if pcall(function() player.Name = name .. "_" end) then
		pcall(function() player.Name = name end)
	end
end
local function watch(player)
	player.CharacterAppearanceLoaded:connect(mark)
	local function watchCharacter(c)
		local dressed = wanted(player)
		spawn(function() came(player, c, dressed) end)
	end
	player.CharacterAdded:connect(watchCharacter)
	if player.Character then watchCharacter(player.Character) end
	spawn(function() refreshName(player) end)
end
game:GetService("Players").PlayerAdded:connect(watch)
for _, player in pairs(game:GetService("Players"):GetPlayers()) do watch(player) end
end)`;

// The 64-bit Android app does not know GuiObject.SizeFromContents and sends
// true for it on every GUI object it makes. Without FilteringEnabled what its
// player's scripts put into the world (signs above the head) reaches everyone,
// and a PC client then sizes it by its contents: at best a wrong picture, at
// worst the client stands still. The server takes it back before it goes on.
// (The server itself does no such sizing: rccSettings in lib/routes.js.)
const GUI_SIZE_HOOK = `pcall(function()
	if workspace.FilteringEnabled then return end
	workspace.DescendantAdded:connect(function(o)
		if o:IsA("GuiObject") and o.SizeFromContents then o.SizeFromContents = false end
	end)
end)`;

// All scripts of a place start in one step. When that takes longer than the
// script timeout, RCC drops every script still waiting, its own chat script
// among them (a slow PC, a big place). So the start may take a minute, and the
// limit comes 5 seconds after it.
const START_TIMEOUT = 60;
function scriptTimeoutCall(scriptTimeout) {
  if (!(scriptTimeout > 0 && scriptTimeout < START_TIMEOUT)) return '';
  return `delay(5, function() pcall(function() game:GetService("ScriptContext"):SetTimeout(${scriptTimeout}) end) end)\r\n`;
}

// A process that was killed by a signal (out of memory) has no exit code.
const ended = (child) => child.exitCode !== null || child.signalCode !== null;
const howEnded = (child) => (child.signalCode ? `killed by ${child.signalCode}` : `exit code ${child.exitCode}`);

function startRccExe(exe, soapPort, placeId) {
  const child = platform.spawnExe(exe, [String(soapPort), '-Console', '-Start', '-verbose', `-PlaceId:${placeId}`], {
    cwd: path.dirname(exe),
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.on('error', () => {}); // rccReady sees it never answer
  return child;
}

// Its SOAP port is open; false after 30 seconds, or when it ended before.
async function rccReady(child, soapPort) {
  const until = Date.now() + 30000;
  while (Date.now() < until && child.pid !== undefined && !ended(child)) {
    await sleep(100);
    if (await canConnect(soapPort, '127.0.0.1', 400)) return !ended(child);
  }
  return false;
}

// Same job as start-server.ps1: open it (jobId: its name), then run gameserver.lua,
// which loads rbxasset://place.rbxlx (Server/content/place.rbxlx) unless the
// game names another place file.
// cloudEdit: { saveUrl } for a Team Create server (saveUrl: where RCC posts
// the place; it carries the place ID and the token the web server checks).
// maxPlayers: RCC turns away players past it.
// joinKey: the key the server checks its players with (joinCheckCall).
// reservedId: its id, when a game reserved this server.
async function startGameJob(jobId, placeId, port, domain, scriptTimeout, log, soapPort = SOAP_PORT, placeFile = 'place.rbxlx', cloudEdit = null, maxPlayers = null, joinKey = null, reservedId = null) {
  const open = await soap('OpenJob', openJobEnvelope(jobId, 'Bootstrap', 'return true'), 15000, soapPort);
  if (open.status < 200 || open.status >= 300) throw new Error(`RCC rejected OpenJob (HTTP ${open.status})`);

  let source = fs.readFileSync(core.rootPath('Server', 'gameserver.lua'), 'latin1');
  if (placeFile !== 'place.rbxlx') source = source.split('rbxasset://place.rbxlx').join(`rbxasset://${placeFile}`);
  if (cloudEdit) {
    const stock = 'game:SetServerSaveUrl(dataUrl .. "/ide/publish/UploadFromCloudEdit")';
    if (!source.includes(stock)) throw new Error('Server/gameserver.lua has no cloud edit save line');
    source = source.split(stock).join(`game:SetServerSaveUrl(${JSON.stringify(cloudEdit.saveUrl)})`);
  }
  // Nobody is moderated in a file someone plays on their own PC.
  const watched = !core.OFFLINE;
  // No characters on a Team Create server, so no avatar code.
  // Players.MaxPlayers is read-only to this script; MaxPlayersInternal (set
  // before and after the place loads, in case the place file has its own) is not.
  const limit = !cloudEdit && Number(maxPlayers) >= 1
    ? `pcall(function() game:GetService("Players").MaxPlayersInternal = ${Math.round(Number(maxPlayers))} end)\r\n` : '';
  const script = `${source}\r\n${NETWORK_SETTINGS}${CONTENT_SETTINGS}${creatorCall(placeId)}${reservedCall(reservedId)}${cloudEdit ? '' : FRIEND_SERVICE + gamePassCall(domain) + RECEIPT_CALL + randomCall() + playerDataCall(placeId, domain)}${limit}${startCall(placeId, port, domain, scriptTimeout > 0 ? Math.max(scriptTimeout, START_TIMEOUT) : scriptTimeout, Boolean(cloudEdit))}\r\n${scriptTimeoutCall(scriptTimeout)}${limit}${cloudEdit ? '' : `${badgeCall(domain)}${APPEARANCE_HOOK}\r\n${PLAYERGUI_HOOK}\r\n${GUI_SIZE_HOOK}\r\n${friendJoinCall(domain)}\r\n${joinCheckCall(domain, joinKey)}\r\n${linkCall(domain, joinKey)}\r\n${watched ? `${chatWatchCall(domain, joinKey)}\r\n${sitebadges.watchCall(domain, joinKey)}` : ''}\r\n${adminConsoleCall(placeId)}\r\n${watched ? antiCheatCall(placeId, domain, joinKey) : ''}`}\r\n`;
  soap('Execute', executeEnvelope(jobId, 'GameServer', script), 0, soapPort).then((result) => {
    if (result.status < 200 || result.status >= 300) log(`RCC answered the game job with HTTP ${result.status}`);
  }, (error) => log(`game job connection ended: ${error.code || error.message}`));
}

// Names of the players in the game, or null when RCC does not answer.
async function rccPlayers(soapPort = SOAP_PORT, jobId = STOCK_JOB) {
  const lua = 'local n = {} for _, x in pairs(game:GetService("Players"):GetPlayers()) do table.insert(n, x.Name) end return table.concat(n, "\\n")';
  try {
    const result = await soap('Execute', executeEnvelope(jobId, 'Players', lua), 8000, soapPort);
    const match = /<ns1:value>([\s\S]*?)<\/ns1:value>/.exec(result.body);
    if (!match) return result.status === 200 ? [] : null;
    // SOAP escapes the newlines between names as &#xA;.
    return xmlUnescape(match[1]).split('\n').map((name) => name.trim()).filter(Boolean);
  } catch (error) {
    return null;
  }
}

// Ends a player's connection to a game server and waits until they are gone,
// limitMs at most: how long that took, or null when they were not in it.
// Not Player:Kick(): with a message it takes a second and then ends whichever
// connection has that user ID, their next window's too. A busy RCC may run
// this long after it gave up here, when that window can be in: past the limit
// it does nothing (os.time() is this PC's clock too).
async function takeOutPlayer(soapPort, jobId, userId, limitMs) {
  const from = Date.now();
  const until = from + limitMs;
  const lua = [
    `if os.time() >= ${Math.floor(until / 1000)} then return 0 end`,
    'local n = 0',
    `for _, p in pairs(game:GetService("Players"):GetPlayers()) do if p.userId == ${Number(userId)} then n = n + 1 end end`,
    'if n > 0 then',
    '  for _, r in pairs(game:GetService("NetworkServer"):GetChildren()) do',
    `    pcall(function() if r:GetPlayer().userId == ${Number(userId)} then r:CloseConnection() end end)`,
    '  end',
    'end',
    'return n',
  ].join('\r\n');
  let found = false;
  try {
    while (Date.now() < until) {
      const result = await soap('Execute', executeEnvelope(jobId, 'TakeOut', lua), until - Date.now(), soapPort);
      if (!(Number((/<ns1:value>(\d+)<\/ns1:value>/.exec(result.body) || [])[1]) > 0)) break;
      found = true;
      await sleep(50);
    }
  } catch (error) { /* RCC not answering: the join goes on */ }
  return found ? Date.now() - from : null;
}

function resolvePublicAddress(address, log) {
  // "tailscale:<port>" stands for this PC's Tailscale address.
  const tailscale = /^tailscale:(\d{1,5})$/i.exec(String(address || ''));
  if (!tailscale) return address;
  const ip = core.tailscaleIPv4();
  if (ip) return `${ip}:${tailscale[1]}`;
  // Behind the VPS relay, players get the public name instead (publicnet.js).
  if (!require('./publicnet').tunnelAddress()) log('warning: Tailscale is not connected, so only this PC can join. Connect Tailscale and start hosting again.');
  return `127.0.0.1:${tailscale[1]}`;
}

function fixedDomain(config, site) {
  if (String(config.rccDomain).toLowerCase() === 'none') return null;
  return /^[A-Za-z0-9.-]+$/.test(String(config.rccDomain || '')) ? config.rccDomain : site ? `m.${site}` : 'localhost.';
}

// The domain RCC uses for its own web server, or null for the localhost. names.
// Radon's, on a machine where those names lead to itself: the server's
// /etc/hosts says so (tools/linux/setup-linux-server.sh). Anywhere else they
// would leave the machine, and come back as a stranger's.
// All of them, or none: without gamepersistence, for one, no game could save.
const SITE_NAMES = ['m', 'api', 'assetgame', 'gamepersistence', 'data', 'clientsettings.api',
  'versioncompatibility.api', 'ephemeralcounters.api'];
async function siteDomain(config) {
  if (platform.WINDOWS || config.rccDomain) return null;
  const { DOMAIN } = require('./addresses');
  const found = await Promise.all(SITE_NAMES.map((name) => dns.lookup(`${name}.${DOMAIN}`, { family: 4 }).catch(() => null)));
  return found.every((entry) => entry && proxy.isLoopbackHost(entry.address)) ? DOMAIN : null;
}

async function startHosting(rawConfig, { log = console.log, startRcc = true, dedicated = false } = {}) {
  const config = Object.assign({}, rawConfig);
  config.centralUrl = proxy.normalizeCentralUrl(config.centralUrl);
  if (config.centralUrl === null) throw new Error('the web server address is not valid');
  const gamePort = Number(config.gamePort) || 53640;
  const soapPort = Number(config.soapPort) || SOAP_PORT;
  const placeId = core.decimal(String(config.placeId || '')) ? String(config.placeId) : '1818';
  const placeFile = placeFilePath(config.placeFile);
  if (!dedicated && startRcc && dedicatedServerPid()) {
    throw new Error('the always-on server (startServer.bat) is running on this PC and hosts its games; stop it first to host from here');
  }
  const local = proxy.centralIsLocalPort80(config.centralUrl);
  const hostKey = local ? localHostKey() : config.hostKey;
  if (!hostKey) throw new Error(local ? 'no host key yet: start the web server once so it creates config/host-key.txt' : 'enter the host key from config/host-key.txt on the web server PC');

  // The game server's key for checking its players (joinCheckCall); none on a
  // Team Create server, which only Studio joins.
  const joinKey = config.cloudEdit ? null : crypto.randomBytes(16).toString('hex');
  // game.JobId: the always-on server's own ID for this server (also its ID in
  // the game list), so saves locked by one server are not taken by another.
  const jobId = /^[0-9a-f]{16,32}$/.test(String(config.jobId || '')) ? config.jobId : crypto.randomBytes(8).toString('hex');
  let localProxy = null;
  let rcc = null;
  const cleanup = () => {
    if (rcc && !ended(rcc)) platform.killTree(rcc.pid);
    if (localProxy) localProxy.close();
  };

  try {
    // 1. Web access for RCC ----------------------------------------------------
    if (local) {
      if (!(await canConnect(80, '127.0.0.1', 1500))) throw new Error('the web server is not running on this PC; start it first');
    } else {
      localProxy = await proxy.startProxy(config.centralUrl, log);
      log(`forwarding RCC's web requests to ${config.centralUrl}`);
    }
    try {
      const list = await fetch(`${config.centralUrl}/api/games`, { signal: AbortSignal.timeout(40000) });
      if (!list.ok) throw new Error(`HTTP ${list.status}`);
    } catch (error) {
      throw new Error(`could not reach the web server at ${config.centralUrl}: ${error.cause && error.cause.code ? error.cause.code : error.message}`);
    }
    // RCC builds api.localhost., data.localhost. and similar names itself.
    const missing = [];
    for (const name of platform.hostsNames(['api.localhost', 'data.localhost', 'versioncompatibility.api.localhost'])) {
      try {
        const resolved = await dns.lookup(name);
        if (!proxy.isLoopbackHost(resolved.address)) missing.push(`${name} (points at ${resolved.address})`);
      } catch (error) {
        missing.push(name);
      }
    }
    if (missing.length > 0) {
      log(`warning: ${missing.join(', ')} not set up on this PC, so RCC cannot accept players or load characters.`);
      log(platform.WINDOWS ? '         Add the hosts entries once (Setup, or addHostsEntries.bat).'
        : '         Add them to /etc/hosts, with and without the final dot (tools/linux/setup-linux-server.sh does).');
    }

    // 2. RCCService ------------------------------------------------------------
    if (startRcc) {
      const noWine = platform.wineProblem();
      if (noWine) throw new Error(noWine);
      if (!core.isFile(RCC_EXE)) throw new Error(`RCCService not found at ${RCC_EXE}`);
      // RCC exits at once when started through a junction (sandbox copies
      // link their folders), so it runs from its real path.
      const rccExe = fs.realpathSync.native(RCC_EXE);
      // Only an RCC on this game's own SOAP port is replaced; other games'
      // RCCs on this PC keep running.
      const previous = rccOnPort(soapPort);
      if (previous) {
        log(`stopping a previous RCCService (SOAP port ${soapPort})...`);
        platform.killTree(previous);
      }
      // taskkill returns before the process is gone and its ports are released.
      let portFree = false;
      for (let i = 0; i < 40; i++) {
        portFree = !(previous && processAlive(previous)) && !(await canConnect(soapPort, '127.0.0.1', 300)) && await udpPortFree(gamePort);
        if (portFree) break;
        await sleep(250);
      }
      if (previous && processAlive(previous)) throw new Error('a previous RCCService is still running and could not be stopped (if hostGame.bat started it, close that window)');
      if (await canConnect(soapPort, '127.0.0.1', 300)) throw new Error(`TCP port ${soapPort} (RCC's SOAP port) is already in use by another program`);
      if (!portFree) throw new Error(`UDP port ${gamePort} is already in use by another program`);
      log(`starting RCCService (place ${placeId}${placeFile !== 'place.rbxlx' ? `, ${placeFile}` : ''}, SOAP port ${soapPort})...`);
      // On Linux through Wine (lib/platform.js); the PID is RCC's own either
      // way. There a copy whose memory the servers share goes first
      // (lib/rccpatch.js), and the exe itself when that does not start.
      const { sharedExe, dropShared } = require('./rccpatch');
      let site = local ? await siteDomain(config) : null;
      let exe = platform.WINDOWS ? rccExe : sharedExe(rccExe, site);
      if (exe === rccExe) site = null;
      for (;;) {
        rcc = startRccExe(exe, soapPort, placeId);
        if (await rccReady(rcc, soapPort)) break;
        if (exe === rccExe) throw new Error(ended(rcc) ? `RCCService stopped at once (${howEnded(rcc)})` : `RCCService did not open its SOAP port ${soapPort}`);
        log(`warning: ${path.basename(exe)} did not start; using RCCService.exe itself`);
        if (!ended(rcc)) platform.killTree(rcc.pid);
        dropShared(rccExe);
        exe = rccExe;
        site = null;
        await sleep(1000);
      }
      for (const patch of MEMORY_PATCHES) {
        if (config[patch.skip] !== false) runMemoryPatch(patch.script, rcc.pid, exe, patch.label, patch.consequence, log);
      }
      const domain = fixedDomain(config, site);
      const scriptTimeout = config.scriptTimeout === undefined ? 10 : Number(config.scriptTimeout) || 0;
      await startGameJob(jobId, placeId, gamePort, domain, scriptTimeout, log, soapPort, placeFile, config.cloudEdit || null, config.maxPlayers || null, joinKey, config.reservedId || null);
      log(`game job submitted on UDP port ${gamePort} (RCC web address ${domain === null ? 'not set' : `http://${domain}/`}, script timeout ${scriptTimeout ? `${scriptTimeout} s` : 'off'})`);
      // gameserver.lua loads the place first (game:Load) and only then takes
      // players (NetworkServer:Start on the game port): a big place takes a
      // minute or more. Listed before that, the first players to join fail to
      // connect, so the game is listed once RCC holds its game port.
      const loadStarted = Date.now();
      const loadLimit = (Number(config.loadTimeoutSeconds) || 600) * 1000;
      while (await udpPortFree(gamePort)) {
        if (ended(rcc)) throw new Error(`RCCService stopped while loading the place (${howEnded(rcc)})`);
        if (Date.now() - loadStarted > loadLimit) throw new Error(`RCC did not finish loading the place within ${Math.round(loadLimit / 1000)} seconds`);
        await sleep(500);
      }
      log(`place loaded in ${Math.round((Date.now() - loadStarted) / 1000)} s; RCC takes players on UDP port ${gamePort}`);
    }
  } catch (error) {
    cleanup();
    throw error;
  }

  // 3. List the game (not a Team Create server: only Studio joins those) ----------
  const publicAddress = resolvePublicAddress(config.publicAddress || `${lanAddress()}:${gamePort}`, log);
  const fields = { key: hostKey, name: config.gameName || `${os.hostname()}'s game`, placeId, address: publicAddress };
  // The always-on server's own job ID (kept when it registers again), private
  // server and player limit (lib/games.js).
  if (config.jobId) fields.jobId = config.jobId;
  if (config.privateId) fields.privateId = config.privateId;
  if (config.maxPlayers) fields.maxPlayers = config.maxPlayers;
  if (joinKey && startRcc) fields.joinKey = joinKey;
  // Where a web server on this PC reaches the game's RCC (games.takeOut).
  if (joinKey && startRcc && local) fields.rcc = { port: soapPort, jobId };
  const listed = !config.cloudEdit;
  let gameId = null;
  let heartbeatSeconds = 15;
  const registerGame = async () => {
    if (!listed) return;
    const result = await api(config.centralUrl, '/api/games/register', fields);
    if (result.status !== 200) throw new Error(`the web server refused the game: ${result.data.error || `HTTP ${result.status}`}`);
    gameId = result.data.id;
    heartbeatSeconds = result.data.heartbeatSeconds || 15;
  };
  try {
    await registerGame();
  } catch (error) {
    cleanup();
    throw error;
  }
  if (listed) log(`listed "${fields.name}" as game ${gameId}; players join at ${publicAddress}`);

  let stopping = false;
  let resolveStopped;
  const stopped = new Promise((resolve) => { resolveStopped = resolve; });
  const timer = setInterval(async () => {
    if (!listed) return;
    try {
      const result = await api(config.centralUrl, `/api/games/${gameId}/heartbeat`, { key: hostKey });
      if (stopping) return;
      if (result.status === 404) {
        await registerGame();
        log(`listed again as game ${gameId} (the web server had restarted)`);
      } else if (result.status !== 200) {
        log(`web server answered the check-in with HTTP ${result.status}`);
      }
    } catch (error) {
      log(`could not reach the web server: ${error.cause && error.cause.code ? error.cause.code : error.message}`);
    }
  }, heartbeatSeconds * 1000);

  // Kicks everyone with a message so the game saves them as they leave
  // (Lumber Tycoon 2 saves on PlayerRemoving), then waits for those saves.
  const savePlayers = async (message, waitSeconds) => {
    const lua = `local n = 0 for _, p in pairs(game:GetService("Players"):GetPlayers()) do n = n + 1 pcall(function() p:Kick(${JSON.stringify(String(message))}) end) end return n`;
    let kicked = 0;
    try {
      const result = await soap('Execute', executeEnvelope(jobId, 'Kick', lua), 10000, soapPort);
      kicked = Number((/<ns1:value>(\d+)<\/ns1:value>/.exec(result.body) || [])[1]) || 0;
    } catch (error) {
      return; // RCC not answering: nothing more to save
    }
    if (kicked === 0) return;
    log(`saving ${kicked} player${kicked === 1 ? '' : 's'} before stopping...`);
    for (let i = 0; i < 20; i++) {
      const left = await rccPlayers(soapPort, jobId);
      if (left === null || left.length === 0) break;
      await sleep(1000);
    }
    await sleep(Math.max(0, Number(waitSeconds) || 10) * 1000);
  };

  // stop(reason, { kickMessage, saveWaitSeconds }): with kickMessage, players
  // are saved first. "stopped" resolves with { crashed }: true when RCC ended
  // by itself.
  let crashed = false;
  const stop = async (reason = 'stopping...', options = {}) => {
    if (stopping) return stopped;
    stopping = true;
    log(reason);
    clearInterval(timer);
    if (gameId) {
      try { await api(config.centralUrl, `/api/games/${gameId}/close`, { key: hostKey }); } catch (error) { /* offline */ }
    }
    if (options.kickMessage && rcc && !ended(rcc)) await savePlayers(options.kickMessage, options.saveWaitSeconds);
    cleanup();
    resolveStopped({ crashed });
    return stopped;
  };
  if (rcc) {
    const gone = () => {
      if (stopping) return;
      crashed = true;
      stop(`RCCService stopped by itself (${howEnded(rcc)}); taking the game off the list.`);
    };
    rcc.on('exit', gone);
    if (ended(rcc)) gone(); // while the game was being listed
  }

  // True when RCC answers a trivial script within the time limit.
  const ping = async (timeoutMs = 15000) => {
    try {
      const result = await soap('Execute', executeEnvelope(jobId, 'Ping', 'return 1'), timeoutMs, soapPort);
      return result.status === 200;
    } catch (error) {
      return false;
    }
  };

  // Team Create: has RCC post the place to the web server now (its save
  // address); true when RCC ran it.
  const saveNow = async (timeoutMs = 60000) => {
    try {
      const result = await soap('Execute', executeEnvelope(jobId, 'Save', 'game:ServerSave() return 1'), timeoutMs, soapPort);
      return result.status === 200;
    } catch (error) {
      return false;
    }
  };

  // Before an empty server stops: off the list, so that nobody is sent here any
  // more, unless somebody is on their way (lib/games.js closeUnlessExpected)
  // -> true when it may stop. Not while the web server can't say.
  const closeUnlessExpected = async () => {
    if (!listed) return true;
    try {
      const answer = await api(config.centralUrl, `/api/games/${gameId}/close`, { key: hostKey, unlessExpected: true });
      return answer.status === 200 && !answer.data.expected;
    } catch (error) {
      return false;
    }
  };

  return {
    get gameId() { return gameId; },
    closeUnlessExpected,
    saveNow,
    publicAddress,
    placeId,
    soapPort,
    gamePort,
    pid: rcc ? rcc.pid : null,
    players: () => rccPlayers(soapPort, jobId),
    memoryMB: () => (rcc ? processMemoryMB(rcc.pid) : null),
    ping,
    stop,
    stopped,
  };
}

module.exports = {
  startHosting, startGameJob, rccReady, howEnded, loadConfig, saveConfig, localHostKey, lanAddress, rccPlayers, takeOutPlayer, rccOnPort, processAlive,
  dedicatedServerPid, CONFIG, SOAP_PORT, DEDICATED_PID, SITE_NAMES,
};
