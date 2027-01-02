-- What a Flowers Ban does in its player's game (lib/flowers.js), as a
-- LocalScript in a gui of its own. 2017 Lua only: 5.1, no task library.
--
-- Made after the web series "The Whistle Occurrence": it gets dark, something
-- whistles, something tall stands there, and then it has them. Everything here
-- is our own, sound included.
--
-- Rules: nothing flashes (every change of light takes a second or more, and
-- none of them comes back), nothing is loud, and nothing reaches the others in
-- the game. Where FilteringEnabled is off a player's changes do reach them, so
-- there only the screen, the camera and what stands in the camera change.
-- The server holds the player still and takes them out at the end.
local C = CONFIG
local Players = game:GetService("Players")
local Lighting = game:GetService("Lighting")
local Run = game:GetService("RunService")
local player = Players.LocalPlayer
local gui = script.Parent
local began = tick()
local alone = workspace.FilteringEnabled
local function now() return tick() - began end
local function untilTime(t) while now() < t do Run.RenderStepped:wait() end end
-- 0 to 1, slow at both ends, between two times.
local function between(from, to)
	local x = math.max(0, math.min(1, (now() - from) / (to - from)))
	return x * x * (3 - 2 * x)
end
local function mix(a, b, x) return Color3.new(a.r + (b.r - a.r) * x, a.g + (b.g - a.g) * x, a.b + (b.b - a.b) * x) end

-- The screen ---------------------------------------------------------------
local function frame(parent, size, position, color, clear)
	local f = Instance.new("Frame")
	f.Size, f.Position = size, position
	f.BackgroundColor3, f.BackgroundTransparency = color, clear or 0
	f.BorderSizePixel = 0
	f.Parent = parent
	return f
end
local BLACK, BONE = Color3.new(0, 0, 0), Color3.new(0.86, 0.84, 0.8)
local cover = frame(gui, UDim2.new(1, 0, 1, 80), UDim2.new(0, 0, 0, -40), BLACK, 1)
cover.ZIndex = 5
local function textLabel(size, position, height)
	local l = Instance.new("TextLabel")
	l.BackgroundTransparency = 1
	l.Size, l.Position = size, position
	pcall(function() l.Font = Enum.Font.Code end)
	l.TextSize = height
	l.TextColor3 = BONE
	l.TextStrokeColor3 = BLACK
	l.TextStrokeTransparency = 0.4
	l.TextWrapped = true
	l.Text = ""
	l.ZIndex = 8
	l.Parent = gui
	return l
end
local low = textLabel(UDim2.new(0.8, 0, 0, 60), UDim2.new(0.1, 0, 0.72, 0), 26)
-- Written letter by letter, and gone after a while.
local saying = 0
local function write(text, stay)
	saying = saying + 1
	local mine = saying
	spawn(function()
		low.TextTransparency, low.TextStrokeTransparency = 0, 0.4
		for i = 1, #text do
			if saying ~= mine then return end
			low.Text = text:sub(1, i)
			wait(0.07)
		end
		wait(stay)
		for i = 1, 10 do
			if saying ~= mine then return end
			low.TextTransparency, low.TextStrokeTransparency = i / 10, 0.4 + i * 0.06
			wait(0.1)
		end
		low.Text = ""
	end)
end

-- "Flowers" in Hebrew, drawn from squares: the 2017 fonts have no such letters.
-- From left to right as it is seen, so the last letter stands first.
local LETTERS = {
	{"######", "#    #", "#    #", "#    #", "#    #", "#    #", "######"},
	{"##", " #", " #", "  ", "  ", "  ", "  "},
	{"#######", " #   # ", " #   # ", " #   # ", " #   # ", " #   # ", " #   # "},
	{"#####", "    #", "    #", "    #", "    #", "    #", "    #"},
	{"######", "#    #", "#    #", "##   #", "     #", "     #", "######"},
}
local function name(color, unit, centre)
	local wide = -1
	for _, letter in ipairs(LETTERS) do wide = wide + #letter[1] + 1 end
	local box = frame(gui, UDim2.new(0, wide * unit, 0, 7 * unit), UDim2.new(0.5, -wide * unit / 2, centre, -3.5 * unit), BLACK, 1)
	local bits, left = {}, 0
	for _, letter in ipairs(LETTERS) do
		for row, line in ipairs(letter) do
			local at = 1
			while at <= #line do
				local from, to = line:find("#+", at)
				if not from then break end
				local bit = frame(box, UDim2.new(0, (to - from + 1) * unit, 0, unit), UDim2.new(0, (left + from - 1) * unit, 0, (row - 1) * unit), color, 1)
				bit.ZIndex = 7
				table.insert(bits, bit)
				at = to + 1
			end
		end
		left = left + #letter[1] + 1
	end
	return function(clear) for _, bit in ipairs(bits) do bit.BackgroundTransparency = clear end end
