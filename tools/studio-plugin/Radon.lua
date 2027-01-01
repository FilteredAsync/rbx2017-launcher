-- Radon's plugin for Roblox Studio 2017.
--
-- 2017 only runs Lua 5.1 as it was then. With SpecialService turned on, the
-- server translates scripts that use more (Webserver/node/lib/scriptmodes.js)
-- before a game's servers run them; this plugin does the same for Play Solo and
-- Run in Studio. The switch is a BoolValue in ServerStorage, so it is saved and
-- published with the place. Off, only scripts that ask for it by their first
-- line (--!luau, --!backports) are translated.
-- Its window (Window.lua) makes newer instances, sets their properties, and has
-- the reference of everything Radon adds.
--
-- While a place is open, changed scripts go to the server and their
-- translations are kept in the plugin's settings. Pressing Play makes a copy
-- of the place and loads the plugins again before any script runs: there the
-- translations are put in at once. The place itself keeps what was written.

local PLUGIN = plugin or getfenv(0).plugin
local Http = game:GetService("HttpService")
local RunService = game:GetService("RunService")
local BASE = game:GetService("ContentProvider").BaseUrl:gsub("/*$", "") .. "/"
-- HttpService may not go to Studio's own site, which is "localhost." here: the
-- same proxy by its number.
local POST = BASE:gsub("^https?://localhost%.?/", "http://127.0.0.1/")
local KEY = "RadonScripts"
local NOTE = "--[[Radon: translated for this test. Change it after Stop.]] "
local PLACES = {"Workspace", "ReplicatedFirst", "ReplicatedStorage", "ServerScriptService", "ServerStorage", "StarterGui", "StarterPack", "StarterPlayer", "Lighting", "Chat"}
local SWITCH = "SpecialService"
local LUAU = {luau = true, strict = true, nonstrict = true, nocheck = true, native = true, optimize = true}

