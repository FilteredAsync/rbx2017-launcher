'use strict';

// Mega Fun Obby.

// The checkpoints in walking order (X, Y, Z): the copy has no numbers for them.
const CHECKPOINTS = [
  '-158,14,274', '-296,14,274', '-418,14,274', '-444,48,274', '-521,48,274', '-516,65,155', '-380,65,151', '-281,65,67',
  '-281,87,-91', '-281,87,-174', '-400,87,-174', '-476,101,-174', '-564,101,-174', '-640,64,-174', '-775,64,-174', '-859,64,-175',
  '-937,64,-175', '-1012,64,-175', '-1098,64,-175', '-1128,283,-175', '-1128,283,-293', '-1125,428,-322', '-1057,428,-388', '-1125,428,-426',
  '-786,425,-388', '-601,425,-388', '-421,352,-388', '-335,349,-387', '169,87,-387', '386,87,-387', '507,87,-387', '596,87,-387',
  '596,87,-244', '596,115,-189', '630,115,64', '630,115,166', '630,115,294', '630,117,417', '630,117,520', '536,193,520',
  '349,235,508', '119,440,508', '-21,440,508', '-153,440,508', '-430,226,510', '-491,258,526', '-520,229,483', '-638,229,511',
  '-774,229,499', '-1014,229,481', '-1073,229,480', '-1116,225,505', '-1260,224,506', '-1393,225,506', '-1389,224,295', '-1389,258,165',
  '-1389,256,39',
];

// The checkpoints' own scripts bring back only the player object that touched
// one first: not after a rejoin, and nothing was saved. They stay; on a first
// visit both move the player to the same place.
const CHECKPOINT_SCRIPT = `-- Brings players back to their checkpoint, also after a rejoin or a server restart, and sets Stage
local Players = game:GetService("Players")
local ServerStorage = game:GetService("ServerStorage")
local saved = game:GetService("DataStoreService"):GetDataStore("ObbyCheckpoint")
local order = {${CHECKPOINTS.map((place) => `{${place}}`).join(', ')}}
local data = ServerStorage:FindFirstChild("CheckpointData") or Instance.new("Folder")
data.Name = "CheckpointData"
data.Parent = ServerStorage
local unread = {} -- players whose saved checkpoint could not be read: not written over

local function name(part)
	return math.floor(part.Position.X + 0.5) .. "," .. math.floor(part.Position.Y + 0.5) .. "," .. math.floor(part.Position.Z + 0.5)
end
local function find(key, parent)
	for _, child in pairs(parent:GetChildren()) do
		if child.Name == "Checkpoint" and child:IsA("BasePart") and name(child) == key then return child end
		local found = find(key, child)
		if found then return found end
	end
end
local function number(part)
	for i, place in ipairs(order) do
		if (part.Position - Vector3.new(place[1], place[2], place[3])).magnitude < 3 then return i end
	end
	return 0
end
local function setStage(mine)
	local player = Players:GetPlayerByUserId(tonumber(mine.Name))
	local stage = player and player:FindFirstChild("leaderstats") and player.leaderstats:FindFirstChild("Stage")
	if stage and mine.Value then stage.Value = math.max(stage.Value, number(mine.Value)) end
end
local function watch(mine)
	mine.Changed:connect(function() setStage(mine) end)
	setStage(mine)
end
data.ChildAdded:connect(watch)
for _, mine in pairs(data:GetChildren()) do watch(mine) end

Players.PlayerAdded:connect(function(player)
	local id = tostring(player.UserId)
	player.CharacterAdded:connect(function(character)
		wait()
		local mine = data:FindFirstChild(id)
		if mine and mine.Value then character:MoveTo(mine.Value.Position + Vector3.new(math.random(-4, 4), 4, math.random(-4, 4))) end
	end)
	if not data:FindFirstChild(id) then
		local ok, key = pcall(function() return saved:GetAsync(id) end)
		if not ok then unread[id] = true end
		local part = ok and key and find(key, workspace) or nil
		if not data:FindFirstChild(id) then
			local mine = Instance.new("ObjectValue")
			mine.Name = id
			mine.Value = part
			mine.Parent = data
			if part and player.Character then player.Character:MoveTo(part.Position + Vector3.new(0, 4, 0)) end
		end
	end
	player:WaitForChild("leaderstats"):WaitForChild("Stage")
	setStage(data:WaitForChild(id))
end)
Players.PlayerRemoving:connect(function(player)
	local id = tostring(player.UserId)
	local mine = data:FindFirstChild(id)
	local key = mine and mine.Value and not unread[id] and name(mine.Value)
	unread[id] = nil
	if mine then mine:Destroy() end -- the next visit reads the saved one
	if key then pcall(function() saved:SetAsync(id, key) end) end
end)
`;

