-- == Saving ==

-- Calls f(...) until it works: up to "times" times, with longer and longer
-- waits. -> true and what it gave, or false and the last error.
method("Retry", function(times, f, ...)
	local args, n = {...}, select("#", ...)
	local result
	for try = 1, times do
		result = {pcall(f, unpack(args, 1, n))}
		if result[1] then return unpack(result) end
		if try < times then wait(math.min(16, 2 ^ (try - 1))) end
	end
	return unpack(result)
end)

local DataStoreService = game:GetService("DataStoreService")
local HttpService = game:GetService("HttpService")
local me = HttpService:GenerateGUID(false) -- this server, in a profile's lock

local SAVE_EVERY = 60
local LOCK_ENDS = 180 -- a server that has not saved for so long is gone

-- What the template has and the data lacks.
local function fill(data, template)
	for key, value in pairs(template) do
		if type(value) == "table" then
			if data[key] == nil then data[key] = {} end
			if type(data[key]) == "table" then fill(data[key], value) end
		elseif data[key] == nil then
			data[key] = value
		end
	end
	return data
end

local open = {} -- the profiles this server has: profile -> true
local closing = false
local saver = false

local profileStores = {}
method("GetProfileStore", function(name, template)
	if not isServer then error("GetProfileStore only works in Scripts, not in LocalScripts", 2) end
	name = tostring(name)
	local known = profileStores[name]
	if known then return known end
	local store = {Name = name, Template = template or {}}
	profileStores[name] = store
	local data
	-- Studio has no DataStores for a file on this PC.
	local memory, told = {}, false
	local function update(key, f)
		data = data or DataStoreService:GetDataStore(name)
		return data:UpdateAsync(key, f)
	end
	local function change(key, f)
		if RunService:IsStudio() then
			local ok, value = pcall(update, key, f)
			if ok then return value end
			if not told then
				told = true
				warn("SpecialService: profiles are not saved in this test, Studio can't use DataStores here.")
			end
			memory[key] = f(memory[key])
			return memory[key]
		end
		return update(key, f)
	end

	local loaded = {} -- key -> profile, or true while it is loading
	local function nameOf(who)
		return typeof(who) == "Instance" and "Player_" .. who.UserId or tostring(who)
	end

	-- who: a player, or any key. -> the profile, or nil when the player left or
	-- it could not be loaded.
	function store:Load(who)
		local key, player = nameOf(who), typeof(who) == "Instance" and who or nil
		while loaded[key] == true do wait() end
		if loaded[key] then return loaded[key] end
		loaded[key] = true
		local started, found, value, problem = tick(), false, nil, nil
		while not closing and (not player or player.Parent) do
			local mine = false
			local ok, result = pcall(change, key, function(old)
				old = type(old) == "table" and old or {}
				local lock = old.Lock
				mine = type(lock) ~= "table" or lock.Server == me or os.time() - (tonumber(lock.Time) or 0) > LOCK_ENDS
				if not mine then return old end
				old.Lock = {Server = me, Time = os.time()}
				return old
			end)
			if ok and mine then
				found, value = true, result
				break
			end
			if not ok then problem = result end
			-- (Another server that still has it saves it as the player leaves.)
			if tick() - started > LOCK_ENDS + 30 then break end
			wait(ok and 2 or 5)
		end
		if not found then
			loaded[key] = nil
			if problem then warn("SpecialService: profile " .. key .. " could not be loaded: " .. tostring(problem)) end
			return nil
		end

		local profile = {Key = key, Player = player, Active = true, IsNew = value.Data == nil, Released = newSignal()}
		profile.Data = fill(type(value.Data) == "table" and value.Data or {}, Special.DeepCopy(store.Template))
		profile.saved = tick()
		local function write(release)
			local lost = false
			local ok, why = pcall(change, key, function(old)
				old = type(old) == "table" and old or {}
				lost = type(old.Lock) == "table" and old.Lock.Server ~= me
				if lost then return old end
				old.Data = profile.Data
				old.Lock = not release and {Server = me, Time = os.time()} or nil
				return old
			end)
			profile.saved = tick()
			if ok and lost then return false, "another server has it now", true end
			return ok, why
		end
		local function ended()
			if not profile.Active then return end
			profile.Active = false
			open[profile] = nil
			loaded[key] = nil
			profile.Released:Fire()
		end
		-- -> true, or false and why
		function profile:Save()
			if not profile.Active then return false, "it was released" end
			local ok, why, lost = write(false)
			if lost then ended() end
			if not ok then warn("SpecialService: profile " .. key .. " could not be saved: " .. tostring(why)) end
			return ok, why
		end
		-- Saves it for the last time and lets other servers have it.
		function profile:Release()
			if not profile.Active or profile.releasing then return end
			profile.releasing = true
			for try = 1, 5 do
				local ok, why, lost = write(true)
				if ok or lost then break end
				if try == 5 then warn("SpecialService: profile " .. key .. " could not be saved: " .. tostring(why)) end
				wait(try)
			end
			ended()
		end
		loaded[key] = profile
		open[profile] = true
		if player and not player.Parent then
			profile:Release()
			return nil
		end
		if not saver then
			saver = true
			Players.PlayerRemoving:connect(function(gone)
				for each in pairs(open) do if each.Player == gone then spawn(function() each:Release() end) end end
			end)
			game:BindToClose(function()
				closing = true
				for each in pairs(open) do spawn(function() each:Release() end) end
				local ends = tick() + 25
				while next(open) and tick() < ends do wait() end
			end)
			spawn(function()
				while true do
					wait(5)
					for each in pairs(open) do
						if tick() - each.saved > SAVE_EVERY and not each.releasing then
							each.saved = tick()
							spawn(function() each:Save() end)
						end
					end
				end
			end)
		end
		return profile
	end
	-- The profile of someone who is loaded here already, or nil.
	function store:Get(who)
		local profile = loaded[nameOf(who)]
		return type(profile) == "table" and profile or nil
	end
	-- Reads somebody's data without taking it. -> a copy, or nil when there is none.
	function store:View(who)
		local key = nameOf(type(who) == "number" and "Player_" .. who or who)
		local result
		local ok, problem = pcall(function()
			data = data or DataStoreService:GetDataStore(name)
			result = data:GetAsync(key)
		end)
		if not ok then
			if not RunService:IsStudio() then error("profile " .. key .. ": " .. tostring(problem), 2) end
			result = memory[key]
		end
		if type(result) ~= "table" or result.Data == nil then return nil end
		return fill(result.Data, Special.DeepCopy(store.Template))
	end
	return store
end)

