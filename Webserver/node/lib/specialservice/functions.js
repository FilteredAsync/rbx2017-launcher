'use strict';

// The second half of the reference (reference.js explains the form of "members"
// and "examples"): what is not an instance.
//
// kind: "service"  game:GetService(name)
//       "object"   what a function gives, or a class that is only a table
//       "special"  functions of SpecialService: Special:Name(...)
//       "direct"   newer functions of 2017's own things, written as in newer
//                  Roblox. "on": what stands in front, "special": SpecialService
//                  has them too, as Special:Name(thing, ...)
//       "library"  newer functions of table, string and so on. "list": when
//                  names say enough
// new: since Radon 3.0.

// game:GetService(name) of services 2017 does not have.
const services = [
  {
    name: 'ProximityPromptService', group: 'In the world',
    about: 'Every prompt of the game in one place.',
    members: `
Enabled: bool = true -- Off: no prompt shows. Set it in a LocalScript.
MaxPromptsVisible: number = 16 -- The most that show at once.
event PromptTriggered(prompt, player) -- A player used one.
event PromptTriggerEnded(prompt, player) -- They let go of the key after that.
event PromptButtonHoldBegan(prompt, player) -- They started to hold the key.
event PromptButtonHoldEnded(prompt, player) -- They stopped holding it.
event PromptShown(prompt, inputType) -- One appeared. Only in LocalScripts.
event PromptHidden(prompt) -- One went away. Only in LocalScripts.`,
    examples: [{
      title: 'One script for all coins', where: 'server', code: `
local Prompts = game:GetService("ProximityPromptService")

for i = 1, 3 do
	local coin = Instance.new("Part")
	coin.Name = "Coin"
	coin.Anchored = true
	coin.Size = Vector3.new(2, 2, 2)
	coin.Position = Vector3.new(i * 8, 3, 0)
	coin.Parent = workspace
	local prompt = Instance.new("ProximityPrompt")
	prompt.ActionText = "Take"
	prompt.Parent = coin
end

Prompts.PromptTriggered:Connect(function(prompt, player)
	if prompt.Parent.Name == "Coin" then
		prompt.Parent:Destroy()
		print(player.Name .. " took a coin")
	end
end)`,
    }],
  },
  {
    name: 'MessagingService', group: 'Between servers', new: true,
    about: 'Sends messages to all servers of your game, subplaces too. Only in Scripts.',
    members: `
:PublishAsync(topic, message) -- Sends it. message: text, a number or a table, up to 1024 letters.
:SubscribeAsync(topic, f) -> connection -- Calls f({Data = message, Sent = time}) for every message, also for your own server's.`,
    notes: ['A message takes up to two seconds. A game can send 600 in a minute.', 'In Studio only the test itself gets them.'],
    examples: [{
      title: 'Say something in every server', where: 'server', code: `
local Special = game:GetService("SpecialService")
local Messages = game:GetService("MessagingService")

Messages:SubscribeAsync("News", function(message)
	print("News: " .. message.Data)
	Special:Announce(message.Data)
end)

Special:AddCommand("news", function(player, words, text)
	Messages:PublishAsync("News", text)
end, {})

wait(3)
Messages:PublishAsync("News", "A new server has started.")`,
    }],
  },
  {
    name: 'MemoryStoreService', group: 'Between servers', new: true,
    about: 'Fast memory that all servers of your game share, for things that may be gone tomorrow: queues, auctions, who is online. Only in Scripts.',
    members: `
:GetSortedMap(name) -> MemoryStoreSortedMap -- Keys and values in an order.
:GetHashMap(name) -> MemoryStoreHashMap -- Keys and values.
:GetQueue(name, seconds) -> MemoryStoreQueue -- A line. What a server reads is hidden from the others for so many seconds (30).`,
    notes: ['A game has room for 8 MB. One value can have 32 KB.', 'Everything is lost when Radon restarts. Save what matters in a DataStore.'],
    examples: [{
      title: 'How many are in all servers', where: 'server', code: `
local Memory = game:GetService("MemoryStoreService")
local online = Memory:GetSortedMap("Online")
local server = game.JobId ~= "" and game.JobId or "Studio"

while true do
	online:SetAsync(server, #game.Players:GetPlayers(), 60)
	local all = 0
	for _, item in ipairs(online:GetRangeAsync(Enum.SortDirection.Ascending, 100)) do
		all = all + item.value
	end
	print(all .. " players are online")
	wait(30)
end`,
    }],
  },
  {
    name: 'TextChatService', group: 'Chat', new: true,
    about: 'Answers games that were made for the newer chat. The chat window is still the one of 2017.',
    members: `
ChatVersion: Enum.ChatVersion = LegacyChatService -- Always this, so games that know both chats use the older one.
TextChannels: Folder -- Holds RBXGeneral and RBXSystem.
event MessageReceived(message) -- A player said something. message has Text and TextSource.`,
    notes: ['A channel has DisplaySystemMessage(text) and SendAsync(text), for LocalScripts.', 'OnIncomingMessage does nothing. Use Special:SetChatStyle(player, style).'],
    examples: [{
      title: 'A tip in the chat window', where: 'client', code: `
local TextChatService = game:GetService("TextChatService")
local general = TextChatService:WaitForChild("TextChannels"):WaitForChild("RBXGeneral")

wait(3)
general:DisplaySystemMessage("Press E near the door.")
print("The tip is in the chat")`,
    }],
  },
];