// The gifts' own script worked on the players' screens from the server, which
// it does not see there. The server now keeps the time and hands out the
// tools; the buttons are on the client. Gifts are told apart by their time:
// all eight buttons have the same name.
const GIFTS_SERVER = `-- Playtime gifts: the server keeps the time and hands out the tools, the buttons are in GiftsFrame
local Players = game:GetService("Players")
local store = game:GetService("DataStoreService"):GetDataStore("PlaytimeRewards3")
local buttons = game:GetService("StarterGui").StageUI.HUD.Frames.GiftsFrame.GiftsButtons.Inside
local remote = Instance.new("RemoteFunction")
remote.Name = "PlaytimeGifts"
remote.Parent = game:GetService("ReplicatedStorage")
local gifts, joined, claimed, unread = {}, {}, {}, {}
for _, button in pairs(buttons:GetChildren()) do
	if button:IsA("TextButton") then gifts[tostring(button.ReqTime.Value)] = button.Item end
end
local function give(player, key)
	local backpack = player:WaitForChild("Backpack", 10)
	if backpack then gifts[key]:Clone().Parent = backpack end
end
local function added(player)
	joined[player] = tick()
	local ok, saved = pcall(function() return store:GetAsync(tostring(player.UserId)) end)
	unread[player] = not ok or nil
	claimed[player] = ok and saved or {}
	local function spawned()
		for key in pairs(claimed[player] or {}) do if gifts[key] then give(player, key) end end
	end
	player.CharacterAdded:connect(spawned)
	if player.Character then spawned() end
end
Players.PlayerAdded:connect(added)
for _, player in pairs(Players:GetPlayers()) do spawn(function() added(player) end) end
Players.PlayerRemoving:connect(function(player) joined[player] = nil claimed[player] = nil unread[player] = nil end)
remote.OnServerInvoke = function(player, key)
	while player.Parent and not claimed[player] do wait() end
	local mine = claimed[player]
	if not mine then return 0, {} end
	local played = tick() - joined[player]
	if type(key) == "string" and gifts[key] and not mine[key] and played >= tonumber(key) - 1 then
		mine[key] = true
		give(player, key)
		-- The saved list could not be read: a save now would wipe it.
		if not unread[player] then pcall(function() store:SetAsync(tostring(player.UserId), mine) end) end
	end
	return played, mine
end
`;

const GIFTS_CLIENT = `local frame = script.Parent
local remote = game:GetService("ReplicatedStorage"):WaitForChild("PlaytimeGifts")
local list = {}
for _, button in pairs(frame:WaitForChild("GiftsButtons"):WaitForChild("Inside"):GetChildren()) do
	if button:IsA("TextButton") then
		local label = Instance.new("TextLabel")
		label.Name = "Timer"
		label.BackgroundTransparency = 1
		label.Size = UDim2.new(1, 0, 0.35, 0)
		label.Position = UDim2.new(0, 0, 0.65, 0)
		label.Font = Enum.Font.SourceSansBold
		label.TextScaled = true
		label.TextColor3 = Color3.new(1, 1, 1)
		label.TextStrokeTransparency = 0
		label.ZIndex = 10
		label.Parent = button
		list[#list + 1] = {button = button, label = label, key = tostring(button.ReqTime.Value)}
	end
end
local start, mine = tick(), {}
local function show()
	local count = 0
	for _, gift in pairs(list) do
		local left = tonumber(gift.key) - (tick() - start)
		if mine[gift.key] then
			count = count + 1
			gift.label.Text = "Claimed"
			gift.button.Claimed.Visible = true
		elseif left <= 0 then
			gift.label.Text = "Claim!"
		else
			gift.label.Text = string.format("%d:%02d", math.floor(left / 60), math.floor(left % 60))
		end
	end
	frame.TotalClaimed.Text = count == #list and "All Gifts Claimed!" or count .. "/" .. #list .. " Claimed"
end
local function ask(key)
	local played, now = remote:InvokeServer(key)
	start, mine = tick() - played, now
	show()
end
for _, gift in pairs(list) do
	gift.button.MouseButton1Click:connect(function() if not mine[gift.key] then ask(gift.key) end end)
end
ask()
while true do wait(1) show() end
`;

