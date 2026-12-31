-- == UICorner, UIStroke, UIGradient ==
--
-- 2017 draws rectangles of one color. What these three make of an interface
-- object is drawn by small frames and quarters of a disc in a Folder inside it
-- (a layout leaves a Folder alone, and what is in it is placed as if it was
-- not there), while the object's own background is hidden.

local DISC = "rbxasset://textures/ui/Disk.png" -- white, 256 x 256
local TEXT = {"Text", "TextColor3", "Font", "TextSize", "TextScaled", "TextWrapped", "TextXAlignment", "TextYAlignment", "TextStrokeColor3", "TextStrokeTransparency"}
local IMAGE = {"Image", "ImageColor3", "ImageRectOffset", "ImageRectSize", "ScaleType", "SliceCenter", "TileSize"}
local MOST_SLICES = 24
local HIDDEN = 1 + 1 / 1024 -- not 1: 2017 says nothing when a game sets what is there already

-- Reuses its pieces from one drawing to the next.
local function painter(parent, zindex)
	local paint = {frames = {}, discs = {}}
	local used
	function paint.start() used = {frames = 0, discs = 0} end
	local function piece(kind, class)
		used[kind] = used[kind] + 1
		local object = paint[kind][used[kind]]
		if not object then
			object = Instance.new(class)
			object.Name = kind
			object.BorderSizePixel = 0
			if kind == "discs" then
				object.BackgroundTransparency = 1
				object.Image = DISC
			end
			object.Parent = parent
			paint[kind][used[kind]] = object
		end
		object.ZIndex = zindex()
		object.Visible = true
		return object
	end
	function paint.box(x, y, w, h, color, transparency)
		if w <= 0 or h <= 0 or transparency >= 1 then return end
		local object = piece("frames", "Frame")
		object.Position, object.Size = UDim2.new(0, x, 0, y), UDim2.new(0, w, 0, h)
		object.BackgroundColor3, object.BackgroundTransparency = color, transparency
	end
	-- Part of a disc: from (u, v) on, (du, dv) large, in halves of its width.
	function paint.disc(x, y, w, h, u, v, du, dv, color, transparency)
		if w <= 0 or h <= 0 or transparency >= 1 then return end
		local object = piece("discs", "ImageLabel")
		object.Position, object.Size = UDim2.new(0, x, 0, y), UDim2.new(0, w, 0, h)
		object.ImageRectOffset, object.ImageRectSize = Vector2.new(1 + u * 127, 1 + v * 127), Vector2.new(du * 127, dv * 127)
		object.ImageColor3, object.ImageTransparency = color, transparency
	end
	function paint.stop()
		for kind, count in pairs(used) do
			for i = count + 1, #paint[kind] do paint[kind][i].Visible = false end
		end
	end
	return paint
end