const objects = [
  {
    name: 'MemoryStoreSortedMap', group: 'Between servers', new: true, kind: 'object',
    about: 'From MemoryStoreService:GetSortedMap(name).',
    members: `
:SetAsync(key, value, seconds, sortKey) -> bool -- Keeps a value for so many seconds. sortKey: a number or text to sort by.
:GetAsync(key) -> value, sortKey -- nil when there is none.
:UpdateAsync(key, f, seconds) -> value, sortKey -- Calls f(value, sortKey) and keeps what it returns. Safe when several servers do it at once.
:RemoveAsync(key) -- Forgets it.
:GetRangeAsync(direction, count, above, below) -> list -- Up to 200 of {key, value, sortKey}, in order.
:GetSizeAsync() -> number -- How many there are.`,
    examples: [{
      title: 'The highest bid', where: 'server', code: `
local Memory = game:GetService("MemoryStoreService")
local bids = Memory:GetSortedMap("Bids")

local function bid(name, amount)
	return bids:UpdateAsync("Golden sword", function(old)
		if old and old.Amount >= amount then return nil end
		return {Name = name, Amount = amount}
	end, 600)
end

bid("Anna", 50)
bid("Ben", 40)
local best = bids:GetAsync("Golden sword")
print(best.Name .. " leads with " .. best.Amount)`,
    }],
  },
  {
    name: 'MemoryStoreHashMap', group: 'Between servers', new: true, kind: 'object',
    about: 'From MemoryStoreService:GetHashMap(name).',
    members: `
:SetAsync(key, value, seconds) -> bool -- Keeps a value for so many seconds.
:GetAsync(key) -> value -- nil when there is none.
:UpdateAsync(key, f, seconds) -> value -- Calls f(value) and keeps what it returns.
:RemoveAsync(key) -- Forgets it.
:ListItemsAsync(count) -> pages -- GetCurrentPage gives a list of {key, value}, AdvanceToNextPageAsync goes on until IsFinished.
:GetSizeAsync() -> number -- How many there are.`,
    examples: [{
      title: 'Remember something for a minute', where: 'server', code: `
local Memory = game:GetService("MemoryStoreService")
local map = Memory:GetHashMap("Rounds")

map:SetAsync("Winner", "Anna", 60)
print("The last winner was " .. map:GetAsync("Winner"))`,
    }],
  },
  {
    name: 'MemoryStoreQueue', group: 'Between servers', new: true, kind: 'object',
    about: 'From MemoryStoreService:GetQueue(name, seconds).',
    members: `
:AddAsync(value, seconds, priority) -- Puts a value at the end. Higher priorities come first.
:ReadAsync(count, all, seconds) -> list, id -- Takes the first ones, and waits so many seconds for them (-1: for as long as it takes). all: only when there are that many.
:RemoveAsync(id) -- Say that you are done with what ReadAsync gave. Otherwise others get it again.
:GetSizeAsync() -> number -- How many wait.`,
    examples: [{
      title: 'Find two players for a match', where: 'server', code: `
local Memory = game:GetService("MemoryStoreService")
local queue = Memory:GetQueue("Duel")

queue:AddAsync("Anna", 120)
queue:AddAsync("Ben", 120)

local names, id = queue:ReadAsync(2, true, 10)
if #names == 2 then
	queue:RemoveAsync(id)
	print(names[1] .. " against " .. names[2])
end`,
    }],
  },
  {
    name: 'ProfileStore', group: 'Saving', new: true, kind: 'object',
    about: 'From Special:GetProfileStore(name, template). Saves every player\'s data in a DataStore, and never lets two servers write the same data.',
    members: `
:Load(player) -> Profile -- Waits until no other server has it. nil when the player left meanwhile.
:Get(player) -> Profile -- The one that is loaded here, or nil.
:View(userId) -> table -- A copy of somebody's data, also when they are not here. nil when there is none.`,
    notes: ['A profile is saved once a minute, when the player leaves and when the server closes.', 'Instead of a player any text can be the key, for a guild or the like.'],
    examples: [{
      title: 'Coins that are saved', where: 'server', code: `
local Special = game:GetService("SpecialService")
local store = Special:GetProfileStore("Players", {Coins = 100, Items = {}})

local function join(player)
	local profile = store:Load(player)
	if not profile then return end
	local stats = Special:Leaderstats(player, {Coins = profile.Data.Coins})
	print(player.Name .. " has " .. profile.Data.Coins .. " coins")
	while profile.Active do
		wait(5)
		profile.Data.Coins = profile.Data.Coins + 1
		stats.Coins.Value = profile.Data.Coins
	end
end

game.Players.PlayerAdded:Connect(join)
for _, player in ipairs(game.Players:GetPlayers()) do spawn(function() join(player) end) end`,
    }],
  },
  {
    name: 'Profile', group: 'Saving', new: true, kind: 'object',
    about: 'What ProfileStore:Load gives.',
    members: `
Data: table -- What is saved. Change what is in it, whenever you like: text, numbers, true and false, and tables of them.
Active: bool = true -- false once it was saved for the last time. Don't change Data then.
IsNew: bool -- true when nothing was saved before.
Player: Player -- Whose it is.
event Released() -- It was saved for the last time.
:Save() -> bool, text -- Saves now. false and why when it didn't work.
:Release() -- Saves for the last time, so that other servers can load it. Happens by itself when the player leaves.`,
  },
  {
    name: 'Leaderboard', group: 'Saving', new: true, kind: 'object',
    about: 'From Special:GetLeaderboard(name). The best players of all servers.',
    members: `
:Set(player, value) -- A whole number, 0 or more. Also with a user ID.
:GetTop(count, lowest) -> list -- Up to 100 of {Rank, UserId, Name, Value}. lowest: the smallest first.`,
    examples: [{
      title: 'A board on a wall', where: 'server', code: `
local Special = game:GetService("SpecialService")
local board = Special:GetLeaderboard("Wins")

game.Players.PlayerAdded:Connect(function(player)
	board:Set(player, math.random(100))
end)

local wall = Instance.new("Part")
wall.Anchored = true
wall.Size = Vector3.new(12, 10, 1)
wall.Position = Vector3.new(0, 6, -20)
wall.Parent = workspace
local gui = Instance.new("SurfaceGui", wall)
gui.Face = Enum.NormalId.Back
local label = Instance.new("TextLabel", gui)
label.Size = UDim2.new(1, 0, 1, 0)
label.TextSize = 50

while true do
	wait(5)
	local lines = {}
	for i, entry in ipairs(board:GetTop(5)) do
		lines[i] = entry.Rank .. ". " .. entry.Name .. " " .. entry.Value
	end
	label.Text = table.concat(lines, "\\n")
	print("Top: " .. table.concat(lines, ", "))
	wait(55)
end`,
    }],
  },
  {
    name: 'Path', group: 'Characters', kind: 'object',
    about: 'From PathfindingService:CreatePath(options). options can have AgentCanJump = false.',
    members: `
Status: Enum.PathStatus -- Success when there is a way.
event Blocked(index) -- Something came in the way, before that waypoint.
event Unblocked(index) -- It is free again.
:ComputeAsync(from, to) -- Looks for a way between two places, up to 512 studs.
:GetWaypoints() -> list -- {Position, Action}. Action is "Walk", or "Jump" where the character has to jump to get there.
:CheckOcclusionAsync(start) -> number -- 2017's own check, see Blocked.`,
    notes: ['Other options, like AgentRadius, are ignored: 2017 always plans for a normal character.', 'Special:WalkTo(character, goal) does all of this for you.'],
    examples: [{
      title: 'Show the way', where: 'server', code: `
local PathfindingService = game:GetService("PathfindingService")

local path = PathfindingService:CreatePath()
path:ComputeAsync(Vector3.new(0, 3, 20), Vector3.new(60, 3, 60))
if path.Status == Enum.PathStatus.Success then
	for _, point in ipairs(path:GetWaypoints()) do
		local dot = Instance.new("Part")
		dot.Anchored = true
		dot.CanCollide = false
		dot.Size = Vector3.new(1, 1, 1)
		dot.Position = point.Position
		dot.Parent = workspace
	end
	print("The way has " .. #path:GetWaypoints() .. " points")
end`,
    }],
  },
  {
    name: 'TeleportOptions', group: 'Between servers', new: true, kind: 'object', table: true,
    about: 'From Instance.new("TeleportOptions"), for TeleportService:TeleportAsync.',
    members: `
ShouldReserveServer: bool = false -- Starts a new server only for these players.
ReservedServerAccessCode: string = -- Goes to a server you reserved before.
ServerInstanceId: string = -- Goes to this server: the game.JobId of it.
:SetTeleportData(data) -- Something for the other place: text, numbers and tables.
:GetTeleportData() -> value -- What you set.`,
  },
  {
    name: 'TextChatCommand', group: 'Chat', new: true, kind: 'object', table: true,
    about: 'From Instance.new("TextChatCommand"). Works once it has a Parent. Special:AddCommand can do more.',
    members: `
PrimaryAlias: string = -- What players type, like /dance.
SecondaryAlias: string = -- A second name.
Enabled: bool = true -- Off: it is only text.
event Triggered(source, text) -- A player typed it. source has UserId and Name.`,
    examples: [{
      title: 'A command', where: 'server', code: `
local TextChatService = game:GetService("TextChatService")

local command = Instance.new("TextChatCommand")
command.PrimaryAlias = "/dance"
command.Parent = TextChatService

command.Triggered:Connect(function(source, text)
	print(source.Name .. " typed " .. text)
end)
print("Type /dance")`,
    }],
  },
  {
    name: 'Spring', group: 'Motion', new: true, kind: 'object',
    about: 'From Special.Spring.new(value, speed, damping). A number, Vector2 or Vector3 that swings to its Target. Good for cameras, doors and buttons.',
    members: `
Target: number -- Where it goes. Set it whenever you like.
Position: number -- Where it is now.
Velocity: number -- How fast it moves now.
Speed: number = 10 -- Higher is faster.
Damping: number = 1 -- 1 stops at the target, 0.3 swings around it for a while.
:Push(velocity) -- Gives it a push. It swings back.
:IsResting() -> bool -- true when it has stopped.
:Follow(object, property) -> connection -- Keeps a property where the spring is.`,
    examples: [{
      title: 'A button that jumps when the mouse is on it', where: 'gui', code: `
local Special = game:GetService("SpecialService")

local button = Instance.new("TextButton")
button.Text = "Shop"
button.TextSize = 20
button.Position = UDim2.new(0, 20, 0, 300)
button.Parent = script.Parent

local size = Special.Spring.new(100, 20, 0.4)
game:GetService("RunService").RenderStepped:Connect(function()
	button.Size = UDim2.new(0, size.Position, 0, size.Position / 2)
end)

button.MouseEnter:Connect(function() size.Target = 130 end)
button.MouseLeave:Connect(function() size.Target = 100 end)
size:Push(500)
wait(3)
print("It is " .. math.floor(size.Position + 0.5) .. " wide")`,
    }],
  },
  {
    name: 'Sequence', group: 'Motion', new: true, kind: 'object',
    about: 'From Special:TweenSequence(steps, times).',
    members: `
Playing: bool = true -- false when it is over.
event Completed(finished) -- It is over. finished is false after Stop.
:Stop() -- Stops where it is.
:Wait() -- Waits until it is over.`,
  },
  {
    name: 'Zone', group: 'In the world', new: true, kind: 'object',
    about: 'From Special.Zone.new(part). Tells who is in a part, or in any part of a model or folder. More reliable than Touched.',
    members: `
event PlayerEntered(player) -- Somebody came in.
event PlayerLeft(player) -- Somebody went out, died or left.
:GetPlayers() -> list -- Who is in it now.
:Contains(position) -> bool -- Is this place in it?
:Destroy() -- Stops looking.`,
    notes: ['It looks four times a second, and only once you use one of the events.'],
    examples: [{
      title: 'A safe zone', where: 'part', code: `
local Special = game:GetService("SpecialService")
local part = script.Parent
part.Anchored = true
part.CanCollide = false
part.Transparency = 0.7
part.Size = Vector3.new(20, 12, 20)

local zone = Special.Zone.new(part)
zone.PlayerEntered:Connect(function(player)
	print(player.Name .. " is safe")
	Special:ShowMessage(player, "You are safe here.")
	Instance.new("ForceField", player.Character)
end)
zone.PlayerLeft:Connect(function(player)
	print(player.Name .. " is not safe anymore")
	local shield = player.Character and player.Character:FindFirstChildOfClass("ForceField")
	if shield then shield:Destroy() end
end)`,
    }],
  },
  {
    name: 'Cleaner', group: 'Everyday helpers', new: true, kind: 'object',
    about: 'From Special.Cleaner.new(). Remembers things that have to go away together, like everything of a round.',
    members: `
:Add(thing) -> thing -- An object, a connection, a function to call, or a table with Destroy.
:Connect(event, f) -> connection -- Connects and remembers it.
:Clean() -- Everything goes away. You can use it again after that.
:Destroy() -- The same as Clean.
:LinkTo(object) -> Cleaner -- Cleans when this object leaves the game.`,
    examples: [{
      title: 'Clean up after a round', where: 'server', code: `
local Special = game:GetService("SpecialService")
local round = Special.Cleaner.new()

for i = 1, 5 do
	local ball = round:Add(Instance.new("Part"))
	ball.Shape = Enum.PartType.Ball
	ball.Position = Vector3.new(i * 5, 20, 0)
	ball.Parent = workspace
end
round:Connect(game.Players.PlayerRemoving, function(player)
	print(player.Name .. " left the round")
end)
round:Add(function() print("The round is over") end)

wait(5)
round:Clean()`,
    }],
  },
  {
    name: 'Signal', group: 'Everyday helpers', kind: 'object',
    about: 'From Special.Signal.new(). An event of your own.',
    members: `
:Connect(f) -> connection -- Calls f every time it fires. The connection has Disconnect.
:Once(f) -> connection -- Calls f the next time only.
:Wait() -> ... -- Waits until it fires.
:Fire(...) -- Calls everybody. Tables stay the same tables, unlike with a BindableEvent.`,
    examples: [{
      title: 'Tell other code that a round began', where: 'server', code: `
local Special = game:GetService("SpecialService")
local roundBegan = Special.Signal.new()

roundBegan:Connect(function(map)
	print("The round begins on " .. map)
end)

roundBegan:Fire("Castle")`,
    }],
  },
];

