'use strict';

// Pokemon Brick Bronze (a copy). The Battle Colosseum and the Trade Resort are
// the same file in two places of their own; the game tells them apart by number.
// Fill in what our server gave them, then upload this file to all three places.
// -1: there is no such place yet.
const MAIN = 2039;
const COLOSSEUM = 2058;
const RESORT = 2059;

// The game's own animations are private: people stood like statues. These are
// Roblox's R6 ones.
const ANIMATIONS = [
  ['IntroSit = 6876023117', 'IntroSit = 178130996'],
  ['NPCIdle = 7218160831', 'NPCIdle = 180435571'],
  ['NPCWalk = 7218162079', 'NPCWalk = 180426354'],
  ['NPCWave = 7101241660', 'NPCWave = 128777973'],
  ['NPCDance1 = 7101335143', 'NPCDance1 = 182435998'],
  ['NPCDance2 = 7101342552', 'NPCDance2 = 182436842'],
  ['NPCDance3 = 7101335143', 'NPCDance3 = 182436935'],
  ['\tRun = 7101195399', '\tRun = 180426354'],
  ['\tSit = 7218498299', '\tSit = 178130996'],
  ['    RodIdle = 6876033942', '    RodIdle = 182393478'],
  ['ThrowBall = 7117807571', 'ThrowBall = 129967390'],
];