end

-- The light ------------------------------------------------------------------
local camera = workspace.CurrentCamera
local grade
pcall(function()
	grade = Instance.new("ColorCorrectionEffect")
	grade.Name = "Flowers"
	grade.Parent = camera
end)
local light
if alone then
	pcall(function()
		light = {ambient = Lighting.Ambient, outdoor = Lighting.OutdoorAmbient, bright = Lighting.Brightness, fog = Lighting.FogColor,
			from = Lighting.FogStart, to = math.min(Lighting.FogEnd, 3000), hour = Lighting:GetMinutesAfterMidnight()}
		for _, thing in pairs(Lighting:GetChildren()) do
			if thing:IsA("BloomEffect") or thing:IsA("SunRaysEffect") then thing.Enabled = false end
		end
	end)
end
local GREY, RED, NIGHT = Color3.new(0.47, 0.48, 0.52), Color3.new(0.72, 0.07, 0.06), Color3.new(0.24, 0.24, 0.28)
local FAR = 190 -- where the fog ends: at its lowest quality the client draws nothing beyond 200
-- The sky is not behind the fog in 2017, and nothing black shows before a
-- night sky: these stand in front of it in the colour of the fog, wherever
-- the camera goes.
local walls = {}
local function raise()
	local function wall(size, offset)
		local p = Instance.new("Part")
		p.Name = "Fog"
		p.Anchored, p.CanCollide = true, false
		p.Material = Enum.Material.Neon
		p.Transparency = 1
		p.Size = size
		p.Parent = camera
		table.insert(walls, {p, offset})
	end
	for _, side in ipairs({{1, 0}, {-1, 0}, {0, 1}, {0, -1}}) do
		wall(Vector3.new(side[2] ~= 0 and FAR * 2 or 2, FAR * 2, side[1] ~= 0 and FAR * 2 or 2), Vector3.new(side[1] * FAR, 0, side[2] * FAR))
	end
	wall(Vector3.new(FAR * 2, 2, FAR * 2), Vector3.new(0, FAR, 0))
end
local WHITE, ROSE = Color3.new(1, 1, 1), Color3.new(1, 0.55, 0.52)
local DIM, BLOOD = Color3.new(0.5, 0.5, 0.55), Color3.new(0.75, 0.16, 0.14)
local function setLight()
	local dark, red = between(5, 17), between(42, 52)
	if grade then
		grade.Saturation = -0.9 * dark + 0.5 * red
		-- Darker by a factor: taking light away would leave nothing but black.
		grade.TintColor = mix(mix(WHITE, alone and WHITE or DIM, dark), alone and ROSE or BLOOD, red)
	end
	local fog = mix(GREY, RED, red)
	local eye = camera.CoordinateFrame.p
	for _, wall in ipairs(walls) do
		wall[1].Color, wall[1].Transparency, wall[1].CFrame = fog, 1 - dark, CFrame.new(eye + wall[2])
	end
	if not light then return end
	pcall(function()
		-- On to midnight, never back through the day.
		Lighting:SetMinutesAfterMidnight(light.hour + (1440 - light.hour) * dark)
		Lighting.Ambient = mix(light.ambient, NIGHT, dark)
		Lighting.OutdoorAmbient = mix(light.outdoor, NIGHT, dark)
		Lighting.Brightness = light.bright * (1 - dark)
		Lighting.FogColor = mix(mix(light.fog, GREY, dark), RED, red)
		Lighting.FogStart = light.from + (20 - light.from) * dark
		Lighting.FogEnd = light.to + (FAR - light.to) * dark
	end)
end

-- The game's own screens go away, and come back to nobody.
local function clear()
	pcall(function() game:GetService("StarterGui"):SetCoreGuiEnabled(Enum.CoreGuiType.All, false) end)
	while gui.Parent do
		for _, other in pairs(gui.Parent:GetChildren()) do
			if other ~= gui then pcall(function() other.Enabled = false end) end
		end
		wait(0.5)
	end
end

-- The sounds of the game go quiet.
local function hush()
	if not alone then return end
	local sounds, seen = {}, 0
	local function look(parent)
		for _, child in pairs(parent:GetChildren()) do
			seen = seen + 1
			if seen % 1500 == 0 then wait() end
			if #sounds >= 400 then return end
			if child:IsA("Sound") then table.insert(sounds, {child, child.Volume}) else look(child) end
		end
	end
	for _, place in pairs({workspace, game:GetService("SoundService"), player:FindFirstChild("PlayerGui"), game:GetService("ReplicatedStorage")}) do
		pcall(look, place)
	end
	local from = now()
	while now() < from + 6 do
		local left = 1 - between(from, from + 6)
		for _, entry in ipairs(sounds) do pcall(function() entry[1].Volume = entry[2] * left end) end
		wait(0.1)
	end
