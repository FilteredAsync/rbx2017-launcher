'use strict';

// Flee the Facility (a remake).

const picture = (target, userId) => [
  `${target} = game:GetService("Players"):GetUserThumbnailAsync(${userId}, Enum.ThumbnailType.HeadShot, Enum.ThumbnailSize.Size420x420)`,
  `do local ok, picture = pcall(function() return game:GetService("Players"):GetUserThumbnailAsync(${userId}, Enum.ThumbnailType.HeadShot, Enum.ThumbnailSize.Size420x420) end) ${target} = ok and picture or "" end`,
];

module.exports = {
  game: 'Flee the Facility',
  marks: ['RoundRewardsModule', 'LevelingXpCurve', 'MapVotingBoardScript'],
  // The shop's own prices; Roblox has these numbers as other things.
  products: {
    460: ['50 Credits', '50 credits', 25, 0],
    461: ['100 Credits', '100 credits', 50, 0],
    462: ['200 Credits', '200 credits', 90, 0],
    463: ['500 Credits', '500 credits', 220, 0],
    464: ['1500 Credits', '1500 credits', 650, 0],
    1766533133: ['4000 Credits', '4000 credits', 1700, 0],
    466: ['Donation 15', 'Donor hammer and gemstone', 15, 0],
    467: ['Donation 50', 'Donor hammer and gemstone', 50, 0],
    468: ['Donation 250', 'Donor hammer and gemstone', 250, 0],
    469: ['Donation 1000', 'Donor hammer and gemstone', 1000, 0],
    470: ['Donation 5000', 'Donor hammer and gemstone', 5000, 0],
    471: ['Donation 25000', 'Donor hammer and gemstone', 25000, 0],
  },
  scripts: [
    // A player without a picture stopped the script, and the empty window stayed
    // on the screen. The name, not the picture, says which cell is free.
    { name: 'results window, night and fog', pairs: [
      picture('gameResults.BeastCell.Image', 'beast.UserId'),
      picture('cell.Image', '_player.UserId'),
      ['\t\t\t\t\tif cell.Image == "" then', '\t\t\t\t\tif cell.Title.Text == "" then'],
      // somebody left in the headstart, before the beast had its hammer: the same
      ['replicatedStorage.ItemDatabase[value3[1]].Thumbnail.Value', 'value3[1] and replicatedStorage.ItemDatabase[value3[1]].Thumbnail.Value or ""'],
      ['replicatedStorage.ItemDatabase[value3[2]].Thumbnail.Value', 'value3[2] and replicatedStorage.ItemDatabase[value3[2]].Thumbnail.Value or ""'],
      // after a round as the beast the view stayed in first person, the mouse caught in the middle
      ['\t\tplayer.CameraMode = Enum.CameraMode.Classic\n', '\t\tplayer.CameraMode = Enum.CameraMode.Classic\n\t\tspawn(function()\n\t\t\tlocal near = player.CameraMinZoomDistance\n'
        + '\t\t\tplayer.CameraMinZoomDistance = 10\n\t\t\twait(0.2)\n\t\t\tplayer.CameraMinZoomDistance = near\n\t\tend)\n'],
      // the same for a new character whose old one was gone before its hammer (or in those 0.2 seconds)
      ['local playingMinigame = false\n', `local playingMinigame = false

if not character:FindFirstChild("Hammer") and (player.CameraMode == Enum.CameraMode.LockFirstPerson or player.CameraMinZoomDistance == 10) then
	player.CameraMode = Enum.CameraMode.Classic
	spawn(function()
		player.CameraMinZoomDistance = 10
		wait(0.2)
		player.CameraMinZoomDistance = 0.5
	end)
end
`],
      // 2017's Lighting has no ClockTime
      ['\t\tlighting[v.Name] = v.Value', '\t\tif v.Name == "ClockTime" then lighting:SetMinutesAfterMidnight(v.Value * 60) else lighting[v.Name] = v.Value end'],
    ] },
    // Without votes the last voted map came again and again.
    { name: 'map vote', pairs: [
      ['\tfor _, v in pairs(boards) do\n\t\tv.SurfaceGui.ThumbnailLabel.Image = ""', '\ttopPickedMapName.Value = ""\n\tfor _, v in pairs(boards) do\n\t\tv.SurfaceGui.ThumbnailLabel.Image = ""'],
    ] },
    // Always took the last hacker off the list, skipped one of two while going
    // through it, and never counted a hacked computer.
    { name: 'computers', pairs: [
      ['\t\ttable.remove(hackers, hackers[player])', '\t\ttable.remove(hackers, findValue(hackers, player))'],
      ['\t\t\t\tfor i, v in pairs(hackers) do\n\t\t\t\t\tevent:FireClient(v, "HideProgressBox")', '\t\t\t\tfor i, v in pairs({unpack(hackers)}) do\n\t\t\t\t\tevent:FireClient(v, "HideProgressBox")'],
      ['screen.BrickColor = BrickColor.new("Dark green")\nfor i, v in pairs(hackers) do\n', 'screen.BrickColor = BrickColor.new("Dark green")\nfor i, v in pairs({unpack(hackers)}) do\n'
        + '\tlocal hackStats = require(v.TempPlayerStatsModule)\n\thackStats.SetValue("ComputersHacked", hackStats.GetValue("ComputersHacked") + 1)\n'],
    ] },
    // AwardPoints waits for our server: a second payment in that time made
    // LevelUp run twice, and an error stopped the round.
    { name: 'level up', pairs: [
      ['\tpointsService:AwardPoints(player.UserId, 50)', '\tspawn(function() pcall(function() pointsService:AwardPoints(player.UserId, 50) end) end)'],
    ] },
    { name: 'round', pairs: [
      // the round was over (somebody left in the headstart), but went on, and the beast stayed one for good
      ['\t\t\twait(1.5)\n\t\t\tif beast ~= nil and beast.Character and beast.Character.Torso then', '\t\t\twait(1.5)\n\t\t\tif not module.Settings.CanEndGame then return end\n\t\t\tif beast ~= nil and beast.Character and beast.Character.Torso then'],
      ['\t\t\tplayerStats.SetValue("IsSurvivor", false)\n', '\t\t\tplayerStats.SetValue("IsSurvivor", false)\n\t\t\tplayerStats.SetValue("IsBeast", false)\n'],
      ['\t\t\tstatus.Value = "GAME STARTING"\n', '\t\t\tstatus.Value = "GAME STARTING"\n\t\t\trequire(serverScriptService.RoundRewardsModule).Paid = {}\n'],
      // who has no character right now stays out of this round
      ['\t\t\t\tlocal torso = character:WaitForChild("Torso")\n\t\t\t\tif playerStats.GetValue("IsBeast") == false then', '\t\t\t\tlocal torso = character and character:FindFirstChild("Torso")\n'
        + '\t\t\t\tif not torso then\n\t\t\t\t\tplayerStats.SetValue("IsBeast", false)\n\t\t\t\t\tplayerStats.SetValue("InRound", false)\n'
        + '\t\t\t\telseif playerStats.GetValue("IsBeast") == false then'],
      // who got away was counted as captured, after the payment: the beast's window
      // promised 200 XP and 15 credits that it did not get
      ['if beast ~= nil and findValue(survivors, v) and playerStats.GetValue("Captured") == false then', 'if false then'],
      // somebody still in a pod at the end is counted up to a second later: the beast is paid then
      ['require(serverScriptService.RoundRewardsModule).RewardCurrency(v)', 'if v ~= beast then require(serverScriptService.RoundRewardsModule).RewardCurrency(v) end'],
      ['\t\tevent:FireAllClients("RefreshStatusBars", players:GetPlayers())\n\t\twait(8)\n', '\t\tevent:FireAllClients("RefreshStatusBars", players:GetPlayers())\n\t\twait(2)\n'
        + '\t\tif beast and beast.Parent then require(serverScriptService.RoundRewardsModule).RewardCurrency(beast) end\n\t\twait(6)\n'],
      // the beast's window came after IsBeast was gone and showed a survivor's zeros
      ['\t\t\tevent:FireClient(beast, "ShowPersonalResults")\n', '\t\t\t-- its own results were sent above\n'],
      ['\t\t\t\tplayerStats.SetValue("IsBeast", false)\n\t\t\t\tcharacter.Hammer:Destroy()', '\t\t\t\tevent:FireClient(v, "ShowPersonalResults")\n\t\t\t\tplayerStats.SetValue("IsBeast", false)\n\t\t\t\tcharacter.Hammer:Destroy()'],
    ] },
    // Airport has room for two computers only, but three or more players had to
    // hack at least three: nobody could ever leave.
    { name: 'no more computers than there are', pairs: [
      ['\t\t\treplicatedStorage.ComputersLeft.Value = #survivors + 1\n', '\t\t\tlocal computers = 0\n\t\t\tfor _, v in pairs(map:GetChildren()) do\n'
        + '\t\t\t\tif v.Name == "ComputerTable" then computers = computers + 1 end\n\t\t\tend\n'
        + '\t\t\treplicatedStorage.ComputersLeft.Value = math.min(#survivors + 1, computers)\n'],
    ] },
    // One map has the same place twice: two computers stood in each other.
    { name: 'one computer at one place', pairs: [
      ['\t\t\t\t\trandomSpawn.Name = "_ComputerSpawn"\n', '\t\t\t\t\trandomSpawn.Name = "_ComputerSpawn"\n\t\t\t\t\tfor _, v in pairs(map.ComputerSpawns:GetChildren()) do\n'
        + '\t\t\t\t\t\tif (v.Position - randomSpawn.Position).magnitude < 2 then v.Name = "_ComputerSpawn" end\n\t\t\t\t\tend\n'],
    ] },
    // One of Airport's two computers stands inside a wall 13 studs thick, nobody
    // could reach it and no exit ever opened. It comes in front of that wall.
    { name: 'computer in the wall', pairs: [
      ['\t\t\t\t\tprefabPC:SetPrimaryPartCFrame(randomSpawn.CFrame)\n', '\t\t\t\t\tif string.sub(map.Name, 1, 10) == "Airport by" and (randomSpawn.Position - Vector3.new(7677.9, 65.9, -140.9)).magnitude < 2 then\n'
        + '\t\t\t\t\t\trandomSpawn.CFrame = randomSpawn.CFrame + Vector3.new(0, 0, 15.7)\n\t\t\t\t\tend\n\t\t\t\t\tprefabPC:SetPrimaryPartCFrame(randomSpawn.CFrame)\n'],
    ] },
    // The script for this is empty in the copy's Airport and missing in Abandoned Facility: who fell
    // out or reset there stayed in the lobby, still in the round, where the beast could not get him.
    { name: 'back into the round', pairs: [
      ['\t\tcurrentMap.Value = map\n', `		currentMap.Value = map
		local back
		back = workspace.ChildAdded:Connect(function(child)
			if map.Parent == nil then back:Disconnect() return end
			local player = players:GetPlayerFromCharacter(child)
			if not player then return end
			local torso = child:WaitForChild("Torso")
			wait(1)
			if require(player:WaitForChild("TempPlayerStatsModule")).GetValue("InRound") == true and (torso.Position - workspace.LobbySpawnPad.Position).magnitude < 500 then
				child:MoveTo((map:FindFirstChild("OBSpawnPad") or mapSpawns:GetChildren()[1]).Position)
			end
		end)
`],
    ] },
    // Up to three scripts pay the same player for one round.
    { name: 'one payment for a round', pairs: [
      ['function module.RewardCurrency(player)\n', 'module.Paid = {}\n\nfunction module.RewardCurrency(player)\n\tif module.Paid[player] then return end\n\tmodule.Paid[player] = true\n'],
    ] },
    { name: 'the 4000 credits', pairs: [
      ['.Value + 100000000', '.Value + 4000'],
    ] },
    // Saved only when somebody left, and then also what had not been loaded.
    { name: 'saving every two minutes', pairs: [
      ['\telseif not success then\n\t\twait(errorMessage)\n\tend\n', '\telseif not success then\n\t\twait(errorMessage)\n\tend\n'
        + '\tif success and itemSuccess then\n\t\tlocal loaded = Instance.new("BoolValue")\n\t\tloaded.Name = "DataLoaded"\n\t\tloaded.Parent = player\n\tend\n'],
      ['players.PlayerRemoving:Connect(function(player)\n\tlocal values = {}\n\tlocal invValues = {}\n', 'local function savePlayer(player)\n\tif not player:FindFirstChild("DataLoaded") then return end\n\tlocal values = {}\n\tlocal invValues = {}\n'],
      ['\t\titemDatastore:SetAsync(player.UserId.."-invdatastore", invValues)\n\tend)\nend)', '\t\titemDatastore:SetAsync(player.UserId.."-invdatastore", invValues)\n\tend)\nend\nplayers.PlayerRemoving:Connect(savePlayer)\n'
        + 'spawn(function()\n\twhile wait(120) do\n\t\tfor _, player in pairs(players:GetPlayers()) do savePlayer(player) end\n\tend\nend)'],
    ] },
    // A pod trigger that is gone, or a teleport, never ends the touch: the next
    // trigger did nothing, or "Hack" stayed on the screen in the lobby.
    { name: 'stuck action box', pairs: [
      ['\t\t\t\twhile onTrigger == true do\n', '\t\t\t\twhile onTrigger == true do\n\t\t\t\t\tif not hit.Parent then TriggerTouch(nil, false, true) break end\n'],
      ['playerStats.Get("DisableInteraction").Changed:connect(function()\n', 'playerStats.Get("InRound").Changed:connect(function() TriggerTouch(nil, false, true) end)\nplayerStats.Get("DisableInteraction").Changed:connect(function()\n'],
    ] },
    // Who was freed from a pod kept its bar on the screen until the next one.
    { name: 'bar after a pod', pairs: [
      ['\t\t\tsurvStats.SetValue("DisableCrawl", false)\n\t\t\tchar.Torso.Anchored = false\n', '\t\t\tsurvStats.SetValue("DisableCrawl", false)\n\t\t\tsurvStats.SetValue("ProgressVisible", false)\n\t\t\tchar.Torso.Anchored = false\n'],
    ] },
    // The wheel never draws the prize it shows again; with only one of its kind
    // in the crate (legendaries) nothing was left to draw, and it stood still on it.
    { name: 'crate wheel', pairs: [
      ['\t\t\tlocal newItem = items[math.random(1, #items)]\n', '\t\t\tlocal newItem = #items > 0 and items[math.random(1, #items)] or currentItem\n'],
      ['\t\t\t\ttable.remove(items, items[newItem])\n\t\t\t\tnewItem = items[math.random(1, #items)]\n', '\t\t\t\tfor n, item in pairs(items) do if item == newItem then table.remove(items, n) break end end\n'
        + '\t\t\t\tnewItem = #items > 0 and items[math.random(1, #items)] or newItem\n'],
    ] },
    // The client named its own prices and items.
    { name: 'crates at the shop\'s price', pairs: [
      ['event.OnServerEvent:Connect(function(player, value, item)\n\tif value == "BuyCrate" then\n', `local opened = {}

local function crateNamed(name)
	for _, crate in pairs(require(replicatedStorage.ShopCrates)) do
		if crate.Name == name and not crate.PriceIsRobux then return crate end
	end
end

-- a prize that crate can hold
local function isIn(crate, item)
	if typeof(item) ~= "Instance" or item.Parent ~= replicatedStorage.ItemDatabase then return false end
	local chance = ({crate.Common, crate.Rare, crate.Epic, crate.Legendary})[item.Rarity.Value]
	if not chance or chance <= 0 or string.sub(item.Name, 1, #item.Name - 4) ~= crate.Type then return false end
	if crate.Items == nil then return item.ItemName.Value ~= "Cash" end
	for _, number in pairs(crate.Items) do
		if crate.Type..number == item.Name then return true end
	end
	return false
end

event.OnServerEvent:Connect(function(player, value, item)
	if value == "BuyCrate" then
		item = type(item) == "table" and crateNamed(item.Name)
		if not item then return end
`],
      ['\t\t\tevent:FireClient(player, "BuyCrate", item)', '\t\t\topened[player] = item\n\t\t\tevent:FireClient(player, "BuyCrate", item)'],
      ['\telseif value == "ReceiveItem" then\n', '\telseif value == "ReceiveItem" then\n\t\tlocal crate = opened[player]\n\t\topened[player] = nil\n\t\tif not crate or not isIn(crate, item) then return end\n'],
    ] },
    { name: 'bundles at the shop\'s price', pairs: [
      ['\tif event == "PurchaseSet" then\n', `	if event == "PurchaseSet" then
		price = nil
		for _, bundle in pairs(require(game:GetService("ReplicatedStorage").ShopBundles)) do
			if bundle.Type == set and not bundle.PriceIsRobux then price = bundle.Price end
		end
		if not price or player.Stats.Credits.Value < price then return end
`],
    ] },
    { name: 'only the beast hits and ties', pairs: [
      ['\tif value == "DetectHit" then\n', '\tif value == "DetectHit" and require(player:WaitForChild("TempPlayerStatsModule")).GetValue("IsBeast") == true then\n'],
      ['\t\tif toggle == true and not hitPart:FindFirstChild("RopePart") then', '\t\tif playerStats.GetValue("IsBeast") ~= true then return end\n'
        + '\t\tif toggle == true and (plr.Character.Torso.Position - player.Character.Torso.Position).Magnitude <= 30 and not hitPart:FindFirstChild("RopePart") then'],
    ] },
  ],
};
