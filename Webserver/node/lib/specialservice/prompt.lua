-- == ProximityPrompt ==

local PROMPT_EVENTS = {Triggered = "PromptTriggered", TriggerEnded = "PromptTriggerEnded", PromptButtonHoldBegan = "PromptButtonHoldBegan", PromptButtonHoldEnded = "PromptButtonHoldEnded"}
local promptService = {Name = "ProximityPromptService", ClassName = "ProximityPromptService", Enabled = true, MaxPromptsVisible = 16}
for _, name in ipairs({"PromptTriggered", "PromptTriggerEnded", "PromptButtonHoldBegan", "PromptButtonHoldEnded", "PromptShown", "PromptHidden"}) do promptService[name] = newSignal() end
services.ProximityPromptService = promptService

local function firePrompt(o, event, given)
	fire(o, event, given)
	if PROMPT_EVENTS[event] then promptService[PROMPT_EVENTS[event]]:Fire(o, given) else promptService[event]:Fire(o, given) end
end

-- Where a prompt is, and the part it hangs on.
local function promptPlace(o)
	local object = o.Parent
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

local remote
local used -- (server) what a player says they did with a prompt
if isServer then
	remote = script:FindFirstChild("Remote") or Instance.new("RemoteEvent")
	remote.Name = "Remote"
	remote.Parent = script
	-- Believed when they are near enough, and after they have held the key as
	-- long as it takes.
	local holding = setmetatable({}, {__mode = "k"})
	function used(player, o, event)
		if type(event) ~= "string" or not PROMPT_EVENTS[event] then return end
		local class, is = classOf(o)
		if class ~= "ProximityPrompt" or not o:IsDescendantOf(workspace) then return end
		holding[player] = holding[player] or {}
		local mine = holding[player]
		if event == "Triggered" or event == "PromptButtonHoldBegan" then
			local root, place = rootOf(player), promptPlace(o)
			if not is.values.Enabled or not root or not place then return end
			if (root.Position - place).magnitude > is.values.MaxActivationDistance + 8 then return end
		end
		if event == "PromptButtonHoldBegan" then
			mine[o] = tick()
		elseif event == "Triggered" then
			local hold = is.values.HoldDuration
			if hold > 0 and (type(mine[o]) ~= "number" or tick() - mine[o] < hold * 0.9 - 0.25) then return end
			mine[o] = "done"
		elseif event == "TriggerEnded" then
			if mine[o] ~= "done" then return end
			mine[o] = nil
		end
		firePrompt(o, event, player)
	end
	remote.OnServerEvent:connect(used)
	Players.PlayerRemoving:connect(function(player) holding[player] = nil end)
end

local prompts, looking = {}, nil -- (client) the ones in the game: object -> entry
behaviours.ProximityPrompt = {client = function(o, entry)
	prompts[o] = entry
	looking(true)
	return {remove = function()
		prompts[o] = nil
		if next(prompts) == nil then looking(false) end
	end}
end}

