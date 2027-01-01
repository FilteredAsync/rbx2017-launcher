-- The window SpecialService of Radon's plugin (Radon.lua, which gives it what
-- it needs): makes newer instances and sets their properties, and has the
-- reference (Webserver/node/lib/specialservice/docs.js) with its examples.
-- 2017 has no windows of plugins beside the 3D view, so it lies on top of it.

local Selection = game:GetService("Selection")
local History = game:GetService("ChangeHistoryService")
local TextService = game:GetService("TextService")

local WIDTH, ROW = 400, 22
local BACK, WHITE, LINE, EDGE = Color3.fromRGB(240, 240, 240), Color3.new(1, 1, 1), Color3.fromRGB(215, 215, 215), Color3.fromRGB(150, 150, 150)
local TEXT, SOFT, LINK, BAD = Color3.fromRGB(25, 25, 25), Color3.fromRGB(115, 115, 115), Color3.fromRGB(0, 110, 190), Color3.fromRGB(190, 30, 20)
local MARKED = Color3.fromRGB(205, 232, 255)
local PLAIN, BOLD, CODE = Enum.Font.SourceSans, Enum.Font.SourceSansBold, Enum.Font.Code
local CENTER, RIGHT = Enum.TextXAlignment.Center, Enum.TextXAlignment.Right
local ORDER = {"ProximityPrompt", "Highlight", "Beam", "Atmosphere", "LinearVelocity", "AngularVelocity", "RigidConstraint", "UICorner", "UIStroke", "UIGradient"}
local KEYS = {"E", "F", "R", "G", "Q", "T", "X", "C", "V", "B", "Z", "Space", "Return", "LeftShift", "LeftControl", "One", "Two", "Three"}
local PADS = {"ButtonX", "ButtonY", "ButtonA", "ButtonB", "ButtonL1", "ButtonR1", "ButtonL2", "ButtonR2", "DPadUp", "DPadDown", "DPadLeft", "DPadRight"}

