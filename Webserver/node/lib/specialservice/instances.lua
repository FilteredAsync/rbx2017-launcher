local huge = math.huge

-- The part an instance is about: the part itself, an attachment's, a model's.
local function partOf(object)
	if not object then return nil end
	if object:IsA("BasePart") then return object end
	if object:IsA("Attachment") then return partOf(object.Parent) end
	if object:IsA("Model") then return object.PrimaryPart or object:FindFirstChildWhichIsA("BasePart", true) end
	return nil
end

local function placeOf(attachment)
	local part = attachment and partOf(attachment)
	return part and part.CFrame * attachment.CFrame
end

-- What is drawn on this player's screen hangs in one ScreenGui.
local screen
local function drawing(class, name)
	if not screen or not screen.Parent then
		screen = Instance.new("ScreenGui")
		screen.Name = "SpecialService"
		screen.ResetOnSpawn = false
		screen.Parent = Players.LocalPlayer:WaitForChild("PlayerGui")
	end
	local object = Instance.new(class)
	object.Name = name
	return object
end

-- == Movement ==

local function moverClass(property, limit, body, set)
	return {
		properties = {Attachment0 = {}, [property] = Vector3.new(), [limit] = huge, RelativeTo = "World", Enabled = true},
		both = function()
			local object, values = Instance.new(body), nil
			object.Name = "SpecialService" .. property
			object.P = 5000
			local part = {}
			function part.update(now)
				values = now
				local target = values.Enabled and partOf(values.Attachment0) or nil
				if target then part.step() end
				object.Parent = target
			end
			function part.step()
				if not values or not values.Attachment0 or not values.Enabled then return end
				local way, force = values[property], values[limit]
				local place = values.RelativeTo == "Attachment0" and placeOf(values.Attachment0)
				if place then way = place:vectorToWorldSpace(way) end
				set(object, way, Vector3.new(force, force, force))
			end
			function part.remove() object:Destroy() end
			return part
		end,
	}
end

classes.LinearVelocity = moverClass("VectorVelocity", "MaxForce", "BodyVelocity", function(object, way, force)
	if object.Velocity ~= way then object.Velocity = way end
	if object.MaxForce ~= force then object.MaxForce = force end
end)
classes.AngularVelocity = moverClass("AngularVelocity", "MaxTorque", "BodyAngularVelocity", function(object, way, force)
	if object.AngularVelocity ~= way then object.AngularVelocity = way end
	if object.MaxTorque ~= force then object.MaxTorque = force end
end)

classes.RigidConstraint = {
	properties = {Attachment0 = {}, Attachment1 = {}, Enabled = true},
	both = function(_, real)
		local weld
		local part = {}
		function part.update(values)
			if weld then weld:Destroy() weld = nil end
			local a, b = partOf(values.Attachment0), partOf(values.Attachment1)
			if not (values.Enabled and a and b) then return end
			local c0, c1 = values.Attachment0.CFrame, values.Attachment1.CFrame
			-- 2017 only pulls the parts together once one of them moves.
			if not b.Anchored then b.CFrame = a.CFrame * c0 * c1:inverse()
			elseif not a.Anchored then a.CFrame = b.CFrame * c1 * c0:inverse() end
			weld = Instance.new("Weld")
			weld.Name = "SpecialServiceWeld"
			weld.Part0, weld.Part1 = a, b
			weld.C0, weld.C1 = c0, c1
			weld.Parent = a
		end
		function part.remove() if weld then weld:Destroy() end end
		return part
	end,
}

-- == Highlight ==