const functions = [
  {
    name: 'Saving data', group: 'Saving', new: true, kind: 'special',
    about: 'For scores, coins and everything else that should be there tomorrow. Only in Scripts.',
    members: `
:GetProfileStore(name, template) -> ProfileStore -- Saves every player's data. template: what a new player has.
:Leaderstats(player, values) -> Folder -- Shows numbers in the player list, like {Coins = 10}. Change them in the folder it returns.
:GetLeaderboard(name) -> Leaderboard -- The best of all servers.
:Retry(times, f, ...) -> bool, ... -- Calls f(...) until it works, with longer and longer waits. true and what f returned, or false and the error.`,
    examples: [{
      title: 'Try three times', where: 'server', code: `
local Special = game:GetService("SpecialService")

local worked, name = Special:Retry(3, function()
	return game.Players:GetNameFromUserIdAsync(1)
end)
if worked then print("User 1 is " .. name) else warn(name) end`,
    }],
  },
  {
    name: 'Moving characters', group: 'Characters', new: true, kind: 'special',
    about: 'For enemies, pets and shopkeepers.',
    members: `
:WalkTo(character, goal, options) -> bool, text -- Walks around walls and jumps where it has to, to a place or to a part that may move. true when it got there, or false and why. options can have Distance = 4 and Timeout = 60.
:StopWalking(character) -- Ends that walk.
:CreateCharacter(userId) -> Model -- A character that looks like this player.
:PlayAnimation(character, animationId, options) -> AnimationTrack -- options can have Looped, Speed, Weight, FadeTime and Priority.
:GetPlayerFromPart(part) -> Player -- The player whose character this part belongs to, or nil. For Touched.`,
    notes: ['One character can only do one walk: a second WalkTo ends the first.', 'CreateCharacter makes the six-part body (R6).'],
    examples: [{
      title: 'A zombie that follows the nearest player', where: 'server', code: `
local Special = game:GetService("SpecialService")

local zombie = Special:CreateCharacter(1)
zombie.Name = "Zombie"
zombie.Parent = workspace
zombie:MoveTo(Vector3.new(30, 5, -30))

while zombie.Parent and zombie.Humanoid.Health > 0 do
	local best, bestDistance = nil, 200
	for _, player in ipairs(game.Players:GetPlayers()) do
		local root = player.Character and player.Character:FindFirstChild("HumanoidRootPart")
		local distance = root and (root.Position - zombie.HumanoidRootPart.Position).magnitude or 1000
		if distance < bestDistance then best, bestDistance = root, distance end
	end
	if best then
		local there = Special:WalkTo(zombie, best, {Distance = 5, Timeout = 10})
		if there then
			print("The zombie got " .. best.Parent.Name)
			best.Parent.Humanoid:TakeDamage(10)
		end
	end
	wait(1)
end`,
    }],
  },
  {
    name: 'Chat commands and messages', group: 'Chat', new: true, kind: 'special',
    about: 'Commands stay out of the chat window, so only the player who typed them knows.',
    members: `
:AddCommand(names, f, allowed) -> command -- Calls f(player, words, text) when a player types /name. names: one or a list. If f returns text, the player reads it. allowed: a list of names and user IDs, or a function; you can always use it. command:Remove() ends it.
:FindPlayers(text, player) -> list -- "me", "all", "others" or the first letters of a name.
:ShowMessage(player, text, color) -- A line in the chat window that only this player sees. In LocalScripts: ShowMessage(text, color).
:Announce(text, color) -- A line for everybody in this server.
:SetChatStyle(player, style) -- How this player's chat looks: NameColor, ChatColor, Font, TextSize.`,
    examples: [{
      title: '/heal and /speed', where: 'server', code: `
local Special = game:GetService("SpecialService")

Special:AddCommand({"heal", "h"}, function(player)
	player.Character.Humanoid.Health = 100
	print(player.Name .. " was healed")
	return "You were healed."
end)

-- Only for you and Anna:
Special:AddCommand("speed", function(player, words)
	for _, target in ipairs(Special:FindPlayers(words[1], player)) do
		target.Character.Humanoid.WalkSpeed = tonumber(words[2]) or 16
	end
end, {"Anna"})

game.Players.PlayerAdded:Connect(function(player)
	Special:SetChatStyle(player, {NameColor = Color3.fromRGB(255, 200, 0)})
	Special:ShowMessage(player, "Type /heal when you are hurt.", Color3.fromRGB(0, 162, 255))
end)
print("The commands are ready")`,
    }],
  },
  {
    name: 'Tweens', group: 'Motion', kind: 'special',
    about: 'Shorter than TweenService, and for newer instances too.',
    members: `
:Tween(object, seconds, properties, style, direction) -> Tween -- Starts at once.
:TweenSequence(steps, times) -> Sequence -- One after the other. A step is {object, seconds, properties, style, direction}, a number of seconds to wait, a function, or {together = {step, step}}. times: how often, math.huge for ever.
:Lerp(a, b, t) -> value -- Between two numbers, vectors, colors or CFrames. t = 0.5 is the middle.`,
    examples: [{
      title: 'A lift', where: 'part', code: `
local Special = game:GetService("SpecialService")
local lift = script.Parent
lift.Anchored = true
local down = lift.CFrame

Special:TweenSequence({
	{lift, 2, {CFrame = down + Vector3.new(0, 15, 0)}},
	function() print("The lift is up") end,
	2,
	{lift, 2, {CFrame = down}},
	2,
}, math.huge)`,
    }],
  },
  {
    name: 'Sounds', group: 'Motion', new: true, kind: 'special',
    about: 'In a LocalScript only that player hears it, in a Script everybody.',
    members: `
:PlaySound(id, options) -> Sound -- Plays it once and removes it. options can have Volume, Speed, Looped, MaxDistance, SoundGroup, and Parent: a part, to hear it from there.
:FadeSound(sound, volume, seconds) -> Tween -- Makes it louder or quieter. It starts by itself, and stops at 0.`,
    examples: [{
      title: 'A click, and music that fades in', where: 'client', code: `
local Special = game:GetService("SpecialService")

Special:PlaySound("rbxasset://sounds/electronicpingshort.wav", {Volume = 1})

local music = Special:PlaySound("rbxasset://sounds/action_swim.mp3", {Looped = true, Volume = 0})
Special:FadeSound(music, 0.5, 2)
wait(4)
print("The music is at " .. music.Volume)
Special:FadeSound(music, 0, 2)`,
    }],
  },
  {
    name: 'Interface sizes', group: 'Interface', new: true, kind: 'special',
    about: 'What AutomaticSize does in newer Roblox.',
    members: `
:AutoSize(object, axis, padding) -> function -- Makes a Frame, label or button as big as what is in it, and keeps it so. axis: "X", "Y" or "XY". A ScrollingFrame gets its CanvasSize. The function it returns ends it.`,
    examples: [{
      title: 'A list that grows', where: 'gui', code: `
local Special = game:GetService("SpecialService")

local list = Instance.new("ScrollingFrame")
list.Position = UDim2.new(1, -220, 0, 100)
list.Size = UDim2.new(0, 200, 0, 150)
list.Parent = script.Parent
Instance.new("UIListLayout", list)
Special:AutoSize(list, "Y")

for i = 1, 12 do
	local row = Instance.new("TextLabel")
	row.Text = "Line " .. i
	row.Size = UDim2.new(1, 0, 0, 30)
	row.Parent = list
end
wait(1)
print("The list is " .. list.CanvasSize.Y.Offset .. " high")`,
    }],
  },
  {
    name: 'Numbers, lists and time', group: 'Everyday helpers', kind: 'special',
    about: 'Small things every game needs.',
    members: `
:FormatNumber(number) -> string -- 1234567 becomes 1,234,567.
:ShortNumber(number) -> string -- 1234567 becomes 1.2M.
:FormatTime(seconds) -> string -- 83 becomes 1:23.
:Shuffle(list) -> list -- Mixes a list.
:Choose(list) -> value -- One of it, by chance.
:DeepCopy(table) -> table -- A copy with copies of all tables in it.
:Debounce(f, seconds) -> function -- A function that ignores calls that come too soon after the last one (0.5 seconds).`,
    examples: [{
      title: 'Prices and a countdown', where: 'server', code: `
local Special = game:GetService("SpecialService")

print(Special:FormatNumber(1250000) .. " coins, short " .. Special:ShortNumber(1250000))
print("Today's map: " .. Special:Choose({"Castle", "Desert", "City"}))

for left = 5, 0, -1 do
	print("The round begins in " .. Special:FormatTime(left))
	wait(1)
end`,
    }],
  },
  {
    name: 'Finding objects', group: 'Newer functions', kind: 'special',
    about: 'Besides FindFirstChild and WaitForChild.',
    members: `
:GetAncestors(object) -> list -- Its parent, the parent of that and so on.
:FindFirstDescendant(object, name) -> object -- Looks in everything inside.
:GetTagged(tag) -> list -- Every object with this tag.
:GetInstanceAddedSignal(tag) -> event -- An object got the tag, or came into the game with it.
:GetInstanceRemovedSignal(tag) -> event -- It lost the tag or left the game.`,
    examples: [{
      title: 'Every lava part hurts', where: 'server', code: `
local Special = game:GetService("SpecialService")

local function lava(part)
	part.BrickColor = BrickColor.new("Bright red")
	part.Touched:Connect(function(hit)
		local player = Special:GetPlayerFromPart(hit)
		if player then player.Character.Humanoid:TakeDamage(5) end
	end)
end
Special:GetInstanceAddedSignal("Lava"):Connect(lava)
for _, part in ipairs(Special:GetTagged("Lava")) do lava(part) end

local part = Instance.new("Part")
part.Anchored = true
part.Position = Vector3.new(-20, 1, 0)
part.Size = Vector3.new(8, 1, 8)
part:AddTag("Lava")
part.Parent = workspace
print(#Special:GetTagged("Lava") .. " lava parts")`,
    }],
  },
];