-- The mark of a script and where its line starts and ends. Comments and empty
-- lines may come before it (as in lib/scriptmodes.js, modeOf).
local function firstMark(source)
	local at = source:sub(1, 3) == "\239\187\191" and 4 or 1
	while at <= math.min(#source, 2000) do
		local stop = source:find("\n", at, true) or #source
		local line = source:sub(at, stop):match("^%s*(.-)%s*$")
		local mark = line:match("^%-%-!%s*([%w_]+)")
		mark = mark and mark:lower()
		if mark and (LUAU[mark] or mark == "backports") then return mark, at, stop end
		if not mark and line ~= "" and (line:sub(1, 2) ~= "--" or line:match("^%-%-%[=*%[")) then return nil end
		at = stop + 1
	end
	return nil
end

local kept = PLUGIN:GetSetting(KEY)
if type(kept) ~= "table" or type(kept.texts) ~= "table" then kept = {texts = {}} end
if type(kept.signs) ~= "table" then kept.signs = {sure = {}, quoted = {}, words = {"--!", "-- !", "SpecialService"}} end

-- The place's switch. One that was never set here is what the game's page says.
local function switch()
	local object = game:GetService("ServerStorage"):FindFirstChild(SWITCH)
	return object and object:IsA("BoolValue") and object or nil
end
local function isOn()
	local object = switch()
	if object then return object.Value end
	return kept.on == game.PlaceId and game.PlaceId > 0
end

-- The newer classes a script uses, into a set.
local function classesIn(source, into)
	if source:sub(1, 10) == "--[[2017]]" and not source:find("SpecialService", 1, true) then return end -- the converter made it
	for _, name in ipairs(kept.signs.sure) do
		if not into[name] and source:find(name, 1, true) then into[name] = true end
	end
	for _, name in ipairs(kept.signs.quoted) do
		if not into[name] and (source:find('"' .. name .. '"', 1, true) or source:find("'" .. name .. "'", 1, true)) then into[name] = true end
	end
end

-- Whether a script may need the server's translation.
local function asks(source)
	if source:sub(1, 10) == "--[[2017]]" then return false end
	for _, word in ipairs(kept.signs.words) do
		if source:find(word, 1, true) then return true end
	end
	return false
end

-- A newer instance is a StringValue with its class in its text.
local function classOf(object)
	return object.ClassName == "StringValue" and object.Value:match("^Radon:(%w+)") or nil
end

local function hash(text)
	local a, b, byte = 1, 0, string.byte
	for i = 1, #text - 7, 8 do
		local c, d, e, f, g, h, j, k = byte(text, i, i + 7)
		b = (b + 8 * a + 8 * c + 7 * d + 6 * e + 5 * f + 4 * g + 3 * h + 2 * j + k) % 4294967291
		a = (a + c + d + e + f + g + h + j + k) % 4294967291
	end
	for i = #text - #text % 8 + 1, #text do
		a = (a + byte(text, i)) % 4294967291
		b = (b + a) % 4294967291
	end
	return #text .. "-" .. a .. "-" .. b
end

local function scripts()
	local list, classes, round = {}, {}, {} -- the scripts, the classes of the newer instances in the place, and what has a UICorner
	local function look(object)
		for _, child in ipairs(object:GetChildren()) do
			if child:IsA("LuaSourceContainer") then
				list[#list + 1] = child
			else
				local class = classOf(child)
				if class then classes[class] = true end
				if class == "UICorner" or class == "UIGradient" then round[#round + 1] = object end
			end
			look(child)
		end
	end
	for _, name in ipairs(PLACES) do
		local ok, service = pcall(function() return game:GetService(name) end)
		if ok and service then look(service) end
	end
	return list, classes, round
end

-- Whether a script uses SpecialService by itself (the converter's do).
local function usesService(source)
	return source:find('WaitForChild("SpecialService")', 1, true) ~= nil
end

-- Whether a script is translated while the switch is off.
local function asksItself(source)
	return firstMark(source) ~= nil or (source:sub(1, 10) == "--[[2017]]" and usesService(source))
end

-- A set of classes as a list, and as a text that goes into a script's key: the
-- same script is translated anew when the game starts to use another class.
local function listOf(classes)
	local list = {}
	for name in pairs(classes) do list[#list + 1] = name end
	table.sort(list)
	return list, table.concat(list, " ")
end
local function keyOf(source, classText)
	return hash(source) .. (classText ~= "" and " " .. classText or "")
end

-- The translations of some texts, from the server: {{text (nil: runs as it
-- is), service, problems}, ...}, or nil.
local function ask(texts, classes)
	local was = Http.HttpEnabled
	Http.HttpEnabled = true
	local ok, answer = pcall(function()
		return Http:JSONDecode(Http:PostAsync(POST .. "studio/api/translate", Http:JSONEncode({placeId = game.PlaceId, scripts = texts, classes = #classes > 0 and classes or nil})))
	end)
	if Http.HttpEnabled ~= was then Http.HttpEnabled = was end
	if ok and type(answer) == "table" and answer.scripts then return answer end
	return nil, tostring(ok and answer.error or answer)
end

-- SpecialService and the game's Luau switch, as objects from the server.
-- (Studio only fetches objects from an asset's address.)
local function fetch(everything, docs)
	local ok, objects = pcall(function()
		return game:GetObjects(BASE .. "asset/?radon=special&placeId=" .. game.PlaceId .. (everything and "&all=1" or "") .. (docs and "&docs=1" or "") .. "&t=" .. math.floor(tick()))
	end)
	return ok and objects and objects[1] or nil
end

local function put(name, source, class, parent)
	if parent:FindFirstChild(name) then return end
	local object = Instance.new(class)
	object.Name = name
	object.Source = source
	object.Parent = parent
	return object
end

-- == The copy that Play and Run make ==

-- Studio leaves its editing mode while it loads the plugins into that copy.
local function isTest()
	return not UserSettings():GetService("UserGameSettings"):InStudioMode() and not RunService:IsRunning()
end

local function addService()
	if not kept.service then return false end
	put("SpecialService", kept.service, "ModuleScript", game:GetService("ReplicatedStorage"))
	local player = game:GetService("StarterPlayer")
	put("SpecialServiceServer", kept.client, "Script", game:GetService("ServerScriptService"))
	put("SpecialServiceClient", kept.client, "LocalScript", player:FindFirstChild("StarterPlayerScripts") or player)
	return true
end

local function test()
	local late, needsService, changed = {}, false, {}
	local all, classes, round = scripts()
	local on = isOn()
	if not on then
		local asking = false
		for _, object in ipairs(all) do asking = asking or asksItself(object.Source) end
		if not asking then return end
	end
	if next(classes) then needsService = true end
	-- What it looks like is drawn in a folder in front of its other children
	-- (Webserver/node/lib/scriptmodes.js, addLooks).
	for _, object in ipairs(round) do
		if object:IsA("GuiObject") and not object:FindFirstChild("SpecialServiceLook") then
			local children = object:GetChildren()
			Instance.new("Folder", object).Name = "SpecialServiceLook"
			for _, child in ipairs(children) do
				child.Parent = nil
				child.Parent = object
			end
		end
	end
	for _, object in ipairs(all) do classesIn(object.Source, classes) end
	local list, classText = listOf(classes)
	for _, object in ipairs(all) do
		local source = object.Source
		if usesService(source) then needsService = true end
		if (on or asksItself(source)) and (#list > 0 or kept.luau or asks(source)) then
			local known = kept.texts[keyOf(source, classText)]
			if known then
				if known.service then needsService = true end
				if known.text then
					changed[object] = source
					object.Source = NOTE .. known.text
				end
			else
				late[#late + 1] = {object = object, source = source}
			end
		end
	end
	if needsService then addService() end

	-- This was not a test after all: everything as it was.
	delay(20, function()
		if RunService:IsRunning() or not UserSettings():GetService("UserGameSettings"):InStudioMode() then return end
		for object, source in pairs(changed) do object.Source = source end
	end)
	if #late == 0 then return end

	-- Changed a moment ago, so not translated yet: these start a little later.
	for _, entry in ipairs(late) do
		if entry.object:IsA("BaseScript") then
			entry.off = entry.object.Disabled
			entry.object.Disabled = true
		end
	end
	spawn(function()
		local texts = {}
		for i, entry in ipairs(late) do texts[i] = entry.source end
		local answer, problem = ask(texts, list)
		if not answer then warn("Radon: " .. #late .. " script(s) could not be translated: " .. problem) end
		local modules = 0
		for i, entry in ipairs(late) do
			local result = answer and answer.scripts[i]
			if result and result.service then
				if not kept.service then
					local model = fetch(true)
					if model then kept.service, kept.client = model.SpecialService.Source, model.SpecialServiceClient.Source end
				end
				addService()
			end
			if result and result.text then
				entry.object.Source = NOTE .. result.text
				if entry.off == nil then modules = modules + 1 end
			end
			if entry.off ~= nil then entry.object.Disabled = entry.off end
		end
		if modules > 0 then warn("Radon: " .. modules .. " ModuleScript(s) were still being translated. Press Stop, then Play again.") end
	end)
end

if isTest() then
	test()
	return
end

-- == The place while it is being edited ==

local seen = {}      -- script -> {source, key}
local toolbar = PLUGIN:CreateToolbar("Radon")
local specialButton = toolbar:CreateButton("SpecialService", "Turn newer instances, newer functions and Luau on or off for this place", "rbxasset://textures/Radon/Special.png")
local told = {} -- script -> true: said that it needs the switch

local function showSwitch()
	specialButton:SetActive(isOn())
end

local function turn(on)
	local object = switch() or Instance.new("BoolValue")
	object.Name, object.Value, object.Parent = SWITCH, on, game:GetService("ServerStorage")
	game:GetService("ChangeHistoryService"):SetWaypoint("SpecialService " .. (on and "on" or "off"))
	told = {}
	showSwitch()
	print("Radon: SpecialService is " .. (on and "on. Scripts can use newer instances, newer functions and Luau." or "off. Scripts run as they did in 2017."))
	if game.PlaceId > 0 then print("Radon: players get this when you publish.") end
end
specialButton.Click:connect(function() turn(not isOn()) end)

local function save()
	PLUGIN:SetSetting(KEY, kept)
end

local function getService()
	local model = fetch(true)
	if not model then return end
	kept.service, kept.client = model.SpecialService.Source, model.SpecialServiceClient.Source
	save()
	return true
end

-- The window: SpecialService itself reads and writes the newer instances
-- there, under a name that keeps it from doing anything else.
local windowButton = toolbar:CreateButton("Newer instances", "Insert a ProximityPrompt or another newer instance, change it, and look things up", "rbxasset://textures/Radon/Newer.png")
local window, toggleWindow
function toggleWindow()
	window = window or require(script.Window)({
		plugin = PLUGIN,
		toggle = function() toggleWindow() end,
		inserted = function() if not isOn() then turn(true) end end, -- (what is inserted needs it)
		special = function()
			if not kept.service and not getService() then return nil end
			local module = Instance.new("ModuleScript")
			module.Name, module.Source = "SpecialServiceEditor", kept.service
			local ok, special = pcall(require, module)
			if not ok then warn("Radon: " .. tostring(special)) end
			return ok and special or nil
		end,
		docs = function()
			local model = fetch(false, true)
			return model and model:FindFirstChild("Docs") and Http:JSONDecode(model.Docs.Value) or nil
		end,
	})
	windowButton:SetActive(window.toggle())
end
windowButton.Click:connect(function() toggleWindow() end)

-- The switch on the game's page, and a newer SpecialService or translator
-- after a server update.
local opened = nil -- the published place whose page was asked first
local function lookUp()
	local model = fetch(false)
	if not model then return end
	local changed = kept.luau ~= model.Luau.Value
	kept.luau = model.Luau.Value
	if model:FindFirstChild("On") and game.PlaceId > 0 then
		local on = model.On.Value and game.PlaceId or nil
		changed = changed or kept.on ~= on
		kept.on = on
		-- Changed on the page since this file was published.
		if opened ~= game.PlaceId and switch() and switch().Value ~= model.On.Value then
			switch().Value = model.On.Value
			print("Radon: SpecialService is " .. (model.On.Value and "on" or "off") .. ", as on the game's page.")
		end
		opened = game.PlaceId
	end
	if kept.version ~= model.Version.Value or #kept.signs.sure == 0 then
		kept.signs = Http:JSONDecode(model.Signs.Value)
		kept.texts, kept.service, kept.client, kept.version = {}, nil, nil, model.Version.Value
		seen = {}
		changed = true
		if window then window.renew() end
	end
	if changed then save() end
end

local complained = {}
local alone = {}         -- the scripts of a group that failed: key -> true, asked for one by one
local failed = {}        -- key -> when it failed by itself
local pause, rest = 0, 0 -- not before this time; how long the last wait was
local function round()
	if tick() < pause then return end
	local wanted, used, missing, order = {}, {}, {}, {}
	local count = 0
	local all, classes = scripts()
	local needsService = next(classes) ~= nil
	-- What each script needs is looked up when it changes, and the classes of
	-- all of them decide what the others are translated for.
	for _, object in ipairs(all) do
		local source = object.Source
		local before = seen[object]
		if not before or (before.source ~= source and source:sub(1, #NOTE) ~= NOTE) then
			before = {source = source, classes = {}, asks = asks(source), service = usesService(source)}
			classesIn(source, before.classes)
			seen[object] = before
			count = count + 1
			if count % 50 == 0 then wait() end
		end
		for name in pairs(before.classes) do classes[name] = true end
		needsService = needsService or before.service
	end
	local list, classText = listOf(classes)
	for _, object in ipairs(all) do
		local source = object.Source
		local before = seen[object]
		if source:sub(1, #NOTE) == NOTE then
			-- Typed into during a test, and Studio kept that.
			if before and before.source ~= source then
				object.Source = before.source
				warn("Radon: " .. object:GetFullName() .. " is translated while the game runs, so changes made then aren't kept.")
			end
		elseif before and before.source == source then
			if #list > 0 or kept.luau or before.asks then
				if not before.key or before.classText ~= classText then before.key, before.classText = keyOf(source, classText), classText end
				used[before.key] = true
				local known, lately = kept.texts[before.key], failed[before.key]
				if known and known.service then needsService = true end
				if not known and not wanted[before.key] and not (lately and tick() - lately < 300) then
					wanted[before.key] = object
					missing[#missing + 1], order[#order + 1] = source, before.key
				end
			end
		end
		count = count + 1
		if count % 400 == 0 then wait() end
	end
	if not isOn() then
		local names = {}
		for _, object in ipairs(all) do
			local before = seen[object]
			local known = before and before.key and kept.texts[before.key]
			if known and (known.text or known.service) and not told[object] and not asksItself(before.source) then
				told[object] = true
				names[#names + 1] = object.Name
			end
		end
		if #names > 0 then
			local more = #names > 3 and " and " .. #names - 3 .. " more" or ""
			warn("Radon: " .. table.concat(names, ", ", 1, math.min(3, #names)) .. more .. (#names > 1 and " use" or " uses") .. " something newer than 2017. Turn on SpecialService (PLUGINS) to run " .. (#names > 1 and "them." or "it."))
		end
	end
	-- (Also when an earlier try to get it failed.)
	if needsService and not kept.service then
		if not getService() then pause = tick() + 5 end
	end
	if #missing == 0 then return end

	-- About 1 MB at a time.
	local at, answered = 1, false
	while at <= #missing do
		local texts, size, from = {}, 0, at
		repeat
			texts[#texts + 1], size, at = missing[at], size + #missing[at], at + 1
		until at > #missing or size + #missing[at] > 1000000 or #texts >= 500 or alone[order[from]] or alone[order[at]]
		local answer, problem = ask(texts, list)
		if not answer then
			-- One of them may be too much for the server: next time each by itself.
			if #texts > 1 then
				for i in ipairs(texts) do alone[order[from + i - 1]] = true end
			elseif answered then
				failed[order[from]] = tick() -- the server is there, so it is this one
			end
			if complained.server ~= problem then warn("Radon: " .. (#texts == 1 and wanted[order[from]]:GetFullName() or "scripts") .. " could not be translated: " .. problem) end
			complained.server = problem
			rest = math.min(60, math.max(2, rest * 2))
			pause = tick() + rest
			-- With one that fails again and again at the front, the others go first.
			if #texts == 1 then failed[order[from]] = failed[order[from]] or tick() - 300 + 2 * rest end
			break
		end
		complained.server, answered, rest = nil, true, 0
		for i in ipairs(texts) do
			local result, key = answer.scripts[i], order[from + i - 1]
			alone[key], failed[key] = nil, nil
			kept.texts[key] = {text = result.text, service = result.service or nil}
			if result.service and not kept.service then getService() end
			for _, trouble in ipairs(result.problems or {}) do warn("Radon: " .. wanted[key]:GetFullName() .. ": " .. trouble) end
		end
	end
	for key in pairs(kept.texts) do if not used[key] then kept.texts[key] = nil end end
	save()
end

spawn(function()
	local asked, place = -100, nil
	while true do
		if not RunService:IsRunning() then
			showSwitch() -- (undone, or changed in the Explorer)
			-- (A published place gets its ID a moment after the plugins load.)
			if tick() - asked > 20 or place ~= game.PlaceId then
				asked, place = tick(), game.PlaceId
				lookUp()
			end
			local started = tick()
			local ok, problem = pcall(round)
			-- (Looking through a very big place takes a moment.)
			wait(math.min(20, (tick() - started) * 10))
			if not ok and complained.round ~= problem then
				complained.round = problem
				warn("Radon: " .. tostring(problem))
			end
		end
		wait(1)
	end
end)