local MOST_PARTS = 200
classes.Highlight = {
	properties = {
		Adornee = {}, Enabled = true, DepthMode = "AlwaysOnTop",
		FillColor = Color3.new(1, 0, 0), FillTransparency = 0.5, OutlineColor = Color3.new(1, 1, 1), OutlineTransparency = 0,
	},
	client = function(_, real)
		local values, boxes, last = nil, {}, 0
		local part = {}
		local function drop(target)
			boxes[target].fill:Destroy()
			boxes[target].outline:Destroy()
			boxes[target] = nil
		end
		local function draw()
			local wanted = {}
			local object = values.Enabled and (values.Adornee or real.Parent)
			if object then
				local count = 0
				local function take(target)
					if count >= MOST_PARTS or not target:IsA("BasePart") or target.Transparency >= 1 then return end
					count = count + 1
					wanted[target] = true
				end
				take(object)
				for _, target in ipairs(helpers.GetDescendants(object)) do take(target) end
			end
			for target in pairs(boxes) do if not wanted[target] then drop(target) end end
			for target in pairs(wanted) do
				local box = boxes[target]
				if not box then
					box = {fill = drawing("BoxHandleAdornment", "Fill"), outline = drawing("SelectionBox", "Outline")}
					box.fill.Adornee, box.outline.Adornee = target, target
					box.fill.Parent, box.outline.Parent = screen, screen
					boxes[target] = box
				end
				local size = target.Size + Vector3.new(0.04, 0.04, 0.04)
				if box.fill.Size ~= size then box.fill.Size = size end
				box.fill.Color3, box.fill.Transparency = values.FillColor, values.FillTransparency
				box.fill.AlwaysOnTop = values.DepthMode ~= "Occluded"
				box.fill.ZIndex = 1
				box.outline.Color3, box.outline.Transparency = values.OutlineColor, values.OutlineTransparency
				box.outline.LineThickness = 0.04
			end
		end
		function part.update(now)
			values = now
			draw()
		end
		function part.step() -- parts that came or went
			if values and tick() - last > 0.5 then
				last = tick()
				draw()
			end
		end
		function part.remove() for target in pairs(boxes) do drop(target) end end
		return part
	end,
}

-- == Beam ==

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

classes.Beam = {
	properties = {
		Attachment0 = {}, Attachment1 = {}, Enabled = true, FaceCamera = false, Segments = 10, CurveSize0 = 0, CurveSize1 = 0,
		Width0 = 1, Width1 = 1, Color = ColorSequence.new(Color3.new(1, 1, 1)), Transparency = NumberSequence.new(0.5),
		LightEmission = 0, LightInfluence = 0, Texture = "", TextureLength = 1, TextureSpeed = 0, ZOffset = 0,
	},
	client = function()
		local values, pieces, from, to, eye = nil, {}, nil, nil, nil
		local part = {}
		local function clear()
			for _, piece in ipairs(pieces) do piece:Destroy() end
			pieces, from, to = {}, nil, nil
		end
		function part.update(now)
			clear()
			values = now
		end
		function part.draw()
			local a = values and values.Enabled and placeOf(values.Attachment0)
			local b = a and placeOf(values.Attachment1)
			if not b then
				if #pieces > 0 then clear() end
				return
			end
			local camera = workspace.CurrentCamera.CoordinateFrame.p
			if a == from and b == to and (not values.FaceCamera or camera == eye) then return end
			from, to, eye = a, b, camera
			local count = math.max(1, math.min(30, math.floor(values.Segments)))
			-- A cubic curve that leaves along each attachment's X axis.
			local p0, p3 = a.p, b.p
			local p1, p2 = p0 + a.rightVector * values.CurveSize0, p3 - b.rightVector * values.CurveSize1
			local function point(t)
				local s = 1 - t
				return p0 * (s * s * s) + p1 * (3 * s * s * t) + p2 * (3 * s * t * t) + p3 * (t * t * t)
			end
			local before = p0
			for i = 1, count do
				local piece = pieces[i]
				if not piece then
					piece = drawing("BoxHandleAdornment", "Beam")
					piece.Adornee = workspace.Terrain
					piece.ZIndex = 0
					piece.Color3 = along(values.Color, (i - 0.5) / count)
					piece.Transparency = along(values.Transparency, (i - 0.5) / count)
					piece.Parent = screen
					pieces[i] = piece
				end
				local here = point(i / count)
				local length = (here - before).magnitude
				if length > 0.001 then
					local middle, way = (before + here) / 2, (here - before).unit
					local up = values.FaceCamera and (camera - middle) or a.upVector
					local side = way:Cross(up)
					side = side.magnitude > 0.001 and side.unit or way:Cross(Vector3.new(1, 0, 0)).unit
					local top = side:Cross(way).unit
					local width = values.Width0 + (values.Width1 - values.Width0) * (i - 0.5) / count
					piece.CFrame = CFrame.new(middle.X, middle.Y, middle.Z, side.X, top.X, -way.X, side.Y, top.Y, -way.Y, side.Z, top.Z, -way.Z)
					piece.Size = Vector3.new(width, 0.05, length + 0.02)
				end
				before = here
			end
		end
		part.remove = clear
		return part
	end,
}