// Newer methods of what 2017 has, that go through SpecialService.
const methods = [
  { name: 'BanAsync', on: 'Players', page: 'Bans' },
  { name: 'UnbanAsync', on: 'Players', page: 'Bans' },
  { name: 'GetBanHistoryAsync', on: 'Players', page: 'Bans' },
  { name: 'TeleportAsync', on: 'TeleportService', page: 'Teleports' },
  { name: 'GetJoinData', on: 'player', page: 'Teleports' },
  { name: 'CreateHumanoidModelFromUserId', on: 'Players', page: 'Characters of players' },
];

const direct = [
  {
    name: 'Bans', group: 'Players', new: true, kind: 'direct', on: 'Players',
    about: 'Keeps players out of your game, in all its servers. Only in Scripts.',
    members: `
:BanAsync(config) -- config: UserIds, a list; Duration in seconds, or -1 for good; DisplayReason, which the player reads; PrivateReason, only for you.
:UnbanAsync(config) -- config: UserIds.
:GetBanHistoryAsync(userId) -> pages -- GetCurrentPage gives {Ban, Duration, StartTime, DisplayReason, PrivateReason, Active}, the newest first.`,
    examples: [{
      title: 'Ban with a command', where: 'server', code: `
local Special = game:GetService("SpecialService")
local Players = game:GetService("Players")

Special:AddCommand("ban", function(player, words)
	local ok, id = pcall(function() return Players:GetUserIdFromNameAsync(words[1]) end)
	if not ok then return "There is no " .. words[1] .. "." end
	Players:BanAsync({
		UserIds = {id},
		Duration = 60 * 60 * 24,
		DisplayReason = "Come back tomorrow.",
		PrivateReason = "Banned by " .. player.Name,
	})
	return words[1] .. " is banned for a day."
end, {})
print("/ban is ready")`,
    }],
  },
  {
    name: 'Teleports', group: 'Between servers', new: true, kind: 'direct', on: 'TeleportService',
    about: 'TeleportAsync brings players to another place of your game, together and with data they can\'t change.',
    members: `
:TeleportAsync(placeId, players, options) -> result -- players: a list. options: TeleportOptions, or nothing. Only in Scripts.
player:GetJoinData() -> table -- In the other place: TeleportData and SourcePlaceId.`,
    notes: ['It doesn\'t work in Studio. Publish the game and try it there.'],
    examples: [{
      title: 'Take a team to a server of their own', where: 'server', code: `
local TeleportService = game:GetService("TeleportService")
local ARENA = 0 -- the ID of your other place

local function start(team)
	local options = Instance.new("TeleportOptions")
	options.ShouldReserveServer = true
	options:SetTeleportData({Map = "Castle"})
	TeleportService:TeleportAsync(ARENA, team, options)
end

game.Players.PlayerAdded:Connect(function(player)
	local data = player:GetJoinData().TeleportData
	print(player.Name .. " came with map " .. (data and data.Map or "none"))
end)`,
    }],
  },
  {
    name: 'Characters of players', group: 'Characters', new: true, kind: 'direct', on: 'Players',
    about: 'For statues, shopkeepers and enemies.',
    members: `
:CreateHumanoidModelFromUserId(userId) -> Model -- The same as Special:CreateCharacter(userId).`,
    examples: [{
      title: 'A statue of a player', where: 'server', code: `
local statue = game.Players:CreateHumanoidModelFromUserId(1)
statue.Parent = workspace
statue:MoveTo(Vector3.new(-30, 5, 0))
for _, part in ipairs(statue:GetDescendants()) do
	if part:IsA("BasePart") then part.Anchored = true end
end
print("A statue of " .. statue.Name)`,
    }],
  },
  {
    name: 'Attributes', group: 'Newer functions', kind: 'direct', on: 'object', special: true,
    about: 'Values with names on any object. Other players see what a Script sets.',
    members: `
:SetAttribute(name, value) -- Text, a number, true, false, a vector, a color. nil removes it.
:GetAttribute(name) -> value -- nil when there is none.
:GetAttributes() -> table -- All of them.
:GetAttributeChangedSignal(name) -> event -- Fires when it changes.`,
    examples: [{
      title: 'A door that remembers who opened it', where: 'part', code: `
local door = script.Parent
door.Anchored = true
door:SetAttribute("Opened", 0)
door:GetAttributeChangedSignal("Opened"):Connect(function()
	print("Opened " .. door:GetAttribute("Opened") .. " times")
end)

local prompt = Instance.new("ProximityPrompt", door)
prompt.Triggered:Connect(function()
	door:SetAttribute("Opened", door:GetAttribute("Opened") + 1)
end)
door:SetAttribute("Opened", 1)`,
    }],
  },
  {
    name: 'Tags', group: 'Newer functions', kind: 'direct', on: 'object', special: true,
    about: 'Mark objects that belong together. See also Finding objects.',
    members: `
:AddTag(tag) -- Gives it the tag.
:RemoveTag(tag) -- Takes it away.
:HasTag(tag) -> bool -- Does it have it?
:GetTags() -> list -- All its tags.`,
    examples: [{
      title: 'Tag a part', where: 'part', code: `
local part = script.Parent
part:AddTag("Lava")
print(part:HasTag("Lava"), #part:GetTags())`,
    }],
  },
  {
    name: 'Models', group: 'Newer functions', kind: 'direct', on: 'model', special: true,
    about: 'Move and scale whole models. PivotTo and GetPivot work on parts too.',
    members: `
:PivotTo(cframe) -- Moves it there.
:GetPivot() -> CFrame -- Where it is.
:ScaleTo(scale) -- 2 is twice as big as it was made.
:GetScale() -> number -- The scale it has now.
:GetBoundingBox() -> CFrame, Vector3 -- The middle and the size of a box around it.
:GetDescendants() -> list -- Everything inside, also what is inside of that.`,
    examples: [{
      title: 'Grow a tree', where: 'server', code: `
local tree = Instance.new("Model")
local trunk = Instance.new("Part")
trunk.Size = Vector3.new(1, 6, 1)
trunk.BrickColor = BrickColor.new("Brown")
trunk.Anchored = true
trunk.Position = Vector3.new(0, 3, -30)
trunk.Parent = tree
local leaves = trunk:Clone()
leaves.Size = Vector3.new(5, 4, 5)
leaves.BrickColor = BrickColor.new("Bright green")
leaves.Position = Vector3.new(0, 8, -30)
leaves.Parent = tree
tree.PrimaryPart = trunk
tree.Parent = workspace

for scale = 1, 3, 0.1 do
	tree:ScaleTo(scale)
	task.wait(0.05)
end
tree:PivotTo(CFrame.new(20, trunk.Size.Y / 2, -30))
print("The tree is " .. math.floor(trunk.Size.Y + 0.5) .. " studs high")`,
    }],
  },
  {
    name: 'Rays and boxes', group: 'Newer functions', kind: 'direct', on: 'workspace', special: true,
    about: 'Find out what is in a direction or in a place.',
    members: `
:Raycast(from, direction, params) -> RaycastResult -- What is hit first: Instance, Position, Normal, Material and Distance. nil when nothing is. direction is also how far.
:GetPartBoundsInBox(cframe, size, params) -> list -- Parts in a box.
:GetPartBoundsInRadius(position, radius, params) -> list -- Parts in a ball.
:GetPartsInPart(part, params) -> list -- Parts that are in this part.`,
    notes: ['params: RaycastParams.new() or OverlapParams.new(), with FilterDescendantsInstances and FilterType = Enum.RaycastFilterType.Exclude or Include.'],
    examples: [{
      title: 'What is below?', where: 'server', code: `
local params = RaycastParams.new()
params.FilterType = Enum.RaycastFilterType.Exclude
params.FilterDescendantsInstances = {}

local result = workspace:Raycast(Vector3.new(40, 50, 40), Vector3.new(0, -100, 0), params)
if result then
	print("Below is " .. result.Instance.Name .. ", " .. math.floor(result.Distance + 0.5) .. " studs down")
end
print(#workspace:GetPartBoundsInRadius(Vector3.new(0, 0, 0), 20) .. " parts are near the middle")`,
    }],
  },
  {
    name: 'Events', group: 'Newer functions', kind: 'direct', on: 'event', special: true,
    about: 'Every event of 2017 can do this.',
    members: `
:Once(f) -> connection -- Calls f the next time only.`,
    examples: [{
      title: 'Only the first player', where: 'server', code: `
game.Players.PlayerAdded:Once(function(player)
	print(player.Name .. " was the first")
end)`,
    }],
  },
];