module.exports = {
  game: 'Pokemon Brick Bronze',
  marks: ['PlayerDataService', 'RorianBraviary', 'FontDisplayService'],
  // Exp. Share, More Boxes, the four charms, Stat Viewer and Three Stamps
  passes: [17791149, 17791324, 17791636, 17791662, 17791697, 17456705, 17791598, 15018932],
  place: [
    // Chat commands and gifts for people named in the scripts: whoever registers
    // such a name here makes any Pokemon.
    { name: 'free Pokemon by name', kind: 'remove', at: 'StarterPack', className: 'Script', objectName: 'Spawner, Item Giver, Games\'s Spawner*, giveme' },
    { name: 'free passes by number', kind: 'script', at: 'StarterPack', script: 'Gamepasses', regex: true, find: '^local whitelisted = \\{[^}]*\\}', replace: 'local whitelisted = {}' },
    { name: 'no admins by number', kind: 'script', at: 'ServerScriptService', script: 'Admin Panel', regex: true, find: '^local admins = \\{[^}]*\\}', replace: 'local admins = {}' },
    // Loads its commands from another account's module.
    { name: 'admin tool from outside', kind: 'remove', at: 'Workspace', className: 'Model', objectName: 'Admin [DEV]' },
    // Old scripts that never run, among them two that report to outside addresses.
    { name: 'old scripts', kind: 'remove', at: 'Lighting', className: 'Model', objectName: 'old' },
    // The map behind this door has no data in the file: going in ended the game.
    { name: 'door to nowhere is solid', kind: 'property', at: 'ServerStorage.MapChunks.chunk9', className: 'Part', objectName: 'CaveDoor:chunk82', property: 'CanCollide', value: 'true' },
    { name: 'door to nowhere is a wall', kind: 'property', at: 'ServerStorage.MapChunks.chunk9', className: 'Part', objectName: 'CaveDoor:chunk82', property: 'Name', value: 'Wall' },
  ],
  scripts: [
    // Every save also went to an outside address that is gone, and its error
    // stopped the whole server: "NOW LOADING" for ever.
    { name: 'saves stay here', pairs: [
      ['\nglobalThread();\n', '\n-- globalThread(): not started, its address is gone\n'],
      ['game.OnClose = function()\n\tallowIncoming = false;', 'local function unusedOnClose()\n\tallowIncoming = false;'],
      ['\t\tprint("Haven\'t found data in local, trying from local");', '\t\tdo return true end -- no save: a new player'],
    ] },
    // 2017 has no utf8.graphemes: one character at a time does for this font.
    { name: 'texts', pairs: [
      ['in utf8.graphemes(str) do', [
        'in (function(str)',
        '\t\t\tlocal p = 1',
        '\t\t\treturn function()',
        '\t\t\t\tif p > #str then return nil end',
        '\t\t\t\tlocal c, s = str:byte(p), p',
        '\t\t\t\tp = p + (c < 0x80 and 1 or c < 0xE0 and 2 or c < 0xF0 and 3 or 4)',
        '\t\t\t\treturn s, math.min(p - 1, #str)',
        '\t\t\tend',
        '\t\tend)(str) do',
      ].join('\n')],
    ] },
    // In 2017 a new Position tears a part off its weld.
    { name: 'surf', pairs: [['part.Position = part.Position - Vector3.new(0, 4, 0)', 'part.CFrame = part.CFrame - Vector3.new(0, 4, 0)']] },
    // Reset Character puts the player into the empty box beside the map where characters are
    // made (2017 cannot switch that button off). On from there to where Get Unstuck leads: the
    // game does the same with a save made in the box. After a reset in a conversation the
    // camera still looked at the old character.
    { name: 'back to the map after a reset', pairs: [['spawn(function() _p.WalkEvents:beginLoop() end)', [
      'player.CharacterAdded:connect(function(char)',
      '\tlocal root = char:WaitForChild(\'HumanoidRootPart\')',
      '\twhile player.Character == char and not (_p.PlayerData.gameBegan and MasterControl.WalkEnabled and not _p.Battle.currentBattle) do wait(.2) end',
      '\twait(.5)',
      '\tif player.Character ~= char then return end',
      '\tworkspace.CurrentCamera.CameraSubject = char:WaitForChild(\'Humanoid\')',
      '\tif _p.Region.FromPart(storage.Models.SpawnRegion):CastPoint(root.Position) then',
      '\t\t_p.Menu.options:getUnstuck(true)',
      '\tend',
      'end)',
      '',
      'spawn(function() _p.WalkEvents:beginLoop() end)',
    ].join('\n')]] },
    // A reset at a door or while a story scene walks the player: the walk waited for ever for
    // the dead body, without walking, menu or a way back afterwards.
    { name: 'doors do not wait for the dead', pairs: ['\n\t', '\n\t\t'].map((line) => [
      `${line}until (walkTo-torso.Position).magnitude > prox or ((walkTo-torso.Position)*flat).magnitude < .1`,
      `${line}until (walkTo-torso.Position).magnitude > prox or ((walkTo-torso.Position)*flat).magnitude < .1 or (function()`
        + ' local c = player.Character local h = c and c:FindFirstChild(\'Humanoid\')'
        + ' return h and c:FindFirstChild(\'Head\') and (torso.Parent ~= c or h.Health <= 0) end)()',
    ]) },
    { name: 'scenes do not wait for the dead', pairs: [[
      'local initialDirection = ((point-root.Position)*flat).unit\n\t\twhile self.walkThread == thisThread do',
      'local initialDirection = ((point-root.Position)*flat).unit\n\t\twhile self.walkThread == thisThread and human.Health > 0 and root.Parent == human.Parent do',
    ]] },
    // Surf at a pond where that is not possible: no walking and no menu afterwards.
    { name: 'no surf here', pairs: [[
      'if not closestWall then _p.NPCChat:say(\'You can\\\'t use that here.\') return end',
      'if not closestWall then _p.NPCChat:say(\'You can\\\'t use that here.\') _p.MasterControl.WalkEnabled = true _p.Menu:enable() return end',
    ]] },
    { name: 'animations and place numbers', pairs: [
      ...ANIMATIONS,
      ['\tMain = 276637642,\n\tBattle = 6793467878,\n\tTrade = 6793468987,', `\tMain = ${MAIN},\n\tBattle = ${COLOSSEUM},\n\tTrade = ${RESORT},`],
    ] },
    // They throw the 220,000 parts of the world away first. In one go that takes a busy
    // server more than the 10 seconds a script may run, and the game's main script died.
    { name: 'Colosseum and Resort', pairs: [
      ['local COLOSSEUM_ID = 6793467878\nlocal RESORT_ID    = 6793468987', `local COLOSSEUM_ID = ${COLOSSEUM}\nlocal RESORT_ID    = ${RESORT}`],
      ...['Colosseum', 'Resort'].map((place) => [
        `\tstorage.MapChunks:ClearAllChildren()\n\tstorage.Indoors:ClearAllChildren()\n\tsubContextStorage.${place}.Skybox`,
        `\tfor _, all in ipairs({storage.MapChunks, storage.Indoors}) do\n\t\tfor _, map in ipairs(all:GetChildren()) do map:Destroy() wait() end\n\tend\n\tsubContextStorage.${place}.Skybox`,
      ]),
    ] },
    // The first jump takes about 30 seconds here, a server has to start.
    { name: 'jump between the places', pairs: [
      ['\twait(16)\n\t-- teleport failed', '\twait(60)\n\t-- teleport failed'],
      ['function rtd:teleport(placeId, jobId)\n\tif not _p.Menu.enabled or _p.Battle.currentBattle or _p.Trade.sessionId then return end\n', [
        'function rtd:teleport(placeId, jobId)',
        '\tif not _p.Menu.enabled or _p.Battle.currentBattle or _p.Trade.sessionId then return end',
        '\tif placeId < 1 then',
        '\t\t_p.NPCChat:say(\'That place is not open yet.\')',
        '\t\treturn',
        '\tend',
        '',
      ].join('\n')],
    ] },
    { name: 'server start', pairs: [
      // an invisible block at the second shore turned surfers upside down
      ['-- make spawn box invisible\n', [
        '-- the invisible block at the second shore of chunk9',
        'pcall(function()',
        '\tfor _, p in pairs(storage.MapChunks.chunk9:GetChildren()) do',
        '\t\tif p:IsA(\'BasePart\') and p.Transparency == 1 and (p.Position - Vector3.new(223.2, 111.5, -929.6)).magnitude < 1 then',
        '\t\t\tp.CanCollide = false',
        '\t\tend',
        '\tend',
        'end)',
        '-- The steps to the professor in chunk1: five of 1 stud. Their union collides as two of 2.6 here,',
        '-- which nobody climbs in a game without jumping. Invisible slopes along the steps, and a floor.',
        'pcall(function()',
        '\tfor _, u in pairs(storage.MapChunks.chunk1.Model:GetChildren()) do',
        '\t\tif u:IsA(\'UnionOperation\') and (u.Position - Vector3.new(-143.8, 53.1, 202.5)).magnitude < 1 then',
        '\t\t\tu.CanCollide = false',
        '\t\t\tlocal function block(class, size, cf)',
        '\t\t\t\tlocal p = Instance.new(class)',
        '\t\t\t\tp.Name, p.Anchored, p.Transparency, p.TopSurface, p.BottomSurface = \'LabStep\', true, 1, 0, 0',
        '\t\t\t\tp.Size, p.CFrame, p.Parent = size, cf, u.Parent',
        '\t\t\tend',
        '\t\t\tblock(\'Part\', Vector3.new(65.7, 5.2, 90.4), CFrame.new(-150.9, 53.08, 202.47))',
        '\t\t\tfor i, x in ipairs({118.2, 115.4, 113.3, 111.7, 110.6, 109.6, 108.8, 108.5, 108.2, 107.9, 108.1, 108.4, 108.7, 109.4, 110.4, 111.4, 113, 114.9, 117.3}) do',
        '\t\t\t\tlocal z = 158.4 + 2 * i',
        '\t\t\t\tif x < 118 then block(\'Part\', Vector3.new(118.1 - x, 5.2, 2), CFrame.new(-(118.1 + x) / 2, 53.08, z)) end',
        '\t\t\t\tblock(\'WedgePart\', Vector3.new(2, 5, 5), CFrame.new(Vector3.new(2.5 - x, 53.18, z), Vector3.new(9, 53.18, z)))',
        '\t\t\tend',
        '\t\tend',
        '\tend',
        'end)',
        '',
        '-- make spawn box invisible',
        '',
      ].join('\n')],
      // this shop loads another account's module with the rights of the server
      ['\tlocal _RB = require(storage.ThirdParty.RorianBraviary)\n\t_f.Network:bindFunction(\'RorianBraviary\', _RB.handleClientRequest)', '\t_f.Network:bindFunction(\'RorianBraviary\', function() end)'],
      // the client named any item and got it
      ['\tPlayerData = _f.PlayerDataService[player]\n\tif prize == nil then warn(\'Attempt to give nothing at the Lotto\') return false end\n', '\tif not _f.lottoPrize or not _f.lottoPrize(player, prize) then return false end\n\tPlayerData = _f.PlayerDataService[player]\n'],
    ] },
    { name: 'lotto', pairs: [
      ['hsDone.OnServerInvoke = function(player,saving)', 'local function doneToday(player,saving)'],
      ['gItems.OnServerInvoke = function(player,forNextDay)', 'hsDone.OnServerInvoke = doneToday\nlocal function dayItems(player,forNextDay)'],
      ['\treturn items\nend', [
        '\tif items[1] == \'\' and not forNextDay then return nil end -- no tickets on Saturdays',
        '\treturn items',
        'end',
        'gItems.OnServerInvoke = dayItems',
        '-- One of today\'s prizes, once a day.',
        'local drawing = {}',
        '_f.lottoPrize = function(player, prize)',
        '\tif drawing[player] then return false end',
        '\tdrawing[player] = true',
        '\tlocal won = false',
        '\tfor _, item in pairs(dayItems(player) or {}) do',
        '\t\tif item == prize then won = true end',
        '\tend',
        '\twon = won and doneToday(player) == \'ready\' and doneToday(player, true)',
        '\tdrawing[player] = nil',
        '\treturn won',
        'end',
      ].join('\n')],
    ] },
    // Any text a client sent stood over its player's head for everybody.
    { name: 'title over the head', pairs: [
      ['\tnetwork:bindEvent(\'UpdateTitle\', updateTitle)', [
        '\tlocal words = {Battling=true, Trading=true, Winner=true, Loser=true, Tied=true}',
        '\tnetwork:bindEvent(\'UpdateTitle\', function(player, title, color, clearIfNotBattling)',
        '\t\tif title ~= nil and not (type(title) == \'string\' and #title < 20 and words[title:match(\'^%a+\') or \'\'] and title:match(\'^%a+ ?[+-]?[%d.]*$\')) then return end',
        '\t\tupdateTitle(player, title, color, clearIfNotBattling)',
        '\tend)',
      ].join('\n')],
    ] },
    { name: 'reports', pairs: [
      ['network:bindEvent(\'Report\', function(player, ...)\n', 'local reports = setmetatable({}, {__mode=\'k\'})\nnetwork:bindEvent(\'Report\', function(player, ...)\n\treports[player] = (reports[player] or 0) + 1\n\tif reports[player] > 10 then return end\n'],
      // players' names and numbers went to an outside address
      ['function network:postToDiscord(username, message)\n', 'function network:postToDiscord(username, message)\n\tdo return end\n'],
    ] },
    { name: 'no messages to an outside address', pairs: [['function bot:post(content)\n', 'function bot:post(content)\n\tdo return end\n']] },
  ],
};