-- == Atmosphere: 2017 has fog ==

classes.Atmosphere = {
	properties = {
		Density = 0.395, Offset = 0, Color = Color3.new(0.78, 0.78, 0.78), Decay = Color3.new(0.42, 0.44, 0.49), Glare = 0, Haze = 0,
	},
	client = function()
		local Lighting = game:GetService("Lighting")
		local before = {Lighting.FogStart, Lighting.FogEnd, Lighting.FogColor}
		local part = {}
		function part.update(values)
			local density = math.max(0, math.min(1, values.Density))
			Lighting.FogColor = values.Color
			Lighting.FogStart = 0
			Lighting.FogEnd = density <= 0 and 100000 or 250 + 12000 * (1 - density) ^ 4 / (1 + values.Haze * 0.3)
		end
		function part.remove() Lighting.FogStart, Lighting.FogEnd, Lighting.FogColor = before[1], before[2], before[3] end
		return part
	end,
}

-- == Interface: rounded corners, strokes, gradients ==

local DISC = "rbxasset://textures/ui/Disk.png" -- white, 256 x 256
local TEXT = {"Text", "TextColor3", "Font", "TextSize", "TextScaled", "TextWrapped", "TextXAlignment", "TextYAlignment", "TextStrokeColor3", "TextStrokeTransparency"}

-- A filled box with round corners: four quarters of a disc and three frames.
local function roundBox(parent)
	local box = {pieces = {}}
	for i = 1, 7 do
		local piece = Instance.new(i <= 4 and "ImageLabel" or "Frame")
		piece.Name = "Corner"
		piece.BorderSizePixel = 0
		if i <= 4 then
			piece.BackgroundTransparency = 1
			piece.Image = DISC
			piece.ImageRectSize = Vector2.new(127, 127)
			piece.ImageRectOffset = Vector2.new(i % 2 == 0 and 128 or 0, i > 2 and 128 or 1)
		end
		piece.Parent = parent
		box.pieces[i] = piece
	end
	-- radius in pixels; out: how far it goes beyond the parent (a stroke).
	function box.set(radius, out, color, transparency, zindex)
		local p = box.pieces
		local r = UDim2.new(0, radius, 0, radius)
		p[1].Size, p[2].Size, p[3].Size, p[4].Size = r, r, r, r
		p[1].Position = UDim2.new(0, -out, 0, -out)
		p[2].Position = UDim2.new(1, out - radius, 0, -out)
		p[3].Position = UDim2.new(0, -out, 1, out - radius)
		p[4].Position = UDim2.new(1, out - radius, 1, out - radius)
		p[5].Position, p[5].Size = UDim2.new(0, radius - out, 0, -out), UDim2.new(1, 2 * (out - radius), 0, radius)
		p[6].Position, p[6].Size = UDim2.new(0, -out, 0, radius - out), UDim2.new(1, 2 * out, 1, 2 * (out - radius))
		p[7].Position, p[7].Size = UDim2.new(0, radius - out, 1, out - radius), UDim2.new(1, 2 * (out - radius), 0, radius)
		for i, piece in ipairs(p) do
			if i <= 4 then
				piece.ImageColor3, piece.ImageTransparency = color, transparency
			else
				piece.BackgroundColor3, piece.BackgroundTransparency = color, transparency
			end
			piece.ZIndex = zindex
			piece.Visible = transparency < 1 and (i > 4 or radius > 0)
		end
	end
	return box
end

local function middle(sequence) return along(sequence, 0.5) end

