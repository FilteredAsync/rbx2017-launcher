-- == Helpers ==

-- Something that swings to its Target: numbers, Vector2, Vector3. speed: how
-- fast, damping: 1 stops without swinging over, less swings.
local Spring = {}
Special.Spring = Spring
function Spring.new(value, speed, damping)
	local spring, state = {}, {at = value, velocity = value * 0, target = value, speed = speed or 10, damping = damping or 1, time = tick()}
	local still = value * 0
	-- Where it is after "t" seconds, without steps in between.
	local function now()
		local t = tick() - state.time
		local d, s, from, v = state.damping, state.speed, state.at - state.target, state.velocity
		local decay, position, velocity = math.exp(-d * s * t), nil, nil
		if d < 0.999 then
			local w = s * math.sqrt(1 - d * d)
			local cos, sin = math.cos(w * t), math.sin(w * t)
			local b = (v + from * (d * s)) * (1 / w)
			position = (from * cos + b * sin) * decay
			velocity = (b * (w * cos) - from * (w * sin)) * decay - position * (d * s)
		elseif d < 1.001 then
			local b = v + from * s
			position = (from + b * t) * decay
			velocity = b * decay - position * s
		else
			local w = s * math.sqrt(d * d - 1)
			local r1, r2 = -d * s + w, -d * s - w
			local c2 = (v - from * r1) * (1 / (r2 - r1))
			local c1 = from - c2
			local e1, e2 = math.exp(r1 * t), math.exp(r2 * t)
			position = c1 * e1 + c2 * e2
			velocity = c1 * (r1 * e1) + c2 * (r2 * e2)
		end
		return state.target + position, velocity
	end
	local function rest()
		state.at, state.velocity = now()
		state.time = tick()
	end
	local get = {
		Position = function() return (now()) end,
		Velocity = function() return select(2, now()) end,
		Target = function() return state.target end,
		Speed = function() return state.speed end,
		Damping = function() return state.damping end,
	}
	local set = {
		Position = function(v) rest() state.at, state.velocity = v, still end,
		Velocity = function(v) rest() state.velocity = v end,
		Target = function(v) rest() state.target = v end,
		Speed = function(v) rest() state.speed = v end,
		Damping = function(v) rest() state.damping = v end,
	}
	local function size(v) return type(v) == "number" and math.abs(v) or v.magnitude end
	-- Pushes it: it swings back to the target.
	function spring:Push(velocity) rest() state.velocity = state.velocity + velocity end
	function spring:IsResting()
		local position, velocity = now()
		return size(position - state.target) < 0.001 and size(velocity) < 0.001
	end
	-- Keeps a property of an object where the spring is. -> a connection
	function spring:Follow(object, property)
		return (isClient and RunService.RenderStepped or RunService.Heartbeat):connect(function()
			local position = now()
			if object[property] ~= position then object[property] = position end
		end)
	end
	return setmetatable(spring, {
		__index = function(_, key) if get[key] then return get[key]() end error(tostring(key) .. " is not a valid member of Spring", 2) end,
		__newindex = function(_, key, value) if not set[key] then error(tostring(key) .. " is not a valid member of Spring", 2) end set[key](value) end,
	})
end