-- radon: {plugin, special = function() -> the module, docs = function() -> groups, toggle = function()}
return function(radon)
	local gui, frame, body, note, search, tabs
	local tab = "instances"
	local page = {text = ""} -- the reference: {text = what is searched for, item = the one that is open, id = its line}
	local special, groups
	local place, shownPage = nil, nil
	local draw
	local connections = {}
	local picking -- {objects, name}: the next thing selected becomes the value of this property

	local function make(class, parent, properties)
		local object = Instance.new(class)
		if object:IsA("GuiObject") then
			object.BorderSizePixel = 0
			object.BackgroundColor3 = WHITE
			if class ~= "Frame" and class ~= "ScrollingFrame" then
				object.BackgroundTransparency = 1
				object.Font, object.TextSize, object.TextColor3 = PLAIN, 16, TEXT
				object.TextXAlignment = Enum.TextXAlignment.Left
				object.Text = ""
			end
		end
		for name, value in pairs(properties or {}) do object[name] = value end
		object.Parent = parent
		return object
	end
	-- A width of 0 or less: up to so far from the right.
	local function put(object, x, y, width, height)
		object.Position = UDim2.new(0, x, 0, y)
		object.Size = UDim2.new(width <= 0 and 1 or 0, width <= 0 and width - x or width, 0, height)
		return object
	end
	local function label(parent, x, y, width, height, text, properties)
		local object = put(make("TextLabel", parent, properties), x, y, width, height)
		object.Text = text
		return object
	end
	local function button(parent, x, y, width, height, text, clicked, properties)
		local object = put(make("TextButton", parent, properties), x, y, width, height)
		object.AutoButtonColor, object.Text = false, text
		object.MouseButton1Click:connect(clicked)
		return object
	end
	local function boxed(parent, x, y, width, height, text, clicked)
		local object = button(parent, x, y, width, height, text, clicked, {BackgroundTransparency = 0, BorderSizePixel = 1, BorderColor3 = EDGE, TextXAlignment = CENTER})
		object.MouseEnter:connect(function() object.BackgroundColor3 = MARKED end)
		object.MouseLeave:connect(function() object.BackgroundColor3 = WHITE end)
		return object
	end
	-- A text with its line breaks for this width, and its height. (Here
	-- GetTextSize only knows single lines.)
	local function wrapped(text, size, font, width)
		local function wide(line) return TextService:GetTextSize(line, size, font, Vector2.new(10000, 100)).X end
		local lines = {}
		for line in (text .. "\n"):gmatch("(.-)\n") do
			if wide(line) <= width then
				lines[#lines + 1] = line
			else
				local further = font == CODE and line:match("^%s*") .. "    " or ""
				local now = nil
				for space, word in line:gmatch("(%s*)(%S+)") do
					if now and wide(now .. space .. word) > width then
						lines[#lines + 1] = now
						now = further .. word
					else
						now = (now or "") .. space .. word
					end
				end
				lines[#lines + 1] = now
			end
		end
		return table.concat(lines, "\n"), #lines * TextService:GetTextSize("A", size, font, Vector2.new(100, 100)).Y
	end

	local said = 0
	local function say(text, bad)
		if not note then return end
		said = said + 1
		local mine = said
		note.Text, note.TextColor3 = text, bad and BAD or SOFT
		delay(8, function() if said == mine and note then note.Text = "" end end)
	end
	local function plain(problem) return (tostring(problem):gsub("^.-:%d+: ", "")) end

	-- A list or a palette in front of everything, until the next click.
	local cover
	local function closePopup()
		if cover then cover:Destroy() end
		cover = nil
	end
	local function popup(anchor, width, height, canvas)
		closePopup()
		cover = make("TextButton", gui, {Size = UDim2.new(1, 0, 1, 0), AutoButtonColor = false})
		cover.MouseButton1Click:connect(closePopup)
		local from, size, screen = anchor.AbsolutePosition - gui.AbsolutePosition, anchor.AbsoluteSize, gui.AbsoluteSize
		local y = from.Y + size.Y
		if y + height > screen.Y then y = math.max(0, from.Y - height) end
		return make("ScrollingFrame", cover, {
			Position = UDim2.new(0, math.max(0, math.min(from.X, screen.X - width)), 0, y), Size = UDim2.new(0, width, 0, height),
			CanvasSize = UDim2.new(0, 0, 0, canvas or height), BorderSizePixel = 1, BorderColor3 = EDGE, ScrollBarThickness = 8, Active = true,
		})
	end
	local function choose(anchor, items, current, chosen)
		local list = popup(anchor, math.max(anchor.AbsoluteSize.X, 150), math.min(#items, 12) * ROW, #items * ROW)
		for i, item in ipairs(items) do
			local usual = item == current and MARKED or WHITE
			local row = button(list, 0, (i - 1) * ROW, 0, ROW, "  " .. item, function()
				closePopup()
				chosen(item)
			end, {BackgroundTransparency = 0, BackgroundColor3 = usual})
			row.MouseEnter:connect(function() row.BackgroundColor3 = MARKED end)
			row.MouseLeave:connect(function() row.BackgroundColor3 = usual end)
		end
	end
	local function palette(anchor, chosen)
		local box = popup(anchor, 12 * 18 + 1, 9 * 18 + 1)
		for y = 0, 8 do
			for x = 0, 11 do
				local color
				if y == 0 then color = Color3.new(x / 11, x / 11, x / 11)
				elseif y < 5 then color = Color3.fromHSV(x / 12, y / 5 + 0.2, 1)
				else color = Color3.fromHSV(x / 12, 1, 1 - (y - 4) * 0.19) end
				button(box, x * 18 + 1, y * 18 + 1, 17, 17, "", function()
					closePopup()
					chosen(color)
				end, {BackgroundTransparency = 0, BackgroundColor3 = color})
			end
		end
	end

	-- == Newer instances ==

	local function classOf(object)
		local class = object.ClassName == "StringValue" and object.Value:match("^Radon:(%w+)")
		return class and special.Kit.classes[class] and class or nil
	end
	local function fits(object, about)
		for class in about.into:gmatch("%w+") do
			if object:IsA(class) then return true end
		end
		return false
	end
	-- An attachment itself, or the one of a part, which gets one if it has none.
	local function attachmentOf(object)
		if object:IsA("Attachment") then return object end
		if not object:IsA("BasePart") then return nil end
		local found = object:FindFirstChildOfClass("Attachment")
		if not found then
			found = Instance.new("Attachment")
			found.Parent = object
		end
		return found
	end

	local function insert(class)
		local about = special.Kit.classes[class]
		local list = Selection:Get()
		if class == "Atmosphere" then list = {game:GetService("Lighting")} end
		if #list == 0 or not fits(list[1], about) then return say(about.pick, true) end
		local points = {}
		for _, name in ipairs(about.order) do
			if name:match("^Attachment%d$") then points[#points + 1] = name end
		end
		local made = {}
		if #points > 0 then
			-- What joins two things goes into the first of them.
			if #list < #points then return say(about.pick, true) end
			local ends = {}
			for i = 1, #points do
				if not fits(list[i], about) then return say(about.pick, true) end
				ends[i] = attachmentOf(list[i])
			end
			local object = special.Instance.new(class)
			for i, name in ipairs(points) do special.Kit.K[object][name] = ends[i] end
			object.Parent = ends[1].Parent
			made[1] = object
		else
			for _, object in ipairs(list) do
				if fits(object, about) then made[#made + 1] = special.Instance.new(class, object) end
			end
		end
		History:SetWaypoint("Insert " .. class)
		radon.inserted()
		Selection:Set(made)
	end

	local function numbersIn(text, count)
		local out = {}
		for n in text:gmatch("[^,%s]+") do
			local number = tonumber(n)
			if not number or number ~= number then return nil end
			out[#out + 1] = number
		end
		return (count == nil or #out == count) and #out > 0 and out or nil
	end
	local function short(n)
		if n == math.huge then return "inf" end
		return (("%.3f"):format(n):gsub("0+$", ""):gsub("%.$", ""))
	end
	local function rgb(color) return ("%d, %d, %d"):format(color.r * 255 + 0.5, color.g * 255 + 0.5, color.b * 255 + 0.5) end

	-- The kinds that are typed: how they are written, and read again.
	local typed = {
		string = {function(text) return text end, function(text) return text end},
		number = {short, function(text)
			if text:lower():match("^%s*inf%s*$") then return math.huge end
			local n = numbersIn(text, 1)
			return n and n[1]
		end},
		UDim = {function(u) return short(u.Scale) .. ", " .. short(u.Offset) end, function(text)
			local n = numbersIn(text, 2)
			return n and UDim.new(n[1], n[2])
		end},
		Vector2 = {function(v) return short(v.X) .. ", " .. short(v.Y) end, function(text)
			local n = numbersIn(text, 2)
			return n and Vector2.new(n[1], n[2])
		end},
		Vector3 = {function(v) return short(v.X) .. ", " .. short(v.Y) .. ", " .. short(v.Z) end, function(text)
			local n = numbersIn(text, 3)
			return n and Vector3.new(n[1], n[2], n[3])
		end},
		Color3 = {rgb, function(text)
			local n = numbersIn(text, 3)
			if not n then return nil end
			for i in ipairs(n) do n[i] = math.max(0, math.min(255, n[i])) end
			return Color3.fromRGB(n[1], n[2], n[3])
		end},
		-- (Spread evenly: "0, 1, 0" comes and goes.)
		NumberSequence = {function(sequence)
			local list = {}
			for i, point in ipairs(sequence.Keypoints) do list[i] = short(point.Value) end
			if #list == 2 and list[1] == list[2] then list[2] = nil end
			return table.concat(list, ", ")
		end, function(text)
			local n = numbersIn(text)
			if not n or #n > 20 then return nil end
			if #n == 1 then return NumberSequence.new(n[1]) end
			local count = #n
			for i, number in ipairs(n) do n[i] = NumberSequenceKeypoint.new((i - 1) / (count - 1), number) end
			return NumberSequence.new(n)
		end},
	}

	local function drawProperties(y, objects, class)
		local about = special.Kit.classes[class]
		local first = special.Kit.K[objects[1]]
		local function set(name, value)
			local ok, problem = pcall(function()
				for _, object in ipairs(objects) do special.Kit.K[object][name] = value end
			end)
			if ok then History:SetWaypoint("Change " .. name) else say(plain(problem), true) end
			draw()
		end
		local function field(cell, name, x, width, text, read)
			local box = put(make("TextBox", cell, {ClearTextOnFocus = false, ClipsDescendants = true}), x, 0, width, ROW - 1)
			box.Text = text
			box.FocusLost:connect(function()
				local now = box.Text
				if now == text then return end
				local value = read(now)
				if value == nil then
					say(("%s can't be \"%s\"."):format(name, now), true)
					box.Text = text
				else
					set(name, value)
				end
			end)
		end
		local function swatch(cell, x, color, chosen)
			local one
			one = button(cell, x, 4, 13, 13, "", function() palette(one, chosen) end, {BackgroundTransparency = 0, BackgroundColor3 = color, BorderSizePixel = 1, BorderColor3 = EDGE})
		end
		label(body, 8, y, 0, 26, class, {Font = BOLD, TextSize = 18})
		if #objects > 1 then label(body, 200, y, -8, 26, #objects .. " selected", {TextColor3 = SOFT, TextXAlignment = RIGHT}) end
		y = y + 26
		for _, name in ipairs(about.order) do
			local codec = about.kinds[name]
			local kind, value = codec[1], first[name]
			local row = put(make("Frame", body, {BackgroundColor3 = LINE}), 0, y, 0, ROW)
			label(put(make("Frame", row), 0, 0, 165, ROW - 1), 8, 0, 0, ROW - 1, name)
			local cell = put(make("Frame", row), 166, 0, 0, ROW - 1)
			y = y + ROW

			if kind == "bool" then
				local function flip() set(name, not value) end
				button(cell, 6, 4, 13, 13, value and "x" or "", flip, {BackgroundTransparency = 0, BorderSizePixel = 1, BorderColor3 = EDGE, Font = BOLD, TextXAlignment = CENTER})
				button(cell, 26, 0, 0, ROW - 1, tostring(value), flip)
			elseif kind == "ColorSequence" then
				-- A swatch for each colour; + adds one at the end, - takes it away.
				local colors = {}
				for i, point in ipairs(value.Keypoints) do colors[i] = point.Value end
				local function change()
					local points = {}
					for i, color in ipairs(colors) do points[i] = ColorSequenceKeypoint.new((i - 1) / (#colors - 1), color) end
					set(name, ColorSequence.new(points))
				end
				local count = math.min(#colors, 7)
				for i = 1, count do
					swatch(cell, 6 + (i - 1) * 20, colors[i], function(color)
						colors[i] = color
						change()
					end)
				end
				local x = 6 + count * 20
				if #colors < 7 then
					button(cell, x, 0, 16, ROW - 1, "+", function()
						colors[#colors + 1] = colors[#colors]
						change()
					end, {TextColor3 = LINK, Font = BOLD})
				end
				if #colors > 2 then
					button(cell, x + 18, 0, 16, ROW - 1, "-", function()
						colors[#colors] = nil
						change()
					end, {TextColor3 = LINK, Font = BOLD})
				end
			elseif kind == "Instance" then
				local waits = picking and picking.name == name
				button(cell, 6, 0, -22, ROW - 1, waits and "Now select it in the Explorer." or value and (value:IsA("Attachment") and value.Parent and value.Parent.Name .. "." or "") .. value.Name or "None", function()
					picking = not waits and {objects = objects, name = name} or nil
					draw()
				end, {TextColor3 = waits and LINK or value and TEXT or SOFT, ClipsDescendants = true})
				if value and not waits then
					button(cell, 0, 0, 16, ROW - 1, "x", function() set(name, nil) end, {TextColor3 = SOFT}).Position = UDim2.new(1, -20, 0, 0)
				end
			elseif kind:sub(1, 5) == "Enum." then
				local text = typeof(value) == "EnumItem" and value.Name or tostring(value)
				local items = {}
				for item in (codec.items or ""):gmatch("%w+") do items[#items + 1] = item end
				local function pick() choose(cell, items, text, function(item) set(name, codec.items and item or Enum[kind:sub(6)][item]) end) end
				if codec.items then
					button(cell, 6, 0, 0, ROW - 1, text, pick)
				else
					-- 2017's own: the usual ones to choose from, any other can be typed.
					local all = Enum[kind:sub(6)]:GetEnumItems()
					items = name:find("Gamepad") and PADS or kind == "Enum.KeyCode" and KEYS or items
					if #items == 0 then
						for _, item in ipairs(all) do items[#items + 1] = item.Name end
					end
					field(cell, name, 6, -24, text, function(now)
						now = now:lower():gsub("%s", "")
						for _, item in ipairs(all) do
							if item.Name:lower() == now then return item end
						end
					end)
				end
				button(cell, 0, 0, 16, ROW - 1, "v", pick, {TextColor3 = SOFT, TextSize = 14}).Position = UDim2.new(1, -20, 0, 0)
			else
				local x = 6
				if kind == "Color3" then
					swatch(cell, 6, value, function(color) set(name, color) end)
					x = 26
				end
				field(cell, name, x, 0, typed[kind][1](value), typed[kind][2])
			end
		end
		return y
	end

	local function drawInstances()
		local list = Selection:Get()
		local newer, class = {}, nil
		for _, object in ipairs(list) do
			local mine = classOf(object)
			class = class or mine
			if mine and mine == class then newer[#newer + 1] = object end
		end
		local y = 4
		if class then
			local waiting = false
			for _, object in ipairs(newer) do
				-- (Undo, and what others change in a Team Create.)
				connections[#connections + 1] = object.Changed:connect(function()
					if waiting then return end
					waiting = true
					spawn(function() if waiting and gui and tab == "instances" then draw() end end)
				end)
			end
			y = drawProperties(y, newer, class) + 6
			button(body, 8, y, 200, ROW, "Show it in the reference", function()
				tab, page = "reference", {text = page.text, item = class}
				draw()
			end, {TextColor3 = LINK})
			return y + 28
		end
		local into = list[1]
		label(body, 8, y, -8, 26, #list > 1 and "Insert into " .. #list .. " objects" or into and "Insert into " .. into.Name or "Insert", {Font = BOLD, TextSize = 18, ClipsDescendants = true})
		y = y + 28
		local width = math.floor((WIDTH - 12 - 24) / 2)
		for i, name in ipairs(ORDER) do
			local one = boxed(body, 8 + (i - 1) % 2 * (width + 8), y + math.floor((i - 1) / 2) * 30, width, 24, name, function()
				local ok, problem = pcall(insert, name)
				if not ok then say(plain(problem), true) end
			end)
			if name ~= "Atmosphere" and not (into and fits(into, special.Kit.classes[name])) then one.TextColor3 = SOFT end
		end
		return y + math.ceil(#ORDER / 2) * 30
	end

	-- == The reference ==

	local function clean(text) return (text:gsub("``%s?(.-)%s?``", "%1"):gsub("`", "")) end

	local things
	local function index()
		things = {}
		for _, group in ipairs(groups) do
			for _, item in ipairs(group.items) do
				things[#things + 1] = {name = item.name, low = item.name:lower(), of = "", item = item.id, text = item.about:lower()}
				for _, rows in ipairs(item.tables) do
					for _, row in ipairs(rows.rows) do
						if row.id then
							local name = row.id:match("[^%.]+$")
							if name == "list" then name = item.name end
							things[#things + 1] = {name = name, low = name:lower(), of = item.name, item = item.id, id = row.id, text = table.concat(row.cells, " "):lower()}
						end
					end
				end
			end
		end
	end
	-- (As in site/public/js/scripting.js.)
	local function find(text)
		local found = {}
		for i, thing in ipairs(things) do
			local points, of = thing.id and 0 or 3, thing.of:lower()
			for word in text:lower():gmatch("[^%s%.:%(%)]+") do
				local from = thing.low:find(word, 1, true)
				local more = thing.low == word and 100 or from == 1 and 50 or from and 25 or of:find(word, 1, true) and 10 or thing.text:find(word, 1, true) and 5
				if not more then
					points = nil
					break
				end
				points = points + more
			end
			if points then found[#found + 1] = {thing = thing, points = points, i = i} end
		end
		table.sort(found, function(a, b)
			if a.points ~= b.points then return a.points > b.points end
			return a.i < b.i
		end)
		return found
	end

	-- A script with the example where it belongs, opened.
	local function insertExample(example)
		local object = Instance.new((example.put == "client" or example.put == "gui") and "LocalScript" or "Script")
		object.Name, object.Source = example.title, example.code .. "\n"
		if example.put == "part" then
			local part
			for _, one in ipairs(Selection:Get()) do
				if one:IsA("BasePart") and not one:IsA("Terrain") then
					part = one
					break
				end
			end
			if not part then
				part = Instance.new("Part")
				part.Anchored, part.Size = true, Vector3.new(4, 4, 4)
				part.CFrame = CFrame.new(workspace.CurrentCamera.Focus.p)
				part.Parent = workspace
			end
			object.Parent = part
		elseif example.put == "gui" then
			local screen = Instance.new("ScreenGui")
			screen.Name = example.title
			object.Parent = screen
			screen.Parent = game:GetService("StarterGui")
		elseif example.put == "client" then
			local player = game:GetService("StarterPlayer")
			object.Parent = player:FindFirstChild("StarterPlayerScripts") or player
		else
			object.Parent = game:GetService("ServerScriptService")
		end
		History:SetWaypoint("Insert example")
		radon.inserted()
		Selection:Set({object})
		say("The example is in " .. object.Parent.Name .. ".")
		pcall(function() radon.plugin:OpenScript(object) end)
	end

	local function drawPage(item)
		local wide = WIDTH - 12 - 24
		local y, goal = 4, nil
		local function text(words, properties, x)
			properties, x = properties or {}, x or 0
			local lines, height = wrapped(words, properties.TextSize or 16, properties.Font or PLAIN, wide - 2 * x)
			properties.TextYAlignment = Enum.TextYAlignment.Top
			label(body, 8 + x, y, wide - 2 * x, height + 2, lines, properties)
			y = y + height + 2
		end
		button(body, 8, y, 60, ROW, "< Back", function()
			page = {text = page.text}
			draw()
		end, {TextColor3 = LINK})
		y = y + 24
		text(item.name, {Font = BOLD, TextSize = 22})
		if item.what ~= "" then text(item.what .. (item.fresh and ", new" or ""), {TextColor3 = SOFT, TextSize = 14}) end
		y = y + 4
		text(clean(item.about))
		for _, rows in ipairs(item.tables) do
			y = y + 8
			for _, row in ipairs(rows.rows) do
				local cells = row.cells
				local here = row.id ~= nil and row.id == page.id
				if here then goal = y end
				put(make("Frame", body, {BackgroundColor3 = LINE}), 8, y, wide, 1)
				y = y + 4
				local head = cells[1]
				if #cells == 4 then
					head = head .. ": " .. cells[2] .. (cells[3] ~= "" and " = " .. cells[3] or "")
				elseif #cells == 3 and cells[2] ~= "" then
					head = head .. " -> " .. cells[2]
				end
				text(head, {Font = CODE, TextSize = 14, TextColor3 = here and LINK or TEXT})
				text(clean(cells[#cells]), {TextColor3 = SOFT})
				y = y + 3
			end
		end
		for _, words in ipairs(item.notes) do
			y = y + 6
			text(clean(words))
		end
		for _, example in ipairs(item.examples) do
			y = y + 12
			label(body, 8, y, wide - 118, 24, example.title, {Font = BOLD, ClipsDescendants = true})
			boxed(body, 8 + wide - 110, y, 110, 22, "Insert example", function()
				local ok, problem = pcall(insertExample, example)
				if not ok then say(plain(problem), true) end
			end)
			y = y + 28
			local code = example.code:gsub("\t", "  ")
			local lines, height = wrapped(code, 14, CODE, wide - 12)
			put(make("Frame", body, {BorderSizePixel = 1, BorderColor3 = LINE}), 8, y, wide, height + 14)
			y = y + 6
			text(lines, {Font = CODE, TextSize = 14}, 6)
			y = y + 6
		end
		return y + 8, goal
	end

	local function drawList()
		local y = 4
		local function link(text, x, of, to)
			local function clicked()
				page = {text = page.text, item = to.item, id = to.id}
				draw()
			end
			button(body, x, y, of ~= "" and 210 or 0, 20, text, clicked, {TextColor3 = LINK, ClipsDescendants = true})
			if of ~= "" then button(body, 222, y, -8, 20, of, clicked, {TextColor3 = SOFT, ClipsDescendants = true}) end
			y = y + 20
		end
		if page.text ~= "" then
			local found = find(page.text)
			for i = 1, math.min(#found, 40) do
				local thing = found[i].thing
				link(thing.name, 8, thing.of ~= thing.name and thing.of or "", thing)
			end
			if #found == 0 then label(body, 8, y, 0, 20, "Nothing found.") end
			return y + 8
		end
		for _, group in ipairs(groups) do
			label(body, 8, y + 4, 0, 22, group.name, {Font = BOLD})
			y = y + 26
			for _, item in ipairs(group.items) do link(item.name, 16, "", {item = item.id}) end
		end
		return y + 8
	end

	-- == The window ==

	function draw()
		if not gui then return end
		for _, connection in ipairs(connections) do connection:disconnect() end
		connections = {}
		closePopup()
		local reading = tab == "reference"
		for name, one in pairs(tabs) do
			one.BackgroundTransparency = name == tab and 0 or 1
			one.Font = name == tab and BOLD or PLAIN
		end
		search.Parent.Visible = reading
		local key = tab .. "|" .. (reading and (page.item or "") .. "|" .. page.text or "")
		local canvas = key == shownPage and body.CanvasPosition or Vector2.new(0, 0)
		shownPage = key
		body:ClearAllChildren()
		body.Position = UDim2.new(0, 1, 0, reading and 88 or 54)
		body.Size = UDim2.new(1, -2, 1, reading and -110 or -76)

		if not reading then special = special or radon.special() end
		if reading and not groups then
			groups = radon.docs()
			if groups then index() end
		end
		if not gui then return end
		if not (reading and groups or not reading and special) then
			label(body, 8, 8, -8, 40, "Radon did not answer. Close this window and open it again.", {TextWrapped = true})
			return
		end
		local height, goal
		if not reading then
			height = drawInstances()
		elseif page.item then
			for _, group in ipairs(groups) do
				for _, item in ipairs(group.items) do
					if item.id == page.item then height, goal = drawPage(item) end
				end
			end
		else
			height = drawList()
		end
		body.CanvasSize = UDim2.new(0, 0, 0, height or 0)
		body.CanvasPosition = goal and Vector2.new(0, goal > 250 and goal - 60 or 0) or canvas
	end

	local function open()
		gui = make("ScreenGui", game:GetService("CoreGui"), {Name = "RadonWindow", Archivable = false})
		local screen = gui.AbsoluteSize
		local function inside(x, y)
			local size = gui.AbsoluteSize
			return Vector2.new(math.max(0, math.min(x, size.X - WIDTH)), math.max(0, math.min(y, size.Y - 60)))
		end
		place = place and inside(place.X, place.Y) or inside(screen.X - WIDTH - 10, 10)
		frame = make("Frame", gui, {BackgroundColor3 = BACK, BorderSizePixel = 1, BorderColor3 = EDGE, Active = true})
		put(frame, place.X, place.Y, WIDTH, math.max(260, math.min(620, screen.Y - 20)))

		-- Moved by its title.
		local title = button(frame, 0, 0, 0, 26, "  SpecialService", function() end, {BackgroundTransparency = 0})
		local from
		title.MouseButton1Down:connect(function(x, y) from = {x = x, y = y, place = place} end)
		title.MouseButton1Up:connect(function() from = nil end)
		title.MouseLeave:connect(function() from = nil end)
		title.MouseMoved:connect(function(x, y)
			if not from then return end
			place = inside(from.place.X + x - from.x, from.place.Y + y - from.y)
			frame.Position = UDim2.new(0, place.X, 0, place.Y)
		end)
		button(frame, 0, 0, 26, 26, "x", radon.toggle, {TextXAlignment = CENTER}).Position = UDim2.new(1, -26, 0, 0)

		tabs = {}
		for i, one in ipairs({{"instances", "Instances"}, {"reference", "Reference"}}) do
			tabs[one[1]] = button(frame, (i - 1) * 100 + 1, 28, 100, 26, one[2], function()
				tab, page, picking = one[1], {text = page.text}, nil
				draw()
			end, {BackgroundColor3 = BACK, TextXAlignment = CENTER})
		end

		local box = put(make("Frame", frame, {BorderSizePixel = 1, BorderColor3 = EDGE}), 8, 58, -8, 24)
		search = put(make("TextBox", box, {ClearTextOnFocus = false}), 6, 0, 0, 24)
		search.Text = page.text
		local hint = label(box, 6, 0, 0, 24, "Search", {TextColor3 = SOFT, Visible = page.text == ""})
		search.Changed:connect(function(name)
			if name ~= "Text" then return end
			hint.Visible = search.Text == ""
			local text = search.Text:match("^%s*(.-)%s*$")
			if text == page.text and not page.item then return end
			page = {text = text}
			draw()
		end)

		body = make("ScrollingFrame", frame, {BackgroundColor3 = BACK, ScrollBarThickness = 12, Active = true})
		note = label(frame, 0, 0, 0, 20, "", {TextSize = 15, ClipsDescendants = true})
		note.Position, note.Size = UDim2.new(0, 8, 1, -21), UDim2.new(1, -16, 0, 20)
		draw()
	end
	local function close()
		closePopup()
		for _, connection in ipairs(connections) do connection:disconnect() end
		connections = {}
		gui:Destroy()
		gui, note, shownPage, picking = nil, nil, nil, nil
	end

	Selection.SelectionChanged:connect(function()
		if not gui or tab ~= "instances" or not special then return end
		local wants = picking
		picking = nil
		local chosen = wants and Selection:Get()[1]
		if chosen and chosen ~= wants.objects[1] then
			if wants.name:match("^Attachment") then chosen = attachmentOf(chosen) end
			if chosen then
				for _, object in ipairs(wants.objects) do special.Kit.K[object][wants.name] = chosen end
				History:SetWaypoint("Change " .. wants.name)
			else
				say("Select an attachment or a part.", true)
			end
			Selection:Set(wants.objects)
		end
		draw()
	end)

	local window = {}
	function window.toggle()
		if gui then close() else open() end
		return gui ~= nil
	end
	-- A server update brought a newer module and reference.
	function window.renew()
		special, groups = nil, nil
		if gui then draw() end
	end
	return window
end