-- A box with round corners. shade: nil, or function(share) -> color, transparency
-- from its start to its end; side: 0 to the right, 1 down, 2 to the left, 3 up.
local function roundBox(paint, x, y, w, h, radius, color, transparency, shade, side)
	if not shade then
		local r = radius
		paint.disc(x, y, r, r, 0, 0, 1, 1, color, transparency)
		paint.disc(x + w - r, y, r, r, 1, 0, 1, 1, color, transparency)
		paint.disc(x, y + h - r, r, r, 0, 1, 1, 1, color, transparency)
		paint.disc(x + w - r, y + h - r, r, r, 1, 1, 1, 1, color, transparency)
		paint.box(x + r, y, w - 2 * r, r, color, transparency)
		paint.box(x, y + r, w, h - 2 * r, color, transparency)
		paint.box(x + r, y + h - r, w - 2 * r, r, color, transparency)
		return
	end
	local down = side % 2 == 1
	local long, wide = down and h or w, down and w or h
	-- Slices end where the round parts do.
	local edges = {}
	local function cut(from, to, count)
		for i = 0, count - 1 do edges[#edges + 1] = math.floor(from + (to - from) * i / count + 0.5) end
	end
	local most = math.max(1, math.min(MOST_SLICES, math.floor(long / 3)))
	local round = radius > 0 and math.max(1, math.floor(most * radius / long + 0.5)) or 0
	if round > 0 then cut(0, radius, round) end
	if long > 2 * radius then cut(radius, long - radius, math.max(1, most - 2 * round)) end
	if round > 0 then cut(long - radius, long, round) end
	edges[#edges + 1] = long
	for i = 1, #edges - 1 do
		local a, b = edges[i], edges[i + 1]
		if b > a then
			local share = (a + b) / 2 / long
			local tint, clear = shade(side >= 2 and 1 - share or share)
			local function box(across, size)
				if down then paint.box(x + across, y + a, size, b - a, tint, clear) else paint.box(x + a, y + across, b - a, size, tint, clear) end
			end
			local half = a < radius and 0 or b > long - radius and 1 or nil
			if half then
				local u = half == 0 and a / radius or 1 + (a - (long - radius)) / radius
				local du = (b - a) / radius
				for across = 0, 1 do
					local at = across == 0 and 0 or wide - radius
					if down then paint.disc(x + at, y + a, radius, b - a, across, u, 1, du, tint, clear)
					else paint.disc(x + a, y + at, b - a, radius, u, across, du, 1, tint, clear) end
				end
				box(radius, wide - 2 * radius)
			else
				box(0, wide)
			end
		end
	end
end

-- What UICorner, UIStroke and UIGradient make of one object, drawn together.
local looks = {}
local function lookOf(object)
	local look = looks[object]
	if look then return look end
	look = {of = {}, own = {}, dark = 1, connections = {}}
	looks[object] = look
	local written = object:IsA("TextLabel") or object:IsA("TextButton") or object:IsA("TextBox")
	local picture = object:IsA("ImageLabel") or object:IsA("ImageButton")
	local busy, focused = false, false
	local holder, folders, stroke, fill, text, image

	-- What stands in for a property of the object: "own" keeps what the game set.
	-- The look folder keeps it too: a clone made by the game has the folder, and
	-- the stand-ins instead of its own values.
	local function keep(property)
		if not holder then return end
		local value, kept = look.own[property], holder:FindFirstChild(property)
		if value == nil then
			if kept then kept:Destroy() end
			return
		end
		if not kept then
			kept = Instance.new(type(value) == "number" and "NumberValue" or "Color3Value")
			kept.Name = property
			kept.Parent = holder
		end
		if kept.Value ~= value then kept.Value = value end
	end
	local function lend(property, value)
		if look.own[property] == nil then
			look.own[property] = object[property]
			keep(property)
		end
		if object[property] ~= value then object[property] = value end
	end
	local function giveBack(...)
		for _, property in ipairs({...}) do
			if look.own[property] ~= nil then
				object[property] = look.own[property]
				look.own[property] = nil
				keep(property)
			end
		end
	end
	local function own(property)
		if look.own[property] ~= nil then return look.own[property] end
		return object[property]
	end

	-- The pieces hang in a folder in front of all other children, which is
	-- behind them on the screen. A place's servers get it with that folder in it
	-- already (lib/scriptmodes.js), and clones have it too.
	local function open()
		holder = object:FindFirstChild("SpecialServiceLook")
		if holder then
			for _, kept in ipairs(holder:GetChildren()) do
				if not kept:IsA("Folder") then
					-- (What the game has set on the clone since then counts.)
					local now = object[kept.Name]
					local lent = now == HIDDEN or kept.Name == "BorderSizePixel" and now == 0 or kept.Name:find("^TextStroke")
					if lent and look.own[kept.Name] == nil then look.own[kept.Name] = kept.Value end
				else
					kept:Destroy()
				end
			end
			for property in pairs(look.own) do keep(property) end
		else
			local before, scripts = {}, false
			for _, child in ipairs(object:GetChildren()) do
				if child:IsA("GuiObject") or child:IsA("Folder") then
					before[#before + 1] = child
					scripts = scripts or child:IsA("GuiObject") and child:FindFirstChildWhichIsA("LuaSourceContainer", true) ~= nil
				end
			end
			-- Scripts start in the very moment their object moves, and must not
			-- find themselves elsewhere: those have to be running first.
			if scripts and not look.waited then
				if look.waited == nil then
					look.waited = false
					delay(0.5, function()
						look.waited = true
						if next(look.of) then look.draw() end
					end)
				end
				return false
			end
			holder = Instance.new("Folder")
			holder.Name = "SpecialServiceLook"
			holder.Parent = object
			for _, child in ipairs(before) do
				child.Parent = holder
				child.Parent = object
			end
		end
		-- One behind the other: the line, the box, and the text or picture on it.
		folders = {}
		for i = 1, 3 do
			folders[i] = Instance.new("Folder")
			folders[i].Archivable = false
			folders[i].Parent = holder
		end
		local function level() return object.ZIndex end
		stroke, fill = painter(folders[1], level), painter(folders[2], level)
		return true
	end
	local function shut()
		if not folders then return end
		holder:ClearAllChildren()
		folders, stroke, fill, text, image = nil, nil, nil, nil, nil
		giveBack("BackgroundTransparency", "BorderSizePixel", "TextTransparency", "ImageTransparency")
	end
	local function overlay(class, name, list, hidden)
		local copy = Instance.new(class)
		copy.Name = name
		copy.BackgroundTransparency = 1
		copy.Size = UDim2.new(1, 0, 1, 0)
		copy.Parent = folders[3]
		return function()
			lend(hidden, HIDDEN)
			for _, property in ipairs(list) do
				local value = own(property)
				if copy[property] ~= value then copy[property] = value end
			end
			copy[hidden] = own(hidden)
			copy.ZIndex = object.ZIndex
			return copy
		end
	end

	local function drawNow()
		local corner, line, gradient = look.of.UICorner, look.of.UIStroke, look.of.UIGradient
		if line and not line.Enabled then line = nil end
		if gradient and not gradient.Enabled then gradient = nil end
		local onText = line and written and line.ApplyStrokeMode ~= "Border"
		if not onText then giveBack("TextStrokeColor3", "TextStrokeTransparency") end
		if not corner and not gradient then
			shut()
			if line and not onText then
				lend("BorderColor3", line.Color)
				lend("BorderSizePixel", line.Transparency < 1 and math.max(1, math.floor(line.Thickness + 0.5)) or 0)
			else
				giveBack("BorderColor3", "BorderSizePixel")
			end
			if onText then
				lend("TextStrokeColor3", line.Color)
				lend("TextStrokeTransparency", line.Transparency)
			end
			return
		end
		if not folders and not open() then return end
		giveBack("BorderColor3")
		lend("BackgroundTransparency", HIDDEN)
		lend("BorderSizePixel", 0)
		local size = object.AbsoluteSize
		local w, h = math.floor(size.X + 0.5), math.floor(size.Y + 0.5)
		local least = math.min(w, h)
		local round = corner and corner.CornerRadius
		local radius = round and math.max(0, math.min(math.floor(least / 2), math.floor(round.Scale * least + round.Offset + 0.5))) or 0
		local color, clear = object.BackgroundColor3, own("BackgroundTransparency")
		if look.dark ~= 1 then color = Color3.new(color.r * look.dark, color.g * look.dark, color.b * look.dark) end
		stroke.start()
		if line and not onText then
			local t = math.max(1, math.floor(line.Thickness + 0.5))
			roundBox(stroke, -t, -t, w + 2 * t, h + 2 * t, radius > 0 and radius + t or 0, line.Color, line.Transparency)
		end
		stroke.stop()
		local shade
		if gradient then
			local turn = math.floor(gradient.Rotation / 90 + 0.5) % 4
			local offset = turn % 2 == 0 and gradient.Offset.X or gradient.Offset.Y
			if turn >= 2 then offset = -offset end
			shade = function(share)
				share = math.max(0, math.min(1, share - offset))
				local tint = along(gradient.Color, share)
				return Color3.new(color.r * tint.r, color.g * tint.g, color.b * tint.b), 1 - (1 - clear) * (1 - along(gradient.Transparency, share))
			end
		end
		fill.start()
		roundBox(fill, 0, 0, w, h, radius, color, clear, shade, gradient and math.floor(gradient.Rotation / 90 + 0.5) % 4 or 0)
		fill.stop()
		if picture then
			image = image or overlay("ImageLabel", "Image", IMAGE, "ImageTransparency")
			image()
		elseif written then
			text = text or overlay("TextLabel", "Text", TEXT, "TextTransparency")
			local copy = text()
			if focused then copy.Text = object.Text .. "|" end
			if onText then copy.TextStrokeColor3, copy.TextStrokeTransparency = line.Color, line.Transparency end
		end
	end
	function look.draw()
		if busy then return end
		busy = true
		local ok, problem = pcall(drawNow)
		busy = false
		if not ok then warn("SpecialService: " .. tostring(problem)) end
	end

	local function listen(event, f) look.connections[#look.connections + 1] = event:connect(f) end
	listen(object.Changed, function(property)
		if busy or property == "AbsolutePosition" or property == "Position" or property == "Parent" or property == "Name" then return end
		-- The game set one of the properties that are lent.
		if look.own[property] ~= nil then
			look.own[property] = object[property]
			keep(property)
		end
		look.draw()
	end)
	if object:IsA("GuiButton") then
		local function shadeTo(dark)
			return function()
				look.dark = object.AutoButtonColor and dark or 1
				if folders then look.draw() end
			end
		end
		listen(object.MouseEnter, shadeTo(0.8))
		listen(object.MouseLeave, shadeTo(1))
		listen(object.MouseButton1Down, shadeTo(0.65))
		listen(object.MouseButton1Up, shadeTo(0.8))
	elseif object:IsA("TextBox") then
		listen(object.Focused, function() focused = true look.draw() end)
		listen(object.FocusLost, function() focused = false look.draw() end)
	end
	function look.close()
		look.of = {}
		busy = true
		pcall(shut)
		pcall(giveBack, "BorderColor3", "BorderSizePixel", "TextStrokeColor3", "TextStrokeTransparency")
		for _, connection in ipairs(look.connections) do connection:disconnect() end
		looks[object] = nil
	end
	return look
end

local function decoration(class)
	behaviours[class] = {client = function(o)
		local look
		local part = {}
		local function leave()
			if not look then return end
			look.of[class] = nil
			if next(look.of) == nil then look.close() else look.draw() end
			look = nil
		end
		function part.update(values)
			local object = o.Parent
			if look and looks[object] ~= look then leave() end
			if not object or not object:IsA("GuiObject") then return end
			look = lookOf(object)
			look.of[class] = values
			look.draw()
		end
		part.remove = leave
		-- (At once: before the scripts of a new ScreenGui start.)
		part.update(valuesOf(o, parse(o.Value)))
		return part
	end}
end
decoration("UICorner")
decoration("UIStroke")
decoration("UIGradient")
