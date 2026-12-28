'use strict';

// Speed Run 4: a copy without the game's server scripts. This one stands in
// for the parts the levels need.

const SERVER = `-- Speed pads, deadly floors, "Go To Lobby" and Skip Level.
local KILL = {WaterBlock = true, LavaBlock = true, CandyBlock = true, WasteBlock = true, SpaceBlock = true}
local function human(hit)
	local h = hit.Parent and hit.Parent:FindFirstChild("Humanoid")
	return h and h.Health > 0 and h
end
local function each(x, f) for _, c in pairs(x:GetChildren()) do f(c) each(c, f) end end
each(workspace, function(part)
	if not part:IsA("BasePart") then return end
	if part.Name == "Speed" then
		part.Touched:connect(function(hit) local h = human(hit) if h then h.WalkSpeed = 90 end end)
	elseif KILL[part.Name] or (part.Name == "Part" and part:FindFirstChild("Script") and part.Size.X > 700) then
		part.Touched:connect(function(hit) local h = human(hit) if h then h.Health = 0 end end)
	end
end)
local function spawnOf(team)
	if team == "Bonus Level" then return workspace.Other["FREE BONUS LEVEL"].Folder.Bonus1.BONUS end
	local n = team == "Winners" and 31 or tonumber(team:match("%d+"))
	return workspace.Main.Spawns[(n > 20 and "new" or "") .. n]
end
local function move(player, team)
	-- Who lands on the old level's spawn in that very moment is put back into the old level: again then.
	for _ = 1, 3 do
		player.RespawnLocation = spawnOf(team)
		player.Team = game.Teams[team]
		player:LoadCharacter()
		if player.Team == game.Teams[team] then return end
	end
end
game.ReplicatedStorage.BackToLobby.OnServerEvent:connect(function(player)
	if player.Team and (player.Team.Name == "Winners" or player.Team.Name == "Bonus Level") then move(player, "Level 0") end
end)
game:GetService("MarketplaceService").ProcessReceipt = function(info)
	local player = game.Players:GetPlayerByUserId(info.PlayerId)
	local n = player and player.Team and tonumber(player.Team.Name:match("^Level (%d+)$"))
	if info.ProductId == 25312585 and n and n >= 1 then
		move(player, n == 30 and "Winners" or "Level " .. (n + 1))
		return Enum.ProductPurchaseDecision.PurchaseGranted
	end
	return Enum.ProductPurchaseDecision.NotProcessedYet
end
`;

const lines = (...parts) => parts.join('\n');

module.exports = {
  game: 'Speed Run 4',
  marks: ['BONUS_SPAWN_LOCATION', 'onGatePadTouched(hit, part)'],
  place: [
    { name: 'server part of the levels', kind: 'add', parent: 'ServerScriptService', scriptClass: 'Script', scriptName: 'Levels', source: SERVER },
    // Gems, trails and coils need server scripts that are lost. Their windows
    // asked the server four times a second for ever.
    { name: 'gem and trail shop', kind: 'remove', at: 'StarterGui', className: 'ScreenGui', objectName: 'Shop' },
    { name: 'gem counter', kind: 'remove', at: 'StarterGui', className: 'ScreenGui', objectName: 'Gems' },
    { name: 'gumball machines', kind: 'remove', at: 'Workspace.Other.UNIQUE TRAIL GIVERS', className: 'Folder', objectName: 'Gumball Machines' },
    { name: 'portal to a game that is not here', kind: 'remove', at: 'Workspace.Other', className: 'Folder', objectName: 'SPEED RUN RELOADED' },
  ],
  scripts: [
    // The pad was locked for half a second only. On a slow line the player still
    // stands in it after that: a level was skipped, or the winner sent back to the start.
    { name: 'a gate counts once', pairs: [
      ['local function onGatePadTouched(hit, gatePad)', '-- The gate that brought a player into his team does nothing more while he is in it.\nlocal lastGate = setmetatable({}, {__mode = "k"})\nlocal function onGatePadTouched(hit, gatePad)'],
      ['\t\tif not currentTeam then return end', '\t\tif not currentTeam then return end\n\t\tlocal last = lastGate[player]\n\t\tif last and last.pad == gatePad and last.team == currentTeam then return end'],
      ['\t\tchangeTeamAndTeleport(player, character, nextTeamName)\n\tend\nend', '\t\tchangeTeamAndTeleport(player, character, nextTeamName)\n\t\tlastGate[player] = {pad = gatePad, team = player.Team}\n\tend\nend'],
    ] },
    // The two buttons looked at the team only after a death.
    { name: 'Go To Lobby button', pairs: [[lines(
      'if Team == game:GetService("Teams"):WaitForChild("Bonus Level") or Team == game:GetService("Teams"):WaitForChild("Winners") then',
      '\tscript.Parent.Visible = true',
      'else',
      '\tscript.Parent.Visible = false',
      'end',
    ), lines(
      'local function follow()',
      '\tTeam = game.Players.LocalPlayer.Team',
      '\tscript.Parent.Visible = Team ~= nil and (Team.Name == "Bonus Level" or Team.Name == "Winners")',
      'end',
      'follow()',
      'game.Players.LocalPlayer:GetPropertyChangedSignal("Team"):connect(follow)',
    )]] },
    { name: 'Skip Level button', pairs: [[
      'local Team = game.Players.LocalPlayer.Team\nif Team ~= game:GetService("Teams"):WaitForChild("Bonus Level") and (', lines(
        'local Team = game.Players.LocalPlayer.Team',
        'game.Players.LocalPlayer:GetPropertyChangedSignal("Team"):connect(function()',
        '\tlocal now = game.Players.LocalPlayer.Team',
        '\tscript.Parent.Visible = now ~= nil and now.Name:match("^Level [1-9]") ~= nil',
        'end)',
        'if Team ~= game:GetService("Teams"):WaitForChild("Bonus Level") and (',
      ),
    ]] },
  ],
  // Gem packs, the unique trail, two coils, fire and sparkles: nobody hands them over.
  offSale: [176214889, 176214990, 176215420, 176215275, 176215629, 176214489, 277809683, 277809920, 277808263, 277809482],
};