whenClient[#whenClient + 1] = function()
	local Input, TextService = game:GetService("UserInputService"), game:GetService("TextService")
	local player = Players.LocalPlayer
	local shown = {}   -- the prompt a key has now: key -> {o, values, gui, ...}
	local lastLook = 0

	local function tell(entry, event)
		if PROMPT_EVENTS[event] then
			-- (In Play Solo this is the server too.)
			if isServer then return used(player, entry.o, event) end
			remote = remote or script:WaitForChild("Remote")
			remote:FireServer(entry.o, event)
		end
		firePrompt(entry.o, event, PROMPT_EVENTS[event] and player or "Keyboard")
	end

	local function letGo(entry)
		if not entry.since then return end
		entry.since = nil
		if entry.bar then entry.bar.Size = UDim2.new(0, 0, 0, 4) end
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
	methods.ProximityPrompt = {
		InputHoldBegin = function(o)
			for _, entry in pairs(shown) do if entry.o == o then press(entry) end end
		end,
		InputHoldEnd = function(o)
			for _, entry in pairs(shown) do if entry.o == o then letGo(entry) end end
		end,
	}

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

	local KEYS = {ButtonX = "X", ButtonY = "Y", ButtonA = "A", ButtonB = "B", LeftControl = "Ctrl", LeftShift = "Shift", Return = "Enter",
		One = "1", Two = "2", Three = "3", Four = "4", Five = "5", Six = "6", Seven = "7", Eight = "8", Nine = "9", Zero = "0"}
	local function open(entry)
		local values = entry.values
		if values.Style == "Custom" then return tell(entry, "PromptShown") end
		local gui = draw("BillboardGui", "Prompt")
		local function wide(text, size) return TextService:GetTextSize(text, size, Enum.Font.SourceSansBold, Vector2.new(1000, 50)).X end
		local width = math.max(wide(values.ActionText, 20), wide(values.ObjectText, 16)) + 74
		gui.Adornee = entry.part
		gui.AlwaysOnTop = true
		gui.Active = true
		gui.Size = UDim2.new(0, width, 0, 56)
		local offset = values.UIOffset
		gui.SizeOffset = Vector2.new(offset.X / width, -offset.Y / 56)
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
		if entry.gui then entry.gui:Destroy() end
		tell(entry, "PromptHidden")
	end

	-- The nearest prompt of each key.
	local function look()
		local root = rootOf(player)
		local best, eye = {}, workspace.CurrentCamera.CoordinateFrame.p
		local here = root and root.Position
		if promptService.Enabled and root then
			for o in pairs(prompts) do
				local is = parse(o.Value)
				local values = is and is.values
				if values and values.Enabled then
					local place, part = promptPlace(o)
					local far = place and (here - place).magnitude
					if far and far <= values.MaxActivationDistance then
						local key = values.Exclusivity == "AlwaysShow" and o or values.Exclusivity == "OneGlobally" and 0 or values.KeyboardKeyCode.Value
						if not best[key] or far < best[key].far then
							local clear = true
							if values.RequiresLineOfSight then
								local parent = o.Parent
								local hit = workspace:FindPartOnRayWithIgnoreList(Ray.new(eye, (place - eye) * 0.98), {player.Character, part, parent:IsA("Model") and parent or part})
								clear = hit == nil or hit.Transparency >= 1
							end
							if clear then best[key] = {far = far, o = o, text = o.Value, values = values, part = part, place = place} end
						end
					end
				end
			end
		end
		for key, entry in pairs(shown) do
			local now = best[key]
			if not (now and now.o == entry.o and now.text == entry.text and now.part == entry.part and (not entry.gui or entry.gui.Parent)) then
				shown[key] = nil
				close(entry)
			end
		end
		local count = 0
		for _ in pairs(shown) do count = count + 1 end
		for key, entry in pairs(best) do
			local now = shown[key]
			if not now and count < promptService.MaxPromptsVisible then
				count = count + 1
				shown[key], now = entry, entry
				open(entry)
			end
			if now and now.gui then
				local offset = entry.place - entry.part.Position
				if now.gui.StudsOffsetWorldSpace ~= offset then now.gui.StudsOffsetWorldSpace = offset end
			end
		end
	end

	Input.InputBegan:connect(function(input, taken)
		if taken or input.KeyCode == Enum.KeyCode.Unknown or next(shown) == nil or Input:GetFocusedTextBox() then return end
		for _, entry in pairs(shown) do
			if input.KeyCode == entry.values.KeyboardKeyCode or input.KeyCode == entry.values.GamepadKeyCode then press(entry) end
		end
	end)
	Input.InputEnded:connect(function(input)
		for _, entry in pairs(shown) do
			if input.KeyCode == entry.values.KeyboardKeyCode or input.KeyCode == entry.values.GamepadKeyCode then letGo(entry) end
		end
	end)
	local loop = {}
	function loop.draw()
		if tick() - lastLook > 0.1 then
			lastLook = tick()
			look()
		end
		for _, entry in pairs(shown) do
			local hold = entry.values.HoldDuration
			if entry.since and hold > 0 and not entry.used then
				local share = math.min(1, (tick() - entry.since) / hold)
				if entry.bar then entry.bar.Size = UDim2.new(share, 0, 0, 4) end
				if share >= 1 then use(entry) end
			end
		end
	end
	function looking(on)
		if not on then lastLook = 0 pcall(look) end
		drawing(loop, on)
	end
end