-- leaderstats: the numbers next to a player's name in the list.
method("Leaderstats", function(player, values)
	local folder = player:FindFirstChild("leaderstats") or Instance.new("Folder")
	folder.Name = "leaderstats"
	local names = {}
	for name in pairs(values) do names[#names + 1] = name end
	table.sort(names)
	for _, name in ipairs(names) do
		local object = folder:FindFirstChild(name) or Instance.new(type(values[name]) == "number" and "NumberValue" or type(values[name]) == "boolean" and "BoolValue" or "StringValue")
		object.Name, object.Value = name, values[name]
		object.Parent = folder
	end
	folder.Parent = player
	return folder
end)

-- The best of all servers, kept in an OrderedDataStore.
method("GetLeaderboard", function(name)
	if not isServer then error("GetLeaderboard only works in Scripts, not in LocalScripts", 2) end
	local board, store, here, names = {Name = tostring(name)}, nil, {}, {}
	local function get()
		store = store or DataStoreService:GetOrderedDataStore("Leaderboard_" .. board.Name)
		return store
	end
	local function idOf(who) return typeof(who) == "Instance" and who.UserId or who end
	-- The value is a whole number from 0 on.
	function board:Set(who, value)
		value = math.floor(value)
		local ok, problem = pcall(function() get():SetAsync(tostring(idOf(who)), value) end)
		if not ok and not RunService:IsStudio() then error("GetLeaderboard: " .. tostring(problem), 2) end
		here[idOf(who)] = value
	end
	-- -> {{Rank = 1, UserId = , Name = , Value = }, ...}
	function board:GetTop(count, lowest)
		count = math.max(1, math.min(100, count or 10))
		local list = {}
		local ok, problem = pcall(function()
			for i, entry in ipairs(get():GetSortedAsync(lowest == true, count):GetCurrentPage()) do
				list[i] = {Rank = i, UserId = tonumber(entry.key), Value = entry.value}
			end
		end)
		if not ok then
			if not RunService:IsStudio() then error("GetLeaderboard: " .. tostring(problem), 2) end
			for id, value in pairs(here) do list[#list + 1] = {UserId = id, Value = value} end
			table.sort(list, function(a, b) if lowest then return a.Value < b.Value end return a.Value > b.Value end)
			for i = #list, 1, -1 do
				list[i].Rank = i
				if i > count then list[i] = nil end
			end
		end
		for _, entry in ipairs(list) do
			local player = Players:GetPlayerByUserId(entry.UserId)
			if player then names[entry.UserId] = player.Name end
			if not names[entry.UserId] then
				local found, text = pcall(function() return Players:GetNameFromUserIdAsync(entry.UserId) end)
				names[entry.UserId] = found and text or "Player " .. entry.UserId
			end
			entry.Name = names[entry.UserId]
		end
		return list
	end
	return board
end)