-- What UICorner, UIStroke and UIGradient make of one interface object, drawn
-- together: which of them it has decides how.
local looks = {}
local function lookOf(object)
	local look = looks[object]
	if look then return look end
	look = {of = {}, wanted = {}, busy = false}
	looks[object] = look
	local written = object:IsA("TextLabel") or object:IsA("TextButton") or object:IsA("TextBox")
	local holder, box, stroke, text

	-- What a stroke changes on the object itself, as it was before.
	local plain = {}
	local function lend(property, value)
		if plain[property] == nil then plain[property] = object[property] end
		if object[property] ~= value then object[property] = value end
	end
	local function giveBack(...)
		for _, property in ipairs({...}) do
			if plain[property] ~= nil then
				object[property] = plain[property]
				plain[property] = nil
			end
		end
	end

	-- Its own background and text are hidden while the drawing stands in for
	-- them; what the game sets on them goes to the drawing.
	local function hide(property)
		if look.wanted[property] == nil or object[property] ~= 1 then
			look.wanted[property] = object[property]
			object[property] = 1
		end
	end
	local function show(property)
		if look.wanted[property] ~= nil then
			object[property] = look.wanted[property]
			look.wanted[property] = nil
		end
	end

	function look.draw()
		if look.busy then return end
		look.busy = true
		local corner, line, gradient = look.of.UICorner, look.of.UIStroke, look.of.UIGradient
		if line and not line.Enabled then line = nil end
		if gradient and not gradient.Enabled then gradient = nil end
		if look.color == nil then look.color = object.BackgroundColor3 end
		if gradient then
			local tint = middle(gradient.Color)
			local base = look.color
			local mixed = Color3.new(base.r * tint.r, base.g * tint.g, base.b * tint.b)
			look.mixed = mixed
			if object.BackgroundColor3 ~= mixed then object.BackgroundColor3 = mixed end
		elseif look.mixed then
			look.mixed = nil
			object.BackgroundColor3 = look.color
		end
		local onText = line and written and line.ApplyStrokeMode ~= "Border"
		if corner or not line or onText then giveBack("BorderColor3", "BorderSizePixel") end
		if corner or not onText then giveBack("TextStrokeColor3", "TextStrokeTransparency") end
		if corner then
			if not holder then
				holder = Instance.new("Frame")
				holder.Name = "SpecialServiceCorner"
				holder.BackgroundTransparency = 1
				holder.Size = UDim2.new(1, 0, 1, 0)
				stroke, box = roundBox(holder), roundBox(holder)
				look.border = object.BorderSizePixel
				object.BorderSizePixel = 0
				holder.Parent = object
				-- Behind what the object holds already.
				for _, child in ipairs(object:GetChildren()) do
					if child ~= holder and child:IsA("GuiObject") and not child:FindFirstChildWhichIsA("BaseScript", true) then
						child.Parent = nil
						child.Parent = object
					end
				end
			end
			hide("BackgroundTransparency")
			local size = object.AbsoluteSize
			local round = corner.CornerRadius
			local least = math.min(size.X, size.Y)
			local radius = math.max(0, math.min(least / 2, round.Scale * least + round.Offset))
			holder.ZIndex = object.ZIndex
			box.set(radius, 0, object.BackgroundColor3, look.wanted.BackgroundTransparency, object.ZIndex)
			if line and not onText then
				stroke.set(radius + line.Thickness, line.Thickness, line.Color, line.Transparency, object.ZIndex)
			else
				stroke.set(0, 0, object.BackgroundColor3, 1, object.ZIndex)
			end
			if written then
				if not text then
					text = Instance.new("TextLabel")
					text.Name = "Text"
					text.BackgroundTransparency = 1
					text.Size = UDim2.new(1, 0, 1, 0)
					text.Parent = holder
				end
				hide("TextTransparency")
				for _, property in ipairs(TEXT) do
					if text[property] ~= object[property] then text[property] = object[property] end
				end
				text.TextTransparency = look.wanted.TextTransparency
				text.ZIndex = object.ZIndex
			end
		elseif holder then
			holder:Destroy()
			holder, box, stroke, text = nil, nil, nil, nil
			object.BorderSizePixel = look.border
			show("BackgroundTransparency")
			if written then show("TextTransparency") end
		end
		if line and onText then
			if text then
				text.TextStrokeColor3, text.TextStrokeTransparency = line.Color, line.Transparency
			else
				lend("TextStrokeColor3", line.Color)
				lend("TextStrokeTransparency", line.Transparency)
			end
		elseif line and not corner then
			lend("BorderColor3", line.Color)
			lend("BorderSizePixel", line.Transparency < 1 and math.max(1, math.floor(line.Thickness + 0.5)) or 0)
		end
		look.busy = false
	end

	look.connection = object.Changed:connect(function(property)
		if look.busy then return end
		if property == "BackgroundColor3" and object.BackgroundColor3 ~= look.mixed then look.color = object.BackgroundColor3 end
		if property == "AbsolutePosition" or property == "Position" or property == "Parent" then return end
		look.draw()
	end)
	function look.close()
		look.connection:disconnect()
		looks[object] = nil
	end
	return look