module.exports = {
  game: 'Mega Fun Obby',
  marks: ['Altera o tempo de renascimento de todos os jogadores para zero', 'ReplicatedStorage.IDs.Gamepasses:WaitForChild(Button.Name).Value'],
  scripts: [
    // Awards badge number 0 to every visitor every five seconds, also after they left.
    { name: 'badges without a number', pairs: [['\twhile wait(5) do', '\tdo return end\n\twhile wait(5) do']] },
    // The path tools put their help text under the player, where nothing draws it.
    { name: 'help text of the path tools',
      all: true,
      pairs: [
        ['script.Parent.Parent.Parent:GetChildren()', 'script.Parent.Parent.Parent.PlayerGui:GetChildren()'],
        ['s.Parent = script.Parent.Parent.Parent', 's.Parent = script.Parent.Parent.Parent.PlayerGui'],
      ] },
    // The lobby pads ask for passes nothing gives anything for; the store has the same three.
    // The carpet's and the radio's pad also lie under the floor, 0.7 lower than the speed coil's: nobody touches them there.
    { name: 'carpet pad', pairs: [['ID = 2033612395 ', 'script.Parent.CFrame = script.Parent.CFrame + Vector3.new(0, 0.7, 0); ID = 751578129 ']] },
    { name: 'speed coil pad', pairs: [['ID = 2032388398 ', 'ID = 752875780 ']] },
    { name: 'radio pad', pairs: [['ID = 2032382379 ', 'script.Parent.CFrame = script.Parent.CFrame + Vector3.new(0, 0.7, 0); ID = 751507094 ']] },
  ],
  place: [
    { name: 'checkpoints that stay', kind: 'add', parent: 'ServerScriptService', scriptClass: 'Script', scriptName: 'KeptCheckpoints', source: CHECKPOINT_SCRIPT },
    { name: 'old gifts script', kind: 'remove', className: 'Script', objectName: 'PlaytimeHandler', at: 'ServerScriptService.Assets.Scripts' },
    { name: 'gifts on the server', kind: 'add', parent: 'ServerScriptService', scriptClass: 'Script', scriptName: 'PlaytimeGifts', source: GIFTS_SERVER },
    { name: 'gifts on the screen', kind: 'add', at: 'StarterGui.StageUI.HUD.Frames.GiftsFrame', scriptClass: 'LocalScript', scriptName: 'PlaytimeGifts', source: GIFTS_CLIENT },
    // 2017 does not draw what a list has placed once it is scrolled out of view, and the shop's only frame is shorter than what is in it.
    { name: 'last row of the store', kind: 'remove', className: 'UIListLayout', objectName: 'List', at: 'StarterGui.StageUI.HUD.Frames.StoreFrame.Selection.Scrolling' },
    // Any client could kill everybody or set a stage; nothing in the game uses these two.
    { name: 'kill and skip events', kind: 'remove', className: 'Script', objectName: 'KillAllScript, SkipToEndScript', at: 'ServerScriptService.Assets.Products.Products' },
    // Loads somebody else's admin module (its number is too big for 2017, so nothing runs today).
    { name: 'admin loader', kind: 'remove', className: 'Script', objectName: 'Loader', at: 'ServerScriptService.HD Admin.Settings' },
    // No pass in this game has a machine gun.
    { name: 'machine gun pad', kind: 'remove', className: 'Model', objectName: 'machinegun', at: 'Workspace.GAMEPASSES.VIP gamepass' },
  ],
  passes: [752875780, 751302135, 751518069, 753170673, 748919269, 749116334, 751578129, 751507094, 749624304, 753034728, 748600928, 751341180, 751487038, 749209276],
  // VIP and Double Jump do nothing in this copy; the other four are the pads' old numbers.
  offSale: [751518069, 748919269, 2033612395, 2032388398, 2032382379, 2034116393],
};
