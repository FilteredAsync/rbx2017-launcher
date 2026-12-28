'use strict';

// Prison Life. Written with FilteringEnabled off: its server scripts show and
// hide parts of the player's screen.

// The client makes its own copy of StarterGui, which the server cannot see. So
// the server hands the GUIs out itself and both sides have the same ones.
const FILL_SCREENS = `-- The server fills the players' screens, so that its scripts can change them.
local guis = Instance.new("Folder")
guis.Name = "StarterGui (2017)"
guis.Parent = game.ServerStorage

local starter = script.Parent:WaitForChild("StartScreen")
local reset = {}
for _, gui in pairs(game.StarterGui:GetChildren()) do
	reset[gui.Name] = not gui:IsA("ScreenGui") or gui.ResetOnSpawn
	-- the client would throw the server's copy away at a respawn
	if gui:IsA("ScreenGui") then gui.ResetOnSpawn = false end
	gui.Parent = guis
end

local function each(object, fn)
	for _, child in pairs(object:GetChildren()) do
		fn(child)
		each(child, fn)
	end
end

-- The client must have the whole GUI before its LocalScripts start. So they
-- come switched off, and a script that comes last starts them over there.
local function hold(gui)
	local start = starter:Clone()
	local count = Instance.new("IntValue")
	count.Name = "Count"
	local function look(object)
		count.Value = count.Value + 1
		if object:IsA("LocalScript") and not object.Disabled then
			object.Disabled = true
			local link = Instance.new("ObjectValue")
			link.Value = object
			link.Parent = start
		end
	end
	look(gui)
	each(gui, look)
	count.Parent = start
	start.Parent = gui
end

local function fill(player)
	local screen = player:FindFirstChild("PlayerGui")
	if not screen then return end
	for _, gui in pairs(guis:GetChildren()) do
		local old = screen:FindFirstChild(gui.Name)
		if old and reset[gui.Name] then
			old:Destroy()
			old = nil
		end
		if not old then
			local copy = gui:Clone()
			hold(copy)
			copy.Parent = screen
		end
	end
end

local function hook(player)
	player.CharacterAdded:connect(function() fill(player) end)
	if player.Character then fill(player) end
end
game.Players.PlayerAdded:connect(hook)
for _, player in pairs(game.Players:GetPlayers()) do hook(player) end
`;
// Runs on the player's side, in each of those GUIs.
const START_SCREEN = `local count = script:WaitForChild("Count").Value
local function all(object)
	local n = 1
	for _, child in pairs(object:GetChildren()) do
		if child ~= script then n = n + all(child) end
	end
	return n
end
local from = tick()
while all(script.Parent) < count and tick() - from < 30 do wait() end
for _, link in pairs(script:GetChildren()) do
	if link:IsA("ObjectValue") and link.Value then link.Value.Disabled = false end
end
`;

// Every gun sends its hits this way. The taser sends 0 damage and waited for a
// remote that nobody fires.
const HIT = 'Tag.OnServerEvent:Connect(function(player, humanoid, damage)\n';
const CHECKED_HIT = `-- "used" is the time up to which a player has fired and a gun's magazines have
-- gone. A bit of it may come at once, as after a short break of the line.
local used = setmetatable({}, {__mode = "k"})
local function spend(who, seconds, atOnce)
	local till = math.max(used[who] or 0, tick() - atOnce) + seconds
	if till > tick() then return false end
	used[who] = till
	return true
end
-- What a hit with this gun can do at most, or nothing if there can be none: its
-- damage in the head, its range (600), no team mates, its pace and reloading.
local function strongest(player, humanoid, tool)
	local ok, get = pcall(function() return require(tool.Config).GetConfig end)
	if not ok or not get then return end -- not a gun
	local victim = game.Players:GetPlayerFromCharacter(humanoid.Parent)
	if victim and victim.TeamColor == player.TeamColor and not victim.Neutral and not player.Neutral then return end
	local from = player.Character:FindFirstChild("HumanoidRootPart")
	local to = humanoid.Parent and (humanoid.Parent:FindFirstChild("HumanoidRootPart") or humanoid.Parent:FindFirstChild("Torso"))
	if not from or not to or (from.Position - to.Position).magnitude > 650 then return end
	-- every gun in this copy has two scripts that fire, a shotgun ten pellets each
	local hits = get("ShotGunMode") and 20 or 2
	local pause, shots = math.max(get("maxspeedrate"), 0.06), get("maxammos")
	local magazine = pause * shots + math.max(get("reloadtime") - pause, 0)
	if not spend(player, pause / hits, math.max(pause * 1.5, 0.7)) then return end
	if not spend(tool, magazine / shots / hits, magazine + 0.7) then return end
	return math.min(math.ceil(get("BaseDamage") * 1.25) * 1.25, 150)
end

local function stun(player, humanoid)
	local victim = game.Players:GetPlayerFromCharacter(humanoid.Parent)
	if not victim or player.Team ~= game.Teams.Guards or victim.Team == game.Teams.Guards then return end
	-- "sprint" is off while somebody is under arrest: they stay where they are
	local free = victim:FindFirstChild("sprint")
	if free and not free.Value then return end
	humanoid:UnequipTools()
	humanoid.PlatformStand = true
	humanoid.WalkSpeed = 0
	delay(5, function()
		if not humanoid.Parent then return end
		humanoid.PlatformStand = false
		if not free or free.Value then humanoid.WalkSpeed = 16 end
	end)
end

${HIT}	local tool = player.Character and player.Character:FindFirstChildOfClass("Tool")
	if not tool or typeof(humanoid) ~= "Instance" or not humanoid:IsA("Humanoid") or type(damage) ~= "number" or not (damage >= 0) then return end
	local most = strongest(player, humanoid, tool)
	if not most then return end
	damage = math.min(damage, most)
	if tool.Name == "Taser" then stun(player, humanoid) end
`;

