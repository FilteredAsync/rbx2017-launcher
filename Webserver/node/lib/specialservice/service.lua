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

-- == Newer instances ==
--
-- A newer instance is a Configuration that carries its class and what was set
-- on it (so it reaches every player), with a table in front that scripts use
-- like an instance. What it does is drawn or done with 2017's own objects.

local MARK = "__SpecialClass"
local SIMPLE = {WorldModel = "Model", Actor = "Model", CanvasGroup = "Frame", UnreliableRemoteEvent = "RemoteEvent"}
local classes = {}
local proxies = setmetatable({}, {__mode = "v"}) -- the Configuration -> its table
local live = {}                                   -- the ones in the game now -> what draws them

local remote, liveFolder = script:FindFirstChild("Remote"), script:FindFirstChild("Live")
if isServer then
	if not remote then
		remote = Instance.new("RemoteEvent")
		remote.Name = "Remote"
		remote.Parent = script
	end
	if not liveFolder then
		liveFolder = Instance.new("Folder")
		liveFolder.Name = "Live"
		liveFolder.Parent = script
	end
end

local function numbers(text)
	local out = {}
	for n in text:gmatch("[^,;]+") do out[#out + 1] = tonumber(n) end
	return out
end

-- A value -> the class of the object that keeps it, and what goes in it.
local function encode(value)
	local kind = Special.typeof(value)
	if kind == "boolean" then return "BoolValue", value end
	if kind == "number" then return "NumberValue", value end
	if kind == "Instance" then return "ObjectValue", value end
	if kind == "Color3" then return "Color3Value", value end
	if kind == "Vector3" then return "Vector3Value", value end
	if kind == "CFrame" then return "CFrameValue", value end
	if kind == "UDim" then return "StringValue", string.format("=U%.17g,%d", value.Scale, value.Offset) end
	if kind == "ColorSequence" or kind == "NumberSequence" then
		local points = {}
		for i, point in ipairs(value.Keypoints) do
			if kind == "ColorSequence" then
				points[i] = string.format("%.9g,%.9g,%.9g,%.9g", point.Time, point.Value.r, point.Value.g, point.Value.b)
			else
				points[i] = string.format("%.9g,%.9g,%.9g", point.Time, point.Value, point.Envelope)
			end
		end
		return "StringValue", (kind == "ColorSequence" and "=C" or "=N") .. table.concat(points, ";")
	end
	if kind == "EnumItem" then return "StringValue", "=S" .. value.Name end
	return "StringValue", "=S" .. tostring(value)
end

-- (2017 has no ValueBase class.)
local function keepsValue(object) return object.ClassName:sub(-5) == "Value" end

local function decode(holder, enum)
	local value = holder.Value
	if holder.ClassName ~= "StringValue" then return value end
	local kind, text = value:sub(1, 2), value:sub(3)
	if kind == "=U" then
		local n = numbers(text)
		return UDim.new(n[1], n[2])
	elseif kind == "=C" or kind == "=N" then
		local n, points = numbers(text), {}
		if kind == "=C" then
			for i = 1, #n, 4 do points[#points + 1] = ColorSequenceKeypoint.new(n[i], Color3.new(n[i + 1], n[i + 2], n[i + 3])) end
			return ColorSequence.new(points)
		end
		for i = 1, #n, 3 do points[#points + 1] = NumberSequenceKeypoint.new(n[i], n[i + 1], n[i + 2]) end
		return NumberSequence.new(points)
	end
	return enum and Enum[enum][text] or text
end

local function classOf(real)
	if real.ClassName ~= "Configuration" then return nil end
	local mark = real:FindFirstChild(MARK)
	return mark and classes[mark.Value] and mark.Value or nil
end

local wrap

local function unwrap(value)
	if type(value) == "table" and rawget(value, "__real") then return rawget(value, "__real") end
	return value
end

local added, removed -- (below) an instance came into the game, or left it

local shared = {}
function shared.Destroy(proxy)
	local real = rawget(proxy, "__real")
	removed(real)
	real:Destroy()
end
function shared.Clone(proxy) return wrap(rawget(proxy, "__real"):Clone()) end
function shared.IsA(proxy, name) return name == proxy.ClassName or name == "Instance" end
shared.Remove, shared.clone, shared.destroy, shared.isA = shared.Destroy, shared.Clone, shared.Destroy, shared.IsA

local meta = {}
function meta.__index(proxy, key)
	local real, spec = rawget(proxy, "__real"), rawget(proxy, "__spec")
	if key == "ClassName" or key == "className" then return rawget(proxy, "__class") end
	if shared[key] then return shared[key] end
	if spec.methods and spec.methods[key] then return spec.methods[key] end
	if spec.events and spec.events[key] then
		local signals = rawget(proxy, "__signals")
		signals[key] = signals[key] or newSignal()
		return signals[key]
	end
	local default = spec.properties[key]
	if default ~= nil then
		local holder = real:FindFirstChild(key)
		if holder and keepsValue(holder) then return decode(holder, spec.enums and spec.enums[key]) end
		if type(default) == "table" then return nil end -- {}: nothing until it is set
		return default
	end
	local value = real[key]
	if type(value) == "function" then
		return function(self, ...) return value(self == proxy and real or self, ...) end
	end
	return value
end
function meta.__newindex(proxy, key, value)
	local real, spec = rawget(proxy, "__real"), rawget(proxy, "__spec")
	value = unwrap(value)
	if spec.properties[key] == nil then
		real[key] = value
		if key == "Parent" then added(real) end
		return
	end
	local holder = real:FindFirstChild(key)
	if value == nil then
		if holder then holder:Destroy() end
		return
	end
	local class, kept = encode(value)
	if holder and holder.ClassName ~= class then
		holder:Destroy()
		holder = nil
	end
	if holder then
		holder.Value = kept
	else
		holder = Instance.new(class)
		holder.Name = key
		holder.Value = kept
		holder.Parent = real
	end
end
function meta.__tostring(proxy) return rawget(proxy, "__real").Name end
meta.__metatable = "The metatable is locked"

function wrap(real)
	local class = classOf(real)
	if not class then return nil end
	if not proxies[real] then
		proxies[real] = setmetatable({__real = real, __class = class, __spec = classes[class], __signals = {}}, meta)
	end
	return proxies[real]
end

Special.Instance = setmetatable({}, {__index = Instance})

-- Like Instance.new, also for the newer classes.
function Special.Instance.new(class, parent)
	if SIMPLE[class] then return Instance.new(SIMPLE[class], unwrap(parent)) end
	if not classes[class] then return Instance.new(class, unwrap(parent)) end
	local real = Instance.new("Configuration")
	real.Name = class
	local mark = Instance.new("StringValue")
	mark.Name = MARK
	mark.Value = class
	mark.Parent = real
	local proxy = wrap(real)
	if parent then proxy.Parent = parent end
	return proxy
end

-- The newer instance behind an object that FindFirstChild and the like found
-- (nil when it is a normal one).
function Special.Instance.from(object)
	if type(object) == "table" then return object end
	return object and wrap(object)
end

-- The classes that are there: name -> true.
function Special.Instance.list()
	local list = {}
	for name in pairs(classes) do list[name] = true end
	for name in pairs(SIMPLE) do list[name] = true end
	return list
end

-- Reads an instance's properties at once.
local function read(proxy)
	local values = {}
	for name in pairs(rawget(proxy, "__spec").properties) do values[name] = proxy[name] end
	return values
end

-- What an instance does while it is in the game: the client part draws, the
-- "both" part runs where the instance was made (it moves parts, which 2017
-- passes on by itself).
function added(real, foreign)
	if live[real] or not real:IsDescendantOf(game) then return end
	local proxy = wrap(real)
	if not proxy then return end
	local spec = rawget(proxy, "__spec")
	local entry = {proxy = proxy, connections = {}}
	live[real] = entry
	if isServer and not foreign then
		local note = Instance.new("ObjectValue")
		note.Name = proxy.ClassName
		note.Value = real
		note.Parent = liveFolder
		entry.note = note
	end
	local run = {}
	if spec.both and not foreign then run[#run + 1] = spec.both end
	if spec.client and isClient then run[#run + 1] = spec.client end
	if spec.server and isServer then run[#run + 1] = spec.server end
	entry.parts = {}
	for _, make in ipairs(run) do entry.parts[#entry.parts + 1] = make(proxy, real) end

	-- Several properties set in a row are drawn once.
	local waiting = false
	local function changed()
		if waiting then return end
		waiting = true
		spawn(function()
			waiting = false
			if live[real] ~= entry then return end
			local values = read(proxy)
			for _, part in ipairs(entry.parts) do if part.update then part.update(values) end end
		end)
	end
	local function listen(holder)
		if keepsValue(holder) then entry.connections[#entry.connections + 1] = holder.Changed:connect(changed) end
	end
	for _, holder in ipairs(real:GetChildren()) do listen(holder) end
	entry.connections[#entry.connections + 1] = real.ChildAdded:connect(function(holder) listen(holder) changed() end)
	entry.connections[#entry.connections + 1] = real.ChildRemoved:connect(changed)
	entry.connections[#entry.connections + 1] = real.AncestryChanged:connect(function()
		if real:IsDescendantOf(game) then changed() else removed(real) end
	end)
	changed()
end

function removed(real)
	local entry = live[real]
	if not entry then return end
	live[real] = nil
	for _, connection in ipairs(entry.connections) do connection:disconnect() end
	for _, part in ipairs(entry.parts) do if part.remove then part.remove() end end
	if entry.note then entry.note:Destroy() end
end

local function fire(proxy, event, ...)
	local signal = rawget(proxy, "__signals")[event]
	if signal then signal:Fire(...) end
end

--@instances

-- == Keeping them going ==

local function steps(name)
	return function(...)
		for _, entry in pairs(live) do
			for _, part in ipairs(entry.parts) do
				if part[name] then
					local ok, problem = pcall(part[name], ...)
					if not ok then
						part[name] = nil
						warn("SpecialService: " .. entry.proxy.ClassName .. ": " .. tostring(problem))
					end
				end
			end
		end
	end
end

-- Copies of a model with such an instance in it (a cloned map, a tool).
local function watch(root)
	root.DescendantAdded:connect(function(object)
		if object.ClassName == "Configuration" and object:FindFirstChild(MARK) then added(object) end
	end)
	for _, object in ipairs(helpers.GetDescendants(root)) do
		if object.ClassName == "Configuration" and object:FindFirstChild(MARK) then added(object) end
	end
end

if isServer then watch(workspace) end
RunService.Stepped:connect(steps("step"))

if isClient and Players.LocalPlayer then
	RunService.RenderStepped:connect(steps("draw"))
	spawn(function() watch(Players.LocalPlayer:WaitForChild("PlayerGui")) end)
	-- What the server has made: one ObjectValue each in Live.
	if not isServer then
		spawn(function()
			local folder = script:WaitForChild("Live")
			-- A new one's Value comes a moment after the object itself, and
			-- 2017 says nothing when it does.
			local function take(note)
				spawn(function()
					while not note.Value do
						wait()
						if note.Parent ~= folder then return end
					end
					local real = note.Value
					while not real:FindFirstChild(MARK) do
						wait()
						if note.Parent ~= folder then return end
					end
					added(real, true)
				end)
			end
			folder.ChildAdded:connect(take)
			for _, note in ipairs(folder:GetChildren()) do take(note) end
		end)
	end
end

return Special