-- Steps one after the other: {object, seconds, properties, style, direction},
-- a number to wait, a function to call, or {together = {step, step}}.
method("TweenSequence", function(steps, times)
	local sequence = {Completed = newSignal(), Playing = true}
	local playing = {}
	local function start(step)
		if type(step) == "number" then return step end
		if type(step) == "function" then step() return 0 end
		if step.together then
			local longest = 0
			for _, each in ipairs(step.together) do longest = math.max(longest, start(each)) end
			return longest
		end
		local tween = F.Create(game:GetService("TweenService"), step[1], TweenInfo.new(step[2], step[4] or Enum.EasingStyle.Quad, step[5] or Enum.EasingDirection.Out), step[3])
		playing[#playing + 1] = tween
		tween:Play()
		return step[2]
	end
	function sequence:Stop()
		if not sequence.Playing then return end
		sequence.Playing = false
		for _, tween in ipairs(playing) do tween:Cancel() end
		sequence.Completed:Fire(false)
	end
	function sequence:Wait() if sequence.Playing then return sequence.Completed:Wait() end end
	spawn(function()
		local round = 0
		while sequence.Playing and round < (times or 1) do
			round = round + 1
			for _, step in ipairs(steps) do
				if not sequence.Playing then return end
				playing = {}
				local seconds = start(step)
				if seconds > 0 then wait(seconds) end
			end
			if times == math.huge then wait() end
		end
		if sequence.Playing then
			sequence.Playing = false
			sequence.Completed:Fire(true)
		end
	end)
	return sequence
end)

-- Remembers what has to go away together: objects, connections, functions, tables with a Destroy.
Special.Cleaner = {new = function()
	local cleaner, list = {}, {}
	local function away(thing)
		if type(thing) == "function" then return thing() end
		if typeof(thing) == "Instance" then return thing:Destroy() end
		if typeof(thing) == "RBXScriptConnection" then return thing:disconnect() end
		for _, name in ipairs({"Clean", "Destroy", "Disconnect", "Stop"}) do
			if type(thing[name]) == "function" then return thing[name](thing) end
		end
	end
	function cleaner:Add(thing)
		if thing == nil then error("Cleaner:Add got nil", 2) end
		list[#list + 1] = thing
		return thing
	end
	function cleaner:Connect(signal, f) return cleaner:Add((signal.connect or signal.Connect)(signal, f)) end
	function cleaner:Clean()
		while #list > 0 do
			local ok, problem = pcall(away, table.remove(list))
			if not ok then warn("SpecialService: Cleaner: " .. tostring(problem)) end
		end
	end
	-- Cleans when the object is taken out of the game.
	function cleaner:LinkTo(object)
		local connection
		connection = object.AncestryChanged:connect(function()
			if object:IsDescendantOf(game) then return end
			connection:disconnect()
			cleaner:Clean()
		end)
		return cleaner
	end
	cleaner.Destroy = cleaner.Clean
	return cleaner
end}

-- Tells when players come into a part (or any part of a model or folder) and leave it.
Special.Zone = {new = function(where)
	local zone = {PlayerEntered = newSignal(), PlayerLeft = newSignal()}
	local inside, going = {}, false
	local parts = {}
	local function look()
		parts = {}
		if where:IsA("BasePart") then parts[1] = where end
		for _, object in ipairs(F.GetDescendants(where)) do if object:IsA("BasePart") then parts[#parts + 1] = object end end
	end
	look()
	function zone:Contains(position)
		for _, part in ipairs(parts) do
			if part.Parent then
				local at, half = part.CFrame:pointToObjectSpace(position), part.Size / 2
				if math.abs(at.X) <= half.X and math.abs(at.Y) <= half.Y and math.abs(at.Z) <= half.Z then return true end
			end
		end
		return false
	end
	function zone:GetPlayers()
		local list = {}
		for _, player in ipairs(Players:GetPlayers()) do
			local character = player.Character
			local root = character and (character:FindFirstChild("HumanoidRootPart") or character:FindFirstChild("Torso"))
			if root and zone:Contains(root.Position) then list[#list + 1] = player end
		end
		return list
	end
	function zone:Destroy() going = false end
	-- It looks four times a second, once somebody listens.
	for _, name in ipairs({"PlayerEntered", "PlayerLeft"}) do
		local signal = zone[name]
		local connect = signal.Connect
		function signal:Connect(f)
			if not going then
				going = true
				spawn(function()
					local rounds = 0
					while going and where:IsDescendantOf(game) do
						rounds = rounds + 1
						if rounds % 20 == 0 then look() end
						local now = {}
						for _, player in ipairs(zone:GetPlayers()) do
							now[player] = true
							if not inside[player] then
								inside[player] = true
								zone.PlayerEntered:Fire(player)
							end
						end
						for player in pairs(inside) do
							if not now[player] then
								inside[player] = nil
								zone.PlayerLeft:Fire(player)
							end
						end
						wait(0.25)
					end
					going = false
				end)
			end
			return connect(signal, f)
		end
		signal.connect = signal.Connect
	end
	return zone
end}

-- Plays a sound once and takes it away again.
method("PlaySound", function(id, options)
	options = options or {}
	local sound = Instance.new("Sound")
	sound.SoundId = type(id) == "number" and "rbxassetid://" .. id or tostring(id)
	sound.Volume = options.Volume or 0.5
	if options.Speed then sound.PlaybackSpeed = options.Speed end
	if options.MaxDistance then sound.MaxDistance = options.MaxDistance end
	if options.SoundGroup then sound.SoundGroup = options.SoundGroup end
	sound.Looped = options.Looped == true
	sound.Parent = options.Parent or (isClient and playerGui) or workspace
	sound:Play()
	if not sound.Looped then
		sound.Ended:connect(function() sound:Destroy() end)
		-- (One that never loads never ends.)
		delay(30, function() if sound.Parent and not sound.IsLoaded then sound:Destroy() end end)
	end
	return sound
end)
method("FadeSound", function(sound, volume, seconds)
	if volume > 0 and not sound.IsPlaying then
		sound.Volume = 0
		sound:Play()
	end
	local tween = Special.Tween(sound, seconds or 1, {Volume = volume}, Enum.EasingStyle.Linear)
	if volume <= 0 then
		tween.Completed:connect(function(state) if state == Enum.PlaybackState.Completed then sound:Stop() end end)
	end
	return tween
end)

-- An interface object as big as what is in it (AutomaticSize). axis: "X", "Y"
-- or "XY"; a ScrollingFrame gets its CanvasSize. -> a function that ends it.
method("AutoSize", function(object, axis, padding)
	axis, padding = (typeof(axis) == "EnumItem" and axis.Name or axis or "Y"):upper(), padding or 0
	local connections, busy, waiting = {}, false, false
	local scrolls = object:IsA("ScrollingFrame")
	local function fit()
		if busy or not object.Parent then return end
		busy = true
		local w, h = 0, 0
		local layout = object:FindFirstChildOfClass("UIListLayout") or object:FindFirstChildOfClass("UIGridLayout") or object:FindFirstChildOfClass("UITableLayout")
		if layout then
			w, h = layout.AbsoluteContentSize.X, layout.AbsoluteContentSize.Y
			local pad = object:FindFirstChildOfClass("UIPadding")
			if pad then
				w = w + pad.PaddingLeft.Offset + pad.PaddingRight.Offset
				h = h + pad.PaddingTop.Offset + pad.PaddingBottom.Offset
			end
		else
			local corner = object.AbsolutePosition - (scrolls and object.CanvasPosition or Vector2.new())
			for _, child in ipairs(object:GetChildren()) do
				if child:IsA("GuiObject") and child.Visible then
					local far = child.AbsolutePosition + child.AbsoluteSize - corner
					w, h = math.max(w, far.X), math.max(h, far.Y)
				end
			end
			if object:IsA("TextLabel") or object:IsA("TextButton") or object:IsA("TextBox") then
				w, h = math.max(w, object.TextBounds.X), math.max(h, object.TextBounds.Y)
			end
		end
		w, h = math.ceil(w) + padding, math.ceil(h) + padding
		local property = scrolls and "CanvasSize" or "Size"
		local old = object[property]
		local new = UDim2.new(axis:find("X") and 0 or old.X.Scale, axis:find("X") and w or old.X.Offset, axis:find("Y") and 0 or old.Y.Scale, axis:find("Y") and h or old.Y.Offset)
		if new ~= old then object[property] = new end
		busy = false
	end
	-- (Sizes on the screen are only right a frame later.)
	local function later()
		if waiting then return end
		waiting = true
		spawn(function()
			RunService.Heartbeat:wait()
			waiting = false
			fit()
		end)
	end
	local function listen(event, f) connections[#connections + 1] = event:connect(f) end
	local WATCHED = {Position = true, Size = true, AbsoluteSize = true, Visible = true, Text = true, TextBounds = true, AbsoluteContentSize = true, TextSize = true}
	local function watch(child)
		if child.Name == "SpecialServiceLook" then return end
		if child:IsA("GuiObject") or child.ClassName:sub(1, 2) == "UI" then
			listen(child.Changed, function(property) if WATCHED[property] then later() end end)
		end
		later()
	end
	listen(object.ChildAdded, watch)
	listen(object.ChildRemoved, later)
	listen(object.Changed, function(property) if property == "Text" or property == "TextBounds" or property == "TextSize" then later() end end)
	for _, child in ipairs(object:GetChildren()) do watch(child) end
	fit()
	return function() for _, connection in ipairs(connections) do connection:disconnect() end end
end)

-- Walks a character to a place or a part, around walls. -> true when it got
-- there, or false and why. A newer walk of the same character ends this one.
local walks = setmetatable({}, {__mode = "k"})
method("WalkTo", function(character, goal, options)
	options = options or {}
	local humanoid = character:IsA("Humanoid") and character or character:FindFirstChildOfClass("Humanoid")
	if not humanoid then error("WalkTo needs a character with a Humanoid", 2) end
	local walk = {}
	walks[humanoid] = walk
	local reach, ends = options.Distance or 4, tick() + (options.Timeout or 60)
	local function root()
		local model = humanoid.Parent
		return model and (model:FindFirstChild("HumanoidRootPart") or model:FindFirstChild("Torso"))
	end
	local function target() return typeof(goal) == "Vector3" and goal or goal.Position end
	local function near(place, distance)
		local d = root().Position - place
		return Vector3.new(d.X, 0, d.Z).magnitude <= distance and math.abs(d.Y) < 8
	end
	local function over()
		if walks[humanoid] ~= walk then return "another walk began" end
		if not root() or humanoid.Health <= 0 then return "the character is dead or gone" end
		if typeof(goal) == "Instance" and not goal:IsDescendantOf(workspace) then return "the goal is gone" end
		if tick() > ends then return "it took too long" end
		return nil
	end
	local failed = 0
	while true do
		local why = over()
		if why then return false, why end
		local place = target()
		if near(place, reach) then return true end
		local path = helpers.CreatePath(game:GetService("PathfindingService"), {})
		path:ComputeAsync(root().Position, place)
		why = over()
		if why then return false, why end
		local points = path:GetWaypoints()
		if path.Status ~= Enum.PathStatus.Success or #points == 0 then
			-- (Too near for a path, or none: straight on, as far as that goes.)
			failed = failed + 1
			if failed > 3 then return false, "there is no way" end
			points = {{Position = place, Action = "Walk"}}
		end
		local stuck = false
		for i = 1, #points do
			local point = points[i]
			if point.Action == "Jump" then humanoid.Jump = true end
			local since, last, moved = tick(), root().Position, tick()
			humanoid:MoveTo(point.Position)
			while not near(point.Position, i == #points and math.min(reach, 3) or 2.5) do
				wait()
				why = over()
				if why then return false, why end
				local here = root().Position
				if (here - last).magnitude > 0.5 then last, moved = here, tick() end
				if tick() - moved > 0.6 and tick() - since < 1.5 then humanoid.Jump = true end
				if tick() - moved > 1.5 or tick() - since > 8 then stuck = true break end
				if tick() - since > 3 then since = tick() humanoid:MoveTo(point.Position) end
			end
			if stuck then break end
			failed = 0
			-- The goal has moved: a new way.
			if (target() - place).magnitude > 5 then break end
			if near(place, reach) then break end
		end
		if stuck then
			failed = failed + 1
			if failed > 4 then return false, "it got stuck" end
		end
	end
end)
method("StopWalking", function(character)
	local humanoid = character:IsA("Humanoid") and character or character:FindFirstChildOfClass("Humanoid")
	if not humanoid then return end
	walks[humanoid] = nil
	local root = humanoid.Parent and humanoid.Parent:FindFirstChild("HumanoidRootPart")
	if root then humanoid:MoveTo(root.Position) end
end)