// Newer members of the libraries, as in newer Roblox. (task, bit32, buffer and
// DateTime are new as a whole.)
const libraries = [
  {
    name: 'task', about: 'Better wait, spawn and delay.', members: `
.wait(seconds) -> number -- Waits, and returns how long it was.
.spawn(f, ...) -> thread -- Runs f now, without waiting for it.
.defer(f, ...) -> thread -- Runs f a moment later.
.delay(seconds, f, ...) -> thread -- Runs f after so many seconds.
.cancel(thread) -- Stops one of these.
.synchronize() -- Does nothing here.
.desynchronize() -- Does nothing here.`,
  },
  {
    name: 'table', members: `
.find(list, value, from) -> number -- Where the value is, or nil.
.clone(table) -> table -- A copy, one level deep.
.clear(table) -- Empties it.
.create(count, value) -> list -- A list with so many of the value.
.move(from, first, last, at, to) -> table -- Copies a part of a list.
.freeze(table) -> table -- Returns the table. It can still be changed here.
.isfrozen(table) -> bool -- Always false.
.pack(...) -> table -- A list with n, the count.
.unpack(list, first, last) -> ... -- The same as unpack.`,
  },
  {
    name: 'string', members: `
.split(text, separator) -> list -- "a,b" becomes {"a", "b"}.
.pack(format, ...) -> string -- Values as bytes.
.unpack(format, text, from) -> ... -- And back.`,
  },
  {
    name: 'math', members: `
.clamp(number, least, most) -> number -- Never less, never more.
.round(number) -> number -- The nearest whole number.
.sign(number) -> number -- -1, 0 or 1.
.log(number, base) -> number -- With any base.`,
  },
  {
    name: 'coroutine', members: `
.close(thread) -> bool -- Ends one that is waiting.
.isyieldable() -> bool -- Can this code wait?`,
  },
  {
    name: 'os', members: `
.clock() -> number -- Seconds, to measure how long something takes.`,
  },
  {
    name: 'Vector3', members: `
.zero: Vector3 -- 0, 0, 0.
.one: Vector3 -- 1, 1, 1.
.xAxis: Vector3 -- 1, 0, 0.
.yAxis: Vector3 -- 0, 1, 0.
.zAxis: Vector3 -- 0, 0, 1.`,
  },
  {
    name: 'Vector2', members: `
.zero: Vector2 -- 0, 0.
.one: Vector2 -- 1, 1.
.xAxis: Vector2 -- 1, 0.
.yAxis: Vector2 -- 0, 1.`,
  },
  {
    name: 'UDim2', members: `
.fromScale(x, y) -> UDim2 -- Shares of the parent.
.fromOffset(x, y) -> UDim2 -- Pixels.`,
  },
  {
    name: 'CFrame', members: `
.lookAt(from, to, up) -> CFrame -- At from, looking to.
.fromMatrix(position, x, y, z) -> CFrame -- From its axes.`,
  },
  {
    name: 'Color3', members: `
.fromHex(text) -> Color3 -- "#00a2ff".`,
  },
  {
    name: 'DateTime', about: 'A moment in time.', members: `
.now() -> DateTime -- This moment.
.fromUnixTimestamp(seconds) -> DateTime -- From os.time().
.fromUnixTimestampMillis(milliseconds) -> DateTime -- The same in milliseconds.`,
  },
  {
    name: 'Random', about: 'Its own row of random numbers: Random.new(seed).', members: `
.new(seed) -> Random -- The same seed gives the same numbers.
:NextInteger(least, most) -> number -- A whole number.
:NextNumber(least, most) -> number -- Any number, 0 to 1 without arguments.
:Shuffle(list) -- Mixes a list.
:Clone() -> Random -- A copy that goes on the same way.`,
  },
  {
    name: 'bit32', about: 'Single bits of a number.', list: 'band(...) bor(...) bxor(...) bnot(n) btest(...) lshift(n, by) rshift(n, by) arshift(n, by) lrotate(n, by) rrotate(n, by) extract(n, field, width) replace(n, value, field, width) countlz(n) countrz(n) byteswap(n)',
  },
  {
    name: 'buffer', about: 'A block of bytes.', list: 'create(size) len(b) fromstring(text) tostring(b) copy(to, at, from, start, count) fill(b, at, value, count) readstring(b, at, count) writestring(b, at, text, count) readi8(b, at) readu8(b, at) readi16(b, at) readu16(b, at) readi32(b, at) readu32(b, at) readf32(b, at) readf64(b, at) writei8(b, at, n) writeu8(b, at, n) writei16(b, at, n) writeu16(b, at, n) writei32(b, at, n) writeu32(b, at, n) writef32(b, at, n) writef64(b, at, n)',
  },
];

module.exports = { services, objects, functions, methods, direct, libraries };
