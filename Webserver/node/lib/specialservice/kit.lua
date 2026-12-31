-- == Newer instances ==
--
-- A newer instance is a StringValue that is named after its class and holds
-- what was set on it as text: "Radon:ProximityPrompt; ActionText=Open". So it
-- is a real object: ==, Clone, Destroy, WaitForChild, remotes, saving and
-- reaching other players work by themselves. The scripts of a game that uses
-- them are rewritten a little (lib/specialservice/rewrite.js): x.Enabled
-- becomes K[x].Enabled, where K gives x itself, or for one of these a table
-- that reads and writes that text.

local TAG = "RadonInstance"
local CollectionService = game:GetService("CollectionService")

-- Values as text, and back. Each kind: {what it is called, write, read}.
local function short(n)
	if n ~= n then return "nan" elseif n == math.huge then return "inf" elseif n == -math.huge then return "-inf" end
	local text = string.format("%.9g", n)
	return tonumber(text) == n and text or string.format("%.17g", n)
end
local function toNumber(text)
	if text == "inf" then return math.huge elseif text == "-inf" then return -math.huge elseif text == "nan" then return 0 / 0 end
	return tonumber(text)
end
local function numbers(text, count)
	local out = {}
	for n in text:gmatch("[^,|%s]+") do out[#out + 1] = toNumber(n) end
	return (count == nil or #out == count) and out or nil
end
local function join(...)
	local out = {...}
	for i, n in ipairs(out) do out[i] = short(n) end
	return table.concat(out, ", ")
end
local ESCAPES = {["\\"] = "\\\\", [";"] = "\\s", ["\n"] = "\\n", ["\r"] = "\\r"}
local MEANS = {["\\"] = "\\", s = ";", n = "\n", r = "\r"}

local function plain(name, make, count, write)
	return {name, function(value) if typeof(value) == name then return write(value) end end, function(text)
		local n = numbers(text, count)
		return n and make(unpack(n))
	end}
end
local kinds = {
	string = {"string", function(value)
		if type(value) ~= "string" and type(value) ~= "number" then return nil end
		return (tostring(value):gsub("[\\;\n\r]", ESCAPES))
	end, function(text) return (text:gsub("\\(.)", MEANS)) end},
	bool = {"bool", function(value) return tostring(not not value) end, function(text) return text == "true" end},
	number = {"number", function(value)
		value = tonumber(value)
		return value and short(value)
	end, toNumber},
	Vector2 = plain("Vector2", Vector2.new, 2, function(v) return join(v.X, v.Y) end),
	Vector3 = plain("Vector3", Vector3.new, 3, function(v) return join(v.X, v.Y, v.Z) end),
	Color3 = plain("Color3", Color3.new, 3, function(c) return join(c.r, c.g, c.b) end),
	UDim = plain("UDim", UDim.new, 2, function(u) return join(u.Scale, u.Offset) end),
	NumberSequence = {"NumberSequence", function(value)
		if type(value) == "number" then value = NumberSequence.new(value) end
		if typeof(value) ~= "NumberSequence" then return nil end
		local points = {}
		for i, point in ipairs(value.Keypoints) do points[i] = join(point.Time, point.Value, point.Envelope) end
		return table.concat(points, " | ")
	end, function(text)
		local n, points = numbers(text), {}
		if #n == 1 then return NumberSequence.new(n[1]) end
		for i = 1, #n - 2, 3 do points[#points + 1] = NumberSequenceKeypoint.new(n[i], n[i + 1], n[i + 2]) end
		return NumberSequence.new(points)
	end},
	ColorSequence = {"ColorSequence", function(value)
		if typeof(value) == "Color3" then value = ColorSequence.new(value) end
		if typeof(value) ~= "ColorSequence" then return nil end
		local points = {}
		for i, point in ipairs(value.Keypoints) do points[i] = join(point.Time, point.Value.r, point.Value.g, point.Value.b) end
		return table.concat(points, " | ")
	end, function(text)
		local n, points = numbers(text), {}
		if #n == 3 then return ColorSequence.new(Color3.new(n[1], n[2], n[3])) end
		for i = 1, #n - 3, 4 do points[#points + 1] = ColorSequenceKeypoint.new(n[i], Color3.new(n[i + 1], n[i + 2], n[i + 3])) end
		return ColorSequence.new(points)
	end},
	object = {"Instance"},
}
-- Enum.KeyCode and the like are 2017's own. The items of a newer enum (their
-- names come along) are strings.
local function enumKind(name, items)
	local allowed = {}
	for item in (items or ""):gmatch("%w+") do allowed[item] = item end
	return {"Enum." .. name, items = items, function(value)
		if typeof(value) == "EnumItem" then value = value.Name end
		if items then return allowed[value] end
		return type(value) == "string" and pcall(function() return Enum[name][value] end) and value or nil
	end, function(text)
		if items then return allowed[text] end
		local ok, item = pcall(function() return Enum[name][text] end)
		return ok and item or nil
	end}
end

-- What each class has (made from lib/specialservice/reference.js).
local schema = {--@schema}
for class, about in pairs(schema) do
	about.class, about.kinds, about.order, about.values, about.idle = class, {}, {}, {}, {}
	for _, row in ipairs(about.properties) do
		local name, kind, default, items = unpack(row, 1, 4)
		local codec = kinds[kind] or enumKind(kind:sub(6), items)
		about.kinds[name] = codec
		about.order[#about.order + 1] = name
		if default ~= nil and codec[3] then about.values[name] = codec[3](default) end
	end
	about.defaults = {__index = about.values}
	for name in about.nothing:gmatch("%w+") do about.idle[name] = true end
end
local SIMPLE = {--@simple}

-- An instance's text -> {class, about, texts, values}, or nil. The same text
-- is only read once.
local read = setmetatable({}, {__mode = "v"})
local function parse(text)
	local found = read[text]
	if found then return found end
	local about = schema[text:match("^Radon:(%w+)")]
	if not about then return nil end
	local texts, values = {}, {}
	for name, value in text:gmatch(";%s*([%w_#]+)%s*=%s?([^;]*)") do
		texts[name] = value
		local codec = about.kinds[name]
		if codec and codec[3] then
			local ok, result = pcall(codec[3], value)
			if ok then values[name] = result end
		end
	end
	found = {class = about.class, about = about, texts = texts, values = setmetatable(values, about.defaults)}
	read[text] = found
	return found
end
local function compose(is, name, text)
	local out = {"Radon:" .. is.class}
	local function add(key)
		local value = is.texts[key]
		if key == name then value = text end
		if value then out[#out + 1] = key .. "=" .. value end
	end
	for _, key in ipairs(is.about.order) do add(key) end
	add("#made")
	return table.concat(out, "; ")
end

-- Objects it points at (Adornee, Attachment0) are ObjectValues inside it.
local function reference(o, name)
	local holder = o:FindFirstChild("__" .. name)
	return holder and holder.Value or nil
end

-- Its events are BindableEvents inside it, made when a script first asks for
-- one: a script's connections end with the script, all of them with the object.
local SIDE = isServer and "__s" or "__c"
local bells = setmetatable({}, {__mode = "k"})
local function bellOf(o, name, make)
	local mine = bells[o]
	if mine and mine[name] then return mine[name] end
	local bell = o:FindFirstChild(SIDE .. name)
	if not bell then
		if not make then return nil end
		bell = Instance.new("BindableEvent")
		bell.Name, bell.Archivable = SIDE .. name, false
		bell.Parent = o
	end
	if not mine then
		mine = {}
		bells[o] = mine
	end
	mine[name] = bell
	return bell
end
local function fire(o, name, ...)
	local bell = bellOf(o, name)
	if bell then bell:Fire(...) end
end

-- Changed says which property changed, GetPropertyChangedSignal(name) that one did.
local function changed(o, name)
	fire(o, "Changed", name)
	fire(o, "Changed" .. name)
end
local function changeSignal(o, name)
	local bell = bellOf(o, name)
	if bell then return bell.Event end
	local watched = false
	for _, child in ipairs(o:GetChildren()) do watched = watched or child.Name:sub(1, #SIDE + 7) == SIDE .. "Changed" end
	bell = bellOf(o, name, true)
	if not watched then
		local before = parse(o.Value)
		o.Changed:connect(function(text)
			-- (through the bell: a connection that knew o would keep it for good)
			local object, now = bell.Parent, type(text) == "string" and parse(text)
			if not object or not now or not before then return end
			local was = before
			before = now
			for _, key in ipairs(now.about.order) do
				if now.texts[key] ~= was.texts[key] then changed(object, key) end
			end
		end)
	end
	return bell.Event
end

local function isA(is, name)
	return name == is.class or (type(name) == "string" and (" " .. is.about.base .. " "):find(" " .. name .. " ", 1, true) ~= nil)
end

local members = {}
function members.IsA(o, is, name) return isA(is, name) end
members.isA = members.IsA
function members.GetPropertyChangedSignal(o, is, name)
	if is.about.kinds[name] then return changeSignal(o, "Changed" .. name) end
	return o:GetPropertyChangedSignal(name)
end
local methods = {} -- class -> name -> function(o, ...)

local objects = setmetatable({}, {__mode = "k"}) -- the tables of K -> their object
local idle = setmetatable({}, {__mode = "k"}) -- what was set on properties that do nothing here
local meta = {}
function meta.__index(proxy, key)
	local o = objects[proxy]
	local is = parse(o.Value)
	if not is then return o[key] end
	local kind = is.about.kinds[key]
	if kind then
		if kind == kinds.object then return reference(o, key) end
		return is.values[key]
	end
	if is.about.events[key] then return bellOf(o, key, true).Event end
	if key == "ClassName" or key == "className" then return is.class end
	if is.about.idle[key] then return idle[o] and idle[o][key] end
	if key == "Changed" then return changeSignal(o, "Changed") end
	if members[key] then
		return function(self, ...) return members[key](o, parse(o.Value), ...) end
	end
	local own = methods[is.class] and methods[is.class][key]
	if own then
		return function(self, ...) return own(o, ...) end
	end
	local ok, value = pcall(function() return o[key] end)
	if not ok then error(tostring(key) .. " is not a valid member of " .. is.class, 2) end
	if type(value) == "function" then
		return function(self, ...) return value(self == proxy and o or self, ...) end
	end
	return value
end
function meta.__newindex(proxy, key, value)
	local o = objects[proxy]
	local is = parse(o.Value)
	local kind = is and is.about.kinds[key]
	if is and is.about.idle[key] then
		idle[o] = idle[o] or {}
		idle[o][key] = value
		return
	end
	if not kind then
		local ok, problem = pcall(function() o[key] = value end)
		if not ok then error(is and (is.about.events[key] or tostring(problem):find("not a valid member", 1, true)) and tostring(key) .. " is not a valid member of " .. is.class or tostring(problem):gsub("^.-:%d+: ", ""), 2) end
		return
	end
	if kind == kinds.object then
		if value ~= nil and typeof(value) ~= "Instance" then error("Unable to assign property " .. key .. ". Object expected, got " .. typeof(value), 2) end
		local holder = o:FindFirstChild("__" .. key)
		if (holder and holder.Value) == value then return end
		if value == nil then
			holder:Destroy()
		elseif holder then
			holder.Value = value
		else
			holder = Instance.new("ObjectValue")
			holder.Name, holder.Value = "__" .. key, value
			holder.Parent = o
		end
		changed(o, key)
		return
	end
	local text = kind[2](value)
	if text == nil then error("Unable to assign property " .. key .. ". " .. kind[1] .. " expected, got " .. (type(value) == "string" and '"' .. value .. '"' or typeof(value)), 2) end
	if is.about.values[key] ~= nil and kind[2](is.about.values[key]) == text then text = nil end
	if is.texts[key] ~= text then o.Value = compose(is, key, text) end
end
function meta.__tostring(proxy) return objects[proxy].Name end

-- K[x]: x itself, or for a newer instance the table that stands for it.
local K = setmetatable({}, {__mode = "kv", __index = function(known, o)
	if type(o) ~= "userdata" or typeof(o) ~= "Instance" then return o end
	if o.ClassName ~= "StringValue" then
		rawset(known, o, o)
		return o
	end
	if not parse(o.Value) then return o end
	local proxy = {}
	objects[proxy] = o
	setmetatable(proxy, meta)
	rawset(known, o, proxy)
	return proxy
end})

local function classOf(o)
	if type(o) ~= "userdata" or typeof(o) ~= "Instance" or o.ClassName ~= "StringValue" then return nil end
	local is = parse(o.Value)
	return is and is.class, is
end

local makers = {} -- newer classes that are only tables: class -> function() -> one
local function newInstance(class, parent)
	if makers[class] then
		local made = makers[class]()
		if parent then made.Parent = parent end
		return made
	end
	if SIMPLE[class] then
		local object = Instance.new(SIMPLE[class])
		object.Name = class
		object.Parent = parent
		return object
	end
	if schema[class] then
		local object = Instance.new("StringValue")
		object.Name, object.Value = class, "Radon:" .. class
		pcall(function() CollectionService:AddTag(object, TAG) end)
		object.Parent = parent
		return object
	end
	local ok, object = pcall(Instance.new, class, parent)
	if ok then return object end
	error((tostring(object):gsub("^.-:%d+: ", "")), 2)
end

Special.Instance = setmetatable({new = newInstance}, {__index = Instance})
function Special.Instance.from(object) return object end -- (2.5.0 needed it)
-- The classes that are there: name -> true.
function Special.Instance.list()
	local list = {}
	for name in pairs(schema) do list[name] = true end
	for name in pairs(SIMPLE) do list[name] = true end
	for name in pairs(makers) do list[name] = true end
	return list
end

-- What the rewritten scripts call.
local F = {New = newInstance}
local services = {} -- name -> what game:GetService(name) gives

local function finder(name, each)
	F[name] = function(object, class, ...)
		if typeof(object) ~= "Instance" then return object[name](object, class, ...) end
		if not schema[class] and class ~= "StringValue" then return object[name](object, class, ...) end
		return each(object, class, ...)
	end
end
local function firstOf(list, class)
	for _, child in ipairs(list) do
		if K[child].ClassName == class then return child end
	end
	return nil
end
finder("FindFirstChildOfClass", function(object, class) return firstOf(object:GetChildren(), class) end)
finder("FindFirstChildWhichIsA", function(object, class, deep) return firstOf(deep and helpers.GetDescendants(object) or object:GetChildren(), class) end)
local function above(object, class)
	object = object.Parent
	while object and K[object].ClassName ~= class do object = object.Parent end
	return object
end
finder("FindFirstAncestorOfClass", above)
finder("FindFirstAncestorWhichIsA", above)

function F.Service(name) return services[name] end

-- What is only there to make newer things work stays out of a game's lists.
local INSIDE = {SpecialServiceLook = true, ["__2017Attributes"] = true}
function F.GetChildren(object)
	if typeof(object) ~= "Instance" then return object:GetChildren() end
	local list = object:GetChildren()
	local newer = classOf(object) ~= nil
	for i = #list, 1, -1 do
		local name = list[i].Name
		if INSIDE[name] or (newer and name:sub(1, 2) == "__") then table.remove(list, i) end
	end
	return list
end
function F.GetDescendants(object)
	if typeof(object) ~= "Instance" then return object:GetDescendants() end
	local all = {}
	local function walk(each)
		for _, child in ipairs(F.GetChildren(each)) do
			all[#all + 1] = child
			walk(child)
		end
	end
	walk(object)
	return all
end
members.GetChildren = function(o) return F.GetChildren(o) end
members.getChildren, members.children = members.GetChildren, members.GetChildren

-- TweenService:Create on a newer instance: the tween moves a number from 0 to
-- 1, and that moves the properties. 2017 only tweens what is in the game, so
-- the number stays there until its tween is over and nobody has it any more.
local drivers = {}
local function driverFor()
	for driver, about in pairs(drivers) do
		if about.over and not about.tween[1] then
			drivers[driver] = nil
			driver:Destroy()
		end
	end
	local driver = Instance.new("NumberValue")
	driver.Name = "SpecialServiceTween"
	driver.Parent = isServer and game:GetService("ServerScriptService") or script
	drivers[driver] = {tween = setmetatable({}, {__mode = "v"}), over = true}
	return driver, drivers[driver]
end
function F.Create(service, object, info, goal, ...)
	if type(service) ~= "userdata" or not classOf(object) then return service:Create(object, info, goal, ...) end
	local class, is = classOf(object)
	local from
	for name, value in pairs(goal) do
		if not is.about.kinds[name] then error("TweenService:Create no property named '" .. tostring(name) .. "' for object '" .. object.Name .. "'", 2) end
		if type(value) ~= "number" and not pcall(function() return value.lerp or value.Lerp end) then error("TweenService:Create property named '" .. name .. "' cannot be tweened", 2) end
	end
	local driver, about = driverFor()
	local tween = service:Create(driver, info, {Value = 1})
	about.tween[1] = tween
	driver.Changed:connect(function(share)
		if share == 0 and not from then return end
		local proxy = K[object]
		about.over = false
		if not from then
			from = {}
			for name in pairs(goal) do from[name] = proxy[name] end
		end
		for name, value in pairs(goal) do
			if type(value) == "number" then
				proxy[name] = from[name] + (value - from[name]) * share
			elseif typeof(value) == "UDim" then
				proxy[name] = UDim.new(from[name].Scale + (value.Scale - from[name].Scale) * share, from[name].Offset + (value.Offset - from[name].Offset) * share)
			else
				proxy[name] = from[name]:lerp(value, share)
			end
		end
	end)
	tween.Completed:connect(function()
		from = nil
		about.over = true
		driver.Value = 0
	end)
	return tween
end

Special.Kit = {K = K, F = F, classes = schema} -- (classes: for the window in Studio)

-- == Bringing them to life ==
--
-- What a class does is in behaviours: "client" draws on this player's screen,
-- "both" moves parts where the instance was made (2017 passes that on by
-- itself). Each is a function (object, entry) -> {update, remove, step, draw};
-- step and draw run every frame from stepping(part, true) on.

local behaviours = {}
local entries = {} -- object -> its entry, while it is in the game
local clientReady = false

-- Only while something needs it.
local function running(event, name)
	local list, connection, count = {}, nil, 0
	return function(part, on)
		if (list[part] ~= nil) == on then return end
		list[part] = on or nil
		count = count + (on and 1 or -1)
		if count > 0 and not connection then
			connection = event:connect(function(...)
				for each in pairs(list) do
					local ok, problem = pcall(each[name], ...)
					if not ok then
						each[name] = function() end
						warn("SpecialService: " .. tostring(problem))
					end
				end
			end)
		elseif count == 0 and connection then
			connection:disconnect()
			connection = nil
		end
	end
end
local stepping, drawing = running(RunService.Stepped, "step"), nil

local function valuesOf(o, is)
	local pointers = {}
	for name, kind in pairs(is.about.kinds) do
		if kind == kinds.object then pointers[name] = reference(o, name) end
	end
	return setmetatable(pointers, {__index = is.values})
end

-- Several properties set in a row are drawn once.
local dirty, waiting = {}, false
local function touch(entry)
	dirty[entry] = true
	if waiting then return end
	waiting = true
	spawn(function()
		waiting = false
		local now = dirty
		dirty = {}
		for each in pairs(now) do
			local is = each.on and parse(each.object.Value)
			if is then
				local values = valuesOf(each.object, is)
				for _, part in pairs(each.parts) do
					if part.update then
						local ok, problem = pcall(part.update, values)
						if not ok then warn("SpecialService: " .. is.class .. ": " .. tostring(problem)) end
					end
				end
			end
		end
	end)
end

local function drop(entry, kind)
	local part = entry.parts[kind]
	if not part then return end
	entry.parts[kind] = nil
	if part.step then stepping(part, false) end
	if part.draw then drawing(part, false) end
	if part.remove then pcall(part.remove) end
end

local function begin(entry)
	local o, behaviour = entry.object, entry.behaviour
	local is = parse(o.Value)
	if not is then return end
	local wanted = {client = behaviour.client and clientReady, both = behaviour.both}
	-- What the server has made moves there, and players see that.
	if behaviour.both and not isServer and is.texts["#made"] then wanted.both = false end
	if behaviour.both and isServer and not is.texts["#made"] then o.Value = compose(is, "#made", "server") end
	for _, kind in ipairs({"client", "both"}) do
		if wanted[kind] and not entry.parts[kind] then
			local ok, part = pcall(behaviour[kind], o, entry)
			if ok then
				entry.parts[kind] = part
			else
				warn("SpecialService: " .. is.class .. ": " .. tostring(part))
			end
		elseif not wanted[kind] then drop(entry, kind) end
	end
	touch(entry)
end

-- The part an instance is about: the part itself, an attachment's, a model's.
local function partOf(object)
	if not object then return nil end
	if object:IsA("BasePart") then return object end
	if object:IsA("Attachment") then return partOf(object.Parent) end
	if object:IsA("Model") then return object.PrimaryPart or object:FindFirstChildWhichIsA("BasePart", true) end
	return nil
end

local Lighting = game:GetService("Lighting")
local playerGui
local function inPlay(o)
	return o:IsDescendantOf(workspace) or o:IsDescendantOf(Lighting) or (playerGui ~= nil and o:IsDescendantOf(playerGui))
end
local function check(entry)
	local o = entry.object
	local on = inPlay(o)
	if on then
		entry.on = true
		begin(entry)
	elseif entry.on then
		entry.on = false
		drop(entry, "client")
		drop(entry, "both")
	end
	if not o:IsDescendantOf(game) then
		for _, connection in ipairs(entry.connections) do connection:disconnect() end
		entries[o] = nil
	end
end

local function notice(o)
	if entries[o] or o.ClassName ~= "StringValue" then return end
	local is = parse(o.Value)
	local behaviour = is and behaviours[is.class]
	if not behaviour or not o:IsDescendantOf(game) then return end
	local entry = {object = o, class = is.class, behaviour = behaviour, parts = {}, connections = {}, on = false}
	entries[o] = entry
	local function listen(event, f) entry.connections[#entry.connections + 1] = event:connect(f) end
	listen(o.AncestryChanged, function() check(entry) end)
	listen(o.Changed, function()
		if entry.on then if behaviour.both then begin(entry) else touch(entry) end end
	end)
	-- An ObjectValue's Value comes a moment after it, and 2017 says nothing then.
	local function pointer(holder)
		if holder.ClassName ~= "ObjectValue" then return end
		listen(holder.Changed, function() touch(entry) end)
		if not holder.Value then
			spawn(function()
				for i = 1, 100 do
					if holder.Value or holder.Parent ~= o then break end
					wait(i / 50)
				end
				touch(entry)
			end)
		end
		touch(entry)
	end
	listen(o.ChildAdded, pointer)
	listen(o.ChildRemoved, function(holder) if holder.ClassName == "ObjectValue" then touch(entry) end end)
	for _, holder in ipairs(o:GetChildren()) do pointer(holder) end
	check(entry)
end

-- They carry a tag, so finding them costs nothing in a game without any.
-- (A client that knows no tags looks at every object instead.)
local function watch()
	local tagged = pcall(function()
		CollectionService:GetInstanceAddedSignal(TAG):connect(notice)
		for _, o in ipairs(CollectionService:GetTagged(TAG)) do notice(o) end
	end)
	-- (Studio's Play Solo runs the place as it is: some may have no tag yet. For
	-- a game's servers lib/scriptmodes.js has seen to that.)
	if tagged and not (isServer and isClient) then return end
	local roots = {workspace, Lighting, playerGui}
	if tagged then
		for _, name in ipairs({"ReplicatedStorage", "ServerStorage", "StarterGui", "StarterPack", "StarterPlayer"}) do roots[#roots + 1] = game:GetService(name) end
	end
	for _, root in pairs(roots) do
		if not tagged then root.DescendantAdded:connect(notice) end
		for _, o in ipairs(helpers.GetDescendants(root)) do
			if o.ClassName == "StringValue" and parse(o.Value) then
				if tagged then CollectionService:AddTag(o, TAG) end
				notice(o)
			end
		end
	end
end

-- What is drawn on this player's screen hangs in one ScreenGui.
local screen
local function draw(class, name)
	if not screen or not screen.Parent then
		screen = Instance.new("ScreenGui")
		screen.Name = "SpecialService"
		screen.ResetOnSpawn = false
		screen.Parent = playerGui
	end
	local object = Instance.new(class)
	object.Name = name
	return object
end
local whenClient = {} -- run once there is a player on this side

-- A sequence's value at a share of its way.
local function along(sequence, t)
	local points = sequence.Keypoints
	for i = 2, #points do
		local a, b = points[i - 1], points[i]
		if t <= b.Time then
			local share = b.Time > a.Time and (t - a.Time) / (b.Time - a.Time) or 0
			if type(a.Value) == "number" then return a.Value + (b.Value - a.Value) * share end
			return a.Value:lerp(b.Value, share)
		end
	end
	return points[#points].Value
end
