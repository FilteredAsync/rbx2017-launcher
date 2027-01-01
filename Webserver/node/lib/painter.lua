-- Pictures of characters, drawn by the game server program (lib/painter.js
-- sends this with a call of picture()). Answers: what it put on, in numbers,
-- then one PNG (base64) per view.
local BASE = "http://localhost./"
local Click = game:GetService("ThumbnailGenerator")
-- Nothing worn may run a script here.
game:GetService("ScriptContext").ScriptsDisabled = true
game:GetService("ContentProvider"):SetBaseUrl(BASE)
game:GetService("InsertService"):SetAssetUrl(BASE .. "Asset/?id=%d")
game:GetService("InsertService"):SetAssetVersionUrl(BASE .. "Asset/?assetversionid=%d")

-- Daylight from the front, with soft shadows.
do
	local light = game:GetService("Lighting")
	light.GeographicLatitude = -45
	light.TimeOfDay = "11:00:00"
	light.Brightness = 0.6
	light.Ambient = Color3.new(0.5, 0.5, 0.5)
	light.OutdoorAmbient = Color3.new(0.5, 0.5, 0.5)
end

-- The direction Roblox's own pictures looked from.
local FROM = Vector3.new(-0.406, 0.406, -0.819).unit

local function camera(parent, eye, at, view)
	local old = parent:FindFirstChild("ThumbnailCamera")
	if old then old:Destroy() end
	local c = Instance.new("Camera")
	c.Name = "ThumbnailCamera"
	c.CameraType = Enum.CameraType.Scriptable
	c.CoordinateFrame = CFrame.new(eye, at)
	c.FieldOfView = view
	c.Parent = parent
end

-- The first tool worn, held as in a game: its arm is up.
local function hold(c, id)
	local tool
	for _, x in pairs(game:GetObjects(BASE .. "asset/?id=" .. id)) do
		if x:IsA("Tool") then tool = x break end
	end
	if not tool then return end
	tool.Parent = c
	local torso, arm = c:FindFirstChild("Torso"), c:FindFirstChild("RightUpperArm")
	local joint = torso and torso:FindFirstChild("Right Shoulder") or arm and arm:FindFirstChild("RightShoulder")
	if not joint then return end
	if torso then
		joint.CurrentAngle = math.pi / 2
		joint.DesiredAngle = math.pi / 2
	else
		joint.C1 = joint.C1 * CFrame.Angles(-math.pi / 2, 0, 0)
	end
end

local function count(c)
	local n = {hats = 0, clothes = 0, parts = 0}
	for _, x in pairs(c:GetChildren()) do
		if x:IsA("Accoutrement") then n.hats = n.hats + 1
		elseif x:IsA("Shirt") or x:IsA("Pants") or x:IsA("ShirtGraphic") then n.clothes = n.clothes + 1
		elseif x:IsA("CharacterMesh") then n.parts = n.parts + 1 end
	end
	return "hats=" .. n.hats .. " clothes=" .. n.clothes .. " parts=" .. n.parts
end

-- The face from three studs away, a little to one side of it, as 2017's head
-- shots were. Hats and hair that reach further out get a wider view.
local function headCamera(c, head)
	local reach = 0
	for _, x in pairs(c:GetChildren()) do
		local h = x:IsA("Accoutrement") and x:FindFirstChild("Handle")
		if h then
			local corner = h.Position + h.Size / 2 - head.Position
			reach = math.max(reach, math.sqrt(corner.x ^ 2 + corner.y ^ 2))
		end
	end
	local wide = math.min(1, reach / 3) ^ 2
	local at = head.CFrame * CFrame.new(0, wide / 2, 0.1)
	local eye = head.Position + (head.CFrame - head.Position) * CFrame.Angles(0, -math.pi / 16, 0) * Vector3.new(0, 0, -3)
	camera(c, eye, at.p, 30 + 70 * wide)
end

-- job: { look = address of the avatar, gear = asset ID or nil,
--        views = { { kind = "full", size, fov, far } or { kind = "head", size } } }
function picture(job)
	local player = game:GetService("Players"):CreateLocalPlayer(0)
	player.CharacterAppearance = job.look
	player:LoadCharacterBlocking()
	local c = player.Character
	local head, root = c:FindFirstChild("Head"), c:FindFirstChild("HumanoidRootPart")
	if job.gear then pcall(hold, c, job.gear) end
	local out = {count(c)}
	for _, view in ipairs(job.views) do
		if view.kind == "head" then
			headCamera(c, head)
		else
			local mid = Vector3.new(root.Position.x, (head.Position.y + 0.6 + root.Position.y - 3) / 2, root.Position.z)
			camera(c, mid + FROM * view.far, mid, view.fov)
		end
		-- format, width, height, no sky, not cropped by the engine
		out[#out + 1] = Click:Click("PNG", view.size, view.size, true, false)
	end
	return unpack(out)
end