end

local whistle = Instance.new("Sound")
whistle.Name = "Whistle"
pcall(function() whistle.SoundId = game:GetService("ContentProvider").BaseUrl:gsub("/+$", "") .. C.whistle end)
whistle.Parent = gui
pcall(function() game:GetService("ContentProvider"):Preload(whistle.SoundId) end)
local function blow(volume)
	whistle.Volume = volume
	whistle:Play()
end

-- What whistles ------------------------------------------------------------------
-- Six black parts in the camera, where the other players never see them.
local PARTS = {"Head", "Torso", "LeftArm", "RightArm", "LeftLeg", "RightLeg"}
local figure
local function make()
	figure = Instance.new("Model")
	figure.Name = "Flowers"
	for _, part in ipairs(PARTS) do
		local p = Instance.new("Part")
		p.Name = part
		p.Anchored, p.CanCollide = true, false
		p.Material = Enum.Material.SmoothPlastic
		p.Color = BLACK
		p.Transparency = 1
		p.TopSurface, p.BottomSurface = Enum.SurfaceType.Smooth, Enum.SurfaceType.Smooth
		p.Parent = figure
	end
	figure.Parent = camera
end
-- feet: where it stands, turned to who looks at it. The taller, the thinner.
local function pose(feet, tall, clear)
	local thick = math.max(0.5, math.min(tall * 0.07, 0.5 + 9 / tall))
	local leg, body, head, arm = tall * 0.47, tall * 0.36, tall * 0.11, tall * 0.6
	local hang = math.sin(tick() * 0.7) * 0.03
	local function put(what, size, cf)
		local p = figure[what]
		p.Size, p.CFrame, p.Transparency = size, feet * cf, clear
	end
	put("LeftLeg", Vector3.new(thick, leg, thick), CFrame.new(-thick * 0.75, leg / 2, 0))
	put("RightLeg", Vector3.new(thick, leg, thick), CFrame.new(thick * 0.75, leg / 2, 0))
	put("Torso", Vector3.new(thick * 2.6, body, thick * 1.1), CFrame.new(0, leg + body / 2, 0))
	put("Head", Vector3.new(thick * 1.5, head, thick * 1.3), CFrame.new(thick * 0.4, leg + body + head * 0.56, 0) * CFrame.Angles(0, 0, -0.22))
	put("LeftArm", Vector3.new(thick * 0.8, arm, thick * 0.8), CFrame.new(-thick * 2, leg + body, 0) * CFrame.Angles(0, 0, -0.06 + hang) * CFrame.new(0, -arm / 2, 0))
	put("RightArm", Vector3.new(thick * 0.8, arm, thick * 0.8), CFrame.new(thick * 2, leg + body, 0) * CFrame.Angles(0, 0, 0.06 - hang) * CFrame.new(0, -arm / 2, 0))
end
-- What is in the way from there to there, as a player sees it -> where, or nil.
local function seen(from, way)
	local ignore = {camera, player.Character}
	for _ = 1, 12 do
		local part, hit = workspace:FindPartOnRayWithIgnoreList(Ray.new(from, way), ignore)
		if not part then return nil end
		if part.Transparency < 0.7 then return hit end
		table.insert(ignore, part)
	end
	return nil
end
-- A place to stand, that far away where the player looks (nearer when a wall
-- is in the way), turned by some degrees. -> it, and how high it is there.
local function spot(distance, turn)
	local eye = camera.CoordinateFrame
	local look = eye.lookVector * Vector3.new(1, 0, 1)
	look = look.magnitude > 0.01 and look.unit or Vector3.new(0, 0, -1)
	look = (CFrame.Angles(0, math.rad(turn or 0), 0) * CFrame.new(look)).p
	local wall = seen(eye.p, look * distance)
	if wall then distance = math.max(10, (wall - eye.p).magnitude - 4) end
	local at = eye.p + look * distance
	local root = player.Character and (player.Character:FindFirstChild("HumanoidRootPart") or player.Character:FindFirstChild("Torso"))
	local floor = root and root.Position.Y - 3 or eye.p.Y - 6
	local ground = seen(Vector3.new(at.X, math.max(eye.p.Y, floor + 3), at.Z), Vector3.new(0, -60, 0))
	if ground then floor = ground.Y end
	local roof = seen(Vector3.new(at.X, floor + 1, at.Z), Vector3.new(0, 70, 0))
	return CFrame.new(Vector3.new(at.X, floor, at.Z), Vector3.new(eye.p.X, floor, eye.p.Z)), roof and math.max(6, roof.Y - floor - 0.5) or 1000
