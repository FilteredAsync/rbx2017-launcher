-- SpecialService (Radon): newer Roblox features for 2017 games.
-- Radon puts this in when a game's scripts use game:GetService("SpecialService")
-- and keeps it current. Everything in it: www.rbx2017.com/develop/scripting

local RunService = game:GetService("RunService")
local Players = game:GetService("Players")
local isServer, isClient = RunService:IsServer(), RunService:IsClient()

local Special = {Name = "SpecialService", ClassName = "SpecialService"}

-- The converter's own stand-ins (lib/luacompat.js).
local helpers = {--@helpers}
--@random
local library = {--@library}
local own = {
	math = math, table = table, string = string, coroutine = coroutine, os = os, debug = debug,
	Vector3 = Vector3, Vector2 = Vector2, UDim2 = UDim2, CFrame = CFrame, Color3 = Color3,
}

-- Special:Name(...) and Special.Name(...) are the same.
local function method(name, f)
	Special[name] = function(first, ...)
		if first == Special then return f(...) end
		return f(first, ...)
	end
end

-- == Newer functions ==

for name, members in pairs(library) do
	Special[name] = setmetatable(members, {__index = own[name]})
end
Special.Random = Random
Special.typeof = typeof or helpers.typeof

for _, name in ipairs({
	"GetDescendants", "GetAttribute", "SetAttribute", "GetAttributes", "GetAttributeChangedSignal",
	"HasTag", "AddTag", "RemoveTag", "GetTags", "GetPivot", "PivotTo", "GetScale", "ScaleTo", "GetBoundingBox", "Once",
}) do method(name, helpers[name]) end

local CollectionService = game:GetService("CollectionService")
method("GetTagged", function(tag) return helpers.CSGetTagged(CollectionService, tag) end)
method("GetInstanceAddedSignal", function(tag) return helpers.CSGetInstanceAddedSignal(CollectionService, tag) end)
method("GetInstanceRemovedSignal", function(tag) return helpers.CSGetInstanceRemovedSignal(CollectionService, tag) end)

Special.RaycastParams = {new = helpers.RaycastParams}
Special.Enum = setmetatable({RaycastFilterType = {Exclude = "Exclude", Include = "Include", Blacklist = "Blacklist", Whitelist = "Whitelist"}}, {__index = Enum})
method("Raycast", function(origin, direction, params) return helpers.Raycast(workspace, origin, direction, params) end)
method("GetPartBoundsInBox", function(cframe, size, params) return helpers.GetPartBoundsInBox(workspace, cframe, size, params) end)
method("GetPartBoundsInRadius", function(position, radius, params) return helpers.GetPartBoundsInRadius(workspace, position, radius, params) end)
method("GetPartsInPart", function(part, params) return helpers.GetPartsInPart(workspace, part, params) end)

method("FindFirstDescendant", function(object, name) return object:FindFirstChild(name, true) end)
method("GetAncestors", function(object)
	local list = {}
	local parent = object.Parent
	while parent do
		list[#list + 1] = parent
		parent = parent.Parent
	end
	return list
end)

-- == Handy functions ==

local function newSignal()
	local signal, list = {}, {}
	function signal:Connect(f)
		local connection = {Connected = true, run = f}
		function connection:Disconnect()
			connection.Connected = false
			for i, other in ipairs(list) do
				if other == connection then table.remove(list, i) break end
			end
		end
		connection.disconnect = connection.Disconnect
		list[#list + 1] = connection
		return connection
	end
	function signal:Once(f)
		local connection
		connection = signal:Connect(function(...)
			connection:Disconnect()
			f(...)
		end)
		return connection
	end
	function signal:Wait()
		local bell, count, values = Instance.new("BindableEvent"), 0, nil
		signal:Once(function(...)
			count, values = select("#", ...), {...}
			bell:Fire()
		end)
		if not values then bell.Event:wait() end
		return unpack(values, 1, count)
	end
	function signal:Fire(...)
		local now = {}
		for i, connection in ipairs(list) do now[i] = connection end
		for _, connection in ipairs(now) do
			if connection.Connected then
				local ok, problem = coroutine.resume(coroutine.create(connection.run), ...)
				if not ok then spawn(function() error(problem, 0) end) end
			end
		end
	end
	signal.connect, signal.wait = signal.Connect, signal.Wait
	return signal
end
Special.Signal = {new = newSignal}

-- f, at most once every "seconds" (0.5).
method("Debounce", function(f, seconds)
	local last = -math.huge
	return function(...)
		if tick() - last < (seconds or 0.5) then return end
		last = tick()
		return f(...)
	end
end)

method("DeepCopy", function(value)
	local seen = {}
	local function copy(x)
		if type(x) ~= "table" then return x end
		if seen[x] then return seen[x] end
		local out = {}
		seen[x] = out
		for k, v in pairs(x) do out[copy(k)] = copy(v) end
		return setmetatable(out, getmetatable(x))
	end
	return copy(value)
end)

method("Shuffle", function(list)
	for i = #list, 2, -1 do
		local j = math.random(i)
		list[i], list[j] = list[j], list[i]
	end
	return list
end)

method("Choose", function(list) return list[math.random(#list)] end)

method("Lerp", function(a, b, t)
	if type(a) == "number" then return a + (b - a) * t end
	return a:lerp(b, t)
end)

-- 1234567 -> "1,234,567"
method("FormatNumber", function(n)
	local sign, whole, rest = tostring(n):match("^(-?)(%d+)(.*)$")
	if not whole then return tostring(n) end
	whole = whole:reverse():gsub("(%d%d%d)", "%1,"):reverse():gsub("^,", "")
	return sign .. whole .. rest
end)

-- 1234567 -> "1.2M"
method("ShortNumber", function(n)
	local size = math.abs(n)
	for _, unit in ipairs({{1e12, "T"}, {1e9, "B"}, {1e6, "M"}, {1e3, "K"}}) do
		if size >= unit[1] then
			local value = math.floor(size / unit[1] * 10) / 10
			return (n < 0 and "-" or "") .. (value % 1 == 0 and string.format("%d", value) or string.format("%.1f", value)) .. unit[2]
		end
	end
	return tostring(n)
end)

-- 83 -> "1:23"
method("FormatTime", function(seconds)
	seconds = math.max(0, math.floor(seconds))
	local h, m, s = math.floor(seconds / 3600), math.floor(seconds / 60) % 60, seconds % 60
	if h > 0 then return string.format("%d:%02d:%02d", h, m, s) end
	return string.format("%d:%02d", m, s)
end)

method("Tween", function(object, seconds, properties, style, direction)
	local tween = game:GetService("TweenService"):Create(object,
		TweenInfo.new(seconds, style or Enum.EasingStyle.Quad, direction or Enum.EasingDirection.Out), properties)
	tween:Play()
	return tween
end)

method("GetPlayerFromPart", function(part)
	local object = part
	while object and object ~= workspace do
		local player = Players:GetPlayerFromCharacter(object)
		if player then return player end
		object = object.Parent
	end
	return nil
end)

--@parts

return Special