module.exports = {
  game: 'Prison Life',
  marks: ['RiotShieldServer', 'youAlredyHaveThat'],
  passes: [102417947],
  place: [
    { name: 'the server fills the screens', kind: 'add', parent: 'ServerScriptService', scriptClass: 'Script', scriptName: 'FillScreens', source: FILL_SCREENS },
    { name: 'the screens start when they are complete', kind: 'add', parent: 'ServerScriptService', scriptClass: 'LocalScript', scriptName: 'StartScreen', source: START_SCREEN },
    ...['Guards', 'Prisoners'].map((team) => (
      { name: `${team}: what they do is readable`, kind: 'property', at: `StarterGui.Home.intro.Content.menus.teamsGui.${team}`, className: 'TextLabel', objectName: 'Desc', property: 'TextTransparency', value: '0' })),
    // After its first use a door left its frame and one part open. Nobody fits through; now it closes as it was.
    { name: 'doors close completely', kind: 'script', script: 'Script', regex: true,
      find: '(on = false\\s+script\\.Parent\\.Parent\\.Parent\\.scn\\.glow\\.brickColor = BrickColor\\.new\\("Bright red"\\))',
      replace: '$1\n\t\t\tscript.Parent.CanCollide = true\n\t\t\tscript.Parent.Parent.Part.CanCollide = true' },
    // Guns with endless damage for account names anybody can register here.
    { name: 'no admin guns by name', kind: 'remove', at: 'Workspace', className: 'Script', objectName: 'Admin/Owner only tool script' },
    { name: 'no foreign loader', kind: 'script', script: 'Script', regex: true, find: '^require\\(\\d{6,}\\)\\("[^"]*"\\)', replace: '-- loaded a module of somebody else' },
    { name: 'no reports to a foreign address', kind: 'script', script: '*AntiCheat', regex: true, find: '^local webhookUrl = "[^"]*"', replace: 'local webhookUrl = ""' },
    { name: 'nobody is above the anti-cheat', kind: 'script', script: '*AntiCheat', regex: true, find: 'if cheater\\.UserId == \\d+ then', replace: 'if false then' },
  ],
  scripts: [
    { name: 'taser and checked hits', pairs: [
      [HIT, CHECKED_HIT],
      ['Tag2.OnServerEvent:Connect(function(player, humanoid)\n', 'Tag2.OnServerEvent:Connect(function(player, humanoid)\n\tif true then return end -- no gun fires this\n'],
    ] },
    // It kicks who killed all others within two seconds: with three players that is a normal fight.
    { name: 'kill-all kick from five players', pairs: [
      ['#tableDieds >= #allPlayers -1 and #allPlayers > 2 then', '#tableDieds >= #allPlayers -1 and #allPlayers > 4 then'],
    ] },
    { name: 'only guards arrest, and only close by', pairs: [
      ['remoteArrest.OnServerInvoke = function(player, EnemyPlayer)\n', 'remoteArrest.OnServerInvoke = function(player, EnemyPlayer)\n'
        + '\tlocal from = player.Character and player.Character:FindFirstChild("HumanoidRootPart")\n'
        + '\tlocal to = EnemyPlayer.Character and EnemyPlayer.Character:FindFirstChild("HumanoidRootPart")\n'
        + '\tif player.Team ~= game.Teams.Guards or not from or not to or (from.Position - to.Position).magnitude > 20 then return false end\n'],
    ] },
    { name: 'only the menu\'s two teams', pairs: [
      ['\telse \n\t\t\n\t\tlocal count = 0\n', '\telseif color == BrickColor.new("Bright orange") then\n\t\t\n\t\tlocal count = 0\n'],
    ] },
    // The offer sat in the wrong "else": it went to owners who touched twice,
    // and never to those without the pass.
    { name: 'riot helmet, mask and vest', pairs: [
      ['mkps:PromptGamePassPurchase(plr, idGamePass)', '-- the offer is at the top now'],
      ['if mkps:UserOwnsGamePassAsync(plr.UserId, idGamePass) then', 'asked = asked or {}\n'
        + '\t\tif not mkps:UserOwnsGamePassAsync(plr.UserId, idGamePass) then\n'
        + '\t\t\tif not asked[plr.UserId] or tick() - asked[plr.UserId] > 10 then\n'
        + '\t\t\t\tasked[plr.UserId] = tick()\n'
        + '\t\t\t\tmkps:PromptGamePassPurchase(plr, idGamePass)\n'
        + '\t\t\tend\n'
        + '\t\telse'],
    ] },
  ],
};
