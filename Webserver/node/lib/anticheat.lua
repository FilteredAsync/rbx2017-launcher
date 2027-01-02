-- The anti-cheat inside each game server. lib/anticheat.js fills in CONFIG and
-- lib/hosting.js runs this after start(), at RCC's own level (games cannot see
-- or stop it). 2017 Lua only: 5.1, no task library, no Luau.
--
-- What the server can and cannot trust (checked against the 2017 engine, with
-- FilteringEnabled on): a client simulates its own character, so positions,
-- velocities and spin are the client's word, and it can delete the Humanoid,
-- the HumanoidRootPart and the joints of its own character. It cannot change
-- WalkSpeed, CFrame or other properties here, or add parts and BodyMovers.
--
-- Telling a server's move from a client's: a script that writes CFrame,
-- Position or Velocity (also through MoveTo, SetPrimaryPartCFrame and
-- TranslateBy) fires the part's property signal on the server; movement that
-- arrives from a client never does. A script's Destroy() locks the object's
-- Parent; a deletion that arrives from a client leaves it open.
pcall(function()
local C = CONFIG
local Players = game:GetService("Players")
local Http = game:GetService("HttpService")
local max, min, abs, sqrt, floor, huge = math.max, math.min, math.abs, math.sqrt, math.floor, math.huge

local function say(text) print("[host] anticheat: " .. text) end
local problems = 0
local function problem(text)
	problems = problems + 1
	if problems <= 3 then say("error: " .. tostring(text)) end
end

-- Talking to the web server ------------------------------------------------
-- Reports go out in batches, with who is here; the answer (also to an empty
-- batch, every 15 s) names players to kick, e.g. ones banned meanwhile.
-- The first one waits: the web server only knows this server once it is up.
local queue, sending, sentAt, nextPoll, failures = {}, nil, tick() + 6, tick() + 10, 0

-- A Flowers Ban (lib/flowers.js): entry.source is the LocalScript for that one
-- player. It stands in a gui that stays when they respawn. Later they can't
-- move any more, and then they are out, whatever became of the script.
local function show(p, entry)
	say(p.Name .. " (" .. p.userId .. "): Flowers")
	local began = tick()
	pcall(function()
		local gui = Instance.new("ScreenGui")
		gui.Name = "Flowers"
		pcall(function() gui.ResetOnSpawn = false end)
		pcall(function() gui.DisplayOrder = 1000000 end)
		local s = Instance.new("LocalScript")
		s.Name = "Flowers"
		s.Source = entry.source
		s.Parent = gui
		gui.Parent = p:WaitForChild("PlayerGui", 10)
	end)
	while p.Parent and tick() - began < entry.seconds do
		wait(0.5)
		if tick() - began >= entry.freeze then
			pcall(function()
				local h = p.Character:FindFirstChildOfClass("Humanoid")
				if h and h.Sit then h.Sit = false return end -- a seat would hold its car as well
				local root = p.Character:FindFirstChild("HumanoidRootPart") or p.Character:FindFirstChild("Torso")
				if root and not root.Anchored then root.Anchored = true end
			end)
		end
	end
	if p.Parent then pcall(function() p:Kick(tostring(entry.reason)) end) end
end
local function talk()
	local batch, here, systems, mine = {}, {}, {}, tick()
	while #queue > 0 and #batch < 40 do table.insert(batch, table.remove(queue, 1)) end
	for _, p in pairs(Players:GetPlayers()) do
		table.insert(here, p.userId)
		-- What the player's own engine says it runs on ("Win32", "Android"...).
		pcall(function() systems[tostring(p.userId)] = p.OsPlatform end)
	end
	sending, sentAt = mine, mine
	local ok, answer = pcall(function()
		return game:HttpPostAsync(C.url, Http:JSONEncode({events = batch, players = here, systems = systems}), "application/json")
	end)
	if sending == mine then sending = nil end
	if not ok then
		failures = failures + 1
		nextPoll = tick() + min(60, 15 * failures)
		if failures == 2 then say("the web server did not take the reports: " .. tostring(answer)) end
		for i = #batch, 1, -1 do if #queue < 200 then table.insert(queue, 1, batch[i]) end end
		return
	end
	failures = 0
	nextPoll = tick() + 15
	local read, data = pcall(function() return Http:JSONDecode(answer) end)
	if not read or type(data) ~= "table" or type(data.kick) ~= "table" then return end
	for _, entry in pairs(type(data.show) == "table" and data.show or {}) do
		for _, p in pairs(Players:GetPlayers()) do
			if type(entry) == "table" and tostring(p.userId) == tostring(entry.userId) then spawn(function() show(p, entry) end) end
		end
	end
	for _, entry in pairs(data.kick) do
		for _, p in pairs(Players:GetPlayers()) do
			if type(entry) == "table" and tostring(p.userId) == tostring(entry.userId) then
				say(p.Name .. " (" .. p.userId .. ") kicked by the web server")
				pcall(function() p:Kick(tostring(entry.reason or "You can't play here right now.")) end)
			end
		end
	end
end
spawn(function()
	while true do
		local now = tick()
		if not (sending and now - sending < 60) and (now >= nextPoll or (#queue > 0 and failures == 0 and now - sentAt >= 4)) then
			spawn(talk) -- on its own: a request that never ends must not stop this loop
		end
		wait(1)
	end
end)
if C.off then return end

-- Evidence -----------------------------------------------------------------
-- Each check gives a player points of its own kind, which wear off. From
-- "act" points the server undoes the move, from "kick" points it kicks.
-- move: checks a game's own design can trip. They pause themselves when many
-- players do (see common), a kick needs twice the points with two players in
-- the game, and one who is alone is only put back.
local LEVEL = C.level -- 0 off, 1 report only, 2 act
local RULES = {
	speed = {act = 1.5, kick = 6, decay = 45, move = true, message = "moving too fast"},
	teleport = {act = 2.5, kick = 9, decay = 45, move = true, message = "teleporting"},
	fly = {act = 2, kick = 6, decay = 60, move = true, message = "flying"},
	noclip = {act = 3, kick = 9, decay = 60, move = true, message = "walking through walls"},
	body = {act = 1, kick = 4, decay = 300, message = "a broken character"},
	physics = {act = huge, kick = 3, decay = 60, message = "taking over the game's physics"},
	fling = {act = 1, kick = 4, decay = 60, message = "flinging"},
	remotes = {act = huge, kick = 5, decay = 20, message = "flooding the server"},
}
local S = {} -- player -> what we know about them

local function report(p, kind, detail, score, action, sure)
	if #queue < 200 then
		table.insert(queue, {userId = p and p.userId or 0, name = p and p.Name or "", kind = kind, detail = detail,
			score = floor(score * 10 + 0.5) / 10, action = action, sure = sure == true})
	end
	say((p and p.Name .. " (" .. p.userId .. ")" or "server") .. " " .. kind .. ": " .. detail .. " [" .. action .. "]")
end

-- True while a check is paused: three or more players, a third of the server,
-- tripped it in the last 15 minutes. Then it is how the game works (its own
-- LocalScripts move people), not cheating.
local hits, paused = {}, {}
local function common(kind, p, now)
	local h = hits[kind] or {}
	hits[kind] = h
	h[p.userId] = now
	local n = 0
	for id, at in pairs(h) do if now - at < 900 then n = n + 1 else h[id] = nil end end
	if n >= 3 and n * 3 >= #Players:GetPlayers() then
		if (paused[kind] or 0) < now then report(nil, kind, n .. " players did this, so probably the game does; only reports for 30 min", 0, "paused") end
		paused[kind] = now + 1800
	end
	return now < (paused[kind] or 0)
end

-- fix() undoes it and returns its name ("setback", ...), or nil when it could not.
local function evidence(s, kind, points, detail, fix)
	local rule, now, p = RULES[kind], tick(), s.player
	local level = LEVEL[kind] or 0
	if level == 0 or s.out then return end
	local score = max(0, (s.score[kind] or 0) - (now - (s.scoreAt[kind] or now)) / rule.decay) + points
	s.score[kind], s.scoreAt[kind] = score, now
	if rule.move and common(kind, p, now) then level = 1 end
	local action = "report"
	if level == 2 then
		local n = rule.move and #Players:GetPlayers() or 3
		if n > 1 and score >= rule.kick * (n < 3 and 2 or 1) then
			action = "kick"
		elseif fix and score >= rule.act then
			action = fix() or "report"
		end
	end
	-- The same again: told after 10 s, then 20, 30 ... at least once a minute.
	local told = s.told[kind] or {at = 0, n = 0, more = 0}
	s.told[kind] = told
	if action == told.action and now - told.at < min(60, 10 * told.n) then
		told.more = told.more + 1
	else
		if told.more > 0 then detail = detail .. " (and " .. told.more .. " more times)" end
		told.n = action == told.action and told.n + 1 or 1
		told.at, told.action, told.more = now, action, 0
		report(p, kind, detail, score, action, score >= rule.kick)
	end
	if action == "kick" then
		s.out = true
		pcall(function() p:Kick("Kicked by the anti-cheat for " .. rule.message .. ".") end)
	end
end

-- Worth telling, never acted on. Once a minute.
local function note(s, kind, detail)
	local now = tick()
	if (LEVEL[kind] or 0) == 0 or now - (s.noted[kind] or 0) < 60 then return end
	s.noted[kind] = now
	report(s.player, kind, detail, s.score[kind] or 0, "report")
end

-- Characters ---------------------------------------------------------------
local ZERO = Vector3.new(0, 0, 0)
local box = Instance.new("Folder")
local MOVERS = {BodyVelocity = true, BodyPosition = true, BodyForce = true, BodyThrust = true, RocketPropulsion = true,
	BodyAngularVelocity = true, VectorForce = true, LineForce = true, Torque = true, AlignPosition = true, AlignOrientation = true,
	RopeConstraint = true, RodConstraint = true, SpringConstraint = true, PrismaticConstraint = true, BallSocketConstraint = true}

local function forgive(s, seconds)
	local untilThen = tick() + seconds
	if untilThen > s.grace then s.grace = untilThen end
end

local function kill(s)
	local hum = s.hum
	if hum and hum.Parent and hum.Health > 0 then
		hum.Health = 0
		return "reset"
	end
end

-- Something left a character. Only deletions a client made of its own live
-- character count: the Humanoid (then nothing can hurt it) and the root part.
local function removed(s, c, d, parent, health)
	wait(0.4)
	if s.char ~= c or s.player.Character ~= c or not c:IsDescendantOf(workspace) or d.Parent or health <= 0 then return end
	if not pcall(function() d.Parent = box d.Parent = nil end) then return end -- a script's Destroy()
	if d == s.hum then
		if c:FindFirstChildOfClass("Humanoid") then return end
		evidence(s, "body", 1, "deleted their Humanoid", function()
			d.Parent = parent -- it can be hurt again
			return "restore"
		end)
	elseif d == s.root and s.hum and s.hum.Parent and s.hum.Health > 0 then
		evidence(s, "body", 1, "deleted their root part", function() return kill(s) end)
	end
end

local function newCharacter(s, c)
	for _, conn in pairs(s.conns) do conn:disconnect() end
	s.conns, s.char, s.root, s.hum, s.movers, s.t = {}, c, nil, nil, 0, nil
	s.good, s.back, s.jump, s.air, s.spin, s.outside, s.apart, s.walls, s.vys = nil, nil, nil, nil, nil, nil, 0, {}, {}
	s.boost, s.boostUntil, s.ws, s.wsAt = 0, 0, 0, 0
	forgive(s, 4)
	local function added(d)
		if MOVERS[d.ClassName] then s.movers = s.movers + 1 end
		if d:IsA("BasePart") and d.Parent == c then
			table.insert(s.conns, d:GetPropertyChangedSignal("CFrame"):connect(function()
				s.jump, s.good = nil, nil
				if not s.mine then s.back = nil end
				forgive(s, 1 + 2 * s.ping) -- until the client's own packets agree
			end))
			table.insert(s.conns, d:GetPropertyChangedSignal("Velocity"):connect(function() forgive(s, 4) end))
		end
	end
	table.insert(s.conns, c.DescendantAdded:connect(added))
	table.insert(s.conns, c.DescendantRemoving:connect(function(d)
		if MOVERS[d.ClassName] then
			s.movers = max(0, s.movers - 1)
			forgive(s, 3)
		elseif d == s.hum or d == s.root then
			local parent, health = d.Parent, s.hum and s.hum.Health or 0
			spawn(function()
				local ok, e = pcall(removed, s, c, d, parent, health)
				if not ok then problem(e) end
			end)
		end
	end))
	local function scan(x) for _, d in pairs(x:GetChildren()) do added(d) scan(d) end end
	scan(c)
end

-- The world around a character ----------------------------------------------
local everyone, everyoneAt = {}, 0
local function characters(now)
	if now - everyoneAt > 1 then
		everyone, everyoneAt = {}, now
		for _, p in pairs(Players:GetPlayers()) do if p.Character then table.insert(everyone, p.Character) end end
	end
	return everyone
end

-- Whatever could hold a character up: a part, water or terrain within reach.
local function support(c, pos)
	local own = {c}
	local part = workspace:FindPartOnRayWithIgnoreList(Ray.new(pos, Vector3.new(0, -16, 0)), own)
	if part then return part end
	local region = Region3.new(pos - Vector3.new(6, 10, 6), pos + Vector3.new(6, 6, 6))
	part = workspace:FindPartsInRegion3WithIgnoreList(region, own, 1)[1]
	if part then return part end
	local ok, materials = pcall(function() return (workspace.Terrain:ReadVoxels(region:ExpandToGrid(4), 4)) end)
	if ok and materials then
		for _, a in ipairs(materials) do for _, b in ipairs(a) do for _, m in ipairs(b) do
			if m ~= Enum.Material.Air then return workspace.Terrain end
		end end end
	end
end

-- How fast the thing under a character moves it (conveyor, train, boat).
local function carried(c, pos)
	local part = workspace:FindPartOnRayWithIgnoreList(Ray.new(pos, Vector3.new(0, -16, 0)), {c})
	if not part then return 0 end
	return (part.Velocity + part.RotVelocity:Cross(pos - part.Position)).magnitude
end

-- Thrown through the air: falling the way gravity makes things fall.
local function thrown(s, now)
	local old = s.vys[1]
	if not old or now - old[1] < 0.5 then return false end
	return (old[2] - s.vys[#s.vys][2]) / (now - old[1]) > 0.5 * workspace.Gravity
end

-- The wall between two samples, when the character's middle went well into or
-- through it (nil and true when it only just got in): solid, anchored, block
-- shaped, crossed face to face and at least 2.5 studs from its edges (so
-- corners, doorways, jumps over things and small doors that a LocalScript
-- opens do not count).
local function wallBetween(from, to, now)
	local list = characters(now)
	for _ = 1, 4 do
		local part, at, normal = workspace:FindPartOnRayWithIgnoreList(Ray.new(from, to - from), list)
		if not part or part == workspace.Terrain then return nil end
		if part.ClassName == "Part" and part.CanCollide and part.Anchored and part.Shape == Enum.PartType.Block then
			if abs(normal.Y) > 0.5 then return nil end
			local grouped = false
			pcall(function() grouped = part.CollisionGroupId ~= 0 end)
			if grouped then return nil end
			local n, hit, stop, half = part.CFrame:vectorToObjectSpace(normal), part.CFrame:pointToObjectSpace(at), part.CFrame:pointToObjectSpace(to), part.Size / 2
			local axis = abs(n.X) > 0.9 and "X" or abs(n.Y) > 0.9 and "Y" or abs(n.Z) > 0.9 and "Z"
			if not axis then return nil end
			for _, other in pairs({"X", "Y", "Z"}) do
				if other ~= axis and abs(hit[other]) > half[other] - 2.5 then return nil end
			end
			local depth = half[axis] - stop[axis] * (n[axis] > 0 and 1 or -1)
			if depth >= min(1.6, 2 * half[axis]) then return part end
			return nil, true
		end
		local more = {part}
		for _, x in pairs(list) do table.insert(more, x) end
		list = more
	end
end

local function setback(s, kind, to)
	local root = s.root
	if not to or not root or not root.Parent then return nil end
	s.mine = true -- this write is not the game's
	root.Velocity, root.RotVelocity = ZERO, ZERO
	root.CFrame = to
	s.mine = false
	s.t, s.good, s.goodAt = nil, to, tick() + 3 -- back here again if they go on
	s.back = {to = to, at = tick(), kind = kind}
	return "setback"
end

-- One look at a player, five times a second --------------------------------
-- Seats, vehicles, welds, server-made BodyMovers, an anchored root and another
-- network owner all mean someone else decides where the character goes.
local function explained(s, c, root, hum, now)
	local base = root:GetRootPart()
	if root:IsGrounded() or hum.SeatPart or (base and base ~= root and not base:IsDescendantOf(c)) then
		s.boost, s.boostUntil = root.Velocity.magnitude, now + 6 -- they leave a vehicle at its speed
		s.good, s.back = nil, nil
		forgive(s, 2)
		return true
	end
	if s.movers > 0 then
		s.good, s.back = nil, nil
		forgive(s, 3)
		return true
	end
	local ok, owner = pcall(function() return root:GetNetworkOwner() end)
	if ok and owner ~= s.player then
		s.back = nil
		forgive(s, 2)
		return true
	end
	return now < s.grace
end

local spots = {} -- where unexplained teleports ended
local function step(s, now)
	local p = s.player
	local c = p.Character
	if not c or not c:IsDescendantOf(workspace) then s.t = nil return end
	if c ~= s.char then newCharacter(s, c) end
	if not s.root or s.root.Parent ~= c then s.root = c:FindFirstChild("HumanoidRootPart") or s.root end
	if not s.hum or s.hum.Parent ~= c then s.hum = c:FindFirstChildOfClass("Humanoid") or s.hum end
	local root, hum = s.root, s.hum
	if not root or not hum or not root.Parent or not hum.Parent or hum.Health <= 0 then s.t = nil return end

	-- A client can only claim this much of the world's physics with a tool
	-- that changes the client; the engine's own limit is the maximum.
	if now >= s.radiusDue then
		s.radiusDue = now + 1
		local radius = p.SimulationRadius
		if radius ~= radius or radius > 1.5 * max(1000, p.MaximumSimulationRadius) then
			s.radius = s.radius + 1
			if s.radius >= 4 then
				s.radius = 0
				evidence(s, "physics", 1, "simulation radius " .. tostring(radius))
			end
		else
			s.radius = 0
		end
		local torso = c:FindFirstChild("Torso") or c:FindFirstChild("UpperTorso")
		if torso and torso:IsA("BasePart") and (torso.Position - root.Position).magnitude > 30 then
			s.apart = s.apart + 1
			if s.apart == 4 or s.apart == 12 then
				evidence(s, "body", 1, "left their body behind", function() return s.apart == 12 and kill(s) or nil end)
			end
		else
			s.apart = 0
		end
	end

	local pos, vel = root.Position, root.Velocity
	if pos.X ~= pos.X or pos.Y ~= pos.Y or pos.Z ~= pos.Z then
		note(s, "teleport", "a position that is not a number")
		if LEVEL.teleport == 2 then kill(s) end -- broken physics as often as a cheat, so no points
		s.t = nil
		return
	end
	local free = explained(s, c, root, hum, now)
	if free or not s.t then
		s.t, s.pos, s.vel, s.movedAt, s.frozen, s.average = now, pos, vel, now, false, nil
		s.soft, s.hard, s.jump, s.air, s.spin, s.outside, s.vys = nil, nil, nil, nil, nil, nil, {}
		if free then return end
	end

	local dt = max(0.001, now - s.t)
	local dx, dy, dz = pos.X - s.pos.X, pos.Y - s.pos.Y, pos.Z - s.pos.Z
	local flat = sqrt(dx * dx + dz * dz)
	local from, gap = s.pos, now - s.movedAt
	local moved = flat > 0.05 or abs(dy) > 0.05
	s.average = s.average or flat / dt
	s.average = s.average + (flat / dt - s.average) * min(1, dt / 1.5)
	table.insert(s.vys, {now, vel.Y})
	if #s.vys > 6 then table.remove(s.vys, 1) end

	-- Limits. LocalScripts may set WalkSpeed (sprinting), which the server
	-- never sees, so twice the server's WalkSpeed is still normal.
	local ws = hum.WalkSpeed
	if ws >= s.ws or now - s.wsAt > 4 then s.ws, s.wsAt = ws, now end
	local boost = now < s.boostUntil and s.boost or 0
	local soft = s.ws * 2 * C.slack + 12 + boost
	local hard = max(s.ws * 4, 64) * C.slack + 36 + boost
	-- A stalled connection: the last packet said moving, and nothing since.
	local frozen = not moved and s.vel.magnitude > 4

	-- Just set back, and gone again before the move could even be seen: cheats
	-- that write their position every frame. Twice in a row, 0.4 s apart, since
	-- packets sent before the setback can still come in.
	local back = s.back
	if back then
		local away = Vector3.new(pos.X - back.to.p.X, max(0, pos.Y - back.to.p.Y), pos.Z - back.to.p.Z).magnitude
		if now - back.at > 5 + 2 * s.ping then
			s.back = nil
		elseif away <= 30 + soft * (now - back.at) then
			back.seen = nil
		elseif not back.seen then
			back.seen = now
		elseif now - back.seen >= 0.4 then
			s.back = nil
			evidence(s, back.kind, back.kind == "teleport" and 1 or 0.5, "went on right after being put back", function() return setback(s, back.kind, back.to) end)
			if not s.t then return end
		end
	end

	-- Teleports: farther in one look than any speed or stall explains. Judged
	-- half a second later, in case a seat or a script explains it by then.
	local far = sqrt(flat * flat + max(dy, 0) ^ 2)
	local jumped = moved and far > 30 + hard * (0.4 + s.ping) + (s.frozen and hard * min(gap, 8) or soft * min(gap, 2))
	if jumped then
		if not s.jump then s.jump = {at = now, from = CFrame.new(from), far = far} end
		-- Up to a look late: a player who lands at speed is already past the spot.
		s.jump.to, s.jump.near = pos, 12 + min(40, 0.4 * vel.magnitude)
		s.average = nil
	end
	if s.jump and now - s.jump.at >= 0.5 then
		local jump = s.jump
		s.jump = nil
		-- The game's own teleport: another player landed on that spot too, or
		-- this one keeps landing there and nearly nowhere else (a checkpoint).
		local own, known, places = nil, false, 0
		for i = #spots, 1, -1 do
			local spot = spots[i]
			if spot.id == p.userId and now - spot.at < 120 then places = places + 1 end
			if (spot.pos - jump.to).magnitude < max(spot.near, jump.near) then
				if spot.id == p.userId then own = spot else spot.open = true end
				known = known or spot.open
			end
		end
		if own then
			own.at = now
			known = known or places <= 2
		else
			own = {pos = jump.to, near = jump.near, id = p.userId, at = now, open = known}
			table.insert(spots, own)
			if #spots > 300 then table.remove(spots, 1) end
		end
		local ground = workspace:FindPartOnRayWithIgnoreList(Ray.new(jump.to, Vector3.new(0, -12, 0)), {c})
		if not known and not (ground and ground:IsA("SpawnLocation")) then
			evidence(s, "teleport", 1, "moved " .. floor(jump.far) .. " studs at once", function()
				own.id = 0 -- not a place they got to
				return setback(s, "teleport", jump.from)
			end)
			if not s.t then return end
		end
	end

	-- Speed: a budget of studs that fills at the limit and empties as they
	-- move, so a lag spike (still, then a leap) comes out even.
	local hold = (frozen or s.frozen) and 12 or 4
	s.soft = min((s.soft or soft * 4) + soft * dt, soft * hold)
	s.hard = min((s.hard or hard * ((s.score.speed or 0) >= 1 and 1.5 or 3)) + hard * dt, hard * (hold - 1))
	if not jumped then s.soft, s.hard = s.soft - flat, s.hard - flat end
	if s.soft < 0 or s.hard < 0 then
		local extreme = s.hard < 0
		s.soft = soft * 4
		if extreme then s.hard = hard * 1.5 end
		local carry = carried(c, pos)
		if carry > 3 then
			s.boost, s.boostUntil = max(boost, carry * 1.2), now + 5
		elseif not thrown(s, now) then
			local detail = floor((s.average or 0) + 0.5) .. " studs/s with walk speed " .. floor(min(ws, 1e6) + 0.5)
			if extreme then
				evidence(s, "speed", 1, detail, function() return setback(s, "speed", s.good) end)
				if not s.t then return end
			else
				note(s, "speed", detail)
			end
		end
	end

	-- Flinging: a spin or speed claimed for itself while it stays about where it is.
	local spin = root.RotVelocity.magnitude
	local claims = vel.magnitude > 1500 and sqrt(flat * flat + dy * dy) / dt < 0.2 * vel.magnitude
	if spin > 150 or claims then
		s.spin = s.spin or now
		if now - s.spin > 2.5 then
			s.spin = nil
			evidence(s, "fling", (spin > 1000 or claims) and 2 or 1,
				claims and "claims to move at " .. floor(min(vel.magnitude, 1e9)) .. " studs/s" or "spins at " .. floor(min(spin, 1e9)) .. " rad/s",
				function() return setback(s, "fling", s.good or CFrame.new(pos)) end)
			if not s.t then return end
		end
	else
		s.spin = nil
	end

	-- Walls: three different ones within a minute.
	if LEVEL.noclip > 0 and not jumped and flat > 0.5 and flat < 8 and abs(dy) < 3 then
		local wall, partly = wallBetween(s.outside or from, pos, now)
		s.outside = partly and not s.outside and from or nil -- look once more from there
		if wall and not s.walls[wall] then
			s.walls[wall] = now
			local n = 0
			for w, at in pairs(s.walls) do if now - at < 60 then n = n + 1 else s.walls[w] = nil end end
			if n >= 3 then
				evidence(s, "noclip", 1, "went through " .. n .. " walls, last " .. wall:GetFullName():sub(1, 80), function() return setback(s, "noclip", s.good) end)
				if not s.t then return end
			end
		end
	end

	-- Flying: long off everything without falling.
	if LEVEL.fly > 0 and now >= s.airDue then
		s.airDue = now + 0.6
		if dy / dt < -25 or support(c, pos) then
			s.air = nil
		elseif not s.air or pos.Y < s.airY - 15 then
			s.air, s.airY = now, pos.Y
		elseif now - s.air > max(5, 3 * hum.JumpPower / max(1, workspace.Gravity) + 2) and not thrown(s, now) then
			evidence(s, "fly", 1, "in the air for " .. floor(now - s.air) .. " s without falling", function() return setback(s, "fly", s.good) end)
			if not s.t then return end
			s.air, s.airY = now, pos.Y
		end
	end

	-- Where to put them back: the last place they stood while nothing was odd.
	if now - (s.goodAt or 0) >= 1 and s.soft > soft * 2.5 and not s.jump and not s.air and not s.spin then
		s.goodAt = now
		local ground = workspace:FindPartOnRayWithIgnoreList(Ray.new(pos, Vector3.new(0, -8, 0)), {c})
		if ground and ground.Velocity.magnitude < 1 then
			local look = root.CFrame.lookVector
			local ahead = Vector3.new(look.X, 0, look.Z)
			s.good = ahead.magnitude > 0.1 and CFrame.new(pos, pos + ahead) or CFrame.new(pos)
		end
	end
	if moved then s.movedAt = now end
	s.t, s.pos, s.vel, s.frozen = now, pos, vel, frozen
end

local function watch(p)
	if C.exempt[p.userId] or S[p] then return end
	S[p] = {player = p, conns = {}, score = {}, scoreAt = {}, told = {}, noted = {}, grace = 0, due = 0, ping = 0.2,
		radius = 0, radiusDue = 0, airDue = 0, busy = 0, sent = 0, since = tick()}
end
Players.PlayerAdded:connect(watch)
for _, p in pairs(Players:GetPlayers()) do watch(p) end
Players.PlayerRemoving:connect(function(p)
	local s = S[p]
	if not s then return end
	S[p] = nil
	for _, conn in pairs(s.conns) do conn:disconnect() end
end)
spawn(function()
	local last = tick()
	while true do
		wait()
		local now = tick()
		local stalled = now - last > 1 -- the server itself hung: everyone catches up at once
		last = now
		for _, s in pairs(S) do
			if stalled then forgive(s, 1.5) end
			if now >= s.due and not s.out then
				s.due = now + 0.2
				local ok, e = pcall(step, s, now)
				if not ok then problem(e) end
			end
		end
	end
end)

-- Remote floods --------------------------------------------------------------
-- The engine's own network numbers say how much each player sends. Only when
-- that is unusual are the game's RemoteEvents listened to, for a few seconds,
-- to see how many calls it is and to which: listening all the time would take
-- the calls a 2017 RemoteEvent keeps for a script that connects later.
-- RemoteFunctions cannot be listened to; they show as plain data.
local network, server = game:GetService("Stats").Network, game:GetService("NetworkServer")
local items, taken = {}, setmetatable({}, {__mode = "k"}) -- replicator -> its numbers
local function pair()
	local open = {}
	for _, x in ipairs(network:GetChildren()) do if x.Name == "ServerStatsItem" and not taken[x] then table.insert(open, x) end end
	for _, r in ipairs(server:GetChildren()) do
		if r.ClassName == "ServerReplicator" and not items[r] and open[1] then
			items[r] = table.remove(open, 1)
			taken[items[r]] = true
		end
	end
end
server.ChildAdded:connect(pair) -- its numbers are added right before it
server.ChildRemoved:connect(function(r) items[r] = nil end)
pair()

local counting = false
local function countCalls()
	if counting then return end
	counting = true
	local conns, calls = {}, {}
	local seen = 0
	local function listen(x)
		for _, d in pairs(x:GetChildren()) do
			seen = seen + 1
			if seen % 3000 == 0 then wait() end
			if d.ClassName == "RemoteEvent" then
				table.insert(conns, d.OnServerEvent:connect(function(p)
					local mine = calls[p]
					if not mine then mine = {n = 0, by = {}} calls[p] = mine end
					mine.n = mine.n + 1
					mine.by[d] = (mine.by[d] or 0) + 1
				end))
			end
			listen(d)
		end
	end
	pcall(function()
		for _, name in ipairs({"ReplicatedStorage", "Players", "Lighting", "ReplicatedFirst", "Workspace"}) do listen(game:GetService(name)) end
	end)
	local quiet = 0
	while quiet < 3 do
		calls = {}
		local started = tick()
		wait(3)
		local took, busy = tick() - started, false
		for p, s in pairs(S) do
			local mine = calls[p]
			local rate = mine and mine.n / took or 0
			if s.busy > 0 then busy = true end
			if rate >= 200 * C.slack then
				local most, top = nil, 0
				for d, n in pairs(mine.by) do if n > top then most, top = d, n end end
				local detail = floor(rate) .. " calls/s, most to " .. (most and most:GetFullName():sub(1, 80) or "?")
				if rate >= 500 * C.slack then evidence(s, "remotes", 1, detail) else note(s, "remotes", detail) end
			elseif s.busy >= 3 and s.data - 0.6 * s.sent >= 40 * C.slack then
				evidence(s, "remotes", 0.5, floor(s.data) .. " KB/s of calls and data")
			end
		end
		quiet = busy and 0 or quiet + 1
	end
	for _, conn in pairs(conns) do conn:disconnect() end
	counting = false
end

spawn(function()
	while true do
		wait(2)
		local ok, e = pcall(function()
			for r, item in pairs(items) do
				local s = S[r:GetPlayer() or 0]
				if s then
					s.ping = min(2, max(0, item["Data Ping"]:GetValue() / 1000))
					local packets = item["Received Data Packets"]
					s.data = packets:GetValue() * packets.Size:GetValue() / 1024
					-- A 2017 client answers what it is sent with up to half as
					-- much (many parts moved by the server: 740 KB/s, 310 back).
					s.sent = item["Send kBps"]:GetValue()
					if tick() - s.since > 15 and s.data > 6 * C.slack then s.busy = s.busy + 1 else s.busy = 0 end
					if s.busy >= 2 and LEVEL.remotes > 0 then spawn(countCalls) end
				end
			end
		end)
		if not ok then problem(e) end
	end
end)
say("on" .. (workspace.FilteringEnabled and "" or " (FilteringEnabled is off: clients can change the game itself, which this cannot stop)"))
end)