end

local function decoration(class, properties, enums)
	classes[class] = {
		properties = properties, enums = enums,
		client = function(_, real)
			local look
			local part = {}
			local function leave()
				if not look then return end
				look.of[class] = nil
				pcall(look.draw)
				if next(look.of) == nil then look.close() end
				look = nil
			end
			function part.update(values)
				local object = real.Parent
				if look and looks[object] ~= look then leave() end
				if not object or not object:IsA("GuiObject") then return end
				look = lookOf(object)
				look.of[class] = values
				look.draw()
			end
			part.remove = leave
			return part
		end,
	}
end

decoration("UICorner", {CornerRadius = UDim.new(0, 8)})
decoration("UIStroke", {
	Color = Color3.new(0, 0, 0), Thickness = 1, Transparency = 0, Enabled = true, ApplyStrokeMode = "Contextual", LineJoinMode = "Round",
})
decoration("UIGradient", {
	Color = ColorSequence.new(Color3.new(1, 1, 1)), Transparency = NumberSequence.new(0), Rotation = 0, Offset = {}, Enabled = true,
})

-- == ProximityPrompt ==

classes.ProximityPrompt = {
	properties = {
		ActionText = "Interact", ObjectText = "", Enabled = true, HoldDuration = 0, MaxActivationDistance = 10, RequiresLineOfSight = true,
		KeyboardKeyCode = Enum.KeyCode.E, GamepadKeyCode = Enum.KeyCode.ButtonX, ClickablePrompt = true, UIOffset = {}, Exclusivity = "OnePerButton", Style = "Default",
	},
	enums = {KeyboardKeyCode = "KeyCode", GamepadKeyCode = "KeyCode"},
	events = {
		Triggered = true, TriggerEnded = true, PromptButtonHoldBegan = true, PromptButtonHoldEnded = true, PromptShown = true, PromptHidden = true,
	},
}

local EVENTS = {Triggered = true, TriggerEnded = true, PromptButtonHoldBegan = true, PromptButtonHoldEnded = true}

-- Where a prompt is, and the part it hangs on.
local function promptPlace(real)
	local object = real.Parent
	local part = partOf(object)
	if not part then return nil end
	return object:IsA("Attachment") and (part.CFrame * object.CFrame).p or part.Position, part
end

local function rootOf(player)
	local character = player.Character
	local humanoid = character and character:FindFirstChildOfClass("Humanoid")
	if not humanoid or humanoid.Health <= 0 then return nil end
	return character:FindFirstChild("HumanoidRootPart") or character:FindFirstChild("Torso")
end

if isServer then
	-- A player says they used one: believed when they are near enough, and
	-- after they have held the key as long as it takes.
	local holding = setmetatable({}, {__mode = "k"})
	remote.OnServerEvent:connect(function(player, real, event)
		if type(event) ~= "string" or not EVENTS[event] or typeof(real) ~= "Instance" or not live[real] then return end
		local proxy = live[real].proxy
		if proxy.ClassName ~= "ProximityPrompt" then return end
		holding[player] = holding[player] or {}
		local mine = holding[player]
		if event == "Triggered" or event == "PromptButtonHoldBegan" then
			local root, place = rootOf(player), promptPlace(real)
			if not proxy.Enabled or not root or not place then return end
			if (root.Position - place).magnitude > proxy.MaxActivationDistance + 8 then return end
		end
		if event == "PromptButtonHoldBegan" then
			mine[real] = tick()
		elseif event == "Triggered" then
			local hold = proxy.HoldDuration
			if hold > 0 and (not mine[real] or tick() - mine[real] < hold * 0.9 - 0.25) then return end
			mine[real] = "done"
		elseif event == "TriggerEnded" then
			if mine[real] ~= "done" then return end
			mine[real] = nil
		end
		fire(proxy, event, player)
	end)
	Players.PlayerRemoving:connect(function(player) holding[player] = nil end)
end

