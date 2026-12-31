-- == Chat ==

local Chat, StarterGui = game:GetService("Chat"), game:GetService("StarterGui")

local toChat -- a RemoteEvent: a line for one player's chat window
if isServer then
	toChat = script:FindFirstChild("Chat") or Instance.new("RemoteEvent")
	toChat.Name = "Chat"
	toChat.Parent = script
end
local function write(text, color)
	local line = {Text = tostring(text), Color = typeof(color) == "Color3" and color or Color3.new(1, 1, 1)}
	spawn(function()
		-- (The chat takes no lines until it has started.)
		for _ = 1, 60 do
			if pcall(function() StarterGui:SetCore("ChatMakeSystemMessage", line) end) then return end
			wait(0.5)
		end
	end)
end
whenClient[#whenClient + 1] = function()
	if isServer then return end
	spawn(function() script:WaitForChild("Chat").OnClientEvent:connect(write) end)
end

-- A line only this player reads. In LocalScripts: ShowMessage(text, color).
method("ShowMessage", function(player, text, color)
	if typeof(player) ~= "Instance" then player, text, color = Players.LocalPlayer, player, text end
	if not player then error("ShowMessage needs a player", 2) end
	if player == Players.LocalPlayer then return write(text, color) end
	if not isServer then error("A LocalScript can only show messages to its own player", 2) end
	toChat:FireClient(player, tostring(text), color)
end)
method("Announce", function(text, color)
	if not isServer then error("Announce only works in Scripts, not in LocalScripts", 2) end
	for _, player in ipairs(Players:GetPlayers()) do Special.ShowMessage(player, text, color) end
end)

-- What players say, of this server or of this client's own player.
local commands = {} -- "/heal" -> list of functions(player, text after it, whole text)
local listening = false
local function findCommand(text)
	local word, rest = text:match("^%s*(%S+)%s*(.-)%s*$")
	return word and commands[word:lower()], rest
end
local function listen()
	if listening then return end
	listening = true
	local function hear(player)
		player.Chatted:connect(function(text)
			local list, rest = findCommand(text)
			if not list then return end
			local now = {unpack(list)}
			for _, run in ipairs(now) do spawn(function() run(player, rest, text) end) end
		end)
	end
	if not isServer then return hear(Players.LocalPlayer) end
	Players.PlayerAdded:connect(hear)
	for _, player in ipairs(Players:GetPlayers()) do hear(player) end
	-- Commands stay out of the chat window.
	spawn(function()
		local runner = game:GetService("ServerScriptService"):WaitForChild("ChatServiceRunner", 30)
		local module = runner and runner:WaitForChild("ChatService", 10)
		if not module then return end
		pcall(function()
			require(module):RegisterProcessCommandsFunction("SpecialService", function(_, text) return findCommand(text) ~= nil end)
		end)
	end)
end
local function addCommand(name, run)
	name = name:lower()
	commands[name] = commands[name] or {}
	table.insert(commands[name], run)
	listen()
	return function()
		for i, other in ipairs(commands[name] or {}) do if other == run then table.remove(commands[name], i) break end end
		if commands[name] and #commands[name] == 0 then commands[name] = nil end
	end
end

-- names: "heal" or {"heal", "h"}; the player types /heal. run(player, words, text)
-- can give back a text, which only they read. allowed: a list of names and
-- user IDs, or a function(player) -> true.
method("AddCommand", function(names, run, allowed)
	if not isServer then error("AddCommand only works in Scripts, not in LocalScripts", 2) end
	if type(run) ~= "function" then error("AddCommand needs a function", 2) end
	local function may(player)
		if allowed == nil then return true end
		if type(allowed) == "function" then return allowed(player) end
		for _, who in ipairs(allowed) do if who == player.UserId or who == player.Name then return true end end
		return player.UserId == game.CreatorId and game.CreatorType == Enum.CreatorType.User
	end
	local removes = {}
	for _, name in ipairs(type(names) == "table" and names or {names}) do
		if not name:match("^%p") then name = "/" .. name end
		removes[#removes + 1] = addCommand(name, function(player, rest)
			if not may(player) then return Special.ShowMessage(player, "You can't use " .. name .. ".", Color3.new(1, 0.4, 0.4)) end
			local words = {}
			for word in rest:gmatch("%S+") do words[#words + 1] = word end
			local answer = run(player, words, rest)
			if type(answer) == "string" then Special.ShowMessage(player, answer) end
		end)
	end
	return {Remove = function() for _, remove in ipairs(removes) do remove() end end}
end)

-- "me", "all", "others" or the first letters of a name -> a list of players.
method("FindPlayers", function(text, speaker)
	text = tostring(text or ""):lower()
	local list = {}
	for _, player in ipairs(Players:GetPlayers()) do
		if text == "all" or (text == "me" and player == speaker) or (text == "others" and player ~= speaker) or (text ~= "" and player.Name:lower():sub(1, #text) == text) then list[#list + 1] = player end
	end
	return list
end)

-- The colors and the font of what a player says: {NameColor, ChatColor, Font, TextSize}.
method("SetChatStyle", function(player, style)
	if not isServer then error("SetChatStyle only works in Scripts, not in LocalScripts", 2) end
	spawn(function()
		local runner = game:GetService("ServerScriptService"):WaitForChild("ChatServiceRunner", 30)
		local module = runner and runner:WaitForChild("ChatService", 10)
		if not module then return end
		local service, speaker = require(module), nil
		while player.Parent do
			speaker = service:GetSpeaker(player.Name)
			if speaker then break end
			wait(0.25)
		end
		for _, name in ipairs({"NameColor", "ChatColor", "Font", "TextSize"}) do
			if speaker and style[name] ~= nil then speaker:SetExtraData(name, style[name]) end
		end
	end)
end)

-- == TextChatService ==
--
-- 2017's chat is the older one, so games that ask are told that: they mostly
-- can do both. The channels show and send, and commands work.

local TextChat = {Name = "TextChatService", ClassName = "TextChatService", ChatVersion = "LegacyChatService", CreateDefaultTextChannels = true, CreateDefaultCommands = true,
	MessageReceived = newSignal(), SendingMessage = newSignal()}
services.TextChatService = TextChat
local function source(player) return {ClassName = "TextSource", Name = player.Name, UserId = player.UserId, CanSend = true} end
local function family(object, children) -- the tables' own FindFirstChild and so on
	function object:IsA(class) return class == object.ClassName or class == "Instance" end
	function object:FindFirstChild(name) return children[name] end
	function object:WaitForChild(name) return children[name] end
	function object:GetChildren()
		local list = {}
		for _, child in pairs(children) do list[#list + 1] = child end
		return list
	end
	object.GetDescendants = object.GetChildren
	function object:FindFirstChildOfClass(class)
		for _, child in pairs(children) do if child.ClassName == class then return child end end
		return nil
	end
	object.FindFirstChildWhichIsA = object.FindFirstChildOfClass
	for name, child in pairs(children) do object[name] = child end
	return object
end
local heard = false
local function channel(name, sends)
	local own = family({Name = name, ClassName = "TextChannel", MessageReceived = newSignal(), ShouldDeliverCallback = nil}, {})
	function own:DisplaySystemMessage(text, metadata)
		if isServer and not isClient then error("DisplaySystemMessage only works in LocalScripts. In Scripts use Special:Announce(text)", 2) end
		write((tostring(text):gsub("<[^<>]->", "")))
		return {Text = text, Metadata = metadata or "", TextChannel = own, Status = "Success"}
	end
	function own:SendAsync(text)
		if not isClient or not Players.LocalPlayer then error("SendAsync only works in LocalScripts", 2) end
		local events = game:GetService("ReplicatedStorage"):WaitForChild("DefaultChatSystemChatEvents", 10)
		if not events or not sends then return {Text = text, Status = "InvalidTextChannelPermissions", TextChannel = own} end
		events.SayMessageRequest:FireServer(tostring(text), "All")
		return {Text = text, Status = "Success", TextChannel = own, TextSource = source(Players.LocalPlayer)}
	end
	return own
end
local channels = family({Name = "TextChannels", ClassName = "Folder"}, {RBXGeneral = channel("RBXGeneral", true), RBXSystem = channel("RBXSystem", false)})
family(TextChat, {TextChannels = channels})
-- (Only listens when somebody asks: Players of a server say things all the time.)
local function hearAll()
	if heard then return end
	heard = true
	local function hear(player)
		player.Chatted:connect(function(text)
			local message = {Text = text, TextSource = source(player), TextChannel = channels.RBXGeneral, PrefixText = player.Name .. ":", Status = "Success", Timestamp = DateTime and DateTime.now() or os.time(), Metadata = "", MessageId = tostring(tick())}
			TextChat.MessageReceived:Fire(message)
			channels.RBXGeneral.MessageReceived:Fire(message)
		end)
	end
	Players.PlayerAdded:connect(hear)
	for _, player in ipairs(Players:GetPlayers()) do hear(player) end
end
for _, signal in ipairs({TextChat.MessageReceived, channels.RBXGeneral.MessageReceived}) do
	local connect = signal.Connect
	function signal:Connect(f) hearAll() return connect(signal, f) end
	signal.connect = signal.Connect
end

function makers.TextChatCommand()
	local command, state, removes = {}, {ClassName = "TextChatCommand", Name = "TextChatCommand", Enabled = true, PrimaryAlias = "", SecondaryAlias = "", AutocompleteVisible = true, Triggered = newSignal()}, {}
	local function renew()
		for _, remove in ipairs(removes) do remove() end
		removes = {}
		if state.Parent == nil or not state.Enabled then return end
		for _, name in ipairs({state.PrimaryAlias, state.SecondaryAlias}) do
			if name ~= "" then
				removes[#removes + 1] = addCommand(name, function(player, rest, text) state.Triggered:Fire(source(player), text) end)
			end
		end
	end
	function state:Destroy() command.Parent = nil end
	function state:IsA(class) return class == "TextChatCommand" or class == "Instance" end
	return setmetatable(command, {__index = state, __newindex = function(_, name, value)
		state[name] = value
		if name ~= "Name" then renew() end
	end})
end