end
-- There for a while, then not. Fades both ways.
local function stand(distance, turn, tall, from, to)
	local feet, room = spot(distance, turn)
	tall = math.min(tall, room)
	while now() < to do
		pose(feet, tall, 1 - between(from, from + 1.5) * (1 - between(to - 1.5, to)))
		Run.RenderStepped:wait()
	end
	pose(feet, tall, 1)
end

-- Everything in its order ------------------------------------------------------------
local ok, problem = pcall(function()
	make()
	pcall(raise)
	-- After everything else in a frame: a game with its own day and night
	-- would set the light as well, and the two would flicker.
	Run:BindToRenderStep("FlowersLight", 5000, setLight)
	spawn(hush)

	-- The game stands still for a moment, three times.
	for _, stop in ipairs({{1, 0.25}, {3.2, 0.4}, {6, 0.3}}) do
		untilTime(stop[1])
		local t = tick()
		while tick() - t < stop[2] do end
	end

	untilTime(11)
	blow(0.16)
	spawn(clear)
	untilTime(13)
	write("do you hear the whistle?", 3)
	untilTime(16)
	stand(80, 14, 18, 16, 22)

	untilTime(23)
	blow(0.26)
	untilTime(24.5)
	stand(52, -18, 21, 24.5, 30)

	-- The one who should help does not answer.
	untilTime(30)
	local box = frame(gui, UDim2.new(0, 360, 0, 96), UDim2.new(0.5, -180, 0.3, 0), Color3.new(0.12, 0.12, 0.13), 0.1)
	box.ZIndex = 6
	local message = textLabel(UDim2.new(1, -30, 1, -20), UDim2.new(0, 15, 0, 10), 18)
	message.Parent = box
	message.Text = "Moderation is not answering."
	untilTime(33)
	message.Text = "Moderation is not answering.\nSomething else is."
	untilTime(35.5)
	box:Destroy()

	-- From C.freeze on the server holds them. The camera goes where it wants.
	untilTime(C.freeze)
	local feet, room = spot(38, 0)
	local start = camera.CoordinateFrame
	-- How far up it can be seen from here: no staring at a ceiling.
	local high = 4
	while high < 42 and not seen(start.p, (feet.p + Vector3.new(0, high + 2, 0) - start.p) * 0.96) do high = high + 2 end
	blow(0.4)
	write("you can't move.", 2.5)
	local function tallAt() return math.min(room, 9 + 50 * between(C.freeze + 2, C.seconds - 4)) end
	local function look()
		local tall = tallAt()
		pose(feet, tall, 1 - between(C.freeze, C.freeze + 2))
		local face = feet.p + Vector3.new(0, math.min(tall * 0.9, high), 0)
		-- Their own character would stand in the way.
		for _, limb in pairs(player.Character and player.Character:GetChildren() or {}) do
			local p = limb:IsA("BasePart") and limb or limb:FindFirstChild("Handle")
			if p then
				p.LocalTransparencyModifier = between(C.freeze, C.freeze + 2)
				local face = p:FindFirstChild("face")
				-- This one is never sent on, whatever the game allows.
				if face then face.LocalTransparencyModifier = between(C.freeze, C.freeze + 2) end
			end
		end
		camera.CameraType = Enum.CameraType.Scriptable
		camera.CFrame = start:lerp(CFrame.new(start.p, face), between(C.freeze, C.freeze + 4))
	end
	Run:BindToRenderStep("Flowers", 3000, look)
	-- A game may move the camera after those (an intro does).
	Run.RenderStepped:connect(look)

	-- It says what they said.
	untilTime(C.freeze + 7)
	if #C.words > 0 then write(C.words:lower(), 3) end

	untilTime(C.seconds - 17)
	local unit = math.max(4, math.floor(math.min(gui.AbsoluteSize.X / 42, gui.AbsoluteSize.Y / 22)))
	local shown = name(BLACK, unit, 0.42)
	-- Something red behind it, or it could not be read in a dark room.
	local back = frame(gui, cover.Size, cover.Position, RED, 1)
	back.ZIndex = 2
	local from = now()
	while now() < from + 3 do
		local clear = 1 - between(from, from + 3)
		shown(clear)
		back.BackgroundTransparency = 0.45 + 0.55 * clear
		Run.RenderStepped:wait()
	end
	shown(0)

	untilTime(C.seconds - 11)
	blow(0.5)
	write("goodbye, " .. C.name, 20)
	from = now()
	while now() < from + 5 do cover.BackgroundTransparency = 1 - between(from, from + 5) Run.RenderStepped:wait() end
	cover.BackgroundTransparency = 0
end)
if not ok then
	-- Whatever went wrong in this game: it still ends dark.
	print("Flowers: " .. tostring(problem))
	untilTime(C.seconds - 6)
	local from = now()
	while now() < from + 4 do cover.BackgroundTransparency = 1 - between(from, from + 4) wait() end
	cover.BackgroundTransparency = 0
end