if isClient and Players.LocalPlayer then
	local Input = game:GetService("UserInputService")
	local player = Players.LocalPlayer
	local shown = {}   -- the prompt a key has now: key -> {proxy, real, gui, ...}
	local lastLook = 0

	local function tell(entry, event)
		if not isServer or not EVENTS[event] then fire(entry.proxy, event, player) end
		if EVENTS[event] then
			remote = remote or script:WaitForChild("Remote")
			remote:FireServer(entry.real, event)
		end
	end

	local function letGo(entry)
		if not entry.since then return end
		entry.since = nil
		entry.bar.Size = UDim2.new(0, 0, 0, 4)
		if entry.values.HoldDuration > 0 then tell(entry, "PromptButtonHoldEnded") end
		if entry.used then
			entry.used = nil
			tell(entry, "TriggerEnded")
		end
	end
	local function use(entry)
		entry.used = true
		tell(entry, "Triggered")
	end
	local function press(entry)
		if entry.since then return end
		entry.since = tick()
		if entry.values.HoldDuration > 0 then tell(entry, "PromptButtonHoldBegan") else use(entry) end
	end

	local function label(parent, text, size, x, y, w, h, font)
		local object = Instance.new("TextLabel")
		object.BackgroundTransparency = 1
		object.TextColor3 = Color3.new(1, 1, 1)
		object.Font = font or Enum.Font.SourceSans
		object.TextSize = size
		object.Text = text
		object.TextXAlignment = Enum.TextXAlignment.Left
		object.Position, object.Size = UDim2.new(0, x, 0, y), UDim2.new(0, w, 0, h)
		object.Parent = parent
		return object
	end

	local KEYS = {ButtonX = "X", ButtonY = "Y", ButtonA = "A", ButtonB = "B", LeftControl = "Ctrl", LeftShift = "Shift", Return = "Enter"}
	local function open(entry)
		local values = entry.values
		local gui = drawing("BillboardGui", "Prompt")
		local TextService = game:GetService("TextService")
		local function wide(text, size) return TextService:GetTextSize(text, size, Enum.Font.SourceSansBold, Vector2.new(1000, 50)).X end
		local width = math.max(wide(values.ActionText, 20), wide(values.ObjectText, 16)) + 74
		gui.Adornee = entry.part
		gui.AlwaysOnTop = true
		gui.Active = true
		gui.Size = UDim2.new(0, width, 0, 56)
		local offset = values.UIOffset
		if offset then gui.SizeOffset = Vector2.new(offset.X / width, -offset.Y / 56) end
		local back = Instance.new("TextButton")
		back.Name = "Back"
		back.Text = ""
		back.AutoButtonColor = false
		back.BackgroundColor3 = Color3.new(0.1, 0.1, 0.1)
		back.BackgroundTransparency = 0.2
		back.BorderSizePixel = 0
		back.Size = UDim2.new(1, 0, 1, 0)
		back.Parent = gui
		local key = Instance.new("TextLabel")
		key.Name = "Key"
		key.BackgroundTransparency = 1
		key.BorderSizePixel = 0
		key.Position, key.Size = UDim2.new(0, 11, 0, 10), UDim2.new(0, 36, 0, 36)
		key.Font, key.TextSize, key.TextColor3 = Enum.Font.SourceSansBold, 22, Color3.new(1, 1, 1)
		local pad = Input.GamepadEnabled and Input:GetLastInputType().Name:sub(1, 7) == "Gamepad"
		local name = (pad and values.GamepadKeyCode or values.KeyboardKeyCode).Name
		key.Text = Input.TouchEnabled and not Input.KeyboardEnabled and "Tap" or KEYS[name] or name
		if #key.Text > 2 then key.TextSize = 15 end
		key.Parent = back
		for _, side in ipairs({{0, 0, 1, 0, 0, 2}, {0, 34, 1, 0, 0, 2}, {0, 0, 0, 2, 1, 0}, {34, 0, 0, 2, 1, 0}}) do
			local edge = Instance.new("Frame")
			edge.BorderSizePixel, edge.BackgroundColor3 = 0, Color3.new(1, 1, 1)
			edge.Position, edge.Size = UDim2.new(0, side[1], 0, side[2]), UDim2.new(side[3], side[4], side[5], side[6])
			edge.Parent = key
		end
		if values.ObjectText ~= "" then
			label(back, values.ObjectText, 16, 58, 8, width - 66, 16).TextTransparency = 0.3
			label(back, values.ActionText, 20, 58, 25, width - 66, 20, Enum.Font.SourceSansBold)
		else
			label(back, values.ActionText, 20, 58, 0, width - 66, 56, Enum.Font.SourceSansBold)
		end
		entry.bar = Instance.new("Frame")
		entry.bar.Name = "Bar"
		entry.bar.BorderSizePixel, entry.bar.BackgroundColor3 = 0, Color3.new(1, 1, 1)
		entry.bar.Position, entry.bar.Size = UDim2.new(0, 0, 1, -4), UDim2.new(0, 0, 0, 4)
		entry.bar.Parent = back
		if values.ClickablePrompt then
			back.MouseButton1Down:connect(function() press(entry) end)
			back.MouseButton1Up:connect(function() letGo(entry) end)
			back.MouseLeave:connect(function() letGo(entry) end)
		end
		entry.gui = gui
		gui.Parent = screen
		tell(entry, "PromptShown")
	end
	local function close(entry)
		letGo(entry)
		entry.gui:Destroy()
		tell(entry, "PromptHidden")
	end

	-- The nearest prompt of each key.
	local function look()
		local root = rootOf(player)
		local best = {}
		for real, entry in pairs(live) do
			if entry.proxy.ClassName == "ProximityPrompt" and root then
				local place, part = promptPlace(real)
				local far = place and (root.Position - place).magnitude
				if far and far <= entry.proxy.MaxActivationDistance and entry.proxy.Enabled then
					local values = read(entry.proxy)
					local clear = true
					if values.RequiresLineOfSight then
						local eye = workspace.CurrentCamera.CoordinateFrame.p
						local hit = workspace:FindPartOnRayWithIgnoreList(Ray.new(eye, (place - eye) * 0.98), {player.Character, part, real.Parent:IsA("Model") and real.Parent or part})
						clear = hit == nil or hit.Transparency >= 1
					end
					local key = values.Exclusivity == "AlwaysShow" and real or values.Exclusivity == "OneGlobally" and 0 or values.KeyboardKeyCode.Value
					if clear and (not best[key] or far < best[key].far) then best[key] = {far = far, real = real, proxy = entry.proxy, values = values, part = part, place = place} end
				end
			end
		end
		for key, entry in pairs(shown) do
			local now = best[key]
			local same = now and now.real == entry.real and entry.gui.Parent
			if same then
				for name, value in pairs(now.values) do if entry.values[name] ~= value then same = false break end end
			end
			if not same then
				shown[key] = nil
				close(entry)
			end
		end
		for key, entry in pairs(best) do
			if not shown[key] then
				shown[key] = entry
				open(entry)
			end
			local offset = entry.place - entry.part.Position
			if shown[key].gui.StudsOffsetWorldSpace ~= offset then shown[key].gui.StudsOffsetWorldSpace = offset end
		end
	end

	Input.InputBegan:connect(function(input, taken)
		if taken or Input:GetFocusedTextBox() then return end
		for _, entry in pairs(shown) do
			if input.KeyCode ~= Enum.KeyCode.Unknown and (input.KeyCode == entry.values.KeyboardKeyCode or input.KeyCode == entry.values.GamepadKeyCode) then press(entry) end
		end
	end)
	Input.InputEnded:connect(function(input)
		for _, entry in pairs(shown) do
			if input.KeyCode == entry.values.KeyboardKeyCode or input.KeyCode == entry.values.GamepadKeyCode then letGo(entry) end
		end
	end)
	RunService.RenderStepped:connect(function()
		if tick() - lastLook > 0.1 then
			lastLook = tick()
			local ok, problem = pcall(look)
			if not ok then warn("SpecialService: ProximityPrompt: " .. tostring(problem)) end
		end
		for _, entry in pairs(shown) do
			local hold = entry.values.HoldDuration
			if entry.since and hold > 0 and not entry.used then
				local share = math.min(1, (tick() - entry.since) / hold)
				entry.bar.Size = UDim2.new(share, 0, 0, 4)
				if share >= 1 then use(entry) end
			end
		end
	end)
end
