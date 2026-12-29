-- Radon's plugin for Roblox Studio 2017.
--
-- 2017 only runs Lua 5.1 as it was then. The server translates scripts that
-- ask for more (Webserver/node/lib/scriptmodes.js) before a game's servers run
-- them; this plugin does the same for Play Solo and Run in Studio, and puts
-- the two marks on scripts:
--   --!luau        the script is written in Luau
--   --!backports   Lua, with the functions Roblox added after 2017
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

-- What a script asks for: "luau", "backports", "service" (it only uses
-- SpecialService) or nil.
local function asks(source, whole)
	if source:sub(1, 10) == "--[[2017]]" then return nil end -- the converter made it
	local mark = firstMark(source)
	if mark and LUAU[mark] then return "luau" end
	if mark == "backports" then return "backports" end
	if whole then return "luau" end
	return source:find("SpecialService", 1, true) and "service" or nil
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
	local list = {}
	local function look(object)
		for _, child in ipairs(object:GetChildren()) do
			if child:IsA("LuaSourceContainer") then list[#list + 1] = child end
			look(child)
		end
	end
	for _, name in ipairs(PLACES) do
		local ok, service = pcall(function() return game:GetService(name) end)
		if ok and service then look(service) end
	end
	return list
end

-- The translations of some texts, from the server: {{text (nil: runs as it
-- is), service, problems}, ...}, or nil.
local function ask(texts)
	local was = Http.HttpEnabled
	Http.HttpEnabled = true
	local ok, answer = pcall(function()
		return Http:JSONDecode(Http:PostAsync(POST .. "studio/api/translate", Http:JSONEncode({placeId = game.PlaceId, scripts = texts})))
	end)
	if Http.HttpEnabled ~= was then Http.HttpEnabled = was end
	if ok and type(answer) == "table" and answer.scripts then return answer end
	return nil, tostring(ok and answer.error or answer)
end

-- SpecialService and the game's Luau switch, as objects from the server.
-- (Studio only fetches objects from an asset's address.)
local function fetch(everything)
	local ok, objects = pcall(function()
		return game:GetObjects(BASE .. "asset/?radon=special&placeId=" .. game.PlaceId .. (everything and "&all=1" or "") .. "&t=" .. math.floor(tick()))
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

local kept = PLUGIN:GetSetting(KEY)
if type(kept) ~= "table" or type(kept.texts) ~= "table" then kept = {texts = {}} end

-- == The copy that Play and Run make ==

-- Studio leaves its editing mode while it loads the plugins into that copy.
local function isTest()
	return not UserSettings():GetService("UserGameSettings"):InStudioMode() and not RunService:IsRunning()
end

local function addService()
	if not kept.service then return false end
	put("SpecialService", kept.service, "ModuleScript", game:GetService("ReplicatedStorage"))
	local player = game:GetService("StarterPlayer")
	put("SpecialServiceClient", kept.client, "LocalScript", player:FindFirstChild("StarterPlayerScripts") or player)
	return true
end

local function test()
	local late, needsService, changed = {}, false, {}
	for _, object in ipairs(scripts()) do
		local source = object.Source
		if asks(source, kept.luau) then
			local known = kept.texts[hash(source)]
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
		local answer, problem = ask(texts)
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
local luauButton = toolbar:CreateButton("Luau", "Write the selected scripts in Luau", "rbxasset://textures/Radon/Luau.png")
local newerButton = toolbar:CreateButton("Newer functions", "Keep the selected scripts in Lua, with functions Roblox added after 2017", "rbxasset://textures/Radon/Newer.png")
local Selection = game:GetService("Selection")

local function selected()
	local list = {}
	for _, object in ipairs(Selection:Get()) do
		if object:IsA("LuaSourceContainer") then list[#list + 1] = object end
	end
	return list
end

local function markOf(object)
	local mark = firstMark(object.Source)
	return mark and (LUAU[mark] and "luau" or mark == "backports" and mark) or nil
end

local function showMarks()
	local list = selected()
	local luau, newer = #list > 0, #list > 0
	for _, object in ipairs(list) do
		local mark = markOf(object)
		luau, newer = luau and mark == "luau", newer and mark == "backports"
	end
	luauButton:SetActive(luau)
	newerButton:SetActive(newer)
end

local function toggle(mark)
	local list = selected()
	if #list == 0 then
		showMarks()
		return warn("Radon: select one or more scripts in the Explorer first.")
	end
	local all = true
	for _, object in ipairs(list) do all = all and markOf(object) == mark end
	for _, object in ipairs(list) do
		local source = object.Source
		if markOf(object) then
			local _, from, to = firstMark(source)
			source = source:sub(1, from - 1) .. source:sub(to + 1)
		end
		object.Source = all and source or "--!" .. mark .. "\n" .. source
	end
	game:GetService("ChangeHistoryService"):SetWaypoint(all and "Remove mark" or "Mark scripts")
	showMarks()
end

luauButton.Click:connect(function() toggle("luau") end)
newerButton.Click:connect(function() toggle("backports") end)
Selection.SelectionChanged:connect(showMarks)

local function save()
	PLUGIN:SetSetting(KEY, kept)
end

local function getService()
	local model = fetch(true)
	if not model then return end
	kept.service, kept.client = model.SpecialService.Source, model.SpecialServiceClient.Source
	return true
end

-- The switch on the game's page, and a newer SpecialService or translator
-- after a server update.
local function lookUp()
	local model = fetch(false)
	if not model then return end
	local changed = kept.luau ~= model.Luau.Value
	kept.luau = model.Luau.Value
	if kept.version ~= model.Version.Value then
		kept.texts, kept.service, kept.client, kept.version = {}, nil, nil, model.Version.Value
		seen = {}
		changed = true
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
	local count, needsService = 0, false
	for _, object in ipairs(scripts()) do
		local source = object.Source
		local before = seen[object]
		if source:sub(1, #NOTE) == NOTE then
			-- Typed into during a test, and Studio kept that.
			if before then
				object.Source = before.source
				warn("Radon: " .. object:GetFullName() .. " is translated while the game runs, so changes made then aren't kept.")
			end
		else
			if not before or before.source ~= source then
				before = {source = source, key = asks(source, kept.luau) and hash(source) or false, luau = kept.luau}
				seen[object] = before
			elseif before.luau ~= kept.luau then
				before.key, before.luau = asks(source, kept.luau) and hash(source) or false, kept.luau
			end
			if before.key then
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
	-- (Also when an earlier try to get it failed.)
	if needsService and not kept.service then
		if getService() then save() else pause = tick() + 5 end
	end
	if #missing == 0 then return end

	-- About 1 MB at a time.
	local at, answered = 1, false
	while at <= #missing do
		local texts, size, from = {}, 0, at
		repeat
			texts[#texts + 1], size, at = missing[at], size + #missing[at], at + 1
		until at > #missing or size + #missing[at] > 1000000 or #texts >= 500 or alone[order[from]] or alone[order[at]]
		local answer, problem = ask(texts)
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
			-- (A published place gets its ID a moment after the plugins load.)
			if tick() - asked > 20 or place ~= game.PlaceId then
				asked, place = tick(), game.PlaceId
				lookUp()
			end
			local ok, problem = pcall(round)
			if not ok and complained.round ~= problem then
				complained.round = problem
				warn("Radon: " .. tostring(problem))
			end
		end
		wait(1)
	end
end)
